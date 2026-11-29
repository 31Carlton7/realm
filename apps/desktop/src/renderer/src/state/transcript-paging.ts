import type { SessionEvent, StoredSessionEvent } from "@realm/contracts";
import type { Earlier } from "../panes/session/transcript-model";

/**
 * How a transcript is read from its end.
 *
 * A session can be tens of thousands of events long — one here is 48,000, about 100 MB over the wire
 * — and the pane draws a few hundred blocks of it. So an open reads back from the end until it has at
 * least `TAIL_EVENTS` and has reached a prompt, and the reader's scrolling up reads further back the
 * same way, `EARLIER_EVENTS` at a time. Every stretch read starts on a prompt, so a turn — a call and
 * its result, a run and its line — is never split across two reads.
 */
export const TAIL_EVENTS = 300;
export const EARLIER_EVENTS = 1000;
export const PAGE_BACK = 1000;
/** What an open paints first: the last screenful or so, from a page small enough to come back in a
 *  frame or two. The rest of the tail, up to `TAIL_EVENTS`, is read in front of it once the window
 *  is idle (`whenIdle`). */
export const FIRST_EVENTS = 60;
export const FIRST_PAGE = 150;
/** The longest the rest of the tail waits for the window to go idle after an open (`whenIdle`). */
export const FILL_IDLE_MS = 2000;
/** How far an open will read back to put the "new since you were here" rule where it belongs. A
 *  reader gone for longer than this starts at the end, with no rule. */
export const MARK_REACH = 5000;
/** What the prompter and the meter read off the log's last word on it, wherever that was said: the
 *  model and its options, the context meter, the written account, the suggested next move. Fetched
 *  on their own, a few events, so a tail that does not reach them still knows them. */
export const CARRIED_TYPES: SessionEvent["type"][] = ["init", "usage", "summary", "prompt_hint"];
export const CARRIED_LIMIT = 64;

export type ReadBefore = (beforeSeq: number, limit: number) => Promise<StoredSessionEvent[]>;

/**
 * Events before `beforeSeq`, read a page at a time back from there, until there are at least `want`
 * of them and the first is a prompt — or until the log's start (`earlier` null). With `reach`, the
 * first must also be at or before that seq, for as long as `MARK_REACH` allows. `firstPage` sizes the
 * first read only; any read after it is a `PAGE_BACK`.
 */
export async function readBack(read: ReadBefore, beforeSeq: number, want: number, reach: number | null = null, firstPage = PAGE_BACK): Promise<{ events: StoredSessionEvent[]; earlier: Earlier | null }> {
  let events: StoredSessionEvent[] = [];
  let before = beforeSeq;
  for (let size = firstPage; ; size = PAGE_BACK) {
    const page = await read(before, size);
    events = [...page, ...events];
    const done = stretchOf(events, want, reach, page.length < size);
    if (done) return done;
    before = page[0]!.seq;
  }
}

/** Where a read back stops in the `events` read so far: on a prompt at least `want` from their end
 *  (and at or before `reach`, as `readBack` has it), or at the log's start once `atStart`. Null when
 *  it has to read further back. */
export function stretchOf(events: StoredSessionEvent[], want: number, reach: number | null, atStart: boolean): { events: StoredSessionEvent[]; earlier: Earlier | null } | null {
  if (atStart) return { events, earlier: null };
  const reached = (seq: number) => reach === null || seq <= reach || events.length >= MARK_REACH;
  for (let i = events.length - want; i >= 0; i--) {
    const e = events[i]!;
    if (e.event.type === "user_message" && reached(e.seq)) return { events: events.slice(i), earlier: { from: e.seq, settledAt: settledBefore(events, i) } };
  }
  return null;
}

/** When the turn before `events[at]` settled, if the events read reach back to it: the last status
 *  that settles a run, which is the time the reducer gives that turn's run line. */
function settledBefore(events: readonly StoredSessionEvent[], at: number): number | null {
  for (let i = at - 1; i >= 0; i--) {
    const e = events[i]!.event;
    if (e.type === "status" && e.payload.status !== "running" && e.payload.status !== "waiting_permission") return e.ts;
  }
  return null;
}

/**
 * Run `go` once the window has a moment to spare, or after `FILL_IDLE_MS` whatever it is doing. What
 * an open reads past its first paint waits for this: a 1000-event page is megabytes the renderer
 * parses while it lays out the end it just drew, and a read the server answers ahead of the open's
 * other requests.
 */
export function whenIdle(go: () => void): void {
  if (typeof requestIdleCallback === "function") requestIdleCallback(() => go(), { timeout: FILL_IDLE_MS });
  else setTimeout(go, 1);
}
