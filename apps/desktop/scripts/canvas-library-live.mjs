/**
 * Live check: the board's Library column (Boards K2b) in the built app, on a scratch home.
 *
 *   pnpm build && node apps/desktop/scripts/canvas-library-live.mjs
 *
 * lib.board holds two small screens and a made-up library of its own ("Live kit": Tag with a Tone axis
 * and a label, Stack, Banner). kit.board holds one screen made from Realm's iPhone kit. Rows:
 *   open      Library in the board's bar opens the column, with a group per library and where it is from
 *   search    a word narrows the tiles, and a word that matches nothing says so in one line
 *   keys      Tab from the search reaches the Figma row, then a tile, and Return on it puts the component in the chosen screen
 *   press     a tile pressed with a screen chosen goes at the end of that screen's file
 *   drag      a tile carried over a live screen shows the line where it would land, and lands in the
 *             element under the pointer, before the child there
 *   ground    a tile dropped on the ground makes a new screen holding it
 *   instance  an instance chosen in a screen shows its axis and its text; an axis change keeps its text,
 *             a text change keeps its axis, and Detach writes the component's markup in its place
 *   undo      one ⌘Z takes back each of those, to the byte
 *   kit       the iPhone kit's tiles are drawn (not blank), and a press puts one of its components in
 *   errors    no renderer errors
 * Pictures of kit.board in One light and Atomize: the column at rest, searching, while dragging, and with
 * an instance chosen. Pictures and results.json go to LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-canvas-library-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });
const js = (v) => JSON.stringify(v);
const rows = [];
const write = () => { for (const dir of outs) fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(rows, null, 2)); };
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  write();
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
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

/** A PNG's pixels (8-bit RGB or RGBA, not interlaced), as CDP writes them. */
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
/** How much of a box of a picture is ink on its white page. */
function inkedIn(img, x0, y0, w, h) {
  let n = 0;
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) { const o = (y * img.w + x) * img.bpp; if (Math.min(img.px[o], img.px[o + 1], img.px[o + 2]) < 245) n++; }
  return n / (w * h);
}
/**
 * The steepest step between two neighbouring pixels of a box, as a share of the box's whole range: 0.7
 * and up where it was drawn at the picture's own scale, about a half where it was drawn at one pixel
 * to a unit and stretched. Null for a box with nothing in it to judge by.
 */
function sharpnessIn(img, x0, y0, w, h) {
  const at = (x, y) => { const o = (y * img.w + x) * img.bpp; return (img.px[o] * 299 + img.px[o + 1] * 587 + img.px[o + 2] * 114) / 1000; };
  let lo = 255, hi = 0, step = 0;
  for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
    const v = at(x, y);
    lo = Math.min(lo, v); hi = Math.max(hi, v);
    if (x > x0) step = Math.max(step, Math.abs(v - at(x - 1, y)));
    if (y > y0) step = Math.max(step, Math.abs(v - at(x, y - 1)));
  }
  return hi - lo < 8 ? null : step / (hi - lo);
}
/** How much of a picture is ink on its white page: a component drawn is some, a blank cell none. */
function inked(img) {
  let n = 0;
  for (let i = 0; i < img.w * img.h; i++) { const o = i * img.bpp; if (Math.min(img.px[o], img.px[o + 1], img.px[o + 2]) < 245) n++; }
  return n / (img.w * img.h);
}

/* ── The boards ────────────────────────────────────────────────────────────────────────────────── */

const LIVE_KIT = {
  id: "live", name: "Live kit", source: { kind: "file" }, license: { id: "test", scope: "board" },
  components: [
    { name: "Tag", properties: { Tone: ["Blue", "Green"] }, variants: [{ props: { Tone: "Blue" }, file: "c/tag-blue.html" }, { props: { Tone: "Green" }, file: "c/tag-green.html" }] },
    { name: "Stack", variants: [{ file: "c/stack.html" }] },
    { name: "Banner", variants: [{ file: "c/banner.html" }] },
  ],
};
const tag = (bg) => `<span class="tag" style="display: inline-block; padding: 4px 10px; border-radius: 999px; background: ${bg}; color: #fff; font: 600 13px system-ui, sans-serif"><slot name="label">Tag</slot></span>`;
const KIT_FILES = {
  "c/tag-blue.html": tag("#0a84ff"),
  "c/tag-green.html": tag("#30a14e"),
  "c/stack.html": `<div style="display: flex; flex-direction: column; gap: 8px; min-height: 40px; padding: 12px; border-radius: 12px; background: #e5e5ea"><slot></slot></div>`,
  "c/banner.html": `<div style="padding: 14px 16px; border-radius: 12px; background: #ff9f0a; color: #1d1d1f; font: 600 15px system-ui, sans-serif"><slot name="title">Banner</slot></div>`,
};
const INBOX = `<style>body { margin: 0; font: 15px system-ui, sans-serif; color: #1d1d1f; background: #fff; } main { padding: 16px; }
h1 { margin: 0 0 12px; font-size: 20px; } #rows { display: flex; flex-direction: column; gap: 8px; } #rows p { margin: 0; padding: 12px; border-radius: 10px; background: #f2f2f7; }</style>
<main><h1>Inbox</h1><section id="rows"><p>One</p><p>Two</p><p>Three</p></section></main>
`;
const TAGGED = `<style>body { margin: 0; font: 15px system-ui, sans-serif; background: #fff; } main { padding: 24px; }</style>
<main><div data-rc="live/Tag" id="tag" data-variant="Tone=Blue" data-prop-label="New"></div></main>
`;
const LIB_CARDS = [
  { id: "f10001", kind: "screen", file: "cards/inbox.html", title: "Inbox", x: 40, y: 60, w: 300, h: 400 },
  { id: "f10002", kind: "screen", file: "cards/tagged.html", title: "Tagged", x: 380, y: 60, w: 300, h: 400 },
];

