/**
 * Live checks for the key helper (native/RealmKeys.swift) and what main and Settings do with it.
 *
 *   node apps/desktop/scripts/realm-keys-live.mjs taps       the helper alone, on real event taps
 *   node apps/desktop/scripts/realm-keys-live.mjs app        the built app: a double-tap opens the quick chat panel
 *   node apps/desktop/scripts/realm-keys-live.mjs settings   captures of Settings ▸ Keys ▸ From anywhere
 *   node apps/desktop/scripts/realm-keys-live.mjs sides      the built app: which modifier opens the quick chat
 *   node apps/desktop/scripts/realm-keys-live.mjs hold       the built app: Try it sees Right Control once it is chosen
 *
 * Whether a session tap delivers an event, whether returning nil keeps it from the next tap, and
 * whether main hears the helper are none of them things the suite can see: `realmkeys decide` and
 * realm-keys.test.ts hold the decisions, and this holds the wiring.
 *
 * SAFE WHILE SOMEONE TYPES. `taps` and `app` put two taps in the session for under 20 seconds: the
 * helper, started with --only-tagged so it returns every event that is not this run's untouched and
 * unread, and lib/realm-keys-proof.swift, which posts the tagged events and removes them again at
 * the tail (its header lists what it posts: F18 to F20 and modifiers, never a letter). Both end
 * themselves at 18 s and are killed from here at 20. Neither asks for a permission: without
 * Accessibility for whatever started this script, they say so and nothing is posted.
 * `settings` starts no tap at all: the app is given a stand-in helper that only prints.
 * `sides` and `hold` start no tap and post nothing either: their stand-in runs the helper's own decider
 * (`realmkeys decide`) on events this script writes, with the config main sent.
 * `app` and `settings` give the app a stand-in calendar helper too, so neither reads a real calendar.
 *
 * REBUILD FIRST for `app` and `settings` (`pnpm build`): they boot apps/desktop/out, not the sources.
 * LIVE_OUT names the folder the results and captures go to.
 */
import { execFileSync, spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const part = process.argv[2];
const out = process.env.LIVE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "realm-keys-out-"));
const tools = fs.mkdtempSync(path.join(os.tmpdir(), "realm-keys-tools-"));
const tag = randomInt(1 << 20, 2 ** 31);
/** Named for this run, so a process list can be asked about exactly this helper. */
const helperName = `realmkeys-live-${tag}`;
const helper = path.join(tools, helperName);
const proof = path.join(tools, "realm-keys-proof");
const F18 = 79, F19 = 80, FN = 63, SHIFT = 56, RIGHT_OPTION = 61;

/**
 * What the app is given as its calendar helper, so no run reads the calendar of whoever is at the
 * Mac: it answers that access was never asked for, then waits for its stdin to close.
 */
function calendarStandIn() {
  const file = path.join(tools, "meetingwatch-stand-in.sh");
  fs.writeFileSync(file, `#!/bin/bash\necho '{"access":"notDetermined"}'\ncat > /dev/null\n`, { mode: 0o755 });
  return file;
}

const results = [];
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};

function buildTools() {
  execFileSync("swiftc", ["-O", "-o", helper, path.join(desktopRoot, "native/RealmKeys.swift")], { stdio: "inherit" });
  execFileSync("swiftc", ["-O", "-o", proof, path.join(desktopRoot, "scripts/lib/realm-keys-proof.swift")], { stdio: "inherit" });
}

/** A child's stdout as lines, each parsed, with a way to wait for the next one that matches. */
function lines(child) {
  const seen = [];
  const waiting = [];
  let buf = "";
  child.stdout.on("data", (d) => {
    buf += d;
    for (let nl = buf.indexOf("\n"); nl !== -1; nl = buf.indexOf("\n")) {
      const line = JSON.parse(buf.slice(0, nl));
      buf = buf.slice(nl + 1);
      seen.push(line);
      for (const w of waiting.splice(0)) (w.match(line) ? w.resolve(line) : waiting.push(w));
    }
  });
  child.on("exit", (code) => { for (const w of waiting.splice(0)) w.reject(new Error(`exited with ${code} while waiting`)); });
  return { seen, next: (match) => new Promise((resolve, reject) => waiting.push({ match, resolve, reject })) };
}

/** Kills `children` at 20 s whatever this script is doing. Returns the way to stand it down. */
function watchdog(...children) {
  const timer = setTimeout(() => { for (const c of children) c.kill("SIGKILL"); }, 20_000);
  return () => clearTimeout(timer);
}

/** The proof tool: runs a scenario and answers with the tagged events that got past the helper. */
async function startProof() {
  const child = spawn(proof, [String(tag)], { stdio: ["pipe", "pipe", "inherit"] });
  const said = lines(child);
  const run = async (scenario) => {
    const answer = said.next((l) => l.scenario === scenario || l.error);
    child.stdin.write(`${scenario}\n`);
    const line = await answer;
    if (line.error) throw new Error(line.error);
    // Longer than the double-tap's gap, so one scenario's last tap cannot pair with the next one's first.
    await sleep(350);
    return line;
  };
  await run("canary");
  /** The event taps `pid` has installed, as the window server lists them. */
  const tapsOf = async (pid) => {
    const answer = said.next((l) => l.taps || l.error);
    child.stdin.write(`taps ${pid}\n`);
    return (await answer).taps;
  };
  return { child, run, tapsOf, end: () => new Promise((resolve) => { child.once("exit", resolve); child.stdin.end(); }) };
}

