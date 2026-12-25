/**
 * Live check for the three games under a failed load's Reload: Runner, Climber and Rally
 * (run with: pnpm build && node apps/desktop/scripts/offline-games-live.mjs;
 *  LIVE_OUT=<folder> keeps the pictures, the clips and results.json there).
 *
 * Boots the BUILT app quietly on a scratch home (`launchLiveApp`) with the fake engine, goes through
 * first run without sending its Ready draft (that one goes to the real Claude), opens a browser tab in
 * a fake session, and:
 *
 *   1. Loads a closed localhost port three times, a page that answers in between: each refused page
 *      offers the next game in turn (Runner, Climber, Rally), Reload first and the only filled button.
 *   2. Next game switches on the spot, round to the first again, and keeps focus on the game.
 *   3. Each game starts on Space in the canvas, takes its keys (real CDP key events, steered by
 *      reading the game's own state: a person watching the screen), and scores. Pictures mid-play,
 *      dark and light, and short clips of each.
 *   4. A window blur pauses each game (Resume, the score held, no frames drawn), and Resume carries
 *      on.
 *   5. Each game's best is kept: in its own key, and shown again when the game comes back round.
 *   6. Frame time while playing, and the pane narrow.
 *
 * Nothing is billed: every session is the fake engine and nothing is typed into a composer.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "realm-offline-games-"));
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const say = (s) => console.log(s);
const row = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  results.push({ name, ok, detail });
  say(`${ok ? "PASS" : "FAIL"} ${name}${detail === undefined ? "" : " " + JSON.stringify(detail)}`);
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

// A page that answers, so each refused load is a fresh error page, and a port nobody listens on.
const site = createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end("<title>Up</title><body>Up</body>"); });
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const UP = `http://127.0.0.1:${site.address().port}/`;
const CLOSED = await freePort();
const DOWN = `http://localhost:${CLOSED}/`;

const W = 1440, H = 900;
const app = await launchLiveApp({ name: "offline-games", inspect: true });
const page = app.page;
say(`scratch home ${app.home}; out ${OUT}`);

const PANE = `[...document.querySelectorAll('.browser-pane')].find((p) => p.offsetParent !== null)`;
const GAME = `${PANE}?.querySelector('.browser-runner')`;
/** What the game row shows, read off the DOM. */
const shown = () => page.eval(`(() => {
  const g = ${GAME};
  if (!g) return null;
  const err = ${PANE}.querySelector('.browser-error');
  const canvas = g.querySelector('canvas');
  return {
    name: g.getAttribute('aria-label'),
    buttons: [...err.querySelectorAll('button')].map((b) => ({ text: b.textContent, primary: b.classList.contains('primary') })),
    play: g.querySelector('.browser-runner-play').textContent,
    score: Number(g.querySelector('.browser-runner-score span').textContent),
    best: Number(g.querySelector('.browser-runner-best').textContent.replace(/\\D/g, '')),
    focused: document.activeElement === canvas,
    width: Math.round(canvas.getBoundingClientRect().width),
  };
})()`);
/** The game's own state, read through React's fibre from the canvas: the picture a person sees, as
 *  numbers, so the driver below can play as they would. Read only; nothing is written through it. */
const peek = (expr) => page.eval(`(() => {
  const canvas = ${GAME}?.querySelector('canvas');
  const key = canvas && Object.keys(canvas).find((k) => k.startsWith('__reactFiber$'));
  let f = key && canvas[key];
  while (f && typeof f.type !== 'function') f = f.return;
  // OfflineGame's hooks, in order: the canvas ref, then the view's.
  const view = f?.memoizedState?.next?.memoizedState?.current;
  if (!view) return null;
  return ${expr};
})()`);

