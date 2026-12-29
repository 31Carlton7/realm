/**
 * Live check: One row, under is the prompter's layout on a home that never picked one, and the row under
 * the card stands on the picture with nothing behind it, in every state.
 *
 *   pnpm build && node apps/desktop/scripts/prompter-under-default-live.mjs
 *
 * The built app, hidden, on a scratch home with the scripted agent standing in for Claude, under the
 * owner's look: Atomize by night and One by day, the Sky Canyon picture behind the panes and the pane
 * at 0. `ui.prompterLayout` is never written, so what the pane draws is the default. In each face one
 * session is shot three times: new, before its first message (the picture in colour behind it), after
 * the first message, and while a turn runs (a paced scripted reply). Each time the row's computed
 * background is transparent and its backdrop filter none, and every label on it is measured against
 * the picture under it: the row is hidden, the page captured, and each label's ink set against the
 * pixels its words cover, the worst of them and their mean. The page itself is saved as
 * `<face>-<state>.page.png`.
 *
 * LIVE_PARTS=before writes `ui.prompterLayout` as "one-row-below" first, for a build where that is not
 * yet the default, and reports the row's paint without failing on it.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-prompter-under-default-live");
const BEFORE = (process.env.LIVE_PARTS ?? "").split(",").map((p) => p.trim()).includes("before");
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  const ok = pass || BEFORE;
  rows.push({ name, pass, observed });
  if (!ok) process.exitCode = 1;
  console.log(`${pass ? "PASS" : BEFORE ? "SEEN" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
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
  return { w, h, bpp, px };
}
const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const round = (v) => Math.round(v * 100) / 100;

/** The owner's look, and the one theme in it that is his own import rather than one Realm ships. */
const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.background": "sky-canyon",
  "ui.paneAlpha": 0, "ui.groundAlpha": 55, "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.sidebarWidth": 280,
};
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

// A reply paced a word at a time, so the turn is still running when it is shot.
const scriptDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-prompter-under-script-"));
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify([
  { on: "Keep going", emit: [{ kind: "text", paceMs: 400, text: "Reading the prompter's styles, then the rules that paint the row under the card over a picture, then each state in turn: a new session, a chat, a running turn and onboarding, one at a time and in order." }] },
]));

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-prompter-under-home-"));
const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "prompter-under-default", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1", REALM_FAKE_SCRIPT: scriptFile },
});
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);

