/**
 * Live check and captures for Copy and Quote on every finished message.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/message-hover-live.mjs
 *
 * Boots the built app quietly on a scratch home and HOME with the scripted agent standing in for
 * Claude, and fills one session with two turns (a message from the person, then words, a tool call
 * and the answer), a long turn of five short answers between tool calls, and a turn still streaming.
 * Then it checks, in a real window:
 *
 *   1. Pointing at the person's message shows its row, and no text in the column moves.
 *   2. Words between a turn's tool calls show nothing; pointing at an earlier turn's answer shows
 *      Copy and Quote in the line that closes the turn, which keeps its height.
 *   3. Quote puts the whole message in the prompter.
 *   4. Copy, clicked with the real pointer, puts the message's source on the clipboard and shows its
 *      tick: the person's words, an earlier turn's whole reply, and the newest turn's reply written in
 *      five pieces between tool calls.
 *   5. Keyboard focus inside a message shows its row.
 *   6. A message still streaming shows none.
 *   7. Where nothing can hover (a touch screen), the rows stand at rest.
 *   8. An answer a stop cut off gets its Copy once the turn has closed.
 *
 * and measures the resting gap under every message and the turn lines' height, so a change
 * of rhythm is a number. Captures go to LIVE_OUT_DIR, named <tag>-<light|dark>-<theme>-<surface>.png.
 * LIVE_TAG=before runs the same steps on a build without the feature: its rows are logged and do
 * not set the exit code.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const TAG = process.env.LIVE_TAG ?? "after";
const BEFORE = TAG === "before";
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-message-hover-live");
const FILM = process.env.LIVE_FILM === "1";
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && !BEFORE) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify(rows, null, 2));
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(String(msg.id))?.(msg);
  });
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

const read = (file) => ({ kind: "tool", name: "Read", input: { file_path: `/Users/ada/atlas/${file}` }, result: "ok" });
const SCRIPT = [
  { on: "Where is the retry logic?", emit: [
    { kind: "text", text: "Looking at the queue first." },
    read("src/queue.ts"),
    { kind: "text", text: "The retry logic lives in `src/queue.ts`:\n\n- `backoff()` doubles the wait\n- `retry()` gives up after **five** tries" },
  ] },
  { on: "Can it wait longer?", emit: [
    { kind: "text", text: "Checking where the cap is set." },
    read("src/config.ts"),
    { kind: "text", text: "Yes. Raise `maxDelayMs` in `src/config.ts` and the cap moves with it." },
  ] },
  { on: "Walk the whole path.", emit: [
    { kind: "text", text: "Starting at the entry point." }, read("src/main.ts"),
    { kind: "text", text: "Main hands jobs to the queue." }, read("src/queue.ts"),
    { kind: "text", text: "The queue calls the worker." }, read("src/worker.ts"),
    { kind: "text", text: "The worker reports back." }, read("src/report.ts"),
    { kind: "text", text: "That is the whole path, four files end to end." },
  ] },
  { on: "Explain slowly.", emit: [
    { kind: "text", paceMs: 250, text: "This answer arrives a word at a time so the check can look at a message while it is still streaming and see that no row is drawn under it until it has finished, which takes a while." },
  ] },
];
const scriptFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "realm-message-hover-script-")), "script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));

const W = 1440, H = 900;
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-message-hover-home-"));
const app = await launchLiveApp({
  name: "message-hover", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = JSON.stringify;

const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  const g = document.querySelector(".hero-greeting em"); if (g) g.textContent = "Ada";
  return true; })()`);

async function shot(file, clip) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  await app.screenshot(path.join(OUT, `${TAG}-${file}`), clip);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
  console.log(`SHOT ${TAG}-${file}`);
}

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);
}

/** The pointer, really moved: `:hover` is the browser's, not a forced pseudo-state. */
const pointAt = async (x, y) => { await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }); await sleep(350); };
const pointAway = () => pointAt(W - 40, 60);
/** A real click on the control: moved to, pressed and released, as a hand would. */
const clickAt = async ({ x, y }) => {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await sleep(200);
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  await sleep(250);
};
const boxOf = (sel) => ev(`(() => { const b = ${sel}.getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; })()`);
const clipboard = () => main.eval(`require("electron").clipboard.readText()`);
const clearClipboard = () => main.eval(`require("electron").clipboard.writeText("")`);
const tick = (sel) => ev(`(() => { const b = ${sel}; return { copied: b.hasAttribute("data-copied"), tick: +getComputedStyle(b.querySelector(".copied-icon")).opacity,
  name: b.getAttribute("aria-label") }; })()`);
