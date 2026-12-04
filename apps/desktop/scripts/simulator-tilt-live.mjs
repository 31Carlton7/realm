/**
 * Live check for the simulator's turn toward the pointer and its pause while the window cannot be
 * seen (run with: node apps/desktop/scripts/simulator-tilt-live.mjs, a simulator already booted).
 *
 *   1. With the backdrop helper running, a live window that macOS reports covered shows no stream.
 *   2. The framed device lies flat with the pointer away, turns toward a pointer beside it, and lies
 *      flat again over its glass: pictures of each, dark and light, and a sweep of frames.
 *   3. A press that arrives while the device is turned finds it flat, at the flat picture's box, and
 *      the tap lands on the device.
 *   4. What each state costs: CPU seconds of the app's processes and serve-sim, and the renderer's
 *      busy time, over the same window, three times each: flat, turned and still, turning, unseen.
 *
 * Env: LIVE_UDID picks the device (else the first booted iPhone); LIVE_OUT is where pictures go;
 * LIVE_SECONDS is each measured window (default 15).
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp } from "./lib/live-app.mjs";
import { openSideTool } from "./lib/side-tools.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "realm-sim-tilt-"));
const SECONDS = Number(process.env.LIVE_SECONDS ?? 15);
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

/** Every process under these roots, from one `ps` read. */
function descendants(roots) {
  const rows = execFileSync("ps", ["-A", "-o", "pid=,ppid=,time="], { encoding: "utf8" }).trim().split("\n")
    .map((l) => l.trim().split(/\s+/)).map(([pid, ppid, time]) => ({ pid: Number(pid), ppid: Number(ppid), time }));
  const seconds = (t) => t.split(/[:]/).reduce((acc, part) => acc * 60 + Number(part), 0);
  const all = new Set(roots);
  for (let grew = true; grew;) {
    grew = false;
    for (const r of rows) if (all.has(r.ppid) && !all.has(r.pid)) { all.add(r.pid); grew = true; }
  }
  return rows.filter((r) => all.has(r.pid)).reduce((sum, r) => sum + seconds(r.time), 0);
}

const listening = (port) => {
  try {
    return execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { encoding: "utf8" }).trim().split("\n").map(Number).filter(Boolean);
  } catch { return []; }
};