const VK = { " ": 32, ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 };
const CODE = { " ": "Space" };
const keyEv = (type, k) => page.send("Input.dispatchKeyEvent", { type, key: k, code: CODE[k] ?? k, windowsVirtualKeyCode: VK[k], ...(type === "keyDown" && k === " " ? { text: " " } : {}) });
const tap = async (k) => { await keyEv("keyDown", k); await keyEv("keyUp", k); };
const focusGame = () => page.eval(`(() => { const c = ${GAME}.querySelector('canvas'); c.focus(); return document.activeElement === c; })()`);
const clickButton = async (text) => {
  const p = await page.eval(`(() => { const b = [...${GAME}.querySelectorAll('button')].find((b) => b.textContent === ${JSON.stringify(text)}); const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) {
    await page.send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : 1 });
  }
  await sleep(250);
};
const go = async (address) => {
  await page.eval(`(() => {
    const input = ${PANE}.querySelector('.browser-address input');
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(address)});
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.closest("form").requestSubmit(); return true; })()`);
};
const errorCode = () => page.eval(`${PANE}?.querySelector('.browser-error-code')?.textContent ?? null`);

const clip = async () => page.eval(`(() => { const b = ${PANE}.closest('.panel') ?? ${PANE}; const r = b.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
const gameClip = async () => page.eval(`(() => { const r = ${GAME}.getBoundingClientRect(); return { x: r.x - 24, y: r.y - 24, width: r.width + 48, height: r.height + 48 }; })()`);
const shots = [];
async function shot(name, area) {
  const ground = await page.eval(`(() => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--page').trim();
    c.fillRect(0, 0, 1, 1); const [r, g, b] = c.getImageData(0, 0, 1, 1).data; return { r, g, b, a: 1 }; })()`);
  await page.send("Emulation.setDefaultBackgroundColorOverride", { color: ground });
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...(area ?? (await clip())), scale: 1 } });
  const file = path.join(OUT, `${name}.png`);
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  shots.push(file);
  say(`SCREENSHOT ${file}`);
}

/** A short clip of the game while `drive` plays it: frames captured as fast as CDP gives them, made
 *  into a GIF by ffmpeg when it is on the machine. */
async function record(name, ms, drive) {
  const id = name.split("-")[0];
  const play = async (left) => { const end = Date.now() + left; while (Date.now() < end) { await drive(end - Date.now()); if (Date.now() < end) { await tap(" "); await sleep(150); } } };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `realm-clip-${name}-`));
  const area = await gameClip();
  let n = 0, stop = false;
  const t0 = Date.now();
  const grab = (async () => {
    while (!stop) {
      const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...area, scale: 1 } });
      fs.writeFileSync(path.join(dir, `f${String(n++).padStart(4, "0")}.png`), Buffer.from(data, "base64"));
    }
  })();
  await play(ms);
  void id;
  stop = true;
  await grab;
  const fps = Math.max(4, Math.round((n * 1000) / (Date.now() - t0)));
  const gif = path.join(OUT, `${name}.gif`);
  try {
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-framerate", String(fps), "-i", path.join(dir, "f%04d.png"),
      "-vf", "scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=bayer:bayer_scale=4", gif]);
    say(`CLIP ${gif} (${n} frames at ${fps} fps)`);
  } catch (e) { say(`no clip for ${name}: ${e.message}`); }
  fs.rmSync(dir, { recursive: true, force: true });
}

async function frameTimes(ms) {
  const deltas = await page.eval(`new Promise((resolve) => { const ds = []; let last = 0; const t0 = performance.now();
    const f = (t) => { if (last) ds.push(t - last); last = t; if (t - t0 < ${ms}) requestAnimationFrame(f); else resolve(ds); }; requestAnimationFrame(f); })`);
  const sorted = [...deltas].sort((a, b) => a - b);
  const q = (p) => Number(sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))].toFixed(2));
  return { frames: deltas.length, medianMs: q(0.5), p95Ms: q(0.95), over20ms: deltas.filter((d) => d > 20).length };
}

/* ── The drivers: each plays its game for `ms` with real keys, reading the state as a person reads
      the screen. ─────────────────────────────────────────────────────────────────────────────── */
const held = new Set();
const hold = async (k, on) => {
  if (on && !held.has(k)) { held.add(k); await keyEv("keyDown", k); }
  if (!on && held.has(k)) { held.delete(k); await keyEv("keyUp", k); }
};
const letGo = async () => { for (const k of [...held]) await hold(k, false); };

