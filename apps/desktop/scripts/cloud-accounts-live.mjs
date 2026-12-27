/**
 * Live check for the cloud accounts Realm stores beside each CLI sign-in (Settings ▸ Devices ▸ Cloud accounts).
 *
 *   gh workflow run live-check.yml -f ref=<branch> -f script=cloud-accounts-live.mjs
 *
 * The built app boots quietly on a scratch REALM_HOME. `gcloud` on the PATH is a stand-in that writes
 * down every call with the config folder it was given. It answers as you@example.com, or as
 * stub-agent-1@example.com when handed a folder under the Realm home, and its browser sign-in writes a
 * file into that folder. No Keychain item is added or read, and REALM_AWS_HOSTS is unset.
 *
 * 3.2 offers Google Cloud only, so this checks Google Cloud's accounts. Blaxel and AWS are no longer
 * in Cloud accounts, and the first check is that they are not.
 *
 *   devices-before        the gcloud sign-in with Add account under it.
 *   devices-add-account   the Add account sheet for Google Cloud.
 *   devices-after         a stored Google Cloud account, the default picker, and the machines made on
 *                         each account listed under Computers.
 *
 * Every capture is taken dark and light, into LIVE_OUT.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-cloud-accounts-live");
fs.mkdirSync(OUT, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-cloud-accounts-"));
const bin = path.join(scratch, "bin");
const cliLog = path.join(scratch, "cli.log");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "gcloud"), `#!${process.execPath}
const said = process.argv.slice(2).filter((a) => a !== "--format=json" && a !== "--quiet").join(" ");
const config = process.env.CLOUDSDK_CONFIG ?? "";
require("node:fs").appendFileSync(${js(cliLog)}, JSON.stringify({ cli: "gcloud", said, config }) + "\\n");
const out = (v) => { process.stdout.write(JSON.stringify(v)); process.exit(0); };
const stored = config.includes("cloud-accounts");
if (said.startsWith("auth login")) { const fs = require("node:fs"); fs.mkdirSync(config, { recursive: true }); fs.writeFileSync(require("node:path").join(config, "credentials.db"), "stub"); process.exit(0); }
if (said.startsWith("auth list")) out([{ account: stored ? "stub-agent-1@example.com" : "you@example.com", status: "ACTIVE" }]);
if (said.startsWith("billing accounts list")) out([{ name: "billingAccounts/000000-AAAAAA-000000", displayName: "Stub credits", open: true }]);
if (said.startsWith("billing projects list")) out([{ projectId: "stub-project", billingEnabled: true }]);
process.stderr.write("stand-in gcloud has no answer for: " + said + "\\n"); process.exit(2);
`, { mode: 0o755 });
function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(String(msg.id))?.(msg); });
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

const httpPort = await freePort();
const web = spawn("python3", ["-m", "http.server", String(httpPort), "--bind", "127.0.0.1"], { cwd: path.join(desktopRoot, "out/renderer"), stdio: "ignore" });
const rendererUrl = `http://127.0.0.1:${httpPort}/index.html`;
let app = null, api = null;

async function teardown() {
  api?.close();
  await app?.stop().catch(() => {});
  web.kill();
  fs.rmSync(scratch, { recursive: true, force: true });
}

const page = () => app.page;
const evalIn = (expr) => page().eval(expr);
const button = (scope, label) => `[...(${scope}).querySelectorAll('button')].find((b) => b.textContent.trim() === ${js(label)})`;
const DIALOG = `document.querySelector('.sheet[role="dialog"]')`;
const GCP = `document.querySelector('[aria-label="Google Cloud"]')`;
const COMPUTERS = `document.querySelector('ul[aria-label="Computers"]')`;
const sql = (query) => execFileSync("/usr/bin/sqlite3", [path.join(app.home, "realm.db"), query], { encoding: "utf8" }).trim();

async function setTheme(theme) {
  await api.call("settings.set", { key: "ui.theme", value: theme });
  await until(() => evalIn(`document.documentElement.dataset.mode === ${js(theme)}`), 5_000, theme);
  await sleep(600);
}

/** The page is clear over the window's material, which a CDP capture does not hold, so each capture
 *  is laid over the theme's page colour, made solid over a ground like the material's. */
