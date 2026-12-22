/**
 * Live check and captures for the side panel's two tab strips: the panel's own tabs in the title row,
 * and the Documents pane's row of open files under it.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/tabs-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Claude, opens
 * a session with a mix of tabs beside it (Documents, a page with a long title, a terminal, a machine,
 * the sub-agents, an app, pages with short and long titles) and a mix of files in Documents, and
 * shoots both strips at 2, 6 and 12 tabs, wide and at the panel's narrowest, unpinned and with two
 * pinned on each strip, in One light, Rosé Pine dark and Catppuccin dark. Then each strip's
 * right-click menu per kind, a film of the scroll (wheel, a far tab chosen, the pins holding still),
 * and a relaunch on the same home to show the pins kept. LIVE_TAG=before runs the same tabs on a build
 * without pins and skips what it cannot do.
 *
 * Then the review's cases: 6 and 10 pins on each strip at three panel widths, a bulk close over a file
 * waiting on its autosave and a file in conflict, and each strip's Close to the right or Close others
 * from a tab not in front. LIVE_ONLY=review runs only those, on 12 tabs a strip; LIVE_ONLY=bulk only the
 * closes.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonState, daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-tabs-live");
const TAG = process.env.LIVE_TAG ?? "after";
const STRICT = TAG !== "before";
const REVIEW_ONLY = process.env.LIVE_ONLY === "review" || process.env.LIVE_ONLY === "bulk";
const BULK_ONLY = process.env.LIVE_ONLY === "bulk";
const HIT_ONLY = process.env.LIVE_ONLY === "hit";
const FILM = path.join(OUT, `${TAG}-film`);
fs.mkdirSync(OUT, { recursive: true });

/** Every wait in this check has a deadline: a step that never answers (a renderer that stops
 *  painting, a CDP call lost) fails its row and the run goes on, so nothing holds the machine. */
const STEP_MS = 20_000;
const deadline = (p, ms, what) => {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`no answer after ${ms}ms: ${what}`)), ms); })]).finally(() => clearTimeout(t));
};

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && STRICT) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify(rows, null, 2));
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(String(msg.id))?.(msg);
  });
  return {
    ready: deadline(new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", () => rej(new Error("rpc socket"))); }), STEP_MS, "rpc open"),
    call: (method, params) => deadline(new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }), STEP_MS, method),
    close: () => ws.close(),
  };
}

/** The files Documents opens, in order: kinds and name lengths mixed, one very long. */
const FILES = [
  ["plan.md", "# Plan\n"], ["2026-12-21 quarterly planning notes for the launch review meeting.md", "# Notes\n"],
  ["pricing.csv", "tier,price\nPro,20\n"], ["notes.tex", "\\section{Notes}\n"], ["server.ts", "export {};\n"], ["todo.md", "- ship\n"],
  ["roadmap.md", "# Roadmap\n"], ["a.md", "# A\n"], ["launch-checklist-final-v3.md", "# Checklist\n"], ["data.json", "{}\n"],
  ["README.md", "# Readme\n"], ["changelog.md", "# Changelog\n"],
];
/** The panel's tabs after Documents, in the order they are added: 1 makes 2, 5 make 6, 11 make 12. */
const TOP = [
  { page: "GitHub - acme/realm: Local-first agentic development and work environment" },
  { tool: "terminal" }, { tool: "machine" }, { tool: "agents" }, { page: "Docs", address: true },
  { tool: "viewer" }, { page: "Pricing — Stripe" }, { page: "localhost:5173" }, { page: "Realm changelog" },
  { page: "Figma – Launch kit" }, { page: "Vercel deployments" },
];
const COUNTS = [2, 6, 12];
const PASSES = [["light", "one"], ["dark", "rosepine"], ["dark", "catppuccin"]];
const W = 1440, H = 900;
const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" }, "ui.confirmDelete": false };

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const S = `${STORE}.getState()`;
const PANEL = `document.querySelector(".panel[data-tabbed]")`;
const TOPS = `${PANEL}?.querySelector(".pane-tabs[role=tablist]")`;
const DOCROW = `document.querySelector(".documents-pane .documents-tabs")`;
const DOCS = `document.querySelector(".documents-pane .documents-tabs-scroll") ?? ${DOCROW}`;
// The chosen tab is what a person reads: clear of each edge's dissolve where the strip shows one (it
// shows one only where there is more that way), or, wider than the room between them, lined up by its
// start just past the start's.
const IN_VIEW = `(strip, sel) => { const s = strip.getBoundingClientRect(), t = strip.querySelector(sel)?.getBoundingClientRect();
  const band = parseFloat(getComputedStyle(strip).getPropertyValue("--fade-w")) || 28, sides = strip.getAttribute("data-dissolve-x") ?? "";
  const lo = s.left + (sides.includes("start") ? band : 0), hi = s.right - (sides.includes("end") ? band : 0);
  const ok = !!t && t.left >= lo - 1 && (t.right <= hi + 1 || (t.width > hi - lo && t.left <= lo + 1));
  return { ok, sides, band, clear: [Math.round(lo), Math.round(hi)], tab: t && [Math.round(t.left), Math.round(t.right)] }; }`;

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-tabs-home-"));
const ARGS = ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"];

