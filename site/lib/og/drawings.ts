/**
 * The docs cards' line drawings, one per group of pages and one for the docs home: the landing page's
 * plates and wires (components/ruled/Drawings.tsx) in white on the sky, each with the mark in it once.
 * Strings of SVG rather than components, because Satori sets an SVG as a picture.
 */
import { DRAWING } from "@/lib/og/layout"

const MID = DRAWING.width / 2

const GLASS = `fill="#fff" fill-opacity="0.2" stroke="#fff" stroke-opacity="0.95" stroke-width="2.5" stroke-linejoin="round"`
const PAPER = `fill="#fff" stroke="#fff" stroke-width="6" stroke-linejoin="round"`
const WIRE = `fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"`
const GUIDE = `fill="none" stroke="#fff" stroke-opacity="0.85" stroke-width="2.5" stroke-dasharray="2 9" stroke-linecap="round"`

/** A square lying flat, `r` from its middle to its left and right corners. */
const flat = (x: number, y: number, r: number, look = GLASS) => `<path ${look} d="M${x} ${y - r / 2}L${x + r} ${y}L${x} ${y + r / 2}L${x - r} ${y}Z"/>`

/** The same square with a thickness of `h`: its two near sides under it. */
const block = (x: number, y: number, r: number, h: number, look = GLASS) =>
  `<path ${look} d="M${x - r} ${y}L${x} ${y + r / 2}L${x + r} ${y}V${y + h}L${x} ${y + r / 2 + h}L${x - r} ${y + h}ZM${x} ${y + r / 2}V${y + r / 2 + h}"/>${flat(x, y, r, look)}`

const guides = (x: number, r: number, from: number, to: number) => `<path ${GUIDE} d="M${x - r} ${from}V${to}M${x + r} ${from}V${to}M${x} ${from + r / 2}V${to + r / 2}"/>`

/** A pane standing on its edge, facing left, with its far top corner higher than its near one. */
const pane = (x: number, y: number, w: number, h: number, look: string, inside = "") =>
  `<g transform="matrix(1 -0.5 0 1 ${x} ${y})"><rect ${look} width="${w}" height="${h}" rx="10"/>${inside}</g>`

export type DrawingName = "docs" | "start" | "agents" | "beside" | "extend" | "reference" | "about"

/** The mark with its middle at `x` and `y`, `r` from there to its left and right corners. A plate holds one up to 0.4 of its own `r`. */
type Mark = (x: number, y: number, r: number) => string

/** `lifts` raises the docs home's six plates, the lowest first, for its moving card (scripts/moving-cards.mjs). */
const DRAWINGS: Record<DrawingName, (mark: Mark, lifts: readonly number[]) => string> = {
  // Six groups of pages, one plate each.
  docs: (mark, lifts) => {
    const height = (plate: number) => 480 - plate * 58 - (lifts[plate] ?? 0)
    return [0, 1, 2, 3, 4].map((plate) => flat(MID, height(plate), 176)).join("") + flat(MID, height(5), 176, PAPER) + mark(MID, height(5), 62)
  },

  // The app coming down onto your computer.
  start: (mark) => block(MID, 420, 176, 44) + guides(MID, 136, 200, 420) + flat(MID, 420, 136) + flat(MID, 200, 136, PAPER) + mark(MID, 200, 50),

  // One agent at the head, and the ones it hands the parts to.
  agents: (mark) => {
    const hands = [
      [MID - 128, 404],
      [MID, 468],
      [MID + 128, 404],
    ] as const
    return hands.map(([x, y]) => `<path ${WIRE} d="M${MID} 260C${MID} 340 ${x} 300 ${x} ${y}"/>${block(x, y, 62, 22)}`).join("") + flat(MID, 214, 144, PAPER) + mark(MID, 214, 52)
  },

  // Panes standing side by side: a page of writing, a terminal, a browser.
  beside: (mark) =>
    pane(236, 248, 196, 236, GLASS, `<path ${WIRE} d="M24 40H112M24 72H160M24 104H144M24 136H160"/>`) +
    pane(162, 300, 196, 236, GLASS, `<path ${WIRE} d="M26 34L42 48L26 62M56 64H86"/>`) +
    pane(88, 352, 196, 236, PAPER, `<path fill="none" stroke="#1a1c1f" stroke-opacity="0.25" stroke-width="2.5" d="M0 40H196"/><circle cx="20" cy="20" r="5" fill="#ff5f57"/><circle cx="38" cy="20" r="5" fill="#febc2e"/><circle cx="56" cy="20" r="5" fill="#28c840"/>`) +
    mark(186, 444, 50),

  // Everything that plugs in, wired to one place.
  extend: (mark) => {
    const ends = [
      [MID - 148, 176],
      [MID + 148, 176],
      [MID - 148, 454],
      [MID + 148, 454],
    ] as const
    return (
      ends.map(([x, y]) => `<path ${WIRE} d="M${x} ${y}V${y < 315 ? 252 : 366}Q${x} ${y < 315 ? 290 : 328} ${MID} 315"/>`).join("") +
      ends.map(([x, y]) => block(x, y, 58, 20)).join("") +
      flat(MID, 315, 140, PAPER) +
      mark(MID, 315, 50)
    )
  },

  // Four of a keyboard's keys, the far one raised.
  reference: (mark) => {
    const far = 322
    const keys = [
      [MID - 94, far + 47],
      [MID + 94, far + 47],
      [MID, far + 94],
    ] as const
    return (
      flat(MID, far, 86) +
      guides(MID, 86, far - 104, far) +
      block(MID, far - 104, 86, 24, PAPER) +
      mark(MID, far - 104, 33) +
      keys.map(([x, y]) => block(x, y, 86, 24)).join("")
    )
  },

  // Realm taken apart into its layers.
  about: (mark) => {
    const lines = [1, 2, 3].map((n) => `M${MID - 176 + n * 44} ${454 - n * 22}l176 88M${MID - 176 + n * 44} ${454 + n * 22}l176 -88`).join("")
    return (
      flat(MID, 454, 176) +
      `<path ${WIRE} stroke-opacity="0.6" d="${lines}"/>` +
      guides(MID, 176, 194, 454) +
      block(MID, 324, 176, 26) +
      flat(MID, 194, 176, PAPER) +
      mark(MID, 194, 62)
    )
  },
}

/** The docs' groups by title (content/docs/index.ts). A page in no group takes the docs home's drawing. */
const GROUPS: Record<string, DrawingName> = {
  "Start here": "start",
  "Work with agents": "agents",
  "Beside the session": "beside",
  "Extend Realm": "extend",
  Reference: "reference",
  "About Realm": "about",
}

export const drawingFor = (group: string | undefined): DrawingName => GROUPS[group ?? ""] ?? "docs"

/** A drawing as an SVG file, given the mark's own (public/realm-mark.svg). */
export function drawing(name: DrawingName, markSvg: string, lifts: readonly number[] = []): string {
  const shape = markSvg.match(/<path[^>]+>/)![0]
  const mark: Mark = (x, y, r) => `<g transform="translate(${x - r} ${y - r * 1.2}) scale(${r / 20})">${shape}</g>`
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${DRAWING.width}" height="${DRAWING.height}" viewBox="0 0 ${DRAWING.width} ${DRAWING.height}">${DRAWINGS[name](mark, lifts)}</svg>`
}
