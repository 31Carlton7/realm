/**
 * Live check: computer use asks for the Accessibility grant (3.0 F16, slice 5)
 * (run with: pnpm build && node apps/desktop/scripts/approvals-grant-live.mjs)
 *
 * The BUILT app on a scratch home. `REALM_AXHELPER_BIN` points at a scripted helper that reads the
 * grant from a file on every request, so flipping the file is the person flipping the switch in
 * System Settings. With computer use on in the space and the grant off, the scripted agent lists the
 * Mac's apps: the call must wait on a request in the corner (Not now, Open Settings, Try again) rather
 * than fail. Open Settings must reach Settings ▸ Computer use and answer nothing; with the grant then
 * on, Try again must let the call list the apps. A second ask answered Not now must fail as before.
 *
 * Captures the request in light and dark. Bills nothing; touches only its scratch directory.
 */
import fs from "node:fs";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const js = (v) => JSON.stringify(v);
const shots = process.env.LIVE_OUT ?? path.resolve(path.dirname(new URL(import.meta.url).pathname), "../.verify/approvals-grant-live");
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

const HELPER = `
const fs = require("node:fs");
const dir = process.argv[2];
const granted = () => { try { return fs.readFileSync(dir + "/accessibility", "utf8").trim() === "1"; } catch { return false; } };
process.stdout.write(JSON.stringify({ ready: true }) + "\\n");
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => {
  buf += c; let nl;
  while ((nl = buf.indexOf("\\n")) >= 0) {
    const { id } = JSON.parse(buf.slice(0, nl)); buf = buf.slice(nl + 1);
    const accessibility = granted();
    const apps = [{ pid: 4242, bundleId: "com.apple.TextEdit", name: "TextEdit", frontmost: true, hidden: false }];
    process.stdout.write(JSON.stringify({ id, result: { accessibility, screenRecording: accessibility, apps } }) + "\\n");
  }
});
process.stdin.on("end", () => process.exit(0));
`;

fs.mkdirSync(shots, { recursive: true });
const scriptDir = fs.mkdtempSync(path.join(process.env.TMPDIR ?? "/tmp", "realm-approvals-grant-"));
fs.writeFileSync(path.join(scriptDir, "helper.cjs"), HELPER);
const helperBin = path.join(scriptDir, "axhelper");
fs.writeFileSync(helperBin, `#!/bin/sh\nexec "${process.execPath}" "${path.join(scriptDir, "helper.cjs")}" "${scriptDir}"\n`);
fs.chmodSync(helperBin, 0o755);
const setGranted = (on) => fs.writeFileSync(path.join(scriptDir, "accessibility"), on ? "1" : "0");
setGranted(false);
const scriptFile = path.join(scriptDir, "fake-script.json");
fs.writeFileSync(scriptFile, js([
  { on: "AP apps", emit: [{ kind: "call", tool: "realm-computer__computer_list_apps", input: {} }, { kind: "text", text: "Listed." }] },
]));
const app = await launchLiveApp({
  name: "approvals-grant", inspect: true,
  args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
  env: { REALM_LIVE_SCRATCH: "1", REALM_FAKE_SCRIPT: scriptFile, REALM_AXHELPER_BIN: helperBin },
});
let api = null;
try {
  const ev = (expr) => app.page.eval(expr);
  await setupLiveSpace(app.page, "Acme API");
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const acme = (await api.call("spaces.list", {}))[0];
  const mobile = await api.call("spaces.create", { profileId: acme.profileId, name: "Mobile", icon: "cube", color: "#2fae6a" });
  await api.call("mcp.setProviderEnabled", { spaceId: mobile.id, name: "realm-computer", enabled: true });

  const front = () => ev(`(() => { const s = document.querySelector('section.ap'); if (!s) return null;
    const card = s.querySelector('.ap-card:not(.behind):not(.mini)');
    return { text: card?.innerText ?? '', buttons: [...(card?.querySelectorAll('button') ?? [])].map((b) => b.textContent) }; })()`);
  const press = (label) => ev(`(() => { const b = [...document.querySelectorAll('section.ap button')].find((b) => b.textContent === ${js(label)}); b?.click(); return !!b; })()`);
  /** The list_apps call's result on `id`'s transcript, once it has one. */
  const listed = (id) => until(async () => {
    const events = await api.call("sessions.events", { id, afterSeq: 0, limit: 2_000 });
    return events.find((e) => e.event.type === "tool_result")?.event.payload ?? null;
  }, 15_000, "the call's result");

  for (const mode of ["dark", "light"]) {
    setGranted(false);
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(async () => (await ev(`document.documentElement.dataset.mode`)) === mode, 10_000, `${mode} mode`);
    await ev(`(() => { document.querySelector('.page-overlay-close, [aria-label="Close"]')?.click(); return true; })()`);

    const { session } = await api.call("sessions.create", { spaceId: mobile.id, agentKind: "fake", permissionMode: "bypassPermissions", title: `Fill in the TextEdit form (${mode})` });
    await api.call("sessions.send", { id: session.id, text: "AP apps" });
    const card = await until(async () => { const f = await front(); return f?.text.includes("Accessibility") ? f : null; }, 20_000, "the grant request");
    check(`${mode}: no grant asks, even in Full access, with Not now, Open Settings and Try again`, js(card.buttons) === js(["Not now", "Open Settings", "Try again"]), card);
    await sleep(400);
    await app.screenshot(path.join(shots, `approvals-grant-${mode}.png`));
    console.log(`shot ${path.join(shots, `approvals-grant-${mode}.png`)}`);

    await press("Open Settings");
    const settings = await until(() => ev(`document.querySelector('.settings-page-pane')?.innerText.includes('Accessibility') ?? false`), 10_000, "Settings ▸ Computer use").catch(() => false);
    check(`${mode}: Open Settings reaches Settings ▸ Computer use`, settings === true);
    check(`${mode}: and answers nothing`, (await api.call("sessions.get", { id: session.id })).status === "waiting_permission");
    await sleep(400);
    await app.screenshot(path.join(shots, `approvals-grant-settings-${mode}.png`));

    setGranted(true);
    await press("Try again");
    const result = await listed(session.id);
    check(`${mode}: with the grant on, Try again lists the apps`, result.isError === false && String(result.content).includes("com.apple.TextEdit"), result);

    setGranted(false);
    const { session: second } = await api.call("sessions.create", { spaceId: mobile.id, agentKind: "fake", permissionMode: "bypassPermissions", title: `List the apps again (${mode})` });
    await api.call("sessions.send", { id: second.id, text: "AP apps" });
    await until(async () => (await front())?.text.includes("Accessibility") ?? false, 20_000, "the second request");
    await press("Not now");
    const refused = await listed(second.id);
    check(`${mode}: Not now fails the call as before`, refused.isError === true && String(refused.content).includes("has not granted Realm the Accessibility"), refused);
  }
} catch (err) {
  process.exitCode = 1;
  console.error(err);
  console.error(`scratch: ${app.scratch}`);
} finally {
  api?.close();
  await app.stop();
  fs.rmSync(scriptDir, { recursive: true, force: true });
}
