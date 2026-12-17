/**
 * How a long, tool-heavy session feels (#1124): the time to open it, and how long a keystroke in its
 * prompter takes to reach the screen — at rest, and while a long run streams in after a send.
 *
 *   pnpm build && node apps/desktop/scripts/long-session-perf-live.mjs
 *
 * REALM_PORT and REALM_DEVTOOLS_PORT pin the app's two ports, so a run stays clear of other apps.
 *
 * Boots the built app quietly on a scratch home with the fake agent. Seeds a session of PERF_EVENTS
 * events (3,500 by default: a prompt, then tool calls and their results, with a short answer every
 * fifty calls) straight into the scratch DB, and times:
 *
 *   open      a click on its sidebar row → the first frame showing its transcript, and the frame its
 *             transcript stopped changing (rows unchanged for ten frames)
 *   idle      PERF_KEYS keystrokes typed into the prompter of the opened session
 *   streaming the same, while the fake agent answers a sent prompt with PERF_RUN_TOOLS tool calls,
 *             after the reader has scrolled to the end once — the reader following a long run
 *   after     the same again once the run has settled and the reader is at the end
 *
 * A keystroke's latency is read two ways: Event Timing's `duration` for its `keydown` (input to the
 * next paint, in 8 ms steps), and in the page from the `input` event to the frame after the next
 * requestAnimationFrame. Each phase also prints the transcript's drawn rows, the pane's DOM nodes and
 * the JS heap, and the long-animation-frame time spent meanwhile. Run it on a build of main and on a
 * build of the fix and compare the RESULT lines; `results.json` in LIVE_OUT holds the same numbers.
 *
 * Nothing is billed: every session runs the fake agent. Writes only under the OS temp dir.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const EVENTS = Number(process.env.PERF_EVENTS ?? 3500);
const KEYS = Number(process.env.PERF_KEYS ?? 40);
const RUN_TOOLS = Number(process.env.PERF_RUN_TOOLS ?? 1500);
const RUN_HOLD_MS = Number(process.env.PERF_RUN_HOLD_MS ?? 15);
const OUT = process.env.LIVE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "realm-long-session-perf-"));
fs.mkdirSync(OUT, { recursive: true });
const TITLE = "Long tool run";
const RUN_PROMPT = "PERF_RUN keep going through the repo";

const results = {};
const report = (phase, numbers) => {
  results[phase] = numbers;
  console.log(`RESULT ${phase} ${JSON.stringify(numbers)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ events: EVENTS, keys: KEYS, runTools: RUN_TOOLS, results }, null, 2));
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

/** The seeded log: one prompt, then call/result pairs with an answer every fifty calls. */
function seedEvents(count, at) {
  const out = [[at, "user_message", { text: "Audit every module and fix what you find.", attachments: [] }], [at + 1, "status", { status: "running" }]];
  let ts = at + 2;
  for (let i = 0; out.length < count - 2; i++) {
    if (i % 50 === 0) out.push([ts++, "assistant_text", { messageId: `m${i}`, text: `Checked **${i}** modules so far; \`src/mod${i}.ts\` is next.` }]);
    const read = i % 3 !== 0;
    out.push([ts++, "tool_call", { toolUseId: `seed${i}`, name: read ? "Read" : "Grep", input: read ? { file_path: `src/mod${i}.ts` } : { pattern: `export function f${i}`, path: "src" }, parentToolUseId: null }]);
    out.push([ts++, "tool_result", { toolUseId: `seed${i}`, content: `${i}: ${"const value = compute(input);\n".repeat(16)}`, isError: false }]);
  }
  out.push([ts++, "assistant_text", { messageId: "done", text: "That is every module." }], [ts, "status", { status: "idle" }]);
  return out;
}

const scriptFile = path.join(OUT, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify([{ on: "PERF_RUN", emit: [
  ...Array.from({ length: RUN_TOOLS }, (_, i) => ({ kind: "tool", name: "Read", input: { file_path: `src/run${i}.ts` }, result: `${i}: ${"line of the file\n".repeat(12)}`, holdMs: RUN_HOLD_MS })),
  { kind: "text", text: "Run finished." },
] }]));

