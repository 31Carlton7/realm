/**
 * Draw the moving share cards: a short silent loop beside a page's still card, for the apps that play one.
 *
 *   node scripts/moving-cards.mjs                 # or: pnpm capture:moving; run it for every release
 *   node scripts/moving-cards.mjs home v3-2-1     # only these, or an older release
 *   MOVING_OUT=/tmp/cards node scripts/moving-cards.mjs home-sky   # somewhere else, the list left alone
 *
 * Writes public/og/moving/<name>.mp4 and lists it in lib/og/moving.json, which is what puts it on its page
 * (lib/og/moving.ts). Commit both. Needs ffmpeg with libx264.
 *
 * Every loop starts on the still card, drawn by the same code, and comes back to it.
 */
import { spawn } from "node:child_process"
import { once } from "node:events"
import fs from "node:fs"
import path from "node:path"

import "./site-modules.mjs"
import { BAND, CARD, COLUMN, stripEdges } from "../lib/og/layout.ts"
import { file, homeFace, HORIZON, lights, sharp, sky, uri } from "./home-face.mjs"

// lib/og/card.tsx reads its fonts and art from the folder the build runs in.
process.chdir(file("."))
const { docsIndexCard, entryCard, indexCard } = await import("@/lib/og/card")
const { entryBySlug, releases } = await import("@/lib/changelog")
const { coverOfEntry } = await import("@/lib/covers")
const { docs } = await import("@/lib/docs")

const FPS = 30
const LIST = file("lib/og/moving.json")
const folder = process.env.MOVING_OUT ?? file("public/og/moving")

const clamp = (x) => Math.min(1, Math.max(0, x))
const smooth = (x) => x * x * (3 - 2 * x)
/** Out and back once while `x` goes from 0 to 1, at rest at both ends. */
const swell = (x) => (1 - Math.cos(2 * Math.PI * clamp(x))) / 2

const pixels = async (picture) => {
  const { data, info } = await sharp(picture).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}
const jpeg = ({ data, width, height }) => sharp(data, { raw: { width, height, channels: 3 } }).jpeg({ quality: 97, chromaSubsampling: "4:4:4" }).toBuffer()
const cardPixels = async (response) => (await pixels(Buffer.from(await (await response).arrayBuffer()))).data

/** The picture's bright point, where its light comes from: the middle of the brightest part once blurred. */
async function brightPoint(picture) {
  const { width, height } = await sharp(picture).metadata()
  const small = { width: 120, height: Math.round((120 * height) / width) }
  const grey = await sharp(picture).resize(small).greyscale().blur(4).raw().toBuffer()
  const brightest = grey.indexOf(Math.max(...grey))
  return { x: ((brightest % small.width) * width) / small.width, y: (Math.floor(brightest / small.width) * height) / small.height }
}

/** How far along a ray it enters and leaves a side `last` pixels long, where the ray starts at `from` and is `offset` further on after 1. */
const crossing = (from, offset, last) => (offset > 0 ? [-from / offset, (last - from) / offset] : offset < 0 ? [(last - from) / offset, -from / offset] : [-Infinity, Infinity])

/**
 * Adds the picture, grown by `1 / scale` out of `from`, to `sum` at `share` of its strength. `from` may lie
 * off the picture. A pixel whose light would come from past an edge takes it from as far inside, along its
 * own ray, so a streak that crosses the edge keeps its line.
 */
function addGrown(sum, { data, width, height }, from, scale, share) {
  const row = width * 3
  const enterX = new Float64Array(width)
  const leaveX = new Float64Array(width)
  for (let x = 0; x < width; x++) [enterX[x], leaveX[x]] = crossing(from.x, x - from.x, width - 1)
  let to = 0
  for (let y = 0; y < height; y++) {
    const [enterY, leaveY] = crossing(from.y, y - from.y, height - 1)
    for (let x = 0; x < width; x++) {
      const enter = Math.max(0, enterY, enterX[x])
      const leave = Math.min(leaveY, leaveX[x])
      const folded = scale > leave ? 2 * leave - scale : scale < enter ? 2 * enter - scale : scale
      // A ray that only clips a corner is shorter than the fold.
      const read = Math.min(leave, Math.max(enter, folded))
      const readX = from.x + (x - from.x) * read
      const readY = from.y + (y - from.y) * read
      const column = Math.max(0, Math.min(width - 2, Math.floor(readX)))
      const line = Math.max(0, Math.min(height - 2, Math.floor(readY)))
      const right = readX - column
      const below = readY - line
      const at = line * row + column * 3
      for (let channel = at; channel < at + 3; channel++) {
        const upper = data[channel] * (1 - right) + data[channel + 3] * right
        const lower = data[channel + row] * (1 - right) + data[channel + row + 3] * right
        sum[to++] += share * (upper * (1 - below) + lower * below)
      }
    }
  }
}

