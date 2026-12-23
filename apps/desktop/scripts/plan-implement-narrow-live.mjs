/**
 * Live check for the plan card's head in a narrow chat (#1287).
 *
 *   pnpm build && node apps/desktop/scripts/plan-implement-narrow-live.mjs
 *
 * The built app, hidden, on a scratch HOME and REALM_HOME, with the scripted agent standing in for
 * every engine. One session is opened and a plan is written into its log the way the server's `plan`
 * event leaves it. The chat is narrowed by setting the width of the session pane that holds the card
 * (finished-card-live's style tag, scoped to that pane), corrected until the plan head measures the
 * width wanted.
 *
 * At text sizes 14, 12 and 18 (Realm's own setting, `ui.fonts.uiSize`, not zoom):
 *   - each container threshold, `calc(152px + 10em)` and `calc(148px + 3em)` of the head, read at
 *     the head's own font size: 2px wider the state is the wider one, 2px narrower it flips (the
 *     words visually hidden, then the "Plan" title gone)
 *   - a plan card about 276px wide, under the pointer: the actions show, every one of them sits
 *     inside the card, Implement with is a square glyph one button tall, and its accessible name is
 *     still "Implement with…"; keyboard focus shows them too
 *   - the normal chat width: the words visible on one line, the title shown, the actions on one row
 * Shots of the head with the actions shown, at about 276px and at the normal width, in One light and
 * Rosé Pine dark at text size 14, and one at 18 narrow; at about 276px also with the pointer on
 * Implement with and on Expand, whose tiles (corner, fill, ink) a row compares. The shots are taken
 * before the rows, so the same script on the merge base takes the before shots. Names are stubbed.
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

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-plan-implement-narrow-live");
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

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-plan-narrow-home-"));
const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "plan-narrow", inspect: true, timeoutMs: 60_000,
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
const HEAD = `${CARD}.querySelector('.plan-head')`;
const fontSize = () => ev(`parseFloat(getComputedStyle(${HEAD}).fontSize)`);

/** Realm's text size setting; the head's font follows it, which is what the em thresholds read. */
async function textSize(size) {
  // ui.fonts is not one of the settings an open window follows, so set it through the window's store.
  await ev(`(async () => { await ${STORE}.getState().setFonts({ uiSize: ${size} }); return true; })()`);
  for (let i = 0; i < 25 && (await fontSize()) !== size; i++) await sleep(200);
  await sleep(400);
  return fontSize();
}

const PLAN = ["Make long chats scroll smoothly.", "", "1. Cache each row's height by its id.", "2. Drop the entry when the row's text changes.", "3. Measure a 2,000-message chat before and after."].join("\n");
let lead;
async function appendPlan() {
  await ev(`(() => { const s = ${STORE}.getState(); const seq = (s.transcripts[${js(lead)}]?.lastSeq ?? 0) + 1;
    s.applySessionEvent({ sessionId: ${js(lead)}, seq, ephemeral: false, event: { type: "plan", ts: Date.now(), payload: { planId: "scroll", text: ${js(PLAN)} } } });
    return seq; })()`);
}

/** Narrows the chat until the plan head is `target` px wide (null: back to the normal width). Warm
 *  panes stay mounted and hidden, so the pane narrowed is the one holding the card, marked by an
 *  attribute the style tag selects. */
async function headWidth(target) {
  if (target === null) {
    await ev(`(() => { document.getElementById("plan-narrow")?.remove(); ${CARD}.closest(".session-pane").removeAttribute("data-plan-narrow"); return true; })()`);
    await sleep(400);
    return ev(`${HEAD}.getBoundingClientRect().width`);
  }
  await ev(`(() => { ${CARD}.closest(".session-pane").setAttribute("data-plan-narrow", ""); return true; })()`);
  let pane = await ev(`${CARD}.closest(".session-pane").getBoundingClientRect().width`);
  let got = await ev(`${HEAD}.getBoundingClientRect().width`);
  for (let i = 0; i < 8 && Math.abs(got - target) > 0.25; i++) {
    pane += target - got;
    await ev(`(() => { let s = document.getElementById("plan-narrow"); if (!s) { s = document.createElement("style"); s.id = "plan-narrow"; document.head.append(s); }
      s.textContent = ".session-pane[data-plan-narrow]{width:${pane}px !important;max-width:${pane}px !important;min-width:0 !important;flex:none !important}"; return true; })()`);
    await sleep(300);
    got = await ev(`${HEAD}.getBoundingClientRect().width`);
  }
  return got;
}

