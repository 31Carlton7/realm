/**
 * The Dock icon picker, end to end in the built app (run with: node apps/desktop/scripts/app-icon-live.mjs).
 *
 * Picks an icon in Settings ▸ Appearance and checks what main kept in userData — the exact bytes of the tile's
 * picture, under its id — then relaunches on the same userData and checks the picker comes back on that
 * choice. Picking the default must forget both files, which is what lets the next launch leave the
 * bundle's icon alone. Chalk and Ink are each picked and their bytes checked the same way, and the
 * picker is shot with each selected under Realm's default themes and under Catppuccin dark and One
 * light.
 *
 * The Dock is not in a CDP capture, so on a CI runner (`GITHUB_ACTIONS=true`) the app
 * runs seen, as a Dock app, and each pick is followed by a `screencapture` of the screen, Dock and
 * all. Anywhere else the run stays quiet and takes no Dock pictures. The call into
 * `app.dock.setIcon` is the unit test's.
 *
 * Ports: env-overridable. Touches only a scratch dir; kills only the processes it started.
 */
import { execFileSync } from "node:child_process";
import { connect } from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { spawnLiveElectron, reapPort } from "./lib/live-app.mjs";
import { setupLiveSpace } from "./lib/onboarding.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const CDP_PORT = Number(process.env.LIVE_CDP_PORT ?? 9377), SERVER_PORT = Number(process.env.LIVE_SERVER_PORT ?? 8944);
const shots = process.env.LIVE_SHOT_DIR ?? process.env.LIVE_OUT ?? "/tmp/realm-app-icon";
// GITHUB_ACTIONS, not CI: plenty of local tools export CI=true, and that would put a window and a full-screen capture on the screen of whoever ran this.
const onCi = process.env.GITHUB_ACTIONS === "true";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-app-icon-"));
let electron = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function portFree(port) {
  return new Promise((resolve) => {
    const s = connect({ port, host: "127.0.0.1" });
    s.once("connect", () => { s.destroy(); resolve(false); });
    s.once("error", () => resolve(true));
  });
}

