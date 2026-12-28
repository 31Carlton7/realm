/**
 * The dots behind text: the wall's dither is cleared over the reading column (`.transcript-col`,
 * `.page-content`), so words sit on plain canvas.
 *
 *   pnpm build && LIVE_OUT_DIR=<dir> node apps/desktop/scripts/clear-reading-column-live.mjs
 *
 * Boots the BUILT app quietly on a scratch home with the scripted agent, at 1440x900 and two device
 * pixels to a CSS px (a Retina screen, where a dither cell is 2x2), and for four looks (the owner's
 * dark: Atomize over Sky Canyon; his light: One over Sky Canyon; Realm's default dark and light over
 * the default Wave) shoots
 *
 *   <look>-chat.png                 a long transcript, scrolled to its middle
 *   <look>-settings.png             Settings > General
 *   <look>-settings-narrow.png      Settings in a window that leaves its pane under 640 px
 *   <look>-connections.png          Connections, whose column is as wide as the pane
 *   <look>-library.png              the Library's files, a data-wide page with no padding
 *   <look>-tasks.png                the Space page's Tasks tab, another data-wide page
 *   <look>-split-chat.png           the chat in a narrow split pane, beside a new session's hero
 *   <look>-library-wall-off.png     the Library with the background off (his looks only), whose layout
 *                                   must match a run on a commit before the Library named its inset
 *
 * For each text it measures the ground behind it: the text is made clear, its box is shot, and every
 * pixel of that box is set against the text's own colour (WCAG ratio). It fails when the worst pixel
 * behind text is under 4.5:1 in the owner's dark look, which is the 4.05:1 that dots gave there.
 * For each case it also shoots the wall alone (everything else hidden) across the pane and counts the
 * device columns beside the column's content box that still have dots: the gutter's wall, in CSS px.
 * It fails when a wide or narrow case has none, which is a blank ground. LIVE_LABEL (default "after")
 * prefixes the files; "before" only records, for a run on a commit without the fix. LIVE_PARTS=wall-off
 * shoots only the Library with the background off.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const js = (v) => JSON.stringify(v);
const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-clear-reading-column-live");
fs.mkdirSync(OUT, { recursive: true });
const HEAD = (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim(); } catch { return null; } })();
const rows = [];
const row = (name, observed) => {
  rows.push({ name, observed });
  console.log(`ROW ${name} ${js(observed)}`);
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

const REPLY = [
  "The sync queue was writing once per edit, so a burst of saves turned into a burst of writes. It now batches by project and drains in the order the edits were made.",
  "```ts\nexport async function drain(queue: Edit[]): Promise<void> {\n  const byProject = groupBy(queue, (e) => e.projectId);\n  for (const [id, edits] of byProject) {\n    await store.write(id, edits.sort((a, b) => a.at - b.at));\n  }\n}\n```",
  "Retries back off now: a request that fails on a flaky network waits a little longer each time and stops after five tries, instead of asking the server every second until it answers.",
  "When two people change the same line, the editor shows both versions side by side with who wrote each, and keeps the newer one until someone picks. Nothing is dropped while it waits.",
  "```bash\npnpm test --filter sync\npnpm build && pnpm -r typecheck\n```",
  "The desktop build also drops two unused fonts and a second copy of the icon set, which takes about forty megabytes off the download on every platform.",
].join("\n\n");
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-clear-reading-column-script-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, js([{ on: "CRC long", emit: [{ kind: "text", text: REPLY }] }]));

// The owner's dark theme is one he imported (Atomize, from an editor's theme); its seed is what Realm keeps.
const seededHome = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "realm-clear-reading-column-home-")), "home");
fs.mkdirSync(path.join(seededHome, "themes"), { recursive: true });
fs.writeFileSync(path.join(seededHome, "themes", "atomize-color-theme.json"), js({
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
}));
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-clear-reading-column-fakehome-"));

const W = 1440, H = 900, DPR = 2;
const BASE = { "ui.groundAlpha": 55, "ui.paneAlpha": 0, "ui.lowPower": false, "ui.sidebarWidth": 280, "ui.backgroundMotion": false,
  "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" } };
const LOOKS = [
  { id: "his-dark", mode: "dark", theme: "atomize-color-theme", settings: { "ui.themeName.dark": "atomize-color-theme", "ui.themeName.light": "one", "ui.background": "sky-canyon" } },
  { id: "his-light", mode: "light", theme: "one", settings: { "ui.themeName.dark": "atomize-color-theme", "ui.themeName.light": "one", "ui.background": "sky-canyon" } },
  { id: "default-dark", mode: "dark", theme: "realm", settings: { "ui.themeName.dark": "realm", "ui.themeName.light": "realm", "ui.background": "wave" } },
  { id: "default-light", mode: "light", theme: "realm", settings: { "ui.themeName.dark": "realm", "ui.themeName.light": "realm", "ui.background": "wave" } },
];
const LABEL = process.env.LIVE_LABEL ?? "after";
const ONLY_WALL_OFF = process.env.LIVE_PARTS === "wall-off";
const MIN = 4.5;
const check = (name, worst) => { if (LABEL === "before") return; if (worst === null || worst < MIN) { row(`${name} holds ${MIN}:1`, { worst }); process.exitCode = 1; } };
const keepsWall = (name, gutter) => { if (LABEL === "before") return; if (!gutter || gutter.left + gutter.right <= 0) { row(`${name} keeps some wall`, { gutter }); process.exitCode = 1; } };

const app = await launchLiveApp({
  name: "clear-reading-column", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { REALM_HOME: seededHome, HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile, REALM_HTML_MENUS: "1" },
});
console.log("PORTS", js(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
let api = null;
const act = (call) => ev(`(async () => { await ${STORE}.getState().${call}; return true; })()`);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function' && 'toastReserve' in v.getState()) return v; } return null; })()`;
const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  return true; })()`);
/** The window's material is not in a CDP shot, so the html is painted a stand-in for it. */
const ground = (on) => ev(`(() => { const r = document.documentElement; r.style.background = ${on} ? (r.dataset.mode === "light" ? "#e9e9ec" : "#17181b") : ""; return true; })()`);

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: DPR, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
    new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
}

