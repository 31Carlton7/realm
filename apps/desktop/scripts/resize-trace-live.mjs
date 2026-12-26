/**
 * Temporary, for a before and after recording: the window resized by its bottom right corner, on the
 * runner's own screen, while the screen is recorded.
 *
 *   node apps/desktop/scripts/resize-recording-live.mjs   (GitHub Mac runner only: it takes the screen)
 *
 * The scene: a long chat with the Computer panel open beside it, background "wave". A magenta window
 * fills the screen behind Realm's, and a 3 px green line marks the page's right and bottom edges, so a
 * frame shows where the window ends (magenta starts) and where the page ends (green).
 *
 * The drag is posted mouse events (a small Swift tool) on the corner, so macOS runs its live resize
 * loop. If a short probe drag does not move the window, the same path is stepped with setBounds
 * from main at 60 steps a second instead, and results.json says which ran.
 *
 * Path: from W0 x H0, grow to W1 x H1 in 1 s, hold, shrink back in 1 s, hold, twice; 60 steps a leg.
 * Traced (resize-trace-live): each launch has one drag under a CDP trace (Tracing.start from the page, all processes), reduced on the runner
 * by resize-trace-reduce.mjs; LIVE_ORDER entries are <build>:<rec|off>, off = no screen recording.
 * Paired: both builds on this one runner. The job builds each into apps/desktop/out-<build> and
 * apps/server/dist-<build>; launches alternate (LIVE_ORDER, default before,after,after,before,before,
 * after,after,before), each on a fresh scratch home with LIVE_PER_LAUNCH recordings (default 2), the app quit
 * fully in between. Each recording is rec-<launch>-<build>-<n>.mov in LIVE_OUT.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { reduceTrace } from "./resize-trace-reduce.mjs";

if (process.env.GITHUB_ACTIONS !== "true" || process.platform !== "darwin") {
  console.log("This check takes the screen: it runs on a GitHub Mac runner only.");
  process.exit(1);
}

const OUT = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-resize-recording");
fs.mkdirSync(OUT, { recursive: true });
const ORDER = (process.env.LIVE_ORDER ?? "before:rec,after:rec,after:off,before:off,before:off,after:off,after:rec,before:rec").split(",");
const CATS = ["toplevel", "cc", "viz", "gpu", "blink", "blink.user_timing", "devtools.timeline", "latencyInfo", "disabled-by-default-devtools.timeline",
  "disabled-by-default-devtools.timeline.frame", "benchmark", "input", "ui", "views", "electron", "disabled-by-default-v8.cpu_profiler"];
const kept = new Set();
const js = JSON.stringify;
const results = { order: ORDER, categories: CATS, launches: [] };
const write = () => fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
const sh = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim(); } catch (e) { return `ERR ${e.message.split("\n")[0]}`; } };

results.machine = {
  sw: sh("sw_vers", ["-productVersion"]), model: sh("sysctl", ["-n", "hw.model"]), cpus: os.cpus().length,
  ffmpeg: sh("/bin/sh", ["-c", "command -v ffmpeg || echo none"]),
  displays: sh("system_profiler", ["SPDisplaysDataType"]).split("\n").filter((l) => /Resolution|Retina|Refresh|Display Type|UI Looks/.test(l)).map((l) => l.trim()),
};
console.log("machine", js(results.machine));

/* ── the drag tool ── */
const work = fs.mkdtempSync(path.join(os.tmpdir(), "rzrec-"));
const swift = path.join(work, "drag.swift"), dragBin = path.join(work, "drag");
fs.writeFileSync(swift, String.raw`import ApplicationServices
import Foundation
let args = CommandLine.arguments
if args.count > 1 && args[1] == "modes" {
  let opts = [kCGDisplayShowDuplicateLowResolutionModes: true] as CFDictionary
  let d = CGMainDisplayID()
  let modes = (CGDisplayCopyAllDisplayModes(d, opts) as? [CGDisplayMode]) ?? []
  for m in modes { print("mode \(m.width)x\(m.height) px \(m.pixelWidth)x\(m.pixelHeight) hz \(m.refreshRate)") }
  if args.count > 2 && args[2] == "set" {
    let best = modes.filter { $0.pixelWidth == $0.width && $0.width <= 2048 }.max { $0.width * $0.height < $1.width * $1.height }
    if let b = best, b.width > CGDisplayPixelsWide(d) {
      var cfg: CGDisplayConfigRef?
      CGBeginDisplayConfiguration(&cfg)
      CGConfigureDisplayWithDisplayMode(cfg, d, b, nil)
      print("set \(b.width)x\(b.height) -> \(CGCompleteDisplayConfiguration(cfg, .forSession).rawValue)")
    }
  }
  exit(0)
}
if args.count > 1 && args[1] == "check" {
  print("trusted=\(AXIsProcessTrusted()) postAccess=\(CGPreflightPostEventAccess()) screenAccess=\(CGPreflightScreenCaptureAccess())")
  exit(0)
}
let text = try! String(contentsOfFile: args[1], encoding: .utf8)
var plan: [(Double, Double, Double, String)] = []
for line in text.split(separator: "\n") {
  let p = line.split(separator: " ")
  plan.append((Double(p[0])!, Double(p[1])!, Double(p[2])!, String(p[3])))
}
let src = CGEventSource(stateID: .hidSystemState)
let t0 = DispatchTime.now().uptimeNanoseconds
print("start \(Date().timeIntervalSince1970 * 1000)")
for (ms, x, y, kind) in plan {
  let target = Double(t0) + ms * 1e6
  while true {
    let left = (target - Double(DispatchTime.now().uptimeNanoseconds)) / 1e9
    if left <= 0 { break }
    if left > 0.002 { Thread.sleep(forTimeInterval: left - 0.001) }
  }
  let type: CGEventType = kind == "down" ? .leftMouseDown : kind == "up" ? .leftMouseUp : kind == "drag" ? .leftMouseDragged : .mouseMoved
  CGEvent(mouseEventSource: src, mouseType: type, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)!.post(tap: .cghidEventTap)
}
print("end \(Date().timeIntervalSince1970 * 1000)")
`);
results.swiftc = sh("swiftc", ["-O", "-o", dragBin, swift]) || "ok";
results.grants = sh(dragBin, ["check"]);
console.log("swiftc", results.swiftc, "grants", results.grants);
results.modes = sh(dragBin, ["modes", "set"]);
console.log(results.modes);
results.dock = sh("/bin/sh", ["-c", "defaults write com.apple.dock autohide -bool true && defaults write com.apple.dock autohide-delay -float 1000 && killall Dock && echo hidden"]);
execFileSync("sleep", ["3"]);
const drag = (lines) => { const f = path.join(work, "plan.txt"); fs.writeFileSync(f, lines.map((l) => l.join(" ")).join("\n")); return sh(dragBin, [f]); };

