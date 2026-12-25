/**
 * The finished sub-agent card and a message's hover row fade in and out on the hover timing.
 *
 *   pnpm build && node apps/desktop/scripts/hover-fade-live.mjs
 *
 * The built app, hidden, on a scratch home with the scripted agent and a picture behind the chat. One
 * session holds a long chat of finished turns with finished sub-agent cards among them. With a real
 * pointer (Input.dispatchMouseEvent), in light and dark:
 *
 *  - fade: the pointer enters and leaves the card's row and an earlier turn's line, and the opacity of
 *    what is revealed (the card's actions, its time, the line's clearing; the turn's Copy, Quote and
 *    run line; your message's time and actions) is read off getComputedStyle on every animation frame.
 *    A fade has frames between 0 and 1 both ways, starts without a delay, and runs the hover rung.
 *  - first frame: a revealed button takes a click sent with the pointer's arrival, mid-fade.
 *  - keyboard: Tab into the card reveals its actions.
 *  - no shift: every box of the row before, during and after, and no layout-shift entry.
 *  - narrow: at a 420px pane, a long title and a long time stay clear of the actions.
 *  - waiting: while the chat waits on a sub-agent the footer's actions still fade.
 *  - Reduce Motion: what is revealed is at its end value on the first frame.
 *  - sweep: the pointer runs down the whole chat; frame intervals and layer counts are read.
 *
 * LIVE_TAG=before (parts=before on the workflow) runs the same measures on a build without the change
 * and fails nothing. LIVE_FILM=1 (parts=film) records the pointer entering and leaving the card and the
 * line at full speed and at a tenth of it, in both modes, as mp4.
 * Rows go to <tag>-results.json in LIVE_OUT_DIR / LIVE_OUT.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-hover-fade-live");
// On the workflow, parts carries them: `before`, `film`, or both.
const PARTS = (process.env.LIVE_PARTS ?? "").split(",").map((p) => p.trim());
const TAG = process.env.LIVE_TAG ?? (PARTS.includes("before") ? "before" : "after");
const BEFORE = TAG === "before";
const FILM = process.env.LIVE_FILM === "1" || PARTS.includes("film");
fs.mkdirSync(OUT, { recursive: true });

const head = (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { return null; } })();
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && !BEFORE) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify({ head, tag: TAG, rows }, null, 2));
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

const TURNS = 15;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-hover-fade-script-"));
const script = path.join(scratch, "script.json");
fs.writeFileSync(script, JSON.stringify([{ on: "Turn", emit: [{ kind: "text",
  text: "Cached the row heights by id, so a long chat scrolls without measuring every message again. The list view keeps its place when a row grows." }] }]));
const home = fs.mkdtempSync(path.join(os.tmpdir(), "realm-hover-fade-home-"));
const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "hover-fade", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: home, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: script },
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);
const mouse = (type, x, y, extra = {}) => page.send("Input.dispatchMouseEvent", { type, x, y, ...extra });
const key = async (k, code, vk) => {
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
};

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada");
  return true; })()`);

/* ── Finished sub-agent cards, as `delegation_completed` carries them ── */
const member = (id, title, rest) => ({ sessionId: `01JF1NFADE${id.padEnd(16, "0")}`, title, outcome: "done", ...rest });
const GROUPS = {
  one: [member("A1", "Clip rig take gate", { takeaway: "The rig is prepared for one side-by-side shoot with a self-refusing take gate.", summary: "The rig is prepared.", files: ["/Users/ada/atlas/README.md", "/Users/ada/atlas/side.mjs"], elapsedMs: 666_000 })],
  long: [member("B1", "Find why scrolling a two-thousand-message chat stalls on every row's height and fix it", { takeaway: "Caching each row's height by its id brings a long chat back to 57 fps.", summary: "Cached.", files: ["/Users/ada/atlas/scroll-report.md"], elapsedMs: 363_599_000 })],
};
for (let i = 0; i < 6; i++) GROUPS[`many${i}`] = [member(`C${i}`, `Icon weight audit ${i + 1}`, { takeaway: "12 icons are drawn at the wrong weight; the list is in the report.", summary: "The list.", files: ["/Users/ada/atlas/icons.csv"], elapsedMs: 1_085_000 + i * 1000 })];
const KEYS = Object.keys(GROUPS);
const groupId = (k) => `01JF1NFADEGRP${String(KEYS.indexOf(k) + 1).padEnd(13, "0")}`;
const groupOf = (k) => { const ms = Math.max(...GROUPS[k].map((m) => m.elapsedMs)); return { id: groupId(k), status: "delivered", startedAt: Date.now() - ms, completedAt: Date.now(), elapsedMs: ms, members: GROUPS[k] }; };
let lead;
const appendGroup = (k) => ev(`(() => { const s = ${STORE}.getState(); const seq = (s.transcripts[${js(lead)}]?.lastSeq ?? 0) + 1;
  s.applySessionEvent({ sessionId: ${js(lead)}, seq, ephemeral: false, event: { type: "delegation_completed", ts: Date.now(), payload: ${js(groupOf(k))} } }); return seq; })()`);

