/**
 * Where the transcript starts to dissolve under the docked prompter, and how wide the prompter is
 * against the text column, in every state of what floats over the card.
 *
 *   pnpm build && LIVE_OUT_DIR=<dir> node apps/desktop/scripts/transcript-fade-live.mjs
 *
 * Boots the BUILT app quietly on a scratch HOME with the scripted agent standing in for every engine
 * (nothing is billed), in the owner's look over the rain-boulevard wallpaper, and for Rosé Pine dark
 * and One light shoots the session pane in each state:
 *
 *   nothing     a short reply, nothing above the card
 *   working     a turn running, the Working pill over the card
 *   tray-folded a lead waiting on four sub-agents, its tray folded
 *   tray-open   the same tray open
 *   new         scrolled up while a reply arrives, the New messages pill showing
 *   mid         a long chat scrolled to its middle
 *   bottom      the same chat at its end
 *   ask-short   a permission card waiting above the prompter, under one short reply
 *   ask-long    the same card at the end of a long chat, with text behind it
 *   narrow      the long chat, in a window 860px wide
 *   wide-window the same, in a window 1920px wide (no setting widens the text column)
 *   wide-standin the same at 1440px, with the column widened past the prompter's own width by a
 *               stylesheet stand-in
 *   terminal    the same chat in Terminal view with its Compact prompter
 *   pane-beside a long chat waiting on sub-agents, with Documents open in its side pane
 *   agents-beside the same chat, with its side pane on Sub-agents
 *
 * LIVE_PARTS, comma separated: `classic` or `overlay` boots the app with that kind of scroll bar
 * (`-AppleShowScrollBars Always` or `WhenScrolling`, this process only; a CI Mac with neither draws
 * classic bars), and `edges` shoots only bottom, narrow, pane-beside and agents-beside, each with a
 * crop of the prompter and the lines above it.
 * Every row records whether the root says overlay bars and the scroller's gutter.
 *
 * For each shot it records the text column's left and right edges against the prompter card's, the y
 * where the dissolve and the edge blur start (the scroller's bottom less its `--dissolve-bottom`)
 * against the card's top, the top of what floats over the card, and a waiting permission card's box (<out>/results.json). In the mid
 * chat it also takes the card's two top corners at 4x, with the reply passing under them.
 * Logs rows rather than asserting, so the same script runs on a build from before the change. One row
 * does assert, and fails on such a build: in a long chat, eight lines typed into the prompter (past its
 * resting height, so it grows) are traced, and no style pass in that time may reach as many elements as half the column
 * holds. The prompter's height is read by the scroller's padding and nothing in the rows, so a pass that
 * size means the rows were restyled for it.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const js = (v) => JSON.stringify(v);
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-transcript-fade-live");
fs.mkdirSync(OUT, { recursive: true });
const HEAD = (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim(); } catch { return null; } })();
const PARTS = new Set((process.env.LIVE_PARTS ?? "").split(",").map((p) => p.trim()).filter(Boolean));
const BARS = PARTS.has("classic") ? "Always" : PARTS.has("overlay") ? "WhenScrolling" : null, EDGES = PARTS.has("edges");
const rows = [];
const row = (name, observed) => {
  rows.push({ name, observed });
  console.log(`ROW ${name} ${js(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ head: HEAD, rows }, null, 2));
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

const PARAS = [
  "**Faster sync.** Large projects now open in under a second, and the queue drains in the order the edits were made, so a burst of saves lands as one write per project.",
  "**Quieter retries.** A request that fails on a flaky network waits a little longer each time and stops after five tries, instead of hammering the server every second until it answers.",
  "**Clearer conflicts.** When two people change the same line, the editor shows both versions side by side with who wrote each, and keeps the newer one until someone picks.",
  "**Smaller installs.** The desktop build drops two unused fonts and a copy of the icon set, which takes about forty megabytes off the download on every platform.",
  "**Offline drafts.** A note written without a connection is kept on the device and sent the moment the app is back online, with its original time rather than the time it synced.",
  "**Search that keeps up.** Results now update as you type, and a search across a large workspace returns its first matches before the whole index has been read.",
];
const LONG = PARAS.join("\n\n");
const CHILDREN = ["Check the build", "Read the release notes", "Sort the test fixtures", "Tidy the changelog"];
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-transcript-fade-script-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, js([
  { on: "TF short", emit: [{ kind: "text", text: "Done. The two failing tests were reading the clock directly; they now take it from the fixture, and both pass on a slow runner." }] },
  { on: "TF long", emit: [{ kind: "text", text: LONG }] },
  { on: "TF work", emit: [{ kind: "text", text: "Running the suite now. It takes a few minutes on this checkout." },
    { kind: "tool", name: "Bash", input: { command: "pnpm test --filter sync" }, result: "done", holdMs: 900_000 }] },
  { on: "TF lead", emit: [
    ...CHILDREN.map((title) => ({ kind: "call", tool: "realm-agent__agent_start", input: { title, goal: "TF child hold" } })),
    { kind: "call", tool: "realm-agent__agent_wait", input: { deferred: true } },
    { kind: "text", text: "Four sub-agents are on it. I'll read their reports when they finish." },
  ] },
  { on: "TF ask", emit: [{ kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command: "pnpm db:migrate --env staging" }, result: "Migrated." },
    { kind: "text", text: "Migrated." }] },
  { on: "TF child hold", emit: [{ kind: "tool", name: "Bash", input: { command: "sleep 900" }, result: "done", holdMs: 900_000 }] },
]));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-transcript-fade-home-"));

const W = 1440, H = 900, NARROW = 860, WIDE = 1920;
const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };

const app = await launchLiveApp({
  name: "transcript-fade", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows",
    ...(BARS ? ["-AppleShowScrollBars", BARS] : [])],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile, REALM_HTML_MENUS: "1" },
});
console.log("PORTS", js(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
let api = null;

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function' && 'toastReserve' in v.getState()) return v; } return null; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada").replace(/\\/var\\/folders\\/[^\\s]+/g, "/Users/ada/tmp");
  document.querySelectorAll(".hero-greeting em").forEach((e) => { e.textContent = "Ada"; });
  return true; })()`);
/** The window's material is not in a CDP shot, so the html is painted a stand-in for it. */
const ground = (on) => ev(`(() => { const r = document.documentElement; r.style.background = ${on} ? (r.dataset.mode === "light" ? "#e9e9ec" : "#17181b") : ""; return true; })()`);

