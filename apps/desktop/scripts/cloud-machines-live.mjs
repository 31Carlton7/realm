/**
 * Live check for Settings ▸ Devices ▸ Cloud machines
 * (run with: pnpm build && node apps/desktop/scripts/cloud-machines-live.mjs).
 *
 * The BUILT app, quiet, on a scratch REALM_HOME and a scratch HOME, through `launchLiveApp`, with the
 * renderer over http so the squircle worklet loads. `gcloud` and `aws` on the PATH are stand-ins that
 * answer from a table and log every call, so the section's reads, Add and Remove run Realm's real code
 * end to end and nothing reaches Google Cloud or AWS. The app's SHELL answers nothing, so no login
 * PATH goes ahead of the stand-ins. REALM_AWS_HOSTS=1 shows the AWS row.
 *
 *   empty    signed in, one open billing account picked for you, no project yet: Add is off.
 *   chosen   a project picked; Add opens its sheet with the shape and the hourly price.
 *   added    Add machine makes the instance (the stand-in logs `compute instances create`).
 *   remove   Remove asks first; confirming deletes the instance and its disk, then the row.
 *   aws      the AWS row names the account; Add an instance opens its sheet, launches one m7g.xlarge
 *            in the realm-hosts group, and Remove terminates it and waits until it is gone.
 *   picker   the machine chip's Add a computer sheet: every provider's row has Add (the Blaxel row from
 *            a stand-in bl config); AWS's Add confirms with the same sheet Settings shows, makes the
 *            instance through the stand-in, and the chip's menu lists it.
 *   marks    rows for a GCP, an AWS and a Blaxel machine, written straight into the scratch DB, each
 *            wearing its provider's own logo in colour.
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

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-cloud-machines-"));
const home = path.join(scratch, "home");
const bin = path.join(scratch, "bin");
fs.mkdirSync(home, { recursive: true });
fs.mkdirSync(bin, { recursive: true });
fs.mkdirSync(path.join(home, ".blaxel"), { recursive: true });
fs.writeFileSync(path.join(home, ".blaxel", "config.yaml"), "context:\n  workspace: your-team\nworkspaces:\n- name: your-team\n");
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

/* The stand-in aws: EC2 instances live in a JSON file, so describe after terminate answers NotFound. */
const awsLog = path.join(scratch, "aws.log");
const ec2 = path.join(scratch, "ec2.json");
fs.writeFileSync(ec2, "[]");
fs.writeFileSync(awsLog, "");
fs.writeFileSync(path.join(bin, "aws"), `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2).filter((a, i, all) => a !== "--output" && all[i - 1] !== "--output");
fs.appendFileSync(${js(awsLog)}, args.join(" ") + "\\n");
const said = args.join(" ");
const list = () => JSON.parse(fs.readFileSync(${js(ec2)}, "utf8"));
const id = () => args[args.indexOf("--instance-ids") + 1];
const out = (v) => { process.stdout.write(v === null ? "" : JSON.stringify(v)); process.exit(0); };
if (said.startsWith("sts get-caller-identity")) out({ Account: "000000000000", Arn: "arn:aws:iam::000000000000:user/you", UserId: "AIDAFAKE" });
if (said.startsWith("ec2 describe-security-groups")) { process.stderr.write("An error occurred (InvalidGroup.NotFound) when calling the DescribeSecurityGroups operation\\n"); process.exit(254); }
if (said.startsWith("ec2 create-security-group")) out({ GroupId: "sg-00000000000000001" });
if (said.startsWith("ec2 authorize-security-group-ingress")) out({ Return: true });
if (said.startsWith("ec2 run-instances")) { const i = "i-0000000000000000" + (list().length + 1); fs.writeFileSync(${js(ec2)}, JSON.stringify([...list(), i])); out({ Instances: [{ InstanceId: i, State: { Name: "pending" } }] }); }
if (said.startsWith("ec2 terminate-instances")) { fs.writeFileSync(${js(ec2)}, JSON.stringify(list().filter((i) => i !== id()))); out({ TerminatingInstances: [] }); }
if (said.startsWith("ec2 wait instance-terminated")) out(null);
if (said.startsWith("ec2 describe-instances")) {
  if (list().includes(id())) out({ Reservations: [{ Instances: [{ InstanceId: id(), State: { Name: "running" } }] }] });
  process.stderr.write("An error occurred (InvalidInstanceID.NotFound) when calling the DescribeInstances operation\\n"); process.exit(254);
}
process.stderr.write("stand-in aws has no answer for: " + said + "\\n"); process.exit(2);
`, { mode: 0o755 });
const awsCalls = () => fs.readFileSync(awsLog, "utf8").trim().split("\n").filter(Boolean);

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
const menuItem = (label) => `[...document.querySelectorAll('.menu [role=menuitem]')].find((m) => m.querySelector('.menu-label')?.textContent.trim() === ${js(label)})`;
/** A machine's Remove, from its ⋯. */
async function removeFromMenu(name) {
  await press(button(`More for ${name}`));
  await until(() => evalIn(`!!${menuItem("Remove")}`), 5_000, "the machine's menu");
  await press(menuItem("Remove"));
}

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
    env: { HOME: home, SHELL: "/usr/bin/false", PATH: `${bin}:${process.env.PATH}`, REALM_LIVE_SCRATCH: "1", REALM_AWS_HOSTS: "1", REALM_HTML_MENUS: "1" },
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
  await removeFromMenu(name);
  await until(() => evalIn(`!!${button("Remove machine")}`), 5_000, "the remove confirm");
  check("Remove asks first, naming the machine", (await evalIn(`document.querySelector('.sheet[role="dialog"]').textContent`)).includes(name));
  check("nothing is deleted before the confirm", !calls().some((c) => c.startsWith("compute instances delete")));
  await shots("remove-confirm", { sel: '.sheet[role="dialog"]', after: () => removeFromMenu(name).then(() => until(() => evalIn(`!!${button("Remove machine")}`), 5_000, "confirm")) });

  await press(button("Remove machine"));
  await until(() => evalIn(`document.querySelector('[aria-label="Cloud machines"]').textContent.includes("No cloud machines yet")`), 15_000, "the row gone");

  const awsRow = () => evalIn(`document.querySelector('[aria-label="AWS"]').textContent`);
  await until(async () => (await awsRow()).includes("000000000000"), 15_000, "the aws account");
  check("reads the AWS account through the aws CLI", awsCalls().includes("sts get-caller-identity"), awsCalls());
  check("the AWS row wears the AWS logo", await evalIn(`document.querySelector('[aria-label="AWS"] svg[data-brand]')?.dataset.brand === "aws"`));
  await press(button("Add an instance"));
  await until(() => evalIn(`!!${button("Add instance")}`), 5_000, "the AWS add sheet");
  const awsSheet = await evalIn(`document.querySelector('.sheet[role="dialog"]').textContent`);
  check("the AWS sheet names the shape, the account and the hourly price", /m7g\.xlarge/.test(awsSheet) && /000000000000/.test(awsSheet) && /\$0\.17 an hour/.test(awsSheet), awsSheet);
  check("nothing is launched before the sheet is confirmed", !awsCalls().some((c) => c.startsWith("ec2 run-instances")));
  await shots("aws-add-sheet", { sel: '.sheet[role="dialog"]', after: () => press(button("Add an instance")).then(() => until(() => evalIn(`!!${button("Add instance")}`), 5_000, "sheet")) });
  await press(button("Add instance"));
  await until(() => evalIn(`document.querySelector('[aria-label="Cloud machines"]').textContent.includes("m7g.xlarge")`), 15_000, "the new instance");
  const launch = awsCalls().find((c) => c.startsWith("ec2 run-instances"));
  check("Add instance makes the realm-hosts group open to Tailscale only, then launches one m7g.xlarge in it",
    awsCalls().some((c) => c.includes("authorize-security-group-ingress") && c.includes("--protocol udp --port 41641")) && !!launch && launch.includes("--instance-type m7g.xlarge") && launch.includes("--security-group-ids sg-00000000000000001"), launch);
  await shots("aws-added");
  const awsName = await evalIn(`document.querySelector('[aria-label="Cloud machines"] .settings-row-name').textContent`);
  await removeFromMenu(awsName);
  await until(() => evalIn(`!!${button("Remove machine")}`), 5_000, "the AWS remove confirm");
  check("the AWS confirm says it deletes on AWS with its disk", (await evalIn(`document.querySelector('.sheet[role="dialog"]').textContent`)).includes("Deletes it on AWS, with its 100 GB disk."));
  await press(button("Remove machine"));
  await until(() => evalIn(`document.querySelector('[aria-label="Cloud machines"]').textContent.includes("No cloud machines yet")`), 15_000, "the AWS row gone");
  check("Remove terminates the instance, waits for it, then checks it is gone",
    ["ec2 terminate-instances", "ec2 wait instance-terminated", "ec2 describe-instances"].every((v) => awsCalls().some((c) => c.startsWith(v))), awsCalls());

  await picker(space);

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

