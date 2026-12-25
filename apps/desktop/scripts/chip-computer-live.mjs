/**
 * Live check for the chip that picks a session's computer, and its project there
 * (run with: pnpm build && node apps/desktop/scripts/chip-computer-live.mjs; Linux CI).
 *
 * The BUILT app, quiet, on a scratch REALM_HOME, with two more realm-servers on their own scratch homes
 * standing in for computers it reaches on a tailnet name: `lab`, the same build, with one project, and
 * `old-box`, the same build answering an older version. Both run the scripted agent. Linux has no
 * Keychain for Realm's SSH key, so neither is reached through an SSH tunnel; the tunnel is the SSH layer
 * job's to check.
 *
 *   menu     the chip's menu on an untouched session: this Mac and both computers.
 *   project  `lab` picked; the project chip beside it, opened on lab's project.
 *   turn     the project picked and a message sent from the prompter: the turn runs on lab, in that
 *            project's folder, and its events come back.
 *   older    `old-box` picked for another session: the ask to update Realm there first.
 *
 * Every capture is taken dark and light. PNGs go to LIVE_OUT_DIR.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, handOverAppToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, electronBinary, freePort, launchLiveApp, serverEntry, sleep, until } from "./lib/live-app.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/chip-computer");
fs.mkdirSync(OUT_DIR, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-chip-computer-"));
const OLDER = "0.0.0";
// The same server bundle answering an older version: the version is a constant the build writes in.
const olderEntry = path.join(path.dirname(serverEntry), "main-older-live.js");

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params = {}) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/** A realm-server on its own home, as the app starts one: Electron's own binary run as Node. */
async function bootComputer(name, entry) {
  const home = path.join(scratch, name);
  fs.mkdirSync(home, { recursive: true });
  const port = await freePort();
  const child = spawn(electronBinary(), [entry], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", REALM_HOME: home, REALM_PORT: String(port), REALM_ENABLE_FAKE_AGENT: "1", REALM_APP_TOKEN_STDIN: "1" },
    stdio: ["pipe", "ignore", fs.openSync(path.join(scratch, `${name}.log`), "a")],
  });
  handOverAppToken(child, home);
  const token = await daemonToken(home, { timeoutMs: 60_000 });
  const api = rpc(port, token);
  await api.ready;
  return { name, home, port, token, child, api };
}

const computers = [];
let app = null, api = null, web = null;
const watchdog = setTimeout(() => { console.error("FAIL watchdog: six minutes"); void teardown().finally(() => process.exit(9)); }, 360_000);

async function teardown() {
  clearTimeout(watchdog);
  api?.close();
  await app?.stop().catch(() => {});
  for (const c of computers) { c.api.close(); c.child.kill("SIGKILL"); await stopDaemons(c.home, [c.child.pid]); }
  web?.kill();
  fs.rmSync(olderEntry, { force: true });
  fs.rmSync(scratch, { recursive: true, force: true });
}

const HELPERS = `globalThis.__live = { shown: (sel) => [...document.querySelectorAll(sel)].find((n) => n.checkVisibility({ opacityProperty: true }) && n.getBoundingClientRect().height > 0) ?? null, box: (n) => { const b = n.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; } }; void 0`;
const evalIn = (expr) => app.page.eval(`${HELPERS};\n${expr}`);

async function press(find) {
  const b = await evalIn(`(() => { const n = ${find}; if (!n) return null; n.scrollIntoView({ block: 'center' }); return __live.box(n); })()`);
  if (!b) throw new Error(`nothing to press: ${find}`);
  const at = { x: b.x + b.w / 2, y: b.y + b.h / 2, button: "left", clickCount: 1 };
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await app.page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
}
const menuRow = (label) => `[...document.querySelectorAll('.machine-menu [role^="menuitem"]')].find((r) => r.textContent.startsWith(${js(label)}))`;
const menuText = () => evalIn(`[...document.querySelectorAll('.machine-menu')].map((m) => m.textContent).join(" | ")`);

/** The box around everything `finds` names, with a margin, in each face. */
async function shots(tag, finds) {
  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => evalIn(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    await until(() => evalIn(`document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity)`), 10_000, `${mode} settles`);
    // The native window paints the ground under Realm's see-through layers, and a capture sees none of it.
    await evalIn(`(() => { const s = document.getElementById("live-ground") ?? document.head.appendChild(Object.assign(document.createElement("style"), { id: "live-ground" }));
      s.textContent = "html { background: var(--canvas) }"; return true; })()`);
    await sleep(400);
    const b = await evalIn(`(() => { const bs = [${finds.join(",")}].filter(Boolean).map(__live.box);
      const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y));
      return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y }; })()`);
    const r = await app.page.send("Page.captureScreenshot", { format: "png", clip: { x: Math.max(0, b.x - 24), y: Math.max(0, b.y - 24), width: b.w + 48, height: b.h + 48, scale: 2 } });
    const file = path.join(OUT_DIR, `${tag}-${mode}.png`);
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    console.log(`SCREENSHOT ${file}`);
  }
  await evalIn(`(() => { document.getElementById("live-ground")?.remove(); return true; })()`);
}
const COMPOSER = `document.querySelector('.composer-position')`;
const MENUS = `...document.querySelectorAll('.machine-menu')`;

