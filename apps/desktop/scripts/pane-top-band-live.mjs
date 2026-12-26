/**
 * The session pane's top over its wall (12-25): the owner saw the pane's top 40px as a see-through strip,
 * the last line of text dissolving into the wallpaper's dots right under the pane bar. Over a wall the
 * pane's top is now its canvas through the depth the transcript dissolves in, and the wall eases in over
 * the same depth below it.
 *
 *   pnpm build && LIVE_OUT_DIR=<dir> node apps/desktop/scripts/pane-top-band-live.mjs
 *
 * Boots the built app on a scratch home with the scripted agent, seeds long chats, and scrolls each to
 * its middle so text sits under the top band. In five looks (Rosé Pine dark and One light over the wave,
 * the same two with the background Off, and dark over the wave at pane opacity 0) and two layouts (one
 * chat, and a split of two chats with the side panel open) it samples, for every session pane, strips of
 * the gutter right of the text column, and fails on:
 *
 *   - band    with the transcript hidden, the pane's rows down to `--fade-top-h` not the canvas: a dot
 *             of the wall, or anything else
 *   - reach   over a wall, the rows just past twice `--fade-top-h`, or the body, changing when the wash
 *             over the wall is taken away: the wall is whole by twice the dissolve's depth, and the body
 *             is the wall as it was
 *   - opaque  the band or the body showing what is behind the window: the material is not in a CDP
 *             capture, so the html is painted with stripes, and each strip must read the same at two
 *             stripe positions
 *   - match   with the background Off, the band not the body's ground
 *   - line    the owner's case, one chat over the wave in each face: a line scrolled half into the band,
 *             and dots in the band's ground under it (read with the transcript hidden)
 *
 * It also shoots Settings over the wall, as a note: a full page wears the same top dissolve over its own
 * wall, and this rule does not reach it. Captures and results.json go to LIVE_OUT_DIR / LIVE_OUT.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { openSideTool } from "./lib/side-tools.mjs";

const js = (v) => JSON.stringify(v);
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-pane-top-band-live");
fs.mkdirSync(OUT, { recursive: true });
const HEAD = (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim(); } catch { return null; } })();
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (pass === false) process.exitCode = 1;
  console.log(`${pass === null ? "NOTE" : pass ? "PASS" : "FAIL"} ${name} ${js(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ head: HEAD, rows }, null, 2));
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      const timer = setTimeout(() => rej(new Error(`${method}: no answer in 30 s`)), 30_000);
      pending.set(i, (msg) => { clearTimeout(timer); if (msg.ok) res(msg.result); else rej(new Error(`${method}: ${msg.error?.message}`)); });
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const PARAS = [
  "**Faster sync.** Large projects now open in under a second, and the queue drains in the order the edits were made, so a burst of saves lands as one write per project.",
  "**Quieter retries.** A request that fails on a flaky network waits a little longer each time and stops after five tries, instead of hammering the server every second until it answers.",
  "**Clearer conflicts.** When two people change the same line, the editor shows both versions side by side with who wrote each, and keeps the newer one until someone picks.",
  "**Smaller installs.** The desktop build drops two unused fonts and a copy of the icon set, which takes about forty megabytes off the download on every platform.",
  "**Offline drafts.** A note written without a connection is kept on the device and sent the moment the app is back online, with its original time rather than the time it synced.",
  "**Search that keeps up.** Results now update as you type, and a search across a large workspace returns its first matches before the whole index has been read.",
];
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-pane-top-script-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, js([{ on: "PT long", emit: [{ kind: "text", text: PARAS.join("\n\n") }] }]));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-pane-top-home-"));

const W = 1600, H = 900;
const LOOKS = [
  { name: "dark-wave", mode: "dark", theme: "rosepine", background: "wave", paneAlpha: 60, wall: true },
  { name: "light-wave", mode: "light", theme: "one", background: "wave", paneAlpha: 60, wall: true },
  { name: "dark-off", mode: "dark", theme: "rosepine", background: "off", paneAlpha: 60, wall: false },
  { name: "light-off", mode: "light", theme: "one", background: "off", paneAlpha: 60, wall: false },
  { name: "dark-wave-pane0", mode: "dark", theme: "rosepine", background: "wave", paneAlpha: 0, wall: true },
];
/** The grey the owner's screen showed through, for the crops. */
const GREY = "rgb(77, 75, 73)";
const STRIPES = (shift) => `repeating-linear-gradient(45deg, #ff1f5a 0 24px, #00d9ff 24px 48px, #ffe600 48px 72px, #2a1bff 72px 96px) ${shift}px 0 / auto fixed`;

