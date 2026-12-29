/**
 * Live check for a .tex file's first use: the offer to get the LaTeX engine, its download, Cancel,
 * Keep editing as plain text, and the PDF made once it is installed. Run after `pnpm build`:
 *   node apps/desktop/scripts/latex-first-use-live.mjs
 *
 * It DOWNLOADS the real pinned Tectonic (21.7 MB) and compiles with it, so it is meant for a GitHub
 * runner (live-check.yml), not a person's Mac. It boots the BUILT app on a scratch REALM_HOME with the
 * fake agent, opens paper/main.tex from the space's folder, and checks:
 *   1. the offer is shown and nothing is downloaded before the button is pressed
 *   2. Keep editing as plain text gives the source alone with the file's text, with no Source/PDF
 *      switch, and More > Make the PDF brings the offer back
 *   3. in Realm's light and dark, One light and Atomize: the offer, then the real button pressed and
 *      the download's progress in bytes; then Cancel pressed mid-download (back to the offer, no
 *      partial file left)
 *   4. pressed once more and left alone: installed, the file compiled and drawn by the PDF viewer, and
 *      the progress events per download counted (one per percent at most)
 *   5. the file broken on disk: the compile's first error over the source, then mended: the PDF again
 *
 * Ports: LIVE_CDP_PORT (9271) and LIVE_SERVER_PORT (8831). Touches only its scratch dir. Pictures and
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
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9271), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8831);
const OUT = process.env.LIVE_OUT ?? path.join(os.homedir(), ".cache", "realm-latex-first-use-live");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const js = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

const PAPER = [
  "\\documentclass{article}",
  "\\title{Newton's law of cooling}",
  "\\author{Problem set 3}",
  "\\begin{document}",
  "\\maketitle",
  "\\section{Model}",
  "A cup of coffee cools at a rate proportional to the difference between its temperature and the room's:",
  "\\[ \\frac{dT}{dt} = -k\\,(T - T_a). \\]",
  "\\section{Solution}",
  "Separating the variables gives \\(T(t) = T_a + (T_0 - T_a)\\,e^{-kt}\\).",
  "\\end{document}",
  "",
].join("\n");
const BROKEN = PAPER.replace("\\frac{dT}{dt}", "\\fracc{dT}{dt}");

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

/** What the pane shows for the .tex file. */
const pane = (c) => evalIn(c, `(() => {
  const q = (s) => document.querySelector(s);
  const track = q('.latex-track > i');
  return {
    title: q('.latex-first-use-title')?.textContent ?? null,
    cap: [...document.querySelectorAll('.latex-first-use-cap')].map((p) => p.textContent),
    buttons: [...document.querySelectorAll('.latex-first-use button')].map((b) => b.textContent),
    track: track ? track.style.width : null,
    // The source on screen: CodeMirror's view, from its content element, when its side is not hidden.
    source: (() => { const el = q('.documents-editor[data-kind="latex"] .cm-content'); const v = el && !el.closest('[data-hidden]') ? el.cmTile?.root?.view : null; return v ? v.state.doc.toString() : null; })(),
    view: [...document.querySelectorAll('.documents-modes[aria-label="View"] button')].map((b) => b.textContent + (b.getAttribute('aria-pressed') === 'true' ? '*' : '')),
    pdfPages: document.querySelectorAll('.pdf-page').length,
    alert: q('.latex-view [role=alert]')?.textContent ?? null,
  };
})()`);

const press = (c, label, scope = ".documents-pane") => evalIn(c, `(() => {
  const b = [...document.querySelectorAll(${js(scope)} + ' button, [role=menuitem]')].find((x) => x.textContent.trim() === ${js(label)});
  if (!b) return false; b.click(); return true; })()`);

