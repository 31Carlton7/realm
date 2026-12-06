// The landing page opens on the Worlds hero, which does not show the picture behind the new session,
// so its foot carries no credit for one.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

test("the landing page's foot credits no picture", () => {
  const page = readFileSync(new URL("../components/landing/Landing.tsx", import.meta.url), "utf8")
  assert.match(page, /<Footer\b/, "components/landing/Landing.tsx draws no foot: this test reads nothing")
  assert.doesNotMatch(page, /<Footer\b[^>]*\bcredits\b/, "the landing page credits a picture it does not show")
})
