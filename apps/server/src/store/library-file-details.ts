import { execFile } from "node:child_process";
import { lstat, readFile } from "node:fs/promises";
import { extname, isAbsolute } from "node:path";
import { promisify } from "node:util";
import { artifactTypeOf, isSecretPath, progressSidecarPath, type LibraryFileDetails } from "@realm/contracts";
import Papa from "papaparse";
import { parse, type DefaultTreeAdapterTypes } from "parse5";
import type { Db } from "../db/database";
import { guideScore, readGuideProgress } from "../documents/guide-progress";
import { PDF_MAX_BYTES, TEXT_MAX_BYTES } from "../documents/text-extract";

const run = promisify(execFile);
const toolOptions = { timeout: 5_000, maxBuffer: 16_384 };
type Detail = NonNullable<LibraryFileDetails["detail"]>;

function guideCount(html: string): Detail | null {
  let questions = 0, cards = 0;
  function visit(node: DefaultTreeAdapterTypes.Node, inQuiz = false, inCards = false) {
    const classes = ("attrs" in node ? node.attrs.find((a) => a.name === "class")?.value : "")?.split(/\s+/) ?? [];
    if (inQuiz && classes.includes("rg-question")) questions++;
    if (inCards && classes.includes("rg-card")) cards++;
    if ("childNodes" in node) {
      for (const child of node.childNodes) visit(child, inQuiz || classes.includes("rg-quiz"), inCards || classes.includes("rg-flashcards"));
    }
  }
  visit(parse(html));
  if (questions > 0) return { kind: "questions", count: questions };
  if (cards > 0) return { kind: "cards", count: cards };
  return null;
}

async function fileDetail(path: string, ext: string, size: number, videoBin?: string): Promise<Detail | null> {
  if (ext === "pdf" && size <= PDF_MAX_BYTES) {
    const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
    const task = pdfjs.getDocument({ data: new Uint8Array(await readFile(path)), verbosity: 0 });
    try { return { kind: "pages", count: (await task.promise).numPages }; }
    finally { await task.destroy(); }
  }
  const type = artifactTypeOf(ext);
  if (type === "image" && process.platform === "darwin") {
    const { stdout } = await run("/usr/bin/sips", ["-g", "pixelWidth", "-g", "pixelHeight", path], toolOptions);
    const width = Number(stdout.match(/\n\s+pixelWidth: (\d+)/)?.[1]);
    const height = Number(stdout.match(/\n\s+pixelHeight: (\d+)/)?.[1]);
    return width > 0 && height > 0 ? { kind: "pixels", width, height } : null;
  }
  if (type === "video" && process.platform === "darwin") {
    const { stdout } = videoBin ? await run(videoBin, [path], toolOptions)
      : await run("/usr/bin/mdls", ["-raw", "-name", "kMDItemDurationSeconds", path], toolOptions);
    const duration = Number.parseFloat(stdout);
    return Number.isFinite(duration) && duration > 0 ? { kind: "duration", seconds: Math.round(duration) } : null;
  }
  if (size > TEXT_MAX_BYTES) return null;
  if (ext === "csv" || ext === "tsv") {
    const csv = Papa.parse(await readFile(path, "utf8"), { delimiter: ext === "tsv" ? "\t" : ",", skipEmptyLines: "greedy" });
    return csv.errors.length === 0 ? { kind: "rows", count: csv.data.length } : null;
  }
  if (isGuide(path)) return guideCount(await readFile(path, "utf8"));
  return null;
}

const extension = (path: string) => extname(path).slice(1).toLowerCase();

function isGuide(path: string): boolean {
  const ext = extension(path);
  return (ext === "html" || ext === "htm") && (path.includes("/guides/") || path.toLowerCase().endsWith(".guide.html"));
}

type Stored = { size: number; mtime: number; detail: string | null; progress: number | null; progress_mtime: number | null; progress_size: number | null };

async function regularFile(path: string) {
  const entry = await lstat(path).catch(() => null);
  return entry?.isFile() ? entry : null;
}

/**
 * Each file's size, mtime and detail (pages, pixels, rows…), kept current for the Library.
 *
 * Two queues. A path a writer hands over (`enqueue`) is checked first, and a change to it is announced
 * within 300 ms, so a file just written shows its details at once. Opening the Library re-checks every
 * file the profile ever touched (`scan`); that sweep can take minutes on a big home and is announced
 * once, when it ends. Announcing it as it went sent a broadcast every 300 ms for the whole sweep, and
 * each one made every open Documents home browse the Library again (#1214).
 */
