/**
 * Live check for Build this on a board (Boards slice C8), in the built app on a scratch home with the fake agent:
 *
 *   pnpm build && node apps/desktop/scripts/canvas-build-live.mjs
 *
 * build.board holds two screens joined by an arrow, and one open thread on the first. A fake-agent session has the
 * board beside it with a line already typed in its prompter. Rows, with real pointer and key events:
 *   menu       the two screens chosen, the card menu offers Build this and Build in a new session
 *   draft      Build this leaves the typed line, then the board and both screens as chips, the arrow in words, the
 *              comment and one sentence; a picture of each screen waits as an attachment; the prompter has the keyboard
 *   unsent     nothing is sent: the session stays idle and the draft stays in its prompter
 *   column     a picked element's column ends in Build this
 *   new        Build in a new session opens a session beside the board with the same request in its prompter
 *   pictures   the menu, the prompter with the draft, the column's foot and the new session, in One light and Atomize dark
 *
 * Never presses send. Rows and pictures go to LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-canvas-build-live"));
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

const SCREEN = (title, button) => `<!doctype html>
<style>body { margin: 0; font: 16px/1.4 system-ui, sans-serif; background: #fff; color: #111; } h1 { margin: 24px 24px 8px; font-size: 28px; }
p { margin: 0 24px 16px; } button { margin: 120px 24px 0; padding: 12px 20px; font: inherit; border: 0; border-radius: 12px; background: #111; color: #fff; }</style>
<h1 id="title">${title}</h1>
<p id="lede">Notes that wait for signal.</p>
<button id="go">${button}</button>
`;
const CARDS = [
  { id: "f30001", kind: "screen", file: "cards/sign-in.html", title: "Sign in", x: 40, y: 40, w: 320, h: 420 },
  { id: "f30002", kind: "screen", file: "cards/code.html", title: "Code", x: 460, y: 40, w: 320, h: 420 },
];
const ARROWS = [{ id: "a30001", from: "f30001", to: "f30002", label: "Send code" }];
const THREAD = { id: "b0a7d001", card: "f30001", at: { selector: "#go", x: 200, y: 220 }, resolved: false,
  messages: [{ by: "you", at: Date.now() - 3_600_000, id: "a1b2c3", text: "Make the button full width." }] };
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
const escape = () => key("Escape", "Escape", 27);

const rectOf = (sel) => ev(`(() => { const r = document.querySelector(${js(sel)})?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, w: r.width, h: r.height } : null; })()`);

/** The screen's page, through its own debugger target: its frame is a process of its own. */
const frameSrc = () => ev(`document.querySelector('[data-card="f30001"] iframe')?.getAttribute('src') ?? null`);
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
  const frame = await rectOf('[data-card="f30001"] iframe');
  const width = await ev(`document.querySelector('[data-card="f30001"] iframe').offsetWidth`);
  const el = await inPage(`(() => { const r = document.querySelector(${js(selector)}).getBoundingClientRect(); return { x: r.left + Math.min(24, r.width / 2), y: r.top + r.height / 2, top: r.top, right: r.right }; })()`);
  const k = frame.w / width;
  return { x: frame.x + el.x * k, y: frame.y + el.y * k, top: frame.y + el.top * k, right: frame.x + el.right * k, scale: k };
}
/** The page has drawn, and answers the pointer: a click into a frame just drawn can miss. */
const screenDrawn = () => until(() => ev(`(() => { const el = document.querySelector('[data-card="f30001"]'); return !!el?.querySelector('iframe') && !el.querySelector('.board-screen[data-waking]'); })()`), 15_000, "the screen's page");

