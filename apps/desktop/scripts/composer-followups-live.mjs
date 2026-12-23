/**
 * Rows, shots and films for the composer follow-ups to attachment squares 3: a file attached while the
 * last square folds its row away, the last square's own exit, the first-run prompter's attach button in
 * its corner, and the corner detector's attach-button row.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> [LIVE_PAIRS=<concentric pairs.json>] \
 *     node apps/desktop/scripts/composer-followups-live.mjs
 *
 * The attached pictures are drawn here, so the check needs no files from any one Mac. Boots the built app quietly on a scratch HOME with the scripted agent,
 * applies the owner's look (One light and Rosé Pine dark over rain-boulevard) and logs rows rather than
 * asserting the new design, so the same script completes on the before build. Films go to
 * <out>/frames/<tag>-<mode>-<theme>-<what>/ as numbered JPEGs with events.json beside them.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { cornerRows } from "./lib/corner-rows.mjs";

const TAG = process.env.LIVE_TAG ?? "after";
const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-composer-followups-live");
fs.mkdirSync(path.join(OUT, "frames"), { recursive: true });

const head = (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim(); } catch { return null; } })();
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  console.log(`${pass ? "PASS" : "NOTE"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify({ head, rows }, null, 2));
};

if (process.env.LIVE_PAIRS) {
  const { pairs } = JSON.parse(fs.readFileSync(process.env.LIVE_PAIRS, "utf8"));
  for (const r of cornerRows(pairs)) row(r.name, r.pass, r.observed);
}

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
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
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-composer-followups-"));
const fakeHome = path.join(scratch, "home");
fs.mkdirSync(fakeHome);
const files = path.join(scratch, "files");
fs.mkdirSync(files);
/** A board of coloured cards beside a dark column, so a square holding it reads as a picture at any size. */
function boardPng(w, h, cards) {
  const px = Buffer.alloc(h * (1 + w * 3));
  const fill = (x0, y0, x1, y1, rgb) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.set(rgb, y * (1 + w * 3) + 1 + x * 3); };
  fill(0, 0, w, h, [243, 240, 233]);
  fill(0, 0, Math.round(w * 0.19), h, [31, 43, 69]);
  const cw = Math.round(w * 0.17), ch = Math.round(h * 0.32), gap = Math.round(w * 0.02), left = Math.round(w * 0.225);
  cards.forEach((rgb, i) => {
    const x = left + i * (cw + gap);
    fill(x, Math.round(h * 0.2), x + cw, Math.round(h * 0.2) + ch, rgb);
    fill(x, Math.round(h * 0.56), x + cw, Math.round(h * 0.56) + ch, [255, 255, 255]);
  });
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([len, body, sum]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(px)), chunk("IEND", Buffer.alloc(0))]);
}
const [OLD, NEW] = [
  ["roadmap.png", [[255, 122, 89], [255, 193, 77], [64, 207, 145], [123, 111, 238]]],
  ["launch-board.png", [[77, 144, 245], [64, 207, 145], [255, 122, 89], [255, 193, 77]]],
].map(([name, cards]) => { const p = path.join(files, name); fs.writeFileSync(p, boardPng(1600, 1000, cards)); return p; });

const app = await launchLiveApp({
  name: "composer-followups", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex" },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

const stub = () => ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+/g, "ada@example.com").replace(/^[^\\n]*?[\\u2019']s (.*?Mac(?:Book)?(?: Pro| Air)?)/, "MacBook Pro")
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada").replace(/\\/var\\/folders\\/[^\\s]+/g, "/Users/ada/shot.png");
  for (const em of document.querySelectorAll(".hero-greeting em")) em.textContent = "Ada";
  return true; })()`);

async function emulate() {
  await page.send("DOM.enable", {});
  await page.send("CSS.enable", {});
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const h = document.documentElement; h.removeAttribute('data-window-inactive');
    new MutationObserver(() => h.hasAttribute('data-window-inactive') && h.removeAttribute('data-window-inactive')).observe(h, { attributes: true }); return true; })()`);
}

const boxOf = (selector) => ev(`(() => { const e = [...document.querySelectorAll(${js(selector)})].find((x) => x.checkVisibility()); if (!e) return null;
  const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()`);
const around = (b, pad) => b && { x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad), width: b.width + 2 * pad, height: b.height + 2 * pad };

async function shot(file, clip, scale = 2) {
  await stub();
  const { data } = await page.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale } } : {}) });
  fs.writeFileSync(path.join(OUT, file), Buffer.from(data, "base64"));
  console.log(`SHOT ${file}`);
}

/** Hover the visible match: a hidden pane holds the same controls, and CDP's querySelector takes the first. */
async function hover(selector, on) {
  await ev(`(() => { for (const e of document.querySelectorAll('[data-live-hover]')) e.removeAttribute('data-live-hover');
    [...document.querySelectorAll(${js(selector)})].find((x) => x.checkVisibility())?.setAttribute('data-live-hover', ''); return true; })()`);
  const { root } = await page.send("DOM.getDocument", { depth: 0 });
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: "[data-live-hover]" });
  if (!nodeId) return false;
  await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: on ? ["hover"] : [] });
  return true;
}