const state = () => ev(`(() => { const c = ${CARD}, hd = ${HEAD}, label = c.querySelector(".plan-implement-label"), title = c.querySelector(".plan-title"),
    btn = c.querySelector(".plan-implement-with"), acts = c.querySelector(".plan-actions");
  const r = (e) => { const b = e.getBoundingClientRect(); return { l: Math.round(b.left * 10) / 10, t: Math.round(b.top * 10) / 10, r: Math.round(b.right * 10) / 10, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 }; };
  const cs = getComputedStyle(c);
  return {
    head: Math.round(hd.getBoundingClientRect().width * 10) / 10, card: r(c), inner: Math.round((c.getBoundingClientRect().right - parseFloat(cs.paddingRight)) * 10) / 10,
    labelHidden: !!label && getComputedStyle(label).position === "absolute" && label.getBoundingClientRect().width <= 1,
    titleShown: getComputedStyle(title).display !== "none",
    btn: r(btn), buttons: [...acts.querySelectorAll("button")].map(r), opacity: getComputedStyle(acts).opacity,
  }; })()`);

async function axName(selector) {
  const { root } = await page.send("DOM.getDocument", { depth: -1 });
  const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector });
  const { nodes } = await page.send("Accessibility.getPartialAXTree", { nodeId, fetchRelatives: false });
  return nodes.find((n) => !n.ignored)?.name?.value ?? null;
}

/** A real pointer over the card: a capture clears a forced :hover. */
async function hover(on) {
  if (!on) { await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 }); await sleep(300); return; }
  await ev(`(() => { document.activeElement?.blur(); ${CARD}.scrollIntoView({ block: "center" }); return true; })()`);
  await sleep(300);
  const at = await ev(`(() => { const r = ${CARD}.getBoundingClientRect(); return { x: r.left + 20, y: r.top + r.height / 2 }; })()`);
  for (let i = 0; i < 6 && !(await ev(`${CARD}.matches(":hover")`)); i++) {
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x + (i % 2), y: at.y });
    await sleep(250);
  }
  await sleep(300);
}

async function shoot(name) {
  await hover(true);
  await paintGround(); await stub();
  await capture(name);
  await hover(false);
}

/** The card's head and anything of it that spills past the card's right edge, which a build without
 *  the narrow rules does (the before shot). */
async function capture(name) {
  const b = await ev(`(() => { const c = ${CARD}.getBoundingClientRect(), h = ${HEAD}.getBoundingClientRect();
    const right = Math.max(c.right, ...[...${CARD}.querySelectorAll(".plan-actions button")].map((e) => e.getBoundingClientRect().right));
    return { x: Math.max(0, c.left - 16), y: Math.max(0, c.top - 16), width: right - c.left + 32, height: h.bottom - c.top + 48 }; })()`);
  const file = path.join(OUT, `${name}.png`);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { scale: 2, ...b } });
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  console.log(`SHOT ${path.basename(file)}`);
  await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
}

const TILE = (sel) => `(() => { const e = ${CARD}.querySelector(${js(sel)}), cs = getComputedStyle(e), b = e.getBoundingClientRect();
  return { hover: e.matches(":hover"), radius: cs.borderTopLeftRadius, corner: cs.getPropertyValue("corner-top-left-shape") || cs.getPropertyValue("corner-shape"),
    fill: cs.backgroundColor, ink: cs.color, w: Math.round(b.width * 10) / 10, h: Math.round(b.height * 10) / 10 }; })()`;

/** The pointer on one of the head's buttons: a real move there, and :hover forced on the button and
 *  the card as well, since a capture drops the pointer's hover. Cleared with the same node ids. */
