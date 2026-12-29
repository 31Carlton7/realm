/**
 * Live check for a .tex file's source view: the CodeMirror LaTeX source beside its PDF, and the
 * Source, Both and PDF switch. Run after `pnpm build`:
 *   node apps/desktop/scripts/latex-source-live.mjs
 *
 * It DOWNLOADS the real pinned Tectonic (21.7 MB) and compiles with it, so it is meant for a GitHub
 * runner (live-check.yml), not a person's Mac. It boots the BUILT app on a scratch REALM_HOME with the
 * fake agent, installs the engine, opens paper/main.tex from the space's folder, and checks:
 *   1. a wide pane offers Source, Both and PDF, on Both, with the source beside a drawn PDF, and the
 *      source's long paragraphs wrap
 *   2. typing lands in the source and ⌘S writes it to disk, and the head says Saved
 *   3. switching views keeps the editor, its unsaved text, its caret and its undo history, gives the
 *      keyboard back to the source, and leaves the PDF viewer mounted
 *   4. a narrow pane offers Source and PDF, each width keeping its own choice
 *   5. pictures: wide Both in Realm light and dark, One light and Atomize; wide Source and PDF; narrow
 *      Source and PDF in light and dark
 *   6. typing on a 2,000-line source: keypress to the next frame, several runs, beside the same keys
 *      in the plain textarea (a .md in Source) on the same runner
 *
 * Ports: LIVE_CDP_PORT (9479) and LIVE_SERVER_PORT (8997). Touches only its scratch dir. Pictures and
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
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9479), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8997);
const OUT = process.env.LIVE_OUT ?? path.join(os.homedir(), ".cache", "realm-latex-source-live");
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

async function shot(c, name) {
  await evalIn(c, `document.activeElement?.blur(); true`);
  const r = await c.send("Page.captureScreenshot", { format: "png" });
  const p = path.join(OUT, `${name}.png`);
  fs.writeFileSync(p, Buffer.from(r.data, "base64"));
  console.log("SCREENSHOT " + p);
}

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

/** What the pane shows for the .tex file. */
const pane = (c) => evalIn(c, `(() => {
  const q = (s) => document.querySelector(s);
  const v = ${VIEW}(${js(SOURCE)});
  const content = q(${js(SOURCE)});
  const sides = [...document.querySelectorAll('.latex-split > .latex-side')];
  return {
    view: [...document.querySelectorAll('.documents-modes[aria-label="View"] button')].map((b) => b.textContent + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')),
    hidden: sides.map((s) => s.hasAttribute('data-hidden')),
    width: q('.documents-body')?.clientWidth ?? 0,
    text: v ? v.state.doc.toString() : null,
    head: v ? v.state.selection.main.head : null,
    focused: !!content && document.activeElement === content,
    wraps: !!content?.classList.contains('cm-lineWrapping'),
    pdfPages: document.querySelectorAll('.latex-pdf-side .pdf-page').length,
    pdfMark: q('.latex-pdf-side .pdf-view')?.dataset.liveMark ?? null,
    state: q('.documents-state')?.textContent ?? null,
    offer: q('.latex-first-use-title')?.textContent ?? null,
  };
})()`);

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
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-latex-source-live-"));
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

