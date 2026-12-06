/**
 * Pane tabs and their hover-revealed × appear on the frame the pointer arrives.
 *
 *   pnpm build && node apps/desktop/scripts/hover-reveal-live.mjs
 *
 * For an idle pane tab, in light and dark, the pointer is parked off it and then moved on with
 * Input.dispatchMouseEvent. The first animation frame after the pointerover is read: the tab's fill
 * and its × opacity. A transition that is still running at that frame is paused one frame in and
 * pictured, so a slow fade shows as the half-lit tab it is. `prefers-reduced-motion: no-preference`
 * is forced, because the runner may ask for reduced motion and that stops every transition.
 *
 * Rows go to results.json in LIVE_OUT_DIR / LIVE_OUT, the pictures beside it.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-hover-reveal-live");
fs.mkdirSync(OUT, { recursive: true });
const TITLE = "Search migration";
const ROUNDS = 5;
const SHOT_DIR = OUT;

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

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-hover-reveal-script-"));
const script = path.join(scratch, "script.json");
fs.writeFileSync(script, JSON.stringify([
  { on: "Plan the search migration", emit: [{ kind: "text", text: "Three steps: copy the rows into SQLite, run both stores side by side, then switch reads over." }] },
]));

const app = await launchLiveApp({
  name: "hover-reveal",
  env: { REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: script },
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
});
const page = app.page;
const mouse = (type, x, y) => page.send("Input.dispatchMouseEvent", { type, x, y });
const VISIBLE = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const rectOf = (expr) => page.eval(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);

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

  const PARK = [720, 520];
  const IDLE_TAB = VISIBLE(`[data-leaf-id="${sideLeaf}"] .pane-tab:not([data-active])`);
  // Reads the tab's fill and its × opacity on the first frame after the pointerover. A transition still
  // running then is paused one frame in, so the picture shows what that frame shows.
  const FIRST_FRAME = `(() => new Promise((done) => {
    const tab = ${IDLE_TAB}; const close = tab.querySelector(".pane-tab-close");
    const read = () => ({ fill: getComputedStyle(tab).backgroundColor, closeOpacity: getComputedStyle(close).opacity });
    const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
    const rest = read(); const reducedBefore = reduced(); let over = null;
    window.addEventListener("pointerover", (e) => { over = e.timeStamp; }, { capture: true, once: true });
    const tick = (ts) => {
      if (over === null) return requestAnimationFrame(tick);
      const running = document.getAnimations().filter((a) => a.transitionProperty).map((a) => ({ property: a.transitionProperty, ms: a.effect.getComputedTiming().duration }));
      const first = read();
      for (const a of document.getAnimations()) if (a.transitionProperty) { a.pause(); a.currentTime = 16; }
      done({ rest, first, running, reducedBefore, reducedAtFirstFrame: reduced() });
    };
    requestAnimationFrame(tick);
  }))()`;
  const clip = async (name) => {
    const r = await rectOf(IDLE_TAB);
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x: Math.max(0, r.x - 24), y: Math.max(0, r.y - 12), width: r.width + 48, height: r.height + 24, scale: 2 } });
    fs.writeFileSync(path.join(SHOT_DIR, name), Buffer.from(data, "base64"));
  };

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
    await sleep(500);
    if (await page.eval(`matchMedia("(prefers-reduced-motion: reduce)").matches`)) throw new Error(`${mode}: reduced motion is still on, so no transition would run and the rows would prove nothing`);
    const r = await rectOf(IDLE_TAB);
    if (!r || !r.width) { row(`${mode}: idle pane tab on screen`, false); continue; }
    const x = r.x + Math.min(r.width / 2, 30), y = r.y + r.height / 2;
    for (let i = 0; i < ROUNDS; i++) {
      await page.eval(`document.getAnimations().forEach((a) => a.cancel())`);
      await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "no-preference" }] });
      await mouse("mouseMoved", ...PARK);
      await sleep(450);
      const sampling = page.eval(FIRST_FRAME);
      await sleep(40);
      await mouse("mouseMoved", x, y);
      const s = await sampling;
      if (s.reducedBefore || s.reducedAtFirstFrame) throw new Error(`${mode} round ${i + 1}: reduced motion was on, so no transition would run and the rows would prove nothing`);
      // The settled hover, for comparison: what the first frame should already be.
      await page.eval(`document.getAnimations().forEach((a) => a.cancel())`);
      const settled = await page.eval(`(() => { const t = ${IDLE_TAB}; return { fill: getComputedStyle(t).backgroundColor, closeOpacity: getComputedStyle(t.querySelector(".pane-tab-close")).opacity }; })()`);
      row(`${mode} round ${i + 1}: first frame after the pointer arrives`, {
        reducedBefore: s.reducedBefore, reducedAtFirstFrame: s.reducedAtFirstFrame,
        rest: s.rest, firstFrame: s.first, settled, transitionsRunning: s.running,
        fillPaintedAtFirstFrame: s.first.fill === settled.fill, closeShownAtFirstFrame: s.first.closeOpacity === settled.closeOpacity,
      });
      if (i === 0) await clip(`${mode}-first-frame.png`);
      await mouse("mouseMoved", ...PARK);
    }
  }
  api.close();
} catch (err) {
  row("the check ran to its end", String(err?.stack ?? err));
  process.exitCode = 1;
} finally {
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
