import { execFile } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { tempDir } from "@realm/test-utils";
import { describe, expect, it } from "vitest";
import { SSH, ownIdentity, sshArgv, sshRoute, type SshLink, type SshRoute } from "./ssh";

const link = (dir: string, route: SshRoute = { host: "10.0.0.5", port: 2222, user: "realm" }): SshLink => ({
  hostId: "h1", route, identityFile: join(dir, "h1.pub"), agentSocket: join(dir, "agent.sock"), knownHosts: join(dir, "known_hosts"),
});

/** What ssh would do with these arguments, from `ssh -G`, which resolves the config and connects to
 *  nothing. A key ssh lists more than once (identityfile, localforward) keeps every value. */
async function resolved(args: string[]): Promise<Map<string, string[]>> {
  const { stdout } = await promisify(execFile)(SSH, ["-G", ...args]);
  const got = new Map<string, string[]>();
  for (const line of stdout.split("\n").filter(Boolean)) {
    const key = line.slice(0, line.indexOf(" "));
    got.set(key, [...(got.get(key) ?? []), line.slice(line.indexOf(" ") + 1)]);
  }
  return got;
}

it("reads no config, joins no shared connection, and ends its options with -- before the destination", () => {
  const args = sshArgv(link("/r"), ["-N"], "true");
  expect(args.slice(0, 2)).toEqual(["-F", "/dev/null"]);
  expect(args).toContain("ControlMaster=no");
  expect(args).toContain("ControlPath=none");
  expect(args.slice(-8)).toEqual(["-N", "-p", "2222", "-l", "realm", "--", "10.0.0.5", "true"]);
  expect(sshArgv(link("/r", { host: "10.0.0.5", port: 22, user: "realm", jump: "ops@10.0.0.9:2201" })).slice(-8, -6)).toEqual(["-J", "ops@10.0.0.9:2201"]);
});

