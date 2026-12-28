/**
 * Live check for a computer whose host key changed
 * (run with: pnpm build && node apps/desktop/scripts/host-key-live.mjs; Linux CI, where Docker is).
 *
 * The BUILT app, quiet, on a scratch REALM_HOME and a scratch HOME, against an sshd container on
 * 127.0.0.1:2222 built as add-computer-live.mjs builds it. The computer is added with a stand-in host
 * key that is not the container's, as if the container had been rebuilt since Realm trusted it, so
 * Connect refuses it for its identity. Linux has no Keychain to make Realm's own key in, so once the
 * new key is trusted setup gets past Connect and stops at Add Realm's key.
 *
 *   refused    the row in Settings ▸ Devices says its host key changed, with Check the new key.
 *   shown      Check the new key: the key Realm trusted and the one the container offers, whole.
 *   cancelled  Return does not trust it, Cancel closes the window, and the computer is still refused.
 *   again      trusting keys the computer does not offer is refused as "The key changed again".
 *   trusted    Trust this key: Connect logs in, and the log has both fingerprints.
 *
 * Every capture is taken dark and light, in Realm's own theme and in Rosé Pine, and in Atomize (an imported theme) and One. PNGs go to LIVE_OUT_DIR.
 */
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/host-key");
fs.mkdirSync(OUT_DIR, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const SSHD_PORT = 2222;
const CONTAINER = "realm-host-key-sshd";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-host-key-"));
const home = path.join(scratch, "home");
const sshDir = path.join(home, ".ssh");
const keys = path.join(scratch, "keys");
fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(keys, { recursive: true, mode: 0o755 });

const fingerprint = (line) => `SHA256:${createHash("sha256").update(Buffer.from(line.trim().split(/\s+/)[1], "base64")).digest("base64").replace(/=+$/, "")}`;

function startSshd() {
  execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "you@stub", "-f", path.join(sshDir, "id_lab")]);
  fs.copyFileSync(path.join(sshDir, "id_lab.pub"), path.join(keys, "authorized_keys"));
  fs.chmodSync(path.join(keys, "authorized_keys"), 0o644);
  execFileSync("docker", ["build", "-t", CONTAINER, "-"], { input: [
    "FROM debian:12-slim",
    "RUN apt-get update && apt-get install -y --no-install-recommends openssh-server \\",
    "  && rm -rf /var/lib/apt/lists/* \\",
    "  && useradd -m -s /bin/sh realm && usermod -p '*' realm \\",
    "  && mkdir -p /run/sshd && ssh-keygen -A \\",
    "  && printf 'AuthorizedKeysFile /keys/authorized_keys .ssh/authorized_keys\\nStrictModes no\\nPasswordAuthentication no\\n' > /etc/ssh/sshd_config.d/realm.conf \\",
    "  && printf '#!/bin/sh\\nexit 0\\n' > /usr/local/bin/systemctl && chmod +x /usr/local/bin/systemctl",
    'CMD ["/usr/sbin/sshd", "-D", "-e"]',
  ].join("\n"), stdio: ["pipe", "inherit", "inherit"] });
  execFileSync("docker", ["run", "-d", "--name", CONTAINER, "-p", `127.0.0.1:${SSHD_PORT}:22`, "-v", `${keys}:/keys:ro`, CONTAINER], { stdio: "ignore" });
  for (let i = 0; i < 30; i++) {
    try {
      const scan = execFileSync("/usr/bin/ssh-keyscan", ["-p", String(SSHD_PORT), "-t", "ed25519", "127.0.0.1"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      const line = scan.split("\n").find((l) => l.includes("ssh-ed25519"));
      if (line) return line.split(" ").slice(1).join(" ");
    } catch {}
    execFileSync("sleep", ["1"]);
  }
  throw new Error("the sshd container never answered");
}

const offeredKey = startSshd();
execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "before-rebuild", "-f", path.join(scratch, "old_host_key")]);
const oldKey = fs.readFileSync(path.join(scratch, "old_host_key.pub"), "utf8").trim();
// ssh expands ~ to the passwd home, not this scratch one, so the key is named.
fs.writeFileSync(path.join(sshDir, "config"), ["Host *", `  IdentityFile ${path.join(sshDir, "id_lab")}`, "  IdentitiesOnly yes", ""].join("\n"), { mode: 0o600 });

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
const watchdog = setTimeout(() => { console.error("FAIL watchdog: six minutes"); void teardown().finally(() => process.exit(9)); }, 360_000);

