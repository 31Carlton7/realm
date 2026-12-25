import { agentChildren, type AgentChildren } from "@realm/adapters";

/** One timestamped line on stderr, which is the daemon's log. Counts only: no titles, ids or paths. */
export const daemonLog = (line: string) => { process.stderr.write(`[realm-server] ${new Date().toISOString()} ${line}\n`); };

/** What the exit paths touch, so a test can hand them fakes. Defaults are the real process's. */
type ExitDeps = {
  children?: Pick<AgentChildren, "size" | "killNow">;
  exit?: (code: number) => void;
  log?: (line: string) => void;
};

/**
 * The server's own SIGTERM and SIGINT: `release` (the state file and lock), then `close`, which ends
 * every agent first, then `exit(0)`. Shared by `main.ts` and the Linux shutdown check, so the check
 * runs this very sequence. A second signal while that runs is ignored: two Ctrl-C presses during the
 * agents' wait would otherwise close everything twice.
 */
export function exitOnSignals(o: { close: () => Promise<void>; release?: () => void; on?: (signal: "SIGINT" | "SIGTERM", handler: () => void) => void } & ExitDeps): void {
  const children = o.children ?? agentChildren;
  const log = o.log ?? daemonLog;
  const exit = o.exit ?? ((code: number) => process.exit(code));
  const on = o.on ?? ((signal, handler) => { process.on(signal, handler); });
  let closing = false;
  const shutdown = async () => {
    if (closing) { log("shutdown already under way"); return; }
    closing = true;
    log(`shutdown begun: ${children.size} agents`);
    o.release?.();
    await o.close();
    log("exit 0");
    exit(0);
  };
  on("SIGINT", shutdown); on("SIGTERM", shutdown);
}

/**
 * The handler for an unhandled rejection or exception. A headless crash is silent: nobody is watching
 * stderr, so one timestamped line goes into the log. An uncaught exception then tidies up (`release`),
 * SIGKILLs every agent, and exits 1; a rejection is only logged.
 */
export function onFatal(kind: "unhandledRejection" | "uncaughtException", o: { release: () => void } & ExitDeps): (e: unknown) => void {
  const children = o.children ?? agentChildren;
  const log = o.log ?? daemonLog;
  const exit = o.exit ?? ((code: number) => process.exit(code));
  return (e) => {
    log(`${kind}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
    if (kind !== "uncaughtException") return;
    // Not load-bearing: a launcher finding a state file whose pid is gone decides to spawn, and a lock
    // whose pid is gone is broken and retaken. Leaving them only makes the next launch's log say "stale".
    try { o.release(); } catch { /* nothing left to do */ }
    // The agents this server started would otherwise run on under launchd with nobody reading them.
    children.killNow();
    exit(1);
  };
}
