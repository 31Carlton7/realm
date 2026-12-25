import type { Db } from "../db/database";
import { newId } from "@realm/contracts";

export type OutboxMethod = "sessions.send" | "sessions.respondPermission" | "sessions.interrupt" | "sessions.setOptions";

export type Held = { id: string; sessionId: string; method: OutboxMethod; params: Record<string, unknown>; deliveryId: string; createdAt: number };

type Row = { id: string; session_id: string; method: OutboxMethod; params_json: string; delivery_id: string; created_at: number };

const toHeld = (r: Row): Held => ({
  id: r.id, sessionId: r.session_id, method: r.method, params: JSON.parse(r.params_json) as Record<string, unknown>, deliveryId: r.delivery_id, createdAt: r.created_at,
});

/** The calls for sessions on other computers that have not reached them yet, oldest first. See the
 *  host_outbox migration and `HostRouter`. */
export class HostOutboxStore {
  constructor(private db: Db) {}

  add(sessionId: string, method: OutboxMethod, params: Record<string, unknown>): Held {
    const last = this.db.prepare("SELECT MAX(created_at) AS at FROM host_outbox WHERE session_id = ?").get(sessionId) as { at: number | null };
    // Strictly after the last one, so two calls in one millisecond still leave in the order they came.
    const held: Held = { id: newId(), sessionId, method, params, deliveryId: newId(), createdAt: Math.max(Date.now(), (last.at ?? 0) + 1) };
    this.put(held);
    return held;
  }

  /** A row taken out and given back, at its old place in line. */
  put(h: Held): void {
    this.db.prepare("INSERT INTO host_outbox (id, session_id, method, params_json, delivery_id, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(h.id, h.sessionId, h.method, JSON.stringify(h.params), h.deliveryId, h.createdAt);
  }

  setParams(id: string, params: Record<string, unknown>): void {
    this.db.prepare("UPDATE host_outbox SET params_json = ? WHERE id = ?").run(JSON.stringify(params), id);
  }

  first(sessionId: string): Held | null {
    const r = this.db.prepare("SELECT * FROM host_outbox WHERE session_id = ? ORDER BY created_at, id LIMIT 1").get(sessionId) as Row | undefined;
    return r ? toHeld(r) : null;
  }

  all(sessionId: string): Held[] {
    return (this.db.prepare("SELECT * FROM host_outbox WHERE session_id = ? ORDER BY created_at, id").all(sessionId) as Row[]).map(toHeld);
  }

  has(id: string): boolean {
    return this.db.prepare("SELECT 1 FROM host_outbox WHERE id = ?").get(id) !== undefined;
  }

  remove(id: string): void {
    this.db.prepare("DELETE FROM host_outbox WHERE id = ?").run(id);
  }

  /** The sessions with something waiting, each with the computer it runs on. */
  waiting(): { sessionId: string; hostId: string }[] {
    return this.db.prepare(`SELECT DISTINCT o.session_id AS sessionId, s.host AS hostId FROM host_outbox o JOIN sessions s ON s.id = o.session_id`)
      .all() as { sessionId: string; hostId: string }[];
  }
}