const WALL = `!!document.querySelector('canvas.hero-backdrop[data-wall][data-drawn]:not([hidden])')`;

/** The first element matching one of `selectors` whose box is wholly in the band of the window
 *  `top`..`bottom`, tagged for the steps after; its box and its text colour. */
const pick = (selectors, top, bottom) => ev(`(() => {
  document.querySelectorAll('[data-crc-pick]').forEach((e) => e.removeAttribute('data-crc-pick'));
  for (const q of ${js(selectors)}) {
    const el = [...document.querySelectorAll(q)].find((e) => { if (!e.checkVisibility()) return false; const r = e.getBoundingClientRect();
      return r.width > 40 && r.top >= ${top} && r.bottom <= ${bottom} && (e.textContent ?? '').trim().length > 3; });
    if (el) { el.setAttribute('data-crc-pick', ''); const r = el.getBoundingClientRect();
      return { q, ink: getComputedStyle(el).color, box: { x: r.left, y: r.top, width: r.width, height: r.height } }; }
  }
  return null; })()`);

/** The first text in the visible `col` (an element holding only text, at least 40 px wide) whose box
 *  is wholly in the band of the window `top`..`bottom`, tagged like `pick`'s. */
const pickIn = (col, top, bottom) => ev(`(() => {
  document.querySelectorAll('[data-crc-pick]').forEach((e) => e.removeAttribute('data-crc-pick'));
  const root = [...document.querySelectorAll(${js(col)})].find((e) => e.checkVisibility());
  const el = root && [...root.querySelectorAll('*')].find((e) => { if (e.children.length || !e.checkVisibility()) return false; const r = e.getBoundingClientRect();
    return r.width > 40 && r.top >= ${top} && r.bottom <= ${bottom} && (e.textContent ?? '').trim().length > 3; });
  if (!el) return null;
  el.setAttribute('data-crc-pick', ''); const r = el.getBoundingClientRect();
  return { q: el.tagName.toLowerCase() + '.' + [...el.classList].join('.'), ink: getComputedStyle(el).color, box: { x: r.left, y: r.top, width: r.width, height: r.height } }; })()`);

/** The wall alone behind the visible `col`: everything else in its pane hidden, the pane shot, and each
 *  device column with dots down it counted, left of the column's content box, inside it and right of it,
 *  in CSS px. */
