/**
 * Temporary (tmp/speed-right-pane-report): the right pane's speed, two builds of the app in alternating
 * launches on one machine, the same scenes in each.
 *
 *   LIVE_ORDER=a,a,b,b,a LIVE_SIZE=small LIVE_DO=switch,space,open,kinds,drag,mem node apps/desktop/scripts/right-pane-live.mjs
 *
 * Each name in LIVE_ORDER is a folder apps/desktop/out-<name> (and apps/server/dist-<name>), swapped in
 * for one launch. The first launch is a warm-up and is kept apart. LIVE_SIZE=big adds made-up data:
 * 12 spaces with 25 sessions each and 5,000 Library rows. LIVE_PROFILE=1 takes CPU profiles of the
 * slow paths instead of timing them. Rows go to results.json in LIVE_OUT_DIR.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { textPdf } from "./pdf-fixtures.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "right-pane-live");
fs.mkdirSync(OUT, { recursive: true });
const ORDER = (process.env.LIVE_ORDER ?? "b,a,b").split(",").map((s) => s.trim()).filter(Boolean);
const SIZE = process.env.LIVE_SIZE ?? "small";
const DO = new Set((process.env.LIVE_DO ?? "switch,space,open,kinds,drag,mem").split(","));
const N = Number(process.env.LIVE_N ?? 12);
const PROFILE = process.env.LIVE_PROFILE === "1";
const onCi = process.env.GITHUB_ACTIONS === "true";
const js = JSON.stringify;
const results = { order: ORDER, size: SIZE, n: N, profile: PROFILE, launches: [] };
const write = () => fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
const q = (xs, p) => { const s = xs.filter((x) => typeof x === "number" && Number.isFinite(x)).sort((a, b) => a - b); return s.length ? +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(1) : null; };
const stats = (xs) => { const v = xs.filter((x) => typeof x === "number" && Number.isFinite(x)); return { n: v.length, median: q(v, 0.5), p95: q(v, 0.95), worst: v.length ? +Math.max(...v).toFixed(1) : null }; };
const machine = () => ({ load1: +os.loadavg()[0].toFixed(2), freeMB: Math.round(os.freemem() / 1048576) });

/* ── WindowServer's footprint, on a runner (sudo works there, nowhere else this runs) ───────────── */
function windowServer() {
  if (!onCi || process.platform !== "darwin") return null;
  try {
    const raw = execFileSync("sudo", ["-n", "footprint", "WindowServer"], { encoding: "utf8", timeout: 30_000 });
    const m = /Footprint:\s*([\d.]+)\s*([KMG]B)/i.exec(raw) ?? /phys_footprint:\s*([\d.]+)\s*([KMG]B)/i.exec(raw);
    const mb = m ? Number(m[1]) * ({ KB: 1 / 1024, MB: 1, GB: 1024 }[m[2].toUpperCase()] ?? 1) : null;
    return { mb: mb === null ? null : Math.round(mb), head: raw.split("\n").slice(0, 6).join(" | ").slice(0, 400) };
  } catch (err) { return { error: String(err.message).slice(0, 200) }; }
}

/* ── Fixtures, made here so nothing personal rides along ──────────────────────────────────────── */
const fxDir = fs.mkdtempSync(path.join(os.tmpdir(), "right-pane-fx-"));
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
function png(w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) { raw[y * (w * 3 + 1)] = 0; for (let x = 0; x < w; x++) { const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = (x * 7 + y) & 255; raw[o + 1] = (y * 5 ^ x) & 255; raw[o + 2] = ((x * y) >> 6) & 255; } }
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
const PARA = "The loader reads each item, checks its hash against the cache and writes the result beside it. A miss costs one read and one write; a hit costs a stat. ";
const FILES = {
  "notes.md": `# Notes MARKERMD\n\n${Array.from({ length: 220 }, (_, i) => `## Part ${i}\n\n${PARA.repeat(3)}\n\n- one\n- two\n\n\`\`\`ts\nconst x${i} = await load(${i});\n\`\`\`\n`).join("\n")}`,
  "page.html": `<!doctype html><meta charset="utf-8"><title>Page</title><body style="font:15px system-ui;margin:24px">${Array.from({ length: 600 }, (_, i) => `<h3>Section ${i}</h3><p>${PARA}</p>`).join("")}</body>`,
  "doc.pdf": textPdf(40, 30),
  "pic.png": png(1600, 1200),
};
for (const [f, data] of Object.entries(FILES)) fs.writeFileSync(path.join(fxDir, f), data);

