/**
 * Live check for the Ask box on a board (Boards slice C5c), in the built app on a scratch home with the fake agent:
 *
 *   pnpm build && node apps/desktop/scripts/canvas-ask-live.mjs
 *
 * ask.board holds a note and a screen. Rows, with real pointer and key events:
 *   card       a click on the note opens the box under it; what is sent reaches one session, the one whose
 *              tab the board is in, and the box empties
 *   flip       with the note low in the pane the box goes above it, clear of the card's name and of the tool pill
 *   element    inside the screen, a picked heading gets the box under it, named for the element, and its ask
 *              reaches the same session
 *   keys       Escape closes the box and keeps the card chosen; Backspace typed in it removes no card
 *   none       with no session beside the board the box says so and offers a new one
 *   pictures   each of those in One light and Atomize dark, and Reduce Motion's box with no movement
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
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-canvas-ask-live"));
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
`;
const CARDS = [
  { id: "f10001", kind: "note", file: "cards/plan.md", title: "Plan", x: 40, y: 40, w: 320, h: 180 },
  { id: "f10002", kind: "screen", file: "cards/home.html", title: "Home", x: 420, y: 40, w: 320, h: 300 },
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
/** The start of an element of the screen's page on the window, at whatever zoom the board is at. */
async function inScreen(selector) {
  const frame = await rectOf('[data-card="f10002"] iframe');
  const width = await ev(`document.querySelector('[data-card="f10002"] iframe').offsetWidth`);
  const el = await inPage(`(() => { const r = document.querySelector(${js(selector)}).getBoundingClientRect(); return { x: r.left + Math.min(24, r.width / 2), y: r.top + r.height / 2 }; })()`);
  const k = frame.w / width;
  return { x: frame.x + el.x * k, y: frame.y + el.y * k };
}
/** The page has drawn, and answers the pointer: a click into a frame just drawn can miss. */
const screenDrawn = () => until(() => ev(`(() => { const el = document.querySelector('[data-card="f10002"]'); return !!el?.querySelector('iframe') && !el.querySelector('.board-screen[data-waking]'); })()`), 15_000, "the screen's page");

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

/** Wheels the board until a card's face is where `to` says it should be, along the axes it names. */
async function panCard(id, to) {
  const g = await rectOf(".board-ground");
  for (let i = 0; i < 6; i++) {
    const want = to(await rectOf(`[data-card="${id}"] .board-face`), g);
    const by = { deltaX: 0, deltaY: 0, ...want };
    if (Math.abs(by.deltaX) < 4 && Math.abs(by.deltaY) < 4) return;
    await input("Input.dispatchMouseEvent", { type: "mouseWheel", x: g.x + g.w / 2, y: g.y + g.h - 90, ...by });
    await sleep(400);
  }
}

/* ── The run ───────────────────────────────────────────────────────────────────────────────────── */