export class LibraryFileDetailsIndex {
  private pending = new Set<string>();
  private sweep = new Set<string>();
  private swept = false;
  private working: Promise<void> | null = null;
  private closed = false;
  private notice: ReturnType<typeof setTimeout> | null = null;

  constructor(private db: Db, private onChange: () => void, private videoBin?: string) {}

  enqueue(path: string) {
    if (this.closed || !isAbsolute(path) || isSecretPath(path)) return;
    this.sweep.delete(path);
    this.pending.add(path);
    this.work();
  }

  scan(profileId: string) {
    if (this.closed) return;
    const paths = this.db.prepare(`
      SELECT a.path FROM artifacts a JOIN sessions s ON s.id = a.session_id JOIN spaces sp ON sp.id = s.space_id
        WHERE sp.profile_id = ?
      UNION SELECT path FROM library_files WHERE profile_id = ?
    `).all(profileId, profileId) as { path: string }[];
    for (const { path } of paths) {
      if (isAbsolute(path) && !isSecretPath(path) && !this.pending.has(path)) this.sweep.add(path);
    }
    this.work();
  }

  async idle() { await this.working; }

  async close() {
    this.closed = true;
    this.pending.clear();
    this.sweep.clear();
    if (this.notice) clearTimeout(this.notice);
    await this.idle();
  }

  private work() {
    if (this.working || (this.pending.size === 0 && this.sweep.size === 0)) return;
    // Artifact indexing can run inside the event transaction.
    this.working = new Promise<void>((resolve) => setImmediate(resolve))
      .then(() => this.drain())
      .catch((error: unknown) => console.error("[library] file details:", error))
      .finally(() => { this.working = null; });
  }

  private async drain() {
    while (this.pending.size > 0 || this.sweep.size > 0) {
      const written = this.pending.size > 0;
      const queue = written ? this.pending : this.sweep;
      const batch: string[] = [];
      for (const path of queue) {
        queue.delete(path);
        batch.push(path);
        if (batch.length === 8) break;
      }
      const changed = (await Promise.all(batch.map((path) => this.refresh(path)))).some(Boolean);
      if (this.closed || !changed) continue;
      if (written) this.announce();
      else this.swept = true;
    }
    if (this.swept && !this.closed) {
      this.swept = false;
      this.announce();
    }
  }

  private announce() {
    if (this.notice) return;
    this.notice = setTimeout(() => {
      this.notice = null;
      this.onChange();
    }, 300);
    this.notice.unref();
  }

  private async refresh(path: string): Promise<boolean> {
    const file = await regularFile(path);
    const old = this.db.prepare("SELECT * FROM library_file_details WHERE path = ?").get(path) as Stored | undefined;
    if (!file) {
      if (!old) return false;
      this.db.prepare("DELETE FROM library_file_details WHERE path = ?").run(path);
      return true;
    }
    const sidecar = isGuide(path) ? progressSidecarPath(path) : null;
    const progressFile = sidecar ? await regularFile(sidecar) : null;
    const progressMtime = progressFile?.mtimeMs ?? null;
    const progressSize = progressFile?.size ?? null;
    const sameFile = old?.mtime === file.mtimeMs && old.size === file.size;
    const sameProgress = old?.progress_mtime === progressMtime && old.progress_size === progressSize;
    if (sameFile && sameProgress) return false;

    const detail = sameFile ? old.detail : JSON.stringify(await fileDetail(path, extension(path), file.size, this.videoBin).catch(() => null));
    const progress = sameProgress ? old.progress : progressFile && sidecar
      ? await readGuideProgress(sidecar).then(guideScore).catch(() => null) : null;
    this.db.prepare(`
      INSERT INTO library_file_details (path, size, mtime, detail, progress, progress_mtime, progress_size)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime,
        detail = excluded.detail, progress = excluded.progress, progress_mtime = excluded.progress_mtime,
        progress_size = excluded.progress_size
    `).run(path, file.size, file.mtimeMs, detail, progress, progressMtime, progressSize);
    return true;
  }
}
