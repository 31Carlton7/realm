/**
 * Live check: Right Control R opens the meeting assistant on a home whose assistant has never been
 * started (run with: node apps/desktop/scripts/assistant-hotkey-live.mjs; `pnpm build` first). The
 * BUILT app on a scratch home, quiet and behind, with the scripted agent.
 *
 * The key helper is a stand-in with no tap: it logs how main started it and what main told it, and
 * prints the chord line the real helper prints for a press of R with the held key down. Everything
 * after that line (main's chord table, the assistant's keys, the panel's show and the page turning to
 * the assistant) runs as it does for a person. The real helper's reading of Right Control R is
 * `realmkeys decide` in realm-keys.test.ts.
 *
 * REALM_HOME, REALM_PORT and REALM_DEVTOOLS_PORT are used when set and free; a port someone else
 * holds is swapped for a free one, so the run never reaps a port it did not take.
 *
 * Writes rows.json and rows.txt to LIVE_OUT_DIR.
 */
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { daemonToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/assistant-hotkey");
const js = (v) => JSON.stringify(v);
/** packages/contracts' KEYS_HOLD_KEY and MEETING_CONSENT_KEY, and realm-keys.ts's code for R. */
const HOLD_KEY = "keys.assistantHold";
const CONSENT_KEY = "meetings.assistantConsentAt";
const R = 15;

const realHome = path.join(os.homedir(), "Realm");
if (process.env.REALM_HOME && path.resolve(process.env.REALM_HOME) === realHome) throw new Error("REALM_HOME is the real ~/Realm; give a scratch one");

const portFree = (port) => new Promise((resolve) => {
  const s = net.createServer();
  s.once("error", () => resolve(false));
  s.listen(port, "127.0.0.1", () => s.close(() => resolve(true)));
});
const ports = {};
for (const name of ["REALM_PORT", "REALM_DEVTOOLS_PORT"]) {
  const wanted = process.env[name];
  if (wanted && (await portFree(Number(wanted)))) ports[name] = wanted;
  else if (wanted) console.log(`     ${name}=${wanted} is held by someone else; using a free port`);
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const tools = fs.mkdtempSync(path.join(os.tmpdir(), "realm-assistant-hotkey-tools-"));
const helper = path.join(tools, "realmkeys-stand-in.cjs");
fs.writeFileSync(helper, `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const say = path.join(__dirname, "say");
fs.writeFileSync(say, "");
fs.appendFileSync(path.join(__dirname, "log"), JSON.stringify({ argv: process.argv.slice(2) }) + "\\n");
let input = "";
process.stdin.on("data", (d) => { input += d; for (let nl = input.indexOf("\\n"); nl !== -1; nl = input.indexOf("\\n")) { fs.appendFileSync(path.join(__dirname, "log"), JSON.stringify({ config: JSON.parse(input.slice(0, nl)) }) + "\\n"); input = input.slice(nl + 1); } });
process.stdin.on("end", () => process.exit(0));
console.log(JSON.stringify({ ready: true, active: true }));
let said = 0;
setInterval(() => { const all = fs.readFileSync(say, "utf8"); if (all.length > said) { process.stdout.write(all.slice(said)); said = all.length; } }, 20);
`, { mode: 0o755 });
const helperSays = (line) => fs.appendFileSync(path.join(tools, "say"), `${js(line)}\n`);
const helperLog = () => {
  const file = path.join(tools, "log");
  return fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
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

const rows = [];
const row = (name, value, ok) => {
  if (ok === false) process.exitCode = 1;
  rows.push({ name, value, ok });
  console.log(`${ok === undefined ? "    " : ok ? "PASS" : "FAIL"} ${name}  ${js(value)}`);
};

let app = null, api = null;
try {
  app = await launchLiveApp({
    name: "assistant-hotkey", inspect: true,
    env: { ...ports, ...(process.env.REALM_HOME ? { REALM_HOME: process.env.REALM_HOME } : {}), REALM_KEYS_BIN: helper, REALM_FAKE_STANDS_IN: "claude,codex",
      REALM_LAYA_VENV: path.join(tools, "laya-venv"), REALM_LAYA_HF_HOME: path.join(tools, "laya-hf") },
  });
  const home = process.env.REALM_HOME ?? app.home;
  api = rpc(app.ports.server, await daemonToken(home));
  await api.ready;
  const profile = (await api.call("profiles.list", {}))[0];
  const space = await api.call("spaces.create", { profileId: profile.id, name: "Hotkey check" });
  await api.call("settings.set", { key: "ui.activeSpaceId", value: space.id });
  await api.call("settings.set", { key: HOLD_KEY, value: "rightControl" });
  await app.page.eval(`window.realm.keys.setHold("rightControl")`);

  const consent = (await api.call("settings.get", { key: CONSENT_KEY })).value ?? null;
  row("the assistant has never been started: its first-run sheet was never accepted", { consent }, consent === null);

  const registered = await until(async () => {
    const log = helperLog();
    const config = log.filter((e) => e.config).at(-1)?.config;
    const swallows = log.some((e) => e.argv?.includes("--swallow"));
    return config?.hold === "rightControl" && config.chords.includes(R) && swallows ? { hold: config.hold, chords: config.chords, swallows } : null;
  }, 20_000, "main to register R on Right Control with a helper able to swallow").catch(() => null);
  row("main registered R on Right Control, with the helper able to keep it from the app in front", registered, registered !== null);
  if (!registered) throw new Error("no chord to press");

  const main = (body) => app.main.eval(`(() => { const { BrowserWindow, screen } = require("electron");
    const panel = BrowserWindow.getAllWindows().find((w) => !w.isResizable());
    ${body} })()`);
  const panelState = () => main(`if (!panel) return null;
    const b = panel.getBounds();
    const onDisplay = screen.getAllDisplays().some((d) => b.x >= d.bounds.x && b.y >= d.bounds.y && b.x + b.width <= d.bounds.x + d.bounds.width && b.y + b.height <= d.bounds.y + d.bounds.height);
    return { visible: panel.isVisible(), onTop: panel.isAlwaysOnTop(), key: panel.isFocused(), keyboard: panel.webContents.isFocused(),
      hiddenFromSharing: panel.isContentProtected(), bounds: b, onDisplay };`);
  await until(async () => (await panelState()) !== null, 20_000, "the panel made ahead of the first press");

  helperSays({ t: "chord", code: R });
  const opened = await until(async () => { const s = await panelState(); return s?.visible && s.bounds.width === 472 ? s : null; }, 15_000, "Right Control R to open the assistant").catch(() => panelState());
  row("Right Control R: the panel is shown, ordered in above other windows, and on a display", opened,
    opened?.visible === true && opened.onTop === true && opened.onDisplay === true);
  row("the panel is hidden from screen sharing", opened?.hiddenFromSharing, opened?.hiddenFromSharing === true);
  row("the panel holds the keyboard, so typing does not reach the app in front", { key: opened?.key, keyboard: opened?.keyboard },
    opened?.key === true && opened.keyboard === true);
  const pageShows = await main(`return panel.webContents.executeJavaScript('document.documentElement.hasAttribute("data-assistant")');`);
  row("the panel shows the assistant, at its 472 pt width, hung from the top", { assistant: pageShows, bounds: opened?.bounds },
    pageShows === true && opened?.bounds.width === 472 && opened.bounds.height >= 56);

  await sleep(300);
  helperSays({ t: "chord", code: R });
  const closed = await until(async () => { const s = await panelState(); return s && !s.visible ? s : null; }, 10_000, "a second press to put it away").catch(() => panelState());
  row("a second Right Control R puts the assistant away", { visible: closed?.visible }, closed?.visible === false);
} catch (e) {
  row("the check stopped", String(e?.message ?? e), false);
} finally {
  api?.close();
  await app?.stop();
  if (process.env.REALM_HOME) await stopDaemons(process.env.REALM_HOME);
  fs.writeFileSync(path.join(OUT_DIR, "rows.json"), `${js(rows)}\n`);
  fs.writeFileSync(path.join(OUT_DIR, "rows.txt"), rows.map((r) => `${r.ok === undefined ? "    " : r.ok ? "PASS" : "FAIL"} ${r.name}  ${js(r.value)}`).join("\n") + "\n");
  fs.rmSync(tools, { recursive: true, force: true });
  process.exit();
}
