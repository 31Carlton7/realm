/**
 * Temporary speed check for the floating side panel (#1372): two builds of the app, alternating
 * launches on one machine, the same scenes in each.
 *
 *   LIVE_ORDER=a,b,b,a LIVE_RUNS=3 node apps/desktop/scripts/floating-speed-live.mjs
 *
 * Each name in LIVE_ORDER is a folder apps/desktop/out-<name>, swapped in as apps/desktop/out for one
 * launch. In each launch: a long chat and a short chat, each with a local page in a side panel tab, and
 * a third chat with no side panel. Measured: the side panel's divider dragged (long and short chat;
 * some drags traced for the elements restyled and style/layout per move), the window resized (long
 * chat), switches between the three chats, and the side panel closed and opened (long chat). Then
 * pictures of the window as composited, native page and all, during a drag.
 *
 * LIVE_SWITCH=<flag> sets window[flag] = true in the window before measuring (the switched builds only).
 * Rows go to results.json in LIVE_OUT_DIR and LIVE_OUT.
 */
import { execFile } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const run = promisify(execFile);
const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-floating-speed-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });
const ORDER = (process.env.LIVE_ORDER ?? "a,b,b,a").split(",").map((s) => s.trim()).filter(Boolean);
const RUNS = Number(process.env.LIVE_RUNS ?? 3);
const DO = new Set((process.env.LIVE_DO ?? "drag,trace,resize,short,switch,toggle,shots").split(","));
const SWITCHES = Object.fromEntries((process.env.LIVE_SWITCH ?? "").split(",").filter(Boolean).map((s) => s.split(":")));
const onCi = process.env.GITHUB_ACTIONS === "true";
// Pictures of the composited window: screencapture, the Mac only.
// A shown window on a GitHub Mac is held to its 1024x677 screen, which pins the panel at its limit;
// the measures run hidden at 1600x1000 unless LIVE_VISIBLE=1 (the pictures' run).
const visibleWin = onCi && process.env.LIVE_VISIBLE === "1";
const canShoot = visibleWin && process.platform === "darwin";
const js = JSON.stringify;
const results = { order: ORDER, runs: RUNS, launches: [] };
const write = (name, data) => { for (const dir of outs) fs.writeFileSync(path.join(dir, name), typeof data === "string" ? data : JSON.stringify(data, null, 2)); };

