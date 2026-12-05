/**
 * Live check: the machine chip under the prompter and its menu
 * (run with: pnpm build && node apps/desktop/scripts/machine-chip-live.mjs)
 *
 * The BUILT app on a scratch home, with the owner's name dropped from the Mac's name in the stills. Captures the
 * chip closed and open in light and dark: first with this Mac alone, then with cloud hosts recorded in
 * a hand-made `cloud_hosts` table (the cloud provider work's), and the Add a computer sheet. Measures
 * that every menu row is two lines and that the cloud rows are greyed.
 *
 * Bills nothing; touches only its scratch directory.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const js = (v) => JSON.stringify(v);
const shots = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "machine-chip-live");
const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready,
    call: (method, params) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

fs.mkdirSync(shots, { recursive: true });

const app = await launchLiveApp({
  name: "machine-chip",
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
  env: { REALM_NO_LAYA_AUTO_INSTALL: "1", ...(process.env.REALM_PORT ? { REALM_PORT: process.env.REALM_PORT } : {}),
    ...(process.env.REALM_DEVTOOLS_PORT ? { REALM_DEVTOOLS_PORT: process.env.REALM_DEVTOOLS_PORT } : {}) },
});
let api = null;
try {
  const ev = (expr) => app.page.eval(expr);
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 800, deviceScaleFactor: 2, mobile: false });
  // The space is made over RPC rather than through the setup wizard, which is not what is checked.
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const profile = (await api.call("profiles.list", {}))[0] ?? await api.call("profiles.create", { name: "Me" });
  const space = await api.call("spaces.create", { profileId: profile.id, name: "Acme API", icon: "cube" });
  await api.call("settings.set", { key: "ui.onboardingPending", value: false });
  const title = "Train the ranking model on the new set";
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title });
  check("a new session runs on this Mac", session.host === "local", session.host);
  await api.call("sessions.send", { id: session.id, text: "Train the ranking model on the new set." });
  await ev(`location.reload()`);

  const open = async () => {
    await until(() => ev(`!!document.querySelector('[data-session="${session.id}"]')`), 20_000, "session row");
    const { x, y } = await ev(`(() => { const r = document.querySelector('[data-session="${session.id}"]').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    for (const type of ["mousePressed", "mouseReleased"]) await app.page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1, buttons: type === "mousePressed" ? 1 : 0 });
    await until(() => ev(`!!document.querySelector('.strip-machine')`), 20_000, "machine chip");
    await sleep(400);
  };
  const shoot = async (name) => {
    // The Mac's name is its real ComputerName ("Name's MacBook Pro"); stills are posted, so drop the owner.
    await ev(`(() => { const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n; (n = w.nextNode());) n.nodeValue = n.nodeValue.replace(/^[^\\n]*?[\\u2019']s (.*?Mac)/, "$1"); return true; })()`);
    const file = path.join(shots, `${name}.png`);
    await app.screenshot(file);
    console.log(`shot ${file}`);
  };
  const menuRows = () => ev(`[...document.querySelectorAll('.machine-menu .list-row')].map((r) => ({
    name: r.querySelector('.menu-label')?.textContent, detail: r.querySelector('.menu-detail')?.textContent ?? null,
    disabled: r.disabled, checked: r.getAttribute('aria-checked'), height: Math.round(r.getBoundingClientRect().height),
    detailBelow: (() => { const l = r.querySelector('.menu-label'), d = r.querySelector('.menu-detail'); return d ? d.getBoundingClientRect().top >= l.getBoundingClientRect().bottom - 1 : null; })() }))`);

  const round = async (variant) => {
    for (const mode of ["light", "dark"]) {
      await api.call("settings.set", { key: "ui.theme", value: mode });
      await until(async () => (await ev(`document.documentElement.dataset.mode`)) === mode, 10_000, `${mode} mode`);
      await sleep(300);
      check(`${variant} ${mode}: the chip names this Mac`, (await ev(`document.querySelector('.strip-machine').textContent`)) === "This Mac");
      await shoot(`machine-chip-${variant}-closed-${mode}`);
      await ev(`document.querySelector('.strip-machine').click()`);
      await until(() => ev(`!!document.querySelector('.machine-menu')`), 5_000, "menu");
      await sleep(250);
      const rows = await menuRows();
      check(`${variant} ${mode}: every computer is two lines, the detail under the name`, rows.filter((r) => r.detail !== null).every((r) => r.detailBelow), rows);
      check(`${variant} ${mode}: this Mac is checked`, rows[0]?.name === "This Mac" && rows[0]?.checked === "true" && /Mac.* · M\d/.test(rows[0]?.detail ?? ""), rows[0]);
      check(`${variant} ${mode}: Add a computer is the last row`, rows.at(-1)?.name === "Add a computer…");
      if (variant === "cloud") check(`${mode}: cloud hosts are greyed`, rows.slice(1, -1).every((r) => r.disabled), rows.slice(1, -1));
      await shoot(`machine-chip-${variant}-open-${mode}`);
      await app.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
      await until(() => ev(`!document.querySelector('.machine-menu')`), 5_000, "menu closed");
    }
  };

  await open();
  await round("local");

  // The cloud provider work's table, written by hand with three hosts, then the session reopened so
  // the pane reads the list again.
  execFileSync("sqlite3", [path.join(app.home, "realm.db"), `
    CREATE TABLE IF NOT EXISTS cloud_hosts (id TEXT PRIMARY KEY, provider TEXT NOT NULL, space_id TEXT, name TEXT NOT NULL, region TEXT NOT NULL,
      spec_json TEXT NOT NULL, provider_ref TEXT, endpoint_json TEXT, realm_version TEXT, last_state TEXT NOT NULL DEFAULT 'unknown',
      last_state_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    INSERT INTO cloud_hosts (id, provider, name, region, spec_json, last_state, created_at, updated_at) VALUES
      ('h1', 'gcp', 'acme-gpu-1', 'us-central1', '{}', 'running', 1, 1),
      ('h2', 'aws', 'build-box', 'us-east-1', '{}', 'paused', 2, 2),
      ('h3', 'blaxel', 'sandbox-7', 'us-pdx-1', '{}', 'paused', 3, 3);`]);
  const hosts = (await api.call("hosts.list", {})).hosts;
  check("hosts.list reads the recorded cloud hosts after this Mac", js(hosts.map((h) => h.id)) === js(["local", "h1", "h2", "h3"]), hosts);
  await ev(`location.reload()`);
  await sleep(1500);
  await open();
  await round("cloud");

  await ev(`document.querySelector('.strip-machine').click()`);
  await until(() => ev(`!!document.querySelector('.machine-menu')`), 5_000, "menu");
  await ev(`[...document.querySelectorAll('.machine-menu .list-row')].find((r) => r.textContent.includes('Add a computer')).click()`);
  await until(() => ev(`!!document.querySelector('.add-computer-kinds')`), 5_000, "sheet");
  await sleep(300);
  await shoot("add-computer-dark");
} finally {
  api?.close();
  await app.stop();
}