async function playRunner(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const s = await peek(`(() => { const r = view.run; const near = r.things.filter((t) => (t.kind === 'spike' || (t.kind === 'critter' && t.alive)) && t.x > r.x + 4 && t.x < r.x + r.speed * 0.32); return { over: r.over, jump: r.grounded && near.length > 0 }; })()`);
    if (!s || s.over) break;
    if (s.jump) await tap(" ");
    await sleep(16);
  }
}

async function playClimber(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const s = await peek(`(() => { const c = view.climb; const apex = c.y + Math.max(0, c.vy) ** 2 / 1960;
      const next = c.leaves.filter((l) => !l.broken && l.y < apex - 3).sort((a, b) => b.y - a.y)[0];
      let d = next ? (next.x - c.x) : 0; if (d > 150) d -= 300; if (d < -150) d += 300; return { over: c.over, d }; })()`);
    if (!s || s.over) break;
    await hold("ArrowRight", s.d > 4);
    await hold("ArrowLeft", s.d < -4);
    await sleep(16);
  }
  await letGo();
}

async function playRally(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const s = await peek(`(() => { const r = view.rally; const goal = r.vx < 0 && r.serveIn === 0 ? r.by : 70; return { over: r.over, d: goal - r.you }; })()`);
    if (!s || s.over) break;
    await hold("ArrowUp", s.d > 5);
    await hold("ArrowDown", s.d < -5);
    await sleep(16);
  }
  await letGo();
}

/** Lose on purpose, so the round ends and its score is kept. */
const LOSE = {
  runner: async () => until(async () => (await shown()).play === "Play again", 60_000, "the run to end"),
  climber: async () => { await hold("ArrowLeft", true); await until(async () => (await shown()).play === "Play again", 60_000, "the climb to end"); await letGo(); },
  rally: async () => {
    const end = Date.now() + 60_000;
    while (Date.now() < end && (await shown()).play !== "Play again") {
      const s = await peek(`(() => { const r = view.rally; return { d: (r.by > 70 ? 20 : 120) - r.you }; })()`);
      await hold("ArrowUp", s.d > 5); await hold("ArrowDown", s.d < -5);
      await sleep(30);
    }
    await letGo();
  },
};
/** Make sure the game is in play (picking up a paused one, or starting another), then play `ms`. */
async function ensurePlaying(id, ms) {
  await focusGame();
  const s = await shown();
  if (s.play === "Resume") await clickButton("Resume");
  else if (s.play !== "Pause") { await tap(" "); await until(async () => (await shown()).play === "Pause", 3000, `${id} started again`); }
  await PLAY[id](ms);
  if ((await shown()).play !== "Pause") { await tap(" "); await sleep(100); }
}
const PLAY = { runner: playRunner, climber: playClimber, rally: playRally };
const ID = { "Runner game": "runner", "Climber game": "climber", "Rally game": "rally" };

