import { Icon, type IconName } from "@realm/ui";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { basenameOf, isNotebookPath, isPlayablePath, mediaUrl } from "@realm/contracts";
import { MediaFrame } from "../../panes/session/media/MediaView";
import { useMediaFile } from "../../panes/session/media/use-media";
import { useApp, useAppStore } from "../../state/store";
import { type Mark, type MarkColour, type MarkTool, type Marking, type ViewerFile } from "../../state/viewer";
import { HIGHLIGHTER_ALPHA, MARK_COLOURS, MARK_TOOLS, addMark, arrowHead, boxOf, composeMarks, keepable, markWidth, pointsAttr, undoMark } from "./markup";
import { EmptyState } from "../EmptyState";
import { ViewerGuide, isGuidePath } from "./ViewerGuide";
import { ViewerNotebook } from "../notebook/ViewerNotebook";
import { ViewerText, textViewFor } from "./ViewerText";
import { MAX_ZOOM, MIN_ZOOM, centred, clampOffset, clampZoom, fitScale, scaleOf, stepZoom, wheelFactor, zoomAt, zoomLabel, type Point, type Size, type Zoom } from "./zoom";

/** A key the viewer may take only when nobody is typing: a field, the scrubber, a menu's list keep it. */
export function typingIn(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement;
}

/**
 * What the viewer shows of one file, at the size the window gives it.
 *
 * In falling order of how much it says: a picture main confirms is on disk is that picture, which
 * zooms; a video or a sound is the transcript's own player; a page of HTML is rendered, as a study
 * guide in the documents pane is (`ViewerGuide.tsx`); a notebook is read as a page of its cells
 * (`ViewerNotebook.tsx`); a text file is the documents pane's own
 * view of it (`ViewerText.tsx`); anything else is macOS's render of it —
 * a PDF's first page, a document, a sheet — which zooms as a picture does; and a file macOS cannot
 * draw either is its name, said plainly, rather than an empty frame. `version` is the file's
 * modification time: an agent rewriting the file in place moves it, and the stage reads the new one.
 */
export function ViewerStage({ file, gone, version, onBackdrop, onNatural }: {
  file: ViewerFile;
  /** The file's stat answered nothing: it has moved or been deleted since it was listed. */
  gone: boolean;
  version: number | null;
  /** A click on the ground around the file, rather than on it. */
  onBackdrop: () => void;
  onNatural?: (size: Size) => void;
}) {
  const name = file.name ?? basenameOf(file.path);
  // Only a path the media scheme could serve is put to main as media — a PDF never reaches media:stat.
  const media = useMediaFile(isPlayablePath(file.path) ? file.path : null);
  const v = version === null ? "" : `?v=${version}`;
  // The space whose folder a Markdown file may be edited in: the one it was made in, else the viewer's.
  const spaceId = useApp((s) => file.from?.spaceId ?? s.viewer?.spaceId ?? s.activeSpaceId ?? null);
  const toast = useApp((s) => s.toast);
  const warn = useCallback((text: string) => { toast({ tone: "warning", text }); }, [toast]);
  if (gone) {
    return (
      <div className="media-viewer-stage" onClick={(e) => { if (e.target === e.currentTarget) onBackdrop(); }}>
        <EmptyState icon="artifact" title="No longer on disk" path={file.path}>
          It was moved or deleted after it was listed here.
        </EmptyState>
      </div>
    );
  }
  if (media === undefined) return <div className="media-viewer-stage" onClick={onBackdrop} />;
  if (media?.kind === "image") return <ZoomPicture key={file.path} src={mediaUrl(media.path) + v} alt={name} onBackdrop={onBackdrop} markPath={file.path} onNatural={onNatural} />;
  if (media) {
    return (
      <div className="media-viewer-stage" onClick={(e) => { if (e.target === e.currentTarget) onBackdrop(); }}>
        {/* Keyed on the version: a re-encoded clip is a different file to the element, not a seek. */}
        <div className="media-viewer-player" onClick={(e) => { if (e.target === e.currentTarget) onBackdrop(); }}><MediaFrame key={`${media.path}${v}`} file={media} variant="stage" /></div>
      </div>
    );
  }
  const picture = <DocumentPicture path={file.path} name={name} version={version} onBackdrop={onBackdrop} />;
  if (isGuidePath(file.path)) return <ViewerGuide path={file.path} version={version} fallback={picture} />;
  if (isNotebookPath(file.path)) return <ViewerNotebook path={file.path} version={version} onBackdrop={onBackdrop} fallback={picture} />;
  const text = textViewFor(file.path);
  if (text) return <ViewerText path={file.path} view={text} version={version} spaceId={spaceId} onWarn={warn} onBackdrop={onBackdrop} fallback={picture} />;
  return picture;
}

