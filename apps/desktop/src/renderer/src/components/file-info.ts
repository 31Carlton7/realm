import { basenameOf, extOf, mediaKindFor, mimeForPath } from "@realm/contracts";
import { tildePath } from "../panes/documents/home-model";
import { LANGUAGES } from "./file-card/file-card-model";

/** What Get info says about a file: every fact main's stat gave, and the pixels where the file has them. */
export type FileFacts = { size: number; mtimeMs: number; birthtimeMs: number | null };
export type Pixels = { w: number; h: number };

/** Formats whose names are not their extension, beside the languages the file cards already name. */
const FORMATS: Record<string, string> = {
  jpg: "JPEG", jpeg: "JPEG", tif: "TIFF", tiff: "TIFF", mp4: "MPEG-4", m4v: "MPEG-4", m4a: "MPEG-4", mov: "QuickTime", markdown: "Markdown",
};
const DOCUMENTS = new Set(["pdf", "md", "markdown", "html", "htm", "docx"]);
const SHEETS = new Set(["csv", "tsv", "xls", "xlsx", "numbers"]);

/** "PNG image", "MPEG-4 video", "PDF document", "Markdown document": the file's type in words, as the
 *  Finder's Kind says it. */
export function typeLabel(path: string): string {
  const ext = extOf(basenameOf(path));
  if (!ext) return "File";
  const name = FORMATS[ext] ?? LANGUAGES[ext] ?? ext.toUpperCase();
  const media = mediaKindFor(mimeForPath(path));
  if (media) return `${name} ${media}`;
  if (ext === "ipynb") return name;
  if (DOCUMENTS.has(ext)) return `${name} document`;
  if (SHEETS.has(ext)) return `${name} spreadsheet`;
  return `${name} file`;
}

/** Whether the file has pixels to count: a picture or a video, which the page can decode itself. */
export const hasPixels = (path: string): boolean => {
  const kind = mediaKindFor(mimeForPath(path));
  return kind === "image" || kind === "video";
};

/** Bytes in decimal units, as the Finder counts them: "512 bytes", "12 KB", "1.4 MB", "2.05 GB". */
export function formatSize(bytes: number, locale?: string): string {
  if (bytes === 1) return "1 byte";
  if (bytes < 1000) return `${bytes.toLocaleString(locale)} bytes`;
  const units = ["KB", "MB", "GB", "TB"];
  let n = bytes / 1000, i = 0;
  while (n >= 1000 && i < units.length - 1) { n /= 1000; i += 1; }
  return `${n.toLocaleString(locale, { maximumFractionDigits: Math.min(i, 2) })} ${units[i]}`;
}

/** A date in the person's own locale, with the time. */
export const formatDate = (ms: number, locale?: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(ms);

/** The folder the file is in, `~`-shortened. */
export const folderOf = (path: string): string => tildePath(path.slice(0, Math.max(1, path.lastIndexOf("/"))));
