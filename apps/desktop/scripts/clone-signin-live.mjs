/**
 * Live check for cloning a repo on another computer, and the sign-in terminals there
 * (run with: pnpm build && node apps/desktop/scripts/clone-signin-live.mjs; Linux CI, where Docker is).
 *
 * The BUILT app, quiet, on a scratch REALM_HOME and a scratch HOME, with a second realm-server on its own
 * scratch home and HOME standing in for `lab`, a computer it reaches on a tailnet name. The session's
 * checkout here is a clone of a public repo (octocat/Hello-World). lab's git sends
 * https://github.com/stub-org/ to a local server that answers every request with a 401, which is the
 * private path. lab's Claude and Codex are stand-ins that answer the probe: Claude signed in, Codex
 * not. The sign-in terminals log in over SSH to the SSH layer job's sshd container (ssh-layer.yml), on
 * 127.0.0.1:2222, which is `lab` in the scratch ~/.ssh/config. Linux has no Keychain for Realm's own
 * key, so the terminals log in with the person's key, as setup does before it adds Realm's.
 *
 *   menu     the session put on lab; its project chip, with Clone this space's repo and Clone another repo.
 *   cloned   Clone this space's repo pressed: Hello-World cloned on lab, and the chip on it.
 *   private  Clone another repo, https://github.com/stub-org/private-app: refused for a sign-in, with
 *            Sign in to GitHub on lab.
 *   github   that button pressed: a terminal here, logged in to the container, running GitHub's sign-in.
 *   agents   step 4 for lab: Claude signed in, Codex not, with Sign in; Codex's Sign in opens its terminal.
 *
 * Every capture is taken dark and light. PNGs go to LIVE_OUT_DIR.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { daemonToken, handOverAppToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { desktopRoot, electronBinary, freePort, launchLiveApp, serverEntry, sleep, until } from "./lib/live-app.mjs";

const OUT_DIR = process.env.LIVE_OUT_DIR ?? path.resolve(process.cwd(), ".verify/clone-signin");
fs.mkdirSync(OUT_DIR, { recursive: true });
const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const PUBLIC_REPO = "https://github.com/octocat/Hello-World.git";
const PRIVATE_REPO = "https://github.com/stub-org/private-app";
const SSHD_PORT = 2222;
const CONTAINER = "realm-clone-signin-sshd";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-clone-signin-"));
const macHome = path.join(scratch, "mac-user");
const sshDir = path.join(macHome, ".ssh");
const keys = path.join(scratch, "keys");
fs.mkdirSync(sshDir, { recursive: true, mode: 0o700 });
fs.mkdirSync(keys, { recursive: true, mode: 0o755 });

/* The SSH layer job's container, with what GitHub's sign-in needs to fetch gh. */
function startSshd() {
  execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "you@stub", "-f", path.join(sshDir, "id_lab")]);
  fs.copyFileSync(path.join(sshDir, "id_lab.pub"), path.join(keys, "authorized_keys"));
  fs.chmodSync(path.join(keys, "authorized_keys"), 0o644);
  execFileSync("docker", ["build", "-t", CONTAINER, "-"], { input: [
    "FROM debian:12-slim",
    "RUN apt-get update && apt-get install -y --no-install-recommends openssh-server curl ca-certificates git \\",
    "  && rm -rf /var/lib/apt/lists/* \\",
    "  && useradd -m -s /bin/bash realm && usermod -p '*' realm \\",
    "  && mkdir -p /run/sshd && ssh-keygen -A \\",
    "  && printf 'AuthorizedKeysFile /keys/authorized_keys .ssh/authorized_keys\\nStrictModes no\\nPasswordAuthentication no\\n' > /etc/ssh/sshd_config.d/realm.conf",
    'CMD ["/usr/sbin/sshd", "-D", "-e"]',
  ].join("\n"), stdio: ["pipe", "inherit", "inherit"] });
  execFileSync("docker", ["run", "-d", "--name", CONTAINER, "-p", `127.0.0.1:${SSHD_PORT}:22`, "-v", `${keys}:/keys:ro`, CONTAINER], { stdio: "ignore" });
  for (let i = 0; i < 30; i++) {
    try {
      const scan = execFileSync("/usr/bin/ssh-keyscan", ["-t", "ed25519", "-p", String(SSHD_PORT), "127.0.0.1"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      const line = scan.split("\n").find((l) => l && !l.startsWith("#"));
      if (line) return line.split(" ").slice(1).join(" ");
    } catch {}
    execFileSync("sleep", ["1"]);
  }
  throw new Error("the sshd container never answered");
}

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  ws.addEventListener("message", (m) => { const msg = JSON.parse(m.data); if (msg.id !== undefined) pending.get(msg.id)?.(msg); });
  return {
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params = {}) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

/** Claude and Codex as lab's probe reads them: Claude signed in, Codex installed and signed out. */
function agentStandIns(bin) {
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "claude"), `#!/bin/sh\ncase "$1" in --version) echo "9.9.9 (Claude Code)";; auth) echo '{"loggedIn":true}';; esac\n`, { mode: 0o755 });
  fs.writeFileSync(path.join(bin, "codex"), `#!/bin/sh\ncase "$1" in --version) echo "codex-cli 9.9.9";; login) echo "Not logged in"; exit 1;; esac\n`, { mode: 0o755 });
}

