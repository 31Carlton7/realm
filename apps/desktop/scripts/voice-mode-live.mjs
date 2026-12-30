/**
 * Live check for voice mode (run with: pnpm build && node apps/desktop/scripts/voice-mode-live.mjs).
 *
 * The BUILT app, quiet, on a scratch home with the scripted agent. No microphone is opened and the
 * page is muted: the page's microphone is a tone the script turns up and down, and the speech helper
 * is replaced in main by one that hears what the script says and speaks a tone. The IPC, the turn
 * taking, the messages and the view are the app's own.
 *
 *   spoken   a message said aloud is marked Spoken over its bubble and a typed one is not, and the
 *            agent alone is told its reply will be heard.
 *   talk     the call card in each state it has (connecting, listening, hearing, thinking,
 *            speaking, muted, waiting for a computer, error): words said hands-free become a
 *            message, its reply is read back and its lines stay on the card, Escape never hangs
 *            up, Try again starts a fresh call, and Hang up lets the helper go. Each state is
 *            pictured in One dark and light, on a plain pane and over the wave wallpaper.
 *   offer    where there is dictation (a Mac), the prompter's button is absent until Settings turns
 *            it on. Its settings list the voices of the Mac it runs on; one with none says so.
 *
 * Every capture is taken dark and light in Rosé Pine and One, and the settings and the prompter in
 * Realm's default themes as well. PNGs go to LIVE_OUT_DIR.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-voice-mode-live");
fs.mkdirSync(OUT, { recursive: true });
const js = JSON.stringify;
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-voice-mode-"));
const scriptFile = path.join(scratch, "fake-script.json");
fs.writeFileSync(scriptFile, js([
  { on: "repeat this back", emit: [{ kind: "echo" }] },
  { on: "Run the tests", emit: [{ kind: "tool", name: "Bash", input: { command: "pnpm test", description: "Run the tests" }, holdMs: 30_000, result: "ok" }] },
  { on: "", emit: [{ kind: "text", text: "Two things changed today. Search now finds a note as soon as it is saved, and the nightly rebuild only runs when a file changed outside the app." }] },
]));

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params = {}) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
  };
}

const HELPER = path.join(import.meta.dirname, "../native/bin/realmvoice");
const app = await launchLiveApp({
  name: "voice-mode", inspect: true, timeoutMs: 60_000,
  env: { REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile, REALM_VOICE_BIN: HELPER },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows", "--autoplay-policy=no-user-gesture-required"],
});
const { page } = app;
const ev = (expr) => page.eval(expr);
const SHOWN = (sel) => `[...document.querySelectorAll(${js(sel)})].findLast((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;

const CHOSEN = { dark: "rosepine", light: "one" }, DEFAULTS = { dark: "realm", light: "codex" };
const setThemes = async (themes) => { for (const [mode, name] of Object.entries(themes)) await api.call("settings.set", { key: `ui.themeName.${mode}`, value: name }); };

/** The window in each face, and `sel` alone beside it when one is named. */
async function shots(name, sel, themes = CHOSEN) {
  await setThemes(themes);
  for (const [mode, theme] of Object.entries(themes)) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(theme)}`), 15_000, mode);
    await sleep(800);
    await app.screenshot(path.join(OUT, `${name}-${mode}.png`));
    if (sel) {
      const box = await ev(`(() => { const r = ${SHOWN(sel)}.getBoundingClientRect(); return { x: r.x - 16, y: r.y - 16, width: r.width + 32, height: r.height + 32 }; })()`);
      await app.screenshot(path.join(OUT, `${name}-close-${mode}.png`), box);
    }
  }
}

/** The page's microphone: a tone, silent until the script calls `__say(true)`. */
const FAKE_MIC = `(() => {
  navigator.mediaDevices.getUserMedia = async () => {
    const ctx = new AudioContext(), out = ctx.createMediaStreamDestination(), level = ctx.createGain();
    level.gain.value = 0;
    for (const hz of [150, 320, 700, 1500, 2900]) { const o = ctx.createOscillator(); o.frequency.value = hz; o.connect(level); o.start(); }
    level.connect(out);
    window.__say = (on) => { level.gain.value = on ? 0.12 : 0; return true; };
    return out.stream;
  };
  return true;
})()`;

/** The speech helper, in main. It hears what `__hear` is given, and says a sentence as eight seconds of tone. */
const FAKE_HELPER = `(() => {
  const { ipcMain, BrowserWindow } = require("electron");
  for (const w of BrowserWindow.getAllWindows()) w.webContents.setAudioMuted(true);
  for (const c of ["voice:microphone", "voice:start"]) ipcMain.removeHandler(c);
  for (const c of ["voice:command", "voice:audio", "voice:stop"]) ipcMain.removeAllListeners(c);
  const v = globalThis.__voice = { sender: null, turn: 0, words: "", spoken: [], stops: 0 };
  const emit = (event) => v.sender.send("realm:voice", event);
  const RATE = 22050, SECONDS = 12;
  const tone = new Int16Array(RATE * SECONDS);
  for (let i = 0; i < tone.length; i++) for (const hz of [140, 300, 650, 1400, 2700]) tone[i] += 2200 * Math.sin((2 * Math.PI * hz * i) / RATE);
  const pcm = Buffer.from(tone.buffer).toString("base64");
  ipcMain.handle("voice:microphone", () => "granted");
  ipcMain.handle("voice:start", async (e) => {
    v.sender = e.sender;
    if (v.gate) await v.gate;
    return v.fail ? { t: "unavailable", reason: v.fail } : { t: "ready", stt: "analyzer" };
  });
  globalThis.__hold = () => { v.gate = new Promise((res) => { v.open = res; }); return true; };
  globalThis.__open = () => { v.open?.(); v.gate = null; return true; };
  ipcMain.on("voice:command", (_e, c) => {
    if (c.t === "listen") v.turn = c.turn;
    if (c.t === "end") emit({ t: "final", turn: v.turn, text: v.words });
    if (c.t === "speak") { v.spoken.push(c.text); emit({ t: "audio", id: c.id, rate: RATE, pcm }); emit({ t: "spoken", id: c.id }); }
  });
  ipcMain.on("voice:audio", () => {});
  ipcMain.on("voice:stop", () => { v.stops += 1; });
  globalThis.__hear = (words) => { v.words = words; emit({ t: "partial", turn: v.turn, text: words, settled: 0 }); return true; };
  return true;
})()`;

/** The window's store, which opens voice mode on an OS that has no button for it. */
const STORE = `(() => {
  const el = document.querySelector(".panehost") ?? document.querySelector("#root > *");
  const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"));
  for (let f = el[key]; f; f = f.return) { const v = f.memoizedProps?.value; if (typeof v?.getState === "function" && "openVoice" in v.getState()) return v; }
  return null;
})()`;

let api;
try {
  await setupLiveSpace(page, "Atlas");
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list");
  // A runner may have Reduce motion on, which rightly holds the bars still, so the app is told not to follow it.
  for (const [key, value] of Object.entries({ "ui.background": "off", "ui.reduceMotion": "off" })) await api.call("settings.set", { key, value });

  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", permissionMode: "default", title: "Morning catch-up" });
  const events = async () => (await api.call("sessions.events", { id: session.id, afterSeq: 0, limit: 500 })).map((e) => e.event);
  const replies = async () => (await events()).filter((e) => e.type === "assistant_text").map((e) => e.payload.text);
  const send = async (message) => {
    const before = (await replies()).length;
    await api.call("sessions.send", { id: session.id, ...message });
    await until(async () => (await replies()).length > before && (await api.call("sessions.get", { id: session.id })).status === "idle", 30_000, "the reply");
  };

  // spoken
  await send({ text: "Hello, repeat this back to me.", spoken: true });
  const [echoed] = await replies();
  check("spoken: the agent is told the message was said aloud", echoed.includes("said this aloud in voice mode"), echoed);
  await send({ text: "What changed today?", spoken: true });
  await send({ text: "And what about yesterday?" });
  const said = (await events()).filter((e) => e.type === "user_message").map((e) => ({ text: e.payload.text, spoken: e.payload.spoken ?? false }));
  check("spoken: the log keeps the words alone, and marks the two that were spoken",
    js(said) === js([{ text: "Hello, repeat this back to me.", spoken: true }, { text: "What changed today?", spoken: true }, { text: "And what about yesterday?", spoken: false }]), said);

  // Setup's Ready screen holds the window until a reload.
  await page.send("Page.reload", {});
  await sleep(1000);
  await until(() => ev(`!!document.querySelector(".sb-sessions .item-row") && !document.querySelector("[data-onboarding-ready]")`), 30_000, "the window after a reload");
  await until(() => ev(`(() => { const b = [...document.querySelectorAll(".sb-sessions .item-row")].find((e) => e.textContent.includes("Morning catch-up")); b?.click(); return !!b; })()`), 15_000, "the session's row");
  await until(() => ev(`document.querySelectorAll(".transcript-col .msg-user-row").length === 3`), 20_000, "the transcript");
  const marks = await ev(`[...document.querySelectorAll(".transcript-col .msg-user-row")].map((r) => r.querySelector(".msg-spoken")?.textContent ?? null)`);
  check("spoken: the transcript says so over those two alone", js(marks) === js(["Spoken", "Spoken", null]), marks);
  await shots("1-spoken", ".transcript-col .msg-user-row[data-spoken]");

  // talk
  // An unfocused window goes quiet, which holds the wave still.
  await ev(`(() => { const r = document.documentElement; const strip = () => { for (const a of ["data-quiet", "data-window-inactive", "data-window-covered"]) if (r.hasAttribute(a)) r.removeAttribute(a); };
    strip(); new MutationObserver(strip).observe(r, { attributes: true }); return true; })()`);
  await app.main.eval(FAKE_HELPER);
  await ev(FAKE_MIC);
  const card = () => ev(`(() => { const v = document.querySelector(".voice-card"); if (!v) return null;
    const w = v.querySelector(".voice-card-wave"), g = w.getContext("2d"), px = g.getImageData(0, 0, w.width, w.height).data;
    let dots = 0; for (let i = 3; i < px.length; i += 4) if (px[i] > 0) dots++;
    const r = v.getBoundingClientRect(), pane = v.parentElement.getBoundingClientRect();
    return { state: v.dataset.state, phase: v.dataset.phase, line: v.querySelector(".voice-card-state").textContent, dots,
      lines: [...v.querySelectorAll(".voice-card-line")].map((l) => l.dataset.who + ":" + l.textContent),
      inPane: v.parentElement.classList.contains("session-pane"), right: Math.round(pane.right - r.right), top: Math.round(r.top - pane.top),
      style: (() => { const c = getComputedStyle(v); return { shadow: c.boxShadow, backdrop: c.backdropFilter, opacity: c.opacity }; })() }; })()`);
  const state = (name) => until(async () => (await card())?.state === name, 20_000, `the card ${name}`);
  const say = async (words) => {
    await ev(`window.__say(true)`);
    await until(async () => (await card())?.phase === "hearing", 10_000, "the card hearing");
    await app.main.eval(`globalThis.__hear(${js(words)})`);
    await sleep(700);
  };
  const press = (label) => ev(`(() => { const b = [...document.querySelectorAll(".voice-card button")].find((k) => k.getAttribute("aria-label") === ${js(label)} || k.textContent === ${js(label)}); b?.click(); return !!b; })()`);
  const ONE = { dark: "one", light: "one" };
  /** A plain pane, and a dithered picture behind the transcript with the pane fully see-through. The
   *  store reads these settings at boot, and a reload would end the call, so they are set on it live. */
  const GROUNDS = {
    plain: { background: "off", paneAlpha: 0, groundAlpha: 55, lowPower: false },
    wall: { background: "rain-boulevard", paneAlpha: 0, groundAlpha: 55, lowPower: false },
  };
  /** The card in One dark and light, on a plain pane and over a wallpaper: the window, and the card alone. */
  const pictures = async (name) => {
    for (const [ground, look] of Object.entries(GROUNDS)) {
      await ev(`(() => { ${STORE}.setState(${js(look)}); return true; })()`);
      await sleep(600);
      await shots(`card-${name}-${ground}`, ".voice-card", ONE);
    }
    await ev(`(() => { ${STORE}.setState(${js(GROUNDS.plain)}); return true; })()`);
  };

  await app.main.eval(`globalThis.__hold()`);
  await ev(`(() => { ${STORE}.getState().openVoice(${js(session.id)}); return true; })()`);
  await state("connecting");
  const opening = await card();
  check("talk: the card stands in the session's pane, top right, and is not a window", opening.inPane && opening.right === 12 && opening.top === 12, opening);
  await pictures("1-connecting");
  await app.main.eval(`globalThis.__open()`);
  await state("listening");
  await sleep(600);
  const resting = await card();
  check("talk: the card casts no shadow, blurs nothing and is not see-through", resting.style.shadow === "none" && resting.style.backdrop === "none" && resting.style.opacity === "1", resting.style);
  await pictures("2-listening");

  await say("What changed today, and is any of it in the build I am running");
  const hearing = await card();
  check("talk: the words show on the card as they are heard, and the wave follows the microphone",
    hearing.lines.at(-1)?.startsWith("you:What changed today") && hearing.dots > resting.dots, { hearing: hearing.lines, dots: [resting.dots, hearing.dots] });
  await pictures("3-hearing");

  await ev(`window.__say(false)`);
  await state("speaking");
  await until(async () => (await card()).lines.some((l) => l.startsWith("voice:Two things changed today.")), 10_000, "the first sentence on the card");
  await sleep(500);
  const speaking = await card();
  check("talk: the reply is read back a line at a time under what was asked", speaking.lines.at(-2)?.startsWith("you:What changed today") && speaking.dots > resting.dots, speaking.lines);
  const last = (await events()).filter((e) => e.type === "user_message").at(-1).payload;
  check("talk: what was said is a message marked spoken", last.spoken === true && last.text.startsWith("What changed today, and"), last.text);
  await pictures("4-speaking");

  await ev(`document.querySelector(".voice-card").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await state("listening");
  await ev(`document.querySelector(".voice-card").dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))`);
  await sleep(300);
  check("talk: Escape stops the reading and never hangs up", !!(await card()));

  await say("Run the tests");
  await ev(`window.__say(false)`);
  await until(() => app.main.eval(`globalThis.__voice.spoken.includes("Run the tests.")`), 10_000, "the tool said aloud");
  await state("thinking");
  await pictures("5-thinking");
  await press("Stop");
  await state("listening");

  await press("Mute");
  await state("muted");
  check("talk: Mute is a pressed toggle", await ev(`document.querySelector('.voice-card [aria-label="Mute"]').getAttribute("aria-pressed")`) === "true");
  await pictures("6-muted");
  await press("Mute");
  await state("listening");

  // A session on a computer that is stopped, with a spoken message held for it.
  await ev(`(() => { const st = ${STORE}; const s = st.getState();
    st.setState({ hosts: [...s.hosts, { id: "h-studio", kind: "cloud", name: "Studio Mac" }], sessions: { ...s.sessions, ${js(session.id)}: { ...s.sessions[${js(session.id)}], host: "h-studio" } } }); return true; })()`);
  await sleep(1500);
  await ev(`(() => { ${STORE}.setState({ sessionHeld: { ${js(session.id)}: { hostId: "h-studio", stopped: true, sends: [{ id: "m1", text: "Is the build green?", createdAt: Date.now(), spoken: true }] } } }); return true; })()`);
  await state("waiting");
  check("talk: a spoken message held for a stopped computer reads Waiting, with Start", (await card()).line === "Waiting for Studio Mac" && await ev(`[...document.querySelectorAll(".voice-card button")].some((b) => b.textContent === "Start")`), await card());
  await pictures("7-waiting");

  // An error: the helper cannot start.
  await press("Hang up");
  await until(async () => !(await card()), 5_000, "the card to close");
  await ev(`(() => { const st = ${STORE}; const s = st.getState(); st.setState({ sessionHeld: {}, sessions: { ...s.sessions, ${js(session.id)}: { ...s.sessions[${js(session.id)}], host: "local" } } }); return true; })()`);
  await app.main.eval(`(globalThis.__voice.fail = "Speech recognition did not start on this Mac.", true)`);
  await ev(`(() => { ${STORE}.getState().openVoice(${js(session.id)}); return true; })()`);
  await state("error");
  await pictures("8-error");
  await app.main.eval(`(globalThis.__voice.fail = null, true)`);
  await press("Try again");
  await state("listening");
  check("talk: Try again starts a fresh call", true);
  const stopsBefore = await app.main.eval(`globalThis.__voice.stops`);
  await press("Hang up");
  await until(async () => !(await card()), 5_000, "the card to close");
  check("talk: Hang up lets go of the helper", await app.main.eval(`globalThis.__voice.stops`) === stopsBefore + 1);

  // offer
  if (await ev(`window.realm.capabilities.dictation`)) {
    const button = `document.querySelector('.composer-voice')`;
    check("offer: no button until voice mode is turned on", !(await ev(`!!${button}`)));
    await ev(`(() => { ${STORE}.getState().openSettingsPage("dictation"); return true; })()`);
    await until(() => ev(`!!document.querySelector('[data-setting="voice-mode"] input')`), 10_000, "the Dictation page");
    const installed = JSON.parse(execFileSync(HELPER, ["voices"], { encoding: "utf8", timeout: 60_000 }));
    if (installed.length) {
      const wanted = [`Best installed (${installed[0].name})`, ...installed.map((v) => `${v.name} (${v.language})`)];
      const listed = () => ev(`[...document.querySelectorAll('[data-setting="voice-voice"] option')].map((o) => o.textContent)`);
      await until(async () => (await listed()).length > 1, 15_000, "this Mac's voices").catch(() => {});
      const names = await listed();
      check("offer: Settings lists this Mac's voices, best first", js(names) === js(wanted), names.slice(0, 4));
    } else console.log("SKIP offer: this Mac has no voice for its language, so the list was not checked");
    await shots("7-settings-off");
    await shots("7-settings-off-default", null, DEFAULTS);
    await ev(`(() => { document.querySelector('[data-setting="voice-mode"] input').click(); return true; })()`);
    await sleep(500);
    await shots("7-settings");
    await shots("7-settings-default", null, DEFAULTS);
    await ev(`(() => { ${STORE}.getState().closePageOverlay(); return true; })()`);
    await until(() => ev(`!!${button}`), 10_000, "the prompter's button");
    check("offer: the prompter has it once it is on", true);
    await shots("8-prompter", ".composer");
    await shots("8-prompter-default", ".composer", DEFAULTS);
    await ev(`(() => { ${button}.click(); return true; })()`);
    await state("listening");
    check("offer: the button opens voice mode on this session", true);
  } else console.log("SKIP offer: this OS has no dictation, so no button and no settings page");
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
  await app.screenshot(path.join(OUT, "failed.png")).catch(() => {});
} finally {
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