// REALM_PORT and REALM_DEVTOOLS_PORT, when set, pin the app's ports; otherwise free ones are picked.
const pinned = Object.fromEntries(["REALM_PORT", "REALM_DEVTOOLS_PORT"].filter((k) => process.env[k]).map((k) => [k, process.env[k]]));
const app = await launchLiveApp({ name: "long-session-perf", env: { REALM_FAKE_SCRIPT: scriptFile, ...pinned },
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
const page = app.page;
const ev = (expr) => page.eval(expr);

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
    /** Click the row, then watch every frame until the transcript has held still for ten. */
    open(title) {
      return new Promise((resolve) => {
        const row = [...document.querySelectorAll(".item-row")].find((r) => r.textContent.includes(title));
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

/** A real wheel to the transcript's end: the scroll the reader makes, which the transcript hears. */
async function wheelToEnd() {
  const at = await ev(`(() => { const r = __perf.pane().querySelector(".transcript").getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
  for (let i = 0; i < 6; i++) {
    await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: 0, deltaY: 100_000 });
    await sleep(120);
  }
}

async function phase(name) {
  const m = await ev("__perf.mark()");
  await typeKeys(KEYS);
  report(name, { ...(await ev(`__perf.since(${JSON.stringify(m)})`)), ...(await ev("__perf.shape()")) });
  await clearDraft();
}

try {
  await setupLiveSpace(page, "Perf");
  await page.eval("location.reload()").catch(() => {});
  await until(() => ev(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  for (const s of await api.call("sessions.listAllFull", {})) await api.call("sessions.setAgent", { id: s.id, agentKind: "fake" }).catch(() => {});
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: TITLE, permissionMode: "default" });
  const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
  const events = seedEvents(EVENTS, Date.now() - 3_600_000);
  const sql = path.join(OUT, "seed.sql");
  fs.writeFileSync(sql, `BEGIN;\n${events.map(([ts, type, payload]) => `INSERT INTO session_events (session_id, ts, type, payload_json) VALUES (${q(session.id)}, ${ts}, ${q(type)}, ${q(JSON.stringify(payload))});`).join("\n")}\nCOMMIT;\n`);
  execFileSync("sqlite3", ["-cmd", ".timeout 5000", path.join(app.home, "realm.db"), `.read ${sql}`]);
  console.log(`INFO seeded ${events.length} events, ${Math.round(fs.statSync(sql).size / 1024)} KB of SQL`);
  // A relaunch-like reload, so the session is read cold from the server rather than from a warm store.
  await page.eval("location.reload()").catch(() => {});
  await until(() => ev(`[...document.querySelectorAll(".item-row")].some((r) => r.textContent.includes(${JSON.stringify(TITLE)}))`), 20_000, "the session's row");
  await ev(PROBES);

  report("open", { ...(await ev(`__perf.open(${JSON.stringify(TITLE)})`)), ...(await ev("__perf.shape()")) });
  await sleep(1500);
  await phase("idle");

  // Sent from the prompter, as a person sends it: the prompt lands at the top and holds the window.
  await ev(`(() => { const b = ${BOX}; b.focus(); return true; })()`);
  await page.send("Input.insertText", { text: RUN_PROMPT });
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  const runMs = RUN_TOOLS * (RUN_HOLD_MS + 5);
  await sleep(Math.min(runMs / 2, 20_000));
  console.log(`INFO halfway through the run ${JSON.stringify(await ev("__perf.shape()"))}`);
  await wheelToEnd();
  await phase("streaming");
  await until(() => api.call("sessions.get", { id: session.id }).then((s) => s.status === "idle"), runMs * 4 + 60_000, "the run to settle");
  await sleep(1000);
  console.log(`INFO run settled, before the reader scrolls ${JSON.stringify(await ev("__perf.shape()"))}`);
  await wheelToEnd();
  await sleep(500);
  await phase("after");
  api.close();
} catch (err) {
  console.log(`FAIL the measurement ran to the end ${String(err?.stack ?? err)}`);
  process.exitCode = 1;
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
  console.log(`INFO results in ${path.join(OUT, "results.json")}`);
}
