/**
 * Live check (temporary, tmp/speed-fold-fix): what folding the sidebar, opening it, dragging its edge
 * and resizing the window cost per frame, in a long chat and a short one, across several builds of the
 * renderer on one machine. Then, untraced, where a scrolled-up reader's row ends after a fold and after
 * an open, with the side panel closed and at its default width, and whether a reader at the end stays there.
 *
 *   LIVE_BUILDS=main,fix LIVE_RUNS=3 node apps/desktop/scripts/fold-fix-live.mjs
 *
 * Each name in LIVE_BUILDS is a folder apps/desktop/out-<name>, swapped in as apps/desktop/out for its
 * launches. Launches go A B C D then D C B A, LIVE_RUNS rounds. In each launch, for each chat: REPS
 * folds, opens and edge drags, all inside one trace. A rAF loop stamps every frame into the trace, so
 * the renderer main thread's style recalcs, layouts and script are summed per frame.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-sidebar-fold-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });
const BUILDS = (process.env.LIVE_BUILDS ?? "main").split(",").map((s) => s.trim()).filter(Boolean);
const RUNS = Number(process.env.LIVE_RUNS ?? 2);
const REPS = Number(process.env.LIVE_REPS ?? 3);
const BLOCKS = Number(process.env.LIVE_BLOCKS ?? 120);
const js = JSON.stringify;
const results = { builds: BUILDS, runs: [], places: [] };
const write = () => { for (const dir of outs) fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(results, null, 2)); };

const LOREM = "Shipping a new build today. The release notes cover the sync fixes, the faster search and a cleaner settings page; the migration runs on first launch and takes a few seconds on a big library.".split(" ");
const words = (n, seed) => Array.from({ length: n }, (_, i) => LOREM[(i * 7 + seed) % LOREM.length]).join(" ");
const CODE = Array.from({ length: 14 }, (_, i) => `  const step${i} = await load(items[${i}], { retries: ${i % 3}, timeoutMs: ${1000 + i * 250} });`).join("\n");
const TABLE = ["| Build | Cold start | Warm start | Memory |", "|---|---|---|---|", ...Array.from({ length: 6 }, (_, i) => `| 1.${i}.0 | ${900 - i * 40} ms | ${300 - i * 9} ms | ${410 + i * 12} MB |`)].join("\n");
const block = (i) => `## Part ${i + 1}: the loader\n\n${words(80, i)}. ${words(60, i + 3)}.\n\n\`\`\`ts\nexport async function run${i}(items: Item[]) {\n${CODE}\n}\n\`\`\`\n\n${TABLE}\n\n${words(50, i + 5)}.`;
const chat = (n) => [...Array.from({ length: n }, (_, i) => [
  { kind: "text", text: block(i) },
  { kind: "tool", name: "Bash", input: { command: `pnpm vitest run src/loader-${i}.test.ts` }, result: Array.from({ length: 12 }, (_, k) => ` ✓ loader ${i}.${k} (${k * 3} ms)`).join("\n") },
  { kind: "tool", name: "Read", input: { file_path: `/work/app/src/loader-${i}.ts` }, result: CODE },
]).flat(), { kind: "text", text: `All done. ${words(40, 2)} See [the release notes](https://example.com/notes) for the full list.` }];
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-sidebar-fold-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, js([{ on: "LONGCHAT", emit: chat(BLOCKS) }, { on: "SHORTCHAT", emit: chat(3) }]));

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

const median = (xs) => { const s = xs.filter((x) => x != null).sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const deepNum = (o, key) => { if (!o || typeof o !== "object") return null; if (typeof o[key] === "number") return o[key];
  for (const v of Object.values(o)) { const n = deepNum(v, key); if (n != null) return n; } return null; };
const r1 = (x) => Math.round(x * 10) / 10;

const OUT = path.join(desktopRoot, "out");
async function withBuild(build, fn) {
  const from = path.join(desktopRoot, `out-${build}`);
  if (!fs.existsSync(from)) throw new Error(`no ${from}`);
  if (fs.existsSync(OUT)) throw new Error(`${OUT} is in the way`);
  const dist = path.join(desktopRoot, "../server/dist");
  if (!fs.existsSync(`${dist}-${build}`) || fs.existsSync(dist)) throw new Error(`the server of ${build} is missing, or ${dist} is in the way`);
  fs.renameSync(from, OUT);
  fs.renameSync(`${dist}-${build}`, dist);
  try { return await fn(); } finally { fs.renameSync(OUT, from); fs.renameSync(dist, `${dist}-${build}`); }
}

const SCRIPT_NAMES = new Set(["FunctionCall", "EventDispatch", "FireAnimationFrame", "TimerFire", "EvaluateScript", "RunMicrotasks", "v8.callFunction", "FireIdleCallback", "ResizeObserver", "IntersectionObserverController::computeIntersections"]);

/** Per-frame sums of the renderer main thread's work, frames cut at each `f` stamp the page logs. */
function analyse(events, gestures) {
  const stamps = events.filter((e) => e.name === "TimeStamp" && e.args?.data?.message);
  const first = stamps.find((e) => e.args.data.message === "f");
  if (!first) return { error: "no frame stamps" };
  const { pid, tid } = first;
  const frames = stamps.filter((e) => e.pid === pid && e.tid === tid && e.args.data.message === "f").map((e) => e.ts).sort((a, b) => a - b);
  const marks = stamps.filter((e) => e.pid === pid && e.tid === tid && e.args.data.message.startsWith("g:"));
  const mainX = events.filter((e) => e.pid === pid && e.tid === tid && e.ph === "X").sort((a, b) => a.ts - b.ts);
  const tasks = mainX.filter((e) => e.name === "ThreadControllerImpl::RunTask" || e.name === "RunTask");
  const out = [];
  for (const g of gestures) {
    const start = marks.find((m) => m.args.data.message === `g:${g.id}:start`)?.ts;
    const end = marks.find((m) => m.args.data.message === `g:${g.id}:end`)?.ts;
    if (start == null || end == null) { out.push({ ...g, error: "marks missing" }); continue; }
    const fs_ = frames.filter((t) => t >= start && t <= end);
    const bounds = [start, ...fs_, end];
    const per = [];
    for (let i = 0; i + 1 < bounds.length; i++) {
      const a = bounds[i], b = bounds[i + 1];
      if (b - a < 1) continue;
      const inside = mainX.filter((e) => e.ts >= a && e.ts < b);
      const style = inside.filter((e) => e.name === "UpdateLayoutTree");
      const layout = inside.filter((e) => e.name === "Layout");
      let scriptUs = 0, until_ = -1;
      for (const e of inside) { if (!SCRIPT_NAMES.has(e.name) || e.ts < until_) continue; scriptUs += e.dur ?? 0; until_ = e.ts + (e.dur ?? 0); }
      const task = tasks.filter((e) => e.ts >= a && e.ts < b);
      per.push({ waitMs: r1((b - a) / 1000), elements: style.reduce((s, e) => s + (deepNum(e.args, "elementCount") ?? 0), 0),
        styleMs: r1(style.reduce((s, e) => s + (e.dur ?? 0), 0) / 1000), layoutMs: r1(layout.reduce((s, e) => s + (e.dur ?? 0), 0) / 1000),
        dirty: layout.reduce((s, e) => s + (deepNum(e.args, "dirtyObjects") ?? 0), 0),
        scriptMs: r1(scriptUs / 1000), longestTaskMs: r1(Math.max(0, ...task.map((e) => e.dur ?? 0)) / 1000) });
    }
    const worst = per.reduce((w, f) => (!w || f.waitMs > w.waitMs ? f : w), null);
    out.push({ ...g, frames: per.length, spanMs: r1((end - start) / 1000), fps: r1(per.length / ((end - start) / 1e6)),
      longestWaitMs: worst?.waitMs ?? null, worstFrame: worst,
      medElements: median(per.map((f) => f.elements)), maxElements: Math.max(0, ...per.map((f) => f.elements)),
      medStyleMs: median(per.map((f) => f.styleMs)), maxStyleMs: Math.max(0, ...per.map((f) => f.styleMs)),
      medLayoutMs: median(per.map((f) => f.layoutMs)), maxLayoutMs: Math.max(0, ...per.map((f) => f.layoutMs)),
      medScriptMs: median(per.map((f) => f.scriptMs)), maxScriptMs: Math.max(0, ...per.map((f) => f.scriptMs)),
      sumStyleMs: r1(per.reduce((s, f) => s + f.styleMs, 0)), sumLayoutMs: r1(per.reduce((s, f) => s + f.layoutMs, 0)), sumScriptMs: r1(per.reduce((s, f) => s + f.scriptMs, 0)),
      perFrame: per });
  }
  return out;
}

