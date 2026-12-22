/**
 * Live check of the sidebar's Running section and the rail's working mark (run with: pnpm build &&
 * node apps/desktop/scripts/running-sessions-live.mjs)
 *
 * Boots the BUILT app quietly on a scratch home (`launchLiveApp`) with the scripted fake engine, and
 * keeps sessions working in two spaces with held Bash calls — nothing is billed: the one sub-agent is
 * started through Realm's real `agent_start`, pinned to `agentKind: "fake"`. Then:
 *
 *   - Running lists the three at work across both spaces, the lead's sub-agent as a count on its row
 *     rather than a row of its own, and only the space that is not on screen named;
 *   - each working space's rail tile wears the working mark;
 *   - a turn that ends takes its row away, and a space with nothing left at work loses its mark;
 *   - Stop on a row interrupts that session, and nothing else;
 *   - with nothing at work the section is gone.
 *
 * It saves the section and the folded sidebar's rail, dark and light, with the three running, and a
 * report (results.json, run.log) to LIVE_OUT (default: a temp folder).
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT ?? fs.mkdtempSync(path.join(os.tmpdir(), "realm-running-live-"));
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

const HOLD = 10 * 60_000;
const SCRIPT = [
  { on: "RS sidebar", emit: [{ kind: "tool", name: "Bash", input: { command: "pnpm test" }, result: "ok", holdMs: HOLD }, { kind: "text", text: "Done." }] },
  // The lead starts one sub-agent and ends its own turn, so it rests while its sub-agent works.
  { on: "RS lead", emit: [
    { kind: "call", tool: "realm-agent__agent_start", input: { title: "Audit the rail", goal: "RS sub-agent works", constraints: { agentKind: "fake" } } },
    { kind: "text", text: "Started a sub-agent." },
  ] },
  { on: "RS sub-agent works", emit: [{ kind: "tool", name: "Bash", input: { command: "pnpm lint" }, result: "ok", holdMs: HOLD }, { kind: "text", text: "Done." }] },
  // Ends on its own a short while in, so a row is seen to leave as its turn settles.
  { on: "RS docs", emit: [{ kind: "tool", name: "Bash", input: { command: "pnpm docs:build" }, result: "ok", holdMs: 45_000 }, { kind: "text", text: "Built." }] },
];

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(String(msg.id))?.(msg);
    else if (msg.event) for (const l of [...listeners]) l(msg.event, msg.payload);
  });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    on: (l) => listeners.add(l),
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

/** What the Running section shows: each row's title, where, sub-agent count and clock. */
const RUNNING = `(() => {
  const sec = document.querySelector('section.sb-running');
  if (!sec) return null;
  return [...sec.querySelectorAll('.item')].map((el) => ({
    title: el.querySelector('.item-title')?.textContent,
    where: el.querySelector('.sb-running-space-name')?.textContent ?? null,
    agents: el.querySelector('.item-tally .item-count')?.textContent ?? null,
    time: el.querySelector('.sb-running-time')?.textContent,
    label: el.querySelector('.item-row')?.getAttribute('aria-label'),
  }));
})()`;
/** Which rail tiles wear the working mark, by their accessible name. */
const RAIL = `[...document.querySelectorAll('.rail-space')].map((b) => ({ name: b.getAttribute('aria-label'), working: !!b.querySelector('.rail-working') }))`;

const scriptFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "realm-running-script-")), "script.json");
fs.writeFileSync(scriptFile, JSON.stringify(SCRIPT));
const httpPort = await freePort();
// Served over http so the paint worklet draws the squircles the screenshots are judged by.
const web = spawn("python3", ["-m", "http.server", String(httpPort), "--bind", "127.0.0.1"], { cwd: path.join(desktopRoot, "out/renderer"), stdio: "ignore" });
process.on("exit", () => { web.kill(); fs.rmSync(path.dirname(scriptFile), { recursive: true, force: true }); });
const rendererUrl = `http://127.0.0.1:${httpPort}/index.html`;
await until(async () => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");
const app = await launchLiveApp({ name: "running-sessions", rendererUrl, env: { REALM_FAKE_SCRIPT: scriptFile } });
const page = app.page;
say(`scratch home ${app.home}; out ${OUT}`);

try {
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false });
  await setupLiveSpace(page, "Realm");
  await until(async () => page.eval(FIND_STORE), 10_000, "the renderer's store");
  // Out of first run's Ready screen, whose column is the setup list, as sending its draft would — without
  // sending it: that draft goes to the real Claude.
  await page.eval(`(() => { window.__liveStore.setState({ onboardingSessionId: null }); return true; })()`);
  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const status = {};
  let opened = null;
  api.on((event, p) => {
    if (event === "session.status") status[p.sessionId] = p.status;
    if (event === "session.agentOpened") opened = p.sessionId;
  });
  await api.call("settings.set", { key: "sessions.defaultPermissionMode", value: "bypassPermissions" });
  await api.call("settings.set", { key: "notifications.sound", value: false });
  const realm = (await api.call("spaces.list", {}))[0];
  const site = await api.call("spaces.create", { profileId: realm.profileId, name: "Site", icon: "globe", color: "#2fb36d" });
  const make = async (spaceId, title) => (await api.call("sessions.create", { spaceId, agentKind: "fake", title })).session.id;
  const sidebar = await make(realm.id, "Ship the Running section");
  const lead = await make(realm.id, "Review the sidebar PR");
  const docs = await make(site.id, "Fix the docs build");
  await api.call("sessions.send", { id: sidebar, text: "RS sidebar", attachments: [] });
  await api.call("sessions.send", { id: lead, text: "RS lead", attachments: [] });
  await until(async () => opened !== null, 30_000, "the sub-agent");
  const child = opened;
  await api.call("sessions.send", { id: docs, text: "RS docs", attachments: [] });
  await until(async () => [sidebar, docs, child].every((id) => status[id] === "running") && status[lead] === "idle", 30_000, "three at work, the lead resting");
  // Back on the first space, so Site is the space off screen.
  await page.eval(`window.__liveStore.getState().selectSpace(${JSON.stringify(realm.id)}).then(() => true)`);

  const three = await until(async () => { const r = await page.eval(RUNNING); return r && r.length === 3 ? r : null; }, 20_000, "three rows");
  row("Running lists the three at work across two spaces, longest-running first",
    three.map((r) => r.title).join("|") === "Ship the Running section|Review the sidebar PR|Fix the docs build", three);
  row("the sub-agent is a count on its lead, not a row", three[1].agents === "1" && !three.some((r) => r.title === "Audit the rail"), three[1]);
  row("a resting lead is listed for its working sub-agent, with no Stop of its own", /waiting on its sub-agents/.test(three[1].label ?? "")
    && !(await page.eval(`!!document.querySelector('section.sb-running button[aria-label="Stop Review the sidebar PR"]')`)), three[1]);
  row("only the space off screen is named", three.map((r) => r.where).join("|") === "||Site", three.map((r) => r.where));
  row("each row carries a live clock", three.every((r) => /^\d+(s|m)$/.test(r.time ?? "")), three.map((r) => r.time));
  const rail = await page.eval(RAIL);
  row("both working spaces' tiles wear the mark", rail.length === 2 && rail.every((t) => t.working && /working/.test(t.name)), rail);

  // A clock that moves: read twice, a few seconds apart, on a row under a minute old.
  const t0 = (await page.eval(RUNNING))[2].time;
  await sleep(3_000);
  const t1 = (await page.eval(RUNNING))[2].time;
  row("the clock moves while the turn runs", t0 !== t1, { t0, t1 });

  // Screenshots: the section with three running, dark and light, then the folded sidebar's rail.
  const shoot = async (name) => {
    await sleep(600);
    const box = await page.eval(`(() => { const r = document.querySelector('.app-rail').getBoundingClientRect(); const s = document.querySelector('.sidebar')?.getBoundingClientRect();
      return { x: 0, y: 0, width: Math.round((s && s.width > 0 ? s.right : r.right) + 1), height: 520 }; })()`);
    const file = path.join(OUT, `${name}.png`);
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip: { ...box, scale: 1 } });
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    say(`saved ${file}`);
  };
  const theme = (pref) => page.eval(`window.__liveStore.getState().setThemePref(${JSON.stringify(pref)}).then(() => true)`);
  const fold = (on) => page.eval(`(async () => { const st = window.__liveStore.getState(); if (st.sidebarCollapsed !== ${on}) await st.toggleSidebar(); return true; })()`);
  for (const pref of ["dark", "light"]) {
    await theme(pref);
    await fold(false);
    await shoot(`running-section-${pref}`);
    await fold(true);
    await shoot(`running-rail-folded-${pref}`);
  }
  await fold(false);
  await theme("dark");

  // The docs build ends on its own: its row goes, and Site, with nothing else at work, loses its mark.
  await until(async () => status[docs] === "idle", 90_000, "the docs turn to end");
  const two = await until(async () => { const r = await page.eval(RUNNING); return r && r.length === 2 ? r : null; }, 10_000, "two rows");
  row("a turn that ends takes its row away", !two.some((r) => r.title === "Fix the docs build"), two.map((r) => r.title));
  const railAfter = await page.eval(RAIL);
  row("a space with nothing at work loses its mark", railAfter.find((t) => /^Site/.test(t.name))?.working === false
    && railAfter.find((t) => /^Realm/.test(t.name))?.working === true, railAfter);

  // Stop on a row interrupts that session and nothing else.
  await page.eval(`(() => { const b = [...document.querySelectorAll('section.sb-running button')].find((x) => x.getAttribute('aria-label') === 'Stop Ship the Running section'); b.click(); return true; })()`);
  await until(async () => status[sidebar] === "idle", 20_000, "the stopped turn to settle");
  const one = await until(async () => { const r = await page.eval(RUNNING); return r && r.length === 1 ? r : null; }, 10_000, "one row");
  row("Stop interrupts that row's session only", one[0].title === "Review the sidebar PR" && status[child] === "running", { rows: one, child: status[child] });

  await api.call("sessions.interrupt", { id: child });
  await until(async () => status[child] !== "running", 20_000, "the sub-agent to settle");
  await until(async () => (await page.eval(RUNNING)) === null, 10_000, "the section to go");
  row("with nothing at work the section is gone", (await page.eval(RUNNING)) === null, null);
  api.close();
} catch (err) {
  row("the run finished", false, String(err?.stack ?? err));
  // What the window held when it gave up: the rows, and the store slices they are drawn from.
  const dump = await page.eval(`(() => { const st = window.__liveStore?.getState(); return {
    running: ${RUNNING.replace(/`/g, "\\`")},
    status: st?.sessionStatus, space: st?.sessionSpace, active: st?.activeSpaceId, profile: st?.activeProfileId,
    items: [...(st?.items ?? []), ...(st?.allItems ?? [])].filter((i) => i.kind === "session").map((i) => [i.refId, i.spaceId, i.title, i.archived]),
    dispatched: Object.values(st?.allSessions ?? {}).map((x) => [x.id, x.dispatchedBy]) }; })()`).catch((e) => String(e));
  say(`state at failure ${JSON.stringify(dump)}`);
  await app.screenshot(path.join(OUT, "failure.png")).catch(() => {});
} finally {
  await app.stop();
}
say(process.exitCode ? "FAILED" : "ALL PASSED");
