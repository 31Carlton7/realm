import { execFile } from "node:child_process";
import { appendFileSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { promisify } from "node:util";
import { tempDir } from "@realm/test-utils";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { KnownHosts } from "./known-hosts";
import { memorySecrets } from "./secrets";
import { SSH, sshArgv, type SshLink } from "./ssh";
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
      hostId: "h1", target: { host, port: Number(port), user: "realm" }, identityFile: await agent.add("h1"),
      agentSocket: agent.socket, knownHosts: known.file, userConfig: join(dir, "config"),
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

  it("forwards no agent even when the person's config turns forwarding on", async () => {
    known.pin("h1", [hostKey]);
    writeFileSync(join(dir, "config"), `Host box\n  HostName ${host}\n  Port ${port}\n  User realm\n  ForwardAgent yes\n`);
    const alias = { ...link, target: { ...link.target, alias: "box" } };
    // SSH_AUTH_SOCK names an agent ssh could forward, so only `ForwardAgent=no` keeps it on this Mac.
    const { stdout } = await ssh(alias, 'echo "agent:${SSH_AUTH_SOCK:-none}"', { SSH_AUTH_SOCK: agent.socket });
    expect(stdout.trim()).toBe("agent:none");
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
});
