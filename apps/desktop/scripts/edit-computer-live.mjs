/**
 * Live check for Edit computer
 * (run with: pnpm build && node apps/desktop/scripts/edit-computer-live.mjs).
 *
 * The BUILT app, quiet, on a scratch REALM_HOME and a scratch HOME, with REALM_FAKE_CLOUD=gcp,blaxel: the
 * Google Cloud and Blaxel drivers make their machines in a map in the server, so Add, Stop, Start, Save
 * and Remove run Realm's real code end to end and nothing reaches either provider or bills. Each window
 * is opened the way a person opens it, from the row's Edit in Settings ▸ Devices.
 *
 *   running      a VM just renamed build-box and labelled in the window: up for, its price an hour with
 *                Usage, Realm on it, the fields its driver lets change and the line of what it does not.
 *   stopped      after Stop: stopped for, Start, and the price of its disk alone. Stop again changes nothing.
 *   refused      a machine type Google Cloud is not offered on, saved from the window: its refusal in a
 *                toast, the window and the machine as they were. Over the socket that refusal and a
 *                computer whose Realm cannot be asked keep their own codes, not INTERNAL.
 *   resizing     a sandbox's memory changed: "Saving restarts" before Save, and Save and restart.
 *   out-of-date  Realm on build-box older than this Mac's: Update Realm on it.
 *   rolled-back  an update whose check failed and went back, with the error and Try again.
 *   remove       Remove's confirm listing exactly what goes; confirming deletes the machine and the row.
 *
 * Every capture is taken dark and light. PNGs go to LIVE_OUT_DIR.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/edit-computer");
fs.mkdirSync(OUT_DIR, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-edit-computer-"));
const home = path.join(scratch, "home");
fs.mkdirSync(home, { recursive: true });

const httpPort = await freePort();
const web = spawn("python3", ["-m", "http.server", String(httpPort), "--bind", "127.0.0.1"], { cwd: path.join(desktopRoot, "out/renderer"), stdio: "ignore" });
const rendererUrl = `http://127.0.0.1:${httpPort}/index.html`;
await until(() => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(Object.assign(new Error(`${method}: ${msg.error?.message}`), { code: msg.error?.code }))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

let app = null, api = null;
const watchdog = setTimeout(() => { console.error("FAIL watchdog: six minutes"); void teardown().finally(() => process.exit(9)); }, 360_000);

async function teardown() {
  clearTimeout(watchdog);
  api?.close();
  await app?.stop().catch(() => {});
  web.kill();
  fs.rmSync(scratch, { recursive: true, force: true });
}

const HELPERS = `globalThis.__live = { box: (n) => { const b = n.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; } }; void 0`;
const evalIn = (expr) => app.page.eval(`${HELPERS};\n${expr}`);
const dialog = (name) => `document.querySelector('[role="dialog"][aria-label=${js(name)}]')`;
const dialogText = (name) => evalIn(`${dialog(name)}?.textContent ?? ""`);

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

async function type(selector, text) {
  await evalIn(`(() => { const n = document.querySelector(${js(selector)}); n.focus(); n.select(); return true; })()`);
  await app.page.send("Input.insertText", { text });
}

/** The sheet's own box, in each face, and the notices' too when `withToasts`. */
async function shots(tag, name, withToasts = false) {
  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => evalIn(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    await sleep(400);
    const b = await evalIn(`(() => { const d = __live.box(${dialog(name)}); const t = ${withToasts} && document.querySelector('.toasts .toast');
      if (!t) return d; const n = __live.box(t); const x = Math.min(d.x, n.x), y = Math.min(d.y, n.y);
      return { x, y, w: Math.max(d.x + d.w, n.x + n.w) - x, h: Math.max(d.y + d.h, n.y + n.h) - y }; })()`);
    const r = await app.page.send("Page.captureScreenshot", { format: "png", clip: { x: Math.max(0, b.x - 24), y: Math.max(0, b.y - 24), width: b.w + 48, height: b.h + 48, scale: 2 } });
    const file = path.join(OUT_DIR, `${tag}-${mode}.png`);
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    console.log(`SCREENSHOT ${file}`);
  }
}

async function openSettings(tab) {
  const has = () => evalIn(`!!document.querySelector('input[name="settings-page-tab"][value=${js(tab)}]')`);
  if (!(await has())) await app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).webContents.send("app:command", "settings.open")`);
  await until(has, 10_000, "Settings");
  await evalIn(`document.querySelector('input[name="settings-page-tab"][value=${js(tab)}]').click(), true`);
}

/** Edit, from the computer's row in Settings ▸ Devices, once its window says what is true now. */
async function openEdit(name) {
  await openSettings("devices");
  const row = `document.querySelector('ul[aria-label="Computers"] li[aria-label=${js(name)}]')`;
  await until(() => evalIn(`!!${row} && !!${button("Edit", row)}`), 15_000, `${name}'s row`);
  await press(button("Edit", row));
  await until(() => evalIn(`!!${dialog(name)}?.querySelector('.cc-facts')`), 15_000, `${name}'s Edit window`);
}

