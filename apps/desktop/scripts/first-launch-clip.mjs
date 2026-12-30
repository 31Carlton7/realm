/**
 * The opening's clip: the show stepped at 60 fps over a desktop this script
 * draws (a menu bar, a Dock, two plain windows, nobody's screen), carried on through the real window's
 * line and button, with the sound under it. Runs on a GitHub Mac only (live-check.yml), never on a Mac
 * someone is using.
 *
 *   gh workflow run live-check.yml -f ref=<branch> -f script=first-launch-clip.mjs -f parts=one
 *
 * Parts are the looks: `one` (One, light) and `atomize` (Atomize, dark); with none, both. Each writes
 * opening-<look>.mp4 at 2880x1800 (1440x900 at 2x), a contact sheet of six moments, and the moments
 * themselves, into LIVE_OUT.
 *
 * The layer's frames come from opening.html's capture page (`window.__opening`), drawn with alpha and
 * the window's rectangle and colours; the window's come from Help ▸ Play the Intro on a scratch home,
 * with its line stepped by hand (`realm.openingClock`). Touches only scratch folders; kills only what it
 * started.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cdp, desktopRoot, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";

const OUT = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-first-launch-clip");
fs.mkdirSync(OUT, { recursive: true });
const PARTS = process.env.LIVE_PARTS ? process.env.LIVE_PARTS.split(",") : ["one", "atomize"];
let failed = 0, passed = 0;
const row = (name, ok, detail) => {
  if (ok) passed++; else { failed++; process.exitCode = 1; }
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};

const FPS = 60;
const W = 1440, H = 900, DPR = 2;
const MENU = 25, DOCK = 70;
/** Realm's window, centred between the menu bar and the Dock. */
const RECT = { x: 120, y: MENU + (H - MENU - DOCK - 720) / 2, w: 1200, h: 720 };
const HANDOVER = 4500, RELEASE_MS = 600, BUTTON_AT = 1600, END = 9000;
/** The six moments: the dim, the rise, the mark, the burst, the line, the button. */
const MOMENTS = [300, 1500, 3200, 4150, 5400, 6800];

const LOOKS = {
  one: { mode: "light", settings: { "ui.theme": "light", "ui.themeName.light": "one" } },
  atomize: { mode: "dark", settings: { "ui.theme": "dark", "ui.themeName.dark": "atomize-color-theme" } },
};
/** The owner's dark theme, as home-plain-words-live.mjs seeds it. */
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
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

function ffmpeg() {
  try { execFileSync("ffmpeg", ["-version"], { stdio: "ignore" }); return "ffmpeg"; } catch {}
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-clip-ffmpeg-"));
  execFileSync("npm", ["install", "--silent", "--no-save", "--prefix", dir, "ffmpeg-static@5"], { stdio: "inherit" });
  return path.join(dir, "node_modules", "ffmpeg-static", "ffmpeg");
}

/** A plain desktop: a soft ground, a menu bar, a Dock of blank tiles and two plain windows. The layer
 *  sits between the windows and the bar and Dock, so each side of it is its own picture. */
function desktopHtml(dark) {
  const c = dark
    ? { ground: "linear-gradient(160deg, #3a4150 0%, #222833 60%, #1a1e26 100%)", bar: "rgb(30 34 42 / .45)", ink: "#e6e8ec", win: "#2f343e", head: "#383e49", line: "#474e5b", dock: "rgb(70 77 90 / .55)" }
    : { ground: "linear-gradient(160deg, #dfe6ee 0%, #b9c4d2 60%, #a3b0c1 100%)", bar: "rgb(244 246 249 / .55)", ink: "#1d2129", win: "#fbfbfc", head: "#eceef1", line: "#dde1e6", dock: "rgb(240 243 247 / .5)" };
  const tiles = ["#7a8aa3", "#9aa7b8", "#8f9e8a", "#b3a58d", "#a08fa8", "#8aa5a8", "#a8988a", "#8d97a8"]
    .map((t) => `<i style="background:${t}"></i>`).join("");
  const lines = (n) => Array.from({ length: n }, (_, i) => `<b style="width:${88 - (i * 17) % 40}%"></b>`).join("");
  return `<!doctype html><html><head><style>
    * { margin: 0; box-sizing: border-box; }
    body { width: ${W}px; height: ${H}px; background: ${c.ground}; font: 13px -apple-system, system-ui, sans-serif; color: ${c.ink}; overflow: hidden; }
    .bar { position: fixed; inset: 0 0 auto 0; height: ${MENU}px; background: ${c.bar}; display: flex; align-items: center; gap: 20px; padding: 0 18px; }
    .bar .r { margin-left: auto; }
    .bar .dot { width: 13px; height: 13px; border-radius: 4px; background: ${c.ink}; opacity: .8; }
    .win { position: fixed; border-radius: 12px; background: ${c.win}; overflow: hidden; box-shadow: 0 18px 50px rgb(0 0 0 / .22), 0 0 0 .5px rgb(0 0 0 / .2); }
    .win header { height: 38px; background: ${c.head}; display: flex; align-items: center; gap: 8px; padding: 0 14px; }
    .win header i { width: 12px; height: 12px; border-radius: 50%; background: ${c.line}; }
    .win section { padding: 22px; display: grid; gap: 14px; }
    .win b { display: block; height: 10px; border-radius: 5px; background: ${c.line}; }
    .dock { position: fixed; left: 50%; bottom: 6px; transform: translateX(-50%); height: 60px; padding: 6px 8px; border-radius: 18px; background: ${c.dock}; display: flex; gap: 8px; box-shadow: 0 0 0 .5px rgb(0 0 0 / .15); }
    .dock i { width: 48px; height: 48px; border-radius: 12px; }
    body.under :is(.bar, .dock) { display: none; }
    body.over { background: none; }
    body.over .win { display: none; }
  </style></head><body>
    <div class="bar"><span class="dot"></span><strong>Finder</strong><span>File</span><span>Edit</span><span>View</span><span>Go</span><span>Window</span><span>Help</span><span class="r">Wed 30 Dec 9:41</span></div>
    <div class="win" style="left:48px; top:${MENU + 36}px; width:600px; height:440px"><header><i></i><i></i><i></i></header><section>${lines(9)}</section></div>
    <div class="win" style="left:780px; top:${MENU + 300}px; width:600px; height:420px"><header><i></i><i></i><i></i></header><section>${lines(8)}</section></div>
    <div class="dock">${tiles}</div>
  </body></html>`;
}

