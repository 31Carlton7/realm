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
 * PERF_MODE=memory measures what the window HOLDS instead: the renderer's JS heap (after a forced GC,
 * read over CDP with `Runtime.getHeapUsage`) as it opens and leaves many long sessions.
 *
 *   PERF_MODE=memory node apps/desktop/scripts/long-session-perf-live.mjs
 *
 * It seeds PERF_SESSIONS sessions (12) of PERF_EVENTS events (2,000 in this mode, each tool result
 * PERF_RESULT_KB long, 4 KB) in one space, and reads the heap:
 *
 *   boot       the space drawn, nothing opened
 *   opened     every session opened in turn from its sidebar row, so all but the warm few are closed
 *   streamed   a PERF_RUN_TOOLS-call run (300 here) streamed into every one of them
 *   away       the window switched to another space, after PERF_AWAY_MS (the eviction grace and more)
 *   awayRun    a second run streamed into every one of them, the window still away
 *
 * Then it goes back and reopens the first session, which nothing has shown since it was left. It
 * must show the second run, which arrived while nothing showed it, whole: its prompt, every call in
 * its ledger and its last reply. Then it pages back with "Show earlier messages" until the drawn rows
 * stop changing, and writes those rows (times taken out) to `reopened-rows.json`: a build that drops
 * transcripts it no longer shows must draw the same rows there as one that kept it.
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

const MEMORY = process.env.PERF_MODE === "memory";
const EVENTS = Number(process.env.PERF_EVENTS ?? (MEMORY ? 2000 : 3500));
const KEYS = Number(process.env.PERF_KEYS ?? 40);
const RUN_TOOLS = Number(process.env.PERF_RUN_TOOLS ?? (MEMORY ? 300 : 1500));
const SESSIONS = Number(process.env.PERF_SESSIONS ?? 12);
/** How long each tool result is, in KB: a file read, a command's output. The latency run keeps the
 *  short ones it was measured with; the memory run's are the size an agent's usually are. */
const RESULT_KB = Number(process.env.PERF_RESULT_KB ?? (MEMORY ? 4 : 0));
const body = (i, line, lines) => `${i}: ${RESULT_KB > 0 ? line.repeat(Math.ceil((RESULT_KB * 1024) / line.length)) : line.repeat(lines)}`;
/** How long the memory run waits away from the space: past the grace a left transcript is kept for. */
const AWAY_MS = Number(process.env.PERF_AWAY_MS ?? 8000);
const FIRST_PROMPT = "Audit every module and fix what you find.";
const RUN_HOLD_MS = Number(process.env.PERF_RUN_HOLD_MS ?? 15);
const OUT = process.env.LIVE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "realm-long-session-perf-"));
fs.mkdirSync(OUT, { recursive: true });
const TITLE = "Long tool run";
const RUN_PROMPT = "PERF_RUN keep going through the repo";
/** The memory run's second run, sent while the window is in another space: its own words, so the
 *  reopened transcript can be seen to hold what arrived while nothing showed it. */
const AWAY_PROMPT = "PERF_AWAY and the rest of it";

const results = {};
const report = (phase, numbers) => {
  results[phase] = numbers;
  console.log(`RESULT ${phase} ${JSON.stringify(numbers)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ mode: MEMORY ? "memory" : "latency", events: EVENTS, keys: KEYS, runTools: RUN_TOOLS, sessions: MEMORY ? SESSIONS : 1, results }, null, 2));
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
  const out = [[at, "user_message", { text: FIRST_PROMPT, attachments: [] }], [at + 1, "status", { status: "running" }]];
  let ts = at + 2;
  for (let i = 0; out.length < count - 2; i++) {
    if (i % 50 === 0) out.push([ts++, "assistant_text", { messageId: `m${i}`, text: `Checked **${i}** modules so far; \`src/mod${i}.ts\` is next.` }]);
    const read = i % 3 !== 0;
    out.push([ts++, "tool_call", { toolUseId: `seed${i}`, name: read ? "Read" : "Grep", input: read ? { file_path: `src/mod${i}.ts` } : { pattern: `export function f${i}`, path: "src" }, parentToolUseId: null }]);
    out.push([ts++, "tool_result", { toolUseId: `seed${i}`, content: body(i, "const value = compute(input);\n", 16), isError: false }]);
  }
  out.push([ts++, "assistant_text", { messageId: "done", text: "That is every module." }], [ts, "status", { status: "idle" }]);
  return out;
}

