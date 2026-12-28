/**
 * Photographs the landing page's product pictures from the 3.0 design's own pages and encodes them.
 *
 *   node scripts/shoot-landing.mjs <realm-3-0-design folder> [name…]
 *   DRAFT=<folder> node scripts/shoot-landing.mjs …   # a 2x PNG of each into that folder, and nothing else
 *
 * Every picture is laid out at its size in the app and shot at a density that covers the largest size
 * the page draws it at on a 3x screen, so nothing on the page is ever scaled up. Each is written to
 * public/landing/ in the reader's light and dark, as AVIF with full-resolution colour (small coloured
 * text goes soft without it) at each width, with one WebP for a browser without AVIF. content/landing.json
 * records each picture's size in points and its widths. The iPhone the phone's picture sits in is written
 * beside them.
 */
import fs from "node:fs"
import http from "node:http"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { pool, sleep, withChrome } from "./landing-art/chrome.mjs"
import { everyday } from "./landing-art/everyday.mjs"
import { iphone } from "./landing-art/iphone.mjs"
import { filling, NAMES, PICTURES, SPACES } from "./landing-art/pages.mjs"
import { teammates } from "./landing-art/teammates.mjs"
import { trail as survey } from "./landing-art/trail.mjs"

const sharp = createRequire(createRequire(import.meta.url).resolve("next/package.json"))("sharp")
const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const out = path.join(site, "public/landing")
const manifest = path.join(site, "content/landing.json")
const [folder, ...only] = process.argv.slice(2)
const draft = process.env.DRAFT
if (!folder || !fs.existsSync(path.join(folder, "redesigns/shell.js"))) throw new Error("usage: shoot-landing.mjs <realm-3-0-design folder> [name…]")

const WINDOW = { width: 1320, height: 825, density: 3, widths: [828, 1320, 1980, 2640, 3960], glass: true }
const FEATURE = { width: 1120, height: 700, density: 3, widths: [828, 1120, 1680, 2240, 3360], glass: true }
const TILE = { width: 1440, height: 900, density: 4, widths: [400, 800, 1200] }

// The design's window is 1440 wide whatever it is opened at; a feature's is laid out at its own size.
const FIT = ".win{width:100vw!important;height:100vh!important}"
// The rail's tiles, as many as each window has the height for: the tour's seven, or the four the rest of the page is about.
const TOUR = ".rail-slot:has(>.c-pink){display:none}", FOUR = ".rail-slot:has(>:is(.c-garden,.c-bakery,.c-trip,.c-biology)){display:none}"
// The window's own material is left out, for the page to put its sky through (.window in ruled.module.css).
const GLASS =
  "html,body,.win,.frame{background:transparent!important}html[data-mode=dark] .frame{background:linear-gradient(var(--fill-1),var(--fill-1))!important}"
// A flat page, without the wallpaper's dither under it.
const FLAT = ".main.picture{background:var(--canvas)!important}.page-wall{display:none!important}"
// On every page: plain search controls, a space's picture to the edges of its tile, spinners on their row's middle.
const TIDY =
  ".search-glass,.search-action{background:var(--fill-2)!important;box-shadow:none!important;backdrop-filter:none!important;border-radius:var(--sq-sm)!important;corner-shape:superellipse(var(--sq-k))}" +
  ":is(.space-tile,.m-tile){overflow:hidden;background:none!important}:is(.space-tile,.m-tile)>img{display:block;width:100%;height:100%}.sb-row .px{vertical-align:middle}"
// One part of a page as a card on the tile's own ground, 24 in from the corner.
const CARD =
  "html{--tile:#f2f5fa}html[data-mode=dark]{--tile:#15171b}" +
  ".win{position:static!important}.main{overflow:visible!important}:is(.page,.cx-page){position:fixed!important;z-index:99;left:0;top:0;box-sizing:border-box;width:420px!important;height:350px;margin:0!important;padding:24px!important;background:var(--tile)}" +
  ".card{margin:0!important;background:var(--canvas)!important;box-shadow:0 0 0 0.5px var(--line-strong)!important}"
// The spend chart's second and third weeks: seven days along, and as wide as fourteen.
const WEEKS =
  ".plot{width:335.5px;overflow:hidden}.plot svg>:nth-child(n+2):nth-child(-n+14),.plot svg>text:nth-of-type(n+4){display:none}.plot svg>:nth-child(n+15),.tipc{transform:translateX(-150.73px)}"

