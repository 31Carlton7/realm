/**
 * Live check and captures for the Team list's header and rows (3.1): the header's ··· menu (Add a
 * teammate, Edit teammate ›, Team settings) and a ··· on each teammate's row that opens the row's
 * right-click menu.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/team-header-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, a space with three stub
 * teammates (the Lead, Nova, Iris), and the owner's two looks (One light, Rosé Pine dark). Per look it
 * shoots the column at rest, the header, its menu, the Edit teammate submenu, a hovered row with its
 * ···, the row's ··· menu and the edit sheet opened from it. Run with LIVE_TAG=before on a build of
 * main: the header is a + and a row has no ···, so only what exists is shot and nothing is checked.
 *
 * A fourth teammate, Sage, waits on a permission (the scripted agent's turn), so its row carries the
 * amber needs-you dot: shot at rest and under the pointer, and the dot's visibility read.
 *
 * Menus are the OS's by default, as in the owner's build, and an OS menu cannot be seen from a hidden
 * window: the script replaces main's `menu:popup` handler with one that records the rows and the point
 * the renderer asked for, and checks where that point sits against the sidebar. LIVE_HTML_MENUS=1 draws
 * the app's own menus instead and drives them (the Edit teammate submenu, the sheets).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const TAG = process.env.LIVE_TAG ?? "after";
const BEFORE = TAG === "before";
const HTML_MENUS = process.env.LIVE_HTML_MENUS === "1";
/** The page zoom the run is held at (webContents.setZoomFactor). Off 1 it checks the OS menus' points only and takes no shots. */
const ZOOM = Number(process.env.LIVE_ZOOM ?? 1);
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-team-header-live");
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && !BEFORE) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `results-${TAG}.json`), JSON.stringify(rows, null, 2));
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

/** The owner's look (ui.* keys as his realm.db holds them), applied once and followed by one reload. */
const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" },
};

const W = 1440, H = 900;
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-team-header-home-"));
const scriptFile = path.join(fakeHome, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify([
  { on: "SAGE needs you", emit: [{ kind: "tool", name: "Bash", needsPermission: true, input: { command: "make deploy" }, result: "deployed" }] },
]));
const app = await launchLiveApp({
  name: "team-header", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile, ...(HTML_MENUS ? { REALM_HTML_MENUS: "1" } : {}) },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada");
  document.querySelectorAll(".hero-greeting em").forEach((e) => { e.textContent = "Ada"; });
  return true; })()`);

/** A capture of `clip` (or the window), the root painted a plain ground because the material is not in the DOM. */
async function shot(file, clip) {
  if (ZOOM !== 1) return;
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  await app.screenshot(path.join(OUT, `${TAG}-${file}.png`), clip);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${TAG}-${file}`);
}
/** A capture of a row under the pointer. Any capture drops the real :hover (the page is resized to take it), so the row is also held in :hover through the inspector for the length of the shot. */
async function hoverShot(file, name, measure = async () => null, clip) {
  await hoverRow(name);
  await sleep(500);
  await ev(`(() => { const t = [...document.querySelectorAll('.sb-teammate')].find((e) => e.textContent.includes(${JSON.stringify(name)})); t.setAttribute('data-live-hover', ''); return true; })()`);
  await page.send("DOM.enable", {});
  await page.send("CSS.enable", {});
  const { root } = await page.send("DOM.getDocument", { depth: 0 });
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "[data-live-hover]" });
  await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
  await sleep(500);
  const seen = await measure();
  await shot(file, clip);
  await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
  await ev(`(() => { document.querySelector('[data-live-hover]')?.removeAttribute('data-live-hover'); return true; })()`);
  return seen;
}
const COLUMN = { x: 0, y: 0, width: 700, height: 560, scale: 2 };

