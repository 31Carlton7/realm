/**
 * Live check: the sidebar's width is a variable on the column, not on the shell, and everything that
 * moves the column still agrees with it.
 *
 *   node apps/desktop/scripts/sidebar-width-live.mjs
 *
 * Real mouse input on the built app, on a scratch home: drag the edge wider, fold the column with its
 * own button (reading the width on every frame, so the fold is seen moving) and bring it back, quit and launch
 * again on the same home, then double-click the edge to reset it. At each step: the column's width, the
 * variable on the column, nothing on `.app`, and the panes beside it taking exactly the rest. A picture
 * of each step goes to LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const out = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-sidebar-width-live");
fs.mkdirSync(out, { recursive: true });
const rows = [];
let failed = 0;
const check = (name, ok, detail) => {
  rows.push({ name, ok, detail });
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name} ${JSON.stringify(detail)}`);
};

const STATE = `(() => {
  const app = document.querySelector('.app'), col = document.getElementById('app-sidebar');
  const r = (el) => { const b = el.getBoundingClientRect(); return { left: Math.round(b.left), right: Math.round(b.right), width: Math.round(b.width) }; };
  return { column: r(col), main: r(document.querySelector('.main')), rail: r(document.querySelector('.app-rail')),
    onColumn: col.style.getPropertyValue('--sidebar-w'), onApp: app.style.getPropertyValue('--sidebar-w'),
    collapsed: col.hasAttribute('data-collapsed') };
})()`;
const button = (label) => `(() => { const b = [...document.querySelectorAll('button')].find((el) => (el.getAttribute('aria-label') ?? el.title ?? '').startsWith(${JSON.stringify(label)}) && !el.closest('[inert]'));
  if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`;
/** The column's width on every frame of the next 1.5 s. */
const WATCH = `(() => { const col = document.getElementById('app-sidebar'), w = window.__widths = [], t0 = performance.now();
  const f = () => { w.push(Math.round(col.getBoundingClientRect().width)); if (performance.now() - t0 < 1500) requestAnimationFrame(f); }; requestAnimationFrame(f); return true; })()`;
const between = (widths) => [...new Set(widths.filter((w) => w > 20 && w < 340))];
const EDGE = `(() => { const r = document.querySelector('.sb-resize').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`;

async function boot(env = {}) {
  const app = await launchLiveApp({ name: "sidebar-width", keep: true, timeoutMs: 60_000, env,
    args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"] });
  const { page } = app;
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false });
  return app;
}

const mouse = (page, type, x, y, buttons = 0, clickCount = type === "mouseMoved" ? 0 : 1) =>
  page.send("Input.dispatchMouseEvent", { type, x, y, button: type === "mouseMoved" && !buttons ? "none" : "left", buttons, clickCount, pointerType: "mouse" });
const click = async (page, at, count = 1) => {
  await mouse(page, "mouseMoved", at.x, at.y);
  for (let n = 1; n <= count; n++) { await mouse(page, "mousePressed", at.x, at.y, 1, n); await mouse(page, "mouseReleased", at.x, at.y, 0, n); }
};
const sane = (s, width) => s.column.width === width && s.onColumn === `${width}px` && s.onApp === "" && s.main.left === s.column.right;

let first = null, second = null;
const scratches = [];
try {
  first = await boot();
  scratches.push(first.scratch);
  let page = first.page;
  await setupLiveSpace(page, "Realm");
  // The Ready screen has its own column and stays until the first message: put it away. Motion on, by
  // Realm's own setting: a runner may report Reduce Motion, and Realm answers for the media feature itself.
  await page.eval(`(async () => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
    for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') { v.setState({ onboardingSessionId: null }); await v.getState().setReduceMotion('off'); return true; } }
    throw new Error('no store above .app'); })()`);
  await until(() => page.eval(`!!document.querySelector('.sb-resize') && !document.querySelector('.onboarding-ready-shell')`), 30_000, "the normal shell");
  await sleep(800);
  const rest = await page.eval(STATE);
  check("at rest: 280 on the column, nothing on .app", sane(rest, 280), rest);
  await first.screenshot(path.join(out, "1-rest.png"));

  const e = await page.eval(EDGE);
  await mouse(page, "mouseMoved", e.x, e.y); await sleep(200);
  await mouse(page, "mousePressed", e.x, e.y, 1);
  for (let dx = 8; dx <= 80; dx += 8) { await mouse(page, "mouseMoved", e.x + dx, e.y, 1); await sleep(16); }
  await sleep(150);
  const during = await page.eval(STATE);
  check("mid-drag: the column follows the pointer, still nothing on .app", sane(during, 360), during);
  await first.screenshot(path.join(out, "2-mid-drag.png"));
  await mouse(page, "mouseReleased", e.x + 80, e.y, 0);
  await sleep(600);
  const dragged = await page.eval(STATE);
  check("after the drag: 360", sane(dragged, 360), dragged);

  const hide = await page.eval(button("Hide sidebar"));
  check("the column's own fold button is there", !!hide, hide);
  const ms = 320;
  await page.eval(WATCH);
  await click(page, hide);
  // No picture here: taking one holds the frames the fold is read from.
  await sleep(1600 + ms);
  const closing = between(await page.eval(`window.__widths`));
  check("the fold moves through the widths between", closing.length > 0, closing);
  const folded = await page.eval(STATE);
  check("folded: no column, the panes start at the rail", folded.collapsed && folded.column.width === 0 && folded.main.left === folded.column.right && folded.onApp === "", folded);
  await first.screenshot(path.join(out, "3-folded.png"));
  const show = await page.eval(button("Show sidebar"));
  await page.eval(WATCH);
  await click(page, show);
  await sleep(1600 + ms);
  const opening = between(await page.eval(`window.__widths`));
  check("opening moves through the widths between", opening.length > 0, opening);
  const reopened = await page.eval(STATE);
  check("reopened at the width it had: 360", sane(reopened, 360) && !reopened.collapsed, reopened);
  await first.screenshot(path.join(out, "4-reopened.png"));

  // The store writes the width on a short debounce; give it time to land before quitting.
  await sleep(1500);
  const home = first.home;
  await first.stop();
  first = null;
  second = await boot({ REALM_HOME: home });
  scratches.push(second.scratch);
  page = second.page;
  await until(() => page.eval(`!!document.querySelector('.sb-resize') && !document.querySelector('.onboarding-ready-shell')`), 30_000, "the shell after a restart");
  // The second launch opens What's new over the whole window, so it is put away before the edge is used.
  await until(() => page.eval(`!!document.querySelector('.wn [data-action="close"]')`), 15_000, "What's new").catch(() => {});
  await page.eval(`(document.querySelector('.wn [data-action="close"]')?.click(), true)`);
  await until(() => page.eval(`!document.querySelector('.wn')`), 10_000, "What's new put away");
  await sleep(1000);
  const restarted = await page.eval(STATE);
  check("after quitting and launching again: still 360", sane(restarted, 360), restarted);
  await second.screenshot(path.join(out, "5-after-restart.png"));

  await click(page, await page.eval(EDGE), 2);
  await sleep(600);
  const reset = await page.eval(STATE);
  check("double-click on the edge: back to 280", sane(reset, 280), reset);
  await second.screenshot(path.join(out, "6-reset.png"));
} catch (err) {
  failed++;
  console.log(`FAIL ${err.stack ?? err}`);
} finally {
  fs.writeFileSync(path.join(out, "results.json"), JSON.stringify(rows, null, 2));
  for (const app of [first, second]) if (app) await app.stop();
  for (const dir of scratches) fs.rmSync(dir, { recursive: true, force: true });
}
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
