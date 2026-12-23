/**
 * Live check for the Library's reorder (FLIP) in the built app: that a sort change moves the items for
 * the whole of `--dur-move`, what that costs per frame with about 2,000 items, and that Reduce motion
 * starts nothing.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/library-flip-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent and seeds 2,000 made-up files
 * (stub names only) into one session's index. It opens the Library, loads every page, and changes the
 * sort:
 *   - twice with the moving items held about 60 ms and 120 ms in, to shoot them in One light and Rosé
 *     Pine dark and read the animations running then;
 *   - at least five times untouched, recording the rAF intervals over the 400 ms after the click, the
 *     long animation frames in them, and the time spent in the two measuring passes (every
 *     getBoundingClientRect on a [data-entry]);
 *   - once under prefers-reduced-motion: reduce, counting the animations started.
 *
 * A tag starting "before" records without failing. Results go to results-<tag>.json with the head sha.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const TAG = process.env.LIVE_TAG ?? "after";
const OLD = TAG.startsWith("before");
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-library-flip-live");
fs.mkdirSync(OUT, { recursive: true });
const HEAD = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const COUNT = 2000;
const TIMED_RUNS = 6;

const results = { head: HEAD, tag: TAG, rows: [], midMove: [], runs: [] };
const save = () => fs.writeFileSync(path.join(OUT, `results-${TAG}.json`), JSON.stringify(results, null, 2));
const row = (name, pass, observed) => {
  results.rows.push({ name, pass, observed });
  if (!pass && !OLD) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  save();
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

/** The owner's look (ui.* keys as his realm.db holds them), applied once and followed by one reload. */
const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
};

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-library-flip-home-"));
const app = await launchLiveApp({
  name: "library-flip", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex" },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page } = app;
const ev = (expr) => page.eval(expr);

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada");
  document.querySelectorAll(".hero-greeting em").forEach((e) => { e.textContent = "Ada"; });
  return true; })()`);
const settle = async () => {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);
};

/**
 * The page's probe. It wraps Element.animate to note every animation a [data-entry] starts (its
 * duration as asked, and when), and getBoundingClientRect to time every read of a [data-entry] or of
 * the list's scroller, grouped into passes split by a 20 ms gap. rAF timestamps and long animation
 * frames are kept from arm() on.
 *
 * The expected duration is `--dur-move` as the root computes it, read in seconds or milliseconds.
 */
const PROBE = `(() => {
  if (window.__flip) return true;
  const p = window.__flip = { anims: [], reads: [], frames: [], loafs: [], armed: false, hold: null };
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (keyframes, options) {
    const a = animate.call(this, keyframes, options);
    if (p.armed && this.matches?.('[data-entry]')) {
      p.anims.push({ at: performance.now(), duration: typeof options === 'number' ? options : options?.duration, move: JSON.stringify(keyframes).includes('translate'), a });
      if (p.hold && !p.hold.started) { p.hold.started = true; p.pauseAt(p.hold.at[0]); }
    }
    return a;
  };
  const rect = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function () {
    if (!p.armed || !(this.hasAttribute?.('data-entry') || this.classList?.contains('libpage'))) return rect.call(this);
    const t0 = performance.now();
    const r = rect.call(this);
    const t1 = performance.now();
    const last = p.reads.at(-1);
    if (last && t0 - last.end < 20) { last.end = t1; last.ms += t1 - t0; last.calls++; }
    else p.reads.push({ start: t0, end: t1, ms: t1 - t0, calls: 1 });
    return r;
  };
  new PerformanceObserver((list) => { if (p.armed) for (const e of list.getEntries()) p.loafs.push({ start: e.startTime, duration: e.duration, blocking: e.blockingDuration, layout: e.styleAndLayoutStart ? e.startTime + e.duration - e.styleAndLayoutStart : 0, scripts: (e.scripts ?? []).map((x) => ({ invoker: x.invoker, ms: Math.round(x.duration), layout: Math.round(x.forcedStyleAndLayoutDuration ?? 0) })) }); })
    .observe({ type: 'long-animation-frame', buffered: false });
  const tick = (t) => { if (p.armed) p.frames.push(t); requestAnimationFrame(tick); };
  requestAnimationFrame(tick);
  const items = () => document.getAnimations().filter((a) => a.effect?.target?.matches?.('[data-entry]'));
  const look = () => {
    const running = items();
    const moved = [...document.querySelectorAll('.libpage [data-entry]')].filter((el) => { const t = getComputedStyle(el).transform; return t !== 'none' && t !== 'matrix(1, 0, 0, 1, 0, 0)'; }).length;
    return { at: running[0]?.currentTime ?? (p.anims[0] ? performance.now() - p.anims[0].at : null), running: running.length, durations: [...new Set(running.map((a) => a.effect.getTiming().duration))], moved };
  };
  /** Hold every running item animation at the first frame it has run ms, and note what is on screen
      then. A long frame can keep a new animation pending at 0, so its own clock decides, not a timer. */
  p.pauseAt = (ms) => {
    const step = () => {
      const first = items()[0];
      if (!first || (first.currentTime ?? 0) >= ms) { items().forEach((a) => a.pause()); p.held = look(); return; }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  };
  /** Move the held animations to ms in and look again. */
  p.seek = (ms) => { items().forEach((a) => { a.currentTime = ms; }); p.held = look(); return p.held; };
  p.arm = (hold) => { p.anims = []; p.reads = []; p.frames = []; p.loafs = []; p.held = null; p.hold = hold ?? null; p.t0 = performance.now(); p.armed = true; };
  p.resume = () => { document.getAnimations().filter((a) => a.effect?.target?.matches?.('[data-entry]')).forEach((a) => a.play()); };
  p.report = () => {
    p.armed = false;
    return { t0: p.t0, anims: p.anims.map(({ a, ...rest }) => rest), reads: p.reads, frames: p.frames, loafs: p.loafs };
  };
  return true;
})()`;

const SCROLLER = `document.querySelector('.libpage')`;
const entries = () => ev(`${SCROLLER}?.querySelectorAll('[data-entry]').length ?? 0`);
/** Scroll to the end until every seeded item is on the page, then back to the top. */
const loadAll = async () => {
  const deadline = Date.now() + 90_000;
  let n = await entries();
  while (n < COUNT && Date.now() < deadline) {
    await ev(`(() => { const s = ${SCROLLER}; s.scrollTo(0, s.scrollHeight); return true; })()`);
    await until(async () => (await entries()) > n || !(await ev(`!!document.querySelector('.library-more')`)), 10_000, "the next page").catch(() => {});
    n = await entries();
  }
  await ev(`(() => { ${SCROLLER}.scrollTo(0, 0); return true; })()`);
  await sleep(800);
  return n;
};
/** Change the sort through the Sort menu, as a person does. */
const sortBy = async (label) => {
  await ev(`(() => { document.querySelector('.libpage button[aria-label=Sort]').click(); return true; })()`);
  await until(() => ev(`[...document.querySelectorAll('[role^=menuitem]')].some((m) => m.textContent.trim().startsWith(${JSON.stringify(label)}))`), 5000, `the ${label} item`);
  await ev(`(() => { window.__flip.arm(window.__flipHold); window.__flipHold = null;
    [...document.querySelectorAll('[role^=menuitem]')].find((m) => m.textContent.trim().startsWith(${JSON.stringify(label)})).click(); return true; })()`);
};
const theme = async (api, mode) => {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 5000, `mode ${mode}`);
  await sleep(900);
};
const pct = (xs, q) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]; };
const round = (x) => (x === null ? null : Math.round(x * 10) / 10);
const STALL = 150;

try {
  await settle();
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after reload");
  await settle();
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 5000, "motion on");
  const durMove = await ev(`getComputedStyle(document.documentElement).getPropertyValue('--dur-move').trim()`);
  console.log("--dur-move", JSON.stringify(durMove));
  results.durMove = durMove;
  const expected = durMove.endsWith("ms") ? parseFloat(durMove) : parseFloat(durMove) * 1000;

  // 2,000 made-up files, each on disk and in one session's index, named so Name, Kind and Modified
  // each put them in a different order.
  const [space] = await api.call("spaces.list", {});
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Bulk import", permissionMode: "default" });
  const work = path.join(fakeHome, "work");
  fs.mkdirSync(work, { recursive: true });
  const WORDS = ["atlas", "brief", "canvas", "draft", "ember", "field", "garden", "harbor", "index", "juniper", "kettle", "lumen", "meadow", "north", "orbit", "pebble"];
  const EXTS = ["md", "csv", "ts", "json", "txt", "html"];
  const now = Date.now();
  const sql = [];
  for (let i = 0; i < COUNT; i++) {
    const k = (i * 7919) % COUNT;
    const name = `${WORDS[k % WORDS.length]} ${String(k).padStart(4, "0")}.${EXTS[(i * 31) % EXTS.length]}`;
    const p = path.join(work, name);
    fs.writeFileSync(p, `# ${name}\n`);
    sql.push(`INSERT INTO artifacts (id, session_id, seq, kind, path, name, ext, ts) VALUES ('${session.id}:${i}', '${session.id}', ${i + 1}, 'output', '${p.replaceAll("'", "''")}', '${name}', '${name.split(".").pop()}', ${now - i * 30_000});`);
  }
  execFileSync("sqlite3", [path.join(app.home, "realm.db"), `BEGIN; ${sql.join(" ")} COMMIT;`]);

  await ev(PROBE);
  await ev(`(() => { document.querySelector('.app-rail .rail-btn[aria-label^="Library"]').click(); return true; })()`);
  await until(() => ev(`(${SCROLLER}?.querySelectorAll('[data-entry]').length ?? 0) > 0`), 20_000, "the Library's items");
  await theme(api, "dark");

  const SORTS = ["Name", "Kind", "Modified"];
  let next = 0;
  const reorder = async (hold) => {
    const loaded = await loadAll();
    if (hold) await ev(`(() => { window.__flipHold = ${JSON.stringify(hold)}; return true; })()`);
    const label = SORTS[next++ % SORTS.length];
    await sortBy(label);
    return { label, loaded };
  };

  // 1. Mid-move, held at about 60 ms and 120 ms, in each look.
  for (const [mode, face] of [["light", "one"], ["dark", "rosepine"]]) {
    await theme(api, mode);
    const { label, loaded } = await reorder({ at: [60] });
    const held = [];
    for (const ms of [60, 120]) {
      // A held animation is moved to 120 ms rather than let run, since a shot takes longer than 60 ms.
      const h = ms === 60 ? await until(() => ev(`window.__flip.held`), 5000, `held at ${ms} ms`).catch(() => null) : await ev(`window.__flip.seek(${ms})`);
      // With nothing running there is nothing to hold, so each item is wherever the order put it.
      const seen = h ?? { at: null, running: 0, durations: [], moved: 0 };
      await stub();
      const clip = await ev(`(() => { const r = ${SCROLLER}.getBoundingClientRect(); return { x: r.left, y: r.top, width: Math.min(r.width, 1000), height: Math.min(r.height, 560) }; })()`);
      const file = `${TAG}-${mode}-${face}-midmove-${ms}ms.png`;
      await app.screenshot(path.join(OUT, file), clip);
      held.push({ target: ms, ...seen, shot: file });
      console.log("HELD", mode, JSON.stringify(held.at(-1)));
    }
    await ev(`(() => { window.__flip.resume(); return true; })()`);
    const report = await ev(`window.__flip.report()`);
    results.midMove.push({ mode, face, sort: label, loaded, durations: [...new Set(report.anims.map((a) => a.duration))], started: report.anims.length, held });
    save();
    await sleep(600);
  }
  const mm = results.midMove;
  row("items are between places 60 ms into a reorder", mm.every((m) => m.held[0].moved > 0 && m.held[0].running > 0), mm.map((m) => ({ mode: m.mode, ...m.held[0] })));
  row(`every item animation runs for --dur-move, ${expected} ms`, mm.every((m) => m.durations.length === 1 && m.durations[0] === expected), mm.map((m) => m.durations));

  // 2. Untouched reorders, timed.
  await theme(api, "dark");
  for (let i = 0; i < TIMED_RUNS; i++) {
    const { label, loaded } = await reorder(null);
    await until(() => ev(`(() => { const a = window.__flip.anims[0]; return !!a && performance.now() > a.at + 500; })()`), 10_000, "400 ms of the move");
    const r = await ev(`window.__flip.report()`);
    // The sort's own render holds the click's frame for most of a second, so the 400 ms measured are
    // those after the first animation starts: the frames in which items move.
    const click = r.t0;
    const flip = r.anims[0]?.at ?? click;
    const frames = [flip, ...r.frames.filter((t) => t > flip && t <= flip + 400)];
    const intervals = frames.slice(1).map((t, j) => t - frames[j]);
    const stalls = intervals.map((d, j) => ({ d, start: frames[j], end: frames[j + 1] })).filter((x) => x.d >= STALL)
      .map((x) => ({ ms: round(x.d), busy: round(r.loafs.filter((l) => l.start < x.end && l.start + l.duration > x.start).reduce((s, l) => s + l.blocking, 0)) }));
    const clean = intervals.filter((d) => d < STALL);
    const run = {
      sort: label, loaded, started: r.anims.length, durations: [...new Set(r.anims.map((a) => a.duration))],
      flipAt: r.anims[0] ? round(r.anims[0].at - click) : null,
      frames: intervals.length, p50: round(pct(intervals, 0.5)), p95: round(pct(intervals, 0.95)), max: round(Math.max(0, ...intervals)),
      outsideStalls: { p50: round(pct(clean, 0.5)), p95: round(pct(clean, 0.95)), max: round(Math.max(0, ...clean)) },
      stalls,
      passes: r.reads.map((x) => ({ at: round(x.start - click), ms: round(x.ms), wall: round(x.end - x.start), calls: x.calls })),
      longFrames: r.loafs.filter((l) => l.start >= click - 50 && l.start <= flip + 400).map((l) => ({ at: round(l.start - click), ms: round(l.duration), blocking: round(l.blocking), renderAndLayout: round(l.layout), scripts: l.scripts })),
    };
    results.runs.push(run);
    console.log("RUN", JSON.stringify(run));
    save();
  }
  row(`every timed reorder started its animations at ${expected} ms`, results.runs.every((r) => r.started > 0 && r.durations.every((d) => d === expected)), results.runs.map((r) => ({ started: r.started, durations: r.durations })));

  // 3. Reduce motion: the new order is a cut.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }, { name: "prefers-reduced-motion", value: "reduce" }] });
  let how = "Emulation.setEmulatedMedia";
  if (!(await ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`))) {
    await ev(`window.realm.motion.set("on")`);
    how = "realm.motion on";
  }
  const reduced = await ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`);
  const { label } = await reorder(null);
  await sleep(900);
  const r = await ev(`window.__flip.report()`);
  const order = await ev(`[...${SCROLLER}.querySelectorAll('[data-entry] .nm')].slice(0, 3).map((n) => n.textContent)`);
  results.reduced = { how, reduced, sort: label, started: r.anims.length, firstNames: order };
  row("under Reduce motion a reorder starts no animation", reduced && r.anims.length === 0, results.reduced);
  api.close();
} catch (e) {
  console.error("FAIL", e.stack ?? e.message);
  process.exitCode = 1;
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  save();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
