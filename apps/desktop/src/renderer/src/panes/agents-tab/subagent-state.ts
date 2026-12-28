import type { DelegatedChild, DelegationOutcome } from "@realm/contracts";
import { isLive, type SubagentState } from "@realm/view";
import type { HarnessAgent } from "../session/DelegatedRuns";

/**
 * Where one sub-agent stands, in the words its lead's Agents tab and transcript use for it: the state
 * itself (`subagentState`) is `@realm/view`'s, so Realm Mobile says how a sub-agent's work went in the
 * same words, and is read from here as the tab always read it.
 */
export { isLive, placeInLine, STATE_LABEL, subagentState, type SubagentState } from "@realm/view";

export const OUTCOME_STATE: Record<DelegationOutcome, SubagentState> = {
  done: "done", stopped: "stopped", interrupted: "cancelled", timeout: "timeout", failed: "failed", gone: "failed",
};

/** The transcript's line for the same state — "Sub-agent finished · <task>", as Codex writes it. */
export const STATE_VERB: Record<SubagentState, string> = {
  held: "Sub-agent waiting for the Mac", queued: "Sub-agent starting", working: "Sub-agent working", waiting: "Sub-agent waiting on you", done: "Sub-agent finished",
  failed: "Sub-agent failed", timeout: "Sub-agent timed out", stopped: "Sub-agent stopped", cancelled: "Sub-agent cancelled",
};

/** Whether its clock is running: not while it waits in line, since none of its time has begun. */
export const isTicking = (state: SubagentState): boolean => isLive(state) && state !== "held";

/** How long it ran — still running, how long it has been going. */
export function subagentElapsed(child: DelegatedChild, state: SubagentState, now: number): number {
  if (isLive(state)) return Math.max(0, now - child.startedAt);
  const end = child.settledAt ?? child.activity?.ts ?? child.session.updatedAt;
  return Math.max(0, end - child.startedAt);
}

/** A model id's name, as the picker names it under its harness (`@realm/view`, where Realm Mobile's
 *  rows read it too). */
export { modelLabel, sessionModelLabel } from "@realm/view";

/** What a sub-agent's row is titled with: its own title — the name its lead gave the task, or the
 *  one Realm read out of the goal — and the goal's first line only for a child with none. The rest
 *  of the brief is a click away. */
export function taskTitle(title: string | null | undefined, goal: string | null, fallback: string): string {
  if (title && title.trim() !== "") return title.trim();
  const line = (goal ?? "").split("\n").map((l) => l.trim()).find((l) => l !== "");
  return line ?? fallback;
}

/** What a sub-agent's card is titled: `taskTitle` over its session's title — unless that is still the
 *  "Agent: <first line of the goal>" an older build wrote and the boot repair could not claim (a row
 *  renamed in one place but not the other), which is boilerplate cut at forty characters; the goal's
 *  first line says the same thing whole. */
export function childTitle(child: Pick<DelegatedChild, "goal" | "session">): string {
  const title = child.session.title;
  return taskTitle(/^(Agent|Browser agent): /.test(title.trim()) ? null : title, child.goal, "Sub-agent");
}

/** Where a state sorts in the Agents tab: what waits on you, then what is working, then what is in
 *  line for the Mac, then what has ended — the order the sidebar puts sessions in, for the same reason. */
const ORDER: Record<SubagentState, number> = { waiting: 0, working: 1, queued: 1, held: 2, done: 3, failed: 3, timeout: 3, stopped: 3, cancelled: 3 };

/** The tab's order: by `ORDER`, then by when each started, oldest first. A sorted copy. */
export function orchestratorOrder<T extends { startedAt: number }>(children: readonly T[], stateOf: (c: T) => SubagentState): T[] {
  return [...children].sort((a, b) => ORDER[stateOf(a)] - ORDER[stateOf(b)] || a.startedAt - b.startedAt);
}

/** One card of the tab: a delegated child, or one of the lead's own harness sub-agents. */
export type AgentsTabEntry = { startedAt: number; child?: DelegatedChild; harness?: HarnessAgent };

/** The tab's cards, in its order: the delegated children and the lead's own harness sub-agents together. */
export function agentsTabEntries(children: readonly DelegatedChild[], own: readonly HarnessAgent[], childState: (c: DelegatedChild) => SubagentState): {
  ordered: AgentsTabEntry[]; stateOf: (e: AgentsTabEntry) => SubagentState;
} {
  const stateOf = (e: AgentsTabEntry): SubagentState => e.harness ? e.harness.state : childState(e.child!);
  const entries: AgentsTabEntry[] = [...children.map((c) => ({ startedAt: c.startedAt, child: c })), ...own.map((h) => ({ startedAt: h.startedAt, harness: h }))];
  return { ordered: orchestratorOrder(entries, stateOf), stateOf };
}

/** The roll-up over the cards, in words, most urgent first: "1 needs you · 3 running · 1 done". */
export function rollup(states: readonly SubagentState[]): string {
  const n = (...of: SubagentState[]) => states.filter((s) => of.includes(s)).length;
  return [
    [n("waiting"), n("waiting") === 1 ? "needs you" : "need you"], [n("working", "queued"), "running"],
    [n("held"), "waiting for the Mac"], [n("done"), "done"],
    [n("failed", "timeout"), "failed"], [n("stopped", "cancelled"), "stopped"],
  ].filter(([k]) => (k as number) > 0).map(([k, w]) => `${k} ${w}`).join(" · ");
}

/** How much of its budget of working time a child has spent: the server's figure, carried forward
 *  while it works and held while it waits on you, which the budget does not charge it for. Null
 *  where the server kept none. */
export function spentMs(child: Pick<DelegatedChild, "working">, state: SubagentState, now: number): number | null {
  const w = child.working;
  if (!w) return null;
  return state === "working" || state === "queued" ? w.ms + Math.max(0, now - w.at) : w.ms;
}

/**
 * A report as a line or three of plain prose: what the row says once the child is done.
 *
 * The report is markdown, and the row is not a document — headings, fences and emphasis markers are
 * dropped rather than drawn, and the full report is the child's own transcript, one click away.
 */
export function reportSummary(report: string): string {
  return report
    .replace(/```[\s\S]*?(```|$)/g, " ")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+\.)\s+/gm, "")
    .replace(/[*_`~]+/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

/** A report past what a reader takes in at a glance — a dozen lines, or a long paragraph — which its
 *  fold starts closed on, its first line in the head. A short one starts open: closing it would hide
 *  the two lines that are the whole answer. */
export function longReport(report: string): boolean {
  return report.length > 700 || report.split("\n").filter((l) => l.trim() !== "").length > 12;
}
