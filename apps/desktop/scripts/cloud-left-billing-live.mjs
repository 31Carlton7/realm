/**
 * Live check for machines left billing (SPEC.md 2.5, section 7 row 17)
 * (run with: pnpm build && node apps/desktop/scripts/cloud-left-billing-live.mjs).
 *
 * The BUILT app, quiet, on a scratch REALM_HOME and a scratch HOME, with REALM_FAKE_CLOUD=gcp,blaxel and
 * REALM_FAKE_CLOUD_TROUBLE: the fake Google Cloud holds one machine Realm made and has no row for, and
 * its deletes fail; the fake Blaxel makes a sandbox and then says its create failed. Nothing reaches a
 * provider or bills.
 *
 *   made-anyway   a create that threw: the row has the sandbox's ref, and the error says it was made anyway.
 *   orphan        Settings ▸ Devices lists the machine with no row, its price and its page there, and no delete.
 *   unfinished    Remove that the provider refused: the row stays, says it may still be billing, links to
 *                 the machine, and offers Try Remove again. Stop and Start on it leave all of that.
 *   stranded      setup failed on a running VM: Stop, Try again and Remove on its row, and on step 3
 *                 "Running, $0.10 an hour" with Stop first; Stop stops it.
 *   maybe-made    a failed add whose provider could not be asked by name reads "May have been made" and
 *                 says it may be billing; one the provider said it has none of reads "Never made".
 *   space-delete  the space's delete confirm names its computers and says they keep running and billing.
 *
 * Every capture is taken dark and light. PNGs go to LIVE_OUT_DIR.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";
import { MOD_KEY } from "./lib/mod-key.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/cloud-left-billing");
fs.mkdirSync(OUT_DIR, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-left-billing-"));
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
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

let app = null, api = null;
const watchdog = setTimeout(() => { console.error("FAIL watchdog: six minutes"); void teardown().finally(() => process.exit(9)); }, 360_000);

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

async function press(find) {
  const b = await evalIn(`(() => { const n = ${find}; if (!n) return null; n.scrollIntoView({ block: 'center' }); return __live.box(n); })()`);
  if (!b) throw new Error(`nothing to press: ${find}`);
  const at = { x: b.x + b.w / 2, y: b.y + b.h / 2, button: "left", clickCount: 1 };
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await app.page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
}
const button = (label, scope = "document") => `[...${scope}.querySelectorAll('button')].find((b) => b.textContent.trim() === ${js(label)} || b.getAttribute('aria-label') === ${js(label)})`;
const menuItem = (label) => `[...document.querySelectorAll('.menu [role=menuitem]')].find((m) => m.querySelector('.menu-label')?.textContent.trim() === ${js(label)})`;

async function type(selector, text) {
  await evalIn(`(() => { const n = document.querySelector(${js(selector)}); n.focus(); n.select(); return true; })()`);
  await app.page.send("Input.insertText", { text });
}

/** The box of what `find` names, in each face. */
async function shots(tag, find) {
  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => evalIn(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    await sleep(400);
    const b = await evalIn(`(() => { const n = ${find}; n.scrollIntoView({ block: 'center' }); return __live.box(n); })()`);
    await sleep(150);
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

const sql = (text) => execFileSync("sqlite3", [path.join(app.home, "realm.db"), text]);

async function main() {
  app = await launchLiveApp({
    name: "cloud-left-billing", inspect: true, rendererUrl, timeoutMs: 60_000,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
    env: {
      HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), SHELL: "/usr/bin/false", REALM_FAKE_CLOUD: "gcp,blaxel",
      REALM_FAKE_CLOUD_TROUBLE: "gcp:orphan,gcp:remove-fails,blaxel:create-throws", REALM_LIVE_SCRATCH: "1", REALM_HTML_MENUS: "1",
    },
  });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const profile = (await api.call("profiles.list", {}))[0];
  const space = await api.call("spaces.create", { profileId: profile.id, name: "Computers check" });
  await api.call("settings.set", { key: "ui.activeSpaceId", value: space.id });
  await until(() => app.main.eval(`require("electron").BrowserWindow.getAllWindows().some((w) => w.isResizable() && !w.webContents.isLoading())`), 30_000, "the window's first load");
  await app.page.send("Page.reload");
  await until(() => evalIn(`document.readyState === "complete" && document.body.innerText.includes("Computers check")`), 30_000, "the window on its space");
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 2, mobile: false });
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await evalIn(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive'); hold();
    new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] });
    const banner = () => document.getElementById('live-scratch-banner')?.remove(); banner(); new MutationObserver(banner).observe(document.body, { childList: true }); return true; })()`);

  // made-anyway
  const { hosts: [vm] } = await api.call("cloud.hosts.add", { provider: "gcp", spaceId: space.id });
  const stuck = await api.call("cloud.hosts.add", { provider: "gcp", spaceId: space.id });
  const web = stuck.hosts.find((h) => h.id !== vm.id);
  const blaxelSpec = { provider: "blaxel", region: "us-pdx-1", size: "8192", diskGb: 50, idleStopMinutes: null, spot: false };
  const anyway = await api.call("cloud.hosts.add", { provider: "blaxel", spaceId: space.id, spec: blaxelSpec }).then(() => null, (e) => e.message);
  check("made-anyway: the error says the provider made it anyway, with its state and price", /The provider made it anyway: realm-[0-9a-z]{10} is running, about \$0\.10 an hour/.test(anyway ?? ""), anyway);
  const sandbox = (await api.call("cloud.status", {})).hosts.find((h) => h.provider === "blaxel");
  check("made-anyway: the row has the sandbox's ref and its real state", sandbox?.providerRef === "blaxel-1" && sandbox.lastState === "running", sandbox && { ref: sandbox.providerRef, state: sandbox.lastState });
  // Stub names, straight into the scratch DB.
  sql(`UPDATE cloud_hosts SET name = 'build-box' WHERE id = '${vm.id}'; UPDATE cloud_hosts SET name = 'web-box' WHERE id = '${web.id}'; UPDATE cloud_hosts SET name = 'sandbox-ui' WHERE id = '${sandbox.id}';`);

  // orphan
  await openSettings("devices");
  const madeList = `document.querySelector('ul[aria-label="Made by Realm, not in this list"]')`;
  await until(() => evalIn(`!!${madeList}`), 15_000, "the Made by Realm section");
  const orphan = await evalIn(`${madeList}.textContent`);
  check("orphan: listed with its price and its page there", ["realm-left-behind", "Machine", "fake-gcp", "$0.10 an hour", "See it on Google Cloud"].every((t) => orphan.includes(t)), orphan);
  check("orphan: no delete, no button, no menu", await evalIn(`${madeList}.querySelectorAll('button').length === 0`));
  check("orphan: the rows Realm holds are not in it", !orphan.includes("build-box") && !orphan.includes("sandbox-ui"));
  await shots("orphan", `${madeList}.closest('.settings-list')`);

  // unfinished
  const machinesList = `document.querySelector('ul[aria-label="Computers"]')`;
  const rowOf = (name) => `[...${machinesList}.querySelectorAll('li')].find((li) => li.querySelector('.settings-row-name')?.textContent === ${js(name)})`;
  await press(button("More for build-box", rowOf("build-box")));
  await until(() => evalIn(`!!${menuItem("Remove")}`), 5_000, "the machine's menu");
  await press(menuItem("Remove"));
  await until(() => evalIn(`!!${dialog("Remove build-box?")}`), 5_000, "Remove's confirm");
  await press(button("Remove build-box", dialog("Remove build-box?")));
  await until(async () => (await evalIn(`${rowOf("build-box")}?.textContent ?? ""`)).includes("may still be billing"), 15_000, "the unfinished row");
  // A Remove the provider refused leaves its confirm open, over the row, and says so there.
  const removeWindow = dialog("Remove build-box?");
  await until(async () => (await evalIn(`${removeWindow}?.textContent ?? ""`)).includes("Remove didn't finish"), 5_000, "the failure in Remove's window");
  const refusedText = await evalIn(`${removeWindow}.textContent`);
  check("refused: the window says Remove didn't finish and that it may still be billing",
    refusedText.includes("Remove didn't finish") && refusedText.includes("build-box may still be billing."), refusedText);
  check("refused: the window says it may still be billing once", (refusedText.match(/may still be billing/g) ?? []).length === 1, refusedText);
  check("refused: the window links to the machine on the provider",
    (await evalIn(`${removeWindow}.querySelector('a')?.href ?? ""`)).startsWith("https://console.fake.invalid/gcp/"));
  check("refused: the link is the accent, not the line's grey", await evalIn(`(() => { const a = ${removeWindow}.querySelector('a'); return getComputedStyle(a).color !== getComputedStyle(a.parentElement).color; })()`));
  check("refused: Remove is still there to try again", await evalIn(`!!${button("Remove build-box", removeWindow)}`));
  await shots("refused-window", removeWindow);
  // Cancel closes it.
  await press(button("Cancel", dialog("Remove build-box?")));
  await until(() => evalIn(`!document.querySelector('.cc-sheet')`), 5_000, "Remove's window closed");
  const unfinished = await evalIn(`${rowOf("build-box")}.textContent`);
  check("unfinished: the row stays and says it may still be billing", unfinished.includes("Removing may not have finished") && unfinished.includes("build-box may still be billing."), unfinished);
  check("unfinished: links to the machine on the provider", (await evalIn(`${rowOf("build-box")}.querySelector('a')?.href ?? ""`)).startsWith("https://console.fake.invalid/gcp/"));
  check("unfinished: Try Remove again", await evalIn(`!!${button("Try Remove again", rowOf("build-box"))}`));
  check("unfinished: the row is still on the server", (await api.call("cloud.status", {})).hosts.some((h) => h.id === vm.id && h.removeUnfinished));
  await shots("unfinished", rowOf("build-box"));
  await api.call("computers.stop", { id: vm.id });
  await api.call("computers.start", { id: vm.id });
  await openSettings("general");
  await openSettings("devices");
  await until(() => evalIn(`!!${rowOf("build-box")}`), 10_000, "the unfinished row again");
  const powered = await evalIn(`${rowOf("build-box")}.textContent`);
  check("unfinished: Stop and Start keep it saying it may still be billing, with Try Remove again",
    powered.includes("build-box may still be billing.") && await evalIn(`!!${button("Try Remove again", rowOf("build-box"))}`) && (await api.call("cloud.status", {})).hosts.some((h) => h.id === vm.id && h.removeUnfinished), powered);
  await shots("unfinished-after-stop-start", rowOf("build-box"));

  // stranded
  const t = Date.now();
  sql(`UPDATE cloud_hosts SET setup_state = 'failed' WHERE id = '${web.id}';
    INSERT INTO computer_setup_steps (host_id, step, state, started_at, ended_at, error, fix) VALUES
      ('${web.id}', 'create', 'done', ${t - 90_000}, ${t - 60_000}, NULL, NULL),
      ('${web.id}', 'wait', 'done', ${t - 60_000}, ${t - 40_000}, NULL, NULL),
      ('${web.id}', 'connect', 'failed', ${t - 40_000}, ${t - 30_000}, 'The computer refused Realm''s login', 'Check that Realm''s key is in ~/.ssh/authorized_keys there.');`);
  await api.call("settings.set", { key: "ui.theme", value: "dark" });
  await openSettings("general");
  await openSettings("devices");
  await until(async () => (await evalIn(`${rowOf("web-box")}?.textContent ?? ""`)).includes("Not set up"), 15_000, "web-box's failed setup");
  const buttons = await evalIn(`[...${rowOf("web-box")}.querySelectorAll('button')].map((b) => b.textContent.trim() || b.getAttribute('aria-label'))`);
  check("stranded: its row has Stop, Retry setup and Remove, Stop first", js(buttons) === js(["Stop", "Retry setup", "Remove"]), buttons);
  await shots("stranded-row", rowOf("web-box"));
  await press(button("Retry setup", rowOf("web-box")));
  await until(() => evalIn(`!!${dialog("Setting up web-box")}?.querySelector('.cc-status')`), 15_000, "step 3 with its status");
  const step3 = await evalIn(`${dialog("Setting up web-box")}.querySelector('.cc-status').textContent`);
  check("stranded: step 3 says Running, $0.10 an hour", step3.includes("Running, $0.10 an hour"), step3);
  const order = await evalIn(`[...${dialog("Setting up web-box")}.querySelectorAll('.cc-status button')].map((b) => b.textContent.trim())`);
  check("stranded: Stop, then Try again, then Remove", js(order) === js(["Stop", "Try again from Connect", "Remove…"]), order);
  await shots("stranded-step3", dialog("Setting up web-box"));
  await press(button("Stop", dialog("Setting up web-box")));
  await until(async () => (await api.call("computers.state", { id: web.id })).status === "stopped", 15_000, "web-box stopped");
  await until(() => evalIn(`!${dialog("Setting up web-box")}.querySelector('.cc-status')`), 10_000, "the Running line gone");
  check("stranded: Stop stops it at its provider, and Try again is the step's own again", await evalIn(`${button("Try again from Connect", dialog("Setting up web-box"))}.classList.contains('primary')`));
  await press(button("Close", dialog("Setting up web-box")));

  // step 4: the same sheet once setup has finished, as setup's end opens it. Step 3's Running line must be gone.
  sql(`UPDATE cloud_hosts SET setup_state = 'ready' WHERE id = '${web.id}';`);
  const store = `(() => { const el = document.querySelector('#root > *'); const k = Object.keys(el).find((k) => k.startsWith('__reactFiber'));
    for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v?.getState?.().openSheet) return v; } return null; })()`;
  await evalIn(`(() => { const s = ${store}; s.setState((st) => ({ computerSetups: { ...st.computerSetups, [${js(web.id)}]: undefined } })); s.getState().openSheet({ kind: "add-computer", hostId: ${js(web.id)}, name: "web-box" }); return true; })()`);
  const ready = dialog("web-box is ready");
  await until(() => evalIn(`!!${ready}`), 15_000, "step 4 for web-box");
  await until(() => evalIn(`!!${ready}.querySelector('[data-agent]') || /Asking|could not/.test(${ready}.textContent)`), 20_000, "step 4's agent list");
  const step4 = await evalIn(`${ready}.textContent`);
  check("step 4: the agents' sign-in list, and no Running line", step4.includes("Sign in to your agents on web-box") && !step4.includes("Running, $"), step4);
  await shots("stranded-step4", ready);
  await press(button("Done", ready));

  // maybe-made: two failed adds with no ref, written straight into the scratch DB.
  const gcpSpec = js({ provider: "gcp", region: "us-central1", size: "e2-standard-4", diskGb: 100, idleStopMinutes: 30, spot: false });
  sql(`INSERT INTO cloud_hosts (id, provider, driver, name, region, spec_json, last_state, last_state_at, account, never_made, created_at, updated_at) VALUES
    ('maybe-made', 'gcp', 'gcp', 'lost-box', 'us-central1', '${gcpSpec}', 'failed', ${t}, 'fake-gcp', 0, ${t}, ${t}),
    ('never-made', 'gcp', 'gcp', 'none-box', 'us-central1', '${gcpSpec}', 'failed', ${t}, 'fake-gcp', 1, ${t + 1}, ${t + 1});`);
  await openSettings("general");
  await openSettings("devices");
  await until(async () => (await evalIn(`${rowOf("lost-box")}?.textContent ?? ""`)).includes("May have been made"), 15_000, "lost-box's row");
  const maybe = await evalIn(`${rowOf("lost-box")}.textContent`);
  check("maybe-made: says it may have been made and may be billing", maybe.includes("Creating lost-box failed, and Realm couldn't check whether Google Cloud made it anyway") && maybe.includes("because it may be billing."), maybe);
  const none = await evalIn(`${rowOf("none-box")}.textContent`);
  check("maybe-made: the one the provider has none of reads Never made, with no billing line", none.includes("Never made") && !none.includes("billing"), none);
  await shots("maybe-made", `${machinesList}`);

  // space-delete
  await api.call("settings.set", { key: "ui.theme", value: "dark" });
  // The space page, from the palette's Open space.
  await evalIn(`(() => { window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", ${MOD_KEY}: true, bubbles: true })); return true; })()`);
  await until(() => evalIn(`!!document.querySelector(".palette input")`), 5_000, "the palette");
  await evalIn(`(() => { const input = document.querySelector(".palette input");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "Open space");
    input.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
  await until(() => evalIn(`(() => { const hit = [...document.querySelectorAll(".palette-list [role=option]")].find((o) => o.querySelector(".palette-label")?.textContent.trim() === "Open space");
    if (!hit) return false; hit.click(); return true; })()`), 5_000, "the palette's Open space");
  await until(() => evalIn(`!!document.querySelector('.space-page-pane')`), 10_000, "the space page");
  await evalIn(`document.querySelector('.space-page-pane input[type=radio][value="general"]')?.click(), true`);
  await until(() => evalIn(`!!${button("Delete space…")}`), 10_000, "the space's General tab");
  await press(button("Delete space…"));
  const zone = `document.querySelector('.danger-zone')`;
  await until(async () => (await evalIn(`${zone}?.textContent ?? ""`)).includes("keep running and billing"), 15_000, "the delete confirm naming its computers");
  const confirmText = await evalIn(`${zone}.textContent`);
  check("space-delete: names its computers and says they keep running and billing",
    confirmText.includes("Its computers keep running and billing: build-box, web-box, sandbox-ui. Remove them from Settings ▸ Devices."), confirmText);
  await shots("space-delete", `${zone}.closest('.sf-card')`);
  await press(button("Cancel", `${zone}`));
}

try {
  await main();
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
} finally {
  await teardown();
}