async function until(fn, ms, tag) {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) throw new Error(`timeout:${tag}`);
    await sleep(150);
  }
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  const ready = new Promise((res) => ws.addEventListener("open", res));
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg);
  });
  return {
    ready,
    send: (method, params) => new Promise((res, rej) => {
      const i = ++id;
      pending.set(i, (msg) => (msg.error ? rej(new Error(msg.error.message)) : res(msg.result)));
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

async function evalIn(c, expr) {
  const r = await c.send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(`page exception: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
  return r.result.value;
}

const check = (name, cond, detail) => {
  if (!cond) process.exitCode = 1;
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail !== undefined ? " " + JSON.stringify(detail) : ""}`);
};

async function shoot(c, name, clip) {
  const { data } = await c.send("Page.captureScreenshot", clip ? { clip: { ...clip, scale: 2 } } : {});
  const file = path.join(shots, `${name}.png`);
  fs.writeFileSync(file, Buffer.from(data, "base64"));
  console.log(`  shot ${file}`);
  return file;
}

/** A named element's box, or null. Used for both the geometry checks and the screenshot clips. */
const boxOf = (c, sel) => evalIn(c, `(() => {
  const e = document.querySelector(${JSON.stringify(sel)});
  if (!e) return null;
  const r = e.getBoundingClientRect();
  return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
})()`);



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
      ws.send(JSON.stringify({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const WRAPPER = [
  'import { app, BrowserWindow, Menu } from "electron";',
  'import readline from "node:readline";',
  'app.setPath("userData", process.env.LIVE_USER_DATA);',
  // Nothing here should open an OS menu; if something does, it must not open over the person's screen.
  "Menu.prototype.popup = function (opts = {}) { setTimeout(() => opts.callback?.(), 10); };",
  "readline.createInterface({ input: process.stdin }).on('line', (line) => {",
  "  const [cmd, arg] = line.split(' ');",
  "  if (cmd === 'key') for (const w of BrowserWindow.getAllWindows()) w.webContents.send('window:key', arg === 'true');",
  "  if (cmd === 'phase') { const [phase, momentum] = arg.split('/'); for (const w of BrowserWindow.getAllWindows()) w.webContents.send('realm:scroll-phase', { phase, momentum, dx: 0, dy: 0, ts: Date.now() / 1000 }); }",
  "});",
  "await import(process.env.LIVE_MAIN);",
].join("\n");

async function shot(c, name, clip) {
  const { data } = await c.send("Page.captureScreenshot", { clip: { ...(clip ?? { x: 0, y: 0, width: 1280, height: 860 }), scale: 1 } });
  fs.writeFileSync(path.join(shots, `${name}.png`), Buffer.from(data, "base64"));
}

/** Pause every running animation on `sel` and capture it at each of `times` (ms) into a strip. */
async function strip(c, name, sel, times, clip) {
  for (const t of times) {
    await evalIn(c, `(() => { for (const el of document.querySelectorAll(${JSON.stringify(sel)}))
      for (const a of el.getAnimations()) { a.pause(); a.currentTime = ${t}; } return true; })()`);
    await sleep(60);
    await shot(c, `${name}-${String(t).padStart(3, "0")}`, clip);
  }
  await evalIn(c, `(() => { for (const el of document.querySelectorAll(${JSON.stringify(sel)})) for (const a of el.getAnimations()) a.finish(); return true; })()`);
}
const boxOf2 = (c, sel, pad = 0) => evalIn(c, `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null;
  const r = e.getBoundingClientRect(); return { x: Math.max(0, r.x - ${pad}), y: Math.max(0, r.y - ${pad}), width: r.width + ${2 * pad}, height: r.height + ${2 * pad} }; })()`);
const key = async (c, k, code, vk, modifiers = 0, text) => {
  await c.send("Input.dispatchKeyEvent", { type: "keyDown", key: k, code, windowsVirtualKeyCode: vk, modifiers, ...(text ? { text } : {}) });
  await c.send("Input.dispatchKeyEvent", { type: "keyUp", key: k, code, windowsVirtualKeyCode: vk, modifiers });
};

async function launch() {
  const wrapper = path.join(scratch, "wrapper.mjs");
  fs.writeFileSync(wrapper, WRAPPER);
  electron = spawnLiveElectron([wrapper], {
    ...(onCi ? { visible: "the Dock tile is only on the screen, captured with screencapture" } : {}),
    env: { ...process.env, REALM_HOME: path.join(scratch, "home"), REALM_ENABLE_FAKE_AGENT: "1", REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1",
      ...(onCi ? { REALM_LIVE_SEEN_OK: "a CI runner, with nobody at it" } : {}),
      REALM_PORT: String(SERVER_PORT), REALM_DEVTOOLS_PORT: String(CDP_PORT),
      REALM_SERVER_ENTRY: path.join(repoRoot, "apps/server/dist/main.js"),
      LIVE_USER_DATA: path.join(scratch, "userData"), LIVE_MAIN: path.join(repoRoot, "apps/desktop/out/main/index.js") },
    stdio: ["pipe", "pipe", "pipe"],
  });
  electron.stderr.on("data", () => {});
  electron.stdout.on("data", () => {});
  const targets = () => fetch(`http://127.0.0.1:${CDP_PORT}/json/list`).then((r) => r.json()).catch(() => []);
  const target = await until(async () => (await targets()).find((t) => t.type === "page" && t.url.startsWith("file://")), 30000, "renderer target");
  const c = cdp(target.webSocketDebuggerUrl);
  await c.ready;
  await c.send("Runtime.enable");
  return c;
}

async function openAppTab(c) {
  // Settings ▸ Appearance, the way a person gets there: ⌘K, "Open settings".
  await key(c, "k", "KeyK", 75, 4);
  await until(() => evalIn(c, `!!document.querySelector('.palette input')`), 5000, "palette");
  await evalIn(c, `(() => { const input = document.querySelector('.palette input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, "Open settings");
    input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await until(() => evalIn(c, `[...document.querySelectorAll('.palette-list [role=option]')].some((o) => o.textContent.includes("Open settings"))`), 5000, "palette row");
  await evalIn(c, `[...document.querySelectorAll('.palette-list [role=option]')].find((o) => o.textContent.includes("Open settings"))?.click(); true`);
  await until(() => evalIn(c, `!!document.querySelector('.settings-app') || [...document.querySelectorAll('.page-rail button, .page-rail [role=tab], .page-rail label')].some((b) => ["App", "Appearance"].includes(b.textContent.trim()))`), 10000, "settings");
  await evalIn(c, `[...document.querySelectorAll('.page-rail button, .page-rail [role=tab], .page-rail label')].find((b) => ["App", "Appearance"].includes(b.textContent.trim()))?.click(); true`);
  await until(() => evalIn(c, `!!document.querySelector('.app-icon-grid')`), 10000, "app icon grid");
  // The grid is folded under Appearance ▸ More ▸ App icon.
  await evalIn(c, `document.querySelector('details[data-setting="app-icon"]').open = true`);
}

/** ⌘K, then the palette row with exactly this label. */
async function paletteRun(c, label) {
  await key(c, "k", "KeyK", 75, 4);
  await until(() => evalIn(c, `!!document.querySelector('.palette input')`), 5000, "palette");
  await evalIn(c, `(() => { const input = document.querySelector('.palette input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(label)});
    input.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
  await until(() => evalIn(c, `(() => { const hit = [...document.querySelectorAll('.palette-list [role=option]')]
    .find((o) => o.querySelector('.palette-label')?.textContent.trim() === ${JSON.stringify(label)});
    if (!hit) return null; hit.click(); return true; })()`), 5000, label);
}

/** The whole screen, Dock included; a CDP capture is the page alone. */
function shootScreen(name) {
  const file = path.join(shots, `${name}-screen.png`);
  execFileSync("screencapture", ["-x", file]);
  console.log(`  shot ${file}`);
}

const checked = (c) => evalIn(c, `document.querySelector('.app-icon-grid input:checked')?.value ?? null`);
const pick = (c, id) => evalIn(c, `document.querySelector('.app-icon-grid input[value=${JSON.stringify(id)}]').click(); true`);
const userData = () => path.join(scratch, "userData");
const read = (f) => { try { return fs.readFileSync(path.join(userData(), f)); } catch { return null; } };

async function main() {
  // LIVE_OUT also holds the CI log, so only a folder of the script's own is emptied.
  if (shots !== process.env.LIVE_OUT) fs.rmSync(shots, { recursive: true, force: true });
  fs.mkdirSync(shots, { recursive: true });
  for (const p of [CDP_PORT, SERVER_PORT]) if (!(await portFree(p))) throw new Error(`port ${p} is in use — refusing to run`);
  let c = await launch();
  await setupLiveSpace({ eval: (expr) => evalIn(c, expr) }, "Realm");
  // The first-run column stays in the sidebar until a reload, and Settings draws its sections there.
  await evalIn(c, "location.reload()").catch(() => {});
  await until(() => evalIn(c, `!!document.querySelector(".sb-list") && !document.querySelector(".onboarding")`).catch(() => false), 20000, "the ordinary sidebar");
  await c.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 860, deviceScaleFactor: 2, mobile: false });
  await openAppTab(c);

  check("a fresh install starts on the bundle's icon", (await checked(c)) === "default", await checked(c));
  const offered = await evalIn(c, `[...document.querySelectorAll('.app-icon-grid input')].map((i) => i.value)`);
  console.log(`  offered ${offered.join(" ")}`);

  for (const id of ["chalk", "ink", "aurora"]) check(`Settings offers ${id}`, offered.includes(id), offered);
  const alternates = ["chalk", "ink", "aurora"].filter((id) => offered.includes(id));
  for (const id of alternates) {
    await pick(c, id);
    await until(() => read("app-icon.json") && JSON.parse(read("app-icon.json").toString()).id === id, 5000, `${id} kept`).catch(() => {});
    const kept = read("app-icon.png"), keptId = JSON.parse(read("app-icon.json")?.toString() ?? "{}").id;
    const tile = fs.readFileSync(path.join(repoRoot, `apps/desktop/src/renderer/src/assets/app-icons/${id}.png`));
    check(`main keeps ${id} under its id`, keptId === id, keptId);
    check(`main keeps exactly ${id}'s picture`, kept !== null && Buffer.compare(kept, tile) === 0, kept?.length);
    if (onCi) { await sleep(1500); shootScreen(`dock-${id}`); }
  }

  // The picker, each icon selected, under the default themes and the owner's own.
  const looks = [["dark", null], ["light", null], ["dark", "Catppuccin"], ["light", "One"]];
  for (const [mode, palette] of looks) {
    await paletteRun(c, `Theme: ${mode === "dark" ? "Dark" : "Light"}`);
    if (palette) await paletteRun(c, `Palette: ${palette}`);
    await sleep(400);
    for (const id of ["default", ...alternates]) {
      await pick(c, id);
      await until(async () => (await checked(c)) === id, 5000, `${id} selected`);
      // scrollIntoView leaves the settings column where it was, so its scroller is moved by hand.
      await evalIn(c, `(() => { const grid = document.querySelector('.app-icon-grid'), r = grid.getBoundingClientRect();
        for (let p = grid.parentElement; p; p = p.parentElement) {
          if (!/auto|scroll/.test(getComputedStyle(p).overflowY) || p.scrollHeight <= p.clientHeight) continue;
          const top = p.getBoundingClientRect().top;
          p.scrollTop += r.top - top - (p.clientHeight - r.height) / 2;
          return p.className;
        }
        return null; })()`);
      await sleep(500);
      const name = `picker-${mode}-${palette?.toLowerCase() ?? "default"}-${id}`;
      const box = await boxOf(c, ".app-icon-grid");
      check(`${name}: the grid is inside the shot`, box !== null && box.w > 0 && box.h > 0 && box.x >= 0 && box.y >= 0 && box.x + box.w <= 1280 && box.y + box.h <= 860, box);
      await shot(c, name);
    }
  }

  await pick(c, "ocean");
  await until(() => read("app-icon.json") && JSON.parse(read("app-icon.json").toString()).id === "ocean", 5000, "ocean kept");
  const meta = JSON.parse(read("app-icon.json").toString());
  const png = read("app-icon.png");
  const asset = fs.readFileSync(path.join(repoRoot, "apps/desktop/src/renderer/src/assets/app-icons/ocean.png"));
  check("main keeps the chosen id", meta.id === "ocean", meta);
  check("main keeps exactly the tile's picture", png !== null && Buffer.compare(png, asset) === 0, png?.length);
  await evalIn(c, `document.querySelector('.app-icon-grid').scrollIntoView({ block: "center" }); true`);
  await sleep(300);
  await shoot(c, "picked-ocean");
  // Hold the app open so the real Dock can be captured by hand (`screencapture`); 0 by default.
  await sleep(Number(process.env.LIVE_HOLD_MS ?? 0));

  // Relaunch on the same userData: the choice must come back.
  c.close(); reapProcesses();
  await until(async () => (await portFree(CDP_PORT)) && (await portFree(SERVER_PORT)), 15000, "ports free");
  fs.writeFileSync(path.join(userData(), "app-icon.png"), fs.readFileSync(path.join(repoRoot, "apps/desktop/src/renderer/src/assets/app-icons/ink.png")));
  c = await launch();
  await until(() => evalIn(c, `!!document.querySelector("textarea") && !document.querySelector(".onboarding")`), 30000, "the window after a relaunch");
  await openAppTab(c);
  await until(async () => (await checked(c)) === "ocean", 5000, "relaunch restores the pick").catch(() => {});
  check("the choice survives a relaunch", (await checked(c)) === "ocean", await checked(c));

  check("launch replaces old artwork for the saved colour", read("app-icon.png")?.equals(asset));
  await pick(c, "default");
  await until(() => read("app-icon.json") === null, 5000, "forget").catch(() => {});
  check("choosing the default forgets the saved icon", read("app-icon.json") === null && read("app-icon.png") === null);
  c.close();
}

function reapProcesses() {
  electron?.kill();
  for (const port of [SERVER_PORT, CDP_PORT]) reapPort(port);
}

function reap() {
  reapProcesses();
  fs.rmSync(scratch, { recursive: true, force: true });
}

main()
  .catch((e) => {
    console.log("FAIL", e.message);
    process.exitCode = 1;
    if (onCi) try { shootScreen("failure"); } catch { /* no screen to capture */ }
  })
  .finally(reap);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { reap(); process.exit(1); });