const CARD = (k) => `document.querySelector('.session-pane .delegation-group[data-group="${groupId(k)}"]')`;
const MEMBER = (k) => `${CARD(k)}.querySelector(".delegation-group-member")`;
const SCROLLER = `[...document.querySelectorAll('.session-pane .transcript')].find((e) => e.getBoundingClientRect().width > 0)`;
/** An earlier turn's line, the one nearest the middle of the pane, and the answer above it. */
const QUIET = `(() => { const all = [...document.querySelectorAll('.session-pane .transcript-col > .msg-run[data-quiet]')].filter((e) => e.querySelector('.msg-actions'));
  return all.sort((a, b) => Math.abs(a.getBoundingClientRect().top - ${H / 2}) - Math.abs(b.getBoundingClientRect().top - ${H / 2}))[0] ?? null; })()`;
const USER_ROW = `(() => { const all = [...document.querySelectorAll('.session-pane .transcript-col > .msg-user-row')];
  return all.sort((a, b) => Math.abs(a.getBoundingClientRect().top - ${H / 2}) - Math.abs(b.getBoundingClientRect().top - ${H / 2}))[0] ?? null; })()`;

/** Installed once: every frame, the opacity of each watched element, the transitions on it, and the
 *  boxes of what must not move; plus the pointer's arrival, layout shifts and clicks. */
function probe() {
  if (window.__fade) return true;
  const st = window.__fade = { over: null, shifts: [], clicks: [], swallow: false };
  window.addEventListener("pointerover", (e) => { if (st.over === null) st.over = e.timeStamp; }, { capture: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) st.shifts.push(+e.value.toFixed(5)); }).observe({ type: "layout-shift", buffered: false });
  for (const type of ["pointerdown", "click"]) window.addEventListener(type, (e) => {
    if (!st.swallow) return;
    const button = e.target.closest?.("button");
    const shown = button?.closest(".delegation-group-acts, .msg-actions, .msg-run[data-quiet]");
    st.clicks.push({ type, label: button?.getAttribute("aria-label") ?? button?.textContent.trim() ?? null, hit: button ? undefined : `${e.target.tagName}.${e.target.className?.baseVal ?? e.target.className}`,
      opacity: shown ? +getComputedStyle(shown).opacity : null, msSinceOver: st.over === null ? null : +(e.timeStamp - st.over).toFixed(1) });
    // The check is whether the button is hit; what it opens is another check's.
    e.stopPropagation(); e.preventDefault();
  }, { capture: true });
  const box = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.x * 10) / 10, Math.round(b.y * 10) / 10, Math.round(b.width * 10) / 10, Math.round(b.height * 10) / 10]; };
  // Starts once nothing watched is still moving, so a sample never opens on the tail of the last one.
  st.sample = (watch, fixed, ms, scroller) => new Promise((done) => {
    const els = Object.values(watch).map(([el]) => el);
    const settle = (n) => (n > 0 && els.some((el) => el.getAnimations().length) ? requestAnimationFrame(() => settle(n - 1)) : start());
    const read = () => Object.fromEntries(Object.entries(watch).map(([name, [el, prop]]) => [name, +getComputedStyle(el).getPropertyValue(prop)]));
    const boxes = () => fixed.map(box);
    const running = () => Object.fromEntries(Object.entries(watch).map(([name, [el]]) => [name, el.getAnimations().map((a) => ({ property: a.transitionProperty, ms: a.effect.getTiming().duration, delay: a.effect.getTiming().delay, easing: a.effect.getTiming().easing }))]));
    const start = () => {
      st.over = null; st.shifts.length = 0; st.ready = true;
      const before = boxes(), rest = read(), frames = [], mid = [], seen = [], top = scroller?.scrollTop ?? null;
      const t0 = performance.now();
      const tick = (ts) => {
        frames.push({ t: ts, v: read() });
        if (st.over !== null && !seen.length) { const r = running(); if (Object.values(r).some((a) => a.length)) seen.push(r); }
        if (frames.length === 3) mid.push(boxes());
        // `ms` of frames after the pointer arrives, however long the move took to come.
        if (st.over === null ? performance.now() - t0 < 3000 : ts - st.over < ms) return requestAnimationFrame(tick);
        done({ over: st.over, rest, frames, before, mid: mid[0] ?? null, after: boxes(), shifts: st.shifts.slice(), running: seen[0] ?? running(), scrolled: top === null ? 0 : (scroller.scrollTop - top) });
      };
      requestAnimationFrame(tick);
    };
    st.ready = false;
    settle(60);
  });
  st.box = box;
  return true;
}

