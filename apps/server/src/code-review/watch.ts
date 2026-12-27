import { isDeepStrictEqual } from "node:util";
import { parsePrRef, prKey, type PrLive, type PrRef } from "@realm/contracts";
import type { NotificationsService } from "../notifications/service";
import type { RpcServer } from "../rpc/server";
import { RpcError } from "../store/rows";
import type { DispatchedRun, GhClient } from "./gh";
import type { CodeReviewService } from "./service";

/** How often a request is read again: while a check is queued or running (or GitHub is still working
 *  out whether it can merge), once everything has settled, and when only a ship is holding it — nobody
 *  is looking, and the read is for the moment it merges. An agent waiting on checks is between the two:
 *  nobody watches the seconds, and its run takes minutes. */
const FAST_MS = 10_000;
const AGENT_MS = 30_000;
const SETTLED_MS = 60_000;
const UNSEEN_MS = 300_000;
/** A failing read waits twice as long each time, up to this. */
const BACKOFF_MAX_MS = 300_000;
/** One read costs about one point of GitHub's 5,000-an-hour GraphQL budget; ten requests every ten
 *  seconds would spend 3,600 of it. Past this many, the least recently watched slow to `SETTLED_MS`. */
export const FAST_POLL_MAX = 8;
/**
 * The reads an hour the watcher keeps to, leaving the rest of the 5,000 to the person and to agents' own
 * `gh`. What is on screen spends first, and what only an agent or a ship holds shares what is left, each
 * read less often the more of them there are. Neither group is squeezed below `GROUP_READS_MIN`, so the
 * most it can spend is a full fast lane and both minimums: 2,880 + 600 + 600. A `pr_wait` also reads the
 * runs started by hand at the head, at most once an agent's pace, and those reads count in the agents' share.
 */
export const HOURLY_READS = 3_000;
const GROUP_READS_MIN = 600;
/** Checks that are all done are believed once the last has been over this long: GitHub lists a job that
 *  waits for another only when its turn comes, so a run can look finished between two of its stages. */
const CHECKS_QUIET_MS = 20_000;
/** Readings and told events kept after a request is let go, oldest out first. */
const KEPT_MAX = 2_000;
const HOUR_MS = 3_600_000;
/** Between the first reads after GitHub's limit refills, so they do not all start at once. */
const RESUME_GAP_MS = 500;
/** A ship is watched for a day: long enough for its checks to run and a review to land. */
export const SHIP_WATCH_MS = 86_400_000;

/** Errors that another read will not fix. */
export const FINAL_ERRORS = new Set(["GH_MISSING", "GH_SIGNED_OUT", "PR_NOT_FOUND"]);

/** The required checks' names at one head, out of the checks that had been listed when it was asked. */
type Required = { sha: string; asked: Set<string>; names: Set<string> };

/** The runs started by hand at one head, when they were last read, and why the last read failed if it did. */
export type HeadRuns = { sha: string; runs: DispatchedRun[]; readAt: number; error: string | null };

type Watched = {
  ref: PrRef;
  /** Each holder and when it lets go on its own (Infinity until it unwatches). */
  holders: Map<string, number>;
  live: PrLive | null;
  /** When a holder last asked for it: the fast-poll cap keeps the most recent. */
  watchedAt: number;
  failures: number;
  timer: ReturnType<typeof setTimeout> | null;
  reading: Promise<PrLive> | null;
  required: Required | null;
  /** The holders that also wait on the runs started by hand at the head: a `pr_wait` for checks. */
  runsFor: Set<string>;
  runs: HeadRuns | null;
  /** The heads whose failing checks have been told. */
  failureTold: Set<string>;
};

/** Every check at this head is over, and no later stage has shown up since. False with no checks at all. */
export function checksFinished(live: PrLive): boolean {
  if (live.checks.length === 0 || live.checks.some((c) => c.phase !== "done")) return false;
  return live.checkedAt - Math.max(...live.checks.map((c) => c.completedAt ?? c.startedAt ?? 0)) >= CHECKS_QUIET_MS;
}