/** Every process running this run's helper, by pid and parent. Names only: never a command line. */
function helpersRunning() {
  return execFileSync("ps", ["-axo", "pid=,ppid=,comm="], { encoding: "utf8" }).split("\n")
    .filter((l) => l.trim().endsWith(helperName)).map((l) => { const [pid, ppid] = l.trim().split(/\s+/); return { pid: Number(pid), ppid: Number(ppid) }; });
}

/* ── taps: the helper alone ───────────────────────────────────────────────────────────────── */

/** One helper, one proof tool, a config, and scenarios with what each must do. */
async function tapsRun(title, steps, { swallow = false } = {}) {
  const child = spawn(helper, [...(swallow ? ["--swallow"] : []), "--only-tagged", String(tag), "--exit-after", "18"], { stdio: ["pipe", "pipe", "inherit"] });
  const said = lines(child);
  const ready = await said.next((l) => l.ready);
  const proofTool = await startProof();
  const standDown = watchdog(child, proofTool.child);
  console.log(`\n${title} (macOS ${ready.active ? "lets this helper swallow" : "DOES NOT let this helper swallow"})`);
  try {
    for (const step of steps) {
      if (step.installed) {
        const installed = await proofTool.tapsOf(child.pid);
        check(`${title}: ${step.as}`, JSON.stringify(installed) === JSON.stringify(step.installed), installed);
        continue;
      }
      if (step.config) { child.stdin.write(`${JSON.stringify({ doubleTap: true, doubleTapKey: "either", maxHold: 0.25, maxGap: 0.3, hold: "fn", chords: [], reportHold: false, ...step.config })}\n`); await sleep(100); continue; }
      const from = said.seen.length;
      const { reached, slowestMs } = await proofTool.run(step.scenario);
      const heard = said.seen.slice(from);
      const got = { doubleTaps: heard.filter((l) => l.t === "doubleTap").length, chords: heard.filter((l) => l.t === "chord").map((l) => l.code), reached };
      const want = { doubleTaps: step.doubleTaps ?? 0, chords: step.chords ?? [], reached: step.reached };
      const ok = got.doubleTaps === want.doubleTaps && JSON.stringify(got.chords) === JSON.stringify(want.chords)
        && (typeof want.reached === "number" ? reached.length === want.reached : JSON.stringify(reached) === JSON.stringify(want.reached));
      check(`${title}: ${step.as ?? step.scenario}`, ok, ok ? { fired: got.doubleTaps, chords: got.chords, reachedApps: reached.length, slowestMs } : { got, want });
    }
  } finally {
    await proofTool.end();
    child.stdin.end();
    await new Promise((resolve) => child.once("exit", resolve));
    standDown();
  }
  return ready.active;
}

async function taps() {
  buildTools();
  // `reached` is how many of the posted events got past the helper: all of them, since it only
  // ever swallows a registered chord.
  const listenOnly = [{ options: "listenOnly", keys: true, pointer: true }];
  await tapsRun("double-tap", [
    { installed: listenOnly, as: "started for the double-tap alone, its one tap cannot hold a key" },
    { config: {} },
    { scenario: "two taps 120 ms apart", doubleTaps: 1, reached: 4 },
    { scenario: "left then right Command", doubleTaps: 1, reached: 4 },
    { scenario: "three taps", doubleTaps: 1, reached: 6 },
    { scenario: "Command and a key, then a tap", reached: 6 },
    { scenario: "a tap, then Command and a key", reached: 6 },
    { scenario: "Command and a key, twice", reached: 8 },
  ]);
  await tapsRun("double-tap, holds and modifiers", [
    { config: {} },
    { scenario: "Command held 600 ms, then a tap", reached: 4 },
    { scenario: "a tap, then Command held 600 ms", reached: 4 },
    { scenario: "two taps 500 ms apart", reached: 4 },
    { scenario: "Command-Shift, then a tap", reached: 6 },
    { scenario: "both Command keys overlapping", reached: 4 },
  ]);
  await tapsRun("double-tap, pointer", [
    { config: {} },
    { scenario: "Command-click, then a tap", reached: 5 },
    { scenario: "a tap, a click, a tap", reached: 5 },
    { scenario: "Command-scroll, then a tap", reached: 5 },
    { scenario: "a tap, a scroll, a tap", reached: 5 },
    // The same taps with nothing between still fire: the rows above are not a helper gone deaf.
    { scenario: "two taps 120 ms apart", as: "control: two taps after the pointer rows", doubleTaps: 1, reached: 4 },
    { config: { doubleTap: false } },
    { scenario: "two taps 120 ms apart", as: "two taps with the double-tap off", reached: 4 },
  ]);
  // What the helper's taps cost an event on its way through: the same scenarios with no helper.
  const alone = await startProof();
  const standDown = watchdog(alone.child);
  for (const scenario of ["two taps 120 ms apart", "a tap, a click, a tap", "a tap, a scroll, a tap"]) {
    const { reached, slowestMs } = await alone.run(scenario);
    check(`no helper running: ${scenario}`, reached.length === (scenario.includes("120") ? 4 : 5), { reachedApps: reached.length, slowestMs });
  }
  await alone.end();
  standDown();

  const fnOnly = [`flagsChanged:${FN}`, `flagsChanged:${FN}`];
  const active = await tapsRun("chords", [
    { installed: [{ options: "listenOnly", keys: false, pointer: true }, { options: "default", keys: true, pointer: false }], as: "started to swallow, its key tap is active and its pointer tap is not" },
    { config: {} },
    { scenario: "Fn and the registered key", as: "no chord registered: Fn and a key", reached: [fnOnly[0], `keyDown:${F19}`, `keyUp:${F19}`, fnOnly[1]] },
    { config: { chords: [F19] } },
    { scenario: "Fn and the registered key", chords: [F19], reached: fnOnly },
    { scenario: "Fn and an unregistered key", reached: [fnOnly[0], `keyDown:${F18}`, `keyUp:${F18}`, fnOnly[1]] },
    { scenario: "the registered key alone", reached: [`keyDown:${F19}`, `keyUp:${F19}`] },
    { scenario: "the registered key with the Fn flag and no Fn key", reached: [`keyDown:${F19}`, `keyUp:${F19}`] },
    { scenario: "Fn, Shift and the registered key", reached: [fnOnly[0], `flagsChanged:${SHIFT}`, `keyDown:${F19}`, `keyUp:${F19}`, `flagsChanged:${SHIFT}`, fnOnly[1]] },
    { scenario: "Right Option and the registered key", as: "Right Option and the registered key, while Fn is the held key",
      reached: [`flagsChanged:${RIGHT_OPTION}`, `keyDown:${F19}`, `keyUp:${F19}`, `flagsChanged:${RIGHT_OPTION}`] },
    { config: { chords: [F19], hold: "rightOption" } },
    { scenario: "Right Option and the registered key", as: "Right Option and the registered key, as the held key", chords: [F19], reached: [`flagsChanged:${RIGHT_OPTION}`, `flagsChanged:${RIGHT_OPTION}`] },
    { scenario: "Fn and the registered key", as: "Fn and the registered key, while Right Option is the held key", reached: [fnOnly[0], `keyDown:${F19}`, `keyUp:${F19}`, fnOnly[1]] },
  ], { swallow: true });
  check("macOS lets this helper swallow, so the swallow rows mean something", active);
  // Without --swallow the same registered chord is reported and reaches the app: a listen-only tap.
  await tapsRun("chords, started without --swallow", [
    { installed: listenOnly, as: "back to no chords, its one tap cannot hold a key" },
    { config: { chords: [F19] } },
    { scenario: "Fn and the registered key", chords: [F19], reached: [fnOnly[0], `keyDown:${F19}`, `keyUp:${F19}`, fnOnly[1]] },
  ]);
}

