/**
 * Live check, #1064: with REALM_AWS_HOSTS unset the machine chip's Add a computer sheet lists no AWS row,
 * before or after the cloud status arrives. Boots the built app on a scratch home with the scripted agent
 * (no gcloud, no aws, no sign-in), opens the sheet from a session's machine chip, and captures it dark and
 * light as add-computer-<mode>.png in LIVE_OUT_DIR.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/aws-gate-off");
fs.mkdirSync(OUT_DIR, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-aws-gate-"));
const home = path.join(scratch, "home");
fs.mkdirSync(path.join(home, ".blaxel"), { recursive: true });
fs.writeFileSync(path.join(home, ".blaxel", "config.yaml"), "context:\n  workspace: your-team\nworkspaces:\n- name: your-team\n");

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

const evalIn = (expr) => app.page.eval(expr);
const box = (sel) => evalIn(`(() => { const b = document.querySelector(${js(sel)}).getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; })()`);

async function press(find) {
  const b = await evalIn(`(() => { const n = ${find}; if (!n) return null; const r = n.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
  if (!b) throw new Error(`nothing to press: ${find}`);
  const at = { ...b, button: "left", clickCount: 1 };
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await app.page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
}

async function main() {
  // REALM_AWS_HOSTS is left out on purpose: that is the gate being off.
  const env = { HOME: home, SHELL: "/usr/bin/false", PATH: process.env.PATH, REALM_LIVE_SCRATCH: "1" };
  delete process.env.REALM_AWS_HOSTS;
  app = await launchLiveApp({
    name: "aws-gate-off", inspect: true, rendererUrl, timeoutMs: 60_000,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
    env,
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

  check("the server offers no AWS", (await api.call("cloud.status", {})).aws === null);

  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Train the ranking model" });
  await api.call("sessions.send", { id: session.id, text: "Train the ranking model on the new set." });
  await until(() => evalIn(`!!document.querySelector('[data-session="${session.id}"]')`), 20_000, "the session row");
  await press(`document.querySelector('[data-session="${session.id}"]')`);
  await until(() => evalIn(`!!document.querySelector('.strip-machine')`), 20_000, "the machine chip");

  const names = () => evalIn(`[...document.querySelectorAll('.add-computer-kinds li b')].map((b) => b.textContent)`);
  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => evalIn(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    await press(`document.querySelector('.strip-machine')`);
    await until(() => evalIn(`!!document.querySelector('.machine-menu')`), 5_000, "the chip's menu");
    await press(`[...document.querySelectorAll('.machine-menu .list-row')].find((r) => r.textContent.includes('Add a computer'))`);
    await until(() => evalIn(`!!document.querySelector('.add-computer-kinds')`), 5_000, "the sheet");
    // Looked at the moment the sheet opens, while the status may still be loading, and again once it has settled.
    check(`${mode}: no AWS row as the sheet opens`, !(await names()).includes("AWS"), await names());
    await until(() => evalIn(`!document.querySelector('.add-computer-kinds').textContent.includes('Checking your sign-in')`), 15_000, "the status");
    const settled = await names();
    check(`${mode}: no AWS row once the status is in`, js(settled) === js(["Google Cloud", "Blaxel", "A Mac on this network"]), settled);
    await sleep(350);
    const b = await box('.sheet[role="dialog"]');
    const r = await app.page.send("Page.captureScreenshot", { format: "png", clip: { x: Math.max(0, b.x - 16), y: Math.max(0, b.y - 16), width: b.w + 32, height: b.h + 32, scale: 2 } });
    const file = path.join(OUT_DIR, `add-computer-${mode}.png`);
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    console.log(`SCREENSHOT ${file}`);
    await app.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await until(() => evalIn(`!document.querySelector('[role="dialog"]')`), 5_000, "the sheet closed");
  }
}

try {
  await main();
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
} finally {
  await teardown();
}