/** What a sample says about one watched value: frames from the pointer's arrival to the end value,
 *  and the frames strictly between. A reading in requestAnimationFrame comes before that frame's style
 *  update, so the frame the pointer arrived in is painted with the second reading: `firstFrame`. */
function curve(s, name) {
  const after = s.frames.filter((f) => s.over !== null && f.t >= s.over - 1);
  const values = after.map((f) => +f.v[name].toFixed(3));
  const end = values.at(-1);
  const settle = values.findIndex((v) => Math.abs(v - end) < 0.005);
  const between = values.slice(0, Math.max(0, settle)).filter((v) => Math.abs(v - s.rest[name]) > 0.005 && Math.abs(v - end) > 0.005).length;
  // The pointerover's timeStamp can predate the frame it is dispatched in by one, so the first painted
  // change may be either of the next two readings.
  const moved = values.findIndex((v) => Math.abs(v - s.rest[name]) > 0.005);
  return { rest: s.rest[name], end, firstFrame: values[1], movedOnFrame: moved, framesToEnd: settle + 1, msToEnd: settle < 0 ? null : +(after[settle].t - s.over).toFixed(1), between, values: values.slice(0, 16) };
}

let api;
const THEMES = { light: ["light", "one"], dark: ["dark", "rosepine"] };
async function theme(which) {
  const [mode, name] = THEMES[which];
  await api.call("settings.set", { key: `ui.themeName.${mode}`, value: name });
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, which);
  await sleep(800);
}
/** Settings ▸ Reduce motion, the way a person sets it: the runner's Mac may ask for reduced motion
 *  itself, and main's own override (main/reduced-motion.ts) wins over a CDP emulation of ours. */
async function motion(reduce) {
  await api.call("settings.set", { key: "ui.reduceMotion", value: reduce ? "on" : "off" });
  await until(() => ev(`matchMedia("(prefers-reduced-motion: reduce)").matches === ${reduce}`), 10_000, `reduced motion ${reduce ? "on" : "off"}`);
}
const center = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
const PARK = { x: 6, y: H - 6 };
const park = async () => { await mouse("mouseMoved", PARK.x, PARK.y); await sleep(450); };
const scrollTo = async (expr) => { await ev(`(() => { ${expr}?.scrollIntoView({ block: "center" }); return true; })()`); await sleep(400); };

/** Enter at `at`, sample, then leave and sample. `watch` and `fixed` are expressions the page resolves. */
async function cycle(watch, fixed, at, ms = 420) {
  const W = `{ ${Object.entries(watch).map(([n, [e, p]]) => `${js(n)}: [${e}, ${js(p)}]`).join(", ")} }`;
  const F = `[${fixed.join(", ")}]`;
  const sampled = async (x, y) => {
    const sampling = ev(`window.__fade.sample(${W}, ${F}, ${ms}, ${SCROLLER})`);
    await until(() => ev(`window.__fade.ready`), 3000, "the sampler");
    await sleep(30);
    await mouse("mouseMoved", x, y);
    return sampling;
  };
  // A chat that scrolled under the pointer mid-sample measured the scroll, not the hover: try again.
  let enter, leave;
  for (let attempt = 0; attempt < 3; attempt++) {
    await park();
    enter = await sampled(at.x, at.y);
    leave = await sampled(PARK.x, PARK.y);
    if (enter.scrolled === 0 && leave.scrolled === 0 && enter.over !== null && leave.over !== null) break;
    console.log(`RETRY scrolled ${enter.scrolled}/${leave.scrolled} over ${enter.over}/${leave.over}`);
  }
  return { enter, leave };
}

