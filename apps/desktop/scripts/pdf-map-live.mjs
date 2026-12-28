/**
 * Live check for the PDF viewer's page map (PdfPageMap in PdfView.tsx). Run after `pnpm build`:
 *   node apps/desktop/scripts/pdf-map-live.mjs
 *
 * Boots the BUILT app on a scratch REALM_HOME, opens synthetic PDFs from pdf-fixtures.mjs and drives
 * the map with real mouse events over CDP:
 *   1. a 40-page file: a map of 40 shapes; a press on page 30's shape goes to page 30; the frame
 *      follows a wheel scroll; a drag of the frame scrolls the pages; find's hits land on the pages
 *      that hold the word, at the word's height
 *   2. a 600-page file merges into bands; a press near the foot goes near the end
 *   3. a one-page file draws no map; a narrow pane draws none
 *   4. pictures in Dark, Light, One (both faces) and Rosé Pine (both faces)
 *   5. whole-window pictures in an owner-like look, set as a user sets it (settings, then a reload):
 *      One by day, Atomize by night (the seed frame-edge-live.mjs carries), Sky Canyon, the pane at 0
 *
 * LIVE_DO=speed instead times scrolling with the map's build against another: each name in LIVE_ORDER
 * (default a,b,a,b,…) is a build at apps/desktop/out-<name> with its server at apps/server/dist-<name>,
 * moved in as out and dist for its launch.
 * Each launch scrolls a 600-page book and a 40-page dense file by the wheel and reports frames per
 * second, the worst gap between frames, and style and layout ms per second (from a trace). The first
 * launch is a warm-up and is reported but not counted. Rows go to results.json in LIVE_OUT.
 *
 * Ports: LIVE_CDP_PORT (9241) and LIVE_SERVER_PORT (8801). Touches only its scratch dir.
 */
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cjkPdf, denseTextPdf, manyPagesPdf, textPdf } from "./pdf-fixtures.mjs";
import { spawnLiveElectron, reapPort } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9241), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8801);
const OUT = process.env.LIVE_OUT ?? path.join(os.homedir(), ".cache", "realm-pdf-map-live");
const SPEED = process.env.LIVE_DO === "speed";
const ORDER = (process.env.LIVE_ORDER ?? "a,b,a,b,a,b,a,b,a,b,a,b").split(",").map((s) => s.trim()).filter(Boolean);
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const js = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

const portFree = (port) => new Promise((resolve) => {
  const s = connect({ port, host: "127.0.0.1" });
  s.once("connect", () => { s.destroy(); resolve(false); });
  s.once("error", () => resolve(true));
});

async function until(fn, ms, tag) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout:${tag}`);
    await sleep(150);
  }
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map(), handlers = new Map(), events = [];
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result); return; }
    if (m.method === "Runtime.exceptionThrown") events.push("EXC " + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 300));
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") events.push("ERROR " + m.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300));
    handlers.get(m.method)?.(m.params);
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  const ready = new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  return { ready, send, on: (m, f) => handlers.set(m, f), close: () => ws.close(), events };
}

async function evalIn(c, expr) {
  const r = await c.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page exception: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
}

let failures = 0;
const check = (name, cond, detail) => {
  if (!cond) { failures++; process.exitCode = 1; }
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + js(detail) : ""}`);
};

async function shot(c, name, clip) {
  const r = await c.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
  const p = path.join(OUT, `${name}.png`);
  fs.writeFileSync(p, Buffer.from(r.data, "base64"));
  console.log("SCREENSHOT " + p);
}

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

