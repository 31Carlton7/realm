/**
 * Live check: what a page in the app in front sees while the quick chat panel opens over it from a
 * key and is typed into (run with: node apps/desktop/scripts/quick-chat-panel-swallow-keys-live.mjs;
 * `pnpm build` first). The BUILT app on a scratch home, quiet, with the scripted agent.
 *
 * The app in front is quick-chat-panel/standin.cjs: a hushed Electron window whose page logs every
 * keydown, keyup, input, focus, blur and visibilitychange. For each key that opens the panel, with
 * "Typing goes to the open assistant" on and then off, it presses the key as a keyboard would, types
 * "hi", and reads what the page and the panel's page heard.
 *
 * How each key is pressed, and why it is safe while someone uses the Mac:
 *   - The app is given a stand-in key helper with no tap. The script tells it to print the line the
 *     real helper prints for a chord or a double-tap, so main, the assistant's keys and the panel run
 *     as they do for a person. The real helper's decisions (a chord's key down and up are kept from
 *     every app, a modifier change never is) are realm-keys.test.ts's `realmkeys decide` cases.
 *   - What the real helper passes on, the modifier going down and up (Fn, or Command four times for a
 *     double-tap), and the typing are posted by quick-chat-panel/guard-keys.swift. Its tap removes any
 *     of its events addressed to a process this check did not start, and proves it does on a canary
 *     before posting anything. Modifiers are posted past the session taps, so an installed Realm's
 *     key helper never sees them; typing is plain letters with no modifier.
 *   - Before each key the stand-in must be the front app, or the check stops.
 *   - The stand-in is made the front app for a few seconds in all, so the check waits until the Mac
 *     has been idle for five minutes (lib/live-app.mjs's away gate) unless REALM_LIVE_SEEN_OK says why.
 *
 * Listen is not pressed: on a page whose first-run sheet was accepted it starts capturing audio. It
 * opens the panel through the same call as Show and Answer (assistant-keys.test.ts).
 * The panel's own chord (Electron's globalShortcut) is not pressed either: a posted event does not set
 * off a system hot key, so only a person's press could measure it.
 *
 * Writes rows.json and rows.txt to LIVE_OUT_DIR.
 */
import { execFileSync, spawn } from "node:child_process";
import { randomInt } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { awayGate, cdp, desktopRoot, launchLiveApp, sleep, spawnLiveElectron, until } from "./lib/live-app.mjs";
import { noCalendar } from "./quick-chat-panel/no-calendar.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/quick-chat-panel-swallow-keys");
const SOURCES = path.join(desktopRoot, "scripts/quick-chat-panel");
const js = (v) => JSON.stringify(v);
const tag = randomInt(1 << 20, 2 ** 31);
/** packages/contracts' KEYS_ASSISTANT_TAKES_TYPING_KEY and MEETING_CONSENT_KEY. */
const TAKES_TYPING_KEY = "keys.assistantTakesTyping";
const CONSENT_KEY = "meetings.assistantConsentAt";
const KEY = { h: 4, i: 34, fn: 63, leftCommand: 55, r: 15, g: 5 };
const FLAGS = { none: 0x100, fn: 0x800100, leftCommand: 0x100108 };

fs.mkdirSync(OUT_DIR, { recursive: true });
awayGate("the stand-in page is made the front app to hear what the panel's keys send it");
const tools = fs.mkdtempSync(path.join(os.tmpdir(), "realm-swallow-keys-tools-"));
const scratchHome = fs.mkdtempSync(path.join(os.tmpdir(), "realm-swallow-keys-home-"));
for (const tool of ["front", "guard-keys"]) execFileSync("swiftc", ["-O", "-o", path.join(tools, tool), path.join(SOURCES, `${tool}.swift`)], { stdio: ["ignore", "ignore", "inherit"] });
const front = () => JSON.parse(execFileSync(path.join(tools, "front"), ["state"], { encoding: "utf8" }));

/** The app's key helper: no tap. It keeps main's config lines and prints whatever the script appends to `say`. */
const helper = path.join(tools, "realmkeys-stand-in.cjs");
fs.writeFileSync(helper, `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const say = path.join(__dirname, "say");
fs.writeFileSync(say, "");
let input = "";
process.stdin.on("data", (d) => { input += d; for (let nl = input.indexOf("\\n"); nl !== -1; nl = input.indexOf("\\n")) { fs.appendFileSync(path.join(__dirname, "configs"), input.slice(0, nl) + "\\n"); input = input.slice(nl + 1); } });
process.stdin.on("end", () => process.exit(0));
console.log(JSON.stringify({ ready: true, active: true }));
let said = 0;
setInterval(() => { const all = fs.readFileSync(say, "utf8"); if (all.length > said) { process.stdout.write(all.slice(said)); said = all.length; } }, 20);
`, { mode: 0o755 });
const helperSays = (line) => fs.appendFileSync(path.join(tools, "say"), `${js(line)}\n`);
const lastConfig = () => {
  const file = path.join(tools, "configs");
  const all = fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean) : [];
  return all.length ? JSON.parse(all.at(-1)) : null;
};

