/**
 * Live check for the sound indicators (run with: pnpm build && node apps/desktop/scripts/audio-indicators-live.mjs)
 *
 * Boots the BUILT app on a scratch home, opens a fake session's side pane on a local page that plays
 * a tone, and checks in the real window:
 *
 *   1. The playing page's tab wears a speaker left of its close; a quiet page's tab wears none.
 *   2. The session's sidebar row wears a speaker left of its time while the page can be heard.
 *   3. A click on the tab's speaker mutes the page's webContents (read in main), the tab's speaker
 *      turns to its muted face, and the row's speaker goes. A second click unmutes.
 *   4. The strip and the row, captured in light and dark.
 *
 * Quiet mode mutes every webContents as it is made and runs with --mute-audio, so the check starts
 * from a muted tab and nothing reaches the speakers at any point. Nothing is billed: the sessions are
 * on the fake agent and nothing is typed into a composer.
 */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, freePort, mainEntry, reapPort, serverEntry, sleep, spawnLiveElectron, until } from "./lib/live-app.mjs";

const js = (v) => JSON.stringify(v);
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const TITLE = "Sound live check";
const WINDOW = { width: 1400, height: 820 };
const OUT = process.env.LIVE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "realm-audio-indicators-"));

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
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

/** Two pages: one that plays a tone once asked (`play()`, run from main with a gesture), one silent. */
function startSite() {
  const page = (title, body) => `<!doctype html><title>${title}</title><body style="font:16px system-ui;padding:24px">${body}</body>`;
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      res.writeHead(200, { "content-type": "text/html" });
      if (req.url === "/tone") return res.end(page("Radio", `<h1>Radio</h1><script>
        window.play = () => { const c = new AudioContext(); const o = c.createOscillator(); const g = c.createGain();
          o.frequency.value = 21000; g.gain.value = 0.01; o.connect(g).connect(c.destination); o.start(); return c.resume().then(() => c.state); };</script>`));
      res.end(page("Notes", "<h1>Notes</h1>"));
    });
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

const site = await startSite();
const SITE = `http://127.0.0.1:${site.address().port}`;

/**
 * The app in quiet mode, less `--mute-audio`: Chromium hears no page under that switch, so no tab
 * could ever say it plays. Every page still starts muted (quiet mode mutes each webContents as it is
 * made), and the one sound the check makes is a 21 kHz tone at -40 dBFS, past what anyone hears.
 */
async function launch() {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-audio-indicators-live-"));
  const home = path.join(scratch, "home");
  const ports = { server: await freePort(), cdp: await freePort(), inspect: await freePort() };
  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, [
    'import { app } from "electron";',
    'app.setPath("userData", process.env.LIVE_USER_DATA);',
    'const append = app.commandLine.appendSwitch.bind(app.commandLine);',
    'app.commandLine.appendSwitch = (name, value) => { if (name !== "mute-audio") append(name, value); };',
    'app.commandLine.removeSwitch("mute-audio");',
    `await import(${js(pathToFileURL(mainEntry).href)});`,
  ].join("\n"));
  const log = fs.openSync(path.join(scratch, "electron.log"), "a");
  const electron = spawnLiveElectron([`--inspect=${ports.inspect}`, wrapper, ...UNTHROTTLED], {
    env: { ...process.env, REALM_HOME: home, REALM_PORT: String(ports.server), REALM_DEVTOOLS_PORT: String(ports.cdp),
      REALM_SERVER_ENTRY: serverEntry, REALM_ENABLE_FAKE_AGENT: "1", LIVE_USER_DATA: path.join(scratch, "userData") },
    stdio: ["ignore", log, log],
  });
  const targets = () => fetch(`http://127.0.0.1:${ports.cdp}/json/list`).then((r) => r.json());
  const stop = async () => {
    electron.kill("SIGKILL");
    await stopDaemons(home);
    Object.values(ports).forEach(reapPort);
    fs.rmSync(scratch, { recursive: true, force: true });
  };
  try {
    const page = await cdp((await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 60_000, "the renderer")).webSocketDebuggerUrl);
    await page.send("Runtime.enable");
    const m = await cdp((await until(async () => (await fetch(`http://127.0.0.1:${ports.inspect}/json/list`).then((r) => r.json()))[0], 20_000, "main's inspector")).webSocketDebuggerUrl);
    await m.send("Runtime.enable");
    return { scratch, home, ports, page, targets, stop, main: { eval: (e) => m.eval(e, { includeCommandLineAPI: true }) } };
  } catch (err) {
    await stop();
    throw err;
  }
}

