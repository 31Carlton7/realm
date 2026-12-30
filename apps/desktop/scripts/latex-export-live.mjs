/**
 * Live check for exporting from the LaTeX editor: the PDF, the open .tex and the whole paper as a ZIP.
 * Run after `pnpm build`:
 *   node apps/desktop/scripts/latex-export-live.mjs
 *
 * It DOWNLOADS the real pinned Tectonic and compiles with it, so it is meant for a GitHub runner
 * (live-check.yml), not a person's Mac. It boots the BUILT app on a scratch REALM_HOME with the fake
 * agent, installs the engine, writes a paper (an \input section, two pictures, one with a space in its
 * name, a .bib, a local .sty and an unused private file beside them) and checks:
 *   1. pictures of the Export menu open, in Realm dark, Realm light, and Atomize, taken first
 *   2. the PDF exported is byte for byte the one the compile built
 *   3. the ZIP holds exactly the paper's files, not the private one, and unpacked into an empty folder
 *      it compiles by itself
 *   4. typing then exporting at once gives a PDF with the typing in it
 *   5. a broken paper offers the last PDF that worked, in those words, and saves that one
 *   6. another space cannot export this paper
 *   7. Export is there in the Source view too
 *   8. in a pane too narrow for Both (a 1280 window), Export is a row of More that opens the same menu
 *
 * The save dialog stays the real one, which quiet mode answers as cancelled and prints with the name it
 * offered. What would have been saved is the window's call to files.saveCopy, recorded in the page
 * where the bridge allows it; the bridge is frozen in the built app, so otherwise it is the file of the
 * offered name in the paper's build folder of the scratch home, the only place one can come from. Ports: LIVE_CDP_PORT (9487) and LIVE_SERVER_PORT (9005).
 * Touches only its scratch dir. Pictures and results go to LIVE_OUT.
 */
import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { spawnLiveElectron, reapPort } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { latexStall, traceLatexRpc } from "./lib/latex-stall.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9487), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 9005);
const OUT = process.env.LIVE_OUT ?? path.join(os.homedir(), ".cache", "realm-latex-export-live");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const js = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
const PICTURE = path.join(repoRoot, "apps/server/src/latex/fixtures/sample/figures/setup.png");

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

