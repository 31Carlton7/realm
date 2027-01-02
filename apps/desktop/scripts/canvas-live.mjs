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
 *   kinds      the screen runs its page and the unknown kind keeps its place
 *   pan        two fingers move the layer, not its scale
 *   zoom       ⌘ with the wheel zooms, and the board point under the pointer stays under it
 *   fit        ⌘1 brings every card into view
 *   culling    zoomed in, fewer cards are mounted
 *   edit       a card file changed outside Realm redraws that card, and leaves the others as they were
 *   broken     a board.json that does not parse shows the last good board read-only, naming the file
 *              and line; Restore last good writes it back
 *   pictures   the empty board, the launch board fitted and a zoomed-in view, in One light and Atomize
 *   arrange    slice C4b, with real pointer and key events: a click and a box choose cards (and the
 *              server hears it), a drag moves them, a corner sizes one, ⌘D copies, Backspace bins, the
 *              card menu opens, and ⌘Z takes every step back to the exact numbers in board.json;
 *              pictures of one and three cards chosen, a card mid-drag and the menu, in both themes
 *   screens    slice C4c: screens.board, fourteen screens. Each live one is a frame sandboxed to scripts
 *              alone; fewer than twelve run, and a hovered one wakes; a click chooses a screen and the
 *              page does not get it; once the board closes, every address it was served on answers
 *              404. Pictures of the board in both themes
 *   inside     slice C5a: a double-click goes into a screen, where the page outlines what the pointer is
 *              over and a click picks it (the page gets neither) and opens the inspector column; the
 *              outline sits on the element to a pixel at 100% and at 59%; ⌥ gives the page its own
 *              click; a fill typed in the column is the one change in the card's file and the page
 *              paints it, and ⌘Z puts the file back byte for byte; Escape typed in the page lets go of
 *              the element and the next leaves the screen. Pictures at both zooms in both themes
 *   pictures   slice C6: every screen that does not run shows its picture, drawn in main's hidden
 *              window; a changed file gives a new picture; a sleeping screen woken by the pointer is
 *              caught frame by frame across the swap and no frame is blank; a screen that reaches for
 *              the network, its parent, storage, a popup and the top window gets none of them there;
 *              a picture asked for at once comes at twice the card's size; a component from an imported
 *              library is in the picture; every address the hidden
 *              window was given answers 404 after; the window goes once it has been idle. How long a
 *              picture takes and what the window costs in memory are printed as INFO
 *
 * Ports: LIVE_CDP_PORT (9481) and LIVE_SERVER_PORT (8999). Touches only its scratch dir. Pictures and
 * results.json go to LIVE_OUT.
 */
import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import { createServer, request } from "node:http";
import { inflateSync } from "node:zlib";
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

/** Fourteen small screens of a made-up app, four to a row, so the board pane fits them above 40%. The first one's button tells Realm's page it was pressed. */
const SCREEN_NAMES = ["Sign in", "Home", "Search", "Item", "Cart", "Checkout", "Done", "Profile", "Settings", "Alerts", "Inbox", "Chat", "Empty", "Error"];
const SCREEN_TINTS = ["#0a84ff", "#30d158", "#ff9f0a", "#bf5af2"];
const SCREENS = SCREEN_NAMES.map((title, i) => ({
  id: `c3${String(i).padStart(4, "0")}`, kind: "screen", file: `cards/screen-${i}.html`, title,
  x: 40 + (i % 4) * 260, y: 60 + Math.floor(i / 4) * 320, w: 240, h: 300,
  text: `<style>body { margin: 0; font: 15px system-ui, sans-serif; color: #1d1d1f; } header { padding: 20px 16px 8px; font-size: 20px; font-weight: 600; }
.row { margin: 8px 16px; padding: 12px; border-radius: 10px; background: #f2f2f7; }
#go { position: absolute; left: 16px; right: 16px; top: 120px; height: 60px; border: 0; border-radius: 12px; background: ${SCREEN_TINTS[i % 4]}; color: white; font: inherit; font-weight: 600; }</style>
<header>${title}</header><div class="row">Screen ${i + 1} of 14</div><button id="go">Continue</button>
<script>document.getElementById("go").addEventListener("click", () => parent.postMessage({ type: "live-check:pressed" }, "*"));</script>`,
}));

/**
 * A screen that reaches for everything a page in the hidden window must not have. Each square is drawn
 * green when the reach was refused and red when it got through: its parent's document, storage, a
 * popup, a fetch and the top window. Every reach that would leave the frame names `HITS`, a listener
 * this check runs, which must hear nothing.
 */
const reachCard = (hits) => `<style>body { margin: 0; background: #fff; } .sq { position: absolute; top: 20px; width: 40px; height: 40px; background: #888; }</style>
${[0, 1, 2, 3, 4].map((i) => `<div id="s${i}" class="sq" style="left: ${20 + i * 60}px"></div>`).join("")}
<script>
const to = ${JSON.stringify(hits)};
const mark = (i, refused) => { document.getElementById("s" + i).style.background = refused ? "#00c800" : "#e00000"; };
let p = false; try { void parent.document.body; } catch (e) { p = true; } mark(0, p);
let s = false; try { localStorage.setItem("k", "v"); } catch (e) { s = true; } mark(1, s);
let w = null; try { w = window.open(to + "popup"); } catch (e) {} mark(2, w === null);
try { fetch(to + "fetch").then(() => mark(3, false), () => mark(3, true)); } catch (e) { mark(3, true); }
new Image().src = to + "img";
let t = false; try { top.location.href = to + "top"; } catch (e) { t = true; } mark(4, t);
</script>`;

/** A PNG's pixels (8-bit RGB or RGBA, not interlaced), as the hidden window and CDP write them. */
function decodePng(buf) {
  let p = 8, w = 0, h = 0, bpp = 4;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString("ascii", p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); bpp = { 2: 3, 6: 4 }[d[9]]; }
    else if (type === "IDAT") idat.push(d);
    else if (type === "IEND") break;
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[o + x - bpp] : 0, b = y ? px[o - stride + x] : 0, c = x >= bpp && y ? px[o - stride + x - bpp] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      px[o + x] = (raw[src + x] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f]) & 255;
    }
  }
  return { w, h, bpp, px };
}
const rgb = (img, x, y) => { const o = (Math.round(y) * img.w + Math.round(x)) * img.bpp; return [img.px[o], img.px[o + 1], img.px[o + 2]]; };
/** How much of a box in a picture is strong colour: a screen's button is, and a blank page or a title and size is not. */
function tinted(img, box) {
  const [x0, y0, x1, y1] = [box.x, box.y, box.x + box.width, box.y + box.height].map(Math.round);
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const c = rgb(img, x, y); if (Math.max(...c) - Math.min(...c) > 80) n++; }
  return n / ((x1 - x0) * (y1 - y0));
}
/** Resident memory of a process and everything under it, in MB. */
function treeMb(root) {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid=,rss="], { encoding: "utf8" }).trim().split("\n").map((l) => l.trim().split(/\s+/).map(Number));
  const ids = new Set([root]);
  for (let grew = true; grew;) { grew = false; for (const [pid, ppid] of rows) if (ids.has(ppid) && !ids.has(pid)) { ids.add(pid); grew = true; } }
  return Math.round(rows.filter(([pid]) => ids.has(pid)).reduce((t, [, , rss]) => t + rss, 0) / 1024);
}

