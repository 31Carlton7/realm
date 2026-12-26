/**
 * Live check that a person can give a sub-agent its lead's access in one click, and nothing more
 * (run with: pnpm build && LIVE_OUT=<folder> node apps/desktop/scripts/subagent-access-live.mjs).
 *
 * Boots the BUILT app quietly on a scratch home (`launchLiveApp`) with the scripted fake engine. A
 * fake lead in Full access starts four fake sub-agents in Ask each time through Realm's real
 * `agent_start`, each pinned to `agentKind: "fake"`, and each asks before every one of its three
 * commands. Nothing is billed: the run stops the moment a session that is not the fake engine is at
 * work, and the first-run Ready draft is never sent. Clicks are CDP input events. Then:
 *
 *   - the front approval card of a sub-agent offers its lead's access, inside a `data-no-agent`
 *     region, with a target for this sub-agent and one for all four;
 *   - an agent-driven call (`drivenBy`) is refused by the server and changes nothing;
 *   - "This sub-agent" raises the front one to Full access, answers its card, and it finishes with no
 *     second card;
 *   - in the lead's Agents tab, the sub-agent viewer's permission chip lists the rungs up to Full
 *     access; picking Full access raises that one, answers its open card, and it finishes;
 *   - "All 2 of <lead>'s" on the next card raises the last two, and every card is gone;
 *   - no sub-agent ever went above its lead, and each asked exactly once;
 *   - a second lead's only sub-agent gets one target, "Give this sub-agent Full access", which raises it.
 *
 * Saves the card (two targets, and one), the viewer's chip and its menu, dark and light, and a report (results.json,
 * run.log) to LIVE_OUT (default: a temp folder).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "realm-subagent-access-live-"));
fs.mkdirSync(OUT, { recursive: true });
const log = [];
const say = (line) => { log.push(`${new Date().toISOString()} ${line}`); console.log(line); fs.writeFileSync(path.join(OUT, "run.log"), log.join("\n") + "\n"); };
const rows = [];
const row = (name, pass, observed) => {
  rows.push({ name, pass, observed });
  if (!pass) process.exitCode = 1;
  say(`${pass ? "PASS" : "FAIL"} ${name} ${JSON.stringify(observed)}`);
  fs.writeFileSync(path.join(OUT, "results.json"), JSON.stringify(rows, null, 2));
};

const TASKS = ["Check the parser", "Check the docs", "Check the lint", "Check the build"];
const asks = (command) => ({ kind: "tool", name: "Bash", needsPermission: true, input: { command }, result: "ok" });
const SCRIPT = [
  { on: "SA lead", emit: [
    ...TASKS.map((title, i) => ({ kind: "call", tool: "realm-agent__agent_start",
      input: { title, goal: `SA child ${i}`, constraints: { agentKind: "fake", permissionMode: "default" } } })),
    { kind: "text", text: "Started four sub-agents." },
  ] },
  ...TASKS.map((_, i) => ({ on: `SA child ${i}`, emit: [asks(`pnpm test --shard ${i}`), asks(`pnpm lint --shard ${i}`), asks(`pnpm build --shard ${i}`), { kind: "text", text: `FINAL ${i}` }] })),
  // A second lead with a single sub-agent: its card says the one-target line.
  { on: "SB lead", emit: [
    { kind: "call", tool: "realm-agent__agent_start", input: { title: "Check the types", goal: "SB child", constraints: { agentKind: "fake", permissionMode: "default" } } },
    { kind: "text", text: "Started one sub-agent." },
  ] },
  { on: "SB child", emit: [asks("pnpm typecheck"), asks("pnpm typecheck --strict"), { kind: "text", text: "FINAL SB" }] },
];

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    /** The whole reply, refusals included: the refusal is what one step checks. */
    raw: (method, params) => new Promise((res) => { const i = String(++id); pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); }),
    call(method, params) { return this.raw(method, params).then((msg) => { if (!msg.ok) throw new Error(`${method}: ${msg.error?.message}`); return msg.result; }); },
    close: () => ws.close(),
  };
}

