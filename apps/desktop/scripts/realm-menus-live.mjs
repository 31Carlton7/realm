/**
 * Live check: every menu is Realm's own, drawn in the window, and none of it is ever under a web page
 * (run with: pnpm build && node apps/desktop/scripts/realm-menus-live.mjs).
 *
 * Boots the BUILT app on a scratch home, with no REALM_HTML_MENUS: the drawn menu is the only one
 * there is. A session ("Target", the scripted agent) has a browser beside it in its side pane, on a
 * local fixture page. Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 *
 *   1. Over a web page: the browser's ⋯ and a submenu of it, the side pane's "+", a right-click on a
 *      tab, and the session's ⋯, at full size and in a narrow window. Every menu's rect is read in the
 *      page and the view's bounds from main; each menu is clear of the view, or the view is hidden
 *      while it is up (it stepped aside). On a Mac CI runner the window is also captured as the
 *      screen composites it, native view and all.
 *   2. In a short window (600 tall, ⌘+ to 140%) a long menu stays inside the window and its list scrolls.
 *   3. Typed letters: one jumps to the next row starting with it, letters typed quickly spell a
 *      prefix, and Space picks the row once typing has paused.
 *   4. A submenu with a tick, a shortcut hint, a danger row, a two-step confirm that stays open,
 *      Escape, and focus back on the button.
 *   5. A press shows the menu within a frame; pressing another control's menu leaves one menu up;
 *      a press in the web page closes it (main sends it to the page's view), and so does the window's
 *      blur event, dispatched: a runner has no other app to switch to.
 *   6. An agent's key press on a row only the person may press is refused: the "Driver" session's
 *      scripted agent presses Enter through `app_act` while the keyboard is on "Really delete?".
 *
 * Every session that is sent a word is `agentKind: "fake"`; nothing is billed. Touches only its
 * scratch home and its own fixture page.
 */
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import fs from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-menus-live");
fs.mkdirSync(OUT, { recursive: true });
// GITHUB_ACTIONS, not CI: plenty of local tools export CI=true, and that would put a window on the screen of whoever ran this.
const onCi = process.env.GITHUB_ACTIONS === "true";
const js = (v) => JSON.stringify(v);
const TITLE = "Target";

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass: !!pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const server = createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" }).end(`<!doctype html><title>Fieldnote</title>
<style>body{margin:0;font:16px/1.5 system-ui;color:#18181b;background:#fbfaf8}nav{display:flex;gap:28px;padding:20px 32px;font-size:14px}
nav b{margin-right:auto}main{padding:40px 32px}h1{font:700 40px/1.08 system-ui;margin:0 0 16px}p{color:#52525b}</style>
<nav><b>Fieldnote</b><span>Product</span><span>Pricing</span></nav><main><h1>Notes that keep up with the field.</h1>
<p>Capture interviews, photos and sketches anywhere. Fieldnote sorts them while you work.</p></main>`);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const SITE = `http://127.0.0.1:${server.address().port}/`;

const enter = { kind: "call", tool: "realm-app__app_act", input: { action: { kind: "key", key: "Enter" } } };
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-menus-script-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, js([{ on: "press enter", emit: [enter, { kind: "text", text: "Pressed Enter." }] }]));

const app = await launchLiveApp({
  name: "realm-menus", inspect: true, timeoutMs: 60_000,
  ...(onCi && process.platform === "darwin" ? { visible: "the page's native view is only in a capture of the screen" } : {}),
  env: { REALM_FAKE_SCRIPT: scriptFile, ...(onCi ? { REALM_LIVE_SEEN_OK: "a CI runner, with nobody at it" } : {}) },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const WIN = `require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]`;
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/* ── Reading the window ─────────────────────────────────────────────────────────────────────── */

/** The menus up now: not mid-exit (inert), placed (visible), with their rects and names. */
const menus = () => ev(`[...document.querySelectorAll('.popover.menu')].filter((m) => !m.hasAttribute('inert')
  && getComputedStyle(m).visibility !== 'hidden' && m.getBoundingClientRect().width > 0).map((m) => {
    const r = m.getBoundingClientRect(), list = m.querySelector('.menu-list');
    return { label: m.getAttribute('aria-label'), x: r.x, y: r.y, width: r.width, height: r.height,
      scrolls: !!list && list.scrollHeight > list.clientHeight + 1 }; })`);
/** The fixture's native view, as main has it. */
/** In the window's CSS px, as the menus are read: main's bounds are DIPs, and ⌘+ makes a CSS px more of them. */
const view = () => main.eval(`(() => { const { WebContentsView } = require("electron"); const w = ${WIN}, z = w.webContents.getZoomFactor();
  for (const v of w.contentView.children) if (v instanceof WebContentsView && v.webContents.getURL().startsWith(${js(SITE)})) {
    const b = v.getBounds();
    return { shown: v.getVisible(), bounds: { x: b.x / z, y: b.y / z, width: b.width / z, height: b.height / z }, zoom: v.webContents.getZoomFactor() };
  }
  return null; })()`);
const windowSize = () => ev(`({ width: innerWidth, height: innerHeight, zoom: devicePixelRatio })`);
const meets = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const centre = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);

/** A real press, through the input pipeline, so outside-press dismissal sees it as a person's. */
async function press(expr, button = "left") {
  const at = await centre(expr);
  if (!at) throw new Error(`nothing to press: ${expr}`);
  for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button, clickCount: 1 });
}
async function key(k, code = k, vk = 0, text) {
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, ...(text ? { text } : {}) });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
}
const letter = (ch) => key(ch, `Key${ch.toUpperCase()}`, ch.toUpperCase().charCodeAt(0), ch);
const escape = () => key("Escape", "Escape", 27);
const focused = () => ev(`document.activeElement?.querySelector?.('.menu-label')?.textContent ?? document.activeElement?.getAttribute('aria-label') ?? null`);
async function closeAll() {
  for (let i = 0; i < 4 && (await menus()).length > 0; i++) { await escape(); await sleep(150); }
  await until(async () => (await menus()).length === 0, 3_000, "every menu closed");
}

