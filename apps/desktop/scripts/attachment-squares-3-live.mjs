/**
 * Captures and rows for the attachment squares, slice 3: the prompter's two corner pairs, a picture's
 * edge on the Quick chat and review cards, "+N" asking for no picture, a file attached again during its
 * exit, the last square's exit, and the machine pane's picture.
 *
 *   pnpm build && LIVE_TAG=after LIVE_OUT_DIR=<dir> LIVE_STUBS=<dir> [LIVE_PAIRS=<concentric pairs.json>] \
 *     node apps/desktop/scripts/attachment-squares-3-live.mjs
 *
 * LIVE_STUBS holds roadmap.png, report.pdf and white.png. Boots the built app quietly on a scratch HOME
 * with the scripted agent and a fake gh, applies the owner's look (Rosé Pine dark and One light over
 * rain-boulevard) and logs rows rather than asserting the new design, so the same script completes on
 * the before build. LIVE_PAIRS adds the concentric detector's numbers for the two corner pairs.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer } from "node:net";
import { execFileSync } from "node:child_process";
import { launchLiveApp, repoRoot, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";
import { buildFixture } from "../../server/scripts/fixtures/code-review-fixture.mjs";

const TAG = process.env.LIVE_TAG ?? "after";
const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-attachment-squares-3-live");
const STUBS = process.env.LIVE_STUBS;
if (!STUBS || !fs.existsSync(STUBS)) throw new Error("LIVE_STUBS must name the folder of stub files");
fs.mkdirSync(OUT, { recursive: true });

const head = (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { cwd: repoRoot, encoding: "utf8" }).trim(); } catch { return null; } })();
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  console.log(`${pass ? "PASS" : "NOTE"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify({ head, rows }, null, 2));
};

if (process.env.LIVE_PAIRS) {
  const { pairs } = JSON.parse(fs.readFileSync(process.env.LIVE_PAIRS, "utf8"));
  for (const [name, child] of [["the machine chip in the strip over a picture", /strip-machine$/], ["the attach button in the prompter's corner", /composer-attach$/]]) {
    const seen = new Map();
    for (const p of pairs.filter((x) => child.test(x.child))) seen.set(`${p.mode} ${p.corner} ${p.ix}/${p.iy}`, { mode: p.mode, corner: p.corner, ix: p.ix, iy: p.iy, spread: p.spread, reasons: p.reasons, allowed: p.allowed ?? null });
    row(`detector: ${name}`, [...seen.values()].every((v) => !v.reasons.includes("insets")), [...seen.values()]);
  }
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

/* A screen for the machine pane: RFB 3.8 with None security and one Raw update of a calm two-tone
   desktop, enough for noVNC to draw a picture whose corner can be read. */
