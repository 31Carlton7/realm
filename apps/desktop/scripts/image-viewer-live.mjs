/**
 * Live check for the image viewer (run with: pnpm build && node apps/desktop/scripts/image-viewer-live.mjs)
 *
 * Boots the BUILT app on a scratch REALM_HOME with the scripted agent for every engine, attaches a
 * large picture to one session and opens it from the transcript:
 * - fit: the picture sits inside the stage and the title bar's crumb stays in view, in a full-width
 *   session, beside the side panel, and in a narrow window;
 * - zoom: a wheel notch zooms round the pointer, and the point under it stays under it;
 * - pan: a middle-drag and a space-drag move a zoomed picture; a double-click goes between fit and 100%;
 * - markup: pen, highlighter, arrow, box and text in the palette's colours, undo, Save copy (main's save
 *   dialog stood in for), and the marks going with the next question;
 * - the prompter: no attachment chips, the Ask / Edit / Send to session modes, and Send to session
 *   going to the session.
 * LIVE_BEFORE=1 only takes the fit captures, for a build without these. LIVE_IMAGE is the picture
 * (an ffmpeg test card otherwise). Ports: LIVE_SERVER_PORT (8841), LIVE_CDP_PORT (9251),
 * LIVE_MAIN_INSPECT_PORT (9252). Shots go to LIVE_OUT_DIR.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { spawnLiveElectron } from "./lib/live-app.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9251);
const SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8841);
const MAIN_INSPECT_PORT = Number(process.env.LIVE_MAIN_INSPECT_PORT ?? 9252);
const OUT_DIR = process.env.LIVE_OUT_DIR ?? os.tmpdir();
fs.mkdirSync(OUT_DIR, { recursive: true });
const scratchRoot = process.env.LIVE_SCRATCH_DIR ?? os.tmpdir();
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.mkdtempSync(path.join(scratchRoot, "realm-image-viewer-live-"));
const home = path.join(scratch, "home");
const BEFORE = process.env.LIVE_BEFORE === "1";
const TITLE = "Tidy the wallpaper";
const WIDE = { width: 1560, height: 940 };
const NARROW = { width: 900, height: 680 };
const SHORT = { width: 1280, height: 540 };
// The window's minimum size (main/index.ts), where the viewer has the least room.
const SMALL = { width: 900, height: 600 };
// The scripted agent answers with the question, so a long question is a long answer on the viewer.
const LONG_QUESTION = "Can you warm the sky so it reads as late afternoon rather than dusk, keep the deep blue at the very top, " +
  "lift the shadows on the rock face a little so the texture comes through, take the haze off the horizon, and leave the stars " +
  "where they are? Then tell me which of those changes you would skip if the file had to stay under a megabyte, and why.";
const OUT = (tag) => path.join(OUT_DIR, `${BEFORE ? "before" : "after"}-${tag}.png`);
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
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
    else if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails?.exception?.description ?? "exception");
  });
  return {
    ready, errors,
    send: (method, params) => new Promise((res, rej) => {
      const i = ++id;
      pending.set(i, (msg) => (msg.error ? rej(new Error(msg.error.message)) : res(msg.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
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

/** Only the ports this run took, and only once its own processes are gone. */
function killPort(port) {
  try {
    const pids = execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { encoding: "utf8" })
      .split("\n").map((l) => Number(l.trim())).filter((n) => Number.isInteger(n) && n > 0 && n !== process.pid);
    for (const pid of pids) { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
  } catch { /* nothing listening */ }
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
  for (const p of [CDP_PORT, SERVER_PORT, MAIN_INSPECT_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  const mainEntry = path.join(repoRoot, "apps/desktop/out/main/index.js");
  if (!fs.existsSync(mainEntry)) throw new Error("apps/desktop/out is missing — run `pnpm build` first");

  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);', "await import(process.env.LIVE_MAIN);"].join("\n"));
  electron = spawnLiveElectron([`--inspect=${MAIN_INSPECT_PORT}`, wrapper, ...UNTHROTTLED], {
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

  // Main's save dialog answers with a path in the scratch folder, so Save copy needs nobody.
  const mainTarget = await until(async () => (await fetch(`http://127.0.0.1:${MAIN_INSPECT_PORT}/json/list`).then((r) => r.json()).catch(() => []))[0], 20_000, "main inspector");
  const mainC = cdp(mainTarget.webSocketDebuggerUrl); await mainC.ready;
  const mainEval = async (expr) => {
    const r = await mainC.send("Runtime.evaluate", { includeCommandLineAPI: true, returnByValue: true, awaitPromise: true, expression: expr });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  };
  const savedTo = path.join(scratch, "saved");
  fs.mkdirSync(savedTo);
  // The inspector's require exists only at the top of the expression, so what the stub needs is passed in.
  await mainEval(`((dialog, path) => { globalThis.__live = { saves: [] };
    dialog.showSaveDialog = async (...args) => { const o = args[args.length - 1]; globalThis.__live.saves.push(o.defaultPath);
      return { canceled: false, filePath: path.join(${JSON.stringify(savedTo)}, path.basename(o.defaultPath)) }; };
    return true; })(require("electron").dialog, require("node:path"))`);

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

  const picture = path.join(root, "wallpaper-01.jpg");
  if (process.env.LIVE_IMAGE) fs.copyFileSync(process.env.LIVE_IMAGE, picture);
  else {
    const r = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc2=size=2216x1720", "-frames:v", "1", "-y", picture], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr);
  }
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: TITLE, permissionMode: "default" });
  await api.call("sessions.send", { id: session.id, mentions: [], text: "Warm the sky up a little.", attachments: [{ path: picture, mime: "image/jpeg" }] });
  await sleep(2500);

  const light = async (on) => { await api.call("settings.set", { key: "ui.theme", value: on ? "light" : "dark" }); await sleep(800); };
  /** A shot in each face; the viewer is left in the dark one. */
  const both = async (tag) => { await light(false); await shot(c, `${tag}-dark`); await light(true); await shot(c, `${tag}-light`); await light(false); };

  const typeAndSend = async (text) => {
    await evalIn(c, `(() => { const el = document.querySelector('.media-viewer textarea.composer-input');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, ${JSON.stringify(text)});
      el.dispatchEvent(new Event("input", { bubbles: true })); el.focus(); return true; })()`);
    await key(c, "Enter", "Enter", 13);
  };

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
  const close = async () => { await escape(c); await until(() => evalIn(c, `!document.querySelector('.media-viewer')`), 5_000, "closed"); };
  const fitChecks = (where, f) => {
    note(`fit ${where}`, f);
    check(`${where}: the picture sits inside the stage`, inside(f.img, f.stage), { img: f.img, stage: f.stage });
    check(`${where}: the viewer stays inside the window`, inside(f.viewer, { x: 0, y: 0, r: f.window.w, b: f.window.h }), f.viewer);
    check(`${where}: the prompter is inside the window, not past its foot`, inside(f.chat, f.viewer), { chat: f.chat, viewer: f.viewer });
    check(`${where}: nothing in the prompter's column runs past its right edge`, f.chatReach <= f.chat.r + 1, { reach: f.chatReach, chat: f.chat, band: f.band });
    check(`${where}: the zoom bar is on screen, under the picture`, inside(f.tools, f.viewer) && f.tools.y >= f.img.b - 1, { tools: f.tools, img: f.img });
    check(`${where}: the zoom bar floats clear of the prompter, which floats at the foot`, f.tools.b <= f.chat.y + 1 && f.chat.b >= f.viewer.b - 1, { tools: f.tools, chat: f.chat });
    check(`${where}: the crumb is in view and nothing covers it`, !!f.crumb && f.crumb.y >= 0 && f.crumb.h > 0 && f.crumbOnTop, { crumb: f.crumb, onTop: f.crumbOnTop });
  };

  // ── 1. Fit: full-width session, beside the side panel, a narrow window ───────────────────────────
  await openSession();
  fitChecks("full-width session", await openPicture());
  await both("fit-session");
  await close();

  const panel = await evalIn(c, click(`.window-trail button[aria-label="Show side panel"]`));
  note("side panel", panel);
  await sleep(1200);
  fitChecks("beside the side panel", await openPicture());
  await both("fit-side-pane");
  await close();
  await evalIn(c, click(`.window-trail button[aria-label="Hide side panel"]`));
  await sleep(800);

  await size(NARROW); await sleep(800);
  fitChecks("narrow window", await openPicture());
  await both("fit-narrow");
  await close();
  await size(SHORT); await sleep(800);
  fitChecks("short window", await openPicture());
  await both("fit-short");
  await close();
  // At the window's floor, with an answer on the viewer: the exchange takes room from the stage.
  await size(SMALL); await sleep(800);
  await openPicture();
  await typeAndSend(LONG_QUESTION);
  await until(() => evalIn(c, `(() => { const b = document.querySelector('.answer-band'); return !!b && b.getAttribute('data-state') === 'done'; })()`), 25_000, "the answer");
  await sleep(800);
  fitChecks("smallest window, with a long answer", await facts(c));
  await both("fit-small");
  await close();
  await size(WIDE); await sleep(800);
  if (BEFORE) return;

  // ── 2. Zoom round the pointer ───────────────────────────────────────────────────────────────────
  let f = await openPicture();
  // One point right of centre, one left of it: the left one is where a re-centring zoom slid.
  const at = [Math.round(f.img.x + f.img.w * 0.62), Math.round(f.img.y + f.img.h * 0.45)];
  const leftAt = [Math.round(f.img.x + f.img.w * 0.3), Math.round(f.img.y + f.img.h * 0.45)];
  /** The picture's own pixel under a point on screen. */
  const pixelAt = (g, p) => [((p[0] - g.img.x) / g.img.w) * g.natural[0], ((p[1] - g.img.y) / g.img.h) * g.natural[1]];
  const before = pixelAt(f, at);
  const fitZoom = parseInt(f.zoom, 10);
  const frames = path.join(scratch, "frames"); fs.mkdirSync(frames);
  let frame = 0;
  const grab = async () => { const { data } = await c.send("Page.captureScreenshot", { format: "png" }); fs.writeFileSync(path.join(frames, `f${String(frame++).padStart(3, "0")}.png`), Buffer.from(data, "base64")); };
  // The keys go to the picture once it has been pressed on; the prompter holds them when it is opened.
  const fitKey = async () => { await evalIn(c, `(() => { document.querySelector('.media-viewer-canvas').focus(); return true; })()`); await key(c, "0", "Digit0", 48); await sleep(300); };
  const notch = async (p, deltaY, modifiers = 0) => { await mouse(c, "mouseWheel", p[0], p[1], { deltaX: 0, deltaY, modifiers }); await sleep(250); await grab(); await grab(); };
  await evalIn(c, `(() => { document.documentElement.style.background = "#17181b"; return true; })()`);
  await mouse(c, "mouseMoved", at[0], at[1]);
  await grab();
  for (let i = 0; i < 3; i++) await notch(at, -100);
  f = await facts(c);
  const after = pixelAt(f, at);
  note("zoomed", { from: fitZoom, zoom: f.zoom, before, after });
  check("three wheel notches zoom in from fit", parseInt(f.zoom, 10) > fitZoom * 1.8, { from: fitZoom, to: f.zoom });
  check("the point under the pointer stays under it", Math.hypot(after[0] - before[0], after[1] - before[1]) < 4, { before, after });
  for (let i = 0; i < 3; i++) await notch(at, 100);
  const out = await facts(c);
  check("the wheel the other way zooms back out round the same point", parseInt(out.zoom, 10) < parseInt(f.zoom, 10) && Math.hypot(...[0, 1].map((k) => pixelAt(out, at)[k] - before[k])) < 4, { zoom: out.zoom, at: pixelAt(out, at) });
  await fitKey();
  const g = await facts(c);
  const leftBefore = pixelAt(g, leftAt);
  for (let i = 0; i < 3; i++) await notch(leftAt, -100);
  const leftAfter = pixelAt(await facts(c), leftAt);
  check("left of centre too, the point under the pointer stays under it", Math.hypot(leftAfter[0] - leftBefore[0], leftAfter[1] - leftBefore[1]) < 4, { before: leftBefore, after: leftAfter });
  await fitKey();
  for (let i = 0; i < 3; i++) await notch(at, -100);
  await evalIn(c, `(() => { document.documentElement.style.background = ""; return true; })()`);
  const rec = path.join(OUT_DIR, "after-wheel-zoom.mp4");
  const ff = spawnSync("ffmpeg", ["-v", "error", "-framerate", "8", "-i", path.join(frames, "f%03d.png"), "-vf", "scale=1560:-2", "-pix_fmt", "yuv420p", "-y", rec], { encoding: "utf8" });
  if (ff.status === 0) console.log(`RECORDING ${rec}`); else note("recording failed", ff.stderr);
  // The pointer, drawn for the capture: a screenshot has no cursor, and the shot is of where it zoomed.
  await evalIn(c, `(() => { const d = document.createElement('div'); d.id = 'live-pointer';
    d.style.cssText = 'position:fixed;left:${at[0] - 9}px;top:${at[1] - 9}px;width:18px;height:18px;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1.5px #000;z-index:99999;pointer-events:none';
    document.body.append(d); return true; })()`);
  await both("zoomed-at-point");
  await evalIn(c, `(() => { document.getElementById('live-pointer')?.remove(); return true; })()`);

  // ── 3. Pan: middle-drag, then space-drag; double-click between fit and 100% ─────────────────────
  f = await facts(c);
  const mid = [Math.round(f.canvas.x + f.canvas.w / 2), Math.round(f.canvas.y + f.canvas.h / 2)];
  const p0 = [f.img.x, f.img.y];
  await drag(c, mid, [mid[0] + 220, mid[1] + 140], "middle");
  await sleep(300);
  const g1 = await facts(c), s1 = [g1.img.x, g1.img.y];
  check("a middle-drag moves the picture with the pointer", s1[0] - p0[0] === 220 && s1[1] - p0[1] === 140, { p0, s1 });
  await key(c, " ", "Space", 32, "down");
  await drag(c, mid, [mid[0] - 300, mid[1] - 160]);
  await key(c, " ", "Space", 32, "up");
  await sleep(300);
  const g2 = await facts(c), s2 = [g2.img.x, g2.img.y];
  check("a space-drag moves it too", s2[0] - s1[0] === -300 && s2[1] - s1[1] === -160, { s1, s2 });
  await both("panned");
  f = await facts(c);
  const onImg = [Math.round(Math.max(f.img.x, f.canvas.x) + 60), Math.round(Math.max(f.img.y, f.canvas.y) + 60)];
  await mouse(c, "mousePressed", onImg[0], onImg[1], { button: "left", buttons: 1, clickCount: 1 });
  await mouse(c, "mouseReleased", onImg[0], onImg[1], { button: "left", clickCount: 1 });
  await mouse(c, "mousePressed", onImg[0], onImg[1], { button: "left", buttons: 1, clickCount: 2 });
  await mouse(c, "mouseReleased", onImg[0], onImg[1], { button: "left", clickCount: 2 });
  await sleep(400);
  const fitted = await facts(c);
  check("a double-click on a zoomed picture fits it", inside(fitted.img, fitted.stage), fitted.zoom);
  const c1 = [Math.round(fitted.img.x + fitted.img.w / 2), Math.round(fitted.img.y + fitted.img.h / 2)];
  await mouse(c, "mousePressed", c1[0], c1[1], { button: "left", buttons: 1, clickCount: 1 });
  await mouse(c, "mouseReleased", c1[0], c1[1], { button: "left", clickCount: 1 });
  await mouse(c, "mousePressed", c1[0], c1[1], { button: "left", buttons: 1, clickCount: 2 });
  await mouse(c, "mouseReleased", c1[0], c1[1], { button: "left", clickCount: 2 });
  await sleep(400);
  check("a second double-click shows it at 100%", (await facts(c)).zoom === "100%", (await facts(c)).zoom);
  await fitKey();

  // ── 4. Markup: each tool in a colour of its own ─────────────────────────────────────────────────
  check("the markup button is in the zoom bar", await evalIn(c, click(`.media-viewer-tools button[aria-label="Mark up"]`)));
  await sleep(400);
  f = await facts(c);
  const P = (u, v) => [Math.round(f.img.x + f.img.w * u), Math.round(f.img.y + f.img.h * v)];
  const use = async (tool, colour) => {
    const ok = await evalIn(c, `(() => { const t = document.querySelector('.media-viewer-markup button[aria-label=${JSON.stringify(tool)}]');
      const k = document.querySelector('.media-viewer-markup button[aria-label=${JSON.stringify(colour)}]'); if (!t || !k) return false; t.click(); k.click(); return true; })()`);
    check(`the ${tool} and ${colour} are in the markup bar`, ok);
    await sleep(150);
  };
  const marks = () => evalIn(c, `document.querySelectorAll('.media-viewer-marks > *').length`);
  await use("Pen", "Red");
  // A loop round something, the way a person circles it.
  {
    const ring = Array.from({ length: 25 }, (_, i) => { const t = (i / 24) * Math.PI * 2.1; return P(0.22 + 0.09 * Math.cos(t), 0.72 + 0.1 * Math.sin(t)); });
    await mouse(c, "mouseMoved", ...ring[0]);
    await mouse(c, "mousePressed", ...ring[0], { button: "left", buttons: 1, clickCount: 1 });
    for (const p of ring.slice(1)) { await mouse(c, "mouseMoved", ...p, { button: "left", buttons: 1 }); await sleep(12); }
    await mouse(c, "mouseReleased", ...ring.at(-1), { button: "left", buttons: 0, clickCount: 1 });
  }
  await use("Highlighter", "Yellow");
  await drag(c, P(0.38, 0.2), P(0.7, 0.2));
  await use("Arrow", "Green");
  await drag(c, P(0.85, 0.75), P(0.62, 0.52));
  await use("Box", "Blue");
  await drag(c, P(0.4, 0.38), P(0.6, 0.55));
  await use("Text", "White");
  await mouse(c, "mousePressed", ...P(0.1, 0.1), { button: "left", buttons: 1, clickCount: 1 });
  await mouse(c, "mouseReleased", ...P(0.1, 0.1), { button: "left", clickCount: 1 });
  await until(() => evalIn(c, `document.activeElement?.matches?.('.media-viewer-text-mark') ?? false`), 3_000, "the text field");
  await c.send("Input.insertText", { text: "Warmer here" });
  await key(c, "Enter", "Enter", 13);
  await sleep(300);
  const drawn = await marks();
  check("five marks, one per tool, are on the picture", drawn === 5, drawn);
  await both("markup-tools");
  // At the window's floor the markup bar runs onto a second row and stays inside the viewer.
  await size(SMALL); await sleep(600);
  const bar = await evalIn(c, `(() => { const b = document.querySelector('.media-viewer-markup'); const v = document.querySelector('.media-viewer');
    if (!b || !v) return null; const r = b.getBoundingClientRect(), w = v.getBoundingClientRect();
    const tops = new Set([...b.querySelectorAll('button')].map((x) => Math.round(x.getBoundingClientRect().top)));
    return { rows: tops.size > 1, x: r.left, r: r.right, vx: w.left, vr: w.right }; })()`);
  check("at the smallest window the markup bar stays inside the viewer, wrapping if it must", !!bar && bar.x >= bar.vx - 1 && bar.r <= bar.vr + 1, bar);
  await both("markup-narrow");
  await size(WIDE); await sleep(600);
  await evalIn(c, click(`.media-viewer-markup button[aria-label="Undo"]`));
  await sleep(200);
  check("undo takes the last mark off", (await marks()) === 4, await marks());
  await use("Text", "White");
  await mouse(c, "mousePressed", ...P(0.1, 0.1), { button: "left", buttons: 1, clickCount: 1 });
  await mouse(c, "mouseReleased", ...P(0.1, 0.1), { button: "left", clickCount: 1 });
  await until(() => evalIn(c, `document.activeElement?.matches?.('.media-viewer-text-mark') ?? false`), 3_000, "the text field again");
  await c.send("Input.insertText", { text: "Warmer here" });
  await key(c, "Enter", "Enter", 13);
  await sleep(300);

  // ── 5. Save copy, then Send to prompter ─────────────────────────────────────────────────────────
  await evalIn(c, click(`.media-viewer-markup button[aria-label="Save copy"]`));
  const saved = path.join(savedTo, "wallpaper-01-marked.png");
  await until(() => fs.existsSync(saved) && fs.statSync(saved).size > 0, 10_000, "the saved copy");
  await sleep(300);
  const dims = spawnSync("sips", ["-g", "pixelWidth", "-g", "pixelHeight", saved], { encoding: "utf8" }).stdout;
  note("saved copy", { saved, dims, asked: await mainEval(`globalThis.__live.saves.slice()`) });
  check("Save copy writes a PNG where the dialog pointed", /pixelWidth/.test(dims));
  const px = (out) => (out.match(/pixelWidth: (\d+)/)?.[1] ?? "") + "x" + (out.match(/pixelHeight: (\d+)/)?.[1] ?? "");
  const original = spawnSync("sips", ["-g", "pixelWidth", "-g", "pixelHeight", picture], { encoding: "utf8" }).stdout;
  check("the marked copy keeps the original's resolution", px(dims) === px(original), { copy: px(dims), original: px(original) });
  fs.copyFileSync(saved, OUT("save-copy-result"));
  console.log(`SCREENSHOT save-copy-result ${OUT("save-copy-result")}`);
  // The marks go with the next question, drawn into a copy; the prompter shows no file chips for it.
  const foot = await evalIn(c, `({ chips: document.querySelectorAll('.media-viewer-chat .composer-attachments').length,
    modes: [...document.querySelectorAll('.media-viewer-foot [role="radio"]')].map((b) => b.textContent),
    note: document.querySelector('.media-viewer-marks-note')?.textContent ?? null })`);
  check("the prompter shows no attachment chips, and names the three modes", foot.chips === 0 && foot.modes.join("|") === "Ask|Edit|Send to session", foot);
  check("the foot says the marks go with the next question", (foot.note ?? "").includes("wallpaper-01-marked.png"), foot.note);
  await typeAndSend("What did I circle?");
  await until(() => evalIn(c, `document.querySelectorAll('.media-viewer-marks > *').length === 0`), 15_000, "the marks to go with the question");
  await until(() => evalIn(c, `document.querySelector('.answer-band')?.getAttribute('data-state') === 'done'`), 25_000, "the answer");
  check("asking leaves the viewer up, with the answer on it", await evalIn(c, `!!document.querySelector('.media-viewer .answer-band')`));
  await evalIn(c, click(`.media-viewer-foot [role="radio"]:last-child`));
  await sleep(300);
  const target = await evalIn(c, `document.querySelector('.media-viewer-target')?.textContent ?? null`);
  check("Send to session shows where it goes", /Sending to/.test(target ?? ""), target);
  await both("modes");
  await typeAndSend("Use this picture for the banner");
  await until(() => evalIn(c, `!document.querySelector('.media-viewer')`), 15_000, "the viewer to give way to the session");
  // The newest turn is under the fold behind "New messages", which brings it into view.
  const landed = await until(() => evalIn(c, `(() => { [...document.querySelectorAll('button')].find((b) => b.textContent.includes('New messages'))?.click();
    return (document.querySelector('.transcript')?.innerText ?? '').includes('Use this picture for the banner'); })()`), 15_000, "the message in the session").catch(() => false);
  check("Send to session goes to the session, where the message is", landed);
  await both("sent-to-session");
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
  for (const p of [SERVER_PORT, CDP_PORT, MAIN_INSPECT_PORT]) killPort(p);
  fs.rmSync(scratch, { recursive: true, force: true });
}

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { void teardown().finally(() => process.exit(130)); });
await main().catch((e) => { process.exitCode = 1; console.error(`FAIL ${e?.stack ?? e}`); }).finally(teardown);
