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
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-tabs-live");
const TAG = process.env.LIVE_TAG ?? "after";
const STRICT = TAG !== "before";
const FILM = path.join(OUT, `${TAG}-film`);
fs.mkdirSync(OUT, { recursive: true });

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
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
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
  { tool: "terminal" }, { tool: "machine" }, { tool: "agents" }, { page: "Docs" },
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
// The chosen tab reads from its start: its left edge is inside the strip, and so is its right unless the
// tab is wider than the strip itself.
const IN_VIEW = `(strip, sel) => { const s = strip.getBoundingClientRect(), t = strip.querySelector(sel)?.getBoundingClientRect(); return { ok: !!t && t.left >= s.left - 1 && (t.right <= s.right + 1 || t.width > s.width), strip: [s.left, s.right], tab: t && [t.left, t.right] }; }`;

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-tabs-home-"));
const ARGS = ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"];

let app = await launchLiveApp({ name: "tabs", inspect: true, keep: true, timeoutMs: 60_000, args: ARGS,
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" } });
console.log("PORTS", JSON.stringify(app.ports));
const ev = (expr) => app.page.eval(expr);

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
  const { data } = await app.page.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  await unground();
  console.log(`SHOT ${file}`);
}

async function emulate() {
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await app.page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
    new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
}

/** The panel's bar and the Documents row under it: both strips in one picture. */
const stripsClip = () => ev(`(() => { const p = ${PANEL}; const row = ${DOCROW}; if (!p) return null; const r = p.getBoundingClientRect();
  const bottom = row ? row.getBoundingClientRect().bottom : r.top + 48; return { x: Math.max(0, r.left - 12), y: Math.max(0, r.top - 4), width: Math.min(${W}, r.right + 12) - Math.max(0, r.left - 12), height: bottom - r.top + 16 }; })()`);
const mouse = (type, p, extra = {}) => app.page.send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, ...extra });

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

let api, sessionId, sessionItem, cwd, envId;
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
    await ev(`${S}.newTab()`);
    await until(async () => (await topCount()) > before, 10_000, `tab ${spec.page}`);
    const id = await ev(`(() => { const ids = [...${PANEL}.querySelectorAll(".pane-tab")].map((t) => t.dataset.id); return ids.find((x) => ${S}.items.find((i) => i.id === x)?.title === "New tab") ?? ids.at(-1); })()`);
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
const topIds = () => ev(`[...${PANEL}.querySelectorAll(".pane-tab")].map((t) => t.dataset.id)`);

