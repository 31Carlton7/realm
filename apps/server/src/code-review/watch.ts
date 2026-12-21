import { isDeepStrictEqual } from "node:util";
import { parsePrRef, prKey, type PrLive, type PrRef } from "@realm/contracts";
import type { NotificationsService } from "../notifications/service";
import type { RpcServer } from "../rpc/server";
import { RpcError } from "../store/rows";
import type { GhClient } from "./gh";
import type { CodeReviewService } from "./service";

/** How often a request is read again: while a check is queued or running (or GitHub is still working
 *  out whether it can merge), once everything has settled, and when only a ship is holding it — nobody
 *  is looking, and the read is for the moment it merges. */
const FAST_MS = 10_000;
const SETTLED_MS = 60_000;
const UNSEEN_MS = 300_000;
/** A failing read waits twice as long each time, up to this. */
const BACKOFF_MAX_MS = 300_000;
/** One read costs about one point of GitHub's 5,000-an-hour GraphQL budget; ten requests every ten
 *  seconds would spend 3,600 of it. Past this many, the least recently watched slow to `SETTLED_MS`. */
export const FAST_POLL_MAX = 8;
/** A ship is watched for a day: long enough for its checks to run and a review to land. */
export const SHIP_WATCH_MS = 86_400_000;

/** Errors that another read will not fix. */
const FINAL_ERRORS = new Set(["GH_MISSING", "GH_SIGNED_OUT", "PR_NOT_FOUND"]);

type Watched = {
  ref: PrRef;
  /** Each holder and when it lets go on its own (Infinity until it unwatches). */
  holders: Map<string, number>;
  live: PrLive | null;
  /** When a holder last asked for it: the fast-poll cap keeps the most recent. */
  watchedAt: number;
  failures: number;
  /** Until when GitHub's rate limit stops reads, or 0. */
  pausedUntil: number;
  timer: ReturnType<typeof setTimeout> | null;
  reading: Promise<PrLive> | null;
  /** The required checks' names, read once per head. */
  required: { sha: string; names: Set<string> } | null;
  /** The heads whose failing checks have been told. */
  failureTold: Set<string>;
};

const busy = (live: PrLive): boolean => live.mergeable === "unknown" || live.checks.some((c) => c.phase !== "done");
/** Two readings that say the same thing: when GitHub answered is not news. */
const sameReading = (a: PrLive, b: PrLive): boolean => isDeepStrictEqual({ ...a, checkedAt: 0 }, { ...b, checkedAt: 0 });

/** A window's connection: its holds go when it closes, whether or not it said unwatch first. */
export type WatchClient = { once(event: "close", listener: () => void): unknown };

/** A holder as its surface named it: `tab:<itemId>`, without the mount (`~n`) a window adds or the
 *  connection (`@cN`) added here. */
export const baseHolder = (holder: string): string => holder.replace(/[~@].*$/s, "");

/**
 * Pull requests kept live while something needs them: a Pull request tab (`tab:<itemId>`), a Changes
 * pane (`changes:<environmentId>`), or a ship (`ship:<shipId>`, for a day). Each request is read on
 * its own clock until its last holder lets go or it merges or closes, and a reading that changed is
 * broadcast as `codeReview.prChanged` and written over Code review's held detail.
 *
 * It reads and never writes to GitHub. What it writes is Realm's own: a notification when a request it
 * saw open merges, and one when checks fail at a head it had not seen fail.
 */
export class PrWatcher {
  private readonly watched = new Map<string, Watched>();
  private readonly now: () => number;
  private closed = false;
  /** Each window's connection and the name its holds carry, so one window letting go of a request
   *  never takes another's hold of it, and a window that goes takes its holds with it. */
  private readonly clients = new WeakMap<WatchClient, string>();
  private clientSeq = 0;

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