const live = await launchLiveApp({ name: "sim-tilt", env: { REALM_PORT: process.env.REALM_PORT ?? "8814", REALM_DEVTOOLS_PORT: process.env.REALM_DEVTOOLS_PORT ?? "9234", REALM_HTML_MENUS: "1" } });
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
    const want = ${JSON.stringify(process.env.LIVE_UDID ?? "")};
    const row = rows.find((r) => want && r.outerHTML.includes(want)) ?? rows.find((r) => /iPhone/.test(r.textContent) && /already booted/.test(r.textContent));
    row?.click(); return row?.textContent ?? null; })()`);
  check("a booted iPhone was picked", !!picked, picked);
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

  const R = (sel) => ev(`(() => { const b = document.querySelector(${JSON.stringify(sel)}).getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height }; })()`);
  const stage = await R(".sim-stage");
  const flatPicture = await R(".sim-picture");
  const tiltState = () => ev(`(() => { const el = document.querySelector('.sim-chassis'); return { tilt: el.getAttribute('data-tilt'), transform: getComputedStyle(el).transform }; })()`);
  /** The state once the ease back to flat is over, or what it is after 2 s. */
  const settled = () => until(async () => { const t = await tiltState(); return t.tilt === null ? t : null; }, 2000, "settled").catch(() => tiltState());
  const away = { x: 200, y: 450 };
  const beside = { x: stage.x + stage.width - 24, y: flatPicture.y + flatPicture.height * 0.3 };
  const onGlass = { x: flatPicture.x + flatPicture.width / 2, y: flatPicture.y + flatPicture.height / 2 };
  const clip = { x: stage.x, y: stage.y, width: stage.width, height: stage.height };

  // ── 2. Flat, turned, flat again, in both faces ────────────────────────────────────────────
  for (const mode of ["dark", "light"]) {
    await ev(`document.documentElement.dataset.mode = ${JSON.stringify(mode)}; true`);
    await mouse("mouseMoved", away.x, away.y);
    const flat = await settled();
    check(`${mode}: flat with the pointer away, no transform at all`, flat.tilt === null && flat.transform === "none", flat);
    await shot(`${mode}-1-flat`, clip);
    await mouse("mouseMoved", beside.x, beside.y); await sleep(500);
    const turned = await tiltState();
    check(`${mode}: turned toward a pointer beside it`, turned.tilt === "follow" && turned.transform.startsWith("matrix3d"), turned);
    await shot(`${mode}-2-turned`, clip);
    await mouse("mouseMoved", onGlass.x, onGlass.y);
    const over = await settled();
    check(`${mode}: flat again over its glass, and the 3D layer gone once settled`, over.tilt === null && over.transform === "none", over);
  }
  await ev(`document.documentElement.dataset.mode = "dark"; true`);

  // A sweep round the device through the margin, one frame a step.
  const cx = flatPicture.x + flatPicture.width / 2, cy = flatPicture.y + flatPicture.height / 2;
  const rx = stage.width / 2 - 20, ry = stage.height / 2 - 20;
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * Math.PI * 2;
    await mouse("mouseMoved", cx + Math.cos(a) * rx, cy + Math.sin(a) * ry);
    await sleep(90);
    await shot(`seq-${String(i).padStart(2, "0")}`, clip);
  }

  if (process.env.LIVE_SKIP_COST) throw new Error("stopping after the sweep (LIVE_SKIP_COST)");

  // ── 3. A press while turned finds the device flat, and lands ─────────────────────────────
  await ev(`(() => { document.querySelector('[aria-label="Home button"]')?.click(); return true; })()`);
  await sleep(1500);
  const homeShot = await c.send("Page.captureScreenshot", { format: "png", clip: { ...flatPicture, scale: 0.5 } });
  await mouse("mouseMoved", beside.x, beside.y); await sleep(400);
  check("turned before the press", (await tiltState()).tilt === "follow");
  await ev(`(() => { window.__atPress = null; document.addEventListener('pointerdown', () => {
    const b = document.querySelector('.sim-picture').getBoundingClientRect();
    window.__atPress = { tilt: document.querySelector('.sim-chassis').getAttribute('data-tilt'), x: b.left, y: b.top, width: b.width, height: b.height };
  }, { once: true }); return true; })()`);
  const icon = { x: flatPicture.x + flatPicture.width * 0.25, y: flatPicture.y + flatPicture.height * 0.18 };
  await mouse("mousePressed", icon.x, icon.y, { buttons: 1 });
  await mouse("mouseReleased", icon.x, icon.y, { buttons: 0 });
  const atPress = await ev(`window.__atPress`);
  const off = atPress ? Math.max(Math.abs(atPress.x - flatPicture.x), Math.abs(atPress.y - flatPicture.y), Math.abs(atPress.width - flatPicture.width), Math.abs(atPress.height - flatPicture.height)) : null;
  check("the press found the device flat, at the flat picture's box", atPress?.tilt === null && off !== null && off < 0.5, { atPress, flatPicture, off });
  await sleep(2500);
  const tappedShot = await c.send("Page.captureScreenshot", { format: "png", clip: { ...flatPicture, scale: 0.5 } });
  check("the tap changed what the device shows", homeShot.data !== tappedShot.data);
  await shot("tap-landed", clip);
  await ev(`(() => { document.querySelector('[aria-label="Home button"]')?.click(); return true; })()`);
  await sleep(1500);

  // ── 4. What each state costs ─────────────────────────────────────────────────────────────
  /* With the device's screen moving, which is when the stream costs anything: a page in the device's
     Safari, served from here, that animates the whole screen. */
  let server = null;
  if (process.env.LIVE_UDID) {
    const { createServer } = await import("node:http");
    server = createServer((_q, res) => { res.setHeader("content-type", "text/html"); res.end(`<meta name=viewport content="width=device-width"><style>
      html,body{margin:0;height:100%}body{background:conic-gradient(from var(--a),#0af,#f0a,#fa0,#0af);animation:s 2s linear infinite}
      @property --a{syntax:'<angle>';inherits:false;initial-value:0deg}@keyframes s{to{--a:360deg}}</style>`); });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    execFileSync("xcrun", ["simctl", "openurl", process.env.LIVE_UDID, `http://127.0.0.1:${server.address().port}/`]);
    await sleep(5000);
    await shot("animating", clip);
  }
  const streamPort = Number(new URL(await ev(`document.querySelector('img.sim-picture').src`)).port);
  const roots = [live.electron.pid, ...listening(live.ports.server), ...listening(streamPort)];
  await c.send("Performance.enable");
  const busy = async () => Object.fromEntries((await c.send("Performance.getMetrics")).metrics.map((m) => [m.name, m.value]));
  const cases = {
    "A flat, still": async () => { await mouse("mouseMoved", away.x, away.y); },
    "B turned, still": async () => { await mouse("mouseMoved", beside.x, beside.y); },
    "E turning": async (until) => { for (let i = 0; Date.now() < until; i++) { const a = (i / 60) * Math.PI * 2; await mouse("mouseMoved", cx + Math.cos(a) * rx, cy + Math.sin(a) * ry); await sleep(16); } },
    "G unseen": async () => { await mouse("mouseMoved", away.x, away.y); await ev(`window.__unseen = true; document.documentElement.setAttribute('data-window-covered', ''); true`); },
  };
  const results = {};
  for (let run = 0; run < 3; run++) {
    for (const [name, enter] of Object.entries(cases)) {
      await enter(Date.now()); await sleep(1500);
      const cpu0 = descendants(roots), m0 = await busy(), t0 = Date.now();
      if (name === "E turning") await enter(Date.now() + SECONDS * 1000); else await sleep(SECONDS * 1000);
      const cpu1 = descendants(roots), m1 = await busy(), secs = (Date.now() - t0) / 1000;
      (results[name] ??= []).push({ cpuPct: +(100 * (cpu1 - cpu0) / secs).toFixed(1), rendererBusyPct: +(100 * (m1.TaskDuration - m0.TaskDuration) / secs).toFixed(1), styleRecalcs: m1.RecalcStyleCount - m0.RecalcStyleCount });
      if (name === "G unseen") {
        check("unseen: no stream in the pane", !(await ev(`!!document.querySelector('img.sim-picture')`)));
        await ev(`window.__unseen = false; document.documentElement.removeAttribute('data-window-covered'); true`);
        await until(() => ev(`!!document.querySelector('img.sim-picture') && document.querySelector('img.sim-picture').naturalWidth > 0`), 20_000, "stream back");
      }
    }
  }
  console.log("COST (per process tree: Electron app + server + serve-sim; CPU % of one core, renderer main-thread busy %)");
  for (const [name, runs] of Object.entries(results)) console.log(name.padEnd(18), JSON.stringify(runs));
  fs.writeFileSync(path.join(OUT, "cost.json"), JSON.stringify(results, null, 2));
  console.log("OUT", OUT);
  server?.close();
} finally {
  await live.stop();
}