let lab = null, app = null, api = null, web = null, refusing = null;
const watchdog = setTimeout(() => { console.error("FAIL watchdog: eight minutes"); void teardown().finally(() => process.exit(9)); }, 480_000);

async function teardown() {
  clearTimeout(watchdog);
  api?.close();
  await app?.stop().catch(() => {});
  if (lab) { lab.api.close(); lab.child.kill("SIGKILL"); await stopDaemons(lab.home, [lab.child.pid]); }
  web?.kill();
  refusing?.close();
  try { execFileSync("docker", ["rm", "-f", CONTAINER], { stdio: "ignore" }); } catch {}
  fs.rmSync(scratch, { recursive: true, force: true });
}

const HELPERS = `globalThis.__live = { shown: (sel) => [...document.querySelectorAll(sel)].find((n) => n.checkVisibility({ opacityProperty: true }) && n.getBoundingClientRect().height > 0) ?? null, box: (n) => { const b = n.getBoundingClientRect(); return { x: Math.round(b.left), y: Math.round(b.top), w: Math.round(b.width), h: Math.round(b.height) }; } }; void 0`;
const evalIn = (expr) => app.page.eval(`${HELPERS};\n${expr}`);

async function press(find) {
  const b = await evalIn(`(() => { const n = ${find}; if (!n) return null; n.scrollIntoView({ block: 'center' }); return __live.box(n); })()`);
  if (!b) throw new Error(`nothing to press: ${find}`);
  const at = { x: b.x + b.w / 2, y: b.y + b.h / 2, button: "left", clickCount: 1 };
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: at.x, y: at.y });
  await app.page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
  await app.page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
}
const menuRow = (label) => `[...document.querySelectorAll('.machine-menu [role^="menuitem"]')].find((r) => r.textContent.startsWith(${js(label)}))`;
const menuText = () => evalIn(`[...document.querySelectorAll('.machine-menu')].map((m) => m.textContent).join(" | ")`);
/** Presses a chip until its menu shows `needle`: a press while the prompter still settles can land as it moves. */
async function openMenu(find, needle) {
  await until(async () => {
    if ((await menuText()).includes(needle)) return true;
    await press(find);
    await sleep(700);
    return (await menuText()).includes(needle);
  }, 20_000, `the menu with ${needle}`);
}
const dialog = (name) => `document.querySelector('[role="dialog"][aria-label=${js(name)}]')`;
const button = (scope, label) => `[...${scope}.querySelectorAll('button')].find((b) => b.textContent.trim() === ${js(label)})`;

/** The box around everything `finds` names, with a margin, in each face. */
async function shots(tag, finds) {
  for (const mode of ["dark", "light"]) {
    await api.call("settings.set", { key: "ui.theme", value: mode });
    await until(() => evalIn(`document.documentElement.dataset.mode === ${js(mode)}`), 10_000, mode);
    await until(() => evalIn(`document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity)`), 10_000, `${mode} settles`);
    // The native window paints the ground under Realm's see-through layers, and a capture sees none of it.
    await evalIn(`(() => { const s = document.getElementById("live-ground") ?? document.head.appendChild(Object.assign(document.createElement("style"), { id: "live-ground" }));
      s.textContent = "html { background: var(--canvas) }"; return true; })()`);
    await sleep(400);
    const b = await evalIn(`(() => { const bs = [${finds.join(",")}].filter(Boolean).map(__live.box);
      const x = Math.min(...bs.map((b) => b.x)), y = Math.min(...bs.map((b) => b.y));
      return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) - x, h: Math.max(...bs.map((b) => b.y + b.h)) - y }; })()`);
    const r = await app.page.send("Page.captureScreenshot", { format: "png", clip: { x: Math.max(0, b.x - 24), y: Math.max(0, b.y - 24), width: b.w + 48, height: b.h + 48, scale: 2 } });
    const file = path.join(OUT_DIR, `${tag}-${mode}.png`);
    fs.writeFileSync(file, Buffer.from(r.data, "base64"));
    console.log(`SCREENSHOT ${file}`);
  }
  await evalIn(`(() => { document.getElementById("live-ground")?.remove(); return true; })()`);
}
/** The app's store, from the React context the window is drawn in, as add-computer-live.mjs finds it. */
const STORE = `(() => { const el = document.querySelector('#root > *'); const k = Object.keys(el).find((k) => k.startsWith('__reactFiber'));
  for (let f = el[k]; f; f = f.return) { const v = f.memoizedProps?.value; if (v?.getState?.().openSheet) return v; } return null; })()`;
