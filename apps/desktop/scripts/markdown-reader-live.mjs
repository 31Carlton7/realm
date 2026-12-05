/**
 * Live check for the Markdown reader (run with: pnpm build && node apps/desktop/scripts/markdown-reader-live.mjs)
 *
 * Boots the BUILT app on a scratch REALM_HOME with the scripted agent for every engine, writes a long
 * Markdown file with front-matter and a table into the space's folder, attaches it to a session and
 * opens it from the Library: it reads as a measured column on the stage's ground with its front-matter
 * on one line, selected text raises the floating bar, Bold through the bar is written back to the
 * file, and a question in the viewer's prompter answers on the viewer. LIVE_BEFORE=1 only captures,
 * for a build without these. Ports: LIVE_SERVER_PORT (8811), LIVE_CDP_PORT (9223). Shots go to
 * LIVE_OUT_DIR.
 */
import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { spawnLiveElectron } from "./lib/live-app.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9223);
const SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8811);
const OUT_DIR = process.env.LIVE_OUT_DIR ?? os.tmpdir();
fs.mkdirSync(OUT_DIR, { recursive: true });
const scratchRoot = process.env.LIVE_SCRATCH_DIR ?? os.tmpdir();
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.mkdtempSync(path.join(scratchRoot, "realm-markdown-reader-live-"));
const home = path.join(scratch, "home");
const TITLE = "CSCI 360 deadlines";
const VIEWPORT = { width: 1560, height: 940 };
const OUT = (tag) => path.join(OUT_DIR, `markdown-reader-${tag}.png`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let electron = null;
let api = null;
/** Set once both ports were free and this run took them: only then are they this run's to reap. */
let ownsPorts = false;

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

/** The viewer fades in, and a picture already in the cache is up before the fade is done: a capture
 *  then is the workspace and the viewer at half strength each. Waits out every finite animation (a
 *  spinner's never ends, so it is left out), then two frames for the paint. */
const settled = (c) => evalIn(c, `Promise.race([
  Promise.all(document.getAnimations().filter((a) => a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().endTime)).map((a) => a.finished.catch(() => null))),
  new Promise((r) => setTimeout(r, 2000)),
]).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).then(() => true)`);

async function main() {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  ownsPorts = true;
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
  const rows = Array.from({ length: 7 }, (_, i) => `| PS${i + 2} | Problem set ${i + 2} | ${["Mon", "Wed", "Fri"][i % 3]} 12/${8 + i} 11:59 PM | Brightspace |`).join("\n");
  const doc = path.join(root, "deadlines.md");
  const DOC = `---
course: csci-360
synced: 2026-12-04T07:40:00-08:00
sources: Gmail read 11/20 7:40 AM PT, Brightspace table read live
tags:
  - deadlines
---
# Upcoming in CSCI 360

The take-home midterm is the one thing due this week. Everything else waits until after it, and the final project date is still open between two days the staff have each named once.

## This week

**Take-Home Midterm 2** is due Saturday 12/5 at 11:59 PM PT on Brightspace: a PDF for problems 3 to 10 and an \`.ipynb\` with outputs for 11 and 12, with the signed honour code. Late days cost 10% each, up to three.

- No submission receipt yet, so it is not submitted.
- Two student follow-ups on Piazza @102 are unresolved.
- The Dropbox copy is saved to \`csci-360/midterm2/\`.

## Problem sets

${"| Set | What | Due | Where |\n| --- | --- | --- | --- |\n" + rows}

## Final project

The staff named both Friday 12/11 and Saturday 12/12 at 10 AM. Neither post says where it is submitted. Ask in office hours on Tuesday if nothing lands on Piazza by Monday.

> Nothing else in CSCI 360 is due before Monday 12/7 at 7:40 AM PT.

## Sync log

12/4 7:40 AM PT: the Gmail connector works again. No new CSCI 360 mail; the only match is Piazza @102. No staff correction or rule change for the midterm.

12/3 8:05 AM PT: the take-home copy was saved from the Dropbox link in Piazza @102. Fifteen pages, created Wednesday.
`;
  fs.writeFileSync(doc, DOC);
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: TITLE, permissionMode: "default" });
  await api.call("sessions.send", { id: session.id, mentions: [], text: "Sync the CSCI 360 deadlines.", attachments: [{ path: doc, mime: "text/markdown" }] });
  await sleep(2500);

  const light = async (on) => { await api.call("settings.set", { key: "ui.theme", value: on ? "light" : "dark" }); await sleep(800); };
  const both = async (tag) => { await light(false); await shot(c, `${tag}-dark`); await light(true); await shot(c, `${tag}-light`); await light(false); };
  await light(false);

  await evalIn(c, click(`.rail-btn.rail-destination[aria-label^="Library"]`));
  await until(() => evalIn(c, `!!document.querySelector('.library-open')`), 15_000, "the Library");
  await sleep(800);
  check("the doc's tile is in the Library", await evalIn(c, `(() => { const t = [...document.querySelectorAll('.library-open')].find((t) => t.getAttribute('aria-label').startsWith('deadlines.md,')); if (!t) return false; t.click(); return true; })()`));
  await until(() => evalIn(c, `!!document.querySelector('.media-viewer .documents-rich-surface h1')`), 15_000, "the doc in the viewer").catch(async (e) => {
    note("stage", await evalIn(c, `document.querySelector('.media-viewer-stagewrap')?.innerHTML.slice(0, 600) ?? null`));
    note("errors", c.errors.slice(0, 3));
    throw e;
  });
  await sleep(1200);
  const tag = BEFORE ? "before" : "after";

  // ── 1. The page ──────────────────────────────────────────────────────────────────────────────────
  const page = await evalIn(c, `(() => {
    const v = document.querySelector('.media-viewer');
    const col = v.querySelector('.viewer-md'); const surface = v.querySelector('.documents-rich-surface');
    const r = (col ?? surface).getBoundingClientRect();
    return { sheet: !!v.querySelector('.media-viewer-doc'), width: Math.round(r.width), stage: Math.round(v.querySelector('.media-viewer-stagewrap').getBoundingClientRect().width),
      meta: v.querySelector('.viewer-md-meta')?.textContent ?? null, fenceShown: surface.textContent.includes('course:'),
      table: !!surface.querySelector('table'), editable: !!v.querySelector('.ProseMirror[contenteditable="true"]'),
      font: getComputedStyle(surface.querySelector('p')).fontSize }; })()`);
  note("page", page);
  if (!BEFORE) {
    check("no sheet: the doc is a column on the stage's ground, narrower than the stage", !page.sheet && page.width < page.stage * 0.7, page);
    check("front-matter is one line over the title, not a fenced block", page.meta?.startsWith("course csci-360") && !page.fenceShown, page.meta);
    check("the table is drawn and the file in the space's folder edits in place", page.table && page.editable, page);
  }
  await both(`${tag}-doc`);
  await evalIn(c, `(() => { const s = document.querySelector('.media-viewer-read') ?? document.querySelector('.media-viewer .documents-rich-scroll'); s.scrollTop = s.scrollHeight; return true; })()`);
  await sleep(400);
  await both(`${tag}-doc-end`);
  await evalIn(c, `(() => { const s = document.querySelector('.media-viewer-read') ?? document.querySelector('.media-viewer .documents-rich-scroll'); s.scrollTop = 0; return true; })()`);

  // ── 2. The bar over a selection ──────────────────────────────────────────────────────────────────
  const selectWords = `(() => {
    const ed = document.querySelector('.media-viewer .ProseMirror').editor;
    const t = 'unresolved'; let at = -1;
    ed.state.doc.descendants((n, pos) => { if (at < 0 && n.isText && n.text.includes(t)) at = pos + n.text.indexOf(t); });
    ed.commands.focus(); ed.commands.setTextSelection({ from: at, to: at + t.length });
    return at; })()`;
  check("the words to select are in the doc", (await evalIn(c, selectWords)) > 0);
  await sleep(500);
  const bar = await evalIn(c, `(() => { const b = document.querySelector('.documents-float-toolbar[data-shown]'); if (!b) return null;
    const r = b.getBoundingClientRect(); const sel = getSelection().getRangeAt(0).getBoundingClientRect();
    return { above: r.bottom <= sel.top + 1, gap: Math.round(sel.top - r.bottom), buttons: [...b.querySelectorAll('button')].map((x) => x.getAttribute('aria-label')) }; })()`);
  note("bar", bar);
  if (!BEFORE) {
    check("the floating bar stands just above the selection with its six tools", !!bar && bar.above && bar.gap <= 12 && bar.buttons.join() === "Bold,Italic,Heading,Bulleted list,Link,Code", bar);
    await evalIn(c, `(() => { document.querySelector('.documents-float-toolbar button[aria-label="Bold"]').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); document.querySelector('.documents-float-toolbar button[aria-label="Bold"]').click(); return true; })()`);
    await sleep(300);
  }
  await both(`${tag}-toolbar`);
  if (!BEFORE) {
    const saved = await until(() => { const t = fs.readFileSync(doc, "utf8"); return t.includes("**unresolved**") ? t : null; }, 6_000, "the edit on disk").catch(() => null);
    check("Bold through the bar is written to the file, front-matter kept", !!saved && saved.startsWith("---\ncourse: csci-360\n") && saved.replace("**unresolved**", "unresolved") === DOC, saved?.slice(0, 80));
  }
  await evalIn(c, `(() => { document.querySelector('.media-viewer .ProseMirror').blur(); getSelection().removeAllRanges(); return true; })()`);

  // ── 3. The prompter's answer ─────────────────────────────────────────────────────────────────────
  const placeholder = await evalIn(c, `document.querySelector('.media-viewer textarea.composer-input')?.getAttribute('placeholder')`);
  note("placeholder", placeholder);
  await evalIn(c, `(() => { document.querySelector('.media-viewer textarea.composer-input').focus(); return true; })()`);
  await evalIn(c, fill(".media-viewer textarea.composer-input", "Where did this doc come from?"));
  await key(c, "Enter", "Enter", 13);
  await until(() => evalIn(c, `(() => { const b = document.querySelector('.answer-band, .media-viewer-band'); return !!b && b.getAttribute('data-state') === 'done'; })()`), 25_000, "the answer").catch((e) => note("answer", String(e)));
  await sleep(600);
  const stay = await evalIn(c, `({ viewer: !!document.querySelector('.media-viewer'), band: document.querySelector('.answer-band, .media-viewer-band')?.innerText?.slice(0, 160) ?? null, page: !!document.querySelector('.media-viewer .documents-rich-surface') })`);
  note("answered", stay);
  check("the answer shows on the viewer, over the page", stay.viewer && !!stay.band && stay.page, stay);
  await both(`${tag}-answer`);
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
  if (ownsPorts) for (const p of [SERVER_PORT, CDP_PORT]) killPort(p);
  fs.rmSync(scratch, { recursive: true, force: true });
}

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { void teardown().finally(() => process.exit(130)); });
await main().catch((e) => { process.exitCode = 1; console.error(`FAIL ${e?.stack ?? e}`); }).finally(teardown);