/** The board's pane alone, or the whole window when there is none yet. */
const shot = async (name, whole = false) => {
  await sleep(500);
  const r = whole ? null : await ev(`(() => { const r = document.querySelector('.documents-pane')?.getBoundingClientRect(); return r ? { x: r.left, y: r.top, width: r.width, height: r.height, scale: 1 } : null; })()`).catch(() => null);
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
const pictures = async (name, whole = false) => { await shot(`${name}-one-light`, whole); await look("dark"); await shot(`${name}-atomize`, whole); await look("light"); };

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

const store = (expr) => ev(`(() => { const s = ${STORE}.getState(); return ${expr}; })()`);
const prompterOf = (id) => store(`s.drafts[${js(id)}] ?? null`);
const faceOf = (id) => rectOf(`[data-card="${id}"] .board-face`);
/** The card menu, as a right-click on a card opens it. */
const cardMenu = async (id) => {
  const f = await faceOf(id);
  await ev(`(() => { const el = document.querySelector('[data-card="${id}"] .board-face');
    el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: ${f.x + 60}, clientY: ${f.y + 60} })); return true; })()`);
  return until(() => ev(`(() => { const m = [...document.querySelectorAll('[role=menuitem]')].map((x) => x.textContent.trim()); return m.length ? m : null; })()`), 5_000, "the card menu");
};
const choose = (label) => ev(`(() => { const b = [...document.querySelectorAll('[role=menuitem]')].find((x) => x.textContent.trim() === ${js(label)}); if (!b) return false; b.click(); return true; })()`);

try {
  at("boot");
  app = await launchLiveApp({ name: "canvas-build", inspect: true, args: UNTHROTTLED });
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  app.page.on("Runtime.consoleAPICalled", (p) => { if (p.type === "error" || p.type === "warning") console.log(`CONSOLE ${p.type} ${p.args.map((a) => a.value ?? a.description ?? "").join(" ").slice(0, 400)}`); });
  app.page.on("Runtime.exceptionThrown", (p) => thrown.push((p.exceptionDetails.exception?.description ?? p.exceptionDetails.text).slice(0, 300)));
  await input("Emulation.setFocusEmulationEnabled", { enabled: true });
  await input("Emulation.setDeviceMetricsOverride", { width: 1800, height: 1000, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute('data-window-inactive');
    new MutationObserver(() => r.removeAttribute('data-window-inactive')).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);
  await setupLiveSpace(app.page, "Building");
  await ev(`(async () => { const s = ${STORE}; s.setState({ onboardingSessionId: null }); await s.getState().setReduceMotion('off'); return true; })()`);
  await until(() => ev(`!!document.querySelector('.panel')`), 30_000, "the first pane");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const root = space.folderPath;
  const dir = path.join(root, "boards", "build.board");
  fs.mkdirSync(path.join(dir, "cards"), { recursive: true });
  fs.writeFileSync(path.join(dir, "cards", "sign-in.html"), SCREEN("Sign in", "Send code"));
  fs.writeFileSync(path.join(dir, "cards", "code.html"), SCREEN("Enter the code", "Continue"));
  fs.writeFileSync(path.join(dir, "board.json"), JSON.stringify({ format: "realm-board/1", title: "build", cards: CARDS, arrows: ARROWS }, null, 2) + "\n");
  fs.writeFileSync(path.join(dir, "comments.json"), JSON.stringify({ threads: [THREAD], removed: [] }, null, 2) + "\n");
  for (const [k, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme" })) await api.call("settings.set", { key: k, value });
  await look("light");

  at("a session with the board beside it");
  // The fake agent, whatever the runner is signed in to. Its prompter is the one Build this fills; send is never pressed.
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Sign-in screens", permissionMode: "default" });
  fs.writeFileSync(path.join(root, "readme.md"), "# Building\n");
  const press = (label, scope) => ev(`(() => {
    const b = [...document.querySelectorAll(${js(scope)})].find((x) => (x.getAttribute('aria-label') ?? x.textContent.trim()) === ${js(label)} || x.textContent.trim().startsWith(${js(label)}));
    if (!b) return false; b.click(); return true; })()`);
  // On screen in place of the space's first session, so the board opens beside the fake one.
  const sessionItem = await until(() => store(`s.items.find((i) => i.kind === "session" && i.refId === ${js(session.id)})?.id ?? null`), 10_000, "the session's item");
  await store(`(s.openItem(${js(sessionItem)}), true)`);
  await until(() => ev(`JSON.stringify(${STORE}.getState().layout).includes(${js(sessionItem)}) || null`), 10_000, "the session on screen");
  await api.call("documents.openPath", { spaceId: space.id, path: path.join(root, "readme.md") });
  await until(() => ev(`!!document.querySelector('.documents-pane')`), 20_000, "the documents pane");
  await ev(`(() => { document.querySelector('.documents-home-tab button')?.click(); return true; })()`);
  await until(() => ev(`!!document.querySelector('.documents-pane section[aria-label="Folders"]')`), 15_000, "the home's folders");
  await until(() => press("boards", ".documents-pane [role=listitem] button"), 15_000, "the boards folder");
  await until(() => press("build.board", ".documents-pane [role=listitem] button"), 15_000, "build.board");
  await until(() => ev(`document.querySelectorAll('.board-card').length === 2`), 20_000, "the board's two screens");
  const ground = () => ev(`(() => { document.querySelector('.board-ground').focus(); return true; })()`);
  await ground();
  await key("0", "Digit0", 48);
  await sleep(500);
  await panCard("f30001", (n, g) => ({ deltaX: n.x - (g.x + 40), deltaY: n.y - (g.y + 80) }));
  const sid = session.id;
  await store(`(s.setDraft(${js(sid)}, "Keep the copy as it is."), true)`);

  /* ── menu ── */
  at("menu");
  const a = await faceOf("f30001"), b = await faceOf("f30002");
  await click({ x: a.x + 60, y: a.y + 30 });
  await mouse("mousePressed", { x: b.x + 60, y: b.y + 30 }, { modifiers: 8 });
  await mouse("mouseReleased", { x: b.x + 60, y: b.y + 30 }, { modifiers: 8 });
  const chosen = await until(() => ev(`document.querySelectorAll('.board-sel').length === 2 || null`), 5_000, "both screens chosen").catch(() => false);
  const items = await cardMenu("f30002");
  row("with two screens chosen, the card menu offers Build this and Build in a new session", chosen === true && items.includes("Build this") && items.includes("Build in a new session"), { chosen, items });
  await pictures("c8-menu");

  /* ── draft ── */
  at("draft");
  await choose("Build this");
  const draft = await until(async () => { const t = await prompterOf(sid); return t?.includes("Build these 2 screens") ? t : null; }, 30_000, "the draft").catch(() => prompterOf(sid));
  const lines = draft?.split("\n") ?? [];
  row("the draft keeps the typed line and puts the board, both screens, the arrow, the comment and one sentence under it", lines[0] === "Keep the copy as it is."
    && /^From the board @\[build\.board\]: Sign in @\[sign-in\.html\] and Code @\[code\.html\]$/.test(lines[1] ?? "")
    && lines.includes("Sign in → Code: Send code") && lines.some((l) => l.includes("Make the button full width.")) && lines.at(-1) === "Build these 2 screens in this project.", lines);
  const refs = await store(`(s.draftRefs[${js(sid)}] ?? []).map((r) => r.path)`);
  row("the chips name the board's folder and each screen's file", refs.length === 3 && refs[0] === dir && refs.includes(path.join(dir, "cards", "code.html")), refs);
  const attached = await until(async () => { const n = await store(`(s.pendingAttachments[${js(sid)}] ?? []).map((x) => x.name)`); return n.length === 2 ? n : null; }, 15_000, "two pictures")
    .catch(() => store(`(s.pendingAttachments[${js(sid)}] ?? []).map((x) => x.name)`));
  row("a picture of each screen waits in the prompter as an attachment", attached.join() === "Sign in.png,Code.png", attached);
  const focused = await until(() => ev(`document.activeElement?.matches('textarea.composer-input') || null`), 5_000, "the prompter's keyboard").catch(() => false);
  const shown = await ev(`document.activeElement?.matches('textarea.composer-input') ? document.activeElement.value : null`);
  row("the prompter shows the draft and has the keyboard", !!shown?.includes("Build these 2 screens") && focused === true, { focused, shown: shown?.slice(0, 120) });
  await pictures("c8-draft", true);

  /* ── unsent ── */
  at("unsent");
  await sleep(2_000);
  const status = await store(`s.sessionStatus[${js(sid)}] ?? null`);
  const still = await prompterOf(sid);
  row("nothing is sent: the session is idle and the draft is still in its prompter", status !== "running" && still === draft, { status, kept: still === draft });

  /* ── column ── */
  at("column");
  await ground();
  await doubleClick({ x: a.x + 60, y: a.y + a.h / 2 });
  await sleep(600);
  await screenDrawn();
  await pick(await inScreen("#title"));
  const foot = await until(() => ev(`document.querySelector('.board-inspector .dm-foot button')?.textContent?.trim() ?? null`), 8_000, "the column's foot").catch(() => null);
  row("a picked element's column ends in Build this", foot === "Build this", foot);
  await pictures("c8-column");
  await escape();
  await escape();

  /* ── new ── */
  at("new");
  const before = await store(`s.items.filter((i) => i.kind === "session").map((i) => i.refId)`);
  await click({ x: b.x + 60, y: b.y + 30 });
  await cardMenu("f30002");
  await choose("Build in a new session");
  const fresh = await until(async () => {
    const ids = await store(`s.items.filter((i) => i.kind === "session").map((i) => i.refId)`);
    const made = ids.find((id) => !before.includes(id));
    const t = made ? await prompterOf(made) : null;
    return t?.includes("Build this screen in this project.") ? { made, t } : null;
  }, 30_000, "the new session's draft").catch(() => null);
  row("Build in a new session opens a session with the request in its prompter, and the first keeps its own", !!fresh && /Code @\[code\.html\]/.test(fresh.t)
    && (await prompterOf(sid)) === draft, { fresh: fresh?.t?.split("\n") });
  await pictures("c8-new-session", true);

  row("the renderer threw nothing", thrown.length === 0, thrown.slice(0, 6));
} catch (e) {
  row("the check ran to the end", false, `${step}: ${String(e?.stack ?? e).slice(0, 600)}`);
  if (app) await shot("failed-here", true).catch(() => {});
  console.log(`THROWN ${js(thrown.slice(0, 6))}`);
} finally {
  pageTarget.conn?.close();
  api?.close();
  await app?.stop();
}
const failed = rows.filter((r) => !r.pass).length;
console.log(failed === 0 ? "ALL PASS" : `${failed} FAILED`);
process.exit(process.exitCode ?? 0);
