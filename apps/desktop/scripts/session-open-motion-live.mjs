/**
 * What moves when a session opens, frame by frame: an existing session opened from its sidebar row,
 * warm (drawn before) and cold (never drawn since launch), and a new one from the New session button
 * and from ⌘N (Ctrl+N off a Mac).
 *
 *   pnpm build && LIVE_OUT_DIR=<dir> node apps/desktop/scripts/session-open-motion-live.mjs
 *
 * Boots the BUILT app quietly on a scratch HOME with the scripted agent (nothing is billed), over the
 * rain-boulevard wallpaper, and in Rosé Pine dark and One light opens each path ROUNDS times. Every
 * open is clicked inside the page and sampled on every animation frame for SAMPLE_MS: each part of
 * the pane in front (its slot, the pane, the picture, the transcript, the prompter's dock and card,
 * the greeting, the pane's bar) with its computed opacity, transform, translate, scale, filter and
 * top, and every running animation's name, target, duration, easing and delay. The first round of
 * each path also screencasts the open and lays the frames out as a strip (<path>-<look>-strip.png).
 *
 * Rows (<out>/results.json):
 *   <look> <path> motion   what moved in the first round: per part, the frames it changed in and its
 *                          first and last values; and the animations seen
 *   <look> <path> timing   per round, the rAF time from the click to the first frame whose pane in
 *                          front has its prompter; and the median
 *   typing at open         keys sent the moment a new session's pane is on screen, read back from its
 *                          prompter, with where the keyboard was when they went
 *
 * Logs rows rather than asserting, so the same script runs on a build from before the change. The
 * typing row does assert: text typed into a new session as it opens must land in its prompter.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const js = (v) => JSON.stringify(v);
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-session-open-motion-live");
fs.mkdirSync(OUT, { recursive: true });
const HEAD = (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim(); } catch { return null; } })();
const ROUNDS = Number(process.env.OPEN_ROUNDS ?? 3);
const SAMPLE_MS = Number(process.env.OPEN_SAMPLE_MS ?? 600);
const rows = [];
const row = (name, observed) => {
  rows.push({ name, observed });
  console.log(`ROW ${name} ${js(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ head: HEAD, rows }, null, 2));
};
const median = (xs) => { const s = xs.filter((x) => x !== null).sort((a, b) => a - b); return s.length ? s[Math.floor((s.length - 1) / 2)] : null; };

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

const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-open-motion-script-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
const LONG = [
  "**Faster sync.** Large projects now open in under a second, and the queue drains in the order the edits were made.",
  "**Quieter retries.** A request that fails on a flaky network waits a little longer each time and stops after five tries.",
  "**Clearer conflicts.** When two people change the same line, the editor shows both versions side by side.",
].join("\n\n");
fs.writeFileSync(scriptFile, js([
  { on: "OM short", emit: [{ kind: "text", text: "Done. The two failing tests were reading the clock directly; they now take it from the fixture." }] },
  { on: "OM long", emit: [{ kind: "text", text: LONG }] },
]));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-open-motion-home-"));

const W = 1440, H = 900;
const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.sidebarWidth": 280 };

const app = await launchLiveApp({
  name: "session-open-motion", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile, REALM_HTML_MENUS: "1" },
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
let api = null;

/* The sampler, put on the page once. `window.__omRecord(trigger)` runs the trigger in the same task as
   the clock starts, then reads every part on every frame. A part is found afresh on each frame in the
   pane in front, so a pane that replaces another is followed rather than lost. */
