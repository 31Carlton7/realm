/**
 * Live check: a scroller held 10px short of its end moves its foot band when its column changes with
 * no scroll (#612): a child grows by padding alone, or unmounts.
 *
 *   pnpm build && node apps/desktop/scripts/edge-band-live.mjs
 *
 * Boots the built app quietly on a scratch home, with Settings ▸ Appearance open. The foot band's
 * share is read off the filter edge-blur.ts names on the page column: (clientHeight - y of the first
 * bottom feImage) / --fade-h. It should equal how open that end is: the content past the bar over
 * --fade-h, at most 1. Each row prints both before and after the change. Rows go to results.json in
 * LIVE_OUT_DIR / LIVE_OUT, with the column's foot beside them, before and after the padding, light
 * and dark.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-edge-band-live");
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name}`);
  for (const [when, r] of Object.entries(observed)) console.log(`  ${when}: ${JSON.stringify(r)}`);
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

const COLUMN = `document.querySelector(".settings-page-pane .page-content")`;
const app = await launchLiveApp({ name: "edge-band", env: { REALM_FAKE_STANDS_IN: "claude,codex" }, args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"] });
const page = app.page;

const read = () => page.eval(`(() => {
  const el = ${COLUMN};
  const fadeH = parseFloat(getComputedStyle(el).getPropertyValue("--fade-h"));
  const ref = el.style.getPropertyValue("--edge-blur");
  const img = ref && document.getElementById(ref.slice(5, -1)).querySelector('feImage[result^="bottom-"]');
  const gap = el.scrollHeight - el.clientHeight - el.scrollTop;
  return {
    footBandShare: img ? +((el.clientHeight - +img.getAttribute("y")) / fadeH).toFixed(4) : 0,
    endOpen: +Math.max(0, Math.min(1, gap / fadeH)).toFixed(4),
    gap, fadeH, scrollTop: el.scrollTop,
    filtered: getComputedStyle(el).filter.startsWith("url("),
  };
})()`);

/** Leave the column 10px short of its end. The trip to the top first makes sure a scroll event
 *  brings the band up to date, whatever the last row left it at. */
async function hold() {
  await page.eval(`${COLUMN}.scrollTop = 0`);
  await sleep(300);
  await page.eval(`(() => { const el = ${COLUMN}; el.scrollTop = el.scrollHeight - el.clientHeight - 10; })()`);
  await sleep(800);
  return read();
}

/** Change the column with no scroll, and judge the band by where that leaves the end. */
async function changed(name, before, change, capture) {
  await page.eval(change);
  await sleep(800);
  const after = await read();
  if (capture) await foot(`${capture}-after`);
  const matches = (r) => Math.abs(r.footBandShare - r.endOpen) <= 0.02;
  row(name, matches(before) && matches(after) && before.endOpen !== after.endOpen && after.scrollTop === before.scrollTop && after.filtered, { before, after });
}

async function foot(name) {
  const r = await page.eval(`(() => { const r = ${COLUMN}.getBoundingClientRect(); return { x: r.left, y: r.bottom - 140, width: r.width, height: 140 }; })()`);
  await app.screenshot(path.join(OUT, `${name}.png`), r);
}

const pad = (child) => `${child}.style.paddingBottom = "400px"`;
const LAST = `${COLUMN}.lastElementChild`;
const ADDED = `${COLUMN}.querySelector(":scope > [data-edge-band]")`;
/** A new section as tall as what it holds, so that padding added to it leaves its content box alone. */
const append = (height) => `(() => { const s = document.createElement("section"); s.dataset.edgeBand = ""; s.appendChild(document.createElement("div")).style.height = "${height}px"; ${COLUMN}.append(s); })()`;

try {
  await setupLiveSpace(page, "Bands");
  // The first-run list keeps the sidebar until a reload, and Settings draws its tabs there.
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => page.eval(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1200, height: 860, deviceScaleFactor: 2, mobile: false });
  // CI's macOS runners have Reduce Transparency on, which takes the edge blur away.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await page.send("Input.dispatchKeyEvent", { type: "keyDown", modifiers: 4, key: ",", code: "Comma", windowsVirtualKeyCode: 188 });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 4, key: ",", code: "Comma", windowsVirtualKeyCode: 188 });
  await until(() => page.eval(`!!document.querySelector(".settings-page-pane")`), 10_000, "settings");
  // Appearance, because General signs off with a name that has no business in a capture.
  // The tabs are drawn into the sidebar's column, a beat after the page.
  const TAB = `document.querySelector('input[name="settings-page-tab"][value="appearance"]')`;
  await until(() => page.eval(`!!${TAB}`), 10_000, "the Appearance tab");
  await page.eval(`${TAB}.click()`);
  await until(() => page.eval(`!!document.querySelector('input[name="settings-theme"]:checked') && ${COLUMN}.scrollHeight - ${COLUMN}.clientHeight > 200`), 10_000, "a scrolling Appearance page");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  // The column's own bottom padding is taken off so that its last row of text stands inside the band,
  // where a capture can show whether the band came in.
  await page.eval(`${COLUMN}.style.paddingBottom = "0px"`);

  for (const theme of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: theme });
    await until(() => page.eval(`document.documentElement.dataset.mode === "${theme}"`), 5_000, `the ${theme} theme`);
    const before = await hold();
    await foot(`${theme}-before`);
    await changed(`${theme}: a child of the column grows by padding alone, with no scroll`, before, pad(LAST), theme);
    await page.eval(`${LAST}.style.paddingBottom = ""`);
  }

  await page.eval(append(20));
  await changed("a child mounted after attach grows by padding alone, with no scroll", await hold(), pad(ADDED));
  await page.eval(`${ADDED}.remove()`);

  await hold();
  await page.eval(append(400));
  await sleep(800);
  // Still 10px short of the end the column will have once the section has gone, so removing it clamps nothing.
  await changed("a child unmounts, with no scroll", await read(), `${ADDED}.remove()`);
  api.close();
} finally {
  await app.stop();
}
