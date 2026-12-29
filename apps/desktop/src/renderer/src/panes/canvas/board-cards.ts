import type { BoardCard } from "@realm/contracts";

/** A note is named for what it holds when that is all it holds: one table, one diagram or one chart. */
export type NoteKind = "Note" | "Table" | "Diagram" | "Chart";

const OPEN = /^(`{3,}|~{3,})[ \t]*([\w-]*)[^\n]*$/;
const TABLE = /^\|?[^\n]*\|[^\n]*\n\|?[ \t]*:?-{3,}:?[ \t]*(\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*(\n\|?[^\n]*\|[^\n]*)*$/;

/** The language of the one fenced block that is the whole of `text`, or null when it is anything else. */
function onlyFence(text: string): string | null {
  const lines = text.split("\n");
  const open = OPEN.exec(lines[0] ?? "");
  if (!open || lines.length < 2) return null;
  const close = lines.findIndex((l, i) => i > 0 && l.trim() === open[1]);
  return close === lines.length - 1 ? open[2]!.toLowerCase() : null;
}

/** What a note's whole text is: a fence of one drawn kind, a table, or prose. */
export function noteKind(text: string): NoteKind {
  const t = text.trim();
  const lang = onlyFence(t);
  if (lang === "mermaid") return "Diagram";
  if (lang === "realm-chart") return "Chart";
  if (lang !== null) return "Note";
  return TABLE.test(t) ? "Table" : "Note";
}

/** The file name a card names, without its folders: what an image card's label shows. */
export const fileName = (file: string | undefined): string => (file ?? "").split("/").pop() ?? "";

/** The label over a card: what kind it is and, where it helps, the name or width beside it in mono. */
export function cardLabel(card: BoardCard, text: string | undefined): { kind: string; aside: string } {
  switch (card.kind) {
    case "note": return { kind: text === undefined ? "Note" : noteKind(text), aside: "" };
    case "image": return { kind: "Image", aside: fileName(card.file) };
    case "screen": return { kind: card.title || "Screen", aside: String(Math.round(card.w)) };
    default: return { kind: "Card", aside: card.kind };
  }
}