/**
 * The picture's light streaming out of `from`, for as long as the loop runs. Two copies grow at one steady
 * rate, one from the picture's own size and one arriving at it, and the first gives way to the second, so
 * the light never turns back. At 0 and at 1 it is the picture itself.
 */
const streaming = (picture, from, reach) => (t) => {
  const sum = new Float32Array(picture.data.length)
  addGrown(sum, picture, from, Math.exp(-reach * t), 1 - smooth(t))
  addGrown(sum, picture, from, Math.exp(reach * (1 - t)), smooth(t))
  return { ...picture, data: Buffer.from(sum.map(Math.round)) }
}

/** A release: the light in its cover streams through its number. */
async function release(slug) {
  const cover = coverOfEntry(entryBySlug(slug))
  if (!cover) throw new Error(`${slug} was withdrawn: its card has no cover to move`)
  const art = file(`public/covers/${cover}-og.jpg`)
  const light = streaming(await pixels(art), await brightPoint(art), 0.24)
  return { seconds: 5, frame: async (t) => cardPixels(entryCard(slug, uri("jpeg", await jpeg(light(t))))) }
}

/** The changelog: a wave runs along the band from the first release to the newest, each strip sliding along its cover and back. */
async function changelog() {
  const still = await cardPixels(indexCard())
  const top = CARD.height - BAND
  const slide = 150
  const spread = 0.45
  const covers = new Map()
  const strips = []
  for (const [index, { slug }] of [...releases].reverse().entries()) {
    const cover = coverOfEntry(entryBySlug(slug))
    if (cover && !covers.has(cover)) covers.set(cover, await pixels(await sharp(file(`public/covers/${cover}-og.jpg`)).resize({ height: BAND }).toBuffer()))
    strips.push({ art: covers.get(cover), ...stripEdges(releases.length)[index] })
  }
  return {
    seconds: 6,
    // The band is fine detail from edge to edge, and costs twice what the other cards do.
    quality: 18,
    frame: async (t) => {
      const frame = Buffer.from(still)
      for (const [index, { art, left, right }] of strips.entries()) {
        const shift = slide * swell((t - (spread * index) / strips.length) / (1 - spread))
        if (!art || shift === 0) continue
        const start = (art.width - (right - left)) / 2 + shift
        for (let x = 0; x < right - left; x++) {
          const column = Math.floor(start + x)
          const across = start + x - column
          for (let y = 0; y < BAND; y++) {
            const from = (y * art.width + column) * 3
            const to = ((top + y) * CARD.width + COLUMN.left + left + x) * 3
            for (let channel = 0; channel < 3; channel++) frame[to + channel] = Math.round(art.data[from + channel] * (1 - across) + art.data[from + 3 + channel] * across)
          }
        }
      }
      return frame
    },
  }
}

/** The docs: the plates rise one after another, the lowest first, while the sky behind them streams. */
async function docsHome() {
  // The light in the whole sky (public/landing/stage-a-light-2496.avif) starts left of the part the card shows.
  const light = streaming(await pixels(file("public/og/stage.jpg")), { x: -340, y: 47 }, 0.14)
  const spread = 0.4
  const lifts = (t) => [0, 1, 2, 3, 4, 5].map((plate) => 26 * swell((t - (spread * plate) / 5) / (1 - spread)))
  return { seconds: 5, frame: async (t) => cardPixels(docsIndexCard({ sky: uri("jpeg", await jpeg(light(t))), lifts: lifts(t) })) }
}

const HOME = { words: "Realm", aside: "A space for every project.", over: lights }
const homeWindow = (space) => `public/landing/space-${space}-light-3960.avif`

