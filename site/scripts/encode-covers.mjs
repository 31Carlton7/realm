/**
 * Encodes each cover (public/covers/<name>-1600.webp, one per name in content/covers.json) into the two
 * other files the site serves: `<name>-800.webp` for a narrow screen, and `<name>-og.jpg`, the centre of
 * it at a share card's size.
 *
 *   node scripts/encode-covers.mjs   # again whenever a cover changes
 */
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = path.join(site, "public/covers")

// sharp is Next's own image encoder; the site does not depend on it directly, so it is found through Next.
const fromSite = createRequire(path.join(site, "package.json"))
const sharp = createRequire(fs.realpathSync(fromSite.resolve("next/package.json")))("sharp")

const { order, extra } = JSON.parse(fs.readFileSync(path.join(site, "content/covers.json"), "utf8"))
for (const name of [...order, ...extra]) {
  const source = path.join(dir, `${name}-1600.webp`)
  await sharp(source).resize({ width: 800 }).webp({ quality: 82, effort: 6 }).toFile(path.join(dir, `${name}-800.webp`))
  await sharp(source).resize({ width: 1200, height: 630, fit: "cover" }).jpeg({ quality: 85, mozjpeg: true }).toFile(path.join(dir, `${name}-og.jpg`))
  console.log(name)
}
