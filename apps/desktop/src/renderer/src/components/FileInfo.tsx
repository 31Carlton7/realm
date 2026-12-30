import { Icon } from "@realm/ui";
import { basenameOf } from "@realm/contracts";
import { Fragment, useEffect, useLayoutEffect, useState, type ReactNode, type RefObject } from "react";
import type { MenuItem } from "./Menu";
import { Popover, usePopover } from "./Popover";
import { FileManagerMark } from "./FileManagerMark";
import { revealFile } from "./file-menu";
import { capabilities } from "../platform";
import { folderOf, formatDate, formatSize, hasPixels, sizeIsExact, typeLabel, type FileFacts, type Pixels } from "./file-info";
import { readPixels } from "./file-pixels";

/** How often an open Get info asks the disk again, so a file deleted under it says so. */
const RESTAT_MS = 2000;

/** The row that opens Get info, the same in every ⋯ menu a file's viewer has. */
export const getInfoItem = (onSelect: () => void): MenuItem => ({ label: "Get info", onSelect });

/**
 * Get info: what the Finder's window of the same name says about a file, in a popover hung from the ⋯
 * it was chosen in. The kind in words, the size, the pixels of a picture or a video, the folder with
 * the way to it, and when it was made and last changed. A row the file has no answer for is left out.
 * The file is asked about again while it is up, so one deleted meanwhile keeps what was known and
 * says it is gone. Escape, a press outside and the close put it away, and the keyboard goes back to
 * the ⋯.
 */
export function FileInfo({ path, anchorRef, pixels: known = null, onClose }: {
  path: string;
  anchorRef: RefObject<HTMLElement | null>;
  /** The pixels where the caller has already decoded the picture. */
  pixels?: Pixels | null;
  onClose: () => void;
}) {
  const popover = usePopover({ anchorRef, align: "right", onClose, returnFocusRef: anchorRef, exit: true });
  const { ref, pos, close } = popover;
  const { last, gone } = useLiveFacts(path);
  const pixels = usePixels(path, known);
  const name = basenameOf(path);
  const showIn = `Show in ${capabilities().fileManager}`;
  useLayoutEffect(() => { if (pos) ref.current?.focus({ preventScroll: true }); }, [!!pos]);

  return (
    <Popover state={popover} role="dialog" aria-label={`Info for ${name}`} className="file-info" tabIndex={-1}>
      <div className="file-info-head">
        <h2 className="file-info-name" data-selectable>{name}</h2>
        <button type="button" className="icon-btn" aria-label="Close" title="Close (Esc)" onClick={close}>
          <Icon name="close" size={14} />
        </button>
      </div>
      {gone && <p className="file-info-gone" role="status">No longer on disk. This is what was known.</p>}
      <dl className="file-info-rows">
        <Row label="Kind">{typeLabel(path)}</Row>
        {last && <Row label="Size">{formatSize(last.size)}{!sizeIsExact(last.size) && ` (${last.size.toLocaleString()} bytes)`}</Row>}
        {pixels && <Row label="Dimensions">{pixels.w} × {pixels.h}</Row>}
        <Row label="Where" action={!gone && (
          <button type="button" className="icon-btn" aria-label={showIn} title={showIn} onClick={() => revealFile(path)}>
            <FileManagerMark />
          </button>
        )}>{breakAfterSlashes(folderOf(path))}</Row>
        {last?.birthtimeMs != null && <Row label="Created">{formatDate(last.birthtimeMs)}</Row>}
        {last && <Row label="Modified">{formatDate(last.mtimeMs)}</Row>}
      </dl>
    </Popover>
  );
}

/** A path that wraps after a slash before it breaks inside a folder's name. */
const breakAfterSlashes = (path: string): ReactNode =>
  path.split(/(?<=[/\\])/).map((part, i) => <Fragment key={i}>{i > 0 && <wbr />}{part}</Fragment>);

function Row({ label, action, children }: { label: string; action?: ReactNode; children: ReactNode }) {
  return (
    <div className="file-info-row">
      <dt>{label}</dt>
      <dd><span data-selectable>{children}</span>{action}</dd>
    </div>
  );
}

/** The file's stat, asked now and every couple of seconds while the popover is up. `last` keeps the
 *  newest answer that found the file; `gone` is the disk now saying nothing is there. */
function useLiveFacts(path: string): { last: FileFacts | null; gone: boolean } {
  const [state, setState] = useState<{ last: FileFacts | null; gone: boolean }>({ last: null, gone: false });
  useEffect(() => {
    const stat = window.realm?.files?.stat;
    if (!stat) return;
    let live = true;
    const ask = () => {
      void stat(path).catch(() => null).then((s) => {
        if (!live) return;
        setState((was) => s
          ? { last: { size: s.size, mtimeMs: s.mtimeMs, birthtimeMs: s.birthtimeMs || null }, gone: false }
          : { last: was.last, gone: true });
      });
    };
    ask();
    const id = setInterval(ask, RESTAT_MS);
    return () => { live = false; clearInterval(id); };
  }, [path]);
  return state;
}

/** A picture's or a video's pixels: the caller's, else decoded here. Null for any other file. */
function usePixels(path: string, known: Pixels | null): Pixels | null {
  const [read, setRead] = useState<Pixels | null>(null);
  const counted = hasPixels(path);
  useEffect(() => {
    if (!counted || known) return;
    let live = true;
    void readPixels(path).then((p) => { if (live) setRead(p); });
    return () => { live = false; };
  }, [path, counted, known]);
  return counted ? known ?? read : null;
}
