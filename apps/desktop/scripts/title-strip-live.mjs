/**
 * Live check and captures for the window's title row (the owner, 12-21: "the left side of this strip
 * should match the right one and be a solid color"). The row runs across the session's bar and the
 * side panel's tabs; it must be one solid colour either side of the seam between them, whatever the
 * side panel shows, and with no part of it see-through.
 *
 *   pnpm build && LIVE_TAG=after node apps/desktop/scripts/title-strip-live.mjs
 *
 * Boots the built app quietly on a scratch home in the owner's look (Rosé Pine dark, One light, the
 * rain-boulevard wall behind a begun session, sidebar 55, panes 0), with the scripted agent standing in
 * for Claude. For each case it captures the window with a clear default background, so anything
 * see-through keeps its alpha, and samples 5×5 patches of the row a few px either side of the seam and
 * along the session's bar. Both sides must be one opaque colour. It also records the strip's height,
 * the sidebar column's and the side pane's own grounds, and that the wall still shows under the bar.
 *
 * Stills are the capture laid on a flat grey standing in for the desktop (a CDP capture holds none of
 * the window's material). Rows and samples go to results.json in LIVE_OUT_DIR, files are prefixed
 * with LIVE_TAG.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-title-strip-live");
const TAG = process.env.LIVE_TAG ?? "after";
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && TAG !== "before") process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify(rows, null, 2));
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
const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" },
};
/** The desktop behind the window, for the stills only: a grey like the material's. */
const DESKTOP = "#4a4a52";

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-titlestrip-home-"));
const app = await launchLiveApp({
  name: "titlestrip", inspect: true, timeoutMs: 60_000,
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1" },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
/** The session's panel: the top one outside the side panel. */
const SESSION_PANEL = `[...document.querySelectorAll('.panehost .panel[data-window-top]')].find((p) => !p.closest('#side-panel') && p.querySelector('.session-pane'))`;
const SIDE = `(() => { const s = document.querySelector('#side-panel'); return s && s.checkVisibility() && s.getBoundingClientRect().width > 0 ? s : null; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  for (const em of document.querySelectorAll(".hero-greeting em")) em.textContent = "Ada";
  return true; })()`);

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await page.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);
}

