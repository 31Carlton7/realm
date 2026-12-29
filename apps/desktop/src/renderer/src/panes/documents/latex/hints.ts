import { useSyncExternalStore } from "react";

/* The two jump hints ("Double-click any spot to find its line" on the PDF, "Show in PDF ⌘J" by the
   caret): each shows until that jump has been made once, then never again in this window's storage,
   as "Keep editing as plain text" is remembered (plain-text.ts). */
export type JumpHint = "toSource" | "toPdf";
const KEY = "realm.latex.jumpsMade";
const listeners = new Set<() => void>();

function made(): string {
  try { return globalThis.localStorage?.getItem(KEY) ?? ""; } catch { return ""; }
}

export function jumpMade(hint: JumpHint): void {
  const now = made().split(" ").filter(Boolean);
  if (now.includes(hint)) return;
  try { globalThis.localStorage?.setItem(KEY, [...now, hint].join(" ")); } catch { /* storage full or gone: the hint shows again */ }
  for (const fn of listeners) fn();
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** Whether the hint for this jump is still to be shown. */
export function useJumpHint(hint: JumpHint): boolean {
  const all = useSyncExternalStore(subscribe, made);
  return !all.split(" ").includes(hint);
}
