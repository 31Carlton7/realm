/**
 * Live check for a Blaxel sandbox's create options
 * (run with: pnpm build && node apps/desktop/scripts/blaxel-options-live.mjs).
 *
 * The BUILT app, quiet, on a scratch REALM_HOME and a scratch HOME, with REALM_FAKE_CLOUD=gcp,blaxel: the
 * Blaxel driver makes its sandboxes in a map in the server, so Add sandbox runs Realm's real code end to
 * end and nothing reaches Blaxel or bills. Add does not offer Blaxel in this release, so the page's list
 * of drivers is answered here with Blaxel in it; the server still makes the sandbox only because a
 * stand-in takes the provider's place. The sheet is opened the way a person opens it: the machine chip
 * under a session's prompter, then Add a computer, then Blaxel.
 *
 *   add          the sheet as it opens, More options folded.
 *   lifecycle    More options open, the closest region chosen, an external id and every Lifecycle field set.
 *   kernel       iptables and TUN on, each saying the generation it needs.
 *   disk         memory for files, a volume template and a scratch disk with its path.
 *   refused      Android with NFS: the refusal under Kernel, both boxes marked, Add sandbox off.
 *   allowlist    an allowed domain that leaves out Realm's hosts: the warning under Network, Add sandbox on.
 *   network      VPC, subnet, egress gateway and mode, forbidden and bypassed domains, a proxy rule with a secret.
 *   firewall     a firewall with memory for files set: the refusal under Network, naming both.
 *   edit-fixed   the sandbox Add sandbox made, in Edit: its create-only options, network included, on the read-only line.
 *
 * Each in the default look and in the owner's (Atomize by night, One by day), dark and light. PNGs and
 * results.json go to LIVE_OUT_DIR.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/blaxel-options");
fs.mkdirSync(OUT_DIR, { recursive: true });
const js = (v) => JSON.stringify(v);
const rows = [];
const check = (name, ok, detail) => {
  rows.push({ name, pass: Boolean(ok), ...(ok ? {} : { detail }) });
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-blaxel-options-"));
const home = path.join(scratch, "home");
fs.mkdirSync(home, { recursive: true });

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
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(Object.assign(new Error(`${method}: ${msg.error?.message}`), { code: msg.error?.code }))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

let app = null, api = null;
const watchdog = setTimeout(() => { console.error("FAIL watchdog: eleven minutes"); void teardown().finally(() => process.exit(9)); }, 660_000);

async function teardown() {
  clearTimeout(watchdog);
  api?.close();
  await app?.stop().catch(() => {});
  web.kill();
  fs.rmSync(scratch, { recursive: true, force: true });
}

const HELPERS = `globalThis.__live = { box: (n) => { const b = n.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; } }; void 0`;
const evalIn = (expr) => app.page.eval(`${HELPERS};\n${expr}`);
const dialog = (name) => `document.querySelector('[role="dialog"][aria-label=${js(name)}]')`;
const dialogText = (name) => evalIn(`${dialog(name)}?.textContent ?? ""`);

async function press(find) {
  const place = () => evalIn(`(() => { const n = ${find}; if (!n) return null; n.scrollIntoView({ block: 'center' }); return { ...__live.box(n), off: n.disabled === true }; })()`);
  // A window that just gained a line is still moving, and one still loading keeps its buttons off.
  let b = await place();
  const wasOff = b?.off;
  await until(async () => { const was = js(b); await sleep(100); b = await place(); return !b?.off && js(b) === was; }, 10_000, `${find} to be on and still`);
  if (wasOff) console.log(`waited for a button that was off: ${find}`);
  if (!b) throw new Error(`nothing to press: ${find}`);
  const at = { x: b.x + b.w / 2, y: b.y + b.h / 2, button: "left", clickCount: 1 };
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await app.page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
}
const button = (label, scope = "document") => `[...${scope}.querySelectorAll('button')].find((b) => b.textContent.trim() === ${js(label)} || b.getAttribute('aria-label') === ${js(label)})`;

/** A see-through window's page is clear, which a CDP capture does not hold, so the page is laid over
 *  its own colour, made solid over a ground like the window's. */
