/**
 * Temporary (tmp/speed-rail-scroll): wheel scrolls over the rail's spaces, with each suspected cost
 * switched off in turn inside the same launch, at several window heights, with and without CPU
 * throttling.
 *   LIVE_ORDER=a,b,a,b node apps/desktop/scripts/rail-scroll-live.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR;
fs.mkdirSync(OUT, { recursive: true });
const ORDER = process.env.LIVE_ORDER.split(",");
const HEIGHTS = (process.env.LIVE_HEIGHTS ?? "760,900,1080").split(",").map(Number);
const VARIANTS = (process.env.LIVE_VARIANTS ?? "base,nomask,nohover,nospin,nodrag,opaque,none").split(",");
const THROTTLES = (process.env.LIVE_THROTTLE ?? "1,4").split(",").map(Number);
const ROUNDS = Number(process.env.LIVE_ROUNDS ?? 2);
const TRACE = process.env.LIVE_TRACE === "1";
const RECORD = process.env.LIVE_RECORD === "1";
const js = JSON.stringify;
const results = { order: ORDER, heights: HEIGHTS, variants: VARIANTS, launches: [] };
const write = () => fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-rail-scroll-"));
const scriptFile = path.join(scriptDir, "fake.json");
fs.writeFileSync(scriptFile, js([
  { on: "WORK", emit: [{ kind: "text", text: "Reading the loader." }, { kind: "tool", name: "Bash", input: { command: "pnpm test" }, result: "ok", holdMs: 900_000 }] },
  { on: "ASK", emit: [{ kind: "tool", name: "Bash", input: { command: "rm -rf build" }, needsPermission: true, asksInFullAccess: true, result: "ok" }] },
  { on: "STREAM", emit: [{ kind: "text", paceMs: 30, text: "The loader reads each file once and keeps what it found. ".repeat(3000) }] },
]));
// A made-up dark theme in VS Code's format, imported as the person's own was.
const themeFile = path.join(scriptDir, "Harbor Night.json");
fs.writeFileSync(themeFile, js({ name: "Harbor Night", type: "dark", colors: {
  "editor.background": "#1d1f23", "editor.foreground": "#abb2bf", "sideBar.background": "#1b1d21", "focusBorder": "#528bff",
  "button.background": "#4d78cc", "list.activeSelectionBackground": "#2c313a", "terminal.ansiBlue": "#61afef" },
  tokenColors: [{ scope: "keyword", settings: { foreground: "#c678dd" } }, { scope: "string", settings: { foreground: "#98c379" } }] }));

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
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const OUT_DIR = path.join(desktopRoot, "out");
async function withBuild(build, fn) {
  const from = path.join(desktopRoot, `out-${build}`);
  if (!fs.existsSync(from)) return fn();
  if (fs.existsSync(OUT_DIR)) throw new Error(`${OUT_DIR} is in the way`);
  const dist = path.join(desktopRoot, "../server/dist");
  if (!fs.existsSync(`${dist}-${build}`) || fs.existsSync(dist)) throw new Error(`the server of ${build} is missing, or ${dist} is in the way`);
  fs.renameSync(from, OUT_DIR);
  fs.renameSync(`${dist}-${build}`, dist);
  try { return await fn(); } finally { fs.renameSync(OUT_DIR, from); fs.renameSync(dist, `${dist}-${build}`); }
}
const WIN = `require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]`;

// Each variant switches exactly one thing off, by a style or a listener added for the pass and removed after.
const VARIANT_ON = {
  base: "",
  nomask: `.rail-spaces[data-dissolve] { mask-image: none !important; -webkit-mask-image: none !important; transition: none !important; }`,
  maskstill: `.rail-spaces[data-dissolve] { transition: none !important; }`,
  nohover: `.app-rail .rail-btn:hover { background: transparent !important; }`,
  nospin: `.rail-working { display: none !important; }`,
  nodrag: `.app-rail, .app-rail button { -webkit-app-region: none !important; }`,
  opaque: `.app-rail, .rail-spaces { background: var(--page) !important; }`,
  none: `.rail-spaces[data-dissolve] { mask-image: none !important; -webkit-mask-image: none !important; transition: none !important; }
    .app-rail .rail-btn:hover { background: transparent !important; } .rail-working { display: none !important; }
    .app-rail, .app-rail button { -webkit-app-region: none !important; }`,
};
const BLOCK_ENTER = new Set(["nohover", "none"]);

async function launch(build, n) {
  const L = { build, n, setups: [] };
  results.launches.push(L);
  const app = await launchLiveApp({
    name: "rail-scroll", inspect: true, timeoutMs: 60_000,
    env: { REALM_HTML_MENUS: "1", REALM_LIVE_SCRATCH: "1", REALM_FAKE_SCRIPT: scriptFile },
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  });
  const { page, main } = app;
  let api = null;
  try {
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await main.eval(`(${WIN}.setSize(1440, ${HEIGHTS[0]}), true)`);
    await setupLiveSpace(page, "Harbor");
    api = rpc(app.ports.server, await daemonToken(app.home));
    await api.ready;
    const [first] = await api.call("spaces.list", {});
    const names = ["Field notes", "Loader", "Billing", "Mobile", "Docs site", "Research", "Ops", "Design", "Hiring", "Taxes", "Garden", "Reading"];
    const colors = ["#2fae6a", "#e5488f", "#e9a23b", "#4d78cc", "#9b6cff", "#d9534f"];
    const spaces = [first];
    let opened = null;
    const idle = [];
    for (const [i, name] of names.entries()) spaces.push(await api.call("spaces.create", { profileId: first.profileId, name, icon: "folder", color: colors[i % colors.length] }));
    // Most spaces have sessions at work, a few have one waiting on the person, as a busy day looks.
    for (const [i, sp] of spaces.entries()) {
      for (let k = 0; k < 3; k++) {
        const s = await api.call("sessions.create", { spaceId: sp.id, agentKind: "fake", permissionMode: "default", title: `${sp.name} task ${k + 1}` });
        opened ??= s.itemId;
        const say = i % 4 === 3 && k === 0 ? "ASK" : i % 3 !== 2 ? "WORK" : null;
        if (!say) idle.push(s);
        if (say) await api.call("sessions.send", { id: s.session.id, text: say });
      }
    }
    await until(() => page.eval(`!!document.querySelector('.app') && !!${STORE}`), 30_000, "the store");
    await page.eval(`(async () => { await ${STORE}.getState().openItem(${js(opened)}); return true; })()`).catch(() => {});
    // Past the first-run Ready screen, as sending its first message would.
    await page.eval(`(() => { ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);
    await until(() => page.eval(`!!document.querySelector('.rail-spaces') && !document.querySelector('.onboarding-ready-shell')`), 30_000, "the rail");
    const theme = await api.call("themes.import", { path: themeFile });
    await page.eval(`(async () => { const s = ${STORE}.getState(); await s.setThemeName('dark', ${js(theme.id)}); await s.setThemeName('light', 'one'); await s.setThemePref('dark');
      await s.setBackground('sky-canyon'); await s.setPaneAlpha(0); await s.setReduceMotion('off'); return true; })()`);
    await until(() => page.eval(`document.querySelectorAll('.rail-spaces .rail-space').length === 13 && document.querySelectorAll('.rail-working').length >= 5`), 30_000, "13 tiles with working marks");
    await sleep(4000);
    Object.assign(L, await page.eval(`(() => { const s = ${STORE}.getState(); return { theme: s.themeNames, background: s.background, paneAlpha: s.paneAlpha,
      working: document.querySelectorAll('.rail-working').length, badges: document.querySelectorAll('.rail-space .sb-badge').length, held: s.heldSpaces.length }; })()`));
    await page.eval(`(() => { const st = window.__rs = { on: false, t: [], loaf: [], rpc: {}, renders: 0, enter: 0 };
      const tick = (t) => { if (st.on) st.t.push(t); requestAnimationFrame(tick); }; requestAnimationFrame(tick);
      new PerformanceObserver((l) => { for (const e of l.getEntries()) if (st.on) st.loaf.push(Math.round(e.duration)); }).observe({ type: 'long-animation-frame' });
      const send = WebSocket.prototype.send;
      WebSocket.prototype.send = function (d) { if (st.on) { try { const m = JSON.parse(d).method; if (m) st.rpc[m] = (st.rpc[m] ?? 0) + 1; } catch {} } return send.call(this, d); };
      const block = (e) => { if (st.block && e.target.closest?.('.rail-spaces')) e.stopPropagation(); };
      addEventListener('pointerover', (e) => { if (st.on && e.target.closest?.('.rail-space')) st.enter++; block(e); }, true);
      addEventListener('pointerout', block, true);
      const style = document.createElement('style'); style.id = 'rs-variant'; document.head.append(style);
      new MutationObserver(() => { if (st.on) st.renders++; }).observe(document.querySelector('.rail-spaces'), { subtree: true, attributes: true, childList: true, characterData: true });
      return true; })()`);
    let events = [], finished = null;
    page.on("Tracing.dataCollected", (p) => events.push(...p.value));
    page.on("Tracing.tracingComplete", () => finished?.());
    const wheel = (x, y, deltaY) => page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x, y, deltaX: 0, deltaY, pointerType: "mouse" });
    for (const h of HEIGHTS) {
      await main.eval(`(${WIN}.setSize(1440, ${h}), true)`);
      await sleep(1200);
      const geo = await page.eval(`(() => { const el = document.querySelector('.rail-spaces'); const r = el.getBoundingClientRect(); el.scrollTop = 0;
        return { h: innerHeight, x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), stripH: Math.round(r.height), range: el.scrollHeight - el.clientHeight, dissolve: el.dataset.dissolve }; })()`);
      const S = { height: h, geo, passes: [] };
      L.setups.push(S);
      if (geo.range < 4) { console.log(`${n} ${build} h${h}: no overflow (${js(geo)})`); continue; }
      const pass = async (variant, throttle, traced, shoot, live = false) => {
        await page.send("Emulation.setCPUThrottlingRate", { rate: throttle });
        await page.eval(`(() => { document.getElementById('rs-variant').textContent = ${js(VARIANT_ON[variant])}; window.__rs.block = ${BLOCK_ENTER.has(variant)}; document.querySelector('.rail-spaces').scrollTop = 0; return true; })()`);
        await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: geo.x, y: geo.y, pointerType: "mouse" });
        await sleep(600);
        if (traced) {
          events = [];
          await page.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { recordMode: "recordAsMuchAsPossible",
            includedCategories: ["toplevel", "devtools.timeline", "disabled-by-default-devtools.timeline", "cc", "benchmark", "input"] } });
        }
        const frames = [];
        const onFrame = (p) => { frames.push(p.data); page.send("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {}); };
        if (shoot) { page.on("Page.screencastFrame", onFrame); await page.send("Page.startScreencast", { format: "jpeg", quality: 80, everyNthFrame: 1 }); }
        await page.eval(`(() => { const s = window.__rs; s.t = []; s.loaf = []; s.rpc = {}; s.renders = 0; s.enter = 0; s.on = true; console.timeStamp('rs-start'); return true; })()`);
        // Down the whole range and back up, twice, in trackpad-sized steps at 60 a second.
        const step = 12, ticks = Math.max(8, Math.ceil(geo.range / step) + 6), t0 = Date.now(), sends = [];
        let k = 0;
        for (let rep = 0; rep < 2; rep++) for (const dir of [1, -1]) for (let i = 0; i < ticks; i++) {
          k++;
          const wait = t0 + k * (1000 / 60) - Date.now();
          if (wait > 0) await sleep(wait);
          sends.push(wheel(geo.x, geo.y, dir * step));
        }
        await Promise.all(sends);
        await sleep(400);
        const r = await page.eval(`(() => { const s = window.__rs; s.on = false; console.timeStamp('rs-end'); return { t: s.t, loaf: s.loaf, rpc: s.rpc, renders: s.renders, enter: s.enter, top: document.querySelector('.rail-spaces').scrollTop }; })()`);
        if (shoot) { await page.send("Page.stopScreencast"); page.off?.("Page.screencastFrame", onFrame); }
        const gaps = r.t.slice(1).map((x, i) => x - r.t[i]).sort((a, b) => a - b);
        const span = (r.t.at(-1) - r.t[0]) / 1000;
        const P = { variant, live, throttle, sent: sends.length, fps: +(gaps.length / span).toFixed(1), p95: +gaps[Math.floor(gaps.length * 0.95)].toFixed(1),
          worst: +gaps.at(-1).toFixed(1), over25: gaps.filter((g) => g > 25).length, loaf: r.loaf.length, loafMs: r.loaf.reduce((a, b) => a + b, 0),
          rpc: r.rpc, mutations: r.renders, enters: r.enter };
        if (traced) {
          const done = new Promise((res) => { finished = res; });
          await page.send("Tracing.end");
          await done;
          const mark = (name) => events.find((e) => e.name === "TimeStamp" && js(e.args ?? {}).includes(name));
          const from = mark("rs-start"), to = mark("rs-end");
          if (from && to) {
            const inWin = events.filter((e) => e.ts >= from.ts && e.ts <= to.ts && e.ph === "X");
            const mine = inWin.filter((e) => e.pid === from.pid && e.tid === from.tid);
            const sec = (to.ts - from.ts) / 1e6;
            const per = (list, name) => +(list.filter((e) => e.name === name).reduce((a, e) => a + e.dur, 0) / 1000 / sec).toFixed(1);
            const cnt = (list, name) => +(list.filter((e) => e.name === name).length / sec).toFixed(1);
            P.trace = { styleMsPerS: per(mine, "UpdateLayoutTree"), layoutMsPerS: per(mine, "Layout"), prePaintMsPerS: per(mine, "PrePaint"), paintMsPerS: per(mine, "Paint"),
              paintsPerS: cnt(mine, "Paint"), commitMsPerS: per(mine, "Commit") || per(mine, "ProxyMain::BeginMainFrame::commit"), mainTaskMsPerS: per(mine, "ThreadControllerImpl::RunTask"),
              rasterMsPerS: per(inWin.filter((e) => e.pid === from.pid), "RasterTask"), gpuRasterMsPerS: per(inWin, "GpuRasterization"),
              mainScrollUpdates: cnt(mine, "InputHandlerProxy::HandleGestureScroll") , };
            if (shoot !== "nosave") fs.writeFileSync(path.join(OUT, `trace-${n}-${build}-h${h}-${live ? "live-" : ""}${variant}-x${throttle}.json`), js({ traceEvents: events.filter((e) => e.pid === from.pid) }));
          }
        }
        if (shoot && frames.length) {
          const dir = path.join(OUT, `frames-${build}-h${h}-${variant}`);
          fs.mkdirSync(dir, { recursive: true });
          frames.forEach((d, i) => fs.writeFileSync(path.join(dir, `${String(i).padStart(4, "0")}.jpg`), Buffer.from(d, "base64")));
        }
        S.passes.push(P);
        console.log(`${n} ${build} h${h} ${live ? "live-" : ""}${variant} x${throttle}: fps ${P.fps} p95 ${P.p95} worst ${P.worst} >25 ${P.over25} loaf ${P.loaf}/${P.loafMs}ms rpc ${js(P.rpc)} mut ${P.mutations} enters ${P.enters}${P.trace ? " " + js(P.trace) : ""}`);
      };
      for (const throttle of THROTTLES) for (let round = 0; round < ROUNDS; round++) {
        const order = round % 2 ? [...VARIANTS].reverse() : VARIANTS;
        for (const v of order) await pass(v, throttle, false, false);
      }
      if (TRACE) for (const v of ["base", "nomask", "nodrag", "none"]) if (VARIANTS.includes(v)) await pass(v, 4, true, false);
      // The same scroll while three sessions write at once, one of them on screen.
      if (process.env.LIVE_STREAM === "1" && h === HEIGHTS.at(-1)) {
        const here = await api.call("sessions.create", { spaceId: first.id, agentKind: "fake", permissionMode: "default", title: "Harbor writing" });
        await page.eval(`(async () => { await ${STORE}.getState().openItem(${js(here.itemId)}); return true; })()`);
        for (const s of [here, ...idle.slice(0, 2)]) await api.call("sessions.send", { id: s.session.id, text: "STREAM" });
        await sleep(2500);
        for (const throttle of THROTTLES) for (const v of ["base", "none", "none", "base"]) await pass(v, throttle, false, false, true);
        await pass("base", 4, true, false, true);
      }
      if (RECORD && h === HEIGHTS[0]) await pass("base", 1, false, true);
      await page.send("Emulation.setCPUThrottlingRate", { rate: 1 });
      if (n <= 2) await app.screenshot(path.join(OUT, `${n}-${build}-h${h}-dark.png`)).catch(() => {});
    }
    if (n <= 2) {
      await page.eval(`(async () => { await ${STORE}.getState().setThemePref('light'); return true; })()`);
      await sleep(1500);
      await app.screenshot(path.join(OUT, `${n}-${build}-light.png`)).catch(() => {});
    }
  } catch (err) {
    await app.screenshot(path.join(OUT, `fail-${n}-${build}.png`)).catch(() => {});
    L.dom = await page.eval(`document.body.className + ' ' + [...document.querySelectorAll('[class*=onboarding]')].map((e) => e.className).slice(0, 5).join('|')`).catch(() => null);
    throw err;
  } finally { api?.close(); await app.stop(); }
}

let bad = 0;
for (const [i, entry] of ORDER.entries()) {
  try { await withBuild(entry, () => launch(entry, i + 1)); }
  catch (err) { bad++; results.launches.at(-1).error = String(err?.stack ?? err); console.log(`${i + 1} ${entry} failed: ${err?.stack ?? err}`); if (i < 2 && bad === 2) break; }
  write();
}
fs.rmSync(scriptDir, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