/* ── the built app ────────────────────────────────────────────────────────────────────────── */

/** The first-run sheet answered, so the window is a space with a prompter. */
async function throughOnboarding(page) {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await until(() => page.eval(`!!document.querySelector('.onboarding input:not([type=radio])')`), 20_000, "onboarding");
  await page.eval(`(() => {
    const input = document.querySelector('.onboarding input:not([type=radio])');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'Live');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.closest('form').requestSubmit();
    return true; })()`);
  await until(() => page.eval(`!!document.querySelector('.composer')`), 20_000, "the prompter");
}

async function openKeysSettings(app) {
  await app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).webContents.send("app:command", "settings.open")`);
  await until(() => app.page.eval(`!!document.querySelector('input[name="settings-page-tab"][value="keys"]')`), 10_000, "Settings");
  await app.page.eval(`document.querySelector('input[name="settings-page-tab"][value="keys"]').click(); true`);
  await until(() => app.page.eval(`!!document.querySelector('[data-setting="keys-try"]')`), 10_000, "Settings ▸ Keys");
}
const leaveKeysSettings = (app) => app.page.eval(`document.querySelector('input[name="settings-page-tab"][value="general"]').click(); true`);

/**
 * A capture of `selector` (or the `closest` ancestor of it), with a margin, laid over the theme's
 * page colour: the panes are see-through, and a capture that keeps their alpha reads as whatever a
 * viewer puts behind it.
 */
async function shoot(app, file, selector, closest = null) {
  const { clip, page: [r, g, b] } = await app.page.eval(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    const box = (${JSON.stringify(closest)} ? el.closest(${JSON.stringify(closest)}) : el).getBoundingClientRect();
    const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--page');
    ctx.fillRect(0, 0, 1, 1);
    return { clip: { x: Math.round(box.left) - 24, y: Math.round(box.top) - 24, width: Math.round(box.width) + 48, height: Math.round(box.height) + 48 }, page: [...ctx.getImageData(0, 0, 1, 1).data] };
  })()`);
  // No tooltip in the picture: one for whatever holds focus or the pointer lies over the row beside it.
  await app.page.eval(`document.activeElement?.blur(); window.dispatchEvent(new Event("resize")); true`);
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  await sleep(400);
  await app.page.send("Emulation.setDefaultBackgroundColorOverride", { color: { r, g, b, a: 1 } });
  await app.screenshot(file, clip);
  await app.page.send("Emulation.setDefaultBackgroundColorOverride", {});
  return file;
}

