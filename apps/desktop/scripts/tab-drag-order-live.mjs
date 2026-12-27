/**
 * Live check that dragging a side-panel tab along its strip reorders it, in a strip whose tabs fit and
 * in one of 15 that runs over.
 *
 *   pnpm build && LIVE_OUT_DIR=<dir> node apps/desktop/scripts/tab-drag-order-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, opens a session with its
 * Documents tab and blank pages beside it, and drags with Input.setInterceptDrags and
 * Input.dispatchDragEvent (dragEnter, several dragOvers, drop), then releases the mouse. A capture
 * listener on the window records every drop and dragend, so each try says whether the drop reached the
 * strip. Each case runs 5 times and records started / drop delivered / order moved, and passes only when
 * all three are 5: every drag starts, its drop reaches the strip, and the store's tab order and the
 * strip's DOM order are both the expected one.
 *
 * The cases land past the middle of a tab, so the move is "after it": never the near half of the next
 * tab, which is where the dragged tab already stands. The drop point is kept clear of the strip's ends,
 * where the dissolve is and where Chromium scrolls a scroller under a drag.
 *   fits-one    3 tabs, panel wide: the first tab dropped just past the middle of the second
 *   fits        3 tabs, panel wide: the first tab dropped past the middle of the third
 *   over-wide   15 tabs, panel wide, scrolled to the start: a tab dropped past the middle of the one two on
 *   over-end    15 tabs, the strip about 326 px wide and scrolled to the end: the first tab in full view
 *               dropped past the middle of the next, as the 3.2.0 release check dragged
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-tab-drag-order");
fs.mkdirSync(OUT, { recursive: true });
const TRIES = 5;
const W = 1920, H = 1000;
const STEP_MS = 20_000;
const deadline = (p, ms, what) => {
  let t;
  return Promise.race([p, new Promise((_, rej) => { t = setTimeout(() => rej(new Error(`no answer after ${ms}ms: ${what}`)), ms); })]).finally(() => clearTimeout(t));
};

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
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
    ready: deadline(new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", () => rej(new Error("rpc socket"))); }), STEP_MS, "rpc open"),
    call: (method, params) => deadline(new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }), STEP_MS, method),
    close: () => ws.close(),
  };
}

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const S = `${STORE}.getState()`;
const PANEL = `document.querySelector(".panel[data-tabbed]")`;
const STRIP = `${PANEL}?.querySelector(".pane-tabs[role=tablist]")`;
const tabEl = (id) => `${STRIP}.querySelector(':scope > .pane-tab[data-id="${id}"]')`;

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-tab-drag-home-"));
const ARGS = ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"];
const app = await launchLiveApp({ name: "tab-drag-order", inspect: true, timeoutMs: 60_000, args: ARGS,
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" } });
process.once("SIGTERM", () => { app.stop().finally(() => process.exit(143)); setTimeout(() => process.exit(143), 10_000).unref(); });
const ev = (expr) => deadline(app.page.eval(expr), STEP_MS, expr.replace(/\s+/g, " ").slice(0, 90));
const send = (method, params) => deadline(app.page.send(method, params), STEP_MS, method);
const mouse = (type, p, extra = {}) => send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, ...extra });
let intercepted = null;
app.page.on("Input.dragIntercepted", (e) => intercepted?.(e));

async function shot(name) {
  const { data } = await send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, "base64"));
}

const panelLeaf = () => ev(`(() => { const find = (l) => l.type === "leaf" ? (l.tabs ? l : null) : l.children.map(find).find(Boolean) ?? null; return find(${S}.layout)?.id ?? null; })()`);
const storeOrder = (leaf) => ev(`(() => { const find = (l) => l.type === "leaf" ? (l.id === ${JSON.stringify(leaf)} ? l : null) : l.children.map(find).find(Boolean) ?? null; return find(${S}.layout)?.tabs ?? []; })()`);
const domOrder = () => ev(`[...(${STRIP}?.querySelectorAll(":scope > .pane-tab") ?? [])].map((t) => t.dataset.id)`);
const tabCount = () => ev(`${PANEL}?.querySelectorAll(".pane-tab").length ?? 0`);
const titleOf = (id) => ev(`${tabEl(id)}?.querySelector(".pane-tab-title")?.textContent?.trim() ?? null`);
const stripBox = () => ev(`(() => { const s = ${STRIP}; const r = s.getBoundingClientRect(); return { left: r.left, right: r.right, w: Math.round(r.width),
  scrollLeft: Math.round(s.scrollLeft), max: s.scrollWidth - s.clientWidth, overflow: s.scrollWidth - s.clientWidth > 1,
  band: parseFloat(getComputedStyle(s).getPropertyValue("--fade-w")) || 0,
  showAll: [...(${PANEL}?.querySelectorAll("button") ?? [])].some((b) => /show all tabs/i.test((b.getAttribute("aria-label") ?? "") + b.title + b.textContent)) }; })()`);
const rect = (id) => ev(`(() => { const r = ${tabEl(id)}.getBoundingClientRect(), l = ${tabEl(id)}.querySelector(".pane-tab-label").getBoundingClientRect();
  return { left: r.left, right: r.right, width: r.width, y: r.top + r.height / 2, labelX: l.left + l.width / 2 }; })()`);

/** Every drop and dragend in the window, seen first (capture), with where it went. */
const listen = () => ev(`(() => { if (window.__dragLog) return true; window.__dragLog = [];
  const say = (el) => !el ? null : el.nodeType !== 1 ? "#" + el.nodeName : el.tagName.toLowerCase() + (el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\\s+/).join(".") : "");
  const hit = (e) => { const el = document.elementFromPoint(e.clientX, e.clientY); return { hit: say(el), hitTab: el?.closest?.(".pane-tab")?.dataset.id ?? null }; };
  window.addEventListener("dragover", (e) => { window.__overs = [...(window.__overs ?? []).slice(-3), { x: Math.round(e.clientX), target: say(e.target), tab: e.target?.closest?.(".pane-tab")?.dataset.id ?? null,
    ...hit(e), accepted: e.defaultPrevented, dropEffect: e.dataTransfer?.dropEffect ?? null }]; });
  for (const type of ["dragenter", "dragleave"]) window.addEventListener(type, (e) => window.__dragLog.push({ type, x: Math.round(e.clientX), target: say(e.target), tab: e.target?.closest?.(".pane-tab")?.dataset.id ?? null }), true);
  for (const type of ["dragstart", "drop", "dragend"]) window.addEventListener(type, (e) => window.__dragLog.push({ type, x: Math.round(e.clientX), y: Math.round(e.clientY),
    target: say(e.target), inStrip: !!e.target?.closest?.(".panel[data-tabbed] .pane-tabs"), tab: e.target?.closest?.(".pane-tab")?.dataset.id ?? null,
    dropEffect: e.dataTransfer?.dropEffect ?? null }), true);
  return true; })()`);
