/**
 * Live check for Disconnect on a cloud account (Settings ▸ Devices and Settings ▸ Usage ▸ Cloud).
 *
 *   gh workflow run live-check.yml -f ref=<branch> -f script=cloud-disconnect-live.mjs
 *
 * CI ONLY. It adds stand-in `realm-cloud-gcp` and `realm-cloud-blaxel` items, under the scratch home's
 * own names, to the login Keychain of the machine it runs on and lets Realm delete them. It also adds
 * the bare names the default home reads, which Disconnect must leave alone. So it refuses to run
 * outside CI, and refuses if any of those items is already there.
 *
 * The built app boots quietly on a scratch REALM_HOME. `gcloud` on the PATH is a stand-in, and the
 * Blaxel workspace comes from BL_WORKSPACE, so Settings ▸ Devices reads no real sign-in.
 * REALM_CLOUD_SPEND_FIXTURE answers `cloud.spend`, so Usage calls no provider; the fixture is rewritten
 * to the not-connected reading at the moment the key is deleted. REALM_AWS_HOSTS is unset, so AWS
 * offers no Disconnect anywhere.
 *
 *   devices-connected     both Keychain keys listed under their provider by the scratch home's names,
 *                         each with Disconnect.
 *   devices-confirm       Disconnect Blaxel asks first, naming the item it deletes.
 *   devices-disconnected  confirmed: the item is gone from the Keychain and its row from the list.
 *   usage-connected       Google Cloud with Disconnect; AWS without one, though the fixture offers it.
 *   usage-confirm         Disconnect Google Cloud asks first, naming the item it deletes.
 *   usage-disconnected    confirmed: the item is gone and the row is back to Not set up.
 *
 * Every capture is taken in Rosé Pine dark and One light, into LIVE_OUT.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-cloud-disconnect-"));
const home = path.join(scratch, "home");
fs.mkdirSync(home);
// The name the server gives `service` in a home other than the default: keychainService in
// apps/server/src/cloud-spend/keychain.ts.
const homeHash = createHash("sha256").update(fs.realpathSync(home)).digest("hex").slice(0, 8);
const GCP_KEY = `realm-cloud-gcp-${homeHash}`;
const BLAXEL_KEY = `realm-cloud-blaxel-${homeHash}`;
const BARE_KEYS = ["realm-cloud-gcp", "realm-cloud-blaxel"];
const KEYS = [GCP_KEY, BLAXEL_KEY, ...BARE_KEYS];
const hasItem = (service) => {
  try { execFileSync("/usr/bin/security", ["find-generic-password", "-s", service], { stdio: "ignore" }); return true; } catch { return false; }
};
const readItem = (service) => {
  try {
    const attrs = execFileSync("/usr/bin/security", ["find-generic-password", "-s", service], { encoding: "utf8" });
    const secret = execFileSync("/usr/bin/security", ["find-generic-password", "-s", service, "-w"], { encoding: "utf8" }).trim();
    return { account: /"acct"<blob>="([^"]*)"/.exec(attrs)?.[1] ?? null, secret };
  } catch { return null; }
};
if (process.env.CI !== "true") throw new Error("cloud-disconnect-live.mjs deletes Keychain items, so it runs on CI only");
for (const k of KEYS) if (hasItem(k)) throw new Error(`${k} is already in this Keychain; refusing to touch it`);

const OUT = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-cloud-disconnect-live");
fs.mkdirSync(OUT, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const bin = path.join(scratch, "bin");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "gcloud"), `#!${process.execPath}
const said = process.argv.slice(2).filter((a) => a !== "--format=json" && a !== "--quiet").join(" ");
const out = (v) => { process.stdout.write(JSON.stringify(v)); process.exit(0); };
if (said.startsWith("auth list")) out([{ account: "you@example.com", status: "ACTIVE" }]);
if (said.startsWith("billing accounts list")) out([{ name: "billingAccounts/000000-AAAAAA-000000", displayName: "Stub credits", open: true }]);
if (said.startsWith("billing projects list")) out([{ projectId: "stub-project", billingEnabled: true }]);
process.stderr.write("stand-in gcloud has no answer for: " + said + "\\n"); process.exit(2);
`, { mode: 0o755 });

execFileSync("/usr/bin/security", ["add-generic-password", "-s", GCP_KEY, "-a", "stub-project", "-w", "stub-key"]);
execFileSync("/usr/bin/security", ["add-generic-password", "-s", BLAXEL_KEY, "-a", "stub-workspace", "-w", "stub-key"]);
const bareItem = (service) => ({ account: "default-home", secret: `${service}-default-home-key` });
for (const k of BARE_KEYS) execFileSync("/usr/bin/security", ["add-generic-password", "-s", k, "-a", bareItem(k).account, "-w", bareItem(k).secret]);

const now = Date.now();
const hour = 3_600_000;
const reading = (over) => ({
  status: "connected", account: null, billingAccount: null, spend: null, spendNote: null, credit: null, creditNote: null,
  setup: null, setupCommand: null, error: null, realmKey: false, ...over,
});
const notSetUp = (provider) => reading({ provider, status: "not-connected", setup: "Add a read-only key to your Keychain", setupCommand: `security add-generic-password -s realm-cloud-${provider} -a ACCOUNT -w` });
const GCP = reading({ provider: "gcp", account: "stub-project", billingAccount: "Stub credits", realmKey: true, spend: { amount: 41.27, currency: "USD", periodStart: now - 4 * 24 * hour, asOf: now - 5 * hour, source: "BigQuery billing export" } });
const AWS = reading({ provider: "aws", account: "000000000000", realmKey: true, spend: { amount: 18.6, currency: "USD", periodStart: now - 4 * 24 * hour, asOf: now - 2 * hour, source: "AWS Budgets: Monthly" } });
const MACHINES = [
  { provider: "gcp", kind: "vm", id: "stub-agent-1", name: "stub-agent-1", region: "us-central1-a", state: "up", status: "RUNNING", upSince: now - 26 * hour },
  { provider: "aws", kind: "vm", id: "i-0stub", name: "stub-builder", region: "us-east-1a", state: "down", status: "stopped", upSince: null },
];
const fixture = path.join(scratch, "cloud.json");
const writeFixture = (providers) => fs.writeFileSync(fixture, js({ providers, machines: MACHINES.filter((m) => providers.some((p) => p.provider === m.provider && p.status === "connected")), machinesAsOf: now }));
writeFixture([GCP, AWS, notSetUp("blaxel")]);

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
  await stopDaemons(home);
  web.kill();
  for (const k of KEYS) while (hasItem(k)) execFileSync("/usr/bin/security", ["delete-generic-password", "-s", k], { stdio: "ignore" });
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

const LOOKS = [{ name: "rosepine-dark", mode: "dark", theme: "rosepine" }, { name: "one-light", mode: "light", theme: "one" }];

async function setLook(look) {
  await api.call("settings.set", { key: `ui.themeName.${look.mode}`, value: look.theme });
  await api.call("settings.set", { key: "ui.theme", value: look.mode });
  await until(() => evalIn(`document.documentElement.dataset.mode === ${js(look.mode)} && document.documentElement.dataset.theme === ${js(look.theme)}`), 5_000, look.name);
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
  const head = document.querySelector('[data-setting="cloud-machines"]'); const last = document.querySelector('[aria-label="Blaxel"]');
  if (!head || !last) return null; head.scrollIntoView({ block: "start" });
  const a = head.getBoundingClientRect(), b = last.getBoundingClientRect();
  return { x: Math.min(a.x, b.x), y: a.y, width: Math.max(a.width, b.width), height: b.bottom - a.y }; })()`;
const USAGE_BOX = `(() => { const c = document.querySelector('[data-setting="usage-cloud"]'); if (!c) return null; c.scrollIntoView({ block: "center" }); const r = c.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`;

async function tab(name) {
  await evalIn(`document.querySelector('input[name="settings-page-tab"][value=${js(name)}]').click()`);
}

/** Captures the confirm a Disconnect opens, both looks, and leaves it open. */
async function shootConfirm(name, openIt) {
  for (const look of LOOKS) {
    await setLook(look);
    await openIt();
    await until(() => evalIn(`!!${DIALOG}`), 5_000, "the confirm");
    await shoot(`${name}-${look.name}`, rect(DIALOG));
    if (look !== LOOKS.at(-1)) { await evalIn(`${button(DIALOG, "Cancel")}.click()`); await until(() => evalIn(`!${DIALOG}`), 5_000, "the confirm to close"); }
  }
}