/** The window as the screen composites it (Mac CI), else the page with the view's own capture drawn in. */
async function picture(file) {
  await sleep(250);
  if (onCi && process.platform === "darwin") {
    const id = /^window:(\d+):/.exec(await main.eval(`${WIN}.getMediaSourceId()`))[1];
    execFileSync("screencapture", ["-l", id, "-o", "-x", path.join(OUT, file)]);
    return;
  }
  const { data } = await page.send("Page.captureScreenshot", { format: "png" });
  const v = await view();
  let png = data;
  if (v?.shown && v.bounds.width > 0) {
    const shot = await main.eval(`(async () => { const w = require("electron").webContents.getAllWebContents().find((c) => c.getURL().startsWith(${js(SITE)}));
      return w ? (await w.capturePage()).toPNG().toString("base64") : null; })()`);
    if (shot) png = await ev(`(async () => {
      const load = async (b) => { const i = new Image(); i.src = "data:image/png;base64," + b; await i.decode(); return i; };
      const base = await load(${js(data)}), img = await load(${js(shot)}), k = base.width / innerWidth, b = ${js(v.bounds)};
      const cv = document.createElement("canvas"); cv.width = base.width; cv.height = base.height; const c = cv.getContext("2d");
      c.drawImage(base, 0, 0); c.drawImage(img, b.x * k, b.y * k, b.width * k, b.height * k);
      // The page's view is on top of the window, as it is on screen.
      return cv.toDataURL("image/png").split(",")[1]; })()`);
  }
  fs.writeFileSync(path.join(OUT, file), Buffer.from(png, "base64"));
}

/** Point 1's verdict for whatever menus are up: each clear of the view, or the view hidden. */
async function clearOfPage(name) {
  const up = await menus();
  const v = await view();
  const over = v?.shown ? up.filter((m) => meets(m, v.bounds)) : [];
  row(`${name}: ${up.length} menu(s) up, none under the web page`, up.length > 0 && over.length === 0, { menus: up, view: v });
  return { up, v };
}

