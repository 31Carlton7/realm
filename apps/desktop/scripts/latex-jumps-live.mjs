/**
 * Live check for the jumps between a LaTeX source and its PDF. Run after `pnpm build`:
 *   node apps/desktop/scripts/latex-jumps-live.mjs
 *
 * It DOWNLOADS the real pinned Tectonic and compiles with it, so it is meant for a GitHub runner
 * (live-check.yml), not a person's Mac. It boots the BUILT app on a scratch REALM_HOME with the fake
 * agent, installs the engine, and checks against real SyncTeX output:
 *   1. a double-click in the PDF puts the caret on the line that made it, in the main file and in an
 *      \input section, and shows the line
 *   2. ⌘J in the source scrolls the PDF to the caret's line and rings it there
 *   3. after a jump, the reader scrolls away and types; the recompile leaves the PDF where they left it
 *   4. a jump while the PDF is older than the text (a failed compile under it) carries the line across
 *   5. ⌘J from Source alone brings the PDF up; ⌘J outside the source is left to the window's keymap
 *   6. times: double-click to caret and ⌘J to ring, the first (SyncTeX read) and the ones after
 *   7. pictures: the hints, 4a (PDF to source) and 4b (source to PDF) in Realm dark and light, One light
 *      and Atomize, and the narrow pane
 *
 * Ports: LIVE_CDP_PORT (9483) and LIVE_SERVER_PORT (9001). Touches only its scratch dir. Pictures and
 * results go to LIVE_OUT.
 */
import { connect } from "node:net";
import fs from "node:fs";
import zlib from "node:zlib";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnLiveElectron, reapPort } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { latexStall, traceLatexRpc } from "./lib/latex-stall.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9483), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 9001);
const OUT = process.env.LIVE_OUT ?? path.join(os.homedir(), ".cache", "realm-latex-jumps-live");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const js = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

/** Line 12 on are paragraphs of one line each, enough for a second page. */
const FILLER = Array.from({ length: 14 }, (_, i) =>
  `Reading ${i + 1}: the thermometer in the cup said a little less than the time before, and the room stayed where it was, so the gap between the two kept closing at a rate that slowed as it went, which is what the model says it should do.`);
const GOOD = [
  String.raw`\documentclass[letterpaper]{article}`,
  String.raw`\usepackage{amsmath}`,
  String.raw`\begin{document}`,
  String.raw`\section{The model}`,
  String.raw`Newton's law of cooling says the rate at which an object loses heat is proportional to the difference between its temperature $T(t)$ and the temperature of the room $T_a$:`,
  String.raw`\begin{equation}`,
  String.raw`  \frac{dT}{dt} = -k\,\bigl(T - T_a\bigr), \qquad k > 0.`,
  String.raw`\end{equation}`,
  String.raw`\input{sections/data}`,
  String.raw`\section{Readings}`,
  "",
  ...FILLER.flatMap((p) => [p, ""]),
  String.raw`\end{document}`,
  "",
].join("\n");
/** The lines checked: a paragraph near the top, one on the second page, and the section's line 3. */
const NEAR = 12, FAR = 12 + 2 * 12, DATA_LINE = 4;
const DATA = "\\section{Data}\nThe cup cooled from $90^\\circ$C over a quarter of an hour.\n\nWe read the thermometer every thirty seconds, and wrote each reading down with the time it was taken.\n";
const portFree = (port) => new Promise((resolve) => {
  const s = connect({ port, host: "127.0.0.1" });
  s.once("connect", () => { s.destroy(); resolve(false); });
  s.once("error", () => resolve(true));
});

async function until(fn, ms, tag, every = 150) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout:${tag}`);
    await sleep(every);
  }
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map(), events = [], handlers = new Map();
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result); return; }
    handlers.get(m.method)?.(m.params);
    if (m.method === "Runtime.exceptionThrown") events.push("EXC " + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 300));
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") events.push("ERROR " + m.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300));
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  const ready = new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  return { ready, send, close: () => ws.close(), events, on: (method, fn) => handlers.set(method, fn) };
}

async function evalIn(c, expr) {
  const r = await c.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page exception: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
}

/** The server's socket: calls, and every event it broadcasts, kept in order. */
function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map(), events = [];
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(String(msg.id))?.(msg);
    else if (msg.event) events.push({ event: msg.event, payload: msg.payload, at: Date.now() });
  });
  return {
    events,
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

let failures = 0;
const check = (name, cond, detail) => {
  if (!cond) { failures++; process.exitCode = 1; }
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + js(detail) : ""}`);
};

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

