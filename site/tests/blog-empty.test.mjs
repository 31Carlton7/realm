// A production build publishes no drafts, so the blog can have no articles at all. Its page still has
// to render, and every link to it has to stay: /blog answered 404 while the only article was a draft.

import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

test("the blog's page renders with no articles", () => {
  const page = read("app/blog/page.tsx")
  assert.doesNotMatch(page, /notFound\s*\(/, "app/blog/page.tsx sends a reader to the 404 page")
  assert.match(page, /Nothing is published here yet\./, "app/blog/page.tsx has no line for an empty blog")
})

test("the foot links to the blog whether or not it has articles", () => {
  const foot = read("components/landing/Footer.tsx")
  assert.doesNotMatch(foot, /articles\.length|blog \?/, "the foot hides the blog's link when it is empty")
  assert.match(foot, /href="\/blog"/)
})
