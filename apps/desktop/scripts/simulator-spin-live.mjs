/**
 * Live check for the iPhone Duo picked up and spun, and for the pane's pause while the window cannot be
 * seen (run with: LIVE_DEVICE=<a booted iPhone Duo's name> node apps/desktop/scripts/simulator-spin-live.mjs).
 *
 *   1. With the backdrop helper running, a live window that macOS reports covered shows no stream.
 *   2. At rest the Duo has no transform at all; pictures of it dark and light.
 *   3. A drag on its body turns it, a fling coasts it past a quarter turn to its back, and it settles
 *      facing front with the 3D layer gone: a frame sequence of the whole thing, and its angles.
 *   4. Pointer moves with nothing held turn nothing.
 *
 * Env: LIVE_DEVICE picks the device by name (else the first booted iPhone Duo); LIVE_OUT is where
 * pictures go.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp } from "./lib/live-app.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "realm-sim-spin-"));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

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

const live = await launchLiveApp({ name: "sim-spin", env: { REALM_PORT: process.env.REALM_PORT ?? "8814", REALM_DEVTOOLS_PORT: process.env.REALM_DEVTOOLS_PORT ?? "9234", REALM_HTML_MENUS: "1" } });
const c = live.page;
const ev = (expr) => c.eval(expr);
const mouse = (type, x, y, extra = {}) => c.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1, ...extra });
const shot = (name, clip) => live.screenshot(path.join(OUT, `${name}.png`), clip);

try {
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(c, "Live");
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1400, height: 900, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive');
    hold(); new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] }); return true; })()`);

  await openSideTool(c, null, "New tab");
  await ev(`(() => { [...document.querySelectorAll('.new-tab .new-tab-row')].find((r) => r.textContent.includes("Simulator")).click(); return true; })()`);
  await until(() => ev(`document.querySelectorAll('.sim-device').length > 0`), 30_000, "device list");
  const picked = await ev(`(() => {
    const rows = [...document.querySelectorAll('.sim-device')];
    const want = ${JSON.stringify(process.env.LIVE_DEVICE ?? "")};
    const row = rows.find((r) => want && r.querySelector('.sim-device-name')?.textContent === want) ?? rows.find((r) => /iPhone Duo/.test(r.textContent) && /already booted/.test(r.textContent));
    row?.click(); return row?.textContent ?? null; })()`);
  check("a booted iPhone Duo was picked", !!picked, picked);
  await until(() => ev(`!!document.querySelector('.sim-chassis')`), 180_000, "the device");
  await sleep(1500);

  // ── 1. The real signal, from the helper through main to the pane ───────────────────────────
  const backdrop = await ev(`window.realm.backdropState()`);
  const imgNow = await ev(`!!document.querySelector('img.sim-picture')`);
  console.log("backdrop state of this (alpha 1/255, behind) window:", JSON.stringify(backdrop), "img:", imgNow);
  if (backdrop.covered || backdrop.displayAsleep || backdrop.screenLocked) check("macOS says the window cannot be seen, and the pane shows no stream", !imgNow);
  else check("macOS says the window can be seen, and the pane streams", imgNow);
  // From here the window is held 'seen', as App.tsx would stamp it, so the pictures have a picture.
  await ev(`(() => { const r = document.documentElement; const A = ['data-window-covered', 'data-display-asleep', 'data-screen-locked'];
    window.__unseen = false;
    const hold = () => { if (!window.__unseen) for (const a of A) r.removeAttribute(a); };
    hold(); new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: A }); return true; })()`);
  await until(() => ev(`!!document.querySelector('img.sim-picture') && document.querySelector('img.sim-picture').naturalWidth > 0`), 60_000, "a decoding stream");
  await until(() => ev(`!document.querySelector('.sim-veil')`), 60_000, "touch connected");
  await sleep(3000);

  await until(() => ev(`(() => { const i = document.querySelector('img.sim-picture'); return !!i && i.src.includes('stream.3d') && i.naturalWidth > 0; })()`), 120_000, "the Duo's 3D render");
  await sleep(3000);

  const R = (sel) => ev(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height }; })()`);
  const stage = await R(".sim-stage");
  const pic = await R(".sim-picture");
  const clip = { x: stage.x, y: stage.y, width: stage.width, height: stage.height };
  const spinState = () => ev(`(() => { const el = document.querySelector('.sim-chassis'); return { spin: el.getAttribute('data-spin'), yaw: parseFloat(el.style.getPropertyValue('--spin-yaw')) || 0, transform: getComputedStyle(el).transform }; })()`);

  // ── 2. At rest, both faces ────────────────────────────────────────────────────────────────
  for (const mode of ["dark", "light"]) {
    await ev(`document.documentElement.dataset.mode = ${JSON.stringify(mode)}; true`);
    await sleep(600);
    const rest = await spinState();
    check(`${mode}: at rest, no transform at all`, rest.spin === null && rest.transform === "none", rest);
    await shot(`${mode}-rest`, clip);
  }

  // ── 4. Nothing follows the pointer ───────────────────────────────────────────────────────
  for (const [x, y] of [[stage.x + 10, stage.y + stage.height / 2], [stage.x + stage.width - 10, pic.y + 20], [pic.x + pic.width / 2, pic.y + pic.height / 2]]) {
    await mouse("mouseMoved", x, y, { buttons: 0 }); await sleep(150);
  }
  const hovered = await spinState();
  check("pointer moves with nothing held turn nothing", hovered.spin === null && hovered.transform === "none", hovered);

  // ── 3. Grab, spin, let go, settle ───────────────────────────────────────────────────────
  for (const mode of ["dark", "light"]) {
    await ev(`document.documentElement.dataset.mode = ${JSON.stringify(mode)}; true`);
    await sleep(400);
    const grab = { x: pic.x + pic.width * 0.06, y: pic.y + pic.height * 0.5 };
    await mouse("mousePressed", grab.x, grab.y, { buttons: 1 });
    const held = await spinState();
    check(`${mode}: a press on the body picks it up`, held.spin === "held", held);
    const frames = [];
    let n = 0;
    const take = async (tag) => {
      const s = await spinState();
      frames.push({ n, t: Date.now(), tag, ...s });
      await shot(`${mode}-seq-${String(n++).padStart(3, "0")}`, clip);
      return s;
    };
    // A slow turn under the hand, a third of the way round, with a frame at each step…
    for (let i = 1; i <= 8; i++) { await mouse("mouseMoved", grab.x + i * 15, grab.y - i * 3, { buttons: 1 }); await take("held"); }
    // …then a quick throw and let go.
    let x = grab.x + 120;
    for (let i = 0; i < 6; i++) { x += 45; await mouse("mouseMoved", x, grab.y - 24, { buttons: 1 }); await sleep(8); }
    await mouse("mouseReleased", x, grab.y - 24, { buttons: 0 });
    const t0 = Date.now();
    for (;;) { const s = await take("free"); if (s.spin === null || Date.now() - t0 > 6000) break; }
    const end = frames.at(-1);
    const maxYaw = Math.max(...frames.map((f) => f.yaw));
    check(`${mode}: turned under the drag`, frames.find((f) => f.tag === "held" && f.n === 7)?.yaw > 40, frames.slice(0, 8).map((f) => f.yaw));
    check(`${mode}: the throw carried it past a quarter turn, to its back`, maxYaw > 120, { maxYaw });
    check(`${mode}: settled facing front with no 3D layer left`, end.spin === null && end.transform === "none", end);
    console.log(`${mode} settle took ${Date.now() - t0} ms over ${frames.length} frames; yaw:`, frames.map((f) => Math.round(f.yaw)).join(" "));
    fs.writeFileSync(path.join(OUT, `${mode}-frames.json`), JSON.stringify(frames, null, 2));
  }

  // A press on the screen after it settled is a touch again, not a grab.
  await mouse("mousePressed", pic.x + pic.width / 2, pic.y + pic.height / 2, { buttons: 1 });
  const touched = await spinState();
  await mouse("mouseReleased", pic.x + pic.width / 2, pic.y + pic.height / 2, { buttons: 0 });
  check("a press on the screen at rest is a touch, not a grab", touched.spin === null, touched);
  console.log("OUT", OUT);
} finally {
  await live.stop();
}
