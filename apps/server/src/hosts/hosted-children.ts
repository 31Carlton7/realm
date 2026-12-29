import type { DelegatedChild } from "@realm/contracts";
import type { SettingsStore } from "../store/settings";

/** What the computer's Agents tab says of a sub-agent that `agent_run` keeps a record of there. */
export type HostedChildRecord = Pick<DelegatedChild, "goal" | "startedAt" | "settledAt" | "outcome" | "budgetMs" | "working" | "note">;

const key = (sessionId: string): string => `hostedChild:${sessionId}`;

/**
 * On a Mac: what a computer says of a sub-agent this Mac mirrors from it (`HostRouter.adopt`), kept
 * under the Mac's own id for that sub-agent. The task, how long it has worked and how it ended are
 * written down by `agent_run` there, in the computer's own settings, so the Mac's Agents tab reads
 * this copy of it. Persisted, so a relaunch with the computer off still says what each one was asked.
 */
export class HostedChildren {
  constructor(private readonly settings: Pick<SettingsStore, "getMany" | "set" | "has">) {}

  note(sessionId: string, child: DelegatedChild): void {
    const record: HostedChildRecord = {
      goal: child.goal, startedAt: child.startedAt, settledAt: child.settledAt, outcome: child.outcome,
      budgetMs: child.budgetMs ?? null,
      // Counted from now here: the computer's clock is not this Mac's.
      working: child.working ? { ms: child.working.ms, at: Date.now() } : null,
      ...(child.note ? { note: child.note } : {}),
    };
    this.settings.set(key(sessionId), record);
  }

  records(sessionIds: readonly string[]): Map<string, HostedChildRecord> {
    const values = this.settings.getMany(sessionIds.map(key));
    const out = new Map<string, HostedChildRecord>();
    for (const id of sessionIds) {
      const v = values.get(key(id));
      if (v && typeof v === "object") out.set(id, v as HostedChildRecord);
    }
    return out;
  }

  release(sessionId: string): void {
    if (this.settings.has(key(sessionId))) this.settings.set(key(sessionId), null);
  }
}