/* The iPhone kit's screen for the pictures: made-up content of a habit tracker. */
const rc = (ref, variant = "", inner = "", attrs = "") => `<div data-rc="iphone/${ref}"${variant ? ` data-variant="${variant}"` : ""}${attrs ? ` ${attrs}` : ""}>${inner}</div>`;
const row1 = (title, value) => rc("ListRow", "Leading=None,Accessory=Value and chevron", `<span slot="title">${title}</span><span slot="value">${value}</span>`);
const HABITS = `<style>html, body { margin: 0; } body { width: 390px; }</style>` + rc("Screen", "Background=Grouped,Mode=Light",
  rc("NavigationBar", "Style=Large title", `<span slot="title">Today</span>`) +
  `<div style="margin: 4px 0 16px">${rc("Segmented", "Segments=3", `<span slot="first">Today</span><span slot="second">Week</span><span slot="third">Month</span>`, `id="range"`)}</div>` +
  rc("List", "Style=Inset grouped", row1("Morning walk", "12 days") + row1("Read 20 pages", "5 days") + row1("Drink water", "30 days"), `id="habits"`) +
  rc("TabBar", "Items=4,Search=No", "", `slot="bottom"`));
const KIT_CARDS = [{ id: "a20001", kind: "screen", file: "cards/today.html", title: "Today", x: 40, y: 60, w: 390, h: 844 }];

function writeBoard(dir, title, cards, files) {
  fs.mkdirSync(path.join(dir, "cards"), { recursive: true });
  for (const [rel, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true }); fs.writeFileSync(path.join(dir, rel), text); }
  fs.writeFileSync(path.join(dir, "board.json"), JSON.stringify({ format: "realm-board/1", title, cards }, null, 2) + "\n");
}

const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/* ── Driving the app ───────────────────────────────────────────────────────────────────────────── */

let step = "launch";
const at = (name) => { step = name; console.log(`STEP ${name}`); };
const limit = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`no answer in ${ms} ms at "${step}" (${what})`); })]);
setTimeout(() => { row("the check ran to the end", false, `still at "${step}" after 6 minutes`); process.exit(1); }, 360_000).unref();

let app = null;
let api = null;
const errors = [];
const ev = (expr) => limit(app.page.eval(expr), 30_000, `page: ${expr.slice(0, 80)}`);
const send = (method, params) => limit(app.page.send(method, params), 10_000, method);
const inCard = (src, expr) => limit(app.main.eval(`(async () => {
  const { webContents } = require("electron");
  for (const wc of webContents.getAllWebContents()) for (const f of wc.mainFrame.framesInSubtree) {
    let url = ""; try { url = f.url; } catch { continue; }
    if (url !== ${js(src)}) continue;
    return await Promise.race([f.executeJavaScript(${js(expr)}), new Promise((r) => setTimeout(() => r("timeout"), 5000))]);
  }
  return "no such frame";
})()`), 30_000, "in the card");

