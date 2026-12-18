/**
 * Live check for the window's native appearance (main/appearance.ts): which renderer sets
 * nativeTheme.themeSource and appearance.json, at launch, across a reload and a new window, and on a
 * switch from Settings.
 *
 *   pnpm build && LIVE_OUT_DIR=<dir> [LIVE_TAG=after] [LIVE_LAUNCHES=5] node apps/desktop/scripts/appearance-live.mjs
 *
 * One scratch home and userData kept across launches, so appearance.json persists as it does on a
 * Mac. Setup onboards, applies Carlton's look and picks Light in Settings, then quits. Each launch
 * waits for the main window to boot and the hidden quick-chat panel to load, waits 3 s more, and
 * reads themeSource and appearance.json; then the same with Dark. One more launch logs every
 * `appearance:set` (sender window, value) and themeSource polled every 20 ms across a reload and a
 * new window, in Light and in Dark, then switches Light, Dark, System, Light from Settings. The panel
 * is never shown. Results are <tag>-appearance.json beside the stills of Settings' theme control.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const out = process.env.LIVE_OUT_DIR;
if (!out) throw new Error("Set LIVE_OUT_DIR to a directory for the results.");
const tag = process.env.LIVE_TAG ?? "after";
const launches = Number(process.env.LIVE_LAUNCHES ?? 5);
const phases = (process.env.LIVE_PHASES ?? "launch,timeline").split(",");
mkdirSync(out, { recursive: true });

const base = mkdtempSync(join(tmpdir(), "realm-appearance-home-"));
const persisted = { HOME: join(base, "home"), REALM_HOME: join(base, "realm"), LIVE_USER_DATA: join(base, "userData") };
for (const dir of Object.values(persisted)) mkdirSync(dir, { recursive: true });

const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "catppuccin", "ui.background": "rain-boulevard", "ui.groundAlpha": 55,
  "ui.paneAlpha": 0, "ui.backgroundOriginal": false, "ui.lowPower": false,
  "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" },
};
const STORE = `(() => { const el = document.querySelector('.app'); const k = el && Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el?.[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const result = { tag, launches: {}, timeline: {}, switches: [] };
const save = () => writeFileSync(join(out, `${tag}-appearance.json`), JSON.stringify(result, null, 2));

/** `until` waits on each try, and an eval into a page mid-navigation can stay unanswered; give up on it after 5 s. */
function bounded(connection) {
  const evaluate = connection.eval.bind(connection);
  connection.eval = (expression) => Promise.race([evaluate(expression), sleep(5_000).then(() => { throw new Error("eval unanswered"); })]);
  return connection;
}

/** Every appearance push main receives from now on, by sending window, and each change of
 *  nativeTheme.themeSource, polled every 20 ms. Pushes made before this attaches are not in it. */
const LOG = `(() => {
  const { ipcMain, BrowserWindow, nativeTheme } = require("electron");
  if (globalThis.__live) return true;
  const t0 = Date.now(), log = globalThis.__live = { app: [], source: [[nativeTheme.themeSource, 0]] };
  ipcMain.on("appearance:set", (e, p) => { const w = BrowserWindow.fromWebContents(e.sender); log.app.push([w?.id ?? null, w ? (w.isResizable() ? "window" : "panel") : "none", p, Date.now() - t0]); });
  let last = nativeTheme.themeSource;
  setInterval(() => { if (nativeTheme.themeSource !== last) { last = nativeTheme.themeSource; log.source.push([last, Date.now() - t0]); } }, 20);
  return true;
})()`;

