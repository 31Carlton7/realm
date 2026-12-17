/**
 * Live check for zooming a big picture (run with: pnpm build && node apps/desktop/scripts/image-zoom-live.mjs)
 *
 * Boots the BUILT app on a scratch REALM_HOME with the scripted agent, attaches an 8000×6000 PNG to a
 * session and opens it in the viewer, then pinches (ctrl-wheel, as a trackpad sends it) all the way in
 * and back out, middle-drags it about at 8×, and pinches again — the way #1132 froze. Long tasks,
 * the longest gap between frames and a CPU profile of the run are reported, with a shot at 8×.
 * LIVE_TAG names the shots and the profile (before/after). Ports: LIVE_SERVER_PORT (8863),
 * LIVE_CDP_PORT (9263), LIVE_MAIN_INSPECT_PORT (9264). Shots go to LIVE_OUT_DIR.
 */
import { spawnSync } from "node:child_process";
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { spawnLiveElectron, reapPort } from "./lib/live-app.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9263);
const SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8863);
const OUT_DIR = process.env.LIVE_OUT_DIR ?? os.tmpdir();
fs.mkdirSync(OUT_DIR, { recursive: true });
const scratchRoot = process.env.LIVE_SCRATCH_DIR ?? os.tmpdir();
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.mkdtempSync(path.join(scratchRoot, "realm-image-zoom-live-"));
const home = path.join(scratch, "home");
const TITLE = "Tidy the wallpaper";
const WIDE = { width: 1560, height: 940 };
const TAG = process.env.LIVE_TAG ?? "after";
const OUT = (tag) => path.join(OUT_DIR, `${TAG}-${tag}.png`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let electron = null;
let api = null;

const note = (name, detail) => console.log(`INFO ${name} ${JSON.stringify(detail)}`);
const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

async function portFree(port) {
  return new Promise((resolve) => {
    const s = connect({ port, host: "127.0.0.1" });
    s.once("connect", () => { s.destroy(); resolve(false); });
    s.once("error", () => resolve(true));
  });
}

async function until(fn, ms, tag) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout:${tag}`);
    await sleep(200);
  }
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const errors = [];
  const listeners = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
    else if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails?.exception?.description ?? "exception");
    else listeners.get(msg.method)?.(msg.params);
  });
  return {
    ready, errors,
    send: (method, params) => new Promise((res, rej) => {
      const i = ++id;
      pending.set(i, (msg) => (msg.error ? rej(new Error(msg.error.message)) : res(msg.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    on: (method, fn) => listeners.set(method, fn),
    close: () => ws.close(),
  };
}

/** CPU seconds used so far by this run's Electron processes, by kind (gpu, renderer, other); the
 *  run's processes are the ones started with its scratch folder in their arguments. */
function cpuOf(dir) {
  const out = spawnSync("ps", ["-axo", "time=,command="], { encoding: "utf8" }).stdout;
  const by = {};
  for (const line of out.split("\n")) {
    if (!line.includes(dir)) continue;
    const [t, ...rest] = line.trim().split(/\s+/); const cmd = rest.join(" ");
    const [m, sec] = t.split(":"); const s = Number(m) * 60 + Number(sec);
    const kind = cmd.includes("--type=gpu-process") ? "gpu" : cmd.includes("--type=renderer") ? "renderer" : "other";
    by[kind] = (by[kind] ?? 0) + s;
  }
  return by;
}

async function evalIn(c, expr) {
  const r = await c.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page exception: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
}

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const click = (selector) => `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`;
async function key(c, k, code = k, vk = 0, type = "both") {
  if (type !== "up") {
    await c.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk });
    if (k.length === 1) await c.send("Input.dispatchKeyEvent", { type: "char", text: k, key: k });
  }
  if (type !== "down") await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
}
const escape = (c) => key(c, "Escape", "Escape", 27);
const mouse = (c, type, x, y, extra = {}) => c.send("Input.dispatchMouseEvent", { type, x, y, button: "none", ...extra });
async function drag(c, from, to, button = "left", steps = 12) {
  const buttons = { left: 1, middle: 4 }[button];
  await mouse(c, "mouseMoved", from[0], from[1]);
  await mouse(c, "mousePressed", from[0], from[1], { button, buttons, clickCount: 1 });
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    await mouse(c, "mouseMoved", from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, { button, buttons });
    await sleep(16);
  }
  await mouse(c, "mouseReleased", to[0], to[1], { button, buttons: 0, clickCount: 1 });
}

/** What a person would read off the viewer: where the picture, the stage, the crumb and the window are. */
const FACTS = `(() => {
  const v = document.querySelector('.media-viewer'); if (!v) return null;
  const R = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height), r: Math.round(r.right), b: Math.round(r.bottom) }; };
  const img = v.querySelector('img.media-viewer-img');
  const crumb = v.querySelector('.media-viewer-crumb');
  const cr = crumb?.getBoundingClientRect();
  const hit = cr ? document.elementFromPoint(cr.left + Math.min(120, cr.width / 2), cr.top + cr.height / 2) : null;
  const canvas = v.querySelector('.media-viewer-canvas');
  return {
    window: { w: innerWidth, h: innerHeight },
    viewer: R(v), main: R(document.querySelector('main.main')),
    stage: R(v.querySelector('.media-viewer-stagewrap')), canvas: R(canvas), img: R(img),
    tools: R(v.querySelector('.media-viewer-tools')), chat: R(v.querySelector('.media-viewer-chat')),
    band: R(v.querySelector('.answer-band')),
    // The rightmost edge drawn by anything in the prompter's column: a nowrap line wider than the column shows here.
    chatReach: Math.round(Math.max(0, ...[...v.querySelectorAll('.media-viewer-chat *')].map((el) => el.getBoundingClientRect().right))),
    crumb: R(crumb), crumbText: crumb?.textContent ?? null, crumbOnTop: !!hit && !!crumb && (crumb === hit || crumb.contains(hit)),
    natural: img ? [img.naturalWidth, img.naturalHeight] : null,
    zoom: v.querySelector('.media-viewer-zoom')?.textContent ?? null,
  }; })()`;
const facts = (c) => evalIn(c, FACTS);
const inside = (a, b, slack = 1) => !!a && !!b && a.x >= b.x - slack && a.y >= b.y - slack && a.r <= b.r + slack && a.b <= b.b + slack;

const settled = (c) => evalIn(c, `Promise.race([
  Promise.all(document.getAnimations().filter((a) => a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().endTime)).map((a) => a.finished.catch(() => null))),
  new Promise((r) => setTimeout(r, 2000)),
]).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).then(() => true)`);

async function main() {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  const mainEntry = path.join(repoRoot, "apps/desktop/out/main/index.js");
  if (!fs.existsSync(mainEntry)) throw new Error("apps/desktop/out is missing — run `pnpm build` first");

  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);', "await import(process.env.LIVE_MAIN);"].join("\n"));
  electron = spawnLiveElectron([wrapper, ...UNTHROTTLED, ...(process.env.LIVE_ARGS ?? "").split(" ").filter(Boolean)], {
    env: {
      ...process.env,
      REALM_HOME: home,
      REALM_PORT: String(SERVER_PORT),
      REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"),
      REALM_ENABLE_FAKE_AGENT: "1",
      // Every engine is the scripted agent, onboarding's session included: nothing reaches a real one.
      REALM_FAKE_STANDS_IN: "claude,codex",
      REALM_HTML_MENUS: "1",
      LIVE_USER_DATA: path.join(scratch, "userData"),
      LIVE_MAIN: mainEntry,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  electron.stderr.on("data", () => {}); electron.stdout.on("data", () => {});

  const targets = () => fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
  const renderer = await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 60_000, "renderer target");
  const c = cdp(renderer.webSocketDebuggerUrl);
  await c.ready;
  await c.send("Runtime.enable");
  const size = (vp) => c.send("Emulation.setDeviceMetricsOverride", { ...vp, deviceScaleFactor: 2, mobile: false });
  await size(WIDE);
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const awake = `(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.hasAttribute("data-window-inactive") && r.removeAttribute("data-window-inactive")).observe(r, { attributes: true }); return true; })()`;
  await evalIn(c, awake);

  await until(() => evalIn(c, `!!document.querySelector('form.onboarding')`), 60_000, "first run");
  await sleep(1200);
  for (let i = 0; i < 10 && await evalIn(c, `!!document.querySelector('form.onboarding')`); i++) {
    await evalIn(c, `(() => { document.querySelector('form.onboarding')?.requestSubmit(); return true; })()`);
    await sleep(1500);
  }
  await until(() => evalIn(c, `!document.querySelector('form.onboarding')`), 60_000, "the window after first run");
  await sleep(1200);
  await evalIn(c, awake);

  api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  for (const s of await api.call("sessions.list", { spaceId: space.id })) {
    await api.call("sessions.setAgent", { id: s.id, agentKind: "fake" });
    await api.call("sessions.send", { id: s.id, text: "Hello", attachments: [], mentions: [] });
  }
  await until(() => evalIn(c, `!!document.querySelector('.rail-btn.rail-destination')`), 30_000, "the rail");
  const envs = await api.call("environments.list", { spaceId: space.id });
  const root = envs.find((e) => e.kind === "primary").path;

  const picture = path.join(root, `wallpaper-01${process.env.LIVE_IMAGE ? path.extname(process.env.LIVE_IMAGE) : ".png"}`);
  if (process.env.LIVE_IMAGE) fs.copyFileSync(process.env.LIVE_IMAGE, picture);
  else {
    const r = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=8000x6000", "-vf", "noise=alls=30:allf=u", "-frames:v", "1", "-y", picture], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
  }
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: TITLE, permissionMode: "default" });
  await api.call("sessions.send", { id: session.id, mentions: [], text: "Warm the sky up a little.", attachments: [{ path: picture, mime: picture.endsWith(".png") ? "image/png" : "image/jpeg" }] });
  await sleep(2500);

  const openSession = async () => {
    await evalIn(c, `(() => { const row = document.querySelector(${JSON.stringify(`button.item-row[aria-label="${TITLE}"]`)}); row?.click(); return !!row; })()`);
    try { await until(() => evalIn(c, `!!document.querySelector('.transcript img.attach-thumb')`), 15_000, "the session's picture"); }
    catch (e) {
      await shot(c, "debug-session");
      note("dom", await evalIn(c, `[...document.querySelectorAll('*')].filter((e) => e.children.length === 0 && e.textContent.includes(${JSON.stringify(TITLE)})).map((e) => e.outerHTML.slice(0, 200) + ' <- ' + e.parentElement.outerHTML.slice(0, 300))`));
      note("transcript", await evalIn(c, `document.querySelector('.transcript')?.innerHTML.slice(0, 3000) ?? null`));
      throw e;
    }
    await sleep(600);
  };
  const openPicture = async () => {
    await evalIn(c, `(() => { const img = document.querySelector('.transcript img.attach-thumb'); (img.closest('button, [role=button], a') ?? img).click(); return true; })()`);
    await until(async () => { const f = await facts(c); return f?.img && f.natural[0] > 0 && f.img.w > 0 ? f : null; }, 15_000, "the picture in the viewer");
    await sleep(900);
    return facts(c);
  };
  // ── Pinch an 8000×6000 picture all the way in and out, pan it at 8×, and see what the window does ──
  await openSession();
  const f = await openPicture();
  note("opened", { natural: f.natural, zoom: f.zoom, img: f.img });
  if (process.env.LIVE_EVAL) note("eval", await evalIn(c, process.env.LIVE_EVAL));
  const at = [Math.round(f.img.x + f.img.w * 0.6), Math.round(f.img.y + f.img.h * 0.45)];
  await evalIn(c, `(() => { window.__zoomLive = { long: [], gaps: [], last: performance.now(), on: true };
    new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__zoomLive.long.push(Math.round(e.duration)); }).observe({ type: "longtask" });
    const tick = (t) => { const z = window.__zoomLive; z.gaps.push(t - z.last); z.last = t; if (z.on) requestAnimationFrame(tick); };
    requestAnimationFrame(tick); return true; })()`);
  await c.send("Profiler.enable");
  await c.send("Profiler.setSamplingInterval", { interval: 500 });
  await c.send("Profiler.start");
  // What reaches the screen: the compositor's frames, which a stalled raster or GPU process holds back
  // while the page's own main thread looks idle.
  const shown = [];
  c.on("Page.screencastFrame", (p) => { shown.push(p.metadata.timestamp * 1000); void c.send("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {}); });
  await c.send("Page.startScreencast", { format: "jpeg", quality: 10, maxWidth: 320, maxHeight: 200, everyNthFrame: 1 });
  const cpu = () => cpuOf(scratch);
  const cpuBefore = cpu();
  const trace = [];
  const traced = process.env.LIVE_TRACE === "1";
  let traceDone = null;
  if (traced) {
    c.on("Tracing.dataCollected", (p) => trace.push(...p.value));
    traceDone = new Promise((r) => c.on("Tracing.tracingComplete", r));
    await c.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "cc", "gpu", "viz", "blink", "skia"] } });
  }
  const waits = [];
  const slow = [];
  let phase = "";
  /** One event, timed from send to the renderer's answer; a renderer that never answers is the freeze. */
  const timed = async (params) => {
    const t0 = performance.now();
    const answered = await Promise.race([c.send("Input.dispatchMouseEvent", params).then(() => true), sleep(20_000).then(() => false)]);
    waits.push(performance.now() - t0);
    if (waits.at(-1) > 100) slow.push({ phase, ms: Math.round(waits.at(-1)) });
    if (!answered) throw new Error("the renderer stopped answering input for 20 s");
  };
  // LIVE_PRESSURE=1: macOS warns of low memory every so often, as on a Mac full of sessions and builds,
  // and Chromium purges its caches of decoded pictures each time.
  const pressure = process.env.LIVE_PRESSURE === "1";
  const pinch = async (p, deltaY, n) => {
    for (let i = 0; i < n; i++) {
      if (pressure && i % 10 === 0) await c.send("Memory.simulatePressureNotification", { level: "critical" });
      await timed({ type: "mouseWheel", x: p[0], y: p[1], deltaX: 0, deltaY, modifiers: 2 }); await sleep(8);
    }
  };
  const middleDrag = async (from, to, steps = 20) => {
    await timed({ type: "mouseMoved", x: from[0], y: from[1], button: "none" });
    await timed({ type: "mousePressed", x: from[0], y: from[1], button: "middle", buttons: 4, clickCount: 1 });
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      await timed({ type: "mouseMoved", x: from[0] + (to[0] - from[0]) * t, y: from[1] + (to[1] - from[1]) * t, button: "middle", buttons: 4 });
      await sleep(8);
    }
    await timed({ type: "mouseReleased", x: to[0], y: to[1], button: "middle", buttons: 0, clickCount: 1 });
  };
  const t0 = performance.now();
  /** The picture's own pixel under a point on screen. */
  const pixelAt = (g, p) => [((p[0] - g.img.x) / g.img.w) * g.natural[0], ((p[1] - g.img.y) / g.img.h) * g.natural[1]];
  phase = "in";
  await pinch(at, -8, 90);
  const deep = await facts(c);
  for (let round = 0; round < 3; round++) {
    phase = `pan${round}`;
    await middleDrag([700, 400], [900, 600]);
    await middleDrag([900, 600], [600, 300]);
    phase = `out${round}`;
    await pinch([800 + round * 60, 450], 8, 40);
    phase = `back${round}`;
    await pinch([800 + round * 60, 450], -8, 40);
  }
  phase = "out";
  await pinch(at, 8, 90);
  const total = performance.now() - t0;
  const { profile } = await c.send("Profiler.stop");
  await c.send("Page.stopScreencast");
  const cpuAfter = cpu();
  if (traced) {
    await c.send("Tracing.end"); await traceDone;
    const names = new Map();
    const threads = new Map(trace.filter((e) => e.name === "thread_name").map((e) => [`${e.pid}:${e.tid}`, e.args.name]));
    for (const e of trace) {
      if (e.ph !== "X" || !e.dur) continue;
      const k = `${e.name} [${threads.get(`${e.pid}:${e.tid}`) ?? e.tid}]`;
      const v = names.get(k) ?? { n: 0, total: 0, max: 0 };
      v.n++; v.total += e.dur / 1000; v.max = Math.max(v.max, e.dur / 1000); names.set(k, v);
    }
    const worst = [...names].sort((a, b) => b[1].max - a[1].max).slice(0, 25);
    console.log(`TRACE (slowest single events)\n  ${worst.map(([k, v]) => `max ${Math.round(v.max)}ms total ${Math.round(v.total)}ms n ${v.n}  ${k}`).join("\n  ")}`);
  }
  const shownGaps = shown.slice(1).map((t, i) => t - shown[i]);
  const live = await evalIn(c, `(() => { const z = window.__zoomLive; z.on = false; return { long: z.long, gaps: z.gaps.slice(2) }; })()`);
  fs.writeFileSync(path.join(OUT_DIR, `${TAG}-zoom.cpuprofile`), JSON.stringify(profile));
  // Self time per function, from the samples.
  const self = new Map();
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const dt = profile.timeDeltas;
  profile.samples.forEach((id, i) => { const n = byId.get(id); const k = `${n.callFrame.functionName || "(anonymous)"} ${path.basename(n.callFrame.url || "")}:${n.callFrame.lineNumber}`; self.set(k, (self.get(k) ?? 0) + (dt[i] ?? 0) / 1000); });
  const top = [...self].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, ms]) => `${Math.round(ms)}ms ${k}`);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const result = {
    events: waits.length, totalMs: Math.round(total),
    slowestEventMs: Math.round(Math.max(...waits)), eventsOver100ms: waits.filter((w) => w > 100).length,
    longTasks: live.long.length, longestTaskMs: Math.max(0, ...live.long), longTaskMs: sum(live.long),
    longestFrameGapMs: Math.round(Math.max(...live.gaps)), framesOver100ms: live.gaps.filter((g) => g > 100).length,
    framesShown: shown.length, longestShownGapMs: Math.round(Math.max(0, ...shownGaps)), shownGapsOver250ms: shownGaps.filter((g) => g > 250).length,
    cpuSeconds: Object.fromEntries(Object.keys(cpuAfter).map((k) => [k, Math.round(((cpuAfter[k] ?? 0) - (cpuBefore[k] ?? 0)) * 10) / 10])),
  };
  console.log(`RESULT ${JSON.stringify(result)}`);
  console.log(`SLOW ${slow.map((x) => `${x.phase} ${x.ms}ms`).join(", ")}`);
  note("pinched in", { zoom: deep.zoom, img: deep.img });
  console.log(`TOP\n  ${top.join("\n  ")}`);
  // Phases named for a pinch (in, out, back) are the wheel turning; the first input after one is
  // where the picture is laid out at its new size, which for a big picture seen at full size for the
  // first time is a decode of the whole of it.
  const pinching = slow.filter((x) => !x.phase.startsWith("pan"));
  check("no input waits over 100 ms while a pinch is under way", pinching.length === 0, pinching);
  check("the screen never goes a second without a new frame", result.longestShownGapMs < 1000, result.longestShownGapMs);
  // Back at fit: the picture held at its size through a pinch is scaled round the pointer as a re-laid
  // one was, so the point under the pointer stays under it before the wheel is still.
  await sleep(400);
  const under = pixelAt(await facts(c), at);
  await pinch(at, -8, 20);
  // Mid-pinch, before the wheel has been still long enough for the picture to be laid out again.
  const mid = await evalIn(c, `({ facts: ${FACTS}, transform: document.querySelector('.media-viewer-frame').style.transform })`);
  const { data: midShot } = await c.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(OUT("mid-pinch"), Buffer.from(midShot, "base64"));
  console.log(`SCREENSHOT mid-pinch ${OUT("mid-pinch")}`);
  note("mid-pinch", { zoom: mid.facts.zoom, transform: mid.transform });
  const midUnder = pixelAt(mid.facts, at);
  check("mid-pinch, the point under the pointer stays under it", Math.hypot(midUnder[0] - under[0], midUnder[1] - under[1]) < 4, { under, midUnder });
  await pinch(at, -8, 90);
  await shot(c, "zoomed-8x");
  check("no page exceptions along the way", c.errors.length === 0, c.errors.slice(0, 3));
}

/** The window's material is not in the DOM, so a capture composites the translucent grounds over
 *  nothing; for the capture alone the root is painted with a stand-in ground. */
async function shot(c, tag) {
  await settled(c);
  await evalIn(c, `(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  try {
    const { data } = await c.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(OUT(tag), Buffer.from(data, "base64"));
    console.log(`SCREENSHOT ${tag} ${OUT(tag)}`);
  } catch (e) { note("screenshot failed", String(e)); }
  await evalIn(c, `(() => { document.documentElement.style.background = ""; return true; })()`);
}

async function teardown() {
  try { await api?.call("daemon.stop", {}); } catch { /* going anyway */ }
  api?.close();
  electron?.kill("SIGKILL");
  await sleep(500);
  await stopDaemons(home);
  for (const p of [SERVER_PORT, CDP_PORT]) reapPort(p);
  fs.rmSync(scratch, { recursive: true, force: true });
}

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { void teardown().finally(() => process.exit(130)); });
await main().catch((e) => { process.exitCode = 1; console.error(`FAIL ${e?.stack ?? e}`); }).finally(teardown);