async function main() {
  const { c, api, space, home, window, stop } = await boot();
  const results = {};
  const dir = path.join(space.folderPath, "paper");
  const main = path.join(dir, "main.tex");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(main, PAPER);
  fs.writeFileSync(path.join(dir, "long.tex"), LONG);
  fs.writeFileSync(path.join(dir, "long.md"), LONG);
  const size = (width, height) => c.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  const open = async (file = main) => {
    await api.call("documents.openPath", { spaceId: space.id, path: file });
    await until(() => evalIn(c, `document.querySelector('.documents-pane .documents-name')?.textContent === ${js(path.basename(file).replace(/\.[^.]+$/, ""))}`), 20000, `${path.basename(file)} open`);
  };
  const look = async (mode) => {
    // Set again while waiting: a window that has just reloaded can miss the first change.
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
  const drawn = () => until(async () => { const p = await pane(c); return p.pdfPages > 0 && p.text !== null ? p : null; }, 120000, "the source and the PDF");
  try {
    // The engine first: this check is about the source, the first use has its own.
    const since = api.events.length;
    await api.call("latex.install", {});
    const ready = await until(() => api.events.slice(since).find((e) => e.event === "latex.changed" && e.payload.state !== "installing"), 600000, "the install");
    check("the engine installed", ready.payload.state === "ready", ready.payload.state);

    // 1. Wide: Source, Both and PDF, on Both.
    await size(2400, 1200);
    await look("light");
    await open();
    const wide = await drawn();
    results.wideWidth = wide.width;
    check("a wide pane offers Source, Both and PDF, on Both", js(wide.view) === js(["Source", "Both*", "PDF"]), { view: wide.view, width: wide.width });
    check("both sides are shown, with a drawn PDF", js(wide.hidden) === js([false, false]) && wide.pdfPages > 0, wide);
    check("the source is the file", wide.text === PAPER);
    check("the source wraps its lines", wide.wraps);
    const para = await evalIn(c, `(() => { const lines = [...document.querySelectorAll(${js(SOURCE)} + ' .cm-line')];
      const l = lines.find((x) => x.textContent.startsWith("Newton's law"));
      const lh = parseFloat(getComputedStyle(l).lineHeight) || 20; const sc = l.closest('.cm-scroller');
      return { rows: Math.round(l.getBoundingClientRect().height / lh), lineHeight: lh, sideways: sc.scrollWidth - sc.clientWidth }; })()`);
    results.wrap = para;
    check("the long paragraph wraps onto several rows and nothing scrolls sideways", para.rows >= 2 && para.sideways <= 1, para);

    // 2. Typing and ⌘S.
    await evalIn(c, `(() => { const v = ${VIEW}(${js(SOURCE)}); const at = v.state.doc.line(5).to; v.dispatch({ selection: { anchor: at } }); v.focus(); return true; })()`);
    await typeText(c, " Typed here.");
    const typed = await pane(c);
    const expected = PAPER.replace("room $T_a$:", "room $T_a$: Typed here.");
    check("typing lands in the source", typed.text === expected, typed.text?.split("\n")[4]);
    await key(c, "s", { meta: true });
    await until(() => fs.readFileSync(main, "utf8") === expected, 10000, "the save on disk").catch(() => {});
    check("⌘S writes the source to disk", fs.readFileSync(main, "utf8") === expected);
    const saved = await until(async () => { const p = await pane(c); return p.state?.startsWith("Saved") ? p : null; }, 10000, "Saved").catch(() => null);
    check("the head says Saved", !!saved, saved?.state);
    await drawn();
    await shot(c, "typed-light");

    // 3. Switches keep the editor, its text, caret and undo, and the PDF.
    await evalIn(c, `(() => { document.querySelector('.latex-pdf-side .pdf-view').dataset.liveMark = 'kept'; return true; })()`);
    await evalIn(c, `(() => { const v = ${VIEW}(${js(SOURCE)}); v.focus(); return true; })()`);
    await typeText(c, " More");
    const before = await pane(c);
    for (const [label, sides] of [["PDF", [true, false]], ["Source", [false, true]], ["Both", [false, false]], ["PDF", [true, false]], ["Source", [false, true]]]) {
      check(`the ${label} button is there`, await pick(c, label));
      await sleep(300);
      const p = await pane(c);
      check(`${label}: the sides shown`, js(p.hidden) === js(sides), p.hidden);
      check(`${label}: the unsaved text and the caret are kept`, p.text === before.text && p.head === before.head, { head: p.head, was: before.head });
    }
    const back = await pane(c);
    check("back on Source, the keyboard is in the source", back.focused);
    await pick(c, "Both");
    await sleep(300);
    check("the PDF viewer was not mounted again", (await pane(c)).pdfMark === "kept");
    await evalIn(c, `(() => { ${VIEW}(${js(SOURCE)}).focus(); return true; })()`);
    await key(c, "z", { meta: true });
    await sleep(200);
    const undone = await pane(c);
    check("⌘Z after the switches takes back the last typing", undone.text === expected, undone.text?.split("\n")[4]);
    await until(() => fs.readFileSync(main, "utf8") === expected, 10000, "the undo saved").catch(() => {});

    // 5. Pictures, wide.
    await pick(c, "Both");
    await drawn();
    await paneShot(c, "wide-both-realm-light");
    for (const label of ["Source", "PDF"]) { await pick(c, label); await sleep(500); await paneShot(c, `wide-${label.toLowerCase()}-realm-light`); }
    await pick(c, "Both");
    await look("dark");
    await drawn();
    await paneShot(c, "wide-both-realm-dark");

    // 4. Narrow: Source and PDF, each width with its own choice.
    await size(1280, 900);
    const narrow = await until(async () => { const p = await pane(c); return p.view.length === 2 ? p : null; }, 10000, "the narrow switch");
    results.narrowWidth = narrow.width;
    check("a narrow pane offers Source and PDF", js(narrow.view.map((v) => v.replace("*", ""))) === js(["Source", "PDF"]), { view: narrow.view, width: narrow.width });
    await pick(c, "Source");
    await sleep(400);
    await paneShot(c, "narrow-source-realm-dark");
    await pick(c, "PDF");
    await drawn();
    await paneShot(c, "narrow-pdf-realm-dark");
    await look("light");
    await paneShot(c, "narrow-pdf-realm-light");
    await pick(c, "Source");
    await sleep(400);
    await paneShot(c, "narrow-source-realm-light");
    await size(2400, 1200);
    const wideAgain = await until(async () => { const p = await pane(c); return p.view.length === 3 ? p : null; }, 10000, "the wide switch again");
    check("wide again comes back to Both, its own choice", js(wideAgain.view) === js(["Source", "Both*", "PDF"]), wideAgain.view);
    await size(1280, 900);
    const narrowAgain = await until(async () => { const p = await pane(c); return p.view.length === 2 ? p : null; }, 10000, "narrow again");
    check("narrow again comes back to Source, its own choice", js(narrowAgain.view) === js(["Source*", "PDF"]), narrowAgain.view);
    await size(2400, 1200);

    // One light and Atomize.
    fs.mkdirSync(path.join(home, "themes"), { recursive: true });
    fs.writeFileSync(path.join(home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
    for (const [k, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme" })) await api.call("settings.set", { key: k, value });
    await reload();
    await size(2400, 1200);
    await open();
    for (const [mode, label] of [["light", "one-light"], ["dark", "atomize"]]) {
      await look(mode);
      await drawn();
      await paneShot(c, `wide-both-${label}`);
    }
    for (const [k, value] of Object.entries({ "ui.themeName.light": "codex", "ui.themeName.dark": "realm", "ui.theme": "light" })) await api.call("settings.set", { key: k, value });
    await reload();
    await size(2400, 1200);
    await look("light");

    // 6. Typing on 2,000 lines: keypress to the next frame, the source against the plain textarea.
    await evalIn(c, `(() => {
      window.__lat = [];
      addEventListener('keydown', (e) => {
        if (e.metaKey) return;
        const t0 = e.timeStamp;
        requestAnimationFrame(() => { const ch = new MessageChannel(); ch.port1.onmessage = () => window.__lat.push(performance.now() - t0); ch.port2.postMessage(0); });
      }, true);
      return true; })()`);
    const KEYS = 40, RUNS = 5;
    const runs = { source: [], textarea: [] };
    const placeSource = async () => {
      await open(path.join(dir, "long.tex"));
      await until(() => evalIn(c, `!!document.querySelector('.latex-split') && !!document.querySelector('.documents-modes[aria-label="View"]')`), 20000, "the long .tex");
      await pick(c, "Source");
      await until(() => evalIn(c, `!!${VIEW}(${js(SOURCE)})`), 20000, "the long source");
      results.longLines = await evalIn(c, `${VIEW}(${js(SOURCE)}).state.doc.lines`);
      await evalIn(c, `(() => { const v = ${VIEW}(${js(SOURCE)}); const at = v.state.doc.line(1002).to;
        v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); return true; })()`);
    };
    const placeTextarea = async () => {
      await open(path.join(dir, "long.md"));
      await until(() => evalIn(c, `!document.querySelector('.latex-split')`), 20000, "the long .md");
      if (!(await evalIn(c, `!!document.querySelector('textarea.documents-source')`))) await press(c, "Source", ".documents-head .documents-modes");
      await until(() => evalIn(c, `!!document.querySelector('textarea.documents-source')`), 20000, "the long textarea");
      await evalIn(c, `(() => { const t = document.querySelector('textarea.documents-source'); const at = t.value.split('\\n').slice(0, 1001).join('\\n').length + 40;
        t.focus(); t.setSelectionRange(at, at); return true; })()`);
    };
    const measure = async (into) => {
      await sleep(800);
      await evalIn(c, `(window.__lat = [], true)`);
      for (let i = 0; i < KEYS; i++) { await key(c, "abcdefghij"[i % 10]); await sleep(35); }
      await sleep(300);
      const xs = await evalIn(c, `window.__lat`);
      into.push(xs);
      return xs;
    };
    for (let r = 0; r < RUNS; r++) {
      // Alternate which goes first, so neither always types into a warmer page.
      for (const which of r % 2 ? ["textarea", "source"] : ["source", "textarea"]) {
        if (which === "source") await placeSource(); else await placeTextarea();
        await measure(runs[which]);
      }
    }
    const sum = (xss) => { const all = xss.flat(); return { keys: all.length, median: round(median(all)), p95: round(p95(all)), runMedians: xss.map((xs) => round(median(xs))) }; };
    results.typing = { lines: results.longLines, source: sum(runs.source), textarea: sum(runs.textarea) };
    console.log("TYPING " + js(results.typing));
    check("each run measured every key in both", runs.source.every((xs) => xs.length === KEYS) && runs.textarea.every((xs) => xs.length === KEYS),
      { source: runs.source.map((xs) => xs.length), textarea: runs.textarea.map((xs) => xs.length) });
    check("the long source is about 2,000 lines", results.longLines >= 1990, results.longLines);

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
