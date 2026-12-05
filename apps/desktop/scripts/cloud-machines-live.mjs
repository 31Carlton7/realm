/**
 * Live check for Settings ▸ Devices ▸ Cloud machines
 * (run with: pnpm build && node apps/desktop/scripts/cloud-machines-live.mjs).
 *
 * The BUILT app, quiet, on a scratch REALM_HOME and a scratch HOME, through `launchLiveApp`, with the
 * renderer over http so the squircle worklet loads. `gcloud` on the PATH is a stand-in that answers
 * from a table and logs every call, so the section's reads, Add and Remove run Realm's real code end
 * to end and nothing reaches Google Cloud.
 *
 *   empty    signed in, one open billing account picked for you, no project yet: Add is off.
 *   chosen   a project picked; Add opens its sheet with the shape and the hourly price.
 *   added    Add machine makes the instance (the stand-in logs `compute instances create`).
 *   remove   Remove asks first; confirming deletes the instance and its disk, then the row.
 *   marks    rows for a GCP, an AWS and a Blaxel machine, written straight into the scratch DB, each
 *            wearing its provider's own logo in colour. Only the GCP one can be driven yet.
 *
 * Every capture is taken dark and light. PNGs go to LIVE_OUT_DIR.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/cloud-machines");
fs.mkdirSync(OUT_DIR, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratch = fs.mkdtempSync(path.join(os.homedir(), "realm-scratch", "cloud-machines-"));
const home = path.join(scratch, "home");
const bin = path.join(scratch, "bin");
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(bin, { recursive: true });
const gcloudLog = path.join(scratch, "gcloud.log");
const instances = path.join(scratch, "instances.json");
fs.writeFileSync(instances, "[]");

/* The stand-in gcloud: a node script reading its own args. Instances live in a JSON file, so describe
   after delete answers "was not found" the way Compute Engine does. */
fs.writeFileSync(path.join(bin, "gcloud"), `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2).filter((a) => a !== "--format=json" && a !== "--quiet");
fs.appendFileSync(${js(gcloudLog)}, args.join(" ") + "\\n");
const said = args.join(" ");
const list = () => JSON.parse(fs.readFileSync(${js(instances)}, "utf8"));
const out = (v) => { process.stdout.write(JSON.stringify(v)); process.exit(0); };
if (said.startsWith("auth list")) out([{ account: "you@example.com", status: "ACTIVE" }]);
if (said.startsWith("billing accounts list")) out([
  { name: "billingAccounts/000000-AAAAAA-000000", displayName: "Google Cloud credits", open: true },
  { name: "billingAccounts/000000-BBBBBB-000000", displayName: "Old account", open: false },
]);
if (said.startsWith("billing projects list")) out([{ projectId: "realm-hosts", billingEnabled: true }, { projectId: "side-project", billingEnabled: true }]);
if (said.startsWith("compute instances create")) { fs.writeFileSync(${js(instances)}, JSON.stringify([...list(), args[3]])); out([{ name: args[3], status: "RUNNING" }]); }
if (said.startsWith("compute instances delete")) { fs.writeFileSync(${js(instances)}, JSON.stringify(list().filter((n) => n !== args[3]))); out(null); }
if (said.startsWith("compute instances describe")) {
  if (list().includes(args[3])) out({ name: args[3], status: "RUNNING" });
  process.stderr.write("ERROR: (gcloud.compute.instances.describe) The resource 'x' was not found\\n"); process.exit(1);
}
process.stderr.write("stand-in gcloud has no answer for: " + said + "\\n"); process.exit(2);
`, { mode: 0o755 });
const calls = () => fs.readFileSync(gcloudLog, "utf8").trim().split("\n").filter(Boolean);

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
  await until(() => evalIn(`!!document.querySelector('[aria-label="Google Cloud"]')`), 15_000, "the cloud section");
  await sleep(400);
}

