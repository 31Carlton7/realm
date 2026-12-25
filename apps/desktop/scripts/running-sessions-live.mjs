/**
 * Live check of the Running tray and the rail's working mark (run with: pnpm build &&
 * LIVE_OUT=<folder> node apps/desktop/scripts/running-sessions-live.mjs)
 *
 * Boots the BUILT app quietly on a scratch home (`launchLiveApp`) with the scripted fake engine, and
 * keeps sessions working in three spaces with held Bash calls: Realm, the space on screen, and Site
 * and Wiki, the two the tray lists. Nothing is billed: the one sub-agent is
 * started through Realm's real `agent_start`, pinned to `agentKind: "fake"`, and the run aborts the
 * moment any session that is not the fake engine is seen at work. Pointer clicks and keys go through
 * CDP's input events, so the tray's own pointer and key handlers are what is exercised. Then:
 *
 *   - work in the space on screen alone draws no tray: the sidebar shows it;
 *   - the pill appears as work starts in another space, counts only the other spaces' work, and stands
 *     clear of the prompter's send button;
 *   - a click opens it on the other spaces only, two sessions each, the rest in "+N more in <space>";
 *   - a space folds; a space moves down from the keyboard, and the live region says where;
 *   - the head's arrow keys move it to the bottom-left corner and then dock it in the sidebar, at the
 *     sidebar's width with the row extras gone; a drag with the pointer shows the snap targets and lands
 *     in the corner it is let go over;
 *   - the grip's arrow keys resize it;
 *   - after a reload it comes back where it was, at its size, with its order and folded space, and
 *     with no clock on turns whose start the reloaded window did not hear;
 *   - beside a browser view, whose native view would paint over it, it slides along the foot clear of
 *     the view; with views across every pane it stands in at the dock; with the sidebar folded too,
 *     the view under it gives up the strip it stands in (`toastReserve`), measured off main's bounds;
 *   - with an approval card waiting in the bottom-right, moving the tray into that corner from the
 *     keyboard and with a drag places the card above it again, never under it;
 *   - Stop on a row interrupts that session and nothing else; a turn that ends takes its row; with
 *     nothing at work the tray is gone and gives the strip back; and the rail's tiles wear the working
 *     mark throughout, the space on screen's included.
 *
 * It saves the pill, the open tray in the bottom-right and the docked tray, dark and light, a 64px crop
 * of the resize grip's corner, hovered, in each corner and the dock, dark and light, with a folded
 * space's count or tile and, at the top, a working row's Stop beside it where those can be, the tray
 * beside a browser (the page's capture with the view's own drawn at its bounds, since a page capture
 * has no native view in it), and a report (results.json, run.log) to LIVE_OUT (default: a temp folder).
 * Beside those, `corners-<state>-<mode>.png`: one corner of the tray folded, open, docked and of the drop
 * targets while held, each beside a corner of the prompter and of an open popover (the model picker)
 * from the same run, cut 40pt square and drawn 3x with nearest-neighbour; and a row naming what draws
 * each corner (Chromium's corner-shape or the paint worklet).
 */
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "realm-running-live-"));
fs.mkdirSync(OUT, { recursive: true });
const log = [];
const say = (line) => { log.push(`${new Date().toISOString()} ${line}`); console.log(line); fs.writeFileSync(path.join(OUT, "run.log"), log.join("\n") + "\n"); };
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  say(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

const HOLD = 10 * 60_000;
const held = (on, command) => ({ on, emit: [{ kind: "tool", name: "Bash", input: { command }, result: "ok", holdMs: HOLD }, { kind: "text", text: "Done." }] });
const SCRIPT = [
  held("RS tray", "pnpm test"),
  held("RS tests", "pnpm vitest"),
  held("RS notes", "pnpm lint:docs"),
  held("RS docs", "pnpm docs:build"),
  // The lead starts one sub-agent and ends its own turn, so it rests while its sub-agent works.
  { on: "RS lead", emit: [
    { kind: "call", tool: "realm-agent__agent_start", input: { title: "Audit the rail", goal: "RS sub-agent works", constraints: { agentKind: "fake" } } },
    { kind: "text", text: "Started a sub-agent." },
  ] },
  held("RS sub-agent works", "pnpm lint"),
  // Stops on a command, in Wiki, so its approval card waits in the bottom-right corner.
  { on: "RS ask", emit: [{ kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command: "pnpm db:migrate" }, result: "ok" }] },
  // Ends on its own a short while in, so a row is seen to leave as its turn settles.
  { on: "RS deps", emit: [{ kind: "tool", name: "Bash", input: { command: "pnpm up" }, result: "ok", holdMs: 150_000 }, { kind: "text", text: "Bumped." }] },
];

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(String(msg.id))?.(msg);
    else if (msg.event) for (const l of [...listeners]) l(msg.event, msg.payload);
  });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    on: (l) => listeners.add(l),
    close: () => ws.close(),
  };
}

const FIND_STORE = `(() => {
  if (window.__liveStore) return true;
  const root = document.getElementById("root");
  const k = root && Object.keys(root).find((x) => x.startsWith("__reactContainer$"));
  if (!k) return false;
  const stack = [root[k]];
  for (let n = 0; stack.length && n < 400000; n++) {
    const f = stack.pop();
    const v = f && f.memoizedProps && f.memoizedProps.value;
    if (v && typeof v.getState === "function" && typeof v.getState().applySessionStatus === "function") { window.__liveStore = v; return true; }
    if (f && f.sibling) stack.push(f.sibling);
    if (f && f.child) stack.push(f.child);
  }
  return false; })()`;

/** What the tray shows: where it stands, its head, and each space's rows as drawn. */
const TRAY = `(() => {
  const t = document.querySelector('section.running-tray');
  if (!t) return null;
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
  return {
    place: t.dataset.place, open: t.hasAttribute('data-open'), box: box(t),
    title: t.querySelector('.running-tray-head strong')?.textContent, meta: t.querySelector('.running-tray-meta')?.textContent,
    said: t.querySelector('[aria-live]')?.textContent ?? "",
    listMax: getComputedStyle(t.querySelector('.running-tray-list')).maxHeight,
    whyShown: [...t.querySelectorAll('.running-tray-why')].some((el) => el.getClientRects().length > 0),
    spaces: [...t.querySelectorAll('.running-tray-space')].map((sec) => ({
      name: sec.getAttribute('aria-label'), folded: sec.hasAttribute('data-folded'),
      count: sec.querySelector('.running-tray-space-count [aria-hidden]')?.textContent,
      rows: [...sec.querySelectorAll('.running-tray-row')].map((r) => ({
        title: r.querySelector('.running-tray-title')?.textContent, why: r.querySelector('.running-tray-why')?.textContent ?? null,
        time: r.querySelector('.running-tray-time')?.textContent, label: r.querySelector('.running-tray-open')?.getAttribute('aria-label'),
        stop: !!r.querySelector('.running-tray-stop') })),
      more: sec.querySelector('.running-tray-more')?.textContent ?? null })),
  };
})()`;
/** Every box on screen matching a selector: a prompter in a pane that is not shown measures zero, and
 *  a check that measured that one would compare the tray against nothing. */