async function flatten() {
  const { r, g, b } = await evalIn(`(() => {
    const probe = document.createElement("div");
    probe.style.background = "var(--page)";
    document.body.append(probe);
    const colour = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d");
    ctx.fillStyle = document.documentElement.dataset.mode === "light" ? "rgb(246 246 246)" : "rgb(30 30 30)";
    ctx.fillRect(0, 0, 1, 1);
    ctx.fillStyle = colour; ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return { r, g, b };
  })()`);
  await app.page.send("Emulation.setDefaultBackgroundColorOverride", { color: { r, g, b, a: 1 } });
}

/** The sheet's own box, in each face, after `show` puts what the picture is of in view. */
async function shots(tag, name, show = async () => {}) {
  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => evalIn(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    await sleep(400);
    await show();
    await sleep(200);
    await flatten();
    const b = await evalIn(`__live.box(${dialog(name)})`);
    // Taken until two in a row agree, so a sheet still drawing is not the picture. On a Linux runner a
    // scrolled sheet over the owner's wallpaper settles half drawn; take that look's pictures on macOS.
    const capture = async () => {
      await evalIn(`new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))`);
      return (await app.page.send("Page.captureScreenshot", { format: "png", clip: { x: Math.max(0, b.x - 24), y: Math.max(0, b.y - 24), width: b.w + 48, height: b.h + 48, scale: 2 } })).data;
    };
    let data = await capture(), was = null;
    for (let i = 0; i < 10 && data !== was; i++) { await sleep(300); was = data; data = await capture(); }
    if (data !== was) throw new Error(`${tag}-${mode} never stopped changing`);
    const file = path.join(OUT_DIR, `${tag}-${mode}.png`);
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    console.log(`SCREENSHOT ${file}`);
  }
}

async function openSettings(tab) {
  const has = () => evalIn(`!!document.querySelector('input[name="settings-page-tab"][value=${js(tab)}]')`);
  if (!(await has())) await app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).webContents.send("app:command", "settings.open")`);
  await until(has, 10_000, "Settings");
  await evalIn(`document.querySelector('input[name="settings-page-tab"][value=${js(tab)}]').click(), true`);
}

const escape = () => app.page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
/** Escape until no sheet is up: the sandbox sheet goes back to Add a computer's list first. */
const closeSheets = () => until(async () => { await escape(); await sleep(250); return evalIn(`!document.querySelector('[role="dialog"]')`); }, 5_000, "every sheet closed");

/** The owner's look: Atomize by night, One by day, a see-through window over a wallpaper. */
const HIS_LOOK = {
  "ui.themeName.light": "one", "ui.themeName.dark": "atomize-color-theme", "ui.background": "sky-canyon",
  "ui.paneAlpha": 0, "ui.groundAlpha": 55, "ui.backgroundOriginal": false,
};
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

/** Loads the window again on the space, focused, at a fixed size, with the scratch banner held off. */
async function reloadWindow() {
  await app.page.send("Page.reload");
  await until(() => evalIn(`document.readyState === "complete" && (document.body.innerText.includes("Computers check") || !!document.querySelector('input[name="settings-page-tab"]'))`), 30_000, "the window on its space or Settings");
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 2, mobile: false });
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await evalIn(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive'); hold();
    new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] });
    const banner = () => document.getElementById('live-scratch-banner')?.remove(); banner(); new MutationObserver(banner).observe(document.body, { childList: true }); return true; })()`);
}

/**
 * Every page load answers `computers.drivers` itself with the server's list and Blaxel added, its
 * capabilities as the server's driver has them, since Add leaves Blaxel out in this release.
 */
