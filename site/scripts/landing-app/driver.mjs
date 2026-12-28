/** The staged app's window, driven and photographed over DevTools. */
import { createRequire } from "node:module"
import path from "node:path"

import { sleep, until, zone } from "./app.mjs"

const require = createRequire(import.meta.url)
const sharp = createRequire(require.resolve("next/package.json"))("sharp")

// The site puts its own sky and plate behind the window, where the app has a plain ground round its panes.
const CLEAR = ":root{--chrome-ground:transparent!important}html,body{background:transparent!important}"
const STILL = "*{caret-color:transparent!important}"
const STORE = `window.__app ??= (() => {
  const el = document.querySelector(".panehost") ?? document.querySelector("#root > *")
  const key = Object.keys(el).find((key) => key.startsWith("__reactFiber$"))
  for (let f = el[key]; f; f = f.return) {
    const v = f.memoizedProps?.value
    if (typeof v?.getState === "function" && "activeProfileId" in v.getState()) return v
  }
})()`

/** `cdp` is the app's own DevTools client (its scripts/lib/live-app.mjs). */
export async function drive({ cdp, api, ports, staged }) {
  const targets = async () => (await fetch(`http://127.0.0.1:${ports.cdp}/json/list`)).json()
  const connect = async (target) => {
    const c = await cdp(target.webSocketDebuggerUrl)
    await c.send("Emulation.setFocusEmulationEnabled", { enabled: true })
    return c
  }
  // The quick chat's panel is a second page of the app's, always there and hidden.
  let page
  for (const target of (await targets()).filter((t) => t.type === "page" && t.url.startsWith("file://"))) {
    const c = await connect(target)
    if (!page && (await c.eval("window.realm?.surface ?? null")) === null) page = c
    else c.close()
  }
  const main = await cdp((await (await fetch(`http://127.0.0.1:${ports.inspect}/json/list`)).json())[0].webSocketDebuggerUrl)
  const app = (code) => page.eval(`${STORE};(async () => { const app = window.__app.getState(); ${code} })()`)
  const style = (id, css) => page.eval(`{ const s = document.getElementById("${id}") ?? document.head.appendChild(Object.assign(document.createElement("style"), { id: "${id}" })); s.textContent = ${JSON.stringify(css)} }`)
  // The time under each answer is read in a zone where it is mid-morning.
  const offset = zone()
  await page.send("Emulation.setTimezoneOverride", { timezoneId: `Etc/GMT${offset > 0 ? "-" : "+"}${Math.abs(offset)}` })
  let views = [], held = null
  const seat = () => page.eval(`(() => { const e = document.querySelector(".browser-view-host"), r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, corner: parseFloat(getComputedStyle(e).getPropertyValue("--pane-view-radius")) || 0 } })()`)
  const photograph = async (view, density) => {
    const { w, h } = await seat()
    await view.send("Emulation.setDeviceMetricsOverride", { width: Math.round(w), height: Math.round(h), deviceScaleFactor: density, mobile: false })
    await sleep(300)
    const { data } = await view.send("Page.captureScreenshot", { format: "png" })
    await view.send("Emulation.clearDeviceMetricsOverride")
    return Buffer.from(data, "base64")
  }

  const drag = async (by) => {
    const at = await until(() => page.eval(`(() => {
      const left = document.querySelector(".panehost .panel[data-tabbed]").getBoundingClientRect().left
      const line = [...document.querySelectorAll("*")].map((n) => [n, n.getBoundingClientRect()]).find(([n, r]) => getComputedStyle(n).cursor === "col-resize" && r.width < 24 && r.height > 200 && Math.abs(r.left + r.width / 2 - left) < 30)?.[1]
      return line && { x: line.left + line.width / 2, y: line.top + line.height / 2 }
    })()`), 10_000, "the line between the panes")
    const mouse = (type, x, buttons) => page.send("Input.dispatchMouseEvent", { type, x, y: at.y, button: "left", buttons, clickCount: 1 })
    await mouse("mousePressed", at.x, 1)
    for (let i = 1; i <= 12; i++) await mouse("mouseMoved", at.x + (by * i) / 12, 1)
    await mouse("mouseReleased", at.x + by, 0)
    await sleep(400)
  }

  const d = {
    page, api, app, staged, targets, connect, sleep, until,
    session: (space, title) => staged[space].sessions[title],
    async size(width, height, density = 2) {
      await main.eval(`(async () => { for (const w of require("electron").BrowserWindow.getAllWindows()) if (await w.webContents.executeJavaScript("window.realm?.surface ?? null") === null) w.setContentSize(${width}, ${height}) })()`, { includeCommandLineAPI: true })
      await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: density, mobile: false })
      Object.assign(d, { width, height })
      await sleep(400)
    },
    /** Load the window again: the app keeps the panes it has shown on the page, hidden, and a scene starts without them. */
    async fresh() {
      await page.send("Page.reload")
      await sleep(1000)
      await until(() => page.eval(`!!document.querySelector(".app-rail") && !!document.querySelector(".panehost")`), 30_000, "the window")
      await style("capture", STILL)
      await sleep(500)
    },
    async open(space, title) {
      await app(`await app.selectSpace(${JSON.stringify(staged[space].id)}); await app.openItem(${JSON.stringify(d.session(space, title).itemId)})`)
      await until(() => page.eval(`!!document.querySelector(".composer-input")`), 10_000, title)
      await sleep(500)
    },
    send: (space, title, text) => api.call("sessions.send", { id: d.session(space, title).id, text }),
    events: async (id) => (await api.call("sessions.events", { id })).map((e) => e.event),
    status: async (id) => (await api.call("sessions.get", { id })).status,
    idle: (id) => until(async () => (await d.status(id)) === "idle", 150_000, "the turn's end"),
    /** Say yes to the next thing this session asks to do, as its person would. */
    async allow(id, tool) {
      const asked = await until(async () => {
        const all = await d.events(id)
        const answered = new Set(all.filter((e) => e.type === "permission_response").map((e) => e.payload.requestId))
        return all.find((e) => e.type === "permission_request" && !answered.has(e.payload.requestId) && (!tool || e.payload.toolName.includes(tool)))
      }, 60_000, `${tool ?? "a tool"} to ask`)
      await api.call("sessions.respondPermission", { id, requestId: asked.payload.requestId, decision: "allow" })
    },
    beside: async (id, itemId) => { await app(`await app.openInSidePane(${JSON.stringify(id)}, ${JSON.stringify(itemId)})`); await sleep(800) },
    /** Open files in the session's side pane, the first of them in front. */
    async documents(space, title, paths) {
      let opened
      for (const file of paths) opened = await api.call("documents.openPath", { spaceId: staged[space].id, path: file })
      await d.beside(d.session(space, title).id, opened.itemId)
      await sleep(1000)
      const name = JSON.stringify(path.parse(paths[0]).name)
      const tab = `[...document.querySelectorAll('.documents-tab[role="tab"]')].find((t) => t.textContent.trim() === ${name})`
      await until(async () => {
        if (await page.eval(`${tab}?.getAttribute("aria-selected") === "true"`)) return true
        await page.eval(`${tab}?.querySelector(".documents-tab-label").click()`)
        await sleep(300)
      }, 10_000, paths[0])
      await sleep(800)
    },
    async halt(space, title) {
      await api.call("sessions.interrupt", { id: d.session(space, title).id })
      await d.idle(d.session(space, title).id)
    },
    /** Scroll the session's transcript to its start, to the line that says `from`, or to its end for "end". */
    async read(from) {
      await page.eval(`(() => {
        const box = [...document.querySelectorAll(".panehost .transcript")].find((e) => e.offsetParent), from = ${JSON.stringify(from ?? null)}
        const line = from && [...box.querySelectorAll("p")].find((p) => p.textContent.includes(from))
        if (from === "end") return void (box.scrollTop = box.scrollHeight)
        box.scrollTop = line ? box.scrollTop + line.getBoundingClientRect().top - box.getBoundingClientRect().top - 24 : 0
      })()`)
      await sleep(600)
    },
    /** Close the question a session is asking, as its Skip does. */
    async skip(space, title) {
      const { id } = d.session(space, title)
      const { payload } = (await d.events(id)).findLast((e) => e.type === "permission_request")
      await api.call("sessions.respondPermission", { id, requestId: payload.requestId, decision: "deny" })
      await d.idle(id)
    },
    find: (selector, ms = 10_000) => until(() => page.eval(`(() => { const r = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect(); return r?.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height, left: r.x, top: r.y } : null })()`), ms, selector),
    click: (selector) => page.eval(`document.querySelector(${JSON.stringify(selector)}).click()`),
    key: (key, code) => page.send("Input.dispatchKeyEvent", { type: "keyDown", key, code: key, windowsVirtualKeyCode: code }),
    async press(c, { x, y }) {
      for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await c.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 })
    },
    /** Drag the line between a session and its side pane until the session is `width` wide. */
    async divide(width) {
      const wide = () => page.eval(`document.querySelector(".panehost .panel:not([data-tabbed])").getBoundingClientRect().width`)
      for (let i = 0; i < 4 && Math.abs((await wide()) - width) > 3; i++) await drag(width - (await wide()))
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: d.height - 5 })
      await sleep(500)
    },
    /** The page of the browser pane showing `url`, to drive and to photograph in its place. */
    async web(url) {
      const target = await until(async () => (await targets()).find((t) => t.url.startsWith(url)), 20_000, url)
      const c = await connect(target)
      views = [c]
      return c
    },
    /** Where a part of that page is in the window. */
    async onPage(selector) {
      const [view] = views, at = await seat()
      const r = await view.eval(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x, y: r.y } })()`)
      return { x: at.x + r.x, y: at.y + r.y }
    },
    /** Photograph the page now, for `shot` to use: what an agent draws on it is gone a moment after it acts. */
    async hold() {
      const [view] = views
      held = await photograph(view, 3)
    },
    clearViews: () => { views.forEach((c) => c.close()); views = []; held = null },
    async mode(mode) {
      await api.call("settings.set", { key: "ui.theme", value: mode })
      await until(() => page.eval(`document.documentElement.dataset.mode === "${mode}"`), 10_000, mode)
      await sleep(700)
    },
    /** The window as it looks now: the app's own picture, with each web page's put where its native view sits. */
    async shot({ density = 3, glass = true, clip, css = "" } = {}) {
      await style("capture", STILL + (glass ? CLEAR : "") + css)
      await page.send("Emulation.setDefaultBackgroundColorOverride", glass ? { color: { r: 0, g: 0, b: 0, a: 0 } } : {})
      await page.send("Emulation.setDeviceMetricsOverride", { width: d.width, height: d.height, deviceScaleFactor: density, mobile: false })
      await until(() => page.eval(`document.fonts.status === "loaded" && [...document.images].every((i) => i.complete)`), 15_000, "the pictures")
      await sleep(500)
      const { data } = await page.send("Page.captureScreenshot", { format: "png" })
      let png = Buffer.from(data, "base64")
      for (const view of views) {
        const at = await seat()
        const inner = await sharp(held ?? (await photograph(view, density))).resize(Math.round(at.w) * density).png().toBuffer()
        const { width, height } = await sharp(inner).metadata()
        const cut = await sharp(inner).composite([{ input: Buffer.from(`<svg width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${at.corner * density}"/></svg>`), blend: "dest-in" }]).png().toBuffer()
        png = await sharp(png).composite([{ input: cut, left: Math.round(at.x * density), top: Math.round(at.y * density) }]).png().toBuffer()
      }
      await page.send("Emulation.setDeviceMetricsOverride", { width: d.width, height: d.height, deviceScaleFactor: 2, mobile: false })
      await style("capture", STILL)
      if (!clip) return png
      const [left, top, width, height] = clip.map((n) => n * density)
      return sharp(png).extract({ left, top, width, height }).png().toBuffer()
    },
    close() { d.clearViews(); page.close(); main.close() },
  }
  await style("capture", STILL)
  return d
}
