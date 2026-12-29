/** Each landing picture's window: how a person gets the staged app there. */
import { SPACES } from "./content.mjs"
import { SPACES as WORK } from "./work.mjs"

export const WINDOW = { width: 1320, height: 825, widths: [828, 1320, 1980, 2640, 3960] }
export const FEATURE = { width: 1120, height: 700, widths: [828, 1120, 1680, 2240, 3360] }
export const STEPS = { width: 640, height: 430, widths: [640, 1280, 1920] }
export const TILE = { width: 420, height: 350, widths: [400, 800, 1200] }
const first = (id) => SPACES.find((s) => s.id === id).sessions[0]

/** The part of the window a tile shows, `top` over `expression`'s element: with it `left` in from the edge, or in the middle. */
const around = async (d, expression, { top, left, size = TILE }) => {
  const at = await d.page.eval(`(() => { const r = (${expression}).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width } })()`)
  return [Math.round(left === undefined ? at.x + (at.w - size.width) / 2 : at.x - left), Math.round(at.y - top), size.width, size.height]
}

/**
 * Scroll the transcript down until the turn's "Made in this turn" sits just under the prompter, past its round corners,
 * so the window's lower edge falls in the gap above it rather than across a file's art. The staged answer is long
 * enough to need the scroll.
 */
async function tuck(d) {
  const off = await d.page.eval(`(() => {
    const box = [...document.querySelectorAll(".panehost .transcript")].find((e) => e.offsetParent)
    const made = box.querySelector(".made-h"), card = box.closest(".panel").querySelector(".composer")
    box.scrollTop = 0
    const by = made.getBoundingClientRect().top - card.getBoundingClientRect().top - 22
    box.scrollTop += by
    return by
  })()`)
  if (off < 0) throw new Error(`the answer is ${-Math.round(off)} px short of reaching the prompter`)
  await d.sleep(600)
}

const USAGE = `[...document.querySelectorAll("*")].find((e) => e.childElementCount > 2 && /^Spend.*Tokens.*Sessions/s.test(e.innerText))`

const rail = async (d, name) => {
  await d.click(`.app-rail button[aria-label="${name}"]`)
  await d.sleep(2500)
}
const [review, , , logouts] = WORK[0].sessions

/** Set a field of design mode's inspector, as typing in it does. */
const field = (d, label, value) => d.page.eval(`(() => {
  const input = document.querySelector('.dm-insp [aria-label="${label}"]')
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(value)})
  input.dispatchEvent(new Event("input", { bubbles: true }))
})()`)

/** Pick the page's button in design mode, change its words and corners, and ask for more under it. */
async function design(d, web) {
  await d.until(() => d.page.eval(`document.querySelector('button[aria-label="Design mode"]')?.disabled === false`), 20_000, "design mode")
  await d.click('button[aria-label="Design mode"]')
  const spot = (expression) => d.until(() => web.eval(`(() => { const root = document.querySelector("realm-design-selection")?.shadowRoot; const r = (${expression})?.getBoundingClientRect(); return r ? { x: r.x + Math.min(40, r.width / 2), y: r.y + r.height / 2 } : null })()`), 10_000, expression)
  await d.until(() => web.eval("!!window.__realmPicker"), 10_000, "the picker")
  await d.press(web, await spot(`document.querySelector(".cta")`))
  await d.find('.dm-insp [aria-label="Corner radius"]')
  await field(d, "Text", "Start free trial")
  await field(d, "Corner radius", "10")
  await d.press(web, await spot(`root?.querySelector("textarea")`))
  await web.eval(`document.querySelector("realm-design-selection").shadowRoot.querySelector("textarea").style.caretColor = "transparent"`)
  await web.send("Input.insertText", { text: "Make it a pill with an arrow, in the logo’s blue" })
  await d.sleep(500)
}

