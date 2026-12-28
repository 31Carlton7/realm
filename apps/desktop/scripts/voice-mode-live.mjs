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
 *   talk     the view while it listens, hears, works, speaks and is muted: words said hands-free
 *            become a message, its reply is read back, and End gives the window back.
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
  const RATE = 22050, SECONDS = 8;
  const tone = new Int16Array(RATE * SECONDS);
  for (let i = 0; i < tone.length; i++) for (const hz of [140, 300, 650, 1400, 2700]) tone[i] += 2200 * Math.sin((2 * Math.PI * hz * i) / RATE);
  const pcm = Buffer.from(tone.buffer).toString("base64");
  ipcMain.handle("voice:microphone", () => "granted");
  ipcMain.handle("voice:start", (e) => { v.sender = e.sender; return { t: "ready", stt: "analyzer" }; });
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
  // An unfocused window goes quiet, which holds the bars still.
  await ev(`(() => { const r = document.documentElement; const strip = () => { for (const a of ["data-quiet", "data-window-inactive", "data-window-covered"]) if (r.hasAttribute(a)) r.removeAttribute(a); };
    strip(); new MutationObserver(strip).observe(r, { attributes: true }); return true; })()`);
  await app.main.eval(FAKE_HELPER);
  await ev(FAKE_MIC);
  const view = () => ev(`(() => { const v = document.querySelector(".voice-view"); if (!v) return null;
    return { phase: v.dataset.phase, line: v.querySelector(".voice-state").textContent, caption: v.querySelector(".voice-caption").textContent,
      side: v.querySelector(".voice-bars").dataset.side, bars: [...v.querySelectorAll(".voice-bars > span")].map((b) => Math.round(b.getBoundingClientRect().height)) }; })()`);
  const phase = (name) => until(async () => (await view())?.phase === name, 20_000, `voice mode ${name}`);
  const say = async (words) => {
    await ev(`window.__say(true)`);
    await phase("hearing");
    await app.main.eval(`globalThis.__hear(${js(words)})`);
    await sleep(700);
  };
  const press = (label) => ev(`(() => { const b = [...document.querySelectorAll(".voice-key")].find((k) => k.textContent === ${js(label)}); b?.click(); return !!b; })()`);

  await ev(`(() => { ${STORE}.getState().openVoice(${js(session.id)}); return true; })()`);
  await phase("listening");
  await until(() => ev(`"voiceMode" in document.body.dataset`), 5_000, "the view to cover the window");
  check("talk: the window under the view is hidden", await ev(`getComputedStyle(document.querySelector(".app")).visibility`) === "hidden");
  await sleep(600);
  await shots("2-listening");

  await say("What changed today, and is any of it in the build I am running");
  const hearing = await view();
  check("talk: the words show as they are heard, and the bars follow the microphone",
    hearing.caption.startsWith("What changed today") && hearing.side === "mine" && Math.max(...hearing.bars) > 20, hearing);
  await shots("3-hearing");

  await ev(`window.__say(false)`);
  await phase("speaking");
  await until(async () => (await view()).caption.startsWith("Two things changed today."), 10_000, "the first sentence on screen");
  await sleep(500);
  const speaking = await view();
  check("talk: the reply is read back a sentence at a time, on Realm's own bars", speaking.side === "realm" && Math.max(...speaking.bars) > 20, speaking);
  const last = (await events()).filter((e) => e.type === "user_message").at(-1).payload;
  check("talk: what was said is a message marked spoken", last.spoken === true && last.text.startsWith("What changed today, and"), last.text);
  await shots("4-speaking");

  await press("Stop");
  await phase("listening");
  await say("Run the tests");
  await ev(`window.__say(false)`);
  await until(() => app.main.eval(`globalThis.__voice.spoken.includes("Run the tests.")`), 10_000, "the tool said aloud");
  await phase("working");
  await sleep(300);
  await shots("5-working");
  await press("Stop");
  await phase("listening");

  await press("Mute");
  await sleep(300);
  check("talk: muted says how to talk anyway", (await view()).line === "Muted. Hold Space to talk", await view());
  await shots("6-muted");
  await press("End");
  await until(async () => !(await view()), 5_000, "voice mode to close");
  check("talk: End lets go of the helper and gives the window back",
    await app.main.eval(`globalThis.__voice.stops`) === 1 && await ev(`getComputedStyle(document.querySelector(".app")).visibility`) === "visible");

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
    await phase("listening");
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
