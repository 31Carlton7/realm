/**
 * Temporary (tmp/speed-rail-wheel): does a real AppKit scroll over the rail's spaces reach the page when
 * a window-drag gap is under the pointer? Real NSEvents are posted inside the app's own process
 * (scripts/lib/wheel-poster.m, built to WHEEL_ADDON) and handed to [NSApp sendEvent:] as the run loop
 * hands a trackpad's, so each goes through NSWindow's hit test with itself the current event. Each test runs on main as it is (`base`) and with `.rail-spaces` taken out of the drag
 * region (`fix`), in one launch.
 *   WHEEL_ADDON=/abs/wheel.node LIVE_OUT_DIR=out LIVE_ORDER=1,2,3 node apps/desktop/scripts/rail-wheel-live.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR;
const ADDON = process.env.WHEEL_ADDON;
fs.mkdirSync(OUT, { recursive: true });
const LAUNCHES = (process.env.LIVE_ORDER ?? "1").split(",");
const VARIANTS = (process.env.LIVE_VARIANTS ?? "base,fix").split(",");
const HEIGHT = Number(process.env.LIVE_HEIGHT ?? 760);
const RECORD = process.env.LIVE_RECORD === "1";
const js = JSON.stringify;
const results = { launches: [] };
const write = () => fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-rail-wheel-"));
const scriptFile = path.join(scriptDir, "fake.json");
fs.writeFileSync(scriptFile, js([
  { on: "WORK", emit: [{ kind: "text", text: "Reading the loader." }, { kind: "tool", name: "Bash", input: { command: "pnpm test" }, result: "ok", holdMs: 900_000 }] },
]));
const themeFile = path.join(scriptDir, "Harbor Night.json");
fs.writeFileSync(themeFile, js({ name: "Harbor Night", type: "dark", colors: {
  "editor.background": "#1d1f23", "editor.foreground": "#abb2bf", "sideBar.background": "#1b1d21", "focusBorder": "#528bff",
  "button.background": "#4d78cc", "list.activeSelectionBackground": "#2c313a", "terminal.ansiBlue": "#61afef" },
  tokenColors: [{ scope: "keyword", settings: { foreground: "#c678dd" } }] }));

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
const WIN = `require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]`;
const FIX = `.rail-spaces { -webkit-app-region: no-drag; }`;

// On main: post a list of events at their times, noting before each what the frame view's hit test
// gives at that point with no event current (a tile: the page's view; a drag gap: nothing).
const MAIN_SETUP = `(() => {
  const w = require(${js(ADDON)});
  const win = ${WIN};
  globalThis.__wheel = { w, win, installed: w.install() };
  globalThis.__seq = async (steps, via) => {
    const h = win.getNativeWindowHandle();
    const out = [];
    const t0 = Date.now();
    for (const s of steps) {
      const wait = t0 + s.at - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      const before = w.hit(h, s.x, s.y);
      const r = JSON.parse(w.post(h, s.x, s.y, s.dy, s.phase ?? 0, s.momentum ?? 0, via, s.lines ? 1 : 0));
      out.push({ at: Date.now() - t0, gap: !/RenderWidgetHostViewCocoa/.test(before), before, ...r });
    }
    await new Promise((r) => setTimeout(r, 50));
    return { out, views: JSON.parse(w.counts()) };
  };
  return globalThis.__wheel.installed;
})()`;

async function launch(n) {
  const L = { n, tests: [] };
  results.launches.push(L);
  const app = await launchLiveApp({
    name: "rail-wheel", inspect: true, timeoutMs: 60_000,
    env: { REALM_HTML_MENUS: "1", REALM_LIVE_SCRATCH: "1", REALM_FAKE_SCRIPT: scriptFile },
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  });
  const { page, main } = app;
  let api = null;
  try {
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await main.eval(`(${WIN}.setSize(1440, ${HEIGHT}), true)`);
    await setupLiveSpace(page, "Harbor");
    api = rpc(app.ports.server, await daemonToken(app.home));
    await api.ready;
    const [first] = await api.call("spaces.list", {});
    const names = ["Field notes", "Loader", "Billing", "Mobile", "Docs site", "Research", "Ops", "Design", "Hiring", "Taxes", "Garden", "Reading"];
    const colors = ["#2fae6a", "#e5488f", "#e9a23b", "#4d78cc", "#9b6cff", "#d9534f"];
    const spaces = [first];
    let opened = null;
    for (const [i, name] of names.entries()) spaces.push(await api.call("spaces.create", { profileId: first.profileId, name, icon: "folder", color: colors[i % colors.length] }));
    for (const [i, sp] of spaces.entries()) {
      const s = await api.call("sessions.create", { spaceId: sp.id, agentKind: "fake", permissionMode: "default", title: `${sp.name} task` });
      opened ??= s.itemId;
      if (i % 3 !== 2) await api.call("sessions.send", { id: s.session.id, text: "WORK" });
    }
    await until(() => page.eval(`!!document.querySelector('.app') && !!${STORE}`), 30_000, "the store");
    await page.eval(`(async () => { await ${STORE}.getState().openItem(${js(opened)}); return true; })()`).catch(() => {});
    await page.eval(`(() => { ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);
    await until(() => page.eval(`!!document.querySelector('.rail-spaces') && !document.querySelector('.onboarding-ready-shell')`), 30_000, "the rail");
    const theme = await api.call("themes.import", { path: themeFile });
    await page.eval(`(async () => { const s = ${STORE}.getState(); await s.setThemeName('dark', ${js(theme.id)}); await s.setThemeName('light', 'one'); await s.setThemePref('dark');
      await s.setReduceMotion('off'); return true; })()`);
    await until(() => page.eval(`document.querySelectorAll('.rail-spaces .rail-space').length === 13`), 30_000, "13 tiles");
    await sleep(2500);
    L.installed = await main.eval(MAIN_SETUP);
    L.zoom = await main.eval(`${WIN}.webContents.getZoomFactor()`);
    await page.eval(`(() => {
      const st = window.__rw = { on: false, frames: [], wheels: [] };
      const strip = () => document.querySelector('.rail-spaces');
      const tick = (t) => { if (st.on) st.frames.push([Math.round(t), strip().scrollTop]); requestAnimationFrame(tick); }; requestAnimationFrame(tick);
      addEventListener('wheel', (e) => { if (st.on) st.wheels.push([Math.round(e.timeStamp), e.deltaY, e.target.closest?.('.rail-space') ? 'tile' : e.target.className?.baseVal ?? String(e.target.className).slice(0, 40)]); }, { capture: true, passive: true });
      const style = document.createElement('style'); style.id = 'rw-variant'; document.head.append(style);
      return true; })()`);

    // Where a tile's centre and the gap under it sit, with the strip at `top`.
    const spots = (top) => page.eval(`(() => { const el = document.querySelector('.rail-spaces'); el.scrollTop = ${top};
      const r = el.getBoundingClientRect(); const tiles = [...el.querySelectorAll('.rail-space')].map((t) => t.getBoundingClientRect());
      const mid = r.y + r.height / 2; const i = tiles.findIndex((t) => t.bottom > mid);
      return { x: Math.round(r.x + r.width / 2), tile: Math.round(tiles[i].y + tiles[i].height / 2), gap: Math.round((tiles[i].bottom + tiles[i + 1].top) / 2),
        side: Math.round(r.x + 2), range: el.scrollHeight - el.clientHeight, top: el.scrollTop, stripH: Math.round(r.height) }; })()`)
      // Two frames, so the compositor has the new offset before a gesture latches to a scroller.
      .then(async (at) => { await page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`); await sleep(150); return at; });
    const run = async (name, variant, steps, { via = 0, shoot = false } = {}) => {
      await page.eval(`(() => { window.__rw.frames = []; window.__rw.wheels = []; window.__rw.on = true; return true; })()`);
      const frames = [];
      const onFrame = (p) => { frames.push(p.data); page.send("Page.screencastFrameAck", { sessionId: p.sessionId }).catch(() => {}); };
      if (shoot) { page.on("Page.screencastFrame", onFrame); await page.send("Page.startScreencast", { format: "jpeg", quality: 80, everyNthFrame: 1 }); }
      const startTop = await page.eval(`document.querySelector('.rail-spaces').scrollTop`);
      const sent = await main.eval(`__seq(${js(steps)}, ${via})`);
      await sleep(700);
      const pg = await page.eval(`(() => { const s = window.__rw; s.on = false; return { frames: s.frames, wheels: s.wheels, top: document.querySelector('.rail-spaces').scrollTop }; })()`);
      if (shoot) {
        await page.send("Page.stopScreencast");
        const dir = path.join(OUT, `frames-${n}-${variant}-${name}`);
        fs.mkdirSync(dir, { recursive: true });
        frames.forEach((d, i) => fs.writeFileSync(path.join(dir, `${String(i).padStart(4, "0")}.jpg`), Buffer.from(d, "base64")));
      }
      const moves = pg.frames.slice(1).map((f, i) => f[1] - pg.frames[i][1]);
      // While events were still being sent, the longest run of frames with no movement.
      const lastSendAt = pg.frames.length ? pg.frames[0][0] + sent.out.at(-1).at : 0;
      let stall = 0, run0 = null;
      for (const [i, f] of pg.frames.entries()) {
        if (i === 0 || f[0] > lastSendAt) continue;
        if (moves[i - 1] === 0) { run0 ??= pg.frames[i - 1][0]; stall = Math.max(stall, f[0] - run0); } else run0 = null;
      }
      const T = {
        name, variant, via, sent: steps.length, sentOverGap: sent.out.filter((o) => o.gap).length,
        eventWindow: sent.out.every((o) => o.eventWindow), how: sent.out[0]?.how, ignoresMouse: sent.out[0]?.ignoresMouse,
        views: sent.views, pageWheels: pg.wheels.length, wheelTargets: pg.wheels.reduce((a, w) => ({ ...a, [w[2]]: (a[w[2]] ?? 0) + 1 }), {}),
        px: Math.round(pg.top - startTop), frames: moves.length, framesMoved: moves.filter((m) => m !== 0).length, longestStallMs: stall,
        first: sent.out[0], firstDeltaY: pg.wheels[0]?.[1] ?? 0, perFrame: moves,
        perEvent: sent.out.map((o) => [o.at, o.gap ? "gap" : "tile", o.dy, o.phase, o.momentum]),
      };
      L.tests.push(T);
      console.log(`${n} ${variant} ${name} via${via}: sent ${T.sent} (over gap ${T.sentOverGap}) page wheels ${T.pageWheels} ${js(T.wheelTargets)} px ${T.px} moved ${T.framesMoved}/${T.frames} stall ${T.longestStallMs}ms views ${js(T.views)} how ${T.how} evWin ${T.eventWindow} bound ${T.first?.bound} at ${js(T.first?.inWin)}/${js(T.first?.evInWin)} ignores ${T.ignoresMouse}`);
      return T;
    };

    const win = await main.eval(`(() => { const w = ${WIN}; return { bounds: w.getContentBounds(), ignores: __wheel.win === w }; })()`);
    L.window = win;
    let geo = await spots(0);
    L.geo = geo;
    console.log(`${n} geo ${js(geo)} zoom ${L.zoom} installed ${js(L.installed)}`);
    if (geo.range < 40) throw new Error(`the strip barely scrolls: ${js(geo)}`);

    // Quiet mode makes the window ignore the mouse; see first whether that matters to an in-process event.
    geo = await spots(100);
    await run("tile-steps-ignoring", "base", Array.from({ length: 6 }, (_, i) => ({ at: i * 200, x: geo.x, y: geo.tile, dy: -2 })));
    await main.eval(`(__wheel.win.setIgnoreMouseEvents(false), true)`);

    // Which sign of a posted delta scrolls the strip down, read off the page's first wheel event.
    let dir = -1;
    for (const variant of VARIANTS) {
      await page.eval(`(() => { document.getElementById('rw-variant').textContent = ${js(variant === "fix" ? FIX : "")}; return true; })()`);
      await sleep(800);
      // One small step at a time, the strip put back between steps, so the same spot stays under the pointer.
      for (const spot of ["tile", "gap", "side"]) {
        const tally = { sent: 0, pageWheels: 0, px: 0, views: {} };
        const hits = [];
        for (let k = 0; k < 8; k++) {
          geo = await spots(100);
          const y = spot === "side" ? geo.tile : geo[spot];
          const x = spot === "side" ? geo.side : geo.x;
          hits.push(await main.eval(`__wheel.w.hit(__wheel.win.getNativeWindowHandle(), ${x}, ${y})`));
          const T = await run(`step-${spot}`, variant, [{ at: 0, x, y, dy: 2 * dir }]);
          L.tests.pop();
          if (variant === VARIANTS[0] && spot === "tile" && k === 0 && T.firstDeltaY < 0) dir = -dir;
          tally.sent++; tally.pageWheels += T.pageWheels; tally.px += T.px;
          for (const [k2, v] of Object.entries(T.views)) tally.views[k2] = (tally.views[k2] ?? 0) + v;
        }
        L.tests.push({ name: `steps-${spot}`, variant, ...tally, hit: hits[0] });
        console.log(`${n} ${variant} steps-${spot}: sent ${tally.sent} page wheels ${tally.pageWheels} px ${tally.px} views ${js(tally.views)} hit ${hits[0]}`);
      }
      // Other ways in, for the record: queued for the run loop, straight to the window (skipping NSApp,
      // so the event is not current), and through the window server to this process.
      for (const via of [1, 2, 3]) for (const spot of ["tile", "gap"]) {
        geo = await spots(100);
        await run(`step-${spot}-via${via}`, variant, [{ at: 0, x: geo.x, y: geo[spot], dy: 2 * dir }], { via });
      }

      // A long scroll with the pointer still, tiles and gaps passing under it: trackpad-sized pixel steps at 60/s.
      geo = await spots(0);
      await run("pixels", variant, Array.from({ length: Math.min(90, Math.floor((geo.range - 12) / 6)) }, (_, i) => ({ at: Math.round(i * 1000 / 60), x: geo.x, y: geo.tile, dy: 6 * dir })), { shoot: RECORD });
      // A mouse's wheel: line steps, 12 a second.
      geo = await spots(0);
      await run("lines", variant, Array.from({ length: 12 }, (_, i) => ({ at: i * 83, x: geo.x, y: geo.tile, dy: dir, lines: true })));
      // A trackpad gesture with phases, then momentum, begun over a tile and begun over a gap.
      for (const start of ["tile", "gap"]) {
        geo = await spots(0);
        const y = geo[start];
        const steps = [{ at: 0, x: geo.x, y, dy: 2 * dir, phase: 1 }];
        for (let i = 1; i <= 30; i++) steps.push({ at: i * 16, x: geo.x, y, dy: 4 * dir, phase: 2 });
        steps.push({ at: 31 * 16, x: geo.x, y, dy: 0, phase: 4 });
        steps.push({ at: 32 * 16, x: geo.x, y, dy: 4 * dir, momentum: 1 });
        for (let i = 1; i <= 30; i++) steps.push({ at: (32 + i) * 16, x: geo.x, y, dy: dir * Math.max(1, Math.round(4 * 0.9 ** i)), momentum: 2 });
        steps.push({ at: 63 * 16, x: geo.x, y, dy: 0, momentum: 3 });
        await run(`gesture-from-${start}`, variant, steps);
      }
      // Control: CDP's wheel, which goes straight to the renderer, over the gap.
      geo = await spots(100);
      const before = geo.top;
      await page.eval(`(() => { window.__rw.wheels = []; window.__rw.on = true; return true; })()`);
      for (let k = 0; k < 5; k++) await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: geo.x, y: geo.gap, deltaX: 0, deltaY: 4, pointerType: "mouse" });
      await sleep(400);
      const c = await page.eval(`(() => { window.__rw.on = false; return { wheels: window.__rw.wheels.length, top: document.querySelector('.rail-spaces').scrollTop }; })()`);
      L.tests.push({ name: "cdp-gap", variant, sent: 5, pageWheels: c.wheels, px: Math.round(c.top - before) });
      console.log(`${n} ${variant} cdp-gap: sent 5 page wheels ${c.wheels} px ${Math.round(c.top - before)}`);
      if (n === LAUNCHES[0]) {
        await page.eval(`(() => { document.querySelector('.rail-spaces').scrollTop = 120; return true; })()`);
        await sleep(300);
        await app.screenshot(path.join(OUT, `${variant}-dark.png`)).catch(() => {});
        await page.eval(`(async () => { await ${STORE}.getState().setThemePref('light'); return true; })()`);
        await sleep(1200);
        await app.screenshot(path.join(OUT, `${variant}-light.png`)).catch(() => {});
        await page.eval(`(async () => { await ${STORE}.getState().setThemePref('dark'); return true; })()`);
        await sleep(1200);
      }
    }
  } catch (err) {
    await app.screenshot(path.join(OUT, `fail-${n}.png`)).catch(() => {});
    throw err;
  } finally { api?.close(); await app.stop(); }
}

process.on("unhandledRejection", (err) => console.log(`unhandled: ${err?.stack ?? err}`));
let bad = 0;
for (const n of LAUNCHES) {
  try { await launch(n); }
  catch (err) { bad++; results.launches.at(-1).error = String(err?.stack ?? err); console.log(`${n} failed: ${err?.stack ?? err}`); if (bad === 2) break; }
  write();
}
fs.rmSync(scriptDir, { recursive: true, force: true });
process.exit(bad ? 1 : 0);
