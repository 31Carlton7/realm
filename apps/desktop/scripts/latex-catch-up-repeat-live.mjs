/**
 * Throwaway: repeats the two steps where the LaTeX pane once never caught up with a write from outside,
 * to count how often it happens and print where it stopped (lib/latex-stall.mjs).
 *   A. main.tex broken and shown; write it mended, at once open sections/data.tex and then main.tex.
 *   B. reload the window, open main.tex, write it broken.
 *   D. as latex-live-pdf-live's pictures: a narrow pane with a second paper open, theme names changed,
 *      reload, wide, open main.tex, the mode set and waited for, then main.tex written broken.
 *   E. main.tex open; the pane's watches dropped as an unmount drops them (documents.detach), the window
 *      reloaded so the pane mounts again, then main.tex written broken. 6 rounds.
 *   C. as A, with " more" typed on line 10 and compiled before the mended write, as latex-errors-live does.
 * 30 rounds of A and 15 of B (a reload is slow and a check has 12 minutes); LIVE_PARTS=a or b for one.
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
const OUT = process.env.LIVE_OUT ?? path.join(os.homedir(), ".cache", "realm-latex-catch-up-repeat-live");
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
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-latex-catch-up-repeat-"));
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
  const { c, api, space, window, stop } = await boot();
  const parts = (process.env.LIVE_PARTS || "a,b").split(",");
  const results = { a: [], b: [], c: [], d: [], e: [] };
  const size = (width, height) => c.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false });
  const look = async (mode) => {
    await until(async () => {
      if (await evalIn(c, `document.documentElement.dataset.mode === ${js(mode)}`)) return true;
      await api.call("settings.set", { key: "ui.theme", value: mode });
      return false;
    }, 10000, `mode ${mode}`, 1000);
    await sleep(600);
  };
  /** The pane's own calls since `from` that show it mounting again or letting go of its watches. */
  const mounts = (from) => evalIn(c, `(window.__latexTrace ?? []).filter((e) => e.at >= ${from} && (e.call === 'documents.get' || e.call === 'documents.detach')).map((e) => e.call)`);
  const dir = path.join(space.folderPath, "paper");
  const main = path.join(dir, "main.tex");
  const data = path.join(dir, "sections", "data.tex");
  fs.mkdirSync(path.join(dir, "sections"), { recursive: true });
  fs.writeFileSync(main, GOOD);
  fs.writeFileSync(data, DATA);
  let documentsId = null;
  const open = async (file = main) => {
    ({ documentsId } = await api.call("documents.openPath", { spaceId: space.id, path: file }));
    await until(() => evalIn(c, `document.querySelector('.documents-pane .documents-name')?.textContent === ${js(path.basename(file).replace(/\.[^.]+$/, ""))}`), 20000, `${path.basename(file)} open`);
  };
  const reload = async () => {
    await c.send("Page.reload");
    await until(() => evalIn(c, `!!document.querySelector('.app') && !document.querySelector('.onboarding')`), 30000, "the window after a reload");
    await window();
  };
  await traceLatexRpc(c, evalIn);
  const stall = () => latexStall(c, evalIn, api, { root: space.folderPath, view: `${VIEW}(${js(SOURCE)})` });
  const state = async () => evalIn(c, `(() => ({ row: document.querySelector('.latex-view [role=alert]')?.textContent ?? null,
    state: document.querySelector('.documents-state')?.textContent ?? null }))()`);
  const upToDate = (ms) => until(async () => { const s = await state(); return s.state?.endsWith("PDF up to date") && !s.row ? s : null; }, ms, "up to date");
  const failing = (ms) => until(async () => { const s = await state(); return s.row ? s : null; }, ms, "the error row");
  /** How long after `t` the server said main.tex changed, or null. */
  const seen = (since, t) => { const e = api.events.slice(since).find((x) => x.event === "documents.fileChanged" && x.payload.path.endsWith("main.tex")); return e ? e.at - t : null; };
  const round = async (part, n, wait, after) => {
    try { await wait(30000); return true; } catch {
      console.log(`STALLED ${part} round ${n}`);
      await stall();
      await after();
      return false;
    }
  };
  try {
    const since0 = api.events.length;
    await api.call("latex.install", {});
    const ready = await until(() => api.events.slice(since0).find((e) => e.event === "latex.changed" && e.payload.state !== "installing"), 600000, "the install");
    check("the engine installed", ready.payload.state === "ready", ready.payload.state);
    await c.send("Emulation.setDeviceMetricsOverride", { width: 2400, height: 1200, deviceScaleFactor: 2, mobile: false });
    await open();
    await pick(c, "Both");
    await upToDate(120000);

    for (const part of ["a", "c"]) if (parts.includes(part)) for (let n = 1; n <= 30; n++) {
      fs.writeFileSync(main, BROKEN);
      await failing(60000).catch(async (e) => { console.log(`SETUP ${part} round ${n}`); await stall(); throw e; });
      if (part === "c") {
        const before = api.events.length;
        await evalIn(c, `(() => { const v = ${VIEW}(${js(SOURCE)}); const at = v.state.doc.line(10).to; v.dispatch({ selection: { anchor: at } }); v.focus(); return true; })()`);
        await typeText(c, " more");
        await until(() => api.events.slice(before).find((e) => e.event === "latex.compiled"), 60000, "the recompile");
        await sleep(800);
        await failing(60000);
        await evalIn(c, `(() => { document.activeElement?.blur(); return true; })()`);
      }
      const since = api.events.length;
      const t = Date.now();
      fs.writeFileSync(main, GOOD);
      await open(data);
      await open(main);
      const ok = await round(part, n, upToDate, async () => {
        // Back to a known place: a new text, so every link has something new to carry.
        fs.writeFileSync(main, `${GOOD}% round ${n}\n`);
        await upToDate(120000).catch(async (e) => { console.log("NO RECOVERY"); await stall(); throw e; });
      });
      results[part].push({ n, ok, seenMs: seen(since, t) });
      console.log(`ROUND ${part} ${n} ${ok ? "ok" : "STALLED"} seen ${seen(since, t)} ms`);
      await evalIn(c, `(() => { document.querySelector('[aria-label="Close data.tex"]')?.click(); return true; })()`);
      await sleep(300);
    }

    if (parts.includes("b")) for (let n = 1; n <= 15; n++) {
      fs.writeFileSync(main, GOOD);
      await upToDate(60000).catch(() => {});
      await api.call("settings.set", { key: "ui.themeName.light", value: n % 2 ? "one" : "codex" });
      await reload();
      await c.send("Emulation.setDeviceMetricsOverride", { width: 2400, height: 1200, deviceScaleFactor: 2, mobile: false });
      await open();
      await api.call("settings.set", { key: "ui.theme", value: n % 2 ? "light" : "dark" });
      await upToDate(60000).catch(async (e) => { console.log(`SETUP b round ${n}`); await stall(); throw e; });
      const since = api.events.length;
      const t = Date.now();
      fs.writeFileSync(main, `${BROKEN}% round ${n}\n`);
      const ok = await round("b", n, failing, async () => {
        fs.writeFileSync(main, `${BROKEN}% round ${n} again\n`);
        await failing(60000).catch(async (e) => { console.log("NO RECOVERY"); await stall(); throw e; });
      });
      results.b.push({ n, ok, seenMs: seen(since, t) });
      console.log(`ROUND b ${n} ${ok ? "ok" : "STALLED"} seen ${seen(since, t)} ms`);
    }
    if (parts.includes("d")) {
      const other = path.join(dir, "the cooling of coffee in a paper cup.tex");
      fs.writeFileSync(other, GOOD.replace("\\input{sections/data}", ""));
      for (let n = 1; n <= 12; n++) {
        fs.writeFileSync(main, GOOD);
        await size(1280, 900);
        await open(other);
        await upToDate(60000).catch(() => {});
        await open();
        await upToDate(60000).catch(() => {});
        await look(n % 2 ? "dark" : "light");
        await size(2400, 1200);
        for (const [k, value] of Object.entries(n % 2 ? { "ui.themeName.light": "one", "ui.themeName.dark": "realm" } : { "ui.themeName.light": "codex", "ui.themeName.dark": "realm" })) await api.call("settings.set", { key: k, value });
        const from = Date.now();
        await reload();
        await size(2400, 1200);
        await open();
        await look(n % 2 ? "light" : "dark");
        await upToDate(60000).catch(async (e) => { console.log(`SETUP d round ${n}`); await stall(); throw e; });
        await sleep(500);
        const since = api.events.length;
        const t = Date.now();
        fs.writeFileSync(main, `${BROKEN}% round ${n}\n`);
        const ok = await round("d", n, failing, async () => {
          fs.writeFileSync(main, `${BROKEN}% round ${n} again\n`);
          await failing(60000).catch(async (e) => { console.log("NO RECOVERY"); await stall(); throw e; });
        });
        const m = await mounts(from);
        results.d.push({ n, ok, seenMs: seen(since, t), mounts: m });
        console.log(`ROUND d ${n} ${ok ? "ok" : "STALLED"} seen ${seen(since, t)} ms mounts ${js(m)}`);
      }
    }
    if (parts.includes("e")) for (let n = 1; n <= 6; n++) {
      fs.writeFileSync(main, GOOD);
      await open();
      await upToDate(60000).catch(() => {});
      await api.call("documents.detach", { documentsId });
      const from = Date.now();
      await reload();
      await size(2400, 1200);
      await until(() => evalIn(c, `document.querySelector('.documents-pane .documents-name')?.textContent === "main"`), 20000, "main.tex back after the reload");
      await upToDate(60000).catch(async (e) => { console.log(`SETUP e round ${n}`); await stall(); throw e; });
      await sleep(500);
      const since = api.events.length;
      const t = Date.now();
      fs.writeFileSync(main, `${BROKEN}% round ${n}\n`);
      const ok = await round("e", n, failing, async () => {
        await open();
        fs.writeFileSync(main, `${BROKEN}% round ${n} again\n`);
        await failing(60000).catch(async (e) => { console.log("NO RECOVERY"); await stall(); throw e; });
      });
      const m = await mounts(from);
      results.e.push({ n, ok, seenMs: seen(since, t), mounts: m });
      console.log(`ROUND e ${n} ${ok ? "ok" : "STALLED"} seen ${seen(since, t)} ms mounts ${js(m)}`);
    }
  } finally {
    console.log("RESULTS " + js(results));
    fs.writeFileSync(path.join(OUT, "results.json"), js(results, null, 2));
    await stop();
  }
  for (const part of parts) {
    const stalled = results[part].filter((r) => !r.ok).map((r) => r.n);
    check(`${part}: ${results[part].length} rounds, stalled in ${stalled.length}`, stalled.length === 0, stalled);
  }
  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
}

main().catch((e) => { console.error("FATAL", e.stack ?? e.message); process.exitCode = 1; })
  .finally(() => setTimeout(() => process.exit(process.exitCode ?? 0), 500));
