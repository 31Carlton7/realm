/**
 * How smooth a big board is on this Mac (Boards slice C9). Not a live check: GitHub's Macs have no
 * graphics chip, so their frame times say nothing about a real one, and this script is not in the
 * live-check list. Run it after `pnpm build`:
 *
 *   node apps/desktop/scripts/canvas-perf.mjs [--open] [--pan] [--memory] [--pictures] [--after]
 *
 * With no flag every part runs, in that order. Each part boots the BUILT app quietly on a scratch
 * home of its own (`launchLiveApp`), walks setup on its defaults, and writes a board into the space's
 * folder: 200 cards, 120 notes (text, lists, tables, charts and diagrams), 60 screens (20 made from
 * Realm's iPhone kit, three of them with a glass tab bar) and 20 pictures this script draws. Nothing
 * is downloaded and no agent runs. Every part repeats its measure PERF_RUNS times (5) and prints the
 * middle and the worst.
 *
 *   open      a click on the board's row to the board's first frame, and to every card in view
 *             drawn: cold (a board no picture has been made for) and warm (opened again)
 *   pan       real wheel and pinch input at 100%, 60%, 40% and 20%; then with the three glass
 *             screens awake in view; then dragging twelve chosen screens. Frame times (middle, 95th,
 *             worst, share of frames that missed the display's next one) and long animation frames.
 *             Two controls first: an empty board must hold the display's rate, and the same board
 *             with 25 ms of work put in every frame must read slow
 *   memory    the app's processes by kind, as footprint (`footprint`, shared pages counted once),
 *             with 0, 1, 6, 11 and 16 screens live
 *   pictures  how long the 60 screens take to get their pictures on a cold open, and the frames of
 *             a pan while they are being made, beside the same pan once they are all made
 *   after     the board opened and closed twenty times, and screens swapped in and out of the live
 *             set twenty times: the window's heap, nodes and listeners, the processes' footprint, and
 *             the glass filters each glass screen holds, before and after
 *
 * PERF_RUNS (5), PERF_OUT (a folder for results.json and the log; default under the OS temp dir).
 * Only what this script started is stopped; the scratch home goes with it.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { crc32, deflateSync } from "node:zlib";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const PARTS = ["open", "pan", "memory", "pictures", "after"];
const asked = process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => a.slice(2));
for (const a of asked) if (!PARTS.includes(a)) { console.error(`unknown part --${a}; the parts are ${PARTS.map((p) => `--${p}`).join(" ")}`); process.exit(2); }
const parts = asked.length ? PARTS.filter((p) => asked.includes(p)) : PARTS;
const RUNS = Number(process.env.PERF_RUNS ?? 5);
const OUT = path.resolve(process.env.PERF_OUT ?? path.join(os.tmpdir(), "realm-canvas-perf"));
fs.mkdirSync(OUT, { recursive: true });
const js = JSON.stringify;
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
/** A window behind others is not slowed down by Chromium, so its frame clock is the display's. */
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
// The opening never plays here: a scratch home and quiet mode keep it off, and nothing turns it on.
delete process.env.REALM_OPENING;

/* ── The board ─────────────────────────────────────────────────────────────────────────────────── */

/** A PNG of `w` × `h`, each pixel from `at(x, y)` as [r, g, b]. */
function png(w, h, at) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    for (let x = 0; x < w; x++) { const [r, g, b] = at(x, y); raw[row + 1 + x * 3] = r; raw[row + 2 + x * 3] = g; raw[row + 3 + x * 3] = b; }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}

/** A photo-like picture: a two-colour sweep, soft discs and a little grain, so it weighs what a screenshot weighs. */
function picture(i) {
  const w = 1200, h = 800, hue = (i * 47) % 360;
  const c = (deg, l) => { const a = (deg * Math.PI) / 180; return [l + 70 * Math.cos(a), l + 70 * Math.cos(a - 2.1), l + 70 * Math.cos(a + 2.1)]; };
  const from = c(hue, 150), to = c(hue + 140, 90);
  const discs = Array.from({ length: 6 }, (_, k) => ({ x: ((k * 211 + i * 97) % w), y: ((k * 137 + i * 61) % h), r: 80 + ((k * 53 + i * 31) % 140) }));
  let seed = i + 1;
  const grain = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed % 13) - 6; };
  return png(w, h, (x, y) => {
    const t = (x / w + y / h) / 2;
    let p = from.map((v, k) => v + (to[k] - v) * t);
    for (const d of discs) if ((x - d.x) ** 2 + (y - d.y) ** 2 < d.r * d.r) p = p.map((v) => v * 0.7 + 255 * 0.3);
    const g = grain();
    return p.map((v) => Math.max(0, Math.min(255, Math.round(v + g))));
  });
}

const NOTE_TEXT = (i) => {
  const k = i % 12;
  if (k === 3 || k === 9) return `| Task | Owner | Due | State |\n| --- | --- | --- | --- |\n${Array.from({ length: 5 }, (_, r) => `| Step ${i}.${r + 1} | ${["Maya", "Jon", "Agent"][r % 3]} | ${r + 20} Oct | ${["Done", "In progress", "Needs review", "Drafted", "Not started"][r]} |`).join("\n")}\n`;
  if (k === 6) return "```realm-chart\n" + js({ kind: "columns", title: `Sign-ups ${i}`, x: ["W1", "W2", "W3", "W4", "W5", "W6"],
    series: [{ label: "Site", values: [32, 41, 58, 64, 88, 120].map((v) => v + i) }, { label: "Referrals", values: [0, 0, 9, 21, 34, 40] }] }) + "\n```\n";
  if (k === 11 && i % 24 === 11) return "```mermaid\nflowchart LR\n  A[Beta closes] --> B[Waitlist email]\n  B --> C[Launch post]\n  B -- if short --> D[Second email]\n  D --> C\n```\n";
  if (k % 2 === 0) return `#### Note ${i}\n\nWhat the screen next to this one has to say, and what it can leave out. Offline notes sync when the signal comes back.\n\n- First point for card ${i}\n- Second point, a little longer than the first\n- Third point\n`;
  return `#### Question ${i}\n\nDo we show the streak on the home screen, or only in the detail? The test said people looked for it first.\n`;
};

