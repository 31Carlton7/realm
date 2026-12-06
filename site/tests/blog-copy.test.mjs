// The blog's and the new landing sections' copy carries no em or en dashes, and every article's cover exists.

import assert from "node:assert/strict"
import { readFileSync, readdirSync } from "node:fs"
import { test } from "node:test"

const url = (path) => new URL(`../${path}`, import.meta.url)
const read = (path) => readFileSync(url(path), "utf8")
const within = (dir) => readdirSync(url(dir)).map((file) => `${dir}/${file}`)

const articles = within("content/blog")
const DASH = /[\u2013\u2014]/

test("no dashes in the blog's or the new sections' copy", () => {
  const comparison = read("content/home.ts").match(/export const comparison[\s\S]*?\n\]/)?.[0]
  assert.ok(comparison, "content/home.ts has no comparison to read")
  assert.doesNotMatch(comparison, DASH, "content/home.ts comparison")
  const files = [...articles, ...within("components/blog"), ...["Start", "Compare", "FromBlog"].map((name) => `components/landing/${name}.tsx`)]
  assert.deepEqual(files.filter((file) => DASH.test(read(file))), [])
})

test("every article's cover is one of the covers", () => {
  const { order, extra } = JSON.parse(read("content/covers.json"))
  const names = [...order, ...extra]
  const modules = articles.filter((file) => !file.endsWith("/index.ts"))
  const covers = modules.flatMap((file) => [...read(file).matchAll(/^ {2}cover: "([^"]+)"/gm)].map((m) => m[1]))
  assert.equal(covers.length, modules.length, "an article in content/blog names no cover")
  assert.deepEqual(covers.filter((name) => !names.includes(name)), [])
})
