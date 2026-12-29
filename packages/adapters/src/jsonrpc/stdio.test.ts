import { describe, it, expect, vi } from "vitest";
import { spawn as nodeSpawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { rmSync, writeFileSync } from "node:fs";
import { FakeChild, tempDir } from "@realm/test-utils";
import { AgentChildren } from "../agent-children";
import { join } from "node:path";
import { StdioJsonRpc } from "./stdio";

/**
 * Every assertion in this file is gated on a real child process: node cold start, module load and at least one
 * round trip. vitest's 1000 ms default is routinely too tight for that on a loaded two-core CI runner, and a
 * longer bound costs nothing when the assertion passes.
 */
const waitFor = <T>(fn: () => T | Promise<T>) => vi.waitFor(fn, { timeout: 10_000, interval: 25 });

/** A child that echoes back one canned reply per inbound line. Written as a node -e script so the test exercises real ndjson framing. */
const echoScript = `
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (c) => {
  buf += c;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method === "ping") process.stdout.write(JSON.stringify({ id: msg.id, result: { pong: msg.params?.n ?? 0 } }) + "\\n");
    if (msg.method === "boom") process.stdout.write(JSON.stringify({ id: msg.id, error: { code: -32600, message: "nope", data: { action: "relogin" } } }) + "\\n");
    if (msg.method === "slowPing") {
      // Fire a server -> client request that REUSES this same request's id while it is still pending,
      // then deliver the real response ~150ms later. A dispatcher that resolves by id-lookup instead of
      // frame shape would settle the client's promise from the collision, not the real response.
      process.stdout.write(JSON.stringify({ method: "askYou", id: msg.id, params: { q: "ok?" } }) + "\\n");
      setTimeout(() => process.stdout.write(JSON.stringify({ id: msg.id, result: { pong: msg.params?.n ?? 0 } }) + "\\n"), 150);
    }
    if (msg.method === "notifyMe") process.stdout.write(JSON.stringify({ method: "tick", params: { at: 1 }, emittedAtMs: 7 }) + "\\n");
    if (msg.method === "loud") process.stderr.write("noise-1\\nnoise-2\\n");
    if (msg.method === "spam") {
      // 60 lines, one write each, to exercise the 50-line stderrTail cap's shift() branch.
      for (let n = 1; n <= 60; n++) process.stderr.write("line-" + n + "\\n");
    }
    if (msg.method === "big") {
      // A single large write is split across multiple stdout 'data' chunks by the OS pipe buffer
      // (well under 500KB on any platform), exercising the outBuf reassembly loop for real.
      const s = "x".repeat(500000);
      process.stdout.write(JSON.stringify({ id: msg.id, result: { s: s } }) + "\\n");
    }
  }
});
`;

const make = (over: Partial<ConstructorParameters<typeof StdioJsonRpc>[0]> = {}, spawn?: typeof nodeSpawn) => {
  const notifications: { method: string; params: unknown }[] = [];
  const serverRequests: { id: number | string; method: string; params: unknown }[] = [];
  const stderr: string[] = [];
  const onExit = vi.fn();
  const rpc = new StdioJsonRpc({
    command: process.execPath, args: ["-e", echoScript], cwd: process.cwd(),
    onNotification: (n) => notifications.push(n),
    onServerRequest: (r) => serverRequests.push(r),
    onStderr: (l) => stderr.push(l),
    onExit,
    ...over,
  }, spawn ? { spawn } : {});
  return { rpc, notifications, serverRequests, stderr, onExit };
};

describe("StdioJsonRpc", () => {

  it("rejects with a JsonRpcCallError carrying code and data", async () => {
    const { rpc } = make();
    await expect(rpc.request("boom")).rejects.toMatchObject({ code: -32600, data: { action: "relogin" } });
    await rpc.dispose();
  });

  it("dispatches a server request whose id collides with a live client id", async () => {
    const { rpc, serverRequests } = make();
    // The child immediately fires a server request reusing this SAME id while the request is still
    // pending, then delays the real response ~150ms. This is a genuine race, not a coincidence of
    // disjoint id spaces: id-first dispatch would find the pending entry and settle the promise wrong.
    const inFlight = rpc.request("slowPing", { n: 1 });
    await waitFor(() => expect(serverRequests).toHaveLength(1));
    expect(serverRequests[0]).toMatchObject({ method: "askYou" });
    const liveId = serverRequests[0]!.id;
    // The colliding server request must not have touched the pending client request: it should still
    // resolve, ~150ms later, from the real deferred response and not from the collision.
    await expect(inFlight).resolves.toEqual({ pong: 1 });
    rpc.respond(liveId, { ok: true });
    await rpc.dispose();
  });

  it("delivers notifications (which have no id)", async () => {
    const { rpc, notifications } = make();
    rpc.notify("notifyMe");
    await waitFor(() => expect(notifications).toContainEqual({ method: "tick", params: { at: 1 } }));
    await rpc.dispose();
  });

  it("keeps a bounded stderr tail and forwards lines", async () => {
    const { rpc, stderr } = make();
    rpc.notify("loud");
    await waitFor(() => expect(stderr).toEqual(["noise-1", "noise-2"]));
    expect(rpc.stderrTail).toEqual(["noise-1", "noise-2"]);
    await rpc.dispose();
  });

  it("caps the stderr tail at 50 lines, dropping the oldest", async () => {
    const { rpc, stderr } = make();
    rpc.notify("spam");
    await waitFor(() => expect(stderr).toHaveLength(60));
    expect(rpc.stderrTail).toHaveLength(50);
    expect(rpc.stderrTail[0]).toBe("line-11");
    expect(rpc.stderrTail[49]).toBe("line-60");
    await rpc.dispose();
  });

  it("reassembles a JSON-RPC frame split across multiple stdout chunks", async () => {
    const { rpc } = make();
    const result = await rpc.request<{ s: string }>("big");
    expect(result.s).toHaveLength(500_000);
    expect(result.s).toBe("x".repeat(500_000));
    await rpc.dispose();
  });

  it("dispose() reports onExit exactly once with disposed: true", async () => {
    const { rpc, onExit } = make();
    await rpc.dispose();
    expect(onExit).toHaveBeenCalledTimes(1);
    expect(onExit).toHaveBeenCalledWith(expect.objectContaining({ disposed: true, reason: "disposed" }));
  });

  it("rejects in-flight requests and reports exit when the child dies", async () => {
    const { rpc, onExit } = make({ args: ["-e", "process.exit(3)"] });
    await expect(rpc.request("ping")).rejects.toThrow(/exited/);
    await waitFor(() => expect(onExit).toHaveBeenCalled());
    expect(onExit).toHaveBeenCalledWith(expect.objectContaining({ disposed: false }));
    await rpc.dispose();
  });

  it("reports a spawn failure as an exit rather than throwing", async () => {
    const { rpc, onExit } = make({ command: "/definitely/not/a/binary", args: [] });
    await expect(rpc.request("ping")).rejects.toThrow();
    await waitFor(() => expect(onExit).toHaveBeenCalled());
    expect(onExit).toHaveBeenCalledWith(expect.objectContaining({ disposed: false }));
    await rpc.dispose();
  });
});

/**
 * Realm's execution sandbox, as this transport sees it: a function applied to the argv at the spawn.
 * Everything here is about what reaches `spawnFn` — the adapters above it never look at the result.
 */
describe("StdioJsonRpc and the sandbox wrap", () => {
  it("spawns exactly its own command and args when no wrap is supplied", async () => {
    const seen: { command: string; args: string[] }[] = [];
    // The real spawn behind a recorder, typed through the overload set the seam declares.
    const spy = ((command: string, args: readonly string[]) => {
      seen.push({ command, args: [...args] });
      return nodeSpawn(command, [...args], { cwd: process.cwd(), stdio: ["pipe", "pipe", "pipe"] });
    }) as unknown as typeof nodeSpawn;
    const { rpc } = make({}, spy);
    await expect(rpc.request<{ pong: number }>("ping", { n: 1 })).resolves.toEqual({ pong: 1 });
    expect(seen).toEqual([{ command: process.execPath, args: ["-e", echoScript] }]);
    await rpc.dispose();
  });

  it("hands the wrap the unwrapped argv, and spawns what it answers with", async () => {
    // MUTANT: accept `wrap` and spawn `o.command` anyway. `env` sets a variable the child prints
    // back, so a process that came from the ORIGINAL argv answers with an empty string.
    const seen: { command: string; args: string[] }[] = [];
    const { rpc } = make({
      args: ["-e", "process.stdout.write(JSON.stringify({ id: 1, result: { via: process.env.REALM_WRAPPED ?? '' } }) + '\\n')"],
      wrap: (command, args) => { seen.push({ command, args }); return { command: "/usr/bin/env", args: ["REALM_WRAPPED=yes", command, ...args] }; },
    });
    await expect(rpc.request<{ via: string }>("ping")).resolves.toEqual({ via: "yes" });
    expect(seen[0]!.command).toBe(process.execPath);
    await rpc.dispose();
  });

  it("lets a wrap's throw out of the constructor instead of spawning unconfined", () => {
    // The fail-closed gate at this transport. A child that could not be confined is not started, and
    // the caller — `AcpAdapter`'s boot — reports a session that would not start.
    const spawnFn = vi.fn();
    expect(() => new StdioJsonRpc({
      command: process.execPath, args: ["-e", ""], cwd: process.cwd(),
      wrap: () => { throw new Error("sandbox-exec is missing"); },
      onNotification: () => {}, onServerRequest: () => {}, onExit: () => {},
    }, { spawn: spawnFn as unknown as typeof nodeSpawn })).toThrow(/sandbox-exec is missing/);
    // MUTANT: wrap the call in a try that falls back to the bare command, and this is the line that
    // notices — the child would have been spawned anyway.
    expect(spawnFn).not.toHaveBeenCalled();
  });

  it("with ownGroup, leads a process group of its own and ends the group once the child has gone", async () => {
    // A throwaway's children — an MCP server Hermes starts from its own config — serve nothing after it.
    const child = Object.assign(new EventEmitter(), { pid: 4321, stdout: null, stderr: null, stdin: { end: vi.fn(), on: vi.fn() }, kill: vi.fn() });
    const spawnFn = vi.fn(() => child);
    const killed: [number, string][] = [];
    const rpc = new StdioJsonRpc({ command: "hermes", args: ["acp"], cwd: process.cwd(), ownGroup: true, onNotification: () => {}, onServerRequest: () => {}, onExit: () => {} },
      { spawn: spawnFn as unknown as typeof nodeSpawn, platform: "darwin", killGroup: (pgid, signal) => { killed.push([pgid, signal]); } });
    expect((spawnFn.mock.calls[0] as unknown as [string, string[], { detached?: boolean }])[2].detached).toBe(true);
    const disposed = rpc.dispose();
    // Not before the child itself is gone: its own exit is the graceful path, and the group goes after.
    await new Promise((r) => setTimeout(r, 10));
    expect(killed).toEqual([]);
    child.emit("exit", 0, null);
    await disposed;
    expect(killed).toEqual([[4321, "SIGKILL"]]);
  });

  it("without ownGroup, or on Windows, keeps the child in Realm's group and ends only the child", async () => {
    for (const o of [{ ownGroup: false, platform: "darwin" }, { ownGroup: true, platform: "win32" }]) {
      const child = Object.assign(new EventEmitter(), { pid: 4321, stdout: null, stderr: null, stdin: { end: vi.fn(), on: vi.fn() }, kill: vi.fn() });
      const spawnFn = vi.fn(() => child);
      const killed: number[] = [];
      const rpc = new StdioJsonRpc({ command: "codex", args: ["app-server"], cwd: process.cwd(), ownGroup: o.ownGroup, onNotification: () => {}, onServerRequest: () => {}, onExit: () => {} },
        { spawn: spawnFn as unknown as typeof nodeSpawn, platform: o.platform, killGroup: (pgid) => { killed.push(pgid); } });
      expect((spawnFn.mock.calls[0] as unknown as [string, string[], { detached?: boolean }])[2].detached, JSON.stringify(o)).toBeUndefined();
      const disposed = rpc.dispose();
      child.emit("exit", 0, null);
      await disposed;
      expect(killed, JSON.stringify(o)).toEqual([]);
    }
  });

  it("keeps a session's child where shutdown ends it, in Realm's own group, and forgets it once it exits", () => {
    // MUTANT: register only probes, as before #1477, and a Codex or ACP session outlives the server.
    const children = new AgentChildren();
    const child = Object.assign(new FakeChild(4321), { stdout: null, stderr: null, stdin: { end: vi.fn(), on: vi.fn() } });
    const spawnFn = vi.fn(() => child);
    new StdioJsonRpc({ command: "codex", args: ["app-server"], cwd: process.cwd(), onNotification: () => {}, onServerRequest: () => {}, onExit: () => {} },
      { spawn: spawnFn as unknown as typeof nodeSpawn, platform: "darwin", children });
    expect((spawnFn.mock.calls[0] as unknown as [string, string[], { detached?: boolean }])[2].detached).toBeUndefined();
    expect(children.size).toBe(1);
    child.exit(0);
    expect(children.size).toBe(0);
  });

  it("leaves a probe's child to endProbes", () => {
    const children = new AgentChildren();
    const child = Object.assign(new FakeChild(4321), { stdout: null, stderr: null, stdin: { end: vi.fn(), on: vi.fn() } });
    const rpc = new StdioJsonRpc({ command: "hermes", args: ["acp"], cwd: process.cwd(), probe: true, onNotification: () => {}, onServerRequest: () => {}, onExit: () => {} },
      { spawn: vi.fn(() => child) as unknown as typeof nodeSpawn, platform: "darwin", children });
    expect(children.size).toBe(0);
    child.exit(0);
    void rpc.dispose();
  });

  it("starts an npm .cmd shim through cmd.exe on Windows", () => {
    // MUTANT: spawn `o.command` as given — Node refuses a bare `.cmd` on Windows, and libuv never
    // finds `codex.cmd` for a spawn of `codex` in the first place.
    const dir = tempDir("realm-stdio-");
    try {
      writeFileSync(join(dir, "codex.cmd"), "");
      const child = Object.assign(new EventEmitter(), { stdout: null, stderr: null, stdin: null, kill: vi.fn() });
      const spawnFn = vi.fn(() => child);
      new StdioJsonRpc({
        command: "codex", args: ["app-server"], cwd: process.cwd(), env: { PATH: dir, PATHEXT: ".CMD", ComSpec: "cmd.exe" },
        onNotification: () => {}, onServerRequest: () => {}, onExit: () => {},
      }, { spawn: spawnFn as unknown as typeof nodeSpawn, platform: "win32" });
      const [command, args, opts] = spawnFn.mock.calls[0] as unknown as [string, string[], { windowsVerbatimArguments?: boolean }];
      expect(command).toBe("cmd.exe");
      expect(args.slice(0, 3)).toEqual(["/d", "/s", "/c"]);
      expect(args[3]).toContain(join(dir, "codex.cmd"));
      expect(opts.windowsVerbatimArguments).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
