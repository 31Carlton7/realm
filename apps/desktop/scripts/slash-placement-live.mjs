/**
 * Live check: the prompter's `/` and `@` lists are in their final place on the first frame they are
 * painted, and on every frame after their content changes.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/slash-placement-live.mjs
 *
 * Boots the built app quietly on a scratch home and a scratch HOME with eight made-up skills (Realm's
 * bundled skills off) and the scripted agent standing in for Claude. In an EMPTY session (greeting and
 * lifted prompter up), for each theme and window height it presses real keys: `/` then `r`, and `@`
 * then `r`. A page-side frame log samples, after each frame, the list's rect against the prompter's
 * text box: a frame is WRONG when the list's bottom is not 4px above the text box (the side it opens
 * on, flipped below or left at a taller list's top). A screencast of each pass is written as JPEG
 * frames with their key times (LIVE_FILMS), for an mp4 and contact sheets.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const TAG = process.env.LIVE_TAG ?? "run";
const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-slash-placement-live");
const FILMS = process.env.LIVE_FILMS ?? path.join(OUT, "films");
fs.mkdirSync(OUT, { recursive: true });
const HEIGHTS = (process.env.LIVE_HEIGHTS ?? "720,1080").split(",").map(Number);
const W = 1440;

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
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

const userHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-slash-placement-home-"));
for (const d of [".claude", ".codex"]) fs.mkdirSync(path.join(userHome, d), { recursive: true });
const SKILLS = [
  ["review-pr", "Review a pull request for risky changes"],
  ["write-tests", "Write tests for the code you changed"],
  ["changelog", "Draft a changelog from recent commits"],
  ["deploy-preview", "Deploy the branch to a preview URL"],
  ["fix-flaky-test", "Find why a test fails now and then"],
  ["release-notes", "Turn merged PRs into readable notes"],
  ["api-docs", "Write reference docs for an endpoint"],
  ["db-migration", "Plan a schema change and its rollback"],
];

// The Mac owner's names, read at run time so none is written here; the stub swaps them for "Ada".
const NAMES = (() => {
  const out = new Set();
  for (const [cmd, args] of [["scutil", ["--get", "ComputerName"]], ["id", ["-F"]], ["id", ["-un"]]]) {
    try { const v = execFileSync(cmd, args, { encoding: "utf8" }).trim(); if (v.length > 2) out.add(v); if (args[0] === "-F") for (const w of v.split(/\s+/)) if (w.length > 2) out.add(w); } catch { /* skip */ }
  }
  return [...out].sort((a, b) => b.length - a.length);
})();
/** A standing text rewrite, so screencast frames are stubbed as well as stills. */
const STUB = `(() => { if (window.__stub) return true; window.__stub = true; const names = ${JSON.stringify(NAMES)};
  const fix = (v) => { for (const x of names) v = v.split(x).join('Ada');
    return v.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)*\\.[a-z]{2,}/gi, 'ada@example.com').replace(/\\/Users\\/[^/\\s]+/g, '/Users/ada'); };
  const one = (t) => { const v = t.nodeValue ?? ''; const f = fix(v); if (f !== v) t.nodeValue = f; };
  const em = () => { for (const e of document.querySelectorAll('.hero-greeting em')) if (e.textContent !== 'Ada') e.textContent = 'Ada'; };
  const all = (root) => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); for (let t = w.nextNode(); t; t = w.nextNode()) one(t); em(); };
  all(document.body);
  new MutationObserver((ms) => { for (const m of ms) { if (m.type === 'characterData') one(m.target); else for (const n of m.addedNodes) n.nodeType === 3 ? one(n) : n.nodeType === 1 && all(n); } em(); })
    .observe(document.body, { subtree: true, childList: true, characterData: true });
  return true; })()`;

const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };

const INPUT = `[...document.querySelectorAll('.composer-input')].find((e) => e.getClientRects().length > 0)`;

/** The frame log: what each frame PAINTS. Per frame it samples in the rAF callback (the DOM the frame
 *  starts from) and again after every ResizeObserver callback the page runs in that frame, which the
 *  browser runs after layout and right before it paints; the frame's last sample is what was painted.
 *  A task-based sample would read too late: a state update made in an observer renders in a later
 *  task, which is exactly the frame this check is about. */