const COMPOSER = `__live.shown('.strip-host-project')?.closest('.composer-position') ?? __live.shown('.composer-position')`;
const MENUS = `...document.querySelectorAll('.machine-menu')`;

/** What a terminal of this Mac's has printed so far. */
async function terminalText(terminalId) {
  const r = await api.call("terminals.read", { terminalId, cursor: null, peek: true });
  return r.live.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
}

async function main() {
  const hostKey = startSshd();
  fs.writeFileSync(path.join(sshDir, "config"), [
    "Host lab", "  HostName 127.0.0.1", `  Port ${SSHD_PORT}`, "  User realm", `  IdentityFile ${path.join(sshDir, "id_lab")}`, "  IdentitiesOnly yes", "",
  ].join("\n"), { mode: 0o600 });

  // Every request of the private path is refused for want of a sign-in, as GitHub refuses a private repo.
  refusing = http.createServer((_req, res) => { res.writeHead(401, { "WWW-Authenticate": 'Basic realm="GitHub"' }); res.end(); });
  const refusingPort = await new Promise((res) => refusing.listen(0, "127.0.0.1", () => res(refusing.address().port)));

  // lab: the same build on its own home and HOME, with its stand-in agents and the private path.
  const labHome = path.join(scratch, "lab");
  const labUser = path.join(scratch, "lab-user");
  fs.mkdirSync(labHome, { recursive: true });
  fs.mkdirSync(labUser, { recursive: true });
  agentStandIns(path.join(labUser, "bin"));
  const labPort = await freePort();
  const child = spawn(electronBinary(), [serverEntry], {
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", REALM_HOME: labHome, REALM_PORT: String(labPort), REALM_ENABLE_FAKE_AGENT: "1", REALM_APP_TOKEN_STDIN: "1",
      HOME: labUser, PATH: `${path.join(labUser, "bin")}:${process.env.PATH}`, REALM_CLAUDE_BIN: path.join(labUser, "bin", "claude"),
      GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: `url.http://127.0.0.1:${refusingPort}/stub-org/.insteadOf`, GIT_CONFIG_VALUE_0: "https://github.com/stub-org/" },
    stdio: ["pipe", "ignore", fs.openSync(path.join(scratch, "lab.log"), "a")],
  });
  handOverAppToken(child, labHome);
  const labToken = await daemonToken(labHome, { timeoutMs: 60_000 });
  lab = { home: labHome, child, api: rpc(labPort, labToken) };
  await lab.api.ready;

  // This Mac's checkout of the public repo, the one Clone this space's repo clones on lab.
  const checkout = path.join(macHome, "code", "Hello-World");
  execFileSync("git", ["clone", "-q", PUBLIC_REPO, checkout], { stdio: "inherit" });

  const httpPort = await freePort();
  web = spawn("python3", ["-m", "http.server", String(httpPort), "--bind", "127.0.0.1"], { cwd: path.join(desktopRoot, "out/renderer"), stdio: "ignore" });
  const rendererUrl = `http://127.0.0.1:${httpPort}/index.html`;
  await until(() => fetch(rendererUrl).then((r) => r.ok), 10_000, "the renderer over http");

  app = await launchLiveApp({
    name: "clone-signin", inspect: true, rendererUrl, timeoutMs: 60_000,
    args: ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"],
    env: { HOME: macHome, XDG_CONFIG_HOME: path.join(macHome, ".config"), SHELL: "/bin/bash", SSH_AUTH_SOCK: "", REALM_LIVE_SCRATCH: "1", REALM_HTML_MENUS: "1" },
  });
  api = rpc(app.ports.server, await daemonToken(app.home));
  await api.ready;
  const opened = await api.call("projects.open", { path: checkout });
  const space = opened.space;
  await api.call("settings.set", { key: "ui.activeSpaceId", value: space.id });
  const LOOK = { "ui.themeName.light": "one", "ui.themeName.dark": "rosepine", "ui.background": "rain-boulevard", "ui.groundAlpha": 55, "ui.paneAlpha": 0,
    "ui.backgroundOriginal": false, "ui.lowPower": false };
  for (const [key, value] of Object.entries(LOOK)) await api.call("settings.set", { key, value });

  // lab as this Mac records a computer the person has, set up: reached on its tailnet name for
  // sessions, and over SSH, with its host key pinned, for a terminal there.
  const labId = `01KCH9${"0".repeat(19)}C`;
  const db = await import("node:sqlite").then(({ DatabaseSync }) => new DatabaseSync(path.join(app.home, "realm.db")));
  db.prepare(`INSERT INTO cloud_hosts (id, provider, driver, name, region, spec_json, endpoint_json, ssh_json, last_state, setup_state, created_at, updated_at)
    VALUES (?, 'existing', 'existing', 'lab', '', '{}', ?, ?, 'running', 'ready', 1, 1)`)
    .run(labId, js({ kind: "tailnet", hostname: "127.0.0.1", port: labPort }), js({ host: "127.0.0.1", port: SSHD_PORT, user: "realm", alias: "lab" }));
  db.close();
  fs.writeFileSync(path.join(app.home, "host-tokens.json"), js({ version: 1, tokens: { [labId]: labToken } }), { mode: 0o600 });
  fs.mkdirSync(path.join(app.home, "ssh"), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(app.home, "ssh", "known_hosts"), `realm-${labId} ${hostKey}\n`, { mode: 0o600 });

  await until(() => app.main.eval(`require("electron").BrowserWindow.getAllWindows().some((w) => w.isResizable() && !w.webContents.isLoading())`), 30_000, "the window's first load");
  await app.page.send("Page.reload");
  await until(() => evalIn(`document.readyState === "complete" && document.body.innerText.includes(${js(space.name)})`), 30_000, "the window on its space");
  await app.page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 2, mobile: false });
  await app.page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await evalIn(`(() => { const r = document.documentElement; const hold = () => r.removeAttribute('data-window-inactive'); hold();
    new MutationObserver(hold).observe(r, { attributes: true, attributeFilter: ['data-window-inactive'] });
    const banner = () => document.getElementById('live-scratch-banner')?.remove(); banner(); new MutationObserver(banner).observe(document.body, { childList: true }); return true; })()`);

  // menu
  const { session } = await api.call("sessions.create", { spaceId: space.id, agentKind: "fake", title: "Ranking model", projectId: opened.project.id, environmentId: opened.environment.id });
  // sessions.setHost tells no window, so the move goes through the window's store, as the machine chip's does.
  await until(() => evalIn(`!!document.querySelector('[data-session="${session.id}"]')`), 20_000, "the session row");
  await evalIn(`${STORE}.getState().setSessionHost(${js(session.id)}, ${js(labId)}, null).then(() => true)`);
  const source = await api.call("computers.cloneSource", { sessionId: session.id });
  check("this space's repo is the public one, at its branch, with nothing only here", source?.url === PUBLIC_REPO && source.repo === "octocat/Hello-World" && source.ahead === 0, source);
  await until(async () => {
    if (await evalIn(`!!__live.shown('.strip-host-project')`)) return true;
    await press(`document.querySelector('[data-session="${session.id}"]')`);
    return false;
  }, 30_000, "the project chip");
  await openMenu(`__live.shown('.strip-host-project')`, "Clone another repo");
  const menu = await menuText();
  check("the project chip offers this space's repo and another", menu.includes("Clone this space's repo") && menu.includes("octocat/Hello-World, into ~/realm/Hello-World") && menu.includes("Any git address lab can reach"), menu);
  await shots("1-menu", [COMPOSER, MENUS]);

  // cloned
  await press(menuRow("Clone this space's repo"));
  await until(async () => (await api.call("sessions.get", { id: session.id })).hostProject?.name === "Hello-World", 120_000, "the clone on lab");
  const there = (await api.call("sessions.get", { id: session.id })).hostProject;
  check("Hello-World is cloned on lab, into ~/realm, and the session is on it", there?.path === path.join(labUser, "realm", "Hello-World") && fs.existsSync(path.join(labUser, "realm", "Hello-World", "README")), there);
  const labSpaces = await lab.api.call("spaces.list");
  const labProjects = (await Promise.all(labSpaces.map((s) => lab.api.call("projects.list", { spaceId: s.id })))).flat();
  check("lab has it as a project", labProjects.some((p) => p.id === there?.id && p.rootPath === there.path), labProjects.map((p) => p.rootPath));
  await until(() => evalIn(`__live.shown('.strip-host-project')?.textContent.includes("Hello-World")`), 10_000, "the chip on Hello-World");
  await shots("2-cloned", [COMPOSER]);

  // private
  await openMenu(`__live.shown('.strip-host-project')`, "Clone another repo");
  await press(menuRow("Clone another repo"));
  const sheet = dialog("Clone a repo on lab");
  await until(() => evalIn(`!!${sheet}`), 10_000, "the clone window");
  await evalIn(`(() => { document.getElementById('cc-clone-url').focus(); return true; })()`);
  await app.page.send("Input.insertText", { text: PRIVATE_REPO });
  await press(button(sheet, "Clone"));
  await until(() => evalIn(`${sheet}?.textContent.includes("needs to sign in to GitHub") ?? false`), 30_000, "the refusal");
  check("the private repo is refused for a sign-in, with GitHub's sign-in on lab offered", await evalIn(`!!${button(sheet, "Sign in to GitHub on lab")}`), await evalIn(`${sheet}.textContent`));
  check("nothing was left behind on lab", !fs.existsSync(path.join(labUser, "realm", "private-app")));
  await shots("3-private", [sheet]);

  // github
  await press(button(sheet, "Sign in to GitHub on lab"));
  const signIn = async (needle) => (await api.call("terminals.list", { spaceId: space.id })).find((t) => t.command?.includes(needle));
  await until(() => signIn("gh auth login"), 15_000, "the GitHub terminal");
  const gh = await signIn("gh auth login");
  check("the terminal logs in to lab over SSH, with lab's pinned key", gh.command.startsWith("/usr/bin/ssh ") && gh.command.includes(` -t -p ${SSHD_PORT} -l realm -- 127.0.0.1 `) && gh.command.includes(`HostKeyAlias=realm-${labId}`), gh.command.slice(0, 200));
  await until(async () => /one-time code|Authenticate Git|github\.com/i.test(await terminalText(gh.terminalId)), 120_000, "GitHub's sign-in on lab");
  const ghText = await terminalText(gh.terminalId);
  check("GitHub's sign-in runs on lab, gh installed there first", /Installing GitHub's gh/.test(ghText) && !/Host key verification failed|Permission denied/.test(ghText), ghText.slice(-400));
  check("the window closed for the terminal", await evalIn(`!${sheet}`));
  await sleep(1000);
  await shots("4-github", ["__live.shown('.xterm') ?? document.body"]);

  // agents
  // Step 4 opens at the end of a setup, which cannot finish here, so the window is opened on lab as setup's end opens it.
  await evalIn(`(() => { ${STORE}.getState().openSheet({ kind: "add-computer", hostId: ${js(labId)}, name: "lab" }); return true; })()`);
  const ready = dialog("lab is ready");
  await until(() => evalIn(`!!${ready}`), 15_000, "step 4 for lab");
  await until(() => evalIn(`!!${ready}.querySelector('[data-agent="codex"]')`), 20_000, "lab's agents");
  const rows = await evalIn(`[...${ready}.querySelectorAll('[data-agent]')].map((r) => r.textContent)`);
  check("step 4 says Claude is signed in on lab and Codex is not", rows[0]?.includes("Signed in") && rows[1]?.includes("Not signed in") && rows[1]?.includes("Sign in"), rows);
  await shots("5-agents", [ready]);
  await press(`${ready}.querySelector('[data-agent="codex"] button')`);
  await until(() => signIn("codex login --device-auth"), 15_000, "Codex's terminal");
  const codex = await signIn("codex login --device-auth");
  await until(async () => (await terminalText(codex.terminalId)).includes("codex"), 30_000, "Codex's sign-in on lab");
  check("Codex's Sign in runs its device login on lab over SSH", codex.command.includes(` -t -p ${SSHD_PORT} -l realm -- 127.0.0.1 `), (await terminalText(codex.terminalId)).slice(-200));
}

try {
  await main();
} catch (e) {
  process.exitCode = 1;
  console.error(`FAIL ${e instanceof Error ? e.stack : String(e)}`);
  const r = await app?.page.send("Page.captureScreenshot", { format: "png" }).catch(() => null);
  if (r) fs.writeFileSync(path.join(OUT_DIR, "failed.png"), Buffer.from(r.data, "base64"));
  console.error(`toasts: ${await app?.page.eval(`[...document.querySelectorAll('[role="status"], [role="alert"], .toast')].map((n) => n.textContent).join(" | ")`).catch(() => "")}`);
  console.error(`lab.log: ${(() => { try { return fs.readFileSync(path.join(scratch, "lab.log"), "utf8").slice(-1500); } catch { return ""; } })()}`);
} finally {
  await teardown();
}
