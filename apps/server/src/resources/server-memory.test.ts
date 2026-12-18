import { existsSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { afterEach, describe, expect, it } from "vitest";
import { MAINTENANCE_FILE, MaintenanceMarkerSchema, type MaintenanceMarker } from "@realm/contracts";
import { BOOT_ID, maintenanceWindow } from "../daemon/state";
import { LAYA_AUTO_INSTALL_MIN_FREE } from "../laya/service";
import { gb } from "./words";
import { HEAP_JUMP_BYTES, RISE_LOG_BYTES, SAMPLES_KEPT, SAMPLE_EVERY_MS, SNAPSHOT_EVERY_MS, SNAPSHOT_RSS_BYTES, ServerMemory, growth, type MemorySample } from "./server-memory";

const MB = 1024 ** 2, GB = 1024 ** 3;
const usage = (rss: number, heapUsed = 50 * MB): NodeJS.MemoryUsage => ({ rss, heapUsed, heapTotal: 80 * MB, external: 4 * MB, arrayBuffers: 2 * MB });

/** A server whose clock and memory the test moves by hand. */
function rig(o: { snapshotDir?: string; writeMs?: number; maintenance?: { begin(): void; end(): void }; duringWrite?: () => void } = {}) {
  let now = 1_000_000;
  let rss = 200 * MB;
  let busy = false;
  let free: number | null = 50 * GB;
  const lines: string[] = [];
  const written: string[] = [];
  const m = new ServerMemory({
    now: () => now, usage: () => usage(rss), log: (l) => lines.push(l),
    busy: () => busy, freeBytes: () => free,
    snapshotDir: o.snapshotDir, maintenance: o.maintenance,
    writeSnapshot: (path) => { o.duringWrite?.(); written.push(path); writeFileSync(path, "x".repeat(3 * MB)); utimesSync(path, now / 1000, now / 1000); now += o.writeMs ?? 0; },
  });
  return {
    m, lines, written,
    set: (bytes: number) => { rss = bytes; },
    setBusy: (b: boolean) => { busy = b; },
    setFree: (bytes: number | null) => { free = bytes; },
    skips: () => lines.filter((l) => l.includes("heap snapshot skipped")),
    tick: (bytes?: number) => { now += SAMPLE_EVERY_MS; if (bytes !== undefined) rss = bytes; return m.sample(); },
    advance: (ms: number) => { now += ms; },
    rises: () => lines.filter((l) => l.includes("rose")),
  };
}

describe("ServerMemory sampling", () => {
  it("records every field of memoryUsage at the injected clock, and logs one compact line per sample", () => {
    const r = rig();
    const s = r.tick(300 * MB);
    expect(s).toEqual({ at: 1_000_000 + SAMPLE_EVERY_MS, footprint: null, rss: 300 * MB, heapUsed: 50 * MB, heapTotal: 80 * MB, external: 4 * MB, arrayBuffers: 2 * MB });
    expect(r.m.samples()).toEqual([s]);
    expect(r.lines).toEqual(["[server-memory] rss 300 MB · heap 50 MB of 80 MB · external 4 MB · array buffers 2 MB"]);
  });

  it("keeps a bounded ring: the oldest sample goes once SAMPLES_KEPT are held", () => {
    const r = rig();
    for (let i = 0; i < SAMPLES_KEPT + 5; i++) r.tick(200 * MB + i);
    const kept = r.m.samples();
    expect(kept).toHaveLength(SAMPLES_KEPT);
    expect(kept[0]!.rss).toBe(200 * MB + 5);
    expect(kept.at(-1)!.rss).toBe(200 * MB + SAMPLES_KEPT + 4);
  });

  it("samples once on start, and a second start adds no second timer", async () => {
    const r = rig();
    r.m.start();
    r.m.start();
    await new Promise((res) => setImmediate(res));
    expect(r.m.samples()).toHaveLength(1);
    r.m.close();
  });

  /* rss on macOS leaves out swapped and compressed pages: a 1.6 GB server read 104 MB. The footprint
     is what the log, the rise and the snapshot go by when there is one. */
  it("reports and measures by the footprint when it is read, rss only where it is not", async () => {
    let footprint = 1.5 * GB;
    const lines: string[] = [];
    const m = new ServerMemory({ now: () => 0, usage: () => usage(100 * MB), log: (l) => lines.push(l), footprint: async () => footprint });
    m.start();
    await new Promise((res) => setImmediate(res));
    m.close();
    expect(m.samples()[0]).toMatchObject({ footprint: 1.5 * GB, rss: 100 * MB });
    expect(lines[0]).toBe("[server-memory] footprint 1.5 GB · rss 100 MB · heap 50 MB of 80 MB · external 4 MB · array buffers 2 MB");
    footprint = 1.5 * GB + RISE_LOG_BYTES;
    m.sample(footprint);
    expect(lines.filter((l) => l.includes("rose"))).toEqual([`[server-memory] realm-server footprint rose ${RISE_LOG_BYTES / MB} MB to ${gb(footprint)} in under a minute`]);
    expect(m.status().now.footprint).toBe(footprint);
    // A read that fails keeps the last footprint: the series never drops to rss and climbs back.
    expect(m.sample(null).footprint).toBe(footprint);
    m.sample(footprint);
    expect(lines.filter((l) => l.includes("rose"))).toHaveLength(1);
  });
});

describe("the heap watch", () => {
  it("names what ran since the last glance when the heap jumps, and stays quiet otherwise", () => {
    let heap = 80 * MB;
    const lines: string[] = [];
    let calls = 0;
    const m = new ServerMemory({ usage: () => usage(100 * MB, heap), log: (l) => lines.push(l), activity: () => [`sessions.events ×${++calls}, slowest 900 ms`] });
    m.watchHeap();
    heap += HEAP_JUMP_BYTES - 1;
    m.watchHeap();
    expect(lines).toEqual([]);
    heap += 1.2 * GB;
    m.watchHeap();
    expect(lines).toEqual(["[server-memory] heap jumped 1.2 GB to 1.5 GB in 10 s; since the last look: sessions.events ×3, slowest 900 ms"]);
  });
});

describe("growth", () => {
  const s = (at: number, rss: number): MemorySample => ({ at, footprint: null, rss, heapUsed: 0, heapTotal: 0, external: 0, arrayBuffers: 0 });

  it("is the oldest sample kept against the reading now, with the peak between", () => {
    expect(growth([s(0, 100 * MB), s(10, 400 * MB), s(20, 250 * MB)], s(30, 300 * MB)))
      .toEqual({ fromBytes: 100 * MB, toBytes: 300 * MB, changeBytes: 200 * MB, peakBytes: 400 * MB, overMs: 30 });
  });

  it("can fall, and counts the reading now toward the peak", () => {
    expect(growth([s(0, 500 * MB), s(10, 300 * MB)], s(40, 600 * MB))).toMatchObject({ changeBytes: 100 * MB, peakBytes: 600 * MB, overMs: 40 });
    expect(growth([s(0, 500 * MB)], s(40, 200 * MB))).toMatchObject({ changeBytes: -300 * MB, peakBytes: 500 * MB });
  });

  it("is null before the first sample", () => {
    expect(growth([], s(0, MB))).toBeNull();
  });

  it("status reads memory now without adding a sample", () => {
    const r = rig();
    r.tick(100 * MB);
    r.advance(60_000);
    r.set(150 * MB);
    const st = r.m.status();
    expect(st.now.rss).toBe(150 * MB);
    expect(st.growth).toMatchObject({ fromBytes: 100 * MB, changeBytes: 50 * MB, overMs: 60_000 });
    expect(r.m.samples()).toHaveLength(1);
  });
});

describe("the rise line", () => {
  it("fires once when rss climbs RISE_LOG_BYTES over its low, and not again until a further rise", () => {
    const r = rig();
    r.tick(200 * MB);
    r.tick(200 * MB + RISE_LOG_BYTES - MB);
    expect(r.rises()).toEqual([]);
    r.tick(200 * MB + RISE_LOG_BYTES);
    expect(r.rises()).toEqual([`[server-memory] realm-server rss rose ${RISE_LOG_BYTES / MB} MB to ${(200 * MB + RISE_LOG_BYTES) / MB} MB in 10 min`]);
    // Staying up there, or climbing less than another step, says nothing more.
    for (let i = 0; i < 5; i++) r.tick(200 * MB + RISE_LOG_BYTES + 10 * MB * i);
    expect(r.rises()).toHaveLength(1);
    // Another full step above where it last warned: one more line.
    r.tick(200 * MB + 2 * RISE_LOG_BYTES);
    expect(r.rises()).toHaveLength(2);
  });

  it("re-arms from a new low after memory falls back", () => {
    const r = rig();
    r.tick(200 * MB);
    r.tick(200 * MB + RISE_LOG_BYTES);
    r.tick(100 * MB);
    r.tick(100 * MB + RISE_LOG_BYTES);
    expect(r.rises()).toHaveLength(2);
  });
});

describe("the heap snapshot", () => {
  let dir: string;
  afterEach(() => { if (dir) rmSync(dir, { recursive: true, force: true }); });

  it("is written once rss passes SNAPSHOT_RSS_BYTES, at most once a day, keeping only the newest", () => {
    dir = tempDir("realm-heap-");
    const r = rig({ snapshotDir: dir });
    r.tick(SNAPSHOT_RSS_BYTES - MB);
    expect(r.written).toEqual([]);
    r.tick(SNAPSHOT_RSS_BYTES);
    expect(r.written).toHaveLength(1);
    r.tick(2 * GB);
    expect(r.written).toHaveLength(1);
    r.advance(SNAPSHOT_EVERY_MS);
    r.tick(2 * GB);
    expect(r.written).toHaveLength(2);
    expect(readdirSync(dir)).toEqual([r.written[1]!.split("/").at(-1)]);
  });

  it("counts a snapshot a previous run left today, so a restart does not take another", () => {
    dir = tempDir("realm-heap-");
    const r = rig({ snapshotDir: dir });
    const old = join(dir, "server-earlier.heapsnapshot");
    writeFileSync(old, "{}");
    const at = (1_000_000 + SAMPLE_EVERY_MS - 60_000) / 1000;
    utimesSync(old, at, at);
    r.tick(2 * GB);
    expect(r.written).toEqual([]);
  });

  it("is never taken without a folder to put it in", () => {
    const r = rig();
    r.tick(4 * GB);
    expect(r.written).toEqual([]);
  });

  it("says how big the snapshot is and how long writing it blocked, by the injected clock", () => {
    dir = tempDir("realm-heap-");
    const r = rig({ snapshotDir: dir, writeMs: 1_850 });
    r.tick(2 * GB);
    expect(r.lines.at(-1)).toBe(`[server-memory] heap snapshot written to ${r.written[0]} (3 MB) in 1850 ms`);
  });

  it("waits while a session has a turn running, and says so once", () => {
    dir = tempDir("realm-heap-");
    const r = rig({ snapshotDir: dir });
    r.setBusy(true);
    for (let i = 0; i < 4; i++) r.tick(2 * GB);
    expect(r.written).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
    expect(r.skips()).toEqual(["[server-memory] heap snapshot skipped: busy"]);
  });

  it(`waits while the disk has under ${LAYA_AUTO_INSTALL_MIN_FREE / GB} GB free, and says so once`, () => {
    dir = tempDir("realm-heap-");
    const r = rig({ snapshotDir: dir });
    r.setFree(4.2 * GB);
    r.tick(2 * GB);
    r.setFree(LAYA_AUTO_INSTALL_MIN_FREE - 1);
    r.tick(2 * GB);
    expect(r.written).toEqual([]);
    expect(r.skips()).toEqual(["[server-memory] heap snapshot skipped: low disk, 4.2 GB free"]);
    r.setFree(LAYA_AUTO_INSTALL_MIN_FREE);
    r.tick(2 * GB);
    expect(r.written).toHaveLength(1);
  });

  it("takes the snapshot at the first idle sample after a busy one, without spending the day's allowance on the wait", () => {
    dir = tempDir("realm-heap-");
    const r = rig({ snapshotDir: dir });
    r.setBusy(true);
    r.tick(2 * GB);
    r.tick(2 * GB);
    expect(r.written).toEqual([]);
    r.setBusy(false);
    const idle = r.tick(2 * GB);
    expect(r.written).toHaveLength(1);
    expect(r.written[0]).toContain(new Date(idle.at).toISOString().replace(/[:.]/g, "-"));
  });

  it("says it is waiting again after rss falls below the line and crosses it once more", () => {
    dir = tempDir("realm-heap-");
    const r = rig({ snapshotDir: dir });
    r.setBusy(true);
    r.tick(2 * GB);
    r.tick(200 * MB);
    r.tick(2 * GB);
    expect(r.skips()).toHaveLength(2);
  });

  describe("marks the server as busy with maintenance while it writes", () => {
    let home: string;
    afterEach(() => rmSync(home, { recursive: true, force: true }));
    const marker = () => join(home, MAINTENANCE_FILE);

    it("writes this server's heap-snapshot marker before the write and removes it after", () => {
      dir = tempDir("realm-heap-");
      home = tempDir("realm-home-");
      let during: MaintenanceMarker | null = null;
      const r = rig({
        snapshotDir: dir, maintenance: maintenanceWindow(home, "heap-snapshot"),
        duringWrite: () => { during = MaintenanceMarkerSchema.parse(JSON.parse(readFileSync(marker(), "utf8"))); },
      });
      r.tick(2 * GB);
      expect(r.written).toHaveLength(1);
      expect(during).toMatchObject({ pid: process.pid, bootId: BOOT_ID, what: "heap-snapshot" });
      expect(existsSync(marker())).toBe(false);
    });

    it("removes the marker when the write throws", () => {
      dir = tempDir("realm-heap-");
      home = tempDir("realm-home-");
      let markedDuring = false;
      const r = rig({
        snapshotDir: dir, maintenance: maintenanceWindow(home, "heap-snapshot"),
        duringWrite: () => { markedDuring = existsSync(marker()); throw new Error("ENOSPC: no space left on device"); },
      });
      r.tick(2 * GB);
      expect(markedDuring).toBe(true);
      expect(existsSync(marker())).toBe(false);
      expect(r.lines.at(-1)).toBe("[server-memory] heap snapshot failed: ENOSPC: no space left on device");
    });

    it("writes no marker when the snapshot waits", () => {
      dir = tempDir("realm-heap-");
      home = tempDir("realm-home-");
      let begun = 0;
      const r = rig({ snapshotDir: dir, maintenance: { begin: () => { begun++; }, end: () => {} } });
      r.setBusy(true);
      r.tick(2 * GB);
      expect(begun).toBe(0);
    });
  });
});