/** The source's CodeMirror view, from the page: its content element carries the view's tile. */
const VIEW = `((sel) => { const el = document.querySelector(sel); return el?.cmTile?.root?.view ?? null; })`;
const SOURCE = ".latex-split > .latex-side:not(.latex-pdf-side) .cm-content";

const press = (c, label, scope = ".documents-pane") => evalIn(c, `(() => {
  const b = [...document.querySelectorAll(${js(scope)} + ' button, [role=menuitem]')].find((x) => x.textContent.trim() === ${js(label)});
  if (!b) return false; b.click(); return true; })()`);
const pick = (c, label) => press(c, label, '.documents-modes[aria-label="View"]');

/** A key as the keyboard sends it: down with its text, then up. */
async function key(c, k, { meta = false } = {}) {
  const code = /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : k === " " ? "Space" : "Period";
  const vk = k === " " ? 32 : k === "." ? 190 : k.toUpperCase().charCodeAt(0);
  const base = { key: k, code, windowsVirtualKeyCode: vk, modifiers: meta ? 4 : 0 };
  await c.send("Input.dispatchKeyEvent", { type: "keyDown", ...base, ...(meta ? {} : { text: k }) });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}
const typeText = async (c, text) => { for (const ch of text) await key(c, ch); };

const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };
const round = (x) => (x === null ? null : Math.round(x * 10) / 10);

