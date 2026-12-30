/**
 * Live check for an agent's edits to the open LaTeX file. Run after `pnpm build`:
 *   node apps/desktop/scripts/latex-agent-edits-live.mjs
 *
 * It DOWNLOADS the real pinned Tectonic and compiles with it, so it is meant for a GitHub runner
 * (live-check.yml), not a person's Mac. It boots the BUILT app on a scratch REALM_HOME twice: once to
 * set up two spaces and a scripted agent's session in each, and again with the scripted agent's steps
 * naming the paper by its real path. The agent's Edit is a real tool_call event, then the file changing
 * on disk, as a real agent's is. Checks:
 *   1. a change on disk with no agent call marks nothing
 *   2. the agent's Edit: its line green with a "+" by the number, the pill's words and Undo, and once
 *      the next PDF is in, a green ring on the passage; with the PDF alone, a green tick on the page map
 *   3. Undo puts the file on disk back byte for byte, keeping what was typed elsewhere
 *   4. typed inside the agent's lines, Undo changes nothing and says why
 *   5. an Edit naming the file by a path relative to the session's folder is the agent's too
 *   6. docs_state from the other space shows no paper, error or path of this one
 *   7. pictures: Realm dark and light, and Atomize
 * With LIVE_WIRED=1 (the head line applied) it also checks the head reads "Edited by the agent".
 *
 * Ports: LIVE_CDP_PORT (9487) and LIVE_SERVER_PORT (9005). Touches only its scratch dir. Pictures and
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
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9487), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 9005);
const OUT = process.env.LIVE_OUT ?? path.join(os.homedir(), ".cache", "realm-latex-agent-edits-live");
const WIRED = process.env.LIVE_WIRED === "1";
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const js = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

/** Enough paragraphs for a second page, so the page map is drawn. */
const FILLER = Array.from({ length: 30 }, (_, i) =>
  `Reading ${i + 1}: the thermometer in the cup said a little less than the time before, and the room stayed where it was, so the gap between the two kept closing at a rate that slowed as it went, which is what the model says it should do.`);
const TYPED_AT = String.raw`Newton's law of cooling says the rate at which an object loses heat is proportional to the difference between its temperature $T(t)$ and the temperature of the room $T_a$:`;
const SOLVED = String.raw`  t = \frac{1}{k}\ln\frac{T_0 - T_a}{50 - T_a} \approx 11.1 \text{ minutes}.`;
const GOOD = [
  String.raw`\documentclass[letterpaper]{article}`,
  String.raw`\usepackage{amsmath}`,
  String.raw`\begin{document}`,
  String.raw`\section{Cooling}`,
  TYPED_AT,
  String.raw`\begin{equation}`,
  String.raw`  \frac{dT}{dt} = -k\,\bigl(T - T_a\bigr), \qquad k > 0.`,
  String.raw`\end{equation}`,
  String.raw`Taking logarithms turns the fit into a straight line:`,
  String.raw`\[`,
  String.raw`  \ln\frac{T - T_a}{T_0 - T_a} = -k\,t .`,
  String.raw`\]`,
  String.raw`With $T_0 = 92^\circ$C, $T_a = 21^\circ$C and readings every two minutes, least squares gives $k \approx 0.081\,\text{min}^{-1}$. Solving $T(t) = 50^\circ$C for $t$,`,
  String.raw`\begin{equation}`,
  SOLVED,
  String.raw`\end{equation}`,
  "",
  String.raw`\section{Readings}`,
  "",
  ...FILLER.flatMap((p) => [p, ""]),
  String.raw`\end{document}`,
  "",
].join("\n");
/** The agent's line, under the solved equation, as in the mockup. */
const ADDED = String.raw`The gap $T - T_a$ halves every $t_{1/2} = \ln 2 / k \approx 8.6$ minutes, whatever the starting temperature.`;
const EDIT_OLD = `${SOLVED}\n\\end{equation}\n`;
const EDIT_NEW = `${EDIT_OLD}${ADDED}\n`;
const ADDED_LINE = GOOD.split("\n").indexOf("\\end{equation}", 15) + 2;
/** The relative-path edit's line, under the second section's head. */
const RELATIVE = "Each reading was taken at the rim of the cup.";
const PILL_REFUSED = "You've typed in the agent's lines, so Undo can't tell them apart";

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

