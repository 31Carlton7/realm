/**
 * How long a hover takes to show, surface by surface, with a real pointer, in light and dark.
 *
 *   pnpm build && node apps/desktop/scripts/hover-latency-live.mjs
 *
 * For each surface the pointer is parked off it, then moved onto it with Input.dispatchMouseEvent.
 * In the page, a sampler reads the surface's hover property (its fill, or a revealed part's opacity)
 * on every animation frame, and window-level capture/bubble listeners time the synchronous work every
 * `pointerover` listener does (the tooltip layer, React's enter handlers). Each surface is measured
 * twice: as shipped, and with every transition zeroed, which separates what CSS timing costs from
 * what the main thread costs. Long tasks over the run are counted too.
 *
 * Rows go to results.json in LIVE_OUT_DIR / LIVE_OUT: per surface, ms and frames from the pointerover
 * to the first changed frame and to the settled value, and the pointerover's listener time (tipMs is
 * the tooltip layer's share). Then the tooltip itself: still shown after its wait, with the title held
 * from the pointer's arrival, captured as <mode>-tooltip.png.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-hover-latency-live");
fs.mkdirSync(OUT, { recursive: true });
const TITLE = "Search migration";
const ROUNDS = 5;

const rows = [];
const row = (name, observed) => {
  rows.push({ name, observed });
  console.log(`ROW ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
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

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-hover-latency-script-"));
const script = path.join(scratch, "script.json");
fs.writeFileSync(script, JSON.stringify([
  { on: "Plan the search migration", emit: [{ kind: "text", text: "Three steps: copy the rows into SQLite, run both stores side by side, then switch reads over." }] },
]));

// A scratch HOME keeps Memory, Skills and Accounts off the real ~/.claude and ~/.codex.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "realm-hover-latency-home-"));
const app = await launchLiveApp({
  name: "hover-latency",
  env: { HOME: home, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: script },
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
});
const page = app.page;
const mouse = (type, x, y) => page.send("Input.dispatchMouseEvent", { type, x, y });
const VISIBLE = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const rectOf = (expr) => page.eval(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);

/** Installed once: the pointerover listener timer and the long-task counter. */
const PROBE = `(() => {
  if (window.__hl) return true;
  const hl = window.__hl = { overs: [], longs: [] };
  window.addEventListener("pointerover", (e) => { hl.overStart = performance.now(); hl.overStamp = e.timeStamp; }, { capture: true });
  /* Registered after the tooltip layer's document capture listener, so it runs right after it. */
  document.addEventListener("pointerover", () => { hl.tipEnd = performance.now(); }, { capture: true });
  window.addEventListener("pointerover", () => { const now = performance.now(); hl.overs.push({ at: hl.overStart, stamp: hl.overStamp, js: now - hl.overStart, tip: (hl.tipEnd ?? now) - hl.overStart }); }, { capture: false });
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) hl.longs.push({ at: e.startTime, ms: e.duration }); }).observe({ type: "longtask", buffered: false }); } catch {}
  return true;
})()`;

/** Samples `read()` every frame for `ms`, starting now; the pointer is moved while it runs. */
const SAMPLE = (expr, prop, pseudo, ms) => `(() => new Promise((done) => {
  const el = ${expr}; if (!el) return done(null);
  const read = () => getComputedStyle(el, ${pseudo ? JSON.stringify(pseudo) : "null"}).getPropertyValue(${JSON.stringify(prop)}).trim();
  const hl = window.__hl; hl.overs.length = 0; hl.longs.length = 0;
  const rest = read(); const t0 = performance.now(); const out = [];
  const tick = (ts) => { out.push({ t: ts, v: read() }); if (performance.now() - t0 < ${ms}) requestAnimationFrame(tick); else done({ rest, out, overs: hl.overs.slice(), longs: hl.longs.slice() }); };
  requestAnimationFrame(tick);
}))()`;

