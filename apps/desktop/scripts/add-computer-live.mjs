/**
 * Live check for Add a computer, a computer you already have
 * (run with: pnpm build && node apps/desktop/scripts/add-computer-live.mjs; Linux CI, where Docker is).
 *
 * The BUILT app, quiet, on a scratch REALM_HOME and a scratch HOME, against the SSH layer job's sshd
 * container (ssh-layer.yml), started here on 127.0.0.1:2222. The scratch ~/.ssh/config names `lab`
 * (the container, logged in to with the scratch home's own key), `gpu-rig` (an address nothing answers)
 * and `piped` (a ProxyCommand, which Realm refuses). Its known_hosts knows `lab`; a remotes.json holds
 * one saved remote. The container has no systemd, so it carries a stand-in `systemctl` for Connect's
 * check. Linux has no Keychain to make Realm's own key in, so setup stops at Add Realm's key.
 *
 *   choose   step 1: the SSH list first, then the providers.
 *   ssh      step 2: `lab` picked, checked with the person's own key, answered.
 *   typed    step 2: a typed address and port that known_hosts does not know: its key to trust, nothing logged in to.
 *   remotes  step 2: the saved remote offered under the address.
 *   setup    step 3: setup running.
 *   failed   step 3: Add Realm's key failed, with Try again from it and Show the log.
 *   ready    step 4: the same computer's setup handed to the window as all done, as the server's
 *            `computers.setup.changed` would, since setup cannot finish on Linux.
 *
 * Every capture is taken dark and light. PNGs go to LIVE_OUT_DIR.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, freePort, launchLiveApp, sleep, until } from "./lib/live-app.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/add-computer");
fs.mkdirSync(OUT_DIR, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const SSHD_PORT = 2222;
// The same container on a second port, which the scratch known_hosts does not know.
const NEW_PORT = 2223;
const CONTAINER = "realm-add-computer-sshd";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-add-computer-"));
const home = path.join(scratch, "home");
const sshDir = path.join(home, ".ssh");
const keys = path.join(scratch, "keys");
fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(keys, { recursive: true, mode: 0o755 });

/* The SSH layer job's container, with a stand-in systemctl and Realm's key file beside the person's. */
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
  execFileSync("docker", ["run", "-d", "--name", CONTAINER, "-p", `127.0.0.1:${SSHD_PORT}:22`, "-p", `127.0.0.1:${NEW_PORT}:22`, "-v", `${keys}:/keys:ro`, CONTAINER], { stdio: "ignore" });
  for (let i = 0; i < 30; i++) {
    try {
      const scan = execFileSync("/usr/bin/ssh-keyscan", ["-p", String(SSHD_PORT), "127.0.0.1"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      if (scan.trim()) return scan;
    } catch {}
    execFileSync("sleep", ["1"]);
  }
  throw new Error("the sshd container never answered");
}

const scan = startSshd();
fs.writeFileSync(path.join(sshDir, "known_hosts"), scan.split("\n").filter((l) => l && !l.startsWith("#")).map((l) => l.replace(/^127\.0\.0\.1 /, `[127.0.0.1]:${SSHD_PORT} `)).join("\n") + "\n", { mode: 0o600 });
fs.writeFileSync(path.join(sshDir, "config"), [
  "Host lab", "  HostName 127.0.0.1", `  Port ${SSHD_PORT}`, "  User realm", `  IdentityFile ${path.join(sshDir, "id_lab")}`, "  IdentitiesOnly yes",
  "Host gpu-rig", "  HostName 192.0.2.10", "  User ml",
  "Host piped", "  HostName 192.0.2.11", "  ProxyCommand nc %h %p",
  // ssh expands ~ to the passwd home, not this scratch one, so a typed address needs the key named.
  "Host *", `  IdentityFile ${path.join(sshDir, "id_lab")}`, "",
].join("\n"), { mode: 0o600 });
fs.mkdirSync(path.join(home, ".config", "realm"), { recursive: true, mode: 0o700 });
fs.writeFileSync(path.join(home, ".config", "realm", "remotes.json"), js({ version: 1, remotes: [
  { name: "rack", url: "wss://rack-02.example.net:8787", token: "stub", ca: null, allowPlaintext: false },
] }), { mode: 0o600 });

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
  try { execFileSync("docker", ["rm", "-f", CONTAINER], { stdio: "ignore" }); } catch {}
  fs.rmSync(scratch, { recursive: true, force: true });
}

