// Every cover the site can pick has its three files, and every assignment names a real cover and a real entry.

import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { test } from "node:test"

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
const { order: rotation, extra, assign } = JSON.parse(read("content/covers.json"))
const order = [...rotation, ...extra]

test("every cover has its files", () => {
  const files = order.flatMap((name) => [`${name}-1600.webp`, `${name}-800.webp`, `${name}-og.jpg`])
  assert.deepEqual(files.filter((file) => !existsSync(new URL(`../public/covers/${file}`, import.meta.url))), [])
  assert.equal(new Set(order).size, order.length, "a cover is listed twice")
})

test("every assignment names a cover and a changelog entry", () => {
  const changelog = read("content/changelog.ts")
  for (const [slug, name] of Object.entries(assign)) {
    assert.ok(order.includes(name), `${slug} is given "${name}", which is not a cover`)
    assert.ok(changelog.includes(`slug: "${slug}"`), `content/changelog.ts has no entry "${slug}"`)
  }
})