/** How far a control stands in from the card's side, the far side and the foot. */
const insets = (child, parent) => ev(`(() => { const c = [...document.querySelectorAll(${js(child)})].find((x) => x.checkVisibility()); const p = c?.closest(${js(parent)});
  if (!c || !p) return null; const a = c.getBoundingClientRect(), b = p.getBoundingClientRect();
  return { left: +(a.left - b.left).toFixed(2), right: +(b.right - a.right).toFixed(2), foot: +(b.bottom - a.bottom).toFixed(2), size: [a.width, a.height] }; })()`);

async function setMode(api, mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
  await sleep(1500);
}

/** A screencast of the page, every frame kept as a JPEG. */
let filming = null;
page.on("Page.screencastFrame", (f) => {
  page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
  if (!filming) return;
  const file = path.join(filming.dir, `f${String(filming.frames.length).padStart(4, "0")}.jpg`);
  fs.writeFileSync(file, Buffer.from(f.data, "base64"));
  filming.frames.push({ file: path.basename(file), t: f.metadata.timestamp * 1000 });
});
async function film(name, run) {
  const dir = path.join(OUT, "frames", `${TAG}-${name}`);
  fs.mkdirSync(dir, { recursive: true });
  await stub();
  filming = { dir, frames: [] };
  await page.send("Page.startScreencast", { format: "jpeg", quality: 92, everyNthFrame: 1 });
  await sleep(300);
  const t0 = Date.now();
  let result;
  try { result = await run(); } finally {
    await sleep(300);
    await page.send("Page.stopScreencast");
    fs.writeFileSync(path.join(dir, "events.json"), JSON.stringify({ started: t0, frames: filming.frames, result }, null, 2));
    console.log(`FILM ${name} ${filming.frames.length} frames`);
    filming = null;
  }
  return result;
}

const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
  "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
  "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" }, "ui.lastAgentKind": "claude" };
const MODES = [["dark", "rosepine"], ["light", "one"]];

/** In the page: remove the one square, optionally attach `next` part-way into its exit, and sample the
 *  prompter every frame until the motion has settled. */
const exitSamples = (slot, next) => `new Promise((done) => {
  const store = ${STORE};
  const card = [...document.querySelectorAll('.session-pane .composer')].find((e) => e.checkVisibility());
  const root = getComputedStyle(document.documentElement);
  const dur = root.getPropertyValue('--dur-exit').trim();
  const exit = (dur.endsWith('ms') ? parseFloat(dur) : parseFloat(dur) * 1000) || 140;
  const out = []; const t0 = performance.now(); let attachAt = null;
  const tile = (p) => card.querySelector('.attach-tile[data-path="' + CSS.escape(p) + '"]');
  const tick = () => { const t = Math.round(performance.now() - t0); const r = card.getBoundingClientRect(); const files = card.querySelector('.composer-files');
    const old = tile(${js(OLD)}); const fresh = ${next ? `tile(${js(next)})` : "null"};
    out.push({ t, card: +r.height.toFixed(2), row: files ? +files.getBoundingClientRect().height.toFixed(2) : null,
      folding: files?.hasAttribute('data-folding') ?? false,
      old: old ? { opacity: +(+getComputedStyle(old).opacity).toFixed(3), height: +old.getBoundingClientRect().height.toFixed(2), clippedAt: files ? +(files.getBoundingClientRect().bottom - old.getBoundingClientRect().top).toFixed(2) : null } : null,
      fresh: fresh ? +(+getComputedStyle(fresh).opacity).toFixed(3) : null });
    if (performance.now() - t0 < 900) requestAnimationFrame(tick); else done({ exit, attachAt, samples: out }); };
  requestAnimationFrame(() => { tick();
    tile(${js(OLD)}).closest('.attach-tile').querySelector('.attach-remove').click();
    ${next ? `setTimeout(() => { attachAt = Math.round(performance.now() - t0); void store.getState().attachPaths(${js(slot)}, [${js(next)}]); }, Math.round(exit * 0.35));` : ""}
    requestAnimationFrame(tick); });
})`;

/** The card's height steps frame to frame, and what became of the old square. */
function summarise({ exit, attachAt, samples }) {
  const steps = samples.slice(1).map((s, i) => +(s.card - samples[i].card).toFixed(2));
  const largest = Math.max(...steps.map(Math.abs));
  const lo = Math.min(...samples.map((s) => s.card)), hi = Math.max(...samples.map((s) => s.card));
  const lastOld = [...samples].reverse().find((s) => s.old);
  const goneAt = samples.find((s, i) => i > 0 && !s.old && samples[i - 1].old)?.t ?? null;
  return { exit, attachAt, from: samples[0].card, to: samples.at(-1).card, range: +(hi - lo).toFixed(2), largestStep: largest,
    framesMoving: steps.filter((d) => Math.abs(d) > 0.5).length, oldGoneAt: goneAt, oldLastOpacity: lastOld?.old?.opacity ?? null };
}