const centre = (selector, text = "") => ev(`(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}) || e.getAttribute("aria-label")?.startsWith(${JSON.stringify(text)}));
  if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
const pointerTo = async (at) => {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x - 6, y: at.y });
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await sleep(120);
};
async function clickAt(at, button = "left") {
  await pointerTo(at);
  await sleep(250);
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button, clickCount: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button, clickCount: 1 });
}
/** A window that is never focused repaints on its own time: move until the row reports :hover. */
const hoverRow = async (name) => {
  for (let i = 0; i < 10; i++) {
    await pointerTo(await rowCentre(name));
    await sleep(300);
    if (await ev(`[...document.querySelectorAll('.sb-teammate')].some((t) => t.matches(':hover') && t.textContent.includes(${JSON.stringify(name)}))`)) return;
  }
  throw new Error(`the pointer never hovered ${name}`);
};
const key = async (k, code, vk) => {
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
};
const closeMenus = async () => {
  for (let i = 0; i < 4 && await ev(`!!document.querySelector('.menu')`); i++) { await key("Escape", "Escape", 27); await sleep(250); }
};
const closeSheet = async () => {
  for (let i = 0; i < 3 && await ev(`!!document.querySelector('[role="dialog"]')`); i++) { await key("Escape", "Escape", 27); await sleep(300); }
  await until(() => ev(`!document.querySelector('[role="dialog"]')`), 5_000, "the sheet gone");
  await sleep(700);
  await ev(`(() => { document.activeElement?.blur?.(); return true; })()`);
};
const menuLabels = (sel) => ev(`[...document.querySelectorAll(${JSON.stringify(sel)})].map((r) => r.querySelector(".menu-label, .list-row-label")?.textContent ?? r.textContent.trim())`);
const headButton = () => centre(".sb-team .sb-section-head > .icon-btn", "");
/** What NSMenu.size gives each menu's rows (menu-width.swift and menu-width-json.swift, which build the same rows and never show them; the pane bar is the teammate chat's). Main scales the point by the page zoom and the OS draws at its own size, so a menu ends at the point times the zoom, plus its width. */
const NSMENU = { header: 184, teammate: 120, panel: 234 };
const menuEnds = (asked, width) => asked.at.x * ZOOM + width;
/** Whether the OS menu's right edge sits on the control's, to a few points. */
const endsAtControl = (asked, width, btn) => Math.abs(menuEnds(asked, width) - btn.right * ZOOM) <= 8 && asked.at.x < btn.left;
const rowCentre = (name) => centre(".sb-teammate .item-row", name);

let api;
try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const make = (input) => api.call("teammates.create", { spaceId: space.id, agentKind: "claude", brief: "", ...input });
  await make({ name: "Lead", lead: true, icon: { shape: "circle", color: "graphite" } });
  await make({ name: "Nova", handle: "nova", brief: "Owns the architecture.", icon: { shape: "hexagon", color: "blue" } });
  await make({ name: "Iris", handle: "iris", brief: "Designs the icon set.", icon: { shape: "flower", color: "pink" } });
  const sage = await make({ name: "Sage", handle: "sage", brief: "Ships the releases.", icon: { shape: "squircle", color: "green" } });
  await api.call("teammates.message", { id: sage.id, text: "SAGE needs you" });
  await until(async () => (await api.call("teammates.get", { id: sage.id })).state === "needs-you", 30_000, "Sage waiting on a permission");
  for (const [k, v] of Object.entries(LOOK)) await api.call("settings.set", { key: k, value: v });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.sb-teammate')`), 30_000, "the team after reload");
  const dress = async () => {
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
    await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
      new MutationObserver(() => r.hasAttribute("data-window-inactive") && r.removeAttribute("data-window-inactive")).observe(r, { attributes: true }); return true; })()`);
  };
  await dress();
  await ev(`(() => { window.realm?.motion?.set?.("off"); return true; })()`);
  await sleep(1500);
  if (!HTML_MENUS) {
    await main.eval(`(() => { const { ipcMain } = require("electron"); globalThis.__popups = [];
      ipcMain.removeHandler("menu:popup");
      ipcMain.handle("menu:popup", (_e, items, at) => { globalThis.__popups.push({ rows: items.map((i) => i.label ?? "-"), shape: items.map((i) => ({ title: i.label ?? null, key: i.accelerator ?? null, icon: !!i.icon, sub: !!i.submenu })), at, zoom: _e.sender.getZoomFactor() }); return null; });
      return true; })()`);
  }
  if (ZOOM !== 1) {
    await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].webContents.setZoomFactor(${ZOOM})`);
    await sleep(800);
    row(`the page is held at zoom ${ZOOM}`, await ev(`window.realm.zoomFactor()`) === ZOOM, {});
  }
  const popups = () => main.eval(`JSON.stringify(globalThis.__popups)`).then((v) => (typeof v === "string" ? JSON.parse(v) : v));

  for (const mode of ZOOM === 1 ? ["light", "dark"] : ["light"]) {
    const L = `${mode}-${mode === "light" ? "one" : "rosepine"}`;
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await sleep(1000);

    // At rest, then the pointer on the team's header.
    await pointerTo({ x: 700, y: 700 });
    await sleep(300);
    await shot(`${L}-1-column`, COLUMN);

    // A teammate that needs you: its amber dot at rest, and under the pointer beside the ···.
    const sageRow = () => ev(`(() => { const t = [...document.querySelectorAll('.sb-teammate')].find((e) => e.textContent.includes('Sage')); const r = t.getBoundingClientRect();
      const dot = t.querySelector('.item-trail .item-status[data-status="waiting_permission"]'); const d = dot?.getBoundingClientRect();
      const trail = dot?.closest('.item-trail'); const act = t.querySelector('.item-actions');
      return { y: r.y, height: r.height, dot: dot ? { shown: !!d.width && getComputedStyle(trail).display !== 'none', x: d.x, w: d.width, colour: getComputedStyle(dot).backgroundColor } : null,
        actions: act ? getComputedStyle(act).opacity : null }; })()`);
    const atRest = await sageRow();
    await shot(`${L}-1b-needs-you-rest`, { x: 56, y: atRest.y - 8, width: 280, height: atRest.height + 16, scale: 4 });
    const hovered = await hoverShot(`${L}-1c-needs-you-hover`, "Sage", sageRow, { x: 56, y: atRest.y - 8, width: 280, height: atRest.height + 16, scale: 4 });
    row(`${mode}: a teammate that needs you wears the amber dot at rest`, !!atRest.dot?.shown, atRest);
    if (!BEFORE) row(`${mode}: ...and keeps it under the pointer, beside its ···`, !!hovered.dot?.shown && hovered.actions === "1", hovered);
    await pointerTo({ x: 700, y: 700 });
    await sleep(300);
    for (let i = 0; i < 10; i++) {
      await pointerTo(await headButton());
      await sleep(300);
      if (await ev(`document.querySelector('.sb-team .sb-section-head').matches(':hover')`)) break;
    }
    await shot(`${L}-2-header`, COLUMN);

    const sidebar = await ev(`(() => { const r = document.querySelector('.sidebar-slide')?.getBoundingClientRect(); return r ? { left: r.left, right: r.right } : null; })()`);
    if (!BEFORE && !HTML_MENUS) {
      // The OS menu: read the point the renderer asked main to open it at, against the sidebar's edge.
      await clickAt(await headButton());
      await until(async () => (await popups()).length >= 1, 5_000, "the header's menu asked of main");
      const [asked] = await popups();
      const btnRect = await ev(`(() => { const r = document.querySelector('.sb-team .sb-section-head > .icon-btn').getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom }; })()`);
      row(`${mode}: the header's OS menu is asked for the three rows`, JSON.stringify(asked.rows) === JSON.stringify(["Add a teammate", "Edit teammate", "Team settings"]), asked.rows);
      row(`${mode}: the header's OS menu ends at the control's right edge, at zoom ${ZOOM} (point, button, zoom, NSMenu width)`, endsAtControl(asked, NSMENU.header, btnRect), { at: asked.at, btnRect, zoom: asked.zoom, width: NSMENU.header, ends: menuEnds(asked, NSMENU.header) });
      await main.eval(`(() => { globalThis.__popups = []; return true; })()`);
      await closeMenus();
    } else if (!BEFORE) {
      const btn = await ev(`(() => { const b = document.querySelector('.sb-team .sb-section-head > .icon-btn'); return { label: b.getAttribute('aria-label'), popup: b.getAttribute('aria-haspopup') }; })()`);
      row(`${mode}: the header button is a menu button named Team options`, btn.label === "Team options" && btn.popup === "menu", btn);
      await clickAt(await headButton());
      await until(() => ev(`!!document.querySelector('.menu[role="menu"]')`), 5_000, "the header menu");
      await sleep(250);
      const head = await menuLabels('.menu[role="menu"] [role="menuitem"]');
      row(`${mode}: the header menu is Add a teammate, Edit teammate, Team settings`, JSON.stringify(head) === JSON.stringify(["Add a teammate", "Edit teammate", "Team settings"]), head);
      await shot(`${L}-3-header-menu`, COLUMN);
      await pointerTo(await centre('.menu [role="menuitem"]', "Edit teammate"));
      await until(() => ev(`!!document.querySelector('.menu[aria-label="Edit teammate"]')`), 5_000, "the Edit teammate submenu");
      await until(() => ev(`document.querySelectorAll('.menu[aria-label="Edit teammate"] [role="menuitem"]').length >= 3`), 5_000, "the submenu's rows");
      await sleep(250);
      const who = await menuLabels('.menu[aria-label="Edit teammate"] [role="menuitem"]');
      row(`${mode}: Edit teammate lists the whole team`, JSON.stringify(who) === JSON.stringify(["Lead", "Nova", "Iris"]), who);
      await shot(`${L}-4-edit-submenu`, COLUMN);
      await clickAt(await centre('.menu[aria-label="Edit teammate"] [role="menuitem"]', "Iris"));
      await until(() => ev(`[...document.querySelectorAll('[role="dialog"]')].some((d) => d.textContent.includes("Edit Iris"))`), 5_000, "Iris's edit sheet from the header");
      row(`${mode}: choosing a teammate opens its edit sheet`, true, {});
      await closeSheet();
      await closeMenus();
    } else {
      await clickAt(await headButton());
      await sleep(400);
      await shot(`${L}-3-header-click`);
      await closeSheet();
      await closeMenus();
    }

    // A row under the pointer.
    await pointerTo({ x: 700, y: 700 });
    await sleep(300);
    const rest = await ev(`(() => { const t = document.querySelectorAll('.sb-teammate')[1]; const title = t.querySelector('.item-title').getBoundingClientRect();
      const act = t.querySelector('.item-actions'); return { left: title.left, actions: act ? getComputedStyle(act).opacity : null }; })()`);
    const novaRow = () => ev(`(() => { const t = document.querySelectorAll('.sb-teammate')[1]; const title = t.querySelector('.item-title').getBoundingClientRect();
      const act = t.querySelector('.item-actions'); const b = act.querySelector('.item-act').getBoundingClientRect();
      return { left: title.left, actions: getComputedStyle(act).opacity, buttonW: b.width, buttonH: b.height }; })()`);
    const hot = await hoverShot(`${L}-5-row-hover`, "Nova", BEFORE ? async () => null : novaRow, COLUMN);
    if (!BEFORE) {
      row(`${mode}: the row's ··· is hidden at rest and shows under the pointer`, rest.actions === "0" && hot.actions === "1", { rest, hot });
      row(`${mode}: the row's text does not move when the ··· appears`, Math.abs(rest.left - hot.left) < 0.5, { rest, hot });

      // The ··· of the row under the pointer (the second row is Nova's).
      const dots = await ev(`(() => { const b = document.querySelectorAll('.sb-teammate')[1].querySelector('.item-act'); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      await hoverRow("Nova");
      if (!HTML_MENUS) {
        const under = await ev(`(() => { const e = document.elementFromPoint(${dots.x}, ${dots.y}); return { cls: e?.className?.toString?.() ?? null, tag: e?.tagName ?? null, hovered: !!document.querySelectorAll('.sb-teammate')[1].matches(':hover') }; })()`);
        console.log("UNDER", JSON.stringify({ dots, under }));
        await clickAt(dots);
        await until(async () => (await popups()).length >= 1, 5_000, "the row's menu asked of main");
        const [asked] = await popups();
        const btnRect = await ev(`(() => { const r = document.querySelectorAll('.sb-teammate')[1].querySelector('.item-act').getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom }; })()`);
        row(`${mode}: the row's OS menu holds the same rows as its right-click`, asked.rows.length > 3, asked.rows);
        row(`${mode}: the row's OS menu ends at the control's right edge, at zoom ${ZOOM} (point, button, zoom, NSMenu width)`, endsAtControl(asked, NSMENU.teammate, btnRect), { at: asked.at, btnRect, zoom: asked.zoom, width: NSMENU.teammate, ends: menuEnds(asked, NSMENU.teammate) });
        await main.eval(`(() => { globalThis.__popups = []; return true; })()`);
        await closeMenus();
        continue;
      }
      await clickAt(dots);
      await until(() => ev(`!!document.querySelector('.menu[aria-label="Nova"]')`), 5_000, "the row's ··· menu");
      await sleep(250);
      const byDots = await menuLabels('.menu[aria-label="Nova"] [role="menuitem"]');
      await shot(`${L}-6-row-menu`, COLUMN);
      await closeMenus();
      const at = await rowCentre("Nova");
      await clickAt(at, "right");
      await until(() => ev(`!!document.querySelector('.menu[aria-label="Nova"]')`), 5_000, "the right-click menu");
      await sleep(250);
      const byRight = await menuLabels('.menu[aria-label="Nova"] [role="menuitem"]');
      row(`${mode}: the row's ··· and its right-click hold the same items in the same order`, JSON.stringify(byDots) === JSON.stringify(byRight) && byDots.length > 0, { byDots, byRight });
      await closeMenus();
      await hoverRow("Nova");
      await clickAt(dots);
      await until(() => ev(`!!document.querySelector('.menu[aria-label="Nova"]')`), 5_000, "the ··· menu again");
      const noChat = await ev(`!document.querySelector('.sb-teammate[data-active]')`);
      row(`${mode}: opening the ··· does not open the chat`, noChat, { noChat });
      await clickAt(await centre('.menu[aria-label="Nova"] [role="menuitem"]', "Edit"));
      await until(() => ev(`[...document.querySelectorAll('[role="dialog"]')].some((d) => d.textContent.includes("Edit Nova"))`), 5_000, "Nova's edit sheet");
      await sleep(400);
      await shot(`${L}-7-edit-sheet`);
      await closeSheet();
      await closeMenus();
    } else {
      await clickAt(await rowCentre("Nova"), "right");
      await until(() => ev(`!!document.querySelector('.menu[aria-label="Nova"]')`), 5_000, "the right-click menu");
      await sleep(250);
      await shot(`${L}-6-row-menu`, COLUMN);
      await clickAt(await centre('.menu[aria-label="Nova"] [role="menuitem"]', "Edit"));
      await until(() => ev(`[...document.querySelectorAll('[role="dialog"]')].some((d) => d.textContent.includes("Edit Nova"))`), 5_000, "Nova's edit sheet");
      await sleep(400);
      await shot(`${L}-7-edit-sheet`);
      await closeSheet();
      await closeMenus();
    }
  }

  if (!BEFORE) {
    // A click on the row, away from its ···, opens the chat.
    await pointerTo({ x: 700, y: 700 });
    const at = await rowCentre("Nova");
    await clickAt({ x: at.x - 40, y: at.y });
    await until(() => ev(`!!document.querySelector('.sb-teammate[data-active]')`), 8_000, "the chat on a row click");
    row("a click on the row opens its chat", true, {});
    if (!HTML_MENUS) {
      // The ··· on the chat's pane bar: rows with shortcuts, the width the first fix missed by 40 points.
      await main.eval(`(() => { globalThis.__popups = []; return true; })()`);
      await pointerTo({ x: 700, y: 700 });
      await until(() => centre('button[aria-label^="Pane menu for"]', ""), 8_000, "the pane bar's ···");
      const dots = await centre('button[aria-label^="Pane menu for"]', "");
      await clickAt(dots);
      await until(async () => (await popups()).length >= 1, 5_000, "the pane bar's menu asked of main");
      const [asked] = await popups();
      fs.writeFileSync(path.join(OUT, "panel-rows.json"), JSON.stringify(asked.shape));
      const btnRect = await ev(`(() => { const r = document.querySelector('button[aria-label^="Pane menu for"]').getBoundingClientRect(); return { left: r.left, right: r.right, bottom: r.bottom }; })()`);
      row(`the pane bar's OS menu ends at the control's right edge, at zoom ${ZOOM} (point, button, zoom, NSMenu width)`, endsAtControl(asked, NSMENU.panel, btnRect), { rows: asked.rows, at: asked.at, btnRect, zoom: asked.zoom, width: NSMENU.panel, ends: menuEnds(asked, NSMENU.panel) });
    }
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
