/**
 * Live check for the send button's disabled look on every prompter that draws one.
 *
 *   pnpm build && node apps/desktop/scripts/send-disabled-live.mjs
 *
 * The built app on a scratch home with the scripted agent. Each surface is read empty, with only
 * spaces, and with text: whether the button is disabled, the fill and ink it computes to, and the
 * same under a hovering pointer, which must change nothing while it is off. The surfaces are the
 * onboarding prompter (and its install state), the lifted prompter in an empty session, the docked
 * prompter during a turn (Stop stays lit), the sub-agent viewer's foot and the quick chat card. Then
 * the first typed character is stepped through its transition, and the same edit is read under
 * reduced motion, where it lands at once. Shot in One light and Rosé Pine. LIVE_TAG=before runs it on
 * a build without the fix: its rows are logged but do not fail the run.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-send-disabled-live");
const TAG = process.env.LIVE_TAG ?? "after";
const BEFORE = TAG === "before";
fs.mkdirSync(OUT, { recursive: true });

const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass && !BEFORE) process.exitCode = 1;
  console.log(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, `${TAG}-results.json`), JSON.stringify(rows, null, 2));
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

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-send-disabled-home-"));
const fakeScript = path.join(fakeHome, "fake-script.json");
const HOLD = "Hold the turn open";
fs.writeFileSync(fakeScript, JSON.stringify([{ on: HOLD, emit: [{ kind: "text", paceMs: 1500, text: "Reading the header styles and the theme tokens before changing anything in them." }] }]));

const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "send-disabled", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_STANDS_IN: "claude,codex", REALM_FAKE_SCRIPT: fakeScript },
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
  await sleep(900);
}

/** The visible send button under `scope`, read: its state, and the colours it computes to beside the two tokens they could be. */
const read = (scope) => ev(`(() => {
  const b = [...document.querySelectorAll(${js(scope)} + " .composer-send")].find((e) => e.getBoundingClientRect().width > 0);
  if (!b) return null;
  const probe = (v) => { const p = document.createElement("i"); p.style.background = v; b.parentElement.append(p); const c = getComputedStyle(p).backgroundColor; p.remove(); return c; };
  const cs = getComputedStyle(b);
  return { disabled: b.disabled, state: b.dataset.state ?? null, bg: cs.backgroundColor, ink: cs.color, cursor: cs.cursor, hover: b.matches(":hover"),
    lineStrong: probe("var(--line-strong)"), accent: probe("var(--accent-fill)"), inkTwo: getComputedStyle(document.documentElement).getPropertyValue("--ink-2").trim() };
})()`);

/** A React-controlled field set the way typing sets it. */
const fill = (scope, value) => ev(`(() => {
  const el = [...document.querySelectorAll(${js(scope)} + " textarea, " + ${js(scope)} + " input:not([type])")].find((e) => e.getBoundingClientRect().width > 0);
  if (!el) return false;
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${js(value)});
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return true; })()`);