/** The status the views listener answers an address with, asked on its own host as a frame asks. */
const status = (url) => new Promise((resolve) => {
  const u = new URL(url);
  const req = request({ host: "127.0.0.1", port: u.port, path: u.pathname, headers: { host: u.host } }, (res) => { res.resume(); resolve(res.statusCode); });
  req.on("error", (e) => resolve(e.message));
  req.end();
});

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
  const pending = new Map(), events = [], listeners = new Map();
  ws.addEventListener("message", (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { const { resolve, reject } = pending.get(m.id); pending.delete(m.id); m.error ? reject(new Error(m.error.message)) : resolve(m.result); return; }
    listeners.get(m.method)?.(m.params);
    if (m.method === "Runtime.exceptionThrown") events.push("EXC " + (m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text).slice(0, 300));
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") events.push("ERROR " + m.params.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300));
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  const ready = new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", rej); });
  return { ready, send, on: (method, fn) => listeners.set(method, fn), close: () => ws.close(), events };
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
      REALM_HOME: home, REALM_HTML_MENUS: "1", REALM_ENABLE_FAKE_AGENT: "1", REALM_FAKE_STANDS_IN: "claude,codex",
      REALM_PORT: String(SERVER_PORT), REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"),
      LIVE_USER_DATA: path.join(scratch, "userData"), LIVE_MAIN: path.join(repoRoot, "apps/desktop/out/main/index.js"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  // Main's own lines about pictures, printed, so a hidden window that cannot draw says why.
  electron.stderr.on("data", (d) => { for (const line of String(d).split("\n")) if (/snap|cardPicture|card picture/i.test(line)) console.log(`MAIN ${line.slice(0, 300)}`); });
  electron.stdout.on("data", () => {});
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
  return { c, api, space, stop, pid: electron.pid, libraries: path.join(home, "libraries") };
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
      text: el.textContent.slice(0, 200), frame: el.querySelector('iframe')?.getAttribute('sandbox') ?? null, using: el.dataset.using === 'true', drawn: !!el.querySelector('.md-table, .ui-diagram svg, .ui-chart .chart, .board-picture img') })),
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
  await sendKey(c, k, code, vk, modifiers);
}
/** A key to whatever has the focus now: a menu's Escape. */
async function sendKey(c, k, code, vk, modifiers = 0) {
  await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(modifiers || k.length > 1 ? {} : { text: k }) });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
}
const fit = (c) => key(c, "1", "Digit1", 49, 4);
const mouse = (c, type, at, extra = {}) =>
  c.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...extra });
