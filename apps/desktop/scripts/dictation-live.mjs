#!/usr/bin/env node
/**
 * Live check for dictation in the prompter (run with: pnpm build && node apps/desktop/scripts/dictation-live.mjs)
 *
 * Boots the BUILT app on a scratch home with the scripted agent. The speech helper is replaced in
 * main, over the inspector, by one that says what the script tells it to, and the page's microphone
 * by a tone whose loudness swells, so no microphone is opened and no audio leaves the run. Everything
 * between, the IPC, the real `Dictation`, the prompter and its clean-up, is the app's own.
 *
 * What only a live run can show:
 *   1. The listening card: its red edge and the glow inside it, as the layouts and tokens draw
 *      them, with the mic pill lit and its bars following the level, while the words stream in.
 *   2. The clean-up: a messy transcript lands tidied at once, with the note that can undo it.
 *   3. Settings ▸ Dictation without the old Clean up dictation switch.
 * Each is captured in light and dark to LIVE_OUT as `<face>-<surface>.png`.
 *
 * Ports: REALM_PORT / REALM_DEVTOOLS_PORT (8851 / 9261 by default). It touches only its own scratch
 * home, deletes it at the end, and reaps only what holds its own ports.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";

const OUT = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-dictation-live");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
fs.mkdirSync(OUT, { recursive: true });

/** What the helper "hears", a word at a time, as the Mac's recogniser punctuates it. */
const SAID = "Um, so I I think we should, uh, fix the login test first. You know, it only fails under load, uh, on CI.";
const CLEANED = "So I think we should fix the login test first. It only fails under load on CI.";

const results = {};
const check = (name, cond, detail) => {
  results[name] = !!cond;
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

const HELPERS = `globalThis.__live = {
  store() {
    if (globalThis.__liveStore) return globalThis.__liveStore;
    const el = document.querySelector('.panehost') ?? document.querySelector('#root > *'); if (!el) return null;
    const key = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
    for (let f = key ? el[key] : null; f; f = f.return) { const v = f.memoizedProps?.value;
      if (v && typeof v.getState === 'function' && typeof v.subscribe === 'function') { const st = v.getState(); if (st && 'activeProfileId' in st && 'view' in st) { globalThis.__liveStore = v; return v; } } }
    return null;
  },
  st() { return __live.store().getState(); },
  /** The open session's prompter: hidden panes keep theirs mounted. */
  dock() { return [...document.querySelectorAll('.composer-dock')].find((d) => d.checkVisibility() && d.getBoundingClientRect().width > 0) ?? null; },
  q(sel) { return __live.dock()?.querySelector(sel) ?? null; },
};
true`;

/** The page's microphone: a 220 Hz tone whose loudness swells twice a second. */
const FAKE_MIC = `(() => {
  navigator.mediaDevices.getUserMedia = async () => {
    const ctx = new AudioContext();
    const tone = ctx.createOscillator(); tone.frequency.value = 220;
    const swell = ctx.createOscillator(); swell.frequency.value = 2;
    const depth = ctx.createGain(); depth.gain.value = 0.3;
    const level = ctx.createGain(); level.gain.value = 0.32;
    swell.connect(depth).connect(level.gain);
    const out = ctx.createMediaStreamDestination();
    tone.connect(level).connect(out);
    tone.start(); swell.start();
    return out.stream;
  };
  return true;
})()`;

/** The speech helper, in main: ready at once, and it says whatever `__voiceSay` hands it. */
const FAKE_HELPER = `(() => {
  const { ipcMain } = require("electron");
  for (const c of ["voice:microphone", "voice:start"]) ipcMain.removeHandler(c);
  for (const c of ["voice:command", "voice:audio", "voice:stop"]) ipcMain.removeAllListeners(c);
  globalThis.__voice = { sender: null, turn: 1, said: "", commands: [] };
  ipcMain.handle("voice:microphone", () => "granted");
  ipcMain.handle("voice:start", (e) => { globalThis.__voice.sender = e.sender; return { t: "ready", stt: "analyzer" }; });
  ipcMain.on("voice:command", (e, command) => {
    const v = globalThis.__voice;
    v.commands.push(command.t);
    if (command.t === "listen") v.turn = command.turn;
    if (command.t === "end") e.sender.send("realm:voice", { t: "final", turn: v.turn, text: v.said });
  });
  ipcMain.on("voice:audio", () => {});
  ipcMain.on("voice:stop", () => {});
  globalThis.__voiceSay = (text, settled) => {
    const v = globalThis.__voice;
    v.said = text;
    v.sender.send("realm:voice", { t: "partial", turn: v.turn, text, settled });
    return true;
  };
  return true;
})()`;

function serveRenderer() {
  const root = path.join(desktopRoot, "out/renderer");
  const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".wasm": "application/wasm", ".json": "application/json", ".mp4": "video/mp4" };
  const server = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url ?? "/").split("?")[0]);
    const file = path.join(root, rel === "/" ? "index.html" : rel);
    if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; res.end(); return; }
    res.setHeader("content-type", types[path.extname(file)] ?? "application/octet-stream");
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

