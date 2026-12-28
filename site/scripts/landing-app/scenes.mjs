/** Each landing picture's window: how a person gets the staged app there. */
import { SPACES } from "./content.mjs"

export const WINDOW = { width: 1320, height: 825, widths: [828, 1320, 1980, 2640, 3960] }
const first = (id) => SPACES.find((s) => s.id === id).sessions[0]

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
  await web.send("Input.insertText", { text: "Make it a pill with an arrow, in the logo’s blue" })
  await d.sleep(500)
}

export const SCENES = {
  "space-site": {
    async set(d) {
      const { title, send } = first("site"), { id } = d.session("site", title)
      await d.open("site", title)
      await d.send("site", title, send)
      await d.allow(id, "browser_open")
      await d.idle(id)
      const web = await d.web(d.urls.site)
      await d.divide(366)
      await design(d, web)
    },
  },
  "space-docs": {
    async set(d) {
      const { title, then } = first("docs")
      await d.open("docs", title)
      await d.documents("docs", title, ["proposal.md", "plants.csv"])
      await d.divide(440)
      await d.send("docs", title, then)
      await d.sleep(6000)
      await d.read("fits on one page now")
    },
    after: (d) => d.halt("docs", first("docs").title),
  },
  "space-mobile": {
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
    each: (d, mode) => d.phone.look(mode),
    after: (d) => d.halt("mobile", first("mobile").title),
  },
  "space-sheets": {
    async set(d) {
      const { title } = first("sheets")
      await d.open("sheets", title)
      await d.documents("sheets", title, ["sales.csv", "holiday-menu.md"])
      await d.divide(440)
      await d.read()
    },
  },
  "space-api": {
    async set(d) {
      const { title, sessions } = { ...first("api"), sessions: SPACES.find((s) => s.id === "api").sessions }
      for (const s of sessions.filter((s) => s.asks)) await d.send("api", s.title, s.send)
      await d.open("api", title)
      await d.sleep(1500)
      await d.read()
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
}
