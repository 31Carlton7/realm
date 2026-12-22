/**
 * Live check and captures for the finished sub-agent card (direction B of 67-subagent-finished).
 *
 *   pnpm build && node apps/desktop/scripts/finished-card-live.mjs
 *
 * The built app, hidden, on a scratch home with the scripted agent. One lead session is opened and
 * finished delegation groups are written into its log the way the server's `delegation_completed`
 * event leaves them: one agent with a file, one with a PR, three, five with a failed and a stopped
 * one, a gone agent, an old report with no takeaway line, and one agent with a long title. Each card is measured and shot in One
 * light and Rosé Pine, wide and at a 420px pane, at rest and with a row under the pointer. The rows
 * check that hover moves nothing, that a new card does not move the transcript, that Tab reaches the
 * hidden actions, and that Read opens the report formatted and folding puts the scroll back. A long
 * plan is shot tight where "Show full plan" meets the plan text, whose left edges must agree. A row
 * whose name and chips run past its time is shot under the pointer, wide and at 420px, in both tags:
 * the line must fade out under the actions rather than show through them.
 * LIVE_FILM=1 records Read opening and folding. LIVE_TAG=before runs the same states on a build
 * without the card.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-finished-card-live");
const TAG = process.env.LIVE_TAG ?? "after";
const BEFORE = TAG === "before";
const FILM = process.env.LIVE_FILM === "1";
fs.mkdirSync(OUT, { recursive: true });

const head = (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { return null; } })();
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && !BEFORE) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify({ head, tag: TAG, rows }, null, 2));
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

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-finished-card-home-"));
const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "finished-card", inspect: true, timeoutMs: 60_000,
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
    .replace(/\\/Users\\/[^/\\s]+/g, "/Users/ada").replace(/\\/home\\/[^/\\s]+/g, "/Users/ada");
  const g = document.querySelector(".hero-greeting em"); if (g) g.textContent = "Ada";
  return true; })()`);
const paintGround = () => ev(`(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
}

const THEMES = { light: ["light", "one"], rosepine: ["dark", "rosepine"] };
let api;
async function theme(which) {
  const [mode, name] = THEMES[which];
  await api.call("settings.set", { key: `ui.themeName.${mode}`, value: name });
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)} && document.documentElement.dataset.theme === ${js(name)}`), 10_000, which);
  await sleep(800);
}

/* ── The groups, as `delegation_completed` carries them ── */
const REPORT = `Scrolling stalls because every message re-measures its height; caching the heights fixes most of it.

## What I measured

- A 2,000-message chat drops to **31 fps** while scrolling.
- Each frame spends 9 ms in \`getBoundingClientRect\` on rows that did not change.

| Chat length | Before | With cached heights |
| --- | --- | --- |
| 200 | 58 fps | 60 fps |
| 2,000 | 31 fps | 57 fps |

## The fix

\`\`\`ts
const height = heights.get(row.id) ?? measure(row);
\`\`\`

Cache a row's height by its id, and drop the entry when the row's text changes.`;
const m = (id, title, rest) => ({ sessionId: `01JF1NCARD${id.padEnd(16, "0")}`, title, outcome: "done", summary: rest.takeaway ?? null, ...rest });
const GROUPS = {
  one: [m("A1", "Long chat scroll research", { takeaway: "Scrolling stalls because every message re-measures its height; caching the heights fixes most of it.", summary: REPORT, files: ["/Users/ada/atlas/scroll-report.md"], elapsedMs: 1_450_000 })],
  pr: [m("B1", "Fix search box focus", { takeaway: "Search keeps focus after a result opens; the PR is ready for review.", pr: { owner: "acme", repo: "atlas", number: 1208 }, elapsedMs: 702_000 })],
  three: [
    m("C1", "Long chat scroll research", { takeaway: "Scrolling stalls because every message re-measures its height; caching the heights fixes most of it.", summary: REPORT, files: ["/Users/ada/atlas/scroll-report.md"], elapsedMs: 1_450_000 }),
    m("C2", "Fix search box focus", { takeaway: "Search keeps focus after a result opens; the PR is ready for review.", pr: { owner: "acme", repo: "atlas", number: 1208 }, elapsedMs: 702_000 }),
    m("C3", "Icon weight audit", { takeaway: "12 icons are drawn at the wrong weight; the list and a fix script are in the report.", files: ["/Users/ada/atlas/icon-weights.csv", "/Users/ada/atlas/fix-weights.py"], elapsedMs: 1_085_000 }),
  ],
  five: [
    m("D1", "Long chat scroll research", { takeaway: "Scrolling stalls because every message re-measures its height; caching the heights fixes most of it.", summary: REPORT, files: ["/Users/ada/atlas/scroll-report.md"], elapsedMs: 1_450_000 }),
    m("D2", "Fix search box focus", { takeaway: "Search keeps focus after a result opens; the PR is ready for review.", pr: { owner: "acme", repo: "atlas", number: 1208 }, elapsedMs: 702_000 }),
    m("D3", "Icon weight audit", { takeaway: "12 icons are drawn at the wrong weight; the list and a fix script are in the report.", files: ["/Users/ada/atlas/icon-weights.csv", "/Users/ada/atlas/fix-weights.py"], elapsedMs: 1_085_000 }),
    m("D4", "Startup time profile", { outcome: "failed", takeaway: "The session ended before it reported.", summary: null, elapsedMs: 192_000 }),
    m("D5", "Theme contrast check", { outcome: "stopped", takeaway: "You stopped it after 6m; it had checked 3 of 8 themes.", summary: null, elapsedMs: 362_000 }),
  ],
  gone: [m("E1", "Tidy the settings copy", { outcome: "gone", takeaway: null, summary: null, elapsedMs: 240_000 })],
  old: [{ sessionId: "01JF1NCARDF10000000000000000".slice(0, 26), title: "Audit the hover states", outcome: "done",
    summary: "I went through every hover in the sidebar, the tabs and the prompter. Short answer: three rows still darken on hover instead of lightening, and the tab close button has no hover at all. The full list with selectors is below, with the token each one should use." }],
};
GROUPS.long = [m("G1", "Find why scrolling a two-thousand-message chat stalls on every row's height and fix it", { takeaway: "Caching each row's height by its id brings a long chat back to 57 fps.", summary: REPORT, files: ["/Users/ada/atlas/scroll-report.md"], elapsedMs: 1_450_000 })];
const ELAPSED = { one: 1_450_000, pr: 702_000, three: 1_450_000, five: 1_900_000, gone: 240_000, old: 300_000, long: 1_450_000 };
const groupId = (key) => `01JF1NCARDGRP${String(Object.keys(ELAPSED).indexOf(key) + 1).padEnd(13, "0")}`;
const groupOf = (key) => ({ id: groupId(key), status: "delivered", startedAt: Date.now() - ELAPSED[key], completedAt: Date.now(), elapsedMs: ELAPSED[key], members: GROUPS[key] });

