/**
 * Every hover eases in and out: the sidebar's rows, the ⌘K list and a section's add
 * button, read off a real pointer on the built app.
 *
 *   pnpm build && node apps/desktop/scripts/hover-all-live.mjs
 *
 * The built app, hidden, on a scratch home with the scripted agent and a space of 30 sessions. With a
 * real pointer (Input.dispatchMouseEvent), in light and dark:
 *
 *  - row: a sidebar row's far end cross-fades, its actions in and its time and marks out, while the
 *    title clears beneath them (its mask's position). Frames between both ways, nothing moves.
 *  - section: a section's add button fades in with its head.
 *  - menu: a ⌘K row's fill eases in under the pointer and back out; the arrow keys move the highlight
 *    in one frame, and the pointer's next move eases again.
 *  - waiting dot: a Sessions row that needs you keeps its amber dot under the pointer, the actions
 *    standing just before it.
 *  - resting: the pointer rests on a lit row of a Menu (lit by focus) and of the @ picker (lit by
 *    data-active), and the arrow keys walk off it and back; one row is lit in every frame.
 *  - Reduce Motion: each of those is at its end value on the first frame.
 *  - sweep: the pointer runs down and up the sidebar; frame intervals are read.
 *
 * Values are read off getComputedStyle on every animation frame, as strings, so a colour counts too.
 * LIVE_TAG=before (parts=before) runs the same measures on a build without the change and fails nothing.
 * LIVE_FILM=1 (parts=film) films the ⌘K list three ways: the pointer as it ships (eased), the pointer
 * with the fill made instant, and the arrow keys.
 * Rows go to <tag>-results.json in LIVE_OUT_DIR / LIVE_OUT.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-hover-all-live");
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
/** One measure that throws is a failed row, and the ones after it still run. */
async function part(name, fn) {
  try { await fn(); } catch (err) {
    row(`${name} ran`, false, String(err?.stack ?? err));
    await app.screenshot(path.join(OUT, `${TAG}-${name.replace(/\W+/g, "-")}-failure.png`)).catch(() => {});
  }
}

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

