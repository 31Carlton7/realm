/**
 * Live check for a message sent to a stopped computer
 * (run with: pnpm build && node apps/desktop/scripts/stopped-send-live.mjs).
 *
 * The BUILT app, quiet, on a scratch REALM_HOME, with REALM_FAKE_CLOUD=gcp: its Google Cloud VM is an
 * entry in a map in the server, so nothing reaches Google or bills. Realm on the VM is a second
 * realm-server on its own scratch home running the scripted agent, reached on a tailnet name through a
 * proxy here that answers nothing while the VM is stopped, as a stopped VM's address does.
 *
 *   ran        a first message runs on lab-box and comes back.
 *   stopped    lab-box stopped; a second message sent from the prompter waits, and the line under the
 *              prompter says lab-box is stopped and offers Start. Nothing starts it.
 *   delivered  Start pressed: lab-box starts, and the message is sent there once, in order.
 *
 * Every capture is taken dark and light. PNGs go to LIVE_OUT_DIR.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { daemonToken, handOverAppToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, electronBinary, freePort, launchLiveApp, serverEntry, sleep, until } from "./lib/live-app.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/stopped-send");
fs.mkdirSync(OUT_DIR, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

/* STOPPED_VM_NAME=<a long name> runs the same flow with that name, in a 340 px pane. */
const NAME = process.env.STOPPED_VM_NAME ?? "lab-box";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-stopped-send-"));

/* The stand-in gcloud answers only what Google Cloud's status reads; the machine itself is the fake's. */
const bin = path.join(scratch, "bin");
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(bin, "gcloud"), `#!${process.execPath}
const said = process.argv.slice(2).filter((a) => a !== "--format=json" && a !== "--quiet").join(" ");
const out = (v) => { process.stdout.write(JSON.stringify(v)); process.exit(0); };
if (said.startsWith("auth list")) out([{ account: "you@example.com", status: "ACTIVE" }]);
if (said.startsWith("billing accounts list")) out([{ name: "billingAccounts/000000-AAAAAA-000000", displayName: "Google Cloud credits", open: true }]);
if (said.startsWith("billing projects list")) out([{ projectId: "realm-hosts", billingEnabled: true }]);
process.stderr.write("stand-in gcloud has no answer for: " + said + "\\n"); process.exit(2);
`, { mode: 0o755 });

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

/** Realm on the VM: a realm-server on its own home, as the app starts one, Electron's binary run as Node. */
async function bootComputer(name) {
  const home = path.join(scratch, name);
  fs.mkdirSync(home, { recursive: true });
  const port = await freePort();
  const child = spawn(electronBinary(), [serverEntry], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", REALM_HOME: home, REALM_PORT: String(port), REALM_ENABLE_FAKE_AGENT: "1", REALM_APP_TOKEN_STDIN: "1" },
    stdio: ["pipe", "ignore", fs.openSync(path.join(scratch, `${name}.log`), "a")],
  });
  handOverAppToken(child, home);
  const token = await daemonToken(home, { timeoutMs: 60_000 });
  const api = rpc(port, token);
  await api.ready;
  return { name, home, port, token, child, api };
}

/** The VM's address: passes connections through while it runs, and answers none while it is stopped. */
function vmAddress(to) {
  const open = new Set();
  const state = { up: true };
  const server = net.createServer((socket) => {
    if (!state.up) { socket.destroy(); return; }
    const there = net.connect(to, "127.0.0.1");
    open.add(socket);
    socket.on("close", () => open.delete(socket));
    socket.pipe(there).pipe(socket);
    socket.on("error", () => there.destroy());
    there.on("error", () => socket.destroy());
  });
  return {
    server, state,
    stop: () => { state.up = false; for (const s of open) s.destroy(); },
    start: () => { state.up = true; },
  };
}

let computer = null, address = null, app = null, api = null, web = null;
const watchdog = setTimeout(() => { console.error("FAIL watchdog: six minutes"); void teardown().finally(() => process.exit(9)); }, 360_000);

