/**
 * Live check and captures for design mode's marks (hover outline, selection outline, handles, tag) in
 * the theme's accent rather than a fixed blue.
 *
 *   pnpm build && LIVE_OUT_DIR=<dir> [LIVE_TAG=after] node apps/desktop/scripts/design-accent-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, serves a local page into a
 * browser pane, and in One light, Rosé Pine dark and Catppuccin dark hovers and then selects the page's
 * heading (a neutral element, so a blue button cannot hide the colour). The page's own view is
 * captured, since the marks are drawn on the page: a full shot, and a close crop of the selection.
 * Files are <tag>-<light|dark>-<theme>-<surface>.png beside results.json.
 *
 * Before that, the agent's marks, which main draws in the accent it holds: a scripted agent
 * (REALM_FAKE_SCRIPT) opens the page and scrolls it, and each check reads the cursor, frame and
 * annotated-screenshot colours the page drew against the window's live --accent. At launch, across a
 * light-to-dark switch mid-run (filmed into <tag>-frames/), on Catppuccin, across a reload and while a
 * second window opens. It also logs every accent and appearance push main receives, by window, and
 * nativeTheme.themeSource, into <tag>-accent-checks.json.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { cdp, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { overlayWorld } from "./lib/overlay-world.mjs";

const out = process.env.LIVE_OUT_DIR;
if (!out) throw new Error("Set LIVE_OUT_DIR to a directory for the captures.");
const tag = process.env.LIVE_TAG ?? "after";
mkdirSync(out, { recursive: true });
const home = mkdtempSync(join(tmpdir(), "realm-design-accent-home-"));
const html = `<!doctype html>
<title>Fieldnote</title>
<style>body{margin:0;font:16px/1.5 system-ui;color:#18181b;background:#fbfaf8}nav{display:flex;gap:28px;align-items:center;padding:20px 32px;font-size:14px}nav b{margin-right:auto;font-size:16px}main{padding:40px 32px}h1{font:700 44px/1.08 system-ui;letter-spacing:-.03em;margin:0 0 16px;max-width:560px}p{color:#52525b;max-width:520px;margin:0 0 24px}button{background:#2f6bdf;color:white;border:0;border-radius:6px;padding:12px 20px;font:600 15px/20px system-ui}</style>
<nav><b>Fieldnote</b><span>Product</span><span>Pricing</span><span>Docs</span></nav>
<main><h1 id="head">Notes that keep up with the field.</h1><p>Capture interviews, photos and sketches anywhere. Fieldnote sorts them while you work.</p><button id="trial">Start trial</button><p><input id="note" aria-label="Note" placeholder="Jot something" style="font:16px system-ui;padding:8px 10px;width:260px"></p></main>
`;
const server = createServer((request, response) => {
  if (request.url !== "/") { response.writeHead(404).end(); return; }
  response.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" }).end(html);
});

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (tag === "after" && !pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  writeFileSync(join(out, "results.json"), JSON.stringify(rows, null, 2));
};

/** Carlton's look; the theme names are the ones in play and the rest is what he keeps set. */
const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55,
  "ui.paneAlpha": 0, "ui.backgroundOriginal": false, "ui.lowPower": false,
  "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" },
};

/** The scripted agent's verbs: each message names a Realm tool and ends with its arguments. */
const FAKE_SCRIPT = Object.entries({ Open: "realm-browser__browser_open", Show: "realm-workspace__pane_show", Act: "realm-browser__browser_act", Shot: "realm-browser__browser_screenshot", Snap: "realm-browser__browser_snapshot" })
  .map(([verb, tool]) => ({ on: `${verb} {`, emit: [{ kind: "call", tool, input: {}, argsFromMessage: true }, { kind: "text", text: "Done." }] }));