const SESSIONS = 30;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "realm-hover-all-home-"));
const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "hover-all", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: home, REALM_FAKE_STANDS_IN: "claude,codex" },
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);
const mouse = (type, x, y, extra = {}) => page.send("Input.dispatchMouseEvent", { type, x, y, ...extra });
const key = async (k, code, vk) => {
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk });
};
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada");
  return true; })()`);

/** A session row in the sidebar that is not the open one, the third from the top. */
const ROW = `[...document.querySelectorAll('.item-list .item:not([data-active]):not([data-actions="0"])')].filter((e) => e.getBoundingClientRect().height > 0)[2]`;
// The Team head's link takes the add button away under it, so the head read is one without a link.
const HEAD = `[...document.querySelectorAll('.sb-section-head')].find((h) => h.querySelector(':scope > .icon-btn') && !h.querySelector('.sb-team-link') && h.getBoundingClientRect().height > 0)`;
const OPT = (i) => `document.querySelectorAll('.palette-list .palette-opt')[${i}]`;

/** Installed once: a sampler that reads each watched value as a string every frame, the transitions
 *  running on each, the boxes of what must not move, and the pointer's arrival. */
function probe() {
  if (window.__hover) return true;
  const st = window.__hover = { over: null, shifts: [] };
  window.addEventListener("pointerover", (e) => { if (st.over === null) st.over = e.timeStamp; }, { capture: true });
  window.addEventListener("keydown", (e) => { if (st.over === null) st.over = e.timeStamp; }, { capture: true });
  new PerformanceObserver((l) => { for (const e of l.getEntries()) st.shifts.push(+e.value.toFixed(5)); }).observe({ type: "layout-shift", buffered: false });
  const box = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.x * 10) / 10, Math.round(b.y * 10) / 10, Math.round(b.width * 10) / 10, Math.round(b.height * 10) / 10]; };
  st.sample = (watch, fixed, ms) => new Promise((done) => {
    const els = Object.values(watch).map(([el]) => el);
    const settle = (n) => (n > 0 && els.some((el) => el.getAnimations().length) ? requestAnimationFrame(() => settle(n - 1)) : start());
    const read = () => Object.fromEntries(Object.entries(watch).map(([name, [el, prop]]) => [name, getComputedStyle(el).getPropertyValue(prop).trim()]));
    const running = () => Object.fromEntries(Object.entries(watch).map(([name, [el]]) => [name, el.getAnimations().filter((a) => a.transitionProperty)
      .map((a) => ({ property: a.transitionProperty, ms: a.effect.getTiming().duration, delay: a.effect.getTiming().delay, easing: a.effect.getTiming().easing }))]));
    const start = () => {
      st.over = null; st.shifts.length = 0; st.ready = true;
      const before = fixed.map(box), rest = read(), frames = [], seen = [];
      const t0 = performance.now();
      const tick = (ts) => {
        frames.push({ t: ts, v: read() });
        if (st.over !== null && !seen.length) { const r = running(); if (Object.values(r).some((a) => a.length)) seen.push(r); }
        if (st.over === null ? performance.now() - t0 < 3000 : ts - st.over < ms) return requestAnimationFrame(tick);
        done({ over: st.over, rest, frames, before, after: fixed.map(box), shifts: st.shifts.slice(), running: seen[0] ?? running() });
      };
      requestAnimationFrame(tick);
    };
    st.ready = false;
    settle(60);
  });
  return true;
}

/** One watched value through a sample: how many frames lay strictly between its rest and its end. */
function curve(s, name) {
  const after = s.frames.filter((f) => s.over !== null && f.t >= s.over - 1);
  const values = after.map((f) => f.v[name]);
  const end = values.at(-1);
  const settle = values.findIndex((v) => v === end);
  const between = new Set(values.slice(0, Math.max(0, settle)).filter((v) => v !== s.rest[name] && v !== end)).size;
  const moved = values.findIndex((v) => v !== s.rest[name]);
  return { rest: s.rest[name], end, movedOnFrame: moved, framesToEnd: settle + 1, msToEnd: settle < 0 ? null : +(after[settle].t - s.over).toFixed(1), between, values: values.slice(0, 12) };
}
const fades = (s, names) => Object.fromEntries(names.map((n) => [n, curve(s, n)]));
const steady = (s) => JSON.stringify(s.before) === JSON.stringify(s.after) && s.shifts.length === 0;
// Under Xvfb the frame that paints a hover takes 100 to 320 ms, so a 160 ms fade has ended by the first
// painted frame. There the transitions read off the elements decide; the frames decide on a Mac.
const FRAMES_SHOW_A_FADE = process.platform !== "linux";
const faded = (c) => c.movedOnFrame >= 0 && c.end !== c.rest && (!FRAMES_SHOW_A_FADE || c.between >= 1);
const jumped = (c) => c.movedOnFrame >= 0 && c.end !== c.rest && c.between === 0;
const transitions = (running, names) => names.flatMap((n) => running[n] ?? []);
const onRung = (running, names) => { const all = transitions(running, names); return all.length > 0 && all.every((a) => a.ms === 160 && a.delay === 0 && a.property !== "all"); };

let api;
const THEMES = { light: ["light", "one"], dark: ["dark", "rosepine"] };
async function theme(which) {
  const [mode, name] = THEMES[which];
  await api.call("settings.set", { key: `ui.themeName.${mode}`, value: name });
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, which);
  await sleep(800);
}
async function motion(reduce) {
  await api.call("settings.set", { key: "ui.reduceMotion", value: reduce ? "on" : "off" });
  await until(() => ev(`matchMedia("(prefers-reduced-motion: reduce)").matches === ${reduce}`), 10_000, `reduced motion ${reduce ? "on" : "off"}`);
}
const center = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
const PARK = { x: W - 8, y: H - 8 };
const park = async () => { await mouse("mouseMoved", PARK.x, PARK.y); await sleep(450); };

/** Enter at `at`, sample, then leave to the park and sample. */
async function cycle(watch, fixed, at, ms = 420) {
  const Wx = `{ ${Object.entries(watch).map(([n, [e, p]]) => `${js(n)}: [${e}, ${js(p)}]`).join(", ")} }`;
  const sampled = async (move) => {
    const sampling = ev(`window.__hover.sample(${Wx}, [${fixed.join(", ")}], ${ms})`);
    await until(() => ev(`window.__hover.ready`), 3000, "the sampler");
    await sleep(30);
    await move();
    return sampling;
  };
  await park();
  const enter = await sampled(() => mouse("mouseMoved", at.x, at.y));
  const leave = await sampled(() => mouse("mouseMoved", PARK.x, PARK.y));
  return { enter, leave };
}
const mustFind = async (expr, what) => { if (!(await ev(`!!(${expr})`))) throw new Error(`no ${what} on screen`); };

const ROW_WATCH = { acts: [`${ROW}.querySelector(".item-actions")`, "opacity"], trail: [`${ROW}.querySelector(".item-trail")`, "opacity"] };
async function rowFade(tag) {
  await mustFind(ROW, "sidebar row");
  const veiled = !BEFORE && await ev(`getComputedStyle(${ROW}.querySelector(".item-title")).transitionProperty.includes("mask-position")`);
  const watch = { ...ROW_WATCH, ...(veiled ? { veil: [`${ROW}.querySelector(".item-title")`, "mask-position"] } : {}) };
  const names = Object.keys(watch);
  const at = await center(`${ROW}.querySelector(".item-title")`);
  const fixed = [ROW, `${ROW}.querySelector(".item-row")`, `${ROW}.querySelector(".item-title")`, `${ROW}.querySelector(".item-actions")`];
  const { enter, leave } = await cycle(watch, fixed, at);
  const into = fades(enter, names), out = fades(leave, names);
  row(`${tag}: a sidebar row's actions fade in as its time fades out, frame by frame`, names.every((n) => faded(into[n])) && onRung(enter.running, names), { into, running: enter.running });
  row(`${tag}: and back out`, names.every((n) => faded(out[n])) && onRung(leave.running, names), { out, running: leave.running });
  row(`${tag}: the row moves nothing`, steady(enter) && steady(leave), { shifts: [...enter.shifts, ...leave.shifts], before: enter.before, after: leave.after });
  const clickable = await ev(`getComputedStyle(${ROW}.querySelector(".item-actions")).pointerEvents`);
  row(`${tag}: the row's hidden actions take no pointer at rest`, clickable === "none", { pointerEvents: clickable });
}

