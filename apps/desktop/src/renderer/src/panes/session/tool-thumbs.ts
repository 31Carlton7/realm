import { mediaKindFor, mimeForPath } from "@realm/contracts";
import { readTarget } from "./tool-summary";
import type { ToolBlock } from "./tool-group";

/** What a read's thumbnail is drawn from: a picture or a video's own thumbnail, a PDF's first page,
 *  or the platform's preview of an Office or Keynote file. */
export type ThumbKind = "image" | "video" | "pdf" | "office";
export type ToolThumb = { path: string; kind: ThumbKind };

/** The Office and iWork files the platform's previewer draws a first page of. */
const OFFICE_EXT = new Set(["doc", "docx", "xls", "xlsx", "ppt", "pptx", "pages", "numbers", "key"]);

/** Which files a read shows small. Code, Markdown, text and JSON stay a plain line: an agent reads
 *  dozens of them in a turn, and a picture of each would bury the ledger. */
export function thumbKindOf(path: string): ThumbKind | null {
  const media = mediaKindFor(mimeForPath(path));
  if (media === "image" || media === "video") return media;
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  if (ext === "pdf") return "pdf";
  return OFFICE_EXT.has(ext) ? "office" : null;
}

/** The file a settled, successful read looked at, when it is one worth showing. A failed read, one
 *  still running and a relative path (nothing this window could find) show nothing. */
export function toolThumb(b: ToolBlock): ToolThumb | null {
  if (!b.result || b.result.isError) return null;
  const path = readTarget(b);
  if (!path?.startsWith("/")) return null;
  const kind = thumbKindOf(path);
  return kind ? { path, kind } : null;
}

/** A run's thumbnails in the order its calls read them, a file read twice shown once. */
export function runThumbs(blocks: readonly ToolBlock[]): ToolThumb[] {
  const seen = new Set<string>();
  const out: ToolThumb[] = [];
  for (const b of blocks) {
    const t = toolThumb(b);
    if (t && !seen.has(t.path)) { seen.add(t.path); out.push(t); }
  }
  return out;
}

/** How a run's line counts what it viewed: the pictures and videos it read, apart from its other
 *  reads. A PDF is still a file read. `calls` is how many reads went to them, `files` how many files. */
export function viewedOf(blocks: readonly ToolBlock[]): { images: number; videos: number; calls: number } {
  const images = new Set<string>(), videos = new Set<string>();
  let calls = 0;
  for (const b of blocks) {
    const t = toolThumb(b);
    if (!t || (t.kind !== "image" && t.kind !== "video")) continue;
    calls++;
    (t.kind === "image" ? images : videos).add(t.path);
  }
  return { images: images.size, videos: videos.size, calls };
}
