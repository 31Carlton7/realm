import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * A note from a Realm that ⌘Q quit for an update to the Realm Squirrel relaunches after installing
 * it: start in the menu bar, with no window, where ⌘Q had put it. The schedules and the paired phone
 * the server runs come back with it.
 *
 * Read once and deleted, and only honoured while fresh, so an install that never relaunched cannot
 * leave the next launch someone makes by hand without a window.
 */
export const RESIDENT_RELAUNCH_FILE = "relaunch-resident";
export const RESIDENT_RELAUNCH_MAX_AGE_MS = 10 * 60_000;

export function markResidentRelaunch(dir: string, now: number): void {
  writeFileSync(join(dir, RESIDENT_RELAUNCH_FILE), String(now));
}

export function clearResidentRelaunch(dir: string): void {
  rmSync(join(dir, RESIDENT_RELAUNCH_FILE), { force: true });
}

/** Whether this launch starts in the menu bar. Deletes the note either way. */
export function takeResidentRelaunch(dir: string, now: number): boolean {
  let at: number;
  try { at = Number(readFileSync(join(dir, RESIDENT_RELAUNCH_FILE), "utf8")); } catch { return false; }
  clearResidentRelaunch(dir);
  return now >= at && now - at < RESIDENT_RELAUNCH_MAX_AGE_MS;
}