const app = await launchLiveApp({
  name: "pane-top-band", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile, REALM_HTML_MENUS: "1" },
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
let api = null;

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function' && 'toastReserve' in v.getState()) return v; } return null; })()`;
const S = `${STORE}.getState()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada").replace(/\\/var\\/folders\\/[^\\s]+/g, "/Users/ada/tmp");
  return true; })()`);
/** The window's material, which a CDP capture does not have: stripes at a shift, the grey, or null for none. */
const material = (shift) => ev(`(() => { document.documentElement.style.background = ${shift === null ? `""` : js(shift === "grey" ? GREY : STRIPES(shift))}; return true; })()`);
/** Hides the transcript, so what is sampled is the pane's ground alone, or shows it again. */
const text = (on) => ev(`(() => { let st = document.getElementById("pt-no-text");
  if (${on}) st?.remove(); else if (!st) { st = document.createElement("style"); st.id = "pt-no-text"; st.textContent = ".transcript { visibility: hidden !important; }"; document.head.append(st); }
  return true; })()`);
/** Takes the wash over the wall away, or puts it back. */
const wash = (on) => ev(`(() => { let st = document.getElementById("pt-no-wash");
  if (${on}) st?.remove(); else if (!st) { st = document.createElement("style"); st.id = "pt-no-wash"; st.textContent = ".transcript-wrap { background: none !important; }"; document.head.append(st); }
  return true; })()`);

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  // CI's runners have Reduce Transparency on, which makes every ground solid; these are of a Mac with it off.
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
    new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
}

/** Every session pane on screen: its box, its text column's, the top dissolve's depth and whether its wall drew. */
const panes = () => ev(`[...document.querySelectorAll('.session-pane')].filter((p) => p.checkVisibility()).map((p) => {
  const r = p.getBoundingClientRect(), col = p.querySelector('.transcript-col')?.getBoundingClientRect(), sc = p.querySelector('.transcript');
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, colRight: col?.right ?? null, scTop: sc?.getBoundingClientRect().top ?? r.top,
    fade: sc ? parseFloat(getComputedStyle(sc).getPropertyValue('--fade-top-h')) || 0 : 0,
    dissolve: sc?.getAttribute('data-dissolve') ?? null, scrolled: sc ? sc.scrollTop : null,
    wall: !!p.querySelector(':scope > canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])'),
    wrapGround: p.querySelector('.transcript-wrap') ? getComputedStyle(p.querySelector('.transcript-wrap')).backgroundImage : null };
})`);

/** The theme's canvas as the screen draws it, resolved through a 2D canvas since it computes to oklch(). */
const canvasRgb = () => ev(`(() => { const p = document.createElement("div"); p.style.background = "var(--canvas)"; document.body.append(p);
  const c = getComputedStyle(p).backgroundColor; p.remove();
  const x = document.createElement("canvas").getContext("2d"); x.fillStyle = c; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data.slice(0, 3)]; })()`);

async function capture() {
  const { data } = await page.send("Page.captureScreenshot", { format: "png" });
  return data;
}

/** Strips of a capture: for each, the share of pixels more than 6 off `want` (dots), its mean colour and
 *  luminance, and, against a second capture, the largest luminance change at any pixel. */
const strips = (png, other, list, want) => ev(`(async () => {
  const load = async (d) => { if (!d) return null; const img = new Image(); img.src = "data:image/png;base64," + d; await img.decode();
    const cv = document.createElement("canvas"); cv.width = img.width; cv.height = img.height; const x = cv.getContext("2d"); x.drawImage(img, 0, 0); return x; };
  const [a, b] = await Promise.all([load(${js(png)}), load(${js(other)})]);
  const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  const want = ${js(want)};
  return ${js(list)}.map((s) => {
    const x0 = Math.round(s.x0), y0 = Math.round(s.y0), w = Math.max(1, Math.round(s.x1) - x0), h = Math.max(1, Math.round(s.y1) - y0);
    const d = a.getImageData(x0, y0, w, h).data, e = b ? b.getImageData(x0, y0, w, h).data : null;
    let n = 0, off = 0, moved = 0; const sum = [0, 0, 0];
    for (let i = 0; i < d.length; i += 4) {
      n++; for (let c = 0; c < 3; c++) sum[c] += d[i + c];
      if (Math.max(Math.abs(d[i] - want[0]), Math.abs(d[i + 1] - want[1]), Math.abs(d[i + 2] - want[2])) > 6) off++;
      if (e) moved = Math.max(moved, Math.abs(lum(d, i) - lum(e, i)));
    }
    const mean = sum.map((v) => Math.round(v / n));
    return { name: s.name, box: [x0, y0, w, h], dots: +(off / n).toFixed(3), mean, moved: +moved.toFixed(1) };
  });
})()`);

