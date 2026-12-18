import { execFile } from "node:child_process";
import { totalmem } from "node:os";
import { WINDOW_PRESSURE_IDLE_MINUTES } from "@realm/contracts";

/**
 * Swap as a memory-pressure signal, beside the kernel's level that realm-server's clock already
 * adapts to.
 *
 * macOS's own pressure level (`kern.memorystatus_vm_pressure_level`) stays "normal" while the
 * compressor and swap absorb the load: it read "normal" with 20 of 22 GB of swap in use, so Realm
 * held its idle windows four hours and its hidden browser panes twenty minutes while the Mac was
 * paging. Swap in use is the signal that was missing. This module turns it into a level and
 * tightens the sweeps the clock asks main for (`sweepWindows`, `sweepBrowsers`): never looser than
 * the clock's own answer, only shorter.
 *
 * Electron-free, so the thresholds are checked in a unit test.
 */

export type SwapLevel = "normal" | "warn" | "critical";
export type SwapUsage = { usedBytes: number; totalBytes: number };

/**
 * The thresholds, in one place. Both must hold for a level, because each alone misleads:
 * - `ofSwap`, the share of the swap files in use. macOS grows swap a file at a time as it needs it,
 *   so a Mac that once paged a little shows a high share of a small total; alone, it fires early.
 * - `ofRam`, swap in use as a share of physical memory. A quarter of RAM written out is the point
 *   where coming back to an idle window or pane means paging in, which is what unloading avoids;
 *   half of RAM is a Mac that is thrashing. 20 GB on a 24 GB Mac is 0.83: critical.
 */
export const SWAP_PRESSURE = {
  warn: { ofSwap: 0.5, ofRam: 0.25 },
  critical: { ofSwap: 0.85, ofRam: 0.5 },
} as const;

/**
 * What each level does to the hidden browser panes: how many stay loaded and how long a hidden one
 * may wait before it is discarded. Under warn, the one hidden last stays (the page the user just
 * left is the likeliest to come back); under critical, none does. An agent's pane is kept by its own
 * grace either way (`HiddenViews.sweep`).
 */
export const SWAP_BROWSER = {
  warn: { keepHidden: 1, hiddenMs: 5 * 60_000 },
  critical: { keepHidden: 0, hiddenMs: 60_000 },
} as const;

const UNIT: Record<string, number> = { K: 1024, M: 1024 ** 2, G: 1024 ** 3, T: 1024 ** 4 };

/** `sysctl -n vm.swapusage`: `total = 22528.00M  used = 20480.25M  free = 2047.75M  (encrypted)`. */
export function parseSwapUsage(stdout: string): SwapUsage | null {
  const read = (key: string): number | null => {
    const m = new RegExp(`${key}\\s*=\\s*([\\d.]+)([KMGT])`).exec(stdout);
    return m ? Math.round(Number(m[1]) * UNIT[m[2]!]!) : null;
  };
  const used = read("used"), total = read("total");
  return used !== null && total !== null ? { usedBytes: used, totalBytes: total } : null;
}

/** The level swap in use puts the Mac at, against `ramBytes` of physical memory. */
export function swapLevel(swap: SwapUsage | null, ramBytes: number): SwapLevel {
  if (!swap || swap.totalBytes <= 0 || ramBytes <= 0) return "normal";
  const ofSwap = swap.usedBytes / swap.totalBytes;
  const ofRam = swap.usedBytes / ramBytes;
  const at = (t: { ofSwap: number; ofRam: number }) => ofSwap >= t.ofSwap && ofRam >= t.ofRam;
  return at(SWAP_PRESSURE.critical) ? "critical" : at(SWAP_PRESSURE.warn) ? "warn" : "normal";
}

/** This Mac's swap level now; "normal" off macOS or when `sysctl` does not answer within a second. */
export function readSwapLevel(platform: string = process.platform): Promise<SwapLevel> {
  if (platform !== "darwin") return Promise.resolve("normal");
  return new Promise((resolve) => {
    execFile("/usr/sbin/sysctl", ["-n", "vm.swapusage"], { timeout: 1_000, encoding: "utf8" }, (err, stdout) => {
      resolve(err ? "normal" : swapLevel(parseSwapUsage(stdout), totalmem()));
    });
  });
}

/** A window's idle limit under `level`: the shorter of the clock's and the pressure window's. Null
 *  (Unload idle windows off, or never) stays null: the user's choice is not overridden. */
export function swapWindowIdleMs(idleMs: number | null, level: SwapLevel): number | null {
  if (idleMs === null || level === "normal") return idleMs;
  return Math.min(idleMs, WINDOW_PRESSURE_IDLE_MINUTES[level] * 60_000);
}

/** The hidden-pane sweep under `level`: never keeps more or waits longer than the clock asked. A sweep
 *  that never discards (`hiddenMs` infinite: the user chose never) is left as it is. */
export function swapBrowserSweep(sweep: { hiddenMs: number; keepHidden: number }, level: SwapLevel): { hiddenMs: number; keepHidden: number } {
  if (level === "normal" || !Number.isFinite(sweep.hiddenMs)) return sweep;
  const t = SWAP_BROWSER[level];
  return { hiddenMs: Math.min(sweep.hiddenMs, t.hiddenMs), keepHidden: Math.min(sweep.keepHidden, t.keepHidden) };
}
