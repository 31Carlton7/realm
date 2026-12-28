/**
 * Live check for an agent's page and marks on a PDF (docs_open with a page, docs_mark). Run after
 * `pnpm build`:   node apps/desktop/scripts/pdf-agent-marks-live.mjs
 *
 * Boots the BUILT app on a scratch REALM_HOME and calls the realm-docs tools AS a session, through the
 * session's own gateway, so nothing is billed and no model is in the loop. The gateway's address and
 * token are read from what Realm writes to the stub ACP agent (its wrapper copies its stdin into the
 * scratch dir, never printed or uploaded), so the chat on screen shows no dump of them. It checks:
 *   1. a 600-page book opens at page 300, and no page far from 300 is drawn on the way
 *   2. an open book moves to page 120 without reopening and keeps its zoom; moved again from behind
 *      another tab, it comes to the front at page 450
 *   3. a quote highlighted, a note (markup in it shown as text) and a box, on page 5 of a lecture;
 *      a quote that is not there is refused; the file on disk is byte for byte the same
 *   4. the marks are their own kind on the page map
 *   5. Clear marks clears them; an agent's clear clears its own; a closed and reopened tab has none
 *   6. scrolling the book with no marks and with a mark on every tenth page, six rounds each after a
 *      warm-up in swapped order, the median fps with marks within 15% of none; dropped frames, script,
 *      layout and style ms per second reported beside it, and the time from the 60th mark to its quote drawn
 *   7. whole-window pictures in One (light) and Atomize (dark), set through settings and a reload,
 *      after which the marks made before the reload are gone, with one note folded in a second picture
 *
 * Ports: LIVE_CDP_PORT (9243) and LIVE_SERVER_PORT (8803). Touches only its scratch dir. Pictures and
 * results go to LIVE_OUT.
 */
import { connect } from "node:net";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { manyPagesPdf, textPdf } from "./pdf-fixtures.mjs";
import { spawnLiveElectron, reapPort } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9243), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8803);
const OUT = process.env.LIVE_OUT ?? path.join(os.homedir(), ".cache", "realm-pdf-agent-marks-live");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const js = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });
const sdk = (rel) => import(pathToFileURL(path.join(repoRoot, "apps/server/node_modules/@modelcontextprotocol/sdk/dist/esm", rel)).href);
const { Client } = await sdk("client/index.js");
const { StreamableHTTPClientTransport } = await sdk("client/streamableHttp.js");

const portFree = (port) => new Promise((resolve) => {
  const s = connect({ port, host: "127.0.0.1" });
  s.once("connect", () => { s.destroy(); resolve(false); });
  s.once("error", () => resolve(true));
});