/** Words the pictures say differently from the design's pages: this month's models, and the spaces' names. */
const WORDS = [["Opus 5.5", "Opus 5.6"], ["Sonnet 5.5", "Sonnet 5.6"], ...NAMES]

/**
 * `crop` is in the page's points. `css` is on the page before it lays itself out; `words` are
 * changed once it has, and then what it holds (landing-art/pages.mjs).
 */
const SCENES = [
  { ...WINDOW, name: "space-api", page: "01-session.html", css: FIT + FLAT, words: [["<1s", "48s"], ["Changed 4 files", "Changed 2 files"]] },
  { ...WINDOW, name: "space-site", page: "50-design-mode.html", css: FIT + "h1{text-wrap:balance}.sess.narrow{width:300px!important;flex:none!important}.insp{width:236px!important}.site .shot{height:360px!important}", words: [["Turn on design mode for the landing page. The hero feels boxy.", "Turn on design mode for the landing page. The hero feels a little boxy."], ["Opened localhost:3000 · design mode on", "Opened localhost:3000"], ["No shadow", "None"]] },
  { ...WINDOW, name: "space-mobile", page: "33-simulator-pane.html", css: FIT + ".status.live .sub{display:none}", words: [["Check the dashboard on iPhone 17 Pro", "Check the trail page on iPhone 17 Pro"], ["Check the dashboard on iPh…", "Check the trail page on iPhone 17 Pro"], ["Record the new sign-in flow", "Record the offline maps demo"], ["Open the dashboard on the iPhone 17 Pro and check the chart fits.", "Open Eagle Crest on the iPhone 17 Pro. Drag along the chart and check the marker follows the trail."], ["3 taps", "5 taps"]] },
  { ...WINDOW, name: "space-docs", page: "everyday/documents.html", css: FIT },
  { ...WINDOW, name: "space-sheets", page: "everyday/spreadsheets.html", css: FIT },
  { ...WINDOW, name: "space-browser", page: "everyday/browser.html", css: FIT },
  { ...WINDOW, name: "space-school", page: "everyday/assignments.html", css: FIT },
  { ...FEATURE, name: "agents", page: "52-subagent-wait.html", css: FIT + FLAT },
  { ...FEATURE, name: "library", page: "54-library.html?wall=off", css: FIT + ".lib-grid{--cols:4!important;margin-left:6px}.lib-grid>:nth-child(n+5),.pv-guide .bar{display:none!important}.gi .th{overflow:hidden}", words: [["12 questions", "12 cards"], ["Which limit applies first?", "Which limit applies?"], ["study guide for Thursday", "study guide"], ["darker and with the new headline", "darker"], ["final, with the comments from Thursday’s call.pdf", "final"], ["Onboarding flow, first launch", "Eagle Crest, printable map"], ["6 pages", "2 pages"], ["Eigenvalues of [[2,0],[0,3]]?", "Where is each one?"], ["0 and 1", "Its first row"], ["2 and 3", "The diagonal"], ["5 and 6", "Its last row"]], settle: 2500 },
  { ...TILE, name: "steps", page: "55-tool-calls.html", width: 980, crop: [333, 312, 640, 430], widths: [640, 1280, 1920], css: FIT + FLAT + ".col{width:584px!important}.prompter{display:none!important}" },
  { ...TILE, name: "design", page: "50-design-mode.html", crop: [676, 382, 420, 350] },
  { ...TILE, name: "simulator", page: "33-simulator-pane.html", crop: [903, 133, 420, 350], css: ".simstage{place-items:start center!important;padding-top:24px}" },
  { ...TILE, name: "document", page: "31-documents-pane.html", crop: [800, 180, 420, 350], css: ".doc .col{max-width:368px!important}.doc code{white-space:nowrap}" },
  { ...TILE, name: "models", page: "10-model-picker.html", height: 1000, crop: [510, 554, 420, 350], css: CARD + ".specimen.menuspec{width:372px!important;gap:16px!important}.popover.mp{width:auto!important;align-self:stretch!important}.stage{background:var(--tile)!important}.stage::before{display:none!important}.ctl.thin{background:var(--canvas)!important;backdrop-filter:none!important;box-shadow:0 0 0 0.5px var(--line-strong)}" },
  { ...TILE, name: "connections", page: "53-connections.html?wall=off", crop: [0, 0, 420, 350], css: CARD + ".cx-page>:not(.cx-card:last-child),.cxr:nth-child(6){display:none!important}.cxr{height:58px}", words: [["Northwind workspace", "Northwind"]] },
  { ...TILE, name: "usage", page: "25-usage.html?wall=off", crop: [0, 0, 420, 350], css: CARD + ".page>:not(.stats,.stats+.card){display:none!important}.stats+.card{margin-top:12px!important}.stat:nth-child(4){display:none!important}" + WEEKS },
  { name: "phone", page: "mobile/m10-session-states.html?state=02-lead-with-subagents", width: 402, height: 874, density: 3, widths: [402, 804, 1206], css: FLAT + ".mt-user:first-child{visibility:hidden}.m-creature-space{display:none!important}", words: [["Audit fan-out", "Review the auth PR"], ["Mira", "Lead"], ["three reports", "review"], ["How many routes does the server have?", "How long does a session token last?"], ["31 routes under ", "24 hours, set in "], ["src/routes", "auth/session.ts"], [", according to the server audit.", ". Refresh tokens last 30 days."], ["Write the findings as Markdown.", "Make it 12 hours after that."], ["Audit the phone screens", "Security review"], ["Audit the server routes", "Test coverage"], ["Audit the desktop panes", "Docs check"], ["Ask Lead while the audit runs", "Ask anything while they run"]] },
]