const rc = (ref, variant = "", inner = "", attrs = "") => `<div data-rc="iphone/${ref}"${variant ? ` data-variant="${variant}"` : ""}${attrs ? ` ${attrs}` : ""}>${inner}</div>`;
const KIT_BODY = `<style>html, body { margin: 0; } body { width: 390px; }</style>`;
const row = (title, accessory) => rc("ListRow", `Leading=None,Accessory=${accessory}`, `<span slot="title">${title}</span>`);
/** A screen from the kit. Only `glass` ones take the navigation bar and the tab bar, the kit's parts drawn as glass;
 *  the rest carry their title as plain text, so three screens on the board are glass and no more. */
const kitScreen = (i, glass) => KIT_BODY + rc("Screen", `Background=Grouped,Mode=${i % 2 ? "Dark" : "Light"}`,
  (glass ? rc("NavigationBar", "Style=Large title", `<span slot="title">Today ${i}</span>`)
    : `<div style="padding: 8px 16px 12px; font: 700 34px/41px system-ui; color: var(--color-label)">${["Settings", "Habits", "Inbox"][i % 3]} ${i}</div>`) +
  `<div style="margin: 4px 0 16px">${rc("SearchField", "Place=Content")}</div>` +
  `<div style="margin: 0 0 16px">${rc("Segmented", "Segments=3", `<span slot="first">Day</span><span slot="second">Week</span><span slot="third">Month</span>`)}</div>` +
  rc("List", "Style=Inset grouped", ["Reminders", "Week starts on", "iCloud sync", "Export"].map((t, k) => row(t, ["Switch", "Chevron", "Switch", "Chevron"][k])).join("")) +
  rc("Card", "Style=Filled", `<div style="font-weight: 600">Streak</div><div>${i + 3} days in a row</div>`, `style="margin: 0 16px 12px"`) +
  rc("List", "Style=Inset grouped", ["Rate the app", "About"].map((t) => row(t, "Chevron")).join("")) +
  (glass ? rc("TabBar", "Items=4,Search=No", "", `slot="bottom"`) : ""));
const TINTS = ["#0a84ff", "#30d158", "#ff9f0a", "#bf5af2", "#ff375f"];
const plainScreen = (i) => `<style>body { margin: 0; font: 15px system-ui, sans-serif; color: #1d1d1f; background: #fff; }
header { padding: 54px 16px 8px; font-size: 28px; font-weight: 700; } .row { margin: 8px 16px; padding: 14px; border-radius: 12px; background: #f2f2f7; }
.hero { margin: 12px 16px; height: 180px; border-radius: 16px; background: linear-gradient(135deg, ${TINTS[i % 5]}, #1d1d1f); }
button { position: absolute; left: 16px; right: 16px; bottom: 40px; height: 52px; border: 0; border-radius: 14px; background: ${TINTS[i % 5]}; color: #fff; font: 600 17px system-ui; }</style>
<header>Screen ${i}</header><div class="hero"></div>${Array.from({ length: 6 }, (_, k) => `<div class="row">Row ${k + 1} of screen ${i}</div>`).join("")}<button>Continue</button>`;

/** Where each card goes, in board units: the screens in a block of ten a row, the notes to their right, the pictures under both. */
const SCREEN_W = 390, SCREEN_H = 844, SCREEN_GAP = 60;
const GLASS = [0, 1, 2];
function layout() {
  const cards = [];
  const id = (n) => n.toString(16).padStart(6, "0");
  let n = 0x100000;
  for (let i = 0; i < 60; i++) {
    const kit = i < 20;
    cards.push({ id: id(n++), kind: "screen", file: `cards/screen-${i}.html`, title: kit ? `Kit ${i}` : `Screen ${i}`,
      x: (i % 10) * (SCREEN_W + SCREEN_GAP), y: Math.floor(i / 10) * (SCREEN_H + SCREEN_GAP + 40), w: SCREEN_W, h: SCREEN_H,
      body: (salt) => `<!-- ${salt} -->` + (kit ? kitScreen(i, GLASS.includes(i)) : plainScreen(i)) });
  }
  const notesX = 10 * (SCREEN_W + SCREEN_GAP) + 200;
  for (let i = 0; i < 120; i++) {
    cards.push({ id: id(n++), kind: "note", file: `cards/note-${i}.md`, title: `Note ${i}`,
      x: notesX + (i % 10) * 360, y: Math.floor(i / 10) * 300, w: 320, h: 240, body: () => NOTE_TEXT(i) });
  }
  const picturesY = 6 * (SCREEN_H + SCREEN_GAP + 40) + 200;
  for (let i = 0; i < 20; i++) {
    cards.push({ id: id(n++), kind: "image", file: `assets/picture-${i}.png`, title: `Picture ${i}`,
      x: (i % 10) * 640, y: picturesY + Math.floor(i / 10) * 460, w: 600, h: 400 });
  }
  return cards;
}
const CARDS = layout();
const SCREENS = CARDS.filter((c) => c.kind === "screen");
let PICTURES = null;

