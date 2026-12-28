/**
 * Photographs the docs' pictures of the app in the released build, on the landing pictures' staged home (work.mjs).
 *
 *   node scripts/capture-docs.mjs <built realm checkout> [name…]
 *   DRAFT=<folder> node scripts/capture-docs.mjs …   # the PNGs as shot into that folder, and nothing else
 *   node scripts/capture-docs.mjs --encode <folder> [name…]
 *
 * The New space sheet names where a space's folder goes. To have it read ~/Realm/…, as on an install, give the run an
 * empty home there: STAGE_REALM_HOME=/Users/Shared/Realm. The run takes it away after.
 *
 * The docs show the app dark, drawn at three times. Each picture is written to public/docs/<name>.webp and its size in
 * points to public/docs/crops.json, which the docs name with `{ crop }`. public/product/ is the changelog's and stays.
 */
import fs from "node:fs"
import { createRequire } from "node:module"
import os from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"

import { boot, sleep, start, until } from "./landing-app/app.mjs"
import { drive } from "./landing-app/driver.mjs"
import { DOCS } from "./landing-app/docs-scenes.mjs"
import { drawWorkFiles } from "./landing-app/work-files.mjs"
import * as work from "./landing-app/work.mjs"
import { serveWeb } from "./landing-app/web.mjs"

const sharp = createRequire(createRequire(import.meta.url).resolve("next/package.json"))("sharp")
const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const out = path.join(site, "public/docs")
const crops = path.join(out, "crops.json")
const DENSITY = 3
const encodeOnly = process.argv[2] === "--encode"
const [folder, ...only] = process.argv.slice(encodeOnly ? 3 : 2)
if (!folder || !fs.existsSync(folder)) throw new Error("usage: capture-docs.mjs <built realm checkout> [name…]")
const chosen = Object.entries(DOCS).filter(([name]) => only.length === 0 || only.includes(name))

async function encode(from) {
  const sizes = JSON.parse(fs.readFileSync(crops, "utf8"))
  for (const [name, scene] of chosen) {
    const png = path.join(from, `${name}.png`)
    if (!fs.existsSync(png)) continue
    const { width, height } = await sharp(png).metadata()
    await sharp(png).webp({ quality: 88, smartSubsample: true }).toFile(path.join(out, `${name}.webp`))
    sizes[name] = { width: Math.round(width / DENSITY), height: Math.round(height / DENSITY), radius: scene.radius ?? 12 }
    console.log(`  ${name}`)
  }
  fs.writeFileSync(crops, `${JSON.stringify(sizes, null, 2)}\n`)
}

async function shoot({ build, scratch, web, into }) {
  const icons = {}
  fs.mkdirSync(scratch, { recursive: true })
  for (const { picture } of work.SPACES) {
    icons[picture] = path.join(scratch, `${picture}.png`)
    await sharp(path.join(site, "public/landing/spaces", picture), { density: 600 }).resize(256, 256).png().toFile(icons[picture])
  }
  let staged, d
  try {
    staged = await start({ cast: work, build, scratch, web, icons, files: await drawWorkFiles(site) })
    const { cdp } = await import(pathToFileURL(path.join(build, "apps/desktop/scripts/lib/live-app.mjs")).href)
    d = Object.assign(await drive({ cdp, api: staged.api, ports: staged.app.ports, staged: staged.spaces }), { urls: web.urls, panes: staged.panes })
    for (const [name, scene] of chosen.filter(([, scene]) => !scene.firstRun)) {
      try {
        await d.fresh()
        await d.app(`app.setBackground("off"); app.setSidebarWidth(236)`)
        await d.size(scene.width ?? 1320, scene.height ?? 900)
        await d.mode("dark")
        await scene.set(d)
        const clip = scene.clip ? await scene.clip(d) : undefined
        if (clip && process.env.DRAFT) fs.writeFileSync(path.join(into, `${name}-window.png`), await d.shot({ density: 1, glass: false }))
        fs.writeFileSync(path.join(into, `${name}.png`), scene.shoot ? await scene.shoot(d, DENSITY) : await d.shot({ density: DENSITY, glass: false, clip }))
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
  }
}

/** A scene on a new home's first-run page, before any space is made: its own start of the app. */
async function shootFirstRun({ build, scratch, web, into, name, scene }) {
  fs.mkdirSync(scratch, { recursive: true })
  const app = await boot({ cast: work, build, scratch, web, firstRun: true })
  try {
    const { page } = app
    const d = { page, width: scene.width, height: scene.height, sleep, until }
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] })
    await page.send("Emulation.setDeviceMetricsOverride", { width: d.width, height: d.height, deviceScaleFactor: DENSITY, mobile: false })
    await scene.set(d)
    const [x, y, width, height] = await scene.clip(d)
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x, y, width, height, scale: 1 } })
    fs.writeFileSync(path.join(into, `${name}.png`), Buffer.from(data, "base64"))
    console.log(`  ✓ ${name}`)
  } finally {
    await app.stop()
  }
}

if (encodeOnly) await encode(folder)
else {
  if (process.env.STAGE_REALM_HOME && fs.existsSync(process.env.STAGE_REALM_HOME)) throw new Error(`${process.env.STAGE_REALM_HOME} is there already`)
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "docs-app-"))
  const into = process.env.DRAFT ?? path.join(scratch, "shots")
  fs.mkdirSync(into, { recursive: true })
  const web = await serveWeb(site)
  try {
    if (chosen.some(([, scene]) => !scene.firstRun)) await shoot({ build: path.resolve(folder), scratch: path.join(scratch, "work"), web, into })
    for (const [name, scene] of chosen.filter(([, scene]) => scene.firstRun)) await shootFirstRun({ build: path.resolve(folder), scratch: path.join(scratch, name), web, into, name, scene })
    if (!process.env.DRAFT && !process.exitCode) await encode(into)
  } finally {
    web.server.close()
    fs.rmSync(scratch, { recursive: true, force: true })
    if (process.env.STAGE_REALM_HOME) fs.rmSync(process.env.STAGE_REALM_HOME, { recursive: true, force: true })
  }
}