async function openSession(id) {
  await until(() => evalIn(`!!document.querySelector('[data-session="${id}"]')`), 20_000, "the session row");
  await press(`document.querySelector('[data-session="${id}"]')`);
  await until(() => evalIn(`!!__live.shown('.strip-machine')`), 20_000, "the machine chip");
}

async function main() {
  const bundle = fs.readFileSync(serverEntry, "utf8");
  const stamped = bundle.match(/SERVER_VERSION = [^;\n]+;/g) ?? [];
  if (stamped.length !== 1) throw new Error(`the server bundle names SERVER_VERSION ${stamped.length} times`);
  fs.writeFileSync(olderEntry, bundle.replace(stamped[0], `SERVER_VERSION = ${js(OLDER)};`));

  const lab = await bootComputer("lab", serverEntry);
  computers.push(lab);
  const oldBox = await bootComputer("old-box", olderEntry);
  computers.push(oldBox);
  check("old-box answers the older version", (await oldBox.api.call("system.info")).version === OLDER);
  // lab's own project, made there as its app would.
  const labProfile = await lab.api.call("profiles.create", { name: "Lab" });
  const labSpace = await lab.api.call("spaces.create", { profileId: labProfile.id, name: "Lab" });
  const webRoot = path.join(lab.home, "code", "web-app");
  fs.mkdirSync(webRoot, { recursive: true });
  const project = await lab.api.call("projects.create", { spaceId: labSpace.id, name: "web-app", rootPath: webRoot });

  const httpPort = await freePort();
  web = spawn("python3", ["-m", "http.server", String(httpPort), "--bind", "127.0.0.1"], { cwd: path.join(desktopRoot, "out/renderer"), stdio: "ignore" });
  const rendererUrl = `http://127.0.0.1:${httpPort}/index.html`;
  await until(() => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");

  app = await launchLiveApp({
    name: "chip-computer", inspect: true, rendererUrl, timeoutMs: 60_000,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
    env: { HOME: path.join(scratch, "mac-user"), XDG_CONFIG_HOME: path.join(scratch, "mac-user", ".config"), SHELL: "/usr/bin/false", SSH_AUTH_SOCK: "", REALM_LIVE_SCRATCH: "1", REALM_HTML_MENUS: "1" },
  });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const profile = (await api.call("profiles.list"))[0];
  const space = await api.call("spaces.create", { profileId: profile.id, name: "Computers check" });
  await api.call("settings.set", { key: "ui.activeSpaceId", value: space.id });
  // His look, so the shots show the pane he sees rather than CI's GPU-less default wallpaper.
  const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
    "ui.backgroundOriginal": false, "ui.lowPower": false };
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });

  // Both computers as this Mac records one it has set up, with the token each gave it. With no
  // Keychain, the tokens stay in the home's 0600 file.
  const ids = { lab: `01KCH9${"0".repeat(19)}A`, "old-box": `01KCH9${"0".repeat(19)}B` };
  const db = await import("node:sqlite").then(({ DatabaseSync }) => new DatabaseSync(path.join(app.home, "realm.db")));
  for (const c of computers) {
    db.prepare(`INSERT INTO cloud_hosts (id, provider, driver, name, region, spec_json, endpoint_json, last_state, setup_state, created_at, updated_at)
      VALUES (?, 'existing', 'existing', ?, '', '{}', ?, 'running', 'ready', 1, 1)`).run(ids[c.name], c.name, js({ kind: "tailnet", hostname: "127.0.0.1", port: c.port }));
  }
  db.close();
  fs.writeFileSync(path.join(app.home, "host-tokens.json"), js({ version: 1, tokens: Object.fromEntries(computers.map((c) => [ids[c.name], c.token])) }), { mode: 0o600 });
  const hosts = (await api.call("hosts.list")).hosts;
  check("both computers are listed and can run a session", computers.every((c) => hosts.find((h) => h.id === ids[c.name])?.available), hosts.map((h) => [h.name, h.available]));

  await until(() => app.main.eval(`require("electron").BrowserWindow.getAllWindows().some((w) => w.isResizable() && !w.webContents.isLoading())`), 30_000, "the window's first load");
  await app.page.send("Page.reload");
  await until(() => evalIn(`document.readyState === "complete" && document.body.innerText.includes("Computers check")`), 30_000, "the window on its space");
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 2, mobile: false });
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await evalIn(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive'); hold();
    new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] });
    const banner = () => document.getElementById('live-scratch-banner')?.remove(); banner(); new MutationObserver(banner).observe(document.body, { childList: true }); return true; })()`);

  for (const c of computers) {
    const fit = await api.call("computers.version", { id: ids[c.name] }).then((r) => r.fit, (e) => e.message);
    check(`computers.version reaches ${c.name}`, fit === (c.name === "lab" ? "same" : "older"), fit);
  }

  // menu
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Ranking model" });
  await openSession(session.id);
  await press(`__live.shown('.strip-machine')`);
  await until(async () => (await menuText()).includes("old-box"), 10_000, "the chip's menu");
  check("the menu runs this session on this Mac, lab or old-box", /Run this session on/.test(await menuText()) && await evalIn(`!${menuRow("lab")}.disabled && !${menuRow("old-box")}.disabled`));
  await shots("1-menu", [COMPOSER, MENUS]);

  // project
  await press(menuRow("lab"));
  await until(() => evalIn(`__live.shown('.strip-machine')?.textContent.includes("lab")`), 45_000, "the chip on lab");
  check("lab is picked, with no project yet", (await api.call("sessions.get", { id: session.id })).host === ids.lab
    && await evalIn(`__live.shown('.strip-host-project')?.textContent.includes("No project yet")`));
  await press(`__live.shown('.strip-host-project')`);
  await until(async () => (await menuText()).includes("web-app"), 15_000, "lab's projects");
  check("the project chip lists lab's project with its folder there", (await menuText()).includes(webRoot), await menuText());
  await shots("2-project", [COMPOSER, MENUS]);

  // turn
  await press(menuRow("web-app"));
  await until(() => evalIn(`__live.shown('.strip-host-project')?.textContent.includes("web-app")`), 10_000, "the project chip on web-app");
  await evalIn(`(() => { const t = document.querySelector('.composer-input'); t.focus(); return true; })()`);
  await app.page.send("Input.insertText", { text: "Where does the ranking model run?" });
  await press(`document.querySelector('.composer-send')`);
  const mirrored = async () => (await api.call("sessions.events", { id: session.id, afterSeq: 0, limit: 500 })).map((e) => e.event);
  await until(async () => { const evs = await mirrored(); return evs.some((e) => e.type === "user_message") && (await api.call("sessions.get", { id: session.id })).status === "idle" && evs.some((e) => e.type === "status" && e.payload.status === "running"); }, 60_000, "the turn on lab");
  const there = (await lab.api.call("sessions.listAll", {})).find((s) => s.title === "Ranking model");
  const full = there ? await lab.api.call("sessions.get", { id: there.id }) : null;
  check("the turn ran on lab, in web-app's folder there", full?.projectId === project.id && full?.cwd === webRoot, full && { projectId: full.projectId, cwd: full.cwd });
  check("its events came back to this Mac", (await mirrored()).filter((e) => e.type === "user_message").length === 1);
  check("the chip keeps a session that has run where it is", await (async () => {
    await until(async () => {
      if ((await menuText()).includes("old-box")) return true;
      await press(`__live.shown('.strip-machine')`);
      await sleep(500);
      return (await menuText()).includes("old-box");
    }, 15_000, "the menu again");
    const locked = await evalIn(`${menuRow("old-box")}.disabled`);
    await app.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    return locked;
  })());
  await sleep(300);
  await shots("3-turn", ["document.body"]);

  // older
  const second = (await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Nightly evals" })).session;
  await openSession(second.id);
  await press(`__live.shown('.strip-machine')`);
  await until(async () => (await menuText()).includes("old-box"), 10_000, "the chip's menu");
  await press(menuRow("old-box"));
  const ask = `document.querySelector('[role="dialog"][aria-label="Update Realm on old-box first?"]')`;
  await until(() => evalIn(`!!${ask}`), 15_000, "the ask");
  const askText = await evalIn(`${ask}.textContent`);
  check("old-box asks first, naming its version", askText.includes(`old-box has Realm ${OLDER}, older than this Mac's.`), askText);
  check("the session stays on this Mac while it asks", (await api.call("sessions.get", { id: second.id })).host === "local");
  await shots("4-older", [ask]);
  await press(`[...${ask}.querySelectorAll('button')].find((b) => b.textContent === "Use it anyway")`);
  await until(async () => (await api.call("sessions.get", { id: second.id })).host === ids["old-box"], 10_000, "Use it anyway");
  check("Use it anyway puts the session on old-box", true);
}

try {
  await main();
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
  const r = await app?.page.send("Page.captureScreenshot", { format: "png" }).catch(() => null);
  if (r) fs.writeFileSync(path.join(OUT_DIR, "failed.png"), Buffer.from(r.data, "base64"));
  console.error(`toasts: ${await app?.page.eval(`[...document.querySelectorAll('[role="status"], [role="alert"], .toast')].map((n) => n.textContent).join(" | ")`).catch(() => "")}`);
} finally {
  await teardown();
}
