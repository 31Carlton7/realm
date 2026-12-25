import { afterEach, describe, expect, it, vi } from "vitest";
import type { MachineMemory, MemoryPressure } from "@realm/contracts";
import { readFileSync } from "node:fs";
import { APP_METRICS_TIMEOUT_MS, OTHERS_TTL_MS, PRESSURE_EVERY_MS, ResourceService, SHELL_TOOL, SNAPSHOT_TTL_MS } from "./service";
import { AGENTS_AT_ONCE_KEY, RESOURCES_ADAPTIVE_KEY } from "@realm/contracts";
import { realMachineProbe, type MachineProbe, type ProcRow } from "./machine";
import type { Owners } from "./attribute";

const MB = 1024 ** 2;
const row = (pid: number, ppid: number, mb: number, command: string): ProcRow => ({ pid, ppid, tty: null, residentBytes: mb * MB, startedAt: 0, command });

/** A machine whose table, footprints and pressure the test sets, and which counts what it was asked. */
function fakeMachine(o: { table?: ProcRow[]; pressure?: () => MemoryPressure } = {}) {
  const asked = { processes: 0, footprints: [] as number[][], all: 0, memory: 0 };
  const probe: MachineProbe = {
    processes: async () => { asked.processes++; return o.table ?? [row(1, 0, 10, "/sbin/launchd"), row(50, 1, 100, "realm-server"), row(51, 50, 30, "/usr/bin/git status"), row(60, 1, 200, "/Applications/Slack.app/Contents/MacOS/Slack")]; },
    footprints: async (pids) => { asked.footprints.push([...pids].sort((a, b) => a - b)); return new Map(pids.map((p) => [p, 1 * MB])); },
    allFootprints: async () => { asked.all++; return new Map([[60, 900 * MB]]); },
    memory: async (prev) => {
      asked.memory++;
      const memory: MachineMemory = { totalBytes: 24 * 1024 * MB, availablePercent: 40, pressure: o.pressure?.() ?? "normal", pressureWhy: null, swap: null, compressedBytes: null, swapOutPerSecond: prev ? 0 : null, load: [1, 1, 1], cpus: 8 };
      return { memory, counters: { at: Date.now(), swapouts: 0 } };
    },
  };
  return { probe, asked };
}

const owners = (): Omit<Owners, "app" | "serverPid"> => ({ engines: [], terminals: [], mcp: [], laya: null, simulators: [] });

afterEach(() => { vi.useRealTimers(); });

describe("the resource report", () => {
  it("reads footprints for Realm's own processes only, and other apps from one sample", async () => {
    const { probe, asked } = fakeMachine();
    const s = new ResourceService({ probe, owners, app: async () => null, serverPid: 50 });
    const r = await s.snapshot();
    // THE MUTANT: footprinting the whole table — a second of system time per report on a Mac with
    // fourteen hundred processes, for numbers the report then only shows by name.
    expect(asked.footprints).toEqual([[50, 51]]);
    expect(r.realm).toEqual({ processes: 2, residentBytes: 130 * MB, footprintBytes: 2 * MB });
    expect(r.measure).toBe("footprint");
    expect(r.others.find((x) => x.name === "Slack")).toMatchObject({ footprintBytes: 900 * MB });
  });

  it("is read at most every few seconds however often it is asked, and once at a time", async () => {
    vi.useFakeTimers();
    const { probe, asked } = fakeMachine();
    const s = new ResourceService({ probe, owners, app: async () => null, serverPid: 50 });
    const [a, b] = await Promise.all([s.snapshot(), s.snapshot()]);
    expect(a).toBe(b);
    expect(asked.processes).toBe(1);
    await s.snapshot();
    expect(asked.processes).toBe(1);
    vi.advanceTimersByTime(SNAPSHOT_TTL_MS + 1);
    await s.snapshot();
    expect(asked.processes).toBe(2);
    // `fresh` is a page that just changed something.
    await s.snapshot({ fresh: true });
    expect(asked.processes).toBe(3);
  });

  it("samples other apps at most once a minute", async () => {
    vi.useFakeTimers();
    const { probe, asked } = fakeMachine();
    const s = new ResourceService({ probe, owners, app: async () => null, serverPid: 50 });
    await s.snapshot();
    vi.advanceTimersByTime(SNAPSHOT_TTL_MS + 1);
    await s.snapshot();
    expect(asked.all).toBe(1);
    vi.advanceTimersByTime(OTHERS_TTL_MS);
    await s.snapshot();
    expect(asked.all).toBe(2);
  });

  it("goes out without the app's processes when the app does not answer in time", async () => {
    vi.useFakeTimers();
    const { probe } = fakeMachine({ table: [row(100, 1, 300, "/Applications/Realm.app/Contents/MacOS/Realm"), row(50, 1, 100, "server")] });
    const s = new ResourceService({ probe, owners, app: () => new Promise(() => {}), serverPid: 50 });
    const pending = s.snapshot();
    await vi.advanceTimersByTimeAsync(APP_METRICS_TIMEOUT_MS + 1);
    const r = await pending;
    expect(r.parts.map((p) => p.category)).toEqual(["server"]);
    expect(r.others.map((o) => o.name)).toContain("Realm");
  });

  it("refuses a report rather than give one from a process table it could not read", async () => {
    const { probe } = fakeMachine();
    const s = new ResourceService({ probe: { ...probe, processes: async () => { throw new Error("ps could not be read: timed out"); } }, owners, app: async () => null, serverPid: 50 });
    await expect(s.snapshot()).rejects.toThrow(/could not be read/);
  });

  it("says it measured nothing on a system whose processes it does not read, not that Realm holds nothing", async () => {
    const { probe } = fakeMachine({ table: [] });
    const s = new ResourceService({ probe: { ...probe, readsProcesses: false }, owners, app: async () => null, serverPid: 50 });
    expect((await s.snapshot()).measure).toBe("none");
  });

  it("counts the app's processes as main names them", async () => {
    const { probe } = fakeMachine({ table: [row(100, 1, 300, "/Applications/Realm.app/Contents/MacOS/Realm"), row(101, 100, 900, "Realm Helper (GPU)"), row(50, 100, 100, "server")] });
    const s = new ResourceService({ probe, owners, serverPid: 50, app: async () => [
      { pid: 100, kind: "main", label: "Realm", ownerId: null, detail: null },
      { pid: 101, kind: "gpu", label: "GPU", ownerId: null, detail: null },
    ] });
    const r = await s.snapshot();
    expect(r.categories.find((c) => c.category === "app")).toMatchObject({ processes: 2 });
  });
});

