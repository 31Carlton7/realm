import { describe, expect, it } from "vitest";
import { DAEMON_UNRESPONSIVE_MS, DAEMON_WAIT_MS, daemonModeEnabled, decideLaunch, ensureDaemon, followDaemon, type HandoffWhy, type Probe } from "./daemon";
import { DAEMON_PROTOCOL, MAINTENANCE_MAX_MS, type DaemonState, type MaintenanceMarker } from "@realm/contracts";
import { appTokenSha256 } from "./app-token";

const OURS = { bundleId: "100:200" };
const state = (over: Partial<DaemonState> = {}): DaemonState => ({
  version: 1, pid: 4242, bootId: "boot-a", port: 8790, token: "t", home: "/tmp/realm",
  protocol: 1, bundleId: OURS.bundleId, entry: "/Applications/Realm.app/…/main.js",
  startedAt: 1_757_000_000_000, state: "running", ...over,
});
const probe = (over: Partial<NonNullable<Probe>> = {}): Probe => ({ bootId: "boot-a", protocol: 1, ...over });

describe("decideLaunch", () => {
  it("spawns when there is nothing to adopt", () => {
    expect(decideLaunch({ state: null, pidAlive: false, probe: null, ours: OURS }))
      .toEqual({ kind: "spawn", reason: "none" });
    // A file naming a dead pid: every crash and hard shutdown leaves one.
    expect(decideLaunch({ state: state(), pidAlive: false, probe: null, ours: OURS }))
      .toEqual({ kind: "spawn", reason: "dead" });
  });

  it("adopts only a daemon that proves it is the one the file describes", () => {
    expect(decideLaunch({ state: state(), pidAlive: true, probe: probe(), ours: OURS }))
      .toEqual({ kind: "adopt", state: state() });
    // Pid alive AND port answering — and still not ours, because the bootId disagrees. This is pid
    // reuse plus an unrelated listener, and adopting it would hand the app to a stranger.
    expect(decideLaunch({ state: state(), pidAlive: true, probe: probe({ bootId: "somebody-else" }), ours: OURS }))
      .toEqual({ kind: "spawn", reason: "stale" });
  });

  it("adopts its own server at the protocol it speaks, and hands a newer one off", () => {
    // 2 is the first protocol whose server keeps a Mac's delivery ids, and 3 the first that lists a
    // session's sub-agents. The app still drives its own server, and one from before either raise,
    // whose bundle then decides as it always has.
    expect(DAEMON_PROTOCOL).toBe(3);
    const ours = state({ protocol: DAEMON_PROTOCOL });
    expect(decideLaunch({ state: ours, pidAlive: true, probe: probe({ protocol: DAEMON_PROTOCOL }), ours: OURS })).toEqual({ kind: "adopt", state: ours });
    expect(decideLaunch({ state: state(), pidAlive: true, probe: probe({ protocol: 1 }), ours: OURS })).toEqual({ kind: "adopt", state: state() });
    // An app from before the raise (3.1, which drives only 1) meeting a 3.2 server restarts it as its own.
    expect(decideLaunch({ state: ours, pidAlive: true, probe: probe({ protocol: DAEMON_PROTOCOL }), ours: { ...OURS, protocolMin: 1, protocolMax: 1 } }))
      .toEqual({ kind: "handoff", state: ours, why: "protocol" });
  });

  it("waits rather than starting a second daemon when one is mid-flight", () => {
    expect(decideLaunch({ state: state(), pidAlive: true, probe: null, ours: OURS }))
      .toEqual({ kind: "wait", state: state(), why: "booting" });
    // Draining is judged before the probe: a draining daemon answers perfectly well, and adopting it
    // is exactly what the drain exists to prevent.
    const draining = state({ state: "draining" });
    expect(decideLaunch({ state: draining, pidAlive: true, probe: probe(), ours: OURS }))
      .toEqual({ kind: "wait", state: draining, why: "draining" });
  });

  it("hands off a daemon running code this app cannot drive", () => {
    const old = state({ bundleId: "99:1" });
    expect(decideLaunch({ state: old, pidAlive: true, probe: probe(), ours: OURS }))
      .toEqual({ kind: "handoff", state: old, why: "bundle" });
    // Protocol outranks bundle: an incompatible wire has no "Keep working" option to offer.
    const future = state({ bundleId: "99:1" });
    expect(decideLaunch({ state: future, pidAlive: true, probe: probe({ protocol: 7 }), ours: { ...OURS, protocolMax: 2 } }))
      .toEqual({ kind: "handoff", state: future, why: "protocol" });
    expect(decideLaunch({ state: state(), pidAlive: true, probe: probe({ protocol: 0 }), ours: { ...OURS, protocolMin: 1 } }))
      .toEqual({ kind: "handoff", state: state(), why: "protocol" });
  });

  it("hands off a daemon whose own Realm.app was replaced under it, whatever it answers", () => {
    // What an update leaves: ShipIt renamed the old bundle away and deleted it, so the daemon's entry
    // now holds the new build. MUTANT: check this after the probe, and a stuck old server is waited on
    // until the launch fails; after the drain check, and one draining is waited on instead of replaced.
    const old = state({ bundleId: "99:1" });
    for (const [probed, st] of [[probe(), old], [null, old], [probe(), state({ bundleId: "99:1", state: "draining" })]] as const) {
      expect(decideLaunch({ state: st, pidAlive: true, probe: probed, ours: OURS, onDisk: OURS.bundleId }))
        .toEqual({ kind: "handoff", state: st, why: "replaced" });
    }
    // Gone from disk altogether reads the same.
    expect(decideLaunch({ state: old, pidAlive: true, probe: probe(), ours: OURS, onDisk: "missing" }).kind).toBe("handoff");
    // Its files still there — another copy of Realm, say — is the ordinary bundle hand-off, with its
    // "Keep working". And unknown is never read as replaced.
    expect(decideLaunch({ state: old, pidAlive: true, probe: probe(), ours: OURS, onDisk: "99:1" }))
      .toEqual({ kind: "handoff", state: old, why: "bundle" });
    expect(decideLaunch({ state: state(), pidAlive: true, probe: probe(), ours: OURS }))
      .toEqual({ kind: "adopt", state: state() });
    // A dead pid is still just dead.
    expect(decideLaunch({ state: old, pidAlive: false, probe: null, ours: OURS, onDisk: OURS.bundleId }))
      .toEqual({ kind: "spawn", reason: "dead" });
  });

  it("a dead pid outranks everything, including a port that still answers", () => {
    // The port answering with our own bootId while the pid is gone cannot happen honestly; if it
    // does, the file is the thing we trust least and starting fresh is the safe answer.
    expect(decideLaunch({ state: state(), pidAlive: false, probe: probe(), ours: OURS }))
      .toEqual({ kind: "spawn", reason: "dead" });
  });
});

