/**
 * Live check for Settings ▸ Devices on the computers list (SPEC.md section 7 row 25)
 * (run with: pnpm build && node apps/desktop/scripts/computers-section-live.mjs).
 *
 * The BUILT app, quiet, on a scratch REALM_HOME and a scratch HOME, with REALM_FAKE_CLOUD=gcp,blaxel:
 * nothing reaches a provider or bills.
 *
 *   devices      Settings ▸ Devices lists the machine chip's computers (no This Mac) above the accounts.
 *   add          Add offers a computer you have and Google Cloud only: no Blaxel, AWS or another Mac.
 *   blaxel       a Blaxel sandbox made before Add stopped offering Blaxel is listed, with Remove in its menu.
 *   not-set-up   a computer you have whose first login failed reads Not set up, with Retry setup and Remove,
 *                and Remove opens its confirm. Nothing is removed: Remove deletes a key from the Mac's Keychain.
 *
 * Every capture is taken dark and light. PNGs go to LIVE_OUT_DIR.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/computers-section");
fs.mkdirSync(OUT_DIR, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratch = fs.mkdtempSync(path.join(process.env.LIVE_SCRATCH_DIR ?? os.tmpdir(), "realm-computers-"));
const home = path.join(scratch, "home");
fs.mkdirSync(path.join(home, ".ssh"), { recursive: true });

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
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

let app = null, api = null;
const watchdog = setTimeout(() => { console.error("FAIL watchdog: five minutes"); void teardown().finally(() => process.exit(9)); }, 300_000);

async function teardown() {
  clearTimeout(watchdog);
  api?.close();
  await app?.stop().catch(() => {});
  web.kill();
  fs.rmSync(scratch, { recursive: true, force: true });
}

const HELPERS = `globalThis.__live = { box: (n) => { const b = n.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; } }; void 0`;
const evalIn = (expr) => app.page.eval(`${HELPERS};\n${expr}`);
/** The sheet on top: Settings is a dialog too. */
const top = `[...document.querySelectorAll('[role="dialog"]')].at(-1)`;
const list = `document.querySelector('ul[aria-label="Computers"]')`;
const rowOf = (name) => `${list}?.querySelector('li[aria-label=${js(name)}]')`;
const button = (label, scope = "document") => `[...${scope}.querySelectorAll('button')].find((b) => b.textContent.trim() === ${js(label)} || b.getAttribute('aria-label') === ${js(label)})`;
const menuItem = (label) => `[...document.querySelectorAll('.menu [role=menuitem]')].find((m) => m.querySelector('.menu-label')?.textContent.trim() === ${js(label)})`;

async function press(find) {
  const b = await evalIn(`(() => { const n = ${find}; if (!n) return null; n.scrollIntoView({ block: 'center' }); return __live.box(n); })()`);
  if (!b) throw new Error(`nothing to press: ${find}`);
  const at = { x: b.x + b.w / 2, y: b.y + b.h / 2, button: "left", clickCount: 1 };
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await app.page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
}

