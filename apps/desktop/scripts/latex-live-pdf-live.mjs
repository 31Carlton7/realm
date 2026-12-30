/**
 * Live check for a .tex file's live PDF. Run after `pnpm build`:
 *   node apps/desktop/scripts/latex-live-pdf-live.mjs
 *
 * It DOWNLOADS the real pinned Tectonic (21.7 MB) and compiles with it, so it is meant for a GitHub
 * runner (live-check.yml), not a person's Mac. It boots the BUILT app on a scratch REALM_HOME with the
 * fake agent, installs the engine, opens a multi-page paper/main.tex beside its PDF, and checks:
 *   1. typing, then a pause, makes a new PDF, with one compile for the edit and none while typing
 *   2. ⌘S saves and compiles at once
 *   3. the PDF's page, scroll and zoom are kept over a swap, in the same viewer element, and no frame
 *      in between shows an empty PDF side
 *   4. a broken edit keeps the last good PDF and the head says so; mending it goes back to up to date
 *   5. the head's words: Saved · Updating the PDF…, Saved · PDF up to date, Showing the last good PDF
 *   6. pictures: wide Both in each state in Realm light and dark, One light and Atomize; narrow PDF.
 *      The head in every view at three widths (1280, the narrowest with Both, 2400): its state whole,
 *      More inside the pane, and Export a button where there is room for it and a row of More where not
 *   7. typing on 2,000 lines in Both while compiles run, against Source alone; edit to new PDF; frames
 *
 * Ports: LIVE_CDP_PORT (9481) and LIVE_SERVER_PORT (8999). Touches only its scratch dir. Pictures and
 * results go to LIVE_OUT.
 */
import { execFile } from "node:child_process";
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnLiveElectron, reapPort } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { latexStall, traceLatexRpc } from "./lib/latex-stall.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9481), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8999);
const OUT = process.env.LIVE_OUT ?? path.join(os.homedir(), ".cache", "realm-latex-live-pdf-live");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const js = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

const PAPER = String.raw`\documentclass{article}
\usepackage{amsmath}
\begin{document}
\section{The model}
Newton's law of cooling \cite{newton1701} says the rate at which an object loses heat is proportional to the difference between its temperature $T(t)$ and the temperature of the room $T_a$:
\begin{equation}
  \frac{dT}{dt} = -k\,\bigl(T - T_a\bigr), \qquad k > 0.
  \label{eq:newton}
\end{equation}
Separating variables in \eqref{eq:newton} and integrating from $0$ to $t$ gives
\begin{equation}
  T(t) = T_a + \bigl(T_0 - T_a\bigr)\,e^{-kt},
  \label{eq:solution}
\end{equation}
where $T_0$ is the temperature when the coffee is poured. % fitted in the next section
${Array.from({ length: 24 }, (_, i) => `\\section{Data ${i + 1}}\nThe cup cooled from $${90 - i}^\\circ$C over a quarter of an hour, and the fit of \\eqref{eq:solution} to these readings gives a rate close to the one before. ` + "We kept the room at the same temperature throughout, and read the thermometer every thirty seconds until the coffee was no warmer than the air. ".repeat(4)).join("\n\n")}
\end{document}
`;
/** About 2,000 lines of the same paper's prose and equations, for the typing timings. */
const LONG = Array.from({ length: 250 }, (_, i) => [
  `\\section{Part ${i + 1}}`,
  "Newton's law of cooling says the rate at which an object loses heat is proportional to the difference between its temperature $T(t)$ and the temperature of the room $T_a$.",
  "\\begin{equation}",
  `  \\frac{dT}{dt} = -k\\,\\bigl(T - T_a\\bigr), \\qquad k = ${(0.05 + i / 1000).toFixed(3)}.`,
  "\\end{equation}",
  "Separating variables and integrating from $0$ to $t$ gives the temperature at any later time. % a note",
  "",
  "",
].join("\n")).join("\n");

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
const p95 = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)] : null; };
const round = (x) => (x === null ? null : Math.round(x * 10) / 10);

