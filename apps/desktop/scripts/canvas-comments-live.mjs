/**
 * Live check for comments on a board (Boards slice C7), in the built app on a scratch home with the fake agent:
 *
 *   pnpm build && node apps/desktop/scripts/canvas-comments-live.mjs
 *
 * comments.board holds a note and a screen, and one thread the person left on the screen's button. Rows, with
 * real pointer and key events:
 *   scroll     the seeded thread's pin stays on its button as the screen's page scrolls
 *   card       C, then a press on the note, opens the box; Return leaves a pin on the note's corner
 *   element    a picked heading in the screen, then C, leaves a pin on the heading's corner
 *   agent      the fake agent answers the seeded thread through comment_reply; the pin and the list get a dot,
 *              signed by the agent, and opening the thread clears it
 *   ask        the open thread's box is clear of the button it is on, and Ask puts the thread in the prompter unsent
 *   gather     zoomed out, the screen's two pins gather into one count, and pressing it zooms closer
 *   gone       the heading taken out of the screen's file: its pin goes to the card's corner and its thread says so
 *   resolve    Resolve takes the pin off the board and lists it under Resolved; ⌘Z brings it back
 *   pictures   at rest, a thread open, gathered, and the list, in One light and Atomize dark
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
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-canvas-comments-live"));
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
const SCREEN = (heading) => `<!doctype html>
<style>body { margin: 0; font: 16px/1.4 system-ui, sans-serif; background: #fff; color: #111; } h1 { margin: 24px 24px 8px; font-size: 28px; }
p { margin: 0 24px 16px; } button { margin: 160px 24px 0; padding: 12px 20px; font: inherit; border: 0; border-radius: 12px; background: #111; color: #fff; }</style>
${heading ? '<h1 id="title">Home</h1>' : ""}
<p id="lede">Notes that wait for signal.</p>
<button id="record">Tap to record</button>
`;
const CARDS = [
  { id: "f20001", kind: "note", file: "cards/plan.md", title: "Plan", x: 40, y: 40, w: 320, h: 180 },
  { id: "f20002", kind: "screen", file: "cards/home.html", title: "Home", x: 420, y: 40, w: 320, h: 400 },
];
/** The thread the fake agent's scripted turn answers (apps/server/src/app.ts names it). */
const SEEDED = { id: "c0ffee01", card: "f20002", at: { selector: "#record", x: 200, y: 220 }, resolved: false,
  messages: [{ by: "you", at: Date.now() - 3_600_000, id: "a1b2c3", text: "Should this say hold, since it records while pressed?" }] };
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
const frameSrc = () => ev(`document.querySelector('[data-card="f20002"] iframe')?.getAttribute('src') ?? null`);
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
  const frame = await rectOf('[data-card="f20002"] iframe');
  const width = await ev(`document.querySelector('[data-card="f20002"] iframe').offsetWidth`);
  const el = await inPage(`(() => { const r = document.querySelector(${js(selector)}).getBoundingClientRect(); return { x: r.left + Math.min(24, r.width / 2), y: r.top + r.height / 2, top: r.top, right: r.right }; })()`);
  const k = frame.w / width;
  return { x: frame.x + el.x * k, y: frame.y + el.y * k, top: frame.y + el.top * k, right: frame.x + el.right * k, scale: k };
}
/** The page has drawn, and answers the pointer: a click into a frame just drawn can miss. */
const screenDrawn = () => until(() => ev(`(() => { const el = document.querySelector('[data-card="f20002"]'); return !!el?.querySelector('iframe') && !el.querySelector('.board-screen[data-waking]'); })()`), 15_000, "the screen's page");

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

const pins = () => ev(`[...document.querySelectorAll('.board-pin:not([data-draft])')].map((p) => { const r = p.getBoundingClientRect();
  return { thread: p.dataset.thread ?? null, gathered: p.hasAttribute('data-gathered'), unread: p.hasAttribute('data-unread'), gone: p.hasAttribute('data-gone'),
    label: p.getAttribute('aria-label'), x: r.left, y: r.top, w: r.width, h: r.height }; })`);