async function sectionFade(tag) {
  await mustFind(HEAD, "section head with an add button");
  const watch = { add: [`${HEAD}.querySelector(":scope > .icon-btn")`, "opacity"] };
  const at = await center(`${HEAD}.firstElementChild`);
  const { enter, leave } = await cycle(watch, [HEAD], at);
  const into = curve(enter, "add"), out = curve(leave, "add");
  row(`${tag}: a section's add button fades in and out with its head`, faded(into) && faded(out) && onRung(enter.running, ["add"]) && onRung(leave.running, ["add"]),
    { into, out, running: enter.running, leaving: leave.running });
}

const openPalette = async () => {
  await ev(`(() => { if (!document.querySelector(".palette input")) window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${process.platform === "darwin" ? "metaKey" : "ctrlKey"}: true, bubbles: true })); return true; })()`);
  await until(() => ev(`document.querySelectorAll('.palette-list .palette-opt').length >= 5`), 5000, "the ⌘K list");
  await sleep(400);
};
const closePalette = async () => { await key("Escape", "Escape", 27); await sleep(300); };
const FILL = (i) => ({ fill: [OPT(i), "background-color"], sq: [OPT(i), "--sq-fill"] });
const changed = (c) => Object.values(c).filter((x) => x.end !== x.rest);

