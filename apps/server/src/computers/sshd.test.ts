import { execFile } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { tempDir } from "@realm/test-utils";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkExisting, fingerprint, scannedKeys } from "./existing";
import { HostKeyTrust } from "./host-key";
import { KnownHosts } from "./known-hosts";
import { memorySecrets } from "./secrets";
import { SSH, sshArgv, sshRoute, type SshLink } from "./ssh";
import { SshAgent, makeSshKey, sshKeyService } from "./ssh-keys";
import { TunnelManager } from "./tunnels";

/**
 * The SSH layer against a real sshd: the SSH layer workflow starts one in a container and names it in
 * REALM_SSHD (`host:port`), with REALM_SSHD_KEYS the folder its `AuthorizedKeysFile` is in. Skipped
 * everywhere else. Everything Realm writes goes in a scratch folder; the real Keychain and ~/.ssh are
 * never read.
 */
const sshd = process.env.REALM_SSHD;
const run = promisify(execFile);

describe.skipIf(!sshd)("the SSH layer against an sshd", () => {
  const [host, port] = (sshd ?? ":").split(":") as [string, string];
  const dir = tempDir("realm-sshd-");
  const secrets = memorySecrets();
  const agent = new SshAgent(join(dir, "run"), secrets);
  const known = new KnownHosts(join(dir, "ssh"));
  let link: SshLink;
  let hostKey: string;
  /** A real ed25519 key that is not the computer's. */
  let otherKey: string;
  let tunnels: TunnelManager | null = null;

  beforeAll(async () => {
    const pub = await makeSshKey("h1", secrets, dir);
    appendFileSync(join(process.env.REALM_SSHD_KEYS!, "authorized_keys"), `${pub}\n`);
    const scan = await run("/usr/bin/ssh-keyscan", ["-p", port, "-t", "ed25519", host]);
    await run("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(dir, "other")]);
    otherKey = readFileSync(join(dir, "other.pub"), "utf8").trim();
    hostKey = scan.stdout.split("\n").find((l) => l.includes("ssh-ed25519"))!.split(" ").slice(1).join(" ");
    link = {
      hostId: "h1", route: { host, port: Number(port), user: "realm" }, identityFile: await agent.add("h1"),
      agentSocket: agent.socket, knownHosts: known.file,
    };
  });

  afterAll(() => {
    tunnels?.closeAll();
    agent.stop();
  });

  const ssh = (l: SshLink, command: string, env: NodeJS.ProcessEnv = {}) => run(SSH, sshArgv(l, [], command), { env: { PATH: process.env.PATH, ...env } });

  it("keeps the private key only in the secret store, with its public line commented for Remove", async () => {
    expect(secrets.items.get(sshKeyService("h1"))).toMatch(/BEGIN OPENSSH PRIVATE KEY/);
    expect(readdirSync(dir).filter((f) => f.startsWith("realm-key-"))).toEqual([]);
    expect(statSync(agent.socket).mode & 0o077).toBe(0);
  });

  it("refuses a computer whose key is not pinned, and one whose key differs from the pinned one", async () => {
    known.forget("h1");
    await expect(ssh(link, "true")).rejects.toMatchObject({ stderr: expect.stringMatching(/Host key verification failed/) });
    known.pin("h1", [otherKey]);
    await expect(ssh(link, "true")).rejects.toMatchObject({ stderr: expect.stringMatching(/REMOTE HOST IDENTIFICATION HAS CHANGED/) });

    known.pin("h1", [hostKey]);
    expect((await ssh(link, "whoami")).stdout.trim()).toBe("realm");
  });

  it("forwards no agent and leaves no shared connection behind, whatever the person's config for the alias says", async () => {
    known.pin("h1", [hostKey]);
    writeFileSync(join(dir, "config"), [
      "Host box", `  HostName ${host}`, `  Port ${port}`, "  User realm", "  ForwardAgent yes",
      `  IdentityFile ${join(dir, "other")}`, "  LocalForward 127.0.0.1:7001 127.0.0.1:22", "  RemoteForward 7002 127.0.0.1:22",
      "  ControlMaster auto", `  ControlPath ${join(dir, "cm-%C")}`, "  ControlPersist 10m", "",
    ].join("\n"));
    const alias = { ...link, route: await sshRoute({ host: "unused", port: 22, user: "unused", alias: "box" }, join(dir, "config")) };
    // SSH_AUTH_SOCK names an agent ssh could forward, so only `ForwardAgent=no` keeps it on this Mac.
    const { stdout } = await ssh(alias, 'echo "agent:${SSH_AUTH_SOCK:-none}"', { SSH_AUTH_SOCK: agent.socket });
    expect(stdout.trim()).toBe("agent:none");
    expect(readdirSync(dir).filter((f) => f.startsWith("cm-"))).toEqual([]);
  });

  describe("a computer the person has, before Realm's key is on it", () => {
    /** The person's home: their own key, which the computer takes, in an alias of their config. */
    const userHome = join(dir, "person");
    const sshDir = join(userHome, ".ssh");
    const target = { host: "unused", port: 22, user: "unused", alias: "lab" };
    const knownHostsLine = () => `[${host}]:${port} ${hostKey}\n`;

    beforeAll(async () => {
      mkdirSync(sshDir, { recursive: true });
      await run("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(sshDir, "mine")]);
      appendFileSync(join(process.env.REALM_SSHD_KEYS!, "authorized_keys"), readFileSync(join(sshDir, "mine.pub"), "utf8"));
      writeFileSync(join(sshDir, "config"), ["Host lab", `  HostName ${host}`, `  Port ${port}`, "  User realm", `  IdentityFile ${join(sshDir, "mine")}`, ""].join("\n"));
    });

    it("logs in with the person's key when their known_hosts knows the computer, and says what it runs", async () => {
      writeFileSync(join(sshDir, "known_hosts"), knownHostsLine());
      const seen = await checkExisting(target, userHome);
      expect(seen).toMatchObject({ answered: true, keySource: "known_hosts", problem: null, fingerprints: [fingerprint(hostKey)] });
      expect(seen.system).toMatch(/^Linux /);
    });

    it("reads a new computer's key without logging in, and logs in once that key is trusted", async () => {
      writeFileSync(join(sshDir, "known_hosts"), "");
      const first = await checkExisting(target, userHome);
      expect(first).toMatchObject({ answered: false, keySource: "scanned", problem: null });
      expect(first.hostKeys).toContain(hostKey);
      expect(await checkExisting(target, userHome, first.hostKeys)).toMatchObject({ answered: true, keySource: "trusted" });
    });

    it("refuses a key that is not the computer's, and a login none of the person's keys opens", async () => {
      expect(await checkExisting(target, userHome, [otherKey])).toMatchObject({ answered: false, problem: expect.stringMatching(/different host key/) });
      writeFileSync(join(sshDir, "known_hosts"), knownHostsLine());
      const stranger = { host, port: Number(port), user: "nobody" };
      expect(await checkExisting(stranger, userHome)).toMatchObject({ answered: false, problem: expect.stringMatching(/None of your SSH keys worked/) });
    });

    it("sets up with the person's keys instead of Realm's when the link says so", async () => {
      known.pin("h1", [hostKey]);
      const own = { ...link, own: { identityFiles: [join(dir, "other")], agent: null, identitiesOnly: true } };
      await expect(ssh(own, "true")).rejects.toMatchObject({ stderr: expect.stringMatching(/Permission denied/) });
      expect((await ssh({ ...link, own: { identityFiles: [join(sshDir, "mine")], agent: null, identitiesOnly: true } }, "whoami")).stdout.trim()).toBe("realm");
    });
  });

  it("opens a tunnel to a port on the computer's own loopback, and refuses one whose key changed", async () => {
    known.pin("h1", [hostKey]);
    tunnels = new TunnelManager({ resolve: async () => ({ link, remotePort: 22 }) });
    const local = await tunnels.port("h1");
    const banner = await new Promise<string>((resolve, reject) => {
      const socket = connect(local, "127.0.0.1");
      socket.once("data", (b) => { socket.destroy(); resolve(b.toString()); });
      socket.once("error", reject);
    });
    expect(banner).toMatch(/^SSH-2\.0-/);
    tunnels.close("h1");

    known.pin("h1", [otherKey]);
    await expect(tunnels.port("h1")).rejects.toMatchObject({ code: "HOST_IDENTITY_CHANGED" });
    tunnels.close("h1");
  });

  it("shows a changed key read without logging in, pins only the key shown, and the same tunnels connect after", async () => {
    known.pin("h1", [otherKey]);
    tunnels = new TunnelManager({ resolve: async () => ({ link, remotePort: 22 }) });
    const open = tunnels;
    await expect(open.port("h1")).rejects.toMatchObject({ code: "HOST_IDENTITY_CHANGED" });
    const log: string[] = [];
    const trust = new HostKeyTrust({
      identityRefused: (id) => open.refusal(id)?.code === "HOST_IDENTITY_CHANGED",
      pinned: (id) => known.keys(id),
      scan: () => scannedKeys(link.route),
      providerKeys: async () => [],
      pin: (id, keys) => known.pin(id, keys),
      log: (_id, line) => log.push(line),
      retry: (id) => open.close(id, "closed: a new host key was trusted"),
    });

    const seen = await trust.check("h1");
    expect(seen.trusted.map((k) => k.fingerprint)).toEqual([fingerprint(otherKey)]);
    expect(seen.offered.map((k) => k.fingerprint)).toContain(fingerprint(hostKey));
    await expect(trust.trust("h1", [otherKey])).rejects.toMatchObject({ code: "HOST_KEY_CHANGED_AGAIN" });
    expect(known.keys("h1")).toEqual([otherKey.split(" ").slice(0, 2).join(" ")]);

    await trust.trust("h1", seen.offered.map((k) => k.line));
    expect(log).toEqual([expect.stringContaining(`was ${fingerprint(otherKey)}, now `)]);
    expect(typeof (await open.port("h1"))).toBe("number");
    open.close("h1");
  });
});