/**
 * Where a picture's marks are kept while it is shown in a pane rather than over the window. The window
 * viewer keeps them in the store, beside the prompter they go with; a pane has no prompter of its own,
 * so it keeps them here, and the picture's keys answer only while the keyboard is in it.
 */
type PaneMarks = { marking: Marking | null; set: (m: Marking | null) => void; read: () => Marking | null };
const PaneMarksContext = createContext<PaneMarks | null>(null);

/**
 * A picture opened in a pane: the window viewer's own stage (the dotted canvas, the zoom, the pan and
 * the markup tools), so an image looks the same opened from the Library, a session's files or a
 * documents tab. A picture main can serve is drawn itself; anything else macOS renders, as the window
 * viewer does. `version` is the file's hash, so an agent's rewrite draws the new picture.
 */
export function PaneStage({ path, version }: { path: string; version: string | null }) {
  const media = useMediaFile(isPlayablePath(path) ? path : null);
  const [marking, setMarking] = useState<Marking | null>(null);
  const latest = useRef(marking);
  latest.current = marking;
  const marks = useMemo<PaneMarks>(() => ({
    marking, read: () => latest.current, set: (m) => { latest.current = m; setMarking(m); },
  }), [marking]);
  const name = basenameOf(path);
  const none = () => {};
  return (
    <PaneMarksContext.Provider value={marks}>
      {media === undefined ? <div className="media-viewer-stage" />
        : media?.kind === "image" ? <ZoomPicture key={path} src={`${mediaUrl(media.path)}?v=${version ?? ""}`} alt={name} onBackdrop={none} markPath={path} />
        : <DocumentPicture path={path} name={name} version={version} onBackdrop={none} />}
    </PaneMarksContext.Provider>
  );
}

function StageNote({ children, onBackdrop }: { children: React.ReactNode; onBackdrop: () => void }) {
  return (
    <div className="media-viewer-stage" onClick={(e) => { if (e.target === e.currentTarget) onBackdrop(); }}>
      <p className="media-viewer-note">{children}</p>
    </div>
  );
}

/**
 * Anything that is not media, as macOS renders it — the Quick Look picture the Finder's space bar
 * shows, at the size of the window. Fetched for this file and this version only, never from the
 * thumbnail cache: a cached picture of a document the agent has just rewritten is the old document.
 */
function DocumentPicture({ path, name, version, onBackdrop }: { path: string; name: string; version: number | string | null; onBackdrop: () => void }) {
  const [still, setStill] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setStill(undefined);
    void (window.realm?.files?.preview?.(path, "page") ?? Promise.resolve(null))
      .catch(() => null).then((url) => { if (live) setStill(url); });
    return () => { live = false; };
  }, [path, version]);
  if (still === undefined) return <div className="media-viewer-stage" onClick={onBackdrop} />;
  if (still === null) {
    return (
      <StageNote onBackdrop={onBackdrop}>
        {/* off-ladder: the stage's placeholder is a picture of a file on an empty stage, not a UI glyph — 28, as the panes' empty states draw theirs. */}
        <Icon name="artifact" size={28} className="media-viewer-glyph" aria-hidden="true" />
        <span>macOS has no preview for {name}.</span>
      </StageNote>
    );
  }
  return <ZoomPicture key={`${path}:${version ?? ""}`} src={still} alt={`Preview of ${name}`} onBackdrop={onBackdrop} page markPath={path} />;
}

/** How long a wheel is still before the picture it has been scaling is laid out at its new size: past
 *  the gap between a trackpad's events, inside the time a person looks for the picture to sharpen. */
const WHEEL_SETTLE_MS = 150;

