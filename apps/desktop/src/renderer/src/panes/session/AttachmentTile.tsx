import { Icon } from "@realm/ui";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { basenameOf, formatAttachmentSize, isDirectoryMime, isImageMime, isOpenablePath, isPlayablePath, isVideoMime } from "@realm/contracts";
import { FileMark } from "../../components/file-icon";
import { textViewFor } from "../../components/viewer/ViewerText";
import { useThumbnail } from "../../components/use-thumbnail";
import { useOpenViewer } from "../../components/viewer/open";
import { squirclePath } from "../machine/squircle-path";
import { ChangedFilesGlyph, ComposerCloseGlyph } from "./PrompterGlyphs";
import { useMediaFiles } from "./media/use-media";

/** The extension, as the badge shows it: "pdf", "png". Empty for a file that has none. */
const extOf = (path: string): string => {
  const base = basenameOf(path);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase().slice(0, 4) : "";
};

/** The card's second line: what kind of file, and how big — "TS · 4.2 KB", "Folder". The extension
 *  is the kind because it is what the person would call it; a file with none is just a file. */
function kindOf(path: string, directory: boolean, size: number | undefined): string {
  if (directory) return "Folder";
  const base = basenameOf(path);
  const ext = base.lastIndexOf(".") > 0 ? base.slice(base.lastIndexOf(".") + 1).toUpperCase() : "";
  return [ext || "File", size === undefined ? null : formatAttachmentSize(size)].filter(Boolean).join(" · ");
}

/** Tabular files, which the chip's glyph draws in green. */
const DATA_EXT = /\.(csv|tsv|xlsx?|numbers|parquet)$/i;

/** The 16 ring that stands where a chip's glyph will be: accent on a fill-3 track, starting at twelve. */
function ProgressRing({ progress }: { progress: number }) {
  const r = 8;
  const c = 2 * Math.PI * r;
  return (
    <svg className="attachment-chip-ring" viewBox="0 0 20 20" aria-hidden="true">
      <circle className="track" cx="10" cy="10" r={r} />
      <circle className="bar" cx="10" cy="10" r={r} style={{ strokeDasharray: c.toFixed(2), strokeDashoffset: (c * (1 - progress)).toFixed(2) }} />
    </svg>
  );
}

/**
 * The well's superellipse, as a clip path.
 *
 * The fill and the ring are the paint worklet's, like every other signature corner in the app. What
 * the worklet cannot do is clip the tile's CONTENTS — the thumbnail and the type badge — and under
 * it `border-radius` has to be 0, so `overflow: hidden` clips them to a square. A picture with square
 * corners sitting on a painted superellipse is the one arrangement that looks worse than either
 * shape alone.
 *
 * So the well takes a clip path, for the reason `squircle-path.ts` exists at all. It costs a read of
 * the tile's own box: the size lives in the stylesheet (`--attach-tile`, 44px in the prompter and
 * 56px in a message) and the path needs it in pixels. Read once, on mount — a tile is one of two
 * sizes and never changes between them, so there is nothing here to keep watching.
 */
function useSquircleWell(): { ref: React.RefObject<HTMLSpanElement | null>; clip: string | undefined } {
  const ref = useRef<HTMLSpanElement>(null);
  const [clip, setClip] = useState<string | undefined>(undefined);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return; // not laid out yet; the fallback corner still reads
    const corner = parseFloat(getComputedStyle(el).getPropertyValue("--r-md"));
    const d = squirclePath(box.width, box.height, corner || 0);
    setClip(d ? `path("${d}")` : undefined);
  }, []);
  return { ref, clip };
}

/**
 * The pending chip, compact card and sent tile open the same file viewer. A thumbnail that never
 * arrives leaves the file glyph in place, and viewer navigation uses the same attachment row.
 */
