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
 *   <look>-chat.png / -chat-crop.png          a long transcript, scrolled to its middle, and a paragraph at device pixels
 *   <look>-settings.png / -settings-crop.png  Settings > General, and its title and first section head
 *   his-dark-split-chat.png / -crop.png       the same chat in a narrow split pane
 *
 * For each text it measures the ground behind it: the text is made clear, its box is shot, and every
 * pixel of that box is set against the text's own colour (WCAG ratio). It fails when the worst pixel
 * behind chat body text or a Settings section head is under 4.5:1 in the owner's dark look, which
 * is the 4.05:1 that dots gave there. LIVE_LABEL (default "after") prefixes the files; "before"
 * only records, for a run on a commit that has no cleared column.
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
const MIN = 4.5;
const check = (name, worst) => { if (LABEL === "before" || worst === null) return; if (worst < MIN) { row(`${name} holds ${MIN}:1`, { worst }); process.exitCode = 1; } };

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
  /** A paragraph of the chat: shot, cropped, and its worst pixel measured. */
  async function chat(name) {
    const para = await pick([".session-pane .transcript-col .msg-assistant p"], 120, H - 260);
    const crop = para && { x: Math.max(0, para.box.x - 120), y: Math.max(0, para.box.y - 24), width: Math.min(W, para.box.width + 240), height: Math.min(260, para.box.height + 48) };
    await shoot(`${LABEL}-${name}-chat`, crop);
    const c = await contrast(para);
    row(`${name} chat`, { wall: await ev(WALL), text: para && { q: para.q, ink: para.ink }, contrast: c });
    return c;
  }

  for (const look of LOOKS) {
    await enter(look);
    await scrollChat();
    const chatC = await chat(look.id);
    if (look.id === "his-dark") check("his dark chat body text", chatC?.worst ?? null);

    // Settings > General.
    await ev(`(${STORE}.getState().openSettingsPage("general"), true)`);
    await until(() => ev(`!!document.querySelector('.page-content .settings-head, .page-content h1')`), 15_000, "Settings").catch(() => {});
    await until(() => ev(WALL), 20_000, "the page's wall").catch(() => row(`${look.id} settings wall`, { drawn: false }));
    await sleep(800);
    const title = await pick([".page-content .page-title h1", ".page-title h1"], 0, H);
    const head = await pick([".page-content .settings-head"], 0, H);
    const crop = title && head && { x: Math.max(0, title.box.x - 160), y: Math.max(0, title.box.y - 24), width: 620, height: Math.min(H - title.box.y, head.box.y - title.box.y + head.box.height + 48) };
    await shoot(`${LABEL}-${look.id}-settings`, crop);
    const headC = await contrast(head);
    const titleNow = await pick([".page-content .page-title h1", ".page-title h1"], 0, H);
    row(`${look.id} settings`, { wall: await ev(WALL), head: head && { ink: head.ink, contrast: headC },
      title: titleNow && { ink: titleNow.ink, contrast: await contrast(titleNow) } });
    if (look.id === "his-dark") check("his dark Settings section head", headC?.worst ?? null);
  }

  // The same chat in a narrow split pane, where the column fills the pane and the dither has only its edges to stay at.
  await enter(LOOKS[0]);
  await act(`splitNewSession("row")`);
  await until(async () => (await ev(`[...document.querySelectorAll('.view-main .panel')].filter((p) => p.checkVisibility() && p.getBoundingClientRect().width > 0).length`)) === 2, 15_000, "two panes");
  await scrollChat();
  await chat("his-dark-split");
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
