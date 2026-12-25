import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import type { SpawnOptions, SpawnedProcess } from "@anthropic-ai/claude-agent-sdk";
import { agentChildren, type AgentChildren } from "../agent-children";

/** How long `exit` waits for stderr to close before it is reported anyway. The SDK's own figure. */
export const EXIT_AFTER_STDERR_MS = 200;
const HELD_EXIT = "realm-exit-after-stderr-drained";
type Listener = Parameters<ChildProcess["on"]>[1];
const held = (event: string) => (event === "exit" ? HELD_EXIT : event);

export type SpawnClaudeDeps = { spawn?: typeof nodeSpawn; children?: AgentChildren };

/**
 * The Claude CLI for a session, started here rather than by the SDK so shutdown holds its handle
 * (`agentChildren`). Installed as `Options.spawnClaudeCodeProcess` for every session.
 *
 * It mirrors `spawnLocalProcess` in @anthropic-ai/claude-agent-sdk 0.3.355. Check it against that
 * function again whenever the SDK is bumped:
 *  - `windowsHide`, the forwarded abort `signal`, `env` and `cwd`, as the SDK passes them;
 *  - stderr decoded and handed to `onStderr`, which also keeps it draining: `SpawnedProcess` has no
 *    stderr, so the SDK never reads it once a spawner is installed, and an unread pipe blocks the CLI;
 *  - `exit` held until stderr has closed, or `EXIT_AFTER_STDERR_MS` after, so the stderr tail is whole
 *    when the exit is reported;
 *  - `kill` only once the child has a pid.
 * What it cannot keep is the SDK's private stderr tail, which only its own spawn writes. The adapter
 * keeps a tail of its own (`withStderr`).
 *
 * `wrap` is Realm's execution sandbox, called outside any `try`: when Seatbelt cannot be applied it
 * throws, and the SDK reports a process that would not start. Nothing here spawns `o.command`
 * unchanged once a wrap was given.
 */
export function spawnClaude(o: SpawnOptions, onStderr: (data: string) => void, wrap?: (command: string, args: string[]) => { command: string; args: string[] }, deps: SpawnClaudeDeps = {}): SpawnedProcess {
  const { command, args } = wrap ? wrap(o.command, o.args) : o;
  const child: ChildProcess = (deps.spawn ?? nodeSpawn)(command, args, { cwd: o.cwd, env: o.env, signal: o.signal, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  (deps.children ?? agentChildren).keep(child);
  const stderr = child.stderr!;
  const decoder = new StringDecoder("utf8");
  let stderrClosed = false;
  let exited = false;
  let reported = false;
  let fallback: NodeJS.Timeout | undefined;
  stderr.on("data", (chunk: Buffer) => { if (!reported) onStderr(decoder.write(chunk)); });
  // Unhandled, a stream 'error' takes the whole server down. A failed read is only a lost diagnostic.
  stderr.on("error", () => {});
  const report = () => {
    if (reported) return;
    reported = true;
    clearTimeout(fallback);
    child.emit(HELD_EXIT, child.exitCode, child.signalCode);
    // A grandchild still holding the pipe must not keep the server's event loop alive for it.
    if (typeof (stderr as { unref?: unknown }).unref === "function") (stderr as unknown as { unref(): void }).unref();
    else stderr.destroy();
  };
  stderr.once("close", () => {
    const rest = decoder.end();
    if (rest) onStderr(rest);
    stderrClosed = true;
    if (exited) report();
  });
  child.once("exit", () => {
    exited = true;
    if (stderrClosed) report();
    else fallback = setTimeout(report, EXIT_AFTER_STDERR_MS);
  });
  return {
    stdin: child.stdin!,
    stdout: child.stdout!,
    get killed() { return child.killed; },
    get exitCode() { return child.exitCode; },
    get signalCode() { return child.signalCode; },
    kill: (signal: NodeJS.Signals) => child.pid !== undefined && child.kill(signal),
    on: (event: string, listener: Listener) => { child.on(held(event), listener); },
    once: (event: string, listener: Listener) => { child.once(held(event), listener); },
    off: (event: string, listener: Listener) => { child.off(held(event), listener); },
  } as unknown as SpawnedProcess;
}
