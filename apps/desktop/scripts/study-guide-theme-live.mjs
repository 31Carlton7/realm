/**
 * Live check: a study guide is drawn in the Realm theme the person picked (run with:
 * pnpm build && node apps/desktop/scripts/study-guide-theme-live.mjs)
 *
 * A guide used to come out grey and purple whatever the theme. The Documents pane now hands its frame
 * the window's tokens, so the guide's page, cards, options, buttons and corners are Realm's.
 *
 * Boots the BUILT app on a scratch REALM_HOME with the scripted agent (nothing is ever sent, so nothing
 * is billed), writes one sample guide into a course space's guides/ folder, opens it in the Documents
 * pane, answers a quiz, checks it and flips a card so every state is on the page, and then, without
 * reloading the frame, switches the app's theme through Settings' own keys: default light, default dark,
 * Rosé Pine (dark), One (light), and last the owner's own look: his imported dark theme Atomize over the
 * Sky Canyon wallpaper with the panes at 0 (set, then the window is drawn again and the guide reopened,
 * since that look is read at load). For each it reads the guide's page, card, option, button and text
 * colours inside the frame and compares them with the window's own tokens, and takes a still of the
 * window. Rows are PASS or FAIL; stills are named <n>-<mode>-<theme>-top.png and -steps.png.
 *
 * Env: LIVE_SERVER_PORT (8806), LIVE_CDP_PORT (9246), LIVE_OUT_DIR (stills), LIVE_SCRATCH_DIR,
 * LIVE_LABEL (a tag for the run). Kills only what listens on its own ports, and deletes its scratch home.
 */
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { spawnLiveElectron, reapPort } from "./lib/live-app.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9246);
const SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8806);
const LABEL = process.env.LIVE_LABEL ?? "run";
const OUT_DIR = path.join(process.env.LIVE_OUT_DIR ?? os.tmpdir(), `study-theme-${LABEL}`);
fs.mkdirSync(OUT_DIR, { recursive: true });
const scratchRoot = process.env.LIVE_SCRATCH_DIR ?? os.tmpdir();
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.mkdtempSync(path.join(scratchRoot, "realm-study-theme-live-"));
const home = path.join(scratch, "home");
const STUDY = "Study";
const VIEWPORT = { width: 1560, height: 980 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let electron = null;
let api = null;
let shotN = 0;

const note = (name, detail) => console.log(`INFO ${name} ${JSON.stringify(detail)}`);
const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

async function portFree(port) {
  return new Promise((resolve) => {
    const s = connect({ port, host: "127.0.0.1" });
    s.once("connect", () => { s.destroy(); resolve(false); });
    s.once("error", () => resolve(true));
  });
}

async function until(fn, ms, tag) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout:${tag}`);
    await sleep(200);
  }
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
  return {
    ready,
    send: (method, params) => new Promise((res, rej) => {
      const i = ++id;
      pending.set(i, (msg) => (msg.error ? rej(new Error(msg.error.message)) : res(msg.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

async function evalIn(c, expr) {
  const r = await c.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`exception: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
}

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/** The store, found through React's fiber on the root — how the other live checks reach it. */
const STORE = `(() => {
  const el = document.querySelector('#root > *') ?? document.querySelector('#root');
  const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
  for (let f = key ? el[key] : null; f; f = f.return) {
    const v = f.memoizedProps?.value;
    if (v && typeof v.getState === 'function' && typeof v.subscribe === 'function' && 'activeProfileId' in v.getState()) return v;
  }
  return null; })()`;

async function boot() {
  const mainEntry = path.join(repoRoot, "apps/desktop/out/main/index.js");
  if (!fs.existsSync(mainEntry)) throw new Error("apps/desktop/out is missing — run `pnpm build` first");
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);', "await import(process.env.LIVE_MAIN);"].join("\n"));
  electron = spawnLiveElectron([wrapper, ...UNTHROTTLED], {
    env: {
      ...process.env,
      REALM_HOME: home,
      REALM_PORT: String(SERVER_PORT),
      REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"),
      REALM_ENABLE_FAKE_AGENT: "1",
      REALM_FAKE_STANDS_IN: "claude,codex",
      REALM_HTML_MENUS: "1",
      LIVE_USER_DATA: path.join(scratch, "userData"),
      LIVE_MAIN: mainEntry,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  electron.stderr.on("data", () => {}); electron.stdout.on("data", () => {});
  const renderer = await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 60_000, "renderer target");
  const c = cdp(renderer.webSocketDebuggerUrl);
  await c.ready;
  await c.send("Runtime.enable");
  await c.send("Emulation.setDeviceMetricsOverride", { ...VIEWPORT, deviceScaleFactor: 1, mobile: false });
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  return c;
}

const awake = `(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
  new MutationObserver(() => r.hasAttribute("data-window-inactive") && r.removeAttribute("data-window-inactive")).observe(r, { attributes: true }); return true; })()`;

const targets = () => fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);

