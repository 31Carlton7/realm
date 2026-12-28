/**
 * Photograph the site's earlier share image from a running production server.
 *
 *   pnpm build && pnpm start -p 3111      # a production server: the dev server draws its badge into the shot
 *   node scripts/capture-share-images.mjs # or: pnpm capture:share, with REALM_SITE_URL to point elsewhere
 *
 * Writes:
 *   scripts/landing-card/opengraph-image.png, twitter-image.png and the alt text beside each: /share at
 *     1200 × 630, the landing page's hero at a card's size. It was the og:image and twitter:image of every
 *     page without a card of its own until scripts/home-card.mjs drew one in its
 *     place, and is kept here, out of app/, so Next no longer serves it.
 *
 * Headless Chrome rather than Playwright, because the hero's sky is WebGL2, and Chrome is what renders it
 * here, driven over the DevTools protocol. It is a still frame (reduced motion), the same every run; a
 * page whose sky did not draw is refused rather than photographed as its CSS fallback. A port that
 * already answers is refused too: a leftover browser there would be photographed instead of this one.
 */
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { fileURLToPath } from "node:url"

import { CARD } from "../lib/og/layout.ts"

const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const base = (process.env.REALM_SITE_URL ?? "http://localhost:3111").replace(/\/$/, "")
const chrome = process.env.REALM_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const port = Number(process.env.REALM_CHROME_PORT ?? 9333)
if (!fs.existsSync(chrome)) throw new Error(`No Chrome at ${chrome}; point REALM_CHROME at a Chromium binary`)

const ALT = fs.readFileSync(path.join(siteRoot, "scripts/share-image.alt.txt"), "utf8").trim()

if (await fetch(`http://127.0.0.1:${port}/json/version`).then(() => true, () => false)) {
  throw new Error(`Something already answers on port ${port}; set REALM_CHROME_PORT to a free one`)
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "realm-share-"))
const browser = spawn(
  chrome,
  [
    "--headless=new",
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--disable-extensions",
    "--enable-unsafe-webgpu",
    "--use-angle=metal",
    "--hide-scrollbars",
    // sRGB whatever the display: the cards are read on other people's screens.
    "--force-color-profile=srgb",
    "about:blank",
  ],
  { stdio: "ignore" },
)

/** The DevTools protocol over the page's socket: send a method, await its result. */
async function connect() {
  let targets
  for (let i = 0; i < 100 && !targets; i++) {
    await sleep(100)
    targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((r) => r.json(), () => undefined)
  }
  const page = targets?.find((target) => target.type === "page")
  if (!page) throw new Error("Chrome started without a page to drive")
  const socket = new WebSocket(page.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.onopen = resolve
    socket.onerror = reject
  })
  let id = 0
  const pending = new Map()
  const events = []
  socket.onmessage = (message) => {
    const data = JSON.parse(message.data)
    if (data.id && pending.has(data.id)) {
      const { resolve, reject } = pending.get(data.id)
      pending.delete(data.id)
      if (data.error) reject(new Error(data.error.message))
      else resolve(data.result)
    } else events.push(data)
  }
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject })
      socket.send(JSON.stringify({ id, method, params }))
    })
  const evaluate = async (expression) => (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result?.value
  return { send, evaluate, events, close: () => socket.close() }
}

/** The card is drawn over the hero's sky (Sky), which marks its canvas once it has drawn. */
const SKY = {
  ready: `document.querySelector("canvas[data-ready]") ? "on" : null`,
  settle: 300,
}

/** The still frame of a page at the card's size, once what draws it is up and has settled. */
async function photograph({ send, evaluate, events }, url, { ready, settle }) {
  await send("Emulation.setDeviceMetricsOverride", { width: CARD.width, height: CARD.height, deviceScaleFactor: 1, mobile: false })
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] })
  events.length = 0
  await send("Page.navigate", { url })
  for (let i = 0; i < 300 && !events.some((event) => event.method === "Page.loadEventFired"); i++) await sleep(100)
  let field = null
  for (let i = 0; i < 300 && field !== "on" && field !== "off"; i++) {
    await sleep(100)
    field = await evaluate(ready)
  }
  if (field !== "on") throw new Error(`${url} did not draw (${field}); is WebGPU or WebGL2 available to this Chrome?`)
  await evaluate("document.fonts.ready.then(() => Promise.all([...document.images].map((image) => image.decode().catch(() => {}))))")
  // The field's canvas fades in over a second once it has drawn (FieldCanvas), reduced motion or not.
  await sleep(settle)
  const shot = await send("Page.captureScreenshot", { format: "png" })
  return Buffer.from(shot.data, "base64")
}

let page
try {
  page = await connect()
  await page.send("Page.enable")

  const card = await photograph(page, `${base}/share`, SKY)
  for (const name of ["opengraph-image", "twitter-image"]) {
    fs.writeFileSync(path.join(siteRoot, "scripts/landing-card", `${name}.png`), card)
    fs.writeFileSync(path.join(siteRoot, "scripts/landing-card", `${name}.alt.txt`), ALT)
  }
  console.log(`wrote scripts/landing-card/opengraph-image.png and twitter-image.png (${CARD.width}×${CARD.height}) from ${base}/share`)
} finally {
  page?.close()
  browser.kill("SIGKILL")
  fs.rmSync(profile, { recursive: true, force: true })
}