/** Writes a board folder. `salt` goes into every screen, so a board written with a new one has no picture yet anywhere. */
function writeBoard(dir, title, cards, salt) {
  fs.mkdirSync(path.join(dir, "cards"), { recursive: true });
  fs.mkdirSync(path.join(dir, "assets"), { recursive: true });
  for (const c of cards) {
    if (c.kind === "image") {
      PICTURES ??= Array.from({ length: 20 }, (_, i) => picture(i));
      fs.writeFileSync(path.join(dir, c.file), PICTURES[Number(c.file.match(/(\d+)\.png$/)[1])]);
    } else fs.writeFileSync(path.join(dir, c.file), c.body(salt));
  }
  fs.writeFileSync(path.join(dir, "board.json"), js({ format: "realm-board/1", title, cards: cards.map(({ body, ...c }) => c) }, null, 2) + "\n");
}

/* ── The app ───────────────────────────────────────────────────────────────────────────────────── */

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

let app = null, api = null, space = null, root = null, display = null;
const ev = (expr) => app.page.eval(expr);
const input = (method, params) => app.page.send(method, params);

/** Setup's import scan reads every past Claude and Codex session on the Mac, with the server's thread
 *  held for as long as that takes (20 s here). The app is pointed at empty folders instead, so a run
 *  measures the board and never reads the person's own sessions. */
let noSessions = null;
async function boot(name) {
  noSessions = fs.mkdtempSync(path.join(os.tmpdir(), "canvas-perf-no-sessions-"));
  app = await launchLiveApp({ name: `canvas-perf-${name}`, inspect: true, args: UNTHROTTLED, timeoutMs: 60_000,
    env: { CLAUDE_CONFIG_DIR: path.join(noSessions, "claude"), CODEX_HOME: path.join(noSessions, "codex") } });
  // The window opens behind whoever is at the Mac: it claims focus, or Realm goes quiet and draws less.
  await input("Emulation.setFocusEmulationEnabled", { enabled: true });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute('data-window-inactive');
    new MutationObserver(() => r.removeAttribute('data-window-inactive')).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);
  await sleep(1500);
  if (await ev(`!!document.querySelector('.opening-sheet')`)) throw new Error("the opening would play on this Mac: stopping before it does");
  await setupLiveSpace(app.page, "Perf");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [first] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "the first session");
  space = first.spaceId;
  root = (await api.call("documents.spaceRoot", { spaceId: space })).root;
  // The window as big as the display's room, so the ground is what a person on this Mac would see.
  display = await app.main.eval(`(() => { const { screen, BrowserWindow } = require("electron");
    const d = screen.getPrimaryDisplay(), w = BrowserWindow.getAllWindows().filter((x) => !x.isDestroyed() && x.isVisible()).sort((a, b) => b.getBounds().width - a.getBounds().width)[0];
    w?.setBounds(d.workArea);
    return { hz: d.displayFrequency, scale: d.scaleFactor, size: d.size, work: d.workArea, internal: d.internal }; })()`);
  await sleep(800);
  fs.writeFileSync(path.join(root, "perf.md"), "# Perf\n");
  await api.call("documents.openPath", { spaceId: space, path: path.join(root, "perf.md") });
  await until(() => ev(`!!document.querySelector('.documents-pane')`), 20_000, "the documents pane");
  await ev(`(() => { document.querySelector('[aria-label="Side panel width"]')?.focus(); return true; })()`);
  await input("Input.dispatchKeyEvent", { type: "keyDown", key: "Home", code: "Home", windowsVirtualKeyCode: 36 });
  await input("Input.dispatchKeyEvent", { type: "keyUp", key: "Home", code: "Home", windowsVirtualKeyCode: 36 });
  await sleep(500);
  // The cards' places, for the page's own count of what is in view.
  await ev(`window.__perfCards = ${js(CARDS.map(({ id, kind, x, y, w, h }) => ({ id, kind, x, y, w, h })))}; true`);
}

async function stop() {
  try { api?.close(); } catch { /* gone */ }
  await app?.stop();
  if (noSessions) fs.rmSync(noSessions, { recursive: true, force: true });
  app = null; api = null; noSessions = null;
}

/** The Documents home, then the boards folder on it. */
async function boardsFolder() {
  await ev(`(() => { document.querySelector('.documents-home-tab button')?.click(); return true; })()`);
  await until(() => ev(`!document.querySelector('.board-ground') && !!document.querySelector('.documents-pane section[aria-label="Folders"]')`), 15_000, "the home");
  await clickRow("boards", false);
}
/** A row on the home by its name, once it is listed: `real` presses it with the mouse, as a person does. */
async function clickRow(name, real = true) {
  const find = `[...document.querySelectorAll('.documents-pane [role=listitem] button')].find((x) => (x.getAttribute('aria-label') ?? '') === ${js(name)} || x.textContent.includes(${js(name)}))`;
  const at = await until(() => ev(`(() => { const b = ${find}; if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`), 15_000, name)
    .catch(async () => { throw new Error(`no row ${name} on the home; it lists ${await ev(`JSON.stringify([...document.querySelectorAll('.documents-pane [role=listitem]')].map((x) => x.textContent.trim().slice(0, 40)))`)}`); });
  if (!real) return ev(`(() => { ${find}.click(); return true; })()`);
  await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await input("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", buttons: 1, clickCount: 1 });
  await input("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", buttons: 0, clickCount: 1 });
  return true;
}
async function closeBoard() {
  await ev(`(() => { document.querySelector('.documents-home-tab button')?.click(); return true; })()`);
  await until(() => ev(`!document.querySelector('.board-ground')`), 10_000, "the board closed");
}