const keysState = (page) => page.eval(`window.realm.keys.state()`);
/** The quick chat panel is the one window of Realm's that cannot be resized. Quiet mode keeps it off the screen. */
const panelVisible = (app) => app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => !w.isResizable())?.isVisible() === true`);
const tryRow = (page) => page.eval(`[...document.querySelectorAll('.keys-try-key')].map((el) => el.textContent)`);

async function appPart() {
  buildTools();
  // What the app starts as its helper: the real one, acting only on this run's events.
  const wrapper = path.join(tools, "realmkeys-wrapper.sh");
  fs.writeFileSync(wrapper, `#!/bin/bash\nexec "${helper}" --only-tagged ${tag} --exit-after 18\n`, { mode: 0o755 });
  const app = await launchLiveApp({ name: "realm-keys", inspect: true, env: { REALM_KEYS_BIN: wrapper, REALM_MEETINGWATCH_BIN: calendarStandIn() } });
  let stopped = false;
  try {
    await throughOnboarding(app.page);
    // A helper started now, so its 18 seconds cover what follows whatever the boot took.
    const restartHelper = async () => {
      await app.page.eval(`window.realm.keys.setDoubleTap(false).then(() => window.realm.keys.setDoubleTap(true))`);
      return until(async () => ["active", "listening"].includes(await keysState(app.page)) && keysState(app.page), 5000, "the helper to say which tap it got");
    };
    // Nothing has touched the setting yet: this is main reading an unset key as on.
    check("on a fresh home main started one helper by itself", helpersRunning().length === 1, { state: await keysState(app.page), helpers: helpersRunning().length });
    await restartHelper();

    let proofTool = await startProof();
    let standDown = watchdog(proofTool.child);
    const installed = await proofTool.tapsOf(helpersRunning()[0].pid);
    check("the app's helper holds no active tap: nothing has registered a chord", JSON.stringify(installed) === JSON.stringify([{ options: "listenOnly", keys: true, pointer: true }]), installed);
    check("before any tap, the quick chat panel is not open", !(await panelVisible(app)));
    await proofTool.run("two taps 500 ms apart");
    await sleep(600);
    check("two taps 500 ms apart open nothing", !(await panelVisible(app)));
    await proofTool.run("two taps 120 ms apart");
    // The first open makes the panel's window and waits on its page.
    const opened = await until(() => panelVisible(app), 15_000, "the quick chat panel").then(() => true, () => false);
    check("a double-tap of Command opens the quick chat panel", opened);
    await proofTool.end();
    standDown();

    await restartHelper();
    proofTool = await startProof();
    standDown = watchdog(proofTool.child);
    await proofTool.run("two taps 120 ms apart");
    const putAway = await until(async () => !(await panelVisible(app)), 5000, "the panel to be put away").then(() => true, () => false);
    check("a second double-tap puts the panel away", putAway);
    await proofTool.end();
    standDown();

    await restartHelper();
    await openKeysSettings(app);
    await app.page.eval(`document.querySelector('[data-setting="double-tap-command"] input').click(); true`);
    await until(() => app.page.eval(`!document.querySelector('[data-setting="double-tap-command"] input').checked`), 3000, "the switch to read off");
    await sleep(300);
    proofTool = await startProof();
    standDown = watchdog(proofTool.child);
    await proofTool.run("two taps 120 ms apart");
    await until(async () => (await tryRow(app.page))[0]?.includes("Seen") && !(await tryRow(app.page))[0].includes("Not"), 3000, "Try it to show the double-tap").catch(() => {});
    const shown = await tryRow(app.page);
    check("with the setting off, Settings' Try it still shows the double-tap", shown[0] === "⌘⌘Seen", shown);
    await sleep(600);
    check("with the setting off, the double-tap opens nothing", !(await panelVisible(app)));
    await proofTool.end();
    standDown();

    await leaveKeysSettings(app);
    await until(async () => (await keysState(app.page)) === "off", 5000, "main to stop the helper");
    await until(async () => helpersRunning().length === 0, 3000, "the helper process to go").catch(() => {});
    check("with the setting off and Settings closed, no helper is running", helpersRunning().length === 0, { state: await keysState(app.page), helpers: helpersRunning() });

    await restartHelper();
    const before = helpersRunning();
    check("control: turned on again, one helper is running", before.length === 1, before);
    await app.stop();
    stopped = true;
    await until(async () => helpersRunning().length === 0, 5000, "the helper to go with the app").catch(() => {});
    check("after quit no helper is left, under launchd or anywhere", helpersRunning().length === 0, helpersRunning());
  } finally {
    if (!stopped) await app.stop();
    for (const { pid } of helpersRunning()) process.kill(pid, "SIGKILL");
  }
}

/* ── Settings captures ────────────────────────────────────────────────────────────────────── */

