import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "@realm/ui";
import { chordFromEvent, documentStem, type BoardCard } from "@realm/contracts";
import { useApp } from "../../state/store";
import { Menu, type MenuItem } from "../../components/Menu";
import { EmptyState } from "../../components/EmptyState";
import { wheelFactor, zoomLabel } from "../../components/viewer/zoom";
import { isEditableTarget } from "../../keys/commands";
import { BoardCardView } from "./BoardCard";
import { fitView, groundDots, nearCards, panView, stepView, zoomAround, type Box, type View } from "./board-geometry";
import { useBoard } from "./use-board";

/** Where each board was left, for this window only: scroll and zoom are never written to the board. */
const views = new Map<string, View>();

type Tool = "select" | "hand";

/**
 * A board in a Documents tab: its bar, then the ground, one world layer moved by one transform. Two
 * fingers pan, a pinch or ⌘ with the wheel zooms round the pointer, and Space held or the hand tool
 * drags. Only the cards near the view are mounted, and a note's text is read once it is near.
 *
 * `board` is the board's folder as the canvas calls take it (absolute); `path` is the tab's own, which
 * is also how the documents' preview server names the board's pictures.
 */
export function BoardView({ spaceId, documentsId, board, path }: {
  spaceId: string; documentsId: string; board: string; path: string;
}) {
  const { state, error, bodies, versions, want, restore } = useBoard(spaceId, board);
  const run = useApp((s) => s.run);
  const ground = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [view, setView] = useState<View | null>(() => views.get(board) ?? null);
  const [tool, setTool] = useState<Tool>("select");
  const [space, setSpace] = useState(false);
  const [panning, setPanning] = useState(false);
  const [zoomMenu, setZoomMenu] = useState(false);
  const zoomButton = useRef<HTMLButtonElement>(null);
  const pictures = usePictureBase(documentsId);

  const cards = useMemo(() => [...(state?.doc.cards ?? [])].sort((a, b) => a.z - b.z), [state]);

  useLayoutEffect(() => {
    const el = ground.current;
    if (!el) return;
    const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The first look at a board this window has not seen fits it, once the board and the ground are known.
  useEffect(() => {
    if (view || !state || !box) return;
    setView(fitView(state.doc.cards, box));
  }, [view, state, box]);
  useEffect(() => { if (view) views.set(board, view); }, [board, view]);

  const shown = view ?? { left: 0, top: 0, scale: 1 };
  const near = useMemo(() => (box && view ? nearCards(cards, view, box) : []), [cards, view, box]);
  const nearNotes = near.filter((c) => c.kind === "note").map((c) => c.id).join(" ");
  useEffect(() => { if (nearNotes) want(nearNotes.split(" ")); }, [nearNotes, want]);

  const latest = useRef({ view: shown, box, cards });
  latest.current = { view: shown, box, cards };

  /* The wheel is the trackpad: two fingers pan, a pinch (ctrlKey) or ⌘ with the wheel zooms round the
     pointer. Not passive, so the pane under the board does not scroll as well. */
  useEffect(() => {
    const el = ground.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const v = latest.current.view;
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        setView(zoomAround(v, v.scale * wheelFactor(e.deltaY, e.ctrlKey), { x: e.clientX - r.left, y: e.clientY - r.top }));
      } else {
        setView(panView(v, -e.deltaX, -e.deltaY));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  /* Space held is the hand, as in the viewer and every canvas app: not while anyone types. */
  useEffect(() => {
    const up = (e: KeyboardEvent) => { if (e.key === " ") setSpace(false); };
    const off = () => setSpace(false);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", off);
    return () => { window.removeEventListener("keyup", up); window.removeEventListener("blur", off); };
  }, []);

  const fit = () => { if (box) setView(fitView(latest.current.cards, box)); };
  const step = (dir: 1 | -1) => { if (box) setView(stepView(shown, dir, box)); };
  const actual = () => { if (box) setView(zoomAround(shown, 1, { x: box.w / 2, y: box.h / 2 })); };

  /* ⌘0, ⌘+ and ⌘− are the window's own zoom (View ▸ Actual Size, Zoom In, Zoom Out) and stay so. The
     board answers ⌘1 for fit, and the viewer's bare keys while the ground has the keyboard. */
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (isEditableTarget(e.target)) return;
    const chord = chordFromEvent(e.nativeEvent);
    const act = chord === "mod+1" ? fit
      : chord === "+" || chord === "=" || chord === "shift+=" ? () => step(1)
      : chord === "-" ? () => step(-1)
      : chord === "0" ? actual
      : chord === "space" ? () => setSpace(true)
      : chord === "h" ? () => setTool("hand")
      : chord === "v" ? () => setTool("select")
      : null;
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    act();
  };

  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const onPointerDown = (e: ReactPointerEvent) => {
    const hand = tool === "hand" || space || e.button === 1;
    if (!hand || (e.button !== 0 && e.button !== 1)) return;
    e.preventDefault();
    ground.current?.focus({ preventScroll: true });
    ground.current?.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY };
    setPanning(true);
  };
  const onPointerMove = (e: ReactPointerEvent) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    setView((v) => (v ? panView(v, e.clientX - d.x, e.clientY - d.y) : v));
    drag.current = { ...d, x: e.clientX, y: e.clientY };
  };
  const endDrag = (e: ReactPointerEvent) => {
    if (drag.current?.id !== e.pointerId) return;
    drag.current = null;
    setPanning(false);
  };

  const zoomItems: MenuItem[] = [
    { label: "Zoom in", kbd: "+", onSelect: () => step(1) },
    { label: "Zoom out", kbd: "−", onSelect: () => step(-1) },
    { label: "Zoom to 100%", kbd: "0", onSelect: actual },
    { label: "Zoom to fit", kbd: "⌘1", onSelect: fit },
  ];

  const name = documentStem(path.split("/").pop() ?? path);
  const broken = state?.broken ?? null;
  const said = broken ? "Read-only" : state && state.doc.cards.length === 0 ? "New" : state ? "Saved" : "";
  const dots = groundDots(shown);
  const empty = state !== null && cards.length === 0;

  return (
    <div className="board-pane" onKeyDown={onKeyDown}>
      <div className="board-bar">
        <span className="board-name">{name}</span>
        {said && <span className="board-state">{said}</span>}
        <span className="board-bar-gap" />
        <button ref={zoomButton} type="button" className="board-zoom" aria-haspopup="menu" aria-expanded={zoomMenu}
          aria-label={`Zoom, ${zoomLabel(shown.scale)}`} title="Zoom" onClick={() => setZoomMenu((o) => !o)}>
          {zoomLabel(shown.scale)}<Icon name="chevronDown" size={12} />
        </button>
        {zoomMenu && <Menu items={zoomItems} anchorRef={zoomButton} align="right" label="Zoom" onClose={() => setZoomMenu(false)} />}
      </div>
      {broken && (
        <div className="documents-bar warn" role="alert">
          <Icon name="alert" size={12} />
          <span>
            {brokenLine(broken)}, so this is the last good board, read-only.
          </span>
          <button type="button" className="btn-quiet" onClick={() => run(restore)}>Restore last good</button>
        </div>
      )}
      {state?.notices.map((notice) => (
        <div key={notice} className="documents-bar"><Icon name="info" size={12} /><span>{notice}</span></div>
      ))}
      <div className="board-body">
        <div ref={ground} className="board-ground" tabIndex={0} role="application" aria-label={`Board ${name}`}
          data-tool={tool === "hand" || space ? "hand" : "select"} data-panning={panning || undefined}
          style={{ backgroundSize: `${dots.size}px ${dots.size}px`, backgroundPosition: `${dots.x}px ${dots.y}px` }}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag}>
          <div className="board-layer" data-mounted={near.length}
            style={{ transform: `translate(${shown.left}px, ${shown.top}px) scale(${shown.scale})` }}>
            {near.map((card: BoardCard) => (
              <BoardCardView key={card.id} card={card} text={bodies[card.id]?.text}
                picture={card.kind === "image" && pictures && card.file ? pictureUrl(pictures, path, card.file, versions[card.id] ?? 0) : null} />
            ))}
          </div>
          {empty && (
            <EmptyState className="board-empty" icon="board" title="A new board">
              Lay out screens, notes and tables, then build the one you pick.
            </EmptyState>
          )}
          {error && !state && <EmptyState className="board-empty" icon="alert" title="This board did not open">{error}</EmptyState>}
          <div className="board-tools" role="toolbar" aria-label="Tools">
            <button type="button" className="icon-btn" aria-pressed={tool === "select"} title="Select (V)" aria-label="Select"
              onClick={() => setTool("select")}>
              <Icon name="boardSelect" size={18} />
            </button>
            <button type="button" className="icon-btn" aria-pressed={tool === "hand"} title="Hand: drag to move the board (H, or hold Space)" aria-label="Hand"
              onClick={() => setTool("hand")}>
              <Icon name="boardHand" size={18} />
            </button>
          </div>
          <div className="board-minizoom" aria-hidden="true"><span>{zoomLabel(shown.scale)}</span></div>
        </div>
      </div>
    </div>
  );
}

/** The documents' preview server, which serves a board's pictures as it serves any file in the folder. */
function usePictureBase(documentsId: string): string | null {
  const previewInfo = useApp((s) => s.previewInfo);
  const [base, setBase] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    previewInfo().then((i) => { if (live) setBase(`http://127.0.0.1:${i.port}/p/${i.token}/${encodeURIComponent(documentsId)}/`); }, () => {});
    return () => { live = false; };
  }, [previewInfo, documentsId]);
  return base;
}

/** A picture card's file, under the board's own path; `version` changes when the file does. */
const pictureUrl = (base: string, board: string, file: string, version: number): string =>
  `${base}${`${board}/${file}`.split("/").map(encodeURIComponent).join("/")}?v=${version}`;

/** What is wrong with board.json, in one line: where it stops parsing, or the service's own sentence
 *  (a link it will not follow, a field the format does not take). */
function brokenLine(b: { file: string; line: number | null; message: string }): string {
  if (b.line !== null) return `${b.file} does not parse at line ${b.line}`;
  return b.message.startsWith(b.file) ? b.message : `${b.file}: ${b.message}`;
}
