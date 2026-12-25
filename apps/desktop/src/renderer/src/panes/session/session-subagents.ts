import { useEffect, useMemo } from "react";
import type { DelegatedChild } from "@realm/contracts";
import { useApp } from "../../state/store";
import { childTitle, isLive, subagentElapsed, subagentState, type SubagentState } from "../agents-tab/subagent-state";
import { harnessAgents, type HarnessAgent } from "./DelegatedRuns";
import type { Block } from "./transcript-model";

/**
 * One sub-agent of a session, whichever kind it is: one the session's own harness runs in-process
 * (`Task`/`Agent`, keyed by its launching call's id) or a Realm session it delegated to (keyed by
 * that session's id). The id is what the Agents tab focuses a card by.
 */
export type SessionSubagent = {
  id: string;
  source: "harness" | "delegated";
  title: string;
  state: SubagentState;
  /** Its place in line for the Mac, while it is `held`. */
  place?: number;
  startedAt: number;
  /** Null while it is live. */
  endedAt: number | null;
};

const NO_BLOCKS: readonly Block[] = [];
const NO_CHILDREN: readonly DelegatedChild[] = [];

/** A session's harness sub-agents (`harnessAgents`): the ones started before the turns its transcript
 *  holds (`earlierAgents`, once read), then the ones in those turns. A blocking call from before them
 *  is not live whatever the session is doing: the turn it was made in is over. */
export function useHarnessAgents(sessionId: string, live: boolean): HarnessAgent[] {
  const blocks = useApp((s) => s.transcripts[sessionId]?.t.blocks ?? NO_BLOCKS);
  const earlier = useApp((s) => s.transcripts[sessionId]?.t.earlierAgents ?? NO_BLOCKS);
  return useMemo(() => [...harnessAgents(earlier, false), ...harnessAgents(blocks, live)], [earlier, blocks, live]);
}

/** Read the harness sub-agents a long session started before the turns its transcript holds, while
 *  `shown`: a surface that lists its agents is on screen. */
export function useEarlierAgents(sessionId: string, shown: boolean): void {
  // By where the held turns start: a read answered after they moved back is dropped, and asked again.
  const owedBefore = useApp((s) => { const t = s.transcripts[sessionId]?.t; return t?.earlierAgents === undefined ? t?.earlier?.from : undefined; });
  const loadEarlierAgents = useApp((s) => s.loadEarlierAgents);
  const run = useApp((s) => s.run);
  useEffect(() => { if (shown && owedBefore !== undefined) run(() => loadEarlierAgents(sessionId)); }, [shown, owedBefore, sessionId, loadEarlierAgents, run]);
}

/**
 * Every sub-agent a session has, from the stores the Agents tab already reads: the transcript's
 * launching calls for the harness's own, and `subagents` (with the live statuses and `delegatedRuns`
 * that say where each stands) for delegated children. Nothing new is kept.
 */
export function useSessionSubagents(sessionId: string): SessionSubagent[] {
  const status = useApp((s) => s.sessionStatus[sessionId]);
  const children = useApp((s) => s.subagents[sessionId]) ?? NO_CHILDREN;
  const loaded = useApp((s) => s.subagents[sessionId] !== undefined);
  const runs = useApp((s) => s.delegatedRuns[sessionId]);
  const statuses = useApp((s) => s.sessionStatus);
  const loadSubagents = useApp((s) => s.loadSubagents);
  const run = useApp((s) => s.run);
  // The children are read on demand — by the Agents tab, or a delegation line. A session with a run
  // in flight and neither on screen still owes the prompter's row its list.
  const owed = !loaded && (runs?.some((r) => r.owned) ?? false);
  useEffect(() => { if (owed) run(() => loadSubagents(sessionId)); }, [owed, sessionId, loadSubagents, run]);
  const live = status === undefined || status === "running" || status === "waiting_permission";
  const own = useHarnessAgents(sessionId, live);
  return useMemo(() => {
    const harness: SessionSubagent[] = own.map((h) => ({
      id: h.id, source: "harness", title: h.label, state: h.state, startedAt: h.startedAt, endedAt: h.endedAt,
    }));
    const delegated: SessionSubagent[] = children.map((c) => {
      const own = runs?.find((r) => r.sessionId === c.session.id);
      const state = subagentState(c, statuses[c.session.id], own);
      return {
        id: c.session.id, source: "delegated", title: childTitle(c), state, place: own?.place, startedAt: c.startedAt,
        endedAt: isLive(state) ? null : c.startedAt + subagentElapsed(c, state, 0),
      };
    });
    return [...harness, ...delegated].sort((a, b) => a.startedAt - b.startedAt);
  }, [own, children, statuses, runs]);
}

/**
 * The ones the prompter's row is about: every one still going, wherever it started, and the ones
 * the latest turn started, finished or not — so a turn's fan-out reads as done under that turn, and a
 * new message that starts none leaves none of them behind it.
 */
export function stripAgents(agents: readonly SessionSubagent[], blocks: readonly Block[]): SessionSubagent[] {
  let since = -Infinity;
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i]!;
    if (b.kind === "user" || b.kind === "delegation_report") { since = b.ts; break; }
  }
  return agents.filter((a) => isLive(a.state) || a.startedAt >= since);
}