async function theme(mode) {
  await api.call("settings.set", { key: "ui.theme", value: mode });
  await until(() => evalIn(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
  await sleep(400);
}

/** The box of what `find` names (or the union of several), in the face now on. */
async function shot(tag, finds, pad = 24) {
  const boxes = await evalIn(`[${finds.join(",")}].filter(Boolean).map(__live.box)`);
  const x = Math.max(0, Math.min(...boxes.map((b) => b.x)) - pad), y = Math.max(0, Math.min(...boxes.map((b) => b.y)) - pad);
  const r = Math.max(...boxes.map((b) => b.x + b.w)) + pad, bottom = Math.max(...boxes.map((b) => b.y + b.h)) + pad;
  const mode = await evalIn(`document.documentElement.dataset.mode`);
  const res = await app.page.send("Page.captureScreenshot", { format: "png", clip: { x, y, width: r - x, height: bottom - y, scale: 2 } });
  const file = path.join(OUT_DIR, `${tag}-${mode}.png`);
  fs.writeFileSync(file, Buffer.from(res.data, "base64"));
  console.log(`SCREENSHOT ${file}`);
}

async function openSettings(tab) {
  const has = () => evalIn(`!!document.querySelector('input[name="settings-page-tab"][value=${js(tab)}]')`);
  if (!(await has())) await app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).webContents.send("app:command", "settings.open")`);
  await until(has, 10_000, "Settings");
  await evalIn(`document.querySelector('input[name="settings-page-tab"][value=${js(tab)}]').click(), true`);
}
const sql = (text) => execFileSync("sqlite3", [path.join(app.home, "realm.db"), text]);
const names = () => evalIn(`[...(${list}?.querySelectorAll('li[aria-label]') ?? [])].map((li) => li.getAttribute('aria-label'))`);

async function main() {
  app = await launchLiveApp({
    name: "computers-section", inspect: true, rendererUrl, timeoutMs: 60_000,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
    env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), SHELL: "/usr/bin/false", REALM_FAKE_CLOUD: "gcp,blaxel", REALM_LIVE_SCRATCH: "1", REALM_HTML_MENUS: "1" },
  });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const profile = (await api.call("profiles.list", {}))[0];
  const space = await api.call("spaces.create", { profileId: profile.id, name: "Computers check" });
  await api.call("settings.set", { key: "ui.activeSpaceId", value: space.id });
  // Seed: a Google Cloud machine, a Blaxel sandbox from before 3.2 (the server still makes one when asked
  // by name; only Add stopped offering it), and a computer you have whose first login fails.
  const gcp = (await api.call("cloud.hosts.add", { provider: "gcp", spaceId: space.id })).hosts[0];
  const blaxelSpec = { provider: "blaxel", region: "us-pdx-1", size: "8192", diskGb: 50, idleStopMinutes: null, spot: false };
  const sandbox = (await api.call("cloud.hosts.add", { provider: "blaxel", spaceId: space.id, spec: blaxelSpec })).hosts.find((h) => h.provider === "blaxel");
  // Stub names, straight into the scratch DB.
  sql(`UPDATE cloud_hosts SET name = 'build-box' WHERE id = '${gcp.id}'; UPDATE cloud_hosts SET name = 'sandbox-ui' WHERE id = '${sandbox.id}';`);
  // A computer you have whose first login failed, written straight into the scratch DB: Add would make its
  // key in the Mac's Keychain, and this check keeps off it.
  const t = Date.now();
  const lab = { hostId: "01M1DEVA000000000000000001" };
  sql(`INSERT INTO cloud_hosts (id, provider, driver, space_id, name, region, spec_json, ssh_json, host_key_fp, setup_state, created_at, updated_at)
      VALUES ('${lab.hostId}', 'existing', 'existing', NULL, 'lab-box', '', '{}', '${js({ host: "lab.invalid", port: 22, user: "dev" })}', '', 'failed', ${t}, ${t});
    INSERT INTO computer_setup_steps (host_id, step, state, started_at, ended_at, error, fix) VALUES
      ('${lab.hostId}', 'connect', 'failed', ${t - 10_000}, ${t - 5_000}, 'Could not find lab.invalid', NULL);`);

  await until(() => app.main.eval(`require("electron").BrowserWindow.getAllWindows().some((w) => w.isResizable() && !w.webContents.isLoading())`), 30_000, "the window's first load");
  await app.page.send("Page.reload");
  await until(() => evalIn(`document.readyState === "complete" && document.body.innerText.includes("Computers check")`), 30_000, "the window on its space");
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 2, mobile: false });
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await evalIn(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive'); hold();
    new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] });
    const banner = () => document.getElementById('live-scratch-banner')?.remove(); banner(); new MutationObserver(banner).observe(document.body, { childList: true }); return true; })()`);

  // devices
  await openSettings("devices");
  await until(async () => (await names()).length === 3, 15_000, "three computers");
  const listed = await names();
  check("devices: the chip's computers, and no This Mac", ["build-box", "sandbox-ui", "lab-box"].every((n) => listed.includes(n)) && !listed.includes("This Mac"), listed);
  const accounts = await evalIn(`document.querySelector('[data-setting="cloud-accounts"]')?.textContent ?? ""`);
  check("devices: Cloud accounts sits under the list", accounts === "Cloud accounts", accounts);

  for (const mode of ["dark", "light"]) {
    await theme(mode);
    await evalIn(`document.querySelector('[data-setting="computers"]').scrollIntoView({ block: 'start' }), true`);
    await sleep(200);
    const r = await app.page.send("Page.captureScreenshot", { format: "png" });
    const file = path.join(OUT_DIR, `devices-${mode}.png`);
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    console.log(`SCREENSHOT ${file}`);
  }

  // not-set-up
  const labRow = await evalIn(`${rowOf("lab-box")}.textContent`);
  check("not-set-up: reads Not set up", labRow.includes("Not set up"), labRow);
  const labButtons = await evalIn(`[...${rowOf("lab-box")}.querySelectorAll('button')].map((b) => b.textContent.trim() || b.getAttribute('aria-label'))`);
  check("not-set-up: Retry setup and Remove, and no menu", js(labButtons) === js(["Retry setup", "Remove"]), labButtons);
  for (const mode of ["dark", "light"]) { await theme(mode); await shot("not-set-up", [rowOf("lab-box")]); }

  // Remove from a not-set-up row opens the computer's own sheet on its Remove confirm, naming the key.
  await press(button("Remove", rowOf("lab-box")));
  await until(() => evalIn(`!!${top}?.textContent.includes("Remove lab-box")`), 20_000, "lab-box's Remove confirm");
  const confirm = await evalIn(`${top}.textContent`);
  check("not-set-up: Remove opens the computer's confirm, which names its key", /key/i.test(confirm), confirm);
  await press(button("Cancel", top));
  await until(() => evalIn(`!${top}?.textContent.includes("Remove lab-box")`), 10_000, "the confirm closed");
  check("not-set-up: Cancel keeps it", (await names()).includes("lab-box"));

  // blaxel
  await press(button("More for sandbox-ui", rowOf("sandbox-ui")));
  await until(() => evalIn(`!!${menuItem("Remove")}`), 5_000, "sandbox-ui's menu");
  for (const mode of ["dark", "light"]) {
    await theme(mode);
    if (!(await evalIn(`!!${menuItem("Remove")}`))) await press(button("More for sandbox-ui", rowOf("sandbox-ui")));
    await until(() => evalIn(`!!${menuItem("Remove")}`), 5_000, "sandbox-ui's menu");
    await shot("blaxel-row", [list, `document.querySelector('.menu')`]);
  }
  check("blaxel: its menu offers Remove", await evalIn(`!!${menuItem("Remove")}`));
  await app.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await app.page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  await until(() => evalIn(`!document.querySelector('.menu')`), 5_000, "the menu closed");

  // add
  await press(`document.querySelector('[data-setting="add-computer"] button')`);
  await until(() => evalIn(`!!${top}?.querySelector('[aria-label="Make a new one"]')`), 10_000, "Add's list");
  await sleep(600);
  const offered = await evalIn(`[...${top}.querySelectorAll('.cc-nm')].map((n) => n.textContent.trim())`);
  check("add: a computer you have and Google Cloud, no Blaxel, AWS or Mac", offered.includes("Google Cloud") && !offered.some((n) => /Blaxel|AWS|Mac/.test(n)), offered);
  const drivers = (await api.call("computers.drivers", {})).map((d) => d.id);
  check("add: the server offers existing and gcp only", js(drivers) === js(["existing", "gcp"]), drivers);
  for (const mode of ["dark", "light"]) { await theme(mode); await shot("add-list", [top]); }
}

try {
  await main();
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
} finally {
  await teardown();
}
