/**
 * Live check: the sub-agent viewer while a sub-agent's log is read.
 *
 *   pnpm build && node apps/desktop/scripts/subagent-loading-live.mjs
 *
 * Boots the built app hidden on a scratch home and HOME, with the scripted agent standing in for
 * Claude and Codex so no turn reaches an account. A lead fans out four sub-agents; one of them is then
 * opened in the Agents tab with its log dropped from the window, so the viewer has to read it again.
 * The read is the store's `openSession`, wrapped in the page: held until released, or failing once.
 *
 *   slow     the read held 1.5 s: the body shows the loader and no closing row, Stop is in reach, and
 *            the log opens with the page's rise, at its newest message, with nothing moving after
 *   quick    the read let through at once: no frame shows the loader
 *   failed   the read fails: the body says so with Try again, and Try again reads it
 *   joined   a read of the log is already on its way when the viewer opens (as a waiting sub-agent's
 *            card starts one), and fails on the wire: the viewer, joined to it, shows Try again
 *   report   a finished sub-agent whose read fails keeps its report under the error
 *   return   once the log has risen, the side panel put away and shown again does not replay the rise
 *   harness  a harness agent of the lead's, and the closing row at the panel's narrowest
 *
 * Three more run only when LIVE_PARTS names them:
 *
 *   restored  the Agents tab closed and opened again on a sub-agent with nothing of the lead's list
 *             held, as a relaunch restores it, the list's read held 1.6 s: the body shows the loader,
 *             never a blank, and then the sub-agent
 *   gone      the same on an id the lead does not hold: the body says it is gone, with Back
 *   crumb     the head's "Sub-agents" crumb at rest, under the pointer and with the keyboard's focus,
 *             then Enter (dark) or Space (light) on it, which goes back to the list
 *
 * Rosé Pine dark and One light, the side panel wide and at its narrowest. Every part samples the viewer
 * every frame or two and captures it; rows go to results.json and samples to samples.json in
 * LIVE_OUT_DIR. LIVE_PARTS picks parts.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-subagent-loading-live");
fs.mkdirSync(OUT, { recursive: true });
const PARTS = new Set((process.env.LIVE_PARTS ?? "slow,quick,failed,joined,report,return,harness").split(",").map((s) => s.trim()).filter(Boolean));

const rows = [];
const samples = {};
const write = () => {
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
  fs.writeFileSync(path.join(OUT, "samples.json"), JSON.stringify(samples, null, 2));
};
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (pass === false) process.exitCode = 1;
  console.log(`${pass === null ? "NOTE" : pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  write();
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

const W = 1440, H = 900;
const TITLE = "Theme work";
const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.lowPower": false };
const js = (v) => JSON.stringify(v);

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-svloading-home-"));
const app = await launchLiveApp({
  name: "svloading", inspect: true, timeoutMs: 60_000,
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const VIEW = `document.querySelector('#side-panel .subagent-view')`;

/** The store's read of a session, wrapped: `window.__svPlan[id]` holds it (`hold`) or fails every read
 *  while `failing` (other parts of the window read the same log, so a single failure can land on one of
 *  theirs). `window.__svRelease()` lets a held read go. */
const wrapRead = () => ev(`(() => { const s = ${STORE}; if (window.__svReal) return true;
  const real = s.getState().openSession; window.__svReal = real; window.__svPlan = {};
  s.setState({ openSession: async (id, opts) => {
    const plan = window.__svPlan[id];
    if (plan?.failing) { await new Promise((r) => setTimeout(r, 300)); throw new Error("The read failed (live check)"); }
    if (plan?.hold) { await new Promise((r) => { window.__svRelease = r; }); plan.hold = false; }
    return real(id, opts);
  } });
  return true; })()`);

/** The renderer's reads of `window.__svBreak`'s log, held 1.2 s on the wire and then sent under a
 *  method the server does not have, so the store's own read fails, whoever made it. */
const breakWire = () => ev(`(() => { if (window.__svWire) return true; window.__svWire = true; const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    let m = null; try { m = typeof data === 'string' ? JSON.parse(data) : null; } catch {}
    if (m && window.__svBreak && (m.method === 'sessions.tail' || m.method === 'sessions.events') && m.params?.id === window.__svBreak) {
      const broken = JSON.stringify({ ...m, method: m.method + '.held-back' });
      setTimeout(() => send.call(this, broken), 1200);
      return;
    }
    return send.call(this, data);
  };
  return true; })()`);