const FB = { width: 1440, height: 900 };
function startRfb() {
  let fmt = { rs: 16, gs: 8, bs: 0 };
  const update = () => {
    const px = Buffer.alloc(FB.width * FB.height * 4);
    for (let y = 0; y < FB.height; y++) for (let x = 0; x < FB.width; x++) {
      const [r, g, b] = y < 28 ? [236, 236, 238] : [70 + Math.round(60 * y / FB.height), 110, 170];
      px.writeUInt32LE(((r << fmt.rs) | (g << fmt.gs) | (b << fmt.bs)) >>> 0, (y * FB.width + x) * 4);
    }
    const h = Buffer.alloc(16);
    h.writeUInt16BE(1, 2); h.writeUInt16BE(FB.width, 8); h.writeUInt16BE(FB.height, 10);
    return Buffer.concat([h, px]);
  };
  const server = createServer((sock) => {
    let phase = 0, buf = Buffer.alloc(0);
    sock.on("error", () => {});
    sock.write(Buffer.from("RFB 003.008\n", "latin1"));
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        if (phase === 0) { if (buf.length < 12) return; buf = buf.subarray(12); sock.write(Buffer.from([1, 1])); phase = 1; continue; }
        if (phase === 1) { if (buf.length < 1) return; buf = buf.subarray(1); sock.write(Buffer.from([0, 0, 0, 0])); phase = 2; continue; }
        if (phase === 2) {
          if (buf.length < 1) return; buf = buf.subarray(1);
          const name = Buffer.from("Live", "utf8"); const b = Buffer.alloc(24 + name.length);
          b.writeUInt16BE(FB.width, 0); b.writeUInt16BE(FB.height, 2); b[4] = 32; b[5] = 24; b[7] = 1;
          b.writeUInt16BE(255, 8); b.writeUInt16BE(255, 10); b.writeUInt16BE(255, 12); b[14] = 16; b[15] = 8; b[16] = 0;
          b.writeUInt32BE(name.length, 20); name.copy(b, 24); sock.write(b); phase = 3; continue;
        }
        if (buf.length < 1) return;
        const type = buf[0];
        if (type === 0) { if (buf.length < 20) return; fmt = { rs: buf[14], gs: buf[15], bs: buf[16] }; buf = buf.subarray(20); continue; }
        if (type === 2) { if (buf.length < 4) return; const n = buf.readUInt16BE(2); if (buf.length < 4 + n * 4) return; buf = buf.subarray(4 + n * 4); continue; }
        if (type === 3) { if (buf.length < 10) return; buf = buf.subarray(10); sock.write(update()); continue; }
        if (type === 4) { if (buf.length < 8) return; buf = buf.subarray(8); continue; }
        if (type === 5) { if (buf.length < 6) return; buf = buf.subarray(6); continue; }
        if (type === 6) { if (buf.length < 8) return; const len = buf.readUInt32BE(4); if (buf.length < 8 + len) return; buf = buf.subarray(8 + len); continue; }
        return;
      }
    });
  });
  return { server, listen: () => new Promise((r) => server.listen(0, "127.0.0.1", () => r(server.address().port))) };
}

const W = 1440, H = 900;
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-attachment-squares-3-"));
const fakeHome = path.join(scratch, "home");
fs.mkdirSync(fakeHome);
// Ten pictures for "+N", each its own path.
const files = path.join(scratch, "files");
fs.mkdirSync(files);
const SHOTS = Array.from({ length: 10 }, (_, i) => path.join(files, `shot-${i + 1}.png`));
for (const p of SHOTS) fs.copyFileSync(path.join(STUBS, "roadmap.png"), p);
const PDF = path.join(STUBS, "report.pdf");
const PNG = path.join(STUBS, "roadmap.png");

const LONG_TURN = "Work through the refactor step by step.";
const fakeScript = path.join(scratch, "fake-script.json");
fs.writeFileSync(fakeScript, JSON.stringify([{ on: LONG_TURN, emit: [{ kind: "text", paceMs: 2000, text: `Working through the refactor. ${Array.from({ length: 400 }, (_, i) => `step${i}`).join(" ")}` }] }]));
const ghDir = path.join(scratch, "gh");
fs.mkdirSync(ghDir);
const fixturePath = path.join(ghDir, "fixture.json");
fs.writeFileSync(fixturePath, JSON.stringify({ ...buildFixture(), auth: "ready" }));
const ghBin = path.join(ghDir, "gh");
fs.writeFileSync(ghBin, `#!/bin/sh\nFAKE_GH_FIXTURE='${fixturePath}' FAKE_GH_LOG='${path.join(ghDir, "calls.jsonl")}' exec '${process.execPath}' '${path.join(repoRoot, "apps/server/scripts/fixtures/fake-gh.mjs")}' "$@"\n`);
fs.chmodSync(ghBin, 0o755);

const rfb = startRfb();
const vncPort = await rfb.listen();
const app = await launchLiveApp({
  name: "attachment-squares-3", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: fakeScript, REALM_GH_BIN: ghBin },
});
console.log("PORTS", JSON.stringify(app.ports), "VNC", vncPort);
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

/** A capture straight from CDP, which keeps a forced :hover (the harness's own screenshot clears it). */
async function shot(file, clip, scale = 2) {
  await stub();
  const { data } = await page.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale } } : {}) });
  fs.writeFileSync(path.join(OUT, file), Buffer.from(data, "base64"));
  console.log(`SHOT ${file}`);
  return data;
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