async function teardown() {
  clearTimeout(watchdog);
  api?.close();
  await app?.stop().catch(() => {});
  address?.server.close();
  if (computer) { computer.api.close(); computer.child.kill("SIGKILL"); await stopDaemons(computer.home, [computer.child.pid]); }
  web?.kill();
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
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
}
const button = (label) => `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${js(label)})`;

/** The session pane, in each face, on his look. */
async function shots(tag) {
  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => evalIn(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    await until(() => evalIn(`document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity)`), 10_000, `${mode} settles`);
    // The native window paints the ground under Realm's see-through layers, and a capture sees none of it.
    await evalIn(`(() => { const s = document.getElementById("live-ground") ?? document.head.appendChild(Object.assign(document.createElement("style"), { id: "live-ground" }));
      s.textContent = "html { background: var(--canvas) }"; return true; })()`);
    await sleep(400);
    const b = await evalIn(`__live.box(__live.shown('.session-pane'))`);
    const r = await app.page.send("Page.captureScreenshot", { format: "png", clip: { x: b.x, y: b.y, width: b.w, height: b.h, scale: 2 } });
    const file = path.join(OUT_DIR, `${tag}-${mode}.png`);
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    console.log(`SCREENSHOT ${file}`);
  }
  await evalIn(`(() => { document.getElementById("live-ground")?.remove(); return true; })()`);
}

async function sendFromPrompter(text) {
  await evalIn(`(() => { const t = __live.shown('.composer-input'); t.focus(); return true; })()`);
  await app.page.send("Input.insertText", { text });
  await press(`__live.shown('.composer-send')`);
}