let app = await launchLiveApp({ name: "tabs", inspect: true, keep: true, timeoutMs: 60_000, args: ARGS,
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" } });
console.log("PORTS", JSON.stringify(app.ports));
/** The first launch's folder, kept for the relaunch to boot its home again; removed at the end either way. */
const firstScratch = app.scratch;
// Stopped from outside (a timeout around the run): close the app and its server before going.
process.once("SIGTERM", () => { app.stop().finally(() => process.exit(143)); setTimeout(() => process.exit(143), 10_000).unref(); });
const ev = (expr) => deadline(app.page.eval(expr), STEP_MS, expr.replace(/\s+/g, " ").slice(0, 90));
const send = (method, params) => deadline(app.page.send(method, params), STEP_MS, method);
/** One step of the run: printed as it starts, so a log shows where a run stood, and a step that throws
 *  or runs out of time fails its own row instead of ending the run. */
let silent = 0;
async function step(name, fn) {
  console.log(`STEP ${name}`);
  try {
    const v = await fn();
    silent = 0;
    return v;
  } catch (err) {
    const error = String(err?.message ?? err).slice(0, 300);
    row(`${name}: the step ran`, false, { error });
    // A renderer that has stopped answering will not start again: end the run rather than wait out
    // every step's deadline in turn.
    if (error.startsWith("no answer") && ++silent >= 3) throw new Error(`the app stopped answering at ${name}`);
    return undefined;
  }
}

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada").replace(/\\/(?:private\\/)?var\\/folders\\/[^\\s]*/g, "/Users/ada/atlas");
  for (const em of document.querySelectorAll(".hero-greeting em")) em.textContent = "Ada";
  for (const e of document.querySelectorAll("[title]")) e.title = e.title.replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada");
  return true; })()`);
const ground = () => ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
const unground = () => ev(`(() => { document.documentElement.style.background = ""; return true; })()`);

async function shot(name, clip) {
  await ground();
  await stub();
  const file = path.join(OUT, `${TAG}-${name}.png`);
  const { data } = await send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  await unground();
  console.log(`SHOT ${file}`);
}

async function emulate() {
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
    new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
}

/** The panel's bar and the Documents row under it: both strips in one picture. */
const stripsClip = () => ev(`(() => { const p = ${PANEL}; const row = ${DOCROW}; if (!p) return null; const r = p.getBoundingClientRect();
  const bottom = row ? row.getBoundingClientRect().bottom : r.top + 48; return { x: Math.max(0, r.left - 12), y: Math.max(0, r.top - 4), width: Math.min(${W}, r.right + 12) - Math.max(0, r.left - 12), height: bottom - r.top + 16 }; })()`);
const mouse = (type, p, extra = {}) => send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, ...extra });

/** Every tab of each strip whose title is cut while the tab is under its cap: the squeeze. */
const squeezed = () => ev(`(() => {
  const cap = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--tab-w-max")) || 220;
  const check = (tabs, label) => [...tabs].filter((t) => { const l = t.querySelector(label); const title = l?.querySelector(".pane-tab-title, span");
    return title && title.scrollWidth > title.clientWidth + 1 && t.getBoundingClientRect().width < (t.dataset.pinned !== undefined ? 0 : cap - 1); })
    .map((t) => ({ text: t.textContent.trim().slice(0, 30), w: Math.round(t.getBoundingClientRect().width) }));
  return { top: check(${PANEL}?.querySelectorAll(".pane-tab") ?? [], ".pane-tab-label"),
    docs: check(document.querySelectorAll(".documents-pane .documents-tab:not(.documents-home-tab)"), ".documents-tab-label") }; })()`);
const widths = () => ev(`({ top: [...(${PANEL}?.querySelectorAll(".pane-tab") ?? [])].map((t) => Math.round(t.getBoundingClientRect().width)),
  docs: [...document.querySelectorAll(".documents-pane .documents-tab")].map((t) => Math.round(t.getBoundingClientRect().width)) })`);

let api, sessionId, sessionItem, cwd, envId, addressTab = null;
const docsItem = () => ev(`${S}.items.find((i) => i.kind === "documents")?.id ?? null`);
const panelLeaf = () => ev(`(() => { const find = (l) => l.type === "leaf" ? (l.tabs ? l : null) : l.children.map(find).find(Boolean) ?? null; return find(${S}.layout)?.id ?? null; })()`);
const topCount = () => ev(`${PANEL}?.querySelectorAll(".pane-tab").length ?? 0`);
const docCount = () => ev(`document.querySelectorAll(".documents-pane .documents-tab:not(.documents-home-tab)").length`);
const showDocuments = async () => {
  const id = await docsItem(); const leaf = await panelLeaf();
  await ev(`${S}.openItem(${JSON.stringify(id)}, ${JSON.stringify(leaf)})`);
  await until(() => ev(`!!${DOCROW}`), 10_000, "the Documents row");
  await sleep(400);
};

async function addTop(spec) {
  const before = await topCount();
  if (spec.page) {
    const had = await ev(`[...${PANEL}.querySelectorAll(".pane-tab")].map((t) => t.dataset.id)`);
    // A page with an address of its own is the kind a copy makes sense for (its menu offers Duplicate
    // and Mute); the app's own server, on this machine, is one that needs no network.
    await ev(spec.address ? `${S}.openLinkInBrowser(${JSON.stringify(`http://127.0.0.1:${app.ports.server}/`)})` : `${S}.newTab()`);
    await until(async () => (await topCount()) > before, 10_000, `tab ${spec.page}`);
    const id = await ev(`[...${PANEL}.querySelectorAll(".pane-tab")].map((t) => t.dataset.id).find((x) => !${JSON.stringify(had)}.includes(x))`);
    if (spec.address) addressTab = id;
    await api.call("items.update", { id, title: spec.page });
    await until(() => ev(`${S}.items.find((i) => i.id === ${JSON.stringify(id)})?.title === ${JSON.stringify(spec.page)}`), 10_000, "retitled");
  } else {
    const call = { terminal: `showSessionTerminal(${JSON.stringify(sessionId)})`, agents: `openAgentsTab(${JSON.stringify(sessionId)})`,
      machine: `newMachine(null, { sessionId: ${JSON.stringify(sessionId)} })`, viewer: `newViewer(null, { sessionId: ${JSON.stringify(sessionId)} })` }[spec.tool];
    await ev(`${S}.${call}`);
    await until(async () => (await topCount()) > before, 10_000, `tab ${spec.tool}`);
  }
}
async function openFile(name) {
  const before = await docCount();
  await api.call("documents.openPath", { spaceId: (await api.call("spaces.list", {}))[0].id, environmentId: envId, path: name });
  await until(async () => (await docCount()) > before, 10_000, `file ${name}`);
}

async function setLook(mode, theme) {
  if (mode === "dark") await api.call("settings.set", { key: "ui.themeName.dark", value: theme });
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)} && document.documentElement.dataset.theme === ${JSON.stringify(theme)}`), 10_000, `${mode}-${theme}`);
  await sleep(800);
}
const canPin = () => ev(`typeof ${S}.pinTab === "function"`);
const pinTop = (ids, on) => ev(`(async () => { for (const id of ${JSON.stringify(ids)}) await ${S}.pinTab(id, ${on}); return true; })()`);
/** Pin or unpin a file through the row's own menu, as a person does. */
async function pinFile(name, on) {
  await ev(`(() => { const t = [...document.querySelectorAll(".documents-pane .documents-tab")].find((x) => x.querySelector("[title]")?.title === ${JSON.stringify(name)});
    t.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 600, clientY: 100 })); return true; })()`);
  await until(() => ev(`!![...document.querySelectorAll("[role=menuitem]")].find((r) => r.textContent === ${JSON.stringify(on ? "Pin" : "Unpin")})`), 5_000, "pin row");
  await ev(`[...document.querySelectorAll("[role=menuitem]")].find((r) => r.textContent === ${JSON.stringify(on ? "Pin" : "Unpin")}).click()`);
  await until(() => ev(`(() => { const t = [...document.querySelectorAll(".documents-pane .documents-tab")].find((x) => x.querySelector("[title]")?.title === ${JSON.stringify(name)}); return (t?.dataset.pinned !== undefined) === ${on}; })()`), 5_000, `pinned ${name}`);
}
const filePinned = (name) => ev(`[...document.querySelectorAll(".documents-pane .documents-tab[data-pinned]")].some((x) => x.querySelector("[title]")?.title === ${JSON.stringify(name)})`);
const topIds = () => ev(`[...${PANEL}.querySelectorAll(".pane-tab")].map((t) => t.dataset.id)`);

/** The "+" of each strip in view and a tab that scrolls still in reach, however many pins. */
const reach = () => ev(`(() => {
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { l: Math.round(r.left), r: Math.round(r.right), w: Math.round(r.width) }; };
  const panel = box(${PANEL}), row = document.querySelector(".documents-pane .documents-tabs");
  return { panel, top: { add: box(${PANEL}.querySelector(".pane-tabs-add")), scroller: box(${TOPS}), pins: box(${PANEL}.querySelector(".pane-tabs-pinned")),
      loose: (${TOPS})?.querySelectorAll(".pane-tab").length ?? 0, crowd: !!${PANEL}.querySelector(".pane-strip[data-pins-crowd]") },
    docs: { row: box(row), add: box(row?.querySelector(".documents-new")), scroller: box(${DOCS}), pins: box(row?.querySelector(".documents-tabs-pinned")),
      loose: (${DOCS})?.querySelectorAll(".documents-tab").length ?? 0, crowd: !!row?.hasAttribute("data-pins-crowd") } }; })()`);
const reachable = (m) => {
  const strip = (s, right) => !!s.add && s.add.w > 0 && s.add.r <= right + 1 && !!s.scroller && s.scroller.w >= 28 && s.add.l >= s.scroller.r - 1 && s.loose > 0;
  return strip(m.top, m.panel.r) && strip(m.docs, m.docs.row?.r ?? m.panel.r);
};
const scrollAllToStart = () => ev(`(() => { for (const el of [${TOPS}, ${DOCS}, ${PANEL}?.querySelector(".pane-tabs-pinned"), document.querySelector(".documents-tabs-pinned")]) if (el) el.scrollLeft = 0; return true; })()`);

