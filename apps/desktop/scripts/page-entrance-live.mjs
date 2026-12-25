/**
 * Live check and captures for the page entrance (the owner, 12-24: "a slight animation whenever any
 * new page opens up instead just throwing it on the screen"): every page over the panes, and every
 * section inside one, settles in with `rl-page-in`, while the bar, the wallpaper and the sidebar hold
 * still, and a session switch stays a cut.
 *
 *   pnpm build && node apps/desktop/scripts/page-entrance-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, names the space Atlas, adds
 * two stub sessions and two paused schedules, and puts a picture behind the pages. Then, in Rosé Pine
 * dark and One light:
 *
 *   1. Frames: for one change on each surface (Library sections, Connections, Schedules, Pull
 *      requests, Settings sections, a space's Team, the profile page), it makes the change, holds
 *      every animation in the page overlay and shoots the window at 0, 33, 67, 100, 150 and 200 ms in.
 *      A change that starts no animation is shot as it is: a cut.
 *   2. Samples: for every change, unheld, the page's opacity and translate on each animation frame for
 *      260 ms from the first frame after the click, and whether the page element was the one already there.
 *   3. Quick picks: five Settings sections and four Library sections clicked 50 ms apart, counting the
 *      animations running on the page at each frame (never more than one) and where it ends.
 *   4. Reduce motion: a Library section under prefers-reduced-motion: reduce, sampled and shot in both themes.
 *   5. Replay: a section picked on Library and Settings, read on the next frame with getAnimations():
 *      the page's own entrance is running, and started at the pick rather than left over from before.
 *   6. Session switch: twenty-four switches between two sessions and a teammate's chat, each timed
 *      from the call to the first frame showing another pane, with any animation started in the panes
 *      noted. LIVE_PARTS picks the parts (frames, replay, switch); the default is all three.
 *
 * The tag is "after" when the branch has page-entrance.ts and "before" otherwise; a "before" run
 * records without failing. Results go to results-<tag>.json beside the frames, in LIVE_OUT_DIR.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { desktopRoot, launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

// The setup needs a Claude sign-in to reach the prompter, and Linux runners have none.
if (process.platform !== "darwin") { console.error("page-entrance-live runs on a Mac only: it needs a Claude sign-in"); process.exit(1); }

const AFTER = fs.existsSync(path.join(desktopRoot, "src/renderer/src/components/page-entrance.ts"));
const TAG = AFTER ? "after" : "before";
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-page-entrance-live");
fs.mkdirSync(OUT, { recursive: true });
const HEAD = execFileSync("git", ["-C", repoRoot, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
const FRAMES = [0, 33, 67, 100, 150, 200];
const W = 1440, H = 900;
/** LIVE_PARTS: frames (the surfaces, quick picks and Reduce motion), replay and switch; all by default. */
const PARTS = new Set((process.env.LIVE_PARTS ?? "frames,replay,switch").split(",").map((p) => p.trim()));

