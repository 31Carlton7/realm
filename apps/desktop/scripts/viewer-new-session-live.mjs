/**
 * Live check for a question the viewer's prompter sends to a new session (run with: pnpm build && node apps/desktop/scripts/viewer-new-session-live.mjs)
 *
 * Boots the BUILT app on a scratch REALM_HOME with the scripted agent standing in for every engine, so
 * nothing runs a billed turn. Session "Wallpaper effect" is sent a picture, which puts it in the
 * Library. The picture is opened from the Library page, the foot's "Send to" list is set to a new
 * session, and a question is sent. It has to start a new
 * session and land there, with no notice raised along the way — #951 was a toast of raw validation
 * JSON, from the prompter reading sub-agents of the stand-in it is handed before the session exists.
 * Dark, then light.
 *
 * Ports: LIVE_SERVER_PORT (8788), LIVE_CDP_PORT (9223). LIVE_MODES picks the passes (dark,light). Screenshots go to LIVE_OUT_DIR, named with
 * LIVE_TAG; the scratch home to LIVE_SCRATCH_DIR. Kills only what listens on its own ports. Needs ffmpeg.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { spawnLiveElectron } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9223);
const SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8788);
const OUT_DIR = process.env.LIVE_OUT_DIR ?? os.tmpdir();
const TAG = process.env.LIVE_TAG ?? "run";
const MODES = (process.env.LIVE_MODES ?? "dark,light").split(",");
fs.mkdirSync(OUT_DIR, { recursive: true });
const scratchRoot = process.env.LIVE_SCRATCH_DIR ?? os.tmpdir();
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.mkdtempSync(path.join(scratchRoot, "realm-viewer-new-session-live-"));
const home = path.join(scratch, "home");
const MAKER = "Wallpaper effect";
const ASK = "What does this picture show?";
const VIEWPORT = { width: 1560, height: 940 };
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

function killPort(port) {
  try {
    const pids = execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { encoding: "utf8" })
      .split("\n").map((l) => Number(l.trim())).filter((n) => Number.isInteger(n) && n > 0 && n !== process.pid);
    for (const pid of pids) { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
  } catch { /* nothing listening */ }
}

const fill = (selector, value) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return false;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return true; })()`;
async function key(c, k, code = k, vk = 0) {
  await c.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
}

const viewer = (c) => evalIn(c, `(() => {
  const v = document.querySelector('.media-viewer'); if (!v) return null;
  const img = v.querySelector('img.media-viewer-img');
  return { name: v.getAttribute('aria-label'), owner: v.querySelector('.media-viewer-target b')?.textContent ?? null,
    from: v.querySelector('.media-viewer-from')?.textContent ?? null, ready: !!img?.complete && img.naturalWidth > 0,
    thread: v.querySelector('.media-viewer-thread')?.textContent ?? null }; })()`);
/** The React tree's store, found through the root's fiber — a harness's reach, used here to open
 *  the Library page, which the rail's menu holds. */
const FIND_STORE = `(() => {
  if (window.__liveStore) return true;
  const root = document.getElementById("root");
  const k = root && Object.keys(root).find((x) => x.startsWith("__reactContainer$"));
  if (!k) return false;
  const stack = [root[k]];
  for (let n = 0; stack.length && n < 400000; n++) {
    const f = stack.pop();
    const v = f && f.memoizedProps && f.memoizedProps.value;
    if (v && typeof v.getState === "function" && typeof v.getState().addLibraryFiles === "function") { window.__liveStore = v; return true; }
    if (f && f.sibling) stack.push(f.sibling);
    if (f && f.child) stack.push(f.child);
  }
  return false; })()`;

const settled = (c) => evalIn(c, `Promise.race([
  Promise.all(document.getAnimations().filter((a) => a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().endTime)).map((a) => a.finished.catch(() => null))),
  new Promise((r) => setTimeout(r, 2000)),
]).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).then(() => true)`);

/** The window's material is not in the DOM: for the capture alone the root gets a ground standing in
 *  for it, dark or light as the face is. */
async function shot(c, name) {
  await settled(c);
  await evalIn(c, `(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  // The machine chip reads the real ComputerName ("Name's MacBook Pro"); stills are posted, so drop the owner.
  await evalIn(c, `(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/^[^\\n]*?[\\u2019']s (.*?Mac)/, "$1"); return true; })()`);
  const file = path.join(OUT_DIR, `${TAG}-${name}.png`);
  const { data } = await c.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  console.log(`SCREENSHOT ${file}`);
  await evalIn(c, `(() => { document.documentElement.style.background = ""; return true; })()`);
}

const asked = async (id) => (await api.call("sessions.events", { id, afterSeq: 0, limit: 500 }))
  .filter((e) => e.event.type === "user_message" && e.event.payload.text === ASK).length;

