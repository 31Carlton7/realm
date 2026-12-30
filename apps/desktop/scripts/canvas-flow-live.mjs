/**
 * Live check for sections, arrows and variants on a board (Boards slice K6), in the built app on a scratch
 * home with the fake agent:
 *
 *   pnpm build && node apps/desktop/scripts/canvas-flow-live.mjs
 *
 * flow.board holds six screens in two sections, joined by five arrows, one labelled. Rows, with real
 * pointer and key events:
 *   drawn      both sections and all five arrows drawn, each arrow off both its cards, the label over its line
 *   zoom       zoomed out, a section's name and an arrow's line keep their size on screen
 *   section    the Section tool draws an area and the name typed in place is written to board.json
 *   arrow      the Arrow tool draws one from a card to another; a click near it chooses it
 *   move       dragging a section's name moves the cards in it and no other, in one ⌘Z
 *   bin        a card removed takes its arrows with it, and ⌘Z brings both back
 *   variant    Duplicate as variant writes "Sign in B" right of the original, naming it
 *   motion     with Reduce Motion on and off, the arrow keys move a chosen section
 *   pictures   six screens in two sections at 100% and zoomed out, an arrow chosen, a drag under way,
 *              in One light and Atomize dark
 *
 * Rows and pictures go to LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-canvas-flow-live"));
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
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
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

let step = "launch";
const at = (name) => { step = name; console.log(`STEP ${name}`); };
const limit = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`no answer in ${ms} ms at "${step}" (${what})`); })]);
setTimeout(() => { row("the check ran to the end", false, `still at "${step}" after 11 minutes`); process.exit(1); }, 660_000).unref();

/* ── The board ─────────────────────────────────────────────────────────────────────────────────── */

const W = 200, H = 300, GAP = 100;
const NAMES = ["Sign in", "Code", "Welcome", "Home", "Search", "Note"];
const CARDS = NAMES.map((title, i) => ({
  id: `f2000${i + 1}`, kind: "screen", file: `cards/s${i + 1}.html`, title,
  x: (i % 3) * (W + GAP), y: Math.floor(i / 3) * (H + 160), w: W, h: H, z: i,
}));
const screenHtml = (title, tint) => `<!doctype html>
<style>body { margin: 0; font: 15px/1.4 system-ui, sans-serif; background: #fff; color: #111; } header { height: 96px; background: ${tint}; }
h1 { margin: 20px 20px 8px; font-size: 22px; } p { margin: 0 20px 10px; color: #555; } .b { margin: 16px 20px; height: 40px; border-radius: 10px; background: #111; }</style>
<header></header><h1>${title}</h1><p>A screen of the flow.</p><div class="b"></div>`;
const TINTS = ["#dbe7ff", "#e6f4ea", "#fdecc8", "#e8e2fb", "#fde2e4", "#dff3f7"];
const SECTIONS = [
  { id: "5ec001", name: "Onboarding", x: -40, y: -40, w: 3 * W + 2 * GAP + 80, h: H + 80 },
  { id: "5ec002", name: "Daily use", x: -40, y: H + 120, w: 3 * W + 2 * GAP + 80, h: H + 80 },
];
const ARROWS = [
  { id: "a20001", from: "f20001", to: "f20002", label: "Send code" },
  { id: "a20002", from: "f20002", to: "f20003" },
  { id: "a20003", from: "f20003", to: "f20005" },
  { id: "a20004", from: "f20004", to: "f20005" },
  { id: "a20005", from: "f20005", to: "f20006" },
];
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/* ── Driving ───────────────────────────────────────────────────────────────────────────────────── */