/** In the page: the view, the ground, and whether every card in view is drawn. */
const VIEW = `(() => {
  const layer = document.querySelector('.board-layer'), ground = document.querySelector('.board-ground');
  if (!layer || !ground) return null;
  const m = layer.style.transform.match(/translate\\((-?[\\d.e-]+)px, (-?[\\d.e-]+)px\\) scale\\(([\\d.e-]+)\\)/);
  const g = ground.getBoundingClientRect();
  const view = m ? { left: +m[1], top: +m[2], scale: +m[3] } : null;
  const inView = view ? window.__perfCards.filter((c) => { const x = c.x * view.scale + view.left, y = c.y * view.scale + view.top;
    return x < g.width && x + c.w * view.scale > 0 && y < g.height && y + c.h * view.scale > 0; }) : [];
  const drawn = (c) => { const el = document.querySelector('.board-card[data-card="' + c.id + '"]'); if (!el) return false;
    if (c.kind === 'note') { const md = el.querySelector('.md'); if (!md) return false;
      if (el.querySelector('.ui-diagram') && !el.querySelector('.ui-diagram svg')) return false; return true; }
    if (c.kind === 'image') { const i = el.querySelector('img'); return !!i && i.complete && i.naturalWidth > 0; }
    const f = el.querySelector('.board-screen'); if (!f) return false;
    if (el.querySelector('iframe') && !f.hasAttribute('data-waking')) return true;
    const p = el.querySelector('.board-screen-picture'); return !!p && p.complete && p.naturalWidth > 0; };
  const missing = inView.filter((c) => !drawn(c));
  return { view, ground: { x: g.left, y: g.top, w: g.width, h: g.height }, mounted: +layer.dataset.mounted, inView: inView.length,
    missing: missing.length, missingKinds: [...new Set(missing.map((c) => c.kind))], live: layer.querySelectorAll('iframe').length };
})()`;
const look = () => ev(VIEW);

/* ── Measuring frames ──────────────────────────────────────────────────────────────────────────── */

const period = () => 1000 / (display?.hz || 60);
async function record() {
  await ev(`(() => { const r = window.__rec = { frames: [], loaf: [], on: true };
    let last = performance.now(), was = '';
    r.moved = 0;
    const tick = (t) => { r.frames.push(t - last); last = t;
      const now = document.querySelector('.board-layer')?.style.transform + '|' + [...document.querySelectorAll('.board-card[data-selected]')].map((c) => c.style.left + c.style.top).join();
      if (now !== was) { r.moved++; was = now; }
      if (r.on) requestAnimationFrame(tick); };
    requestAnimationFrame((t) => { last = t; requestAnimationFrame(tick); });
    r.po = new PerformanceObserver((l) => { for (const e of l.getEntries()) r.loaf.push(e.duration); });
    r.po.observe({ type: 'long-animation-frame' });
    return true; })()`);
}
async function stopRecord() {
  const r = await ev(`(() => { const r = window.__rec; r.on = false; r.po.disconnect(); return { frames: r.frames, loaf: r.loaf, moved: r.moved }; })()`);
  return { ...frameStats(r.frames, r.loaf), moved: r.moved };
}
const pct = (s, p) => (s.length ? +s[Math.min(s.length - 1, Math.floor(s.length * p))].toFixed(1) : null);
function frameStats(frames, loaf) {
  const s = [...frames].sort((a, b) => a - b);
  return { frames: s.length, p50: pct(s, 0.5), p95: pct(s, 0.95), worst: s.length ? +s.at(-1).toFixed(1) : null,
    missed: s.length ? +(s.filter((d) => d > period() * 1.5).length / s.length).toFixed(3) : null,
    loafs: loaf.length, loafMs: Math.round(loaf.reduce((a, d) => a + d, 0)) };
}
/** The middle and the worst of each number over the runs. */
function summary(runs) {
  const out = {};
  for (const k of Object.keys(runs[0] ?? {})) {
    const v = runs.map((r) => r[k]).filter((x) => typeof x === "number").sort((a, b) => a - b);
    if (v.length) out[k] = { middle: v[Math.floor((v.length - 1) / 2)], worst: k === "frames" ? v[0] : v.at(-1) };
  }
  return out;
}

