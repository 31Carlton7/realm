import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { createServer, type Server } from "node:net";
import { PassThrough } from "node:stream";
import { afterEach, expect, it } from "vitest";
import type { SshLink } from "./ssh";
import { TunnelManager, type TunnelTarget } from "./tunnels";

const link = (host: string): SshLink => ({
  hostId: "h1", target: { host, port: 22, user: "realm" }, identityFile: "/k.pub", agentSocket: "/a.sock", knownHosts: "/kh", userConfig: "/cfg",
});

type Fake = { args: string[]; drop(): void };

/** A stand-in for `/usr/bin/ssh`: "up" listens on the `-L` port as ssh would, "changed" prints what
 *  ssh prints for a host key that is not the pinned one and exits, "down" exits at once. */
function fakeSsh(behaviours: Array<"up" | "changed" | "down">) {
  const spawned: Fake[] = [];
  const spawn = (args: string[]): ChildProcess => {
    const behaviour = behaviours[Math.min(spawned.length, behaviours.length - 1)]!;
    const stderr = new PassThrough();
    const child = Object.assign(new EventEmitter(), { stderr }) as unknown as ChildProcess;
    let server: Server | null = null;
    const exit = (code: number | null) => { server?.close(); server = null; child.emit("exit", code); };
    child.kill = () => { exit(null); return true; };
    spawned.push({ args, drop: () => exit(255) });
    const local = Number(args[args.indexOf("-L") + 1]!.split(":")[1]);
    setTimeout(() => {
      if (behaviour === "up") {
        server = createServer((s) => s.end()).listen(local, "127.0.0.1");
      } else {
        if (behaviour === "changed") stderr.write("@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@\nHost key verification failed.\n");
        setTimeout(() => exit(255), 5);
      }
    }, 5);
    return child;
  };
  return { spawned, spawn };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

let manager: TunnelManager | null = null;
afterEach(() => { manager?.closeAll(); manager = null; });

it("opens one ssh -L per computer, with agent forwarding off, and gives the same port while it is up", async () => {
  const ssh = fakeSsh(["up"]);
  manager = new TunnelManager({ resolve: async () => ({ link: link("10.0.0.5"), remotePort: 4318 }), spawn: ssh.spawn });
  const port = await manager.port("h1");
  expect(await manager.port("h1")).toBe(port);
  expect(ssh.spawned).toHaveLength(1);
  const { args } = ssh.spawned[0]!;
  expect(args).toContain("ForwardAgent=no");
  expect(args.slice(args.indexOf("-N"), args.indexOf("-N") + 3)).toEqual(["-N", "-L", `127.0.0.1:${port}:127.0.0.1:4318`]);
});

it("redials a dropped tunnel with backoff, asking for the address again", async () => {
  const ssh = fakeSsh(["up", "down", "up"]);
  const asked: string[] = [];
  const addresses = ["10.0.0.5", "10.0.0.9", "10.0.0.9"];
  manager = new TunnelManager({
    resolve: async (): Promise<TunnelTarget> => { const host = addresses[asked.length]!; asked.push(host); return { link: link(host), remotePort: 4318 }; },
    spawn: ssh.spawn, backoffMs: [20, 40],
  });
  manager.hold("h1");
  await manager.port("h1");
  ssh.spawned[0]!.drop();
  await sleep(400);
  expect(ssh.spawned).toHaveLength(3);
  expect(asked).toEqual(["10.0.0.5", "10.0.0.9", "10.0.0.9"]);
  expect(ssh.spawned[2]!.args).toContain("10.0.0.9");
  expect(typeof (await manager.port("h1"))).toBe("number");
  expect(ssh.spawned).toHaveLength(3);
});

it("never redials a computer whose host key changed, until it is opened again", async () => {
  const ssh = fakeSsh(["changed", "up"]);
  manager = new TunnelManager({ resolve: async () => ({ link: link("10.0.0.5"), remotePort: 4318 }), spawn: ssh.spawn, backoffMs: [10] });
  await expect(manager.port("h1")).rejects.toMatchObject({ code: "HOST_IDENTITY_CHANGED", message: "This computer's identity changed" });
  await sleep(80);
  manager.wake();
  await expect(manager.port("h1")).rejects.toMatchObject({ code: "HOST_IDENTITY_CHANGED" });
  expect(ssh.spawned).toHaveLength(1);

  manager.close("h1");
  expect(typeof (await manager.port("h1"))).toBe("number");
});

it("closes a tunnel nothing holds once it has been idle, and keeps one that is held", async () => {
  const ssh = fakeSsh(["up"]);
  manager = new TunnelManager({ resolve: async () => ({ link: link("10.0.0.5"), remotePort: 4318 }), spawn: ssh.spawn, idleMs: 200 });
  manager.hold("h1");
  const port = await manager.port("h1");
  await sleep(400);
  expect(await manager.port("h1")).toBe(port);
  expect(ssh.spawned).toHaveLength(1);

  manager.release("h1");
  await sleep(400);
  await manager.port("h1");
  expect(ssh.spawned).toHaveLength(2);
});