async function launch(build, run) {
  const app = await launchLiveApp({
    name: "sidebar-fold", inspect: true, timeoutMs: 60_000, env: { REALM_HTML_MENUS: "1", REALM_LIVE_SCRATCH: "1", REALM_FAKE_SCRIPT: scriptFile },
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  });
  const { page, main } = app;
  let api = null;
  const row = { build, run, chats: {} };
  try {
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    // A runner may report Reduce Motion, which takes every transition off (motion.css), the fold's too.
    row.reducedMotionBefore = await page.eval(`matchMedia('(prefers-reduced-motion: reduce)').matches`);
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await main.eval(`require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0].setSize(1600, 1000)`);
    await setupLiveSpace(page, "Realm");
    api = rpc(app.ports.server, await daemonToken(app.home));
    await api.ready;
    const space = (await api.call("spaces.list", {}))[0];
    const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
      for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
    const long = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title: "Loader work" });
    const short = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title: "Quick fix" });
    for (const s of await api.call("sessions.list", { spaceId: space.id })) if (s.agentKind !== "fake") await api.call("sessions.delete", { id: s.id });
    await until(() => page.eval(`!!${STORE} && !document.querySelector('.onboarding-ready-shell')`), 30_000, "the normal shell");
    const idle = async (id) => (await api.call("sessions.list", { spaceId: space.id })).find((s) => s.id === id)?.status === "idle";
    await api.call("sessions.send", { id: short.session.id, text: "SHORTCHAT" });
    await until(() => idle(short.session.id), 60_000, "the short chat done");
    await page.eval(`(async () => { await ${STORE}.getState().openItem(${js(long.itemId)}); return true; })()`);
    await api.call("sessions.send", { id: long.session.id, text: "LONGCHAT" });
    await until(async () => (await idle(long.session.id)) && (await page.eval(`document.querySelectorAll('.transcript pre').length`)) >= BLOCKS, 240_000, "the long chat drawn");
    await until(() => page.eval(`!!document.querySelector('.sb-resize')`), 10_000, "the sidebar's edge");
    // Realm applies its own motion setting over any emulated one, so motion goes on through the setting.
    await page.eval(`${STORE}.getState().setReduceMotion('off').then(() => true)`);
    // Read after a first toggle: from boot the column's change is a cut (App.tsx useSidebarCut), with no transition.
    await page.eval(`(${STORE}.getState().toggleSidebar(), true)`); await sleep(1500);
    await page.eval(`(${STORE}.getState().toggleSidebar(), true)`); await sleep(1500);
    row.durMove = await page.eval(`getComputedStyle(document.getElementById('app-sidebar')).transitionDuration`);
    if (!(parseFloat(row.durMove) > 0)) throw new Error(`the fold has no transition: ${row.durMove}`);
    const foldMs = Math.max(320, parseFloat(row.durMove) * 1000);

    await page.eval(`(() => { const tick = () => { console.timeStamp('f'); requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true; })()`);
    const mouse = (type, x, y, buttons) => page.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons: buttons ?? 0, clickCount: type === "mouseMoved" ? 0 : 1, pointerType: "mouse" });
    const edge = () => page.eval(`(() => { const r = document.querySelector('.sb-resize').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    const mark = (s) => page.eval(`(console.timeStamp(${js(s)}), true)`);
    const collapsed = () => page.eval(`${STORE}.getState().sidebarCollapsed`);
    let events = [], traced = () => {};
    page.on("Tracing.dataCollected", (p) => { events.push(...p.value); });
    page.on("Tracing.tracingComplete", () => traced());

    for (const [name, made] of [["long", long], ["short", short]]) {
      await page.eval(`(async () => { await ${STORE}.getState().openItem(${js(made.itemId)}); return true; })()`);
      await sleep(1500);
      await page.eval(`(() => { const t = [...document.querySelectorAll('.transcript')].sort((a, b) => b.clientHeight - a.clientHeight)[0]; t.scrollTop = t.scrollHeight; return true; })()`);
      await sleep(800);
      if (await collapsed()) { await page.eval(`(${STORE}.getState().toggleSidebar(), true)`); await sleep(foldMs + 800); }
      const info = row.chats[name] = { elements: await page.eval(`document.getElementsByTagName('*').length`) };
      const gestures = [];
      events = [];
      const done = new Promise((res) => { traced = res; });
      await page.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { recordMode: "recordAsMuchAsPossible",
        includedCategories: ["toplevel", "devtools.timeline", "disabled-by-default-devtools.timeline", "blink", "benchmark"] } });
      await sleep(500);
      for (let k = 0; k < REPS; k++) {
        for (const kind of ["fold", "unfold"]) {
          const id = `${kind}${k}`; gestures.push({ id, kind });
          await mark(`g:${id}:start`);
          await page.eval(`(${STORE}.getState().toggleSidebar(), true)`);
          // Halfway through the first one only: the read forces a layout, so it proves the fold moves
          // without weighing on the other repetitions.
          if (k === 0) {
            await sleep(foldMs / 2);
            gestures.at(-1).midWidth = await page.eval(`Math.round(document.getElementById('app-sidebar').getBoundingClientRect().width)`);
            await sleep(foldMs / 2 + 400);
          } else await sleep(foldMs + 400);
          await mark(`g:${id}:end`);
          await sleep(600);
        }
        // Edge drag: pressed, left to settle (the press's own restyle is not what this measures), then
        // 24 moves one frame apart, out and back.
        const id = `drag${k}`; gestures.push({ id, kind: "drag" });
        const c = await edge();
        await mouse("mouseMoved", c.x, c.y); await sleep(300);
        // The same drag from before its press: where a build starts its skipping at the press, that cost is here.
        gestures.push({ id: `press${k}`, kind: "press" });
        await mark(`g:press${k}:start`);
        await mouse("mousePressed", c.x, c.y, 1);
        await sleep(700);
        await mark(`g:${id}:start`);
        const dir = k % 2 ? -1 : 1;
        for (let i = 1; i <= 24; i++) { const dx = (i <= 12 ? i : 24 - i) * 6 * dir; await mouse("mouseMoved", c.x + dx, c.y, 1); await sleep(16); }
        await sleep(300);
        await mark(`g:${id}:end`);
        await mark(`g:press${k}:end`);
        await mouse("mouseReleased", c.x, c.y, 0);
        await sleep(900);
        // Window resize: 24 sizes one frame apart, narrower and back.
        const wid = `win${k}`; gestures.push({ id: wid, kind: "window" });
        await mark(`g:${wid}:start`);
        await main.eval(`((w) => (async () => { const [W, H] = w.getSize();
          for (let i = 1; i <= 24; i++) { w.setSize(W - (i <= 12 ? i : 24 - i) * 10, H); await new Promise((r) => setTimeout(r, 16)); }
          return true; })())(require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0])`);
        await sleep(300);
        await mark(`g:${wid}:end`);
        await sleep(900);
      }
      await page.send("Tracing.end");
      await done;
      if (run === 1 && name === "long") fs.writeFileSync(path.join(outs[0], `${build}-${name}.trace.json.gz`), zlib.gzipSync(JSON.stringify({ traceEvents: events })));
      info.gestures = analyse(events, gestures);
      info.widthAfter = await page.eval(`Math.round(document.getElementById('app-sidebar').getBoundingClientRect().width)`);
      for (const g of info.gestures) console.log(`${build} r${run} ${name} ${g.id}${g.midWidth != null ? ` (mid width ${g.midWidth})` : ""}: ${g.error ?? `fps ${g.fps}, longest wait ${g.longestWaitMs}, elements med/max ${g.medElements}/${g.maxElements}, style med/max ${g.medStyleMs}/${g.maxStyleMs}, layout ${g.medLayoutMs}/${g.maxLayoutMs}, script ${g.medScriptMs}/${g.maxScriptMs}, worst ${js({ ...g.worstFrame })}`}`);
    }

    // The reader's place, untraced, in the long chat.
    await page.eval(`(async () => { await ${STORE}.getState().openItem(${js(long.itemId)}); return true; })()`);
    await sleep(1500);
    if (await collapsed()) { await page.eval(`(${STORE}.getState().toggleSidebar(), true)`); await sleep(foldMs + 800); }
    const T = `[...document.querySelectorAll('.transcript')].sort((a, b) => b.clientHeight - a.clientHeight)[0]`;
    await page.eval(`(() => { const st = window.__ff = {};
      /* The reading row: the transcript row under a point 40 px into the view. */
      st.mark = () => { const t = ${T}; const r = t.getBoundingClientRect();
        let el = document.elementFromPoint(r.left + r.width / 2, r.top + 40);
        while (el && el.parentElement && !el.parentElement.classList.contains('transcript-col')) el = el.parentElement;
        st.el = el && el.parentElement ? el : null; st.t = t;
        return { index: st.el ? [...st.el.parentElement.children].indexOf(st.el) : null, at: st.el ? Math.round(st.el.getBoundingClientRect().top - r.top) : null,
          scrollTop: Math.round(t.scrollTop), bottom: Math.round(t.scrollHeight - t.scrollTop - t.clientHeight), chatW: t.clientWidth,
          panelW: Math.round(document.getElementById('side-panel')?.getBoundingClientRect().width ?? 0) }; };
      st.read = () => { const t = st.t; const r = t.getBoundingClientRect();
        return { at: st.el?.isConnected ? Math.round(st.el.getBoundingClientRect().top - r.top) : null, bottom: Math.round(t.scrollHeight - t.scrollTop - t.clientHeight),
          chatW: t.clientWidth, skipped: document.querySelectorAll('.transcript-col > [style*="content-visibility"]').length }; };
      st.maxSkipped = 0;
      st.watch = () => { const tick = () => { if (!st.watching) return; st.maxSkipped = Math.max(st.maxSkipped, document.querySelectorAll('.transcript-col > [style*="content-visibility"]').length); requestAnimationFrame(tick); };
        st.watching = true; st.maxSkipped = 0; requestAnimationFrame(tick); };
      return true; })()`);
    const settled = async () => {
      await sleep(foldMs + 400);
      await until(() => page.eval(`!document.querySelector('.transcript-col > [style*="content-visibility"]')`), 8000, "skipped rows cleared").catch(() => {});
      await sleep(300);
    };
    const tryPlace = async (panel, where) => {
      await page.eval(`(() => { const t = ${T}; t.scrollTop = ${where === "end" ? "t.scrollHeight" : `t.scrollHeight * ${where}`}; return true; })()`);
      await sleep(800);
      const start = await page.eval(`window.__ff.mark()`);
      const steps = [];
      for (const kind of ["fold", "open"]) {
        await page.eval(`(window.__ff.watch(), ${STORE}.getState().toggleSidebar(), true)`);
        await settled();
        const r = await page.eval(`(window.__ff.watching = false, { ...window.__ff.read(), maxSkipped: window.__ff.maxSkipped })`);
        steps.push({ kind, ...r, movedPx: start.at != null && r.at != null ? r.at - start.at : null });
      }
      const row = { build, run, panel, where, start, steps };
      results.places.push(row);
      console.log(`${build} r${run} place ${panel} ${where}: row #${start.index} at ${start.at} bottom ${start.bottom} chat ${start.chatW} panel ${start.panelW} -> ${steps.map((s) => `${s.kind} moved ${s.movedPx} bottom ${s.bottom} chat ${s.chatW} skipped max ${s.maxSkipped}`).join("; ")}`);
    };
    for (const where of [0.35, 0.6, "end"]) await tryPlace("closed", where);
    await openSideTool(page, null, "New tab").catch(async (e) => {
      // The library presses Cmd+Shift+B; on Linux the same shortcut is Ctrl+Shift+B.
      if (process.platform !== "linux") throw e;
      for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, modifiers: 2 | 8, key: "B", code: "KeyB", windowsVirtualKeyCode: 66, nativeVirtualKeyCode: 66 });
      await until(() => page.eval(`!!document.querySelector('.new-tab, .browser-pane')`), 10_000, "a new tab (Ctrl+Shift+B)");
    });
    await until(() => page.eval(`(document.getElementById('side-panel')?.getBoundingClientRect().width ?? 0) > 100`), 10_000, "the side panel open");
    await sleep(1500);
    for (const where of [0.35, 0.6, "end"]) await tryPlace("default", where);
  } finally {
    api?.close();
    await app.stop();
  }
  console.log(`${build} r${run}: reduced motion before ${row.reducedMotionBefore}, fold transition ${row.durMove}`);
  return row;
}

