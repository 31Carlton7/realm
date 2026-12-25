// Runs on CI only (server-tarball.yml, job "Setup on a computer"). REALM_SETUP_LIVE is the realm-server-linux
// artifact's folder, and REALM_SETUP_SSHD (`host:port`) a Debian 12 container running systemd and sshd,
// with no Realm, no git and no claude, whose AuthorizedKeysFile is in REALM_SETUP_KEYS. The runner sets
// it up end to end over Realm's own SSH layer. Its own fetch of the tarball cannot reach the stand-in
// address this process serves, so the tarball goes the Mac's way; claude comes from npm.
import { execFile } from "node:child_process";
import { appendFileSync, createReadStream, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { promisify } from "node:util";
import { DEFAULT_CLOUD_HOST_SPECS, type ComputerSetup } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serverInstall } from "../../tsup.config";
import { connect } from "../ctl/client";
import { openDatabase } from "../db/database";
import { HostTokens, TokenFile, hostTokenService } from "../hosts/tokens";
import { CloudHostsStore } from "../store/cloud-hosts";
import { ComputerSetupStore } from "../store/computer-setup";
import { installFileName, type ServerInstall } from "./install-file";
import { KnownHosts } from "./known-hosts";
import { ComputerLog } from "./log";
import { memorySecrets } from "./secrets";
import { SetupRunner, busyThrough, callThrough, idleStopSetting, systemInfoThrough, type SetupDeps } from "./setup";
import { SSH, sshArgv, type SshLink } from "./ssh";
import { SshAgent, makeSshKey } from "./ssh-keys";
import { sshShell } from "./ssh-shell";
import { TunnelManager } from "./tunnels";

const dir = process.env.REALM_SETUP_LIVE;
const sshd = process.env.REALM_SETUP_SSHD;
const run = promisify(execFile);