async function offerBlaxel() {
  const drivers = await api.call("computers.drivers", {});
  check("the server's Add list leaves Blaxel out", !drivers.some((d) => d.id === "blaxel"), drivers.map((d) => d.id));
  const gcp = drivers.find((d) => d.id === "gcp");
  const blaxel = { ...gcp, id: "blaxel", name: "Blaxel", logo: "blaxel", options: [], accounts: [{ id: null, label: "CLI sign-in" }],
    capabilities: { stop: false, resize: "cold", growDisk: "hot", spot: false, gpu: false, idleStop: "provider", rename: false, shell: "exec", link: "preview" } };
  const list = [...drivers, blaxel];
  await app.page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(() => {
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (frame) {
      const msg = JSON.parse(frame);
      if (msg.method !== "computers.drivers") return send.call(this, frame);
      setTimeout(() => this.onmessage?.(new MessageEvent("message", { data: JSON.stringify({ id: msg.id, ok: true, result: ${js(list)} }) })), 20);
    };
  })()` });
}

async function boot() {
  app = await launchLiveApp({
    name: "blaxel-options", inspect: true, rendererUrl, timeoutMs: 60_000,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
    env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), SHELL: "/usr/bin/false", REALM_FAKE_CLOUD: "gcp,blaxel",
      BL_API_KEY: "stub-key", BL_WORKSPACE: "stub-workspace", REALM_LIVE_SCRATCH: "1", REALM_HTML_MENUS: "1" },
  });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const profile = (await api.call("profiles.list", {}))[0];
  const space = await api.call("spaces.create", { profileId: profile.id, name: "Computers check" });
  await api.call("settings.set", { key: "ui.activeSpaceId", value: space.id });
  await until(() => app.main.eval(`require("electron").BrowserWindow.getAllWindows().some((w) => w.isResizable() && !w.webContents.isLoading())`), 30_000, "the window's first load");
  await offerBlaxel();
  await reloadWindow();
  return space;
}

async function wearHisLook() {
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  for (const [key, value] of Object.entries(HIS_LOOK)) await api.call("settings.set", { key, value });
  await reloadWindow();
  await sleep(1_500);
}

const ADD = "Add a Blaxel sandbox";
const field = (label) => `${dialog(ADD)}.querySelector('[aria-label=${js(label)}]')`;
const group = (label) => `${dialog(ADD)}.querySelector('[role="group"][aria-label=${js(label)}]')`;
const firewallBox = (word) => `[...${group("Network")}.querySelectorAll('label')].find((l) => l.textContent.includes(${js(word)}))?.querySelector('input')`;
const kernelBox = (word) => `[...${group("Kernel")}.querySelectorAll('label')].find((l) => l.textContent.startsWith(${js(word)}))?.querySelector('input')`;
const inView = (find) => async () => { await evalIn(`(${find}).scrollIntoView({ block: 'start' }), true`); };

/** Sets a field the way typing would, so React hears it. */
const setValue = (find, value) => evalIn(`(() => {
  const el = ${find};
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${js(value)});
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
})()`);

/** Blaxel's Add sheet, from the machine chip's Add a computer. */
async function openAdd(sessionId) {
  await closeSheets();
  await until(async () => { await escape(); await sleep(250); return evalIn(`!document.querySelector('input[name="settings-page-tab"]')`); }, 5_000, "Settings put away");
  await press(`document.querySelector('[data-session="${sessionId}"]')`);
  await until(() => evalIn(`!!document.querySelector('.strip-machine')`), 20_000, "the machine chip");
  await press(`document.querySelector('.strip-machine')`);
  await until(() => evalIn(`!!document.querySelector('.machine-menu')`), 5_000, "the chip's menu");
  await press(`[...document.querySelectorAll('.machine-menu .list-row')].find((r) => r.textContent.includes('Add a computer'))`);
  const row = `[...document.querySelectorAll('[aria-label="Make a new one"] .cc-row')].find((r) => r.querySelector('.cc-nm')?.textContent === "Blaxel")`;
  await until(() => evalIn(`!!(${row}) && !(${row}).disabled`), 15_000, "Blaxel's Add");
  await press(row);
  await until(() => evalIn(`!!${dialog(ADD)}`), 5_000, "the sandbox sheet");
}

async function addStates(look, sessionId) {
  await openAdd(sessionId);
  if (look === "default") {
    check("More options starts folded", await evalIn(`!${dialog(ADD)}.querySelector('details.blaxel-more').open`));
    check("the region offers the closest one", await evalIn(`[...${field("Region")}.options].some((o) => o.value === "auto" && o.textContent === "Closest to you")`));
  }
  await shots(`add-${look}`, ADD);

  await setValue(field("Region"), "auto");
  await press(`${dialog(ADD)}.querySelector('details.blaxel-more > summary')`);
  await until(() => evalIn(`${dialog(ADD)}.querySelector('details.blaxel-more').open`), 5_000, "More options open");
  await setValue(field("External id"), "run-7");
  await setValue(field("Delete after"), "7d");
  await setValue(field("Standby grace, seconds"), "15");
  await setValue(field("Termination grace, seconds"), "20");
  await setValue(field("Keep its record after deletion"), "1d");
  const lifecycle = await evalIn(`${group("Lifecycle")}.textContent`);
  check(`${look}: Lifecycle holds expiry, both graces and how long its record is kept`,
    ["Delete after", "Standby grace, seconds", "Termination grace, seconds", "Keep its record after deletion"].every((t) => lifecycle.includes(t)), lifecycle);
  await shots(`lifecycle-${look}`, ADD, inView(field("External id")));

  await press(kernelBox("iptables"));
  await press(kernelBox("TUN"));
  const kernel = await evalIn(`${group("Kernel")}.textContent`);
  check(`${look}: each kernel option says the generation it needs`, ["NFS · Mark 3.0 only", "TUN · Carbon only", "Kernel extensions · Carbon only, with Android"].every((t) => kernel.includes(t)), kernel);
  check(`${look}: iptables and TUN together are fine`, await evalIn(`!${group("Kernel")}.querySelector('[role="alert"]') && !${button("Add sandbox", dialog(ADD))}.disabled`));
  await shots(`kernel-${look}`, ADD, inView(group("Kernel")));

  await setValue(field("Memory for files, %"), "50");
  await setValue(field("Volume template"), "tools:3");
  await setValue(field("Scratch disk, GB"), "20");
  await until(() => evalIn(`!!${field("Scratch disk path")}`), 5_000, "the scratch disk's path");
  check(`${look}: the scratch disk's path starts at /scratch`, await evalIn(`${field("Scratch disk path")}.value === "/scratch"`));
  await shots(`disk-${look}`, ADD, inView(group("Disk")));

  await press(kernelBox("Android"));
  await press(kernelBox("NFS"));
  await until(() => evalIn(`!!${group("Kernel")}.querySelector('[role="alert"]')`), 5_000, "the refusal");
  const refusal = await evalIn(`${group("Kernel")}.querySelector('[role="alert"]').textContent`);
  check(`${look}: Android with NFS is refused under Kernel, naming both`, refusal === "Android cannot be used with NFS.", refusal);
  check(`${look}: both boxes are marked, the refusal is said once, and Add sandbox is off`, await evalIn(`(() => {
    const marked = [...${group("Kernel")}.querySelectorAll('input[aria-invalid="true"]')].map((i) => i.parentElement.textContent);
    const said = [...${dialog(ADD)}.querySelectorAll('[role="alert"]')].filter((a) => a.textContent.includes("cannot be used with")).length;
    return marked.some((t) => t.startsWith("Android")) && marked.some((t) => t.startsWith("NFS")) && said === 1 && ${button("Add sandbox", dialog(ADD))}.disabled;
  })()`));
  await shots(`refused-${look}`, ADD, inView(group("Kernel")));
  await press(kernelBox("Android"));
  await press(kernelBox("NFS"));
  await until(() => evalIn(`!${group("Kernel")}.querySelector('[role="alert"]')`), 5_000, "the refusal gone");

  await setValue(field("Allowed domains"), "api.example.com, github.com");
  await until(() => evalIn(`!!${group("Network")}.querySelector('[role="status"]')`), 5_000, "the allowlist warning");
  const warning = await evalIn(`${group("Network")}.querySelector('[role="status"]').textContent`);
  check(`${look}: an allowlist without Realm's hosts is warned about, naming them, and Add sandbox stays on`,
    warning.includes("registry.npmjs.org") && warning.includes("api.anthropic.com") && !warning.includes("github.com,")
    && await evalIn(`!${button("Add sandbox", dialog(ADD))}.disabled`), warning);
  await shots(`allowlist-${look}`, ADD, inView(field("Allowed domains")));
  await setValue(field("Allowed domains"), "");
  await until(() => evalIn(`!${group("Network")}.querySelector('[role="status"]')`), 5_000, "the warning gone");

  await setValue(field("VPC"), "vpc-a");
  await setValue(field("Subnet"), "sub-a");
  await setValue(field("Egress gateway"), "gw-a");
  await setValue(field("Egress mode"), "dedicated");
  await setValue(field("Forbidden domains"), "bad.example.org");
  await setValue(field("Skip the proxy for"), "*.s3.example.com");
  await press(button("Add a proxy rule", dialog(ADD)));
  await until(() => evalIn(`!!${field("Proxy rule 1 domains")}`), 5_000, "the proxy rule");
  await setValue(field("Proxy rule 1 domains"), "api.example.com");
  await setValue(field("Proxy rule 1 header"), "Authorization: Bearer {{SECRET:key-one}}");
  await setValue(field("Proxy rule 1 secret name"), "key-one");
  await setValue(field("Proxy rule 1 secret value"), "made-up-value");
  check(`${look}: the secret's value is masked and the sheet says Realm keeps only its name`,
    await evalIn(`${field("Proxy rule 1 secret value")}.type === "password" && ${group("Network")}.textContent.includes("Realm keeps only the names")`));
  check(`${look}: the filled network is fine`, await evalIn(`!${dialog(ADD)}.querySelector('[role="alert"]') && !${button("Add sandbox", dialog(ADD))}.disabled`));
  await shots(`network-${look}`, ADD, inView(group("Network")));

  await press(firewallBox("only through the proxy"));
  await until(() => evalIn(`!!${group("Network")}.querySelector('[role="alert"]')`), 5_000, "the firewall refusal");
  const firewall = await evalIn(`${group("Network")}.querySelector('[role="alert"]').textContent`);
  check(`${look}: a firewall with memory for files set is refused under Network, naming both, once, Add sandbox off`,
    firewall === "A firewall runs only on Mark 3.0, and memory for files needs Carbon."
    && await evalIn(`[...${dialog(ADD)}.querySelectorAll('[role="alert"]')].length === 1 && ${button("Add sandbox", dialog(ADD))}.disabled`), firewall);
  await shots(`firewall-${look}`, ADD, inView(firewallBox("only through the proxy")));
  await press(firewallBox("only through the proxy"));
  await until(() => evalIn(`!${group("Network")}.querySelector('[role="alert"]')`), 5_000, "the firewall refusal gone");
}