async function wallWidths(col) {
  const at = await ev(`(() => {
    document.querySelectorAll('[data-crc-wall]').forEach((e) => e.removeAttribute('data-crc-wall'));
    const c = [...document.querySelectorAll(${js(col)})].find((e) => e.checkVisibility());
    let pane = c?.parentElement;
    while (pane && !pane.querySelector(':scope > canvas.hero-backdrop[data-wall]')) pane = pane.parentElement;
    if (!pane) return null;
    pane.setAttribute('data-crc-wall', '');
    const b = pane.getBoundingClientRect(), r = c.getBoundingClientRect(), cs = getComputedStyle(c);
    const inset = (side) => parseFloat(cs.getPropertyValue('--reading-inset-' + side))
      || parseFloat(cs.getPropertyValue('border-' + side + '-width')) + parseFloat(cs.getPropertyValue('padding-' + side));
    return { pane: { x: b.left, y: b.top, width: b.width, height: b.height }, left: r.left + inset('left'), right: r.right - inset('right') }; })()`);
  if (!at) return null;
  await ev(`(() => { const st = document.createElement('style'); st.id = 'crc-wall-only';
    st.textContent = '[data-crc-wall] *:not(canvas.hero-backdrop) { visibility: hidden !important; } [data-crc-wall] > canvas.hero-backdrop { visibility: visible !important; }';
    document.head.append(st); return true; })()`);
  await sleep(150);
  const { x, y, width, height } = at.pane;
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x, y, width, height, scale: 1 } });
  await ev(`(() => { document.getElementById('crc-wall-only')?.remove(); document.querySelectorAll('[data-crc-wall]').forEach((e) => e.removeAttribute('data-crc-wall')); return true; })()`);
  return ev(`(async () => {
    const img = new Image(); img.src = 'data:image/png;base64,${data}'; await img.decode();
    const w = img.naturalWidth, h = img.naturalHeight, k = w / ${width};
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, w, h).data;
    const out = { left: 0, inside: 0, right: 0 };
    for (let i = 0; i < w; i++) {
      // A dot column flips between the ground and the dot again and again down the pane's middle; an
      // edge or a gradient there flips once or not at all.
      let flips = 0, was = -1;
      for (let j = Math.round(h * 0.2); j < Math.round(h * 0.8); j++) {
        const o = (j * w + i) * 4, v = (px[o] + px[o + 1] + px[o + 2]) / 3;
        if (was >= 0 && Math.abs(v - was) > 2) flips++;
        was = v;
      }
      if (flips < 6) continue;
      const cx = ${x} + i / k;
      out[cx < ${at.left} ? 'left' : cx >= ${at.right} ? 'right' : 'inside'] += 1 / k;
    }
    for (const key in out) out[key] = Math.round(out[key]);
    return { ...out, pane: Math.round(${width}), column: Math.round(${at.right - at.left}) };
  })()`);
}

/** The picked text's ratio over every device pixel of its box, with the text made clear. */
async function contrast(picked) {
  if (!picked) return null;
  await ev(`(() => { const st = document.createElement('style'); st.id = 'crc-hide';
    st.textContent = '[data-crc-pick], [data-crc-pick] * { color: transparent !important; text-decoration-color: transparent !important; text-shadow: none !important; }';
    document.head.append(st); return true; })()`);
  await sleep(120);
  const { x, y, width, height } = picked.box;
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x, y, width, height, scale: 1 } });
  await ev(`(() => { document.getElementById('crc-hide')?.remove(); return true; })()`);
  return ev(`(async () => {
    const img = new Image(); img.src = 'data:image/png;base64,${data}'; await img.decode();
    const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
    const px = g.getImageData(0, 0, c.width, c.height).data;
    const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
    const lum = (r, gg, b) => 0.2126 * lin(r) + 0.7152 * lin(gg) + 0.0722 * lin(b);
    // The ink as sRGB, whatever space the theme states it in (an imported theme's is oklch).
    const one = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
    one.fillStyle = ${js(picked.ink)}; one.fillRect(0, 0, 1, 1);
    const [ir, ig, ib] = one.getImageData(0, 0, 1, 1).data;
    const li = lum(ir, ig, ib);
    const ratios = [], grounds = [];
    for (let i = 0; i < px.length; i += 4) { const l = lum(px[i], px[i + 1], px[i + 2]); grounds.push(l);
      ratios.push((Math.max(li, l) + 0.05) / (Math.min(li, l) + 0.05)); }
    ratios.sort((a, b) => a - b); grounds.sort((a, b) => a - b);
    const at = (a, p) => a[Math.min(a.length - 1, Math.floor(a.length * p))];
    const r2 = (n) => Math.round(n * 100) / 100;
    return { ink: [ir, ig, ib], pixels: ratios.length, worst: r2(ratios[0]), p5: r2(at(ratios, 0.05)), median: r2(at(ratios, 0.5)),
      groundSpread: r2(at(grounds, 0.98) - at(grounds, 0.02)) };
  })()`);
}

