import { LIBRARY_FILE_KINDS, type LibraryFileKind } from "@realm/contracts";
import type { History } from "./pane-history";

/**
 * A documents pane's own view — Rich or Source, whether its Files home was up and at which folder, and
 * where Back and Forward go — kept across the unmount a session or space switch causes (the pane is a
 * tab of a session's side panel, and goes with it), as a reader's scroll is (scroll-memory.ts): per
 * workspace, for the run. Coming back to a document in Source and finding it in Rich is a place lost
 * as surely as an offset.
 */
export type DocumentsView = { mode: "rich" | "source"; home: boolean; folder: string; history: History };

const views = new Map<string, DocumentsView>();

export function rememberDocumentsView(documentsId: string, view: DocumentsView): void {
  views.set(documentsId, view);
}

export function recallDocumentsView(documentsId: string): DocumentsView | null {
  return views.get(documentsId) ?? null;
}

/** Test seam, as `forgetAllScroll` is. */
export function forgetDocumentViews(): void {
  views.clear();
}

/** What a documents home was filtered to and ordered by, kept per space: for the run here, and across
 *  restarts through `SETTING_DOCUMENTS_BROWSE` (`readHomeBrowse` reads it back). */
export const HOME_SORTS = ["name", "modified", "created", "kind", "size"] as const;
export type HomeSort = (typeof HOME_SORTS)[number];
export const HOME_DATES = ["any", "today", "week", "month"] as const;
export type HomeDate = (typeof HOME_DATES)[number];
export const HOME_ORIGINS = ["all", "session", "you"] as const;
export type HomeOrigin = (typeof HOME_ORIGINS)[number];
export type HomeBrowse = {
  kind: LibraryFileKind | "all"; origin: HomeOrigin; starred: boolean; date: HomeDate;
  sort: HomeSort;
  /** The other way round from the sort's own first order: newest, A to Z, largest. */
  reversed: boolean; foldersOnTop: boolean;
};

export const DEFAULT_BROWSE: HomeBrowse = { kind: "all", origin: "all", starred: false, date: "any", sort: "modified", reversed: false, foldersOnTop: true };

const browses = new Map<string, HomeBrowse>();

export function rememberHomeBrowse(spaceId: string, browse: HomeBrowse): void {
  browses.set(spaceId, browse);
}

export function recallHomeBrowse(spaceId: string): HomeBrowse | null {
  return browses.get(spaceId) ?? null;
}

/** A stored browse back into one: each field that is not one of its choices is the default, so a value
 *  from an older build or a hand-edited settings file never reaches a menu as something it cannot draw. */
/** Test seam, as `forgetDocumentViews` is. */
export function forgetHomeBrowses(): void {
  browses.clear();
}

export function readHomeBrowse(raw: unknown): HomeBrowse {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const pick = <T extends string>(choices: readonly T[], value: unknown, fallback: T): T => choices.find((c) => c === value) ?? fallback;
  const flag = (value: unknown, fallback: boolean): boolean => (typeof value === "boolean" ? value : fallback);
  return {
    kind: pick(["all", ...LIBRARY_FILE_KINDS] as const, r["kind"], DEFAULT_BROWSE.kind),
    origin: pick(HOME_ORIGINS, r["origin"], DEFAULT_BROWSE.origin),
    starred: flag(r["starred"], DEFAULT_BROWSE.starred),
    date: pick(HOME_DATES, r["date"], DEFAULT_BROWSE.date),
    sort: pick(HOME_SORTS, r["sort"], DEFAULT_BROWSE.sort),
    reversed: flag(r["reversed"], DEFAULT_BROWSE.reversed),
    foldersOnTop: flag(r["foldersOnTop"], DEFAULT_BROWSE.foldersOnTop),
  };
}