const BOXES = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].map((el) => el.getBoundingClientRect())
  .filter((r) => r.width > 0 && r.height > 0).map((r) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }))`;
/** The approval stack's box, or null while no card is up. */
const CARDS = `(() => { const s = document.querySelector('section.ap'); if (!s) return null; const r = s.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && getComputedStyle(s).visibility !== 'hidden' ? { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) } : null; })()`;
/** Which rail tiles wear the working mark, by their accessible name. */
const RAIL = `[...document.querySelectorAll('.rail-space')].map((b) => ({ name: b.getAttribute('aria-label'), working: !!b.querySelector('.rail-working') }))`;
/** The centre of the first element matching a selector, or of the button with this accessible name. */
const centreOf = (sel) => `(() => { const el = ${sel}; if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`;
const byName = (name) => `[...document.querySelectorAll('section.running-tray button, section.running-tray [role="separator"]')].find((b) => b.getAttribute('aria-label') === ${JSON.stringify(name)})`;

const scriptFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "realm-running-script-")), "script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const httpPort = await freePort();
// Served over http so the paint worklet draws the squircles the screenshots are judged by.
const web = spawn("python3", ["-m", "http.server", String(httpPort), "--bind", "127.0.0.1"], { cwd: path.join(desktopRoot, "out/renderer"), stdio: "ignore" });
process.on("exit", () => { web.kill(); fs.rmSync(path.dirname(scriptFile), { recursive: true, force: true }); });
const rendererUrl = `http://127.0.0.1:${httpPort}/index.html`;
await until(async () => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");
// A page for the browser view, one flat colour so the composite shows exactly where the view ends.
const site = createServer((_req, res) => {
  res.setHeader("content-type", "text/html");
  res.end(`<title>Launch page</title><body style="margin:0;height:100vh;background:#3d8bfd;color:#fff;font:600 28px system-ui;display:grid;place-items:center">Launch page</body>`);
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const pageUrl = `http://127.0.0.1:${site.address().port}/launch`;
process.on("exit", () => site.close());
const app = await launchLiveApp({ name: "running-sessions", rendererUrl, inspect: true, env: { REALM_FAKE_SCRIPT: scriptFile } });
const page = app.page;
say(`scratch home ${app.home}; out ${OUT}`);

/** Real input, through CDP: a click, a drag, and keys pressed on whatever has focus. */
const mouse = async (type, p, buttons = 0) => page.send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons, clickCount: type === "mouseMoved" ? 0 : 1 });
const click = async (p) => { await mouse("mouseMoved", p); await mouse("mousePressed", p, 1); await mouse("mouseReleased", p); await sleep(120); };
const VK = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40, Escape: 27 };
const key = async (k) => {
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code: k, windowsVirtualKeyCode: VK[k] });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k, windowsVirtualKeyCode: VK[k] });
  await sleep(120);
};
const focus = (sel) => page.eval(`(() => { const el = ${sel}; el?.focus(); return document.activeElement === el; })()`);
const tray = () => page.eval(TRAY);
/** The hero greets the Mac's account by name; no shot carries it. Hidden for the capture alone. */
const anonymous = (on) => page.eval(`(() => { let s = document.getElementById('live-anon'); if (!s) { s = document.createElement('style'); s.id = 'live-anon';
  s.textContent = '.hero-greeting { visibility: hidden !important; }'; document.head.append(s); } s.disabled = !${on}; return true; })()`);
/** A capture of the page in a clip, laid on the theme's own page colour, as base64 PNG. */
const capture = async (clip) => {
  await anonymous(true);
  // A CDP capture has none of the window's material behind its see-through grounds, so it is laid on
  // the theme's own page colour, as the window would show it over a plain desktop.
  const ground = await page.eval(`(() => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--page').trim();
    c.fillRect(0, 0, 1, 1); const [r, g, b] = c.getImageData(0, 0, 1, 1).data; return { r, g, b, a: 1 }; })()`);
  await page.send("Emulation.setDefaultBackgroundColorOverride", { color: ground });
  // The panes are see-through to the window, which a capture does not have: the page's own ground
  // stands in for it while the shot is taken.
  await page.eval(`document.documentElement.style.background = 'var(--page)'`);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
  await page.eval(`document.documentElement.style.background = ''`);
  await anonymous(false);
  return data;
};
const shot = async (name, clip) => {
  await sleep(700);
  const file = path.join(OUT, `${name}.png`);
  fs.writeFileSync(file, Buffer.from(await capture(clip), "base64"));
  say(`saved ${file}`);
};
const W = 1280, H = 800;
/** The window's bottom-right, wide enough for the prompter's send beside the tray. */
const footClip = (b) => { const y = Math.max(0, b.y - 80); return { x: W - 760, y, width: 760, height: H - y }; };
const dockClip = async (b) => { const sb = await page.eval(`(() => { const r = document.getElementById('app-sidebar').getBoundingClientRect(); return Math.round(r.right); })()`);
  const y = Math.max(0, b.y - 160); return { x: 0, y, width: sb + 24, height: H - y }; };
/** The browser view's bounds and visibility as main placed it: the truth a page capture cannot show. */
const viewBounds = () => app.main.eval(`(() => { const w = require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable());
  const v = w.contentView.children.find((v) => v.webContents?.getURL() === ${JSON.stringify(pageUrl)});
  return v ? { ...v.getBounds(), visible: v.getVisible() } : null; })()`);
