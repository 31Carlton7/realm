import { createContext, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Picture } from "../../components/file-card/PictureStrip";
import { useDissolve } from "../../components/ScrollFades";
import { useThumbnail } from "../../components/use-thumbnail";
import { useCardPreview } from "../documents/card-preview";
import type { ToolThumb } from "./tool-thumbs";
import { scrollParent } from "./tool-steps-window";

/**
 * Where a read's thumbnail opens its file, beside the session as a reply's picture does. Null where
 * reads show none: the setting is off, the session runs on another computer, or the transcript is
 * drawn with nowhere to open a file.
 */
export const ToolThumbOpen = createContext<((path: string) => void) | null>(null);

const NONE: ReadonlySet<string> = new Set();

/**
 * Whether a line has come within a screen of the transcript's view, once and for good. A screen
 * ahead, so a run's pictures arrive above the reader before it scrolls to them: content that grows
 * out of sight is what the scroller's anchoring holds still, and a strip appearing at the top of
 * the view would push the words under the reader down.
 */
export function useNearView(ref: RefObject<HTMLElement | null>, watch: boolean): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!watch || near || !el) return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) setNear(true); },
      { root: scrollParent(el), rootMargin: "100% 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, watch, near]);
  return near;
}

/**
 * The files a call or a folded run read, small, under its line: the reply's picture strip at the
 * shelf's height, each with its hairline. A file with nothing to draw (gone, unreadable, a kind this
 * Mac has no previewer for) is left out, and with nothing drawn the strip takes no room at all.
 * `ask` holds every request until the line has been near the view; a picture already drawn shows at once.
 */
export function ToolThumbs({ thumbs, ask, onOpen }: { thumbs: readonly ToolThumb[]; ask: boolean; onOpen: (path: string) => void }) {
  const strip = useRef<HTMLDivElement>(null);
  useDissolve(strip, "x");
  const [drawn, setDrawn] = useState(NONE);
  const report = useCallback((path: string, has: boolean) => setDrawn((prev) => {
    if (prev.has(path) === has) return prev;
    const next = new Set(prev);
    if (has) next.add(path); else next.delete(path);
    return next;
  }), []);
  return (
    <div className="fc-strip tool-thumbs" ref={strip} hidden={drawn.size === 0}>
      {thumbs.map((t) => <Thumb key={t.path} thumb={t} ask={ask} onOpen={onOpen} report={report} />)}
    </div>
  );
}

/** A picture's own thumbnail at twice the shelf's height; a video's frame and an Office file's page
 *  from the platform's previewer at the card's size; a PDF's first page from pdf.js, which draws it on
 *  every platform where the previewer only runs on a Mac. */
function Thumb({ thumb, ask, onOpen, report }: { thumb: ToolThumb; ask: boolean; onOpen: (path: string) => void; report: (path: string, has: boolean) => void }) {
  const { path, kind } = thumb;
  const picture = useThumbnail(kind === "pdf" ? null : path, kind === "image" ? "shelf" : "card", ask);
  const page = useCardPreview(kind === "pdf" ? path : null, "pdf", ask, null);
  const src = kind === "pdf" ? (page?.kind === "picture" ? page.url : null) : picture;
  // Before paint, so the strip is shown in the frame its first picture is, and laid out when it loads.
  useLayoutEffect(() => { report(path, src !== null); }, [path, src, report]);
  useLayoutEffect(() => () => report(path, false), [path, report]);
  return src ? <Picture path={path} src={src} onOpen={onOpen} edge /> : null;
}