try {
  await until(() => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");
  app = await launchLiveApp({
    name: "cloud-disconnect", rendererUrl,
    env: { REALM_HOME: home, SHELL: "/usr/bin/false", PATH: `${bin}:${process.env.PATH}`, REALM_CLOUD_SPEND_FIXTURE: fixture, BL_API_KEY: "stub-key", BL_WORKSPACE: "stub-workspace", REALM_AWS_HOSTS: "" },
  });
  api = rpc(app.ports.server, await daemonToken(home));
  await api.ready;
  await setupLiveSpace(page(), "Realm");
  await evalIn("location.reload()").catch(() => {});
  await until(() => evalIn(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page().send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 2, mobile: false });
  await until(async () => {
    await page().send("Input.dispatchKeyEvent", { type: "keyDown", modifiers: 4, key: ",", code: "Comma", windowsVirtualKeyCode: 188 });
    await page().send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 4, key: ",", code: "Comma", windowsVirtualKeyCode: 188 });
    await sleep(1000);
    return evalIn(`!!document.querySelector('input[name="settings-page-tab"][value="devices"]')`);
  }, 20_000, "settings");

  // Settings ▸ Devices
  await tab("devices");
  const keyRow = (p) => `document.querySelector('[data-setting="cloud-${p}-key"]')`;
  await until(() => evalIn(`!!${keyRow("gcp")} && !!${keyRow("blaxel")}`), 20_000, "both Keychain key rows");
  check("Devices lists both Keychain keys, each provider with Disconnect in its ⋯", await evalIn(`!!${keyRow("gcp")}.closest('ul').querySelector('button[aria-label^="More for"]') && !!${keyRow("blaxel")}.closest('ul').querySelector('button[aria-label^="More for"]')`));
  check("Devices shows no AWS row without REALM_AWS_HOSTS=1", await evalIn(`!document.querySelector('[aria-label="AWS"]')`));
  for (const [p, key] of [["gcp", GCP_KEY], ["blaxel", BLAXEL_KEY]]) {
    const said = await evalIn(`${keyRow(p)}.textContent`);
    check(`the ${p} key row names ${key}`, said.includes(` ${key} `), said);
  }
  for (const look of LOOKS) { await setLook(look); await shoot(`devices-connected-${look.name}`, DEVICES_BOX); }

  await shootConfirm("devices-confirm", async () => evalIn(`${await fromMenu(`${keyRow("blaxel")}.closest('ul')`, "Disconnect")}.click()`));
  const devicesSheet = await evalIn(`${DIALOG}.textContent`);
  check(`the Devices confirm names ${BLAXEL_KEY}`, devicesSheet.includes(`deletes the ${BLAXEL_KEY} key from your Keychain`), devicesSheet);
  check("nothing is deleted before the confirm", hasItem(BLAXEL_KEY));
  await evalIn(`${button(DIALOG, "Disconnect")}.click()`);
  await until(() => evalIn(`!${keyRow("blaxel")}`), 15_000, "the Blaxel key row gone");
  check(`Disconnect deleted ${BLAXEL_KEY} from the Keychain`, !hasItem(BLAXEL_KEY));
  check(`and left ${GCP_KEY} alone`, hasItem(GCP_KEY));
  check("and left the default home's realm-cloud-blaxel as it was planted", js(readItem("realm-cloud-blaxel")) === js(bareItem("realm-cloud-blaxel")), readItem("realm-cloud-blaxel"));
  check("the bl sign-in row still names its workspace", await evalIn(`document.querySelector('[aria-label="Blaxel"]').textContent.includes("stub-workspace")`));
  for (const look of LOOKS) { await setLook(look); await shoot(`devices-disconnected-${look.name}`, DEVICES_BOX); }

  // Settings ▸ Usage ▸ Cloud
  await tab("usage");
  const row = (p) => `document.querySelector('.cloud-provider[data-provider="${p}"]')`;
  await until(() => evalIn(`${row("gcp")}?.dataset.status === "connected"`), 15_000, "the Cloud card");
  check("Usage offers Disconnect on Google Cloud", await evalIn(`!!${button(row("gcp"), "Disconnect")}`));
  check("and none on AWS, though the fixture says Realm holds its key", !(await evalIn(`!!${button(row("aws"), "Disconnect")}`)));
  for (const look of LOOKS) { await setLook(look); await shoot(`usage-connected-${look.name}`, USAGE_BOX); }

  await shootConfirm("usage-confirm", () => evalIn(`${button(row("gcp"), "Disconnect")}.click()`));
  const usageSheet = await evalIn(`${DIALOG}.textContent`);
  check(`the Usage confirm names ${GCP_KEY}`, usageSheet.includes(`Deletes the ${GCP_KEY} key from your Keychain`), usageSheet);
  writeFixture([notSetUp("gcp"), AWS, notSetUp("blaxel")]);
  await evalIn(`${button(DIALOG, "Disconnect")}.click()`);
  await until(() => evalIn(`${row("gcp")}?.dataset.status === "not-connected"`), 15_000, "Google Cloud not set up");
  check(`Disconnect deleted ${GCP_KEY} from the Keychain`, !hasItem(GCP_KEY));
  check("and left the default home's realm-cloud-gcp as it was planted", js(readItem("realm-cloud-gcp")) === js(bareItem("realm-cloud-gcp")), readItem("realm-cloud-gcp"));
  check("the row offers the setup command again", await evalIn(`!!${button(row("gcp"), "Copy setup command")}`));
  for (const look of LOOKS) { await setLook(look); await shoot(`usage-disconnected-${look.name}`, USAGE_BOX); }
} catch (err) {
  process.exitCode = 1;
  console.error(err);
  await app?.screenshot(path.join(OUT, "failed.png")).catch(() => {});
} finally {
  await teardown();
}
