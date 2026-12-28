/**
 * The home page's card, and each tour's: Realm's window in the landing page's sky, under the name.
 * scripts/home-card.mjs writes it as a still, and scripts/moving-cards.mjs draws a moving card's frames with it.
 *
 * Laid out by next/og in the faces and on the column of the cards drawn at build.
 */
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

import { ImageResponse } from "next/og.js"
import { createElement as h } from "react"

import { CARD, COLUMN, PAD } from "../lib/og/layout.ts"

const siteRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
export const file = (name) => path.join(siteRoot, name)

// sharp is Next's own image encoder; the site does not depend on it directly, so it is found through Next.
const fromSite = createRequire(file("package.json"))
export const sharp = createRequire(fs.realpathSync(fromSite.resolve("next/package.json")))("sharp")

const INK = "#1a1c1f"
const INK_2 = "#606163"
const RULE = "rgba(26, 28, 31, 0.16)"

/** Where the white ends and the sky begins. */
export const HORIZON = 206
/** The window: as wide as the column less its insets, running off the foot of the card. */
export const WINDOW = { left: COLUMN.left + PAD, top: HORIZON + 48, width: COLUMN.width - 2 * PAD }
const RADIUS = 18

export const uri = (type, bytes) => `data:image/${type};base64,${bytes.toString("base64")}`
export const at = (left, top, width, height, style = {}) => ({ position: "absolute", left, top, width, height, ...style })

const fonts = [
  { name: "Inter", data: fs.readFileSync(file("lib/og/fonts/Inter-400.ttf")), weight: 400 },
  { name: "Inter", data: fs.readFileSync(file("lib/og/fonts/Inter-580.ttf")), weight: 600 },
]
const mark = uri("svg+xml", fs.readFileSync(file("public/realm-mark.svg")))
const node = uri("svg+xml", Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="16"><path fill="${INK}" d="M4.5 0H13.5L18 8L13.5 16H4.5L0 8Z"/></svg>`))

/** The sky under the card, from its horizon down. */
export const sky = await sharp(file("public/landing/sky-light-3840.avif"))
  .extract({ left: 0, top: 1500, width: 3840, height: Math.round((3840 * (CARD.height - HORIZON)) / CARD.width) })
  .resize(CARD.width, CARD.height - HORIZON)
  .png()
  .toBuffer()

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
export const lights = ["#ff5f57", "#febc2e", "#28c840"].map((colour, index) => {
  const point = WINDOW.width / 1320
  return h("div", { key: colour, style: at((18 + index * 20) * point, 14 * point, 12 * point, 12 * point, { borderRadius: 6, backgroundColor: colour }) })
})

/** The card as a PNG. `behind` is the sky it stands on. */
export async function homeFace({ words, aside, picture, over, behind = sky }) {
  const edges = [COLUMN.left, COLUMN.left + COLUMN.width]
  const height = CARD.height - WINDOW.top
  const card = h(
    "div",
    { style: { display: "flex", position: "relative", ...CARD, backgroundColor: "#fff", fontFamily: "Inter", color: INK } },
    h("img", { src: uri("png", behind), style: at(0, HORIZON, CARD.width, CARD.height - HORIZON) }),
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
  return Buffer.from(await new ImageResponse(card, { ...CARD, fonts }).arrayBuffer())
}