/** One capture per face of the box from the section's head to `last`, or of `sel` alone. */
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
    name: "cloud-machines", inspect: true, rendererUrl, timeoutMs: 60_000,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
    env: { HOME: home, PATH: `${bin}:${process.env.PATH}`, REALM_LIVE_SCRATCH: "1" },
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
  await until(() => evalIn(`!!document.querySelector('[aria-label="Google Cloud"]')`), 20_000, "the cloud section");
  const text = () => evalIn(`document.querySelector('[aria-label="Google Cloud"]').textContent`);
  await until(async () => (await text()).includes("you@example.com"), 15_000, "the gcloud account");
  check("reads the account and lists billing accounts through gcloud", calls().some((c) => c.startsWith("auth list")) && calls().some((c) => c.startsWith("billing accounts list")), calls());
  check("picks the one open billing account and lists its projects", calls().includes("billing projects list --billing-account=000000-AAAAAA-000000"));
  check("Add is off until a project is chosen", await evalIn(`${button("Add a machine")}.disabled`));
  await shots("empty");

  await evalIn(`(() => { const s = document.querySelector('select[aria-label="Project"]'); s.value = "realm-hosts"; s.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
  await until(() => evalIn(`!${button("Add a machine")}.disabled`), 10_000, "Add enabled");
  await shots("chosen");

  await press(button("Add a machine"));
  await until(() => evalIn(`!!${button("Add machine")}`), 5_000, "the add sheet");
  const sheet = await evalIn(`document.querySelector('.sheet[role="dialog"]').textContent`);
  check("the sheet names the shape, the project and the hourly price", /e2-standard-4/.test(sheet) && /realm-hosts/.test(sheet) && /\$0\.13 an hour/.test(sheet), sheet);
  await shots("add-sheet", { sel: '.sheet[role="dialog"]', after: () => press(button("Add a machine")).then(() => until(() => evalIn(`!!${button("Add machine")}`), 5_000, "sheet")) });

  await press(button("Add machine"));
  await until(() => evalIn(`document.querySelector('[aria-label="Cloud machines"]').textContent.includes("Running")`), 15_000, "the new machine");
  const create = calls().find((c) => c.startsWith("compute instances create"));
  check("Add machine creates one e2-standard-4 in realm-hosts", !!create && create.includes("--project=realm-hosts") && create.includes("--machine-type=e2-standard-4"), create);
  await shots("added");

  const name = await evalIn(`document.querySelector('[aria-label="Cloud machines"] .settings-row-name').textContent`);
  await press(button(`Remove ${name}`));
  await until(() => evalIn(`!!${button("Remove machine")}`), 5_000, "the remove confirm");
  check("Remove asks first, naming the machine", (await evalIn(`document.querySelector('.sheet[role="dialog"]').textContent`)).includes(name));
  check("nothing is deleted before the confirm", !calls().some((c) => c.startsWith("compute instances delete")));
  await shots("remove-confirm", { sel: '.sheet[role="dialog"]', after: () => press(button(`Remove ${name}`)).then(() => until(() => evalIn(`!!${button("Remove machine")}`), 5_000, "confirm")) });

  await press(button("Remove machine"));
  await until(() => evalIn(`document.querySelector('[aria-label="Cloud machines"]').textContent.includes("No cloud machines yet")`), 15_000, "the row gone");
  const spec = (provider, size, region, diskGb) => js({ provider, region, size, diskGb, idleStopMinutes: provider === "blaxel" ? null : 30, spot: false });
  const rows = [["01J0000000000000000000000A", "gcp", "realm-gcp-host", "us-central1", spec("gcp", "e2-standard-4", "us-central1", 100)],
    ["01J0000000000000000000000B", "aws", "realm-aws-host", "us-east-1", spec("aws", "m7g.xlarge", "us-east-1", 100)],
    ["01J0000000000000000000000C", "blaxel", "realm-blaxel-host", "us-pdx-1", spec("blaxel", "8192", "us-pdx-1", 50)]];
  const sql = rows.map(([id, p, n, r, sp], i) => `INSERT INTO cloud_hosts (id, provider, name, region, spec_json, provider_ref, last_state, created_at, updated_at) VALUES ('${id}', '${p}', '${n}', '${r}', '${sp.replaceAll("'", "''")}', 'ref-${i}', '${i === 2 ? "paused" : "running"}', ${i + 1}, ${i + 1});`).join("\n");
  execFileSync("sqlite3", [path.join(app.home, "realm.db"), sql]);
  await shots("marks", { after: async () => {
    await until(() => evalIn(`document.querySelectorAll('[aria-label="Cloud machines"] svg[data-brand]').length === 3`), 10_000, "three marked rows");
  } });
  check("each machine wears its provider's logo", js(await evalIn(`[...document.querySelectorAll('[aria-label="Cloud machines"] svg[data-brand]')].map((s) => s.dataset.brand)`)) === js(["googleCloud", "aws", "blaxel"]));

  check("Remove deletes the instance with its disk, then checks it is gone", calls().some((c) => c.startsWith(`compute instances delete ${name}`) && c.includes("--delete-disks=all")) && calls().some((c) => c.startsWith(`compute instances describe ${name}`)));
}

try {
  await main();
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
} finally {
  await teardown();
}
