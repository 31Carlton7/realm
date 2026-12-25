/**
 * Draw the Doorway share cards: the home page's, the Realm 3 article's and each tour's.
 *
 *   node scripts/share-cards.mjs              # all of them, or name the ones to draw: home article tour tour-3-1
 *
 * For each card it writes a 1200 × 630 JPEG and an eight second silent loop whose first frame is that
 * same picture, so a network that does not play og:video shows what one that does starts on:
 *   home     app/opengraph-image.jpg, app/twitter-image.jpg, public/og/doorway/home.mp4
 *   article  public/og/doorway/article.jpg, which app/blog/[slug] serves, and public/og/doorway/article.mp4
 *   tour     app/tour/3-0-3/opengraph-image.jpg, its twitter-image.jpg, public/og/doorway/tour.mp4
 *   tour-3-1 app/tour/3-1/opengraph-image.jpg, its twitter-image.jpg, public/og/doorway/tour-3-1.mp4
 * The alt text beside each picture is written by hand. Run `next build` again after.
 *
 * The picture is scripts/share-cards.html, a WebGL2 shader, drawn in headless Chrome as
 * scripts/capture-share-images.mjs draws the skies and for the same reason. Frames go straight into
 * ffmpeg, which has to be on the PATH; none is written to disk. A JPEG rather than a PNG because the
 * picture is a photograph's worth of grain and gradient: about 220 KB against 1.5 MB.
 */
import { spawn } from "node:child_process"
import fs from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { fileURLToPath, pathToFileURL } from "node:url"

import { CARD } from "../lib/og/layout.ts"

const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const chrome = process.env.REALM_CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
const port = Number(process.env.REALM_CHROME_PORT ?? 9334)
if (!fs.existsSync(chrome)) throw new Error(`No Chrome at ${chrome}; point REALM_CHROME at a Chromium binary`)

// sharp is Next's own image encoder; the site does not depend on it directly, so it is found through Next.
const fromSite = createRequire(path.join(siteRoot, "package.json"))
const sharp = createRequire(fs.realpathSync(fromSite.resolve("next/package.json")))("sharp")

const FPS = 30
const SECONDS = 8
const FRAMES = FPS * SECONDS

/** The mark and the words, the same on every card: the mark 96 px tall, the words beside it at 104. */
const lockup = (text) => ({ mark: { x: 84, y: 172, h: 96 }, words: [{ text, x: 188, y: 254, size: 104, tracking: -4.16 }] })

/**
 * Each card: where the camera stands (fx and fy are the point it looks at, in the picture's own units,
 * a card's height being 1), how far it pushes in and lifts the near doorway's sun over the loop, the
 * rect the words stand in, and where its picture is saved.
 */
const CARDS = {
  // The whole row, the near doorway on the right, the name alone in the sky.
  home: {
    art: { fx: 0.4, fy: 0.03, zoom: 1, calm: [70, 150, 520, 290] },
    push: 0.03,
    sun: 0.02,
    over: lockup("Realm"),
    stills: ["app/opengraph-image.jpg", "app/twitter-image.jpg"],
  },
  // Close on the near doorway and the sun through it.
  article: {
    art: { fx: 0.307, fy: -0.049, zoom: 1.55, calm: [70, 150, 640, 290] },
    push: 0.035,
    sun: 0.028,
    over: lockup("Realm 3"),
    stills: ["public/og/doorway/article.jpg"],
  },
  // The three far doorways, each onto its own sky.
  tour: {
    art: { fx: 0.75, fy: -0.0157, zoom: 2.3, calm: [70, 150, 880, 290] },
    push: 0.04,
    sun: 0,
    over: lockup("Realm 3 tour"),
    stills: ["app/tour/3-0-3/opengraph-image.jpg", "app/tour/3-0-3/twitter-image.jpg"],
  },
  // The same view as the Realm 3 tour's, under the 3.1 tour's name.
  "tour-3-1": {
    art: { fx: 0.75, fy: -0.0157, zoom: 2.3, calm: [70, 150, 960, 290] },
    push: 0.04,
    sun: 0,
    over: lockup("Realm 3.1 tour"),
    stills: ["app/tour/3-1/opengraph-image.jpg", "app/tour/3-1/twitter-image.jpg"],
  },
}

/**
 * What the page draws at `phase` of the loop, 0 to 1. The push and the sun go out and come back on a
 * cosine and the page cross-fades the water and the clouds, so the frame after the last is the first.
 */
function frame(card, phase) {
  const ease = (1 - Math.cos(2 * Math.PI * phase)) / 2
  return {
    w: CARD.width,
    h: CARD.height,
    over: card.over,
    art: { ...card.art, zoom: card.art.zoom * (1 + card.push * ease), sun: card.sun * ease, pulse: 0.6, ph: phase, t: phase * SECONDS, loop: SECONDS, grain: 0.03 },
  }
}

