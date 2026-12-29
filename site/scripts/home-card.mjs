/**
 * Draw the home page's share card and each tour's, and the sky of the docs' cards.
 *
 *   node scripts/home-card.mjs   # or: pnpm capture:cards; again when the landing page's pictures change
 *
 * Writes:
 *   app/opengraph-image.jpg, app/twitter-image.jpg   Realm's window (scripts/shoot-landing.mjs) in the
 *     landing page's sky, under the name and the headline. Every page without a card of its own shows it.
 *   app/tour/<tour>/opengraph-image.jpg, twitter-image.jpg   the same with the tour's first frame
 *   public/og/stage.jpg   the sky the docs' cards draw on (lib/og/card.tsx)
 * The alt text beside each picture is written by hand. Run `next build` again after.
 *
 * Laid out by scripts/home-face.mjs. These are JPEGs drawn ahead of the build because they are mostly
 * picture: a seventh of the size they would be as PNGs.
 */
import fs from "node:fs"

import { createElement as h } from "react"

import { CARD, DRAWING } from "../lib/og/layout.ts"
import { at, file, homeFace, lights, sharp, uri, WINDOW } from "./home-face.mjs"

const INK = "#1a1c1f"

const play = uri("svg+xml", Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="112" height="112"><circle cx="56" cy="56" r="56" fill="#fff"/><path fill="${INK}" stroke="${INK}" stroke-width="6" stroke-linejoin="round" d="M46 36L80 56L46 76Z"/></svg>`))

async function draw(folder, card) {
  const jpeg = await sharp(await homeFace(card)).jpeg({ quality: 88, chromaSubsampling: "4:4:4", mozjpeg: true }).toBuffer()
  for (const network of ["opengraph", "twitter"]) fs.writeFileSync(file(`app/${folder}${network}-image.jpg`), jpeg)
  console.log(`wrote app/${folder}opengraph-image.jpg and twitter-image.jpg (${jpeg.length >> 10} KB)`)
}

const button = h("img", { key: "play", src: play, style: at((WINDOW.width - 112) / 2, (CARD.height - WINDOW.top - 112) / 2, 112, 112) })

await draw("", { words: "Realm", aside: "A space for every project.", picture: "public/landing/space-site-light-3960.avif", over: lights })
await draw("tour/3-0-3/", { words: "Realm 3 tour", picture: "public/tour/3-0-3-poster.webp", over: [button] })
await draw("tour/3-1/", { words: "Realm 3.1 tour", picture: "public/tour/3-1-poster.webp", over: [button] })

await sharp(file("public/landing/stage-a-light-2496.avif"))
  .extract({ left: 1176, top: 0, width: 1320, height: 1664 })
  .resize(DRAWING.width, DRAWING.height, { fit: "cover" })
  .jpeg({ quality: 88, mozjpeg: true })
  .toFile(file("public/og/stage.jpg"))
console.log("wrote public/og/stage.jpg")