/** 6 and then 10 pins on each strip, wide, just over the narrow rung and at the narrowest, in each look. */
async function manyPins() {
  if (!(await canPin())) return;
  // The share of the panel that makes it just wider than the rung where pins drop to their glyphs anyway.
  const mid = await step("a panel just over the narrow rung", async () => {
    for (let share = 0; share <= 0.5; share += 0.01) {
      await ev(`${S}.resizePanel(${share})`);
      await sleep(80);
      const w = await ev(`${PANEL}.getBoundingClientRect().width`);
      if (w > 530) return { share, w: Math.round(w) };
    }
    return null;
  });
  console.log("MID", JSON.stringify(mid));
  const WIDTHS = [["wide", 0.5], ...(mid ? [["mid", mid.share]] : []), ["narrow", 0]];
  for (const [mode, theme] of PASSES) {
    await step(`look ${mode}-${theme}`, () => setLook(mode, theme));
    await step("show Documents", showDocuments);
    for (const n of [6, 10]) {
      await step(`${mode}-${theme}: pin ${n} on each strip`, async () => {
        const loose = await ev(`[...(${TOPS}).querySelectorAll(".pane-tab")].map((t) => t.dataset.id)`);
        const pinnedTop = await ev(`${PANEL}.querySelectorAll(".pane-tab[data-pinned]").length`);
        await pinTop(loose.slice(0, n - pinnedTop), true);
        for (const [name] of FILES.slice(0, n)) if (!(await filePinned(name))) await pinFile(name, true);
      });
      for (const [width, share] of WIDTHS) {
        const L = `${mode}-${theme}-${n}pins-${width}`;
        await step(L, async () => {
          await ev(`${S}.resizePanel(${share}, { commit: true })`);
          await sleep(500);
          await scrollAllToStart();
          await mouse("mouseMoved", { x: 5, y: H - 5 });
          await sleep(300);
          await shot(L, await stripsClip());
          const m = await reach();
          row(`${L}: each strip's + is in view and a tab that scrolls is in reach`, reachable(m), m);
        });
      }
    }
    await step(`${mode}-${theme}: unpin`, async () => {
      const ids = await ev(`[...${PANEL}.querySelectorAll(".pane-tab[data-pinned]")].map((t) => t.dataset.id)`);
      await pinTop(ids, false);
      for (const [name] of FILES) if (await filePinned(name)) await pinFile(name, false);
    });
  }
  await step("panel wide", () => ev(`${S}.resizePanel(0.5, { commit: true })`));
}

const fileTab = (name) => `[...document.querySelectorAll(".documents-pane .documents-tab")].find((x) => x.querySelector("[title]")?.title === ${JSON.stringify(name)})`;
const frontFile = () => ev(`document.querySelector(".documents-pane .documents-tab[data-active] [title]")?.title ?? null`);
/** A right-click on a tab and a row of its menu, as one quick act: typing waits 700ms for its autosave. */
const menuRow = (tabExpr, label) => ev(`(async () => { const t = ${tabExpr}; t.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, clientX: 600, clientY: 100 }));
  const find = () => [...document.querySelectorAll("[role=menuitem]")].find((x) => x.textContent === ${JSON.stringify(label)});
  for (let i = 0; i < 30 && !find(); i++) await new Promise((r) => setTimeout(r, 10));
  const r = find(); r?.click(); return !!r; })()`);
async function chooseFile(name) {
  await ev(`${fileTab(name)}.querySelector(".documents-tab-label").click()`);
  await until(async () => (await frontFile()) === name, 10_000, `${name} in front`);
  await until(() => ev(`!!document.querySelector(".documents-pane .documents-body [contenteditable=true], .documents-pane .documents-body .cm-content")`), 10_000, `${name}'s editor`);
  await sleep(500);
}
const typeInFront = async (text) => {
  await ev(`(() => { const e = document.querySelector(".documents-pane .documents-body [contenteditable=true], .documents-pane .documents-body .cm-content"); e.focus(); return true; })()`);
  await send("Input.insertText", { text });
};

/** The files a bulk close is about, in view: the row scrolled to the file in front. */
const revealFront = () => ev(`(() => { const d = ${DOCS}; const t = d?.querySelector(".documents-tab[data-active]"); if (t) d.scrollLeft = t.offsetLeft - d.clientWidth / 2; return true; })()`);
/** Close to the right from a file not in front, over a file waiting on its autosave and one in conflict,
 *  and Close others on the top strip from a tab not in front. Each with a tab the old rule would have
 *  brought to the front instead: the row's first file, and a pin after the closed tabs. */
async function bulkCloses() {
  await step("look light-one", () => setLook("light", "one"));
  await step("panel wide", async () => { await ev(`${S}.resizePanel(0.5, { commit: true })`); await sleep(400); });
  await step("show Documents", showDocuments);
  const disk = (name) => fs.readFileSync(path.join(cwd, name), "utf8");
  // None of them pinned after the relaunch, which keeps the first two files pinned.
  const [from, conflicted, waiting] = [FILES[4][0], FILES[5][0], FILES[6][0]];
  await step("a file in conflict", async () => {
    await chooseFile(conflicted);
    await typeInFront("reader typing ");
    // An agent writes the file before the reader's typing reaches it.
    fs.writeFileSync(path.join(cwd, conflicted), "- the agent's list\n");
    await until(() => ev(`!!${fileTab(conflicted)}?.querySelector("[aria-label='Needs attention']")`), 10_000, "the conflict's mark");
    await chooseFile(waiting);
    await revealFront();
    await mouse("mouseMoved", { x: 5, y: H - 5 });
    await shot("light-one-bulk-close-before", await stripsClip());
  });
  await step("Close to the right over typing and a conflict", async () => {
    await typeInFront("typed then closed ");
    const opened = await menuRow(fileTab(from), "Close to the right");
    await until(async () => !(await ev(`!!${fileTab(waiting)}`)), 10_000, `${waiting} closed`).catch(() => {});
    await sleep(800);
    const seen = { opened, front: await frontFile(), tabs: await ev(`[...document.querySelectorAll(".documents-pane .documents-tab:not(.documents-home-tab) [title]")].map((x) => x.title)`),
      waiting: disk(waiting), conflicted: disk(conflicted), mark: await ev(`!!${fileTab(conflicted)}?.querySelector("[aria-label='Needs attention']")`) };
    row("a bulk close writes the typing waiting on its autosave, then closes its tab", seen.waiting.includes("typed then closed") && !seen.tabs.includes(waiting), seen);
    row("a bulk close leaves a file in conflict open, its mark on it and disk as the agent left it", seen.tabs.includes(conflicted) && seen.mark && seen.conflicted === "- the agent's list\n", seen);
    row("after Close to the right the file right-clicked is in front, not the row's first", seen.front === from, seen);
    await revealFront();
    await mouse("mouseMoved", { x: 5, y: H - 5 });
    await sleep(300);
    await shot("light-one-bulk-close-after", await stripsClip());
  });
  await step("the top strip's Close others from a tab not in front", async () => {
    const ids = await ev(`[...(${TOPS}).querySelectorAll(".pane-tab")].map((t) => t.dataset.id)`);
    // The last tab is pinned: closing the one in front used to hand the front along to it.
    await pinTop([ids.at(-1)], true);
    const [from, shown] = [ids[0], ids[1]];
    await ev(`${S}.openItem(${JSON.stringify(shown)}, ${JSON.stringify(await panelLeaf())})`);
    await until(() => ev(`${PANEL}.querySelector(".pane-tab[data-active]")?.dataset.id === ${JSON.stringify(shown)}`), 10_000, "a tab in front");
    await scrollAllToStart();
    await mouse("mouseMoved", { x: 5, y: H - 5 });
    await sleep(300);
    await shot("light-one-top-close-others-before", await stripsClip());
    const opened = await menuRow(`${PANEL}.querySelector('.pane-tab[data-id="${from}"]')`, "Close others");
    await until(async () => (await ev(`(${TOPS}).querySelectorAll(".pane-tab").length`)) === 1, 15_000, "the other tabs closed").catch(() => {});
    await sleep(600);
    const seen = { opened, from, pinned: ids.at(-1), front: await ev(`${PANEL}.querySelector(".pane-tab[data-active]")?.dataset.id ?? null`), left: await topIds() };
    row("after the top strip's Close others the tab right-clicked is in front, not the pin", seen.front === from, seen);
    await mouse("mouseMoved", { x: 5, y: H - 5 });
    await shot("light-one-top-close-others-after", await stripsClip());
  });
}

