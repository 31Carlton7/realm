/**
 * Live check for typing in place on a board (Boards slice C5b), in the built app on a scratch home:
 *
 *   pnpm build && node apps/desktop/scripts/canvas-typing-live.mjs
 *
 * typing.board holds a note and a screen. Rows, with real pointer and key events:
 *   note       a double-click opens the note's Markdown in the card, in its face, size and type, with
 *              nothing moving; what is typed is in the file after a pause; Escape leaves and the card
 *              draws the new text; ⌘Z puts the file back byte for byte
 *   screen     inside the screen, a double-click on the picked heading types in the page with the
 *              keyboard handed to it; Return saves that one change and gives the board the keyboard back;
 *              Escape puts the old text back and saves nothing; a paste of rich text comes in as plain
 *              words on one line; an element holding more than text says why in the column and is not typed in
 *   agent      the agent writes a card being typed in: nothing is written over it, the card says "The agent
 *              changed this card", Keep mine writes the person's text and ⌘Z gives the agent's back, Take
 *              theirs leaves the agent's and ⌘Z gives the person's back; a screen being typed in does not
 *              load again under the person
 *   pictures   a note open for typing, a text typed in a screen, and the choice on a card, in One light and
 *              Atomize dark
 *
 * The agent here is the test writing the card's file, as an agent's Edit tool does. No agent turn runs.
 * Rows and pictures go to LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-canvas-typing-live"));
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

const NOTE = "#### Launch plan\n\nShip the offline sync on 4 November.\n";
const SCREEN = `<!doctype html>
<style>body { margin: 0; font: 16px/1.4 system-ui, sans-serif; background: #fff; color: #111; } h1 { margin: 24px 24px 8px; font-size: 28px; } p { margin: 0 24px 12px; }</style>
<h1 id="title">Home</h1>
<p id="lede">Notes that wait for signal.</p>
<p id="mixed">Hello <b>there</b></p>
`;
const CARDS = [
  { id: "f10001", kind: "note", file: "cards/plan.md", title: "Plan", x: 40, y: 40, w: 320, h: 180 },
  { id: "f10002", kind: "screen", file: "cards/home.html", title: "Home", x: 40, y: 300, w: 320, h: 300 },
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
const META = 4;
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
const undo = async () => { await ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`); await key("z", "KeyZ", 90, META); };

const centre = (sel) => ev(`(() => { const r = document.querySelector(${js(sel)})?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`);
const rectOf = (sel) => ev(`(() => { const r = document.querySelector(${js(sel)})?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; })()`);

/** The screen's page, through its own debugger target: its frame is a process of its own. */
const frameSrc = () => ev(`document.querySelector('[data-card="f10002"] iframe')?.getAttribute('src') ?? null`);
let pageTarget = { src: null, conn: null };
async function inPage(expr) {
  const src = await frameSrc();
  if (!src) return null;
  if (pageTarget.src !== src) {
    pageTarget.conn?.close();
    const t = await until(async () => (await app.targets()).find((x) => x.type === "iframe" && x.url === src) ?? null, 10_000, "the screen's own target");
    pageTarget = { src, conn: await cdp(t.webSocketDebuggerUrl) };
  }
  return limit(pageTarget.conn.eval(expr), 10_000, `in the page: ${expr.slice(0, 60)}`);
}
/** Where an element of the screen's page is on the window, at whatever zoom the board is at. A page reloading after a save has no answer yet. */
const inScreen = (selector) => until(async () => {
  const el = await inPage(`(() => { const r = document.querySelector(${js(selector)})?.getBoundingClientRect(); return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`);
  const frame = await rectOf('[data-card="f10002"] iframe');
  if (!el || !frame) return null;
  const k = frame.w / await ev(`document.querySelector('[data-card="f10002"] iframe').offsetWidth`);
  return { x: frame.x + el.x * k, y: frame.y + el.y * k };
}, 15_000, `${selector} in the screen's page`);
/** The page has drawn, and answers the pointer: a click into a frame just drawn can miss. */
const screenDrawn = () => until(() => ev(`(() => { const el = document.querySelector('[data-card="f10002"]'); return !!el?.querySelector('iframe') && !el.querySelector('.board-screen[data-waking]'); })()`), 15_000, "the screen's page");
/** A save loads the screen's page again at a new address; pressed before that, the old page takes the press with it. */
const reloaded = async (before) => {
  await until(async () => { const now = await frameSrc(); return now && now !== before ? now : null; }, 15_000, "the page loaded again after the save");
  await screenDrawn();
};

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

