// Every moving card a page can name is in public/og/moving, small enough for a preview, and nothing else is.

import assert from "node:assert/strict"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { test } from "node:test"

const folder = new URL("../public/og/moving/", import.meta.url)
const names = JSON.parse(readFileSync(new URL("../lib/og/moving.json", import.meta.url), "utf8"))

test("the list and the folder hold the same loops", () => {
  assert.deepEqual(readdirSync(folder).sort(), names.map((name) => `${name}.mp4`).sort())
})

test("every loop is an MP4 under 1 MB with its index before its pictures", () => {
  for (const name of names) {
    const loop = readFileSync(new URL(`${name}.mp4`, folder))
    assert.ok(statSync(new URL(`${name}.mp4`, folder)).size < 1024 * 1024, `${name} is over 1 MB`)
    assert.ok(loop.indexOf("moov") < loop.indexOf("mdat"), `${name} has to be read to its end before it plays`)
  }
})
