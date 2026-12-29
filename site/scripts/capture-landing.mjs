/**
 * Photographs the landing page's product pictures in the released app and encodes them.
 *
 *   node scripts/capture-landing.mjs <built realm checkout> [name…]
 *   DRAFT=<folder> node scripts/capture-landing.mjs …          # the PNGs as shot into that folder, and nothing else
 *   node scripts/capture-landing.mjs --encode <folder> [name…]  # encode the PNGs of an earlier draft
 *
 * The app runs hidden on a home of its own, with made-up spaces and a scripted agent in place of Claude and Codex
 * (scripts/landing-app/). The first seven windows are one staged home (content.mjs) and the rest of the page another
 * (work.mjs). A `tile` is a part of a window. The pictures that need the iPhone start a simulator of their own.
 *
 * Each picture is written to public/landing/ in light and dark as AVIF with full-resolution colour (small coloured
 * text goes soft without it) at each width, with one WebP for a browser without AVIF. content/landing.json records
 * each picture's size in points and its widths.
 */
import fs from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { start } from "./landing-app/app.mjs"
import * as tour from "./landing-app/content.mjs"
import { drive } from "./landing-app/driver.mjs"
import { drawFiles } from "./landing-app/files.mjs"
import { FEATURE, SCENES, STEPS, TILE, WINDOW } from "./landing-app/scenes.mjs"
import { buildTrailApp, serveSimBin, startPhone } from "./landing-app/trail-app.mjs"
import { drawWorkFiles } from "./landing-app/work-files.mjs"
import * as work from "./landing-app/work.mjs"
import { serveWeb } from "./landing-app/web.mjs"

const sharp = createRequire(createRequire(import.meta.url).resolve("next/package.json"))("sharp")
const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const out = path.join(site, "public/landing")
const manifest = path.join(site, "content/landing.json")
const encodeOnly = process.argv[2] === "--encode"
const [folder, ...only] = process.argv.slice(encodeOnly ? 3 : 2)
if (!folder || !fs.existsSync(folder)) throw new Error("usage: capture-landing.mjs <built realm checkout> [name…]")

const tilesOf = (scene) => Object.keys(scene.tiles ?? {})
const wanted = (name) => only.length === 0 || only.includes(name)
const chosen = Object.entries(SCENES).filter(([name, scene]) => [name, ...tilesOf(scene)].some(wanted))

/**
 * A dark window with the colour of its see-through parts made one white. At a few per cent the colour a pixel comes
 * back with is rounding noise, and encoding that noise doubles the file.
 */
async function settled(png) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] > 24) continue
    if (data[i] < 128) data[i + 3] = 0
    data.fill(255, i, i + 3)
  }
  return sharp(data, { raw: info }).png({ compressionLevel: 1 }).toBuffer()
}

async function encode(from) {
  const sizes = JSON.parse(fs.readFileSync(manifest, "utf8"))
  const pictures = chosen.flatMap(([name, scene]) => [
    ...(scene.only ? [] : [{ name, glass: true, size: scene.widths ? scene : WINDOW }]),
    ...tilesOf(scene).map((tile) => ({ name: tile, size: tile === "steps" ? STEPS : TILE })),
  ]).filter(({ name }) => wanted(name))
  for (const { name, glass, size } of pictures) {
    for (const mode of ["light", "dark"]) {
      const shot = fs.readFileSync(path.join(from, `${name}-${mode}.png`))
      const png = glass && mode === "dark" ? await settled(shot) : shot
      await Promise.all([
        ...size.widths.map((to) => sharp(png).resize(to, null, { kernel: "lanczos3" }).avif({ quality: 72, effort: 4, chromaSubsampling: "4:4:4" }).toFile(path.join(out, `${name}-${mode}-${to}.avif`))),
        sharp(png).resize(size.widths[Math.min(2, size.widths.length - 1)]).webp({ quality: 88, smartSubsample: true }).toFile(path.join(out, `${name}-${mode}.webp`)),
      ])
    }
    sizes[name] = { w: size.width, h: size.height, widths: size.widths }
    console.log(`  ${name}`)
  }
  fs.writeFileSync(manifest, `${JSON.stringify(Object.fromEntries(Object.entries(sizes).sort()), null, 2)}\n`)
}

/** Photograph a cast's scenes on a home of its own. A scene that fails says why, and the rest go on. */
async function shoot(cast, draw, scenes, { build, scratch, web, into }) {
  const icons = {}
  fs.mkdirSync(scratch, { recursive: true })
  for (const { picture } of cast.SPACES) {
    icons[picture] = path.join(scratch, `${picture}.png`)
    await sharp(path.join(out, "spaces", picture), { density: 600 }).resize(256, 256).png().toFile(icons[picture])
  }
  const phone = scenes.some(([, scene]) => scene.phone) ? startPhone(await buildTrailApp(scratch)) : null
  let staged, d
  try {
    staged = await start({ cast, build, scratch, web, icons, files: await draw(site), serveSim: phone && serveSimBin("0.1.49") })
    const { cdp } = await import(pathToFileURL(path.join(build, "apps/desktop/scripts/lib/live-app.mjs")).href)
    d = Object.assign(await drive({ cdp, api: staged.api, ports: staged.app.ports, staged: staged.spaces }), { urls: web.urls, panes: staged.panes, phone })
    for (const [name, scene] of scenes) {
      try {
        await d.fresh()
        // The home has no picture behind its panes, as the site's sky is there, and the sidebar the width it has on the page.
        await d.app(`app.setBackground("off"); app.setSidebarWidth(236)`)
        await d.size(scene.width ?? WINDOW.width, scene.height ?? WINDOW.height)
        await scene.set(d)
        for (const mode of ["light", "dark"]) {
          await d.mode(mode)
          await scene.each?.(d, mode)
          const save = (picture, png) => fs.writeFileSync(path.join(into, `${picture}-${mode}.png`), png)
          if (!scene.only) save(name, await d.shot())
          for (const [tile, part] of Object.entries(scene.tiles ?? {})) save(tile, await d.shot({ density: 4, glass: false, clip: await part(d) }))
        }
        await scene.after?.(d)
        d.clearViews()
        console.log(`  ✓ ${name}`)
      } catch (failure) {
        d.clearViews()
        console.error(`  ✗ ${name}: ${failure.message}`)
        process.exitCode = 1
      }
    }
  } finally {
    d?.close()
    staged?.api.close()
    await staged?.app.stop()
    phone?.stop()
  }
}

if (encodeOnly) await encode(folder)
else {
  const build = path.resolve(folder)
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "landing-app-"))
  const into = process.env.DRAFT ?? path.join(scratch, "shots")
  fs.mkdirSync(into, { recursive: true })
  const web = await serveWeb(site)
  try {
    for (const [name, cast, draw] of [["tour", tour, drawFiles], ["work", work, drawWorkFiles]]) {
      const scenes = chosen.filter(([, scene]) => (scene.cast ?? "tour") === name)
      if (scenes.length) await shoot(cast, draw, scenes, { build, scratch: path.join(scratch, name), web, into })
    }
    if (!process.env.DRAFT && !process.exitCode) await encode(into)
  } finally {
    web.server.close()
    fs.rmSync(scratch, { recursive: true, force: true })
  }
}