let app = null;
let api = null;
/** What the renderer threw, heard from its debugger. */
const thrown = [];
const ev = (expr) => limit(app.page.eval(expr), 30_000, `page: ${expr.slice(0, 80)}`);
const input = (method, params) => limit(app.page.send(method, params), 10_000, method);
/** The board reads its chords as a Mac's on every platform, so ⌘ is its command key on Linux too. */
const MOD = 4;
/** A window behind the person's own holds back timers, and the note saves on one. */
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const mouse = (type, p, extra = {}) => input("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, ...extra });
const move = (p) => mouse("mouseMoved", p, { button: "none", buttons: 0 });
const click = async (p, clickCount = 1) => { await mouse("mousePressed", p, { clickCount }); await mouse("mouseReleased", p, { clickCount }); };
const doubleClick = async (p) => { await move(p); await click(p, 1); await click(p, 2); };
/** A click that picks inside a screen: the pointer moves over the page, as a hand does, until the page outlines what it is over. */
const pick = async (p) => {
  let step = 0;
  await until(async () => {
    await move({ x: p.x + (step++ % 2 ? 4 : -4), y: p.y });
    return (await ev(`!!document.querySelector('.board-el:not([data-picked])')`)) || null;
  }, 5_000, "the page's hover").catch(() => {});
  await move(p);
  await click(p);
};
async function key(k, code, vk, modifiers = 0, extra = {}) {
  await input("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(modifiers || k.length > 1 ? {} : { text: k }), ...extra });
  await input("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
}
const enter = () => key("Enter", "Enter", 13, 0, { text: "\r" });
const escape = () => key("Escape", "Escape", 27);
const typeText = (text) => input("Input.insertText", { text });
/** ⌘Z on the board: the ground takes the keyboard first, as a click on it would. */
const undo = async () => { await ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`); await key("z", "KeyZ", 90, MOD); };

const centre = (sel) => ev(`(() => { const r = document.querySelector(${js(sel)})?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`);
const rectOf = (sel) => ev(`(() => { const r = document.querySelector(${js(sel)})?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; })()`);

/** The board's pane alone, or the whole window when there is none yet. */
const shot = async (name) => {
  await sleep(500);
  const r = await ev(`(() => { const r = document.querySelector('.documents-pane')?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, width: r.width, height: r.height, scale: 1 } : null; })()`).catch(() => null);
  const { data } = await input("Page.captureScreenshot", { format: "png", ...(r ? { clip: r } : {}) });
  for (const dir of outs) fs.writeFileSync(path.join(dir, `${name}.png`), Buffer.from(data, "base64"));
  console.log(`SCREENSHOT ${name}.png`);
};
const look = async (mode) => {
  await until(async () => {
    if (await ev(`document.documentElement.dataset.mode === ${js(mode)}`)) return true;
    await api.call("settings.set", { key: "ui.theme", value: mode });
    return false;
  }, 10_000, `mode ${mode}`);
  await sleep(600);
};
/** A picture in each of the owner's themes, light first, ending back in light. */
const pictures = async (name) => { await shot(`${name}-one-light`); await look("dark"); await shot(`${name}-atomize`); await look("light"); };

/** Where a board point is on the window: the ground's corner, the layer's translate and its scale. */
const onWindow = (x, y) => ev(`(() => { const g = document.querySelector('.board-ground').getBoundingClientRect();
  const m = /translate\\(([-\\d.]+)px, ([-\\d.]+)px\\) scale\\(([\\d.]+)\\)/.exec(document.querySelector('.board-layer').style.transform);
  return { x: g.left + Number(m[1]) + ${x} * Number(m[3]), y: g.top + Number(m[2]) + ${y} * Number(m[3]) }; })()`);
const scale = () => ev(`Number(/scale\\(([\\d.]+)\\)/.exec(document.querySelector('.board-layer').style.transform)[1])`);
/** A drag held still part way, so a picture can be taken of it; `done` lets go. */
async function dragTo(from, to, { hold = null } = {}) {
  await move(from);
  await mouse("mousePressed", from);
  for (let i = 1; i <= 6; i++) await mouse("mouseMoved", { x: from.x + ((to.x - from.x) * i) / 6, y: from.y + ((to.y - from.y) * i) / 6 });
  if (hold) await hold();
  await mouse("mouseReleased", to);
  await sleep(500);
}
const file = () => JSON.parse(fs.readFileSync(boardFile, "utf8"));
const cardIn = (doc, id) => doc.cards.find((c) => c.id === id);
let boardFile = "";

/** Every arrow's two ends against its two cards' faces, in the window's pixels. */
const arrowEnds = () => ev(`(() => [...document.querySelectorAll('.board-arrows g[data-arrow]')].map((g) => {
  const line = g.querySelector('.board-arrow-line'), len = line.getTotalLength();
  const svg = g.ownerSVGElement.getBoundingClientRect();
  const a = line.getPointAtLength(0), b = line.getPointAtLength(len);
  return { id: g.dataset.arrow, from: { x: svg.left + a.x, y: svg.top + a.y }, to: { x: svg.left + b.x, y: svg.top + b.y } };
}))()`);
const faceRect = (id) => rectOf(`[data-card="${id}"] .board-face, [data-card="${id}"] .board-screen`);
const inside = (p, r) => p.x > r.x && p.x < r.x + r.w && p.y > r.y && p.y < r.y + r.h;

/* ── The run ───────────────────────────────────────────────────────────────────────────────────── */

try {
  at("boot");
  app = await launchLiveApp({ name: "canvas-flow", inspect: true, args: UNTHROTTLED });
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  app.page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error" || p.type === "warning") console.log(`CONSOLE ${p.type} ${p.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 400)}`); });
  app.page.on("Runtime.exceptionThrown", (p) => thrown.push((p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).slice(0, 300)));
  await input("Emulation.setFocusEmulationEnabled", { enabled: true });
  await input("Emulation.setDeviceMetricsOverride", { width: 1800, height: 1100, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute('data-window-inactive');
    new MutationObserver(() => r.removeAttribute('data-window-inactive')).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);
  await setupLiveSpace(app.page, "Flow");
  await ev(`(async () => { const s = ${STORE}; s.setState({ onboardingSessionId: null }); await s.getState().setReduceMotion('off'); return true; })()`);
  await until(() => ev(`!!document.querySelector('.panel')`), 30_000, "the first pane");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const root = space.folderPath;
  const dir = path.join(root, "boards", "flow.board");
  fs.mkdirSync(path.join(dir, "cards"), { recursive: true });
  CARDS.forEach((c, i) => fs.writeFileSync(path.join(dir, c.file), screenHtml(c.title, TINTS[i])));
  boardFile = path.join(dir, "board.json");
  fs.writeFileSync(boardFile, JSON.stringify({ format: "realm-board/1", title: "flow", cards: CARDS, sections: SECTIONS, arrows: ARROWS }, null, 2) + "\n");
  for (const [k, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme" })) await api.call("settings.set", { key: k, value });
  await look("light");

  at("open the board");
  fs.writeFileSync(path.join(root, "readme.md"), "# Flow\n");
  const press = (label, scope) => ev(`(() => {
    const b = [...document.querySelectorAll(${js(scope)})].find((x) => (x.getAttribute('aria-label') ?? x.textContent.trim()) === ${js(label)} || x.textContent.trim().startsWith(${js(label)}));
    if (!b) return false; b.click(); return true; })()`);
  await api.call("documents.openPath", { spaceId: space.id, path: path.join(root, "readme.md") });
  await until(() => ev(`!!document.querySelector('.documents-pane')`), 20_000, "the documents pane");
  await ev(`(() => { document.querySelector('[aria-label="Side panel width"]')?.focus(); return true; })()`);
  await key("Home", "Home", 36);
  await sleep(500);
  await ev(`(() => { document.querySelector('.documents-home-tab button')?.click(); return true; })()`);
  await until(() => ev(`!!document.querySelector('.documents-pane section[aria-label="Folders"]')`), 15_000, "the home's folders");
  await until(() => press("boards", ".documents-pane [role=listitem] button"), 15_000, "the boards folder");
  await until(() => press("flow.board", ".documents-pane [role=listitem] button"), 15_000, "flow.board");
  await until(() => ev(`document.querySelectorAll('.board-card').length === 6`), 20_000, "the board's six cards");
  const focusBoard = () => ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`);
  /** Zoom to fit, then 100% round the middle, then the first section's corner a margin in from the ground's. */
  const at100 = async () => {
    await focusBoard();
    await key("0", "Digit0", 48);
    await sleep(400);
    const middle = await centre(".board-ground");
    for (let i = 0; i < 6; i++) {
      const g = await rectOf(".board-ground"), c = await onWindow(-40, -40);
      const dx = c.x - (g.x + 40), dy = c.y - (g.y + 56);
      if (Math.abs(dx) < 2 && Math.abs(dy) < 2) break;
      await input("Input.dispatchMouseEvent", { type: "mouseWheel", x: middle.x, y: middle.y, deltaX: dx, deltaY: dy });
      await sleep(400);
    }
  };
  await at100();

  /* ── drawn ── */
  at("drawn");
  await until(() => ev(`document.querySelectorAll('.board-arrows g[data-arrow]').length === 5`), 10_000, "five arrows");
  const drawn = await ev(`({ sections: [...document.querySelectorAll('.board-section[data-section]')].map((s) => s.querySelector('.board-section-name')?.textContent),
    arrows: document.querySelectorAll('.board-arrows g[data-arrow]').length, label: document.querySelector('.board-arrow-label')?.textContent ?? null,
    shown: getComputedStyle(document.querySelector('.board-arrow-label')).visibility,
    over: document.querySelector('[data-arrow="a20001"] .board-arrow-line').getBoundingClientRect().top - document.querySelector('.board-arrow-label').getBoundingClientRect().bottom })`);
  row("both sections and all five arrows are drawn, the label just over its line",
    js(drawn.sections) === js(["Onboarding", "Daily use"]) && drawn.arrows === 5 && drawn.label === "Send code" && drawn.shown === "visible" && drawn.over >= 0 && drawn.over < 8, drawn);
  const ends = await arrowEnds();
  const faces = Object.fromEntries(await Promise.all(CARDS.map(async (c) => [c.id, await faceRect(c.id)])));
  const clear = ends.every((e) => { const a = ARROWS.find((x) => x.id === e.id); return !inside(e.from, faces[a.from]) && !inside(e.to, faces[a.to]) && !inside(e.from, faces[a.to]) && !inside(e.to, faces[a.from]); });
  row("each arrow leaves and meets its cards outside both", clear && ends.length === 5, { ends: ends.slice(0, 2), face: faces.f20001 });
  await pictures("k6-flow-100");

  /* ── zoom ── */
  at("zoom");
  const sizes = () => ev(`({ name: getComputedStyle(document.querySelector('.board-section-name')).fontSize,
    stroke: getComputedStyle(document.querySelector('.board-arrow-line')).strokeWidth,
    nameHeight: document.querySelector('.board-section-name').getBoundingClientRect().height,
    label: getComputedStyle(document.querySelector('.board-arrow-label')).visibility })`);
  const at1 = await sizes();
  await focusBoard();
  await key("-", "Minus", 189);
  await key("-", "Minus", 189);
  await sleep(500);
  const out = await sizes(), outScale = await scale();
  row("zoomed out, a section's name and an arrow's line keep their size on screen",
    outScale < 1 && out.name === at1.name && out.stroke === at1.stroke && Math.abs(out.nameHeight - at1.nameHeight) < 1, { at1, out, outScale });
  row("zoomed out past where it fits, the label stands aside and leaves its line showing", at1.label === "visible" && out.label === "hidden", { at1: at1.label, out: out.label });
  await pictures("k6-flow-zoomed-out");
  await at100();

  /* ── arrow chosen ── */
  at("arrow");
  const a4 = (await arrowEnds()).find((e) => e.id === "a20004");
  const nearA4 = { x: (a4.from.x + a4.to.x) / 2, y: (a4.from.y + a4.to.y) / 2 + 3 };
  await click(nearA4);
  const chosenArrow = await until(() => ev(`document.querySelector('[data-arrow="a20004"]')?.hasAttribute('data-chosen') || null`), 4_000, "the arrow chosen").catch(() => false);
  row("a click near an arrow's line chooses it", chosenArrow === true, { nearA4 });
  await pictures("k6-arrow-chosen");
  await escape();

  /* ── section ── */
  at("section");
  // The whole board in view and a step further out, so the area under the second section is on the ground.
  await focusBoard();
  await key("1", "Digit1", 49, MOD);
  await key("-", "Minus", 189);
  await sleep(500);
  await key("s", "KeyS", 83, 0, { text: "s" });
  const p0 = await onWindow(-40, 860), p1 = await onWindow(500, 1000);
  await dragTo(p0, p1);
  const nameField = await until(() => ev(`document.activeElement?.getAttribute('aria-label') === 'Section name' || null`), 5_000, "the name field").catch(() => false);
  await typeText("Settings");
  await enter();
  const madeSection = await until(async () => file().sections.find((s) => s.name === "Settings") ?? null, 8_000, "the new section in board.json").catch(() => null);
  row("the Section tool draws an area, and the name typed in place is written to board.json",
    nameField === true && !!madeSection && madeSection.w >= 530 && madeSection.h >= 130, madeSection);

  /* ── arrow drawn ── */
  at("arrow drawn");
  await focusBoard();
  await key("a", "KeyA", 65, 0, { text: "a" });
  await dragTo(await onWindow(100, 150), await onWindow(100, 610));
  const madeArrow = await until(async () => file().arrows.find((a) => a.from === "f20001" && a.to === "f20004") ?? null, 8_000, "the new arrow").catch(() => null);
  row("the Arrow tool draws one from a card to another, written to board.json", !!madeArrow, file().arrows.length);

  /* ── move ── */
  at("move");
  await at100();
  const before = file();
  const nameAt = await centre('.board-section[data-section="5ec001"] .board-section-name');
  const shootDrag = async (theme) => {
    if (theme === "dark") await look("dark");
    await dragTo(nameAt, { x: nameAt.x + 60, y: nameAt.y + 40 }, { hold: () => shot(`k6-drag-${theme === "dark" ? "atomize" : "one-light"}`) });
  };
  await shootDrag("light");
  const moved = await until(async () => { const d = file(); return cardIn(d, "f20001").x === 60 ? d : null; }, 8_000, "the moved cards").catch(file);
  const sec = moved.sections.find((s) => s.id === "5ec001");
  row("dragging a section's name moves it and the cards in it, and no other card",
    sec.x === -40 + 60 && sec.y === -40 + 40 && ["f20001", "f20002", "f20003"].every((id) => cardIn(moved, id).x === cardIn(before, id).x + 60 && cardIn(moved, id).y === cardIn(before, id).y + 40)
      && ["f20004", "f20005", "f20006"].every((id) => cardIn(moved, id).x === cardIn(before, id).x && cardIn(moved, id).y === cardIn(before, id).y),
    { sec, f20001: cardIn(moved, "f20001"), f20004: cardIn(moved, "f20004") });
  await undo();
  const back = await until(async () => { const d = file(); return cardIn(d, "f20001").x === 0 ? d : null; }, 8_000, "the undo").catch(file);
  row("one ⌘Z puts the section and its cards back", back.sections.find((s) => s.id === "5ec001").x === -40 && ["f20001", "f20002", "f20003"].every((id) => cardIn(back, id).y === cardIn(before, id).y && cardIn(back, id).x === cardIn(before, id).x),
    { f20001: cardIn(back, "f20001") });
  await shootDrag("dark");
  await undo();
  await until(async () => cardIn(file(), "f20001").x === 0 || null, 8_000, "the second undo").catch(() => {});
  await look("light");

  /* ── bin ── */
  at("bin");
  await click(await centre('[data-card="f20002"] .board-card-label'));
  await focusBoard();
  await key("Backspace", "Backspace", 8);
  const binned = await until(async () => { const d = file(); return d.cards.some((c) => c.id === "f20002") ? null : d; }, 8_000, "the card in the bin").catch(file);
  const drawnAfter = await ev(`document.querySelectorAll('.board-arrows g[data-arrow]').length`);
  row("a card removed takes its arrows with it", !binned.arrows.some((a) => a.from === "f20002" || a.to === "f20002") && binned.removed.at(-1)?.arrows?.length === 2, { arrows: binned.arrows.length, drawnAfter });
  await undo();
  const restored = await until(async () => { const d = file(); return d.arrows.some((a) => a.id === "a20001") ? d : null; }, 8_000, "the arrows back").catch(file);
  row("⌘Z brings the card and its arrows back", restored.cards.some((c) => c.id === "f20002") && restored.arrows.some((a) => a.id === "a20002"), { arrows: restored.arrows.map((a) => a.id) });

  /* ── variant ── */
  at("variant");
  await click(await centre('[data-card="f20001"] .board-card-label'));
  const label = await centre('[data-card="f20001"] .board-card-label');
  await input("Input.dispatchMouseEvent", { type: "mousePressed", x: label.x, y: label.y, button: "right", buttons: 2, clickCount: 1 });
  await input("Input.dispatchMouseEvent", { type: "mouseReleased", x: label.x, y: label.y, button: "right", buttons: 0, clickCount: 1 });
  await until(() => press("Duplicate as variant", "[role=menuitem]"), 5_000, "Duplicate as variant");
  const variant = await until(async () => file().cards.find((c) => c.title === "Sign in B") ?? null, 8_000, "the variant").catch(() => null);
  row("Duplicate as variant writes Sign in B beside the original, naming it", !!variant && variant.of === "f20001" && variant.y === 0, variant);
  await undo();

  /* ── motion ── */
  at("motion");
  for (const rm of ["on", "off"]) {
    await ev(`(async () => { const s = ${STORE}; await s.getState().setReduceMotion(${js(rm)}); return true; })()`);
    await sleep(300);
    const was = file().sections.find((s) => s.id === "5ec002").x;
    await ev(`(() => { document.querySelector('.board-section[data-section="5ec002"]').focus(); return true; })()`);
    await key("ArrowRight", "ArrowRight", 39, 8);
    const now = await until(async () => { const x = file().sections.find((s) => s.id === "5ec002").x; return x !== was ? x : null; }, 6_000, "the nudge").catch(() => was);
    row(`with Reduce Motion ${rm}, the arrow keys move a chosen section`, now === was + 10, { was, now });
  }

  row("the renderer threw nothing", thrown.length === 0, thrown.slice(0, 6));
} catch (e) {
  row("the check ran to the end", false, `${step}: ${String(e?.stack ?? e).slice(0, 600)}`);
  if (app) await shot("failed-here").catch(() => {});
  console.log(`THROWN ${js(thrown.slice(0, 6))}`);
} finally {
  api?.close();
  await app?.stop();
}
const failed = rows.filter((r) => !r.pass).length;
console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
process.exit(process.exitCode ?? 0);
