/** The teammates in the landing page's pictures, drawn by the app's own icon (lib/teammate-icon). */
import { BADGE, EYE, eyeStrokes, leadStar } from "../../lib/teammate-icon/marks.ts"
import { SHAPE_GEO } from "../../lib/teammate-icon/shapes.ts"

/** The Lead's is the app's starter icon; the rest are shapes and colours from its picker. */
const TEAM = {
  Lead: { shape: "circle", hue: 264, chroma: 0.014, lead: true },
  Reviewer: { shape: "hexagon", hue: 260, chroma: 0.15 },
  QA: { shape: "cloud", hue: 188, chroma: 0.106 },
  "Docs writer": { shape: "flower", hue: 350, chroma: 0.15 },
  Editor: { shape: "drop", hue: 300, chroma: 0.15 },
  Researcher: { shape: "hexagon", hue: 155, chroma: 0.13 },
  Bookkeeper: { shape: "squircle", hue: 65, chroma: 0.14 },
  Planner: { shape: "pill", hue: 235, chroma: 0.13 },
  Tutor: { shape: "triangle", hue: 45, chroma: 0.16 },
}

function icon(name, size) {
  const { shape, hue, chroma, lead } = TEAM[name]
  const { prims, face } = SHAPE_GEO[shape]
  const eyes = eyeStrokes(face, size), star = leadStar(size)
  // One mask per size: a page shows the Lead in several places at one size, and they share it.
  const mask = lead ? `<mask id="lead${size}" maskUnits="userSpaceOnUse" x="-8" y="-8" width="80" height="80"><rect x="-8" y="-8" width="80" height="80" fill="#fff"/><path d="${star.d}" fill="#000" stroke="#000" stroke-width="${star.cut}" stroke-linejoin="round"/></mask>` : ""
  const body = prims.map((p) => ("circle" in p ? `<circle cx="${p.circle[0]}" cy="${p.circle[1]}" r="${p.circle[2]}"/>` : `<path d="${p.d}"/>`)).join("")
  return `<svg width="${size}" height="${size}" viewBox="0 0 64 64" style="display:block;flex:none;overflow:visible">${mask}<g${lead ? ` mask="url(#lead${size})"` : ""}><g fill="oklch(0.645 ${chroma} ${hue})">${body}</g><path d="${eyes.d}" fill="none" stroke="${EYE}" stroke-width="${eyes.width}" stroke-linecap="round"/></g>${lead ? `<path d="${star.d}" fill="${BADGE}" stroke="${BADGE}" stroke-width="${star.soften}" stroke-linejoin="round"/>` : ""}</svg>`
}

/** Every teammate at the sizes the pages draw them. */
export const teammates = Object.fromEntries(Object.keys(TEAM).map((name) => [name, Object.fromEntries([16, 24, 26].map((size) => [size, icon(name, size)]))]))