const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "text/javascript", ".mjs": "text/javascript", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png" }
const root = path.resolve(folder)
const pictures = path.join(site, "public"), photos = path.join(site, "scripts/landing-art/photos")
const shell = fs.readFileSync(path.join(root, "redesigns/shell.js"), "utf8").replace(/const SPACES = \{[^]*?\n  \};/, `const SPACES = ${JSON.stringify(SPACES)};`)
const jobs = SCENES.filter((s) => only.length === 0 || only.includes(s.name)).flatMap((s) => ["light", "dark"].map((mode) => ({ ...s, mode })))
// Ten seconds' work, and only three of the pictures have the mountain in them.
const trail = jobs.some(({ name }) => ["space-mobile", "simulator", "library"].includes(name)) ? await survey() : null
const server = http.createServer((request, response) => {
  const { pathname: asked, searchParams } = new URL(request.url, "http://x"), pathname = decodeURIComponent(asked)
  const say = (type, body) => response.writeHead(200, { "Content-Type": type }).end(body)
  const scene = /^\/redesigns\/everyday\/(\w+)\.html$/.exec(pathname)?.[1]
  if (scene) return say("text/html", everyday(scene, searchParams.get("mode")))
  if (pathname === "/redesigns/shell.js") return say("text/javascript", shell)
  const relief = trail?.maps[/^\/art\/map-(light|dark)\.png$/.exec(pathname)?.[1]]
  if (relief) return response.writeHead(200, { "Content-Type": "image/png" }).end(relief)
  const from = pathname.startsWith("/art/photos/") ? photos : /^\/(landing|worlds)\//.test(pathname) ? pictures : root
  const file = path.join(from, from === photos ? path.basename(pathname) : pathname)
  if (!file.startsWith(from + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return response.writeHead(404).end()
  response.writeHead(200, { "Content-Type": TYPES[path.extname(file)] ?? "application/octet-stream" })
  fs.createReadStream(file).pipe(response)
})
await new Promise((ready) => server.listen(0, "127.0.0.1", ready))
const origin = `http://127.0.0.1:${server.address().port}/redesigns/`

fs.mkdirSync(out, { recursive: true })
const sizes = {}

/** Runs in the page: its spaces' pictures, its teammates, and whatever else it is to hold. */
function dress({ pictures, teammates, set = {}, swap = {}, previews = {} }) {
  const said = (el) => el.parentElement?.querySelector(".t")?.textContent.trim()
  for (const tile of document.querySelectorAll(".space-tile")) {
    const colour = Object.keys(pictures).find((c) => tile.classList.contains(c))
    if (colour) tile.innerHTML = `<img src="${pictures[colour]}">`
  }
  for (const tile of document.querySelectorAll(".m-tile")) tile.innerHTML = `<img src="${pictures["c-purple"]}">`
  for (const mark of document.querySelectorAll(".mark, .mk")) if (teammates[said(mark)]) mark.outerHTML = teammates[said(mark)][16]
  for (const creature of document.querySelectorAll(".m-creature")) creature.innerHTML = teammates.Lead[Math.round(creature.getBoundingClientRect().width)] ?? teammates.Lead[24]
  for (const [selector, html] of Object.entries(set)) for (const el of document.querySelectorAll(selector)) el.innerHTML = html
  for (const [selector, html] of Object.entries(swap)) for (const el of document.querySelectorAll(selector)) el.outerHTML = html
  for (const card of document.querySelectorAll(".gi")) {
    const name = Object.keys(previews).find((n) => card.querySelector(".nm").textContent.startsWith(n))
    if (name) card.querySelector(".pv").outerHTML = `<div class="pv">${previews[name]}</div>`
  }
}

/**
 * A dark window with the colour of its see-through parts made one white. At 5% white the colour a pixel comes
 * back with is rounding noise, and encoding that noise doubles the file.
 */
async function settled(png) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 24) continue
    if (data[i] < 128) data[i + 3] = 0
    data.fill(255, i, i + 3)
  }
  return sharp(data, { raw: info }).png({ compressionLevel: 1 }).toBuffer()
}