const fades = (s, names) => Object.fromEntries(names.map((n) => [n, curve(s, n)]));
const steady = (s) => JSON.stringify(s.before) === JSON.stringify(s.after) && (s.mid === null || JSON.stringify(s.before) === JSON.stringify(s.mid)) && s.shifts.length === 0;
// Under Xvfb the frame that paints a hover takes 100 to 320 ms, on main as here, so a 160 ms fade has
// ended by the first painted frame. There the curve is kept as an observation and the transitions read
// off the elements decide; the frames decide on a Mac.
const FRAMES_SHOW_A_FADE = process.platform !== "linux";
// How soon the first change is painted is the runner's doing (0 to 3 frames on the same build), so that
// a fade does not wait is read off its transition's delay.
const faded = (c) => c.movedOnFrame >= 0 && (!FRAMES_SHOW_A_FADE || c.between >= 1);
const onRung = (running) => Object.values(running).flat().length > 0
  && Object.values(running).flat().every((a) => a.ms === 160 && a.delay === 0 && a.easing === "cubic-bezier(0.23, 1, 0.32, 1)");

async function cardFade(tag) {
  await scrollTo(CARD("one"));
  const at = await center(`${MEMBER("one")}.querySelector(".delegation-group-takeaway")`);
  const watch = { acts: [`${MEMBER("one")}.querySelector(".delegation-group-acts")`, "opacity"], time: [`${MEMBER("one")}.querySelector("[data-elapsed]")`, "opacity"],
    veil: [`${MEMBER("one")}.querySelector(".delegation-group-line")`, "--acts-veil"] };
  const fixed = [CARD("one"), MEMBER("one"), `${MEMBER("one")}.querySelector(".delegation-group-line")`, `${MEMBER("one")}.querySelector(".delegation-group-name")`,
    `${MEMBER("one")}.querySelector("[data-elapsed]")`, `${MEMBER("one")}.querySelector(".delegation-group-acts")`, `${MEMBER("one")}.querySelector(".delegation-group-takeaway")`];
  const { enter, leave } = await cycle(watch, fixed, at);
  const names = BEFORE ? ["acts", "time"] : ["acts", "time", "veil"];
  const into = fades(enter, names), out = fades(leave, names);
  row(`${tag}: the card's actions and time cross-fade in, frame by frame`, faded(into.acts) && faded(into.time) && (BEFORE || faded(into.veil)) && into.acts.end === 1 && into.time.end === 0 && onRung(enter.running),
    { into, running: enter.running });
  row(`${tag}: and back out`, faded(out.acts) && faded(out.time) && (BEFORE || faded(out.veil)) && out.acts.end === 0 && out.time.end === 1 && onRung(leave.running), { out, running: leave.running });
  row(`${tag}: the card runs the hover rung (160ms) and moves nothing`, steady(enter) && steady(leave)
    && Object.values(enter.running).flat().every((a) => a.ms === 160 && a.property !== "all") && Object.values(enter.running).flat().length >= 2,
  { running: enter.running, shifts: [...enter.shifts, ...leave.shifts], before: enter.before, mid: enter.mid, after: leave.after });
}