try {
  await emulate();
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  await emulate();
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await sleep(1000);

  /* 1. The first-run prompter's attach button, and the send button in the other corner. */
  const READY = ".session-pane[data-onboarding-ready]";
  const ready = await ev(`!!document.querySelector(${js(`${READY} .composer`)})`);
  if (!ready) row("the first-run prompter is showing", false, {});
  for (const [mode, theme] of MODES) {
    if (!ready) break;
    await setMode(api, mode);
    const look = await ev(`({ mode: document.documentElement.dataset.mode, theme: document.documentElement.dataset.theme ?? null, canvas: getComputedStyle(document.documentElement).getPropertyValue('--canvas').trim() })`);
    const plus = `${READY} .composer-opts .composer-attach`;
    await hover(plus, true); await sleep(300);
    const attach = await insets(plus, `${READY} .composer`);
    const send = await insets(`${READY} .composer-send`, `${READY} .composer`);
    row(`${mode}: the first-run prompter's attach button, in from its side as from its foot`, !!attach && Math.abs(attach.left - attach.foot) <= 0.5, { look, attach, send });
    const card = await boxOf(`${READY} .composer`);
    await shot(`${TAG}-${mode}-${theme}-first-run-attach.png`, card && { x: card.x - 12, y: card.y + card.height - 72, width: 120, height: 84 }, 4);
    await shot(`${TAG}-${mode}-${theme}-first-run-send.png`, card && { x: card.x + card.width - 108, y: card.y + card.height - 72, width: 120, height: 84 }, 4);
    await shot(`${TAG}-${mode}-${theme}-first-run-prompter.png`, around(card, 24));
    await hover(plus, false);
  }

  /* 2. The session prompter: the owner's look after a reload, an empty session. */
  await page.send("Page.reload", {});
  await sleep(1500);
  await until(() => ev(`!!document.querySelector("textarea")`), 30_000, "the window after a reload");
  await emulate();
  await ev(`window.realm.motion.set("off")`).catch(() => {});
  await ev(`(() => { for (const b of document.querySelectorAll('.whats-new button[aria-label^="Close"], .whats-new .btn')) { b.click(); break; } return true; })()`);
  const [space] = await api.call("spaces.list", {});
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title: "Plan the launch", permissionMode: "default" });
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes("Plan the launch"))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes("Plan the launch")).click(); return true; })()`);
  await sleep(1000);
  const slot = session.id;
  const clear = () => ev(`(() => { const s = ${STORE}; s.setState({ pendingAttachments: { ...s.getState().pendingAttachments, ${js(slot)}: [] } }); return true; })()`);
  const attach = (paths) => ev(`(async () => { await ${STORE}.getState().attachPaths(${js(slot)}, ${js(paths)}); return true; })()`);

  for (const [mode, theme] of MODES) {
    await setMode(api, mode);

    /* 3. A file attached a third of the way into the last square's exit. */
    await clear(); await sleep(400);
    await attach([OLD]); await sleep(2500);
    const midFold = await film(`${mode}-${theme}-mid-fold-attach`, () => ev(exitSamples(slot, NEW)));
    const mid = summarise(midFold);
    const oldGoneEarly = mid.oldLastOpacity !== null && mid.oldLastOpacity > 0.35;
    row(`${mode}: a file attached mid-fold: the prompter's largest step per frame`, mid.largestStep < mid.range * 0.6 && !oldGoneEarly, { ...mid, oldGoneEarly });
    fs.writeFileSync(path.join(OUT, `${TAG}-${mode}-mid-fold-samples.json`), JSON.stringify(midFold, null, 2));
    await sleep(800);

    /* 4. The last square's own exit, filmed for the square's shape against the folding row. */
    await clear(); await sleep(400);
    await attach([OLD]); await sleep(2500);
    const last = await film(`${mode}-${theme}-last-square-exit`, () => ev(exitSamples(slot, null)));
    const cut = last.samples.filter((s) => s.old && s.row !== null && s.old.clippedAt < s.old.height - 0.5 && s.old.opacity > 0.5);
    row(`${mode}: the last square's exit: frames where the row cuts the square while it is over half opaque`, true, { ...summarise(last), cutFrames: cut.length, cut });
    fs.writeFileSync(path.join(OUT, `${TAG}-${mode}-last-square-samples.json`), JSON.stringify(last, null, 2));
    await sleep(800);
  }

  /* 5. Reduce motion: the mid-fold attach is a fade, and the row never folds. */
  await setMode(api, "dark");
  await ev(`window.realm.motion.set("on")`).catch(() => {});
  await sleep(500);
  await clear(); await sleep(400);
  await attach([OLD]); await sleep(2500);
  const reduced = await ev(exitSamples(slot, NEW));
  row("reduce motion: a file attached mid-exit, the row never folds", reduced.samples.every((s) => !s.folding), summarise(reduced));
  await ev(`window.realm.motion.set("off")`).catch(() => {});
  api.close();
  console.log(`DONE ${rows.length} rows`);
} catch (err) {
  console.log("FAILED", String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
  process.exitCode = 2;
} finally {
  await app.stop();
  fs.rmSync(scratch, { recursive: true, force: true });
}
