/**
 * Live check: a permission card answered while the agent's turn stays OPEN, measured per painted frame.
 *
 *   pnpm build && LIVE_TAG=<build> LIVE_OUT_DIR=<dir> node apps/desktop/scripts/open-turn-live.mjs
 *
 * permission-card-motion-live.mjs answers a card whose turn ends at once (the fake agent has nothing
 * after the Bash call), so the turn's closing line lands while the card is still folding. A real agent
 * runs the command and keeps going. Here the turn stays open about 3 s after the press:
 *
 *   Allow  the Bash call holds Running 3000 ms (`holdMs`), then its result, then a short closing text.
 *   Deny   the fake adapter answers a denial with "Okay, I won't run that." and goes on to the next step,
 *          a Read that does not ask and holds Running 3000 ms, then a short closing text.
 *
 * Scenarios, each in its own session, one app launch, One light unless named: short chat Allow, short
 * chat Deny, long chat Allow, long chat Deny, a long chat whose turn ends while the card folds (the Bash
 * call answers at once and the closing line follows), a long chat Deny under Reduce motion, a long chat
 * scrolled up mid-chat before the press (the card answered off screen), and a long chat Deny filmed in
 * One light and in Rose Pine dark. The short chats run Allow and Deny under Reduce motion too, and
 * Allow and Deny in Rose Pine dark. A long chat Allow is filmed in both too, and a long chat in which a second card
 * asks while the first folds (`OT twice`), in both. The motion-on short chats and the filmed Denies run the screencast, which
 * slows the frames it films. LIVE_PARTS names the scenarios to run; unset runs them all. Boots the BUILT app hidden
 * on a scratch HOME and home, fake engine standing in for every agent (nothing billed), focus
 * emulated, free ports, stub names.
 *
 * Per scenario it writes, under LIVE_OUT_DIR:
 *   <tag>-<scenario>.probe.json   per-frame samples from 300 ms before the press to 1200 ms after the
 *                                 card is gone, the press and gone times, and the session's status polls
 *   frames/<tag>-<scenario>/      the screencast's frames and events.json (frames[].t)
 * LIVE_CONTROL=1 adds a control to every filmed scenario: a small spinner turning steadily in the window's
 * corner, filmed alone for a second before the card asks and on through the fade, so the frame rate the
 * capture reaches on a steady animation can be set beside the fade's. Its intervals are in events.json
 * (`control`, `fade`) and logged (`CONTROL`).
 * Every time is epoch ms (performance.timeOrigin + performance.now() in the page, Date.now() in node),
 * the clock the screencast's frame timestamps are on, so the probe lines up with the clip.
 * <tag>-results.json holds one row per scenario: whether the turn stayed open through the fold (for the
 * turn that ends mid-fold, that it did end then; under Reduce motion, that the card went on the press). A short chat has a second: that no edge blur filter
 * was built, and the blur did not switch on, until the card was gone. A long chat following its end has
 * another: that no row in the column paints more than 1px below the prompter card's top in any frame
 * from the press until the card is gone and the turn has closed. A short chat has the same row, with its
 * scrollTop at 0 in every one of those frames too. A row drawn hidden (opacity 0 or visibility hidden)
 * is not behind the prompter: it is left out of that measure and reported on its own (`hiddenUnder`).
 * The scrolled-up chat's row is that its scrollTop does not move. A long chat Deny has one more: that the
 * prompt bubble and the reply's last line never rise more than 2px from the press until the card is gone.
 * Every chat with motion on, Allow and Deny, short and long (the turn that ends mid-fold, the second
 * card and the scrolled-up chat included, as each answers a card the same way), has one more: that the
 * card's opacity transition runs to its end (transitionend) before the card is gone and is never cut
 * (no transitioncancel). It is read from the browser's own transition events, not the frames, because a
 * filmed or Linux run paints a frame every 100 to 140 ms and the fade lasts 140 ms, so a part-faded frame
 * is chance there. Each logs its part-faded frames, events and cut (`FADE`). Under Reduce motion the card
 * goes on the press, with no fade. The second-card chat's row is that the new card's foot is never more
 * than 1px below the prompter's top while the first folds. A card cut at the prompter's top
 * (clip-path) is measured to its cut.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const js = (v) => JSON.stringify(v);
const TAG = process.env.LIVE_TAG ?? "after";
const CONTROL = process.env.LIVE_CONTROL === "1";
const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-open-turn-live");
fs.mkdirSync(OUT, { recursive: true });
const HEAD = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify({ head: HEAD, rows }, null, 2));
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

const HOLD = 3000;
const LONG = Array.from({ length: 14 }, (_, i) => `**Change ${i + 1}.** Sync now batches writes per project, so a large checkout opens in under a second and the queue drains in the order the edits were made.`).join("\n\n");
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-open-turn-script-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, js([
  { on: "OT notes", emit: [{ kind: "text", text: "Here is a first pass at the 2.4 notes, grouped by what a user will notice first.\n\n**Faster sync.** Large projects now open in under a second." }] },
  { on: "OT long", emit: [{ kind: "text", text: LONG }] },
  // Allowed, the command answers at once and the closing line follows, so the turn ends inside the fold.
  { on: "OT close", emit: [
    { kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command: "pnpm format" }, result: "Formatted 2 files." },
    { kind: "text", text: "Formatted." },
  ] },
  // Allowed: the command runs for HOLD ms, then its result and a closing line.
  { on: "OT allow", emit: [
    { kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command: "pnpm lint --fix" }, holdMs: HOLD, result: "Fixed 3 files." },
    { kind: "text", text: "Lint is clean now; three files had trailing commas." },
  ] },
  // Allowed, the command answers at once and a second asks straight after, while the first card folds.
  { on: "OT twice", emit: [
    { kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command: "pnpm format" }, result: "Formatted 2 files." },
    { kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command: "pnpm test" }, holdMs: HOLD, result: "All tests pass." },
    { kind: "text", text: "Formatted, and the tests pass." },
  ] },
  // Denied: the adapter says "Okay, I won't run that." and moves on to a Read that does not ask and runs
  // for HOLD ms, then a closing line.
  { on: "OT deny", emit: [
    { kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command: "pnpm db:migrate --env staging" }, holdMs: HOLD, result: "Migrated." },
    { kind: "tool", name: "Read", input: { file_path: "package.json" }, holdMs: HOLD, result: "{ \"name\": \"acme-api\" }" },
    { kind: "text", text: "I'll leave the migration for you; the scripts in package.json are unchanged." },
  ] },
]));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-open-turn-home-"));

const W = 1440, H = 900;
const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };

const app = await launchLiveApp({
  name: `open-turn-${TAG}`, inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile },
});
console.log("PORTS", js(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
let api = null;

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

/** A film: every frame the window paints between start() and stop(), with the events that drove it.
 *  A quiet one records no frames: the screencast slows the frames it films. */
