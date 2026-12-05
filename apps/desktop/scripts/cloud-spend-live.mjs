/**
 * Live capture: Settings ▸ Usage ▸ Cloud, from fixture data.
 *
 *   pnpm build && node apps/desktop/scripts/cloud-spend-live.mjs
 *
 * Boots the built app quietly on a scratch home with REALM_CLOUD_SPEND_FIXTURE set, so the server
 * answers `cloud.spend` from a file and never reads a credential or calls a provider. Captures the
 * card connected, with GCP's billing export off, with it on but holding no data yet, with the AWS
 * credit being entered, and not set up, light and dark, into LIVE_OUT.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const OUT = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-cloud-spend-live");
fs.mkdirSync(OUT, { recursive: true });
const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "realm-cloud-fixture-"));
const fixture = path.join(fixtureDir, "cloud.json");

const now = Date.now();
const hour = 3_600_000;
const reading = (over) => ({
  status: "connected", account: null, billingAccount: null, spend: null, spendNote: null, credit: null, creditNote: null,
  setup: null, setupCommand: null, error: null, ...over,
});
const GCP_CREDIT_NOTE = "Google has no API that reports credit balances. Billing > Credits in the console shows what is left.";
const CONNECTED = {
  providers: [
    reading({ provider: "gcp", account: "charm-agents", billingAccount: "Startup credits", creditNote: GCP_CREDIT_NOTE, spend: { amount: 41.27, currency: "USD", periodStart: now - 4 * 24 * hour, asOf: now - 5 * hour, source: "BigQuery billing export" } }),
    reading({ provider: "aws", account: "123456789012", credit: { amount: 500, currency: "USD" }, spend: { amount: 18.6, currency: "USD", periodStart: now - 4 * 24 * hour, asOf: now - 2 * hour, source: "AWS Cost Explorer, before credits" } }),
    reading({ provider: "blaxel", account: "charm", spend: { amount: 2.14, currency: "USD", periodStart: now - 4 * 24 * hour, asOf: now - 35 * 60_000, source: "Blaxel billing metrics" } }),
  ],
  machines: [
    { provider: "gcp", kind: "vm", id: "realm-agent-review-long-running-name", name: "realm-agent-review-long-running-name", region: "us-central1-a", state: "up", status: "RUNNING", upSince: now - 26 * hour },
    { provider: "gcp", kind: "vm", id: "realm-agent-2", name: "realm-agent-2", region: "us-west1-b", state: "up", status: "RUNNING", upSince: now - 47 * 60_000 },
    { provider: "gcp", kind: "vm", id: "realm-agent-old", name: "realm-agent-old", region: "us-west1-b", state: "down", status: "TERMINATED", upSince: null },
    { provider: "aws", kind: "vm", id: "i-0abc", name: "realm-builder", region: "us-east-1a", state: "changing", status: "pending", upSince: null },
    { provider: "blaxel", kind: "sandbox", id: "sb-1", name: "pr-981-sandbox", region: "us-pdx-1", state: "up", status: "RUNNING", upSince: null },
    { provider: "blaxel", kind: "sandbox", id: "sb-2", name: "pr-977-sandbox", region: "us-pdx-1", state: "down", status: "STANDBY", upSince: null },
  ],
  machinesAsOf: now,
};
const EXPORT_OFF = {
  ...CONNECTED,
  providers: [
    reading({ provider: "gcp", account: "3 projects", billingAccount: "Startup credits", creditNote: GCP_CREDIT_NOTE,
      spendNote: "Billing export to BigQuery is off, so spend is unknown. Turn on Billing > Billing export > BigQuery export (Standard usage cost) for Startup credits." }),
    reading({ provider: "aws", account: "123456789012", spend: CONNECTED.providers[1].spend }),
    CONNECTED.providers[2],
  ],
};
const NO_DATA_YET = {
  ...EXPORT_OFF,
  providers: [
    reading({ ...EXPORT_OFF.providers[0],
      spendNote: "Billing export to BigQuery is on, but has no data for this month yet. New data usually appears within a day." }),
    ...EXPORT_OFF.providers.slice(1),
  ],
};
const NOT_SET_UP = {
  providers: ["gcp", "aws", "blaxel"].map((provider) => reading({ provider, status: "not-connected", setup: "Add a read-only key to your Keychain", setupCommand: `security add-generic-password -s realm-cloud-${provider} -a ACCOUNT -w` })),
  machines: [],
  machinesAsOf: now,
};
fs.writeFileSync(fixture, JSON.stringify(CONNECTED));

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(String(msg.id))?.(msg);
  });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const httpPort = await freePort();
const web = spawn("python3", ["-m", "http.server", String(httpPort), "--bind", "127.0.0.1"], { cwd: path.join(desktopRoot, "out/renderer"), stdio: "ignore" });
process.on("exit", () => web.kill());
const rendererUrl = `http://127.0.0.1:${httpPort}/index.html`;
await until(() => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");
const app = await launchLiveApp({ name: "cloud-spend", rendererUrl, env: { REALM_CLOUD_SPEND_FIXTURE: fixture } });
const page = app.page;

const cardRect = () => page.eval(`(() => {
  const card = document.querySelector('[data-setting="usage-cloud"]');
  if (!card) return null;
  card.scrollIntoView({ block: "center" });
  const r = card.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
})()`);

/** The page is clear over the window's material, which a CDP capture does not hold, so each capture
 *  is laid over the theme's page colour, made solid over a ground like the material's. */
