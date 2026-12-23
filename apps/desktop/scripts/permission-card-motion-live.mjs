/**
 * Live check and recording: how the transcript's own permission card arrives and leaves.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/permission-card-motion-live.mjs
 *
 * Boots the BUILT app quietly on a scratch HOME and home with the scripted agent standing in for every
 * engine (nothing is billed), in the owner's look: One light and Rosé Pine dark on rain-boulevard.
 * With Reduce motion off it films the window (CDP screencast, one folder of frames per film) through:
 *
 *   1. a request arriving in the session in front, answered with Allow: the turn closes as the card
 *      leaves, and the short chat must not scroll up and back;
 *   2. one answered with Allow always;
 *   3. one answered from outside the card (the store's own respondPermission, as the corner stack,
 *      another window or the CLI answers);
 *   4. one at the bottom of a long chat, answered: the column must not jump as the card goes;
 *   5. the same chat scrolled up so the card is out of view, answered in the corner stack;
 *   6. Reduce motion on: one arriving and answered;
 *   7. two more drawn below a waiting one and answered elsewhere 150 ms apart: they keep their order
 *      through the fold, and the column never jumps;
 *   8. One light only: Allow and Deny in a short chat and a long one, with the turn held open after
 *      the answer, as a real agent's is: the column takes no step back when the folded row unmounts.
 *
 * Through every leave, a probe sampled after each ResizeObserver callback (right before paint) checks
 * the leaving card's painted box (its row's clip, and the card inside it) never passes the top of the
 * line after it in the transcript.
 *
 * and samples the card every frame through each exit (its height, `data-leaving`, `inert`, its
 * opacity, the reading position). Each film's frames carry their times beside the events that drove
 * them (events.json), so the stills can be pulled at the moments that matter.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const js = (v) => JSON.stringify(v);
const TAG = process.env.LIVE_TAG ?? "after";
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-permission-card-motion-live");
fs.mkdirSync(OUT, { recursive: true });
// The commit the build under test came from, so each results file says which code it measured.
const HEAD = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  // The before build has no motion to check: it logs its rows and never fails the run. The rows about a
  // leave fail there (no card ever leaves), which is their N/A.
  if (!pass && TAG !== "before") process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify({ head: HEAD, rows }, null, 2));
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
      const timer = setTimeout(() => rej(new Error(`${method}: no answer in 30 s`)), 30_000);
      pending.set(i, (msg) => { clearTimeout(timer); if (msg.ok) res(msg.result); else rej(new Error(`${method}: ${msg.error?.message}`)); });
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const bash = (command) => ({ kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command }, result: "ok" });
const ASKS = {
  "PC lint": "pnpm lint --fix",
  "PC deploy": "vercel deploy --prebuilt",
  "PC shots": "pnpm shots --page launch",
  "PC migrate": "pnpm db:migrate --env staging",
  "PC test": "pnpm test --filter onboarding",
};
const HOLD = 3000;
const LONG = Array.from({ length: 14 }, (_, i) => `**Change ${i + 1}.** Sync now batches writes per project, so a large checkout opens in under a second and the queue drains in the order the edits were made.`).join("\n\n");
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-permission-card-motion-script-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, js([
  { on: "PC notes", emit: [{ kind: "text", text: "Here is a first pass at the 2.4 notes, grouped by what a user will notice first.\n\n**Faster sync.** Large projects now open in under a second." }] },
  { on: "PC long", emit: [{ kind: "text", text: LONG }] },
  ...Object.entries(ASKS).map(([on, command]) => ({ on, emit: [bash(command)] })),
  // Held open after the answer: allowed, the command runs for HOLD ms; denied, the adapter answers
  // "Okay, I won't run that." and goes on to a Read that does not ask and runs for HOLD ms.
  { on: "PC hold allow", emit: [{ ...bash("pnpm lint --fix"), holdMs: HOLD, result: "Fixed 3 files." }, { kind: "text", text: "Lint is clean now; three files had trailing commas." }] },
  { on: "PC hold deny", emit: [{ ...bash("pnpm db:migrate --env staging"), holdMs: HOLD, result: "Migrated." },
    { kind: "tool", name: "Read", input: { file_path: "package.json" }, holdMs: HOLD, result: "{ \"name\": \"acme-api\" }" },
    { kind: "text", text: "I'll leave the migration for you; the scripts in package.json are unchanged." }] },
]));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-permission-card-motion-home-"));

const W = 1440, H = 900;
const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };

const app = await launchLiveApp({
  name: "permission-card-motion", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile },
});
console.log("PORTS", js(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
let api = null;

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function' && 'toastReserve' in v.getState()) return v; } return null; })()`;

/** Stills are posted: any address reads as the stub's, a Mac's owner comes off its name, and the
 *  greeting's name is the stub's. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  document.querySelectorAll(".hero-greeting em").forEach((e) => { e.textContent = "Ada"; });
  return true; })()`);
const ground = () => ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
    new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
}

/** A film: every frame the window paints between start() and stop(), with the events that drove it. */
function film(name) {
  const dir = path.join(OUT, "frames", `${TAG}-${name}`);
  fs.mkdirSync(dir, { recursive: true });
  const frames = [];
  const events = [];
  let on = false;
  page.on("Page.screencastFrame", (f) => {
    if (!on) return;
    const file = path.join(dir, `f${String(frames.length).padStart(4, "0")}.jpg`);
    fs.writeFileSync(file, Buffer.from(f.data, "base64"));
    frames.push({ file: path.basename(file), t: f.metadata.timestamp * 1000 });
    page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  });
  return {
    async start() { await ground(); await stub(); on = true; await page.send("Page.startScreencast", { format: "jpeg", quality: 92, everyNthFrame: 1 }); await sleep(200); },
    mark(what) { events.push({ what, t: Date.now() }); },
    async stop() {
      await sleep(300);
      await page.send("Page.stopScreencast");
      on = false;
      await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
      fs.writeFileSync(path.join(dir, "events.json"), js({ frames, events }, null, 2));
      console.log(`FILM ${name} ${frames.length} frames`);
      return frames.length;
    },
  };
}

