/**
 * Which pane answers ⌘F.
 *
 * A pane that draws its own find bar registers here under its item id, and the keybinding layer asks
 * for the focused pane's entry. A pane with no entry is a pane ⌘F leaves alone: the simulator has
 * nothing to find, and the code editor, a PDF and the Library catch the key themselves before the
 * window does.
 */
export type FindScope = "session" | "all";

/** `seq`: a hit picked from All sessions, by its event, for the bar to land on. */
export type FindOpen = { query?: string; scope?: FindScope; seq?: number };

export type Finder = {
  open(opts?: FindOpen): void;
  step(dir: "next" | "previous"): void;
};

const finders = new Map<string, Finder>();
/** An open asked for before its pane mounted — a hit in another session, opened from All sessions. */
const waiting = new Map<string, FindOpen>();

export function registerFinder(itemId: string, finder: Finder): () => void {
  finders.set(itemId, finder);
  const asked = waiting.get(itemId);
  if (asked) { waiting.delete(itemId); finder.open(asked); }
  return () => { if (finders.get(itemId) === finder) finders.delete(itemId); };
}

export function finderFor(itemId: string | null | undefined): Finder | undefined {
  return itemId ? finders.get(itemId) : undefined;
}

/** Open a pane's find bar now if the pane is up, or as soon as it registers. */
export function openFinderWhenReady(itemId: string, opts: FindOpen): void {
  const finder = finders.get(itemId);
  if (finder) finder.open(opts);
  else waiting.set(itemId, opts);
}
