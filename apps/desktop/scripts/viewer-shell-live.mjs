/**
 * Live check for the viewer shell (run with: pnpm build && node apps/desktop/scripts/viewer-shell-live.mjs)
 *
 * Boots the BUILT app on a scratch REALM_HOME with the scripted agent for every engine, attaches a
 * study guide, a picture and a picture that is then deleted to one session, and opens each from the
 * Library: the guide renders full-width in a frame, back and forward sit in the head beside close, a
 * gone file is an empty state, and a question asked in a new session answers on the viewer, unsaved
 * until Save as a session keeps it while the viewer stays. LIVE_BEFORE=1 only captures, for a build
 * without these. Ports: LIVE_SERVER_PORT (8821), LIVE_CDP_PORT (9261). Shots go to LIVE_OUT_DIR.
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
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9261);
const SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8821);
const OUT_DIR = process.env.LIVE_OUT_DIR ?? os.tmpdir();
fs.mkdirSync(OUT_DIR, { recursive: true });
const scratchRoot = process.env.LIVE_SCRATCH_DIR ?? os.tmpdir();
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.mkdtempSync(path.join(scratchRoot, "realm-viewer-shell-live-"));
const home = path.join(scratch, "home");
const TITLE = "Probability review";
const VIEWPORT = { width: 1560, height: 940 };
const OUT = (tag) => path.join(OUT_DIR, `viewer-shell-${tag}.png`);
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

/** A React-controlled field, filled the way typing fills it. */
const fill = (selector, value) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  if (!el) return false;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return true; })()`;
const click = (selector) => `(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false; el.click(); return true; })()`;
async function key(c, k, code = k, vk = 0) {
  await c.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk });
  if (k.length === 1) await c.send("Input.dispatchKeyEvent", { type: "char", text: k, key: k });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
}
const escape = (c) => key(c, "Escape", "Escape", 27);

/** The viewer's own facts, as a person would read them off the screen. */
const VIEWER = `(() => {
  const v = document.querySelector('.media-viewer'); if (!v) return null;
  const r = v.getBoundingClientRect();
  const img = v.querySelector('img.media-viewer-img');
  const ib = img?.getBoundingClientRect();
  return {
    name: v.getAttribute('aria-label'), parent: v.parentElement.tagName,
    covers: Math.abs(r.width - innerWidth) < 2 && Math.abs(r.height - innerHeight) < 2,
    count: v.querySelector('.media-viewer-count')?.textContent ?? null,
    detail: v.querySelector('.media-viewer-detail')?.textContent ?? null,
    from: v.querySelector('.media-viewer-from')?.textContent ?? null,
    owner: v.querySelector('.media-viewer-target b')?.textContent ?? null,
    zoom: v.querySelector('.media-viewer-zoom')?.textContent ?? null,
    img: img ? { src: img.getAttribute('src').slice(0, 64), natural: [img.naturalWidth, img.naturalHeight], shown: [Math.round(ib.width), Math.round(ib.height)], complete: img.complete } : null,
    video: !!v.querySelector('video'),
    focusInPrompter: document.activeElement?.matches?.('.media-viewer textarea.composer-input') ?? false,
    actions: [...v.querySelectorAll('.media-viewer-actions button')].map((b) => b.getAttribute('aria-label')),
    thread: v.querySelector('.media-viewer-thread')?.textContent ?? null,
    placeholder: v.querySelector('textarea.composer-input')?.getAttribute('placeholder') ?? null,
  }; })()`;
const viewer = (c) => evalIn(c, VIEWER);
/** The viewer fades in, and a picture already in the cache is up before the fade is done: a capture
 *  then is the workspace and the viewer at half strength each. Waits out every finite animation (a
 *  spinner's never ends, so it is left out), then two frames for the paint. */
const settled = (c) => evalIn(c, `Promise.race([
  Promise.all(document.getAnimations().filter((a) => a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().endTime)).map((a) => a.finished.catch(() => null))),
  new Promise((r) => setTimeout(r, 2000)),
]).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).then(() => true)`);

const pictureUp = (c, name) => until(async () => {
  const v = await viewer(c);
  return v && v.name === name && v.img?.complete && v.img.natural[0] > 0 ? v : null;
}, 15_000, `the viewer on ${name}`);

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
      // Every engine is the scripted agent, onboarding's session included: nothing reaches a real one.
      REALM_FAKE_STANDS_IN: "claude,codex",
      // The OS menus cannot be driven over CDP; the app draws its own.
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

  // The 3.0 first run: submit its form until it gives way to the window.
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
  // The first run ends on its "space is ready" view, which gives way once its session has a turn.
  for (const s of await api.call("sessions.list", { spaceId: space.id })) {
    await api.call("sessions.setAgent", { id: s.id, agentKind: "fake" });
    await api.call("sessions.send", { id: s.id, text: "Hello", attachments: [], mentions: [] });
  }
  await until(() => evalIn(c, `!!document.querySelector('.rail-btn.rail-destination')`), 30_000, "the rail");
  const envs = await api.call("environments.list", { spaceId: space.id });
  const root = envs.find((e) => e.kind === "primary").path;
  note("checkout", root);


  const BEFORE = process.env.LIVE_BEFORE === "1";
  const ff = (args) => { const r = spawnSync("ffmpeg", ["-v", "error", ...args, "-y"], { encoding: "utf8" }); if (r.status !== 0) throw new Error(r.stderr); };
  fs.mkdirSync(path.join(root, "guides"), { recursive: true });
  const guide = path.join(root, "guides", "ch3-conditional-independence.html");
  fs.writeFileSync(guide, `<!doctype html><html><head><meta charset="utf-8"><title>Chapter 3</title></head><body>
