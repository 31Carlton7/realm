/**
 * Live check: how closely a web page follows the divider beside it, and how smoothly the sidebar folds.
 *
 *   pnpm build && node apps/desktop/scripts/divider-drag-live.mjs
 *   LIVE_PARTS=plain,wall LIVE_RUNS=5 node apps/desktop/scripts/divider-drag-live.mjs
 *
 * The scene: a long chat (code, tables, tool cards from the scripted agent) with a local feed page
 * beside it in a browser pane. Each part ("plain", "wall" for a wallpaper behind the panes) drags the
 * divider between them with mouse events sent at 60 a second, LIVE_RUNS times, then folds and opens
 * the sidebar LIVE_RUNS times.
 *
 * The page is a native view main lays over the window, so a capture of the window misses it. What is
 * recorded instead: in the window, the divider's and the page placeholder's left edge after every
 * layout; in main, every rect the page's view is given. The gap is the distance between the two at
 * each frame. Then one traced drag and one traced fold say what the time went on: a Chromium trace
 * (every process's main thread), main's own JS profile, and the window's JS profile.
 *
 * Rows go to results.json in LIVE_OUT_DIR and LIVE_OUT.
 */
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
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-divider-drag-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });
const PARTS = (process.env.LIVE_PARTS ?? "short,long,long-wall").split(",").map((s) => s.trim()).filter(Boolean);
const RUNS = Number(process.env.LIVE_RUNS ?? 5);
const DO = new Set((process.env.LIVE_DO ?? "drag,resize,profile,fold").split(","));
const js = JSON.stringify;

const results = { parts: {} };
const write = (name, data) => { for (const dir of outs) fs.writeFileSync(path.join(dir, name), typeof data === "string" ? data : JSON.stringify(data, null, 2)); };

/* ── The page: a long feed of posts with pictures, laid out again at every width ─────────────── */
const svg = (n) => `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${(n * 47) % 360},70%,55%)"/><stop offset="1" stop-color="hsl(${(n * 47 + 120) % 360},70%,35%)"/></linearGradient></defs>
<rect width="1200" height="675" fill="url(#g)"/>${Array.from({ length: 24 }, (_, i) => `<circle cx="${(i * 97 + n * 13) % 1200}" cy="${(i * 61 + n * 29) % 675}" r="${20 + (i * 7) % 60}" fill="rgba(255,255,255,0.${(i % 8) + 1})"/>`).join("")}</svg>`;
const LOREM = "Shipping a new build today. The release notes cover the sync fixes, the faster search and a cleaner settings page; the migration runs on first launch and takes a few seconds on a big library. Thread below with the numbers and a short clip of the new onboarding.".split(" ");
const words = (n, seed) => Array.from({ length: n }, (_, i) => LOREM[(i * 7 + seed) % LOREM.length]).join(" ");
const post = (n) => `<article><img class="av" src="/img/${n % 40}.svg" alt=""><div class="body">
<header><b>Poster ${n % 37}</b> <span>@handle${n % 37} · ${(n % 23) + 1}h</span></header>
<p>${words(30 + (n % 5) * 12, n)}</p>${n % 3 === 0 ? "" : `<img class="pic" src="/img/${(n * 3) % 40}.svg" alt="">`}
<footer><span>♡ ${n * 13 % 900}</span><span>↻ ${n * 7 % 300}</span><span>💬 ${n * 3 % 120}</span></footer></div></article>`;
const PAGE = `<!doctype html><meta charset="utf-8"><title>Feed</title>
<style>body{margin:0;font:15px/1.4 system-ui;background:#000;color:#e7e9ea}
.wrap{display:flex;justify-content:center}.side{flex:0 1 260px;padding:12px;border-right:1px solid #2f3336}
.side a{display:block;padding:12px;font-size:20px}.feed{flex:0 1 600px;min-width:0;border-right:1px solid #2f3336}
.trends{flex:0 1 340px;padding:12px}.trends div{padding:10px;border-bottom:1px solid #2f3336}
article{display:flex;gap:12px;padding:12px 16px;border-bottom:1px solid #2f3336}.av{width:40px;height:40px;border-radius:50%;flex:none}
.body{min-width:0;flex:1}header span{color:#71767b}.pic{width:100%;height:auto;border-radius:16px;border:1px solid #2f3336;margin-top:8px}
footer{display:flex;justify-content:space-between;color:#71767b;margin-top:8px;max-width:420px}
@media (max-width:1000px){.trends{display:none}}@media (max-width:700px){.side{display:none}}</style>
<div class="wrap"><nav class="side">${["Home", "Explore", "Notifications", "Messages", "Lists", "Profile"].map((s) => `<a>${s}</a>`).join("")}</nav>
<main class="feed">${Array.from({ length: 200 }, (_, i) => post(i)).join("")}</main>
<aside class="trends">${Array.from({ length: 12 }, (_, i) => `<div><small>Trending</small><br><b>#topic${i}</b><br><small>${i * 1300} posts</small></div>`).join("")}</aside></div>`;
const server = createServer((req, res) => {
  const m = /^\/img\/(\d+)\.svg$/.exec(req.url ?? "");
  if (m) return res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "max-age=3600" }).end(svg(Number(m[1])));
  res.writeHead(200, { "Content-Type": "text/html" }).end(PAGE);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const site = `http://127.0.0.1:${server.address().port}/`;

