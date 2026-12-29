import { useSyncExternalStore } from "react";

/**
 * Whether the page map is out, for every PDF in the window: chosen in the document's More menu, read by
 * every PDF view open, and kept in localStorage as the video viewer keeps its places.
 */
const KEY = "realm.pdfMap";
const listeners = new Set<() => void>();
const read = (): boolean => globalThis.localStorage?.getItem(KEY) !== "off";

export function setPdfMapOn(on: boolean): void {
  try { globalThis.localStorage?.setItem(KEY, on ? "on" : "off"); } catch { /* storage full or gone */ }
  for (const l of listeners) l();
}

export function usePdfMapOn(): boolean {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, read);
}