const SAMPLER = `(() => {
  const PANE = () => [...document.querySelectorAll('.panehost .session-pane[data-visible]')].find((p) => p.checkVisibility()) ?? null;
  const PARTS = {
    slot: (p) => p?.closest('.pane-slot'),
    pane: (p) => p,
    picture: (p) => p?.querySelector(':scope > .hero-backdrop'),
    transcript: (p) => p?.querySelector('.transcript'),
    column: (p) => p?.querySelector('.transcript-col'),
    dock: (p) => p?.querySelector('.composer-dock'),
    card: (p) => p?.querySelector('.composer-dock > .composer'),
    greeting: (p) => p?.querySelector('.hero-greeting'),
    words: (p) => p?.querySelector('.hero-greeting > span'),
    firstRow: (p) => p?.querySelector('.transcript-col > [data-prompt], .transcript-col > .msg-assistant-row'),
    lastRow: (p) => [...(p?.querySelectorAll('.transcript-col > .msg-user-row, .transcript-col > .msg-assistant-row') ?? [])].at(-1),
    under: (p) => p?.querySelector('.composer-dock > :last-child:not(.composer)'),
    bar: (p) => p?.closest('.panel')?.querySelector(':scope > .panel-bar'),
  };
  const r1 = (n) => Math.round(n * 10) / 10;
  const read = (el) => {
    if (!el || !el.isConnected) return null;
    const cs = getComputedStyle(el); const r = el.getBoundingClientRect();
    return { opacity: cs.opacity, transform: cs.transform, translate: cs.translate, scale: cs.scale, filter: cs.filter, top: r1(r.top), height: r1(r.height), shown: el.checkVisibility() };
  };
  const name = (el) => !el ? '?' : el.nodeType !== 1 ? '#' : el.tagName.toLowerCase() + (typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\\s+/).slice(0, 2).join('.') : '');
  window.__omRecord = (trigger, ms, before) => new Promise((resolve) => {
    const frames = []; const anims = new Map();
    const t0 = performance.now(); const wall = performance.timeOrigin + t0;
    const prev = before ?? PANE();
    trigger();
    let prompterAt = null;
    const tick = (now) => {
      const p = PANE();
      const fresh = !!p && p !== prev;
      const parts = {}; for (const [k, f] of Object.entries(PARTS)) parts[k] = read(f(p));
      const editor = p?.querySelector('.composer-input');
      if (prompterAt === null && fresh && editor?.checkVisibility()) prompterAt = r1(now - t0);
      frames.push({ t: r1(now - t0), fresh, composer: p?.dataset.composer ?? null, focus: name(document.activeElement), editorFocused: !!editor && document.activeElement === editor, parts });
      for (const a of document.getAnimations()) {
        const target = a.effect?.target; if (!target || !(p?.contains(target) || target.contains?.(p) || target.closest?.('.panel'))) continue;
        const key = (a.animationName ?? a.transitionProperty ?? a.id ?? 'script') + ' @ ' + name(target);
        if (anims.has(key)) continue;
        const t = a.effect.getTiming();
        const curve = a.effect.getKeyframes?.()[0]?.easing;
        anims.set(key, { kind: a.constructor.name, name: a.animationName ?? a.transitionProperty ?? (a.id || 'script'), target: name(target), duration: t.duration, easing: curve && curve !== 'linear' ? curve : t.easing, delay: t.delay, fill: t.fill, firstSeen: r1(now - t0) });
      }
      if (now - t0 < ms) requestAnimationFrame(tick);
      else resolve({ wall, prompterAt, frames, animations: [...anims.values()] });
    };
    requestAnimationFrame(tick);
  });
  return true;
})()`;

/** Which parts moved: each property that changed across the frames, with its first and last value. */
function moved(frames) {
  const out = {};
  for (const part of Object.keys(frames.find((f) => f.fresh)?.parts ?? frames[0]?.parts ?? {})) {
    const seen = frames.filter((f) => f.fresh && f.parts[part]).map((f) => ({ t: f.t, ...f.parts[part] }));
    if (!seen.length) continue;
    const changes = {};
    for (const prop of ["opacity", "transform", "translate", "scale", "filter", "top", "height"]) {
      const vals = seen.map((s) => s[prop]);
      if (new Set(vals.map(String)).size > 1) {
        const last = vals.at(-1);
        const settled = seen.find((s, i) => vals.slice(i).every((v) => String(v) === String(last)));
        changes[prop] = { from: vals[0], to: last, firstAt: seen[0].t, settledAt: settled?.t ?? null, frames: seen.map((s) => [s.t, s[prop]]) };
      }
    }
    out[part] = { firstAt: seen[0].t, ...(Object.keys(changes).length ? { changes } : { still: true }) };
  }
  return out;
}

