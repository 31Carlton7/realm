/**
 * Live check for the meeting assistant hung at the top centre of the main display, Cluely-style, and
 * for the ordinary quick chat staying where it was (run
 * with: node apps/desktop/scripts/quick-chat-panel-notch-live.mjs; `pnpm build` first). The BUILT app
 * on a scratch home, with the scripted agent: nothing is billed.
 *
 * Rows, in `rows.txt` under LIVE_OUT_DIR:
 *
 *   chat      the quick chat opens at the bottom right of the work area, as before, with no assistant look
 *   place     the assistant moves the window to the display's top centre, its pill hanging from the top
 *   card      the card drops under the pill, titled "Meeting assistant"
 *   back      the chat returns to its own place
 *   level     the panel is content-protected, and over the menu bar's level
 *   material  VARIANTS=1: the assistant's card over the light page in each candidate material, with the
 *             contrast of white type on it and how much of the page shows through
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
import { prompter } from "./lib/prompter.mjs";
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
  if (state !== "") { execFileSync("/usr/sbin/screencapture", ["-x", "-D", "1", `${stem}-screen-protected.png`]); }
  const s = d.scaleFactor;
  const x = Math.max(0, Math.round((b.x - 120) * s)), w = Math.round((b.width + 240) * s), h = Math.round((b.height + 80) * s);
  const y = Math.max(0, Math.round((b.y - 40) * s));
  execFileSync("/usr/bin/sips", ["-c", String(h), String(w), "--cropOffset", String(y), String(x), `${stem}-screen.png`, "--out", `${stem}-crop.png`], { stdio: "ignore" });
  fs.writeFileSync(`${stem}-rect.json`, js({ b, s, x, y }));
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
  await until(() => page.eval(`${prompter(".quick-chat").present()}`), 20_000, "the panel's prompter");
  await sleep(1000);

  const d = await display();
  const wa = d.workArea;
  // Chat mode: the quick chat as it was, bottom right of the work area.
  const chat0 = await bounds();
  const chatLook = await page.eval(`({ assistant: document.documentElement.hasAttribute("data-assistant"), mode: document.documentElement.dataset.mode, title: document.querySelector(".quick-chat-title")?.textContent ?? null, hints: document.querySelectorAll(".quick-chat-hint").length })`);
  row("chat", "the quick chat opens at the bottom right, with no assistant look", { bounds: chat0, workArea: wa, ...chatLook },
    !chatLook.assistant && chatLook.hints === 0 && chat0.x + chat0.width <= wa.x + wa.width && chat0.y + chat0.height <= wa.y + wa.height && chat0.x + chat0.width >= wa.x + wa.width - 40 && chat0.width === 362);
  const level = await app.main.eval(`(() => { const w = ${panelOf}; return { alwaysOnTop: w.isAlwaysOnTop(), focusable: w.isFocusable() }; })()`);
  row("level", "always on top (screen-saver level, over the menu bar)", level, level.alwaysOnTop);
  await shoot("0-chat", "light"); await shoot("0-chat", "dark");
  // CHAT_ONLY=1 on an older build (origin/main), for the before picture: no assistant there to turn to.
  if (process.env.CHAT_ONLY === "1") { page.close(); throw new Error("chat only: done"); }

  // In the rig only: the page's shapes go to a listener of this script's, so each material can be tried.
  if (process.env.VARIANTS === "1") await app.main.eval(`(() => {
    const { ipcMain } = require("electron");
    const mod = { exports: {} };
    process.dlopen(mod, ${js(path.join(desktopRoot, "native/bin/panelmaterial.node"))});
    globalThis.__mat = { mod: mod.exports, last: null, variant: { material: "hud", alpha: 1 } };
    const apply = () => { const m = globalThis.__mat; const win = ${panelOf}; if (!m.last || !win) return;
      const { shapes, width, height } = m.last;
      m.mod.setShapes(win.getNativeWindowHandle(), m.variant.none ? [] : shapes.map((s) => ({ x: Math.round(s.x), bottom: height - Math.round(s.y + s.height), width: Math.round(s.width), height: Math.round(s.height), radius: Math.min(s.radius, s.width / 2, s.height / 2), squircle: s.squircle === true, alpha: (s.alpha ?? 1) * m.variant.alpha })), m.variant.material); };
    globalThis.__mat.apply = apply;
    ipcMain.removeAllListeners("quick-chat-panel:shapes");
    ipcMain.on("quick-chat-panel:shapes", (e, payload) => { globalThis.__mat.last = payload; apply(); });
    return true; })()`);
  await page.eval(`document.querySelector(".quick-chat-mic").click(); true`);
  await until(() => page.eval(`document.documentElement.hasAttribute("data-assistant") && !!document.querySelector(".quick-chat-card")`), 10_000, "the assistant");
  await sleep(1200);
  const b1 = await bounds();
  const look = await page.eval(`(() => { const r = (q) => document.querySelector(q)?.getBoundingClientRect(); const f = r(".quick-chat-foot .composer"), c = r(".quick-chat-card");
    return { mode: document.documentElement.dataset.mode, title: document.querySelector(".quick-chat-title")?.textContent, hints: [...document.querySelectorAll(".quick-chat-hint")].map((e) => e.textContent),
      pill: f && { top: f.top, height: f.height, width: f.width }, card: c && { top: c.top, bottom: c.bottom }, ground: getComputedStyle(document.documentElement).getPropertyValue("--panel-ground") }; })()`);
  row("place", "the assistant hangs from the top, centred on the main display", { window: b1, display: d, look },
    Math.abs(b1.x + b1.width / 2 - (d.bounds.x + d.bounds.width / 2)) <= 1 && b1.y >= d.bounds.y && b1.y <= d.bounds.y + d.menuBar + 4 && b1.width === 472
    && look.pill?.top === 0 && look.pill.height === 40 && look.mode === "dark");
  row("card", "the card drops under the pill and is titled Meeting assistant", look, look.title === "Meeting assistant" && look.card.top > look.pill.top + look.pill.height && look.hints.length === 2);
  if (process.env.VARIANTS === "1") {
    const V = [
      ["a-hud-35-pass1", { material: "hud", alpha: 1 }, 35],
      ["b-hud-50", { material: "hud", alpha: 1 }, 50],
      ["c-underwindow-dark-45", { material: "under-window-dark", alpha: 1 }, 45],
      ["d-fullscreenui-dark-45", { material: "fullscreen-ui-dark", alpha: 1 }, 45],
      ["e-hud-half-50", { material: "hud", alpha: 0.5 }, 50],
      ["f-fullscreenui-dark-half-50", { material: "fullscreen-ui-dark", alpha: 0.5 }, 50],
      ["g-cssbackdrop-only-50", { material: "hud", alpha: 1, none: true }, 50],
    ];
    for (const [name, variant, tint] of V) {
      await app.main.eval(`globalThis.__mat.variant = ${js(variant)}; globalThis.__mat.apply(); true`);
      await page.eval(`(() => { document.documentElement.style.setProperty("--assistant-tint", "${tint}%");
        let st = document.getElementById("variant-style"); if (!st) { st = document.createElement("style"); st.id = "variant-style"; document.head.append(st); }
        st.textContent = ${js(variant.none ? ".quick-chat-card, .quick-chat-foot .composer { backdrop-filter: blur(8px) saturate(1.4) !important; }" : "")}; })()`);
      await sleep(300);
      await shoot(`m-${name}`, "light");
    }
  }
  await shoot("1-assistant", "light"); await shoot("1-assistant", "dark");

  await page.eval(`document.querySelector(".quick-chat-mic").click(); true`);
  await until(() => page.eval(`!document.documentElement.hasAttribute("data-assistant")`), 10_000, "back to the chat");
  await sleep(800);
  const back = await bounds();
  row("back", "the chat returns to its own place", { before: chat0, after: back }, back.x === chat0.x && back.y + back.height === chat0.y + chat0.height && back.width === chat0.width);

  await page.eval(`window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); true`);
  const hidden = await until(async () => !(await panelVisible()), 5000, "Escape to put it away").then(() => true, () => false);
  row("away", "Escape puts it away", { hidden }, hidden);
  page.close();
} catch (err) {
  if (!/chat only/.test(err.message)) process.exitCode = 1;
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