async function shoot(name, crop) {
  await ground(true);
  await stub();
  await sleep(200);
  const { data } = await page.send("Page.captureScreenshot", { format: "png" });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, "base64"));
  if (crop) {
    const { data: c } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...crop, scale: 1 } });
    fs.writeFileSync(path.join(OUT, `${name}-crop.png`), Buffer.from(c, "base64"));
  }
  await ground(false);
}

try {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Acme API");
  api = rpc(app.ports.server, await daemonToken(seededHome));
  await api.ready;
  for (const [key, value] of Object.entries(BASE)) await api.call("settings.set", { key, value });
  const acme = (await api.call("spaces.list", {}))[0];
  const { session: s } = await api.call("sessions.create", { spaceId: acme.id, agentKind: "fake", permissionMode: "default", title: "Sync queue notes" });
  for (let i = 0; i < 3; i++) {
    await api.call("sessions.send", { id: s.id, text: "CRC long", attachments: [], mentions: [] });
    await until(async () => (await api.call("sessions.get", { id: s.id })).status === "idle", 30_000, "the turn ends");
  }

  /** The look's settings, a reload, and the chat open and scrolled to its middle. */
  async function enter(look) {
    for (const [key, value] of Object.entries({ ...look.settings, "ui.theme": look.mode })) await api.call("settings.set", { key, value });
    await page.send("Page.reload", {});
    await until(() => ev(`!!document.querySelector('.composer')`), 30_000, "composer after reload");
    await emulate();
    await ev(`window.realm.motion.set("off")`).catch(() => {});
    await until(() => ev(`document.documentElement.dataset.mode === ${js(look.mode)} && document.documentElement.dataset.theme === ${js(look.theme)}`), 15_000, `${look.id}`)
      .catch(async () => row(`${look.id} theme`, { want: look.theme, got: await ev(`document.documentElement.dataset.theme`) }));
    await ev(`(() => { document.querySelector('.whats-new, [aria-label="What\\u2019s new"]')?.querySelector('button')?.click(); return true; })()`);
    await until(() => ev(`(() => { const row = [...document.querySelectorAll('.item-row')].find((b) => b.textContent.includes("Sync queue notes")); row?.click(); return !!row; })()`), 15_000, "the session's row");
  }
  const scrollChat = async () => {
    await until(() => ev(WALL), 20_000, "the wall").catch(() => row("chat wall", { drawn: false }));
    await ev(`(() => { const sc = [...document.querySelectorAll('.session-pane')].find((p) => p.checkVisibility())?.querySelector('.transcript');
      if (sc) { sc.scrollTop = Math.round((sc.scrollHeight - sc.clientHeight) * 0.5); sc.dispatchEvent(new Event('scroll')); } return !!sc; })()`);
    await sleep(800);
  };
  /** A case: shot, the worst pixel behind its text measured, and the wall left in its gutter. */
  async function kase(look, name, col, text, gutterMust) {
    await sleep(800);
    const picked = await text();
    await shoot(`${LABEL}-${look.id}-${name}`);
    const c = await contrast(picked);
    const gutter = await wallWidths(col);
    row(`${look.id} ${name}`, { wall: await ev(WALL), text: picked && { q: picked.q, ink: picked.ink }, contrast: c, gutter });
    if (look.id === "his-dark") check(`his dark ${name} text`, c?.worst ?? null);
    if (gutterMust) keepsWall(`${look.id} ${name}`, gutter);
  }
  const opened = (q, what) => until(() => ev(`[...document.querySelectorAll(${js(q)})].some((e) => e.checkVisibility())`), 15_000, what).then(() => until(() => ev(WALL), 20_000, `${what}'s wall`)).catch(() => row(`${what} shown`, { ok: false }));
  const narrow = (on) => page.send("Emulation.setDeviceMetricsOverride", { width: on ? 860 : W, height: H, deviceScaleFactor: DPR, mobile: false });
  const desk = fs.mkdtempSync(path.join(os.tmpdir(), "realm-clear-reading-column-desk-"));
  let libraryFilled = false;
  /** Four files added through the Library's own Add, once, while the Library is open. */
  async function fillLibrary() {
    if (libraryFilled) return;
    const picked = ["release-notes.md", "sync-queue.md", "retries.md", "fonts.csv"].map((name) => {
      const file = path.join(desk, name);
      fs.writeFileSync(file, name.endsWith(".csv") ? "font,size\nInter,412\n" : `# ${name}\n\nNotes on the sync queue.\n`);
      return { path: file, mime: name.endsWith(".csv") ? "text/csv" : "text/markdown", name, size: fs.statSync(file).size };
    });
    await ev(`(() => { ${STORE}.setState({ pickFiles: async () => ${js(picked)} }); return true; })()`);
    await until(() => ev(`(() => { const b = document.querySelector('.library-add'); b?.click(); return !!b; })()`), 10_000, "the Library's Add");
    await until(() => ev(`document.querySelectorAll('.libpage [data-entry]').length >= 4`), 15_000, "the added files").catch(() => row("library files added", { ok: false }));
    libraryFilled = true;
  }

  // First, while the files are minutes old in every run, the Library with no wall: the inset named for
  // the wall must not move anything, so these match a run before it pixel for pixel.
  for (const look of LOOKS.slice(0, 2)) {
    await enter({ ...look, settings: { ...look.settings, "ui.background": "off" } });
    await ev(`(${STORE}.getState().openDestinationPage("library-page"), true)`);
    await until(() => ev(`[...document.querySelectorAll('.libpage')].some((e) => e.checkVisibility())`), 15_000, "the Library");
    await fillLibrary();
    await sleep(800);
    await shoot(`${LABEL}-${look.id}-library-wall-off`);
    row(`${look.id} library-wall-off`, { off: await ev(`document.documentElement.hasAttribute('data-background-off')`),
      wall: await ev(WALL), entries: await ev(`document.querySelectorAll('.libpage [data-entry]').length`) });
  }

  for (const look of ONLY_WALL_OFF ? [] : LOOKS) {
    await enter(look);
    await scrollChat();
    await kase(look, "chat", ".session-pane .transcript-col", () => pick([".session-pane .transcript-col .msg-assistant p"], 120, H - 260), false);

    await ev(`(${STORE}.getState().openSettingsPage("general"), true)`);
    await opened(".page-content .settings-head", "Settings");
    await kase(look, "settings", ".page-content", () => pick([".page-content .settings-head"], 0, H), false);
    await narrow(true);
    await until(() => ev(`(() => { const c = [...document.querySelectorAll('.page-content')].find((e) => e.checkVisibility()); return !!c && getComputedStyle(c).maxWidth === 'none'; })()`), 10_000, "Settings under 640 px")
      .catch(() => row(`${look.id} settings-narrow is under 640 px`, { ok: false }));
    await kase(look, "settings-narrow", ".page-content", () => pick([".page-content .settings-head"], 0, H), true);
    await narrow(false);

    await ev(`(${STORE}.getState().openDestinationPage("connections-page"), true)`);
    await opened(".cx-root .page-content", "Connections");
    await kase(look, "connections", ".cx-root .page-content", () => pickIn(".cx-root .page-content", 60, H - 40), true);

    await ev(`(${STORE}.getState().openDestinationPage("library-page"), true)`);
    await opened(".libpage", "Library");
    await kase(look, "library", ".libpage", () => pickIn(".libpage", 60, H - 40), true);

    await ev(`(${STORE}.getState().openSpacePage(${js(acme.id)}, "tasks"), true)`);
    await opened(".page-content[data-wide]:not(.libpage)", "Tasks");
    await kase(look, "tasks", ".page-content[data-wide]:not(.libpage)", () => pickIn(".page-content[data-wide]:not(.libpage)", 60, H - 40), true);
  }

  // The same chat in a narrow split pane, beside a new session's hero: the column fills the pane and
  // the dither has only its edges to stay at.
  for (const look of ONLY_WALL_OFF ? [] : LOOKS) {
    await enter(look);
    const panes = () => ev(`[...document.querySelectorAll('.view-main .panel')].filter((p) => p.checkVisibility() && p.getBoundingClientRect().width > 0).length`);
    if ((await panes()) < 2) await act(`splitNewSession("row")`);
    await until(async () => (await panes()) === 2, 15_000, "two panes");
    await scrollChat();
    await kase(look, "split-chat", ".session-pane .transcript-col", () => pick([".session-pane .transcript-col .msg-assistant p"], 120, H - 260), true);
  }
  fs.rmSync(desk, { recursive: true, force: true });
  console.log(`DONE ${rows.length} rows`);
} catch (err) {
  row("the check ran to the end", { error: String(err?.stack ?? err) });
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
  process.exitCode = 2;
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(scriptDir, { recursive: true, force: true });
  fs.rmSync(path.dirname(seededHome), { recursive: true, force: true });
}
