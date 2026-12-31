/**
 * A session in a window of its own, in the owner's dark and light (Atomize and One).
 *
 *   pnpm live session-window
 *
 * Boots the built app quietly on a scratch home with the scripted agent standing in for Claude. One
 * session sits beside a second in a split. Then:
 *
 *   - a draft is typed and a long turn started (a tool call held for seconds, then a reply), and the
 *     title menu's Open in new window moves the session out while the turn is still running;
 *   - the space's window lost that pane and kept the other one and its sidebar row; main's registry
 *     still says the space is the main window's, and New Window would not land on it;
 *   - the session window holds the one session, no sidebar, the same draft, and the turn's reply
 *     arrives there; its menu says Move back to main window;
 *   - closing the window stops nothing, and a click on the session's row opens it in the main window;
 *   - opened again, Move back to main window closes it and the main window shows the session.
 *
 * Pictures of the session window in both looks go to LIVE_OUT_DIR, as window-dark.png and
 * window-light.png, with the main window beside it and results.json.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cdp, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-session-window-live");
fs.mkdirSync(OUT, { recursive: true });
const TITLE = "Ship the streaming tokenizer";
const OTHER = "Read the parser notes";
const DRAFT = "Half a thought about the parser";
const AFTER = "AfterMoveMarker";

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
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

const PROSE = (n) => Array.from({ length: n }, (_, i) => `Paragraph ${i + 1}: the tokenizer reads one chunk at a time and hands each token on as soon as it is whole.`).join("\n\n");
const SCRIPT = [
  { on: "SW one", emit: [
    { kind: "tool", name: "Read", input: { file_path: "src/tokenizer.ts" }, result: "export function tokenize(src: string) { return src.split(' '); }" },
    { kind: "text", text: `## The plan\n\n${PROSE(6)}` },
  ] },
  /* The turn carried across the move: a call held long enough to move the session mid-turn, then words. */
  { on: "SW long", emit: [
    { kind: "tool", name: "Bash", input: { command: "pnpm vitest run tokenizer" }, result: "Tests  4 passed (4)", holdMs: 9000 },
    { kind: "text", text: `## After the move\n\n${PROSE(2)}\n\n${AFTER} is the word this check looks for.`, paceMs: 20 },
  ] },
];

const ATOMIZE = { id: "atomize-color-theme", label: "Atomize", mode: "dark", seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
  syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } }, source: { file: "Atomize-color-theme.json", derived: [] } };
