import { useSyncExternalStore } from "react";

/**
 * Whether the files and outline column is out. Beside the source in a wide pane, where the choice is
 * kept in localStorage for every `.tex` in the window and starts out open, as the mockup draws it. In
 * a narrow pane it floats over the source instead, starts shut and goes again once a row is picked,
 * so that choice is not kept.
 */

/** The narrowest LaTeX view the column stands beside the source in: room for it and Both. */
export const FILES_DOCKED_MIN = 960;

const KEY = "realm.latex.filesColumn";
const listeners = new Set<() => void>();
let floating = false;
let docked = true;
let snapshot = { open: true, docked: true };

function readDocked(): boolean {
  try { return globalThis.localStorage?.getItem(KEY) !== "0"; } catch { return true; }
}

function publish(): void {
  const open = docked ? readDocked() : floating;
  if (open !== snapshot.open || docked !== snapshot.docked) snapshot = { open, docked };
  for (const fn of listeners) fn();
}

/** Opens or shuts the column wherever it is. */
export function toggleFilesColumn(): void {
  if (docked) {
    try { globalThis.localStorage?.setItem(KEY, readDocked() ? "0" : "1"); } catch { /* storage full or gone */ }
  } else floating = !floating;
  publish();
}

/** Shuts the column that floats in a narrow pane, once it has been used. */
export function closeFloatingFiles(): void {
  if (!floating) return;
  floating = false;
  publish();
}

/** Told by the view as its width crosses FILES_DOCKED_MIN. */
export function setFilesDocked(wide: boolean): void {
  if (wide === docked) return;
  docked = wide;
  floating = false;
  publish();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function useFilesColumn(): { open: boolean; docked: boolean } {
  return useSyncExternalStore(subscribe, () => {
    const open = docked ? readDocked() : floating;
    if (open !== snapshot.open || docked !== snapshot.docked) snapshot = { open, docked };
    return snapshot;
  });
}

/** Test seam: back to how a new window starts. */
export function resetFilesColumn(): void {
  floating = false;
  docked = true;
  snapshot = { open: readDocked(), docked: true };
}
