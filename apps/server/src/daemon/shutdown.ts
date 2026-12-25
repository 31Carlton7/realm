import { agentChildren } from "@realm/adapters";

/** One timestamped line on stderr, which is the daemon's log. Counts only: no titles, ids or paths. */
export const daemonLog = (line: string) => { process.stderr.write(`[realm-server] ${new Date().toISOString()} ${line}\n`); };

/**
 * The server's own SIGTERM and SIGINT: `release` (the state file and lock), then `close`, which ends
 * every agent first, then `exit(0)`. Shared by `main.ts` and the Linux shutdown check, so the check
 * runs this very sequence.
 */
export function exitOnSignals(o: { close: () => Promise<void>; release?: () => void }): void {
  const shutdown = async () => {
    daemonLog(`shutdown begun: ${agentChildren.size} agents`);
    o.release?.();
    await o.close();
    daemonLog("exit 0");
    process.exit(0);
  };
  process.on("SIGINT", shutdown); process.on("SIGTERM", shutdown);
}