/** Edit, from the computer's row in Settings ▸ Devices, once its window says what is true now. */
async function openEdit(name) {
  await openSettings("devices");
  const row = `document.querySelector('ul[aria-label="Computers"] li[aria-label=${js(name)}]')`;
  await until(() => evalIn(`!!${row} && !!${button("Edit", row)}`), 15_000, `${name}'s row`);
  await press(button("Edit", row));
  await until(() => evalIn(`!!${dialog(name)}?.querySelector('.cc-facts')`), 15_000, `${name}'s Edit window`);
}

async function editFixed(look, name) {
  await openEdit(name);
  const fixed = await evalIn(`${dialog(name)}.querySelector('.cc-rorow')?.textContent ?? ""`);
  check(`${look}: Edit puts each create-only option on the read-only line, the region where Blaxel put it`,
    ["Region us-was-1", "Memory for files, % 50", "Kernel iptables, TUN", "Volume template tools:3", "Scratch disk 20 GB", "Scratch disk at /scratch", "Set when it was made",
      "Network VPC vpc-a; subnet sub-a; egress through gw-a (dedicated); forbids bad.example.org; bypasses *.s3.example.com; to api.example.com with secrets key-one"].every((t) => fixed.includes(t)), fixed);
  check(`${look}: Edit shows no proxy secret value anywhere`, await evalIn(`!document.body.innerHTML.includes("made-up-value")`));
  check(`${look}: and its external id and record retention stay changeable`,
    await evalIn(`[...${dialog(name)}.querySelectorAll('.cc-fld .cc-lb')].map((l) => l.textContent).filter((t) => t.startsWith("External id") || t.startsWith("Keep its record")).length === 2`));
  await shots(`edit-fixed-${look}`, name, inView(`${dialog(name)}.querySelector('.cc-rorow')`));
  await press(button("Cancel", dialog(name)));
  await until(() => evalIn(`!document.querySelector('.cc-sheet')`), 5_000, "the window closed");
}