const PROBE = `(() => {
  const p = window.__probe = { keys: [], frames: [], on: true, frame: 0 };
  if (!window.__probeKeys) { window.__probeKeys = true; addEventListener('keydown', (e) => window.__probe.keys.push([performance.now(), e.key]), true); }
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map((n) => Math.round(n * 10) / 10); };
  const sample = (from) => { const q = window.__probe; if (!q.on) return;
    const ta = ${INPUT};
    const list = document.querySelector('#slash-list, #mention-list');
    const shown = list && getComputedStyle(list).visibility !== 'hidden';
    const s = { frame: q.frame, from, t: performance.now(), list: shown ? box(list) : null, id: list?.id ?? null, ta: box(ta), card: box(ta?.closest('.composer')),
      rows: list ? list.querySelectorAll('[role=option]').length : 0, yield: !!document.querySelector('.hero-greeting[data-yield]') };
    const last = q.frames[q.frames.length - 1];
    if (last && last.frame === s.frame) q.frames[q.frames.length - 1] = { ...s, t: last.t }; else q.frames.push(s); };
  window.__probeSample = sample;
  if (!window.__probeRO) { window.__probeRO = true; const Real = window.ResizeObserver;
    window.ResizeObserver = class extends Real { constructor(cb) { super((entries, ro) => { cb(entries, ro); window.__probeSample?.('ro'); }); } }; }
  const tick = () => { if (!p.on) return; p.frame++; sample('raf'); requestAnimationFrame(tick); };
  requestAnimationFrame(tick); return true; })()`;