async function paletteRow(c, label) {
  await evalIn(c, `(() => { if (!document.querySelector(".palette input")) window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true })); return true; })()`);
  await until(() => evalIn(c, `!!document.querySelector(".palette input")`), 5000, "the palette");
  await evalIn(c, `(() => { const input = document.querySelector(".palette input");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${js(label)});
    input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  await until(() => evalIn(c, `(() => { const hit = [...document.querySelectorAll(".palette-list [role=option]")].find((o) => o.textContent.trim().startsWith(${js(label)}));
    if (!hit) return null; hit.click(); return true; })()`), 5000, `palette row ${label}`);
}

async function openFile(c, name) {
  await until(() => evalIn(c, `!!document.querySelector('.documents-new, .docs-home-new')`), 15000, "the New button");
  await evalIn(c, `document.querySelector('.documents-new, .docs-home-new').click(); true`);
  await until(() => evalIn(c, `!!document.querySelector('.menu [role="menuitem"]')`), 5000, "new menu");
  await evalIn(c, `[...document.querySelectorAll('.menu [role="menuitem"]')].find((e) => e.textContent.includes('A file in this folder'))?.click(); true`);
  await until(() => evalIn(c, `[...document.querySelectorAll('.documents-picker-list button')].some((b) => b.textContent.trim() === ${js(name)})`), 8000, `picker row ${name}`);
  await evalIn(c, `[...document.querySelectorAll('.documents-picker-list button')].find((b) => b.textContent.trim() === ${js(name)}).click(); true`);
  await until(() => evalIn(c, `document.querySelector('.documents-name')?.textContent === ${js(name.replace(/\.pdf$/, ""))}`), 8000, `opened ${name}`);
  await until(() => evalIn(c, `document.querySelectorAll('.pdf-page[data-painted]').length >= 1`), 20000, `${name} painted`);
}

/** The map as it is drawn: its box, each shape's top and height (from the one path), the frame and the marks. */
const mapState = (c) => evalIn(c, `(() => {
  const m = document.querySelector('.pdf-map');
  if (!m) return null;
  const r = m.getBoundingClientRect();
  const shapes = [...(m.querySelector('.pdf-map-pages')?.getAttribute('d') ?? '').matchAll(/M([\\d.]+) ([\\d.]+)h([\\d.]+)v([\\d.]+)/g)].map((x) => ({ y: +x[2], h: +x[4] }));
  const rows = (kind) => [...(m.querySelector('.pdf-map-mark[data-kind="' + kind + '"]')?.getAttribute('d') ?? '').matchAll(/M[\\d.]+ ([\\d.]+)h[\\d.]+v([\\d.]+)/g)].map((x) => +x[1] + +x[2] / 2);
  const f = m.querySelector('.pdf-map-frame');
  const v = document.querySelector('.pdf-view');
  return { box: { x: r.x, y: r.y, w: r.width, h: r.height }, merged: m.hasAttribute('data-merged'), role: m.getAttribute('role'), label: m.getAttribute('aria-label'),
    text: m.getAttribute('aria-valuetext'), shapes, hits: rows('hit'), current: rows('current'),
    frame: { y: new DOMMatrix(getComputedStyle(f).transform).m42, h: f.getBoundingClientRect().height },
    field: document.querySelector('.pdf-page-field')?.value ?? null, top: v.scrollTop, pageTops: [...document.querySelectorAll('.pdf-page')].map((p) => p.offsetTop) };
})()`);

const mouse = (c, type, x, y) => c.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });

/** The renderer as it scrolls: frames from rAF, style and layout from a trace of the window. */
async function measureScroll(c, file) {
  await openFile(c, file);
  await sleep(1200);
  const mid = await evalIn(c, `(() => { const r = document.querySelector('.pdf-view').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
  const trace = [];
  let done;
  c.on("Tracing.dataCollected", (p) => trace.push(...p.value));
  c.on("Tracing.tracingComplete", () => done?.());
  await c.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { recordMode: "recordAsMuchAsPossible", includedCategories: ["devtools.timeline", "blink"] } });
  await evalIn(c, `(() => { const t = window.__ticks = []; window.__timing = true;
    const tick = (now) => { t.push(now); if (window.__timing) requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true; })()`);
  const t0 = Date.now();
  for (let i = 0; i < 240; i++) {
    await c.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: mid.x, y: mid.y, deltaX: 0, deltaY: 300 });
    await sleep(16);
  }
  await sleep(200);
  const seconds = (Date.now() - t0) / 1000;
  const ticks = await evalIn(c, `(window.__timing = false, window.__ticks)`);
  await new Promise((r) => { done = r; void c.send("Tracing.end"); });
  const gaps = ticks.slice(1).map((t, i) => t - ticks[i]);
  const main = trace.find((e) => e.name === "UpdateLayoutTree")?.tid;
  const sum = (name) => trace.filter((e) => e.name === name && e.ph === "X" && e.tid === main).reduce((a, e) => a + e.dur, 0) / 1000;
  const page = await evalIn(c, `document.querySelector('.pdf-page-field')?.value`);
  return {
    file, page: Number(page), seconds: +seconds.toFixed(2),
    fps: +((ticks.length - 1) / ((ticks.at(-1) - ticks[0]) / 1000)).toFixed(1),
    worstGapMs: Math.round(Math.max(...gaps)),
    styleMsPerSec: +(sum("UpdateLayoutTree") / seconds).toFixed(2),
    layoutMsPerSec: +(sum("Layout") / seconds).toFixed(2),
    map: await evalIn(c, `!!document.querySelector('.pdf-map')`),
  };
}