/**
 * A picture that fits the window, never above its own size, and zooms: the wheel or a pinch round the
 * pointer, the − and + under it, a double-click between fit and actual size, and the keys every image
 * viewer has (+, −, 0). Past the window it pans with a drag or with Space held; the middle button pans
 * at any zoom and over any markup tool.
 *
 * And it takes marks: pen, highlighter, arrow, box and text in five colours, in the picture's own
 * pixels so a mark stays where it was put at any zoom. The marks go with the next question as a copy
 * of the file with them drawn in (`markup.ts`), or are saved as that copy, or are put in the prompter
 * as one. `markPath` is the file the marks are of.
 */
function ZoomPicture({ src, alt, onBackdrop, page = false, markPath = null, onNatural }: {
  src: string; alt: string; onBackdrop: () => void; page?: boolean; markPath?: string | null;
  /** The picture's own pixel size, once it has loaded: the viewer's head says it. */
  onNatural?: (size: Size) => void;
}) {
  const pane = useContext(PaneMarksContext);
  const inPane = pane !== null;
  // Original and v2 are the window viewer's exchange; a pane has none.
  const storedVersion = useApp((s) => s.viewer?.version);
  const version = inPane ? undefined : storedVersion;
  const showViewerFile = useApp((s) => s.showViewerFile);
  const canvas = useRef<HTMLDivElement>(null);
  /* The canvas is the whole stage, under the zoom bar and the prompter that float over it; a zoomed
     picture spreads across all of it. Fit is the part of it those leave clear (`fitArea`). */
  const fitArea = useRef<HTMLDivElement>(null);
  const toolrow = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Size>({ w: 0, h: 0 });
  const [fitBox, setFitBox] = useState<Point & Size>({ x: 0, y: 0, w: 0, h: 0 });
  const [toolrowH, setToolrowH] = useState(0);
  const [natural, setNatural] = useState<Size | null>(null);
  const [zoom, setZoom] = useState<Zoom>("fit");
  const [failed, setFailed] = useState(false);
  const scale = natural ? scaleOf(zoom, natural, fitBox) : 1;
  const w = natural ? Math.round(natural.w * scale) : 0;
  const h = natural ? Math.round(natural.h * scale) : 0;
  const pans = natural !== null && (w > fitBox.w + 1 || h > fitBox.h + 1);
  /** The picture's top left in the canvas, once it has been zoomed round a point or dragged; null is
   *  centred in the fit area, which fit always is. Kept in view against the canvas as it is now, so a
   *  resize never strands it. */
  const [placed, setPlaced] = useState<Point | null>(null);
  const fitted = centred({ w, h }, fitBox);
  /** While a wheel turns, the scale the picture stays laid out at: the one it had when the wheel
   *  started. The frame, its own layer (`willChange`), scales that to `scale` on the compositor from
   *  what is already drawn. Every new size is a new raster of the whole picture, and for a big one a
   *  new decode of it, half a second with the window stopped, so a pinch must not lay it out per
   *  event. Null when no wheel is turning. */
  const [held, setHeld] = useState<number | null>(null);
  const laid = held ?? scale;
  const laidW = natural ? Math.round(natural.w * laid) : 0;
  const laidH = natural ? Math.round(natural.h * laid) : 0;
  const offset = placed === null ? { x: fitBox.x + fitted.x, y: fitBox.y + fitted.y } : clampOffset(placed, { w, h }, box);

  useLayoutEffect(() => {
    const el = canvas.current, area = fitArea.current, row = toolrow.current; if (!el || !area || !row) return;
    const measure = () => {
      setBox({ w: el.clientWidth, h: el.clientHeight });
      setFitBox({ x: area.offsetLeft, y: area.offsetTop, w: area.clientWidth, h: area.clientHeight });
      setToolrowH(row.offsetHeight);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return; // jsdom
    const ro = new ResizeObserver(measure);
    for (const x of [el, area, row]) ro.observe(x);
    return () => ro.disconnect();
  }, []);

  /** Zoom to a scale, or to fit, round `at` (a point in the canvas; its middle when not given). */
  const zoomTo = useCallback((to: Zoom, at?: Point) => {
    setZoom(to === "fit" ? "fit" : clampZoom(to));
    if (to === "fit" || !natural) { setPlaced(null); return; }
    const point = at ?? { x: fitBox.x + fitBox.w / 2, y: fitBox.y + fitBox.h / 2 };
    setPlaced(zoomAt({ at: point, offset, from: scale, to: clampZoom(to), natural, box }));
  }, [natural, box, fitBox, offset, scale]);

  /* Every wheel zooms round the pointer — a mouse's, a pinch (a wheel with ctrlKey), two trackpad
     fingers — since a mouse's notch and a trackpad's scroll reach the page with the same deltas; a
     picture past the stage pans by dragging. Native and non-passive: React's wheel listener cannot
     prevent the page's own zoom. */
  const fit = natural ? fitScale(natural, fitBox) : 1;
  const latest = useRef({ zoomTo, scale, fit });
  latest.current = { zoomTo, scale, fit };
  useEffect(() => {
    const el = canvas.current; if (!el) return;
    let settle: ReturnType<typeof setTimeout> | undefined;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const { zoomTo: to, scale: s, fit: f } = latest.current;
      setHeld((h) => h ?? s);
      clearTimeout(settle);
      settle = setTimeout(() => setHeld(null), WHEEL_SETTLE_MS);
      const next = s * wheelFactor(e.deltaY, e.ctrlKey);
      // Zoomed back out past fit, it is fit again, in the middle where it started.
      to(s > f && next <= f ? "fit" : next, { x: e.clientX - r.left, y: e.clientY - r.top });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => { el.removeEventListener("wheel", onWheel); clearTimeout(settle); };
  }, []);

  /* Space held is the hand, as in Preview: a drag pans whatever tool is out. Not while anyone types. */
  const [space, setSpace] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typingIn(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      // Over the window the viewer has the keyboard; in a pane, only once a press has put it there.
      if (inPane && !(e.target instanceof Node && canvas.current?.contains(e.target))) return;
      const { zoomTo: to, scale: s } = latest.current;
      if (e.key === "+" || e.key === "=") { e.preventDefault(); to(stepZoom(s, 1)); }
      else if (e.key === "-" || e.key === "_") { e.preventDefault(); to(stepZoom(s, -1)); }
      else if (e.key === "0") { e.preventDefault(); to("fit"); }
      else if (e.key === " ") { e.preventDefault(); setSpace(true); }
    };
    const onUp = (e: KeyboardEvent) => { if (e.key === " ") setSpace(false); };
    const off = () => setSpace(false);
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onUp);
    window.addEventListener("blur", off);
    return () => { window.removeEventListener("keydown", onKey); window.removeEventListener("keyup", onUp); window.removeEventListener("blur", off); };
  }, [inPane]);

  const storedMarks = useApp((s) => (markPath && s.viewer?.marking?.path === markPath ? s.viewer.marking : null));
  const marking = pane ? (pane.marking?.path === markPath ? pane.marking : null) : storedMarks;
  const setStoredMarks = useApp((s) => s.setViewerMarks);
  const setViewerMarks = pane ? pane.set : setStoredMarks;
  const toast = useApp((s) => s.toast);
  const run = useApp((s) => s.run);
  const drawing = marking?.drawing ?? false;
  const tool = marking?.tool ?? "pen";
  const colour = marking?.colour ?? "red";
  /** The mark under the pen, kept here until it is lifted: a store write per pointer move would
   *  re-render the whole viewer, prompter and exchange included, sixty times a second. */
  const [stroke, setStroke] = useState<Mark | null>(null);
  /** Where a text mark is being typed, in the picture's pixels. */
  const [typing, setTyping] = useState<[number, number] | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const onImage = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = frame.current!.getBoundingClientRect();
    return [Math.round(((e.clientX - r.left) / scale) * 10) / 10, Math.round(((e.clientY - r.top) / scale) * 10) / 10];
  };
  const pen = drawing ? {
    onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => {
      // Space held, or the middle button, is the hand: the canvas under this pans.
      if (e.button !== 0 || space) return;
      e.stopPropagation(); e.preventDefault();
      if (tool === "text") { setTyping(onImage(e)); return; }
      canvas.current?.focus({ preventScroll: true });
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* jsdom */ }
      setStroke({ tool, colour, points: [onImage(e)], width: markWidth(tool, scale) });
    },
    onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!stroke) return;
      e.stopPropagation();
      const p = onImage(e), last = stroke.points[stroke.points.length - 1]!;
      // An arrow and a box are their two ends; a line is a point per two screen pixels, not per event.
      if (stroke.tool === "arrow" || stroke.tool === "box") { setStroke({ ...stroke, points: [stroke.points[0]!, p] }); return; }
      if (Math.hypot(p[0] - last[0], p[1] - last[1]) * scale < 2) return;
      setStroke({ ...stroke, points: [...stroke.points, p] });
    },
    onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => {
      if (!stroke || !marking) return;
      e.stopPropagation();
      if (keepable(stroke, scale)) setViewerMarks(addMark(marking, stroke));
      setStroke(null);
    },
    // The press's own focus would take the keyboard from the text field it just opened.
    onMouseDown: (e: React.MouseEvent) => { if (e.button === 0 && !space) e.preventDefault(); },
    // A click on the picture while drawing is a dot, never a reason to close what was drawn on.
    onClick: (e: React.MouseEvent) => e.stopPropagation(),
  } : {};
  const commitText = (text: string) => {
    if (typing && marking && text.trim() !== "") {
      setViewerMarks(addMark(marking, { tool: "text", colour, points: [typing], width: markWidth("text", scale), text: text.trim() }));
    }
    setTyping(null);
  };
  const togglePen = () => {
    if (!markPath || !natural) return;
    if (!marking) setViewerMarks({ path: markPath, natural, marks: [], drawing: true, tool: "pen", colour: "red" });
    else if (!drawing) setViewerMarks({ ...marking, drawing: true });
    // The pen put away with nothing drawn is no marking at all.
    else setViewerMarks(marking.marks.length > 0 ? { ...marking, drawing: false } : null);
  };
  /* Read from the store at the click, not from this render: a tool and then a colour picked before a
     render between them would put the colour on the old tool. */
  const store = useAppStore();
  const choose = (next: { tool?: MarkTool; colour?: MarkColour }) => {
    const now = pane ? pane.read() : store.getState().viewer?.marking;
    if (now) setViewerMarks({ ...now, ...next, drawing: true });
  };
  const saveCopy = () => run(async () => {
    if (!marking || !markPath) return;
    const copy = await composeMarks(markPath, marking.natural, marking.marks);
    if (!copy) { toast({ tone: "warning", text: `Your marks could not be drawn onto a copy of ${basenameOf(markPath)}.` }); return; }
    const saved = await window.realm?.files?.saveImage?.(new Uint8Array(await copy.arrayBuffer()), copy.name);
    if (saved) toast({ tone: "info", text: `Saved ${basenameOf(saved)}` });
  });

  /* Dragging pans a picture bigger than the window: with no tool out, or with Space held. The middle
     button pans at any zoom and over any tool, fit included. A press that never moved is a click,
     which on the ground around the picture closes the viewer and on the picture does nothing. */
  const drag = useRef<{ x: number; y: number; from: Point; moved: boolean; middle: boolean } | null>(null);
  const [panning, setPanning] = useState(false);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    const el = canvas.current; if (!el) return;
    // The canvas takes the keyboard from the prompter, so Space is the hand rather than a typed space.
    el.focus({ preventScroll: true });
    const middle = e.button === 1;
    if (middle) { e.preventDefault(); setPanning(true); }
    drag.current = { x: e.clientX, y: e.clientY, from: offset, moved: false, middle };
    if (pans || middle) try { el.setPointerCapture(e.pointerId); } catch { /* jsdom, or a pointer the element cannot hold */ }
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    // A drag is not a click whether or not there was anywhere to pan to: it must not close the viewer.
    if (Math.abs(e.clientX - d.x) + Math.abs(e.clientY - d.y) > 3) d.moved = true;
    if (!pans && !d.middle) return;
    setPlaced(clampOffset({ x: d.from.x + e.clientX - d.x, y: d.from.y + e.clientY - d.y }, { w, h }, box));
  };
  // A middle press ends in no click, so it lets go here, or wherever the capture is lost; a left press
  // ends in the click below.
  const endMiddle = () => {
    if (!drag.current?.middle) return;
    drag.current = null;
    setPanning(false);
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => { if (e.button === 1) endMiddle(); };
  /* Whether a point is on the picture, by its box rather than the event's target: a press on a picture
     that pans captures the pointer, and the click that ends it is the canvas's. */
  const onPicture = (e: { clientX: number; clientY: number }) => {
    const r = frame.current?.querySelector("img")?.getBoundingClientRect();
    return !!r && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
  };
  const onClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const moved = drag.current?.moved ?? false;
    drag.current = null;
    // Marks on the picture are work, and a stray click on the ground beside it must not take them.
    if (!moved && !space && !onPicture(e) && !marking?.marks.length) onBackdrop();
  };

  if (failed) return <StageNote onBackdrop={onBackdrop}>This picture could not be read.</StageNote>;
  return (
    <div className="media-viewer-stage media-viewer-picture" data-page={page || undefined}>
      <div ref={canvas} className="media-viewer-canvas" tabIndex={-1} data-pans={pans || undefined}
        data-drawing={(drawing && !space && !panning) || undefined} data-hand={space || undefined} data-panning={panning || undefined}
        data-tool={drawing ? tool : undefined}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
        onPointerCancel={endMiddle} onLostPointerCapture={endMiddle} onClick={onClick}
        // Chromium starts its autoscroll, and Linux its paste, on the middle button's own mouse events.
        onMouseDown={(e) => { if (e.button === 1) e.preventDefault(); }}
        onAuxClick={(e) => { if (e.button === 1) e.preventDefault(); }}
        onDoubleClick={(e) => {
          if (drawing || !onPicture(e)) return;
          const r = e.currentTarget.getBoundingClientRect();
          zoomTo(zoom === "fit" ? 1 : "fit", { x: e.clientX - r.left, y: e.clientY - r.top });
        }}>
        <div ref={fitArea} className="media-viewer-fit" aria-hidden="true" style={{ "--toolrow-h": `${toolrowH}px` } as CSSProperties} />
        {/* Sized from its own pixels once they are known, and held back until then: before its load a
            picture has no size to fit, and a frame of it at full size would flash past. */}
        <div ref={frame} className="media-viewer-frame" style={natural ? {
          transform: `translate(${offset.x}px, ${offset.y}px)${laidW === w && laidH === h ? "" : ` scale(${w / laidW}, ${h / laidH})`}`,
          transformOrigin: "0 0", willChange: "transform",
        } : undefined} {...pen}>
          <img className="media-viewer-img" src={src} alt={alt} draggable={false}
            style={natural ? { width: laidW, height: laidH, maxWidth: "none", maxHeight: "none" } : { visibility: "hidden" }}
            onLoad={(e) => {
              const size = { w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight };
              setNatural(size); onNatural?.(size);
            }}
            onError={() => setFailed(true)} />
          {/* The marks, in the picture's own pixels, laid over it at whatever size it is shown. */}
          {natural && marking && (
            <svg className="media-viewer-marks" viewBox={`0 0 ${natural.w} ${natural.h}`} style={{ width: laidW, height: laidH }} aria-hidden="true">
              {[...marking.marks, ...(stroke ? [stroke] : [])].map((m, i) => <MarkShape key={i} mark={m} />)}
            </svg>
          )}
          {typing && (
            <input className="media-viewer-text-mark" aria-label="Text on the picture" autoFocus
              style={{ left: typing[0] * laid, top: typing[1] * laid, fontSize: markWidth("text", scale) * laid, color: `var(--mark-${colour})` }}
              onPointerDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === "Enter") { e.preventDefault(); commitText(e.currentTarget.value); }
                else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setTyping(null); }
              }}
              onBlur={(e) => commitText(e.currentTarget.value)} />
          )}
        </div>
      </div>
      <div ref={toolrow} className="media-viewer-toolrow">
        {/* The readout names the scale and is the way between fit and actual size, which is what a
            click on a number in every image viewer does. */}
        <div className="media-viewer-tools" role="group" aria-label="Zoom">
          <button type="button" className="icon-btn" aria-label="Zoom out" title="Zoom out (−)"
            disabled={!natural || scale <= MIN_ZOOM + 0.001} onClick={() => zoomTo(stepZoom(scale, -1))}>
            <Icon name="minus" size={16} />
          </button>
          <button type="button" className="media-viewer-zoom" disabled={!natural}
            title={zoom === "fit" ? "Show at actual size" : "Fit to the window (0)"} onClick={() => zoomTo(zoom === "fit" ? 1 : "fit")}>
            {zoomLabel(scale)}
          </button>
          <button type="button" className="icon-btn" aria-label="Zoom in" title="Zoom in (+)"
            disabled={!natural || scale >= MAX_ZOOM - 0.001} onClick={() => zoomTo(stepZoom(scale, 1))}>
            <Icon name="add" size={16} />
          </button>
          {markPath && (
            <>
              <span className="media-viewer-tools-sep" aria-hidden="true" />
              <button type="button" className="icon-btn" aria-label="Mark up" aria-pressed={drawing} disabled={!natural}
                title={inPane ? "Mark up: draw on the picture, then save a copy" : "Mark up: your marks go with the next message"} onClick={togglePen}>
                <Icon name="markup" size={16} />
              </button>
            </>
          )}
          {/* Once the turn wrote a new picture the two are one click apart, here beside the zoom. */}
          {version && markPath && (markPath === version.original || markPath === version.made) && (
            <>
              <span className="media-viewer-tools-sep" aria-hidden="true" />
              <div className="media-viewer-versions" role="group" aria-label="Version">
                {([["Original", version.original], ["v2", version.made]] as const).map(([label, path]) => (
                  <button key={label} type="button" className="media-viewer-version" aria-pressed={markPath === path} data-on={markPath === path || undefined}
                    onClick={() => showViewerFile({ path })}>
                    {label}{label === "v2" && <span className="media-viewer-new-dot" aria-hidden="true" />}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
        {marking && (
          <div className="media-viewer-tools media-viewer-markup" role="group" aria-label="Markup">
            {MARK_TOOLS.map((t) => (
              <button key={t.tool} type="button" className="icon-btn" aria-label={t.label} title={t.label}
                aria-pressed={drawing && tool === t.tool} onClick={() => choose({ tool: t.tool })}>
                <Icon name={TOOL_ICON[t.tool]} size={16} />
              </button>
            ))}
            <span className="media-viewer-tools-sep" aria-hidden="true" />
            {MARK_COLOURS.map((k) => (
              <button key={k.colour} type="button" className="media-viewer-swatch" aria-label={k.label} title={k.label}
                aria-pressed={colour === k.colour} onClick={() => choose({ colour: k.colour })}>
                <span style={{ background: `var(--mark-${k.colour})` }} />
              </button>
            ))}
            <span className="media-viewer-tools-sep" aria-hidden="true" />
            <button type="button" className="icon-btn" aria-label="Undo" title="Undo the last mark"
              disabled={marking.marks.length === 0} onClick={() => setViewerMarks(undoMark(marking))}>
              <Icon name="undo" size={16} />
            </button>
            <button type="button" className="btn-quiet media-viewer-markup-act" disabled={marking.marks.length === 0} onClick={saveCopy}
              aria-label="Save copy" title="Save a copy of the picture with your marks">
              Save copy
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

const TOOL_ICON: Record<MarkTool, IconName> = { pen: "pen", highlighter: "highlighter", arrow: "markArrow", box: "markBox", text: "markText" };

/** One mark on the stage, in the picture's pixels; `markup.ts` draws the same onto the copy. */
function MarkShape({ mark: m }: { mark: Mark }) {
  const tool = m.tool ?? "pen";
  const colour = `var(--mark-${m.colour ?? "red"})`;
  const ink = { stroke: colour, strokeWidth: m.width };
  if (tool === "text") return <text x={m.points[0]![0]} y={m.points[0]![1]} fontSize={m.width} style={{ fill: colour }}>{m.text}</text>;
  if (tool === "box") { const b = boxOf(m); return <rect x={b.x} y={b.y} width={b.w} height={b.h} {...ink} />; }
  if (tool === "arrow") {
    const from = m.points[0]!, to = m.points[m.points.length - 1]!;
    return (
      <g {...ink}>
        <polyline points={`${from[0]},${from[1]} ${to[0]},${to[1]}`} />
        <polyline points={pointsAttr({ ...m, points: arrowHead(from, to, m.width) })} />
      </g>
    );
  }
  return <polyline points={pointsAttr(m.points.length > 1 ? m : { ...m, points: [m.points[0]!, m.points[0]!] })} {...ink}
    strokeOpacity={tool === "highlighter" ? HIGHLIGHTER_ALPHA : undefined} />;
}
