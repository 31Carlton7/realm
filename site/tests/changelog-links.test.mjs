// A changelog line may link its PRs as [#768](https://github.com/31Carlton7/realm/pull/768), so
// CHANGELOG.md on GitHub and the site carry the same words. These read the content as source, the way
// check-release-drift does: content/changelog.ts imports pictures, which only Next can load.

import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

import { SPAN, linkOf } from "../components/changelog/spans.ts"

const read = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), "utf8")
const content = read("../content/changelog.ts")
// A Vercel deploy uploads site/ alone, so CHANGELOG.md is only there in a checkout.
const inCheckout = existsSync(fileURLToPath(new URL("../../CHANGELOG.md", import.meta.url)))
const markdown = inCheckout ? read("../../CHANGELOG.md") : ""
const outsideCheckout = !inCheckout && "CHANGELOG.md is not uploaded with site/"

const LINK = /\[([^\][\n]+)\]\(([^)\s]+)\)/
const GITHUB = /^https:\/\/github\.com\/31Carlton7\/realm\/(pull|issues)\/(\d+)$/

/** Each entry's version, summary, short and list items, as the strings they are. */
const entries = content
  .split(/^ {2}\{$/m)
  .slice(1)
  .map((source) => ({
    version: source.match(/^ {4}version: "([^"]+)"/m)?.[1],
    summary: JSON.parse(source.match(/^ {4}summary:\s+("(?:[^"\\]|\\.)*")/m)[1]),
    short: source.match(/^ {4}short: ("(?:[^"\\]|\\.)*")/m)?.[1],
    items: [...source.matchAll(/^ {8}("(?:[^"\\]|\\.)*"),$/gm)].map((m) => JSON.parse(m[1])),
  }))

/** A release's section of CHANGELOG.md: its summary paragraph and its list items. */
function section(version) {
  const body = markdown.split(new RegExp(`^## ${version.replaceAll(".", "\\.")} - .*$`, "m"))[1]?.split(/^## /m)[0]
  if (body === undefined) return undefined
  const lines = body.split("\n")
  return {
    summary: lines.find((line) => line.trim() && !line.startsWith("#") && !line.startsWith("- ")),
    items: lines.filter((line) => line.startsWith("- ")).map((line) => line.slice(2)),
  }
}

test("a link is one span, and its words and address come apart", () => {
  const text = "Faster. ([#766](https://github.com/31Carlton7/realm/pull/766), fixes [#764](https://github.com/31Carlton7/realm/issues/764)) with `code`"
  const parts = text.split(SPAN)
  assert.deepEqual(
    parts.map(linkOf).filter(Boolean),
    [
      { text: "#766", href: "https://github.com/31Carlton7/realm/pull/766" },
      { text: "#764", href: "https://github.com/31Carlton7/realm/issues/764" },
    ],
  )
  assert.equal(parts.filter((part) => part.includes("](")).length, 2)
  assert.equal(linkOf("(#766)"), undefined)
  assert.equal(linkOf("[#766] (https://github.com)"), undefined)
})

test("summaries and short names carry no link: the list draws them inside a link already", () => {
  for (const entry of entries) {
    assert.doesNotMatch(entry.summary, LINK, `${entry.version ?? "an entry"}'s summary`)
    if (entry.short) assert.doesNotMatch(entry.short, LINK, `${entry.version}'s short`)
  }
})

test("every link in the changelog is a PR or issue of this repository, named by its number", () => {
  for (const [, words, href] of `${content}\n${markdown}`.matchAll(new RegExp(LINK, "g"))) {
    const target = GITHUB.exec(href)
    assert.ok(target, `${href} is not a PR or issue of 31Carlton7/realm`)
    assert.equal(words, `#${target[2]}`, `${href} should read #${target[2]}`)
  }
})

test("a release that links its PRs says the same words on the site as in CHANGELOG.md", { skip: outsideCheckout }, () => {
  const linked = entries.filter((entry) => entry.version && entry.items.some((item) => LINK.test(item)))
  assert.ok(linked.some((entry) => entry.version === "v2.25.0"))
  for (const entry of linked) {
    const notes = section(entry.version)
    assert.ok(notes, `CHANGELOG.md has no section for ${entry.version}`)
    assert.equal(entry.summary, notes.summary, `${entry.version}'s summary`)
    assert.deepEqual(entry.items, notes.items, `${entry.version}'s items`)
  }
})