async function setTheme(page, mode) {
  await page.eval(`(() => { if (!document.querySelector(".palette input")) window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true })); return true; })()`);
  await until(() => page.eval(`!!document.querySelector(".palette input")`), 5000, "the palette");
  const label = `Theme: ${mode[0].toUpperCase()}${mode.slice(1)}`;
  await page.eval(`(() => { const input = document.querySelector(".palette input");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${JSON.stringify(label)});
    input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  await until(() => page.eval(`(() => { const hit = [...document.querySelectorAll(".palette-list [role=option]")].find((o) => o.querySelector(".palette-label")?.textContent.trim() === ${JSON.stringify(label)});
    if (!hit) return null; hit.click(); return true; })()`), 4000, label);
  await until(() => page.eval(`document.documentElement.getAttribute("data-mode") === ${JSON.stringify(mode)}`), 4000, `mode ${mode}`);
  await sleep(800);
}

const user = fs.mkdtempSync(path.join(os.tmpdir(), "realm-dictation-user-"));
const renderer = await serveRenderer();
const app = await launchLiveApp({
  name: "dictation", inspect: true, rendererUrl: `http://127.0.0.1:${renderer.address().port}/`, args: UNTHROTTLED, timeoutMs: 120_000,
  env: {
    HOME: user, REALM_LAYA_VENV: path.join(user, "laya-venv"), REALM_LAYA_HF_HOME: path.join(user, "laya-hf"),
    REALM_PORT: process.env.REALM_PORT ?? "8851", REALM_DEVTOOLS_PORT: process.env.REALM_DEVTOOLS_PORT ?? "9261",
    REALM_LIVE_SCRATCH: "1",
  },
});
let api = null;
try {
  const { page } = app;
  await until(() => page.eval(`document.readyState === "complete" && !!document.querySelector("#root > *")`), 60_000, "the first load");
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await app.main.eval(`(() => { const w = require("electron").BrowserWindow.getAllWindows().find((x) => x.isResizable()); w.setContentSize(1280, 820); return true; })()`);
  await until(() => page.eval(`!!document.querySelector('.onboarding') || !!document.querySelector('.composer')`), 60_000, "onboarding or a composer");
  await page.eval(HELPERS);
  if (await page.eval(`!!document.querySelector('.onboarding')`)) {
    await page.eval(`(async () => { await __live.st().completeOnboarding({ name: "Realm", agentKind: "fake", folder: null, icon: "folder", color: "#4f8cf5" }); return true; })()`);
  }
  await until(() => page.eval(`!!document.querySelector('.composer')`), 60_000, "a composer");
  await page.eval(HELPERS);
  await page.eval(`(() => { const r = document.documentElement; const strip = () => { for (const a of ['data-quiet', 'data-window-inactive', 'data-window-covered']) if (r.hasAttribute(a)) r.removeAttribute(a); };
    strip(); new MutationObserver(strip).observe(r, { attributes: true }); return true; })()`);
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  const spaceId = await page.eval(`__live.st().activeSpaceId`);
  const made = await api.call("sessions.create", { spaceId, agentKind: "fake", title: "Login test", permissionMode: "default" });
  await page.eval(`(async () => { const s = __live.st(); await s.refreshItems(${JSON.stringify(spaceId)}); await s.refreshSessions(${JSON.stringify(spaceId)}); await s.openItem(${JSON.stringify(made.itemId)}); return true; })()`);
  await api.call("sessions.send", { id: made.session.id, text: "Look at the login test.", attachments: [], mentions: [] });
  await sleep(2500);
  await until(() => page.eval(`!!__live.q('button[aria-label="Dictate"]')`), 15_000, "the mic in the prompter");
  await app.main.eval(FAKE_HELPER);
  await page.eval(FAKE_MIC);

  const composerClip = () => page.eval(`(() => { const r = __live.q(".composer").getBoundingClientRect();
    return { x: Math.max(0, r.x - 24), y: Math.max(0, r.y - 24), width: r.width + 48, height: r.height + 36, scale: 2 }; })()`);
  const draft = () => page.eval(`__live.st().drafts[${JSON.stringify(made.session.id)}] ?? ""`);

  for (const mode of ["light", "dark"]) {
    await setTheme(page, mode);
    await page.eval(`(async () => { const s = __live.st(); s.setDraft(${JSON.stringify(made.session.id)}, ""); await s.openItem(${JSON.stringify(made.itemId)}); return true; })()`);
    await sleep(600);
    await page.eval(`(() => { __live.q(".composer-input").focus(); return true; })()`);
    await page.eval(`(() => { __live.q('button[aria-label="Dictate"]').click(); return true; })()`);
    await until(() => app.main.eval(`!!globalThis.__voice.sender`), 10_000, "the helper started");
    // Stream the words in, the settled part trailing the newest few, as the recogniser does.
    const words = SAID.split(" ");
    for (let n = 1; n <= words.length - 4; n++) {
      const text = words.slice(0, n).join(" ");
      const settled = words.slice(0, Math.max(0, n - 3)).join(" ").length;
      await app.main.eval(`globalThis.__voiceSay(${JSON.stringify(text)}, ${settled})`);
      await sleep(70);
    }
    await sleep(500);
    const live = await page.eval(`(() => {
      const c = __live.q(".composer"); const cs = getComputedStyle(c);
      const pill = __live.q(".composer-dictate");
      return { listening: c.hasAttribute("data-listening"), outline: cs.outlineColor + " " + cs.outlineStyle + " " + cs.outlineWidth, shadow: cs.boxShadow,
        pressed: pill.getAttribute("aria-pressed"), pillBg: getComputedStyle(pill).backgroundColor,
        levels: [...pill.querySelectorAll(".dictate-bar")].map((b) => b.style.getPropertyValue("--mic-level")),
        heard: __live.q(".composer-highlight .ch-dictating")?.textContent ?? null };
    })()`);
    check(`${mode}: the card is marked listening`, live.listening, live);
    check(`${mode}: the mic is the pressed red pill`, live.pressed === "true");
    check(`${mode}: the words stream in at the caret`, live.heard?.startsWith("Um, so I I think"), live.heard);
    check(`${mode}: the bars follow the tone`, live.levels.some((l) => Number(l) > 0.05), live.levels);
    await app.screenshot(path.join(OUT, `${mode}-listening.png`), await composerClip());
    await app.screenshot(path.join(OUT, `${mode}-listening-window.png`));

    await app.main.eval(`globalThis.__voiceSay(${JSON.stringify(SAID)}, ${SAID.length})`);
    await sleep(300);
    await app.screenshot(path.join(OUT, `${mode}-before-clean.png`), await composerClip());
    const started = Date.now();
    await page.eval(`(() => { __live.q('button[aria-label="Stop dictation"]').click(); return true; })()`);
    await until(async () => (await draft()) !== "", 5000, "the words landed");
    const landedMs = Date.now() - started;
    await sleep(400);
    const after = await draft();
    check(`${mode}: the transcript lands cleaned`, after === CLEANED, after);
    check(`${mode}: and lands at once`, landedMs < 1000, landedMs);
    check(`${mode}: the card is no longer listening`, !(await page.eval(`__live.q(".composer").hasAttribute("data-listening")`)));
    check(`${mode}: the note offers Undo`, await page.eval(`!!__live.q(".composer-dictation-undo")`));
    await app.screenshot(path.join(OUT, `${mode}-after-clean.png`), await composerClip());

    await page.eval(`(() => { __live.st().openSettingsPage("dictation"); return true; })()`);
    await sleep(1500);
    const settings = await page.eval(`[...document.querySelectorAll(".settings-row-name")].map((n) => n.textContent)`);
    check(`${mode}: Settings ▸ Dictation has no Clean up switch`, settings.includes("Microphone") && !settings.some((s) => /clean up/i.test(s)), settings);
    await app.screenshot(path.join(OUT, `${mode}-settings-dictation.png`));
  }
  const commands = await app.main.eval(`globalThis.__voice.commands`);
  check("the helper was only ever ended by the stop", commands.filter((c) => c === "end").length === 2, commands);
} catch (err) {
  await app.screenshot(path.join(OUT, `error.png`)).catch(() => {});
  console.log("DOM:", await app.page.eval(`document.body.innerText.slice(0, 600)`).catch(() => ""));
  process.exitCode = 1;
  console.error(err);
} finally {
  api?.close();
  await app.stop();
  renderer.close();
  fs.rmSync(user, { recursive: true, force: true });
}
console.log(JSON.stringify(results));