/** The Add a computer sheet, from the machine chip of a session in `space`. */
async function picker(space) {
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Train the ranking model" });
  await api.call("sessions.send", { id: session.id, text: "Train the ranking model on the new set." });
  const escape = () => app.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
  // Settings is up from the checks before; Escape puts the page away.
  await escape();
  await until(() => evalIn(`!document.querySelector('input[name="settings-page-tab"]')`), 5_000, "Settings put away");
  await until(() => evalIn(`!!document.querySelector('[data-session="${session.id}"]')`), 20_000, "the session row");
  await press(`document.querySelector('[data-session="${session.id}"]')`);
  await until(() => evalIn(`!!document.querySelector('.strip-machine')`), 20_000, "the machine chip");
  const openSheet = async () => {
    await press(`document.querySelector('.strip-machine')`);
    await until(() => evalIn(`!!document.querySelector('.machine-menu')`), 5_000, "the chip's menu");
    await press(`[...document.querySelectorAll('.machine-menu .list-row')].find((r) => r.textContent.includes('Add a computer'))`);
    await until(() => evalIn(`[...document.querySelectorAll('.add-computer-kinds button')].filter((b) => b.textContent === "Add" && !b.disabled).length === 3`), 15_000, "Add on every provider");
  };
  const rowAdd = (name) => `[...document.querySelectorAll('.add-computer-kinds li')].find((li) => li.querySelector('b')?.textContent === ${js(name)})?.querySelector('button')`;
  // The Mac's name is its real ComputerName ("Name's MacBook Pro"); stills are posted, so drop the owner.
  const hideOwner = () => evalIn(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/^[^\\n]*?[\\u2019']s (.*?Mac)/, "$1"); return true; })()`);
  const capture = async (tag, mode, sel) => {
    await sleep(350);
    await hideOwner();
    const b = await evalIn(`__live.box(document.querySelector(${js(sel)}))`);
    const r = await app.page.send("Page.captureScreenshot", { format: "png", clip: { x: Math.max(0, b.x - 16), y: Math.max(0, b.y - 16), width: b.w + 32, height: b.h + 32, scale: 2 } });
    const file = path.join(OUT_DIR, `${tag}-${mode}.png`);
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    console.log(`SCREENSHOT ${file}`);
  };

  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => evalIn(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    await openSheet();
    const rows = await evalIn(`[...document.querySelectorAll('.add-computer-kinds li')].map((li) => li.querySelector('b').textContent + ": " + (li.querySelector('button')?.textContent ?? "-"))`);
    check(`${mode}: every cloud provider has Add, and the Mac row has none`, js(rows) === js(["Google Cloud: Add", "AWS: Add", "Blaxel: Add", "A Mac on this network: -"]), rows);
    await capture("picker", mode, '.sheet[role="dialog"]');
    await press(rowAdd("AWS"));
    await until(() => evalIn(`!!${button("Add instance")}`), 5_000, "the AWS confirm");
    const confirm = await evalIn(`document.querySelector('.sheet[role="dialog"]').textContent`);
    check(`${mode}: the picker's confirm names the shape, the account and the price`, /m7g\.xlarge/.test(confirm) && /000000000000/.test(confirm) && /\$0\.17 an hour/.test(confirm), confirm);
    await capture("picker-confirm", mode, '.sheet[role="dialog"]');
    await press(button("Back"));
    await until(() => evalIn(`!!document.querySelector('.add-computer-kinds')`), 5_000, "back on the list");
    await escape();
    await until(() => evalIn(`!document.querySelector('[role="dialog"]')`), 5_000, "the sheet closed");
  }

  const launched = () => awsCalls().filter((c) => c.startsWith("ec2 run-instances")).length;
  const before = launched();
  await openSheet();
  await press(rowAdd("AWS"));
  await until(() => evalIn(`!!${button("Add instance")}`), 5_000, "the AWS confirm");
  await press(button("Add instance"));
  await until(() => evalIn(`!document.querySelector('[role="dialog"]')`), 15_000, "the sheet closed after the add");
  check("Add instance from the picker launches one instance", launched() === before + 1, awsCalls().slice(-4));
  const added = (await api.call("cloud.status", {})).hosts.at(-1);
  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => evalIn(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    await press(`document.querySelector('.strip-machine')`);
    await until(() => evalIn(`!!document.querySelector('.machine-menu')`), 5_000, "the chip's menu");
    check(`${mode}: the chip's menu lists the new instance at once`, (await evalIn(`document.querySelector('.machine-menu').textContent`)).includes(added.name));
    await capture("picker-added", mode, ".machine-menu");
    await escape();
    await until(() => evalIn(`!document.querySelector('.machine-menu')`), 5_000, "the menu closed");
  }
  await api.call("cloud.hosts.remove", { id: added.id });
  await openSettings("devices");
}

try {
  await main();
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
} finally {
  await teardown();
}
