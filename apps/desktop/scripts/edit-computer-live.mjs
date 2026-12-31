/**
 * Live check for Edit computer
 * (run with: pnpm build && node apps/desktop/scripts/edit-computer-live.mjs).
 *
 * The BUILT app, quiet, on a scratch REALM_HOME and a scratch HOME, with REALM_FAKE_CLOUD=gcp,blaxel: the
 * Google Cloud and Blaxel drivers make their machines in a map in the server, so Add, Stop, Start, Save
 * and Remove run Realm's real code end to end and nothing reaches either provider or bills. Each window
 * is opened the way a person opens it, from the row's Edit in Settings ▸ Devices.
 *
 *   running      a VM just renamed build-box and labelled in the window: up for, its price an hour with
 *                Usage, Realm on it, the fields its driver lets change and the line of what it does not.
 *   stopped      after Stop: stopped for, Start, and the price of its disk alone. Stop again changes nothing.
 *   refused      a machine type Google Cloud is not offered on, saved from the window: its refusal in a
 *                toast, the window and the machine as they were. Over the socket that refusal and a
 *                computer whose Realm cannot be asked keep their own codes, not INTERNAL.
 *   resizing     a sandbox's memory changed: "Saving restarts" before Save, and Save and restart.
 *   out-of-date  Realm on build-box older than this Mac's: Update Realm on it.
 *   rolled-back  an update whose check failed and went back, with the error and Try again.
 *   remove       Remove's confirm listing exactly what goes; confirming deletes the machine and the row.
 *
 * Then a sandbox made with a port and a secret variable, in the default look and in the owner's
 * (Atomize by night, One by day):
 *
 *   sandbox-editing     its volume grown, its name in Blaxel, expiry and a new variable changed, with
 *                       the restart its variables cause said before Save.
 *   sandbox-fixed       the read-only line: region, ports and both graces, set when it was made.
 *   sandbox-realm-var   a variable named like Realm's process logging one, refused before Save.
 *   sandbox-restarting  after a memory Save, Restarting until Realm there answers, which the page is
 *                       told it never does.
 *   sandbox-part-save   on a second app whose fake Blaxel refuses every change but a volume's growth:
 *                       Save didn't finish, naming what changed and what did not.
 *
 * And its previews, read from the fake Blaxel each time Edit opens:
 *
 *   previews-list       Realm's own (private, no Remove) and two of the person's, one public.
 *   previews-refused    port 8787 typed in Add: refused before it is sent. Over the socket the server
 *                       refuses 8787, 80 and a remove of Realm's own whatever the page would send.
 *   previews-public     public chosen: the sentence saying anyone with the address can reach the port.
 *   previews-adding     a private preview with a prefix and a request header, before Add.
 *   previews-remove     Remove's confirm naming the port and the address.
 *   previews-empty      on the second app's sandbox, only Realm's own.
 *   previews-unread     on a third app whose fake Blaxel will not list previews: said in the list,
 *                       and the rest of Edit there.
 *
 * Every capture is taken dark and light. PNGs and results.json go to LIVE_OUT_DIR.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/edit-computer");
fs.mkdirSync(OUT_DIR, { recursive: true });
const js = (v) => JSON.stringify(v);
const rows = [];
const check = (name, ok, detail) => {
  rows.push({ name, pass: Boolean(ok), ...(ok ? {} : { detail }) });
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-edit-computer-"));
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
const watchdog = setTimeout(() => { console.error("FAIL watchdog: sixteen minutes"); void teardown().finally(() => process.exit(9)); }, 960_000);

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
  // A window that just gained a line is still moving, and one still finishing Start keeps its buttons off.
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

async function type(selector, text) {
  await evalIn(`(() => { const n = document.querySelector(${js(selector)}); n.focus(); n.select(); return true; })()`);
  await app.page.send("Input.insertText", { text });
}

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

/** The sheet's own box, in each face, and the notices' too when `withToasts`. */
async function shots(tag, name, withToasts = false) {
  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => evalIn(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    await sleep(400);
    await flatten();
    const b = await evalIn(`(() => { const d = __live.box(${dialog(name)}); const t = ${withToasts} && document.querySelector('.toasts .toast');
      if (!t) return d; const n = __live.box(t); const x = Math.min(d.x, n.x), y = Math.min(d.y, n.y);
      return { x, y, w: Math.max(d.x + d.w, n.x + n.w) - x, h: Math.max(d.y + d.h, n.y + n.h) - y }; })()`);
    const r = await app.page.send("Page.captureScreenshot", { format: "png", clip: { x: Math.max(0, b.x - 24), y: Math.max(0, b.y - 24), width: b.w + 48, height: b.h + 48, scale: 2 } });
    const file = path.join(OUT_DIR, `${tag}-${mode}.png`);
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    console.log(`SCREENSHOT ${file}`);
  }
}

