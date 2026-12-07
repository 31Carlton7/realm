// A capture of the app's window is framed on the window's own corner (lib/pictures.ts shotCorner), not
// on one of the page's radii, which is a second curve inside every corner of the picture.

import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { test } from "node:test"

const root = new URL("../", import.meta.url)

const frames = ["app", "components"]
  .flatMap((dir) => readdirSync(new URL(dir, root), { recursive: true }).map((file) => `${dir}/${file}`))
  .filter((file) => file.endsWith(".tsx"))
  .flatMap((file) =>
    readFileSync(new URL(file, root), "utf8")
      .split("\n")
      .map((line, i) => ({ at: `${file}:${i + 1}`, line }))
      .filter(({ line }) => /\bu\.shot\b/.test(line)),
  )

test("every frame round a capture of the window takes the capture's corner", () => {
  assert.ok(frames.length >= 3, "found too few frames: this test reads nothing")
  for (const { at, line } of frames) {
    // The phone's frame is a drawn bezel, not a capture's window.
    if (line.includes("phoneFrame")) continue
    assert.match(line, /shotCorner\(/, `${at} frames a capture without its corner`)
    assert.doesNotMatch(line, /\bu\.sq[A-Z]/, `${at} puts a page radius on a capture's frame`)
  }
})

test("the frame's ring follows the frame's curve", () => {
  const css = readFileSync(new URL("components/site/site.module.css", root), "utf8")
  const ring = /\.shot::after\s*{([^}]*)}/.exec(css)?.[1] ?? ""
  assert.match(ring, /border-radius:\s*inherit/)
  assert.match(ring, /corner-shape:\s*inherit/)
})
