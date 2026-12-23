import { execFile } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { tempDir } from "@realm/test-utils";
import { describe, expect, it } from "vitest";
import { SSH, sshArgv, type SshLink } from "./ssh";

const link = (dir: string, alias?: string): SshLink => ({
  hostId: "h1", target: { host: "10.0.0.5", port: 2222, user: "realm", alias },
  identityFile: join(dir, "h1.pub"), agentSocket: join(dir, "agent.sock"), knownHosts: join(dir, "known_hosts"), userConfig: join(dir, "config"),
});

/** What ssh would do with these arguments, from `ssh -G`, which resolves the config and connects to nothing. */
async function resolved(args: string[]): Promise<Map<string, string>> {
  const { stdout } = await promisify(execFile)(SSH, ["-G", ...args]);
  return new Map(stdout.split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf(" ")), l.slice(l.indexOf(" ") + 1)]));
}

it("reads no config for a typed address, and the person's config only for one of its aliases", () => {
  const dir = "/r";
  expect(sshArgv(link(dir)).slice(-7)).toEqual(["-F", "/dev/null", "-p", "2222", "-l", "realm", "10.0.0.5"]);
  expect(sshArgv(link(dir, "box"), ["-N"], "true").slice(-5)).toEqual(["-N", "-F", "/r/config", "box", "true"]);
});

describe.skipIf(!existsSync(SSH))("against the system ssh", () => {
  it("keeps agent forwarding off, the host key strict and Realm's key alone, whatever the person's config says", async () => {
    const dir = tempDir("realm-ssh-");
    writeFileSync(join(dir, "config"), [
      "Host box", "  HostName 10.0.0.7", "  Port 2200", "  User me", "  ProxyJump jump.example",
      "  ForwardAgent yes", "  StrictHostKeyChecking no", "  IdentitiesOnly no", "  IdentityAgent /elsewhere.sock", "  UserKnownHostsFile /dev/null", "",
    ].join("\n"));
    const got = await resolved(sshArgv(link(dir, "box")));
    expect(got.get("forwardagent")).toBe("no");
    expect(got.get("stricthostkeychecking")).toBe("true");
    expect(got.get("identitiesonly")).toBe("yes");
    expect(got.get("identityagent")).toBe(join(dir, "agent.sock"));
    expect(got.get("userknownhostsfile")).toBe(join(dir, "known_hosts"));
    expect(got.get("hostkeyalias")).toBe("realm-h1");
    expect([got.get("hostname"), got.get("port"), got.get("user"), got.get("proxyjump")]).toEqual(["10.0.0.7", "2200", "me", "jump.example"]);
  });
});
