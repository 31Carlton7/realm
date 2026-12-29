import { useSyncExternalStore } from "react";

/* "Keep editing as plain text": the person's answer to the engine offer, for every `.tex` in this
   window's storage, until they ask for the PDF again from the file's More menu. */
const KEY = "realm.latex.plainText";
const listeners = new Set<() => void>();

function read(): boolean {
  try { return globalThis.localStorage?.getItem(KEY) === "1"; } catch { return false; }
}

export function setPlainLatex(on: boolean): void {
  try {
    if (on) globalThis.localStorage?.setItem(KEY, "1");
    else globalThis.localStorage?.removeItem(KEY);
  } catch { /* storage full or gone: the choice lasts for this run only */ }
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function usePlainLatex(): boolean {
  return useSyncExternalStore(subscribe, read);
}
