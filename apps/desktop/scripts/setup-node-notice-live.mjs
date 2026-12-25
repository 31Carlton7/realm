/**
 * Live check: setup's "Choose your agent" step on a Mac with no Node.js, where Codex's card says it
 * installs with npm and offers Get Node.js. Does that notice keep clear of the Codex row above it?
 *
 *   pnpm build && node apps/desktop/scripts/setup-node-notice-live.mjs
 *
 * Boots the BUILT app quietly on a scratch home and a scratch HOME. Node is hidden from the APP, not
 * from this script: the app is started with launchd's bare PATH and a $SHELL that answers the
 * login-shell PATH lookup with that same bare PATH, so neither the inherited PATH nor the login
 * shell's can bring npm back, and Codex has no binary to find. Claude's card is the fake's.
 *
 * For each face (dark, then light) the step is entered fresh from Welcome. Every frame from the
 * step's first paint until the notice has settled is sampled in the page, with the notice's boxes
 * measured against the row's (radio, mark, name, maker). Captures are taken as the notice first
 * shows, a moment after, and settled; then the Codex row is pressed and held for three seconds,
 * released, and clicked again, with a capture during the hold and after each click.
 *
 * Captures and results.json go to LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { advanceSetup, waitForSetup } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-setup-node-notice-live");
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

const BARE_PATH = "/usr/bin:/bin:/usr/sbin:/sbin";
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-setup-node-notice-home-"));
const shell = path.join(fakeHome, "login-shell");
fs.writeFileSync(shell, `#!/bin/sh\necho __REALM_ENV_START__\necho PATH=${BARE_PATH}\necho __REALM_ENV_END__\n`, { mode: 0o755 });

const W = 1200, H = 860;
const app = await launchLiveApp({
  name: "setup-node-notice", timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, SHELL: shell, PATH: BARE_PATH, REALM_FAKE_STANDS_IN: "claude", REALM_NO_LAYA_AUTO_INSTALL: "1" },
});
const { page } = app;
const ev = (expr) => page.eval(expr);

const CODEX = `[...document.querySelectorAll('.agent-card')].find((c) => c.querySelector('.row-copy strong')?.textContent === 'Codex')`;

/** The Codex card's boxes, and how much of the notice's area lands on the row's parts. */
const MEASURE = `(() => {
  const card = ${CODEX}; if (!card) return null;
  const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }; };
  const ink = (e) => { if (!e) return null; const range = document.createRange(); range.selectNodeContents(e); const r = range.getBoundingClientRect(); return { x: +r.left.toFixed(1), y: +r.top.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) }; };
  const area = (a, b) => !a || !b ? 0 : Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const head = card.querySelector('.ob-agent-choice');
  const foot = card.querySelector(':scope > :not(.ob-agent-choice)');
  const note = card.querySelector('.agent-card-note');
  const button = foot?.querySelector('button');
  const parts = { radio: box(head.querySelector('.radio')), mark: box(head.querySelector('.agent-mark')),
    name: ink(head.querySelector('.row-copy strong')), by: ink(head.querySelector('.row-copy small')) };
  const notice = { note: ink(note), button: box(button) };
  const overlaps = {};
  for (const [n, a] of Object.entries(notice)) for (const [p, b] of Object.entries(parts)) { const v = area(a, b); if (v > 0) overlaps[n + '/' + p] = +v.toFixed(1); }
  const c = box(card);
  const outside = Object.entries(notice).filter(([, a]) => a && (a.x < c.x - 0.5 || a.y < c.y - 0.5 || a.x + a.w > c.x + c.w + 0.5 || a.y + a.h > c.y + c.h + 0.5)).map(([n]) => n);
  return { card: c, head: box(head), foot: box(foot), ...parts, ...notice, overlaps, outside,
    footText: foot?.textContent.trim() ?? null,
    running: document.getAnimations().filter((a) => a.playState === 'running').length };
})()`;

/** Every frame for `ms` (or until `stopWhen` has held for `tail` ms), counting the frames where the
 *  notice lands on the row. Runs in the page so nothing between two frames is missed. */
