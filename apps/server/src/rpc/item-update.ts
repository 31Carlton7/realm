import type { Item } from "@realm/contracts";
import type { ItemsStore } from "../store/items";
import type { RpcServer } from "./server";

export type ItemUpdateDeps = {
  items: Pick<ItemsStore, "update">;
  rpc: Pick<RpcServer, "broadcast">;
  /** Realm's own memory learning, where it is on: archiving a session is the moment it is read. */
  memoryLearning?: { sessionArchived(sessionId: string): void } | null;
  summaries?: { onEnded(sessionId: string): Promise<void> };
};

/**
 * `items.update`: a sidebar row renamed, pinned, archived or reordered. One path for the window and
 * for the agent's `session_update`, so a session an agent archives is read for memory and recapped
 * exactly as one the person archives is.
 */
export function updateItem(d: ItemUpdateDeps, p: { id: string; title?: string; pinned?: boolean; archived?: boolean; sortOrder?: number }): Item {
  const r = d.items.update(p);
  // A session put away is read for memory and recapped now, rather than after its quiet spell.
  if (p.archived === true && r.kind === "session") {
    d.memoryLearning?.sessionArchived(r.refId);
    void d.summaries?.onEnded(r.refId);
  }
  d.rpc.broadcast("items.changed", { spaceId: r.spaceId });
  return r;
}