let lead;
async function append(key) {
  await ev(`(() => { const st = ${STORE}; const s = st.getState(); const seq = (s.transcripts[${js(lead)}]?.lastSeq ?? 0) + 1;
    s.applySessionEvent({ sessionId: ${js(lead)}, seq, ephemeral: false, event: { type: "delegation_completed", ts: Date.now(), payload: ${js(groupOf(key))} } });
    if (${js(key)} === "five") st.setState({ delegationGroups: { ...s.delegationGroups, [${js(lead)}]: [{ ...${js(groupOf(key))}, status: "retry" }] } });
    return seq; })()`);
}
const PLAN = ["Make long chats scroll smoothly.", "", ...Array.from({ length: 14 }, (_, i) => `${i + 1}. Cache the height of row group ${i + 1} by its id, and drop it when its text changes.`)].join("\n");
async function appendPlan() {
  await ev(`(() => { const s = ${STORE}.getState(); const seq = (s.transcripts[${js(lead)}]?.lastSeq ?? 0) + 1;
    s.applySessionEvent({ sessionId: ${js(lead)}, seq, ephemeral: false, event: { type: "plan", ts: Date.now(), payload: { planId: "scroll", text: ${js(PLAN)} } } });
    return seq; })()`);
}
const PLAN_CARD = `document.querySelector('.session-pane .plan-card')`;
/** The left edge of the first text in `el`, where its glyphs start rather than where its box does. */
const textLeft = (el) => `(() => { const w = document.createTreeWalker(${el}, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) if (n.nodeValue.trim()) {
  const r = document.createRange(); const i = n.nodeValue.search(/\\S/); r.setStart(n, i); r.setEnd(n, i + 1); return Math.round(r.getBoundingClientRect().left * 10) / 10; } return null; })()`;