const sampleFrames = (ms, tail = 1500) => ev(`new Promise((resolve) => {
  const t0 = performance.now(); const frames = []; let sawRefusal = null;
  const tick = () => {
    const m = ${MEASURE}; const t = performance.now() - t0;
    if (m) frames.push({ t: Math.round(t), text: m.footText, overlap: Object.values(m.overlaps).reduce((a, b) => a + b, 0), running: m.running, head: m.head.w });
    if (m && sawRefusal === null && /npm/.test(m.footText)) sawRefusal = t;
    if (t > ${ms} || (sawRefusal !== null && t - sawRefusal > ${tail})) {
      const hit = frames.filter((f) => f.overlap > 0);
      resolve({ frames: frames.length, refusalAt: sawRefusal && Math.round(sawRefusal), overlapFrames: hit.length,
        firstOverlap: hit[0] ?? null, lastOverlap: hit.at(-1) ?? null, firstFrame: frames[0] ?? null, lastFrame: frames.at(-1) ?? null,
        texts: [...new Set(frames.map((f) => f.text))] });
      return;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})`);

const shot = async (name) => {
  const clip = await ev(`(() => { const r = document.querySelector('.onboarding').getBoundingClientRect(); return { x: Math.max(0, r.left - 24), y: Math.max(0, r.top - 24), width: r.width + 48, height: r.height + 48 }; })()`);
  const file = await app.screenshot(path.join(OUT, `${name}.png`), clip);
  console.log(`SHOT ${file}`);
};

const centerOf = async (sel) => ev(`(() => { const r = (${sel}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
const mouse = (type, { x, y }) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 });

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  row("the app runs Electron 45.3.0", /Electron\/45\.3\.0/.test(await ev("navigator.userAgent")), (await ev("navigator.userAgent")).match(/Electron\/[\d.]+/)?.[0]);

  for (const mode of ["dark", "light"]) {
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: mode }] });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    if (await ev(`!!document.querySelector('.onboarding[data-step="agent"]')`)) {
      await ev(`(() => { [...document.querySelectorAll('.onboarding button')].find((b) => b.textContent.trim() === 'Back').click(); return true; })()`);
    }
    await waitForSetup(page, "welcome");
    await sleep(600);

    const sampling = sampleFrames(45_000);
    await advanceSetup(page, "welcome");
    await waitForSetup(page, "agent");
    let firstNote = false;
    const t0 = Date.now();
    while (Date.now() - t0 < 45_000) {
      const m = await ev(MEASURE);
      if (m && !firstNote && m.note) { firstNote = true; await shot(`${mode}-1-notice-first`); }
      if (m && /npm/.test(m.footText ?? "")) break;
      await sleep(40);
    }
    await shot(`${mode}-2-refusal-shown`);
    await sleep(150);
    await shot(`${mode}-3-refusal-150ms`);
    const frames = await sampling;
    await sleep(1500);
    const settled = await ev(MEASURE);
    await shot(`${mode}-4-settled`);
    row(`${mode}: Node is hidden from the app, so Codex says it installs with npm and offers Get Node.js`,
      /installs with npm/.test(settled?.footText ?? "") && /Get Node\.js/.test(settled?.footText ?? ""), settled?.footText);
    row(`${mode}: settled, the notice lands on none of the Codex row`, Object.keys(settled.overlaps).length === 0 && settled.outside.length === 0,
      { overlaps: settled.overlaps, outside: settled.outside, card: settled.card, head: settled.head, foot: settled.foot, radio: settled.radio, mark: settled.mark, name: settled.name, by: settled.by, note: settled.note, button: settled.button });
    row(`${mode}: no frame from the step's first paint to settled puts the notice on the row`, frames.overlapFrames === 0, frames);

    // The press: down on the Codex row, held three seconds, up; then a second click.
    const at = await centerOf(`${CODEX}.querySelector('.ob-agent-choice')`);
    await mouse("mouseMoved", at);
    await mouse("mousePressed", at);
    await sleep(1500);
    const held = await ev(MEASURE);
    await shot(`${mode}-5-press-held`);
    await sleep(1500);
    await mouse("mouseReleased", at);
    await sleep(400);
    const afterFirst = await ev(MEASURE);
    await shot(`${mode}-6-after-first-click`);
    await mouse("mousePressed", at);
    await mouse("mouseReleased", at);
    await sleep(1500);
    const afterSecond = await ev(MEASURE);
    await shot(`${mode}-7-after-second-click`);
    const picked = await ev(`${CODEX}.querySelector('input[type=radio]').checked`);
    row(`${mode}: the press picks Codex`, picked, picked);
    row(`${mode}: held and after both clicks, the notice lands on none of the row`,
      [held, afterFirst, afterSecond].every((m) => Object.keys(m.overlaps).length === 0),
      { held: held.overlaps, afterFirst: afterFirst.overlaps, afterSecond: afterSecond.overlaps, head: afterSecond.head, foot: afterSecond.foot });
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