const state = () => ev(`(() => {
  const q = (s) => document.querySelector(s);
  const field = q('.board-note-edit');
  return {
    field: field ? field.value : null,
    focused: document.activeElement === field ? "field" : document.activeElement?.classList.contains('board-ground') ? "board" : document.activeElement?.tagName === 'IFRAME' ? "frame" : document.activeElement?.tagName ?? null,
    note: q('[data-card="f10001"] .md')?.textContent ?? null,
    changed: q('.board-changed')?.textContent ?? null,
    refused: q('.board-refused')?.textContent ?? null,
    column: q('.board-inspector .dm-name')?.firstChild?.textContent ?? null,
    using: q('[data-card="f10002"]')?.dataset.using === 'true',
  };
})()`);

/** The height of the box the board draws around the picked element, in the window's own pixels. */
const pickedBox = () => ev(`document.querySelector('.board-el[data-picked]')?.getBoundingClientRect().height ?? null`);

/* ── The run ───────────────────────────────────────────────────────────────────────────────────── */

try {
  at("boot");
  app = await launchLiveApp({ name: "canvas-typing", inspect: true, args: UNTHROTTLED });
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  app.page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error" || p.type === "warning") console.log(`CONSOLE ${p.type} ${p.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 400)}`); });
  app.page.on("Runtime.exceptionThrown", (p) => thrown.push((p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).slice(0, 300)));
  await input("Emulation.setFocusEmulationEnabled", { enabled: true });
  await input("Emulation.setDeviceMetricsOverride", { width: 1800, height: 1000, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute('data-window-inactive');
    new MutationObserver(() => r.removeAttribute('data-window-inactive')).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);
  await setupLiveSpace(app.page, "Typing");
  await ev(`(async () => { const s = ${STORE}; s.setState({ onboardingSessionId: null }); await s.getState().setReduceMotion('off'); return true; })()`);
  await until(() => ev(`!!document.querySelector('.panel')`), 30_000, "the first pane");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const root = space.folderPath;
  const dir = path.join(root, "boards", "typing.board");
  fs.mkdirSync(path.join(dir, "cards"), { recursive: true });
  fs.writeFileSync(path.join(dir, "cards", "plan.md"), NOTE);
  fs.writeFileSync(path.join(dir, "cards", "home.html"), SCREEN);
  fs.writeFileSync(path.join(dir, "board.json"), JSON.stringify({ format: "realm-board/1", title: "typing", cards: CARDS }, null, 2) + "\n");
  const noteFile = path.join(dir, "cards", "plan.md"), screenFile = path.join(dir, "cards", "home.html");
  const read = (f) => fs.readFileSync(f, "utf8");
  for (const [k, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme" })) await api.call("settings.set", { key: k, value });
  await look("light");

  at("open the board");
  fs.writeFileSync(path.join(root, "readme.md"), "# Typing\n");
  await api.call("documents.openPath", { spaceId: space.id, path: path.join(root, "readme.md") });
  await until(() => ev(`!!document.querySelector('.documents-pane')`), 20_000, "the documents pane");
  // The side panel as wide as the room allows.
  await ev(`(() => { document.querySelector('[aria-label="Side panel width"]')?.focus(); return true; })()`);
  await key("Home", "Home", 36);
  await sleep(500);
  const press = (label, scope) => ev(`(() => {
    const b = [...document.querySelectorAll(${js(scope)})].find((x) => (x.getAttribute('aria-label') ?? x.textContent.trim()) === ${js(label)} || x.textContent.trim().startsWith(${js(label)}));
    if (!b) return false; b.click(); return true; })()`);
  await ev(`(() => { document.querySelector('.documents-home-tab button')?.click(); return true; })()`);
  await until(() => ev(`!!document.querySelector('.documents-pane section[aria-label="Folders"]')`), 15_000, "the home's folders");
  await until(() => press("boards", ".documents-pane [role=listitem] button"), 15_000, "the boards folder");
  await until(() => press("typing.board", ".documents-pane [role=listitem] button"), 15_000, "typing.board");
  await until(() => ev(`document.querySelectorAll('.board-card').length === 2 && !!document.querySelector('[data-card="f10001"] .md')`), 20_000, "the board's two cards");
  // At 100%, where a board point is a window point.
  await ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`);
  await key("0", "Digit0", 48);
  await sleep(500);
  // Both cards down the pane's left, clear of the inspector column on its right, with room under each for the choice.
  const middle = await centre(".board-ground");
  for (let i = 0; i < 6; i++) {
    const g = await rectOf(".board-ground"), n = await rectOf('[data-card="f10001"] .board-face');
    const dx = n.x - (g.x + 40), dy = n.y - (g.y + 80);
    if (Math.abs(dx) < 2 && Math.abs(dy) < 2) break;
    await input("Input.dispatchMouseEvent", { type: "mouseWheel", x: middle.x, y: middle.y, deltaX: dx, deltaY: dy });
    await sleep(400);
  }

  /* ── note ── */
  at("note");
  const faceBefore = await rectOf('[data-card="f10001"] .board-face');
  const typeBefore = await ev(`(() => { const s = getComputedStyle(document.querySelector('[data-card="f10001"] .board-note')); return { size: s.fontSize, line: s.lineHeight, family: s.fontFamily }; })()`);
  await doubleClick(await centre('[data-card="f10001"] .board-face'));
  const opened = await until(async () => { const s = await state(); return s.field !== null ? s : null; }, 5_000, "the note's field").catch(state);
  const faceOpen = await rectOf('[data-card="f10001"] .board-face');
  const typeOpen = await ev(`(() => { const s = getComputedStyle(document.querySelector('.board-note-edit')); return { size: s.fontSize, line: s.lineHeight, family: s.fontFamily }; })()`).catch(() => null);
  row("a double-click opens the note's Markdown in its card, with the keyboard in it", opened.field === NOTE && opened.focused === "field", opened);
  row("…in the note's own face, size and type, with nothing moving", js(faceBefore) === js(faceOpen) && js(typeBefore) === js(typeOpen), { faceBefore, faceOpen, typeBefore, typeOpen });
  await pictures("c5b-note-typing");

  await typeText("Pitch the App Store feature by 27 Oct.");
  const typed = NOTE + "Pitch the App Store feature by 27 Oct.";
  const typedAt = Date.now();
  const savedTyping = await until(async () => (read(noteFile) === typed ? true : null), 5_000, "the note saved as typed").catch(() => false);
  console.log(`TIMING note saved ${savedTyping} after ${Date.now() - typedAt} ms; field ${js((await state()).field)}`);
  row("what is typed is in the note's file a pause after the last key, with the field still open", savedTyping && (await state()).field === typed, { file: read(noteFile) });
  await escape();
  const left = await until(async () => { const s = await state(); return s.field === null ? s : null; }, 5_000, "the note left").catch(state);
  row("Escape leaves the note, the card draws the new text and the board has the keyboard",
    left.field === null && /27 Oct/.test(left.note ?? "") && left.focused === "board" && read(noteFile) === typed, left);
  await undo();
  const undone = await until(async () => (read(noteFile) === NOTE ? true : null), 5_000, "the note undone").catch(() => false);
  row("⌘Z puts the note's file back byte for byte", undone, { file: read(noteFile) });

  at("agent changes a note being typed in");
  await doubleClick(await centre('[data-card="f10001"] .board-face'));
  await until(async () => ((await state()).field !== null ? true : null), 5_000, "the note's field again");
  await typeText("Mine.");
  const mine = NOTE + "Mine.";
  const theirs = "#### Launch plan\n\nThe agent moved the launch to 11 November.\n";
  fs.writeFileSync(noteFile, theirs);
  const told = await until(async () => { const s = await state(); return s.changed ? s : null; }, 6_000, "the choice on the note").catch(state);
  await sleep(1500);
  row("the agent's write to a note being typed in is not written over, and the card says so",
    /The agent changed this card/.test(told.changed ?? "") && read(noteFile) === theirs && (await state()).field === mine, { told, file: read(noteFile) });
  const choices = await ev(`(() => { const [a, b] = [...document.querySelectorAll('.board-changed button')].map((x) => x.getBoundingClientRect());
    const bar = document.querySelector('.board-changed').getBoundingClientRect(), icon = document.querySelector('.board-changed > svg').getBoundingClientRect();
    return { oneLine: a.top === b.top, fromEnd: bar.right - b.right, fromFoot: bar.bottom - b.bottom, fromStart: icon.left - bar.left }; })()`);
  row("both choices sit on one line, as far from the bar's end and foot as its icon is from the start",
    choices.oneLine && Math.abs(choices.fromEnd - choices.fromStart) <= 1 && Math.abs(choices.fromFoot - choices.fromStart) <= 1, choices);
  await pictures("c5b-note-changed");
  await ev(`(() => { [...document.querySelectorAll('.board-changed button')].find((b) => b.textContent === 'Keep mine').click(); return true; })()`);
  const kept = await until(async () => (read(noteFile) === mine ? true : null), 5_000, "Keep mine written").catch(() => false);
  row("Keep mine writes the person's text over the agent's, and the field keeps the keyboard", kept && !(await state()).changed && (await state()).focused === "field", { file: read(noteFile), state: await state() });
  await escape();
  await until(async () => ((await state()).field === null ? true : null), 5_000, "the note left");
  await undo();
  const theirsBack = await until(async () => (read(noteFile) === theirs ? true : null), 5_000, "the agent's text back").catch(() => false);
  row("⌘Z after Keep mine gives the agent's text back", theirsBack, { file: read(noteFile) });

  await doubleClick(await centre('[data-card="f10001"] .board-face'));
  await until(async () => ((await state()).field !== null ? true : null), 5_000, "the note's field a third time");
  await typeText("Again.");
  const mine2 = theirs + "Again.";
  const theirs2 = "#### Launch plan\n\nThe agent's second version.\n";
  fs.writeFileSync(noteFile, theirs2);
  await until(async () => ((await state()).changed ? true : null), 6_000, "the choice again");
  const beforeTaking = (await state()).field;
  await ev(`(() => { [...document.querySelectorAll('.board-changed button')].find((b) => b.textContent === 'Take theirs').click(); return true; })()`);
  const took = await until(async () => { const s = await state(); return !s.changed ? s : null; }, 5_000, "Take theirs").catch(state);
  row("Take theirs leaves the agent's text in the file and puts it in the field", took.field === theirs2 && read(noteFile) === theirs2, { took, file: read(noteFile) });
  await escape();
  await until(async () => ((await state()).field === null ? true : null), 5_000, "the note left");
  await undo();
  const keyboardAt = (await state()).focused;
  const toasts = new Set();
  const mineBack = await until(async () => {
    for (const t of await ev(`[...document.querySelectorAll('.toast-text')].map((t) => t.textContent)`)) toasts.add(t);
    return read(noteFile) === mine2 ? true : null;
  }, 5_000, "the person's text back").catch(() => false);
  row("⌘Z after Take theirs gives the person's text back", mineBack,
    { file: read(noteFile), beforeTaking, keyboardAt, toasts: [...toasts] });

  /* ── screen ── */
  at("screen");
  await screenDrawn();
  const heading = await inScreen("#title");
  await doubleClick(heading);
  await until(async () => ((await state()).using ? true : null), 5_000, "inside the screen");
  await pick(heading);
  await until(async () => ((await state()).column ? true : null), 5_000, "the heading picked");
  // The board has the keyboard before the double-click, as it does after any pick.
  await ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`);
  await doubleClick(heading);
  const editing = await until(async () => {
    const page = await inPage(`(() => { const el = document.querySelector('#title'); return { editable: el.getAttribute('contenteditable'), focused: document.activeElement === el }; })()`);
    return page?.editable ? { ...page, board: (await state()).focused } : null;
  }, 6_000, "the heading open for typing").catch(async () => ({ editable: null, board: (await state()).focused }));
  // The page's own focus: on Linux the window reads its board as focused while an out-of-process frame has the keys.
  row("a double-click on the picked heading types in the page, the board having handed it the keyboard",
    editing.editable === "plaintext-only" && editing.focused && editing.board !== "INPUT", editing);
  await typeText("Welcome");
  const ring = await inPage(`getComputedStyle(document.querySelector('#title')).outlineStyle`);
  row("the board's box is the only ring around the text being typed", ring === "none", { ring });
  await pictures("c5b-screen-typing");
  const homeSrc = await frameSrc();
  await enter();
  const withTitle = SCREEN.replace(">Home<", ">Welcome<");
  const saved = await until(async () => (read(screenFile) === withTitle ? true : null), 6_000, "the heading saved").catch(() => false);
  const afterReturn = await state();
  row("Return saves that one change into the card's file, and the board has the keyboard back", saved && afterReturn.focused === "board", { file: read(screenFile).match(/<h1[^>]*>[^<]*<\/h1>/)?.[0], afterReturn });

  at("Escape in the page");
  await reloaded(homeSrc);
  const heading2 = await inScreen("#title");
  await inPage(`(() => { window.__presses = []; for (const t of ["pointerdown", "pointerup", "mousedown", "mouseup", "click"]) document.body.addEventListener(t, () => __presses.push(t)); return true; })()`);
  await ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`);
  await pick(heading2);
  await sleep(300);
  const presses = await inPage(`window.__presses`);
  row("a press that picks an element never reaches the page under it", Array.isArray(presses) && presses.length === 0 && (await state()).column !== null, { presses });
  await doubleClick(heading2);
  await until(async () => ((await inPage(`document.querySelector('#title').getAttribute('contenteditable')`)) ? true : null), 6_000, "the heading open again");
  const oneLine = await pickedBox();
  await typeText("Notes that wait for a signal and then send themselves");
  const wrapped = await until(async () => { const h = await pickedBox(); return h > oneLine * 1.5 ? h : null; }, 4_000, "the box around the wrapped text").catch(pickedBox);
  row("the box grows with a text that wraps as it is typed", wrapped > oneLine * 1.5, { oneLine, wrapped });
  await escape();
  await sleep(1000);
  const afterEscape = await inPage(`(() => { const el = document.querySelector('#title'); return { text: el.textContent, editable: el.getAttribute('contenteditable') }; })()`);
  const stillIn = await state();
  const boxBack = await until(async () => ((await pickedBox()) === oneLine ? true : null), 4_000, "the box back on one line").catch(() => false);
  row("Escape in the page puts the old text back, saves nothing, and leaves the element picked",
    afterEscape?.text === "Welcome" && afterEscape.editable === null && read(screenFile) === withTitle && stillIn.using && stillIn.column !== null && boxBack, { afterEscape, stillIn, boxBack });

  at("paste");
  await ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`);
  await doubleClick(await inScreen("#title"));
  await until(async () => ((await inPage(`document.querySelector('#title').getAttribute('contenteditable')`)) ? true : null), 6_000, "the heading open for a paste");
  await limit(app.main.eval(`(() => { require("electron").clipboard.write({ text: "Bold\\nwords", html: "<b>Bold</b><br>words" }); return true; })()`), 10_000, "the clipboard");
  // A Mac's ⌘V is the Edit menu's Paste, which goes to the window's focused frame, as this does.
  const { targetInfo } = await input("Target.getTargetInfo", {});
  await limit(app.main.eval(`(() => { require("electron").webContents.fromDevToolsTargetId(${js(targetInfo.targetId)}).paste(); return true; })()`), 10_000, "the menu's paste");
  const heldNow = () => inPage(`(() => { const el = document.querySelector('#title'); return { html: el.innerHTML, text: el.textContent }; })()`);
  const pastedIn = (ms) => until(async () => { const p = await heldNow(); return p && p.text !== "Welcome" ? p : null; }, ms, "the paste");
  let how = "the Edit menu's paste";
  let pasted = await pastedIn(2_500).catch(() => null);
  if (!pasted) {
    // A runner with no system clipboard: the same rich clipboard, handed to the page as the paste event a person's ⌘V raises.
    how = "a paste event raised in the page";
    await inPage(`(() => { const el = document.querySelector('#title'), dt = new DataTransfer();
      dt.setData('text/plain', 'Bold\\nwords'); dt.setData('text/html', '<b>Bold</b><br>words');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); return true; })()`);
    pasted = await pastedIn(4_000).catch(heldNow);
  }
  row("a paste of rich text comes in as plain words on one line", pasted?.html === "Bold words" && pasted.text === "Bold words", { ...pasted, how });
  const welcomeSrc = await frameSrc();
  await enter();
  const pastedSaved = await until(async () => (read(screenFile) === SCREEN.replace(">Home<", ">Bold words<") ? true : null), 6_000, "the paste saved").catch(() => false);
  row("…and is saved as that plain text", pastedSaved, { file: read(screenFile).match(/<h1[^>]*>[^<]*<\/h1>/)?.[0] });

  at("refused");
  await reloaded(welcomeSrc);
  const mixed = await inScreen("#mixed");
  const next = await inScreen("#lede");
  const covered = await ev(`${js([next, mixed])}.map((p) => !!document.elementFromPoint(p.x, p.y)?.closest('.board-ask'))`);
  row("once the heading has been typed in, the Ask box is not over the lines under it", covered.every((c) => !c), { covered });
  await ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`);
  await pick(mixed);
  await until(async () => ((await state()).column ? true : null), 5_000, "the paragraph picked");
  await ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`);
  await doubleClick(mixed);
  const refusal = await until(async () => { const s = await state(); return s.refused ? s : null; }, 5_000, "the refusal").catch(state);
  const mixedOpen = await inPage(`document.querySelector('#mixed').getAttribute('contenteditable')`);
  row("an element holding more than text says why in the column, once, and is not typed in",
    refusal.refused === "This element holds more than text; ask the agent to change it." && mixedOpen === null &&
      (await ev(`document.querySelectorAll('.board-refused').length`)) === 1, { refused: refusal.refused, mixedOpen });

  at("agent changes a screen being typed in");
  const lede = await inScreen("#lede");
  await ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`);
  await pick(lede);
  await until(async () => ((await state()).column ? true : null), 5_000, "the lede picked");
  await ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`);
  await doubleClick(lede);
  await until(async () => ((await inPage(`document.querySelector('#lede').getAttribute('contenteditable')`)) ? true : null), 6_000, "the lede open for typing");
  await typeText("Mine.");
  const src = await frameSrc();
  const base = read(screenFile);
  const theirsPage = base.replace("Notes that wait for signal.", "The agent wrote this line.");
  fs.writeFileSync(screenFile, theirsPage);
  await sleep(2000);
  const under = await inPage(`(() => { const el = document.querySelector('#lede'); return { text: el.textContent, editable: el.getAttribute('contenteditable') }; })()`);
  row("a screen being typed in does not load again under the person when the agent writes it",
    (await frameSrc()) === src && under?.text === "Mine." && under.editable === "plaintext-only", { under, same: (await frameSrc()) === src });
  await enter();
  const screenTold = await until(async () => { const s = await state(); return s.changed ? s : null; }, 6_000, "the choice on the screen").catch(state);
  row("the person's text is not written over the agent's, and the card says so",
    /The agent changed this card/.test(screenTold.changed ?? "") && read(screenFile) === theirsPage, { changed: screenTold.changed, lede: read(screenFile).match(/<p id="lede">[^<]*<\/p>/)?.[0] });
  await screenDrawn();
  await pictures("c5b-screen-changed");
  await ev(`(() => { [...document.querySelectorAll('.board-changed button')].find((b) => b.textContent === 'Keep mine').click(); return true; })()`);
  const keptPage = theirsPage.replace("The agent wrote this line.", "Mine.");
  const screenKept = await until(async () => (read(screenFile) === keptPage ? true : null), 6_000, "Keep mine on the screen").catch(() => false);
  row("Keep mine writes only that element's text over the agent's", screenKept && !(await state()).changed, { lede: read(screenFile).match(/<p id="lede">[^<]*<\/p>/)?.[0] });
  await undo();
  const screenBack = await until(async () => (read(screenFile) === theirsPage ? true : null), 6_000, "the agent's line back").catch(() => false);
  row("⌘Z after Keep mine gives the agent's line back, byte for byte", screenBack, { lede: read(screenFile).match(/<p id="lede">[^<]*<\/p>/)?.[0] });

  row("the renderer threw nothing", thrown.length === 0, thrown.slice(0, 6));
} catch (e) {
  row("the check ran to the end", false, `${step}: ${String(e?.stack ?? e).slice(0, 600)}`);
  if (app) await shot("failed-here").catch(() => {});
  console.log(`THROWN ${js(thrown.slice(0, 6))}`);
  if (app) console.log(`LISTED ${js(await ev(`[...document.querySelectorAll('.documents-pane [role=listitem]')].map((x) => x.textContent.trim().slice(0, 40))`).catch(() => null))}`);
} finally {
  pageTarget.conn?.close();
  api?.close();
  await app?.stop();
}
const failed = rows.filter((r) => !r.pass).length;
console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
process.exit(process.exitCode ?? 0);