const centre = (sel) => ev(`(() => { const el = ${sel}; el.scrollIntoView({ block: "center" }); const b = el.getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; })()`);

const USERS = `[...document.querySelectorAll(".transcript-col > .msg-user-row")]`;
const ANSWERS = `[...document.querySelectorAll(".transcript-col > .msg-assistant-row")]`;
/** Every run of words in the column, as boxes. A row that shoves text aside moves one of these. */
const TEXT_BOXES = `(() => [...document.querySelectorAll(".transcript-col :is(.msg-user, .msg-assistant p, .msg-assistant li, .tool-card, .tool-row)")]
  .map((e) => { const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)].join(","); }))()`;
const rowState = (host) => `(() => { const h = ${host}; const a = h?.querySelector(".msg-actions[data-hover]");
  if (!a) return { row: false };
  const b = a.getBoundingClientRect();
  return { row: true, opacity: +getComputedStyle(a).opacity, labels: [...a.querySelectorAll(".msg-action")].map((x) => x.getAttribute("aria-label")),
    box: { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) } }; })()`;

/** The resting gap under a message: from the bottom of its last line of words to the top of the
 *  next thing in the column. */
const GAPS = `(() => {
  const lastLine = (el) => { const r = document.createRange(); r.selectNodeContents(el); const rects = [...r.getClientRects()].filter((x) => x.height > 0); return rects.length ? Math.max(...rects.map((x) => x.bottom)) : el.getBoundingClientRect().bottom; };
  const next = (el) => { let n = el.nextElementSibling; while (n && n.getBoundingClientRect().height === 0) n = n.nextElementSibling; return n; };
  const user = [...document.querySelectorAll(".transcript-col > .msg-user-row")].map((r) => { const n = next(r); return n ? Math.round(n.getBoundingClientRect().top - r.querySelector(".msg-user").getBoundingClientRect().bottom) : null; });
  const answers = [...document.querySelectorAll(".transcript-col > .msg-assistant-row")].map((r) => { const n = next(r); return n ? { to: n.className.split(" ")[0], gap: Math.round(n.getBoundingClientRect().top - lastLine(r.querySelector(".msg-assistant"))) } : null; });
  const lines = [...document.querySelectorAll(".transcript-col > .msg-run")].map((l) => Math.round(l.getBoundingClientRect().height));
  return { user, answers, lines };
})()`;