const HELPERS = `globalThis.__live = { box: (n) => { const b = n.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; } }; void 0`;
const evalIn = (expr) => app.page.eval(`${HELPERS};\n${expr}`);
const dialog = (name) => `document.querySelector('[role="dialog"][aria-label=${js(name)}]')`;
const dialogText = (name) => evalIn(`${dialog(name)}?.textContent ?? ""`);

async function press(find) {
  const b = await evalIn(`(() => { const n = ${find}; if (!n) return null; n.scrollIntoView({ block: 'center' }); return __live.box(n); })()`);
  if (!b) throw new Error(`nothing to press: ${find}`);
  const at = { x: b.x + b.w / 2, y: b.y + b.h / 2, button: "left", clickCount: 1 };
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await app.page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: 1, y: 1 });
}
const button = (label) => `[...document.querySelectorAll('[role="dialog"] button')].find((b) => b.textContent.trim() === ${js(label)} || b.getAttribute('aria-label') === ${js(label)})`;
const rowNamed = (label) => `[...document.querySelectorAll('[role="dialog"] .cc-row')].find((r) => r.querySelector('.cc-nm')?.textContent.startsWith(${js(label)}))`;

async function type(selector, text, nth = 0) {
  await evalIn(`(() => { const n = document.querySelectorAll(${js(selector)})[${nth}]; n.focus(); n.select(); return true; })()`);
  await app.page.send("Input.insertText", { text });
}

/** The sheet's own box, in each face. */
async function shots(tag, name) {
  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => evalIn(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    await sleep(400);
    const b = await evalIn(`__live.box(${dialog(name)})`);
    const r = await app.page.send("Page.captureScreenshot", { format: "png", clip: { x: Math.max(0, b.x - 24), y: Math.max(0, b.y - 24), width: b.w + 48, height: b.h + 48, scale: 2 } });
    const file = path.join(OUT_DIR, `${tag}-${mode}.png`);
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    console.log(`SCREENSHOT ${file}`);
  }
}

/** The app's store, from the React context the window is drawn in. Used once, to stand in for an event. */
const STORE = `(() => { const el = document.querySelector('#root > *'); const k = Object.keys(el).find((k) => k.startsWith('__reactFiber'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v?.getState?.().applyComputerSetup) return v; } return null; })()`;