async function until(fn, ms, tag) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout:${tag}`);
    await sleep(150);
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

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
  return {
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
  const r = await c.send("Page.captureScreenshot", { format: "png" });
  const p = path.join(OUT, `${name}.png`);
  fs.writeFileSync(p, Buffer.from(r.data, "base64"));
  console.log("SCREENSHOT " + p);
}

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.background": "off", "ui.paneAlpha": 100, "ui.backgroundOriginal": false };
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

/** The viewer as it stands: the file showing, its page field, its zoom readout, and the marks drawn. */
const viewer = (c) => evalIn(c, `(() => {
  const v = document.querySelector('.pdf-view');
  const marks = (kind) => [...(document.querySelector('.pdf-map-mark[data-kind="' + kind + '"]')?.getAttribute('d') ?? '').matchAll(/M[\\d.]+ ([\\d.]+)h/g)].length;
  return { name: document.querySelector('.documents-name')?.textContent ?? null, field: document.querySelector('.pdf-page-field')?.value ?? null,
    zoom: document.querySelector('.pdf-glass-val')?.textContent ?? null, top: v?.scrollTop ?? null,
    highlights: document.querySelectorAll('.pdf-agent-highlight').length, boxes: document.querySelectorAll('.pdf-agent-box').length,
    notes: [...document.querySelectorAll('.pdf-agent-note')].map((n) => ({ text: n.textContent, children: n.children.length })),
    mapAgent: marks('agent'), clear: !!document.querySelector('.pdf-clear-marks') };
})()`);

const fieldIs = (c, page) => until(async () => (await viewer(c)).field === String(page), 10000, `page ${page}`);

/** Every page given a bitmap from now on, by its index. */
const watchPainted = (c) => evalIn(c, `(() => { window.__painted = new Set(); window.__paintWatch?.disconnect();
  const pages = () => [...document.querySelectorAll('.pdf-page')];
  window.__paintWatch = new MutationObserver((ms) => { const all = pages(); for (const m of ms) if (m.target.hasAttribute('data-painted')) window.__painted.add(all.indexOf(m.target)); });
  window.__paintWatch.observe(document.querySelector('.pdf-pages'), { subtree: true, attributes: true, attributeFilter: ['data-painted'] }); return true; })()`);
const painted = (c) => evalIn(c, `[...window.__painted].sort((a, b) => a - b)`);

async function scrollBook(c, label) {
  const mid = await evalIn(c, `(() => { const r = document.querySelector('.pdf-view').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
  await evalIn(c, `(() => { const t = window.__ticks = []; window.__timing = true;
    const tick = (now) => { t.push(now); if (window.__timing) requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true; })()`);
  const metric = async () => Object.fromEntries((await c.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  const before = await metric(), started = Date.now();
  for (let i = 0; i < 200; i++) {
    await c.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: mid.x, y: mid.y, deltaX: 0, deltaY: 300 });
    await sleep(16);
  }
  await sleep(200);
  const ticks = await evalIn(c, `(window.__timing = false, window.__ticks)`);
  const after = await metric(), secs = (Date.now() - started) / 1000;
  const perSec = (k) => Math.round(((after[k] - before[k]) * 1000) / secs);
  const gaps = ticks.slice(1).map((t, i) => t - ticks[i]);
  const usual = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
  const row = { label, fps: +((ticks.length - 1) / ((ticks.at(-1) - ticks[0]) / 1000)).toFixed(1), worstGapMs: Math.round(Math.max(...gaps)),
    dropped: gaps.filter((g) => g > usual * 1.5).length, scriptMsPerS: perSec("ScriptDuration"), layoutMsPerS: perSec("LayoutDuration"),
    styleMsPerS: perSec("RecalcStyleDuration"), page: Number((await viewer(c)).field) };
  console.log("SCROLL " + js(row));
  return row;
}

async function boot() {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use, refusing to run`);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-pdf-agent-marks-live-"));
  const agent = path.join(scratch, "fake-acp");
  fs.writeFileSync(agent, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "fake-acp 0.0.0"; exit 0; fi\ntee -a "${path.join(scratch, "acp-in.jsonl")}" | "${process.execPath}" "${path.join(repoRoot, "packages/adapters/src/acp/fixtures/fake-acp-agent.mjs")}" "$@"\n`);
  fs.chmodSync(agent, 0o755);
  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);', "await import(process.env.LIVE_MAIN);"].join("\n"));
  const home = path.join(scratch, "home");
  const electron = spawnLiveElectron([...UNTHROTTLED, wrapper], {
    env: {
      ...process.env,
      REALM_HOME: home, REALM_HTML_MENUS: "1", REALM_ENABLE_FAKE_AGENT: "1", REALM_GEMINI_BIN: agent,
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
  const folder = await until(() => {
    const walk = (d, depth) => {
      if (depth > 3) return null;
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (!e.isDirectory() || e.name.startsWith(".")) continue;
        const p = path.join(d, e.name);
        if (e.name.toLowerCase() === "live") return p;
        const r = walk(p, depth + 1); if (r) return r;
      }
      return null;
    };
    try { return walk(home, 0); } catch { return null; }
  }, 10000, "space folder");
  fs.writeFileSync(path.join(folder, "lecture.pdf"), textPdf(40, 30));
  fs.writeFileSync(path.join(folder, "book.pdf"), manyPagesPdf(600));

  const api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "acp:gemini", title: "PDF marks live check", permissionMode: "default" });
  await until(() => evalIn(c, `[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes("PDF marks live check"))`), 20000, "session row");
  await evalIn(c, `(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes("PDF marks live check")).click(); return true; })()`);
  // An ordinary first turn starts the agent; session/new carries the gateway.
  await api.call("sessions.send", { id: session.id, text: "Which page has the lighthouse line?", attachments: [], mentions: [] });
  const gw = await until(() => {
    let lines = [];
    try { lines = fs.readFileSync(path.join(scratch, "acp-in.jsonl"), "utf8").split("\n"); } catch { return null; }
    for (const line of lines.reverse()) {
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      const realm = /^session\/(new|load)$/.test(msg.method) && msg.params?.mcpServers?.find((s) => s.name === "realm");
      if (realm) return realm;
    }
    return null;
  }, 30000, "the gateway in the agent's session/new");
  const client = new Client({ name: "pdf-agent-marks-live", version: "1.0.0" }, { capabilities: {} });
  await client.connect(new StreamableHTTPClientTransport(new URL(gw.url), { requestInit: { headers: Object.fromEntries(gw.headers.map((h) => [h.name, h.value])) } }));
  const tool = async (name, args) => {
    const r = await client.callTool({ name: `realm-docs__${name}`, arguments: args }, undefined, { timeout: 60000 });
    const text = r.content.map((x) => x.text ?? "").join("");
    console.log(`TOOL ${name} ${js(args)} -> ${r.isError ? "ERROR " : ""}${text}`);
    return { text, isError: !!r.isError };
  };
  const stop = async () => {
    await client.close().catch(() => {});
    api.close(); c.close();
    electron.kill("SIGKILL");
    await sleep(500);
    reapPort(SERVER_PORT);
    fs.rmSync(scratch, { recursive: true, force: true });
  };
  return { c, api, tool, stop, home, folder, window, session };
}