async function shootPlanEdge(name) {
  await ev(`(() => { ${PLAN_CARD}.scrollIntoView({ block: "center" }); document.activeElement?.blur(); return true; })()`);
  await sleep(350);
  await paintGround(); await stub();
  const b = await ev(`(() => { const c = ${PLAN_CARD}.getBoundingClientRect(), m = ${PLAN_CARD}.querySelector(".plan-more").getBoundingClientRect();
    return { x: c.left, y: m.top - 72, width: 360, height: c.bottom - m.top + 80 }; })()`);
  const file = path.join(OUT, `${TAG}-${name}.png`);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { scale: 2, ...b } });
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  console.log(`SHOT ${path.basename(file)}`);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
}

const card = (key) => `document.querySelector('.session-pane .delegation-group[data-group="${groupId(key)}"]')`;

async function shoot(name, key, pad = 16) {
  await ev(`(() => { ${card(key)}?.scrollIntoView({ block: "center" }); return true; })()`);
  await sleep(350);
  await ev(`(() => { document.activeElement?.blur(); return true; })()`);
  await paintGround(); await stub();
  const b = await ev(`(() => { const r = ${card(key)}?.getBoundingClientRect(); return r ? { x: Math.max(0, r.left - ${pad}), y: Math.max(0, r.top - ${pad}), width: r.width + ${pad * 2}, height: r.height + ${pad * 2} } : null; })()`);
  const file = path.join(OUT, `${TAG}-${name}.png`);
  if (b) {
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { scale: 1, ...b } });
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    console.log(`SHOT ${path.basename(file)}`);
  } else console.log(`NO CARD for ${name}`);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
}

const boxes = (key) => ev(`(() => { const c = ${card(key)}; if (!c) return null; const r = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.x * 10) / 10, Math.round(b.y * 10) / 10, Math.round(b.width * 10) / 10, Math.round(b.height * 10) / 10]; };
  return { card: r(c), members: [...c.querySelectorAll(".delegation-group-member")].map(r), lines: [...c.querySelectorAll(".delegation-group-line, .delegation-group-takeaway, .delegation-group-outs")].map(r) }; })()`);

async function forceHover(key, index, on) {
  const { root } = await page.send("DOM.getDocument", { depth: -1 });
  const { nodeIds } = await page.send("DOM.querySelectorAll", { nodeId: root.nodeId, selector: `.session-pane .delegation-group[data-group="${groupId(key)}"] .delegation-group-member` });
  const nodeId = nodeIds[index];
  await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: on ? ["hover"] : [] });
  await sleep(400);
  return nodeId;
}

async function narrow(on) {
  if (on) await ev(`(() => { const s = document.createElement("style"); s.id = "narrow"; s.textContent = ".session-pane{width:420px !important;max-width:420px !important}"; document.head.append(s); return true; })()`);
  else await ev(`(() => { document.getElementById("narrow")?.remove(); return true; })()`);
  await sleep(600);
}

const scroller = `[...document.querySelectorAll('.session-pane .transcript')].find((e) => e.getBoundingClientRect().width > 0)`;

