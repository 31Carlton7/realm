/**
 * The mountain in Ridgeline, the trail app the landing page's simulator runs: a height field from seeded
 * noise, drawn as a shaded relief map with contours, and a loop trail found over it. The app's chart is
 * the height along that trail, so the marker on the map and the marker on the chart agree.
 */
import { createRequire } from "node:module"

const sharp = createRequire(createRequire(import.meta.url).resolve("next/package.json"))("sharp")

/** The map in the app's points, and how many pixels a point is drawn with. */
export const MAP = { width: 402, height: 520 }
const DENSITY = 4
const FEET = 3.28084

const mix = (a, b, t) => a + (b - a) * t
const clamp = (x, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x))
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

function random(seed) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Simplex noise, -1 to 1: unlike noise on a square grid it leaves no straight creases in the shading. */
function simplex(seed) {
  const next = random(seed), order = Array.from({ length: 256 }, (_, i) => i)
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[order[i], order[j]] = [order[j], order[i]]
  }
  const turn = Array.from({ length: 256 }, (_, i) => [Math.cos((i / 256) * 2 * Math.PI), Math.sin((i / 256) * 2 * Math.PI)])
  const F = (Math.sqrt(3) - 1) / 2, G = (3 - Math.sqrt(3)) / 6
  const part = (i, j, x, y) => {
    const t = 0.5 - x * x - y * y
    if (t <= 0) return 0
    const [gx, gy] = turn[order[(i + order[j & 255]) & 255]]
    return t ** 4 * (gx * x + gy * y)
  }
  return (x, y) => {
    const s = (x + y) * F, i = Math.floor(x + s), j = Math.floor(y + s), t = (i + j) * G
    const x0 = x - i + t, y0 = y - j + t, a = x0 > y0 ? 1 : 0, b = 1 - a
    return 99 * (part(i, j, x0, y0) + part(i + a, j + b, x0 - a + G, y0 - b + G) + part(i + 1, j + 1, x0 - 1 + 2 * G, y0 - 1 + 2 * G))
  }
}

const SUMMIT = { x: 246, y: 178 }
const LAKE = { x: 112, y: 318, level: 1440 }
/** Metres across one point of the map. */
const METRES = 11
/** The land is worked out at two cells to a point, past the map's edges so nothing bends there. */
const CELL = 0.5, EDGE = 24
const COLS = MAP.width / CELL + 2 * EDGE, ROWS = MAP.height / CELL + 2 * EDGE

/** Heights in metres: ridges from noise, then worn down by running water, which is what makes them read as a mountain. */
function land() {
  const warp = simplex(5), ridge = simplex(23), swell = simplex(61)
  const z = new Float32Array(COLS * ROWS)
  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const px = (c - EDGE) * CELL, py = (r - EDGE) * CELL
      let x = px / 170 + warp(px / 300, py / 300) * 0.12, y = py / 170 + warp(px / 300 + 9, py / 300 + 4) * 0.12
      let sum = 0, gain = 0.5
      for (let o = 0; o < 5; o++) {
        sum += (1 - Math.abs(ridge(x, y)) * 1.25) * gain
        gain *= 0.44
        // Turned at every octave, so no two line up.
        ;[x, y] = [(x * 0.8 - y * 0.6) * 2.07 + 3.1, (x * 0.6 + y * 0.8) * 2.07 + 1.7]
      }
      const far = Math.hypot(px - SUMMIT.x, (py - SUMMIT.y) * 0.94)
      // A cone rather than a dome: the water cuts its gullies straight down from the top.
      const cone = Math.exp(-far / 92)
      const basin = Math.exp(-(((px - LAKE.x) / 40) ** 2 + ((py - LAKE.y) / 27) ** 2))
      const high = 1270 + 1180 * cone + 430 * sum * (0.75 + 0.5 * cone) + 190 * swell(px / 230, py / 230)
      const round = smooth(0.02, 0.2, basin)
      z[r * COLS + c] = mix(mix(high, Math.max(high, LAKE.level + 34 + 90 * (1 - basin)), round), LAKE.level - 30, smooth(0.3, 0.8, basin))
    }
  }
  erode(z)
  return z
}

