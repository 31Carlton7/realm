/**
 * Live check: the web pane's loading grid, and the states that leave a pane empty while a page is on
 * its way.
 *
 *   pnpm build && node apps/desktop/scripts/web-loading-live.mjs
 *
 * Boots the built app quietly on a scratch home and opens a tab in a session's side pane on a local
 * server whose pages answer as slowly as each part asks. Every part samples the pane every few
 * frames — the toolbar's Stop or Reload, whether the grid is drawn and how opaque it is, whether a
 * page, the new-tab page or the error page is in the host, and whether main shows the page's view —
 * and captures the pane's rectangle through the load. While the view is hidden the DOM capture is
 * what is on screen; once main shows it, the view's own webContents is captured beside it.
 *
 *   slow     a fresh tab on a page that holds its response: the grid comes in after its hold and
 *            the page replaces it
 *   quick    a page that answers at once: no frame draws the grid
 *   stall    the head arrives at once, the body seconds later
 *   reload   Reload on a page already showing, slow to answer: the page stays, no grid
 *   stop     Stop pressed before the slow page answers, and a really blank page: nothing stuck
 *   discard  the tab hidden, its view discarded, then shown again on a slow page
 *   wave     the slow page with the wave background on, given room for the wave's redraw
 *   relaunch the app quit and reopened on the same home with the tab's page slow to answer
 *
 * Wide and narrow (the window at two widths) in Rosé Pine dark; One light for the slow part. Rows go
 * to results.json and samples to samples.json in LIVE_OUT_DIR and LIVE_OUT; LIVE_PARTS picks parts.
 */
import fs from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const outs = [...new Set([process.env.LIVE_OUT_DIR, process.env.LIVE_OUT].filter(Boolean))];
if (outs.length === 0) outs.push(path.join(os.tmpdir(), "realm-web-loading-live"));
for (const dir of outs) fs.mkdirSync(dir, { recursive: true });
const OUT = outs[0];
const PARTS = new Set((process.env.LIVE_PARTS ?? "slow,quick,return,stall,reload,stop,discard,reduced,wave,relaunch").split(",").map((s) => s.trim()).filter(Boolean));

const rows = [];
const samples = {};
const write = () => {
  for (const dir of outs) {
    fs.writeFileSync(path.join(dir, "results.json"), JSON.stringify(rows, null, 2));
    fs.writeFileSync(path.join(dir, "samples.json"), JSON.stringify(samples, null, 2));
  }
};
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (pass === false) process.exitCode = 1;
  console.log(`${pass === null ? "NOTE" : pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  write();
};

/* ── The site ─────────────────────────────────────────────────────────────────────────────────── */

const PAGE = (title) => `<!doctype html><title>${title}</title>
<style>body{margin:0;min-height:100vh;font:16px system-ui;color:#fff;background:linear-gradient(135deg,#2f6bdf,#e0457b 60%,#f6a623)}
main{padding:48px}h1{font-size:44px;margin:0 0 12px}</style><main><h1>${title}</h1><p>A page with something on it.</p></main>
<script>new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!window.__paint) window.__paint = Math.round(performance.timeOrigin + e.startTime); })
.observe({ type: "paint", buffered: true }); addEventListener("DOMContentLoaded", () => { window.__dcl = Date.now(); });</script>`;
/** How long `/restore` holds its answer: quick while the tab is set up, slow once it comes back. */
let restoreMs = 0;
/** How long `/again` holds: quick the first time, slow on the Reload. */
let againMs = 0;
const hold = (ms) => new Promise((r) => setTimeout(r, ms));
const server = createServer(async (req, res) => {
  const u = new URL(req.url, "http://x");
  const html = (body) => res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" }).end(body);
  if (u.pathname === "/slow") { await hold(Number(u.searchParams.get("ms") ?? 3000)); return html(PAGE("Slow page")); }
  if (u.pathname === "/quick") return html(PAGE("Quick page"));
  if (u.pathname === "/blank") return html("<!doctype html><title>Blank</title>");
  if (u.pathname === "/restore") { await hold(restoreMs); return html(PAGE("Restored page")); }
  if (u.pathname === "/again") { await hold(againMs); return html(PAGE("Reloaded page")); }
  if (u.pathname === "/stall") {
    res.writeHead(200, { "Content-Type": "text/html", "Cache-Control": "no-store" });
    res.write(`<!doctype html><html><head><title>Stalled page</title></head>`);
    await hold(Number(u.searchParams.get("ms") ?? 3000));
    return res.end(PAGE("Stalled page").replace(/^.*?<style>/s, "<style>"));
  }
  res.writeHead(404).end();
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const site = `http://127.0.0.1:${server.address().port}`;