const middleOf = async () => { const v = await look(); return { x: v.ground.x + v.ground.w / 2, y: v.ground.y + v.ground.h / 2 }; };
/** A pinch, as a trackpad gives it to Chromium: wheel events with Control, one a frame. */
async function pinch(factor, at) {
  let left = -Math.log(factor) / 0.01;
  while (Math.abs(left) > 0.01) {
    const d = Math.max(-12, Math.min(12, left));
    await input("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: 0, deltaY: d, modifiers: 2 });
    left -= d;
    await sleep(period());
  }
}
/** Two fingers moving the board, as one gesture at the display's cadence. */
const swipe = (at, dx, dy, speed = 1600) => input("Input.synthesizeScrollGesture", { x: Math.round(at.x), y: Math.round(at.y), xDistance: dx, yDistance: dy, speed, gestureSourceType: "mouse", preventFling: true });

/** Puts the board point `p` at the ground's middle at `scale`. */
async function goTo(scale, p) {
  for (let i = 0; i < 6; i++) {
    const v = await look(), at = { x: v.ground.x + v.ground.w / 2, y: v.ground.y + v.ground.h / 2 };
    if (Math.abs(v.view.scale - scale) > 0.004) { await pinch(scale / v.view.scale, at); await sleep(300); continue; }
    const dx = v.ground.w / 2 - (p.x * v.view.scale + v.view.left), dy = v.ground.h / 2 - (p.y * v.view.scale + v.view.top);
    if (Math.abs(dx) < 2 && Math.abs(dy) < 2) return v;
    await input("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: -dx, deltaY: -dy, modifiers: 0 });
    await sleep(300);
  }
  return look();
}

/** One measured pass: a swipe each way on both axes, then a pinch in and out. */
async function gesturePass(span) {
  const at = await middleOf();
  await record();
  await swipe(at, -span, 0); await swipe(at, span, 0);
  await swipe(at, 0, -span * 0.6); await swipe(at, 0, span * 0.6);
  await pinch(1.15, at); await pinch(1 / 1.15, at);
  return stopRecord();
}

async function waitDrawn(ms = 60_000) {
  return until(async () => { const v = await look(); return v && v.inView > 0 && v.missing === 0 ? v : null; }, ms, "every card in view drawn");
}
/** The screens whose whole card is on the ground, clear of the tools at its foot, in the board's order. */
const screensInView = () => ev(`(() => { const g = document.querySelector('.board-ground').getBoundingClientRect();
  return [...document.querySelectorAll('.board-card[data-kind="screen"]')].filter((c) => { const r = c.getBoundingClientRect();
    return r.left >= g.left && r.right <= g.right && r.top >= g.top + 30 && r.bottom <= g.bottom - 80; }).map((c) => c.dataset.card); })()`);
/** A click on a card's face; `shift` adds it to the chosen. */
async function clickCard(id, shift = false) {
  const at = await ev(`(() => { const r = document.querySelector('.board-card[data-card="${id}"] :is(.board-face, .board-picture)').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 20) }; })()`);
  const modifiers = shift ? 8 : 0;
  await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y, modifiers });
  await input("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", buttons: 1, clickCount: 1, modifiers });
  await input("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", buttons: 0, clickCount: 1, modifiers });
}
/** Nothing chosen, and the pointer off the board, so no screen is awake because it is hovered. */
async function clearChoice() {
  await ev(`(() => { document.querySelector('.board-ground')?.focus(); return true; })()`);
  await input("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await input("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
  await sleep(300);
}

/** Opens a board from the home with a real click and times it: the click to the frame the board is in, and to every card in view drawn. */
async function timedOpen(name, ms = 120_000) {
  await boardsFolder();
  await ev(`(() => { const o = window.__open = { t0: null, first: null };
    addEventListener('pointerdown', (e) => { o.t0 = performance.now(); }, { capture: true, once: true });
    const tick = () => { if (o.t0 !== null && document.querySelector('.board-layer .board-card')) { requestAnimationFrame((t) => { o.first = t; }); return; } requestAnimationFrame(tick); };
    requestAnimationFrame(tick); return true; })()`);
  await clickRow(name);
  const first = await until(() => ev(`window.__open.first !== null && window.__open.first - window.__open.t0`), 30_000, `${name} first frame`);
  let all = null;
  try { await waitDrawn(ms); all = await ev(`performance.now() - window.__open.t0`); } catch { /* left as null: not every card drew in time */ }
  const v = await look();
  return { firstPaintMs: Math.round(first), allDrawnMs: all === null ? null : Math.round(all), inView: v.inView, missing: v.missing, scale: +v.view.scale.toFixed(3) };
}

/* ── Processes ─────────────────────────────────────────────────────────────────────────────────── */

/** Every process the app runs, by kind, with footprint from `footprint` (shared pages once in the total). */
async function processes() {
  const ps = execFileSync("ps", ["-A", "-o", "pid=,ppid=,command="], { encoding: "utf8" }).trim().split("\n")
    .map((l) => { const m = l.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/); return { pid: +m[1], ppid: +m[2], cmd: m[3] }; });
  const tree = new Set([app.electron.pid]);
  for (let grew = true; grew;) { grew = false; for (const p of ps) if (tree.has(p.ppid) && !tree.has(p.pid)) { tree.add(p.pid); grew = true; } }
  const kinds = await app.main.eval(`(() => { const { app, webContents } = require("electron");
    const out = {};
    for (const m of app.getAppMetrics()) out[m.pid] = m.type === "Tab" ? "renderer" : m.type === "Browser" ? "main" : m.type === "GPU" ? "gpu" : (m.serviceName || m.type).toLowerCase();
    for (const wc of webContents.getAllWebContents()) {
      let frames = []; try { frames = wc.mainFrame.framesInSubtree; } catch {}
      for (const f of frames) { let url = ""; try { url = f.url; } catch { continue; }
        const pid = f.osProcessId;
        if (f === wc.mainFrame) out[pid] = /agent-view\\.localhost/.test(url) ? "picture window" : out[pid] === "screen" ? "screen" : (wc.getType() === "window" ? "window" : wc.getType());
        else if (/agent-view\\.localhost/.test(url) && out[pid] !== "window") out[pid] = "screen";
      }
    }
    return out; })()`);
  const pids = [...tree];
  const kindOf = (pid) => kinds[pid] ?? (ps.find((p) => p.pid === pid)?.cmd.includes("server/dist/main.js") ? "server" : "other");
  const file = path.join(os.tmpdir(), `canvas-perf-fp-${process.pid}.json`);
  execFileSync("footprint", ["-f", "bytes", "--noCategories", "-j", file, ...pids.map(String)], { stdio: "ignore" });
  const fp = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.rmSync(file, { force: true });
  const byKind = {};
  for (const p of fp.processes) {
    const k = kindOf(p.pid);
    byKind[k] ??= { count: 0, mb: 0 };
    byKind[k].count++;
    byKind[k].mb += p.footprint / 1048576;
  }
  for (const k of Object.keys(byKind)) byKind[k].mb = Math.round(byKind[k].mb);
  return { processes: fp.processes.length, totalMb: Math.round(fp["total footprint"] / 1048576), byKind };
}

/** The window's own page: JS heap after a collection, documents, nodes and listeners. */
async function pageCounts() {
  await input("HeapProfiler.collectGarbage");
  const heap = await input("Runtime.getHeapUsage");
  const dom = await input("Memory.getDOMCounters");
  return { heapMb: +(heap.usedSize / 1048576).toFixed(1), documents: dom.documents, nodes: dom.nodes, listeners: dom.jsEventListeners };
}

