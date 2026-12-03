import type { LibraryFileKind } from "@realm/contracts";

/**
 * A documents pane's own view — Rich or Source, and whether its Files home was up — kept across the
 * unmount a session or space switch causes (the pane is a tab of a session's side panel, and goes with
 * it), as a reader's scroll is (scroll-memory.ts): per workspace, for the run. Coming back to a
 * document in Source and finding it in Rich is a place lost as surely as an offset.
 */
export type DocumentsView = { mode: "rich" | "source"; home: boolean };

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

/** What a documents home was filtered to and ordered by, kept per space for the run, as its view is. */
export type HomeSort = "modified" | "name" | "kind";
export type HomeBrowse = { kind: LibraryFileKind | "all"; sort: HomeSort };

const browses = new Map<string, HomeBrowse>();

export function rememberHomeBrowse(spaceId: string, browse: HomeBrowse): void {
  browses.set(spaceId, browse);
}

export function recallHomeBrowse(spaceId: string): HomeBrowse {
  return browses.get(spaceId) ?? { kind: "all", sort: "modified" };
}
