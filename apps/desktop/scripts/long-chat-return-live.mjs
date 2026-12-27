/**
 * Going back to a long chat a main pane kept behind another (width-skip.ts): its far rows are skipped
 * at the heights they had, and laid out a few a frame after. Every case is driven in the built app on
 * a scratch home with the scripted agent, and watched on every frame from the return until no row is
 * skipped any more.
 *
 *   pnpm build && LIVE_OUT_DIR=<dir> node apps/desktop/scripts/long-chat-return-live.mjs
 *
 * It fails when, on any of those frames, the reader's place is off by more than 1 px (the row that was
 * at the top of the view, at the same distance from the view's top, or the end for a reader at the
 * end), a row in the view is blank (skipped while on screen), or the chat's height is not the one it
 * left with, where nothing was added; and when rows are still skipped 8 s after the return. Leaving
 * again during the catch-up, and quick switches, also fail when a row two views or more from the view
 * is laid out on the first frame back: the whole chat was laid out at once.
 *
 * The cases: at the end and scrolled up; a reply still streaming while hidden, and one that finished
 * while hidden (at the end and scrolled up); the window narrowed, the sidebar folded and the side
 * panel hidden while it was hidden; Find open on leaving and Find opened during the catch-up (the
 * match must be in view, and every row laid out); text selected across rows on leaving, and copied
 * after; leaving again during the catch-up, and six quick switches; the reader scrolling, and a jump,
 * during the catch-up; a smooth jump clicked on the scroll track during the catch-up and before it
 * starts, near and far, up and down, which must land where the same jump lands with nothing to catch
 * up; a permission card waiting at the end; and a short chat, where nothing may be skipped at all.
 *
 * LIVE_PARTS=today runs it on a build from before the change: the places are checked the same, and
 * nothing being skipped is no failure there. Otherwise a long chat brought back with nothing skipped
 * fails. Rows go to results.json in LIVE_OUT_DIR.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-long-chat-return-live");
fs.mkdirSync(OUT, { recursive: true });
const PARTS = new Set((process.env.LIVE_PARTS ?? "").split(",").map((p) => p.trim()).filter(Boolean));
const TODAY = PARTS.has("today");
/**
 * A chat scrolled up and brought back with nothing else changed comes back 216 px further down, from the
 * first frame, on a build from before this change too (LIVE_PARTS=today, Dec 27): the scroller reports
 * a scroll that no script wrote, so it is the browser's or the layout's, not the skip's. Those cases
 * pass at that offset, or at none, as long as the place does not move while the rows catch up; any
 * other offset still fails. Remove this once the cause is fixed.
 */
const KNOWN_OFF = -216;
const js = JSON.stringify;
const results = { today: TODAY, platform: process.platform, cases: [] };
const write = () => fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));

/* ── The chats ── */
const LOREM = "Shipping a new build today. The release notes cover the sync fixes, the faster search and a cleaner settings page; the migration runs on first launch and takes a few seconds on a big library. Thread below with the numbers and a short clip of the new onboarding.".split(" ");
const words = (n, seed) => Array.from({ length: n }, (_, i) => LOREM[(i * 7 + seed) % LOREM.length]).join(" ");
const CODE = Array.from({ length: 14 }, (_, i) => `  const step${i} = await load(items[${i}], { retries: ${i % 3}, timeoutMs: ${1000 + i * 250} });`).join("\n");
const TABLE = ["| Build | Cold start | Warm start | Memory |", "|---|---|---|---|", ...Array.from({ length: 6 }, (_, i) => `| 1.${i}.0 | ${900 - i * 40} ms | ${300 - i * 9} ms | ${410 + i * 12} MB |`)].join("\n");
const block = (i) => `## Part ${i + 1}: the loader\n\n${words(80, i)}. ${words(60, i + 3)}.\n\n\`\`\`ts\nexport async function run${i}(items: Item[]) {\n${CODE}\n}\n\`\`\`\n\n${TABLE}\n\n${words(50, i + 5)}.`;
const steps = (n, end) => [...Array.from({ length: n }, (_, i) => [
  { kind: "text", text: block(i) },
  { kind: "tool", name: "Bash", input: { command: `pnpm vitest run src/loader-${i}.test.ts` }, result: Array.from({ length: 12 }, (_, k) => ` ✓ loader ${i}.${k} (${k * 3} ms)`).join("\n") },
  { kind: "tool", name: "Read", input: { file_path: `/work/app/src/loader-${i}.ts` }, result: CODE },
]).flat(), { kind: "text", text: `Done. ${end}` }];
const paced = (n, seed, end, paceMs) => [{ kind: "text", text: `${words(n, seed)}. ${end}`, paceMs }];
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-long-chat-return-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
// The fake agent takes the first entry whose trigger the message holds, so no trigger is inside another.
fs.writeFileSync(scriptFile, js([
  { on: "LONGCHAT", emit: steps(120, "Marker longend.") },
  { on: "SHORTCHAT", emit: steps(1, "Marker shortend.") },
  { on: "STREAMSLOW", emit: paced(500, 1, "Marker slowend.", 15) },
  { on: "STREAMQUICK", emit: paced(60, 2, "Marker quickend.", 10) },
  { on: "ASKFIRST", emit: [{ kind: "tool", name: "Bash", input: { command: "echo asked" }, needsPermission: true, asksInFullAccess: true, result: "asked" }, { kind: "text", text: "Marker askend." }] },
]));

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