function analyse(s) {
  if (!s) return null;
  const over = s.overs.find(Boolean);
  const final = s.out.at(-1).v;
  if (!over) return { changed: false, rest: s.rest, final, note: "no pointerover" };
  const after = s.out.filter((x) => x.t >= over.stamp - 1);
  const firstIdx = after.findIndex((x) => x.v !== s.rest);
  const settleIdx = after.findIndex((x) => x.v === final);
  return {
    rest: s.rest, final, changed: s.rest !== final,
    toFirstMs: firstIdx < 0 ? null : +(after[firstIdx].t - over.stamp).toFixed(1), firstFrame: firstIdx < 0 ? null : firstIdx + 1,
    toSettleMs: settleIdx < 0 ? null : +(after[settleIdx].t - over.stamp).toFixed(1), settleFrame: settleIdx < 0 ? null : settleIdx + 1,
    intermediate: [...new Set(after.slice(0, Math.max(0, settleIdx)).map((x) => x.v))].filter((v) => v !== s.rest).length,
    overJsMs: +s.overs.reduce((a, o) => a + o.js, 0).toFixed(2), tipMs: +s.overs.reduce((a, o) => a + o.tip, 0).toFixed(2), overs: s.overs.length,
    longTasks: s.longs.map((l) => +l.ms.toFixed(1)),
  };
}

const med = (xs) => { const v = xs.filter((x) => x != null).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };

/** One surface: park off it, move on, sample; ROUNDS times, shipped and with transitions zeroed. */
async function measureSurface(label, hoverExpr, reads, park) {
  const r = await rectOf(hoverExpr);
  if (!r || !r.width) { row(`${label}: not on screen`, null); return; }
  const x = r.x + Math.min(r.width / 2, 30), y = r.y + r.height / 2;
  for (const variant of ["shipped", "transitions zeroed"]) {
    const zero = variant === "transitions zeroed";
    await page.eval(`(() => { let s = document.getElementById("hl-zero"); if (${zero}) { if (!s) { s = document.createElement("style"); s.id = "hl-zero"; s.textContent = "*, *::before, *::after { transition-duration: 0s !important; transition-delay: 0s !important; }"; document.head.append(s); } } else s?.remove(); return true; })()`);
    for (const [prop, expr, pseudo] of reads) {
      const runs = [];
      for (let i = 0; i < ROUNDS; i++) {
        await mouse("mouseMoved", ...park);
        await sleep(450);
        const sampling = page.eval(SAMPLE(expr, prop, pseudo, 420));
        await sleep(40);
        await mouse("mouseMoved", x, y);
        runs.push(analyse(await sampling));
      }
      const ok = runs.filter(Boolean);
      row(`${label} [${prop}${pseudo ? " " + pseudo : ""} of ${expr.slice(0, 60)}] ${variant}`, {
        rest: ok[0]?.rest, final: ok[0]?.final, changed: ok.some((o) => o.changed),
        toFirstMs: med(ok.map((o) => o.toFirstMs)), toSettleMs: med(ok.map((o) => o.toSettleMs)),
        firstFrame: med(ok.map((o) => o.firstFrame)), settleFrame: med(ok.map((o) => o.settleFrame)),
        intermediateFrames: med(ok.map((o) => o.intermediate)), overJsMs: med(ok.map((o) => o.overJsMs)), tipMs: med(ok.map((o) => o.tipMs)),
        maxOverJsMs: Math.max(0, ...ok.map((o) => o.overJsMs ?? 0)), longTasks: ok.flatMap((o) => o.longTasks ?? []),
      });
    }
  }
  await page.eval(`(document.getElementById("hl-zero")?.remove(), true)`);
}