/** #1241: where a tab takes a click. Real CDP mouse clicks, the pointer moved there first as a person's
 *  is, on each strip: a wide tab, a page with its speaker, a pinned tab with its name and a pinned tab
 *  cut to its glyph (and the Library, which is always its glyph). Each point is first read for what
 *  owns it; a point the close or the speaker owns is theirs by design and is not clicked as a switch. */
const HIT_N = 10;
const HIT_FILM = path.join(OUT, `${TAG}-hit-film`);
const hitRows = [];
const ownerAt = (p) => ev(`(() => { const e = document.elementFromPoint(${p.x}, ${p.y}); if (!e) return "none";
  if (e.closest(".pane-tab-sound")) return "mute"; if (e.closest(".pane-tab-close, .documents-tab-close, .pane-tab-confirm")) return "close";
  if (e.closest(".pane-tab-label, .documents-tab-label")) return "label"; if (e.closest(".pane-tab, .documents-tab")) return "tab (nothing)"; return String(e.className || e.tagName); })()`);
const press = async (p, count = 1) => {
  await mouse("mouseMoved", p);
  await sleep(80);
  for (let c = 1; c <= count; c++) {
    await mouse("mousePressed", p, { button: "left", buttons: 1, clickCount: c });
    await mouse("mouseReleased", p, { button: "left", buttons: 0, clickCount: c });
  }
};
const topTab = (id) => `${PANEL}.querySelector('.pane-tab[data-id="${id}"]')`;
/** A file's tab by its path: the label's title, or, while the app's tooltip holds the title empty under
 *  the pointer, the description it lends the label meanwhile. */
const docFile = (name) => `[...document.querySelectorAll(".documents-pane .documents-tab")].find((x) => { const l = x.querySelector(".documents-tab-label");
  return l && (l.title || l.getAttribute("aria-description")) === ${JSON.stringify(name)}; })`;
const docTab = (key) => key === "library" ? `document.querySelector(".documents-pane .documents-home-tab")` : docFile(key);
const topActive = () => ev(`${PANEL}.querySelector(".pane-tab[data-active]")?.dataset.id ?? null`);
const docActive = () => ev(`(() => { const t = document.querySelector(".documents-pane .documents-tab[data-active]"); if (!t) return null; if (t.classList.contains("documents-home-tab")) return "library"; const l = t.querySelector(".documents-tab-label"); return l.title || l.getAttribute("aria-description"); })()`);
/** The points of a tab: its left padding, its centre, its right padding, and the gap after its label
 *  where a control follows it (the speaker, or a file's close). */
const pointsOf = (tabExpr) => ev(`(() => { const t = ${tabExpr}; t.scrollIntoView({ inline: "center", block: "nearest" });
  const r = t.getBoundingClientRect(), l = t.querySelector(".pane-tab-label, .documents-tab-label").getBoundingClientRect(), y = r.top + r.height / 2;
  const next = t.querySelector(".pane-tab-sound") ?? (t.classList.contains("documents-tab") ? t.querySelector(".documents-tab-close") : null);
  return { width: Math.round(r.width), label: Math.round(l.width), left: { x: r.left + 3, y }, centre: { x: r.left + r.width / 2, y }, right: { x: r.right - 2, y },
    ...(next && getComputedStyle(next).display !== "none" ? { gap: { x: l.right + 1, y } } : {}) }; })()`);