/** Drops of rain, each taking soil from steep ground and leaving it on flat. */
function erode(z) {
  const next = random(7)
  for (let n = 0; n < 420_000; n++) {
    let x = next() * (COLS - 4) + 1, y = next() * (ROWS - 4) + 1, vx = 0, vy = 0, speed = 1, water = 1, soil = 0
    for (let life = 0; life < 46; life++) {
      const ix = Math.floor(x), iy = Math.floor(y), u = x - ix, v = y - iy, at = iy * COLS + ix
      const a = z[at], b = z[at + 1], c = z[at + COLS], d = z[at + COLS + 1]
      const gx = (b - a) * (1 - v) + (d - c) * v, gy = (c - a) * (1 - u) + (d - b) * u
      const old = a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v
      vx = vx * 0.12 - gx * 0.88
      vy = vy * 0.12 - gy * 0.88
      const size = Math.hypot(vx, vy)
      if (size < 1e-6) break
      vx /= size
      vy /= size
      x += vx
      y += vy
      if (x < 1 || y < 1 || x > COLS - 3 || y > ROWS - 3) break
      const jx = Math.floor(x), jy = Math.floor(y), p = x - jx, q = y - jy, to = jy * COLS + jx
      const drop = z[to] * (1 - p) * (1 - q) + z[to + 1] * p * (1 - q) + z[to + COLS] * (1 - p) * q + z[to + COLS + 1] * p * q - old
      const room = Math.max(-drop, 0.05) * speed * water * 2.6
      const change = drop > 0 ? -Math.min(drop, soil) : soil > room ? -(soil - room) * 0.3 : Math.min((room - soil) * 0.22, -drop)
      soil += change
      for (const [k, w] of [[0, (1 - u) * (1 - v)], [1, u * (1 - v)], [COLS, (1 - u) * v], [COLS + 1, u * v]]) z[at + k] -= change * w
      speed = Math.sqrt(Math.max(0, speed * speed - drop * 0.02))
      water *= 0.985
    }
  }
}

/** Reads a height between cells on a smooth curve, so contours drawn at several pixels to a cell have no corners. */
function reader(z) {
  const spline = (a, b, c, d, t) => (a * (1 - t) ** 3 + b * (3 * t ** 3 - 6 * t * t + 4) + c * (-3 * t ** 3 + 3 * t * t + 3 * t + 1) + d * t ** 3) / 6
  return (px, py) => {
    const x = clamp(px / CELL + EDGE, 1, COLS - 3), y = clamp(py / CELL + EDGE, 1, ROWS - 3)
    const c = Math.floor(x), r = Math.floor(y), u = x - c
    const row = (k) => {
      const at = (r + k) * COLS + c
      return spline(z[at - 1], z[at], z[at + 1], z[at + 2], u)
    }
    return spline(row(-1), row(0), row(1), row(2), y - r)
  }
}

/** The land's colours from the valley up, as [height, r, g, b]. */
const LAND = {
  light: [[1300, 170, 208, 156], [1550, 184, 214, 160], [1850, 214, 222, 176], [2080, 234, 226, 198], [2280, 240, 234, 220], [2480, 253, 253, 253]],
  dark: [[1300, 26, 56, 48], [1550, 30, 62, 52], [1850, 46, 70, 62], [2080, 66, 80, 80], [2280, 92, 104, 110], [2480, 164, 180, 196]],
}
const INK = { light: { line: [138, 104, 58], shade: [54, 74, 112], sun: [255, 250, 232], water: [126, 186, 236] }, dark: { line: [190, 210, 205], shade: [2, 8, 18], sun: [190, 215, 235], water: [30, 78, 124] } }

function landAt(stops, h) {
  let i = 1
  while (i < stops.length - 1 && h > stops[i][0]) i++
  const [a, b] = [stops[i - 1], stops[i]]
  const t = clamp((h - a[0]) / (b[0] - a[0]))
  return [mix(a[1], b[1], t), mix(a[2], b[2], t), mix(a[3], b[3], t)]
}

