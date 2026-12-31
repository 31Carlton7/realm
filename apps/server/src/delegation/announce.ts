import { IdSchema, type DelegationStrain } from "@realm/contracts";
import type { RpcServer } from "../rpc/server";
import type { DelegationEngine } from "./engine";

/** Where a session sits in its tree of sub-agents, and what one more of its own would be warned of. */
export type DelegationTree = { parentOf(sessionId: string): string | null; strain(sessionId: string): DelegationStrain | null };

/**
 * Publish one parent's live delegated runs, read straight back off the engine — see `onChange` on
 * `DelegationEngine` for why the engine hands over an id rather than a set.
 *
 * `parentSessionId` is not always a session. A reviewer the user asks for from a diff pane has no
 * delegating agent, so `review.ts` begins it under a synthetic key to keep it capped and
 * cancellable; there is no transcript for it to appear in, and announcing it would put a string no
 * session can ever match into a field typed as a session id.
 *
 * A session's Agents tab lists its sub-agents' own under them, so a change to a sub-agent of a
 * sub-agent is also a change to one row of every list above it: each session up the `tree` hears it
 * as its own child on that path changing, and reads that row again.
 */
export function announceDelegation(
  rpc: Pick<RpcServer, "broadcast">,
  engine: Pick<DelegationEngine, "liveRuns">,
  parentSessionId: string,
  childSessionId?: string,
  placesOnly?: true,
  tree?: DelegationTree,
): void {
  if (!IdSchema.safeParse(parentSessionId).success) return;
  const strain = (id: string) => {
    const s = tree?.strain(id);
    return s ? { strain: s } : {};
  };
  rpc.broadcast("delegation.changed", { sessionId: parentSessionId, running: engine.liveRuns(parentSessionId), ...(childSessionId ? { childId: childSessionId } : {}), ...(placesOnly ? { placesOnly } : {}), ...strain(parentSessionId) });
  if (placesOnly || !tree) return;
  const seen = new Set([parentSessionId]);
  for (let child = parentSessionId, above = tree.parentOf(child); above && !seen.has(above); child = above, above = tree.parentOf(child)) {
    seen.add(above);
    rpc.broadcast("delegation.changed", { sessionId: above, running: engine.liveRuns(above), childId: child, ...strain(above) });
  }
}