const CARD = `document.querySelector('.transcript-col > .pending-request:not([data-leaving])')`;
/** The centre of a live card's option, by its name. */
const optionAt = (label) => ev(`(() => { const c = ${CARD}; const b = c && [...c.querySelectorAll('.permission-option')].find((b) => b.getAttribute('aria-label') === ${js(label)});
  if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
async function clickAt({ x, y }) {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await sleep(60);
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
async function choose(label) { await clickAt(await until(() => optionAt(label), 5_000, `the ${label} option`)); }
const pointerAway = () => page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 120 });

/** Every frame for `ms`: the card (live or leaving), its height and opacity, and how the column sits
 *  in its scroller, so an exit is caught however short and a jump shows as one frame's step. */
const sample = (ms) => ev(`(async () => { const seen = []; const t0 = performance.now();
  while (performance.now() - t0 < ${ms}) {
    const card = document.querySelector('.transcript-col > .pending-request');
    const sc = document.querySelector('.pane-slot:not([hidden]) .transcript');
    const msgs = sc ? [...sc.querySelectorAll('.msg-assistant-row')] : [];
    const last = msgs.at(-1);
    seen.push({ t: Math.round(performance.now() - t0), card: !!card, leaving: !!card?.hasAttribute('data-leaving'), inert: !!card?.inert,
      chosen: card?.querySelector('[data-chosen]')?.getAttribute('aria-label') ?? null,
      h: card ? Math.round(card.getBoundingClientRect().height) : 0, opacity: card ? Number(getComputedStyle(card).opacity) : null,
      fromBottom: sc ? Math.round(sc.scrollHeight - sc.clientHeight - sc.scrollTop) : null,
      lastBottom: last ? Math.round(last.getBoundingClientRect().bottom) : null,
      top: sc ? Math.round(sc.scrollTop) : null, height: sc ? sc.scrollHeight : null, landing: !!sc?.hasAttribute('data-landing'),
      tail: sc?.lastElementChild?.matches('[aria-hidden="true"]') ? sc.lastElementChild.style.height || null : null,
      working: !!sc?.querySelector('.msg-working') });
    await new Promise((r) => requestAnimationFrame(r)); }
  return seen; })()`);
/** The largest step the last message made between two frames: a cut card moves it by its whole height at once. */
/** The leaving rows' painted boxes, every frame, sampled after each ResizeObserver callback and once at
 *  rAF; a frame keeps its last sample, which is what was painted. Each leaving row is clipped to its own
 *  box (`overflow: clip`), so the card inside it paints down to the lower of the two bottoms. */
const PROBE = `(() => {
  const q = window.__leave = { on: true, frame: 0, frames: [] };
  const sample = () => { const p = window.__leave; if (!p?.on) return;
    const rows = [...document.querySelectorAll('.transcript-col > .pending-request')];
    const out = rows.filter((r) => r.hasAttribute('data-leaving')).map((r) => {
      const w = r.getBoundingClientRect(), card = r.querySelector('.permission-card')?.getBoundingClientRect();
      let next = r.nextElementSibling;
      while (next && (next.getBoundingClientRect().height === 0 || next.matches('.pending-request[data-leaving]'))) next = next.nextElementSibling;
      return { row: Math.round(w.bottom * 10) / 10, card: card ? Math.round(Math.min(card.bottom, w.bottom) * 10) / 10 : null,
        // A permission row may carry the column's gap as blank padding above its card, so its line starts below that.
        next: next ? Math.round((next.getBoundingClientRect().top + parseFloat(getComputedStyle(next).paddingTop)) * 10) / 10 : null, nextIs: next?.className?.split(' ')[0] ?? null, opacity: Number(getComputedStyle(r).opacity) };
    });
    const s = { frame: p.frame, leaving: out };
    const last = p.frames.at(-1);
    if (last && last.frame === s.frame) p.frames[p.frames.length - 1] = s; else p.frames.push(s); };
  window.__leaveSample = sample;
  if (!window.__leaveRO) { window.__leaveRO = true; const Real = window.ResizeObserver;
    window.ResizeObserver = class extends Real { constructor(cb) { super((entries, ro) => { cb(entries, ro); window.__leaveSample?.(); }); } }; }
  const tick = () => { if (!q.on || window.__leave !== q) return; q.frame++; sample(); requestAnimationFrame(tick); };
  requestAnimationFrame(tick); return true; })()`;
const probeStart = () => ev(PROBE);
/** Wraps ResizeObserver before the app's own code runs, so the transcript's observers report to the
 *  probes too, and a frame's sample is taken after its scroll is re-pinned. */
const EARLY_RO = `(() => { if (window.__leaveRO) return; window.__leaveRO = true; const Real = window.ResizeObserver;
  window.ResizeObserver = class extends Real { constructor(cb) { super((entries, ro) => { cb(entries, ro); window.__leaveSample?.(); window.__stepSample?.(); }); } }; })();`;
/** Every painted frame of a leave: whether the row is there, the scroller's offset, the bottom of the
 *  last line of the reply above the card, and the top of the first line under the row (kept by
 *  reference from the last frame the row was there, so the same line is read once it has gone). */
const STEP_PROBE = `(() => {
  const r1 = (n) => Math.round(n * 10) / 10;
  const sc = () => document.querySelector('.pane-slot:not([hidden]) .transcript');
  const live = ${CARD};
  const reply = [...(sc()?.querySelectorAll('.msg-assistant-row') ?? [])].filter((r) => live && (r.compareDocumentPosition(live) & Node.DOCUMENT_POSITION_FOLLOWING)).at(-1) ?? null;
  const lastLine = () => {
    const w = reply && document.createTreeWalker(reply, NodeFilter.SHOW_TEXT, { acceptNode: (n) => /\\S/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
    let last = null; if (w) for (let n; (n = w.nextNode());) last = n;
    if (!last) return null;
    const range = document.createRange(); range.selectNodeContents(last);
    const rects = [...range.getClientRects()].filter((r) => r.height > 0);
    return rects.length ? r1(rects.at(-1).bottom) : null; };
  const q = window.__step = { on: true, frame: 0, frames: [], under: null };
  window.__stepSample = () => { const p = window.__step; if (!p?.on) return;
    const s = sc(), row = document.querySelector('.transcript-col > .pending-request');
    if (row) { let n = row.nextElementSibling; while (n && n.getBoundingClientRect().height === 0) n = n.nextElementSibling; p.under = n; }
    const f = { frame: p.frame, row: !!row, rowHeight: row ? r1(row.getBoundingClientRect().height) : null, scrollTop: s ? r1(s.scrollTop) : null,
      line: lastLine(), under: p.under?.isConnected ? r1(p.under.getBoundingClientRect().top) : null, underIs: p.under?.className?.split(' ')[0] ?? null };
    if (p.frames.at(-1)?.frame === f.frame) p.frames[p.frames.length - 1] = f; else p.frames.push(f); };
  const tick = () => { if (!q.on || window.__step !== q) return; q.frame++; window.__stepSample(); requestAnimationFrame(tick); };
  requestAnimationFrame(tick); return true; })()`;
const stepStop = () => ev(`(() => { const q = window.__step; q.on = false; return q.frames; })()`);
/** The steps the column takes as the row unmounts, frame to frame from the last frame the row is there
 *  through the next three. A row that has folded shut stands for no row, so neither the last line
 *  nor the line under the row should move at all: a step either way is room the fold left open, or
 *  took too much of. `line` is the largest step up (negative), `under` the largest step down, and
 *  `worst` the largest step of either, either way. */
function unmountStep(frames) {
  const at = frames.findLastIndex((f) => f.row);
  if (at < 0 || at === frames.length - 1) return null;
  const span = frames.slice(at, at + 4);
  const steps = (key) => span.slice(1).map((f, i) => (f[key] === null || span[i][key] === null ? 0 : Math.round((f[key] - span[i][key]) * 10) / 10));
  return { frame: span[0].frame, rowHeight: span[0].rowHeight, line: Math.min(0, ...steps("line")), under: Math.max(0, ...steps("under")),
    worst: Math.max(0, ...[...steps("line"), ...steps("under")].map(Math.abs)),
    lineSteps: steps("line"), underSteps: steps("under"), scrollSteps: steps("scrollTop"), underIs: span[0].underIs, around: frames.slice(Math.max(0, at - 2), at + 4) };
}
const probeStop = () => ev(`(() => { const q = window.__leave; q.on = false; return q.frames.filter((f) => f.leaving.length > 0); })()`);
/** Frames where a leaving card painted past the top of the next line (half a pixel of rounding allowed). */
const overNext = (frames) => frames.filter((f) => f.leaving.some((l) => l.next !== null && (l.row > l.next + 0.5 || (l.card ?? 0) > l.next + 0.5)));
const inRow = (frames) => ({ frames: frames.length, over: overNext(frames).length, worst: overNext(frames).slice(0, 5), sample: frames.filter((_, i) => i % 4 === 0).slice(0, 12) });

const biggestStep = (seen) => Math.max(0, ...seen.slice(1).map((s, i) => Math.abs((s.lastBottom ?? 0) - (seen[i].lastBottom ?? 0))));
const thin = (seen) => seen.filter((_, i) => i % 3 === 0);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Acme API");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: EARLY_RO });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.composer')`), 30_000, "composer after reload");
  await emulate();
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "motion on");
  await ev(`(() => { document.querySelector('.whats-new, [aria-label="What\\u2019s new"]')?.querySelector('button')?.click(); return true; })()`);
  const acme = (await api.call("spaces.list", {}))[0];

  /** A begun session in front, its first reply drawn, with the wall behind it. */
  async function front(title, first) {
    const { session } = await api.call("sessions.create", { spaceId: acme.id, agentKind: "fake", permissionMode: "default", title });
    await api.call("sessions.send", { id: session.id, text: first, attachments: [], mentions: [] });
    await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle", 30_000, `${title} reply`);
    await until(() => ev(`(() => { const row = [...document.querySelectorAll('.item-row')].find((b) => b.textContent.includes(${js(title)})); row?.click(); return !!row; })()`), 10_000, `${title}'s row`);
    await until(() => ev(`!!document.querySelector('.composer-dock') && !!document.querySelector('.pane-slot:not([hidden]) .msg-assistant-row')`), 15_000, `${title} in front`);
    await sleep(600);
    return session.id;
  }
  /** Sends `text`, which asks; resolves with the request once its card is drawn. */
  async function ask(id, text) {
    const asked = async () => (await api.call("sessions.events", { id, afterSeq: 0, limit: 2_000 })).filter((e) => e.event.type === "permission_request");
    const earlier = (await asked()).length;
    await api.call("sessions.send", { id, text, attachments: [], mentions: [] });
    const request = await until(async () => (await asked())[earlier]?.event.payload, 30_000, `${text} asks`);
    return request.requestId;
  }
  const settled = (id) => until(async () => (await api.call("sessions.get", { id })).status === "idle", 15_000, "the turn ends");
  const arrived = () => until(() => ev(`!!${CARD}`), 15_000, "the card");
  const animations = () => ev(`(() => { const c = ${CARD}; return c ? c.getAnimations({ subtree: true }).filter((a) => a.animationName).map((a) => ({ name: a.animationName, el: a.effect?.target?.className })) : null; })()`);

  for (const [mode, theme] of [["light", "one"], ["dark", "rosepine"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(theme)}`), 10_000, `${mode} ${theme}`);
    await sleep(800);
    const tag = `${mode}-${theme}`;
    const notes = await front(`Release notes ${mode}`, "PC notes");

    // 1. Arrives, answered with Allow.
    await pointerAway();
    let f = film(`${tag}-1-allow`);
    await f.start();
    f.mark("ask");
    await ask(notes, "PC lint");
    await arrived();
    f.mark("arrived");
    const entering = await animations();
    await sleep(700);
    await stub();
    // The probe and the frames start before the press, so the first sample always comes before the
    // session's status flips, however fast the scripted tool finishes.
    await probeStart();
    const sampling = sample(700);
    await sleep(50);
    f.mark("press");
    await choose("Allow");
    const allow = await sampling;
    const allowPaint = await probeStop();
    f.mark("gone");
    await settled(notes);
    await f.stop();
    row(`${tag}: the card rises in on the arrive rung`, TAG === "before" || (entering ?? []).some((a) => a.name === "rl-ap-arrive"), entering);
    row(`${tag}: as it leaves, the card paints inside its own row, never over the line after it`, allowPaint.length > 0 && overNext(allowPaint).length === 0, inRow(allowPaint));
    row(`${tag}: Allow holds the pressed option, then the card leaves inert and folds`, allow.some((s) => s.leaving && s.inert && s.chosen === "Allow") && allow.at(-1).card === false && biggestStep(allow) < 40, { biggestStep: biggestStep(allow), seen: thin(allow) });
    const tops = allow.map((s) => s.top ?? 0);
    const scrolled = Math.max(...tops) - Math.min(...tops);
    row(`${tag}: a short chat does not scroll when its turn closes while the card leaves`, allow.some((s) => s.leaving) && scrolled <= 2 && biggestStep(allow) < 40,
      { scrolled, from: tops[0], biggestStep: biggestStep(allow), seen: thin(allow) });

    // 2. Allow always.
    await pointerAway();
    f = film(`${tag}-2-always`);
    await f.start();
    await ask(notes, "PC deploy");
    await arrived();
    await sleep(700);
    await stub();
    f.mark("press");
    await choose("Allow always");
    const always = await sample(500);
    await settled(notes);
    await f.stop();
    row(`${tag}: Allow always holds its option, then the card leaves`, always.some((s) => s.leaving && s.chosen === "Allow always") && always.at(-1).card === false, thin(always));

    // 3. Answered outside the card: the store's respondPermission, the call the corner stack makes.
    await pointerAway();
    f = film(`${tag}-3-elsewhere`);
    await f.start();
    const shots = await ask(notes, "PC shots");
    await arrived();
    await sleep(700);
    await stub();
    f.mark("answer");
    await ev(`(() => { ${STORE}.getState().respondPermission(${js(notes)}, ${js(shots)}, "allow"); return true; })()`);
    const elsewhere = await sample(500);
    await settled(notes);
    await f.stop();
    row(`${tag}: answered elsewhere, the card leaves the same way, with no held option`, elsewhere.some((s) => s.leaving && s.inert && s.chosen === null) && elsewhere.at(-1).card === false, thin(elsewhere));

    // 7. Two answered 150 ms apart. The scripted agent asks one at a time, so two more requests are
    //    drawn into the store below a real one, and answered elsewhere (dropped from the store, as an
    //    answer from the corner or the CLI drops them) 150 ms apart; the real one, still waiting,
    //    keeps the session in Needs you. Then the real one is answered here.
    await pointerAway();
    f = film(`${tag}-7-two-quick`);
    await f.start();
    const held = await ask(notes, "PC lint");
    await arrived();
    const extra = [["pc-two-a", "pnpm format --write"], ["pc-two-b", "pnpm typecheck --pretty"]].map(([requestId, command]) => ({ requestId, toolName: "Bash", input: { command }, title: "Allow Bash?", suggestions: [] }));
    const pending = (edit) => ev(`(() => { const s = ${STORE}; const st = s.getState(); const cur = st.transcripts[${js(notes)}];
      const list = cur.t.pendingPermissions; s.setState({ transcripts: { ...st.transcripts, [${js(notes)}]: { ...cur, t: { ...cur.t, pendingPermissions: (${edit})(list) } } } }); return true; })()`);
    await pending(`(list) => [...list, ...${js(extra)}]`);
    await until(() => ev(`document.querySelectorAll('.transcript-col > .pending-request:not([data-leaving])').length === 3`), 5_000, "three cards");
    await sleep(700);
    await stub();
    const COMMANDS = ["pnpm lint --fix", ...extra.map((e) => e.input.command)];
    const order = () => ev(`[...document.querySelectorAll('.transcript-col > .pending-request')].map((r) => (${js(COMMANDS)}.find((c) => r.textContent.includes(c)) ?? '?') + (r.hasAttribute('data-leaving') ? ' (leaving)' : ''))`);
    const first = await order();
    const orders = ev(`(async () => { const seen = []; const t0 = performance.now(); while (performance.now() - t0 < 750) {
      const rows = [...document.querySelectorAll('.transcript-col > .pending-request')];
      seen.push({ t: Math.round(performance.now() - t0), order: rows.map((r) => ${js(COMMANDS)}.findIndex((c) => r.textContent.includes(c))),
        stack: Math.round(rows.reduce((h, r) => h + r.getBoundingClientRect().height, 0)) });
      await new Promise((r) => requestAnimationFrame(r)); } return seen; })()`);
    await probeStart();
    f.mark("first answered");
    await pending(`(list) => list.filter((p) => p.requestId !== "pc-two-a")`);
    await sleep(150);
    f.mark("second answered");
    await pending(`(list) => list.filter((p) => p.requestId !== "pc-two-b")`);
    const quick = await orders;
    const quickPaint = await probeStop();
    await choose("Allow");
    await settled(notes).catch(() => api.call("sessions.respondPermission", { id: notes, requestId: held, decision: "allow" }));
    await f.stop();
    // In order is a subsequence of where they stood: indexes only ever rise along a frame.
    const keptOrder = quick.every((s) => s.order.every((i, k) => k === 0 || i > s.order[k - 1]));
    const stackStep = Math.max(0, ...quick.slice(1).map((s, i) => Math.abs(s.stack - quick[i].stack)));
    row(`${tag}: two answered 150 ms apart keep their order through the fold, and the column never jumps`,
      first.length === 3 && keptOrder && quick.some((s) => s.order.length === 3) && quick.at(-1).order.length === 1 && stackStep < 40,
      { first, keptOrder, stackStep, swapped: quick.filter((s) => !s.order.every((i, k) => k === 0 || i > s.order[k - 1])).slice(0, 5), seen: thin(quick) });
    row(`${tag}: the two leaving cards paint inside their own rows, never over the line after them`, quickPaint.length > 0 && overNext(quickPaint).length === 0, inRow(quickPaint));

    // 4. At the bottom of a long chat: the column holds as the card goes.
    const long = await front(`Long chat ${mode}`, "PC long");
    await api.call("sessions.send", { id: long, text: "PC long", attachments: [], mentions: [] });
    await settled(long);
    await pointerAway();
    f = film(`${tag}-4-long`);
    await f.start();
    await ask(long, "PC migrate");
    await arrived();
    await sleep(900);
    await stub();
    const before = await sample(30);
    f.mark("press");
    await probeStart();
    await choose("Allow");
    const bottom = await sample(600);
    const bottomPaint = await probeStop();
    await settled(long);
    await f.stop();
    row(`${tag}: at the bottom of a long chat, the leaving card paints inside its own row, never over the line after it`,
      bottomPaint.length > 0 && overNext(bottomPaint).length === 0, inRow(bottomPaint));
    row(`${tag}: at the bottom of a long chat, nothing jumps as the card goes, and the reading stays at the bottom`,
      bottom.at(-1).fromBottom !== null && Math.abs(bottom.at(-1).fromBottom) <= 2 && biggestStep(bottom) < 40, { at: before.at(-1), biggestStep: biggestStep(bottom), seen: thin(bottom) });

    // 5. The same chat scrolled up, the card out of view: the corner stack holds it, and answers it.
    const test = await ask(long, "PC test");
    await arrived();
    await sleep(600);
    await ev(`(() => { const sc = document.querySelector('.pane-slot:not([hidden]) .transcript'); sc.scrollTop = 0; sc.dispatchEvent(new Event('scroll')); return true; })()`);
    const corner = await until(() => ev(`(() => { const b = [...document.querySelectorAll('section.ap .ap-card:not([data-leaving]) .ap-btns button')].find((b) => b.textContent === 'Allow');
      if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`), 10_000, "the corner card").catch(() => null);
    f = film(`${tag}-5-corner`);
    await f.start();
    await sleep(400);
    f.mark("press");
    if (corner) { await sleep(400); await clickAt(corner); }
    const fromCorner = await sample(500);
    await settled(long).catch(() => api.call("sessions.respondPermission", { id: long, requestId: test, decision: "allow" }));
    await f.stop();
    row(`${tag}: answered in the corner, the transcript's card leaves the same way`, corner !== null && fromCorner.some((s) => s.leaving && s.chosen === null) && fromCorner.at(-1).card === false, { corner, seen: thin(fromCorner) });

    // 8. The turn held open after the answer, so nothing it closes with lands in the fold: what the
    //    column does as the folded row unmounts is the row's alone.
    if (mode !== "light") continue;
    for (const [chat, answer] of [["short", "Allow"], ["short", "Deny"], ["long", "Allow"], ["long", "Deny"]]) {
      const name = `${chat}-${answer.toLowerCase()}`;
      const id = await front(`Open turn ${name}`, chat === "short" ? "PC notes" : "PC long");
      if (chat === "long") {
        await api.call("sessions.send", { id, text: "PC long", attachments: [], mentions: [] });
        await settled(id);
        await sleep(400);
      }
      await pointerAway();
      f = film(`${tag}-8-${name}`);
      await f.start();
      await ask(id, answer === "Allow" ? "PC hold allow" : "PC hold deny");
      await arrived();
      await sleep(900);
      await stub();
      await ev(STEP_PROBE);
      await sleep(300);
      f.mark("press");
      await choose(answer);
      await until(() => ev(`!document.querySelector('.transcript-col > .pending-request')`), 5_000, "the card gone");
      await sleep(400);
      const frames = await stepStop();
      const open = (await api.call("sessions.get", { id })).status !== "idle";
      await until(async () => (await api.call("sessions.get", { id })).status === "idle", 20_000, "the turn ends");
      await f.stop();
      const step = unmountStep(frames);
      row(`${tag}: ${chat} chat, ${answer}: the column takes no step back when the row unmounts`,
        open && step !== null && step.worst <= 1, { open, ...step });
    }
  }

  // 6. Reduce motion: fades only, no rise, no fold.
  await ev(`window.realm.motion.set("on")`);
  await until(() => ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "reduce motion on");
  for (const [mode, theme] of [["light", "one"], ["dark", "rosepine"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(theme)}`), 10_000, `${mode} ${theme}`);
    await sleep(800);
    const tag = `${mode}-${theme}`;
    const id = await front(`Reduce motion ${mode}`, "PC notes");
    await pointerAway();
    const f = film(`${tag}-6-reduce`);
    await f.start();
    await ask(id, "PC lint");
    await arrived();
    const entering = await animations();
    await sleep(700);
    await stub();
    f.mark("press");
    await choose("Allow");
    const seen = await sample(500);
    const moved = await ev(`(() => { const c = document.querySelector('.transcript-col > .pending-request > .permission-card'); return c ? getComputedStyle(c).translate : null; })()`);
    await settled(id);
    await f.stop();
    const leaving = seen.filter((s) => s.leaving);
    row(`${tag}: Reduce motion: the card fades in and out, with no rise, sink or fold`,
      TAG === "before" || ((entering ?? []).every((a) => a.name === "rl-fade-in") && leaving.length > 0 && new Set(leaving.map((s) => s.h)).size === 1 && (moved === null || moved === "none" || moved === "0px 0px")),
      { entering, moved, seen: thin(seen) });
  }
  await ev(`window.realm.motion.set("off")`);
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