const calendar = noCalendar();
const env = {
  ...calendar.env, HOME: scratchHome, REALM_LAYA_VENV: path.join(scratchHome, "laya-venv"), REALM_LAYA_HF_HOME: path.join(scratchHome, "laya-hf"),
  REALM_KEYS_BIN: helper, REALM_FAKE_STANDS_IN: "claude,codex", REALM_HTML_MENUS: "1", REALM_QUIET_REAL_KEY: "1",
};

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

/** A child that answers one JSON line per line it is sent. */
function lines(child) {
  const it = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const next = async () => JSON.parse((await it.next()).value);
  return { next, tell: async (cmd) => { child.stdin.write(`${typeof cmd === "string" ? cmd : js(cmd)}\n`); return next(); } };
}

const rows = [];
const row = (name, value, ok) => {
  if (ok === false) process.exitCode = 1;
  rows.push({ name, value, ok });
  console.log(`${ok === undefined ? "    " : ok ? "PASS" : "FAIL"} ${name}  ${js(value)}`);
};

let seedScratch = null;
let app = null, api = null, standin = null, guard = null, panelPage = null, before = null;
try {
  // First launch: accept the assistant's first-run sheet, which main reads at its next connect.
  const first = await launchLiveApp({ name: "swallow-keys-seed", keep: true, env });
  const seedApi = rpc(first.ports.server, await daemonToken(first.home));
  await seedApi.ready;
  await seedApi.call("settings.set", { key: CONSENT_KEY, value: Date.now() });
  seedApi.close();
  const seededHome = first.home;
  seedScratch = first.scratch;
  await first.stop();

  app = await launchLiveApp({ name: "swallow-keys", inspect: true, env: { ...env, REALM_HOME: seededHome } });
  api = rpc(app.ports.server, await daemonToken(seededHome));
  await api.ready;
  const profile = (await api.call("profiles.list", {}))[0];
  const space = await api.call("spaces.create", { profileId: profile.id, name: "Keys check" });
  await api.call("settings.set", { key: "ui.activeSpaceId", value: space.id });
  const config = await until(async () => (lastConfig()?.chords?.includes(KEY.r) ? lastConfig() : null), 20_000, "main to register the assistant's chords");
  row("main registered the assistant's chords with the helper", { hold: config.hold, chords: config.chords, doubleTap: config.doubleTap }, true);

  const main = (body) => app.main.eval(`(() => { const { BrowserWindow } = require("electron");
    const real = Object.getPrototypeOf(BrowserWindow.prototype);
    const panel = BrowserWindow.getAllWindows().find((w) => !w.isResizable());
    ${body} })()`);
  const panelState = () => main(`return panel ? { visible: panel.isVisible(), key: real.isFocused.call(panel) } : null;`);
  const panelVisible = async () => (await panelState())?.visible === true;
  const attachPanel = async () => {
    if (panelPage) return;
    panelPage = await until(async () => {
      for (const t of (await app.targets()).filter((x) => x.type === "page")) {
        const c = await cdp(t.webSocketDebuggerUrl);
        if (await c.eval(`window.realm?.surface === "quick-chat"`).catch(() => false)) return c;
        c.close();
      }
      return null;
    }, 20_000, "the panel's page");
    await panelPage.eval(`(() => { window.__log = []; for (const t of ["keydown", "keyup"]) window.addEventListener(t, (e) => window.__log.push(t + " " + e.key), true); return true; })()`);
  };
  const panelLog = async () => (panelPage ? panelPage.eval(`window.__log.splice(0)`) : []);

  const child = spawnLiveElectron([path.join(SOURCES, "standin.cjs")], {
    frontApp: "the page in front has to be really key to be told anything",
    env: { ...process.env, STANDIN_USER_DATA: path.join(tools, "standin") }, stdio: ["pipe", "pipe", "ignore"],
  });
  standin = lines(child);
  const s = await standin.next();

  const guardChild = spawn(path.join(tools, "guard-keys"), [String(tag)], { stdio: ["pipe", "pipe", "inherit"] });
  guard = lines(guardChild);
  const ready = await guard.next();
  if (!ready.ready) throw new Error(`the guard did not start: ${js(ready)}`);
  await guard.tell(`allow ${s.pid} ${app.electron.pid}`);
  row("guard: tagged events may reach only the stand-in and this check's Realm", { standin: s.pid, realm: app.electron.pid }, true);

  before = front();
  /** Every key goes through here: the stand-in must still be in front, or nothing is posted. */
  const mustBeFront = () => {
    const f = front().front;
    if (f?.pid !== s.pid) throw new Error(`stopped before a key: the front app is ${f?.bundle} (${f?.pid}), not the stand-in`);
  };
  const post = async (cmd) => { mustBeFront(); return guard.tell(cmd); };
  const type = async () => { await post(`key ${KEY.h}`); await post(`key ${KEY.i}`); };

  /** One key that opens the panel, then "hi": what the page in front and the panel's page heard. */
  async function scenario(name, press) {
    await standin.tell({ do: "activate", wait: 400 });
    await standin.tell({ do: "noop", wait: 50 });
    await panelLog();
    await guard.tell("report");
    await press();
    await until(panelVisible, 15_000, "the panel to open");
    await attachPanel();
    await sleep(250);
    const shown = await panelState();
    await type();
    const page = await standin.tell({ do: "noop", wait: 300 });
    const panelHeard = await panelLog();
    const delivered = await guard.tell("report");
    const frontNow = front().front;
    // Put away through the page's own call, the one Escape makes.
    await panelPage.eval(`window.realm.quickChatPanel.hide(), true`);
    await until(async () => !(await panelVisible()), 10_000, "the panel to close");
    const after = await standin.tell({ do: "noop", wait: 300 });
    return { name, panelKey: shown.key, frontApp: frontNow?.pid === s.pid ? "stand-in" : frontNow?.bundle, page: page.page.log, pageAfterClose: after.page.log, panel: panelHeard, removedByGuard: delivered.removed };
  }

  const chord = (code) => async () => {
    await post(`flags ${KEY.fn} ${FLAGS.fn}`);
    helperSays({ t: "chord", code });
    await until(panelVisible, 15_000, "the panel to open");
    await sleep(120);
    await post(`flags ${KEY.fn} ${FLAGS.none}`);
  };
  const doubleTap = async () => {
    for (let i = 0; i < 2; i++) {
      await post(`flags ${KEY.leftCommand} ${FLAGS.leftCommand}`);
      await sleep(60);
      await post(`flags ${KEY.leftCommand} ${FLAGS.none}`);
      await sleep(120);
    }
    helperSays({ t: "doubleTap" });
  };

  // The control: with the panel shut, "hi" reaches the page in front.
  await standin.tell({ do: "activate", wait: 400 });
  await standin.tell({ do: "noop", wait: 50 });
  await type();
  const control = await standin.tell({ do: "noop", wait: 300 });
  row("control: with the panel shut, typing reaches the page in front", control.page.log, control.page.log.includes("input h") && control.page.log.includes("input i"));

  const results = [];
  for (const on of [true, false]) {
    await api.call("settings.set", { key: TAKES_TYPING_KEY, value: on });
    await app.page.eval(`window.realm.keys.setAssistantTyping(${on})`);
    for (const [name, press] of [["Show (Fn R)", chord(KEY.r)], ["Answer (Fn G)", chord(KEY.g)], ["Quick chat (double-tap Left Command)", doubleTap]]) {
      const r = { setting: on ? "on" : "off", ...(await scenario(name, press)) };
      results.push(r);
      const heardTyping = r.page.some((l) => l.startsWith("input") || l === "keydown h" || l === "keydown i");
      row(`${r.setting} · ${name}`, r, undefined);
      if (on || name.startsWith("Quick chat")) {
        row(`${r.setting} · ${name}: the page in front heard none of the typing, and no blur or visibility change`,
          r.page, !heardTyping && !r.page.some((l) => l === "blur" || l.startsWith("visibility")) && r.panel.includes("keydown h"));
      } else {
        row(`${r.setting} · ${name}: the typing went to the page in front, as before`, r.page, heardTyping);
      }
    }
  }
  fs.writeFileSync(path.join(OUT_DIR, "results.json"), `${js(results)}\n`);

  // The control for blur: when the front app really changes, the same page is told.
  execFileSync(path.join(tools, "front"), ["activate", String(before.front.pid)]);
  const left = await standin.tell({ do: "noop", wait: 500 });
  row("control: the page is told blur when the front app really changes", left.page.log, left.page.log.includes("blur"));
} catch (e) {
  row("the check stopped", String(e?.message ?? e), false);
} finally {
  await guard?.tell("report").catch(() => {});
  guard = null;
  await standin?.tell({ do: "quit" }).catch(() => {});
  if (before?.front?.pid && front().front?.pid !== before.front.pid) execFileSync(path.join(tools, "front"), ["activate", String(before.front.pid)]);
  panelPage?.close();
  api?.close();
  await app?.stop();
  calendar.remove();
  if (seedScratch) fs.rmSync(seedScratch, { recursive: true, force: true });
  fs.writeFileSync(path.join(OUT_DIR, "rows.json"), `${js(rows)}\n`);
  fs.writeFileSync(path.join(OUT_DIR, "rows.txt"), rows.map((r) => `${r.ok === undefined ? "    " : r.ok ? "PASS" : "FAIL"} ${r.name}  ${js(r.value)}`).join("\n") + "\n");
  fs.rmSync(tools, { recursive: true, force: true });
  fs.rmSync(scratchHome, { recursive: true, force: true });
  process.exit();
}