/** How far a control stands in from its corner's two edges. */
const insets = (child, parent, corner) => ev(`(() => { const c = [...document.querySelectorAll(${js(child)})].find((x) => x.checkVisibility()); const p = c?.closest(${js(parent)});
  if (!c || !p) return null; const a = c.getBoundingClientRect(), b = p.getBoundingClientRect(); const cs = getComputedStyle(c);
  return { side: +(${corner === "bl" ? "a.left - b.left" : "a.left - b.left"}).toFixed(2), ${corner === "bl" ? "foot: +(b.bottom - a.bottom).toFixed(2)" : "top: +(a.top - b.top).toFixed(2), foot: +(b.bottom - a.bottom).toFixed(2)"},
    radius: cs.borderTopLeftRadius, shape: cs.cornerShape ?? null, size: [a.width, a.height] }; })()`);

async function attach(slot, paths) {
  await ev(`(async () => { await ${STORE}.getState().attachPaths(${js(slot)}, ${js(paths)}); return true; })()`);
}
const clear = (slot) => ev(`(() => { const s = ${STORE}; s.setState({ pendingAttachments: { ...s.getState().pendingAttachments, ${js(slot)}: [] } }); return true; })()`);
async function setMode(api, mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, `${mode} mode`);
  await sleep(1500);
}

/** In the page: the luminance across a picture square's left edge, from a capture of it. */
const EDGE = (data, pad, cssWidth) => `(async () => {
  const img = new Image(); img.src = "data:image/png;base64,${data}"; await img.decode();
  const scale = img.width / ${cssWidth};
  const c = new OffscreenCanvas(img.width, img.height); const g = c.getContext("2d"); g.drawImage(img, 0, 0);
  const y = Math.round(img.height / 2);
  const L = (x) => { const [r, gg, b] = g.getImageData(Math.round(x), y, 1, 1).data; const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(gg) + 0.0722 * f(b); };
  const card = L((${pad} - 4) * scale);
  let edge = 1; for (let x = (${pad} - 1) * scale; x <= (${pad} + 2) * scale; x++) edge = Math.min(edge, L(x));
  const page = L((${pad} + 4) * scale);
  const ratio = (a, b) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  return { card: +card.toFixed(4), edge: +edge.toFixed(4), page: +page.toFixed(4), edgeVsCard: +ratio(edge, card).toFixed(3), pageVsCard: +ratio(page, card).toFixed(3) };
})()`;

async function pdfSquare(api, scope, surface) {
  for (const [mode, theme] of [["dark", "rosepine"], ["light", "one"]]) {
    await setMode(api, mode);
    const sel = `${scope} .attach-tile[data-path=${js(PDF)}]`;
    const b = await boxOf(sel);
    if (!b) { row(`${mode}: ${surface}: the PDF square`, false, "no square"); continue; }
    const pad = 12;
    const clip = around(b, pad);
    const data = await shot(`${TAG}-${mode}-${theme}-${surface}-pdf.png`, clip, 4);
    const edge = await ev(EDGE(data, pad, clip.width));
    const pictured = await ev(`!!document.querySelector(${js(`${sel} img.attach-thumb`)})`);
    row(`${mode}: ${surface}: the PDF square's edge against the card`, mode !== "light" || edge.edgeVsCard >= 1.1, { pictured, ...edge });
    await shot(`${TAG}-${mode}-${theme}-${surface}.png`, around(await boxOf(`${scope} .composer`) ?? b, 20));
  }
}