async function flatten() {
  const { r, g, b } = await evalIn(`(() => {
    const probe = document.createElement("div");
    probe.style.background = "var(--page)";
    document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const base = document.documentElement.dataset.mode === "light" ? "rgb(246 246 246)" : "rgb(30 30 30)";
    const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
    ctx.fillStyle = base; ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = colour; ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return { r, g, b };
  })()`);
  await page().send("Emulation.setDefaultBackgroundColorOverride", { color: { r, g, b, a: 1 } });
}

/** `box` is an expression for the rectangle to capture, read again until it holds still. */
async function shoot(name, box) {
  await flatten();
  let r = await evalIn(box);
  for (let i = 0; i < 20; i++) { await sleep(150); const again = await evalIn(box); if (js(again) === js(r)) break; r = again; }
  if (!r) throw new Error(`nothing to capture for ${name}`);
  const pad = 20;
  const file = path.join(OUT, `${name}.png`);
  await app.screenshot(file, { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: r.width + pad * 2, height: r.height + pad * 2 });
  console.log(`SCREENSHOT ${file}`);
}

const rect = (sel) => `(() => { const n = ${sel}; if (!n) return null; const b = n.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()`;
const DEVICES_BOX = `(() => {
  const head = document.querySelector('[data-setting="computers"]'); const last = ${GCP};
  if (!head || !last) return null; head.scrollIntoView({ block: "start" });
  const a = head.getBoundingClientRect(), b = last.getBoundingClientRect();
  return { x: Math.min(a.x, b.x), y: a.y, width: Math.max(a.width, b.width), height: b.bottom - a.y }; })()`;

async function shootBoth(name) {
  for (const theme of ["dark", "light"]) { await setTheme(theme); await shoot(`${name}-${theme}`, DEVICES_BOX); }
}

const log = () => fs.readFileSync(cliLog, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));

