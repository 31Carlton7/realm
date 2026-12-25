/**
 * Live check for the newest answer's footer in a narrow chat: its actions, a hairline, then
 * "<1s · 2:11 AM", with a plan card under it.
 *
 *   pnpm build && LIVE_TAG=after node apps/desktop/scripts/reply-meta-wrap-live.mjs
 *
 * The built app, hidden, on a scratch HOME and REALM_HOME, with the scripted agent standing in for
 * every engine. One session answers a message, and a plan is written into its log the way the
 * server's `plan` event leaves it, so the plan card is the next thing under the footer. The session
 * pane is narrowed by a style tag scoped to that pane.
 *
 * At text sizes 12, 14 and 18 (Realm's own setting, `ui.fonts.uiSize`) and pane widths from the
 * normal one down to 300px, one row each: the footer's bottom, the timing's bottom and the time's
 * bottom are at or above the plan card's top, the time is on one line, and no word of the timing
 * runs past the column (the run's length wraps between its words).
 * Shots of the footer and the card's top at the narrowest width that wraps the timing, in One light
 * and Rosé Pine dark at text sizes 14 and 18, named `<LIVE_TAG>-<light|dark>-<theme>-<size>-<w>.png`.
 * The shots come before the rows, so the same script on main takes the before shots. Names are
 * stubbed.
 *
 * Writes `results.json` and `results.tsv` (head sha first) beside the shots in LIVE_OUT_DIR.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-reply-meta-wrap-live");
const TAG = process.env.LIVE_TAG ?? "run";
fs.mkdirSync(OUT, { recursive: true });

const head = (() => { try { return execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(); } catch { return null; } })();
const rows = [];
const save = () => {
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify({ head, rows }, null, 2));
  fs.writeFileSync(path.join(OUT, "results.tsv"), [`head\t${head}`, ...rows.map((r) => `${r.pass ? "PASS" : "FAIL"}\t${r.name}\t${JSON.stringify(r.observed)}`)].join("\n") + "\n");
};
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  save();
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

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-reply-meta-home-"));
const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "reply-meta-wrap", inspect: true, timeoutMs: 60_000,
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

const CARD = `document.querySelector('.session-pane .plan-card')`;
const FOOTER = `${CARD}.closest('.session-pane').querySelector('.msg-actions[data-turn-footer]')`;
const fontSize = () => ev(`parseFloat(getComputedStyle(${FOOTER}.querySelector('.msg-footer-timing')).fontSize)`);
const bodySize = () => ev(`parseFloat(getComputedStyle(${CARD}.closest('.session-pane').querySelector('.msg-assistant')).fontSize)`);

async function textSize(size) {
  // ui.fonts is not one of the settings an open window follows, so set it through the window's store.
  await ev(`(async () => { await ${STORE}.getState().setFonts({ uiSize: ${size} }); return true; })()`);
  for (let i = 0; i < 25 && (await bodySize()) !== size; i++) await sleep(200);
  await sleep(400);
  return fontSize();
}

const PLAN = ["Make long chats scroll smoothly.", "", "1. Cache each row's height by its id.", "2. Drop the entry when the row's text changes."].join("\n");

/** The session pane `w` px wide (null: back to the normal width). */
async function paneWidth(w) {
  await ev(`(() => { const p = ${CARD}.closest(".session-pane"); let s = document.getElementById("reply-meta-narrow");
    if (${w === null}) { s?.remove(); p.removeAttribute("data-meta-narrow"); return true; }
    p.setAttribute("data-meta-narrow", ""); if (!s) { s = document.createElement("style"); s.id = "reply-meta-narrow"; document.head.append(s); }
    s.textContent = ".session-pane[data-meta-narrow]{width:${w}px !important;max-width:${w}px !important;min-width:0 !important;flex:none !important}"; return true; })()`);
  await sleep(400);
  await ev(`(() => { ${FOOTER}.scrollIntoView({ block: "center" }); return true; })()`);
  await sleep(200);
  return ev(`Math.round(${CARD}.closest(".session-pane").getBoundingClientRect().width)`);
}