const pages = async (app) => (await app.targets()).filter((t) => t.type === "page");
const attach = async (t) => { const c = await cdp(t.webSocketDebuggerUrl); await c.send("Runtime.enable"); await c.send("Page.enable"); return c; };
const realmWindow = `require("electron").BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes("/index.html"))`;
const metrics = (c, width, height) => c.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: DPR, mobile: false });
const png = async (c) => (await c.send("Page.captureScreenshot", { format: "png", optimizeForSpeed: true })).data;
const frameName = (n) => String(n).padStart(4, "0");
/** The loudest moment in the tenth of a second from `ms`, in dB, of a 48 kHz 16-bit stereo WAV. */
const peakDb = (wav, ms) => {
  let peak = 1;
  for (let i = 0; i < 4800 * 2; i++) peak = Math.max(peak, Math.abs(wav.readInt16LE(44 + (ms * 48 * 2 + i) * 2)));
  return Math.round(20 * Math.log10(peak / 32768));
};

/** A page of the app's own, opened unseen by main, at `w`x`h` points and 2x. */
async function scratchPage(app, tag, load, w, h) {
  await app.main.eval(`(() => { const { BrowserWindow } = require("electron");
    const w = new BrowserWindow({ x: 0, y: 0, width: ${w}, height: ${h}, show: false, transparent: true, frame: false, focusable: false, opacity: 1 / 255, hasShadow: false });
    ${load}; w.once("ready-to-show", () => w.showInactive());
    (globalThis.__clipWindows ??= []).push(w); return true; })()`);
  const t = await until(async () => (await pages(app)).find((p) => p.url.includes(tag)), 15_000, tag);
  const c = await attach(t);
  await metrics(c, w, h);
  await c.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  return c;
}

