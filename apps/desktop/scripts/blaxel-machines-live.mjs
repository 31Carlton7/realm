/**
 * Live check for the Blaxel entry in Settings ▸ Devices ▸ Cloud machines
 * (run with: pnpm build && node apps/desktop/scripts/blaxel-machines-live.mjs).
 *
 * The BUILT app, quiet, on a scratch REALM_HOME and a scratch HOME, through `launchLiveApp`. The
 * scratch HOME has a bl config naming a made-up workspace and no credentials, and `bl`, `gcloud` and
 * `aws` on the PATH are stand-ins that log every call, so nothing reaches Blaxel, Google Cloud or AWS.
 *
 *   section  the Blaxel row names the workspace and offers Add a sandbox, with no bl call made.
 *   sheet    Add a sandbox opens the options sheet with the workspace and price; Cancel makes nothing.
 *   row      a Blaxel host, written straight into the scratch DB, draws 8 GB · us-pdx-1 as its caption detail and Asleep as its state.
 *   remove   its Remove asks first and names the volume; Cancel deletes nothing.
 *
 * Every capture is taken dark and light. PNGs go to LIVE_OUT_DIR.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/blaxel-machines");
fs.mkdirSync(OUT_DIR, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratch = fs.mkdtempSync(path.join(os.homedir(), "realm-scratch", "blaxel-machines-"));
const home = path.join(scratch, "home");
const bin = path.join(scratch, "bin");
fs.mkdirSync(path.join(home, ".blaxel"), { recursive: true });
fs.mkdirSync(bin, { recursive: true });
fs.writeFileSync(path.join(home, ".blaxel", "config.yaml"), "context:\n  workspace: your-team\nworkspaces:\n- name: your-team\n");
const cliLog = path.join(scratch, "cli.log");
fs.writeFileSync(cliLog, "");
for (const cli of ["bl", "gcloud", "aws"]) {
  fs.writeFileSync(path.join(bin, cli), `#!${process.execPath}
require("node:fs").appendFileSync(${js(cliLog)}, ${js(cli)} + " " + process.argv.slice(2).join(" ") + "\\n");
if (${js(cli)} === "gcloud") { process.stdout.write("[]"); process.exit(0); }
if (${js(cli)} === "aws") { process.stderr.write("Unable to locate credentials\\n"); process.exit(253); }
process.stderr.write("stand-in bl: no answers here\\n"); process.exit(2);
`, { mode: 0o755 });
}
const blCalls = () => fs.readFileSync(cliLog, "utf8").split("\n").filter((l) => l.startsWith("bl "));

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

async function press(find) {
  const b = await evalIn(`(() => { const n = ${find}; if (!n) return null; n.scrollIntoView({ block: 'center' }); return __live.box(n); })()`);
  if (!b) throw new Error(`nothing to press: ${find}`);
  const at = { x: b.x + b.w / 2, y: b.y + b.h / 2, button: "left", clickCount: 1 };
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await app.page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
}

const button = (label) => `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === ${js(label)} || b.getAttribute('aria-label') === ${js(label)})`;
const dialogText = () => evalIn(`document.querySelector('.sheet[role="dialog"]')?.textContent ?? ""`);

async function openSettings(tab) {
  const has = () => evalIn(`!!document.querySelector('input[name="settings-page-tab"][value=${js(tab)}]')`);
  if (!(await has())) await app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).webContents.send("app:command", "settings.open")`);
  await until(has, 10_000, "Settings");
  await evalIn(`document.querySelector('input[name="settings-page-tab"][value=${js(tab)}]').click(), true`);
}

async function setFace(mode) {
  await openSettings("appearance");
  await evalIn(`document.querySelector('input[name="settings-theme"][value=${js(mode)}]').click(), true`);
  await until(() => evalIn(`document.documentElement.dataset.mode === ${js(mode)}`), 15_000, mode);
  await sleep(900);
  await openSettings("devices");
  await until(() => evalIn(`!!document.querySelector('[aria-label="Blaxel"]')`), 15_000, "the Blaxel row");
  await sleep(400);
}

/** One capture per face of the box from the section's head to the machine list, or of `sel` alone. */
async function shots(tag, { sel = null, pad = 16, after } = {}) {
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
  for (const mode of ["dark", "light"]) {
    await setFace(mode);
    await after?.();
    const look = () => evalIn(sel ? `(() => { const n = document.querySelector(${js(sel)}); return n && __live.box(n); })()` : `(() => {
      const head = document.querySelector('[data-setting="cloud-machines"]'); const list = document.querySelector('[aria-label="Cloud machines"]');
      if (!head || !list) return null; head.scrollIntoView({ block: 'start' });
      const a = __live.box(head), b = __live.box(list); return { x: Math.min(a.x, b.x), y: a.y, w: Math.max(a.w, b.w), h: b.y + b.h - a.y }; })()`);
    let b = await look();
    for (let i = 0; i < 20; i++) { await sleep(150); const again = await look(); if (js(again) === js(b)) break; b = again; }
    if (!b) throw new Error(`nothing to capture for ${tag}`);
    const clip = { x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad), width: b.w + pad * 2, height: b.h + pad * 2, scale: 2 };
    const page = await evalIn(`(() => { const n = document.createElement('div'); n.style.background = 'var(--page)'; document.body.append(n);
      const x = document.createElement('canvas').getContext('2d'); x.fillStyle = getComputedStyle(n).backgroundColor; n.remove();
      x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); })()`);
    await app.page.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: page[0], g: page[1], b: page[2], a: 1 } });
    const r = await app.page.send("Page.captureScreenshot", { format: "png", clip });
    await app.page.send("Emulation.setDefaultBackgroundColorOverride", {});
    const file = path.join(OUT_DIR, `${tag}-${mode}.png`);
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    console.log(`SCREENSHOT ${file}`);
  }
}

