import { COMPUTER_IDLE_STOP_KEY } from "@realm/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IDLE_STOP_TICK_MS, IdleStop, idleStopMinutes } from "./idle-stop";

const MIN = 60_000;

function watcher(o: { minutes?: unknown; fails?: boolean } = {}) {
  let clock = 0;
  const state = { busy: false, clients: 0, minutes: "minutes" in o ? o.minutes : 30 };
  const poweroffs: number[] = [];
  const lines: string[] = [];
  const idle = new IdleStop({
    settings: { get: (key) => (key === COMPUTER_IDLE_STOP_KEY ? state.minutes : undefined) },
    busy: () => state.busy,
    clients: () => state.clients,
    poweroff: async () => {
      poweroffs.push(clock);
      if (o.fails) throw new Error("sudo: a password is required");
    },
    log: (line) => lines.push(line),
    now: () => clock,
  });
  /** Moves the clock on by `ms` and looks once. */
  const after = (ms: number) => { clock += ms; return idle.tick(); };
  return { idle, state, poweroffs, lines, after };
}

describe("IdleStop", () => {
  afterEach(() => { vi.useRealTimers(); });

  it("powers off once no turn and no client have been there for its minutes, and not a moment before", async () => {
    const { poweroffs, lines, after } = watcher();
    expect(await after(30 * MIN - 1)).toBe(false);
    expect(poweroffs).toEqual([]);
    expect(await after(1)).toBe(true);
    expect(poweroffs).toEqual([30 * MIN]);
    expect(lines).toEqual(["[realm-server] idle stop: no turn and no client for 30 min, so this computer powers off"]);
  });

  it("counts from the end of the last turn", async () => {
    const { state, poweroffs, after } = watcher();
    await after(10 * MIN);
    state.busy = true;
    await after(40 * MIN);
    state.busy = false;
    expect(await after(29 * MIN)).toBe(false);
    expect(await after(1 * MIN)).toBe(true);
    expect(poweroffs).toEqual([80 * MIN]);
  });

  it("counts from when the last client went, the Mac's tunnel among them", async () => {
    const { state, poweroffs, after } = watcher({ minutes: 15 });
    state.clients = 1;
    await after(60 * MIN);
    state.clients = 0;
    expect(await after(14 * MIN)).toBe(false);
    expect(await after(1 * MIN)).toBe(true);
    expect(poweroffs).toEqual([75 * MIN]);
  });

  it("never stops a computer whose setting is off or missing, and starts counting when it is turned on", async () => {
    const { state, poweroffs, after } = watcher({ minutes: undefined });
    expect(await after(24 * 60 * MIN)).toBe(false);
    state.minutes = 0;
    expect(await after(24 * 60 * MIN)).toBe(false);
    state.minutes = 30;
    expect(await after(1)).toBe(false);
    expect(await after(30 * MIN)).toBe(true);
    expect(poweroffs).toEqual([48 * 60 * MIN + 30 * MIN + 1]);
  });

  it("counts from a client or a turn too short for any tick to see", async () => {
    const { idle, poweroffs, after } = watcher();
    await after(20 * MIN);
    idle.touch();
    expect(await after(29 * MIN)).toBe(false);
    expect(await after(1 * MIN)).toBe(true);
    expect(poweroffs).toEqual([50 * MIN]);
  });

  it("counts again from when it is given new minutes between two looks", async () => {
    const { state, poweroffs, after } = watcher({ minutes: 0 });
    await after(1 * MIN);
    state.minutes = 1;
    expect(await after(30_000)).toBe(false);
    expect(await after(59_999)).toBe(false);
    expect(await after(1)).toBe(true);
    expect(poweroffs).toEqual([2 * MIN + 30_000]);
  });

  it("says why when it cannot power off, and tries again only after another quiet spell", async () => {
    const { poweroffs, lines, after } = watcher({ fails: true });
    expect(await after(30 * MIN)).toBe(false);
    expect(lines.at(-1)).toBe("[realm-server] idle stop: could not power off: sudo: a password is required");
    expect(await after(29 * MIN)).toBe(false);
    expect(await after(1 * MIN)).toBe(false);
    expect(poweroffs).toEqual([30 * MIN, 60 * MIN]);
  });

  it("looks every tick once started, and stops looking when closed", async () => {
    vi.useFakeTimers();
    const { idle } = watcher();
    const tick = vi.spyOn(idle, "tick");
    idle.start();
    await vi.advanceTimersByTimeAsync(IDLE_STOP_TICK_MS * 3);
    expect(tick).toHaveBeenCalledTimes(3);
    idle.close();
    await vi.advanceTimersByTimeAsync(IDLE_STOP_TICK_MS * 3);
    expect(tick).toHaveBeenCalledTimes(3);
  });

  it("logs a look that throws rather than leaving it unhandled, and keeps looking", async () => {
    vi.useFakeTimers();
    const { idle, lines } = watcher();
    vi.spyOn(idle, "tick").mockRejectedValue(new Error("database is closed"));
    idle.start();
    await vi.advanceTimersByTimeAsync(IDLE_STOP_TICK_MS * 2);
    idle.close();
    expect(lines).toEqual(Array(2).fill("[realm-server] idle stop: could not look: database is closed"));
  });

  it("reads whole positive minutes from the setting, and anything else as never", () => {
    expect([30, 90.7, 0, -5, "30", null, Number.NaN, Number.POSITIVE_INFINITY].map(idleStopMinutes)).toEqual([30, 90, 0, 0, 0, 0, 0, 0]);
  });
});
