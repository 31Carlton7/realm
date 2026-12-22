/**
 * A teammate's chat against a fresh session, in one run of the built app: open, type and scroll in each,
 * at rest and while sub-agents stream. The teammate's log is copied from a real home, read only
 * (PERF_FROM_DB, PERF_FROM_SESSION); nothing is billed, as every session here runs the fake agent.
 *
 *   pnpm build && PERF_FROM_DB=~/Realm/realm.db PERF_FROM_SESSION=<id> node apps/desktop/scripts/teammate-perf-live.mjs
 *
 * Compare the two arms of one run, not two runs: other work on the Mac slows both arms alike. LIVE_OUT
 * keeps a CPU profile per phase and a screenshot, which hold the copied chat, so delete it after.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
const KEYS = Number(process.env.PERF_KEYS ?? 25), KIDS = Number(process.env.PERF_KIDS ?? 400), RUNNING = Number(process.env.PERF_RUNNING ?? 8);
const FROM_DB = process.env.PERF_FROM_DB, FROM = process.env.PERF_FROM_SESSION;
if (!FROM_DB || !FROM) { console.error("Set PERF_FROM_DB and PERF_FROM_SESSION"); process.exit(1); }
const OUT = process.env.LIVE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "realm-teammate-perf-"));
fs.mkdirSync(OUT, { recursive: true });
const scriptFile = path.join(OUT, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify([{ on: "PERF_KID", emit: [...Array.from({ length: 1200 }, (_, i) => ({ kind: "tool", name: "Read", input: { file_path: `src/k${i}.ts` }, result: "line of the file\n".repeat(40), holdMs: 25 })), { kind: "text", text: "Done." }] }]));
const app = await launchLiveApp({ name: "teammate-perf", env: { REALM_FAKE_SCRIPT: scriptFile }, args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
const page = app.page;
const ev = (expr) => page.eval(expr);
const report = (k, v) => console.log(`RESULT ${k} ${JSON.stringify(v)}`);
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

/* Page-side probes: the pane on screen, its transcript's rows, keystroke timings and long frames. */
const PROBES = `(() => {
  const pane = () => [...document.querySelectorAll(".session-pane[data-visible]")].find((p) => p.getBoundingClientRect().width > 0) ?? null;
  const col = () => pane()?.querySelector(".transcript-col") ?? null;
  const long = [];
  new PerformanceObserver((l) => { for (const e of l.getEntries()) long.push({ at: e.startTime, ms: e.duration }); }).observe({ type: "long-animation-frame", buffered: false });
  const keys = [];
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.name === "keydown") keys.push(e.duration); }).observe({ type: "event", durationThreshold: 16, buffered: false });
  const painted = [];
  document.addEventListener("input", () => { const t = performance.now(); requestAnimationFrame(() => setTimeout(() => painted.push(performance.now() - t))); }, true);
  globalThis.__perf = {
    pane, col,
    shape() { const p = pane(); return { rows: col()?.childElementCount ?? 0, paneNodes: p ? p.getElementsByTagName("*").length : 0, heapMB: Math.round((performance.memory?.usedJSHeapSize ?? 0) / 1048576) }; },
    mark() { return { t: performance.now(), keys: keys.length, painted: painted.length, long: long.length }; },
    since(m) {
      const pick = (a) => a.slice().sort((x, y) => x - y);
      const stat = (a) => { const s = pick(a); return s.length ? { n: s.length, median: Math.round(s[s.length >> 1]), p95: Math.round(s[Math.min(s.length - 1, Math.floor(s.length * 0.95))]), max: Math.round(s[s.length - 1]) } : { n: 0 }; };
      const lf = long.slice(m.long);
      return { keydownEventTiming: stat(keys.slice(m.keys)), inputToNextFrame: stat(painted.slice(m.painted)), longFrames: lf.length, longFrameMs: Math.round(lf.reduce((a, e) => a + e.ms, 0)) };
    },
    frames(ms) { return new Promise((res) => { const gaps = []; let last = performance.now(); const t0 = last; const tick = (t) => { const n = performance.now(); gaps.push(n - last); last = n; if (n - t0 < ms) requestAnimationFrame(tick); else { const s = gaps.sort((a, b) => a - b); res({ frames: s.length, p50: +s[s.length >> 1].toFixed(1), p95: +s[Math.floor(s.length * .95)].toFixed(1), max: Math.round(s.at(-1)), over33: s.filter((g) => g > 33).length }); } }; requestAnimationFrame(tick); }); },
    /** Click the row, then watch every frame until the transcript has held still for ten. */
    open(title) {
      return new Promise((resolve) => {
        const row = title.startsWith("#") ? document.querySelector('.sb-teammate[data-session="' + title.slice(1) + '"] button') ?? document.querySelector('.sb-teammate[data-session="' + title.slice(1) + '"]') : [...document.querySelectorAll(".item-row")].find((r) => r.textContent.includes(title));
        const t0 = performance.now();
        const lf0 = long.length;
        row.click();
        let first = null, last = -1, still = 0, settled = null;
        const tick = () => {
          const n = col()?.childElementCount ?? 0;
          if (n > 0 && first === null) first = performance.now() - t0;
          if (n > 0 && n === last) still++; else { still = 0; settled = performance.now() - t0; }
          last = n;
          if (still >= 10 || performance.now() - t0 > 30000) {
            const lf = long.slice(lf0);
            resolve({ firstFrameMs: Math.round(first ?? -1), settledMs: Math.round(settled ?? -1), longFrames: lf.length, longFrameMs: Math.round(lf.reduce((a, e) => a + e.ms, 0)) });
          } else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    },
  };
  return true;
})()`;

