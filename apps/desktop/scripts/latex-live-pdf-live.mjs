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
 *   6. pictures: wide Both in each state in Realm light and dark, One light and Atomize; narrow PDF
 *   7. typing on 2,000 lines in Both while compiles run, against Source alone; edit to new PDF; frames
 *
 * Ports: LIVE_CDP_PORT (9481) and LIVE_SERVER_PORT (8999). Touches only its scratch dir. Pictures and
 * results go to LIVE_OUT.
 */
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnLiveElectron, reapPort } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";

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
  const pending = new Map(), events = [];
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result); return; }
    if (m.method === "Runtime.exceptionThrown") events.push("EXC " + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 300));
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") events.push("ERROR " + m.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300));
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  const ready = new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  return { ready, send, close: () => ws.close(), events };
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
const SOURCE = ".latex-split > .latex-side:first-child .cm-content";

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
  new MutationObserver(() => window.__pdfChanged.push(performance.timeOrigin + performance.now())).observe(side, { subtree: true, childList: true, attributes: true, attributeFilter: ['src', 'width', 'height'] });
  return true; })()`;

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
  const upToDate = () => until(async () => { const p = await pdfSide(c); return p.state === "Saved · PDF up to date" && p.pages > 0 ? p : null; }, 120000, "up to date");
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
    const drawnAt = await evalIn(c, `window.__pdfChanged.filter((t) => t >= ${firstCompiled.at}).shift() ?? null`);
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

    // 2. ⌘S compiles at once.
    since = api.events.length;
    await focusAt(5);
    await key(c, "x");
    const saveAt = Date.now();
    await key(c, "s", { meta: true });
    await sleep(150);
    await paneShot(c, "wide-both-updating-realm-light");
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
    const broken = await until(async () => { const p = await pdfSide(c); return p.alert ? p : null; }, 60000, "the error");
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

    // 6. Pictures.
    const states = async (label) => {
      await upToDate();
      await paneShot(c, `wide-both-up-to-date-${label}`);
      fs.writeFileSync(main, good.replace("\\frac{dT}{dt}", "\\fracc{dT}{dt}"));
      await until(async () => (await pdfSide(c)).alert, 60000, "the error");
      await paneShot(c, `wide-both-last-good-${label}`);
      fs.writeFileSync(main, good);
      await upToDate();
    };
    await look("dark");
    await states("realm-dark");
    await size(1280, 900);
    await pick(c, "PDF");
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
    for (const [mode, label] of [["light", "one-light"], ["dark", "atomize"]]) { await look(mode); await states(label); }
    for (const [k, value] of Object.entries({ "ui.themeName.light": "codex", "ui.themeName.dark": "realm", "ui.theme": "light" })) await api.call("settings.set", { key: k, value });
    await reload();
    await size(2400, 1200);
    await look("light");

    // 7. Typing on 2,000 lines: in Both while its compiles run, against Source alone. Keys in fours
    // with a 700 ms rest between, so the pause's save and compile land while the next keys go in.
    await evalIn(c, `(() => {
      window.__lat = [];
      addEventListener('keydown', (e) => {
        if (e.metaKey) return;
        const t0 = e.timeStamp;
        requestAnimationFrame(() => { const ch = new MessageChannel(); ch.port1.onmessage = () => window.__lat.push(performance.now() - t0); ch.port2.postMessage(0); });
      }, true);
      return true; })()`);
    const KEYS = 40, RUNS = 5;
    const runs = { both: [], source: [] };
    let compilesDuringBoth = 0;
    const longFile = path.join(dir, "long.tex");
    await open(longFile);
    await until(() => evalIn(c, `!!${VIEW}(${js(SOURCE)})`), 20000, "the long source");
    results.longLines = await evalIn(c, `${VIEW}(${js(SOURCE)}).state.doc.lines`);
    const measure = async (which) => {
      await pick(c, which === "both" ? "Both" : "Source");
      if (which === "both") await until(async () => (await pdfSide(c)).pages > 0, 120000, "the long PDF");
      await evalIn(c, `(() => { const v = ${VIEW}(${js(SOURCE)}); const at = v.state.doc.line(1002).to; v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); return true; })()`);
      await sleep(800);
      await evalIn(c, `(window.__lat = [], true)`);
      const s0 = api.events.length;
      for (let i = 0; i < KEYS; i++) { await key(c, "abcdefghij"[i % 10]); await sleep(i % 4 === 3 ? 700 : 35); }
      await sleep(300);
      if (which === "both") compilesDuringBoth += compiled(s0).length;
      runs[which].push(await evalIn(c, `window.__lat`));
    };
    for (let r = 0; r < RUNS; r++) for (const which of r % 2 ? ["source", "both"] : ["both", "source"]) await measure(which);
    const sum = (xss) => { const all = xss.flat(); return { keys: all.length, median: round(median(all)), p95: round(p95(all)), runMedians: xss.map((xs) => round(median(xs))) }; };
    results.typing = { lines: results.longLines, both: sum(runs.both), source: sum(runs.source), compilesDuringBoth };
    console.log("TYPING " + js(results.typing));
    check("each run measured every key", [...runs.both, ...runs.source].every((xs) => xs.length === KEYS));
    check("compiles ran while typing in Both", compilesDuringBoth >= RUNS, compilesDuringBoth);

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