async function main() {
  const space = await boot();
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Stub session" });
  await until(() => evalIn(`!!document.querySelector('[data-session="${session.id}"]')`), 20_000, "the session row");

  await addStates("default", session.id);
  await press(button("Add sandbox", dialog(ADD)));
  await until(async () => (await api.call("cloud.status", {})).hosts.some((h) => h.provider === "blaxel"), 30_000, "the sandbox made");
  const made = (await api.call("cloud.status", {})).hosts.find((h) => h.provider === "blaxel");
  const b = made.spec.blaxel;
  check("Add sandbox keeps every option on the row, in the region Blaxel chose for the closest one",
    made.region === "us-was-1" && made.spec.region === "us-was-1" && b.externalId === "run-7" && b.terminatedRetention === "1d"
    && b.diskPercent === 50 && js(b.kernel) === js(["iptables", "tun"]) && b.volumeTemplate === "tools:3" && b.scratchGb === 20 && b.scratchPath === "/scratch"
    && b.standbyGraceSeconds === 15 && b.terminationGraceSeconds === 20, { region: made.region, spec: made.spec });
  check("the row keeps the network with the proxy secret by name, and its value nowhere", js(b.network) === js({
    vpc: "vpc-a", subnet: "sub-a", egressGateway: "gw-a", egressMode: "dedicated", allowedDomains: [], forbiddenDomains: ["bad.example.org"], bypass: ["*.s3.example.com"],
    routing: [{ destinations: ["api.example.com"], headers: { Authorization: "Bearer {{SECRET:key-one}}" }, body: {}, secrets: [{ name: "key-one" }] }], firewall: [],
  }) && !js(await api.call("cloud.status", {})).includes("made-up-value")
    && !execFileSync("sqlite3", [path.join(app.home, "realm.db"), ".dump cloud_hosts"]).toString().includes("made-up-value"), b.network);
  execFileSync("sqlite3", [path.join(app.home, "realm.db"), `UPDATE cloud_hosts SET name = 'opts-sbx' WHERE id = '${made.id}';`]);
  await reloadWindow();
  await editFixed("default", "opts-sbx");

  await wearHisLook();
  await addStates("his", session.id);
  await closeSheets();
  await editFixed("his", "opts-sbx");
  const hosts = (await api.call("cloud.status", {})).hosts.filter((h) => h.provider === "blaxel");
  check("only the one sandbox was made", hosts.length === 1, hosts.map((h) => h.name));
}

/** For a failed run: what the window had on it, as text and as a picture. */
async function sayWhatTheWindowShows() {
  const giveUp = sleep(10_000).then(() => { throw new Error("no answer in 10 s"); });
  const read = async () => {
    console.error(`the window: ${js(await app.page.eval(`({ ready: document.readyState, url: location.pathname, text: document.body.innerText.slice(0, 800) })`))}`);
    const { data } = await app.page.send("Page.captureScreenshot", { format: "png" });
    fs.writeFileSync(path.join(OUT_DIR, "failed.png"), Buffer.from(data, "base64"));
  };
  await Promise.race([read(), giveUp]);
}

try {
  await main();
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
  await sayWhatTheWindowShows().catch((err) => console.error(`the window could not be read: ${err.message}`));
} finally {
  fs.writeFileSync(path.join(OUT_DIR, "results.json"), JSON.stringify({ pass: process.exitCode !== 1 && rows.length > 0, rows }, null, 2));
  await teardown();
}