/** Metres between two contours; every fifth is drawn heavier. */
const STEP = 50

/** Both looks of the relief, as PNGs. */
async function relief(height) {
  const w = MAP.width * DENSITY, h = MAP.height * DENSITY
  const field = new Float32Array((w + 2) * (h + 2))
  for (let y = 0; y < h + 2; y++) for (let x = 0; x < w + 2; x++) field[y * (w + 2) + x] = height((x - 1) / DENSITY, (y - 1) / DENSITY)
  const out = {}
  for (const mode of ["light", "dark"]) {
    const pixels = Buffer.alloc(w * h * 3)
    const { line, shade, sun, water } = INK[mode]
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const at = (y + 1) * (w + 2) + x + 1
        const z = field[at]
        const dx = ((field[at + 1] - field[at - 1]) / 2) * DENSITY, dy = ((field[at + w + 2] - field[at - w - 2]) / 2) * DENSITY
        const slope = Math.hypot(dx, dy)
        // Lit from the north-west, as a printed map is.
        const n = 1 / Math.hypot(dx / METRES, dy / METRES, 1)
        const lit = clamp(((dx / METRES) * 0.55 + (dy / METRES) * 0.6 + 0.58) * n, -0.4, 1)
        let [r, g, b] = landAt(LAND[mode], z)
        const dim = smooth(0.58, -0.25, lit) * (mode === "light" ? 0.62 : 0.72), glow = smooth(0.6, 1, lit) * (mode === "light" ? 0.42 : 0.3)
        r = mix(mix(r, shade[0], dim), sun[0], glow)
        g = mix(mix(g, shade[1], dim), sun[1], glow)
        b = mix(mix(b, shade[2], dim), sun[2], glow)
        // Contours, by how far the pixel is from the nearest one along the slope.
        const near = Math.abs(((z / STEP + 0.5) % 1) - 0.5) * STEP
        const fifth = Math.abs(((z / (STEP * 5) + 0.5) % 1) - 0.5) * STEP * 5 < STEP / 2
        const away = (near / Math.max(slope, 0.4)) * DENSITY, width = (fifth ? 0.62 : 0.3) * (DENSITY / 2) + 0.35
        const drawn = clamp(width + 0.5 - away) * (fifth ? 0.5 : 0.3)
        r = mix(r, line[0], drawn)
        g = mix(g, line[1], drawn)
        b = mix(b, line[2], drawn)
        const shore = Math.hypot((x / DENSITY - LAKE.x) / 38, (y / DENSITY - LAKE.y) / 27) < 1
        const wet = shore ? clamp((LAKE.level - z) / Math.max(slope / DENSITY, 0.05) + 0.5) : 0
        if (wet > 0) {
          const deep = smooth(LAKE.level, LAKE.level - 24, z) * 0.35
          r = mix(r, water[0] * (1 - deep), wet)
          g = mix(g, water[1] * (1 - deep * 0.7), wet)
          b = mix(b, water[2] * (1 - deep * 0.4), wet)
        }
        const to = (y * w + x) * 3
        pixels[to] = r
        pixels[to + 1] = g
        pixels[to + 2] = b
      }
    }
    out[mode] = await sharp(pixels, { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 6 }).toBuffer()
  }
  return out
}