async function main() {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  const mainEntry = path.join(repoRoot, "apps/desktop/out/main/index.js");
  if (!fs.existsSync(mainEntry)) throw new Error("apps/desktop/out is missing — run `pnpm build` first");

  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);', "await import(process.env.LIVE_MAIN);"].join("\n"));
  electron = spawnLiveElectron([wrapper, ...UNTHROTTLED], {
    env: {
      ...process.env,
      REALM_HOME: home,
      REALM_PORT: String(SERVER_PORT),
      REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"),
      REALM_ENABLE_FAKE_AGENT: "1",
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
  await c.send("Emulation.setDeviceMetricsOverride", { ...VIEWPORT, deviceScaleFactor: 2, mobile: false });
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const awake = `(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.hasAttribute("data-window-inactive") && r.removeAttribute("data-window-inactive")).observe(r, { attributes: true }); return true; })()`;
  await evalIn(c, awake);

  await setupLiveSpace({ eval: (e) => evalIn(c, e) }, "Atlas");
  await until(() => evalIn(c, `!!document.querySelector('.composer')`), 30_000, "composer");
  await evalIn(c, awake);

  api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const envs = await api.call("environments.list", { spaceId: space.id });
  const root = envs.find((e) => e.kind === "primary").path;

  const picture = path.join(root, "wallpaper.png");
  const ff = spawnSync("ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "gradients=s=1600x1000:c0=0x1b3a8a:c1=0xd9773a:n=2", "-frames:v", "1", picture, "-y"], { encoding: "utf8" });
  if (ff.status !== 0) throw new Error(ff.stderr);

  const maker = (await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: MAKER, permissionMode: "default" })).session.id;
  await api.call("sessions.send", { id: maker, mentions: [], text: "The wallpaper.", attachments: [{ path: picture, mime: "image/png" }] });
  await until(async () => (await api.call("sessions.events", { id: maker, afterSeq: 0, limit: 50 })).some((e) => e.event.type === "assistant_text"), 20_000, "the maker's turn");
  await until(() => evalIn(c, FIND_STORE), 10_000, "the store");
  await evalIn(c, `(() => { window.__liveStore.getState().openDestinationPage("library-page"); return true; })()`);
  const libraryRow = `[...document.querySelectorAll('.library-open')].find((b) => (b.title ?? "").endsWith('wallpaper.png'))`;
  await until(() => evalIn(c, `!!${libraryRow}`), 20_000, "the picture in the Library");

  const toasts = () => evalIn(c, `[...document.querySelectorAll('.toasts .toast-text')].map((t) => t.textContent)`);
  for (const mode of MODES) {
    await evalIn(c, `(() => { document.documentElement.dataset.mode = ${JSON.stringify(mode)}; return true; })()`);
    await sleep(400);
    const known = new Set((await api.call("sessions.list", { spaceId: space.id })).map((s) => s.id));
    await evalIn(c, `(() => { ${libraryRow}.click(); return true; })()`);
    const open = await until(async () => { const v = await viewer(c); return v?.name === "wallpaper.png" && v.ready ? v : null; }, 15_000, "the viewer");
    note(`${mode}: the viewer`, open);

    await evalIn(c, `(() => { document.querySelector('.media-viewer .media-viewer-target').click(); return true; })()`);
    const newRow = `[...document.querySelectorAll('.media-viewer-pick [role=menuitemradio]')].find((b) => b.textContent.startsWith('New session'))`;
    await until(() => evalIn(c, `!!${newRow}`), 5_000, "the Send to list");
    await evalIn(c, `(() => { ${newRow}.click(); return true; })()`);
    const target = await until(async () => { const v = await viewer(c); return v?.owner?.startsWith("New session") ? v.owner : null; }, 5_000, "aimed at a new session");
    check(`${mode}: the foot says the question starts a new session`, true, target);
    await sleep(1500);

    await evalIn(c, fill(".media-viewer textarea.composer-input", ASK));
    await key(c, "Enter", "Enter", 13);
    const made = await until(async () => {
      for (const s of await api.call("sessions.list", { spaceId: space.id })) if (!known.has(s.id) && (await asked(s.id)) > 0) return s;
      return null;
    }, 20_000, "the question landing in a new session");
    check(`${mode}: the question landed in a new session`, !!made, made && { title: made.title });
    check(`${mode}: not in the session that made the picture`, (await asked(maker)) === 0);
    await sleep(2500);
    const raised = await toasts();
    check(`${mode}: no notice raised`, raised.length === 0, raised);
    await shot(c, `${mode}-sent`);

    await evalIn(c, `(() => { for (const b of document.querySelectorAll('.toasts .toast button')) b.click(); return true; })()`);
    await key(c, "Escape", "Escape", 27);
    await until(() => evalIn(c, `!document.querySelector('.media-viewer')`), 5_000, "closed");
    await sleep(800);
  }

  check("no page exceptions along the way", c.errors.length === 0, c.errors.slice(0, 3));
}

async function teardown() {
  try { await api?.call("daemon.stop", {}); } catch { /* going anyway */ }
  api?.close();
  electron?.kill("SIGKILL");
  await sleep(500);
  await stopDaemons(home);
  for (const p of [SERVER_PORT, CDP_PORT]) killPort(p);
  fs.rmSync(scratch, { recursive: true, force: true });
}

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { void teardown().finally(() => process.exit(130)); });
await main().catch((e) => { process.exitCode = 1; console.error(`FAIL ${e?.stack ?? e}`); }).finally(teardown);
