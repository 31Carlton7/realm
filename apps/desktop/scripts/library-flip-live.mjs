/**
 * Live check for the Library's reorder (FLIP) in the built app: that a small move glides its tiles for
 * the whole of `--dur-move`, that a change which replaces the page (a full sort of 2,000 files, a
 * filter) is a cut that starts nothing, that no tile streaks in from off screen, what each change costs
 * per frame with about 2,000 items, and that Reduce motion starts nothing.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> node apps/desktop/scripts/library-flip-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent and seeds 2,000 made-up files
 * (stub names only) into one session's index. It opens the Library and runs four changes:
 *   - sort Name, from Modified (fewer than half the tiles on screen stay: a cut);
 *   - sort Modified, from Name (the same move the other way: a cut);
 *   - filter to Documents (the list is replaced: a cut);
 *   - a small move: a search that leaves seven tiles, then sort Kind (the tiles glide).
 * For each, in One light and Rosé Pine dark, it holds any animation 60 ms in and shoots at 60, 120
 * and 200 ms, noting the animations running then; for a cut there is nothing to hold, so each shot is
 * the new page. Each change is then timed untouched three times
 * (rAF intervals from the click until 400 ms after the list changed, the long animation frames in
 * them). It records a clip of sorting both ways at real speed, and sorts once under
 * prefers-reduced-motion: reduce, counting the animations started.
 *
 * Blank frames: for each sort both ways, in Rosé Pine dark and One light, for the small move and for
 * one sort under Reduce motion, it samples the grid on every rAF from the click for 1.5 s and counts
 * the frames where fewer than half the tiles inside the scroller's box are drawn (computed opacity
 * above 0.05), and the longest run of them in ms.
 *
 * LIVE_PARTS picks the parts, comma separated: mid (the held shots), timed, blank, clip and reduced.
 * The default, blank,clip,reduced, fits the live-check job's 15 minutes; all of them do not.
 *
 * A tag starting "before" records without failing. Results go to results-<tag>.json with the head sha.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const TAG = process.env.LIVE_TAG ?? "after";
const OLD = TAG.startsWith("before");
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-library-flip-live");
fs.mkdirSync(OUT, { recursive: true });
const HEAD = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const COUNT = 2000;
const TIMED_ROUNDS = 3;
const SHOTS = [60, 120, 200];
const PARTS = new Set((process.env.LIVE_PARTS ?? "blank,clip,reduced").split(",").map((p) => p.trim()));
const SAMPLE_MS = 1500;

const results = { head: HEAD, tag: TAG, parts: [...PARTS], rows: [], midMove: [], runs: [], blank: [] };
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
 * duration as asked, when, whether it travels or fades, and how far), and notes when the list's
 * children first change after arm(). rAF timestamps and long animation frames are kept from arm() on.
 */