try {
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await app.main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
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

  await app.page.send("Page.reload", {});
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

  let top = 1, files = 0;
  for (const n of COUNTS) {
    while (top < n) await addTop(TOP[top++ - 1]);
    await showDocuments();
    while (files < n) await openFile(FILES[files++][0]);
    await showDocuments();
    for (const [mode, theme] of PASSES) {
      await setLook(mode, theme);
      for (const width of ["wide", "narrow"]) {
        await ev(`${S}.resizePanel(${width === "wide" ? 0.5 : 0}, { commit: true })`);
        await sleep(500);
        for (const pin of pinning ? ["unpinned", "pinned"] : ["unpinned"]) {
          if (pin === "pinned") {
            const ids = await topIds();
            await pinTop([ids[0], ids[1]], true);
            await pinFile(FILES[0][0], true);
            await pinFile(FILES[1][0], true);
            await sleep(300);
          }
          const L = `${mode}-${theme}-${n}tabs-${width}-${pin}`;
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
            const ids = await topIds();
            await pinTop([ids[0], ids[1]], false);
            await pinFile(FILES[0][0], false);
            await pinFile(FILES[1][0], false);
          }
        }
      }
    }
  }
  await ev(`${S}.resizePanel(0.5, { commit: true })`);

  // Each strip's right-click menu, per kind, in each look.
  const KINDS = [["documents", "Documents"], ["browser", "a page"], ["terminal", "a terminal"], ["machine", "a machine"], ["agents", "the sub-agents"]];
  for (const [mode, theme] of PASSES) {
    await setLook(mode, theme);
    for (const [kind, label] of KINDS) {
      const at = await ev(`(() => { const t = [...${PANEL}.querySelectorAll(".pane-tab")].find((x) => ${S}.items.find((i) => i.id === x.dataset.id)?.kind === ${JSON.stringify(kind)});
        if (!t) return null; t.scrollIntoView({ inline: "nearest" }); const r = t.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
      if (!at) { row(`${mode}-${theme}: a ${kind} tab to open the menu on`, false, null); continue; }
      await mouse("mousePressed", at, { button: "right", clickCount: 1 });
      await mouse("mouseReleased", at, { button: "right", clickCount: 1 });
      await until(() => ev(`!!document.querySelector("[role=menu]")`), 5_000, `menu on ${kind}`);
      await sleep(250);
      const menu = await ev(`(() => { const m = document.querySelector("[role=menu]"); const r = m.getBoundingClientRect(); return { rows: [...m.querySelectorAll("[role=menuitem]")].map((x) => x.textContent), r: { x: r.left, y: r.top, w: r.width, h: r.height } }; })()`);
      row(`${mode}-${theme}: the top strip's menu on ${label}`, menu.rows.includes(TAG === "before" ? "Close" : "Pin") && menu.rows.includes("Close"), menu.rows);
      const p = await ev(`${PANEL}.getBoundingClientRect().toJSON()`);
      await shot(`${mode}-${theme}-menu-top-${kind}`, { x: p.left, y: p.top, width: p.width, height: Math.min(H - p.top, menu.r.y + menu.r.h - p.top + 16) });
      await app.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await sleep(200);
    }
    await showDocuments();
    for (const name of [FILES[1][0], FILES[4][0]]) {
      const at = await ev(`(() => { const t = [...document.querySelectorAll(".documents-pane .documents-tab")].find((x) => x.querySelector("[title]")?.title === ${JSON.stringify(name)});
        if (!t) return null; t.scrollIntoView({ inline: "nearest" }); const r = t.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
      await mouse("mousePressed", at, { button: "right", clickCount: 1 });
      await mouse("mouseReleased", at, { button: "right", clickCount: 1 });
      const opened = await until(() => ev(`!!document.querySelector("[role=menu]")`), 3_000, "file menu").then(() => true, () => false);
      const rowsShown = opened ? await ev(`[...document.querySelector("[role=menu]").querySelectorAll("[role=menuitem]")].map((x) => x.textContent)`) : [];
      row(`${mode}-${theme}: the Documents row's menu on ${name}`, ["Pin", "Close", "Close others", "Copy path"].every((x) => rowsShown.includes(x)) && rowsShown.some((x) => x.startsWith("Show in")), rowsShown);
      const m = opened ? await ev(`document.querySelector("[role=menu]").getBoundingClientRect().toJSON()`) : null;
      const p = await ev(`${PANEL}.getBoundingClientRect().toJSON()`);
      await shot(`${mode}-${theme}-menu-docs-${name.endsWith(".ts") ? "code" : "markdown"}`, { x: p.left, y: p.top, width: p.width, height: m ? Math.min(H - p.top, m.bottom - p.top + 16) : 200 });
      await app.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await sleep(200);
    }
  }

  // The film: in Rosé Pine at the panel's narrowest, two pinned on each strip, the wheel on each strip,
  // then a far tab chosen so it scrolls into view, the pins holding still throughout.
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
  fs.mkdirSync(FILM, { recursive: true });
  const clip = await stripsClip();
  const frames = [];
  const onFrame = (f) => { frames.push(f); app.page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); };
  app.page.on("Page.screencastFrame", onFrame);
  await app.page.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
  await sleep(600);
  const pinnedAt = () => ev(`({ top: [...${PANEL}.querySelectorAll(".pane-tab[data-pinned]")].map((t) => Math.round(t.getBoundingClientRect().left)),
    docs: [...document.querySelectorAll(".documents-tab[data-pinned]")].map((t) => Math.round(t.getBoundingClientRect().left)) })`);
  const pinsBefore = await pinnedAt();
  const centreOf = (sel) => ev(`(() => { const r = (${sel}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const topAt = await centreOf(TOPS);
  for (let i = 0; i < 8; i++) { await mouse("mouseWheel", topAt, { deltaX: 0, deltaY: 120 }); await sleep(120); }
  const topScrolled = await ev(`${TOPS}.scrollLeft`);
  await sleep(400);
  const docAt = await centreOf(DOCS);
  for (let i = 0; i < 8; i++) { await mouse("mouseWheel", docAt, { deltaX: 0, deltaY: 120 }); await sleep(120); }
  const docScrolled = await ev(`(${DOCS}).scrollLeft`);
  await sleep(400);
  // Back to the start, then the far tab chosen on each strip.
  await ev(`(() => { const s = ${TOPS}; s.scrollLeft = 0; const d = ${DOCS}; d.scrollLeft = 0; return true; })()`);
  await sleep(400);
  const lastTop = await ev(`[...${TOPS}.querySelectorAll(".pane-tab")].at(-1).dataset.id`);
  await ev(`${S}.openItem(${JSON.stringify(lastTop)}, ${JSON.stringify(await panelLeaf())})`);
  await sleep(700);
  const lastInView = await ev(`(${IN_VIEW})(${TOPS}, ".pane-tab[data-active]")`);
  await showDocuments();
  await ev(`(() => { const d = ${DOCS}; d.scrollLeft = 0; return true; })()`);
  await sleep(300);
  await openFile(FILES.at(-1)[0]).catch(() => {});
  await api.call("documents.openPath", { spaceId: atlas.id, environmentId: envId, path: FILES.at(-1)[0] });
  await sleep(900);
  const lastDocInView = await ev(`(${IN_VIEW})(${DOCS}, ".documents-tab[data-active]")`);
  const pinsAfter = await pinnedAt();
  await app.page.send("Page.stopScreencast");
  app.page.off?.("Page.screencastFrame", onFrame);
  row("the wheel scrolls the top strip sideways", topScrolled > 0, { topScrolled });
  row("the wheel scrolls the Documents row sideways", docScrolled > 0, { docScrolled });
  row("a far tab chosen is scrolled into view, on each strip", lastInView.ok && lastDocInView.ok, { lastInView, lastDocInView });
  if (pinning) row("the pinned tabs hold still while the rest scroll", JSON.stringify(pinsBefore) === JSON.stringify(pinsAfter) && pinsBefore.top.length === 2 && pinsBefore.docs.length === 2, { pinsBefore, pinsAfter });
  const t0 = frames[0]?.metadata?.timestamp ?? 0;
  frames.forEach((f, i) => fs.writeFileSync(path.join(FILM, `f${String(i).padStart(4, "0")}.png`), Buffer.from(f.data, "base64")));
  fs.writeFileSync(path.join(FILM, "clip.json"), JSON.stringify({ clip, times: frames.map((f) => (f.metadata?.timestamp ?? 0) - t0) }));
  console.log(`FILM ${frames.length} frames in ${FILM}`);

  if (pinning) {
    // Relaunch on the same home: the pins come back with the strips.
    const home = app.home, kept1 = app.scratch;
    await app.stop();
    app = await launchLiveApp({ name: "tabs2", inspect: true, timeoutMs: 60_000, args: ARGS,
      env: { HOME: fakeHome, REALM_HOME: home, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" } });
    console.log("PORTS2", JSON.stringify(app.ports));
    await app.main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
    await until(() => ev(`!!document.querySelector('.app')`), 30_000, "app after relaunch");
    await emulate();
    api = rpc(app.ports.server, await daemonToken(home));
    await api.ready;
    await until(() => ev(`!!${PANEL}`), 20_000, "the panel after relaunch");
    await showDocuments().catch(() => {});
    await until(() => ev(`document.querySelectorAll(".documents-tab[data-pinned]").length === 2`), 20_000, "pinned files after relaunch").catch(() => {});
    await setLook("dark", "rosepine");
    const kept = await ev(`({ top: [...${PANEL}.querySelectorAll(".pane-tabs-pinned .pane-tab")].map((t) => t.textContent.trim()),
      docs: [...document.querySelectorAll(".documents-tabs-anchored .documents-tab[data-pinned]")].map((t) => t.textContent.trim()) })`);
    row("after a relaunch of the same home, both strips' pins are still there", kept.top.length === 2 && kept.docs.length === 2, kept);
    await mouse("mouseMoved", { x: 5, y: H - 5 });
    await shot("dark-rosepine-relaunch-pins", await stripsClip());
    fs.rmSync(kept1, { recursive: true, force: true });
  }
} finally {
  api?.close?.();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