async function marked(p, fn) {
  await ev(`(() => { const m = document.createElement("div"); m.id = "hit-mark"; Object.assign(m.style, { position: "fixed", left: "${p.x - 5}px", top: "${p.y - 5}px", width: "10px", height: "10px",
    borderRadius: "50%", background: "#ff3b30", border: "2px solid #fff", pointerEvents: "none", zIndex: 2147483647, boxSizing: "border-box" }); document.body.append(m); return true; })()`);
  try { return await fn(); } finally { await ev(`(document.getElementById("hit-mark")?.remove(), true)`); }
}
/** One strip's variant: N switches at each point, each from another tab in front. */
async function hitVariant(strip, variant, key, away) {
  const tabExpr = strip === "top" ? topTab(key) : docTab(key);
  const active = strip === "top" ? topActive : docActive;
  const pts = await pointsOf(tabExpr);
  for (const where of ["left", "gap", "centre", "right"]) {
    if (!pts[where]) continue;
    let switched = 0;
    const owners = {};
    for (let i = 0; i < HIT_N; i++) {
      await away();
      const p = (await pointsOf(tabExpr))[where];
      await mouse("mouseMoved", p);
      await sleep(80);
      // Read each time: a point a pixel from a control's reach is not clicked when the control owns it.
      const owner = await ownerAt(p);
      owners[owner] = (owners[owner] ?? 0) + 1;
      if (owner === "close" || owner === "mute") continue;
      await press(p);
      await sleep(250);
      if ((await active()) === key) switched++;
    }
    const own = (owners.close ?? 0) + (owners.mute ?? 0) === HIT_N;
    const r = { strip, variant, point: where, width: pts.width, owners, switched: own ? null : `${switched}/${HIT_N}` };
    hitRows.push(r);
    row(`${strip} ${variant}: a click on the ${where} ${own ? "belongs to a control" : "switches to the tab"}`, own ? where === "right" : switched === HIT_N, r);
  }
  fs.writeFileSync(path.join(OUT, `${TAG}-hit.json`), JSON.stringify(hitRows, null, 2));
}
async function hitAreas(pinning) {
  // The panel's tabs: Documents, then a page with a long title, a terminal, a machine, the sub-agents
  // and a page with an address, which is muted (its speaker, struck through, with no sound played).
  for (let i = 0; i < 5; i++) await addTop(TOP[i]);
  await showDocuments();
  for (let i = 0; i < 7; i++) await openFile(FILES[i][0]);
  const leaf = await panelLeaf();
  const docsId = await docsItem();
  const ids = await topIds();
  const [, longPage, terminal, , agents] = ids;
  const page = addressTab;
  const pageRef = await ev(`${S}.items.find((i) => i.id === ${JSON.stringify(page)}).refId`);
  await ev(`${S}.openItem(${JSON.stringify(page)}, ${JSON.stringify(leaf)})`);
  await sleep(1500);
  await ev(`window.realm.browser.setMuted(${JSON.stringify(pageRef)}, true)`);
  await until(() => ev(`!!${topTab(page)}?.querySelector(".pane-tab-sound")`), 10_000, "the muted page's speaker");
  const showTop = async (id) => { await ev(`${S}.openItem(${JSON.stringify(id)}, ${JSON.stringify(leaf)})`); await until(async () => (await topActive()) === id, 10_000, "tab in front"); };
  const awayTop = () => showTop(docsId);
  const chooseDoc = async (key) => { await ev(`${docTab(key)}.querySelector(".documents-tab-label").click()`); await until(async () => (await docActive()) === key, 10_000, `${key} in front`); };
  const wide = async () => { await ev(`${S}.resizePanel(0.5, { commit: true })`); await sleep(500); };
  const narrow = async () => { await ev(`${S}.resizePanel(0, { commit: true })`); await sleep(500); };
  await step("look light-one", () => setLook("light", "one"));
  await wide();

  // The film: One light, then Rosé Pine; the left padding, the gap and the centre on each strip, a
  // still with the point marked before the click and after it.
  fs.mkdirSync(HIT_FILM, { recursive: true });
  let frame = 0, clip = null;
  const film = async (hold) => {
    clip ??= await stripsClip();
    await ground(); await stub();
    const { data } = await send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
    await unground();
    for (let i = 0; i < hold; i++) fs.writeFileSync(path.join(HIT_FILM, `f${String(frame++).padStart(4, "0")}.png`), Buffer.from(data, "base64"));
  };
  for (const [mode, theme] of [["light", "one"], ["dark", "rosepine"]]) {
    await step(`${mode}-${theme}: the film of clicks`, async () => {
      await setLook(mode, theme);
      for (const where of ["left", "gap", "centre"]) {
        await awayTop();
        const p = (await pointsOf(topTab(page)))[where];
        await mouse("mouseMoved", p); await sleep(120);
        await marked(p, () => film(3));
        await press(p); await sleep(300);
        await marked(p, () => film(4));
      }
      await showDocuments();
      for (const where of ["left", "gap", "centre"]) {
        await chooseDoc("library");
        const p = (await pointsOf(docTab(FILES[1][0])))[where];
        await mouse("mouseMoved", p); await sleep(120);
        await marked(p, () => film(3));
        await press(p); await sleep(300);
        await marked(p, () => film(4));
      }
    });
  }
  await step("look light-one", () => setLook("light", "one"));
  await showTop(docsId);

  // The panel's own strip.
  await step("top: a wide tab", () => hitVariant("top", "wide tab (page, long title)", longPage, awayTop));
  await step("top: a page with its speaker", () => hitVariant("top", "page with speaker (muted)", page, awayTop));
  if (pinning) {
    await step("top: pin the terminal", () => pinTop([terminal], true));
    await step("top: a pinned tab with its name", () => hitVariant("top", "pinned, with name", terminal, awayTop));
    await narrow();
    const glyph = await ev(`${topTab(terminal)}.getBoundingClientRect().width`);
    await step("top: a pinned tab cut to its glyph", () => hitVariant("top", `pinned, glyph only (${Math.round(glyph)}px, narrow panel)`, terminal, awayTop));
    await wide();
    await step("top: unpin", () => pinTop([terminal], false));
  }
  await step("top: the speaker takes its own click", async () => {
    let ok = 0;
    for (let i = 0; i < HIT_N; i++) {
      await awayTop();
      await ev(`window.realm.browser.setMuted(${JSON.stringify(pageRef)}, true)`);
      await until(() => ev(`!!${topTab(page)}?.querySelector(".pane-tab-sound")`), 10_000, "speaker");
      const at = await ev(`(() => { ${topTab(page)}.scrollIntoView({ inline: "center", block: "nearest" }); const r = ${topTab(page)}.querySelector(".pane-tab-sound").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await mouse("mouseMoved", at); await sleep(80);
      const owner = await ownerAt(at);
      await press(at);
      // Unmuted with no sound playing, the speaker goes; the tab stays behind.
      await sleep(400);
      const gone = await ev(`!${topTab(page)}?.querySelector(".pane-tab-sound")`);
      const front = await topActive();
      if (gone && front === docsId) ok++;
      else console.log("SPEAKER", JSON.stringify({ i, owner, gone, front: front === docsId ? "Documents" : front, label: await ev(`${topTab(page)}?.querySelector(".pane-tab-sound")?.getAttribute("aria-label") ?? null`) }));
    }
    hitRows.push({ strip: "top", variant: "page with speaker", point: "the speaker", switched: null, owner: "mute", own: `${ok}/${HIT_N} unmuted, tab not brought forward` });
    row("top: a click on the speaker unmutes and leaves the tab behind", ok === HIT_N, { ok });
    await ev(`window.realm.browser.setMuted(${JSON.stringify(pageRef)}, true)`);
  });
  await step("top: the close takes its own click", async () => {
    let ok = 0;
    for (let i = 0; i < HIT_N; i++) {
      const before = await topIds();
      await ev(`${S}.newTab()`);
      await until(async () => (await topIds()).length > before.length, 10_000, "a new tab");
      const id = (await topIds()).find((x) => !before.includes(x));
      await awayTop();
      const t = await pointsOf(topTab(id));
      await mouse("mouseMoved", t.centre); await sleep(120);
      await press(await ev(`(() => { const r = ${topTab(id)}.querySelector(".pane-tab-close").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`));
      await sleep(500);
      if (!(await topIds()).includes(id) && (await topActive()) === docsId) ok++;
    }
    hitRows.push({ strip: "top", variant: "blank page", point: "the close", switched: null, owner: "close", own: `${ok}/${HIT_N} closed, front tab kept` });
    row("top: a click on a tab's close closes it and brings nothing forward", ok === HIT_N, { ok });
  });
  await step("top: a double-click renames the tab in front", async () => {
    await showTop(longPage);
    const counts = {};
    // Not the right padding: on the tab in front that is the close's reach, and a double-click there closes it.
    for (const where of ["label", "left"]) {
      let ok = 0;
      for (let i = 0; i < HIT_N; i++) {
        const pts = await pointsOf(topTab(longPage));
        const p = where === "label" ? await ev(`(() => { const r = ${topTab(longPage)}.querySelector(".pane-tab-title").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`)
          : pts.left;
        await press(p, 2);
        await sleep(300);
        if (await ev(`!!document.querySelector(".panel[data-tabbed] .panel-rename input")`)) ok++;
        await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
        await sleep(150);
        await ev(`(document.querySelector(".panel[data-tabbed] .panel-rename input")?.blur(), true)`);
        await until(() => ev(`!document.querySelector(".panel[data-tabbed] .panel-rename input") && !!${topTab(longPage)}`), 5_000, "rename put away");
        await sleep(150);
      }
      counts[where] = `${ok}/${HIT_N}`;
    }
    hitRows.push({ strip: "top", variant: "tab in front", point: "double-click", renamed: counts });
    row("top: a double-click on the label or the left padding renames", counts.label === `${HIT_N}/${HIT_N}` && counts.left === `${HIT_N}/${HIT_N}`, counts);
  });
  const titleOf = (id) => ev(`(() => { ${topTab(id)}.scrollIntoView({ inline: "center", block: "nearest" }); const r = ${topTab(id)}.querySelector(".pane-tab-title").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await step("top: the caret stays in the prompter after a click on the padding", async () => {
    const counts = {};
    for (const where of ["label", "left"]) {
      let ok = 0;
      for (let i = 0; i < HIT_N; i++) {
        await awayTop();
        await ev(`(() => { const t = [...document.querySelectorAll("textarea, [contenteditable=true]")].find((x) => !x.closest(".panel[data-tabbed]") && x.offsetParent); t.focus(); return true; })()`);
        await press(where === "label" ? await titleOf(agents) : (await pointsOf(topTab(agents))).left);
        await sleep(300);
        const kept = await ev(`(() => { const a = document.activeElement; return !!a && a.matches("textarea, [contenteditable=true]") && !a.closest(".panel[data-tabbed]"); })()`);
        const front = await topActive();
        if (kept && front === agents) ok++;
      }
      counts[where] = `${ok}/${HIT_N}`;
    }
    hitRows.push({ strip: "top", variant: "wide tab", point: "caret", own: counts });
    row("top: a click on the label or the padding switches and hands the caret back", counts.label === `${HIT_N}/${HIT_N}` && counts.left === `${HIT_N}/${HIT_N}`, counts);
  });
  await step("top: a drag that starts on the padding moves the tab", async () => {
    // The label is the control. A drop sent over CDP does not always land, from either point, so the
    // check is that the drag starts; how many landed is recorded beside it.
    const drags = 5;
    const counts = {};
    await send("Input.setInterceptDrags", { enabled: true });
    try {
      for (const where of ["label", "left"]) {
        let started = 0, moved = 0;
        for (let i = 0; i < drags; i++) {
          await awayTop();
          const order = await topIds();
          const from = where === "label" ? await titleOf(longPage) : (await pointsOf(topTab(longPage))).left;
          // The tab beside it, read where it stands now: pointsOf would scroll the strip and move `from`.
          const next = order[order.indexOf(longPage) + 1];
          const to = await ev(`(() => { const r = ${topTab(next)}.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
          const intercepted = new Promise((res) => app.page.on("Input.dragIntercepted", res));
          await mouse("mouseMoved", from);
          await send("Input.cancelDragging");
          await sleep(150);
          await mouse("mousePressed", from, { button: "left", buttons: 1, clickCount: 1 });
          await sleep(150);
          for (let s = 1; s <= 10; s++) { await mouse("mouseMoved", { x: from.x + s * 5, y: from.y }, { button: "left", buttons: 1 }); await sleep(50); }
          const drag = await Promise.race([intercepted, sleep(2500).then(() => null)]);
          if (drag) {
            started++;
            await send("Input.dispatchDragEvent", { type: "dragEnter", x: to.x + 10, y: to.y, data: drag.data });
            await send("Input.dispatchDragEvent", { type: "dragOver", x: to.x + 10, y: to.y, data: drag.data });
            await send("Input.dispatchDragEvent", { type: "drop", x: to.x + 10, y: to.y, data: drag.data });
          }
          await mouse("mouseReleased", drag ? to : from, { button: "left", buttons: 0, clickCount: 1 });
          await sleep(500);
          const now = await topIds();
          if (drag && now.indexOf(longPage) !== order.indexOf(longPage)) moved++;
          // Back where it was, for the next try.
          if (now.indexOf(longPage) !== order.indexOf(longPage)) await ev(`${S}.moveTab(${JSON.stringify(leaf)}, ${JSON.stringify(longPage)}, ${order.indexOf(longPage)})`);
          await sleep(300);
        }
        counts[where] = { started: `${started}/${drags}`, moved: `${moved}/${drags}` };
      }
    } finally { await send("Input.setInterceptDrags", { enabled: false }); }
    hitRows.push({ strip: "top", variant: "wide tab", point: "drag", own: counts });
    row("top: a drag from the left padding picks the tab up as one from the label does",
      counts.left.started === `${drags}/${drags}` && counts.label.started === `${drags}/${drags}`, counts);
  });

  // The Documents row.
  await showDocuments();
  await wide();
  const awayFromFile = () => chooseDoc("library");
  await step("docs: a wide file", () => hitVariant("docs", "wide file (long name)", FILES[1][0], awayFromFile));
  await step("docs: the Library", () => hitVariant("docs", "Library (glyph only)", "library", () => chooseDoc(FILES[2][0])));
  if (pinning) {
    await step("docs: pin a file", () => pinFile(FILES[0][0], true));
    await step("docs: a pinned file with its name", () => hitVariant("docs", "pinned, with name", FILES[0][0], awayFromFile));
    await narrow();
    const glyph = await ev(`${docTab(FILES[0][0])}.getBoundingClientRect().width`);
    await step("docs: a pinned file cut to its glyph", () => hitVariant("docs", `pinned, glyph only (${Math.round(glyph)}px, narrow panel)`, FILES[0][0], awayFromFile));
    await wide();
  }
  await step("docs: the close takes its own click", async () => {
    let ok = 0;
    const name = FILES[6][0];
    for (let i = 0; i < HIT_N; i++) {
      if (!(await ev(`!!${docFile(name)}`))) await openFile(name);
      await awayFromFile();
      const t = await pointsOf(docFile(name));
      await mouse("mouseMoved", t.centre); await sleep(120);
      await press(await ev(`(() => { const r = ${docFile(name)}.querySelector(".documents-tab-close").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`));
      await sleep(400);
      if (!(await ev(`!!${docFile(name)}`)) && (await docActive()) === "library") ok++;
    }
    hitRows.push({ strip: "docs", variant: "file", point: "the close", switched: null, owner: "close", own: `${ok}/${HIT_N} closed, Library kept in front` });
    row("docs: a click on a file's close closes it and brings nothing forward", ok === HIT_N, { ok });
  });
  fs.writeFileSync(path.join(OUT, `${TAG}-hit.json`), JSON.stringify(hitRows, null, 2));
  console.log(`HITFILM ${frame} frames in ${HIT_FILM}`);
}

try {
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await deadline(app.main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`), STEP_MS, "setSize");
  await setupLiveSpace(app.page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  const atlas = (await api.call("spaces.list", {}))[0];
  const { session } = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title: "Launch kit" });
  sessionId = session.id;
  const got = await api.call("sessions.get", { id: session.id });
  cwd = got.cwd; envId = got.environmentId;
  for (const [name, text] of FILES) fs.writeFileSync(path.join(cwd, name), text);
  await api.call("sessions.send", { id: session.id, text: "Get the launch kit ready.", attachments: [], mentions: [] });
  await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle", 30_000, "the reply");

  await send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "app after reload");
  await emulate();
  await ev(`window.realm?.motion?.set?.("off")`).catch(() => {});
  await ev(`(() => { ${STORE}.setState({ pageOverlay: null }); return true; })()`);
  await until(() => ev(`(() => { const r = [...document.querySelectorAll(".item-list .item-row")].find((x) => x.textContent.includes("Launch kit")); r?.click(); return !!r; })()`), 10_000, "session row");
  await sleep(800);
  sessionItem = await ev(`${S}.items.find((i) => i.kind === "session" && i.refId === ${JSON.stringify(sessionId)})?.id`);
  await ev(`${S}.openDocuments(${JSON.stringify(envId)}, null, { sessionId: ${JSON.stringify(sessionId)} })`);
  await until(async () => (await topCount()) >= 1, 10_000, "the Documents tab");
  const pinning = await canPin();
  if (HIT_ONLY) await hitAreas(pinning);
  else {

  let top = 1, files = 0;
  for (const n of REVIEW_ONLY ? [] : COUNTS) {
    await step(`open ${n} tabs on each strip`, async () => {
      while (top < n) await addTop(TOP[top++ - 1]);
      await showDocuments();
      while (files < n) await openFile(FILES[files++][0]);
      await showDocuments();
    });
    for (const [mode, theme] of PASSES) {
      await step(`look ${mode}-${theme}`, () => setLook(mode, theme));
      for (const width of ["wide", "narrow"]) {
        await step(`panel ${width}`, async () => { await ev(`${S}.resizePanel(${width === "wide" ? 0.5 : 0}, { commit: true })`); await sleep(500); });
        for (const pin of pinning ? ["unpinned", "pinned"] : ["unpinned"]) {
          const L = `${mode}-${theme}-${n}tabs-${width}-${pin}`;
          await step(L, async () => {
            if (pin === "pinned") {
              const ids = await topIds();
              await pinTop([ids[0], ids[1]], true);
              await pinFile(FILES[0][0], true);
              await pinFile(FILES[1][0], true);
              await sleep(300);
            }
            try {
              await ev(`(() => { const s = ${TOPS}; if (s) s.scrollLeft = 0; const d = ${DOCS}; if (d) d.scrollLeft = 0; return true; })()`);
              await mouse("mouseMoved", { x: 5, y: H - 5 });
              await sleep(300);
              await shot(L, await stripsClip());
              const sq = await squeezed();
              row(`${L}: no tab's title is cut while the tab is under the cap`, sq.top.length === 0 && sq.docs.length === 0, { ...sq, widths: await widths() });
              const lib = await ev(`(() => { const t = document.querySelector(".documents-home-tab"); return { text: t?.textContent ?? null, divider: !!document.querySelector(".documents-tabs-divider") }; })()`);
              row(`${L}: the Library is the book alone, with a hairline after it`, lib.text === "" && lib.divider, lib);
              if (pin === "pinned") {
                const where = await ev(`({ top: [...${PANEL}.querySelectorAll(".pane-tabs-pinned .pane-tab")].length, topInScroller: [...(${TOPS}?.querySelectorAll(".pane-tab[data-pinned]") ?? [])].length,
                  docs: document.querySelectorAll(".documents-tabs-anchored .documents-tab[data-pinned]").length, docsInScroller: (${DOCS})?.querySelectorAll("[data-pinned]").length ?? 0 })`);
                row(`${L}: pinned tabs stand before the divider, outside each scroller`, where.top === 2 && where.topInScroller === 0 && where.docs === 2 && where.docsInScroller === 0, where);
                const glyphs = await ev(`[...document.querySelectorAll(".pane-tab[data-pinned], .documents-tab[data-pinned]")].map((t) => ({ glyph: Math.round(t.querySelector("svg, img")?.getBoundingClientRect().width ?? 0), over: t.scrollWidth > t.clientWidth + 1 }))`);
                row(`${L}: every pinned tab shows its glyph, and nothing spills out of it`, glyphs.length === 4 && glyphs.every((g) => g.glyph > 0 && !g.over), glyphs);
              }
            } finally {
              if (pin === "pinned") {
                const ids = await ev(`[...${PANEL}.querySelectorAll(".pane-tab[data-pinned]")].map((t) => t.dataset.id)`);
                await pinTop(ids, false);
                for (const f of [FILES[0][0], FILES[1][0]]) if (await filePinned(f)) await pinFile(f, false);
              }
            }
          });
        }
      }
    }
  }
  await step("panel wide", () => ev(`${S}.resizePanel(0.5, { commit: true })`));
  await step("open 12 tabs on each strip", async () => {
    while (top < 12) await addTop(TOP[top++ - 1]);
    await showDocuments();
    while (files < 12) await openFile(FILES[files++][0]);
    await showDocuments();
  });
  if (!BULK_ONLY) await manyPins();

  if (!REVIEW_ONLY) {
  // Each strip's right-click menu, per kind, in each look.
  const KINDS = [["documents", "Documents"], ["browser", "a blank page"], ["address", "a page with an address"], ["terminal", "a terminal"], ["machine", "a machine"], ["agents", "the sub-agents"]];
  const escape = () => send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  for (const [mode, theme] of PASSES) {
    await step(`look ${mode}-${theme}`, () => setLook(mode, theme));
    for (const [kind, label] of KINDS) {
      await step(`${mode}-${theme}: the top strip's menu on ${label}`, async () => {
        try {
          const at = await ev(`(() => { const st = ${S}, page = ${JSON.stringify(addressTab)}; const t = [...${PANEL}.querySelectorAll(".pane-tab")].find((x) => {
              const i = st.items.find((y) => y.id === x.dataset.id);
              return ${JSON.stringify(kind)} === "address" ? x.dataset.id === page : i?.kind === ${JSON.stringify(kind)} && x.dataset.id !== page; });
            if (!t) return null; t.scrollIntoView({ inline: "nearest" }); const r = t.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
          if (!at) throw new Error(`no ${kind} tab`);
          await sleep(200);
          await mouse("mousePressed", at, { button: "right", clickCount: 1 });
          await mouse("mouseReleased", at, { button: "right", clickCount: 1 });
          await until(() => ev(`!!document.querySelector("[role=menu]")`), 5_000, `menu on ${kind}`);
          await sleep(250);
          const menu = await ev(`(() => { const m = document.querySelector("[role=menu]"); const r = m.getBoundingClientRect(); return { rows: [...m.querySelectorAll("[role=menuitem]")].map((x) => x.textContent), r: { x: r.left, y: r.top, w: r.width, h: r.height } }; })()`);
          const want = [...(TAG === "before" ? [] : ["Pin", "Close to the right"]), "Close", ...(kind === "address" ? ["Duplicate"] : [])];
          row(`${mode}-${theme}: the top strip's menu on ${label}`, want.every((x) => menu.rows.includes(x)) && (kind === "address" || !menu.rows.includes("Duplicate")), menu.rows);
          const p = await ev(`${PANEL}.getBoundingClientRect().toJSON()`);
          await shot(`${mode}-${theme}-menu-top-${kind}`, { x: p.left, y: p.top, width: p.width, height: Math.min(H - p.top, menu.r.y + menu.r.h - p.top + 16) });
        } finally { await escape(); await sleep(200); }
      });
    }
    await step("show Documents", showDocuments);
    for (const name of [FILES[1][0], FILES[4][0]]) {
      await step(`${mode}-${theme}: the Documents row's menu on ${name}`, async () => {
        try {
          const at = await ev(`(() => { const t = [...document.querySelectorAll(".documents-pane .documents-tab")].find((x) => x.querySelector("[title]")?.title === ${JSON.stringify(name)});
            if (!t) return null; t.scrollIntoView({ inline: "nearest" }); const r = t.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
          if (!at) throw new Error(`no tab for ${name}`);
          await sleep(200);
          await mouse("mousePressed", at, { button: "right", clickCount: 1 });
          await mouse("mouseReleased", at, { button: "right", clickCount: 1 });
          const opened = await until(() => ev(`!!document.querySelector("[role=menu]")`), 3_000, "file menu").then(() => true, () => false);
          const rowsShown = opened ? await ev(`[...document.querySelector("[role=menu]").querySelectorAll("[role=menuitem]")].map((x) => x.textContent)`) : [];
          row(`${mode}-${theme}: the Documents row's menu on ${name}`, ["Pin", "Close others", "Close to the right", "Close", "Copy path"].every((x) => rowsShown.includes(x)) && rowsShown.some((x) => x.startsWith("Show in")) && !rowsShown.includes("Duplicate"), rowsShown);
          const m = opened ? await ev(`document.querySelector("[role=menu]").getBoundingClientRect().toJSON()`) : null;
          const p = await ev(`${PANEL}.getBoundingClientRect().toJSON()`);
          await shot(`${mode}-${theme}-menu-docs-${name.endsWith(".ts") ? "code" : "markdown"}`, { x: p.left, y: p.top, width: p.width, height: m ? Math.min(H - p.top, m.bottom - p.top + 16) : 200 });
        } finally { await escape(); await sleep(200); }
      });
    }
  }

  // The film, a still per step (a screencast of a hidden window stalls): Rosé Pine at the panel's
  // narrowest, two pinned on each strip, the wheel on each strip, then a far tab chosen on each so it
  // scrolls into view, the pins holding still throughout.
  await step("the film", async () => {
    await setLook("dark", "rosepine");
    await ev(`${S}.resizePanel(0, { commit: true })`);
    await sleep(500);
    if (pinning) {
      const ids = await topIds();
      await pinTop([ids[0], ids[1]], true);
      await pinFile(FILES[0][0], true);
      await pinFile(FILES[1][0], true);
    }
    await ev(`(() => { const s = ${TOPS}; if (s) s.scrollLeft = 0; const d = ${DOCS}; if (d) d.scrollLeft = 0; return true; })()`);
    await mouse("mouseMoved", { x: 5, y: H - 5 });
    fs.mkdirSync(FILM, { recursive: true });
    const clip = await stripsClip();
    let frame = 0;
    const still = async (hold = 1) => {
      await ground(); await stub();
      const { data } = await send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
      await unground();
      for (let i = 0; i < hold; i++) fs.writeFileSync(path.join(FILM, `f${String(frame++).padStart(4, "0")}.png`), Buffer.from(data, "base64"));
    };
    await still(4);
    const pinnedAt = () => ev(`({ top: [...${PANEL}.querySelectorAll(".pane-tab[data-pinned]")].map((t) => Math.round(t.getBoundingClientRect().left)),
      docs: [...document.querySelectorAll(".documents-tab[data-pinned]")].map((t) => Math.round(t.getBoundingClientRect().left)) })`);
    const pinsBefore = await pinnedAt();
    const centreOf = (sel) => ev(`(() => { const r = (${sel}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const topAt = await centreOf(TOPS);
    for (let i = 0; i < 8; i++) { await mouse("mouseWheel", topAt, { deltaX: 0, deltaY: 120 }); await sleep(150); await still(); }
    const topScrolled = await ev(`${TOPS}.scrollLeft`);
    await still(2);
    const docAt = await centreOf(DOCS);
    for (let i = 0; i < 8; i++) { await mouse("mouseWheel", docAt, { deltaX: 0, deltaY: 120 }); await sleep(150); await still(); }
    const docScrolled = await ev(`(${DOCS}).scrollLeft`);
    await still(2);
    // Back to the start, then the far tab chosen on each strip.
    await ev(`(() => { const s = ${TOPS}; s.scrollLeft = 0; const d = ${DOCS}; d.scrollLeft = 0; return true; })()`);
    await sleep(300);
    await still(4);
    const lastTop = await ev(`[...${TOPS}.querySelectorAll(".pane-tab")].at(-1).dataset.id`);
    await ev(`${S}.openItem(${JSON.stringify(lastTop)}, ${JSON.stringify(await panelLeaf())})`);
    await sleep(700);
    await still(4);
    const lastInView = await ev(`(${IN_VIEW})(${TOPS}, ".pane-tab[data-active]")`);
    await showDocuments();
    // The last file opened is the one in front already; choose a near one first, so choosing the far
    // one is a change, as it is for a person.
    const spaceId = (await api.call("spaces.list", {}))[0].id;
    const chosen = (name) => until(() => ev(`[...(${DOCS}).querySelectorAll(".documents-tab[data-active]")].some((t) => t.querySelector("[title]")?.title === ${JSON.stringify(name)})`), 10_000, `${name} chosen`);
    await api.call("documents.openPath", { spaceId, environmentId: envId, path: FILES[2][0] });
    await chosen(FILES[2][0]);
    await ev(`(() => { const d = ${DOCS}; d.scrollLeft = 0; return true; })()`);
    await sleep(300);
    await still(4);
    await api.call("documents.openPath", { spaceId, environmentId: envId, path: FILES.at(-1)[0] });
    await chosen(FILES.at(-1)[0]);
    await sleep(600);
    await still(6);
    const lastDocInView = await ev(`(${IN_VIEW})(${DOCS}, ".documents-tab[data-active]")`);
    const pinsAfter = await pinnedAt();
    row("the wheel scrolls the top strip sideways", topScrolled > 0, { topScrolled });
    row("the wheel scrolls the Documents row sideways", docScrolled > 0, { docScrolled });
    row("a far tab chosen on the top strip is clear of its edge fades", lastInView.ok, lastInView);
    row("a far file chosen on the Documents row is clear of its edge fades", lastDocInView.ok, lastDocInView);
    if (pinning) row("the pinned tabs hold still while the rest scroll", JSON.stringify(pinsBefore) === JSON.stringify(pinsAfter) && pinsBefore.top.length === 2 && pinsBefore.docs.length === 2, { pinsBefore, pinsAfter });
    fs.writeFileSync(path.join(FILM, "clip.json"), JSON.stringify({ clip, frames: frame }));
    console.log(`FILM ${frame} frames in ${FILM}`);
  });

  }

  if (pinning && !REVIEW_ONLY) {
    // Relaunch on the same home: the pins come back with the strips.
    const home = app.home, was = daemonState(home)?.pid;
    await app.stop();
    await stopDaemons(home);
    await step("after a relaunch of the same home, both strips' pins are still there", async () => {
      app = await launchLiveApp({ name: "tabs2", inspect: true, timeoutMs: 60_000, args: ARGS,
        env: { HOME: fakeHome, REALM_HOME: home, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" } });
      console.log("PORTS2", JSON.stringify(app.ports));
      await deadline(app.main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`), STEP_MS, "setSize");
      await until(() => ev(`!!document.querySelector('.app')`), 30_000, "app after relaunch");
      await emulate();
      await ev(`window.realm?.motion?.set?.("off")`).catch(() => {});
      await ev(`(() => { ${STORE}.setState({ pageOverlay: null }); return true; })()`);
      // A relaunch greets with What's new; it is put away as a person would.
      await until(() => ev(`(() => { const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Continue"); b?.click(); return !!b; })()`), 8_000, "What's new").catch(() => {});
      await until(() => ev(`![...document.querySelectorAll("button")].some((x) => x.textContent.trim() === "Continue")`), 5_000, "What's new put away");
      // The new server writes its own state; the old one's token is no use to it.
      await until(async () => { const st = daemonState(home); return st && st.pid !== was ? st : null; }, 20_000, "the relaunched server's state");
      api?.close?.();
      api = rpc(app.ports.server, await daemonToken(home));
      await api.ready;
      await until(() => ev(`!!${PANEL}`), 20_000, "the panel after relaunch");
      await showDocuments();
      await until(() => ev(`document.querySelectorAll(".documents-tab[data-pinned]").length === 2`), 20_000, "pinned files after relaunch").catch(() => {});
      await setLook("dark", "rosepine");
      const kept = await ev(`({ top: [...${PANEL}.querySelectorAll(".pane-tabs-pinned .pane-tab")].map((t) => t.textContent.trim()),
        docs: [...document.querySelectorAll(".documents-tabs-anchored .documents-tab[data-pinned]")].map((t) => t.textContent.trim()) })`);
      row("after a relaunch of the same home, both strips' pins are still there", kept.top.length === 2 && kept.docs.length === 2, kept);
      await mouse("mouseMoved", { x: 5, y: H - 5 });
      await sleep(1_000);
      await shot("dark-rosepine-relaunch-pins", await stripsClip());
      await shot("dark-rosepine-relaunch-window");
    });
  }
  await bulkCloses();
  }
} finally {
  api?.close?.();
  await app.stop();
  // The relaunch ran its server on the first home, which its own stop does not look in.
  await stopDaemons(path.join(firstScratch, "home"));
  fs.rmSync(firstScratch, { recursive: true, force: true });
  fs.rmSync(fakeHome, { recursive: true, force: true });
  // Whatever socket is still open does not keep the run, or the suite lock, waiting.
  setTimeout(() => process.exit(), 3_000).unref();
}