async function open(title) {
  // Each split makes a new session, so the seeded ones can fold under Show all.
  await until(() => ev(`(() => { const row = [...document.querySelectorAll('.item-row')].find((b) => b.textContent.includes(${js(title)})); row?.click();
    if (!row) [...document.querySelectorAll('button')].find((b) => /^Show all/.test(b.textContent.trim()))?.click(); return !!row; })()`), 15_000, `${title}'s row`);
  await sleep(900);
}
const scrollMid = () => ev(`[...document.querySelectorAll('.session-pane')].filter((p) => p.checkVisibility()).map((p) => {
  const sc = p.querySelector('.transcript'); if (!sc) return null; sc.scrollTop = Math.round((sc.scrollHeight - sc.clientHeight) * 0.5); sc.dispatchEvent(new Event('scroll')); return sc.scrollTop; })`);
const look = async (l) => {
  await ev(`(async () => { const s = ${S}; await s.setThemeName(${js(l.mode)}, ${js(l.theme)}); await s.setThemePref(${js(l.mode)});
    await s.setBackground(${js(l.background)}); await s.setPaneAlpha(${l.paneAlpha}); await s.setBackgroundMotion?.(false); return true; })()`);
  await until(() => ev(`document.documentElement.dataset.mode === ${js(l.mode)}`), 10_000, l.name);
  await sleep(1200);
};
const panelPlace = () => ev(`document.querySelector(".panehost")?.dataset.panel ?? null`);
const click = (label) => ev(`(() => { const b = document.querySelector('[aria-label=${js(label)}]'); b?.click(); return !!b; })()`);

async function arrange(layout) {
  for (let i = 0; i < 3 && (await ev(`document.querySelectorAll(".panehost .view-main .panel:not([data-tabbed])").length`)) > 1; i++) {
    await ev(`(async () => { await ${S}.closeInPane(); return true; })()`);
    await sleep(700);
  }
  if ((await panelPlace()) === "beside") { await click("Hide side panel"); await sleep(800); }
  await open("Release notes draft");
  if (layout === "split") {
    await ev(`(async () => { await ${S}.splitNewSession("row"); return true; })()`);
    await sleep(1500);
    // The new pane has the keyboard: a row opens there.
    await open("Sync changelog");
    if (!(await click("Show side panel"))) await openSideTool(page, null, "Documents");
    await until(async () => (await panelPlace()) === "beside", 15_000, "the panel beside the chats");
    await ev(`(() => { ${S}.resizePanel(0.34, { commit: false }); return true; })()`);
    await sleep(1000);
  }
}