async function settle(text) {
  await until(() => ev(`document.querySelectorAll('.msg-assistant-row[data-state="streaming"]').length === 0
    && [...document.querySelectorAll(".msg-assistant")].some((e) => e.textContent.includes(${js(text)}))`), 30_000, `the answer "${text}"`);
  await sleep(1200);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await api.call("settings.set", { key: "ui.theme", value: "light" });
  await page.send("Page.reload", {});
  await sleep(1500);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await emulate();
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 5_000, "motion on");

  const [space] = await api.call("spaces.list", {});
  const TITLE = "Retry logic";
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: TITLE, permissionMode: "default" });
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(TITLE)}))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(TITLE)})).click(); return true; })()`);
  await sleep(800);
  for (const [text, last] of [["Where is the retry logic?", "five"], ["Can it wait longer?", "cap moves"], ["Walk the whole path.", "end to end"]]) {
    await api.call("sessions.send", { id: session.id, text, attachments: [], mentions: [] });
    await settle(last);
  }
  await until(() => ev(`!!document.querySelector('canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])')`), 15_000, "the wall").catch(() => {});
  await pointAway();
  row("the transcript holds three turns", true, await ev(`({ users: ${USERS}.length, answers: ${ANSWERS}.length })`));

  // ── Resting rhythm ──
  const gaps = await ev(GAPS);
  row("resting gaps under each message (px)", true, gaps);
  const hiddenAtRest = await ev(`[...document.querySelectorAll(".msg-actions[data-hover]")].every((a) => getComputedStyle(a).opacity === "0")`);
  row("at rest no hover row shows", hiddenAtRest, {});

  // ── 1. The person's message ──
  const userSel = `${USERS}[0].querySelector(".msg-user")`;
  const restBoxes = await ev(TEXT_BOXES);
  const u = await centre(userSel);
  const boxesBefore = await ev(TEXT_BOXES);
  await pointAt(u.x, u.y);
  const userRow = await ev(rowState(`${USERS}[0]`));
  const boxesAfter = await ev(TEXT_BOXES);
  row("pointing at the person's message shows Copy and Quote", userRow.row && userRow.opacity === 1 && userRow.labels.join() === "Copy message,Quote message", userRow);
  const bubble = await ev(`(() => { const b = ${userSel}.getBoundingClientRect(); return { right: Math.round(b.right), bottom: Math.round(b.bottom) }; })()`);
  row("its row sits under the bubble, at its right edge", userRow.row && userRow.box.y >= bubble.bottom && Math.abs(userRow.box.x + userRow.box.w - 6 - bubble.right) <= 2, { row: userRow.box, bubble });
  row("and no text in the column moved", restBoxes.length > 10 && js(boxesBefore) === js(boxesAfter), { boxes: boxesBefore.length, moved: boxesBefore.filter((b, i) => b !== boxesAfter[i]).length });

  // ── 2. Words between a turn's tool calls get nothing ──
  await pointAway();
  const m = await centre(`${ANSWERS}[0].querySelector(".msg-assistant")`);
  await pointAt(m.x, m.y);
  const mid = await ev(`(() => { const r = ${ANSWERS}[0]; return { actions: r.querySelectorAll(".msg-actions").length, next: r.nextElementSibling?.className.split(" ")[0] }; })()`);
  row("words between a turn's tool calls show no row", mid.actions === 0 && mid.next !== "msg-run", mid);

  // ── 2b. An earlier turn's answer: Copy and Quote in the line that closes the turn ──
  const closeSel = `${ANSWERS}[1].querySelector(".msg-assistant")`;
  const LINE = `${ANSWERS}[1].nextElementSibling`;
  const lineState = `(() => { const l = ${LINE}; const a = l?.querySelector(".msg-actions"); const b = l.getBoundingClientRect();
    return { line: !!l?.classList.contains("msg-run"), opacity: +getComputedStyle(l).opacity, labels: a ? [...a.querySelectorAll(".msg-action")].map((x) => x.getAttribute("aria-label")) : [],
      h: Math.round(b.height), y: Math.round(b.top) }; })()`;
  await pointAway();
  const a = await centre(closeSel);
  const restLine = await ev(lineState);
  const aBefore = await ev(TEXT_BOXES);
  await pointAt(a.x, a.y);
  const lineNow = await ev(lineState);
  const aAfter = await ev(TEXT_BOXES);
  row("pointing at an earlier turn's answer shows Copy and Quote in its turn line", lineNow.line && lineNow.opacity === 1 && lineNow.labels.join() === "Copy message,Quote message", lineNow);
  row("and no text in the column moved", js(aBefore) === js(aAfter), { boxes: aBefore.length, moved: aBefore.filter((b, i) => b !== aAfter[i]).length });
  row("the turn line keeps its height (px)", restLine.h === lineNow.h, { rest: restLine.h, hovered: lineNow.h });

  // ── 4. Copy, clicked with the pointer ──
  await clearClipboard();
  const LINE_COPY = `${LINE}.querySelector('[aria-label="Copy message"]')`;
  await clickAt(await boxOf(LINE_COPY));
  const clip = await clipboard();
  const lineTick = await tick(LINE_COPY);
  row("Copy on an earlier turn puts its whole reply's markdown on the clipboard", clip === "Looking at the queue first.\n\nThe retry logic lives in `src/queue.ts`:\n\n- `backoff()` doubles the wait\n- `retry()` gives up after **five** tries", { clip });
  row("and shows its tick, keeping its name", lineTick.copied && lineTick.tick > 0.9 && lineTick.name === "Copy message", lineTick);
  await shot("light-one-answer-copied.png", await ev(`(() => { const t = ${ANSWERS}[1].getBoundingClientRect(), b = ${LINE}.getBoundingClientRect(), col = ${ANSWERS}[1].closest(".transcript-col").getBoundingClientRect();
    return { x: Math.round(col.left) - 32, y: Math.max(0, Math.round(t.top) - 32), width: Math.round(col.width) + 64, height: Math.round(b.bottom - t.top) + 64 }; })()`));
  await pointAway();
  await sleep(1600);
  const USER_COPY = `${USERS}[1].querySelector('[aria-label="Copy message"]')`;
  const up1 = await centre(`${USERS}[1].querySelector(".msg-user")`);
  await pointAt(up1.x, up1.y);
  await clickAt(await boxOf(USER_COPY));
  const userClip = await clipboard();
  const userTick = await tick(USER_COPY);
  row("Copy on the person's message puts their own words on the clipboard, with its tick", userClip === "Can it wait longer?" && userTick.copied, { userClip, userTick });
  await shot("light-one-user-copied.png", await ev(`(() => { const el = ${USERS}[1]; const b = el.getBoundingClientRect(); const col = el.closest(".transcript-col").getBoundingClientRect();
    return { x: Math.round(col.left) - 32, y: Math.max(0, Math.round(b.top) - 32), width: Math.round(col.width) + 64, height: Math.round(b.height) + 64 }; })()`));
  await pointAway();
  const BAR_COPY = `document.querySelector('.msg-actions[data-turn-footer] [aria-label="Copy message"]')`;
  await ev(`(() => { ${BAR_COPY}.scrollIntoView({ block: "center" }); return true; })()`);
  await sleep(300);
  await clickAt(await boxOf(BAR_COPY));
  const barClip = await clipboard();
  row("Copy on the newest answer takes the whole reply written between its tool calls", barClip === ["Starting at the entry point.", "Main hands jobs to the queue.", "The queue calls the worker.",
    "The worker reports back.", "That is the whole path, four files end to end."].join("\n\n"), { barClip });
  await pointAway();

  // ── 5. The keyboard ──
  await pointAway();
  await ev(`(() => { document.activeElement?.blur(); ${USERS}[1].querySelector(".msg-user-at").focus(); return true; })()`);
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
  await sleep(350);
  const focused = await ev(`({ label: document.activeElement?.getAttribute("aria-label"), inRow: !!document.activeElement?.closest(".msg-user-row") })`);
  const kbRow = await ev(rowState(`${USERS}[1]`));
  row("Tab from the sent time lands on Copy, and the row shows", focused.label === "Copy message" && focused.inRow && kbRow.opacity === 1, { focused, opacity: kbRow.opacity });
  await ev(`(() => { document.activeElement?.blur(); return true; })()`);

  // ── Captures, in his look: light One, dark Rosé Pine, dark Catppuccin ──
  const colClip = async (sel, pad = 24) => ev(`(() => { const el = ${sel}; el.scrollIntoView({ block: "center" }); const b = el.getBoundingClientRect(); const col = el.closest(".transcript-col").getBoundingClientRect();
    return { x: Math.round(col.left) - ${pad}, y: Math.max(0, Math.round(b.top) - ${pad}), width: Math.round(col.width) + ${pad * 2}, height: Math.round(b.height) + ${pad * 2} }; })()`);
  const passes = [["light", "one", null], ["dark", "rosepine", null], ["dark", "catppuccin", "catppuccin"]];
  for (const [mode, theme, darkTheme] of passes) {
    if (darkTheme) {
      await api.call("settings.set", { key: "ui.themeName.dark", value: darkTheme });
      await until(() => ev(`document.documentElement.dataset.theme === ${js(darkTheme)}`), 10_000, darkTheme).catch(() => {});
    }
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
    await sleep(1200);
    const name = `${mode}-${theme}`;
    await pointAway();
    // The person's message, pointed at.
    const up = await centre(`${USERS}[0].querySelector(".msg-user")`);
    await pointAt(up.x, up.y);
    await shot(`${name}-user-hover.png`, await colClip(`${USERS}[0]`, 32));
    // An earlier turn's answer, pointed at, with the line under it.
    await pointAway();
    const ap = await centre(closeSel);
    await pointAt(ap.x, ap.y);
    await shot(`${name}-answer-hover.png`, await ev(`(() => { const t = ${ANSWERS}[1].getBoundingClientRect(), b = (${LINE} ?? ${ANSWERS}[1]).getBoundingClientRect(), col = ${ANSWERS}[1].closest(".transcript-col").getBoundingClientRect();
      return { x: Math.round(col.left) - 32, y: Math.max(0, Math.round(t.top) - 32), width: Math.round(col.width) + 64, height: Math.round(b.bottom - t.top) + 64 }; })()`));
    // The newest answer's bar.
    await pointAway();
    await shot(`${name}-footer.png`, await colClip(`document.querySelector(".msg-actions[data-turn-footer]") ?? ${ANSWERS}.at(-1)`, 40));
    // The long turn at rest.
    if (theme !== "catppuccin") {
      await shot(`${name}-long-turn-rest.png`, await ev(`(() => { const rows = ${ANSWERS}; const first = rows.at(-5), last = rows.at(-1); first.scrollIntoView({ block: "start" });
        const t = first.getBoundingClientRect(), b = last.getBoundingClientRect(), col = first.closest(".transcript-col").getBoundingClientRect();
        return { x: Math.round(col.left) - 24, y: Math.max(0, Math.round(t.top) - 24), width: Math.round(col.width) + 48, height: Math.min(${H}, Math.round(b.bottom - t.top) + 48) }; })()`));
    }
  }
  // Back to light for the quote and the streaming checks.
  await api.call("settings.set", { key: "ui.themeName.dark", value: "rosepine" });
  await api.call("settings.set", { key: "ui.theme", value: "light" });
  await until(() => ev(`document.documentElement.dataset.mode === "light"`), 10_000, "light again");
  await sleep(800);

  // ── 3. Quote ──
  const draft = () => ev(`(() => { const t = [...document.querySelectorAll("textarea.composer-input")].find((t) => t.checkVisibility()); return t ? { value: t.value, focused: document.activeElement === t } : null; })()`);
  await pointAway();
  const qp = await centre(closeSel);
  if (FILM && !BEFORE) {
    const frames = [];
    page.on("Page.screencastFrame", (f) => { frames.push(f); page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
    await ev(`(() => { const r = document.documentElement; r.style.background = "#e9e9ec"; return true; })()`);
    await stub();
    await page.send("Page.startScreencast", { format: "jpeg", quality: 88, maxWidth: 1440, maxHeight: 900, everyNthFrame: 1 });
    await sleep(400);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: qp.x, y: qp.y });
    await sleep(700);
    const q = await ev(`(() => { const b = ${LINE}.querySelector('[aria-label="Quote message"]').getBoundingClientRect(); return { x: Math.round(b.left + b.width / 2), y: Math.round(b.top + b.height / 2) }; })()`);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: q.x, y: q.y });
    await sleep(500);
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: q.x, y: q.y, button: "left", clickCount: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: q.x, y: q.y, button: "left", clickCount: 1 });
    await sleep(1200);
    await page.send("Page.stopScreencast");
    const dir = path.join(OUT, "frames");
    fs.mkdirSync(dir, { recursive: true });
    frames.forEach((f, i) => fs.writeFileSync(path.join(dir, `f${String(i).padStart(3, "0")}.jpg`), Buffer.from(f.data, "base64")));
    console.log(`FILM ${frames.length} frames`);
  } else {
    await pointAt(qp.x, qp.y);
    await ev(`(() => { ${LINE}.querySelector('[aria-label="Quote message"]')?.click(); return true; })()`);
    await sleep(600);
  }
  const quoted = await draft();
  row("Quote puts the whole answer in the prompter as a quote, with the keyboard there", quoted?.value?.startsWith("> The retry logic lives in `src/queue.ts`:\n") === true && quoted.value.endsWith("> - `retry()` gives up after **five** tries\n\n") && quoted.focused, quoted);
  await ev(`(() => { const t = [...document.querySelectorAll("textarea.composer-input")].find((t) => t.checkVisibility()); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, ""); t.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  await ev(`(() => { ${USERS}[0].querySelector('[aria-label="Quote message"]')?.click(); return true; })()`);
  await sleep(600);
  const quotedUser = await draft();
  row("Quote on the person's message puts their words in the prompter", quotedUser?.value?.endsWith("> Where is the retry logic?\n\n") === true, quotedUser);
  await pointAway();
  await shot("light-one-prompter-quote.png", await ev(`(() => { const c = [...document.querySelectorAll("textarea.composer-input")].find((t) => t.checkVisibility()).closest(".composer").getBoundingClientRect(); return { x: Math.round(c.left) - 24, y: Math.round(c.top) - 24, width: Math.round(c.width) + 48, height: Math.round(c.height) + 48 }; })()`));
  await api.call("settings.set", { key: "ui.theme", value: "dark" });
  await until(() => ev(`document.documentElement.dataset.mode === "dark"`), 10_000, "dark");
  await sleep(1000);
  await shot("dark-rosepine-prompter-quote.png", await ev(`(() => { const c = [...document.querySelectorAll("textarea.composer-input")].find((t) => t.checkVisibility()).closest(".composer").getBoundingClientRect(); return { x: Math.round(c.left) - 24, y: Math.round(c.top) - 24, width: Math.round(c.width) + 48, height: Math.round(c.height) + 48 }; })()`));
  await api.call("settings.set", { key: "ui.theme", value: "light" });
  await sleep(600);
  await ev(`(() => { const t = [...document.querySelectorAll("textarea.composer-input")].find((t) => t.checkVisibility()); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(t, ""); t.dispatchEvent(new Event("input", { bubbles: true })); t.blur(); return true; })()`);

  // ── 7. Nothing can hover ──
  // A touch screen as Chromium emulates one, which is what makes `(hover: none)` true.
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "hover", value: "none" }, { name: "prefers-reduced-transparency", value: "no-preference" }] }).catch(() => {});
  await sleep(400);
  const touch = await ev(`({ hoverNone: matchMedia("(hover: none)").matches,
    rows: [...document.querySelectorAll(".msg-actions[data-hover]")].map((a) => +getComputedStyle(a).opacity),
    lines: [...document.querySelectorAll(".transcript-col > .msg-run[data-quiet]")].filter((l) => l.querySelector(".msg-actions")).map((l) => +getComputedStyle(l).opacity) })`);
  row("with no pointer to hover, every Copy row stands at rest", touch.hoverNone && touch.rows.length > 0 && touch.rows.every((o) => o === 1) && touch.lines.every((o) => o === 1), touch);
  await shot("light-one-touch-rest.png", await colClip(`${ANSWERS}[1]`, 120));
  await page.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await sleep(300);

  // ── 6. A message still streaming ──
  await api.call("sessions.send", { id: session.id, text: "Explain slowly.", attachments: [], mentions: [] });
  await until(() => ev(`!!document.querySelector('.msg-assistant-row[data-state="streaming"] .msg-assistant')?.textContent.trim()`), 15_000, "a streaming answer");
  await sleep(1200);
  const live = await centre(`document.querySelector('.msg-assistant-row[data-state="streaming"]')`);
  await pointAt(live.x, live.y);
  const streaming = await ev(`(() => { const r = document.querySelector('.msg-assistant-row[data-state="streaming"]'); return r ? { streaming: true, actions: r.querySelectorAll(".msg-actions").length } : { streaming: false }; })()`);
  row("a message still streaming shows no row under the pointer", streaming.streaming && streaming.actions === 0, streaming);
  await shot("light-one-streaming.png", await colClip(`document.querySelector('.msg-assistant-row[data-state="streaming"]') ?? ${ANSWERS}.at(-1)`, 32));

  // ── 8. Stopped mid-sentence ──
  const partial = await ev(`document.querySelector('.msg-assistant-row[data-state="streaming"] .msg-assistant').textContent.trim()`);
  await api.call("sessions.interrupt", { id: session.id });
  await until(() => ev(`!document.querySelector('.msg-assistant-row[data-state="streaming"]') && !!document.querySelector('.msg-actions[data-turn-footer], .transcript-col > .msg-assistant-row:last-of-type .msg-actions')`), 20_000, "the stopped turn's Copy").catch(() => {});
  await sleep(800);
  const STOP_COPY = `(() => { const r = ${ANSWERS}.at(-1); return r.querySelector('[aria-label="Copy message"]') ?? document.querySelector('.msg-actions[data-turn-footer] [aria-label="Copy message"]'); })()`;
  const hasStopCopy = await ev(`!!${STOP_COPY}`);
  await clearClipboard();
  if (hasStopCopy) await clickAt(await boxOf(STOP_COPY));
  const stopClip = await clipboard();
  const full = "This answer arrives a word at a time so the check can look at a message while it is still streaming and see that no row is drawn under it until it has finished, which takes a while.";
  row("an answer a stop cut off gets its Copy, which takes what was written", hasStopCopy && stopClip.length >= Math.min(partial.length, 8) && full.startsWith(stopClip.trim()), { hasStopCopy, partial, stopClip });
  await shot("light-one-stopped-copy.png", await colClip(`${ANSWERS}.at(-1)`, 40));
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(path.dirname(scriptFile), { recursive: true, force: true });
}
