// Local proof, not part of the build: the landing page's hero text never sits on a busy picture, and
// holds its contrast, in light and dark, over the sky (`data-sky`) and, at /worlds, over the Worlds
// hero drawn as its one still frame (`?anim=off`, as under Reduce Motion). Every word is hidden
// (visibility, so nothing moves) and photographed again, and the ground inside each line of the copy is
// read line by line (Range.getClientRects per text node). A line fails if more than BUSY of its ground
// strays more than STEP levels from the line's median, as a tile's frame or a pane would, or if the
// text's own colour falls under MIN_CONTRAST against the worst of that ground. Words on a button stand
// on its own fill, so they are left to scripts/check-contrast.mjs.
//
//   node scripts/check-hero-text.mjs <url> <out-dir> <cdp-port>
//
// Needs a headless Chrome already listening on <cdp-port> (--use-angle=metal for WebGL). Writes
// measures.json, a summary to stdout, and hero stills (with and without text) at 1440 and 390 in each
// mode, and exits 1 if any line fails.

import { writeFileSync } from "node:fs"
import { join } from "node:path"
import { inflateSync } from "node:zlib"

const [base, out, port] = process.argv.slice(2)
if (!base || !out || !port) throw new Error("usage: check-hero-text.mjs <url> <out-dir> <cdp-port>")
const url = `${base}${base.includes("?") ? "&" : "?"}anim=off`

const WIDTHS = [
  { w: 1440, h: 900 },
  { w: 1280, h: 800 },
  { w: 1024, h: 768 },
  { w: 390, h: 844, mobile: true },
]
const DPR = 2
/** Levels (of 255, on the brightest channel) a ground pixel may stray from its line's median. */
const STEP = 24
/** The share of a line's ground that may stray that far: a few dither dots, never a picture. */
const BUSY = 0.06
/** WCAG AA for body text, against the 2nd percentile of the line's ground. */
const MIN_CONTRAST = 4.5

// ---- CDP ----
const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === "page")
const ws = new WebSocket(target.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener("open", r, { once: true }))
let seq = 0
const pending = new Map()
ws.addEventListener("message", (m) => {
  const msg = JSON.parse(m.data)
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id)
    pending.delete(msg.id)
    msg.error ? reject(new Error(JSON.stringify(msg.error))) : resolve(msg.result)
  }
})
const send = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const id = ++seq
    pending.set(id, { resolve, reject })
    ws.send(JSON.stringify({ id, method, params }))
  })
const evaluate = async (fn, ...args) => {
  const r = await send("Runtime.evaluate", {
    expression: `(${fn})(...${JSON.stringify(args)})`,
    awaitPromise: true,
    returnByValue: true,
  })
  if (r.exceptionDetails) throw new Error(JSON.stringify(r.exceptionDetails))
  return r.result.value
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// ---- PNG (8-bit RGB/RGBA, as Chrome writes them) ----
function decodePng(buf) {
  let pos = 8
  let width = 0
  let height = 0
  let channels = 0
  const idat = []
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos)
    const type = buf.toString("ascii", pos + 4, pos + 8)
    const data = buf.subarray(pos + 8, pos + 8 + len)
    if (type === "IHDR") {
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      if (data[8] !== 8 || data[12] !== 0) throw new Error("unsupported png")
      channels = { 2: 3, 6: 4 }[data[9]]
      if (!channels) throw new Error(`png colour type ${data[9]}`)
    } else if (type === "IDAT") idat.push(data)
    pos += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat))
  const stride = width * channels
  const px = Buffer.alloc(height * stride)
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1))
    for (let x = 0; x < stride; x++) {
      const a = x >= channels ? px[y * stride + x - channels] : 0
      const b = y > 0 ? px[(y - 1) * stride + x] : 0
      const c = x >= channels && y > 0 ? px[(y - 1) * stride + x - channels] : 0
      let v = row[x]
      if (f === 1) v += a
      else if (f === 2) v += b
      else if (f === 3) v += (a + b) >> 1
      else if (f === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      px[y * stride + x] = v & 255
    }
  }
  return {
    width,
    height,
    at: (x, y) => { const i = y * stride + x * channels; return Math.max(px[i], px[i + 1], px[i + 2]) },
    rgb: (x, y) => { const i = y * stride + x * channels; return [px[i], px[i + 1], px[i + 2]] },
  }
}

const shot = async (clip) => Buffer.from((await send("Page.captureScreenshot", { format: "png", ...(clip ? { clip } : {}) })).data, "base64")

