/**
 * Temporary (tmp/speed-release-compare): the pointer swept down and up a full sidebar, two releases in turn.
 *   LIVE_ORDER=a:off,b:off node apps/desktop/scripts/hover-parts-live.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR;
fs.mkdirSync(OUT, { recursive: true });
const ORDER = process.env.LIVE_ORDER.split(",");
const SESSIONS = 30;
const ROW = '.item:not([data-actions="0"]) > .item-row', TITLE = `${ROW} :is(.item-title, .item-where)`;
const NOVEIL = `${ROW} { transition-property: background-color, color, --sq-fill !important; }`;
const END = "calc(var(--acts-w) - var(--item-end-padding, 8px))";
const PARTS = {
  none: "",
  "row-no-veil": NOVEIL,
  slide: `${NOVEIL} ${TITLE} { mask-image: linear-gradient(to left, transparent ${END}, #000 calc(${END} + var(--sp-3))) !important; mask-size: calc(100% + ${END} + var(--sp-3)) 100% !important; mask-repeat: no-repeat !important; mask-position: 0 0; transition: mask-position 160ms var(--ease-out) !important; }
    .item:not([data-actions="0"]):hover > .item-row :is(.item-title, .item-where) { mask-position: 100% 0; }`,
  steps: `${ROW} { transition: background-color var(--dur-hover) var(--ease-out), color var(--dur-hover) var(--ease-out), --sq-fill var(--dur-hover) var(--ease-out), --item-veil var(--dur-hover) steps(4) !important; }`,
};
const js = JSON.stringify;
const results = { order: ORDER, launches: [] };
const write = () => fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-hover-parts-"));
const scriptFile = path.join(scriptDir, "fake.json");
const prose = "The loader reads each item, retries a failed one twice and writes the result beside it. ".repeat(6);
fs.writeFileSync(scriptFile, js([{ on: "CHAT", emit: [...Array.from({ length: 30 }, (_, i) => ({ kind: "text", text: `## Part ${i + 1}\n\n${prose}\n\n\`\`\`ts\n${"const step = await load(items[0], { retries: 2 });\n".repeat(10)}\`\`\`\n` })), { kind: "text", text: "Marker end." }] }]));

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
const deepNum = (o, key) => { if (!o || typeof o !== "object") return null; if (typeof o[key] === "number") return o[key];
  for (const v of Object.values(o)) { const n = deepNum(v, key); if (n != null) return n; } return null; };
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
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

const WIN = `require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]`;

async function launch(build, n) {
  const L = { build, n, sweeps: [], traced: [] };
  results.launches.push(L);
  const app = await launchLiveApp({
    name: "hover-parts", inspect: true, timeoutMs: 60_000,
    env: { REALM_HTML_MENUS: "1", REALM_LIVE_SCRATCH: "1", REALM_FAKE_SCRIPT: scriptFile },
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  });
  const { page, main } = app;
  let api = null;
  try {
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await main.eval(`(${WIN}.setSize(1600, 1000), true)`);
    await setupLiveSpace(page, "Realm");
    api = rpc(app.ports.server, await daemonToken(app.home));
    await api.ready;
    const [space] = await api.call("spaces.list", {});
    let last;
    for (let i = 0; i < SESSIONS; i++) last = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title: `Loader task ${i + 1}` });
    for (const s of await api.call("sessions.list", { spaceId: space.id })) if (s.agentKind !== "fake") await api.call("sessions.delete", { id: s.id });
    await until(() => page.eval(`!!${STORE} && !document.querySelector('.onboarding-ready-shell')`), 30_000, "the normal shell");
    await page.eval(`(async () => { const s = ${STORE}.getState(); await s.setBackground(${js(build.split(":")[1])}); await s.setReduceMotion('off'); await s.openItem(${js(last.itemId)}); return true; })()`);
    await api.call("sessions.send", { id: last.session.id, text: "CHAT" });
    await until(() => page.eval(`[...document.querySelectorAll('.transcript')].some((t) => t.textContent.includes('Marker end.'))`), 120_000, "the chat drawn");
    await page.eval(`(() => { [...document.querySelectorAll('button')].find((e) => /^Show all/.test(e.textContent.trim()))?.click(); return true; })()`);
    await until(() => page.eval(`document.querySelectorAll('.item-list .item-row').length >= 20`), 15_000, "every session's row");
    await sleep(2500);
    const col = await page.eval(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].map((e) => e.getBoundingClientRect()).filter((b) => b.height > 0);
      return { x: Math.round(r[0].x + r[0].width / 2), top: Math.max(60, Math.round(Math.min(...r.map((b) => b.top)))), bottom: Math.min(innerHeight - 60, Math.round(Math.max(...r.map((b) => b.bottom)))) }; })()`);
    Object.assign(L, { col, ...(await page.eval(`({ rows: document.querySelectorAll('.item-list .item-row').length, elements: document.getElementsByTagName('*').length, w: innerWidth, h: innerHeight,
      background: ${STORE}.getState().background, ease: getComputedStyle(document.querySelector('.item-list .item-row')).transitionDuration })`)) });
    await page.eval(`(() => { const st = window.__sweep = { on: false, t: [], loaf: [], lit: new Set() };
      const tick = (t) => { if (st.on) st.t.push(t); requestAnimationFrame(tick); }; requestAnimationFrame(tick);
      addEventListener('pointerover', (e) => { const r = e.target.closest?.('.item-row'); if (st.on && r) st.lit.add(r); }, true);
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (st.on) st.loaf.push(Math.round(e.duration)); }).observe({ type: 'long-animation-frame' });
      return true; })()`);
    const move = (x, y) => page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y, pointerType: "mouse" });
    const sweep = async () => {
      await move(1000, 500);
      await sleep(500);
      await page.eval(`(() => { const s = window.__sweep; s.t = []; s.loaf = []; s.lit.clear(); s.on = true; console.timeStamp('sweep-start'); return true; })()`);
      const t0 = Date.now(), dur = 3000, sends = [];
      for (let k = 1; ; k++) {
        const wait = t0 + k * (1000 / 60) - Date.now();
        if (wait > 0) await sleep(wait);
        const p = (Date.now() - t0) / dur;
        if (p > 1) break;
        sends.push(move(col.x, Math.round(col.top + (col.bottom - col.top) * (p < 0.5 ? p * 2 : 2 - p * 2))));
      }
      await Promise.all(sends);
      const r = await page.eval(`(() => { const s = window.__sweep; s.on = false; console.timeStamp('sweep-end'); return { t: s.t, loaf: s.loaf, rowsHit: s.lit.size }; })()`);
      const gaps = r.t.slice(1).map((x, i) => x - r.t[i]);
      return { sent: sends.length, spanMs: Math.round(r.t.at(-1) - r.t[0]), fps: +(gaps.length / ((r.t.at(-1) - r.t[0]) / 1000)).toFixed(1), over25: gaps.filter((g) => g > 25).length,
        worstMs: +Math.max(...gaps).toFixed(1), loaf: r.loaf, rowsHit: r.rowsHit };
    };
    let events = [], finished = null;
    page.on("Tracing.dataCollected", (p) => events.push(...p.value));
    page.on("Tracing.tracingComplete", () => finished?.());
    const traced = async (cats) => {
      events = [];
      const done = new Promise((res) => { finished = res; });
      await page.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { recordMode: "recordAsMuchAsPossible", includedCategories: ["toplevel", "devtools.timeline", ...cats] } });
      const s = await sweep();
      await page.send("Tracing.end");
      await done;
      const mark = (name) => events.find((e) => e.name === "TimeStamp" && js(e.args ?? {}).includes(name));
      const from = mark("sweep-start"), to = mark("sweep-end");
      const mine = events.filter((e) => e.pid === from.pid && e.tid === from.tid && e.ph === "X" && e.ts >= from.ts && e.ts <= to.ts);
      const sum = (name) => { const es = mine.filter((e) => e.name === name); return { n: es.length, ms: +(es.reduce((a, e) => a + e.dur, 0) / 1000).toFixed(1) }; };
      const style = mine.filter((e) => e.name === "UpdateLayoutTree").map((e) => deepNum(e.args, "elementCount") ?? 0);
      return { ...s, style: sum("UpdateLayoutTree"), layout: sum("Layout"), prePaint: sum("PrePaint"), paint: sum("Paint"), task: sum("ThreadControllerImpl::RunTask"), elements: style.reduce((a, b) => a + b, 0) };
    };
    const wear = (name) => page.eval(`(() => { document.getElementById('hover-part')?.remove(); const s = document.createElement('style'); s.id = 'hover-part'; s.textContent = ${js(PARTS[name])}; document.head.append(s);
      const r = document.querySelector('.item-list .item:not([data-actions="0"]) > .item-row'), c = (q) => getComputedStyle(r.parentElement.querySelector(q)).transitionProperty; return { row: getComputedStyle(r).transitionProperty, title: c('.item-title'), actions: c('.item-actions'), mask: getComputedStyle(r.querySelector('.item-title')).maskSize, at: getComputedStyle(r.querySelector('.item-title')).maskPosition }; })()`);
    const names = build[0] === "a" ? ["none"] : Object.keys(PARTS);
    await sweep();
    for (let round = 0; round < 4; round++) for (let k = 0; k < names.length; k++) {
      const part = names[(k + n * 2 + round * 3) % names.length];
      const on = await wear(part);
      await sleep(300);
      L.traced.push({ part, round, on, ...(await traced([])) });
    }
    L.selectors = {};
    for (const part of build[0] === "a" ? ["none"] : ["none", "slide"]) {
      await wear(part);
      await sleep(300);
      await traced(["disabled-by-default-blink.debug"]);
      const by = new Map();
      for (const e of events.filter((e) => e.name === "SelectorStats")) for (const t of e.args?.selector_stats?.selector_timings ?? []) {
        const v = by.get(t.selector) ?? { selector: t.selector, us: 0, tries: 0, hits: 0 };
        v.us += t["elapsed (us)"] ?? 0; v.tries += t.match_attempts ?? 0; v.hits += t.match_count ?? 0; by.set(t.selector, v);
      }
      const all = [...by.values()].sort((a, b) => b.us - a.us);
      L.selectors[part] = { totalUs: Math.round(all.reduce((a, v) => a + v.us, 0)), tries: all.reduce((a, v) => a + v.tries, 0), top: all.slice(0, 40).map((v) => ({ ...v, selector: v.selector.slice(0, 220) })) };
    }
    console.log(`${n} ${build}: ${L.traced.map((t) => `${t.part} ${t.style.ms}ms/${t.elements}`).join(", ")}`);
    if (n <= 4) await app.screenshot(path.join(OUT, `${n}-${build.replace(":", "-")}.png`)).catch(() => {});
  } finally { api?.close(); await app.stop(); }
}

let bad = 0;
for (const [i, entry] of ORDER.entries()) {
  try { await withBuild(entry.split(":")[0], () => launch(entry, i + 1)); }
  catch (err) { bad++; results.launches.at(-1).error = String(err?.stack ?? err); console.log(`${i + 1} ${entry} failed: ${err?.stack ?? err}`); if (i < 2 && bad === 2) break; }
  write();
}
fs.rmSync(scriptDir, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