/** `until` waits on each try, and an eval into a page mid-navigation can stay unanswered; give up on it after 5 s. */
function bounded(connection) {
  const evaluate = connection.eval.bind(connection);
  connection.eval = (expression) => Promise.race([evaluate(expression), sleep(5_000).then(() => { throw new Error("eval unanswered"); })]);
  return connection;
}

let app, browser, ws;
try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const site = `http://127.0.0.1:${server.address().port}/`;
  const fakeScript = join(home, "fake-script.json");
  writeFileSync(fakeScript, JSON.stringify(FAKE_SCRIPT));
  app = await launchLiveApp({
    name: "design-accent", timeoutMs: 60_000, inspect: true,
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
    env: { HOME: home, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1", REALM_FAKE_SCRIPT: fakeScript },
  });
  console.log("PORTS", JSON.stringify(app.ports));
  const { page, ports } = app;
  // Every accent and appearance push main receives from here on, with the sending window, and each
  // change of nativeTheme.themeSource. The panel's push at mount comes before this attaches.
  await app.main.eval(`(() => {
    const { ipcMain, BrowserWindow, nativeTheme } = require("electron");
    const t0 = Date.now(), log = globalThis.__live = { acc: [], app: [], source: [[nativeTheme.themeSource, 0]] };
    const from = (e) => BrowserWindow.fromWebContents(e.sender)?.id ?? null;
    ipcMain.on("browser:set-accent", (e, a) => log.acc.push([from(e), a, Date.now() - t0]));
    ipcMain.on("appearance:set", (e, p) => log.app.push([from(e), p, nativeTheme.themeSource, Date.now() - t0]));
    let last = nativeTheme.themeSource;
    setInterval(() => { if (nativeTheme.themeSource !== last) { last = nativeTheme.themeSource; log.source.push([last, Date.now() - t0]); } }, 20);
    return true;
  })()`);
  const windows = () => app.main.eval(`require("electron").BrowserWindow.getAllWindows().map((w) => ({ id: w.id, page: w.webContents.getURL().split("/").pop().split("?")[0], visible: w.isVisible(), resizable: w.isResizable() }))`);
  const liveLog = () => app.main.eval("globalThis.__live");
  const emulate = async () => {
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
    await page.eval(`(() => { const r = document.documentElement; new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); r.removeAttribute("data-window-inactive"); })()`);
  };
  // The first window can be the hidden quick-chat panel, which is the one window that is not resizable.
  const mainWindow = await app.main.eval(`(() => { const w = require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()); w.setSize(1440, 900); return w.id; })()`);
  await emulate();
  bounded(page);
  await setupLiveSpace(page, "Marketing site");
  await until(() => page.eval("!!document.querySelector('.composer')"), 30_000, "onboarded window");
  const atLaunch = await windows();
  const panel = atLaunch.find((w) => !w.resizable);
  row("windows at launch, and whether the quick-chat panel exists (the window that is not resizable)", true, { windows: atLaunch, panel: panel ? `window ${panel.id}, ${panel.visible ? "shown" : "hidden"}` : "none" });

  ws = new WebSocket(`ws://127.0.0.1:${ports.server}`, tokenProtocols(await daemonToken(app.home)));
  await once(ws, "open");
  let nextId = 0;
  const call = (method, params = {}) => new Promise((res, rej) => {
    const id = String(++nextId);
    const onMessage = (event) => {
      const reply = JSON.parse(event.data);
      if (reply.id !== id) return;
      ws.removeEventListener("message", onMessage);
      if (reply.ok) res(reply.result); else rej(new Error(`${method}: ${reply.error.message}`));
    };
    ws.addEventListener("message", onMessage);
    ws.send(JSON.stringify({ id, method, params }));
  });
  for (const [key, value] of Object.entries({ ...LOOK, "ui.theme": "light" })) await call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await sleep(1500);
  await until(() => page.eval("!!document.querySelector('.composer')"), 30_000, "window after the reload");
  await emulate();
  await call("settings.set", { key: "ui.reduceMotion", value: "off" });

  // The scripted agent: each message names a Realm tool and ends with its arguments.
  const [space] = await call("spaces.list", {});
  const { session } = await call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Accent check", permissionMode: "bypassPermissions" });
  const sessionRow = `[...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes("Accent check"))`;
  await until(() => page.eval(`!!${sessionRow}`), 20_000, "session row");
  await page.eval(`${sessionRow}.click(), true`);
  await sleep(800);
  const events = () => call("sessions.events", { id: session.id, afterSeq: 0, limit: 5000 });
  /** One scripted call, back when its answer is: the act's marks are drawn by then. */
  const agent = async (verb, args) => {
    const seen = (await events()).length;
    await call("sessions.send", { id: session.id, text: `${verb} ${JSON.stringify(args)}`, attachments: [], mentions: [] });
    const result = await until(async () => (await events()).slice(seen).find((e) => e.event.type === "tool_result")?.event.payload, 60_000, `${verb} result`);
    if (result.isError) console.log(`AGENT ${verb} error: ${String(result.content).slice(0, 300)}`);
    return result;
  };
  const opened = await agent("Open", { url: site });
  const browserId = /pane (\S+) at/.exec(opened.content)?.[1];
  if (!browserId) throw new Error(`no pane from browser_open: ${opened.content}`);
  await agent("Show", { browserId });
  await until(() => page.eval("!!document.querySelector('.browser-pane input[aria-label=Address]')"), 20_000, "address field");
  // The mock's layout: no sidebar, a narrow session and a wide browser.
  await page.eval(`document.querySelector('button[aria-label="Hide sidebar (⌘B)"]')?.click()`);
  await sleep(400);
  const gutter = await page.eval(`(() => {
    const left = document.querySelector(".browser-pane").getBoundingClientRect().left;
    const hit = [...document.querySelectorAll("*")].map((n) => [n, n.getBoundingClientRect()])
      .filter(([n, r]) => getComputedStyle(n).cursor === "col-resize" && r.width < 24 && Math.abs(r.left + r.width / 2 - left) < 30)[0];
    return hit ? { x: hit[1].left + hit[1].width / 2, y: hit[1].top + hit[1].height / 2 } : null;
  })()`);
  if (gutter) {
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...gutter, button: "left", clickCount: 1 });
    for (let i = 1; i <= 10; i++) await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: gutter.x - 48 * i, y: gutter.y, button: "left", buttons: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: gutter.x - 480, y: gutter.y, button: "left", clickCount: 1 });
    await sleep(400);
  }
  const target = await until(async () => (await app.targets()).find((candidate) => candidate.url === site && candidate.type === "page"), 20_000, "native browser");
  browser = bounded(await cdp(target.webSocketDebuggerUrl));
  await browser.send("Emulation.setFocusEmulationEnabled", { enabled: true });

  const shoot = async (name, clip) => {
    const { data } = await browser.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 2 } } : {}) });
    writeFileSync(join(out, `${tag}-${name}.png`), Buffer.from(data, "base64"));
    console.log(`SHOT ${tag}-${name}`);
  };
  const centre = (selector) => browser.eval(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2, left: r.x, top: r.y, w: r.width, h: r.height }; })()`);
  // The selection's shadow root is closed and the picker's state is in Realm's world (lib/overlay-world.mjs).
  const overlay = overlayWorld(browser);
  const sel = (expr) => overlay.shadow("realm-design-selection", expr);
  const hosts = () => browser.eval(`(() => { const out = []; for (const h of document.querySelectorAll("*")) if (h.shadowRoot && /^realm-/.test(h.localName)) out.push(h.shadowRoot.innerHTML); return out.join(""); })()`);


  /* ── The agent's marks across theme changes ──────────────────────────────────────────────────
     Main draws them in the accent it holds, so each check acts and reads what the page drew. Colours
     are compared as 8-bit sRGB through a canvas, never by eye: Codex #3a83f7 and One #4078f2 look
     alike. The defaults main would hold from the panel are Realm dark #3d9aff and Codex light #3a83f7. */
  const RGB_JS = `(v) => { if (!v) return null; const c = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    c.fillStyle = "#000"; c.fillStyle = v; c.fillRect(0, 0, 1, 1); return [...c.getImageData(0, 0, 1, 1).data.slice(0, 3)]; }`;
  const hex = (rgb) => rgb ? "#" + rgb.map((n) => n.toString(16).padStart(2, "0")).join("") : null;
  const windowAccent = async () => hex(await page.eval(`(${RGB_JS})(getComputedStyle(document.documentElement).getPropertyValue("--accent").trim())`));
  const COLOUR = /(?:rgba?|oklch|oklab|lab|lch|color)\([^)]*\)|#[0-9a-f]{3,8}\b/i;
  const marks = async () => {
    const m = await browser.eval(`(() => {
      const A = "data-realm-agent-highlight", q = (v) => document.querySelector("[" + A + "=\\"" + v + "\\"]");
      const rgb = ${RGB_JS}, pick = (s) => (s.match(${COLOUR}) || [null])[0];
      const cursor = q("cursor"), frame = q("frame");
      return {
        stroke: cursor ? rgb(cursor.querySelector("svg").getAttribute("stroke")) : null,
        pill: q("cursor-label") ? rgb(q("cursor-label").style.backgroundColor) : null,
        frame: frame ? rgb(pick(frame.style.boxShadow)) : null,
        glow: frame && frame.querySelector("u") ? rgb(pick(frame.querySelector("u").style.boxShadow)) : null,
        label: q("frame-label") ? rgb(q("frame-label").style.backgroundColor) : null,
        cursorProbe: cursor ? cursor.getAttribute("data-live-probe") : null,
      };
    })()`);
    return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, Array.isArray(v) ? hex(v) : v]));
  };
  const allAre = (m, accent) => ["stroke", "frame", "glow", "label"].every((k) => m[k] === accent) && (m.pill === null || m.pill === accent);
  const scroll = { kind: "scroll", deltaY: 120 };
  const idle = () => sleep(2200); // past AGENT_CURSOR.idleMs and the fade, so the next act draws fresh marks
  const checks = {};

  // 1. Launch: the first act after launch and the look's reload, before any theme change.
  await agent("Act", { browserId, action: scroll });
  {
    const accent = await windowAccent(), m = await marks();
    checks.launch = { window: accent, drawn: m.stroke };
    row("launch: the first act draws in the window's accent (One light), not a default blue", allAre(m, accent), { window: accent, marks: m, held: await liveLog() });
    await shoot("light-one-agent-launch");
  }

  // 2. A light-to-dark switch mid-run, with no reload and no space switch between the flip and the act.
  await idle();
  const frames = [];
  const onFrame = (f) => { frames.push(f); browser.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); };
  browser.on("Page.screencastFrame", onFrame);
  await browser.send("Page.startScreencast", { format: "png", everyNthFrame: 1 });
  const t0 = Date.now();
  await agent("Act", { browserId, action: scroll });
  const light = await marks();
  await browser.eval(`document.querySelector("[data-realm-agent-highlight=cursor]")?.setAttribute("data-live-probe", "light"), true`);
  const sendersBefore = (await liveLog()).acc.length;
  await call("settings.set", { key: "ui.theme", value: "dark" });
  await until(() => page.eval(`document.documentElement.dataset.mode === "dark" && document.documentElement.dataset.theme === "rosepine"`), 10_000, "dark rosepine");
  await agent("Act", { browserId, action: scroll });
  const switched = await marks(), sinceFirst = Date.now() - t0;
  await sleep(900);
  await browser.send("Page.stopScreencast");
  {
    const rose = await windowAccent(), log = await liveLog();
    checks.switchLight = light.stroke;
    checks.switchReused = { window: rose, drawn: switched.stroke, frame: switched.frame, reused: switched.cursorProbe === "light", ms: sinceFirst };
    row("mid-run switch: the cursor and frame still up from the light act take Rosé Pine on the next act", allAre(switched, rose) && switched.cursorProbe === "light",
      { light, switched, window: rose, reusedCursor: switched.cursorProbe === "light", msFromFirstAct: sinceFirst, pushesAfterFlip: log.acc.slice(sendersBefore) });
    await shoot("dark-rosepine-agent-switch");
    await idle();
    await agent("Act", { browserId, action: scroll });
    const fresh = await marks();
    checks.switchFresh = { window: rose, drawn: fresh.stroke };
    row("mid-run switch: a fresh act after the marks idle out is in Rosé Pine (the accent main holds)", allAre(fresh, rose), { window: rose, marks: fresh });
    await shoot("dark-rosepine-agent-after-switch");
  }

  // 2b. Typing keeps the cursor alive without a point: click a field in light, flip to dark, then type
  // into it, and read the I-beam. Only the recolour outside the point block gets it to the new accent.
  await idle();
  await call("settings.set", { key: "ui.theme", value: "light" });
  await until(() => page.eval(`document.documentElement.dataset.mode === "light"`), 10_000, "light again");
  await sleep(300);
  {
    const fieldRef = /\[ref=(\d+)\] textbox/.exec((await agent("Snap", { browserId })).content)?.[1];
    await agent("Act", { browserId, action: { kind: "click", ref: Number(fieldRef) } });
    const clicked = await marks(), lightAccent = await windowAccent();
    await browser.eval(`document.querySelector("[data-realm-agent-highlight=cursor]")?.setAttribute("data-live-probe", "light"), true`);
    await call("settings.set", { key: "ui.theme", value: "dark" });
    await until(() => page.eval(`document.documentElement.dataset.mode === "dark" && document.documentElement.dataset.theme === "rosepine"`), 10_000, "dark rosepine again");
    const rose = await windowAccent();
    await agent("Act", { browserId, action: { kind: "type", ref: Number(fieldRef), text: "ok" } });
    const typed = await marks();
    checks.typing = { light: clicked.stroke, window: rose, stroke: typed.stroke, pill: typed.pill };
    row("typing after a switch: the I-beam still up from the click takes Rosé Pine on a type act, which has no point",
      !!fieldRef && clicked.stroke === lightAccent && typed.cursorProbe === "light" && typed.stroke === rose && typed.pill === rose,
      { fieldRef, lightAccent, clicked, typed, window: rose });
  }
  const film = join(out, `${tag}-frames`);
  mkdirSync(film, { recursive: true });
  frames.forEach((f, i) => writeFileSync(join(film, `f${String(i).padStart(3, "0")}.png`), Buffer.from(f.data, "base64")));
  console.log(`FRAMES ${frames.length} in ${film}`);

  // 3. The agent's annotated screenshot. The scripted agent keeps only a tool answer's text, so the
  // image never reaches anything a check can read; the boxes sit in a closed shadow root, so a hook
  // on attachShadow keeps the root and the colours are read from it.
  await browser.eval(`(() => {
    if (window.__liveRefs) return true;
    window.__liveRefs = [];
    const attach = Element.prototype.attachShadow;
    Element.prototype.attachShadow = function (init) {
      const root = attach.call(this, init);
      if (this.getAttribute("data-realm-agent-highlight") === "refs") window.__liveRefs.push(root);
      return root;
    };
    return true;
  })()`);
  await idle();
  await agent("Shot", { browserId, annotate: true });
  {
    const rose = await windowAccent();
    const refs = await browser.eval(`(() => { const rgb = ${RGB_JS}; const root = window.__liveRefs.at(-1); if (!root) return null;
      const box = root.firstElementChild; return { boxes: root.children.length, border: rgb(box.style.borderTopColor), badge: rgb(box.firstElementChild.style.backgroundColor) }; })()`);
    const ref = refs && { boxes: refs.boxes, border: hex(refs.border), badge: hex(refs.badge) };
    checks.refs = { window: rose, drawn: ref?.border };
    row("annotated screenshot: the ref boxes and badges are in Rosé Pine", !!ref && ref.border === rose && ref.badge === rose, { window: rose, refs: ref });
  }

  // 4. A dark-to-dark change: Catppuccin, no mode flip.
  await call("settings.set", { key: "ui.themeName.dark", value: "catppuccin" });
  await until(() => page.eval(`document.documentElement.dataset.theme === "catppuccin"`), 10_000, "catppuccin");
  await sleep(300);
  await idle();
  await agent("Act", { browserId, action: scroll });
  {
    const cat = await windowAccent(), m = await marks();
    checks.catppuccin = { window: cat, drawn: m.stroke };
    row("Catppuccin: the next act is in Catppuccin's accent", allAre(m, cat), { window: cat, marks: m });
    await shoot("dark-catppuccin-agent");
  }

  // 5. Reload: act as soon as the reloaded window has its preload, before it has booted.
  await idle();
  {
    const cat = await windowAccent(), before = (await liveLog()).acc.length;
    await page.send("Page.reload", {});
    await until(() => page.eval("!!window.realm && document.readyState !== 'loading'").catch(() => false), 20_000, "reloading window");
    await agent("Act", { browserId, action: scroll });
    const early = await marks();
    await until(() => page.eval("!!document.querySelector('.composer')"), 30_000, "window after the reload");
    await emulate();
    const pushes = (await liveLog()).acc.slice(before);
    checks.reload = { window: cat, drawn: early.stroke };
    row("reload: an act while the window reloads stays in Catppuccin; the window pushes only once booted", allAre(early, cat), { window: cat, marks: early, pushes });
    await shoot("dark-catppuccin-agent-reload");
  }

  // 6. A second window: a second space first, so one is open in no window.
  await idle();
  {
    const cat = await windowAccent(), before = (await liveLog()).acc.length;
    await call("spaces.create", { profileId: space.profileId, name: "Field notes", icon: "folder" });
    await sleep(500);
    const made = await page.eval("window.realm.windows.newWindow()");
    await agent("Act", { browserId, action: scroll });
    const early = await marks();
    await sleep(4000);
    await idle();
    await agent("Act", { browserId, action: scroll });
    const later = await marks();
    const log = await liveLog();
    checks.newWindow = { window: cat, early: early.stroke, later: later.stroke };
    row("new window: acts in the first window stay in Catppuccin while the second opens and after it boots", made === true && allAre(early, cat) && allAre(later, cat),
      { made, window: cat, early, later, windows: await windows(), pushes: log.acc.slice(before) });
  }

  // 7. Appearance, logged only: with the pref set to light, what reload and a new window send.
  {
    await call("settings.set", { key: "ui.theme", value: "light" });
    await until(() => page.eval(`document.documentElement.dataset.mode === "light"`), 10_000, "light");
    await sleep(800);
    const mark = await liveLog(), a0 = mark.app.length, s0 = mark.source.length;
    await page.send("Page.reload", {});
    await sleep(1500);
    await until(() => page.eval("!!document.querySelector('.composer')"), 30_000, "window after the reload");
    await emulate();
    await sleep(800);
    const afterReload = await liveLog();
    await app.main.eval(`require("electron").BrowserWindow.getAllWindows().filter((w) => w.isResizable() && w.id !== ${mainWindow}).forEach((w) => w.close())`);
    await sleep(1000);
    const again = await page.eval("window.realm.windows.newWindow()");
    await sleep(5000);
    const afterNew = await liveLog();
    row("appearance with the pref on light: the appearance:set senders and values, and nativeTheme.themeSource, across a reload and a new window", true, {
      reload: { pushes: afterReload.app.slice(a0), themeSource: afterReload.source.slice(s0) },
      newWindow: { made: again, pushes: afterNew.app.slice(afterReload.app.length), themeSource: afterNew.source.slice(afterReload.source.length) },
      windows: await windows(),
    });
    await app.main.eval(`require("electron").BrowserWindow.getAllWindows().filter((w) => w.isResizable() && w.id !== ${mainWindow}).forEach((w) => w.close())`);
    await sleep(800);
  }
  writeFileSync(join(out, `${tag}-accent-checks.json`), JSON.stringify({ checks, log: await liveLog() }, null, 2));
  await call("settings.set", { key: "ui.themeName.dark", value: "rosepine" });

  const passes = [["light", "one", "light"], ["dark", "rosepine", "rosepine"], ["dark", "catppuccin", "catppuccin"]];
  for (const [mode, theme] of passes.map(([m, t]) => [m, t])) {
    if (mode === "dark" && theme !== "rosepine") await call("settings.set", { key: "ui.themeName.dark", value: theme });
    await call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)} && document.documentElement.dataset.theme === ${JSON.stringify(theme)}`), 10_000, `${mode} ${theme}`);
    await sleep(500);
    const name = `${mode}-${theme}`;
    const accent = await page.eval(`getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()`);
    // Design mode on; hover the heading.
    await until(() => page.eval(`document.querySelector('button[aria-label="Design mode"]')?.disabled === false`), 20_000, "enabled Design button");
    if (await page.eval(`document.querySelector('button[aria-label="Design mode"]').getAttribute("aria-pressed") !== "true"`)) await page.eval(`document.querySelector('button[aria-label="Design mode"]').click()`);
    await until(() => overlay.eval("!!window.__realmPicker"), 10_000, "armed picker");
    const h = await centre("#head");
    await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: h.x + 3, y: h.y + 3 });
    await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: h.x, y: h.y });
    await sleep(400);
    const hover = await hosts();
    row(`${name}: hover outline is the theme's accent at full strength, no hard-coded blue`, !/3a83f7|58 131 247/i.test(hover) && !/70%/.test(hover), { accent, hoverBox: hover.match(/\.box\{[^}]*border-color:[^;]*;/)?.[0], blue: /3a83f7|58 131 247/i.test(hover) });
    await shoot(`${name}-hover`);
    await shoot(`${name}-hover-crop`, { x: Math.max(0, h.left - 40), y: Math.max(0, h.top - 50), width: 640, height: 150 });
    for (const type of ["mousePressed", "mouseReleased"]) await browser.send("Input.dispatchMouseEvent", { type, x: h.x, y: h.y, button: "left", clickCount: 1 });
    await until(() => sel(`!!root.querySelector(".sel")`), 10_000, "the selection");
    await sleep(500);
    const css = await sel(`root.querySelector("style").textContent`);
    const tagBg = await sel(`getComputedStyle(root.querySelector(".tag")).backgroundColor`);
    row(`${name}: selection has no hard-coded blue`, !/3a83f7/i.test(css), { tagBg, sel: css.match(/\.sel\{[^}]*\}/)?.[0], hostAccent: await sel(`getComputedStyle(root.querySelector(".sel")).borderTopColor`) });
    await shoot(`${name}-selected`);
    await shoot(`${name}-selected-crop`, { x: Math.max(0, h.left - 40), y: Math.max(0, h.top - 50), width: 640, height: 150 });
    // Back to hovering for the next theme: leave design mode, which clears the selection.
    await page.eval(`document.querySelector('button[aria-label="Design mode"]').click()`);
    await until(() => overlay.eval("!window.__realmPicker"), 10_000, "disarmed picker");
  }
  assert.ok(rows.length > 0);
  console.log(`Verified design mode's marks in the accent. Proof: ${out}`);
} finally {
  browser?.close();
  ws?.close();
  await app?.stop();
  server.close();
  rmSync(home, { recursive: true, force: true });
}