const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;
const ROW = `[...document.querySelectorAll(".session-pane .composer-dock .composer-understrip")].find((e) => e.getBoundingClientRect().width > 0)`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  return true; })()`);

let api;
let sessionId;

async function reloadAt() {
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the reload");
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
}

async function face(mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
  await sleep(800);
}

async function newSession(n) {
  const [space] = await api.call("spaces.list", {});
  const made = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: `Under ${n}`, permissionMode: "default" });
  await until(() => ev(`(async () => { const s = ${STORE}.getState(); if (!s.items.some((i) => i.id === ${js(made.itemId)})) return false; await s.openItem(${js(made.itemId)}); return true; })()`), 20_000, "the session's item");
  sessionId = made.session.id;
  await until(() => ev(`!!document.querySelector(".session-pane .composer-dock")`), 20_000, "the session's prompter");
  await sleep(1500);
}

const statusIs = (v) => ev(`${STORE}.getState().sessionStatus[${js(sessionId)}] === ${js(v)}`);

/** The row's paint and its labels, read in one pass. Each label is a run of words with its ink, its
 *  boxes in CSS px, and nothing for a glyph. */
const read = () => ev(`(() => {
  const dock = [...document.querySelectorAll(".session-pane .composer-dock")].find((e) => e.getBoundingClientRect().width > 0);
  const row = ${ROW};
  const pane = document.querySelector(".session-pane");
  if (!dock || !row) return { dock: !!dock, row: false };
  const cs = getComputedStyle(row);
  const probe = document.createElement("canvas").getContext("2d");
  const rgba = (c) => { probe.clearRect(0, 0, 1, 1); probe.fillStyle = "#000"; probe.fillStyle = c; probe.fillRect(0, 0, 1, 1); return [...probe.getImageData(0, 0, 1, 1).data]; };
  const labels = [];
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) {
    const el = n.parentElement;
    if (!n.textContent.trim() || !el || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const range = document.createRange(); range.selectNodeContents(n);
    const rects = [...range.getClientRects()].filter((r) => r.width >= 1 && r.height >= 1).map((r) => ({ x: r.left, y: r.top, w: r.width, h: r.height }));
    if (!rects.length) continue;
    let alpha = 1; for (let e = el; e && e !== document.body; e = e.parentElement) alpha *= Number(getComputedStyle(e).opacity);
    const [r, g, b, a] = rgba(getComputedStyle(el).color);
    labels.push({ text: n.textContent.trim(), ink: [r, g, b], alpha: (a / 255) * alpha, size: parseFloat(getComputedStyle(el).fontSize), rects });
  }
  const b = row.getBoundingClientRect();
  const pole = document.createElement("span"); pole.style.color = "var(--canvas)"; row.append(pole);
  const flip = rgba(getComputedStyle(pole).color).slice(0, 3); pole.remove();
  return {
    flip,
    dock: true, row: true,
    prompter: dock.dataset.prompter ?? "classic", place: row.dataset.place ?? null,
    composer: pane?.dataset.composer ?? null, picture: !!pane?.querySelector(":scope > .hero-backdrop"),
    background: cs.backgroundColor, backgroundImage: cs.backgroundImage, backdrop: cs.backdropFilter, radius: cs.borderRadius,
    box: { x: b.left, y: b.top, w: b.width, h: b.height },
    status: ${STORE}.getState().sessionStatus[${js("__ID__")}] ?? null,
    labels,
  };
})()`.replace("__ID__", sessionId ?? ""));

/** Each label's ink against the picture under its words, read off a capture with the row hidden. */
async function measureLabels(tag, m) {
  const pad = 4;
  const clip = { x: Math.max(0, Math.floor(m.box.x - pad)), y: Math.max(0, Math.floor(m.box.y - pad)), width: Math.ceil(m.box.w + 2 * pad), height: Math.ceil(m.box.h + 2 * pad) };
  await ev(`(() => { const r = ${ROW}; r.style.visibility = "hidden"; return true; })()`);
  await sleep(250);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
  await ev(`(() => { const r = ${ROW}; r.style.visibility = ""; return true; })()`);
  const img = decodePng(Buffer.from(data, "base64"));
  fs.writeFileSync(path.join(OUT, `${tag}.under-row.png`), Buffer.from(data, "base64"));
  const k = img.w / clip.width;
  const out = [];
  for (const l of m.labels) {
    const own = [], flipped = [];
    for (const r of l.rects) {
      const x0 = Math.max(0, Math.floor((r.x - clip.x) * k)), x1 = Math.min(img.w, Math.ceil((r.x + r.w - clip.x) * k));
      const y0 = Math.max(0, Math.floor((r.y - clip.y) * k)), y1 = Math.min(img.h, Math.ceil((r.y + r.h - clip.y) * k));
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const i = (y * img.w + x) * img.bpp;
        const bg = [img.px[i], img.px[i + 1], img.px[i + 2]];
        own.push(ratio(l.ink.map((c, j) => c * l.alpha + bg[j] * (1 - l.alpha)), bg));
        flipped.push(ratio(m.flip.map((c, j) => c * l.alpha + bg[j] * (1 - l.alpha)), bg));
      }
    }
    // The worst pixel, the tenth percentile (a dither's lone dot aside) and the mean, in the label's
    // own ink and in the ground's pole, the ink the greeting flips to.
    const stats = (v) => { const s = [...v].sort((a, b) => a - b); return { worst: round(s[0]), p10: round(s[Math.floor(s.length / 10)]), mean: round(s.reduce((a, b) => a + b, 0) / s.length) }; };
    out.push({ text: l.text, size: l.size, ink: l.ink, alpha: round(l.alpha), ...stats(own), flip: stats(flipped) });
  }
  return out;
}

async function judge(mode, state) {
  const tag = `${mode}-${state}`;
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  await sleep(600);
  const m = await read();
  console.log(`READ ${tag} ${js({ ...m, labels: m.labels?.map((l) => l.text) })}`);
  if (!m.row) { row(`${tag}: the row under the card is on screen`, false, m); return; }
  if (!BEFORE) row(`${tag}: the layout is One row, under with the setting unset`, m.prompter === "one-row-below" && m.place === "ground", { prompter: m.prompter, place: m.place });
  row(`${tag}: the picture is behind the pane`, m.picture, { picture: m.picture, composer: m.composer });
  row(`${tag}: the row's background is transparent`, m.background === "rgba(0, 0, 0, 0)" && m.backgroundImage === "none", { background: m.background, image: m.backgroundImage, radius: m.radius });
  row(`${tag}: the row has no backdrop filter`, m.backdrop === "none", { backdrop: m.backdrop });
  const labels = await measureLabels(tag, m);
  for (const l of labels) console.log(`RATIO ${tag} ${js(l)}`);
  row(`${tag}: label ratios against the picture under them (measured, not a gate)`, true, labels);
  await stub();
  await app.screenshot(path.join(OUT, `${tag}.page.png`));
  console.log(`SHOT ${tag}.page.png`);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  if (BEFORE) await api.call("settings.set", { key: "ui.prompterLayout", value: "one-row-below" });
  await reloadAt();
  await ev(`window.realm.motion.set("on")`).catch(() => {});
  await api.call("agents.probe", { force: false });
  const { value: stored } = await api.call("settings.get", { key: "ui.prompterLayout" });
  const layout = await ev(`${STORE}.getState().prompterLayout`);
  row(`the layout in force is One row, under ${BEFORE ? "(written for the before build)" : "with ui.prompterLayout never written"}`,
    layout === "one-row-below" && (BEFORE || stored == null), { layout, stored: stored ?? null, before: BEFORE });

  let n = 0;
  for (const mode of ["dark", "light"]) {
    await face(mode);
    const look = await ev(`(() => { const s = ${STORE}.getState(); return { theme: s.themeNames?.[${js(mode)}], background: s.background, pane: s.paneAlpha }; })()`);
    row(`${mode}: ${mode === "dark" ? "Atomize" : "One"} over Sky Canyon with the pane at 0`,
      look?.theme === LOOK[`ui.themeName.${mode}`] && JSON.stringify(look?.background).includes("sky-canyon") && look?.pane === 0, look);
    await newSession(++n);
    await judge(mode, "new");
    await api.call("sessions.send", { id: sessionId, text: "Show me the prompter's row.", attachments: [], mentions: [] });
    await until(() => ev(`(${STORE}.getState().transcripts[${js(sessionId)}]?.lastSeq ?? 0) > 0`), 20_000, "the chat to begin");
    await until(() => statusIs("idle"), 30_000, "the first turn to end");
    await sleep(1500);
    await judge(mode, "chat");
    await api.call("sessions.send", { id: sessionId, text: "Keep going", attachments: [], mentions: [] });
    await until(() => statusIs("running"), 15_000, "the turn to run");
    await sleep(2500);
    const running = await statusIs("running");
    row(`${mode}: a turn is running while it is shot`, running, { running });
    await judge(mode, "running");
    await until(() => statusIs("idle"), 90_000, "the paced turn to end");
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