  /** Hold `ref` live for `holder` and answer its reading. A holder new to it reads it now. */
  async watch(ref: PrRef, holder: string, opts: { ttlMs?: number; client?: WatchClient | null } = {}): Promise<PrLive> {
    if (this.closed) throw new RpcError("CLOSED", "the server is shutting down");
    holder = this.heldBy(holder, opts.client);
    const key = prKey(ref);
    let w = this.watched.get(key);
    if (!w) {
      w = { ref, holders: new Map(), live: null, watchedAt: 0, failures: 0, pausedUntil: 0, timer: null, reading: null, required: null, failureTold: new Set() };
      this.watched.set(key, w);
    }
    const fresh = !w.holders.has(holder);
    w.holders.set(holder, opts.ttlMs === undefined ? Infinity : this.now() + opts.ttlMs);
    w.watchedAt = this.now();
    if (!fresh && w.live) return w.live;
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

  /** Who holds `ref`, for the tests that check a holder arrived. */
  holders(ref: PrRef): string[] {
    return [...(this.watched.get(prKey(ref))?.holders.keys() ?? [])];
  }

  close(): void {
    this.closed = true;
    for (const w of this.watched.values()) if (w.timer) clearTimeout(w.timer);
    this.watched.clear();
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
    let live: PrLive;
    try {
      live = await gh.live(w.ref, this.now());
    } catch (e) {
      w.failures++;
      if (e instanceof RpcError && e.code === "GH_RATE_LIMITED") w.pausedUntil = (await gh.rateLimitReset().catch(() => null)) ?? 0;
      if (w.live) this.publish(w, { ...w.live, error: e instanceof Error ? e.message : String(e) });
      throw e;
    }
    w.failures = 0;
    w.pausedUntil = 0;
    live = await this.withRequired(w, live);
    const prev = w.live;
    this.publish(w, live);
    this.tell(w, prev, live);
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

  /** Marks the checks a branch rule requires. A failed lookup leaves them unmarked and is asked again
   *  next read: not knowing which checks are required is no reason to show none. */
  private async withRequired(w: Watched, live: PrLive): Promise<PrLive> {
    if (w.required?.sha !== live.headSha) {
      try { w.required = { sha: live.headSha, names: new Set(await this.d.gh!.requiredChecks(w.ref)) }; }
      catch { return live; }
    }
    const names = w.required.names;
    return names.size === 0 ? live : { ...live, checks: live.checks.map((c) => (names.has(c.name) ? { ...c, required: true } : c)) };
  }

  /**
   * The notifications. Each needs a reading before this one: a request first read already merged, or
   * already failing, is old news to whoever opened it.
   */
  private tell(w: Watched, prev: PrLive | null, live: PrLive): void {
    if (!prev) return;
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

  private schedule(w: Watched): void {
    if (this.closed || this.watched.get(prKey(w.ref)) !== w || !this.holdersLeft(w)) return;
    let delay = this.cadence(w);
    if (w.failures > 0) delay = Math.min(delay * 2 ** w.failures, BACKOFF_MAX_MS);
    delay = Math.max(delay, w.pausedUntil - this.now());
    w.timer = setTimeout(() => { if (this.holdersLeft(w)) void this.read(w).catch(() => {}); }, delay);
    w.timer.unref?.();
  }

  /** Lets go of the holders whose time is up, and of the request when none are left. */
  private holdersLeft(w: Watched): boolean {
    const now = this.now();
    for (const [holder, until] of w.holders) if (until <= now) w.holders.delete(holder);
    if (w.holders.size === 0) this.drop(w);
    return w.holders.size > 0;
  }

  private cadence(w: Watched): number {
    if (!this.seen(w)) return UNSEEN_MS;
    if (!w.live || !busy(w.live)) return SETTLED_MS;
    return this.fastPolled().includes(w) ? FAST_MS : SETTLED_MS;
  }

  /** Held by something other than a ship: a tab or a pane someone can see. */
  private seen(w: Watched): boolean {
    for (const holder of w.holders.keys()) if (!holder.startsWith("ship:")) return true;
    return false;
  }

  private fastPolled(): Watched[] {
    return [...this.watched.values()]
      .filter((x) => this.seen(x) && x.live !== null && busy(x.live))
      .sort((a, b) => b.watchedAt - a.watchedAt)
      .slice(0, FAST_POLL_MAX);
  }
}