// ---- In the page ----
function lines() {
  const hero = document.querySelector("main > section")
  // A header outside the hero is fixed over its sky, so its words are read as well.
  const regions = [document.querySelector("main > header"), hero].filter(Boolean)
  const nodes = regions.flatMap((region) => {
    const walker = document.createTreeWalker(region, NodeFilter.SHOW_TEXT)
    const found = []
    for (let n = walker.nextNode(); n; n = walker.nextNode()) found.push(n)
    return found
  })
  const out = []
  const range = document.createRange()
  for (const n of nodes) {
    if (!n.textContent.trim()) continue
    const el = n.parentElement
    if (el.closest("section header, [aria-hidden=true], script, legend")) continue
    const box = el.getBoundingClientRect()
    if (box.width === 0 || getComputedStyle(el).display === "none") continue
    const named = el.closest("[class]")
    // A link with no face of its own stands on the sky like any other words.
    const control = el.closest("a, button, label")
    const cls = named ? String(named.className).split(/\s+/)[0].replace(/^.*?_(.*?)__.*$/, "$1") : el.tagName
    // A tab slid out of its strip is not on the screen to be read.
    const strip = el.closest("[data-tabs]")?.getBoundingClientRect()
    range.selectNodeContents(n)
    for (const r of range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue
      if (strip && (r.left >= strip.right || r.right <= strip.left)) continue
      out.push({
        text: n.textContent.trim().slice(0, 40),
        where: `${el.tagName.toLowerCase()}.${cls}`,
        color: getComputedStyle(el).color,
        onButton: !!control && (control.tagName === "LABEL" || getComputedStyle(control).backgroundColor !== "rgba(0, 0, 0, 0)"),
        x: r.left + scrollX,
        y: r.top + scrollY,
        w: r.width,
        h: r.height,
      })
    }
  }
  const canvas = hero.querySelector("canvas")
  return { lines: out, scene: !canvas ? "picture" : canvas.dataset.failed === undefined ? "drawn" : "fallback" }
}

async function settle() {
  await evaluate(async () => {
    await document.fonts.ready
    await Promise.all([...document.images].filter((i) => !i.complete && i.loading !== "lazy").map((i) => i.decode().catch(() => {})))
    // The panes are textures, drawn again once each has loaded.
    await new Promise((r) => setTimeout(r, 2500))
  })
}

const hide = () =>
  evaluate(() => {
    const s = document.createElement("style")
    s.id = "hide-text"
    s.textContent = "body * { visibility: hidden !important } canvas, [data-sky], [data-sky] * { visibility: visible !important }"
    document.head.append(s)
    return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
  })
const show = () => evaluate(() => { document.getElementById("hide-text")?.remove(); return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))) })

const luminance = ([r, g, b]) => {
  const lin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}
const contrast = (a, b) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}
const rgbOf = (css) => css.match(/[\d.]+/g).slice(0, 3).map(Number)

const report = []
const failures = []
await send("Page.enable")
await send("Runtime.enable")
for (const mode of ["dark", "light"]) {
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: mode }] })
  for (const { w, h, mobile } of WIDTHS) {
    await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: DPR, mobile: !!mobile })
    await send("Page.navigate", { url })
    await sleep(500)
    await evaluate(() => new Promise((r) => (document.readyState === "complete" ? r() : addEventListener("load", r, { once: true }))))
    await evaluate(() => localStorage.clear())
    await settle()
    await evaluate(() => scrollTo(0, 0))
    const page = await evaluate(lines)
    if (w === 1440 || w === 390) writeFileSync(join(out, `hero-${mode}-${w}.png`), await shot())
    await hide()
    const hidden = await shot()
    const png = decodePng(hidden)
    if (w === 1440 || w === 390) writeFileSync(join(out, `hero-${mode}-${w}-text-hidden.png`), hidden)
    await show()

    const rows = page.lines.map((l) => {
      const vals = []
      const rgbs = []
      const x0 = Math.max(0, Math.floor(l.x * DPR))
      const x1 = Math.min(png.width, Math.ceil((l.x + l.w) * DPR))
      const y0 = Math.max(0, Math.floor(l.y * DPR))
      const y1 = Math.min(png.height, Math.ceil((l.y + l.h) * DPR))
      for (let y = y0; y < y1; y++)
        for (let x = x0; x < x1; x++) {
          vals.push(png.at(x, y))
          rgbs.push(png.rgb(x, y))
        }
      const median = [...vals].sort((a, b) => a - b)[vals.length >> 1]
      const busy = vals.filter((v) => Math.abs(v - median) > STEP).length / vals.length
      const ink = rgbOf(l.color)
      const ratios = rgbs.map((c) => contrast(ink, c)).sort((a, b) => a - b)
      const worst = ratios[Math.floor(ratios.length * 0.02)]
      return { ...l, median, busy: +busy.toFixed(4), contrast: +worst.toFixed(2) }
    })
    const bad = rows.filter((r) => !r.onButton && (r.busy > BUSY || r.contrast < MIN_CONTRAST))
    for (const r of bad) failures.push(`${mode} ${w}: ${r.where} "${r.text}" busy ${r.busy}, contrast ${r.contrast}`)
    const read = rows.filter((r) => !r.onButton)
    const entry = {
      mode,
      width: w,
      scene: page.scene,
      lines: read.length,
      busiest: Math.max(...read.map((r) => r.busy)),
      lowestContrast: Math.min(...read.map((r) => r.contrast)),
      failing: bad.length,
      rows,
    }
    report.push(entry)
    const { rows: _, ...short } = entry
    console.log(JSON.stringify(short))
  }
}
writeFileSync(join(out, "measures.json"), JSON.stringify(report, null, 2))
ws.close()
if (failures.length) {
  console.error(`Hero text on a busy picture or under ${MIN_CONTRAST} : 1:\n${failures.join("\n")}`)
  process.exit(1)
}
console.log("Every line of the hero's copy stands on quiet ground with its contrast held, in light and dark.")