const scriptFile = path.join(OUT, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify([{ on: "PERF_RUN", emit: [
  ...Array.from({ length: RUN_TOOLS }, (_, i) => ({ kind: "tool", name: "Read", input: { file_path: `src/run${i}.ts` }, result: body(i, "line of the file\n", 12), holdMs: RUN_HOLD_MS })),
  { kind: "text", text: "Run finished." },
] }, { on: "PERF_AWAY", emit: [
  ...Array.from({ length: RUN_TOOLS }, (_, i) => ({ kind: "tool", name: "Read", input: { file_path: `src/away${i}.ts` }, result: body(i, "line of the file\n", 12), holdMs: RUN_HOLD_MS })),
  { kind: "text", text: "Away run finished." },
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

/** The renderer's JS heap in MB once a full collection has run: what the window holds, not what it
 *  has yet to sweep. Two passes, because the first can leave weakly held objects for the second. */
async function heapMB() {
  for (let i = 0; i < 2; i++) await page.send("HeapProfiler.collectGarbage");
  const { usedSize } = await page.send("Runtime.getHeapUsage");
  return Math.round(usedSize / 1048576);
}

const seedSql = (sessionIds, at) => {
  const q = (s) => `'${String(s).replaceAll("'", "''")}'`;
  const lines = [];
  for (const id of sessionIds) for (const [ts, type, payload] of seedEvents(EVENTS, at)) {
    lines.push(`INSERT INTO session_events (session_id, ts, type, payload_json) VALUES (${q(id)}, ${ts}, ${q(type)}, ${q(JSON.stringify(payload))});`);
  }
  const sql = path.join(OUT, "seed.sql");
  fs.writeFileSync(sql, `BEGIN;\n${lines.join("\n")}\nCOMMIT;\n`);
  execFileSync("sqlite3", ["-cmd", ".timeout 5000", path.join(app.home, "realm.db"), `.read ${sql}`]);
  console.log(`INFO seeded ${lines.length} events over ${sessionIds.length} session(s), ${Math.round(fs.statSync(sql).size / 1024)} KB of SQL`);
};

async function latency() {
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
}

const railTo = (name) => until(() => ev(`(() => {
  const b = [...document.querySelectorAll('.app-rail .rail-space')].find((x) => (x.getAttribute('aria-label') ?? '').startsWith(${JSON.stringify(name)}));
  b?.click(); return !!b; })()`), 15_000, `the rail tile for ${name}`);

/** The sidebar lists a space's newest five; "Show all" brings up the rest. */
const showAll = () => ev(`(() => { for (const b of document.querySelectorAll('.sb-more[aria-expanded="false"]')) b.click(); return true; })()`);

async function memory() {
  await setupLiveSpace(page, "Perf");
  await page.eval("location.reload()").catch(() => {});
  await until(() => ev(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  await api.call("spaces.create", { profileId: space.profileId, name: "Elsewhere", icon: "folder" });
  for (const s of await api.call("sessions.listAllFull", {})) await api.call("sessions.setAgent", { id: s.id, agentKind: "fake" }).catch(() => {});
  const made = [];
  for (let i = 0; i < SESSIONS; i++) {
    const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: `${TITLE} ${String(i + 1).padStart(2, "0")}`, permissionMode: "default" });
    made.push(session);
  }
  seedSql(made.map((s) => s.id), Date.now() - 3_600_000);
  // A build that keeps a left transcript for a grace period reads it from here at launch; a
  // shorter one keeps the run short. A build without the setting ignores it.
  await ev(`localStorage.setItem("realm.transcriptGraceMs", "2000"), true`);
  await page.eval("location.reload()").catch(() => {});
  await until(async () => { await showAll().catch(() => {}); return ev(`[...document.querySelectorAll(".item-row")].filter((r) => r.textContent.includes(${JSON.stringify(TITLE)})).length === ${SESSIONS}`); }, 30_000, "every session's row");
  await ev(PROBES);
  // Gone if the page loads again (an idle window unloaded and woken), which would empty the heap.
  await ev(`globalThis.__perfPage = Math.random(), true`);
  const samePage = () => ev(`globalThis.__perfPage !== undefined`);
  await sleep(1500);
  report("boot", { heapMB: await heapMB() });

  for (const s of made) { await showAll(); await ev(`__perf.open(${JSON.stringify(s.title)})`); }
  await sleep(1000);
  report("opened", { heapMB: await heapMB(), ...(await ev("__perf.shape()")) });

  const runAll = async (label, text = RUN_PROMPT) => {
    for (const s of made) await api.call("sessions.send", { id: s.id, text, attachments: [], mentions: [] });
    const runMs = RUN_TOOLS * (RUN_HOLD_MS + 5);
    await until(async () => (await Promise.all(made.map((s) => api.call("sessions.get", { id: s.id })))).every((s) => s.status === "idle"),
      runMs * 6 + 60_000, `${label}: every run to settle`);
    await sleep(1500);
  };
  await runAll("streamed");
  report("streamed", { heapMB: await heapMB() });

  await railTo("Elsewhere");
  await sleep(AWAY_MS);
  report("away", { heapMB: await heapMB(), samePage: await samePage() });
  await runAll("awayRun", AWAY_PROMPT);
  await sleep(AWAY_MS);
  report("awayRun", { heapMB: await heapMB(), samePage: await samePage() });

  // Back, and the first session again: left first, so the one longest out of sight.
  await railTo("Perf");
  await until(async () => { await showAll().catch(() => {}); return ev(`[...document.querySelectorAll(".item-row")].some((r) => r.textContent.includes(${JSON.stringify(made[0].title)}))`); }, 15_000, "the first session's row");
  await ev(`__perf.open(${JSON.stringify(made[0].title)})`);
  const said = (text) => ev(`(__perf.col()?.textContent ?? "").includes(${JSON.stringify(text)})`);
  await until(() => said("Away run finished."), 20_000, "the reopened session's last reply");
  // Each drawn row, its kind and its words, without the clock times, durations and the run line's
  // verb ("Cooked for 2s", picked at random) that a second run differs in.
  const rows = () => ev(`[...(__perf.col()?.children ?? [])].map((k) => k.className.split(" ")[0] + " | " + (/^msg-(run|actions)/.test(k.className) ? "" : k.textContent).replace(/\\d{1,2}:\\d{2}\\s?[AP]M/g, "").replace(/(<\\s?)?\\d+(\\.\\d+)?\\s?(ms|s|m)\\b/g, "").replace(/\\s+/g, " ").trim().slice(0, 120))`);
  const end = await rows();
  const lastTurn = end.slice(end.findLastIndex((r) => r.includes("PERF_AWAY")));
  // Back through the log a page at a time, until nothing more is drawn.
  let drawn = end, still = 0, pages = 0;
  while (still < 3 && pages < 40) {
    await ev(`(() => { __perf.pane()?.querySelector(".transcript-earlier")?.click(); return true; })()`);
    await sleep(700);
    const next = await rows();
    still = JSON.stringify(next) === JSON.stringify(drawn) ? still + 1 : 0;
    drawn = next; pages++;
  }
  fs.writeFileSync(path.join(OUT, "reopened-rows.json"), JSON.stringify({ end, paged: drawn }, null, 2));
  const reopened = {
    samePage: await samePage(),
    awayTurn: lastTurn,
    awayTurnWhole: lastTurn.some((r) => r.startsWith("msg-user-row") && r.includes(AWAY_PROMPT))
      && lastTurn.some((r) => r.includes(`Read ${RUN_TOOLS} files`)) && lastTurn.some((r) => r.includes("Away run finished.")),
    rowsAtEnd: end.length, rowsPaged: drawn.length, heapMB: await heapMB(),
  };
  report("reopened", reopened);
  const pass = reopened.samePage && reopened.awayTurnWhole;
  console.log(`${pass ? "PASS" : "FAIL"} a session reopened after it was left shows the turn that ran while nothing showed it, whole ${JSON.stringify(reopened)}`);
  if (!pass) process.exitCode = 1;
  api.close();
}

try {
  if (MEMORY) await memory(); else await latency();
} catch (err) {
  console.log(`FAIL the measurement ran to the end ${String(err?.stack ?? err)}`);
  process.exitCode = 1;
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
  console.log(`INFO results in ${path.join(OUT, "results.json")}`);
}