async function rowFade(tag) {
  await scrollTo(QUIET);
  // Into the answer above the line: the line, its Copy and Quote and its time come up together.
  const at = await center(`${QUIET}.previousElementSibling`);
  const watch = { line: [QUIET, "opacity"] };
  const fixed = [QUIET, `${QUIET}.previousElementSibling`, `${QUIET}.nextElementSibling`, `${QUIET}.querySelector(".msg-actions")`, `${QUIET}.querySelector(".msg-run-at")`];
  const { enter, leave } = await cycle(watch, fixed, at);
  const into = curve(enter, "line"), out = curve(leave, "line");
  row(`${tag}: an earlier turn's line with Copy and Quote fades in and out on the hover rung`,
    faded(into) && faded(out) && into.end === 1 && out.end === 0 && onRung(enter.running) && onRung(leave.running),
    { into, out, running: enter.running, leaving: leave.running });
  row(`${tag}: the turn's line moves nothing`, steady(enter) && steady(leave), { shifts: [...enter.shifts, ...leave.shifts], before: enter.before, mid: enter.mid, after: leave.after });

  await scrollTo(USER_ROW);
  const u = await center(`${USER_ROW}.querySelector(".msg-user")`);
  const uw = { time: [`${USER_ROW}.querySelector(".msg-user-at")`, "opacity"], actions: [`${USER_ROW}.querySelector(".msg-actions[data-hover]")`, "opacity"] };
  const uf = [USER_ROW, `${USER_ROW}.querySelector(".msg-user-meta")`, `${USER_ROW}.querySelector(".msg-user-at")`, `${USER_ROW}.querySelector(".msg-actions")`];
  const user = await cycle(uw, uf, u);
  const ui = fades(user.enter, ["time", "actions"]), uo = fades(user.leave, ["time", "actions"]);
  row(`${tag}: your message's time and its Copy and Quote fade in together and out together`,
    faded(ui.time) && faded(ui.actions) && faded(uo.time) && faded(uo.actions) && ui.time.framesToEnd === ui.actions.framesToEnd && onRung(user.enter.running) && onRung(user.leave.running)
      && steady(user.enter) && steady(user.leave),
    { into: ui, out: uo, running: user.enter.running });
}

async function firstFrameClicks(tag) {
  await ev(`window.__fade.swallow = true, window.__fade.clicks.length = 0, true`);
  await scrollTo(CARD("one"));
  const buttons = await ev(`[...${MEMBER("one")}.querySelectorAll(".delegation-group-acts button")].map((b) => { const r = b.getBoundingClientRect(); return { label: b.getAttribute("aria-label") ?? b.textContent.trim(), x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })`);
  for (const b of buttons) {
    await park();
    await ev(`window.__fade.over = null, true`);
    await mouse("mouseMoved", b.x, b.y);
    await mouse("mousePressed", b.x, b.y, { button: "left", clickCount: 1 });
    await mouse("mouseReleased", b.x, b.y, { button: "left", clickCount: 1 });
  }
  await scrollTo(QUIET);
  const line = await ev(`[...${QUIET}.querySelectorAll(".msg-action")].map((b) => { const r = b.getBoundingClientRect(); return { label: b.getAttribute("aria-label"), x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })`);
  const above = await center(`${QUIET}.previousElementSibling`);
  for (const b of line) {
    // The line takes no pointer until its answer is entered, so the pointer comes in over the answer.
    await park();
    await mouse("mouseMoved", above.x, b.y - 30);
    await ev(`window.__fade.over = null, true`);
    await mouse("mouseMoved", b.x, b.y);
    await mouse("mousePressed", b.x, b.y, { button: "left", clickCount: 1 });
    await mouse("mouseReleased", b.x, b.y, { button: "left", clickCount: 1 });
  }
  const clicks = await ev(`window.__fade.clicks.filter((c) => c.type === "click")`);
  await ev(`window.__fade.swallow = false, true`);
  const want = [...buttons, ...line].map((b) => b.label);
  row(`${tag}: each revealed button takes a click sent with the pointer's arrival`, want.length >= 5 && want.every((l, i) => clicks[i]?.label === l), { want, clicks });
  row(`${tag}: the card's buttons took that click mid-fade`, clicks.slice(0, buttons.length).some((c) => c.opacity < 1) || BEFORE, clicks.slice(0, buttons.length));
}

async function keyboard(tag) {
  await scrollTo(CARD("one"));
  await park();
  await ev(`(() => { ${MEMBER("one")}.querySelector(".delegation-group-out").focus(); return true; })()`);
  await sleep(300);
  const seen = [];
  for (let i = 0; i < 3; i++) {
    await key("Tab", "Tab", 9);
    await sleep(250);
    seen.push(await ev(`(() => { const a = document.activeElement; const acts = a.closest(".delegation-group-acts"); return { label: a.getAttribute("aria-label") ?? a.textContent.trim(), actsOpacity: +getComputedStyle(${MEMBER("one")}.querySelector(".delegation-group-acts")).opacity, inActs: !!acts }; })()`));
  }
  await ev(`(() => { document.activeElement?.blur(); return true; })()`);
  row(`${tag}: Tab into the card reveals its actions`, seen.every((s) => s.actsOpacity === 1) && seen.some((s) => s.inActs), seen);
}

