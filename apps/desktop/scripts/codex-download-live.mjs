/**
 * Live check for Codex with no Node or Homebrew: Realm downloads OpenAI's own package
 * (run with: pnpm build && node apps/desktop/scripts/codex-download-live.mjs; GitHub runners only).
 *
 * The REAL download from releases.openai.com, so it runs on a throwaway runner and never on someone's
 * computer. The built realm-server alone, on a scratch REALM_HOME and a scratch HOME, with a PATH that has
 * no npm, node, brew or codex on it. No sign-in and no account.
 *
 *   before    cli.status offers Codex as "Download Codex from openai.com".
 *   run       cli.run installs it: cli.output in plain words, cli.done ok, how long it took and its size.
 *   after     cli.status: installed, provenance "realm", the version the channel names, no restart.
 *   binary    <home>/tools/codex/current/bin/codex --version prints it; on a Mac, codesign's verdict.
 *   home      HOME has no shell profile, no ~/.codex/packages and no ~/.local.
 */
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { daemonToken, handOverAppToken, stopDaemons, tokenProtocols } from "./lib/daemon-token.mjs";
import { electronBinary, freePort, serverEntry } from "./lib/live-app.mjs";

const js = (v) => JSON.stringify(v);
const check = (name, ok, detail) => {
  if (!ok) process.exitCode = 1;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail !== undefined ? ` ${js(detail)}` : ""}`);
};

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "realm-codex-dl-"));
const home = path.join(scratch, "realm");
const userHome = path.join(scratch, "home");
fs.mkdirSync(userHome, { recursive: true });
const PATH = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(path.delimiter);
for (const tool of ["npm", "node", "brew", "codex"]) {
  check(`no ${tool} on the PATH`, !PATH.split(path.delimiter).some((d) => fs.existsSync(path.join(d, tool))));
}

function rpc(port, token) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}`, tokenProtocols(token));
  let id = 0;
  const pending = new Map();
  const events = [];
  ws.addEventListener("message", (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) pending.get(msg.id)?.(msg); else events.push(msg);
  });
  return {
    events,
    ready: new Promise((res) => ws.addEventListener("open", res)),
    call: (method, params = {}) => new Promise((res, rej) => {
      const i = String(++id);
      pending.set(i, (msg) => (msg.ok ? res(msg.result) : rej(new Error(`${method}: ${msg.error?.message}`))));
      ws.send(js({ id: i, method, params }));
    }),
    close: () => ws.close(),
  };
}

const port = await freePort();
const child = spawn(electronBinary(), [serverEntry], {
  env: { ELECTRON_RUN_AS_NODE: "1", PATH, HOME: userHome, TMPDIR: os.tmpdir(), REALM_HOME: home, REALM_PORT: String(port), REALM_APP_TOKEN_STDIN: "1" },
  stdio: ["pipe", "ignore", fs.openSync(path.join(scratch, "server.log"), "a")],
});
const watchdog = setTimeout(() => { console.error("FAIL watchdog: fifteen minutes"); void teardown().finally(() => process.exit(9)); }, 15 * 60_000);
let api = null;

async function teardown() {
  clearTimeout(watchdog);
  api?.close();
  child.kill("SIGKILL");
  await stopDaemons(home, [child.pid]).catch(() => {});
  const out = process.env.LIVE_OUT_DIR;
  if (out) { fs.mkdirSync(out, { recursive: true }); fs.copyFileSync(path.join(scratch, "server.log"), path.join(out, "server.log")); }
  fs.rmSync(scratch, { recursive: true, force: true });
}

try {
  handOverAppToken(child, home);
  api = rpc(port, await daemonToken(home, { timeoutMs: 60_000 }));
  await api.ready;

  const row = async (force) => (await api.call("cli.status", { force })).rows.find((r) => r.kind === "codex");
  const before = await row(true);
  check("before: Codex offered as a download", before.action === "install" && before.command === "Download Codex from openai.com", before);

  const started = Date.now();
  const job = await api.call("cli.run", { kind: "codex", action: "install" });
  check("run: the job runs the words the row showed", job.command === before.command, job);
  let done = null;
  while (!done && Date.now() - started < 12 * 60_000) {
    done = api.events.find((e) => e.event === "cli.done" && e.payload.id === job.id)?.payload ?? null;
    await new Promise((r) => setTimeout(r, 250));
  }
  const seconds = Math.round((Date.now() - started) / 1000);
  const said = api.events.filter((e) => e.event === "cli.output" && e.payload.id === job.id).map((e) => e.payload.chunk).join("");
  console.log(`output:\n${said}`);
  check("run: done, ok", done?.ok === true, done);
  check("run: output has no path and no URL", !/\/|http/.test(said));
  console.log(`download took ${seconds} s`);

  const after = await row(false);
  check("after: installed, Realm's own, with no restart", after.installed === true && after.provenance === "realm", after);

  const bin = path.join(home, "tools", "codex", "current", "bin", "codex");
  const printed = execFileSync(bin, ["--version"], { encoding: "utf8", env: { PATH, HOME: userHome } }).trim();
  check("binary: codex --version", printed.includes(after.version?.replace(/^codex-cli /, "") ?? "?"), printed);
  const folder = fs.realpathSync(path.join(home, "tools", "codex", "current"));
  const size = execFileSync("du", ["-sk", folder], { encoding: "utf8" }).split(/\s/)[0];
  console.log(`unpacked: ${Math.round(Number(size) / 1024)} MB in ${path.basename(folder)}`);
  if (process.platform === "darwin") {
    for (const f of ["codex", "codex-code-mode-host"]) {
      let verdict = "valid";
      try {
        execFileSync("/usr/bin/codesign", ["--verify", "--strict", "-R", '=anchor apple generic and certificate leaf[subject.OU] = "2DC432GLL2"', path.join(folder, "bin", f)], { stdio: "pipe" });
      } catch (e) { verdict = String(e.stderr ?? e.message); }
      check(`binary: ${f} signed by OpenAI's team`, verdict === "valid", verdict);
    }
  }
  // ~/.codex itself is codex's own, made when the probe runs it; the vendor's installer would add packages.
  const written = [".zshrc", ".zprofile", ".bashrc", ".bash_profile", ".profile", ".codex/packages", ".local"].filter((n) => fs.existsSync(path.join(userHome, n)));
  const codexDir = fs.existsSync(path.join(userHome, ".codex")) ? fs.readdirSync(path.join(userHome, ".codex")) : [];
  check("home: no shell profile, no ~/.codex/packages, no ~/.local written", written.length === 0, { written, all: fs.readdirSync(userHome), codex: codexDir });
} catch (e) {
  check("ran to the end", false, String(e?.stack ?? e));
} finally {
  await teardown();
}