const measure = () => ev(`(() => { const f = ${FOOTER}, t = f.querySelector('.msg-footer-timing'), time = t.querySelector('time'), c = ${CARD};
  const r = (e) => { const b = e.getBoundingClientRect(); return { t: Math.round(b.top * 10) / 10, b: Math.round(b.bottom * 10) / 10, l: Math.round(b.left * 10) / 10, r: Math.round(b.right * 10) / 10, h: Math.round(b.height * 10) / 10 }; };
  const range = document.createRange(); range.selectNodeContents(time);
  const lines = new Set([...range.getClientRects()].map((q) => Math.round(q.top))).size;
  const parts = [...t.children].map((e) => Math.round(e.getBoundingClientRect().top));
  const all = document.createRange(); all.selectNodeContents(t);
  const textRight = Math.round(Math.max(...[...all.getClientRects()].map((q) => q.right)) * 10) / 10;
  const col = f.parentElement.getBoundingClientRect();
  return { footer: r(f), timing: r(t), time: r(time), card: r(c), timeLines: lines, timingLines: new Set(parts).size, textRight, column: Math.round(col.right * 10) / 10,
    footerHeight: getComputedStyle(f).height, timingWrap: getComputedStyle(t).flexWrap, text: t.textContent }; })()`);

async function capture(name) {
  await paintGround(); await stub();
  const b = await ev(`(() => { const f = ${FOOTER}.getBoundingClientRect(), c = ${CARD}.getBoundingClientRect();
    const all = document.createRange(); all.selectNodeContents(${FOOTER}.querySelector('.msg-footer-timing'));
    const left = Math.min(f.left, c.left), right = Math.max(f.right, c.right, ...[...all.getClientRects()].map((q) => q.right));
    return { x: Math.max(0, left - 16), y: Math.max(0, f.top - 16), width: right - left + 32, height: c.top - f.top + 90 }; })()`);
  const file = path.join(OUT, `${name}.png`);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { scale: 2, ...b } });
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  console.log(`SHOT ${path.basename(file)}`);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
}

const WIDTHS = [null, 640, 560, 520, 480, 440, 400, 380, 360, 340, 320, 300];

try {
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
    "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled", uiSize: 14 }, "ui.sidebarWidth": 280 };
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the reload");
  await emulate();
  await ev(`window.realm.motion.set("off")`);

  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const title = "Atlas lead";
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title, permissionMode: "default" });
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(title)}))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(title)})).click(); return true; })()`);
  await sleep(800);
  await api.call("sessions.send", { id: session.id, text: "Plan how to make long chats scroll smoothly.", attachments: [], mentions: [] });
  await sleep(3000);
  await ev(`(() => { const s = ${STORE}.getState(); const seq = (s.transcripts[${js(session.id)}]?.lastSeq ?? 0) + 1;
    s.applySessionEvent({ sessionId: ${js(session.id)}, seq, ephemeral: false, event: { type: "plan", ts: Date.now(), payload: { planId: "scroll", text: ${js(PLAN)} } } });
    return seq; })()`);
  await until(() => ev(`!!${CARD} && !!${FOOTER}?.querySelector('.msg-footer-timing time')`), 15_000, "the plan card under the answer's footer");
  await ev(`(() => { document.activeElement?.blur(); return true; })()`);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  await sleep(600);

  // The sweep, in light: one row per text size and width.
  await theme("light");
  const wraps = {};
  for (const size of [14, 12, 18]) {
    const meta = await textSize(size);
    for (const w of WIDTHS) {
      const pane = await paneWidth(w);
      const m = await measure();
      if (m.timingLines > 1) wraps[size] = pane;
      const lowest = Math.max(m.footer.b, m.timing.b, m.time.b);
      row(`text ${size} (meta ${meta}px), a ${pane}px pane: the footer, its timing and the time end at or above the plan card's top, the time is on one line, and no word of the timing runs past the column`,
        lowest <= m.card.t + 0.5 && m.timeLines === 1 && m.textRight <= m.column + 0.5, { gap: Math.round((m.card.t - lowest) * 10) / 10, ...m });
    }
  }

  for (const t of ["light", "rosepine"]) {
    await theme(t);
    for (const size of [14, 18]) {
      await textSize(size);
      const pane = await paneWidth(wraps[size] ?? 340);
      await capture(`${TAG}-${THEMES[t][0]}-${THEMES[t][1]}-${size}-${pane}`);
    }
  }
  await paneWidth(null);
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  process.exit();
}
