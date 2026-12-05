/**
 * Live check for a teammate's sub-agents in the sidebar (run with: pnpm build && node apps/desktop/scripts/teammate-subagents-live.mjs)
 *
 * Boots the BUILT app on a scratch REALM_HOME with the scripted agent standing in for Claude, makes a
 * team (Lead, Reviewer, QA) and sends the Lead's and the Reviewer's chats the script that starts the
 * harness's own background agents (two working, one done). Checks, in the window:
 *
 *   1. The selected teammate lists its sub-agents as rows straight under its own, each one opening in
 *      its chat's Agents tab.
 *   2. A teammate not selected counts its running sub-agents at the row's end, with the team glyph.
 *   3. A teammate with none running shows no count.
 *   4. A sub-row's title starts where its teammate's does, and a count ends where an age does.
 *   5. A narrow sidebar keeps the title, the count and the sub-rows' marks inside the column.
 *
 * Captured dark and light. LIVE_TAG names the run (before / after). Ports: LIVE_SERVER_PORT (8788),
 * LIVE_CDP_PORT (9223). Screenshots go to LIVE_OUT_DIR. Kills only what listens on its own ports.
 */
import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { spawnLiveElectron } from "./lib/live-app.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9223);
const SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8788);
const OUT_DIR = process.env.LIVE_OUT_DIR ?? os.tmpdir();
fs.mkdirSync(OUT_DIR, { recursive: true });
const scratchRoot = process.env.LIVE_SCRATCH_DIR ?? os.tmpdir();
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.mkdtempSync(path.join(scratchRoot, "realm-teammate-subagents-live-"));
const home = path.join(scratch, "home");
const VIEWPORT = { width: 1440, height: 900 };
const OUT = (tag) => path.join(OUT_DIR, `teammate-subagents-${process.env.LIVE_TAG ?? "after"}-${tag}.png`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let electron = null;
let api = null;
/** Set once the precheck found both ports free: teardown reaps only ports this run took. */
let tookPorts = false;

const note = (name, detail) => console.log(`INFO ${name} ${JSON.stringify(detail)}`);
const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

async function portFree(port) {
  return new Promise((resolve) => {
    const s = connect({ port, host: "127.0.0.1" });
    s.once("connect", () => { s.destroy(); resolve(false); });
    s.once("error", () => resolve(true));
  });
}

async function until(fn, ms, tag) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout:${tag}`);
    await sleep(200);
  }
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
  return {
    ready,
    send: (method, params) => new Promise((res, rej) => {
      const i = ++id;
      pending.set(i, (msg) => (msg.error ? rej(new Error(msg.error.message)) : res(msg.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

async function evalIn(c, expr) {
  const r = await c.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page exception: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
}

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

function killPort(port) {
  try {
    const pids = execFileSync("lsof", ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-t"], { encoding: "utf8" })
      .split("\n").map((l) => Number(l.trim())).filter((n) => Number.isInteger(n) && n > 0 && n !== process.pid);
    for (const pid of pids) { try { process.kill(pid, "SIGKILL"); } catch { /* already gone */ } }
  } catch { /* nothing listening */ }
}

/** A React-controlled field, filled the way typing fills it. */
const fill = (selector, value) => `(() => {
  const el = document.querySelector(${JSON.stringify(selector)});
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(value)});
  el.dispatchEvent(new Event("input", { bubbles: true }));
  return true; })()`;
/** A button by its visible text inside `scope`. */
const clickText = (scope, text) => `(() => {
  const b = [...document.querySelectorAll(${JSON.stringify(scope)})].find((x) => x.textContent.includes(${JSON.stringify(text)}));
  if (!b) return false; b.click(); return true; })()`;

const teamRow = (name) => `[...document.querySelectorAll('.sb-teammate')].find((r) => r.querySelector('.item-title')?.textContent === ${JSON.stringify(name)})`;
const clickTeammate = (c, name) => evalIn(c, `(() => { ${teamRow(name)}.querySelector('.item-row').click(); return true; })()`);
/** What the Team list shows: each teammate's count and age, and the sub-rows under it. */
const teamNow = (c) => evalIn(c, `[...document.querySelector('.sb-team').children].filter((el) => el.matches('.sb-teammate, .sb-subagent-row')).map((el) => el.matches('.sb-teammate')
  ? { teammate: el.querySelector('.item-title').textContent, count: el.querySelector('.sb-subagent-count')?.textContent ?? null, age: el.querySelector('.item-age')?.textContent ?? null, name: el.querySelector('.item-row').getAttribute('aria-label') }
  : { sub: el.getAttribute('aria-label') })`);
const sidebarClip = (c) => evalIn(c, `(() => { const r = document.querySelector('.sb-list').getBoundingClientRect(); return { x: 0, y: 0, width: Math.round(r.right) + 1, height: Math.min(innerHeight, 560) }; })()`);

async function both(c, tag) {
  for (const face of ["dark", "light"]) {
    await evalIn(c, `(() => { document.documentElement.dataset.mode = ${JSON.stringify(face)}; return true; })()`);
    await sleep(400);
    await shot(c, `${tag}-${face}`, await sidebarClip(c));
  }
  await evalIn(c, `(() => { document.documentElement.dataset.mode = "dark"; return true; })()`);
}

async function main() {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  tookPorts = true;
  const mainEntry = path.join(repoRoot, "apps/desktop/out/main/index.js");
  if (!fs.existsSync(mainEntry)) throw new Error("apps/desktop/out is missing — run `pnpm build` first");

  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);', "await import(process.env.LIVE_MAIN);"].join("\n"));
  electron = spawnLiveElectron([wrapper, ...UNTHROTTLED], {
    env: {
      ...process.env,
      REALM_HOME: home,
      REALM_PORT: String(SERVER_PORT),
      REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"),
      REALM_ENABLE_FAKE_AGENT: "1",
      // Claude is the scripted agent here, so every teammate's chat runs the script and nothing
      // reaches a real engine or an account.
      REALM_FAKE_STANDS_IN: "claude,codex",
      LIVE_USER_DATA: path.join(scratch, "userData"),
      LIVE_MAIN: mainEntry,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  electron.stderr.on("data", () => {}); electron.stdout.on("data", () => {});

  const targets = () => fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
  const renderer = await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 60_000, "renderer target");
  const c = cdp(renderer.webSocketDebuggerUrl);
  await c.ready;
  await c.send("Runtime.enable");
  await c.send("Emulation.setDeviceMetricsOverride", { ...VIEWPORT, deviceScaleFactor: 2, mobile: false });
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const awake = `(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.hasAttribute("data-window-inactive") && r.removeAttribute("data-window-inactive")).observe(r, { attributes: true }); return true; })()`;
  await evalIn(c, awake);

  // The first run is a form of several steps; each submit takes the default and moves on.
  await until(() => evalIn(c, `!!document.querySelector('form.onboarding')`), 60_000, "first run");
  for (let i = 0; i < 10 && await evalIn(c, `!!document.querySelector('form.onboarding')`); i++) {
    await evalIn(c, `(() => { document.querySelector('form.onboarding')?.requestSubmit(); return true; })()`);
    await sleep(1500);
  }
  await until(() => evalIn(c, `!document.querySelector('form.onboarding') && !!document.querySelector('.rail, nav')`), 60_000, "the window after first run");
  await evalIn(c, awake);

  api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  await api.call("spaces.update", { id: space.id, name: "Acme API" }).catch((e) => note("rename refused", String(e)));
  // The first run ends on its own session's "ready" view; a turn sent there puts the window in the space.
  const [first] = await api.call("sessions.list", { spaceId: space.id });
  if (first) {
    await api.call("sessions.setAgent", { id: first.id, agentKind: "fake" });
    await api.call("sessions.update", { id: first.id, title: "Add rate limiting to the API" }).catch(() => {});
    await api.call("sessions.send", { id: first.id, text: "hello", attachments: [], mentions: [] });
    await sleep(1500);
  }
  const make = (input) => api.call("teammates.create", { spaceId: space.id, agentKind: "claude", ...input });
  const lead = await make({ name: "Lead", lead: true, icon: { shape: "circle", color: "amber" }, brief: "Runs the team and ships releases" });
  const reviewer = await make({ name: "Reviewer", icon: { shape: "circle", color: "graphite" }, brief: "Reviews every pull request" });
  await make({ name: "QA", icon: { shape: "circle", color: "teal" }, brief: "Tests what ships" });
  const rows3 = () => evalIn(c, `document.querySelectorAll('.sb-teammate').length === 3`);
  if (!(await until(rows3, 6_000, "rows").catch(() => false))) {
    await c.send("Page.reload", {});
    await sleep(3000);
    await evalIn(c, awake);
  }
  await until(rows3, 20_000, "three teammate rows")
    .catch(async (e) => { note("window at timeout", await evalIn(c, `document.body.innerText.slice(0, 800)`)); await shot(c, "debug-team"); throw e; });

  // Each chat is opened before it is sent the script: a harness's own agents are read off its
  // transcript, which a window holds for a chat it has shown.
  for (const t of [reviewer, lead]) {
    await clickTeammate(c, t.name);
    await sleep(1200);
    const home = (await api.call("teammates.list", { spaceId: space.id })).find((x) => x.id === t.id).homeSessionId;
    await api.call("sessions.send", { id: home, text: "Restart the stalled agents.", attachments: [], mentions: [] });
  }
  await clickTeammate(c, "Lead");
  await until(async () => (await teamNow(c)).filter((r) => r.sub).length === 3, 30_000, "the Lead's sub-rows").catch(() => null);
  await until(async () => (await teamNow(c)).find((r) => r.teammate === "Reviewer")?.count === "2", 15_000, "the Reviewer's count").catch(() => null);
  await sleep(800);

  // ── 1. The Lead selected: its sub-agents under it; the Reviewer counts; QA has none ──
  const selected = await teamNow(c);
  note("Lead selected", selected);
  const subs = selected.filter((r) => r.sub).map((r) => r.sub);
  check("the selected Lead lists its sub-agents under it", subs.length === 3 && selected[1]?.sub !== undefined
    && subs.filter((s) => s.endsWith("Working")).length === 2 && subs.some((s) => s.endsWith("Done")), subs);
  check("the selected Lead carries no count", selected.find((r) => r.teammate === "Lead")?.count === null);
  check("the Reviewer, not selected, counts its two running sub-agents with the team glyph",
    selected.find((r) => r.teammate === "Reviewer")?.count === "2"
    && await evalIn(c, `!!${teamRow("Reviewer")}.querySelector('.sb-subagent-count svg')`), selected.find((r) => r.teammate === "Reviewer"));
  check("QA, with none, shows no count", selected.find((r) => r.teammate === "QA")?.count === null);
  const geo = await evalIn(c, `(() => {
    const lead = ${teamRow("Lead")}.querySelector('.item-title').getBoundingClientRect();
    const sub = document.querySelector('.sb-subagent-row .sb-subagent-title')?.getBoundingClientRect();
    const count = ${teamRow("Reviewer")}.querySelector('.sb-subagent-count')?.getBoundingClientRect();
    const age = ${teamRow("QA")}.querySelector('.item-age')?.getBoundingClientRect();
    return { leadTitleX: lead.left, subTitleX: sub?.left ?? null, countRight: count?.right ?? null, ageRight: age?.right ?? null };
  })()`);
  note("geometry", geo);
  check("a sub-row's title starts on its teammate's title", geo.subTitleX !== null && Math.abs(geo.subTitleX - geo.leadTitleX) < 1, geo);
  check("the count ends where an age ends", geo.countRight !== null && (geo.ageRight === null || Math.abs(geo.countRight - geo.ageRight) < 1), geo);
  await both(c, "1-lead-selected");
  await shot(c, "1-lead-selected-window-dark");

  // ── 2. A sub-row opens that sub-agent in the Lead's Agents tab ──
  await evalIn(c, `(() => { [...document.querySelectorAll('.sb-subagent-row')].find((b) => b.getAttribute('aria-label').startsWith('Teams rule engine'))?.click(); return true; })()`);
  const viewer = await until(() => evalIn(c, `document.querySelector('.subagent-view-title')?.textContent ?? null`), 5_000, "viewer").catch(() => null);
  check("a sub-row opens that sub-agent in the Lead's Agents tab", viewer === "Teams rule engine", viewer);
  check("the sub-row it opened is lit", await evalIn(c, `[...document.querySelectorAll('.sb-subagent-row')].find((b) => b.getAttribute('aria-label').startsWith('Teams rule engine'))?.getAttribute('aria-current') === 'true'`));

  // ── 3. QA selected: both others count ──
  await clickTeammate(c, "QA");
  await sleep(900);
  const qa = await teamNow(c);
  note("QA selected", qa);
  check("with QA selected, the Lead and the Reviewer each count 2 and nothing is listed under anyone",
    qa.find((r) => r.teammate === "Lead")?.count === "2" && qa.find((r) => r.teammate === "Reviewer")?.count === "2" && !qa.some((r) => r.sub), qa);
  check("the count is in the row's accessible name", /2 sub-agents running/.test(qa.find((r) => r.teammate === "Lead")?.name ?? ""), qa.find((r) => r.teammate === "Lead")?.name);
  await both(c, "2-not-selected-count");

  // ── 4. Narrow: the column at its floor, the Lead selected ──
  await clickTeammate(c, "Lead");
  await sleep(700);
  await evalIn(c, `(() => { document.querySelector('[style*="--sidebar-w"]').style.setProperty("--sidebar-w", "200px"); return true; })()`);
  await sleep(600);
  const narrow = await evalIn(c, `(() => { const col = document.querySelector('.sb-list').getBoundingClientRect();
    const out = [...document.querySelectorAll('.sb-team .sb-subagent-status, .sb-team .item-trail')].filter((el) => el.getBoundingClientRect().right > col.right + 0.5).length;
    return { width: Math.round(col.width), outside: out }; })()`);
  check("narrow, every mark stays inside the column", narrow.outside === 0, narrow);
  await both(c, "3-narrow");
  await evalIn(c, `(() => { document.querySelector('[style*="--sidebar-w"]').style.setProperty("--sidebar-w", "280px"); return true; })()`);

  // ── 5. They finish: no count anywhere ──
  await clickTeammate(c, "QA");
  await until(async () => { const t = await teamNow(c); return t.every((r) => r.count === null) ? t : null; }, 75_000, "all settled").catch(() => null);
  await sleep(800);
  const settled = await teamNow(c);
  note("settled", settled);
  check("once none is running, no teammate shows a count", settled.every((r) => r.count === null), settled);
  await both(c, "4-count-zero");
}

/** The window's material is not in the DOM, so a capture composites the translucent grounds over
 *  nothing and the PNG comes out see-through — measured: the sidebar at alpha 140. For the capture
 *  alone the root is painted with a ground that stands in for the material over a plain wallpaper,
 *  dark or light as the face is, and put back after. */
async function shot(c, tag, clip = null) {
  await evalIn(c, `(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  try {
    const { data } = await c.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
    fs.writeFileSync(OUT(tag), Buffer.from(data, "base64"));
    console.log(`SCREENSHOT ${tag} ${OUT(tag)}`);
  } catch (e) { note("screenshot failed", String(e)); }
  await evalIn(c, `(() => { document.documentElement.style.background = ""; return true; })()`);
}

async function teardown() {
  try { await api?.call("daemon.stop", {}); } catch { /* going anyway */ }
  api?.close();
  electron?.kill("SIGKILL");
  await sleep(500);
  await stopDaemons(home);
  if (tookPorts) for (const p of [SERVER_PORT, CDP_PORT]) killPort(p);
  fs.rmSync(scratch, { recursive: true, force: true });
}

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { void teardown().finally(() => process.exit(130)); });
await main().catch((e) => { process.exitCode = 1; console.error(`FAIL ${e?.stack ?? e}`); }).finally(teardown);
