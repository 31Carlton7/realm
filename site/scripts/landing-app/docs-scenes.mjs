/** Each docs picture's window on the staged work home, and the part of it the picture shows. */
import { SCENES } from "./scenes.mjs"
import { SPACES } from "./work.mjs"

const [, , , logouts] = SPACES[0].sessions
const SCRIPTS = [["Test", "pnpm -r test"], ["Typecheck", "pnpm -r typecheck"], ["Dev server", "pnpm dev --port 3100"]]

/** The box of the first element `expression` finds, grown by `pad` points (a number, or [top, right, bottom, left]). */
const box = async (d, expression, pad = 0) => {
  const [t, r, b, l] = typeof pad === "number" ? [pad, pad, pad, pad] : pad
  const at = await d.page.eval(`(() => { const r = (${expression}).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } })()`)
  const left = Math.max(0, Math.round(at.x - l)), top = Math.max(0, Math.round(at.y - t))
  return [left, top, Math.min(d.width - left, Math.round(at.w + l + r)), Math.min(d.height - top, Math.round(at.h + t + b))]
}
const rail = async (d, name) => {
  await d.click(`.app-rail button[aria-label="${name}"]`)
  await d.sleep(2500)
}
const harbor = (d) => d.staged.harbor.id
const sec = (title) => `[...document.querySelectorAll(".sp-sec")].find((e) => e.innerText.trim().startsWith(${JSON.stringify(title)}))`
const scrollTo = async (d, expression, by = 24) => {
  await d.page.eval(`(() => { const e = ${expression}; let p = e.parentElement; while (p && p.scrollHeight <= p.clientHeight + 1) p = p.parentElement; p.scrollTop += e.getBoundingClientRect().top - p.getBoundingClientRect().top - ${by} })()`)
  await d.sleep(600)
}
/** The element on screen that says exactly `words` and holds nothing else. */
const leaf = (words) => `[...document.querySelectorAll("body *")].find((e) => !e.childElementCount && e.offsetParent && e.textContent.trim() === ${JSON.stringify(words)})`
/** The nearest box round `words` that also holds `more`. */
const holder = (words, more) => `(() => { let e = ${leaf(words)}; while (e && !e.innerText.includes(${JSON.stringify(more)})) e = e.parentElement; return e })()`
/** `[left, top, width, height]` from a box's sides. */
const sides = (d, [l, t, r, b]) => {
  const left = Math.max(0, Math.round(l)), top = Math.max(0, Math.round(t))
  return [left, top, Math.min(d.width - left, Math.round(r - left)), Math.min(d.height - top, Math.round(b - top))]
}
const edges = (d, expression) => d.page.eval(`(() => { const r = (${expression}).getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom] })()`)
const after = (expression, selector) => `(() => { let e = (${expression}).nextElementSibling; while (e && !e.matches(${JSON.stringify(selector)})) e = e.nextElementSibling; return e })()`

export const DOCS = {
  "keys-list": {
    width: 1100, height: 1100,
    async set(d) {
      await d.app(`app.openSettingsPage("keys")`)
      await d.sleep(2000)
      await scrollTo(d, `document.querySelector(".sp-sec-page[data-setting=keys]")`)
    },
    async clip(d) {
      const [l, t] = await edges(d, `document.querySelector(".sp-sec-page[data-setting=keys]")`)
      const [, , r] = await edges(d, after(sec("Panes"), ".sp-card"))
      const [, , , b] = await edges(d, `${leaf("New tab in full view")}.closest(".sp-row")`)
      return sides(d, [l - 16, t - 16, r + 16, b + 16])
    },
  },
  sandbox: {
    width: 1200, height: 800,
    async set(d) {
      await d.app(`app.openSpacePage(${JSON.stringify(harbor(d))}, "sandbox")`)
      await d.sleep(2000)
      await scrollTo(d, leaf("Sandbox"))
    },
    async clip(d) {
      const [, t] = await edges(d, leaf("Sandbox"))
      const [l, , r, b] = await edges(d, holder("No sandbox", "Workspace write"))
      return sides(d, [l - 16, t - 16, r + 16, b + 6])
    },
  },
  scripts: {
    width: 1200, height: 800,
    async set(d) {
      const { scripts } = await d.api.call("scripts.list", { spaceId: harbor(d) })
      if (!scripts.length) for (const [name, command] of SCRIPTS) await d.api.call("scripts.save", { spaceId: harbor(d), script: { name, command } })
      await d.app(`app.openSpacePage(${JSON.stringify(harbor(d))}, "scripts")`)
      await d.sleep(2000)
    },
    async clip(d) {
      const [, t] = await edges(d, leaf("Scripts"))
      const [l, , r] = await edges(d, holder("Add script", "Dev server"))
      const [, , , b] = await edges(d, `[...document.querySelectorAll("p, div")].findLast((e) => e.offsetParent && /^Each one runs in a terminal/.test(e.innerText.trim()))`)
      return sides(d, [l - 16, t - 16, r + 16, b + 16])
    },
  },
  connections: {
    width: 1200, height: 1000,
    async set(d) {
      await rail(d, "Connections")
      await d.page.eval(`[...document.querySelectorAll("button")].find((b) => b.innerText.trim() === "Add connection").click()`)
      await d.sleep(2000)
    },
    radius: 16,
    clip: async (d) => box(d, `${leaf("Add a connection")}.closest("[role=dialog], .sheet, .modal") ?? (() => { let e = ${leaf("Add a connection")}; while (e && !e.innerText.includes("Add it to")) e = e.parentElement; return e })()`),
  },
  "library-files": {
    width: 1000, height: 900,
    async set(d) {
      await rail(d, "Library")
    },
    async clip(d) {
      const heading = `[...document.querySelectorAll("body *")].filter((e) => !e.childElementCount && e.offsetParent && e.textContent.trim() === "Recents").pop()`
      const [l, t, r] = await edges(d, `(() => { let e = ${heading}; while (e && !e.innerText.includes("Yesterday")) e = e.parentElement; return e })()`)
      const [, , , b] = await edges(d, `[...document.querySelectorAll("body *")].filter((e) => e.offsetParent && e.textContent.trim() === "11:30 AM").pop()`)
      return sides(d, [l, t, r, b + 28])
    },
  },
  "documents-home": {
    width: 1320, height: 900,
    async set(d) {
      const { id } = d.session("harbor", logouts.title)
      await d.open("harbor", logouts.title)
      await d.app(`await app.openDocuments(null, null, { sessionId: ${JSON.stringify(id)} }, ${JSON.stringify(harbor(d))})`)
      await d.sleep(2500)
      await d.page.eval(`document.querySelector('.documents-tab[role="tab"] [aria-label^="Close"], .documents-tab[role="tab"] button')?.click()`)
      await d.sleep(1500)
    },
    async clip(d) {
      const [l, t, r] = await edges(d, `document.querySelector(".panehost .panel[data-tabbed]")`)
      const [, , , b] = await edges(d, `[...document.querySelectorAll("button, a, div")].filter((e) => e.offsetParent && /^Open the Library/.test(e.innerText.trim())).pop()`)
      return sides(d, [l, t, r, b + 20])
    },
  },
  models: {
    width: 1120, height: 1100,
    set: (d) => SCENES.models.set(d),
    radius: 16,
    clip: (d) => box(d, `document.querySelector(".model-picker")`),
    after: (d) => SCENES.models.after(d),
  },
}