function film(name, quiet = false) {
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
    async start() {
      await ground(); await stub(); if (quiet) return;
      if (CONTROL) await ev(SPINNER);
      on = true; await page.send("Page.startScreencast", { format: "jpeg", quality: 92, everyNthFrame: 1 }); await sleep(200);
      if (CONTROL) { events.push({ what: "control from", t: Date.now() }); await sleep(1000); events.push({ what: "control to", t: Date.now() }); }
    },
    mark(what, t = Date.now()) { events.push({ what, t }); },
    async stop(press = null, gone = null) {
      await sleep(300);
      if (!quiet) await page.send("Page.stopScreencast");
      on = false;
      await ev(`(() => { document.documentElement.style.background = ""; document.getElementById("ot-control")?.remove(); return true; })()`);
      const at = (what) => events.find((e) => e.what === what)?.t ?? null;
      const gaps = (from, to) => frames.filter((f) => from !== null && to !== null && f.t >= from && f.t <= to).map((f, i, a) => (i ? Math.round(f.t - a[i - 1].t) : null)).slice(1);
      const control = CONTROL ? gaps(at("control from"), at("control to")) : null;
      const fade = press !== null && gone !== null ? gaps(press, gone) : null;
      fs.writeFileSync(path.join(dir, "events.json"), js({ frames, events, control, fade }, null, 2));
      if (control) console.log(`CONTROL ${name} ${js({ frames: control.length + 1, fps: control.length ? Math.round(1000 / (control.reduce((a, b) => a + b, 0) / control.length)) : null, gaps: control })}`);
      console.log(`FILM ${name} ${frames.length} frames, fade gaps ${js(fade)}`);
      return frames.length;
    },
  };
}

