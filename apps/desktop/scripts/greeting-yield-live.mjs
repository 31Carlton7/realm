/**
 * Live check: a list the prompter opens over the hero greeting never shares a frame with part of the
 * greeting (3.0.9, found while capturing the 3.0.7 clip of #1153).
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/greeting-yield-live.mjs
 *
 * Boots the built app quietly on a scratch home and a scratch HOME (eight made-up skills, Realm's
 * bundled ones off, the scripted agent standing in for Claude), opens an empty session so the hero
 * greeting and the lifted prompter are up, and for each window height, theme and opener (`/`, `@`,
 * the + menu's Skills and Add sub-agent, the model chip) logs every animation frame from the opening
 * input until 300 ms after: the greeting's computed opacity and visibility, the list's box, and
 * whether the two boxes meet. Then Escape, and every frame until the greeting is back.
 *
 * Writes <tag>-frames.json, a still per opener frozen 40 ms into the opening, and a screencast of
 * `/` opening and closing, to LIVE_OUT_DIR. The before run (LIVE_TAG=before) never sets the exit code.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const TAG = process.env.LIVE_TAG ?? "after";
const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-greeting-yield-live");
const ONLY = process.env.LIVE_ONLY ?? "";   // "film" or "short": that part alone
const FILM = process.env.LIVE_FILM !== "0";
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && TAG !== "before") process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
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
const writeSkill = (dir, id, description) => {
  fs.mkdirSync(path.join(dir, id), { recursive: true });
  fs.writeFileSync(path.join(dir, id, "SKILL.md"), `---\nname: ${id}\ndescription: ${description}\n---\n\n# ${id}\n\n${description}.\n`);
};

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-greeting-yield-home-"));
for (const d of [".claude", ".codex"]) fs.mkdirSync(path.join(fakeHome, d), { recursive: true });
const app = await launchLiveApp({
  name: "greeting-yield", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: {
    HOME: fakeHome, CLAUDE_CONFIG_DIR: path.join(fakeHome, ".claude"), CODEX_HOME: path.join(fakeHome, ".codex"),
    REALM_BUNDLED_SKILLS: path.join(fakeHome, "no-bundled-skills"),
    REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1",
  },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };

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
  input() { return [...document.querySelectorAll('.composer-input')].find((e) => e.getClientRects().length > 0) ?? null; },
  greeting() { return [...document.querySelectorAll('.hero-greeting:not(.onboarding-ready)')].find((e) => e.getClientRects().length > 0) ?? null; },
}; true`;

/* Every animation frame from the opening input (the first keydown or pointerdown after arming) until
   ms after it: the greeting's computed opacity and visibility, the list's box, whether they meet. */
const LOGGER = `(() => {
  const L = window.__yl = { frames: [], on: false, t0: null };
  const stamp = () => { if (L.on && L.t0 === null) L.t0 = performance.now(); };
  addEventListener('keydown', stamp, true);
  addEventListener('pointerdown', stamp, true);
  /* Read twice a frame: in the frame's rAF (before its style, layout and ResizeObserver pass), and in a
     task posted from it, which runs after that frame is painted. The second is what was on screen:
     a popover re-placed from its ResizeObserver (flushSync, #1189) moves between the two. */
  const read = (listSel) => {
    const g = __live.greeting(), cs = g && getComputedStyle(g), gr = g?.querySelector(':scope > span')?.getBoundingClientRect();
    const l = document.querySelector(listSel), lr = l?.getBoundingClientRect();
    const listUp = !!(lr && lr.width > 0 && lr.height > 0);
    const meets = !!(gr && listUp && lr.left < gr.right && lr.right > gr.left && lr.top < gr.bottom && lr.bottom > gr.top);
    const card = __live.input()?.closest('.composer')?.getBoundingClientRect();
    return { op: cs ? +(+cs.opacity).toFixed(3) : null, vis: cs?.visibility ?? null,
      yield: !!g?.hasAttribute('data-yield'), list: listUp ? [lr.left, lr.top, lr.width, lr.height].map(Math.round) : null,
      side: listUp && card ? (lr.bottom <= card.top + 1 ? 'above' : lr.top >= card.top ? 'below' : 'over') : null,
      listOp: l ? +(+getComputedStyle(l).opacity).toFixed(3) : null, meets,
      halfGreeting: meets && !!cs && +cs.opacity > 0 && cs.visibility === 'visible' };
  };
  L.arm = (listSel, ms) => {
    L.frames = []; L.t0 = null; L.on = true;
    const tick = () => {
      if (!L.on) return;
      const now = performance.now();
      const pre = read(listSel);
      const ch = new MessageChannel();
      ch.port1.onmessage = () => {
        L.frames.push({ t: L.t0 === null ? null : +(now - L.t0).toFixed(1), ...read(listSel), pre });
        if (L.t0 !== null && now - L.t0 > ms) { L.on = false; return; }
        requestAnimationFrame(tick);
      };
      ch.port2.postMessage(0);
    };
    requestAnimationFrame(tick);
    return true;
  };
  return true; })()`;