/** A helper that taps nothing: it reports the state its folder names and repeats what `say` is given. */
const STAND_IN = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const state = fs.readFileSync(path.join(__dirname, "state"), "utf8").trim();
if (state === "denied") process.exit(2);
if (state === "needsInputMonitoring") process.exit(3);
console.log(JSON.stringify({ ready: true, active: state === "active" }));
const say = path.join(__dirname, "say");
fs.writeFileSync(say, "");
let said = 0;
setInterval(() => {
  const all = fs.readFileSync(say, "utf8");
  process.stdout.write(all.slice(said));
  said = all.length;
}, 150);
process.stdin.on("end", () => process.exit(0)).resume();
`;

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  const pending = new Map();
  let id = 0;
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); pending.get(msg.id)?.(msg); });
  return {
    ready: new Promise((resolve, reject) => { ws.addEventListener("open", resolve); ws.addEventListener("error", reject); }),
    call: (method, params) => new Promise((resolve, reject) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? resolve(msg.result) : reject(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

async function settingsPart() {
  const standIn = path.join(tools, "realmkeys-stand-in.cjs");
  fs.writeFileSync(standIn, STAND_IN, { mode: 0o755 });
  fs.writeFileSync(path.join(tools, "state"), "active");
  const app = await launchLiveApp({ name: "realm-keys-settings", inspect: true, env: { REALM_KEYS_BIN: standIn, REALM_MEETINGWATCH_BIN: calendarStandIn() } });
  try {
    await throughOnboarding(app.page);
    const api = rpc(app.ports.server, await daemonToken(app.home));
    await api.ready;
    // Main's switch off, and only main's: the stand-in then runs for the page alone, so leaving the
    // page ends it and coming back starts it in the next state. The row still reads the default, on.
    await app.page.eval(`window.realm.keys.setDoubleTap(false)`);
    await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 2, mobile: false });

    const states = [
      { name: "denied", state: "denied", say: [] },
      { name: "needs-input-monitoring", state: "needsInputMonitoring", say: [] },
      { name: "listening", state: "listening", say: [] },
      { name: "active", state: "active", say: [] },
      { name: "active-seen", state: "active", say: ['{"t":"doubleTap"}', '{"t":"hold","down":true}'] },
    ];
    for (const look of ["plain", "glass"]) {
      await api.call("settings.set", { key: "ui.look", value: look });
      await app.page.send("Page.reload", {});
      await until(() => app.page.eval(`!!document.querySelector('.composer')`), 20_000, "the prompter after a reload");
      await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
      await openKeysSettings(app);
      for (const s of states) {
        await leaveKeysSettings(app);
        await until(async () => (await keysState(app.page)) === "off", 5000, "the stand-in to stop");
        fs.writeFileSync(path.join(tools, "state"), s.state);
        await app.page.eval(`document.querySelector('input[name="settings-page-tab"][value="keys"]').click(); true`);
        await until(async () => (await keysState(app.page)) === s.state, 5000, `the page's helper to be ${s.state}`);
        for (const line of s.say) fs.appendFileSync(path.join(tools, "say"), `${line}\n`);
        await sleep(700);
        const rows = await app.page.eval(`[...document.querySelectorAll('[data-setting="double-tap-command"], [data-setting="assistant-hold-key"], [data-setting="keys-access"], [data-setting="keys-try"]')].map((el) => el.dataset.setting + ': ' + el.innerText.replace(/\\s+/g, ' ').trim())`);
        for (const mode of ["dark", "light"]) {
          await app.page.eval(`document.documentElement.dataset.mode = ${JSON.stringify(mode)}; true`);
          await sleep(350);
          const file = await shoot(app, path.join(out, `settings-${s.name}-${look}-${mode}.png`), '[data-setting="double-tap-command"]', ".field");
          console.log(`SHOT ${file}`);
        }
        results.push({ name: `settings rows, ${look}, ${s.name}`, ok: true, detail: rows });
        console.log(`ROWS ${look} ${s.name} ${JSON.stringify(rows)}`);
      }
    }
    api.close();
  } finally {
    await app.stop();
  }
}

/* ── sides: which modifier opens the quick chat ──────────────────────────────────────────── */

/**
 * The app's helper for `sides`: no tap. Each batch of events this script writes to `say`, ending in a
 * line "end", goes to a fresh `realmkeys decide` with the last config main sent, and what the
 * decider says is printed as the helper would print it. Every config main sends is kept in `configs`.
 */
const DECIDER = (bin) => `#!/usr/bin/env node
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const configs = path.join(__dirname, "configs");
const say = path.join(__dirname, "say");
if (!fs.existsSync(say)) fs.writeFileSync(say, "");
let config = null;
let input = "";
process.stdin.on("data", (d) => {
  input += d;
  for (let nl = input.indexOf("\\n"); nl !== -1; nl = input.indexOf("\\n")) {
    config = input.slice(0, nl);
    input = input.slice(nl + 1);
    fs.appendFileSync(configs, config + "\\n");
  }
});
process.stdin.on("end", () => process.exit(0));
console.log(JSON.stringify({ ready: true, active: false }));
let said = fs.readFileSync(say, "utf8").length;
let batch = [];
setInterval(() => {
  const all = fs.readFileSync(say, "utf8");
  const fresh = all.slice(said);
  said = all.length;
  for (const line of fresh.split("\\n").filter(Boolean)) {
    if (line !== "end") { batch.push(line); continue; }
    const decided = config ? execFileSync(${JSON.stringify(bin)}, ["decide"], { input: [config, ...batch].join("\\n") + "\\n", encoding: "utf8" }) : "";
    batch = [];
    for (const d of decided.split("\\n").filter(Boolean)) for (const o of JSON.parse(d).out ?? []) process.stdout.write(JSON.stringify(o) + "\\n");
  }
}, 100);
`;

const NO_FLAGS = 0x100;
/** Each modifier's key code, and the flags it sets while it is down alone. */
const MODIFIERS = {
  leftCommand: [55, 0x100008], rightCommand: [54, 0x100010], leftOption: [58, 0x80020],
  rightOption: [61, 0x80040], leftControl: [59, 0x40001], rightControl: [62, 0x42000],
};
const MODIFIER_NAME = {
  leftCommand: "Left Command", rightCommand: "Right Command", leftOption: "Left Option",
  rightOption: "Right Option", leftControl: "Left Control", rightControl: "Right Control",
};
/** Seconds on the decider's clock: each pair starts well clear of the last, so no two pair up. */
let clock = 0;
/** Two taps of `first` then `second` (MODIFIERS' names), 120 ms apart, as a keyboard sends them. */
function pair(first, second = first) {
  clock += 10;
  const lines = [];
  for (const [i, key] of [first, second].entries()) {
    const t = clock + i * 0.18;
    const [code, flags] = MODIFIERS[key];
    lines.push(`flags ${t.toFixed(3)} ${code} ${flags}`, `flags ${(t + 0.06).toFixed(3)} ${code} ${NO_FLAGS}`);
  }
  fs.appendFileSync(path.join(tools, "say"), `${lines.join("\n")}\nend\n`);
}
const lastConfig = () => {
  const file = path.join(tools, "configs");
  const lines = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
  return lines.length ? JSON.parse(lines.at(-1)) : null;
};
const lastDoubleTapKey = () => lastConfig()?.doubleTapKey ?? null;

