/**
 * Temporary (tmp/speed-right-pane-report): does a long PDF scroll slower after minutes of scrolling, and
 * does closing and reopening it, or reloading the window, bring it back? Per round: frame rate over a
 * full scroll down and up, DOM nodes, listeners, JS heap, and the canvases' pixel memory.
 *
 *   LIVE_ORDER=b,b,a LIVE_PDF_MIN=6 node apps/desktop/scripts/pdf-drift-live.mjs
 *
 * Builds swap in as right-pane-live.mjs does; the first launch is a warm-up.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { manyPagesPdf } from "./pdf-fixtures.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "pdf-drift-live");
fs.mkdirSync(OUT, { recursive: true });
const ORDER = (process.env.LIVE_ORDER ?? "b,b").split(",").filter(Boolean);
const MINUTES = Number(process.env.LIVE_PDF_MIN ?? 6);
const js = JSON.stringify;
const results = { order: ORDER, minutes: MINUTES, launches: [] };
const write = () => fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(results, null, 2));
const fx = fs.mkdtempSync(path.join(os.tmpdir(), "pdf-drift-"));
const book = path.join(fx, "book.pdf");
fs.writeFileSync(book, manyPagesPdf(600));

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
const OUT_DIR = path.join(desktopRoot, "out");
async function withBuild(build, fn) {
  const from = path.join(desktopRoot, `out-${build}`);
  if (!fs.existsSync(from)) return fn();
  if (fs.existsSync(OUT_DIR)) throw new Error(`${OUT_DIR} is in the way`);
  const dist = path.join(desktopRoot, "../server/dist");
  fs.renameSync(from, OUT_DIR); fs.renameSync(`${dist}-${build}`, dist);
  try { return await fn(); } finally { fs.renameSync(OUT_DIR, from); fs.renameSync(dist, `${dist}-${build}`); }
}

async function launch(build, n, warm) {
  const L = { build, n, warm, rounds: [], notes: [] };
  results.launches.push(L);
  const app = await launchLiveApp({
    name: "pdf-drift", inspect: true, timeoutMs: 90_000, env: { REALM_HTML_MENUS: "1", REALM_LIVE_SCRATCH: "1" },
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  });
  const { page, main } = app;
  const P = (e) => page.eval(e);
  let api = null;
  try {
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await main.eval(`(() => { ${WIN}.setSize(1600, 1000); return true; })()`);
    await setupLiveSpace(page, "Live");
    api = rpc(app.ports.server, await daemonToken(app.home));
    await api.ready;
    const space = (await api.call("spaces.list", {}))[0];
    const made = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "bypassPermissions", title: "Reading" });
    await until(() => P(`!!${STORE}`), 30_000, "the store");
    await P(`(async () => { await ${STORE}.getState().openItem(${js(made.itemId)}); ${STORE}.setState({ onboardingSessionId: null }); return true; })()`);
    if (warm) return;
    const root = await P(`(() => { const s = ${STORE}.getState(); const sp = (s.spaces ?? []).find(x => x.id === s.activeSpaceId); return Object.values(sp ?? {}).find(v => typeof v === 'string' && v.startsWith('/')) ?? null })()`);
    const file = path.join(root, "book.pdf");
    fs.copyFileSync(book, file);
    const open = async () => {
      await until(() => P(`!!${STORE}`), 30_000, "the store");
      await P(`${STORE}.getState().openDocumentPath(${js(file)}, null, null, { beside: true })`);
      await until(() => P(`[...document.querySelectorAll('.pdf-view canvas')].some(c => c.getBoundingClientRect().height > 50)`), 30_000, "the book drawn");
      await sleep(1500);
    };
    const round = async (stage, i) => {
      const mid = await P(`(() => { const r = document.querySelector('.pdf-view').getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) }; })()`);
      await P(`(() => { const t = window.__ticks = []; window.__timing = true; const tick = (now) => { t.push(now); if (window.__timing) requestAnimationFrame(tick); }; requestAnimationFrame(tick); return true; })()`);
      for (const dy of [300, -300]) for (let k = 0; k < 200; k++) { await page.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: mid.x, y: mid.y, deltaX: 0, deltaY: dy }); await sleep(16); }
      await sleep(200);
      const ticks = await P(`(window.__timing = false, window.__ticks)`);
      const gaps = ticks.slice(1).map((t, j) => t - ticks[j]);
      const dom = await page.send("Memory.getDOMCounters").catch(() => null);
      const heap = await page.send("Runtime.getHeapUsage").catch(() => null);
      const view = await P(`(() => { const v = document.querySelector('.pdf-view'); const cs = [...document.querySelectorAll('canvas')]; const inPdf = cs.filter(c => c.closest('.pdf-view'));
        return { pages: document.querySelectorAll('.pdf-page').length, painted: document.querySelectorAll('.pdf-page[data-painted]').length, canvases: cs.length, pdfCanvases: inPdf.length,
          canvasMB: +(inPdf.reduce((a, c) => a + c.width * c.height * 4, 0) / 1048576).toFixed(1), allCanvasMB: +(cs.reduce((a, c) => a + c.width * c.height * 4, 0) / 1048576).toFixed(1),
          nodes: document.getElementsByTagName('*').length, pdfNodes: v ? v.getElementsByTagName('*').length : null, textSpans: v ? v.querySelectorAll('span').length : null }; })()`);
      const row = { stage, i, at: Date.now(), fps: +((ticks.length - 1) / ((ticks.at(-1) - ticks[0]) / 1000)).toFixed(1), worstGapMs: Math.round(Math.max(...gaps)), over50: gaps.filter((g) => g > 50).length,
        listeners: dom?.jsEventListeners ?? null, domNodes: dom?.nodes ?? null, documents: dom?.documents ?? null, heapMB: heap ? +(heap.usedSize / 1048576).toFixed(1) : null, ...view, load1: +os.loadavg()[0].toFixed(2) };
      L.rounds.push(row);
      console.log(`${n} ${build} ${stage} ${i}: ${js(row)}`);
    };
    await open();
    const t0 = Date.now();
    for (let i = 0; Date.now() - t0 < MINUTES * 60_000; i++) await round("long", i);
    // Close the book's tab, open it again.
    await P(`(() => { const t = [...document.querySelectorAll('.documents-tab')].find(t => t.textContent.includes('book')); t?.querySelector('.documents-tab-close, [aria-label^="Close"]')?.click(); return !!t; })()`).then((ok) => L.notes.push(`closed tab: ${ok}`));
    await sleep(1500);
    await open();
    for (let i = 0; i < 4; i++) await round("reopened", i);
    // Reload the window.
    await page.send("Page.reload", { ignoreCache: false });
    await sleep(4000);
    await until(() => P(`!!document.querySelector('.app')`), 60_000, "the app after reload");
    await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await open();
    for (let i = 0; i < 4; i++) await round("reloaded", i);
  } finally { api?.close(); await app.stop(); }
}

process.on("unhandledRejection", (err) => console.log(`unhandled: ${err?.stack ?? err}`));
for (const [i, build] of ORDER.entries()) {
  try { await withBuild(build, () => launch(build, i, i === 0)); }
  catch (err) { const L = results.launches.at(-1); if (L) L.error = String(err?.stack ?? err).slice(0, 800); console.log(`${i} ${build} failed: ${err?.stack ?? err}`); }
  write();
}
fs.rmSync(fx, { recursive: true, force: true });
process.exit(0);