async function narrowPane(tag) {
  await ev(`(() => { const s = document.createElement("style"); s.id = "narrow"; s.textContent = ".session-pane{width:420px !important;max-width:420px !important}"; document.head.append(s); return true; })()`);
  await sleep(600);
  await scrollTo(CARD("long"));
  const geometry = `(() => { const m = ${MEMBER("long")}; const name = m.querySelector(".delegation-group-name").getBoundingClientRect(), time = m.querySelector("[data-elapsed]").getBoundingClientRect(),
    acts = m.querySelector(".delegation-group-acts").getBoundingClientRect(), outs = [...m.querySelectorAll(".delegation-group-line .delegation-group-out")].map((e) => e.getBoundingClientRect().right);
    return { nameRight: Math.round(name.right), timeLeft: Math.round(time.left), timeText: m.querySelector("[data-elapsed]").textContent, actsLeft: Math.round(acts.left), lineRight: Math.round(Math.max(name.right, ...outs)),
      veil: getComputedStyle(m.querySelector(".delegation-group-line")).getPropertyValue("--acts-veil").trim(), mask: getComputedStyle(m.querySelector(".delegation-group-line")).maskImage.slice(0, 40) }; })()`;
  const rest = await ev(geometry);
  const at = await center(`${MEMBER("long")}.querySelector(".delegation-group-takeaway")`);
  const watch = { acts: [`${MEMBER("long")}.querySelector(".delegation-group-acts")`, "opacity"] };
  const fixed = [MEMBER("long"), `${MEMBER("long")}.querySelector(".delegation-group-name")`, `${MEMBER("long")}.querySelector("[data-elapsed]")`];
  await park();
  const sampling = ev(`window.__fade.sample({ acts: [${watch.acts[0]}, "opacity"] }, [${fixed.join(", ")}], 420)`);
  await until(() => ev(`window.__fade.ready`), 3000, "the sampler");
  await sleep(30);
  await mouse("mouseMoved", at.x, at.y);
  const s = await sampling;
  const hot = await ev(geometry);
  await park();
  await ev(`(() => { document.getElementById("narrow")?.remove(); return true; })()`);
  await sleep(600);
  row(`${tag}: at 420px a long title and a ${rest.timeText} time stay apart at rest, and under the pointer the line clears beneath the actions`,
    rest.nameRight <= rest.timeLeft && steady(s) && hot.lineRight > hot.actsLeft && hot.mask.startsWith("linear-gradient") && (BEFORE || hot.veil === "1"), { rest, hot, shifts: s.shifts });
}

async function waiting(tag) {
  // While the chat waits on a sub-agent every action row stays quiet until pointed at.
  const WRAP = `${SCROLLER}.closest(".transcript-wrap")`;
  await ev(`(() => { ${WRAP}.setAttribute("data-delegation-waiting", ""); return true; })()`);
  await ev(`(() => { const s = ${SCROLLER}; s.scrollTop = s.scrollHeight; return true; })()`);
  await sleep(500);
  const FOOT = `${WRAP}.querySelector('.msg-actions[data-turn-footer]')`;
  const at = await center(`(${FOOT}.closest(".msg-assistant-row") ?? ${FOOT}.previousElementSibling).querySelector(".msg-assistant")`);
  const { enter, leave } = await cycle({ foot: [FOOT, "opacity"] }, [FOOT], at);
  await ev(`(() => { ${WRAP}.removeAttribute("data-delegation-waiting"); return true; })()`);
  const into = curve(enter, "foot"), out = curve(leave, "foot");
  row(`${tag}: while a wait is open the newest answer's actions fade in and out`, faded(into) && faded(out) && into.end === 1 && out.end === 0 && onRung(enter.running) && steady(enter), { into, out, running: enter.running });
}