/** The control: a steady compositor animation in the window's corner, apart from the card. */
const SPINNER = `(() => { if (document.getElementById("ot-control")) return true;
  const st = document.createElement("style"); st.textContent = "@keyframes ot-spin { to { transform: rotate(360deg); } }";
  const el = document.createElement("div"); el.id = "ot-control";
  el.style.cssText = "position:fixed;left:12px;bottom:12px;width:18px;height:18px;border-radius:50%;border:3px solid #8888;border-top-color:#e5484d;animation:ot-spin 1s linear infinite;z-index:2147483647;pointer-events:none";
  el.append(st); document.body.append(el); return true; })()`;
const CARD = `document.querySelector('.transcript-col > .pending-request:not([data-leaving])')`;
const optionAt = (label) => ev(`(() => { const c = ${CARD}; const b = c && [...c.querySelectorAll('.permission-option')].find((b) => b.getAttribute('aria-label') === ${js(label)});
  if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
async function clickAt({ x, y }) {
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await sleep(60);
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
}
const pointerAway = () => page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 700, y: 120 });

/** Wraps ResizeObserver before the app's own code runs, so every observer the transcript makes reports
 *  to the probe. Installed for every document, ahead of the reload. */
const EARLY_RO = `(() => { if (window.__otRO) return; window.__otRO = true; const Real = window.ResizeObserver;
  window.ResizeObserver = class extends Real { constructor(cb) { super((entries, ro) => { cb(entries, ro); window.__otSample?.('ro'); }); } }; })();`;

/** The per-frame probe: a sample in each rAF and after every ResizeObserver callback (after layout,
 *  right before paint); a frame keeps its last sample, which is what was painted. The reply it follows
 *  is the last assistant message above the live card when it starts, held by reference so a closing
 *  message drawn later is not mistaken for it. */
const PROBE = `(() => {
  const now = () => performance.timeOrigin + performance.now();
  const visible = () => document.querySelector('.pane-slot:not([hidden]) .transcript');
  const live = ${CARD};
  const replies = [...(visible()?.querySelectorAll('.msg-assistant-row') ?? [])].filter((r) => !live || (r.compareDocumentPosition(live) & Node.DOCUMENT_POSITION_FOLLOWING));
  const reply = replies.at(-1) ?? null;
  const replyText = reply?.textContent?.slice(0, 80) ?? null;
  // The prompt the card answers ("OT deny"), a row that stays on screen through the fold.
  const asked = [...(visible()?.querySelectorAll('.msg-user') ?? [])].filter((r) => !live || (r.compareDocumentPosition(live) & Node.DOCUMENT_POSITION_FOLLOWING)).at(-1) ?? null;
  const q = window.__ot = { on: true, frame: 0, frames: [], press: null, pointerdown: null, reply: replyText, builds: [], fadeEvents: [] };
  // An edge blur filter (re)built: buildEdgeBlur empties a <filter> and fills it again.
  new MutationObserver((records) => { if (q.on && records.some((r) => r.target.localName === 'filter')) q.builds.push(now()); })
    .observe(document.querySelector('.edge-blur-defs') ?? document.body, { childList: true, subtree: true });
  if (!window.__otPress) { window.__otPress = true;
    addEventListener('pointerdown', (e) => { const p = window.__ot; if (p?.on && p.pointerdown === null && e.target.closest?.('.permission-option')) p.pointerdown = now(); }, true);
    addEventListener('click', (e) => { const p = window.__ot; if (p?.on && p.press === null && e.target.closest?.('.permission-option')) p.press = now(); }, true);
    // The card's fade as the browser runs it, apart from the frames: run, start, end, or cancel when cut.
    for (const type of ['transitionrun', 'transitionstart', 'transitionend', 'transitioncancel'])
      addEventListener(type, (e) => { const p = window.__ot; if (p?.on && e.propertyName === 'opacity' && e.target.matches?.('.transcript-col > .pending-request')) p.fadeEvents.push({ type: type.slice(10), t: now() }); }, true);
    // When the column says the folding card is behind the prompter (data-fold-overflows).
    new MutationObserver((records) => { const p = window.__ot; if (!p?.on) return;
      for (const r of records) if (r.target.matches?.('.transcript-col')) p.fadeEvents.push({ type: r.target.hasAttribute('data-fold-overflows') ? 'overflows' : 'fits', t: now() }); })
      .observe(document.body, { attributes: true, attributeFilter: ['data-fold-overflows'], subtree: true }); }
  const r1 = (n) => Math.round(n * 10) / 10;
  const findReply = () => {
    if (reply?.isConnected) return reply;
    return [...(visible()?.querySelectorAll('.msg-assistant-row') ?? [])].find((r) => r.textContent.slice(0, 80) === replyText) ?? null;
  };
  const lastLine = (row) => {
    const prose = row?.querySelector('.msg-assistant') ?? row;
    if (!prose) return null;
    const w = document.createTreeWalker(prose, NodeFilter.SHOW_TEXT, { acceptNode: (n) => /\\S/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT });
    let lastText = null; for (let n; (n = w.nextNode());) lastText = n;
    if (!lastText) return null;
    const range = document.createRange(); range.selectNodeContents(lastText);
    const rects = [...range.getClientRects()].filter((r) => r.height > 0);
    return rects.length ? r1(rects.at(-1).bottom) : null;
  };
  /** How much of an element's foot its clip-path inset cuts off, in px. */
  const cut = (cs) => { const m = /^inset\\(([^)]*)\\)/.exec(cs.clipPath); if (!m) return 0; const v = m[1].trim().split(/\\s+/).map(parseFloat); return v[v.length > 2 ? 2 : 0] || 0; };
  const sample = (from) => { const p = window.__ot; if (!p?.on) return;
    const sc = visible();
    const rowEl = document.querySelector('.transcript-col > .pending-request');
    const cardEl = rowEl?.querySelector('.permission-card');
    const rb = rowEl?.getBoundingClientRect(), cb = cardEl?.getBoundingClientRect();
    const tools = sc ? [...sc.querySelectorAll('.tool-card[data-tool-use-id]')] : [];
    // How far the lowest row in the column paints below the prompter card's top.
    const prompter = sc?.closest('.session-pane')?.querySelector('.composer-dock > .composer')?.getBoundingClientRect().top ?? null;
    // A row drawn hidden is measured apart: it is past the prompter's top, but nothing of it shows there.
    // A row cut at its foot (clip-path: inset) paints only down to the cut.
    let lowest = null, lowestCls = null, hiddenLowest = null, hiddenCls = null;
    for (const el of sc?.querySelector('.transcript-col')?.children ?? []) { const b = el.getBoundingClientRect();
      if (b.height === 0) continue;
      const cs = getComputedStyle(el);
      const foot = b.bottom - cut(cs);
      if (cs.opacity === '0' || cs.visibility === 'hidden') { if (hiddenLowest === null || foot > hiddenLowest) { hiddenLowest = foot; hiddenCls = String(el.className).slice(0, 60); } }
      else if (lowest === null || foot > lowest) { lowest = foot; lowestCls = String(el.className).slice(0, 60); } }
    const s = { frame: p.frame, from, t: now(),
      under: prompter === null || lowest === null ? null : r1(lowest - prompter), lowestCls,
      hiddenUnder: prompter === null || hiddenLowest === null ? null : r1(hiddenLowest - prompter), hiddenCls,
      card: rowEl ? { top: r1((cb ?? rb).top), height: r1((cb ?? rb).height), rowTop: r1(rb.top), rowHeight: r1(rb.height), leaving: rowEl.hasAttribute('data-leaving'), opacity: r1(+getComputedStyle(rowEl).opacity),
        overflows: !!rowEl.parentElement?.hasAttribute('data-fold-overflows'), cut: r1(cut(getComputedStyle(rowEl))) } : null,
      // A card still asking, drawn while another folds: how far its foot paints below the prompter's top.
      askUnder: (() => { const a = rowEl?.hasAttribute('data-leaving') && document.querySelector('.transcript-col > .pending-request:not([data-leaving])'); return a && prompter !== null ? r1(a.getBoundingClientRect().bottom - prompter) : null; })(),
      line: lastLine(findReply()), prompt: asked?.isConnected ? r1(asked.getBoundingClientRect().bottom) : null,
      blur: !!sc?.style.getPropertyValue('--edge-blur'), scrollTop: sc ? r1(sc.scrollTop) : null, scrollHeight: sc?.scrollHeight ?? null, clientHeight: sc?.clientHeight ?? null,
      working: !!sc?.querySelector('.msg-working'), tool: tools.at(-1)?.dataset.state ?? null,
      replies: sc?.querySelectorAll('.msg-assistant-row').length ?? 0, footers: sc?.querySelectorAll('.msg-run').length ?? 0 };
    const last = p.frames.at(-1);
    if (last && last.frame === s.frame) p.frames[p.frames.length - 1] = s; else p.frames.push(s); };
  window.__otSample = sample;
  ${EARLY_RO}
  const tick = () => { if (!q.on || window.__ot !== q) return; q.frame++; sample('raf'); requestAnimationFrame(tick); };
  requestAnimationFrame(tick); return { reply: replyText }; })()`;
const probeStop = () => ev(`(() => { const q = window.__ot; q.on = false; return { frames: q.frames, press: q.press, pointerdown: q.pointerdown, reply: q.reply, builds: q.builds, fadeEvents: q.fadeEvents }; })()`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Acme API");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: EARLY_RO });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.composer')`), 30_000, "composer after reload");
  await emulate();
  const wrapped = await ev(`!!window.__otRO`);
  console.log(`ResizeObserver wrapped before the app ran: ${wrapped}`);
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "motion on");
  await ev(`(() => { document.querySelector('.whats-new, [aria-label="What\\u2019s new"]')?.querySelector('button')?.click(); return true; })()`);
  await api.call("settings.set", { key: "ui.theme", value: "light" });
  await until(() => ev(`document.documentElement.dataset.mode === "light" && document.documentElement.dataset.theme === "one"`), 10_000, "light one");
  await sleep(800);
  const acme = (await api.call("spaces.list", {}))[0];

  async function front(title, first) {
    const { session } = await api.call("sessions.create", { spaceId: acme.id, agentKind: "fake", permissionMode: "default", title });
    await api.call("sessions.send", { id: session.id, text: first, attachments: [], mentions: [] });
    await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle", 30_000, `${title} reply`);
    await until(() => ev(`(() => { const row = [...document.querySelectorAll('.item-row')].find((b) => b.textContent.includes(${js(title)})); row?.click(); return !!row; })()`), 10_000, `${title}'s row`);
    await until(() => ev(`!!document.querySelector('.composer-dock') && !!document.querySelector('.pane-slot:not([hidden]) .msg-assistant-row')`), 15_000, `${title} in front`);
    await sleep(600);
    return session.id;
  }
  async function ask(id, text) {
    const asked = async () => (await api.call("sessions.events", { id, afterSeq: 0, limit: 2_000 })).filter((e) => e.event.type === "permission_request");
    const earlier = (await asked()).length;
    await api.call("sessions.send", { id, text, attachments: [], mentions: [] });
    return (await until(async () => (await asked())[earlier]?.event.payload, 30_000, `${text} asks`)).requestId;
  }
  const settled = (id) => until(async () => (await api.call("sessions.get", { id })).status === "idle", 20_000, "the turn ends");
  const arrived = () => until(() => ev(`!!${CARD}`), 15_000, "the card");
  /** The session's status, polled from the server until stopped: whether the turn is open. */
  function pollStatus(id) {
    const seen = [];
    let on = true;
    const done = (async () => {
      while (on) {
        const t = Date.now();
        const { status } = await api.call("sessions.get", { id });
        if (seen.at(-1)?.status !== status) seen.push({ t, status }); else seen.at(-1).last = t;
        await sleep(40);
      }
    })();
    return async () => { on = false; await done; return seen; };
  }

  const SCENARIOS = [
    { name: "short-allow", chat: "short", answer: "Allow", text: "OT allow" },
    { name: "short-deny", chat: "short", answer: "Deny", text: "OT deny" },
    { name: "short-allow-reduce", chat: "short", answer: "Allow", text: "OT allow", reduce: true, quiet: true },
    { name: "short-deny-reduce", chat: "short", answer: "Deny", text: "OT deny", reduce: true, quiet: true },
    { name: "short-allow-dark", chat: "short", answer: "Allow", text: "OT allow", dark: true },
    { name: "short-deny-dark", chat: "short", answer: "Deny", text: "OT deny", dark: true },
    { name: "long-allow", chat: "long", answer: "Allow", text: "OT allow", quiet: true },
    { name: "long-deny", chat: "long", answer: "Deny", text: "OT deny", quiet: true },
    { name: "long-close", chat: "long", answer: "Allow", text: "OT close", closes: true, quiet: true },
    { name: "long-deny-reduce", chat: "long", answer: "Deny", text: "OT deny", reduce: true, quiet: true },
    { name: "long-up", chat: "long", answer: "Deny", text: "OT deny", up: true, quiet: true },
    // Filmed, for the frames: the screencast slows them, so the rows above are run without it.
    { name: "long-deny-film", chat: "long", answer: "Deny", text: "OT deny" },
    { name: "long-deny-dark", chat: "long", answer: "Deny", text: "OT deny", dark: true },
    { name: "long-allow-film", chat: "long", answer: "Allow", text: "OT allow" },
    { name: "long-allow-dark", chat: "long", answer: "Allow", text: "OT allow", dark: true },
    // A second card asks while the first folds.
    { name: "long-twice", chat: "long", answer: "Allow", text: "OT twice", twice: true },
    { name: "long-twice-dark", chat: "long", answer: "Allow", text: "OT twice", twice: true, dark: true },
  ];
  const PARTS = process.env.LIVE_PARTS?.split(",").map((s) => s.trim());
  const look = async (mode, motion) => {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(mode === "light" ? "one" : "rosepine")}`), 10_000, mode);
    await ev(`window.realm.motion.set(${js(motion)})`);
    await until(() => ev(`matchMedia("(prefers-reduced-motion: reduce)").matches === ${motion === "on"}`), 10_000, `motion ${motion}`);
    await sleep(500);
  };
  const SCROLLER = `document.querySelector('.pane-slot:not([hidden]) .transcript')`;
  for (const sc of SCENARIOS.filter((s) => !PARTS || PARTS.includes(s.name))) {
    try {
      await look(sc.dark ? "dark" : "light", sc.reduce ? "on" : "off");
      const title = `Open turn ${sc.name}`;
      const id = await front(title, sc.chat === "short" ? "OT notes" : "OT long");
      if (sc.chat === "long") {
        await api.call("sessions.send", { id, text: "OT long", attachments: [], mentions: [] });
        await settled(id);
        await sleep(400);
      }
      await pointerAway();
      const f = film(sc.name, sc.quiet);
      await f.start();
      f.mark("ask");
      await ask(id, sc.text);
      await arrived();
      f.mark("arrived");
      await sleep(900);
      // Scrolled up mid-chat: the card is answered off screen, by its button, and the reader stays put.
      const upTop = sc.up ? await ev(`(() => { const s = ${SCROLLER}; s.scrollTop = Math.round((s.scrollHeight - s.clientHeight) / 2); return s.scrollTop; })()`) : null;
      if (sc.up) await sleep(600);
      await stub();
      const started = await ev(PROBE);
      const statuses = pollStatus(id);
      await sleep(300);
      f.mark("press (node, before the click)");
      if (sc.up) await until(() => ev(`(() => { const b = [...(${CARD}?.querySelectorAll('.permission-option') ?? [])].find((b) => b.getAttribute('aria-label') === ${js(sc.answer)}); b?.click(); return !!b; })()`), 5_000, `the ${sc.answer} option`);
      else await clickAt(await until(() => optionAt(sc.answer), 5_000, `the ${sc.answer} option`));
      // The second card is answered once it has stood a while, so the turn can end.
      let secondPress = null;
      if (sc.twice) {
        await until(() => ev(`!!${CARD}`), 10_000, "the second card");
        await sleep(1_200);
        secondPress = Date.now();
        f.mark("second card answered", secondPress);
        await clickAt(await until(() => optionAt("Allow"), 5_000, "the second card's Allow"));
      }
      await until(() => ev(`!document.querySelector('.transcript-col > .pending-request')`), 5_000, "the card gone");
      const goneSeen = Date.now();
      // Sampled on until the turn has closed and its last rows have been drawn.
      await settled(id);
      await sleep(600);
      const probe = await probeStop();
      const status = await statuses();
      const press = probe.press ?? probe.pointerdown;
      const goneAt = probe.frames.find((s) => press !== null && s.t >= press && s.card === null)?.t ?? null;
      await f.stop(press, goneAt);

      const afterPress = probe.frames.filter((s) => press !== null && s.t >= press);
      // With a second card, the first is gone at the first frame after it left whose top card asks.
      const left = afterPress.findIndex((s) => s.card?.leaving);
      const gone = (sc.twice ? (left < 0 ? [] : afterPress.slice(left)).find((s) => s.card === null || !s.card.leaving) : afterPress.find((s) => s.card === null))?.t ?? null;
      const frames = probe.frames.filter((s) => press !== null && gone !== null && s.t >= press - 300);
      f.mark("press (page click)", press);
      f.mark("gone (first painted frame with no card)", gone);
      // Open from the press until the card is gone: every status the server reported in that span is
      // a live one, and no frame in it drew the turn's closing line.
      const during = status.filter((s) => press !== null && gone !== null && (s.last ?? s.t) >= press && s.t <= gone);
      const statusOpen = during.length > 0 && during.every((s) => s.status === "running" || s.status === "waiting_permission");
      const footersAtPress = afterPress[0]?.footers ?? null;
      const closedInFold = afterPress.filter((s) => s.t <= gone).some((s) => s.footers > footersAtPress);
      // The foot fade stays shut while the card folds, so a short chat builds no edge blur for it.
      const blurAtPress = afterPress[0]?.blur ?? null;
      const blurOnInFold = afterPress.filter((s) => s.t <= gone).some((s) => s.blur && !blurAtPress);
      const buildsInFold = probe.builds.filter((t) => press !== null && gone !== null && t >= press && t <= gone).length;
      fs.writeFileSync(path.join(OUT, `${TAG}-${sc.name}.probe.json`), JSON.stringify({
        head: HEAD, tag: TAG, scenario: sc.name, answer: sc.answer, clock: "epoch ms: performance.timeOrigin + performance.now() in the page; same clock as events.json frames[].t",
        reply: started.reply, press, pointerdown: probe.pointerdown, gone, goneSeenByNode: goneSeen, foldMs: press !== null && gone !== null ? Math.round(gone - press) : null,
        statusOpen, closedInFold, blurAtPress, blurOnInFold, buildsInFold, builds: probe.builds, fadeEvents: probe.fadeEvents, statuses: status, frames, allFrames: probe.frames.length,
      }, null, 2));
      const turn = { press, gone, foldMs: press !== null && gone !== null ? Math.round(gone - press) : null, statuses: during.map((s) => s.status), closedInFold, frames: frames.length, reply: started.reply };
      if (sc.closes) row(`${sc.name}: the turn closes while the card folds`, press !== null && gone !== null && closedInFold, turn);
      // Under Reduce motion the card goes on the press, so there is no fold for the turn to stay open through.
      else if (sc.reduce) row(`${sc.name}: the card goes on the press, and the turn does not close with it`, press !== null && gone !== null && gone - press <= 100 && !closedInFold, turn);
      else row(`${sc.name}: the turn stays open from the press until the card is gone`, press !== null && gone !== null && statusOpen && !closedInFold, turn);
      // Every painted frame from the press until the turn has closed: the lowest row against the prompter.
      const measured = afterPress.filter((s) => s.under !== null);
      const under = measured.filter((s) => s.under > 1);
      const worst = measured.reduce((m, s) => (m === null || s.under > m.under ? s : m), null);
      const underSeen = { frames: measured.length, underFrames: under.length, underMax: worst?.under ?? null, worstRow: worst?.lowestCls ?? null,
        worstMsAfterPress: worst && press !== null ? Math.round(worst.t - press) : null, cardAtWorst: worst?.card?.rowHeight ?? null,
        underAtPress: afterPress[0]?.under ?? null, scrollTop: [afterPress[0]?.scrollTop ?? null, afterPress.at(-1)?.scrollTop ?? null] };
      // Rows held hidden past the prompter's top: not behind it, but said.
      const hidden = afterPress.filter((s) => s.hiddenUnder !== null && s.hiddenUnder > 1);
      underSeen.hiddenUnder = { frames: hidden.length, max: hidden.length ? Math.max(...hidden.map((s) => s.hiddenUnder)) : null, rows: [...new Set(hidden.map((s) => s.hiddenCls))] };
      // A long chat Deny: the rows on screen only ease, from the press until the card is gone. The prompt
      // bubble and the reply's last line are tracked; a row that rises more than 2px from any lower point
      // it reached since the press has stepped up.
      if (sc.chat === "long" && sc.answer === "Deny" && !sc.up) {
        const fold = afterPress.filter((s) => s.t <= gone);
        const rise = (key) => {
          const ys = fold.map((s) => s[key]).filter((y) => y !== null);
          let deepest = -Infinity, up = 0, at = null;
          fold.forEach((s) => { if (s[key] === null) return; if (deepest - s[key] > up) { up = deepest - s[key]; at = Math.round(s.t - press); } deepest = Math.max(deepest, s[key]); });
          return { upMax: Math.round(up * 10) / 10, upAtMs: at, travel: ys.length ? Math.round((ys.at(-1) - ys[0]) * 10) / 10 : null, frames: ys.length };
        };
        const prompt = rise("prompt"), line = rise("line");
        row(`${sc.name}: the rows only ease from the press until the card is gone, never up more than 2px`,
          press !== null && gone !== null && prompt.frames > 0 && line.frames > 0 && prompt.upMax <= 2 && line.upMax <= 2,
          { prompt, line, scrollTop: fold.map((s) => s.scrollTop).filter((_, i, a) => i === 0 || i === a.length - 1) });
      }
      // The card's fade: frames in which the folding card paints part-way between shown and gone.
      if (!sc.reduce) {
        const fading = afterPress.filter((s) => s.t <= gone && s.card?.leaving && s.card.opacity > 0.02 && s.card.opacity < 0.98);
        const ms = (t) => Math.round(t - press);
        const events = probe.fadeEvents.filter((e) => press !== null && gone !== null && e.t >= press && e.t <= gone);
        const fade = { fadeFrames: fading.length, opacities: fading.map((s) => s.card.opacity), msAfterPress: fading.map((s) => ms(s.t)),
          events: events.map((e) => `${e.type}@${ms(e.t)}`),
          overflowFrames: afterPress.filter((s) => s.t <= gone && s.card?.overflows).length,
          cutMax: Math.max(0, ...afterPress.filter((s) => s.t <= gone).map((s) => s.card?.cut ?? 0)),
          maxFrameGap: Math.max(0, ...afterPress.filter((s) => s.t <= gone).map((s, i, a) => (i ? Math.round(s.t - a[i - 1].t) : 0))) };
        console.log(`FADE ${sc.name} ${js(fade)}`);
        row(`${sc.name}: the card's fade runs to its end before the card is gone, never cut`,
          press !== null && gone !== null && events.some((e) => e.type === "end") && !events.some((e) => e.type === "cancel"), fade);
      }
      // A second card drawn while the first folds is in view, above the prompter, in every frame.
      if (sc.twice) {
        const asking = probe.frames.filter((s) => press !== null && s.t >= press && (secondPress === null || s.t < secondPress) && s.askUnder !== null);
        const behind = asking.filter((s) => s.askUnder > 1);
        row(`${sc.name}: the second card is above the prompter in every frame while the first folds`, asking.length > 0 && behind.length === 0,
          { frames: asking.length, behindFrames: behind.length, askUnderMax: asking.length ? Math.max(...asking.map((s) => s.askUnder)) : null });
      }
      if (sc.up) {
        const tops = afterPress.map((s) => s.scrollTop);
        const moved = tops.length ? Math.max(...tops.map((t) => Math.abs(t - tops[0]))) : null;
        row(`${sc.name}: a reader scrolled up mid-chat is not moved`, press !== null && tops.length > 0 && upTop !== null && Math.abs(tops[0] - upTop) <= 1 && moved <= 0.5,
          { upTop, scrollTop: [tops[0] ?? null, tops.at(-1) ?? null], movedMax: moved, frames: tops.length });
      } else if (sc.chat === "long") row(`${sc.name}: no row under the prompter in any frame, within 1px`, press !== null && gone !== null && measured.length > 0 && under.length === 0, underSeen);
      else {
        // A short chat is not scrolled to make room: its rows wait until they fit.
        const scrolled = afterPress.filter((s) => s.scrollTop !== 0);
        underSeen.scrolledFrames = scrolled.length;
        row(`${sc.name}: no row under the prompter in any frame, within 1px, scroll at 0 in every frame`,
          press !== null && gone !== null && measured.length > 0 && under.length === 0 && scrolled.length === 0, underSeen);
      }
      if (sc.chat === "short") row(`${sc.name}: no edge blur is built or switched on while the card folds`, press !== null && gone !== null && !blurOnInFold && buildsInFold === 0,
        { blurAtPress, blurOnInFold, buildsInFold });
    } catch (err) {
      row(`${sc.name}: ran`, false, String(err?.stack ?? err));
      await app.screenshot(path.join(OUT, `${TAG}-${sc.name}-failure.png`)).catch(() => {});
      await page.send("Page.stopScreencast").catch(() => {});
    }
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
