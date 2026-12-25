import { execFileSync, spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FakeAdapter } from "@realm/adapters";
import type { ComputerSetup, Session } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { createApp, type App } from "../app";
import type { Gcloud } from "../cloud/gcp";
import { connect } from "../ctl/client";
import { runCtl } from "../ctl/commands";
import { waitFor } from "../test-utils";
import type { Shell } from "./driver";
import { memorySecrets } from "./secrets";

const apps: App[] = [];
const children: ReturnType<typeof spawn>[] = [];
afterEach(async () => {
  for (const c of children.splice(0)) c.kill();
  for (const a of apps.splice(0)) await a.close().catch(() => {});
});

/** The computer's own Realm: a realm-server on its own home, listening where the tunnel ends. */
async function bootComputer() {
  const home = tempDir("realm-computer-");
  const app = await createApp({
    home, port: 0, token: "daemon-token",
    adapters: { fake: new FakeAdapter({ script: [{ on: "go", emit: [{ kind: "text", text: "ran on the computer" }] }] }) },
    access: { listen: { host: "127.0.0.1", port: 0, tls: null, allowPlaintext: true }, sweepMs: 50 },
  });
  apps.push(app);
  writeFileSync(join(home, "daemon.json"), JSON.stringify({ port: app.port, token: "daemon-token" }));
  const out: string[] = [];
  await runCtl(["token", "create", "mac", "--json", "--home", home], { out: (s) => out.push(s), err: () => {}, env: {}, cwd: "/", connect, serve: async () => {} });
  return { port: app.access!.port, token: JSON.parse(out[0]!).token as string };
}

const PROBE_OUT = [
  "Linux x86_64", "---", "ID=debian", "---", "1000", "---", "/dev/sda1 100000000 2000000 90000000 3% /home", "---",
  "ldd (Debian GLIBC 2.36-9) 2.36", "---", "/usr/bin/systemctl", "",
].join("\n");

/** A Debian computer with Realm already installed, whose `token create` hands out `token`. */
function computerShell(token: string): Shell {
  const replies: [RegExp, string][] = [
    [/^uname -sm/, PROBE_OUT],
    [/^printf %s "\$HOME"/, "/home/realm"],
    [/service install/, JSON.stringify({ file: "/home/realm/.config/systemd/user/realm.service", linger: "on" })],
    [/token create/, JSON.stringify({ token })],
  ];
  return {
    async run(cmd) { return { code: 0, stdout: replies.find(([re]) => re.test(cmd))?.[1] ?? "", stderr: "" }; },
    async put() {},
    async close() {},
  };
}

/** `ssh -N -L`, as a forwarder from the tunnel's local port straight to the computer's Realm. */
const FORWARD = `const net = require("node:net"); const [from, to] = process.argv.slice(1).map(Number);
net.createServer((a) => { const b = net.connect(to, "127.0.0.1"); a.pipe(b); b.pipe(a); a.on("error", () => b.destroy()); b.on("error", () => a.destroy()); }).listen(from, "127.0.0.1");`;
function tunnelTo(port: number) {
  return (args: string[]) => {
    const local = args[args.indexOf("-L") + 1]!.split(":")[1]!;
    const child = spawn(process.execPath, ["-e", FORWARD, local, String(port)], { stdio: ["ignore", "ignore", "pipe"] });
    children.push(child);
    return child;
  };
}

function hostKey(): string {
  const dir = tempDir("realm-hostkey-");
  execFileSync("/usr/bin/ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", join(dir, "hk")]);
  return readFileSync(join(dir, "hk.pub"), "utf8").trim().split(" ").slice(0, 2).join(" ");
}

/** A project whose VM runs at once, with its host key in guest attributes. */
function gcloud(key: string): Gcloud {
  return async (args) => {
    const said = args.join(" ");
    if (said.startsWith("auth list")) return [{ account: "someone@example.com", status: "ACTIVE" }];
    if (said.startsWith("compute instances describe")) return { status: "RUNNING", networkInterfaces: [{ accessConfigs: [{ natIP: "192.0.2.9" }] }] };
    if (said.startsWith("compute instances get-guest-attributes")) {
      const [type, value] = key.split(" ");
      return [{ key: type, value }];
    }
    return null;
  };
}

