import { Icon } from "@realm/ui";
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react";
import { basenameOf, isDirectoryMime, isImageMime, isOpenablePath, isPlayablePath, isVideoMime } from "@realm/contracts";
import { FileMark } from "../../components/file-icon";
import { textViewFor } from "../../components/viewer/ViewerText";
import { useThumbnail } from "../../components/use-thumbnail";
import { useOpenViewer } from "../../components/viewer/open";
import { squirclePath } from "../machine/squircle-path";
import { useMediaFiles } from "./media/use-media";

/** The extension, as the badge shows it: "pdf", "png". Empty for a file that has none. */
const extOf = (path: string): string => {
  const base = basenameOf(path);
  const dot = base.lastIndexOf(".");
  return dot > 0 ? base.slice(dot + 1).toLowerCase().slice(0, 4) : "";
};

/** A name cut in its middle, so its end and the extension with it stay in view: a square holds two
 *  short lines, and "Screenshot 2026-12-21 at…" says nothing a dozen screenshots don't all say. */
export function middleClip(name: string, max: number): string {
  if (name.length <= max) return name;
  const dot = name.lastIndexOf(".");
  const half = Math.floor((max - 1) / 2);
  // An extension that leaves no room for a letter before the cut is cut like the rest of the name.
  const ext = dot > 0 && name.length - dot <= max - 2 ? name.length - dot : 0;
  const tail = Math.max(ext, half);
  return `${name.slice(0, max - 1 - tail)}…${name.slice(-tail)}`;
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
 * the tile's own box: the size lives in the stylesheet (`--attach-tile`, one size in the prompter and
 * in a message) and the path needs it in pixels. Read once, on mount — a tile never changes size, so
 * there is nothing here to keep watching.
 */
function useSquircleWell(): { ref: React.RefObject<HTMLSpanElement | null>; clip: string | undefined } {
  const ref = useRef<HTMLSpanElement>(null);
  const [clip, setClip] = useState<string | undefined>(undefined);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The layout box, not the drawn one: a square mounts mid-arrival at a smaller scale, and a path
    // cut to that would clip it for good.
    const { offsetWidth: width, offsetHeight: height } = el;
    if (width <= 0 || height <= 0) return; // not laid out yet; the fallback corner still reads
    const corner = parseFloat(getComputedStyle(el).getPropertyValue("--r-md"));
    const d = squirclePath(width, height, corner || 0);
    setClip(d ? `path("${d}")` : undefined);
  }, []);
  return { ref, clip };
}

/** The most of a name a square shows: two lines of the micro rung across its width. */
const SQUARE_NAME_MAX = 18;

/**
 * The prompter's square, the queued message's and the sent message's open the same file viewer. A thumbnail that never arrives leaves the file's mark and name in place, and viewer
 * navigation uses the same attachment row.
 */
