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

const LANGUAGES: Record<string, string> = {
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

/** Where the right pane opens it, in the words of the card's hover title. */
export function opensIn(kind: CardKind): string {
  return kind === "html" ? "Open in the browser pane" : "Open in the right pane";
}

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

/** The part of the row that is "support" in a big build: the 40-file build folds its code files. */
export const MADE_SHOWN = 3;