try {
  await emulate();
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
    "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
    "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" }, "ui.lastAgentKind": "claude" };
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await sleep(1500);
  await until(() => ev(`!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30_000, "the window after a reload");
  await emulate();
  await ev(`window.realm.motion.set("off")`).catch(() => {});
  await ev(`(() => { for (const b of document.querySelectorAll('.whats-new button[aria-label^="Close"], .whats-new .btn')) { b.click(); break; } return true; })()`);

  const [space] = await api.call("spaces.list", {});
  const open = async (title) => {
    const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title, permissionMode: "default" });
    await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(title)}))`), 20_000, `${title}'s row`);
    await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(title)})).click(); return true; })()`);
    await sleep(1000);
    return session.id;
  };

  /* 1. The two corner pairs, hovered, in an empty session over its picture. */
  const empty = await open("Plan the launch");
  for (const [mode, theme] of [["dark", "rosepine"], ["light", "one"]]) {
    await setMode(api, mode);
    const picture = await ev(`!!document.querySelector('.session-pane[data-composer="hero"] > .hero-backdrop')`);
    const chip = ".session-pane .composer-understrip .strip-machine";
    await hover(chip, true); await sleep(300);
    row(`${mode}: the machine chip's insets in the strip`, picture, { picture, ...(await insets(chip, ".composer-understrip", "tl")) });
    const strip = await boxOf(".session-pane .composer-understrip");
    await shot(`${TAG}-${mode}-${theme}-machine-chip.png`, strip && { x: strip.x - 12, y: strip.y - 12, width: Math.min(strip.width, 150) + 12, height: strip.height + 24 }, 4);
    await hover(chip, false);
    const plus = ".session-pane .composer-opts .composer-attach";
    await hover(plus, true); await sleep(300);
    row(`${mode}: the attach button's insets in the card's corner`, true, await insets(plus, ".composer", "bl"));
    const card = await boxOf(".session-pane .composer");
    await shot(`${TAG}-${mode}-${theme}-attach-button.png`, card && { x: card.x - 12, y: card.y + card.height - 72, width: 120, height: 84 }, 4);
    await hover(plus, false);
  }
  await setMode(api, "dark");

  /* 2. "+N" asks for no picture: the prompter's row, then a queued message's. */
  await attach(empty, SHOTS);
  await sleep(4000);
  const behind = (scope) => ev(`(() => { const items = [...document.querySelectorAll(${js(`${scope} > li`)})].filter((li) => li.querySelector('.attach-tile'));
    const hidden = items.filter((li) => li.hasAttribute('data-overflow')); const shown = items.filter((li) => !li.hasAttribute('data-overflow'));
    return { shown: shown.length, shownWithPicture: shown.filter((li) => li.querySelector('img.attach-thumb')).length, behind: hidden.length, behindWithPicture: hidden.filter((li) => li.querySelector('img.attach-thumb')).length }; })()`);
  const prompterRow = await behind(".session-pane .composer-files");
  row("the prompter's squares behind +N asked for no picture", prompterRow.behind > 0 && prompterRow.behindWithPicture === 0 && prompterRow.shownWithPicture === prompterRow.shown, prompterRow);
  await clear(empty);
  await sleep(500);

  /* 3. A file attached again while its square leaves: one square, and the draft holds it once. */
  await attach(empty, [SHOTS[0], SHOTS[1]]);
  await sleep(2500);
  await ev(`(() => { [...document.querySelectorAll('.session-pane .composer')].find((e) => e.checkVisibility()).querySelector(${js(`.attach-tile[data-path=${js(SHOTS[0])}] .attach-remove`)}).click(); return true; })()`);
  await sleep(30);
  await attach(empty, [SHOTS[0]]);
  const count = () => ev(`({ squares: document.querySelectorAll(${js(`.session-pane .attach-tile[data-path=${js(SHOTS[0])}]`)}).length,
    leaving: document.querySelectorAll(${js(`.session-pane [data-leaving] .attach-tile[data-path=${js(SHOTS[0])}]`)}).length,
    inDraft: (${STORE}.getState().pendingAttachments[${js(empty)}] ?? []).filter((a) => a.path === ${js(SHOTS[0])}).length })`);
  const during = await count();
  await sleep(600);
  const afterExit = await count();
  row("a file attached again during its exit is one square, and in the draft once", during.squares === 1 && afterExit.squares === 1 && afterExit.inDraft === 1, { during, afterExit });
  await clear(empty);
  await sleep(500);

  /* 4. The last square's exit: the prompter's height every frame, then a frame held mid-exit. */
  const exitRun = async (label) => {
    await attach(empty, [PNG]);
    await sleep(2500);
    const samples = await ev(`new Promise((done) => {
      const card = [...document.querySelectorAll('.session-pane .composer')].find((e) => e.checkVisibility()); const out = []; const t0 = performance.now();
      const tick = () => { const r = card.getBoundingClientRect(); const files = card.querySelector('.composer-files');
        out.push({ t: Math.round(performance.now() - t0), card: +r.height.toFixed(2), row: files ? +files.getBoundingClientRect().height.toFixed(2) : null,
          fold: files ? files.getAnimations().map((a) => ({ name: a.animationName, duration: a.effect.getTiming().duration, at: Math.round(a.currentTime ?? -1) })) : null });
        if (performance.now() - t0 < 600) { if (out.length > 1) requestAnimationFrame(tick); } else done(out); };
      requestAnimationFrame(() => { tick(); card.querySelector('.attach-remove').click(); requestAnimationFrame(tick); });
    })`);
    const steps = samples.slice(1).map((s, i) => +(samples[i].card - s.card).toFixed(2));
    const total = samples[0].card - samples.at(-1).card;
    const moving = steps.filter((d) => d > 0.5).length;
    row(`${label}: the prompter's height over the last square's exit`, label.includes("reduce") ? true : moving >= 3 && Math.max(...steps) < total * 0.6,
      { from: samples[0].card, to: samples.at(-1).card, framesMoving: moving, largestStep: Math.max(...steps), samples });
  };
  await exitRun("motion on");
  await ev(`window.realm.motion.set("on")`).catch(() => {});
  await sleep(500);
  await exitRun("reduce motion");
  await ev(`window.realm.motion.set("off")`).catch(() => {});
  await sleep(500);
  for (const [mode, theme] of [["dark", "rosepine"], ["light", "one"]]) {
    await setMode(api, mode);
    await attach(empty, [PNG]);
    await sleep(2500);
    const card = await boxOf(".session-pane .composer");
    await ev(`new Promise((done) => { [...document.querySelectorAll('.session-pane .composer')].find((e) => e.checkVisibility()).querySelector('.attach-remove').click();
      requestAnimationFrame(() => requestAnimationFrame(() => { for (const a of document.getAnimations()) a.pause(); done(true); })); })`);
    await sleep(100);
    const held = await ev(`(() => { const c = [...document.querySelectorAll('.session-pane .composer')].find((e) => e.checkVisibility());
      const f = c?.querySelector('.composer-files'); const t = c?.querySelector('[data-leaving] .attach-tile');
      return { row: f ? f.getBoundingClientRect().height : null, square: t ? getComputedStyle(t).opacity : null }; })()`);
    row(`${mode}: a frame held mid-exit`, true, held);
    await shot(`${TAG}-${mode}-${theme}-last-square-exit.png`, around(card, 24));
    await ev(`(() => { for (const a of document.getAnimations()) a.play(); return true; })()`);
    await sleep(600);
  }
  await setMode(api, "dark");

  /* A queued message's "+N". */
  const busy = await open("Q4 planning");
  await api.call("sessions.send", { id: busy, text: LONG_TURN, attachments: [], mentions: [] });
  await until(() => ev(`!!document.querySelector('.session-pane .composer-send[data-state="stop"]')`), 20_000, "the long turn running");
  await api.call("sessions.send", { id: busy, text: "Then fold these into the plan.", attachments: SHOTS.map((p) => ({ path: p, mime: "image/png" })), mentions: [], delivery: "queue" });
  await until(() => ev(`!!document.querySelector('.session-pane .prompter-stack')`), 10_000, "the queued message");
  await ev(`(() => { document.querySelector('.session-pane .prompter-stack-line')?.click(); return true; })()`);
  await sleep(4000);
  const queueRow = await behind(".session-pane .composer-queue-item .queue-files");
  row("a queued message's squares behind +N asked for no picture", queueRow.behind > 0 && queueRow.behindWithPicture === 0 && queueRow.shownWithPicture === queueRow.shown, queueRow);

  /* 5. The PDF square on the Quick chat and the review's cards. */
  await ev(`(async () => { await ${STORE}.getState().openQuickChat(); return true; })()`).catch((e) => row("openQuickChat", false, String(e)));
  const quick = await until(() => ev(`!!document.querySelector('.quick-chat .composer') || null`), 20_000, "quick chat").catch(() => false);
  if (quick) {
    await sleep(800);
    const sid = await ev(`${STORE}.getState().quickChat?.sessionId`);
    await attach(sid, [PDF, PNG]);
    await sleep(4000);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
    await pdfSquare(api, ".quick-chat", "quick-chat");
    await clear(sid);
    await ev(`(() => { document.querySelector('.quick-chat [aria-label^="Close"]')?.click(); return true; })()`);
    await sleep(800);
  } else row("the quick chat opened", false, {});
  await ev(`(() => { const b = [...document.querySelectorAll('.app-rail [aria-label]')].find((x) => x.getAttribute('aria-label') === 'Changes'); if (b && b.getAttribute('aria-pressed') !== 'true') b.click(); return true; })()`);
  const listed = await until(() => ev(`document.querySelectorAll('.cr-row').length > 0 || null`), 20_000, "the pull requests").catch(() => false);
  if (listed) {
    await ev(`(() => { const r = [...document.querySelectorAll('.cr-row')].find((x) => x.textContent.includes("Stream the tokenizer")) ?? document.querySelector('.cr-row'); r.click(); return true; })()`);
    await until(() => ev(`!!document.querySelector('.cr-ask .composer') || null`), 15_000, "the review prompter");
    await sleep(800);
    await attach("code-review", [PDF, PNG]);
    await sleep(4000);
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
    await pdfSquare(api, ".cr-ask", "review-ask");
    await clear("code-review");
  } else row("the review page listed the fixture", false, {});
  await ev(`(() => { const b = [...document.querySelectorAll('.app-rail [aria-label]')].find((x) => x.getAttribute('aria-label') === 'Changes'); if (b?.getAttribute('aria-pressed') === 'true') b.click(); return true; })()`);
  await sleep(800);

  /* 6. The machine pane's picture, through the connect flow. */
  await ev(`(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, bubbles: true })); return true; })()`);
  await sleep(500);
  const palette = await ev(`(() => { const r = [...document.querySelectorAll('.cmdk-row, .cmdk-item, [role="option"]')].find((x) => /Connect a machine/i.test(x.textContent ?? '')); r?.click(); return !!r; })()`);
  const connect = palette && await until(() => ev(`!!document.querySelector('.machine-connect') || null`), 15_000, "connect flow").catch(() => false);
  if (connect) {
    await ev(`(() => { [...document.querySelectorAll('.machine-routes button')].find((b) => /Host and port/.test(b.textContent))?.click(); return true; })()`);
    await sleep(200);
    await ev(`(() => { const f = [...document.querySelectorAll('.machine-field')].find((x) => x.querySelector('span')?.textContent.trim().startsWith('Host and port'));
      const input = f.querySelector('input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${js(`127.0.0.1:${vncPort}`)});
      input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await sleep(200);
    await ev(`(() => { document.querySelector('.machine-connect').requestSubmit(); return true; })()`);
    const up = await until(() => ev(`(() => { const c = document.querySelector('.machine-host canvas'); return !!c && c.getBoundingClientRect().width > 10 || null; })()`), 20_000, "the machine's screen").catch(() => false);
    await sleep(1200);
    for (const [mode, theme] of [["dark", "rosepine"], ["light", "one"]]) {
      await setMode(api, mode);
      const screen = await boxOf(".machine-screen");
      const canvas = await boxOf(".machine-host canvas");
      row(`${mode}: the machine pane's picture`, !!up, { screen, canvas });
      if (screen) {
        await shot(`${TAG}-${mode}-${theme}-machine-pane.png`, around(screen, 16), 1);
        await shot(`${TAG}-${mode}-${theme}-machine-corner.png`, { x: screen.x - 8, y: screen.y - 8, width: 72, height: 72 }, 4);
      }
      if (canvas) await shot(`${TAG}-${mode}-${theme}-machine-picture-corner.png`, { x: canvas.x - 16, y: canvas.y - 16, width: 72, height: 72 }, 4);
    }
  } else row("the machine connect flow opened", false, { palette });
  api.close();
} catch (err) {
  row("the run reached its end", false, String(err?.stack ?? err));
  await page.send("Page.captureScreenshot", { format: "png" }).then(({ data }) => fs.writeFileSync(path.join(OUT, `${TAG}-failure.png`), Buffer.from(data, "base64"))).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.stop();
  rfb.server.close();
  fs.rmSync(scratch, { recursive: true, force: true });
}