/** The glass filters each live glass screen's page holds (`glass.ts` keeps every one it made). */
const glassFilters = () => app.main.eval(`(async () => { const { webContents } = require("electron");
  const out = [], seen = new Set();
  for (const wc of webContents.getAllWebContents()) { let frames = []; try { frames = wc.mainFrame.framesInSubtree; } catch {}
    for (const f of frames) { let url = ""; try { url = f.url; } catch { continue; } if (!/agent-view\\.localhost/.test(url) || f === wc.mainFrame || seen.has(url)) continue;
      seen.add(url);
      const n = await Promise.race([f.executeJavaScript('document.documentElement.hasAttribute("data-glass-on") ? document.querySelectorAll("filter[id^=realm-glass-]").length : -1'), new Promise((r) => setTimeout(() => r(-2), 3000))]).catch(() => -2);
      if (n >= 0) out.push(n); } }
  return out; })()`);

/* ── The parts ─────────────────────────────────────────────────────────────────────────────────── */

const results = { machine: null, display: null, date: new Date().toISOString(), runs: RUNS, parts: {} };
const save = () => fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
const boardsDir = () => path.join(root, "boards");

async function partOpen() {
  const cold = [], warm = [];
  for (let i = 0; i < RUNS; i++) writeBoard(path.join(boardsDir(), `cold-${i}.board`), `cold ${i}`, CARDS, `cold ${i} ${Date.now()}`);
  writeBoard(path.join(boardsDir(), "perf.board"), "perf", CARDS, `warm ${Date.now()}`);
  // The server's own read of a board it has not opened, apart from the window: the board, its cards' files watched.
  writeBoard(path.join(boardsDir(), "read.board"), "read", CARDS, `read ${Date.now()}`);
  const reads = [];
  const timed = async (fn) => { const t = Date.now(); await fn(); return Date.now() - t; };
  const ping = await timed(() => api.call("spaces.list", {}));
  for (let i = 0; i < 2; i++) reads.push(await timed(() => api.call("canvas.read", { spaceId: space, board: "boards/read.board", bodies: [] })));
  writeBoard(path.join(boardsDir(), "read-later.board"), "read later", CARDS, `read later ${Date.now()}`);
  await sleep(20_000);
  const later = await timed(() => api.call("canvas.read", { spaceId: space, board: "boards/read-later.board", bodies: [] }));
  log("server: ping, read first and second, a fresh board 20 s later", js({ ping, reads, later }));
  for (let i = 0; i < RUNS; i++) {
    const r = await timedOpen(`cold-${i}.board`);
    log("open cold", js(r));
    cold.push(r);
    await closeBoard();
  }
  // Warm: the board opened once and every picture made, then opened again.
  await timedOpen("perf.board");
  await closeBoard();
  for (let i = 0; i < RUNS; i++) {
    const r = await timedOpen("perf.board");
    log("open warm", js(r));
    warm.push(r);
    await closeBoard();
  }
  return { serverReadMs: { first: reads[0], again: reads[1] }, cold: { runs: cold, ...summary(cold) }, warm: { runs: warm, ...summary(warm) } };
}

/** The controls: an empty board panned must hold the display's rate, and must read slow with 25 ms of work in each frame. */
async function controls() {
  writeBoard(path.join(boardsDir(), "empty.board"), "empty", [], "");
  await boardsFolder();
  await clickRow("empty.board");
  await until(() => ev(`!!document.querySelector('.board-ground')`), 15_000, "the empty board");
  await sleep(800);
  const at = await middleOf();
  const pass = async () => { await record(); await swipe(at, -600, 0); await swipe(at, 600, 0); await swipe(at, 0, -400); await swipe(at, 0, 400); return stopRecord(); };
  const empty = await pass();
  await ev(`(() => { window.__burn = true; const b = () => { if (!window.__burn) return; const t = performance.now(); while (performance.now() - t < 25); requestAnimationFrame(b); }; requestAnimationFrame(b); return true; })()`);
  const slowed = await pass();
  await ev(`window.__burn = false; true`);
  await closeBoard();
  const honest = empty.p50 !== null && empty.p50 < period() * 1.25 && slowed.p50 >= 25;
  log("control empty", js(empty));
  log("control slowed", js(slowed));
  return { displayHz: display.hz, periodMs: +period().toFixed(2), empty, slowed, honest };
}

async function openMain() {
  await boardsFolder();
  await clickRow("perf.board");
  await until(() => ev(`!!document.querySelector('.board-layer .board-card')`), 30_000, "perf.board");
  await waitDrawn(180_000);
}

