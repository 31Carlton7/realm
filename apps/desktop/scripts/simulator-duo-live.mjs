/**
 * Live check for the iPhone Duo in the simulator pane (run with: LIVE_UDID=<a booted iPhone Duo on
 * iOS 27.1> node apps/desktop/scripts/simulator-duo-live.mjs, after `pnpm build`).
 *
 *   1. The pane knows the Duo by its screen, sets its pose so serve-sim renders it, switches to the 3D
 *      stream, and shows Closed, Book and Open under the toolbar.
 *   2. Each pose folds the device: pictures of the pane closed, half open (Book) and open, dark and
 *      light, with the pose lit and the hinge serve-sim reports.
 *   3. A press on Safari's icon in the render opens Safari: the tap goes through the projection
 *      serve-sim sends, and serve-sim's foreground app says where it landed.
 *
 * Env: LIVE_UDID (required); LIVE_OUT is where pictures go; REALM_PORT defaults to 8811.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp } from "./lib/live-app.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const UDID = process.env.LIVE_UDID;
if (!UDID) throw new Error("set LIVE_UDID to a booted iPhone Duo");
const OUT = process.env.LIVE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "realm-sim-duo-"));
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

async function until(fn, ms, tag) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout: ${tag}`);
    await sleep(250);
  }
}

/** serve-sim's own socket, read beside the pane's: the hinge it reports and the projection it sends. */
function watchSocket(wsUrl) {
  const seen = { hinge: null, projection: null };
  const ws = new WebSocket(wsUrl);
  ws.binaryType = "arraybuffer";
  ws.onmessage = (e) => {
    const bytes = new Uint8Array(e.data);
    let body;
    try { body = JSON.parse(new TextDecoder().decode(bytes.subarray(1))); } catch { return; }
    if (bytes[0] === 0x82 && typeof body.hingeDegrees === "number") seen.hinge = body.hingeDegrees;
    if (bytes[0] === 0x83) seen.projection = body;
  };
  return { seen, close: () => ws.close() };
}

const live = await launchLiveApp({ name: "sim-duo", env: { REALM_PORT: process.env.REALM_PORT ?? "8811", REALM_DEVTOOLS_PORT: process.env.REALM_DEVTOOLS_PORT ?? "9231", REALM_HTML_MENUS: "1" } });
const c = live.page;
const ev = (expr) => c.eval(expr);
const mouse = (type, x, y, extra = {}) => c.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1, ...extra });
let socket = null;