const WIN = `require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]`;
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/**
 * In the window. `keep()` takes the reader's place in the chat on screen: the row at the top of the view
 * and how far below the view's top it is, or the end. `watch()` then reads, after every frame is drawn,
 * where that place is, the chat's height, how many rows are skipped, and whether a row in the view is
 * blank, until no row has been skipped for 400 ms (or 8 s).
 */
const PROBE = `(() => {
  if (window.__lcr) return true;
  const st = window.__lcr = {};
  st.shown = (sel) => [...document.querySelectorAll(sel)].find((e) => !e.closest('.pane-slot[hidden]') && e.getBoundingClientRect().width > 0) ?? null;
  st.isChat = (t, trigger, end) => [...(t.querySelector('.transcript-col')?.children ?? [])].slice(-4).some((r) => { const x = r.textContent ?? ''; return x.includes(trigger) || x.includes(end); });
  st.keep = (atEnd = null) => {
    const t = st.shown('.transcript'), v = t.getBoundingClientRect();
    const rows = [...t.querySelector('.transcript-col').children];
    const end = Math.round(t.scrollHeight - t.scrollTop - t.clientHeight);
    const row = rows.find((r) => r.getBoundingClientRect().bottom > v.top + 1);
    // A reply streaming in can be a few pixels past a reader who is at the end: the case says which it is.
    st.t = t; st.row = row; st.atEnd = atEnd ?? end <= 1; st.pause = false; st.fresh = false; st.stale = null; st.kept = null; st.before = null; st.shift = null;
    // Every offset written to the chat, and every scroll it reports, from here: where a place went.
    st.writes = [];
    if (!t.__spied) {
      t.__spied = true;
      const own = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
      const note = (how, v) => st.writes.push({ how, v: Math.round(v), was: Math.round(own.get.call(t)), at: performance.now(), stack: new Error().stack.split('\\n').slice(2, 6).map((l) => l.trim()).join(' < ') });
      Object.defineProperty(t, 'scrollTop', { get() { return own.get.call(this); }, set(v) { note('scrollTop', v); own.set.call(this, v); }, configurable: true });
      for (const m of ['scrollTo', 'scrollBy']) { const f = t[m]; t[m] = function (...a) { note(m, typeof a[0] === 'object' ? a[0]?.top ?? NaN : a[1]); return f.apply(this, a); }; }
      t.addEventListener('scroll', () => st.writes.push({ how: 'scroll event', v: Math.round(own.get.call(t)) }), { passive: true });
    }
    const pad = getComputedStyle(t);
    st.place = { atEnd: st.atEnd, at: row.getBoundingClientRect().top - v.top, height: t.scrollHeight, rows: rows.length, top: Math.round(t.scrollTop),
      viewTop: Math.round(v.top), viewHeight: t.clientHeight, pad: pad.paddingTop + ' ' + pad.paddingBottom,
      ticks: [...(t.closest('.transcript-wrap')?.parentElement?.querySelectorAll('.track-tick') ?? [])].map((k) => k.style.top) };
    return st.place;
  };
  st.read = () => {
    const t = st.t;
    if (!t || t.closest('.pane-slot[hidden]') || !t.clientWidth) return null;
    const v = t.getBoundingClientRect();
    let skipped = 0, skippedInView = 0, blank = 0, farLaidOut = 0;
    for (const r of t.querySelector('.transcript-col').children) {
      const marked = r.style.contentVisibility === 'auto';
      if (marked) skipped++;
      const b = r.getBoundingClientRect();
      if (!marked && (b.bottom < v.top - 2 * v.height || b.top > v.bottom + 2 * v.height)) farLaidOut++;
      if (b.bottom <= v.top || b.top >= v.bottom || b.height === 0) continue;
      if (marked) skippedInView++;
      const inner = r.firstElementChild ?? r;
      if (!inner.checkVisibility({ contentVisibilityAuto: true })) blank++;
    }
    const pad = getComputedStyle(t);
    return { paused: st.pause, top: Math.round(t.scrollTop), viewTop: Math.round(v.top), viewHeight: t.clientHeight, pad: pad.paddingTop + ' ' + pad.paddingBottom, off: st.atEnd ? Math.round(t.scrollHeight - t.scrollTop - t.clientHeight) : st.row.isConnected ? +(st.row.getBoundingClientRect().top - v.top - st.place.at).toFixed(2) : null,
      height: t.scrollHeight, skipped, skippedInView, blank, farLaidOut };
  };
  st.layout = () => { const col = st.t.querySelector('.transcript-col'), top = col.getBoundingClientRect().top;
    return [...col.children].map((row) => { const b = row.getBoundingClientRect(); return { row, top: b.top - top, height: b.height, skipped: row.style.contentVisibility === 'auto' }; }); };
  const margins = (e) => { if (!e) return null; const c = getComputedStyle(e); return [c.marginTop, c.marginBottom, c.paddingTop, c.paddingBottom, c.display].join(' '); };
  const describe = (now, was) => ({ cls: now.row.className, tag: now.row.tagName, height: now.height, wasHeight: was.height, wasSkipped: was.skipped, own: margins(now.row),
    first: margins(now.row.firstElementChild), last: margins(now.row.lastElementChild), children: now.row.children.length, html: now.row.outerHTML.replace(/>[^<]+</g, '><').slice(0, 300) });
  st.watch = (limitMs = 8000) => new Promise((resolve) => {
    const frames = [], ch = new MessageChannel(), t0 = performance.now();
    let clearSince = null;
    ch.port1.onmessage = () => {
      const now = performance.now() - t0;
      // A move the check made itself, landed between a frame and this read: what it shows is not drawn yet.
      if (st.fresh) { st.fresh = false; requestAnimationFrame(() => ch.port2.postMessage(0)); return; }
      const r = st.read();
      if (r) {
        frames.push({ ms: Math.round(now), ...r });
        // The heights rows were skipped at, against the heights they have once laid out.
        if (r.skipped && !st.kept) st.kept = new Map([...st.t.querySelector('.transcript-col').children].filter((row) => row.style.contentVisibility === 'auto')
          .map((row) => [row, parseFloat(row.style.containIntrinsicBlockSize.replace('auto', ''))]));
        if (r.skipped && !st.before) st.before = st.layout();
        if (r.skipped === 0) { if (clearSince === null) clearSince = now; } else clearSince = null;
      }
      if (now > limitMs || (clearSince !== null && now - clearSince > 400 && frames.length > 3)) {
        const rows = [...st.t.querySelector('.transcript-col').children];
        st.stale = [...(st.kept ?? [])].filter(([row, h]) => Math.abs(row.getBoundingClientRect().height - h) > 0.5)
          .map(([row, h]) => ({ i: rows.indexOf(row), cls: row.className, kept: h, real: row.getBoundingClientRect().height }));
        st.kept = null;
        // Where the chat's height went: each row's top in the column while rows were skipped, against once all are laid out.
        if (st.before) {
          const after = st.layout(), before = st.before;
          st.shift = [];
          for (let i = 1; i < after.length; i++) {
            const a = before.find((b) => b.row === after[i].row), p = before.find((b) => b.row === after[i - 1].row);
            if (!a || !p) continue;
            const gap = (a.top - p.top) - (after[i].top - after[i - 1].top);
            if (Math.abs(gap) > 0.5) st.shift.push({ i: i - 1, gap, prev: describe(after[i - 1], p), next: describe(after[i], a) });
          }
          st.before = null;
        }
        return resolve(frames);
      }
      requestAnimationFrame(() => ch.port2.postMessage(0));
    };
    requestAnimationFrame(() => ch.port2.postMessage(0));
  });
  /**
   * A jump on the scroll track: the scroller's offset and how many rows are skipped after every frame,
   * from now until a click has moved the view and it has stood still for 600 ms with no row skipped.
   * shownFor(ms) resolves that long after the first frame the chat is on screen.
   */
  st.glide = (limitMs = 10000) => new Promise((resolve) => {
    const frames = [], ch = new MessageChannel(), t0 = st.t0 = performance.now();
    st.click = null; st.firstShown = null;
    const onClick = () => { st.click = Math.round(performance.now() - t0); };
    document.addEventListener('click', onClick, true);
    let last = null, still = null;
    ch.port1.onmessage = () => {
      const now = performance.now() - t0, t = st.t;
      if (t && !t.closest('.pane-slot[hidden]') && t.clientWidth > 0) {
        st.firstShown ??= Math.round(now);
        let skipped = 0;
        for (const r of t.querySelector('.transcript-col').children) if (r.style.contentVisibility === 'auto') skipped++;
        const top = t.scrollTop;
        frames.push({ ms: Math.round(now), top: +top.toFixed(1), skipped });
        if (st.click !== null) { still = last !== null && Math.abs(top - last) < 0.5 ? still ?? now : null; last = top; }
      }
      if (now > limitMs || (still !== null && now - still > 600 && frames.at(-1).skipped === 0)) {
        document.removeEventListener('click', onClick, true);
        return resolve({ frames, click: st.click, firstShown: st.firstShown, writes: st.writes.filter((w) => w.at >= t0).map(({ at, ...w }) => ({ ...w, ms: Math.round(at - t0) })) });
      }
      requestAnimationFrame(() => ch.port2.postMessage(0));
    };
    requestAnimationFrame(() => ch.port2.postMessage(0));
  });
  st.shownFor = (ms) => new Promise((resolve) => {
    const wait = () => st.firstShown === null ? setTimeout(wait, 2) : setTimeout(resolve, Math.max(0, st.firstShown + ms - (performance.now() - st.t0)), true);
    wait();
  });
  return true;
})()`;

