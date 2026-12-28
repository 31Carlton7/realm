/**
 * Draws the landing page's sky (scripts/landing-art/sky.html) and encodes it into public/landing/.
 *
 *   node scripts/render-sky.mjs [name…]            every picture, or the ones named
 *   node scripts/render-sky.mjs --draft [name…]    a small PNG of each into .captures/sky, to look at
 *
 * AVIF in Display P3 at each width, and one sRGB WebP for a browser without AVIF. The grain over the sky
 * is not in the files: it is a small tile (render-grain.mjs) the stylesheet lays on at the screen's own pixels, so it stays
 * sharp at any size and the pictures stay small.
 */
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { pool, sleep, withChrome } from "./landing-art/chrome.mjs"

// Next's own sharp, so the site needs no dependency for it.
const sharp = createRequire(createRequire(import.meta.url).resolve("next/package.json"))("sharp")
const here = path.dirname(fileURLToPath(import.meta.url))
const out = path.resolve(here, "../public/landing")
const [draft, only] = [process.argv.includes("--draft"), process.argv.slice(2).filter((arg) => arg !== "--draft")]

const HERO = { width: 3840, height: 3440, eye: [0.5, 0.2], widths: [1280, 1920, 2880, 3840] }
// The light comes in from a corner: the window on a stage covers its middle.
const STAGE = { width: 2496, height: 1664, widths: [828, 1248, 1872, 2496] }
const CLOSE = { width: 2880, height: 1280, eye: [0.5, 0.42], widths: [1280, 1920, 2880] }
const PICTURES = [
  { ...HERO, name: "sky-light", look: "light", seed: 21.3 },
  { ...HERO, name: "sky-dark", look: "dark", seed: 21.3 },
  { ...STAGE, name: "stage-a-light", look: "light", eye: [0.08, 0.06], seed: 7.7 },
  { ...STAGE, name: "stage-a-dark", look: "dark", eye: [0.08, 0.06], seed: 7.7 },
  { ...STAGE, name: "stage-b-light", look: "light", eye: [0.94, 0.1], seed: 13.4 },
  { ...STAGE, name: "stage-b-dark", look: "dark", eye: [0.94, 0.1], seed: 13.4 },
  { ...CLOSE, name: "close-light", look: "light", seed: 3.1 },
  { ...CLOSE, name: "close-dark", look: "dark", seed: 3.1 },
]

fs.mkdirSync(out, { recursive: true })
await withChrome((open) =>
  pool(PICTURES.filter(({ name }) => only.length === 0 || only.includes(name)), draft ? 2 : 1, async () => {
    const { send, run } = await open()
    await send("Page.navigate", { url: pathToFileURL(path.join(here, "landing-art/sky.html")).href })
    await sleep(500)
    return async ({ name, look, width, height, eye, seed, widths }) => {
      const scale = draft ? 1200 / width : 1
      const png = Buffer.from(await run(`draw(${JSON.stringify(look)}, ${Math.round(width * scale)}, ${Math.round(height * scale)}, ${JSON.stringify(eye)}, ${seed})`), "base64")
      if (draft) {
        fs.mkdirSync(path.join(here, "../.captures/sky"), { recursive: true })
        fs.writeFileSync(path.join(here, `../.captures/sky/${name}.png`), png)
        return
      }
      await Promise.all([
        ...widths.map((w) => sharp(png, { ignoreIcc: true }).resize(w).keepIccProfile().avif({ quality: 62, effort: 5, chromaSubsampling: "4:4:4" }).toFile(path.join(out, `${name}-${w}.avif`))),
        sharp(png).resize(1920).webp({ quality: 82, smartSubsample: true }).toFile(path.join(out, `${name}-1920.webp`)),
      ])
      console.log(name)
    }
  }),
)
