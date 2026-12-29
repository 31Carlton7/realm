/**
 * Live check and captures for the image viewer's ground and middle-button pan, and the simulator
 * pane's ground (12-05).
 *
 *   pnpm build && node apps/desktop/scripts/viewer-ground-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent and opens a simulator tab in
 * the session's side pane (whatever it lists on this Mac; no device is booted). Then, in light and
 * dark, it opens a test card in the media viewer and:
 *
 *   1. The ground: the viewer's dotted canvas and the simulator pane each compute to the theme's
 *      `--canvas`, opaque, with the dots kept on the viewer. The window's material is not in the DOM,
 *      so the root is painted with bright stripes in its place, and a patch of each ground is captured
 *      with the stripes at two positions: an opaque ground reads the same both times.
 *   2. The pan: with the pen out at fit, a middle-button drag moves the picture by the drag and draws
 *      nothing, and the closed hand goes once the button is up; zoomed in to 200%, the same drag pans.
 *      Captures before and after.
 *
 * Rows go to results.json beside the PNGs, in LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-viewer-ground-live");
fs.mkdirSync(OUT, { recursive: true });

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
const app = await launchLiveApp({
  name: "viewer-ground", inspect: true, timeoutMs: 60_000, env: { REALM_HTML_MENUS: "1", REALM_FAKE_STANDS_IN: "claude,codex" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);

const VISIBLE = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const rectOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

/** Stills are posted: any address reads as the stub's, and a Mac's owner comes off its name. */
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro");
  return true; })()`);

/** The stand-in for the desktop: diagonal stripes of four saturated colours. `shift` moves them half
 *  a period, so every pixel of a see-through ground lands on a different colour. */
const backdrop = (shift) => ev(`(() => {
  let st = document.getElementById("ground-backdrop");
  if (!st) { st = document.createElement("style"); st.id = "ground-backdrop"; document.head.append(st); }
  st.textContent = "html { background: repeating-linear-gradient(45deg, #ff1f5a 0 24px, #00d9ff 24px 48px, #ffe600 48px 72px, #2a1bff 72px 96px) ${shift ? 48 : 0}px 0 / auto fixed !important; }";
  return true; })()`);

async function grab(clip) {
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
  return data;
}

/** Largest per-pixel luminance change between two captures of the same box. */
const diff = (a, b) => ev(`(async () => {
  const load = async (d) => { const img = new Image(); img.src = "data:image/png;base64," + d; await img.decode();
    const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height; const x = cv.getContext("2d"); x.drawImage(img, 0, 0);
    return x.getImageData(0, 0, img.width, img.height).data; };
  const [p, q] = await Promise.all([load(${JSON.stringify(a)}), load(${JSON.stringify(b)})]);
  const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  let max = 0, sum = 0, n = 0;
  for (let i = 0; i < p.length; i += 4) { const v = Math.abs(lum(p, i) - lum(q, i)); sum += v; n++; if (v > max) max = v; }
  return { maxDelta: +max.toFixed(1), meanDelta: +(sum / n).toFixed(2), pixels: n };
})()`);

/** The ground a surface computes, beside what `--canvas` resolves to on the same page. */
const groundOf = (expr) => ev(`(() => { const e = ${expr}; if (!e) return null; const c = getComputedStyle(e);
  const probe = document.createElement("div"); probe.style.background = "var(--canvas)"; document.body.append(probe);
  const canvas = getComputedStyle(probe).backgroundColor; probe.remove();
  return { backgroundColor: c.backgroundColor, canvasToken: canvas, backgroundImage: c.backgroundImage.slice(0, 90), backdropFilter: c.backdropFilter || "none" }; })()`);

/** A patch of a ground, captured at both backdrop positions: an opaque ground does not change. */
async function stillOverStripes(clip) {
  await page.eval(`(() => { document.activeElement?.blur?.(); return true; })()`);
  const pair = [];
  for (const shift of [false, true]) { await backdrop(shift); await sleep(250); pair.push(await grab(clip)); }
  await backdrop(false);
  return diff(pair[0], pair[1]);
}

const translate = () => ev(`(() => { const f = document.querySelector(".media-viewer-frame"); const m = /translate\\((-?[\\d.]+)px, (-?[\\d.]+)px\\)/.exec(f?.style.transform ?? ""); return m ? { x: +m[1], y: +m[2] } : null; })()`);
const canvasState = () => ev(`(() => { const c = document.querySelector(".media-viewer-canvas"); return { panning: c?.hasAttribute("data-panning") ?? null, drawing: c?.hasAttribute("data-drawing") ?? null,
  cursor: c ? getComputedStyle(c).cursor : null, marks: document.querySelectorAll(".media-viewer-marks :is(polyline, rect, text)").length }; })()`);
const mouse = (type, x, y, button, buttons) => page.send("Input.dispatchMouseEvent", { type, x, y, button, buttons, clickCount: type === "mouseMoved" ? 0 : 1 });

/** A middle-button drag from the canvas's middle, with the hand's state read while it is held. */
async function middleDrag(dx, dy) {
  const c = await rectOf(`document.querySelector(".media-viewer-canvas")`);
  const x = Math.round(c.x + c.width / 2), y = Math.round(c.y + c.height / 3);
  await mouse("mousePressed", x, y, "middle", 4);
  for (let i = 1; i <= 6; i++) await mouse("mouseMoved", x + (dx * i) / 6, y + (dy * i) / 6, "middle", 4);
  const held = await canvasState();
  await mouse("mouseReleased", x + dx, y + dy, "middle", 0);
  await sleep(150);
  return { held, after: await canvasState() };
}

const press = (label) => ev(`(() => { const b = [...document.querySelectorAll(".media-viewer button")].find((x) => x.getAttribute("aria-label") === ${JSON.stringify(label)}); b?.click(); return !!b; })()`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Realm");
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  // CI's runners have Reduce Transparency on, which makes every ground solid; these are of a Mac with it off.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });

  // The test card: a few coloured blocks and a label, drawn in the page and written to the scratch home.
  const card = path.join(app.home, "test-card.png");
  const dataUrl = await ev(`(() => { const c = document.createElement("canvas"); c.width = 640; c.height = 400; const x = c.getContext("2d");
    const cols = ["#e8e8e8", "#e6d23a", "#3ad6e6", "#3ae66a", "#d63ae6", "#e63a3a", "#3a5ae6"];
    cols.forEach((col, i) => { x.fillStyle = col; x.fillRect(i * c.width / cols.length, 0, c.width / cols.length + 1, 300); });
    x.fillStyle = "#202020"; x.fillRect(0, 300, 640, 100); x.fillStyle = "#ffffff"; x.font = "600 40px sans-serif"; x.fillText("Test card", 230, 365);
    return c.toDataURL("image/png"); })()`);
  fs.writeFileSync(card, Buffer.from(dataUrl.split(",")[1], "base64"));

  // The simulator, in the session's side pane: whatever this Mac lists, since nothing is booted.
  await openSideTool(page, null, "New tab");
  await until(() => ev(`[...document.querySelectorAll('.new-tab .new-tab-row')].some((r) => r.textContent.includes("Simulator"))`), 20_000, "the new tab's Simulator row");
  await ev(`(() => { [...document.querySelectorAll('.new-tab .new-tab-row')].find((r) => r.textContent.includes("Simulator")).click(); return true; })()`);
  await until(() => ev(`!!${VISIBLE(".sim-pane")}`), 30_000, "the simulator pane");
  await sleep(1500);

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);

    // ── The simulator pane ──
    await backdrop(false);
    await stub();
    await sleep(500);
    const sim = await rectOf(VISIBLE(".sim-pane"));
    await app.screenshot(path.join(OUT, `${mode}-simulator-window.png`));
    await app.screenshot(path.join(OUT, `${mode}-simulator.png`), sim);
    console.log(`SHOT ${mode}-simulator.png`);
    const simGround = await groundOf(VISIBLE(".sim-pane"));
    row(`${mode}: the simulator pane computes to the theme's --canvas, opaque`,
      simGround?.backgroundColor === simGround?.canvasToken && !/rgba\(.*, 0\)|transparent/.test(simGround?.backgroundColor ?? "transparent") && simGround?.backdropFilter === "none", simGround);
    // A patch at the pane's foot, under whatever the pane lists.
    const simPatch = { x: sim.x + 8, y: sim.y + sim.height - 72, width: Math.min(160, sim.width - 16), height: 64 };
    const simStill = await stillOverStripes(simPatch);
    row(`${mode}: a patch of the simulator pane reads the same at two backdrop positions (opaque)`, simStill.maxDelta <= 2, { ...simStill, box: simPatch });

    // ── The viewer ──
    await ev(`(() => { const s = ${STORE}; s.getState().openViewer({ files: [{ path: ${JSON.stringify(card)} }], spaceId: s.getState().activeSpaceId }); return true; })()`);
    await until(() => ev(`(() => { const i = document.querySelector("img.media-viewer-img"); return !!i && i.naturalWidth > 0 && !!document.querySelector(".media-viewer-frame")?.style.transform; })()`), 20_000, "the test card in the viewer");
    await sleep(600);
    await stub();
    await app.screenshot(path.join(OUT, `${mode}-viewer.png`));
    console.log(`SHOT ${mode}-viewer.png`);
    const viewerGround = await groundOf(`document.querySelector(".media-viewer-canvas")`);
    row(`${mode}: the viewer's canvas computes to the theme's --canvas, opaque, with the dots kept`,
      viewerGround?.backgroundColor === viewerGround?.canvasToken && !/rgba\(.*, 0\)|transparent/.test(viewerGround?.backgroundColor ?? "transparent")
        && /radial-gradient/.test(viewerGround?.backgroundImage ?? "") && viewerGround?.backdropFilter === "none", viewerGround);
    const cv = await rectOf(`document.querySelector(".media-viewer-canvas")`);
    const cvPatch = { x: cv.x + 8, y: cv.y + 8, width: 160, height: 96 };
    const cvStill = await stillOverStripes(cvPatch);
    row(`${mode}: a patch of the viewer's canvas reads the same at two backdrop positions (opaque)`, cvStill.maxDelta <= 2, { ...cvStill, box: cvPatch });

    // ── The pan, at fit with the pen out ──
    row(`${mode}: the pen is out`, (await press("Mark up")) && (await canvasState()).drawing, await canvasState());
    const before = await translate();
    await app.screenshot(path.join(OUT, `${mode}-pan-before.png`));
    const fit = await middleDrag(120, 60);
    const after = await translate();
    await app.screenshot(path.join(OUT, `${mode}-pan-after.png`));
    console.log(`SHOT ${mode}-pan-before.png ${mode}-pan-after.png`);
    row(`${mode}: at fit with the pen out, a middle drag moves the picture by the drag and draws nothing`,
      !!before && !!after && Math.round(after.x - before.x) === 120 && Math.round(after.y - before.y) === 60 && fit.after.marks === 0,
      { before, after, hand: fit });
    row(`${mode}: the closed hand shows while held, and the pen's crosshair is back once the button is up`,
      fit.held.panning && fit.held.cursor === "grabbing" && !fit.after.panning && fit.after.drawing, fit);

    // ── The pan, zoomed in to 200% ──
    for (let i = 0; i < 3; i++) await press("Zoom in");
    await sleep(200);
    const zoomLabel = await ev(`document.querySelector(".media-viewer-zoom")?.textContent`);
    const zb = await translate();
    const zoomed = await middleDrag(-90, -50);
    const za = await translate();
    await app.screenshot(path.join(OUT, `${mode}-pan-zoomed-after.png`));
    row(`${mode}: zoomed in (${zoomLabel}), a middle drag pans the picture`,
      !!zb && !!za && Math.round(za.x - zb.x) === -90 && Math.round(za.y - zb.y) === -50 && zoomed.after.marks === 0, { zoomLabel, before: zb, after: za, hand: zoomed });

    await ev(`(() => { ${STORE}.getState().closeViewer(); return true; })()`);
    await until(() => ev(`!document.querySelector(".media-viewer")`), 5_000, "the viewer closed");
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
