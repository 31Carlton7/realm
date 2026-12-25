import type { DelegatedChild, DelegatedRun, SessionStatus } from "@realm/contracts";

/**
 * Where one sub-agent stands, in the words its lead's Agents tab and transcript use for it. Shared
 * (`@realm/view`) so Realm Mobile says how a sub-agent's work went the way the Agents tab does.
 *
 * Two sources, and the order between them is the point. The child's LIVE status says what it is doing
 * now — a finished child someone has since sent a message to is working again, whatever its recorded
 * outcome says. Once it is not busy, the outcome `agent_run` wrote down says how its run ended, which
 * the status cannot: a child that timed out and one that finished both sit at `idle`.
 *
 * `held` is one that has not begun: it is in line for a place on the Mac, and starts by itself.
 */
export type SubagentState = "held" | "queued" | "working" | "waiting" | "done" | "failed" | "timeout" | "stopped" | "cancelled";

export const STATE_LABEL: Record<SubagentState, string> = {
  held: "Waiting for the Mac", queued: "Queued", working: "Working", waiting: "Needs you", done: "Done",
  failed: "Failed", timeout: "Timed out", stopped: "Stopped", cancelled: "Cancelled",
};

/** Still going, or about to: it has not ended. */
export const isLive = (state: SubagentState): boolean => state === "held" || state === "queued" || state === "working" || state === "waiting";

export function subagentState(child: Pick<DelegatedChild, "session" | "outcome" | "report">, live: SessionStatus | undefined, run: Pick<DelegatedRun, "place"> | undefined): SubagentState {
  const status = live ?? child.session.status;
  if (status === "waiting_permission") return "waiting";
  if (status === "running") return "working";
  if (run?.place !== undefined) return "held";
  switch (child.outcome) {
    case "done": return "done";
    case "timeout": return "timeout";
    case "stopped": return "stopped";
    case "interrupted": return "cancelled";
    case "failed": case "gone": return "failed";
    case null: break;
  }
  if (status === "error") return "failed";
  // Nothing recorded. Either the run has not begun its first turn yet, or the child came from a tool
  // that keeps no ledger (a browser agent, a reviewer) — whose last word is then the only evidence
  // that it finished. A child no run is waiting on and that never spoke did not finish.
  if (run) return "queued";
  if (child.report !== null) return "done";
  return status === "ended" ? "failed" : "stopped";
}

/** Where a sub-agent waiting for the Mac stands: "next in line", "3rd in line". */
export function placeInLine(place: number): string {
  if (place === 1) return "next in line";
  const tens = place % 100, ones = place % 10;
  const suffix = tens >= 11 && tens <= 13 ? "th" : ones === 1 ? "st" : ones === 2 ? "nd" : ones === 3 ? "rd" : "th";
  return `${place}${suffix} in line`;
}

/** The head of what Realm adds under a teammate's brief: where the session stands, for the agent. */
export const TEAMMATE_CONTEXT_HEAD = "# Joining as a teammate";

/** A sub-agent's goal as the person or its lead wrote it, without the context Realm adds for a
 *  teammate — that is the agent's to read, not the brief a person looks at. */
export function writtenGoal(goal: string): string {
  const at = goal.indexOf(`\n\n${TEAMMATE_CONTEXT_HEAD}\n`);
  return (at === -1 ? goal : goal.slice(0, at)).trim();
}
