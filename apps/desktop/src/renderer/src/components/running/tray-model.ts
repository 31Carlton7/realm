import type { RunningRow } from "../sidebar/model";

/**
 * Where the Running tray stands: a window corner, or docked at the foot of the sidebar. A corner is
 * its vertical side then its horizontal one ("br" is bottom-right), so `place[0] === "b"` reads "at
 * the foot", where the list grows upward and the head keeps its corner.
 */
export type TrayPlace = "br" | "bl" | "tr" | "tl" | "dock";
export const TRAY_PLACES: readonly TrayPlace[] = ["br", "bl", "tr", "tl", "dock"];

/** The tray's size range. The height is the list's; past it the list scrolls. */
export const TRAY_SIZE = { minWidth: 300, maxWidth: 560, defaultWidth: 380, minHeight: 120, defaultHeight: 340, maxShare: 0.7 } as const;

/** How many sessions a space shows before the rest fold into one "+N more in <space>" row. */
export const PER_SPACE = 2;

/** What the tray remembers for the person: where it stands, its size, and how its spaces are laid out. */
export type TrayPrefs = {
  place: TrayPlace;
  /** Null until the person resizes it; the default then follows `TRAY_SIZE`. */
  width: number | null;
  height: number | null;
  /** Space ids in the person's order. A space not in it joins at the end. */
  order: string[];
  folded: string[];
};

export const DEFAULT_TRAY_PREFS: TrayPrefs = { place: "br", width: null, height: null, order: [], folded: [] };

const ids = (v: unknown): string[] => Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
const size = (v: unknown): number | null => typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : null;

/** The stored value read back, field by field: anything an older build or a hand edit left that is not
 *  a known shape falls back to its default rather than costing the rest. */
export function parseTrayPrefs(raw: unknown): TrayPrefs {
  if (typeof raw !== "object" || raw === null) return { ...DEFAULT_TRAY_PREFS };
  const r = raw as Record<string, unknown>;
  return {
    place: TRAY_PLACES.includes(r.place as TrayPlace) ? r.place as TrayPlace : DEFAULT_TRAY_PREFS.place,
    width: size(r.width), height: size(r.height), order: ids(r.order), folded: ids(r.folded),
  };
}

/** Where the tray stands while the sidebar is folded away (⌘B): docked has no column to stand in, so
 *  it takes the corner nearest the dock. The stored place is kept, and comes back with the column. */
export function shownPlace(place: TrayPlace, sidebarOpen: boolean): TrayPlace {
  return place === "dock" && !sidebarOpen ? "bl" : place;
}

/** Where an arrow key on the focused head moves the tray: to the neighbouring corner on that side, and
 *  Left from bottom-left into the sidebar. From the dock, Right and Up go back out to the corners. */
export function placeByKey(place: TrayPlace, key: string, sidebarOpen: boolean): TrayPlace {
  if (place === "dock") return key === "ArrowRight" ? "bl" : key === "ArrowUp" ? "tl" : place;
  if (place === "bl" && key === "ArrowLeft" && sidebarOpen) return "dock";
  const v = key === "ArrowUp" ? "t" : key === "ArrowDown" ? "b" : place[0];
  const h = key === "ArrowLeft" ? "l" : key === "ArrowRight" ? "r" : place[1];
  return `${v}${h}` as TrayPlace;
}

/** The target a drag lets go on: the sidebar's lower half docks, anywhere else the nearest corner. */
export function placeAtPoint(x: number, y: number, win: { width: number; height: number }, sidebar: { left: number; right: number; top: number; bottom: number } | null): TrayPlace {
  if (sidebar && x >= sidebar.left && x <= sidebar.right && y >= sidebar.top + (sidebar.bottom - sidebar.top) / 2 && y <= sidebar.bottom) return "dock";
  return `${y > win.height / 2 ? "b" : "t"}${x > win.width / 2 ? "r" : "l"}` as TrayPlace;
}

/** A size held to the range: the height to the window's share as well, so a tray made tall on a big
 *  window still fits a small one. */
export function clampTraySize(width: number, height: number, winHeight: number): { width: number; height: number } {
  const maxHeight = Math.max(TRAY_SIZE.minHeight, Math.round(winHeight * TRAY_SIZE.maxShare));
  return {
    width: Math.round(Math.min(TRAY_SIZE.maxWidth, Math.max(TRAY_SIZE.minWidth, width))),
    height: Math.round(Math.min(maxHeight, Math.max(TRAY_SIZE.minHeight, height))),
  };
}

/** The resize grip's sense on each axis: it sits on the corner facing the window's middle, so pulling
 *  it toward the middle grows the tray. +1 grows with the pointer's x or y, -1 against it. */
export function gripSense(place: TrayPlace): { x: 1 | -1; y: 1 | -1 } {
  return { x: place === "br" || place === "tr" ? -1 : 1, y: place === "tr" || place === "tl" ? 1 : -1 };
}

export type TraySpace = { spaceId: string; rows: RunningRow[]; shown: RunningRow[]; more: number };

/** The spaces at work in the person's order, a space with nothing remembered joining at the end in the
 *  order its first row is listed (longest-running first), each showing at most `PER_SPACE` rows. */
export function traySpaces(rows: readonly RunningRow[], order: readonly string[]): TraySpace[] {
  const bySpace = new Map<string, RunningRow[]>();
  for (const r of rows) {
    const held = bySpace.get(r.spaceId);
    if (held) held.push(r); else bySpace.set(r.spaceId, [r]);
  }
  const known = order.filter((id) => bySpace.has(id));
  const fresh = [...bySpace.keys()].filter((id) => !order.includes(id));
  return [...known, ...fresh].map((spaceId) => {
    const list = bySpace.get(spaceId)!;
    return { spaceId, rows: list, shown: list.slice(0, PER_SPACE), more: Math.max(0, list.length - PER_SPACE) };
  });
}

/** `shown` with `id` moved one place up or down; null where it is already at that end. */
export function moveSpace(shown: readonly string[], id: string, by: -1 | 1): string[] | null {
  const at = shown.indexOf(id);
  const to = at + by;
  if (at < 0 || to < 0 || to >= shown.length) return null;
  const next = [...shown];
  next.splice(at, 1);
  next.splice(to, 0, id);
  return next;
}

/** The order to remember once the spaces on screen read `shown`: those first, as the person left them,
 *  then the remembered spaces not at work now, so a space that rests keeps a place to come back to. */
export function rememberOrder(shown: readonly string[], stored: readonly string[]): string[] {
  return [...shown, ...stored.filter((id) => !shown.includes(id))];
}