describe("pressure", () => {
  it("is read every half minute once started, and stops when closed", async () => {
    vi.useFakeTimers();
    const { probe, asked } = fakeMachine();
    const s = new ResourceService({ probe, owners, app: async () => null });
    expect(s.pressure()).toBe("unknown");
    s.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked.memory).toBe(1);
    expect(s.pressure()).toBe("normal");
    await vi.advanceTimersByTimeAsync(PRESSURE_EVERY_MS);
    expect(asked.memory).toBe(2);
    s.close();
    await vi.advanceTimersByTimeAsync(PRESSURE_EVERY_MS * 3);
    expect(asked.memory).toBe(2);
  });

  it("tells its listeners when the level changes, and only then", async () => {
    let level: MemoryPressure = "normal";
    const { probe } = fakeMachine({ pressure: () => level });
    const s = new ResourceService({ probe, owners, app: async () => null });
    const heard: MemoryPressure[] = [];
    s.onPressure((p) => heard.push(p));
    await s.machine();
    await s.machine();
    level = "warn";
    await s.machine();
    await s.machine();
    level = "normal";
    await s.machine();
    expect(heard).toEqual(["normal", "warn", "normal"]);
  });
});

describe("the swap-out rate", () => {
  it("is measured over half a minute or more, however often the machine is read", async () => {
    // THE MUTANT: every read becoming the next one's baseline. The Memory page asks 100 ms after the
    // timer, in the middle of a 10 MB burst — 100 MB a second, "critical", and the engines go.
    let t = 1_000_000, swapouts = 0;
    const probe = realMachineProbe({
      platform: "darwin", now: () => t, diskFree: async () => null,
      run: async (file) => file.endsWith("sysctl")
        ? "hw.memsize: 100\nkern.memorystatus_vm_pressure_level: 1\nkern.memorystatus_level: 60\nvm.swapusage: total = 2048.00M  used = 1024.00M  free = 1024.00M"
        : `Mach Virtual Memory Statistics: (page size of 1024 bytes)\nPages occupied by compressor: 2.\nSwapouts: ${swapouts}.\n`,
    });
    const s = new ResourceService({ probe, owners, app: async () => null, now: () => t });
    expect((await s.machine()).swapOutPerSecond).toBeNull();
    // A read a moment later has nothing old enough to measure from.
    t += 5_000; swapouts += 1024;
    expect((await s.machine()).swapOutPerSecond).toBeNull();
    t += 25_000; swapouts += 29 * 1024; // 30 MB in 30 s
    expect(await s.machine()).toMatchObject({ swapOutPerSecond: 1024 ** 2, pressure: "warn" });
    // `machine_status` reads, and then the page, a moment apart, in the middle of the burst.
    t += 50; swapouts += 1024;
    await s.machine();
    t += 50; swapouts += 10 * 1024;
    const burst = await s.machine();
    expect(burst.swapOutPerSecond!).toBeLessThan(2 * 1024 ** 2);
    expect(burst.pressure).toBe("warn");
  });
});