async function boot() {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use, refusing to run`);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-latex-first-use-live-"));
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

async function main() {
  const { c, api, space, home, window, stop } = await boot();
  const results = { downloads: [] };
  const main = path.join(space.folderPath, "paper", "main.tex");
  fs.mkdirSync(path.dirname(main), { recursive: true });
  fs.writeFileSync(main, PAPER);
  const open = async () => {
    await api.call("documents.openPath", { spaceId: space.id, path: main });
    await until(() => evalIn(c, `!!document.querySelector('.documents-pane .documents-head')`), 20000, "the .tex file open");
  };
  const look = async (mode) => {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => evalIn(c, `document.documentElement.dataset.mode === ${js(mode)}`), 10000, `mode ${mode}`);
    await sleep(600);
  };
  const offer = () => until(async () => (await pane(c)).title === "Get the LaTeX engine", 20000, "the offer").catch(async (e) => {
    console.log("PANE " + js(await pane(c)) + " SERVER " + js(await api.call("latex.status", {})));
    throw e;
  });
  const latexDir = path.join(home, "latex");
  const partials = () => {
    const d = path.join(latexDir, "downloads");
    return fs.existsSync(d) ? fs.readdirSync(d) : [];
  };
  try {
    await look("light");
    await open();
    await offer();
    const first = await pane(c);
    check("the offer names Tectonic's size and its two answers", first.cap[0]?.includes("about 22 MB") && js(first.buttons) === js(["Download and make the PDF", "Keep editing as plain text"]), first);
    check("the head has Source and PDF, on PDF", js(first.view) === js(["Source", "PDF*"]), first.view);
    check("nothing is downloaded before the button is pressed", !fs.existsSync(path.join(latexDir, "downloads")) && !fs.existsSync(path.join(latexDir, "tectonic-0.17.0")));
    check("the server says missing", (await api.call("latex.status", {})).state === "missing");

    // 2. Plain text, and the way back.
    await press(c, "Keep editing as plain text");
    const plain = await until(async () => { const p = await pane(c); return p.source !== null ? p : null; }, 10000, "the plain text");
    check("Keep editing as plain text gives the file's text back in the source", plain.source === PAPER && plain.title === null, { title: plain.title });
    check("plain text has no Source and PDF switch", plain.view.length === 0, plain.view);
    await shot(c, "plain-text-light");
    await c.send("Page.reload");
    await until(() => evalIn(c, `!!document.querySelector('.app') && !document.querySelector('.onboarding')`), 30000, "the window after a reload");
    await window();
    await open();
    const kept = await until(async () => { const p = await pane(c); return p.source !== null ? p : null; }, 10000, "the source after a reload").catch(() => null);
    check("plain text is remembered across a reload", kept?.source === PAPER && kept?.title === null);
    await evalIn(c, `document.querySelector('.documents-head .documents-more').click(); true`);
    await sleep(300);
    check("More offers Make the PDF", await press(c, "Make the PDF", ".menu"));
    await offer();
    check("Make the PDF brings the offer back", true);

    // 3. The offer and the download in each look. On GitHub's runner the whole download takes under a
    // second, so it finishes after its picture; the engine is then taken off this scratch home and the
    // window reloaded, which brings the offer back.
    const reset = async (mode) => {
      await until(async () => (await api.call("latex.status", {})).state === "ready", 60000, "ready before the reset");
      await sleep(1500);
      fs.rmSync(path.join(latexDir, "tectonic-0.17.0"), { recursive: true, force: true });
      await c.send("Page.reload");
      await until(() => evalIn(c, `!!document.querySelector('.app') && !document.querySelector('.onboarding')`), 30000, "the window after the reset");
      await window();
      await open();
      await look(mode);
      await offer();
    };
    const settled = () => until(async () => {
      const p = await pane(c);
      return p.title === "Get the LaTeX engine" || p.title === "Making the PDF" || p.pdfPages ? p : null;
    }, 60000, "the download settled");
    const looks = [["light", "realm-light"], ["dark", "realm-dark"], ["light", "one-light"], ["dark", "atomize"]];
    for (const [mode, label] of looks) {
      if (label === "one-light") {
        fs.mkdirSync(path.join(home, "themes"), { recursive: true });
        fs.writeFileSync(path.join(home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
        for (const [key, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme" })) await api.call("settings.set", { key, value });
        await c.send("Page.reload");
        await until(() => evalIn(c, `!!document.querySelector('.app') && !document.querySelector('.onboarding')`), 30000, "the window after the reload");
        await window();
        await open();
      }
      await look(mode);
      await offer();
      await shot(c, `offer-${label}`);
      let shown = false;
      for (let attempt = 1; attempt <= 5 && !shown; attempt++) {
        const since = api.events.length;
        const pressedAt = Date.now();
        check(`the real button is pressed (${label}, try ${attempt})`, await press(c, "Download and make the PDF"));
        const moving = await until(async () => {
          const p = await pane(c);
          return p.title === "Getting the LaTeX engine" && p.track && p.track !== "0%" ? p : p.title === "Making the PDF" || p.pdfPages ? { done: true } : null;
        }, 60000, `progress (${label})`, 20);
        if (!moving.done) {
          await shot(c, `progress-${label}`);
          shown = true;
          check(`progress shows in bytes (${label})`, /^\d+\.\d of 22 MB\. Packages come next\.$/.test(moving.cap[0] ?? ""), moving.cap);
        }
        const after = await settled();
        const events = api.events.slice(since).filter((e) => e.event === "latex.changed" && e.payload.state === "installing").length;
        results.downloads.push({ label, events, ms: Date.now() - pressedAt });
        if (after.title !== "Get the LaTeX engine") await reset(mode);
      }
      check(`a picture of the download in progress (${label})`, shown);
    }

    // Cancel, pressed in the page the moment it shows, since a round trip per look can miss a download
    // this short.
    for (let attempt = 1; attempt <= 5 && !results.cancelledAfterMs; attempt++) {
      const since = api.events.length;
      const at = await evalIn(c, `(async () => {
        const find = (label) => [...document.querySelectorAll('.documents-pane button')].find((b) => b.textContent.trim() === label);
        find('Download and make the PDF').click();
        const t0 = performance.now();
        while (performance.now() - t0 < 20000) {
          const cancel = find('Cancel');
          if (cancel) { cancel.click(); return Math.round(performance.now() - t0); }
          await new Promise((r) => setTimeout(r, 2));
        }
        return -1;
      })()`);
      const after = await settled();
      const events = api.events.slice(since).filter((e) => e.event === "latex.changed");
      if (after.title === "Get the LaTeX engine") {
        results.cancelledAfterMs = at;
        check("Cancel mid-download goes back to the offer, with no partial file", partials().length === 0 && (await api.call("latex.status", {})).state === "missing",
          { pressedAfterMs: at, partials: partials(), last: events.at(-1)?.payload.state });
      } else {
        console.log(`INFO the download finished before Cancel (try ${attempt}, Cancel pressed after ${at} ms); taking the engine off and reloading`);
        await reset("dark");
      }
    }
    check("Cancel was pressed mid-download and the offer came back", !!results.cancelledAfterMs, results.cancelledAfterMs ?? null);

    // 4. Pressed once more and left alone. Atomize is the look from here.
    const since = api.events.length;
    const pressedAt = Date.now();
    await press(c, "Download and make the PDF");
    const ready = await until(() => api.events.slice(since).find((e) => e.event === "latex.changed" && e.payload.state !== "installing"), 600000, "the install");
    const installing = api.events.slice(since).filter((e) => e.event === "latex.changed" && e.payload.state === "installing");
    results.downloads.push({ label: "install", events: installing.length, bytes: ready.payload.totalBytes, ms: ready.at - pressedAt });
    check("installed", ready.payload.state === "ready", ready.payload);
    check("progress went out at most once per percent", installing.length <= 101 && installing.length > 1, installing.length);
    // After the install: a compile started before an earlier reset may still finish and answer.
    const compiled = await until(() => api.events.slice(since).find((e) => e.event === "latex.compiled" && e.at >= ready.at), 600000, "the first compile");
    results.firstCompile = { state: compiled.payload.state, ms: compiled.payload.durationMs, confined: compiled.payload.confined, errors: compiled.payload.errors };
    check("the file was compiled, confined, after the install", compiled.payload.state === "ok" && compiled.payload.confined === true, results.firstCompile);
    const drawn = await until(async () => { const p = await pane(c); return p.pdfPages > 0 ? p : null; }, 60000, "the PDF drawn");
    check("the PDF viewer shows it", drawn.pdfPages === 1 && drawn.title === null, drawn);
    await sleep(1500);
    await shot(c, "pdf-atomize");
    await look("light");
    await sleep(800);
    await shot(c, "pdf-one-light");

    // 5. Broken on disk, then mended.
    await until(async () => (await pane(c)).pdfPages > 0, 60000, "the PDF before the edit");
    // A reloaded pane mounts twice and its stray detach drops the file's watch; open it again. #1519 makes this unnecessary.
    await open();
    fs.writeFileSync(main, BROKEN);
    const brokenAt = Date.now();
    const failed = await until(async () => { const p = await pane(c); return p.alert ? p : null; }, 120000, "the compile's error").catch((e) => {
      console.log("COMPILED " + js(api.events.filter((x) => x.event === "latex.compiled" && x.at >= brokenAt).map((x) => ({ state: x.payload.state, errors: x.payload.errors }))));
      throw e;
    });
    // Since the live PDF (slice 4) the last good PDF stays under the row, whichever side was shown.
    check("a failed compile shows its first message, with its line, over the last good PDF", /line \d+/i.test(failed.alert) && failed.pdfPages > 0, { alert: failed.alert, pages: failed.pdfPages });
    await shot(c, "error-one-light");
    fs.writeFileSync(main, PAPER);
    await until(async () => { const p = await pane(c); return !p.alert && p.pdfPages > 0 ? p : null; }, 120000, "the PDF again");
    check("mended on disk, the PDF is back", true);

    // The default looks again (DEFAULT_SELECTION in packages/ui/src/themes.ts), for the PDF beside the mockups.
    for (const [key, value] of Object.entries({ "ui.themeName.light": "codex", "ui.themeName.dark": "realm" })) await api.call("settings.set", { key, value });
    await c.send("Page.reload");
    await until(() => evalIn(c, `!!document.querySelector('.app') && !document.querySelector('.onboarding')`), 30000, "the window after the reload");
    await window();
    await open();
    for (const mode of ["light", "dark"]) {
      await look(mode);
      await until(async () => (await pane(c)).pdfPages > 0, 60000, `the PDF (${mode})`);
      await sleep(1200);
      await shot(c, `pdf-realm-${mode}`);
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
