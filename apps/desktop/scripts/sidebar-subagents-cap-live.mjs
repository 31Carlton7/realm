/**
 * Live check for the sidebar's cap on a session's sub-agents (run with: pnpm build && node apps/desktop/scripts/sidebar-subagents-cap-live.mjs)
 *
 * Boots the BUILT app on a scratch REALM_HOME with the scripted agent, and sends one session the
 * script that starts the harness's own agents three times: nine sub-agents, six of them still
 * running. Checks, in the window:
 *
 *   1. Five rows under the session, the running ones first, then "Show all 9" straight after them.
 *   2. Show all opens the session's Agents tab on the list, not on one sub-agent.
 *
 * Captured dark and light. Ports: LIVE_SERVER_PORT (8788), LIVE_CDP_PORT (9223). Screenshots go to
 * LIVE_OUT_DIR. Kills only what listens on its own ports.
 */
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { reapPort, spawnLiveElectron } from "./lib/live-app.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9223);
const SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8788);
const OUT_DIR = process.env.LIVE_OUT_DIR ?? os.tmpdir();
fs.mkdirSync(OUT_DIR, { recursive: true });
const scratchRoot = process.env.LIVE_SCRATCH_DIR ?? os.tmpdir();
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.mkdtempSync(path.join(scratchRoot, "realm-sidebar-subagents-cap-live-"));
const home = path.join(scratch, "home");
const VIEWPORT = { width: 1440, height: 900 };
const OUT = (tag) => path.join(OUT_DIR, `sidebar-subagents-cap-${process.env.LIVE_TAG ?? "after"}-${tag}.png`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let electron = null;
let api = null;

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

/** The rows nested under the session in focus, in order: each sub-agent's name and the Show all. */
const nested = (c) => evalIn(c, `[...document.querySelectorAll('.sb-subagent-row, .sb-subagent-row + .sb-more, .sb-more')]
  .filter((el) => el.matches('.sb-subagent-row') || el.previousElementSibling?.matches('.sb-subagent-row'))
  .map((el) => el.matches('.sb-more') ? 'more:' + el.textContent : el.getAttribute('aria-label'))`);
const sidebarClip = (c) => evalIn(c, `(() => { const r = document.querySelector('.sb-list').getBoundingClientRect(); return { x: 0, y: 0, width: Math.round(r.right) + 1, height: Math.min(innerHeight, 560) }; })()`);

async function both(c, tag) {
  for (const face of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: face });
    await until(() => evalIn(c, `document.documentElement.dataset.mode === ${JSON.stringify(face)}`), 5_000, `${face} mode`).catch(() => note("mode not applied", face));
    await sleep(400);
    await shot(c, `${tag}-${face}`, await sidebarClip(c));
  }
  await api.call("settings.set", { key: "ui.theme", value: "dark" });
}

async function main() {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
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
  const [lead] = await api.call("sessions.list", { spaceId: space.id });
  await api.call("sessions.setAgent", { id: lead.id, agentKind: "fake" });
  await api.call("sessions.send", { id: lead.id, text: "hello", attachments: [], mentions: [] });
  await sleep(2000);
  // Each turn starts one quick Task (done in the turn) and two background agents that run on.
  for (let i = 0; i < 3; i++) {
    await api.call("sessions.send", { id: lead.id, text: "Restart the stalled agents.", attachments: [], mentions: [] });
    await until(async () => (await api.call("sessions.list", { spaceId: space.id })).find((s) => s.id === lead.id)?.status !== "running", 20_000, "turn end").catch(() => null);
    await sleep(1500);
  }
  const leadItem = (await api.call("items.list", { spaceId: space.id })).find((i) => i.refId === lead.id);
  await api.call("items.update", { id: leadItem?.id, title: "Add rate limiting to the API" }).catch((e) => note("rename refused", String(e)));
  await until(async () => (await nested(c)).some((r) => r.startsWith("more:")), 20_000, "Show all")
    .catch(async (e) => { note("window at timeout", await evalIn(c, `document.body.innerText.slice(0, 800)`)); await shot(c, "debug"); throw e; });
  await sleep(800);

  // ── 1. Five rows, running first, then Show all ──
  const rows = await nested(c);
  note("nested rows", rows);
  const subs = rows.filter((r) => !r.startsWith("more:"));
  check("five sub-agent rows under the session", subs.length === 5, subs);
  check("the running ones come first", subs.every((s) => s.endsWith("Working")), subs);
  check("Show all names every sub-agent and comes straight after the rows", rows[5] === "more:Show all 9", rows);
  await both(c, "1-capped");
  await shot(c, "1-capped-window-dark");

  // ── 2. Show all opens the Agents tab on the list ──
  await evalIn(c, `(() => { [...document.querySelectorAll('.sb-subagent-row + .sb-more')][0].click(); return true; })()`);
  const tab = await until(() => evalIn(c, `document.querySelectorAll('.subagent-card').length`), 8_000, "agents tab").catch(() => 0);
  check("Show all opens the Agents tab on every sub-agent, not on one", tab > 0 && !(await evalIn(c, `!!document.querySelector('.subagent-view-title')`)), tab);
  await sleep(800);
  for (const face of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: face });
    await until(() => evalIn(c, `document.documentElement.dataset.mode === ${JSON.stringify(face)}`), 5_000, `${face} mode`).catch(() => note("mode not applied", face));
    await sleep(400);
    await shot(c, `2-show-all-window-${face}`);
  }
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
  for (const p of [SERVER_PORT, CDP_PORT]) reapPort(p);
  fs.rmSync(scratch, { recursive: true, force: true });
}

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { void teardown().finally(() => process.exit(130)); });
await main().catch((e) => { process.exitCode = 1; console.error(`FAIL ${e?.stack ?? e}`); }).finally(teardown);