const names = process.argv.slice(2)
for (const name of names) if (!CARDS[name]) throw new Error(`No card named ${name}; the cards are ${Object.keys(CARDS).join(", ")}`)

if (await fetch(`http://127.0.0.1:${port}/json/version`).then(() => true, () => false)) {
  throw new Error(`Something already answers on port ${port}; set REALM_CHROME_PORT to a free one`)
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), "realm-share-cards-"))
const browser = spawn(
  chrome,
  [
    "--headless=new",
    `--user-data-dir=${profile}`,
    `--disk-cache-dir=${path.join(profile, "cache")}`,
    `--remote-debugging-port=${port}`,
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-background-networking",
    "--disable-component-update",
    "--disable-sync",
    "--disable-extensions",
    "--use-angle=metal",
    "--ignore-gpu-blocklist",
    "--hide-scrollbars",
    // The page loads the mark and the fonts from the site's own folders.
    "--allow-file-access-from-files",
    // sRGB whatever the display: the cards are read on other people's screens.
    "--force-color-profile=srgb",
    pathToFileURL(path.join(siteRoot, "scripts/share-cards.html")).href,
  ],
  { stdio: "ignore" },
)

/** The DevTools protocol over the page's socket, as far as this needs it: evaluate an expression. */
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
  socket.onmessage = (message) => {
    const data = JSON.parse(message.data)
    pending.get(data.id)?.(data.result)
    pending.delete(data.id)
  }
  const evaluate = (expression) =>
    new Promise((resolve, reject) => {
      pending.set(++id, (result) => (result?.exceptionDetails ? reject(new Error(result.exceptionDetails.exception?.description ?? "The page threw")) : resolve(result?.result?.value)))
      socket.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression, returnByValue: true, awaitPromise: true } }))
    })
  return { evaluate, close: () => socket.close() }
}

/** The loop, encoded as the networks that play og:video ask: H.264, 4:2:0, no sound, its index first. */
function encoder(file) {
  const ffmpeg = spawn(
    "ffmpeg",
    [
      ...["-v", "error", "-y", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "png", "-i", "-"],
      ...["-an", "-c:v", "libx264", "-profile:v", "high", "-preset", "veryslow", "-crf", "23", "-maxrate", "2600k", "-bufsize", "5200k", "-g", "60"],
      ...["-vf", "scale=out_color_matrix=bt709:out_range=tv", "-pix_fmt", "yuv420p", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709"],
      ...["-movflags", "+faststart", file],
    ],
    { stdio: ["pipe", "inherit", "inherit"] },
  )
  const done = new Promise((resolve, reject) => {
    ffmpeg.on("error", reject)
    ffmpeg.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg left with ${code}`))))
  })
  return { ffmpeg, done }
}

let page
try {
  page = await connect()
  for (let i = 0; i < 100 && (await page.evaluate("typeof init")) !== "function"; i++) await sleep(100)
  const url = (file) => pathToFileURL(path.join(siteRoot, file)).href
  await page.evaluate(`init(${JSON.stringify({ markUrl: url("public/realm-mark.svg"), regularUrl: url("lib/og/fonts/Inter-400.ttf"), headingUrl: url("lib/og/fonts/Inter-580.ttf") })})`)
  const draw = async (card, phase) => Buffer.from(await page.evaluate(`render(${JSON.stringify(frame(card, phase))})`), "base64")

  fs.mkdirSync(path.join(siteRoot, "public/og/doorway"), { recursive: true })
  for (const name of names.length ? names : Object.keys(CARDS)) {
    const card = CARDS[name]
    const still = await sharp(await draw(card, 0)).jpeg({ quality: 92, chromaSubsampling: "4:4:4", mozjpeg: true }).toBuffer()
    for (const file of card.stills) fs.writeFileSync(path.join(siteRoot, file), still)

    const film = `public/og/doorway/${name}.mp4`
    const { ffmpeg, done } = encoder(path.join(siteRoot, film))
    for (let i = 0; i < FRAMES; i++) {
      if (!ffmpeg.stdin.write(await draw(card, i / FRAMES))) await new Promise((resolve) => ffmpeg.stdin.once("drain", resolve))
    }
    ffmpeg.stdin.end()
    await done
    console.log(`wrote ${card.stills.join(", ")} (${still.length} bytes) and ${film} (${fs.statSync(path.join(siteRoot, film)).size} bytes)`)
  }
} finally {
  page?.close()
  browser.kill("SIGKILL")
  fs.rmSync(profile, { recursive: true, force: true })
}