export function AttachmentTile({ path, mime, name, detail, disposition, onRemove, siblings, preview = true }: {
  path: string; mime: string;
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
  /** False while the square is off the row behind "+N": its picture is not asked for until it shows. */
  preview?: boolean;
}) {
  const label = name ?? basenameOf(path);
  // A folder is a folder before it is anything else. Asked of the MIME rather than the path because
  // only main can tell (it stats; the renderer would be guessing from a name), and because a folder
  // named `photos.png` must not be drawn as the picture it is not.
  const directory = isDirectoryMime(mime);
  const picture = isImageMime(mime) || isVideoMime(mime);
  /* No picture of a folder or of a text file: QuickLook's render of a page of source at this size is a
     dark smudge, where the file's own mark says what it is, and each of those renders is a child
     process. */
  const source = directory ? null : textViewFor(path);
  // The shared cache, not a private one: this same file is a tile in the composer, a tile in the
  // message it was sent with, and a tile in the Library, and three copies of the cache would send
  // main after the same picture three times.
  const thumb = useThumbnail(directory || source !== null ? null : path, "tile", preview);
  /* A picture already in the cache is drawn on the first frame; one that arrives later fades in over
     the mark that held its place. */
  const arrived = useRef(thumb);
  const fresh = thumb !== null && thumb !== arrived.current;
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
  const title = detail ? `${label} — ${detail}` : label;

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

  /* The picture fills the square. A page of a document wears its type, which the picture alone does
     not say; a file with no picture is its mark and its name, cut in the middle so the extension
     stays. The name of a picture is the tooltip's. */
  const face = (
    <span className="attach-art" ref={well.ref} style={well.clip ? { ["--attach-clip" as string]: well.clip } : undefined}>
      {thumb ? (
        <>
          {/* alt="" on purpose: the file is named once, by the open control's label. */}
          <img className="attach-thumb" src={thumb} alt="" draggable={false} data-fresh={fresh || undefined} />
          {isVideoMime(mime) && <span className="attach-play"><Icon name="play" size={12} /></span>}
          {!picture && ext && <span className="attach-ext">{ext}</span>}
        </>
      ) : (
        <span className="attach-face">
          <FileMark path={path} folder={directory} type={isImageMime(mime) ? "image" : undefined} size={24} className="attach-glyph" />
          <span className="attach-name" aria-hidden="true">{middleClip(label, SQUARE_NAME_MAX)}</span>
        </span>
      )}
    </span>
  );

  return (
    <span className="attach-tile" data-path={path} data-disposition={disposition} data-image={thumb ? "" : undefined} data-media={file ? "" : undefined}>
      {/* Open and Remove are SIBLINGS, never nested. A button inside a button is invalid, and the
          alternative — one click handler untangling its own target — is the version that eventually
          removes a file the user meant to look at. Being separate elements is the whole guarantee. */}
      {canOpen
        ? <button ref={opener} type="button" className="attach-open" aria-label={`Open ${label}`} aria-description={detail} title={title} onClick={open}>{face}</button>
        : <span className="attach-open" role="img" aria-label={label} aria-description={detail} title={title}>{face}</span>}
      {onRemove && (
        <button type="button" className="attach-remove" aria-label={`Remove ${label}`} title={`Remove ${label}`} onClick={onRemove}>
          <Icon name="close" size={12} />
        </button>
      )}
    </span>
  );
}

/**
 * How many of a row's squares its one line holds, the last place going to "+N" when they do not all
 * fit. Null until the row is measured, and while it is, no square asks for its picture: the first
 * layout pass decides which squares are behind "+N", and one of those must not send main after a
 * thumbnail nobody can see. The prompter and a queued message measure their rows the same way.
 */
export function useOneRow(row: RefObject<HTMLUListElement | null>, more: RefObject<HTMLLIElement | null>,
  files: readonly unknown[], expanded: boolean): { visible: number; hidden: number } {
  const [shown, setShown] = useState<number | null>(null);
  useLayoutEffect(() => {
    const list = row.current;
    const disclosure = more.current;
    if (!list || !disclosure || typeof ResizeObserver === "undefined") return;
    const items = [...list.children].filter((item) => item !== disclosure && !item.hasAttribute("data-leaving"));
    const measure = () => {
      const { columnGap, paddingLeft, paddingRight } = getComputedStyle(list);
      const gap = parseFloat(columnGap) || 0;
      const available = list.clientWidth - (parseFloat(paddingLeft) || 0) - (parseFloat(paddingRight) || 0);
      if (available <= 0) return;
      const widths = items.map((item) => item.getBoundingClientRect().width);
      if (widths.reduce((sum, width) => sum + width, 0) + gap * (items.length - 1) <= available) {
        setShown(items.length);
        return;
      }
      let used = disclosure.getBoundingClientRect().width;
      const firstHidden = widths.findIndex((width) => {
        used += width + gap;
        return used > available;
      });
      setShown(firstHidden === -1 ? items.length : firstHidden);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    observer.observe(disclosure);
    for (const item of items) observer.observe(item);
    measure();
    return () => observer.disconnect();
  }, [row, more, files]);
  const measured = shown ?? (typeof ResizeObserver === "undefined" ? files.length : 0);
  return { visible: expanded ? files.length : measured, hidden: Math.max(0, files.length - measured) };
}

/** "+N", one more square at the row's end, so the row ends on the shape it is made of; opened, it
 *  reads Show less. */
export function MoreSquare({ more, hidden, expanded, onToggle }: {
  more: RefObject<HTMLLIElement | null>; hidden: number; expanded: boolean; onToggle: () => void;
}) {
  return (
    <li ref={more} className="attachment-disclosure" data-overflow={hidden === 0 || undefined}>
      <button type="button" className="attachment-more" aria-expanded={expanded}
        aria-label={expanded ? "Show fewer attachments" : `Show ${hidden} more attachments`} onClick={onToggle}>
        {expanded ? "Show less" : `+${hidden}`}
      </button>
    </li>
  );
}
