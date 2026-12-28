/** Each docs picture's window on the staged work home, and the part of it the picture shows. */
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

import { zone } from "./app.mjs"
import { SCENES } from "./scenes.mjs"
import { SPACES } from "./work.mjs"

const [review, , , , guide] = SPACES[0].sessions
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

/** The card in the transcript that asks `words`. */
const card = (words) => `(() => { const e = ${leaf(words)}; return e.closest(".permission-card") ?? e.closest(".pending-request") })()`
/** A new session in Harbor API, sent `words`, open and waiting on what its agent asks. */
const asking = async (d, words) => {
  const { session, itemId } = await d.api.call("sessions.create", { spaceId: harbor(d), agentKind: "claude", model: "claude-opus-5-6", effort: "high", permissionMode: "default", title: words })
  await d.api.call("sessions.send", { id: session.id, text: words })
  await d.until(async () => (await d.status(session.id)) === "waiting_permission", 60_000, words)
  await d.app(`await app.selectSpace(${JSON.stringify(harbor(d))}); await app.openItem(${JSON.stringify(itemId)})`)
  await d.sleep(2500)
  await d.page.eval(`document.activeElement?.blur()`)
}
const sharp = createRequire(createRequire(import.meta.url).resolve("next/package.json"))("sharp")
/** Three settings pages for the question's pictures: calm and light, bold, and dense. */
async function looks(folder) {
  const rows = (n, gap, size, on) => Array.from({ length: n }, (_, i) => `<text x="250" y="${130 + i * gap}" font-size="${size}" fill="currentColor">${["Theme", "Accent colour", "Sidebar translucency", "Reduce motion", "UI font size", "Code font", "Cursor", "App icon", "Line height", "Contrast"][i]}</text><rect x="${880}" y="${118 + i * gap}" width="40" height="18" rx="9" fill="${on(i)}"/>`).join("")
  const page = (bg, side, ink, title, body) => `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="720" font-family="Helvetica" color="${ink}"><rect width="960" height="720" fill="${bg}"/><rect width="200" height="720" fill="${side}"/><text x="250" y="80" font-size="${title}" font-weight="700" fill="${ink}">Appearance</text>${body}</svg>`
  const pages = {
    calm: page("#f7f7f8", "#efeff1", "#222", 28, rows(5, 56, 16, (i) => (i % 3 ? "#d4d4d8" : "#3b82f6"))),
    bold: page("#0b0b0c", "#151517", "#fff", 64, rows(3, 80, 22, (i) => (i ? "#3a3a3e" : "#ff5a36"))),
    dense: page("#1c1c1f", "#242428", "#e4e4e7", 22, rows(10, 40, 12, (i) => (i % 3 ? "#3a3a3e" : "#38bdf8"))),
  }
  fs.mkdirSync(path.join(folder, "design"), { recursive: true })
  for (const [name, svg] of Object.entries(pages)) await sharp(Buffer.from(svg)).png().toFile(path.join(folder, "design", `${name}.png`))
}

/** A finished turn in Harbor API that wrote two files, open. Its session's id. */
async function turned(d) {
  const words = "Why does a refresh log people out?"
  // The turn writes its files for real: start it from the repo as committed.
  fs.rmSync(path.join(d.staged.harbor.folder, "src/auth"), { recursive: true, force: true })
  execFileSync("git", ["checkout", "--", "src/server.ts"], { cwd: d.staged.harbor.folder })
  const { session, itemId } = await d.api.call("sessions.create", { spaceId: harbor(d), agentKind: "claude", model: "claude-opus-5-6", effort: "high", permissionMode: "default", title: words })
  await d.api.call("sessions.send", { id: session.id, text: words })
  await d.until(async () => (await d.events(session.id)).some((e) => e.type === "assistant_text"), 60_000, words)
  await d.idle(session.id)
  await d.app(`await app.selectSpace(${JSON.stringify(harbor(d))}); await app.openItem(${JSON.stringify(itemId)})`)
  await d.sleep(3000)
  return session.id
}