/** The easiest way on foot between two points: steep ground and water cost more, and so does ground already walked. */
function walk(height, from, to, trodden) {
  const cell = 3, w = Math.ceil(MAP.width / cell), h = Math.ceil(MAP.height / cell)
  const z = Float32Array.from({ length: w * h }, (_, i) => height((i % w) * cell, Math.floor(i / w) * cell))
  const cost = new Float64Array(w * h).fill(Infinity), back = new Int32Array(w * h).fill(-1)
  const id = (p) => Math.round(p.y / cell) * w + Math.round(p.x / cell)
  const open = [[0, id(from)]]
  cost[id(from)] = 0
  const near = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 1], [2, -1], [-2, 1], [-2, -1], [1, 2], [1, -2], [-1, 2], [-1, -2]]
  while (open.length) {
    open.sort((a, b) => b[0] - a[0])
    const [c, at] = open.pop()
    if (c > cost[at]) continue
    if (at === id(to)) break
    const x = at % w, y = Math.floor(at / w)
    for (const [dx, dy] of near) {
      const nx = x + dx, ny = y + dy
      if (nx < 5 || ny < 5 || nx > w - 6 || ny > h - 6) continue
      const next = ny * w + nx, run = Math.hypot(dx, dy) * cell * METRES
      const grade = Math.abs(z[next] - z[at]) / run
      const c2 = c + run * (1 + (grade / 0.16) ** 2 + (z[next] < LAKE.level + 5 ? 60 : 0) + (trodden?.(nx * cell, ny * cell) ?? 0))
      if (c2 < cost[next]) {
        cost[next] = c2
        back[next] = at
        open.push([c2, next])
      }
    }
  }
  const points = []
  for (let at = id(to); at !== -1; at = back[at]) points.unshift({ x: (at % w) * cell, y: Math.floor(at / w) * cell })
  return points
}

const chaikin = (points) => points.flatMap((p, i) => (i === points.length - 1 ? [p] : [{ x: mix(p.x, points[i + 1].x, 0.25), y: mix(p.y, points[i + 1].y, 0.25) }, { x: mix(p.x, points[i + 1].x, 0.75), y: mix(p.y, points[i + 1].y, 0.75) }]))

/** The loop: up one side of the mountain, over the top and down the other. */
function loop(height) {
  const start = { x: 150, y: 392 }, top = SUMMIT
  const up = walk(height, start, top)
  const beside = (x, y) => up.some((p) => (p.x - x) ** 2 + (p.y - y) ** 2 < 46 ** 2) && Math.hypot(x - start.x, y - start.y) > 30 && Math.hypot(x - top.x, y - top.y) > 26 ? 9 : 0
  const down = walk(height, top, start, beside)
  let points = [...up, ...down.slice(1)]
  for (let i = 0; i < 3; i++) points = points.map((p, k) => (k === 0 || k === points.length - 1 ? p : { x: (points[k - 1].x + 2 * p.x + points[k + 1].x) / 4, y: (points[k - 1].y + 2 * p.y + points[k + 1].y) / 4 }))
  for (let i = 0; i < 3; i++) points = chaikin(points)
  let far = 0
  const along = points.map((p, i) => {
    if (i) far += Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y)
    return { ...p, far, feet: height(p.x, p.y) * FEET }
  })
  return { points: along, length: far }
}

/** The trail and its maps. `at(t)` is the same trail with the marker a share of the way round it. */
export async function trail() {
  const height = reader(land())
  const { points, length } = loop(height)
  const maps = await relief(height)
  const miles = (length * METRES) / 1609.34
  const samples = Array.from({ length: 121 }, (_, i) => points.find((p) => p.far >= (length * i) / 120) ?? points.at(-1))
  const feet = samples.map((_, i) => {
    const near = samples.slice(Math.max(0, i - 1), i + 2)
    return near.reduce((sum, p) => sum + p.feet, 0) / near.length
  })
  const climb = feet.reduce((sum, f, i) => sum + (i ? Math.max(0, f - feet[i - 1]) : 0), 0)
  const highest = feet.indexOf(Math.max(...feet))
  const whole = {
    route: `M${points.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("L")}`,
    start: points[0],
    summit: { ...SUMMIT, feet: feet[highest] },
    feet,
    miles,
    climb: Math.round(climb / 10) * 10,
  }
  const at = (t) => {
    const here = points.find((p) => p.far >= length * t)
    return { ...whole, at: t, here: { x: here.x, y: here.y, feet: feet[Math.round(t * 120)], miles: miles * t } }
  }
  return { ...whole, maps, top: highest / 120, at }
}