async function emulate(width = W) {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
    new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
}

const PANE = `[...document.querySelectorAll('.session-pane')].find((p) => p.checkVisibility())`;
const SCROLLER = `${PANE}?.querySelector('.transcript')`;

/** The numbers for one shot: the column's edges, the card's, where the dissolve starts, and what floats. */
const measure = () => ev(`(() => {
  const r1 = (n) => Math.round(n * 10) / 10;
  const box = (e) => { if (!e || !e.checkVisibility()) return null; const r = e.getBoundingClientRect(); return { left: r1(r.left), right: r1(r.right), top: r1(r.top), bottom: r1(r.bottom), width: r1(r.width) }; };
  const pane = ${PANE};
  if (!pane) return { pane: null };
  const sc = pane.querySelector('.transcript');
  const col = sc?.querySelector('.transcript-col') ?? null;
  const dock = pane.querySelector('.composer-dock');
  const card = dock?.querySelector(':scope > .composer') ?? pane.querySelector('.terminal-prompter .tp-input');
  const prompter = dock ?? pane.querySelector('.terminal-prompter');
  const cs = sc ? getComputedStyle(sc) : null;
  const s = box(sc);
  const dissolve = cs ? parseFloat(cs.getPropertyValue('--dissolve-bottom')) || 0 : 0;
  const c = box(card), k = box(col);
  const prose = box([...(col?.querySelectorAll('.msg-assistant') ?? [])].filter((e) => e.checkVisibility()).at(-1));
  const last = [...(sc?.querySelectorAll('.msg-assistant-row, .t-assistant, .t-text') ?? [])].filter((e) => e.checkVisibility()).at(-1);
  const ask = box(sc?.querySelector('.transcript-col > .pending-request'));
  const floating = ['.composer-status', '.prompter-stack', '.new-msgs-pill'].map((q) => [q, box(pane.querySelector(q))]).filter(([, b]) => b);
  return {
    windowWidth: innerWidth, paneWidth: r1(pane.getBoundingClientRect().width), view: card?.closest('.terminal-prompter') ? 'terminal' : 'chat',
    column: k, card: c, prompterTop: box(prompter)?.top ?? null,
    edges: k && c ? { left: r1(c.left - k.left), right: r1(c.right - k.right) } : null,
    prose, proseEdges: prose && c ? { left: r1(c.left - prose.left), right: r1(c.right - prose.right) } : null,
    overlayBars: document.documentElement.hasAttribute('data-overlay-scrollbars'),
    gutter: sc ? sc.offsetWidth - sc.clientWidth : null, scrollable: sc ? sc.scrollHeight > sc.clientHeight : null,
    scrollerBox: box(sc), agentsBeside: pane.hasAttribute('data-agents-beside'),
    scroller: s && { top: s.top, bottom: s.bottom }, dissolveBottom: dissolve, dissolveStart: s ? r1(s.bottom - dissolve) : null,
    dissolveVsCard: s && c ? r1(s.bottom - dissolve - c.top) : null,
    mask: cs ? cs.maskImage !== 'none' : null, edgeBlur: cs ? cs.filter !== 'none' : null,
    tuck: pane.querySelector('.transcript-wrap') ? getComputedStyle(pane.querySelector('.transcript-wrap')).getPropertyValue('--transcript-tuck').trim() || null : null,
    colVar: pane.querySelector('.composer-dock')?.style.getPropertyValue('--transcript-col-w') || null,
    floating: Object.fromEntries(floating),
    ask, askVsCard: ask && c ? { left: r1(ask.left - c.left), right: r1(ask.right - c.right), gap: r1(c.top - ask.bottom) } : null,
    lastLineBottom: last ? r1(last.getBoundingClientRect().bottom) : null,
    fromBottom: sc ? Math.round(sc.scrollHeight - sc.clientHeight - sc.scrollTop) : null,
    wall: !!document.querySelector('canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])'),
  };
})()`);