async function hover(scope) {
  const c = await ev(`(() => { const b = [...document.querySelectorAll(${js(scope)} + " .composer-send")].find((e) => e.getBoundingClientRect().width > 0);
    const r = b.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: H - 4 });
  await sleep(150);
  for (let i = 0; i < 12; i++) {
    await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: c.x - 3 + (i % 4) * 2, y: c.y });
    await sleep(120);
    if (await ev(`[...document.querySelectorAll(${js(scope)} + " .composer-send")].some((e) => e.matches(":hover"))`)) break;
  }
  await sleep(400);
}
const unhover = async () => { await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 4, y: H - 4 }); await sleep(400); };

/** The surface around the button, cropped, in both faces. */
async function crop(scope, name, { hovered = false } = {}) {
  for (const t of ["light", "rosepine"]) {
    await theme(t);
    if (hovered) await hover(scope);
    await paintGround(); await stub();
    const b = await ev(`(() => { const e = [...document.querySelectorAll(${js(scope)})].find((x) => x.getBoundingClientRect().width > 0); const r = e?.getBoundingClientRect();
      return r ? { x: Math.max(0, r.left - 16), y: Math.max(0, r.top - 16), width: Math.min(${W} - Math.max(0, r.left - 16), r.width + 32), height: Math.min(${H} - Math.max(0, r.top - 16), r.height + 32) } : null; })()`);
    const file = path.join(OUT, `${TAG}-${THEMES[t][0]}-${THEMES[t][1]}-${name}.png`);
    if (b) await app.screenshot(file, b);
    await ev(`(() => { document.documentElement.style.background = ""; return true; })()`);
    if (hovered) await unhover();
    console.log(`SHOT ${path.basename(file)}`);
  }
}

const off = (r) => r && r.disabled && r.bg === r.lineStrong && r.bg !== r.accent;
const lit = (r) => r && !r.disabled && r.bg === r.accent;

/** Empty, spaces only and typed, plus a hover over the empty button. */
async function states(scope, name, { hoverable = true } = {}) {
  await fill(scope, "");
  await sleep(400);
  const empty = await read(scope);
  row(`${name}: empty is disabled and drawn as disabled`, off(empty), empty);
  await crop(scope, `${name}-empty`);
  if (hoverable) {
    await hover(scope);
    const over = await read(scope);
    await unhover();
    row(`${name}: a pointer over the disabled button changes nothing (arrow, same fill and ink)`, over?.hover && over.bg === empty.bg && over.ink === empty.ink && over.cursor !== "pointer", { over, empty });
    await crop(scope, `${name}-empty-hover`, { hovered: true });
  }
  await fill(scope, "   ");
  await sleep(400);
  const spaces = await read(scope);
  row(`${name}: spaces only stay disabled and drawn as disabled`, off(spaces), spaces);
  await crop(scope, `${name}-spaces`);
  await fill(scope, "Tighten the header spacing");
  await sleep(500);
  const typed = await read(scope);
  row(`${name}: typed text lights the button`, lit(typed), typed);
  await crop(scope, `${name}-typed`);
  await fill(scope, "");
  await sleep(300);
}

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  await emulate();
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "motion on");

  /* ── Onboarding's first prompter, and its install state ── */
  await setupLiveSpace(page, "Atlas");
  await emulate();
  await sleep(1200);
  const ON = "[data-onboarding-ready] .composer-dock";
  await states(ON, "onboarding");
  const probe = await ev(`${STORE}.getState().agentProbe`);
  const kind = await ev(`(() => { const st = ${STORE}.getState(); return st.sessions[st.onboardingSessionId]?.agentKind ?? "claude"; })()`);
  await ev(`(() => { const st = ${STORE}; st.setState({ agentProbe: st.getState().agentProbe.map((p) => p.kind === ${js(kind)} ? { ...p, available: false, reason: null } : p) }); return true; })()`);
  await until(() => ev(`!!document.querySelector("[data-onboarding-ready] .install-card, [data-onboarding-ready] [class*=install]")`), 8_000, "the install state").catch(() => {});
  await fill(ON, "Tighten the header spacing");
  await sleep(500);
  const install = await read(ON);
  row("onboarding install state: disabled even with text, and drawn as disabled", off(install), install);
  await crop("[data-onboarding-ready] .composer-position", "onboarding-install");
  await fill(ON, "");
  await ev(`(() => { ${STORE}.setState({ agentProbe: ${js(probe)} }); return true; })()`);
  await sleep(600);

  /* His look: the keys boot reads need a reload, which the app takes only once it is set up. */
  const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
    "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.fonts": { ui: "system", uiWeight: "medium", code: "bundled" }, "ui.sidebarWidth": 280,
    "ui.caret": { shape: "line", animation: "expand", glide: true, colour: "accent" } };
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the reload");
  await emulate();
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "motion on");

  /* ── The lifted prompter in an empty session ── */
  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  const open = async (title) => {
    const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "claude", model: "claude-opus-5-5", title, permissionMode: "default" });
    await until(() => ev(`[...document.querySelectorAll('.item-list .item-row')].some((b) => b.textContent.includes(${js(title)}))`), 20_000, "the session's row");
    await ev(`(() => { [...document.querySelectorAll('.item-list .item-row')].find((b) => b.textContent.includes(${js(title)})).click(); return true; })()`);
    await sleep(1200);
    return session;
  };
  const lifted = await open("Header spacing");
  const LIFT = '.composer-dock[data-layout="lifted"]';
  await until(() => ev(`[...document.querySelectorAll(${js(LIFT)})].some((e) => e.getBoundingClientRect().width > 0)`), 10_000, "the lifted prompter");
  const which = await ev(`(() => { const b = [...document.querySelectorAll(${js(LIFT + " .composer-send")})].find((e) => e.getBoundingClientRect().width > 0);
    const sheet = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch { return []; } });
    return sheet.filter((r) => r.selectorText && r.style?.background && b.matches(r.selectorText)).map((r) => r.selectorText + " { background: " + r.style.background + " }"); })()`);
  console.log("RULES matching the empty lifted send button:", JSON.stringify(which, null, 1));
  row("lifted: the rules that match the empty button (read, not judged)", true, which);
  await states(LIFT, "lifted");

  /* A picture the agent takes is something to send, with no words or with spaces only. */
  await ev(`(() => { ${STORE}.setState({ pendingAttachments: { [${js(lifted.id)}]: [{ path: "/tmp/header.png", mime: "image/png", name: "header.png", size: 1 }] } }); return true; })()`);
  for (const [label, text] of [["no text", ""], ["spaces only", "   "]]) {
    await fill(LIFT, text);
    await sleep(500);
    const withFile = await read(LIFT);
    row(`lifted: a picture with ${label} lights the button`, lit(withFile), withFile);
  }
  await crop(LIFT, "lifted-attachment");
  await fill(LIFT, "");
  await ev(`(() => { ${STORE}.setState({ pendingAttachments: {} }); return true; })()`);
  await sleep(400);

  /* ── The first character: the change eases in, stepped through its transition ── */
  await theme("rosepine");
  await ev(`(() => { [...document.querySelectorAll(${js(LIFT + " textarea")})].find((e) => e.getBoundingClientRect().width > 0).focus(); return true; })()`);
  await page.send("Input.insertText", { text: "T" });
  await ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))`);
  const steps = [];
  const btnBox = await ev(`(() => { const r = [...document.querySelectorAll(${js(LIFT + " .composer-send")})].find((e) => e.getBoundingClientRect().width > 0).getBoundingClientRect(); return { x: r.x - 60, y: r.y - 20, width: r.width + 80, height: r.height + 40 }; })()`);
  fs.mkdirSync(path.join(OUT, `${TAG}-strip`), { recursive: true });
  await paintGround();
  for (const [i, t] of [0, 20, 40, 60, 80, 100, 120, 160, 200].entries()) {
    const bg = await ev(`(() => { const b = [...document.querySelectorAll(${js(LIFT + " .composer-send")})].find((e) => e.getBoundingClientRect().width > 0);
      const a = b.getAnimations(); for (const x of a) { x.pause(); x.currentTime = ${t}; }
      return { t: ${t}, transitions: a.map((x) => x.transitionProperty ?? x.animationName), bg: getComputedStyle(b).backgroundColor }; })()`);
    steps.push(bg);
    await app.screenshot(path.join(OUT, `${TAG}-strip`, `f${String(i).padStart(3, "0")}.png`), btnBox);
  }
  await ev(`(() => { document.getAnimations().forEach((a) => a.finish()); document.documentElement.style.background = ""; return true; })()`);
  row("the first character eases the fill in (a background transition runs and passes through values between)", steps[0].transitions.includes("background-color") && new Set(steps.map((s) => s.bg)).size >= 3, steps);

  /* Reduced motion: the same edit lands at once. */
  await fill(LIFT, "");
  await sleep(500);
  await ev(`window.realm.motion.set("on")`);
  await until(() => ev(`matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "reduced motion");
  await ev(`(() => { [...document.querySelectorAll(${js(LIFT + " textarea")})].find((e) => e.getBoundingClientRect().width > 0).focus(); return true; })()`);
  await page.send("Input.insertText", { text: "T" });
  const reduced = await ev(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => { const b = [...document.querySelectorAll(${js(LIFT + " .composer-send")})].find((e) => e.getBoundingClientRect().width > 0);
    r({ running: b.getAnimations().length, bg: getComputedStyle(b).backgroundColor }); })))`);
  const settled = await read(LIFT);
  row("reduced motion: the fill lands on the next frame with no transition", reduced.running === 0 && reduced.bg === settled.bg && lit(settled), { reduced, settled });
  await ev(`window.realm.motion.set("off")`);
  await until(() => ev(`!matchMedia("(prefers-reduced-motion: reduce)").matches`), 10_000, "motion back on");
  await fill(LIFT, "");

  /* ── During a turn: Stop stays fully lit ── */
  await api.call("sessions.send", { id: lifted.id, text: HOLD, attachments: [], mentions: [] });
  await until(() => ev(`!!document.querySelector('.composer-send[data-state="stop"]')`), 15_000, "the turn running");
  await sleep(600);
  const stop = await ev(`(() => { const b = document.querySelector('.composer-send[data-state="stop"]'); const cs = getComputedStyle(b);
    const probe = (v) => { const p = document.createElement("i"); p.style.color = v; b.parentElement.append(p); const c = getComputedStyle(p).color; p.remove(); return c; };
    return { disabled: b.disabled, bg: cs.backgroundColor, ink: cs.color, wantBg: probe("var(--ink)"), opacity: cs.opacity }; })()`);
  row("running: Stop is enabled and fully lit (ink fill, opacity 1)", !stop.disabled && stop.bg === stop.wantBg && stop.opacity === "1", stop);
  await crop(".composer-dock", "running-stop");
  await api.call("sessions.interrupt", { id: lifted.id }).catch(() => {});
  await until(async () => (await api.call("sessions.get", { id: lifted.id }))?.status !== "running", 20_000, "the turn over").catch(() => {});
  await sleep(800);

  /* ── The sub-agent viewer's foot ── */
  const lead = await open("Theme work");
  await api.call("sessions.send", { id: lead.id, text: "Orchestrate the theme work.", attachments: [], mentions: [] });
  await until(async () => (await api.call("delegation.children", { sessionId: lead.id })).children.length >= 1, 30_000, "children");
  await until(() => ev(`document.querySelectorAll('.transcript .delegation-line .tool-row').length >= 1`), 15_000, "a delegation line");
  await ev(`(() => { document.querySelector('.transcript .delegation-line .tool-row').click(); return true; })()`);
  const foot = await until(() => ev(`!!document.querySelector('.subagent-view-foot .composer-send')`), 10_000, "the viewer's foot").catch(() => false);
  if (foot) await states(".subagent-view-foot", "subagent-viewer");
  else row("subagent viewer: the foot with a send button opened", false, null);
  await until(async () => (await api.call("sessions.get", { id: lead.id }))?.status !== "running", 60_000, "lead turn over").catch(() => {});
  await ev(`(() => { document.querySelector('.subagent-view')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; })()`);
  await sleep(500);

  /* ── Quick chat, the compact prompter ── */
  await ev(`${STORE}.getState().openQuickChat()`);
  await until(() => ev(`!!document.querySelector('.quick-chat .composer-send')`), 20_000, "quick chat");
  await sleep(800);
  await states(".quick-chat", "quick-chat-compact");
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, `${TAG}-failure.png`)).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