try {
  await setupLiveSpace(page, "Realm");
  await page.eval("location.reload()").catch(() => {});
  await until(() => page.eval(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  // The runner's Mac may ask for reduced motion, which stops every transition this measures.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  const found = await page.eval(`(() => { const root = document.getElementById('root'); const key = Object.keys(root).find((k) => k.startsWith('__reactContainer$'));
    const stack = [root[key]]; while (stack.length) { const f = stack.pop(); if (!f) continue; const v = f.memoizedProps?.value;
      if (v && typeof v.getState === 'function' && typeof v.getState().openDocuments === 'function') { window.__hlStore = v; return true; }
      if (f.child) stack.push(f.child); if (f.sibling) stack.push(f.sibling); } return false; })()`);
  if (!found) throw new Error("no store under React's root");

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  // Realm sets the window's reduced-motion answer itself and can overwrite the emulation above, so the
  // app is told too.
  await api.call("settings.set", { key: "ui.reduceMotion", value: "off" });
  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  for (const t of ["Index rebuild", "Billing export", "Cache warmup"]) await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: t, permissionMode: "default" });
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: TITLE, permissionMode: "default" });
  await until(() => page.eval(`(() => { const r = [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${JSON.stringify(TITLE)})); if (!r) return false; r.click(); return true; })()`), 20_000, "the session row");
  await sleep(800);
  await api.call("sessions.send", { id: session.id, text: "Plan the search migration.", attachments: [], mentions: [] });
  await until(() => page.eval(`/switch reads over/.test(document.body.textContent)`), 30_000, "the reply");

  const store = (expr) => `window.__hlStore.getState().${expr}`;
  const env = await page.eval(store(`sessions[${JSON.stringify(session.id)}]?.environmentId ?? null`));
  await page.eval(`(${store(`openDocuments(${JSON.stringify(env)}, null, { sessionId: ${JSON.stringify(session.id)} })`)}, true)`);
  const sideLeaf = await until(() => page.eval(`(() => { const walk = (n) => n.type === 'leaf' ? (n.tabs ? n.id : null) : n.children.map(walk).find(Boolean) ?? null; return walk(${store("layout")}); })()`), 10_000, "the side pane");
  await page.eval(`(${store(`newTerminal(${JSON.stringify(sideLeaf)})`)}, true)`);
  await until(() => page.eval(`document.querySelectorAll('[data-leaf-id="${sideLeaf}"] .pane-tab').length >= 2`), 10_000, "two tabs").catch(() => null);
  await sleep(1000);
  await page.eval(PROBE);
  row("motion", await page.eval(`(() => { const t = document.querySelector(".pane-tab"); const s = t && getComputedStyle(t); return { reduce: matchMedia("(prefers-reduced-motion: reduce)").matches, tabTransition: s ? s.transitionProperty + " " + s.transitionDuration : null }; })()`));

  const theme = async (mode) => {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await sleep(600);
  };
  const PARK = [720, 520];
  const IDLE_TAB = VISIBLE(`[data-leaf-id="${sideLeaf}"] .pane-tab:not([data-active])`);
  const OTHER_ROW = `[...document.querySelectorAll('.item-list .item')].find((i) => i.textContent.includes("Billing export"))`;
  for (const mode of ["light", "dark"]) {
    await theme(mode);
    row(`${mode} reduced motion`, await page.eval(`matchMedia("(prefers-reduced-motion: reduce)").matches`));
    const measure = (label, ...rest) => measureSurface(`${mode} ${label}`, ...rest);
    await measure("inactive pane tab", IDLE_TAB, [["background-color", IDLE_TAB], ["opacity", `(${IDLE_TAB})?.querySelector('.pane-tab-close')`]], PARK);
    await measure("active pane tab ×", VISIBLE(`[data-leaf-id="${sideLeaf}"] .pane-tab[data-active] .pane-tab-close`),
      [["opacity", VISIBLE(`[data-leaf-id="${sideLeaf}"] .pane-tab[data-active] .pane-tab-close`), "::before"]], PARK);
    await measure("sidebar session row", `(${OTHER_ROW})?.querySelector('.item-row')`,
      [["opacity", OTHER_ROW, "::before"], ["opacity", `(${OTHER_ROW})?.querySelector('.item-actions')`]], PARK);
    await measure("sidebar space head", VISIBLE("button.sb-space-open"), [["background-color", VISIBLE("button.sb-space-open")]], PARK);
    await measure("rail space", VISIBLE(".app-rail .rail-space[aria-pressed='false'], .app-rail .rail-btn:not([aria-pressed='true'])"),
      [["background-color", VISIBLE(".app-rail .rail-space[aria-pressed='false'], .app-rail .rail-btn:not([aria-pressed='true'])")]], PARK);
    await measure("top strip icon button", VISIBLE(`[data-leaf-id="${sideLeaf}"] .panel-bar .panel-actions .icon-btn`),
      [["background-color", VISIBLE(`[data-leaf-id="${sideLeaf}"] .panel-bar .panel-actions .icon-btn`)]], PARK);
    await measure("prompter +", VISIBLE('.composer .composer-attach[aria-label="Add"]'), [["background-color", VISIBLE('.composer .composer-attach[aria-label="Add"]')]], [720, 300]);
    // The tooltip still comes, after its wait, and the system's is held off from the first frame.
    {
      const btn = VISIBLE('.composer .composer-attach[aria-label="Add"]');
      const r = await rectOf(btn);
      await mouse("mouseMoved", 720, 300);
      await sleep(700);
      await page.eval(`(() => { const b = ${btn}; window.__hlTitle = null; window.addEventListener("pointerover", () => { window.__hlTitle ??= b.getAttribute("title"); }, { once: true }); return true; })()`);
      await mouse("mouseMoved", r.x + r.width / 2, r.y + r.height / 2);
      await sleep(80);
      const early = await page.eval(`!!document.querySelector(".tooltip[data-open]")`);
      await sleep(400);
      row(`${mode} tooltip on the prompter +`, await page.eval(`(() => { const t = document.querySelector(".tooltip"); const b = ${btn};
        return { openAt80ms: ${early}, open: t.hasAttribute("data-open"), label: t.querySelector(".tooltip-label").textContent, titleInTheArrivalEvent: window.__hlTitle, titleWhileShown: b.getAttribute("title") }; })()`));
      await app.screenshot(path.join(OUT, `${mode}-tooltip.png`), { x: Math.max(0, r.x - 160), y: Math.max(0, r.y - 120), width: 360, height: 220 });
      await mouse("mouseMoved", 720, 300);
      await sleep(700);
    }
    // Where the pointerover time goes on a titled button: a sampled CPU profile over ten hovers.
    {
      const btn = VISIBLE('.composer .composer-attach[aria-label="Add"]');
      const r = await rectOf(btn);
      await page.send("Profiler.enable");
      await page.send("Profiler.setSamplingInterval", { interval: 100 });
      await page.send("Profiler.start");
      for (let i = 0; i < 10; i++) { await mouse("mouseMoved", 720, 300); await sleep(250); await mouse("mouseMoved", r.x + r.width / 2, r.y + r.height / 2); await sleep(250); }
      const { profile } = await page.send("Profiler.stop");
      const self = new Map(); const dt = profile.timeDeltas; const byId = new Map(profile.nodes.map((n) => [n.id, n]));
      profile.samples.forEach((id, i) => { const n = byId.get(id); const f = n.callFrame; const k = `${f.functionName || "(anon)"} ${f.url.split("/").pop()}:${f.lineNumber + 1}`; self.set(k, (self.get(k) ?? 0) + (dt[i] ?? 0) / 1000); });
      row(`${mode} cpu self time over ten hovers of the prompter + (ms)`, [...self].filter(([k]) => !/\(idle\)|\(program\)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${v.toFixed(1)} ${k}`));
    }
  }
  api.close();
} catch (err) {
  row("the check ran to its end", String(err?.stack ?? err));
  process.exitCode = 1;
} finally {
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
  fs.rmSync(home, { recursive: true, force: true });
}