async function main() {
  app = await launchLiveApp({
    name: "add-computer", inspect: true, rendererUrl, timeoutMs: 60_000,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
    env: { HOME: home, XDG_CONFIG_HOME: path.join(home, ".config"), SHELL: "/usr/bin/false", SSH_AUTH_SOCK: "", REALM_LIVE_SCRATCH: "1", REALM_HTML_MENUS: "1" },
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

  const drivers = await api.call("computers.drivers", {});
  check("computers.drivers lists the existing computer first and no AWS without REALM_AWS_HOSTS", drivers[0]?.id === "existing" && !drivers.some((d) => d.id === "aws"), drivers.map((d) => d.id));

  // Opened the way a person does: the machine chip under a session's prompter, then Add a computer.
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Ranking model" });
  await until(() => evalIn(`!!document.querySelector('[data-session="${session.id}"]')`), 20_000, "the session row");
  await press(`document.querySelector('[data-session="${session.id}"]')`);
  await until(() => evalIn(`!!document.querySelector('.strip-machine')`), 20_000, "the machine chip");
  await press(`document.querySelector('.strip-machine')`);
  await until(() => evalIn(`!!document.querySelector('.machine-menu')`), 5_000, "the chip's menu");
  await press(`[...document.querySelectorAll('.machine-menu .list-row')].find((r) => r.textContent.includes('Add a computer'))`);
  await until(async () => (await dialogText("Add a computer")).includes("lab, gpu-rig and 1 more in ~/.ssh/config"), 15_000, "the SSH list on step 1");
  const order = await evalIn(`[...${dialog("Add a computer")}.querySelectorAll('.cc-nm')].map((n) => n.textContent)`);
  check("step 1 puts the computers you have before the providers, and no AWS", order[0] === "From your SSH config" && order[1] === "Type an address" && !order.includes("AWS"), order);
  await until(async () => !(await dialogText("Add a computer")).includes("Checking your sign-in"), 15_000, "the providers' sign-ins");
  await shots("1-choose", "Add a computer");

  await press(rowNamed("From your SSH config"));
  await until(() => evalIn(`!!${dialog("From your SSH config")}`), 5_000, "step 2");
  check("an alias that needs a ProxyCommand cannot be picked", await evalIn(`${rowNamed("piped")}.disabled`));
  await press(rowNamed("lab"));
  await until(async () => (await dialogText("From your SSH config")).includes("lab answered with your key"), 30_000, "lab's check");
  const step2 = await dialogText("From your SSH config");
  check("lab answers with the person's own key and says what it runs", /Linux x86_64|Linux aarch64/.test(step2), step2);
  check("Set up lab is on once lab answered", await evalIn(`!${button("Set up lab")}.disabled`));
  await shots("2-ssh", "From your SSH config");

  await press(button("Back"));
  await press(rowNamed("Type an address"));
  await until(() => evalIn(`!!${dialog("Type an address")}`), 5_000, "the typed address");
  check("the saved remote is offered", (await dialogText("Type an address")).includes("rack-02.example.net"));
  await shots("2-remotes", "Type an address");
  await type('[role="dialog"] .cc-inp', "realm@127.0.0.1");
  await type('[role="dialog"] .cc-inp', String(NEW_PORT), 1);
  await until(async () => (await dialogText("Type an address")).includes("First time Realm sees 127.0.0.1"), 30_000, "the unknown key");
  check("an address known_hosts does not know is not logged in to before its key is trusted", await evalIn(`${button("Set up 127.0.0.1")}.disabled`));
  await shots("2-typed-trust", "Type an address");
  await press(button("Trust"));
  await until(async () => (await dialogText("Type an address")).includes("127.0.0.1 answered with your key"), 30_000, "the trusted key");
  await press(button("Back"));

  await press(rowNamed("From your SSH config"));
  await press(rowNamed("lab"));
  await until(() => evalIn(`!${button("Set up lab")}?.disabled`), 30_000, "lab's check again");
  await press(button("Set up lab"));
  await until(() => evalIn(`!!${dialog("Setting up lab")}`), 10_000, "step 3");
  await shots("3-setup", "Setting up lab");
  await until(async () => (await dialogText("Setting up lab")).includes("Try again from"), 60_000, "setup to stop");
  const failed = await dialogText("Setting up lab");
  check("Connect logs in with the person's key, and Add Realm's key stops for want of a Keychain", /Try again from Add Realm's key/.test(failed) && failed.includes("Keychain")
    && await evalIn(`[...document.querySelectorAll('.cc-stp[data-state="done"] .cc-nm')].map((n) => n.textContent).join() === "Connect"`), failed);
  const authorized = execFileSync("docker", ["exec", CONTAINER, "sh", "-c", "cat /home/realm/.ssh/authorized_keys 2>/dev/null || true"], { encoding: "utf8" });
  check("nothing was written to the computer's authorized_keys", authorized.trim() === "", authorized.split(" ").slice(0, 1));
  check("the person's ~/.ssh is left as it was", fs.readFileSync(path.join(sshDir, "config"), "utf8").startsWith("Host lab") && !fs.existsSync(path.join(sshDir, "authorized_keys")));
  await shots("3-failed", "Setting up lab");

  const hostId = await evalIn(`(() => { const s = ${STORE}.getState().computerSetups; return Object.keys(s)[0]; })()`);
  const log = (await api.call("computers.log", { id: hostId })).path;
  check("the computer has its own log, and the log names its host key", fs.readFileSync(log, "utf8").includes("host keys SHA256:"), log);
  await evalIn(`(() => { const store = ${STORE}; const s = store.getState().computerSetups[${js(hostId)}];
    store.getState().applyComputerSetup({ ...s, state: "ready", steps: s.steps.map((x) => ({ ...x, state: "done", startedAt: x.startedAt ?? Date.now(), endedAt: x.endedAt ?? Date.now(), error: null, fix: null })) }); return true; })()`);
  await until(() => evalIn(`!!${dialog("lab is ready")}`), 5_000, "step 4");
  await shots("4-ready", "lab is ready");
  await press(button("Done"));
  await until(() => evalIn(`!document.querySelector('[role="dialog"]')`), 5_000, "the window closed");
}

try {
  await main();
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
} finally {
  await teardown();
}