/** Puts out-<build> and dist-<build> in place as the app and its server for one launch, and back after:
 *  the app finds its renderer by its own folder's name. */
async function withBuild(build, fn) {
  const pairs = [[path.join(repoRoot, `apps/desktop/out-${build}`), path.join(repoRoot, "apps/desktop/out")],
    [path.join(repoRoot, `apps/server/dist-${build}`), path.join(repoRoot, "apps/server/dist")]];
  for (const [from, to] of pairs) {
    if (!fs.existsSync(from)) throw new Error(`no ${from}`);
    if (fs.existsSync(to)) throw new Error(`${to} is in the way`);
  }
  for (const [from, to] of pairs) fs.renameSync(from, to);
  try { return await fn(); } finally { for (const [from, to] of pairs) fs.renameSync(to, from); }
}

async function boot() {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-pdf-map-live-"));
  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);', "await import(process.env.LIVE_MAIN);"].join("\n"));
  const home = path.join(scratch, "home");
  const electron = spawnLiveElectron([...UNTHROTTLED, wrapper], {
    env: {
      ...process.env,
      REALM_HOME: home, REALM_HTML_MENUS: "1", REALM_ENABLE_FAKE_AGENT: "1",
      REALM_PORT: String(SERVER_PORT), REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"),
      LIVE_USER_DATA: path.join(scratch, "userData"), LIVE_MAIN: path.join(repoRoot, "apps/desktop/out/main/index.js"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  electron.stderr.on("data", () => {}); electron.stdout.on("data", () => {});
  const targets = () => fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
  const target = await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 30000, "renderer target");
  const c = cdp(target.webSocketDebuggerUrl);
  await c.ready;
  await c.send("Runtime.enable"); await c.send("Page.enable");
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await setupLiveSpace({ eval: (expr) => evalIn(c, expr) }, "Live");
  await until(() => evalIn(c, `!!document.querySelector('.panel')`), 30000, "first pane");
  await evalIn(c, `(() => { const r = document.documentElement; r.removeAttribute('data-window-inactive');
    new MutationObserver(() => r.removeAttribute('data-window-inactive')).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);
  const folder = await until(() => {
    const walk = (d, depth) => {
      if (depth > 3) return null;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (!e.isDirectory() || e.name.startsWith(".")) continue;
        const p = path.join(d, e.name);
        if (e.name.toLowerCase() === "live") return p;
        const r = walk(p, depth + 1); if (r) return r;
      }
      return null;
    };
    try { return walk(home, 0); } catch { return null; }
  }, 10000, "space folder");
  const put = (name, bytes) => fs.writeFileSync(path.join(folder, name), bytes);
  put("lecture.pdf", textPdf(40, 30));
  put("book.pdf", manyPagesPdf(600));
  put("dense.pdf", denseTextPdf(3000, 40));
  put("japanese.pdf", cjkPdf());
  await paletteRow(c, "Documents");
  await until(() => evalIn(c, `!!document.querySelector('.documents-pane')`), 15000, "documents pane");
  const stop = async () => {
    c.close();
    electron.kill("SIGKILL");
    await sleep(500);
    reapPort(SERVER_PORT);
    fs.rmSync(scratch, { recursive: true, force: true });
  };
  return { c, stop, home };
}

/** Puts a theme on and waits until the window wears it, so a picture is of the face it is named for. */
async function theme(c, mode, name) {
  await evalIn(c, `(async () => { const s = ${STORE}.getState(); await s.setThemeName(${js(mode)}, ${js(name)}); await s.setThemePref(${js(mode)}); return true; })()`);
  const worn = await until(() => evalIn(c, `(() => { const r = document.documentElement; return r.dataset.mode === ${js(mode)} && (r.dataset.theme || "realm") === ${js(name)} ? r.dataset.mode + "/" + (r.dataset.theme || "realm") : null; })()`), 5000, `theme ${mode} ${name}`);
  await sleep(600);
  console.log("THEME-WHERE", mode, name, js(await themeWhere(c)));
  return worn;
}

/** Where --canvas comes from at each level, and what the store says the theme is. */
const themeWhere = (c) => evalIn(c, `(() => {
  const r = document.documentElement, at = (sel) => { const e = document.querySelector(sel); return e ? getComputedStyle(e).getPropertyValue("--canvas").trim() : null; };
  return { inline: r.style.getPropertyValue("--canvas"), root: at(":root"), pane: at(".documents-pane"), body: at(".pdf-body"),
    bodyBg: document.querySelector(".pdf-body") ? getComputedStyle(document.querySelector(".pdf-body")).backgroundColor : null,
    dataTheme: r.dataset.theme ?? null, mode: r.dataset.mode, names: ${STORE}.getState().themeNames };
})()`);

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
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

/** The owner-like look. Atomize is the seed frame-edge-live.mjs keeps in the repo, not the owner's file. */
const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.background": "sky-canyon",
  "ui.paneAlpha": 0, "ui.groundAlpha": 55, "ui.backgroundOriginal": false };
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

async function openFind(c, word, count) {
  await evalIn(c, `document.querySelector('.pdf-view').focus(); window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ${MOD_KEY}: true, bubbles: true })); true`);
  await until(() => evalIn(c, `!!document.querySelector('.pdf-find-field')`), 5000, "find field");
  await evalIn(c, `(() => { const f = document.querySelector('.pdf-find-field'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(f, ${js(word)}); f.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  await until(() => evalIn(c, `/of ${count}/.test(document.querySelector('.pdf-find-count')?.textContent ?? '')`), 15000, `${count} hits`);
  await sleep(500);
}

/** Section 5: the look set through settings and a reload, as a person's choice arrives, then whole-window pictures. */
async function looks(c, home) {
  fs.mkdirSync(path.join(home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  const api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await c.send("Page.reload");
  await sleep(1000);
  await until(() => evalIn(c, `!!document.querySelector('.app') && !document.querySelector('.onboarding')`), 30000, "the window after the look's reload");
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await evalIn(c, `(() => { const r = document.documentElement; r.removeAttribute('data-window-inactive');
    new MutationObserver(() => r.removeAttribute('data-window-inactive')).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);
  if (!(await evalIn(c, `!!document.querySelector('.documents-pane')`))) await paletteRow(c, "Documents");
  await until(() => evalIn(c, `!!document.querySelector('.documents-pane')`), 15000, "documents pane after reload");
  const faces = new Set();
  for (const [mode, label, name] of [["light", "one-light", "one"], ["dark", "atomize", "atomize-color-theme"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => evalIn(c, `document.documentElement.dataset.mode === ${js(mode)}`), 10000, label);
    await sleep(800);
    await openFile(c, "lecture.pdf");
    await sleep(800);
    const where = await themeWhere(c);
    console.log("LOOK-WHERE", label, js(where));
    check(`the window wears ${label} from settings`, where.dataTheme === name && where.names?.[mode] === name, where);
    faces.add(where.bodyBg + " " + where.root);
    await openFind(c, "lighthouse", 8);
    await shot(c, `window-${label}-find`);
    await evalIn(c, `(() => { document.querySelector('.pdf-find-field')?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return true; })()`);
    await openFile(c, "book.pdf");
    await sleep(800);
    const m = await mapState(c);
    const s = m.shapes.at(-4);
    await mouse(c, "mousePressed", m.box.x + 20, m.box.y + s.y + 1);
    await mouse(c, "mouseReleased", m.box.x + 20, m.box.y + s.y + 1);
    await until(async () => Number((await mapState(c)).field) > 560, 5000, "near the end");
    await evalIn(c, `document.activeElement?.blur(); true`);
    await sleep(1500);
    await shot(c, `window-${label}-long`);
    await evalIn(c, `document.querySelector('.documents-pane .documents-more').click(); true`);
    await until(() => evalIn(c, `[...document.querySelectorAll('.menu [role="menuitemcheckbox"]')].some((e) => e.textContent.includes('Page map'))`), 5000, "Page map in the menu");
    await sleep(300);
    await shot(c, `window-${label}-menu`);
    await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(300);
  }
  check("One light and Atomize paint differently", faces.size === 2, [...faces]);
  api.close();
}

/** The shape a point of the map is in, by index: the page under it while every page is its own. */
const shapeAt = (shapes, y) => shapes.findIndex((s) => y >= s.y - 0.5 && y <= s.y + s.h + 0.5);

async function checks() {
  const { c, stop, home } = await boot();
  try {
    // A see-through pane shows the runner's desktop, not the theme: the pictures need the theme's own ground.
    await evalIn(c, `(async () => { const s = ${STORE}.getState(); await s.setBackground("off"); await s.setPaneAlpha(100); return true; })()`);
    check("the window wears Realm's dark face", (await theme(c, "dark", "realm")) === "dark/realm");
    // 1. Forty pages.
    await openFile(c, "lecture.pdf");
    await sleep(500);
    let m = await mapState(c);
    check("a 40-page file has a map of 40 shapes, one slider named Page map", m && m.shapes.length === 40 && !m.merged && m.role === "slider" && m.label === "Page map", m && { n: m.shapes.length, merged: m.merged, role: m.role });
    check("the map stands right of the pages, clear of them", await evalIn(c, `(() => { const v = document.querySelector('.pdf-view').getBoundingClientRect(), m = document.querySelector('.pdf-map').getBoundingClientRect(), p = document.querySelector('.pdf-page').getBoundingClientRect();
      return m.left >= v.right - 0.5 && p.right <= m.left && m.width === 40; })()`));
    check("the frame starts on the first page", Math.abs(m.frame.y - m.shapes[0].y) < 1, m.frame);
    check("page 3 is landscape on the map too", m.shapes[2].h < m.shapes[0].h * 0.8, m.shapes.slice(0, 3));
    await shot(c, "map-dark-top", { x: m.box.x - 760, y: m.box.y - 52, width: 800, height: m.box.h + 52 });

    // A press on page 30's shape goes to page 30.
    const s30 = m.shapes[29];
    await mouse(c, "mousePressed", m.box.x + 20, m.box.y + s30.y + s30.h / 2);
    await mouse(c, "mouseReleased", m.box.x + 20, m.box.y + s30.y + s30.h / 2);
    await until(async () => (await mapState(c)).field === "30", 5000, "page 30");
    m = await mapState(c);
    check("a press on page 30's shape goes to page 30's top", Math.abs(m.top - (m.pageTops[29] - 24)) < 2, { top: m.top, want: m.pageTops[29] - 24 });
    check("the frame moved to page 30", shapeAt(m.shapes, m.frame.y + 1) === 29 || Math.abs(m.frame.y - s30.y) < 3, { frame: m.frame, s30 });

    // The frame follows the wheel.
    const before = m.frame.y;
    const mid = { x: m.box.x - 300, y: m.box.y + m.box.h / 2 };
    for (let i = 0; i < 10; i++) { await c.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: mid.x, y: mid.y, deltaX: 0, deltaY: -300 }); await sleep(30); }
    await sleep(400);
    m = await mapState(c);
    const under = shapeAt(m.shapes, m.frame.y + 0.5);
    check("the frame follows a wheel scroll, onto the page being read", m.frame.y < before - 5 && Math.abs(under + 1 - Number(m.field)) <= 1, { before, after: m.frame.y, under: under + 1, field: m.field });

    // A drag of the frame scrolls the pages with it.
    const grabY = m.box.y + m.frame.y + m.frame.h / 2, topBefore = m.top, frameBefore = m.frame.y;
    await mouse(c, "mousePressed", m.box.x + 20, grabY);
    for (let k = 1; k <= 10; k++) { await mouse(c, "mouseMoved", m.box.x + 20, grabY + k * 8); await sleep(20); }
    await mouse(c, "mouseReleased", m.box.x + 20, grabY + 80);
    await sleep(400);
    m = await mapState(c);
    check("a drag of the frame scrolls the pages, the frame staying under the pointer", m.top > topBefore + 1000 && Math.abs(m.frame.y - (frameBefore + 80)) < 3,
      { top: [topBefore, m.top], frame: [frameBefore, m.frame.y] });

    // Find: hits on pages 5, 10, … 40, at the word's line, 43% down its page.
    await evalIn(c, `document.querySelector('.pdf-view').focus(); window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ${MOD_KEY}: true, bubbles: true })); true`);
    await until(() => evalIn(c, `!!document.querySelector('.pdf-find-field')`), 5000, "find field");
    await evalIn(c, `(() => { const f = document.querySelector('.pdf-find-field'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(f, "lighthouse"); f.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
    await until(() => evalIn(c, `/of 8/.test(document.querySelector('.pdf-find-count')?.textContent ?? '')`), 15000, "8 hits");
    await sleep(500);
    m = await mapState(c);
    const landed = m.hits.map((y) => { const i = shapeAt(m.shapes, y); return { page: i + 1, at: i < 0 ? null : +((y - m.shapes[i].y) / m.shapes[i].h).toFixed(2) }; });
    const cur = shapeAt(m.shapes, m.current[0]) + 1;
    check("find's hits are ticks on pages 5, 10, … 40, at the word's line, the current one apart", landed.length === 8 && m.current.length === 1
      && landed.every((l) => l.page % 5 === 0 && l.at > 0.3 && l.at < 0.56) && cur === Number(m.field), { landed, current: cur, field: m.field });
    await shot(c, "map-dark-find", { x: m.box.x - 760, y: m.box.y - 52, width: 800, height: m.box.h + 52 });

    // A press on the map, made while the find field has the keyboard, draws no focus ring anywhere.
    await evalIn(c, `document.querySelector('.pdf-find-field').focus(); true`);
    const s5 = m.shapes[4];
    await mouse(c, "mousePressed", m.box.x + 20, m.box.y + s5.y + s5.h / 2);
    await mouse(c, "mouseReleased", m.box.x + 20, m.box.y + s5.y + s5.h / 2);
    await until(async () => (await mapState(c)).field === "5", 5000, "page 5");
    const rings = await evalIn(c, `(() => { const a = document.activeElement; return { active: a?.className ?? null, ring: [...document.querySelectorAll('.pdf-map, .pdf-view')].filter((e) => e.matches(':focus-visible')).map((e) => e.className) }; })()`);
    check("a mouse press on the map leaves it the keyboard and draws no focus ring", rings.active === "pdf-map" && rings.ring.length === 0, rings);

    // Themes, with find up.
    const grounds = new Set();
    for (const [mode, name, label] of [["light", "realm", "light"], ["dark", "one", "one-dark"], ["light", "one", "one-light"], ["dark", "rosepine", "rosepine-dark"], ["light", "rosepine", "rosepine-dawn"], ["dark", "realm", "dark"]]) {
      const worn = await theme(c, mode, name);
      grounds.add(await evalIn(c, `getComputedStyle(document.querySelector('.pdf-body')).backgroundColor + " " + getComputedStyle(document.querySelector('.pdf-map-pages')).fill`));
      const b = (await mapState(c)).box;
      await shot(c, `map-${label}`, { x: b.x - 760, y: b.y - 52, width: 800, height: b.h + 52 });
      console.log("THEME", label, worn);
    }
    check("each of the six faces paints the map differently", grounds.size === 6, [...grounds]);
    await evalIn(c, `(() => { const f = document.querySelector('.pdf-find-field'); f?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); return true; })()`);

    // 2. Six hundred pages merge.
    await openFile(c, "book.pdf");
    await sleep(800);
    m = await mapState(c);
    check("a 600-page file merges into bands, well under a shape a page", m.merged && m.shapes.length > 50 && m.shapes.length < 220, { merged: m.merged, shapes: m.shapes.length });
    const foot = m.shapes.at(-3);
    await mouse(c, "mousePressed", m.box.x + 20, m.box.y + foot.y + 1);
    await mouse(c, "mouseReleased", m.box.x + 20, m.box.y + foot.y + 1);
    await until(async () => Number((await mapState(c)).field) > 560, 5000, "near the end");
    m = await mapState(c);
    check("a press near the foot of a 600-page map goes near the end", Number(m.field) > 560, { field: m.field, frame: m.frame });
    // The keyboard still finds it: Tab from the pages lands on the map, and the map shows its ring.
    await evalIn(c, `document.querySelector('.pdf-view').focus(); true`);
    await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await sleep(200);
    check("Tab from the pages reaches the map, which shows the keyboard's ring", await evalIn(c, `document.activeElement?.classList.contains('pdf-map') && document.activeElement.matches(':focus-visible')`));
    await evalIn(c, `document.activeElement.blur(); true`);
    await until(() => evalIn(c, `document.querySelectorAll('.pdf-page[data-painted]').length >= 1`), 20000, "the end painted");
    await sleep(1500);
    await shot(c, "map-dark-long", { x: m.box.x - 760, y: m.box.y - 52, width: 800, height: m.box.h + 52 });

    // 3. One page, and a narrow pane.
    await openFile(c, "japanese.pdf");
    await sleep(500);
    check("a one-page file draws no map", (await mapState(c)) === null);
    await openFile(c, "lecture.pdf");
    await sleep(500);
    await c.send("Emulation.setDeviceMetricsOverride", { width: 760, height: 900, deviceScaleFactor: 2, mobile: false });
    await sleep(800);
    const narrow = await evalIn(c, `document.querySelector('.pdf-body').clientWidth`);
    check("a narrow pane draws no map", narrow < 560 ? (await mapState(c)) === null : true, { body: narrow });
    if (narrow >= 560) console.log("NOTE the pane stayed wider than 560 at a 760px window; narrow case not reached");
    await shot(c, "map-dark-narrow");
    await c.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    await looks(c, home);
    const errs = c.events.filter((e) => /^(ERROR|EXC)/.test(e) && !e.includes("Autofill"));
    check("no renderer errors", errs.length === 0, errs.slice(0, 6));
  } finally { await stop(); }
  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
}

async function speed() {
  const results = { order: ORDER, launches: [] };
  for (let n = 0; n < ORDER.length; n++) {
    const build = ORDER[n];
    try {
      await withBuild(build, async () => {
        const { c, stop } = await boot();
        try {
          const book = await measureScroll(c, "book.pdf");
          const dense = await measureScroll(c, "dense.pdf");
          results.launches.push({ n, build, warmup: n === 0, book, dense });
          console.log(`${n} ${build}${n === 0 ? " (warm-up)" : ""} book ${js(book)} dense ${js(dense)}`);
        } finally { await stop(); }
      });
    } catch (e) {
      console.log(`${n} ${build} FAILED ${e.message}`);
      results.launches.push({ n, build, error: e.message });
    }
    fs.writeFileSync(path.join(OUT, "results.json"), js(results, null, 2));
  }
  const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
  const lines = [];
  for (const file of ["book", "dense"]) for (const build of [...new Set(ORDER)]) {
    const rows = results.launches.filter((l) => !l.warmup && !l.error && l.build === build).map((l) => l[file]);
    const sum = (k) => { const xs = rows.map((r) => r[k]); return `${median(xs)} (${Math.min(...xs)}–${Math.max(...xs)})`; };
    lines.push(`${file} ${build} n=${rows.length} fps ${sum("fps")} worstGap ${sum("worstGapMs")} style ${sum("styleMsPerSec")} layout ${sum("layoutMsPerSec")} map ${rows.every((r) => r.map)}`);
  }
  fs.writeFileSync(path.join(OUT, "summary.txt"), lines.join("\n") + "\n");
  console.log(lines.join("\n"));
}

(SPEED ? speed() : checks()).catch((e) => { console.error("FATAL", e.stack ?? e.message); process.exitCode = 1; })
  .finally(() => setTimeout(() => process.exit(process.exitCode ?? 0), 500));