async function menu(tag) {
  await openPalette();
  // The pointer: from the list's first row onto its fourth, which takes the fill.
  const first = await center(OPT(0)), fourth = await center(OPT(3));
  await mouse("mouseMoved", first.x, first.y);
  await sleep(400);
  const sampleMove = async (watch, move) => {
    const Wx = `{ ${Object.entries(watch).map(([n, [e, p]]) => `${js(n)}: [${e}, ${js(p)}]`).join(", ")} }`;
    const sampling = ev(`window.__hover.sample(${Wx}, [${OPT(0)}, ${OPT(3)}], 420)`);
    await until(() => ev(`window.__hover.ready`), 3000, "the sampler");
    await sleep(30);
    await move();
    return sampling;
  };
  const diag = () => ev(`(() => { const e = ${OPT(3)}; const cs = getComputedStyle(e); window.__optMark ??= e;
    return { same: window.__optMark === e, cls: e.className, property: cs.transitionProperty, duration: cs.transitionDuration, root: [...document.documentElement.attributes].map((a) => a.name).filter((n) => n.startsWith("data-")) }; })()`);
  const atRest = await diag();
  const into = await sampleMove(FILL(3), () => mouse("mouseMoved", fourth.x, fourth.y));
  const underPointer = await diag();
  const out = await sampleMove(FILL(3), () => mouse("mouseMoved", first.x, first.y));
  const ci = changed(fades(into, ["fill", "sq"])), co = changed(fades(out, ["fill", "sq"]));
  row(`${tag}: a ⌘K row's fill eases in under the pointer and back out`, ci.length > 0 && co.length > 0 && ci.every(faded) && co.every(faded)
    && onRung(into.running, ["fill", "sq"]) && onRung(out.running, ["fill", "sq"]), { into: ci, out: co, running: into.running, leaving: out.running, atRest, underPointer });
  // The keys: the highlight steps down a row in one frame.
  const keyed = await sampleMove(FILL(1), () => key("ArrowDown", "ArrowDown", 40));
  const marked = await ev(`document.documentElement.hasAttribute("data-nav-keys")`);
  const ck = changed(fades(keyed, ["fill", "sq"]));
  const keyRunning = transitions(keyed.running, ["fill", "sq"]);
  row(`${tag}: ArrowDown moves the ⌘K highlight in one frame`, BEFORE || (marked && ck.length > 0 && ck.every(jumped) && keyRunning.every((a) => a.ms === 0)),
    { marked, steps: ck, running: keyRunning });
  // And the pointer's next move takes the mark away, so it eases again.
  const third = await center(OPT(2));
  const back = await sampleMove(FILL(2), () => mouse("mouseMoved", third.x, third.y));
  const cb = changed(fades(back, ["fill", "sq"]));
  const unmarked = !(await ev(`document.documentElement.hasAttribute("data-nav-keys")`));
  row(`${tag}: after the keys, the pointer's next row eases again`, unmarked && cb.length > 0 && cb.every(faded) && onRung(back.running, ["fill", "sq"]), { unmarked, into: cb, running: back.running });
  await closePalette();
}

/** Per frame, the rows of `sel` with a fill showing at all (a fade part way counts as lit). */
function litSampler() {
  const clear = (v) => v === "" || v === "transparent" || /[,/]\s*0\)$/.test(v);
  window.__lit = (sel, ms) => new Promise((done) => {
    const rows = [...document.querySelectorAll(sel)];
    const lit = () => rows.flatMap((r, i) => {
      const cs = getComputedStyle(r);
      return clear(cs.backgroundColor) && clear(cs.getPropertyValue("--sq-fill").trim()) ? [] : [i];
    });
    const frames = [];
    const t0 = performance.now();
    const tick = (ts) => {
      frames.push({ t: +(ts - t0).toFixed(1), lit: lit() });
      if (performance.now() - t0 < ms) requestAnimationFrame(tick); else done({ rows: rows.length, frames });
    };
    requestAnimationFrame(tick);
  });
  return true;
}

/** The pointer rests on a lit row of `sel` (row `at`), and the arrow keys walk the highlight off it and
 *  back. A row lit by focus or `data-active` has no `:hover` fill of its own, so every frame shows one
 *  row lit at most: a row the keys left that faded out while the next snapped on was two. */