async function main() {
  app = await launchLiveApp({
    name: "blaxel-machines", inspect: true, rendererUrl, timeoutMs: 60_000,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
    env: { HOME: home, PATH: `${bin}:${process.env.PATH}`, REALM_LIVE_SCRATCH: "1", BL_API_KEY: "", BL_WORKSPACE: "" },
  });

  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const profile = (await api.call("profiles.list", {}))[0];
  const space = await api.call("spaces.create", { profileId: profile.id, name: "Cloud check" });
  await api.call("settings.set", { key: "ui.activeSpaceId", value: space.id });
  await until(() => app.main.eval(`require("electron").BrowserWindow.getAllWindows().some((w) => w.isResizable() && !w.webContents.isLoading())`), 30_000, "the window's first load");
  await app.page.send("Page.reload");
  await until(() => evalIn(`document.readyState === "complete" && document.body.innerText.includes("Cloud check")`), 30_000, "the window on its space");
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 2, mobile: false });
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await evalIn(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive'); hold();
    new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] });
    const banner = () => document.getElementById('live-scratch-banner')?.remove(); banner(); new MutationObserver(banner).observe(document.body, { childList: true }); return true; })()`);

  await openSettings("devices");
  await until(() => evalIn(`!!document.querySelector('[aria-label="Blaxel"]')`), 20_000, "the Blaxel row");
  const row = await evalIn(`document.querySelector('[aria-label="Blaxel"]').textContent`);
  check("the Blaxel row names the workspace from bl's config and says it pauses by itself", row.includes("your-team") && row.includes("Pauses by itself when idle"), row);
  check("the Blaxel logo is on the row", await evalIn(`document.querySelector('[aria-label="Blaxel"] svg[data-brand]')?.dataset.brand === "blaxel"`));
  check("opening Settings runs no bl command", blCalls().length === 0, blCalls());
  await shots("section");

  await press(button("Add a sandbox"));
  await until(() => evalIn(`!!${button("Add sandbox")}`), 5_000, "the add sheet");
  const sheet = await dialogText();
  check("the sheet names the workspace and the price", /In your-team\./.test(sheet) && /\$0\.33 an hour while busy/.test(sheet), sheet);
  await shots("add-sheet", { sel: '.sheet[role="dialog"]', after: () => press(button("Add a sandbox")).then(() => until(() => evalIn(`!!${button("Add sandbox")}`), 5_000, "sheet")) });
  await press(button("Cancel"));
  check("Cancel makes nothing", blCalls().length === 0 && (await api.call("cloud.status", {})).hosts.length === 0);

  const spec = js({ provider: "blaxel", region: "us-pdx-1", size: "8192", diskGb: 50, idleStopMinutes: null, spot: false });
  execFileSync("sqlite3", [path.join(app.home, "realm.db"),
    `INSERT INTO cloud_hosts (id, provider, name, region, spec_json, provider_ref, last_state, created_at, updated_at) VALUES ('01J0000000000000000000000C', 'blaxel', 'realm-blaxel-host', 'us-pdx-1', '${spec}', 'realm-blaxel-host', 'paused', 1, 1);`]);
  await shots("row", { after: () => until(() => evalIn(`document.querySelector('[aria-label="Cloud machines"]').textContent.includes("realm-blaxel-host")`), 10_000, "the Blaxel host") });
  const caption = await evalIn(`(() => {
    const name = [...document.querySelectorAll('[aria-label="Cloud machines"] .settings-row-name')].find((e) => e.textContent === "realm-blaxel-host");
    const row = name?.closest("li");
    return { detail: row?.querySelector(".account-cap-detail")?.textContent ?? null, state: row?.querySelector(".account-state")?.textContent ?? null };
  })()`);
  check("the host reads 8 GB, its region and Asleep", caption.detail === "8 GB · us-pdx-1" && caption.state === "Asleep", caption);

  await press(button("Remove realm-blaxel-host"));
  await until(() => evalIn(`!!${button("Remove machine")}`), 5_000, "the remove confirm");
  check("Remove asks first and names the Blaxel volume", (await dialogText()).includes("Deletes it on Blaxel, with its 50 GB volume."), await dialogText());
  await shots("remove-confirm", { sel: '.sheet[role="dialog"]', after: () => press(button("Remove realm-blaxel-host")).then(() => until(() => evalIn(`!!${button("Remove machine")}`), 5_000, "confirm")) });
  await press(button("Cancel"));
  check("Cancel deletes nothing", blCalls().length === 0 && (await api.call("cloud.status", {})).hosts.length === 1);
}

try {
  await main();
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
} finally {
  await teardown();
}
