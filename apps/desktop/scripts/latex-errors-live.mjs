/**
 * Live check for a failed LaTeX compile's row, line mark, log and Ask. Run after `pnpm build`:
 *   node apps/desktop/scripts/latex-errors-live.mjs
 *
 * It DOWNLOADS the real pinned Tectonic and compiles with it, so it is meant for a GitHub runner
 * (live-check.yml), not a person's Mac. It boots the BUILT app on a scratch REALM_HOME with the fake
 * agent, installs the engine, and checks with real compiles:
 *   1. a broken paper shows the row and marks the line TeX names
 *   2. the row and the mark stay, at the same place, through the next compile (no jump of the text)
 *   3. Log opens at the first error; Escape closes it and the keyboard is back on Log
 *   4. Ask puts the request in the prompter and sends nothing, where the pane is a session's side panel
 *   5. an error in a section with the main file open goes to the section's line, and the other way round
 *   6. mending it clears the row, the mark and the log
 *   7. typing with a mark showing against none, in turns on the same runner
 *   8. pictures: the row and the log in Realm light and dark, One light and Atomize, wide and narrow;
 *      the head of a PDF, a Markdown file and a .tex, wide and narrow
 *
 * Ports: LIVE_CDP_PORT (9483) and LIVE_SERVER_PORT (9001). Touches only its scratch dir. Pictures and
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
import { latexStall, traceLatexRpc } from "./lib/latex-stall.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9483), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 9001);
const OUT = process.env.LIVE_OUT ?? path.join(os.homedir(), ".cache", "realm-latex-errors-live");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const js = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

const GOOD = String.raw`\documentclass{article}
\usepackage{amsmath}
\begin{document}
\section{The model}
Newton's law of cooling says the rate at which an object loses heat is proportional to the difference between its temperature $T(t)$ and the temperature of the room $T_a$:
\begin{equation}
  \frac{dT}{dt} = -k\,\bigl(T - T_a\bigr), \qquad k > 0.
\end{equation}
\input{sections/data}
% notes
\end{document}
`;
/** Line 7 loses its closing delimiter: TeX stops there with "Missing delimiter". */
const BROKEN = GOOD.replace("\\bigl(T - T_a\\bigr)", "\\bigl(T - T_a\\bigr");
const ERROR_LINE = 7;
const DATA = "\\section{Data}\nThe cup cooled from $90^\\circ$C over a quarter of an hour.\nWe read the thermometer every thirty seconds.\n";
const DATA_BROKEN = DATA.replace("every thirty", "\\foobar every thirty");
const DATA_LINE = 3;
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


/** What the error row, the mark and the log show, and where the row sits. */
const errorState = (c) => evalIn(c, `(() => {
  const row = document.querySelector('.latex-view [role=alert]');
  const v = ${VIEW}(${js(SOURCE)});
  const lines = v ? [...v.contentDOM.querySelectorAll('.cm-line')] : [];
  const marked = lines.findIndex((l) => l.classList.contains('cm-latex-error-line'));
  const r = row?.getBoundingClientRect();
  const top = document.querySelector('.latex-split')?.getBoundingClientRect().top ?? null;
  return {
    row: row?.textContent ?? null, rowHeight: r ? Math.round(r.height) : 0, splitTop: top === null ? null : Math.round(top),
    marked: marked < 0 ? null : v.state.doc.lineAt(v.posAtDOM(lines[marked])).number,
    gutter: document.querySelector('.cm-gutterElement.cm-latex-error')?.textContent ?? null,
    spot: document.querySelector('.cm-latex-error-spot')?.textContent ?? null,
    log: !!document.querySelector('.latex-log'),
    file: document.querySelector('.documents-pane .documents-name')?.textContent ?? null,
    caretLine: v ? v.state.doc.lineAt(v.state.selection.main.head).number : null,
    state: document.querySelector('.documents-state')?.textContent ?? null,
  };
})()`);