const results = { head: HEAD, tag: TAG, rows: [], samples: [], quick: [], reduced: null, switches: [] };
const save = () => fs.writeFileSync(path.join(OUT, `results-${TAG}.json`), JSON.stringify(results, null, 2));
const row = (name, pass, observed) => {
  results.rows.push({ name, pass, observed });
  if (!pass && AFTER) process.exitCode = 1;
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

const app = await launchLiveApp({
  name: "page-entrance", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const PAGE = `document.querySelector('.page-overlay .page-wall-host > .page')`;

/** Stills are posted: any address reads as the stub's, and a Mac's owner comes off its name. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  document.querySelectorAll(".hero-greeting em").forEach((e) => { e.textContent = "Ada"; });
  return true; })()`);

/**
 * In the page: `go(what)` runs one change — a store call or a click on a row of the sidebar's column,
 * by its label — and `hold`/`seek` freeze everything animating in the overlay at a time in.
 */
const PROBE = `(() => {
  if (window.__pe) return true;
  const store = ${STORE};
  const label = (e) => (e.querySelector('.t')?.textContent ?? e.textContent ?? '').trim();
  const click = (text) => {
    const rows = [...document.querySelectorAll('#app-sidebar label, #app-sidebar button, #app-sidebar [role="button"]')]
      .filter((e) => e.checkVisibility());
    const el = rows.find((e) => label(e) === text) ?? rows.find((e) => label(e).startsWith(text));
    if (!el) throw new Error('no row named ' + text);
    (el.matches('label') ? el.querySelector('input') ?? el : el).click();
  };
  const go = (what) => {
    if (what.click) return click(what.click);
    const s = store.getState();
    s[what.call](...(what.args ?? []).map((a) => (a === '$space' ? s.activeSpaceId : a)));
  };
  const shown = () => ${PAGE};
  const overlayAnims = () => document.querySelector('.page-overlay')?.getAnimations({ subtree: true }) ?? [];
  const read = (el) => { if (!el) return null; const s = getComputedStyle(el); return { op: Math.round(Number(s.opacity) * 1000) / 1000, translate: s.translate, name: s.animationName }; };
  window.__pe = {
    go,
    /** Makes the change and samples the page on every frame for ms from the first frame after it, so the
     *  section's own first render is not counted against the entrance. t is from the click. */
    sample: (what, ms) => new Promise((resolve) => {
      const before = shown();
      const t0 = performance.now();
      go(what);
      const frames = [];
      let first = null;
      const tick = () => {
        const now = performance.now();
        first ??= now;
        const el = shown();
        frames.push({ t: Math.round(now - t0), same: !!el && el === before, anims: el ? el.getAnimations().length : 0, ...(read(el) ?? {}) });
        if (now - first < ms) requestAnimationFrame(tick); else resolve(frames);
      };
      requestAnimationFrame(tick);
    }),
    /** Clicks the rows ms apart and samples until settle ms after the last. */
    quick: (whats, gap, settle) => new Promise((resolve) => {
      const t0 = performance.now();
      const seen = new Set();
      whats.forEach((w, i) => setTimeout(() => go(w), i * gap));
      const end = (whats.length - 1) * gap + settle;
      const frames = [];
      const tick = () => {
        const el = shown();
        const anims = el ? el.getAnimations() : [];
        anims.forEach((a) => seen.add(a));
        frames.push({ t: Math.round(performance.now() - t0), anims: anims.length, ...(read(el) ?? {}) });
        if (performance.now() - t0 < end) requestAnimationFrame(tick); else resolve({ started: seen.size, maxRunning: Math.max(...frames.map((f) => f.anims)), last: frames.at(-1), frames });
      };
      requestAnimationFrame(tick);
    }),
    /** Makes the change, waits for the page to be drawn, and holds every animation in the overlay. */
    hold: (what) => new Promise((resolve, reject) => {
      const before = shown();
      go(what);
      const t0 = performance.now();
      const wait = () => {
        const el = shown();
        if (el && (el !== before || performance.now() - t0 > 30 || overlayAnims().length)) {
          const anims = overlayAnims();
          anims.forEach((a) => a.pause());
          window.__pe.held = anims;
          resolve({ held: anims.length, names: anims.map((a) => a.animationName ?? 'script'), same: el === before });
        } else if (performance.now() - t0 > 4000) reject(new Error('the page never drew'));
        else requestAnimationFrame(wait);
      };
      requestAnimationFrame(wait);
    }),
    seek: (ms) => new Promise((resolve) => {
      for (const a of window.__pe.held ?? []) a.currentTime = ms;
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(read(shown()))));
    }),
    /** Makes the change and reads, on the next frame, the page's own animations and the clock at the click. */
    restart: (what) => new Promise((resolve) => {
      const clickedAt = document.timeline.currentTime;
      go(what);
      requestAnimationFrame(() => resolve({ clickedAt, anims: (shown()?.getAnimations() ?? []).map((a) => ({ name: a.animationName ?? 'script', state: a.playState, startTime: a.startTime })) }));
    }),
    release: () => { for (const a of window.__pe.held ?? []) a.finish?.(); window.__pe.held = []; return true; },
  };
  return true;
})()`;

/** A caption in the frame's corner, over the panes, so a sheet says what each frame is. */
const caption = (text) => ev(`(() => { let c = document.getElementById('pe-caption'); if (!c) { c = document.createElement('div'); c.id = 'pe-caption';
  c.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:99999;padding:6px 10px;border-radius:8px;font:600 15px/1.2 -apple-system,system-ui;background:#000c;color:#fff;pointer-events:none';
  document.body.appendChild(c); } c.textContent = ${JSON.stringify(text)}; return true; })()`);
const uncaption = () => ev(`(() => { document.getElementById('pe-caption')?.remove(); return true; })()`);

/** The window's material is not in the DOM, so the root is painted a plain ground for the capture. */
async function shot(file) {
  await ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  await stub();
  await app.screenshot(path.join(OUT, file));
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
}

const open = async (call, args = []) => {
  await ev(`(() => { window.__pe.go(${JSON.stringify({ call, args })}); return true; })()`);
  await until(() => ev(`!!${PAGE}`), 20_000, `${call}(${args.join(",")})`);
  await sleep(700);
};
const clickRow = async (text) => { await ev(`(() => { window.__pe.go(${JSON.stringify({ click: text })}); return true; })()`); await sleep(500); };

/**
 * Each surface: how to get to where the change starts, and the change. Every change is sampled; the
 * first of each surface is also shot frame by frame.
 */
const SURFACES = [
  { id: "library", setup: () => open("openDestinationPage", ["library-page"]).then(() => clickRow("Files")),
    changes: [{ click: "Saved" }, { click: "Skills" }, { click: "Memory" }, { click: "Files" }] },
  { id: "library-to-connections", setup: () => open("openDestinationPage", ["library-page"]),
    changes: [{ call: "openDestinationPage", args: ["connections-page"] }] },
  { id: "connections", setup: () => open("openDestinationPage", ["connections-page"]).then(() => clickRow("All")),
    changes: [{ click: "Needs you" }, { click: "Connected" }, { click: "Every space" }, { click: "All" }] },
  { id: "schedules", setup: () => open("openDestinationPage", ["schedules-page"]),
    // The page keeps its selection across the setup, so the samples start from the task the frames chose.
    changes: [{ click: "Morning digest" }, { click: "Release notes sweep" }, { click: "Morning digest" }], sampleFrom: 1 },
  { id: "pull-requests", setup: () => open("openDestinationPage", ["schedules-page"]),
    changes: [{ call: "openDestinationPage", args: ["code-review-page"] }] },
  { id: "settings", setup: () => open("openDestinationPage", ["settings-page"]).then(() => clickRow("General")),
    changes: [{ click: "Appearance" }, { click: "Keys" }, { click: "Notifications" }, { click: "General" }] },
  { id: "space-team", setup: () => open("openSpacePage", ["$space", "general"]),
    changes: [{ click: "Team" }, { click: "General" }] },
  { id: "profile", setup: () => open("openProfilePage", ["general"]),
    changes: [{ click: "Skills" }, { click: "Memory" }, { click: "General" }] },
];

const fade = (frames) => frames.find((f) => f.op !== undefined);
try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  // CI's runners have Reduce Transparency on, which makes every ground solid; these are of a Mac with it off.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }, { name: "prefers-reduced-motion", value: "no-preference" }] });
  await ev(PROBE);

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  await api.call("settings.set", { key: "ui.themeName.dark", value: "rosepine" });
  await api.call("settings.set", { key: "ui.themeName.light", value: "one" });

  // Two stub sessions, a teammate, two paused schedules and a picture behind the pages.
  const made = await ev(`(async () => { const st = ${STORE}; const sid = st.getState().activeSpaceId; const ids = [];
    for (const title of ["Alpha notes", "Beta notes"]) {
      const before = new Set(st.getState().items.map((i) => i.id));
      await st.getState().newSessionInstant(null, undefined, sid);
      const item = st.getState().items.find((i) => !before.has(i.id) && i.kind === "session");
      if (item) { await st.getState().updateItem({ id: item.id, title }); ids.push(item.refId); }
    }
    for (const title of ["Morning digest", "Release notes sweep"])
      await st.getState().createSchedule({ spaceId: sid, title, goal: "Summarise what changed.", cron: "0 9 * * 1", enabled: false });
    await st.getState().setBackground("hubble");
    return { sid, ids }; })()`);
  row("two stub sessions were made in Atlas", made.ids.length === 2, made);
  const mate = await api.call("teammates.create", { spaceId: made.sid, agentKind: "fake", name: "Scout", handle: "scout", icon: { shape: "hexagon", color: "blue" }, brief: "Reads the docs." }).catch((e) => ({ error: String(e) }));
  row("a teammate was made", !mate?.error, { id: mate?.id, error: mate?.error });

  for (const mode of PARTS.has("frames") ? ["dark", "light"] : []) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await sleep(600);

    for (const s of SURFACES) {
      try {
        // ── Frames: the first change, held ──
        await s.setup();
        const held = await ev(`window.__pe.hold(${JSON.stringify(s.changes[0])})`);
        for (const t of FRAMES) {
          const at = await ev(`window.__pe.seek(${t})`);
          await caption(`${TAG} · ${mode} · ${s.id} · ${t} ms${held.held ? "" : " (nothing animating: a cut)"}`);
          await shot(`${s.id}-${mode}-${TAG}-${String(t).padStart(3, "0")}.png`);
          if (t === 0) results.samples.push({ surface: s.id, mode, kind: "held", held, at0: at });
        }
        await uncaption();
        await ev(`window.__pe.release()`);
        await sleep(400);

        // ── Samples: every change, unheld ──
        await s.setup();
        for (const c of s.changes.slice(s.sampleFrom ?? 0)) {
          const frames = await ev(`window.__pe.sample(${JSON.stringify(c)}, 260)`);
          results.samples.push({ surface: s.id, mode, change: c, frames });
          const first = fade(frames);
          const settled = frames.at(-1);
          const sectionOfSamePage = !!c.click;
          // A section slow to draw may already be partly in on its first frame: the entrance runs from the click.
          // "Whole by 260 ms" is counted from that first frame.
          const enters = frames.some((f) => f.op !== undefined && f.op < 0.95) && settled.op === 1;
          row(`${mode}: ${s.id} ${c.click ?? c.args?.[0]} settles in (faint at first, whole 260 ms after its first frame)`, enters, { first, settled });
          if (sectionOfSamePage) row(`${mode}: ${s.id} ${c.click} kept the page it had (no remount)`, frames.every((f) => f.same), { same: frames.map((f) => f.same).join("") });
          await sleep(450);
        }
      } catch (err) {
        row(`${mode}: ${s.id} ran`, false, String(err?.message ?? err));
        await uncaption().catch(() => {});
      }
    }

    // ── Quick picks, 50 ms apart ──
    for (const [id, setup, picks] of [
      ["settings", () => open("openDestinationPage", ["settings-page"]).then(() => clickRow("General")), ["Appearance", "Keys", "Notifications", "General", "Appearance"]],
      ["library", () => open("openDestinationPage", ["library-page"]).then(() => clickRow("Files")), ["Saved", "Skills", "Memory", "Files"]],
    ]) {
      await setup();
      const q = await ev(`window.__pe.quick(${JSON.stringify(picks.map((p) => ({ click: p })))}, 50, 320)`);
      results.quick.push({ surface: id, mode, ...q });
      row(`${mode}: ${id} picked 50 ms apart runs at most one entrance at a time`, q.maxRunning <= 1, { started: q.started, maxRunning: q.maxRunning });
      row(`${mode}: ${id} picked 50 ms apart ends whole and in place`, q.last.op === 1 && (q.last.translate === "none" || q.last.translate === "0px"), q.last);
      save();
    }
  }

  // ── Reduce motion: a short fade, no travel, in both themes ──
  if (PARTS.has("frames")) {
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }, { name: "prefers-reduced-motion", value: "reduce" }] });
    results.reduced = {};
    for (const mode of ["dark", "light"]) {
      await api.call("settings.set", { key: "ui.theme", value: mode });
      await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
      await open("openDestinationPage", ["library-page"]);
      await clickRow("Files");
      const reduced = await ev(`window.__pe.sample({ click: "Saved" }, 260)`);
      results.reduced[mode] = reduced;
      const moved = reduced.filter((f) => f.translate && f.translate !== "none" && f.translate !== "0px");
      row(`Reduce motion, ${mode}: a Library section fades without travel`, moved.length === 0 && (fade(reduced)?.op ?? 1) < 1 && reduced.at(-1).op === 1,
        { first: fade(reduced), last: reduced.at(-1), moved: moved.length, name: fade(reduced)?.name });
      await clickRow("Files");
      await sleep(500);
      const heldR = await ev(`window.__pe.hold({ click: "Skills" })`);
      for (const t of FRAMES) {
        await ev(`window.__pe.seek(${t})`);
        await caption(`${TAG} · reduce motion · ${mode} · library · ${t} ms${heldR.held ? "" : " (nothing animating: a cut)"}`);
        await shot(`reduced-${mode}-${TAG}-${String(t).padStart(3, "0")}.png`);
      }
      await uncaption();
      await ev(`window.__pe.release()`);
    }
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }, { name: "prefers-reduced-motion", value: "no-preference" }] });
  }

  // ── Replay: the section's own entrance is running, started at the pick ──
  if (PARTS.has("replay")) {
    await api.call("settings.set", { key: "ui.theme", value: "dark" });
    for (const [id, setup, pick] of [
      ["library", () => open("openDestinationPage", ["library-page"]).then(() => clickRow("Files")), "Saved"],
      ["settings", () => open("openDestinationPage", ["settings-page"]).then(() => clickRow("General")), "Appearance"],
    ]) {
      await setup();
      const r = await ev(`window.__pe.restart(${JSON.stringify({ click: pick })})`);
      const entrance = r.anims.find((a) => a.name === "rl-page-in");
      row(`replay: ${id} ${pick} runs the entrance again, started at the pick`,
        !!entrance && entrance.state === "running" && entrance.startTime !== null && entrance.startTime >= r.clickedAt, r);
      await sleep(400);
    }
  }

  // ── Session and teammate chat switch: timed, and nothing settles in ──
  await ev(`(() => { ${STORE}.getState().closePageOverlay(); return true; })()`);
  await sleep(600);
  const targets = [["session", made.ids[0], "Alpha notes"], ["session", made.ids[1], "Beta notes"], ...(mate?.id ? [["teammate", mate.id, "Scout"]] : [])];
  for (let round = 0; round < 24; round++) {
    const [kind, id, title] = targets[round % targets.length];
    const r = await ev(`(async () => { const st = ${STORE}; const host = document.querySelector('.panehost');
      const known = new Set(document.getAnimations());
      // The sidebar's row, clicked as a person does: the session's, or the teammate's in the Team list.
      const row = [...document.querySelectorAll('#app-sidebar [role="button"], #app-sidebar button, #app-sidebar a')]
        .find((e) => e.checkVisibility() && (e.textContent ?? '').trim().startsWith(${JSON.stringify(title)}));
      if (!row) return { firstFrameMs: null, started: [], missing: true };
      const slot = () => [...document.querySelectorAll('.panehost .pane-slot')].find((e) => e.checkVisibility());
      const bar = () => [...document.querySelectorAll('.panehost .panel-bar')].filter((e) => e.checkVisibility()).map((e) => e.textContent).join('|');
      const was = slot(), wasBar = bar();
      const shows = () => { const now = slot(); return (!!now && now !== was) || bar() !== wasBar; };
      const t0 = performance.now();
      row.click();
      const first = await new Promise((res) => { const tick = () => { if (shows()) res(performance.now() - t0); else if (performance.now() - t0 > 3000) res(null); else requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
      await new Promise((res) => setTimeout(res, 250));
      const started = document.getAnimations().filter((a) => !known.has(a) && host?.contains(a.effect?.target ?? null))
        .map((a) => a.animationName ?? 'script');
      return { firstFrameMs: first === null ? null : Math.round(first * 10) / 10, started }; })()`);
    results.switches.push({ kind, title, ...r });
    save();
    await sleep(300);
  }
  const times = results.switches.slice(targets.length).map((s) => s.firstFrameMs).filter((t) => t !== null).sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)];
  // A session's own fade-in on its first open plays on main too; the page entrance is what must not.
  const entrances = results.switches.flatMap((s) => s.started).filter((n) => n === 'rl-page-in');
  row("a session or teammate chat switch starts no page entrance in the panes", entrances.length === 0, { entrances, started: [...new Set(results.switches.flatMap((s) => s.started))] });
  row("session switch time (warm, first frame showing it)", true, { median, min: times[0], max: times.at(-1), n: times.length });
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
