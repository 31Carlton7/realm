/**
 * Live check: a teammate's sub-agent asking for a permission gets an approval card while another
 * session is the one on screen
 * (run with: pnpm build && node apps/desktop/scripts/teammate-approval-live.mjs)
 *
 * Boots the BUILT app on a scratch REALM_HOME with the scripted agent. A teammate's chat starts a
 * sub-agent (`agent_start`, as a teammate hands work to a task session), and that sub-agent asks to
 * run a command while an unrelated session stays in front. In dark and light it captures the window
 * and holds the DOM to the approval card for the sub-agent's command and the teammate's needs-you mark
 * in the sidebar. Then it answers the card and checks the request is gone.
 *
 * Every session runs the scripted agent; the onboarding session, which takes a real engine, is never
 * sent a word. No engine is billed. Ports and the output folder are env-overridable
 * (LIVE_SERVER_PORT, LIVE_CDP_PORT, LIVE_OUT). Touches only its scratch directory, and stops only the
 * processes it started.
 */
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { spawnLiveElectron } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8814);
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9234);
const shots = process.env.LIVE_OUT ?? path.join(repoRoot, "apps/desktop/.verify/teammate-approval-live");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-teammate-approval-live-"));
const home = path.join(scratch, "home");
let electron = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const COMMAND = "git push origin pr-assets/c6-controls";
const SCRIPT = [
  { on: "TA notes", emit: [{ kind: "text", text: "Here is a first pass at the release notes, grouped by what a user will notice first." }] },
  { on: "TA hand off", emit: [
    { kind: "call", tool: "realm-agent__agent_start", input: { title: "C6 finish", goal: "TA child pushes the shots", constraints: { agentKind: "fake" } } },
    { kind: "text", text: "Started a task session for it." },
  ] },
  { on: "TA child pushes the shots", emit: [{ kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command: COMMAND }, result: "pushed" }] },
];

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
    const v = await fn().catch(() => null);
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout:${tag}`);
    await sleep(150);
  }
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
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

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.code} ${msg.error?.message}`))));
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

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

async function main() {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  fs.mkdirSync(shots, { recursive: true });
  const script = path.join(scratch, "fake-script.json");
  fs.writeFileSync(script, JSON.stringify(SCRIPT));
  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, ['import { app } from "electron";', 'app.setPath("userData", process.env.LIVE_USER_DATA);', "await import(process.env.LIVE_MAIN);"].join("\n"));
  electron = spawnLiveElectron([wrapper, "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"], {
    env: {
      ...process.env,
      REALM_HOME: home, REALM_ENABLE_FAKE_AGENT: "1", REALM_FAKE_SCRIPT: script,
      REALM_PORT: String(SERVER_PORT), REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"),
      LIVE_USER_DATA: path.join(scratch, "userData"), LIVE_MAIN: path.join(repoRoot, "apps/desktop/out/main/index.js"),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const log = fs.createWriteStream(path.join(scratch, "electron.log"));
  electron.stderr.pipe(log); electron.stdout.pipe(log);

  const targets = () => fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
  const target = await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 30_000, "renderer target");
  const c = cdp(target.webSocketDebuggerUrl);
  await c.ready;
  await c.send("Runtime.enable");
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await c.send("Page.enable");
  await setupLiveSpace({ eval: (e) => evalIn(c, e) }, "Realm");

  const api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  const space = (await api.call("spaces.list", {}))[0];

  // The session in front: a finished reply, nothing to do with the teammate.
  const { session: notes } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", permissionMode: "default", title: "Draft the release notes" });
  await api.call("sessions.send", { id: notes.id, text: "TA notes" });
  await until(async () => (await api.call("sessions.get", { id: notes.id })).status === "idle", 30_000, "notes reply");

  const polish = await api.call("teammates.create", { spaceId: space.id, name: "Desktop Polish", brief: "Polishes the desktop app.", agentKind: "fake" });
  await api.call("sessions.send", { id: polish.homeSessionId, text: "TA hand off" });
  const child = await until(async () => (await api.call("sessions.listAllFull", { profileId: null })).find((s) => s.dispatchedBy?.sessionId === polish.homeSessionId), 30_000, "task session");
  await until(async () => (await api.call("sessions.get", { id: child.id })).status === "waiting_permission", 30_000, "task session waits");
  const request = (await api.call("sessions.events", { id: child.id, afterSeq: 0, limit: 2_000 })).find((e) => e.event.type === "permission_request").event.payload;

  async function show(mode) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await c.send("Page.reload", {});
    await until(() => evalIn(c, `!!document.querySelector('.composer')`), 30_000, "composer after reload");
    await c.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 901, deviceScaleFactor: 2, mobile: false });
    await evalIn(c, `(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
      new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
    await until(async () => (await evalIn(c, `document.documentElement.dataset.mode`)) === mode, 10_000, `${mode} mode`);
    const ground = mode === "dark" ? { r: 23, g: 24, b: 26, a: 1 } : { r: 246, g: 246, b: 246, a: 1 };
    await c.send("Emulation.setDefaultBackgroundColorOverride", { color: ground });
    await evalIn(c, `(() => { const row = [...document.querySelectorAll('.item-row')].find((b) => b.textContent.includes('Draft the release notes')); row?.click(); return !!row; })()`);
    await until(() => evalIn(c, `!!document.querySelector('.composer-dock') && document.body.innerText.includes('first pass at the release notes')`), 15_000, "notes in front");
  }
  const read = () => evalIn(c, `(() => { const card = document.querySelector('section.ap .ap-card:not(.behind)');
    const row = document.querySelector('.sb-teammate[data-session="${polish.homeSessionId}"]');
    return { card: card?.innerText ?? null, teammateNeedsYou: row?.hasAttribute('data-needs-you') ?? null, teammateLabel: row?.querySelector('.item-row')?.getAttribute('aria-label') ?? null,
      transcriptCard: document.body.innerText.includes(${JSON.stringify(COMMAND)}) && !card }; })()`);
  const shoot = async (name) => {
    await sleep(800);
    const { data } = await c.send("Page.captureScreenshot", { format: "png" });
    const file = path.join(shots, `${name}.png`);
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    console.log(`shot ${file}`);
  };

  for (const mode of ["dark", "light"]) {
    await show(mode);
    await sleep(2_500);
    const seen = await read();
    console.log(mode, JSON.stringify(seen));
    check(`${mode}: the task session's request has a card while another session is in front`, !!seen.card && seen.card.includes(COMMAND), seen.card);
    check(`${mode}: the teammate's sidebar row says it needs you`, seen.teammateNeedsYou === true, seen.teammateLabel);
    await shoot(`teammate-approval-${mode}`);
  }

  await api.call("sessions.respondPermission", { id: child.id, requestId: request.requestId, decision: "allow" });
  const gone = await until(async () => { const s = await read(); return s.card === null ? s : null; }, 10_000, "card goes once answered").catch(() => null);
  check("the card goes once the request is answered", !!gone, gone);
  api.close();
  c.close();
}

try {
  await main();
} catch (err) {
  process.exitCode = 1;
  console.error(err);
  console.error(`electron log: ${path.join(scratch, "electron.log")}`);
} finally {
  await stopDaemons(home).catch(() => {});
  electron?.kill("SIGKILL");
  await sleep(500);
  fs.rmSync(scratch, { recursive: true, force: true });
}
