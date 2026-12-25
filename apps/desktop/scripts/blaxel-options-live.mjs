/**
 * Live check for a Blaxel sandbox's options: making one from Settings ▸ Devices and from the machine
 * chip's Add a computer sheet, and changing one already made from its Settings.
 *
 *   gh workflow run live-check.yml -f ref=<branch> -f script=blaxel-options-live.mjs
 *
 * The built app boots quietly on a scratch REALM_HOME. The Blaxel workspace comes from BL_WORKSPACE and
 * `gcloud` on the PATH is a stand-in, so Settings reads no real sign-in. Nothing here presses Add
 * sandbox, and the one Save is answered in the page (`cloud.hosts.update` and `cloud.hosts.answers`
 * never leave it), so no request is ever sent to Blaxel: the made sandbox is a row written into the
 * scratch DB.
 *
 *   add        Add a sandbox: region, memory and volume, the price, More options folded.
 *   add-more   More options open, with a port, a secret variable and an expiry filled in.
 *   picker     the same sheet from the machine chip's Add a computer.
 *   settings   a made sandbox's Settings: only what Blaxel allows changing, memory labelled as
 *              restarting the sandbox, a memory change and an idle expiry chosen, each with the line
 *              saying what it does.
 *   restarting the sandbox's row after that Save, Restarting until the sandbox answers, which here
 *              it never does.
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

const OUT = process.env.LIVE_OUT ?? path.join(os.tmpdir(), "realm-blaxel-options-live");
fs.mkdirSync(OUT, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-blaxel-options-"));
const bin = path.join(scratch, "bin");
fs.mkdirSync(bin);
fs.writeFileSync(path.join(bin, "gcloud"), `#!${process.execPath}
process.stdout.write("[]"); process.exit(0);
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
const DIALOG = `document.querySelector('.sheet[role="dialog"]')`;
const button = (scope, label) => `[...(${scope}).querySelectorAll('button')].find((b) => b.textContent.trim() === ${js(label)} || b.getAttribute('aria-label') === ${js(label)})`;
const field = (label) => `${DIALOG}.querySelector('[aria-label=${js(label)}]')`;
const escape = () => page().send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });

/** Sets a field the way typing would, so React hears it. */
const setField = (label, value) => evalIn(`(() => {
  const el = ${field(label)};
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${js(value)});
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
})()`);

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

const box = (find) => `(() => { const n = ${find}; if (!n) return null; const b = n.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()`;

async function shoot(name, find = DIALOG) {
  await flatten();
  let r = await evalIn(box(find));
  for (let i = 0; i < 20; i++) { await sleep(150); const again = await evalIn(box(find)); if (js(again) === js(r)) break; r = again; }
  if (!r) throw new Error(`nothing to capture for ${name}`);
  const pad = 20;
  const file = path.join(OUT, `${name}.png`);
  await app.screenshot(file, { x: Math.max(0, r.x - pad), y: Math.max(0, r.y - pad), width: r.width + pad * 2, height: r.height + pad * 2 });
  console.log(`SCREENSHOT ${file}`);
}

async function openDevices() {
  await until(async () => {
    await page().send("Input.dispatchKeyEvent", { type: "keyDown", modifiers: 4, key: ",", code: "Comma", windowsVirtualKeyCode: 188 });
    await page().send("Input.dispatchKeyEvent", { type: "keyUp", modifiers: 4, key: ",", code: "Comma", windowsVirtualKeyCode: 188 });
    await sleep(1000);
    return evalIn(`!!document.querySelector('input[name="settings-page-tab"][value="devices"]')`);
  }, 20_000, "settings");
  await evalIn(`document.querySelector('input[name="settings-page-tab"][value="devices"]').click()`);
  await until(() => evalIn(`!!document.querySelector('[aria-label="Blaxel"]')`), 20_000, "the Blaxel row");
}