async function clip(look) {
  const { mode, settings } = LOOKS[look];
  const dir = path.join(OUT, look);
  const frames = path.join(os.tmpdir(), `realm-clip-${look}-${process.pid}`);
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(frames, { recursive: true });
  const started = Date.now();
  const app = await launchLiveApp({
    name: `first-launch-clip-${look}`, inspect: true, timeoutMs: 60_000,
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
    env: { REALM_OPENING: "1", REALM_OPENING_MOTION: "full" },
  });
  try {
    // The first launch plays and is waved through; the clip's window is the replay's.
    const winTarget = await until(async () => (await pages(app)).find((p) => p.url.includes("/index.html")), 45_000, "the window");
    const win = await attach(winTarget);
    const moving = () => win.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await moving();
    await win.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await until(() => win.eval(`!!document.querySelector('.opening-sheet .opening-start:not([data-waiting])')`), 45_000, "the first launch's button");
    await win.eval(`document.querySelector('.opening-start').click(), true`);
    await until(() => win.eval(`!document.querySelector('.opening-sheet')`), 5000, "the first launch's sheet to go");

    const api = rpc(app.ports.server, await daemonToken(app.home));
    await api.ready;
    fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
    fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
    for (const [key, value] of Object.entries(settings)) await api.call("settings.set", { key, value });
    await until(() => win.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
    await sleep(1500);
    api.close();
    const accent = await win.eval(`getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()`);
    row(`${look}: the window wears the look`, true, { mode, accent });

    // The replay, at the window's size and 2x, its line held at its first frame.
    await metrics(win, RECT.w, RECT.h);
    // Asked for while the page was loading, it can be lost, and GitHub's Macs have Reduce Motion on.
    await moving();
    await until(() => win.eval(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 5000, "motion");
    await win.eval(`localStorage.setItem("realm.openingClock", "1"), window.__openingAt = 0, true`);
    await app.main.eval(`(() => { const { Menu } = require("electron"); const w = ${realmWindow}; w.focus();
      const find = (items) => { for (const i of items) { if (i.label === "Play the Intro") return i; const s = i.submenu && find(i.submenu.items); if (s) return s; } return null; };
      find(Menu.getApplicationMenu().items).click(undefined, w); return true; })()`);
    await until(() => win.eval(`(() => { const s = document.querySelector('.opening-sheet'); return s && !s.hasAttribute('data-held'); })()`), 30_000, "the replay's handover");
    await until(async () => !(await pages(app)).some((p) => p.url.includes("/opening.html") && !p.url.includes("capture")), 10_000, "the replay's layer to go").catch(() => {});
    const first = await win.eval(`(() => { const s = document.querySelector('.opening-sheet'); return { mask: getComputedStyle(s.querySelector('.opening-line')).maskImage !== 'none', button: !s.querySelector('.opening-start').hasAttribute('data-waiting'), still: s.hasAttribute('data-still') }; })()`);
    row(`${look}: the window's first frame is the wall alone, the line and the button still to come`, first.mask && !first.button, first);
    const palette = await win.eval(`(() => { const s = getComputedStyle(document.documentElement);
      const rgb = (css) => { const k = document.createElement('canvas'); k.width = k.height = 1; const g = k.getContext('2d'); g.fillStyle = css; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3).map((v) => v / 255); };
      return { ground: rgb(s.getPropertyValue('--canvas')), ink: rgb(s.getPropertyValue('--ink')), accent: rgb(s.getPropertyValue('--accent')), dark: document.documentElement.dataset.mode !== 'light' }; })()`);

    // The desktop, then the layer's capture page with Realm's window under the show.
    const desk = await scratchPage(app, "clip-desktop", `w.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(${JSON.stringify(desktopHtml(mode === "dark"))}) + "#clip-desktop")`, W, H);
    await sleep(500);
    for (const side of ["under", "over"]) {
      await desk.eval(`document.body.className = ${JSON.stringify(side)}, new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
      fs.writeFileSync(path.join(frames, `${side}.png`), Buffer.from(await png(desk), "base64"));
    }
    desk.close();
    const cap = await scratchPage(app, "opening.html?capture",
      `w.loadFile(${JSON.stringify(path.join(desktopRoot, "out/renderer/opening.html"))}, { query: { capture: "1", mode: ${JSON.stringify(mode)} } })`, W, H);
    await until(() => cap.eval(`document.body.dataset.ready !== undefined`), 15_000, "the capture page");
    await cap.eval(`(() => { const host = document.getElementById('opening');
      const w = document.createElement('div'); w.id = 'clip-window';
      Object.assign(w.style, { position: 'fixed', left: '${RECT.x}px', top: '${RECT.y}px', width: '${RECT.w}px', height: '${RECT.h}px', borderRadius: '16px',
        overflow: 'hidden', boxShadow: '0 22px 70px rgb(0 0 0 / .35), 0 0 0 .5px rgb(0 0 0 / .3)', visibility: 'hidden' });
      const i = document.createElement('img'); Object.assign(i.style, { width: '100%', height: '100%', display: 'block' });
      // The window's own controls are native and so not in its page's picture.
      const lights = document.createElement('div'); Object.assign(lights.style, { position: 'absolute', left: '20px', top: '20px', display: 'flex', gap: '8px' });
      for (const c of ['#ff5f57', '#febc2e', '#28c840']) { const d = document.createElement('i'); Object.assign(d.style, { width: '12px', height: '12px', borderRadius: '50%', background: c }); lights.append(d); }
      w.append(i, lights); host.before(w); return true; })()`);
    await cap.eval(`window.__opening.ready(${JSON.stringify(RECT)}, ${JSON.stringify(palette)}).then(() => true)`);
    const wav = Buffer.from(await cap.eval(`window.__opening.sound(0.8)`), "base64");
    fs.writeFileSync(path.join(frames, "sound.wav"), wav);
    const loud = Object.fromEntries([300, 1000, 2000, 3000, 3800, 4050].map((ms) => [ms, peakDb(wav, ms)]));
    row(`${look}: the sound waits for the grain, rises under it and peaks on the burst`,
      loud[300] < -75 && loud[1000] < loud[2000] && loud[2000] < loud[3000] && loud[3000] < loud[3800] && loud[3000] > -40 && loud[3800] < loud[4050], loud);

    // The show, a frame at a time.
    const total = Math.round((END / 1000) * FPS);
    for (let n = 0; n < total; n++) {
      const t = (n * 1000) / FPS;
      if (t < HANDOVER) {
        await cap.eval(`window.__opening.render(${t}), new Promise((r) => requestAnimationFrame(() => r(true)))`);
      } else {
        const at = t - HANDOVER;
        // A quiet window is never the one in front, and Realm greys the accent of one that is not.
        await win.eval(`(async () => { window.__openingAt = ${at}; document.documentElement.removeAttribute('data-window-inactive');
          for (const a of document.getAnimations()) if (a.effect?.target?.closest?.('.opening-sheet')) { a.pause(); a.currentTime = ${Math.max(0, at - BUTTON_AT)}; }
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return true; })()`);
        const shot = await png(win);
        await cap.eval(`(async () => { const w = document.getElementById('clip-window'); const i = w.querySelector('img');
          i.src = 'data:image/png;base64,${shot}'; await i.decode(); w.style.visibility = 'visible';
          window.__opening.releasedAt(${Math.max(0, 1 - at / RELEASE_MS)});
          await new Promise((r) => requestAnimationFrame(() => r())); return true; })()`);
      }
      fs.writeFileSync(path.join(frames, `${frameName(n)}.png`), Buffer.from(await png(cap), "base64"));
      if (n % 60 === 0) console.log(`  ${look} frame ${n}/${total}, ${Math.round((Date.now() - started) / 1000)} s`);
    }
    const end = await win.eval(`(() => { const b = document.querySelector('.opening-start'); return { button: !!b && !b.hasAttribute('data-waiting'), focused: document.activeElement === b }; })()`);
    row(`${look}: the clip ends on Get started, with focus on it`, end.button && end.focused, end);
    await win.eval(`localStorage.removeItem("realm.openingClock"), true`);
    cap.close(); win.close();

    // Composite and encode: the desktop, the frames, the menu bar and the Dock, with the sound under them.
    const ff = ffmpeg();
    const mp4 = path.join(dir, `opening-${look}.mp4`);
    execFileSync(ff, ["-y", "-loglevel", "error",
      "-loop", "1", "-framerate", String(FPS), "-i", path.join(frames, "under.png"),
      "-framerate", String(FPS), "-i", path.join(frames, "%04d.png"),
      "-i", path.join(frames, "over.png"),
      "-i", path.join(frames, "sound.wav"),
      "-filter_complex", `[0][1]overlay=0:0:shortest=1[a0];[a0][2]overlay=0:0,format=yuv420p[v];[3]apad=whole_dur=${END / 1000}[a]`,
      "-map", "[v]", "-map", "[a]", "-t", String(END / 1000),
      "-c:v", "libx264", "-preset", "medium", "-crf", "14", "-movflags", "+faststart", "-c:a", "aac", "-b:a", "192k", mp4], { stdio: "inherit" });
    const at = MOMENTS.map((ms) => `eq(n\\,${Math.round((ms / 1000) * FPS)})`).join("+");
    execFileSync(ff, ["-y", "-loglevel", "error", "-i", mp4, "-vf", `select='${at}',scale=960:-1,tile=3x2:padding=12:color=${mode === "dark" ? "0x111111" : "0xf2f2f2"}`,
      "-frames:v", "1", "-fps_mode", "passthrough", path.join(dir, `opening-${look}-moments.png`)], { stdio: "inherit" });
    for (const ms of MOMENTS) {
      execFileSync(ff, ["-y", "-loglevel", "error", "-i", mp4, "-vf", `select='eq(n\\,${Math.round((ms / 1000) * FPS)})'`, "-frames:v", "1", "-fps_mode", "passthrough",
        path.join(dir, `moment-${String(ms).padStart(4, "0")}ms.png`)], { stdio: "inherit" });
    }
    const size = fs.statSync(mp4).size;
    row(`${look}: the clip is made`, size > 100_000, { mp4: path.basename(mp4), mb: Math.round(size / 1e5) / 10, frames: total, seconds: Math.round((Date.now() - started) / 1000) });
  } finally {
    await app.main.eval(`(globalThis.__clipWindows ?? []).forEach((w) => w.isDestroyed() || w.destroy()), true`).catch(() => {});
    await app.stop().catch(() => {});
    fs.rmSync(frames, { recursive: true, force: true });
  }
}

for (const look of PARTS) {
  try { await clip(look); } catch (e) { row(`${look}: the clip ran to its end`, false, String(e?.stack ?? e)); }
}
console.log(`\n${passed} PASS, ${failed} FAIL. Clips in ${OUT}`);