async function clickAt(c, at, modifiers = 0) {
  await mouse(c, "mouseMoved", at, { button: "none", buttons: 0, modifiers });
  await mouse(c, "mousePressed", at, { modifiers });
  await mouse(c, "mouseReleased", at, { modifiers });
}
/** A held drag in steps, as a hand makes one; `hold` leaves the button down for a picture or an Escape. */
async function dragOn(c, from, to, { hold = false } = {}) {
  await mouse(c, "mouseMoved", from, { button: "none", buttons: 0 });
  await mouse(c, "mousePressed", from);
  for (let i = 1; i <= 8; i++) { await mouse(c, "mouseMoved", { x: from.x + (to.x - from.x) * i / 8, y: from.y + (to.y - from.y) * i / 8 }); await sleep(16); }
  if (!hold) await mouse(c, "mouseReleased", to);
}
/** The middle of a card's face on the screen. */
const cardMiddle = (c, id) => evalIn(c, `(() => { const r = document.querySelector('[data-card="${id}"] :is(.board-face, .board-picture)').getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
/** Where a board point is drawn on the screen. */
const boardPoint = async (c, x, y) => { const b = await board(c); return { x: b.ground.x + b.view.left + x * b.view.scale, y: b.ground.y + b.view.top + y * b.view.scale }; };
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

/** pnpm live canvas --parts refresh. Sample actual compositor frames through repeated edits. */
async function checkRefresh(c, boards) {
  const resize = async (width) => {
    await c.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 1, mobile: false });
    await sleep(600);
    await fit(c);
    return evalIn(c, `({ layers: document.querySelectorAll(".board-layer-row").length, width: document.querySelector(".board-body").clientWidth })`);
  };
  const narrow = await resize(1280);
  check("a narrow board keeps room for its cards", narrow.width < 800 && narrow.layers === 0, narrow);
  const wide = await resize(2300);
  check("a wide board opens Layers with all cards", wide.width >= 800 && wide.layers === SCREENS.length, wide);
  const card = SCREENS[0];
  const face = `[data-card="${card.id}"] .board-face`;
  const frame = () => evalIn(c, `document.querySelector('${face} iframe:not([data-pending])')?.src ?? null`);
  let shown = await until(frame, 10000, "live card");
  await until(() => evalIn(c, `[...document.querySelectorAll('.board-card[data-kind=screen]')].every(el =>
    el.querySelector('iframe:not([data-pending])') || el.querySelector('.board-screen-picture')?.naturalWidth)`), 30000, "all screens painted");
  await shot(c, "layers-open");
  const rect = await evalIn(c, `document.querySelector('${face}').getBoundingClientRect().toJSON()`);
  const images = [];
  c.on("Page.screencastFrame", (f) => {
    images.push(f.data);
    c.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  });
  await c.send("Page.startScreencast", { format: "png", maxWidth: 1150, maxHeight: 500, everyNthFrame: 1 });
  await until(() => images.length, 5000, "initial frame");
  for (const colour of SCREEN_TINTS.slice(1)) {
    fs.writeFileSync(path.join(boards, "screens.board", card.file), card.text.replace(SCREEN_TINTS[0], colour));
    shown = await until(async () => { const src = await frame(); return src && src !== shown ? src : null; }, 10000, "edited page");
  }
  await sleep(200);
  await c.send("Page.stopScreencast");
  const samples = images.map((data) => {
    const image = decodePng(Buffer.from(data, "base64"));
    const k = image.w / 2300;
    return tinted(image, { x: rect.x * k, y: rect.y * k, width: rect.width * k, height: rect.height * k });
  });
  check("a live screen stays painted through three successive edits", samples.length >= 4 && samples.every(n => n > 0.02),
    { frames: samples.length, least: Math.min(...samples) });
  await shot(c, "layers-after-edits");
}

async function main() {
  const { c, api, space, stop, pid, libraries } = await boot();
  const root = space.folderPath;
  const boards = path.join(root, "boards");
  writeBoard(path.join(boards, "launch.board"), "launch", LAUNCH);
  fs.writeFileSync(path.join(boards, "launch.board", "assets", "app-store-1.svg"), PICTURE);
  writeBoard(path.join(boards, "kinds.board"), "kinds", KINDS);
  fs.writeFileSync(path.join(boards, "kinds.board", "cards", "home.html"), "<p>Home</p>");
  writeBoard(path.join(boards, "screens.board"), "screens", SCREENS);
  // A listener on this Mac that a reaching screen names: it must hear nothing.
  const heard = [];
  const hits = createServer((req, res) => { heard.push(req.url); res.end("reached"); });
  await new Promise((r) => hits.listen(0, "127.0.0.1", r));
  writeBoard(path.join(boards, "reach.board"), "reach", [{ id: "d40001", kind: "screen", file: "cards/reach.html", title: "Reach", x: 0, y: 0, w: 320, h: 100,
    text: reachCard(`http://127.0.0.1:${hits.address().port}/`) }]);
  // Every agent-view address any frame or window is on, the hidden window's among them, as the debugger lists them.
  const everServed = new Set();
  const watching = setInterval(() => {
    fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).then((ts) => {
      for (const t of ts) if (/\.agent-view\.localhost:/.test(t.url)) everServed.add(t.url);
    }).catch(() => {});
  }, 100);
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

    if (process.env.LIVE_PARTS === "refresh") {
      await home();
      await openOnHome("boards");
      await openOnHome("screens.board");
      await opened("screens", 14);
      await checkRefresh(c, boards);
      clearInterval(watching);
      hits.close();
      return;
    }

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

    /* select, move, resize, duplicate, remove, undo: real pointer and key events, judged by board.json */
    const jsonPath = path.join(boards, "launch.board", "board.json");
    const onDisk = () => JSON.parse(fs.readFileSync(jsonPath, "utf8"));
    const geometry = (doc) => Object.fromEntries(doc.cards.map((x) => [x.id, [x.x, x.y, x.w, x.h, x.z ?? 0]]));
    const original = geometry(onDisk());
    const serverSelection = async () => (await api.call("canvas.read", { spaceId: space.id, board: path.join(boards, "launch.board"), bodies: [] })).selection;
    await fit(c); await settle();
    const sel = () => evalIn(c, `[...document.querySelectorAll('.board-sel')].map((el) => el.dataset.sel)`);
    const labelInk = (id) => evalIn(c, `(() => { const l = document.querySelector('[data-card="${id}"] .board-card-label'); const p = document.body.appendChild(document.createElement('i'));
      p.style.color = 'var(--accent-ink)'; const accent = getComputedStyle(p).color; p.remove(); return { ink: getComputedStyle(l).color, accent }; })()`);
    const handleSize = () => evalIn(c, `(() => { const h = document.querySelector('.board-sel-handle'); if (!h) return null; const r = h.getBoundingClientRect(); return [r.width, r.height]; })()`);

    await clickAt(c, await cardMiddle(c, "a10001"));
    await settle();
    const ink = await labelInk("a10001");
    check("a click chooses a card: its outline, four corners, and its label in the accent",
      js(await sel()) === js(["a10001"]) && (await evalIn(c, `document.querySelectorAll('[data-sel="a10001"] [data-handle]').length`)) === 4 && ink.ink === ink.accent, { sel: await sel(), ink });
    const sizeAtFit = await handleSize();
    await zoomIn(c); await zoomIn(c); await settle();
    const sizeZoomed = await handleSize();
    check("the corners keep their size on screen at any zoom", !!sizeAtFit && js(sizeAtFit) === js(sizeZoomed), { sizeAtFit, sizeZoomed });
    await fit(c); await settle();
    await shot(c, "c4b-one-selected-one-light");

    // A box from the ground left of the plan note down past the picture takes in those two and no more.
    await key(c, "Escape", "Escape", 27);
    await dragOn(c, await boardPoint(c, 10, 40), await boardPoint(c, 200, 400));
    await settle();
    const boxed = await sel();
    check("a box drawn on the ground chooses the cards it touches", js([...boxed].sort()) === js(["a10001", "a10003"]), boxed);
    check("and the server hears the selection, as an agent reads it", js([...(await serverSelection())].sort()) === js(["a10001", "a10003"]), await serverSelection());
    await clickAt(c, await cardMiddle(c, "a10006"), 8);
    await settle();
    await shot(c, "c4b-three-selected-one-light");
    await clickAt(c, await cardMiddle(c, "a10006"), 8);
    await settle();

    // Drag the two by 60 × 30 on screen; both move by the same whole board units, and nothing else does.
    const scale = (await board(c)).view.scale;
    const from = await cardMiddle(c, "a10001");
    await dragOn(c, from, { x: from.x + 60, y: from.y + 30 }, { hold: true });
    await sleep(200);
    const midDrag = await evalIn(c, `document.querySelector('[data-card="a10001"]').style.left`);
    check("mid-drag, the card follows the pointer and nothing is written yet", midDrag !== `${original.a10001[0]}px` && js(geometry(onDisk())) === js(original), { midDrag });
    await shot(c, "c4b-mid-drag-one-light");
    await mouse(c, "mouseReleased", { x: from.x + 60, y: from.y + 30 });
    const dragged = await until(() => { const g = geometry(onDisk()); return g.a10001[0] !== original.a10001[0] && g.a10003[0] !== original.a10003[0] ? g : null; }, 10000, "the drag written").catch(() => geometry(onDisk()));
    const moved = { x: dragged.a10001[0] - original.a10001[0], y: dragged.a10001[1] - original.a10001[1] };
    check("a drag moves every chosen card by the same whole units, written when it lifts",
      Math.abs(moved.x - 60 / scale) <= 1 && Math.abs(moved.y - 30 / scale) <= 1 && dragged.a10003[0] - original.a10003[0] === moved.x &&
      dragged.a10003[1] - original.a10003[1] === moved.y && js(dragged.a10002) === js(original.a10002), { moved, scale, a10003: dragged.a10003 });

    // Escape mid-drag puts it back with nothing written.
    const again = await cardMiddle(c, "a10001");
    await dragOn(c, again, { x: again.x + 80, y: again.y }, { hold: true });
    await key(c, "Escape", "Escape", 27);
    await mouse(c, "mouseReleased", { x: again.x + 80, y: again.y });
    await settle();
    check("Escape during a drag puts the cards back, and writes nothing", js(geometry(onDisk())) === js(dragged), geometry(onDisk()).a10001);

    // Size the questions note from its bottom right corner.
    await clickAt(c, await cardMiddle(c, "a10006"));
    await settle();
    const corner = await evalIn(c, `(() => { const r = document.querySelector('[data-handle="br"][data-card="a10006"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await dragOn(c, corner, { x: corner.x + 50, y: corner.y + 40 });
    const sized = await until(() => { const g = geometry(onDisk()); return g.a10006[2] !== original.a10006[2] ? g : null; }, 10000, "the size written").catch(() => geometry(onDisk()));
    check("a corner sizes the card from the opposite corner", sized.a10006[0] === original.a10006[0] && sized.a10006[1] === original.a10006[1] &&
      Math.abs(sized.a10006[2] - original.a10006[2] - 50 / scale) <= 1 && Math.abs(sized.a10006[3] - original.a10006[3] - 40 / scale) <= 1, sized.a10006);

    // ⌘D copies it beside itself, text and all; Backspace sends the copy to the bin.
    await key(c, "d", "KeyD", 68, 4);
    const copied = await until(() => { const d = onDisk(); return d.cards.length === 7 ? d : null; }, 10000, "the copy written").catch(() => onDisk());
    const copy = copied.cards.find((x) => !(x.id in original));
    const copyText = copy?.file ? fs.readFileSync(path.join(boards, "launch.board", copy.file), "utf8") : null;
    check("⌘D copies the card beside it, with its text in a file of its own", !!copy && copy.x === sized.a10006[0] + sized.a10006[2] + 32 && copy.y === sized.a10006[1] &&
      copy.file !== "cards/questions.md" && /second email/.test(copyText ?? ""), copy);
    check("and chooses the copy", js(await sel()) === js([copy?.id]), await sel());
    await key(c, "Backspace", "Backspace", 8);
    const binned = await until(() => { const d = onDisk(); return d.cards.length === 6 ? d : null; }, 10000, "the removal written").catch(() => onDisk());
    check("Backspace sends it to the board's bin, and deletes nothing", binned.removed?.some((r) => r.card.id === copy?.id) && fs.readdirSync(path.join(boards, "launch.board", ".bin")).length > 0,
      { removed: binned.removed?.map((r) => r.card.id) });

    // The menu a right-click opens on a card.
    const q = await cardMiddle(c, "a10006");
    await mouse(c, "mouseMoved", q, { button: "none", buttons: 0 });
    await mouse(c, "mousePressed", q, { button: "right", buttons: 2 });
    await mouse(c, "mouseReleased", q, { button: "right", buttons: 0 });
    const menu = await until(() => evalIn(c, `(() => { const m = document.querySelector('[role=menu]'); return m ? [...m.querySelectorAll('[role=menuitem]')].map((x) => x.textContent.trim()) : null; })()`), 5000, "the card menu").catch(() => null);
    check("a right-click on a card opens Duplicate, Bring to front, Send to back and Remove", !!menu && ["Duplicate", "Section from selection", "Bring to front", "Send to back", "Remove"].every((l, i) => menu[i]?.startsWith(l)), menu);
    await shot(c, "c4b-menu-one-light");
    await sendKey(c, "Escape", "Escape", 27);
    await settle();

    // ⌘Z takes each back: the removal, the copy, the size, the drag. board.json is as it was, to the number.
    for (let i = 0; i < 4; i++) { await key(c, "z", "KeyZ", 90, 4); await sleep(600); }
    const undone = await until(() => { const g = geometry(onDisk()); return js(g) === js(original) ? g : null; }, 10000, "every step undone").catch(() => geometry(onDisk()));
    check("⌘Z takes back the removal, the copy, the size and the drag, to the exact numbers in board.json", js(undone) === js(original), { undone, original });
    await key(c, "z", "KeyZ", 90, 12);
    const redone = await until(() => { const g = geometry(onDisk()); return g.a10001[0] !== original.a10001[0] ? g : null; }, 10000, "the redo").catch(() => geometry(onDisk()));
    check("⇧⌘Z does the drag again", js(redone.a10001) === js(dragged.a10001) && js(redone.a10003) === js(dragged.a10003), redone.a10001);
    await key(c, "z", "KeyZ", 90, 4);
    await until(() => js(geometry(onDisk())) === js(original), 10000, "back again").catch(() => {});

    // The same pictures in Atomize.
    await look("dark");
    await fit(c); await settle();
    await key(c, "Escape", "Escape", 27);
    await clickAt(c, await cardMiddle(c, "a10001"));
    await shot(c, "c4b-one-selected-atomize");
    await clickAt(c, await cardMiddle(c, "a10003"), 8);
    await clickAt(c, await cardMiddle(c, "a10006"), 8);
    await shot(c, "c4b-three-selected-atomize");
    const held = await cardMiddle(c, "a10001");
    await dragOn(c, held, { x: held.x + 60, y: held.y + 30 }, { hold: true });
    await sleep(200);
    await shot(c, "c4b-mid-drag-atomize");
    await key(c, "Escape", "Escape", 27);
    await mouse(c, "mouseReleased", { x: held.x + 60, y: held.y + 30 });
    const r = await cardMiddle(c, "a10006");
    await mouse(c, "mousePressed", r, { button: "right", buttons: 2 });
    await mouse(c, "mouseReleased", r, { button: "right", buttons: 0 });
    await until(() => evalIn(c, `!!document.querySelector('[role=menu]')`), 5000, "the card menu").catch(() => {});
    await shot(c, "c4b-menu-atomize");
    await sendKey(c, "Escape", "Escape", 27);
    await key(c, "Escape", "Escape", 27);
    await look("light");
    await settle();
    check("the pictures leave board.json as it was", js(geometry(onDisk())) === js(original), geometry(onDisk()));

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
    await opened("kinds", 2);
    // The page is served once the card's file has been read, a moment after the board draws.
    const k = await until(async () => { const b = await board(c); return b.cards.find((x) => x.id === "b20001")?.frame ? b : null; }, 10000, "the screen's page").catch(() => board(c));
    const screen = k.cards.find((x) => x.id === "b20001"), unknown = k.cards.find((x) => x.id === "b20002");
    check("a screen card in view runs its page, under its title and width", screen?.label === "Home" && screen.aside === "390" && screen.frame === "allow-scripts", screen);
    check("a card of an unknown kind keeps its place, with its title and a plain line", unknown?.label === "Card" && /Whiteboard sketch/.test(unknown.text) && /does not show sketch cards/.test(unknown.text), unknown);

    /* screens */
    await look("light");
    await home();
    await openOnHome("boards");
    await openOnHome("screens.board");
    await opened("screens", 14);
    await fit(c);
    const frames = () => evalIn(c, `[...document.querySelectorAll('.board-screen-frame')].map((f) => ({ card: f.closest('.board-card').dataset.card, src: f.src, sandbox: f.getAttribute('sandbox'), allow: f.getAttribute('allow') }))`);
    const seen = new Set();
    const note = async () => { const f = await frames(); for (const x of f) seen.add(x.src); return f; };
    const live = await until(async () => { const f = await note(); return f.length >= 11 ? f : null; }, 20000, "eleven screens running").catch(() => note());
    // One picture asked for at once first: if the hidden window cannot draw, its reason is printed here.
    const probe = await api.call("canvas.cardPicture", { spaceId: space.id, board: "boards/screens.board", card: SCREENS[13].file, w: 240, h: 300, urgent: true })
      .then((r) => `${r.png.length} base64 bytes`, (e) => `failed: ${e.message}`);
    console.log(`INFO a picture asked for at once: ${probe}`);
    const pictured = () => evalIn(c, `[...document.querySelectorAll('.board-card[data-kind=screen]')].filter((el) => !el.querySelector('iframe') && el.querySelector('img.board-screen-picture')).map((el) => el.dataset.card)`);
    const sleeping = await until(async () => { const p = await pictured(); return p.length >= 3 ? p : null; }, 60000, "three pictures").catch(() => pictured());
    await sleep(1500);
    const sb = await board(c);
    check("fourteen screens in view at 40% or more: fewer than twelve run, and every one asleep shows its picture",
      sb.view.scale >= 0.4 && live.length === 11 && sleeping.length === 3 && sb.cards.filter((x) => x.kind === "screen" && !x.frame).length === 3,
      { scale: sb.view.scale, live: live.length, pictured: sleeping.length });
    check("each runs sandboxed to scripts alone, with no permissions", live.every((f) => f.sandbox === "allow-scripts" && f.allow === "focus-without-user-activation 'none'"), live[0]);
    check("each is served on a host of its own", new Set(live.map((f) => new URL(f.src).host)).size === live.length && live.every((f) => /\.agent-view\.localhost:/.test(f.src)));
    await shot(c, "c6-screens-one-light");
    await look("dark");
    await shot(c, "c6-screens-atomize");
    await look("light");

    /* pictures */
    // A file changed under a sleeping screen gives it a new picture, and never shows the old one for it.
    const [asleepId, changedId] = sleeping;
    if (!changedId) throw new Error("no sleeping screen has a picture, so the picture rows cannot run");
    const srcOf = (id) => evalIn(c, `document.querySelector('[data-card="${id}"] img.board-screen-picture')?.getAttribute('src') ?? null`);
    const oldPicture = await srcOf(changedId);
    const changed = SCREENS.find((x) => x.id === changedId);
    fs.writeFileSync(path.join(boards, "screens.board", changed.file), changed.text.replace(/Screen \d+ of 14/, "Changed outside Realm"));
    const newPicture = await until(async () => { const now = await srcOf(changedId); return now && now !== oldPicture ? now : null; }, 60000, "the new picture").catch(() => null);
    check("a changed file gives the screen a new picture", !!oldPicture && !!newPicture && newPicture !== oldPicture, { before: oldPicture?.length, after: newPicture?.length });

    // Woken by the pointer: its picture holds until the page has drawn, and no frame across the swap is blank.
    const face = await evalIn(c, `(() => { const r = document.querySelector('[data-card="${asleepId}"] .board-face').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()`);
    // The frames the compositor puts on screen, not screenshots: on Linux a screenshot makes Chromium play
    // the machine's own pointer again, which takes the hover off the card.
    const painted = [], kinds = [], wide = await evalIn(c, "innerWidth");
    c.on("Page.screencastFrame", (f) => { painted.push(f.data); c.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
    await c.send("Page.startScreencast", { format: "png", maxWidth: 1800, maxHeight: 1000, everyNthFrame: 1 });
    await until(async () => painted.length > 0 || null, 5000, "the first frame").catch(() => {});
    await mouse(c, "mouseMoved", { x: face.x + face.width / 2, y: face.y + face.height / 2 }, { button: "none", buttons: 0 });
    for (const t0 = Date.now(); Date.now() - t0 < 4000; await sleep(20)) {
      const shown = await evalIn(c, `(() => { const el = document.querySelector('[data-card="${asleepId}"]'); return el.querySelector('img.board-screen-picture') ? "picture" : el.querySelector('.board-screen[data-waking]') ? "waking" : el.querySelector('iframe') ? "page" : "none"; })()`);
      if (shown !== kinds.at(-1)) kinds.push(shown);
    }
    await c.send("Page.stopScreencast");
    const over = await evalIn(c, `document.querySelector('.board-card:hover')?.dataset.card ?? null`);
    const tints = painted.map((data) => {
      const img = decodePng(Buffer.from(data, "base64")), k = img.w / wide;
      return tinted(img, { x: face.x * k, y: face.y * k, width: face.width * k, height: face.height * k });
    });
    check("a sleeping screen woken by the pointer swaps picture for page with no blank frame between",
      js(kinds) === js(["picture", "page"]) && tints.length >= 2 && tints.every((t) => t > 0.02),
      { frames: tints.length, kinds, over, asked: asleepId, least: Math.min(...tints).toFixed(3) });
    // The least shown sleep; hovering one wakes it, and another sleeps in its place.
    const asleep = { id: asleepId };
    const woke = await until(async () => { const f = await note(); return f.some((x) => x.card === asleep.id) ? f : null; }, 10000, "the hovered screen").catch(() => note());
    check("a hovered screen wakes, and still fewer than twelve run", woke.some((x) => x.card === asleep.id) && woke.length === 11, { woke: woke.some((x) => x.card === asleep.id), live: woke.length });

    // A click chooses the screen and its page does not hear it.
    await evalIn(c, `(() => { window.__pressed = 0; addEventListener("message", (e) => { if (e.data?.type === "live-check:pressed") window.__pressed++; }); return true; })()`);
    const pressedNow = () => evalIn(c, "window.__pressed");
    const first = SCREENS[0].id, spot = await cardMiddle(c, first);
    await clickAt(c, spot);
    await sleep(600);
    const chosen = await evalIn(c, `[...document.querySelectorAll('.board-sel')].map((el) => el.dataset.sel)`);
    check("a click on a screen chooses the card, and the page does not get it", js(chosen) === js([first]) && (await pressedNow()) === 0, { chosen, pressed: await pressedNow() });

    /* inside a screen (C5a): a double-click goes in, a click there picks an element and opens the inspector
       column, ⌥ gives the page its own click, an edit saves into the file and ⌘Z puts it back, and Escape
       typed in the page steps out. The button is 16 in from each side of the 240-wide screen, 120 down and 60 tall. */
    // The ground's corner is clear of every card, so a zoom round it reaches the board and leaves the first screen near.
    const zoomTo = async (scale) => {
      for (let i = 0; i < 12; i++) {
        const b = await board(c);
        if (Math.abs(b.view.scale - scale) < 0.0005) break;
        await wheel(c, { x: b.ground.x + 8, y: b.ground.y + 8 }, 0, Math.max(-50, Math.min(50, Math.log(b.view.scale / scale) / 0.005)), true);
        await sleep(300);
      }
      await settle();
      return (await board(c)).view.scale;
    };
    const frameBox = () => evalIn(c, `(() => { const f = document.querySelector('[data-card="${first}"] iframe')?.getBoundingClientRect();
      return f ? { x: f.left, y: f.top, s: f.width / 240 } : null; })()`);
    const buttonMiddle = async () => { const f = await frameBox(); return { x: f.x + 120 * f.s, y: f.y + 150 * f.s }; };
    // Beside its label, so a colour read there is the button's fill and never a letter's.
    const buttonFill = async () => { const f = await frameBox(); return { x: f.x + 40 * f.s, y: f.y + 150 * f.s }; };
    /** How far the picked outline is from the button, in pixels, on its worst edge. */
    const outlineOff = () => evalIn(c, `(() => {
      const o = document.querySelector('.board-el[data-picked]')?.getBoundingClientRect(), f = document.querySelector('[data-card="${first}"] iframe')?.getBoundingClientRect();
      if (!o || !f) return null;
      const s = f.width / 240, want = { x: f.left + 16 * s, y: f.top + 120 * s, w: 208 * s, h: 60 * s };
      return Math.max(Math.abs(o.left - want.x), Math.abs(o.top - want.y), Math.abs(o.width - want.w), Math.abs(o.height - want.h));
    })()`);
    const inside = () => evalIn(c, `({ using: document.querySelector('[data-card="${first}"]')?.dataset.using === 'true',
      column: document.querySelector('.board-inspector .dm-name')?.firstChild?.textContent ?? null, tag: document.querySelector('.board-inspector .dm-tagchip')?.textContent ?? null,
      over: !!document.querySelector('.board-el:not([data-picked])'), picked: document.querySelector('.board-el[data-picked]')?.textContent ?? null })`);
    /** The colour the compositor painted at a point, from a screencast frame: on Linux a screenshot plays the machine's pointer again. */
    const paintedAt = async (at) => {
      const got = [];
      c.on("Page.screencastFrame", (f) => { got.push(f.data); c.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
      await c.send("Page.startScreencast", { format: "png", maxWidth: 1800, maxHeight: 1000, everyNthFrame: 1 });
      await until(async () => got.length > 0 || null, 5000, "a frame").catch(() => {});
      await c.send("Page.stopScreencast");
      if (!got.length) return null;
      const img = decodePng(Buffer.from(got.at(-1), "base64")), k = img.w / (await evalIn(c, "innerWidth"));
      return rgb(img, at.x * k, at.y * k);
    };

    const at100 = await zoomTo(1);
    // A click into a frame just drawn can miss: the page has drawn, and below it answers the pointer, before any click goes in.
    await until(() => evalIn(c, `(() => { const el = document.querySelector('[data-card="${first}"]'); return !!el?.querySelector('iframe') && !el.querySelector('.board-screen[data-waking]'); })()`), 15000, "the first screen's page");
    const button = await buttonMiddle();
    await mouse(c, "mouseMoved", button, { button: "none", buttons: 0 });
    await mouse(c, "mousePressed", button, { clickCount: 1 }); await mouse(c, "mouseReleased", button, { clickCount: 1 });
    await mouse(c, "mousePressed", button, { clickCount: 2 }); await mouse(c, "mouseReleased", button, { clickCount: 2 });
    await until(async () => (await inside()).using || null, 5000, "inside the screen").catch(() => {});
    // The pointer moving over the page, as a hand moves it, until the page outlines what it is over.
    let step = 0;
    const hovering = await until(async () => {
      await mouse(c, "mouseMoved", { x: button.x + (step++ % 2 ? 4 : -4), y: button.y }, { button: "none", buttons: 0 });
      const n = await inside();
      return n.over ? { ...n, moves: step } : null;
    }, 5000, "the page's hover", 250).catch(() => inside());
    await clickAt(c, button);
    const pick = await until(async () => { const n = await inside(); return n.column ? n : null; }, 5000, "the inspector column").catch(() => inside());
    check("a double-click goes into a screen, the page outlines what the pointer is over, and a click picks it without the page getting it",
      hovering.using && hovering.over && pick.column === "Button" && pick.tag === "button#go" && pick.picked === "Button" && (await pressedNow()) === 0,
      { ...pick, over: hovering.over, pressed: await pressedNow() });
    const off100 = await outlineOff();
    check("at 100% the outline sits on the element, to a pixel", Math.abs(at100 - 1) < 0.005 && off100 !== null && off100 <= 1, { scale: at100, off: off100 });
    await shot(c, "c5a-picked-100-one-light");
    await look("dark");
    await shot(c, "c5a-picked-100-atomize");
    await look("light");

    const at59 = await zoomTo(0.59);
    const off59 = await outlineOff();
    const still = await inside();
    check("at 59% the outline still sits on the element, to a pixel", Math.round(at59 * 100) === 59 && still.column === "Button" && off59 !== null && off59 <= 1, { scale: at59, off: off59 });
    await shot(c, "c5a-picked-59-one-light");
    await look("dark");
    await shot(c, "c5a-picked-59-atomize");
    await look("light");

    const button59 = await buttonMiddle();
    await clickAt(c, button59, 1);
    const altPressed = await until(async () => ((await pressedNow()) > 0 ? pressedNow() : null), 5000, "the page's own click").catch(() => 0);
    check("with ⌥ held the page has its own click, and the element stays picked", altPressed === 1 && (await inside()).column === "Button", { pressed: altPressed });

    // A change of fill: saved into the card's file as that one change, shown by the page, and taken back by ⌘Z.
    const cardFile = path.join(boards, "screens.board", SCREENS[0].file), unedited = fs.readFileSync(cardFile, "utf8");
    await evalIn(c, `(() => { const i = document.querySelector('.board-inspector input[aria-label="Fill"]'); i.focus(); i.select(); return true; })()`);
    await c.send("Input.insertText", { text: "FF3B30" });
    const saved = await until(() => { const t = fs.readFileSync(cardFile, "utf8"); return t !== unedited ? t : null; }, 10000, "the edit saved").catch(() => null);
    const startTag = saved?.match(/<button id="go"[^>]*>/)?.[0] ?? null;
    check("a change of fill in the column saves that one change into the card's file, and nothing else",
      saved !== null && saved.replace(/<button id="go"[^>]*>/, '<button id="go">') === unedited && /background-color:\s*#ff3b30/i.test(startTag ?? ""), { startTag });
    const newFill = await until(async () => { const [r, g, b] = (await paintedAt(await buttonFill())) ?? [0, 0, 0]; return r > 220 && g < 100 && b < 90 ? [r, g, b] : null; }, 15000, "the new fill painted")
      .catch(async () => paintedAt(await buttonFill()));
    const showing = await evalIn(c, `(() => { const el = document.querySelector('[data-card="${first}"]');
      return { frame: !!el.querySelector('iframe'), waking: !!el.querySelector('.board-screen[data-waking]'), picture: !!el.querySelector('img.board-screen-picture') }; })()`);
    check("the page shows the new fill", !!newFill && newFill[0] > 220 && newFill[1] < 100 && newFill[2] < 90, { painted: newFill, showing });
    const swatch = await evalIn(c, `getComputedStyle(document.querySelector('.board-inspector input[aria-label="Fill"]').closest('.dm-field').querySelector('.dm-sw')).backgroundColor`);
    check("…and so does the swatch beside its value", swatch === "rgb(255, 59, 48)", { swatch });
    await shot(c, "c5a-filled-one-light");
    // Saving loaded the page again. It is asked for the element again, so the outline is still on it and the scroll still moves it.
    // An undo reaches the column before the page: given the page's old address, it waits for the new one.
    const frameSrc = () => evalIn(c, `document.querySelector('[data-card="${first}"] iframe')?.src ?? null`);
    const drawnAgain = (was = null) => until(() => evalIn(c, `(() => { const el = document.querySelector('[data-card="${first}"]'), f = el?.querySelector('iframe'); return !!f && f.src !== ${JSON.stringify(was)} && !el.querySelector('.board-screen[data-waking]'); })()`), 15000, "the page drawn again");
    await drawnAgain();
    const offSaved = await outlineOff();
    check("once the saved page has loaded again the element is still picked, its outline on it", (await inside()).picked === "Button" && offSaved !== null && offSaved <= 1, { off: offSaved });
    // Picked again with the pointer, the board has the keyboard: ⌘Z and ⇧⌘Z are its own, and the column shows what the file has.
    const fillField = () => evalIn(c, `document.querySelector('.board-inspector input[aria-label="Fill"]')?.value ?? null`);
    const boardHasKeys = () => until(() => evalIn(c, `document.activeElement?.classList.contains('board-ground') || null`), 4000, "the board's keyboard").catch(() => false);
    await clickAt(c, await buttonMiddle());
    // Where the runner's window manager keeps a click from moving the keyboard into the page, the frame is focused as Tab would, and clicked again.
    let keys = await boardHasKeys() ? "click" : null;
    if (!keys) {
      await evalIn(c, `document.querySelector('[data-card="${first}"] iframe').focus()`);
      await clickAt(c, await buttonMiddle());
      keys = await boardHasKeys() ? "frame focused first" : "not on the board";
    }
    const inColumn = await fillField();
    const beforeUndo = await frameSrc();
    // Sent as it is, without giving the board the keyboard first: the pick has to have done that.
    await sendKey(c, "z", "KeyZ", 90, 4);
    const back = await until(async () => { const v = await fillField(); return fs.readFileSync(cardFile, "utf8") === unedited && v !== null && v !== inColumn ? v : null; }, 15000, "the undo in the column").catch(fillField);
    await drawnAgain(beforeUndo);
    const plain = await paintedAt(await buttonFill());
    check("⌘Z with the element picked puts the fill back in the file, the page and the column", fs.readFileSync(cardFile, "utf8") === unedited && back === "0A84FF" && !!plain && plain[2] > 200 && plain[0] < 90,
      { keys, inColumn, back, painted: plain });
    const beforeRedo = await frameSrc();
    await sendKey(c, "z", "KeyZ", 90, 12);
    const refilled = await until(async () => ((await fillField()) === "FF3B30" ? "FF3B30" : null), 15000, "the redo in the column").catch(fillField);
    check("⇧⌘Z changes it again", refilled === "FF3B30" && fs.readFileSync(cardFile, "utf8") === saved, { refilled });
    // Escape typed in the page: the keyboard is in the page after a click there, and Escape steps out of it.
    await drawnAgain(beforeRedo);
    await clickAt(c, await buttonMiddle());
    // A click puts the keyboard in the page; where the runner's window manager keeps it out, the frame is focused as Tab would.
    const focused = await until(() => evalIn(c, `document.activeElement?.tagName === 'IFRAME' || null`), 3000, "the page's keyboard")
      .catch(() => evalIn(c, `(() => { document.querySelector('[data-card="${first}"] iframe').focus(); return document.activeElement?.tagName === 'IFRAME'; })()`));
    await sendKey(c, "Escape", "Escape", 27);
    await sleep(400);
    const once = await inside();
    await sendKey(c, "Escape", "Escape", 27);
    await sleep(400);
    const twice = await inside();
    check("Escape typed in the page lets go of the element, and the next leaves the screen",
      focused === true && once.column === null && once.using && !twice.using, { focused, once, twice });
    // A click on the bare ground gives the board the keyboard, so ⌘Z is the board's undo and not the page's or the Fill field's.
    const ground = (await board(c)).ground;
    await clickAt(c, { x: ground.x + 8, y: ground.y + 8 });
    await key(c, "z", "KeyZ", 90, 4);
    const putBack = await until(() => fs.readFileSync(cardFile, "utf8") === unedited || null, 10000, "the undo").catch(() => false);
    check("⌘Z puts the card's file back byte for byte", putBack === true, { now: putBack ? "as unedited" : fs.readFileSync(cardFile, "utf8").match(/<button id="go"[^>]*>/)?.[0] });

    await clickAt(c, await cardMiddle(c, first));
    await sleep(600);
    check("out of the screen, a click chooses the card again and the page does not get it", (await pressedNow()) === 1 && !(await inside()).using, { pressed: await pressedNow() });

    // The board closes: every address it was ever served on is given back.
    await note();
    const served = await Promise.all([...(await frames())].map((f) => status(f.src)));
    await home();
    await until(() => evalIn(c, `!document.querySelector('.board-ground')`), 10000, "the board closed").catch(() => {});
    await sleep(1000);
    const after = await Promise.all([...seen].map(async (u) => [u, await status(u)]));
    check("once the board closes, every address it was served on answers 404",
      served.every((s) => s === 200) && after.length >= 12 && after.every(([, s]) => s === 404),
      { live: served, served: after.length, still: after.filter(([, s]) => s !== 404) });

    // A picture asked for at once, as an agent's and a Save are: the screen that reaches for everything.
    const t0 = Date.now();
    const reach = await api.call("canvas.cardPicture", { spaceId: space.id, board: "boards/reach.board", card: "cards/reach.html", w: 320, h: 100, urgent: true });
    console.log(`INFO one picture, its window already open, ${Date.now() - t0} ms`);
    const png = decodePng(Buffer.from(reach.png, "base64"));
    fs.writeFileSync(path.join(OUT, "c6-reach.png"), Buffer.from(reach.png, "base64"));
    check("a picture asked for at once comes at twice the card's size", png.w === 640 && png.h === 200, { w: png.w, h: png.h });
    const squares = [0, 1, 2, 3, 4].map((i) => rgb(png, 2 * (40 + i * 60), 80));
    const refused = squares.map(([r, g]) => g > 150 && r < 80);
    check("in the hidden window a screen reaches its parent, storage, a popup, the network and the top window for nothing",
      refused[0] && refused[1] && refused[2] && refused[4] && squares[3][0] < 150 && heard.length === 0, { squares, heard });

    // A picture's colours are the page's own sRGB values on any display, as Figma's are, so the two can be compared.
    fs.writeFileSync(path.join(boards, "reach.board", "cards", "colours.html"), `<style>body{margin:0;display:flex}div{width:40px;height:40px}</style>` +
      ["rgb(30,170,90)", "rgb(255,0,0)", "rgb(18,52,86)", "rgb(250,200,30)"].map((c) => `<div style="background:${c}"></div>`).join(""));
    const swatches = decodePng(Buffer.from((await api.call("canvas.cardPicture", { spaceId: space.id, board: "boards/reach.board", card: "cards/colours.html", w: 160, h: 40, urgent: true })).png, "base64"));
    const known = [[30, 170, 90], [255, 0, 0], [18, 52, 86], [250, 200, 30]];
    const came = known.map((_, i) => rgb(swatches, 2 * (20 + i * 40), 40));
    check("a card picture's known colours come back exact", came.every((c, i) => c.join() === known[i].join()), { came, known });

    // A card can be any height: its picture is drawn smaller, whole, and never past the cap.
    fs.writeFileSync(path.join(boards, "reach.board", "cards", "tall.html"),
      `<style>body{margin:0}div{height:10000px;background:rgb(200,40,40)}div+div{background:rgb(40,90,200)}</style><div></div><div></div>`);
    const tall = decodePng(Buffer.from((await api.call("canvas.cardPicture", { spaceId: space.id, board: "boards/reach.board", card: "cards/tall.html", w: 500, h: 20000, urgent: true })).png, "base64"));
    const halves = [rgb(tall, tall.w / 2, 100), rgb(tall, tall.w / 2, tall.h - 100)];
    check("a very tall card is drawn whole in a picture 8192 pixels high",
      tall.w === 205 && tall.h === 8192 && halves[0][0] > 150 && halves[1][2] > 150, { w: tall.w, h: tall.h, halves });

    // A component from a library the person imported, which is in Realm's home and not in the board.
    const kit = path.join(libraries, "livekit");
    fs.mkdirSync(path.join(kit, "c"), { recursive: true });
    fs.writeFileSync(path.join(kit, "library.json"), js({ id: "livekit", name: "Live kit", source: { kind: "file" }, license: { id: "test", scope: "board" },
      components: [{ name: "Block", variants: [{ file: "c/block.html" }] }] }));
    fs.writeFileSync(path.join(kit, "c", "block.html"), `<div style="height:100px;background:rgb(30,160,90)"></div>`);
    fs.writeFileSync(path.join(boards, "reach.board", "cards", "kit.html"), `<style>body{margin:0}</style><div data-rc="livekit/Block"></div>`);
    const block = decodePng(Buffer.from((await api.call("canvas.cardPicture", { spaceId: space.id, board: "boards/reach.board", card: "cards/kit.html", w: 100, h: 100, urgent: true })).png, "base64"));
    const filled = [rgb(block, 20, 20), rgb(block, block.w / 2, block.h / 2), rgb(block, block.w - 20, block.h - 20)];
    check("a picture draws a component from an imported library", filled.every(([r, g, b]) => g > 120 && r < 80 && b < 130), filled);

    // Its window goes once it has been idle, and with it what it cost.
    const withWindow = treeMb(pid);
    const snapWindow = async () => (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json())).some((t) => t.url.startsWith("data:text/html"));
    const openNow = await snapWindow();
    await sleep(36000);
    const closed = !(await snapWindow());
    console.log(`INFO the hidden window costs ${withWindow - treeMb(pid)} MB while it is open`);
    check("the hidden window goes once it has been idle", openNow && closed, { openNow, closed });
    clearInterval(watching);
    const pictureUrls = [...everServed].filter((u) => !seen.has(u));
    const answered = await Promise.all(pictureUrls.map(async (u) => [u, await status(u)]));
    check("every address the hidden window was given answers 404 after its picture",
      pictureUrls.length > 0 && answered.every(([, s]) => s === 404), { pictures: pictureUrls.length, still: answered.filter(([, s]) => s !== 404) });
    hits.close();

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
