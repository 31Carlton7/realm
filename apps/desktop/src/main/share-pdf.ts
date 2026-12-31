import { createHash } from "node:crypto";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, ShareMenu } from "electron";
import { paperFor, printPage } from "./print-pdf";

/**
 * Share from a session's title menu: the chat as a PDF, handed to the Mac's share sheet.
 *
 * The renderer builds the page (the shared page's print form: no script, light on white) and main
 * only prints it, with the faces the PDF export sets text in, through `printPage`'s shut window. The
 * file is written to one folder of Realm's under the system temp folder, never anywhere a payload
 * names, and that folder is emptied at launch. Nothing is uploaded. Where there is no share sheet
 * (Linux, Windows) the same PDF is saved where the person says.
 */

/** Past this the page is not a chat Realm built. Pictures are capped at 12 MB by the page itself. */
export const SHARE_PAGE_MAX_CHARS = 64 * 1024 * 1024;

/** This Realm's share folder: one per user-data folder, so a live check's app never empties the
 *  folder of the Realm the person is using while a share may still be reading from it. */
export function shareFolder(userData: string, tmp = tmpdir()): string {
  return join(tmp, `realm-share-${createHash("sha256").update(userData).digest("hex").slice(0, 10)}`);
}

/** A file name from a chat's title: no folder separators, nothing a Finder or a share target refuses,
 *  no leading dot, at most 80 characters (a file name holds 255 bytes and one can take three), and "Session" when nothing is left. */
export function shareFileName(title: string): string {
  const cleaned = title.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().replace(/^\.+/, "").trim();
  return `${cleaned.slice(0, 80).trim() || "Session"}.pdf`;
}

/** The path the PDF is written to, or null when the name would land anywhere but in `folder`. */
export function sharePath(folder: string, title: string): string | null {
  const path = resolve(folder, shareFileName(title));
  return dirname(path) === resolve(folder) ? path : null;
}

export type SharePdfResult = { ok: true; path: string; via: "menu" | "saved" } | { ok: false; reason: string } | null;

type Deps = {
  folder: string;
  platform: string;
  /** The page as PDF bytes: `printPage` with the faces put in. */
  print: (html: string) => Promise<Buffer>;
  /** The share sheet on the file, at window coordinates. */
  shareMenu: (path: string, win: BrowserWindow | undefined, at: { x: number; y: number } | undefined) => void;
  /** Where to save it when there is no share sheet; null when the person cancelled. */
  askWhere: (win: BrowserWindow | undefined, name: string) => Promise<string | null>;
};

/** The handler's body, apart from IPC, for tests. */
export async function sharePdf(d: Deps, input: { name: unknown; html: unknown; at?: unknown; zoom: number; win?: BrowserWindow }): Promise<SharePdfResult> {
  const { name, html } = input;
  if (typeof name !== "string" || typeof html !== "string" || html.length > SHARE_PAGE_MAX_CHARS) return null;
  const path = sharePath(d.folder, name);
  if (!path) return null;
  try {
    const pdf = await d.print(html);
    if (d.platform !== "darwin") {
      const where = await d.askWhere(input.win, shareFileName(name));
      if (!where) return null;
      await writeFile(where, pdf);
      return { ok: true, path: where, via: "saved" };
    }
    await mkdir(d.folder, { recursive: true });
    await writeFile(path, pdf);
    const point = input.at && typeof input.at === "object" ? input.at as { x?: unknown; y?: unknown } : {};
    const at = typeof point.x === "number" && typeof point.y === "number"
      ? { x: Math.round(point.x * input.zoom), y: Math.round(point.y * input.zoom) } : undefined;
    d.shareMenu(path, input.win, at);
    return { ok: true, path, via: "menu" };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}

/** Renderer → main: `session:share-pdf`. The share folder is emptied here, once, at launch. */
export function registerSharePdf(): void {
  const folder = shareFolder(app.getPath("userData"));
  void rm(folder, { recursive: true, force: true });
  const deps: Deps = {
    folder,
    platform: process.platform,
    print: async (html) => {
      const { FACES } = await import("./print-document");
      return printPage(withFaces(html, FACES), paperFor(app.getLocaleCountryCode()));
    },
    shareMenu: (path, win, at) => new ShareMenu({ filePaths: [path] }).popup({ ...(win ? { window: win } : {}), ...(at ?? {}) }),
    askWhere: async (win, name) => {
      const ask = { defaultPath: join(app.getPath("downloads"), name), filters: [{ name: "PDF", extensions: ["pdf"] }] };
      const where = await (win ? dialog.showSaveDialog(win, ask) : dialog.showSaveDialog(ask));
      return where.canceled || !where.filePath ? null : where.filePath;
    },
  };
  ipcMain.handle("session:share-pdf", (e, name: unknown, html: unknown, at?: unknown) =>
    sharePdf(deps, { name, html, at, zoom: e.sender.getZoomFactor(), win: BrowserWindow.fromWebContents(e.sender) ?? undefined }));
}

/** The page with the PDF export's faces in its head, as data, which its CSP allows. */
export function withFaces(html: string, faces: string): string {
  const at = html.indexOf("</head>");
  return at === -1 ? html : `${html.slice(0, at)}<style>${faces}</style>${html.slice(at)}`;
}
