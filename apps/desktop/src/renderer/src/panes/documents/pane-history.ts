/**
 * Where a documents pane has been, as a Finder window keeps it: one list of places and where in it
 * the pane stands. Back and Forward walk it, and going somewhere new after going back drops what was
 * ahead.
 *
 * A place is the home at one of its folders ("" is the home's top) or an open file. A file whose tab
 * has since closed stays in the list and is stepped over, as a browser steps over a closed page; if
 * the pane is still standing on it, the next place it shows takes its spot instead of adding one.
 */
export type Stop = { kind: "home"; folder: string } | { kind: "file"; path: string };
export type History = { stops: Stop[]; at: number };

export const EMPTY_HISTORY: History = { stops: [], at: -1 };

export const sameStop = (a: Stop, b: Stop): boolean =>
  a.kind === "home" ? b.kind === "home" && a.folder === b.folder : b.kind === "file" && a.path === b.path;

/** Whether the pane can still show a stop: the home always, a file while its tab is open. */
export type Reachable = (stop: Stop) => boolean;

/** The pane now shows `stop`. A new place drops the stops ahead and is added after the current one;
 *  standing on a file that closed, it takes that file's spot. */
export function arrive(h: History, stop: Stop, reachable: Reachable): History {
  const here = h.stops[h.at];
  if (here && sameStop(here, stop)) return h;
  if (here && !reachable(here)) return { stops: [...h.stops.slice(0, h.at), stop, ...h.stops.slice(h.at + 1)], at: h.at };
  return { stops: [...h.stops.slice(0, h.at + 1), stop], at: h.at + 1 };
}

/** The index Back (-1) or Forward (1) lands on: the nearest stop that way the pane can still show and
 *  that is not the place already on screen. Null when there is none. */
export function stepTarget(h: History, by: -1 | 1, reachable: Reachable): number | null {
  const here = h.stops[h.at];
  for (let i = h.at + by; i >= 0 && i < h.stops.length; i += by) {
    const stop = h.stops[i]!;
    if (reachable(stop) && !(here && sameStop(here, stop))) return i;
  }
  return null;
}

/** A file renamed in place: every stop on it follows the new name. */
export function renameStops(h: History, from: string, to: string): History {
  if (!h.stops.some((s) => s.kind === "file" && s.path === from)) return h;
  return { ...h, stops: h.stops.map((s) => (s.kind === "file" && s.path === from ? { kind: "file", path: to } : s)) };
}

/**
 * Where an open file lives under the space's folder, as the Finder's path bar draws it: the space's
 * folder, then each folder down to the file's, each opening that folder in the home. Past `most`
 * folders the trail keeps only the file's own folder and folds the rest into `hidden`, which the crumb
 * lists in a menu behind "…": a side pane has room for the head's name and actions and little more.
 */
export type Crumb = { name: string; folder: string };
export function fileCrumbs(path: string, rootName: string, most = 2): { shown: Crumb[]; hidden: Crumb[] } {
  const parts = path.split("/").slice(0, -1);
  const folders = parts.map((name, i) => ({ name, folder: parts.slice(0, i + 1).join("/") }));
  const root = { name: rootName, folder: "" };
  if (folders.length <= most) return { shown: [root, ...folders], hidden: [] };
  return { shown: [root, folders.at(-1)!], hidden: folders.slice(0, -1) };
}
