/**
 * Live check for stop when idle in Edit computer
 * (run with: pnpm build && node apps/desktop/scripts/idle-stop-live.mjs; Linux CI).
 *
 * The BUILT app, quiet, on a scratch REALM_HOME, with REALM_FAKE_CLOUD=gcp: its Google Cloud VMs are made
 * in a map in the server, so nothing reaches Google or bills. One of them, build-box, is recorded as set
 * up, and reached on a tailnet name at a second realm-server on its own scratch home, standing in for
 * Realm on the VM. That server is started without --listen, so its watcher never runs and nothing here
 * can power the runner off; the watcher and its poweroff are the Server tarball job's container check.
 *
 *   edit      build-box's Edit window: the Stop when idle row, on, after 30 minutes.
 *   changed   After 1 hour picked: "changed", and Save gives Realm on build-box 60.
 *   off       its switch turned off and saved: Realm on build-box is told 0, never.
 *   stopped   build-box stopped: the row asks for it to be started first.
 *   needs update  build-box with an older Realm: the row asks for Realm there to be updated first.
 *   not set up  another VM Realm has not set up has no idle stop field at all.
 *   add       Add a computer ▸ Google Cloud: the confirm has the row, on after 30 minutes, and says Realm
 *             sets itself up on the machine; picked 1 hour, the machine made has 60. gcloud on the PATH is a stand-in that only names a project.
 *
 * Every capture is taken dark and light. PNGs go to LIVE_OUT_DIR.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, handOverAppToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, electronBinary, freePort, launchLiveApp, serverEntry, sleep, until } from "./lib/live-app.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/idle-stop");
fs.mkdirSync(OUT_DIR, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-idle-stop-"));
const KEY = "computers.idleStopMinutes";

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
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", REALM_HOME: home, REALM_PORT: String(port), REALM_APP_TOKEN_STDIN: "1" },
    stdio: ["pipe", "ignore", fs.openSync(path.join(scratch, `${name}.log`), "a")],
  });
  handOverAppToken(child, home);
  const token = await daemonToken(home, { timeoutMs: 60_000 });
  const api = rpc(port, token);
  await api.ready;
  return { name, home, port, token, child, api };
}

let computer = null, app = null, api = null, web = null;
const watchdog = setTimeout(() => { console.error("FAIL watchdog: six minutes"); void teardown().finally(() => process.exit(9)); }, 360_000);

async function teardown() {
  clearTimeout(watchdog);
  api?.close();
  await app?.stop().catch(() => {});
  if (computer) { computer.api.close(); computer.child.kill("SIGKILL"); await stopDaemons(computer.home, [computer.child.pid]); }
  web?.kill();
  fs.rmSync(scratch, { recursive: true, force: true });
}

const HELPERS = `globalThis.__live = { box: (n) => { const b = n.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; } }; void 0`;
const evalIn = (expr) => app.page.eval(`${HELPERS};\n${expr}`);
const dialog = (name) => `document.querySelector('[role="dialog"][aria-label=${js(name)}]')`;
const dialogText = (name) => evalIn(`${dialog(name)}?.textContent ?? ""`);
const ROW = (name) => `${dialog(name)}?.querySelector('.cc-togrow')`;

async function press(find) {
  const b = await evalIn(`(() => { const n = ${find}; if (!n) return null; n.scrollIntoView({ block: 'center' }); return __live.box(n); })()`);
  if (!b) throw new Error(`nothing to press: ${find}`);
  const at = { x: b.x + b.w / 2, y: b.y + b.h / 2, button: "left", clickCount: 1 };
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await app.page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
}
const button = (label, scope = "document") => `[...${scope}.querySelectorAll('button')].find((b) => b.textContent.trim() === ${js(label)} || b.getAttribute('aria-label') === ${js(label)})`;
const menuItem = (label) => `[...document.querySelectorAll('.menu [role=menuitem]')].find((m) => m.querySelector('.menu-label')?.textContent.trim() === ${js(label)})`;

/** The sheet's own box, in each face, on his look. */
async function shots(tag, name) {
  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => evalIn(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    await until(() => evalIn(`document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity)`), 10_000, `${mode} settles`);
    // The native window paints the ground under Realm's see-through layers, and a capture sees none of it.
    await evalIn(`(() => { const s = document.getElementById("live-ground") ?? document.head.appendChild(Object.assign(document.createElement("style"), { id: "live-ground" }));
      s.textContent = "html { background: var(--canvas) }"; return true; })()`);
    await sleep(400);
    const b = await evalIn(`__live.box(${dialog(name)})`);
    const r = await app.page.send("Page.captureScreenshot", { format: "png", clip: { x: Math.max(0, b.x - 24), y: Math.max(0, b.y - 24), width: b.w + 48, height: b.h + 48, scale: 2 } });
    const file = path.join(OUT_DIR, `${tag}-${mode}.png`);
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    console.log(`SCREENSHOT ${file}`);
  }
  await evalIn(`(() => { document.getElementById("live-ground")?.remove(); return true; })()`);
}