/* ── the chat ── */
const LOREM = "Shipping a new build today. The release notes cover the sync fixes, the faster search and a cleaner settings page; the migration runs on first launch and takes a few seconds on a big library. Thread below with the numbers and a short clip of the new onboarding.".split(" ");
const words = (n, seed) => Array.from({ length: n }, (_, i) => LOREM[(i * 7 + seed) % LOREM.length]).join(" ");
const CODE = Array.from({ length: 14 }, (_, i) => `  const step${i} = await load(items[${i}], { retries: ${i % 3}, timeoutMs: ${1000 + i * 250} });`).join("\n");
const TABLE = ["| Build | Cold start | Warm start | Memory |", "|---|---|---|---|", ...Array.from({ length: 6 }, (_, i) => `| 1.${i}.0 | ${900 - i * 40} ms | ${300 - i * 9} ms | ${410 + i * 12} MB |`)].join("\n");
const block = (i) => `## Part ${i + 1}: the loader\n\n${words(80, i)}. ${words(60, i + 3)}.\n\n\`\`\`ts\nexport async function run${i}(items: Item[]) {\n${CODE}\n}\n\`\`\`\n\n${TABLE}\n\n${words(50, i + 5)}.`;
const steps = (n, end) => [...Array.from({ length: n }, (_, i) => [
  { kind: "text", text: block(i) },
  { kind: "tool", name: "Bash", input: { command: `pnpm vitest run src/loader-${i}.test.ts` }, result: Array.from({ length: 12 }, (_, k) => ` ✓ loader ${i}.${k} (${k * 3} ms)`).join("\n") },
  { kind: "tool", name: "Read", input: { file_path: `/work/app/src/loader-${i}.ts` }, result: CODE },
]).flat(), { kind: "text", text: `Done. ${end}` }];
const scriptFile = path.join(work, "fake-script.json");
const CHAT = { trigger: "LONGCHAT", blocks: 120, end: "Marker longend." };
fs.writeFileSync(scriptFile, js([{ on: CHAT.trigger, emit: steps(CHAT.blocks, CHAT.end) }]));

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

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const WIN = `require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]`;