/** A pair, and whether it opened the panel. `whileOpen` runs with the panel up; the same pair puts it away again. */
async function opens(app, first, second = first, whileOpen = null) {
  pair(first, second);
  const opened = await until(() => panelVisible(app), 15_000, "the quick chat panel").then(() => true, () => false);
  if (!opened) return false;
  if (whileOpen) await whileOpen();
  pair(first, second);
  await until(async () => !(await panelVisible(app)), 5000, "the panel to be put away");
  return true;
}
/** A pair that should open nothing: the panel stays shut a second after it. */
async function staysShut(app, first, second = first) {
  pair(first, second);
  await sleep(1000);
  return !(await panelVisible(app));
}

const keyMenu = `document.querySelector('select[aria-label="Key to double-tap"]')`;
async function chooseKey(app, value) {
  await app.page.eval(`(() => {
    const menu = ${keyMenu};
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(menu, ${JSON.stringify(value)});
    menu.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  })()`);
  await until(async () => lastDoubleTapKey() === value, 5000, `main to send ${value}`);
}

/** The panel's own page, as a PNG: the window is see-through in quiet mode, its page is not. */
async function shootPanel(app, file) {
  // The inspector's require is not in scope inside a function, so it is handed in.
  const size = await app.main.eval(`(async (require) => {
    const panel = require("electron").BrowserWindow.getAllWindows().find((w) => !w.isResizable());
    const image = await panel.webContents.capturePage();
    require("node:fs").writeFileSync(${JSON.stringify(file)}, image.toPNG());
    return image.getSize();
  })(require)`);
  console.log(`SHOT ${file} ${JSON.stringify(size)}`);
  return file;
}

async function sidesPart() {
  const scratchHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-keys-sides-home-"));
  const env = {
    HOME: scratchHome, REALM_LAYA_VENV: path.join(scratchHome, "laya-venv"), REALM_LAYA_HF_HOME: path.join(scratchHome, "laya-hf"),
    REALM_KEYS_BIN: path.join(tools, "realmkeys-decider.cjs"), REALM_MEETINGWATCH_BIN: calendarStandIn(),
  };
  execFileSync("swiftc", ["-O", "-o", helper, path.join(desktopRoot, "native/RealmKeys.swift")], { stdio: "inherit" });
  fs.writeFileSync(env.REALM_KEYS_BIN, DECIDER(helper), { mode: 0o755 });

  // A fresh home: nothing stored, so the default. Kept for the migration's second launch below.
  const app = await launchLiveApp({ name: "realm-keys-sides", inspect: true, keep: true, env });
  const home = app.home;
  let stopped = false;
  try {
    await sidesOnFreshHome(app);
    await app.stop();
    stopped = true;
    await sidesAfterMigration(home, env);
  } finally {
    if (!stopped) await app.stop();
    fs.rmSync(path.dirname(home), { recursive: true, force: true });
    if (fs.existsSync(env.REALM_LAYA_VENV)) console.log(`Laya had installed into ${env.REALM_LAYA_VENV}`);
    fs.rmSync(scratchHome, { recursive: true, force: true });
  }
}

async function sidesOnFreshHome(app) {
  await throughOnboarding(app.page);
  await until(async () => lastDoubleTapKey() !== null, 10_000, "main to configure the helper");
  check("fresh home: main asks the helper for Left Command", lastDoubleTapKey() === "left", { doubleTapKey: lastDoubleTapKey() });
  check("fresh home: a double-tap of Left Command opens the quick chat", await opens(app, "leftCommand"));
  check("fresh home: a double-tap of Right Command opens nothing", await staysShut(app, "rightCommand"));
  check("fresh home: Left then Right opens nothing", await staysShut(app, "leftCommand", "rightCommand"));

  await openKeysSettings(app);
  check("Settings shows Left Command chosen", await app.page.eval(`${keyMenu}.value === "left"`));
  /** Each choice in Settings, and the modifiers whose double-tap it opens the quick chat on. */
  const opensOn = {
    right: ["rightCommand"], either: ["leftCommand", "rightCommand"], leftOption: ["leftOption"], rightOption: ["rightOption"],
    leftControl: ["leftControl"], rightControl: ["rightControl"], left: ["leftCommand"],
  };
  const glyph = (choice) => (choice.endsWith("Option") ? "⌥⌥" : choice.endsWith("Control") ? "⌃⌃" : "⌘⌘");
  for (const [choice, keys] of Object.entries(opensOn)) {
    await chooseKey(app, choice);
    for (const key of Object.keys(MODIFIERS)) {
      const want = keys.includes(key);
      const seenBefore = (await tryRow(app.page))[0];
      const shot = want && choice === "rightControl" ? () => shootPanel(app, path.join(out, "panel-open-right-control.png")) : null;
      const opened = want ? await opens(app, key, key, shot) : !(await staysShut(app, key));
      await sleep(300);
      const seenAfter = (await tryRow(app.page))[0];
      check(`chosen ${choice}: a double-tap of ${MODIFIER_NAME[key]} ${want ? "opens" : "does not open"} the quick chat, and Try it ${want ? "shows it" : "shows nothing"}`,
        opened === want && seenAfter === (want ? `${glyph(choice)}Seen` : seenBefore), { opened, seenBefore, seenAfter });
    }
    if (choice === "either") check("chosen either: Left then Right opens the quick chat", await opens(app, "leftCommand", "rightCommand"));
    const rows = await app.page.eval(`[...document.querySelectorAll('[data-setting="double-tap-side"], [data-setting="keys-try"]')].map((el) => el.innerText.replace(/\\s+/g, ' ').trim())`);
    results.push({ name: `rows with ${choice} chosen`, ok: true, detail: rows });
    console.log(`ROWS ${choice} ${JSON.stringify(rows)}`);
  }

  // The switch still turns the double-tap off and on, on the chosen key.
  await app.page.eval(`document.querySelector('[data-setting="double-tap-command"] input').click(); true`);
  await until(() => app.page.eval(`!document.querySelector('[data-setting="double-tap-command"] input').checked`), 3000, "the switch to read off");
  await sleep(300);
  check("switch off: a double-tap of Left Command opens nothing", await staysShut(app, "leftCommand"));
  await app.page.eval(`document.querySelector('[data-setting="double-tap-command"] input').click(); true`);
  await sleep(300);
  check("switch on again: a double-tap of Left Command opens the quick chat", await opens(app, "leftCommand"));

  // Captures of the control: Plain and Glass, dark and light, on Left Command and on Right Control.
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 2, mobile: false });
  for (const look of ["plain", "glass"]) {
    await api.call("settings.set", { key: "ui.look", value: look });
    await app.page.send("Page.reload", {});
    await until(() => app.page.eval(`!!document.querySelector('.composer, input[name="settings-page-tab"]')`), 20_000, "the window after a reload");
    await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await openKeysSettings(app);
    for (const choice of ["left", "rightControl"]) {
      await chooseKey(app, choice);
      for (const mode of ["dark", "light"]) {
        await app.page.eval(`document.documentElement.dataset.mode = ${JSON.stringify(mode)}; true`);
        await sleep(350);
        console.log(`SHOT ${await shoot(app, path.join(out, `double-tap-key-${choice}-${look}-${mode}.png`), '[data-setting="double-tap-side"]', ".field")}`);
      }
    }
  }
  api.close();
}

