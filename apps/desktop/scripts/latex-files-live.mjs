/**
 * Live check for the LaTeX files and outline column and New LaTeX document (slice 7). Run after
 * `pnpm build`:
 *   node apps/desktop/scripts/latex-files-live.mjs
 *
 * It DOWNLOADS the real pinned Tectonic and compiles with it, so it is meant for a GitHub runner
 * (live-check.yml), not a person's Mac. It boots the BUILT app on a scratch REALM_HOME with the fake
 * agent, installs the engine, opens the sample paper's section and checks:
 *   1. the column lists the paper's files as mockup 5a does, marks the open file, and the outline
 *      numbers the paper across its files and marks the caret's heading
 *   2. a file row opens that file, an outline row opens its file at its line
 *   3. a heading typed shows in the outline after a pause, with no call to the server per keystroke
 *   4. the head's switch shuts and opens the column; in a narrow pane it floats and goes once used
 *   5. New LaTeX document, from the column and from the New menu: the template written into a new
 *      folder, opened, and compiled with no errors, for every template; a taken name is never written over
 *   6. typing in a 2,000-line source with the column open and shut, paired runs, keypress to next frame
 *   7. pictures: 5a and 5b in Realm dark and light, One light and Atomize, and the narrow pane
 *
 * Needs the wiring (the head's switch and the New menu's LaTeX row) that tmp/speed-latex-files-wired
 * adds. Ports: LIVE_CDP_PORT (9485) and LIVE_SERVER_PORT (9003). Touches only its scratch dir.
 * Pictures and results go to LIVE_OUT.
 */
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
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9485), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 9003);
const OUT = process.env.LIVE_OUT ?? path.join(os.homedir(), ".cache", "realm-latex-files-live");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const js = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
const SAMPLE = path.join(repoRoot, "apps/server/src/latex/fixtures/sample");
const TEMPLATES = ["blank", "homework", "paper", "lab", "letter", "slides"];
/** About 2,000 lines, a section every eight, for the typing timings. */
const LONG = ["\\documentclass{article}", "\\begin{document}", ...Array.from({ length: 250 }, (_, i) => [
  `\\section{Part ${i + 1}}`,
  "Newton's law of cooling says the rate at which an object loses heat is proportional to the difference between its temperature $T(t)$ and the temperature of the room $T_a$.",
  "", "\\begin{equation}", "  \\frac{dT}{dt} = -k\\,(T - T_a)", "\\end{equation}", "Separating the variables and integrating gives the curve the readings follow.", "",
]).flat(), "\\end{document}", ""].join("\n");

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
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-latex-files-live-"));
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


/** The whole window, for the dialog, which stands over the pane and past it. */
async function windowShot(c, name) {
  await sleep(500);
  const r = await c.send("Page.captureScreenshot", { format: "png" });
  const p = path.join(OUT, `${name}.png`);
  fs.writeFileSync(p, Buffer.from(r.data, "base64"));
  console.log("SCREENSHOT " + p);
}

const p95 = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.ceil(s.length * 0.95) - 1)] : null; };

/** What the column shows: its rows as text, which are marked, whether it floats, and the head's switch. */
const column = (c) => evalIn(c, `(() => {
  const nav = document.querySelector('.documents-pane nav.latex-files');
  const rows = (sel) => [...(nav?.querySelectorAll(sel) ?? [])];
  const text = (b) => b.textContent.trim();
  const v = ${VIEW}(${js(SOURCE)});
  return {
    open: !!nav,
    floating: nav?.hasAttribute('data-floating') ?? null,
    width: nav ? Math.round(nav.getBoundingClientRect().width) : null,
    viewWidth: Math.round(document.querySelector('.latex-view')?.getBoundingClientRect().width ?? 0),
    files: rows('ul[aria-labelledby="latex-files-files"] .latex-files-row').map(text),
    outline: rows('.latex-files-sec').map(text),
    openFile: rows('[aria-current="page"]').map(text),
    here: rows('[aria-current="location"]').map(text),
    toggle: document.querySelector('.documents-head .latex-files-toggle')?.getAttribute('aria-pressed') ?? null,
    file: document.querySelector('.documents-pane .documents-name')?.textContent ?? null,
    caretLine: v ? v.state.doc.lineAt(v.state.selection.main.head).number : null,
    state: document.querySelector('.documents-state')?.textContent ?? null,
  };
})()`);