async function pointerOn(sel, name) {
  await ev(`(() => { document.activeElement?.blur(); ${CARD}.scrollIntoView({ block: "center" }); return true; })()`);
  await sleep(300);
  const rest = await ev(TILE(sel));
  const at = await ev(`(() => { const r = ${CARD}.querySelector(${js(sel)}).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  const { root } = await page.send("DOM.getDocument", { depth: -1 });
  const forced = [];
  for (const q of [".session-pane .plan-card", `.session-pane .plan-card ${sel}`]) {
    const { nodeId } = await page.send("DOM.querySelector", { nodeId: root.nodeId, selector: q });
    await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: ["hover"] });
    forced.push(nodeId);
  }
  await sleep(500);
  const hovered = await ev(TILE(sel));
  if (name) { await paintGround(); await stub(); await capture(name); }
  for (const nodeId of forced) await page.send("CSS.forcePseudoState", { nodeId, forcedPseudoClasses: [] });
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 5, y: 5 });
  await sleep(400);
  return { rest, hovered };
}

const CARD_PAD = 14;
const NARROW_CARD = 276;

async function rowsAt(size) {
  const em = await textSize(size);
  const words = 152 + 10 * em, title = 148 + 3 * em;
  // The thresholds, either side, in the head's own em.
  for (const [at, want] of [
    [words + 2, { labelHidden: false, titleShown: true }],
    [words - 2, { labelHidden: true, titleShown: true }],
    [title + 2, { labelHidden: true, titleShown: true }],
    [title - 2, { labelHidden: true, titleShown: false }],
  ]) {
    await headWidth(at);
    const s = await state();
    row(`text ${size} (head font ${em}px): a ${at}px head ${want.labelHidden ? "hides" : "shows"} the words and ${want.titleShown ? "shows" : "drops"} "Plan"`,
      s.labelHidden === want.labelHidden && s.titleShown === want.titleShown && Math.abs(s.head - at) <= 0.5, { thresholds: { words, title }, ...s });
  }

  // A card about 276px wide, the actions shown by the pointer and then by keyboard focus.
  await headWidth(NARROW_CARD - 2 * CARD_PAD);
  await hover(true);
  const s = await state();
  const name = await axName(".session-pane .plan-card .plan-implement-with");
  const inside = s.buttons.every((b) => b.r <= s.card.r + 0.5);
  const square = Math.abs(s.btn.w - s.btn.h) <= 1 && s.btn.h <= 28.5;
  row(`text ${size}: at a ${s.card.w}px card, under the pointer, every action sits inside the card and Implement with is a square glyph named "Implement with…"`,
    s.opacity === "1" && inside && square && s.labelHidden && name === "Implement with…", { name, ...s });
  await hover(false);
  await ev(`(() => { ${CARD}.querySelector(".plan-implement-with").focus(); return true; })()`);
  await sleep(300);
  const f = await state();
  row(`text ${size}: at a ${f.card.w}px card, keyboard focus shows the actions inside the card`,
    f.opacity === "1" && f.buttons.every((b) => b.r <= f.card.r + 0.5), f);
  await ev(`(() => { document.activeElement?.blur(); return true; })()`);

  // The normal width: nothing changed.
  await headWidth(null);
  await hover(true);
  const n = await state();
  const oneRow = n.buttons.every((b) => Math.abs(b.t - n.buttons[0].t) <= 0.5);
  row(`text ${size}: at the normal width (${n.card.w}px card) the words show on one line, "Plan" shows, the actions sit on one row`,
    !n.labelHidden && n.titleShown && oneRow && n.btn.h <= 28.5 && n.buttons.every((b) => b.r <= n.card.r + 0.5), n);
  await hover(false);
}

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
  await page.send("DOM.enable"); await page.send("CSS.enable"); await page.send("Accessibility.enable");
  await ev(`window.realm.motion.set("off")`);

  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const title = "Atlas lead";
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title, permissionMode: "default" });
  lead = session.id;
  await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(title)}))`), 20_000, "the session's row");
  await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(title)})).click(); return true; })()`);
  await sleep(800);
  await api.call("sessions.send", { id: lead, text: "Plan how to make long chats scroll smoothly.", attachments: [], mentions: [] });
  await sleep(3000);
  await appendPlan();
  await until(() => ev(`!!${CARD}?.querySelector(".plan-implement-with")`), 10_000, "the plan card's Implement with");
  await sleep(600);

  // The shots come before the rows, so a build without the narrow rules (the merge base, for the
  // before shot) still takes them: there the rows fail, and the picture is what is wanted.
  await textSize(14);
  for (const t of ["light", "rosepine"]) {
    await theme(t);
    const tag = `${THEMES[t][0]}-${THEMES[t][1]}`;
    await headWidth(NARROW_CARD - 2 * CARD_PAD);
    await shoot(`${tag}-14-narrow`);
    // The square Implement under the pointer, and a neighbour under it for comparison: one tile.
    const implement = await pointerOn(".plan-implement-with", `${tag}-14-narrow-hover-implement`);
    const expand = await pointerOn('[aria-label="Expand plan"]', `${tag}-14-narrow-hover-expand`);
    const same = (k) => implement.hovered[k] === expand.hovered[k];
    row(`${tag}: at a ${NARROW_CARD}px card the square Implement with is its neighbours' tile, at rest and under the pointer (corner, fill, and an ink that holds)`,
      implement.hovered.hover && expand.hovered.hover && same("radius") && same("corner") && same("fill") && same("w") && same("h")
        && implement.hovered.ink === implement.rest.ink && expand.hovered.ink === expand.rest.ink && implement.rest.ink === expand.rest.ink,
      { implement, expand });
    await headWidth(null);
    await shoot(`${tag}-14-normal`);
  }
  await theme("light");
  for (const size of [14, 12, 18]) await rowsAt(size);

  await textSize(18);
  await headWidth(NARROW_CARD - 2 * CARD_PAD);
  await shoot("light-one-18-narrow");
  await headWidth(null);
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
  process.exit();
}