const HIS = { "ui.themeName.dark": ATOMIZE.id, "ui.themeName.light": "one", "ui.background": "sky-canyon", "ui.paneAlpha": 0 };
const LOOKS = [["dark", { ...HIS, "ui.theme": "dark" }], ["light", { ...HIS, "ui.theme": "light" }]];

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-session-window-"));
const scriptFile = path.join(scratch, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const fakeHome = path.join(scratch, "home");
fs.mkdirSync(fakeHome);

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "session-window", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
    // The wallpaper is drawn with WebGL, and the Linux runners have no graphics card.
    ...(process.platform === "linux" ? ["--enable-unsafe-swiftshader"] : [])],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile },
});
const { page, main } = app;
const STORE = `(() => { const el = document.querySelector('.app'); const k = el && Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = k ? el[k] : null; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const TITLE_BTN = ".panel-title-menu";

/** Input helpers for one page (the main window's or the session window's). */
function on(p) {
  const ev = (expr) => p.eval(expr);
  const centre = (selector) => ev(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return null;
    const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  const mouse = (type, at) => p.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: type === "mouseMoved" ? "none" : "left", clickCount: type === "mouseMoved" ? 0 : 1 });
  const press = async (selector) => {
    const at = await centre(selector);
    if (!at) return false;
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await mouse(type, at);
    return true;
  };
  const menu = `[role="menu"][aria-label="Actions for ${TITLE}"]:not(.leave)`;
  const listed = () => ev(`[...(document.querySelector(${JSON.stringify(menu)})?.querySelectorAll('[role^="menuitem"]') ?? [])]
    .map((r) => ({ name: r.querySelector(".menu-label")?.textContent ?? r.textContent, key: r.querySelector(".menu-kbd")?.textContent ?? null }))`);
  const openTitleMenu = async () => {
    await until(() => ev(`!document.querySelector('[role="menu"]')`), 5_000, "the last menu to fade").catch(() => null);
    await press(TITLE_BTN);
    return until(() => ev(`!!document.querySelector(${JSON.stringify(menu)})`), 5_000, "the title menu");
  };
  const pickRow = async (name) => {
    const ok = await ev(`(() => { document.querySelectorAll("[data-live-pick]").forEach((x) => x.removeAttribute("data-live-pick"));
      const r = [...(document.querySelector(${JSON.stringify(menu)})?.querySelectorAll('[role^="menuitem"]') ?? [])]
        .find((x) => (x.querySelector(".menu-label")?.textContent ?? x.textContent) === ${JSON.stringify(name)});
      r?.setAttribute("data-live-pick", ""); return !!r; })()`);
    return ok && press("[data-live-pick]");
  };
  const state = (expr) => ev(`(() => { const s = ${STORE}?.getState(); return s ? (${expr}) : null; })()`);
  return { ev, press, listed, openTitleMenu, pickRow, state };
}
const mainWin = on(page);

/** CDP on the session window's page: the one page whose preload names a session. */
let sessionPage = null;
async function attachSessionWindow(sessionId) {
  sessionPage?.close();
  sessionPage = await until(async () => {
    for (const t of (await app.targets()).filter((x) => x.type === "page")) {
      const c = await cdp(t.webSocketDebuggerUrl);
      if (await c.eval(`window.realm?.sessionWindow?.sessionId === ${JSON.stringify(sessionId)}`).catch(() => false)) return c;
      c.close();
    }
    return null;
  }, 30_000, "the session window's page");
  await sessionPage.send("Runtime.enable");
  await sessionPage.send("Page.enable");
  await sessionPage.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  return on(sessionPage);
}
/** Realm's own windows. A Mac also keeps the quick chat's panel ready out of sight, the one that cannot be
 *  resized. (Here every window is always on top on a Mac, so that does not tell them apart.) */
const sessionWindows = () => main.eval(`(() => require("electron").BrowserWindow.getAllWindows().filter((w) => !w.isDestroyed() && w.isResizable())
  .map((w) => ({ title: w.getTitle(), bounds: w.getBounds() })))()`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", `${ATOMIZE.id}.json`), JSON.stringify(ATOMIZE, null, 2));
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [atlas] = await api.call("spaces.list", {});
  for (const [k, value] of Object.entries(LOOKS[0][1])) await api.call("settings.set", { key: k, value });

  const { session } = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title: TITLE });
  const { session: other } = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title: OTHER });
  await api.call("sessions.send", { id: session.id, text: "SW one", attachments: [], mentions: [] });
  await until(async () => { const s = await api.call("sessions.get", { id: session.id }); return s.status === "idle" && s.lastEventSeq > 0; }, 30_000, "the first reply");

  await page.send("Page.reload", {});
  await until(() => mainWin.ev(`!!document.querySelector('.app') && !document.querySelector(".onboarding")`), 30_000, "the app after a reload");
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  /* The two sessions side by side: the other one first, then this one split beside it. */
  const itemOf = async (refId) => (await api.call("items.list", { spaceId: atlas.id })).find((i) => i.refId === refId);
  const mine = await itemOf(session.id), theirs = await itemOf(other.id);
  await until(() => mainWin.state(`s.items.some((i) => i.id === ${JSON.stringify(mine.id)})`), 15_000, "the space's items");
  await mainWin.ev(`(async () => { const s = ${STORE}.getState(); await s.openItem(${JSON.stringify(theirs.id)}); await ${STORE}.getState().splitNewSession("row");
    await ${STORE}.getState().openItem(${JSON.stringify(mine.id)}, ${STORE}.getState().focusedLeafId); return true; })()`);
  const shownBefore = await mainWin.state(`JSON.stringify(s.layout).match(/"itemId":"[^"]+"/g)`);
  row("the main window shows both sessions before the move", shownBefore?.join().includes(mine.id) && shownBefore.join().includes(theirs.id), shownBefore);

  /* A draft, and a turn that is still running when the session moves. */
  await api.call("sessions.send", { id: session.id, text: "SW long", attachments: [], mentions: [] });
  await until(async () => (await api.call("sessions.get", { id: session.id })).status !== "idle", 10_000, "the long turn to start");
  // The panel keeps the session it showed before this one, hidden, with a prompter of its own.
  const prompter = `[...document.querySelectorAll('.panel[data-item="${mine.id}"] .composer-input')].find((el) => el.checkVisibility())`;
  await until(() => mainWin.ev(`(() => { const ta = ${prompter}; ta?.focus(); return !!ta && document.activeElement === ta; })()`), 5_000, "the prompter to take focus");
  await page.send("Input.insertText", { text: DRAFT });
  await until(() => mainWin.state(`s.drafts[${JSON.stringify(session.id)}] === ${JSON.stringify(DRAFT)}`), 5_000, "the draft in the store");

  /* ── Open in new window ───────────────────────────────────────────────────────────────────── */
  await mainWin.ev(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(TITLE_BTN)})].find((x) => x.textContent.includes(${JSON.stringify(TITLE)}));
    document.querySelectorAll("[data-live-title]").forEach((x) => x.removeAttribute("data-live-title")); b?.setAttribute("data-live-title", ""); return !!b; })()`);
  await mainWin.press("[data-live-title]");
  await until(() => mainWin.ev(`!!document.querySelector('[role="menu"][aria-label="Actions for ${TITLE}"]:not(.leave)')`), 5_000, "the title menu");
  const listed = await mainWin.listed();
  row("the title menu offers Open in new window with its W, after Fork", listed.findIndex((r) => r.name === "Open in new window") === listed.findIndex((r) => r.name === "Fork") + 1
    && listed.find((r) => r.name === "Open in new window")?.key === "W", listed);
  const running = (await api.call("sessions.get", { id: session.id })).status;
  await mainWin.pickRow("Open in new window");
  const win = await attachSessionWindow(session.id);
  row("the session opened in a window of its own while its turn ran", running !== "idle", { running });

  await until(() => mainWin.state(`s.sessionWindows.includes(${JSON.stringify(session.id)})`), 10_000, "main to say the session moved");
  const after = await mainWin.state(`({ layout: JSON.stringify(s.layout), sidebarRow: [...document.querySelectorAll(".item-list .item-row")].some((r) => r.textContent.includes(${JSON.stringify(TITLE)})) })`);
  row("the space's window lost the session's pane and kept the other one", !after.layout.includes(mine.id) && after.layout.includes(theirs.id), after.layout);
  row("the session's row stays in the space's sidebar", after.sidebarRow, after);
  const open = await sessionWindows();
  row("two windows are open, the space's and the session's", open.length === 2, open);

  await until(() => win.state(`s.booted && JSON.stringify(s.layout).includes(${JSON.stringify(mine.id)})`), 30_000, "the session window to boot");
  const inWindow = await win.state(`({ items: (JSON.stringify(s.layout).match(/"itemId":"[^"]+"/g) ?? []).length, sidebar: !!document.querySelector(".sidebar, .app-rail"),
    shell: document.querySelector(".app")?.hasAttribute("data-session-window"), draft: document.querySelector(".composer-input")?.value ?? null })`);
  row("the session window holds the one session, with no sidebar or rail", inWindow.items === 1 && !inWindow.sidebar && inWindow.shell, inWindow);
  row("the draft typed in the main window is in the session window's prompter", inWindow.draft === DRAFT, inWindow.draft);
  const carried = await until(() => win.ev(`document.querySelector(".transcript")?.textContent.includes(${JSON.stringify(AFTER)}) ?? false`), 30_000, "the reply after the move").then(() => true, () => false);
  const settled = await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle", 20_000, "the long turn to end").then(() => true, () => false);
  row("the running turn carried over: its reply arrived in the session window and the turn ended", carried && settled, { carried, settled });
  /* Asked from the session window, the space is the main window's: it never counts as the space's own. */
  const spaceIsMain = await win.ev(`(async () => (await window.realm.windows.focusSpace(${JSON.stringify(atlas.id)})) === true)()`);
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  row("the space stays the main window's: asked from the session window, it is found there", spaceIsMain, { spaceIsMain });

  /* ── Pictures ─────────────────────────────────────────────────────────────────────────────── */
  const winTitle = (await sessionWindows()).map((w) => w.title);
  row("the session window is titled by its session", winTitle.some((t) => t.startsWith(TITLE)), winTitle);
  const bounds = (await sessionWindows()).find((w) => w.title.startsWith(TITLE))?.bounds;
  row("it opens as a chat column", !!bounds && bounds.width === 760 && bounds.height <= 880, bounds);
  for (const [look, settings] of LOOKS) {
    for (const [k, value] of Object.entries(settings)) await api.call("settings.set", { key: k, value });
    await until(() => win.ev(`document.documentElement.dataset.mode === ${JSON.stringify(settings["ui.theme"])}`), 10_000, `${look} mode`);
    await sleep(900);
    const size = await win.ev(`({ w: innerWidth, h: innerHeight })`);
    await sessionPage.send("Emulation.setDeviceMetricsOverride", { width: size.w, height: size.h, deviceScaleFactor: 2, mobile: false });
    await sleep(300);
    const { data } = await sessionPage.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(OUT, `window-${look}.png`), Buffer.from(data, "base64"));
    await win.openTitleMenu();
    const { data: open } = await sessionPage.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(OUT, `window-${look}-menu.png`), Buffer.from(open, "base64"));
    const names = (await win.listed()).map((r) => r.name);
    row(`${look}: in its own window the row reads Move back to main window`, names.includes("Move back to main window") && !names.includes("Open in new window"), names);
    await win.ev(`(() => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return true; })()`);
    await sleep(300);
    const { data: beside } = await page.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(OUT, `main-${look}.png`), Buffer.from(beside, "base64"));
  }

  /* ── Closing stops nothing ────────────────────────────────────────────────────────────────── */
  await until(() => win.ev(`(() => { const ta = document.querySelector(".composer-input"); if (!ta) return false;
    ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); return document.activeElement === ta; })()`), 5_000, "the detached prompter to take focus");
  await sessionPage.send("Input.insertText", { text: " and more" });
  await until(() => win.state(`s.drafts[${JSON.stringify(session.id)}] === ${JSON.stringify(DRAFT + " and more")}`), 5_000, "the appended draft before closing");
  await sessionPage.eval(`window.close()`).catch(() => {});
  sessionPage.close(); sessionPage = null;
  await until(() => mainWin.state(`s.sessionWindows.length === 0`), 10_000, "main to hear the window closed");
  const stillThere = (await api.call("sessions.get", { id: session.id }))?.id === session.id;
  await until(() => mainWin.ev(`(() => { const r = [...document.querySelectorAll(".item-list .item-row")].find((x) => x.textContent.includes(${JSON.stringify(TITLE)})); r?.click(); return !!r; })()`), 10_000, "the session's row");
  const back = await until(() => mainWin.state(`JSON.stringify(s.layout).includes(${JSON.stringify(mine.id)}) ? s.drafts[${JSON.stringify(session.id)}] : null`), 10_000, "the session in the main window").catch(() => null);
  row("closed, the session stays and a click opens it in the main window with what was typed over there", stillThere && back === `${DRAFT} and more`, { stillThere, back });

  /* ── Move back to main window ─────────────────────────────────────────────────────────────── */
  await mainWin.ev(`(async () => { const open = () => ${STORE}.getState().openSessionInWindow(${JSON.stringify(session.id)});
    await Promise.all([open(), open()]); return true; })()`);
  const reopened = await sessionWindows();
  row("concurrent opens create a single detached window", reopened.length === 2, reopened);
  const again = await attachSessionWindow(session.id);
  await until(() => again.state(`s.booted && !!document.querySelector(${JSON.stringify(TITLE_BTN)})`), 30_000, "the session window again");
  await until(() => mainWin.state(`!JSON.stringify(s.layout).includes(${JSON.stringify(mine.id)})`), 10_000, "the pane to leave again");
  /* A click on the row now brings the session window forward instead of opening a second pane. */
  await mainWin.ev(`(() => { const r = [...document.querySelectorAll(".item-list .item-row")].find((x) => x.textContent.includes(${JSON.stringify(TITLE)})); r?.click(); return !!r; })()`);
  await sleep(800);
  row("a click on the row while it has a window opens no second pane", await mainWin.state(`!JSON.stringify(s.layout).includes(${JSON.stringify(mine.id)})`), null);
  await again.openTitleMenu();
  await again.pickRow("Move back to main window");
  const returned = await until(() => mainWin.state(`JSON.stringify(s.layout).includes(${JSON.stringify(mine.id)}) && s.sessionWindows.length === 0`), 15_000, "the session back in the main window").then(() => true, () => false);
  const left = await until(async () => (await sessionWindows()).length === 1, 10_000, "the session window to close").then(() => true, () => false);
  row("Move back to main window closes the session window and the main window shows the session", returned && left, { returned, left });
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  sessionPage?.close();
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