async function bootMac(
  computer: { port: number; token: string },
  o: { gcloud?: Gcloud; home?: string; secrets?: ReturnType<typeof memorySecrets> } = {},
) {
  const { home = tempDir("realm-mac-"), secrets = memorySecrets(), ...extra } = o;
  const app = await createApp({
    home, port: 0, token: "mac-token", userHome: tempDir("realm-user-"), computerSecrets: secrets,
    adapters: { fake: new FakeAdapter({ script: [] }) },
    ssh: { shell: async () => computerShell(computer.token), spawn: tunnelTo(computer.port), answers: async () => true },
    ...extra,
  });
  apps.push(app);
  return { app, home, secrets, c: await connect({ kind: "url", url: `ws://127.0.0.1:${app.port}`, token: "mac-token", ca: null, allowPlaintext: false }) };
}

/** Waits out setup, then runs a turn there from this Mac. */
async function setUpAndRunATurn(app: App, c: Awaited<ReturnType<typeof connect>>, hostId: string) {
  const setup = () => c.call<ComputerSetup>("computers.setup.get", { id: hostId });
  await waitFor(async () => !["setting-up", "not-set-up"].includes((await setup()).state), { timeout: 20_000 });
  // This build pins no claude to install there, and a computer without it still runs Codex.
  const done = await setup();
  expect(done.steps.filter((s) => s.state === "failed" && s.step !== "claude")).toEqual([]);
  expect(done.state).toBe("ready");

  const { hosts } = await c.call<{ hosts: { id: string; available: boolean }[] }>("hosts.list");
  expect(hosts.find((h) => h.id === hostId)?.available).toBe(true);

  const profile = await c.call<{ id: string }>("profiles.create", { name: "W" });
  const space = await c.call<{ id: string }>("spaces.create", { profileId: profile.id, name: "S" });
  const { session } = await c.call<{ session: Session }>("sessions.create", { spaceId: space.id, agentKind: "fake", host: hostId });
  await c.call("sessions.send", { id: session.id, text: "go" });
  await waitFor(() => JSON.stringify(app.sessions.events(session.id, 0, 1000)).includes("ran on the computer"), { timeout: 15_000 });
}

describe("a computer set up over SSH", () => {
  it("is reached through its tunnel once a Google Cloud machine's setup finishes", { timeout: 60_000 }, async () => {
    const computer = await bootComputer();
    const { app, c } = await bootMac(computer, { gcloud: gcloud(hostKey()) });
    try {
      await c.call("cloud.gcp.choose", { billingAccount: "000000-AAAAAA-000000", project: "realm-hosts" });
      const { hosts } = await c.call<{ hosts: { id: string }[] }>("cloud.hosts.add", { provider: "gcp", spaceId: null });
      await setUpAndRunATurn(app, c, hosts[0]!.id);
    } finally {
      c.close();
    }
  });

  it("is reached through its tunnel once setup of a computer the person has finishes", { timeout: 60_000 }, async () => {
    const computer = await bootComputer();
    const { app, home, secrets, c } = await bootMac(computer);
    let hostId: string;
    try {
      hostId = (await c.call<{ hostId: string }>("computers.add", { name: "lab", spaceId: null, ssh: { host: "192.0.2.4", port: 22, user: "dev" }, hostKeys: [hostKey()] })).hostId;
      await setUpAndRunATurn(app, c, hostId);
    } finally {
      c.close();
    }

    // Its token is in the Keychain, so it stays available after Realm restarts.
    await app.close();
    apps.splice(apps.indexOf(app), 1);
    const again = await bootMac(computer, { home, secrets });
    try {
      await waitFor(async () => (await again.c.call<{ hosts: { id: string; available: boolean }[] }>("hosts.list")).hosts.find((h) => h.id === hostId)?.available === true);
    } finally {
      again.c.close();
    }
  });
});
