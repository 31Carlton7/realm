import { describe, expect, it } from "vitest";
import { parseSwapUsage, swapBrowserSweep, swapLevel, swapWindowIdleMs } from "./swap-pressure";

const GB = 1024 ** 3;
const RAM = 24 * GB;

describe("swap pressure", () => {
  it("reads sysctl's vm.swapusage", () => {
    expect(parseSwapUsage("total = 22528.00M  used = 20480.25M  free = 2047.75M  (encrypted)")).toEqual({
      usedBytes: Math.round(20480.25 * 1024 ** 2),
      totalBytes: 22528 * 1024 ** 2,
    });
    expect(parseSwapUsage("")).toBeNull();
  });

  // The Mac this was measured on: the kernel said "normal" here, and nothing unloaded.
  it("escalates to critical at 20 of 22 GB of swap on a 24 GB Mac", () => {
    const level = swapLevel({ usedBytes: 20 * GB, totalBytes: 22 * GB }, RAM);
    expect(level).toBe("critical");
    expect(swapWindowIdleMs(240 * 60_000, level)).toBe(10 * 60_000);
    expect(swapBrowserSweep({ hiddenMs: 20 * 60_000, keepHidden: 3 }, level)).toEqual({ hiddenMs: 60_000, keepHidden: 0 });
  });

  it("is warn at a third of RAM swapped, and keeps the pane hidden last", () => {
    const level = swapLevel({ usedBytes: 8 * GB, totalBytes: 12 * GB }, RAM);
    expect(level).toBe("warn");
    expect(swapWindowIdleMs(240 * 60_000, level)).toBe(30 * 60_000);
    expect(swapBrowserSweep({ hiddenMs: 20 * 60_000, keepHidden: 3 }, level)).toEqual({ hiddenMs: 5 * 60_000, keepHidden: 1 });
  });

  // macOS grows swap a file at a time, so a nearly full small total is not pressure.
  it("stays normal when a small swap total is mostly used", () => {
    expect(swapLevel({ usedBytes: 0.9 * GB, totalBytes: 1 * GB }, RAM)).toBe("normal");
  });

  it("never overrides never, and never loosens the clock's own answer", () => {
    expect(swapWindowIdleMs(null, "critical")).toBeNull();
    expect(swapBrowserSweep({ hiddenMs: Number.POSITIVE_INFINITY, keepHidden: 3 }, "critical")).toEqual({ hiddenMs: Number.POSITIVE_INFINITY, keepHidden: 3 });
    expect(swapWindowIdleMs(5 * 60_000, "warn")).toBe(5 * 60_000);
  });
});
