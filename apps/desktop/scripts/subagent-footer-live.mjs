/**
 * Live check for the sub-agent viewer's foot and its one way in (#993, #994)
 * (run with: pnpm build && node apps/desktop/scripts/subagent-footer-live.mjs)
 *
 * Boots the BUILT app on a scratch REALM_HOME, as a hidden scratch window, with the scripted agent
 * standing in for Claude and Codex, so nothing reaches an account. The lead fans out the theme work;
 * one child ("Tidy the Settings copy…") is then given a long reply and set working again. Checks:
 *
 *   1. Peek at the child from its sidebar row's menu lands in the lead's Agents tab, in the kept
 *      viewer, and opens no peek pane of its own.
 *   2. Its foot: the working state, Back and Stop on one row; the message field on the session
 *      prompter's card, no wider than the prompter and centred in the viewer.
 *   3. A draft typed to it and the log's scrollTop both come back after the side panel shows another
 *      tab and then the Agents tab again.
 *   4. A teammate added to the lead shows its brief as written, without "# Joining as a teammate".
 *
 * Captures the whole viewer and the footer crop, dark and light. Ports: REALM_PORT (8788) /
 * REALM_DEVTOOLS_PORT (9223), or LIVE_SERVER_PORT / LIVE_CDP_PORT. Screenshots go to LIVE_OUT_DIR.
 * Kills only what listens on its own ports, and deletes its scratch home.
 */