/* For the stills: the moment the greeting is marked to yield, every animation on the page is held
   40 ms in, so a capture shows what the first frames of an opening show. */
const FREEZE = `(() => { const g = __live.greeting(); window.__frozen = false;
  const hold = () => requestAnimationFrame(() => { for (const a of document.getAnimations()) { a.pause(); a.currentTime = 40; } window.__frozen = true; });
  const mo = new MutationObserver(() => { if (g.hasAttribute('data-yield')) { mo.disconnect(); hold(); } });
  mo.observe(g, { attributes: true, attributeFilter: ['data-yield'] });
  window.__unfreeze = () => { mo.disconnect(); for (const a of document.getAnimations()) a.play(); window.__frozen = false; return true; };
  return true; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  for (const em of document.querySelectorAll('.hero-greeting em')) em.textContent = "Ada";
  return true; })()`);
const ground = (on) => ev(`(() => { const r = document.documentElement; r.style.background = ${on} ? (r.dataset.mode === "light" ? "#e9e9ec" : "#17181b") : ""; return true; })()`);

let H = 1080;
async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive'); hold();
    new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);
}

const VK = { "/": [191, "Slash", "/"], "@": [50, "Digit2", "@"], Escape: [27, "Escape"], Enter: [13, "Enter"] };
async function press(k) {
  const [vk, code, text] = VK[k];
  await page.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, ...(text ? { text, unmodifiedText: text } : {}) });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
}
async function click(find) {
  const box = await until(() => ev(`(() => { const n = ${find}; if (!n) return null; const r = n.getBoundingClientRect(); return r.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null; })()`), 5_000, find);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });
}
const clearDraft = () => ev(`(() => { const el = __live.input(); el.focus(); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(el, "");
  el.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
const menuItem = (label) => `[...document.querySelectorAll('.menu-label')].find((n) => n.textContent.trim() === ${JSON.stringify(label)})?.closest('[role^="menuitem"], button, li') ?? null`;

const OPENERS = {
  slash: { list: "#slash-list", open: () => press("/") },
  mention: { list: "#mention-list", open: () => press("@") },
  skills: { list: ".skill-picker", pre: async () => { await click(`[...document.querySelectorAll('.composer-attach[aria-label="Add"]')].find((e) => e.getClientRects().length > 0)`); await until(() => ev(`!!(${menuItem("Skills")})`), 5_000, "the + menu"); await sleep(250); },
    open: () => click(menuItem("Skills")) },
  agents: { list: ".subagent-pop", pre: async () => { await click(`[...document.querySelectorAll('.composer-attach[aria-label="Add"]')].find((e) => e.getClientRects().length > 0)`); await until(() => ev(`!!(${menuItem("Add sub-agent…")})`), 5_000, "the + menu"); await sleep(250); },
    open: () => click(menuItem("Add sub-agent…")) },
  model: { list: ".model-picker", open: () => click(`[...document.querySelectorAll('.model-chip')].find((e) => e.getClientRects().length > 0)`) },
};

/** Back to rest: nothing open, an empty focused draft, the greeting fully back. */
async function rest() {
  for (let i = 0; i < 3 && await ev(`!!document.querySelector('#slash-list, #mention-list, .skill-picker, .subagent-pop, .model-picker, [role="menu"]')`); i++) { await press("Escape"); await sleep(250); }
  await clearDraft();
  await until(() => ev(`(() => { const g = __live.greeting(); return !!g && getComputedStyle(g).opacity === "1" && !document.querySelector('#slash-list, #mention-list, .skill-picker, .subagent-pop, .model-picker'); })()`), 5_000, "the greeting at rest");
  await sleep(150);
}

const summarise = (frames) => {
  const open = frames.filter((f) => f.list);
  const firstList = frames.findIndex((f) => f.list);
  return {
    frames: frames.length,
    framesWithList: open.length,
    halfGreetingFrames: frames.filter((f) => f.halfGreeting).length,
    // A blink: the greeting hidden on a painted frame and shown again while the list is still open.
    blinks: frames.filter((f, i) => i > 0 && f.list && f.vis === "visible" && frames[i - 1].vis === "hidden").length,
    hiddenFrames: open.filter((f) => f.vis === "hidden").length,
    firstListFrame: firstList < 0 ? null : { i: firstList, ...frames[firstList] },
    sides: [...new Set(open.map((f) => f.side))],
    endOpacity: frames.at(-1)?.op, endVisibility: frames.at(-1)?.vis,
  };
};

const log = {};
const write = () => {
  fs.writeFileSync(path.join(OUT, `${TAG}${ONLY ? "-" + ONLY : ""}-frames.json`), JSON.stringify(log, null, 1));
  fs.writeFileSync(path.join(OUT, `${TAG}${ONLY ? "-" + ONLY : ""}-results.json`), JSON.stringify(rows, null, 2));
};

async function measure(key, name, { shotFile = null } = {}) {
  const o = OPENERS[name];
  await rest();
  if (o.pre) await o.pre();
  await ev(`__yl.arm(${JSON.stringify(o.list)}, 300)`);
  await o.open();
  await until(() => ev(`!__yl.on`), 5_000, `the ${name} log`);
  const opened = await ev(`__yl.frames`);
  await sleep(200);
  await ev(`__yl.arm(${JSON.stringify(o.list)}, 600)`);
  await press("Escape");
  await until(() => ev(`!__yl.on`), 5_000, `the ${name} close log`);
  const closed = await ev(`__yl.frames`);
  const o1 = summarise(opened);
  const c = closed.filter((f) => f.t !== null);
  const ramp = c.filter((f) => f.op > 0.02 && f.op < 0.98).length;
  const back = c.find((f) => f.op === 1);
  const closeSum = { frames: c.length, rampFrames: ramp, backAtMs: back?.t ?? null, visibleWhileListUp: c.filter((f) => f.list && f.halfGreeting).length };
  log[key] = { open: opened, close: closed, openSummary: o1, closeSummary: closeSum };
  if (shotFile) {
    await rest();
    if (o.pre) await o.pre();
    await stub(); await ev(FREEZE);
    await o.open();
    const frozen = await until(() => ev(`window.__frozen`), 2_000, "the freeze").catch(() => false);
    if (!frozen) await sleep(300);
    await stub(); await ground(true);
    await app.screenshot(path.join(OUT, shotFile));
    await ground(false); await ev(`window.__unfreeze()`);
    console.log(`SHOT ${shotFile} frozen=${frozen}`);
  }
  console.log(`MEASURE ${key} open=${JSON.stringify(o1)} close=${JSON.stringify(closeSum)}`);
  return { o1, closeSum };
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(1440, 1080)`);
  await setupLiveSpace(page, "Acme API");
  for (const [id, d] of SKILLS) writeSkill(path.join(app.home, "skills"), id, d);
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await api.call("settings.set", { key: "ui.theme", value: "dark" });
  const space = (await api.call("spaces.list", {}))[0];
  const made = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Empty", permissionMode: "default" });
  await page.send("Page.reload", {});
  await sleep(1500);
  await until(() => ev(`!!document.querySelector('.composer')`), 60_000, "a composer after reload");
  await ev(HELPERS); await ev(LOGGER);
  await emulate();
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "motion on");
  await ev(`(async () => { const s = __live.st(); await s.refreshItems(${JSON.stringify(space.id)}); await s.refreshSessions(${JSON.stringify(space.id)}); await s.openItem(${JSON.stringify(made.itemId)}); return true; })()`);
  await until(() => ev(`!!__live.greeting() && !!__live.input()`), 20_000, "the empty session's greeting");
  for (let i = 0; i < 2 && await ev(`!!document.querySelector('[role="dialog"].sheet, .whats-new')`); i++) { await press("Escape"); await sleep(300); }
  await sleep(1000);
  row("motion is on and the window is not quiet", await ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches && !document.documentElement.hasAttribute("data-quiet")`), null);
  row("the empty session shows the hero greeting", await ev(`!!__live.greeting()`), await ev(`__live.greeting()?.textContent.length`));
  const skillsSeen = (await api.call("skills.list", { spaceId: space.id })).skills.map((s) => s.id);
  row("the scan sees only the eight made-up skills", skillsSeen.length === 8, skillsSeen);

  const THEMES = [["light", "one"], ["dark", "rosepine"], ["dark", "catppuccin"]];
  for (const h of ONLY ? [] : [720, 1080]) {
    H = h; await emulate(); await sleep(400);
    for (const [mode, theme] of THEMES) {
      if (mode === "dark") { await api.call("settings.set", { key: "ui.themeName.dark", value: theme }); await until(() => ev(`document.documentElement.dataset.theme === ${JSON.stringify(theme)}`), 10_000, theme).catch(() => null); }
      await api.call("settings.set", { key: "ui.theme", value: mode });
      await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
      await sleep(1000);
      for (const name of Object.keys(OPENERS)) {
        const key = `${h}-${mode}-${theme}-${name}`;
        const wantShot = name === "slash" || name === "mention" || (h === 1080 && theme !== "catppuccin");
        const { o1, closeSum } = await measure(key, name, { shotFile: wantShot ? `${TAG}-${mode}-${theme}-${h}-${name}-40ms.png` : null });
        row(`${key}: the list opens above the card (or over its own toolbar, for a popover anchored there)`, o1.sides.some((x) => x !== "below"), o1.sides);
        row(`${key}: no frame shows the greeting beside the open list`, o1.halfGreetingFrames === 0, { half: o1.halfGreetingFrames, of: o1.framesWithList });
        row(`${key}: the greeting never blinks back while the list is open`, o1.blinks === 0, o1.blinks);
        row(`${key}: hidden for real once yielded`, o1.sides.at(-1) === "below" ? o1.endVisibility === "visible" : o1.endOpacity === 0 && o1.endVisibility === "hidden", { op: o1.endOpacity, vis: o1.endVisibility, side: o1.sides.at(-1) });
        row(`${key}: comes back on a fade after Escape`, o1.sides.at(-1) === "below" ? closeSum.backAtMs !== null : closeSum.rampFrames >= 2 && closeSum.backAtMs !== null, closeSum);
        write();
      }
    }
  }

  // A short pane: the list opens below the card, and the greeting stays where it is.
  await api.call("settings.set", { key: "ui.theme", value: "dark" });
  await api.call("settings.set", { key: "ui.themeName.dark", value: "rosepine" });
  let below = null;
  for (const h of ONLY === "film" ? [] : [600, 560, 520, 480, 440, 420]) {
    H = h; await emulate(); await sleep(500);
    if (!(await ev(`!!__live.greeting() && getComputedStyle(__live.greeting()).display !== "none"`))) continue;
    const key = `${h}-dark-rosepine-slash-short`;
    const { o1 } = await measure(key, "slash");
    if (o1.sides.includes("below") && !o1.sides.includes("above")) { below = { h, o1 }; break; }
  }
  if (ONLY !== "film") row("a short pane opens the list below the card", below !== null, below && { h: below.h, sides: below.o1.sides });
  if (below) {
    const f = log[`${below.h}-dark-rosepine-slash-short`].open.filter((x) => x.list);
    row("with the list below, the greeting stays (opacity 1, visible, not marked)", f.every((x) => x.op === 1 && x.vis === "visible" && !x.yield), f.slice(0, 3));
    await rest(); await stub(); await press("/"); await sleep(400); await stub(); await ground(true);
    await app.screenshot(path.join(OUT, `${TAG}-dark-rosepine-${below.h}-slash-below.png`)); await ground(false);
    await press("Escape"); await sleep(300);
  }
  write();

  // The film: `/` opening and closing, at 1080, in light and dark.
  if (FILM && ONLY !== "short") {
    H = 1080; await emulate(); await sleep(400);
    for (const [mode, theme] of [["dark", "rosepine"], ["light", "one"]]) {
      await api.call("settings.set", { key: "ui.theme", value: mode });
      await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, mode);
      await sleep(1000);
      await rest(); await stub(); await ground(true);
      const dir = path.join(OUT, "frames", `${TAG}-${mode}-${theme}-jpg`); fs.mkdirSync(dir, { recursive: true });
      const frames = []; let on = true; const ext = "jpg";
      page.on("Page.screencastFrame", (f) => { if (on) frames.push({ data: f.data, t: f.metadata.timestamp }); page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
      await page.send("Page.startScreencast", { format: ext === "jpg" ? "jpeg" : "png", quality: 92, everyNthFrame: 1 });
      await sleep(400);
      const tSlash = Date.now() / 1000; await press("/");
      await sleep(700); await stub();
      const tEsc = Date.now() / 1000; await press("Escape");
      await sleep(800);
      on = false; await page.send("Page.stopScreencast"); await ground(false);
      frames.forEach((f, i) => fs.writeFileSync(path.join(dir, `f${String(i).padStart(3, "0")}.${ext}`), Buffer.from(f.data, "base64")));
      fs.writeFileSync(path.join(dir, "times.json"), JSON.stringify({ tSlash, tEsc, frames: frames.map((f, i) => ({ i, t: f.t, dt: +(f.t - tSlash).toFixed(3) })) }, null, 1));
      console.log(`FILM ${dir} frames=${frames.length}`);
    }
  }
  write();
  api.close();
} catch (err) {
  console.log("ERROR", err?.stack ?? err);
  process.exitCode = 1;
} finally {
  write();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