async function openSettings(tab) {
  const has = () => evalIn(`!!document.querySelector('input[name="settings-page-tab"][value=${js(tab)}]')`);
  if (!(await has())) await app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).webContents.send("app:command", "settings.open")`);
  await until(has, 10_000, "Settings");
  await evalIn(`document.querySelector('input[name="settings-page-tab"][value=${js(tab)}]').click(), true`);
}

/** Edit, from the computer's row in Settings ▸ Devices, once its window says what is true now. */
async function openEdit(name) {
  await openSettings("devices");
  const row = `document.querySelector('ul[aria-label="Computers"] li[aria-label=${js(name)}]')`;
  await until(() => evalIn(`!!${row} && !!${button("Edit", row)}`), 15_000, `${name}'s row`);
  await press(button("Edit", row));
  await until(() => evalIn(`!!${dialog(name)}?.querySelector('.cc-facts')`), 15_000, `${name}'s Edit window`);
}

async function closeEdit(name) {
  await press(button("Cancel", dialog(name)));
  await until(() => evalIn(`!document.querySelector('.cc-sheet')`), 5_000, "the window closed");
}

const sql = (text) => execFileSync("sqlite3", [path.join(app.home, "realm.db"), text]);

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
  // A reload puts Settings back over the space when it was open, and Settings does not name the space.
  await until(() => evalIn(`document.readyState === "complete" && (document.body.innerText.includes("Computers check") || !!document.querySelector('input[name="settings-page-tab"]'))`), 30_000, "the window on its space or Settings");
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 2, mobile: false });
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await evalIn(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive'); hold();
    new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] });
    const banner = () => document.getElementById('live-scratch-banner')?.remove(); banner(); new MutationObserver(banner).observe(document.body, { childList: true }); return true; })()`);
}

/** The built app on a scratch home with fake clouds, `trouble` as REALM_FAKE_CLOUD_TROUBLE, on a new space. */
async function boot(trouble = "") {
  app = await launchLiveApp({
    name: "edit-computer", inspect: true, rendererUrl, timeoutMs: 60_000,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
    env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), SHELL: "/usr/bin/false", REALM_FAKE_CLOUD: "gcp,blaxel", REALM_FAKE_CLOUD_TROUBLE: trouble, REALM_LIVE_SCRATCH: "1", REALM_HTML_MENUS: "1" },
  });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const profile = (await api.call("profiles.list", {}))[0];
  const space = await api.call("spaces.create", { profileId: profile.id, name: "Computers check" });
  await api.call("settings.set", { key: "ui.activeSpaceId", value: space.id });
  await until(() => app.main.eval(`require("electron").BrowserWindow.getAllWindows().some((w) => w.isResizable() && !w.webContents.isLoading())`), 30_000, "the window's first load");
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

/** A sandbox made with a port and a secret variable, under a made-up name. */
async function addSandbox(space) {
  const spec = { provider: "blaxel", region: "us-pdx-1", size: "8192", diskGb: 50, idleStopMinutes: null, spot: false,
    blaxel: { ports: [{ target: 3000, protocol: "HTTP" }], envs: [{ name: "API_TOKEN", value: "stub-value", secret: true }], standbyGraceSeconds: 30, terminationGraceSeconds: 30 } };
  const { hosts } = await api.call("cloud.hosts.add", { provider: "blaxel", spaceId: space.id, spec });
  const made = hosts.filter((h) => h.provider === "blaxel").at(-1);
  sql(`UPDATE cloud_hosts SET name = 'web-sbx' WHERE id = '${made.id}';`);
  // The window read its lists before the rename, so it loads them again.
  await reloadWindow();
  return made;
}

const SBX = "web-sbx";
/** A field of the open Edit window by the start of its label. */
const fieldOf = (label) => `[...${dialog(SBX)}.querySelectorAll('.cc-fld')].find((f) => f.querySelector('.cc-lb')?.textContent.startsWith(${js(label)}))?.querySelector('input, select')`;
const named = (label) => `${dialog(SBX)}.querySelector('[aria-label=${js(label)}]')`;

/** Sets a field the way typing would, so React hears it. */
const setValue = (find, value) => evalIn(`(() => {
  const el = ${find};
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${js(value)});
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
})()`);

/** Every cloud.hosts.answers the page sends is answered no, so a restart never ends. */
const neverAnswers = () => evalIn(`(() => {
  window.__unanswered = 0;
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (frame) {
    const msg = JSON.parse(frame);
    if (msg.method !== "cloud.hosts.answers") return send.call(this, frame);
    window.__unanswered++;
    setTimeout(() => this.onmessage?.(new MessageEvent("message", { data: JSON.stringify({ id: msg.id, ok: true, result: { answers: false } }) })), 50);
  };
  return true;
})()`);

async function sandboxStates(look, sandbox, memory) {
  await openEdit(SBX);
  await setValue(fieldOf("Volume"), "80");
  await setValue(fieldOf("Name in Blaxel"), "Web preview");
  await setValue(fieldOf("Delete after"), "7d");
  await press(button("Add a variable", dialog(SBX)));
  await setValue(named("Variable 2 name"), "MODE");
  await setValue(named("Variable 2 value"), "preview");
  const editing = await dialogText(SBX);
  check(`${look}: editing names the restart its variables cause, that Save is refused mid-turn, and what some sandboxes lose`,
    editing.includes("Changing its variables restarts it. Save is refused while a turn is running there. Files on its volume stay. On some sandboxes, anything installed outside its volume is lost too.")
    && await evalIn(`!!${button("Save and restart", dialog(SBX))}`), editing);
  const memories = await evalIn(`[...${fieldOf("Memory")}.options].map((o) => o.textContent)`);
  check(`${look}: memory reads as the Add sheet says it`, memories.includes("8 GB, 4 CPUs") && memories.includes("16 GB, 6 CPUs") && !memories.some((m) => /^\d+$/.test(m)), memories);
  check(`${look}: a kept secret shows no value`, await evalIn(`${named("Variable 1 value")}.value === "" && ${named("Variable 1 value")}.placeholder === "Unchanged"`));
  await evalIn(`${dialog(SBX)}.querySelector('.cc-fld')?.scrollIntoView({ block: 'start' }), true`);
  await shots(`sandbox-editing-${look}`, SBX);
  const fixed = await evalIn(`[...${dialog(SBX)}.querySelectorAll('*')].find((n) => n.textContent === "Set when it was made")?.parentElement?.textContent ?? ""`);
  check(`${look}: region, ports and both graces read as set when it was made`, ["Region us-pdx-1", "Ports 3000 HTTP", "Standby grace, seconds 30", "Termination grace, seconds 30"].every((t) => fixed.includes(t)), fixed);
  await evalIn(`[...${dialog(SBX)}.querySelectorAll('*')].find((n) => n.textContent === "Set when it was made").scrollIntoView({ block: 'center' }), true`);
  await shots(`sandbox-fixed-${look}`, SBX);
  await setValue(named("Variable 2 name"), "sandbox_disable_process_logging");
  await until(async () => (await dialogText(SBX)).includes("Realm sets SANDBOX_DISABLE_PROCESS_LOGGING itself"), 5_000, "Realm's variable refused");
  check(`${look}: Realm's logging variable is refused before Save`, await evalIn(`${button("Save and restart", dialog(SBX))}.disabled`));
  check(`${look}: the refusal sits under the variables and is read with them`, await evalIn(`(() => {
    const group = ${named("Variable 2 name")}.closest('[role="group"]'); const alert = ${dialog(SBX)}.querySelector('[role="alert"]');
    return group.contains(alert) && group.getAttribute('aria-describedby') === alert.id && ${named("Variable 2 name")}.getAttribute('aria-invalid') === 'true';
  })()`));
  await evalIn(`${dialog(SBX)}.querySelector('[role="alert"]').scrollIntoView({ block: 'center' }), true`);
  await shots(`sandbox-realm-var-${look}`, SBX);
  await closeEdit(SBX);

  await openEdit(SBX);
  await setValue(fieldOf("Image"), "blaxel/node:latest");
  const imaged = await dialogText(SBX);
  check(`${look}: a new image says it restarts the sandbox and loses what is outside its volume`,
    imaged.includes("Changing its image restarts it. Save is refused while a turn is running there. Files on its volume stay. Anything installed outside its volume is lost."), imaged);
  await evalIn(`[...${dialog(SBX)}.querySelectorAll('*')].find((n) => n.textContent === ${js(`Saving restarts ${SBX}`)})?.scrollIntoView({ block: 'center' }), true`);
  await shots(`sandbox-image-${look}`, SBX);
  await closeEdit(SBX);

  await neverAnswers();
  await openEdit(SBX);
  await setValue(fieldOf("Memory"), memory);
  await press(button("Save and restart", dialog(SBX)));
  await until(async () => (await dialogText(SBX)).includes(`Restarting ${SBX}`), 10_000, "Restarting");
  await until(() => evalIn(`window.__unanswered > 0`), 10_000, "a readiness check");
  const state = await api.call("computers.state", { id: sandbox.id });
  check(`${look}: Save changes the sandbox's memory, and Edit says Restarting while Realm there does not answer`,
    state.options.size === memory && (await dialogText(SBX)).includes("Waiting for Realm on it to answer."), state.options);
  await evalIn(`${dialog(SBX)}.scrollTo?.(0, 0), true`);
  await shots(`sandbox-restarting-${look}`, SBX);
  await closeEdit(SBX);
}