export const SCENES = {
  "space-site": {
    tiles: {
      async design(d) {
        const { x, y } = await d.onPage(".cta")
        return [Math.round(x - 29), Math.round(y - 31), TILE.width, TILE.height]
      },
    },
    async set(d) {
      const { title, send } = first("site"), { id } = d.session("site", title)
      await d.open("site", title)
      await d.send("site", title, send)
      await d.allow(id, "browser_open")
      await d.idle(id)
      const web = await d.web(d.urls.site)
      await d.divide(366)
      await design(d, web)
      // The turn's footer names its verb at random, and a long one wraps onto a second line in this width.
      await d.page.eval(`(() => {
        const note = [...document.querySelectorAll(".panehost .transcript *")].find((e) => !e.childElementCount && / for <1s/.test(e.textContent))
        if (note) { note.textContent = note.textContent.replace(/^.* for <1s/, "Pondered for <1s"); for (const e of [note, note.parentElement]) { e.style.whiteSpace = "nowrap"; e.style.flexWrap = "nowrap" } }
      })()`)
      await d.sleep(300)
    },
  },
  "space-docs": {
    async set(d) {
      const { title, reply } = first("docs")
      await d.open("docs", title)
      await d.documents("docs", title, ["proposal.md", "plants.csv"])
      await d.divide(440)
      await d.send("docs", title, reply)
      await d.sleep(6000)
      await d.read("fits on one page now")
    },
    after: (d) => d.halt("docs", first("docs").title),
  },
  "space-mobile": {
    phone: true,
    async set(d) {
      const { title, send } = first("mobile"), { id } = d.session("mobile", title), { simulatorId, itemId } = d.panes.phone
      await d.open("mobile", title)
      await d.beside(id, itemId)
      await d.api.call("simulators.start", { simulatorId, udid: d.phone.udid })
      await d.divide(500)
      await d.until(() => d.page.eval(`[...document.querySelectorAll(".panehost .panel[data-tabbed] img")].some((i) => i.naturalHeight > 1000)`), 60_000, "the phone’s screen")
      await d.send("mobile", title, send)
      await d.allow(id, "simulator_swipe")
      await d.until(async () => (await d.events(id)).some((e) => e.type === "assistant_text"), 40_000, "the check")
      await d.sleep(1500)
    },
    async each(d, mode) {
      d.phone.look(mode)
      await d.sleep(1500)
    },
    tiles: { simulator: (d) => around(d, `[...document.querySelectorAll(".panehost .panel[data-tabbed] img")].find((i) => i.naturalHeight > 1000)`, { top: 24 }) },
    after: (d) => d.halt("mobile", first("mobile").title),
  },
  "space-sheets": {
    async set(d) {
      const { title } = first("sheets")
      await d.open("sheets", title)
      await d.documents("sheets", title, ["sales.csv", "holiday-menu.md"])
      await d.divide(440)
      await tuck(d)
    },
  },
  "space-browser": {
    async set(d) {
      const { title, send } = first("browser"), { id } = d.session("browser", title)
      await d.open("browser", title)
      await d.beside(id, d.panes.camp.itemId)
      await d.divide(440)
      await d.send("browser", title, send)
      await d.allow(id, "browser_navigate")
      const web = await d.web(d.urls.camp)
      await d.allow(id, "browser_do")
      await d.until(() => web.eval(`!!document.querySelector("button.held") && Object.keys(window.__realmAgents ?? {}).length > 0`), 10_000, "the agent’s cursor")
      await d.hold()
    },
    after: (d) => d.halt("browser", first("browser").title),
  },
  "space-school": {
    async set(d) {
      const { title, send } = first("school")
      await d.open("school", title)
      await d.documents("school", title, ["lab-report-4.pdf"])
      await d.divide(440)
      await d.send("school", title, send)
      await d.until(async () => (await d.status(d.session("school", title).id)) === "waiting_permission", 60_000, "the question")
      await d.sleep(1500)
    },
    after: (d) => d.skip("school", first("school").title),
  },
  // Last of its home: its questions stay open, and every sidebar after it would list them.
  "space-api": {
    async set(d) {
      const { title, sessions } = { ...first("api"), sessions: SPACES.find((s) => s.id === "api").sessions }
      for (const s of sessions.filter((s) => s.asks)) await d.send("api", s.title, s.send)
      await d.open("api", title)
      await d.sleep(1500)
      await tuck(d)
    },
  },
  // The figures sit two by two under 560 points, so the crop is wider than a tile and drawn at a tile's size.
  usage: {
    cast: "work", width: 900, height: 800, tiles: { usage: (d) => around(d, USAGE, { top: 14, left: 20, size: { width: 540, height: 450 } }) }, only: true,
    async set(d) {
      await d.app(`app.openSettingsPage("usage")`)
      await d.sleep(2500)
      for (let i = 0; i < 4; i++) {
        const wide = await d.page.eval(`(${USAGE}).getBoundingClientRect().width`)
        if (Math.abs(wide - 500) < 6) break
        await d.size(Math.round(d.width + 500 - wide), 800)
        await d.sleep(800)
      }
    },
  },
  connections: {
    cast: "work", width: 738, height: 800, tiles: { connections: (d) => around(d, `[...document.querySelectorAll("button, [role=button], li, div")].findLast((e) => /^GitHub.*Linear.*Stripe/s.test(e.innerText))`, { top: 32, left: 14 }) }, only: true,
    async set(d) {
      const { servers } = await d.api.call("mcp.list", { spaceId: d.staged.harbor.id })
      for (const { id } of servers) await d.api.call("mcp.tools.list", { id })
      await rail(d, "Connections")
    },
  },
  library: { cast: "work", ...FEATURE, set: (d) => rail(d, "Library") },
  document: {
    cast: "work", width: 1170, height: 800, tiles: { document: (d) => around(d, `[...document.querySelectorAll(".panehost h1")].find((e) => e.textContent === "Harbor API")`, { top: 28, left: 47 }) }, only: true,
    async set(d) {
      await d.open("harbor", "Draft the release notes")
      await d.documents("harbor", "Draft the release notes", ["README.md"])
    },
  },
  models: {
    cast: "work", width: 1120, height: 1100, tiles: { models: (d) => around(d, `document.querySelector(".model-picker")`, { top: 40 }) }, only: true,
    async set(d) {
      const menu = async () => {
        await d.click(".model-chip")
        await d.find(".model-picker")
        await d.sleep(500)
      }
      await d.open("harbor", logouts.title)
      await menu()
      for (const name of ["Fable 5.2", "Opus 5.6", "Sonnet 5.6", "Haiku 5.5", "GPT-6 Astra", "GPT-6 Luna"]) {
        const row = `[...document.querySelectorAll(".mp-row")].findLast((row) => row.querySelector(".mp-row-name").textContent === "${name}")`
        await d.page.eval(`${row}.scrollIntoView({ block: "center" })`)
        await d.sleep(150)
        const at = await d.page.eval(`(() => { const r = ${row}.getBoundingClientRect(); return { x: r.x + 60, y: r.y + r.height / 2 } })()`)
        // The star is there only under a moving pointer, and centred rows come to the same spot.
        for (const x of [at.x - 8, at.x]) await d.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y: at.y })
        await d.until(() => d.page.eval(`!!${row}.querySelector(".mp-star")`), 5_000, `${name}’s star`)
        await d.page.eval(`${row}.querySelector(".mp-star").click()`)
        await d.sleep(150)
      }
      await d.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 })
      await d.key("Escape", 27)
      await d.sleep(500)
      await menu()
      await d.page.eval(`document.querySelector(".mp-track").focus()`)
      await d.key("End", 35)
      await d.sleep(800)
    },
    async after(d) {
      await d.key("Escape", 27)
      await d.sleep(500)
    },
  },
  steps: {
    cast: "work", width: 952, height: 1000, tiles: { steps: (d) => around(d, `[...document.querySelectorAll(".panehost .transcript p")].find((p) => p.textContent.startsWith("The refresh handler"))`, { top: 22, left: 19, size: STEPS }) }, only: true,
    async set(d) {
      const { id } = d.session("harbor", logouts.title)
      await d.send("harbor", logouts.title, logouts.send)
      await d.open("harbor", logouts.title)
      await d.until(async () => (await d.events(id)).filter((e) => e.type === "tool_call").length === 15, 60_000, "the last step")
      await d.page.eval(`document.querySelectorAll(".tool-group-row")[1].click()`)
      await d.sleep(2500)
    },
    // The pointer rests on the sidebar after the clicks, and a row there shows its name over the steps.
    async each(d) {
      await d.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: d.width - 2, y: d.height - 2 })
      await d.sleep(800)
    },
    after: (d) => d.halt("harbor", logouts.title),
  },
  agents: {
    cast: "work", ...FEATURE,
    async set(d) {
      const { id } = d.session("harbor", review.title), started = Date.now()
      await d.send("harbor", review.title, review.send)
      await d.idle(id)
      await d.send("harbor", review.title, review.reply)
      await d.idle(id)
      const wait = (await d.events(id)).findLast((e) => e.type === "tool_result").payload.content
      await d.api.call("sessions.send", { id, text: review.after, afterGroupId: /group (\w+)/.exec(wait)[1] })
      await d.open("harbor", review.title)
      await d.click(".prompter-stack [aria-expanded=false]")
      await d.sleep(Math.max(1500, 108_000 - (Date.now() - started)))
    },
    each: (d) => d.read(),
  },
}