try {
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Realm");
  await until(async () => page.eval(FIND_STORE), 10_000, "the renderer's store");
  // Out of first run's Ready screen without sending its draft, which goes to the real Claude.
  await page.eval(`(() => { window.__liveStore.setState({ onboardingSessionId: null }); return true; })()`);
  // The window is unfocused behind the person's own, so Realm would mark it quiet, which pauses a game,
  // as it should for a window nobody looks at. Held off here, so the games can be played.
  await page.eval(`(() => {
    const root = document.documentElement;
    const set = root.setAttribute.bind(root);
    root.setAttribute = (n, v) => { if (n !== "data-quiet" && n !== "data-window-inactive") set(n, v); };
    root.removeAttribute("data-quiet"); root.removeAttribute("data-window-inactive");
    return true; })()`);
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Games live check" });
  await page.eval(`window.__liveStore.getState().revealSession(${JSON.stringify(session.id)}, ${JSON.stringify(space.id)}).then(() => true)`);
  await sleep(800);
  await page.eval(`(() => { const s = window.__liveStore.getState(); s.run(() => s.newBrowser()); return true; })()`);
  await until(async () => page.eval(`!!${PANE}?.querySelector('.browser-address input')`), 15_000, "a browser tab");

  // ── 1. Each refused page offers the next game ────────────────────────────────────────────────
  const order = [];
  for (let i = 0; i < 3; i++) {
    await go(UP);
    await until(async () => (await errorCode()) === null && (await page.eval(`${PANE}.querySelector('.browser-address input').value`)).includes("127.0.0.1"), 15_000, "the page that answers");
    await sleep(400);
    await go(DOWN);
    await until(async () => (await errorCode()) === "ERR_CONNECTION_REFUSED", 15_000, "the refused page");
    const s = await until(() => shown(), 5000, "the game");
    order.push(s.name);
    if (i === 0) {
      row("Reload is first and the only filled button", s.buttons[0].text === "Reload" && s.buttons.filter((b) => b.primary).length === 1, s.buttons);
      row("the game does not take focus from the page", !s.focused, s);
    }
  }
  row("each refused page offers the next game in turn", JSON.stringify(order) === JSON.stringify(["Runner game", "Climber game", "Rally game"]), order);

  // ── 2. Next game, round to the first ─────────────────────────────────────────────────────────
  await focusGame();
  const switched = [];
  for (let i = 0; i < 3; i++) { await clickButton("Next game"); switched.push((await shown()).name); }
  const after = await shown();
  row("Next game goes round the three, keeping focus on the game", JSON.stringify(switched) === JSON.stringify(["Runner game", "Climber game", "Rally game"]) && after.focused, { switched, focused: after.focused });
  // Back to the runner, to play them in order.
  await clickButton("Next game");

  const scores = {};
  for (const name of ["Runner game", "Climber game", "Rally game"]) {
    const id = ID[name];
    row(`${id}: is the game shown`, (await shown()).name === name, (await shown()).name);
    await shot(`${id}-idle-dark`);
    // ── 3. Start, play, score ──────────────────────────────────────────────────────────────────
    await focusGame();
    await tap(" ");
    await until(async () => (await shown()).play === "Pause", 3000, `${id} started`);
    await PLAY[id](2500);
    const s1 = await shown();
    row(`${id}: starts on Space, takes its keys and scores`, s1.play === "Pause" && s1.score > 0, s1);
    const [t] = await Promise.all([frameTimes(1500), PLAY[id](1500)]);
    row(`${id}: frames hold the display's rate while playing (p95 under 20 ms)`, t.p95Ms < 20, t);
    await shot(`${id}-midplay-dark`);
    // ── 4. A blur pauses, Resume carries on ────────────────────────────────────────────────────
    await ensurePlaying(id, 500);
    await letGo();
    await page.eval(`(() => { window.dispatchEvent(new Event('blur')); return true; })()`);
    await sleep(150);
    const p1 = await shown();
    // Count the view's paints while it is paused, wrapping the one method on this instance only.
    await peek(`(() => { view.__paints = []; const o = Object.getPrototypeOf(view).paint ?? view.paint; view.paint = function () { view.__paints.push(new Error().stack.split("\\n").slice(2, 5).join(" | ")); return o.call(this); }; return true; })()`);
    const frames = await page.eval(`new Promise((resolve) => { const c = ${GAME}.querySelector('canvas'); const ctx = c.getContext('2d'); let a = ctx.getImageData(0, 0, c.width, c.height).data;
      const early = a; setTimeout(() => { a = ctx.getImageData(0, 0, c.width, c.height).data; let d0 = 0; for (let i = 0; i < a.length; i += 97) if (a[i] !== early[i]) d0++; window.__d0 = d0; }, 700);
      setTimeout(() => { const b = ctx.getImageData(0, 0, c.width, c.height).data; let diff = 0; for (let i = 0; i < a.length; i += 97) if (a[i] !== b[i]) diff++; resolve(diff); }, 1400); })`);
    const d0 = await page.eval("window.__d0");
    const p2 = await shown();
    // Paused: no frame is drawn (paint is counted for the window), and the canvas holds still once its
    // last frame has landed (the second window; the first, read at once, is reported as found).
    const paints = await peek("view.__paints");
    row(`${id}: a window blur pauses it: Resume, the score held, no frame drawn, the picture still`, p1.play === "Resume" && p1.score === p2.score && frames === 0 && paints?.length === 0, { play: p1.play, s1: p1.score, s2: p2.score, changedSamples: frames, state: await peek("view.state"), paints, firstWindow: d0 });
    await shot(`${id}-paused-dark`);
    if ((await shown()).play === "Resume") await clickButton("Resume");
    const r1 = await shown();
    await PLAY[id](1200);
    const r2 = await shown();
    row(`${id}: Resume carries on from where it was`, r1.play !== "Resume" && r2.score >= p2.score, { before: p2.score, after: r2.score, play: r1.play });
    // Light, mid-play.
    await page.eval(`window.__liveStore.getState().setThemePref("light").then(() => true)`);
    await sleep(500);
    await ensurePlaying(id, 900);
    await shot(`${id}-midplay-light`);
    await record(`${id}-light`, 3500, PLAY[id]);
    await page.eval(`window.__liveStore.getState().setThemePref("dark").then(() => true)`);
    await sleep(400);
    await ensurePlaying(id, 200);
    await record(`${id}-dark`, 3500, PLAY[id]);
    // ── 5. The best is kept ────────────────────────────────────────────────────────────────────
    await ensurePlaying(id, 200);
    await LOSE[id]();
    const over = await shown();
    scores[id] = over.best;
    const stored = Number(await page.eval(`localStorage.getItem(${JSON.stringify(`realm.${id}.best`)})`));
    row(`${id}: the round ends, and its best is kept in its own key`, over.play === "Play again" && over.best >= over.score && stored === over.best && stored > 0, { over, stored });
    await shot(`${id}-over-dark`);
    await clickButton("Next game");
  }

  // Each best comes back with its game, and the next page goes on from the last shown.
  const bests = {};
  for (let i = 0; i < 3; i++) { const s = await shown(); bests[ID[s.name]] = s.best; await clickButton("Next game"); }
  row("each game shows its own best when it comes round again", ["runner", "climber", "rally"].every((id) => bests[id] === scores[id]), { bests, scores });
  await go(UP);
  await until(async () => (await errorCode()) === null, 15_000, "the page that answers");
  await go(DOWN);
  await until(async () => (await errorCode()) === "ERR_CONNECTION_REFUSED", 15_000, "the refused page");
  const kept = await until(() => shown(), 5000, "the game");
  row("the best survives a new error page", kept.best === scores[ID[kept.name]], { kept, scores });

  // ── 6. Narrow ────────────────────────────────────────────────────────────────────────────────
  await page.send("Emulation.setDeviceMetricsOverride", { width: 900, height: H, deviceScaleFactor: 2, mobile: false });
  await sleep(800);
  for (let i = 0; i < 3; i++) {
    const s = await shown();
    const id = ID[s.name];
    await focusGame();
    await tap(" ");
    await PLAY[id](1500);
    await shot(`${id}-narrow-dark`);
    await page.eval(`(() => { window.dispatchEvent(new Event('blur')); return true; })()`);
    const bar = await page.eval(`(() => { const b = ${GAME}.querySelector('.browser-runner-bar'); const g = ${GAME}; return { bar: b.scrollWidth <= b.clientWidth + 1, inside: [...b.children].every((c) => c.getBoundingClientRect().right <= g.getBoundingClientRect().right + 1) }; })()`);
    row(`${id}: narrow pane, the row under the game fits`, bar.bar && bar.inside, { ...bar, width: s.width });
    await clickButton("Next game");
  }
  // ── The narrowest pane: the rally's court fits across, both leaves on the canvas ─────────────
  await page.send("Emulation.setDeviceMetricsOverride", { width: 620, height: H, deviceScaleFactor: 2, mobile: false });
  await sleep(800);
  while ((await shown()).name !== "Rally game") await clickButton("Next game");
  await focusGame();
  await tap(" ");
  await PLAY.rally(1200);
  const fit = await peek(`(() => { const r = view.rally; const k = Math.min(view.height / 170, view.width / (r.width + 40)); return { canvas: view.width, court: Math.round(r.width * k), fits: r.width * k <= view.width }; })()`);
  row("rally: in the narrowest pane the whole court fits on the canvas", fit?.fits === true, fit);
  await shot("rally-tiny-dark");
} catch (e) {
  row("the check ran to the end", false, String(e?.stack ?? e));
} finally {
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ results, shots }, null, 2));
  await app.stop();
  site.close();
  say(`results ${path.join(OUT, "results.json")}`);
}