/** A strip of the screencast frames from the click to SAMPLE_MS, each labelled with its time. */
async function strip(frames, file) {
  const picked = frames.filter((f) => f.t >= -20 && f.t <= SAMPLE_MS + 20);
  if (!picked.length) return 0;
  const png = await ev(`(async () => {
    const frames = ${js(picked.map((f) => ({ t: Math.round(f.t), data: f.data })))};
    const imgs = await Promise.all(frames.map((f) => new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = 'data:image/jpeg;base64,' + f.data; })));
    const cols = 4, w = imgs[0].width, h = imgs[0].height, rows = Math.ceil(imgs.length / cols);
    const c = document.createElement('canvas'); c.width = cols * w; c.height = rows * (h + 24);
    const g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    imgs.forEach((im, i) => { const x = (i % cols) * w, y = Math.floor(i / cols) * (h + 24);
      g.drawImage(im, x, y + 24); g.fillStyle = '#fff'; g.font = '16px monospace'; g.fillText(frames[i].t + ' ms', x + 8, y + 18); });
    return c.toDataURL('image/png').slice(22);
  })()`);
  fs.writeFileSync(path.join(OUT, file), Buffer.from(png, "base64"));
  return picked.length;
}

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await ev(`(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
    new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
}

const ROW = (title) => `[...document.querySelectorAll('.item-row')].find((b) => b.textContent.includes(${js(title)}))`;
const FRONT = `[...document.querySelectorAll('.panehost .session-pane[data-visible]')].find((p) => p.checkVisibility())`;
const NEW_BUTTON = `document.querySelector('.sb-header button[aria-label="New session"]')`;
const MOD = process.platform === "darwin" ? 4 : 2;
const TRIGGERS = {
  open: (title) => `() => ${ROW(title)}.click()`,
  "new-button": () => `() => ${NEW_BUTTON}.click()`,
  /* The chord goes in through CDP as a person's would, sent the moment the clock has started. With a
     field focused, ⌘N belongs to the app menu, which CDP's keys never reach, so the field lets go
     first (to a button, since a blurred prompter can take the keyboard back) and the window's own
     binding takes it: the same `newSessionInstant` either way. */
  "new-key": () => `() => document.querySelector('.sb-header button[aria-label="Search"]').focus()`,
};
const chord = async () => {
  for (const type of ["rawKeyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "n", code: "KeyN", windowsVirtualKeyCode: 78, modifiers: MOD });
};

async function show(title) {
  await until(() => ev(`(() => { const r = ${ROW(title)}; r?.click(); return !!r; })()`), 15_000, `${title}'s row`);
  await until(() => ev(`(() => { const p = ${FRONT}; return !!p?.querySelector('.composer-input') && !!p.closest('.panel')?.querySelector('.panel-bar')?.textContent.includes(${js(title)}); })()`), 5_000, `${title} in front`).catch(() => {});
  await sleep(400);
}

