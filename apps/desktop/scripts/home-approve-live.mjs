/**
 * Live check and captures for the home's part 2 (4.0): a waiting row answers a short request itself,
 * and a running row says how far its checklist has got.
 *
 *   pnpm build && node apps/desktop/scripts/home-approve-live.mjs
 *
 * The built app, hidden, on a scratch home with the scripted agent. It drives five sessions:
 *
 *   - a short command (`pnpm lint`), which the row may answer;
 *   - a command longer than a row shows whole, and a command of two lines, which it may not;
 *   - a Codex-shaped request titled by the agent's reason, whose row shows the command instead;
 *   - a turn still running that wrote a checklist of four with two done.
 *
 * The page is reloaded after all of that, so the checklist reaches the home only through the session
 * list (`progress` on a running session's row), never from an event this window heard. Then the home is
 * read row by row, shot in the owner's look (system face, Atomize dark, One light, Sky Canyon, panes at
 * 0) at 1440 wide, Allow is pressed on the short row, and the narrow split is shot in both faces.
 * Every session runs the scripted agent; no engine is billed.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT_DIR ?? path.join(os.tmpdir(), "realm-home-approve-live");
fs.mkdirSync(OUT, { recursive: true });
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
    close: () => ws.close(),
  };
}

const REASON = "I need to run the web tests to check the fix";
const SHORT = "pnpm lint";
const LONG = "pnpm vitest run apps/desktop/src/renderer/src/components/home/home-groups.test.tsx";
const TWO_LINES = "cd web\npnpm test";
const CODEX = "pnpm test --filter web";
const todo = (content, status) => ({ content, status, activeForm: content });
const SCRIPT = [
  { on: "HA short", emit: [{ kind: "tool", name: "Bash", needsPermission: true, input: { command: SHORT }, result: "clean" }] },
  { on: "HA long", emit: [{ kind: "tool", name: "Bash", needsPermission: true, input: { command: LONG }, result: "ok" }] },
  { on: "HA lines", emit: [{ kind: "tool", name: "Bash", needsPermission: true, input: { command: TWO_LINES }, result: "ok" }] },
  { on: "HA codex", emit: [{ kind: "tool", name: "exec_command", needsPermission: true, input: { command: CODEX, cwd: "/tmp" }, title: REASON, result: "ok" }] },
  { on: "HA works", emit: [
    { kind: "tool", name: "TodoWrite", input: { todos: [todo("Read the billing code", "completed"), todo("Write the failing test", "completed"),
      todo("Fix the rounding", "in_progress"), todo("Run the suite", "pending")] }, result: "ok" },
    { kind: "text", paceMs: 2_000, text: Array.from({ length: 400 }, (_, i) => `word${i}`).join(" ") },
  ] },
];

const LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.background": "sky-canyon",
  "ui.paneAlpha": 0, "ui.backgroundOriginal": false, "ui.lowPower": false, "ui.sidebarWidth": 280,
  "notifications.approvalPopups": false,
};
/** The owner's dark theme, as his ~/Realm/themes/atomize-color-theme.json holds it. */
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-home-approve-home-"));
const scriptFile = path.join(fakeHome, "fake-script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const W = 1440, H = 900;
const app = await launchLiveApp({
  name: "home-approve", inspect: true, timeoutMs: 60_000,
  args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling", "--disable-backgrounding-occluded-windows"],
  env: { HOME: fakeHome, REALM_FAKE_SCRIPT: scriptFile, REALM_HTML_MENUS: "1" },
});
console.log("PORTS", JSON.stringify(app.ports));
const { page, main } = app;
const ev = (expr) => page.eval(expr);
const js = (v) => JSON.stringify(v);
const STORE = `(() => { const el = document.querySelector('.app'); const k = Object.keys(el).find((x) => x.startsWith('__reactFiber$'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v && typeof v.getState === 'function') return v; } return null; })()`;

let api;

async function emulate() {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await ev(`(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.removeAttribute("data-window-inactive")).observe(r, { attributes: true, attributeFilter: ["data-window-inactive"] }); return true; })()`);
}
async function face(mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => ev(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
  await sleep(1500);
}
const shot = async (name) => { await sleep(600); await app.screenshot(path.join(OUT, `${name}.png`)); };

const reach = (id, status, tag) => until(async () => {
  const log = await api.call("sessions.events", { id, afterSeq: 0, limit: 2_000, types: ["user_message", "status"] });
  const sent = log.findLastIndex((e) => e.event.type === "user_message");
  const after = sent < 0 ? null : log.slice(sent + 1).filter((e) => e.event.type === "status").at(-1);
  return after?.event.payload.status === status && (await api.call("sessions.get", { id })).status === status;
}, 45_000, `${tag} ${status}`);
async function drive(title, spaceId, text, status, agentKind = "fake") {
  const { session, itemId } = await api.call("sessions.create", { spaceId, agentKind, permissionMode: "default", title });
  await api.call("sessions.send", { id: session.id, text, attachments: [], mentions: [] });
  await reach(session.id, status, title);
  await sleep(300);
  return { id: session.id, itemId, title };
}

/** Each Needs your OK row (of the first pane's home) as it is drawn, by its title. */
const readNeeds = () => ev(`(() => { const home = document.querySelector('.session-pane[data-composer="hero"] .home-groups');
  const g = home && [...home.querySelectorAll('section.home-group')].find((x) => x.getAttribute('aria-label') === "Needs your OK");
  if (!g) return null;
  return [...g.querySelectorAll('.home-item')].map((it) => { const allow = it.querySelector('.home-row-allow'); const code = allow?.querySelector('code');
    return { title: it.querySelector('.home-row-title')?.textContent, line: it.querySelector('.home-row-line')?.textContent,
      chevron: !!it.querySelector('.home-row-answer'), allow: !!allow, buttons: allow ? [...allow.querySelectorAll('button')].map((b) => b.textContent) : [],
      code: code?.textContent ?? null, codeClipped: code ? code.scrollWidth > code.clientWidth + 0.5 || getComputedStyle(code).textOverflow === "ellipsis" : null,
      noAgent: allow?.getAttribute('data-no-agent') ?? null }; }); })()`);
const expandNeeds = () => ev(`(() => { const b = [...document.querySelectorAll('section.home-group')].find((g) => g.getAttribute('aria-label') === "Needs your OK")?.querySelector('.home-more[aria-expanded="false"]'); b?.click(); return true; })()`);

try {
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await main.eval(`require("electron").BrowserWindow.getAllWindows()[0].setSize(${W}, ${H})`);
  await setupLiveSpace(page, "Atlas");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });
  await api.call("settings.set", { key: "ui.lastAgentKind", value: "fake" });
  const profiles = await api.call("profiles.list", {});
  const atlas = (await api.call("spaces.list", {})).find((sp) => sp.profileId === profiles[0].id);

  const short = await drive("Tidy the lint warnings", atlas.id, "HA short", "waiting_permission");
  await drive("Run the home tests", atlas.id, "HA long", "waiting_permission");
  await drive("Check the web build", atlas.id, "HA lines", "waiting_permission");
  await drive("Fix the login redirect", atlas.id, "HA codex", "waiting_permission");
  const working = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "fake", permissionMode: "default", title: "Fix the billing rounding" });
  await api.call("sessions.send", { id: working.session.id, text: "HA works", attachments: [], mentions: [] });
  await reach(working.session.id, "running", "the running turn");
  await until(async () => (await api.call("sessions.events", { id: working.session.id, afterSeq: 0, limit: 500, types: ["tool_call"] })).some((e) => e.event.payload.name === "TodoWrite"), 20_000, "the checklist");
  const listed = (await api.call("sessions.listAll", { profileId: null })).find((s) => s.id === working.session.id);
  row("the session list carries the running session's checklist count", listed?.progress?.done === 2 && listed?.progress?.total === 4, listed?.progress ?? null);

  const fresh = await api.call("sessions.create", { spaceId: atlas.id, agentKind: "fake", permissionMode: "default", title: "Fresh" });
  await page.send("Page.reload", {});
  await until(() => ev(`!!document.querySelector('.app')`), 30_000, "the app after the reload");
  await emulate();
  await until(() => ev(`(async () => { const s = ${STORE}.getState(); if (!s.items.some((i) => i.id === ${js(fresh.itemId)})) return false; await s.openItem(${js(fresh.itemId)}); return true; })()`), 20_000, "the fresh session");
  await until(() => ev(`!!document.querySelector('.session-pane[data-composer="hero"] .home-groups')`), 20_000, "the home's groups");
  await expandNeeds();
  await until(async () => (await readNeeds())?.filter((r) => r.chevron).length === 4, 45_000, "every waiting row reading its request");
  await sleep(1000);

  const needs = await readNeeds();
  console.log("NEEDS", js(needs));
  const by = (t) => needs.find((r) => r.title === t);
  row("only the short command and the short Codex command carry Allow and Deny on the row",
    js(needs.filter((r) => r.allow).map((r) => r.title).sort()) === js(["Fix the login redirect", "Tidy the lint warnings"])
      && needs.filter((r) => r.allow).every((r) => js(r.buttons) === js(["Deny", "Allow"])), needs.map((r) => ({ t: r.title, allow: r.allow, buttons: r.buttons })));
  row("the long and the two-line commands keep the chevron's card and no row Allow",
    [by("Run the home tests"), by("Check the web build")].every((r) => r && !r.allow && r.chevron), [by("Run the home tests"), by("Check the web build")]);
  row("the two-line command shows its first line and an ellipsis, never joined into one command",
    by("Check the web build")?.line === "Fake agent · wants to run cd web …", by("Check the web build"));
  row("the short row shows its whole command, not cut short", by("Tidy the lint warnings")?.code === SHORT && by("Tidy the lint warnings")?.codeClipped === false, by("Tidy the lint warnings"));
  row("the Codex row shows the command it would run, never the agent's reason",
    by("Fix the login redirect")?.code === CODEX && !js(needs).includes(REASON), by("Fix the login redirect"));
  row("the row's answer is out of an agent's reach", needs.filter((r) => r.allow).every((r) => r.noAgent === "home row answer"), needs.map((r) => r.noAgent));

  const progress = await ev(`[...document.querySelectorAll('section.home-group')].find((g) => g.getAttribute('aria-label') === "Working on it")?.querySelector('.home-row-line')?.textContent ?? null`);
  row("the running row reads its checklist after a reload: 2 of 4 done", progress === "Fake agent · 2 of 4 done", progress);
  const lines = await ev(`[...document.querySelectorAll('.home-row-line, .home-row-allow')].map((n) => n.textContent)`);
  row("no engineering words on the screen", !lines.some((l) => /\b(session|turn|permission|worktree|todo|plan step)\b/i.test(l)), lines);

  // The buttons end where the chevron ends, on the card's inner edge; the card above does not move.
  const geometry = await ev(`(() => { const it = [...document.querySelectorAll('.home-item')].find((x) => x.querySelector('.home-row-allow'));
    const decide = it.querySelector('.home-row-decide').getBoundingClientRect(); const chevron = it.querySelector('.home-row-answer').getBoundingClientRect();
    const title = it.querySelector('.home-row-title').getBoundingClientRect(); const code = it.querySelector('.home-row-allow code').getBoundingClientRect();
    const card = it.closest('.composer-dock').querySelector('.composer').getBoundingClientRect();
    return { decideR: decide.right, chevronR: chevron.right, titleL: title.left, codeL: code.left, cardR: card.right, cardTop: card.top }; })()`);
  row("Deny and Allow end where the chevron ends, and the command starts where the title does",
    Math.abs(geometry.decideR - geometry.chevronR) < 1 && Math.abs(geometry.codeL - geometry.titleL) < 1, geometry);
  await ev(`(() => { ${STORE}.setState({ home: "greeting" }); return true; })()`);
  await sleep(500);
  const bare = await ev(`document.querySelector('.session-pane[data-composer="hero"] .composer').getBoundingClientRect().top`);
  await ev(`(() => { ${STORE}.setState({ home: "plain" }); return true; })()`);
  await sleep(500);
  await expandNeeds();
  row("the card stands where it does with no home under it", Math.abs(bare - geometry.cardTop) < 0.5, { withHome: geometry.cardTop, without: bare });

  for (const mode of ["light", "dark"]) {
    await face(mode);
    await shot(`approve-1440-${mode}`);
  }

  // Allow on the short row: the answer goes out and the row leaves Needs your OK.
  await ev(`(() => { const it = [...document.querySelectorAll('.home-item')].find((x) => x.querySelector('.home-row-title')?.textContent === "Tidy the lint warnings");
    [...it.querySelectorAll('.home-row-allow button')].find((b) => b.textContent === "Allow").click(); return true; })()`);
  await until(async () => (await api.call("sessions.get", { id: short.id })).status !== "waiting_permission", 20_000, "the short session answered");
  const answered = await api.call("sessions.events", { id: short.id, afterSeq: 0, limit: 500 });
  const response = answered.find((e) => e.event.type === "permission_response");
  row("pressing Allow answers the request with allow once", response?.event.payload.decision === "allow", response?.event.payload ?? answered.map((e) => e.event.type));
  await until(async () => !(await readNeeds())?.some((r) => r.title === "Tidy the lint warnings"), 20_000, "the row leaving");
  row("the answered row leaves Needs your OK", true, (await readNeeds())?.map((r) => r.title));

  // A narrow pane: the fresh session split with another.
  await ev(`(async () => { await ${STORE}.getState().splitNewSession("row"); return true; })()`);
  await until(() => ev(`document.querySelectorAll('.session-pane').length >= 2 && document.querySelectorAll('.home-groups').length >= 1`), 20_000, "the split");
  await sleep(1500);
  const narrow = await ev(`(() => { const it = [...document.querySelectorAll('.home-item')].find((x) => x.querySelector('.home-row-allow'));
    if (!it) return null; const code = it.querySelector('.home-row-allow code'); const pane = it.closest('.session-pane');
    return { pane: Math.round(pane.getBoundingClientRect().width), code: code.textContent, clipped: code.scrollWidth > code.clientWidth + 0.5,
      decideR: it.querySelector('.home-row-decide').getBoundingClientRect().right, chevronR: it.querySelector('.home-row-answer').getBoundingClientRect().right }; })()`);
  row("in the narrow split the Codex row still shows its whole command, the buttons on the chevron's edge",
    narrow?.code === CODEX && narrow.clipped === false && Math.abs(narrow.decideR - narrow.chevronR) < 1, narrow);
  for (const mode of ["light", "dark"]) {
    await face(mode);
    await shot(`approve-split-${mode}`);
  }
} catch (err) {
  row("the check ran to the end", false, String(err?.stack ?? err));
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(fakeHome, { recursive: true, force: true });
}
