/**
 * Live check: section labels and timestamps read at 4.5:1 or better on the ground they stand on, in
 * Realm's own dark and light, Rosé Pine dark, One light and a VS Code theme imported with a soft
 * foreground, and stay quieter than the titles beside them.
 *
 *   pnpm build && LIVE_OUT_DIR=<dir> node apps/desktop/scripts/label-contrast-live.mjs
 *
 * Boots the built app quietly on a scratch home with the scripted agent. In each theme it reads the
 * sidebar's section labels and session ages, the time a hovered message shows, and the headings
 * of Settings' column. The ink is the colour the cascade gives the words, and the ground is
 * read off a composited capture of a few pixels beside them; the ratio is WCAG 2's. Rows go to
 * results.json, and a capture of the chat, the sidebar and Settings per theme beside it, in LIVE_OUT_DIR.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-label-contrast-live");
fs.mkdirSync(OUT, { recursive: true });

const W = 1440, H = 900, FLOOR = 4.5;
const IMPORTED = "soft-foreground";
const THEMES = [["dark", "realm"], ["light", "realm"], ["dark", "rosepine"], ["light", "one"], ["dark", IMPORTED]];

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
  };
}

/** RGBA or RGB, 8 bits a channel: what Page.captureScreenshot writes. */
function decodePng(buf) {
  let p = 8, w = 0, h = 0, bpp = 0;
  const idat = [];
  while (p < buf.length) {
    const len = buf.readUInt32BE(p), type = buf.toString("ascii", p + 4, p + 8), d = buf.subarray(p + 8, p + 8 + len);
    if (type === "IHDR") { w = d.readUInt32BE(0); h = d.readUInt32BE(4); bpp = d[9] === 6 ? 4 : 3; }
    else if (type === "IDAT") idat.push(d);
    p += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = w * bpp, px = Buffer.alloc(h * stride);
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, o = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[o + x - bpp] : 0, b = y ? px[o - stride + x] : 0, c = x >= bpp && y ? px[o - stride + x - bpp] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      px[o + x] = (raw[src + x] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f]) & 255;
    }
  }
  return { bpp, px };
}

const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-label-contrast-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify([
  { on: "", emit: [{ kind: "text", text: "The search index now updates as each file is saved, so a new note shows up in results at once. The old nightly rebuild stays as a fallback for files changed outside the app.\n\nTwo tests cover it: one saves a note and searches for it, the other changes a file on disk and waits for the watcher." }] },
]));

const themeFile = path.join(scriptDir, `${IMPORTED}.json`);
fs.writeFileSync(themeFile, JSON.stringify({ name: "Soft foreground", type: "dark", colors: { "editor.background": "#282c34", "editor.foreground": "#abb2bf" } }));

const app = await launchLiveApp({
  name: "label-contrast", timeoutMs: 60_000,
  env: { REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: scriptFile },
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
});
const { page } = app;
const ev = (expr) => page.eval(expr);
const js = JSON.stringify;

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const VISIBLE = (sel) => `[...document.querySelectorAll(${js(sel)})].find((e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getBoundingClientRect().width > 0)`;

/** The words' box, their ink as sRGB 0-255, and their text. */
const wordsOf = (sel) => ev(`(() => { const e = ${VISIBLE(sel)}; if (!e) return null;
  const range = document.createRange(); range.selectNodeContents(e); const r = range.getBoundingClientRect();
  const cv = document.createElement("canvas"); cv.width = cv.height = 1;
  const g = cv.getContext("2d", { colorSpace: "srgb" }); g.fillStyle = getComputedStyle(e).color; g.fillRect(0, 0, 1, 1);
  return { text: e.textContent.trim(), x: r.x, y: r.y, height: r.height, ink: [...g.getImageData(0, 0, 1, 1).data].slice(0, 3) }; })()`);

/** The mean colour of the few pixels just left of the words. */
async function groundBeside({ x, y, height }) {
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { x: Math.round(x) - 5, y: Math.round(y + height / 2) - 2, width: 3, height: 4, scale: 1 } });
  const { px, bpp } = decodePng(Buffer.from(data, "base64"));
  const sum = [0, 0, 0];
  for (let i = 0; i < px.length; i += bpp) for (let c = 0; c < 3; c++) sum[c] += px[i + c];
  return sum.map((s) => Math.round(s / (px.length / bpp)));
}

async function measure(sel) {
  const words = await until(() => wordsOf(sel), 15_000, sel);
  const ground = await groundBeside(words);
  return { text: words.text, ink: words.ink, ground, ratio: +ratio(words.ink, ground).toFixed(2) };
}