/** The home page: the window goes from space to space down the rail and back to the first. */
async function home() {
  const spaces = await Promise.all(["site", "mobile", "school"].map(async (space) => (await pixels(await homeFace({ ...HOME, picture: homeWindow(space) }))).data))
  const seconds = 6
  /** As long as the landing page takes over the same change (components/ruled/ruled.module.css, .pane). */
  const fade = 0.24
  const each = seconds / spaces.length
  return {
    seconds,
    frame: async (t) => {
      const elapsed = t * seconds
      const shown = Math.floor(elapsed / each)
      const share = smooth(clamp((elapsed - shown * each - (each - fade)) / fade))
      if (share === 0) return spaces[shown]
      const next = spaces[(shown + 1) % spaces.length]
      return spaces[shown].map((byte, at) => Math.round(byte * (1 - share) + next[at] * share))
    },
  }
}

/** The other home card: the window holds still and the sky behind it streams. */
async function homeSky() {
  // The light in the whole sky (public/landing/sky-light-3840.avif) starts above the part the card shows.
  const light = streaming(await pixels(sky), { x: 600, y: -269 }, 0.16)
  const height = CARD.height - HORIZON
  // The card on black and on white: the difference is how much of the sky each pixel lets through.
  const [dark, bright] = await Promise.all(
    ["#000", "#fff"].map(async (background) => {
      const behind = await sharp({ create: { width: CARD.width, height, channels: 3, background } }).png().toBuffer()
      return (await pixels(await homeFace({ ...HOME, picture: homeWindow("site"), behind }))).data
    }),
  )
  const top = HORIZON * CARD.width * 3
  return {
    seconds: 5,
    frame: async (t) => {
      const frame = Buffer.from(dark)
      const { data } = light(t)
      for (let at = 0; at < data.length; at++) frame[top + at] = Math.round(dark[top + at] + ((bright[top + at] - dark[top + at]) * data[at]) / 255)
      return frame
    },
  }
}

/** H.264 in yuv420p with its index at the front, which every app that plays a card reads. */
async function encode({ seconds, quality = 15, frame }, target) {
  const count = seconds * FPS
  const ffmpeg = spawn(
    "ffmpeg",
    `-y -loglevel error -f rawvideo -pix_fmt rgb24 -s ${CARD.width}x${CARD.height} -r ${FPS} -i - -an -vf scale=out_color_matrix=bt709:out_range=tv,format=yuv420p -c:v libx264 -preset veryslow -crf ${quality} -colorspace bt709 -color_primaries bt709 -color_trc bt709 -color_range tv -movflags +faststart`.split(" ").concat(target),
    { stdio: ["pipe", "inherit", "inherit"] },
  )
  const closed = once(ffmpeg, "close")
  for (let index = 0; index < count; index++) {
    if (!ffmpeg.stdin.write(await frame(index / count))) await once(ffmpeg.stdin, "drain")
  }
  ffmpeg.stdin.end()
  const [status] = await closed
  if (status !== 0) throw new Error(`ffmpeg stopped with status ${status}`)
}

// A count in the name takes a loop off its page as soon as the still beside it counts one more.
const indexName = `changelog-${releases.length}`
const docsName = `docs-${docs.length}`
const drawn = { home, "home-sky": homeSky, [indexName]: changelog, [docsName]: docsHome }

const asked = process.argv.slice(2)
fs.mkdirSync(folder, { recursive: true })
const listed = new Set(JSON.parse(fs.readFileSync(LIST, "utf8")))
for (const name of asked.length ? asked : ["home", indexName, docsName, releases[0].slug]) {
  if (!drawn[name] && !entryBySlug(name)?.version) throw new Error(`no moving card is called ${name}`)
  const target = path.join(folder, `${name}.mp4`)
  await encode(await (drawn[name] ?? (() => release(name)))(), target)
  listed.add(name)
  console.log(`wrote ${target} (${fs.statSync(target).size >> 10} KB)`)
}

if (!process.env.MOVING_OUT) {
  for (const name of listed) {
    if (!/^(changelog|docs)-\d+$/.test(name) || name === indexName || name === docsName) continue
    fs.rmSync(path.join(folder, `${name}.mp4`), { force: true })
    listed.delete(name)
  }
  fs.writeFileSync(LIST, `${JSON.stringify([...listed].sort(), null, 2)}\n`)
}