/* ── The chat: one long turn of headings, prose, code, tables and tool cards ────────────────── */
const CODE = Array.from({ length: 14 }, (_, i) => `  const step${i} = await load(items[${i}], { retries: ${i % 3}, timeoutMs: ${1000 + i * 250} });`).join("\n");
const TABLE = ["| Build | Cold start | Warm start | Memory |", "|---|---|---|---|", ...Array.from({ length: 6 }, (_, i) => `| 1.${i}.0 | ${900 - i * 40} ms | ${300 - i * 9} ms | ${410 + i * 12} MB |`)].join("\n");
const block = (i) => `## Part ${i + 1}: the loader\n\n${words(80, i)}. ${words(60, i + 3)}.\n\n\`\`\`ts\nexport async function run${i}(items: Item[]) {\n${CODE}\n}\n\`\`\`\n\n${TABLE}\n\n${words(50, i + 5)}.`;
const steps = (n) => Array.from({ length: n }, (_, i) => [
  { kind: "text", text: block(i) },
  { kind: "tool", name: "Bash", input: { command: `pnpm vitest run src/loader-${i}.test.ts` }, result: Array.from({ length: 12 }, (_, k) => ` ✓ loader ${i}.${k} (${k * 3} ms)`).join("\n") },
  { kind: "tool", name: "Read", input: { file_path: `/work/app/src/loader-${i}.ts` }, result: CODE },
]).flat();
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-divider-drag-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
const CHATS = { short: { trigger: "SHORTCHAT", blocks: 3 }, long: { trigger: "LONGCHAT", blocks: 120 } };
fs.writeFileSync(scriptFile, js(Object.values(CHATS).map((c) => ({ on: c.trigger, emit: steps(c.blocks) }))));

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

/* ── Numbers ─────────────────────────────────────────────────────────────────────────────────── */
const q = (xs, p) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return +s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(1); };
const stats = (xs) => ({ n: xs.length, median: q(xs, 0.5), p95: q(xs, 0.95), worst: xs.length ? +Math.max(...xs).toFixed(1) : null });

/** In the window: after every layout, where the divider and the page's placeholder are. */
const PROBE = `(() => {
  if (window.__drag) return true;
  const st = window.__drag = { on: false, frames: [], loaf: [], frame: 0 };
  const handleEl = () => document.querySelector('.panel-edge');
  const sample = () => {
    if (!st.on) return;
    const h = st.handle, ph = st.holder;
    const hr = h.getBoundingClientRect(), pr = ph.getBoundingClientRect();
    const last = st.frames[st.frames.length - 1];
    const tr = document.querySelector('.transcript');
    const row = { f: st.frame, t: performance.timeOrigin + performance.now(), handle: hr.right, holder: pr.left, holderW: pr.width, win: innerWidth,
      bottom: tr ? Math.round(tr.scrollHeight - tr.scrollTop - tr.clientHeight) : null, chatW: tr ? tr.clientWidth : null };
    if (last && last.f === st.frame) st.frames[st.frames.length - 1] = row; else st.frames.push(row);
  };
  st.ticks = [];
  const tick = (t) => { st.frame++; if (st.on) st.ticks.push(performance.timeOrigin + t); sample(); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  st.ro = new ResizeObserver(sample);
  st.arm = () => {
    st.handle = handleEl(); if (!st.handle) return false; st.holder = document.querySelector('.browser-pane .browser-view-host');
    if (!st.holder) return false;
    st.ro.disconnect();
    st.ro.observe(document.querySelector('.transcript') ?? st.holder); st.ro.observe(st.holder);
    return true;
  };
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (st.on) st.loaf.push({ t: performance.timeOrigin + e.startTime, d: e.duration, block: e.blockingDuration,
      scripts: (e.scripts ?? []).map((s) => ({ d: s.duration, fn: s.sourceFunctionName, inv: s.invoker, src: (s.sourceURL ?? '').split('/').pop() + ':' + s.sourceCharPosition })) }); })
      .observe({ type: 'long-animation-frame', buffered: false });
  } catch {}
  return true;
})()`;

/** In main: every rect the page's view is given. */
const MAIN_PROBE = (url) => `(() => {
  const { BrowserWindow } = require("electron");
  const views = BrowserWindow.getAllWindows().flatMap((w) => w.contentView.children).filter((v) => v.webContents && !v.webContents.isDestroyed() && v.webContents.getURL().startsWith(${js(url)}));
  globalThis.__bounds = globalThis.__bounds ?? { on: false, rows: [] };
  for (const v of views) {
    if (v.__probed) continue; v.__probed = true;
    const set = v.setBounds.bind(v);
    v.setBounds = (r) => { if (globalThis.__bounds.on) globalThis.__bounds.rows.push({ t: performance.timeOrigin + performance.now(), x: r.x, w: r.width, u: v.webContents.getURL() }); return set(r); };
  }
  return views.length;
})()`;