try {
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(c, "Live");
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 2, mobile: false });
  // Held seen and active, as a front window would be: the live window is behind everything on purpose.
  await ev(`(() => { const r = document.documentElement; const A = ['data-window-inactive', 'data-window-covered', 'data-display-asleep', 'data-screen-locked'];
    const hold = () => { for (const a of A) r.removeAttribute(a); };
    hold(); new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: A }); return true; })()`);

  await openSideTool(c, null, "New tab");
  await ev(`(() => { [...document.querySelectorAll('.new-tab .new-tab-row')].find((r) => r.textContent.includes("Simulator")).click(); return true; })()`);
  await until(() => ev(`document.querySelectorAll('.sim-device').length > 0`), 30_000, "device list");
  const picked = await ev(`(() => { const row = [...document.querySelectorAll('.sim-device')].find((r) => /Duo/.test(r.textContent) && /already booted/.test(r.textContent)); row?.click(); return row?.textContent ?? null; })()`);
  check("the booted Duo was picked", !!picked, picked);

  // ── 1. The 3D stream and the poses ────────────────────────────────────────────────────────
  await until(() => ev(`!!document.querySelector('.sim-duo')`), 180_000, "the fold control");
  const src = await until(() => ev(`(() => { const i = document.querySelector('img.sim-picture'); return i && i.naturalWidth > 0 && /stream\\.3d/.test(i.src) ? i.src : null; })()`), 60_000, "a decoding 3D stream").catch(() => ev(`document.querySelector('img.sim-picture')?.src`));
  check("the pane shows serve-sim's 3D route", /\/stream\.3d\.mjpeg/.test(src), src);
  await until(() => ev(`!document.querySelector('.sim-veil')`), 60_000, "touch connected");
  const wsUrl = src.replace(/^http/, "ws").replace(/\/stream(\.3d)?\.mjpeg.*$/, "/ws");
  socket = watchSocket(wsUrl);
  await sleep(2000);

  const R = (sel) => ev(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height }; })()`);
  const stage = await R(".sim-stage");
  const clip = { x: stage.x, y: stage.y, width: stage.width, height: stage.height };
  const pressed = () => ev(`[...document.querySelectorAll('.sim-duo-pose[aria-pressed="true"]')].map((b) => b.textContent).join()`);

  // ── 2. Closed, half open and open, dark and light ─────────────────────────────────────────
  for (const [pose, word, degrees] of [["Closed", "closed", 0], ["Book", "half-open", 130], ["Open", "open", 180]]) {
    await ev(`[...document.querySelectorAll('.sim-duo-pose')].find((b) => b.textContent === ${JSON.stringify(pose)}).click()`);
    await until(async () => socket.seen.hinge === degrees, 15_000, `hinge ${degrees}`).catch(() => null);
    await sleep(2500); // serve-sim eases the fold over 800 ms, then sharpens once 180 ms after it settles
    check(`${pose}: lit, and the device reports ${degrees}°`, (await pressed()) === pose && socket.seen.hinge === degrees, { lit: await pressed(), hinge: socket.seen.hinge, panel: socket.seen.projection?.panel });
    const label = await ev(`document.querySelector('.sim-toolbar-status .machine-bar-size')?.textContent`);
    check(`${pose}: the toolbar names the live screen`, label === (degrees < 90 ? "1398×2034" : "2007×2853"), label);
    for (const mode of ["dark", "light"]) {
      await ev(`document.documentElement.dataset.mode = ${JSON.stringify(mode)}; true`);
      await sleep(400);
      await live.screenshot(path.join(OUT, `duo-${word}-${mode}.png`), clip);
    }
    await ev(`document.documentElement.dataset.mode = "dark"; true`);
  }

  // ── 3. A press through the projection ─────────────────────────────────────────────────────
  const projection = socket.seen.projection;
  check("serve-sim sent a projection", !!projection?.pieces?.length, projection && { panel: projection.panel, width: projection.width, height: projection.height, pieces: projection.pieces.length });
  fs.writeFileSync(path.join(OUT, "projection.json"), JSON.stringify(projection, null, 2));
  if (projection?.pieces?.length) {
    // Safari's icon on the open Duo's home screen, as a fraction of the picture: read off this device's
    // own render, the inner screen in landscape with Safari at the right-hand edge.
    const helper = src.replace(/\/stream(\.3d)?\.mjpeg.*$/, "");
    const foreground = async () => (await (await fetch(`${helper}/foreground`)).json()).bundleId;
    await ev(`(() => { document.querySelector('[aria-label="Home button"]')?.click(); return true; })()`);
    await sleep(2500);
    check("the home screen is up before the tap", (await foreground()) === "com.apple.springboard", await foreground());
    const picture = await R(".sim-picture");
    const at = { x: picture.x + 0.841 * picture.width, y: picture.y + 0.542 * picture.height };
    await mouse("mousePressed", at.x, at.y, { buttons: 1 });
    await mouse("mouseReleased", at.x, at.y, { buttons: 0 });
    const opened = await until(async () => ((await foreground()) === "com.apple.mobilesafari" ? true : null), 10_000, "Safari").catch(() => false);
    check("a press on Safari in the render opens Safari", opened, await foreground());
    await sleep(1500);
    await live.screenshot(path.join(OUT, "duo-tap-landed.png"), clip);
    await ev(`(() => { document.querySelector('[aria-label="Home button"]')?.click(); return true; })()`);
  }
  console.log("OUT", OUT);
} finally {
  socket?.close();
  await live.stop();
}