/* ── The page: a long feed, laid out again at every width ───────────────────────────────────── */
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
<style>body{margin:0;font:15px/1.4 system-ui;background:#f4f1ea;color:#1d1d1f}
.wrap{display:flex;justify-content:center}.side{flex:0 1 260px;padding:12px;border-right:1px solid #ccc}
.side a{display:block;padding:12px;font-size:20px}.feed{flex:0 1 600px;min-width:0;border-right:1px solid #ccc}
.trends{flex:0 1 340px;padding:12px}.trends div{padding:10px;border-bottom:1px solid #ccc}
article{display:flex;gap:12px;padding:12px 16px;border-bottom:1px solid #ccc}.av{width:40px;height:40px;border-radius:50%;flex:none}
.body{min-width:0;flex:1}header span{color:#666}.pic{width:100%;height:auto;border-radius:16px;margin-top:8px}
footer{display:flex;justify-content:space-between;color:#666;margin-top:8px;max-width:420px}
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

/* ── The chats ──────────────────────────────────────────────────────────────────────────────── */
const CODE = Array.from({ length: 14 }, (_, i) => `  const step${i} = await load(items[${i}], { retries: ${i % 3}, timeoutMs: ${1000 + i * 250} });`).join("\n");
const TABLE = ["| Build | Cold start | Warm start | Memory |", "|---|---|---|---|", ...Array.from({ length: 6 }, (_, i) => `| 1.${i}.0 | ${900 - i * 40} ms | ${300 - i * 9} ms | ${410 + i * 12} MB |`)].join("\n");
const block = (i) => `## Part ${i + 1}: the loader\n\n${words(80, i)}. ${words(60, i + 3)}.\n\n\`\`\`ts\nexport async function run${i}(items: Item[]) {\n${CODE}\n}\n\`\`\`\n\n${TABLE}\n\n${words(50, i + 5)}.`;
const steps = (n, end) => [...Array.from({ length: n }, (_, i) => [
  { kind: "text", text: block(i) },
  { kind: "tool", name: "Bash", input: { command: `pnpm vitest run src/loader-${i}.test.ts` }, result: Array.from({ length: 12 }, (_, k) => ` ✓ loader ${i}.${k} (${k * 3} ms)`).join("\n") },
  { kind: "tool", name: "Read", input: { file_path: `/work/app/src/loader-${i}.ts` }, result: CODE },
]).flat(), { kind: "text", text: `Done. ${end}` }];
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-floating-speed-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
const CHATS = {
  long: { trigger: "LONGCHAT", blocks: 120, end: "Marker longend.", page: true },
  short: { trigger: "SHORTCHAT", blocks: 3, end: "Marker shortend.", page: true },
  bare: { trigger: "BARECHAT", blocks: 3, end: "Marker bareend.", page: false },
};
fs.writeFileSync(scriptFile, js(Object.values(CHATS).map((c) => ({ on: c.trigger, emit: steps(c.blocks, c.end) }))));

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
const deepNum = (o, key) => { if (!o || typeof o !== "object") return null; if (typeof o[key] === "number") return o[key];
  for (const v of Object.values(o)) { const n = deepNum(v, key); if (n != null) return n; } return null; };

/** In the window: after every layout, where the divider and the page's placeholder are. Only the
 *  ones on screen: the other chats keep theirs mounted, out of sight. */
const PROBE = `(() => {
  if (window.__drag) return true;
  const st = window.__drag = { on: false, frames: [], loaf: [], frame: 0, ticks: [], events: [] };
  const shown = (sel) => [...document.querySelectorAll(sel)].find((e) => e.getBoundingClientRect().width > 0) ?? null;
  st.shown = shown;
  /* Whose chat a transcript is: its last rows hold the turn's summary ("You asked: <trigger>") or the reply's end. */
  st.isChat = (t, trigger, end) => [...(t.querySelector('.transcript-col')?.children ?? [])].slice(-4).some((r) => { const x = r.textContent ?? ''; return x.includes(trigger) || x.includes(end); });
  const sample = () => {
    if (!st.on || !st.handle || !st.holder) return;
    const hr = st.handle.getBoundingClientRect(), pr = st.holder.getBoundingClientRect();
    const body = st.holder.closest('.panel-body')?.getBoundingClientRect();
    const last = st.frames[st.frames.length - 1];
    const tr = st.transcript;
    const row = { f: st.frame, t: performance.timeOrigin + performance.now(), handle: hr.right, holder: pr.left, holderR: pr.right, bodyL: body?.left ?? null, bodyR: body?.right ?? null, win: innerWidth,
      bottom: tr ? Math.round(tr.scrollHeight - tr.scrollTop - tr.clientHeight) : null, chatW: tr ? tr.clientWidth : null };
    if (last && last.f === st.frame) st.frames[st.frames.length - 1] = row; else st.frames.push(row);
  };
  const tick = (t) => { st.frame++; if (st.on) st.ticks.push(performance.timeOrigin + t); sample(); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  st.ro = new ResizeObserver(sample);
  st.arm = () => {
    st.handle = shown('.panel-edge'); st.holder = shown('.browser-pane .browser-view-host'); st.transcript = shown('.transcript');
    if (!st.handle || !st.holder) return false;
    st.ro.disconnect(); if (st.transcript) st.ro.observe(st.transcript); st.ro.observe(st.holder);
    return true;
  };
  addEventListener('pointerdown', () => { if (st.on) console.timeStamp('live-press'); }, true);
  addEventListener('pointerup', () => { if (st.on) console.timeStamp('live-release'); }, true);
  try {
    new PerformanceObserver((l) => { for (const e of l.getEntries()) if (st.on) st.loaf.push({ t: performance.timeOrigin + e.startTime, d: e.duration,
      styleLayout: e.startTime + e.duration - e.styleAndLayoutStart, forced: (e.scripts ?? []).reduce((s, x) => s + (x.forcedStyleAndLayoutDuration ?? 0), 0),
      scripts: (e.scripts ?? []).map((s) => ({ d: s.duration, fn: s.sourceFunctionName, inv: s.invoker, forced: s.forcedStyleAndLayoutDuration, src: (s.sourceURL ?? '').split('/').pop() + ':' + s.sourceCharPosition })) }); })
      .observe({ type: 'long-animation-frame', buffered: false });
  } catch {}
  return true;
})()`;

/** In main: every rect and corner the local page's views are given, and when they are shown. */
const MAIN_PROBE = `(() => {
  const { BrowserWindow } = require("electron");
  const views = BrowserWindow.getAllWindows().flatMap((w) => w.contentView.children).filter((v) => v.webContents && !v.webContents.isDestroyed() && v.webContents.getURL().startsWith(${js(site)}));
  const b = globalThis.__bounds = globalThis.__bounds ?? { on: false, rows: [], radius: [], visible: [] };
  for (const v of views) {
    if (v.__probed) continue; v.__probed = true;
    const set = v.setBounds.bind(v);
    v.setBounds = (r) => { if (b.on) b.rows.push({ t: performance.timeOrigin + performance.now(), x: r.x, y: r.y, w: r.width, h: r.height, u: v.webContents.getURL() }); return set(r); };
    const vis = v.setVisible.bind(v);
    v.setVisible = (on) => { if (b.on) b.visible.push({ t: performance.timeOrigin + performance.now(), on, u: v.webContents.getURL() }); return vis(on); };
    if (typeof v.setBorderRadius === "function") {
      const rad = v.setBorderRadius.bind(v);
      v.setBorderRadius = (r) => { b.radius.push({ t: performance.timeOrigin + performance.now(), r, on: b.on, u: v.webContents.getURL() }); return rad(r); };
    }
  }
  return views.length;
})()`;

const WIN = `require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]`;
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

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
function changes(rows, key) {
  const out = [];
  for (let i = 1; i < rows.length; i++) if (Math.round(rows[i][key]) !== Math.round(rows[i - 1][key])) out.push(rows[i]);
  return out;
}
function worstIn(r, from, to) {
  const ticks = r.ticks.filter((t) => t >= from - 100 && t <= to);
  const gaps = ticks.slice(1).map((t, i) => t - ticks[i]).filter((g, i) => ticks[i + 1] > from);
  const loaf = r.loaf.filter((e) => e.t + e.d > from && e.t < to);
  return { noFrameMs: gaps.length ? Math.round(Math.max(...gaps)) : null, longestFrameMs: loaf.length ? Math.round(Math.max(...loaf.map((e) => e.d))) : 0, longFrames: loaf.length };
}

/** The window's renderer in a trace: its style and layout between two marks. */
function traceWindow(events, from, to) {
  const marks = events.filter((e) => e.name === "TimeStamp" && /live-(press|release)/.test(js(e.args ?? {}))).sort((a, b) => a.ts - b.ts);
  const pid = marks[0]?.pid, tid = marks[0]?.tid;
  if (pid === undefined) return null;
  const press = marks.find((m) => js(m.args).includes("live-press")), release = [...marks].reverse().find((m) => js(m.args).includes("live-release"));
  const t0 = from === "press" ? press?.ts : from, t1 = to === "release" ? release?.ts : to;
  const mine = events.filter((e) => e.pid === pid && e.tid === tid && e.ph === "X" && e.ts >= t0 && e.ts <= t1);
  const recalcs = mine.filter((e) => e.name === "UpdateLayoutTree"), layouts = mine.filter((e) => e.name === "Layout");
  const frames = mine.filter((e) => e.name === "BeginMainThreadFrame" || e.name === "BeginFrame").length;
  const els = recalcs.map((e) => deepNum(e.args, "elementCount") ?? 0);
  return { ms: Math.round((t1 - t0) / 1000), recalcs: recalcs.length, recalcMs: +(recalcs.reduce((a, e) => a + e.dur, 0) / 1000).toFixed(1), elements: els.reduce((a, b) => a + b, 0),
    maxElements: Math.max(0, ...els), layouts: layouts.length, layoutMs: +(layouts.reduce((a, e) => a + e.dur, 0) / 1000).toFixed(1), beginFrames: frames,
    elementsHist: { over1k: els.filter((n) => n > 1000).length, over10k: els.filter((n) => n > 10000).length } };
}

/** Swaps out-<build> in as out for one launch, and back after. */
const OUT_DIR = path.join(desktopRoot, "out");
async function withBuild(build, fn) {
  const from = path.join(desktopRoot, `out-${build}`);
  if (!fs.existsSync(from)) throw new Error(`no ${from}`);
  if (fs.existsSync(OUT_DIR)) throw new Error(`${OUT_DIR} is in the way`);
  const dist = path.join(desktopRoot, "../server/dist");
  if (!fs.existsSync(`${dist}-${build}`) || fs.existsSync(dist)) throw new Error(`the server of ${build} is missing, or ${dist} is in the way`);
  fs.renameSync(from, OUT_DIR);
  fs.renameSync(`${dist}-${build}`, dist);
  try { return await fn(); } finally { fs.renameSync(OUT_DIR, from); fs.renameSync(dist, `${dist}-${build}`); }
}

async function launch(build, n) {
  const tag = `${n}-${build.replace(":", "-")}`;
  const L = { build, n, tag, chats: {}, drags: { long: [], short: [] }, traced: [], resizes: [], switches: [], toggles: [], shots: [], notes: [] };
  results.launches.push(L);
  const app = await launchLiveApp({
    name: "floating-speed", inspect: true, timeoutMs: 60_000,
    ...(visibleWin ? { visible: "the page's native view is only in a capture of the screen" } : {}),
    env: { REALM_HTML_MENUS: "1", REALM_LIVE_SCRATCH: "1", REALM_FAKE_SCRIPT: scriptFile, ...(visibleWin ? { REALM_LIVE_SEEN_OK: "a CI runner, with nobody at it" } : {}) },
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  });
  const { page, main } = app;
  let api = null;
  try {
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await main.eval(`(() => { const w = ${WIN}; w.setSize(1600, 1000); ${visibleWin ? "w.center(); w.show(); w.moveTop();" : ""} return true; })()`);
    await setupLiveSpace(page, "Realm");
    api = rpc(app.ports.server, await daemonToken(app.home));
    await api.ready;
    const space = (await api.call("spaces.list", {}))[0];
    const chats = {};
    for (const name of Object.keys(CHATS)) {
      const made = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title: `Loader work ${name}` });
      chats[name] = { name, id: made.session.id, itemId: made.itemId, url: `${site}?c=${name}`, ...CHATS[name] };
    }
    for (const s of await api.call("sessions.list", { spaceId: space.id })) if (s.agentKind !== "fake") await api.call("sessions.delete", { id: s.id });
    await until(() => page.eval(`!!${STORE} && !document.querySelector('.onboarding-ready-shell')`), 30_000, "the normal shell");
    await page.eval(PROBE);
    const background = build.split(":")[1];
    if (background) { await page.eval(`(async () => { await ${STORE}.getState().setBackground(${js(background)}); return true; })()`); await sleep(1500); }
    L.background = await page.eval(`${STORE}.getState().background`);
    console.log(`${n} ${build}: background ${L.background}`);
    for (const [flag, on] of Object.entries(SWITCHES)) if (on === build || on === "all") await page.eval(`(window[${js(flag)}] = true)`);
    L.window = await page.eval(`({ w: innerWidth, h: innerHeight, dpr: devicePixelRatio })`);
    L.floating = await page.eval(`!!getComputedStyle(document.documentElement).getPropertyValue("--pane-gap").trim()`);

    const panelShown = `!![...document.querySelectorAll('#side-panel')].find((e) => e.getBoundingClientRect().width > 0)`;
    const open = (chat) => page.eval(`(async () => { await ${STORE}.getState().openItem(${js(chat.itemId)}); return true; })()`);
    for (const chat of Object.values(chats)) {
      await open(chat);
      await api.call("sessions.send", { id: chat.id, text: chat.trigger });
      await until(async () => (await api.call("sessions.list", { spaceId: space.id })).find((s) => s.id === chat.id)?.status === "idle"
        && (await page.eval(`(() => { const t = window.__drag.shown('.transcript'); return !!t && window.__drag.isChat(t, ${js(chat.trigger)}, ${js(chat.end)}); })()`)), 240_000, `the ${chat.name} chat drawn`);
      await sleep(600);
      if (chat.page) {
        // ⌘⇧B is the Mac's; elsewhere the store's own call, the one the side pane's "+" makes.
        if (process.platform === "darwin") await openSideTool(page, null, "New tab");
        else await page.eval(`(async () => { await ${STORE}.getState().newBrowser(null, { sessionId: ${js(chat.id)} }); return true; })()`);
        await until(() => page.eval(`!!window.__drag.shown('.browser-pane input[aria-label=Address]')`), 20_000, "address field");
        const loaded = () => main.eval(`require("electron").webContents.getAllWebContents().some((c) => c.getURL() === ${js(chat.url)} && !c.isLoading())`);
        await sleep(800);
        for (let i = 0; i < 4 && !(await loaded()); i++) {
          await page.eval(`(() => { const f = window.__drag.shown('.browser-pane input[aria-label=Address]');
            f.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(f, ${js(chat.url)});
            f.dispatchEvent(new Event("input", { bubbles: true })); f.closest("form").requestSubmit(); return true; })()`);
          await until(loaded, 5_000, "the local page").catch(() => {});
        }
        await until(loaded, 5_000, "the local page");
        await until(async () => (await main.eval(MAIN_PROBE)) > 0, 20_000, "the page's view");
        await sleep(1000);
      } else if (await page.eval(panelShown)) {
        await page.eval(`(() => { document.querySelector('[aria-label="Hide side panel"]')?.click(); return true; })()`);
        await sleep(800);
      }
      L.chats[chat.name] = await page.eval(`({ panel: ${panelShown}, elements: document.getElementsByTagName('*').length,
        panelElements: window.__drag.shown('#side-panel .panel-body')?.getElementsByTagName('*').length ?? 0 })`);
    }
    await main.eval(MAIN_PROBE);
    L.elements = await page.eval(`document.getElementsByTagName('*').length`);

    let current = null;
    const show = async (chat) => {
      current = chat;
      await open(chat);
      await sleep(700);
      await page.eval(`(() => { const t = window.__drag.shown('.transcript'); t.scrollTop = t.scrollHeight; return true; })()`);
      await sleep(400);
      if (chat.page) await until(() => page.eval(`window.__drag.arm()`), 10_000, "the divider and the page placeholder");
    };
    const handleCentre = () => page.eval(`(() => { const r = window.__drag.handle.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const mouse = (type, x, y) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: type === "mouseMoved" ? 0 : 1, pointerType: "mouse" });
    const restOffset = async () => {
      const f = await page.eval(`window.__drag.holder.getBoundingClientRect().left`);
      const b = await main.eval(`(() => { const { BrowserWindow } = require("electron"); const v = BrowserWindow.getAllWindows().flatMap((w) => w.contentView.children).find((v) => v.__probed && v.webContents.getURL() === ${js(current.url)}); return v.getBounds().x; })()`);
      return b - f;
    };
    /** The page's own rect against the pane's box at rest: how far in from each edge. */
    const rest = () => main.eval(`(() => { const { BrowserWindow } = require("electron"); const v = BrowserWindow.getAllWindows().flatMap((w) => w.contentView.children).find((v) => v.__probed && v.webContents.getURL() === ${js(current.url)}); return v.getBounds(); })()`)
      .then(async (view) => ({ view, body: await page.eval(`(() => { const r = window.__drag.holder.closest('.panel-body').getBoundingClientRect(); return { x: r.x, y: r.y, right: r.right, bottom: r.bottom }; })()`),
        radius: await page.eval(`getComputedStyle(window.__drag.holder).getPropertyValue('--pane-view-radius')`) }));

    async function drag() {
      const c = await handleCentre();
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: c.x, y: c.y, pointerType: "mouse" });
      await sleep(100);
      const tPress = Date.now();
      await mouse("mousePressed", c.x, c.y);
      const t0 = Date.now(), dur = 3000, period = 1500, amp = 280, every = 1000 / 60;
      const sends = [];
      for (let k = 1; ; k++) {
        const wait = t0 + k * every - Date.now();
        if (wait > 0) await sleep(wait);
        const el = Date.now() - t0;
        if (el > dur) break;
        const ph = (el % period) / period;
        const off = ph < 0.5 ? -amp * (ph * 2) : -amp * (2 - ph * 2);
        sends.push(mouse("mouseMoved", c.x + off, c.y));
      }
      await Promise.all(sends);
      await mouse("mouseMoved", c.x, c.y);
      const tRelease = Date.now();
      await mouse("mouseReleased", c.x, c.y);
      return { tPress, tRelease, sent: sends.length };
    }

    /** The local page's own frames, in its renderer: rAF times while `on`. */
    const pageWc = () => `require("electron").webContents.getAllWebContents().find((c) => c.getURL() === ${js(current.url)})`;
    const pageTicks = (on) => main.eval(`${pageWc()}.executeJavaScript(${js(`(() => { const p = window.__pt ??= { on: false, t: [] };
      if (!p.loop) { p.loop = true; const f = (t) => { if (p.on) p.t.push(performance.timeOrigin + t); requestAnimationFrame(f); }; requestAnimationFrame(f); }
      if (${on}) { p.t = []; p.on = true; return []; } p.on = false; return p.t; })()`)})`);
    const pageFrames = (ticks, from, to) => { const t = ticks.filter((x) => x >= from && x <= to); const gaps = t.slice(1).map((x, i) => x - t[i]);
      return { fps: t.length > 1 ? +((t.length - 1) / ((t.at(-1) - t[0]) / 1000)).toFixed(1) : null, longestGapMs: gaps.length ? Math.round(Math.max(...gaps)) : null }; };

    async function measuredDrag() {
      await pageTicks(true).catch(() => null);
      const radiusFrom = await main.eval(`globalThis.__bounds.radius.length`);
      await main.eval(`(globalThis.__bounds.rows = [], globalThis.__bounds.on = true)`);
      await page.eval(`(window.__drag.frames = [], window.__drag.ticks = [], window.__drag.loaf = [], window.__drag.on = true)`);
      const input = await drag();
      await sleep(1000);
      await page.eval(`(window.__drag.on = false)`);
      await main.eval(`(globalThis.__bounds.on = false)`);
      const pt = (await pageTicks(false).catch(() => null)) ?? [];
      return { input, pageTicks: pt, frames: await page.eval(`window.__drag.frames`), ticks: await page.eval(`window.__drag.ticks`), loaf: await page.eval(`window.__drag.loaf`),
        bounds: (await main.eval(`globalThis.__bounds.rows`)).filter((b) => b.u === current.url), radius: (await main.eval(`globalThis.__bounds.radius.length`)) - radiusFrom };
    }

    function reduceDrag(r, offset) {
      const tP = r.input.tPress, tR = r.input.tRelease;
      const inDrag = r.frames.filter((f) => f.t >= tP && f.t <= tR + 50);
      const span = (inDrag.at(-1)?.t ?? 0) - (inDrag[0]?.t ?? 0);
      const moved = changes(inDrag, "handle");
      const gaps = gapRows(r.frames.filter((f) => f.t >= tP && f.t <= tR + 200), r.bounds, offset);
      // The page's right edge against the panel body's right edge, and its left against the body's left, at each frame.
      const edgeL = inDrag.filter((f) => f.bodyL != null).map((f) => +(f.holder - f.bodyL).toFixed(1));
      return {
        moves: moved.length, spanMs: Math.round(span), dividerMovesPerSec: +(moved.length / (span / 1000)).toFixed(1),
        during: worstIn(r, tP, tR), press: worstIn(r, tP, tP + 300), release: worstIn(r, tR, tR + 300), after: worstIn(r, tR, tR + 1000),
        gapPx: stats(gaps), holderInBody: { min: edgeL.length ? Math.min(...edgeL) : null, max: edgeL.length ? Math.max(...edgeL) : null },
        pageBounds: r.bounds.length, radiusCalls: r.radius, pageFrames: pageFrames(r.pageTicks ?? [], tP, tR),
        loaf: { n: r.loaf.length, styleLayoutMs: Math.round(r.loaf.reduce((a, e) => a + e.styleLayout, 0)), forcedMs: Math.round(r.loaf.reduce((a, e) => a + e.forced, 0)) },
      };
    }

    let sink = null, onComplete = null;
    page.on("Tracing.dataCollected", (p) => { if (sink) sink.push(...p.value); });
    page.on("Tracing.tracingComplete", () => onComplete?.());
    /** fn run under a trace of the window's style and layout: its value and the trace's events. */
    async function traced(fn, more = []) {
      const events = [];
      sink = events;
      const done = new Promise((res) => { onComplete = res; });
      await page.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { recordMode: "recordAsMuchAsPossible", includedCategories: ["toplevel", "devtools.timeline", "blink", ...more] } });
      const value = await fn();
      await page.send("Tracing.end");
      await done;
      sink = null;
      return { value, events };
    }

    async function tracedDrag(offset) {
      const { value: r, events } = await traced(measuredDrag);
      const red = reduceDrag(r, offset);
      const tw = traceWindow(events, "press", "release");
      return { ...red, trace: tw, perMove: tw && red.moves ? { elements: Math.round(tw.elements / red.moves), recalcMs: +(tw.recalcMs / red.moves).toFixed(2), layoutMs: +(tw.layoutMs / red.moves).toFixed(2),
        recalcs: +(tw.recalcs / red.moves).toFixed(2), layouts: +(tw.layouts / red.moves).toFixed(2) } : null };
    }

    async function measuredResize() {
      await main.eval(`(globalThis.__bounds.rows = [], globalThis.__bounds.on = true)`);
      await page.eval(`(window.__drag.frames = [], window.__drag.ticks = [], window.__drag.loaf = [], window.__drag.on = true)`);
      const stepsAt = await main.eval(`new Promise((res) => {
        const w = ${WIN}; const b = w.getBounds(); const t0 = performance.now(); const times = [];
        const widths = [...Array.from({ length: 70 }, (_, i) => b.width - 8 * (i + 1)), ...Array.from({ length: 70 }, (_, i) => b.width - 560 + 8 * (i + 1))];
        let k = 0;
        const step = () => { if (k >= widths.length) return res(times); w.setBounds({ ...b, width: widths[k] }); times.push(performance.timeOrigin + performance.now()); k++;
          setTimeout(step, Math.max(0, t0 + k * (1000 / 60) - performance.now())); };
        step();
      })`);
      await sleep(1200);
      await page.eval(`(window.__drag.on = false)`);
      await main.eval(`(globalThis.__bounds.on = false)`);
      const r = { ticks: await page.eval(`window.__drag.ticks`), loaf: await page.eval(`window.__drag.loaf`), frames: await page.eval(`window.__drag.frames`) };
      const bounds = (await main.eval(`globalThis.__bounds.rows`)).filter((b) => b.u === current.url);
      const t0 = stepsAt[0], tLast = stepsAt.at(-1);
      const during = r.ticks.filter((t) => t >= t0 && t <= tLast);
      const gaps = during.slice(1).map((t, i) => t - during[i]);
      return { framesPerSec: +(during.length / ((tLast - t0) / 1000)).toFixed(1), longestNoFrameMs: gaps.length ? Math.round(Math.max(...gaps)) : null,
        after: worstIn(r, tLast, tLast + 1000), pageBounds: bounds.length, longFrames: r.loaf.length };
    }

    /** One switch by the store (the sidebar row's path): every frame until the target's transcript is
     *  on screen with its side panel as it should be (the page's placeholder, or none). */
    async function measuredSwitch(chat, from) {
      await main.eval(`(globalThis.__bounds.rows = [], globalThis.__bounds.visible = [], globalThis.__bounds.on = true)`);
      const r = await page.eval(`(async () => {
        const st = window.__drag, store = ${STORE};
        const ticks = [], loaf = [];
        let po = null;
        try { po = new PerformanceObserver((l) => { for (const e of l.getEntries()) loaf.push({ t: e.startTime, d: e.duration, sl: e.startTime + e.duration - e.styleAndLayoutStart }); }); po.observe({ type: 'long-animation-frame', buffered: false }); } catch {}
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
        const t0 = performance.now();
        console.timeStamp('switch-t0');
        let painted = null, panelAt = null, chatAt = null;
        const want = ${js(chat.page)};
        const done = new Promise((res) => {
          const tick = (t) => {
            ticks.push(t);
            const tr = st.shown('.transcript');
            const okChat = !!tr && st.isChat(tr, ${js(chat.trigger)}, ${js(chat.end)});
            const holder = st.shown('.browser-pane .browser-view-host');
            const okPanel = want ? !!holder : !st.shown('#side-panel');
            if (okChat && chatAt === null) chatAt = t - t0;
            if (okPanel && panelAt === null && okChat) panelAt = t - t0;
            if (okChat && okPanel && painted === null) painted = t - t0;
            if (t - t0 > 1200 || (painted !== null && t - t0 > painted + 600)) res(); else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        });
        void store.getState().openItem(${js(chat.itemId)});
        await done;
        po?.disconnect();
        const gaps = ticks.slice(1).map((t, i) => t - ticks[i]);
        const big = gaps.indexOf(Math.max(...gaps));
        return { gapFrom: ticks[big] - t0, gapTo: ticks[big + 1] - t0, t0: performance.timeOrigin + t0, painted, chatAt, panelAt, longestGapMs: gaps.length ? Math.round(Math.max(...gaps)) : null, frames: ticks.length,
          worstLoaf: Math.round(Math.max(0, ...loaf.map((e) => e.d))), styleLayoutMs: Math.round(loaf.reduce((a, e) => a + e.sl, 0)) };
      })()`);
      await main.eval(`(globalThis.__bounds.on = false)`);
      const b = await main.eval(`globalThis.__bounds`);
      const shownAt = b.visible.filter((v) => v.on && v.u === chat.url && v.t >= r.t0).map((v) => v.t - r.t0);
      const boundsAt = b.rows.filter((v) => v.u === chat.url && v.t >= r.t0).map((v) => v.t - r.t0);
      return { from: from.name, to: chat.name, kind: chat.page && from.page ? "web-web" : chat.page ? "from-bare" : "to-bare",
        gapFrom: Math.round(r.gapFrom), gapTo: Math.round(r.gapTo), paintedMs: r.painted === null ? null : Math.round(r.painted), chatMs: r.chatAt === null ? null : Math.round(r.chatAt), longestGapMs: r.longestGapMs, worstLoaf: r.worstLoaf, styleLayoutMs: r.styleLayoutMs,
        pageShownMs: shownAt.length ? Math.round(Math.min(...shownAt)) : null, pageBoundsMs: boundsAt.length ? Math.round(Math.min(...boundsAt)) : null,
        radiusCalls: (await main.eval(`globalThis.__bounds.radius.filter((x) => x.t >= ${r.t0}).length`)) };
    }

    /** The side panel's toggle in the chat's header: every frame for a second after the click. */
    async function measuredToggle(label, withTrace) {
      const once = () => page.eval(`(async () => {
        const st = window.__drag;
        const ticks = [], loaf = [];
        let po = null;
        try { po = new PerformanceObserver((l) => { for (const e of l.getEntries()) loaf.push({ d: e.duration, sl: e.startTime + e.duration - e.styleAndLayoutStart }); }); po.observe({ type: 'long-animation-frame', buffered: false }); } catch {}
        const btn = document.querySelector('[aria-label=${js(label)}]');
        if (!btn) return { error: 'no ' + ${js(label)} };
        await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
        console.timeStamp('live-press');
        const t0 = performance.now();
        let settled = null;
        const want = ${js(label === "Show side panel")};
        const done = new Promise((res) => { const tick = (t) => { ticks.push(t);
          const on = !!st.shown(want ? '.browser-pane .browser-view-host' : '#side-panel');
          if (settled === null && on === want) settled = t - t0;
          if (t - t0 > 1000) res(); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
        btn.click();
        await done;
        console.timeStamp('live-release');
        po?.disconnect();
        const gaps = ticks.slice(1).map((t, i) => t - ticks[i]);
        return { settledMs: settled === null ? null : Math.round(settled), longestGapMs: gaps.length ? Math.round(Math.max(...gaps)) : null,
          worstLoaf: Math.round(Math.max(0, ...loaf.map((e) => e.d))), styleLayoutMs: Math.round(loaf.reduce((a, e) => a + e.sl, 0)) };
      })()`);
      if (!withTrace) return { label, ...(await once()) };
      const { value: r, events } = await traced(once);
      return { label, ...r, trace: traceWindow(events, "press", "release") };
    }

    /** The window as composited, native page and all. */
    let shot = 0;
    async function capture(name) {
      if (!canShoot) return null;
      const id = /^window:(\d+):/.exec(await main.eval(`${WIN}.getMediaSourceId()`))[1];
      const file = path.join(outs[0], `${tag}-${String(++shot).padStart(2, "0")}-${name}.png`);
      await run("screencapture", ["-l", id, "-o", "-x", file]);
      const facts = await page.eval(`(() => { const h = window.__drag.holder?.getBoundingClientRect(), b = window.__drag.holder?.closest('.panel-body')?.getBoundingClientRect();
        return h && b ? { holder: [h.x, h.y, h.right, h.bottom].map(Math.round), body: [b.x, b.y, b.right, b.bottom].map(Math.round) } : null; })()`);
      const view = await main.eval(`(() => { const { BrowserWindow } = require("electron"); const v = BrowserWindow.getAllWindows().flatMap((w) => w.contentView.children).find((v) => v.__probed && v.webContents.getURL() === ${js(current.url)}); const r = v?.getBounds(); return r ? [r.x, r.y, r.x + r.width, r.y + r.height] : null; })()`);
      L.shots.push({ name, file: path.basename(file), ...facts, view });
      return file;
    }

    /* ── 1. The long chat: drags, traced drags, resizes ── */
    await show(chats.long);
    const offset = await restOffset();
    L.restOffset = offset;
    L.restLong = await rest();
    if (DO.has("drag")) {
      await drag(); await sleep(600);
      for (let i = 0; i < RUNS; i++) { L.drags.long.push(reduceDrag(await measuredDrag(), offset)); await sleep(600); }
      console.log(`${tag} long drag moves/s ${L.drags.long.map((d) => d.dividerMovesPerSec).join(", ")}; wait ${L.drags.long.map((d) => d.during.noFrameMs).join(", ")}; after ${L.drags.long.map((d) => d.after.noFrameMs).join(", ")}`);
    }
    if (DO.has("trace")) {
      for (let i = 0; i < RUNS; i++) { L.traced.push(await tracedDrag(offset)); await sleep(800); }
      console.log(`${tag} traced per move ${js(L.traced.map((d) => d.perMove))}`);
    }
    // Where the rim ends against where the panes do, at rest after the drags.
    L.rim = await page.eval(`(() => { const m = document.querySelector('.view-main')?.getBoundingClientRect().right;
      return { writes: window.__rimWrites ?? null, corrections: window.__rimCorrections ?? null,
        offPx: ['.workspace-frame', '.main'].map((q) => { const b = document.querySelector(q); return Math.round((b.getBoundingClientRect().right - m - (parseFloat(getComputedStyle(b).getPropertyValue('--rim-end')) || 0)) * 100) / 100; }) }; })()`);
    console.log(`${tag} rim ${js(L.rim)}`);
    if (DO.has("resize")) {
      for (let i = 0; i < RUNS; i++) { L.resizes.push(await measuredResize()); await sleep(800); }
      console.log(`${tag} resize fps ${L.resizes.map((r) => r.framesPerSec).join(", ")}; wait ${L.resizes.map((r) => r.longestNoFrameMs).join(", ")}`);
    }
    write("results.json", results);

    /* ── 2. The side panel closed and opened, long chat ── */
    if (DO.has("toggle")) {
      for (let i = 0; i < RUNS; i++) {
        L.toggles.push(await measuredToggle("Hide side panel", i === RUNS - 1)); await sleep(800);
        L.toggles.push(await measuredToggle("Show side panel", i === RUNS - 1)); await sleep(1000);
      }
      console.log(`${tag} toggles ${js(L.toggles.map((t) => [t.label[0], t.longestGapMs, t.settledMs, t.trace?.maxElements]))}`);
      await until(() => page.eval(panelShown), 5_000, "the panel back").catch(() => L.notes.push("panel not back after toggles"));
      await show(chats.long);
    }

    /* ── 3. Switches ── */
    if (DO.has("switch")) {
      const seq = ["short", "long", "short", "long", "bare", "long", "bare", "short", "bare", "long"];
      let from = current;
      for (const name of seq) {
        const sw = await measuredSwitch(chats[name], from);
        sw.panelAfter = await page.eval(panelShown);
        L.switches.push(sw);
        from = chats[name];
        current = chats[name];
        await sleep(900);
      }
      console.log(`${tag} switches ${js(L.switches.map((s) => [s.kind, s.paintedMs, s.longestGapMs, s.pageShownMs]))}`);
    }
    // Ways to hide a kept chat without throwing its layout away, each put in as a style in the same launch.
    if (DO.has("keep")) {
      const ALL = ".panel-body > .pane-slot:has(> .session-pane)", HID = ".panel-body > .pane-slot[hidden]:has(> .session-pane)";
      const stay = `${ALL} { position: absolute !important; inset: 0 !important; } @layer theme { ${HID} { display: flex !important; } }`;
      const WAYS = { main: "" };
      // The far rows are marked as the long chat is left, at the height they have, and laid out a few a
      // frame once it is back ("rows"), or left marked ("rowsStay").
      await page.eval(`(() => {
        const col = () => { const t = window.__drag.shown('.transcript'); return [...t.querySelectorAll('*')].find((e) => e.children.length > 100); };
        window.__rows = {
          mark() {
            const t = window.__drag.shown('.transcript'), v = t.getBoundingClientRect(), t0 = performance.now();
            const far = [...col().children].map((row) => ({ row, r: row.getBoundingClientRect() })).filter(({ r }) => r.bottom < v.top - v.height || r.top > v.bottom + v.height);
            for (const { row, r } of far) { row.style.setProperty('contain-intrinsic-block-size', 'auto ' + r.height + 'px'); row.style.setProperty('content-visibility', 'auto'); }
            this.far = far.map((f) => f.row).reverse(); this.t = t; this.height = t.scrollHeight;
            return { far: far.length, rows: col().children.length, ms: Math.round(performance.now() - t0) };
          },
          clear(row) { row.style.removeProperty('content-visibility'); row.style.removeProperty('contain-intrinsic-block-size'); },
          catchUp() {
            const left = [...this.far], t = this.t; let shown = 0; this.frames = 0; this.done = null; const t0 = performance.now();
            const step = () => {
              if (!t.clientWidth || shown++ < 2) return void requestAnimationFrame(step);
              const at = performance.now(); this.frames++;
              while (left.length && performance.now() - at < 6) { for (const row of left.splice(0, 6)) this.clear(row); t.scrollTop = t.scrollHeight; }
              if (left.length) requestAnimationFrame(step); else this.done = Math.round(performance.now() - t0);
            };
            requestAnimationFrame(step);
          },
        }; return true; })()`);
      await page.eval(`(() => { window.__drag.shown = (q) => [...document.querySelectorAll(q)].find((e) => !e.closest('.pane-slot[hidden]') && e.getBoundingClientRect().width > 0) ?? null; return true; })()`);
      const cost = (events) => {
        const out = {};
        for (const [key, names] of [["layout", ["Layout"]], ["style", ["UpdateLayoutTree", "RecalculateStyles"]], ["paint", ["Paint", "PrePaint", "Layerize"]]]) {
          const all = events.filter((e) => e.ph === "X" && names.includes(e.name)).map((e) => (e.dur ?? 0) / 1000);
          out[key] = Math.round(all.reduce((a, b) => a + b, 0)); out[`${key}Max`] = Math.round(Math.max(0, ...all));
        }
        return out;
      };
      const ways = Object.keys(WAYS);
      L.keep = [];
      for (let i = 0; i < ways.length; i++) {
        const way = ways[(n + i) % ways.length];
        await page.eval(`(() => { document.getElementById('keep-way')?.remove(); const s = document.createElement('style'); s.id = 'keep-way'; s.textContent = ${js(WAYS[way])}; document.head.append(s); return true; })()`);
        for (const chat of [chats.long, chats.bare, chats.short]) { await open(chat); await sleep(1200); }
        current = chats.short;
        await page.eval(`(() => { for (const row of window.__rows.far ?? []) window.__rows.clear(row); window.__rows.far = []; return true; })()`);
        const hidden = await page.eval(`[...document.querySelectorAll('.panel-body > .pane-slot[hidden]')].filter((e) => e.querySelector('.session-pane')).map((e) => ({ display: getComputedStyle(e).display, w: Math.round(e.getBoundingClientRect().width) }))`);
        for (let k = 0; k < 8; k++) {
          const trace = k === 7;
          const go = async (to, from) => {
            const marked = way !== "main" && from === chats.long ? await page.eval(`window.__rows.mark()`) : null;
            if (way === "rows" && to === chats.long && k > 0) await page.eval(`(window.__rows.catchUp(), true)`);
            const r = trace ? await traced(() => measuredSwitch(to, from)) : { value: await measuredSwitch(to, from) };
            current = to;
            const caught = to === chats.long ? await page.eval(`({ frames: window.__rows.frames ?? null, done: window.__rows.done ?? null, height: window.__drag.shown('.transcript').scrollHeight, was: window.__rows.height ?? null, end: Math.round(window.__drag.shown('.transcript').scrollHeight - window.__drag.shown('.transcript').scrollTop - window.__drag.shown('.transcript').clientHeight) })`) : null;
            L.keep.push({ way, trace, hidden, k, marked, caught, to: to.name, gapMs: r.value.longestGapMs, gapFrom: r.value.gapFrom, paintedMs: r.value.paintedMs, ...(trace ? cost(r.events) : {}) });
            await sleep(to === chats.long ? 3000 : 900);
            if (to === chats.long) L.keep.at(-1).settled = await page.eval(`(() => { const t = window.__drag.shown('.transcript'); return { height: t.scrollHeight, end: Math.round(t.scrollHeight - t.scrollTop - t.clientHeight), left: [...t.querySelectorAll('*')].filter((e) => e.style.contentVisibility === 'auto').length }; })()`);
          };
          await go(chats.long, chats.short);
          await go(chats.short, chats.long);
        }
      }
      await page.eval(`document.getElementById('keep-way')?.remove()`);
      console.log(`${tag} keep ${js(L.keep)}`);
    }
    if (DO.has("strace")) {
      await show(chats.short);
      await sleep(900);
      L.long = []; L.gapTrace = [];
      for (let i = 0; i < 4; i++) {
        const go = async () => { const sw = await measuredSwitch(chats.long, chats.short); current = chats.long; return sw; };
        if (i < 4) L.long.push(await go());
        else {
          const { value: sw, events } = await traced(go, ["cc", "gpu", "viz"]);
          const at = events.find((e) => e.name === "TimeStamp" && js(e.args ?? {}).includes("switch-t0"))?.ts;
          const lo = at + sw.gapFrom * 1000, hi = at + sw.gapTo * 1000, name = new Map(), th = new Map();
          for (const e of events) { if (e.name === "process_name") name.set(e.pid, e.args.name); if (e.name === "thread_name") name.set(`${e.pid}/${e.tid}`, e.args.name); }
          for (const e of events) {
            if (e.ph !== "X" || !e.dur) continue;
            const ms = (Math.min(hi, e.ts + e.dur) - Math.max(lo, e.ts)) / 1000;
            if (ms <= 0) continue;
            const key = `${name.get(e.pid) ?? e.pid} ${name.get(`${e.pid}/${e.tid}`) ?? e.tid} ${e.pid === events.find((x) => x.ts === at)?.pid ? "(app)" : ""}`;
            const m = th.get(key) ?? th.set(key, new Map()).get(key), v = m.get(e.name) ?? { n: 0, ms: 0, max: 0 };
            v.n++; v.ms += ms; v.max = Math.max(v.max, ms); m.set(e.name, v);
          }
          L.gapTrace.push({ gapMs: sw.longestGapMs, gapFrom: sw.gapFrom, found: at !== undefined, threads: [...th].map(([thread, m]) => ({ thread, top: [...m].map(([n, v]) => ({ name: n, n: v.n, ms: Math.round(v.ms), max: Math.round(v.max) })).filter((v) => v.ms >= 2).sort((a, b) => b.ms - a.ms).slice(0, 25) })).filter((t) => t.top.length) });
        }
        await sleep(900);
        await measuredSwitch(chats.short, chats.long); current = chats.short;
        await sleep(900);
      }
      console.log(`${tag} into the long chat ${js(L.long.map((s) => [s.gapFrom, s.longestGapMs, s.worstLoaf]))}`);
    }
    write("results.json", results);

    /* ── 4. The short chat: drags ── */
    if (DO.has("short")) {
      await show(chats.short);
      const off = await restOffset();
      L.restShort = await rest();
      await drag(); await sleep(600);
      for (let i = 0; i < RUNS; i++) { L.drags.short.push(reduceDrag(await measuredDrag(), off)); await sleep(600); }
      console.log(`${tag} short drag moves/s ${L.drags.short.map((d) => d.dividerMovesPerSec).join(", ")}; wait ${L.drags.short.map((d) => d.during.noFrameMs).join(", ")}`);
    }

    /* ── 5. Pictures during a drag, long chat ── */
    if (DO.has("shots") && canShoot) {
      await show(chats.long);
      await capture("rest");
      const c = await handleCentre();
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: c.x, y: c.y, pointerType: "mouse" });
      await sleep(100);
      await mouse("mousePressed", c.x, c.y);
      for (let k = 1; k <= 15; k++) { await mouse("mouseMoved", c.x - 15 * k, c.y); await sleep(16); }
      await sleep(150); await capture("held-wider");
      // Moving: moves on the clock while the screen is taken.
      let moving = true;
      const mover = (async () => { const t0 = Date.now(); while (moving) { const el = Date.now() - t0; const ph = (el % 1000) / 1000;
        await mouse("mouseMoved", c.x - 225 + 300 * (ph < 0.5 ? ph * 2 : 2 - ph * 2), c.y); await sleep(16); } })();
      for (let i = 0; i < 4; i++) { await sleep(180); await capture(`moving-${i}`); }
      moving = false; await mover;
      for (let k = 1; k <= 15; k++) { await mouse("mouseMoved", c.x + 10 * k, c.y); await sleep(16); }
      await sleep(150); await capture("held-narrower");
      await mouse("mouseReleased", c.x + 150, c.y);
      await sleep(80); await capture("released");
      await sleep(1200); await capture("settled");
    }
    L.radiusCallsTotal = await main.eval(`globalThis.__bounds.radius.length`);
    L.radiusCallsList = await main.eval(`globalThis.__bounds.radius.slice(0, 20)`);
  } catch (err) {
    L.error = String(err?.stack ?? err);
    console.log(`${tag} FAILED ${L.error}`);
    await page.send("Page.captureScreenshot", { format: "png" }).then(({ data }) => fs.writeFileSync(path.join(outs[0], `${tag}-failure.png`), Buffer.from(data, "base64"))).catch(() => {});
  } finally {
    write("results.json", results);
    api?.close();
    await app.stop();
  }
}

try {
  for (const [n, build] of ORDER.entries()) {
    // "a:off" is build a with no background; "a:<picture>" is build a with that one.
    await withBuild(build.split(":")[0], () => launch(build, n));
    await sleep(2000);
  }
} finally {
  write("results.json", results);
  for (const dir of outs.slice(1)) for (const f of fs.readdirSync(outs[0])) if (f.endsWith(".png")) fs.copyFileSync(path.join(outs[0], f), path.join(dir, f));
  server.close();
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
