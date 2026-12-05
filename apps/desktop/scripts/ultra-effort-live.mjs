/**
 * Live check for the ultra effort, Codex's and Claude's (run with: pnpm build && node apps/desktop/scripts/ultra-effort-live.mjs)
 *
 * Boots the REAL app (built out/main + dist/main.js) on a scratch home, with the scripted agent
 * standing in for Claude and Codex under their own names (REALM_FAKE_STANDS_IN). The stand-in's
 * Codex catalog carries Codex's own levels: GPT-6 Astra goes up to ultra, GPT-6 Luna stops at max.
 * Nothing is billed. In each face it proves:
 *
 *   1. on Astra the effort track has six dots, End reaches Ultra, the session keeps "ultra", and the
 *      track wears max's light (the heat, the fill's glass, the knob's glow);
 *   2. a turn at ultra runs on the scripted agent — its echo comes back;
 *   3. on Luna the track has five dots and End stops at Max.
 *
 * Then Claude, whose Ultra is Max with ultracode on, offered only while the session's own handshake
 * says its model can run it. The stand-in answers as Claude Code 2.1.333 did: Haiku 4.5 cannot, and
 * the other models can. In each face:
 *
 *   4. before the session's first message the track is Claude's five levels, as it was;
 *   5. after it, on Opus 5.5, the track has six dots, End reaches Ultra and the session keeps "ultra";
 *   6. on Haiku 4.5 Ultra is gone and the track shows Max, while the session still keeps "ultra";
 *   7. back on Opus 5.5 the track is at Ultra again, with nothing pressed.
 *
 * Screenshots go to LIVE_OUT. Ports: LIVE_SERVER_PORT / LIVE_CDP_PORT (8811 / 9223). It touches
 * only its own scratch home, deletes it at the end, and kills only what holds its own two ports.
 */
import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { spawnLiveElectron } from "./lib/live-app.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9223);
const SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8811);
const OUT_DIR = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-ultra-effort-live");
fs.mkdirSync(OUT_DIR, { recursive: true });
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-ultra-effort-"));
const home = path.join(scratch, "home");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// The pane on show: a session opened over another leaves the first one's pane mounted and hidden.
const CHIP = '.pane-slot:not([hidden]) .composer button[aria-label="Model"]';
let electron = null;

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

/** Claude and Codex answer as installed and signed in; every other agent is absent. */
function stubs() {
  const dir = path.join(scratch, "bin");
  fs.mkdirSync(dir, { recursive: true });
  const write = (name, body) => { const p = path.join(dir, name); fs.writeFileSync(p, body); fs.chmodSync(p, 0o755); return p; };
  const claude = write("claude", `#!/bin/bash\ncase "$1" in\n  --version) echo "2.1.333 (Claude Code)";;\n  auth) echo '{"loggedIn": true}';;\n  *) exit 1;;\nesac\n`);
  const codex = write("codex", `#!/bin/bash\ncase "$1" in\n  --version) echo "codex-cli 0.146.0";;\n  login) echo "Logged in using ChatGPT";;\n  *) exit 1;;\nesac\n`);
  const absent = path.join(dir, "not-installed");
  return {
    REALM_CLAUDE_BIN: claude, REALM_CODEX_BIN: codex,
    ...Object.fromEntries(["CURSOR", "GEMINI", "OPENCODE", "COPILOT", "GOOSE", "QWEN", "GROK", "FX", "DEEPSEEK", "OPENHANDS", "HERMES"].map((k) => [`REALM_${k}_BIN`, absent])),
  };
}

const portFree = (port) => new Promise((resolve) => {
  const s = connect({ port, host: "127.0.0.1" });
  s.once("connect", () => { s.destroy(); resolve(false); });
  s.once("error", () => resolve(true));
});