try {
  at("boot");
  app = await launchLiveApp({ name: "canvas-ask", inspect: true, args: UNTHROTTLED });
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  app.page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error" || p.type === "warning") console.log(`CONSOLE ${p.type} ${p.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 400)}`); });
  app.page.on("Runtime.exceptionThrown", (p) => thrown.push((p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).slice(0, 300)));
  await input("Emulation.setFocusEmulationEnabled", { enabled: true });
  await input("Emulation.setDeviceMetricsOverride", { width: 1800, height: 1000, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute('data-window-inactive');
    new MutationObserver(() => r.removeAttribute('data-window-inactive')).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);
  await setupLiveSpace(app.page, "Asking");
  await ev(`(async () => { const s = ${STORE}; s.setState({ onboardingSessionId: null }); await s.getState().setReduceMotion('off'); return true; })()`);
  await until(() => ev(`!!document.querySelector('.panel')`), 30_000, "the first pane");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const root = space.folderPath;
  const dir = path.join(root, "boards", "ask.board");
  fs.mkdirSync(path.join(dir, "cards"), { recursive: true });
  fs.writeFileSync(path.join(dir, "cards", "plan.md"), NOTE);
  fs.writeFileSync(path.join(dir, "cards", "home.html"), SCREEN);
  fs.writeFileSync(path.join(dir, "board.json"), JSON.stringify({ format: "realm-board/1", title: "ask", cards: CARDS }, null, 2) + "\n");
  const noteFile = path.join(dir, "cards", "plan.md"), screenFile = path.join(dir, "cards", "home.html");
  const read = (f) => fs.readFileSync(f, "utf8");
  for (const [k, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme" })) await api.call("settings.set", { key: k, value });
  await look("light");

  at("open the board");
  fs.writeFileSync(path.join(root, "readme.md"), "# Asking\n");
  const press = (label, scope) => ev(`(() => {
    const b = [...document.querySelectorAll(${js(scope)})].find((x) => (x.getAttribute('aria-label') ?? x.textContent.trim()) === ${js(label)} || x.textContent.trim().startsWith(${js(label)}));
    if (!b) return false; b.click(); return true; })()`);
  const openBoard = async () => {
    await api.call("documents.openPath", { spaceId: space.id, path: path.join(root, "readme.md") });
    await until(() => ev(`!!document.querySelector('.documents-pane')`), 20_000, "the documents pane");
    // The side panel as wide as the room allows.
    await ev(`(() => { document.querySelector('[aria-label="Side panel width"]')?.focus(); return true; })()`);
    await key("Home", "Home", 36);
    await sleep(500);
    await ev(`(() => { document.querySelector('.documents-home-tab button')?.click(); return true; })()`);
    await until(() => ev(`!!document.querySelector('.documents-pane section[aria-label="Folders"]')`), 15_000, "the home's folders");
    await until(() => press("boards", ".documents-pane [role=listitem] button"), 15_000, "the boards folder");
    await until(() => press("ask.board", ".documents-pane [role=listitem] button"), 15_000, "ask.board");
    await until(() => ev(`document.querySelectorAll('.board-card').length === 2 && !!document.querySelector('[data-card="f10001"] .md')`), 20_000, "the board's two cards");
  };
  await openBoard();
  /** The board at 100%, its cards down the pane's left, and the keyboard on it. */
  const settle = async () => {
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
  };
  await settle();

  /* ── card ── */
  at("card");
  const box = () => ev(`(() => { const b = document.querySelector('.board-ask'); if (!b) return null; const r = b.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height, above: b.hasAttribute('data-above'), target: b.querySelector('.board-ask-target')?.textContent ?? null,
      none: b.querySelector('.board-ask-none')?.textContent ?? null, said: b.querySelector('.board-ask-said')?.textContent ?? null,
      to: b.querySelector('.board-ask-send')?.getAttribute('aria-label') ?? null, field: b.querySelector('.board-ask-in')?.value ?? null,
      animation: getComputedStyle(b).animationName }; })()`);
  const tools = await rectOf(".board-tools");
  await click(await centre('[data-card="f10001"] .board-face'));
  const under = await until(box, 5_000, "the box").catch(() => null);
  const noteFace = await rectOf('[data-card="f10001"] .board-face');
  row("a click on a card opens the box under it, inside the pane", !!under && under.y >= noteFace.y + noteFace.h && !under.above && under.target === "Plan", { under, noteFace });
  row("beside the only session on screen, the box names it", /^Send to /.test(under?.to ?? "") && under.none === null, under);

  at("no session beside the board");
  await ev(`(async () => { const s = ${STORE}; const { items, closeFromLayout } = s.getState();
    for (const i of items) if (i.kind === 'session') await closeFromLayout(i.id); return true; })()`);
  await sleep(800);
  // A board in the session's own side panel goes with it: it is opened again, in a pane of its own.
  if (!(await ev(`!!document.querySelector('.board-ground')`))) await openBoard();
  await settle();
  await click(await centre('[data-card="f10001"] .board-face'));
  const alone = await until(async () => { const b = await box(); return b?.none ? b : null; }, 5_000, "the box with nobody to ask").catch(box);
  row("with no session beside the board the box says so and offers a new one",
    alone?.none === "Open this board beside a session to ask about it." && (await ev(`!!document.querySelector('.board-ask .btn-quiet')`)), alone);
  await pictures("c5c-no-session");

  at("a session beside the board");
  // A second session in the space, so an ask sent to the wrong one would be seen.
  await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Another session", permissionMode: "default" });
  // On the fake agent: the runner's Claude is signed out, and its session has a sign-in card and no prompter.
  await ev(`(() => { ${STORE}.setState({ lastAgentKind: 'fake' }); document.querySelector('.board-ask .btn-quiet').click(); return true; })()`);
  await until(() => ev(`!!document.querySelector('.composer-input') && !!document.querySelector('.board-ground')`), 20_000, "the new session with the board beside it");
  await until(() => ev(`document.querySelectorAll('.board-card').length === 2 && !!document.querySelector('[data-card="f10001"] .md')`), 20_000, "the board in the session's side panel");
  await sleep(800);
  await settle();
  await click(await centre('[data-card="f10001"] .board-face'));
  const beside = await until(async () => { const b = await box(); return b?.to ? b : null; }, 8_000, "the box with somebody to ask").catch(box);
  row("New session opens a session with the board beside it, and the box now has somebody to ask", !!beside?.to && beside.none === null && beside.target === "Plan", beside);
  if (beside?.to) {
    await pictures("c5c-card-below");
    const sessions = (await api.call("sessions.list", { spaceId: space.id }).catch(() => null)) ?? [];
    const ids = (Array.isArray(sessions) ? sessions : sessions.sessions ?? []).map((x) => x.id);
    const holding = async (text) => {
      const got = [];
      for (const id of ids) {
        const evs = (await api.call("sessions.events", { id, afterSeq: 0, limit: 2_000 })).map((e) => e.event);
        if (evs.some((e) => js(e).includes(text))) got.push(id);
      }
      return got;
    };
    await ev(`(() => { document.querySelector('.board-ask-in').focus(); return true; })()`);
    await typeText("Make the plan two lines");
    await enter();
    const sent = await until(async () => { const g = await holding("Make the plan two lines"); return g.length ? g : null; }, 15_000, "the ask in a session").catch(() => []);
    const after = await until(async () => { const b = await box(); return b?.said ? b : null; }, 8_000, "the box to say it was sent").catch(box);
    row("the ask reaches one session, the one whose tab the board is in, and the box empties",
      sent.length === 1 && after?.field === "" && /^Sent to /.test(after?.said ?? ""), { sent, sessions: ids.length, after });

    /* ── keys ── */
    at("keys");
    await ev(`(() => { document.querySelector('.board-ask-in').focus(); return true; })()`);
    await typeText("x");
    await key("Backspace", "Backspace", 8);
    await key("Backspace", "Backspace", 8);
    const kept = await ev(`document.querySelectorAll('.board-card').length`);
    await escape();
    const shut = await box();
    row("Backspace typed in the box removes no card, and Escape closes the box and keeps the card chosen",
      kept === 2 && shut === null && (await ev(`!!document.querySelector('.board-sel[data-sel="f10001"]')`)), { kept, shut });

    /* ── element ── */
    at("element");
    await screenDrawn();
    // The screen's page is a process of its own, and one takes no mouse past the edge of the window the runner really has.
    await panCard("f10002", (n, g) => ({ deltaX: n.x - (g.x + 24) }));
    await screenDrawn();
    const face = await rectOf('[data-card="f10002"] .board-face');
    await doubleClick({ x: face.x + 60, y: face.y + face.h / 2 });
    await until(async () => (await state()).using || null, 5_000, "inside the screen").catch(() => {});
    await screenDrawn();
    await pick(await inScreen("#title"));
    const onEl = await until(async () => { const b = await box(); return b?.target === "Heading" ? b : null; }, 6_000, "the box on the heading").catch(box);
    const elRect = await rectOf(".board-el[data-picked]");
    row("a picked element gets the box under it, named for the element", !!onEl && !!elRect && onEl.target === "Heading" && onEl.y >= elRect.y + elRect.h, { onEl, elRect });
    await pictures("c5c-element");
    await ev(`(() => { document.querySelector('.board-ask-in').focus(); return true; })()`);
    await typeText("Make the heading bolder");
    await enter();
    const sentEl = await until(async () => { const g = await holding("Make the heading bolder"); return g.length ? g : null; }, 15_000, "the element's ask").catch(() => []);
    row("the element's ask reaches the same one session", sentEl.length === 1 && sentEl[0] === sent[0], { sentEl, sent });
    await escape();
    await escape();
    await escape();
  }

  /* ── flip ── */
  at("flip");
  // The note low in the pane, so the box has no room under it before the tool pill.
  await panCard("f10001", (n, g) => ({ deltaX: n.x - (g.x + 44), deltaY: n.y + n.h - (g.y + g.h - 70) }));
  await click(await centre('[data-card="f10001"] .board-face'));
  const flipped = await until(box, 5_000, "the box above").catch(() => null);
  const lowFace = await rectOf('[data-card="f10001"] .board-face');
  const noteName = await rectOf('[data-card="f10001"] .board-card-label');
  const pill = await rectOf(".board-tools");
  row("with no room under the card the box goes above it, clear of the card's name and of the tool pill",
    !!flipped && flipped.above && flipped.y + flipped.h <= noteName.y && (flipped.y + flipped.h <= pill.y || flipped.x + flipped.w <= pill.x || flipped.x >= pill.x + pill.w),
    { flipped, lowFace, noteName, pill, tools });
  await pictures("c5c-card-above");

  /* ── reduce motion ── */
  at("reduce motion");
  await escape();
  await ev(`(async () => { const s = ${STORE}; await s.getState().setReduceMotion('on'); return true; })()`);
  await sleep(400);
  await click(await centre('[data-card="f10001"] .board-face'));
  const still = await until(box, 5_000, "the box under Reduce Motion").catch(() => null);
  row("under Reduce Motion the box appears without movement", !!still && still.animation === "none", still);
  await ev(`(async () => { const s = ${STORE}; await s.getState().setReduceMotion('off'); return true; })()`);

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
