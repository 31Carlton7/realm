/**
 * Live check for Disconnect on a cloud account Realm reads from a CLI sign-in (Settings ▸ Devices).
 *
 *   gh workflow run live-check.yml -f ref=<branch> -f script=cloud-cli-disconnect-live.mjs
 *
 * The built app boots quietly on a scratch REALM_HOME. `gcloud` on the PATH is a stand-in signed in
 * as you@example.com that writes down every call, and the Blaxel workspace comes from BL_WORKSPACE.
 * No Keychain item is added or read for the check, and REALM_AWS_HOSTS is unset. One Google Cloud
 * machine made before hosts recorded their account is written into the scratch database.
 *
 *   devices-before        the gcloud account with Disconnect, and its machine listed.
 *   devices-confirm       Disconnect asks first, saying the gcloud sign-in stays.
 *   devices-after         confirmed: Disconnected with Reconnect, and the machine hidden, not deleted.
 *
 * On a build without Disconnect for a CLI account it captures `devices-main` and stops, for the
 * changelog's before. Every capture is taken dark and light, into LIVE_OUT.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-cloud-cli-disconnect-live");
fs.mkdirSync(OUT, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-cloud-cli-disconnect-"));
const bin = path.join(scratch, "bin");
const gcloudLog = path.join(scratch, "gcloud.log");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "gcloud"), `#!${process.execPath}
const said = process.argv.slice(2).filter((a) => a !== "--format=json" && a !== "--quiet").join(" ");
require("node:fs").appendFileSync(${js(gcloudLog)}, said + "\\n");
const out = (v) => { process.stdout.write(JSON.stringify(v)); process.exit(0); };
if (said.startsWith("auth list")) out([{ account: "you@example.com", status: "ACTIVE" }]);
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
/** Opens the ⋯ in `scope` (its first) and returns an expression for its menu's row named `label`. */
const fromMenu = async (scope, label) => {
  await evalIn(`(${scope}).querySelector('button[aria-label^="More for"]').click()`);
  const item = `[...document.querySelectorAll('.menu [role=menuitem]')].find((m) => m.querySelector('.menu-label')?.textContent.trim() === ${js(label)})`;
  await until(() => evalIn(`!!${item}`), 5_000, `${label} in the menu`);
  return item;
};
const DIALOG = `document.querySelector('.sheet[role="dialog"]')`;
const GCP = `document.querySelector('[aria-label="Google Cloud"]')`;
const MACHINES = `document.querySelector('[aria-label="Cloud machines"]')`;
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
  const head = document.querySelector('[data-setting="cloud-machines"]'); const last = ${MACHINES};
  if (!head || !last) return null; head.scrollIntoView({ block: "start" });
  const a = head.getBoundingClientRect(), b = last.getBoundingClientRect();
  return { x: Math.min(a.x, b.x), y: a.y, width: Math.max(a.width, b.width), height: b.bottom - a.y }; })()`;

async function shootBoth(name) {
  for (const theme of ["dark", "light"]) { await setTheme(theme); await shoot(`${name}-${theme}`, DEVICES_BOX); }
}

try {
  await until(() => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");
  app = await launchLiveApp({
    name: "cloud-cli-disconnect", rendererUrl,
    env: { SHELL: "/usr/bin/false", PATH: `${bin}:${process.env.PATH}`, BL_API_KEY: "stub-key", BL_WORKSPACE: "stub-workspace", REALM_AWS_HOSTS: "" },
  });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  await setupLiveSpace(page(), "Realm");
  const spec = js({ provider: "gcp", region: "us-central1", size: "e2-standard-4", diskGb: 100, idleStopMinutes: 30, spot: false });
  sql(`INSERT INTO cloud_hosts (id, provider, name, region, spec_json, provider_ref, last_state, created_at, updated_at)
    VALUES ('stub-host', 'gcp', 'stub-agent-1', 'us-central1', '${spec}', 'us-central1-a/stub-agent-1', 'paused', 1, 1)`);
  await evalIn("location.reload()").catch(() => {});
  await until(() => evalIn(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page().send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 2, mobile: false });
  await until(async () => {
    await page().send("Input.dispatchKeyEvent", { type: "keyDown", modifiers: 4, key: ",", code: "Comma", windowsVirtualKeyCode: 188 });
    await page().send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 4, key: ",", code: "Comma", windowsVirtualKeyCode: 188 });
    await sleep(1000);
    return evalIn(`!!document.querySelector('input[name="settings-page-tab"][value="devices"]')`);
  }, 20_000, "settings");

  await evalIn(`document.querySelector('input[name="settings-page-tab"][value="devices"]').click()`);
  await until(() => evalIn(`!!${GCP} && ${GCP}.textContent.includes("you@example.com") && ${MACHINES}?.textContent.includes("stub-agent-1")`), 20_000, "the gcloud account and its machine");

  if (!(await evalIn(`!!${GCP}.querySelector('button[aria-label="More for Google Cloud"]')`))) {
    console.log("No Disconnect on the gcloud account in this build: capturing it as the before.");
    await shootBoth("devices-main");
  } else {
    check("Devices lists the machine made on the gcloud account", await evalIn(`${MACHINES}.textContent.includes("stub-agent-1")`));
    await shootBoth("devices-before");

    for (const theme of ["dark", "light"]) {
      await setTheme(theme);
      await evalIn(`${await fromMenu(GCP, "Disconnect")}.click()`);
      await until(() => evalIn(`!!${DIALOG}`), 5_000, "the confirm");
      await shoot(`devices-confirm-${theme}`, rect(DIALOG));
      if (theme === "dark") { await evalIn(`${button(DIALOG, "Cancel")}.click()`); await until(() => evalIn(`!${DIALOG}`), 5_000, "the confirm to close"); }
    }
    check("the confirm says the gcloud sign-in stays", await evalIn(`${DIALOG}.textContent.includes("Your gcloud sign-in stays. Run gcloud auth revoke yourself to sign out of gcloud.")`));
    check("nothing is recorded before the confirm", sql("SELECT count(*) FROM settings WHERE key = 'cloud.disconnectedAccounts'") === "0");
    await evalIn(`${button(DIALOG, "Disconnect")}.click()`);
    await until(() => evalIn(`!!${button(GCP, "Reconnect")}`), 15_000, "Reconnect on the gcloud account");

    check("the row says Disconnected and keeps the account", await evalIn(`${GCP}.textContent.includes("Disconnected from you@example.com. Your gcloud sign-in stays.")`));
    check("the machine leaves the list, which says it comes back", await evalIn(`!${MACHINES}.textContent.includes("stub-agent-1") && ${MACHINES}.textContent.includes("come back when you reconnect")`));
    check("and the machine chip", !(await api.call("hosts.list", {})).hosts.some((h) => h.id === "stub-host"));
    check("its row is kept, counted as made on the account", sql("SELECT account FROM cloud_hosts WHERE id = 'stub-host'") === "you@example.com");
    const stored = JSON.parse(sql("SELECT value_json FROM settings WHERE key = 'cloud.disconnectedAccounts'"));
    check("the account is remembered in Realm's settings", stored.length === 1 && stored[0].provider === "gcp" && stored[0].account === "you@example.com", stored);
    const said = fs.readFileSync(gcloudLog, "utf8").split("\n").filter(Boolean);
    check("gcloud is never asked to sign out or change its config", !said.some((c) => /revoke|logout|config set|auth login/.test(c)), [...new Set(said)]);
    check("Blaxel is untouched", await evalIn(`!!${button('document.querySelector(\'[aria-label="Blaxel"]\')', "Add a sandbox")}`));
    await shootBoth("devices-after");

    await evalIn(`${button(GCP, "Reconnect")}.click()`);
    await until(() => evalIn(`${MACHINES}.textContent.includes("stub-agent-1")`), 15_000, "the machine back");
    check("Reconnect brings the machine back", (await api.call("hosts.list", {})).hosts.some((h) => h.id === "stub-host"));
  }
} catch (err) {
  process.exitCode = 1;
  console.error(err);
  await app?.screenshot(path.join(OUT, "failed.png")).catch(() => {});
} finally {
  await teardown();
}