const busy = (live: PrLive): boolean => live.mergeable === "unknown" || (live.checks.length > 0 && !checksFinished(live));
/** Two readings that say the same thing: when GitHub answered is not news. */
const sameReading = (a: PrLive, b: PrLive): boolean => isDeepStrictEqual({ ...a, checkedAt: 0 }, { ...b, checkedAt: 0 });

/**
 * Something that happened to a request at one head, told once for that head however often the request is
 * let go and watched again: `checks_failed` at the first failure, `checks_finished` when every check is
 * over and none failed (a failed run made good by a re-run tells both). `news` is false when Realm's
 * first look at the request already found it so.
 */
export type PrEvent = {
  kind: "checks_failed" | "checks_finished" | "conflicts" | "merged";
  ref: PrRef; headSha: string; live: PrLive; news: boolean;
};

/** One read's result: the reading, or why there is none and the last one there was. */
export type PrReading = { live: PrLive; error: null } | { live: PrLive | null; error: Error };

/** A window's connection: its holds go when it closes, whether or not it said unwatch first. */
export type WatchClient = { once(event: "close", listener: () => void): unknown };

/** A holder as its surface named it: `tab:<itemId>`, without the mount (`~n`) a window adds or the
 *  connection (`@cN`) added here. */
export const baseHolder = (holder: string): string => holder.replace(/[~@].*$/s, "");

/**
 * Pull requests kept live while something needs them: a Pull request tab (`tab:<itemId>`), a Changes
 * pane (`changes:<environmentId>`), a ship (`ship:<shipId>`, for a day), an agent's `pr_wait`
 * (`agent:<sessionId>`, while the call is open), or an open row of the team board
 * (`board:<rowId>`). Each request is read on its own clock until its last holder lets go or it merges
 * or closes, and a reading that changed is broadcast as `codeReview.prChanged` and written over Code
 * review's held detail.
 *
 * It reads and never writes to GitHub. What it writes is Realm's own: a notification when a request it
 * saw open merges, and one when checks fail at a head it had not seen fail. A request only agents
 * or the board hold makes neither: the agent asked, and the board tells its owner.
 */
export class PrWatcher {
  private readonly watched = new Map<string, Watched>();
  private readonly now: () => number;
  private closed = false;
  /** Each window's connection and the name its holds carry, so one window letting go of a request
   *  never takes another's hold of it, and a window that goes takes its holds with it. */
  private readonly clients = new WeakMap<WatchClient, string>();
  private clientSeq = 0;
  /** Until when GitHub's rate limit stops every read, or 0. */
  private pausedUntil = 0;
  /** The last good reading of each request, which outlives its holders. */
  private readonly kept = new Map<string, { live: PrLive; required: Required | null }>();
  private readonly toldEvents = new Set<string>();
  private readonly eventListeners = new Set<(e: PrEvent) => void>();
  private readonly readingListeners = new Map<string, Set<(r: PrReading) => void>>();

  constructor(private readonly d: {
    gh: GhClient | null;
    rpc: Pick<RpcServer, "broadcast">;
    codeReview: Pick<CodeReviewService, "applyLive">;
    notifications: Pick<NotificationsService, "prMerged" | "prChecksFailed">;
    /** The space a holder belongs to: an environment's, a ship's, a tab's. */
    spaceOf: (holder: string) => string | null;
    now?: () => number;
  }) {
    this.now = d.now ?? Date.now;
  }