const PROBE = `(() => {
  if (window.__flip) return true;
  const p = window.__flip = { anims: [], frames: [], loafs: [], armed: false, hold: null, changed: null };
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (keyframes, options) {
    const a = animate.call(this, keyframes, options);
    if (p.armed && this.matches?.('[data-entry]')) {
      const travel = /translate\\((-?[\\d.]+)px, (-?[\\d.]+)px\\)/.exec(JSON.stringify(keyframes));
      p.anims.push({ at: performance.now(), duration: typeof options === 'number' ? options : options?.duration, move: !!travel, dy: travel ? Number(travel[2]) : 0, a });
      if (p.hold && !p.hold.started) { p.hold.started = true; p.pauseAt(p.hold.at[0]); }
    }
    return a;
  };
  /** The list's first tile and length, read only when something in it changes. */
  const shape = () => { const s = document.querySelector('.libpage'); return s ? (s.querySelector('[data-entry]')?.dataset.entry ?? '') + '#' + s.querySelectorAll('[data-entry]').length : ''; };
  const seen = new MutationObserver(() => { if (p.armed && p.changed === null && shape() !== p.shape) p.changed = performance.now(); });
  new PerformanceObserver((list) => { if (p.armed) for (const e of list.getEntries()) p.loafs.push({ start: e.startTime, duration: e.duration, blocking: e.blockingDuration }); })
    .observe({ type: 'long-animation-frame', buffered: false });
  /** How many tiles inside the scroller's box there are, and how many of them are drawn. */
  const drawn = () => {
    const s = document.querySelector('.libpage');
    if (!s) return { visible: 0, drawn: 0 };
    const box = s.getBoundingClientRect();
    let visible = 0, shown = 0;
    for (const el of s.querySelectorAll('[data-entry]')) {
      const r = el.getBoundingClientRect();
      if (r.bottom <= box.top || r.top >= box.bottom || r.right <= box.left || r.left >= box.right || r.height === 0) continue;
      visible++;
      if (Number(getComputedStyle(el).opacity) > 0.05) shown++;
    }
    return { visible, drawn: shown };
  };
  const tick = (t) => {
    if (p.armed) {
      p.frames.push(t);
      if (p.sampling) p.samples.push({ t: performance.now() - p.t0, ...drawn() });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  const items = () => document.getAnimations().filter((a) => a.effect?.target?.matches?.('[data-entry]'));
  const look = () => {
    const running = items();
    const travelling = running.filter((a) => JSON.stringify(a.effect.getKeyframes()).includes('translate')).length;
    return { at: running[0]?.currentTime ?? null, running: running.length, travelling, fading: running.length - travelling, durations: [...new Set(running.map((a) => a.effect.getTiming().duration))] };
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
  p.arm = (hold, sampling) => {
    p.anims = []; p.frames = []; p.loafs = []; p.samples = []; p.sampling = !!sampling; p.held = null; p.changed = null; p.hold = hold ?? null; p.shape = shape();
    seen.disconnect(); seen.observe(document.querySelector('.libpage'), { childList: true, subtree: true });
    p.t0 = performance.now(); p.armed = true;
  };
  p.resume = () => { items().forEach((a) => a.play()); };
  p.report = () => {
    p.armed = false;
    return { t0: p.t0, changed: p.changed, anims: p.anims.map(({ a, ...rest }) => rest), frames: p.frames, loafs: p.loafs, samples: p.samples };
  };
  return true;
})()`;

const SCROLLER = `document.querySelector('.libpage')`;
const entries = () => ev(`${SCROLLER}?.querySelectorAll('[data-entry]').length ?? 0`);
/** Scroll to the end until every item the list holds is on the page, then back to the top. */
const loadAll = async (want = COUNT) => {
  const deadline = Date.now() + 90_000;
  let n = await entries();
  while (n < want && Date.now() < deadline && (await ev(`!!document.querySelector('.library-more')`))) {
    await ev(`(() => { const s = ${SCROLLER}; s.scrollTo(0, s.scrollHeight); return true; })()`);
    await until(async () => (await entries()) > n || !(await ev(`!!document.querySelector('.library-more')`)), 10_000, "the next page").catch(() => {});
    n = await entries();
  }
  await ev(`(() => { ${SCROLLER}.scrollTo(0, 0); return true; })()`);
  await sleep(800);
  return n;
};
const firstIds = () => ev(`[...${SCROLLER}.querySelectorAll('[data-entry]')].slice(0, 8).map((e) => e.dataset.entry).join('|')`);
/**
 * Pick from one of the list's menus as a person does; armed, the probe starts timing at the click, and
 * "sample" also samples the grid on each frame. Returns the click's wall time in seconds.
 */
