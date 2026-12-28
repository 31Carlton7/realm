// Next adds a hash to the address of a share card kept inside a route group, so moving one there breaks
// every link already shared with the old address.

import assert from "node:assert/strict"
import { readdirSync } from "node:fs"
import { test } from "node:test"

test("no share card is kept inside a route group", () => {
  const files = readdirSync(new URL("../app", import.meta.url), { recursive: true })
  const cards = files.filter((file) => /(opengraph|twitter)-image\.\w+$/.test(file))
  assert.ok(cards.length > 0)
  assert.deepEqual(cards.filter((file) => file.includes("(")), [])
})