/** What the viewer shows right now. */
const probe = () => ev(`(() => { const v = ${VIEW}; if (!v) return null;
  const body = v.querySelector('.subagent-view-body');
  const loader = v.querySelector('.subagent-view-loading .spinner');
  const wrap = body?.querySelector(':scope > .transcript-wrap');
  const scroller = wrap?.querySelector('.transcript');
  const ret = v.querySelector('.subagent-view-return');
  const stop = v.querySelector('button[data-state=stop]');
  const box = (e) => { if (!e) return null; const r = e.getBoundingClientRect(); return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }; };
  const vr = v.getBoundingClientRect();
  const last = scroller ? [...scroller.querySelectorAll('.transcript-col > *')].filter((e) => !e.classList.contains('subagent-view-return')).at(-1) : null;
  return {
    view: box(v),
    loader: loader ? Number(getComputedStyle(loader).opacity).toFixed(2) : null,
    loaderCentre: loader ? (() => { const r = loader.getBoundingClientRect(), b = body.getBoundingClientRect(); return { dx: Math.round(r.x + r.width / 2 - (b.x + b.width / 2)), dy: Math.round(r.y + r.height / 2 - (b.y + b.height / 2)) }; })() : null,
    failed: !!v.querySelector('.empty-state') && /Try again/.test(v.textContent),
    log: !!wrap,
    arriving: body?.hasAttribute('data-arriving') ?? false,
    logOpacity: wrap ? Number(getComputedStyle(wrap).opacity).toFixed(3) : null,
    logTranslate: wrap ? getComputedStyle(wrap).translate : null,
    fromBottom: scroller ? Math.round(scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop) : null,
    lastTop: last ? Math.round(last.getBoundingClientRect().top) : null,
    row: ret ? { ...box(ret), insetLeft: Math.round(ret.getBoundingClientRect().left - vr.left), insetRight: Math.round(vr.right - ret.getBoundingClientRect().right), inLog: !!ret.closest('.transcript, .subagent-view-log') } : null,
    head: (() => { const t = v.querySelector('.subagent-view-title'), p = v.querySelector('.subagent-view-head > .subagent-status-pill'), el = p?.querySelector('.subagent-status-elapsed');
      return { w: Math.round(v.querySelector('.subagent-view-head').getBoundingClientRect().width), titleClipped: t ? t.scrollWidth > t.clientWidth : null,
        elapsedShown: !!el && getComputedStyle(el).display !== 'none', pill: p ? Math.round(p.getBoundingClientRect().width) : null, pillText: p?.textContent ?? null }; })(),
    report: !!v.querySelector('.subagent-view-failed > .subagent-view-result'),
    stop: stop ? { ...box(stop), where: stop.closest('.subagent-view-head') ? 'head' : stop.closest('.subagent-view-return') ? 'row' : 'other', insetRight: Math.round(vr.right - stop.getBoundingClientRect().right) } : null,
  }; })()`);

/** Every frame for `ms` from now, in the page: the log's opacity and rise, and its newest message's top. */
const recordFrames = (ms) => ev(`(() => { window.__svFrames = []; const t0 = performance.now();
  const tick = () => { const t = performance.now() - t0; const v = ${VIEW}; const wrap = v?.querySelector('.subagent-view-body > .transcript-wrap');
    const last = wrap ? [...wrap.querySelectorAll('.transcript-col > *')].filter((e) => !e.classList.contains('subagent-view-return')).at(-1) : null;
    const anim = wrap?.getAnimations().find((a) => a.animationName === 'rl-page-in');
    window.__svFrames.push({ t: Math.round(t), log: !!wrap, name: wrap ? getComputedStyle(wrap).animationName : null, o: wrap ? Number(getComputedStyle(wrap).opacity).toFixed(3) : null, tr: wrap ? getComputedStyle(wrap).translate : null,
      anim: anim ? anim.playState : null, last: last ? Math.round(last.getBoundingClientRect().top) : null,
      loader: v?.querySelector('.subagent-view-loading') ? 1 : 0 });
    if (t < ${ms}) requestAnimationFrame(tick); };
  requestAnimationFrame(tick); return true; })()`);

