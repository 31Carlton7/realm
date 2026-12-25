/**
 * Live check (temporary): does a reader scrolled up in a long chat keep their line while the side
 * panel's divider is dragged? One launch of one build per run of this script; the workflow runs it once
 * per launch, builds alternating.
 *
 *   node apps/desktop/scripts/reader-place-live.mjs                     one launch of this tree's build
 *   node apps/desktop/scripts/reader-place-live.mjs --table <dir>      the table over every launch in <dir>
 *
 * The scene is divider-drag-live.mjs's (1ff7339c2): a long scripted chat with a local feed page beside
 * it in the side panel, window 1600 x 1000. A "try" is what that harness's scrolled-up part did: put the
 * chat at a place, then drag the divider in two 280 px sweeps left and back over 3 s, release at the
 * press point, and see where the row that was at the top of the view went.
 *
 * Order inside a launch:
 *   1. first:  tries before anything else has happened in the app (no warm-up drag), at the panel's
 *              default width, alternating the two starting places A and B.
 *   2. the parts run 51685158285 ran before its tries, in its order: two permission parts (the chat was
 *              in Full access there, so the command ran without a card), two picture parts (the drag
 *              one releases 300 px off its press point, leaving the panel at its minimum), a drag
 *              repeated during its catch-up, and a drag released outside the window.
 *   3. after:  the same tries again, at the width those parts left the panel ("left") and back at the
 *              default width ("default"), each from A and from B, in rounds that swap the order.
 * A is where the old harness put the reader (half the chat's height, at the default width); B is
 * 4,130 px nearer the end, where run 51685158285's reader started (the two runs' distances from the end
 * were 70,908 and 66,778 px).
 *
 * Per try: build, block, panel width, starting scrollTop and distance from the end, the reading row
 * (index, key, first words), how far it moved during the drag (worst frame), at release, 1 s later and
 * once everything settled, and whether Transcript was following the end before and after (its own
 * atBottom ref, read through React; see `follow` below).
 *
 * Settings (LIVE_CONFIG="first=4;rounds=4;old=1"): first = tries per place in block 1, rounds = rounds of
 * block 3 (each round is one try per cell), old = 0 skips block 2 and 3.
 */
import fs from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";

const js = JSON.stringify;
const argv = process.argv.slice(2);

if (argv[0] === "--table") { table(argv[1]); process.exit(0); }

const { daemonToken, tokenProtocols } = await import("./lib/daemon-token.mjs");
const { launchLiveApp, sleep, until } = await import("./lib/live-app.mjs");
const { setupLiveSpace } = await import("./lib/onboarding.mjs");
const { openSideTool } = await import("./lib/side-tools.mjs");

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-reader-place-live");
fs.mkdirSync(OUT, { recursive: true });
const CONFIG = Object.fromEntries((process.env.LIVE_CONFIG ?? "").split(";").filter(Boolean).map((kv) => kv.split("=")));
const FIRST = Number(CONFIG.first ?? 4), ROUNDS = Number(CONFIG.rounds ?? 4), OLD = CONFIG.old !== "0";
const B_NEARER = 4130;
const results = { build: process.env.LIVE_BUILD ?? null, sha: process.env.LIVE_SHA ?? null, launch: process.env.LIVE_LAUNCH ?? null, config: { FIRST, ROUNDS, OLD, B_NEARER },
  startedAt: new Date().toISOString(), platform: process.platform, tries: [], old: {}, notes: [] };
const write = () => fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));