/** A file for vim to show in the terminal picture. */
const SESSION_TS = `import { randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import { db } from "../db";

export const TOKEN_TTL = 12 * 60 * 60 * 1000;
export const REFRESH_TTL = 30 * 24 * 60 * 60 * 1000;
const COOKIE = "harbor_session";

export interface Session {
  token: string;
  userId: string;
  expiresAt: number;
}

export function readSessionCookie(req: Request): string | undefined {
  return req.cookies?.[COOKIE];
}

export function setSessionCookie(res: Response, token: string) {
  res.cookie(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: TOKEN_TTL,
  });
}

export const sessions = {
  async create(userId: string): Promise<Session> {
    const token = randomBytes(32).toString("base64url");
    const session = { token, userId, expiresAt: Date.now() + TOKEN_TTL };
    await db.sessions.insert(session);
    return session;
  },

  async rotate(old: string): Promise<Session> {
    const current = await db.sessions.find(old);
    if (!current || current.expiresAt < Date.now()) throw new Error("expired");
    await db.sessions.delete(old);
    return this.create(current.userId);
  },
};
`

/** Three scheduled tasks in Harbor API: what each asks, when (cron, on this Mac's clock) and on which model. */
const TASKS = [
  ["Dependency sweep", "Check for outdated dependencies and open one pull request with the safe updates.", "0 9 * * 1", { agentKind: "claude", model: "claude-sonnet-5-6" }],
  ["Morning triage", "Read new issues and sort them by area and how urgent they are.", "0 9 * * 1-5", { agentKind: "codex", model: "GPT-6.2 Sol" }],
  ["Weekly numbers", "Sum up this week's numbers: sign-ups, requests and errors, against last week.", "0 16 * * 5", { agentKind: "claude", model: "claude-opus-5-6" }],
]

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
      const { id } = d.session("harbor", guide.title)
      await d.open("harbor", guide.title)
      await d.app(`await app.openDocuments(null, null, { sessionId: ${JSON.stringify(id)} }, ${JSON.stringify(harbor(d))})`)
      await d.sleep(2500)
      // It opens on the file the session made. The picture is of the home behind it.
      await d.until(async () => {
        await d.page.eval(`document.querySelector(".documents-tab-close")?.click()`)
        await d.sleep(500)
        return d.page.eval(`!document.querySelector(".documents-tab-close")`)
      }, 10_000, "no file open")
      await d.page.eval(`[...document.querySelectorAll(".panehost .panel[data-tabbed] label.seg-opt")].find((e) => /^Library/.test(e.innerText.trim())).click()`)
      await d.page.eval(`document.activeElement?.blur()`)
      await d.sleep(1500)
    },
    async clip(d) {
      const [l, t, r] = await edges(d, `document.querySelector(".panehost .documents-pane")`)
      // Down to the fourth file, the cut half way to the fifth.
      const row = (name) => `${leaf(name)}.closest("[role=row], [role=option], li, a, button") ?? ${leaf(name)}.parentElement.parentElement`
      const [, , , above] = await edges(d, row("Pricing page.html"))
      const [, below] = await edges(d, row("Harbor API design review, final.pdf"))
      return sides(d, [l, t, r, (above + below) / 2])
    },
  },
  "new-space-sheet": {
    width: 1320, height: 900,
    async set(d) {
      await rail(d, "New space")
      await d.page.eval(`document.querySelector("[role=dialog] input").focus()`)
      await d.page.send("Input.insertText", { text: "Garden journal" })
      await d.page.eval(`[...document.querySelectorAll("[role=dialog] button")].find((b) => b.innerText.trim() === "More options").click()`)
      await d.page.eval(`document.activeElement?.blur()`)
      await d.sleep(1000)
    },
    radius: 20,
    clip: (d) => box(d, `document.querySelector("[role=dialog]")`),
    after: (d) => d.page.eval(`[...document.querySelectorAll("[role=dialog] button")].find((b) => b.innerText.trim() === "Cancel").click()`),
  },
  "permission-card": {
    width: 840, height: 900,
    set: (d) => asking(d, "Run the settings tests"),
    radius: 16,
    clip: (d) => box(d, card("Allow Bash?")),
  },
  "question-card": {
    width: 1320, height: 900,
    async set(d) {
      await looks(d.staged.harbor.folder)
      await asking(d, "Pick a look for the settings page")
    },
    radius: 16,
    clip: (d) => box(d, card("Which look should the settings page take?")),
  },
  turn: {
    width: 1120, height: 1000,
    async set(d) {
      await turned(d)
      await d.read()
      await d.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: d.height - 5 })
      await d.sleep(800)
    },
    async clip(d) {
      const [l, t, r] = await edges(d, `[...document.querySelectorAll(".panehost .transcript-col")].find((e) => e.offsetParent)`)
      const [, , , b] = await edges(d, `[...document.querySelectorAll(".panehost .transcript-col *")].filter((e) => e.offsetParent && /^You asked:/.test(e.innerText?.trim())).pop()`)
      return sides(d, [l - 20, t - 16, r + 20, b + 20])
    },
  },
  track: {
    // Wide, so the card beside the ticks lands on the empty margin left of the transcript.
    width: 1800, height: 1000,
    async set(d) {
      const id = await turned(d)
      await d.api.call("sessions.send", { id, text: "Make a session last 12 hours" })
      await d.until(async () => (await d.events(id)).filter((e) => e.type === "assistant_text").length > 1, 60_000, "the second answer")
      await d.idle(id)
      await d.sleep(1500)
    },
    radius: 12,
    /** Photographed in one step: `shot` restyles and rescales the page, which fades the card the pointer holds open. */
    async shoot(d, density) {
      // The ticks show once the pointer comes near the transcript's left edge.
      const edge = await d.page.eval(`(() => { const r = [...document.querySelectorAll(".panehost .transcript-wrap")].find((e) => e.offsetParent).getBoundingClientRect(); return { x: r.left + 8, y: r.top + r.height / 2 } })()`)
      await d.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...edge })
      await d.sleep(800)
      const tick = await d.until(() => d.page.eval(`(() => { const r = [...document.querySelectorAll(".track-tick")].find((e) => e.offsetParent)?.getBoundingClientRect(); return r?.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null })()`), 10_000, "the ticks")
      await d.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: tick.x, y: tick.y - 30 })
      await d.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: tick.x, y: tick.y })
      // The track fades out whenever the page loses the pointer for a moment, as it can while it is photographed: hold its hover.
      const { result } = await d.page.send("Runtime.evaluate", { expression: `[...document.querySelectorAll(".panehost .scroll-track")].find((e) => e.offsetParent)` })
      await d.page.send("DOM.getDocument")
      const { nodeId } = await d.page.send("DOM.requestNode", { objectId: result.objectId })
      await d.page.send("CSS.enable")
      await d.page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] })
      await d.sleep(1500)
      const lit = async (when) => {
        const opacity = await d.page.eval(`[".scroll-track", ".track-card"].map((s) => getComputedStyle([...document.querySelectorAll(".panehost " + s)].find((e) => e.offsetParent)).opacity)`)
        if (opacity.some((o) => o !== "1")) throw new Error(`the track is faded ${when} its picture: ${opacity}`)
      }
      await lit("before")
      const [x, y, width, height] = sides(d, await d.page.eval(`(() => { const t = [...document.querySelectorAll(".track-tick")].find((e) => e.offsetParent).getBoundingClientRect(), c = [...document.querySelectorAll(".track-card")].find((e) => e.offsetParent).getBoundingClientRect(); return [t.left - 6, c.top - 14, c.right + 20, c.bottom + 14] })()`))
      // At the window's own scale: under a larger one the page draws the card half faded. The clip's scale makes up the rest.
      const { data } = await d.page.send("Page.captureScreenshot", { format: "png", clip: { x, y, width, height, scale: density / 2 } })
      await lit("after")
      await d.page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] })
      return Buffer.from(data, "base64")
    },
  },
  "terminal-panel": {
    width: 1320, height: 560,
    async set(d) {
      const folder = d.staged.harbor.folder
      fs.mkdirSync(path.join(folder, "src/auth"), { recursive: true })
      fs.writeFileSync(path.join(folder, "src/auth/session.ts"), SESSION_TS)
      const { terminalId, itemId } = await d.api.call("terminals.create", { spaceId: harbor(d), cwd: folder, command: "vim -n -c 'syntax on' -c 'set number' +20 src/auth/session.ts" })
      await d.open("harbor", guide.title)
      await d.beside(d.session("harbor", guide.title).id, itemId)
      await d.sleep(4000)
      // vim drew for the size it started at: have it draw again for the pane's.
      await d.api.call("terminals.write", { terminalId, data: ":redraw!\r" })
      await d.sleep(1500)
    },
    clip: (d) => box(d, `document.querySelector(".panehost .panel[data-tabbed]")`),
    async after(d) {
      for (const { terminalId, running } of await d.api.call("terminals.list")) if (running) await d.api.call("terminals.close", { terminalId })
    },
  },
  schedules: {
    width: 1240, height: 820,
    async set(d) {
      // The window tells the time in a zone where it is mid-morning, and a task's clock is this Mac's: here they agree.
      await d.page.send("Emulation.setTimezoneOverride", { timezoneId: Intl.DateTimeFormat().resolvedOptions().timeZone })
      fs.rmSync(path.join(d.staged.harbor.folder, "src/auth"), { recursive: true, force: true })
      execFileSync("git", ["checkout", "--", "src/server.ts"], { cwd: d.staged.harbor.folder })
      const listed = await d.api.call("schedules.list", { spaceId: harbor(d) })
      for (const { id, title } of Array.isArray(listed) ? listed : listed.schedules) if (TASKS.some(([name]) => name === title)) await d.api.call("schedules.delete", { id })
      let weekly
      for (const [title, goal, cron, constraints] of TASKS) {
        const made = await d.api.call("schedules.create", { spaceId: harbor(d), title, goal, cron, constraints, permissionMode: "default" })
        if (title === "Weekly numbers") weekly = made
      }
      await d.api.call("schedules.runNow", { id: weekly.id })
      await d.sleep(8000)
      await d.fresh()
      await d.app(`app.openDestinationPage("schedules-page")`)
      await d.sleep(2500)
      // The task in the page's own list, not a session of the same name in the space's sidebar.
      await d.page.eval(`[...document.querySelectorAll("body *")].find((e) => !e.childElementCount && e.offsetParent && e.textContent.trim() === "Weekly numbers" && !e.closest(".sb-row, .panel-bar")).click()`)
      await d.sleep(2500)
      // The run from its start: this page's transcript is not in the pane host `read` looks in.
      await d.page.eval(`[...document.querySelectorAll(".transcript")].filter((e) => e.offsetParent).forEach((e) => (e.scrollTop = 0))`)
      await d.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: d.width - 5, y: d.height - 5 })
      await d.sleep(800)
    },
    async clip(d) {
      // The page: its list and the pane beside it, without the rail.
      const [, , rail] = await edges(d, `document.querySelector(".app-rail")`)
      const [, t] = await edges(d, `document.querySelector(".panehost")`)
      return sides(d, [rail, t, d.width, d.height])
    },
    after: (d) => d.page.send("Emulation.setTimezoneOverride", { timezoneId: `Etc/GMT${zone() > 0 ? "-" : "+"}${Math.abs(zone())}` }),
  },
  delegation: {
    width: 1320, height: 900,
    async set(d) {
      const { id } = d.session("harbor", review.title)
      await d.send("harbor", review.title, review.send)
      await d.open("harbor", review.title)
      await d.app(`await app.openAgentsTab(${JSON.stringify(id)})`)
      // Test coverage reports after its 46-second command; the other two are still reading and editing.
      await d.until(() => d.page.eval(`/Done/.test(document.querySelector(".panehost .panel[data-tabbed]")?.innerText ?? "")`), 90_000, "a sub-agent done")
      await d.sleep(1500)
    },
    async clip(d) {
      const [l, t, r] = await edges(d, `document.querySelector(".panehost .panel[data-tabbed] .pane-slot")`)
      const [, , , b] = await edges(d, `[...document.querySelectorAll(".panehost .panel[data-tabbed] *")].filter((e) => e.offsetParent && e.innerText?.trim() === "Open").pop()`)
      return sides(d, [l, t, r, b + 18])
    },
  },
  "onboarding-agents": {
    // On a home of its own, left on its first-run page: capture-docs.mjs starts it apart from the rest.
    firstRun: true,
    width: 1100, height: 800,
    async set(d) {
      await d.page.eval(`[...document.querySelectorAll(".onboarding button")].find((b) => /Get started/.test(b.innerText)).click()`)
      await d.until(() => d.page.eval(`/Choose your agent/.test(document.querySelector(".onboarding").innerText)`), 10_000, "the agent step")
      await d.sleep(3000)
    },
    radius: 22,
    /**
     * Inside the card's edge, where the first run's wallpaper shows through its rim. The card's squircle corners
     * curve deeper than any rounded box the docs can clip to, so they are cut out: shot once on black and once on
     * white, how far each pixel moves is how much of the card covers it.
     */
    async shoot(d) {
      const onboarding = holder("Choose your agent", "Continue")
      const [x, y, width, height] = await box(d, onboarding, -2)
      await d.page.eval(`(() => {
        let e = ${onboarding}
        e.style.boxShadow = "none"
        for (; e.parentElement !== document.documentElement; e = e.parentElement) {
          e.parentElement.dataset.cutHolder = ""
          for (const other of e.parentElement.children) if (other !== e) other.dataset.cutAway = ""
        }
      })()`)
      const on = async (ground) => {
        await d.page.eval(`{ const s = document.getElementById("cutout") ?? document.head.appendChild(Object.assign(document.createElement("style"), { id: "cutout" })); s.textContent = "html { background: ${ground} !important } [data-cut-holder] { background: transparent !important; box-shadow: none !important } [data-cut-holder]::before, [data-cut-holder]::after { display: none !important } [data-cut-away] { visibility: hidden !important }" }`)
        await d.sleep(500)
        const { data } = await d.page.send("Page.captureScreenshot", { format: "png", clip: { x, y, width, height, scale: 1 } })
        return sharp(Buffer.from(data, "base64")).removeAlpha().raw().toBuffer({ resolveWithObject: true })
      }
      const black = await on("#000"), white = await on("#fff")
      const { width: w, height: h } = black.info
      const out = Buffer.alloc(w * h * 4)
      for (let p = 0; p < w * h; p++) {
        const moved = (white.data[p * 3] - black.data[p * 3] + white.data[p * 3 + 1] - black.data[p * 3 + 1] + white.data[p * 3 + 2] - black.data[p * 3 + 2]) / 3
        const alpha = Math.max(0, Math.min(255, Math.round(255 - moved)))
        for (let c = 0; c < 3; c++) out[p * 4 + c] = alpha ? Math.min(255, Math.round((black.data[p * 3 + c] * 255) / alpha)) : 0
        out[p * 4 + 3] = alpha
      }
      return sharp(out, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer()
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
