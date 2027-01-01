/**
 * Live check and recording: how the approval cards in the window's corner move.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/approval-motion-live.mjs
 *
 * Boots the BUILT app quietly on a scratch HOME and home with the scripted agent standing in for every
 * engine (nothing is billed), in the owner's look: One light and Rosé Pine dark on rain-boulevard.
 * With Reduce motion off it films the window (CDP screencast, one folder of frames per film) through:
 *
 *   1. one request arriving, its Allow always scope line opening, and the answer;
 *   2. three requests arriving one on another, then answered in turn: ⌥⌘↵ with the pointer away (the
 *      one behind comes forward), then a click on each;
 *   3. the stack fanning out under the pointer and folding back, then a request arriving over them,
 *      pressed the moment the pointer reaches its Allow: the front card holds still as the stack fans;
 *   4. one request over a browser page that fills the window, answered: the page's native view must
 *      stay off the corner until the card has left (its bounds sampled through the exit);
 *   5. Reduce motion on: one request arriving and answered.
 *
 * and checks the DOM along the way: a card leaves with data-leaving and is inert while it does, the
 * stack is gone once it has left. Each film's frames carry their times beside the events that drove
 * them (events.json), so the stills can be pulled at the moments that matter.
 */
import { createServer } from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const js = (v) => JSON.stringify(v);
const TAG = process.env.LIVE_TAG ?? "after";
/** Which of the scenarios below to run, by number: all of them unless LIVE_ONLY names some. */
const ONLY = process.env.LIVE_ONLY ?? "123456";
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-approval-motion-live");
fs.mkdirSync(OUT, { recursive: true });
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  // The before build has no motion to check: it logs its rows and never fails the run.
  if (!pass && TAG !== "before") process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), js(rows));
};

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

const site = createServer((_req, res) => {
  res.setHeader("content-type", "text/html");
  res.end(`<title>Launch page</title><body style="margin:0;height:100vh;background:#3d8bfd;color:#fff;font:600 28px system-ui;display:grid;place-items:center">Launch page</body>`);
});
await new Promise((r) => site.listen(0, "127.0.0.1", r));
const pageUrl = `http://127.0.0.1:${site.address().port}/launch`;

const bash = (command) => ({ kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command }, result: "ok" });
const ASKS = {
  "AP migrate": "pnpm db:migrate --env staging",
  "AP onboarding": "pnpm test --filter onboarding",
  "AP shots": "pnpm shots --page launch",
  "AP lint": "pnpm lint --fix",
  "AP deploy": "vercel deploy --prebuilt",
};
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-approval-motion-script-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, js([
  { on: "Show the pane", emit: [{ kind: "call", tool: "realm-workspace__pane_show", input: {}, argsFromMessage: true }, { kind: "text", text: "Shown." }] },
  { on: "AP notes", emit: [{ kind: "text", text: "Here is a first pass at the 2.4 notes, grouped by what a user will notice first.\n\n**Faster sync.** Large projects now open in under a second.\n\n**Rate limits.** Every API key gets 120 requests a minute." }] },
  ...Object.entries(ASKS).map(([on, command]) => ({ on, emit: [bash(command)] })),
]));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-approval-motion-home-"));

const W = 1440, H = 900;
const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };

