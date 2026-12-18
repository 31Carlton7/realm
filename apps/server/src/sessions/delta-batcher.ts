import { sessionEvent, type SessionEventOf } from "@realm/contracts";

/** How long a session's streamed text gathers before it goes out: two frames at 60 Hz. An agent
 *  streams a token every few milliseconds, and each one sent alone was its own socket frame to every
 *  window and to Electron main. */
export const DELTA_BATCH_MS = 33;

type Pending = { messageId: string; delta: string; at: number; ts: number; timer: NodeJS.Timeout };

/**
 * `assistant_delta`s coalesced per session: one delta out per `DELTA_BATCH_MS` instead of one per
 * token. The batch keeps its first delta's `at` and `ts` and joins the text, which is exactly what a
 * client would have built from the deltas one at a time (`appendDelta` places a delta by `at`).
 *
 * A batch only ever holds one contiguous run of one message: a delta for another message, or one
 * that does not start where the batch ends, sends what is held first. The caller flushes a session
 * before anything else of that session goes out, so a delta never arrives after the event it came
 * before.
 */
export class DeltaBatcher {
  private pending = new Map<string, Pending>();
  constructor(private send: (sessionId: string, event: SessionEventOf<"assistant_delta">) => void, private windowMs = DELTA_BATCH_MS) {}

  push(sessionId: string, messageId: string, delta: string, at: number, ts: number): void {
    const held = this.pending.get(sessionId);
    if (held && held.messageId === messageId && held.at + held.delta.length === at) { held.delta += delta; return; }
    if (held) this.flush(sessionId);
    const timer = setTimeout(() => this.flush(sessionId), this.windowMs);
    timer.unref();
    this.pending.set(sessionId, { messageId, delta, at, ts, timer });
  }

  /** Send what this session holds now, if anything. */
  flush(sessionId: string): void {
    const held = this.pending.get(sessionId);
    if (!held) return;
    clearTimeout(held.timer);
    this.pending.delete(sessionId);
    this.send(sessionId, sessionEvent("assistant_delta", { messageId: held.messageId, delta: held.delta, at: held.at }, held.ts));
  }

  /** Drop what this session holds without sending it: the session is gone, and a delta for it would
   *  reach clients after `sessions.deleted` had. */
  discard(sessionId: string): void {
    const held = this.pending.get(sessionId);
    if (!held) return;
    clearTimeout(held.timer);
    this.pending.delete(sessionId);
  }

  /** Shutdown: drop what is held. Nobody is listening for the rest of a reply the engine will not finish. */
  clear(): void {
    for (const { timer } of this.pending.values()) clearTimeout(timer);
    this.pending.clear();
  }
}