const VIEW = `((sel) => { const el = document.querySelector(sel); return el?.cmTile?.root?.view ?? null; })`;
const SOURCE = ".latex-split > .latex-side:not(.latex-pdf-side) .cm-content";

const press = (c, label, scope = ".documents-pane") => evalIn(c, `(() => {
  const b = [...document.querySelectorAll(${js(scope)} + ' button, [role=menuitem]')].find((x) => x.textContent.trim() === ${js(label)});
  if (!b) return false; b.click(); return true; })()`);
const pick = (c, label) => press(c, label, '.documents-modes[aria-label="View"]');

/** A key as the keyboard sends it: down with its text, then up. */
async function key(c, k) {
  const code = /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : k === " " ? "Space" : "Period";
  const vk = k === " " ? 32 : k === "." ? 190 : k.toUpperCase().charCodeAt(0);
  const base = { key: k, code, windowsVirtualKeyCode: vk, modifiers: 0 };
  await c.send("Input.dispatchKeyEvent", { type: "keyDown", ...base, text: k });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", ...base });
}
const typeText = async (c, text) => { for (const ch of text) await key(c, ch); };

/** Starts the built app on `home`. `setup` runs first use and names the space "Live". */
async function launch(scratch, home, { setup, env = {} }) {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use, refusing to run`);
  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);', "await import(process.env.LIVE_MAIN);"].join("\n"));
  const electron = spawnLiveElectron([...UNTHROTTLED, wrapper], {
    env: {
      ...process.env, ...env,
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
    await c.send("Emulation.setDeviceMetricsOverride", { width: 2400, height: 1200, deviceScaleFactor: 2, mobile: false });
    await evalIn(c, `(() => { const r = document.documentElement; r.removeAttribute('data-window-inactive');
      new MutationObserver(() => r.removeAttribute('data-window-inactive')).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);
  };
  await window();
  if (setup) await setupLiveSpace({ eval: (expr) => evalIn(c, expr) }, "Live");
  await until(() => evalIn(c, `!!document.querySelector('.app')`), 30000, "the window");
  // Leave the first-run Ready screen for the ordinary window.
  await evalIn(c, `(async () => { const s = ${STORE}; s.setState({ onboardingSessionId: null }); await s.getState().setReduceMotion('off'); return true; })()`);
  await until(() => evalIn(c, `!!document.querySelector('.panel')`), 30000, "first pane");
  const api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  const stop = async () => {
    api.close(); c.close();
    electron.kill("SIGKILL");
    await sleep(500);
    reapPort(SERVER_PORT);
    // The next launch refuses a port still in use, and the server takes a moment to let go of its own.
    await until(async () => (await portFree(SERVER_PORT)) && portFree(CDP_PORT), 15000, "the ports free again");
  };
  return { c, api, window, stop };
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

/** What the source and the PDF show of the agent's edits, with the colours they are drawn in and the
 *  colours the theme names for them. */
const marks = (c) => evalIn(c, `(() => {
  const v = ${VIEW}(${js(SOURCE)});
  const lines = v ? [...v.contentDOM.querySelectorAll('.cm-line.cm-latex-added-line')] : [];
  const gutter = [...document.querySelectorAll('.documents-pane .cm-lineNumbers .cm-gutterElement.cm-latex-added')];
  const probe = document.createElement('span'); document.querySelector('.documents-pane').append(probe);
  probe.style.color = 'var(--green)'; const green = getComputedStyle(probe).color;
  probe.style.color = 'var(--green-tint)'; const tint = getComputedStyle(probe).color; probe.remove();
  const pill = document.querySelector('.latex-agent-pill');
  const ring = document.querySelector('.pdf-sync-ring[data-tone="added"]');
  const page = ring?.closest('.pdf-page');
  const rr = ring?.getBoundingClientRect(), pr = page?.getBoundingClientRect();
  const tick = document.querySelector('.pdf-map-mark[data-kind="added"]');
  return {
    file: document.querySelector('.documents-pane .documents-name')?.textContent ?? null,
    text: v ? v.state.doc.toString() : null,
    lines: lines.map((l) => l.textContent),
    lineNumbers: v ? lines.map((l) => v.state.doc.lineAt(v.posAtDOM(l)).number) : [],
    lineGround: lines[0] ? getComputedStyle(lines[0]).backgroundColor : null,
    gutter: gutter.map((g) => ({ n: g.textContent, plus: getComputedStyle(g, '::before').content, color: getComputedStyle(g, '::before').color })),
    green, tint,
    pill: pill ? { text: pill.querySelector('span')?.textContent ?? null, undo: !!pill.querySelector('.latex-agent-undo') } : null,
    ring: ring ? { page: Number(page?.dataset.page), color: getComputedStyle(ring).borderTopColor,
      x: (rr.left - pr.left) / pr.width, y: (rr.top - pr.top) / pr.height, w: rr.width / pr.width, h: rr.height / pr.height } : null,
    tick: tick ? getComputedStyle(tick).fill : null,
    pages: document.querySelectorAll('.latex-pdf-side .pdf-page').length, map: !!document.querySelector('.latex-pdf-side .pdf-map'),
    head: document.querySelector('.documents-pane .documents-state')?.textContent ?? null,
  };
})()`);

async function main() {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-latex-agent-edits-live-"));
  const home = path.join(scratch, "home");
  const results = {};
  try {
    // First boot: two spaces, a scripted agent's session in each, and where those sessions work.
    const first = await launch(scratch, home, { setup: true });
    const [space] = await first.api.call("spaces.list", {});
    const other = await first.api.call("spaces.create", { profileId: space.profileId, name: "Elsewhere", icon: "folder" });
    const { session: here } = await first.api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Paper", permissionMode: "default" });
    const { session: away } = await first.api.call("sessions.create", { spaceId: other.id, agentKind: "fake", title: "Away", permissionMode: "default" });
    await first.stop();
    const dir = path.join(here.cwd, "paper");
    const main = path.join(dir, "main.tex");
    console.log("PLACES " + js({ spaceFolder: space.folderPath, sessionCwd: here.cwd, main }));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(main, GOOD);
    const script = [
      { on: "AE1 add the halving line", emit: [
        { kind: "tool", name: "Edit", input: { file_path: main, old_string: EDIT_OLD, new_string: EDIT_NEW }, result: "The file has been updated.", apply: true },
        { kind: "text", text: "Added it under the solved equation." },
      ] },
      { on: "AE3 relative", emit: [
        { kind: "tool", name: "Edit", input: { file_path: path.relative(here.cwd, main), old_string: "\\section{Readings}\n", new_string: `\\section{Readings}\n${RELATIVE}\n` }, result: "The file has been updated.", apply: true },
      ] },
      { on: "AE4 docs state", emit: [{ kind: "call", tool: "realm-docs__docs_state", input: {} }] },
    ];
    const scriptFile = path.join(scratch, "fake-script.json");
    fs.writeFileSync(scriptFile, js(script));

    // Second boot, with the agent's steps.
    const { c, api, window, stop } = await launch(scratch, home, { setup: false, env: { REALM_FAKE_SCRIPT: scriptFile } });
    try {
      const open = async () => {
        await api.call("documents.openPath", { spaceId: space.id, path: main });
        await until(() => evalIn(c, `document.querySelector('.documents-pane .documents-name')?.textContent === "main"`), 20000, "main.tex open");
      };
      const look = async (mode) => {
        await until(async () => {
          if (await evalIn(c, `document.documentElement.dataset.mode === ${js(mode)}`)) return true;
          await api.call("settings.set", { key: "ui.theme", value: mode });
          return false;
        }, 10000, `mode ${mode}`, 1000);
        await sleep(600);
      };
      await traceLatexRpc(c, evalIn);
      const stalled = async (e) => { console.log("MARKS " + js({ ...(await marks(c)), text: undefined })); await latexStall(c, evalIn, api, { root: space.folderPath, view: `${VIEW}(${js(SOURCE)})` }); throw e; };
      const upToDate = () => until(async () => (await marks(c)).head?.endsWith("PDF up to date"), 120000, "up to date").catch(stalled);
      /** Waits for the editor to hold what is on disk, and for nothing to be waiting to save. */
      const settled = (tag) => until(async () => {
        const m = await marks(c);
        return m.text === fs.readFileSync(main, "utf8") && !/Saving/.test(m.head ?? "") ? m : null;
      }, 20000, tag).catch(stalled);
      const send = async (session, text) => {
        await api.call("sessions.send", { id: session.id, text });
        await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle", 20000, `${text}: idle`);
      };
      const lineEnd = (n) => evalIn(c, `(() => { const v = ${VIEW}(${js(SOURCE)}); const at = v.state.doc.line(${n}).to; v.dispatch({ selection: { anchor: at }, scrollIntoView: true }); v.focus(); return true; })()`);
      const caretAt = (needle) => evalIn(c, `(() => { const v = ${VIEW}(${js(SOURCE)}); const at = v.state.doc.toString().indexOf(${js(needle)}); v.dispatch({ selection: { anchor: at } }); v.focus(); return at; })()`);

      const since0 = api.events.length;
      await api.call("latex.install", {});
      const ready = await until(() => api.events.slice(since0).find((e) => e.event === "latex.changed" && e.payload.state !== "installing"), 600000, "the install");
      check("the engine installed", ready.payload.state === "ready", ready.payload.state);
      await look("dark");
      await open();
      await pick(c, "Both");
      await upToDate();

      // 1. A change on disk with no agent call marks nothing. (First, before any call in the window.)
      fs.writeFileSync(main, GOOD.replace("\\section{Readings}\n", "\\section{Readings}\n% a note from another editor\n"));
      await until(async () => (await marks(c)).text?.includes("% a note from another editor"), 20000, "the outside change").catch(stalled);
      await sleep(800);
      const outside = await marks(c);
      check("a change on disk with no agent call marks no line and shows no pill", outside.lines.length === 0 && outside.gutter.length === 0 && outside.pill === null, { lines: outside.lines, pill: outside.pill });
      fs.writeFileSync(main, GOOD);
      await until(async () => (await marks(c)).text === GOOD, 20000, "back to the paper").catch(stalled);
      await upToDate();

      // 2. The agent's Edit, as a real call: the tool_call event, then the file changing on disk.
      let since = api.events.length;
      await send(here, "AE1 add the halving line");
      const call = api.events.slice(since).find((e) => e.event === "session.event" && e.payload.event.type === "tool_call" && e.payload.event.payload.name === "Edit");
      check("the agent's Edit came as a session tool_call naming the open file", call?.payload.event.payload.input.file_path === main, call?.payload.event.payload.input.file_path);
      check("the Edit changed the file on disk", fs.readFileSync(main, "utf8") === GOOD.replace(EDIT_OLD, EDIT_NEW));
      const edited = await until(async () => { const m = await marks(c); return m.pill ? m : null; }, 20000, "the pill").catch(stalled);
      check("the agent's line, and only it, is on the green ground", js(edited.lines) === js([ADDED]) && edited.lineGround === edited.tint, { lines: edited.lines, ground: edited.lineGround, tint: edited.tint });
      check("its number carries a green \"+\"", edited.gutter.length === 1 && edited.gutter[0].plus === '"+"' && edited.gutter[0].color === edited.green && Number(edited.gutter[0].n) === ADDED_LINE, edited.gutter);
      check("the pill says \"1 line added by the agent\" with Undo", edited.pill.text === "1 line added by the agent" && edited.pill.undo, edited.pill);
      if (WIRED) check("the head reads \"Edited by the agent\"", edited.head?.startsWith("Edited by the agent · "), edited.head);
      const ringed = await until(async () => { const m = await marks(c); return m.ring ? m : null; }, 60000, "the green ring").catch(stalled);
      const box = await api.call("latex.syncToPdf", { spaceId: space.id, project: dir, main: "main.tex", file: main, line: ADDED_LINE });
      const mid = box && { x: (box.x + box.w / 2) / 612, y: (box.y + box.h / 2) / 792 };
      const r = ringed.ring;
      results.ring = { ring: r, place: box, mid };
      check("the ring is green", r.color === ringed.green, { ring: r.color, green: ringed.green });
      check("the ring is round the edited passage in the new PDF", !!mid && r.page === box.page && mid.x >= r.x && mid.x <= r.x + r.w && mid.y >= r.y - 0.005 && mid.y <= r.y + r.h + 0.005, results.ring);
      await upToDate();
      await paneShot(c, "agent-edit-realm-dark");
      // The page map stands only beside a PDF 560 px wide or more, which Both is not at this width.
      results.mapInBoth = { map: ringed.map, pdfWidth: await evalIn(c, `Math.round(document.querySelector('.latex-pdf-side')?.getBoundingClientRect().width ?? 0)`) };
      console.log("MAP_IN_BOTH " + js(results.mapInBoth));
      await pick(c, "PDF");
      const ticked = await until(async () => { const m = await marks(c); return m.tick ? m : null; }, 20000, "the tick with the PDF alone").catch(stalled);
      check("with the PDF alone, the ring stays and the page map has a green tick", ticked.ring !== null && ticked.tick === ticked.green, { ring: !!ticked.ring, tick: ticked.tick, green: ticked.green });
      await paneShot(c, "agent-edit-pdf-realm-dark");
      await pick(c, "Both");
      await look("light");
      await paneShot(c, "agent-edit-realm-light");
      const light = await marks(c);
      check("in light the line and ring are the theme's green", light.lineGround === light.tint && light.ring?.color === light.green, { ground: light.lineGround, tint: light.tint, ring: light.ring?.color, green: light.green });
      await look("dark");

      // 3. Typing elsewhere, saved; then Undo puts the file back byte for byte with the typing kept.
      await lineEnd(5);
      await typeText(c, " ok");
      const typed = GOOD.replace(TYPED_AT, `${TYPED_AT} ok`);
      await until(() => fs.readFileSync(main, "utf8") === typed.replace(EDIT_OLD, EDIT_NEW), 20000, "the typing saved").catch(stalled);
      const kept = await marks(c);
      check("the marks stay through the editor's own save", js(kept.lines) === js([ADDED]) && kept.pill?.text === "1 line added by the agent", { lines: kept.lines, pill: kept.pill });
      await press(c, "Undo", ".latex-agent-pill");
      await until(() => fs.readFileSync(main, "utf8") === typed, 20000, "the Undo saved").catch(async (e) => {
        console.log("DISK " + js(fs.readFileSync(main, "utf8").slice(0, 1500)));
        await stalled(e);
      });
      check("after Undo the file on disk is the paper as it was, with the typing kept, byte for byte", Buffer.compare(fs.readFileSync(main), Buffer.from(typed)) === 0);
      await upToDate();
      await sleep(1000);
      const undone = await marks(c);
      check("after Undo no line is marked, the pill, the ring and the tick are gone", undone.lines.length === 0 && undone.pill === null && undone.ring === null && undone.tick === null, { lines: undone.lines, pill: undone.pill, ring: undone.ring, tick: undone.tick });

      // 4. Typed inside the agent's line: Undo refuses, with words, and changes nothing.
      await send(here, "AE1 add the halving line");
      await until(async () => (await marks(c)).pill, 20000, "the pill again").catch(stalled);
      await caretAt("halves");
      await typeText(c, "quickly ");
      const inside = typed.replace(EDIT_OLD, EDIT_NEW).replace("halves", "quickly halves");
      await until(() => fs.readFileSync(main, "utf8") === inside, 20000, "the typing inside saved").catch(stalled);
      await press(c, "Undo", ".latex-agent-pill");
      await sleep(1500);
      const refused = await marks(c);
      check("typed inside the agent's line, Undo says why and offers no Undo", refused.pill?.text === PILL_REFUSED && !refused.pill.undo, refused.pill);
      check("and the file is as typed, byte for byte", fs.readFileSync(main, "utf8") === inside && refused.text === inside);
      await paneShot(c, "agent-edit-refused-realm-dark");

      // 5. An Edit naming the file relative to the session's folder.
      await settled("clean before the relative edit");
      await send(here, "AE3 relative");
      const rel = await until(async () => { const m = await marks(c); return m.lines.includes(RELATIVE) ? m : null; }, 20000, "the relative edit marked").catch(stalled);
      check("an Edit naming the file relative to the session's folder marks its line", rel.lines.includes(RELATIVE), { lines: rel.lines, pill: rel.pill });

      // 6. docs_state from each space, after a failed compile here.
      await settled("clean before the broken compile");
      since = api.events.length;
      fs.writeFileSync(main, GOOD.replace("\\section{Readings}\n", "\\section{Readings}\n\\nosuchcommand\n"));
      await until(() => api.events.slice(since).find((e) => e.event === "latex.compiled" && e.payload.state === "failed"), 120000, "the failed compile").catch(stalled);
      const stateIn = async (session) => {
        const at = api.events.length;
        await send(session, "AE4 docs state");
        const ev = api.events.slice(at).find((e) => e.event === "session.event" && e.payload.sessionId === session.id && e.payload.event.type === "tool_result");
        return ev?.payload.event.payload.content ?? "";
      };
      const mine = await stateIn(here);
      const theirs = await stateIn(away);
      results.docsState = { mine, theirs };
      console.log("DOCS_STATE " + js(results.docsState));
      check("docs_state in this space lists the paper as failing, with its error", mine.includes(`\n  - ${fs.realpathSync(main)}: fails\n`) && /nosuchcommand|Undefined control sequence/.test(mine), mine);
      check("docs_state from the other space shows no paper, error or path of this one",
        !theirs.includes("main.tex") && !theirs.includes(dir) && !/nosuchcommand|Undefined control sequence|LaTeX papers/.test(theirs) && !/\.pdf\b/.test(theirs), theirs);
      check("docs_state gives no PDF path in either space", !/\.pdf\b/.test(mine) && !/\.pdf\b/.test(theirs));

      // 7. Atomize: the theme set, then the window reloaded and the file opened again.
      fs.writeFileSync(main, GOOD);
      await until(async () => (await marks(c)).text === GOOD, 20000, "the paper again").catch(stalled);
      fs.mkdirSync(path.join(home, "themes"), { recursive: true });
      fs.writeFileSync(path.join(home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
      await api.call("settings.set", { key: "ui.themeName.dark", value: "atomize-color-theme" });
      await c.send("Page.reload");
      await until(() => evalIn(c, `!!document.querySelector('.app')`), 30000, "the window after a reload");
      await window();
      await evalIn(c, `(() => { ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);
      await until(() => evalIn(c, `!!document.querySelector('.panel')`), 30000, "the pane after a reload");
      await open();
      await pick(c, "Both");
      await upToDate();
      await send(here, "AE1 add the halving line");
      const atomize = await until(async () => { const m = await marks(c); return m.ring && m.pill ? m : null; }, 60000, "Atomize's ring").catch(stalled);
      check("in Atomize the line and ring are the theme's green", atomize.lineGround === atomize.tint && atomize.ring.color === atomize.green, { ground: atomize.lineGround, tint: atomize.tint, ring: atomize.ring.color, green: atomize.green });
      await upToDate();
      await paneShot(c, "agent-edit-atomize");
      await pick(c, "PDF");
      const atomizeTick = await until(async () => { const m = await marks(c); return m.tick ? m : null; }, 20000, "Atomize's tick").catch(stalled);
      check("in Atomize the tick is the theme's green", atomizeTick.tick === atomizeTick.green, { tick: atomizeTick.tick, green: atomizeTick.green });
      await paneShot(c, "agent-edit-pdf-atomize");

      const errs = c.events.filter((e) => /^(ERROR|EXC)/.test(e) && !e.includes("Autofill"));
      check("no renderer errors", errs.length === 0, errs.slice(0, 6));
    } finally {
      await stop();
    }
  } finally {
    fs.writeFileSync(path.join(OUT, "results.json"), js(results, null, 2));
    // Tectonic may still be writing its package cache as the app goes.
    try { fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch (e) { console.log(`left ${scratch}: ${e.message}`); }
  }
  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
}

main().catch((e) => { console.error("FATAL", e.stack ?? e.message); process.exitCode = 1; })
  .finally(() => setTimeout(() => process.exit(process.exitCode ?? 0), 500));