/** Clicks the column's row whose text starts with `label`. */
const row = (c, label) => evalIn(c, `(() => {
  const b = [...document.querySelectorAll('.documents-pane nav.latex-files .latex-files-row')].find((x) => x.textContent.trim().startsWith(${js(label)}));
  if (!b) return false; b.click(); return true; })()`);

async function main() {
  const { c, api, space, home, window, stop } = await boot();
  const results = {};
  const dir = path.join(space.folderPath, "coffee-cooling");
  fs.cpSync(SAMPLE, dir, { recursive: true });
  const model = path.join(dir, "sections", "model.tex");
  const long = path.join(space.folderPath, "long", "long.tex");
  fs.mkdirSync(path.dirname(long), { recursive: true });
  fs.writeFileSync(long, LONG);
  const size = (width, height) => c.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  let documentsId = null;
  const open = async (file) => {
    const opened = await api.call("documents.openPath", { spaceId: space.id, path: file });
    documentsId = opened.documentsId;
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
  // Every latex.paperFiles the window sends, counted in the page.
  const COUNT = `(() => { if (window.__paperFiles !== undefined) return true; window.__paperFiles = 0; const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (f) { try { if (JSON.parse(f).method === 'latex.paperFiles') window.__paperFiles++; } catch {} return send.call(this, f); }; return true; })()`;
  await c.send("Page.addScriptToEvaluateOnNewDocument", { source: COUNT });
  await evalIn(c, COUNT);
  const stalled = async (e) => { console.log("STATE " + js(await column(c))); await latexStall(c, evalIn, api, { root: space.folderPath, view: `${VIEW}(${js(SOURCE)})` }); throw e; };
  const upToDate = (tag = "up to date") => until(async () => { const s = await column(c); return s.state?.endsWith("PDF up to date") ? s : null; }, 180000, tag).catch(stalled);
  const focusAt = (line) => evalIn(c, `(() => { const v = ${VIEW}(${js(SOURCE)}); const at = v.state.doc.line(${line}).from; v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); return true; })()`);
  const columnIs = (want, tag) => until(async () => { const s = await column(c); return want(s) ? s : null; }, 15000, tag).catch(stalled);

  try {
    const since0 = api.events.length;
    await api.call("latex.install", {});
    const ready = await until(() => api.events.slice(since0).find((e) => e.event === "latex.changed" && e.payload.state !== "installing"), 600000, "the install");
    check("the engine installed", ready.payload.state === "ready", ready.payload.state);

    // 1. The column beside the section, as 5a draws it.
    await size(2400, 1200);
    await look("dark");
    await open(model);
    await pick(c, "Both");
    await upToDate();
    await focusAt(1);
    const first = await columnIs((s) => s.files.length > 0 && s.outline.length > 0 && s.here.length > 0, "the column's rows");
    results.first = first;
    check("the column stands beside the source in a wide pane", first.open && !first.floating && first.width === 208, first);
    check("it lists the paper's files as 5a does", js(first.files) === js(["main.texMain", "sections", "model.tex", "fit.tex", "figures", "setup.png", "refs.bib"]), first.files);
    check("it marks the open file", js(first.openFile) === js(["model.tex"]), first.openFile);
    check("the outline numbers the paper across its files", first.outline[0] === "Abstract" && first.outline[1] === "1The model" && first.outline.includes("Figure 1: setup")
      && first.outline.some((t) => t.startsWith("2Fitting the constant")) && first.outline.some((t) => t.startsWith("Table 1:")) && first.outline.at(-1) === "References2", first.outline);
    check("the caret's heading is marked: model.tex is pulled in under The model", js(first.here) === js(["1The model"]), first.here);
    check("the head's switch is on", first.toggle === "true", first.toggle);
    await paneShot(c, "5a-realm-dark");

    // 2. Rows open what they name.
    await row(c, "fit.tex");
    const fit = await columnIs((s) => s.file === "fit" && s.here[0]?.startsWith("2Fitting"), "fit.tex open");
    check("a file row opens it, and the mark follows to its heading", true, { file: fit.file, here: fit.here });
    await row(c, "Abstract");
    const abs = await columnIs((s) => s.file === "main" && s.caretLine === 14, "main.tex at the abstract");
    check("an outline row opens its file with the caret on its line", abs.openFile[0] === "main.texMain", { file: abs.file, line: abs.caretLine });
    await row(c, "model.tex");
    await columnIs((s) => s.file === "model", "model.tex again");

    // 3. A heading typed shows after a pause, and typing asks the server nothing.
    await focusAt(1);
    const asked0 = await evalIn(c, "window.__paperFiles");
    await typeText(c, "\\subsection{Typed here}");
    await key(c, " ");
    const typedAsked = await evalIn(c, "window.__paperFiles") - asked0;
    const typed = await columnIs((s) => s.outline.includes("1.1Typed here"), "the typed heading in the outline");
    check("a heading typed shows in the outline", true, typed.outline.slice(0, 4));
    check("typing sends no latex.paperFiles", typedAsked === 0, typedAsked);
    await evalIn(c, `(() => { const v = ${VIEW}(${js(SOURCE)}); const line = v.state.doc.line(1); v.dispatch({ changes: { from: line.from, to: line.from + ${"\\subsection{Typed here} ".length} } }); return true; })()`);
    await upToDate();

    // 4. The switch, and the narrow pane.
    await evalIn(c, `(document.querySelector('.documents-head .latex-files-toggle').click(), true)`);
    const shut = await columnIs((s) => !s.open, "the column shut");
    check("the switch shuts the column", shut.toggle === "false", shut.toggle);
    await evalIn(c, `(document.querySelector('.documents-head .latex-files-toggle').click(), true)`);
    await columnIs((s) => s.open && s.toggle === "true", "the column open again");
    // Keyboard: Tab reaches the rows, and the arrows walk them.
    const keys = await evalIn(c, `(() => { const rows = [...document.querySelectorAll('nav.latex-files .latex-files-row')]; rows[0].focus();
      rows[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      return { from: rows[0].textContent, to: document.activeElement?.textContent }; })()`);
    check("the arrow keys walk the column's rows", keys.to === "sections", keys);

    await size(1280, 900);
    const narrow = await columnIs((s) => !s.open, "the column gone in a narrow pane");
    check("in a narrow pane the column is put away", narrow.viewWidth < 960, narrow.viewWidth);
    await evalIn(c, `(document.querySelector('.documents-head .latex-files-toggle').click(), true)`);
    const floating = await columnIs((s) => s.open && s.floating, "the floating column");
    check("the switch brings it up floating over the source", floating.floating === true, floating);
    // Every point of the column is the column's, the PDF's double-click hint included.
    const covered = await evalIn(c, `(() => { const nav = document.querySelector('nav.latex-files').getBoundingClientRect();
      return [0.1, 0.5, 0.9].flatMap((fy) => [0.2, 0.8].map((fx) => document.elementFromPoint(nav.left + nav.width * fx, nav.top + nav.height * fy)?.closest('nav.latex-files') != null)); })()`);
    check("nothing is drawn over the floating column", covered.every(Boolean), covered);
    await paneShot(c, "narrow-5a-realm-dark");
    await row(c, "fit.tex");
    const gone = await columnIs((s) => !s.open && s.file === "fit", "the floating column gone");
    check("it goes once a row is picked", !gone.open, gone.file);
    await size(2400, 1200);
    await columnIs((s) => s.open && !s.floating, "docked again");
    await open(model);
    await upToDate();

    // 5. New LaTeX document from the column's +, then from the New menu.
    await evalIn(c, `(document.querySelector('nav.latex-files .latex-files-add').click(), true)`);
    await until(() => evalIn(c, `!!document.querySelector('[role=dialog].latex-new')`), 10000, "the dialog");
    await evalIn(c, `([...document.querySelectorAll('.latex-new [role=radio]')].find((r) => r.textContent.startsWith('Homework')).click(), true)`);
    const ask = await until(async () => { const v = await evalIn(c, `document.getElementById('latex-new-name')?.value`); return v === "problem-set-1" ? v : null; }, 10000, "the default name");
    await evalIn(c, `(document.getElementById('latex-new-name').focus(), true)`);
    await windowShot(c, "5b-realm-dark");
    check("the dialog names the new folder after its template", ask === "problem-set-1", ask);
    await evalIn(c, `([...document.querySelectorAll('.latex-new button')].find((b) => b.textContent === 'Create').click(), true)`);
    await until(() => evalIn(c, `!document.querySelector('[role=dialog].latex-new') && document.querySelector('.documents-pane .documents-name')?.textContent === 'main'`), 20000, "the new paper open");
    const made = path.join(space.folderPath, "problem-set-1", "main.tex");
    check("Create writes the template into a new folder and opens its main.tex", fs.existsSync(made), made);
    await pick(c, "Both");
    const hw = await upToDate("the homework's PDF");
    check("the homework compiles", hw.state.endsWith("PDF up to date"), hw.state);
    const hwCol = await columnIs((s) => s.outline.includes("Problem 1"), "the homework's outline");
    check("its outline lists its problems", hwCol.outline.includes("Problem 2"), hwCol.outline);

    await evalIn(c, `(document.querySelector('.documents-new').click(), true)`);
    await until(() => evalIn(c, `!![...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent.startsWith('LaTeX'))`), 10000, "the New menu");
    await evalIn(c, `([...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent.startsWith('LaTeX')).click(), true)`);
    const fromMenu = await until(() => evalIn(c, `document.getElementById('latex-new-name')?.value ?? null`), 10000, "the dialog from the New menu");
    check("the New menu's LaTeX row asks for a template and a name", fromMenu === "untitled", fromMenu);
    await evalIn(c, `([...document.querySelectorAll('.latex-new button')].find((b) => b.textContent === 'Cancel').click(), true)`);

    // Every template, made and compiled in the app, and a taken name never written over.
    const compiled = {};
    for (const template of TEMPLATES) {
      const since = api.events.length;
      const { path: rel } = await api.call("latex.newDocument", { documentsId, template, name: `t-${template}` });
      await until(() => evalIn(c, `document.querySelector('.documents-pane .documents-name')?.textContent === 'main'`), 20000, `${template} open`);
      const done = await until(() => api.events.slice(since).find((e) => e.event === "latex.compiled" && e.payload.main.endsWith(`${rel}`)), 240000, `${template} compiled`).catch(stalled);
      compiled[template] = { state: done.payload.state, errors: done.payload.errors.length, ms: done.payload.durationMs };
    }
    results.templates = compiled;
    check("every template compiles in the app with no errors", Object.values(compiled).every((r) => r.state === "ok" && r.errors === 0), compiled);
    const before = fs.readFileSync(path.join(space.folderPath, "t-paper", "main.tex"), "utf8");
    fs.appendFileSync(path.join(space.folderPath, "t-paper", "main.tex"), "% mine\n");
    const again = await api.call("latex.newDocument", { documentsId, template: "paper", name: "t-paper" });
    check("a taken name goes to the next free one, and the first is left as it was", again.path === "t-paper-2/main.tex"
      && fs.readFileSync(path.join(space.folderPath, "t-paper", "main.tex"), "utf8") === `${before}% mine\n`, again.path);

    // 6. Typing on 2,000 lines, the column open and shut, in pairs.
    await evalIn(c, `(() => {
      window.__lat = [];
      addEventListener('keydown', (e) => {
        if (e.metaKey) return;
        const t0 = e.timeStamp;
        requestAnimationFrame(() => { const ch = new MessageChannel(); ch.port1.onmessage = () => window.__lat.push(performance.now() - t0); ch.port2.postMessage(0); });
      }, true);
      return true; })()`);
    await open(long);
    await pick(c, "Source");
    await until(() => evalIn(c, `!!${VIEW}(${js(SOURCE)})`), 20000, "the long source");
    results.longLines = await evalIn(c, `${VIEW}(${js(SOURCE)}).state.doc.lines`);
    const KEYS = 40, RUNS = 5;
    const runs = { open: [], shut: [] };
    const setColumn = async (want) => {
      const now = (await column(c)).open;
      if (now !== want) await evalIn(c, `(document.querySelector('.documents-head .latex-files-toggle').click(), true)`);
      await columnIs((s) => s.open === want, `column ${want ? "open" : "shut"}`);
    };
    for (let r = 0; r < RUNS; r++) {
      for (const which of r % 2 ? ["shut", "open"] : ["open", "shut"]) {
        await setColumn(which === "open");
        await focusAt(1002);
        await sleep(800);
        await evalIn(c, `(window.__lat = [], true)`);
        for (let i = 0; i < KEYS; i++) { await key(c, "abcdefghij"[i % 10]); await sleep(35); }
        await sleep(300);
        runs[which].push(await evalIn(c, `window.__lat`));
      }
    }
    const sum = (xss) => { const all = xss.flat(); return { keys: all.length, median: round(median(all)), p95: round(p95(all)), runMedians: xss.map((xs) => round(median(xs))) }; };
    results.typing = { lines: results.longLines, open: sum(runs.open), shut: sum(runs.shut) };
    console.log("TYPING " + js(results.typing));
    check("each run measured every key, open and shut", [...runs.open, ...runs.shut].every((xs) => xs.length === KEYS), results.typing);
    // The timing runs end with the column shut; open, it draws the long file's last list at once.
    await setColumn(true);
    const longCol = await column(c);
    check("the long file's outline lists its sections", longCol.outline.length > 50, longCol.outline.length);

    // 7. Pictures in the other looks.
    await open(model);
    await pick(c, "Both");
    await upToDate();
    const shots = async (label) => {
      await focusAt(1);
      await columnIs((s) => s.here.length > 0, `the mark in ${label}`);
      await paneShot(c, `5a-${label}`);
      await evalIn(c, `(document.querySelector('nav.latex-files .latex-files-add').click(), true)`);
      await until(() => evalIn(c, `!!document.querySelector('[role=dialog].latex-new')`), 10000, "the dialog");
      await evalIn(c, `([...document.querySelectorAll('.latex-new [role=radio]')].find((r) => r.textContent.startsWith('Homework')).click(), document.getElementById('latex-new-name').focus(), true)`);
      await windowShot(c, `5b-${label}`);
      await evalIn(c, `([...document.querySelectorAll('.latex-new button')].find((b) => b.textContent === 'Cancel').click(), true)`);
    };
    await look("light");
    await shots("realm-light");
    await size(1280, 900);
    await evalIn(c, `(document.querySelector('.documents-head .latex-files-toggle').click(), true)`);
    await columnIs((s) => s.open && s.floating, "the floating column in light");
    await paneShot(c, "narrow-5a-realm-light");
    await evalIn(c, `(document.querySelector('.documents-head .latex-files-toggle').click(), true)`);
    await evalIn(c, `(document.querySelector('.documents-new').click(), true)`);
    await until(() => evalIn(c, `!![...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent.startsWith('LaTeX'))`), 10000, "the New menu");
    await evalIn(c, `([...document.querySelectorAll('[role=menuitem]')].find((m) => m.textContent.startsWith('LaTeX')).click(), true)`);
    await until(() => evalIn(c, `!!document.querySelector('[role=dialog].latex-new')`), 10000, "the narrow dialog");
    await windowShot(c, "narrow-5b-realm-light");
    await evalIn(c, `([...document.querySelectorAll('.latex-new button')].find((b) => b.textContent === 'Cancel').click(), true)`);
    await size(2400, 1200);

    fs.mkdirSync(path.join(home, "themes"), { recursive: true });
    fs.writeFileSync(path.join(home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
    for (const [k, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme" })) await api.call("settings.set", { key: k, value });
    await reload();
    await size(2400, 1200);
    await open(model);
    await pick(c, "Both");
    await upToDate();
    for (const [mode, label] of [["light", "one-light"], ["dark", "atomize"]]) {
      await look(mode);
      await shots(label);
    }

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
