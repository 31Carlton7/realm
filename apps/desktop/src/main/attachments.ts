import { homedir } from "node:os";
import { basename, isAbsolute, join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { nativeImage } from "electron";
import { DIRECTORY_MIME, expandHome, isImageMime, isOpenablePath, mimeForPath, resolveFileTarget } from "@realm/contracts";
import { prefixedAttachmentName, safeAttachmentName, sweepTempAttachments, TEMP_ATTACHMENT_TTL_MS, tempAttachmentDir, tempUploadDir } from "@realm/contracts/src/temp-attachments";

/** What the picker and the paste path hand the renderer. `size` is here so the prompter can refuse a
 *  file over MAX_ATTACHMENT_BYTES before it is ever attached; only `path` and `mime` go on the wire. */
export type PickedFile = { path: string; mime: string; name: string; size: number };

// Where a pasted file goes, its name and its sweep are shared with realm-server, which writes a file
// sent from Realm Mobile the same way.
export { safeAttachmentName, sweepTempAttachments, TEMP_ATTACHMENT_TTL_MS, tempAttachmentDir };

/** The launch sweep: pasted files, and parts of videos a phone stopped sending, which nothing else
 *  sweeps until that phone starts another. */
export async function sweepTempFilesAtLaunch(home: string): Promise<void> {
  await sweepTempAttachments(tempAttachmentDir(home));
  await sweepTempAttachments(tempUploadDir(home));
}

/** Write a pasted file into the temp directory and describe it the way the picker does. */
export async function saveTempAttachment(home: string, name: string, mime: string, bytes: Uint8Array): Promise<PickedFile> {
  const dir = tempAttachmentDir(home);
  await mkdir(dir, { recursive: true });
  void sweepTempAttachments(dir).catch(() => {});
  const safe = safeAttachmentName(name);
  const path = join(dir, prefixedAttachmentName(safe));
  await writeFile(path, bytes);
  // The browser already knows a clipboard item's type; fall back to the extension only when it does not.
  return { path, mime: mime || mimeForPath(safe), name: safe, size: bytes.byteLength };
}

/** Icon assets never render past 20px in the UI (`SpaceIcon.tsx`), so anything beyond a few times that,
 *  at retina scale, is wasted bytes sitting in the icon_assets table forever. */
const ICON_COMPRESS_THRESHOLD_BYTES = 10 * 1024;
const ICON_MAX_DIM = 128;

/** Downscale a raster icon upload once it clears `ICON_COMPRESS_THRESHOLD_BYTES`. SVGs are vector and
 *  already tiny, so they're left alone. Re-encodes through `nativeImage` rather than pulling in an
 *  image library — the same approach `attachment-thumbnail` already uses in `index.ts`. Falls back to
 *  the original file whenever the re-encode can't beat it (a failed decode, or a file that was already
 *  small for its dimensions), so the caller never has to know compression was attempted. */
export async function compressIconIfNeeded(home: string, file: PickedFile): Promise<PickedFile> {
  if (file.size <= ICON_COMPRESS_THRESHOLD_BYTES || !isImageMime(file.mime) || file.mime === "image/svg+xml") return file;
  const img = nativeImage.createFromPath(file.path);
  if (img.isEmpty()) return file;
  const { width, height } = img.getSize();
  const scale = Math.min(1, ICON_MAX_DIM / Math.max(width, height, 1));
  const resized = scale < 1 ? img.resize({ width: Math.round(width * scale), height: Math.round(height * scale) }) : img;
  const jpeg = file.mime === "image/jpeg";
  const buf = jpeg ? resized.toJPEG(80) : resized.toPNG();
  if (buf.byteLength === 0 || buf.byteLength >= file.size) return file;

  const dir = tempAttachmentDir(home);
  await mkdir(dir, { recursive: true });
  void sweepTempAttachments(dir).catch(() => {});
  const mime = jpeg ? "image/jpeg" : "image/png";
  const path = join(dir, prefixedAttachmentName(`icon.${jpeg ? "jpg" : "png"}`));
  await writeFile(path, buf);
  return { path, mime, name: file.name, size: buf.byteLength };
}

/**
 * How long QuickLook gets to render one thumbnail.
 *
 * This is load-bearing, not belt-and-braces: handed a file no generator claims, `qlmanage` does not
 * fail — it waits, indefinitely. Three seconds is several times what a cold render of a real PDF
 * costs (~0.5s measured) and short enough that a file nobody can preview does not hold a process for
 * the length of a conversation. The caller degrades to the file glyph on expiry and caches that, so
 * the ceiling is paid at most once per path.
 */
export const QUICKLOOK_TIMEOUT_MS = 3_000;

/**
 * A rendered preview of any file macOS can preview — the first page of a PDF, a frame of a movie, a
 * slide of a Keynote — as a PNG data URL, or `null` when there is nothing to show.
 *
 * `nativeImage` decodes image formats and nothing else, which left every non-image attachment
 * showing the same generic glyph. QuickLook is the same machinery Finder's icons and the space bar
 * use, so what the tile shows is what the user already recognises the file by.
 *
 * `qlmanage` writes `<basename>.png` into an output DIRECTORY it does not let you name, so each call
 * gets a scratch directory of its own — two thumbnails of two different `report.pdf`s must not race
 * for one filename. The directory is removed on every path out, including failure.
 */
export async function quickLookThumbnail(home: string, path: string, sizePx: number): Promise<string | null> {
  if (process.platform !== "darwin") return null; // qlmanage is macOS's; elsewhere the glyph stands
  // A path that has since moved is the single commonest miss, and `qlmanage` answers it by hanging
  // rather than by failing — so it never gets asked. One stat is far cheaper than one timeout.
  try { if (!(await stat(path)).isFile()) return null; } catch { return null; }
  const dir = join(home, "tmp", "thumbs", randomBytes(8).toString("hex"));
  try {
    await mkdir(dir, { recursive: true });
    await new Promise<void>((resolve, reject) => {
      // execFile, never a shell: `path` is user data and a filename with a space, a quote or a `;`
      // in it is ordinary, not an attack — but through a shell it would be both.
      execFile("/usr/bin/qlmanage", ["-t", "-s", String(sizePx), "-o", dir, path],
        { timeout: QUICKLOOK_TIMEOUT_MS }, (err) => (err ? reject(err) : resolve()));
    });
    // qlmanage reports success on stdout even when it produced nothing (a type with no generator),
    // so the directory listing — not the exit code — is what says whether there is a thumbnail.
    const [name] = (await readdir(dir)).filter((n) => n.endsWith(".png"));
    if (!name) return null;
    const png = await readFile(join(dir, name));
    return png.byteLength === 0 ? null : `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return null; // an unpreviewable file is not an error the prompter should hear about
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

/** Where a square cell shows a picture from: its middle, or its top (the session's Documents tiles,
 *  `object-position: top`). The cut has to keep the part the cell shows. */
export type ThumbnailCrop = "centre" | "top";

/** The named thumbnail sizes the renderer may ask for. Names rather than a pixel count, so a page
 *  cannot ask for a poster per tile. */
export type ThumbnailSize = "tile" | "shelf" | "card" | "card-top";

/** A mark beside a name. */
const THUMB_PX = 96;
/** A turn's shelf: a 72px square on a 2× display. The 96px mark smears there. */
const SHELF_PX = 144;
/** The Library's card: a picture that fills a ~200px-wide preview on a 2× display. */
const CARD_PX = 400;

/** The pixel size and crop behind each named size; anything unknown is a tile. */
export function thumbnailSize(size: unknown): { px: number; crop: ThumbnailCrop } {
  if (size === "shelf") return { px: SHELF_PX, crop: "centre" };
  if (size === "card") return { px: CARD_PX, crop: "centre" };
  if (size === "card-top") return { px: CARD_PX, crop: "top" };
  return { px: THUMB_PX, crop: "centre" };
}

/** No thumbnail is longer than twice its short side. Scaled by its short side alone, a 1440x20000
 *  full-page capture made a 400x5556 card, and the renderer keeps every picture it is sent. */
const MAX_THUMB_ASPECT = 2;

type Rect = { x: number; y: number; width: number; height: number };

/**
 * How a picture becomes a thumbnail that covers a `sizePx` cell: the part of it to keep, and the
 * scale to mint that part at, so its SHORT side is `sizePx`. Scaled by its height, a phone screenshot
 * came back 66px wide and was blown up to fill a 144px square. Either answer may be null: a picture
 * within 2:1 is kept whole, and one already no bigger than the cell is never scaled up.
 */
export function thumbnailCut({ width, height }: { width: number; height: number }, sizePx: number, crop: ThumbnailCrop):
  { area: Rect | null; resize: { width: number } | { height: number } | null } {
  let area: Rect | null = null;
  if (height > width * MAX_THUMB_ASPECT) {
    const h = width * MAX_THUMB_ASPECT;
    area = { x: 0, y: crop === "top" ? 0 : Math.floor((height - h) / 2), width, height: h };
  } else if (width > height * MAX_THUMB_ASPECT) {
    const w = height * MAX_THUMB_ASPECT;
    area = { x: Math.floor((width - w) / 2), y: 0, width: w, height };
  }
  const kept = area ?? { width, height };
  if (Math.min(kept.width, kept.height) <= sizePx) return { area, resize: null };
  return { area, resize: kept.width < kept.height ? { width: sizePx } : { height: sizePx } };
}

/**
 * A picture of a file, at whatever size the caller has room for.
 *
 * Two producers, in cost order. An image is decoded and downscaled in-process, because that is cheap
 * and synchronous — and downscaled on purpose: a 12-megapixel screenshot would otherwise cross the
 * bridge whole, as base64, for a 44px tile. Everything else goes to QuickLook, which is what puts
 * the first page of a PDF (or a Keynote slide, or a movie frame) on the tile instead of the same
 * generic glyph every non-image used to share.
 *
 * `sizePx` is a parameter rather than a constant because the two callers want genuinely different
 * pictures of the same file: a grid tile wants a mark, and a preview wants something a person can
 * read a PDF's first page from. One function so the two can never disagree about WHICH producer a
 * given file goes to — a tile drawing a decoded PNG while the preview beside it drew a QuickLook
 * render of the same file would differ in crop and in colour for no reason anybody could name.
 *
 * Either producer answering null is normal, not an error: the caller draws its file glyph, which is
 * also what makes a deleted or moved path degrade quietly.
 */
export async function fileThumbnail(home: string | null, path: unknown, sizePx: number, crop?: ThumbnailCrop): Promise<string | null> {
  try {
    if (typeof path !== "string") return null;
    if (isImageMime(mimeForPath(path))) {
      const img = nativeImage.createFromPath(path);
      // An empty decode is not necessarily "not an image" — an HEIC or an SVG lands here too, and
      // QuickLook renders both — so a failed decode falls through rather than giving up.
      if (!img.isEmpty()) {
        if (crop === undefined) {
          // A preview is read whole, so it is scaled by its height and never cut.
          return (img.getSize().height > sizePx ? img.resize({ height: sizePx }) : img).toDataURL();
        }
        const { area, resize } = thumbnailCut(img.getSize(), sizePx, crop);
        const kept = area ? img.crop(area) : img;
        return (resize ? kept.resize(resize) : kept).toDataURL();
      }
    }
    if (!home) return null; // QuickLook needs a scratch directory, and that lives under home
    // An extension Realm's mime table does not know is one macOS is unlikely to have a generator
    // for either — and `qlmanage` answers "no generator" by hanging until the timeout. Skipping the
    // ask is what keeps previewing a `.bin` from costing three seconds of a stalled child process.
    if (!isOpenablePath(path)) return null;
    return await quickLookThumbnail(home, path, sizePx);
  } catch { return null; }
}

/**
 * What is on disk at `path`, or null when nothing is.
 *
 * The null is the point. A file browser lists rows from an INDEX, and an index records what a session
 * did rather than what survived it — so a preview opened on a row must be able to say "this is no
 * longer here" instead of drawing a save button, a reveal button and an open button that would all
 * fail one after another. `describeFiles` cannot answer it: that one drops what it cannot stat,
 * which is the right shape for a picker and the wrong one for a single named file.
 */
export async function statFile(path: unknown): Promise<{ path: string; size: number; mtimeMs: number } | null> {
  if (typeof path !== "string" || !isAbsolute(path)) return null;
  const resolved = resolve(path);
  try {
    const s = await stat(resolved);
    return s.isFile() ? { path: resolved, size: s.size, mtimeMs: s.mtimeMs } : null;
  } catch { return null; }
}

/**
 * The resolved path of anything that EXISTS — a file or a directory — or null.
 *
 * Deliberately looser than `statFile`, and the difference is the whole point: revealing in the Finder
 * is the one action that works on a directory, and an agent names directories in prose as often as it
 * names files. `statFile`'s `isFile()` is right for a preview (there is no size to print and no copy
 * to save for a folder) and would turn "Reveal in Finder" on a folder into a button that does nothing
 * — which is the failure the media gate already caused for every non-media path.
 *
 * Safe to be loose because `showItemInFolder` neither reads nor runs what it selects. Anything that
 * OPENS a path stays behind `openablePath`'s mime table.
 *
 * The path is taken as an agent writes it in prose, because that is where the transcript's path menu
 * gets it: `~/…` is this account's home, and a relative path (`./out`, `src/main.ts`) is relative to
 * `base` — the session's working directory, which is where the agent that wrote it was standing.
 * Refusing both as "not absolute" is how Reveal in Finder on `~/Realm/school/…` did nothing at all.
 * A relative path with no absolute `base` is still refused: the renderer's cwd is the app bundle, and
 * resolving against it would answer a question nobody asked.
 */
export async function existingPath(path: unknown, base?: unknown, home = homedir()): Promise<string | null> {
  if (typeof path !== "string" || path === "") return null;
  const named = expandHome(path, home);
  const absolute = isAbsolute(named) ? named : typeof base === "string" && isAbsolute(base) ? join(base, named) : null;
  if (absolute !== null) {
    const resolved = resolve(absolute);
    try { await stat(resolved); return resolved; } catch { /* read it as an agent wrote it, below */ }
  }
  /* Then as an agent writes a file it made: a `file://` URL, or an editor's `out.ts:42`. Second, so a
     file whose real name ends in `:42` is still itself; the string as written always wins. */
  const target = resolveFileTarget(path, { cwd: typeof base === "string" && isAbsolute(base) ? base : null, home });
  if (!target || target.path === absolute) return null;
  try { await stat(target.path); return target.path; } catch { return null; }
}

/** Describe files chosen in the native picker. A path that cannot be stat'd is dropped rather than
 *  reported with a made-up size — the prompter's size check would then be checking a fiction. */
export async function describeFiles(paths: readonly string[]): Promise<PickedFile[]> {
  const out: PickedFile[] = [];
  for (const path of paths) {
    try {
      const s = await stat(path);
      // A DIRECTORY is described rather than dropped. It reaches here only by being dragged in — the
      // attach dialog is `openFile`, so it cannot return one — and dropping it silently was how a
      // folder ended up in the prompter wearing a generic document glyph: the renderer was left to
      // guess a mime from the name, and an extensionless folder guesses exactly like an
      // extensionless binary. `size: 0` is the honest answer for a thing whose size is a question
      // about its contents, and it keeps a folder clear of MAX_ATTACHMENT_BYTES.
      if (s.isDirectory()) { out.push({ path, mime: DIRECTORY_MIME, name: basename(path), size: 0 }); continue; }
      if (!s.isFile()) continue;
      out.push({ path, mime: mimeForPath(path), name: basename(path), size: s.size });
    } catch { /* gone between the dialog and here */ }
  }
  return out;
}

/**
 * The absolute path of an attachment Realm may hand to the OS, or null.
 *
 * `media.ts` has `servablePath` for the same question about MEDIA, and the two are deliberately not
 * one function: that gate gets asked about paths harvested from an agent's PROSE, so it admits only
 * the inert formats an `img`/`video`/`audio` element can decode. This one is asked about a file the
 * user themselves picked or dropped, and it admits every document type Realm's mime table knows.
 *
 * The extension is checked twice for the reason `servablePath` documents: before the syscall on the
 * `..`-collapsed string, and again on the fully-resolved real path, so a symlink cannot lend its own
 * extension to something the gate would otherwise refuse.
 */
export async function openablePath(candidate: unknown): Promise<string | null> {
  if (typeof candidate !== "string" || !isAbsolute(candidate)) return null;
  const path = resolve(candidate);
  if (!isOpenablePath(path)) return null;
  try {
    const real = await realpath(path);
    if (!isOpenablePath(real)) return null;
    if (!(await stat(real)).isFile()) return null;
    return path;
  } catch { return null; }
}