async function until(fn, ms, tag) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout:${tag}`);
    await sleep(100);
  }
}

function socket(url, protocols) {
  const ws = new WebSocket(url, protocols);
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(String(msg.id))?.(msg);
  });
  return { ws, ready, pending, next: () => ++id };
}

function cdp(wsUrl) {
  const s = socket(wsUrl);
  return {
    ready: s.ready,
    send: (method, params) => new Promise((res, rej) => {
      const i = s.next();
      s.pending.set(String(i), (msg) => (msg.error ? rej(new Error(msg.error.message)) : res(msg.result)));
      s.ws.send(JSON.stringify({ id: i, method, params }));
    }),
  };
}

function rpc(port, token) {
  const s = socket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  return {
    ready: s.ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(s.next());
      s.pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      s.ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => s.ws.close(),
  };
}

/** Whatever is listening on a port this script started. Never a name match. */
function killPort(port) {
  try {
    const pids = execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { encoding: "utf8" })
      .split("\n").map((l) => Number(l.trim())).filter((n) => Number.isInteger(n) && n > 0 && n !== process.pid);
    for (const pid of pids) { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
  } catch { /* nothing listening */ }
}

async function evalIn(c, expr) {
  const r = await c.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page exception: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
}

const box = (c, sel) => evalIn(c, `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null;
  const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()`);

/** The picker and its chip in one frame, with a margin of the surface around them. */
async function shootPicker(c, name) {
  const p = await box(c, ".model-picker"), k = await box(c, CHIP);
  const x = Math.min(p.x, k.x) - 16, y = Math.min(p.y, k.y) - 16;
  const clip = { x, y, width: Math.max(p.x + p.width, k.x + k.width) + 16 - x, height: Math.max(p.y + p.height, k.y + k.height) + 16 - y, scale: 2 };
  const { data } = await c.send("Page.captureScreenshot", { format: "png", clip });
  const file = path.join(OUT_DIR, `${name}.png`);
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  console.log(`SHOT ${file}`);
}

const KEYS = { End: 35, Enter: 13, Escape: 27, Tab: 9 };
async function key(c, k) {
  await c.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: k, code: k, windowsVirtualKeyCode: KEYS[k], nativeVirtualKeyCode: KEYS[k] });
  if (k === "Enter") await c.send("Input.dispatchKeyEvent", { type: "char", key: k, text: "\r", unmodifiedText: "\r" });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code: k, windowsVirtualKeyCode: KEYS[k], nativeVirtualKeyCode: KEYS[k] });
  await sleep(200);
}
async function clickAt(c, x, y) {
  await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  await sleep(250);
}

async function openPicker(c) {
  if (await evalIn(c, `!!document.querySelector('.model-picker')`)) return;
  const open = () => evalIn(c, `(() => { const p = document.querySelector('.model-picker'); return !!p && getComputedStyle(p).visibility === 'visible'; })()`);
  // A press while the transcript is still settling a turn can be lost; press again until it opens.
  for (let i = 0; i < 3 && !(await open()); i++) {
    const k = await box(c, CHIP);
    await clickAt(c, k.x + k.width / 2, k.y + k.height / 2);
    await until(open, 2500, "picker").catch(() => null);
  }
  await until(open, 500, "picker");
  await sleep(350); // the arrival spring
}
async function closePicker(c) {
  await key(c, "Escape");
  await until(() => evalIn(c, `!document.querySelector('.model-picker')`), 3000, "picker closed").catch(() => null);
}
async function pickRow(c, label) {
  await openPicker(c);
  const at = await evalIn(c, `(() => { const o = [...document.querySelectorAll('.mp-row')].find((r) => r.getAttribute('aria-label') === ${JSON.stringify(label)});
    if (!o) return null; o.scrollIntoView({ block: 'nearest' }); const r = o.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  if (!at) return false;
  await clickAt(c, at.x, at.y);
  await sleep(400);
  return true;
}
/** The track's last level, the way a person reaches it: Tab to the slider, then End. */
async function trackToEnd(c) {
  await evalIn(c, `(document.querySelector('.model-picker input[aria-label="Search models"]')?.focus(), true)`);
  for (let i = 0; i < 6 && !(await evalIn(c, `document.activeElement?.getAttribute('role') === 'slider'`)); i++) await key(c, "Tab");
  await key(c, "End");
  await sleep(900); // the heavy level's light, running in the track
}

/** The track as drawn, and the light it wears. */
const track = (c) => evalIn(c, `(() => {
  const t = document.querySelector('.mp-run [role=slider]'); if (!t) return null;
  const fill = t.querySelector('.mp-track-fill'), knob = t.querySelector('.mp-track-knob');
  return {
    dots: t.querySelectorAll('.mp-track-dot').length, now: Number(t.getAttribute('aria-valuenow')), max: Number(t.getAttribute('aria-valuemax')),
    text: t.getAttribute('aria-valuetext'), effort: t.dataset.effort ?? null,
    level: document.querySelector('.mp-run-level')?.textContent ?? null, model: document.querySelector('.mp-run-model')?.textContent ?? null,
    heat: getComputedStyle(t).getPropertyValue('--heat').trim(), fillOverflow: fill ? getComputedStyle(fill).overflow : null,
    knobGlow: knob ? getComputedStyle(knob).boxShadow.split(/,(?![^(]*[)])/).length : 0,
  };
})()`);

async function setTheme(c, api, mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await c.send("Page.reload", {});
  await until(() => evalIn(c, `!!document.querySelector(${JSON.stringify(CHIP)})`), 30_000, "composer after reload");
  await holdKey(c);
  await sleep(1200);
  check(`the window is in ${mode} mode`, (await evalIn(c, `document.documentElement.dataset.mode`)) === mode);
}
/** A live window opens behind the person's own and greys its accent; hold it key. */
const holdKey = (c) => evalIn(c, `(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive');
  hold(); new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);

async function boot() {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  const mainEntry = path.join(repoRoot, "apps/desktop/out/main/index.js");
  if (!fs.existsSync(mainEntry)) throw new Error("apps/desktop/out is missing — run `pnpm build` first");
  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);', "await import(process.env.LIVE_MAIN);"].join("\n"));
  electron = spawnLiveElectron([wrapper, "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"], {
    env: {
      ...process.env, ...stubs(),
      REALM_HOME: home, REALM_HTML_MENUS: "1",
      REALM_PORT: String(SERVER_PORT), REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"),
      REALM_ENABLE_FAKE_AGENT: "1", REALM_FAKE_STANDS_IN: "claude,codex",
      LIVE_USER_DATA: path.join(scratch, "userData"), LIVE_MAIN: mainEntry,
    },
    stdio: ["ignore", "ignore", "ignore"],
  });
  const targets = () => fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json());
  const renderer = await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 60_000, "renderer target");
  const c = cdp(renderer.webSocketDebuggerUrl);
  await c.ready;
  await c.send("Runtime.enable");
  await c.send("Page.enable");
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 2, mobile: false });
  await until(() => evalIn(c, `!!document.querySelector('.onboarding input:not([type=radio])')`), 30_000, "onboarding");
  await evalIn(c, `(() => { const input = document.querySelector('.onboarding input:not([type=radio])');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Live");
    input.dispatchEvent(new Event("input", { bubbles: true })); input.closest("form").requestSubmit(); return true; })()`);
  await until(() => evalIn(c, `!!document.querySelector(${JSON.stringify(CHIP)})`), 30_000, "composer");
  await holdKey(c);
  const api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  const probe = await until(async () => {
    const all = await api.call("agents.probe", { force: false });
    return all.find((p) => p.kind === "codex" && p.models?.length) ? all : null;
  }, 30_000, "the stand-ins' probe");
  const codex = probe.find((p) => p.kind === "codex");
  check("Codex is the scripted agent standing in, so nothing is billed", codex.version === "fake", { version: codex.version });
  check("the stand-in's catalog gives Astra ultra and stops Luna at max",
    codex.models.find((m) => m.id === "gpt-6-astra")?.efforts?.at(-1) === "ultra" && codex.models.find((m) => m.id === "gpt-6-luna")?.efforts?.at(-1) === "max",
    codex.models.map((m) => [m.id, m.efforts]));
  await sleep(1500);
  const [sess] = await api.call("sessions.listAllFull", { profileId: null });
  return { c, api, sessionId: sess.id, probe };
}

const CLAUDE_TITLE = "Claude at Ultra";
/** The track's levels by name, lowest first, and where it stands. */
const ladder = (c) => evalIn(c, `(() => {
  const t = document.querySelector('.mp-run [role=slider]'); if (!t) return null;
  return { dots: t.querySelectorAll('.mp-track-dot').length, now: Number(t.getAttribute('aria-valuenow')), effort: t.dataset.effort ?? null,
    level: document.querySelector('.mp-run-level')?.textContent ?? null, model: document.querySelector('.mp-run-model')?.textContent ?? null };
})()`);
const chipEffort = (c) => evalIn(c, `document.querySelector(${JSON.stringify(CHIP)} + ' .chip-effort')?.textContent ?? null`);

/** A Claude session of its own, opened over the first: that one became Codex's above. */
async function openClaude(c, api) {
  const [space] = await api.call("spaces.list", {});
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: CLAUDE_TITLE, permissionMode: "default" });
  const row = `[...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${JSON.stringify(CLAUDE_TITLE)}))`;
  await until(() => evalIn(c, `!!${row}`), 20_000, "Claude session row");
  await evalIn(c, `(${row}.click(), true)`);
  await sleep(800);
  await until(() => evalIn(c, `document.querySelectorAll(${JSON.stringify(CHIP)}).length === 1`), 10_000, "one prompter");
  return session.id;
}

async function claude(c, api, mode, id, first) {
  const row = async () => (await api.call("sessions.listAllFull", { profileId: null })).find((s) => s.id === id);
  /** What the session's latest handshake said about Ultra. */
  const said = async () => {
    const init = (await api.call("sessions.events", { id, afterSeq: 0 })).map((e) => e.event).filter((e) => e.type === "init").at(-1)?.payload;
    return init ? { available: init.ultracodeAvailable ?? null, applied: init.ultracodeApplied ?? null } : null;
  };
  const settle = (want, tag) => until(async () => { const l = await ladder(c); return l && want(l) ? l : null; }, 8000, tag).catch(() => ladder(c));

  if (first) {
    await openPicker(c);
    const before = await ladder(c);
    check(`${mode}: before its first message the Claude session's track is the five levels it had`, before?.dots === 5 && before.model === "Opus 5.5", before);
    await closePicker(c);
    const text = `claude turn ${Date.now()}`;
    await api.call("sessions.send", { id, text, attachments: [], mentions: [] });
    const echo = await until(async () => (await api.call("sessions.events", { id, afterSeq: 0 })).map((e) => e.event)
      .filter((e) => e.type === "assistant_text").map((e) => e.payload.text).find((t) => t.includes(text)) ?? null, 30_000, "Claude echo").catch(() => null);
    check("the Claude session's turn ran on the scripted agent, its echo comes back", echo === `echo: ${text}`, echo);
    check("its handshake says Opus 5.5 can run Ultra, and that it is not on", JSON.stringify(await said()) === JSON.stringify({ available: true, applied: false }), await said());
    await openPicker(c);
    await settle((l) => l.dots === 6, "six dots");
    await trackToEnd(c);
  } else {
    await openPicker(c);
  }
  const shown = await settle((l) => l.level === "Ultra", "Ultra");
  check(`${mode}: on Opus 5.5 the track has six dots and stands at Ultra`, shown?.dots === 6 && shown.now === 5 && shown.level === "Ultra" && shown.effort === "ultra" && shown.model === "Opus 5.5", shown);
  const light = await track(c);
  check(`${mode}: Claude's Ultra wears max's light`, light?.heat === "1" && light.fillOverflow === "hidden" && light.knobGlow >= 3, light && { heat: light.heat, fill: light.fillOverflow, glow: light.knobGlow });
  const kept = await until(async () => ((await row())?.effort === "ultra" ? await row() : null), 5000, "ultra saved").catch(() => row());
  check(`${mode}: the Claude session keeps ultra`, kept?.effort === "ultra" && kept.model === "claude-opus-5-5" && kept.agentKind === "claude", kept && { effort: kept.effort, model: kept.model, agentKind: kept.agentKind });
  check(`${mode}: the handshake says ultracode is applied`, JSON.stringify(await said()) === JSON.stringify({ available: true, applied: true }), await said());
  await shootPicker(c, `${mode}-claude-ultra-shown`);
  await closePicker(c);
  check(`${mode}: the chip wears Ultra`, (await chipEffort(c)) === "Ultra", await chipEffort(c));

  check(`${mode}: Claude Haiku 4.5 is a row to pick`, await pickRow(c, "Claude Haiku 4.5"));
  await openPicker(c);
  const hidden = await settle((l) => l.model === "Haiku 4.5" && l.level !== "Ultra", "Ultra gone");
  check(`${mode}: on Haiku 4.5 Ultra is gone and the track stands at Max`, hidden?.dots === 5 && hidden.now === 4 && hidden.level === "Max" && hidden.effort === "max" && hidden.model === "Haiku 4.5", hidden);
  const still = await row();
  check(`${mode}: the session still keeps ultra, for a model that can run it`, still?.effort === "ultra" && still.model === "claude-haiku-4-5", still && { effort: still.effort, model: still.model });
  check(`${mode}: the handshake says Haiku 4.5 cannot run it, and nothing is applied`, JSON.stringify(await said()) === JSON.stringify({ available: false, applied: false }), await said());
  await shootPicker(c, `${mode}-claude-ultra-hidden`);
  await closePicker(c);
  check(`${mode}: the chip wears Max`, (await chipEffort(c)) === "Max", await chipEffort(c));

  check(`${mode}: Claude Opus 5.5 is a row to pick`, await pickRow(c, "Claude Opus 5.5"));
  await openPicker(c);
  const back = await settle((l) => l.model === "Opus 5.5" && l.level === "Ultra", "Ultra back");
  check(`${mode}: back on Opus 5.5 the track is at Ultra again, with nothing pressed`, back?.dots === 6 && back.level === "Ultra" && back.effort === "ultra", back);
  await closePicker(c);
}