async function boot() {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use, refusing to run`);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-latex-live-pdf-live-"));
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

/** The PDF side as the reader sees it: the viewer element, its pages, its scroll and its zoom. */
const pdfSide = (c) => evalIn(c, `(() => {
  const side = document.querySelector('.latex-pdf-side');
  const scroller = side && [...side.querySelectorAll('*')].find((el) => el.scrollHeight > el.clientHeight + 20 && getComputedStyle(el).overflowY !== 'visible');
  return {
    mark: side?.querySelector('.pdf-view')?.dataset.liveMark ?? null,
    pages: side?.querySelectorAll('.pdf-page').length ?? 0,
    scrollTop: scroller ? Math.round(scroller.scrollTop) : null,
    scrollMax: scroller ? scroller.scrollHeight - scroller.clientHeight : null,
    zoom: side?.querySelector('.pdf-page')?.getBoundingClientRect().width ?? null,
    alert: document.querySelector('.latex-view [role=alert]')?.textContent ?? null,
    state: document.querySelector('.documents-state')?.textContent ?? null,
    view: document.querySelector('.latex-view')?.dataset.view ?? null,
  };
})()`);

/* Every frame: whether the PDF side shows a viewer with pages, and the time since the last frame. A
   frame with no viewer or no page is an empty PDF side. */
const WATCH = `(() => {
  window.__frames = []; window.__pdfChanged = [];
  let last = performance.now();
  const tick = (now) => {
    const side = document.querySelector('.latex-pdf-side');
    window.__frames.push({ at: now, gap: now - last, pages: side ? side.querySelectorAll('.pdf-page').length : -1, viewer: !!side?.querySelector('.pdf-view') });
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  const side = document.querySelector('.latex-pdf-side');
  // PdfPage swaps in a fresh .pdf-canvas once a page of the new PDF is drawn.
  new MutationObserver((list) => {
    if (list.some((m) => [...m.addedNodes].some((n) => n.classList?.contains('pdf-canvas')))) window.__pdfChanged.push(performance.timeOrigin + performance.now());
  }).observe(side, { subtree: true, childList: true });
  return true; })()`;

/* The compile call as it leaves the window, for the parts of the typing timings: `held` never sends
   it (Both with no compile), `noswap` sends it under an id the window is not waiting for (real
   compiles, but the PDF is never swapped), a number sends it that many ms late. Null: as shipped. */
const PATCH = `(() => { if (window.__compileSends !== undefined) return true;
  window.__compileMode = null; window.__compileSends = 0;
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (d) {
    if (typeof d !== 'string' || !d.includes('"method":"latex.compile"')) return send.call(this, d);
    window.__compileSends++;
    const mode = window.__compileMode;
    if (mode === 'held') return;
    if (mode === 'noswap') { const m = JSON.parse(d); m.id = 'live-' + m.id; return send.call(this, JSON.stringify(m)); }
    if (typeof mode === 'number') { setTimeout(() => send.call(this, d), mode); return; }
    return send.call(this, d);
  };
  return true; })()`;

/** Every process's CPU, from ps, while `on()` says so: [ms, tectonic %, all %]. */
function cpuSampler() {
  const samples = [];
  let live = true;
  const tick = () => execFile("ps", ["-A", "-o", "pcpu=,comm="], (err, out) => {
    if (!err) {
      let tex = 0, all = 0;
      for (const line of out.split("\n")) { const m = line.trim().match(/^([\d.]+)\s+(.*)$/); if (!m) continue; all += Number(m[1]); if (/tectonic/.test(m[2])) tex += Number(m[1]); }
      samples.push([Date.now(), tex, all]);
    }
    if (live) setTimeout(tick, 250);
  });
  tick();
  return { between: (a, b) => samples.filter(([t]) => t >= a && t <= b), stop: () => { live = false; } };
}

/** Which work lands in the slow keys: trace events on the window's main thread and the CPU profile's
 *  functions, summed over the keys slower than `slowMs`. `zero` is a mark at a known performance.now. */
function attribute({ trace, profile, keys, zeroNow, slowMs = 50 }) {
  const zero = trace.find((e) => e.name === "live-zero");
  if (!zero) return { error: "no live-zero mark in the trace" };
  const offset = zero.ts / 1000 - zeroNow;
  const main = trace.find((e) => e.ph === "M" && e.name === "thread_name" && e.pid === zero.pid && e.args?.name === "CrRendererMain");
  const slow = keys.filter((k) => k.lat > slowMs).map((k) => [k.t0 + offset, k.t0 + k.lat + offset]);
  const all = keys.map((k) => [k.t0 + offset, k.t0 + k.lat + offset]);
  const overlap = (wins, a, b) => wins.reduce((sum, [x, y]) => sum + Math.max(0, Math.min(b, y) - Math.max(a, x)), 0);
  const byName = (wins) => {
    const sums = {};
    for (const e of trace) {
      if (e.ph !== "X" || e.pid !== zero.pid || (main && e.tid !== main.tid) || !e.dur) continue;
      const ms = overlap(wins, e.ts / 1000, (e.ts + e.dur) / 1000);
      if (ms > 0) sums[e.name] = (sums[e.name] ?? 0) + ms;
    }
    return Object.entries(sums).sort((a, b) => b[1] - a[1]).slice(0, 18).map(([n, ms]) => [n, Math.round(ms)]);
  };
  const out = { slowKeys: slow.length, keys: keys.length, slowMsTotal: Math.round(slow.reduce((s, [a, b]) => s + b - a, 0)), trace: { slow: byName(slow), all: byName(all) } };
  if (profile) {
    const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
    const parent = new Map();
    for (const n of profile.nodes) for (const ch of n.children ?? []) parent.set(ch, n.id);
    const label = (n) => `${n.callFrame.functionName || "(anon)"} ${n.callFrame.url.split("/").pop()}`.trim();
    const self = {}, incl = {};
    let t = profile.startTime;
    profile.samples.forEach((id, i) => {
      t += profile.timeDeltas[i];
      const ms = t / 1000;
      if (!slow.some(([a, b]) => ms >= a && ms <= b)) return;
      const n = nodes.get(id);
      self[label(n)] = (self[label(n)] ?? 0) + 1;
      const seen = new Set();
      for (let x = id; x !== undefined; x = parent.get(x)) { const l = nodes.get(x).callFrame.functionName; if (l && !seen.has(l)) { seen.add(l); incl[l] = (incl[l] ?? 0) + 1; } }
    });
    const top = (o, k) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, k);
    out.profile = { samplesInSlowKeys: Object.values(self).reduce((a, b) => a + b, 0), self: top(self, 20), inclusive: top(incl, 40) };
  }
  return out;
}

async function main() {
  const { c, api, space, home, window, stop } = await boot();
  const results = {};
  const dir = path.join(space.folderPath, "paper");
  const main = path.join(dir, "main.tex");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(main, PAPER);
  fs.writeFileSync(path.join(dir, "long.tex"), `\\documentclass{article}\n\\begin{document}\n${LONG}\n\\end{document}\n`);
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
  const stalled = async (e) => { console.log("PDF SIDE " + js(await pdfSide(c))); await latexStall(c, evalIn, api, { root: space.folderPath, view: `${VIEW}(${js(SOURCE)})` }); throw e; };
  const upToDate = () => until(async () => { const p = await pdfSide(c); return p.state?.endsWith("PDF up to date") && p.pages > 0 ? p : null; }, 120000, "up to date").catch(stalled);
  /* After a reload the pane sometimes mounts twice, and the unmount between drops the server's watches,
     which a mount does not put back (#1519). Opening the file again once it is up puts them back. */
  const settled = async () => { await upToDate(); await open(); };
  const compiled = (since) => api.events.slice(since).filter((e) => e.event === "latex.compiled");
  const focusAt = (line, file = SOURCE) => evalIn(c, `(() => { const v = ${VIEW}(${js(file)}); const at = v.state.doc.line(${line}).to; v.dispatch({ selection: { anchor: at } }); v.focus(); return true; })()`);
  try {
    const since0 = api.events.length;
    await api.call("latex.install", {});
    const ready = await until(() => api.events.slice(since0).find((e) => e.event === "latex.changed" && e.payload.state !== "installing"), 600000, "the install");
    check("the engine installed", ready.payload.state === "ready", ready.payload.state);

    await size(2400, 1200);
    await look("light");
    await open();
    const first = await upToDate();
    results.pages = first.pages;
    check("the paper is several pages", first.pages >= 3, first.pages);
    check("the head says Saved · PDF up to date", first.state === "Saved · PDF up to date", first.state);
    await paneShot(c, "wide-both-up-to-date-realm-light");

    // Zoom in and scroll to the middle of the second page, then mark the viewer.
    const mid = await evalIn(c, `(() => { const r = document.querySelector('.latex-pdf-side').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await c.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: mid.x, y: mid.y, deltaX: 0, deltaY: -40, modifiers: 2 });
    await sleep(1200);
    await evalIn(c, `(() => { const side = document.querySelector('.latex-pdf-side'); const s = [...side.querySelectorAll('*')].find((el) => el.scrollHeight > el.clientHeight + 20 && getComputedStyle(el).overflowY !== 'visible');
      s.scrollTop = Math.round(s.scrollHeight * 0.3); side.querySelector('.pdf-view').dataset.liveMark = 'kept'; return true; })()`);
    await sleep(800);
    const placed = await pdfSide(c);
    results.placed = placed;
    check("the wheel zoomed the PDF in", placed.zoom > first.zoom, { before: first.zoom, after: placed.zoom });
    await evalIn(c, WATCH);

    // 1. Type, pause: one compile, after the pause, none while typing.
    let since = api.events.length;
    await focusAt(5);
    const typeStart = Date.now();
    for (const ch of " Typed here.") { await key(c, ch); await sleep(60); }
    const lastKey = Date.now();
    const duringTyping = compiled(since).filter((e) => e.at <= lastKey).length;
    check("no compile while typing", duringTyping === 0, duringTyping);
    const firstCompiled = await until(() => compiled(since)[0], 30000, "the compile after the pause");
    const afterPause = await upToDate();
    // The head says up to date when the compile answers; the page is drawn after the viewer reads the file.
    const drawnAt = await until(() => evalIn(c, `window.__pdfChanged.find((t) => t >= ${firstCompiled.at - 50}) ?? null`), 10000, "the new PDF drawn").catch(() => null);
    results.typePause = { typingMs: lastKey - typeStart, keyToCompiledMs: firstCompiled.at - lastKey, keyToPdfChangedMs: drawnAt === null ? null : Math.round(drawnAt - lastKey) };
    check("the pause makes a new PDF from what was typed", fs.readFileSync(main, "utf8").includes("Typed here.") && firstCompiled.payload.state === "ok", results.typePause);
    check("the compile comes after a pause, not at once", firstCompiled.at - lastKey >= 500, firstCompiled.at - lastKey);
    await sleep(2500);
    check("one compile for the edit", compiled(since).length === 1, compiled(since).length);
    check("the same viewer, page, scroll and zoom after the swap", afterPause.mark === "kept" && afterPause.zoom === placed.zoom && Math.abs(afterPause.scrollTop - placed.scrollTop) <= 4,
      { was: placed, now: afterPause });
    const frames = await evalIn(c, `window.__frames.filter((f) => f.at > ${0}).map((f) => [Math.round(f.gap), f.pages, f.viewer ? 1 : 0])`);
    const empty = frames.filter(([, pages, viewer]) => pages <= 0 || !viewer).length;
    const gaps = frames.map(([g]) => g).slice(1);
    results.swapFrames = { frames: frames.length, empty, maxGapMs: Math.max(...gaps), over50ms: gaps.filter((g) => g > 50).length };
    check("no frame showed an empty PDF side", empty === 0, results.swapFrames);

    // 2. ⌘S compiles at once. The compile call leaves the window 2 s late, so the picture is taken
    // while the head says Updating.
    await evalIn(c, PATCH);
    since = api.events.length;
    await focusAt(5);
    await key(c, "x");
    await evalIn(c, `(window.__compileMode = 2000, true)`);
    await key(c, "s", { meta: true });
    const updating = await until(async () => { const p = await pdfSide(c); return p.state === "Saved · Updating the PDF…" ? p : null; }, 1500, "updating");
    check("the head says Saved · Updating the PDF… while the compile runs, over the last PDF", updating.pages > 0, updating.state);
    await paneShot(c, "wide-both-updating-realm-light");
    await evalIn(c, `(window.__compileMode = null, true)`);
    await upToDate();
    await sleep(1500);
    since = api.events.length;
    await focusAt(5);
    await key(c, "x");
    const saveAt = Date.now();
    await key(c, "s", { meta: true });
    const saveCompiled = await until(() => compiled(since)[0], 30000, "the ⌘S compile");
    results.cmdS = { saveToCompiledMs: saveCompiled.at - saveAt, durationMs: saveCompiled.payload.durationMs };
    check("⌘S compiles at once, before the pause would", saveCompiled.at - saveAt - saveCompiled.payload.durationMs < 500, results.cmdS);
    await upToDate();
    await sleep(2000);
    check("one compile for ⌘S", compiled(since).length === 1, compiled(since).length);

    // 3+4. Broken on disk (another app's edit): the last good PDF stays, and the head says so.
    const good = fs.readFileSync(main, "utf8");
    await evalIn(c, `(window.__frames = [], true)`);
    since = api.events.length;
    fs.writeFileSync(main, good.replace("\\frac{dT}{dt}", "\\fracc{dT}{dt}"));
    const broken = await until(async () => { const p = await pdfSide(c); return p.alert && !p.state.includes("Updating") ? p : null; }, 60000, "the error");
    check("a broken edit keeps the last good PDF in the same viewer", broken.pages > 0 && broken.mark === "kept" && broken.view === "both", broken);
    check("the head says Showing the last good PDF", broken.state === "Showing the last good PDF", broken.state);
    check("the PDF keeps its place under the error", Math.abs(broken.scrollTop - placed.scrollTop) <= 4 && broken.zoom === placed.zoom, broken);
    await paneShot(c, "wide-both-last-good-realm-light");
    fs.writeFileSync(main, good);
    const mended = await upToDate();
    check("mending it goes back to up to date, with no error", !mended.alert && mended.mark === "kept", mended);
    check("one compile each for the break and the mend", compiled(since).length === 2, compiled(since).map((e) => e.payload.state));
    const brokenFrames = await evalIn(c, `window.__frames.filter((f) => f.pages <= 0 || !f.viewer).length`);
    check("no empty PDF side through the break and the mend", brokenFrames === 0, brokenFrames);

    // 7. Typing on 2,000 lines, in four parts taken in turn on the same runner: Source alone; Both
    // with no compile (the call held in the window); Both with real compiles but no PDF swap; Both as
    // shipped. Keys in fours with a 700 ms rest between, so the pause's save and compile land while the
    // next keys go in, and a 2.5 s rest at the end of a run, so the last compile finishes.
    await evalIn(c, PATCH);
    await evalIn(c, `(() => {
      window.__lat = [];
      addEventListener('keydown', (e) => {
        if (e.metaKey) return;
        const t0 = e.timeStamp;
        requestAnimationFrame(() => { const ch = new MessageChannel(); ch.port1.onmessage = () => window.__lat.push({ t0, lat: performance.now() - t0 }); ch.port2.postMessage(0); });
      }, true);
      return true; })()`);
    const KEYS = 40, RUNS = 5;
    const PARTS = ["source", "held", "noswap", "both"];
    const runs = Object.fromEntries(PARTS.map((p) => [p, []]));
    const work = Object.fromEntries(PARTS.map((p) => [p, { sends: 0, compiled: 0, runsWithTectonic: 0, tectonicCpu: [], allCpu: [] }]));
    const cpu = cpuSampler();
    const longFile = path.join(dir, "long.tex");
    await open(longFile);
    await until(() => evalIn(c, `!!${VIEW}(${js(SOURCE)})`), 20000, "the long source");
    results.longLines = await evalIn(c, `${VIEW}(${js(SOURCE)}).state.doc.lines`);
    const measure = async (part, profiled = false) => {
      await evalIn(c, `(window.__compileMode = null, true)`);
      // By way of Source: a compile held or ignored by the part before is only asked for again when the
      // PDF side comes back.
      await pick(c, "Source");
      if (part !== "source") await pick(c, "Both");
      if (part !== "source") await until(async () => { const p = await pdfSide(c); return p.pages > 0 && p.state === "Saved · PDF up to date" ? p : null; }, 60000, "the long PDF").catch(async (e) => {
        console.log(`STUCK before ${part} ` + js({ side: await pdfSide(c), conflict: await evalIn(c, `document.querySelector('.documents-pane [role=alert]')?.textContent ?? null`), compiles: api.events.filter((x) => x.event === "latex.compiled").slice(-4).map((x) => [x.payload.main, x.payload.state, x.payload.errors?.[0]?.plainMessage]) }));
        await paneShot(c, "stuck");
        throw e;
      });
      await evalIn(c, `(() => { const v = ${VIEW}(${js(SOURCE)}); const at = v.state.doc.line(1002).to; v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); return true; })()`);
      await sleep(800);
      await evalIn(c, `(window.__compileMode = ${js(part === "held" || part === "noswap" ? part : null)}, window.__lat = [], window.__sends0 = window.__compileSends, true)`);
      const s0 = api.events.length, t0 = Date.now();
      let zeroNow = null;
      if (profiled) {
        await c.send("Profiler.enable");
        await c.send("Profiler.setSamplingInterval", { interval: 200 });
        await c.send("Tracing.start", { transferMode: "ReturnAsStream", traceConfig: { includedCategories: ["devtools.timeline", "disabled-by-default-devtools.timeline", "blink.user_timing", "v8", "blink"] } });
        await c.send("Profiler.start");
        zeroNow = await evalIn(c, `(() => { performance.mark('live-zero'); return performance.getEntriesByName('live-zero').pop().startTime; })()`);
      }
      for (let i = 0; i < KEYS; i++) { await key(c, "abcdefghij"[i % 10]); await sleep(i % 4 === 3 ? 700 : 35); }
      const t1 = Date.now();
      await sleep(2500);
      const keys = await evalIn(c, `window.__lat`);
      let profile = null, trace = null;
      if (profiled) {
        ({ profile } = await c.send("Profiler.stop"));
        const done = new Promise((r) => c.on("Tracing.tracingComplete", r));
        await c.send("Tracing.end");
        const { stream } = await done;
        let text = "";
        for (;;) { const chunk = await c.send("IO.read", { handle: stream, size: 1 << 20 }); text += chunk.base64Encoded ? Buffer.from(chunk.data, "base64").toString() : chunk.data; if (chunk.eof) break; }
        await c.send("IO.close", { handle: stream });
        trace = JSON.parse(text);
        trace = Array.isArray(trace) ? trace : trace.traceEvents;
        return { keys, profile, trace, zeroNow };
      }
      const w = work[part];
      w.sends += (await evalIn(c, `window.__compileSends - window.__sends0`));
      w.compiled += compiled(s0).length;
      const during = cpu.between(t0, t1);
      if (during.some(([, tex]) => tex > 0)) w.runsWithTectonic++;
      w.tectonicCpu.push(round(during.reduce((s, [, tex]) => s + tex, 0) / Math.max(1, during.length)));
      w.allCpu.push(round(during.reduce((s, [, , all]) => s + all, 0) / Math.max(1, during.length)));
      runs[part].push(keys.map((k) => k.lat));
      return null;
    };
    // Each run takes the four parts in a different order, so no part always follows the same one.
    for (let r = 0; r < RUNS; r++) {
      for (let i = 0; i < PARTS.length; i++) await measure(PARTS[(i + r) % PARTS.length]);
      console.log(`ROUND ${r + 1} ` + js(Object.fromEntries(PARTS.map((p) => [p, { median: round(median(runs[p][r])), p95: round(p95(runs[p][r])) }]))));
    }
    const sum = (xss) => { const all = xss.flat(); return { keys: all.length, median: round(median(all)), p95: round(p95(all)), runMedians: xss.map((xs) => round(median(xs))), runP95s: xss.map((xs) => round(p95(xs))) }; };
    results.typing = { lines: results.longLines, ...Object.fromEntries(PARTS.map((p) => [p, { ...sum(runs[p]), ...work[p] }])) };
    console.log("TYPING " + js(results.typing));
    check("each run measured every key", PARTS.every((p) => runs[p].every((xs) => xs.length === KEYS)));
    // A compile superseded by the next edit is stopped and answers nothing, so finished compiles
    // undercount; Tectonic seen running while the keys went in is what shows they overlapped.
    check("compiles ran while typing in Both, in every run", work.both.runsWithTectonic === RUNS && work.both.sends >= RUNS,
      { runsWithTectonic: work.both.runsWithTectonic, sends: work.both.sends, finished: work.both.compiled });
    check("no compile ran in the held part", work.held.compiled === 0 && work.held.runsWithTectonic === 0, work.held);

    // One more Both as shipped, under a CPU profile and a trace, not counted above.
    try {
      const prof = await measure("both", true);
      results.attribution = attribute(prof);
      results.attribution.keys = { median: round(median(prof.keys.map((k) => k.lat))), p95: round(p95(prof.keys.map((k) => k.lat))) };
      console.log("ATTRIBUTION " + js(results.attribution));
      fs.writeFileSync(path.join(OUT, "both.cpuprofile"), js(prof.profile));
    } catch (e) { console.log("ATTRIBUTION failed " + e.message); }
    cpu.stop();

    // The seed copy a new project's first compile makes on the server's thread (compile.ts).
    const seed = path.join(home, "latex", "seed", "cache");
    if (fs.existsSync(seed)) {
      const copies = [];
      for (let i = 0; i < 3; i++) {
        const to = path.join(home, "latex", `seed-copy-${i}`);
        const t = performance.now();
        fs.cpSync(seed, to, { recursive: true, mode: fs.constants.COPYFILE_FICLONE });
        copies.push(round(performance.now() - t));
      }
      results.seedCopyMs = copies;
      console.log("SEED COPY ms " + js(copies));
    }

    // 6. Pictures.
    const states = async (label) => {
      await upToDate();
      await paneShot(c, `wide-both-up-to-date-${label}`);
      // A new comment each time, so the file never comes back to a hash it had before.
      fs.writeFileSync(main, `${good.replace("\\frac{dT}{dt}", "\\fracc{dT}{dt}")}% ${label}\n`);
      await until(async () => (await pdfSide(c)).alert, 60000, `the error in ${label}`).catch(stalled);
      await paneShot(c, `wide-both-last-good-${label}`);
      fs.writeFileSync(main, good);
      await upToDate();
    };
    await open();
    await pick(c, "Both");
    await look("dark");
    await states("realm-dark");
    await size(1280, 900);
    // Picked before the narrow switch is in, PDF would be the wide pane's choice too.
    await until(() => evalIn(c, `document.querySelectorAll('.documents-modes[aria-label="View"] button').length === 2`), 10000, "the narrow switch");
    await pick(c, "PDF");
    await upToDate();
    const bar = () => evalIn(c, `(() => { const right = (s) => document.querySelector(s)?.getBoundingClientRect().right; const state = document.querySelector('.documents-state');
      return { pane: right('.documents-pane'), more: right('.documents-head .documents-more'), state: state?.textContent, cut: state ? state.scrollWidth - state.clientWidth : null }; })()`);
    const short = await bar();
    check("a narrow pane keeps More inside its bar and the state whole", short.more <= short.pane && short.cut === 0, short);
    // The head in every view it offers, at the 1280 window, the narrowest with Both and a wide one.
    const headParts = () => evalIn(c, `(() => { const w = (el) => el ? Math.round(el.getBoundingClientRect().width * 10) / 10 : null;
      const h = document.querySelector('.documents-head'); const state = h.querySelector('.documents-state');
      return { pane: Math.round(document.querySelector('.documents-pane').getBoundingClientRect().right), more: Math.round(h.querySelector('.documents-more').getBoundingClientRect().right),
        head: w(h), crumb: w(h.querySelector('.documents-crumb')), name: w(h.querySelector('.documents-name')), state: state?.textContent, stateW: w(state),
        cut: state ? state.scrollWidth - state.clientWidth : null, end: w(h.querySelector('.documents-end')), tools: w(h.querySelector('.documents-head-tools')),
        exportButton: !!h.querySelector('.latex-export'), views: h.querySelectorAll('.documents-modes[aria-label="View"] button').length }; })()`);
    const moreRows = async () => {
      await evalIn(c, `(document.querySelector('.documents-head .documents-more').click(), true)`);
      const rows = await until(() => evalIn(c, `(() => { const r = [...document.querySelectorAll('[role=menuitem]')].map((x) => x.textContent.trim()); return r.length ? r : null; })()`), 5000, "More's rows").catch(() => []);
      await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await sleep(300);
      return rows;
    };
    results.head = {};
    // The narrowest window whose pane offers Both, found by widening 10 px at a time.
    let bothFrom = 1290;
    for (; bothFrom < 2400; bothFrom += 10) {
      await size(bothFrom, 900);
      await sleep(120);
      if ((await headParts()).views === 3) break;
    }
    results.bothFromWindow = bothFrom;
    for (const [w, label] of [[1280, "narrow"], [bothFrom, "narrowest-both"], [2400, "wide"]]) {
      await size(w, 900);
      const views = await until(async () => { const n = (await headParts()).views; return n === (w === 1280 ? 2 : 3) ? n : null; }, 10000, `the ${label} switch`).catch(stalled);
      for (const view of views === 3 ? ["Source", "Both", "PDF"] : ["Source", "PDF"]) {
        await pick(c, view);
        if (view === "Source") await until(async () => ((await headParts()).state === "Saved" ? true : null), 10000, "Saved in Source").catch(stalled);
        else await upToDate();
        await sleep(400);
        const at = await headParts();
        const rows = await moreRows();
        results.head[`${label}-${view}`] = { ...at, folded: rows.includes("Export…") };
        check(`the ${label} head in ${view} keeps the state whole and More inside the pane`, at.cut === 0 && at.more <= at.pane, at);
        check(`the ${label} head in ${view} has Export ${views === 3 ? "as a button" : "in More"}`, views === 3 ? at.exportButton && !rows.includes("Export…") : !at.exportButton && rows.includes("Export…"), { exportButton: at.exportButton, rows });
        if (view === "PDF") await paneShot(c, `head-${label}-pdf-realm-dark`);
      }
    }
    // The loop ends in PDF, and the wide pane's later parts type into the source.
    await pick(c, "Both");
    await size(1280, 900);
    await pick(c, "PDF");
    await upToDate();
    const longName = path.join(path.dirname(main), "the cooling of coffee in a paper cup.tex");
    fs.writeFileSync(longName, good);
    await open(longName);
    await upToDate();
    const long = await bar();
    check("a long file name keeps More inside the bar too", long.more <= long.pane, long);
    await paneShot(c, "narrow-long-name-realm-dark");
    await open();
    await upToDate();
    await paneShot(c, "narrow-pdf-realm-dark");
    await look("light");
    await paneShot(c, "narrow-pdf-realm-light");
    await size(2400, 1200);
    fs.mkdirSync(path.join(home, "themes"), { recursive: true });
    fs.writeFileSync(path.join(home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
    for (const [k, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme" })) await api.call("settings.set", { key: k, value });
    await reload();
    await size(2400, 1200);
    await open();
    await settled();
    for (const [mode, label] of [["light", "one-light"], ["dark", "atomize"]]) { await look(mode); await states(label); }
    for (const [k, value] of Object.entries({ "ui.themeName.light": "codex", "ui.themeName.dark": "realm", "ui.theme": "light" })) await api.call("settings.set", { key: k, value });
    await reload();
    await size(2400, 1200);
    await look("light");

    // 7. A section shows its paper: main.tex pulls in two sections, named from main.tex's folder.
    const split = path.join(space.folderPath, "split");
    fs.mkdirSync(path.join(split, "sections"), { recursive: true });
    const splitMain = path.join(split, "main.tex");
    const model = path.join(split, "sections", "model.tex");
    fs.writeFileSync(splitMain, "\\documentclass{article}\n\\begin{document}\n\\input{sections/intro}\n\\input{sections/model.tex}\n\\end{document}\n");
    fs.writeFileSync(path.join(split, "sections", "intro.tex"), "\\section{Introduction}\nCoffee left on the desk cools towards the room.\n");
    fs.writeFileSync(model, "\\section{The model}\nNewton's law of cooling says the rate is proportional to the difference.\n");
    const paperDone = (e) => e.payload.main.endsWith("/split/main.tex");
    since = api.events.length;
    await open(model);
    const sectionShown = await upToDate();
    const sectionCompiles = compiled(since).filter((e) => e.payload.main.includes("/split/"));
    check("opening a section compiles its paper, never the section alone",
      sectionCompiles.length > 0 && sectionCompiles.every(paperDone) && sectionCompiles.at(-1).payload.state === "ok" && !sectionShown.alert,
      sectionCompiles.map((e) => [e.payload.main, e.payload.state]));
    await evalIn(c, `(() => { document.querySelector('.latex-pdf-side .pdf-view').dataset.liveMark = 'paper'; return true; })()`);
    await evalIn(c, WATCH);
    await paneShot(c, "section-beside-paper-realm-light");
    await look("dark");
    await paneShot(c, "section-beside-paper-realm-dark");
    await look("light");

    since = api.events.length;
    const typedAt = Date.now() - 50;
    await focusAt(2);
    await typeText(c, " It cools fastest at first.");
    const edited = await until(() => compiled(since).find(paperDone), 30000, "the paper's compile after the section's edit");
    await upToDate();
    const redrawn = await until(() => evalIn(c, `window.__pdfChanged.some((t) => t >= ${typedAt})`), 10000, "the paper redrawn").catch(() => false);
    check("editing the section remakes the paper in the same viewer",
      edited.payload.state === "ok" && fs.readFileSync(model, "utf8").includes("fastest at first") && redrawn && (await pdfSide(c)).mark === "paper",
      { state: edited.payload.state, redrawn, mark: (await pdfSide(c)).mark });
    await sleep(2000);
    check("one compile of the paper for the edit", compiled(since).filter(paperDone).length === 1, compiled(since).map((e) => e.payload.main));

    await evalIn(c, `(window.__frames = [], true)`);
    await open(splitMain);
    await upToDate();
    const onMain = await pdfSide(c);
    await open(model);
    await upToDate();
    const backOnSection = await pdfSide(c);
    const switchEmpty = await evalIn(c, `window.__frames.filter((f) => f.pages <= 0 || !f.viewer).length`);
    check("main.tex and its section keep one viewer, never blank, between them",
      onMain.mark === "paper" && backOnSection.mark === "paper" && switchEmpty === 0, { onMain: onMain.mark, back: backOnSection.mark, switchEmpty });

    const errs = c.events.filter((e) => /^(ERROR|EXC)/.test(e) && !e.includes("Autofill"));
    check("no renderer errors", errs.length === 0, errs.slice(0, 6));
  } finally {
    console.log("RESULTS " + js(results));
    fs.writeFileSync(path.join(OUT, "results.json"), js(results, null, 2));
    await stop();
  }
  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
}

main().catch((e) => { console.error("FATAL", e.stack ?? e.message); process.exitCode = 1; })
  .finally(() => setTimeout(() => process.exit(process.exitCode ?? 0), 500));