/** The guide frame is out of process (an opaque origin), so it is its own CDP target. A remount is a
 *  NEW target, so it is looked up afresh every time, newest last. */
async function frameFor(name, ms = 20_000) {
  const t = await until(async () => (await targets()).filter((x) => x.type === "iframe" && decodeURIComponent(x.url).includes(`/${name}?`)).pop(), ms, `frame ${name}`);
  const fc = cdp(t.webSocketDebuggerUrl);
  await fc.ready;
  await fc.send("Runtime.enable");
  fc.targetId = t.id;
  return fc;
}

async function shot(c, tag) {
  await evalIn(c, `(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  const file = path.join(OUT_DIR, `${String(++shotN).padStart(2, "0")}-${tag}.png`);
  try {
    const { data } = await c.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    console.log(`SCREENSHOT ${tag} ${file}`);
  } catch (e) { note("screenshot failed", String(e)); }
  await evalIn(c, `(() => { document.documentElement.style.background = ""; return true; })()`);
}

const clickTab = (name) => `(() => { const b = document.querySelector('.documents-tab-label[title=${JSON.stringify(name)}]'); if (!b) return false; b.click(); return true; })()`;
const clickRow = (title) => `(() => { const r = [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${JSON.stringify(title)})); if (!r) return false; r.click(); return true; })()`;


const GUIDE_NAME = "pipelines.html";
const GUIDE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>Pipelines</title></head>
<body><main class="rg-guide">
<h1>Pipelines and hazards</h1>
<p class="rg-lede">How a five-stage pipeline overlaps instructions, and the three ways that overlap goes wrong.</p>
<div class="rg-callout"><b>Remember:</b> a hazard is a dependence the pipeline has to respect, not a bug in the program.</div>
<h2>Where the time goes</h2>
<p>Each instruction passes <code>IF</code>, <code>ID</code>, <code>EX</code>, <code>MEM</code> and <code>WB</code>. With no stalls, one finishes every cycle.</p>
<table><tr><th>Hazard</th><th>Cause</th><th>Fix</th></tr>
<tr><td>Structural</td><td>Two instructions need one unit</td><td>Duplicate the unit</td></tr>
<tr><td>Data</td><td>A result is read before it is written</td><td>Forward, or stall</td></tr>
<tr><td>Control</td><td>A branch is not yet resolved</td><td>Predict</td></tr></table>
<section class="rg-quiz" data-topic="hazards">
<h2>Check yourself: hazards</h2>
<div class="rg-question" data-answer="b"><p>Which hazard does forwarding remove?</p>
<ol class="rg-options"><li>Structural</li><li>Data</li><li>Control</li></ol>
<div class="rg-explain">Forwarding passes a result from EX or MEM straight to the instruction that needs it, so it need not wait for write-back.</div></div>
<div class="rg-question" data-answer="a"><p>A load is followed at once by an instruction that uses it. What is needed?</p>
<ol class="rg-options"><li>One stall cycle</li><li>No stall</li><li>A flush</li></ol></div>
<div class="rg-question" data-answer="stall"><p>One word for what the hardware inserts to wait.</p><input class="rg-input" placeholder="one word"></div>
<button class="rg-check">Check answers</button>
</section>
<h2>Walk through it</h2>
<div class="rg-steps">
<div class="rg-step"><h3>1. add reads r1</h3><p>The add enters <b>EX</b> needing r1, which the load ahead has not produced.</p></div>
<div class="rg-step"><h3>2. one bubble</h3><p>The pipeline holds the add for one cycle; the load reaches <b>MEM</b>.</p></div>
<div class="rg-step"><h3>3. forward</h3><p>The loaded value goes from MEM to EX and the add proceeds.</p></div>
</div>
<details class="rg-reveal"><summary>Show the cycle count</summary><p>Five instructions, five stages, one stall: 5 + 4 + 1 = 10 cycles.</p></details>
<h2>Cards</h2>
<div class="rg-flashcards">
<div class="rg-card"><div class="rg-front">Structural hazard</div><div class="rg-back">Two instructions need the same hardware in the same cycle.</div></div>
<div class="rg-card"><div class="rg-front">Forwarding</div><div class="rg-back">Route a result to where it is needed before it is written back.</div></div>
<div class="rg-card"><div class="rg-front">Bubble</div><div class="rg-back">A stage that does no work for one cycle.</div></div>
</div>
<footer class="rg-sources"><h2>Sources</h2><ul><li>lectures/2026-09-02-pipelines.md</li></ul></footer>
</main></body></html>
`;

/** The guide's own page, read inside its frame and in the window's own colours: each a colour string. */
const FRAME_COLOURS = `(() => {
  const css = (el, p) => el ? getComputedStyle(el)[p] : null;
  const q = (s) => document.querySelector(s);
  const checkedWrong = q('.rg-options > li[data-result="incorrect"]');
  const checkedRight = q('.rg-options > li[data-result="correct"]');
  return {
    page: css(document.documentElement, "backgroundColor"),
    text: css(document.body, "color"),
    link: css(q("a") ?? q("details.rg-reveal > summary"), "color"),
    card: css(q(".rg-quiz"), "backgroundColor"),
    option: css(q('.rg-options > li[data-result=""]'), "backgroundColor"),
    check: css(q(".rg-check"), "backgroundColor"),
    checkText: css(q(".rg-check"), "color"),
    right: css(checkedRight, "borderTopColor"),
    wrong: css(checkedWrong, "borderTopColor"),
    cardRadius: css(q(".rg-quiz"), "borderTopLeftRadius"),
    cardShape: css(q(".rg-quiz"), "cornerShape"),
    shadow: css(q(".rg-quiz"), "boxShadow"),
    font: css(document.body, "fontFamily"),
  }; })()`;

/** What a token resolves to as a colour, in whichever document asks: a probe is painted with it. */
const PROBE = (token) => `(() => { const d = document.createElement("div"); d.style.color = "var(${token})"; document.body.append(d);
  const v = getComputedStyle(d).color; d.remove(); return v; })()`;

const WORK = `(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const [q1, q2, q3] = document.querySelectorAll('.rg-quiz .rg-question');
  q1.querySelectorAll('.rg-options > li')[1].click();
  q2.querySelectorAll('.rg-options > li')[2].click();
  const input = q3.querySelector('.rg-input'); input.value = 'bubble'; input.dispatchEvent(new Event('input', { bubbles: true }));
  await wait(60);
  document.querySelector('.rg-check').click();
  await wait(60);
  [...document.querySelectorAll('.rg-steps-nav button')].find((b) => /Next/.test(b.textContent))?.click();
  document.querySelectorAll('.rg-card')[1].click();
  document.querySelector('details.rg-reveal').open = true;
  await wait(300);
  return true; })()`;

const PASSES = [
  { mode: "light", theme: "codex", name: "light-default" },
  { mode: "dark", theme: "realm", name: "dark-default" },
  { mode: "dark", theme: "rosepine", name: "dark-rosepine" },
  { mode: "light", theme: "one", name: "light-one" },
  { mode: "dark", theme: "atomize-color-theme", name: "dark-atomize", his: true },
];

/** The owner's imported dark theme and the look it sits in, as frame-edge-live.mjs sets them. */
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};
const HIS_LOOK = { "ui.themeName.dark": "atomize-color-theme", "ui.background": "sky-canyon", "ui.paneAlpha": 0, "ui.groundAlpha": 55, "ui.backgroundOriginal": false };