/** The page's capture with the view's own drawn over it at its bounds, clipped like `shot`. */
const composite = async (name, clip) => {
  await sleep(700);
  await anonymous(true);
  const { data: pagePng } = await page.send("Page.captureScreenshot", { format: "png" });
  await anonymous(false);
  const view = await app.main.eval(`(async () => { const w = require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable());
    const v = w.contentView.children.find((v) => v.webContents?.getURL() === ${JSON.stringify(pageUrl)});
    const b = v.getBounds(); const img = await v.webContents.capturePage();
    return { bounds: b, png: img.toPNG().toString("base64") }; })()`);
  const out = await page.eval(`(async () => {
    const load = (b64) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = "data:image/png;base64," + b64; });
    const shot = await load(${JSON.stringify(pagePng)}), view = await load(${JSON.stringify(view.png)});
    const scale = shot.width / window.innerWidth, b = ${JSON.stringify(view.bounds)}, k = ${JSON.stringify(clip)};
    const c = document.createElement("canvas"); c.width = k.width * scale; c.height = k.height * scale;
    const g = c.getContext("2d"); g.translate(-k.x * scale, -k.y * scale); g.drawImage(shot, 0, 0);
    g.drawImage(view, b.x * scale, b.y * scale, b.width * scale, b.height * scale);
    return c.toDataURL("image/png").slice("data:image/png;base64,".length); })()`);
  const file = path.join(OUT, `${name}.png`);
  fs.writeFileSync(file, Buffer.from(out, "base64"));
  say(`saved ${file}`);
};
const theme = (pref) => page.eval(`window.__liveStore.getState().setThemePref(${JSON.stringify(pref)}).then(() => true)`);
/** The first shown element matching a selector, as an expression. */
const SHOWN = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; })`;
/** What draws an element's corner: its radius, Chromium's corner-shape, and whether the paint worklet
 *  lays its fill (a border box at 0 radius under `paint(rl-squircle)`). */
const cornerOf = (sel) => page.eval(`(() => { const el = ${SHOWN(sel)}; if (!el) return null; const cs = getComputedStyle(el), r = el.getBoundingClientRect();
  return { radius: cs.borderTopLeftRadius, shape: cs.getPropertyValue('corner-top-left-shape') || cs.getPropertyValue('corner-shape'),
    painted: cs.backgroundImage.includes('paint('), painter: cs.getPropertyValue('--sq-radius-top').trim() || null,
    box: { x: r.x, y: r.y, w: r.width, h: r.height } }; })()`);
/** A 40pt square over one corner of a box ("tl", "tr", "bl", "br"), reaching 6pt past its edges. */
const cornerClip = (b, c) => ({ x: Math.round(c[1] === "l" ? b.x - 6 : b.x + b.w - 34), y: Math.round(c[0] === "t" ? b.y - 6 : b.y + b.h - 34), width: 40, height: 40 });
/** Crops drawn 3x with nearest-neighbour, side by side under their labels, saved as one sheet. */
const closeUps = async (name, crops) => {
  const out = await page.eval(`(async () => {
    const crops = ${JSON.stringify(crops)}, k = 3, gap = 24, head = 28;
    const imgs = await Promise.all(crops.map(({ png }) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = "data:image/png;base64," + png; })));
    const w = imgs.reduce((a, i) => a + i.width * k, 0) + gap * (imgs.length + 1), h = Math.max(...imgs.map((i) => i.height * k)) + head + gap;
    const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d");
    g.fillStyle = "#808080"; g.fillRect(0, 0, w, h); g.imageSmoothingEnabled = false;
    g.font = "600 15px system-ui"; g.fillStyle = "#fff"; let x = gap;
    imgs.forEach((i, n) => { g.fillText(crops[n].label, x, 20); g.drawImage(i, x, head, i.width * k, i.height * k); x += i.width * k + gap; });
    return c.toDataURL("image/png").slice("data:image/png;base64,".length); })()`);
  const file = path.join(OUT, `${name}.png`);
  fs.writeFileSync(file, Buffer.from(out, "base64"));
  say(`saved ${file}`);
};
/** The prompter's corner and an open popover's, captured once per theme for the sheets beside the tray. */
const refs = {};
/** The fake session whose prompter the references are cut from; set once it exists. */
let refSession = null;
const captureRefs = async (pref) => {
  // A new session for a signed-out engine can take the pane, showing a sign-in card where the prompter was.
  if (refSession && !(await cornerOf(".composer"))) {
    await page.eval(`window.__liveStore.getState().revealSession(${JSON.stringify(refSession.id)}, ${JSON.stringify(refSession.space)}).then(() => true)`);
    await until(async () => cornerOf(".composer"), 10_000, "the fake session's prompter").catch(() => null);
    await sleep(500);
  }
  const composer = await cornerOf(".composer");
  const crops = [];
  if (composer) crops.push({ label: "prompter", png: await capture(cornerClip(composer.box, "bl")) });
  const chip = await page.eval(centreOf(SHOWN('.composer button[aria-label="Model"]')));
  let popover = null;
  if (chip) {
    await click(chip);
    popover = await until(async () => cornerOf(".popover"), 5_000, "the model picker").catch(() => null);
    await sleep(500);
    if (popover) crops.push({ label: "menu", png: await capture(cornerClip(popover.box, "tl")) });
    await key("Escape");
    await until(async () => !(await cornerOf(".popover")), 5_000, "the picker closed").catch(() => null);
  }
  refs[pref] = crops;
  return { composer, popover };
};
/** The tray's corner (or the drop targets'), beside the prompter's and the menu's, in both themes. */
const cornerSheets = async (state, sel, c = "tl", after = async () => {}) => {
  for (const pref of ["dark", "light"]) {
    await theme(pref);
    if (!refs[pref]) { await page.eval(`document.activeElement?.blur()`); await captureRefs(pref); await after(); }
    await sleep(500);
    const own = [];
    for (const [s, corner, label] of Array.isArray(sel) ? sel : [[sel, c, "tray"]]) {
      const b = await cornerOf(s);
      if (b) own.push({ label, png: await capture(cornerClip(b.box, corner)) });
    }
    await closeUps(`corners-${state}-${pref}`, [...own, ...refs[pref]]);
  }
  await theme("dark");
};
/** Where the resize grip stands in the corner it is on. Its press box against each neighbour it could
 *  share a press with (a Stop, a folded space's count, a space's reorder tile), as the overlap's
 *  width x height, 0 when clear; and its dots, each a 1.25px disc, against the card's own corner (the
 *  superellipse its computed corner-shape names) and against the same neighbours, as the gap from the nearest dot's
 *  edge, negative when one sits on it. A Stop is measured by its own squircle, the rest by their boxes. */
const GRIP = `(() => {
  const t = document.querySelector('section.running-tray'), g = t?.querySelector('.running-tray-resize');
  if (!g) return null;
  const tb = t.getBoundingClientRect(), gb = g.getBoundingClientRect(), dots = getComputedStyle(g, '::before');
  const root = getComputedStyle(document.documentElement);
  // A corner's superellipse exponent from its token, written as superellipse(K) or as K alone.
  const k = (name) => { const v = root.getPropertyValue(name); return 2 ** parseFloat(/superellipse\\(([\\d.]+)\\)/.exec(v)?.[1] ?? v); };
  const left = gb.x + gb.width / 2 < tb.x + tb.width / 2, top = gb.y + gb.height / 2 < tb.y + tb.height / 2;
  const fx = gb.x + parseFloat(dots.left), fy = gb.y + parseFloat(dots.top);
  const centres = [[0, 0], [4, 0], [0, 4], [4, 4]].map(([dx, dy]) => [fx + 2 + dx, fy + 2 + dy]);
  // A rect's outline with superellipse corners of radius r, as points.
  const outline = (b, r, n) => {
    r = Math.min(r, b.width / 2, b.height / 2);
    const pts = [];
    for (const [cx, cy, sx, sy] of [[b.left + r, b.top + r, -1, -1], [b.right - r, b.top + r, 1, -1], [b.left + r, b.bottom - r, -1, 1], [b.right - r, b.bottom - r, 1, 1]])
      for (let i = 0; i <= 400; i++) { const a = (i / 400) * Math.PI / 2; pts.push([cx + sx * r * Math.cos(a) ** (2 / n), cy + sy * r * Math.sin(a) ** (2 / n)]); }
    for (let i = 0; i <= 400; i++) { const f = i / 400;
      pts.push([b.left + r + f * (b.width - 2 * r), b.top], [b.left + r + f * (b.width - 2 * r), b.bottom], [b.left, b.top + r + f * (b.height - 2 * r)], [b.right, b.top + r + f * (b.height - 2 * r)]); }
    return pts;
  };
  const near = (pts) => Math.min(...centres.flatMap(([x, y]) => pts.map(([px, py]) => Math.hypot(px - x, py - y))));
  const inside = (b) => centres.some(([x, y]) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom);
  const gapTo = (b, r = 0, n = 2) => Math.round(((inside(b) ? -1 : 1) * near(outline(b, r, n)) - 1.25) * 100) / 100;
  const overlap = (b) => { const w = Math.max(0, Math.min(gb.right, b.right) - Math.max(gb.left, b.left)), h = Math.max(0, Math.min(gb.bottom, b.bottom) - Math.max(gb.top, b.top));
    return w > 0 && h > 0 ? Math.round(w) + 'x' + Math.round(h) : 0; };
  const own = getComputedStyle(t), shape = own.getPropertyValue('corner-top-left-shape') || own.getPropertyValue('corner-shape');
  const curve = near(outline(tb, parseFloat(own.borderTopLeftRadius), shape.includes('superellipse') ? 2 ** parseFloat(/superellipse\\(([\\d.]+)\\)/.exec(shape)[1]) : 2)) - 1.25;
  const shown = (el) => { const b = el.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  // The neighbour of each kind nearest the grip's corner.
  const nearest = (sel) => [...t.querySelectorAll(sel)].filter(shown).map((el) => [el, el.getBoundingClientRect()])
    .sort(([, a], [, b]) => Math.hypot(a.x - gb.x, a.y - gb.y) - Math.hypot(b.x - gb.x, b.y - gb.y))[0] ?? [null, null];
  const [stopEl, stop] = nearest('.running-tray-stop'), [, count] = nearest('.running-tray-space-count'), [, tile] = nearest('.running-tray-grip');
  const stopR = stopEl ? parseFloat(getComputedStyle(stopEl).borderTopLeftRadius) : 0;
  return { place: t.dataset.place, corner: (top ? 't' : 'b') + (left ? 'l' : 'r'), shown: dots.opacity === '1',
    nearestDot: [Math.min(...centres.map(([x]) => left ? x - tb.left : tb.right - x)), Math.min(...centres.map(([, y]) => top ? y - tb.top : tb.bottom - y))]
      .map((v) => Math.round(v * 100) / 100),
    curve: Math.round(curve * 100) / 100,
    box: { stop: stop ? overlap(stop) : null, count: count ? overlap(count) : null, tile: tile ? overlap(tile) : null },
    dots: { stop: stop ? gapTo(stop, stopR, k('--sq-k')) : null, count: count ? gapTo(count) : null, tile: tile ? gapTo(tile) : null },
    clip: { x: Math.round(left ? tb.x - 8 : tb.right - 56), y: Math.round(top ? tb.y - 8 : tb.bottom - 56), width: 64, height: 64 } };
})()`;
const atRest = () => until(async () => !(await page.eval(`getComputedStyle(document.querySelector('.running-tray')).transform !== 'none'`)), 5_000, "the tray at rest");
const press = async (name) => { await click(await page.eval(centreOf(byName(name)))); await atRest(); };
const reorder = async (name, k) => { await focus(byName(`Reorder ${name}`)); await key(k); await page.eval(`document.activeElement?.blur()`); await atRest(); };
const HEAD = `document.querySelector('.running-tray-head')`;
const LAST_ROW = `[...document.querySelectorAll('.running-tray-row')].at(-1)?.querySelector('.running-tray-title')`;
/** The states each place's grip is seen in: as the run has it, and with whatever sits beside its corner
 *  there: a folded space's count or tile (the first space at the foot, the last at the top), and at the
 *  top a working row last, its Stop shown. Each leaves the tray as it found it. */
const GRIP_STATES = {
  br: [["open"]],
  tr: [["open"], ["last-folded", () => press("Collapse Site"), () => press("Expand Site")],
    ["stop-last", () => reorder("Wiki", "ArrowDown"), () => reorder("Wiki", "ArrowUp"), LAST_ROW]],
  bl: [["open"], ["first-folded", () => press("Collapse Wiki"), () => press("Expand Wiki")]],
  tl: [["open"], ["last-folded", () => press("Collapse Site"), () => press("Expand Site")],
    ["stop-last", () => reorder("Wiki", "ArrowDown"), () => reorder("Wiki", "ArrowUp"), LAST_ROW]],
  dock: [["open"], ["first-folded", () => press("Collapse Wiki"), () => press("Expand Wiki")]],
};
/** The grip's corner in each of its place's states, the pointer resting on the card so its dots show
 *  (on the last row where its Stop is the point), in both themes. */
const gripShots = async (place) => {
  await atRest();
  for (const [state, enter, leave, hover = HEAD] of GRIP_STATES[place]) {
    if (enter) await enter();
    const at = await page.eval(centreOf(hover));
    await mouse("mouseMoved", at);
    await sleep(300);
    const g = await page.eval(GRIP);
    const gap = (v) => v === null || v >= 2;
    row(`at ${place} (${state}), the grip's dots show inside the card's curve and clear of what is beside them`,
      g?.place === place && g.shown && g.curve >= 1.5 && gap(g.dots.stop) && gap(g.dots.count) && gap(g.dots.tile), g);
    for (const pref of ["dark", "light"]) { await theme(pref); await mouse("mouseMoved", at); await shot(`grip-${place}-${state}-${pref}`, g.clip); }
    await theme("dark");
    if (leave) await leave();
  }
};

/** The guard the brief asks for: nothing but the fake engine may ever be at work here. */
const realEngine = () => page.eval(`(() => { const st = window.__liveStore?.getState(); if (!st) return [];
  const rows = { ...st.allSessions, ...st.sessions };
  return Object.entries(st.sessionStatus).filter(([id, s]) => (s === "running" || s === "waiting_permission") && rows[id] && rows[id].agentKind !== "fake").map(([id]) => [id, rows[id].agentKind]); })()`);
const guard = async (when) => {
  const real = await realEngine();
  if (real.length) { row(`no real engine ran (${when})`, false, real); throw new Error(`a real engine is at work: ${JSON.stringify(real)}`); }
};

try {
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await setupLiveSpace(page, "Realm");
  await until(async () => page.eval(FIND_STORE), 10_000, "the renderer's store");
  // Out of first run's Ready screen, whose column is the setup list, as sending its draft would — without
  // sending it: that draft goes to the real Claude.
  await page.eval(`(() => { window.__liveStore.setState({ onboardingSessionId: null }); return true; })()`);
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const status = {};
  let opened = null;
  api.on((event, p) => {
    if (event === "session.status") status[p.sessionId] = p.status;
    if (event === "session.agentOpened") opened = p.sessionId;
  });
  await api.call("settings.set", { key: "sessions.defaultPermissionMode", value: "bypassPermissions" });
  await api.call("settings.set", { key: "notifications.sound", value: false });
  const realm = (await api.call("spaces.list", {}))[0];
  const site = await api.call("spaces.create", { profileId: realm.profileId, name: "Site", icon: "globe", color: "#2fb36d" });
  const wiki = await api.call("spaces.create", { profileId: realm.profileId, name: "Wiki", icon: "book", color: "#b36d2f" });
  const make = async (spaceId, title) => (await api.call("sessions.create", { spaceId, agentKind: "fake", title })).session.id;
  const send = (id, text) => api.call("sessions.send", { id, text, attachments: [] });

  row("no tray while nothing is at work", (await tray()) === null, null);
  const ship = await make(realm.id, "Ship the Running tray");
  const lead = await make(site.id, "Review the tray PR");
  const tests = await make(realm.id, "Write the tray tests");
  const notes = await make(wiki.id, "Tidy the design notes");
  const docs = await make(site.id, "Fix the docs build");
  const deps = await make(site.id, "Bump the site deps");
  refSession = { id: ship, space: realm.id };
  // Opened first, so its prompter is the one under the tray's corner.
  await page.eval(`window.__liveStore.getState().revealSession(${JSON.stringify(ship)}, ${JSON.stringify(realm.id)}).then(() => true)`);
  await send(ship, "RS tray");
  await until(async () => status[ship] === "running", 20_000, "Realm's own turn");
  await sleep(1_000);
  row("work in the space on screen alone draws no tray: the sidebar already shows it", (await tray()) === null, status);
  await send(lead, "RS lead");
  await until(async () => opened !== null, 30_000, "the sub-agent");
  const child = opened;
  const pill = await until(async () => tray(), 20_000, "the pill");
  row("the pill appears as another space starts work, in the bottom-right corner, closed", pill.place === "br" && !pill.open && pill.title === "Running 1 session", pill);
  for (const [id, text] of [[tests, "RS tests"], [notes, "RS notes"], [docs, "RS docs"], [deps, "RS deps"]]) await send(id, text);
  await until(async () => [ship, tests, notes, docs, deps, child].every((id) => status[id] === "running") && status[lead] === "idle", 30_000, "six at work, the lead resting");
  await guard("with everything at work");
  const counted = await until(async () => { const t = await tray(); return t?.title === "Running 4 sessions" ? t : null; }, 10_000, "the count");
  row("the pill counts the other spaces' sessions and spaces at work, sub-agents on their leads", /^2 spaces · longest \d+s$/.test(counted.meta ?? ""), counted);
  // The send button in the tray's corner: the one inside a prompter on screen whose right end is
  // nearest it. A send outside every shown prompter belongs to a pane that is laid out but not shown.
  const clear = (a, b) => a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
  const inside = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
  // Measured afresh at each check: the prompter moves as the strip over it changes.
  const sendNow = async () => {
    const shown = await page.eval(BOXES(".composer-dock"));
    const sends = (await page.eval(BOXES(".composer-dock .composer-send"))).filter((b) => shown.some((d) => inside(b, d)));
    return sends.sort((a, b) => (b.x + b.w) - (a.x + a.w))[0] ?? null;
  };
  const send_ = await sendNow();
  row("the pill stands clear of the prompter's send button", send_ !== null && clear(counted.box, send_), { tray: counted.box, send: send_ });
  for (const pref of ["dark", "light"]) { await theme(pref); await shot(`pill-${pref}`, footClip((await tray()).box)); }
  await theme("dark");
  {
    await mouse("mouseMoved", { x: W / 2, y: 60 });
    const { composer, popover } = await captureRefs("dark");
    const tray_ = await cornerOf("section.running-tray");
    row("what draws each corner: the tray and a popover by corner-shape, the prompter by the paint worklet", tray_ !== null && composer !== null,
      { tray: tray_, prompter: composer, menu: popover });
    await mouse("mouseMoved", { x: W / 2, y: 60 });
    await cornerSheets("folded", "section.running-tray", "tl", () => mouse("mouseMoved", { x: W / 2, y: 60 }));
  }

  // Open with a real click on the head.
  await click(await page.eval(centreOf(`document.querySelector('.running-tray-head')`)));
  const open = await until(async () => { const t = await tray(); return t?.open && t.spaces.length ? t : null; }, 5_000, "the open tray");
  const siteSec = open.spaces.find((x) => x.name === "Site"), wikiSec = open.spaces.find((x) => x.name === "Wiki");
  row("a click opens it on the other spaces only, longest at work first: Realm, on screen, is left out",
    open.spaces.map((x) => x.name).join("|") === "Site|Wiki" && !JSON.stringify(open).includes("Ship the Running tray") && !JSON.stringify(open).includes("Write the tray tests"),
    open.spaces.map((x) => x.name));
  row("two sessions a space, the rest in one row, and no count while its rows are listed", siteSec?.rows.length === 2 && siteSec.more === "+1 more in Site" && siteSec.count === undefined && wikiSec?.rows.length === 1 && wikiSec.more === null, open.spaces);
  row("the sub-agent is a count on its lead, and the lead has no Stop of its own",
    siteSec?.rows.some((r) => r.title === "Review the tray PR" && r.why === "1 sub-agent" && !r.stop) && !JSON.stringify(open).includes("Audit the rail"), siteSec?.rows);
  row("each row whose turn it saw start carries a live clock", open.spaces.flatMap((x) => x.rows).every((r) => /^\d+(s|m)$/.test(r.time ?? "")), open.spaces.flatMap((x) => x.rows.map((r) => r.time)));
  const docks = await page.eval(BOXES(".composer-dock"));
  const sendOpen = await sendNow();
  row("open at the foot, it grows upward and clears the whole prompter", open.box.y + open.box.h <= H && sendOpen !== null && clear(open.box, sendOpen)
    && docks.length > 0 && docks.every((d) => clear(open.box, d)), { tray: open.box, send: sendOpen, prompters: docks });
  const rail = await page.eval(RAIL);
  row("every working space's rail tile wears the mark, the one on screen too", rail.length === 3 && rail.every((t) => t.working), rail);
  for (const pref of ["dark", "light"]) { await theme(pref); await shot(`open-bottom-right-${pref}`, footClip((await tray()).box)); }
  await theme("dark");
  await mouse("mouseMoved", { x: W / 2, y: 60 });
  await cornerSheets("open", "section.running-tray", "tl");
  await gripShots("br");

  // Fold a space, and fold it back.
  await click(await page.eval(centreOf(byName("Collapse Site"))));
  const folded = await tray();
  const siteFolded = folded.spaces.find((x) => x.name === "Site");
  row("a space folds to its head and count", siteFolded?.folded && siteFolded.rows.length === 0 && siteFolded.count === "3", siteFolded);
  await click(await page.eval(centreOf(byName("Expand Site"))));
  row("and opens again", (await tray()).spaces.find((x) => x.name === "Site")?.rows.length === 2, null);

  // Reorder from the keyboard: Site down one.
  await focus(byName("Reorder Site"));
  await key("ArrowDown");
  const moved = await tray();
  row("↓ on a space's grip moves it down, and the live region says where", moved.spaces.map((x) => x.name).join("|") === "Wiki|Site" && moved.said === "Site moved to 2 of 2"
    && await page.eval(`document.activeElement?.getAttribute('aria-label') === 'Reorder Site'`), { order: moved.spaces.map((x) => x.name), said: moved.said });

  // A drag with the pointer: the targets show while held, and it lands where it is let go.
  const headAt = await page.eval(centreOf(`document.querySelector('.running-tray-head')`));
  await mouse("mouseMoved", headAt); await mouse("mousePressed", headAt, 1);
  for (let k = 1; k <= 8; k++) await mouse("mouseMoved", { x: headAt.x - k * 20, y: headAt.y - k * 70 }, 1);
  const targets = await page.eval(`[...document.querySelectorAll('.running-tray-target')].map((t) => !!t.dataset.on)`);
  // Held: one target outlined and the one under the pointer filled, each cut at a corner.
  await cornerSheets("drop", [[".running-tray-target:not([data-on])", "tl", "drop"], [".running-tray-target[data-on]", "tl", "drop, under the pointer"]]);
  await mouse("mouseReleased", { x: headAt.x - 160, y: headAt.y - 560 });
  // Waited for rather than slept on: on a loaded machine the drop's glide can outlast a fixed pause.
  const dropped = await until(async () => { const t = await tray(); return t?.place === "tr" && !(await page.eval(`getComputedStyle(document.querySelector('.running-tray')).transform !== 'none'`)) ? t : null; }, 5_000, "the dropped tray").catch(async () => tray());
  row("held, the snap targets show with the one under the pointer filled; let go, it lands there", targets.length === 5 && targets.filter(Boolean).length === 1 && dropped.place === "tr", { targets, place: dropped.place });
  await gripShots("tr");

  // Back to the foot from the keyboard, then into the sidebar.
  await focus(`document.querySelector('.running-tray-head')`);
  await key("ArrowDown");
  await key("ArrowLeft");
  const bl = await tray();
  row("the head's arrows move it between corners", bl.place === "bl", bl.place);
  await page.eval(`document.activeElement?.blur()`);
  await gripShots("bl");
  // Up to the top-left for its grip, and back down: the run's own visit there comes after the browser
  // step, which can stall on a runner.
  await focus(`document.querySelector('.running-tray-head')`);
  await key("ArrowUp");
  await page.eval(`document.activeElement?.blur()`);
  await gripShots("tl");
  await focus(`document.querySelector('.running-tray-head')`);
  await key("ArrowDown");
  await key("ArrowLeft");
  const docked = await until(async () => { const t = await tray(); return t?.place === "dock" ? t : null; }, 5_000, "the docked tray").catch(async () => tray());
  const sb = await page.eval(`(() => { const r = document.getElementById('app-sidebar').getBoundingClientRect(); return { x: Math.round(r.x), w: Math.round(r.width), bottom: Math.round(r.bottom) }; })()`);
  row("Left from bottom-left docks it at the sidebar's foot, at the sidebar's width", docked.place === "dock" && Math.abs(docked.box.x - (sb.x + 8)) <= 1 && Math.abs(docked.box.w - (sb.w - 16)) <= 1
    && docked.box.y + docked.box.h <= sb.bottom, { tray: docked.box, sidebar: sb });
  row("docked, the row extras give the titles their room", !docked.whyShown, null);
  // The keyboard brought it here; its focus ring is not part of how the dock looks.
  await page.eval(`document.activeElement?.blur()`);
  for (const pref of ["dark", "light"]) { await theme(pref); await shot(`docked-sidebar-${pref}`, await dockClip((await tray()).box)); }
  await theme("dark");
  await mouse("mouseMoved", { x: W / 2, y: 60 });
  await cornerSheets("docked", "section.running-tray", "tr");
  // Closed in the dock too: the head alone, at the column's width.
  await click(await page.eval(centreOf(HEAD)));
  await until(async () => { const t = await tray(); return t && !t.open ? t : null; }, 5_000, "the docked tray closed");
  await mouse("mouseMoved", { x: W / 2, y: 60 });
  await cornerSheets("docked-folded", "section.running-tray", "tr");
  await click(await page.eval(centreOf(HEAD)));
  await until(async () => { const t = await tray(); return t?.open ? t : null; }, 5_000, "the docked tray open again");
  await page.eval(`document.activeElement?.blur()`);
  await atRest();
  await gripShots("dock");

  // Resize from the grip's keys: docked, Up grows the list's height.
  const before = parseFloat(docked.listMax);
  await focus(byName("Resize the running sessions tray"));
  await key("ArrowUp");
  const after = parseFloat((await tray()).listMax);
  row("the grip's Up arrow makes the docked list taller by one step", after === before + 24, { before, after });

  // Folded sidebar: the dock falls back to the bottom-left corner.
  await page.eval(`window.__liveStore.getState().toggleSidebar().then(() => true)`);
  await sleep(500);
  const noColumn = await tray();
  row("with the sidebar folded away it stands in the bottom-left corner", noColumn.place === "bl", noColumn.place);
  await page.eval(`window.__liveStore.getState().toggleSidebar().then(() => true)`);
  await sleep(500);

  // Fold Site, then reload: it comes back docked, at its height, Site second and folded.
  await click(await page.eval(centreOf(byName("Collapse Site"))));
  await page.send("Page.reload", {});
  await sleep(1500);
  await until(async () => page.eval(FIND_STORE), 20_000, "the store after the reload");
  const back = await until(async () => { const t = await tray(); return t ? t : null; }, 20_000, "the tray after the reload");
  await click(await page.eval(centreOf(`document.querySelector('.running-tray-head')`)));
  const reopened = await tray();
  row("after a reload it comes back docked, at its size, with its order and folded space", back.place === "dock" && parseFloat(reopened.listMax) === after
    && reopened.spaces.map((x) => `${x.name}${x.folded ? "(folded)" : ""}`).join("|") === "Wiki|Site(folded)",
    { place: back.place, listMax: reopened.listMax, spaces: reopened.spaces.map((x) => [x.name, x.folded]) });
  // The reloaded window read these turns already under way: it never heard them start, so it guesses no time.
  const reRows = reopened.spaces.flatMap((x) => x.rows);
  row("after the reload, turns whose start it did not hear show no clock, and the head no longest",
    reRows.length > 0 && reRows.every((r) => r.time === undefined && !/ for /.test(r.label ?? "")) && reopened.meta === "2 spaces",
    { meta: reopened.meta, rows: reRows.map((r) => [r.title, r.time ?? null, r.label]) });

  // A browser beside the session: its native view paints over the page, so the tray steps off it.
  await focus(`document.querySelector('.running-tray-head')`);
  await key("ArrowRight");
  await key("ArrowRight");
  await page.eval(`document.activeElement?.blur()`);
  row("Right twice from the dock brings it to the bottom-right corner", (await tray()).place === "br", (await tray()).place);
  await page.eval(`window.__liveStore.getState().openLinkInBrowser(${JSON.stringify(pageUrl)}).then(() => true)`);
  const viewRects = () => page.eval(`window.__liveStore.getState().browserRects.map((r) => ({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }))`);
  const views = await until(async () => { const v = await viewRects(); return v.length ? v : null; }, 20_000, "the browser view");
  await until(async () => (await viewBounds())?.visible, 20_000, "the view on screen");
  await sleep(800);
  const beside = await tray();
  const besideDocks = await page.eval(BOXES(".composer-dock"));
  row("beside a browser view it keeps the bottom-right, slid along the foot clear of the view and above the prompter",
    beside.place === "br" && views.every((v) => clear(beside.box, v)) && besideDocks.length > 0 && besideDocks.every((d) => clear(beside.box, d)),
    { tray: beside.box, views, prompters: besideDocks });
  await composite("beside-browser-dark", { x: 0, y: 0, width: W, height: H });

  // The session steps aside, so views run across every pane: the tray stands in at the dock.
  await page.eval(`window.__liveStore.getState().toggleSessionPane().then(() => true)`);
  const standIn = await until(async () => { const t = await tray(); return t?.place === "dock" ? t : null; }, 10_000, "the stand-in at the dock");
  const fullViews = await viewRects();
  row("with views across every pane it stands in at the dock, which no view is under",
    fullViews.length > 0 && fullViews.every((v) => clear(standIn.box, v)), { tray: standIn.box, views: fullViews });

  // And with the sidebar folded too there is nowhere clear: the view gives up the strip the tray stands in.
  await page.eval(`window.__liveStore.getState().toggleSidebar().then(() => true)`);
  const footed = await until(async () => { const t = await tray(); return t?.place === "br" ? t : null; }, 10_000, "the tray at the foot");
  const yielded = await until(async () => { const b = await viewBounds(); return b && b.visible && b.y + b.height <= footed.box.y ? b : null; }, 10_000, "the view to give up the strip").catch(() => null);
  const reserve = await page.eval(`window.__liveStore.getState().toastReserve`);
  row("with the sidebar folded as well, it stands at the foot and the view under it ends above it", yielded !== null && reserve !== null,
    { tray: footed.box, view: await viewBounds(), reserve });
  await page.eval(`window.__liveStore.getState().toggleSidebar().then(() => true)`);
  await page.eval(`window.__liveStore.getState().toggleSessionPane().then(() => true)`);
  const backIn = await until(async () => { const t = await tray(); return t?.place === "br" ? t : null; }, 10_000, "the tray back in its corner");
  row("with the session back beside the view, it is back in its corner and the reserve is let go",
    (await viewRects()).every((v) => clear(backIn.box, v)) && (await page.eval(`window.__liveStore.getState().toastReserve`)) === null, backIn.box);

  // An approval card waiting in the bottom-right, and the tray moved into that corner: the card is placed
  // again above it, from the keyboard and with a drag. Before, only a resize or an arrival moved the card.
  await focus(`document.querySelector('.running-tray-head')`);
  await key("ArrowUp");
  await key("ArrowLeft");
  await page.eval(`document.activeElement?.blur()`);
  const away = await until(async () => { const t = await tray(); return t?.place === "tl" ? t : null; }, 5_000, "the tray in the top-left");
  const asker = (await api.call("sessions.create", { spaceId: wiki.id, agentKind: "fake", permissionMode: "default", title: "Migrate the wiki" })).session.id;
  await send(asker, "RS ask");
  await until(async () => status[asker] === "waiting_permission", 30_000, "the request");
  const cardAlone = await until(async () => page.eval(CARDS), 10_000, "the approval card");
  await sleep(400);
  const cardBefore = await page.eval(CARDS);
  // Where it stands depends on the prompter and the browser view still open on the right; the checks
  // below ask that the tray then lands on this very spot.
  row("the approval card waits in the corner the tray left", away.place === "tl" && cardBefore !== null && clear(away.box, cardBefore),
    { card: cardBefore, alone: cardAlone, tray: away.box });
  /** Waits for the tray and the card to come to rest, then reads both. */
  const settled = async (place) => until(async () => {
    const t = await tray();
    if (t?.place !== place || (await page.eval(`getComputedStyle(document.querySelector('.running-tray')).transform !== 'none'`))) return null;
    await sleep(250);
    const again = await tray(), card = await page.eval(CARDS);
    return card && JSON.stringify(again.box) === JSON.stringify(t.box) ? { tray: again, card } : null;
  }, 5_000, `the tray at ${place}`).catch(async () => ({ tray: await tray(), card: await page.eval(CARDS) }));
  await focus(`document.querySelector('.running-tray-head')`);
  await key("ArrowRight");
  await key("ArrowDown");
  await page.eval(`document.activeElement?.blur()`);
  const byKeys = await settled("br");
  // The tray lands on the spot the card was waiting in, so the card had to move for the two to be clear.
  row("moved into the card's corner from the keyboard, the card stands above the tray, not under it",
    byKeys.tray.place === "br" && !clear(byKeys.tray.box, cardBefore) && clear(byKeys.tray.box, byKeys.card) && byKeys.card.y + byKeys.card.h <= byKeys.tray.box.y,
    { tray: byKeys.tray.box, card: byKeys.card, cardBefore });
  {
    const x = Math.max(0, Math.min(byKeys.card.x, byKeys.tray.box.x) - 40), y = Math.max(0, byKeys.card.y - 40);
    await composite("approval-above-tray-dark", { x, y, width: Math.min(W - x, Math.max(byKeys.card.x + byKeys.card.w, byKeys.tray.box.x + byKeys.tray.box.w) - x + 40), height: H - y });
  }
  // Away to the top-left by keys, then back into the corner with the pointer.
  await focus(`document.querySelector('.running-tray-head')`);
  await key("ArrowUp");
  await key("ArrowLeft");
  await page.eval(`document.activeElement?.blur()`);
  const cardBack = (await settled("tl")).card;
  const from = await page.eval(centreOf(`document.querySelector('.running-tray-head')`));
  await mouse("mouseMoved", from); await mouse("mousePressed", from, 1);
  const to = { x: W - 60, y: H - 30 };
  for (let k = 1; k <= 10; k++) await mouse("mouseMoved", { x: from.x + (to.x - from.x) * k / 10, y: from.y + (to.y - from.y) * k / 10 }, 1);
  await mouse("mouseReleased", to);
  const byDrag = await settled("br");
  row("dragged into the card's corner, the card stands above the tray once the glide lands",
    byDrag.tray.place === "br" && cardBack !== null && !clear(byDrag.tray.box, cardBack) && clear(byDrag.tray.box, byDrag.card) && byDrag.card.y + byDrag.card.h <= byDrag.tray.box.y,
    { tray: byDrag.tray.box, card: byDrag.card, cardBack });
  const reqId = (await api.call("sessions.events", { id: asker, afterSeq: 0, limit: 2_000 })).find((e) => e.event.type === "permission_request").event.payload.requestId;
  await api.call("sessions.respondPermission", { id: asker, requestId: reqId, decision: "deny" });
  await until(async () => (await page.eval(CARDS)) === null, 10_000, "the card to go");
  await guard("after the approval");

  // Stop with the pointer on one row: that session alone stops.
  const stopAt = await page.eval(`(() => { const row = [...document.querySelectorAll('.running-tray-row')].find((r) => r.querySelector('.running-tray-title')?.textContent === 'Tidy the design notes');
    const r = row.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await mouse("mouseMoved", stopAt);
  await click(await page.eval(centreOf(byName("Stop Tidy the design notes"))));
  await until(async () => status[notes] === "idle", 20_000, "the stopped turn to settle");
  await sleep(500);
  row("Stop interrupts its row's session only", [ship, tests, docs, deps, child].every((id) => status[id] === "running"), status);
  await guard("after Stop");

  // Reduce motion: the tray carries no glide.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  const still = await page.eval(`getComputedStyle(document.querySelector('.running-tray')).transitionDuration`);
  row("under Reduce motion the tray has no glide", still.split(",").every((d) => parseFloat(d) === 0), still);
  await page.send("Emulation.setEmulatedMedia", { features: [] });

  // The deps bump ends on its own: its row goes.
  await until(async () => status[deps] === "idle", 180_000, "the deps turn to end");
  const left = await until(async () => { const t = await tray(); return t && t.title === "Running 2 sessions" ? t : null; }, 10_000, "two left");
  row("a turn that ends takes its row away", !JSON.stringify(left).includes("Bump the site deps"), left.title);

  for (const id of [ship, tests, docs, child]) await api.call("sessions.interrupt", { id });
  await until(async () => [ship, tests, docs, child].every((id) => status[id] !== "running"), 30_000, "every turn to settle");
  await until(async () => (await tray()) === null, 10_000, "the tray to go");
  row("with nothing at work the tray is gone, holding no strip of a view", (await tray()) === null && (await page.eval(`window.__liveStore.getState().toastReserve`)) === null, null);
  const railAfter = await page.eval(RAIL);
  row("and no rail tile wears the mark", railAfter.every((t) => !t.working), railAfter);
  await guard("at the end");
  api.close();
} catch (err) {
  row("the run finished", false, String(err?.stack ?? err));
  const dump = await page.eval(`(() => { const st = window.__liveStore?.getState(); return { tray: ${TRAY.replace(/`/g, "\\`")}, status: st?.sessionStatus }; })()`).catch((e) => String(e));
  say(`state at failure ${JSON.stringify(dump)}`);
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
say(process.exitCode ? "FAILED" : "ALL PASSED");
// A socket the app left half-closed would keep node waiting on it; the run is over.
process.exit(process.exitCode ?? 0);