await withChrome((open) =>
  pool(jobs, 3, async () => {
    const { send, run } = await open()
    // Asked again and again: decode() now and then never settles here. Decoding is then the paint's to do.
    const loaded = async () => {
      while (!(await run("for (const i of document.images) i.decoding = 'sync'; document.fonts.status === 'loaded' && [...document.images].every((i) => i.complete)"))) await sleep(100)
    }
    return async ({ name, page, mode, width, height, density, crop, css = "", words = [], settle = 300, widths, glass }) => {
      await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: draft ? 2 : density, mobile: false })
      await send("Emulation.setDefaultBackgroundColorOverride", glass ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {})
      await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }, { name: "prefers-color-scheme", value: mode }] })
      const { identifier } = await send("Page.addScriptToEvaluateOnNewDocument", {
        source: `{ const sheet = new CSSStyleSheet(); sheet.replaceSync(${JSON.stringify(TIDY + (height === WINDOW.height ? TOUR : FOUR) + (glass ? GLASS : "") + css)}); document.adoptedStyleSheets = [sheet] }`,
      })
      await send("Page.navigate", { url: `${origin}${page}${page.includes("?") ? "&" : "?"}mode=${mode}` })
      await sleep(1500)
      await send("Page.removeScriptToEvaluateOnNewDocument", { identifier })
      await loaded()
      await run(`{ const all = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); while (all.nextNode()) for (const [from, to] of ${JSON.stringify([...WORDS, ...words])}) if (all.currentNode.data.includes(from)) all.currentNode.data = all.currentNode.data.replaceAll(from, to) }`)
      await sleep(settle - 300)
      await run(`(${dress})(${JSON.stringify({ pictures: PICTURES, teammates, ...filling(name, { trail, mode }) })})`)
      await loaded()
      await sleep(300)
      const [x, y, w, h] = crop ?? [0, 0, width, height]
      const { data } = await send("Page.captureScreenshot", { format: "png", clip: { x, y, width: w, height: h, scale: 1 } })
      const shot = Buffer.from(data, "base64")
      const png = glass && mode === "dark" ? await settled(shot) : shot
      if (draft) return fs.writeFileSync(path.join(draft, `${name}-${mode}.png`), png)
      await Promise.all([
        ...widths.map((to) => sharp(png).resize(to, null, { kernel: "lanczos3" }).avif({ quality: 72, effort: 4, chromaSubsampling: "4:4:4" }).toFile(path.join(out, `${name}-${mode}-${to}.avif`))),
        sharp(png).resize(widths[Math.min(2, widths.length - 1)]).webp({ quality: 88, smartSubsample: true }).toFile(path.join(out, `${name}-${mode}.webp`)),
      ])
      sizes[name] = { w, h, widths }
    }
  }),
)
server.close()
if (draft) process.exit()
fs.writeFileSync(path.join(out, "iphone.svg"), iphone())
// Read here rather than at the start, so runs shooting different scenes at once keep each other's sizes.
const known = fs.existsSync(manifest) ? JSON.parse(fs.readFileSync(manifest, "utf8")) : {}
fs.writeFileSync(manifest, `${JSON.stringify(Object.fromEntries(Object.entries({ ...known, ...sizes }).sort()), null, 2)}\n`)