async function main() {
  computer = await bootComputer("lab-box");
  address = vmAddress(computer.port);
  const addressPort = await freePort();
  await new Promise((res) => address.server.listen(addressPort, "127.0.0.1", res));

  const httpPort = await freePort();
  web = spawn("python3", ["-m", "http.server", String(httpPort), "--bind", "127.0.0.1"], { cwd: path.join(desktopRoot, "out/renderer"), stdio: "ignore" });
  const rendererUrl = `http://127.0.0.1:${httpPort}/index.html`;
  await until(() => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");

  app = await launchLiveApp({
    name: "stopped-send", inspect: true, rendererUrl, timeoutMs: 60_000,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
    env: { HOME: path.join(scratch, "mac-user"), XDG_CONFIG_HOME: path.join(scratch, "mac-user", ".config"), SHELL: "/usr/bin/false", SSH_AUTH_SOCK: "", PATH: `${bin}:${process.env.PATH}`,
      REALM_FAKE_CLOUD: "gcp", REALM_ENABLE_FAKE_AGENT: "1", REALM_LIVE_SCRATCH: "1", REALM_HTML_MENUS: "1" },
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

  const { hosts } = await api.call("cloud.hosts.add", { provider: "gcp", spaceId: space.id });
  const vm = hosts.find((h) => h.provider === "gcp");
  // lab-box as this Mac records a VM it has set up, reached on its tailnet name with the token Realm
  // there gave it. With no Keychain here, the token stays in the home's 0600 file.
  const db = await import("node:sqlite").then(({ DatabaseSync }) => new DatabaseSync(path.join(app.home, "realm.db")));
  db.prepare("UPDATE cloud_hosts SET name = ?, setup_state = 'ready', endpoint_json = ? WHERE id = ?").run(NAME, js({ kind: "tailnet", hostname: "127.0.0.1", port: addressPort }), vm.id);
  db.close();
  fs.writeFileSync(path.join(app.home, "host-tokens.json"), js({ version: 1, tokens: { [vm.id]: computer.token } }), { mode: 0o600 });

  await until(() => app.main.eval(`require("electron").BrowserWindow.getAllWindows().some((w) => w.isResizable() && !w.webContents.isLoading())`), 30_000, "the window's first load");
  await app.page.send("Page.reload");
  await until(() => evalIn(`document.readyState === "complete" && document.body.innerText.includes("Computers check")`), 30_000, "the window on its space");
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 2, mobile: false });
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await evalIn(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive'); hold();
    new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] });
    const banner = () => document.getElementById('live-scratch-banner')?.remove(); banner(); new MutationObserver(banner).observe(document.body, { childList: true }); return true; })()`);

  // ran
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Ranking model", host: vm.id });
  await until(() => evalIn(`!!document.querySelector('[data-session="${session.id}"]')`), 20_000, "the session row");
  await press(`document.querySelector('[data-session="${session.id}"]')`);
  await until(() => evalIn(`!!__live.shown('.composer-input')`), 20_000, "the prompter");
  const mirrored = async () => (await api.call("sessions.events", { id: session.id, afterSeq: 0, limit: 500 })).map((e) => e.event);
  const userMessages = async () => (await mirrored()).filter((e) => e.type === "user_message").map((e) => e.payload.text);
  const idle = async () => (await api.call("sessions.get", { id: session.id })).status === "idle";
  await sendFromPrompter("Where does the ranking model run?");
  await until(async () => (await userMessages()).length === 1 && (await idle()) && (await mirrored()).some((e) => e.type === "assistant_text"), 60_000, "the first turn on lab-box");
  check("ran: the first message ran on lab-box and came back", true);

  // stopped
  await api.call("computers.stop", { id: vm.id });
  address.stop();
  await sleep(500);
  await sendFromPrompter("Retrain on last week's data");
  await until(() => evalIn(`!!__live.shown('.composer-host-note')`), 30_000, "the stopped line");
  if (NAME !== "lab-box") await evalIn(`(() => { document.querySelector('.session-pane').style.cssText += ';width:340px;max-width:340px'; return true; })()`);
  const note = await evalIn(`__live.shown('.composer-host-note').textContent`);
  if (NAME !== "lab-box") {
    const fit = await evalIn(`(() => { const n = __live.shown('.composer-host-note'); const b = n.querySelector('button'); return b.getBoundingClientRect().right <= n.getBoundingClientRect().right + 0.5; })()`);
    check("stopped: with a long name in a narrow pane, Start stays inside the line", fit === true, fit);
  }
  check("stopped: the line under the prompter says lab-box is stopped and offers Start", note.includes(`${NAME} is stopped.`) && note.includes("Start"), note);
  const bubble = await evalIn(`__live.shown('.msg-held')?.textContent ?? ""`);
  check("stopped: the message shows as waiting to send", bubble.includes("Retrain on last week's data") && bubble.includes("Waiting to send"), bubble);
  check("stopped: nothing was sent to lab-box", (await userMessages()).length === 1, await userMessages());
  const held = await api.call("sessions.held", { id: session.id });
  check("stopped: sessions.held says stopped, with the message", held?.stopped === true && held.sends.length === 1, held);
  await sleep(3_000);
  check("stopped: Realm did not start lab-box on its own", (await api.call("computers.state", { id: vm.id })).status === "stopped");
  await shots(NAME === "lab-box" ? "1-stopped" : "3-long-name");

  // delivered
  address.start();
  await press(`document.querySelector('button[aria-label=${js(`Start ${NAME}`)}]')`);
  await until(async () => (await userMessages()).length === 2 && (await idle()), 60_000, "the held message delivered");
  await until(() => evalIn(`!__live.shown('.msg-held') && !__live.shown('.composer-host-note')`), 10_000, "the line and the bubble gone");
  await sleep(2_000);
  const there = (await computer.api.call("sessions.listAll", {})).find((s) => s.title === "Ranking model");
  const thereMessages = (await computer.api.call("sessions.events", { id: there.id, afterSeq: 0, limit: 500 })).filter((e) => e.event.type === "user_message").map((e) => e.event.payload.text);
  check("delivered: lab-box got the held message once, after the first", js(thereMessages) === js(["Where does the ranking model run?", "Retrain on last week's data"]), thereMessages);
  check("delivered: lab-box is running", (await api.call("computers.state", { id: vm.id })).status === "running");
  check("delivered: nothing is held", (await api.call("sessions.held", { id: session.id }))?.sends.length === 0);
  await shots("2-delivered");
}

try {
  await main();
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
  const r = await app?.page.send("Page.captureScreenshot", { format: "png" }).catch(() => null);
  if (r) fs.writeFileSync(path.join(OUT_DIR, "failed.png"), Buffer.from(r.data, "base64"));
} finally {
  await teardown();
}