/** One look and layout: shoot it over two stripe positions and once without the wash, sample every pane, and assert. */
async function check(l, layout) {
  const tag = `${l.name}-${layout}`;
  await scrollMid();
  await sleep(700);
  await stub();
  const list = await panes();
  const want = await canvasRgb();
  await material(0);
  await sleep(250);
  const a = await capture();
  await material(48);
  await sleep(250);
  const b = await capture();
  await material(0);
  await wash(false);
  await sleep(250);
  const c = await capture();
  await wash(true);
  await text(false);
  await sleep(250);
  const d = await capture();
  await text(true);
  await material(null);
  fs.writeFileSync(path.join(OUT, `${tag}.png`), Buffer.from(a, "base64"));
  for (const [i, p] of list.entries()) {
    const clip = { x: p.left, y: Math.max(0, p.top - 36), width: Math.min(p.right - p.left, 900), height: 150, scale: 2 };
    await material("grey");
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip });
    await material(null);
    fs.writeFileSync(path.join(OUT, `${tag}-pane${i}-top.png`), Buffer.from(data, "base64"));
    // The gutter right of the text column: no text or edge blur reaches it, and no scroll map stands there.
    const x0 = (p.colRight ?? p.right - 40) + 8, x1 = p.right - 10;
    const f = p.fade || 40;
    const at = (name, y0, y1) => ({ name, x0, x1, y0: p.top + y0, y1: p.top + y1 });
    const samples = [at("band", 2, f), at("reach", 2 * f, 2 * f + 12), at("body", 2 * f + 60, 2 * f + 120)];
    const s = Object.fromEntries((await strips(a, b, samples, want)).map((x) => [x.name, x]));
    const bare = Object.fromEntries((await strips(a, c, samples, want)).map((x) => [x.name, x]));
    // The whole width of the band, with the transcript hidden, inside the pane's corners.
    const [ground] = await strips(d, null, [{ name: "ground", x0: p.left + 12, x1: p.right - 12, y0: p.scTop + 2, y1: p.scTop + f - 1 }], want);
    const name = `${tag} pane ${i + 1}`;
    const seen = { canvas: want, wall: p.wall, fade: p.fade, dissolve: p.dissolve, gutter: [Math.round(x0), Math.round(x1)], wrapGround: p.wrapGround, ...s };
    if (x1 - x0 < 4) { row(`${name}: gutter`, false, { ...seen, why: "no gutter beside the column to sample" }); continue; }
    if (l.wall && !p.wall) { row(`${name}: wall drawn`, false, seen); continue; }
    row(`${name}: the band down to --fade-top-h is the canvas`, ground.dots <= 0.02, { ...seen, ground });
    if (l.wall) row(`${name}: the wall is at full strength by twice that depth, and the body is the wall`, bare.reach.moved <= 2 && bare.body.moved <= 2,
      { reach: bare.reach.moved, body: bare.body.moved, bandWithoutWash: bare.band.moved });
    else row(`${name}: band is the body's ground`, Math.max(...s.band.mean.map((v, c) => Math.abs(v - s.body.mean[c]))) <= 3 && s.band.dots <= 0.02,
      { band: s.band.mean, body: s.body.mean, dots: s.band.dots });
    row(`${name}: band and body are opaque`, s.band.moved <= 2 && s.body.moved <= 2, { band: s.band.moved, body: s.body.moved });
  }
}

/** The owner's case: one chat over the wave, a line of "Search that keeps up" scrolled half into the band.
 *  The band's ground under the blurred line must have no dots, read with the transcript hidden. */
async function line(l) {
  const tag = `${l.name}-line`;
  const at = await ev(`(() => { const p = [...document.querySelectorAll('.session-pane')].find((x) => x.checkVisibility()); const sc = p?.querySelector('.transcript'); if (!sc) return null;
    const f = parseFloat(getComputedStyle(sc).getPropertyValue('--fade-top-h')) || 40, top = sc.getBoundingClientRect().top;
    const paras = [...sc.querySelectorAll('p')].filter((e) => e.textContent.includes('Search that keeps up'));
    // The first such line the scroller can bring to the band's foot.
    const first = (e) => { const r = document.createRange(); r.selectNodeContents(e); return r.getClientRects()[0]; };
    const max = sc.scrollHeight - sc.clientHeight;
    const to = (e) => { const r = first(e); return sc.scrollTop + Math.round(r.top + r.height / 2 - (top + f)); };
    const para = paras.find((e) => to(e) >= 0 && to(e) <= max); if (!para) return null;
    sc.scrollTop = to(para); sc.dispatchEvent(new Event('scroll'));
    para.dataset.ptLine = ""; return { f, top };
  })()`);
  if (!at) { row(`${tag}: the band under a half-hidden line has no dots`, false, { why: "no line to scroll" }); return; }
  await sleep(900);
  await stub();
  const box = await ev(`(() => { const para = document.querySelector('[data-pt-line]'); const r = document.createRange(); r.selectNodeContents(para);
    const rs = [...r.getClientRects()], q = rs[0], on = rs.filter((x) => Math.abs(x.top - q.top) < 4 && x.width > 0); delete para.dataset.ptLine;
    return { left: Math.min(...on.map((x) => x.left)), right: Math.max(...on.map((x) => x.right)), top: q.top, bottom: Math.max(...on.map((x) => x.bottom)) }; })()`);
  const want = await canvasRgb();
  const [p] = await panes();
  await material(0);
  await sleep(250);
  const withText = await capture();
  await text(false);
  await sleep(250);
  const bare = await capture();
  await text(true);
  const region = { name: "under the line", x0: box.left, x1: box.right, y0: Math.max(at.top + 2, box.top), y1: at.top + at.f - 1 };
  const [under] = await strips(bare, null, [region], want);
  const [inked] = await strips(withText, null, [region], want);
  await material("grey");
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x: p.left, y: Math.max(0, p.top - 36), width: Math.min(p.right - p.left, 900), height: 150, scale: 2 } });
  await material(null);
  fs.writeFileSync(path.join(OUT, `${tag}-top.png`), Buffer.from(data, "base64"));
  const half = box.top < at.top + at.f && box.bottom > at.top + at.f;
  row(`${tag}: the band under a half-hidden line has no dots`, half && under.dots <= 0.02 && inked.dots > 0.02,
    { line: box, band: [at.top, at.top + at.f], half, dotsUnderLine: under.dots, inkInRegion: inked.dots, mean: under.mean, canvas: want });
}