async function partPan() {
  writeBoard(path.join(boardsDir(), "perf.board"), "perf", CARDS, `pan ${Date.now()}`);
  const control = await controls();
  await openMain();
  await clearChoice();
  // The middle of the plain screens, rows two to four, so every zoom has screens all round.
  const centre = { x: 5 * (SCREEN_W + SCREEN_GAP), y: 3 * (SCREEN_H + SCREEN_GAP + 40) };
  const zooms = {};
  for (const scale of [1, 0.6, 0.4, 0.2]) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      await goTo(scale, centre);
      await sleep(2500);
      const before = await look();
      const r = await gesturePass(500);
      runs.push({ ...r, live: before.live, mounted: before.mounted });
      log(`pan ${scale * 100}%`, js(runs.at(-1)));
    }
    zooms[`${Math.round(scale * 100)}%`] = { runs, ...summary(runs) };
  }
  // The three glass screens awake: 60%, the first row's left end in the middle.
  const glass = [];
  for (let i = 0; i < RUNS; i++) {
    await goTo(0.6, { x: 1.5 * (SCREEN_W + SCREEN_GAP), y: SCREEN_H / 2 + 200 });
    await sleep(3000);
    const awake = await ev(`${js(GLASS.map((g) => SCREENS[g].id))}.filter((id) => !!document.querySelector('.board-card[data-card="' + id + '"] iframe')).length`);
    const before = await look();
    const r = await gesturePass(160);
    glass.push({ ...r, glassAwake: awake, live: before.live });
    log("pan glass", js(glass.at(-1)));
  }
  // Twelve chosen screens, all in view, dragged across the ground and back. At 25% three rows of them fit whole.
  const drag = [];
  await goTo(0.25, { x: 5 * (SCREEN_W + SCREEN_GAP), y: 3 * (SCREEN_H + SCREEN_GAP + 40) + SCREEN_H / 2 });
  await sleep(2500);
  const chosen = (await screensInView()).slice(0, 12);
  for (let i = 0; i < RUNS; i++) {
    await clearChoice();
    for (const [k, id] of chosen.entries()) await clickCard(id, k > 0);
    await sleep(1500);
    const n = await ev(`document.querySelectorAll('.board-sel').length`);
    if (n !== 12) throw new Error(`${n} screens chosen for the drag, not twelve`);
    const from = await ev(`(() => { const r = document.querySelector('.board-card[data-card="${chosen[0]}"] .board-face').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + 40 }; })()`);
    await record();
    for (const dir of [1, -1]) {
      const start = dir === 1 ? from : { x: from.x + 240, y: from.y + 120 };
      await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: start.x, y: start.y });
      await input("Input.dispatchMouseEvent", { type: "mousePressed", x: start.x, y: start.y, button: "left", buttons: 1, clickCount: 1 });
      for (let k = 1; k <= 60; k++) {
        await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: start.x + dir * 240 * k / 60, y: start.y + dir * 120 * k / 60, button: "left", buttons: 1 });
        await sleep(period());
      }
      await input("Input.dispatchMouseEvent", { type: "mouseReleased", x: start.x + dir * 240, y: start.y + dir * 120, button: "left", buttons: 0, clickCount: 1 });
      await sleep(600);
    }
    const r = await stopRecord();
    drag.push({ ...r, chosen: n, live: (await look()).live });
    log("drag twelve", js(drag.at(-1)));
  }
  await clearChoice();
  await closeBoard();
  return { control, zooms, glass: { runs: glass, ...summary(glass) }, drag: { runs: drag, ...summary(drag) } };
}

async function partMemory() {
  writeBoard(path.join(boardsDir(), "perf.board"), "perf", CARDS, `memory ${Date.now()}`);
  await sleep(10_000);
  const idle = await processes();
  log("memory board closed", js(idle));
  await openMain();
  // Fitted, the screens are under 40%, so only the chosen ones run their page.
  const out = { boardClosed: idle, live: {} };
  const extra = [];
  for (const n of [0, 1, 6, 11, 16]) {
    await clearChoice();
    const board = (await screensInView()).filter((id) => SCREENS.findIndex((s) => s.id === id) >= 20).slice(0, Math.min(n, 11));
    for (const [k, id] of board.entries()) await clickCard(id, k > 0);
    await input("Input.dispatchMouseEvent", { type: "mouseMoved", x: 2, y: 2 });
    // Past the budget the board runs no more, so the five over eleven are framed beside it the way the board frames a screen.
    for (let k = 0; k < n - 11; k++) {
      const s = SCREENS[40 + k];
      const { url } = await api.call("canvas.cardPage", { spaceId: space, board: "boards/perf.board", card: s.file });
      extra.push(url);
      await ev(`(() => { const model = document.querySelector('.board-screen-frame'); const f = document.createElement('iframe');
        f.className = 'perf-extra'; f.setAttribute('sandbox', model.getAttribute('sandbox')); if (model.getAttribute('allow')) f.setAttribute('allow', model.getAttribute('allow'));
        f.referrerPolicy = 'no-referrer'; f.src = ${js(url)};
        f.style.cssText = 'position: fixed; right: ${8 + k * 60}px; bottom: 8px; width: 390px; height: 844px; border: 0; transform: scale(0.12); transform-origin: 100% 100%;';
        document.body.append(f); return true; })()`);
    }
    const framed = () => ev(`({ board: document.querySelectorAll('.board-layer iframe').length, beside: document.querySelectorAll('iframe.perf-extra').length })`);
    await until(async () => { const f = await framed(); return f.board + f.beside === n ? f : null; }, 30_000, `${n} live`).catch(() => null);
    // Chromium shuts a frame's process down some seconds after the frame goes: read once the last step's have gone.
    await sleep(4000);
    const p = await until(async () => { const q = await processes(); return q.byKind.renderer ? null : q; }, 60_000, "the last step's renderers gone").catch(() => processes());
    out.live[n] = { chosen: await ev(`document.querySelectorAll('.board-sel').length`), framed: await framed(), ...p };
    log(`memory ${n} live`, js(out.live[n]));
  }
  await ev(`document.querySelectorAll('iframe.perf-extra').forEach((f) => f.remove()); true`);
  for (const url of extra) await api.call("apps.release", { url }).catch(() => {});
  await clearChoice();
  await closeBoard();
  return out;
}

