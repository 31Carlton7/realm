/**
 * Which of the transcripts a window holds it may let go of.
 *
 * A transcript is the whole of a session's log the window has read, reduced, and it keeps taking that
 * session's events for as long as it is held. One that nothing shows any more is memory for nobody,
 * and it grows while its agent works: a window that opened forty sessions over a few days held all
 * forty, live (the 5.8 GB renderer of the perf review).
 *
 * What shows a transcript says so with a hold (`hold`/`release`, counted, since two panes may show
 * one session). One that nothing holds is kept a while, for the quick return a pane closed by mistake
 * or a glance at another space makes: up to `graceMs`, and no more than `cap` of them, the one let go
 * longest ago dropped first. Past either it is dropped, and a later open reads its end again.
 *
 * Pure bookkeeping over ids and times, so the rule is tested without a store or a clock.
 */
export class TranscriptRetention {
  private readonly holds = new Map<string, number>();
  /** Since when each held-by-nothing transcript has been so, oldest first (a Map keeps insertion order). */
  private readonly unheldSince = new Map<string, number>();

  constructor(readonly graceMs: number, readonly cap: number) {}

  hold(id: string): void {
    this.holds.set(id, (this.holds.get(id) ?? 0) + 1);
    this.unheldSince.delete(id);
  }

  release(id: string, now: number): void {
    const n = (this.holds.get(id) ?? 0) - 1;
    if (n > 0) { this.holds.set(id, n); return; }
    this.holds.delete(id);
    // Re-inserted, so the order is when each was let go.
    this.unheldSince.delete(id);
    this.unheldSince.set(id, now);
  }

  isHeld(id: string): boolean { return this.holds.has(id); }

  /**
   * The transcripts of `present` to drop at `now`: each nothing has held for `graceMs`, and past the
   * newest `cap` of the rest, the older ones. One present that this has never seen held is counted as
   * let go now, so a transcript read without a holder (a store action that reads a log to act on it)
   * is not kept forever either. Forgets what is no longer present.
   */
  evict(present: Iterable<string>, now: number): string[] {
    const here = new Set(present);
    for (const id of this.unheldSince.keys()) if (!here.has(id)) this.unheldSince.delete(id);
    for (const id of here) if (!this.holds.has(id) && !this.unheldSince.has(id)) this.unheldSince.set(id, now);
    const out: string[] = [];
    for (const [id, since] of this.unheldSince) if (now - since >= this.graceMs) out.push(id);
    const kept = [...this.unheldSince.keys()].filter((id) => !out.includes(id));
    out.push(...kept.slice(0, Math.max(0, kept.length - this.cap)));
    for (const id of out) this.unheldSince.delete(id);
    return out;
  }

  /** How long until the next one is due, or null when nothing waits. */
  nextDueIn(now: number): number | null {
    const first = this.unheldSince.values().next();
    return first.done ? null : Math.max(0, first.value + this.graceMs - now);
  }
}