async function flatten() {
  const { r, g, b } = await page.eval(`(() => {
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
  await page.send("Emulation.setDefaultBackgroundColorOverride", { color: { r, g, b, a: 1 } });
}

async function shoot(name) {
  await flatten();
  await sleep(500);
  const r = await cardRect();
  if (!r) throw new Error("the Cloud card is not on the page");
  await sleep(300);
  const r2 = await cardRect();
  const pad = 20;
  await app.screenshot(path.join(OUT, `${name}.png`), { x: Math.max(0, r2.x - pad), y: Math.max(0, r2.y - pad), width: r2.width + pad * 2, height: r2.height + pad * 2 });
  console.log("captured", name);
}

async function refreshCard(ready) {
  await page.eval(`(() => { const b = [...document.querySelectorAll(".usage-panel .filters button")].find((x) => /Refresh/.test(x.textContent)); b?.click(); return !!b; })()`);
  await until(() => page.eval(ready), 10_000, ready);
}

async function setTheme(api, theme) {
  await api.call("settings.set", { key: "ui.theme", value: theme });
  await until(() => page.eval(`document.documentElement.dataset.mode === ${JSON.stringify(theme)}`), 5_000, theme);
}

try {
  await setupLiveSpace(page, "Realm");
  // The first-run sidebar stays until the window is drawn again; a reload brings the ordinary one,
  // which holds Settings' sections.
  await page.eval("location.reload()").catch(() => {});
  await until(() => page.eval(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-transparency", value: "no-preference" }] });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 2, mobile: false });
  // A Command-comma sent while the window is still settling is dropped, so it is sent until Settings opens.
  await until(async () => {
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", modifiers: 4, key: ",", code: "Comma", windowsVirtualKeyCode: 188 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 4, key: ",", code: "Comma", windowsVirtualKeyCode: 188 });
    await sleep(1000);
    return page.eval(`!!document.querySelector(".settings-page-pane") && !!document.querySelector('input[name="settings-page-tab"][value="usage"]')`);
  }, 20_000, "settings");
  await page.eval(`document.querySelector('input[name="settings-page-tab"][value="usage"]').click()`);
  await until(() => page.eval(`document.querySelector('.cloud-provider[data-provider="gcp"]')?.dataset.status === "connected"`), 15_000, "the Cloud card");

  const api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const widths = [["wide", 1440], ["narrow", 760]];
  for (const theme of ["dark", "light"]) {
    await setTheme(api, theme);
    for (const [label, width] of widths) {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height: 1000, deviceScaleFactor: 2, mobile: false });
      await shoot(`connected-${theme}-${label}`);
    }
  }

  fs.writeFileSync(fixture, JSON.stringify(EXPORT_OFF));
  await refreshCard(`/export to BigQuery is off/.test(document.querySelector('.cloud-provider[data-provider="gcp"]')?.textContent ?? "")`);
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 2, mobile: false });
  for (const theme of ["light", "dark"]) {
    await setTheme(api, theme);
    await shoot(`export-off-${theme}-wide`);
  }

  fs.writeFileSync(fixture, JSON.stringify(NO_DATA_YET));
  await refreshCard(`/has no data for this month yet/.test(document.querySelector('.cloud-provider[data-provider="gcp"]')?.textContent ?? "")`);
  for (const theme of ["light", "dark"]) {
    await setTheme(api, theme);
    await shoot(`no-data-yet-${theme}-wide`);
  }
  await page.eval(`[...document.querySelectorAll('.cloud-provider[data-provider="aws"] button')].find((b) => b.textContent === "Add credit…").click()`);
  await until(() => page.eval(`!!document.querySelector('.cloud-credit input')`), 5_000, "the credit field");
  await page.eval(`(() => { const i = document.querySelector('.cloud-credit input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, "500"); i.dispatchEvent(new Event("input", { bubbles: true })); })()`);
  for (const theme of ["dark", "light"]) {
    await setTheme(api, theme);
    await shoot(`credit-editing-${theme}-wide`);
  }

  fs.writeFileSync(fixture, JSON.stringify(NOT_SET_UP));
  await refreshCard(`document.querySelector('.cloud-provider[data-provider="gcp"]')?.dataset.status === "not-connected"`);
  for (const theme of ["light", "dark"]) {
    await setTheme(api, theme);
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 1000, deviceScaleFactor: 2, mobile: false });
    await shoot(`not-set-up-${theme}-wide`);
  }
  api.close();
} catch (err) {
  await app.screenshot(path.join(OUT, "failed.png")).catch(() => {});
  throw err;
} finally {
  await app.stop();
  web.kill();
  fs.rmSync(fixtureDir, { recursive: true, force: true });
}