async function teardown() {
  clearTimeout(watchdog);
  api?.close();
  await app?.stop().catch(() => {});
  web.kill();
  try { execFileSync("docker", ["rm", "-f", CONTAINER], { stdio: "ignore" }); } catch {}
  fs.rmSync(scratch, { recursive: true, force: true });
}

const HELPERS = `globalThis.__live = { box: (n) => { const b = n.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; } }; void 0`;
const evalIn = (expr) => app.page.eval(`${HELPERS};\n${expr}`);
const dialog = (name) => `document.querySelector('[role="dialog"][aria-label=${js(name)}]')`;
const dialogText = (name) => evalIn(`${dialog(name)}?.textContent ?? ""`);
const row = (name) => `document.querySelector('ul[aria-label="Computers"] li[aria-label=${js(name)}]')`;
const button = (label, within = "document") => `[...(${within}).querySelectorAll('button')].find((b) => b.textContent.trim() === ${js(label)} || b.getAttribute('aria-label') === ${js(label)})`;

async function press(find) {
  const b = await evalIn(`(() => { const n = ${find}; if (!n) return null; n.scrollIntoView({ block: 'center' }); return __live.box(n); })()`);
  if (!b) throw new Error(`nothing to press: ${find}`);
  const at = { x: b.x + b.w / 2, y: b.y + b.h / 2, button: "left", clickCount: 1 };
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await app.page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
}

const FACES = [["realm", "dark"], ["realm", "light"], ["rosepine", "dark"], ["rosepine", "light"], ["atomize-color-theme", "dark"], ["one", "light"]];
const ATOMIZE = {
  id: "atomize-color-theme", label: "Atomize", mode: "dark",
  seed: { bg: "#282c34", ink: "#abb2bf", accent: "#6494ed", green: "#43d08a", orange: "#e0c285", red: "#ff6347",
    syntax: { comment: "#5c6370", keyword: "#c678dd", string: "#98c379", number: "#d19a66", title: "#61afef", type: "#e5c07b", attr: "#e06c75" } },
  source: { file: "Atomize-color-theme.json", derived: [] },
};

/** The advice under the keys: how far its text starts from the list's edge, and its contrast on the window.
 *  `plain` is the same line as an ordinary quiet one, which the check must be able to tell apart. */
const ADVICE = `(() => {
  const p = document.querySelector('.cc-advice'), keys = document.querySelector('.cc-keys');
  const ctx = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d', { willReadFrequently: true });
  const grounds = []; for (let n = p; n; n = n.parentElement) grounds.unshift(getComputedStyle(n).backgroundColor);
  const lum = (colours) => { ctx.clearRect(0, 0, 1, 1); for (const c of colours) { ctx.fillStyle = c; ctx.fillRect(0, 0, 1, 1); }
    const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const measure = () => {
    const [hi, lo] = [lum(grounds), lum([...grounds, getComputedStyle(p).color])].sort((a, b) => b - a);
    const text = document.createRange(); text.selectNodeContents(p);
    return { off: Math.round((text.getBoundingClientRect().left - keys.getBoundingClientRect().left) * 10) / 10, contrast: Math.round((hi + 0.05) / (lo + 0.05) * 100) / 100 };
  };
  const now = measure(); p.classList.remove('cc-advice'); const plain = measure(); p.classList.add('cc-advice');
  return { now, plain };
})()`;

