import assert from "node:assert/strict"
import fs from "node:fs"
import test from "node:test"

import { PICTURES, SPACES as RAIL } from "../scripts/landing-art/pages.mjs"

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), "utf8")
const spaces = [...read("components/ruled/Spaces.tsx").matchAll(/name: "(space-\w+)", label: "([^"]+)", picture: "(\w+)"/g)].map(([, name, label, picture]) => ({ name, label, picture }))
const css = read("components/ruled/ruled.module.css")
const sizes = JSON.parse(read("content/landing.json"))

test("every space in the opening has its picture, its tab's icon and the rule that shows it", () => {
  assert.ok(spaces.length > 1)
  for (const { name, picture } of spaces) {
    assert.ok(css.includes(`.spaces:has([value="${name}"]:checked) [data-space="${name}"]`), `ruled.module.css never shows ${name}`)
    assert.ok(fs.existsSync(new URL(`../public/landing/spaces/${picture}.svg`, import.meta.url)), `${name} has no icon`)
    for (const mode of ["light", "dark"]) {
      for (const width of sizes[name].widths) assert.ok(fs.existsSync(new URL(`../public/landing/${name}-${mode}-${width}.avif`, import.meta.url)), `${name} was not shot in ${mode} at ${width}`)
    }
  }
})

test("the tabs run in the order of the rail in the pictures", () => {
  const rail = Object.values(RAIL).map(({ color }) => PICTURES[color].match(/(\w+)\.svg/)?.[1])
  assert.deepEqual(rail.slice(0, spaces.length), spaces.map(({ picture }) => picture))
})