async function main() {
  let c = await boot();
  await evalIn(c, awake);
  await setupLiveSpace({ send: c.send, eval: (e) => evalIn(c, e) }, "School");
  // The first-run sidebar stays until the window is drawn again, and it hides sessions made over RPC.
  await evalIn(c, "location.reload()").catch(() => {});
  await until(() => evalIn(c, `!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 30_000, "the ordinary sidebar");
  await evalIn(c, awake);

  api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  for (const s of await api.call("sessions.listAllFull", {})) await api.call("sessions.setAgent", { id: s.id, agentKind: "fake" });
  const [school] = await api.call("spaces.list", {});
  const root = (await api.call("environments.list", { spaceId: school.id })).find((e) => e.kind === "primary").path;
  fs.mkdirSync(path.join(root, "guides"), { recursive: true });
  fs.writeFileSync(path.join(root, "guides", GUIDE_NAME), GUIDE);
  await api.call("sessions.create", { spaceId: school.id, agentKind: "fake", title: STUDY, permissionMode: "default" });
  for (const s of await api.call("sessions.listAllFull", {})) if (s.agentKind !== "fake") await api.call("sessions.setAgent", { id: s.id, agentKind: "fake" });

  await until(() => evalIn(c, clickRow(STUDY)), 20_000, "Study row");
  await sleep(800);
  await openSideTool(c, STUDY, "Documents");
  await until(() => evalIn(c, `!!document.querySelector('.documents-pane')`), 10_000, "documents pane");
  await api.call("documents.openPath", { spaceId: school.id, path: `guides/${GUIDE_NAME}` });
  await until(() => evalIn(c, clickTab(`guides/${GUIDE_NAME}`)), 10_000, "guide tab");

  let fc = await frameFor(GUIDE_NAME);
  await until(() => evalIn(fc, `!!document.querySelector('.rg-progress')`), 20_000, "runtime");
  await evalIn(fc, WORK);
  let targetId = fc.targetId;

  for (const { mode, theme, name, his } of PASSES) {
    if (his) {
      fs.mkdirSync(path.join(home, "themes"), { recursive: true });
      fs.writeFileSync(path.join(home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
      for (const [key, value] of Object.entries(HIS_LOOK)) await api.call("settings.set", { key, value });
      fc.close();
      await evalIn(c, "location.reload()").catch(() => {});
      await sleep(1000);
      await until(() => evalIn(c, `!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 30_000, "the window after the look's reload");
      await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
      await c.send("Emulation.setDeviceMetricsOverride", { ...VIEWPORT, deviceScaleFactor: 1, mobile: false });
      await evalIn(c, awake);
      await until(() => evalIn(c, clickRow(STUDY)), 20_000, "Study row after reload");
      await sleep(800);
      await until(() => evalIn(c, `!!document.querySelector('.documents-pane')`).catch(() => false), 10_000, "documents pane after reload");
      await until(() => evalIn(c, clickTab(`guides/${GUIDE_NAME}`)), 10_000, "guide tab after reload");
      fc = await frameFor(GUIDE_NAME);
      await until(() => evalIn(fc, `!!document.querySelector('.rg-progress')`), 20_000, "runtime after reload");
      await evalIn(fc, WORK);
      targetId = fc.targetId;
    }
    if (mode === "dark") await api.call("settings.set", { key: "ui.themeName.dark", value: theme });
    else await api.call("settings.set", { key: "ui.themeName.light", value: theme });
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => evalIn(c, `document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await sleep(1200);

    const app = Object.fromEntries(await Promise.all(["--canvas", "--ink", "--accent-ink", "--fill-1", "--fill-2", "--accent-fill", "--on-accent", "--green", "--red"]
      .map(async (t) => [t, await evalIn(c, PROBE(t))])));
    const got = await evalIn(fc, FRAME_COLOURS);
    const L = `${mode}-${theme}`;
    check(`${L}: the guide's page is the window's canvas`, got.page === app["--canvas"], { guide: got.page, window: app["--canvas"] });
    check(`${L}: its text is the window's ink`, got.text === app["--ink"], { guide: got.text, window: app["--ink"] });
    check(`${L}: its links are the window's accent text`, got.link === app["--accent-ink"], { guide: got.link, window: app["--accent-ink"] });
    check(`${L}: a quiz card is the window's first fill`, got.card === app["--fill-1"], { guide: got.card, window: app["--fill-1"] });
    check(`${L}: an option is the window's second fill`, got.option === app["--fill-2"], { guide: got.option, window: app["--fill-2"] });
    check(`${L}: the Check button is the accent fill, labelled in its own ink`, got.check === app["--accent-fill"] && got.checkText === app["--on-accent"], { guide: [got.check, got.checkText], window: [app["--accent-fill"], app["--on-accent"]] });
    check(`${L}: right and wrong are the window's green and red`, got.right === app["--green"] && got.wrong === app["--red"], { guide: [got.right, got.wrong], window: [app["--green"], app["--red"]] });
    check(`${L}: a card is a 20px squircle with no shadow`, got.cardRadius === "20px" && /superellipse/.test(String(got.cardShape)) && got.shadow === "none", { radius: got.cardRadius, shape: got.cardShape, shadow: got.shadow });
    note(`${L} font`, got.font);
    const still = await frameFor(GUIDE_NAME);
    check(`${L}: the same frame followed the theme, no reload`, still.targetId === targetId);
    if (his) note(`${L} wallpaper`, await evalIn(c, `getComputedStyle(document.documentElement).getPropertyValue("--pane-alpha")`));
    still.close();
    await shot(c, `${name}-top`);
    await evalIn(fc, `(() => { document.querySelector('.rg-steps').scrollIntoView(); window.scrollBy(0, -40); return true; })()`);
    await sleep(500);
    await shot(c, `${name}-steps`);
    await evalIn(fc, `(() => { window.scrollTo(0, 0); return true; })()`);
  }
  fc.close();
}

async function teardown() {
  try { await api?.call("daemon.stop", {}); } catch { /* going anyway */ }
  api?.close();
  electron?.kill("SIGKILL");
  await sleep(500);
  await stopDaemons(home);
  for (const p of [SERVER_PORT, CDP_PORT]) reapPort(p);
  fs.rmSync(scratch, { recursive: true, force: true });
}

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { void teardown().finally(() => process.exit(130)); });
await main().catch((e) => { process.exitCode = 1; console.error(`FATAL ${e?.stack ?? e}`); }).finally(teardown);