describe("what the policies ask of it", () => {
  it("shortens a window under pressure, unless switched off in Settings", async () => {
    let level: MemoryPressure = "critical";
    const { probe } = fakeMachine({ pressure: () => level });
    const settings = new Map<string, unknown>();
    const s = new ResourceService({ probe, owners, app: async () => null, settings: { get: (k) => settings.get(k) } });
    expect(s.adapt(30)).toBe(30); // nothing read yet: unknown
    await s.machine();
    expect(s.adapt(30)).toBe(5);
    settings.set(RESOURCES_ADAPTIVE_KEY, false);
    expect(s.adapt(30)).toBe(30);
    settings.delete(RESOURCES_ADAPTIVE_KEY);
    level = "warn";
    await s.machine();
    expect(s.adapt(30)).toBe(10);
  });

  it("says how many sub-agents may work at once: fewer as memory shortens, or the person's own number whatever it does", async () => {
    let level: MemoryPressure = "normal";
    const { probe } = fakeMachine({ pressure: () => level });
    const settings = new Map<string, unknown>();
    const s = new ResourceService({ probe, owners, app: async () => null, settings: { get: (k) => settings.get(k) } });
    expect(s.agentsAtOnce()).toBe(6); // nothing read yet
    await s.machine();
    expect(s.agentsAtOnce()).toBe(8);
    level = "warn";
    await s.machine();
    expect(s.agentsAtOnce()).toBe(4);
    settings.set(AGENTS_AT_ONCE_KEY, 12);
    expect(s.agentsAtOnce()).toBe(12);
    settings.set(AGENTS_AT_ONCE_KEY, 1);
    expect(s.agentsAtOnce()).toBe(2);
  });

  it("finds the engines still running a command their agent backgrounded", async () => {
    const T = 1_000_000;
    const table: ProcRow[] = [
      { ...row(50, 1, 100, "realm-server"), startedAt: T },
      { ...row(60, 50, 300, "/x/claude --output-format stream-json --resume=conv-a"), startedAt: T },
      { ...row(61, 60, 5, "/bin/zsh -c source /Users/me/.claude/shell-snapshots/snapshot-zsh-1-x.sh 2>/dev/null || true && eval 'pnpm dev'"), startedAt: T },
      { ...row(70, 50, 300, "/x/claude --output-format stream-json --resume=conv-b"), startedAt: T },
      { ...row(71, 70, 5, "node /opt/homebrew/bin/claudestory --mcp"), startedAt: T },
    ];
    const { probe } = fakeMachine({ table });
    const s = new ResourceService({ probe, serverPid: 50, app: async () => null, owners: () => ({ ...owners(), engines: [
      { sessionId: "a", title: "A", kind: "claude", providerSessionId: "conv-a", startedAt: T, detail: null },
      // An MCP server the engine runs for itself is not background work.
      { sessionId: "b", title: "B", kind: "claude", providerSessionId: "conv-b", startedAt: T, detail: null },
    ] }) });
    expect([...(await s.backgroundShells())!]).toEqual(["a"]);
  });

  it("reads a real Claude child that has finished as holding nothing, and one with a backgrounded sleep as holding it", async () => {
    // Listings read off a live Realm, one taken after a Claude child ran `echo hi` and went idle, one
    // while a child's `sleep 20` ran in the background. The idle engine has no process under it at all;
    // the shells in the listing belong to another Realm's engines, or are the ones that ran the check,
    // above the server. THE MUTANTS: a shell anywhere in the table counted, or a shell under the
    // engine missed.
    const T = Date.parse("2026-11-17T17:08:20Z");
    const listing = (file: string): ProcRow[] => readFileSync(new URL(`./fixtures/${file}`, import.meta.url), "utf8").split("\n")
      .flatMap((line) => {
        const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s(.*)$/.exec(line);
        if (!m) return [];
        const elapsed = m[3]!.split(/[-:]/).reverse().reduce((sum, n, i) => sum + Number(n) * [1, 60, 3600, 86400][i]!, 0);
        return [{ pid: Number(m[1]), ppid: Number(m[2]), tty: null, residentBytes: MB, startedAt: T - elapsed * 1000, command: m[4]! }];
      });
    const shellsIn = (table: ProcRow[], serverPid: number) => {
      const engine = table.find((p) => p.ppid === serverPid)!;
      const { probe } = fakeMachine({ table });
      return new ResourceService({ probe, serverPid, app: async () => null, owners: () => ({ ...owners(), engines: [
        { sessionId: "child", title: "bg proof", kind: "claude", providerSessionId: null, startedAt: engine.startedAt! - 1000, detail: null },
      ] }) }).backgroundShells();
    };
    const idle = listing("ps-engine-idle.txt");
    expect(idle.filter((p) => SHELL_TOOL.test(p.command))).toHaveLength(3);
    expect(await shellsIn(idle, 81869)).toEqual(new Set());
    expect(await shellsIn(listing("ps-engine-background.txt"), 83904)).toEqual(new Set(["child"]));
  });

  it("says it does not know when the table could not be read, and \"none\" where no table is ever read", async () => {
    const { probe } = fakeMachine({ table: [] });
    const s = new ResourceService({ probe, serverPid: 50, app: async () => null, owners });
    expect(await s.backgroundShells()).toBeNull();
    const failing = new ResourceService({ probe: { ...probe, processes: async () => { throw new Error("ps timed out"); } }, serverPid: 50, app: async () => null, owners });
    expect(await failing.backgroundShells()).toBeNull();
    // Windows: the reaper goes on as it did before Realm read processes at all.
    const windows = new ResourceService({ probe: { ...probe, readsProcesses: false }, serverPid: 50, app: async () => null, owners });
    expect(await windows.backgroundShells()).toEqual(new Set());
  });
});