async function boot() {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use, refusing to run`);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-latex-errors-live-"));
  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);', "await import(process.env.LIVE_MAIN);"].join("\n"));
  const home = path.join(scratch, "home");
  const electron = spawnLiveElectron([...UNTHROTTLED, wrapper], {
    env: {
      ...process.env,
      REALM_HOME: home, REALM_HTML_MENUS: "1", REALM_ENABLE_FAKE_AGENT: "1",
      REALM_PORT: String(SERVER_PORT), REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"),
      LIVE_USER_DATA: path.join(scratch, "userData"), LIVE_MAIN: path.join(repoRoot, "apps/desktop/out/main/index.js"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  electron.stderr.on("data", () => {}); electron.stdout.on("data", () => {});
  const targets = () => fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
  const target = await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 30000, "renderer target");
  const c = cdp(target.webSocketDebuggerUrl);
  await c.ready;
  await c.send("Runtime.enable"); await c.send("Page.enable");
  const window = async () => {
    await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await c.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
    await evalIn(c, `(() => { const r = document.documentElement; r.removeAttribute('data-window-inactive');
      new MutationObserver(() => r.removeAttribute('data-window-inactive')).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);
  };
  await window();
  await setupLiveSpace({ eval: (expr) => evalIn(c, expr) }, "Live");
  // Leave the first-run Ready screen for the ordinary window.
  await evalIn(c, `(async () => { const s = ${STORE}; s.setState({ onboardingSessionId: null }); await s.getState().setReduceMotion('off'); return true; })()`);
  await until(() => evalIn(c, `!!document.querySelector('.panel')`), 30000, "first pane");
  const api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const stop = async () => {
    api.close(); c.close();
    electron.kill("SIGKILL");
    await sleep(500);
    reapPort(SERVER_PORT);
    // Tectonic may still be writing its package cache as the app goes.
    try { fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch (e) { console.log(`left ${scratch}: ${e.message}`); }
  };
  return { c, api, space, home, window, stop };
}

/** A picture of the documents pane alone, where the mockups draw it. */
async function paneShot(c, name) {
  await sleep(500);
  const rect = await evalIn(c, `(() => { const r = document.querySelector('.documents-pane').getBoundingClientRect();
    return { x: Math.floor(r.left), y: Math.floor(r.top), width: Math.ceil(r.width), height: Math.ceil(r.height) }; })()`);
  const r = await c.send("Page.captureScreenshot", { format: "png", clip: { ...rect, scale: 1 } });
  const p = path.join(OUT, `${name}.png`);
  fs.writeFileSync(p, Buffer.from(r.data, "base64"));
  console.log("SCREENSHOT " + p);
}


/** Where the caret is, which line is shown as jumped to, and the ring on the PDF. */
const jumpState = (c) => evalIn(c, `(() => {
  const v = ${VIEW}(${js(SOURCE)});
  const lines = v ? [...v.contentDOM.querySelectorAll('.cm-line')] : [];
  const shown = lines.findIndex((l) => l.classList.contains('cm-latex-sync-line'));
  const ring = document.querySelector('.pdf-sync-ring');
  const view = document.querySelector('.latex-pdf-side .pdf-view');
  const rr = ring?.getBoundingClientRect(), vr = view?.getBoundingClientRect();
  return {
    file: document.querySelector('.documents-pane .documents-name')?.textContent ?? null,
    caretLine: v ? v.state.doc.lineAt(v.state.selection.main.head).number : null,
    shown: shown < 0 ? null : v.state.doc.lineAt(v.posAtDOM(lines[shown])).number,
    ring: ring ? { page: Number(ring.closest('.pdf-page')?.dataset.page), inView: !!vr && rr.top >= vr.top && rr.bottom <= vr.bottom } : null,
    scrollTop: view ? Math.round(view.scrollTop) : null,
    sides: document.querySelector('.latex-view')?.getAttribute('data-view') ?? null,
    state: document.querySelector('.documents-state')?.textContent ?? null,
    hints: { source: !!document.querySelector('.cm-latex-hint'), pdf: !!document.querySelector('.latex-pdf-hint') },
  };
})()`);

async function main() {
  const { c, api, space, home, window, stop } = await boot();
  const results = { toSource: [], toPdf: [] };
  const dir = path.join(space.folderPath, "paper");
  const main = path.join(dir, "main.tex");
  const data = path.join(dir, "sections", "data.tex");
  fs.mkdirSync(path.join(dir, "sections"), { recursive: true });
  fs.writeFileSync(main, GOOD);
  fs.writeFileSync(data, DATA);
  const size = (width, height) => c.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  const open = async (file = main) => {
    await api.call("documents.openPath", { spaceId: space.id, path: file });
    await until(() => evalIn(c, `document.querySelector('.documents-pane .documents-name')?.textContent === ${js(path.basename(file).replace(/\.[^.]+$/, ""))}`), 20000, `${path.basename(file)} open`);
  };
  const look = async (mode) => {
    await until(async () => {
      if (await evalIn(c, `document.documentElement.dataset.mode === ${js(mode)}`)) return true;
      await api.call("settings.set", { key: "ui.theme", value: mode });
      return false;
    }, 10000, `mode ${mode}`, 1000);
    await sleep(600);
  };
  const reload = async () => {
    await c.send("Page.reload");
    await until(() => evalIn(c, `!!document.querySelector('.app') && !document.querySelector('.onboarding')`), 30000, "the window after a reload");
    await window();
  };
  await traceLatexRpc(c, evalIn);
  const stalled = async (e) => { console.log("STATE " + js(await jumpState(c))); await latexStall(c, evalIn, api, { root: space.folderPath, view: `${VIEW}(${js(SOURCE)})` }); throw e; };
  const upToDate = () => until(async () => { const s = await jumpState(c); return s.state?.endsWith("PDF up to date") ? s : null; }, 120000, "up to date").catch(stalled);
  const focusAt = (line) => evalIn(c, `(() => { const v = ${VIEW}(${js(SOURCE)}); const at = v.state.doc.line(${line}).to; v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); return true; })()`);
  const paper = { spaceId: space.id, project: dir, main: "main.tex" };

  /* The timers, in the page: from the double-click to the caret on the line asked for, and from ⌘J to
     the ring drawn. */
  const timers = () => evalIn(c, `(() => {
    window.__jumps = [];
    addEventListener('dblclick', () => { window.__dbl = performance.now(); }, true);
    addEventListener('keydown', (e) => { if (e.metaKey && e.key === 'j') window.__cmdJ = performance.now(); }, true);
    new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes)
      if (n instanceof Element && (n.matches('.pdf-sync-ring') || n.querySelector('.pdf-sync-ring')) && window.__cmdJ) { window.__jumps.push(['ring', performance.now() - window.__cmdJ]); window.__cmdJ = 0; } })
      .observe(document.body, { childList: true, subtree: true });
    return true; })()`);
  /** Waits in the page for the caret to reach `line` in a file named `name`, and answers the time since the double-click. */
  const caretTime = (name, line) => evalIn(c, `new Promise((done) => { const t0 = performance.now();
    const tick = () => { const v = ${VIEW}(${js(SOURCE)});
      const here = document.querySelector('.documents-pane .documents-name')?.textContent === ${js(name)} && v && v.state.doc.lineAt(v.state.selection.main.head).number === ${line};
      if (here) return done(performance.now() - window.__dbl);
      if (performance.now() - t0 > 15000) return done(null);
      requestAnimationFrame(tick); };
    tick(); })`);

  /** Double-clicks the middle of where `file`'s `line` is in the PDF, as the server's SyncTeX places it. */
  /** Where SyncTeX puts `file`'s `line`, as the server answers it. With no answer it prints the build's
   *  folder and the inputs its SyncTeX names, to say which link broke. */
  const placeOf = async (file, line) => {
    const box = await api.call("latex.syncToPdf", { ...paper, file, line });
    if (box) return box;
    const built = [...api.events].reverse().find((e) => e.event === "latex.compiled" && e.payload.state === "ok")?.payload;
    const folder = built?.pdfPath ? path.dirname(built.pdfPath) : null;
    const files = folder && fs.existsSync(folder) ? fs.readdirSync(folder) : null;
    const gz = files?.find((f) => f.endsWith(".synctex.gz"));
    const inputs = gz ? zlib.gunzipSync(fs.readFileSync(path.join(folder, gz))).toString("utf8").split("\n").filter((l) => l.startsWith("Input:")).slice(0, 12) : null;
    console.log("NO PLACE " + js({ file, real: fs.realpathSync(file), line, synctexPath: built?.synctexPath, folder, files, inputs }));
    throw new Error(`no place for ${path.basename(file)}:${line}`);
  };
  const doubleClick = async (file, line) => {
    const box = await placeOf(file, line);
    const point = `(() => { const r = document.querySelector('.latex-pdf-side .pdf-page[data-page="${box.page}"]').getBoundingClientRect();
      return { x: r.left + (${box.x} + ${box.w} / 2) / 612 * r.width, y: r.top + (${box.y} + ${box.h} / 2) / 792 * r.height }; })()`;
    // The point brought to the middle of the view first (Letter pages: 612 by 792 points).
    await evalIn(c, `(() => { const view = document.querySelector('.latex-pdf-side .pdf-view'); const v = view.getBoundingClientRect();
      view.scrollTop += ${point}.y - (v.top + v.height / 2); return true; })()`);
    await sleep(400);
    const p = await evalIn(c, point);
    for (const clickCount of [1, 2]) {
      await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x: p.x, y: p.y, button: "left", clickCount });
      await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: p.x, y: p.y, button: "left", clickCount });
    }
    return box;
  };
  const cmdJ = () => key(c, "j", { meta: true });
  const ringed = (tag) => until(async () => { const s = await jumpState(c); return s.ring?.inView ? s : null; }, 15000, tag).catch(stalled);

  try {
    const since0 = api.events.length;
    await api.call("latex.install", {});
    const ready = await until(() => api.events.slice(since0).find((e) => e.event === "latex.changed" && e.payload.state !== "installing"), 600000, "the install");
    check("the engine installed", ready.payload.state === "ready", ready.payload.state);

    await size(2400, 1200);
    await look("dark");
    await open();
    await pick(c, "Both");
    await upToDate();
    await timers();
    await focusAt(10);
    await sleep(400);
    const fresh = await jumpState(c);
    check("before any jump both hints show", fresh.hints.source && fresh.hints.pdf, fresh.hints);
    await paneShot(c, "hints-realm-dark");

    // 1. Double-click to the source, in the main file (the first reads SyncTeX), then again and again.
    for (const line of [NEAR, FAR, NEAR + 2, FAR - 2, NEAR + 4]) {
      await doubleClick(main, line);
      const ms = await caretTime("main", line);
      results.toSource.push(ms === null ? null : round(ms));
      check(`a double-click on line ${line}'s place puts the caret there`, ms !== null, { line, ms, state: ms === null ? await jumpState(c) : undefined });
    }
    const shown = await jumpState(c);
    check("the line jumped to is shown", shown.shown === NEAR + 4, shown);
    check("the PDF's hint goes after the first double-click, the source's stays", !shown.hints.pdf && shown.hints.source, shown.hints);
    await doubleClick(main, NEAR);
    await caretTime("main", NEAR);
    await paneShot(c, "4a-realm-dark");
    // And into the \input section.
    await doubleClick(data, DATA_LINE);
    const sectionMs = await caretTime("data", DATA_LINE);
    check("a double-click on the section's text opens the section with the caret on its line", sectionMs !== null, await jumpState(c));
    results.toSection = sectionMs === null ? null : round(sectionMs);
    await open();
    await upToDate();

    // 2. ⌘J from the source rings the caret's line where it is in the PDF.
    for (const line of [FAR, NEAR, FAR - 4, NEAR + 6, FAR - 2]) {
      await focusAt(line);
      await sleep(300);
      const box = await placeOf(main, line);
      await cmdJ();
      const s = await ringed(`the ring for line ${line}`);
      check(`⌘J on line ${line} rings its page in view`, s.ring.page === box.page, { s, box });
      await sleep(2600);
    }
    results.toPdf = await evalIn(c, `window.__jumps.filter(([k]) => k === 'ring').map(([, ms]) => Math.round(ms * 10) / 10)`);
    check("the source's hint goes after the first ⌘J", !(await jumpState(c)).hints.source);
    await focusAt(NEAR + 2);
    await cmdJ();
    await ringed("the ring for the picture");
    await paneShot(c, "4b-realm-dark");

    // 3. After a jump, scroll away and type: the recompile leaves the PDF where the reader left it.
    // Shorter for this, since beside the files column both pages fit the tall window and nothing scrolls.
    await size(2400, 700);
    await sleep(2600);
    await focusAt(FAR);
    await cmdJ();
    const far = await until(async () => { const s = await jumpState(c); return s.ring?.inView && s.ring.page === 1 ? s : null; }, 15000, "the far ring").catch(stalled);
    await sleep(1000);
    const left = await evalIn(c, `(() => { const v = document.querySelector('.latex-pdf-side .pdf-view'); v.dispatchEvent(new WheelEvent('wheel', { deltaY: -400 })); v.scrollTop = 120; v.dispatchEvent(new Event('scroll')); return Math.round(v.scrollTop); })()`);
    await sleep(3000);
    let since = api.events.length;
    await focusAt(NEAR);
    await typeText(c, " more");
    await until(() => api.events.slice(since).find((e) => e.event === "latex.compiled"), 60000, "the recompile").catch(stalled);
    await upToDate();
    await sleep(1500);
    const stayed = await jumpState(c);
    results.stayed = { ringAt: far.scrollTop, left, after: stayed.scrollTop };
    check("after a jump, a recompile leaves the PDF where the reader scrolled it, with no ring", left === 120 && Math.abs(stayed.scrollTop - left) <= 4 && !stayed.ring, results.stayed);

    // 4. A jump while the PDF is older than the text: two lines added above with a broken command, so
    // the compile fails and the last good PDF stays. Both ways carry the line over the two.
    since = api.events.length;
    await evalIn(c, `(() => { const v = ${VIEW}(${js(SOURCE)}); v.dispatch({ changes: { from: v.state.doc.line(5).from, insert: '\\\\nosuchcommand\\n% added\\n' } }); return true; })()`);
    await until(() => api.events.slice(since).find((e) => e.event === "latex.compiled" && e.payload.state === "failed"), 60000, "the failed compile").catch(stalled);
    await sleep(500);
    await doubleClick(main, FAR);
    const stale = await caretTime("main", FAR + 2);
    check("with the PDF older than the text, a double-click lands two lines further down", stale !== null, await jumpState(c));
    await focusAt(NEAR + 2);
    const old = await placeOf(main, NEAR);
    await cmdJ();
    const staleRing = await ringed("the ring with an old PDF");
    check("with the PDF older than the text, ⌘J rings where the line was compiled", staleRing.ring.page === old.page, { staleRing, old });
    fs.writeFileSync(main, GOOD);
    await upToDate();

    // 5. ⌘J from Source alone brings the PDF up; ⌘J outside the source is not taken.
    await sleep(2600);
    await pick(c, "Source");
    await until(async () => (await jumpState(c)).sides === "source", 10000, "source alone");
    await focusAt(FAR);
    await cmdJ();
    const up = await ringed("the ring from Source alone");
    check("⌘J from Source alone brings the PDF up beside it and rings the line", up.sides === "both", up);
    const outside = await evalIn(c, `(() => {
      const pdf = document.querySelector('.latex-pdf-side .pdf-view'); pdf.focus();
      let taken = null; const latex = document.querySelector('.latex-view');
      const spy = (e) => { taken = e.defaultPrevented; }; latex.addEventListener('keydown', spy);
      pdf.dispatchEvent(new KeyboardEvent('keydown', { key: 'j', code: 'KeyJ', metaKey: true, bubbles: true, cancelable: true }));
      latex.removeEventListener('keydown', spy); return { taken }; })()`);
    check("⌘J in the PDF is left to the window's keymap (the terminal)", outside.taken === false, outside);

    // 6. Pictures in the other looks, and the narrow pane.
    await look("light");
    await focusAt(NEAR + 2);
    await cmdJ();
    await ringed("the light ring");
    await paneShot(c, "4b-realm-light");
    await doubleClick(main, NEAR);
    await caretTime("main", NEAR);
    await paneShot(c, "4a-realm-light");
    await size(1280, 900);
    await until(() => evalIn(c, `document.querySelectorAll('.documents-modes[aria-label="View"] button').length === 2`), 10000, "the narrow switch");
    await pick(c, "Source");
    await focusAt(FAR);
    await cmdJ();
    await ringed("the narrow ring");
    await paneShot(c, "narrow-4b-realm-light");
    await doubleClick(main, NEAR);
    await caretTime("main", NEAR);
    await paneShot(c, "narrow-4a-realm-light");
    await size(2400, 1200);

    fs.mkdirSync(path.join(home, "themes"), { recursive: true });
    fs.writeFileSync(path.join(home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
    for (const [k, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme" })) await api.call("settings.set", { key: k, value });
    // The hints again for their pictures in these looks.
    await evalIn(c, `(localStorage.removeItem('realm.latex.jumpsMade'), true)`);
    await reload();
    await size(2400, 1200);
    await open();
    await pick(c, "Both");
    await upToDate();
    await timers();
    for (const [mode, label] of [["light", "one-light"], ["dark", "atomize"]]) {
      await look(mode);
      await focusAt(10);
      await sleep(400);
      if (label === "one-light") await paneShot(c, `hints-${label}`);
      await doubleClick(main, NEAR);
      await caretTime("main", NEAR);
      await paneShot(c, `4a-${label}`);
      await sleep(2600);
      await focusAt(NEAR + 2);
      await cmdJ();
      await ringed(`the ring in ${label}`);
      await paneShot(c, `4b-${label}`);
      await sleep(2600);
    }

    const errs = c.events.filter((e) => /^(ERROR|EXC)/.test(e) && !e.includes("Autofill"));
    check("no renderer errors", errs.length === 0, errs.slice(0, 6));
  } finally {
    const sum = (xs) => ({ first: xs[0] ?? null, later: xs.slice(1), laterMedian: round(median(xs.slice(1).filter((x) => x !== null))) });
    results.times = { doubleClickToCaret: sum(results.toSource), cmdJToRing: sum(results.toPdf) };
    console.log("TIMES " + js(results.times));
    console.log("RESULTS " + js(results));
    fs.writeFileSync(path.join(OUT, "results.json"), js(results, null, 2));
    await stop();
  }
  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
}

main().catch((e) => { console.error("FATAL", e.stack ?? e.message); process.exitCode = 1; })
  .finally(() => setTimeout(() => process.exit(process.exitCode ?? 0), 500));