/**
 * The migration, then the built app: `home` as a home from before it, with the double-tap saved on.
 * Migrations have landed since, and rewinding past them would run their ALTERs twice, so the
 * migration's own statement is run here instead.
 */
async function sidesAfterMigration(home, env) {
  const { DatabaseSync } = await import("node:sqlite");
  const { migrations } = await import(path.join(desktopRoot, "../server/src/db/migrations.ts"));
  const db = new DatabaseSync(path.join(home, "realm.db"));
  db.exec(`DELETE FROM settings WHERE key = 'keys.doubleTapSide';
    INSERT INTO settings (key, value_json) VALUES ('keys.doubleTapCommand', 'true') ON CONFLICT(key) DO UPDATE SET value_json = 'true';`);
  db.exec(migrations.find((m) => m.includes("'keys.doubleTapSide'")));
  db.close();
  fs.rmSync(path.join(tools, "configs"), { force: true });
  const again = await launchLiveApp({ name: "realm-keys-sides-again", inspect: true, env: { ...env, REALM_HOME: home } });
  try {
    await until(() => again.page.eval(`!!document.querySelector('.composer, input[name="settings-page-tab"]')`), 20_000, "the window");
    await until(async () => lastDoubleTapKey() !== null, 10_000, "main to configure the helper");
    check("upgraded home that saved the double-tap on: main asks the helper for either key", lastDoubleTapKey() === "either", { doubleTapKey: lastDoubleTapKey() });
    check("upgraded home: a double-tap of Right Command still opens the quick chat", await opens(again, "rightCommand"));
    check("upgraded home: a double-tap of Left Command still opens the quick chat", await opens(again, "leftCommand"));
  } finally {
    await again.stop();
  }
}

/* ── hold: Try it with Right Control as the held key ──────────────────────────────────────── */

const CONTROL_FLAGS = { left: 0x40001, right: 0x42000 };
const CONTROL_KEYCODE = { left: 59, right: 62 };
/**
 * A Control key pressed, and the function that lets it go. Each batch goes to a fresh decider, which
 * did not see the press, so the release batch carries the press again before it.
 */
function controlPress(side) {
  clock += 10;
  const down = `flags ${clock} ${CONTROL_KEYCODE[side]} ${CONTROL_FLAGS[side]}`;
  fs.appendFileSync(path.join(tools, "say"), `${down}\nend\n`);
  return () => fs.appendFileSync(path.join(tools, "say"), `${down}\nflags ${clock + 0.5} ${CONTROL_KEYCODE[side]} ${NO_FLAGS}\nend\n`);
}
const holdTry = (app) => app.page.eval(`document.querySelectorAll('[data-setting="keys-try"] .keys-try-key')[1]?.innerText.replace(/\\s+/g, ' ').trim() ?? null`);

/** Dark or light through Settings ▸ Appearance, as someone would pick it. */
async function setMode(app, mode) {
  await app.page.eval(`document.querySelector('input[name="settings-page-tab"][value="appearance"]').click(); true`);
  await until(() => app.page.eval(`!!document.querySelector('input[name="settings-theme"][value="${mode}"]')`), 10_000, "Settings ▸ Appearance");
  await app.page.eval(`document.querySelector('input[name="settings-theme"][value="${mode}"]').click(); true`);
  await until(() => app.page.eval(`document.documentElement.dataset.mode === "${mode}"`), 10_000, mode);
  await sleep(900);
}

/**
 * The rows from the held key down to Try it, drawn over the theme's page colour: the panes are
 * see-through, and a capture that keeps their alpha reads as whatever a viewer puts behind it.
 */
