import { BOARD_PERSON, boardActor, boardState, verdictStale, type BoardRow, type Teammate } from "@realm/contracts";

/** The open rows that wait on one teammate, on the person (`BOARD_PERSON`), or on nobody (null). */
export type BoardGroup = { next: string | null; label: string; rows: BoardRow[] };

/**
 * A space's open rows by who acts next: the person's first, then each teammate's in the Team list's
 * order, then the ones nobody is next on. In a group, the row that has stood longest leads. A row that
 * waits on a teammate no longer in the list waits on nobody, because nobody there will take it up.
 */
export function boardGroups(rows: readonly BoardRow[], members: readonly Teammate[]): BoardGroup[] {
  const known = new Set([BOARD_PERSON, ...members.map((t) => t.id)]);
  const open = rows.filter((r) => r.state === "open").sort((a, b) => a.movedAt - b.movedAt || a.id - b.id);
  const group = (next: string | null, label: string): BoardGroup => ({ next, label, rows: open.filter((r) => {
    const actor = boardActor(r);
    return (actor !== null && known.has(actor) ? actor : null) === next;
  }) });
  return [
    group(BOARD_PERSON, "Waiting on you"),
    ...members.map((t) => group(t.id, `Waiting on ${t.name}`)),
    group(null, "Nobody next"),
  ].filter((g) => g.rows.length > 0);
}

/** What merged, closed or was done, the latest first. */
export const boardClosed = (rows: readonly BoardRow[]): BoardRow[] =>
  rows.filter((r) => r.state !== "open").sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0));

const sentence = (words: string): string => words.charAt(0).toUpperCase() + words.slice(1);

/** Where a row stands: its words, the glyph beside them (`work` is the loader), and the glyph's tone. */
export function boardMark(row: BoardRow): { words: string; glyph: string; tone: "ok" | "bad" | "wait" | "quiet" } {
  const state = boardState(row);
  const words = sentence(state);
  switch (state) {
    case "checks failed": return { words, glyph: "errorCircle", tone: "bad" };
    case "conflicts": case "needs fixes": return { words, glyph: "alert", tone: "wait" };
    case "checks running": return { words, glyph: "work", tone: "quiet" };
    case "draft": return { words, glyph: "prDraft", tone: "quiet" };
    case "merged": return { words, glyph: "merged", tone: "ok" };
    case "closed": return { words, glyph: "prClosed", tone: "quiet" };
    case "open": return { words, glyph: row.pr ? "pullRequest" : "pending", tone: "quiet" };
    default: return { words, glyph: "checkCircle", tone: "ok" };
  }
}

/** A verdict given at a commit that is no longer the newest, in words; null while it still holds. */
export function staleVerdict(row: BoardRow): string | null {
  if (row.state !== "open" || !verdictStale(row)) return null;
  return `“${sentence(row.verdict!)}”${row.verdictBy ? ` from ${row.verdictBy}` : ""} is out of date`;
}
