/**
 * Live check for "Group sessions by" (run with: pnpm build && node apps/desktop/scripts/group-sessions-live.mjs)
 *
 * Boots the BUILT app on a scratch REALM_HOME with the scripted agent for every engine, makes a space
 * with a team (two of whom have started sessions) and three sessions of the person's own, then opens
 * the column title's ··· and groups the sessions by each of Project, Where it runs and Teammate,
 * capturing every state in dark and light. LIVE_BEFORE=1 only captures the menu and the column, for a
 * build without the grouping. Ports: LIVE_SERVER_PORT (8788), LIVE_CDP_PORT (9223); a port already in
 * use is refused, never taken over. Shots go to LIVE_OUT_DIR.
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
const scratch = fs.mkdtempSync(path.join(scratchRoot, "realm-group-sessions-live-"));
const home = path.join(scratch, "home");
const VIEWPORT = { width: 1280, height: 800 };
const BEFORE = process.env.LIVE_BEFORE === "1";
const OUT = (tag) => path.join(OUT_DIR, `group-sessions-${BEFORE ? "before" : "after"}-${tag}.png`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let electron = null;
let api = null;
/** Set once both ports were free and this run took them: only then are they this run's to reap. */
let ownsPorts = false;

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
  const errors = [];
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
    else if (msg.method === "Runtime.exceptionThrown") errors.push(msg.params.exceptionDetails?.exception?.description ?? "exception");
  });
  return {
    ready, errors,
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

const settled = (c) => evalIn(c, `Promise.race([
  Promise.all(document.getAnimations().filter((a) => a.playState === "running" && Number.isFinite(a.effect?.getComputedTiming().endTime)).map((a) => a.finished.catch(() => null))),
  new Promise((r) => setTimeout(r, 2000)),
]).then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))).then(() => true)`);

/** The centre of the first element matching `selector` whose text starts with `text`. */
const centre = (c, selector, text = "") => evalIn(c, `(() => {
  const el = [...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.trim().startsWith(${JSON.stringify(text)}));
  if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
async function pointerTo(c, at) {
  await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x - 6, y: at.y });
  await c.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
}
async function clickAt(c, at) {
  await pointerTo(c, at);
  await c.send("Input.dispatchMouseEvent", { type: "mousePressed", x: at.x, y: at.y, button: "left", clickCount: 1 });
  await c.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: at.x, y: at.y, button: "left", clickCount: 1 });
}

async function main() {
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  ownsPorts = true;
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
      // The OS menus cannot be driven or captured over CDP; the app draws its own.
      REALM_HTML_MENUS: "1",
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
  await sleep(1200);
  for (let i = 0; i < 10 && await evalIn(c, `!!document.querySelector('form.onboarding')`); i++) {
    await evalIn(c, `(() => { document.querySelector('form.onboarding')?.requestSubmit(); return true; })()`);
    await sleep(1500);
  }
  await until(() => evalIn(c, `!document.querySelector('form.onboarding')`), 60_000, "the window after first run");
  await sleep(1200);

  api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  await api.call("spaces.update", { id: space.id, name: "Acme API", color: "#7c5cff" });
  for (const s of await api.call("sessions.list", { spaceId: space.id })) {
    await api.call("sessions.setAgent", { id: s.id, agentKind: "fake" });
    await api.call("sessions.send", { id: s.id, text: "Hello", attachments: [], mentions: [] });
  }
  await until(() => evalIn(c, `!!document.querySelector('.rail-btn.rail-destination')`), 30_000, "the rail");

  // The team, and the sessions: three of the person's own, and two the team started.
  const make = (input) => api.call("teammates.create", { spaceId: space.id, agentKind: "claude", brief: "", ...input });
  await make({ name: "Lead", lead: true, icon: { shape: "circle", color: "graphite" } });
  const cto = await make({ name: "cto", handle: "cto", icon: { shape: "hexagon", color: "blue" } });
  const design = await make({ name: "design engineer", handle: "design-engineer", icon: { shape: "flower", color: "pink" } });
  const start = async (title) => (await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title, permissionMode: "default" })).session.id;
  for (const title of ["Write the release notes", "Fix the flaky login test", "Add rate limiting to the API"]) { await start(title); await sleep(50); }
  const tasks = [[await start("cto - sqlite search"), cto.id], [await start("cto - index the docs"), cto.id], [await start("design-engineer - icon set"), design.id]];
  // No RPC starts a session as a teammate's, so the scratch database is told whose they are.
  const db = path.join(home, "realm.db");
  for (const [id, mate] of tasks) execFileSync("sqlite3", [db, `UPDATE sessions SET teammate_id = '${mate}' WHERE id = '${id}'`]);
  await c.send("Page.reload", {});
  await until(() => evalIn(c, `!!document.querySelector('.sb-space-more')`), 30_000, "the column after reload");
  await evalIn(c, awake);
  await sleep(1500);

  const theme = async (mode) => { await api.call("settings.set", { key: "ui.theme", value: mode }); await sleep(800); };
  const more = () => centre(c, ".sb-space-more");
  const openMenu = async () => {
    await clickAt(c, await more());
    await until(() => evalIn(c, `!!document.querySelector('.menu[role="menu"]')`), 5_000, "the ··· menu");
    await sleep(200);
  };
  const closeMenus = async () => {
    for (let i = 0; i < 3 && await evalIn(c, `!!document.querySelector('.menu')`); i++) {
      await c.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await sleep(250);
    }
  };
  const groupBy = async (label) => {
    await openMenu();
    await pointerTo(c, await centre(c, '.menu [role="menuitem"]', "Group sessions by"));
    await until(() => evalIn(c, `!!document.querySelector('.menu[aria-label="Group sessions by"]')`), 5_000, "the submenu");
    await sleep(150);
    await clickAt(c, await centre(c, '.menu[aria-label="Group sessions by"] [role="menuitemcheckbox"]', label));
    await sleep(600);
    await until(() => evalIn(c, `!document.querySelector('.menu')`), 5_000, "both menus gone");
  };
  const captions = () => evalIn(c, `[...document.querySelectorAll('.sb-section .group-label')].map((g) => g.textContent.trim())`);

  for (const mode of ["dark", "light"]) {
    await theme(mode);
    await shot(c, `column-${mode}`);
    await openMenu();
    await shot(c, `menu-${mode}`);
    if (!BEFORE) {
      const row = await evalIn(c, `(() => { const r = [...document.querySelectorAll('.menu [role="menuitem"]')][0]; return r ? { text: r.textContent, value: r.querySelector('.menu-value')?.textContent } : null; })()`);
      check(`${mode}: the menu leads with "Group sessions by", naming Project`, row?.text.startsWith("Group sessions by") && row.value === "Project", row);
      await pointerTo(c, await centre(c, '.menu [role="menuitem"]', "Group sessions by"));
      await until(() => evalIn(c, `!!document.querySelector('.menu[aria-label="Group sessions by"]')`), 5_000, "the submenu");
      await pointerTo(c, await centre(c, '.menu[aria-label="Group sessions by"] [role="menuitemcheckbox"]', "Where it runs"));
      await sleep(200);
      const geo = await evalIn(c, `(() => {
        const [top, sub] = [document.querySelector('.menu:not([aria-label="Group sessions by"])'), document.querySelector('.menu[aria-label="Group sessions by"]')].map((m) => m.getBoundingClientRect());
        const row = [...document.querySelectorAll('.menu [role="menuitem"]')][0].getBoundingClientRect();
        const first = document.querySelector('.menu[aria-label="Group sessions by"] [role="menuitemcheckbox"]').getBoundingClientRect();
        return { gap: Math.round(sub.left - top.right), rowTop: Math.round(row.top), firstTop: Math.round(first.top) }; })()`);
      check(`${mode}: the submenu stands beside the menu, its first row level with the row that opened it`, geo.gap >= 0 && geo.gap <= 8 && Math.abs(geo.rowTop - geo.firstTop) <= 1, geo);
      await shot(c, `submenu-${mode}`);
    }
    await closeMenus();
  }
  if (BEFORE) return;

  await theme("dark");
  await groupBy("Where it runs");
  check("by where it runs, the sessions are headed by This Mac", JSON.stringify(await captions()) === JSON.stringify(["Team", "This Mac"]), await captions());
  for (const mode of ["dark", "light"]) { await theme(mode); await shot(c, `host-${mode}`); }
  await theme("dark");
  await groupBy("Teammate");
  const team = await evalIn(c, `[...document.querySelectorAll('.sb-teammate-sessions')].map((g) => [g.getAttribute('aria-label'), [...g.querySelectorAll('.item-title')].map((t) => t.textContent)])`);
  note("teammate groups", team);
  check("by teammate, each teammate's sessions are under its row", team.some(([l, t]) => l === "cto's sessions" && t.length === 2) && team.some(([l]) => l === "design engineer's sessions"), team);
  check("by teammate, the team comes first and then the person's own", JSON.stringify(await captions()) === JSON.stringify(["Team", "Your sessions"]), await captions());
  for (const mode of ["dark", "light"]) { await theme(mode); await shot(c, `teammate-${mode}`); }
  await theme("dark");
  await groupBy("Project");
  check("Project puts the column back as it was", JSON.stringify(await captions()) === JSON.stringify(["Team", "Sessions"]), await captions());
  const stored = await api.call("settings.get", { key: "ui.sidebarGroupBy" }).catch(() => null);
  note("stored", stored);
  check("no page exceptions along the way", c.errors.length === 0, c.errors.slice(0, 3));
}

/** The window's material is not in the DOM, so for the capture alone the root is painted with a
 *  ground that stands in for it, dark or light as the face is. */
async function shot(c, tag) {
  await settled(c);
  await evalIn(c, `(() => { const r = document.documentElement; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  try {
    const { data } = await c.send("Page.captureScreenshot", { format: "png" });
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
  if (ownsPorts) for (const p of [SERVER_PORT, CDP_PORT]) killPort(p);
  fs.rmSync(scratch, { recursive: true, force: true });
}

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { void teardown().finally(() => process.exit(130)); });
await main().catch((e) => { process.exitCode = 1; console.error(`FAIL ${e?.stack ?? e}`); }).finally(teardown);
