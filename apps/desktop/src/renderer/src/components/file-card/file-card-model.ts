import { artifactTypeOf, documentKindFor, extOf, type TurnDeliverable } from "@realm/contracts";
import type { IconName } from "@realm/ui";

/** The glyph and tint family a card draws, one per kind the mockup (58-file-cards.html) names. */
export type CardKind = "vid" | "pdf" | "html" | "xls" | "code" | "doc" | "img";

const SHEETS = new Set(["csv", "tsv", "xls", "xlsx", "numbers"]);

export function cardKindOf(path: string, kind?: TurnDeliverable["kind"]): CardKind {
  const ext = extOf(path.split("/").pop() ?? "");
  if (SHEETS.has(ext)) return "xls";
  const broad = artifactTypeOf(ext);
  if (!kind && broad === "image") return "img";
  if (!kind && broad === "video") return "vid";
  const document = documentKindFor(path);
  const k = kind ?? (document !== "unsupported" ? document : artifactTypeOf(ext));
  if (k === "video") return "vid";
  if (k === "image") return "img";
  if (k === "pdf") return "pdf";
  if (k === "html") return "html";
  if (k === "code" || k === "notebook" || k === "data") return "code";
  return "doc";
}

export const CARD_GLYPH: Record<CardKind, IconName> = {
  pdf: "libraryPdf", code: "transcriptFileCode", html: "libraryHtml", xls: "librarySheet",
  doc: "libraryDocument", img: "image", vid: "video",
};

export const LANGUAGES: Record<string, string> = {
  js: "JavaScript", mjs: "JavaScript", cjs: "JavaScript", jsx: "JavaScript", ts: "TypeScript", tsx: "TypeScript",
  py: "Python", json: "JSON", css: "CSS", sh: "Shell", md: "Markdown", txt: "Text", rb: "Ruby", go: "Go", rs: "Rust",
  yml: "YAML", yaml: "YAML", sql: "SQL", swift: "Swift", ipynb: "Jupyter notebook",
};

/** "Video", "PDF", "Web page", "JavaScript", "PNG": what a file is, in the words of the meta line. */
export function kindLabel(path: string, kind: CardKind): string {
  const ext = extOf(path.split("/").pop() ?? "");
  if (kind === "vid") return "Video";
  if (kind === "pdf") return "PDF";
  if (kind === "html") return "Web page";
  if (kind === "xls") return "Spreadsheet";
  if (kind === "img") return ext ? ext.toUpperCase() : "Image";
  return LANGUAGES[ext] ?? (kind === "doc" ? "Document" : ext ? ext.toUpperCase() : "File");
}

export function sizeLabel(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  return `${(bytes / 1_000_000).toFixed(1)} MB`;
}

/** What a ready card says under the pointer or the focus: every kind opens beside the session. */
export const OPENS_ON_THE_RIGHT = "Open on the right";

/** The name split at its extension, so a long stem can ellipsize and the extension never does. */
export function splitName(name: string): [stem: string, ext: string] {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""];
}

/** The turn row shows these first: the files the reply named, then the ranked rest. The server has
 *  already ranked by kind and size (`rankDeliverables`); `named` ones lead without changing the rest. */
export function madeRowOrder(files: readonly TurnDeliverable[]): TurnDeliverable[] {
  return [...files.filter((f) => f.named), ...files.filter((f) => !f.named)];
}

/** One cell of the turn's shelf: the 72px square with a hair of air each side, and the gap between
 *  cells (`--sp-1-5`). Kept beside the rules in file-cards.css that draw them. */
const SHELF_CELL_PX = 76;
const SHELF_GAP_PX = 6;
/** Before the row is measured: eight across, the shelf as drawn under a turn's column. */
export const MADE_SHOWN = 8;

/** How many shelf cells fit on one row `width` wide. */
export function shelfCols(width: number): number {
  return width > 0 ? Math.max(2, Math.floor((width + SHELF_GAP_PX) / (SHELF_CELL_PX + SHELF_GAP_PX))) : MADE_SHOWN;
}

/** How many of `count` files take a row of `cols` cells. When there are more files than cells,
 *  `+N` takes the last one. */
export function shelfShown(cols: number, count: number): number {
  return count <= cols ? count : cols - 1;
}

/** A reply's named files split into the two shapes they are drawn in: the pictures as one strip, and
 *  every other file as a row of ONE card, in the order the reply named them. A path named twice is one
 *  file and takes one place, its first. `pictured` says whether a file is drawn as its picture. */
export function groupReplyFiles(paths: readonly string[], pictured: (path: string) => boolean): { pictures: string[]; rows: string[] } {
  const pictures: string[] = [];
  const rows: string[] = [];
  for (const path of new Set(paths)) (pictured(path) ? pictures : rows).push(path);
  return { pictures, rows };
}
