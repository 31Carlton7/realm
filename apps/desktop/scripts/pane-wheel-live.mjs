/**
 * Temporary (tmp/speed-right-pane-report): do the right pane's tab strips (`.pane-tabs`,
 * `.pane-tabs-pinned`, `.documents-tabs-scroll`) lose a scroll begun over a window-drag gap, as the
 * rail's spaces did before #1610? Real AppKit scroll events are made inside the app's process
 * (lib/wheel-poster.m, built to WHEEL_ADDON) and handed to [NSApp sendEvent:], so each goes through
 * the window's hit test. Each strip is tried as main has it (`base`) and with the strip taken out of
 * the drag region (`fix`), in one launch. Also: how much of each strip's box is a drag area, from a
 * grid of native hit tests.
 *   WHEEL_ADDON=/abs/wheel.node LIVE_OUT_DIR=out LIVE_ORDER=1,2,3 node apps/desktop/scripts/pane-wheel-live.mjs
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "pane-wheel-live");
const ADDON = process.env.WHEEL_ADDON;
fs.mkdirSync(OUT, { recursive: true });
const LAUNCHES = (process.env.LIVE_ORDER ?? "1").split(",");
const js = JSON.stringify;
const results = { launches: [] };
const write = () => fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
const fx = fs.mkdtempSync(path.join(os.tmpdir(), "pane-wheel-"));
const FIX = `.pane-tabs, .pane-tabs-pinned, .documents-tabs-scroll, .documents-tabs-pinned { -webkit-app-region: no-drag; }`;

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return { ready, call: (method, params) => new Promise((res, rej) => { const i = String(++id); pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`)))); ws.send(js({ id: i, method, params })); }), close: () => ws.close() };
}
const STORE = `(() => { if (window.__S) return window.__S; for (const el of [document.querySelector('.app'), ...document.querySelectorAll('#root *')].filter(Boolean).slice(0, 400)) {
  const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$')); if (!k) continue;
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function' && 'selectSpace' in v.getState()) return (window.__S = v); } } return null; })()`;
const WIN = `require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0]`;

async function launch(n) {
  const L = { n, strips: {}, tests: [], notes: [] };
  results.launches.push(L);
  const app = await launchLiveApp({
    name: "pane-wheel", inspect: true, timeoutMs: 90_000, env: { REALM_HTML_MENUS: "1", REALM_LIVE_SCRATCH: "1" },
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  });
  const { page, main } = app;
  const P = (e) => page.eval(e), M = (e) => main.eval(e);
  let api = null;
  try {
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await M(`(() => { ${WIN}.setSize(1440, 900); return true; })()`);
    await setupLiveSpace(page, "Live");
    api = rpc(app.ports.server, await daemonToken(app.home));
    await api.ready;
    const space = (await api.call("spaces.list", {}))[0];
    const made = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title: "Strip work" });
    const sid = made.session.id;
    await until(() => P(`!!${STORE}`), 30_000, "the store");
    await P(`(async () => { await ${STORE}.getState().openItem(${js(made.itemId)}); ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);
    // Twelve web tabs in the side panel, five of them pinned; then fourteen files in Documents beside.
    const items = [];
    for (let i = 0; i < 12; i++) {
      const b = await api.call("browsers.create", { spaceId: space.id, url: `about:blank#tab${i}` });
      await until(() => P(`${STORE}.getState().openInSidePane(${js(sid)}, ${js(b.itemId)}, { show: true })`), 10_000, "open in side pane");
      items.push(b.itemId);
    }
    for (const id of items.slice(0, 5)) await P(`(async () => { await ${STORE}.getState().pinTab(${js(id)}, true); return true; })()`).catch((e) => L.notes.push(`pin: ${e.message}`));
    const root = await P(`(() => { const s = ${STORE}.getState(); const sp = (s.spaces ?? []).find(x => x.id === s.activeSpaceId); return Object.values(sp ?? {}).find(v => typeof v === 'string' && v.startsWith('/')) ?? null })()`);
    for (let i = 0; i < 14; i++) {
      const f = path.join(root, `notes-${String(i).padStart(2, "0")}.md`);
      fs.writeFileSync(f, `# Notes ${i}\n\nSome text.\n`);
      await P(`${STORE}.getState().openDocumentPath(${js(f)}, null, null, { beside: true })`).catch((e) => L.notes.push(`open doc: ${e.message}`));
      await sleep(250);
    }
    await sleep(1500);
    // Documents as a tab of the side panel shows its own strip under the panel's.
    await P(`(async () => { const s = ${STORE}.getState(); const d = (s.items ?? []).find(i => i.spaceId === s.activeSpaceId && i.kind === 'documents'); if (d) await s.openInSidePane(${js(sid)}, d.id, { show: true }); return !!d })()`);
    await sleep(2000);
    L.installed = await M(`(() => { const w = require(${js(ADDON)}); globalThis.__wheel = { w, win: ${WIN} }; __wheel.win.setIgnoreMouseEvents(false); return w.install(); })()`);
    await P(`(() => { const st = window.__pw = { on: false, wheels: [] }; addEventListener('wheel', (e) => { if (st.on) st.wheels.push([Math.round(e.timeStamp), e.deltaX, e.deltaY]); }, { capture: true, passive: true });
      const style = document.createElement('style'); style.id = 'pw-variant'; document.head.append(style); return true; })()`);

    const SEL = { "pane-tabs": ".pane-tabs", "pane-tabs-pinned": ".pane-tabs-pinned", "documents-tabs-scroll": ".documents-tabs-scroll" };
    const geo = (sel, left) => P(`(() => { const el = [...document.querySelectorAll(${js(sel)})].find(e => e.getBoundingClientRect().width > 0); if (!el) return null; el.scrollLeft = ${left};
      const r = el.getBoundingClientRect(); const kids = [...el.children].filter(c => c.getBoundingClientRect().width > 0).map(c => c.getBoundingClientRect()).filter(c => c.right > r.left + 4 && c.left < r.right - 4);
      const mid = r.x + r.width / 2; const i = Math.max(0, kids.findIndex(c => c.right > mid)); const a = kids[i], b = kids[i + 1] ?? null;
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height), range: el.scrollWidth - el.clientWidth, left: el.scrollLeft,
        tile: a ? { x: Math.round(a.x + a.width / 2), y: Math.round(a.y + a.height / 2) } : null,
        gap: a && b ? { x: Math.round((a.right + b.left) / 2), y: Math.round(a.y + a.height / 2), w: +(b.left - a.right).toFixed(1) } : null,
        above: a ? { x: Math.round(a.x + a.width / 2), y: Math.round(r.y + 1) } : null, tabH: a ? Math.round(a.height) : null }; })()`)
      .then(async (g) => { await P(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`); await sleep(120); return g; });
    const scrollLeft = (sel) => P(`[...document.querySelectorAll(${js(sel)})].find(e => e.getBoundingClientRect().width > 0)?.scrollLeft ?? null`);
    const post = (x, y, dx) => M(`JSON.parse(__wheel.w.post(__wheel.win.getNativeWindowHandle(), ${x}, ${y}, 0, 0, 0, 0, 0, ${dx}))`);
    const hit = (x, y) => M(`__wheel.w.hit(__wheel.win.getNativeWindowHandle(), ${x}, ${y})`);

    for (const variant of ["base", "fix", "base"]) {
      await P(`(() => { document.getElementById('pw-variant').textContent = ${js(variant === "fix" ? FIX : "")}; return true; })()`);
      await sleep(800);
      for (const [name, sel] of Object.entries(SEL)) {
        const g0 = await geo(sel, 0);
        if (!g0) { L.notes.push(`${name}: not on screen`); continue; }
        (L.strips[name] ??= {}).geo = g0;
        // A grid of native hit tests over the strip's box: the share that is a drag area.
        let drag = 0, total = 0;
        for (let yy = g0.y + 1; yy < g0.y + g0.h; yy += Math.max(2, Math.floor(g0.h / 6))) for (let xx = g0.x + 1; xx < g0.x + g0.w; xx += 2) { total++; if (!/RenderWidgetHostViewCocoa/.test(await hit(xx, yy))) drag++; }
        const T = { strip: name, variant, dragShare: +(drag / Math.max(1, total)).toFixed(3), gridPoints: total, range: g0.range, gapW: g0.gap?.w ?? null, tabH: g0.tabH, stripH: g0.h };
        // One small sideways step at a time over a tab, a gap and the strip's edge above the tabs.
        const dir = -1;
        for (const spot of ["tile", "gap", "above"]) {
          let wheels = 0, px = 0, sent = 0, hitAt = null;
          for (let k = 0; k < 8; k++) {
            const g = await geo(sel, Math.round(g0.range / 2));
            const at = g?.[spot]; if (!at) continue;
            hitAt ??= await hit(at.x, at.y);
            const before = await scrollLeft(sel);
            await P(`(window.__pw.wheels = [], window.__pw.on = true)`);
            await post(at.x, at.y, 4 * dir); sent++;
            await sleep(250);
            const w = await P(`(window.__pw.on = false, window.__pw.wheels.length)`);
            wheels += w; px += Math.abs((await scrollLeft(sel)) - before);
          }
          T[spot] = { sent, pageWheels: wheels, px: Math.round(px), hit: hitAt };
        }
        // A long sideways scroll with the pointer still over a tab: tabs and gaps pass under it.
        const g = await geo(sel, 0);
        if (g?.tile && g.range > 40) {
          const before = await scrollLeft(sel);
          await P(`(window.__pw.wheels = [], window.__pw.on = true)`);
          const steps = Math.min(90, Math.floor((g.range - 8) / 4));
          let overGap = 0;
          for (let i = 0; i < steps; i++) { const r = await post(g.tile.x, g.tile.y, 4 * dir); if (!/RenderWidgetHostViewCocoa/.test(r.hitNow ?? "")) overGap++; await sleep(16); }
          await sleep(400);
          const w = await P(`(window.__pw.on = false, window.__pw.wheels.length)`);
          T.run = { sent: steps, pageWheels: w, sentOverDrag: overGap, px: Math.abs((await scrollLeft(sel)) - before), expectedPx: steps * 4 };
        }
        L.tests.push(T);
        console.log(`${n} ${variant} ${name}: ${js(T)}`);
      }
      if (n === LAUNCHES[0] && variant !== "base2") await app.screenshot(path.join(OUT, `strips-${variant}.png`)).catch(() => {});
    }
    L.views = JSON.parse(await M(`__wheel.w.counts()`));
  } catch (err) {
    await app.screenshot(path.join(OUT, `fail-${n}.png`)).catch(() => {});
    throw err;
  } finally { api?.close(); await app.stop(); }
}

process.on("unhandledRejection", (err) => console.log(`unhandled: ${err?.stack ?? err}`));
for (const n of LAUNCHES) {
  try { await launch(n); } catch (err) { results.launches.at(-1).error = String(err?.stack ?? err); console.log(`${n} failed: ${err?.stack ?? err}`); }
  write();
}
fs.rmSync(fx, { recursive: true, force: true });
process.exit(0);
