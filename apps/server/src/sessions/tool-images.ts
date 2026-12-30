import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SaveToolImage } from "@realm/adapters";

export const toolImagesDir = (realmHome: string): string => join(realmHome, "tool-images");

/** What touches the disk, so a test can watch it without deleting anything real. */
export type ToolImageFs = {
  mkdir(dir: string): void;
  write(path: string, data: Buffer): void;
  remove(dir: string): void;
};

const realFs: ToolImageFs = {
  mkdir: (dir) => mkdirSync(dir, { recursive: true }),
  write: (path, data) => writeFileSync(path, data),
  remove: (dir) => rmSync(dir, { recursive: true, force: true }),
};

/** The pictures a phone and the desktop both decode; anything else a tool returns is left unsaved. */
const EXT_BY_MIME: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

/** Ids name folders and files here, so anything but a plain id is refused rather than escaped. */
const SAFE_ID = /^[A-Za-z0-9_-]+$/;

/**
 * The pictures tool results carried — a browser, simulator or computer screenshot — kept as files at
 * `<root>/<session>/<toolUseId>-<n>.<ext>` so the transcript, the desktop's and the phone's, can draw
 * them. Before this they reached the log as the word `[image]` and their bytes were dropped.
 * A session's folder goes when the session does.
 */
export class ToolImages {
  constructor(private root: string, private fs: ToolImageFs = realFs) {}

  dirOf(sessionId: string): string | null {
    return SAFE_ID.test(sessionId) ? join(this.root, sessionId) : null;
  }

  saver(sessionId: string): SaveToolImage {
    return ({ toolUseId, index, mime, data }) => {
      const dir = this.dirOf(sessionId);
      const ext = EXT_BY_MIME[mime];
      if (!dir || !ext || !SAFE_ID.test(toolUseId)) return null;
      const path = join(dir, `${toolUseId}-${index}.${ext}`);
      try {
        this.fs.mkdir(dir);
        this.fs.write(path, Buffer.from(data, "base64"));
        return path;
      } catch (e) {
        console.error(`[tool-images] could not save ${path}: ${e instanceof Error ? e.message : String(e)}`);
        return null;
      }
    };
  }

  forget(sessionId: string): void {
    const dir = this.dirOf(sessionId);
    if (!dir) return;
    try { this.fs.remove(dir); }
    catch (e) { console.error(`[tool-images] could not remove ${dir}: ${e instanceof Error ? e.message : String(e)}`); }
  }
}
