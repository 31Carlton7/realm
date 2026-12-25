import { AsyncLocalStorage } from "node:async_hooks";
import type { Db } from "../db/database";

/** How long a Mac that never confirms keeps its ids here: one that has sent nothing for this long is
 *  treated as gone, as a revoked one is. */
export const STALE_CLIENT_MS = 30 * 24 * 60 * 60_000;

type Recording = { sessionId: string; record: () => void; recorded: boolean };

/** The send in flight on this async path, whose id is written by the transaction that stores its
 *  message (`recordWithMessage`). */
const sending = new AsyncLocalStorage<Recording>();

/**
 * Called inside the transaction that stores a `user_message` on `sessionId`: writes the delivery id of
 * the send that made it, if this is that send, so the message and its id commit together or not at all.
 */
export function recordWithMessage(sessionId: string): void {
  const r = sending.getStore();
  if (!r || r.recorded || r.sessionId !== sessionId) return;
  r.record();
  r.recorded = true;
}

/**
 * The computer's side of a Mac's held calls (`host_deliveries`): the delivery ids it has acted on, per
 * client, with the result it gave.
 *
 * A call whose id is already here does nothing and returns the stored result, so a Mac that lost a
 * reply and sent the call again sees the answer it would have seen the first time. A resend that
 * arrives while the first is still running waits for it. Ids are kept until the Mac confirms the
 * reply, and dropped with the Mac's access token.
 *
 * `client` is the caller's principal, `token:<id>` for a Mac, so two Macs' ids never meet, and a token
 * made again under the same name starts with none.
 */
export class HostDeliveries {
  private running = new Map<string, Promise<unknown>>();

  constructor(private db: Db) {}

  /** `act` once per (client, id). `sessionId` names the session a send stores its message on. */
  async once<T>(client: string, deliveryId: string, method: string, act: () => T | Promise<T>, sessionId?: string): Promise<T> {
    const stored = this.stored<T>(client, deliveryId);
    if (stored !== undefined) return stored;
    const key = `${client}\n${deliveryId}`;
    const inFlight = this.running.get(key);
    if (inFlight) return inFlight as Promise<T>;
    // An action with no transaction of its own to share (a session or space made, an answer, an
    // option, an interrupt, a queued message) has its id written as it returns; a synchronous one with
    // nothing in between. A send that stores its message writes the id in that transaction, and the
    // row it wrote is kept: the result is the same `{ ok: true }`.
    const finish = (value: T): T => { this.write(client, deliveryId, method, value); return value; };
    const out = sessionId === undefined ? act()
      : sending.run({ sessionId, record: () => this.write(client, deliveryId, method, { ok: true }), recorded: false }, act);
    if (!(out instanceof Promise)) return finish(out);
    const run = out.then(finish);
    this.running.set(key, run);
    try { return await run; } finally { this.running.delete(key); }
  }

  /** The Mac has these replies: forget their ids. */
  confirm(client: string, ids: readonly string[]): void {
    const del = this.db.prepare("DELETE FROM host_deliveries WHERE client = ? AND delivery_id = ?");
    for (const id of ids) del.run(client, id);
  }

  /** Every token client's ids whose token is not in `valid` (revoked, or never on this computer). */
  forgetRevoked(valid: ReadonlySet<string>): number {
    const clients = this.db.prepare("SELECT DISTINCT client FROM host_deliveries WHERE client LIKE 'token:%'").all() as { client: string }[];
    let gone = 0;
    for (const { client } of clients) {
      if (valid.has(client.slice("token:".length))) continue;
      gone += Number(this.db.prepare("DELETE FROM host_deliveries WHERE client = ?").run(client).changes);
    }
    return gone;
  }

  /** Every client's ids, when that client has sent nothing kept here for `STALE_CLIENT_MS`. */
  forgetStale(now = Date.now()): number {
    return Number(this.db.prepare(`DELETE FROM host_deliveries WHERE client IN
      (SELECT client FROM host_deliveries GROUP BY client HAVING MAX(created_at) < ?)`).run(now - STALE_CLIENT_MS).changes);
  }

  private stored<T>(client: string, deliveryId: string): T | undefined {
    const r = this.db.prepare("SELECT result_json FROM host_deliveries WHERE client = ? AND delivery_id = ?").get(client, deliveryId) as { result_json: string } | undefined;
    return r ? JSON.parse(r.result_json) as T : undefined;
  }

  private write(client: string, deliveryId: string, method: string, result: unknown): void {
    this.db.prepare("INSERT OR IGNORE INTO host_deliveries (client, delivery_id, method, result_json, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(client, deliveryId, method, JSON.stringify(result), Date.now());
  }
}