async function shot(look, state) {
  await ground(true);
  await stub();
  await sleep(250);
  const file = `${look}-${state}.png`;
  const { data } = await page.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(OUT, file), Buffer.from(data, "base64"));
  const m = await measure();
  if (EDGES && m.card && m.column) {
    const left = Math.max(0, Math.min(m.card.left, m.column.left) - 40), right = Math.min(m.windowWidth, Math.max(m.card.right, m.column.right) + 40);
    const top = Math.max(0, m.card.top - 220);
    const clip = { x: left, y: top, width: right - left, height: Math.min(H, m.card.bottom + 12) - top, scale: 1 };
    const { data: crop } = await page.send("Page.captureScreenshot", { format: "png", clip });
    fs.writeFileSync(path.join(OUT, `${look}-${state}-crop.png`), Buffer.from(crop, "base64"));
  }
  await ground(false);
  row(`${look} ${state}`, { file, ...m });
  return m;
}

/** The card's two top corners at 4x, with whatever passes under them. */
async function corners(look, m) {
  if (!m.card) return;
  await ground(true);
  await stub();
  await sleep(200);
  for (const [side, x] of [["left", m.card.left - 16], ["right", m.card.right - 64]]) {
    const clip = { x: Math.max(0, x), y: Math.max(0, m.card.top - 40), width: 80, height: 72, scale: 4 };
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip });
    fs.writeFileSync(path.join(OUT, `${look}-corner-${side}.png`), Buffer.from(data, "base64"));
    console.log(`SHOT ${look}-corner-${side}.png ${js(clip)}`);
  }
  await ground(false);
}

