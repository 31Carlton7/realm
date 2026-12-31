import { allItems, emptyLayout, withoutItem, type Item, type WindowView } from "@realm/contracts";

/**
 * A session in a window of its own (main's `window:open-session`). A session is in one place: while
 * its own window is open, the window showing its space draws no pane of it, and a click on its row
 * brings its window forward instead.
 */

/** The view a session window shows: the one session in the one pane, and the side pane it kept. */
export function sessionWindowView(item: Item, kept: WindowView | null): WindowView {
  const layout = { ...emptyLayout(), itemId: item.id };
  const side = kept?.sidePanes[item.id];
  return { layout, zoomedLeafId: null, sidePanes: side ? { [item.id]: side } : {}, ...(kept?.panelShare !== undefined ? { panelShare: kept.panelShare } : {}) };
}

/** The panes of `items` this view must give up because their sessions are open in windows of their
 *  own. A peek of one goes too. */
export function panesElsewhere(view: WindowView, items: readonly Item[], open: readonly string[]): string[] {
  if (open.length === 0) return [];
  const shown = new Set(allItems(view.layout));
  return items.filter((i) => i.kind === "session" && open.includes(i.refId) && shown.has(i.id)).map((i) => i.id);
}

/** The view with those panes taken away; the rest of the split, and the side panes, as they were. */
export function withoutPanesElsewhere(view: WindowView, items: readonly Item[], open: readonly string[]): WindowView {
  return panesElsewhere(view, items, open).reduce((v, id) => withoutItem(v, id), view);
}