  /** Hold `ref` live for `holder` and answer its reading. A holder new to it reads it now, unless it
   *  takes one up to `maxAgeMs` old and there is one. With `runs`, the runs started by hand at its
   *  head are read too while this holder holds it (`runsAt`). */
  async watch(ref: PrRef, holder: string, opts: { ttlMs?: number; client?: WatchClient | null; maxAgeMs?: number; runs?: boolean } = {}): Promise<PrLive> {
    if (this.closed) throw new RpcError("CLOSED", "the server is shutting down");
    holder = this.heldBy(holder, opts.client);
    const key = prKey(ref);
    let w = this.watched.get(key);
    if (!w) {
      w = { ref, holders: new Map(), live: null, watchedAt: 0, failures: 0, timer: null, reading: null, required: this.kept.get(key)?.required ?? null, runsFor: new Set(), runs: null, failureTold: new Set() };
      this.watched.set(key, w);
    }
    const fresh = !w.holders.has(holder);
    w.holders.set(holder, opts.ttlMs === undefined ? Infinity : this.now() + opts.ttlMs);
    if (opts.runs) w.runsFor.add(holder);
    w.watchedAt = this.now();
    if (!fresh && w.live) return w.live;
    const kept = this.kept.get(key)?.live;
    const age = kept ? this.now() - kept.checkedAt : Infinity;
    // A holder that waits on runs started by hand reads now when none have been read at the kept head.
    const runsKnown = !opts.runs || (kept !== undefined && w.runs?.sha === kept.headSha);
    if (kept && opts.maxAgeMs !== undefined && age <= opts.maxAgeMs && runsKnown) {
      w.live ??= kept;
      if (!w.reading) this.schedule(w, age);
      return kept;
    }
    try {
      return await this.read(w);
    } catch (e) {
      // Nothing to show and nothing a later read will change: this holder is not kept waiting on it.
      if (!w.live && e instanceof RpcError && FINAL_ERRORS.has(e.code)) this.release(w, holder);
      throw e;
    }
  }

  unwatch(ref: PrRef, holder: string, client?: WatchClient | null): void {
    const w = this.watched.get(prKey(ref));
    if (w) this.release(w, this.heldBy(holder, client));
  }

  private release(w: Watched, holder: string): void {
    w.holders.delete(holder);
    w.runsFor.delete(holder);
    if (w.holders.size === 0) this.drop(w);
  }

  /** `holder` as `client`'s own: the first hold a connection takes names it and lets go of all of its
   *  holds when it closes. */
  private heldBy(holder: string, client: WatchClient | null | undefined): string {
    if (!client) return holder;
    let id = this.clients.get(client);
    if (!id) {
      const mine = `@c${++this.clientSeq}`;
      this.clients.set(client, (id = mine));
      client.once("close", () => {
        for (const w of [...this.watched.values()]) for (const h of [...w.holders.keys()]) if (h.endsWith(mine)) this.release(w, h);
      });
    }
    return holder + id;
  }

  /** A ship that opened or found a request: watched for a day from when it shipped. */
  watchShip(ship: { id: string; prUrl: string | null; createdAt: number }): void {
    const ref = ship.prUrl ? parsePrRef(ship.prUrl) : null;
    const ttlMs = ship.createdAt + SHIP_WATCH_MS - this.now();
    if (!ref || ttlMs <= 0) return;
    void this.watch(ref, `ship:${ship.id}`, { ttlMs }).catch(() => {});
  }

  /** The last good reading of `ref`, however old. */
  lastReading(ref: PrRef): PrLive | null {
    return this.kept.get(prKey(ref))?.live ?? null;
  }

  /** The runs started by hand at `headSha` as last read for a holder that asked for them, or null when
   *  none has been read at that head yet. */
  runsAt(ref: PrRef, headSha: string): HeadRuns | null {
    const runs = this.watched.get(prKey(ref))?.runs;
    return runs?.sha === headSha ? runs : null;
  }

  /** When reads start again after GitHub's rate limit ran out, or null while nothing is stopping them. */
  limitedUntil(): number | null {
    return this.pausedUntil > this.now() ? this.pausedUntil : null;
  }

  /** How often a request an agent is waiting on is read now, with everything else being watched. */
  agentPaceMs(): number {
    return AGENT_MS * this.stretch().unseen;
  }

