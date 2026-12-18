import { mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { writeHeapSnapshot } from "node:v8";
import { LAYA_AUTO_INSTALL_MIN_FREE } from "../laya/service";
import { durationWords, gb } from "./words";

/**
 * realm-server's own memory over time. The server once reached 1.6 GB and restarted before anyone
 * could say what grew, and `server.log` had nothing to look back on. So every few minutes it reads
 * `process.memoryUsage()` — a few microseconds — and, on macOS, the process's physical footprint,
 * writes one line to the log, keeps the last day of readings for `machine_status`, and says so once
 * when its size climbs a step.
 *
 * The size is the footprint where there is one, not rss. On macOS rss leaves out compressed and
 * swapped pages: a server whose footprint was 1.6 GB (1.5 GB of it in swap) reported rss 104 MB, and
 * most samples read rss below the heap.
 *
 * Past `SNAPSHOT_RSS_BYTES` it writes a heap snapshot to `~/Realm/logs`, at most once a day, so the leak itself can be found.
 * Writing one blocks the server for seconds and takes about the heap's size on disk, so it waits for
 * a moment no session has a turn running and the disk has Laya's auto-install floor free; a sample
 * that has to wait spends nothing of the day's one, and the next idle sample takes it.
 */

export const SAMPLE_EVERY_MS = 5 * 60_000;
/** A day of readings. */
export const SAMPLES_KEPT = 288;
/** How far rss climbs above its low before the log says so; once, until it climbs as far again. */
export const RISE_LOG_BYTES = 256 * 1024 ** 2;
export const SNAPSHOT_RSS_BYTES = 1024 ** 3;
export const SNAPSHOT_EVERY_MS = 24 * 3_600_000;
/** How often the heap is glanced at between samples: a spike of a gigabyte once came and went inside
 *  one five-minute window, and nothing said what was running when it did. */
export const HEAP_WATCH_MS = 10_000;
/** A heap that grows this much between two glances is logged with what was running. */
export const HEAP_JUMP_BYTES = 200 * 1024 ** 2;
const SNAPSHOT_SUFFIX = ".heapsnapshot";

/** `footprint` is the physical footprint (`phys_footprint`: resident, compressed and swapped), null
 *  where it could not be read. */
export type MemorySample = { at: number; footprint: number | null } & Pick<NodeJS.MemoryUsage, "rss" | "heapUsed" | "heapTotal" | "external" | "arrayBuffers">;

/** What a sample says the process takes: its footprint when known, else rss. */
export const sizeOf = (s: MemorySample): number => s.footprint ?? s.rss;
export interface MemoryGrowth { fromBytes: number; toBytes: number; changeBytes: number; peakBytes: number; overMs: number }
export interface ServerMemoryStatus { now: MemorySample; growth: MemoryGrowth | null }

/** The size (`sizeOf`) from the oldest sample kept to `now`, and the highest it reached between. */
export function growth(samples: readonly MemorySample[], now: MemorySample): MemoryGrowth | null {
  const first = samples[0];
  if (!first) return null;
  return {
    fromBytes: sizeOf(first), toBytes: sizeOf(now), changeBytes: sizeOf(now) - sizeOf(first),
    peakBytes: Math.max(sizeOf(now), ...samples.map(sizeOf)),
    overMs: now.at - first.at,
  };
}

export const describeSample = (s: MemorySample): string =>
  `${s.footprint === null ? "" : `footprint ${gb(s.footprint)} · `}rss ${gb(s.rss)} · heap ${gb(s.heapUsed)} of ${gb(s.heapTotal)} · external ${gb(s.external)} · array buffers ${gb(s.arrayBuffers)}`;

export class ServerMemory {
  private ring: MemorySample[] = [];
  /** The lowest size since the log last spoke of a rise, which the next rise is measured from. */
  private low: MemorySample | null = null;
  private timer: NodeJS.Timeout | null = null;
  /** Whether the log has said a snapshot is waiting since the size last crossed `SNAPSHOT_RSS_BYTES`. */
  private skipLogged = false;
  /** The newest footprint read, which `status` reports between samples. */
  private footprint: number | null = null;
  private heapTimer: NodeJS.Timeout | null = null;
  /** The heap at the last glance (`watchHeap`). */
  private lastHeap: number | null = null;

  constructor(private readonly d: {
    log: (line: string) => void;
    /** Where heap snapshots go (`~/Realm/logs`); none are taken without one. */
    snapshotDir?: string;
    /** Whether a session has a turn running. */
    busy?: () => boolean;
    /** Free bytes on the disk the snapshot goes to; null when it cannot be read. */
    freeBytes?: () => number | null;
    usage?: () => NodeJS.MemoryUsage;
    /** This process's physical footprint in bytes, or null where there is no cheap way to read it. */
    footprint?: () => Promise<number | null>;
    /** What the server has been doing since this was last asked, in words: the RPC methods called and
     *  any still running, the sessions working. Logged when the heap jumps. */
    activity?: () => string[];
    now?: () => number;
    writeSnapshot?: (path: string) => void;
    /** Around the write, which blocks the event loop: tells a launcher not to read the silence as a
     *  hung server (`MaintenanceMarker`). `end` runs however the write went. */
    maintenance?: { begin(): void; end(): void };
  }) {}

  start(): void {
    if (this.timer) return;
    const tick = (): void => {
      void (this.d.footprint?.() ?? Promise.resolve(null)).catch(() => null).then((f) => { if (this.timer) this.sample(f); });
    };
    this.timer = setInterval(tick, SAMPLE_EVERY_MS);
    tick();
    this.timer.unref?.();
    this.heapTimer = setInterval(() => this.watchHeap(), HEAP_WATCH_MS);
    this.heapTimer.unref?.();
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.heapTimer) clearInterval(this.heapTimer);
    this.timer = this.heapTimer = null;
  }

  /** One glance at the heap: when it grew `HEAP_JUMP_BYTES` since the last, say so and what was
   *  running. The activity is asked every glance, so what it names is what ran since the last one. */
  watchHeap(): void {
    const heap = (this.d.usage?.() ?? process.memoryUsage()).heapUsed;
    const doing = this.d.activity?.() ?? [];
    const before = this.lastHeap;
    this.lastHeap = heap;
    if (before === null || heap - before < HEAP_JUMP_BYTES) return;
    this.d.log(`[server-memory] heap jumped ${gb(heap - before)} to ${gb(heap)} in ${HEAP_WATCH_MS / 1000} s; since the last look: ${doing.length > 0 ? doing.join("; ") : "nothing recorded"}`);
  }

  samples(): readonly MemorySample[] {
    return this.ring;
  }

  /** Memory now, against the samples kept. Adds no sample. */
  status(): ServerMemoryStatus {
    const now = this.read();
    return { now, growth: growth(this.ring, now) };
  }

  /** One reading, with the footprint the caller just read (null when it has none). A failed read
   *  (a `footprint` run that timed out under load) keeps the last one read rather than fall back to
   *  rss for that sample: rss can be a fifteenth of the footprint, and a series mixing the two would
   *  report rises and peaks that never happened. */
  sample(footprint: number | null = null): MemorySample {
    if (footprint !== null) this.footprint = footprint;
    const s = this.read();
    this.ring.push(s);
    if (this.ring.length > SAMPLES_KEPT) this.ring.shift();
    this.d.log(`[server-memory] ${describeSample(s)}`);
    const size = sizeOf(s), what = s.footprint === null ? "rss" : "footprint";
    if (!this.low || size < sizeOf(this.low)) this.low = s;
    else if (size - sizeOf(this.low) >= RISE_LOG_BYTES) {
      this.d.log(`[server-memory] realm-server ${what} rose ${gb(size - sizeOf(this.low))} to ${gb(size)} in ${durationWords(s.at - this.low.at)}`);
      this.low = s;
    }
    if (size >= SNAPSHOT_RSS_BYTES) this.snapshot(s.at);
    else this.skipLogged = false;
    return s;
  }

  private snapshot(at: number): void {
    const dir = this.d.snapshotDir;
    if (!dir) return;
    try {
      mkdirSync(dir, { recursive: true });
      const earlier = readdirSync(dir).filter((f) => f.startsWith("server-") && f.endsWith(SNAPSHOT_SUFFIX));
      if (earlier.some((f) => at - statSync(join(dir, f)).mtimeMs < SNAPSHOT_EVERY_MS)) return;
      const free = this.d.freeBytes?.() ?? null;
      const wait = this.d.busy?.() ? "busy"
        : free !== null && free < LAYA_AUTO_INSTALL_MIN_FREE ? `low disk, ${gb(free)} free` : null;
      if (wait) {
        if (!this.skipLogged) this.d.log(`[server-memory] heap snapshot skipped: ${wait}`);
        this.skipLogged = true;
        return;
      }
      // One snapshot is about the size of the heap, on a disk that is often full: keep only the newest.
      for (const f of earlier) rmSync(join(dir, f), { force: true });
      const path = join(dir, `server-${new Date(at).toISOString().replace(/[:.]/g, "-")}${SNAPSHOT_SUFFIX}`);
      const clock = this.d.now ?? Date.now;
      const started = clock();
      this.d.maintenance?.begin();
      try {
        (this.d.writeSnapshot ?? writeHeapSnapshot)(path);
      } finally {
        this.d.maintenance?.end();
      }
      this.skipLogged = false;
      this.d.log(`[server-memory] heap snapshot written to ${path} (${gb(statSync(path).size)}) in ${clock() - started} ms`);
    } catch (e) {
      this.d.log(`[server-memory] heap snapshot failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private read(): MemorySample {
    const u = this.d.usage?.() ?? process.memoryUsage();
    return { at: this.d.now?.() ?? Date.now(), footprint: this.footprint, rss: u.rss, heapUsed: u.heapUsed, heapTotal: u.heapTotal, external: u.external, arrayBuffers: u.arrayBuffers };
  }
}