async function boot() {
  const app = await launchLiveApp({
    name: "appearance-window", timeoutMs: 60_000, inspect: true,
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
    env: { ...persisted, REALM_FAKE_STANDS_IN: "claude,codex" },
  });
  await app.main.eval(LOG);
  console.log("PORTS", JSON.stringify(app.ports));
  // Quit: the app, then the server on the kept home, which stop() does not know about.
  const stop = app.stop;
  app.stop = async () => { await stop(); await stopDaemons(persisted.REALM_HOME); };
  return app;
}
/** The main window's page: the first file:// page whose surface is not the quick chat's. */
async function mainPage(app) {
  return until(async () => {
    for (const t of (await app.targets()).filter((x) => x.type === "page" && x.url.startsWith("file://"))) {
      const c = bounded(await cdp(t.webSocketDebuggerUrl));
      const surface = await c.eval("window.realm?.surface ?? null").catch(() => "unknown");
      if (surface === null) return c;
      c.close();
    }
    return null;
  }, 30_000, "the main window's page");
}
const windows = (app) => app.main.eval(`require("electron").BrowserWindow.getAllWindows().map((w) => ({ id: w.id, resizable: w.isResizable(), visible: w.isVisible(), loading: w.webContents.isLoading(), url: w.webContents.getURL().split("/").pop() }))`);
const native = (app) => app.main.eval(`(() => { const { app, nativeTheme } = require("electron"); let file = null;
  try { file = require("fs").readFileSync(require("path").join(app.getPath("userData"), "appearance.json"), "utf8"); } catch (e) { file = "missing"; }
  return { themeSource: nativeTheme.themeSource, darkColors: nativeTheme.shouldUseDarkColors, file }; })()`);
const booted = (page) => page.eval(`${STORE}?.getState().booted === true`).catch(() => false);
const emulate = async (page) => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await page.eval(`(() => { const r = document.documentElement; new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); r.removeAttribute("data-window-inactive"); })()`);
};
/** What quiet mode stood in for: a shortcut it pretended to register, a permission prompt. */
const quietNotes = (app) => {
  try { return readFileSync(join(app.scratch, "electron.log"), "utf8").split("\n").filter((l) => l.startsWith("[quiet-windows]")); } catch { return []; }
};
function rpc(app, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${app.ports.server}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params = {}) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}
/** Settings ▸ Appearance's own theme cards, clicked as a person would. */
async function pickInSettings(page, pref) {
  await page.eval(`${STORE}.getState().openSettingsPage("appearance"), true`);
  await until(() => page.eval(`!!document.querySelector('input[name="settings-theme"][value="${pref}"]')`), 15_000, "the theme cards");
  await page.eval(`document.querySelector('input[name="settings-theme"][value="${pref}"]').click(), true`);
  await until(() => page.eval(`${STORE}.getState().themePref === "${pref}"`), 5_000, `themePref ${pref}`);
}
const stub = (page) => page.eval(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  const g = document.querySelector(".hero-greeting em"); if (g) g.textContent = "Ada";
  return true; })()`);
async function shoot(page, name) {
  await page.eval(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub(page);
  await sleep(300);
  const { data } = await page.send("Page.captureScreenshot", { format: "png" });
  writeFileSync(join(out, `${tag}-${name}.png`), Buffer.from(data, "base64"));
  const r = await page.eval(`(() => { const b = document.querySelector('[data-setting="theme"]').getBoundingClientRect(); return { x: b.x - 16, y: b.y - 48, width: b.width + 32, height: b.height + 64 }; })()`);
  const crop = await page.send("Page.captureScreenshot", { format: "png", clip: { ...r, scale: 2 } });
  writeFileSync(join(out, `${tag}-${name}-crop.png`), Buffer.from(crop.data, "base64"));
  await page.eval(`document.documentElement.style.background = "", true`);
  console.log(`SHOT ${tag}-${name}`);
}

/** Setup: on the first run onboard, apply the look and make a second space (for the new window);
 *  then pick `pref` in Settings and quit. */
let onboarded = false;
async function setup(pref) {
  const app = await boot();
  try {
    let page = await mainPage(app);
    await app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).setSize(1440, 900)`);
    await emulate(page);
    if (!onboarded) {
      await setupLiveSpace(page, "Atlas");
      const api = rpc(app, await daemonToken(persisted.REALM_HOME));
      await api.ready;
      for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
      const [space] = await api.call("spaces.list", {});
      await api.call("spaces.create", { profileId: space.profileId, name: "Field notes", icon: "folder" });
      api.close();
      await page.send("Page.reload", {});
      await sleep(1500);
      onboarded = true;
    }
    await until(() => booted(page), 30_000, "booted");
    await pickInSettings(page, pref);
    await until(async () => (await native(app)).file?.includes(pref), 5_000, `appearance.json ${pref}`);
    await sleep(500);
    (result.setup ??= []).push({ pref, windows: await windows(app), native: await native(app), log: await app.main.eval("globalThis.__live"), quiet: quietNotes(app) });
    save();
    page.close();
  } finally { await app.stop(); }
}