/* One launch on one build: a fresh scratch home, PER recordings, the app quit fully after. */
async function launchOnce(build, li, recFlag) {
  const L = { build, launch: li, recordings: [] };
  results.launches.push(L);
  const app = await launchLiveApp({
    name: "resize-rec", inspect: true, timeoutMs: 90_000,
    visible: "the window's own backing is only in a recording of the screen",
    env: { REALM_HTML_MENUS: "1", REALM_FAKE_SCRIPT: scriptFile, REALM_LIVE_SEEN_OK: "a CI runner, with nobody at it" },
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  });
  const { page, main } = app;
  let api = null;
  try {
    await main.eval(`(globalThis.__rw = ${WIN}, true)`);
    const display = await main.eval(`(() => { const d = require("electron").screen.getPrimaryDisplay(); return { bounds: d.bounds, workArea: d.workArea, scale: d.scaleFactor, hz: d.displayFrequency }; })()`);
    L.display = display;
    // The scene is sized in page px: 1000 x 640 (the Computer panel scrolls) up to 1600 x 1000. A small
    // screen gets the same scene at a page zoom that fits.
    const S0 = [1000, 640], S1 = [1600, 1000];
    const X0 = display.workArea.x + 12, Y0 = display.workArea.y + 8;
    const ZOOM = +Math.min(1, (display.workArea.width - 24) / S1[0], (display.workArea.height - 24) / S1[1]).toFixed(3);
    const W0 = Math.round(S0[0] * ZOOM), H0 = Math.round(S0[1] * ZOOM), W1 = Math.round(S1[0] * ZOOM), H1 = Math.round(S1[1] * ZOOM);
    L.path = { X0, Y0, W0, H0, W1, H1, zoom: ZOOM, legMs: 1000, stepsPerLeg: 60, holdMs: 1800 };
    console.log("display", js(display), "path", js(L.path));
    await main.eval(`(() => { const w = globalThis.__rw; w.setBounds({ x: ${X0}, y: ${Y0}, width: ${W0}, height: ${H0} }); w.show(); w.focus(); w.webContents.setZoomFactor(${ZOOM}); return true; })()`);

    await setupLiveSpace(page, "Realm");
    api = rpc(app.ports.server, await daemonToken(app.home));
    await api.ready;
    const space = (await api.call("spaces.list", {}))[0];
    await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title: "Warm up" });
    for (const s of await api.call("sessions.list", { spaceId: space.id })) if (s.agentKind !== "fake") await api.call("sessions.delete", { id: s.id });
    await until(() => page.eval(`!!${STORE} && !document.querySelector('.onboarding-ready-shell')`), 30_000, "the normal shell");
    await page.eval(`(async () => { await ${STORE}.getState().setBackground("wave"); return true; })()`);
    await page.eval(`(async () => { await ${STORE}.getState().setBackgroundMotion?.(true); return true; })()`).catch(() => {});
    const mate = await api.call("teammates.create", { spaceId: space.id, agentKind: "fake", name: "Loader", handle: "loader", brief: "" });
    const { sessionId } = await api.call("teammates.home", { id: mate.id });
    await until(() => page.eval(`Object.values(${STORE}.getState().teammates).flat().length >= 1`), 20_000, "the teammate in the store");
    await page.eval(`(async () => { await ${STORE}.getState().openTeammate(${js(mate.id)}); return true; })()`);
    await sleep(1000);
    await api.call("sessions.send", { id: sessionId, text: CHAT.trigger });
    const shownT = `[...document.querySelectorAll('.transcript')].find((e) => e.getBoundingClientRect().width > 0)`;
    await until(async () => (await api.call("sessions.list", { spaceId: space.id })).find((s) => s.id === sessionId)?.status === "idle"
      && (await page.eval(`(() => { const t = ${shownT}; return !!t && [...(t.querySelector('.transcript-col')?.children ?? [])].slice(-4).some((r) => (r.textContent ?? '').includes(${js(CHAT.end)})); })()`)), 300_000, "the long chat drawn");
    const sidePanel = () => page.eval(`!![...document.querySelectorAll('#side-panel')].find((e) => e.getBoundingClientRect().width > 0)`);
    if (!(await sidePanel())) { await page.eval(`(async () => { await ${STORE}.getState().toggleSidePanes(); return true; })()`); await sleep(1200); }
    await page.eval(`(() => { const t = ${shownT}; t.scrollTop = t.scrollHeight; return true; })()`);
    L.scene = {
      background: await page.eval(`${STORE}.getState().background`),
      motion: await page.eval(`${STORE}.getState().backgroundMotion ?? null`),
      sidePanel: await sidePanel(),
      computer: await page.eval(`!![...document.querySelectorAll('.tm-computer, section.tm-section[aria-label="Now"]')].find((e) => e.getBoundingClientRect().width > 0)`),
      wall: await page.eval(`!![...document.querySelectorAll('canvas[data-wall]')].find((e) => e.getBoundingClientRect().width > 0)`),
      zoom: await main.eval(`globalThis.__rw.webContents.getZoomFactor()`),
      inner: await page.eval(`({ w: innerWidth, h: innerHeight })`),
      theme: await page.eval(`document.documentElement.dataset.theme ?? document.documentElement.className`),
    };
    console.log("scene", js(L.scene));
    write();

    // The page's right and bottom edges, in green.
    await page.eval(`(() => { for (const [id, css] of [["__edge-r", "right:0;top:0;bottom:0;width:3px"], ["__edge-b", "left:0;right:0;bottom:0;height:3px"]]) {
      const d = document.createElement("div"); d.id = id; d.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;background:#00ff00;" + css; document.body.append(d); } return true; })()`);
    // Magenta behind the window, the whole screen.
    await main.eval(`(() => { const { BrowserWindow, screen } = require("electron"); const d = screen.getPrimaryDisplay().bounds;
      const b = new BrowserWindow({ ...d, frame: false, focusable: false, hasShadow: false, show: false, skipTaskbar: true, enableLargerThanScreen: true, backgroundColor: "#ff00ff" });
      b.loadURL("data:text/html,<body style='margin:0;background:%23ff00ff'></body>"); b.showInactive(); globalThis.__bd = b;
      setTimeout(() => { globalThis.__rw.moveTop(); globalThis.__rw.focus(); }, 300); return true; })()`);
    await sleep(1500);
    await app.screenshot(path.join(OUT, `scene-${li}-${build}.png`)).catch(() => {});

    const bounds = () => main.eval(`globalThis.__rw.getBounds()`);
    const reset = async () => { await main.eval(`(globalThis.__rw.setBounds({ x: ${X0}, y: ${Y0}, width: ${W0}, height: ${H0} }), globalThis.__rw.moveTop(), true)`); await sleep(2500); };

    // Corner positions over time: [ms, W, H, phase]
    const LEG = 60, STEP = 1000 / 60, HOLD = 1800, LEAD = 800;
    const timeline = [];
    let t = LEAD;
    timeline.push([t, W0, H0, "start"]);
    for (let rep = 0; rep < 2; rep++) {
      for (let i = 1; i <= LEG; i++) timeline.push([t + i * STEP, W0 + (W1 - W0) * i / LEG, H0 + (H1 - H0) * i / LEG, "grow"]);
      t += LEG * STEP + HOLD;
      for (let i = 1; i <= LEG; i++) timeline.push([t + i * STEP, W1 - (W1 - W0) * i / LEG, H1 - (H1 - H0) * i / LEG, "shrink"]);
      t += LEG * STEP + HOLD;
    }
    const END = t;

    // Probe: can a posted drag move the corner? Try just outside the corner, then just inside.
    let grab = null;
    for (const off of [2, -2, 0]) {
      await reset();
      const cx = X0 + W0 + off, cy = Y0 + H0 + off;
      drag([[0, cx, cy, "move"], [300, cx, cy, "down"], ...Array.from({ length: 10 }, (_, i) => [400 + i * 20, cx + (i + 1) * 4, cy + (i + 1) * 3, "drag"]), [700, cx + 40, cy + 30, "drag"], [800, cx + 40, cy + 30, "up"]]);
      await sleep(500);
      const b = await bounds();
      console.log(`probe offset ${off}: ${js(b)}`);
      L[`probe${off}`] = b;
      if (b.width > W0 + 20) { grab = off; break; }
    }
    L.mode = grab === null ? "stepped setBounds at 60 a second (posted mouse drag did not resize)" : `real drag, posted mouse events, grab offset ${grab}`;
    console.log("mode", L.mode);
    write();

    {
      const n = 0;
      await reset();
      // main: every size the window takes, on main's clock
      await main.eval(`(() => { const w = globalThis.__rw; globalThis.__rzlog = [];
        if (!globalThis.__rzOn) { globalThis.__rzOn = true;
          w.on("will-resize", (e, b) => globalThis.__rzlog.push(["will", process.hrtime.bigint().toString(), b.width, b.height]));
          w.on("resize", () => { const [W, H] = w.getContentSize(); globalThis.__rzlog.push(["resize", process.hrtime.bigint().toString(), W, H]); }); }
        return true; })()`);
      // page: every frame and its size, on the page's clock
      await page.eval(`(() => { const st = window.__tk = { on: true, t: [] }; const f = (t) => { if (st.on) st.t.push([t, innerWidth, innerHeight]); if (st.on) requestAnimationFrame(f); }; requestAnimationFrame(f); return true; })()`);
      // CDP tracing from the page: JSON events for the browser, GPU and page processes (contentTracing writes Perfetto protobuf here)
      const traceEvents = []; let traceDone = null;
      if (!page.__rzHooked) { page.__rzHooked = true; page.on("Tracing.dataCollected", (p) => page.__rzSink?.push(...p.value)); page.on("Tracing.tracingComplete", () => page.__rzDone?.()); }
      page.__rzSink = traceEvents;
      const completed = new Promise((res) => { page.__rzDone = res; });
      await page.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { recordMode: "recordAsMuchAsPossible", includedCategories: CATS, excludedCategories: ["*"] } });
      await sleep(400);
      const markPerfNow = await page.eval(`(performance.mark("rzsync"), performance.getEntriesByName("rzsync").at(-1).startTime)`);
      const mainHrAtMark = await main.eval(`process.hrtime.bigint().toString()`);
      const file = path.join(OUT, `rec-${li}-${build}-${n}.mov`);
      let recDone = Promise.resolve();
      if (recFlag) {
        const rec = spawn("screencapture", ["-v", "-V", String(Math.ceil(END / 1000) + 3), "-x", "-C", file], { stdio: "ignore" });
        recDone = new Promise((res) => rec.on("exit", res));
      }
      await sleep(1500);
      const R = { build, launch: li, n, recorded: recFlag, file: recFlag ? path.basename(file) : null };
      if (grab !== null) {
        const cx = (W, H) => [Math.round(X0 + W + grab), Math.round(Y0 + H + grab)];
        const lines = [[0, ...cx(W0, H0), "move"], [LEAD - 200, ...cx(W0, H0), "down"]];
        for (const [ms, W, H, ph] of timeline) if (ph !== "start") lines.push([Math.round(ms), ...cx(W, H), "drag"]);
        lines.push([Math.round(END), ...cx(W0, H0), "up"]);
        const out = drag(lines);
        R.dragStart = Number(/start ([\d.]+)/.exec(out)?.[1]); R.dragEnd = Number(/end ([\d.]+)/.exec(out)?.[1]);
      } else {
        R.error = "posted drag did not resize; no stepped fallback in the trace run";
      }
      await sleep(1500);
      await page.send("Tracing.end");
      await Promise.race([completed, sleep(60_000)]);
      await recDone;
      const mainLog = await main.eval(`globalThis.__rzlog`);
      const ticks = await page.eval(`(window.__tk.on = false, window.__tk.t)`);
      R.traceEvents = traceEvents.length;
      R.mainSizes = mainLog.filter((x) => x[0] === "resize").length; R.pageTicks = ticks.length;
      console.log(`launch ${li} ${build} rec=${recFlag}: trace ${R.traceEvents} events, ${R.mainSizes} window sizes, ${R.pageTicks} page frames`);
      try {
        const keepTo = !recFlag && !kept.has(build) ? path.join(OUT, `trace-${build}-${li}.json.gz`) : null;
        const t = Date.now();
        R.summary = reduceTrace(traceEvents, { mainLog, ticks, markPerfNow, mainHrAtMark, keepTo });
        if (keepTo) { kept.add(build); R.kept = path.basename(keepTo); }
        console.log(`reduced in ${Date.now() - t} ms: ${js({ sameClock: R.summary.sameClock, legs: R.summary.legs?.map((l) => [l.pageNewSizes, l.stripPx?.mean]) , error: R.summary.error })}`);
      } catch (e) { R.reduceError = String(e?.stack ?? e); console.log("reduce failed", R.reduceError); }
      traceEvents.length = 0;
      fs.writeFileSync(path.join(OUT, `summary-${li}-${build}.json`), JSON.stringify({ ...R, mainLog, ticks }, null, 1));
      L.recordings.push(R);
      write();
    }
  } catch (err) {
    L.error = String(err?.stack ?? err);
    console.log("FAILED", L.error);
    await page.send("Page.captureScreenshot", { format: "png" }).then(({ data }) => fs.writeFileSync(path.join(OUT, `failure-${li}-${build}.png`), Buffer.from(data, "base64"))).catch(() => {});
    execFileSync("screencapture", ["-x", path.join(OUT, `failure-screen-${li}-${build}.png`)]);
    process.exitCode = 1;
  } finally {
    write();
    api?.close();
    await app.stop();
  }
}

const OUT_DIR = path.join(desktopRoot, "out"), DIST = path.join(desktopRoot, "../server/dist");
for (const [li, entry] of ORDER.entries()) {
  const [build, recMode] = entry.split(":");
  const from = `${OUT_DIR}-${build}`, dist = `${DIST}-${build}`;
  if (!fs.existsSync(from) || !fs.existsSync(dist)) throw new Error(`build ${build} missing`);
  if (fs.existsSync(OUT_DIR) || fs.existsSync(DIST)) throw new Error("out or dist in the way");
  fs.renameSync(from, OUT_DIR); fs.renameSync(dist, DIST);
  console.log(`launch ${li}: ${build} ${recMode}`);
  try { await launchOnce(build, li, recMode === "rec"); } finally { fs.renameSync(OUT_DIR, from); fs.renameSync(DIST, dist); write(); }
  await sleep(3000);
}
fs.rmSync(work, { recursive: true, force: true });
write();
