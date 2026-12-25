import type { spawn as nodeSpawn } from "node:child_process";
import { PassThrough } from "node:stream";
import type { SpawnOptions } from "@anthropic-ai/claude-agent-sdk";
import { FakeChild } from "@realm/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentChildren } from "../agent-children";
import { EXIT_AFTER_STDERR_MS, spawnClaude } from "./spawn-claude";

/**
 * Realm's spawn for the Claude CLI keeps what the SDK's own `spawnLocalProcess` (0.3.355) does. Every
 * child here is a `FakeChild` with in-memory pipes: no process is started or signalled.
 */

const fakeCli = (pid?: number) => Object.assign(pid === undefined ? Object.assign(new FakeChild(), { pid: undefined }) : new FakeChild(pid), {
  stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), killed: false,
});

function start(o: Partial<SpawnOptions> = {}, wrap?: (command: string, args: string[]) => { command: string; args: string[] }, pid: number | null = 7) {
  const child = fakeCli(pid ?? undefined);
  const spawn = vi.fn(() => child);
  const children = new AgentChildren();
  const stderr: string[] = [];
  const abort = new AbortController();
  const so: SpawnOptions = { command: "claude", args: ["--print"], cwd: "/work", env: { A: "1" }, signal: abort.signal, ...o };
  const proc = spawnClaude(so, (d) => stderr.push(d), wrap, { spawn: spawn as unknown as typeof nodeSpawn, children });
  return { child, spawn, children, stderr, proc, signal: abort.signal };
}

afterEach(() => { vi.useRealTimers(); });

describe("spawnClaude", () => {
  it("spawns with windowsHide, the abort signal, env and cwd, as the SDK does", () => {
    // MUTANT: drop `signal` and the SDK's abort no longer reaches the CLI; drop windowsHide and a
    // console window flashes up on Windows for every session.
    const { spawn, signal } = start();
    expect(spawn).toHaveBeenCalledWith("claude", ["--print"], { cwd: "/work", env: { A: "1" }, signal, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  });

  it("spawns what the sandbox wrap answers with, and nothing when the wrap throws", () => {
    const { spawn } = start({}, (command, args) => ({ command: "sandbox-exec", args: [command, ...args] }));
    expect((spawn.mock.calls[0] as unknown[])[0]).toBe("sandbox-exec");
    expect((spawn.mock.calls[0] as unknown[])[1]).toEqual(["claude", "--print"]);
    const spawn2 = vi.fn();
    expect(() => spawnClaude({ command: "claude", args: [], env: {}, signal: new AbortController().signal }, () => {}, () => { throw new Error("sandbox-exec is missing"); }, { spawn: spawn2 as unknown as typeof nodeSpawn }))
      .toThrow(/sandbox-exec is missing/);
    expect(spawn2).not.toHaveBeenCalled();
  });

  it("keeps the child where shutdown ends it, and forgets it on exit", () => {
    // MUTANT: skip `keep` and shutdown has nothing to end.
    const { child, children } = start();
    expect(children.size).toBe(1);
    child.exit(0);
    expect(children.size).toBe(0);
  });

  it("hands stderr on decoded, a character split across two chunks included", () => {
    // MUTANT: `String(chunk)` per chunk and the split "é" turns into two replacement characters.
    const { child, stderr } = start();
    const e = Buffer.from("é\n");
    child.stderr.write(e.subarray(0, 1));
    child.stderr.write(e.subarray(1));
    expect(stderr.join("")).toBe("é\n");
  });

  it("holds exit until stderr has closed, so the tail is whole when the SDK reports it", async () => {
    // MUTANT: pass `exit` straight through and the last stderr lines arrive after the error was built.
    const { child, proc, stderr } = start();
    const seen: unknown[] = [];
    proc.on("exit", (code, signal) => { seen.push([code, signal, stderr.join("")]); });
    child.exit(1);
    await new Promise((r) => setImmediate(r));
    expect(seen).toEqual([]);
    child.stderr.end("last words\n");
    await vi.waitFor(() => expect(seen).toEqual([[1, null, "last words\n"]]));
  });

  it("reports exit anyway once the fallback has passed, when stderr stays open", async () => {
    // A grandchild holding the pipe must not hide the CLI's exit.
    vi.useFakeTimers();
    const { child, proc } = start();
    const seen: unknown[] = [];
    proc.once("exit", (code) => { seen.push(code); });
    child.exit(2);
    await vi.advanceTimersByTimeAsync(EXIT_AFTER_STDERR_MS - 1);
    expect(seen).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(seen).toEqual([2]);
    expect(child.stderr.destroyed).toBe(true);
  });

  it("passes error through, and off removes a listener", () => {
    const { child, proc } = start();
    const errors: string[] = [];
    const listener = (e: Error) => { errors.push(e.message); };
    proc.on("error", listener);
    child.emit("error", new Error("spawn ENOENT"));
    proc.off("error", listener);
    child.on("error", () => {});
    child.emit("error", new Error("again"));
    expect(errors).toEqual(["spawn ENOENT"]);
  });

  it("signals only a child that has a pid", () => {
    // MUTANT: drop the pid check and the SDK's kill reaches a child that never started.
    const started = start();
    expect(started.proc.kill("SIGTERM")).toBe(true);
    expect(started.child.signals).toEqual(["SIGTERM"]);
    const unstarted = start({}, undefined, null);
    expect(unstarted.proc.kill("SIGTERM")).toBe(false);
    expect(unstarted.child.signals).toEqual([]);
  });

  it("reads exitCode, signalCode and killed off the child", () => {
    const { child, proc } = start();
    expect([proc.exitCode, proc.signalCode, proc.killed]).toEqual([null, null, false]);
    child.exit(null, "SIGTERM");
    expect([proc.exitCode, proc.signalCode]).toEqual([null, "SIGTERM"]);
  });
});