const dialogText = () => evalIn(`${DIALOG}?.textContent ?? ""`);
/** A real click at the element's centre, for controls that answer the pointer rather than `click()`. */
async function press(find) {
  const b = await evalIn(`(() => { const n = ${find}; if (!n) return null; n.scrollIntoView({ block: "center" }); const r = n.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  if (!b) throw new Error(`nothing to press: ${find}`);
  const at = { x: b.x, y: b.y, button: "left", clickCount: 1 };
  await page().send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await page().send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
  await page().send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
}

async function closeDialog() {
  await evalIn(`${button(DIALOG, "Cancel")}.click()`);
  await until(() => evalIn(`!${DIALOG}`), 5_000, "the sheet closed");
}

try {
  await until(() => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");
  app = await launchLiveApp({
    name: "blaxel-options", rendererUrl,
    env: { SHELL: "/usr/bin/false", PATH: `${bin}:${process.env.PATH}`, BL_API_KEY: "stub-key", BL_WORKSPACE: "stub-workspace", REALM_AWS_HOSTS: "" },
  });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  await setupLiveSpace(page(), "Realm");
  await evalIn("location.reload()").catch(() => {});
  await until(() => evalIn(`!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20_000, "the ordinary sidebar");
  await page().send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1500, deviceScaleFactor: 2, mobile: false });

  // A sandbox made earlier, with options, for its Settings.
  const spec = js({ provider: "blaxel", region: "eu-lon-1", size: "8192", diskGb: 50, idleStopMinutes: null, spot: false,
    blaxel: { image: "blaxel/py-app:latest", displayName: "Data jobs", labels: { team: "data" }, ports: [{ target: 3000, protocol: "HTTP" }],
      envs: [{ name: "API_KEY", secret: true }], maxAge: null, idleDelete: null, deleteAt: null, standbyGraceSeconds: 0 } });
  execFileSync("sqlite3", [path.join(app.home, "realm.db"),
    `INSERT INTO cloud_hosts (id, provider, name, region, spec_json, provider_ref, last_state, created_at, updated_at) VALUES ('01J0000000000000000000000C', 'blaxel', 'realm-stub-host', 'eu-lon-1', '${spec}', 'realm-stub-host', 'paused', 1, 1);`]);

  await openDevices();
  const openAdd = async () => {
    await evalIn(`${button(`document.querySelector('[aria-label="Blaxel"]')`, "Add a sandbox")}.click()`);
    await until(() => evalIn(`!!${DIALOG} && ${DIALOG}.textContent.includes("Add a Blaxel sandbox")`), 5_000, "the add sheet");
  };

  // add
  for (const theme of ["dark", "light"]) {
    await setTheme(theme);
    await openAdd();
    if (theme === "dark") {
      const text = await dialogText();
      check("the sheet shows the workspace and the price", text.includes("In stub-workspace.") && /About \$0\.33 an hour while busy/.test(text), text);
      check("region, memory and volume start at today's defaults", js(await evalIn(`[${field("Region")}.value, ${field("Memory")}.value, ${field("Volume size, GB")}.value]`)) === js(["us-pdx-1", "8192", "50"]));
      check("More options starts folded", await evalIn(`!${DIALOG}.querySelector('details.blaxel-more').open`));
    }
    await shoot(`add-${theme}`);
    await closeDialog();
  }

  // add-more
  for (const theme of ["dark", "light"]) {
    await setTheme(theme);
    await openAdd();
    await setField("Memory", "16384");
    await evalIn(`${DIALOG}.querySelector('details.blaxel-more > summary').click()`);
    await until(() => evalIn(`${DIALOG}.querySelector('details.blaxel-more').open`), 5_000, "More options open");
    await evalIn(`${button(DIALOG, "Add a port")}.click()`);
    await setField("Port 1", "3000");
    await evalIn(`${button(DIALOG, "Add a variable")}.click()`);
    await setField("Variable 1 name", "API_KEY");
    await setField("Variable 1 value", "stub-value");
    await evalIn(`${DIALOG}.querySelector('.blaxel-secret input').click()`);
    await setField("Delete after", "7d");
    await setField("Labels", "team=web");
    await sleep(300);
    if (theme === "dark") {
      check("16 GB is priced", /About \$0\.66 an hour/.test(await dialogText()), await dialogText());
      check("a secret value is masked", await evalIn(`${field("Variable 1 value")}.type === "password"`));
      check("an expiry says the volume stays", (await dialogText()).includes("Its volume stays until you remove the machine here."));
      check("nothing is wrong, so Add sandbox is on", await evalIn(`!${button(DIALOG, "Add sandbox")}.disabled`));
      await setField("Port 1", "8080");
      await sleep(200);
      check("a reserved port is refused in words and Add goes off", (await dialogText()).includes("Port 8080 is taken by Blaxel or realm serve.") && await evalIn(`${button(DIALOG, "Add sandbox")}.disabled`));
      await setField("Port 1", "3000");
      await sleep(200);
    }
    await evalIn(`${DIALOG}.querySelector('.sheet-body').scrollTop = 0`);
    await shoot(`add-more-${theme}`);
    await closeDialog();
  }

  // settings
  for (const theme of ["dark", "light"]) {
    await setTheme(theme);
    await evalIn(`${button(`document.querySelector('[aria-label="Cloud machines"]')`, "Settings for realm-stub-host")}.click()`);
    await until(() => evalIn(`!!${DIALOG} && ${DIALOG}.textContent.includes("realm-stub-host settings")`), 5_000, "the settings sheet");
    if (theme === "dark") {
      const text = await dialogText();
      check("memory says it restarts the sandbox", text.includes("Memory · Restarts the sandbox"), text);
      check("it names what was fixed at create", text.includes("Made with blaxel/py-app:latest in eu-lon-1, with a 50 GB volume."), text);
      check("it offers no region, volume, image, ports or variables", await evalIn(`!${field("Region")} && !${field("Volume size, GB")} && !${field("Image")} && !${DIALOG}.querySelector('[aria-label="Ports"]')`));
      check("it starts from the sandbox's own name and labels", js(await evalIn(`[${field("Name in Blaxel")}.value, ${field("Labels")}.value]`)) === js(["Data jobs", "team=data"]));
    }
    await setField("Memory", "16384");
    await setField("Delete when idle for", "1d");
    await sleep(300);
    if (theme === "dark") {
      const text = await dialogText();
      check("a memory change says what stops and what stays", text.includes("Running processes stop, a turn included. Files on its volume stay."), text);
    }
    await shoot(`settings-${theme}`);
    await closeDialog();
  }

  // restarting: Save goes out as cloud.hosts.update, answered here with the changed sandbox, and every
  // cloud.hosts.answers after it says no, so the row stays Restarting.
  const status = await api.call("cloud.status", {});
  const changed = { ...status, hosts: status.hosts.map((h) => ({ ...h, spec: { ...h.spec, size: "16384" } })) };
  await evalIn(`(() => {
    window.__stubbed = [];
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (frame) {
      const msg = JSON.parse(frame);
      if (msg.method !== "cloud.hosts.update" && msg.method !== "cloud.hosts.answers") return send.call(this, frame);
      window.__stubbed.push(msg.method);
      const result = msg.method === "cloud.hosts.update" ? ${js(changed)} : { answers: false };
      setTimeout(() => this.onmessage?.(new MessageEvent("message", { data: JSON.stringify({ id: msg.id, ok: true, result }) })), 50);
    };
    return true;
  })()`);
  const MACHINES = `document.querySelector('[aria-label="Cloud machines"]')`;
  await evalIn(`${button(MACHINES, "Settings for realm-stub-host")}.click()`);
  await until(() => evalIn(`!!${DIALOG}`), 5_000, "the settings sheet");
  await setField("Memory", "16384");
  await sleep(200);
  await evalIn(`${button(DIALOG, "Save")}.click()`);
  await until(() => evalIn(`!${DIALOG} && ${MACHINES}.textContent.includes("Restarting")`), 10_000, "the row Restarting");
  await until(() => evalIn(`window.__stubbed.includes("cloud.hosts.answers")`), 10_000, "a readiness check");
  check("the row says Restarting and offers no Settings while it restarts",
    await evalIn(`${MACHINES}.textContent.includes("16 GB") && !${button(MACHINES, "Settings for realm-stub-host")}`), await evalIn(`${MACHINES}.textContent`));
  for (const theme of ["dark", "light"]) {
    await setTheme(theme);
    check(`still Restarting in ${theme}`, await evalIn(`${MACHINES}.textContent.includes("Restarting")`));
    await shoot(`restarting-${theme}`, MACHINES);
  }

  // picker
  const spaces = await api.call("spaces.list", {});
  const space = spaces.find((s) => s.name === "Realm") ?? spaces[0];
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Stub session" });
  await api.call("sessions.send", { id: session.id, text: "Stub prompt." });
  await escape();
  await until(() => evalIn(`!document.querySelector('input[name="settings-page-tab"]')`), 5_000, "Settings put away");
  await until(() => evalIn(`!!document.querySelector('[data-session="${session.id}"]')`), 20_000, "the session row");
  await press(`document.querySelector('[data-session="${session.id}"]')`);
  await until(() => evalIn(`!!document.querySelector('.strip-machine')`), 20_000, "the machine chip");
  for (const theme of ["dark", "light"]) {
    await setTheme(theme);
    await press(`document.querySelector('.strip-machine')`);
    await until(() => evalIn(`!!document.querySelector('.machine-menu')`), 5_000, "the chip's menu");
    await press(`[...document.querySelectorAll('.machine-menu .list-row')].find((r) => r.textContent.includes('Add a computer'))`);
    const blaxelAdd = `[...document.querySelectorAll('[aria-label="Make a new one"] .cc-row')].find((r) => r.querySelector('.cc-nm')?.textContent === "Blaxel")`;
    await until(() => evalIn(`!!(${blaxelAdd}) && !(${blaxelAdd}).disabled`), 15_000, "Blaxel's Add");
    await evalIn(`(${blaxelAdd}).click()`);
    await until(() => evalIn(`!!${DIALOG} && ${DIALOG}.textContent.includes("Add a Blaxel sandbox")`), 5_000, "the add sheet from the picker");
    if (theme === "dark") check("the picker's Blaxel Add opens the options sheet, with Back", await evalIn(`!!${button(DIALOG, "Back")}`));
    await shoot(`picker-${theme}`);
    await evalIn(`${button(DIALOG, "Back")}.click()`);
    await until(() => evalIn(`!!document.querySelector('[aria-label="Make a new one"]')`), 5_000, "back on the list");
    await escape();
    await until(() => evalIn(`!document.querySelector('[role="dialog"]')`), 5_000, "the sheet closed");
  }
  const after = (await api.call("cloud.status", {})).hosts;
  check("no sandbox was made or changed", after.length === 1 && after[0].spec.size === "8192", after.map((h) => h.spec.size));
} catch (err) {
  process.exitCode = 1;
  console.error(err);
  await app?.screenshot(path.join(OUT, "failed.png")).catch(() => {});
} finally {
  await teardown();
}