const takeLog = () => ev(`(() => { const l = window.__dragLog ?? []; window.__dragLog = []; const o = window.__overs ?? []; window.__overs = []; return [...l, ...o.map((x) => ({ type: "dragover", ...x }))]; })()`);

/** The order a drop after `target` leaves: `id` taken out, put back right after `target`. */
const expectAfter = (order, id, target) => { const rest = order.filter((x) => x !== id); rest.splice(rest.indexOf(target) + 1, 0, id); return rest; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** One drag of `id` from its label to `toX`, as a person's: press, move until Chromium starts the
 *  drag, then dragEnter and dragOvers along the way, the drop, and the mouse released. */
async function drag(id, toX, film) {
  const from = await rect(id);
  const start = { x: from.labelX, y: from.y };
  const started = new Promise((res) => { intercepted = res; });
  await mouse("mouseMoved", start);
  await send("Input.cancelDragging").catch(() => {});
  await sleep(150);
  await mouse("mousePressed", start, { button: "left", buttons: 1, clickCount: 1 });
  await sleep(150);
  for (let s = 1; s <= 10; s++) { await mouse("mouseMoved", { x: start.x + s * 5, y: start.y }, { button: "left", buttons: 1 }); await sleep(40); }
  const d = await Promise.race([started, sleep(2500).then(() => null)]);
  intercepted = null;
  let mid = null;
  if (d) {
    const at = (x) => ({ x, y: start.y, data: d.data });
    await send("Input.dispatchDragEvent", { type: "dragEnter", ...at(start.x + 50) });
    const steps = 6;
    for (let s = 1; s <= steps; s++) { await send("Input.dispatchDragEvent", { type: "dragOver", ...at(start.x + 50 + ((toX - start.x - 50) * s) / steps) }); await sleep(60); }
    await sleep(300);
    mid = await midState(id, toX, start.y);
    if (film) await shot(`${film}-mid`);
    await send("Input.dispatchDragEvent", { type: "drop", ...at(toX) });
  }
  await mouse("mouseReleased", d ? { x: toX, y: start.y } : start, { button: "left", buttons: 0, clickCount: 1 });
  await sleep(700);
  return { started: !!d, mid };
}

/** The strip mid-drag, and what is under the drop point. */
const midState = (id, toX, y) => ev(`({ reordering: ${STRIP}.hasAttribute("data-reordering"), dragging: !!${STRIP}.querySelector(".pane-tab[data-dragging]"),
      shifted: [...${STRIP}.querySelectorAll(":scope > .pane-tab")].filter((t) => t.style.transform).length, scrollLeft: Math.round(${STRIP}.scrollLeft),
      under: (() => { const el = document.elementFromPoint(${toX}, ${y}); const tab = el?.closest(".pane-tab");
        return !tab ? (el ? el.tagName.toLowerCase() + "." + el.className : null) : tab.dataset.id !== ${JSON.stringify(id)} ? "another tab" : el.closest(".pane-tab-label") ? "own label" : "own tab"; })() })`);

/** A case: `pick` chooses the dragged tab and the one it lands after, and the x to drop at. */
async function runCase(name, leaf, prepare, pick) {
  const counts = { started: 0, delivered: 0, moved: 0, movedUndelivered: 0 };
  const tries = [];
  await send("Input.setInterceptDrags", { enabled: true });
  try {
    for (let i = 0; i < TRIES; i++) {
      await prepare();
      const order = await storeOrder(leaf);
      const dom0 = await domOrder();
      const box = await stripBox();
      const p = await pick(dom0, box);
      const want = expectAfter(order, p.id, p.after);
      await takeLog();
      const r = await drag(p.id, p.toX, i === 0 ? name : null);
      const log = await takeLog();
      const drop = log.find((e) => e.type === "drop");
      const delivered = !!drop?.inStrip;
      const nowStore = await storeOrder(leaf), nowDom = await domOrder();
      const moved = same(nowStore, want) && same(nowDom, want);
      if (r.started) counts.started++;
      if (delivered) counts.delivered++;
      if (moved && delivered) counts.moved++;
      if (moved && !delivered) counts.movedUndelivered++;
      if (r.mid?.under === "own label") counts.dropOnOwnLabel = (counts.dropOnOwnLabel ?? 0) + 1;
      if (i === 0) await shot(`${name}-after`);
      tries.push({ i, dragged: await titleOf(p.id), after: await titleOf(p.after), toX: Math.round(p.toX), strip: box, mid: r.mid, log,
        unchanged: same(nowStore, order), store: nowStore.indexOf(p.id), wantAt: want.indexOf(p.id), domAt: nowDom.indexOf(p.id) });
      console.log(`TRY ${name} ${JSON.stringify(tries.at(-1))}`);
      // Back where it began, for the next try.
      if (!same(await storeOrder(leaf), order)) await ev(`${S}.moveTab(${JSON.stringify(leaf)}, ${JSON.stringify(p.id)}, ${order.indexOf(p.id)})`);
      await sleep(300);
    }
  } finally { await send("Input.setInterceptDrags", { enabled: false }); }
  fs.writeFileSync(path.join(OUT, `${name}-tries.json`), JSON.stringify(tries, null, 2));
  row(`${name}: every drag started, reached the strip and moved the tab to the expected place (store and strip)`,
    counts.started === TRIES && counts.delivered === TRIES && counts.moved === TRIES, { ...counts, of: TRIES });
  return counts;
}

let api;
try {
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await deadline(app.main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`), STEP_MS, "setSize");
  await setupLiveSpace(app.page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  await api.call("settings.set", { key: "ui.confirmDelete", value: false });
  const atlas = (await api.call("spaces.list", {}))[0];
  const { session } = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title: "Drag check" });
  const got = await api.call("sessions.get", { id: session.id });
  await api.call("sessions.send", { id: session.id, text: "Hello.", attachments: [], mentions: [] });
  await until(async () => (await api.call("sessions.get", { id: session.id })).status === "idle", 30_000, "the reply");

  await send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "app after reload");
  await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await ev(`window.realm?.motion?.set?.("off")`).catch(() => {});
  await ev(`(() => { ${STORE}.setState({ pageOverlay: null }); return true; })()`);
  await until(() => ev(`(() => { const r = [...document.querySelectorAll(".item-list .item-row")].find((x) => x.textContent.includes("Drag check")); r?.click(); return !!r; })()`), 10_000, "session row");
  await sleep(800);
  await ev(`${S}.openDocuments(${JSON.stringify(got.environmentId)}, null, { sessionId: ${JSON.stringify(session.id)} })`);
  await until(async () => (await tabCount()) >= 1, 10_000, "the Documents tab");
  const leaf = await panelLeaf();
  await listen();
  console.log("LEAF", leaf);

  /** Blank pages, retitled so the log reads, until the strip holds `n` tabs. */
  const fill = async (n) => {
    while ((await tabCount()) < n) {
      const had = await storeOrder(leaf);
      await ev(`${S}.newTab()`);
      await until(async () => (await storeOrder(leaf)).length > had.length, 10_000, "a new tab");
      const id = (await storeOrder(leaf)).find((x) => !had.includes(x));
      await api.call("items.update", { id, title: `Page p${had.length}` });
    }
    await sleep(800);
  };
  const width = async (share) => { await ev(`${S}.resizePanel(${share}, { commit: true })`); await sleep(600); };
  const scrollTo = async (where) => { await ev(`(() => { const s = ${STRIP}; s.scrollLeft = ${where === "end" ? "s.scrollWidth" : 0}; return true; })()`); await sleep(400); };
  const pastMiddle = async (id, at = 0.75) => { const r = await rect(id); return r.left + r.width * at; };
  const inView = async (dom, box) => { const vis = []; for (const id of dom) { const r = await rect(id); if (r.left >= box.left - 1 && r.right <= box.right + 1) vis.push(id); } return vis; };
  /** A tab in full view dropped past the middle of the one `on` places after it, the drop clear of both ends. */
  const safePick = async (dom, box, on, at) => {
    const vis = await inView(dom, box);
    // Only a strip that scrolls has a dissolve, or scrolls under a drag near its ends.
    const margin = box.overflow ? box.band + 24 : 4;
    for (const n of [on, 1]) for (let k = n; k < vis.length; k++) {
      const x = await pastMiddle(vis[k], at);
      if (x > box.left + margin && x < box.right - margin) return { id: vis[k - n], after: vis[k], toX: x, visible: vis.length };
    }
    throw new Error(`no tab ${on} on with a drop point clear of the ends: ${vis.length} in view, strip ${JSON.stringify(box)}`);
  };

  await ev(`(async () => { if (!${S}.sidebarCollapsed) await ${S}.toggleSidebar(); return true; })()`);
  await sleep(600);
  const share = 0.5;
  await fill(3);
  await width(share);
  row("fits: 3 tabs and the strip does not run over", !(await stripBox()).overflow, await stripBox());
  await runCase("fits-one", leaf, () => scrollTo("start"), (dom, box) => safePick(dom, box, 1, 0.55));
  await runCase("fits", leaf, () => scrollTo("start"), (dom, box) => safePick(dom, box, 2));

  await fill(15);
  await width(share);
  const wide = await stripBox();
  row("over-wide: 15 tabs run over the strip", wide.overflow, wide);
  await runCase("over-wide", leaf, () => scrollTo("start"), (dom, box) => safePick(dom, box, 2));

  // The release check's strip: about 326 px, scrolled to its end.
  for (let share = 0.5; share >= 0; share -= 0.01) { await ev(`${S}.resizePanel(${share})`); await sleep(60); if ((await stripBox()).w <= 330) break; }
  await width(await ev(`${S}.view?.panelShare ?? 0`));
  const narrow = await stripBox();
  row("over-end: 15 tabs run over a strip about the release check's width", narrow.overflow, narrow);
  await runCase("over-end", leaf, () => scrollTo("end"), async (dom, box) => {
    const vis = await inView(dom, box);
    return { id: vis[0], after: vis[1], toX: await pastMiddle(vis[1]), visible: vis.length };
  });
  console.log(`RESULT ${rows.every((r) => r.pass) ? "PASS" : "FAIL"} ${rows.filter((r) => r.pass).length}/${rows.length}`);
} catch (err) {
  row("the run finished", false, { error: String(err?.stack ?? err).slice(0, 600) });
} finally {
  api?.close?.();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  setTimeout(() => process.exit(), 3_000).unref();
}