describe("ensureDaemon", () => {
  /** A world the test drives: what the state file says, and what the port answers. */
  const world = (initial: DaemonState | null) => {
    let file = initial;
    let clock = 0;
    const log: string[] = [];
    return {
      log,
      spawns: 0,
      handoffs: [] as string[],
      /** Pids `replace` was asked to stop, and what `clearStrays` and `spawn` were called in. */
      replaced: [] as number[],
      order: [] as string[],
      set: (s: DaemonState | null) => { file = s; },
      clock: () => clock,
      deps() {
        return {
          home: "/tmp/realm", ourBundleId: OURS.bundleId,
          readState: () => file,
          probe: async (_port: number, _token: string): Promise<Probe> => (file ? probe({ bootId: file.bootId, protocol: file.protocol }) : null),
          spawn: () => { this.spawns++; this.order.push("spawn"); },
          ownToken: (s: DaemonState) => s.token,
          onHandoff: async (_s: DaemonState, why: HandoffWhy) => { this.handoffs.push(why); return { kind: "replaced" as const }; },
          // Stopping it takes its state file with it, as a real server's shutdown does.
          replace: async (s: DaemonState) => { this.replaced.push(s.pid); file = null; },
          clearStrays: async () => { this.order.push("clearStrays"); },
          pidAlive: () => true,
          now: () => clock,
          sleep: async (ms: number) => { clock += ms; },
          log: (l: string) => log.push(l),
        };
      },
    };
  };

  it("adopts a running daemon without spawning anything", async () => {
    const w = world(state());
    const handle = await ensureDaemon(w.deps());
    expect(handle).toMatchObject({ port: 8790, token: "t", adopted: true });
    expect(w.spawns).toBe(0);
  });

  it("spawns exactly once while the new daemon is coming up", async () => {
    const w = world(null);
    // The spawned daemon writes its state file three polls in. Until then the world reads as `none`,
    // which is the shape that would spawn again if the loop were not keeping count.
    let polls = 0;
    const deps = w.deps();
    const handle = await ensureDaemon({
      ...deps,
      readState: () => (++polls > 3 ? state() : null),
      probe: async () => (polls > 3 ? probe() : null),
    });
    expect(handle.port).toBe(8790);
    expect(handle.adopted).toBe(false);
    expect(w.spawns).toBe(1);
  });

  it("waits out a daemon that is still booting rather than starting a second one", async () => {
    const w = world(state());
    let polls = 0;
    const handle = await ensureDaemon({ ...w.deps(), probe: async () => (++polls > 4 ? probe() : null) });
    expect(handle.port).toBe(8790);
    expect(w.spawns).toBe(0);
    expect(w.log.filter((l) => l.includes("booting")).length).toBe(4);
  });

  it("replaces a daemon from before this launch that will not answer, then starts ours", async () => {
    // A server that wrote its state file finished booting long ago; one that will not answer is stuck
    // (2026-10-26: the old server after an update). It used to be waited on until the launch failed —
    // "realm-server is booting within 15s" — on every launch, for as long as it held on.
    const w = world(state({ pid: 777, bootId: "stuck" }));
    let fresh = false;
    const deps = w.deps();
    const handle = await ensureDaemon({
      ...deps,
      probe: async () => (fresh ? probe() : null),
      replace: async (s, why) => { w.replaced.push(s.pid); expect(why).toBe("unresponsive"); w.set(null); },
      spawn: () => { deps.spawn(); fresh = true; w.set(state()); },
    });
    expect(w.replaced).toEqual([777]);
    expect(w.order).toEqual(["clearStrays", "spawn"]);
    expect(handle.state.bootId).toBe("boot-a");
    expect(handle.adopted).toBe(false);
    // Not before it had its chance. MUTANT: replace on the first unanswered probe, and a server
    // that was only busy for a moment is killed mid-turn.
    expect(w.clock()).toBeGreaterThanOrEqual(DAEMON_UNRESPONSIVE_MS);
  });

  it("gives up with the log path when the daemon it started never answers", async () => {
    const w = world(null);
    const deps = w.deps();
    // Ours writes its file and then never answers: that is a failure to start, not something to replace.
    await expect(ensureDaemon({ ...deps, probe: async () => null, spawn: () => { deps.spawn(); w.set(state()); } }))
      .rejects.toThrow(/did not report ready within 15s.*logs\/server\.log/s);
    expect(w.spawns).toBe(1);
    expect(w.replaced).toEqual([]);
  });

  it("replaces a daemon still draining once the wait budget is spent", async () => {
    // A drain waits on agents that may never stop, and the launcher that asked for it is gone.
    const w = world(state({ pid: 888, bootId: "draining", state: "draining" }));
    const deps = w.deps();
    const handle = await ensureDaemon({ ...deps, spawn: () => { deps.spawn(); w.set(state()); } });
    expect(w.replaced).toEqual([888]);
    expect(handle.state.bootId).toBe("boot-a");
    expect(w.clock()).toBeGreaterThanOrEqual(DAEMON_WAIT_MS);
  });

  it("stops, rather than loops, on a daemon that outlives being replaced", async () => {
    const w = world(state({ pid: 999, bootId: "immortal" }));
    // `replace` could not get rid of it (MUTANT: drop the once-only guard and this never returns).
    await expect(ensureDaemon({ ...w.deps(), probe: async () => null, replace: async (s) => { w.replaced.push(s.pid); } }))
      .rejects.toThrow(/pid 999.*could not be stopped/);
    expect(w.replaced).toEqual([999]);
    expect(w.spawns).toBe(0);
  });

  it("hands off a daemon running replaced files as `replaced`, and fails rather than loops if it stays", async () => {
    const w = world(state({ bundleId: "an-older-build" }));
    const deps = w.deps();
    const handle = await ensureDaemon({
      ...deps,
      bundleOnDisk: () => OURS.bundleId,
      onHandoff: async (_s, why) => { w.handoffs.push(why); w.set(null); return { kind: "replaced" as const }; },
      spawn: () => { deps.spawn(); w.set(state()); },
    });
    expect(w.handoffs).toEqual(["replaced"]);
    expect(w.order).toEqual(["clearStrays", "spawn"]);
    expect(handle.state.bundleId).toBe(OURS.bundleId);
    // And without asking it anything first: a stuck one would cost the probe's whole timeout.
    let probed = 0;
    const quiet = world(state({ bundleId: "an-older-build" }));
    const qd = quiet.deps();
    await ensureDaemon({
      ...qd, bundleOnDisk: () => OURS.bundleId,
      probe: async (port, token) => { if (quiet.handoffs.length === 0) probed++; return qd.probe(port, token); },
      onHandoff: async (_s, why) => { quiet.handoffs.push(why); quiet.set(state()); return { kind: "replaced" as const }; },
    });
    expect(probed).toBe(0);
    // A hand-off that says `replaced` and leaves it where it was is asked once, not on every pass.
    const stays = world(state({ bundleId: "an-older-build" }));
    await expect(ensureDaemon({ ...stays.deps(), bundleOnDisk: () => OURS.bundleId })).rejects.toThrow(/could not be stopped/);
    expect(stays.handoffs).toEqual(["replaced"]);
  });

  it("hands off, then re-reads the world rather than assuming what the handoff did", async () => {
    const w = world(state({ bundleId: "an-older-build" }));
    const deps = w.deps();
    const handle = await ensureDaemon({
      ...deps,
      // The handoff stopped the old daemon and a new one came up on the current bundle.
      onHandoff: async (_s, why) => { w.handoffs.push(why); w.set(state()); return { kind: "replaced" as const }; },
      readState: () => deps.readState(),
    });
    expect(w.handoffs).toEqual(["bundle"]);
    expect(handle.state.bundleId).toBe(OURS.bundleId);
  });

  it("does not charge the replacement for the time it took to stop the old daemon", async () => {
    const w = world(state({ bundleId: "an-older-build" }));
    const deps = w.deps();
    let sinceSpawn = 0;
    const handle = await ensureDaemon({
      ...deps,
      // A real handoff SIGTERMs the old daemon and waits for its pid to go — seconds, on a machine
      // under load. MUTANT: keep one deadline for the whole orchestration and this throws, which is
      // exactly what a live check caught: "realm-server did not report ready within 15s", on every
      // update where the old server took a moment to exit.
      onHandoff: async (_s, why) => { w.handoffs.push(why); await deps.sleep(12_000); w.set(null); return { kind: "replaced" as const }; },
      // The replacement takes a few polls to write its state file, as a cold boot does.
      spawn: () => { deps.spawn(); sinceSpawn = 1; },
      readState: () => { if (sinceSpawn > 0 && sinceSpawn++ > 3) w.set(state()); return deps.readState(); },
    });
    expect(handle.state.bundleId).toBe(OURS.bundleId);
    expect(w.spawns).toBe(1);
    expect(w.handoffs).toEqual(["bundle"]);
  });

  it("adopts the old daemon when the user chooses to keep working, and says it is stale", async () => {
    const w = world(state({ bundleId: "an-older-build" }));
    const handle = await ensureDaemon({
      ...w.deps(),
      onHandoff: async () => ({ kind: "adopt" as const, stale: "bundle" as const }),
    });
    // MUTANT: loop back into decideLaunch after an adopt and the same dialog is asked again, forever,
    // until the wait budget runs out.
    expect(handle.stale).toBe("bundle");
    expect(handle.port).toBe(8790);
    expect(w.spawns).toBe(0);
  });

  it("leaves `stale` null on an ordinary adopt", async () => {
    const w = world(state());
    expect((await ensureDaemon(w.deps())).stale).toBeNull();
});

  describe("a daemon compacting realm.db", () => {
    const WALL = 1_800_000_000_000;
    const marker = (over: Partial<MaintenanceMarker> = {}): MaintenanceMarker => ({ pid: 4242, bootId: "boot-a", what: "vacuum", startedAt: WALL, ...over });
    /** A daemon that answers nothing until `answersAfterMs`, while the marker says `m`. */
    const busy = (m: MaintenanceMarker | null, answersAfterMs = Infinity) => {
      const w = world(state());
      const deps = w.deps();
      const lines: string[] = [];
      const waits: MaintenanceMarker[] = [];
      return {
        w, lines, waits,
        run: () => ensureDaemon({
          ...deps,
          log: (l) => lines.push(l),
          onWait: (mk) => waits.push(mk),
          // The vacuuming daemon is boot-a; the one spawned to replace it answers at once.
          probe: async (): Promise<Probe> => { const f = w.deps().readState(); if (!f) return null; return f.bootId !== "boot-a" || w.clock() >= answersAfterMs ? probe({ bootId: f.bootId }) : null; },
          readMaintenance: () => m,
          wallNow: () => WALL + w.clock(),
          // A launch still waiting at twice the cap is one the cap never ended: fail, don't spin.
          sleep: async (ms: number) => { if (w.clock() > 2 * MAINTENANCE_MAX_MS) throw new Error("still waiting past the cap"); await deps.sleep(ms); },
          replace: async (s: DaemonState, why: string) => { w.replaced.push(s.pid); w.handoffs.push(why); w.set(null); },
          spawn: () => { deps.spawn(); w.set(state({ bootId: "boot-b", pid: 5151 })); },
        }),
      };
    };

    it("is waited on, not read as booting, while its marker names it and is under the cap", () => {
      const at = (m: MaintenanceMarker | null, wallNow = WALL + 1000) => decideLaunch({ state: state(), pidAlive: true, probe: null, ours: OURS, maintenance: m, wallNow });
      expect(at(marker())).toEqual({ kind: "wait", state: state(), why: "maintenance" });
      expect(at(marker(), WALL + MAINTENANCE_MAX_MS)).toMatchObject({ why: "booting" });
      expect(at(marker({ pid: 999 }))).toMatchObject({ why: "booting" });
      expect(at(marker({ bootId: "boot-old" }))).toMatchObject({ why: "booting" });
      expect(at(null)).toMatchObject({ why: "booting" });
      // A dead pid is dead, marker or not; one that answers is adopted.
      expect(decideLaunch({ state: state(), pidAlive: false, probe: null, ours: OURS, maintenance: marker(), wallNow: WALL })).toEqual({ kind: "spawn", reason: "dead" });
      expect(decideLaunch({ state: state(), pidAlive: true, probe: probe(), ours: OURS, maintenance: marker(), wallNow: WALL })).toEqual({ kind: "adopt", state: state() });
    });

    it("waits past the unresponsive limit for a vacuum that finishes, and adopts it", async () => {
      // MUTANT: treat a maintenance wait as booting, and the server is replaced at 10 s, mid-VACUUM.
      const b = busy(marker(), 60_000);
      const handle = await b.run();
      expect(handle).toMatchObject({ adopted: true, state: { bootId: "boot-a" } });
      expect(b.w.replaced).toEqual([]);
      expect(b.w.clock()).toBeGreaterThanOrEqual(60_000);
    });

    it("says once what it is waiting on and since when, however many times it polls", async () => {
      // MUTANT: drop the once-per-boot guard, and the log and the window hear it every 500 ms.
      for (const what of ["vacuum", "heap-snapshot"] as const) {
        const b = busy(marker({ what }), 60_000);
        await b.run();
        expect(b.waits).toEqual([marker({ what })]);
        expect(b.lines.filter((l) => l.includes("busy with"))).toEqual([`[daemon] pid 4242 is busy with ${what} since ${new Date(WALL).toISOString()}; waiting for it`]);
      }
    });

    it("says nothing of maintenance for a daemon it is not waiting on for it", async () => {
      const b = busy(marker({ bootId: "boot-old" }));
      await b.run();
      expect(b.waits).toEqual([]);
      expect(b.lines.some((l) => l.includes("busy with"))).toBe(false);
    });

    it("replaces it once the cap has passed, so a marker a crash left cannot hold a launch forever", async () => {
      const b = busy(marker());
      const handle = await b.run();
      expect(b.w.replaced).toEqual([4242]);
      expect(b.w.handoffs).toEqual(["unresponsive"]);
      expect(b.w.clock()).toBeGreaterThanOrEqual(MAINTENANCE_MAX_MS);
      expect(b.w.clock()).toBeLessThan(MAINTENANCE_MAX_MS + DAEMON_UNRESPONSIVE_MS + DAEMON_WAIT_MS);
      expect(handle.state.bootId).toBe("boot-b");
    });

    it("ignores a stale marker, from a dead pid or another boot, and replaces as before", async () => {
      for (const m of [marker({ pid: 999 }), marker({ bootId: "boot-old" })]) {
        const b = busy(m);
        await b.run();
        expect(b.w.replaced).toEqual([4242]);
        expect(b.w.clock()).toBeGreaterThanOrEqual(DAEMON_UNRESPONSIVE_MS);
        expect(b.w.clock()).toBeLessThan(DAEMON_UNRESPONSIVE_MS + 1000);
      }
    });
  });

describe("followDaemon", () => {
  const known = { port: 8790, token: "t" };

  it("follows a server started since to its new port, with the app's token it was handed", () => {
    // MUTANT: return `known` here and every window stays dialing the crashed server's port forever.
    expect(followDaemon(known, state({ pid: 5151, port: 61_234, token: "cli-2", bootId: "boot-b", appTokenSha256: appTokenSha256("t") }), () => true))
      .toEqual({ port: 61_234, token: "t" });
  });

  it("stays put when the file names the server it already knows, or nothing at all", () => {
    expect(followDaemon(known, state(), () => true)).toBe(known);
    expect(followDaemon(known, null, () => true)).toBe(known);
  });

  it("does not follow a file whose writer is dead, or one on its way out", () => {
    // A crash does not clear the file. Its pid is gone, and the supervisor has not written a new one yet.
    expect(followDaemon(known, state({ port: 61_234, token: "t2", appTokenSha256: appTokenSha256("t") }), () => false)).toBe(known);
    expect(followDaemon(known, state({ port: 61_234, token: "t2", state: "draining", appTokenSha256: appTokenSha256("t") }), () => true)).toBe(known);
  });
});

describe("daemonModeEnabled", () => {
  it("is packaged-only until asked otherwise", () => {
    expect(daemonModeEnabled({ packaged: true, env: undefined })).toBe(true);
    expect(daemonModeEnabled({ packaged: false, env: undefined })).toBe(false);
    // Both overrides matter: `1` is how a dev build gets a daemon, `0` is how packaged-smoke launches
    // the real app without leaving one behind.
    expect(daemonModeEnabled({ packaged: false, env: "1" })).toBe(true);
    expect(daemonModeEnabled({ packaged: true, env: "0" })).toBe(false);
    expect(daemonModeEnabled({ packaged: true, env: "" })).toBe(true);
  });
  it("keeps the server the app's own child on Linux and Windows, unless asked otherwise", () => {
    expect(daemonModeEnabled({ packaged: true, env: undefined, platform: "darwin" })).toBe(true);
    expect(daemonModeEnabled({ packaged: true, env: undefined, platform: "linux" })).toBe(false);
    expect(daemonModeEnabled({ packaged: true, env: undefined, platform: "win32" })).toBe(false);
    expect(daemonModeEnabled({ packaged: true, env: "1", platform: "win32" })).toBe(true);
  });
});
});