const app = await launchLiveApp({
  name: "slash-placement", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: {
    HOME: userHome, CODEX_HOME: path.join(userHome, ".codex"), CLAUDE_CONFIG_DIR: path.join(userHome, ".claude"),
    REALM_BUNDLED_SKILLS: path.join(userHome, "no-bundled-skills"), REALM_FAKE_STANDS_IN: "claude,codex",
  },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
let film = null;
page.on("Page.screencastFrame", (f) => { film?.(f); page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });

async function emulate(h) {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: h, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive'); hold();
    new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);
}
const ground = (on) => ev(`(() => { const r = document.documentElement; r.style.background = ${on} ? (r.dataset.mode === "light" ? "#e9e9ec" : "#17181b") : ""; return true; })()`);

const VK = { "/": [191, "Slash"], "@": [50, "Digit2"], r: [82, "KeyR"] };
async function press(k) {
  const [vk, code] = VK[k];
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, text: k, unmodifiedText: k, ...(k === "@" ? { modifiers: 8 } : {}) });
  await sleep(60);
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
}
const clearDraft = () => ev(`(() => { const el = ${INPUT}; el.focus(); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, "");
  el.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);

/** The verdict for one sampled frame: where the list's bottom sits against the text box's top. */
const judge = (f) => {
  if (!f.list || !f.ta) return null;
  const gap = Math.round((f.ta[1] - f.list[3]) * 10) / 10;
  return { gap, below: f.list[1] >= f.ta[1], wrong: Math.abs(gap - 4) > 1.5 };
};

async function pass(label, h, keys) {
  await clearDraft();
  await until(() => ev(`!document.querySelector('#slash-list, #mention-list') && document.activeElement === ${INPUT}`), 5_000, "an empty focused draft");
  await sleep(500);
  const dir = path.join(FILMS, `${TAG}-${label}`);
  fs.mkdirSync(dir, { recursive: true });
  const frames = [];
  let n = 0;
  film = (f) => { const file = `f${String(n++).padStart(4, "0")}.jpg`; fs.writeFileSync(path.join(dir, file), Buffer.from(f.data, "base64")); frames.push({ file, t: f.metadata.timestamp * 1000 }); };
  await page.send("Page.startScreencast", { format: "jpeg", quality: 92, everyNthFrame: 1 });
  await sleep(300);
  await ev(PROBE);
  for (const k of keys) { await press(k); await sleep(500); }
  await ev(`(() => { window.__probe.on = false; return true; })()`);
  await sleep(200);
  film = null;
  await page.send("Page.stopScreencast");
  const probe = await ev(`({ keys: window.__probe.keys, frames: window.__probe.frames, origin: performance.timeOrigin })`);
  // Per key: the frames from the key until 300 ms after.
  const perKey = probe.keys.map(([t, key], i) => {
    const end = Math.min(t + 300, probe.keys[i + 1]?.[0] ?? Infinity);
    const seen = probe.frames.filter((f) => f.t >= t && f.t < end && f.list);
    const verdicts = seen.map((f) => ({ t: Math.round(f.t - t), ...judge(f), list: f.list, ta: f.ta, card: f.card, rows: f.rows, yield: f.yield }));
    return { key, at: t, epoch: probe.origin + t, frames: verdicts, wrong: verdicts.filter((v) => v.wrong).length, below: verdicts.filter((v) => v.below).length };
  });
  fs.writeFileSync(path.join(dir, "frames.json"), JSON.stringify({ frames, keys: perKey.map((k) => ({ key: k.key, epoch: k.epoch })) }));
  return perKey;
}

const table = [];
try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, 900)`);
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [id, description] of SKILLS) {
    const d = path.join(app.home, "skills", id); fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, "SKILL.md"), `---\nname: ${id}\ndescription: ${description}\n---\n\n# ${id}\n\n${description}.\n`);
  }
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `document.addEventListener('DOMContentLoaded', () => ${STUB})` });
  await page.send("Page.reload", {});
  await sleep(1500);
  await until(() => ev(`!!(${INPUT}) && !document.querySelector('form.onboarding')`), 30_000, "the prompter after reload");
  await ev(STUB);
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "motion on");
  const space = (await api.call("spaces.list", {}))[0];
  const listed = await api.call("skills.list", { spaceId: space.id });
  row("the scan sees only the made-up skills", listed.skills.length === SKILLS.length, listed.skills.map((s) => s.id));

  for (const [mode, theme] of [["light", "one"], ["dark", "rosepine"], ["dark", "catppuccin"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    if (mode === "dark") await api.call("settings.set", { key: "ui.themeName.dark", value: theme });
    await until(() => ev(`document.documentElement.dataset.mode === "${mode}" && document.documentElement.dataset.theme === "${theme}"`), 10_000, `${mode} ${theme}`);
    await sleep(1000);
    for (const h of HEIGHTS) {
      await emulate(h);
      await sleep(700);
      const state = await ev(`({ hero: !!document.querySelector('.hero-greeting'), lifted: document.querySelector('.composer-dock')?.dataset.layout ?? null, quiet: document.documentElement.hasAttribute('data-quiet') })`);
      if (!state.hero) row(`${mode}-${theme}-${h}: an empty session with the greeting`, false, state);
      await ground(true);
      for (const [list, keys] of [["slash", ["/", "r"]], ["mention", ["@", "r"]]]) {
        const label = `${mode}-${theme}-${h}-${list}`;
        const perKey = await pass(label, h, keys);
        for (const k of perKey) {
          const state = k.key === keys[0] ? "open" : "narrow";
          table.push({ theme: `${mode}-${theme}`, height: h, list, state, frames: k.frames.length, wrong: k.wrong, below: k.below, first: k.frames[0] ? { t: k.frames[0].t, gap: k.frames[0].gap } : null });
          console.log(`ROW ${label} ${state} frames=${k.frames.length} wrong=${k.wrong} below=${k.below} gaps=${k.frames.slice(0, 5).map((f) => f.gap).join(",")}`);
        }
        fs.writeFileSync(path.join(OUT, `${TAG}-${label}-frames.json`), JSON.stringify(perKey, null, 1));
        // The list at rest, narrowed, as a still.
        await ev(STUB);
        await app.screenshot(path.join(OUT, `${TAG}-${mode}-${theme}-${h}-${list}-rest.png`));
      }
      await clearDraft();
      await ground(false);
    }
  }
  fs.writeFileSync(path.join(OUT, `${TAG}-table.json`), JSON.stringify(table, null, 1));
  const wrong = table.reduce((n, r) => n + r.wrong, 0);
  if (TAG !== "before") row("no frame has a list away from the prompter", wrong === 0, { wrong });
  else console.log(`BEFORE wrong frames: ${wrong}`);
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(userHome, { recursive: true, force: true });
}