const app = await launchLiveApp({
  name: "approval-motion", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile },
});
console.log("PORTS", js(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
let api = null;

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function' && 'toastReserve' in v.getState()) return v; } return null; })()`;

/** Stills are posted: any address reads as the stub's, a Mac's owner comes off its name, and the
 *  greeting's name is the stub's. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  document.querySelectorAll(".hero-greeting em").forEach((e) => { e.textContent = "Ada"; });
  return true; })()`);
const ground = () => ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
    new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
}

const race = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`${what}: no answer in ${ms} ms`); })]);

/** A film: every frame the window paints between start() and stop(), with the events that drove it. */
function film(name) {
  const dir = path.join(OUT, "frames", `${TAG}-${name}`);
  fs.mkdirSync(dir, { recursive: true });
  const frames = [];
  const events = [];
  let on = false;
  page.on("Page.screencastFrame", (f) => {
    if (!on) return;
    const file = path.join(dir, `f${String(frames.length).padStart(4, "0")}.jpg`);
    fs.writeFileSync(file, Buffer.from(f.data, "base64"));
    frames.push({ file: path.basename(file), t: f.metadata.timestamp * 1000 });
    page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  });
  return {
    async start() { await ground(); await stub(); on = true; await page.send("Page.startScreencast", { format: "jpeg", quality: 92, everyNthFrame: 1 }); await sleep(200); },
    mark(what) { events.push({ what, t: Date.now() }); },
    async stop() {
      await sleep(300);
      await page.send("Page.stopScreencast");
      on = false;
      await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
      fs.writeFileSync(path.join(dir, "events.json"), js({ frames, events }, null, 2));
      console.log(`FILM ${name} ${frames.length} frames`);
      return frames.length;
    },
  };
}

const stackState = () => ev(`(() => { const s = document.querySelector('section.ap'); if (!s) return null;
  const cards = [...s.querySelectorAll('.ap-card:not(.behind)')];
  const live = cards.filter((c) => !c.hasAttribute('data-leaving')).length + s.querySelectorAll('.behind').length;
  return { cards: cards.length, live, leaving: s.querySelectorAll('.ap-card[data-leaving]').length,
    inert: [...s.querySelectorAll('.ap-card[data-leaving]')].every((c) => c.inert),
    behind: s.querySelectorAll('.behind').length, minis: s.querySelectorAll('.mini:not([data-leaving])').length,
    front: s.querySelector('.ap-front > .ap-card:not(.behind):not([data-leaving]), .ap-a > .ap-card:not(.behind):not(.mini), .fanned > .ap-card:last-child')?.innerText ?? '' }; })()`);

/** The centre of a live front-card button, or of a section's own rect. */
const buttonAt = (label) => ev(`(() => { const b = [...document.querySelectorAll('section.ap .ap-card:not([data-leaving]):not(.mini) .ap-btns button')].find((b) => b.textContent === ${js(label)});
  if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
async function clickAt({ x, y }) {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await sleep(60);
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
async function press(label) {
  const at = await until(() => buttonAt(label), 5_000, `the ${label} button`);
  await clickAt(at);
}
async function pointerAway() {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 300 });
  await ev(`(() => { document.querySelector('section.ap')?.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, relatedTarget: document.body })); return true; })()`);
}
async function pointerOn() {
  const r = await ev(`(() => { const r = document.querySelector('section.ap').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height - 40 }; })()`);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: r.x, y: r.y });
  await ev(`(() => { document.querySelector('section.ap .ap-card').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: document.body })); return true; })()`);
}
async function allowFrontKey() {
  const k = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 36, modifiers: 1 | 4 };
  await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", ...k });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...k });
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Acme API");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  // The setup session, which shows the browser pane later.
  const [lead] = await until(async () => { const all = await api.call("sessions.listAllFull", {}); return all.length ? all : null; }, 15_000, "onboarding session");
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.composer')`), 30_000, "composer after reload");
  await emulate();
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "motion on");
  await ev(`(() => { document.querySelector('.whats-new, [aria-label="What\\u2019s new"]')?.querySelector('button')?.click(); return true; })()`);

  const acme = (await api.call("spaces.list", {}))[0];
  const mobile = await api.call("spaces.create", { profileId: acme.profileId, name: "Mobile", icon: "cube", color: "#2fae6a" });
  const marketing = await api.call("spaces.create", { profileId: acme.profileId, name: "Marketing", icon: "cube", color: "#e5488f" });
  /** A scripted session asked `text`; resolves once it waits on its request. */
  async function ask(title, spaceId, text) {
    const { session } = await api.call("sessions.create", { spaceId, agentKind: "fake", permissionMode: "default", title });
    await api.call("sessions.send", { id: session.id, text, attachments: [], mentions: [] });
    const request = await until(async () => {
      const events = await api.call("sessions.events", { id: session.id, afterSeq: 0, limit: 2_000 });
      return events.find((e) => e.event.type === "permission_request")?.event.payload;
    }, 30_000, `${title} asks`);
    return { id: session.id, requestId: request.requestId };
  }
  const cardsUp = (n) => until(async () => { const s = await stackState(); return s && s.live === n && s.leaving === 0 ? s : null; }, 15_000, `${n} cards up`);
  const stackGone = () => until(async () => (await stackState()) === null, 10_000, "the stack gone");
  /** Samples the stack every frame for `ms`, so a leaving card is caught however short its exit. */
  const sampleLeaving = (ms) => ev(`(async () => { const seen = []; const t0 = performance.now();
    while (performance.now() - t0 < ${ms}) { const s = document.querySelector('section.ap');
      const l = s ? [...s.querySelectorAll('.ap-card[data-leaving]')] : [];
      seen.push({ t: Math.round(performance.now() - t0), up: !!s, leaving: l.length, inert: l.every((c) => c.inert), opacity: l[0] ? Number(getComputedStyle(l[0]).opacity) : null });
      await new Promise((r) => requestAnimationFrame(r)); }
    return seen; })()`);

  if (ONLY.includes("4")) {
  console.log("STEP 4: the browser page");
  // The native view is laid out in the real window's coordinates: no emulated viewport here.
  await page.send("Emulation.clearDeviceMetricsOverride");
  await main.eval(`(() => { const w = require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()); w.setContentSize(${W}, ${H}); return true; })()`);
  await sleep(500);
  console.log("WINDOW", js(await main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).getContentSize()`)), js(await ev(`[innerWidth, innerHeight]`)));
  // 4. Over a browser page that fills the window: the view stays off the corner through the exit.
  const viewBounds = () => race(main.eval(`(() => { const w = require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable());
    const v = w.contentView.children.find((v) => v.webContents?.getURL() === ${js(pageUrl)});
    return v ? { ...v.getBounds(), visible: v.getVisible() } : null; })()`), 5_000, "the view's bounds");
  /** The page's capture with the browser view drawn over it where main says it is. A page capture
   *  has no native view in it, and the view's own capturePage does not answer in a quiet window; the
   *  test page is one flat colour, so that colour at the view's bounds is the view. */
  async function composite(file) {
    const b = await viewBounds();
    const { data: pagePng } = await page.send("Page.captureScreenshot", { format: "png" });
    const out = await ev(`(async () => {
      const page = await new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = "data:image/png;base64,${pagePng}"; });
      const scale = page.width / window.innerWidth, b = ${js(b)};
      const c = document.createElement("canvas"); c.width = page.width; c.height = page.height;
      const g = c.getContext("2d"); g.drawImage(page, 0, 0);
      if (b?.visible) { g.fillStyle = "#3d8bfd"; g.fillRect(b.x * scale, b.y * scale, b.width * scale, b.height * scale);
        g.fillStyle = "#fff"; g.font = "600 " + 28 * scale + "px system-ui"; g.textAlign = "center"; g.fillText("Launch page", (b.x + b.width / 2) * scale, (b.y + b.height / 2) * scale); }
      return c.toDataURL("image/png").slice("data:image/png;base64,".length); })()`);
    fs.writeFileSync(path.join(OUT, file), Buffer.from(out, "base64"));
    console.log(`SHOT ${file}`);
  }
  const { browserId } = await api.call("browsers.create", { spaceId: acme.id, url: pageUrl });
  await api.call("sessions.send", { id: lead.id, text: `Show the pane ${js({ browserId })}`, attachments: [], mentions: [] });
  console.log("STEP 4: pane shown");
  await until(viewBounds, 30_000, "the browser view");
  console.log("STEP 4: view up");
  for (const [mode, theme] of [["light", "one"], ["dark", "rosepine"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(theme)}`), 10_000, `${mode} ${theme}`);
    console.log(`STEP 4 ${mode}: theme`);
    await race(ev(`(async () => { const s = ${STORE}; if (!s.getState().sidebarCollapsed) await s.getState().toggleSidebar();
      if (!s.getState().sessionHidden) await s.getState().toggleSessionPane(); return true; })()`), 10_000, "the page filling the window");
    console.log(`STEP 4 ${mode}: page fills`);
    await sleep(900);
    const tag = `${mode}-${theme}`;
    await ground(); await stub();
    await pointerAway();
    console.log(`STEP 4 ${mode}: asking`);
    await ask("Run the staging migration", mobile.id, "AP migrate");
    const card = await until(async () => { await cardsUp(1); return ev(`(() => { const r = document.querySelector('section.ap').getBoundingClientRect(); return { y: r.y }; })()`); }, 15_000, "the card over the page");
    await sleep(700);
    await stub();
    console.log(`STEP 4 ${mode}: card up`);
    await race(composite(`${TAG}-${tag}-4-browser-waiting.png`), 15_000, "the composite");
    // Answered on the card; then the view's bounds and the card, sampled through the exit, and one
    // picture mid-exit.
    await press("Allow");
    const samples = [];
    const t0 = Date.now();
    let shotMid = false;
    while (Date.now() - t0 < 700) {
      const [b, s] = await Promise.all([viewBounds(), stackState()]);
      samples.push({ t: Date.now() - t0, viewBottom: b ? b.y + b.height : null, leaving: s?.leaving ?? 0, up: !!s });
      if (!shotMid && s?.leaving) { shotMid = true; await composite(`${TAG}-${tag}-4-browser-leaving.png`); }
    }
    row(`${tag}: the page stays above the card while it leaves`, samples.filter((x) => x.leaving).every((x) => x.viewBottom !== null && x.viewBottom <= card.y + 1) && samples.some((x) => x.leaving), samples);
    const back = await until(async () => { const b = await viewBounds(); const h = await ev(`innerHeight`); return b && b.y + b.height >= h - 24 ? b : null; }, 10_000, "the page takes the corner back").catch(() => null);
    row(`${tag}: once it has left, the page takes the corner back`, back !== null, back);
    await composite(`${TAG}-${tag}-4-browser-gone.png`);
  }
  await race(ev(`(async () => { const s = ${STORE}; if (s.getState().sidebarCollapsed) await s.getState().toggleSidebar();
    if (s.getState().sessionHidden) await s.getState().toggleSessionPane(); return true; })()`), 10_000, "the panes back");
  await sleep(600);
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  }


  // The session in front: a begun one, so the wall is drawn and its prompter docks at the foot.
  const { session: notes } = await api.call("sessions.create", { spaceId: acme.id, agentKind: "fake", permissionMode: "default", title: "Draft the release notes for 2.4" });
  await api.call("sessions.send", { id: notes.id, text: "AP notes", attachments: [], mentions: [] });
  await until(async () => (await api.call("sessions.get", { id: notes.id })).status === "idle", 30_000, "notes reply");
  await ev(`(() => { const row = [...document.querySelectorAll('.item-row')].find((b) => b.textContent.includes('Draft the release notes')); row?.click(); return !!row; })()`);
  await until(() => ev(`!!document.querySelector('.composer-dock') && document.body.innerText.includes('Faster sync')`), 15_000, "notes in front");

  for (const [mode, theme] of ONLY.match(/[123]/) ? [["light", "one"], ["dark", "rosepine"]] : []) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(theme)}`), 10_000, `${mode} ${theme}`);
    await sleep(1_000);
    const tag = `${mode}-${theme}`;

    // 1. One request arrives; Allow always opens its scope line; the answer.
    await pointerAway();
    let f = film(`${tag}-1-one`);
    await f.start();
    f.mark("ask");
    await ask("Run the staging migration", acme.id, "AP migrate");
    await cardsUp(1);
    f.mark("arrived");
    await sleep(700);
    f.mark("always");
    await press("Allow always");
    await sleep(700);
    f.mark("answer");
    await press("Allow always");
    const one = await sampleLeaving(500);
    f.mark("answered");
    await stackGone();
    await f.stop();
    row(`${tag}: an answered card leaves (data-leaving, inert) before the stack goes`, one.some((s) => s.leaving === 1 && s.inert) && one.at(-1).up === false, one.filter((_, i) => i % 3 === 0));

    // 2. Three arrive one on another; then ⌥⌘↵ with the pointer away, and a click on each of the rest.
    await pointerAway();
    f = film(`${tag}-2-three`);
    await f.start();
    f.mark("ask1");
    await ask("Screenshot the launch page", marketing.id, "AP shots");
    await cardsUp(1);
    await sleep(500);
    f.mark("ask2");
    await ask("Ship the onboarding fix", mobile.id, "AP onboarding");
    await cardsUp(2);
    await sleep(500);
    f.mark("ask3");
    await ask("Lint the API", acme.id, "AP lint");
    const three = await cardsUp(3);
    await sleep(700);
    row(`${tag}: three stack, the newest in front with the count`, three.behind === 2 && three.front.includes("3 waiting"), three);
    f.mark("key");
    await allowFrontKey();
    const promoted = await until(async () => { const s = await stackState(); return s && s.live === 2 ? s : null; }, 5_000, "⌥⌘↵ answers the front");
    row(`${tag}: ⌥⌘↵ answers the front and the next comes forward`, promoted.front.includes("pnpm test --filter onboarding"), promoted);
    await sleep(800);
    f.mark("click2");
    await press("Allow");
    await sleep(800);
    await pointerAway();
    await sleep(400);
    f.mark("click3");
    await press("Allow");
    await stackGone();
    await f.stop();

    // 3. The fan, out and back.
    await pointerAway();
    await ask("Deploy the preview", acme.id, "AP deploy");
    await ask("Run the staging migration again", mobile.id, "AP migrate");
    await ask("Screenshot the launch page again", marketing.id, "AP shots");
    await cardsUp(3);
    await sleep(500);
    f = film(`${tag}-3-fan`);
    await f.start();
    f.mark("over");
    await pointerOn();
    const fanned = await until(async () => { const s = await stackState(); return s?.minis === 2 ? s : null; }, 5_000, "fanned").catch(() => null);
    await sleep(800);
    f.mark("away");
    await pointerAway();
    await sleep(900);
    await f.stop();
    row(`${tag}: the pointer fans the stack out, the older two on a line each`, fanned !== null, fanned);
    const folded = await stackState();
    row(`${tag}: and it folds back to two peeks`, folded?.minis === 0 && folded?.behind === 2, folded);
    // A request arriving over the others, pressed just after the pointer reaches its Allow, as a quick
    // person does. The pointer fans the stack, and the front card holds still through it: when the fan
    // restarted its arrival, it dropped and faded in again under the pointer, and the press missed.
    await ask("Lint the API", acme.id, "AP lint");
    await until(async () => { const s = await stackState(); return s?.front.includes("pnpm lint --fix") && s.leaving === 0 && s.behind === 2 ? s : null; }, 15_000, "the fourth in front");
    await sleep(700); // past the card's arming window, which holds a click on a card just come forward
    // Near Allow's top edge: a press anywhere on the button must answer it.
    const at = await ev(`(() => { const b = [...document.querySelectorAll('section.ap .ap-front > .ap-card:not(.behind):not([data-leaving]) .ap-btns button')].find((x) => x.textContent === 'Allow');
      const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + 5 }; })()`);
    const still = ev(`(async () => { const seen = []; const t0 = performance.now(); let pressed = false;
      document.addEventListener('pointerdown', () => { pressed = true; }, { capture: true, once: true });
      while (!pressed && performance.now() - t0 < 400) { const b = [...document.querySelectorAll('section.ap .ap-front > .ap-card:not(.behind):not([data-leaving]) .ap-btns button')].find((x) => x.textContent === 'Allow');
        const hit = document.elementFromPoint(${at.x}, ${at.y});
        seen.push({ t: Math.round(performance.now() - t0), y: b ? Math.round(b.getBoundingClientRect().y * 10) / 10 : null, opacity: b ? Number(getComputedStyle(b.closest('.ap-card')).opacity) : null, onAllow: !!b && b.contains(hit) });
        await new Promise((r) => requestAnimationFrame(r)); }
      return seen; })()`);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
    await sleep(40); // a quick press: on the button a few frames before the finger comes down
    await clickAt(at);
    const frames = await still;
    const answered = await until(async () => { const s = await stackState(); return s && !s.front.includes("pnpm lint --fix") ? s : null; }, 3_000, "the press answered").catch(() => null);
    // Sampled up to the press, which lands on the last frame's state.
    const ys = new Set(frames.map((fr) => fr.y));
    row(`${tag}: a press on Allow as the pointer arrives answers the front card, which holds still as the stack fans`,
      answered !== null && frames.length > 0 && ys.size === 1 && frames.every((fr) => fr.onAllow), { answered: answered !== null, ys: [...ys], frames });
    for (let k = 0; k < (answered ? 3 : 4); k++) { await allowFrontKey(); await sleep(400); }
    console.log("STEP 3: answered");
    await stackGone();
  }

  // 5. Reduce motion: fades only.
  if (ONLY.includes("5")) {
  await ev(`window.realm.motion.set("on")`);
  await until(() => ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "reduce motion on");
  for (const [mode, theme] of [["light", "one"], ["dark", "rosepine"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(theme)}`), 10_000, `${mode} ${theme}`);
    await sleep(800);
    const tag = `${mode}-${theme}`;
    await pointerAway();
    const f = film(`${tag}-5-reduce`);
    await f.start();
    f.mark("ask");
    await ask("Run the staging migration", acme.id, "AP migrate");
    await cardsUp(1);
    const entering = await ev(`(() => { const c = document.querySelector('section.ap .ap-card:not(.behind)'); return c ? document.getAnimations().filter((a) => c.contains(a.effect?.target)).map((a) => a.animationName ?? a.transitionProperty ?? '') : []; })()`);
    await sleep(700);
    f.mark("answer");
    await press("Allow");
    const seen = await sampleLeaving(450);
    const moved = await ev(`(() => [...document.querySelectorAll('section.ap .ap-card')].map((c) => getComputedStyle(c).translate))()`);
    await stackGone();
    await f.stop();
    row(`${tag}: Reduce motion: the card fades in (no rise) and leaves on a fade`, (TAG === "before" || entering.every((n) => n === "rl-fade-in")) && seen.some((s) => s.leaving === 1), { entering, moved, seen: seen.filter((_, i) => i % 4 === 0) });
  }
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "motion on");
  }

  // 6. For the record (no change here): the transcript's own card, arriving and answered in its session.
  if (ONLY.includes("6")) {
    await api.call("settings.set", { key: "ui.theme", value: "light" });
    await until(() => ev(`document.documentElement.dataset.mode === "light"`), 10_000, "light");
    const { session } = await api.call("sessions.create", { spaceId: acme.id, agentKind: "fake", permissionMode: "default", title: "Lint in front" });
    await until(() => ev(`(() => { const row = [...document.querySelectorAll('.item-row')].find((b) => b.textContent.includes('Lint in front')); row?.click(); return !!row; })()`), 10_000, "the session's row");
    await until(() => ev(`!!document.querySelector('.composer-dock')`), 10_000, "its prompter");
    await sleep(800);
    const f = film("light-one-6-transcript-card");
    await f.start();
    f.mark("ask");
    await api.call("sessions.send", { id: session.id, text: "AP lint", attachments: [], mentions: [] });
    await until(() => ev(`!!document.querySelector('.transcript-col .permission-card')`), 15_000, "the transcript card");
    f.mark("arrived");
    const entered = await ev(`(() => { const c = document.querySelector('.transcript-col .permission-card'); return { enter: c.hasAttribute('data-enter'), animations: c.getAnimations().map((a) => a.animationName) }; })()`);
    await sleep(800);
    f.mark("answer");
    await ev(`(() => { [...document.querySelectorAll('.transcript-col .permission-card button')].find((b) => b.getAttribute('aria-label') === 'Allow' || b.textContent.trim().startsWith('Allow'))?.click(); return true; })()`);
    await sleep(800);
    await f.stop();
    console.log(`PERMISSIONCARD ${js(entered)}`);
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  api?.close();
  site.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
