import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { createServer, type Server } from "node:net";
import { PassThrough } from "node:stream";
import { afterEach, expect, it } from "vitest";
import { CtlError } from "../ctl/errors";
import type { SshLink } from "./ssh";
import { TunnelManager, type TunnelTarget } from "./tunnels";

const link = (host: string): SshLink => ({
  hostId: "h1", route: { host, port: 22, user: "realm" }, identityFile: "/k.pub", agentSocket: "/a.sock", knownHosts: "/kh",
});

type Fake = { args: string[]; drop(): void };

/** A stand-in for `/usr/bin/ssh`: "up" listens on the `-L` port as ssh would, "changed" prints what
 *  ssh prints for a host key that is not the pinned one and exits, "unpinned" what it prints for a host
 *  with no pinned key, "down" exits at once. */
function fakeSsh(behaviours: Array<"up" | "changed" | "unpinned" | "down">) {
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
        if (behaviour === "unpinned") stderr.write("No ED25519 host key is known for realm-h1 and you have requested strict checking.\nHost key verification failed.\n");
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

it("says why it refuses a computer until its tunnel is closed, and nothing for one that only dropped", async () => {
  const ssh = fakeSsh(["changed", "down"]);
  manager = new TunnelManager({ resolve: async () => ({ link: link("10.0.0.5"), remotePort: 4318 }), spawn: ssh.spawn, backoffMs: [10_000] });
  expect(manager.refusal("h1")).toBeNull();
  await expect(manager.port("h1")).rejects.toMatchObject({ code: "HOST_IDENTITY_CHANGED" });
  expect(manager.refusal("h1")).toMatchObject({ code: "HOST_IDENTITY_CHANGED" });
  manager.close("h1");
  expect(manager.refusal("h1")).toBeNull();
  manager.hold("h1");
  await expect(manager.port("h1")).rejects.toMatchObject({ code: "HOST_UNREACHABLE" });
  expect(manager.refusal("h1")).toBeNull();
});

it("keeps a changed host key's refusal after the link that needed the tunnel gives up on it", async () => {
  const ssh = fakeSsh(["changed", "up"]);
  manager = new TunnelManager({ resolve: async () => ({ link: link("10.0.0.5"), remotePort: 4318 }), spawn: ssh.spawn, backoffMs: [10] });
  const dial = () => manager!.dialThrough("h1", async () => ({ onClose: () => {}, close: () => {} }), { linger: false });
  await expect(dial()).rejects.toMatchObject({ code: "HOST_IDENTITY_CHANGED" });
  await sleep(80);
  await expect(dial()).rejects.toMatchObject({ code: "HOST_IDENTITY_CHANGED" });
  expect(ssh.spawned).toHaveLength(1);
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

it("never redials a computer whose host key Realm has not pinned, rather than trying it every 15 s", async () => {
  const ssh = fakeSsh(["unpinned"]);
  manager = new TunnelManager({ resolve: async () => ({ link: link("10.0.0.5"), remotePort: 4318 }), spawn: ssh.spawn, backoffMs: [10] });
  manager.hold("h1");
  await expect(manager.port("h1")).rejects.toMatchObject({ code: "HOST_KEY_NOT_PINNED" });
  await sleep(80);
  await expect(manager.port("h1")).rejects.toMatchObject({ code: "HOST_KEY_NOT_PINNED" });
  expect(ssh.spawned).toHaveLength(1);
});

it("never redials a computer whose alias Realm refused", async () => {
  const ssh = fakeSsh(["up"]);
  let asked = 0;
  manager = new TunnelManager({
    resolve: async () => { asked++; throw new CtlError("HOST_ALIAS_REFUSED", "piped reaches its computer through a ProxyCommand"); },
    spawn: ssh.spawn, backoffMs: [10],
  });
  manager.hold("h1");
  await expect(manager.port("h1")).rejects.toMatchObject({ code: "HOST_ALIAS_REFUSED" });
  await sleep(80);
  expect(asked).toBe(1);
  expect(ssh.spawned).toHaveLength(0);
});

it("holds the tunnel while a link dialled through it is open, and lets it go when the link closes or fails", async () => {
  const ssh = fakeSsh(["up"]);
  manager = new TunnelManager({ resolve: async () => ({ link: link("10.0.0.5"), remotePort: 4318 }), spawn: ssh.spawn, idleMs: 300 });
  const closed: Array<() => void> = [];
  const client = { onClose: (listener: () => void) => { closed.push(listener); }, close: () => {} };
  let port = 0;
  expect(await manager.dialThrough("h1", async (p) => { port = p; return client; })).toBe(client);
  await sleep(700);
  expect(await manager.port("h1")).toBe(port);
  expect(ssh.spawned).toHaveLength(1);

  for (const listener of closed) listener();
  await sleep(700);
  await manager.port("h1");
  expect(ssh.spawned).toHaveLength(2);

  await expect(manager.dialThrough("h1", async () => { throw new Error("refused"); })).rejects.toThrow("refused");
  await sleep(700);
  await manager.port("h1");
  expect(ssh.spawned).toHaveLength(3);
});

it("lets the tunnel go when Realm closes a link it dialled through it, whose close() tells no onClose listener", async () => {
  const ssh = fakeSsh(["up"]);
  manager = new TunnelManager({ resolve: async () => ({ link: link("10.0.0.5"), remotePort: 4318 }), spawn: ssh.spawn, idleMs: 300 });
  const dialled = () => {
    const closed: Array<() => void> = [];
    return { closed, onClose: (listener: () => void) => { closed.push(listener); }, close: () => {} };
  };
  const a = await manager.dialThrough("h1", async () => dialled());
  const b = await manager.dialThrough("h1", async () => dialled());
  // One link closed, then dropping as well, gives back one hold, not two: the other still holds it.
  a.close();
  for (const listener of a.closed) listener();
  await sleep(700);
  await manager.port("h1");
  expect(ssh.spawned).toHaveLength(1);

  b.close();
  await sleep(700);
  await manager.port("h1");
  expect(ssh.spawned).toHaveLength(2);
});

it("logs to the computer it is for each time its tunnel goes up or down, and why", async () => {
  const ssh = fakeSsh(["up", "down", "up"]);
  const lines: string[] = [];
  manager = new TunnelManager({ resolve: async () => ({ link: link("10.0.0.5"), remotePort: 4318 }), spawn: ssh.spawn, backoffMs: [20], idleMs: 200, log: (hostId, line) => lines.push(`${hostId} ${line}`) });
  manager.hold("h1");
  await manager.port("h1");
  ssh.spawned[0]!.drop();
  await sleep(300);
  manager.release("h1");
  await sleep(400);
  expect(lines.map((l) => l.replace(/:\d+$/, ":<port>"))).toEqual([
    "h1 tunnel up on 127.0.0.1:<port>",
    "h1 tunnel dropped: ssh stopped (exit 255)",
    "h1 tunnel failed: ssh stopped (exit 255)",
    "h1 tunnel up on 127.0.0.1:<port>",
    "h1 tunnel closed, unused for under 1 s",
  ]);
});

it("logs each tunnel it dials again when the Mac wakes", async () => {
  const ssh = fakeSsh(["up"]);
  const lines: string[] = [];
  manager = new TunnelManager({ resolve: async () => ({ link: link("10.0.0.5"), remotePort: 4318 }), spawn: ssh.spawn, log: (hostId, line) => lines.push(`${hostId} ${line}`) });
  manager.hold("h1");
  await manager.port("h1");
  manager.wake();
  await manager.port("h1");
  expect(lines.map((l) => l.replace(/:\d+$/, ":<port>"))).toEqual([
    "h1 tunnel up on 127.0.0.1:<port>",
    "h1 tunnel dialled again: the Mac woke",
    "h1 tunnel up on 127.0.0.1:<port>",
  ]);
  expect(ssh.spawned).toHaveLength(2);
});

it("closes a tunnel nothing holds when it drops, rather than redialling it, and opens it again on the next need", async () => {
  const ssh = fakeSsh(["up"]);
  const lines: string[] = [];
  manager = new TunnelManager({ resolve: async () => ({ link: link("10.0.0.5"), remotePort: 4318 }), spawn: ssh.spawn, backoffMs: [20], log: (hostId, line) => lines.push(`${hostId} ${line}`) });
  await manager.port("h1");
  ssh.spawned[0]!.drop();
  await sleep(200);
  expect(ssh.spawned).toHaveLength(1);
  expect(lines.at(-1)).toBe("h1 tunnel closed: it is down and nothing holds it");
  await manager.port("h1");
  expect(ssh.spawned).toHaveLength(2);
});

it("stops redialling once the link that held a dropped tunnel drops too", async () => {
  const ssh = fakeSsh(["up", "down"]);
  manager = new TunnelManager({ resolve: async () => ({ link: link("10.0.0.5"), remotePort: 4318 }), spawn: ssh.spawn, backoffMs: [50] });
  const closed: Array<() => void> = [];
  await manager.dialThrough("h1", async () => ({ onClose: (listener: () => void) => { closed.push(listener); }, close: () => {} }));
  ssh.spawned[0]!.drop();
  await sleep(10);
  for (const listener of closed) listener();
  await sleep(300);
  expect(ssh.spawned).toHaveLength(1);
});

it("closes the tunnel with a link that keeps its own idle wait, unless something else holds it", async () => {
  const ssh = fakeSsh(["up"]);
  const lines: string[] = [];
  manager = new TunnelManager({ resolve: async () => ({ link: link("10.0.0.5"), remotePort: 4318 }), spawn: ssh.spawn, log: (hostId, line) => lines.push(`${hostId} ${line}`) });
  const dropped: Array<() => void> = [];
  const dialled = () => ({ onClose: (listener: () => void) => { dropped.push(listener); }, close: () => {} });
  await manager.dialThrough("h1", async () => dialled(), { linger: false });
  for (const listener of dropped) listener();
  const a = await manager.dialThrough("h1", async () => dialled(), { linger: false });
  manager.hold("h1");
  a.close();
  await manager.port("h1");
  expect(ssh.spawned).toHaveLength(1);

  manager.release("h1");
  const b = await manager.dialThrough("h1", async () => dialled(), { linger: false });
  b.close();
  expect(lines.at(-1)).toBe("h1 tunnel closed with the link through it");
  await manager.port("h1");
  expect(ssh.spawned).toHaveLength(2);
});

it("leaves the next tunnel alone when a link through a closed one ends", async () => {
  const ssh = fakeSsh(["up"]);
  manager = new TunnelManager({ resolve: async () => ({ link: link("10.0.0.5"), remotePort: 4318 }), spawn: ssh.spawn, idleMs: 200 });
  const closed: Array<() => void> = [];
  await manager.dialThrough("h1", async () => ({ onClose: (listener: () => void) => { closed.push(listener); }, close: () => {} }));
  manager.close("h1", "closed: the computer stopped");
  await manager.dialThrough("h1", async () => ({ onClose: () => {}, close: () => {} }));
  for (const listener of closed) listener();
  await sleep(400);
  await manager.port("h1");
  expect(ssh.spawned).toHaveLength(2);
});

it("closes, rather than dials again, a tunnel nothing holds when the Mac wakes", async () => {
  const ssh = fakeSsh(["up"]);
  const lines: string[] = [];
  manager = new TunnelManager({ resolve: async () => ({ link: link("10.0.0.5"), remotePort: 4318 }), spawn: ssh.spawn, log: (hostId, line) => lines.push(`${hostId} ${line}`) });
  await manager.port("h1");
  manager.wake();
  expect(lines.at(-1)).toBe("h1 tunnel closed: the Mac woke and nothing holds it");
  await sleep(100);
  expect(ssh.spawned).toHaveLength(1);
});