async function open(title) {
  await until(() => ev(`(() => { const row = [...document.querySelectorAll('.item-row')].find((b) => b.textContent.includes(${js(title)})); row?.click(); return !!row; })()`), 15_000, `${title}'s row`);
  await until(() => ev(`(() => { const p = ${PANE}; return !!p && !!p.querySelector('.composer-dock, .terminal-prompter') && !!p.querySelector('.msg-assistant-row, .t-text, .t-assistant') && p.textContent.includes(${js(title)}); })()`), 15_000, `${title} in front`).catch(() => {});
  await sleep(800);
}
const scrollTo = (where) => ev(`(() => { const sc = ${SCROLLER}; if (!sc) return null;
  sc.scrollTop = ${where === "end" ? "sc.scrollHeight" : `Math.round((sc.scrollHeight - sc.clientHeight) * ${where})`}; sc.dispatchEvent(new Event('scroll')); return sc.scrollTop; })()`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Acme API");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.composer')`), 30_000, "composer after reload");
  await emulate();
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "motion on");
  await ev(`(() => { document.querySelector('.whats-new, [aria-label="What\\u2019s new"]')?.querySelector('button')?.click(); return true; })()`);
  const acme = (await api.call("spaces.list", {}))[0];

  const idle = (id, ms = 30_000) => until(async () => (await api.call("sessions.get", { id })).status === "idle", ms, "the turn ends");
  async function session(title, sends, { mode = "default", wait = true } = {}) {
    const { session: s } = await api.call("sessions.create", { spaceId: acme.id, agentKind: "fake", permissionMode: mode, title });
    for (const [i, text] of sends.entries()) {
      await api.call("sessions.send", { id: s.id, text, attachments: [], mentions: [] });
      if (wait || i < sends.length - 1) await idle(s.id);
    }
    return s.id;
  }
  const S = {
    nothing: await session("Flaky clock tests", ["TF short"]),
    long: await session("Release notes draft", ["TF long", "TF long"]),
    news: await session("Sync changelog", ["TF long", "TF long"]),
    lead: await session("Release prep", ["TF long", "TF lead"], { mode: "bypassPermissions" }),
    work: await session("Suite run", ["TF long", "TF work"], { wait: false }),
    askShort: await session("Staging migration", ["TF short", "TF ask"], { wait: false }),
    askLong: await session("Migration notes", ["TF long", "TF long", "TF ask"], { wait: false }),
    beside: await session("Launch checklist", ["TF long", "TF long", "TF lead"], { mode: "bypassPermissions" }),
  };
  await until(async () => (await api.call("sessions.get", { id: S.work })).status === "running", 30_000, "the suite run working");
  for (const id of [S.askShort, S.askLong]) await until(async () => (await api.call("sessions.get", { id })).status === "waiting_permission", 30_000, "the card asks");
  row("sessions", { head: HEAD, ...S });

  for (const [mode, theme] of [["dark", "rosepine"], ["light", "one"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(theme)}`), 10_000, `${mode} ${theme}`);
    await sleep(1200);
    const look = `${mode}-${theme}`;

    if (!EDGES) {
      await open("Flaky clock tests");
      await until(() => ev(`!!document.querySelector('canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])')`), 15_000, "the wall").catch(() => {});
      await scrollTo("end");
      await sleep(400);
      await shot(look, "nothing");

      await open("Suite run");
      await until(() => ev(`!!${PANE}?.querySelector('.composer-status')`), 10_000, "the Working pill").catch(() => {});
      await scrollTo("end");
      await sleep(400);
      await shot(look, "working");

      await open("Release prep");
      const TRAY = `${PANE}?.querySelector('.prompter-stack')`;
      await until(() => ev(`!!${TRAY}`), 20_000, "the tray").catch(() => {});
      await ev(`(() => { const t = ${TRAY}; if (t?.hasAttribute('data-open')) t.querySelector('.prompter-stack-line')?.click(); return true; })()`);
      await scrollTo("end");
      await sleep(600);
      await shot(look, "tray-folded");
      await ev(`(() => { const t = ${TRAY}; if (t && !t.hasAttribute('data-open')) t.parentElement.querySelector('.prompter-queue-pill')?.click(); return true; })()`);
      await until(() => ev(`!!${TRAY}?.hasAttribute('data-open')`), 5_000, "the tray open").catch(() => {});
      await sleep(700);
      await scrollTo("end");
      await sleep(400);
      await shot(look, "tray-open");
      await ev(`(() => { const t = ${TRAY}; if (t?.hasAttribute('data-open')) t.querySelector('.prompter-stack-line')?.click(); return true; })()`);

      await open("Sync changelog");
      await scrollTo(0.35);
      await sleep(500);
      await api.call("sessions.send", { id: S.news, text: "TF short", attachments: [], mentions: [] });
      await idle(S.news);
      await until(() => ev(`!!${PANE}?.querySelector('.new-msgs-pill')`), 8_000, "the New messages pill").catch(() => {});
      await sleep(500);
      await shot(look, "new");

      for (const [title, state] of [["Staging migration", "ask-short"], ["Migration notes", "ask-long"]]) {
        await open(title);
        await until(() => ev(`!!${PANE}?.querySelector('.transcript-col > .pending-request:not([data-leaving])')`), 10_000, "the permission card").catch(() => {});
        await scrollTo("end");
        await sleep(700);
        await shot(look, state);
      }
    }

    await open("Release notes draft");
    await until(() => ev(`!!document.querySelector('canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])')`), 15_000, "the wall").catch(() => {});
    if (!EDGES) {
      await scrollTo(0.5);
      await sleep(500);
      const mid = await shot(look, "mid");
      await corners(look, mid);
    }
    await scrollTo("end");
    await sleep(500);
    await shot(look, "bottom");

    if (!EDGES) {
      await ev(`(() => { const st = document.createElement('style'); st.id = 'tf-wide';
        st.textContent = '.session-pane .transcript-col { width: 1000px; max-width: calc(100% - 40px); }'; document.head.append(st); return true; })()`);
      await sleep(600);
      await scrollTo("end");
      await sleep(400);
      await shot(look, "wide-standin");
      await ev(`(() => { document.getElementById('tf-wide')?.remove(); return true; })()`);
    }

    await emulate(NARROW);
    await sleep(800);
    await scrollTo("end");
    await sleep(400);
    await shot(look, "narrow");
    await emulate();
    await sleep(800);

    if (!EDGES) {
      await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${WIDE}, ${H})`);
      await emulate(WIDE);
      await sleep(800);
      await scrollTo("end");
      await sleep(400);
      await shot(look, "wide-window");
      await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
      await emulate();
      await sleep(800);

      await ev(`(async () => { const s = ${STORE}.getState(); await s.setTerminalPrompter("compact"); await s.setSessionView(${js(S.long)}, "terminal"); return true; })()`);
      await until(() => ev(`!!${PANE}?.querySelector('.terminal-prompter')`), 10_000, "Terminal view").catch(() => {});
      await sleep(900);
      await scrollTo("end");
      await sleep(400);
      await shot(look, "terminal");
      await ev(`(async () => { await ${STORE}.getState().setSessionView(${js(S.long)}, "chat"); return true; })()`);
      await sleep(600);
    }
  }

  // Last, as the side pane it opens stays with the window for every chat after it.
  for (const [mode, theme] of [["dark", "rosepine"], ["light", "one"]]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(theme)}`), 10_000, `${mode} ${theme}`);
    await sleep(1200);
    const look = `${mode}-${theme}`;
    await open("Launch checklist");
    const sideTitles = () => ev(`[...(document.querySelectorAll('.panehost .panel[data-tabbed] .pane-tab .pane-tab-title'))].map((e) => e.textContent)`);
    if (!(await sideTitles()).some((t) => /agent/i.test(t))) {
      await openSideTool(page, null, "Documents");
      await sleep(800);
      await openSideTool(page, null, "Agents");
      await until(async () => (await sideTitles()).length >= 2, 15_000, "two side tabs");
    }
    const tab = (re) => ev(`(() => { const t = [...(document.querySelectorAll('.panehost .panel[data-tabbed] .pane-tab'))]
      .find((e) => ${re}.test(e.querySelector('.pane-tab-title')?.textContent ?? '')); t?.querySelector('.pane-tab-label')?.click(); return !!t; })()`);
    await tab("/^(?!.*agent)/i");
    await until(() => ev(`!${PANE}?.hasAttribute('data-agents-beside')`), 10_000, "Documents in front").catch(() => {});
    await sleep(800);
    await scrollTo("end");
    await sleep(400);
    await shot(look, "pane-beside");
    await tab("/agent/i");
    await until(() => ev(`!!${PANE}?.hasAttribute('data-agents-beside')`), 10_000, "Sub-agents beside").catch(() => {});
    await sleep(800);
    await scrollTo("end");
    await sleep(400);
    await shot(look, "agents-beside");
  }

  // Made last, so it sits at the top of the list and pushes no earlier chat under Show all.
  await session("Prompter height", Array(12).fill("TF long"));
  await open("Prompter height");
  await scrollTo("end");
  const EDITOR = `${PANE}?.querySelector('.composer-dock .composer [contenteditable="true"]')`;
  await ev(`${EDITOR}?.focus()`);
  await sleep(800);
  const columnElements = await ev(`${PANE}?.querySelector('.transcript-col')?.querySelectorAll('*').length ?? 0`);
  const dockBefore = await ev(`${PANE}?.querySelector('.composer-dock')?.offsetHeight ?? null`);
  const trace = [];
  page.on("Tracing.dataCollected", (p) => trace.push(...p.value));
  const traced = new Promise((res) => page.on("Tracing.tracingComplete", res));
  await page.send("Tracing.start", { traceConfig: { recordMode: "recordAsMuchAsPossible", includedCategories: ["devtools.timeline", "blink.user_timing"], excludedCategories: ["*"] }, transferMode: "ReportEvents" });
  await ev(`performance.mark('tf-grow')`);
  for (let i = 1; i <= 8; i++) {
    await page.send("Input.insertText", { text: `line ${i} of a longer note` });
    for (const type of ["rawKeyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, modifiers: 8 });
    await sleep(200);
  }
  await sleep(500);
  const dockAfter = await ev(`${PANE}?.querySelector('.composer-dock')?.offsetHeight ?? null`);
  await page.send("Tracing.end");
  await traced;
  const mark = trace.find((e) => e.name === "tf-grow" && e.cat?.includes("user_timing"));
  const passes = trace.filter((e) => mark && e.pid === mark.pid && e.tid === mark.tid && e.name === "UpdateLayoutTree" && e.ph === "X" && e.ts >= mark.ts);
  const largest = Math.max(0, ...passes.map((e) => e.args?.elementCount ?? 0));
  const grown = dockBefore !== null && dockAfter > dockBefore;
  row("prompter growth restyles no rows", { pass: !!mark && grown && columnElements > 500 && largest < columnElements / 2,
    columnElements, dockBefore, dockAfter, stylePasses: passes.length, largestPass: largest });
  if (!rows.at(-1).observed.pass) process.exitCode = 1;
  for (const [type, key, code, vk, modifiers] of [["rawKeyDown", "a", "KeyA", 65, 4], ["keyUp", "a", "KeyA", 65, 4], ["rawKeyDown", "Backspace", "Backspace", 8, 0], ["keyUp", "Backspace", "Backspace", 8, 0]])
    await page.send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk, modifiers });
  console.log(`DONE ${rows.length} rows`);
} catch (err) {
  row("the check ran to the end", { error: String(err?.stack ?? err) });
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
  process.exitCode = 2;
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
