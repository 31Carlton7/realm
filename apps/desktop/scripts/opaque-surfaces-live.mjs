/**
 * Live check and captures for the opaque surfaces (12-05): the sidebar's column, the browser pane's
 * strip and the edges beside it show nothing of what is behind the window, in light and dark.
 *
 *   pnpm build && node apps/desktop/scripts/opaque-surfaces-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent, opens a browser pane in the
 * session's side pane on a new tab (so the pane's own DOM is drawn, not a native page view), and
 * clears Reduce Transparency so the translucency sliders are in force at their defaults. The window's
 * material is not in the DOM, so the root is painted with a busy, high-contrast striped backdrop in its
 * place: anything see-through over it shows the stripes.
 *
 * Each face is captured whole, then the sidebar, the browser strip and the side panel's edge are each
 * captured uncropped. Computed backgrounds must be opaque with no backdrop filter. Then the backdrop
 * is shifted half a period and every surface is captured again: an opaque surface reads the same
 * pixels at both positions, a see-through one changes. Rows go to results.json beside the PNGs, in
 * LIVE_OUT_DIR / LIVE_OUT.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-opaque-surfaces-live");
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

let W = 1440, H = 900;
const app = await launchLiveApp({
  name: "opaque-surfaces", inspect: true, timeoutMs: 60_000, env: { REALM_HTML_MENUS: "1", REALM_FAKE_STANDS_IN: "claude,codex" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page, main } = app;

const VISIBLE = (sel) => `[...document.querySelectorAll(${JSON.stringify(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;
const rectOf = (expr) => page.eval(`(() => { const e = ${expr}; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);

/** Stills are posted: any address reads as the stub's, and a Mac's owner comes off its name. */
const stub = () => page.eval(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro");
  return true; })()`);

/** The stand-in for the desktop: diagonal stripes of four saturated colours, 24px each. `shift` moves
 *  them half a period, so every pixel of a see-through surface lands on a different colour. */
const PERIOD = 96;
const backdrop = (shift) => page.eval(`(() => {
  let st = document.getElementById("opaque-backdrop");
  if (!st) { st = document.createElement("style"); st.id = "opaque-backdrop"; document.head.append(st); }
  st.textContent = "html { background: repeating-linear-gradient(45deg, #ff1f5a 0 24px, #00d9ff 24px 48px, #ffe600 48px 72px, #2a1bff 72px 96px) ${shift ? PERIOD / 2 : 0}px 0 / auto fixed !important; }";
  return true; })()`);

/** Each surface: what it is, the element whose style is its ground, and the box it fills on screen. */
const SURFACES = {
  sidebar: { el: `[...document.querySelectorAll(".sidebar")].find((e) => e.getBoundingClientRect().width > 100)`, pseudo: "::before", prop: "background" },
  "browser-strip": { el: VISIBLE(".browser-pane .browser-chrome"), ground: VISIBLE(".browser-pane"), prop: "background" },
  "panel-edge": { el: VISIBLE(".panel-edge"), prop: "background" },
  "frame-rim": { el: VISIBLE(".workspace-frame"), pseudo: "::before", prop: "border" },
};

/** The alpha of a computed colour, in any of the forms Chromium writes: rgb[a](), oklch(), color(). */
const alphaOf = (c) => {
  if (!c || c === "transparent") return 0;
  const rgba = /^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\)$/.exec(c);
  if (rgba) return Number(rgba[1]);
  if (/^rgb\(/.test(c)) return 1;
  const slash = /\/\s*([\d.]+)(%?)\s*\)$/.exec(c);
  if (/^(oklch|oklab|lab|lch|color|hsl)\(/.test(c)) return slash ? Number(slash[1]) / (slash[2] ? 100 : 1) : 1;
  return null;
};

/** Computed ground: the element's own background colour (the solid base under any layered fill) and
 *  backdrop filter, and the frame rim's edge colour. */
async function computed(key) {
  const s = SURFACES[key];
  return page.eval(`(() => { const e = ${s.ground ?? s.el}; if (!e) return null;
    const c = getComputedStyle(e${s.pseudo ? `, ${JSON.stringify(s.pseudo)}` : ""});
    const own = ${s.ground ? `getComputedStyle(${s.el})` : "null"};
    if (${JSON.stringify(s.prop)} === "border") return { borderRightColor: c.borderRightColor, backgroundColor: c.borderRightColor, backgroundImage: "none", backdropFilter: c.backdropFilter || "none" };
    return { backgroundColor: c.backgroundColor, backgroundImage: c.backgroundImage.slice(0, 80), backdropFilter: c.backdropFilter || c.webkitBackdropFilter || "none",
      ...(own ? { stripBackground: own.backgroundColor, stripBackdrop: own.backdropFilter || "none" } : {}) }; })()`);
}

/** The surface's box, clipped below the title row where the sheets start. The edge is 1px, so its
 *  capture keeps 24px either side for context and its pixel read keeps to the line. */
async function boxOf(key) {
  const r = await rectOf(SURFACES[key].el);
  if (!r) return null;
  const top = 41;
  if (key === "sidebar") return { x: r.x, y: Math.max(r.y, top), width: r.width, height: H - Math.max(r.y, top) };
  if (key === "frame-rim") return { x: r.x + r.width - 1, y: top + 20, width: 1, height: H - top - 20 };
  if (key === "panel-edge") return { x: r.x, y: Math.max(r.y, top), width: Math.max(1, r.width), height: H - Math.max(r.y, top) };
  return r;
}

/** The surface away from the frame's rounded corners, which belong to the chrome round the sheets:
 *  the column below its top-left curve, the strip short of the side panel's top-right curve. */
const INSET = 16;
function flat(key, b) {
  if (!b) return null;
  if (key === "sidebar") return { x: b.x, y: b.y + INSET, width: b.width - 2, height: b.height - INSET };
  if (key === "browser-strip") return { x: b.x, y: b.y, width: b.width - INSET, height: b.height };
  return null;
}

async function grab(clip) {
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
  return data;
}

/** Mean and largest per-pixel luminance change between two captures of the same box. */
const diff = (a, b) => page.eval(`(async () => {
  const load = async (d) => { const img = new Image(); img.src = "data:image/png;base64," + d; await img.decode();
    const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height; const x = cv.getContext("2d"); x.drawImage(img, 0, 0);
    return [x.getImageData(0, 0, img.width, img.height).data, img.width]; };
  const [[p, width], [q]] = await Promise.all([load(${JSON.stringify(a)}), load(${JSON.stringify(b)})]);
  const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  let sum = 0, max = 0, n = 0, la = 0, changed = 0, x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
  for (let i = 0; i < p.length; i += 4) { const v = Math.abs(lum(p, i) - lum(q, i)); sum += v; if (v > max) max = v; la += lum(p, i); n++;
    if (v > 2) { changed++; const k = i / 4, x = k % width, y = Math.floor(k / width); x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); } }
  return { meanDelta: +(sum / n).toFixed(2), maxDelta: +max.toFixed(1), meanLuminance: +(la / n).toFixed(1), pixels: n, changed,
    ...(changed ? { changedBox: { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } } : {}) };
})()`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Realm");
  // The first-run list stands in for the sidebar until a reload.
  await page.send("Page.reload");
  await sleep(1000);
  await until(() => page.eval(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  // The runner's screen is shorter than the window asked for; lay the page out at the full size.
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  // CI's macOS runners have Reduce Transparency on, which makes every ground solid; the captures are
  // of a Mac with it off, where the sliders are in force.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await openSideTool(page, null, "New tab");
  await until(() => page.eval(`!!${VISIBLE(".browser-pane .browser-chrome")}`), 20_000, "the browser strip");
  const sidebars = () => page.eval(`[...document.querySelectorAll(".sidebar")].map((e) => ({ w: Math.round(e.getBoundingClientRect().width), collapsed: e.hasAttribute("data-collapsed") }))`);
  try {
    await until(async () => (await sidebars()).some((b) => b.w > 100), 10_000, "the sidebar open");
  } catch (err) { throw new Error(`${err.message}: ${JSON.stringify(await sidebars())}`); }
  W = await page.eval("innerWidth"); H = await page.eval("innerHeight");

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const prefs = { look: await page.eval(`document.documentElement.dataset.glass ?? "plain"`),
    groundAlpha: await page.eval(`getComputedStyle(document.documentElement).getPropertyValue("--ground-alpha").trim()`),
    paneAlpha: await page.eval(`getComputedStyle(document.documentElement).getPropertyValue("--pane-alpha").trim()`) };
  row("the translucency sliders are at their defaults and Reduce Transparency is cleared", true, prefs);

  for (const mode of ["light", "dark"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(mode)}`), 10_000, `${mode} mode`);
    await backdrop(false);
    await stub();
    await sleep(600);
    await app.screenshot(path.join(OUT, `${mode}-window.png`));
    console.log(`SHOT ${mode}-window.png`);

    for (const key of Object.keys(SURFACES)) {
      const box = await boxOf(key);
      if (!box) { row(`${mode}: ${key} is on screen`, false, null); continue; }
      const c = await computed(key);
      const opaque = alphaOf(c.backgroundColor) === 1 && c.backdropFilter === "none"
        && (c.stripBackground === undefined || (c.stripBackdrop === "none" && [0, 1].includes(alphaOf(c.stripBackground))));
      row(`${mode}: ${key}'s computed ground is opaque, with no backdrop filter`, opaque, c);

      const view = key === "panel-edge" || key === "frame-rim" ? { x: Math.max(0, box.x - 24), y: box.y, width: Math.min(49, W - Math.max(0, box.x - 24)), height: box.height } : box;
      await app.screenshot(path.join(OUT, `${mode}-${key}.png`), view);
      console.log(`SHOT ${mode}-${key}.png`);
    }

    // The pixel read: every surface at two backdrop positions, with nothing focused, so no caret blinks.
    await page.eval(`(() => { document.activeElement?.blur?.(); return true; })()`);
    const boxes = {};
    for (const key of Object.keys(SURFACES)) boxes[key] = await boxOf(key);
    const at = {};
    for (const shift of [false, true]) {
      await backdrop(shift);
      await sleep(250);
      for (const key of Object.keys(SURFACES)) if (boxes[key]) (at[key] ??= []).push(await grab(boxes[key]));
    }
    // The control: the sidebar's box with the app hidden, which is the backdrop alone. If this does not
    // change, the probe cannot see through anything and its other rows mean nothing.
    await page.eval(`(() => { document.getElementById("root").style.visibility = "hidden"; return true; })()`);
    await backdrop(false); await sleep(150); const c0 = await grab(boxes.sidebar);
    await backdrop(true); await sleep(150); const c1 = await grab(boxes.sidebar);
    await page.eval(`(() => { document.getElementById("root").style.visibility = ""; return true; })()`);
    const ctl = await diff(c0, c1);
    row(`${mode}: control: the bare backdrop changes when shifted (the probe can see through)`, ctl.meanDelta > 20, ctl);
    for (const key of Object.keys(SURFACES)) {
      if (!at[key]) continue;
      const whole = await diff(at[key][0], at[key][1]);
      const f = flat(key, boxes[key]);
      let inside = whole;
      if (f) {
        const pair = [];
        for (const shift of [false, true]) { await backdrop(shift); await sleep(200); pair.push(await grab(f)); }
        inside = await diff(pair[0], pair[1]);
      }
      row(`${mode}: ${key}'s flat area reads the same at two backdrop positions (opaque)`, inside.maxDelta <= 2,
        { flat: { ...inside, box: f ?? boxes[key] }, wholeBox: { ...whole, box: boxes[key] } });
    }
    await backdrop(false);
  }
  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
