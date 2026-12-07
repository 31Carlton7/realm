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

test("the header and the foot link to the blog whether or not it has articles", () => {
  for (const file of ["components/site/SiteHead.tsx", "components/landing/Header.tsx", "components/landing/Footer.tsx"]) {
    const source = read(file)
    assert.doesNotMatch(source, /articles\.length|blog \?/, `${file} hides the blog's link when it is empty`)
  }
  assert.match(read("components/site/SiteHead.tsx"), /href="\/blog"/)
  assert.match(read("components/landing/Footer.tsx"), /href="\/blog"/)
})
