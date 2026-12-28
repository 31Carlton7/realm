/**
 * Draws the grain that lies over the landing page's sky: one 192px tile of black and white specks,
 * mostly clear, that components/ruled/ruled.module.css repeats at the screen's own pixels. The numbers
 * are seeded, so a second run writes the same file.
 *
 *   node scripts/render-grain.mjs
 */
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

const sharp = createRequire(createRequire(import.meta.url).resolve("next/package.json"))("sharp")
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public/landing/grain.png")
const SIZE = 192

/** mulberry32 */
let state = 7
const random = () => {
  state = (state + 0x6d2b79f5) | 0
  let t = Math.imul(state ^ (state >>> 15), 1 | state)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const pixels = Buffer.alloc(SIZE * SIZE * 4)
for (let i = 0; i < SIZE * SIZE; i++) {
  const value = (random() + random() + random()) / 3 - 0.5
  const shade = value > 0 ? 255 : 0
  const strength = Math.round(Math.min(3, Math.abs(value) * 11))
  pixels.set([shade, shade, shade, strength * 14], i * 4)
}
await sharp(pixels, { raw: { width: SIZE, height: SIZE, channels: 4 } }).png({ palette: true, colours: 8, compressionLevel: 9, effort: 10 }).toFile(out)