/* ── The page beside the chat: divider-drag-live.mjs's feed ─────────────────────────────────── */
const svg = (n) => `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="hsl(${(n * 47) % 360},70%,55%)"/><stop offset="1" stop-color="hsl(${(n * 47 + 120) % 360},70%,35%)"/></linearGradient></defs>
<rect width="1200" height="675" fill="url(#g)"/>${Array.from({ length: 24 }, (_, i) => `<circle cx="${(i * 97 + n * 13) % 1200}" cy="${(i * 61 + n * 29) % 675}" r="${20 + (i * 7) % 60}" fill="rgba(255,255,255,0.${(i % 8) + 1})"/>`).join("")}</svg>`;
const LOREM = "Shipping a new build today. The release notes cover the sync fixes, the faster search and a cleaner settings page; the migration runs on first launch and takes a few seconds on a big library. Thread below with the numbers and a short clip of the new onboarding.".split(" ");
const words = (n, seed) => Array.from({ length: n }, (_, i) => LOREM[(i * 7 + seed) % LOREM.length]).join(" ");
const post = (n) => `<article><img class="av" src="/img/${n % 40}.svg" alt=""><div class="body">
<header><b>Poster ${n % 37}</b> <span>@handle${n % 37} · ${(n % 23) + 1}h</span></header>
<p>${words(30 + (n % 5) * 12, n)}</p>${n % 3 === 0 ? "" : `<img class="pic" src="/img/${(n * 3) % 40}.svg" alt="">`}
<footer><span>♡ ${n * 13 % 900}</span><span>↻ ${n * 7 % 300}</span><span>💬 ${n * 3 % 120}</span></footer></div></article>`;
const PAGE = `<!doctype html><meta charset="utf-8"><title>Feed</title>
<style>body{margin:0;font:15px/1.4 system-ui;background:#000;color:#e7e9ea}
.wrap{display:flex;justify-content:center}.side{flex:0 1 260px;padding:12px;border-right:1px solid #2f3336}
.side a{display:block;padding:12px;font-size:20px}.feed{flex:0 1 600px;min-width:0;border-right:1px solid #2f3336}
.trends{flex:0 1 340px;padding:12px}.trends div{padding:10px;border-bottom:1px solid #2f3336}
article{display:flex;gap:12px;padding:12px 16px;border-bottom:1px solid #2f3336}.av{width:40px;height:40px;border-radius:50%;flex:none}
.body{min-width:0;flex:1}header span{color:#71767b}.pic{width:100%;height:auto;border-radius:16px;border:1px solid #2f3336;margin-top:8px}
footer{display:flex;justify-content:space-between;color:#71767b;margin-top:8px;max-width:420px}
@media (max-width:1000px){.trends{display:none}}@media (max-width:700px){.side{display:none}}</style>
<div class="wrap"><nav class="side">${["Home", "Explore", "Notifications", "Messages", "Lists", "Profile"].map((s) => `<a>${s}</a>`).join("")}</nav>
<main class="feed">${Array.from({ length: 200 }, (_, i) => post(i)).join("")}</main>
<aside class="trends">${Array.from({ length: 12 }, (_, i) => `<div><small>Trending</small><br><b>#topic${i}</b><br><small>${i * 1300} posts</small></div>`).join("")}</aside></div>`;
const server = createServer((req, res) => {
  const m = /^\/img\/(\d+)\.svg$/.exec(req.url ?? "");
  if (m) return res.writeHead(200, { "Content-Type": "image/svg+xml", "Cache-Control": "max-age=3600" }).end(svg(Number(m[1])));
  res.writeHead(200, { "Content-Type": "text/html" }).end(PAGE);
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const site = `http://127.0.0.1:${server.address().port}/`;

/* ── The chat: divider-drag-live.mjs's long chat, 120 parts ─────────────────────────────────── */
const CODE = Array.from({ length: 14 }, (_, i) => `  const step${i} = await load(items[${i}], { retries: ${i % 3}, timeoutMs: ${1000 + i * 250} });`).join("\n");
const TABLE = ["| Build | Cold start | Warm start | Memory |", "|---|---|---|---|", ...Array.from({ length: 6 }, (_, i) => `| 1.${i}.0 | ${900 - i * 40} ms | ${300 - i * 9} ms | ${410 + i * 12} MB |`)].join("\n");
const block = (i) => `## Part ${i + 1}: the loader\n\n${words(80, i)}. ${words(60, i + 3)}.\n\n\`\`\`ts\nexport async function run${i}(items: Item[]) {\n${CODE}\n}\n\`\`\`\n\n${TABLE}\n\n${words(50, i + 5)}.`;
const steps = (n) => Array.from({ length: n }, (_, i) => [
  { kind: "text", text: block(i) },
  { kind: "tool", name: "Bash", input: { command: `pnpm vitest run src/loader-${i}.test.ts` }, result: Array.from({ length: 12 }, (_, k) => ` ✓ loader ${i}.${k} (${k * 3} ms)`).join("\n") },
  { kind: "tool", name: "Read", input: { file_path: `/work/app/src/loader-${i}.ts` }, result: CODE },
]).flat();
const BLOCKS = 120, TRIGGER = "LONGCHAT", ASK = "ASKNOW";
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-reader-place-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, js([{ on: TRIGGER, emit: steps(BLOCKS) },
  { on: ASK, emit: [
    { kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command: "pnpm lint --fix" }, holdMs: 1500, result: "Fixed 3 files." },
    { kind: "text", text: "Lint is clean now; three files had trailing commas." },
  ] }]));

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
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/** In the window: per frame, the divider, the panel, the chat and the reading row's offset. */
const PROBE = `(() => {
  if (window.__rp) return true;
  const st = window.__rp = { on: false, frames: [], frame: 0 };
  const sample = () => {
    if (!st.on) return;
    const t = document.querySelector('.transcript'), h = document.querySelector('.panel-edge'), panel = document.getElementById('side-panel');
    const col = document.querySelector('.transcript-col');
    const row = { f: st.frame, t: performance.timeOrigin + performance.now(),
      handle: h ? Math.round(h.getBoundingClientRect().right) : null, panelW: panel ? Math.round(panel.getBoundingClientRect().width) : null,
      chatW: t ? t.clientWidth : null, top: t ? Math.round(t.scrollTop) : null, bottom: t ? Math.round(t.scrollHeight - t.scrollTop - t.clientHeight) : null,
      skip: col ? col.querySelectorAll(':scope > [style*="content-visibility"]').length : 0,
      rd: st.reader && st.reader.isConnected ? Math.round(st.reader.getBoundingClientRect().top - st.readerTop) : null };
    const last = st.frames[st.frames.length - 1];
    if (last && last.f === st.frame) st.frames[st.frames.length - 1] = row; else st.frames.push(row);
  };
  const tick = () => { st.frame++; sample(); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  st.ro = new ResizeObserver(sample);
  st.arm = () => { const t = document.querySelector('.transcript'); if (!t) return false; st.ro.disconnect(); st.ro.observe(t); return true; };
  /* The chat's scroll state. */
  st.place = () => { const t = document.querySelector('.transcript'); const panel = document.getElementById('side-panel');
    return { scrollTop: Math.round(t.scrollTop), scrollHeight: t.scrollHeight, clientHeight: t.clientHeight, bottom: Math.round(t.scrollHeight - t.scrollTop - t.clientHeight),
      chatW: t.clientWidth, panelW: panel ? Math.round(panel.getBoundingClientRect().width) : null }; };
  /* The reading row: the transcript row under a point 40 px into the view, as divider-drag-live.mjs took it. */
  const rowAt = () => { const t = document.querySelector('.transcript'); const r = t.getBoundingClientRect();
    let el = document.elementFromPoint(r.left + r.width / 2, r.top + 40); while (el && el.parentElement && !el.parentElement.classList.contains('transcript-col')) el = el.parentElement;
    return el && el.parentElement ? el : null; };
  const who = (el) => el ? { index: [...el.parentElement.children].indexOf(el), rows: el.parentElement.childElementCount, key: el.getAttribute('data-prompt'), cls: el.className.split(' ')[0],
    text: (el.textContent ?? '').trim().slice(0, 60), offset: Math.round(el.getBoundingClientRect().top - document.querySelector('.transcript').getBoundingClientRect().top) } : null;
  st.mark = () => { st.reader = rowAt(); st.readerTop = st.reader ? st.reader.getBoundingClientRect().top : null; st.readerText = st.reader ? (st.reader.textContent ?? '').trim().slice(0, 60) : null; return who(st.reader); };
  /* Where the reading row is now against where it was, and whether the same element is still there. When
     React replaced it, the row with the same first words stands in (flagged). */
  st.drift = () => { let el = st.reader, same = true;
    if (!el || !el.isConnected) { same = false; el = [...(document.querySelector('.transcript-col')?.children ?? [])].find((c) => (c.textContent ?? '').trim().slice(0, 60) === st.readerText) ?? null; }
    return { driftPx: el ? Math.round(el.getBoundingClientRect().top - st.readerTop) : null, sameElement: same, nowAtTop: who(rowAt()),
      skippedLeft: document.querySelectorAll('.transcript-col > [style*="content-visibility"]').length, ...st.place() }; };
  st.clear = async () => { const t0 = performance.now(); while (document.querySelector('.transcript-col > [style*="content-visibility"]') && performance.now() - t0 < 6000) await new Promise((r) => setTimeout(r, 50));
    return { clearMs: Math.round(performance.now() - t0), left: document.querySelectorAll('.transcript-col > [style*="content-visibility"]').length }; };
  /* Transcript's own refs holding a boolean, by hook index: its atBottom is one of them. Transcript is
     the nearest function component above the scroller. */
  st.bools = () => { const t = document.querySelector('.transcript'); if (!t) return null; const k = Object.keys(t).find((x) => x.startsWith('__reactFiber$')); if (!k) return null;
    let f = t[k]; while (f && typeof f.type !== 'function') f = f.return; if (!f) return null;
    const out = []; let h = f.memoizedState, i = 0;
    for (; h; h = h.next, i++) { const v = h.memoizedState; if (v && typeof v === 'object' && Object.keys(v).length === 1 && 'current' in v && typeof v.current === 'boolean') out.push([i, v.current]); }
    return out; };
  return true;
})()`;