/** Puts the real pointer on a row (a capture clears a forced :hover) and shoots the card. */
async function hoverShot(name, key, index) {
  await ev(`(() => { ${card(key)}.scrollIntoView({ block: "center" }); return true; })()`);
  await sleep(300);
  const member = `${card(key)}.querySelectorAll(".delegation-group-member")[${index}]`;
  const at = await ev(`(() => { const r = ${member}.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  for (let i = 0; i < 6 && !(await ev(`${member}.matches(":hover")`)); i++) {
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x + (i % 2), y: at.y });
    await sleep(250);
  }
  await sleep(400);
  await shoot(name, key);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  await sleep(300);
}

/** Under the pointer: the line's mask, the actions' left edge, and how far the line's text runs. */
const overlap = (key, index) => ev(`(() => { const m = ${card(key)}.querySelectorAll(".delegation-group-member")[${index}];
  const line = m.querySelector(".delegation-group-line"), acts = m.querySelector(".delegation-group-acts");
  const right = Math.max(...[...line.querySelectorAll(".delegation-group-name, .delegation-group-out, .delegation-group-time:not([data-elapsed])")].map((e) => e.getBoundingClientRect().right));
  return { mask: getComputedStyle(line).maskImage, actsLeft: Math.round(acts.getBoundingClientRect().left), textRight: Math.round(right),
    chipNames: [...line.querySelectorAll(".delegation-group-out:not([data-pr]) .delegation-group-out-name")].map((e) => getComputedStyle(e).display) }; })()`);

async function readFlow(record) {
  const key = "one";
  await ev(`(() => { ${card(key)}?.scrollIntoView({ block: "start" }); ${scroller}.scrollTop -= 60; return true; })()`);
  await sleep(400);
  const before = await ev(`${scroller}.scrollTop`);
  await ev(`(() => { [...${card(key)}.querySelectorAll(".delegation-group-act")].find((b) => b.textContent.startsWith("Read")).click(); return true; })()`);
  await until(() => ev(`!!${card(key)}.querySelector(".delegation-group-report")`), 10_000, "the report");
  await sleep(700);
  const opened = await ev(`(() => { const r = ${card(key)}.querySelector(".delegation-group-report");
    return { h2: r.querySelectorAll("h2").length, li: r.querySelectorAll("li").length, table: r.querySelectorAll("table").length, code: r.querySelectorAll("pre").length,
      bar: [...${card(key)}.querySelectorAll(".delegation-group-bar button")].map((b) => b.textContent), expanded: ${card(key)}.querySelector("[aria-expanded]")?.getAttribute("aria-expanded"),
      height: Math.round(${card(key)}.getBoundingClientRect().height) }; })()`);
  if (record) await record(opened);
  else {
    row("Read opens the report formatted: headings, a list, a table and code", opened.h2 >= 2 && opened.li >= 2 && opened.table === 1 && opened.code === 1, opened);
    row("an opened report has its own Reply, Copy report and Open", opened.bar.join("|") === "Reply|Copy report|Open on the right", opened.bar);
  }
  await ev(`(() => { ${scroller}.scrollTop += 220; return true; })()`);
  await sleep(300);
  return { before, opened };
}

async function fold(key) {
  await ev(`(() => { [...${card(key)}.querySelectorAll(".delegation-group-act")].find((b) => b.textContent.startsWith("Read")).click(); return true; })()`);
  await sleep(900);
}

async function film() {
  const frames = [];
  page.on("Page.screencastFrame", (f) => { frames.push(f); page.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {}); });
  await paintGround(); await stub();
  await page.send("Page.startScreencast", { format: "jpeg", quality: 85, everyNthFrame: 1 });
  await sleep(800);
  await readFlow(async () => {});
  await sleep(900);
  await fold("one");
  await sleep(900);
  await page.send("Page.stopScreencast");
  const dir = path.join(OUT, "frames");
  fs.mkdirSync(dir, { recursive: true });
  frames.forEach((f, i) => fs.writeFileSync(path.join(dir, `f${String(i).padStart(3, "0")}.jpg`), Buffer.from(f.data, "base64")));
  console.log(`FILM ${frames.length} frames`);
  const mp4 = path.join(OUT, `${TAG}-read-fold.mp4`);
  execFileSync("ffmpeg", ["-v", "error", "-framerate", "30", "-i", path.join(dir, "f%03d.jpg"), "-vf", "scale=1440:-2,format=yuv420p", "-c:v", "libx264", "-crf", "20", "-movflags", "+faststart", "-y", mp4]);
  execFileSync("ffmpeg", ["-v", "error", "-i", mp4, "-vf", "fps=15,scale=900:-1:flags=lanczos,split[a][b];[a]palettegen[p];[b][p]paletteuse", "-y", path.join(OUT, `${TAG}-read-fold.gif`)]);
  execFileSync("ffmpeg", ["-v", "error", "-i", path.join(dir, "f%03d.jpg"), "-vf", `select='not(mod(n\\,${Math.max(1, Math.floor(frames.length / 12))}))',scale=480:-2,tile=4x3:padding=8:margin=8:color=white`, "-frames:v", "1", "-y", path.join(OUT, `${TAG}-read-fold-sheet.png`)]);
}

try {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
    "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280 };
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the reload");
  await emulate();
  await page.send("DOM.enable"); await page.send("CSS.enable");
  await ev(`window.realm.motion.set("off")`);

  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const title = "Atlas lead";
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title, permissionMode: "default" });
  lead = session.id;
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(title)}))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(title)})).click(); return true; })()`);
  await sleep(800);
  await api.call("sessions.send", { id: lead, text: "Find out why long chats scroll slowly, and handle the other items on the list.", attachments: [], mentions: [] });
  await sleep(3000);
  for (const key of ["one", "pr", "three", "five", "gone", "old", "long"]) await append(key);
  await until(() => ev(`document.querySelectorAll('.session-pane .delegation-group').length === 7`), 10_000, "seven cards");
  await appendPlan();
  await until(() => ev(`!!${PLAN_CARD}?.querySelector(".plan-more")`), 10_000, "the plan's Show full plan");
  await sleep(600);

  await theme("light");
  const heights = await ev(`Object.fromEntries(${js(Object.keys(GROUPS))}.map((k) => [k, Math.round(document.querySelector('.session-pane .delegation-group[data-group="' + ${js(Object.fromEntries(Object.keys(GROUPS).map((k) => [k, groupId(k)])))}[k] + '"]')?.getBoundingClientRect().height ?? -1)]))`);
  const near = (h, want) => Math.abs(h - want) <= 24;
  row(`card heights: 1 agent ${heights.one}px (mockup 112), 3 agents ${heights.three}px (230), 5 agents ${heights.five}px (397)`,
    near(heights.one, 112) && near(heights.three, 230) && near(heights.five, 397), heights);

  if (!BEFORE) {
    // Hover moves nothing: every row and line keeps its box.
    for (const key of ["one", "five"]) {
      await ev(`(() => { ${card(key)}.scrollIntoView({ block: "center" }); return true; })()`);
      await sleep(300);
      const rest = await boxes(key);
      await forceHover(key, 0, true);
      const hot = await boxes(key);
      const acts = await ev(`getComputedStyle(${card(key)}.querySelector(".delegation-group-acts")).opacity`);
      await forceHover(key, 0, false);
      row(`${key}: hover shows the actions (opacity ${acts}) and moves no box`, acts === "1" && js(rest) === js(hot), { rest, hot });
    }
    // A row whose text runs past its time fades out under the actions, wide (the long title) and at
    // 420px (the five-agent card's first row and its file chip), and at 420px a chip drops its name.
    for (const [key, index, wide] of [["long", 0, true], ["five", 0, false], ["long", 0, false]]) {
      if (!wide) await narrow(true);
      await ev(`(() => { ${card(key)}.scrollIntoView({ block: "center" }); return true; })()`);
      await sleep(300);
      const rest = await boxes(key);
      await forceHover(key, index, true);
      const hot = await boxes(key);
      const seen = await overlap(key, index);
      await forceHover(key, index, false);
      if (!wide) await narrow(false);
      const where = `${key} row ${index + 1}${wide ? "" : " at 420px"}`;
      row(`${where}: the line runs under the actions (${seen.textRight} > ${seen.actsLeft}) and fades out there, moving no box`,
        seen.textRight > seen.actsLeft && seen.mask.startsWith("linear-gradient") && js(rest) === js(hot), { seen, rest, hot });
      if (!wide && key === "five") row("at 420px a file chip drops its name", seen.chipNames.length === 1 && seen.chipNames.every((d) => d === "none"), seen.chipNames);
    }

    // Tab reaches the hidden actions, which show while focused.
    await ev(`(() => { ${card("one")}.scrollIntoView({ block: "center" }); const n = ${card("one")}.querySelector(".delegation-group-out"); n.focus(); return document.activeElement === n; })()`);
    const reached = [];
    for (let i = 0; i < 5; i++) {
      await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
      await sleep(120);
      reached.push(await ev(`(() => { const a = document.activeElement; return { name: a.getAttribute("aria-label") ?? a.textContent.trim(), opacity: getComputedStyle(a.closest(".delegation-group-acts") ?? a).opacity }; })()`));
    }
    const names = reached.map((r) => r.name);
    row("Tab reaches Reply, Copy, Read and Open, shown while focused", ["Reply to this agent", "Copy report", "Read", "Open Long chat scroll research on the right"].every((n) => names.includes(n))
      && reached.filter((r) => r.name !== "Open scroll-report.md").slice(0, 4).every((r) => r.opacity === "1"), reached);
    await ev(`(() => { document.activeElement?.blur(); return true; })()`);

    // A new card does not move what the reader is looking at, nor does it change size once drawn.
    await ev(`(() => { const s = ${scroller}; s.scrollTop = Math.max(0, s.scrollHeight / 2 - s.clientHeight / 2); return true; })()`);
    await sleep(500);
    const anchor = `[...document.querySelectorAll('.session-pane .delegation-group')].find((c) => { const r = c.getBoundingClientRect(); return r.top > 60 && r.top < ${H - 200}; })`;
    const top0 = await ev(`(() => { const a = ${anchor}; a?.setAttribute("data-anchor", ""); return { top: a ? Math.round(a.getBoundingClientRect().top * 10) / 10 : null, scrollTop: ${scroller}.scrollTop }; })()`);
    GROUPS.late = GROUPS.three.map((x, i) => ({ ...x, sessionId: `01JF1NCARDM${i}00000000000000` }));
    ELAPSED.late = 1_450_000;
    await append("late");
    const first = await ev(`new Promise((res) => requestAnimationFrame(() => { const c = ${card("late")}; res(c ? Math.round(c.getBoundingClientRect().height * 10) / 10 : null); }))`);
    await sleep(1500);
    const later = await ev(`(() => ({ card: Math.round(${card("late")}.getBoundingClientRect().height * 10) / 10, top: Math.round(document.querySelector("[data-anchor]").getBoundingClientRect().top * 10) / 10, scrollTop: ${scroller}.scrollTop }))()`);
    row("a new card leaves the transcript where it was, and keeps its first height", top0.top === later.top && top0.scrollTop === later.scrollTop && first === later.card, { before: top0, firstFrame: first, after: later });

    const { before } = await readFlow();
    await fold("one");
    const after = await ev(`${scroller}.scrollTop`);
    row("folding the report puts the transcript back where it stood", Math.abs(after - before) <= 1, { opened: before, folded: after });
  }

  const KEYS = ["one", "pr", "three", "five", "gone", "old", "long"];
  for (const t of ["light", "rosepine"]) {
    await theme(t);
    const tag = `${THEMES[t][0]}-${THEMES[t][1]}`;
    for (const key of KEYS) await shoot(`${tag}-${key}`, key);
    if (!BEFORE) {
      await ev(`(() => { ${card("five")}.scrollIntoView({ block: "center" }); return true; })()`);
      await sleep(300);
      // The pointer over the second row: a real move, since a capture clears a forced :hover.
      const at = await ev(`(() => { const r = ${card("five")}.querySelectorAll(".delegation-group-member")[1].getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
      for (let i = 0; i < 6 && !(await ev(`!!${card("five")}.querySelector(".delegation-group-member:hover")`)); i++) {
        await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x + (i % 2), y: at.y });
        await sleep(250);
      }
      await sleep(400);
      await shoot(`${tag}-five-hover`, "five");
      await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
      await readFlow(async () => {});
      await ev(`(() => { ${card("one")}.scrollIntoView({ block: "start" }); return true; })()`);
      await shoot(`${tag}-one-reading`, "one");
      await fold("one");
    }
    const edges = await ev(`({ more: ${textLeft(`${PLAN_CARD}.querySelector(".plan-more")`)}, plan: ${textLeft(`${PLAN_CARD}.querySelector(".plan-body")`)} })`);
    row(`${tag}: "Show full plan" starts on the plan text's left edge`, edges.more !== null && Math.abs(edges.more - edges.plan) <= 1, edges);
    await shootPlanEdge(`${tag}-plan-edge`);
    await hoverShot(`${tag}-long-hover`, "long", 0);
    await narrow(true);
    for (const key of ["three", "five", "old", "long"]) await shoot(`${tag}-420-${key}`, key);
    await hoverShot(`${tag}-420-five-hover`, "five", 0);
    await hoverShot(`${tag}-420-long-hover`, "long", 0);
    await narrow(false);
  }
  if (FILM && !BEFORE) {
    await theme("rosepine");
    await film();
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  process.exit();
}