const shot = async (name) => {
  const r = await ev(`(() => { const r = ${VIEW}?.getBoundingClientRect(); return r ? { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } : null; })()`);
  if (!r) return null;
  // The panel's frame round the viewer, so its edges are in the picture.
  await app.screenshot(path.join(OUT, `${name}.png`), { x: Math.max(0, r.x - 16), y: Math.max(0, r.y - 16), width: Math.min(W - Math.max(0, r.x - 16), r.width + 32), height: Math.min(H, r.height + 32) });
  return `${name}.png`;
};

/** Sample the viewer for `ms`, capturing at each of `at` (ms after the start); `hooks.run` runs at `hooks.at`. */
const watch = async (key, ms, at = [], hooks = {}) => {
  const t0 = Date.now();
  const seen = [];
  const due = [...at];
  let fired = false;
  while (Date.now() - t0 < ms) {
    const t = Date.now() - t0;
    if (hooks.at !== undefined && !fired && t >= hooks.at) { fired = true; await hooks.run(); }
    const s = await probe();
    seen.push({ t, ...s });
    if (due.length && t >= due[0]) { const d = due.shift(); seen.at(-1).shot = await shot(`${key}-${String(d).padStart(4, "0")}ms`); }
    await sleep(16);
  }
  samples[key] = seen;
  write();
  return seen;
};

async function look(api, mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
  await sleep(600);
}
const panel = async (share) => { await ev(`(() => { ${STORE}.getState().resizePanel(${share}, { commit: true }); return true; })()`); await sleep(700); };

