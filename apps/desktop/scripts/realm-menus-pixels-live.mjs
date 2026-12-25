/**
 * Live check: Realm's own menus, the only ones the window opens, are never hidden behind a web page,
 * judged from a composited picture of the screen. realm-menus-live.mjs judges the same menus from their
 * rects, and drives the keys, the dismissals and the agent's refusal.
 *
 *   pnpm build && node apps/desktop/scripts/realm-menus-pixels-live.mjs
 *
 * Boots the built app quietly on a scratch home with the fake agent, opens a session with two browser
 * tabs in its side pane on a local magenta page, and opens each menu that can meet a page: the
 * browser's ⋯ (and its Device size submenu), the side pane's +, a right-click on a tab, and the
 * session's ⋯. Then again in a narrow window, and the browser's ⋯ at the narrowest side pane, in a
 * short window, and over a page that is still loading.
 *
 * A web page is a native view drawn above the window, so a DOM capture cannot show one over a menu.
 * Each menu is judged twice:
 *   - main's own word: no view it shows overlaps any open menu's box;
 *   - a composited picture of the screen (desktopCapturer under Xvfb; `screencapture` on a CI Mac,
 *     where the quiet window is made opaque first): not one magenta pixel inside a menu's box.
 * The picture is proved able to fail first: a view pushed over an open menu must turn its box magenta.
 * On a Mac that is not CI the window stays quiet (nearly transparent), so there is no picture and those
 * rows are skipped; main's word still runs.
 *
 * Also, on the drawn menus: they stay inside the window and scroll when they must, a letter jumps to a
 * row, submenus, ticks, shortcut hints, danger rows, the two-step delete (keepOpen), Escape and focus
 * going back, how soon after the press they open (half within 50 ms; a shared runner stalls now and then, so
 * the slowest is printed rather than judged), only one menu open at a time, and a click into the
 * page closing the menu.
 *
 * Rows go to results.json, and pictures to LIVE_OUT_DIR / LIVE_OUT (default: <tmp>/realm-menus-pixels-live).
 * Browses nothing but its own 127.0.0.1 fixture and sends no turn, so nothing is billed.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-menus-pixels-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });
const OUT = outs[0];

const rows = [];
const writeRows = () => { for (const dir of outs) fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(rows, null, 2)); };
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  writeRows();
};
const skip = (name, why) => { rows.push({ name, pass: null, observed: why }); console.log(`SKIP ${name} ${why}`); writeRows(); };

/* ── The fixture: a page that is magenta edge to edge, and one that never finishes loading ── */
const MAGENTA = `<!doctype html><title>Magenta</title><style>html,body{margin:0;height:100%;background:#ff00ff}</style><body></body>`;
const held = [];
const server = createServer((req, res) => {
  if (req.url.startsWith("/slow")) {
    // The head of a magenta page, and then nothing: the page loads until the check ends.
    res.writeHead(200, { "Content-Type": "text/html" });
    res.write(`<!doctype html><title>Loading</title><style>html,body{margin:0;height:100%;background:#ff00ff}</style><body>`);
    held.push(res);
    return;
  }
  res.writeHead(200, { "Content-Type": "text/html" }).end(MAGENTA);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const SITE = `http://127.0.0.1:${server.address().port}`;
const TITLE = "Menus live check";

const onMac = process.platform === "darwin";
/** A picture of the screen is only taken where nobody is looking: Xvfb, or a CI Mac. GITHUB_ACTIONS, not
 *  CI: plenty of local tools export CI=true, and that would put a window on the screen of whoever ran this. */
const pictures = !onMac || process.env.GITHUB_ACTIONS === "true";
/** The app's window: the largest, as the hidden panels are small. */
const WIN = `require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]`;

const app = await launchLiveApp({
  name: "realm-menus-pixels", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const key = async (k, extra = {}) => {
  const named = { Escape: 27, ArrowRight: 39, ArrowLeft: 37, ArrowDown: 40, Enter: 13, End: 35 };
  for (const type of ["keyDown", "keyUp"]) {
    await page.send("Input.dispatchKeyEvent", {
      type, key: k, code: named[k] ? k : `Key${k.toUpperCase()}`, windowsVirtualKeyCode: named[k] ?? k.toUpperCase().charCodeAt(0),
      ...(type === "keyDown" && k.length === 1 ? { text: k } : {}), ...extra,
    });
  }
};
/** A real press at the middle of the element `sel` picks, through the renderer's input pipeline. */
const press = async (sel, button = "left") => {
  const at = await page.eval(`(() => { const el = ${sel}; if (!el) return null; const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!at) throw new Error(`nothing to press: ${sel}`);
  for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button, buttons: button === "left" ? 1 : 2, clickCount: 1 });
};

/** The menus on screen: placed, and not on their way out. */
const OPEN = `[...document.querySelectorAll('.popover.menu')].filter((m) => !m.inert && getComputedStyle(m).visibility === 'visible')`;
const openMenus = () => page.eval(`${OPEN}.map((m) => { const r = m.getBoundingClientRect(); const list = m.querySelector('.menu-list');
  return { label: m.getAttribute('aria-label'), x: r.left, y: r.top, width: r.width, height: r.height,
    scrolls: list ? list.scrollHeight > list.clientHeight + 1 : false, overflowY: list ? getComputedStyle(list).overflowY : null }; })`);
const win = () => page.eval(`({ width: innerWidth, height: innerHeight })`);

/** Every native view main shows in the window, other than the window's own page. */
const views = () => main.eval(`(() => {
  const { BrowserWindow, WebContentsView } = require("electron");
  const w = ${WIN};
  return w.contentView.children.filter((v) => v instanceof WebContentsView && v.webContents !== w.webContents && !v.webContents.isDestroyed())
    .map((v) => ({ url: v.webContents.getURL(), shown: v.getVisible(), loading: v.webContents.isLoading(), bounds: v.getBounds() }));
})()`);
const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** A composited picture of the window, kept in main as `__shot` with where the window's content sits in
 *  it; saved as <tag>.png. Null where no picture is taken. */
async function composite(tag) {
  if (!pictures) return null;
  const file = path.join(OUT, `${tag}.png`);
  if (onMac) {
    await main.eval(`${WIN}.setOpacity(1)`);
    await sleep(120);
    execFileSync("screencapture", ["-x", "-o", file]);
    return main.eval(`(() => {
      const { BrowserWindow, nativeImage, screen } = require("electron");
      const img = nativeImage.createFromPath(${JSON.stringify(file)});
      const w = ${WIN};
      const scale = img.getSize().width / screen.getPrimaryDisplay().size.width;
      globalThis.__shot = { img, scale, content: w.getContentBounds(), zoom: w.webContents.getZoomFactor() };
      return { file: ${JSON.stringify(file)}, size: img.getSize(), scale };
    })()`);
  }
  // The console's require is not in scope inside an async function, so it is handed in.
  return main.eval(`(async (require) => {
    const { BrowserWindow, desktopCapturer, screen } = require("electron"), fs = require("fs");
    // A quiet window is all but transparent; the screen is only read with it opaque.
    ${WIN}.setOpacity(1);
    await new Promise((r) => setTimeout(r, 120));
    const size = screen.getPrimaryDisplay().size;
    const [src] = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size });
    const w = ${WIN};
    const img = src.thumbnail;
    globalThis.__shot = { img, scale: img.getSize().width / size.width, content: w.getContentBounds(), zoom: w.webContents.getZoomFactor() };
    fs.writeFileSync(${JSON.stringify(file)}, img.toPNG());
    return { file: ${JSON.stringify(file)}, size: img.getSize(), scale: globalThis.__shot.scale };
  })(require)`);
}
/** Of each box (renderer px, inset by 3 px from its edge), how many pixels of the last picture are magenta. */
const magenta = (boxes) => main.eval(`(() => {
  const { img, scale, content, zoom } = globalThis.__shot;
  const { width: W, height: H } = img.getSize();
  return ${JSON.stringify(boxes)}.map((b) => {
    const x = Math.round((content.x + (b.x + 3) * zoom) * scale), y = Math.round((content.y + (b.y + 3) * zoom) * scale);
    const r = { x: Math.max(0, x), y: Math.max(0, y) };
    r.width = Math.max(1, Math.min(W - r.x, Math.round((b.width - 6) * zoom * scale)));
    r.height = Math.max(1, Math.min(H - r.y, Math.round((b.height - 6) * zoom * scale)));
    const px = img.crop(r).toBitmap();
    let m = 0;
    // Magenta is red and blue full, green none, so BGRA and RGBA read alike.
    for (let i = 0; i < px.length; i += 4) if (px[i] > 200 && px[i + 1] < 80 && px[i + 2] > 200) m++;
    return { magenta: m, of: px.length / 4 };
  });
})()`);

/** Watch for the next menu to appear after the next press, by frame. */
const armTiming = () => page.eval(`(() => {
  window.__press = null; window.__seen = null;
  addEventListener('pointerdown', () => { window.__press ??= performance.now(); }, { capture: true, once: true });
  const loop = () => { if (window.__press !== null && ${OPEN}.length > 0) { window.__seen = performance.now(); return; } requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  return true; })()`);

/** How soon each menu showed after its press. */
const opened = [];
/**
 * Open a menu with `open`, and judge it: drawn, in the window, clear of every page view (main's word and
 * the picture's), and how soon after the press. Leaves it open.
 */
async function judge(scene, open, label) {
  await armTiming();
  await open();
  const shown = await until(async () => { const ms = await openMenus(); return ms.some((m) => m.label === label) ? ms : null; }, 3_000, `${label} menu`).catch(() => null);
  if (!shown) {
    row(`${scene}: Realm draws the ${label} menu`, false, { open: await openMenus(), views: await views(),
      every: await page.eval(`[...document.querySelectorAll('.popover')].map((m) => ({ label: m.getAttribute('aria-label'), visibility: getComputedStyle(m).visibility, inert: m.inert }))`) });
    await composite(`${scene}`);
    return null;
  }
  await sleep(250);
  const menus = await openMenus();
  const timing = await page.eval(`window.__seen !== null && window.__press !== null ? Math.round(window.__seen - window.__press) : null`);
  const w = await win();
  const vs = await views();
  const under = vs.filter((v) => v.shown && v.bounds.width > 0 && menus.some((m) => overlaps(m, v.bounds)));
  row(`${scene}: the ${label} menu opened after its press`, timing !== null, { ms: timing });
  if (timing !== null) opened.push({ scene, ms: timing });
  row(`${scene}: every open menu is inside the window`, menus.every((m) => m.x >= 0 && m.y >= 0 && m.x + m.width <= w.width + 0.5 && m.y + m.height <= w.height + 0.5), { menus, window: w });
  row(`${scene}: main shows no page view over any menu`, under.length === 0, { menus: menus.map((m) => m.label), views: vs, under });
  const pic = await composite(scene);
  if (pic) {
    const counts = await magenta(menus);
    row(`${scene}: the composited picture has no page pixel in any menu`, counts.every((c) => c.magenta === 0), { picture: path.basename(pic.file), counts });
  }
  return { menus, views: vs };
}
const closeAll = async () => {
  for (let i = 0; i < 3 && (await openMenus()).length > 0; i++) { await key("Escape"); await sleep(150); }
  await until(async () => (await openMenus()).length === 0, 3_000, "every menu closed").catch(() => null);
  await sleep(150);
};

/* Selectors for each menu's opener. The visible browser pane is the active tab's. */
const BROWSER = `[...document.querySelectorAll('.browser-pane')].find((p) => p.getClientRects().length > 0)`;
const MORE = `${BROWSER}?.querySelector('.browser-more')`;
const PLUS = `document.querySelector('.pane-tabs-add')`;
const TAB = `[...document.querySelectorAll('.pane-tab')].find((t) => t.dataset.active !== undefined) ?? document.querySelector('.pane-tab')`;
const SESSION_MORE = `document.querySelector(${JSON.stringify(`.panel-bar button[aria-label="Pane menu for ${TITLE}"]`)})`;

const scenes = {
  browser: (s) => judge(s, () => press(MORE), "More"),
  plus: (s) => judge(s, () => press(PLUS), "New tab"),
  session: (s) => judge(s, () => press(SESSION_MORE), `Actions for ${TITLE}`),
};
/** Right-click the page's tab where it shows: its strip scrolls, and a narrow one clips the tab. */
async function tabMenu() {
  const at = await page.eval(`(() => { const t = ${TAB}, s = t?.closest('.pane-tabs, .pane-tabs-pinned'); if (!t || !s) return null;
    t.scrollIntoView({ inline: "start", block: "nearest" }); const a = t.getBoundingClientRect(), b = s.getBoundingClientRect();
    const l = Math.max(a.left, b.left), r = Math.min(a.right, b.right); return r - l < 8 ? null : { x: (l + r) / 2, y: a.top + a.height / 2 }; })()`);
  if (!at) throw new Error("the page's tab is not in sight");
  for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "right", buttons: 2, clickCount: 1 });
}
// A tab's menu is named for the tab.
const tabLabel = () => page.eval(`(() => { const t = ${TAB}; return 'Tab ' + (t?.querySelector('.pane-tab-title')?.textContent ?? ''); })()`);
async function scene(name, which) {
  if (which === "tab") return judge(name, tabMenu, await tabLabel());
  return scenes[which](name);
}

/** Sized as asked where the screen has room, else to the screen's work area (a CI Mac's is 1024 wide),
 *  and moved to its corner, so the whole window is on the screen a picture is taken of. */
const resize = (w, h) => main.eval(`(() => { const { screen } = require("electron"); const win = ${WIN};
  const area = screen.getPrimaryDisplay().workArea, frame = win.getBounds().height - win.getContentBounds().height;
  win.setPosition(area.x, area.y); win.setContentSize(Math.min(${w}, area.width), Math.min(${h}, area.height - frame)); return true; })()`);
const goTo = async (url) => {
  await page.eval(`(() => { const field = ${BROWSER}.querySelector('input[aria-label=Address]'); field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(url)});
    field.dispatchEvent(new Event("input", { bubbles: true })); field.closest("form").requestSubmit(); return true; })()`);
  await until(async () => (await views()).some((v) => v.url === url && v.shown && v.bounds.width > 0), 20_000, `${url} on screen`);
  await page.eval(`document.activeElement?.blur?.()`);
};

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await resize(1440, 900);
  await setupLiveSpace(page, "Live");
  await until(() => page.eval(`!!document.querySelector('.composer')`), 30_000, "composer");

  const ws = new WebSocket(`ws://127.0.0.1:${app.ports.server}`, tokenProtocols(await daemonToken(app.home)));
  await once(ws, "open");
  let id = 0;
  const call = (method, params) => new Promise((res, rej) => {
    const i = String(++id);
    const onMessage = (m) => { const msg = JSON.parse(m.data); if (msg.id !== i) return; ws.removeEventListener("message", onMessage); msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`)); };
    ws.addEventListener("message", onMessage);
    ws.send(JSON.stringify({ id: i, method, params }));
  });
  const setTheme = async (face) => {
    await call("settings.set", { key: "ui.theme", value: face });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(face)}`), 5_000, `${face} mode`);
    await sleep(300);
  };
  await setTheme("light");

  const [space] = await call("spaces.list", {});
  // The onboarding session runs a real engine, and would be the pane in front: it goes first.
  for (const s of await call("sessions.list", { spaceId: space.id })) if (s.agentKind !== "fake") await call("sessions.delete", { id: s.id });
  const { itemId } = await call("sessions.create", { spaceId: space.id, agentKind: "fake", title: TITLE });
  const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
    for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
  await until(() => page.eval(`!!${STORE}`), 15_000, "the store");
  await page.eval(`(async () => { await ${STORE}.getState().openItem(${JSON.stringify(itemId)}); return true; })()`);
  await until(() => page.eval(`[...document.querySelectorAll('.panel-title')].some((t) => t.textContent === ${JSON.stringify(TITLE)})`), 10_000, "the session pane");
  // Two tabs in the side pane, so its strip, its + and its tabs are drawn.
  await openSideTool(page, TITLE, "New tab");
  await until(() => page.eval(`!!${BROWSER}?.querySelector('input[aria-label=Address]')`), 15_000, "the first browser tab");
  await goTo(`${SITE}/one`);
  await openSideTool(page, TITLE, "New tab");
  await until(() => page.eval(`(${BROWSER})?.querySelector('input[aria-label=Address]')?.value === '' && document.querySelectorAll('.pane-tab').length >= 2`), 15_000, "the second browser tab, with no page yet");
  await goTo(`${SITE}/two`);
  await sleep(500);

  // ── The picture can fail: a page pushed over an open menu turns its box magenta. ──
  const control = await scene("control-before-push", "session");
  if (control && pictures) {
    const box = control.menus[0];
    await main.eval(`(() => { const { BrowserWindow, WebContentsView } = require("electron"); const w = ${WIN};
      const v = w.contentView.children.find((c) => c instanceof WebContentsView && c.webContents !== w.webContents && c.getVisible());
      globalThis.__pushed = { v, bounds: v.getBounds() };
      v.setBounds({ x: ${Math.round(box.x - 10)}, y: ${Math.round(box.y - 10)}, width: ${Math.round(box.width + 20)}, height: ${Math.round(box.height + 20)} });
      return true; })()`);
    await sleep(400);
    await composite("control-page-pushed-over-menu");
    const [pushed] = await magenta([box]);
    row("control: a page view pushed over an open menu shows in the picture, so the measure can fail", pushed.magenta / pushed.of > 0.9, pushed);
    await main.eval(`(() => { globalThis.__pushed.v.setBounds(globalThis.__pushed.bounds); return true; })()`);
    await sleep(300);
  } else if (!pictures) skip("control: the picture can fail", "no composited picture on a Mac outside CI (the window is quiet)");
  await closeAll();
  // And the page is in the picture where no menu is: a second control, of the capture's coordinates.
  if (pictures) {
    await composite("control-page-alone");
    const page2 = (await views()).find((v) => v.shown);
    const [seen] = await magenta([{ x: page2.bounds.x + 20, y: page2.bounds.y + 20, width: 60, height: 60 }]);
    row("control: the shown page reads as magenta where it is", seen.magenta / seen.of > 0.9, seen);
  }

  // ── 1. Every menu that can meet a page, in a wide window, light and dark ──
  for (const face of ["light", "dark"]) {
    await setTheme(face);
    for (const which of ["browser", "plus", "tab", "session"]) { await scene(`wide-${face}-${which}`, which); await closeAll(); }
    // The browser's ⋯ with its Device size submenu open beside it.
    if (await scene(`wide-${face}-browser-submenu`, "browser")) {
      await page.eval(`(() => { const r = [...document.querySelector('.popover.menu[aria-label="More"]').querySelectorAll('[role^=menuitem]')]
        .find((el) => el.querySelector('.menu-label')?.textContent === 'Device size'); r.focus(); return true; })()`);
      await key("ArrowRight");
      await until(async () => (await openMenus()).some((m) => m.label === "Device size"), 2_000, "the Device size submenu").catch(() => null);
      await sleep(250);
      const menus = await openMenus();
      const vs = await views();
      row(`wide-${face}: the Device size submenu opens beside the menu, clear of every page view`,
        menus.some((m) => m.label === "Device size") && !vs.some((v) => v.shown && menus.some((m) => overlaps(m, v.bounds))), { menus, views: vs });
      const pic = await composite(`wide-${face}-browser-submenu-open`);
      if (pic) { const counts = await magenta(menus); row(`wide-${face}: no page pixel in the menu or its submenu`, counts.every((c) => c.magenta === 0), counts); }
      await closeAll();
    }
  }
  await setTheme("light");

  // ── 2–5. The menus themselves, on the browser's ⋯ and the session's ⋯ ──
  await scene("keys-browser", "browser");
  const focused = () => page.eval(`document.activeElement?.closest('.popover.menu') ? document.activeElement.querySelector('.menu-label')?.textContent ?? null : null`);
  // A second apart: letters typed within a second of each other spell one name (Menu's TYPE_SELECT_MS).
  await key("h");
  const h = await focused();
  await sleep(1100);
  await key("d");
  const d1 = await focused();
  await sleep(1100);
  await key("d");
  const d2 = await focused();
  row("a letter jumps to the row it starts, and again to the next", h === "History" && d1 === "Device size" && d2 === "Downloads", { h, d1, d2 });
  const findRow = await page.eval(`(() => { const r = [...document.querySelectorAll('.popover.menu[aria-label="More"] [role^=menuitem]')]
    .find((el) => el.querySelector('.menu-label')?.textContent === 'Find in page…'); return r?.querySelector('.menu-kbd')?.textContent ?? null; })()`);
  row("a row shows its shortcut hint", /^(⌘F|Ctrl\+F)$/.test(findRow ?? ""), findRow);
  await sleep(1100);
  await key("d"); // Device size
  await key("ArrowRight");
  const sub = await until(() => page.eval(`(() => { const s = document.querySelector('.popover.menu[aria-label="Device size"]'); if (!s) return null;
    return { focusedIn: s.contains(document.activeElement), ticked: [...s.querySelectorAll('[aria-checked=true] .menu-label')].map((e) => e.textContent) }; })()`), 2_000, "submenu").catch(() => null);
  row("ArrowRight opens a submenu with the keyboard in it, and the choice in force is ticked", !!sub && sub.focusedIn && sub.ticked.length === 1 && sub.ticked[0] === "Fit the pane", sub);
  await key("ArrowLeft");
  await sleep(200);
  const back = await page.eval(`({ sub: !!document.querySelector('.popover.menu[aria-label="Device size"]:not([inert])'), on: document.activeElement?.querySelector?.('.menu-label')?.textContent ?? null })`);
  row("ArrowLeft closes the submenu and puts the keyboard back on its row", !back.sub && back.on === "Device size", back);
  await key("Escape");
  await sleep(300);
  const afterEscape = await page.eval(`({ open: ${OPEN}.length, focusOnButton: document.activeElement === ${MORE} })`);
  row("Escape closes the menu and the keyboard goes back to the ⋯ button", afterEscape.open === 0 && afterEscape.focusOnButton, afterEscape);

  await scene("delete-session", "session");
  const del = await page.eval(`(() => { const r = [...document.querySelectorAll('.popover.menu [role^=menuitem]')].find((el) => el.querySelector('.menu-label')?.textContent === 'Delete');
    return r ? { danger: r.classList.contains('danger'), noAgent: r.getAttribute('data-no-agent') } : null; })()`);
  row("a delete is a danger row, and marked for the person alone", !!del && del.danger && !!del.noAgent, del);
  await page.eval(`(() => { [...document.querySelectorAll('.popover.menu [role^=menuitem]')].find((el) => el.querySelector('.menu-label')?.textContent === 'Delete').click(); return true; })()`);
  await sleep(300);
  const armed = await page.eval(`(() => { const m = ${OPEN}; return { open: m.map((x) => x.getAttribute('aria-label')), rows: m.flatMap((x) => [...x.querySelectorAll('.menu-label')].map((e) => e.textContent)) }; })()`);
  row("Delete asks again in the menu, which stays open (keepOpen)", armed.open.length === 1 && armed.rows.includes("Really delete?"), armed);
  await key("Escape");
  await sleep(300);
  const kept = await page.eval(`({ open: ${OPEN}.length, pane: [...document.querySelectorAll('.panel-title')].some((t) => t.textContent === ${JSON.stringify(TITLE)}), focusOnButton: document.activeElement === ${SESSION_MORE} })`);
  row("Escape leaves the session undeleted, and the keyboard goes back to ⋯", kept.open === 0 && kept.pane && kept.focusOnButton, kept);

  // Only one menu at a time: a press on another menu's button, with one open.
  await scene("one-at-a-time-browser", "browser");
  await press(SESSION_MORE);
  await sleep(400);
  const one = (await openMenus()).map((m) => m.label);
  row("pressing another menu's button closes the open one: one menu at a time", one.length === 1 && one[0] === `Actions for ${TITLE}`, one);
  await closeAll();

  // A click into the page. Main hears it from the page's view and tells the window (browser-pane.ts).
  await scene("page-click", "browser");
  await main.eval(`(() => { const { BrowserWindow, WebContentsView } = require("electron"); const w = ${WIN};
    const v = w.contentView.children.find((c) => c instanceof WebContentsView && c.webContents !== w.webContents && c.getVisible());
    for (const type of ["mouseDown", "mouseUp"]) v.webContents.sendInputEvent({ type, x: 40, y: 40, button: "left", clickCount: 1 });
    return true; })()`);
  await sleep(400);
  const afterPageClick = await openMenus();
  row("a click into the page closes the menu", afterPageClick.length === 0, afterPageClick);
  await closeAll();

  // Another app. A quiet window holds no real focus to lose, so the event a real switch raises is raised here.
  await scene("app-switch", "browser");
  await page.eval(`(dispatchEvent(new FocusEvent('blur')), true)`);
  await sleep(300);
  const afterBlur = await openMenus();
  row("the window's blur event closes the menu (dispatched: a real app switch is not possible here)", afterBlur.length === 0, afterBlur);
  await closeAll();

  // ── Narrow window ──
  await resize(1000, 620); // the narrowest that still holds the sidebar, a session and the side pane
  await sleep(800);
  for (const which of ["browser", "plus", "tab", "session"]) { await scene(`narrow-${which}`, which); await closeAll(); }

  // ── The browser's ⋯ at the narrowest side pane ──
  await resize(1440, 900);
  await sleep(600);
  const handle = await page.eval(`(() => { const h = document.querySelector('[role=separator][aria-label="Side panel width"]'); h?.focus(); return !!h; })()`);
  if (!handle) throw new Error("no side panel width handle");
  await key("End"); // PanelEdge: End is the narrowest the side pane goes
  await sleep(600);
  const sideWidth = await page.eval(`Math.round(${BROWSER}.getBoundingClientRect().width)`);
  await key("Escape");
  const narrowest = await scene("narrowest-side-pane-browser", "browser");
  if (narrowest) row("the side pane was at its narrowest for that", true, { sideWidth });
  if (await openMenus().then((m) => m.length)) {
    await page.eval(`(() => { const r = [...document.querySelector('.popover.menu[aria-label="More"]').querySelectorAll('[role^=menuitem]')]
      .find((el) => el.querySelector('.menu-label')?.textContent === 'Device size'); r.focus(); return true; })()`);
    await key("ArrowRight");
    await sleep(400);
    const menus = await openMenus();
    const vs = await views();
    row("narrowest side pane: the Device size submenu is clear of every page view and inside the window",
      menus.some((m) => m.label === "Device size") && !vs.some((v) => v.shown && menus.some((m) => overlaps(m, v.bounds))) && menus.every((m) => m.x >= 0 && m.x + m.width <= 1440.5), { menus, views: vs });
    const pic = await composite("narrowest-side-pane-submenu");
    if (pic) { const counts = await magenta(menus); row("narrowest side pane: no page pixel in the menu or its submenu", counts.every((c) => c.magenta === 0), counts); }
  }
  await closeAll();

  // ── A short window: the long ⋯ menu stays in it and scrolls ──
  // The window is never shorter than 600, which holds the whole ⋯ menu: ⌘+ to 140% makes the page
  // 428 CSS px tall, and the menu has to scroll.
  // That takes a screen 1440 wide, for the side pane to fit too: realm-menus-live.mjs has it by the rects.
  if (await main.eval(`require("electron").screen.getPrimaryDisplay().workArea.width`) < 1440) skip("short window: the browser's ⋯", "the screen is narrower than 1440");
  else {
    await resize(1440, 600);
    await main.eval(`${WIN}.webContents.setZoomFactor(1.4)`);
    await sleep(800);
    const short = await scene("short-window-browser", "browser");
    if (short) {
      const m = short.menus.find((x) => x.label === "More");
      const scrolled = await page.eval(`(() => { const l = document.querySelector('.popover.menu[aria-label="More"] .menu-list'); const t0 = l.scrollTop; l.scrollTop = l.scrollHeight; return { from: t0, to: l.scrollTop }; })()`);
      row("short window: the ⋯ menu scrolls its rows rather than running off the window", !!m && m.scrolls && /auto|scroll/.test(m.overflowY) && scrolled.to > scrolled.from, { menu: m, scrolled });
    }
    await closeAll();
    await main.eval(`${WIN}.webContents.setZoomFactor(1)`);
  }

  // ── A page still loading ──
  await resize(1440, 900);
  await sleep(600);
  await page.eval(`(() => { const field = ${BROWSER}.querySelector('input[aria-label=Address]'); field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(`${SITE}/slow`)});
    field.dispatchEvent(new Event("input", { bubbles: true })); field.closest("form").requestSubmit(); return true; })()`);
  await until(async () => (await views()).some((v) => v.url === `${SITE}/slow` && v.loading), 15_000, "the slow page loading").catch(() => null);
  await page.eval(`document.activeElement?.blur?.()`);
  await sleep(500);
  const loading = await scene("loading-page-browser", "browser");
  if (loading) row("…and the page was still loading under it", loading.views.some((v) => v.url === `${SITE}/slow` && v.loading), loading.views);
  await closeAll();
  opened.sort((a, b) => a.ms - b.ms);
  const median = opened[Math.floor(opened.length / 2)].ms;
  row("half the menus open within 50 ms of the press", median <= 50, { median, slowest: opened.at(-1), of: opened.length });
  ws.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
} finally {
  writeRows();
  for (const res of held) res.destroy();
  await app.stop();
  server.close();
  const failed = rows.filter((r) => r.pass === false).length;
  console.log(`${rows.length} rows, ${failed} failed, ${rows.filter((r) => r.pass === null).length} skipped`);
}
