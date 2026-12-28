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
 * Laid out by next/og in the faces and on the column of the cards drawn at build. These are JPEGs drawn
 * ahead of the build because they are mostly picture: a seventh of the size they would be as PNGs.
 */
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { ImageResponse } from "next/og.js"
import { createElement as h } from "react"

import { CARD, COLUMN, DRAWING, PAD } from "../lib/og/layout.ts"

const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const file = (name) => path.join(siteRoot, name)

// sharp is Next's own image encoder; the site does not depend on it directly, so it is found through Next.
const fromSite = createRequire(file("package.json"))
const sharp = createRequire(fs.realpathSync(fromSite.resolve("next/package.json")))("sharp")

const INK = "#1a1c1f"
const INK_2 = "#606163"
const RULE = "rgba(26, 28, 31, 0.16)"

/** Where the white ends and the sky begins. */
const HORIZON = 206
/** The window: as wide as the column less its insets, running off the foot of the card. */
const WINDOW = { left: COLUMN.left + PAD, top: HORIZON + 48, width: COLUMN.width - 2 * PAD }
const RADIUS = 18

const uri = (type, bytes) => `data:image/${type};base64,${bytes.toString("base64")}`
const at = (left, top, width, height, style = {}) => ({ position: "absolute", left, top, width, height, ...style })

const fonts = [
  { name: "Inter", data: fs.readFileSync(file("lib/og/fonts/Inter-400.ttf")), weight: 400 },
  { name: "Inter", data: fs.readFileSync(file("lib/og/fonts/Inter-580.ttf")), weight: 600 },
]
const mark = uri("svg+xml", fs.readFileSync(file("public/realm-mark.svg")))
const node = uri("svg+xml", Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="16"><path fill="${INK}" d="M4.5 0H13.5L18 8L13.5 16H4.5L0 8Z"/></svg>`))
const play = uri("svg+xml", Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="112" height="112"><circle cx="56" cy="56" r="56" fill="#fff"/><path fill="${INK}" stroke="${INK}" stroke-width="6" stroke-linejoin="round" d="M46 36L80 56L46 76Z"/></svg>`))

const sky = uri(
  "png",
  await sharp(file("public/landing/sky-light-3840.avif"))
    .extract({ left: 0, top: 1500, width: 3840, height: Math.round((3840 * (CARD.height - HORIZON)) / CARD.width) })
    .resize(CARD.width, CARD.height - HORIZON)
    .png()
    .toBuffer(),
)

/** The top of a picture at the window's width, as much of it as the card shows. */
const cropped = async (name) =>
  uri(
    "png",
    await sharp(file(name))
      .resize({ width: WINDOW.width })
      .extract({ left: 0, top: 0, width: WINDOW.width, height: CARD.height - WINDOW.top })
      .png()
      .toBuffer(),
  )

/** The three window buttons, which the app's pictures leave room for: 12 points each, on a window 1320 points wide. */
const lights = ["#ff5f57", "#febc2e", "#28c840"].map((colour, index) => {
  const point = WINDOW.width / 1320
  return h("div", { key: colour, style: at((18 + index * 20) * point, 14 * point, 12 * point, 12 * point, { borderRadius: 6, backgroundColor: colour }) })
})

async function draw(folder, { words, aside, picture, over }) {
  const edges = [COLUMN.left, COLUMN.left + COLUMN.width]
  const height = CARD.height - WINDOW.top
  const card = h(
    "div",
    { style: { display: "flex", position: "relative", ...CARD, backgroundColor: "#fff", fontFamily: "Inter", color: INK } },
    h("img", { src: sky, style: at(0, HORIZON, CARD.width, CARD.height - HORIZON) }),
    ...edges.map((x) => h("div", { style: at(x - 1, 0, 2, HORIZON, { backgroundColor: RULE }) })),
    ...edges.map((x) => h("img", { src: node, style: at(x - 9, HORIZON - 8, 18, 16) })),
    h(
      "div",
      { style: at(COLUMN.left, 0, COLUMN.width, HORIZON, { display: "flex", alignItems: "center", padding: `0 ${PAD}px` }) },
      h("img", { src: mark, width: 100, height: 120 }),
      h("div", { style: { display: "flex", marginLeft: 24, fontSize: 116, fontWeight: 600, lineHeight: 1, letterSpacing: -5.2 } }, words),
      aside && h("div", { style: { display: "flex", marginLeft: "auto", width: 300, justifyContent: "flex-end", textAlign: "right", fontSize: 42, lineHeight: 1.16, letterSpacing: -1.2, color: INK_2 } }, aside),
    ),
    h(
      "div",
      { style: at(WINDOW.left, WINDOW.top, WINDOW.width, height, { display: "flex", overflow: "hidden", borderRadius: `${RADIUS}px ${RADIUS}px 0 0`, backgroundColor: "rgba(246, 247, 249, 0.86)", boxShadow: "0 0 0 1px rgba(12, 24, 56, 0.24), 0 24px 64px rgba(12, 28, 72, 0.4)" }) },
      h("img", { src: await cropped(picture), width: WINDOW.width, height }),
      ...over,
    ),
  )
  const png = Buffer.from(await new ImageResponse(card, { ...CARD, fonts }).arrayBuffer())
  const jpeg = await sharp(png).jpeg({ quality: 88, chromaSubsampling: "4:4:4", mozjpeg: true }).toBuffer()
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
