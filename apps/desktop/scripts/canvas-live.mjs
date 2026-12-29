/**
 * Live check for the board view (Boards slice C4a): a board in a Documents tab, its ground panned and
 * zoomed, its notes and pictures drawn. Run after `pnpm build`:
 *   node apps/desktop/scripts/canvas-live.mjs
 *
 * The BUILT app on a scratch REALM_HOME with the fake agent. Two boards are written into the space's
 * folder: launch.board, the six cards of the launch mockup (a plan note, a table, a picture, a Mermaid
 * diagram, a chart and a questions note), and kinds.board, a screen card and a card of a kind this
 * version does not know. Rows:
 *   new        New ▸ Board makes boards/Untitled board.board through canvas and opens it, empty
 *   open       launch.board opens from the home's boards folder, each card labelled by its kind
 *   kinds      the screen placeholder and the unknown kind keep their places
 *   pan        two fingers move the layer, not its scale
 *   zoom       ⌘ with the wheel zooms, and the board point under the pointer stays under it
 *   fit        ⌘1 brings every card into view
 *   culling    zoomed in, fewer cards are mounted
 *   edit       a card file changed outside Realm redraws that card, and leaves the others as they were
 *   broken     a board.json that does not parse shows the last good board read-only, naming the file
 *              and line; Restore last good writes it back
 *   pictures   the empty board, the launch board fitted and a zoomed-in view, in One light and Atomize
 * Slice C4b's rows (select, move, resize, duplicate, delete, undo) go after `edit`.
 *
 * Ports: LIVE_CDP_PORT (9481) and LIVE_SERVER_PORT (8999). Touches only its scratch dir. Pictures and
 * results.json go to LIVE_OUT.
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
const OUT = process.env.LIVE_OUT ?? path.join(os.homedir(), ".cache", "realm-canvas-live");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const js = JSON.stringify;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

/* ── The boards ────────────────────────────────────────────────────────────────────────────────── */