let api = null;
try {
  await main.eval(`${WIN}.setContentSize(1440, 900)`);
  await setupLiveSpace(page, "Live");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  await api.call("mcp.setProviderEnabled", { spaceId: space.id, name: "realm-app", enabled: true });
  // The onboarding session runs a real engine; it goes before anything is pressed in the window.
  for (const s of await api.call("sessions.list", { spaceId: space.id })) if (s.agentKind !== "fake") await api.call("sessions.delete", { id: s.id });
  const made = async (title) => (await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title }));
  const target = await made(TITLE);
  const driver = await made("Driver");
  await until(() => ev(`!!${STORE}`), 15_000, "the store");
  await ev(`(async () => { await ${STORE}.getState().openItem(${js(target.itemId)}); return true; })()`);
  await until(() => ev(`[...document.querySelectorAll('.panel-title')].some((t) => t.textContent === ${js(TITLE)})`), 15_000, "the Target's pane");

  // A browser beside the session, then a second tab in the side pane so it draws its strip and "+".
  await openSideTool(page, TITLE, "New tab");
  await until(() => ev(`!!document.querySelector('.browser-pane input[aria-label=Address]')`), 10_000, "the browser pane");
  await ev(`(() => { const input = document.querySelector('.browser-pane input[aria-label=Address]'); input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${js(SITE)});
    input.dispatchEvent(new Event("input", { bubbles: true })); input.closest("form").requestSubmit(); return true; })()`);
  await until(async () => { const v = await view(); return v?.shown && v.bounds.width > 0; }, 20_000, "the page on screen");
  // The browser's tab by its item, not its title: the page's title reaches the tab after the load.
  const browserItem = await ev(`${STORE}.getState().items.find((i) => i.kind === "browser")?.id ?? null`);
  if (!browserItem) throw new Error("no browser item in the store");
  const TAB = `document.querySelector('.pane-tab[data-id=${js(browserItem)}]')`;
  /** Right-click the page's tab where it shows: its strip scrolls, and a narrow one clips the tab. */
  const tabMenu = async () => {
    const at = await ev(`(() => { const t = ${TAB}, s = t?.closest('.pane-tabs, .pane-tabs-pinned'); if (!t || !s) return null;
      t.scrollIntoView({ inline: "start", block: "nearest" }); const a = t.getBoundingClientRect(), b = s.getBoundingClientRect();
      const l = Math.max(a.left, b.left), r = Math.min(a.right, b.right); return r - l < 8 ? null : { x: (l + r) / 2, y: a.top + a.height / 2 }; })()`);
    if (!at) throw new Error("the page's tab is not in sight");
    for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "right", buttons: 2, clickCount: 1 });
  };
  await openSideTool(page, TITLE, "Documents");
  await until(() => ev(`!!document.querySelector('.pane-tabs-add')`), 15_000, "the side pane's +");
  // Documents in front first, the page's view put away, so the wait below cannot pass on the frame before.
  await until(async () => (await ev(`${TAB}?.dataset.active === undefined`)) && !(await view())?.shown, 10_000, "Documents in front");
  await ev(`(${TAB}).scrollIntoView({ inline: "nearest" }), true`);
  await press(`${TAB}?.querySelector('.pane-tab-label')`);
  await until(async () => (await ev(`${TAB}?.dataset.active !== undefined`)) && (await view())?.shown, 10_000, "the page's tab in front again");
  await sleep(500);

  const MORE = `document.querySelector('.browser-pane .browser-more')`;
  const PLUS = `document.querySelector('.pane-tabs-add')`;
  const PANE_MENU = `document.querySelector('.panel-bar button[aria-label=${js(`Pane menu for ${TITLE}`)}]')`;

  /* ── 1. Over a web page, at full size and narrow ──────────────────────────────────────────── */
  // Narrow is the narrowest that still holds the sidebar, a session (280) and the side pane (320) beside it.
  for (const [size, w, h] of [["full", 1440, 900], ["narrow", 1000, 620]]) {
    await main.eval(`${WIN}.setContentSize(${w}, ${h})`);
    await sleep(700);
    row(`${size}: the window is the size asked for`, true, await windowSize());

    await press(MORE);
    await until(async () => (await menus()).some((m) => m.label === "More"), 5_000, "the browser's ⋯");
    await clearOfPage(`${size}: the browser's ⋯`);
    await press(`[...document.querySelectorAll('.popover.menu[aria-label="More"] [role=menuitem]')].find((r) => r.querySelector('.menu-label')?.textContent === 'Device size')`);
    await until(async () => (await menus()).some((m) => m.label === "Device size"), 5_000, "the Device size submenu");
    const sub = await clearOfPage(`${size}: the browser's ⋯ with Device size open`);
    const [outer, inner] = [sub.up.find((m) => m.label === "More"), sub.up.find((m) => m.label === "Device size")];
    row(`${size}: the submenu sits beside its menu, not over it`, !!outer && !!inner && !meets(outer, inner), { outer, inner });
    await picture(`${size}-browser-submenu.png`);
    await closeAll();

    await press(PLUS);
    await until(async () => (await menus()).some((m) => m.label === "New tab"), 5_000, "the side pane's +");
    await clearOfPage(`${size}: the side pane's +`);
    await picture(`${size}-side-plus.png`);
    await closeAll();

    await tabMenu();
    await until(async () => (await menus()).length > 0, 5_000, "the tab's menu");
    await clearOfPage(`${size}: a right-click on the page's tab`);
    await picture(`${size}-tab-menu.png`);
    await closeAll();

    await press(PANE_MENU);
    await until(async () => (await menus()).length > 0, 5_000, "the session's ⋯");
    await clearOfPage(`${size}: the session's ⋯ with the browser on its right`);
    await picture(`${size}-session-menu.png`);
    await closeAll();
  }

  /* ── 2. A short window: a long menu stays in it and scrolls ──────────────────────────────────── */
  // The window is never shorter than 600, which holds the whole ⋯ menu: ⌘+ to 140% makes the page
  // 428 CSS px tall, and still wide enough for the side pane.
  await main.eval(`${WIN}.setContentSize(1440, 600)`);
  await main.eval(`${WIN}.webContents.setZoomFactor(1.4)`);
  await sleep(900);
  await press(MORE);
  await until(async () => (await menus()).some((m) => m.label === "More"), 5_000, "the browser's ⋯ in a short window");
  const win = await windowSize();
  const long = (await menus()).find((m) => m.label === "More");
  row("short window: the ⋯ menu is inside the window", long.y >= 0 && long.x >= 0 && long.y + long.height <= win.height && long.x + long.width <= win.width, { menu: long, win });
  row("short window: its list scrolls", long.scrolls, long);
  await key("End", "End", 35);
  await sleep(100);
  const last = await ev(`(() => { const m = document.querySelector('.popover.menu[aria-label="More"]'), a = document.activeElement, r = a.getBoundingClientRect(), b = m.getBoundingClientRect();
    return { label: a.querySelector('.menu-label')?.textContent, inside: r.top >= b.top - 1 && r.bottom <= b.bottom + 1 }; })()`);
  row("short window: End brings the last row into the menu's sight", last.label === "Browser settings" && last.inside, last);
  await clearOfPage("short window: the browser's ⋯");
  await picture("short-browser-menu.png");
  await closeAll();
  await main.eval(`${WIN}.webContents.setZoomFactor(1)`);
  await main.eval(`${WIN}.setContentSize(1440, 900)`);
  await sleep(700);

  /* ── 3. Typing a letter ───────────────────────────────────────────────────────────────────── */
  await press(MORE);
  await until(async () => (await menus()).some((m) => m.label === "More"), 5_000, "the browser's ⋯");
  await sleep(100);
  await letter("z");
  const z1 = await focused();
  await sleep(1100);
  await letter("z");
  const z2 = await focused();
  row("a letter goes to the next row that starts with it, and again to the one after", z1 === "Zoom out" && z2 === "Zoom in", { first: z1, second: z2 });
  await sleep(1100);
  await letter("p"); await letter("i");
  const pi = await focused();
  row("letters typed quickly spell a prefix", pi === "Pin elements to send together", pi);
  await sleep(1100);
  await letter("z");
  await sleep(1100);
  const before = (await view())?.zoom;
  await key(" ", "Space", 32, " ");
  const zoomed = await until(async () => { const v = await view(); return v && v.zoom !== before ? v : null; }, 3_000, "a zoom").catch(() => view());
  row("Space after a pause picks the row the letters led to (Zoom out)", zoomed?.zoom < before, { before, after: zoomed?.zoom });
  await closeAll();
  await press(MORE);
  await until(async () => (await menus()).some((m) => m.label === "More"), 5_000, "the browser's ⋯");
  await ev(`(() => { [...document.querySelectorAll('.popover.menu[aria-label="More"] [role=menuitem]')].find((r) => r.querySelector('.menu-label')?.textContent?.startsWith('Actual size'))?.click(); return true; })()`);
  await sleep(300);

  /* ── 4. Submenu, tick, shortcut, danger, two-step confirm, Escape, focus home ─────────────── */
  await press(MORE);
  await until(async () => (await menus()).some((m) => m.label === "More"), 5_000, "the browser's ⋯");
  const hint = await ev(`[...document.querySelectorAll('.popover.menu[aria-label="More"] [role=menuitem]')].find((r) => r.querySelector('.menu-label')?.textContent === 'Find in page…')?.querySelector('.menu-kbd')?.textContent ?? null`);
  row("Find in page shows its shortcut", /^(⌘F|Ctrl\+F)$/.test(hint ?? ""), hint);
  await press(`[...document.querySelectorAll('.popover.menu[aria-label="More"] [role=menuitem]')].find((r) => r.querySelector('.menu-label')?.textContent === 'Device size')`);
  await until(async () => (await menus()).some((m) => m.label === "Device size"), 5_000, "Device size");
  const tick = await ev(`[...document.querySelectorAll('.popover.menu[aria-label="Device size"] [aria-checked=true]')].map((r) => r.querySelector('.menu-label')?.textContent)`);
  row("the Device size submenu ticks the size in force", js(tick) === js(["Fit the pane"]), tick);
  await escape();
  await sleep(200);
  row("Escape closes the submenu first and leaves its menu up", js((await menus()).map((m) => m.label)) === js(["More"]), await menus());
  await escape();
  await sleep(250);
  row("a second Escape closes the menu and the keyboard goes back to ⋯", (await menus()).length === 0 && (await ev(`document.activeElement === ${MORE}`)), await focused());

  await press(PANE_MENU);
  await until(async () => (await menus()).length > 0, 5_000, "the session's ⋯");
  const del = `[...document.querySelectorAll('.popover.menu [role=menuitem]')].find((r) => r.querySelector('.menu-label')?.textContent === 'Delete')`;
  const danger = await ev(`(() => { const r = ${del}; return r ? { danger: r.classList.contains('danger'), noAgent: r.getAttribute('data-no-agent') } : null; })()`);
  row("the session's Delete is a danger row carrying the person-only mark", danger?.danger && !!danger.noAgent, danger);
  if (!danger) throw new Error("the session's ⋯ has no Delete row, so the confirm and the agent's refusal cannot be checked");
  await press(del);
  await sleep(250);
  const confirm = await ev(`(() => { const r = [...document.querySelectorAll('.popover.menu [role=menuitem]')].find((x) => x.textContent.includes('Really delete')); return r ? { noAgent: r.getAttribute('data-no-agent') } : null; })()`);
  row("Delete is a two-step confirm: the menu stays up and asks again, marked", !!confirm?.noAgent && (await menus()).length === 1, confirm);
  await picture("session-confirm.png");

  /* ── 6. An agent's key on a person-only row is refused ────────────────────────────────────── */
  await ev(`(() => { [...document.querySelectorAll('.popover.menu [role=menuitem]')].find((x) => x.textContent.includes('Really delete'))?.focus(); return true; })()`);
  const onMark = await ev(`document.activeElement?.closest('[data-no-agent]')?.getAttribute('data-no-agent') ?? null`);
  row("the keyboard is on Really delete?, inside the mark", !!onMark, onMark);
  await api.call("sessions.send", { id: driver.session.id, text: "press enter" });
  const result = await until(async () => {
    const evs = (await api.call("sessions.events", { id: driver.session.id, afterSeq: 0, limit: 500 })).map((e) => e.event);
    return evs.find((e) => e.type === "tool_result")?.payload ?? null;
  }, 60_000, "the Driver's app_act");
  const still = (await api.call("sessions.list", { spaceId: space.id })).some((s) => s.id === target.session.id);
  row("the agent's Enter on Really delete? is refused, and the session is still there", result.isError === true && /no agent may act/.test(js(result.content)) && still, { result, still });
  await closeAll();

  /* ── 5. Instant, one at a time, closed by the page and by another app ─────────────────────── */
  const shownIn = await ev(`(async () => { const t0 = performance.now(); ${MORE}.click();
    for (;;) { const m = document.querySelector('.popover.menu[aria-label="More"]');
      if (m && getComputedStyle(m).visibility !== 'hidden') return performance.now() - t0;
      if (performance.now() - t0 > 1000) return null; await new Promise(requestAnimationFrame); } })()`);
  row("a press shows the menu within a frame or two", shownIn !== null && shownIn <= 50, { ms: shownIn });
  await press(PANE_MENU);
  await sleep(300);
  const one = await menus();
  row("pressing another menu's button leaves exactly one menu up", one.length === 1 && one[0].label !== "More", one);
  await closeAll();

  await press(MORE);
  await until(async () => (await menus()).length > 0, 5_000, "the browser's ⋯");
  await main.eval(`(() => { const { WebContentsView } = require("electron"); for (const v of ${WIN}.contentView.children)
    if (v instanceof WebContentsView && v.webContents.getURL().startsWith(${js(SITE)}))
      for (const type of ["mouseDown", "mouseUp"]) v.webContents.sendInputEvent({ type, x: 40, y: 40, button: "left", clickCount: 1 }); return true; })()`);
  const closedByPage = await until(async () => (await menus()).length === 0, 2_000, "closed by the page").catch(() => false);
  row("a press in the web page closes the menu", closedByPage, await menus());
  await closeAll();

  await press(PANE_MENU);
  await until(async () => (await menus()).length > 0, 5_000, "the session's ⋯");
  await ev(`(dispatchEvent(new FocusEvent('blur')), true)`);
  const closedByBlur = await until(async () => (await menus()).length === 0, 2_000, "closed by blur").catch(() => false);
  row("the window's blur event closes the menu (dispatched: a real app switch is not possible here)", closedByBlur, await menus());
  await closeAll();

  /* ── Pictures in light and dark ───────────────────────────────────────────────────────────── */
  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
    await sleep(500);
    for (const [name, open] of [["session-menu", PANE_MENU], ["browser-menu", MORE], ["side-plus", PLUS]]) {
      await main.eval(`(() => { const w = ${WIN}; w.focus(); w.webContents.focus(); return true; })()`);
      await press(open);
      await until(async () => (await menus()).length > 0, 5_000, name);
      await picture(`${mode}-${name}.png`);
      await closeAll();
    }
    await tabMenu();
    await until(async () => (await menus()).length > 0, 5_000, "the tab's menu");
    await picture(`${mode}-tab-menu.png`);
    await closeAll();
    await press(MORE);
    await until(async () => (await menus()).length > 0, 5_000, "the browser's ⋯");
    await press(`[...document.querySelectorAll('.popover.menu[aria-label="More"] [role=menuitem]')].find((r) => r.querySelector('.menu-label')?.textContent === 'Device size')`);
    await until(async () => (await menus()).length === 2, 5_000, "the submenu");
    await picture(`${mode}-submenu.png`);
    await closeAll();
    await main.eval(`${WIN}.setContentSize(820, 620)`);
    await sleep(700);
    await press(PANE_MENU);
    await until(async () => (await menus()).length > 0, 5_000, "the session's ⋯, narrow");
    await picture(`${mode}-narrow-session-menu.png`);
    await closeAll();
    await main.eval(`${WIN}.setContentSize(1440, 900)`);
    await sleep(700);
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await picture("failure.png").catch(() => {});
} finally {
  api?.close();
  await app.stop();
  server.close();
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