async function restingKeys(tag, what, sel, at) {
  const n = await ev(`document.querySelectorAll(${js(sel)}).length`);
  if (n < 2) throw new Error(`${what}: ${n} rows`);
  // With two rows the keys go down and back up, so the walk starts on the first.
  if (n < 3) at = 0;
  const c = await center(`document.querySelectorAll(${js(sel)})[${at}]`);
  await mouse("mouseMoved", c.x - 6, c.y);
  await sleep(60);
  await mouse("mouseMoved", c.x, c.y);
  await sleep(450);
  await ev(`(${litSampler.toString()})()`);
  const before = await ev(`window.__lit(${js(sel)}, 30)`);
  const steps = n >= 3 ? ["ArrowDown", "ArrowDown", "ArrowUp", "ArrowUp"] : ["ArrowDown", "ArrowUp"];
  const sampling = ev(`window.__lit(${js(sel)}, ${steps.length * 320 + 400})`);
  await sleep(60);
  for (const k of steps) { await key(k, k, k === "ArrowDown" ? 40 : 38); await sleep(320); }
  const s = await sampling;
  const most = Math.max(...s.frames.map((f) => f.lit.length));
  const twice = s.frames.filter((f) => f.lit.length > 1);
  const walked = [...new Set(s.frames.flatMap((f) => f.lit))];
  const last = s.frames.at(-1).lit;
  row(`${tag}: ${what}: the pointer rests on a lit row and the arrow keys walk off it and back, one row lit in every frame`,
    BEFORE || (before.frames.at(-1).lit.join() === String(at) && most <= 1 && walked.length >= 2 && last.join() === String(at)),
    { rows: n, restingLit: before.frames.at(-1).lit, steps, frames: s.frames.length, mostLit: most, framesWithTwo: twice.length, firstTwo: twice.slice(0, 4), walked, endLit: last });
}

/** A row in Sessions that needs you keeps its amber dot under the pointer, and its actions stand just
 *  before the dot rather than over it. The dot is put on a real row's trail by hand, as SignalTrail
 *  draws it, since the scripted agent asks for nothing. */
async function waitingDot(tag) {
  const R = `[...document.querySelectorAll('.sb-sessions .item-list .item:not([data-active]):not([data-actions="0"])')].filter((e) => e.getBoundingClientRect().height > 0)[3]`;
  await mustFind(R, "row in Sessions");
  await ev(`(() => { const d = document.createElement("span"); d.className = "status-dot item-status"; d.dataset.status = "waiting_permission"; d.id = "live-waiting";
    ${R}.querySelector(".item-trail").append(d); return true; })()`);
  try {
    await sleep(200);
    const at = await center(`${R}.querySelector(".item-title")`);
    const watch = { trail: [`${R}.querySelector(".item-trail")`, "opacity"], acts: [`${R}.querySelector(".item-actions")`, "opacity"] };
    const fixed = [R, `${R}.querySelector(".item-trail")`, `${R}.querySelector(".item-title")`];
    const { enter } = await cycle(watch, fixed, at);
    await mouse("mouseMoved", at.x, at.y);
    await sleep(450);
    const shown = await ev(`(() => { const r = ${R}; const box = (e) => e.getBoundingClientRect();
      const t = box(r.querySelector(".item-trail")), a = box(r.querySelector(".item-actions")), d = box(document.getElementById("live-waiting"));
      return { trail: getComputedStyle(r.querySelector(".item-trail")).opacity, acts: getComputedStyle(r.querySelector(".item-actions")).opacity,
        actsRight: +a.right.toFixed(1), trailLeft: +t.left.toFixed(1), dotX: +d.x.toFixed(1), dotW: d.width }; })()`);
    const trail = curve(enter, "trail");
    row(`${tag}: a row that needs you keeps its amber dot under the pointer, its actions just before it, nothing moving`,
      BEFORE || (trail.end === "1" && trail.values.every((v) => v === "1") && shown.acts === "1" && shown.actsRight <= shown.trailLeft && shown.dotW > 0 && steady(enter)),
      { trail, shown, shifts: enter.shifts });
  } finally {
    await ev(`(() => { document.getElementById("live-waiting")?.remove(); return true; })()`);
    await park();
  }
}

async function menuResting(tag) {
  await mustFind(ROW, "sidebar row");
  const at = await center(`${ROW}.querySelector(".item-title")`);
  await mouse("mouseMoved", at.x, at.y);
  await sleep(200);
  await mouse("mousePressed", at.x, at.y, { button: "right", buttons: 2, clickCount: 1 });
  await mouse("mouseReleased", at.x, at.y, { button: "right", buttons: 0, clickCount: 1 });
  const items = '.menu [role^="menuitem"]';
  await until(() => ev(`document.querySelectorAll(${js(items)}).length >= 3`), 5000, "the row's menu");
  await sleep(300);
  try { await restingKeys(tag, "a menu", items, 0); } finally {
    await key("Escape", "Escape", 27);
    // Escape hands focus back to the row, which would hold its actions up for the checks after this.
    await ev(`(() => { document.activeElement?.blur(); return true; })()`);
    await sleep(300);
  }
}