const mouse = (type, p, extra = {}) => send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...extra });
const hover = (p) => mouse("mouseMoved", p, { button: "none", buttons: 0 });
async function clickAt(p) { await hover(p); await mouse("mousePressed", p); await mouse("mouseReleased", p); }
/** A held carry in steps, as a hand makes one; the button stays down until `drop`. */
async function carry(from, to) {
  await hover(from);
  await mouse("mousePressed", from);
  for (let i = 1; i <= 10; i++) { await mouse("mouseMoved", { x: from.x + (to.x - from.x) * i / 10, y: from.y + (to.y - from.y) * i / 10 }); await sleep(20); }
}
const drop = (p) => mouse("mouseReleased", p);
/** The board reads its chords as a Mac's on every platform, so ⌘ is its command key on Linux too. */
const MOD = 4;
async function key(k, code, vk, modifiers = 0) {
  await send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(modifiers || k.length > 1 ? {} : { text: k }), ...(k === "Enter" ? { text: "\r" } : {}) });
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
}
/** ⌘Z with the board's keyboard. */
async function undo() {
  await ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`);
  await key("z", "KeyZ", 90, MOD);
}
const press = (label, scope) => ev(`(() => {
  const b = [...document.querySelectorAll(${js(scope)} + ' button, [role=menuitem]')].find((x) => (x.getAttribute('aria-label') ?? x.textContent.trim()) === ${js(label)} || x.textContent.trim().startsWith(${js(label)}));
  if (!b) return false; b.click(); return true; })()`);
const rect = (sel) => ev(`(() => { const r = document.querySelector(${js(sel)})?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; })()`);
const middle = (r) => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
/** A tile's middle, found by its library and name and scrolled into the column's view. */
const tileAt = async (lib, name) => {
  const r = await ev(`(() => {
    const t = [...document.querySelectorAll('.board-library section[aria-label=${js(lib)}] .board-library-tile')].find((x) => x.querySelector('.board-library-tile-name').textContent === ${js(name)});
    if (!t) return null;
    t.scrollIntoView({ block: "nearest" });
    const r = t.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height };
  })()`);
  if (!r) throw new Error(`no tile ${lib}/${name}: ${js(await ev(`({ search: document.querySelector('.board-library input')?.value, open: !!document.querySelector('.board-library'),
    groups: [...document.querySelectorAll('.board-library-group')].map((g) => g.getAttribute('aria-label') + ':' + [...g.querySelectorAll('.board-library-tile-name')].map((n) => n.textContent).slice(0, 4).join(',')) })`))}`);
  await sleep(150);
  return middle(await ev(`(() => { const t = document.elementFromPoint(${r.x + r.w / 2}, ${r.y + r.h / 2})?.closest('.board-library-tile')?.getBoundingClientRect(); return t ? { x: t.left, y: t.top, w: t.width, h: t.height } : null; })()`) ?? r);
};

/**
 * A picture from the compositor's own frames, for a drag held under the pointer: on Linux a screenshot
 * makes Chromium play the machine's own pointer again, which ends the carry.
 */
async function frameShot(name) {
  const got = [];
  app.page.on("Page.screencastFrame", (f) => { got.push(f.data); app.page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
  await send("Page.startScreencast", { format: "png", maxWidth: 3360, maxHeight: 2000, everyNthFrame: 1 });
  await until(async () => got.length > 0 || null, 5000, "a frame").catch(() => {});
  await sleep(300);
  await send("Page.stopScreencast", {});
  if (got.length) for (const dir of outs) fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(got.at(-1), "base64"));
  console.log(`SCREENSHOT ${name}`);
}

async function shot(name) {
  await ev(`(() => { if (document.activeElement?.matches('.board-library-tile, .board-library-seg input')) document.activeElement.blur(); return true; })()`);
  await sleep(500);
  const r = await send("Page.captureScreenshot", { format: "png" });
  for (const dir of outs) fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(r.data, "base64"));
  console.log(`SCREENSHOT ${name}`);
}

try {
  at("boot");
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-canvas-library-live-"));
  fs.mkdirSync(path.join(scratch, "home", "themes"), { recursive: true });
  fs.writeFileSync(path.join(scratch, "home", "themes", "atomize-color-theme.json"), js(ATOMIZE));
  app = await launchLiveApp({ name: "canvas-library", inspect: true, scratch,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
  app.page.on("Runtime.exceptionThrown", (p) => errors.push("EXC " + (p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).slice(0, 300)));
  app.page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error") errors.push("ERROR " + p.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 300)); });
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await send("Emulation.setDeviceMetricsOverride", { width: 1680, height: 1000, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute('data-window-inactive');
    new MutationObserver(() => r.removeAttribute('data-window-inactive')).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);
  await setupLiveSpace(app.page, "Boards");

  await ev(`(async () => { const s = ${STORE}; s.setState({ onboardingSessionId: null }); await s.getState().setReduceMotion('off'); return true; })()`);
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const root = space.folderPath, boards = path.join(root, "boards");
  const libDir = path.join(boards, "lib.board");
  writeBoard(libDir, "lib", LIB_CARDS, { "cards/inbox.html": INBOX, "cards/tagged.html": TAGGED, "libraries/live/library.json": js(LIVE_KIT),
    ...Object.fromEntries(Object.entries(KIT_FILES).map(([k, v]) => [`libraries/live/${k}`, v])) });
  writeBoard(path.join(boards, "kit.board"), "kit", KIT_CARDS, { "cards/today.html": HABITS });
  fs.writeFileSync(path.join(root, "notes.md"), "# Notes\n");
  const inbox = path.join(libDir, "cards/inbox.html"), tagged = path.join(libDir, "cards/tagged.html"), boardJson = path.join(libDir, "board.json");
  const read = (f) => fs.readFileSync(f, "utf8");
  const cardsOnDisk = () => JSON.parse(read(boardJson)).cards;

  const look = async (mode) => {
    await until(async () => {
      if (await ev(`document.documentElement.dataset.mode === ${js(mode)}`)) return true;
      await api.call("settings.set", { key: "ui.theme", value: mode });
      return false;
    }, 10_000, `mode ${mode}`);
    await sleep(600);
  };
  for (const [k, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme" })) await api.call("settings.set", { key: k, value });
  await look("light");
  await api.call("documents.openPath", { spaceId: space.id, path: path.join(root, "notes.md") });
  await until(async () => ev(`!!document.querySelector('.documents-pane')`), 20_000, "the documents pane");
  await ev(`(() => { document.querySelector('[aria-label="Side panel width"]')?.focus(); return true; })()`);
  await key("Home", "Home", 36);
  await sleep(500);

  const openBoard = async (name, file) => {
    await ev(`(() => { document.querySelector('.documents-home-tab button')?.click(); return true; })()`);
    await until(async () => ev(`!!document.querySelector('.documents-pane section[aria-label="Folders"]')`), 15_000, "the home's folders");
    if (!(await press(file, ".documents-pane [role=listitem]"))) await until(async () => press("boards", ".documents-pane [role=listitem]"), 15_000, "boards on the home");
    await until(async () => press(file, ".documents-pane [role=listitem]"), 15_000, `${file} on the home`);
    await until(async () => ev(`document.querySelector('.board-name')?.textContent === ${js(name)} && document.querySelectorAll('.board-card').length > 0`), 20_000, `${name} open`);
  };
  /** Every screen's page drawn and answering. */
  const pagesUp = (ids) => until(async () => ev(`${js(ids)}.every((id) => { const el = document.querySelector('[data-card="' + id + '"]'); return !!el?.querySelector('iframe') && !el.querySelector('.board-screen[data-waking]'); })`), 20_000, "the screens' pages")
    .catch(async (e) => { throw new Error(`${e.message}: ${js(await ev(`({ view: document.querySelector('.board-layer')?.style.transform, ground: document.querySelector('.board-ground')?.getBoundingClientRect().width,
      cards: [...document.querySelectorAll('.board-card')].map((el) => el.dataset.card + ':' + (el.querySelector('iframe') ? 'page' : el.querySelector('.board-screen[data-waking]') ? 'waking' : 'asleep')) })`))}`); });
  const frameOf = (id) => ev(`(() => { const f = document.querySelector('[data-card="${id}"] iframe'), r = f?.getBoundingClientRect();
    return r ? { x: r.left, y: r.top, w: r.width, h: r.height, src: f.src } : null; })()`);
  /** What the board says of itself: the chosen cards, its state word, and any notice up. */
  const said = () => ev(`({ chosen: [...document.querySelectorAll('.board-sel')].map((e) => e.dataset.sel), state: document.querySelector('.board-state')?.textContent ?? null,
    focus: document.activeElement?.className ?? null, toasts: (${STORE}?.getState().toasts ?? []).map((t) => JSON.stringify(t).slice(0, 200)) })`);
  const fit = async () => { await ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`); await key("1", "Digit1", 49, MOD); await sleep(500); };

  /* open */
  at("open");
  await openBoard("lib", "lib.board");
  const openedBefore = await ev(`!!document.querySelector('.board-library')`);
  await until(async () => press("Library", ".board-bar"), 5000, "the Library button");
  await until(async () => ev(`document.querySelectorAll('.board-library-group').length >= 2`), 15_000, "the library groups");
  const groups = await ev(`[...document.querySelectorAll('.board-library-group')].map((g) => g.querySelector('.board-library-name').textContent + ':' + g.querySelectorAll('.board-library-tile').length)`);
  const pressed = await ev(`document.querySelector('.board-bar [aria-label="Library"]').getAttribute('aria-pressed')`);
  row("Library in the bar opens the column: this board's library first, then Realm's iPhone kit, each saying where it is from",
    !openedBefore && pressed === "true" && groups[0] === "Live kitThis board:3" && groups.some((g) => /^Realm iPhoneRealm:\d{2}$/.test(g)), { groups, pressed });
  for (const library of ["live", "iphone"]) {
    const from = Date.now();
    const sheet = await api.call("canvas.libraryPicture", { spaceId: space.id, board: "boards/lib.board", library }).catch((e) => ({ error: String(e) }));
    if (sheet.error) { row(`${library}'s sheet is drawn`, false, sheet.error); continue; }
    const took = Date.now() - from;
    const png = Buffer.from(sheet.png, "base64");
    for (const dir of outs) fs.writeFileSync(path.join(dir, `sheet-${library}.png`), png);
    const img = decodePng(png), rowsOf = Math.ceil(sheet.names.length / sheet.columns), cw = Math.floor(img.w / sheet.columns), ch = Math.floor(img.h / rowsOf);
    const cells = sheet.names.map((name, i) => [name, Number(inkedIn(img, (i % sheet.columns) * cw, Math.floor(i / sheet.columns) * ch, cw, ch).toFixed(3))]);
    const blank = cells.filter(([, ink]) => ink < 0.002).map(([name]) => name);
    row(`${library}'s sheet draws its components, one to a cell`, blank.length <= Math.floor(cells.length / 10), { ms: took, size: [img.w, img.h], columns: sheet.columns, blank, cells: cells.slice(0, 8) });
    if (library !== "iphone") continue; // the made-up kit has no contrast to judge its tiles by
    const soft = sheet.names.map((name, i) => [name, sharpnessIn(img, (i % sheet.columns) * cw, Math.floor(i / sheet.columns) * ch, cw, ch)]).filter(([, s]) => s !== null && s < 0.65).map(([name, s]) => [name, Number(s.toFixed(2))]);
    row("every tile of the iPhone kit's sheet is sharp", blank.length < cells.length && soft.length === 0, { soft });
  }
  await fit();
  const ids = LIB_CARDS.map((x) => x.id);
  await pagesUp(ids);

  /* search */
  at("search");
  const search = async (q) => {
    await ev(`(() => { const i = document.querySelector('.board-library input[aria-label="Search components"]'); i.focus(); i.select(); return true; })()`);
    if (q) await send("Input.insertText", { text: q }); else await key("Backspace", "Backspace", 8);
    await sleep(250);
    return ev(`({ tiles: [...document.querySelectorAll('.board-library-tile')].map((t) => t.closest('section').getAttribute('aria-label') + '/' + t.querySelector('.board-library-tile-name').textContent),
      line: document.querySelector('.board-library-scroll > .board-library-line')?.textContent ?? null })`);
  };
  const narrowed = await search("banner");
  row("a word narrows the tiles to the components it names", js(narrowed.tiles) === js(["Live kit/Banner"]) && narrowed.line === null, narrowed);
  const none = await search("zzqx");
  row("a word that matches nothing says so in one line", none.tiles.length === 0 && none.line === "No components match “zzqx”.", none);
  const all = await search("");
  row("an empty search shows every tile again", all.tiles.length > 40 && all.line === null, { tiles: all.tiles.length });

  /* keys */
  at("keys");
  await clickAt(middle(await rect(`[data-card="f10001"] .board-face`)));
  await until(async () => ev(`[...document.querySelectorAll('.board-sel')].map((e) => e.dataset.sel).join() === 'f10001'`), 5000, "the inbox chosen");
  const inboxAsWritten = read(inbox);
  await ev(`(() => { document.querySelector('.board-library input[aria-label="Search components"]').focus(); return true; })()`);
  await key("Tab", "Tab", 9);
  const figmaRow = await ev(`document.activeElement?.classList.contains('board-figma-row') ?? false`);
  await key("Tab", "Tab", 9);
  const tabbed = await ev(`document.activeElement?.closest('.board-library-tile')?.querySelector('.board-library-tile-name').textContent ?? null`);
  await key("Enter", "Enter", 13);
  const returned = await until(async () => (read(inbox) !== inboxAsWritten ? read(inbox) : null), 10_000, "the Return written").catch(() => read(inbox));
  row("Tab from the search reaches the Figma row, then the first tile, and Return puts that one at the end of the chosen screen",
    figmaRow && tabbed === "Tag" && returned === `${inboxAsWritten}<div data-rc="live/Tag"></div>\n`, { figmaRow, tabbed, tail: returned.slice(-60), seen: await said() });
  await undo();
  const keysUndone = await until(async () => read(inbox) === inboxAsWritten || null, 10_000, "the undo").catch(() => false);
  row("one ⌘Z takes it out again, to the byte", keysUndone === true, { tail: read(inbox).slice(-60) });

  /* press */
  at("press");
  await clickAt(middle(await rect(`[data-card="f10001"] .board-face`)));
  await sleep(300);
  await clickAt(await tileAt("Live kit", "Banner"));
  const pressedIn = await until(async () => (read(inbox) !== inboxAsWritten ? read(inbox) : null), 10_000, "the press written").catch(() => read(inbox));
  row("a tile pressed with a screen chosen goes at the end of that screen's file, in one write",
    pressedIn === `${inboxAsWritten}<div data-rc="live/Banner"></div>\n`, { tail: pressedIn.slice(-60), seen: await said() });
  await pagesUp(ids);
  const drawnIn = await inCard((await frameOf("f10001")).src, `(() => { const b = document.querySelector('[data-rc="live/Banner"]'); return b ? { h: Math.round(b.getBoundingClientRect().height), text: b.textContent } : null; })()`);
  row("the screen's page draws the component", drawnIn?.h > 20 && drawnIn.text === "Banner", drawnIn);
  await undo();
  row("one ⌘Z takes the press back, to the byte", await until(async () => read(inbox) === inboxAsWritten || null, 10_000, "the undo").catch(() => false), { tail: read(inbox).slice(-60) });

  /* drag onto a live screen */
  at("drag");
  await pagesUp(ids);
  const frame = await frameOf("f10001");
  const two = await inCard(frame.src, `(() => { const r = [...document.querySelectorAll('#rows p')][1].getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; })()`);
  const s = frame.w / 300;
  const target = { x: frame.x + (two.x + two.w / 2) * s, y: frame.y + (two.y + two.h * 0.3) * s };
  await carry(await tileAt("Live kit", "Stack"), target);
  for (let i = 0; i < 4; i++) { await mouse("mouseMoved", { x: target.x + (i % 2 ? 3 : -3), y: target.y }); await sleep(120); }
  const line = await until(async () => rect(".board-drop-line"), 5000, "the drop line").catch(() => null);
  const ghost = await ev(`document.querySelector('.board-carry')?.textContent ?? null`);
  const lineWant = frame.y + (two.y - 1) * s;
  row("carried over a live screen, the line shows where it would land: above the row under the pointer, across its width",
    ghost === "Stack" && !!line && Math.abs(line.y - lineWant) <= 3 && Math.abs(line.x - (frame.x + two.x * s)) <= 3 && Math.abs(line.w - two.w * s) <= 3, { line, want: { y: lineWant, x: frame.x + two.x * s, w: two.w * s }, ghost });
  await drop(target);
  const dragged = await until(async () => (read(inbox) !== inboxAsWritten ? read(inbox) : null), 10_000, "the drop written").catch(() => read(inbox));
  row("dropped, it lands in the element under the pointer, before the row there",
    dragged === inboxAsWritten.replace("<p>One</p><p>Two</p>", `<p>One</p><div data-rc="live/Stack"></div><p>Two</p>`), { rows: dragged.match(/<section[^]*<\/section>/)?.[0], seen: await said() });
  await undo();
  row("one ⌘Z takes the drop back, to the byte", await until(async () => read(inbox) === inboxAsWritten || null, 10_000, "the undo").catch(() => false), {});

  /* drop on the ground */
  at("ground");
  const g = await rect(".board-ground");
  const bare = { x: g.x + 40, y: g.y + g.h - 80 };
  const under = await ev(`document.elementFromPoint(${bare.x}, ${bare.y})?.className ?? null`);
  const cardsBefore = cardsOnDisk();
  await carry(await tileAt("Live kit", "Tag"), bare);
  const outline = await until(async () => rect(".board-drop-ground"), 5000, "the new screen's outline").catch(() => null);
  await drop(bare);
  const grown = await until(async () => { const c = cardsOnDisk(); return c.length > cardsBefore.length ? c : null; }, 10_000, "the new screen").catch(() => cardsOnDisk());
  const made = grown.find((x) => !ids.includes(x.id));
  const madeText = made?.file ? read(path.join(libDir, made.file)) : "";
  row("dropped on the ground it makes a new screen holding it, drawn first as an outline where it will go",
    !!outline && made?.kind === "screen" && /<div data-rc="live\/Tag"><\/div>/.test(madeText), { under, outline, made, madeText, seen: await said() });
  await undo();
  const shrunk = await until(async () => (js(cardsOnDisk()) === js(cardsBefore) ? true : null), 10_000, "the undo").catch(() => false);
  row("one ⌘Z takes the new screen away again", shrunk === true, { cards: cardsOnDisk().map((x) => x.id) });

  /* an instance */
  at("instance");
  const taggedAsWritten = read(tagged);
  const pick = async () => {
    await pagesUp(["f10002"]);
    const f = await frameOf("f10002"), k = f.w / 300, spot = { x: f.x + 34 * k, y: f.y + 34 * k };
    const using = () => ev(`document.querySelector('[data-card="f10002"]')?.dataset.using === 'true'`);
    if (!(await using())) {
      await hover(spot);
      await mouse("mousePressed", spot); await mouse("mouseReleased", spot);
      await mouse("mousePressed", spot, { clickCount: 2 }); await mouse("mouseReleased", spot, { clickCount: 2 });
      await until(using, 5000, "inside the screen").catch(() => {});
    }
    let n = 0;
    await until(async () => { await hover({ x: spot.x + (n++ % 2 ? 3 : -3), y: spot.y }); return ev(`!!document.querySelector('.board-el')`); }, 5000, "the page's hover").catch(() => {});
    await clickAt(spot);
    return until(async () => ev(`document.querySelector('.board-library-instance') ? true : null`), 5000, "the instance in the column").catch(() => false);
  };
  const fields = () => ev(`(() => { const p = document.querySelector('.board-library-instance'); if (!p) return null;
    return { name: p.querySelector('.dm-name')?.firstChild?.textContent, axis: p.querySelector('.dm-sec-t')?.textContent,
      chosen: p.querySelector('.seg-opt[data-selected]')?.textContent, text: p.querySelector('.board-library-text input')?.value,
      textName: p.querySelector('.board-library-text .dm-quiet')?.textContent,
      texts: [...p.querySelectorAll('.board-library-text')].map((l) => [l.querySelector('.dm-quiet').textContent, l.querySelector('input').value]) }; })()`);
  const picked = await pick();
  const shown = await fields();
  row("an instance chosen in a screen heads the column with its axis, its text and Detach",
    picked === true && shown?.name === "Tag" && shown.axis === "Tone" && shown.chosen === "Blue" && shown.text === "New" && shown.textName === "Label", shown);

  await ev(`(() => { [...document.querySelectorAll('.board-library-instance .seg-opt')].find((l) => l.textContent === 'Green').click(); return true; })()`);
  const toned = await until(async () => (read(tagged) !== taggedAsWritten ? read(tagged) : null), 10_000, "the axis written").catch(() => read(tagged));
  row("an axis changed in the column rewrites the instance's variant and keeps its text",
    toned === taggedAsWritten.replace(`data-variant="Tone=Blue"`, `data-variant="Tone=Green"`), { tag: toned.match(/<div data-rc[^>]*>/)?.[0], seen: await said() });
  await undo();
  row("one ⌘Z puts the axis back, to the byte", await until(async () => read(tagged) === taggedAsWritten || null, 10_000, "the undo").catch(() => false), {});

  if (!(await ev(`!!document.querySelector('.board-library-instance')`))) await pick();
  // The column reads the file again a moment after the undo.
  await until(async () => (await fields())?.chosen === "Blue" || null, 5_000, "the column after the undo").catch(() => {});
  await ev(`(() => { const i = document.querySelector('.board-library-text input'); i.focus(); i.select(); return true; })()`);
  await send("Input.insertText", { text: "Done" });
  await key("Enter", "Enter", 13);
  const retexted = await until(async () => (read(tagged) !== taggedAsWritten ? read(tagged) : null), 10_000, "the text written").catch(() => read(tagged));
  row("a text changed in the column rewrites that prop and keeps the axis",
    retexted === taggedAsWritten.replace(`data-prop-label="New"`, `data-prop-label="Done"`), { tag: retexted.match(/<div data-rc[^>]*>/)?.[0] });
  await undo();
  row("one ⌘Z puts the text back, to the byte", await until(async () => read(tagged) === taggedAsWritten || null, 10_000, "the undo").catch(() => false), {});

  if (!(await ev(`!!document.querySelector('.board-library-instance')`))) await pick();
  await until(async () => (await fields())?.text === "New" || null, 5_000, "the column after the undo").catch(() => {});
  await ev(`(() => { [...document.querySelectorAll('.board-library-instance button')].find((b) => b.textContent === 'Detach').click(); return true; })()`);
  const detached = await until(async () => (read(tagged) !== taggedAsWritten ? read(tagged) : null), 10_000, "the detach written").catch(() => read(tagged));
  row("Detach writes the component's own markup in its place, its text filled in and its library's styles kept",
    !detached.includes('data-rc="') && detached.includes('data-rc-styles="live"') && /<span class="tag"[^>]*background: #0a84ff[^>]*>New<\/span>/.test(detached), { main: detached.match(/<main>[^]*<\/main>/)?.[0] });
  await undo();
  row("one ⌘Z puts the instance back, to the byte", await until(async () => read(tagged) === taggedAsWritten || null, 10_000, "the undo").catch(() => false), {});
  await key("Escape", "Escape", 27);
  await key("Escape", "Escape", 27);
  await sleep(300);

  /* the iPhone kit */
  at("kit");
  await ev(`(() => { document.querySelector('.board-library section[aria-label="Realm iPhone"]').scrollIntoView({ block: "start" }); return true; })()`);
  const drawn = await until(async () => ev(`(() => { const t = [...document.querySelectorAll('.board-library section[aria-label="Realm iPhone"] .board-library-tile')].slice(0, 6);
    return t.length === 6 && t.every((x) => x.querySelector('[data-drawn]')) ? t.map((x) => { const r = x.querySelector('.board-library-picture').getBoundingClientRect();
      return { name: x.querySelector('.board-library-tile-name').textContent, x: r.left, y: r.top, w: r.width, h: r.height }; }) : null; })()`), 30_000, "the kit's tiles drawn").catch(() => []);
  await sleep(400);
  const inks = [];
  for (const t of drawn) {
    const shotOf = await send("Page.captureScreenshot", { format: "png", clip: { x: t.x + 2, y: t.y + 2, width: t.w - 4, height: t.h - 4, scale: 1 } });
    inks.push({ name: t.name, ink: Number(inked(decodePng(Buffer.from(shotOf.data, "base64"))).toFixed(3)) });
  }
  // A toolbar button is a small glass disc on its tile, so the least ink is little; a blank tile has none.
  row("the iPhone kit's tiles are drawn, each with its component on it", inks.length === 6 && inks.every((t) => t.ink > 0.0005) && inks.some((t) => t.ink > 0.05), inks);
  await clickAt(middle(await rect(`[data-card="f10001"] .board-face`)));
  await sleep(300);
  await clickAt(await tileAt("Realm iPhone", "Button"));
  const kitIn = await until(async () => (read(inbox) !== inboxAsWritten ? read(inbox) : null), 10_000, "the kit press written").catch(() => read(inbox));
  await pagesUp(ids);
  const kitDrawn = await until(async () => {
    const r = await inCard((await frameOf("f10001")).src, `(() => { const b = document.querySelector('[data-rc="iphone/Button"]');
      return b && b.getBoundingClientRect().height > 20 ? { h: Math.round(b.getBoundingClientRect().height), missing: document.querySelectorAll('[data-rc-missing]').length } : null; })()`);
    return r && typeof r === "object" ? r : null;
  }, 10_000, "the kit's button drawn").catch(() => null);
  row("a press on an iPhone kit tile puts its component in the screen, drawn with no Missing box",
    kitIn === `${inboxAsWritten}<div data-rc="iphone/Button"></div>\n` && kitDrawn?.missing === 0, { tail: kitIn.slice(-60), kitDrawn });
  await undo();
  row("one ⌘Z takes it out again", await until(async () => read(inbox) === inboxAsWritten || null, 10_000, "the undo").catch(() => false), {});

  /* pictures: kit.board in One light and Atomize */
  at("pictures");
  await openBoard("kit", "kit.board");
  if (!(await ev(`!!document.querySelector('.board-library')`))) await press("Library", ".board-bar");
  await until(async () => ev(`document.querySelectorAll('.board-library-tile [data-drawn]').length >= 8`), 30_000, "the kit's tiles").catch(() => {});
  await fit();
  // A screen this tall is under the zoom where screens run by themselves; chosen, it runs.
  await clickAt(middle(await rect(`[data-card="a20001"] .board-face`)));
  await pagesUp(["a20001"]);
  const both = async (name) => { await shot(`${name}-one-light`); await look("dark"); await shot(`${name}-atomize`); await look("light"); };
  await both("k2b-rest");
  await search("list");
  await both("k2b-search");
  await search("");
  const kf = await frameOf("a20001"), ks = kf.w / 390;
  const into = { x: kf.x + 195 * ks, y: kf.y + 300 * ks };
  // A theme changed under a held drag ends it, so each theme has a drag of its own.
  for (const [mode, name] of [["light", "k2b-drag-one-light"], ["dark", "k2b-drag-atomize"]]) {
    await look(mode);
    await carry(await tileAt("Realm iPhone", "Button"), into);
    for (let i = 0; i < 4; i++) { await mouse("mouseMoved", { x: into.x + (i % 2 ? 3 : -3), y: into.y }); await sleep(120); }
    await until(() => rect(".board-drop-line"), 5000, "the drop line").catch(() => {});
    await frameShot(name);
    await key("Escape", "Escape", 27);
    await drop(into);
  }
  await look("light");
  const kitFile = path.join(boards, "kit.board", "cards/today.html");
  row("Escape mid-drag puts nothing in", read(kitFile) === HABITS, {});
  // The segmented control, chosen: double-click in, then a click on it.
  const segAt = await inCard(kf.src, `(() => { const r = document.querySelector('#range').getBoundingClientRect(); return { x: r.x + 12, y: r.y + r.height / 2 }; })()`);
  const seg = { x: kf.x + segAt.x * ks, y: kf.y + segAt.y * ks };
  await hover(seg);
  await mouse("mousePressed", seg); await mouse("mouseReleased", seg);
  await mouse("mousePressed", seg, { clickCount: 2 }); await mouse("mouseReleased", seg, { clickCount: 2 });
  await sleep(600);
  let n = 0;
  await until(async () => { await hover({ x: seg.x + (n++ % 2 ? 3 : -3), y: seg.y }); return ev(`!!document.querySelector('.board-el')`); }, 5000, "the page's hover").catch(() => {});
  await clickAt(seg);
  const segShown = await until(async () => fields(), 5000, "the segmented control chosen").catch(() => null);
  row("the kit's Segmented, chosen, shows its axis and the words the screen gives it, one field for each of its three", segShown?.name === "Segmented" && segShown.axis === "Segments" &&
    js(segShown.texts) === js([["First", "Today"], ["Second", "Week"], ["Third", "Month"]]), segShown);
  await both("k2b-instance");

  const errs = errors.filter((e) => !e.includes("Autofill"));
  row("no renderer errors", errs.length === 0, errs.slice(0, 6));
} catch (err) {
  row("the check ran to the end", false, `${step}: ${String(err?.stack ?? err)}`);
} finally {
  api?.close();
  await app?.stop().catch(() => {});
  write();
  process.exit(process.exitCode ?? 0);
}