try {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await emulate();
  await setupLiveSpace(page, "Acme API");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  await api.call("settings.set", { key: "ui.sidebarWidth", value: 280 });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.composer')`), 30_000, "composer after reload");
  await emulate();
  await ev(`(async () => { try { await window.realm?.motion?.set?.("off"); } catch {} return true; })()`);
  await ev(`(() => { document.querySelector('.whats-new, [aria-label="What\\u2019s new"]')?.querySelector('button')?.click(); return true; })()`);
  const acme = (await api.call("spaces.list", {}))[0];
  const idle = (id) => until(async () => (await api.call("sessions.get", { id })).status === "idle", 30_000, "the turn ends");
  for (const title of ["Sync changelog", "Release notes draft"]) {
    const { session: s } = await api.call("sessions.create", { spaceId: acme.id, agentKind: "fake", permissionMode: "default", title });
    for (let i = 0; i < 3; i++) { await api.call("sessions.send", { id: s.id, text: "PT long", attachments: [], mentions: [] }); await idle(s.id); }
  }
  // The side panel once, so "Show side panel" has a tab to bring back.
  await open("Release notes draft");
  await openSideTool(page, null, "Documents");
  await until(async () => (await panelPlace()) === "beside", 15_000, "the side panel");
  await sleep(800);

  for (const l of LOOKS) {
    await look(l);
    for (const layout of ["one", "split"]) {
      await arrange(layout);
      if (l.wall) await until(async () => (await panes()).every((p) => p.wall), 15_000, "every pane's wall").catch(() => {});
      await check(l, layout);
      if (l.wall && l.paneAlpha > 0 && layout === "one") await line(l);
    }
  }

  // A full page over its wall, as a note: Settings, its column scrolled so rows sit under its top.
  await look(LOOKS[0]);
  await ev(`(() => { ${S}.openSettingsPage("appearance"); return true; })()`);
  await until(() => ev(`!!document.querySelector('.page-scroll')`), 10_000, "Settings").catch(() => {});
  await sleep(1200);
  await ev(`(() => { const s = document.querySelector('.page-scroll > .page-content') ?? document.querySelector('.page-scroll'); for (const e of [s, s?.parentElement]) if (e && e.scrollHeight > e.clientHeight) e.scrollTop = 240; return true; })()`);
  await sleep(700);
  await stub();
  const page0 = await ev(`(() => { const r = document.querySelector('.page-wall-host')?.getBoundingClientRect(); return r ? { left: r.left, top: r.top, width: r.width } : null; })()`);
  if (page0) {
    await material("grey");
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x: page0.left, y: Math.max(0, page0.top - 36), width: Math.min(page0.width, 900), height: 150, scale: 2 } });
    fs.writeFileSync(path.join(OUT, "dark-wave-settings-top.png"), Buffer.from(data, "base64"));
    const full = await capture();
    await material(null);
    fs.writeFileSync(path.join(OUT, "dark-wave-settings.png"), Buffer.from(full, "base64"));
    row("Settings over its wall", null, { box: page0, wall: await ev(`!!document.querySelector('.page-wall-host > canvas.hero-backdrop[data-drawn]')`) });
  } else row("Settings over its wall", null, { error: "no page wall host" });
  console.log(`DONE ${rows.length} rows`);
} catch (err) {
  row("the check ran to the end", false, { error: String(err?.stack ?? err) });
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
  process.exitCode = 2;
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