/* ── A local site with four pages ─────────────────────────────────────────────────────────────── */
const server = createServer((req, res) => {
  const n = (req.url ?? "").split("/page/")[1] ?? "0";
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
  res.end(`<!doctype html><title>Page ${n}</title><body style="font:15px system-ui;margin:24px;background:hsl(${(Number(n) * 67) % 360} 60% 92%)"><h1>Page ${n}</h1><p>${PARA.repeat(20)}</p></body>`);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const site = `http://127.0.0.1:${server.address().port}`;

const scriptFile = path.join(fxDir, "fake-script.json");
const WORDS = Array.from({ length: 4000 }, (_, i) => ["loader", "cache", "hash", "read", "write", "item", "result", "stat"][i % 8]).join(" ");
fs.writeFileSync(scriptFile, js([{ on: "STREAMNOW", emit: [{ kind: "text", text: WORDS, paceMs: 12 }, { kind: "text", text: "Done." }] }]));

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

const STORE = `(() => { if (window.__S) return window.__S; for (const el of [document.querySelector('.app'), ...document.querySelectorAll('#root *')].filter(Boolean).slice(0, 400)) {
  const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$')); if (!k) continue;
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function' && 'selectSpace' in v.getState()) return (window.__S = v); } } return null; })()`;
const WIN = `require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]`;
// Every view's setBounds / setVisible and every set-bounds message, timestamped on main.
const INSTRUMENT = `(() => {
  if (globalThis.__rp) return "already";
  const { WebContentsView, ipcMain } = require("electron");
  const L = globalThis.__rp = { bounds: [], vis: [], ipc: [] };
  const cap = (a) => { if (a.length > 40000) a.splice(0, 20000); };
  const sb = WebContentsView.prototype.setBounds, sv = WebContentsView.prototype.setVisible;
  WebContentsView.prototype.setBounds = function (b) { const t0 = performance.now(); const r = sb.call(this, b); L.bounds.push({ t: performance.timeOrigin + t0, wc: this.webContents?.id, b, cost: performance.now() - t0 }); cap(L.bounds); return r; };
  WebContentsView.prototype.setVisible = function (v) { const t0 = performance.now(); const r = sv.call(this, v); L.vis.push({ t: performance.timeOrigin + t0, wc: this.webContents?.id, v }); cap(L.vis); return r; };
  ipcMain.prependListener("browser:set-bounds", (e, id, rect, dpr, visible) => { L.ipc.push({ t: Date.now(), id, rect, visible }); cap(L.ipc); });
  return "ok"; })()`;

/** Swaps out-<build> in as out for one launch, and back after. */
const OUT_DIR = path.join(desktopRoot, "out");
async function withBuild(build, fn) {
  const from = path.join(desktopRoot, `out-${build}`);
  if (!fs.existsSync(from)) return fn(); // one build only: run what is in out/
  if (fs.existsSync(OUT_DIR)) throw new Error(`${OUT_DIR} is in the way`);
  const dist = path.join(desktopRoot, "../server/dist");
  fs.renameSync(from, OUT_DIR);
  fs.renameSync(`${dist}-${build}`, dist);
  try { return await fn(); } finally { fs.renameSync(OUT_DIR, from); fs.renameSync(dist, `${dist}-${build}`); }
}

/** Made-up scale: spaces full of sessions, and Library rows written straight into the index. */
async function seedBig(api, home, profileId, L) {
  const t0 = Date.now();
  const sessionIds = [];
  for (let s = 0; s < 12; s++) {
    const sp = await api.call("spaces.create", { profileId, name: `Project ${s + 1}`, icon: "folder" });
    for (let k = 0; k < 25; k++) {
      const made = await api.call("sessions.create", { spaceId: sp.id, agentKind: "fake", permissionMode: "default", title: `Task ${s + 1}.${k + 1}` });
      sessionIds.push(made.session.id);
    }
  }
  const db = fs.readdirSync(home).find((f) => f === "realm.db") ? path.join(home, "realm.db") : null;
  let rows = null;
  if (db) {
    const exts = ["md", "pdf", "png", "html", "ts", "json", "txt", "jpg"];
    const values = Array.from({ length: 5000 }, (_, i) => {
      const ext = exts[i % exts.length];
      return `('syn-${i}', '${sessionIds[i % sessionIds.length]}', ${1_000_000 + i}, 'input', '/synthetic/p${i % 40}/file-${i}.${ext}', 'file-${i}.${ext}', '${ext}', ${Date.now() - i * 60_000})`;
    });
    const sql = `PRAGMA busy_timeout=10000; BEGIN; INSERT OR IGNORE INTO artifacts (id, session_id, seq, kind, path, name, ext, ts) VALUES ${values.join(",")}; COMMIT; SELECT COUNT(*) FROM artifacts;`;
    try { rows = Number(execFileSync("sqlite3", [db], { input: sql, encoding: "utf8" }).trim().split("\n").at(-1)); }
    catch (err) { L.notes.push(`seed artifacts failed: ${String(err.message).slice(0, 200)}`); }
  }
  L.seed = { sessions: sessionIds.length, spaces: 12, artifacts: rows, ms: Date.now() - t0 };
  console.log(`seeded ${js(L.seed)}`);
}

async function launch(build, n, warm) {
  const L = { build, n, warm, size: SIZE, notes: [], phases: {}, errors: {} };
  results.launches.push(L);
  const app = await launchLiveApp({
    name: "right-pane", inspect: true, timeoutMs: 90_000,
    env: { REALM_HTML_MENUS: "1", REALM_LIVE_SCRATCH: "1", REALM_FAKE_SCRIPT: scriptFile },
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  });
  const { page, main } = app;
  const P = (e) => page.eval(e), M = (e) => main.eval(e);
  let api = null;
  try {
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await M(`(() => { const w = ${WIN}; w.setSize(1600, 1000); return true; })()`);
    await setupLiveSpace(page, "Live");
    api = rpc(app.ports.server, await daemonToken(app.home));
    await api.ready;
    const space = (await api.call("spaces.list", {}))[0];
    const made = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title: "Loader work" });
    const sid = made.session.id;
    await until(() => P(`!!${STORE}`), 30_000, "the store");
    await P(`(async () => { await ${STORE}.getState().openItem(${js(made.itemId)}); ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);
    for (const s of await api.call("sessions.list", { spaceId: space.id })) if (s.id !== sid) await api.call("sessions.delete", { id: s.id }).catch(() => {});
    await until(() => P(`!document.querySelector('.onboarding-ready-shell') && !!document.querySelector('.transcript, .composer, textarea')`), 30_000, "the normal shell");
    if (warm) { L.notes.push("warm-up: booted and set up only"); return; }
    if (SIZE === "big") await seedBig(api, app.home, space.profileId, L);
    await M(INSTRUMENT);
    await P(`(() => { window.__waitFor = (fn, ms = 8000) => new Promise(r => { const t0 = performance.now(); (function f(t) { let ok = false; try { ok = fn() } catch {} if (ok) r(performance.timeOrigin + t); else if (t - t0 > ms) r(null); else requestAnimationFrame(f) })(performance.now()) });
      window.__lo = []; try { new PerformanceObserver(l => { for (const e of l.getEntries()) __lo.push({ start: e.startTime, dur: e.duration }) }).observe({ type: 'long-animation-frame', buffered: false }) } catch {} return true; })()`);
    const tabs = [];
    for (let i = 0; i < 4; i++) {
      const b = await api.call("browsers.create", { spaceId: space.id, url: `${site}/page/${i}` });
      await until(() => P(`${STORE}.getState().openInSidePane(${js(sid)}, ${js(b.itemId)}, { show: true })`), 10_000, "open in side pane");
      tabs.push(b);
    }
    await sleep(2500);
    L.window = await P(`({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio, elements: document.getElementsByTagName('*').length })`);
    const wcOf = () => M(`Object.fromEntries(require("electron").webContents.getAllWebContents().filter(w => !w.isDestroyed() && w.getURL().includes("/page/")).map(w => [w.getURL().split("/page/")[1], w.id]))`);
    const tabCenter = (label) => P(`(() => { const t = [...document.querySelectorAll('.pane-tab')].find(x => x.textContent.trim().startsWith(${js(label)})); if (!t) return null; t.scrollIntoView({ inline: 'nearest' }); const r = t.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`);
    const click = async (pt) => {
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: pt.x, y: pt.y });
      const t = Date.now();
      await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
      await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
      return t;
    };
    const visAfter = (wc, t) => M(`(() => { const e = globalThis.__rp.vis.find(v => v.t >= ${t} && v.v === true && ${wc == null ? "true" : `v.wc === ${wc}`}); return e ? e.t : null })()`);
    const phase = async (name, fn) => {
      if (!DO.has(name)) return;
      try { const ws0 = name === "switch" || name === "drag" ? windowServer() : null; L.phases[name] = await fn(); if (ws0) L.phases[name].windowServer = { before: ws0, after: windowServer() }; }
      catch (err) { L.errors[name] = String(err?.stack ?? err).slice(0, 600); console.log(`${n} ${build} ${name} failed: ${err?.message}`); }
      console.log(`${n} ${build} ${name}: ${js(summarise(name, L.phases[name]))}`);
      write();
    };
    let profiler = null;
    const prof = async (label, fn) => {
      if (!PROFILE) return fn();
      await page.send("Profiler.enable"); await page.send("Profiler.setSamplingInterval", { interval: 200 }); await page.send("Profiler.start");
      try { return await fn(); } finally { const { profile } = await page.send("Profiler.stop"); fs.writeFileSync(path.join(OUT, `cpu-${n}-${build}-${label}.cpuprofile`), js(profile)); L.notes.push(`profile ${label}`); }
    };
    void profiler;

    // 1. Warm browser tab switch: click → the target view made visible on main.
    await phase("switch", () => prof("switch", async () => {
      const rows = [];
      let cur = 3;
      for (let i = 0; i < N; i++) {
        const k = (cur + 1 + (i % 3)) % 4; cur = k;
        const wcs = await wcOf();
        const pt = await tabCenter(`Page ${k}`);
        if (!pt) { rows.push({ err: "no tab" }); continue; }
        const t = await click(pt);
        const shown = await until(() => visAfter(wcs[k] ?? null, t), 8000, "shown").catch(() => null);
        rows.push({ k, ms: shown ? shown - t : null });
        await sleep(400 + Math.random() * 300);
      }
      return { show: stats(rows.map((r) => r.ms)), rows, machine: machine() };
    }));

    // 2. Back to the space from another one.
    await phase("space", () => prof("space", async () => {
      const other = await api.call("spaces.create", { profileId: space.profileId, name: "Away", icon: "folder" });
      await api.call("sessions.create", { spaceId: other.id, agentKind: "fake", permissionMode: "default", title: "Away task" });
      await sleep(800);
      const rows = [];
      for (let i = 0; i < Math.min(N, 8); i++) {
        await P(`(${STORE}.getState().selectSpace(${js(other.id)}), true)`); await sleep(1500);
        const before = await wcOf();
        const t = await P(`(() => { const t = Date.now(); ${STORE}.getState().selectSpace(${js(space.id)}); return t })()`);
        const shown = await until(() => visAfter(null, t), 10_000, "any view shown").catch(() => null);
        const after = await wcOf();
        rows.push({ ms: shown ? shown - t : null, reloaded: js(before) !== js(after) });
        await sleep(600);
      }
      return { show: stats(rows.map((r) => r.ms)), reloads: rows.filter((r) => r.reloaded).length, rows, machine: machine() };
    }));

    // 3. Divider drag at rest, then while the session streams: frames, page lag, set-bounds messages.
    await phase("drag", () => prof("drag", async () => {
      const pt = await tabCenter("Page 0"); if (pt) await click(pt); await sleep(800);
      const one = async () => {
        const h = await P(`(() => { const e = [...document.querySelectorAll('.panel-edge, .resize-handle')].find(x => x.getBoundingClientRect().width > 0); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } })()`);
        await P(`(() => { window.__rect = []; window.__rectOn = true; (function f(t) { const el = [...document.querySelectorAll('.browser-view-host')].find(e => e.getBoundingClientRect().width > 0 && e.checkVisibility()); if (el) { const r = el.getBoundingClientRect(); __rect.push({ t: performance.timeOrigin + t, x: r.x, w: r.width }) } if (window.__rectOn) requestAnimationFrame(f) })(performance.now()); window.__lo = []; return true })()`);
        const t0 = Date.now();
        await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: h.x, y: h.y });
        await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: h.x, y: h.y, button: "left", clickCount: 1 });
        for (let i = 0; i <= 200; i++) {
          await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: h.x - 250 * Math.sin((i / 200) * Math.PI), y: h.y, button: "left", buttons: 1 });
          await sleep(8);
        }
        await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: h.x, y: h.y, button: "left", clickCount: 1 });
        const t1 = Date.now(); await sleep(400);
        const rect = await P(`(window.__rectOn = false, __rect)`);
        const ipc = await M(`globalThis.__rp.ipc.filter(x => x.t >= ${t0} && x.t <= ${t1 + 300})`);
        const bounds = await M(`globalThis.__rp.bounds.filter(x => x.t >= ${t0} && x.t <= ${t1 + 300})`);
        const fd = rect.slice(1).map((r, i) => r.t - rect[i].t);
        const behind = [];
        for (const b of bounds.filter((x) => x.b.width > 0)) { const at = [...rect].reverse().find((r) => r.t <= b.t); if (at) behind.push(Math.abs(Math.ceil(at.x) - b.b.x)); }
        const lo = await P(`__lo.slice()`);
        const ids = new Set(ipc.map((x) => x.id));
        return { durMs: t1 - t0, frames: rect.length, ipcMsgs: ipc.length, ipcIds: ids.size, zeroRect: ipc.filter((x) => !x.rect?.width).length, hiddenMsgs: ipc.filter((x) => x.visible === false).length,
          perFramePerVisible: +(ipc.filter((x) => x.visible !== false && x.rect?.width).length / Math.max(1, rect.length)).toFixed(2),
          setBounds: bounds.length, frameMs: stats(fd), pxBehind: stats(behind), loafs: lo.length, loafWorst: Math.max(0, ...lo.map((x) => x.dur)) };
      };
      const rest = [], streaming = [];
      for (let r = 0; r < 3; r++) { rest.push(await one()); await sleep(600); }
      await api.call("sessions.send", { id: sid, text: "STREAMNOW" });
      await sleep(1500);
      for (let r = 0; r < 3; r++) { streaming.push(await one()); await sleep(600); }
      await until(async () => (await api.call("sessions.list", { spaceId: space.id })).find((s) => s.id === sid)?.status === "idle", 120_000, "stream done").catch(() => L.notes.push("stream still running after drags"));
      return { rest, streaming, machine: machine() };
    }));

    // 4. New browser tab: create → its view shown.
    await phase("open", () => prof("open", async () => {
      const rows = [];
      for (let i = 0; i < 6; i++) {
        const t = Date.now();
        const b = await api.call("browsers.create", { spaceId: space.id, url: `${site}/page/${10 + i}` });
        await P(`${STORE}.getState().openInSidePane(${js(sid)}, ${js(b.itemId)}, { show: true })`);
        const shown = await until(() => M(`(() => { const ids = new Set(require("electron").webContents.getAllWebContents().filter(w => w.getURL().includes("/page/${10 + i}")).map(w => w.id)); const e = globalThis.__rp.vis.find(v => v.t >= ${t} && v.v === true && ids.has(v.wc)); return e ? e.t : null })()`), 10_000, "new view shown").catch(() => null);
        rows.push({ ms: shown ? shown - t : null });
        await sleep(600);
      }
      return { show: stats(rows.map((r) => r.ms)), rows, liveViews: Object.keys(await wcOf()).length, machine: machine() };
    }));

    // 5. Documents and a terminal as tabs of the same side pane: first opens, pane-tab switches, doc-tab switches.
    await phase("kinds", async () => {
      const root = await P(`(() => { const s = ${STORE}.getState(); const sp = (s.spaces ?? []).find(x => x.id === s.activeSpaceId); return Object.values(sp ?? {}).find(v => typeof v === 'string' && v.startsWith('/')) ?? null })()`);
      if (!root) throw new Error("no space folder");
      for (const f of Object.keys(FILES)) fs.copyFileSync(path.join(fxDir, f), path.join(root, f));
      fs.writeFileSync(path.join(root, "readme.txt"), "A plain file, opened first so the Documents pane exists before the timed opens.\n");
      const slot = `[...document.querySelectorAll('.panel[data-tabbed] .pane-slot')].find(e => !e.hidden)`;
      const anySlot = `[...document.querySelectorAll('.panel .pane-slot')].filter(e => !e.hidden && e.querySelector('.documents-body'))[0]`;
      const shownIn = (s, f) => ({
        "notes.md": `() => { const s = ${s}; return !!s && s.innerText.includes('MARKERMD') }`,
        "page.html": `() => { const s = ${s}; return !!s && !s.innerText.includes('MARKERMD') && !![...s.querySelectorAll('iframe')].find(x => x.offsetParent && x.getBoundingClientRect().height > 50) }`,
        "doc.pdf": `() => { const s = ${s}; return !!s && !s.innerText.includes('MARKERMD') && !![...s.querySelectorAll('.pdf-view .pdf-page canvas')].find(x => x.offsetParent && x.getBoundingClientRect().height > 50) }`,
        "pic.png": `() => { const s = ${s}; const e = s && [...s.querySelectorAll('img')].find(x => x.offsetParent && x.getBoundingClientRect().height > 50 && (x.currentSrc || '').includes('pic')); return !!e && e.complete && e.naturalWidth > 0 }`,
      })[f];
      const first = {};
      { const t = Date.now(); await P(`${STORE}.getState().openDocumentPath(${js(path.join(root, "readme.txt"))}, null, null, { beside: true })`).catch((e) => L.notes.push(`open readme: ${e.message}`));
        const at = await P(`__waitFor(() => { const s = ${anySlot}; return !!s && s.innerText.includes('A plain file') })`); first.paneFirst = at ? at - t : null; await sleep(1500); }
      await prof("firstopen", async () => {
        for (const f of Object.keys(FILES)) {
          const w = P(`__waitFor(${shownIn(anySlot, f)})`);
          const t = Date.now();
          await P(`${STORE}.getState().openDocumentPath(${js(path.join(root, f))}, null, null, { beside: true })`).catch((e) => L.notes.push(`open ${f}: ${e.message}`));
          const at = await w; first[f] = at ? at - t : null; await sleep(1500);
        }
      });
      const leaf = await P(`document.querySelector('.panel[data-tabbed]')?.dataset.leafId ?? null`);
      await P(`${STORE}.getState().newTerminal(${js(leaf)})`).catch((e) => L.notes.push(`terminal: ${e.message}`));
      await sleep(1500);
      await P(`(async () => { const s = ${STORE}.getState(); for (const i of (s.items ?? []).filter(i => i.spaceId === s.activeSpaceId && (i.kind === 'terminal' || i.kind === 'documents'))) await s.openInSidePane(${js(sid)}, i.id, { show: true }); return true })()`);
      await sleep(2500);
      const paneTabs = await P(`[...document.querySelectorAll('.pane-tab')].map(t => t.textContent.trim().slice(0, 30))`);
      const docLabel = paneTabs.find((t) => /^Documents/.test(t)) ?? null;
      const termLabel = paneTabs.find((t) => /Terminal|zsh|bash|live/i.test(t) && !/^Page/.test(t)) ?? null;
      const ready = {
        docs: `() => { const s = ${slot}; const b = s && s.querySelector('.documents-body'); return !!b && (b.innerText.length > 200 || !![...b.querySelectorAll('canvas, img, iframe')].find(x => x.getBoundingClientRect().height > 50)) }`,
        term: `() => { const s = ${slot}; const t = s && s.querySelector('.terminal-pane'); return !!t && !!t.querySelector('.xterm-screen, .xterm-rows, canvas') }`,
      };
      const rows = [];
      await prof("panetabs", async () => {
        for (let i = 0; i < Math.ceil(N / 2); i++) {
          for (const [label, kind] of [[docLabel, "docs"], ["Page 0", "browser"], [termLabel, "term"], ["Page 0", "browser"]]) {
            if (!label) continue;
            const wcs = await wcOf();
            const pt = await tabCenter(label); if (!pt) { rows.push({ kind, ms: null }); continue; }
            let ms;
            if (kind === "browser") { const t = await click(pt); const sh = await until(() => visAfter(wcs["0"] ?? null, t), 8000, "browser").catch(() => null); ms = sh ? sh - t : null; }
            else { const w = P(`__waitFor(${ready[kind]})`); const t = await click(pt); const at = await w; ms = at ? at - t : null; }
            rows.push({ kind, ms });
            await sleep(300 + Math.random() * 200);
          }
        }
      });
      const by = (k) => stats(rows.filter((r) => r.kind === k).map((r) => r.ms));
      const drows = [];
      if (docLabel) {
        await click(await tabCenter(docLabel)); await sleep(1200);
        await prof("doctabs", async () => {
          for (let i = 0; i < Math.ceil(N / 2); i++) for (const f of Object.keys(FILES)) {
            const r = await P(`(() => { const b = [...document.querySelectorAll('.documents-tab')].find(b => (b.dataset.path ?? b.querySelector('[title]')?.getAttribute('title') ?? '').endsWith(${js(f)}) || b.textContent.includes(${js(f.split(".")[0])})); if (!b) return null; b.scrollIntoView({ inline: 'nearest' }); const x = b.getBoundingClientRect(); return { x: x.x + Math.min(30, x.width / 2), y: x.y + x.height / 2 } })()`);
            if (!r) { drows.push({ f, ms: null }); continue; }
            const w = P(`__waitFor(${shownIn(slot, f)})`);
            const t = await click(r); const at = await w;
            drows.push({ f, ms: at ? at - t : null });
            await sleep(300);
          }
        });
      }
      const byF = (f) => stats(drows.filter((r) => r.f === f).map((r) => r.ms));
      return { first, paneTabs, docLabel, termLabel, toDocs: by("docs"), toTerm: by("term"), toBrowser: by("browser"),
        docSwitch: { md: byF("notes.md"), html: byF("page.html"), pdf: byF("doc.pdf"), image: byF("pic.png") }, rows, drows, machine: machine() };
    });

    // 6. Memory: each process, labelled; hidden pages are the browser views not showing.
    await phase("mem", async () => {
      const shownWc = await M(`(() => { const v = require("electron").BrowserWindow.getAllWindows().flatMap(w => w.contentView.children).filter(v => v.webContents && v.getVisible?.()); return v.map(x => x.webContents.id) })()`).catch(() => []);
      const procs = await M(`(() => { const { app, webContents } = require("electron"); const shown = new Set(${js(shownWc)}); const of = {}; for (const w of webContents.getAllWebContents()) { if (w.isDestroyed()) continue; const u = w.getURL(); of[w.getOSProcessId()] = u.includes("/page/") ? (shown.has(w.id) ? "page-shown" : "page-hidden") : u.startsWith("file:") || u.includes("localhost") ? "app" : u.slice(0, 24); }
        return app.getAppMetrics().map(m => ({ type: m.type, kind: of[m.pid] ?? m.type, mb: Math.round(m.memory.workingSetSize / 1024) })) })()`);
      const hidden = procs.filter((p) => p.kind === "page-hidden").map((p) => p.mb);
      return { hiddenPageMB: stats(hidden), appRendererMB: procs.find((p) => p.kind === "app")?.mb ?? null, total: procs.reduce((a, p) => a + p.mb, 0), procs };
    });
  } finally { api?.close(); await app.stop(); }
}

function summarise(name, r) {
  if (!r) return null;
  switch (name) {
    case "switch": case "space": case "open": return r.show;
    case "drag": return { rest: r.rest.map((x) => [x.frameMs.p95, x.ipcMsgs, x.zeroRect, x.pxBehind?.worst]), streaming: r.streaming.map((x) => [x.frameMs.p95, x.ipcMsgs, x.zeroRect, x.pxBehind?.worst]), ws: r.windowServer };
    case "kinds": return { first: r.first, toDocs: r.toDocs, toTerm: r.toTerm, toBrowser: r.toBrowser, docSwitch: r.docSwitch };
    case "mem": return { hiddenPageMB: r.hiddenPageMB, app: r.appRendererMB };
    default: return null;
  }
}

process.on("unhandledRejection", (err) => console.log(`unhandled: ${err?.stack ?? err}`));
results.windowServerStart = windowServer();
let bad = 0;
for (const [i, build] of ORDER.entries()) {
  try { await withBuild(build, () => launch(build, i, i === 0)); }
  catch (err) { bad++; const L = results.launches.at(-1); if (L) L.error = String(err?.stack ?? err).slice(0, 800); console.log(`${i} ${build} failed: ${err?.stack ?? err}`); if (bad >= 3) break; }
  write();
}
results.windowServerEnd = windowServer();
write();
server.close();
fs.rmSync(fxDir, { recursive: true, force: true });
process.exit(0);
