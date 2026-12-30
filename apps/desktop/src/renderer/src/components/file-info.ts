import { basenameOf, extOf, mediaKindFor, mimeForPath } from "@realm/contracts";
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

/** The size's unit and the figure in it, stepped up when rounding would read "1,000 KB". */
function sizeParts(bytes: number): { value: number; digits: number; unit: number; name: string } {
  const units = ["KB", "MB", "GB", "TB"];
  let i = 0;
  const at = (n: number) => { const digits = Math.min(n, 2); return { digits, value: Math.round((bytes / 1000 ** (n + 1)) * 10 ** digits) / 10 ** digits }; };
  while (at(i).value >= 1000 && i < units.length - 1) i += 1;
  return { ...at(i), unit: 1000 ** (i + 1), name: units[i]! };
}

/** Bytes in decimal units, as the Finder counts them: "512 bytes", "12 KB", "1.4 MB", "2.05 GB". */
export function formatSize(bytes: number, locale?: string): string {
  if (bytes === 1) return "1 byte";
  if (bytes < 1000) return `${bytes.toLocaleString(locale)} bytes`;
  const { value, digits, name } = sizeParts(bytes);
  return `${value.toLocaleString(locale, { maximumFractionDigits: digits })} ${name}`;
}

/** Whether `formatSize` said the whole of it: a rounded size has more to tell, in bytes. */
export function sizeIsExact(bytes: number): boolean {
  if (bytes < 1000) return true;
  const { value, unit } = sizeParts(bytes);
  return Math.round(value * unit) === bytes;
}

/** A date in the person's own locale, with the time. */
export const formatDate = (ms: number, locale?: string): string =>
  new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(ms);

const HOMES = /^(?:\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)(?=[\\/]|$)/;

/** The folder the file is in, with the home folder written `~`, for a path of either separator. */
export function folderOf(path: string): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  const folder = path.slice(0, cut <= 0 ? 1 : cut);
  return folder.replace(HOMES, "~");
}