<h1>Chapter 3: Conditional Probability and Independence</h1>
<p>The most important chapter in the first half of the course. It answers one question: <strong>how should a probability change once you learn something?</strong></p>
<h2>1. Conditional probability is a shrinking universe</h2>
<p>Roll two dice. The chance the sum is 8 is 5/36. Now someone tells you the first die shows 3. Only six outcomes are still live, and exactly one of them sums to 8, so the chance is now 1/6.</p>
<p>You did not apply a formula. You shrank the sample space to the part you were told about, and counted again inside it.</p>
<h2>2. Multiplication rule</h2>
<p>Rearranging the definition builds a probability stage by stage: P(E and F) = P(F) P(E | F).</p>
<ul><li>Draw the tree.</li><li>Multiply along a branch.</li><li>Add the branches that end where you want.</li></ul>
<h2>3. Independence</h2>
<p>E and F are independent when learning F leaves the chance of E where it was: P(E | F) = P(E).</p>
</body></html>`);
  ff(["-f", "lavfi", "-i", "testsrc2=size=1600x1000", "-frames:v", "1", path.join(root, "diagram.png")]);
  ff(["-f", "lavfi", "-i", "color=c=0x335577:s=800x500", "-frames:v", "1", path.join(root, "gone.png")]);

  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: TITLE, permissionMode: "default" });
  const lead = session.id;
  await api.call("sessions.send", { id: lead, mentions: [], text: "The chapter 3 guide, a diagram, and an old picture.",
    attachments: [{ path: guide, mime: "text/html" }, { path: path.join(root, "diagram.png"), mime: "image/png" }, { path: path.join(root, "gone.png"), mime: "image/png" }] });
  await sleep(2500);
  fs.rmSync(path.join(root, "gone.png"));

  const openLibrary = async () => {
    await evalIn(c, click(`.rail-btn.rail-destination[aria-label^="Library"]`));
    await until(() => evalIn(c, `!!document.querySelector('.library-open')`), 15_000, "the Library");
    await sleep(800);
  };
  const openTile = (suffix) => evalIn(c, `(() => { const t = [...document.querySelectorAll('.library-open')].find((t) => (t.title || '').endsWith(${JSON.stringify(suffix)})); if (!t) return false; t.click(); return true; })()`);
  const HEAD = `(() => { const h = document.querySelector('.media-viewer-head'); if (!h) return null;
    const mid = (el) => { const r = el.getBoundingClientRect(); return Math.round(r.top + r.height / 2); };
    const close = h.querySelector('button[aria-label="Close"]'), prev = h.querySelector('button[aria-label="Previous file"]');
    return { close: close && mid(close), prev: prev && mid(prev), next: !!h.querySelector('button[aria-label="Next file"]'), sideSteps: document.querySelectorAll('.media-viewer-step').length }; })()`;
  const light = async (on) => { await api.call("settings.set", { key: "ui.theme", value: on ? "light" : "dark" }); await sleep(800); };
  await light(false);

  // ── 1. The study guide from the Library ──────────────────────────────────────────────────────────
  await openLibrary();
  check("the guide's tile is in the Library", await openTile("/ch3-conditional-independence.html"));
  await until(() => evalIn(c, `!!document.querySelector('.media-viewer')`), 10_000, "the viewer");
  await sleep(2500);
  const g = await evalIn(c, `(() => { const f = document.querySelector('.media-viewer iframe'); const s = document.querySelector('.media-viewer-stagewrap');
    const img = document.querySelector('.media-viewer img.media-viewer-img');
    return { frame: f ? { src: f.src.replace(/\\/p\\/[^/]+\\//, '/p/…/'), w: Math.round(f.getBoundingClientRect().width), h: Math.round(f.getBoundingClientRect().height) } : null,
      stage: s ? Math.round(s.getBoundingClientRect().width) : null, picture: !!img }; })()`);
  note("guide", g);
  if (!BEFORE) {
    check("the guide renders in a frame from the preview server, the stage's whole width", !!g.frame && g.frame.src.includes("/_viewer//") && Math.abs(g.frame.w - g.stage) < 2, g);
    const head = await evalIn(c, HEAD);
    check("back and forward sit in the head, in line with close, and nothing rides the stage's edges", head.prev !== null && Math.abs(head.prev - head.close) <= 1 && head.next && head.sideSteps === 0, head);
  }
  await shot(c, BEFORE ? "before-guide-dark" : "after-guide-dark");
  await light(true); await shot(c, BEFORE ? "before-guide-light" : "after-guide-light"); await light(false);
  await escape(c);
  await until(() => evalIn(c, `!document.querySelector('.media-viewer')`), 5_000, "closed");

  // ── 2. A file that is gone ──────────────────────────────────────────────────────────────────────
  check("the gone file's tile is in the Library", await openTile("/gone.png"));
  await until(() => evalIn(c, `!!document.querySelector('.media-viewer')`), 10_000, "the viewer on the gone file");
  await sleep(800);
  if (!BEFORE) check("a gone file is an empty state with its path", await evalIn(c, `!!document.querySelector('.media-viewer .empty-state .empty-state-path')`));
  await shot(c, BEFORE ? "before-gone-dark" : "after-gone-dark");
  await light(true); await shot(c, BEFORE ? "before-gone-light" : "after-gone-light"); await light(false);
  await escape(c);
  await until(() => evalIn(c, `!document.querySelector('.media-viewer')`), 5_000, "closed");

  // ── 3. Asking in a new session, from the viewer ─────────────────────────────────────────────────
  await openTile("/diagram.png");
  await pictureUp(c, "diagram.png");
  await evalIn(c, click(".media-viewer-target"));
  await sleep(300);
  await evalIn(c, `(() => { [...document.querySelectorAll('.media-viewer-pick-row')].find((b) => b.textContent.includes('New session in'))?.click(); return true; })()`);
  await sleep(300);
  const sessionsBefore = (await api.call("sessions.list", { spaceId: space.id })).length;
  const itemsBefore = (await api.call("items.list", { spaceId: space.id })).filter((i) => i.kind === "session").length;
  await evalIn(c, fill(".media-viewer textarea.composer-input", "What does this diagram show?"));
  await key(c, "Enter", "Enter", 13);
  await until(() => evalIn(c, `(() => { const b = document.querySelector('.answer-band, .media-viewer-band'); return !!b && b.getAttribute('data-state') === 'done'; })()`), 25_000, "the answer");
  await sleep(600);
  const stay = await evalIn(c, `({ viewer: !!document.querySelector('.media-viewer'), band: document.querySelector('.answer-band, .media-viewer-band')?.innerText ?? null })`);
  note("answered", stay);
  check("the answer shows on the viewer, which stays up", stay.viewer && !!stay.band, stay);
  if (!BEFORE) {
    const itemsNow = (await api.call("items.list", { spaceId: space.id })).filter((i) => i.kind === "session").length;
    check("the question's session is not in the space's list yet", itemsNow === itemsBefore, { itemsBefore, itemsNow });
    check("the band offers Save as a session and Open in new session", /Save as a session/.test(stay.band) && /Open in new session/.test(stay.band), stay.band);
  } else note("sessions", { sessionsBefore, now: (await api.call("sessions.list", { spaceId: space.id })).length });
  await shot(c, BEFORE ? "before-answer-dark" : "after-answer-dark");
  await light(true); await shot(c, BEFORE ? "before-answer-light" : "after-answer-light"); await light(false);
  if (!BEFORE) {
    await evalIn(c, `(() => { [...document.querySelectorAll('.answer-band-action')].find((b) => b.textContent.includes('Save as a session')).click(); return true; })()`);
    await until(() => evalIn(c, `!!document.querySelector('.answer-band-saved')`), 10_000, "saved");
    const itemsNow = (await api.call("items.list", { spaceId: space.id })).filter((i) => i.kind === "session").length;
    check("Save as a session puts it in the space's list and the viewer stays", itemsNow === itemsBefore + 1 && await evalIn(c, `!!document.querySelector('.media-viewer')`), { itemsBefore, itemsNow });
    await shot(c, "after-saved-dark");
    await light(true); await shot(c, "after-saved-light"); await light(false);
  }
  await escape(c);
  check("no page exceptions along the way", c.errors.length === 0, c.errors.slice(0, 3));
}

/** The window's material is not in the DOM, so a capture composites the translucent grounds over
 *  nothing and the PNG comes out see-through. For the capture alone the root is painted with a
 *  ground that stands in for the material over a plain wallpaper, dark or light as the face is. */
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
  for (const p of [SERVER_PORT, CDP_PORT]) killPort(p);
  fs.rmSync(scratch, { recursive: true, force: true });
}

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { void teardown().finally(() => process.exit(130)); });
await main().catch((e) => { process.exitCode = 1; console.error(`FAIL ${e?.stack ?? e}`); }).finally(teardown);