async function partPictures() {
  writeBoard(path.join(boardsDir(), "pictures.board"), "pictures", CARDS, `pictures ${Date.now()}`);
  await boardsFolder();
  // Each screen's picture, timed from the click as it arrives.
  await ev(`(() => { const p = window.__pics = { t0: null, at: {} };
    addEventListener('pointerdown', () => { p.t0 = performance.now(); }, { capture: true, once: true });
    p.mo = new MutationObserver(() => { for (const img of document.querySelectorAll('.board-screen-picture')) {
      const id = img.closest('.board-card')?.dataset.card; if (!id || p.at[id] !== undefined) continue;
      const done = () => { if (p.at[id] === undefined && p.t0 !== null) p.at[id] = performance.now() - p.t0; };
      img.complete && img.naturalWidth ? done() : img.addEventListener('load', done, { once: true }); } });
    p.mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });
    return true; })()`);
  await clickRow("pictures.board");
  await until(() => ev(`!!document.querySelector('.board-layer .board-card')`), 30_000, "pictures.board");
  // Panning while they are made: one pass after another until the last picture is in.
  const during = [];
  const at = await middleOf();
  for (let i = 0; i < 80; i++) {
    const n = await ev(`Object.keys(window.__pics.at).length`);
    if (n >= 60) break;
    await record();
    await swipe(at, -300, 0); await swipe(at, 300, 0);
    during.push({ ...(await stopRecord()), picturesSoFar: n });
  }
  const times = await until(async () => { const t = await ev(`Object.values(window.__pics.at)`); return t.length >= 60 ? t : null; }, 180_000, "60 pictures").catch(() => ev(`Object.values(window.__pics.at)`));
  await ev(`window.__pics.mo.disconnect(); true`);
  const s = [...times].sort((a, b) => a - b);
  const pictures = { made: s.length, firstMs: Math.round(s[0] ?? 0), middleMs: Math.round(s[Math.floor(s.length / 2)] ?? 0), lastMs: Math.round(s.at(-1) ?? 0) };
  log("pictures", js(pictures));
  const after = [];
  for (let i = 0; i < Math.max(RUNS, 3); i++) { await record(); await swipe(at, -300, 0); await swipe(at, 300, 0); after.push(await stopRecord()); }
  await closeBoard();
  return { pictures, whileMaking: { runs: during, ...summary(during) }, allMade: { runs: after, ...summary(after) } };
}

async function partAfter() {
  writeBoard(path.join(boardsDir(), "perf.board"), "perf", CARDS, `after ${Date.now()}`);
  await openMain();
  await closeBoard();
  const glassPoint = { x: 1.5 * (SCREEN_W + SCREEN_GAP), y: SCREEN_H / 2 + 200 };
  const reading = async (tag) => {
    const r = { page: await pageCounts(), processes: await processes() };
    log(tag, js(r));
    return r;
  };
  const start = await reading("after: start, board closed");
  for (let i = 0; i < 20; i++) {
    await boardsFolder();
    await clickRow("perf.board");
    await until(() => ev(`!!document.querySelector('.board-layer .board-card')`), 30_000, "perf.board");
    await waitDrawn(60_000).catch(() => {});
    await closeBoard();
  }
  await sleep(3000);
  const opened = await reading("after: opened and closed twenty times");
  await openMain();
  await clearChoice();
  await goTo(0.6, glassPoint);
  await sleep(3000);
  const glassStart = await glassFilters();
  const liveStart = { page: await pageCounts(), processes: await processes() };
  // Swapping: the board moved off the glass row and back, so every screen there sleeps and wakes again.
  for (let i = 0; i < 20; i++) {
    await goTo(0.6, { x: glassPoint.x, y: glassPoint.y + 3 * (SCREEN_H + SCREEN_GAP + 40) });
    await sleep(1200);
    await goTo(0.6, glassPoint);
    await sleep(1200);
  }
  await sleep(3000);
  const glassEnd = await glassFilters();
  const liveEnd = { page: await pageCounts(), processes: await processes() };
  log("after: swapped twenty times", js({ liveStart, liveEnd, glassStart, glassEnd }));
  await sleep(30_000);
  const liveLater = await processes();
  log("after: the board still open, 30 s later", js(liveLater));
  await closeBoard();
  // How the processes come down once the board is closed, read every few seconds for a minute.
  const drain = [];
  for (const at of [3, 10, 20, 40, 60]) {
    await sleep((at - (drain.at(-1)?.seconds ?? 0)) * 1000);
    const p = await processes();
    drain.push({ seconds: at, processes: p.processes, totalMb: p.totalMb, renderers: p.byKind.renderer ?? null });
    log("after: closed for", at, "s", js(drain.at(-1)));
  }
  const end = await reading("after: board closed a minute");
  return { start, opened, swaps: { before: liveStart, after: liveEnd, thirtySecondsLater: liveLater, glassFiltersBefore: glassStart, glassFiltersAfter: glassEnd }, drain, end };
}

const RUN = { open: partOpen, pan: partPan, memory: partMemory, pictures: partPictures, after: partAfter };

async function main() {
  results.machine = execFileSync("sysctl", ["-n", "machdep.cpu.brand_string"], { encoding: "utf8" }).trim();
  results.macos = execFileSync("sw_vers", ["-productVersion"], { encoding: "utf8" }).trim();
  for (const part of parts) {
    log("part", part);
    const t0 = Date.now();
    try {
      await boot(part);
      results.display = display;
      results.parts[part] = { ...(await RUN[part]()), seconds: Math.round((Date.now() - t0) / 1000) };
    } catch (e) {
      results.parts[part] = { error: String(e?.stack ?? e) };
      process.exitCode = 1;
      log("FAIL", part, e?.message ?? e);
    } finally {
      await stop();
    }
    save();
  }
  console.log("RESULT", js(results));
  log("results in", path.join(OUT, "results.json"));
}

main().catch(async (e) => { console.log("FAIL", e?.stack ?? e); process.exitCode = 1; await stop(); });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { void stop().then(() => process.exit(1)); });