async function openSettings(tab) {
  const has = () => evalIn(`!!document.querySelector('input[name="settings-page-tab"][value=${js(tab)}]')`);
  if (!(await has())) await app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).webContents.send("app:command", "settings.open")`);
  await until(has, 10_000, "Settings");
  await evalIn(`document.querySelector('input[name="settings-page-tab"][value=${js(tab)}]').click(), true`);
}

/** Edit, from the machine's ⋯ in Settings ▸ Devices, once its window says what is true now. */
async function openEdit(name) {
  await openSettings("devices");
  await until(() => evalIn(`!!${button(`More for ${name}`)}`), 15_000, `${name}'s row`);
  await press(button(`More for ${name}`));
  await until(() => evalIn(`!!${menuItem("Edit…")}`), 5_000, "the machine's menu");
  await press(menuItem("Edit…"));
  await until(() => evalIn(`!!${dialog(name)}?.querySelector('.cc-facts')`), 15_000, `${name}'s Edit window`);
}

async function closeEdit(name) {
  await press(button("Cancel", dialog(name)));
  await until(() => evalIn(`!document.querySelector('.cc-sheet')`), 5_000, "the window closed");
}

/** Save, then wait for the window to take the answer: it resets the draft to what was saved, so a
 *  press before then is undone. */
async function save(name) {
  await press(button("Save", dialog(name)));
  // Save is disabled while it runs too; the row's "changed" goes only once the saved state is in.
  await until(() => evalIn(`!${dialog(name)}.querySelector('.cc-togrow').textContent.includes("changed")`), 10_000, "the save taken");
}

/** Realm on build-box's own setting, read there. */
const told = async () => (await computer.api.call("settings.get", { key: KEY })).value;