/** The page's view x in main at time t: the last rect given at or before t. */
function gapRows(frames, bounds, offset) {
  const gaps = [];
  let j = -1;
  for (const f of frames) {
    while (j + 1 < bounds.length && bounds[j + 1].t <= f.t) j++;
    if (j < 0) continue;
    gaps.push(Math.abs(bounds[j].x - (f.holder + offset)));
  }
  return gaps;
}

/** How long main took to give the page a place the window laid out: for each new placeholder x, the
 *  first rect main applied at that x. */
function followLatency(frames, bounds, offset) {
  const out = [];
  let prev = null;
  for (const f of frames) {
    const x = Math.round(f.holder + offset);
    if (x === prev) continue;
    prev = x;
    const hit = bounds.find((b) => b.t >= f.t - 1 && Math.round(b.x) === x);
    if (hit) out.push(hit.t - f.t);
  }
  return out;
}

function changes(rows, key) {
  const out = [];
  for (let i = 1; i < rows.length; i++) if (Math.round(rows[i][key]) !== Math.round(rows[i - 1][key])) out.push(rows[i]);
  return out;
}

/** A Chromium trace reduced to where each main thread spent its time: top-level task names by total. */
function summarizeTrace(events, siteUrl) {
  const names = new Map(); // pid:tid -> thread name
  const procs = new Map();
  for (const e of events) {
    if (e.ph === "M" && e.name === "thread_name") names.set(`${e.pid}:${e.tid}`, e.args?.name);
    if (e.ph === "M" && e.name === "process_labels") procs.set(e.pid, e.args?.labels);
  }
  const pageUrl = new Map();
  for (const e of events) {
    const u = e.args?.data?.url ?? e.args?.data?.frames?.[0]?.url;
    if (typeof u === "string" && !pageUrl.has(e.pid)) {
      if (u.startsWith(siteUrl)) pageUrl.set(e.pid, "page");
      else if (u.startsWith("file://")) pageUrl.set(e.pid, "window");
    }
  }
  const wanted = new Set(["RunTask", "ThreadControllerImpl::RunTask", "FunctionCall", "EventDispatch", "Layout", "UpdateLayoutTree", "Paint", "PrePaint", "Layerize",
    "UpdateLayer", "CompositeLayers", "TimerFire", "FireAnimationFrame", "ParseHTML", "HitTest", "v8.callFunction", "ResizeObserver::BroadcastObservations", "ProfileCall",
    "IntersectionObserverController::computeIntersections", "MajorGC", "MinorGC", "V8.GC_SCAVENGER", "BlinkGC.AtomicPhase", "ScheduleStyleRecalculation", "Commit", "PaintImage", "Decode Image", "ImageDecodeTask",
    "ipc_message", "ChromeIPC", "IPC", "mojo", "Receive mojo message"]);
  const byThread = new Map();
  for (const e of events) {
    if (e.ph !== "X" || typeof e.dur !== "number") continue;
    const tname = names.get(`${e.pid}:${e.tid}`);
    if (tname !== "CrRendererMain" && tname !== "CrBrowserMain") continue;
    const who = tname === "CrBrowserMain" ? "main (browser process)" : `${pageUrl.get(e.pid) ?? "renderer"} ${e.pid}`;
    const key = e.name === "RunTask" || e.name === "ThreadControllerImpl::RunTask" ? "RunTask (total busy)" : e.name;
    if (!wanted.has(e.name) && !e.name.startsWith("V8.") && !e.name.includes("mojo") && !e.name.includes("IPC")) continue;
    const t = byThread.get(who) ?? new Map();
    const cur = t.get(key) ?? { ms: 0, n: 0, max: 0 };
    cur.ms += e.dur / 1000; cur.n++; cur.max = Math.max(cur.max, e.dur / 1000);
    t.set(key, cur);
    byThread.set(who, t);
  }
  const out = {};
  for (const [who, t] of byThread) {
    out[who] = Object.fromEntries([...t].sort((a, b) => b[1].ms - a[1].ms).slice(0, 20)
      .map(([k, v]) => [k, { ms: +v.ms.toFixed(1), n: v.n, max: +v.max.toFixed(1) }]));
  }
  return out;
}

/** A V8 CPU profile reduced to functions by self and by inclusive time (each sample counts a
 *  function once, however deep it recurses). */