  /** Hear every read of `ref` while something holds it, the ones that changed nothing included. */
  onReading(ref: PrRef, listener: (r: PrReading) => void): () => void {
    const key = prKey(ref);
    const set = this.readingListeners.get(key) ?? new Set();
    set.add(listener);
    this.readingListeners.set(key, set);
    return () => {
      set.delete(listener);
      if (set.size === 0 && this.readingListeners.get(key) === set) this.readingListeners.delete(key);
    };
  }

  /** Hear what happens to the watched requests (`PrEvent`). It hears, and holds nothing. */
  onEvent(listener: (e: PrEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => { this.eventListeners.delete(listener); };
  }

  /** Who holds `ref`, for the tests that check a holder arrived. */
  holders(ref: PrRef): string[] {
    return [...(this.watched.get(prKey(ref))?.holders.keys() ?? [])];
  }

  close(): void {
    this.closed = true;
    for (const w of this.watched.values()) if (w.timer) clearTimeout(w.timer);
    this.watched.clear();
    this.eventListeners.clear();
    this.readingListeners.clear();
  }

  private drop(w: Watched): void {
    if (w.timer) clearTimeout(w.timer);
    w.timer = null;
    if (this.watched.get(prKey(w.ref)) === w) this.watched.delete(prKey(w.ref));
  }

  /** One read at a time per request, joined by whoever asks while it runs. */
  private read(w: Watched): Promise<PrLive> {
    if (w.reading) return w.reading;
    if (w.timer) clearTimeout(w.timer);
    w.timer = null;
    w.reading = this.poll(w).finally(() => {
      w.reading = null;
      this.schedule(w);
    });
    return w.reading;
  }

  private async poll(w: Watched): Promise<PrLive> {
    if (!this.d.gh) throw new RpcError("GH_MISSING", "gh is not installed on this Mac");
    const gh = this.d.gh;
    const key = prKey(w.ref);
    let live: PrLive;
    try {
      // The limit is the account's, so one refusal stops every request's reads rather than each finding out.
      if (this.limitedUntil() !== null) throw new RpcError("GH_RATE_LIMITED", "GitHub's rate limit for this account is spent");
      live = await gh.live(w.ref, this.now());
    } catch (e) {
      if (this.limitedUntil() === null) {
        w.failures++;
        if (e instanceof RpcError && e.code === "GH_RATE_LIMITED") this.pausedUntil = (await gh.rateLimitReset().catch(() => null)) ?? 0;
      }
      const error = e instanceof Error ? e : new Error(String(e));
      if (w.live) this.publish(w, { ...w.live, error: error.message });
      this.heard(key, { live: w.live, error });
      throw e;
    }
    w.failures = 0;
    live = await this.withRequired(w, live);
    await this.withRuns(w, live);
    const prev = w.live;
    const known = this.kept.has(key);
    this.kept.delete(key);
    this.kept.set(key, { live, required: w.required });
    dropOldest(this.kept);
    this.publish(w, live);
    this.tell(w, prev, live);
    this.announce(w.ref, live, known);
    this.heard(key, { live, error: null });
    // Merged or closed is the last thing there is to read.
    if (live.state !== "open") this.drop(w);
    return live;
  }

  private publish(w: Watched, live: PrLive): void {
    const prev = w.live;
    w.live = live;
    if (prev && sameReading(prev, live)) return;
    this.d.rpc.broadcast("codeReview.prChanged", { key: prKey(w.ref), live });
    if (live.error === null) this.d.codeReview.applyLive(live);
  }

  private heard(key: string, reading: PrReading): void {
    for (const listener of [...(this.readingListeners.get(key) ?? [])]) listener(reading);
  }

  private announce(ref: PrRef, live: PrLive, news: boolean): void {
    const kinds: PrEvent["kind"][] = [];
    if (live.state === "merged") kinds.push("merged");
    if (live.state === "open") {
      if (live.checks.some((c) => c.state === "failure")) kinds.push("checks_failed");
      else if (checksFinished(live)) kinds.push("checks_finished");
      if (live.mergeable === "conflicting") kinds.push("conflicts");
    }
    for (const kind of kinds) {
      const told = `${prKey(ref)}@${live.headSha}:${kind}`;
      if (this.toldEvents.has(told)) continue;
      this.toldEvents.add(told);
      dropOldest(this.toldEvents);
      for (const listener of [...this.eventListeners]) {
        try { listener({ kind, ref, headSha: live.headSha, live, news }); }
        catch (e) { console.error(`[pr-watch] a listener failed on ${kind}: ${e instanceof Error ? e.message : String(e)}`); }
      }
    }
  }

  /** Marks the checks a branch rule requires, asked once per head and again when a check it had not
   *  listed turns up. A failed lookup leaves them unmarked and is asked again next read: not knowing
   *  which checks are required is no reason to show none. */
  private async withRequired(w: Watched, live: PrLive): Promise<PrLive> {
    if (live.checks.length === 0) return live;
    const asked = w.required?.sha === live.headSha ? w.required.asked : null;
    if (!asked || live.checks.some((c) => !asked.has(c.name))) {
      try { w.required = { sha: live.headSha, asked: new Set(live.checks.map((c) => c.name)), names: new Set(await this.d.gh!.requiredChecks(w.ref)) }; }
      catch { if (!asked) return live; }
    }
    if (!w.required) return live;
    const names = w.required.names;
    return names.size === 0 ? live : { ...live, checks: live.checks.map((c) => (names.has(c.name) ? { ...c, required: true } : c)) };
  }

  /** Reads the runs started by hand at the head for the holders that asked: at most once an agent's pace
   *  however often a pane reads the request, and at once for a head not read yet. A failed read keeps
   *  the runs it had and says why, so a wait is not held on a list it cannot get. */
  private async withRuns(w: Watched, live: PrLive): Promise<void> {
    if (w.runsFor.size === 0 || live.state !== "open") return;
    const last = w.runs?.sha === live.headSha ? w.runs : null;
    // A second's slack, so a read due at the agents' pace is not put off a whole read by a timer that fired early.
    if (last && live.checkedAt - last.readAt < this.agentPaceMs() - 1_000) return;
    try { w.runs = { sha: live.headSha, runs: await this.d.gh!.dispatchedRuns(w.ref, live.headSha), readAt: live.checkedAt, error: null }; }
    catch (e) { w.runs = { sha: live.headSha, runs: last?.runs ?? [], readAt: live.checkedAt, error: e instanceof Error ? e.message : String(e) }; }
  }

  /**
   * The notifications. Each needs a reading before this one: a request first read already merged, or
   * already failing, is old news to whoever opened it.
   */
  private tell(w: Watched, prev: PrLive | null, live: PrLive): void {
    if (!prev || ![...w.holders.keys()].some((h) => !/^(agent|board):/.test(h))) return;
    const spaceId = this.spaceOf(w);
    if (prev.state === "open" && live.state === "merged") {
      this.d.notifications.prMerged({ spaceId, ref: w.ref, title: `#${w.ref.number} merged into ${live.base}`, body: live.title || null });
      return;
    }
    const failed = live.checks.filter((c) => c.state === "failure");
    if (live.state !== "open" || failed.length === 0 || w.failureTold.has(live.headSha)) return;
    w.failureTold.add(live.headSha);
    if (prev.headSha === live.headSha && prev.checks.some((c) => c.state === "failure")) return;
    this.d.notifications.prChecksFailed({ spaceId, ref: w.ref, headSha: live.headSha,
      title: `${failed.length} ${failed.length === 1 ? "check" : "checks"} failed on #${w.ref.number}`, body: failed.map((c) => c.name).join(", ") });
  }

  private spaceOf(w: Watched): string | null {
    for (const holder of w.holders.keys()) {
      const id = this.d.spaceOf(baseHolder(holder));
      if (id) return id;
    }
    return null;
  }

  /** The next read, counted from one `sinceMs` ago. */
  private schedule(w: Watched, sinceMs = 0): void {
    if (this.closed || this.watched.get(prKey(w.ref)) !== w || !this.holdersLeft(w)) return;
    let delay = this.cadence(w);
    if (w.failures > 0) delay = Math.min(delay * 2 ** w.failures, BACKOFF_MAX_MS);
    delay = Math.max(0, delay - sinceMs);
    const limited = this.limitedUntil();
    if (limited !== null) delay = Math.max(delay, limited - this.now() + [...this.watched.values()].indexOf(w) * RESUME_GAP_MS);
    if (w.timer) clearTimeout(w.timer);
    w.timer = setTimeout(() => { if (this.holdersLeft(w)) void this.read(w).catch(() => {}); }, delay);
    w.timer.unref?.();
  }

  /** Lets go of the holders whose time is up, and of the request when none are left. */
  private holdersLeft(w: Watched): boolean {
    const now = this.now();
    for (const [holder, until] of w.holders) if (until <= now) { w.holders.delete(holder); w.runsFor.delete(holder); }
    if (w.holders.size === 0) this.drop(w);
    return w.holders.size > 0;
  }

  private cadence(w: Watched): number {
    if (this.fastPolled().includes(w)) return FAST_MS;
    return this.pace(w) * this.stretch()[this.seen(w) ? "seen" : "unseen"];
  }

  /** How often a request outside the fast lane is read when there is budget for all of them. */
  private pace(w: Watched): number {
    if (this.seen(w)) return SETTLED_MS;
    const holds = (kind: string) => [...w.holders.keys()].some((h) => h.startsWith(kind));
    const runsGoing = w.runsFor.size > 0 && w.live !== null && w.runs?.sha === w.live.headSha && w.runs.runs.some((r) => r.phase !== "done");
    const moving = !w.live || busy(w.live) || w.live.checks.length === 0 || runsGoing;
    if (holds("agent:")) return moving ? AGENT_MS : SETTLED_MS;
    return holds("board:") && moving ? SETTLED_MS : UNSEEN_MS;
  }

  /** How many times slower than its pace each group is read, to keep to `HOURLY_READS`. */
  private stretch(): { seen: number; unseen: number } {
    const fast = this.fastPolled();
    const slow = [...this.watched.values()].filter((w) => !fast.includes(w));
    const hourly = (ws: Watched[]) => ws.reduce((n, w) => n + HOUR_MS / this.pace(w), 0);
    const runReads = [...this.watched.values()].filter((w) => w.runsFor.size > 0).length * (HOUR_MS / AGENT_MS);
    let left = HOURLY_READS - fast.length * (HOUR_MS / FAST_MS);
    const share = (ws: Watched[], also = 0) => {
      const want = hourly(ws) + also;
      const room = Math.max(left, GROUP_READS_MIN);
      left -= Math.min(want, room);
      return Math.max(1, want / room);
    };
    return { seen: share(slow.filter((w) => this.seen(w))), unseen: share(slow.filter((w) => !this.seen(w)), runReads) };
  }

  /** Held by a tab or a pane someone can see, not only by a ship, an agent or the team board. */
  private seen(w: Watched): boolean {
    return [...w.holders.keys()].some((h) => !/^(ship|agent|board):/.test(h));
  }

  private fastPolled(): Watched[] {
    return [...this.watched.values()]
      .filter((x) => this.seen(x) && x.live !== null && busy(x.live))
      .sort((a, b) => b.watchedAt - a.watchedAt)
      .slice(0, FAST_POLL_MAX);
  }
}

function dropOldest(kept: Map<string, unknown> | Set<string>): void {
  if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value!);
}