async function pickerResting(tag) {
  const input = `[...document.querySelectorAll(".composer-input")].find((e) => e.getBoundingClientRect().height > 0)`;
  await mustFind(input, "prompter");
  const c = await center(input);
  await mouse("mousePressed", c.x, c.y, { button: "left", buttons: 1, clickCount: 1 });
  await mouse("mouseReleased", c.x, c.y, { button: "left", buttons: 0, clickCount: 1 });
  await until(() => ev(`document.activeElement === ${input}`), 3000, "the prompter's focus");
  const rows = ".mention-row";
  const count = () => ev(`document.querySelectorAll(${js(rows)}).length`);
  // "@" lists files, agents and tabs; a scratch space may have too few, so "/" (skills) is the fallback.
  let trigger = null;
  for (const t of ["@", "/"]) {
    await page.send("Input.insertText", { text: t });
    try { await until(async () => (await count()) >= 2, 3000, `the ${t} picker's rows`); trigger = t; break; } catch {
      await key("Escape", "Escape", 27);
      await key("Backspace", "Backspace", 8);
      await sleep(200);
    }
  }
  if (!trigger) throw new Error(`neither @ nor / listed two rows (${await count()})`);
  await sleep(300);
  try { await restingKeys(tag, `the ${trigger} picker (data-active)`, rows, 1); } finally {
    await key("Escape", "Escape", 27);
    await key("Backspace", "Backspace", 8);
    await ev(`(() => { document.activeElement?.blur(); return true; })()`);
    await sleep(300);
    await park();
  }
}

async function reduced(tag) {
  await motion(true);
  await sleep(300);
  const out = {};
  if (await ev(`!!(${ROW})`)) {
    const at = await center(`${ROW}.querySelector(".item-title")`);
    const { enter } = await cycle(ROW_WATCH, [ROW], at);
    out.row = fades(enter, ["acts", "trail"]);
  }
  await openPalette();
  const first = await center(OPT(0)), fourth = await center(OPT(3));
  await mouse("mouseMoved", first.x, first.y);
  await sleep(400);
  const Wx = `{ fill: [${OPT(3)}, "background-color"], sq: [${OPT(3)}, "--sq-fill"] }`;
  const sampling = ev(`window.__hover.sample(${Wx}, [${OPT(3)}], 420)`);
  await until(() => ev(`window.__hover.ready`), 3000, "the sampler");
  await sleep(30);
  await mouse("mouseMoved", fourth.x, fourth.y);
  out.menu = changed(fades(await sampling, ["fill", "sq"]));
  await closePalette();
  await motion(false);
  await sleep(300);
  const all = [...Object.values(out.row ?? {}), ...out.menu];
  row(`${tag}: under Reduce Motion the row and the ⌘K fill are at their end on the first frame`, all.length >= 2 && all.every(jumped), out);
}

/** The pointer runs down and up the sidebar while every frame's interval is read. */
async function sweep() {
  const col = await ev(`(() => { const r = document.querySelector(".item-list").getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), top: Math.max(40, Math.round(r.top)), bottom: Math.min(${H - 40}, Math.round(r.bottom)) }; })()`);
  const runs = [];
  for (let round = 0; round < 3; round++) {
    await park();
    const timing = ev(`new Promise((done) => { const t = []; const t0 = performance.now(); const longs = [];
      let o; try { o = new PerformanceObserver((l) => { for (const e of l.getEntries()) longs.push(+e.duration.toFixed(1)); }); o.observe({ type: "long-animation-frame" }); } catch {}
      const tick = (ts) => { t.push(ts); if (performance.now() - t0 < 2600) requestAnimationFrame(tick); else { o?.disconnect(); done({ t, longs }); } }; requestAnimationFrame(tick); })`);
    await sleep(100);
    for (let y = col.top; y <= col.bottom; y += 6) { await mouse("mouseMoved", col.x - 40 + ((y / 6) % 2) * 80, y); await sleep(4); }
    for (let y = col.bottom; y >= col.top; y -= 6) { await mouse("mouseMoved", col.x, y); await sleep(4); }
    const { t, longs } = await timing;
    const gaps = t.slice(1).map((x, i) => x - t[i]);
    const sorted = [...gaps].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    runs.push({ frames: t.length, medianMs: +median.toFixed(2), dropped: gaps.filter((g) => g > median * 1.5).length, worstMs: +Math.max(...gaps).toFixed(1), longFrames: longs });
  }
  const rowCount = await ev(`document.querySelectorAll('.item-list .item').length`);
  row(`sweep: the pointer down and up a sidebar of ${rowCount} rows, three times`, true, { runs, note: "dropped = frames over 1.5x the median interval" });
}