async function reduced(tag) {
  await motion(true);
  await sleep(300);
  await scrollTo(CARD("one"));
  const at = await center(`${MEMBER("one")}.querySelector(".delegation-group-takeaway")`);
  const { enter, leave } = await cycle({ acts: [`${MEMBER("one")}.querySelector(".delegation-group-acts")`, "opacity"], time: [`${MEMBER("one")}.querySelector("[data-elapsed]")`, "opacity"] }, [MEMBER("one")], at);
  await scrollTo(QUIET);
  const above = await center(`${QUIET}.previousElementSibling`);
  const line = await cycle({ line: [QUIET, "opacity"] }, [QUIET], above);
  await motion(false);
  await sleep(300);
  const c = [curve(enter, "acts"), curve(enter, "time"), curve(leave, "acts"), curve(line.enter, "line"), curve(line.leave, "line")];
  row(`${tag}: under Reduce Motion each reveal is at its end on the first frame`, c.every((x) => x.between === 0 && x.end !== x.rest),
    { card: c.slice(0, 3), line: c.slice(3), running: { ...enter.running, ...line.enter.running } });
}

/** The pointer runs top to bottom down the chat while every frame's interval is read. */
async function sweep() {
  await ev(`(() => { const s = ${SCROLLER}; s.scrollTop = Math.max(0, s.scrollHeight / 2 - s.clientHeight / 2); return true; })()`);
  await sleep(600);
  const col = await ev(`(() => { const r = document.querySelector(".session-pane .transcript-col").getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), top: Math.max(60, Math.round(r.top)), bottom: Math.min(${H - 140}, Math.round(r.bottom)) }; })()`);
  const layers = [];
  page.on("LayerTree.layerTreeDidChange", (p) => layers.push(p.layers?.length ?? 0));
  await page.send("LayerTree.enable");
  const runs = [];
  for (let round = 0; round < 3; round++) {
    await park();
    const restLayers = layers.at(-1) ?? null, changesBefore = layers.length;
    const timing = ev(`new Promise((done) => { const t = []; const t0 = performance.now(); const longs = [];
      let o; try { o = new PerformanceObserver((l) => { for (const e of l.getEntries()) longs.push(+e.duration.toFixed(1)); }); o.observe({ type: "long-animation-frame" }); } catch {}
      const tick = (ts) => { t.push(ts); if (performance.now() - t0 < 2600) requestAnimationFrame(tick); else { o?.disconnect(); done({ t, longs }); } }; requestAnimationFrame(tick); })`);
    await sleep(100);
    for (let y = col.top; y <= col.bottom; y += 6) {
      await mouse("mouseMoved", col.x - 120 + ((y / 6) % 2) * 240, y);
      await sleep(4);
    }
    for (let y = col.bottom; y >= col.top; y -= 6) { await mouse("mouseMoved", col.x, y); await sleep(4); }
    const { t, longs } = await timing;
    const gaps = t.slice(1).map((x, i) => x - t[i]);
    const sorted = [...gaps].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    runs.push({ frames: t.length, medianMs: +median.toFixed(2), dropped: gaps.filter((g) => g > median * 1.5).length, worstMs: +Math.max(...gaps).toFixed(1), longFrames: longs, restLayers, layerTreeChanges: layers.length - changesBefore, peakLayers: Math.max(restLayers ?? 0, ...layers.slice(changesBefore)) });
  }
  await page.send("LayerTree.disable");
  const rowCount = await ev(`document.querySelectorAll('.session-pane .transcript-col > *').length`);
  row(`sweep: the pointer down and up a chat of ${rowCount} rows, three times`, true, { runs, note: "dropped = frames over 1.5x the median interval; layers from LayerTree.layerTreeDidChange" });
}