async function main() {
  const { c, api, space, home, window, stop } = await boot();
  const results = {};
  const dir = path.join(space.folderPath, "paper");
  const main = path.join(dir, "main.tex");
  const data = path.join(dir, "sections", "data.tex");
  fs.mkdirSync(path.join(dir, "sections"), { recursive: true });
  fs.writeFileSync(main, GOOD);
  fs.writeFileSync(data, DATA);
  fs.writeFileSync(path.join(dir, "notes.md"), "# Notes\n\nThe fit is close to the one before.\n");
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
  /* After a reload the pane sometimes mounts twice, and the unmount between drops the server's watches,
     which a mount does not put back (#1519). Opening the file again once it is up puts them back. */
  const settled = async () => { await until(async () => (await errorState(c)).row, 60000, "the error after a reload"); await open(); };
  const compiled = (since) => api.events.slice(since).filter((e) => e.event === "latex.compiled");
  await traceLatexRpc(c, evalIn);
  const stalled = async (e) => { console.log("STATE " + js(await errorState(c))); await latexStall(c, evalIn, api, { root: space.folderPath, view: `${VIEW}(${js(SOURCE)})` }); throw e; };
  const upToDate = () => until(async () => { const s = await errorState(c); return s.state?.endsWith("PDF up to date") && !s.row ? s : null; }, 120000, "up to date").catch(stalled);
  const failedOn = (line) => until(async () => { const s = await errorState(c); return s.row && s.marked === line ? s : null; }, 60000, `the mark on line ${line}`).catch(stalled);
  const focusAt = (line) => evalIn(c, `(() => { const v = ${VIEW}(${js(SOURCE)}); const at = v.state.doc.line(${line}).to; v.dispatch({ selection: { anchor: at } }); v.focus(); return true; })()`);
  const headShot = async (name) => {
    await sleep(500);
    const rect = await evalIn(c, `(() => { const r = document.querySelector('.documents-pane').getBoundingClientRect(); const h = document.querySelector('.documents-head')?.getBoundingClientRect();
      return { x: Math.floor(r.left), y: Math.floor(r.top), width: Math.ceil(r.width), height: Math.ceil((h ? h.bottom : r.top + 80) - r.top + 8) }; })()`);
    const r = await c.send("Page.captureScreenshot", { format: "png", clip: { ...rect, scale: 1 } });
    fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(r.data, "base64"));
    console.log("SCREENSHOT " + path.join(OUT, `${name}.png`));
  };
  try {
    const since0 = api.events.length;
    await api.call("latex.install", {});
    const ready = await until(() => api.events.slice(since0).find((e) => e.event === "latex.changed" && e.payload.state !== "installing"), 600000, "the install");
    check("the engine installed", ready.payload.state === "ready", ready.payload.state);

    await size(2400, 1200);
    await look("light");
    await open();
    await pick(c, "Both");
    await upToDate();
    const good = compiled(since0).find((e) => e.payload.state === "ok");

    // 1. A broken paper: the row names line 7 and the mark is on it.
    fs.writeFileSync(main, BROKEN);
    const broken = await failedOn(ERROR_LINE);
    results.broken = broken;
    check("the row names the line and says what is wrong", /^Line 7: /.test(broken.row ?? ""), broken.row);
    check("the line and its number are marked", broken.marked === ERROR_LINE && broken.gutter === String(ERROR_LINE), broken);
    await paneShot(c, "wide-error-realm-light");

    // 2. Through a recompile the row stays where it was and the text does not move.
    await evalIn(c, `(() => {
      window.__rowFrames = [];
      const tick = () => { const row = document.querySelector('.latex-view [role=alert]'); const split = document.querySelector('.latex-split');
        window.__rowFrames.push([row ? 1 : 0, split ? Math.round(split.getBoundingClientRect().top) : -1, document.querySelector('.cm-latex-error-line') ? 1 : 0]);
        window.__rowRaf = requestAnimationFrame(tick); };
      tick(); return true; })()`);
    let since = api.events.length;
    await focusAt(10);
    await typeText(c, " more");
    await until(() => compiled(since)[0], 60000, "the recompile");
    await sleep(800);
    const frames = await evalIn(c, `(cancelAnimationFrame(window.__rowRaf), window.__rowFrames)`);
    const tops = new Set(frames.map(([, top]) => top));
    results.recompile = { frames: frames.length, withoutRow: frames.filter(([row]) => !row).length, withoutMark: frames.filter(([, , m]) => !m).length, tops: [...tops] };
    check("the row and the mark stay through the recompile, and the text does not move",
      results.recompile.withoutRow === 0 && results.recompile.withoutMark === 0 && tops.size === 1, results.recompile);
    await failedOn(ERROR_LINE);

    // 3. The log opens at the error; Escape closes it and the keyboard is back on Log.
    await press(c, "Log", ".latex-error");
    const log = await until(() => evalIn(c, `(() => { const pre = document.querySelector('.latex-log-body'); const first = pre?.querySelector('[data-first]'); if (!pre || !first) return null;
      const p = pre.getBoundingClientRect(), f = first.getBoundingClientRect();
      return { first: first.textContent, inView: f.top >= p.top && f.bottom <= p.bottom, focused: document.activeElement === pre }; })()`), 10000, "the log");
    check("the log opens with its first error in view and the keyboard in it", log.inView && log.focused && log.first.startsWith("! "), log);
    await paneShot(c, "wide-log-realm-light");
    await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(300);
    const closed = await evalIn(c, `({ open: !!document.querySelector('.latex-log'), focus: document.activeElement?.textContent ?? null, pressed: document.activeElement?.getAttribute('aria-pressed') ?? null })`);
    check("Escape closes the log and puts the keyboard back on Log", !closed.open && closed.focus === "Log" && closed.pressed === "false", closed);

    // 4. Ask fills the prompter and sends nothing.
    const asked = await evalIn(c, `(() => { const b = [...document.querySelectorAll('.latex-error button')].find((x) => x.textContent.includes('Ask the agent')); if (!b) return null;
      window.__userTurns = document.querySelectorAll('.msg-user').length; b.click(); return true; })()`);
    // documents.openPath opens a pane of its own, which serves no session, so Ask is not offered there.
    if (asked === null) console.log("NOTE Ask not offered: this pane is not a session's side panel");
    else {
      await sleep(800);
      const filled = await evalIn(c, `(() => { const fields = [...document.querySelectorAll('[contenteditable=true], textarea')].filter((el) => !el.closest('.documents-pane'));
        const hit = fields.find((el) => (el.value ?? el.textContent).includes('does not compile'));
        return { text: hit ? (hit.value ?? hit.textContent).slice(0, 200) : null, sent: document.querySelectorAll('.msg-user').length - window.__userTurns }; })()`);
      check("Ask puts the request in the prompter and sends nothing", !!filled.text && filled.text.includes(`line ${ERROR_LINE}`) && filled.sent === 0, filled);
      await paneShot(c, "wide-ask-realm-light");
    }

    // 5. An error in the section, with the main file open: named by its path, and the way to its line.
    // The section open in a tab too: the pane hears changes to open files only.
    // Heard before data.tex opens: a new folder watch restarts the server's FSEvents stream, and a write
    // not yet delivered is lost with it.
    since = api.events.length;
    fs.writeFileSync(main, GOOD);
    await until(() => api.events.slice(since).find((e) => e.event === "documents.fileChanged" && e.payload.path.endsWith("main.tex")), 10000, "the mended main.tex heard");
    await open(data);
    await open(main);
    await upToDate();
    fs.writeFileSync(data, DATA_BROKEN);
    const inSection = await until(async () => { const s = await errorState(c); return s.row?.includes("sections/data.tex, line 3") ? s : null; }, 60000, "the section's error")
      .catch(stalled);
    check("with the main file open, an error in a section is named by its path and marks nothing here", inSection.marked === null, inSection);
    await paneShot(c, "wide-error-in-section-realm-light");
    await press(c, "sections/data.tex, line 3", ".latex-error").then((ok) => ok || evalIn(c, `(() => { document.querySelector('.latex-error-text')?.click(); return true; })()`));
    const there = await until(async () => { const s = await errorState(c); return s.file === "data" && s.marked === DATA_LINE && s.caretLine === DATA_LINE ? s : null; }, 20000, "the section at its line")
      .catch(stalled);
    check("the way to it opens the section with the caret and the mark on its line", there.caretLine === DATA_LINE && /^Line 3: /.test(there.row ?? ""), there);
    await paneShot(c, "wide-section-marked-realm-light");
    // The other way round: from the section, an error in the main file.
    fs.writeFileSync(data, DATA);
    await upToDate();
    fs.writeFileSync(main, BROKEN);
    const inMain = await until(async () => { const s = await errorState(c); return s.row?.includes("main.tex, line 7") ? s : null; }, 60000, "the main file's error from the section").catch(stalled);
    check("with a section open, an error in the main file is named by its path and marks nothing here", inMain.marked === null, inMain);
    await evalIn(c, `(() => { document.querySelector('button.latex-error-text')?.click(); return true; })()`);
    const back = await until(async () => { const s = await errorState(c); return s.file === "main" && s.marked === ERROR_LINE && s.caretLine === ERROR_LINE ? s : null; }, 20000, "the main file at its line")
      .catch(stalled);
    check("the way to it opens the main file with the caret and the mark on its line", back.caretLine === ERROR_LINE, back);

    // 6. Mending clears everything.
    await press(c, "Log", ".latex-error");
    fs.writeFileSync(main, GOOD);
    const mended = await upToDate();
    check("mending clears the row, the mark and the log", !mended.row && mended.marked === null && !mended.log && mended.gutter === null, mended);

    // 7. Typing with a mark showing against none, in turns. Each run types 40 keys in fours on line 10
    // (a comment), so the pause's save and compile land while the next keys go in.
    await evalIn(c, `(() => {
      window.__lat = [];
      addEventListener('keydown', (e) => {
        if (e.metaKey) return;
        const t0 = e.timeStamp;
        requestAnimationFrame(() => { const ch = new MessageChannel(); ch.port1.onmessage = () => window.__lat.push(performance.now() - t0); ch.port2.postMessage(0); });
      }, true);
      return true; })()`);
    const KEYS = 40, RUNS = 4;
    const runs = { none: [], mark: [] };
    for (let r = 0; r < RUNS; r++) {
      for (const part of r % 2 ? ["mark", "none"] : ["none", "mark"]) {
        fs.writeFileSync(main, part === "mark" ? BROKEN : GOOD);
        if (part === "mark") await failedOn(ERROR_LINE); else await upToDate();
        await focusAt(10);
        await sleep(500);
        await evalIn(c, `(window.__lat = [], true)`);
        for (let i = 0; i < KEYS; i++) { await key(c, "abcdefghij"[i % 10]); await sleep(i % 4 === 3 ? 700 : 35); }
        await sleep(2500);
        runs[part].push(await evalIn(c, `window.__lat`));
      }
    }
    const sum = (xss) => { const all = xss.flat(); return { keys: all.length, median: round(median(all)), p95: round(p95(all)), runMedians: xss.map((xs) => round(median(xs))), runP95s: xss.map((xs) => round(p95(xs))) }; };
    results.typing = { none: sum(runs.none), mark: sum(runs.mark) };
    console.log("TYPING " + js(results.typing));
    check("each typing run measured every key", [...runs.none, ...runs.mark].every((xs) => xs.length === KEYS));

    // 8. Pictures: the row and the log in each look, wide and narrow; the head of other files.
    fs.writeFileSync(main, GOOD);
    await upToDate();
    const shots = async (label) => {
      fs.writeFileSync(main, `${BROKEN}% ${label}\n`);
      await failedOn(ERROR_LINE);
      await paneShot(c, `wide-error-${label}`);
      await press(c, "Log", ".latex-error");
      await sleep(400);
      await paneShot(c, `wide-log-${label}`);
      await press(c, "Log", ".latex-error");
    };
    await look("dark");
    await shots("realm-dark");
    await size(1280, 900);
    await until(() => evalIn(c, `document.querySelectorAll('.documents-modes[aria-label="View"] button').length === 2`), 10000, "the narrow switch");
    for (const [mode, label] of [["dark", "realm-dark"], ["light", "realm-light"]]) {
      await look(mode);
      await pick(c, "Source");
      await paneShot(c, `narrow-source-error-${label}`);
      await pick(c, "PDF");
      await sleep(400);
      await paneShot(c, `narrow-pdf-error-${label}`);
    }
    // The heads (latex.css's crumb rule): a PDF, a Markdown file and a .tex, wide and narrow.
    const builtPdf = good?.payload.pdfPath;
    if (builtPdf && fs.existsSync(builtPdf)) fs.copyFileSync(builtPdf, path.join(dir, "cooling.pdf"));
    for (const [w, h, tag] of [[1280, 900, "narrow"], [2400, 1200, "wide"]]) {
      await size(w, h);
      for (const file of [path.join(dir, "cooling.pdf"), path.join(dir, "notes.md"), main]) {
        if (!fs.existsSync(file)) { check(`a ${path.extname(file)} to picture`, false, file); continue; }
        await open(file);
        await sleep(800);
        await headShot(`head-${tag}-${path.extname(file).slice(1)}-realm-light`);
      }
    }
    await size(2400, 1200);
    fs.mkdirSync(path.join(home, "themes"), { recursive: true });
    fs.writeFileSync(path.join(home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
    for (const [k, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme" })) await api.call("settings.set", { key: k, value });
    await reload();
    await size(2400, 1200);
    await open();
    await settled();
    for (const [mode, label] of [["light", "one-light"], ["dark", "atomize"]]) { await look(mode); await shots(label); }
    fs.writeFileSync(main, GOOD);
    await upToDate();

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