const previews = () => `${dialog(SBX)}.querySelector('[role="group"][aria-label="Previews"]')`;
const refusedOverSocket = (method, params) => api.call(method, params).then(() => "made", (e) => e.message);

async function previewStates(look, sandbox) {
  if (look === "default") {
    for (const port of [8787, 80]) {
      for (const pub of [false, true]) {
        const said = await refusedOverSocket("cloud.previews.add", { id: sandbox.id, preview: { port, public: pub } });
        check(`the server refuses a ${pub ? "public" : "private"} preview on ${port}`, said !== "made" && /realm serve|Blaxel's own/.test(said), said);
      }
    }
    const said = await refusedOverSocket("cloud.previews.remove", { id: sandbox.id, name: "realm" });
    check("the server refuses to remove Realm's own preview", said !== "made" && said.includes("Realm's own preview stays"), said);
    await api.call("cloud.previews.add", { id: sandbox.id, preview: { port: 3000, public: true, ttl: "24h" } });
    await api.call("cloud.previews.add", { id: sandbox.id, preview: { port: 5173, public: false, requestHeaders: { Authorization: "Bearer stub-value" } } });
  }
  await openEdit(SBX);
  await until(async () => (await dialogText(SBX)).includes("Port 5173"), 10_000, "the previews listed");
  const list = await evalIn(`${previews()}.textContent`);
  check(`${look}: Realm's own and two of the person's are listed`, ["Realm's own, private", "Port 3000 · public · for 24h", "Port 5173 · private · no expiry · headers Authorization"].every((t) => list.includes(t)), list);
  check(`${look}: no header value reaches the window`, !(await dialogText(SBX)).includes("stub-value"));
  check(`${look}: Realm's own has no Remove`, await evalIn(`!${named("Remove the preview of port 8787")} && !!${named("Remove the preview of port 3000")}`));
  // Each row's text, measured as laid out, inside its row, and its own box as wide as its text. An
  // .icon-btn's glyph box is wider than the button (34 px in 28) everywhere in Realm, so buttons are
  // left out: they hold no text.
  const fit = await evalIn(`(() => {
    const rows = [...${previews()}.querySelectorAll('.cc-gone > div')];
    const outside = rows.flatMap((row) => { const r = row.getBoundingClientRect(); const range = document.createRange(); range.selectNodeContents(row.querySelector('span'));
      return [...range.getClientRects()].filter((t) => t.right > r.right + 0.5 || t.left < r.left - 0.5).map((t) => ({ text: row.textContent.slice(0, 30), right: t.right, rowRight: r.right })); });
    const wide = [...${previews()}.querySelectorAll('.cc-gone > div > span')].filter((n) => n.scrollWidth > n.clientWidth + 1)
      .map((n) => ({ tag: n.tagName, cls: n.className?.baseVal ?? n.className, text: n.textContent.slice(0, 30), sw: n.scrollWidth, cw: n.clientWidth }));
    return { outside, wide };
  })()`);
  check(`${look}: no preview row cuts off its text`, fit.outside.length === 0 && fit.wide.length === 0, fit);
  await evalIn(`${previews()}.scrollIntoView({ block: 'center' }), true`);
  await shots(`previews-list-${look}`, SBX);

  await press(button("Add a preview", dialog(SBX)));
  await setValue(fieldOf("Port"), "8787");
  await until(async () => (await dialogText(SBX)).includes("realm serve's port"), 5_000, "8787 refused");
  check(`${look}: 8787 is refused before it is sent`, await evalIn(`${button("Add preview", dialog(SBX))}.disabled`));
  await evalIn(`${previews()}.querySelector('[role="alert"]').scrollIntoView({ block: 'center' }), true`);
  await shots(`previews-refused-${look}`, SBX);

  const port = look === "default" ? "8000" : "8001";
  await setValue(fieldOf("Port"), port);
  await setValue(fieldOf("Who can open it"), "public");
  await until(async () => (await dialogText(SBX)).includes("Anyone with the address can reach this port."), 5_000, "public said");
  await evalIn(`[...${dialog(SBX)}.querySelectorAll('*')].find((n) => n.textContent === "Anyone with the address can reach this port.")?.scrollIntoView({ block: 'center' }), true`);
  await shots(`previews-public-${look}`, SBX);

  await setValue(fieldOf("Who can open it"), "private");
  await setValue(fieldOf("Address prefix"), "web-dev");
  await press(button("Add a header", `${dialog(SBX)}.querySelector('[aria-label="Request headers"]')`));
  await setValue(named("Request headers 1 name"), "Authorization");
  await setValue(named("Request headers 1 value"), "Bearer stub-value");
  await evalIn(`${named("New preview")}.scrollIntoView({ block: 'center' }), true`);
  await shots(`previews-adding-${look}`, SBX);
  const specOf = async () => js((await api.call("cloud.status", {})).hosts.find((h) => h.id === sandbox.id).spec);
  const before = await specOf();
  await press(button("Add preview", dialog(SBX)));
  await until(async () => (await evalIn(`${previews()}.textContent`)).includes(`Port ${port} · private`), 10_000, "the new preview listed");
  check(`${look}: the new preview is listed private, with no header value`, !(await dialogText(SBX)).includes("stub-value"));
  check(`${look}: Add went outside Save and changed nothing on the sandbox's row`, await specOf() === before);

  await press(button("Remove the preview of port 3000", dialog(SBX)));
  await until(async () => (await dialogText(SBX)).includes("Remove the preview of port 3000?"), 5_000, "remove confirm");
  const confirm = await evalIn(`${previews()}.textContent`);
  check(`${look}: remove's confirm names the port and the address`, confirm.includes("Remove the preview of port 3000?") && /https:\/\/\S+ stops answering/.test(confirm), confirm);
  await evalIn(`${previews()}.scrollIntoView({ block: 'center' }), true`);
  await shots(`previews-remove-${look}`, SBX);
  await press(button("Cancel", previews()));
  await press(button(`Remove the preview of port ${port}`, dialog(SBX)));
  await press(button("Remove", previews()));
  await until(async () => !(await evalIn(`${previews()}.textContent`)).includes(`Port ${port}`), 10_000, "the preview removed");
  const left = (await api.call("cloud.previews.list", { id: sandbox.id })).previews.map((p) => p.port);
  check(`${look}: remove took only that preview`, js(left) === js([8787, 3000, 5173]), left);
  await closeEdit(SBX);
}

/** A sandbox with only Realm's own preview, or one whose previews Blaxel will not list. */
async function previewsAlone(tag, said) {
  await openEdit(SBX);
  await until(async () => (await dialogText(SBX)).includes(said), 10_000, said);
  check(`${tag}: says ${said}, and the rest of Edit is there`, await evalIn(`!!${fieldOf("Volume")} && !!${button("Remove…", dialog(SBX))}`));
  await evalIn(`${previews()}.scrollIntoView({ block: 'center' }), true`);
  await shots(tag, SBX);
  await closeEdit(SBX);
}

async function partSave(look, sandbox, gb) {
  await openEdit(SBX);
  const was = (await api.call("computers.state", { id: sandbox.id })).options;
  await setValue(fieldOf("Volume"), String(gb));
  await setValue(fieldOf("Memory"), was.size === "16384" ? "8192" : "16384");
  await press(button("Save and restart", dialog(SBX)));
  await until(async () => (await dialogText(SBX)).includes("Save didn't finish"), 15_000, "the part-save said");
  const now = (await api.call("computers.state", { id: sandbox.id })).options;
  const said = await dialogText(SBX);
  check(`${look}: a part-save says the volume grew and the memory did not change`, said.includes(`Its volume grew to ${gb} GB. Its memory did not change.`), said);
  check(`${look}: and Blaxel's row and the window hold what it has`, now.diskGb === gb && now.size === was.size
    && await evalIn(`${fieldOf("Volume")}.value === ${js(String(gb))}`), now);
  check(`${look}: the part-save names no variable value`, !said.includes("stub-value"));
  await evalIn(`[...${dialog(SBX)}.querySelectorAll('*')].find((n) => n.textContent === "Save didn't finish")?.scrollIntoView({ block: 'center' }), true`);
  await shots(`sandbox-part-save-${look}`, SBX);
  await closeEdit(SBX);
}

async function main() {
  const space = await boot();

  await api.call("cloud.hosts.add", { provider: "gcp", spaceId: space.id });
  const blaxelSpec = { provider: "blaxel", region: "us-pdx-1", size: "8192", diskGb: 50, idleStopMinutes: null, spot: false };
  const { hosts } = await api.call("cloud.hosts.add", { provider: "blaxel", spaceId: space.id, spec: blaxelSpec });
  const vm = hosts.find((h) => h.provider === "gcp");
  const sandbox = hosts.find((h) => h.provider === "blaxel");
  // The sandbox gets its stub name the way a person cannot rename one: straight into the scratch DB.
  sql(`UPDATE cloud_hosts SET name = 'sandbox-ui' WHERE id = '${sandbox.id}';`);

  // running: renamed and labelled in the window itself.
  await openEdit(vm.name);
  await type(`[role="dialog"] .cc-fld:nth-of-type(1) .cc-inp`, "build-box");
  await type(`[role="dialog"] .cc-fld:nth-of-type(2) .cc-inp`, "team=web");
  await press(button("Save", dialog(vm.name)));
  await until(() => evalIn(`!!${dialog("build-box")}`), 10_000, "the window under its new name");
  const saved = await api.call("computers.state", { id: vm.id });
  check("Save renames it in Realm and keeps its labels", saved.name === "build-box" && saved.labels.team === "web", { name: saved.name, labels: saved.labels });
  const running = await dialogText("build-box");
  check("running: up for, the price an hour with Usage, Realm on it", ["Up for", "$0.10", "Usage", "Realm on it", "Not set up"].every((t) => running.includes(t)), running);
  check("running: what its driver fixes at create is one read-only line", ["Region us-central1", "Disk 100 GB", "Set when it was made"].every((t) => running.includes(t)), running);
  check("running: its machine type is a field, on what it was made with", await evalIn(`${dialog("build-box")}.querySelector('select').value`) === "e2-standard-4");
  check("running: no idle stop field until Realm is set up on it", !running.includes("Stop when idle"));
  check("running: Stop's icon is filled", await evalIn(`(() => { const p = ${button("Stop", dialog("build-box"))}.querySelector('svg path'); return getComputedStyle(p).fill !== 'none'; })()`));
  await shots("running", "build-box");

  // stopped
  await press(button("Stop", dialog("build-box")));
  await until(async () => (await dialogText("build-box")).includes("Stopped for"), 15_000, "stopped");
  check("Stop stops the machine at its provider", (await api.call("computers.state", { id: vm.id })).status === "stopped");
  check("stopped: Start, and only the disk bills", await evalIn(`!!${button("Start", dialog("build-box"))}`) && (await dialogText("build-box")).includes("only its disk bills: about $10.00 a month"));
  const stoppedAt = (await api.call("computers.state", { id: vm.id })).since;
  await sleep(1_100);
  const again = await api.call("computers.stop", { id: vm.id });
  check("Stop on a machine already stopped leaves it stopped since it stopped", again.status === "stopped" && again.since === stoppedAt, { was: stoppedAt, now: again.since });
  await shots("stopped", "build-box");
  await press(button("Start", dialog("build-box")));
  await until(async () => (await dialogText("build-box")).includes("Up for"), 15_000, "running again");
  check("Start runs it again", (await api.call("computers.state", { id: vm.id })).status === "running");

  // refused: the window offers only Google Cloud's list, so the unlisted type is put in its menu here.
  const refusal = (edit) => api.call("computers.edit", { id: vm.id, edit }).then(() => null, (e) => ({ code: e.code, message: e.message }));
  const unlisted = await refusal({ options: { size: "n2-standard-2" } });
  check("refused: an unlisted machine type keeps its code over the socket", unlisted?.code === "CLOUD_SPEC_FIXED" && unlisted.message.includes("not n2-standard-2"), unlisted);
  await evalIn(`(() => { const s = ${dialog("build-box")}.querySelector('select'); s.add(new Option('n2-standard-2', 'n2-standard-2'));
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, 'n2-standard-2'); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await press(button("Save and restart", dialog("build-box")));
  await until(() => evalIn(`[...document.querySelectorAll('.toast[role="alert"]')].some((t) => t.textContent.includes("not n2-standard-2"))`), 10_000, "the refusal's notice");
  const after = await api.call("computers.state", { id: vm.id });
  check("refused: the window stays open on the choice, and the machine is as it was",
    await evalIn(`${dialog("build-box")}.querySelector('select').value`) === "n2-standard-2" && after.options.size === "e2-standard-4" && after.status === "running", after.options);
  await shots("refused", "build-box", true);
  sql(`UPDATE cloud_hosts SET setup_state = 'ready' WHERE id = '${vm.id}';`);
  const unasked = await refusal({ options: { size: "e2-small" } });
  check("refused: a computer whose Realm cannot say whether a turn runs keeps HOST_UNREACHABLE", unasked?.code === "HOST_UNREACHABLE" && unasked.message.includes("cannot tell whether a turn is running"), unasked);
  check("refused: and its machine type is unchanged", (await api.call("computers.state", { id: vm.id })).options.size === "e2-standard-4");
  await closeEdit("build-box");

  // resizing
  await openEdit("sandbox-ui");
  check("a sandbox cannot be stopped from Edit, and its name is read-only", !(await evalIn(`!!${button("Stop", dialog("sandbox-ui"))}`)) && await evalIn(`${dialog("sandbox-ui")}.querySelector('.cc-inp').readOnly`));
  await evalIn(`(() => { const s = ${dialog("sandbox-ui")}.querySelector('select'); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(s, '16384'); s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  await until(async () => (await dialogText("sandbox-ui")).includes("Saving restarts sandbox-ui"), 5_000, "the restart said");
  check("resizing: the restart is said before Save, and on it", await evalIn(`!!${button("Save and restart", dialog("sandbox-ui"))}`));
  await shots("resizing", "sandbox-ui");
  await press(button("Save and restart", dialog("sandbox-ui")));
  await until(async () => (await api.call("computers.state", { id: sandbox.id })).options.size === "16384", 10_000, "the new memory");
  check("Save and restart changes the sandbox's memory at its provider", true);
  await closeEdit("sandbox-ui");

  // out of date
  sql(`UPDATE cloud_hosts SET setup_state = 'needs-update' WHERE id = '${vm.id}';`);
  await openEdit("build-box");
  const behind = await dialogText("build-box");
  check("out of date: says so, with Update Realm on it", behind.includes("Out of date") && behind.includes("Update Realm on it"), behind);
  await shots("out-of-date", "build-box");
  await closeEdit("build-box");

  // rolled back
  const t = Date.now();
  sql(`UPDATE cloud_hosts SET setup_state = 'rolled-back' WHERE id = '${vm.id}';
    INSERT INTO computer_setup_steps (host_id, step, state, started_at, ended_at, error, fix) VALUES
      ('${vm.id}', 'install', 'done', ${t - 90_000}, ${t - 60_000}, NULL, NULL),
      ('${vm.id}', 'start', 'done', ${t - 60_000}, ${t - 50_000}, NULL, NULL),
      ('${vm.id}', 'check', 'failed', ${t - 50_000}, ${t - 20_000}, 'Realm there did not answer its check.', NULL),
      ('${vm.id}', 'rollback', 'done', ${t - 20_000}, ${t - 10_000}, NULL, NULL);`);
  await openEdit("build-box");
  await until(async () => (await dialogText("build-box")).includes("did not answer its check"), 10_000, "the rollback's reason");
  const back = await dialogText("build-box");
  check("rolled back: why, that it is on the version it had, and Try again", ["The update was rolled back", "build-box is back on the version it had", "Try again", "Rolled back"].every((x) => back.includes(x)), back);
  await shots("rolled-back", "build-box");

  // remove
  await press(button("Remove…", dialog("build-box")));
  await until(() => evalIn(`!!${dialog("Remove build-box?")}`), 5_000, "Remove's confirm");
  const gone = await evalIn(`[...${dialog("Remove build-box?")}.querySelectorAll('.cc-gone > div')].map((d) => d.textContent)`);
  check("remove: names the machine and its disk", js(gone) === js(["The machine build-boxe2-standard-4", "Its disk, and every file on it100 GB"]), gone);
  await shots("remove", "Remove build-box?");
  await press(button("Remove build-box", dialog("Remove build-box?")));
  await until(() => evalIn(`!document.querySelector('.cc-sheet')`), 15_000, "the window closed after Remove");
  const left = (await api.call("cloud.status", {})).hosts.map((h) => h.name);
  check("Remove deletes the machine and its row, and leaves the other", js(left) === js(["sandbox-ui"]), left);

  const made = await addSandbox(space);
  await sandboxStates("default", made, "16384");
  await previewStates("default", made);
  await wearHisLook();
  await sandboxStates("his", made, "8192");
  await previewStates("his", made);

  api.close();
  await app.stop();
  const second = await boot("blaxel:update-fails");
  const failing = await addSandbox(second);
  await previewsAlone("previews-empty-default", "No previews of your own ports yet.");
  await partSave("default", failing, 80);
  await wearHisLook();
  await previewsAlone("previews-empty-his", "No previews of your own ports yet.");
  await partSave("his", failing, 90);

  api.close();
  await app.stop();
  const third = await boot("blaxel:previews-unreadable");
  await addSandbox(third);
  await previewsAlone("previews-unread-default", "Realm couldn't read this sandbox's previews");
  await wearHisLook();
  await previewsAlone("previews-unread-his", "Realm couldn't read this sandbox's previews");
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