/* ── Boot ────────────────────────────────────────────────────────────────────────────────────── */
const app = await launchLiveApp({
  name: "reader-place", inspect: true, timeoutMs: 60_000, env: { REALM_HTML_MENUS: "1", REALM_LIVE_SCRATCH: "1", REALM_FAKE_SCRIPT: scriptFile },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const P = (e) => page.eval(e);
let api = null;
const t0 = Date.now();
const log = (...a) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)}s`, ...a);
try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0].setSize(1600, 1000)`);
  await setupLiveSpace(page, "Realm");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
    for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
  // Full access, as runs 51676317023, 51680131758 and 51685158285 made their chats.
  const made = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title: "Loader work long" });
  const chat = { id: made.session.id, itemId: made.itemId, url: `${site}?c=long` };
  // The onboarding session runs a real engine: gone before anything is sent, so nothing can bill.
  for (const s of await api.call("sessions.list", { spaceId: space.id })) if (s.agentKind !== "fake") await api.call("sessions.delete", { id: s.id });
  await until(() => P(`!!${STORE} && !document.querySelector('.onboarding-ready-shell')`), 30_000, "the normal shell");
  await P(PROBE);

  const MAIN_PROBE = `require("electron").BrowserWindow.getAllWindows().flatMap((w) => w.contentView.children).filter((v) => v.webContents && !v.webContents.isDestroyed() && v.webContents.getURL().startsWith(${js(chat.url)})).length`;
  /** The chat on screen at its end, its page beside it (first call: the chat is sent and drawn, the page opened). */
  async function showChat() {
    await P(`(async () => { await ${STORE}.getState().openItem(${js(chat.itemId)}); return true; })()`);
    if (!chat.sent) {
      chat.sent = true;
      await api.call("sessions.send", { id: chat.id, text: TRIGGER });
      await until(async () => (await api.call("sessions.list", { spaceId: space.id })).find((s) => s.id === chat.id)?.status === "idle"
        && (await P(`document.querySelectorAll('.transcript pre').length`)) >= BLOCKS, 180_000, "the long chat drawn");
      await sleep(800);
      results.chat = await P(`({ pre: document.querySelectorAll('.transcript pre').length, rows: document.querySelector('.transcript-col').childElementCount, height: document.querySelector('.transcript').scrollHeight })`);
      await openSideTool(page, null, "New tab").catch(async (e) => {
        // The library presses ⌘⇧B; on Linux the same shortcut is Ctrl+Shift+B.
        if (process.platform !== "linux") throw e;
        for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, modifiers: 2 | 8, key: "B", code: "KeyB", windowsVirtualKeyCode: 66, nativeVirtualKeyCode: 66 });
        await until(() => P(`!!document.querySelector('.new-tab, .browser-pane')`), 10_000, "a new tab (Ctrl+Shift+B)");
      });
      await until(() => P("!!document.querySelector('.browser-pane input[aria-label=Address]')"), 20_000, "address field");
      await P(`(() => {
        const fields = [...document.querySelectorAll('.browser-pane input[aria-label=Address]')].filter((f) => f.offsetParent);
        const field = fields[fields.length - 1];
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${js(chat.url)});
        field.dispatchEvent(new Event("input", { bubbles: true }));
        field.closest("form").requestSubmit();
      })()`);
      await until(async () => (await main.eval(MAIN_PROBE)) > 0, 20_000, "the page's view");
      await sleep(1500);
    }
    await P(`(() => { const t = document.querySelector('.transcript'); t.scrollTop = t.scrollHeight; return true; })()`);
    await sleep(500);
    await until(() => P(`window.__rp.arm() && !!document.querySelector('.panel-edge')`), 10_000, "the chat and the divider");
  }

  const handleCentre = () => P(`(() => { const r = document.querySelector('.panel-edge').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  const mouse = (type, x, y) => page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: type === "mouseMoved" ? 0 : 1, pointerType: "mouse" });
  /** divider-drag-live.mjs's drag: two left-and-back sweeps of 280 px in 3 s at 60 moves a second, released at the press point. */
  async function drag() {
    const c = await handleCentre();
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: c.x, y: c.y, pointerType: "mouse" });
    await sleep(100);
    const tPress = Date.now();
    await mouse("mousePressed", c.x, c.y);
    const s0 = Date.now(), dur = 3000, period = 1500, amp = 280, every = 1000 / 60;
    const sends = [];
    for (let k = 1; ; k++) {
      const wait = s0 + k * every - Date.now();
      if (wait > 0) await sleep(wait);
      const el = Date.now() - s0;
      if (el > dur) break;
      const ph = (el % period) / period;
      const off = ph < 0.5 ? -amp * (ph * 2) : -amp * (2 - ph * 2);
      sends.push(mouse("mouseMoved", c.x + off, c.y));
    }
    await Promise.all(sends);
    await mouse("mouseMoved", c.x, c.y);
    const tRelease = Date.now();
    await mouse("mouseReleased", c.x, c.y);
    return { tPress, tRelease, sent: sends.length };
  }

  /** Follow state: Transcript's boolean refs, and which of them is atBottom (true at the end, false once scrolled up). */
  let followIdx = null;
  const bools = () => P(`window.__rp.bools()`);
  const following = (b) => { if (!b || followIdx == null) return null; const hit = b.find(([i]) => i === followIdx); return hit ? hit[1] : null; };
  const atEndBools = { at: null };

  /** Put the chat at a distance from its end (A or B), or at half its height (the old harness's rule). */
  const placeAt = async (bottom) => { await P(`(() => { const t = document.querySelector('.transcript'); t.scrollTop = Math.round(t.scrollHeight - t.clientHeight - ${bottom}); return true; })()`); await sleep(400); };
  const middle = async () => { await P(`(() => { const t = document.querySelector('.transcript'); t.scrollTop = Math.round(t.scrollHeight * 0.5); return true; })()`); await sleep(400); };

  let bA = null;
  let tryNo = 0;
  async function readerTry(blockName, width, pos) {
    tryNo++;
    if (bA == null) { await middle(); bA = (await P(`window.__rp.place()`)).bottom; results.bA = bA; results.bB = bA - B_NEARER; }
    else await placeAt(pos === "A" ? bA : bA - B_NEARER);
    const before = await P(`window.__rp.place()`);
    const b0 = await bools();
    if (followIdx == null && atEndBools.at) {
      // atBottom: true at the end before the first try, false once the chat was put at a place up the chat.
      const cand = atEndBools.at.filter(([i, v]) => v === true && b0?.find(([j]) => j === i)?.[1] === false).map(([i]) => i);
      results.followCandidates = cand;
      followIdx = cand[0] ?? null;
    }
    const mark = await P(`window.__rp.mark()`);
    await P(`(window.__rp.frames = [], window.__rp.on = true)`);
    const input = await drag();
    await sleep(1000);
    const at1s = await P(`window.__rp.drift()`);
    const clear = await P(`window.__rp.clear()`);
    await sleep(300);
    const settled = await P(`window.__rp.drift()`);
    await P(`(window.__rp.on = false)`);
    const b1 = await bools();
    const frames = await P(`window.__rp.frames`);
    const during = frames.filter((f) => f.t >= input.tPress && f.t <= input.tRelease + 16);
    const rds = during.map((f) => f.rd).filter((v) => v != null);
    const afterRel = frames.filter((f) => f.t >= input.tRelease);
    const r = {
      n: tryNo, block: blockName, width, pos, ms: input.tRelease - input.tPress,
      start: { ...before, following: following(b0), row: mark },
      movedDuringWorstPx: rds.length ? rds.reduce((a, v) => (Math.abs(v) > Math.abs(a) ? v : a), 0) : null,
      lostDuringFrames: during.filter((f) => f.rd == null).length, framesDuring: during.length,
      atReleasePx: afterRel[0]?.rd ?? null, at1sPx: at1s.driftPx, settledPx: settled.driftPx, sameElement: settled.sameElement,
      clear, end: { scrollTop: settled.scrollTop, bottom: settled.bottom, panelW: settled.panelW, chatW: settled.chatW, rowNowAtTop: settled.nowAtTop, following: following(b1) },
      panelDuring: during.length ? [Math.min(...during.map((f) => f.panelW)), Math.max(...during.map((f) => f.panelW))] : null,
      chatWDuring: during.length ? [Math.min(...during.map((f) => f.chatW)), Math.max(...during.map((f) => f.chatW))] : null,
      skippedMax: during.length ? Math.max(...during.map((f) => f.skip)) : 0,
      bools: { before: b0, after: b1 },
    };
    results.tries.push(r);
    log(`try ${r.n} ${blockName} ${width} ${pos}: start top ${before.scrollTop} bottom ${before.bottom} panel ${before.panelW} chat ${before.chatW} following ${r.start.following} row #${mark?.index} "${mark?.text?.slice(0, 30)}"`
      + ` | moved during ${r.movedDuringWorstPx} release ${r.atReleasePx} 1s ${r.at1sPx} settled ${r.settledPx} same ${r.sameElement} following after ${r.end.following}`);
    write();
    await sleep(600);
    return r;
  }

  /** Move the divider until the panel is `target` px wide, with the chat at its end. */
  async function setPanel(target) {
    await P(`(() => { const t = document.querySelector('.transcript'); t.scrollTop = t.scrollHeight; return true; })()`);
    await sleep(300);
    for (let attempt = 0; attempt < 3; attempt++) {
      const w = (await P(`window.__rp.place()`)).panelW;
      if (Math.abs(w - target) <= 2) break;
      const c = await handleCentre();
      const dx = w - target;
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: c.x, y: c.y, pointerType: "mouse" });
      await sleep(100);
      await mouse("mousePressed", c.x, c.y);
      for (let k = 1; k <= 12; k++) { await mouse("mouseMoved", c.x + (dx * k) / 12, c.y); await sleep(16); }
      await mouse("mouseReleased", c.x + dx, c.y);
      await until(async () => Math.abs((await P(`window.__rp.place()`)).panelW - target) <= 2, 5000, `panel at ${target}`).catch(() => {});
      await P(`window.__rp.clear()`);
      await sleep(600);
    }
    const w = (await P(`window.__rp.place()`)).panelW;
    log(`panel set to ${w} (asked ${target})`);
    return w;
  }

  /* ── 1. first ─────────────────────────────────────────────────────────────────────────────── */
  await showChat();
  results.defaultPanelW = (await P(`window.__rp.place()`)).panelW;
  atEndBools.at = await bools();
  results.atEndBools = atEndBools.at;
  for (let i = 0; i < FIRST; i++) for (const pos of ["A", "B"]) await readerTry("first", "default", pos);

  if (OLD) {
    /* ── 2. the parts run 51685158285 ran first ───────────────────────────────────────────────── */
    const card = `document.querySelector('.transcript-col > .pending-request:not([data-leaving])')`;
    /** divider-drag-live.mjs's permResize up to where that run stopped: in Full access no card came, so a
     *  fresh session was made and asked the same, and the part ended. With a card, it is answered as there. */
    async function permPart(when) {
      await showChat();
      await api.call("sessions.send", { id: chat.id, text: ASK });
      const r = { when };
      await until(async () => (await P(`!!${card}`)) || (await api.call("sessions.get", { id: chat.id })).status === "idle", 20_000, "card or turn end").catch(() => {});
      await sleep(300);
      r.card = await P(`!!${card}`);
      if (!r.card) {
        const fresh = (await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "default", title: "Lint check" })).session;
        await api.call("sessions.send", { id: fresh.id, text: ASK });
        await sleep(8000);
        r.fresh = { status: (await api.call("sessions.get", { id: fresh.id }).catch(() => null))?.status ?? null, requests: await P(`document.querySelectorAll('.pending-request').length`) };
        return r;
      }
      const allow = async () => {
        const at = await P(`(() => { const b = [...(${card}?.querySelectorAll('.permission-option') ?? [])].find((b) => b.getAttribute('aria-label') === 'Allow');
          if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
        if (!at) return null;
        await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
        await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", clickCount: 1 });
        await sleep(40);
        await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", clickCount: 1 });
        return true;
      };
      const resizing = main.eval(resizeExpr(50, 400));
      if (when === "during") { await sleep(700); r.clicked = await allow(); }
      await resizing;
      if (when === "catch-up") { await sleep(300); r.clicked = await allow(); }
      await sleep(1500);
      await P(`window.__rp.clear()`);
      await until(async () => (await api.call("sessions.get", { id: chat.id })).status === "idle", 20_000, "the turn ends").catch(() => {});
      return r;
    }
    const resizeExpr = (n, by) => `new Promise((res) => {
      const w = require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0];
      const b = w.getBounds(); const t0 = performance.now();
      const widths = [...Array.from({ length: ${n} }, (_, i) => b.width - 8 * (i + 1)), ...Array.from({ length: ${n} }, (_, i) => b.width - ${by} + 8 * (i + 1))];
      let k = 0;
      const step = () => { if (k >= widths.length) return res(true); w.setBounds({ ...b, width: widths[k] }); k++;
        setTimeout(step, Math.max(0, t0 + k * (1000 / 60) - performance.now())); };
      step();
    })`;
    const shot = async (name) => { const f = path.join(OUT, `${name}.png`); await app.screenshot(f).catch(() => {}); return path.basename(f); };
    /** divider-drag-live.mjs's shotDrag: held narrower and wider with a picture at each, released 300 px right of the press. */
    async function shotDrag(key) {
      const c = await handleCentre();
      const shots = [];
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: c.x, y: c.y, pointerType: "mouse" });
      await sleep(100);
      await mouse("mousePressed", c.x, c.y);
      for (let k = 1; k <= 20; k++) { await mouse("mouseMoved", c.x - 15 * k, c.y); await sleep(16); }
      await sleep(100); shots.push(await shot(`${key}-narrower`));
      for (let k = 1; k <= 40; k++) { await mouse("mouseMoved", c.x - 300 + 15 * k, c.y); await sleep(16); }
      await sleep(100); shots.push(await shot(`${key}-wider`));
      await mouse("mouseReleased", c.x + 300, c.y);
      await sleep(60); shots.push(await shot(`${key}-released`));
      await sleep(1500); shots.push(await shot(`${key}-settled`));
      return shots;
    }
    async function shotResize(key) {
      const shots = [];
      const resizing = main.eval(resizeExpr(50, 400));
      await sleep(600); shots.push(await shot(`${key}-resize-narrower`));
      await sleep(400); shots.push(await shot(`${key}-resize-widening`));
      await resizing;
      await sleep(60); shots.push(await shot(`${key}-resize-released`));
      await sleep(1500); shots.push(await shot(`${key}-resize-settled`));
      return shots;
    }
    async function againDrag() {
      await drag(); await sleep(250);
      const between = await P(`document.querySelectorAll('.transcript-col > [style*="content-visibility"]').length`);
      await drag();
      await P(`window.__rp.clear()`); await sleep(300);
      return { skippedBetween: between };
    }
    async function outsideDrag() {
      const c = await handleCentre();
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: c.x, y: c.y, pointerType: "mouse" });
      await sleep(100);
      await mouse("mousePressed", c.x, c.y);
      for (let k = 1; k <= 20; k++) { await mouse("mouseMoved", c.x - 12 * k, c.y); await sleep(16); }
      for (let k = 1; k <= 20; k++) { await mouse("mouseMoved", c.x - 240 + 12 * k, c.y + 40 * k); await sleep(16); }
      const outside = await P(`({ x: ${c.x}, y: innerHeight + 200 })`);
      await mouse("mouseMoved", outside.x, outside.y);
      await mouse("mouseReleased", outside.x, outside.y);
      await P(`window.__rp.clear()`); await sleep(300);
      return {};
    }
    const oldParts = [
      ["0-long-perm", () => permPart("during")],
      ["1-long-perm-catch", () => permPart("catch-up")],
      ["2-long-shots", async () => { await showChat(); const s = await shotDrag("2-long-shots"); await sleep(600); s.push(...await shotResize("2-long-shots")); return { shots: s }; }],
      ["3-long-up-shots", async () => { await showChat(); await middle(); const s = await shotDrag("3-long-up-shots"); await sleep(600); await middle(); s.push(...await shotResize("3-long-up-shots")); return { shots: s }; }],
      ["4-long-up-again", async () => { await showChat(); await middle(); return againDrag(); }],
      ["5-long-up-outside", async () => { await showChat(); await middle(); return outsideDrag(); }],
    ];
    for (const [key, fn] of oldParts) {
      const r = await fn();
      r.after = await P(`window.__rp.place()`);
      results.old[key] = r;
      log(`old part ${key}: ${js(r)}`);
      write();
    }
    await showChat();
    results.leftPanelW = (await P(`window.__rp.place()`)).panelW;
    // What the old harness's rule (half the chat's height) gives now: run 51685158285's start.
    await middle();
    results.middleAfterOld = await P(`window.__rp.place()`);
    log(`after the old parts: panel ${results.leftPanelW} (default ${results.defaultPanelW}); half height now ${js(results.middleAfterOld)}; A ${bA}, B ${bA - B_NEARER}`);

    /* ── 3. after ────────────────────────────────────────────────────────────────────────────── */
    const widths = { left: results.leftPanelW, default: results.defaultPanelW };
    let now = "left";
    for (let round = 0; round < ROUNDS; round++) {
      const order = round % 2 === 0 ? ["left", "default"] : ["default", "left"];
      for (const width of order) {
        if (width !== now) { await setPanel(widths[width]); now = width; }
        for (const pos of round % 2 === 0 ? ["A", "B"] : ["B", "A"]) await readerTry("after", width, pos);
      }
    }
  }
  await showChat();
  await app.screenshot(path.join(OUT, "end.png")).catch(() => {});
  results.ok = true;
} catch (e) {
  results.error = String(e?.stack ?? e);
  console.error("FAIL", e);
  process.exitCode = 1;
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  results.endedAt = new Date().toISOString();
  write();
  api?.close();
  await app.stop();
  server.close();
  fs.rmSync(scriptDir, { recursive: true, force: true });
}

/* ── The table over every launch ─────────────────────────────────────────────────────────────── */
function table(dir) {
  const runs = fs.readdirSync(dir).filter((d) => fs.existsSync(path.join(dir, d, "results.json"))).sort((a, b) => parseInt(a) - parseInt(b))
    .map((d) => ({ d, ...JSON.parse(fs.readFileSync(path.join(dir, d, "results.json"), "utf8")) }));
  const moved = (v) => v == null || Math.abs(v) > 2;
  console.log("launch | build | ok | panel default / left | A / B bottom | half height after the old parts (bottom, panel) | follow refs | error");
  for (const r of runs) console.log(`${r.d} | ${r.build} ${r.sha?.slice(0, 9) ?? ""} | ${!!r.ok} | ${r.defaultPanelW} / ${r.leftPanelW ?? "-"} | ${r.bA} / ${r.bB} | ${r.middleAfterOld ? `${r.middleAfterOld.bottom}, ${r.middleAfterOld.panelW}` : "-"} | ${js(r.followCandidates ?? null)} | ${r.error ? r.error.split("\n")[0] : ""}`);
  const groups = new Map();
  for (const r of runs) for (const t of r.tries) {
    const k = `${r.build} | ${t.block} | ${t.width} | ${t.pos}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push({ ...t, launch: r.d });
  }
  console.log("\nbuild | block | panel | place | tries | moved (settled > 2 px) | settled px, each | worst during px | at release px | panel px | start bottom | following before/after | other row element");
  for (const [k, ts] of [...groups].sort()) {
    console.log(`${k} | ${ts.length} | ${ts.filter((t) => moved(t.settledPx)).length} | ${ts.map((t) => t.settledPx).join(", ")} | ${ts.map((t) => t.movedDuringWorstPx).join(", ")} | ${ts.map((t) => t.atReleasePx).join(", ")}`
      + ` | ${[...new Set(ts.map((t) => t.start.panelW))].join(", ")} | ${[...new Set(ts.map((t) => t.start.bottom))].join(", ")} | ${ts.map((t) => `${t.start.following}/${t.end.following}`).join(" ")} | ${ts.filter((t) => !t.sameElement).length}`);
  }
  console.log("\nEvery try in order:");
  for (const r of runs) for (const t of r.tries) console.log(`${r.d} ${r.build} #${t.n} ${t.block} ${t.width} ${t.pos} top ${t.start.scrollTop} bottom ${t.start.bottom} panel ${t.start.panelW} chat ${t.start.chatW} row #${t.start.row?.index} "${(t.start.row?.text ?? "").slice(0, 24)}" -> during ${t.movedDuringWorstPx} release ${t.atReleasePx} 1s ${t.at1sPx} settled ${t.settledPx} same ${t.sameElement} following ${t.start.following}/${t.end.following} skipped ${t.skippedMax} panel ${js(t.panelDuring)} chat ${js(t.chatWDuring)}`);
}