async function boot() {
  const dialogs = [];
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use, refusing to run`);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-latex-export-live-"));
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
  // Quiet mode answers every save dialog as cancelled and prints what it was asked (main/quiet-windows.ts).
  let errText = "";
  electron.stderr.on("data", (d) => {
    errText += d.toString();
    for (let at; (at = errText.indexOf("\n")) >= 0; errText = errText.slice(at + 1)) {
      const m = /^\[quiet-windows\] save dialog (.*)$/.exec(errText.slice(0, at));
      if (m) dialogs.push(JSON.parse(m[1]));
    }
  });
  electron.stdout.on("data", () => {});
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
  return { c, api, space, home, window, stop, dialogs };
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
/** The PDF's page count: its /Type /Page objects, in the file and in its compressed object streams. */
function pdfPages(buf) {
  const raw = buf.toString("latin1");
  let text = raw;
  for (const m of raw.matchAll(/stream\r?\n/g)) {
    const start = m.index + m[0].length;
    const end = raw.indexOf("endstream", start);
    if (end < 0) continue;
    try { text += inflateSync(buf.subarray(start, end)).toString("latin1"); } catch { /* not deflated */ }
  }
  return [...text.matchAll(/\/Type\s*\/Page(?![a-zA-Z])/g)].length;
}

const PAPER = {
  "main.tex": [
    "\\documentclass{article}",
    "\\usepackage{graphicx}",
    "\\usepackage{coffee}",
    "\\begin{document}",
    "\\coffeetitle",
    "\\input{sections/model}",
    "\\includegraphics[width=2cm]{figures/setup}",
    "\\includegraphics[width=2cm]{\"figures/second view\"}",
    "Newton~\\cite{newton1701}.",
    "\\bibliographystyle{plain}",
    "\\bibliography{refs}",
    "\\end{document}",
    "",
  ].join("\n"),
  "sections/model.tex": "The rate of cooling is proportional to the difference in temperature.\n",
  "coffee.sty": "\\ProvidesPackage{coffee}\n\\newcommand{\\coffeetitle}{\\section*{How fast does coffee cool?}}\n",
  "refs.bib": "@book{newton1701, author={Isaac Newton}, title={Scala graduum caloris}, year={1701}}\n",
  "diary.txt": "Private notes that are not part of the paper.\n",
};
const EXPECTED = ["coffee.sty", "figures/second view.png", "figures/setup.png", "main.tex", "refs.bib", "sections/model.tex"];

async function main() {
  const { c, api, space, home, window, stop, dialogs } = await boot();
  const results = {};
  const paper = path.join(space.folderPath, "coffee");
  for (const [name, text] of Object.entries(PAPER)) {
    fs.mkdirSync(path.dirname(path.join(paper, name)), { recursive: true });
    fs.writeFileSync(path.join(paper, name), text);
  }
  fs.mkdirSync(path.join(paper, "figures"), { recursive: true });
  fs.copyFileSync(PICTURE, path.join(paper, "figures", "setup.png"));
  fs.copyFileSync(PICTURE, path.join(paper, "figures", "second view.png"));
  const mainTex = path.join(paper, "main.tex");
  const size = (width, height) => c.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  const open = async (file) => {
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
  // Every path the window hands to files.saveCopy, recorded on its way to main.
  const RECORD = `(() => { if (window.__saves) return true; const files = window.realm?.files; if (!files) return false;
    const real = files.saveCopy; window.__saves = [];
    try { files.saveCopy = (p) => { window.__saves.push(p); return real(p); }; } catch { return false; }
    return files.saveCopy !== real; })()`;
  let recording = false;
  const record = async () => {
    recording = await evalIn(c, RECORD) === true;
    console.log(recording ? "saveCopy recorded in the page" : "saveCopy cannot be wrapped: the file is found by the name the dialog offered");
  };
  /** The file the dialog would have copied, found by the name it offered: the paper's build or ZIP. */
  const byName = (name) => {
    const builds = path.join(home, "latex", "builds");
    const found = fs.readdirSync(builds).flatMap((k) => ["current", "export"].map((d) => path.join(builds, k, d, name))).filter((f) => fs.existsSync(f));
    return found.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0] ?? null;
  };
  const reload = async () => {
    await c.send("Page.reload");
    await until(() => evalIn(c, `!!document.querySelector('.app') && !document.querySelector('.onboarding')`), 30000, "the window after a reload");
    await window();
    await record();
  };
  const state = () => evalIn(c, `document.querySelector('.documents-state')?.textContent ?? null`);
  const stalled = async (e) => { console.log("STATE " + js(await state())); await latexStall(c, evalIn, api, { root: space.folderPath, view: `${VIEW}(${js(SOURCE)})` }); throw e; };
  const pdfState = (end, tag) => until(async () => (await state())?.endsWith(end), 180000, tag).catch(stalled);
  // The server names the paper by its real path (/private/var/… on a runner's /var/…).
  const lastCompiled = () => [...api.events].reverse().find((e) => e.event === "latex.compiled" && e.payload.main === fs.realpathSync(mainTex))?.payload ?? null;
  const same = (a, b) => !!a && !!b && fs.realpathSync(a) === fs.realpathSync(b);
  const menu = async () => {
    // The PDF's search beside it first: the viewer is loaded on its own, a little after the pane.
    await until(() => evalIn(c, `document.querySelector('.latex-view')?.dataset.view === "source" || !!document.querySelector('.documents-head .pdf-tools')`), 30000, "the PDF's own tools");
    await until(() => evalIn(c, `(() => { const b = document.querySelector('.documents-head .latex-export'); if (!b || b.disabled) return false; b.click(); return true; })()`), 20000, "the Export button");
    await until(() => evalIn(c, `!!document.querySelector('[role=menu][aria-label="Export"]')`), 10000, "the Export menu");
    return evalIn(c, `[...document.querySelectorAll('[role=menu][aria-label="Export"] [role=menuitem]')].map((b) => ({
      label: b.querySelector('.menu-label')?.textContent ?? '', detail: b.querySelector('.menu-detail')?.textContent ?? '', disabled: b.disabled }))`);
  };
  const shut = () => c.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 })
    .then(() => c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 }))
    .then(() => until(() => evalIn(c, `!document.querySelector('[role=menu][aria-label="Export"]')`), 5000, "the menu shut"));
  /** Chooses a row, and answers with what was handed to the save dialog: the file and the name offered. */
  const choose = async (label) => {
    const count = () => recording ? evalIn(c, `window.__saves.length`) : Promise.resolve(0);
    const saves = await count(), asked = dialogs.length;
    check(`the "${label}" row is there`, await evalIn(c, `(() => { const b = [...document.querySelectorAll('[role=menu][aria-label="Export"] [role=menuitem]')]
      .find((x) => x.querySelector('.menu-label')?.textContent === ${js(label)}); if (!b) return false; b.click(); return true; })()`));
    await until(async () => dialogs.length > asked && (!recording || (await count()) > saves), 180000, `the save dialog for ${label}`).catch(stalled);
    const offered = dialogs.at(-1)?.defaultPath ?? null;
    return { file: recording ? await evalIn(c, `window.__saves.at(-1)`) : byName(path.basename(offered ?? "")), offered, recorded: recording };
  };
  const focusEnd = () => evalIn(c, `(() => { const v = ${VIEW}(${js(SOURCE)}); const at = v.state.doc.line(v.state.doc.lines - 1).from;
    v.dispatch({ selection: { anchor: at } }); v.focus(); return true; })()`);
  await traceLatexRpc(c, evalIn);
  await record();

  try {
    const since0 = api.events.length;
    await api.call("latex.install", {});
    const ready = await until(() => api.events.slice(since0).find((e) => e.event === "latex.changed" && e.payload.state !== "installing"), 600000, "the install");
    check("the engine installed", ready.payload.state === "ready", ready.payload.state);

    // 1. Pictures first, so a later failure still leaves them.
    await size(2400, 1200);
    await look("dark");
    await open(mainTex);
    await pick(c, "Both");
    await pdfState("PDF up to date", "the first PDF");
    const rows = await menu();
    results.rows = rows;
    check("the menu offers the PDF, this .tex and the whole paper", js(rows.map((r) => r.label)) === js(["PDF", "main.tex", "Whole paper as ZIP"]), rows);
    await paneShot(c, "export-menu-realm-dark");
    await shut();
    await look("light");
    await menu();
    await paneShot(c, "export-menu-realm-light");
    await shut();
    fs.mkdirSync(path.join(home, "themes"), { recursive: true });
    fs.writeFileSync(path.join(home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
    await api.call("settings.set", { key: "ui.themeName.dark", value: "atomize-color-theme" });
    await reload();
    await size(2400, 1200);
    await open(mainTex);
    await pick(c, "Both");
    await look("dark");
    await pdfState("PDF up to date", "the PDF after the reload");
    await menu();
    await paneShot(c, "export-menu-atomize");

    // 2. The PDF, as built.
    const built = lastCompiled();
    const pdf = await choose("PDF");
    results.pdf = pdf;
    check("the PDF handed to the save dialog is the one the compile built", same(pdf.file, built?.pdfPath), { pdf, built: built?.pdfPath });
    check("the dialog offers main.pdf", pdf.offered?.endsWith("/main.pdf"), pdf.offered);
    const builtBytes = fs.readFileSync(built.pdfPath);
    check("it is byte for byte the built PDF", Buffer.compare(fs.readFileSync(pdf.file), builtBytes) === 0, builtBytes.length);
    fs.copyFileSync(pdf.file, path.join(OUT, "exported.pdf"));

    // 3. The whole paper as a ZIP.
    await menu();
    const zip = await choose("Whole paper as ZIP");
    results.zip = zip;
    check("the dialog offers the folder's name for a main file called main", zip.offered?.endsWith("/coffee.zip"), zip.offered);
    fs.copyFileSync(zip.file, path.join(OUT, "coffee.zip"));
    const listed = execFileSync("unzip", ["-Z1", zip.file], { encoding: "utf8" }).split("\n").filter(Boolean).sort();
    results.zipList = listed;
    check("the ZIP holds exactly the paper's files", js(listed) === js(EXPECTED), listed);
    check("it lacks the private file beside them", !listed.includes("diary.txt"), listed);
    const unpacked = fs.mkdtempSync(path.join(os.tmpdir(), "realm-latex-export-unpacked-"));
    execFileSync("unzip", ["-q", zip.file, "-d", unpacked]);
    const tectonic = path.join(home, "latex", "tectonic-0.17.0", "tectonic");
    let alone = { ok: false };
    try {
      execFileSync(tectonic, ["--untrusted", "--outdir", unpacked, "main.tex"], { cwd: unpacked, env: { PATH: "/usr/bin:/bin", HOME: unpacked, TECTONIC_CACHE_DIR: path.join(unpacked, ".cache") }, stdio: "pipe", timeout: 300000 });
      alone = { ok: fs.existsSync(path.join(unpacked, "main.pdf")) };
    } catch (e) {
      alone = { ok: false, error: String(e.stderr ?? e.message).slice(-800) };
    }
    results.zipCompiles = alone;
    check("the ZIP unpacked into an empty folder compiles by itself", alone.ok, alone);
    const toasts = await evalIn(c, `${STORE}.getState().toasts.map((t) => t.text)`);
    check("nothing was said to be left out", !toasts.some((t) => t.includes(" without ")), toasts);

    // 4. Typing, then exporting at once.
    const pages0 = pdfPages(builtBytes);
    await focusEnd();
    await typeText(c, "\\newpage Typed ");
    await menu();
    const typed = await choose("PDF");
    const typedBytes = fs.readFileSync(typed.file);
    results.typed = { ...typed, pagesBefore: pages0, pagesAfter: pdfPages(typedBytes) };
    check("typing then exporting at once gives a PDF with the typing in it", pdfPages(typedBytes) === pages0 + 1, results.typed);
    check("that PDF is the paper's build", same(typed.file, lastCompiled()?.pdfPath), typed.file);
    fs.copyFileSync(typed.file, path.join(OUT, "typed.pdf"));

    // 5. A broken paper offers the last good PDF.
    await pdfState("PDF up to date", "the typed PDF on screen");
    fs.writeFileSync(mainTex, PAPER["main.tex"].replace("\\coffeetitle", "\\coffeetitle\n\\notacommand"));
    await pdfState("Showing the last good PDF", "the failed compile");
    const broken = await menu();
    results.broken = broken;
    check("a broken paper offers the last PDF that worked, in those words", broken[0]?.label === "Last PDF that worked" && broken[0]?.detail === "The paper does not compile now", broken[0]);
    await paneShot(c, "export-menu-broken-atomize");
    const last = await choose("Last PDF that worked");
    check("and saves that one", Buffer.compare(fs.readFileSync(last.file), typedBytes) === 0, last);

    // 6. Another space cannot export this paper.
    const other = await api.call("spaces.create", { profileId: space.profileId, name: "Elsewhere", icon: "folder" });
    const refused = await api.call("latex.exportPaper", { spaceId: other.id, project: paper, main: "main.tex" }).then(() => null, (e) => e.message);
    check("another space cannot export this paper", refused !== null && /not in this space's folders/.test(refused), refused);

    // 7. The Source view, where the head's tools stay for Export.
    fs.writeFileSync(mainTex, PAPER["main.tex"]);
    await pdfState("PDF up to date", "the mended paper");
    await pick(c, "Source");
    const there = await until(() => evalIn(c, `!!document.querySelector('.documents-head .latex-export')`), 10000, "Export in Source").catch(() => false);
    check("Export is there in the Source view", there);
    await menu();
    await paneShot(c, "export-menu-source-atomize");
    await shut();
    // From the source alone, where no PDF is being made: the export makes it.
    await focusEnd();
    await typeText(c, "\\newpage Source ");
    await menu();
    const fromSource = await choose("PDF");
    const sourcePages = pdfPages(fs.readFileSync(fromSource.file));
    check("exporting from the Source view makes the PDF with the typing in it", sourcePages === pages0 + 1, { ...fromSource, pages: sourcePages });

    // 8. A pane too narrow for Both: Export is a row of More, and the menu it opens saves the same files.
    await size(1280, 900);
    await until(() => evalIn(c, `document.querySelectorAll('.documents-modes[aria-label="View"] button').length === 2`), 10000, "the narrow switch").catch(stalled);
    await pick(c, "PDF");
    await pdfState("PDF up to date", "the narrow pane");
    check("a narrow head has no Export button", !(await evalIn(c, `!!document.querySelector('.documents-head .latex-export')`)));
    await evalIn(c, `(document.querySelector('.documents-head .documents-more').click(), true)`);
    const folded = await until(() => evalIn(c, `(() => { const b = [...document.querySelectorAll('[role=menuitem]')].find((x) => x.querySelector('.menu-label')?.textContent === "Export…"); if (!b) return false; b.click(); return true; })()`), 10000, "Export… in More").catch(() => false);
    check("More has Export… in a narrow head", folded);
    const narrowMenu = await until(() => evalIn(c, `(() => { const m = document.querySelector('[role=menu][aria-label="Export"]'); if (!m) return null;
      const more = document.querySelector('.documents-head .documents-more').getBoundingClientRect(), r = m.getBoundingClientRect();
      return { rows: [...m.querySelectorAll('[role=menuitem] .menu-label')].map((x) => x.textContent), top: Math.round(r.top), moreBottom: Math.round(more.bottom), right: Math.round(r.right), moreRight: Math.round(more.right), focused: m.contains(document.activeElement) }; })()`), 10000, "the Export menu from More").catch(() => null);
    check("Export… opens the Export menu under More, with the keyboard in it", narrowMenu !== null && narrowMenu.rows.length === 3 && narrowMenu.top >= narrowMenu.moreBottom && narrowMenu.focused, narrowMenu);
    await paneShot(c, "export-menu-narrow-atomize");
    const fromMore = await choose("PDF");
    check("the PDF exported from More is the one the compile built", pdfPages(fs.readFileSync(fromMore.file)) === pages0 + 1, fromMore);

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