try {
  const order = [];
  for (let run = 1; run <= RUNS; run++) for (const b of run % 2 ? BUILDS : [...BUILDS].reverse()) order.push([b, run]);
  for (const [build, run] of order) {
    try { results.runs.push(await withBuild(build, () => launch(build, run))); }
    catch (err) { console.log(`${build} r${run} failed: ${err.stack ?? err}`); results.runs.push({ build, run, error: String(err) }); }
    write();
  }
  const summary = results.summary = {};
  for (const build of BUILDS) for (const chatName of ["long", "short"]) for (const kind of ["fold", "unfold", "drag", "press", "window"]) {
    const gs = results.runs.filter((r) => r.build === build && r.chats?.[chatName]).flatMap((r) => r.chats[chatName].gestures.filter((g) => g.kind === kind && !g.error));
    summary[`${build} ${chatName} ${kind}`] = { n: gs.length, fps: gs.map((g) => g.fps), longestWaitMs: gs.map((g) => g.longestWaitMs),
      medElements: median(gs.map((g) => g.medElements)), maxElements: gs.map((g) => g.maxElements),
      medStyleMs: median(gs.map((g) => g.medStyleMs)), medLayoutMs: median(gs.map((g) => g.medLayoutMs)), medScriptMs: median(gs.map((g) => g.medScriptMs)),
      sumStyleMs: gs.map((g) => g.sumStyleMs), sumLayoutMs: gs.map((g) => g.sumLayoutMs), sumScriptMs: gs.map((g) => g.sumScriptMs) };
  }
  console.log("summary:", js(summary, null, 1));
  const places = results.placeSummary = {};
  for (const build of BUILDS) for (const panel of ["closed", "default"]) for (const kind of ["fold", "open"]) {
    const ps = results.places.filter((p) => p.build === build && p.panel === panel);
    const up = ps.filter((p) => p.where !== "end").map((p) => p.steps.find((s) => s.kind === kind)?.movedPx);
    const end = ps.filter((p) => p.where === "end").map((p) => p.steps.find((s) => s.kind === kind)?.bottom);
    places[`${build} ${panel} ${kind}`] = { upMovedPx: up, endBottomPx: end, skippedMax: ps.map((p) => p.steps.find((s) => s.kind === kind)?.maxSkipped) };
  }
  console.log("places:", js(places, null, 1));
} finally {
  write();
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