async function main() {
  const { c, api, tool, stop, home, folder, window, session } = await boot();
  const sha = (name) => createHash("sha256").update(fs.readFileSync(path.join(folder, name))).digest("hex");
  const results = {};
  try {
    // 1. First open, at page 300 of 600.
    const r1 = await tool("docs_open", { path: "book.pdf", page: 300 });
    check("docs_open book.pdf at page 300 answers", !r1.isError && r1.text.includes("at page 300"), r1.text);
    await until(() => evalIn(c, `!!document.querySelector('.pdf-pages')`), 20000, "the book's pages");
    await watchPainted(c);
    await fieldIs(c, 300);
    await sleep(1500);
    let drawn = await painted(c);
    check("the book opened at page 300, drawing only pages near it", drawn.length > 0 && drawn.every((i) => i >= 290 && i <= 310), drawn);
    const past = await tool("docs_open", { path: "book.pdf", page: 601 });
    check("page 601 of 600 is refused by naming the count", past.isError && past.text.includes("has 600 pages"), past.text);

    // 2. Already open: zoom in, then move it. No reopen, same zoom, nothing between drawn.
    await evalIn(c, `document.querySelector('.pdf-view').focus(); window.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true })); true`);
    await sleep(600);
    const zoomed = (await viewer(c)).zoom;
    await evalIn(c, `window.__sameDoc = document.querySelector('.pdf-pages'); true`);
    await watchPainted(c);
    await tool("docs_open", { path: "book.pdf", page: 120 });
    await fieldIs(c, 120);
    await sleep(1200);
    const v2 = await viewer(c);
    drawn = await painted(c);
    check("an open book moves to page 120 and keeps its zoom", v2.zoom === zoomed && zoomed !== "Fit width", { zoomed, now: v2.zoom });
    check("it moved without reopening", await evalIn(c, `window.__sameDoc === document.querySelector('.pdf-pages')`));
    check("the move drew no page between where it was and 120", drawn.every((i) => i <= 130 || i >= 290), drawn);

    // Behind another tab.
    await tool("docs_open", { path: "lecture.pdf" });
    await until(async () => (await viewer(c)).name === "lecture", 10000, "lecture in front");
    await tool("docs_open", { path: "book.pdf", page: 450 });
    await until(async () => (await viewer(c)).name === "book", 10000, "book in front again");
    await fieldIs(c, 450);
    check("a book behind another tab comes to the front at page 450", true);

    // 3. Marks on page 5 of the lecture.
    const before = sha("lecture.pdf");
    const m1 = await tool("docs_mark", { path: "lecture.pdf", page: 5, quote: "lighthouse on page 5", note: "This is the <b>word</b> find counts" });
    const m2 = await tool("docs_mark", { path: "lecture.pdf", page: 5, box: { x: 0.1, y: 0.62, w: 0.8, h: 0.12 }, note: "The closing lines" });
    check("docs_mark answers for a quote with a note, and a box with a note", !m1.isError && !m2.isError, [m1.text, m2.text]);
    await fieldIs(c, 5);
    await until(async () => (await viewer(c)).highlights > 0, 10000, "the highlight");
    await sleep(800);
    let v = await viewer(c);
    check("page 5 shows the highlight, the box and both notes", v.highlights >= 1 && v.boxes === 1 && v.notes.length === 2, v);
    check("a note's markup is shown as text", v.notes.some((n) => n.text === "This is the <b>word</b> find counts" && n.children === 0), v.notes);
    const geo = await evalIn(c, `(() => { const p = document.querySelector('.pdf-agent-highlight').closest('.pdf-page').getBoundingClientRect(), h = document.querySelector('.pdf-agent-highlight').getBoundingClientRect();
      return { y: +((h.top - p.top) / p.height).toFixed(3), w: Math.round(h.width), h: Math.round(h.height) }; })()`);
    check("the highlight sits on the quote's line, about 43% down the page", geo.y > 0.38 && geo.y < 0.48 && geo.w > 40 && geo.h > 6, geo);
    const miss = await tool("docs_mark", { path: "lecture.pdf", page: 6, quote: "lighthouse on page 5" });
    check("a quote that is not on the page is refused, and says so", miss.isError && miss.text.includes("is not on page 6"), miss.text);
    // The map gives way in a pane under 560 wide, as the side pane is in a 1440 window: widen it to look.
    await c.send("Emulation.setDeviceMetricsOverride", { width: 2600, height: 900, deviceScaleFactor: 1, mobile: false });
    const mapped = await until(async () => { const x = await viewer(c); return x.mapAgent > 0 ? x : null; }, 5000, "agent marks on the map").catch(() => null);
    check("the marks are their own kind on the page map", mapped !== null, mapped?.mapAgent ?? 0);
    await window();
    check("the file on disk is byte for byte the same", sha("lecture.pdf") === before);

    // 5. Clearing.
    await evalIn(c, `document.querySelector('.pdf-clear-marks').click(); true`);
    await sleep(300);
    v = await viewer(c);
    check("Clear marks clears every mark in one click, and goes", v.highlights === 0 && v.boxes === 0 && v.notes.length === 0 && v.mapAgent === 0 && !v.clear, v);
    await tool("docs_mark", { path: "lecture.pdf", page: 5, quote: "lighthouse on page 5" });
    await until(async () => (await viewer(c)).highlights > 0, 10000, "the highlight again");
    await tool("docs_mark", { path: "lecture.pdf", clear: true });
    await sleep(300);
    check("an agent's clear clears its marks", (await viewer(c)).highlights === 0);
    await tool("docs_mark", { path: "lecture.pdf", page: 5, box: { x: 0.1, y: 0.1, w: 0.3, h: 0.2 } });
    await until(async () => (await viewer(c)).boxes > 0, 10000, "the box");
    await evalIn(c, `document.querySelector('.documents-tab[data-path="lecture.pdf"] .documents-tab-close').click(); true`);
    await sleep(500);
    await tool("docs_open", { path: "lecture.pdf", page: 5 });
    await fieldIs(c, 5);
    await sleep(800);
    v = await viewer(c);
    check("a closed and reopened file has no marks", v.boxes === 0 && v.highlights === 0 && v.mapAgent === 0, v);
    check("the file is still byte for byte the same", sha("lecture.pdf") === before);

    // 7. The look, set through settings and a reload; the marks made before it are gone. Before the
    // scroll rounds, so a late failure cannot cost the pictures.
    fs.mkdirSync(path.join(home, "themes"), { recursive: true });
    fs.writeFileSync(path.join(home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
    for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
    await c.send("Page.reload");
    await sleep(1000);
    await until(() => evalIn(c, `!!document.querySelector('.app') && !document.querySelector('.onboarding')`), 30000, "the window after the reload");
    await window();
    await tool("docs_open", { path: "book.pdf", page: 10 });
    await fieldIs(c, 10);
    await sleep(1000);
    v = await viewer(c);
    check("after a restart of the window the marks are gone", v.boxes === 0 && v.notes.length === 0 && v.mapAgent === 0, v);
    // The pictures stay in this session, whose side pane holds the file. A guard: the gateway's token
    // must not be on screen.
    const dumpShown = () => evalIn(c, `(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        if (!/newParams|Bearer/.test(n.textContent)) continue;
        const range = document.createRange(); range.selectNodeContents(n);
        const scroller = n.parentElement.closest('[class*="transcript"], [class*="scroll"]') ?? document.documentElement;
        const box = scroller.getBoundingClientRect();
        if ([...range.getClientRects()].some((r) => r.bottom > Math.max(0, box.top) && r.top < Math.min(innerHeight, box.bottom))) return true;
      }
      return false; })()`);
    for (const [mode, label, name] of [["light", "one-light", "one"], ["dark", "atomize", "atomize-color-theme"]]) {
      await api.call("settings.set", { key: "ui.theme", value: mode });
      await until(() => evalIn(c, `document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(name)}`), 10000, label);
      await tool("docs_mark", { path: "lecture.pdf", clear: true });
      await tool("docs_mark", { path: "lecture.pdf", page: 5, box: { x: 0.1, y: 0.62, w: 0.8, h: 0.12 }, note: "These closing lines repeat" });
      await tool("docs_mark", { path: "lecture.pdf", page: 5, quote: "lighthouse on page 5", note: "The word find counts, on its own line" });
      await until(async () => (await viewer(c)).highlights > 0 && (await viewer(c)).boxes > 0, 10000, `marks in ${label}`);
      await evalIn(c, `document.activeElement?.blur(); true`);
      await sleep(1200);
      const dump = await dumpShown();
      check(`no gateway token on screen before the pictures (${label})`, !dump);
      if (dump) continue;
      await shot(c, `window-${label}-marks`);
      await evalIn(c, `[...document.querySelectorAll('.pdf-agent-note')].find((n) => n.textContent.startsWith("The word")).click(); document.activeElement?.blur(); true`);
      await sleep(400);
      const foldedNote = await evalIn(c, `!!document.querySelector('.pdf-agent-note-folded')`);
      check(`a pressed note folds to a marker (${label})`, foldedNote);
      await shot(c, `window-${label}-folded`);
    }

    // 6. Scrolling the book, with no marks and with a mark on every tenth page.
    await tool("docs_open", { path: "book.pdf", page: 1 });
    await fieldIs(c, 1);
    await sleep(1500);
    // A warm-up round, not counted, then six rounds of each kind, the order swapped every other round
    // so a runner drifting over the run falls on both. Judged on the medians of the six.
    await c.send("Performance.enable", { timeDomain: "timeTicks" });
    await scrollBook(c, "warm-up");
    const rows = [], placedMs = [];
    const bare = async () => {
      await tool("docs_mark", { path: "book.pdf", clear: true });
      await tool("docs_open", { path: "book.pdf", page: 1 });
      await fieldIs(c, 1);
      await sleep(1500);
      rows.push(await scrollBook(c, "no marks"));
    };
    const marked = async () => {
      await tool("docs_mark", { path: "book.pdf", clear: true });
      for (let p = 10; p < 600; p += 10) await tool("docs_mark", { path: "book.pdf", page: p, quote: "pack my box", note: `Mark on page ${p}`, box: { x: 0.1, y: 0.3, w: 0.5, h: 0.1 } });
      // The 60th mark, timed from its answer to its quote drawn on page 600: the lookups behind it done.
      await tool("docs_mark", { path: "book.pdf", page: 600, quote: "pack my box", note: "Mark on page 600" });
      const at = Date.now();
      await until(() => evalIn(c, `[...document.querySelectorAll('.pdf-page')][599]?.querySelector('.pdf-agent-highlight') != null`), 20000, "the last quote placed");
      placedMs.push(Date.now() - at);
      await tool("docs_open", { path: "book.pdf", page: 1 });
      await fieldIs(c, 1);
      await sleep(1500);
      rows.push(await scrollBook(c, "60 marks"));
    };
    for (let round = 0; round < 6; round++) {
      if (round % 2 === 0) { await bare(); await marked(); } else { await marked(); await bare(); }
    }
    const median = (xs) => { const o = [...xs].sort((a, b) => a - b), m = o.length / 2; return o.length % 2 ? o[Math.floor(m)] : (o[m - 1] + o[m]) / 2; };
    const summary = (label) => {
      const of = (k) => { const xs = rows.filter((r) => r.label === label).map((r) => r[k]); return { median: median(xs), min: Math.min(...xs), max: Math.max(...xs) }; };
      return Object.fromEntries(["fps", "dropped", "scriptMsPerS", "layoutMsPerS", "styleMsPerS"].map((k) => [k, of(k)]));
    };
    results.scroll = { rows, none: summary("no marks"), marked: summary("60 marks"), placedMs };
    console.log("SCROLL-SUMMARY " + js({ none: results.scroll.none, marked: results.scroll.marked }));
    console.log("MARK-TO-PLACED-MS " + js(placedMs));
    check("scrolling with 60 marks keeps the median frame rate within 15% of none", results.scroll.marked.fps.median >= results.scroll.none.fps.median * 0.85,
      { none: results.scroll.none.fps.median, marked: results.scroll.marked.fps.median });
    const errs = c.events.filter((e) => /^(ERROR|EXC)/.test(e) && !e.includes("Autofill"));
    check("no renderer errors", errs.length === 0, errs.slice(0, 6));
  } finally {
    fs.writeFileSync(path.join(OUT, "results.json"), js(results, null, 2));
    await stop();
  }
  console.log(failures === 0 ? "ALL PASS" : `${failures} FAILED`);
}


/* Throwaway: which part of the marks costs scrolling. Six variants, six rounds each, the order
   rotated each round; a variant is a style tag laid over the same 60 marks. */
const VARIANTS = {
  "no marks": null,
  "marks as they are": "",
  "blend off": ".pdf-agent-highlight { mix-blend-mode: normal !important; }",
  "highlights hidden": ".pdf-agent-highlight { display: none !important; }",
  "notes hidden": ".pdf-agent-note, .pdf-agent-note-folded { display: none !important; }",
  "boxes hidden": ".pdf-agent-box { display: none !important; }",
};
async function parts() {
  const { c, tool, stop } = await boot();
  try {
    await c.send("Performance.enable", { timeDomain: "timeTicks" });
    await tool("docs_open", { path: "book.pdf", page: 1 });
    await fieldIs(c, 1);
    await sleep(1500);
    await scrollBook(c, "warm-up");
    const names = Object.keys(VARIANTS), rows = [];
    let marked = false;
    for (let round = 0; round < 6; round++) {
      for (let k = 0; k < names.length; k++) {
        const name = names[(k + round) % names.length], css = VARIANTS[name];
        if (css === null && marked) { await tool("docs_mark", { path: "book.pdf", clear: true }); marked = false; }
        if (css !== null && !marked) {
          for (let p = 10; p <= 600; p += 10) await tool("docs_mark", { path: "book.pdf", page: p, quote: "pack my box", note: `Mark on page ${p}`, box: { x: 0.1, y: 0.3, w: 0.5, h: 0.1 } });
          await until(() => evalIn(c, `[...document.querySelectorAll('.pdf-page')][599]?.querySelector('.pdf-agent-highlight') != null`), 20000, "the last quote placed");
          marked = true;
        }
        await evalIn(c, `(() => { let t = document.getElementById('parts-variant'); if (!t) { t = document.createElement('style'); t.id = 'parts-variant'; document.head.append(t); } t.textContent = ${js(css ?? "")}; return true; })()`);
        await tool("docs_open", { path: "book.pdf", page: 1 });
        await fieldIs(c, 1);
        await sleep(1500);
        rows.push({ round, ...(await scrollBook(c, name)) });
      }
    }
    const median = (xs) => { const o = [...xs].sort((a, b) => a - b), m = o.length / 2; return o.length % 2 ? o[Math.floor(m)] : (o[m - 1] + o[m]) / 2; };
    for (const name of names) {
      const mine = rows.filter((r) => r.label === name);
      const of = (k) => ({ median: median(mine.map((r) => r[k])), min: Math.min(...mine.map((r) => r[k])), max: Math.max(...mine.map((r) => r[k])) });
      console.log("PARTS " + js({ variant: name, fps: of("fps"), dropped: of("dropped"), scriptMsPerS: of("scriptMsPerS"), layoutMsPerS: of("layoutMsPerS"), styleMsPerS: of("styleMsPerS") }));
    }
    fs.writeFileSync(path.join(OUT, "parts.json"), js(rows, null, 2));
  } finally {
    await stop();
  }
}

parts().catch((e) => { console.error("FATAL", e.stack ?? e.message); process.exitCode = 1; })
  .finally(() => setTimeout(() => process.exit(process.exitCode ?? 0), 500));