import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { spawnLiveElectron } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const UNTHROTTLED = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"];
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? process.env.REALM_DEVTOOLS_PORT ?? 9223);
const SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? process.env.REALM_PORT ?? 8788);
const OUT_DIR = process.env.LIVE_OUT_DIR ?? os.tmpdir();
fs.mkdirSync(OUT_DIR, { recursive: true });
const scratchRoot = process.env.LIVE_SCRATCH_DIR ?? os.tmpdir();
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.mkdtempSync(path.join(scratchRoot, "realm-subagent-footer-live-"));
const home = path.join(scratch, "home");
const VIEWPORT = { width: 1560, height: 940 };
const OUT = (tag) => path.join(OUT_DIR, `subagent-footer-${tag}.png`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let electron = null;
/** Set once both ports were free: only then are they this run's to reap. */
let ownsPorts = false;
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
      REALM_HOME: home, REALM_PORT: String(SERVER_PORT), REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"),
      REALM_ENABLE_FAKE_AGENT: "1", REALM_LIVE_SCRATCH: "1",
      // Claude and Codex are the scripted agent: the lead, every child, and onboarding's session.
      REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1",
      LIVE_USER_DATA: path.join(scratch, "userData"), LIVE_MAIN: mainEntry,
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
  const awake = () => evalIn(c, `(() => { const r = document.documentElement; r.removeAttribute("data-window-inactive");
    new MutationObserver(() => r.hasAttribute("data-window-inactive") && r.removeAttribute("data-window-inactive")).observe(r, { attributes: true }); return true; })()`);
  await awake();

  await setupLiveSpace({ eval: (e) => evalIn(c, e) }, "Realm");
  await until(() => evalIn(c, `!!document.querySelector('.composer')`), 30_000, "composer");
  await awake();

  api = rpc(SERVER_PORT, await daemonToken(home));
  await api.ready;
  const [space] = await api.call("spaces.list", {});
  await api.call("agents.probe", { force: false });
  // First run ends on a ready space holding its own session; its first prompt is the lead's.
  const [ready] = await api.call("sessions.list", { spaceId: space.id });
  const lead = ready.id;
  await api.call("sessions.send", { id: lead, text: "Orchestrate the theme work.", attachments: [], mentions: [] });
  // ── The fan-out, then one child given a long reply and set working again ─────────────────
  const kids = await until(async () => { const k = (await api.call("delegation.children", { sessionId: lead })).children; return k.length === 4 ? k : null; }, 30_000, "four children");
  const tidy = kids.find((k) => k.goal?.startsWith("Tidy")).session;
  // The two children that ask are answered, so no request card stands over the viewer in the captures.
  for (const k of kids.filter((x) => !x.goal?.startsWith("Tidy") && !x.goal?.startsWith("Survey"))) {
    const request = await until(async () => (await api.call("sessions.events", { id: k.session.id, afterSeq: 0, limit: 2000 }))
      .find((e) => e.event.type === "permission_request")?.event.payload, 30_000, `${k.goal} asks`);
    await until(async () => (await api.call("sessions.get", { id: k.session.id }))?.status === "waiting_permission", 30_000, `${k.goal} waits`);
    await api.call("sessions.respondPermission", { id: k.session.id, requestId: request.requestId, decision: "deny" });
  }
  const idle = (id) => until(async () => (await api.call("sessions.get", { id }))?.status === "idle", 60_000, `${id} idle`);
  await idle(tidy.id);
  await api.call("sessions.send", { id: tidy.id, text: "stream slowly", attachments: [], mentions: [] });
  await idle(tidy.id);
  await api.call("sessions.send", { id: tidy.id, text: "stream slowly", attachments: [], mentions: [] });
  await idle(tidy.id);
  await api.call("sessions.send", { id: tidy.id, text: "stream slowly", attachments: [], mentions: [] });
  await idle(tidy.id);
  await api.call("sessions.send", { id: tidy.id, text: "keep working", attachments: [], mentions: [] });
  await until(async () => (await api.call("sessions.get", { id: tidy.id }))?.status === "running", 20_000, "the child working");
  const title = (await api.call("sessions.get", { id: tidy.id })).title;
  note("child", { title });

  // 1. The peek route: the space page's session list, where a sub-agent's row peeks (SessionsList).
  await evalIn(c, `(() => { document.querySelector('button.sb-space-open')?.click(); return true; })()`);
  await until(() => evalIn(c, `!!document.querySelector('input[name^="space-page-tab"][value="sessions"]')`), 10_000, "space page");
  await evalIn(c, `(() => { document.querySelector('input[name^="space-page-tab"][value="sessions"]').click(); return true; })()`);
  const agentRow = `[...document.querySelectorAll('.space-sessions-open')].find((b) => (b.getAttribute('aria-label') ?? '').startsWith(${JSON.stringify(title)}))`;
  await until(() => evalIn(c, `!!document.querySelector('button[aria-label^="Show "][aria-label*=" of "]')`), 10_000, "a lead with agents");
  await evalIn(c, `(() => { document.querySelector('button[aria-label^="Show "][aria-label*=" of "]').click(); return true; })()`);
  await until(() => evalIn(c, `!!${agentRow}`), 10_000, "the child's row");
  note("peek route row", await evalIn(c, `${agentRow}.getAttribute('aria-label')`));
  await evalIn(c, `(() => { ${agentRow}.click(); return true; })()`);
  await sleep(1500);
  const landed = await evalIn(c, `({ viewer: document.querySelector('#side-panel .subagent-view .subagent-view-title')?.textContent ?? null,
    peekPane: !!document.querySelector('.session-pane[data-peek]'), peekTab: !!document.querySelector('.pane-tab[data-peek]') })`);
  check("Peek at a sub-agent opens the kept viewer in its lead's Agents tab, and no peek of its own", landed.viewer !== null && !landed.peekPane && !landed.peekTab, landed);
  if (!landed.viewer) {
    for (const face of ["dark", "light"]) {
      await evalIn(c, `(() => { document.documentElement.dataset.mode = ${JSON.stringify(face)}; return true; })()`);
      await sleep(600);
      await shot(c, `peek-${face}`, "#side-panel");
    }
    await evalIn(c, `(() => { document.documentElement.dataset.mode = "dark"; return true; })()`);
    // The rest needs the viewer: open it the ordinary way so the remaining checks still report.
    await evalIn(c, `(() => { [...document.querySelectorAll('.transcript .delegation-line .tool-row')].find((b) => b.getAttribute('aria-label').includes('Tidy'))?.click(); return true; })()`);
    await until(() => evalIn(c, `!!document.querySelector('#side-panel .subagent-view-compose input')`), 10_000, "viewer");
  }
  await sleep(800);

  // 2. The foot.
  const scrollEnd = `(() => { const t = document.querySelector('.subagent-view .transcript'); t.scrollTop = t.scrollHeight; return true; })()`;
  await evalIn(c, scrollEnd);
  await sleep(600);
  const foot = await evalIn(c, `(() => {
    const view = document.querySelector('.subagent-view').getBoundingClientRect();
    const row = document.querySelector('.subagent-view-return');
    const stop = [...document.querySelectorAll('.subagent-view button')].find((b) => /^Stop /.test(b.getAttribute('aria-label') ?? ''));
    const back = [...document.querySelectorAll('.subagent-view button')].find((b) => /^Back to /.test(b.textContent));
    const work = document.querySelector('.subagent-view .msg-working');
    const card = document.querySelector('.subagent-view-compose').getBoundingClientRect();
    const r = (el) => el ? el.getBoundingClientRect() : null;
    const mid = (b) => b ? Math.round(b.top + b.height / 2) : null;
    const rs = r(stop), rb = r(back), rw = r(work);
    const overlap = (a, b) => !!a && !!b && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
    return { rowMids: [mid(rw), mid(rb), mid(rs)], overlap: overlap(rw, rb) || overlap(rb, rs), stopClass: stop?.className ?? null,
      stopInRow: !!stop && !!row && row.contains(stop),
      cardWidth: Math.round(card.width), viewWidth: Math.round(view.width),
      centring: Math.round((card.left - view.left) - (view.right - card.right)) };
  })()`);
  note("foot", foot);
  const [w, b, s] = foot.rowMids;
  check("the working state, Back and Stop sit on one row, none over another", w !== null && b !== null && s !== null && Math.abs(w - b) <= 2 && Math.abs(b - s) <= 2 && !foot.overlap, foot);
  check("Stop is the session prompter's stop button", foot.stopInRow && /composer-send/.test(foot.stopClass ?? ""), foot.stopClass);
  check("the message card is centred and narrower than the pane", foot.cardWidth < foot.viewWidth - 40 && Math.abs(foot.centring) <= 2, foot);
  for (const face of ["dark", "light"]) {
    await evalIn(c, `(() => { document.documentElement.dataset.mode = ${JSON.stringify(face)}; return true; })()`);
    await sleep(600);
    await shot(c, `viewer-${face}`, ".subagent-view");
    await shot(c, `footer-${face}`, ".subagent-view", ".subagent-view-return");
  }
  await evalIn(c, `(() => { document.documentElement.dataset.mode = "dark"; return true; })()`);

  // 3. Draft and scroll, across a tab switch.
  const DRAFT = "Keep the row's note to one line";
  await evalIn(c, fill(".subagent-view-compose input", DRAFT));
  const geom = await evalIn(c, `(() => { const t = document.querySelector('.subagent-view .transcript'); return { h: t.scrollHeight, v: t.clientHeight }; })()`);
  const target = Math.max(1, Math.round((geom.h - geom.v) / 3));
  check("the log is long enough to scroll", geom.h - geom.v > 80, geom);
  await evalIn(c, `(() => { const t = document.querySelector('.subagent-view .transcript'); t.scrollTop = ${target}; t.dispatchEvent(new Event('scroll')); return true; })()`);
  await sleep(400);
  const before = await evalIn(c, `({ top: Math.round(document.querySelector('.subagent-view .transcript').scrollTop), text: document.querySelector('.subagent-view-compose input').value })`);
  note("before the switch", before);
  // Another tab of the side panel: a new tab, from its "+".
  await evalIn(c, `(() => { document.querySelector('#side-panel .pane-tabs-add')?.click(); return true; })()`);
  await sleep(500);
  const menuItems = await evalIn(c, `[...document.querySelectorAll('.menu [role=menuitem]')].map((b) => b.textContent)`);
  if (menuItems.length) await evalIn(c, `(() => { const items = [...document.querySelectorAll('.menu [role=menuitem]')]; (items.find((b) => /Documents/.test(b.textContent)) ?? items[0]).click(); return true; })()`);
  await until(() => evalIn(c, `!document.querySelector('#side-panel .subagent-view')`), 10_000, "another tab in front");
  await sleep(600);
  await evalIn(c, `(() => { const t = [...document.querySelectorAll('#side-panel .pane-tab [role=tab]')].find((x) => /Sub-agents|Agents/.test(x.textContent)); t?.click(); return !!t; })()`);
  await until(() => evalIn(c, `!!document.querySelector('#side-panel .subagent-view-compose input')`), 10_000, "back on the viewer");
  await sleep(1200);
  const after = await evalIn(c, `({ top: Math.round(document.querySelector('.subagent-view .transcript').scrollTop), text: document.querySelector('.subagent-view-compose input').value })`);
  note("after the switch", after);
  check("the draft comes back after the tab switch", after.text === DRAFT, { before: before.text, after: after.text });
  check("the log's scrollTop comes back after the tab switch", Math.abs(after.top - before.top) <= 2 && before.top > 0, { before: before.top, after: after.top });

  // 4. A teammate's brief shows the line the person wrote, not the context Realm adds under it.
  const BRIEF = "Add the font-size picker beside the theme";
  const { childId: mate } = await api.call("delegation.addTeammate", { sessionId: lead, brief: BRIEF });
  await idle(mate);
  // Opened from its sidebar row, the other way in to the one viewer.
  const mateRow = `[...document.querySelectorAll('.sb-subagent-row')].find((r) => (r.getAttribute('aria-label') ?? '').startsWith('Add the font-size picker'))`;
  await until(() => evalIn(c, `!!${mateRow}`), 15_000, "the teammate's row");
  await evalIn(c, `(() => { ${mateRow}.click(); return true; })()`);
  await until(() => evalIn(c, `/font-size/.test(document.querySelector('.subagent-view-title')?.textContent ?? '')`), 10_000, "the teammate in the viewer");
  const brief = await until(() => evalIn(c, `document.querySelector('.subagent-view .subagent-view-brief')?.textContent ?? null`), 10_000, "the teammate's brief").catch(() => null);
  note("brief", brief);
  check("a teammate's brief shows only what was written", (brief ?? "").includes(BRIEF) && !/Joining as a teammate|no conversation yet|added you to it/.test(brief ?? ""), brief);
  for (const face of ["dark", "light"]) {
    await evalIn(c, `(() => { document.documentElement.dataset.mode = ${JSON.stringify(face)}; return true; })()`);
    await sleep(600);
    await shot(c, `brief-${face}`, ".subagent-view-brief");
  }
}