/** Screencast frames while `steps` run, at `rate` of real speed. */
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
  for (const step of steps) { await step(rate); }
  await sleep(600 / rate);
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
  } catch (err) { console.log(`FILM ${name}: ${frames.length} frames kept, no mp4 (${err.message})`); }
}

async function filmMenus() {
  await theme("dark");
  await openPalette();
  const at = [];
  for (let i = 0; i < 6; i++) { const c = await center(OPT(i)); if (c) at.push(c); }
  // Down the list and back with the pointer, one row each 250 ms.
  const pointer = at.concat([...at].reverse().slice(1)).map((p) => async (rate) => { await mouse("mouseMoved", p.x, p.y); await sleep(250 / rate); });
  const keys = [...at.slice(1).map(() => "ArrowDown"), ...at.slice(1).map(() => "ArrowUp")]
    .map((k) => async (rate) => { await key(k, k, k === "ArrowDown" ? 40 : 38); await sleep(250 / rate); });
  const instant = (on) => ev(`(() => { document.getElementById("instant-rows")?.remove(); if (${on}) { const s = document.createElement("style"); s.id = "instant-rows";
    s.textContent = ".palette-opt { transition-duration: 0s !important; }"; document.head.append(s); } return true; })()`);
  for (const [speed, rate] of [["normal", 1], ["slow", 0.25]]) {
    await mouse("mouseMoved", at[0].x, at[0].y); await sleep(300);
    await film(`menu-pointer-eased-${speed}`, pointer, rate);
    await instant(true);
    await mouse("mouseMoved", at[0].x, at[0].y); await sleep(300);
    await film(`menu-pointer-instant-${speed}`, pointer, rate);
    await instant(false);
    await mouse("mouseMoved", at[0].x, at[0].y); await sleep(300);
    await film(`menu-keys-${speed}`, keys, rate);
  }
  await closePalette();
}

try {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  await api.call("settings.set", { key: "ui.themeName.light", value: "one" });
  await api.call("settings.set", { key: "ui.themeName.dark", value: "rosepine" });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the reload");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await motion(false);
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);

  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const ids = [];
  for (let i = 0; i < SESSIONS; i++) {
    const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: `Atlas task ${i + 1}`, permissionMode: "default" });
    ids.push(session.id);
  }
  await until(() => ev(`document.querySelectorAll('.item-list .item-row').length >= 5`), 20_000, "the sidebar's rows");
  // The list shows its newest few; the sweep wants all of them.
  await ev(`(() => { const b = [...document.querySelectorAll('button')].find((e) => /^Show all/.test(e.textContent.trim())); b?.click(); return !!b; })()`);
  await until(() => ev(`document.querySelectorAll('.item-list .item-row').length >= 20`), 10_000, "every session's row");
  await ev(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes("Atlas task 1")); r?.click(); return !!r; })()`);
  await sleep(800);
  await ev(`(${probe.toString()})()`);
  if (await ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`)) throw new Error("reduced motion is on, so nothing would fade and the rows would prove nothing");

  for (const t of ["light", "dark"]) {
    await theme(t);
    await part(`${t} row`, () => rowFade(t));
    await part(`${t} section`, () => sectionFade(t));
    await part(`${t} menu`, () => menu(t));
    await part(`${t} waiting dot`, () => waitingDot(t));
    await part(`${t} menu resting`, () => menuResting(t));
    await part(`${t} picker resting`, () => pickerResting(t));
  }
  await part("reduced", () => reduced("dark"));
  await part("sweep", sweep);
  await stub();
  await app.screenshot(path.join(OUT, `${TAG}-app.png`)).catch(() => {});
  if (FILM) await part("film", filmMenus);
} catch (err) {
  row("the check ran to its end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(home, { recursive: true, force: true });
  process.exit();
}