export function AttachmentTile({ path, mime, name, detail, disposition, onRemove, siblings, layout = "square", size, progress }: {
  path: string; mime: string;
  /** 0 to 1 while the file is still arriving: the chip wears a ring and a percentage in place of its glyph. */
  progress?: number;
  /** Pending desktop attachments use chips. The compact composer keeps cards for non-media files. */
  layout?: "square" | "card" | "chip";
  /** The file's size in bytes, for the card's second line. */
  size?: number;
  /** The picker's own name when there is one; otherwise the path's basename. */
  name?: string;
  /** Second line of the tip: size, and this agent's fate for the file. Absent in the transcript,
   *  where the message has been sent and neither is actionable any more. */
  detail?: string;
  /** The composer's per-agent fate for this file; drives the warning tint. */
  disposition?: string;
  onRemove?: () => void;
  /** The row this tile is one of, for the viewer's ← and →. Absent, the file is shown alone. */
  siblings?: readonly { path: string; mime: string; name?: string }[];
}) {
  const label = name ?? basenameOf(path);
  // The shared cache, not a private one: this same file is a tile in the composer, a tile in the
  // message it was sent with, and a tile in the Library, and three copies of the cache would send
  // main after the same picture three times.
  // A folder is a folder before it is anything else. Asked of the MIME rather than the path because
  // only main can tell (it stats; the renderer would be guessing from a name), and because a folder
  // named `photos.png` must not be drawn as the picture it is not.
  const directory = isDirectoryMime(mime);
  // Nothing to preview, and nothing to badge: a folder's extension is either absent or a lie, and
  // asking main for a thumbnail of a directory is a round trip whose only answer is null.
  /* A card is drawn only for a file that is not a picture, and asks main for none: a page of a PDF
     or of source at 32px says less than its mark, and each of those is a QuickLook child process. */
  const picture = isImageMime(mime) || isVideoMime(mime);
  const card = layout === "card" && !picture;
  const chip = layout === "chip";
  const uploading = chip && progress !== undefined && progress < 1;
  /* Nor does a square for a text file: QuickLook's render of a page of source at this size is a dark
     smudge, where the file's own mark says what it is. */
  const source = directory ? null : textViewFor(path);
  const thumb = useThumbnail(directory || card || (chip && !picture) || source !== null ? null : path);
  const ext = directory ? "" : extOf(path);
  const opener = useRef<HTMLButtonElement>(null);
  const openViewer = useOpenViewer();
  /* Only a path the scheme could serve is worth asking main about, which is the same cheap filter the
     transcript applies before it stats anything. A PDF never reaches IPC at all. The answer only
     decides the cursor now — what to draw is the viewer's question, asked when it opens. */
  const candidates = useMemo(() => (!directory && isPlayablePath(path) ? [path] : []), [path, directory]);
  const file = useMediaFiles(candidates)[0] ?? null;
  // Answered from the path, not from `mime`: the prop carries whatever the picker said, while main
  // gates on the extension. Asking the same question both sides ask keeps the affordance honest.
  // Deliberately NOT extended to folders. `openAttachment` would hand a directory to the OS, and on
  // macOS an `.app` is a directory — so a tile that opened folders would run a dragged-in
  // `Calculator.app` on a click. The mime table is the gate precisely to stop that, and a folder
  // tile that shows what it is without offering to launch it is the honest trade.
  const canOpen = isOpenablePath(path);
  const well = useSquircleWell();

  /* The viewer when the app has one — it says what Realm can do with any file, a moved one included
     ("no longer on disk", rather than an empty frame) — and the OS only for a bare render of the tile,
     which has no viewer to open into. Focus comes back to THIS tile on close: in a long transcript the
     top of the document is nowhere near the file just looked at. */
  const open = () => {
    if (!openViewer) { void window.realm?.openAttachment?.(path); return; }
    // Only the siblings the viewer can show: a folder in the row is not a file to step onto.
    const shown = (siblings ?? []).filter((a) => !isDirectoryMime(a.mime) && isOpenablePath(a.path));
    const row = shown.some((a) => a.path === path) ? shown : [{ path, mime, name }];
    openViewer({ files: row.map((a) => ({ path: a.path, mime: a.mime, name: a.name })), index: row.findIndex((a) => a.path === path), opener: opener.current });
  };

  const face = chip ? (
    <>
      {uploading ? <ProgressRing progress={progress} /> : thumb
        ? <span className="attachment-chip-thumb"><img src={thumb} alt="" draggable={false} /></span>
        : <span className="attachment-chip-glyph" data-kind={DATA_EXT.test(path) ? "data" : source && source !== "markdown" ? "code" : mime === "application/pdf" ? "pdf" : undefined}>
          {DATA_EXT.test(path) ? <Icon name="artifact" size={16} />
            : source && source !== "markdown" ? <ChangedFilesGlyph size={16} />
            : source === "markdown" ? <Icon name="note" size={16} />
            : <Icon name={directory ? "folder" : picture ? "image" : mime === "application/pdf" ? "filePdf" : "file"} size={16} />}
        </span>}
      <span className="attachment-chip-name">{label}</span>
      {uploading && <span className="attachment-chip-percent">{Math.round(progress * 100)}%</span>}
    </>
  ) : card ? (
    <>
      <span className="attach-card-mark"><FileMark path={path} folder={directory} size={20} className="attach-glyph" /></span>
      {/* Hidden from a screen reader, which hears the name and the tip's line once, below — the
          same sentence the square gives it. */}
      <span className="attach-card-text" aria-hidden="true">
        <span className="attach-card-name">{label}</span>
        <span className="attach-card-kind">{kindOf(path, directory, size)}</span>
      </span>
      <span className="visually-hidden">{label}{detail ? ` — ${detail}` : ""}</span>
    </>
  ) : (
    <>
      {/* The picture and its badge sit in their own well, which is the element that clips to the
          rounded corners. The tile around it must NOT clip — the tip hangs outside its box. */}
      <span className="attach-art" ref={well.ref} style={well.clip ? { ["--attach-clip" as string]: well.clip } : undefined}>
        {thumb
          // alt="" on purpose: the file is named once, by the visually-hidden span below. An alt
          // here would have a screen reader read it twice.
          ? <img className="attach-thumb" src={thumb} alt="" draggable={false} />
          : directory
            ? <Icon name="folder" size={18} className="attach-glyph" />
            // The file's own mark, as the Library and the prompter's card draw it.
            : <FileMark path={path} type={isImageMime(mime) ? "image" : undefined} size={18} className="attach-glyph" />}
        {ext && <span className="attach-ext">{ext}</span>}
      </span>
      {/* Dropping the visible name must not drop it from the accessibility tree: a tile whose only
          content is a picture and a three-letter badge is unreadable to a screen reader, and this is
          the one place the file is still named for one. */}
      <span className="visually-hidden">{label}{detail ? ` — ${detail}` : ""}</span>
    </>
  );

  if (chip) {
    const title = detail ? `${label} — ${detail}` : label;
    return (
      <span className="attachment-chip" data-uploading={uploading || undefined} data-image={thumb ? "" : undefined} data-media={file ? "" : undefined} data-disposition={disposition}>
        {canOpen
          ? <button ref={opener} type="button" className="attachment-chip-file" aria-label={`Open ${label}`} title={title} onClick={open}>{face}</button>
          : <span className="attachment-chip-file" title={title}>{face}</span>}
        {onRemove && (
          <button type="button" className="attachment-chip-remove" aria-label={`Remove ${label}`} onClick={onRemove}>
            <ComposerCloseGlyph />
          </button>
        )}
      </span>
    );
  }

  return (
    <span className="attach-tile" data-layout={card ? "card" : undefined} data-folder={card && directory ? "" : undefined}
      data-disposition={disposition} data-image={thumb ? "" : undefined} data-media={file ? "" : undefined}>
      {/* Open and Remove are SIBLINGS, never nested. A button inside a button is invalid, and the
          alternative — one click handler untangling its own target — is the version that eventually
          removes a file the user meant to look at. Being separate elements is the whole guarantee. */}
      {canOpen
        ? <button ref={opener} type="button" className="attach-open" aria-label={`Open ${label}`} onClick={open}>{face}</button>
        : <span className="attach-open">{face}</span>}
      {/* The tip is a real element rather than a `title`: the OS tooltip waits a second, arrives
          under the pointer and cannot show more than one line. `aria-hidden` because the name above
          is already in the tree — a screen reader must not hear the file twice. */}
      <span className="attach-tip" aria-hidden="true">
        <span className="attach-tip-name">{label}</span>
        {detail && <span className="attach-tip-detail">{detail}</span>}
      </span>
      {onRemove && (
        <button type="button" className="attach-remove" aria-label={`Remove ${label}`} onClick={onRemove}>
          <Icon name="close" size={12} />
        </button>
      )}
    </span>
  );
}
