import { useSyncExternalStore } from "react";
import type { PdfAgentMark, PdfShow } from "@realm/contracts";

/**
 * What agents asked of an open PDF (`docs_open` with a page, `docs_mark`), held here in memory and
 * nowhere else: not in the file, not in the database. A tab closing drops its file's, and a restart
 * starts with none. Kept outside the viewer so an ask reaches a PDF whose tab is not mounted yet.
 *
 * `goto` is the last page asked for; `seq` tells a new ask from one a viewer already went to, and
 * `quoteOf` names the mark whose quote it lands on once the viewer has found it.
 */
export type PdfGoto = { page: number; at: number; seq: number; asked: number; quoteOf?: string };
export type PdfAgentState = { marks: readonly PdfAgentMark[]; goto: PdfGoto | null };

const EMPTY: PdfAgentState = { marks: [], goto: null };
const states = new Map<string, PdfAgentState>();
const listeners = new Set<() => void>();
let seq = 0;

const keyOf = (documentsId: string, path: string) => `${documentsId}\0${path}`;
const set = (key: string, next: PdfAgentState) => {
  if (next.marks.length === 0 && !next.goto) states.delete(key); else states.set(key, next);
  for (const l of listeners) l();
};

/** Where on its page a mark is, as a fraction from the top, before its quote has been found. */
export const markTop = (m: PdfAgentMark): number => m.box?.y ?? 0;

export function applyPdfShow(documentsId: string, path: string, show: PdfShow): void {
  const key = keyOf(documentsId, path);
  const cur = states.get(key) ?? EMPTY;
  const marks = show.mark ? [...cur.marks, show.mark] : cur.marks;
  const goto = show.page !== undefined
    ? { page: show.page, at: show.mark ? markTop(show.mark) : 0, seq: ++seq, asked: performance.now(), ...(show.mark?.quote ? { quoteOf: show.mark.id } : {}) }
    : cur.goto;
  set(key, { marks, goto });
}

/** An agent's clear: only the marks its session made go. */
export function clearPdfMarksBy(documentsId: string, path: string, by: string): void {
  const key = keyOf(documentsId, path);
  const cur = states.get(key);
  if (cur?.marks.some((m) => m.by === by)) set(key, { ...cur, marks: cur.marks.filter((m) => m.by !== by) });
}

/** The person's Clear, or the tab closing: every mark on the file goes. */
export function clearPdfMarks(documentsId: string, path: string): void {
  const key = keyOf(documentsId, path);
  if (states.has(key)) set(key, EMPTY);
}

/** The page last asked for and not yet landed on. Only reads, so a render React throws away loses nothing. */
const landed = new Map<string, number>();
export function pendingPdfGoto(documentsId: string, path: string): PdfGoto | null {
  const key = keyOf(documentsId, path);
  const goto = states.get(key)?.goto ?? null;
  return goto && landed.get(key) !== goto.seq ? goto : null;
}

/** A viewer laid out and went there (or the reader moved first): a later mount does not go back. */
export function landPdfGoto(documentsId: string, path: string, seq: number): void {
  landed.set(keyOf(documentsId, path), seq);
}

export function readPdfAgent(documentsId: string, path: string): PdfAgentState {
  return states.get(keyOf(documentsId, path)) ?? EMPTY;
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function usePdfAgent(documentsId: string, path: string): PdfAgentState {
  return useSyncExternalStore(subscribe, () => readPdfAgent(documentsId, path));
}