async function closeEdit(name) {
  await press(button("Cancel", dialog(name)));
  await until(() => evalIn(`!document.querySelector('.cc-sheet')`), 5_000, "the window closed");
}

const sql = (text) => execFileSync("sqlite3", [path.join(app.home, "realm.db"), text]);

async function main() {
  app = await launchLiveApp({
    name: "edit-computer", inspect: true, rendererUrl, timeoutMs: 60_000,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
    env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), SHELL: "/usr/bin/false", REALM_FAKE_CLOUD: "gcp,blaxel", REALM_LIVE_SCRATCH: "1", REALM_HTML_MENUS: "1" },
  });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const profile = (await api.call("profiles.list", {}))[0];
  const space = await api.call("spaces.create", { profileId: profile.id, name: "Computers check" });
  await api.call("settings.set", { key: "ui.activeSpaceId", value: space.id });
  await until(() => app.main.eval(`require("electron").BrowserWindow.getAllWindows().some((w) => w.isResizable() && !w.webContents.isLoading())`), 30_000, "the window's first load");
  await app.page.send("Page.reload");
  await until(() => evalIn(`document.readyState === "complete" && document.body.innerText.includes("Computers check")`), 30_000, "the window on its space");
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 2, mobile: false });
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await evalIn(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive'); hold();
    new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] });
    const banner = () => document.getElementById('live-scratch-banner')?.remove(); banner(); new MutationObserver(banner).observe(document.body, { childList: true }); return true; })()`);

  await api.call("cloud.hosts.add", { provider: "gcp", spaceId: space.id });
  const blaxelSpec = { provider: "blaxel", region: "us-pdx-1", size: "8192", diskGb: 50, idleStopMinutes: null, spot: false };
  const { hosts } = await api.call("cloud.hosts.add", { provider: "blaxel", spaceId: space.id, spec: blaxelSpec });
  const vm = hosts.find((h) => h.provider === "gcp");
  const sandbox = hosts.find((h) => h.provider === "blaxel");
  // The sandbox gets its stub name the way a person cannot rename one: straight into the scratch DB.
  sql(`UPDATE cloud_hosts SET name = 'sandbox-ui' WHERE id = '${sandbox.id}';`);

  // running: renamed and labelled in the window itself.
  await openEdit(vm.name);
  await type(`[role="dialog"] .cc-fld:nth-of-type(1) .cc-inp`, "build-box");
  await type(`[role="dialog"] .cc-fld:nth-of-type(2) .cc-inp`, "team=web");
  await press(button("Save", dialog(vm.name)));
  await until(() => evalIn(`!!${dialog("build-box")}`), 10_000, "the window under its new name");
  const saved = await api.call("computers.state", { id: vm.id });
  check("Save renames it in Realm and keeps its labels", saved.name === "build-box" && saved.labels.team === "web", { name: saved.name, labels: saved.labels });
  const running = await dialogText("build-box");
  check("running: up for, the price an hour with Usage, Realm on it", ["Up for", "$0.10", "Usage", "Realm on it", "Not set up"].every((t) => running.includes(t)), running);
  check("running: what its driver fixes at create is one read-only line", ["Region us-central1", "Disk 100 GB", "Set when it was made"].every((t) => running.includes(t)), running);
  check("running: its machine type is a field, on what it was made with", await evalIn(`${dialog("build-box")}.querySelector('select').value`) === "e2-standard-4");
  check("running: no idle stop field until Realm is set up on it", !running.includes("Stop when idle"));
  check("running: Stop's icon is filled", await evalIn(`(() => { const p = ${button("Stop", dialog("build-box"))}.querySelector('svg path'); return getComputedStyle(p).fill !== 'none'; })()`));
  await shots("running", "build-box");

  // stopped
  await press(button("Stop", dialog("build-box")));
  await until(async () => (await dialogText("build-box")).includes("Stopped for"), 15_000, "stopped");
  check("Stop stops the machine at its provider", (await api.call("computers.state", { id: vm.id })).status === "stopped");
  check("stopped: Start, and only the disk bills", await evalIn(`!!${button("Start", dialog("build-box"))}`) && (await dialogText("build-box")).includes("only its disk bills: about $10.00 a month"));
  const stoppedAt = (await api.call("computers.state", { id: vm.id })).since;
  await sleep(1_100);
  const again = await api.call("computers.stop", { id: vm.id });
  check("Stop on a machine already stopped leaves it stopped since it stopped", again.status === "stopped" && again.since === stoppedAt, { was: stoppedAt, now: again.since });
  await shots("stopped", "build-box");
  await press(button("Start", dialog("build-box")));
  await until(async () => (await dialogText("build-box")).includes("Up for"), 15_000, "running again");
  check("Start runs it again", (await api.call("computers.state", { id: vm.id })).status === "running");

  // refused: the window offers only Google Cloud's list, so the unlisted type is put in its menu here.
  const refusal = (edit) => api.call("computers.edit", { id: vm.id, edit }).then(() => null, (e) => ({ code: e.code, message: e.message }));
  const unlisted = await refusal({ options: { size: "n2-standard-2" } });
  check("refused: an unlisted machine type keeps its code over the socket", unlisted?.code === "CLOUD_SPEC_FIXED" && unlisted.message.includes("not n2-standard-2"), unlisted);
  await evalIn(`(() => { const s = ${dialog("build-box")}.querySelector('select'); s.add(new Option('n2-standard-2', 'n2-standard-2'));
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'n2-standard-2'); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await press(button("Save and restart", dialog("build-box")));
  await until(() => evalIn(`[...document.querySelectorAll('.toast[role="alert"]')].some((t) => t.textContent.includes("not n2-standard-2"))`), 10_000, "the refusal's notice");
  const after = await api.call("computers.state", { id: vm.id });
  check("refused: the window stays open on the choice, and the machine is as it was",
    await evalIn(`${dialog("build-box")}.querySelector('select').value`) === "n2-standard-2" && after.options.size === "e2-standard-4" && after.status === "running", after.options);
  await shots("refused", "build-box", true);
  sql(`UPDATE cloud_hosts SET setup_state = 'ready' WHERE id = '${vm.id}';`);
  const unasked = await refusal({ options: { size: "e2-small" } });
  check("refused: a computer whose Realm cannot say whether a turn runs keeps HOST_UNREACHABLE", unasked?.code === "HOST_UNREACHABLE" && unasked.message.includes("cannot tell whether a turn is running"), unasked);
  check("refused: and its machine type is unchanged", (await api.call("computers.state", { id: vm.id })).options.size === "e2-standard-4");
  await closeEdit("build-box");

  // resizing
  await openEdit("sandbox-ui");
  check("a sandbox cannot be stopped from Edit, and its name is read-only", !(await evalIn(`!!${button("Stop", dialog("sandbox-ui"))}`)) && await evalIn(`${dialog("sandbox-ui")}.querySelector('.cc-inp').readOnly`));
  await evalIn(`(() => { const s = ${dialog("sandbox-ui")}.querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '16384'); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await until(async () => (await dialogText("sandbox-ui")).includes("Saving restarts sandbox-ui"), 5_000, "the restart said");
  check("resizing: the restart is said before Save, and on it", await evalIn(`!!${button("Save and restart", dialog("sandbox-ui"))}`));
  await shots("resizing", "sandbox-ui");
  await press(button("Save and restart", dialog("sandbox-ui")));
  await until(async () => (await api.call("computers.state", { id: sandbox.id })).options.size === "16384", 10_000, "the new memory");
  check("Save and restart changes the sandbox's memory at its provider", true);
  await closeEdit("sandbox-ui");

  // out of date
  sql(`UPDATE cloud_hosts SET setup_state = 'needs-update' WHERE id = '${vm.id}';`);
  await openEdit("build-box");
  const behind = await dialogText("build-box");
  check("out of date: says so, with Update Realm on it", behind.includes("Out of date") && behind.includes("Update Realm on it"), behind);
  await shots("out-of-date", "build-box");
  await closeEdit("build-box");

  // rolled back
  const t = Date.now();
  sql(`UPDATE cloud_hosts SET setup_state = 'rolled-back' WHERE id = '${vm.id}';
    INSERT INTO computer_setup_steps (host_id, step, state, started_at, ended_at, error, fix) VALUES
      ('${vm.id}', 'install', 'done', ${t - 90_000}, ${t - 60_000}, NULL, NULL),
      ('${vm.id}', 'start', 'done', ${t - 60_000}, ${t - 50_000}, NULL, NULL),
      ('${vm.id}', 'check', 'failed', ${t - 50_000}, ${t - 20_000}, 'Realm there did not answer its check.', NULL),
      ('${vm.id}', 'rollback', 'done', ${t - 20_000}, ${t - 10_000}, NULL, NULL);`);
  await openEdit("build-box");
  await until(async () => (await dialogText("build-box")).includes("did not answer its check"), 10_000, "the rollback's reason");
  const back = await dialogText("build-box");
  check("rolled back: why, that it is on the version it had, and Try again", ["The update was rolled back", "build-box is back on the version it had", "Try again", "Rolled back"].every((x) => back.includes(x)), back);
  await shots("rolled-back", "build-box");

  // remove
  await press(button("Remove…", dialog("build-box")));
  await until(() => evalIn(`!!${dialog("Remove build-box?")}`), 5_000, "Remove's confirm");
  const gone = await evalIn(`[...${dialog("Remove build-box?")}.querySelectorAll('.cc-gone > div')].map((d) => d.textContent)`);
  check("remove: names the machine and its disk", js(gone) === js(["The machine build-boxe2-standard-4", "Its disk, and every file on it100 GB"]), gone);
  await shots("remove", "Remove build-box?");
  await press(button("Remove build-box", dialog("Remove build-box?")));
  await until(() => evalIn(`!document.querySelector('.cc-sheet')`), 15_000, "the window closed after Remove");
  const left = (await api.call("cloud.status", {})).hosts.map((h) => h.name);
  check("Remove deletes the machine and its row, and leaves the other", js(left) === js(["sandbox-ui"]), left);
}

try {
  await main();
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
} finally {
  await teardown();
}