const app = await launchLiveApp({
  name: "long-chat-return", inspect: true, timeoutMs: 60_000,
  env: { REALM_HTML_MENUS: "1", REALM_LIVE_SCRATCH: "1", REALM_FAKE_SCRIPT: scriptFile },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
let api = null;
let failed = false;
try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`(() => { ${WIN}.setSize(1600, 1000); return true; })()`);
  await setupLiveSpace(page, "Realm");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];
  const chats = {};
  for (const [name, trigger, end] of [["long", "LONGCHAT", "Marker longend."], ["short", "SHORTCHAT", "Marker shortend."]]) {
    const made = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title: `Loader work ${name}` });
    chats[name] = { name, trigger, end, id: made.session.id, itemId: made.itemId };
  }
  for (const s of await api.call("sessions.list", { spaceId: space.id })) if (s.agentKind !== "fake") await api.call("sessions.delete", { id: s.id });
  await until(() => page.eval(`!!${STORE} && !document.querySelector('.onboarding-ready-shell')`), 30_000, "the normal shell");
  await page.eval(PROBE);
  const status = async (id) => (await api.call("sessions.list", { spaceId: space.id })).find((s) => s.id === id)?.status ?? null;
  const open = (chat) => page.eval(`(async () => { await ${STORE}.getState().openItem(${js(chat.itemId)}); return true; })()`);
  const store = (call) => page.eval(`(async () => { await ${STORE}.getState().${call}; return true; })()`);
  const send = async (chat, text) => { await api.call("sessions.send", { id: chat.id, text }); };
  for (const chat of [chats.short, chats.long]) {
    await open(chat);
    await send(chat, chat.trigger);
    await until(async () => (await status(chat.id)) === "idle"
      && (await page.eval(`(() => { const t = window.__lcr.shown('.transcript'); return !!t && window.__lcr.isChat(t, ${js(chat.trigger)}, ${js(chat.end)}); })()`)), 240_000, `the ${chat.name} chat drawn`);
    await sleep(800);
  }
  // A side panel beside the long chat, for the case that hides it while the chat is hidden.
  await page.eval(`(async () => { await ${STORE}.getState().newBrowser(null, { sessionId: ${js(chats.long.id)} }); return true; })()`).catch(() => {});
  await sleep(1500);
  await open(chats.long);
  await sleep(1500);
  results.rows = await page.eval(`window.__lcr.shown('.transcript-col').children.length`);
  results.sidePanel = await page.eval(`!![...document.querySelectorAll('.panel[data-tabbed]')].find((p) => p.getBoundingClientRect().width > 0)`);
  console.log(`long chat: ${results.rows} rows, side panel ${results.sidePanel}`);

  const scrollLong = async (where) => {
    await page.eval(`(() => { const t = window.__lcr.shown('.transcript');
      t.scrollTop = ${where === "end" ? "t.scrollHeight" : `Math.round((t.scrollHeight - t.clientHeight) * ${where})`};
      return true; })()`);
    await sleep(500);
  };
  /** The reader moves the view: the place check pauses until `retake` takes the place again. */
  const pause = () => page.eval(`(window.__lcr.pause = true, window.__lcr.fresh = true)`);
  const retake = async () => { await sleep(250); await page.eval(`(() => { window.__lcr.keep(); return true; })()`); };
  const wheel = async (deltaY) => {
    const at = await page.eval(`(() => { const r = window.__lcr.shown('.transcript').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: at.x, y: at.y, deltaX: 0, deltaY, pointerType: "mouse" });
  };

  /**
   * One case: the place in long kept, long left for short, `meanwhile` run while long is hidden, and
   * long opened again under watch. `during` runs part way into the catch-up; a step that moves the
   * reader pauses the place check, and takes the place again once it has moved. `added`: the height may
   * change (rows came, or the width changed).
   */
  async function backToLong(name, { meanwhile, during, added = false, expectSkip = true, end = null, knownOff = null, allSkipped = false, check } = {}) {
    // The place once it holds still: a row the chat lays out again after a scroll can still move under it.
    let place = await page.eval(`window.__lcr.keep(${js(end)})`);
    for (let n = 0; n < 6; n++) {
      await sleep(400);
      const now = await page.eval(`window.__lcr.read()`);
      if (Math.abs(now.off ?? 1e9) <= 1 && now.height === place.height) break;
      place = await page.eval(`window.__lcr.keep(${js(end)})`);
    }
    await open(chats.short);
    await sleep(400);
    if (meanwhile) await meanwhile();
    const watching = page.eval(`(async () => { const w = window.__lcr.watch(); await ${STORE}.getState().openItem(${js(chats.long.itemId)}); return await w; })()`);
    if (during) await during();
    const frames = await watching;
    const writes = await page.eval(`window.__lcr.writes.slice(0, 30)`);
    const stale = await page.eval(`window.__lcr.stale ?? []`);
    const shift = await page.eval(`window.__lcr.shift ?? []`);
    const after = await page.eval(`({ ...window.__lcr.read(), ticks: [...(window.__lcr.t.closest('.transcript-wrap')?.parentElement?.querySelectorAll('.track-tick') ?? [])].map((k) => k.style.top) })`);
    const why = [];
    const watched = frames.filter((f) => !f.paused);
    const off = watched.filter((f) => f.off === null || (Math.abs(f.off) > 1 && !(knownOff !== null && Math.abs(f.off - knownOff) <= 1)));
    if (off.length) why.push(`place off on ${off.length} of ${watched.length} frames, first ${js(off[0])}`);
    // Even at an offset that is known, the place must not move while the rows catch up.
    const offsets = new Set(watched.map((f) => Math.round(f.off ?? 1e9)));
    if (knownOff !== null && offsets.size > 1) why.push(`place moved during the return: ${js([...offsets])}`);
    const blank = frames.filter((f) => f.blank > 0);
    if (blank.length) why.push(`a row in view blank on ${blank.length} frames, first ${js(blank[0])}`);
    if (!added) {
      const wrongHeight = frames.filter((f) => Math.abs(f.height - place.height) > 1);
      if (wrongHeight.length) why.push(`height ${wrongHeight[0].height} against ${place.height} on ${wrongHeight.length} frames`);
      if (js(after.ticks) !== js(place.ticks)) why.push(`scroll track ticks moved: ${js(after.ticks.slice(0, 4))} against ${js(place.ticks.slice(0, 4))}`);
    }
    const last = frames.at(-1);
    if (!last || last.skipped > 0) why.push(`rows still skipped at the end: ${last?.skipped}`);
    const firstSkipped = frames[0]?.skipped ?? 0;
    if (expectSkip && !TODAY && firstSkipped === 0) why.push("nothing skipped on return");
    // Rows two views or more away that are laid out on the first frame back were laid out all at once: the
    // whole chat, as the catch-up only starts after that frame. Counted, so it does not depend on the runner's speed.
    if (allSkipped && !TODAY && frames[0]?.farLaidOut) why.push(`${frames[0].farLaidOut} far rows laid out on return`);
    if (check) why.push(...(await check()));
    const lastSkip = frames.findLastIndex((f) => f.skipped > 0);
    const row = { name, ok: why.length === 0, why, atEnd: place.atEnd, place: { top: place.top, viewTop: place.viewTop, viewHeight: place.viewHeight, pad: place.pad }, frames: frames.length, firstSkipped, farLaidOut: frames[0]?.farLaidOut,
      knownOff, caughtUpMs: lastSkip >= 0 ? frames[lastSkip + 1]?.ms ?? null : 0, worstOff: Math.max(0, ...watched.map((f) => Math.abs(f.off ?? 1e9))), height: place.height, framesSample: frames.slice(0, 3), stale, shift, ...(why.length ? { writes } : {}) };
    results.cases.push(row);
    write();
    console.log(`${row.ok ? "ok  " : "FAIL"} ${name}: skipped ${firstSkipped} on return, ${row.farLaidOut} far rows laid out, caught up at ${row.caughtUpMs} ms, worst off ${row.worstOff}${why.length ? `: ${why.join("; ")}` : ""}`);
    if (!row.ok) failed = true;
    for (const s of shift) console.log(`     row ${s.i} to ${s.i + 1}: ${s.gap} px more while skipped; ${js(s.prev)}; next ${js(s.next)}`);
    await sleep(300);
  }

  // 1. At the end, and scrolled up.
  await scrollLong("end");
  await backToLong("end");
  await scrollLong(0.4);
  await backToLong("scrolled up", { knownOff: KNOWN_OFF });
  await backToLong("scrolled up, again", { knownOff: KNOWN_OFF });

  // 2. A reply streaming while hidden, and one that finished while hidden.
  await scrollLong("end");
  await send(chats.long, "STREAMSLOW one");
  await sleep(1000);
  await backToLong("streaming, at the end", { added: true, end: true, meanwhile: () => sleep(2000) });
  await until(async () => (await status(chats.long.id)) === "idle", 60_000, "the slow reply done");
  await sleep(500);
  await send(chats.long, "STREAMSLOW two");
  await sleep(800);
  await scrollLong(0.4);
  await backToLong("streaming, scrolled up", { added: true, knownOff: KNOWN_OFF, meanwhile: () => sleep(2000) });
  await until(async () => (await status(chats.long.id)) === "idle", 60_000, "the slow reply done");
  await scrollLong("end");
  await send(chats.long, "STREAMQUICK one");
  await backToLong("finished while hidden, at the end", { added: true, end: true, meanwhile: () => until(async () => (await status(chats.long.id)) === "idle", 30_000, "the quick reply done") });
  await scrollLong(0.4);
  await send(chats.long, "STREAMQUICK two");
  await sleep(300);
  await scrollLong(0.4);
  await backToLong("finished while hidden, scrolled up", { added: true, knownOff: KNOWN_OFF, meanwhile: () => until(async () => (await status(chats.long.id)) === "idle", 30_000, "the quick reply done") });

  // 3. The pane's width changed while hidden.
  const width = (w) => main.eval(`(() => { ${WIN}.setSize(${w}, 1000); return true; })()`);
  await scrollLong(0.4);
  await backToLong("window narrowed, scrolled up", { added: true, meanwhile: async () => { await width(1300); await sleep(600); } });
  await scrollLong("end");
  await backToLong("window widened, at the end", { added: true, meanwhile: async () => { await width(1600); await sleep(600); } });
  await scrollLong(0.4);
  await backToLong("sidebar folded, scrolled up", { added: true, meanwhile: async () => { await store("toggleSidebar()"); await sleep(800); } });
  await store("toggleSidebar()");
  await sleep(800);
  if (results.sidePanel) {
    await scrollLong(0.4);
    await backToLong("side panel hidden, scrolled up", { added: true, meanwhile: async () => { await store("toggleSidePanes()"); await sleep(800); } });
    await store("toggleSidePanes()");
    await sleep(800);
  }

  // 4. Find, and a selection across rows.
  const press = async (key) => {
    const mod = process.platform === "darwin" ? 4 : 2;
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code: `Key${key.toUpperCase()}`, modifiers: mod, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key, code: `Key${key.toUpperCase()}`, modifiers: mod, windowsVirtualKeyCode: key.toUpperCase().charCodeAt(0) });
  };
  const findBar = (query) => async () => {
    await page.eval(`(() => { window.__lcr.shown('.composer textarea, .composer [contenteditable]')?.focus(); return true; })()`);
    await press("f");
    await until(() => page.eval(`!!window.__lcr.shown('.find-bar input')`), 5_000, "the find bar");
    await page.eval(`(() => { window.__lcr.shown('.find-bar input').select(); return true; })()`);
    await page.send("Input.insertText", { text: query });
  };
  const closeFind = () => page.eval(`(() => { const f = window.__lcr.shown('.find-bar input'); f?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
  /** The current match: in the view, with every row laid out. */
  const matchInView = async () => {
    const m = await page.eval(`(() => { const cur = CSS.highlights.get('realm-find-current'); const r = cur && [...cur][0]?.getBoundingClientRect();
      const v = window.__lcr.t.getBoundingClientRect(); const s = window.__lcr.read();
      return { match: !!r, inView: !!r && r.top >= v.top && r.bottom <= v.bottom, skipped: s.skipped }; })()`);
    return m.match && m.inView && m.skipped === 0 ? [] : [`find: ${js(m)}`];
  };
  await scrollLong(0.4);
  await findBar("the loader")();
  await sleep(800);
  await backToLong("find open on leaving", { expectSkip: false, check: matchInView });
  await closeFind();
  await sleep(400);
  await scrollLong(0.4);
  // Find draws every row of a long run while it looks, so the height may change.
  await backToLong("find opened during the catch-up", { added: true, during: async () => {
    await sleep(120);
    await pause();
    await findBar("the loader")();
    await sleep(500);
    await retake();
  }, check: matchInView });
  await closeFind();
  await sleep(400);
  await scrollLong(0.4);
  const selected = await page.eval(`(() => { const t = window.__lcr.shown('.transcript'), v = t.getBoundingClientRect();
    const rows = [...t.querySelector('.transcript-col').children].filter((r) => { const b = r.getBoundingClientRect(); return b.top > v.top && b.bottom < v.bottom; });
    const range = document.createRange(); range.setStartBefore(rows[0]); range.setEndAfter(rows[Math.min(2, rows.length - 1)]);
    getSelection().removeAllRanges(); getSelection().addRange(range); return getSelection().toString(); })()`);
  await backToLong("text selected on leaving", { expectSkip: false, check: async () => {
    const now = await page.eval(`getSelection().toString()`);
    await main.eval(`(require("electron").clipboard.writeText(""), true)`);
    await page.eval(`(document.execCommand('copy'), true)`);
    const copied = await main.eval(`require("electron").clipboard.readText()`);
    return [...(now === selected ? [] : ["the selection changed"]), ...(copied.replace(/\s+/g, " ").trim() === selected.replace(/\s+/g, " ").trim() ? [] : [`copied ${copied.length} chars against ${selected.length}`])];
  } });
  await page.eval(`(getSelection().removeAllRanges(), true)`);

  // 5. Leaving again during the catch-up, and quick switches.
  await scrollLong(0.4);
  await backToLong("left again during the catch-up", { allSkipped: true, meanwhile: async () => {
    await open(chats.long);
    await sleep(350);
    await open(chats.short);
    await sleep(200);
  } });
  await backToLong("quick switches", { allSkipped: true, meanwhile: async () => {
    for (let i = 0; i < 6; i++) { await open(chats.long); await sleep(60); await open(chats.short); await sleep(60); }
  } });

  // 6. The reader scrolls, or jumps, during the catch-up: their new place is kept from then on.
  await scrollLong(0.4);
  await backToLong("reader scrolls during the catch-up", { during: async () => {
    await sleep(300);
    await pause();
    await wheel(-900);
    await retake();
  } });
  await scrollLong(0.4);
  await backToLong("a jump during the catch-up", { during: async () => {
    await sleep(300);
    // Written at once, as a jump to a message is.
    await page.eval(`(() => { const st = window.__lcr; st.pause = st.fresh = true; st.t.scrollTo({ top: Math.round(st.t.scrollHeight * 0.15), behavior: 'instant' }); return true; })()`);
    await retake();
  } });

  // 7. A smooth jump on the scroll track, clicked while the rows catch up and in the 200 ms before they
  // start: it lands where the same jump lands in the same chat with nothing to catch up. The catch-up
  // writes the scroller's offset as it goes, and a write could stop the glide short.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  results.reducedMotion = await page.eval(`matchMedia('(prefers-reduced-motion: reduce)').matches`);
  const mouseTo = async (at, click = false) => {
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
    if (click) for (const type of ["mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 });
  };
  const clickTick = async (i) => mouseTo(await page.eval(`(() => { const t = window.__lcr.t;
    const line = t.closest('.transcript-wrap').parentElement.querySelectorAll('.scroll-track .track-line')[${i}].getBoundingClientRect();
    return { x: Math.round(line.left + 3), y: Math.round(line.top + line.height / 2) }; })()`), true);
  const away = async () => mouseTo(await page.eval(`(() => { const r = window.__lcr.shown('.transcript').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`));
  /** The reader put at `top` (an expression of `off(i)`, a prompt row's offset, and `view`), and the place kept once it holds. */
  const startAt = async (top) => {
    await until(() => page.eval(`(() => { const t = window.__lcr.shown('.transcript'); return !!t && ![...t.querySelector('.transcript-col').children].some((r) => r.style.contentVisibility === 'auto'); })()`), 10_000, "every row laid out");
    const at = await page.eval(`(() => { const t = window.__lcr.shown('.transcript'), v = t.getBoundingClientRect(), view = t.clientHeight;
      const rows = [...t.querySelectorAll('.msg-user-row')], off = (i) => rows[i].getBoundingClientRect().top - v.top + t.scrollTop;
      t.scrollTop = Math.round(${top}); return t.scrollTop; })()`);
    await sleep(600);
    await page.eval(`(() => { window.__lcr.keep(); return true; })()`);
    return at;
  };
  /** Where prompt row `i` stands below the view's top once the view has stood still. */
  const landed = (i) => page.eval(`(() => { const t = window.__lcr.t; return +(t.querySelectorAll('.msg-user-row')[${i}].getBoundingClientRect().top - t.getBoundingClientRect().top).toFixed(1); })()`);
  /** The frames of one jump: whether it glided, and what the catch-up did during the glide. */
  const glided = ({ frames, click, firstShown, writes }) => {
    const before = frames.filter((f) => f.ms < click).at(-1) ?? frames[0], end = frames.at(-1);
    const after = frames.filter((f) => f.ms >= click);
    const from = after.findIndex((f) => Math.abs(f.top - before.top) > 0.5);
    const to = after.findIndex((f) => Math.abs(f.top - end.top) <= 0.5);
    const glide = from >= 0 && to >= from ? after.slice(from, to + 1) : [];
    const between = glide.filter((f) => Math.abs(f.top - before.top) > 0.5 && Math.abs(f.top - end.top) > 0.5);
    const startMs = glide[0]?.ms ?? null, endMs = glide.at(-1)?.ms ?? null;
    const steps = glide.filter((f, k) => k > 0 && f.skipped < glide[k - 1].skipped).length;
    const written = writes.filter((w) => w.how === "scrollTop" && startMs !== null && w.ms > startMs - 17 && w.ms <= endMs);
    return { click, clickAfterShown: firstShown === null ? null : click - firstShown, from: before.top, to: end.top, glideMs: startMs === null ? 0 : endMs - startMs,
      midFrames: between.length, skippedFrames: glide.filter((f) => f.skipped > 0).length, catchUpSteps: steps, writes: written.length, writeSample: written.slice(0, 3),
      tops: glide.map((f) => f.top), afterClick: writes.filter((w) => w.ms >= click).slice(0, 12) };
  };
  const ticks = await page.eval(`window.__lcr.t.closest('.transcript-wrap').parentElement.querySelectorAll('.scroll-track .track-tick').length`);
  const promptRows = await page.eval(`window.__lcr.shown('.transcript').querySelectorAll('.msg-user-row').length`);
  const trackRight = ticks >= 2 && ticks === promptRows;
  if (!trackRight) {
    results.cases.push({ name: "smooth jumps", ok: false, why: [`the scroll track has ${ticks} ticks for ${promptRows} prompts`] });
    console.log(`FAIL smooth jumps: the scroll track has ${ticks} ticks for ${promptRows} prompts`);
    failed = true;
  }
  async function smoothJump(name, { top, tick, clickAt }) {
    if (!trackRight) return;
    // With nothing to catch up: what the jump should do.
    await startAt(top);
    const control = page.eval(`window.__lcr.glide()`);
    await sleep(100);
    await clickTick(tick);
    const without = glided(await control);
    const expected = await landed(tick);
    await away();
    // The same jump after going back to the chat.
    await startAt(top);
    await open(chats.short);
    await sleep(400);
    const watching = page.eval(`(async () => { const g = window.__lcr.glide(); await ${STORE}.getState().openItem(${js(chats.long.itemId)}); return await g; })()`);
    await page.eval(`window.__lcr.shownFor(${clickAt})`);
    await clickTick(tick);
    const raw = await watching;
    const withCatchUp = glided(raw);
    const actual = await landed(tick);
    await away();
    const why = [];
    if (Math.abs(actual - expected) > 1) why.push(`landed ${actual} px below the view's top against ${expected} with nothing to catch up`);
    if (without.midFrames < 3) why.push(`the jump with nothing to catch up did not glide (${without.midFrames} frames on the way)`);
    if (withCatchUp.midFrames < 3) why.push(`the jump did not glide (${withCatchUp.midFrames} frames on the way)`);
    if (!TODAY && !withCatchUp.skippedFrames) why.push("no row was skipped during the glide: it did not overlap the catch-up");
    if (!TODAY && clickAt < 200 && withCatchUp.clickAfterShown >= 200) why.push(`clicked ${withCatchUp.clickAfterShown} ms after the chat showed, not before the catch-up`);
    if (raw.frames.at(-1)?.skipped) why.push(`rows still skipped at the end: ${raw.frames.at(-1).skipped}`);
    const row = { name, ok: why.length === 0, why, expected, actual, tick, without, withCatchUp };
    results.cases.push(row);
    write();
    console.log(`${row.ok ? "ok  " : "FAIL"} ${name}: landed ${actual} against ${expected}, ${withCatchUp.from} to ${withCatchUp.to} in ${withCatchUp.glideMs} ms (${withCatchUp.midFrames} frames on the way, `
      + `${without.midFrames} with nothing to catch up), clicked ${withCatchUp.clickAfterShown} ms after showing, ${withCatchUp.skippedFrames} glide frames with rows skipped, `
      + `${withCatchUp.catchUpSteps} catch-up steps and ${withCatchUp.writes} offset writes during the glide${why.length ? `: ${why.join("; ")}` : ""}`);
    if (!row.ok) failed = true;
    await sleep(300);
  }
  const far = "(t.scrollHeight - view) * 0.4";
  await smoothJump("smooth jump far up, during the catch-up", { top: far, tick: 0, clickAt: 350 });
  await smoothJump("smooth jump far down, during the catch-up", { top: far, tick: 1, clickAt: 350 });
  await smoothJump("smooth jump near up, during the catch-up", { top: "off(1) + 1.5 * view", tick: 1, clickAt: 350 });
  await smoothJump("smooth jump near down, during the catch-up", { top: "off(1) - 2.5 * view", tick: 1, clickAt: 350 });
  await smoothJump("smooth jump far up, before the catch-up", { top: far, tick: 0, clickAt: 0 });
  await smoothJump("smooth jump near down, before the catch-up", { top: "off(1) - 2.5 * view", tick: 1, clickAt: 0 });

  // 8. A permission card waiting at the end.
  await scrollLong("end");
  await send(chats.long, "ASKFIRST");
  await until(() => page.eval(`!!window.__lcr.shown('.transcript-col .permission-card')`), 30_000, "the permission card").catch(() => {});
  await sleep(800);
  await scrollLong("end");
  await backToLong("permission card at the end", { added: true, check: async () => {
    const shown = await page.eval(`(() => { const c = window.__lcr.shown('.transcript-col .permission-card'); if (!c) return null;
      const r = c.getBoundingClientRect(), v = window.__lcr.t.getBoundingClientRect(); return r.bottom > v.top && r.top < v.bottom; })()`);
    return shown === false ? ["the permission card is out of view"] : [];
  } });

  // 9. A short chat: nothing skipped, ever.
  await open(chats.short);
  await sleep(600);
  await page.eval(`window.__lcr.keep()`);
  await open(chats.long);
  await sleep(400);
  const shortFrames = await page.eval(`(async () => { const w = window.__lcr.watch(1500); await ${STORE}.getState().openItem(${js(chats.short.itemId)}); return await w; })()`);
  const shortSkipped = Math.max(0, ...shortFrames.map((f) => f.skipped));
  const shortOff = shortFrames.filter((f) => f.off === null || Math.abs(f.off) > 1).length;
  const shortRows = await page.eval(`(() => { const t = window.__lcr.t, v = t.getBoundingClientRect();
    return { height: t.scrollHeight, view: t.clientHeight, rows: [...t.querySelector('.transcript-col').children].map((r) => { const b = r.getBoundingClientRect(); return [Math.round(b.top - v.top), Math.round(b.height), r.className]; }) }; })()`);
  results.cases.push({ name: "short chat", ok: shortSkipped === 0 && shortOff === 0, shortSkipped, shortOff, frames: shortFrames.length, shortRows, framesSample: shortFrames.slice(0, 2) });
  console.log(`${shortSkipped === 0 && shortOff === 0 ? "ok  " : "FAIL"} short chat: most rows skipped ${shortSkipped}, frames off ${shortOff}`);
  if (shortSkipped || shortOff) failed = true;
  write();
} catch (e) {
  console.error(e);
  results.error = String(e?.stack ?? e);
  write();
  await page.send("Page.captureScreenshot", { format: "png" }).then(({ data }) => fs.writeFileSync(path.join(OUT, "failure.png"), Buffer.from(data, "base64"))).catch(() => {});
  process.exitCode = 2;
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
if (failed && !process.exitCode) process.exitCode = 1;
console.log(process.exitCode ? "FAILED" : "passed");
