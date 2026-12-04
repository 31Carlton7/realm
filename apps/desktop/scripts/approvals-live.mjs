/**
 * Live check: the approval popups (3.0 F16, direction A)
 * (run with: pnpm build && node apps/desktop/scripts/approvals-live.mjs)
 *
 * Boots the BUILT app on a scratch REALM_HOME with the scripted agent, names the spaces as the mockup
 * does (Acme API, Mobile, Marketing), and has scripted sessions in them ask for commands while the
 * onboarding session stays in front. Then, in light and dark, it captures the window at the mockup's
 * viewport (1440 x 901, 2x): three requests stacked, the stack fanned under the pointer, one request
 * alone, and its Allow always scope line. It holds the DOM to what each state must show.
 *
 * Every waiting session runs the scripted agent; the onboarding session, which takes a real engine,
 * is never sent a word. No engine is billed. Ports and the output folder are env-overridable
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
const SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8813);
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9233);
const shots = process.env.LIVE_OUT ?? path.join(repoRoot, "apps/desktop/.verify/approvals-live");
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-approvals-live-"));
const home = path.join(scratch, "home");
let electron = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const run = (command) => ({ kind: "tool", name: "Bash", needsPermission: true, asksInFullAccess: true, input: { command }, result: "ok" });
const SCRIPT = [
  { on: "AP notes", emit: [{ kind: "text", text: "Here is a first pass at the 2.4 notes, grouped by what a user will notice first.\n\n**Faster sync.** Large projects now open in under a second, because the index is built once and kept warm between launches.\n\n**Rate limits.** Every API key gets 120 requests a minute. Over that, the client gets a 429 with a Retry-After header.\n\nWant me to add the migration notes once the staging run finishes?" }] },
  { on: "AP migrate", emit: [run("pnpm db:migrate --env staging")] },
  { on: "AP onboarding", emit: [run("pnpm test --filter onboarding")] },
  { on: "AP screenshot", emit: [run("pnpm shots --page launch")] },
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
  await setupLiveSpace({ eval: (e) => evalIn(c, e) }, "Acme API");

  const api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  const acme = (await api.call("spaces.list", {}))[0];
  await api.call("spaces.update", { id: acme.id, icon: "cube", color: "#7c5cf5" });
  const mobile = await api.call("spaces.create", { profileId: acme.profileId, name: "Mobile", icon: "cube", color: "#2fae6a" });
  const marketing = await api.call("spaces.create", { profileId: acme.profileId, name: "Marketing", icon: "cube", color: "#e5488f" });

  // The session in front, as the mockup's: a finished reply, so its prompter docks at the foot.
  const { session: notes } = await api.call("sessions.create", { spaceId: acme.id, agentKind: "fake", permissionMode: "default", title: "Draft the release notes for 2.4" });
  await api.call("sessions.send", { id: notes.id, text: "AP notes" });
  await until(async () => (await api.call("sessions.get", { id: notes.id })).status === "idle", 30_000, "notes reply");

  /** A scripted session sent `text`, once it waits on its request; returns the request. */
  async function ask(title, spaceId, text) {
    const { session } = await api.call("sessions.create", { spaceId, agentKind: "fake", permissionMode: "default", title });
    await api.call("sessions.send", { id: session.id, text });
    const request = await until(async () => {
      const events = await api.call("sessions.events", { id: session.id, afterSeq: 0, limit: 2_000 });
      return events.find((e) => e.event.type === "permission_request")?.event.payload;
    }, 30_000, `${title} asks`);
    await until(async () => (await api.call("sessions.get", { id: session.id })).status === "waiting_permission", 30_000, `${title} waits`);
    return { id: session.id, requestId: request.requestId };
  }
  const deny = (r) => api.call("sessions.respondPermission", { id: r.id, requestId: r.requestId, decision: "deny" });

  async function show(mode) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await c.send("Page.reload", {});
    await until(() => evalIn(c, `!!document.querySelector('.composer')`), 30_000, "composer after reload");
    await c.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 901, deviceScaleFactor: 2, mobile: false });
    // Opened behind the person's own window it is never key, and greys its accent: hold it key.
    await evalIn(c, `(() => { const root = document.documentElement; root.removeAttribute("data-window-inactive");
      new MutationObserver(() => root.hasAttribute("data-window-inactive") && root.removeAttribute("data-window-inactive")).observe(root, { attributes: true }); return true; })()`);
    await until(async () => (await evalIn(c, `document.documentElement.dataset.mode`)) === mode, 10_000, `${mode} mode`);
    // The page capture cannot see the window's native material, and draws its transparent ground in
    // white. Fill it with the mockup's window colour, so dark is compared on dark.
    const ground = mode === "dark" ? { r: 23, g: 24, b: 26, a: 1 } : { r: 246, g: 246, b: 246, a: 1 };
    await c.send("Emulation.setDefaultBackgroundColorOverride", { color: ground });
    await evalIn(c, `(() => { const row = [...document.querySelectorAll('.item-row')].find((b) => b.textContent.includes('Draft the release notes')); row?.click(); return !!row; })()`);
    await until(() => evalIn(c, `!!document.querySelector('.composer-dock') && document.body.innerText.includes('Faster sync')`), 15_000, "notes in front");
  }
  const stack = () => evalIn(c, `(() => { const s = document.querySelector('section.ap'); if (!s) return null;
    const r = s.getBoundingClientRect();
    return { rect: { x: r.x, y: r.y, width: r.width, height: r.height }, behind: s.querySelectorAll('.behind').length, minis: s.querySelectorAll('.mini').length,
      fanned: !!s.querySelector('.fanned'), front: s.querySelector('.ap-a > .ap-card:not(.behind):not(.mini), .fanned > .ap-card:last-child')?.innerText ?? '' }; })()`);
  const shoot = async (name) => {
    await sleep(500);
    const { data } = await c.send("Page.captureScreenshot", { format: "png" });
    const file = path.join(shots, `${name}.png`);
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    console.log(`shot ${file}`);
  };
  // The pointer moved onto the stack, and the `pointerover` React reads `onPointerEnter` from sent to
  // it as well: a quiet window forwards the real pointer, which can be anywhere on the Mac.
  const hover = async (on) => {
    const s = await stack();
    const x = on ? s.rect.x + s.rect.width / 2 : 600, y = on ? s.rect.y + s.rect.height - 40 : 400;
    await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
    if (on) await evalIn(c, `document.querySelector('section.ap .ap-card').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, relatedTarget: document.body }))`);
  };

  let migrate = null;
  for (const mode of ["dark", "light"]) {
    await show(mode);
    if (migrate) { await deny(migrate); await until(async () => (await stack()) === null, 10_000, "stack empties"); }
    // Oldest first, so the migration is the newest request and in front.
    const shotsReq = await ask("Screenshot the launch page", marketing.id, "AP screenshot");
    const onboarding = await ask("Ship the onboarding fix", mobile.id, "AP onboarding");
    await sleep(1_100);
    migrate = await ask("Run the staging migration", acme.id, "AP migrate");

    const queued = await until(async () => { const s = await stack(); return s && s.behind === 2 ? s : null; }, 15_000, "three stacked");
    check(`${mode}: three requests stack, the migration in front with the count`, queued.front.includes("pnpm db:migrate --env staging") && queued.front.includes("3 waiting"), queued.front);
    await shoot(`approvals-a-queued-${mode}`);

    // The quiet window forwards the real pointer, which may be moving somewhere else on the Mac and
    // take the hover back: hover again right before the capture, and keep only a capture that was
    // still fanned once it was taken.
    let fanned = null;
    for (let tries = 0; tries < 10 && !fanned; tries++) {
      await hover(true);
      await until(async () => (await stack())?.fanned, 5_000, "fanned");
      await sleep(150);
      const { data } = await c.send("Page.captureScreenshot", { format: "png" });
      const after = await stack();
      if (after?.fanned) { fanned = after; fs.writeFileSync(path.join(shots, `approvals-a-fanned-${mode}.png`), Buffer.from(data, "base64")); }
    }
    check(`${mode}: the pointer fans the stack, the older two on one line each`, fanned?.minis === 2, fanned);
    await hover(false);

    await deny(shotsReq); await deny(onboarding);
    const one = await until(async () => { const s = await stack(); return s && s.behind === 0 && !s.fanned ? s : null; }, 10_000, "one left");
    check(`${mode}: one request alone shows its wait, not a count`, !one.front.includes("waiting") && one.front.includes("Deny"), one.front);
    await shoot(`approvals-a-one-${mode}`);

    await evalIn(c, `[...document.querySelectorAll('section.ap button')].find((b) => b.textContent === 'Allow always').click()`);
    const always = await until(() => evalIn(c, `(() => { const radios = [...document.querySelectorAll('section.ap [role=radio]')];
      return radios.length ? radios.map((r) => r.textContent + (r.getAttribute('aria-checked') === 'true' ? ' (on)' : '')) : null; })()`), 5_000, "scope line");
    check(`${mode}: Allow always opens the scope line on the narrowest scope`, always.join(" | ") === "This command (on) | pnpm db:* | Any command", always);
    await shoot(`approvals-a-always-${mode}`);
    await evalIn(c, `[...document.querySelectorAll('section.ap button')].find((b) => b.textContent === 'Cancel').click()`);
    fs.writeFileSync(path.join(shots, `stack-${mode}.json`), JSON.stringify({ queued, fanned, one }, null, 2));
  }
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
  if (process.exitCode !== 1) fs.rmSync(scratch, { recursive: true, force: true });
  else console.error(`scratch kept for the log: ${scratch}`);
}