let lead = null;
let child = null;
/** Back to the list, the child's log dropped from the window, then the child opened again. */
const reopen = async (plan) => {
  await ev(`(() => { const s = ${STORE}; s.getState().showSubagent(${js(lead)}, null); return true; })()`);
  await until(() => ev(`!${VIEW}`), 5_000, "the list");
  await ev(`(() => { const s = ${STORE}; const t = { ...s.getState().transcripts }; delete t[${js(child)}]; s.setState({ transcripts: t });
    window.__svPlan[${js(child)}] = ${js(plan)}; return true; })()`);
  await sleep(200);
  await ev(`(() => { ${STORE}.getState().showSubagent(${js(lead)}, ${js(child)}); return true; })()`);
};

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  // The largest window is the app's: a small helper window can come first.
  await main.eval(`require("electron").BrowserWindow.getAllWindows().sort((a, b) => b.getBounds().width * b.getBounds().height - a.getBounds().width * a.getBounds().height)[0].setSize(${W}, ${H})`);
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  // Reloaded past onboarding, as the ground check does: a session made before it never lists.
  await page.send("Page.reload", {});
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
  row("the window does not ask for reduced motion", null, await ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`));
  await look(api, "dark");

  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: TITLE, permissionMode: "default" });
  lead = session.id;
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(TITLE)}))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(TITLE)})).click(); return true; })()`);
  await sleep(800);
  await ev(`(() => { for (const b of document.querySelectorAll('.panel-bar button[aria-label^="Close"]')) if (!b.closest('.panel').textContent.includes(${js(TITLE)})) b.click(); return true; })()`);
  await sleep(500);

  await api.call("sessions.send", { id: lead, text: "Orchestrate the theme work.", attachments: [], mentions: [] });
  const kids = await until(async () => { const k = (await api.call("delegation.children", { sessionId: lead })).children; return k.length === 4 ? k : null; }, 30_000, "four children");
  // The one held on a permission: it stays live, so Stop is offered, until this check answers it (never).
  child = kids.find((k) => k.goal?.startsWith("Run the settings")).session.id;
  await until(async () => (await api.call("sessions.get", { id: child }))?.status === "waiting_permission", 30_000, "the sub-agent waiting");
  await until(() => ev(`document.querySelectorAll('.transcript .delegation-line .tool-row').length >= 4`), 15_000, "four lines");
  await ev(`(() => { [...document.querySelectorAll('.transcript .delegation-line .tool-row')].find((b) => b.getAttribute('aria-label').includes('settings test suite')).click(); return true; })()`);
  await until(() => ev(`!!${VIEW}`), 10_000, "the viewer in the side panel");
  await sleep(800);
  await wrapRead();

  if (PARTS.has("slow")) {
    for (const [mode, share, tag] of [["dark", 0.5, "wide"], ["dark", 0.05, "narrow"], ["light", 0.5, "wide"], ["light", 0.05, "narrow"]]) {
      await look(api, mode);
      await panel(share);
      const key = `slow-${mode}-${tag}`;
      await reopen({ hold: true });
      const first = key === "slow-dark-wide";
      const seen = await watch(key, 2600, first ? [0, 100, 300, 600, 1200, 2400] : [1200, 2400], { at: 1500, run: async () => {
        await recordFrames(900);
        await ev(`(() => { window.__svRelease?.(); return true; })()`);
        // The arrival as pictures, back to back, for the frame sheet.
        if (first) for (let i = 0; i < 8; i++) await shot(`${key}-arrival-${i}`);
      } });
      await sleep(400);
      const frames = await ev(`window.__svFrames`);
      samples[`${key}-frames`] = frames;
      const arrived = frames.filter((f) => f.log);
      const risen = arrived.filter((f) => f.anim === null);
      row(`${key}: the log opens with the page's rise and fade (rl-page-in), with no loader over it`, arrived.some((f) => f.anim === "running" && Number(f.o) < 0.9) && arrived.every((f) => f.loader === 0),
        arrived.slice(0, 14).map((f) => ({ t: f.t, o: f.o, tr: f.tr, name: f.name, anim: f.anim, last: f.last })));
      row(`${key}: once risen, its newest message does not move`, risen.length > 0 && new Set(risen.map((f) => f.last)).size === 1, { tops: [...new Set(risen.map((f) => f.last))], frames: risen.length });
      const loading = seen.filter((s) => s.t < 1500);
      const loaded = seen.filter((s) => s.log);
      const shown = loading.find((s) => s.loader !== null && Number(s.loader) > 0.05);
      row(`${key}: while it loads the loader is in the middle of the body`, !!shown && Math.abs(shown.loaderCentre.dx) <= 2 && Math.abs(shown.loaderCentre.dy) <= 2,
        { from: shown?.t ?? null, centre: shown?.loaderCentre ?? null, view: shown?.view ?? null });
      row(`${key}: no closing row while there is no log`, loading.every((s) => s.row === null), { rows: loading.filter((s) => s.row).length });
      const stops = loading.filter((s) => s.stop);
      row(`${key}: Stop is in reach in the head while it loads, not clipped`, stops.length > 0 && stops.every((s) => s.stop.where === "head" && s.stop.insetRight >= 8), stops[0]?.stop ?? null);
      const heads = seen.filter((s) => s.head);
      // Under 440px the head gives the pill's time up to the title; wider, a long title may still end in
      // an ellipsis beside it.
      row(`${key}: a head under 440px drops the pill's time, and one wider keeps it`, heads.length > 0 && heads.every((s) => s.head.elapsedShown === s.head.w >= 440), heads.at(-1)?.head ?? null);
      row(`${key}: the log arrives and the loader goes`, loaded.length > 0 && loaded.every((s) => s.loader === null), { from: loaded[0]?.t ?? null });
      const settled = loaded.filter((s) => s.logOpacity === "1.000" || s.logOpacity === "0.999");
      const lastTops = new Set(settled.slice(-10).map((s) => s.lastTop));
      row(`${key}: it lands at its newest message and nothing moves once it has risen`, settled.length > 0 && settled.at(-1).fromBottom <= 2 && lastTops.size === 1,
        { fromBottom: settled.at(-1)?.fromBottom ?? null, lastTops: [...lastTops] });
      row(`${key}: the closing row sits inside the log, inset from the panel's edges`, !!loaded.at(-1)?.row && loaded.at(-1).row.inLog && loaded.at(-1).row.insetLeft >= 12 && loaded.at(-1).row.insetRight >= 12, loaded.at(-1)?.row ?? null);
    }
    await look(api, "dark");
    await panel(0.5);
  }

  if (PARTS.has("quick")) {
    await reopen({});
    const seen = await watch("quick", 1200, [0, 150, 600]);
    const peak = Math.max(0, ...seen.map((s) => Number(s.loader ?? 0)));
    row("quick: a log read at once never shows the loader", peak <= 0.05 && seen.at(-1).log, { peak, logFrom: seen.find((s) => s.log)?.t ?? null });
  }

  if (PARTS.has("failed")) {
    for (const [mode, share, tag] of [["dark", 0.5, "wide"], ["light", 0.05, "narrow"]]) {
      await look(api, mode);
      await panel(share);
      const key = `failed-${mode}-${tag}`;
      await reopen({ failing: true });
      const failed = await until(async () => { const s = await probe(); return s?.failed ? s : null; }, 5_000, "the failure").catch(() => null);
      await sleep(400);
      await shot(`${key}-0-failed`);
      row(`${key}: a failed read says so with Try again, and no loader or closing row`, !!failed && failed.loader === null && failed.row === null, failed);
      await ev(`(() => { window.__svPlan[${js(child)}].failing = false; [...${VIEW}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Try again')?.click(); return true; })()`);
      const back = await until(async () => { const s = await probe(); return s?.log ? s : null; }, 8_000, "the log after Try again").catch(() => null);
      await sleep(600);
      await shot(`${key}-1-after-try-again`);
      row(`${key}: Try again reads it, and the log shows`, !!back && !back.failed, back);
    }
    await look(api, "dark");
    await panel(0.5);
  }

  const PANEL = `document.querySelector('#side-panel .subagents')`;
  const shotOf = async (name, sel, margin = 16) => {
    const r = await ev(`(() => { const r = ${sel}?.getBoundingClientRect(); return r ? { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } : null; })()`);
    if (!r) return null;
    await app.screenshot(path.join(OUT, `${name}.png`), { x: Math.max(0, r.x - margin), y: Math.max(0, r.y - margin), width: Math.min(W - Math.max(0, r.x - margin), r.width + 2 * margin), height: Math.min(H, r.height + 2 * margin) });
    return `${name}.png`;
  };
  /** What the lead's Agents tab shows: the list, a viewer, or neither (a blank body). */
  const tabState = () => ev(`(() => { const p = ${PANEL}; if (!p) return null; const v = p.querySelector(':scope > .subagent-view');
    const body = v?.querySelector('.subagent-view-body'); const sp = body?.querySelector('.subagent-view-loading .spinner');
    const centre = sp ? (() => { const r = sp.getBoundingClientRect(), b = body.getBoundingClientRect(); return { dx: Math.round(r.x + r.width / 2 - (b.x + b.width / 2)), dy: Math.round(r.y + r.height / 2 - (b.y + b.height / 2)) }; })() : null;
    return { list: !!p.querySelector(':scope > .subagents-scroll'), view: !!v, blank: !v && !p.querySelector(':scope > .subagents-scroll'),
      title: v?.querySelector('.subagent-view-title')?.textContent ?? null, loader: sp ? Number(getComputedStyle(sp).opacity).toFixed(2) : null, centre,
      gone: v?.querySelector('.empty-state-title')?.textContent ?? null, line: v?.querySelector('.empty-state-line')?.textContent ?? null,
      back: !!v?.querySelector('.empty-state button'), log: !!body?.querySelector('.transcript-wrap') }; })()`);
  /** The lead's Agents tab closed, its list dropped from the window, and the tab opened again on `id`:
   *  what a relaunch restores, the tab mounting on a sub-agent before the lead's list is read. With
   *  `hold`, that read waits for `window.__svListRelease()`. */
  const restoreTab = async (id, hold) => {
    await ev(`(() => { const st = ${STORE}.getState(); st.showSubagent(${js(lead)}, null);
      const tab = st.items.find((i) => i.kind === 'agents' && i.refId === ${js(lead)});
      return tab ? st.closeFromLayout(tab.id).then(() => true) : true; })()`);
    await until(() => ev(`!${PANEL}`), 5_000, "the Agents tab closed");
    await ev(`(() => { const s = ${STORE};
      if (!window.__svLists) { const real = s.getState().loadSubagents; window.__svLists = real;
        s.setState({ loadSubagents: async (lid) => { if (window.__svListHold) await window.__svListHold; return real(lid); } }); }
      window.__svListHold = ${js(hold)} ? new Promise((r) => { window.__svListRelease = () => { window.__svListHold = null; r(); }; }) : null;
      const st = s.getState(); const drop = (o) => { const c = { ...o }; delete c[${js(lead)}]; return c; };
      s.setState({ subagents: drop(st.subagents), subagentsBefore: drop(st.subagentsBefore), subagentMisses: drop(st.subagentMisses) });
      return true; })()`);
    await ev(`${STORE}.getState().openAgentsTab(${js(lead)}, { childId: ${js(id)} }).then(() => true)`);
  };

  if (PARTS.has("restored")) {
    for (const mode of ["dark", "light"]) {
      await look(api, mode);
      await panel(0.5);
      const key = `restored-${mode}`;
      await restoreTab(child, true);
      const seen = [];
      const t0 = Date.now();
      let released = false;
      const due = [300, 1200];
      while (Date.now() - t0 < 3200) {
        const t = Date.now() - t0;
        if (!released && t >= 1600) { released = true; await ev(`(() => { window.__svListRelease?.(); return true; })()`); }
        seen.push({ t, ...(await tabState()) });
        if (due.length && t >= due[0]) { seen.at(-1).shot = await shotOf(`${key}-${String(due.shift()).padStart(4, "0")}ms-lookup`, PANEL); }
        await sleep(16);
      }
      samples[key] = seen;
      await sleep(600);
      const found = await tabState();
      await shotOf(`${key}-found`, PANEL);
      const held = seen.filter((s) => s.t >= 250 && s.t < 1600);
      row(`${key}: while the lookup is held, the body is the loader, never blank`, held.length > 0 && held.every((s) => s.view && !s.blank && s.loader !== null),
        { samples: held.length, blank: held.filter((s) => s.blank).length, list: held.filter((s) => s.list).length, first: held[0] ?? null });
      const shown = held.find((s) => Number(s.loader) > 0.05);
      row(`${key}: the loader stands in the middle of the body`, !!shown && Math.abs(shown.centre.dx) <= 2 && Math.abs(shown.centre.dy) <= 2, shown?.centre ?? null);
      row(`${key}: once the list is read, the sub-agent shows and the loader goes`, !!found?.view && found.loader === null && !!found.title, found);
      write();
    }
  }

  if (PARTS.has("gone")) {
    for (const mode of ["dark", "light"]) {
      await look(api, mode);
      await panel(0.5);
      const key = `gone-${mode}`;
      await restoreTab("01ARZ3NDEKTSV4RRFFQ69G5TMX", false);
      const s = await until(async () => { const x = await tabState(); return x && (x.gone || x.list) ? x : null; }, 8_000, "an answer").catch(() => null);
      await sleep(600);
      await shotOf(key, PANEL);
      row(`${key}: a sub-agent the lead does not hold is said to be gone, with Back, and no loader`, s?.gone === "This sub-agent is gone" && s.back && s.loader === null, s);
    }
  }

  if (PARTS.has("crumb")) {
    const HEAD = `${VIEW}?.querySelector('.subagent-view-head')`;
    const CRUMB = `${VIEW}?.querySelector('.subagent-view-parent')`;
    for (const [mode, key0] of [["dark", "Enter"], ["light", " "]]) {
      await look(api, mode);
      await panel(0.5);
      const key = `crumb-${mode}`;
      await ev(`(() => { ${STORE}.getState().showSubagent(${js(lead)}, ${js(child)}); return true; })()`);
      await until(() => ev(`!!${VIEW}?.querySelector('.subagent-view-title')`), 10_000, "the viewer");
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: W - 4, y: H - 4 });
      await sleep(500);
      const at = await ev(`(() => { const e = ${CRUMB}; const r = e.getBoundingClientRect(); return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), tag: e.tagName, w: Math.round(r.width), h: Math.round(r.height) }; })()`);
      const paint = () => ev(`(() => { const e = ${CRUMB}; const c = getComputedStyle(e); return { bg: c.backgroundColor, outline: c.outlineStyle + ' ' + c.outlineColor + ' ' + c.outlineWidth, cursor: c.cursor, focusVisible: e.matches(':focus-visible') }; })()`);
      const rest = await paint();
      await shotOf(`${key}-0-rest`, HEAD, 12);
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
      await sleep(500);
      const hover = await paint();
      await shotOf(`${key}-1-hover`, HEAD, 12);
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: W - 4, y: H - 4 });
      await sleep(400);
      await ev(`(() => { ${CRUMB}.focus({ focusVisible: true }); return true; })()`);
      await sleep(300);
      const focus = await paint();
      await shotOf(`${key}-2-focus`, HEAD, 12);
      row(`${key}: the crumb is a button`, at.tag === "BUTTON", at);
      row(`${key}: under the pointer it lightens and points`, hover.bg !== rest.bg && hover.cursor === "pointer", { rest, hover });
      row(`${key}: with the keyboard's focus it wears the focus ring`, focus.focusVisible && !focus.outline.startsWith("none"), focus);
      const code = key0 === "Enter" ? { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" } : { key: " ", code: "Space", windowsVirtualKeyCode: 32, text: " " };
      await page.send("Input.dispatchKeyEvent", { type: "keyDown", ...code });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: code.key, code: code.code, windowsVirtualKeyCode: code.windowsVirtualKeyCode });
      await sleep(700);
      const after = await tabState();
      await shotOf(`${key}-3-after-${code.code.toLowerCase()}`, PANEL);
      row(`${key}: ${code.code} on the crumb goes back to the list`, !!after?.list && !after.view, after);
    }
  }


  if (PARTS.has("joined")) {
    await breakWire();
    for (const [mode, share, tag] of [["dark", 0.5, "wide"], ["light", 0.05, "narrow"]]) {
      await look(api, mode);
      await panel(share);
      const key = `joined-${mode}-${tag}`;
      await ev(`(() => { ${STORE}.getState().showSubagent(${js(lead)}, null); return true; })()`);
      await until(() => ev(`!${VIEW}`), 5_000, "the list");
      // The log dropped, and a read of it started outside the viewer and broken on the wire; then the
      // viewer, whose own read finds that one on its way.
      await ev(`(() => { const s = ${STORE}; const t = { ...s.getState().transcripts }; delete t[${js(child)}]; s.setState({ transcripts: t });
        window.__svPlan[${js(child)}] = {}; window.__svBreak = ${js(child)}; window.__svFirst = 'pending';
        window.__svReal(${js(child)}).then(() => { window.__svFirst = 'resolved'; }, (e) => { window.__svFirst = 'failed: ' + e.message; }); return true; })()`);
      await sleep(100);
      await ev(`(() => { ${STORE}.getState().showSubagent(${js(lead)}, ${js(child)}); return true; })()`);
      const seen = await watch(key, 2600, [600, 2400]);
      const first = await ev(`window.__svFirst`);
      const failedAt = seen.find((s) => s.failed);
      row(`${key}: while the read it joined is on its way, the loader`, seen.some((s) => s.t < 1000 && s.loader !== null && !s.failed), { firstRead: first });
      row(`${key}: that read failing shows Try again, with no loader or closing row`, !!failedAt && failedAt.loader === null && failedAt.row === null,
        { firstRead: first, from: failedAt?.t ?? null, last: seen.at(-1) });
      await ev(`(() => { window.__svBreak = null; [...${VIEW}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Try again')?.click(); return true; })()`);
      const back = await until(async () => { const s = await probe(); return s?.log ? s : null; }, 8_000, "the log after Try again").catch(() => null);
      await sleep(600);
      await shot(`${key}-after-try-again`);
      row(`${key}: Try again reads it, and the log shows`, !!back && !back.failed, back);
    }
    await look(api, "dark");
    await panel(0.5);
  }

  if (PARTS.has("report")) {
    // A sibling that has finished: its report came with its record, not its log.
    const done = await until(async () => (await api.call("delegation.children", { sessionId: lead })).children.find((k) => k.report && k.settledAt), 30_000, "a finished sub-agent").catch(() => null);
    if (!done) row("report: no sub-agent of the lead's finished with a report in 30 s, so this part did not run", null, null);
    else {
      const was = child;
      child = done.session.id;
      for (const [mode, share, tag] of [["dark", 0.5, "wide"], ["light", 0.05, "narrow"]]) {
        await look(api, mode);
        await panel(share);
        const key = `report-${mode}-${tag}`;
        await reopen({ failing: true });
        const failed = await until(async () => { const s = await probe(); return s?.failed ? s : null; }, 5_000, "the failure").catch(() => null);
        await sleep(400);
        await shot(`${key}-failed`);
        row(`${key}: a finished sub-agent's failed read keeps its report under the error`, !!failed && failed.report, failed);
      }
      await ev(`(() => { window.__svPlan[${js(child)}] = {}; return true; })()`);
      child = was;
      await look(api, "dark");
      await panel(0.5);
    }
  }

  if (PARTS.has("return")) {
    await reopen({ hold: true });
    await sleep(600);
    await ev(`(() => { window.__svRelease?.(); return true; })()`);
    await until(async () => (await probe())?.log, 8_000, "the log");
    await sleep(1200);
    const risen = await ev(`(() => { const body = ${VIEW}.querySelector('.subagent-view-body'); const wrap = body.querySelector(':scope > .transcript-wrap');
      return { arriving: body.hasAttribute('data-arriving'), running: wrap.getAnimations().map((a) => a.animationName) }; })()`);
    row("return: once the log has risen, the body no longer says it is arriving", !risen.arriving && risen.running.length === 0, risen);
    // The panel put away and brought back: it stays mounted, display: none in between, and Chromium
    // starts a CSS animation over when its element is shown again. (Another tab of the panel would
    // unmount the Agents tab, which is no test of this.)
    const toggle = () => ev(`(() => { ${STORE}.getState().run(() => ${STORE}.getState().toggleSidePanes()); return true; })()`);
    await toggle();
    const away = await until(() => ev(`!!${VIEW} && ${VIEW}.getClientRects().length === 0`), 5_000, "the panel put away, its viewer still mounted").catch(() => false);
    await sleep(300);
    await toggle();
    await until(() => ev(`!!${VIEW} && ${VIEW}.getClientRects().length > 0`), 5_000, "the panel back");
    await ev(`(() => { window.__svBack = []; const t0 = performance.now();
      const tick = () => { const t = performance.now() - t0; const body = ${VIEW}?.querySelector('.subagent-view-body'); const wrap = body?.querySelector(':scope > .transcript-wrap');
        window.__svBack.push({ t: Math.round(t), arriving: body?.hasAttribute('data-arriving') ?? null, wrap: wrap ? wrap.getAnimations().map((a) => a.animationName) : null,
          o: wrap ? Number(getComputedStyle(wrap).opacity).toFixed(3) : null, tr: wrap ? getComputedStyle(wrap).translate : null });
        if (t < 500) requestAnimationFrame(tick); };
      requestAnimationFrame(tick); return true; })()`);
    await sleep(700);
    await shot("return-back");
    const back = await ev(`window.__svBack`);
    samples["return-frames"] = back;
    row("return: the panel shown again does not replay the log's rise",
      away !== false && back.length > 0 && back.every((f) => f.arriving === false && f.wrap?.length === 0),
      { mountedWhileAway: away !== false, frames: back.length, first: back.slice(0, 4) });
  }

  if (PARTS.has("harness")) {
    // A lead of its own: the first one's turn waits on its sub-agents, one of which waits on a
    // permission this check never answers.
    const other = (await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Agents work", permissionMode: "default" })).session.id;
    await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes("Agents work"))`), 20_000, "the second session's row");
    await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes("Agents work")).click(); return true; })()`);
    await sleep(800);
    await api.call("sessions.send", { id: other, text: "Restart the stalled agents.", attachments: [], mentions: [] });
    await until(() => ev(`[...document.querySelectorAll('.composer-overstrip .active-agent')].some((r) => r.textContent.includes('Teams rule engine'))`), 30_000, "the agent on the row");
    await ev(`(() => { [...document.querySelectorAll('.composer-overstrip .active-agent')].find((r) => r.textContent.includes('Teams rule engine')).click(); return true; })()`);
    await until(() => ev(`${VIEW}?.querySelector('.subagent-view-title')?.textContent === 'Teams rule engine'`), 10_000, "the harness viewer");
    for (const [mode, share, tag] of [["dark", 0.5, "wide"], ["dark", 0.05, "narrow"], ["light", 0.05, "narrow"]]) {
      await look(api, mode);
      await panel(share);
      const s = await probe();
      await shot(`harness-${mode}-${tag}`);
      row(`harness-${mode}-${tag}: no loader, and its closing row inside the log, inset from the edges`, s.loader === null && !!s.row && s.row.inLog && s.row.insetLeft >= 12 && s.row.insetRight >= 12, s);
    }
  }
  api.close();
} catch (err) {
  row("the check ran to its end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  write();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