function summarizeProfile(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const parent = new Map();
  for (const n of profile.nodes) for (const c of n.children ?? []) parent.set(c, n.id);
  const label = (n) => `${n.callFrame.functionName || "(anon)"} ${(n.callFrame.url || "").split("/").pop()}:${n.callFrame.lineNumber + 1}`;
  const self = new Map(), incl = new Map();
  let total = 0;
  profile.samples.forEach((id, i) => {
    const d = (profile.timeDeltas[i] ?? 0) / 1000;
    total += d;
    const leaf = byId.get(id);
    self.set(label(leaf), (self.get(label(leaf)) ?? 0) + d);
    const seen = new Set();
    for (let cur = id; cur !== undefined; cur = parent.get(cur)) {
      const l = label(byId.get(cur));
      if (seen.has(l)) continue;
      seen.add(l);
      incl.set(l, (incl.get(l) ?? 0) + d);
    }
  });
  const top = (m, n) => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => [k, +v.toFixed(1)]);
  return { totalMs: +total.toFixed(1), self: top(self, 25), inclusive: top(incl, 40) };
}

/* ── Boot ────────────────────────────────────────────────────────────────────────────────────── */
const app = await launchLiveApp({
  name: "divider-drag", inspect: true, timeoutMs: 60_000, env: { REALM_HTML_MENUS: "1", REALM_LIVE_SCRATCH: "1", REALM_FAKE_SCRIPT: scriptFile },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
let api = null;
try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0].setSize(1600, 1000)`);
  await setupLiveSpace(page, "Realm");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
    for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
  const needed = [...new Set(PARTS.map((p) => p.split("-")[0]))];
  const chats = {};
  for (const name of needed) {
    const made = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title: `Loader work ${name}` });
    chats[name] = { id: made.session.id, itemId: made.itemId, url: `${site}?c=${name}` };
  }
  // The onboarding session runs a real engine: gone before anything is sent, so nothing can bill.
  for (const s of await api.call("sessions.list", { spaceId: space.id })) if (s.agentKind !== "fake") await api.call("sessions.delete", { id: s.id });
  await until(() => page.eval(`!!${STORE} && !document.querySelector('.onboarding-ready-shell')`), 30_000, "the normal shell");
  await page.eval(PROBE);
  results.chats = {};

  /** Puts a chat on screen, at its end, with its own web page beside it. */
  async function showChat(name) {
    const chat = chats[name];
    await page.eval(`(async () => { await ${STORE}.getState().openItem(${js(chat.itemId)}); return true; })()`);
    if (!chat.sent) {
      chat.sent = true;
      await api.call("sessions.send", { id: chat.id, text: CHATS[name].trigger });
      await until(async () => (await api.call("sessions.list", { spaceId: space.id })).find((s) => s.id === chat.id)?.status === "idle"
        && (await page.eval(`document.querySelectorAll('.transcript pre').length`)) >= CHATS[name].blocks, 180_000, `the ${name} chat drawn`);
      await sleep(800);
      results.chats[name] = await page.eval(`({ pre: document.querySelectorAll('.transcript pre').length, tables: document.querySelectorAll('.transcript table').length, height: document.querySelector('.transcript')?.scrollHeight })`);
    }
    if (!chat.paged) {
      chat.paged = true;
      if (!(await page.eval(`!!document.querySelector('.browser-pane')`))) await openSideTool(page, null, "New tab");
      else await openSideTool(page, null, "New tab");
      await until(() => page.eval("!!document.querySelector('.browser-pane input[aria-label=Address]')"), 20_000, "address field");
      await page.eval(`(() => {
        const fields = [...document.querySelectorAll('.browser-pane input[aria-label=Address]')].filter((f) => f.offsetParent);
        const field = fields[fields.length - 1];
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${js(chat.url)});
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.closest("form").requestSubmit();
      })()`);
      await until(async () => (await main.eval(MAIN_PROBE(chat.url))) > 0, 20_000, "the page's view");
      await sleep(1500);
    }
    await page.eval(`(() => { const t = document.querySelector('.transcript'); t.scrollTop = t.scrollHeight; return true; })()`);
    await sleep(500);
    await until(() => page.eval(`window.__drag.arm()`), 10_000, "the divider and the page placeholder");
    return chat;
  }
  let current = null;
  const handleCentre = () => page.eval(`(() => { const r = window.__drag.handle.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const mouse = (type, x, y) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: type === "mouseMoved" ? 0 : 1, pointerType: "mouse" });

  /** One drag: press on the divider, two left-and-back sweeps of 350px in 3 s at 60 moves a second. */
  async function drag() {
    const c = await handleCentre();
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: c.x, y: c.y, pointerType: "mouse" });
    await sleep(100);
    await mouse("mousePressed", c.x, c.y);
    const t0 = Date.now(), dur = 3000, period = 1500, amp = 350, every = 1000 / 60;
    let sent = 0;
    const sends = [];
    for (let k = 1; ; k++) {
      const at = t0 + k * every;
      const wait = at - Date.now();
      if (wait > 0) await sleep(wait);
      const el = Date.now() - t0;
      if (el > dur) break;
      const ph = (el % period) / period;
      const off = ph < 0.5 ? -amp * (ph * 2) : -amp * (2 - ph * 2);
      sends.push(mouse("mouseMoved", c.x + off, c.y)); // not awaited: input arrives on the clock, as a trackpad's does
      sent++;
    }
    await Promise.all(sends);
    await mouse("mouseReleased", c.x, c.y);
    return { sent, ms: Date.now() - t0 };
  }

  async function measuredDrag() {
    await main.eval(`(globalThis.__bounds.rows = [], globalThis.__bounds.on = true)`);
    await page.eval(`(window.__drag.frames = [], window.__drag.loaf = [], window.__drag.on = true)`);
    const input = await drag();
    await sleep(400);
    await page.eval(`(window.__drag.on = false)`);
    await main.eval(`(globalThis.__bounds.on = false)`);
    const frames = await page.eval(`window.__drag.frames`);
    const bounds = (await main.eval(`globalThis.__bounds.rows`)).filter((b) => b.u === current.url);
    const loaf = await page.eval(`window.__drag.loaf`);
    return { input, frames, bounds, loaf };
  }

  /** Main's view x for a placeholder x at rest: the yield math and zoom between them. */
  const restOffset = async () => {
    const f = await page.eval(`(() => { const r = window.__drag.holder.getBoundingClientRect(); return r.left; })()`);
    const b = await main.eval(`(() => { const { BrowserWindow } = require("electron"); const v = BrowserWindow.getAllWindows().flatMap((w) => w.contentView.children).find((v) => v.__probed && v.webContents.getURL() === ${js(current.url)}); return v.getBounds().x; })()`);
    return b - f;
  };

  function reduceDrag(r, offset) {
    const span = (r.frames.at(-1)?.t ?? 0) - (r.frames[0]?.t ?? 0);
    const moved = changes(r.frames, "handle");
    const pageMoves = changes(r.bounds, "x");
    const gaps = gapRows(r.frames, r.bounds, offset);
    const steps = moved.slice(1).map((f, i) => f.t - moved[i].t);
    const behind = r.frames.filter((f) => Math.abs(f.holder - f.handle) > 3).length; // placeholder off the divider in the window itself
    const loafMs = r.loaf.reduce((a, e) => a + e.d, 0);
    const fn = new Map();
    for (const e of r.loaf) for (const s of e.scripts) { const k = `${s.inv} ${s.fn ?? ""} ${s.src}`; fn.set(k, (fn.get(k) ?? 0) + s.d); }
    return {
      input: r.input, spanMs: Math.round(span), framesSampled: r.frames.length,
      dividerMovesPerSec: +(moved.length / (span / 1000)).toFixed(1), dividerStepMs: stats(steps),
      pageBoundsPerSec: +(r.bounds.length / (span / 1000)).toFixed(1), pageMovesPerSec: +(pageMoves.length / (span / 1000)).toFixed(1),
      gapPx: stats(gaps), followMs: stats(followLatency(r.frames, r.bounds, offset)), placeholderOffDivider: behind,
      longFrames: { n: r.loaf.length, ms: Math.round(loafMs), worst: r.loaf.length ? Math.round(Math.max(...r.loaf.map((e) => e.d))) : 0,
        topScripts: [...fn].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => [k, Math.round(v)]) },
    };
  }

  /** One fold or open of the sidebar, by the store's toggle (the button's and ⌘B's path). */
  async function measuredFold() {
    await main.eval(`(globalThis.__bounds.rows = [], globalThis.__bounds.on = true)`);
    const r = await page.eval(`(async () => {
      const store = ${STORE};
      const col = document.getElementById('app-sidebar');
      const ms = parseFloat(getComputedStyle(col).transitionDuration) * 1000 || 0;
      const loaf = [];
      let po = null;
      try { po = new PerformanceObserver((l) => { for (const e of l.getEntries()) loaf.push({ d: e.duration, scripts: (e.scripts ?? []).map((s) => ({ d: s.duration, fn: s.sourceFunctionName, inv: s.invoker })) }); });
        po.observe({ type: 'long-animation-frame', buffered: false }); } catch {}
      const frames = [];
      let going = true;
      const t0 = performance.now();
      const tick = (t) => { frames.push(t); if (going) requestAnimationFrame(tick); };
      requestAnimationFrame(tick);
      void store.getState().toggleSidebar();
      // Until the column's width has stopped moving, plus a little.
      await new Promise((res) => { const poll = () => { const moving = col.getAnimations().some((a) => a.transitionProperty === 'width');
        if (!moving && performance.now() - t0 > 60) res(); else requestAnimationFrame(poll); }; requestAnimationFrame(poll); });
      const tEnd = performance.now();
      await new Promise((res) => setTimeout(res, 150));
      going = false; po?.disconnect();
      const gaps = frames.slice(1).map((t, i) => t - frames[i]);
      return { transitionMs: ms, tookMs: tEnd - t0, frames: frames.filter((t) => t <= tEnd).length, gaps, loaf };
    })()`);
    await main.eval(`(globalThis.__bounds.on = false)`);
    const bounds = (await main.eval(`globalThis.__bounds.rows`)).filter((b) => b.u === current.url);
    const inFold = r.gaps.slice(0, Math.max(1, r.frames - 1));
    const fn = new Map();
    for (const e of r.loaf) for (const s of e.scripts) { const k = `${s.inv} ${s.fn ?? ""}`; fn.set(k, (fn.get(k) ?? 0) + s.d); }
    return {
      transitionMs: r.transitionMs, tookMs: Math.round(r.tookMs), frames: r.frames,
      fps: +(r.frames / (r.tookMs / 1000)).toFixed(1), frameMs: stats(inFold), pageBounds: bounds.length,
      longFrames: { n: r.loaf.length, worst: r.loaf.length ? Math.round(Math.max(...r.loaf.map((e) => e.d))) : 0, topScripts: [...fn].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, v]) => [k, Math.round(v)]) },
    };
  }

  /** A trace of every process's main thread, and main's and the window's JS profiles, around fn. */
  async function profiled(name, fn) {
    const events = [];
    page.on("Tracing.dataCollected", (p) => { events.push(...p.value); });
    const done = new Promise((res) => page.on("Tracing.tracingComplete", res));
    await page.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { recordMode: "recordAsMuchAsPossible",
      includedCategories: ["toplevel", "devtools.timeline", "disabled-by-default-devtools.timeline", "blink", "cc", "v8", "ipc", "mojom", "electron", "benchmark", "loading"] } });
    await main.send("Profiler.enable"); await main.send("Profiler.setSamplingInterval", { interval: 200 }); await main.send("Profiler.start");
    await page.send("Profiler.enable"); await page.send("Profiler.setSamplingInterval", { interval: 200 }); await page.send("Profiler.start");
    const value = await fn();
    const { profile: rendererProfile } = await page.send("Profiler.stop");
    const { profile: mainProfile } = await main.send("Profiler.stop");
    await page.send("Tracing.end");
    await done;
    write(`${name}.trace.json`, { traceEvents: events });
    write(`${name}.renderer.cpuprofile`, rendererProfile);
    write(`${name}.main.cpuprofile`, mainProfile);
    return { value, trace: summarizeTrace(events, site), renderer: summarizeProfile(rendererProfile), main: summarizeProfile(mainProfile) };
  }

  /** The window shrunk by 560px and grown back, 8px a step at 60 steps a second, by main's setBounds. */
  async function measuredResize() {
    await main.eval(`(globalThis.__bounds.rows = [], globalThis.__bounds.on = true)`);
    await page.eval(`(window.__drag.frames = [], window.__drag.ticks = [], window.__drag.loaf = [], window.__drag.on = true)`);
    const before = await page.eval(`(() => { const t = document.querySelector('.transcript'); return { bottom: Math.round(t.scrollHeight - t.scrollTop - t.clientHeight), top: topRow() }; })()`);
    const steps = await main.eval(`new Promise((res) => {
      const w = require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0];
      const b = w.getBounds(); const t0 = performance.now(); const times = [];
      const widths = [...Array.from({ length: 70 }, (_, i) => b.width - 8 * (i + 1)), ...Array.from({ length: 70 }, (_, i) => b.width - 560 + 8 * (i + 1))];
      let k = 0;
      const step = () => {
        if (k >= widths.length) return res(times);
        if (k === 35) globalThis.__mid = { asked: widths[k - 1], got: w.getBounds(), content: w.getContentBounds(), max: w.isMaximized(), full: w.isFullScreen(), resizable: w.isResizable() };
        w.setBounds({ ...b, width: widths[k] }); times.push(performance.timeOrigin + performance.now()); k++;
        setTimeout(step, Math.max(0, t0 + k * (1000 / 60) - performance.now()));
      };
      step();
    })`);
    console.log("resize mid", js(await main.eval(`globalThis.__mid`)));
    const narrow = await page.eval(`(() => { const t = document.querySelector('.transcript'); return { bottom: Math.round(t.scrollHeight - t.scrollTop - t.clientHeight), top: topRow() }; })()`);
    await sleep(1200);
    await page.eval(`(window.__drag.on = false)`);
    await main.eval(`(globalThis.__bounds.on = false)`);
    const after = await page.eval(`(() => { const t = document.querySelector('.transcript'); return { bottom: Math.round(t.scrollHeight - t.scrollTop - t.clientHeight), top: topRow() }; })()`);
    const frames = await page.eval(`window.__drag.frames`);
    const ticks = await page.eval(`window.__drag.ticks`);
    const loaf = await page.eval(`window.__drag.loaf`);
    const bounds = (await main.eval(`globalThis.__bounds.rows`)).filter((b) => b.u === current.url);
    return { steps, frames, ticks, loaf, bounds, before, narrow, after };
  }

  function reduceResize(r, offset) {
    const t0 = r.steps[0], tLast = r.steps.at(-1);
    const during = r.ticks.filter((t) => t >= t0 && t <= tLast);
    const gaps = during.slice(1).map((t, i) => t - during[i]);
    const laidOut = changes(r.frames, "win").filter((f) => f.t >= t0);
    const lastChange = [...r.frames].reverse().find((f, i, a) => i + 1 < a.length && (f.win !== a[i + 1].win || Math.round(f.holder) !== Math.round(a[i + 1].holder) || f.chatW !== a[i + 1].chatW));
    const lastBounds = r.bounds.at(-1)?.t ?? tLast;
    const offEnd = r.frames.filter((f) => f.t >= t0 && f.bottom != null && f.bottom > 4);
    return {
      steps: r.steps.length, spanMs: Math.round(tLast - t0),
      framesPerSec: +(during.length / ((tLast - t0) / 1000)).toFixed(1), layoutsPerSec: +(laidOut.length / ((tLast - t0) / 1000)).toFixed(1),
      longestNoFrameMs: gaps.length ? Math.round(Math.max(...gaps)) : null,
      settleMs: Math.round(Math.max(lastChange?.t ?? tLast, lastBounds) - tLast),
      gapPx: stats(gapRows(r.frames.filter((f) => f.t >= t0), r.bounds, offset)),
      longFrames: { n: r.loaf.length, worst: r.loaf.length ? Math.round(Math.max(...r.loaf.map((e) => e.d))) : 0 },
      place: { before: r.before, narrow: r.narrow, after: r.after, framesOffEnd: offEnd.length, worstOffEndPx: offEnd.length ? Math.max(...offEnd.map((f) => f.bottom)) : 0 },
    };
  }
  await page.eval(`(window.topRow = () => { const t = document.querySelector('.transcript'); const r = t.getBoundingClientRect();
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + 12); return (el?.textContent ?? '').trim().slice(0, 60); }, true)`);

  /** Scrolling the chat with the wheel: 1.5 s up and 1.5 s back down, 60 notches a second. */
  async function measuredScroll() {
    const c = await page.eval(`(() => { const r = document.querySelector('.transcript').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await page.eval(`(window.__drag.ticks = [], window.__drag.loaf = [], window.__drag.frames = [], window.__drag.on = true)`);
    const t0 = Date.now(), every = 1000 / 60, sends = [];
    for (let k = 1; ; k++) {
      const wait = t0 + k * every - Date.now();
      if (wait > 0) await sleep(wait);
      const el = Date.now() - t0;
      if (el > 3000) break;
      sends.push(page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: c.x, y: c.y, deltaX: 0, deltaY: el < 1500 ? -120 : 120, pointerType: "mouse" }));
    }
    await Promise.all(sends);
    await sleep(300);
    await page.eval(`(window.__drag.on = false)`);
    const ticks = await page.eval(`window.__drag.ticks`);
    const loaf = await page.eval(`window.__drag.loaf`);
    const gaps = ticks.slice(1).map((t, i) => t - ticks[i]);
    const span = (ticks.at(-1) - ticks[0]) / 1000;
    await page.eval(`(() => { const t = document.querySelector('.transcript'); t.scrollTop = t.scrollHeight; return true; })()`);
    await sleep(300);
    return { framesPerSec: +(ticks.length / span).toFixed(1), longestNoFrameMs: gaps.length ? Math.round(Math.max(...gaps)) : null, frameMs: stats(gaps),
      longFrames: { n: loaf.length, worst: loaf.length ? Math.round(Math.max(...loaf.map((e) => e.d))) : 0 } };
  }

  let wall = false;
  for (const part of PARTS) {
    const [chatName, ...flags] = part.split("-");
    if (flags.includes("wall") && !wall) {
      wall = true;
      await page.eval(`(async () => { await ${STORE}.getState().setBackground("hubble"); return true; })()`);
      await sleep(1500);
    }
    // Experiments: a part named e.g. "long-nofilter" runs with one suspect switched off.
    const css = [
      flags.includes("nofilter") ? ".transcript, .page-scroll > .page-content { filter: none !important; }" : "",
      flags.includes("cv") ? ".transcript-col > * { content-visibility: auto; contain-intrinsic-size: auto 600px; }" : "",
    ].join("\n");
    if (flags.includes("nocursor")) {
      // The cursor rule on :root only, so the attribute's change restyles one element, not every one.
      await page.eval(`(() => { let n = 0; for (const sh of document.styleSheets) { let rules; try { rules = sh.cssRules; } catch { continue; }
        const walk = (list) => { for (let i = list.length - 1; i >= 0; i--) { const r = list[i];
          if (r.selectorText === ":root[data-panel-resizing] *") { const parent = r.parentRule ?? r.parentStyleSheet; parent.deleteRule(i);
            parent.insertRule(":root[data-panel-resizing] { cursor: col-resize !important; user-select: none !important; }", i); n++; }
          else if (r.cssRules) walk(r.cssRules); } };
        walk(rules); } return n; })()`).then((n) => console.log("nocursor rules replaced", n));
    }
    await page.eval(`(() => { let st = document.getElementById('live-experiment'); if (!st) { st = document.createElement('style'); st.id = 'live-experiment'; document.head.append(st); } st.textContent = ${js(css)}; return true; })()`);
    current = await showChat(chatName);
    if (flags.includes("wrapfilter")) {
      // The same filter on the scroller's parent, which does not scroll: does paint stay bounded?
      await page.eval(`(() => { const t = document.querySelector('.transcript'); const w = t.parentElement;
        const copy = () => { const f = t.style.getPropertyValue('--edge-blur'); w.style.filter = f || ''; };
        t.style.setProperty('filter', 'none', 'important');
        new MutationObserver(copy).observe(t, { attributes: true, attributeFilter: ['style'] }); copy(); return w.className + ' ' + w.style.filter; })()`).then((v) => console.log("wrapfilter on", v));
    }
    const out = results.parts[part] = { drags: [], resizes: [], folds: [] };
    const offset = await restOffset();
    out.restOffset = offset;
    const med = (xs, k) => q(xs.map(k).filter((v) => v != null), 0.5);
    if (DO.has("drag")) {
      await drag(); await sleep(600); // warm-up, not counted
      for (let i = 0; i < RUNS; i++) { out.drags.push(reduceDrag(await measuredDrag(), offset)); await sleep(600); }
      const d = out.drags;
      console.log(`${part}: drag (median of ${d.length}) divider ${med(d, (r) => r.dividerMovesPerSec)}/s [${d.map((r) => r.dividerMovesPerSec).join(", ")}] step ${med(d, (r) => r.dividerStepMs.median)} worst ${med(d, (r) => r.dividerStepMs.worst)} ms;`
        + ` page ${med(d, (r) => r.pageBoundsPerSec)}/s; gap px median ${med(d, (r) => r.gapPx.median)} p95 ${med(d, (r) => r.gapPx.p95)} worst ${med(d, (r) => r.gapPx.worst)};`
        + ` follow ms ${med(d, (r) => r.followMs.median)}; long frames ${med(d, (r) => r.longFrames.n)} (${med(d, (r) => r.longFrames.ms)} ms)`);
    }
    if (DO.has("resize")) {
      for (let i = 0; i < RUNS; i++) { out.resizes.push(reduceResize(await measuredResize(), offset)); await sleep(600); }
      const z = out.resizes;
      console.log(`${part}: resize (median of ${z.length}) frames ${med(z, (r) => r.framesPerSec)}/s [${z.map((r) => r.framesPerSec).join(", ")}] layouts ${med(z, (r) => r.layoutsPerSec)}/s longest no frame ${med(z, (r) => r.longestNoFrameMs)} ms settle ${med(z, (r) => r.settleMs)} ms`
        + ` gap px median ${med(z, (r) => r.gapPx.median)} worst ${med(z, (r) => r.gapPx.worst)}; off the end in ${z.filter((r) => r.place.framesOffEnd > 0).length}/${z.length} runs, worst ${Math.max(...z.map((r) => r.place.worstOffEndPx))} px`);
    }
    if (DO.has("scroll")) {
      out.scrolls = [];
      for (let i = 0; i < RUNS; i++) { out.scrolls.push(await measuredScroll()); await sleep(400); }
      const z = out.scrolls;
      console.log(`${part}: scroll (median of ${z.length}) frames ${med(z, (r) => r.framesPerSec)}/s [${z.map((r) => r.framesPerSec).join(", ")}] longest no frame ${med(z, (r) => r.longestNoFrameMs)} ms [${z.map((r) => r.longestNoFrameMs).join(", ")}]`);
    }
    if (DO.has("profile")) {
      const p = await profiled(`${part}-drag`, measuredDrag);
      out.tracedDrag = { ...reduceDrag(p.value, offset), trace: p.trace, renderer: p.renderer, main: p.main };
      console.log(`${part}: traced drag window renderer JS inclusive top:`, js(out.tracedDrag.renderer.inclusive.slice(0, 15)));
      await sleep(600);
      const r = await profiled(`${part}-resize`, measuredResize);
      out.tracedResize = { ...reduceResize(r.value, offset), trace: r.trace, renderer: r.renderer, main: r.main };
      await sleep(600);
    }
    if (DO.has("fold")) {
      for (let i = 0; i < RUNS * 2; i++) { out.folds.push(await measuredFold()); await sleep(500); }
      console.log(`${part}: fold (median of ${out.folds.length}) fps ${q(out.folds.map((r) => r.fps), 0.5)} worst frame ${q(out.folds.map((r) => r.frameMs.worst), 0.5)} ms took ${q(out.folds.map((r) => r.tookMs), 0.5)} ms`);
      if (DO.has("profile")) {
        const f = await profiled(`${part}-fold`, async () => { const a = await measuredFold(); await sleep(300); const b = await measuredFold(); return [a, b]; });
        out.tracedFold = { value: f.value, trace: f.trace, renderer: f.renderer, main: f.main };
      }
    }
    await app.screenshot(path.join(outs[0], `${part}.png`));
    write("results.json", results);
  }
  for (const dir of outs.slice(1)) for (const part of PARTS) if (fs.existsSync(path.join(outs[0], `${part}.png`))) fs.copyFileSync(path.join(outs[0], `${part}.png`), path.join(dir, `${part}.png`));
} finally {
  write("results.json", results);
  api?.close();
  await app.stop();
  server.close();
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
