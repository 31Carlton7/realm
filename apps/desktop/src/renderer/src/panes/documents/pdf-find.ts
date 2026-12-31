import { findText, foldFindQuery } from "@realm/contracts";
import type { PdfTextRun } from "./pdf-source";

/**
 * Find in a PDF, as numbers: where a query falls in a page's runs of text.
 *
 * The page's text is read as `findText` (packages/contracts) reads it, so a phrase that wraps is
 * still found, and a quote `docs_mark` accepted is one this finds. A hit is a list of pieces (a run
 * and a span of its characters) because a phrase can cross from one run into the next, and the text
 * layer draws one span per run.
 */
export type HitPiece = { run: number; start: number; end: number };
/** `at` is how far down its page the hit is, as a fraction, from the run it starts in; the middle of
 *  the page where the file gave no place for its text. */
export type PdfHit = { page: number; pieces: HitPiece[]; at: number };

export function findInPage(page: number, runs: readonly PdfTextRun[], query: string): PdfHit[] {
  const q = foldFindQuery(query);
  if (!q) return [];
  const { text, from } = findText(runs);
  const hits: PdfHit[] = [];
  for (let i = text.indexOf(q); i !== -1; i = text.indexOf(q, i + q.length)) {
    const pieces: HitPiece[] = [];
    for (let k = i; k < i + q.length; k++) {
      const c = from[k];
      if (!c) continue;
      const last = pieces[pieces.length - 1];
      if (last && last.run === c.run) last.end = c.at + 1;
      else pieces.push({ run: c.run, start: c.at, end: c.at + 1 });
    }
    if (pieces.length > 0) hits.push({ page, pieces, at: runs[pieces[0]!.run]!.y ?? 0.5 });
  }
  return hits;
}

/** "2 of 17", or what the field says when there is nothing to count yet. */
export function findLabel(current: number, total: number, searching: boolean): string {
  if (total === 0) return searching ? "Searching…" : "No matches";
  return `${current + 1} of ${total}`;
}
