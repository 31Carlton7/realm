/**
 * The sub-agents tray's settle, measured: a lead waits on four sub-agents, the tray above its prompter is
 * unfolded, and one of them (then two at once) is stopped, so its row leaves the working group for the
 * ended one at the foot. Logs rows rather than asserting, so the same script runs on a build from before
 * the settle read its duration in milliseconds.
 *
 *   pnpm build && LIVE_OUT_DIR=<dir> node apps/desktop/scripts/tray-settle-live.mjs
 *
 * For each look (Rosé Pine dark, One light) and each case (a middle row, the top row, the bottom row, two rows
 * at once, a second row stopping while the first one's settle still runs, Reduce motion, a stopped row sent
 * a message so it works again, the lead starting a fifth sub-agent while one has ended, so the new working row
 * lands above the ended one, and the bottom row asking for permission, so it moves to the top as "needs you"):
 *   - every frame from the stop to 800 ms after the last row's state turned, sampled on rAF and on a
 *     ResizeObserver tick: each row's box, its computed `translate`, and its animations' timing
 *     (<out>/<look>-<case>-samples.json), with a CDP screencast of the tray (<out>/frames/<look>-<case>/);
 *   - a film at exact times: the settle's new animations are paused the moment they start and stepped
 *     every 1/60 s, a picture of the tray at each step (<out>/frames/<look>-stepped/), so a stalled
 *     renderer cannot drop the frames that matter.
 * Boots the built app quietly on a scratch HOME with the scripted agent; no turn is billed.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-tray-settle-live");
fs.mkdirSync(path.join(OUT, "frames"), { recursive: true });
const head = (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim(); } catch { return null; } })();
const rows = [];
const row = (name, observed) => {
  rows.push({ name, observed });
  console.log(`ROW ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ head, rows }, null, 2));
};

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

const W = 1440, H = 900;
const CHILDREN = ["Check the build", "Read the release notes", "Sort the test fixtures", "Tidy the changelog"];
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-tray-settle-"));
const fakeHome = path.join(scratch, "home");
fs.mkdirSync(fakeHome);
const script = path.join(scratch, "script.json");
const MORE = "Draft the summary";
fs.writeFileSync(script, JSON.stringify([
  { on: "TS asklead", emit: [
    ...CHILDREN.map((title, i) => ({ kind: "call", tool: "realm-agent__agent_start", input: { title, goal: i === 3 ? "TS child ask" : "TS child hold" } })),
    { kind: "call", tool: "realm-agent__agent_wait", input: { deferred: true } },
    { kind: "text", text: "Four sub-agents are on it. I'll read their reports when they finish." },
  ] },
  { on: "TS more", emit: [
    { kind: "call", tool: "realm-agent__agent_start", input: { title: MORE, goal: "TS child hold" } },
    { kind: "call", tool: "realm-agent__agent_wait", input: { deferred: true } },
    { kind: "text", text: "One more is on it." },
  ] },
  { on: "TS child ask", emit: [
    { kind: "tool", name: "Bash", input: { command: "sleep 20" }, result: "done", holdMs: 20_000 },
    { kind: "tool", name: "Bash", input: { command: "rm -rf build" }, needsPermission: true, asksInFullAccess: true, result: "done" },
  ] },
  { on: "TS lead", emit: [
    ...CHILDREN.map((title) => ({ kind: "call", tool: "realm-agent__agent_start", input: { title, goal: "TS child hold" } })),
    { kind: "call", tool: "realm-agent__agent_wait", input: { deferred: true } },
    { kind: "text", text: "Four sub-agents are on it. I'll read their reports when they finish." },
  ] },
  { on: "TS child hold", emit: [{ kind: "tool", name: "Bash", input: { command: "sleep 900" }, result: "done", holdMs: 900_000 }] },
]));

const app = await launchLiveApp({
  name: "tray-settle", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_SCRIPT: script, REALM_FAKE_STANDS_IN: "claude,codex" },
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada").replace(/\\/var\\/folders\\/[^\\s]+/g, "/Users/ada/tmp");
  for (const em of document.querySelectorAll(".hero-greeting em")) em.textContent = "Ada";
  return true; })()`);

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive'); h.removeAttribute('data-quiet');
    new MutationObserver(() => { h.removeAttribute('data-window-inactive'); h.removeAttribute('data-quiet'); }).observe(h, { attributes: true, attributeFilter: ['data-window-inactive', 'data-quiet'] }); return true; })()`);
}

async function setMode(api, mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
  await sleep(1200);
}

/** The open tray's box, padded, for pictures. */
const TRAY = `[...document.querySelectorAll('.prompter-stack')].find((e) => e.closest('.session-pane')?.checkVisibility())`;
const trayClip = async () => {
  const b = await ev(`(() => { const t = ${TRAY}; if (!t) return null; const r = t.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
  return b && { x: Math.max(0, b.x - 16), y: Math.max(0, b.y - 16), width: b.width + 32, height: b.height + 32 };
};

/** In the page: sample every row each frame (rAF, plus a ResizeObserver tick) from now until 800 ms after
 *  the last state turn, or `limit` ms with no turn. `pause` stops the settle's new animations as they start. */
const RECORDER = `(() => {
  const tray = ${TRAY};
  const list = tray.querySelector('.stack-agents');
  const old = new Set(document.getAnimations());
  const t0 = performance.now();
  const rec = { epoch0: performance.timeOrigin + t0, samples: [], turns: [], startState: null, paused: [] };
  const read = (src) => {
    const t = +(performance.now() - t0).toFixed(2);
    const lb = list.getBoundingClientRect();
    const rs = [...list.querySelectorAll('[data-agent-id]')].map((r) => {
      const b = r.getBoundingClientRect();
      const text = [...r.querySelectorAll('.stack-agent-who, .stack-agent-step')].map((e) => { const x = e.getBoundingClientRect(); return [+(x.top - lb.top).toFixed(2), +(x.bottom - lb.top).toFixed(2), +(x.left - lb.left).toFixed(2), +(x.right - lb.left).toFixed(2)]; });
      return { id: r.dataset.agentId, state: r.dataset.state, top: +(b.top - lb.top).toFixed(2), bottom: +(b.bottom - lb.top).toFixed(2), layoutTop: r.offsetTop,
        translate: getComputedStyle(r).translate, opacity: +getComputedStyle(r).opacity, text,
        anims: r.getAnimations().map((a) => { const tm = a.effect?.getTiming?.() ?? {}; return { duration: tm.duration, delay: tm.delay, currentTime: a.currentTime == null ? null : +(+a.currentTime).toFixed(2), playState: a.playState }; }) };
    });
    const key = rs.map((r) => r.id + ':' + r.state).join(' ');
    if (rec.startState === null) rec.startState = key;
    const last = rec.samples.at(-1);
    if (last && last.key !== key) rec.turns.push(t);
    rec.samples.push({ t, src, key, rows: rs });
  };
  window.__settle = rec;
  rec.done = new Promise((done) => {
    const ro = new ResizeObserver(() => read('ro'));
    ro.observe(list); for (const r of list.children) ro.observe(r);
    const mo = new MutationObserver(() => {
      if (!rec.pause) return;
      for (const a of document.getAnimations()) if (!old.has(a) && list.contains(a.effect?.target ?? null) && !rec.paused.includes(a)) { a.pause(); a.currentTime = 0; rec.paused.push(a); }
    });
    mo.observe(list, { attributes: true, subtree: true, childList: true });
    const tick = () => {
      read('raf');
      const since = rec.turns.length ? performance.now() - t0 - rec.turns.at(-1) : 0;
      if ((rec.turns.length && since > 800) || (!rec.turns.length && performance.now() - t0 > rec.limit)) {
        ro.disconnect(); mo.disconnect(); done(true); return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  return true;
})()`;

/** Frame-to-frame numbers from one case's samples. */
function summarise(rec) {
  const raf = rec.samples.filter((s) => s.src === "raf");
  const t0 = rec.turns[0] ?? null;
  if (t0 === null) return { turned: false };
  const after = rec.samples.filter((s) => s.t >= t0 - 0.01);
  const rafAfter = raf.filter((s) => s.t >= t0 - 0.01);
  // Biggest step any one row takes between two drawn frames, and the frame gaps (CI stalls). A row at no
  // opacity is not drawn, so it overlaps nothing and takes no step; older builds have no opacity in their samples.
  const drawn = (r) => (r.opacity ?? 1) > 0.02;
  let step = { px: 0, at: null, id: null };
  const gaps = [];
  for (let i = 1; i < rafAfter.length; i++) {
    gaps.push(+(rafAfter[i].t - rafAfter[i - 1].t).toFixed(1));
    for (const r of rafAfter[i].rows) {
      const was = rafAfter[i - 1].rows.find((x) => x.id === r.id);
      if (was && drawn(was) && drawn(r) && Math.abs(r.top - was.top) > step.px) step = { px: +Math.abs(r.top - was.top).toFixed(2), at: +(rafAfter[i].t - t0).toFixed(1), id: r.id.slice(-6) };
    }
  }
  // The step from the last frame before the turn to the first after it, too.
  const before = [...raf].reverse().find((s) => s.t < t0);
  if (before && rafAfter[0]) for (const r of rafAfter[0].rows) {
    const was = before.rows.find((x) => x.id === r.id);
    if (was && drawn(was) && drawn(r) && Math.abs(r.top - was.top) > step.px) step = { px: +Math.abs(r.top - was.top).toFixed(2), at: +(rafAfter[0].t - t0).toFixed(1), id: r.id.slice(-6) };
  }
  const overlapFrames = [], textFrames = [];
  for (const s of after) {
    const shown = s.rows.filter(drawn);
    for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) {
      const a = shown[i], b = shown[j];
      const ov = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ov > 1) overlapFrames.push({ t: +(s.t - t0).toFixed(1), src: s.src, px: +ov.toFixed(1), pair: [a.id.slice(-6), b.id.slice(-6)] });
      const hit = a.text.some((x) => b.text.some((y) => Math.min(x[1], y[1]) - Math.max(x[0], y[0]) > 1 && Math.min(x[3], y[3]) - Math.max(x[2], y[2]) > 1));
      if (hit) textFrames.push({ t: +(s.t - t0).toFixed(1), src: s.src, pair: [a.id.slice(-6), b.id.slice(-6)] });
    }
  }
  const anims = after.flatMap((s) => s.rows.flatMap((r) => r.anims));
  const moving = after.filter((s) => s.rows.some((r) => r.anims.some((a) => a.playState === "running") || (r.translate !== "none" && r.translate !== "0px") || (r.opacity ?? 1) < 0.99));
  const lastMove = moving.at(-1)?.t ?? t0;
  const final = after.at(-1);
  const settledAt = (() => { // the first frame from which every row is at its final top
    for (let i = 0; i < after.length; i++) if (after.slice(i).every((s) => s.rows.every((r) => Math.abs(r.top - (final.rows.find((x) => x.id === r.id)?.top ?? r.top)) < 0.5))) return +(after[i].t - t0).toFixed(1);
    return null;
  })();
  const shownAt = (() => { // ...and fully drawn: the whole settle, a fade included
    for (let i = 0; i < after.length; i++) if (after.slice(i).every((s) => s.rows.every((r) => (r.opacity ?? 1) >= 0.99 && Math.abs(r.top - (final.rows.find((x) => x.id === r.id)?.top ?? r.top)) < 0.5))) return +(after[i].t - t0).toFixed(1);
    return null;
  })();
  return {
    turned: true, turns: rec.turns.map((t) => +(t - t0).toFixed(1)), framesAfter: rafAfter.length,
    gapMs: { max: Math.max(0, ...gaps), median: gaps.length ? [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)] : null, over50: gaps.filter((g) => g > 50).length },
    biggestStep: step,
    overlap: { frames: overlapFrames.length, maxPx: Math.max(0, ...overlapFrames.map((f) => f.px)), first: overlapFrames[0] ?? null, last: overlapFrames.at(-1) ?? null },
    textOnText: { frames: textFrames.length, first: textFrames[0] ?? null, last: textFrames.at(-1) ?? null },
    animTiming: [...new Set(anims.map((a) => `${a.duration}/${a.delay}`))],
    lastAnimatedMs: +(lastMove - t0).toFixed(1), settledAtMs: settledAt, shownAtMs: shownAt,
    settleMs: shownAt === null ? null : Math.max(0, +(shownAt - Math.max(0, ...rec.turns.map((t) => t - t0))).toFixed(1)),
    order: { from: rec.startState.split(" ").map((k) => k.slice(-14)), to: final.key.split(" ").map((k) => k.slice(-14)) },
  };
}

/** A screencast of the page, every frame kept as a JPEG with its time. */
let filming = null;
page.on("Page.screencastFrame", (f) => {
  page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  if (!filming) return;
  const file = path.join(filming.dir, `f${String(filming.frames.length).padStart(4, "0")}.jpg`);
  fs.writeFileSync(file, Buffer.from(f.data, "base64"));
  filming.frames.push({ file: path.basename(file), epochMs: f.metadata.timestamp * 1000 });
});

/** A lead with four sub-agents holding, open, its tray unfolded; returns the rows' ids top to bottom. */
let leads = 0;
let lead = null;
async function leadWithTray(api, space, trigger = "TS lead") {
  const title = `Release prep ${++leads}`;
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title, permissionMode: "bypassPermissions" });
  lead = session.id;
  await api.call("sessions.send", { id: session.id, text: trigger, attachments: [], mentions: [] });
  await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle", 30_000, `${title} settles`);
  await until(() => ev(`(() => { const b = [...document.querySelectorAll('.item-list .item-row')].find((x) => x.textContent.includes(${js(title)})); if (!b) return false; b.click(); return true; })()`), 20_000, `the row of ${title}`);
  await until(() => ev(`(() => { const t = ${TRAY}; if (!t) return false; if (!t.hasAttribute('data-open')) t.parentElement.querySelector('.prompter-queue-pill')?.click(); return t.hasAttribute('data-open') && t.querySelectorAll('.stack-agent').length === 4; })()`), 30_000, `the tray of ${title}`);
  await until(() => ev(`[...${TRAY}.querySelectorAll('.stack-agent')].every((r) => r.dataset.state === 'working')`), 30_000, "four working rows");
  await sleep(900);
  await stub();
  return ev(`[...${TRAY}.querySelectorAll('.stack-agent')].map((r) => r.dataset.agentId)`);
}

/** Stop `ids` (all in one go), recording the tray until it has settled. */
async function runCase(api, ids, { name, pause = false, film = false, gapMs = 0, act = null, limitMs = 15_000 }) {
  await ev(RECORDER);
  await ev(`(() => { window.__settle.limit = ${limitMs}; window.__settle.pause = ${pause}; return true; })()`);
  let dir = null;
  if (film) {
    dir = path.join(OUT, "frames", name);
    fs.mkdirSync(dir, { recursive: true });
    filming = { dir, frames: [] };
    await page.send("Page.startScreencast", { format: "jpeg", quality: 90, everyNthFrame: 1 });
    await sleep(250);
  }
  const sent = Date.now();
  if (act) await act();
  else if (gapMs) for (const [i, id] of ids.entries()) {
    if (i) await ev(`new Promise((done) => { const r = window.__settle, t0 = r.epoch0 - performance.timeOrigin; const wait = () => (r.turns.length && performance.now() - t0 - r.turns[0] >= ${gapMs}) ? done(true) : requestAnimationFrame(wait); wait(); })`);
    await api.call("sessions.interrupt", { id });
  }
  else await Promise.all(ids.map((id) => api.call("sessions.interrupt", { id })));
  await until(() => ev(`window.__settle.turns.length > 0 || performance.now() - (window.__settle.epoch0 - performance.timeOrigin) > ${limitMs}`), limitMs + 5_000, `${name}: a turn`);
  if (!pause) await ev(`window.__settle.done`);
  if (film) {
    await sleep(200);
    await page.send("Page.stopScreencast");
    fs.writeFileSync(path.join(dir, "events.json"), JSON.stringify({ sentEpochMs: sent, frames: filming.frames }, null, 2));
    filming = null;
  }
  return sent;
}

/** Stop a lead's other sub-agents, so the held ones never reach the cap on agents running at once. */
const release = (api, ids) => Promise.all(ids.map((id) => api.call("sessions.interrupt", { id }).catch(() => {}))).then(() => sleep(1500));

try {
  await emulate();
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries({ "ui.themeName.light": "one", "ui.themeName.dark": "rosepine" })) await api.call("settings.set", { key, value });
  // The first-run session holds the window in its ready view until it has a message; a reload shows the
  // sessions made over RPC in the sidebar.
  const [first] = await api.call("sessions.listAllFull", {});
  await api.call("sessions.setAgent", { id: first.id, agentKind: "fake" }).catch(() => {});
  await api.call("sessions.send", { id: first.id, text: "hello", attachments: [], mentions: [] }).catch(() => {});
  await sleep(1500);
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector(".app-rail, textarea")`), 30_000, "the window after a reload");
  await sleep(1500);
  await emulate();
  await ev(`(() => { for (const b of document.querySelectorAll('.whats-new button[aria-label^="Close"], .whats-new .btn')) { b.click(); break; } return true; })()`);
  const [space] = await api.call("spaces.list", {});
  // The runner asks for reduced motion, which shortens --dur-move; read the tokens with it lifted.
  await ev(`window.realm.motion.set("off")`);
  await sleep(400);
  const tokens = await ev(`(() => { const s = getComputedStyle(document.documentElement); return { move: s.getPropertyValue('--dur-move').trim(), pop: s.getPropertyValue('--dur-pop').trim(), ease: s.getPropertyValue('--ease-out').trim() }; })()`);
  row("tokens as the stylesheet writes them", tokens);

  for (const [mode, theme] of [["dark", "rosepine"], ["light", "one"]]) {
    await setMode(api, mode);
    const look = `${mode}-${theme}`;
    for (const c of [
      { case: "one", stop: [1], motion: "off", what: "a middle row stops" },
      { case: "top", stop: [0], motion: "off", what: "the top row stops" },
      { case: "bottom", stop: [3], motion: "off", what: "the bottom row stops" },
      { case: "two", stop: [0, 1], motion: "off", what: "two rows stop at once" },
      { case: "mid-move", stop: [0, 1], gapMs: 90, motion: "off", what: "a second row stops 90 ms into the first one's settle" },
      { case: "reduce", stop: [1], motion: "on", what: "a middle row stops under Reduce motion" },
      { case: "restart", stop: [1], restart: true, motion: "off", what: "a stopped row is sent a message and works again" },
      { case: "new-row", stop: [1], more: true, motion: "off", what: "the lead starts a sub-agent while one has ended" },
      { case: "needs-you", stop: [], ask: true, motion: "off", what: "the bottom row asks for permission and moves to the top" },
    ]) {
      await ev(`window.realm.motion.set(${js(c.motion)})`);
      await sleep(400);
      const reduced = await ev(`matchMedia('(prefers-reduced-motion: reduce)').matches`);
      const ids = await leadWithTray(api, space, c.ask ? "TS asklead" : "TS lead");
      const clip = await trayClip();
      const name = `${look}-${c.case}`;
      if (c.restart || c.more) {
        await api.call("sessions.interrupt", { id: ids[c.stop[0]] });
        await until(() => ev(`${TRAY}.querySelector('[data-agent-id=${js(ids[c.stop[0]])}]')?.dataset.state !== 'working'`), 20_000, `${name}: the row stops`);
        await sleep(1500);
      }
      // The asking row turns on its own, about 20 s after it started; the case only records.
      const act = c.restart ? () => api.call("sessions.send", { id: ids[c.stop[0]], text: "TS child hold", attachments: [], mentions: [] })
        : c.more ? () => api.call("sessions.send", { id: lead, text: "TS more", attachments: [], mentions: [] })
        : c.ask ? async () => {} : null;
      const sent = await runCase(api, c.stop.map((i) => ids[i]), { name, film: true, gapMs: c.gapMs, act, limitMs: c.ask ? 40_000 : 15_000 });
      const rec = await ev(`(() => { const r = window.__settle; return { epoch0: r.epoch0, samples: r.samples, turns: r.turns, startState: r.startState }; })()`);
      fs.writeFileSync(path.join(OUT, `${name}-samples.json`), JSON.stringify({ ids, clip, sentEpochMs: sent, reduced, ...rec }, null, 2));
      await release(api, [...new Set([...ids, ...await ev(`[...${TRAY}.querySelectorAll('.stack-agent')].map((r) => r.dataset.agentId)`)])]);
      row(`${look} · ${c.what}`, { reduced, ...summarise(rec) });
    }
    await ev(`window.realm.motion.set("off")`);
    await sleep(400);

    /* The film at exact times: one row stops, the settle's animations are held at 0 and stepped. */
    const ids = await leadWithTray(api, space);
    const clip = await trayClip();
    await runCase(api, [ids[0]], { name: `${look}-stepped`, pause: true });
    await sleep(100);
    const held = await ev(`window.__settle.paused.map((a) => { const t = a.effect.getTiming(); return { target: a.effect.target?.dataset?.agentId?.slice(-6) ?? a.effect.target?.className ?? null, duration: t.duration, delay: t.delay }; })`);
    const span = Math.max(560, ...held.map((h) => (Number(h.duration) || 0) + (Number(h.delay) || 0) + 40));
    const dir = path.join(OUT, "frames", `${look}-stepped`);
    fs.mkdirSync(dir, { recursive: true });
    const frames = [];
    await stub();
    for (let i = 0; i * (1000 / 60) <= span; i++) {
      const t = +(i * (1000 / 60)).toFixed(2);
      await ev(`(() => { for (const a of window.__settle.paused) a.currentTime = ${t}; return true; })()`);
      const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 2 } });
      const file = `s${String(i).padStart(3, "0")}.png`;
      fs.writeFileSync(path.join(dir, file), Buffer.from(data, "base64"));
      const tops = await ev(`[...${TRAY}.querySelectorAll('.stack-agent')].map((r) => ({ id: r.dataset.agentId.slice(-6), top: +r.getBoundingClientRect().top.toFixed(2), translate: getComputedStyle(r).translate }))`);
      frames.push({ file, t, tops });
    }
    for (const t of [0, 60, 120, 200, 320, 460]) {
      await ev(`(() => { for (const a of window.__settle.paused) a.currentTime = ${t}; return true; })()`);
      const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 2 } });
      fs.writeFileSync(path.join(dir, `still-${String(t).padStart(3, "0")}ms.png`), Buffer.from(data, "base64"));
    }
    await ev(`(() => { for (const a of window.__settle.paused) a.play(); return true; })()`);
    fs.writeFileSync(path.join(dir, "events.json"), JSON.stringify({ clip, held, frames }, null, 2));
    await release(api, ids);
    row(`${look} · stepped film`, { held, frames: frames.length, spanMs: span });
  }
  api.close();
  console.log(`DONE ${rows.length} rows`);
} catch (err) {
  console.log("FAILED", String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
  process.exitCode = 2;
} finally {
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