let filming = null;
page.on("Page.screencastFrame", (p) => {
  filming?.push({ wall: p.metadata.timestamp * 1000, data: p.data });
  page.send("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {});
});

/** One open, sampled; with `film`, screencast too and laid out as a strip. */
async function record(look, pathName, trigger, film, after = null) {
  const shots = [];
  filming = shots;
  if (film) {
    await page.send("Page.startScreencast", { format: "jpeg", quality: 70, maxWidth: 720, maxHeight: 450, everyNthFrame: 1 });
    await sleep(300);
  }
  const sampled = ev(`window.__omRecord(${trigger}, ${SAMPLE_MS})`);
  if (after) await after();
  const res = await sampled;
  if (film) {
    await sleep(150);
    await page.send("Page.stopScreencast");
    filming = null;
    const frames = shots.map((s) => ({ t: s.wall - res.wall, data: s.data }));
    const kept = [frames.filter((f) => f.t < 0).at(-1), ...frames.filter((f) => f.t >= 0)].filter(Boolean);
    const n = await strip(kept, `${pathName}-${look}-strip.png`);
    fs.writeFileSync(path.join(OUT, `${pathName}-${look}-frames.json`), js({ prompterAt: res.prompterAt, animations: res.animations, frames: res.frames }));
    row(`${look} ${pathName} motion`, { strip: `${pathName}-${look}-strip.png`, stripFrames: n, prompterAt: res.prompterAt, animations: res.animations, moved: moved(res.frames) });
  }
  return res;
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Acme API");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.composer')`), 30_000, "composer after reload");
  await emulate();
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "motion on");
  await ev(`(() => { document.querySelector('.whats-new, [aria-label="What\\u2019s new"]')?.querySelector('button')?.click(); return true; })()`);
  await ev(SAMPLER);
  /* The window's material is not in a CDP frame, so the html is painted a stand-in for it in each face,
     or every see-through part of the pane films black. */
  await ev(`(() => { const r = document.documentElement; const paint = () => { r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; };
    paint(); new MutationObserver(paint).observe(r, { attributes: true, attributeFilter: ["data-mode"] }); return true; })()`);
  const acme = (await api.call("spaces.list", {}))[0];
  const idle = (id) => until(async () => (await api.call("sessions.get", { id })).status === "idle", 30_000, "the turn ends");
  const made = async (title, sends = ["OM short"]) => {
    const { session: s } = await api.call("sessions.create", { spaceId: acme.id, agentKind: "fake", permissionMode: "default", title });
    for (const text of sends) { await api.call("sessions.send", { id: s.id, text, attachments: [], mentions: [] }); await idle(s.id); }
  };
  await made("Flaky clock tests");
  await made("Release notes draft", ["OM long", "OM long"]);
  row("setup", { head: HEAD, platform: process.platform, rounds: ROUNDS, sampleMs: SAMPLE_MS });

  for (const [mode, theme] of [["dark", "rosepine"], ["light", "one"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(theme)}`), 10_000, `${mode} ${theme}`);
    await sleep(1200);
    const look = `${mode}-${theme}`;
    for (const pathName of ["open", "cold", "new-button", "new-key"]) {
      const times = [];
      for (let i = 0; i < ROUNDS; i++) {
        // Every open starts from the same place: the short session in front, the long one behind it warm.
        await show("Release notes draft");
        await show("Flaky clock tests");
        const known = new Set((await api.call("sessions.list", { spaceId: acme.id })).map((x) => x.id));
        // A cold open is a session never drawn since launch: made here, through the server, so its row is new.
        let target = "Release notes draft";
        if (pathName === "cold") { target = `Cold open ${look} ${i + 1}`; await made(target); await until(() => ev(`!!${ROW(target)}`), 15_000, "the cold row"); await sleep(500); }
        const res = await record(look, pathName, pathName === "cold" ? TRIGGERS.open(target) : TRIGGERS[pathName](target), i === 0, pathName === "new-key" ? chord : null);
        times.push(res.prompterAt);
        await sleep(400);
        // The sessions an open made, gone again, so the two rows above stay in the list's first rows.
        for (const x of await api.call("sessions.list", { spaceId: acme.id })) if (!known.has(x.id) || pathName === "cold" && x.title === target) await api.call("sessions.delete", { id: x.id });
        await sleep(400);
      }
      row(`${look} ${pathName} timing`, { prompterAtMs: times, median: median(times) });
    }
  }

  /* Typing at open: the moment the new session's pane is on screen, keys go in through CDP as a
     person's would, and the prompter is read back. */
  await show("Flaky clock tests");
  const typed = "typed as it opens";
  await ev(`(() => { window.__omBefore = ${FRONT}; return true; })()`);
  const t0 = Date.now();
  await ev(`(${NEW_BUTTON}.click(), true)`);
  await until(() => ev(`(() => { const p = ${FRONT}; return !!p && p !== window.__omBefore && !!p.querySelector('.composer-input')?.checkVisibility(); })()`), 15_000, "the new pane");
  const shownAfter = Date.now() - t0;
  const at = await ev(`(() => { const p = ${FRONT}; const a = document.activeElement;
    return { editorFocused: a === p.querySelector('.composer-input'), focus: a?.className ?? a?.tagName,
      running: document.getAnimations().filter((x) => p.contains(x.effect?.target) || x.effect?.target?.contains?.(p)).map((x) => x.animationName ?? x.transitionProperty) }; })()`);
  await page.send("Input.insertText", { text: typed });
  await sleep(300);
  const landed = await ev(`(() => { const e = ${FRONT}?.querySelector('.composer-input'); return e ? (e.value ?? e.textContent) : null; })()`);
  const pass = landed?.includes(typed) === true;
  row("typing at open", { pass, paneShownMs: shownAfter, keysSentAt: at, landed });
  if (!pass) process.exitCode = 1;
  console.log(`DONE ${rows.length} rows`);
} catch (err) {
  row("the check ran to the end", { error: String(err?.stack ?? err) });
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
  process.exitCode = 2;
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