/** `find`'s box, in each face, and what `measure` reads there. */
async function shots(tag, find, measure = null) {
  const read = {};
  for (const [theme, mode] of FACES) {
    await api.call("settings.set", { key: `ui.themeName.${mode}`, value: theme });
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => evalIn(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    await sleep(400);
    const b = await evalIn(`__live.box(${find})`);
    const r = await app.page.send("Page.captureScreenshot", { format: "png", clip: { x: Math.max(0, b.x - 24), y: Math.max(0, b.y - 24), width: b.w + 48, height: b.h + 48, scale: 2 } });
    const file = path.join(OUT_DIR, `${tag}-${theme}-${mode}.png`);
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    console.log(`SCREENSHOT ${file}`);
    if (measure) read[`${theme} ${mode}`] = await evalIn(measure);
  }
  return read;
}

async function openDevices() {
  const tab = `document.querySelector('input[name="settings-page-tab"][value="devices"]')`;
  if (!(await evalIn(`!!${tab}`))) await app.main.eval(`require("electron").BrowserWindow.getAllWindows().find((w) => w.isResizable()).webContents.send("app:command", "settings.open")`);
  await until(() => evalIn(`!!${tab}`), 10_000, "Settings");
  await evalIn(`${tab}.click(), true`);
}

async function main() {
  app = await launchLiveApp({
    name: "host-key", inspect: true, rendererUrl, timeoutMs: 60_000,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
    env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), SHELL: "/usr/bin/false", SSH_AUTH_SOCK: "", REALM_LIVE_SCRATCH: "1", REALM_HTML_MENUS: "1" },
  });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  fs.mkdirSync(path.join(app.home, "themes"), { recursive: true });
  fs.writeFileSync(path.join(app.home, "themes", "atomize-color-theme.json"), JSON.stringify(ATOMIZE, null, 2));
  const profile = (await api.call("profiles.list", {}))[0];
  const space = await api.call("spaces.create", { profileId: profile.id, name: "Host key check" });
  await api.call("settings.set", { key: "ui.activeSpaceId", value: space.id });
  await until(() => app.main.eval(`require("electron").BrowserWindow.getAllWindows().some((w) => w.isResizable() && !w.webContents.isLoading())`), 30_000, "the window's first load");
  await app.page.send("Page.reload");
  await until(() => evalIn(`document.readyState === "complete" && document.body.innerText.includes("Host key check")`), 30_000, "the window on its space");
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 2, mobile: false });
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await evalIn(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive'); hold();
    new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] });
    const banner = () => document.getElementById('live-scratch-banner')?.remove(); banner(); new MutationObserver(banner).observe(document.body, { childList: true }); return true; })()`);

  // Added with the key it had before it was rebuilt, so Connect meets a different one.
  const added = await api.call("computers.add", { name: "lab", spaceId: null, ssh: { host: "127.0.0.1", port: SSHD_PORT, user: "realm" }, hostKeys: [oldKey] });
  const hostId = added.hostId;
  let setup = null;
  await until(async () => (setup = await api.call("computers.setup.get", { id: hostId })).state === "failed", 60_000, "Connect to refuse it");
  const connect = setup.steps.find((s) => s.step === "connect");
  check("Connect refuses a computer whose host key changed, and its hint names Check the new key", /identity changed/.test(connect?.error ?? "") && /Check the new key in Edit/.test(connect?.fix ?? ""), connect);
  const knownFile = path.join(app.home, "ssh", "known_hosts");
  const pinnedBefore = fs.readFileSync(knownFile, "utf8");

  await openDevices();
  await until(() => evalIn(`${row("lab")}?.textContent.includes("Its host key changed") ?? false`), 15_000, "the row saying its key changed");
  check("the row offers Check the new key, not Retry setup", await evalIn(`!!${button("Check the new key", row("lab"))} && !${button("Retry setup", row("lab"))}`));
  await shots("1-refused", row("lab"));

  await press(button("Check the new key", row("lab")));
  await until(async () => (await dialogText("Check the new key")).includes(fingerprint(offeredKey)), 30_000, "the offered key");
  const shown = await dialogText("Check the new key");
  check("the window shows the trusted key and the offered one, whole", shown.includes(fingerprint(oldKey)) && shown.includes(fingerprint(offeredKey)), shown);
  check("it says a changed key can mean a rebuild or something else at the address", /rebuilt or reinstalled, or something else may be answering at its address/.test(shown));
  check("Trust this key is not the default, carries data-no-agent and does not hold focus",
    await evalIn(`(() => { const b = ${button("Trust this key", dialog("Check the new key"))}; return !b.classList.contains("primary") && b.hasAttribute("data-no-agent") && document.activeElement !== b; })()`));
  const lines = await evalIn(`[...${dialog("Check the new key")}.querySelectorAll(".cc-keyrow code")].map((c) => { const r = document.createRange(); r.selectNodeContents(c); return new Set([...r.getClientRects()].map((b) => Math.round(b.top))).size; })`);
  check("each fingerprint is on one line", lines.length > 0 && lines.every((n) => n === 1), lines);
  const advice = await shots("2-shown", dialog("Check the new key"), ADVICE);
  const reads = Object.values(advice);
  check("the advice starts on the list's edge and reads at 4.5:1 or more in every theme", reads.length === FACES.length && reads.every((a) => a.now.off === 0 && a.now.contrast >= 4.5), advice);

  for (const type of ["keyDown", "keyUp"]) await app.page.send("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await sleep(1_000);
  check("Return trusts nothing", fs.readFileSync(knownFile, "utf8") === pinnedBefore);
  if (await evalIn(`!!${dialog("Check the new key")}`)) await press(button("Cancel", dialog("Check the new key")));
  await until(() => evalIn(`!document.querySelector('.cc-sheet')`), 5_000, "the window closed");
  const afterCancel = await api.call("computers.state", { id: hostId, ask: false });
  check("Cancel changes nothing: the pins are as they were and the computer is still refused", fs.readFileSync(knownFile, "utf8") === pinnedBefore && afterCancel.identityChanged === true, afterCancel.identityChanged);
  await shots("3-cancelled", row("lab"));

  const again = await api.call("computers.hostKey.trust", { id: hostId, keys: [oldKey] }).catch((e) => e);
  check("keys the computer does not offer are refused as a key that changed again, and nothing is pinned",
    again instanceof Error && /The key changed again/.test(again.message) && fs.readFileSync(knownFile, "utf8") === pinnedBefore, again.message);

  await press(button("Check the new key", row("lab")));
  await until(async () => (await dialogText("Check the new key")).includes(fingerprint(offeredKey)), 30_000, "the offered key again");
  await press(button("Trust this key", dialog("Check the new key")));
  await until(() => evalIn(`!document.querySelector('.cc-sheet')`), 15_000, "the window to close once trusted");
  await until(async () => {
    setup = await api.call("computers.setup.get", { id: hostId });
    return setup.state === "failed" && setup.steps.find((s) => s.step === "connect")?.state === "done";
  }, 60_000, "Connect to log in with the new key");
  check("Connect logs in once the new key is trusted, without restarting Realm", setup.steps.find((s) => s.step === "connect")?.state === "done", setup.steps.map((s) => `${s.step}:${s.state}`));
  const pinnedAfter = fs.readFileSync(knownFile, "utf8");
  check("only this computer's pins changed, to the key it offers", pinnedAfter.includes(offeredKey.split(" ")[1]) && !pinnedAfter.includes(oldKey.split(" ")[1]));
  check("the person's own known_hosts is left alone", !fs.existsSync(path.join(sshDir, "known_hosts")));
  const log = fs.readFileSync((await api.call("computers.log", { id: hostId })).path, "utf8");
  check("the computer's log has the old and the new fingerprint", log.includes(`was ${fingerprint(oldKey)}, now `) && log.includes(fingerprint(offeredKey)));
  await until(() => evalIn(`!(${row("lab")}?.textContent.includes("host key") ?? true)`), 15_000, "the row to stop saying its key changed");
  await shots("4-trusted", row("lab"));
}

try {
  await main();
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
} finally {
  await teardown();
}