async function setFace(api, mode, theme) {
  await api.call("settings.set", { key: `ui.themeName.${mode}`, value: theme });
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(theme)}`), 10_000, `${theme} ${mode}`);
  await sleep(1200);
}

/** 5×5 patches of a capture: each one's most common RGBA and its spread (max − min over the channels). */
const patches = (png, points) => ev(`(async () => {
  const img = new Image(); img.src = "data:image/png;base64," + ${js(png)}; await img.decode();
  const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height;
  const x = cv.getContext("2d", { willReadFrequently: true, colorSpace: "srgb" }); x.drawImage(img, 0, 0);
  return ${js(points)}.map((p) => {
    const d = x.getImageData(p.x - 2, p.y - 2, 5, 5, { colorSpace: "srgb" }).data, counts = new Map(), lo = [255, 255, 255, 255], hi = [0, 0, 0, 0];
    for (let i = 0; i < d.length; i += 4) { const k = [d[i], d[i + 1], d[i + 2], d[i + 3]]; counts.set(k.join(","), (counts.get(k.join(",")) ?? 0) + 1);
      for (let c = 0; c < 4; c++) { lo[c] = Math.min(lo[c], k[c]); hi[c] = Math.max(hi[c], k[c]); } }
    const mode = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0].split(",").map(Number);
    return { ...p, rgba: mode, spread: Math.max(...hi.map((h, c) => h - lo[c])) };
  });
})()`);

/** The capture on the stand-in desktop, and a crop of it. */
const onDesktop = (png, crop = null, scale = 1) => ev(`(async () => {
  const img = new Image(); img.src = "data:image/png;base64," + ${js(png)}; await img.decode();
  const c = ${js(crop)} ?? { x: 0, y: 0, width: img.width, height: img.height }, k = ${scale};
  const cv = document.createElement("canvas"); cv.width = c.width * k; cv.height = c.height * k;
  const x = cv.getContext("2d"); x.imageSmoothingEnabled = false; x.fillStyle = ${js(DESKTOP)}; x.fillRect(0, 0, cv.width, cv.height);
  x.drawImage(img, c.x, c.y, c.width, c.height, 0, 0, cv.width, cv.height);
  return cv.toDataURL("image/png").split(",")[1]; })()`);

/** Where to sample, and what the layout around the row is. */
const geometry = () => ev(`(() => {
  const s = ${SESSION_PANEL}, side = ${SIDE};
  if (!s) return null;
  const bar = s.querySelector(':scope > .panel-bar').getBoundingClientRect();
  const seam = side ? Math.round(side.getBoundingClientRect().left) : null;
  const quiet = (x, y) => { const e = document.elementFromPoint(x, y); return !!e && !e.closest('button, [role=button], [role=tab], svg, input'); };
  const along = [];
  for (let x = Math.round(bar.left) + 8; x < (seam ?? bar.right) - 8; x += 24) if (quiet(x, 4) && quiet(x, 33)) along.push(x);
  const sideBar = side?.querySelector('.panel[data-window-top] > .panel-bar')?.getBoundingClientRect() ?? null;
  const wall = s.querySelector('canvas.hero-backdrop[data-wall]');
  return {
    seam, barHeight: Math.round(bar.height), barTop: Math.round(bar.top), barLeft: Math.round(bar.left), barRight: Math.round(bar.right),
    sideBarHeight: sideBar ? Math.round(sideBar.height) : null,
    along: along.filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 8)) === 0),
    wall: wall ? { drawn: wall.hasAttribute('data-drawn'), hidden: wall.hidden, top: Math.round(wall.getBoundingClientRect().top) } : null,
    sidebarGround: getComputedStyle(document.querySelector('.sidebar'), '::before').backgroundImage + ' | ' + getComputedStyle(document.querySelector('.sidebar'), '::before').backgroundColor,
    rowGround: getComputedStyle(document.querySelector('.app'), '::before').backgroundColor,
    railGround: getComputedStyle(document.querySelector('.app-rail')).backgroundColor,
    sessionBar: getComputedStyle(s.querySelector(':scope > .panel-bar')).backgroundColor,
    sideBarGround: side ? getComputedStyle(side.querySelector('.panel[data-window-top] > .panel-bar')).backgroundColor : null,
    page: getComputedStyle(document.documentElement).getPropertyValue('--page').trim(),
    chrome: getComputedStyle(document.documentElement).getPropertyValue('--chrome-ground').trim(),
  };
})()`);

const results = [];
async function shootCase(name, { sideContentPoint = null } = {}) {
  await stub();
  await sleep(300);
  const g = await geometry();
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x: 0, y: 0, width: W, height: H, scale: 1 } });
  const pts = [];
  if (g.seam !== null) for (const y of [4, 33]) { pts.push({ at: "left of the seam", x: g.seam - 6, y }); pts.push({ at: "right of the seam", x: g.seam + 6, y }); }
  for (const x of g.along) pts.push({ at: "along the session's bar", x, y: 4 });
  pts.push({ at: "row over the sidebar", x: 200, y: 4 });
  pts.push({ at: "the rail", x: 4, y: 600 });
  // Under the bar, in the session: the wall should still vary there.
  const under = { x: Math.round((g.barLeft + (g.seam ?? g.barRight)) / 2), y: 400 };
  if (sideContentPoint) pts.push({ at: "the side pane's own ground", ...sideContentPoint });
  const samples = await patches(data, pts);
  const wallPatch = await ev(`(async () => {
    const img = new Image(); img.src = "data:image/png;base64," + ${js(data)}; await img.decode();
    const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height; const x = cv.getContext("2d", { willReadFrequently: true }); x.drawImage(img, 0, 0);
    const d = x.getImageData(${under.x} - 40, ${under.y} - 40, 80, 80).data; let lo = 255, hi = 0;
    for (let i = 0; i < d.length; i += 4) { const l = (d[i] + d[i + 1] + d[i + 2]) / 3; lo = Math.min(lo, l); hi = Math.max(hi, l); }
    return { at: ${js(under)}, lumaRange: Math.round(hi - lo) }; })()`);
  const strip = samples.filter((s) => s.at !== "the rail" && s.at !== "the side pane's own ground" && s.at !== "row over the sidebar");
  const key = (s) => s.rgba.join(",");
  const colours = [...new Set(strip.map(key))];
  const opaque = strip.every((s) => s.rgba[3] === 255);
  const flat = strip.every((s) => s.spread <= 1);
  const left = samples.filter((s) => s.at === "left of the seam").map(key), right = samples.filter((s) => s.at === "right of the seam").map(key);
  const sidesEqual = g.seam === null ? null : left.every((l, i) => l === right[i]);
  const file = `${TAG}-${name}.png`;
  fs.writeFileSync(path.join(OUT, file), Buffer.from(await onDesktop(data), "base64"));
  console.log(`SHOT ${file}`);
  if (g.seam !== null) {
    const crop = { x: Math.max(0, g.seam - 320), y: 0, width: 760, height: 130 };
    fs.writeFileSync(path.join(OUT, `${TAG}-${name}-seam.png`), Buffer.from(await onDesktop(data, crop, 2), "base64"));
    console.log(`SHOT ${TAG}-${name}-seam.png`);
  }
  results.push({ case: name, geometry: g, samples, wallPatch });
  fs.writeFileSync(path.join(OUT, `${TAG}-samples.json`), JSON.stringify(results, null, 2));
  row(`${name}: the title row is one opaque colour${g.seam === null ? "" : " either side of the seam"}`, colours.length === 1 && opaque && flat && sidesEqual !== false,
    { colours, opaque, flat, sidesEqual, barHeight: g.barHeight });
  return { g, samples, wallPatch };
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await sleep(1000);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await emulate();
  await ev(`window.realm.motion.set("off")`).catch(() => {});
  await setFace(api, "dark", "rosepine");

  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: TITLE, permissionMode: "default" });
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(TITLE)}))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(TITLE)})).click(); return true; })()`);
  await sleep(800);
  await ev(`(() => { for (const b of document.querySelectorAll('.panel-bar button[aria-label^="Close"]')) if (!b.closest('.panel').textContent.includes(${js(TITLE)})) b.click(); return true; })()`);
  await sleep(500);
  await api.call("sessions.send", { id: session.id, text: "Write a short note.", attachments: [], mentions: [] });
  await until(() => ev(`!!document.querySelector('.session-pane canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])')`), 30_000, "the session's wall");
  await sleep(1500);

  // 1. His setup: Rosé Pine dark, the wall behind the session, the side panel on Documents.
  await openSideTool(page, null, "Documents");
  await until(() => ev(`!!document.querySelector('#side-panel .documents-pane')`), 20_000, "Documents in the side panel");
  await sleep(1500);
  const docPoint = await ev(`(() => { const d = document.querySelector('#side-panel .documents-pane').getBoundingClientRect(); return { x: Math.round(d.right - 12), y: Math.round(d.bottom - 12) }; })()`);
  const one = await shootCase("dark-rosepine-documents", { sideContentPoint: docPoint });
  row("the wall still shows under the session's bar", one.g.wall?.drawn && !one.g.wall.hidden && one.wallPatch.lumaRange > 4, { wall: one.g.wall, under: one.wallPatch });

  await setFace(api, "dark", "catppuccin");
  await shootCase("dark-catppuccin-documents", { sideContentPoint: docPoint });
  await setFace(api, "dark", "rosepine");

  // 2. The same, the side panel on a web page.
  await ev(`(async () => { await ${STORE}.getState().newBrowser(null, { sessionId: ${js(session.id)} }); return true; })()`);
  await until(() => ev(`!!document.querySelector('#side-panel .browser-chrome') && !document.querySelector('#side-panel .pane-slot:not([hidden]) .documents-pane')`), 20_000, "a web page in the side panel");
  await sleep(1500);
  await shootCase("dark-rosepine-web");

  // 3. The same, the side panel closed.
  await ev(`(() => { document.querySelector('button[aria-label="Hide side panel"]').click(); return true; })()`);
  await until(() => ev(`!${SIDE}`), 10_000, "the side panel closed");
  await sleep(1200);
  await shootCase("dark-rosepine-closed");

  // 4. One light, no picture, the side panel open on Documents and closed.
  await ev(`(async () => { await ${STORE}.getState().setBackground("off"); return true; })()`);
  await setFace(api, "light", "one");
  await ev(`(() => { document.querySelector('button[aria-label="Show side panel"]').click(); return true; })()`);
  await until(() => ev(`!!${SIDE}`), 10_000, "the side panel shown");
  await ev(`(() => { const tab = [...document.querySelectorAll('#side-panel .pane-tab')].find((t) => /Documents/.test(t.textContent)); tab?.querySelector('.pane-tab-label')?.click(); return true; })()`);
  await until(() => ev(`!!document.querySelector('#side-panel .pane-slot:not([hidden]) .documents-pane')`), 10_000, "Documents again");
  await sleep(1500);
  await shootCase("light-one-documents", { sideContentPoint: docPoint });
  await ev(`(() => { document.querySelector('button[aria-label="Hide side panel"]').click(); return true; })()`);
  await until(() => ev(`!${SIDE}`), 10_000, "the side panel closed");
  await sleep(1200);
  await shootCase("light-one-closed");

  api.close();
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
