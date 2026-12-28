/**
 * An iPhone 17 Pro from the front, in deep blue, as a drawing: 434 by 906 points round a screen of 402 by
 * 874, with a hole where the screen goes. It is drawn here because Apple's own device pictures may not be
 * passed on, and because a drawing stays sharp at any size.
 */
export const PHONE = { width: 434, height: 906, screen: { x: 16, y: 16, width: 402, height: 874, radius: 62 } }

/** Room at each side for the buttons. */
const SIDE = 3

/** A rectangle with the corner Apple draws: the curve starts well before the radius does. */
export function continuous(x, y, w, h, r) {
  const corner = [[1.528665, 0], [1.08849296, 0, 0.86840694, 0, 0.63149379, 0.07491139], [0.37282392, 0.16905899, 0.16905899, 0.37282392, 0.07491139, 0.63149379], [0, 0.86840694, 0, 1.08849296, 0, 1.528665]]
  const spots = [(a, b) => [x + a * r, y + b * r], (a, b) => [x + b * r, y + h - a * r], (a, b) => [x + w - a * r, y + h - b * r], (a, b) => [x + w - b * r, y + a * r]]
  const n = (v) => Number(v.toFixed(3))
  let d = ""
  spots.forEach((spot, i) => {
    const [first, ...curves] = corner
    d += `${i ? "L" : "M"}${spot(...first).map(n).join(" ")}`
    for (const [a, b, c, e, f, g] of curves) d += `C${[...spot(a, b), ...spot(c, e), ...spot(f, g)].map(n).join(" ")}`
  })
  return `${d}Z`
}

/** The metal across its 5 points, from the outer edge in: [inset, top, middle, foot] of each band. */
const METAL = [
  [0, "#1a2232", "#141b29", "#10151f"],
  [0.5, "#5d6d8c", "#3a4761", "#2a3447"],
  [1.1, "#b9c7de", "#7485a4", "#4a5872"],
  [1.8, "#8696b3", "#526180", "#374259"],
  [2.6, "#5b6a88", "#3b4862", "#29334a"],
  [3.4, "#3d4a65", "#29344a", "#1d2637"],
  [4.2, "#222b3d", "#171e2c", "#121824"],
  [4.8, "#05070b", "#05070b", "#05070b"],
]

export function iphone() {
  const { width: w, height: h, screen } = PHONE
  const hole = continuous(screen.x, screen.y, screen.width, screen.height, screen.radius)
  const shape = (inset) => continuous(inset, inset, w - 2 * inset, h - 2 * inset, 78 - inset)
  const button = (side, y, tall) => {
    const x = side === "left" ? -2.4 : w - 1.6
    return `<rect x="${x}" y="${y}" width="4" height="${tall}" rx="1.3" fill="url(#key-${side})"/><rect x="${x}" y="${y}" width="4" height="${tall}" rx="1.3" stroke="#0d1320" stroke-width=".4"/>`
  }
  // Where the antennas' lines cross the frame.
  const seams = [[0, 92], [w - 5, 92], [0, h - 98], [w - 5, h - 98]].map(([x, y]) => `<rect x="${x}" y="${y}" width="5" height="5.5" fill="#0c1220" fill-opacity=".5"/>`).join("")
  const island = { x: w / 2 - 62.5, y: screen.y + 14, w: 125, h: 37 }
  const lens = { x: island.x + 106, y: island.y + 18.5 }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-SIDE} 0 ${w + 2 * SIDE} ${h}" width="${w + 2 * SIDE}" height="${h}" fill="none">
<defs>
${METAL.map(([, top, middle, foot], i) => `<linearGradient id="m${i}" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${top}"/><stop offset=".12" stop-color="${middle}"/><stop offset=".5" stop-color="${middle}"/><stop offset=".9" stop-color="${middle}"/><stop offset="1" stop-color="${foot}"/></linearGradient>`).join("\n")}
<linearGradient id="key-left"><stop stop-color="#7f90b0"/><stop offset=".4" stop-color="#4b5a78"/><stop offset="1" stop-color="#1b2334"/></linearGradient>
<linearGradient id="key-right"><stop stop-color="#1b2334"/><stop offset=".6" stop-color="#4b5a78"/><stop offset="1" stop-color="#7f90b0"/></linearGradient>
<radialGradient id="lens"><stop stop-color="#24346b"/><stop offset=".35" stop-color="#101a3a"/><stop offset=".7" stop-color="#0a0e1c"/><stop offset="1" stop-color="#07090f"/></radialGradient>
<clipPath id="ring"><path clip-rule="evenodd" d="${shape(0)}${hole}"/></clipPath>
</defs>
${button("left", 160, 33)}${button("left", 221, 62)}${button("left", 300, 62)}${button("right", 262, 102)}
<g clip-path="url(#ring)">
${METAL.map(([inset], i) => `<path d="${shape(inset)}" fill="url(#m${i})"/>`).join("\n")}
${seams}
<path d="${shape(5.3)}" stroke="#2b3650" stroke-width=".5" stroke-opacity=".8"/>
<rect x="${w / 2 - 34}" y="6.3" width="68" height="1.9" rx=".95" fill="#12151c"/>
</g>
<path d="${hole}" stroke="#000" stroke-width="1"/>
<rect x="${island.x}" y="${island.y}" width="${island.w}" height="${island.h}" rx="18.5" fill="#000"/>
<circle cx="${lens.x}" cy="${lens.y}" r="7.2" fill="url(#lens)"/>
<circle cx="${lens.x - 1.6}" cy="${lens.y - 1.8}" r="1.3" fill="#5a78d8" fill-opacity=".55"/>
</svg>`
}

/** The phone with `screen` (402 by 874 points of HTML) in it, `width` across. */
export const inPhone = (screen, width) => `
<div style="position:relative;width:${PHONE.width}px;height:${PHONE.height}px;zoom:${width / PHONE.width}">
  <div style="position:absolute;left:${PHONE.screen.x}px;top:${PHONE.screen.y}px;width:402px;height:874px;border-radius:58px;overflow:hidden">${screen}</div>
  <div style="position:absolute;left:${-SIDE}px;top:0">${iphone()}</div>
</div>`