try {
  await until(() => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");
  app = await launchLiveApp({
    name: "cloud-accounts", rendererUrl,
    env: { SHELL: "/usr/bin/false", PATH: `${bin}:${process.env.PATH}`, REALM_AWS_HOSTS: "" },
  });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  await setupLiveSpace(page(), "Realm");
  await evalIn("location.reload()").catch(() => {});
  await until(() => evalIn(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page().send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1400, deviceScaleFactor: 2, mobile: false });
  await until(async () => {
    await page().send("Input.dispatchKeyEvent", { type: "keyDown", modifiers: process.platform === "darwin" ? 4 : 2, key: ",", code: "Comma", windowsVirtualKeyCode: 188 });
    await page().send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: process.platform === "darwin" ? 4 : 2, key: ",", code: "Comma", windowsVirtualKeyCode: 188 });
    await sleep(1000);
    return evalIn(`!!document.querySelector('input[name="settings-page-tab"][value="devices"]')`);
  }, 20_000, "settings");
  await evalIn(`document.querySelector('input[name="settings-page-tab"][value="devices"]').click()`);
  await until(() => evalIn(`!!${GCP} && ${GCP}.textContent.includes("you@example.com")`), 20_000, "the gcloud account");
  check("Cloud accounts offers Google Cloud only", await evalIn(`!document.querySelector('[aria-label="Blaxel"]') && !document.querySelector('[aria-label="AWS"]')`));
  check("Google Cloud has Add account", await evalIn(`!!${button(GCP, "Add account")}`));
  await shootBoth("devices-before");

  for (const theme of ["dark", "light"]) {
    await setTheme(theme);
    await evalIn(`${button(GCP, "Add account")}.click()`);
    await until(() => evalIn(`!!${DIALOG}`), 5_000, "the Add account sheet");
    await shoot(`devices-add-account-${theme}`, rect(DIALOG));
    if (theme === "dark") { await evalIn(`${button(DIALOG, "Cancel")}.click()`); await until(() => evalIn(`!${DIALOG}`), 5_000, "the sheet to close"); }
  }
  await evalIn(`${button(DIALOG, "Sign in in browser")}.click()`);
  await until(() => evalIn(`${GCP}.textContent.includes("Signed in through the browser")`), 20_000, "the stored Google Cloud account");
  const status = await api.call("cloud.status", {});
  const gcpAccount = status.accounts.find((a) => a.provider === "gcp");
  check("the account is stored under the name gcloud signed in as", gcpAccount?.name === "stub-agent-1@example.com", status.accounts);

  const calls = log();
  check("gcloud signs in and is read with the account's own CLOUDSDK_CONFIG",
    calls.filter((c) => c.cli === "gcloud" && c.config.includes(gcpAccount.id)).map((c) => c.said.split(" ").slice(0, 2).join(" ")).slice(0, 2).join(",") === "auth login,auth list",
    calls.filter((c) => c.cli === "gcloud"));
  check("no CLI is asked to sign out", !calls.some((c) => /revoke|logout/.test(c.said)));
  const folder = path.join(app.home, "cloud-accounts", gcpAccount.id);
  check("the sign-in lands in Realm's folder", fs.existsSync(path.join(folder, "gcloud", "credentials.db")));

  const spec = js({ provider: "gcp", region: "us-central1", size: "e2-standard-4", diskGb: 100, idleStopMinutes: 30, spot: false });
  sql(`INSERT INTO cloud_hosts (id, provider, driver, name, region, spec_json, provider_ref, last_state, setup_state, account, account_id, created_at, updated_at) VALUES
    ('stub-cli-host', 'gcp', 'gcp', 'stub-box-1', 'us-central1', '${spec}', 'stub-box-1', 'running', 'ready', 'you@example.com', NULL, 1, 1),
    ('stub-stored-host', 'gcp', 'gcp', 'stub-box-2', 'us-central1', '${spec}', 'stub-box-2', 'running', 'ready', 'stub-agent-1@example.com', '${gcpAccount.id}', 2, 2)`);
  await api.call("cloud.accounts.setDefault", { provider: "gcp", id: gcpAccount.id });
  await evalIn(`document.querySelector('input[name="settings-page-tab"][value="general"]')?.click()`);
  await sleep(300);
  await evalIn(`document.querySelector('input[name="settings-page-tab"][value="devices"]').click()`);
  await until(() => evalIn(`!!${COMPUTERS} && ${COMPUTERS}.textContent.includes("stub-box-2")`), 20_000, "the machines");
  check("the machines made on each account are listed under Computers",
    await evalIn(`!!${COMPUTERS}.querySelector('li[aria-label="stub-box-1"]') && !!${COMPUTERS}.querySelector('li[aria-label="stub-box-2"]')`));
  const picked = () => evalIn(`document.querySelector('select[aria-label="Default Google Cloud account"]')?.value`);
  await until(async () => (await picked()) === gcpAccount.id, 10_000, "the default picker").catch(() => {});
  check("the default picker names the stored account", (await picked()) === gcpAccount.id, await picked());
  await shootBoth("devices-after");

  await api.call("cloud.accounts.disconnect", { provider: "gcp", accountId: gcpAccount.id });
  check("a disconnected stored account's machine leaves the machine chip, the CLI's stays",
    (await api.call("hosts.list", {})).hosts.map((h) => h.id).filter((id) => id.startsWith("stub-")).join(",") === "stub-cli-host");
  const refused = await api.call("cloud.accounts.remove", { id: gcpAccount.id }).then(() => null, (e) => e.message);
  check("Remove waits until its machines are gone", /Remove the machine on stub-agent-1@example\.com first/.test(refused ?? ""), refused);
  sql("DELETE FROM cloud_hosts WHERE id = 'stub-stored-host'");
  const after = await api.call("cloud.accounts.remove", { id: gcpAccount.id });
  check("Remove deletes the account's folder and record", !fs.existsSync(folder) && !after.accounts.some((a) => a.id === gcpAccount.id));
  check("and the default falls back to the gcloud sign-in", after.defaultAccounts.gcp === "cli");
} catch (err) {
  process.exitCode = 1;
  console.error(err);
  await app?.screenshot(path.join(OUT, "failed.png")).catch(() => {});
} finally {
  await teardown();
}