async function shootHoldRows(app, file) {
  const clip = await app.page.eval(`(() => {
    document.querySelector('[data-setting="keys-try"]').scrollIntoView({ block: 'end' });
    const top = document.querySelector('[data-setting="assistant-hold-key"]').getBoundingClientRect();
    const bottom = document.querySelector('[data-setting="keys-try"]').getBoundingClientRect();
    return { x: Math.round(top.left) - 24, y: Math.round(top.top) - 24, width: Math.round(top.width) + 48, height: Math.round(bottom.bottom - top.top) + 48 };
  })()`);
  await app.page.eval(`document.activeElement?.blur(); true`);
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  await sleep(400);
  const { data } = await app.page.send("Page.captureScreenshot", { format: "png", clip: { scale: 1, ...clip } });
  const flat = await app.page.eval(`(async () => {
    const img = new Image();
    img.src = "data:image/png;base64,${data}";
    await img.decode();
    const canvas = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--page');
    ctx.fillRect(0, 0, img.width, img.height);
    ctx.drawImage(img, 0, 0);
    return canvas.toDataURL('image/png').split(',')[1];
  })()`);
  fs.writeFileSync(file, Buffer.from(flat, "base64"));
  return file;
}

async function holdPart() {
  const scratchHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-keys-hold-home-"));
  const env = {
    HOME: scratchHome, REALM_LAYA_VENV: path.join(scratchHome, "laya-venv"), REALM_LAYA_HF_HOME: path.join(scratchHome, "laya-hf"),
    REALM_KEYS_BIN: path.join(tools, "realmkeys-decider.cjs"), REALM_MEETINGWATCH_BIN: calendarStandIn(),
  };
  execFileSync("swiftc", ["-O", "-o", helper, path.join(desktopRoot, "native/RealmKeys.swift")], { stdio: "inherit" });
  fs.writeFileSync(env.REALM_KEYS_BIN, DECIDER(helper), { mode: 0o755 });
  const app = await launchLiveApp({ name: "realm-keys-hold", inspect: true, env });
  try {
    await throughOnboarding(app.page);
    await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 820, deviceScaleFactor: 2, mobile: false });
    await openKeysSettings(app);
    const choices = await app.page.eval(`[...document.querySelectorAll('input[name="settings-assistant-hold-key"]')].map((i) => i.closest('label').innerText.trim())`);
    check("Settings offers four keys to hold", JSON.stringify(choices) === JSON.stringify(["Fn", "Right Option", "Right Command", "Right Control"]), choices);

    await app.page.eval(`document.querySelector('input[name="settings-assistant-hold-key"][value="rightControl"]').click(); true`);
    await until(async () => lastConfig()?.hold === "rightControl" && lastConfig()?.reportHold === true, 5000, "main to send rightControl");
    check("main asks the helper for Right Control while the page watches", true, lastConfig());
    check("Try it names Right Control", (await holdTry(app)) === "Right Control Not seen yet", await holdTry(app));

    const leftUp = controlPress("left");
    await sleep(800);
    check("Left Control is not seen", (await holdTry(app)) === "Right Control Not seen yet", await holdTry(app));
    leftUp();
    const rightUp = controlPress("right");
    await until(async () => (await holdTry(app)) === "Right Control Held", 5000, "Try it to show Right Control held").catch(() => {});
    check("Right Control held reads Held", (await holdTry(app)) === "Right Control Held", await holdTry(app));
    rightUp();
    await until(async () => (await holdTry(app)) === "Right Control Seen", 5000, "Try it to show Right Control seen").catch(() => {});
    check("Right Control let go reads Seen", (await holdTry(app)) === "Right Control Seen", await holdTry(app));

    // Leaving the page ends its watch, so each capture comes back to Keys and holds Right Control again.
    for (const mode of ["dark", "light"]) {
      await setMode(app, mode);
      await until(async () => lastConfig()?.reportHold === false, 5000, "the watch to end");
      await openKeysSettings(app);
      await until(async () => lastConfig()?.reportHold === true, 5000, "the watch to start again");
      const up = controlPress("right");
      await until(async () => (await holdTry(app)) === "Right Control Held", 5000, `Try it held, ${mode}`).catch(() => {});
      check(`Right Control held reads Held, ${mode}`, (await holdTry(app)) === "Right Control Held", await holdTry(app));
      console.log(`SHOT ${await shootHoldRows(app, path.join(out, `hold-right-control-held-${mode}.png`))}`);
      up();
      await sleep(300);
    }
  } finally {
    await app.stop();
    fs.rmSync(scratchHome, { recursive: true, force: true });
  }
}

const parts = { taps, app: appPart, settings: settingsPart, sides: sidesPart, hold: holdPart };
if (!parts[part]) {
  console.error("usage: node apps/desktop/scripts/realm-keys-live.mjs taps|app|settings|sides|hold");
  process.exit(64);
}
// Behind the lock screen a posted event reaches no tap, so the proof tool's first answer never comes.
if (part === "taps" || part === "app") {
  const front = execFileSync("lsappinfo", ["front"], { encoding: "utf8" }).trim();
  if (execFileSync("lsappinfo", ["info", "-only", "bundleid", front], { encoding: "utf8" }).includes("com.apple.loginwindow")) {
    console.error("the screen is locked: unlock the Mac and run this again");
    fs.rmSync(tools, { recursive: true, force: true });
    process.exit(75);
  }
}
try {
  fs.mkdirSync(out, { recursive: true });
  await parts[part]();
} finally {
  fs.rmSync(tools, { recursive: true, force: true });
  fs.writeFileSync(path.join(out, `${part}-results.json`), `${JSON.stringify(results, null, 2)}\n`);
  console.log(`\n${results.filter((r) => !r.ok).length} failed of ${results.length}. Results in ${out}`);
}
process.exit(process.exitCode ?? 0);