/** One launch on the kept home: boot, the panel loaded, 3 s more, then read what main holds. */
async function launchOnce(pref, n) {
  const app = await boot();
  try {
    const page = await mainPage(app);
    await until(() => booted(page), 60_000, "main window booted");
    const panel = await until(async () => (await windows(app)).find((w) => !w.resizable && !w.loading && w.url), 30_000, "the panel loaded").catch(() => null);
    await sleep(3000);
    const row = { n, panel: panel ? `window ${panel.id}, ${panel.visible ? "shown" : "hidden"}` : "none", windows: await windows(app), native: await native(app),
      log: await app.main.eval("globalThis.__live"), quiet: quietNotes(app) };
    (result.launches[pref] ??= []).push(row);
    console.log(`LAUNCH ${pref} #${n}: themeSource=${row.native.themeSource} file=${row.native.file} panel=${row.panel} pushes=${JSON.stringify(row.log.app)}`);
    save();
    page.close();
    return row;
  } finally { await app.stop(); }
}

async function timeline() {
  const app = await boot();
  try {
    const page = await mainPage(app);
    await until(() => booted(page), 60_000, "main window booted");
    await emulate(page);
    const first = await app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).id`);
    const live = () => app.main.eval("globalThis.__live");
    for (const pref of ["light", "dark"]) {
      await pickInSettings(page, pref);
      await sleep(1000);
      if (pref === "light") await shoot(page, "light-one-settings-theme");
      else await shoot(page, "dark-catppuccin-settings-theme");
      await page.eval(`${STORE}.getState().closePageOverlay?.(), true`);
      await sleep(500);
      let mark = await live();
      await page.send("Page.reload", {});
      await sleep(1500);
      await until(() => booted(page), 30_000, "booted after the reload");
      await emulate(page);
      await sleep(800);
      let now = await live();
      const reload = { pushes: now.app.slice(mark.app.length), themeSource: now.source.slice(mark.source.length), native: await native(app) };
      mark = now;
      const made = await page.eval("window.realm.windows.newWindow()");
      await sleep(5000);
      now = await live();
      const newWindow = { made, pushes: now.app.slice(mark.app.length), themeSource: now.source.slice(mark.source.length), native: await native(app), windows: await windows(app) };
      await app.main.eval(`require("electron").BrowserWindow.getAllWindows().filter((w) => w.isResizable() && w.id !== ${first}).forEach((w) => w.close())`);
      await sleep(1000);
      result.timeline[pref] = { reload, newWindow };
      console.log(`TIMELINE ${pref} ${JSON.stringify(result.timeline[pref])}`);
      save();
    }
    for (const pref of ["light", "dark", "system", "light"]) {
      await pickInSettings(page, pref);
      await sleep(1000);
      const n = await native(app);
      result.switches.push({ pref, ...n });
      console.log(`SWITCH ${pref} -> themeSource=${n.themeSource} file=${n.file}`);
      save();
    }
    result.timelineLog = await live();
    result.timelineQuiet = quietNotes(app);
    save();
    page.close();
  } finally { await app.stop(); }
}

try {
  if (phases.includes("launch")) {
    await setup("light");
    for (let i = 1; i <= launches; i++) await launchOnce("light", i);
    await setup("dark");
    for (let i = 1; i <= launches; i++) await launchOnce("dark", i);
  }
  if (phases.includes("timeline")) {
    if (!phases.includes("launch")) await setup("light");
    await timeline();
  }
  for (const [pref, rows] of Object.entries(result.launches)) {
    console.log(`SUMMARY ${pref}: ${rows.filter((r) => r.native.themeSource === "system").length}/${rows.length} launches ended on "system"`);
  }
  save();
  console.log(`Done. ${join(out, `${tag}-appearance.json`)}`);
} finally {
  rmSync(base, { recursive: true, force: true });
}