async function main() {
  const { c, api, sessionId, probe } = await boot();
  const mine = async () => (await api.call("sessions.listAllFull", { profileId: null })).find((s) => s.id === sessionId);
  try {
    await setTheme(c, api, "dark");
    for (const mode of ["dark", "light"]) {
      if (mode === "light") await setTheme(c, api, "light");

      check(`${mode}: GPT-6 Astra is a row to pick`, await pickRow(c, "GPT-6 Astra"));
      await openPicker(c);
      await trackToEnd(c);
      const astra = await track(c);
      check(`${mode}: Astra's track has six dots and End reaches Ultra`,
        astra?.dots === 6 && astra.now === 5 && astra.max === 5 && astra.level === "Ultra" && astra.effort === "ultra" && astra.model === "GPT-6 Astra", astra);
      check(`${mode}: ultra wears max's light — full heat, the fill's glass, the knob's glow`,
        astra?.heat === "1" && astra.fillOverflow === "hidden" && astra.knobGlow >= 3, astra && { heat: astra.heat, fill: astra.fillOverflow, glow: astra.knobGlow });
      const row = await until(async () => ((await mine())?.effort === "ultra" ? await mine() : null), 5000, "ultra saved").catch(() => null);
      check(`${mode}: the session keeps ultra on Astra`, row?.effort === "ultra" && row.model === "gpt-6-astra" && row.agentKind === "codex", row && { effort: row.effort, model: row.model, agentKind: row.agentKind });
      await shootPicker(c, `${mode}-astra-ultra`);
      await closePicker(c);
      const chip = await evalIn(c, `document.querySelector(${JSON.stringify(CHIP)} + ' .chip-effort')?.textContent ?? null`);
      check(`${mode}: the chip wears Ultra`, chip === "Ultra", chip);

      if (mode === "dark") {
        const said = `ultra turn ${Date.now()}`;
        await evalIn(c, `(() => { const t = document.querySelector('.composer textarea'); t.focus();
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ${JSON.stringify(said)});
          t.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
        await sleep(250);
        await key(c, "Enter");
        const echo = await until(async () => {
          const evs = await api.call("sessions.events", { id: sessionId, afterSeq: 0 });
          return evs.map((e) => e.event).filter((e) => e.type === "assistant_text").map((e) => e.payload.text).find((t) => t.includes(said)) ?? null;
        }, 30_000, "echo").catch(() => null);
        check("a turn at ultra runs on the scripted agent — its echo comes back", echo === `echo: ${said}`, echo);
      }

      check(`${mode}: GPT-6 Luna is a row to pick`, await pickRow(c, "GPT-6 Luna"));
      await openPicker(c);
      await trackToEnd(c);
      const luna = await track(c);
      check(`${mode}: Luna's track has five dots and End stops at Max`,
        luna?.dots === 5 && luna.now === 4 && luna.max === 4 && luna.level === "Max" && luna.effort === "max" && luna.model === "GPT-6 Luna", luna);
      await shootPicker(c, `${mode}-luna-max`);
      await closePicker(c);
    }

    const stand = probe.find((p) => p.kind === "claude");
    check("Claude is the scripted agent standing in, so nothing is billed", stand?.version === "fake", { version: stand?.version });
    const claudeId = await openClaude(c, api);
    for (const mode of ["light", "dark"]) {
      if (mode === "dark") await setTheme(c, api, "dark");
      await claude(c, api, mode, claudeId, mode === "light");
    }
  } finally {
    api.close();
  }
}

try {
  await main();
} catch (err) {
  process.exitCode = 1;
  console.log(`FAIL ${err.message}`);
} finally {
  try { electron?.kill("SIGKILL"); } catch { /* gone */ }
  await stopDaemons(home).catch(() => {});
  for (const port of [SERVER_PORT, CDP_PORT]) killPort(port);
  fs.rmSync(scratch, { recursive: true, force: true });
  console.log(`out: ${OUT_DIR}`);
}
