import { useSyncExternalStore } from "react";

/**
 * Where a documents pane's open files are drawn: a slot in the pane BAR's own strip, so the window
 * shows one row of tabs rather than the bar's and the pane's. The bar offers the element
 * (PanelBar) and the pane portals its strip into it; with no bar around it (a pane mounted alone)
 * the pane draws the strip where it always did. Keyed by the pane's item, so two documents panes
 * never fill each other's slot.
 */
const slots = new Map<string, HTMLElement>();
const listeners = new Set<() => void>();

export function setStripSlot(itemId: string, el: HTMLElement | null): void {
  if (el ? slots.get(itemId) === el : !slots.has(itemId)) return;
  if (el) slots.set(itemId, el); else slots.delete(itemId);
  for (const l of listeners) l();
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export const useStripSlot = (itemId: string): HTMLElement | null =>
  useSyncExternalStore(subscribe, () => slots.get(itemId) ?? null);