const pick = async (button, label, armed) => {
  await ev(`(() => { document.querySelector('.libpage button[aria-label=${button}]').click(); return true; })()`);
  await until(() => ev(`[...document.querySelectorAll('[role^=menuitem]')].some((m) => m.textContent.trim().startsWith(${JSON.stringify(label)}))`), 5000, `the ${label} item`);
  return ev(`(() => { ${armed ? `window.__flip.arm(window.__flipHold, ${armed === "sample"}); window.__flipHold = null;` : ""}
    [...document.querySelectorAll('[role^=menuitem]')].find((m) => m.textContent.trim().startsWith(${JSON.stringify(label)})).click();
    return (performance.timeOrigin + performance.now()) / 1000; })()`);
};
const typeSearch = async (text) => {
  await ev(`(() => { const i = document.querySelector('.libpage input[aria-label="Search files"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(text)});
    i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
};
const theme = async (api, mode) => {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 5000, `mode ${mode}`);
  await sleep(900);
};
const pct = (xs, q) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(q * s.length) - 1)]; };
const round = (x) => (x === null ? null : Math.round(x * 10) / 10);
const LONG = 50;

/**
 * The four changes; `cut` is whether #1332's rule (fewer than half the tiles on screen after were on
 * screen before) cuts to the new page. `ready` puts the list where the change starts from (untimed); `go` makes the
 * change with the probe armed; `back` undoes whatever `ready` set that the next change must not see.
 */
const ACTIONS = [
  { name: "sort-name", label: "Sort Name, from Modified", cut: true,
    ready: async () => { await loadAll(); }, go: () => pick("Sort", "Name", true), back: async () => {} },
  { name: "sort-modified", label: "Sort Modified, from Name", cut: true,
    ready: async () => { await loadAll(); }, go: () => pick("Sort", "Modified", true), back: async () => {} },
  { name: "filter", label: "Filter to Documents", cut: true,
    ready: async () => { await loadAll(); }, go: () => pick("Filter", "Documents", true),
    back: async () => { await pick("Filter", "All kinds", false); await until(async () => (await entries()) > 20, 10_000, "every kind back"); await sleep(600); } },
  { name: "small-move", label: "Seven tiles, sort Kind", cut: false,
    ready: async () => { await typeSearch("atlas 00"); await until(async () => (await entries()) <= 10, 10_000, "the search's few tiles"); await sleep(600); },
    go: () => pick("Sort", "Kind", true),
    back: async () => { await pick("Sort", "Modified", false); await sleep(400); await typeSearch(""); await until(async () => (await entries()) > 20, 10_000, "the whole list back"); await sleep(600); } },
];
/** The list has changed: an animation started, or (for a cut) its first tiles are not the ones before. */
const changedFrom = (before) => until(() => ev(`window.__flip.anims.length > 0 || window.__flip.changed !== null`), 10_000, "the list to change")
  .then(() => until(async () => (await ev(`window.__flip.anims.length > 0`)) || (await firstIds()) !== before, 10_000, "new tiles"));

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
  // A tile on screen before and after can travel at most the list's height plus its own.
  const reach = await ev(`${SCROLLER}.getBoundingClientRect().height + ${SCROLLER}.querySelector('[data-entry]').offsetHeight`);

  // 1. Each change held 60 ms in and shot at 60, 120 and 200 ms, in each look.
  if (PARTS.has("mid")) {
    for (const [mode, face] of [["light", "one"], ["dark", "rosepine"]]) {
      await theme(api, mode);
      for (const action of ACTIONS) {
        await action.ready();
        const loaded = await entries();
        const before = await firstIds();
        await ev(`(() => { window.__flipHold = ${JSON.stringify({ at: [SHOTS[0]] })}; return true; })()`);
        await action.go();
        await changedFrom(before).catch(() => {});
        // A held animation is moved to each later mark rather than let run, since a shot takes longer
        // than 60 ms. With nothing running (a cut) there is nothing to hold, so each shot is the new list.
        const animated = await ev(`window.__flip.anims.length > 0`);
        const after = await firstIds();
        const held = [];
        for (const ms of SHOTS) {
          const h = !animated ? null
            : ms === SHOTS[0] ? await until(() => ev(`window.__flip.held`), 5000, `held at ${ms} ms`).catch(() => null)
            : await ev(`window.__flip.seek(${ms})`);
          const seen = h ?? { at: null, running: 0, travelling: 0, fading: 0, durations: [] };
          await stub();
          const clip = await ev(`(() => { const r = ${SCROLLER}.getBoundingClientRect(); return { x: r.left, y: r.top, width: Math.min(r.width, 1000), height: Math.min(r.height, 560) }; })()`);
          const file = `${TAG}-${mode}-${face}-${action.name}-${ms}ms.png`;
          await app.screenshot(path.join(OUT, file), clip);
          held.push({ target: ms, ...seen, shot: file });
          console.log("HELD", mode, action.name, JSON.stringify(held.at(-1)));
        }
        await ev(`(() => { window.__flip.resume(); return true; })()`);
        await sleep(600);
        const report = await ev(`window.__flip.report()`);
        const travels = report.anims.filter((a) => a.move);
        results.midMove.push({
          mode, face, action: action.name, loaded, newPage: after !== before, started: report.anims.length, travelling: travels.length, fading: report.anims.length - travels.length,
          durations: [...new Set(report.anims.map((a) => a.duration))], furthest: round(Math.max(0, ...travels.map((a) => Math.abs(a.dy)))), held,
        });
        save();
        await action.back();
      }
    }
    const mm = results.midMove;
    const glides = mm.filter((m) => !ACTIONS.find((a) => a.name === m.action).cut);
    const cuts = mm.filter((m) => ACTIONS.find((a) => a.name === m.action).cut);
    row("the small move has its tiles mid-move at 60, 120 and 200 ms", glides.length > 0 && glides.every((m) => m.held.every((h) => h.running > 0)), glides.map((m) => ({ mode: m.mode, action: m.action, running: m.held.map((h) => h.running) })));
    row(`every tile animation of the small move runs for --dur-move, ${expected} ms`, glides.length > 0 && glides.every((m) => m.durations.length === 1 && m.durations[0] === expected), glides.map((m) => ({ action: m.action, durations: m.durations })));
    row("the seven tiles of the small move travel", glides.length > 0 && glides.every((m) => m.travelling > 0), glides.map((m) => ({ mode: m.mode, travelling: m.travelling, fading: m.fading })));
    row("a full sort and a filter are cuts: no animation starts and every shot is the new page", cuts.length > 0 && cuts.every((m) => m.started === 0 && m.newPage && m.held.every((h) => h.running === 0)), cuts.map((m) => ({ mode: m.mode, action: m.action, newPage: m.newPage, started: m.started, running: m.held.map((h) => h.running) })));
    row(`no tile travels further than the list's height and its own (${round(reach)} px)`, glides.length > 0 && mm.every((m) => m.furthest <= reach), mm.map((m) => ({ mode: m.mode, action: m.action, travelling: m.travelling, fading: m.fading, furthest: m.furthest })));
  }

  // 2. Each change untouched, timed, in dark.
  if (PARTS.has("timed")) {
    await theme(api, "dark");
    for (let round_ = 0; round_ < TIMED_ROUNDS; round_++) {
      for (const action of ACTIONS) {
        await action.ready();
        const loaded = await entries();
        const before = await firstIds();
        await action.go();
        await changedFrom(before).catch(() => {});
        await until(() => ev(`(() => { const p = window.__flip; const at = p.anims[0]?.at ?? p.changed; return at !== null && performance.now() > at + 500; })()`), 10_000, "400 ms after the change").catch(() => {});
        const r = await ev(`window.__flip.report()`);
        const click = r.t0;
        const change = r.anims[0]?.at ?? r.changed ?? click;
        // From the click to 400 ms after the list changed: the click's own render, then the frames in
        // which items move.
        const frames = [click, ...r.frames.filter((t) => t > click && t <= change + 400)];
        const intervals = frames.slice(1).map((t, j) => t - frames[j]);
        const moving_ = frames.filter((t) => t >= change);
        const during = moving_.slice(1).map((t, j) => t - moving_[j]);
        const run = {
          action: action.name, loaded, started: r.anims.length, travelling: r.anims.filter((a) => a.move).length, durations: [...new Set(r.anims.map((a) => a.duration))],
          changeAt: round(change - click),
          frames: intervals.length, p50: round(pct(intervals, 0.5)), p95: round(pct(intervals, 0.95)), longest: round(Math.max(0, ...intervals)), over50: intervals.filter((d) => d > LONG).length,
          afterChange: { frames: during.length, p50: round(pct(during, 0.5)), longest: round(Math.max(0, ...during)), over50: during.filter((d) => d > LONG).length },
          longFrames: r.loafs.filter((l) => l.start >= click - 50 && l.start <= change + 400).map((l) => ({ at: round(l.start - click), ms: round(l.duration), blocking: round(l.blocking) })),
        };
        results.runs.push(run);
        console.log("RUN", JSON.stringify(run));
        save();
        await action.back();
      }
    }
    const glides = results.runs.filter((r) => !ACTIONS.find((a) => a.name === r.action).cut);
    const cuts = results.runs.filter((r) => ACTIONS.find((a) => a.name === r.action).cut);
    row(`every timed small move started its animations at ${expected} ms`, glides.length > 0 && glides.every((r) => r.started > 0 && r.durations.every((d) => d === expected)), glides.map((r) => ({ action: r.action, started: r.started, durations: r.durations })));
    row("every timed full sort and filter was a cut that started nothing", cuts.length > 0 && cuts.every((r) => r.started === 0), cuts.map((r) => ({ action: r.action, started: r.started })));
  }

  // Blank frames: each sort both ways and the small move in each look, then one sort under Reduce
  // motion, sampled on every rAF from the click.
  if (PARTS.has("blank")) {
    const sampled = async (name, go) => {
      await go();
      await sleep(SAMPLE_MS);
      const r = await ev(`window.__flip.report()`);
      const samples = r.samples.map((s) => ({ ...s, t: round(s.t), blank: s.visible === 0 || s.drawn * 2 < s.visible }));
      let longest = 0, from = null;
      for (const s of samples) {
        if (s.blank) from ??= s.t;
        else if (from !== null) { longest = Math.max(longest, s.t - from); from = null; }
      }
      if (from !== null) longest = Math.max(longest, samples.at(-1).t - from);
      const travels = r.anims.filter((a) => a.move);
      return {
        name, frames: samples.length, blankFrames: samples.filter((s) => s.blank).length, longestBlankMs: round(longest),
        started: r.anims.length, travelling: travels.length, fading: r.anims.length - travels.length, durations: [...new Set(r.anims.map((a) => a.duration))],
        samples,
      };
    };
    const record = (row_) => {
      results.blank.push(row_);
      const { samples, ...brief } = row_;
      console.log("BLANK", JSON.stringify(brief));
      save();
    };
    const small = ACTIONS.find((a) => a.name === "small-move");
    for (const [mode, face] of [["dark", "rosepine"], ["light", "one"]]) {
      await theme(api, mode);
      for (const [name, label] of [["sort-name", "Name"], ["sort-modified", "Modified"]]) {
        await loadAll();
        record({ mode, face, ...(await sampled(name, () => pick("Sort", label, "sample"))) });
      }
      await small.ready();
      record({ mode, face, ...(await sampled("small-move", () => pick("Sort", "Kind", "sample"))) });
      await small.back();
    }
    await theme(api, "dark");
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }, { name: "prefers-reduced-motion", value: "reduce" }] });
    if (!(await ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`))) await ev(`window.realm.motion.set("on")`);
    const reducedOn = await ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`);
    await loadAll();
    record({ mode: "dark", face: "rosepine", reduced: reducedOn, ...(await sampled("reduced-sort-name", () => pick("Sort", "Name", "sample"))) });
    await pick("Sort", "Modified", false);
    await sleep(600);
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
    await ev(`window.realm.motion.set("off")`);
    await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 5000, "motion on again");

    const b = results.blank;
    const bigSorts = b.filter((x) => x.name.startsWith("sort-"));
    row("no sort of 2,000 files shows a blank grid", bigSorts.every((x) => x.blankFrames === 0), bigSorts.map((x) => ({ mode: x.mode, name: x.name, blankFrames: x.blankFrames, longestBlankMs: x.longestBlankMs })));
    row(`the small move still glides, for ${expected} ms`, b.filter((x) => x.name === "small-move").every((x) => x.travelling > 0 && x.durations.every((d) => d === expected) && x.blankFrames === 0),
      b.filter((x) => x.name === "small-move").map((x) => ({ mode: x.mode, travelling: x.travelling, fading: x.fading, durations: x.durations, blankFrames: x.blankFrames })));
    row("under Reduce motion a sort shows no blank grid", b.filter((x) => x.name === "reduced-sort-name").every((x) => x.reduced && x.blankFrames === 0 && x.started === 0),
      b.filter((x) => x.name === "reduced-sort-name").map((x) => ({ reduced: x.reduced, started: x.started, blankFrames: x.blankFrames })));
  }

  // 3. A clip of sorting both ways at real speed, Rosé Pine dark: the frames as the page painted them,
  // each held until the next one came.
  if (PARTS.has("clip")) {
    await loadAll();
    await stub();
    const frameDir = path.join(OUT, `${TAG}-clip-frames`);
    fs.mkdirSync(frameDir, { recursive: true });
    const painted = [];
    const clicks = [];
    let recording = true;
    page.on("Page.screencastFrame", (f) => {
      if (recording) painted.push({ t: f.metadata.timestamp, data: f.data });
      void page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
    });
    await page.send("Page.startScreencast", { format: "jpeg", quality: 85, maxWidth: 1440, maxHeight: 900, everyNthFrame: 1 });
    await sleep(1200);
    for (const label of ["Name", "Modified", "Name"]) {
      clicks.push({ label, at: await pick("Sort", label, false) });
      await sleep(1500);
    }
    await page.send("Page.stopScreencast", {});
    recording = false;
    const list = [];
    painted.forEach((f, i) => {
      const file = `f${String(i).padStart(4, "0")}.jpg`;
      fs.writeFileSync(path.join(frameDir, file), Buffer.from(f.data, "base64"));
      const next = painted[i + 1]?.t ?? f.t + 0.5;
      list.push(`file '${file}'`, `duration ${Math.max(0.001, next - f.t).toFixed(4)}`);
    });
    if (painted.length) list.push(`file 'f${String(painted.length - 1).padStart(4, "0")}.jpg'`);
    fs.writeFileSync(path.join(frameDir, "frames.txt"), `${list.join("\n")}\n`);
    const clipFile = path.join(OUT, `${TAG}-clip-sort-both-ways.mp4`);
    const ff = spawnSync("ffmpeg", ["-v", "error", "-f", "concat", "-safe", "0", "-i", path.join(frameDir, "frames.txt"), "-vf", "fps=60,scale=1440:-2", "-pix_fmt", "yuv420p", "-y", clipFile], { encoding: "utf8" });
    results.clip = { clicks, firstFrameAt: painted[0]?.t ?? null, frames: painted.length, seconds: painted.length ? round(painted.at(-1).t - painted[0].t) : 0, file: ff.status === 0 ? path.basename(clipFile) : null, ffmpeg: ff.status === 0 ? "ok" : (ff.error?.message ?? ff.stderr) };
    console.log("CLIP", JSON.stringify(results.clip));
    save();
  }

  // 4. Reduce motion: the new order is a cut.
  if (PARTS.has("reduced")) {
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }, { name: "prefers-reduced-motion", value: "reduce" }] });
    let how = "Emulation.setEmulatedMedia";
    if (!(await ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`))) {
      await ev(`window.realm.motion.set("on")`);
      how = "realm.motion on";
    }
    const reduced = await ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`);
    await loadAll();
    await pick("Sort", "Kind", true);
    await sleep(1500);
    const r = await ev(`window.__flip.report()`);
    const order = await ev(`[...${SCROLLER}.querySelectorAll('[data-entry] .nm')].slice(0, 3).map((n) => n.textContent)`);
    results.reduced = { how, reduced, sort: "Kind", started: r.anims.length, firstNames: order };
    row("under Reduce motion a reorder starts no animation", reduced && r.anims.length === 0, results.reduced);
  }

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