describe.skipIf(!dir || !sshd)("setting Realm up on a Linux computer", { timeout: 600_000 }, () => {
  const [host, port] = (sshd ?? ":").split(":") as [string, string];
  const version = dir ? readdirSync(dir).map((f) => /^realm-server-(.+)-linux-x64\.tar\.gz$/.exec(f)?.[1]).find(Boolean)! : "";
  const files = (dir ? serverInstall(dir, version) : { sha256: {}, claude: {} }) as ServerInstall;
  const home = tempDir("realm-setup-live-");
  const secrets = memorySecrets();
  const agent = new SshAgent(join(home, "run"), secrets);
  const known = new KnownHosts(join(home, "ssh"));
  const tokens = new HostTokens(new TokenFile(home), secrets);
  const db = openDatabase(join(home, "realm.db"));
  const store = new ComputerSetupStore(db);
  const events: ComputerSetup[] = [];
  const computerLog = new ComputerLog(join(home, "logs", "computers"));
  const logFile = () => readFileSync(computerLog.file("h1"), "utf8");
  let server: Server;
  let base = "";
  let link: SshLink;
  let tunnels: TunnelManager;

  /** Not a release: this tarball under a newer name, served below. It unpacks and starts, and answers as
   *  the version it really is, so an update to it fails its check. */
  const NEWER = "99.0.0";
  const runner = (install: ServerInstall, to = version, more: Partial<SetupDeps> = {}) => new SetupRunner({
    store,
    shell: async () => sshShell(link),
    publicKey: async () => readFileSync(link.identityFile, "utf8"),
    install: { version: to, files: install, base, cacheDir: join(home, "cache", "server") },
    saveToken: (hostId, token) => tokens.set(hostId, token),
    check: async (hostId) => systemInfoThrough(tunnels, hostId, (await tokens.get(hostId))!),
    busy: async (hostId) => busyThrough(tunnels, hostId, (await tokens.get(hostId))!),
    emit: (e) => events.push(e),
    log: (id, text) => computerLog.write(id, text),
    ...more,
  });
  const on = async (command: string) => (await run(SSH, sshArgv(link, [], command))).stdout.trim();
  const exists = async (path: string) => (await on(`test -e ${path} && echo yes || echo no`)) === "yes";
  /** The pinned claude with an integrity no download matches. */
  const wrongClaude = () => Object.fromEntries(Object.entries(files.claude).map(([arch, pin]) => [arch, { ...pin, integrity: `sha512-${Buffer.alloc(64).toString("base64")}` }]));
  const states = () => Object.fromEntries(store.setup("h1").steps.map((s) => [s.step, s.state]));

  beforeAll(async () => {
    // The stand-in public address, on this runner's loopback, which the container cannot reach.
    server = createServer((req, res) => {
      const file = req.url?.match(/^\/releases\/download\/server-v([^/]+)\/([^/]+)$/);
      const name = file?.[2]?.replace(`-${NEWER}-`, `-${version}-`);
      if (!file || ![version, NEWER].includes(file[1]!) || !name || !existsSync(join(dir!, name))) { res.writeHead(404).end(); return; }
      res.writeHead(200);
      createReadStream(join(dir!, name)).pipe(res);
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as { port: number }).port}/releases/download/`;

    new CloudHostsStore(db).insert({ id: "h1", spaceId: null, name: "box", spec: DEFAULT_CLOUD_HOST_SPECS.gcp });
    db.prepare("UPDATE cloud_hosts SET driver = 'existing', ssh_json = ? WHERE id = 'h1'").run(JSON.stringify({ host, port: Number(port), user: "realm" }));

    appendFileSync(join(process.env.REALM_SETUP_KEYS!, "authorized_keys"), `${await makeSshKey("h1", secrets, home)}\n`);
    const scan = await run("/usr/bin/ssh-keyscan", ["-p", port, "-t", "ed25519", host]);
    known.pin("h1", [scan.stdout.split("\n").find((l) => l.includes("ssh-ed25519"))!.split(" ").slice(1).join(" ")]);
    link = { hostId: "h1", route: { host, port: Number(port), user: "realm" }, identityFile: await agent.add("h1"), agentSocket: agent.socket, knownHosts: known.file };
    tunnels = new TunnelManager({ resolve: async () => ({ link, remotePort: store.facts("h1").remotePort! }), log: (id, line) => computerLog.write(id, line) });
  });

  afterAll(() => {
    tunnels?.closeAll();
    agent.stop();
    server?.close();
  });

  it("fails Install Realm, and installs nothing, when the tarball is not the one this build expects", async () => {
    const r = runner({ sha256: { [installFileName(version, "x64")]: "0".repeat(64) }, claude: wrongClaude() });
    r.start("h1", "attach");
    await r.settled("h1");
    expect(store.setup("h1").state).toBe("failed");
    expect(store.setup("h1").steps.find((s) => s.step === "install")).toMatchObject({ state: "failed", error: "Realm's download is paused. Try again later." });
    expect(states()).toMatchObject({ connect: "done", "add-key": "done", claude: "waiting", start: "waiting" });
    expect(await exists(`.realm/app/${version}`)).toBe(false);
    expect(await exists(".realm/app/current")).toBe(false);
    expect(await exists(".realm/bin/claude")).toBe(false);
  });

  it("finishes without Claude when claude's SHA-512 is wrong, links no claude, and Realm answers through the tunnel", async () => {
    const r = runner({ ...files, claude: wrongClaude() });
    r.start("h1", "attach", "install");
    await r.settled("h1");
    const setup = store.setup("h1");
    expect(setup.state).toBe("ready");
    expect(states()).toMatchObject({ install: "done", claude: "failed", packages: "done", start: "done", token: "done", check: "done" });
    expect(await exists(".realm/bin/claude")).toBe(false);
    expect(await on("git --version")).toMatch(/^git version/);
    expect(await on("systemctl --user is-active realm.service")).toBe("active");
    expect(await on("loginctl show-user realm --property=Linger --value")).toBe("yes");
    expect(logFile()).toContain("install: uploaded from this Mac's download");
  });

  it("tries Claude again on its own, and the server there finds the claude it installed", async () => {
    const r = runner(files);
    r.start("h1", "attach", "claude");
    await r.settled("h1");
    expect(states()).toMatchObject({ install: "done", claude: "done", check: "done" });
    expect(await on(".realm/bin/claude --version")).toMatch(/Claude Code/);

    const token = (await tokens.get("h1"))!;
    const client = await tunnels.dialThrough("h1", (p) => connect({ kind: "url", url: `ws://127.0.0.1:${p}`, token, ca: null, allowPlaintext: false }));
    try {
      const { rows } = await client.call<{ rows: Array<{ kind: string; installed: boolean; binPath: string | null }> }>("cli.status", { force: true });
      expect(rows.find((row) => row.kind === "claude")).toMatchObject({ installed: true, binPath: expect.stringMatching(/\.realm\/(bin|claude\/[^/]+)\/claude$/) });
    } finally {
      client.close();
    }
  });

  it("writes each command setup ran there to the computer's log, with its exit code and output, and the tunnel's ups and downs", () => {
    const log = logFile();
    expect(log).toMatch(/Z \$ uname -sm;[^\n]*\n    exit 0\n    Linux x86_64/);
    expect(log).toMatch(/\$ "\$HOME\/\.realm\/app\/current\/bin\/realm" token revoke mac-h1[^\n]*token create mac-h1 --json\n    exit 0\n    \{[^\n]*"token":"\[redacted\]"/);
    expect(log).toMatch(/copied \S+ to \S+realm-server-[^\n]+\.tar\.gz/);
    expect(log).toMatch(/tunnel up on 127\.0\.0\.1:\d+/);
    expect(log).toMatch(/check: done, Realm \S+ answers/);
  });

  it("keeps the token in the secret store only: not in an event, a log line, a step, or the old file", async () => {
    const token = secrets.items.get(hostTokenService("h1"))!;
    expect(token).toMatch(/\S{20,}/);
    expect(JSON.stringify({ events, steps: store.setup("h1") })).not.toContain(token);
    expect(logFile()).not.toContain(token);
    expect(logFile()).not.toContain(token.slice(4, 24));
    expect(statSync(computerLog.file("h1")).mode & 0o777).toBe(0o600);
    expect(existsSync(join(home, "host-tokens.json"))).toBe(false);
  });

  it("updates to a newer version that fails its check, and ends back on the version it had, saying so", async () => {
    const tarball = files.sha256[installFileName(version, "x64")]!;
    const r = runner({ ...files, sha256: { [installFileName(NEWER, "x64")]: tarball } }, NEWER);
    r.start("h1", "update");
    await r.settled("h1");
    const setup = store.setup("h1");
    expect(setup.state).toBe("rolled-back");
    expect(states()).toMatchObject({ install: "done", claude: "done", idle: "done", start: "done", check: "failed", rollback: "done" });
    expect(setup.steps.find((s) => s.step === "check")?.error).toBe(`Realm there is ${version}, and this Mac's is ${NEWER}`);

    expect((await on("readlink .realm/app/current")).endsWith(`/.realm/app/${version}`)).toBe(true);
    expect((await on("ls -A .realm/app")).split("\n").sort()).toEqual([version, "current"].sort());
    expect(await on("systemctl --user is-active realm.service")).toBe("active");
    expect(await on("systemctl --user cat realm.service | grep ^ExecStart=")).not.toContain(NEWER);
    expect(await systemInfoThrough(tunnels, "h1", (await tokens.get("h1"))!)).toMatchObject({ version });

    const log = logFile();
    expect(log).toContain("idle: done, no turn running there");
    expect(log).toContain(`start: Realm ${NEWER} in place of ${version}, which is kept to go back to`);
    expect(log).toContain(`check: failed: Realm there is ${version}, and this Mac's is ${NEWER}`);
    expect(log).toContain(`rollback: done, back on Realm ${version}`);
  });

  it("reads the version and protocol there as older than a newer Mac's, and keeps saying the update was rolled back", async () => {
    const r = runner(files, NEWER);
    expect(await r.version("h1")).toMatchObject({ version, fit: "older" });
    expect(store.setup("h1").state).toBe("rolled-back");
  });

  it("leaves a file on the computer as it was when a copy to it is cut off halfway", async () => {
    const local = join(home, "big.bin");
    writeFileSync(local, Buffer.alloc(32 * 1024 * 1024, 7));
    await on("printf 'the copy before' > put-test.bin");
    const ac = new AbortController();
    const copying = sshShell(link).put(local, "put-test.bin", { signal: ac.signal, onProgress: (done, total) => { if (done >= total / 2) ac.abort(); } });
    await expect(copying).rejects.toMatchObject({ code: "STEP_STOPPED" });
    // The remote command ends on its own once sshd closes its stdin.
    await expect.poll(() => exists("put-test.bin.part"), { timeout: 10_000 }).toBe(false);
    expect(await on("cat put-test.bin")).toBe("the copy before");
  });

  it("powers itself off through sudo once no turn and no client have been there for the minutes Check gave it", async () => {
    // Only the poweroff is stubbed: sudo's secure_path finds this systemctl before the real one, and
    // it records the call and passes every other one on.
    const stub = '#!/bin/sh\nif [ "$1" = poweroff ]; then echo "$(id -u) $*" >> /var/tmp/realm-poweroff; exit 0; fi\nexec /usr/bin/systemctl "$@"\n';
    await on(`echo ${Buffer.from(stub).toString("base64")} | base64 -d | sudo -n tee /usr/local/sbin/systemctl >/dev/null && sudo -n chmod 755 /usr/local/sbin/systemctl && sudo -n rm -f /var/tmp/realm-poweroff`);
    try {
      const told = Date.now();
      const r = runner(files, version, {
        idleStop: async (hostId) => {
          await callThrough(tunnels, hostId, (await tokens.get(hostId))!, "settings.set", idleStopSetting(1));
          return 1;
        },
      });
      // The run before this one was an update, so Check is tried again as one.
      r.start("h1", "update", "check");
      await r.settled("h1");
      expect(states()).toMatchObject({ check: "done" });
      expect(logFile()).toContain("check: stops itself after 1 min with no turn and no client");
      expect(await exists("/var/tmp/realm-poweroff")).toBe(false);

      await expect.poll(() => on("cat /var/tmp/realm-poweroff 2>/dev/null || true"), { timeout: 180_000, interval: 5_000 }).toBe("0 poweroff");
      const quietMs = Date.now() - told;
      console.log(`idle stop: poweroff recorded ${Math.round(quietMs / 1000)} s after Check, as uid 0`);
      expect(quietMs).toBeGreaterThanOrEqual(60_000);
      expect(await on("systemctl --user is-active realm.service")).toBe("active");
    } finally {
      await callThrough(tunnels, "h1", (await tokens.get("h1"))!, "settings.set", idleStopSetting(null)).catch(() => {});
      await on("sudo -n rm -f /usr/local/sbin/systemctl");
    }
  });
});