const FIND_STORE = `(() => {
  if (window.__liveStore) return true;
  const root = document.getElementById("root");
  const k = root && Object.keys(root).find((x) => x.startsWith("__reactContainer$"));
  if (!k) return false;
  const stack = [root[k]];
  for (let n = 0; stack.length && n < 400000; n++) {
    const f = stack.pop();
    const v = f && f.memoizedProps && f.memoizedProps.value;
    if (v && typeof v.getState === "function" && typeof v.getState().applySessionStatus === "function") { window.__liveStore = v; return true; }
    if (f && f.sibling) stack.push(f.sibling);
    if (f && f.child) stack.push(f.child);
  }
  return false; })()`;

/** The front approval card and its raise line, as drawn. Not the blank peeks drawn behind it (`.behind`),
 *  which come first in the stack and carry no answers. */
const FRONT = `(() => {
  const card = document.querySelector('section.ap .ap-front > .ap-card:not([data-leaving]):not(.behind)');
  if (!card) return null;
  const r = card.getBoundingClientRect(), line = card.querySelector('.raise-to-lead');
  const box = (el) => { const b = el.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: Math.round(b.width), right: Math.round(b.right) }; };
  return { label: card.getAttribute('aria-label'), clip: { x: Math.floor(r.x) - 24, y: Math.floor(r.y) - 24, width: Math.ceil(r.width) + 48, height: Math.ceil(r.height) + 48 },
    cardRight: Math.round(r.right),
    line: line ? { text: line.textContent, guarded: !!line.closest('[data-no-agent]'),
      buttons: [...line.querySelectorAll('button')].map((b) => ({ text: b.textContent, name: b.getAttribute('aria-label') ?? b.textContent, title: b.title, ...box(b) })) } : null };
})()`;

const scriptFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "realm-subagent-access-script-")), "script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const httpPort = await freePort();
// Served over http so the paint worklet draws the squircles the screenshots are judged by.
const web = spawn("python3", ["-m", "http.server", String(httpPort), "--bind", "127.0.0.1"], { cwd: path.join(desktopRoot, "out/renderer"), stdio: "ignore" });
process.on("exit", () => { web.kill(); fs.rmSync(path.dirname(scriptFile), { recursive: true, force: true }); });
const rendererUrl = `http://127.0.0.1:${httpPort}/index.html`;
await until(async () => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");
// In-app menus, so the chip's menu is DOM a click can reach.
const app = await launchLiveApp({ name: "subagent-access", rendererUrl, env: { REALM_FAKE_SCRIPT: scriptFile, REALM_HTML_MENUS: "1" } });
const page = app.page;
say(`scratch home ${app.home}; out ${OUT}`);

const mouse = (type, p) => page.send("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: type === "mouseMoved" ? "none" : "left", buttons: type === "mousePressed" ? 1 : 0, clickCount: type === "mouseMoved" ? 0 : 1 });
const click = async (p) => { await mouse("mouseMoved", p); await sleep(60); await mouse("mousePressed", p); await mouse("mouseReleased", p); await sleep(150); };
/** Press the front card's raise target `index`. The pointer arriving fans the stack, which moves the
 *  cards, so it rests there first and presses where the target is drawn once the stack has settled. */
const pressTarget = async (index) => {
  await mouse("mouseMoved", (await page.eval(FRONT)).line.buttons[index]);
  await sleep(700);
  await click((await page.eval(FRONT)).line.buttons[index]);
};
const theme = (pref) => page.eval(`window.__liveStore.getState().setThemePref(${JSON.stringify(pref)}).then(() => true)`);
const anonymous = (on) => page.eval(`(() => { let s = document.getElementById('live-anon'); if (!s) { s = document.createElement('style'); s.id = 'live-anon';
  s.textContent = '.hero-greeting { visibility: hidden !important; }'; document.head.append(s); } s.disabled = !${on}; return true; })()`);
const shot = async (name, clip) => {
  await sleep(600);
  await anonymous(true);
  const ground = await page.eval(`(() => { const c = document.createElement('canvas').getContext('2d'); c.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--page').trim();
    c.fillRect(0, 0, 1, 1); const [r, g, b] = c.getImageData(0, 0, 1, 1).data; return { r, g, b, a: 1 }; })()`);
  await page.send("Emulation.setDefaultBackgroundColorOverride", { color: ground });
  await page.eval(`document.documentElement.style.background = 'var(--page)'`);
  const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
  await page.eval(`document.documentElement.style.background = ''`);
  await anonymous(false);
  const file = path.join(OUT, `${name}.png`);
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  say(`saved ${file}`);
};
const W = 1280, H = 800;

const realEngine = () => page.eval(`(() => { const st = window.__liveStore?.getState(); if (!st) return [];
  const rows = { ...st.allSessions, ...st.sessions };
  return Object.entries(st.sessionStatus).filter(([id, s]) => (s === "running" || s === "waiting_permission") && rows[id] && rows[id].agentKind !== "fake").map(([id]) => [id, rows[id].agentKind]); })()`);
const guard = async (when) => {
  const real = await realEngine();
  if (real.length) { row(`no real engine ran (${when})`, false, real); throw new Error(`a real engine is at work: ${JSON.stringify(real)}`); }
};

try {
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await setupLiveSpace(page, "Realm");
  await until(async () => page.eval(FIND_STORE), 10_000, "the renderer's store");
  // Where each press went, for the report when one does nothing.
  await page.eval(`(() => { window.__presses = []; for (const t of ["pointerdown", "pointerup", "click"]) document.addEventListener(t, (e) => {
    const el = e.target; window.__presses.push({ t, at: Math.round(performance.now()), el: el?.tagName + "." + (el?.className?.baseVal ?? el?.className ?? ""), text: (el?.textContent ?? "").slice(0, 30), detail: e.detail });
  }, { capture: true });
    // And every change of the front card, which a press that does nothing would follow.
    let last = null; window.__liveStore.subscribe((st) => { const id = st.approvalFront?.requestId ?? null;
      if (id !== last) { last = id; window.__presses.push({ t: "front", at: Math.round(performance.now()), id }); } });
    return true; })()`);
  // Out of first run's Ready screen without sending its draft, which goes to the real Claude.
  await page.eval(`(() => { window.__liveStore.setState({ onboardingSessionId: null }); return true; })()`);
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  await api.call("settings.set", { key: "notifications.sound", value: false });
  const realm = (await api.call("spaces.list", {}))[0];
  const lead = (await api.call("sessions.create", { spaceId: realm.id, agentKind: "fake", title: "Ship the release", permissionMode: "bypassPermissions" })).session;
  row("the lead is a fake session in Full access", lead.agentKind === "fake" && lead.permissionMode === "bypassPermissions", { kind: lead.agentKind, mode: lead.permissionMode });
  await page.eval(`window.__liveStore.getState().revealSession(${JSON.stringify(lead.id)}, ${JSON.stringify(realm.id)}).then(() => true)`);
  await api.call("sessions.send", { id: lead.id, text: "SA lead", attachments: [] });

  const children = async () => (await api.call("sessions.list", { spaceId: realm.id })).filter((s) => s.dispatchedBy?.sessionId === lead.id);
  const kids = await until(async () => { const k = await children(); return k.length === 4 && k.every((c) => c.status === "waiting_permission") ? k : null; }, 40_000, "four waiting sub-agents");
  await guard("after the fan-out");
  row("four sub-agents, every one fake and in Ask each time, each waiting on a card",
    kids.every((c) => c.agentKind === "fake" && c.permissionMode === "default"), kids.map((c) => [c.title, c.agentKind, c.permissionMode, c.status]));

  // The window learns of the last sub-agent a moment after the server lists it, so the group count
  // can read one short for a frame or two before it settles on all four.
  const front = await until(async () => { const f = await page.eval(FRONT); return f?.line?.buttons.length === 2 && /^All 4 /.test(f.line.buttons[1].text) ? f : null; }, 20_000, "the front card's raise line, counting all four");
  row("the front card offers this sub-agent and all four, inside a data-no-agent region",
    front.line.guarded && front.line.buttons[0].text === "This sub-agent" && front.line.buttons[1].text === "All 4 of its lead’s"
      && front.line.buttons[1].name === "Give all 4 of Ship the release's sub-agents Full access" && front.line.text.startsWith("Give Full access to"), front.line);
  row("the raise line ends on the card's right edge with the answers above it, and fits inside the card",
    front.line.buttons.every((b) => b.right <= front.cardRight) , { cardRight: front.cardRight, buttons: front.line.buttons.map((b) => b.right) });
  await page.eval(`document.activeElement?.blur()`);
  for (const pref of ["dark", "light"]) { await theme(pref); await shot(`card-${pref}`, (await page.eval(FRONT)).clip); }
  await theme("dark");

  // The server's own check, whatever the page does: a call stamped as an agent's act is refused.
  const front0 = await page.eval(`window.__liveStore.getState().approvalFront`);
  const driven = await api.raw("delegation.raiseToLead", { ids: [front0.sessionId], to: "bypassPermissions", allow: { sessionId: front0.sessionId, requestId: front0.requestId }, drivenBy: lead.id });
  const after = (await children()).find((c) => c.id === front0.sessionId);
  row("an agent-driven raise is refused and changes nothing", !driven.ok && driven.error?.code === "FORBIDDEN" && after.permissionMode === "default" && after.status === "waiting_permission",
    { error: driven.error, mode: after.permissionMode, status: after.status });

  // 1. The card's own target: the front sub-agent alone.
  await sleep(400); // past the card's arming window: a click in its first moments is held
  // Read the front card and the sub-agent it belongs to together: the stack may have moved on.
  const pick = await until(async () => {
    const f = await page.eval(FRONT); const id = await page.eval(`window.__liveStore.getState().approvalFront?.sessionId ?? null`);
    return f?.line?.buttons.length === 2 && id ? { f, id } : null; }, 10_000, "the raise line before the click");
  const one = pick.id;
  await pressTarget(0);
  const raised = await until(async () => { const c = (await children()).find((k) => k.id === one); return c.permissionMode === "bypassPermissions" ? c : null; }, 10_000, "the front sub-agent raised");
  const others = (await children()).filter((c) => c.id !== one);
  row("'This sub-agent' raised only that one, to its lead's Full access", raised.permissionMode === "bypassPermissions" && others.every((c) => c.permissionMode === "default"),
    { raised: raised.permissionMode, others: others.map((c) => c.permissionMode) });

  // 2. The viewer's chip, on the next sub-agent.
  const two = others[0].id;
  await page.eval(`window.__liveStore.getState().openAgentsTab(${JSON.stringify(lead.id)}, { childId: ${JSON.stringify(two)} }).then(() => true)`);
  const chip = await until(async () => page.eval(`(() => { const b = document.querySelector('.subagent-view-foot .subagent-access button');
    if (!b) return null; const r = b.getBoundingClientRect(); if (!r.width) return null;
    const foot = document.querySelector('.subagent-view-foot').getBoundingClientRect();
    return { label: b.textContent, name: b.getAttribute('aria-label'), title: b.title, guarded: !!b.closest('[data-no-agent]'), x: r.x + r.width / 2, y: r.y + r.height / 2,
      clip: { x: Math.floor(foot.x), y: Math.floor(foot.y) - 8, width: Math.ceil(foot.width), height: Math.ceil(foot.height) + 16 } }; })()`), 20_000, "the viewer's permission chip");
  row("the sub-agent viewer wears a permission chip like a session's, inside a data-no-agent region",
    chip.guarded && chip.name === "Permission mode" && chip.label.includes("Ask") && chip.title.includes("Up to Ship the release's, Full access"), chip);
  await mouse("mouseMoved", { x: 8, y: 8 });
  await page.eval(`document.activeElement?.blur()`);
  for (const pref of ["dark", "light"]) { await theme(pref); await shot(`viewer-chip-${pref}`, chip.clip); }
  await theme("dark");
  await click(chip);
  const menu = await until(async () => page.eval(`(() => { const rows = [...document.querySelectorAll('[role^="menuitem"]')].filter((r) => r.getBoundingClientRect().width > 0);
    return rows.length ? rows.map((r) => { const b = r.getBoundingClientRect(); return { text: r.textContent.trim(), x: b.x + b.width / 2, y: b.y + b.height / 2 }; }) : null; })()`), 5_000, "the chip's menu");
  row("the chip's menu lists the rungs up to the lead's and none above", menu.map((m) => m.text).join("|") === "Ask each time|Accept edits|Full access", menu.map((m) => m.text));
  for (const pref of ["dark", "light"]) {
    await theme(pref);
    const box = await page.eval(`(() => { const m = document.querySelector('[role="menu"]'); const r = m.getBoundingClientRect(); return { x: Math.floor(r.x) - 16, y: Math.floor(r.y) - 16, width: Math.ceil(r.width) + 32, height: Math.ceil(r.height) + 80 }; })()`);
    await shot(`viewer-chip-menu-${pref}`, box);
  }
  await theme("dark");
  const fullRow = (await page.eval(`[...document.querySelectorAll('[role^="menuitem"]')].map((r) => { const b = r.getBoundingClientRect(); return { text: r.textContent.trim(), x: b.x + b.width / 2, y: b.y + b.height / 2 }; })`)).find((m) => m.text === "Full access");
  await click(fullRow);
  await until(async () => (await children()).find((c) => c.id === two).permissionMode === "bypassPermissions", 10_000, "the viewer's sub-agent raised");
  row("picking Full access on the chip raised that sub-agent", true, { id: two });
  // Closed, not just sent back to its overview: the overview answers the waiting sub-agents' requests
  // in place, and a request whose card is in view is left out of the stack (`useRequestsOnScreen`).
  await page.eval(`window.__liveStore.getState().showSubagent(${JSON.stringify(lead.id)}, null)`);
  const tab = (await api.call("delegation.tab", { sessionId: lead.id })).itemId;
  await page.eval(`window.__liveStore.getState().closeFromLayout(${JSON.stringify(tab)}).then(() => true)`);

  // 3. The group target, from whichever card is in front now.
  const rest = (await children()).filter((c) => c.permissionMode === "default");
  const group = await until(async () => { const f = await page.eval(FRONT); return f?.line?.buttons.length === 2 ? f : null; }, 20_000, "the group target");
  row("the next card counts only the two still below the lead", /^All 2 of /.test(group.line.buttons[1].text), group.line.buttons.map((b) => b.text));
  await sleep(400);
  await pressTarget(1);
  await until(async () => (await children()).every((c) => c.permissionMode === "bypassPermissions"), 10_000, "every sub-agent raised");
  row("'All 2' raised the last two", rest.length === 2, rest.map((c) => c.title));

  // Every sub-agent finishes, no card is left, and none asked twice.
  const done = await until(async () => { const k = await children(); return k.every((c) => c.status === "idle") ? k : null; }, 30_000, "every sub-agent finished");
  const asked = await Promise.all(done.map(async (c) => (await api.call("sessions.events", { id: c.id, afterSeq: 0, limit: 2000 })).filter((e) => e.event.type === "permission_request").length));
  const finals = await Promise.all(done.map(async (c) => (await api.call("sessions.events", { id: c.id, afterSeq: 0, limit: 2000 })).some((e) => e.event.type === "assistant_text" && /FINAL \d/.test(e.event.payload.text))));
  await sleep(800);
  const cardsLeft = await page.eval(`document.querySelectorAll('section.ap .ap-card:not([data-leaving]):not(.behind)').length`);
  row("no more cards: each sub-agent asked once, ran its other commands without asking, and finished",
    asked.every((n) => n === 1) && finals.every(Boolean) && cardsLeft === 0, { asked, finals, cardsLeft });
  row("no sub-agent is above its lead", done.every((c) => c.permissionMode === "bypassPermissions") && (await api.call("sessions.get", { id: lead.id })).permissionMode === "bypassPermissions",
    done.map((c) => c.permissionMode));

  // 4. A lead with one sub-agent below it: one target, which says what it gives.
  const solo = (await api.call("sessions.create", { spaceId: realm.id, agentKind: "fake", title: "Fix the types", permissionMode: "bypassPermissions" })).session;
  await page.eval(`window.__liveStore.getState().revealSession(${JSON.stringify(solo.id)}, ${JSON.stringify(realm.id)}).then(() => true)`);
  await api.call("sessions.send", { id: solo.id, text: "SB lead", attachments: [] });
  const only = async () => (await api.call("sessions.list", { spaceId: realm.id })).find((s) => s.dispatchedBy?.sessionId === solo.id) ?? null;
  await until(async () => (await only())?.status === "waiting_permission", 40_000, "the lone sub-agent waiting");
  await guard("after the lone sub-agent");
  const single = await until(async () => { const f = await page.eval(FRONT); return f?.line?.buttons.length === 1 ? f : null; }, 20_000, "the one-target raise line");
  row("a lead's only sub-agent below it gets one target that names the mode", single.line.guarded && single.line.buttons[0].text === "Give this sub-agent Full access"
    && single.line.buttons.every((b) => b.right <= single.cardRight), single.line);
  // The pointer is still where the last card's target was, which is where this one's is drawn.
  await mouse("mouseMoved", { x: 8, y: 8 });
  await page.eval(`document.activeElement?.blur()`);
  for (const pref of ["dark", "light"]) { await theme(pref); await shot(`card-single-${pref}`, (await page.eval(FRONT)).clip); }
  await theme("dark");
  await sleep(400);
  await pressTarget(0);
  const soloDone = await until(async () => { const c = await only(); return c.status === "idle" ? c : null; }, 30_000, "the lone sub-agent finished");
  const soloAsked = (await api.call("sessions.events", { id: soloDone.id, afterSeq: 0, limit: 2000 })).filter((e) => e.event.type === "permission_request").length;
  row("the one target raised it to its lead's Full access, and it finished asking once", soloDone.permissionMode === "bypassPermissions" && soloAsked === 1,
    { mode: soloDone.permissionMode, asked: soloAsked });
  await guard("at the end");
  api.close();
} catch (e) {
  // What the window held when it stopped: the front card as drawn, and the rows its raise line reads.
  const held = await page.eval(`(() => { const st = window.__liveStore?.getState(); if (!st) return null;
    const front = st.approvalFront; const child = front && (st.sessions[front.sessionId] ?? st.allSessions[front.sessionId]);
    const leadId = child?.dispatchedBy?.sessionId ?? null;
    return { front, child: child && { mode: child.permissionMode, dispatchedBy: child.dispatchedBy, full: !!st.sessions[front.sessionId] },
      lead: leadId && st.sessions[leadId] ? { mode: st.sessions[leadId].permissionMode } : null,
      list: leadId ? (st.subagents[leadId] ?? null)?.map((c) => ({ id: c.session.id, by: c.session.dispatchedBy, settledAt: c.settledAt, mode: c.session.permissionMode })) ?? null : null,
      kids: Object.values({ ...st.allSessions, ...st.sessions }).filter((r) => r.dispatchedBy?.kind === "agent_run")
        .map((r) => ({ id: r.id, title: r.title, mode: r.permissionMode, status: st.sessionStatus[r.id] ?? r.status })),
      toasts: st.toasts ?? st.toast ?? st.errors ?? null }; })()`).catch(() => null);
  const presses = await page.eval(`(window.__presses ?? []).slice(-30)`).catch(() => null);
  row("the run completed", false, { error: String(e?.stack ?? e), card: await page.eval(FRONT).catch(() => null), held, presses });
} finally {
  await page.eval(`window.__presses ?? []`).then((log) => fs.writeFileSync(path.join(OUT, "presses.json"), JSON.stringify(log, null, 1))).catch(() => {});
  await app.stop();
  // The server child holds the event loop open, so the process never reaches "exit" until it goes.
  web.kill();
  say(`results: ${rows.filter((r) => r.pass).length}/${rows.length} passed`);
}