/* ── The app ──────────────────────────────────────────────────────────────────────────────────── */

const ARGS = ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"];
// Background off: the wave redraws on the main thread at each theme switch and resize, which on a runner
// without a GPU holds the first grid past its limit. The wave part times the grid with it on.
const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.lowPower": false, "ui.background": "off" };

/** The browser pane on screen (a hidden tab's pane is laid out at nothing). */
const PANE = `[...document.querySelectorAll('.browser-pane')].find((p) => p.getBoundingClientRect().width > 0)`;

function session(app) {
  const { page, main } = app;
  let ws = null, id = 0;
  const rpc = async (method, params) => {
    if (!ws) { ws = new WebSocket(`ws://127.0.0.1:${app.ports.server}`, tokenProtocols(await daemonToken(app.home))); await once(ws, "open"); }
    return new Promise((res, rej) => {
      const i = String(++id);
      const onMessage = (m) => {
        const msg = JSON.parse(m.data);
        if (msg.id !== i) return;
        ws.removeEventListener("message", onMessage);
        if (msg.ok) res(msg.result); else rej(new Error(msg.error?.message));
      };
      ws.addEventListener("message", onMessage);
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  };
  /** What is in the pane right now, and whether main shows a view of one of the site's pages. */
  const probe = async () => {
    const [dom, views] = await Promise.all([
      page.eval(`(() => { const p = ${PANE}; if (!p) return null;
        const host = p.querySelector('.browser-view-host');
        const grid = host?.querySelector('.browser-connecting');
        return {
          button: p.querySelector('.browser-chrome [aria-label=Stop], .browser-chrome [aria-label=Reload]')?.getAttribute('aria-label') ?? null,
          address: p.querySelector('input[aria-label=Address]')?.value ?? null,
          // The wrapper's fade and the loader's own: main fades the wrapper, the grid fades the loader.
          // Main hides its mark under Reduce motion: in the DOM, but drawn nowhere.
          grid: grid && grid.checkVisibility() ? (Number(getComputedStyle(grid).opacity) * Number(getComputedStyle(grid.firstElementChild ?? grid).opacity)).toFixed(2) : null,
          cells: grid ? grid.querySelectorAll('.spinner-cell').length : 0,
          newTab: !!host?.querySelector('.new-tab'),
          error: !!host?.querySelector('.browser-error'),
          page: host?.hasAttribute('data-page') ?? false,
        }; })()`),
      main.eval(`require("electron").BrowserWindow.getAllWindows().flatMap((w) => w.contentView.children)
        .filter((v) => v.webContents && !v.webContents.isDestroyed() && v.webContents.getURL().startsWith(${JSON.stringify(site)}))
        .map((v) => ({ url: v.webContents.getURL().slice(${site.length}), shown: v.getVisible() }))`),
    ]);
    return { ...dom, view: views.some((v) => v.shown) };
  };
  const hostRect = () => page.eval(`(() => { const r = ${PANE}?.querySelector('.browser-view-host')?.getBoundingClientRect();
    return r ? { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } : null; })()`);
  /** The pane's rectangle as it is on screen: the DOM while the view is hidden, else the view's own. */
  const shot = async (name) => {
    const rect = await hostRect();
    const shown = (await probe()).view;
    if (shown) {
      const png = await main.eval(`(async () => { const v = require("electron").BrowserWindow.getAllWindows().flatMap((w) => w.contentView.children)
        .find((v) => v.getVisible() && v.webContents && !v.webContents.isDestroyed() && v.webContents.getURL().startsWith(${JSON.stringify(site)}));
        return v ? (await v.webContents.capturePage()).toPNG().toString("base64") : null; })()`)
        .catch(() => null);
      if (png) { fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(png, "base64")); return `${name}.png (view)`; }
    }
    if (rect) await app.screenshot(path.join(OUT, `${name}.png`), rect).catch(() => null);
    return `${name}.png`;
  };
  /** When the site's page in front painted first and reached DOMContentLoaded (epoch ms), from the page. */
  const pageTimes = () => main.eval(`(async () => { const v = require("electron").BrowserWindow.getAllWindows().flatMap((w) => w.contentView.children)
    .find((v) => v.getVisible() && v.webContents && !v.webContents.isDestroyed() && v.webContents.getURL().startsWith(${JSON.stringify(site)}));
    return v ? await v.webContents.executeJavaScript("({ paint: window.__paint ?? null, dcl: window.__dcl ?? null })") : null; })()`).catch(() => null);
  /** Sample the pane for `ms`, capturing at each of `at` (ms after the start). */
  const watch = async (key, ms, at = [], t0 = Date.now()) => {
    const seen = [];
    samples[key] = seen;
    const due = [...at];
    while (Date.now() - t0 < ms) {
      const t = Date.now() - t0;
      seen.push({ t, ...(await probe()) });
      if (due.length && t >= due[0]) { const d = due.shift(); seen.at(-1).shot = await shot(`${key}-${String(d).padStart(4, "0")}ms`); }
      if (seen.length % 10 === 0) write();
      await sleep(30);
    }
    const times = await pageTimes();
    if (times) seen.push({ t: Date.now() - t0, pagePaint: times.paint && times.paint - t0, pageDcl: times.dcl && times.dcl - t0 });
    write();
    return seen;
  };
  const go = (url) => page.eval(`(() => {
    const field = ${PANE}.querySelector('input[aria-label=Address]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, ${JSON.stringify(url)});
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.closest("form").requestSubmit();
  })()`);
  const press = (label) => page.eval(`${PANE}.querySelector('[aria-label=${label}]')?.click()`);
  const setLook = async (mode, look = {}) => {
    for (const [key, value] of Object.entries({ ...LOOK, ...look, "ui.theme": mode })) await rpc("settings.set", { key, value });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 5_000, `${mode} mode`);
    await sleep(300);
  };
  const width = async (w) => { await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${w}, 900)`); await sleep(500); };
  return { rpc, probe, shot, watch, go, press, setLook, width, close: () => ws?.close() };
}

/** The sample's summary: when the grid first drew, when the page first showed, and any frame with both. */
function summary(seen) {
  const first = (f) => seen.find(f)?.t ?? null;
  return {
    gridFrom: first((s) => s.grid !== null && Number(s.grid) > 0.05),
    pageFrom: first((s) => s.view),
    gridOverPage: seen.filter((s) => s.view && s.grid !== null).length,
    emptyWithReload: seen.filter((s) => !s.view && s.grid === null && !s.newTab && !s.error && s.button === "Reload").length,
    emptyNoGrid: seen.filter((s) => !s.view && s.grid === null && !s.newTab && !s.error).length,
    pagePaint: seen.find((s) => "pagePaint" in s)?.pagePaint ?? null,
    pageDcl: seen.find((s) => "pageDcl" in s)?.pageDcl ?? null,
    last: seen.filter((s) => !("pagePaint" in s)).at(-1),
  };
}

const launch = (env = {}, keep = false) => launchLiveApp({ name: "web-loading", inspect: true, timeoutMs: 60_000, keep, args: ARGS, env: { REALM_HTML_MENUS: "1", ...env } });

let app = await launch({}, PARTS.has("relaunch"));
let s = session(app);
const home = app.home;
try {
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await s.width(1440);
  await setupLiveSpace(app.page, "Realm");
  // CI's Macs report Reduce transparency and Reduce motion; the captures are of a Mac with both off,
  // until the reduced part turns motion back on.
  const media = (motion) => app.page.send("Emulation.setEmulatedMedia", { features: [
    { name: "prefers-reduced-transparency", value: "no-preference" }, { name: "prefers-reduced-motion", value: motion }] });
  await media("no-preference");
  await s.setLook("dark");
  await openSideTool(app.page, null, "New tab");
  await until(() => app.page.eval(`!!${PANE}?.querySelector('input[aria-label=Address]')`), 20_000, "address field");
  // The run's first capture holds the page for one to three seconds on a Linux runner; taken here, it
  // stays out of the first part's timings.
  await app.page.send("Page.captureScreenshot", { format: "png" });

  if (PARTS.has("slow")) {
    for (const [mode, w] of [["dark", 1440], ["dark", 1000], ["light", 1440]]) {
      const key = `slow-${mode}-${w}`;
      await s.setLook(mode);
      await s.width(w);
      // A fresh tab each time, so the pane has nothing to show while the page is on its way.
      if (key !== "slow-dark-1440") { await openSideTool(app.page, null, "New tab"); await until(() => app.page.eval(`!!${PANE}?.querySelector('.new-tab')`), 10_000, "a new tab"); }
      const t0 = Date.now();
      await s.go(`${site}/slow?ms=2500&k=${key}`);
      const seen = await s.watch(key, 3600, key === "slow-dark-1440" ? [150, 350, 600, 1500, 2900] : [1200, 3200], t0);
      const sm = summary(seen);
      row(`${key}: the grid shows in the empty pane while the page is on its way`, sm.gridFrom !== null && sm.gridFrom < 1500, sm);
      row(`${key}: the page replaces the grid, never under it`, sm.pageFrom !== null && sm.gridOverPage === 0 && sm.last.grid === null, sm);
      // As a new tab takes its address, main's first word can say Reload for a frame or two before the
      // load starts; the grid is still inside its hold then, so nothing different is on screen.
      row(`${key}: no frame leaves the pane empty with Reload`, sm.emptyWithReload <= 2, sm);
    }
    await s.setLook("dark");
    await s.width(1440);
  }

  if (PARTS.has("quick")) {
    await openSideTool(app.page, null, "New tab");
    await until(() => app.page.eval(`!!${PANE}?.querySelector('.new-tab')`), 10_000, "a new tab");
    const t0 = Date.now();
    await s.go(`${site}/quick`);
    const sm = summary(await s.watch("quick", 1200, [0, 150, 400], t0));
    row("quick: a page that answers at once never draws the grid", sm.gridFrom === null && sm.pageFrom !== null, sm);
    // Timed with nothing captured, so the sampler is not held up: open to seen, five times.
    const runs = [];
    for (let i = 0; i < 5; i++) {
      await openSideTool(app.page, null, "New tab");
      await until(() => app.page.eval(`!!${PANE}?.querySelector('.new-tab')`), 10_000, "a new tab");
      const t = Date.now();
      await s.go(`${site}/quick?n=${i}`);
      runs.push(summary(await s.watch(`quick-timed-${i}`, 900, [], t)));
    }
    row("quick, timed: open to seen (ms), and no grid in any of them", runs.every((r) => r.gridFrom === null && r.pageFrom !== null),
      runs.map((r) => ({ seen: r.pageFrom, dcl: r.pageDcl, paint: r.pagePaint })));
  }

  if (PARTS.has("return")) {
    // Back and forth between two tabs whose pages have painted: each shows at once, no grid.
    const click = (n) => app.page.eval(`[...document.querySelectorAll('.pane-tab-label')].filter((t) => t.textContent.includes('Quick'))[${n}]?.click()`);
    const runs = [];
    for (let i = 0; i < 5; i++) {
      await click(i % 2);
      await until(async () => (await s.probe()).view, 10_000, "a quick tab on screen");
      await sleep(400);
      const t0 = Date.now();
      await click(1 - (i % 2));
      runs.push(summary(await s.watch(`return-${i}`, 700, [], t0)));
    }
    row("return: a tab that has painted shows at once, with no grid (open to seen, ms)", runs.every((r) => r.gridFrom === null && r.pageFrom !== null),
      runs.map((r) => r.pageFrom));
  }

  if (PARTS.has("stall")) {
    await openSideTool(app.page, null, "New tab");
    await until(() => app.page.eval(`!!${PANE}?.querySelector('.new-tab')`), 10_000, "a new tab");
    await s.go(`${site}/stall?ms=2500`);
    const sm = summary(await s.watch("stall", 3600, [1200, 3200]));
    row("stall: the grid holds the pane while the body is on its way", sm.gridFrom !== null && sm.gridOverPage === 0, sm);
    row("stall: no frame leaves the pane empty with Reload", sm.emptyWithReload <= 2, sm);
  }

  if (PARTS.has("reload")) {
    againMs = 0;
    await s.go(`${site}/again`);
    await until(async () => (await s.probe()).view, 10_000, "the page on screen");
    await sleep(300);
    againMs = 2000;
    await s.press("Reload");
    const sm = summary(await s.watch("reload", 2800, [600, 1500]));
    row("reload: the page stays on screen and the grid never draws over it", sm.gridFrom === null && sm.gridOverPage === 0 && sm.last.view, sm);
  }

  if (PARTS.has("stop")) {
    await openSideTool(app.page, null, "New tab");
    await until(() => app.page.eval(`!!${PANE}?.querySelector('.new-tab')`), 10_000, "a new tab");
    await s.go(`${site}/slow?ms=4000&k=stop`);
    await sleep(700);
    await s.press("Stop");
    const sm = summary(await s.watch("stop", 1500, [1200]));
    row("stop: Stop before the page answered (state)", null, sm.last);
    row("stop: the grid goes once the load is stopped", sm.last.grid === null, sm.last);
    await s.go(`${site}/blank`);
    const blank = summary(await s.watch("blank", 1500, [1200]));
    row("blank: a really blank page shows (the view), with no grid left", blank.last.grid === null && blank.last.view, blank.last);
  }

  if (PARTS.has("discard")) {
    restoreMs = 0;
    await openSideTool(app.page, null, "New tab");
    await until(() => app.page.eval(`!!${PANE}?.querySelector('.new-tab')`), 10_000, "a new tab");
    await s.go(`${site}/restore?k=discard`);
    await until(async () => (await s.probe()).view, 10_000, "the page on screen");
    // Another tab in front, so this one is hidden, then every hidden view discarded.
    await openSideTool(app.page, null, "New tab");
    await until(() => app.page.eval(`!!${PANE}?.querySelector('.new-tab')`), 10_000, "a new tab");
    await sleep(500);
    const freed = await s.rpc("resources.free", { action: "browsers" });
    row("discard: the hidden tab's view was discarded", null, freed);
    restoreMs = 2500;
    await app.page.eval(`[...document.querySelectorAll('.pane-tab-label')].find((t) => t.textContent.includes('Restored'))?.click()`);
    const sm = summary(await s.watch("discard", 3600, [300, 1200, 3200]));
    // The pane keeps the discarded page's last state until main brings the view back and says so: a
    // frame or two, never longer.
    row("discard: the tab brought back shows the grid, not an empty pane", sm.gridFrom !== null && sm.emptyWithReload <= 2, sm);
  }

  if (PARTS.has("reduced")) {
    await media("reduce");
    await openSideTool(app.page, null, "New tab");
    await until(() => app.page.eval(`!!${PANE}?.querySelector('.new-tab')`), 10_000, "a new tab");
    const t0 = Date.now();
    await s.go(`${site}/slow?ms=2500&k=reduced`);
    const sm = summary(await s.watch("reduced", 3600, [1200], t0));
    row("reduced motion: the grid's still pattern shows, not nothing", sm.gridFrom !== null && sm.gridOverPage === 0, sm);
    await media("no-preference");
  }

  if (PARTS.has("wave")) {
    await s.setLook("dark", { "ui.background": "wave" });
    await openSideTool(app.page, null, "New tab");
    await until(() => app.page.eval(`!!${PANE}?.querySelector('.new-tab')`), 10_000, "a new tab");
    const t0 = Date.now();
    await s.go(`${site}/slow?ms=2500&k=wave`);
    const sm = summary(await s.watch("wave", 3600, [1200], t0));
    row("wave: with the wave behind it, the grid still shows while the page is on its way", sm.gridFrom !== null && sm.gridFrom < 2500, sm);
    await s.setLook("dark");
  }

  if (PARTS.has("relaunch")) {
    restoreMs = 0;
    await openSideTool(app.page, null, "New tab");
    await until(() => app.page.eval(`!!${PANE}?.querySelector('.new-tab')`), 10_000, "a new tab");
    await s.go(`${site}/restore?k=relaunch`);
    await until(async () => (await s.probe()).view, 10_000, "the page on screen");
    await sleep(1500); // the address is saved on a debounce
    s.close();
    await app.stop();
    restoreMs = 3000;
    // The first launch's userData, as a person's relaunch has: with a new one Realm owes the What's new
    // sheet, and the page loads hidden under it.
    app = await launch({ REALM_HOME: home, LIVE_USER_DATA: path.join(path.dirname(home), "userData") });
    s = session(app);
    await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
    await app.page.send("Emulation.setEmulatedMedia", { features: [
      { name: "prefers-reduced-transparency", value: "no-preference" }, { name: "prefers-reduced-motion", value: "no-preference" }] });
    await s.width(1440);
    await until(() => app.page.eval(`!!${PANE}`), 30_000, "the restored browser pane");
    const sm = summary(await s.watch("relaunch", 6500, [300, 1000, 2000, 3500, 6000]));
    // One probe can land between the page arriving and main showing its view, as in the other parts.
    row("relaunch: the restored tab shows the grid while its page is on its way", sm.gridFrom !== null && sm.emptyWithReload <= 2, sm);
  }
} catch (err) {
  row("the check ran to its end", false, String(err?.stack ?? err));
} finally {
  write();
  s.close();
  await app.stop();
  if (PARTS.has("relaunch")) fs.rmSync(path.dirname(home), { recursive: true, force: true });
  server.close();
  for (const dir of outs.slice(1)) for (const f of fs.readdirSync(OUT)) if (f.endsWith(".png")) fs.copyFileSync(path.join(OUT, f), path.join(dir, f));
}
