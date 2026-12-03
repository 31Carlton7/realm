/**
 * Live check for the quick chat panel hung at the top centre of the main display, Cluely-style (run
 * with: node apps/desktop/scripts/quick-chat-panel-notch-live.mjs; `pnpm build` first). The BUILT app
 * on a scratch home, with the scripted agent: nothing is billed.
 *
 * Rows, in `rows.txt` under LIVE_OUT_DIR:
 *
 *   place     the window opens centred on the main display's own bounds, its pill hanging from the top
 *   grown     one exchange grows the window DOWN from the pill, the top edge held
 *   expanded  expand shows the card under the pill
 *   level     the panel is content-protected, and over the menu bar's level
 *   picture   each state over a light and a dark backdrop: the panel's own page (capturePage) and the
 *             whole display. The display shot needs the panel visible to the capture, so content
 *             protection is switched off for it from here, through main's eval, and back on at once.
 *             That switch, and the opacity quiet mode takes off for the capture, are this script's alone: no shipped code has it.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { noCalendar } from "./quick-chat-panel/no-calendar.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/quick-chat-panel-notch");
const QUESTION = "What is 2+2?";
const ANSWER = "2 + 2 = 4. Adding two and two gives four: count two, then two more, and you land on four. It is also the product of two and two.";
const CHORD = "mod+ctrl+alt+shift+f19";
const js = (v) => JSON.stringify(v);
const rows = [];
const row = (group, name, value, ok) => {
  if (ok === false) process.exitCode = 1;
  rows.push({ group, name, value, ok });
  console.log(`${ok === undefined ? "    " : ok ? "PASS" : "FAIL"} ${group.padEnd(9)} ${name}  ${js(value)}`);
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const tools = fs.mkdtempSync(path.join(os.tmpdir(), "realm-panel-notch-tools-"));
const scriptFile = path.join(tools, "fake-script.json");
fs.writeFileSync(scriptFile, js([{ on: QUESTION, emit: [{ kind: "text", text: ANSWER }] }]));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "realm-panel-notch-home-"));
const calendar = noCalendar();

let web = null;
let app = null;
let api = null;
const watchdog = setTimeout(async () => {
  console.error("FAIL watchdog: the check ran for four minutes");
  await app?.stop().catch(() => {});
  web?.kill();
  process.exit(9);
}, 240_000);

const panelOf = `require("electron").BrowserWindow.getAllWindows().find((w) => !w.isResizable())`;
const panelVisible = () => app.main.eval(`${panelOf}?.isVisible() === true`);
const bounds = () => app.main.eval(`${panelOf}.getBounds()`);
const press = () => app.main.eval(`globalThis.__quickChatChord.press(); true`);
const openPanel = async () => { if (!(await panelVisible())) await press(); await until(panelVisible, 10_000, "the panel to open"); };

async function attachPanel() {
  return until(async () => {
    for (const t of (await app.targets()).filter((x) => x.type === "page")) {
      const c = await cdp(t.webSocketDebuggerUrl);
      if (await c.eval(`window.realm?.surface === "quick-chat"`).catch(() => false)) { await c.send("Runtime.enable"); return c; }
      c.close();
    }
    return null;
  }, 20_000, "the panel's page");
}

const WALLPAPER = {
  light: `<body style="margin:0;height:100vh;background:linear-gradient(160deg,#f7efe0,#d6e6f7 55%,#f3d9e4);font:15px -apple-system;color:#333">
    <div style="position:absolute;top:70px;left:8%;width:84%">${"<p style='height:12px;background:#0002;border-radius:6px;margin:18px 0;width:"+"%'></p>".replace("%","")}</div>
    <div style="position:absolute;top:120px;left:10%;right:10%;font-size:22px;line-height:1.6;color:#222">Quarterly review — roadmap, hiring plan and the launch checklist for the spring release. ${"Lorem ipsum dolor sit amet, consectetur adipiscing elit. ".repeat(12)}</div></body>`,
  dark: `<body style="margin:0;height:100vh;background:radial-gradient(circle at 30% 20%,#3a2a6b,#0b1020 60%,#05070d);font:15px -apple-system;color:#ddd">
    <div style="position:absolute;top:120px;left:10%;right:10%;font-size:22px;line-height:1.6;color:#d8dcff">function render(state) { return state.items.map(draw); } ${"const value = compute(input) + offset; ".repeat(14)}</div></body>`,
};
async function wallpaper(kind) {
  await app.main.eval(`(async () => {
    const { BrowserWindow, screen } = require("electron");
    let w = globalThis.__wallpaper;
    if (!w || w.isDestroyed()) {
      const b = screen.getPrimaryDisplay().bounds;
      w = globalThis.__wallpaper = new BrowserWindow({ ...b, frame: false, show: false, focusable: false, hasShadow: false, skipTaskbar: true, webPreferences: { sandbox: true } });
      w.setContentProtection(false);
      // Over the user's windows, under the panel's screen-saver level.
      w.setAlwaysOnTop(true, "pop-up-menu");
    }
    await w.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(${js(WALLPAPER[kind])}));
    w.setOpacity(1); w.showInactive(); w.setOpacity(1); w.setAlwaysOnTop(true, "pop-up-menu"); return true; })()`);
  await sleep(500);
}

const display = () => app.main.eval(`(() => { const d = require("electron").screen.getPrimaryDisplay();
  return { bounds: d.bounds, workArea: d.workArea, scaleFactor: d.scaleFactor, menuBar: d.workArea.y - d.bounds.y }; })()`);

async function shoot(state, kind) {
  await wallpaper(kind);
  await sleep(500);
  const b = await bounds();
  const d = await display();
  const stem = path.join(OUT_DIR, `${state}-${kind}`);
  // The panel's own page, with its transparent corners laid over nothing.
  const { data } = await page.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false, clip: { x: 0, y: 0, width: b.width, height: b.height, scale: 2 } });
  fs.writeFileSync(`${stem}-page.png`, Buffer.from(data, "base64"));
  // The display, with protection off for the one capture.
  await openPanel();
  await app.main.eval(`${panelOf}.setOpacity(1); ${panelOf}.setContentProtection(false); true`);
  await sleep(300);
  const seen = { visible: await panelVisible(), bounds: await bounds(), env: await app.main.eval(`({ quiet: process.env.REALM_QUIET_WINDOWS, agent: process.env.REALM_AGENT_SHELL, panelOpacity: ${panelOf}.getOpacity(), wall: globalThis.__wallpaper && { v: globalThis.__wallpaper.isVisible(), o: globalThis.__wallpaper.getOpacity(), b: globalThis.__wallpaper.getBounds() } })`) };
  fs.appendFileSync(path.join(OUT_DIR, "capture-log.txt"), `${state} ${kind} ${js(seen)}\n`);
  execFileSync("/usr/sbin/screencapture", ["-x", "-D", "1", `${stem}-screen.png`]);
  await app.main.eval(`${panelOf}.setContentProtection(true); ${panelOf}.setOpacity(1 / 255); true`);
  // The same display with it back on: the panel must be gone from this one.
  if (state === "1-pill") { execFileSync("/usr/sbin/screencapture", ["-x", "-D", "1", `${stem}-screen-protected.png`]); }
  const s = d.scaleFactor;
  const x = Math.max(0, Math.round((b.x - 120) * s)), w = Math.round((b.width + 240) * s), h = Math.round((b.height + 80) * s);
  execFileSync("/usr/bin/sips", ["-c", String(h), String(w), "--cropOffset", "0", String(x), `${stem}-screen.png`, "--out", `${stem}-crop.png`], { stdio: "ignore" });
  return { b, d };
}

let page = null;
try {
  const httpPort = await freePort();
  web = spawn("python3", ["-m", "http.server", String(httpPort), "--bind", "127.0.0.1"], { cwd: path.join(desktopRoot, "out/renderer"), stdio: "ignore" });
  const rendererUrl = `http://127.0.0.1:${httpPort}/index.html`;
  await until(() => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");
  app = await launchLiveApp({ name: "quick-chat-panel-notch", inspect: true, rendererUrl,
    env: { ...calendar.env, HOME: home, REALM_FAKE_SCRIPT: scriptFile, REALM_FAKE_STANDS_IN: "claude", REALM_REAL_LIVE_ANSWERS: "" } });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const profile = (await api.call("profiles.list", {}))[0];
  const space = await api.call("spaces.create", { profileId: profile.id, name: "Stub space" });
  await api.call("settings.set", { key: "ui.activeSpaceId", value: space.id });
  await api.call("settings.set", { key: "quickChatModel", value: { agentKind: "claude", model: "claude-haiku-5-5" } });
  await api.call("settings.set", { key: "keys.assistantChords", value: true });
  await until(() => app.main.eval(`require("electron").BrowserWindow.getAllWindows().some((w) => w.isResizable() && !w.webContents.isLoading())`), 30_000, "the window's first load");
  await app.main.eval(`(() => { const { globalShortcut } = require("electron");
    const register = globalShortcut.register;
    globalShortcut.register = (accelerator, cb) => { globalThis.__quickChatChord = { press: cb }; return register(accelerator, cb); }; return true; })()`);
  await app.page.eval(`window.realm.quickChatPanel.setShortcut(${js(CHORD)})`);
  await openPanel();
  page = await attachPanel();
  await until(() => page.eval(`!!document.querySelector(".quick-chat .composer-input")`), 20_000, "the panel's prompter");
  await sleep(1000);

  const d = await display();
  const b0 = await bounds();
  const level = await app.main.eval(`(() => { const w = ${panelOf}; return { alwaysOnTop: w.isAlwaysOnTop(), focusable: w.isFocusable() }; })()`);
  row("place", "centred on the main display's bounds, hanging from the top", { window: b0, display: d },
    Math.abs(b0.x + b0.width / 2 - (d.bounds.x + d.bounds.width / 2)) <= 1 && b0.y >= d.bounds.y && b0.y <= d.bounds.y + d.menuBar + 4 && b0.width === 472);
  row("level", "always on top (screen-saver level, over the menu bar)", level, level.alwaysOnTop);
  const keys = await page.eval(`[...document.querySelectorAll(".quick-chat-hint")].map((e) => e.textContent)`);
  row("hints", "keycaps beside the actions", keys, keys.length === 2);
  const geo0 = await page.eval(`(() => { const r = document.querySelector(".quick-chat-foot .composer").getBoundingClientRect(); return { top: r.top, height: r.height, width: r.width, material: document.documentElement.dataset.mode }; })()`);
  row("place", "the pill is 40 tall, flush under the window's top", geo0, geo0.top === 0 && geo0.height === 40 && geo0.material === "dark");
  await shoot("1-pill", "light"); await shoot("1-pill", "dark");

  await page.eval(`(() => { const el = document.querySelector(".quick-chat .composer-input");
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, ${js(QUESTION)});
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); return true; })()`);
  await until(() => page.eval(`document.querySelector(".quick-chat-answer")?.innerText.includes("2 + 2 = 4") ?? false`), 30_000, "the scripted answer");
  await sleep(800);
  const grown = await bounds();
  row("grown", "the window grew downward, its top and x held", { before: b0, after: grown }, grown.y === b0.y && grown.x === b0.x && grown.height > b0.height);
  await shoot("2-answer", "light"); await shoot("2-answer", "dark");

  await page.eval(`document.querySelector('.quick-chat-tools [aria-label="Show the whole chat"]')?.click(); true`);
  await until(() => page.eval(`!!document.querySelector(".quick-chat[data-expanded] .quick-chat-card")`), 10_000, "the whole chat");
  await sleep(800);
  const exp = await bounds();
  const order = await page.eval(`(() => { const c = document.querySelector(".quick-chat-card").getBoundingClientRect(), f = document.querySelector(".quick-chat-foot").getBoundingClientRect(); return { pillBottom: f.bottom, cardTop: c.top }; })()`);
  row("expanded", "the card drops under the pill, 8 pt below", { bounds: exp, order }, exp.y === b0.y && order.cardTop - order.pillBottom === 8);
  await shoot("3-card", "light"); await shoot("3-card", "dark");

  await page.eval(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); true`);
  const hidden = await until(async () => !(await panelVisible()), 5000, "Escape to put it away").then(() => true, () => false);
  row("away", "Escape puts it away", { hidden }, hidden);
  page.close();
} catch (err) {
  process.exitCode = 1;
  console.error(`FAIL ${err.stack ?? err}`);
} finally {
  fs.writeFileSync(path.join(OUT_DIR, "rows.txt"), rows.map((r) => `${r.ok === undefined ? "    " : r.ok ? "PASS" : "FAIL"} ${r.group.padEnd(9)} ${r.name}  ${js(r.value)}`).join("\n") + "\n");
  await app?.main.eval(`globalThis.__wallpaper?.destroy(); true`).catch(() => {});
  await app?.page.eval(`window.realm.quickChatPanel.setShortcut(null)`).catch(() => {});
  api?.close();
  await app?.stop();
  calendar.remove();
  fs.rmSync(tools, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
  web?.kill();
  clearTimeout(watchdog);
}
process.exit(process.exitCode ?? 0);