async function judge(theme, what, sel) {
  const seen = await measure(sel);
  row(`${theme}: ${what} reads at ${FLOOR}:1`, seen.ratio >= FLOOR, seen);
  return seen;
}

async function shot(name, clip) {
  await app.screenshot(path.join(OUT, `${name}.png`), clip);
  console.log(`SHOT ${name}.png`);
}

const TITLES = ["Index notes as they are saved", "Tidy the release script", "Check the import on a big folder", "Name the empty states"];

try {
  await setupLiveSpace(page, "Atlas");
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 1, mobile: false });
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});

  const ids = [];
  for (const title of TITLES) {
    const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", permissionMode: "default", title });
    ids.push(session.id);
  }
  const settled = (id) => until(async () => (await api.call("sessions.get", { id })).status === "idle", 30_000, "a reply");
  await Promise.all(ids.slice(1).map(async (id) => {
    await api.call("sessions.send", { id, text: "Start on this one.", attachments: [], mentions: [] });
    await settled(id);
  }));
  const ASKS = ["Make search find a note as soon as it is saved.", "What happens to files changed outside the app?", "Add a test for the watcher.", "Does the nightly rebuild still run?", "Good. Write that up for the release notes."];
  for (const text of ASKS) {
    await api.call("sessions.send", { id: ids[0], text, attachments: [], mentions: [] });
    await settled(ids[0]);
  }

  await api.call("themes.import", { path: themeFile });
  // Off, a pane stands on the theme's canvas. With a picture it is clear where the runner draws none.
  await api.call("settings.set", { key: "ui.background", value: "off" });
  // Setup's Ready screen holds the window until a first send or a reload.
  await page.send("Page.reload", {});
  await sleep(1000);
  await until(() => ev(`!!document.querySelector(".sb-sessions .item-row") && !document.querySelector("[data-onboarding-ready]")`), 30_000, "the window after a reload");
  await page.send("DOM.enable", {});
  await page.send("CSS.enable", {});

  for (const [mode, name] of THEMES) {
    const theme = `${name}-${mode}`;
    await api.call("settings.set", { key: `ui.themeName.${mode}`, value: name });
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && (document.documentElement.dataset.theme ?? "realm") === ${js(name)}`), 15_000, theme);
    await ev(`(() => { ${STORE}.getState().closePageOverlay(); return true; })()`);
    await until(() => ev(`(() => { const b = [...document.querySelectorAll(".sb-sessions .item-row")].find((e) => e.textContent.includes(${js(TITLES[0])})); b?.click(); return !!b; })()`), 15_000, "the session's row");
    await until(() => ev(`!!${VISIBLE(".transcript-col .msg-user-row")}`), 20_000, "the chat");
    await sleep(1500);

    await ev(`(() => { const all = [...document.querySelectorAll(".transcript-col .msg-user-row")].filter((e) => { const r = e.getBoundingClientRect(); return r.top > 60 && r.bottom < ${H - 220}; });
      all.at(-1).setAttribute("data-live-hover", ""); return true; })()`);
    const { root } = await page.send("DOM.getDocument", {});
    const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "[data-live-hover]" });
    await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
    await sleep(500);
    await judge(theme, "the time under a message", "[data-live-hover] .msg-user-at");
    await judge(theme, "the sidebar's Sessions label", ".sb-sessions .group-label");
    const age = await judge(theme, "a session's age", ".sb-sessions .sb-row:not([data-active]) .item-age");
    const selected = await measure(".sb-sessions .sb-row[data-active] .item-age");
    const selectedFloor = name === IMPORTED ? FLOOR : 3;
    row(`${theme}: the selected row's age reads at ${selectedFloor}:1 on its fill`, selected.ratio >= selectedFloor, selected);
    const title = await measure(".sb-sessions .sb-row:not([data-active]) .item-title");
    row(`${theme}: the age is quieter than the title beside it`, age.ratio < title.ratio * (name === IMPORTED ? 1 : 0.75), { age: age.ratio, title: title.ratio });
    await shot(`${theme}-chat`);
    const bar = await ev(`(() => { const r = document.querySelector(".sidebar").getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: Math.min(r.height, 520) }; })()`);
    await shot(`${theme}-sidebar`, bar);

    await ev(`(() => { ${STORE}.getState().openSettingsPage(); return true; })()`);
    await judge(theme, "a heading in Settings' column", ".sb-page-nav .page-rail-head");
    await sleep(800);
    await shot(`${theme}-settings`);
    await ev(`(() => { document.querySelector("[data-live-hover]")?.removeAttribute("data-live-hover"); return true; })()`);
  }
} catch (e) {
  await shot("stopped-here").catch(() => {});
  throw e;
} finally {
  await app.stop();
}