const BOX = `__perf.pane()?.querySelector('[role="textbox"][aria-label*="essage" i], textarea')`;

async function typeKeys(n) {
  await ev(`(() => { const b = ${BOX}; b?.focus(); return !!b; })()`);
  for (let i = 0; i < n; i++) {
    const ch = "abcdefghij"[i % 10];
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: ch, code: `Key${ch.toUpperCase()}`, text: ch, unmodifiedText: ch, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: ch, code: `Key${ch.toUpperCase()}`, windowsVirtualKeyCode: ch.toUpperCase().charCodeAt(0) });
    await sleep(60);
  }
  await sleep(300);
}

async function clearDraft() {
  await ev(`(() => { const b = ${BOX}; b?.focus(); return true; })()`);
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", modifiers: 4, key: "a", code: "KeyA", windowsVirtualKeyCode: 65 });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 4, key: "a", code: "KeyA", windowsVirtualKeyCode: 65 });
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Backspace", code: "Backspace", windowsVirtualKeyCode: 8 });
}


const sql = (text) => execFileSync("sqlite3", ["-cmd", ".timeout 8000", path.join(app.home, "realm.db")], { input: text, encoding: "utf8" });
async function profiled(name, fn) {
  await page.send("Profiler.enable"); await page.send("Profiler.setSamplingInterval", { interval: 500 }); await page.send("Profiler.start");
  await fn();
  const { profile } = await page.send("Profiler.stop");
  fs.writeFileSync(path.join(OUT, `${name}.cpuprofile`), JSON.stringify(profile));
}
async function type(name) { const m = await ev("__perf.mark()"); await typeKeys(KEYS); report(name + " type", { ...(await ev(`__perf.since(${JSON.stringify(m)})`)), ...(await ev("__perf.shape()")) }); await clearDraft(); }
async function scroll(name) {
  const at = await ev(`(() => { const r = __perf.pane().querySelector(".transcript").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  const got = ev("__perf.frames(2500)");
  for (let i = 0; i < 120; i++) { page.send("Input.dispatchMouseEvent", { type: "mouseWheel", ...at, deltaX: 0, deltaY: i < 80 ? -220 : 440 }).catch(() => {}); await sleep(18); }
  report(name + " scroll", await got);
}
try {
  await setupLiveSpace(page, "Perf");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const api = rpc(app.ports.server, await daemonToken(app.home)); await api.ready;
  const [space] = await api.call("spaces.list", {});
  for (const s of await api.call("sessions.listAllFull", {})) await api.call("sessions.setAgent", { id: s.id, agentKind: "fake" }).catch(() => {});
  const mk = async (title) => (await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title, permissionMode: "default" })).session;
  const fresh = await mk("Fresh session");
  await api.call("sessions.send", { id: fresh.id, text: "hello", attachments: [], mentions: [] });
  const mate = await api.call("teammates.create", { spaceId: space.id, name: "Big Mate", brief: "Work.", agentKind: "fake" });
  const home = (await api.call("teammates.home", { id: mate.id })).sessionId;
  const kids = [];
  for (let i = 0; i < KIDS; i += 20) kids.push(...await Promise.all(Array.from({ length: Math.min(20, KIDS - i) }, (_, j) => mk(`kid ${i + j}`))));
  sql(`ATTACH 'file:${FROM_DB}?mode=ro' AS r;
INSERT INTO session_events (session_id, ts, type, payload_json) SELECT '${home}', ts, type, payload_json FROM r.session_events WHERE session_id = '${FROM}' ORDER BY seq;
${kids.length ? `UPDATE sessions SET dispatched_by_kind = 'session', dispatched_by_session_id = '${home}', teammate_id = '${mate.id}' WHERE id IN (${kids.map((k) => `'${k.id}'`).join(",")});` : ""}`);
  console.log("INFO seeded", sql(`SELECT count(*) FROM session_events WHERE session_id='${home}'`).trim(), "events,", kids.length, "children");
  await page.eval("location.reload()").catch(() => {});
  await until(() => ev(`!!document.querySelector('.sb-teammate[data-session="${home}"]')`).catch(() => false), 20_000, "the teammate's row");
  await ev(PROBES); await sleep(1500);
  const arms = [["fresh", "Fresh session"], ["mate", "#" + home]];
  for (const [n, t] of arms) { report(n + " open", await ev(`__perf.open(${JSON.stringify(t)})`)); await sleep(800); await profiled(n + "-type", () => type(n)); await profiled(n + "-scroll", () => scroll(n)); }
  for (const [n, t] of arms) report(n + " reopen", await ev(`__perf.open(${JSON.stringify(t)})`));
  await app.screenshot(path.join(OUT, "mate.png"));
  for (const k of kids.slice(0, RUNNING)) await api.call("sessions.send", { id: k.id, text: "PERF_KID", attachments: [], mentions: [] });
  await sleep(1500);
  for (const [n, t] of arms) { report(n + " open, busy", await ev(`__perf.open(${JSON.stringify(t)})`)); await sleep(500); await profiled(n + "-busy-type", () => type(n + " busy")); await profiled(n + "-busy-scroll", () => scroll(n + " busy")); }
  const live = await api.call("sessions.listAllFull", {}); report("still running", live.filter((s) => s.status === "running").length);
  api.close();
} catch (err) { console.log("FAIL", err?.stack ?? err); process.exitCode = 1; await app.screenshot(path.join(OUT, "failure.png")).catch(() => {}); }
finally { await app.stop(); console.log("INFO", OUT); }