const app = await launch();
for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => { app.stop().finally(() => process.exit(1)); });
let api = null;
try {
  let page = app.page;
  const ev = (expr) => page.eval(expr);
  const inMain = (expr) => app.main.eval(expr);

  // A space made over RPC, and a window opened on it: a window that boots with a space to show skips
  // onboarding, so no engine session is ever made.
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [profile] = await until(async () => { const all = await api.call("profiles.list", {}); return all.length ? all : null; }, 15_000, "a profile");
  const space = await api.call("spaces.create", { profileId: profile.id, name: "Live", icon: "folder" });
  const first = (await app.targets()).filter((t) => t.type === "page").map((t) => t.id);
  await ev(`window.realm.windows.openSpace(${js(space.id)}).then(() => true)`);
  page = await until(async () => {
    for (const t of (await app.targets()).filter((x) => x.type === "page" && x.url.startsWith("file://") && !first.includes(x.id))) {
      const c = await cdp(t.webSocketDebuggerUrl);
      if (await Promise.race([c.eval(`!!document.querySelector('.item-list')`), sleep(2000).then(() => false)])) return c;
      c.close();
    }
    return null;
  }, 30_000, "the space's window");
  await page.send("Runtime.enable");
  await page.send("Page.enable");
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await inMain(`(() => { for (const w of require("electron").BrowserWindow.getAllWindows()) w.setContentSize(${WINDOW.width}, ${WINDOW.height}); return true; })()`);
  await until(() => ev(`window.innerWidth === ${WINDOW.width}`), 10_000, "window size");
  await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: TITLE });
  const row = `[...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(TITLE)}))`;
  await until(() => ev(`!!${row}`), 20_000, "session row");
  await ev(`(() => { ${row}.click(); return true; })()`);
  await sleep(800);

  // Two tabs in the session's side pane: the quiet page, then the one that plays.
  for (const url of [`${SITE}/notes`, `${SITE}/tone`]) {
    const before = await ev(`document.querySelectorAll('.pane-tabs [role=tab]').length`);
    await ev(`(() => { const p = [...document.querySelectorAll('.panehost .panel')].find((x) => x.textContent.includes(${js(TITLE)})); p?.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })); document.activeElement?.blur(); return true; })()`);
    await sleep(300);
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", modifiers: 12, key: "B", code: "KeyB", windowsVirtualKeyCode: 66 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 12, key: "B", code: "KeyB", windowsVirtualKeyCode: 66 });
    await until(() => ev(`document.querySelectorAll('.pane-tabs [role=tab]').length === ${before + 1}`), 10_000, "a new tab");
    await until(() => ev(`document.activeElement?.getAttribute('aria-label') === 'Address'`), 5_000, "the address field");
    await ev(`(() => { const input = document.activeElement;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, ${js(url)});
      input.dispatchEvent(new Event("input", { bubbles: true })); input.closest("form").requestSubmit(); return true; })()`);
    await until(() => inMain(`require("electron").webContents.getAllWebContents().some((w) => w.getURL() === ${js(url)} && !w.isLoading())`), 15_000, url);
  }
  const toneWc = `require("electron").webContents.getAllWebContents().find((w) => w.getURL() === ${js(`${SITE}/tone`)})`;
  const tab = (name) => `[...document.querySelectorAll('.pane-tabs .pane-tab')].find((t) => t.querySelector('[role=tab]')?.textContent === ${js(name)})`;
  const tabSound = (name) => ev(`(() => { const t = ${tab(name)}; const b = t?.querySelector('.pane-tab-sound'); const c = t?.querySelector('.pane-tab-close');
    return t ? { speaker: b?.getAttribute('aria-label') ?? null, beforeClose: !!(b && c && (b.compareDocumentPosition(c) & 4)) } : null; })()`);
  const rowSound = () => ev(`(() => { const r = ${row}; const trail = r?.querySelector('.item-trail'); return { speaker: !!trail?.querySelector('.item-sound'), first: trail?.firstElementChild?.className ?? null, name: r?.getAttribute('aria-label') }; })()`);

  await until(async () => (await tabSound("Notes")) && (await tabSound("Radio")), 10_000, "both tabs titled");
  await sleep(500);
  const click = (name) => ev(`(() => { ${tab(name)}.querySelector('.pane-tab-sound').click(); return true; })()`);
  const wcMuted = () => inMain(`${toneWc}.isAudioMuted()`);

  // Quiet mode muted both pages as they were made, so each tab starts on its muted speaker.
  check("a page muted before it plays wears the muted speaker, so the person can see why it is quiet",
    (await tabSound("Notes"))?.speaker === "Unmute Notes" && (await tabSound("Radio"))?.speaker === "Unmute Radio", [await tabSound("Notes"), await tabSound("Radio")]);
  await click("Notes");
  await click("Radio");
  await until(async () => (await tabSound("Notes"))?.speaker === null && (await tabSound("Radio"))?.speaker === null, 5_000, "both unmuted").catch(() => null);
  check("unmuted and silent, a page wears no speaker", (await tabSound("Notes"))?.speaker === null && (await tabSound("Radio"))?.speaker === null && !(await wcMuted()),
    [await tabSound("Notes"), await tabSound("Radio")]);
  check("…and neither does the session's row", !(await rowSound()).speaker, await rowSound());

  const started = await inMain(`${toneWc}.executeJavaScript("play()", true)`);
  await until(async () => (await tabSound("Radio"))?.speaker === "Mute Radio", 10_000, "the playing tab's speaker").catch(() => null);
  const playingTab = await tabSound("Radio");
  check("the page playing wears a speaker left of its close", playingTab?.speaker === "Mute Radio" && playingTab.beforeClose,
    { started, playingTab, audible: await inMain(`${toneWc}.isCurrentlyAudible()`) });
  check("a quiet page beside it wears none", (await tabSound("Notes"))?.speaker === null, await tabSound("Notes"));
  await until(async () => (await rowSound()).speaker, 5_000, "the row's speaker").catch(() => null);
  const playingRow = await rowSound();
  check("the session's row wears a speaker left of its time while the page is heard",
    playingRow.speaker && playingRow.first === "item-sound" && /playing sound$/.test(playingRow.name), playingRow);

  const tabClip = () => ev(`(() => { const r = ${tab("Radio")}.closest('.panel-bar').getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
  const rowClip = () => ev(`(() => { const r = ${row}.getBoundingClientRect(); return { x: r.x - 8, y: r.y - 6, width: r.width + 16, height: r.height + 12 }; })()`);
  const theme = async (mode) => {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 5_000, `${mode} theme`);
    await sleep(900);
  };
  // The ground is clear over the window's material, which a CDP capture does not hold: left clear, a
  // dark frame shows whatever is behind the picture, so each one is laid over an opaque ground.
  const flatten = (png) => ev(`(async () => {
    const frame = await createImageBitmap(new Blob([Uint8Array.from(atob(${js(png)}), (c) => c.charCodeAt(0))], { type: "image/png" }));
    const canvas = Object.assign(document.createElement("canvas"), { width: frame.width, height: frame.height });
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = document.documentElement.dataset.mode === "light" ? "rgb(246 246 246)" : "rgb(30 30 30)";
    ctx.fillRect(0, 0, frame.width, frame.height);
    ctx.drawImage(frame, 0, 0);
    return canvas.toDataURL("image/png").split(",")[1];
  })()`);
  const shoot = async (name, c) => {
    const overlays = await ev(`[...document.querySelectorAll('.palette, [role=dialog], [aria-modal=true]')].map((e) => e.className)`);
    check(`nothing is open over ${name}`, overlays.length === 0, overlays);
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...c, scale: 2 } });
    const file = path.join(OUT, `${name}.png`);
    fs.writeFileSync(file, Buffer.from(await flatten(data), "base64"));
    console.log(`SCREENSHOT ${file}`);
  };
  for (const face of ["light", "dark"]) {
    await theme(face);
    // Cut above the session's greeting, which names whoever the Mac's account belongs to.
    await shoot(`audio-${face}-top`, { x: 0, y: 0, width: WINDOW.width, height: 150 });
    await shoot(`audio-${face}-tabs`, await tabClip());
    await shoot(`audio-${face}-row`, await rowClip());
  }

  await click("Radio");
  await until(async () => (await tabSound("Radio"))?.speaker === "Unmute Radio", 5_000, "muted").catch(() => null);
  check("a click on the speaker mutes the page itself, and the tab keeps its speaker, muted",
    (await tabSound("Radio"))?.speaker === "Unmute Radio" && (await wcMuted()), { tab: await tabSound("Radio"), wcMuted: await wcMuted() });
  await until(async () => !(await rowSound()).speaker, 5_000, "the row's speaker gone").catch(() => null);
  check("…and the row's speaker goes, since nothing can be heard", !(await rowSound()).speaker, await rowSound());
  for (const face of ["light", "dark"]) {
    await theme(face);
    await shoot(`audio-${face}-muted-tabs`, await tabClip());
  }
} finally {
  api?.close();
  await app.stop();
  site.close();
}