async function main() {
  computer = await bootComputer("build-box");

  const httpPort = await freePort();
  web = spawn("python3", ["-m", "http.server", String(httpPort), "--bind", "127.0.0.1"], { cwd: path.join(desktopRoot, "out/renderer"), stdio: "ignore" });
  const rendererUrl = `http://127.0.0.1:${httpPort}/index.html`;
  await until(() => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");

  app = await launchLiveApp({
    name: "idle-stop", inspect: true, rendererUrl, timeoutMs: 60_000,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
    env: { HOME: path.join(scratch, "mac-user"), XDG_CONFIG_HOME: path.join(scratch, "mac-user", ".config"), SHELL: "/usr/bin/false", SSH_AUTH_SOCK: "", PATH: `${bin}:${process.env.PATH}`,
      REALM_FAKE_CLOUD: "gcp", REALM_LIVE_SCRATCH: "1", REALM_HTML_MENUS: "1" },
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

  await api.call("cloud.hosts.add", { provider: "gcp", spaceId: space.id });
  const { hosts } = await api.call("cloud.hosts.add", { provider: "gcp", spaceId: space.id });
  const [vm, other] = hosts.filter((h) => h.provider === "gcp");
  // build-box as this Mac records a VM it has set up, reached on its tailnet name with the token Realm
  // there gave it. With no Keychain on Linux, the token stays in the home's 0600 file.
  const sql = (text) => execFileSync("sqlite3", [path.join(app.home, "realm.db"), text]);
  sql(`UPDATE cloud_hosts SET name = 'build-box', setup_state = 'ready', endpoint_json = '${js({ kind: "tailnet", hostname: "127.0.0.1", port: computer.port })}' WHERE id = '${vm.id}';
    UPDATE cloud_hosts SET name = 'web-box' WHERE id = '${other.id}';`);
  fs.writeFileSync(path.join(app.home, "host-tokens.json"), js({ version: 1, tokens: { [vm.id]: computer.token } }), { mode: 0o600 });

  await until(() => app.main.eval(`require("electron").BrowserWindow.getAllWindows().some((w) => w.isResizable() && !w.webContents.isLoading())`), 30_000, "the window's first load");
  await app.page.send("Page.reload");
  await until(() => evalIn(`document.readyState === "complete" && document.body.innerText.includes("Computers check")`), 30_000, "the window on its space");
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 2, mobile: false });
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await evalIn(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive'); hold();
    new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] });
    const banner = () => document.getElementById('live-scratch-banner')?.remove(); banner(); new MutationObserver(banner).observe(document.body, { childList: true }); return true; })()`);

  // edit
  check("Realm on build-box has no idle stop of its own yet", (await told()) === undefined || (await told()) === null, await told());
  await openEdit("build-box");
  const row = await evalIn(`${ROW("build-box")}?.textContent ?? ""`);
  check("edit: the Stop when idle row, what idle means, after 30 minutes", ["Stop when idle", "No session running, no terminal busy and no one connected."].every((t) => row.includes(t))
    && (await evalIn(`${ROW("build-box")}.querySelector('select').value`)) === "30", row);
  check("edit: its switch is on", await evalIn(`${ROW("build-box")}.querySelector('[role=switch]').checked`));
  check("edit: idle stop is not on the read-only line", !(await evalIn(`${dialog("build-box")}.querySelector('.cc-rorow')?.textContent ?? ""`)).includes("idle"));
  await shots("1-edit", "build-box");

  // changed
  await evalIn(`(() => { const s = ${ROW("build-box")}.querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '60'); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await until(async () => (await evalIn(`${ROW("build-box")}.textContent`)).includes("changed"), 5_000, "the change said");
  await shots("2-changed", "build-box");
  await save("build-box");
  await until(async () => (await told()) === 60, 10_000, "Realm on build-box told 60");
  check("Save gives Realm on build-box 60 minutes, and the row keeps it", (await told()) === 60 && (await api.call("computers.state", { id: vm.id })).options.idleStopMinutes === 60);

  // off
  await press(`${ROW("build-box")}.querySelector('[role=switch]')`);
  check("off: the switch hides how long", !(await evalIn(`!!${ROW("build-box")}.querySelector('select')`)));
  await save("build-box");
  await until(async () => (await told()) === 0, 10_000, "Realm on build-box told 0");
  check("Save with the switch off tells Realm on build-box never", (await told()) === 0 && (await api.call("computers.state", { id: vm.id })).options.idleStopMinutes === null);
  await shots("3-off", "build-box");
  await press(`${ROW("build-box")}.querySelector('[role=switch]')`);
  await save("build-box");
  await until(async () => (await told()) === 30, 10_000, "Realm on build-box told 30 again");
  check("turned back on, it is the driver's 30 minutes", (await told()) === 30);

  // stopped
  await press(button("Stop", dialog("build-box")));
  await until(async () => (await dialogText("build-box")).includes("Stopped for"), 15_000, "stopped");
  check("stopped: the row asks for build-box to be started first, and its switch is off limits",
    (await dialogText("build-box")).includes("Start build-box to change when it stops itself.") && await evalIn(`${ROW("build-box")}.querySelector('[role=switch]').disabled`));
  await shots("4-stopped", "build-box");
  await press(button("Start", dialog("build-box")));
  await until(async () => (await dialogText("build-box")).includes("Up for"), 15_000, "running again");
  await closeEdit("build-box");

  // an older Realm there, which has no watcher to take the minutes
  sql(`UPDATE cloud_hosts SET setup_state = 'needs-update' WHERE id = '${vm.id}';`);
  await openEdit("build-box");
  check("needs update: the row asks for Realm on build-box to be updated first, and its switch is off limits",
    (await dialogText("build-box")).includes("Update Realm on build-box first to change when it stops itself.") && await evalIn(`${ROW("build-box")}.querySelector('[role=switch]').disabled`),
    await dialogText("build-box"));
  await shots("5-needs-update", "build-box");
  await closeEdit("build-box");
  sql(`UPDATE cloud_hosts SET setup_state = 'ready' WHERE id = '${vm.id}';`);

  // not set up
  await openEdit("web-box");
  check("not set up: a VM Realm has not set up has no idle stop field", !(await dialogText("web-box")).includes("Stop when idle"), await dialogText("web-box"));
  await closeEdit("web-box");

  // add
  await api.call("cloud.gcp.choose", { billingAccount: "000000-AAAAAA-000000", project: "realm-hosts" });
  const before = new Set((await api.call("cloud.status")).hosts.map((h) => h.id));
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Train the ranking model" });
  await app.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await until(() => evalIn(`!document.querySelector('input[name="settings-page-tab"]')`), 5_000, "Settings put away");
  await until(() => evalIn(`!!document.querySelector('[data-session="${session.id}"]')`), 20_000, "the session row");
  await press(`document.querySelector('[data-session="${session.id}"]')`);
  await until(() => evalIn(`!!document.querySelector('.strip-machine')`), 20_000, "the machine chip");
  await press(`document.querySelector('.strip-machine')`);
  await until(() => evalIn(`!!document.querySelector('.machine-menu')`), 5_000, "the chip's menu");
  await press(`[...document.querySelectorAll('.machine-menu .list-row')].find((r) => r.textContent.includes('Add a computer'))`);
  const gcpRow = `[...document.querySelectorAll('[aria-label="Make a new one"] button.cc-row')].find((r) => r.querySelector('.cc-nm')?.textContent === "Google Cloud")`;
  await until(() => evalIn(`!!${gcpRow} && !${gcpRow}.disabled`), 15_000, "Google Cloud ready to add");
  await press(gcpRow);
  const ADD = "Add a Google Cloud machine?";
  await until(() => evalIn(`!!${ROW(ADD)}`), 5_000, "the confirm with its row");
  check("add: the confirm has the Stop when idle row, on, after 30 minutes",
    (await evalIn(`${ROW(ADD)}.querySelector('select').value`)) === "30" && await evalIn(`${ROW(ADD)}.querySelector('[role=switch]').checked`), await dialogText(ADD));
  check("add: the confirm says Realm sets itself up on the machine once it is made", (await dialogText(ADD)).includes("Realm sets itself up on it once it is made."), await dialogText(ADD));
  await evalIn(`(() => { const s = ${ROW(ADD)}.querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '60'); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await until(() => evalIn(`${ROW(ADD)}.querySelector('select').value === "60"`), 5_000, "1 hour picked");
  await shots("6-add", ADD);
  await press(button("Add machine", dialog(ADD)));
  const made = async () => (await api.call("cloud.status")).hosts.find((h) => !before.has(h.id));
  await until(async () => !!(await made()), 15_000, "the new machine");
  check("add: the machine is made to stop itself after 1 hour", (await made()).spec.idleStopMinutes === 60, (await made()).spec);
}

try {
  await main();
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
} finally {
  await teardown();
}