describe.skipIf(!existsSync(SSH))("against the system ssh", () => {
  const dir = tempDir("realm-ssh-");
  const config = join(dir, "config");
  writeFileSync(config, [
    "Host box", "  HostName 10.0.0.7", "  Port 2200", "  User me", "  ProxyJump bastion,jump.example",
    "  ForwardAgent yes", "  StrictHostKeyChecking no", "  IdentitiesOnly no", "  IdentityAgent /elsewhere.sock", "  UserKnownHostsFile /dev/null",
    "  GlobalKnownHostsFile /etc/elsewhere", "  IdentityFile ~/.ssh/other_key",
    "  LocalForward 127.0.0.1:7001 127.0.0.1:22", "  RemoteForward 7002 127.0.0.1:22", "  DynamicForward 7003",
    "Host bastion", "  HostName 10.0.0.9", "  User ops", "  Port 2201",
    "Host piped", "  HostName 10.0.0.8", "  ProxyCommand nc %h %p",
    "Host hop-piped", "  HostName 10.0.0.10", "  ProxyJump piped",
    "Host strict", "  HostName 10.0.0.11", "  IdentitiesOnly yes", "  IdentityFile /keys/strict",
    "Host *", "  ControlMaster auto", `  ControlPath ${dir}/cm-%C`, "  ControlPersist 10m", "",
  ].join("\n"));

  it("takes only an alias's HostName, Port, User and ProxyJump, each hop resolved through the same config", async () => {
    expect(await sshRoute({ host: "x", port: 22, user: "x", alias: "box" }, config))
      .toEqual({ host: "10.0.0.7", port: 2200, user: "me", jump: `ops@10.0.0.9:2201,${process.env.USER}@jump.example:22` });
    expect(await sshRoute({ host: "10.0.0.5", port: 2222, user: "realm" }, config)).toEqual({ host: "10.0.0.5", port: 2222, user: "realm" });
  });

  it("refuses an alias that needs a ProxyCommand, on the alias or one of its hops", async () => {
    await expect(sshRoute({ host: "x", port: 22, user: "x", alias: "piped" }, config)).rejects.toMatchObject({ code: "HOST_ALIAS_REFUSED", message: expect.stringMatching(/ProxyCommand/) });
    await expect(sshRoute({ host: "x", port: 22, user: "x", alias: "hop-piped" }, config)).rejects.toMatchObject({ code: "HOST_ALIAS_REFUSED" });
  });

  it("keeps the person's forwards, keys, shared connections and host key settings out, whatever their config says", async () => {
    const route = await sshRoute({ host: "x", port: 22, user: "x", alias: "box" }, config);
    const got = await resolved(sshArgv(link(dir, route), ["-N", "-L", "127.0.0.1:7100:127.0.0.1:4318"]));
    expect(got.get("forwardagent")).toEqual(["no"]);
    expect(got.get("stricthostkeychecking")).toEqual(["true"]);
    expect(got.get("identitiesonly")).toEqual(["yes"]);
    expect(got.get("identityagent")).toEqual([join(dir, "agent.sock")]);
    expect(got.get("identityfile")).toEqual([join(dir, "h1.pub")]);
    expect(got.get("userknownhostsfile")).toEqual([join(dir, "known_hosts")]);
    expect(got.get("globalknownhostsfile")).toEqual(["/dev/null"]);
    expect(got.get("hostkeyalias")).toEqual(["realm-h1"]);
    expect(got.get("controlmaster")).toEqual(["false"]);
    expect(got.get("controlpath")).toBeUndefined();
    expect(got.get("controlpersist")).toEqual(["no"]);
    expect(got.get("localforward")).toEqual(["[127.0.0.1]:7100 [127.0.0.1]:4318"]);
    expect(got.get("remoteforward")).toBeUndefined();
    expect(got.get("dynamicforward")).toBeUndefined();
    expect(["hostname", "port", "user", "proxyjump"].map((k) => got.get(k)?.[0])).toEqual(["10.0.0.7", "2200", "me", route.jump]);
  });

  it("offers the person's own keys instead of Realm's for a computer Realm's key is not on yet, still pinned and forwarding nothing", async () => {
    const route = await sshRoute({ host: "x", port: 22, user: "x", alias: "box" }, config);
    const got = await resolved(sshArgv({ ...link(dir, route), own: { identityFiles: ["/keys/mine", "/keys/other"], agent: null, identitiesOnly: true } }, [], "true"));
    expect(got.get("identityfile")).toEqual(["/keys/mine", "/keys/other"]);
    expect(got.get("identityagent")).toBeUndefined();
    expect(got.get("identitiesonly")).toEqual(["yes"]);
    expect(got.get("forwardagent")).toEqual(["no"]);
    expect(got.get("userknownhostsfile")).toEqual([join(dir, "known_hosts")]);
    const withAgent = await resolved(sshArgv({ ...link(dir, route), own: { identityFiles: [], agent: "/run/their.sock", identitiesOnly: true } }));
    expect(withAgent.get("identityagent")).toEqual(["/run/their.sock"]);
  });

  it("offers keys held only in the person's agent when their config leaves IdentitiesOnly off", async () => {
    const target = { host: "x", port: 22, user: "x", alias: "box" };
    const own = await ownIdentity(target, config);
    expect(own).toMatchObject({ agent: "/elsewhere.sock", identitiesOnly: false });
    const got = await resolved(sshArgv({ ...link(dir, await sshRoute(target, config)), own }));
    expect(got.get("identitiesonly")).toEqual(["no"]);
    expect(got.get("identityagent")).toEqual(["/elsewhere.sock"]);
  });

  it("keeps IdentitiesOnly on for the person's keys when their config turns it on", async () => {
    const target = { host: "x", port: 22, user: "x", alias: "strict" };
    const own = await ownIdentity(target, config);
    expect(own).toMatchObject({ identityFiles: ["/keys/strict"], identitiesOnly: true });
    const got = await resolved(sshArgv({ ...link(dir, await sshRoute(target, config)), own }));
    expect(got.get("identitiesonly")).toEqual(["yes"]);
  });
});