const PLAN = `#### Fieldnote 2.0: offline sync

Out on 4 November. The claim: notes taken offline are there when you sync.

- 2,000 on the waitlist before the post
- App Store feature pitch by 27 Oct
`;
const TABLE = `| Task | Owner | Due | State |
| --- | --- | --- | --- |
| Offline sync release notes | Maya | 24 Oct | Done |
| App Store screenshots | Agent | 27 Oct | In progress |
| Waitlist email | Jon | 28 Oct | Needs review |
| Launch post | Maya | 4 Nov | Drafted |
| Press list | Jon | 4 Nov | Not started |
`;
const DIAGRAM = "```mermaid\nflowchart LR\n  A[Beta closes] --> B[Waitlist email]\n  B --> C[Launch post, 4 Nov]\n  B -- if under 2,000 --> D[Second email, 28 Oct]\n  D --> C\n```\n";
const CHART = "```realm-chart\n" + JSON.stringify({
  kind: "columns", title: "Waitlist sign-ups a week", subtitle: "since the beta opened", x: ["W1", "W2", "W3", "W4", "W5", "W6"],
  series: [{ label: "Site", values: [32, 41, 58, 64, 88, 120] }, { label: "Referrals", values: [0, 0, 0, 9, 21, 34] }],
}, null, 2) + "\n```\n";
const QUESTIONS = `#### Open questions

- Do we pitch the App Store feature before the screenshots are final?
- Who answers the press on the day?
`;
const PICTURE = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="372" viewBox="0 0 600 372">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c7d4f5"/><stop offset="1" stop-color="#6f8fe6"/></linearGradient></defs>
<rect width="600" height="372" fill="url(#g)"/>
<text x="40" y="76" font-family="-apple-system, Helvetica" font-weight="700" font-size="40" fill="#0b1b4d">Notes that</text>
<text x="40" y="124" font-family="-apple-system, Helvetica" font-weight="700" font-size="40" fill="#0b1b4d">wait for</text>
<text x="40" y="172" font-family="-apple-system, Helvetica" font-weight="700" font-size="40" fill="#0b1b4d">signal.</text>
<rect x="400" y="44" width="176" height="340" rx="26" fill="#fff"/>
<rect x="418" y="180" width="140" height="120" rx="12" fill="#2f5bd8"/><circle cx="488" cy="232" r="20" fill="#fff"/><circle cx="488" cy="232" r="9" fill="#e5352b"/>
</svg>`;

const LAUNCH = [
  { id: "a10001", kind: "note", file: "cards/plan.md", title: "Plan", x: 40, y: 60, w: 300, h: 176, text: PLAN },
  { id: "a10002", kind: "note", file: "cards/tasks.md", title: "Tasks", x: 372, y: 60, w: 540, h: 238, text: TABLE },
  { id: "a10003", kind: "image", file: "assets/app-store-1.svg", title: "App Store 1", x: 40, y: 281, w: 300, h: 186 },
  { id: "a10004", kind: "note", file: "cards/flow.md", title: "Flow", x: 372, y: 350, w: 540, h: 190, text: DIAGRAM },
  { id: "a10005", kind: "note", file: "cards/signups.md", title: "Sign-ups", x: 40, y: 551, w: 420, h: 272, text: CHART },
  { id: "a10006", kind: "note", file: "cards/questions.md", title: "Questions", x: 492, y: 600, w: 300, h: 130, text: QUESTIONS },
];
const KINDS = [
  { id: "b20001", kind: "screen", file: "cards/home.html", title: "Home", x: 40, y: 60, w: 390, h: 844 },
  { id: "b20002", kind: "sketch", title: "Whiteboard sketch", x: 480, y: 60, w: 320, h: 200 },
];

function writeBoard(dir, title, cards) {
  fs.mkdirSync(path.join(dir, "cards"), { recursive: true });
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  for (const c of cards) if (c.text !== undefined) fs.writeFileSync(path.join(dir, c.file), c.text);
  fs.writeFileSync(path.join(dir, "board.json"), JSON.stringify({ format: "realm-board/1", title, cards: cards.map(({ text, ...c }) => c) }, null, 2) + "\n");
}

/* ── The app ───────────────────────────────────────────────────────────────────────────────────── */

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

const results = [];
const check = (name, pass, observed) => {
  results.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name}${observed !== undefined ? " " + js(observed) : ""}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
};

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

async function boot() {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use, refusing to run`);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-canvas-live-"));
  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);', "await import(process.env.LIVE_MAIN);"].join("\n"));
  const home = path.join(scratch, "home");
  // The themes the pictures are taken in, there before the window first reads its settings.
  fs.mkdirSync(path.join(home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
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
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1800, height: 1000, deviceScaleFactor: 2, mobile: false });
  await evalIn(c, `(() => { const r = document.documentElement; r.removeAttribute('data-window-inactive');
    new MutationObserver(() => r.removeAttribute('data-window-inactive')).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);
  await setupLiveSpace({ eval: (expr) => evalIn(c, expr) }, "Live");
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
    try { fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); } catch (e) { console.log(`left ${scratch}: ${e.message}`); }
  };
  return { c, api, space, stop };
}

/* ── Reading and driving the board ─────────────────────────────────────────────────────────────── */

/** What the board shows: its view, its mounted cards and their labels, its bar. */
const board = (c) => evalIn(c, `(() => {
  const q = (s) => document.querySelector(s);
  const layer = q('.board-layer'), ground = q('.board-ground');
  const m = layer?.style.transform.match(/translate\\((-?[\\d.e-]+)px, (-?[\\d.e-]+)px\\) scale\\(([\\d.e-]+)\\)/);
  const g = ground?.getBoundingClientRect();
  return {
    open: !!ground,
    name: q('.board-name')?.textContent ?? null,
    state: q('.board-state')?.textContent ?? null,
    zoom: q('.board-minizoom')?.textContent ?? null,
    view: m ? { left: +m[1], top: +m[2], scale: +m[3] } : null,
    ground: g ? { x: g.left, y: g.top, w: g.width, h: g.height } : null,
    mounted: layer ? +layer.dataset.mounted : null,
    cards: [...document.querySelectorAll('.board-card')].map((el) => ({ id: el.dataset.card, kind: el.dataset.kind,
      label: el.querySelector('.board-card-label')?.firstChild?.textContent ?? '', aside: el.querySelector('.board-card-aside')?.textContent ?? null,
      text: el.textContent.slice(0, 200), drawn: !!el.querySelector('.md-table, .ui-diagram svg, .ui-chart .chart, .board-picture img') })),
    empty: q('.board-empty, .board-ground .empty-state')?.textContent ?? null,
    broken: q('.board-pane [role=alert]')?.textContent ?? null,
  };
})()`);

const press = (c, label, scope = ".documents-pane") => evalIn(c, `(() => {
  const b = [...document.querySelectorAll(${js(scope)} + ' button, [role=menuitem]')].find((x) => (x.getAttribute('aria-label') ?? x.textContent.trim()) === ${js(label)} || x.textContent.trim().startsWith(${js(label)}));
  if (!b) return false; b.click(); return true; })()`);

const groundMiddle = async (c) => { const b = await board(c); return { x: b.ground.x + b.ground.w / 2, y: b.ground.y + b.ground.h / 2 }; };
const wheel = (c, at, deltaX, deltaY, meta = false) =>
  c.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX, deltaY, modifiers: meta ? 4 : 0 });
async function key(c, k, code, vk, modifiers = 0) {
  await evalIn(c, `(() => { const g = document.querySelector('.board-ground'); if (document.activeElement !== g) g.focus(); return true; })()`);
  await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(modifiers ? {} : { text: k }) });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
}
const fit = (c) => key(c, "1", "Digit1", 49, 4);
const zoomIn = (c) => key(c, "=", "Equal", 187);
const zoomOut = (c) => key(c, "-", "Minus", 189);
const settle = () => sleep(400);

async function shot(c, name) {
  await evalIn(c, `document.activeElement?.blur(); true`);
  await sleep(500);
  const r = await c.send("Page.captureScreenshot", { format: "png" });
  const p = path.join(OUT, `${name}.png`);
  fs.writeFileSync(p, Buffer.from(r.data, "base64"));
  console.log("SCREENSHOT " + p);
}

async function main() {
  const { c, api, space, stop } = await boot();
  const root = space.folderPath;
  const boards = path.join(root, "boards");
  writeBoard(path.join(boards, "launch.board"), "launch", LAUNCH);
  fs.writeFileSync(path.join(boards, "launch.board", "assets", "app-store-1.svg"), PICTURE);
  writeBoard(path.join(boards, "kinds.board"), "kinds", KINDS);
  fs.writeFileSync(path.join(boards, "kinds.board", "cards", "home.html"), "<p>Home</p>");
  fs.writeFileSync(path.join(root, "launch-plan.md"), PLAN);

  const look = async (mode) => {
    await until(async () => {
      if (await evalIn(c, `document.documentElement.dataset.mode === ${js(mode)}`)) return true;
      await api.call("settings.set", { key: "ui.theme", value: mode });
      return false;
    }, 10000, `mode ${mode}`, 1000);
    await sleep(600);
  };
  /** The Documents home, then a folder or a board on it. */
  const home = async () => {
    await evalIn(c, `(() => { document.querySelector('.documents-home-tab button')?.click(); return true; })()`);
    await until(() => evalIn(c, `!!document.querySelector('.documents-pane section[aria-label="Folders"]')`), 15000, "the home's folders");
  };
  const openOnHome = async (name) => {
    await until(() => press(c, name, '.documents-pane [role=listitem]'), 15000, `${name} on the home`);
  };
  const opened = (name, cards = 0) => until(async () => { const b = await board(c); return b.open && b.name === name && b.view && b.cards.length >= cards ? b : null; }, 20000, `${name} open`);
  const drawnAll = (ids) => until(async () => {
    const b = await board(c);
    return ids.every((id) => b.cards.find((x) => x.id === id)?.drawn) ? b : null;
  }, 30000, "every card drawn");

  try {
    for (const [k, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme" })) await api.call("settings.set", { key: k, value });
    await look("light");
    await api.call("documents.openPath", { spaceId: space.id, path: path.join(root, "launch-plan.md") });
    await until(() => evalIn(c, `!!document.querySelector('.documents-pane')`), 20000, "the documents pane");
    // The side panel as wide as the room allows, as the mockups draw it.
    await evalIn(c, `(() => { document.querySelector('[aria-label="Side panel width"]')?.focus(); return true; })()`);
    await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Home", code: "Home", windowsVirtualKeyCode: 36 });
    await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Home", code: "Home", windowsVirtualKeyCode: 36 });
    await sleep(500);

    /* new */
    await home();
    check("the home offers New ▸ Board", await press(c, "More") && await until(() => press(c, "Board", "body"), 5000, "the Board row").catch(() => false));
    await opened("Untitled board");
    const made = await until(async () => { const s = await board(c); return s.empty ? s : null; }, 15000, "the empty state").catch(() => board(c));
    const madeDir = path.join(boards, "Untitled board.board");
    check("New ▸ Board makes a board folder with its board.json, through canvas", fs.existsSync(path.join(madeDir, "board.json")) &&
      JSON.parse(fs.readFileSync(path.join(madeDir, "board.json"), "utf8")).format === "realm-board/1", fs.existsSync(madeDir) ? fs.readdirSync(madeDir) : null);
    check("and opens it on the empty state", made.cards.length === 0 && /A new board/.test(made.empty ?? ""), { empty: made.empty, cards: made.cards.length });
    await shot(c, "empty-one-light");
    await look("dark");
    await shot(c, "empty-atomize");
    await look("light");

    /* open */
    await home();
    await openOnHome("boards");
    await openOnHome("launch.board");
    let b = await opened("launch", 6);
    b = await drawnAll(["a10002", "a10003", "a10004", "a10005"]);
    const labels = Object.fromEntries(b.cards.map((x) => [x.id, x.label + (x.aside ? ` ${x.aside}` : "")]));
    check("launch.board opens from the home's boards folder, with its six cards", b.cards.length === 6, b.cards.map((x) => x.id));
    check("each card is labelled by what it is: Note, Table, Image, Diagram, Chart",
      js(labels) === js({ a10001: "Note", a10002: "Table", a10003: "Image app-store-1.svg", a10004: "Diagram", a10005: "Chart", a10006: "Note" }), labels);
    check("the note's Markdown is drawn", /offline sync/.test(b.cards.find((x) => x.id === "a10001").text), b.cards.find((x) => x.id === "a10001").text);
    check("the picture comes through the documents preview", await evalIn(c, `(() => { const i = document.querySelector('[data-card="a10003"] img'); return !!i && i.complete && i.naturalWidth > 0; })()`));

    const surfaces = await evalIn(c, `Object.fromEntries(['a10002', 'a10004', 'a10005'].map((id) => {
      const face = document.querySelector('[data-card="' + id + '"] .board-face'), drawing = face.querySelector('.md-table, .ui-block');
      const f = face.getBoundingClientRect(), d = drawing.getBoundingClientRect();
      const probe = document.body.appendChild(document.createElement('i')); probe.style.background = 'var(--fill-1-solid)';
      const solid = getComputedStyle(probe).backgroundColor; probe.remove();
      return [id, { gap: Math.max(...['left', 'top', 'right', 'bottom'].map((k) => Math.abs(f[k] - d[k]))), fill: getComputedStyle(face).backgroundColor, solid }];
    }))`);
    check("a table, a diagram and a chart each fill their card, on one surface", Object.values(surfaces).every((s) => s.gap < 1 && s.fill === s.solid), surfaces);
    const spill = await evalIn(c, `Object.fromEntries([['a10002', '.md-table tr:last-child'], ['a10004', '.ui-diagram svg'], ['a10005', '.ui-chart .chart, .chart-legend']].map(([id, parts]) => {
      const face = document.querySelector('[data-card="' + id + '"] .board-face'), f = face.getBoundingClientRect();
      return [id, [...face.querySelectorAll(parts)].map((el) => { const d = el.getBoundingClientRect();
        return Math.max(f.left - d.left, f.top - d.top, d.right - f.right, d.bottom - f.bottom); })];
    }))`);
    check("the table's last row, the diagram, and the chart with its legend are whole inside their cards",
      js(Object.values(spill).map((x) => x.length)) === js([2, 1, 2]) && Object.values(spill).flat().every((d) => d < 0.5), spill);
    const chart = await evalIn(c, `(() => {
      const face = document.querySelector('[data-card="a10005"] .board-face'), svg = face.querySelector('.chart');
      return { across: svg.getBoundingClientRect().width / face.getBoundingClientRect().width, box: svg.getAttribute('viewBox').split(' ').map(Number),
        drawn: [svg.clientWidth, svg.clientHeight], legend: [...face.querySelectorAll('.chart-legend li')].map((el) => Math.round(el.getBoundingClientRect().top * 10) / 10) };
    })()`);
    check("the chart is drawn to its card at its own size, its legend on one line",
      chart.across > 0.85 && Math.abs(chart.box[2] - chart.drawn[0]) <= 1 && Math.abs(chart.box[3] - chart.drawn[1]) <= 1 && new Set(chart.legend).size === 1, chart);

    /* pictures: the launch board fitted to the pane */
    await fit(c); await settle();
    await shot(c, "launch-one-light");
    await look("dark");
    await shot(c, "launch-atomize");
    await look("light");

    /* pan */
    await fit(c); await settle();
    const before = (await board(c)).view;
    await wheel(c, await groundMiddle(c), 120, 80);
    await settle();
    const panned = (await board(c)).view;
    // The window is drawn at twice its size, so the wheel's distance arrives halved: judged by direction and proportion.
    const dx = before.left - panned.left, dy = before.top - panned.top;
    check("two fingers move the layer and leave its scale", dx > 0 && dy > 0 && Math.abs(dx / dy - 1.5) < 0.05 && panned.scale === before.scale, { before, panned });

    /* zoom */
    const g = (await board(c)).ground;
    const at = { x: g.x + g.w * 0.3, y: g.y + g.h * 0.4 };
    const under = (v) => ({ x: (at.x - g.x - v.left) / v.scale, y: (at.y - g.y - v.top) / v.scale });
    const was = under(panned);
    await wheel(c, at, 0, -200, true);
    await settle();
    const zoomed = (await board(c)).view;
    const is = under(zoomed);
    check("⌘ with the wheel zooms, round the pointer", zoomed.scale > panned.scale && Math.abs(is.x - was.x) < 1 && Math.abs(is.y - was.y) < 1, { was, is, scale: [panned.scale, zoomed.scale] });

    /* fit */
    await fit(c); await settle();
    const fitted = await board(c);
    const inView = LAUNCH.every((card) => {
      const v = fitted.view;
      const x0 = v.left + card.x * v.scale, y0 = v.top + card.y * v.scale;
      return x0 >= 0 && y0 >= 0 && x0 + card.w * v.scale <= fitted.ground.w + 1 && y0 + card.h * v.scale <= fitted.ground.h + 1;
    });
    check("⌘1 fits every card in view", inView && fitted.mounted === 6, { view: fitted.view, ground: fitted.ground, mounted: fitted.mounted });

    await zoomIn(c); await settle();
    const stepped = (await board(c)).view.scale;
    await zoomOut(c); await settle();
    check("+ and - step the zoom in and out", stepped > fitted.view.scale && (await board(c)).view.scale < stepped, { fit: fitted.view.scale, stepped });
    await fit(c); await settle();

    /* culling */
    for (let i = 0; i < 12; i++) { await wheel(c, { x: fitted.ground.x + 40, y: fitted.ground.y + 60 }, 0, -400, true); await sleep(60); }
    await settle();
    const close = await board(c);
    check("zoomed in, fewer cards are mounted", close.mounted < 6 && close.cards.length === close.mounted, { mounted: close.mounted, scale: close.view.scale, cards: close.cards.map((x) => x.id) });

    /* pictures: the board at its own size */
    await fit(c); await settle();
    await key(c, "0", "Digit0", 48); await settle();
    await shot(c, "zoomed-one-light");
    await look("dark");
    await shot(c, "zoomed-atomize");
    await look("light");

    /* edit */
    await fit(c); await settle();
    await evalIn(c, `(() => { for (const el of document.querySelectorAll('.board-card .board-face')) el.__kept = true; return true; })()`);
    fs.writeFileSync(path.join(boards, "launch.board", "cards", "questions.md"), "#### Open questions\n\n- Who writes the second email?\n");
    await until(async () => /second email/.test((await board(c)).cards.find((x) => x.id === "a10006")?.text ?? ""), 15000, "the edited card").catch(() => {});
    const edited = await board(c);
    const kept = await evalIn(c, `Object.fromEntries([...document.querySelectorAll('.board-card')].map((el) => [el.dataset.card, el.querySelector('.board-note .md') ? el.querySelector('.board-face').__kept === true : null]))`);
    check("a card file changed outside Realm redraws that card", /second email/.test(edited.cards.find((x) => x.id === "a10006")?.text ?? ""), edited.cards.find((x) => x.id === "a10006")?.text);
    check("and leaves the others' faces as they were", kept.a10001 === true && kept.a10002 === true, kept);

    /* C4b: select, move, resize, duplicate, delete, undo go here. */

    /* broken */
    const json = path.join(boards, "launch.board", "board.json");
    const good = fs.readFileSync(json, "utf8");
    fs.writeFileSync(json, good.replace('"title": "Plan",', '"title": "Plan"'));
    const broken = await until(async () => { const s = await board(c); return s.broken ? s : null; }, 15000, "the broken bar").catch(() => null);
    check("a board.json that does not parse names the file and its line", !!broken && /board\.json/.test(broken.broken) && /line \d+/.test(broken.broken), broken?.broken);
    check("and keeps the last good board, read-only", broken?.cards.length === 6 && broken?.state === "Read-only", { cards: broken?.cards.length, state: broken?.state });
    await shot(c, "broken-one-light");
    check("Restore last good is there", await press(c, "Restore last good"));
    const restored = await until(async () => { const s = await board(c); return !s.broken ? s : null; }, 15000, "the restore").catch(() => null);
    let parses = false;
    try { JSON.parse(fs.readFileSync(json, "utf8")); parses = true; } catch {}
    check("Restore last good writes it back, and the bar goes", !!restored && parses && restored.cards.length === 6, { parses, cards: restored?.cards.length });

    /* kinds */
    await home();
    await openOnHome("boards");
    await openOnHome("kinds.board");
    const k = await opened("kinds", 2);
    const screen = k.cards.find((x) => x.id === "b20001"), unknown = k.cards.find((x) => x.id === "b20002");
    check("a screen card is a placeholder under its title and width, with its size", screen?.label === "Home" && screen.aside === "390" && /390 × 844/.test(screen.text), screen);
    check("a card of an unknown kind keeps its place, with its title and a plain line", unknown?.label === "Card" && /Whiteboard sketch/.test(unknown.text) && /does not show sketch cards/.test(unknown.text), unknown);

    const errs = c.events.filter((e) => /^(ERROR|EXC)/.test(e) && !e.includes("Autofill"));
    check("no renderer errors", errs.length === 0, errs.slice(0, 6));
  } catch (e) {
    check("the check ran to the end", false, String(e?.stack ?? e));
  } finally {
    await stop();
  }
  const failed = results.filter((r) => !r.pass).length;
  console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
}

main().catch((e) => { console.error("FATAL", e.stack ?? e.message); process.exitCode = 1; })
  .finally(() => setTimeout(() => process.exit(process.exitCode ?? 0), 500));