const pinOn = async (thread) => (await pins()).find((p) => p.thread === thread) ?? null;
const listButton = () => ev(`document.querySelector('.board-comments-count')?.getAttribute('aria-label') ?? null`);
const thread = () => ev(`(() => { const t = document.querySelector('.board-thread'); if (!t) return null;
  return { name: t.getAttribute('aria-label'), gone: t.querySelector('.board-thread-gone')?.textContent ?? null,
    who: [...t.querySelectorAll('.board-thread-who b')].map((b) => b.textContent), words: [...t.querySelectorAll('.board-thread-text')].map((b) => b.textContent) }; })()`);

try {
  at("boot");
  app = await launchLiveApp({ name: "canvas-comments", inspect: true, args: UNTHROTTLED });
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  app.page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error" || p.type === "warning") console.log(`CONSOLE ${p.type} ${p.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 400)}`); });
  app.page.on("Runtime.exceptionThrown", (p) => thrown.push((p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).slice(0, 300)));
  await input("Emulation.setFocusEmulationEnabled", { enabled: true });
  await input("Emulation.setDeviceMetricsOverride", { width: 1800, height: 1000, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute('data-window-inactive');
    new MutationObserver(() => r.removeAttribute('data-window-inactive')).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);
  await setupLiveSpace(app.page, "Commenting");
  await ev(`(async () => { const s = ${STORE}; s.setState({ onboardingSessionId: null }); await s.getState().setReduceMotion('off'); return true; })()`);
  await until(() => ev(`!!document.querySelector('.panel')`), 30_000, "the first pane");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const root = space.folderPath;
  const dir = path.join(root, "boards", "comments.board");
  fs.mkdirSync(path.join(dir, "cards"), { recursive: true });
  fs.writeFileSync(path.join(dir, "cards", "plan.md"), NOTE);
  const screenFile = path.join(dir, "cards", "home.html");
  fs.writeFileSync(screenFile, SCREEN(true));
  fs.writeFileSync(path.join(dir, "board.json"), JSON.stringify({ format: "realm-board/1", title: "comments", cards: CARDS }, null, 2) + "\n");
  const commentsFile = path.join(dir, "comments.json");
  fs.writeFileSync(commentsFile, JSON.stringify({ threads: [SEEDED], removed: [] }, null, 2) + "\n");
  const comments = () => JSON.parse(fs.readFileSync(commentsFile, "utf8"));
  for (const [k, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme" })) await api.call("settings.set", { key: k, value });
  await look("light");

  at("a session with the board beside it");
  // The fake agent: the runner's Claude is signed out. Its session is the one Ask fills, and the one that answers.
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Comments", permissionMode: "default" });
  fs.writeFileSync(path.join(root, "readme.md"), "# Commenting\n");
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
  await until(() => press("comments.board", ".documents-pane [role=listitem] button"), 15_000, "comments.board");
  await until(() => ev(`document.querySelectorAll('.board-card').length === 2 && !!document.querySelector('[data-card="f20001"] .md')`), 20_000, "the board's two cards");
  const settle = async () => {
    await ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`);
    await key("0", "Digit0", 48);
    await sleep(500);
    await panCard("f20001", (n, g) => ({ deltaX: n.x - (g.x + 40), deltaY: n.y - (g.y + 80) }));
  };
  await settle();
  await screenDrawn();
  const seededPin = await until(() => pinOn("c0ffee01"), 10_000, "the seeded pin").catch(() => null);
  const button = await inScreen("#record").catch(() => null);
  row("the seeded thread's pin sits at its button's corner, on the screen", !!seededPin && !!button && Math.abs(seededPin.y + seededPin.h / 2 - button.top) < 32, { seededPin, button });

  at("scroll");
  await inPage(`(() => { document.body.style.paddingBottom = "600px"; scrollTo(0, 80); return true; })()`);
  const onButton = async () => {
    const p = await pinOn("c0ffee01"), b = await inScreen("#record");
    return { moved: p ? seededPin.y - p.y : null, off: p ? Math.abs(p.y + p.h / 2 - b.top) : null };
  };
  const scrolled = await until(async () => { const s = await onButton(); return s.moved > 20 && s.off < 32 ? s : null; }, 5_000, "the pin to follow the scroll").catch(onButton);
  row("the pin follows its button as the screen's page scrolls", scrolled.moved > 20 && scrolled.off < 32, scrolled);
  await inPage(`(() => { scrollTo(0, 0); document.body.style.paddingBottom = ""; return true; })()`);
  await until(async () => Math.abs((await onButton()).moved) < 2 || null, 5_000, "the pin back at rest").catch(() => {});

  /* ── card ── */
  at("card");
  const ground = () => ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`);
  await ground();
  await key("c", "KeyC", 67);
  const tool = await ev(`document.querySelector('.board-tools [aria-label="Comment"]')?.getAttribute('aria-pressed')`);
  const note = await rectOf('[data-card="f20001"] .board-face');
  await click({ x: note.x + note.w - 40, y: note.y + 40 });
  const boxOpen = await until(() => ev(`document.activeElement?.classList.contains('board-comment-in') || null`), 5_000, "the new comment box").catch(() => false);
  await typeText("Is the 4th still right?");
  await key("Enter", "Enter", 13, 8, { text: "\r" });
  const shifted = await ev(`document.querySelector('.board-comment-new .board-comment-in')?.value ?? null`);
  await enter();
  const onCard = await until(async () => comments().threads.find((t) => t.card === "f20001") ?? null, 8_000, "the note's thread").catch(() => null);
  const cardPin = onCard ? await until(() => pinOn(onCard.id), 5_000, "the note's pin").catch(() => null) : null;
  const name = await rectOf('[data-card="f20001"] .board-card-label');
  row("C, then a press on the note, opens the box; Shift+Return is a new line, Return leaves a pin",
    tool === "true" && boxOpen === true && shifted === "Is the 4th still right?\n" && onCard?.messages[0]?.by === "you" && !!cardPin, { tool, boxOpen, shifted, onCard });
  row("the note's pin is on the card's corner and clear of its name", !!cardPin && !!name && cardPin.x + cardPin.w > note.x + note.w - 48
    && (cardPin.y >= name.y + name.h || cardPin.x >= name.x + name.w), { cardPin, note, name });
  await ground();
  await key("c", "KeyC", 67);
  await click({ x: note.x + 40, y: note.y + note.h - 30 });
  await until(() => ev(`document.activeElement?.classList.contains('board-comment-in') || null`), 5_000, "a second box").catch(() => {});
  await typeText("never sent");
  await escape();
  const left = await ev(`!!document.querySelector('.board-comment-new')`);
  row("Escape leaves nothing behind", !left && comments().threads.length === 2, { left, threads: comments().threads.length });

  /* ── element ── */
  at("element");
  const face = await rectOf('[data-card="f20002"] .board-face');
  await doubleClick({ x: face.x + 60, y: face.y + face.h / 2 });
  await sleep(600);
  await screenDrawn();
  await pick(await inScreen("#title"));
  await until(() => ev(`!!document.querySelector('.board-el[data-picked]') || null`), 6_000, "the picked heading").catch(() => {});
  await ground();
  await key("c", "KeyC", 67);
  await until(() => ev(`document.activeElement?.classList.contains('board-comment-in') || null`), 5_000, "the element's box").catch(() => {});
  await typeText("Bigger, and in the brand colour");
  await enter();
  const onEl = await until(async () => comments().threads.find((t) => t.at?.selector && t.id !== "c0ffee01") ?? null, 8_000, "the heading's thread").catch(() => null);
  const title = await inScreen("#title").catch(() => null);
  const elPin = onEl ? await until(() => pinOn(onEl.id), 5_000, "the heading's pin").catch(() => null) : null;
  row("a picked heading, then C, leaves a thread on that element, its pin beside the heading", !!onEl && /title|h1/.test(onEl.at.selector) && !!elPin && !!title
    && Math.abs(elPin.y + elPin.h / 2 - title.top) < 32, { at: onEl?.at, elPin, title });
  await escape();
  await escape();
  await settle();
  // Nothing chosen, so the Ask box from the pick is closed: a press on empty ground below the cards.
  const empty = await rectOf(".board-ground");
  await click({ x: empty.x + 200, y: empty.y + empty.h - 160 });
  await until(async () => !(await ev(`!!document.querySelector('.board-ask')`)) || null, 5_000, "the Ask box to close").catch(() => {});
  await pictures("c7-at-rest");

  /* ── agent ── */
  at("agent");
  await api.call("sessions.send", { id: session.id, text: "answer the board comment" });
  const answered = await until(async () => { const t = comments().threads.find((x) => x.id === "c0ffee01"); return t?.messages.length === 2 ? t : null; }, 20_000, "the agent's answer").catch(() => null);
  const dotted = await until(async () => { const p = await pinOn("c0ffee01"); return p?.unread ? p : null; }, 8_000, "the dot").catch(() => pinOn("c0ffee01"));
  const bar = await listButton();
  row("the agent answers through comment_reply, signed by the server as the agent", answered?.messages[1]?.by === "Fake agent", answered?.messages);
  row("its answer puts a dot on the pin and on the list's button", !!dotted?.unread && /with new answers/.test(bar ?? ""), { dotted, bar });
  await click({ x: dotted.x + dotted.w / 2, y: dotted.y + dotted.h / 2 });
  const opened = await until(thread, 5_000, "the thread").catch(() => null);
  const cleared = await pinOn("c0ffee01");
  const kept = await ev(`localStorage.getItem('realm.boards.comments-seen')`);
  row("opening the thread shows both messages and clears the dot, kept on this Mac", opened?.who.join() === "You,Fake agent" && !cleared?.unread
    && (kept ?? "").includes("c0ffee01") && !fs.readFileSync(path.join(dir, "board.json"), "utf8").includes("seen"), { opened, cleared, kept });
  await pictures("c7-thread-open");
  const talk = await rectOf(".board-thread");
  const about = await inScreen("#record");
  const height = (await inPage(`document.querySelector("#record").getBoundingClientRect().height`)) * about.scale;
  row("the open thread's box is clear of the button it is on", talk.y >= about.top + height || talk.y + talk.h <= about.top || talk.x >= about.right || talk.x + talk.w <= about.x, { talk, about, height });
  const prompter = () => ev(`(() => { const e = document.querySelector('.composer-input'); return e ? e.value ?? e.innerText : null; })()`);
  await ev(`(() => { [...document.querySelectorAll('.board-thread button')].find((b) => b.textContent.startsWith('Ask ')).click(); return true; })()`);
  const asked = await until(async () => { const t = await prompter(); return t?.includes("Should this say hold") ? t : null; }, 5_000, "the thread in the prompter").catch(prompter);
  row("Ask puts the thread in the prompter beside the board, unsent", !!asked?.includes("comments.board") && asked.includes("Should this say hold"), asked);
  await escape();

  /* ── list ── */
  at("list");
  await ev(`(() => { document.querySelector('.board-comments-count').click(); return true; })()`);
  const list = await until(() => ev(`(() => { const a = document.querySelector('aside.board-comments'); return a ? [...a.querySelectorAll('.board-comment-row-card')].map((x) => x.textContent) : null; })()`), 5_000, "the list").catch(() => null);
  row("the list in the column names each open thread's card", list?.length === 3, list);
  await pictures("c7-list");
  await ev(`(() => { document.querySelector('.board-comments-count').click(); return true; })()`);

  /* ── gather ── */
  at("gather");
  await ground();
  const middle = await centre(".board-ground");
  let gathered = null;
  for (let i = 0; i < 14 && !gathered; i++) {
    await input("Input.dispatchMouseEvent", { type: "mouseWheel", x: middle.x, y: middle.y, deltaX: 0, deltaY: 60, modifiers: 2 });
    await sleep(250);
    gathered = (await pins()).find((p) => p.gathered) ?? null;
  }
  row("zoomed out, close pins gather into one with their count", !!gathered && /^[23] comments/.test(gathered.label ?? ""), gathered);
  if (gathered) {
    await pictures("c7-gathered");
    const scale = () => ev(`document.querySelector('.board-zoom')?.textContent ?? null`);
    const before = await scale();
    await click({ x: gathered.x + gathered.w / 2, y: gathered.y + gathered.h / 2 });
    await sleep(500);
    row("pressing the gathered pin zooms closer", (await scale()) !== before, { before, after: await scale() });
  }
  await settle();

  /* ── gone ── */
  at("gone");
  fs.writeFileSync(screenFile, SCREEN(false));
  const gonePin = await until(async () => { const p = await pinOn(onEl?.id); return p?.gone ? p : null; }, 15_000, "the heading's pin to fall back").catch(() => pinOn(onEl?.id));
  const screen = await rectOf('[data-card="f20002"] .board-face');
  if (gonePin) await click({ x: gonePin.x + gonePin.w / 2, y: gonePin.y + gonePin.h / 2 });
  const goneThread = await until(thread, 5_000, "the gone thread").catch(() => null);
  row("with the heading edited away, its pin goes to the card's corner and the thread says the part has gone",
    !!gonePin?.gone && gonePin.x + gonePin.w > screen.x + screen.w - 48 && /has gone/.test(goneThread?.gone ?? ""), { gonePin, screen, goneThread });
  await escape();

  /* ── resolve, undo ── */
  at("resolve");
  const p0 = await pinOn("c0ffee01");
  await click({ x: p0.x + p0.w / 2, y: p0.y + p0.h / 2 });
  await until(thread, 5_000, "the thread to resolve");
  await ev(`(() => { document.querySelector('.board-thread [aria-label="Resolve"]').click(); return true; })()`);
  const resolved = await until(async () => comments().threads.find((t) => t.id === "c0ffee01")?.resolved || null, 5_000, "resolved on disk").catch(() => false);
  const offBoard = !(await pinOn("c0ffee01"));
  await ev(`(() => { document.querySelector('.board-comments-count').click(); return true; })()`);
  const under = await until(() => ev(`document.querySelector('section[aria-label="Resolved"]')?.textContent ?? null`), 5_000, "the Resolved section").catch(() => null);
  row("Resolve takes the pin off the board and lists the thread under Resolved", resolved === true && offBoard && /Home/.test(under ?? ""), { resolved, offBoard, under });
  await ev(`(() => { document.querySelector('.board-comments-count').click(); return true; })()`);
  await undo();
  const back = await until(() => pinOn("c0ffee01"), 5_000, "the pin back").catch(() => null);
  row("⌘Z brings the resolved thread back to the board", !!back && comments().threads.find((t) => t.id === "c0ffee01")?.resolved === false, back);

  row("the renderer threw nothing", thrown.length === 0, thrown.slice(0, 6));
} catch (e) {
  row("the check ran to the end", false, `${step}: ${String(e?.stack ?? e).slice(0, 600)}`);
  if (app) await shot("failed-here").catch(() => {});
  console.log(`THROWN ${js(thrown.slice(0, 6))}`);
} finally {
  pageTarget.conn?.close();
  api?.close();
  await app?.stop();
}
const failed = rows.filter((r) => !r.pass).length;
console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
process.exit(process.exitCode ?? 0);