/** The window's material is not in the DOM, so a capture composites the translucent grounds over
 *  nothing and the PNG comes out see-through — measured: the sidebar at alpha 140. For the capture
 *  alone the root is painted with a ground that stands in for the material over a plain wallpaper,
 *  dark or light as the face is, and put back after. */
async function shot(c, tag, frameSel, cropFrom) {
  await evalIn(c, `(() => { const r = document.documentElement; const b = document.getElementById('live-scratch-banner'); if (b) b.style.display = 'none'; r.style.background = r.dataset.mode === "light" ? "#e9e9ec" : "#17181b"; return true; })()`);
  try {
    const clip = frameSel ? await evalIn(c, `(() => { const f = document.querySelector(${JSON.stringify(frameSel)}).getBoundingClientRect();
      const from = ${JSON.stringify(cropFrom ?? null)}; const top = from ? Math.max(f.top, document.querySelector(from).getBoundingClientRect().top - 16) : f.top;
      return { x: f.left, y: top, width: f.width, height: f.bottom - top, scale: 1 }; })()`) : undefined;
    const { data } = await c.send("Page.captureScreenshot", { format: "png", ...(clip ? { clip } : {}) });
    fs.writeFileSync(OUT(tag), Buffer.from(data, "base64"));
    console.log(`SCREENSHOT ${tag} ${OUT(tag)}`);
  } catch (e) { note("screenshot failed", String(e)); }
  await evalIn(c, `(() => { document.documentElement.style.background = ""; const b = document.getElementById('live-scratch-banner'); if (b) b.style.display = ''; return true; })()`);
}

async function teardown() {
  try { await api?.call("daemon.stop", {}); } catch { /* going anyway */ }
  api?.close();
  electron?.kill("SIGKILL");
  await sleep(500);
  if (ownsPorts) await stopDaemons(home);
  if (ownsPorts) for (const p of [SERVER_PORT, CDP_PORT]) killPort(p);
  fs.rmSync(scratch, { recursive: true, force: true });
}

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { void teardown().finally(() => process.exit(130)); });
await main().catch((e) => { process.exitCode = 1; console.error(`FAIL ${e?.stack ?? e}`); }).finally(teardown);