/** Screencast frames while the pointer enters and leaves, at `rate` of real speed. */
let filming = null;
page.on("Page.screencastFrame", (f) => {
  if (!filming) return;
  filming.push(f);
  page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
});
async function film(name, steps, rate) {
  const frames = filming = [];
  await page.send("Animation.enable");
  await page.send("Animation.setPlaybackRate", { playbackRate: rate });
  await stub();
  await page.send("Page.startScreencast", { format: "jpeg", quality: 88, everyNthFrame: 1 });
  await sleep(500);
  for (const [x, y, wait] of steps) { await mouse("mouseMoved", x, y); await sleep(wait / rate); }
  await page.send("Page.stopScreencast");
  filming = null;
  await page.send("Animation.setPlaybackRate", { playbackRate: 1 });
  const dir = path.join(OUT, `${TAG}-${name}-frames`);
  fs.mkdirSync(dir, { recursive: true });
  const list = [];
  frames.forEach((f, i) => {
    const file = path.join(dir, `f${String(i).padStart(4, "0")}.jpg`);
    fs.writeFileSync(file, Buffer.from(f.data, "base64"));
    const next = frames[i + 1]?.metadata.timestamp ?? f.metadata.timestamp + 0.1;
    list.push(`file '${path.basename(file)}'`, `duration ${Math.max(0.001, next - f.metadata.timestamp).toFixed(4)}`);
  });
  if (!frames.length) { console.log(`FILM ${name}: no frames`); return; }
  list.push(`file 'f${String(frames.length - 1).padStart(4, "0")}.jpg'`);
  fs.writeFileSync(path.join(dir, "list.txt"), list.join("\n"));
  const mp4 = path.join(OUT, `${TAG}-${name}.mp4`);
  try {
    execFileSync("ffmpeg", ["-v", "error", "-f", "concat", "-safe", "0", "-i", path.join(dir, "list.txt"), "-vf", "scale=1440:-2,format=yuv420p", "-r", "60", "-c:v", "libx264", "-crf", "20", "-movflags", "+faststart", "-y", mp4]);
    console.log(`FILM ${path.basename(mp4)} ${frames.length} frames`);
  } catch (err) { console.log(`FILM ${name}: ${frames.length} frames kept, no mp4 (${err.message}); ffmpeg -f concat -i list.txt in the folder makes it`); }
}

async function filmAll() {
  for (const t of ["light", "dark"]) {
    await theme(t);
    await scrollTo(CARD("one"));
    const card = await center(`${MEMBER("one")}.querySelector(".delegation-group-takeaway")`);
    for (const [speed, rate] of [["normal", 1], ["slow", 0.1]])
      await film(`${t}-card-${speed}`, [[PARK.x, PARK.y, 300], [card.x, card.y, 600], [PARK.x, PARK.y, 600]], rate);
    await scrollTo(QUIET);
    const line = await center(`${QUIET}.previousElementSibling`);
    for (const [speed, rate] of [["normal", 1], ["slow", 0.1]])
      await film(`${t}-row-${speed}`, [[PARK.x, PARK.y, 300], [line.x, line.y, 600], [PARK.x, PARK.y, 600]], rate);
  }
}

try {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  // A picture behind the chat, as the owner runs it.
  const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0, "ui.lowPower": false };
  for (const [k, value] of Object.entries(LOOK)) await api.call("settings.set", { key: k, value });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the reload");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await motion(false);
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);

  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const title = "Atlas lead";
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title, permissionMode: "default" });
  lead = session.id;
  await until(() => ev(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(title)})); if (!r) return false; r.click(); return true; })()`), 20_000, "the session's row");
  await sleep(800);
  for (let i = 0; i < TURNS; i++) {
    await api.call("sessions.send", { id: lead, text: `Turn ${i + 1}: keep long chats smooth while scrolling.`, attachments: [], mentions: [] });
    await until(() => ev(`document.querySelectorAll('.session-pane .transcript-col > .msg-run, .session-pane .msg-footer-timing').length >= ${i + 1}`), 30_000, `turn ${i + 1}`);
    await until(async () => (await api.call("sessions.get", { id: lead }).catch(() => null))?.status !== "running", 30_000, `turn ${i + 1} to settle`).catch(() => null);
    if (i === 4) await appendGroup("one");
    if (i === 8) await appendGroup("long");
    if (i >= 9 && i < 15) await appendGroup(`many${i - 9}`);
  }
  await until(() => ev(`document.querySelectorAll('.session-pane .delegation-group').length === ${KEYS.length}`), 15_000, "every card");
  await sleep(1000);
  await ev(`(${probe.toString()})()`);
  if (await ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`)) throw new Error("reduced motion is on, so nothing would fade and the rows would prove nothing");

  for (const t of ["light", "dark"]) {
    await theme(t);
    await cardFade(t);
    await rowFade(t);
  }
  await firstFrameClicks("dark");
  await keyboard("dark");
  await narrowPane("dark");
  await waiting("dark");
  await reduced("dark");
  await sweep();
  if (FILM) await filmAll();
} catch (err) {
  row("the check ran to its end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(scratch, { recursive: true, force: true });
  process.exit();
}
