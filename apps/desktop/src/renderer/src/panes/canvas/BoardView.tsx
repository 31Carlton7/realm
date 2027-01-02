import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { Icon } from "@realm/ui";
import { CARD_FRAME_DROP, CARD_FRAME_ESCAPE, CARD_FRAME_FIND, CARD_FRAME_SPOT, CARD_FRAME_FOUND, CARD_FRAME_HEIGHT, CARD_FRAME_HOVER, CARD_FRAME_PICK, CARD_FRAME_RECT, CARD_FRAME_STYLE, CARD_FRAME_TEXT, chordFromEvent, documentStem, type BoardApplyResult, type BoardCard, type BoardOp, type CardFrameCommand, type CardFrameMessage, type DesignEdit, type DesignElement } from "@realm/contracts";
import { useApp } from "../../state/store";
import { rpc } from "../../rpc/client";
import { Menu, type MenuItem } from "../../components/Menu";
import { useDissolve } from "../../components/ScrollFades";
import { EmptyState } from "../../components/EmptyState";
import { wheelFactor, zoomLabel } from "../../components/viewer/zoom";
import { isEditableTarget } from "../../keys/commands";
import { BoardCardView } from "./BoardCard";
import { fitView, groundDots, isNear, nearCards, panView, stepView, toBoard, toScreen, zoomAround, type Box, type Point, type Rect, type View } from "./board-geometry";
import { CLICK_SLOP, CORNERS, cardsInBox, duplicateOp, movedBy, orderOps, placeOps, resizedBy, spanOf, toggled, type Corner } from "./board-arrange";
import { licensedHereNote, licensedHereOnly, liveScreens, pictureName } from "./board-screens";
import { ScreenFace } from "./ScreenFrame";
import { useBoard } from "./use-board";
import { UndoStack } from "./undo";
import { CARD_CHANGED_SINCE, ChangedBar, NoteEditor, useTyping } from "./board-typing";
import { InspectorFields } from "../browser/design/InspectorFields";
import { elementName } from "../browser/design/read-styles";
import { BoardAsk, askKey, boardAsk, useBoardOwner, type AskTarget } from "./board-ask";
import { LibraryPanel } from "./LibraryPanel";
import { instanceAt } from "./library-panel";
import { useLibraryCarry } from "./use-library-carry";
import { useFigmaImport } from "./use-figma-import";
import { pastedFigmaLink } from "./figma-sheet";
import { useFlow, type FlowTool } from "./use-flow";
import { useComments, type CommentTool } from "./use-comments";
import { useBuild } from "./use-build";

/** Where each board was left, for this window only: scroll and zoom are never written to the board. */
const layerChoices = new Map<string, boolean>();
const views = new Map<string, View>();
/** Each board's undo, for this window only, so a tab closed and opened again can still take back. */
const stacks = new Map<string, UndoStack>();

/** What a held pointer is doing. `from` is where the cards were when it went down, `to` where they are now. */
type Gesture =
  | { kind: "pan"; pointer: number; x: number; y: number }
  | { kind: "move"; pointer: number; start: Point; from: Map<string, Rect>; to: Map<string, Rect> | null; alone: string | null }
  | { kind: "resize"; pointer: number; start: Point; id: string; corner: Corner; from: Rect; to: Rect | null }
  | { kind: "box"; pointer: number; start: Point; before: string[]; base: string[]; moved: boolean };

const ARROWS = new Map<string, Point>([["left", { x: -1, y: 0 }], ["right", { x: 1, y: 0 }], ["up", { x: 0, y: -1 }], ["down", { x: 0, y: 1 }]]);

type Tool = "select" | "hand" | FlowTool | CommentTool;

/**
 * A board in a Documents tab: its bar, then the ground, one world layer moved by one transform. Two
 * fingers pan, a pinch or ⌘ with the wheel zooms round the pointer, and Space held or the hand tool
 * drags. Only the cards near the view are mounted, and a note's text is read once it is near.
 *
 * With the select tool a card is chosen by a click, more by ⇧-click or a box drawn on the ground,
 * and the chosen ones are moved, sized from a corner, copied, ordered and sent to the bin. A card
 * follows the pointer from this view's own numbers, and one op per card goes out when it lifts; each
 * gesture is one step of this window's undo. A read-only board can be selected and nothing else.
 *
 * `board` is the board's folder as the canvas calls take it (absolute); `path` is the tab's own, which
 * is also how the documents' preview server names the board's pictures.
 */
export function BoardView({ spaceId, documentsId, board, path }: {
  spaceId: string; documentsId: string; board: string; path: string;
}) {
  const { state, error, bodies, versions, want, restore, apply, refresh, revs, select } = useBoard(spaceId, board);
  const run = useApp((s) => s.run);
  const owner = useBoardOwner(documentsId);
  const newSession = useApp((s) => s.newSessionInstant);
  const openInSidePane = useApp((s) => s.openInSidePane);
  const itemId = useApp((s) => s.items.find((i) => i.kind === "documents" && i.refId === documentsId)?.id ?? null);
  /** The target whose Ask box Escape closed; it opens again for the next selection. */
  const [askShut, setAskShut] = useState<string | null>(null);
  const ground = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const layers = useRef<HTMLElement>(null);
  useDissolve(layers);
  const [wide, setWide] = useState(false);
  const [layerChoice, setLayerChoice] = useState(() => layerChoices.get(board));
  const layersOpen = layerChoice ?? wide;
  const [view, setView] = useState<View | null>(() => views.get(board) ?? null);
  const [tool, setTool] = useState<Tool>("select");
  const [space, setSpace] = useState(false);
  const [panning, setPanning] = useState(false);
  const [zoomMenu, setZoomMenu] = useState(false);
  const zoomButton = useRef<HTMLButtonElement>(null);
  const pictures = usePictureBase(documentsId);
  const [selected, setSelected] = useState<string[]>([]);
  /** Inside a screen: the element under the pointer, and the one picked, whose fields the column shows. */
  const [over, setOver] = useState<{ card: string; rect: Rect } | null>(null);
  const [picked, setPicked] = useState<{ card: string; element: DesignElement } | null>(null);
  /** Why the last edit was not saved, in the service's own words; `reread` counts the times the column has to read the element again. */
  const [refused, setRefused] = useState<string | null>(null);
  const [reread, setReread] = useState(0);
  /** Where the cards a gesture or the arrows are moving are drawn until the board holds them there. */
  const [placing, setPlacing] = useState<Map<string, Rect> | null>(null);
  /** The box being drawn on the ground, in the ground's pixels. */
  const [marquee, setMarquee] = useState<Rect | null>(null);
  const [cardMenu, setCardMenu] = useState<Point | null>(null);
  /** The screen whose page has the pointer, from a double-click until Escape or a press elsewhere. */
  const [using, setUsing] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  /** ⌥ held gives every live screen's page its own pointer. */
  const [alt, setAlt] = useState(false);
  /** The wheel or a pinch is moving the board; it has no end event of its own, so it ends after a pause. */
  const [wheeling, setWheeling] = useState(false);
  const wheelPause = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const gesture = useRef<Gesture | null>(null);
  /** The card under the last press: a double-click's own target is the ground, which holds the pointer. */
  const pressed = useRef<string | null>(null);
  /** The text field the pointer rests on inside the board, which keeps ⌘Z and the arrows for itself;
   *  one taken off the page under a still pointer no longer does. */
  const overField = useRef<Element | null>(null);
  const nudge = useRef<Point | null>(null);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const [libraryOpen, setLibraryOpen] = useState(false);
  /** Counts Figma imports that landed, so the Library reads its libraries again; `bring` is the screens Done puts in view. */
  const [landed, setLanded] = useState(0);
  const [bring, setBring] = useState<string[] | null>(null);
  const stack = useMemo(() => {
    let s = stacks.get(board);
    if (!s) stacks.set(board, (s = new UndoStack()));
    return s;
  }, [board]);

  const cards = useMemo(() => [...(state?.doc.cards ?? [])].sort((a, b) => a.z - b.z), [state]);
  /** Each card's size as the board holds it, which a screen's picture is drawn at while a resize is under way. */
  const kept = useMemo(() => new Map(cards.map((c) => [c.id, { w: c.w, h: c.h }])), [cards]);
  const placed = useMemo(() => (placing ? cards.map((c) => { const r = placing.get(c.id); return r ? { ...c, ...r } : c; }) : cards), [cards, placing]);
  const readOnly = !!state?.broken;

  // A card that left the board, by an op or an agent, leaves the selection.
  useEffect(() => {
    setSelected((ids) => { const kept = ids.filter((id) => cards.some((c) => c.id === id)); return kept.length === ids.length ? ids : kept; });
  }, [cards]);

  // The server hears the selection once it settles: after a box is drawn, not at each step of it.
  const told = useRef("");
  useEffect(() => {
    if (marquee || !state) return;
    const key = selected.join(" ");
    if (key === told.current) return;
    told.current = key;
    select(selected).catch(() => {});
  }, [selected, marquee, state, select]);

  useLayoutEffect(() => {
    const el = ground.current;
    if (!el) return;
    const measure = () => {
      // Include the space Layers takes so opening it cannot cross its own breakpoint.
      setWide(el.clientWidth + (layers.current?.offsetWidth ?? 0) >= 800);
      setBox({ w: el.clientWidth, h: el.clientHeight });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [layersOpen]);

  // The first look at a board this window has not seen fits it, once the board and the ground are known.
  useEffect(() => {
    if (view || !state || !box) return;
    setView(fitView(state.doc.cards, box));
  }, [view, state, box]);
  useEffect(() => { if (view) views.set(board, view); }, [board, view]);

  const shown = view ?? { left: 0, top: 0, scale: 1 };
  // A card being moved stays mounted wherever it is taken, past the culling edge too.
  const near = useMemo(() => {
    if (!box || !view) return [];
    const ids = new Set(nearCards(placed, view, box).map((c) => c.id));
    return placed.filter((c) => ids.has(c.id) || placing?.has(c.id));
  }, [placed, placing, view, box]);
  // A screen is served by its board's path inside the space's folder; a board elsewhere shows its screens asleep.
  const served = state && !state.board.startsWith("/") ? state.board : null;
  const live = useMemo(() => {
    if (!box || !view || !served) return new Set<string>();
    return liveScreens(near.filter((c) => c.kind === "screen" && c.file), view, box, [using, hovered, ...selected].filter((id): id is string => !!id));
  }, [near, view, box, served, using, hovered, selected]);
  useEffect(() => { if (using && !live.has(using)) setUsing(null); }, [using, live]);
  // Leaving a screen lets go of its element.
  useEffect(() => { setOver(null); setPicked((p) => (p && p.card === using ? p : null)); setRefused(null); }, [using]);
  // A screen's file is read for its hash, so the page loads again when the file changes and only then.
  const wanted = [...near.filter((c) => c.kind === "note").map((c) => c.id), ...live].join(" ");
  useEffect(() => { if (wanted) want(wanted.split(" ")); }, [wanted, want]);

  const latest = useRef({ view: shown, box, cards });
  latest.current = { view: shown, box, cards };

  const layerRows = useMemo(() => layersOpen && cards.slice().reverse().map((card) => (
    <button type="button" key={card.id} className="board-layer-row" aria-pressed={selected.includes(card.id)}
      onClick={(e) => {
        const { box, view } = latest.current;
        setUsing(null);
        setSelected(e.shiftKey ? toggled(selected, card.id) : [card.id]);
        if (box && !isNear(card, view, box, 0)) setView(fitView([card], box));
        ground.current?.focus({ preventScroll: true });
      }}>
      {card.title || card.file || card.kind}
    </button>
  )), [layersOpen, cards, selected]);

  /* The wheel is the trackpad: two fingers pan, a pinch (ctrlKey) or ⌘ with the wheel zooms round the
     pointer. Not passive, so the pane under the board does not scroll as well. */
  useEffect(() => {
    const el = ground.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      setWheeling(true);
      clearTimeout(wheelPause.current);
      wheelPause.current = setTimeout(() => setWheeling(false), 200);
      const v = latest.current.view;
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        setView(zoomAround(v, v.scale * wheelFactor(e.deltaY, e.ctrlKey), { x: e.clientX - r.left, y: e.clientY - r.top }));
      } else {
        setView(panView(v, -e.deltaX, -e.deltaY));
      }
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => { el.removeEventListener("wheel", onWheel); clearTimeout(wheelPause.current); };
  }, []);

  /* Space held is the hand, as in the viewer and every canvas app: not while anyone types. The window
     going to the back lets go of it, and ends a gesture as Escape does, since its pointer-up may never come. */
  useEffect(() => {
    const up = (e: KeyboardEvent) => { if (e.key === " ") setSpace(false); if (e.key === "Alt") setAlt(false); };
    const down = (e: KeyboardEvent) => { if (e.key === "Alt") setAlt(true); };
    const off = () => { setSpace(false); endGesture.current(); };
    window.addEventListener("keyup", up);
    window.addEventListener("keydown", down);
    window.addEventListener("blur", off);
    return () => { window.removeEventListener("keyup", up); window.removeEventListener("keydown", down); window.removeEventListener("blur", off); };
  }, []);

  const fit = () => { if (box) setView(fitView(latest.current.cards, box)); };
  const step = (dir: 1 | -1) => { if (box) setView(stepView(shown, dir, box)); };
  const actual = () => { if (box) setView(zoomAround(shown, 1, { x: box.w / 2, y: box.h / 2 })); };

  /** One change after another, each a failure's toast, with the board read again before the view lets go of its own numbers. */
  const serial = (task: () => Promise<unknown>) => {
    queue.current = queue.current.then(() => new Promise<void>((done) => run(() => task().finally(async () => {
      await refresh().catch(() => {});
      if (!gesture.current && !nudge.current) setPlacing(null);
      done();
    }))));
  };
  const send = (ops: BoardOp[], then?: (results: BoardApplyResult[]) => void) => {
    if (ops.length === 0) { setPlacing(null); return; }
    serial(async () => {
      const results = await stack.run(ops, { apply, revs });
      then?.(results);
    });
  };

  /** An undone edit the agent has changed since is refused in a sentence, which the toast says. */
  const applyOrRefuse = async (op: BoardOp) => {
    const r = await apply(op);
    if (r.refused) throw new Error(r.refused);
    if (r.conflict) throw new Error(CARD_CHANGED_SINCE);
    return r;
  };
  const undo = () => serial(() => stack.undo({ apply: applyOrRefuse, revs }));
  const redo = () => serial(() => stack.redo({ apply: applyOrRefuse, revs }));
  const remove = () => { if (selected.length) send([{ op: "card.remove", ids: selected }], () => setSelected([])); };
  const order = (to: "front" | "back") => send(orderOps(cards, selected, to));
  const duplicate = () => {
    const ids = selected;
    if (ids.length === 0) return;
    serial(async () => {
      const worded = cards.filter((c) => ids.includes(c.id) && (c.kind === "note" || c.kind === "screen")).map((c) => c.id);
      const texts = worded.length ? await refresh(worded) : {};
      const op = duplicateOp(cards, ids, texts);
      if (op) setSelected((await stack.run([op], { apply, revs }))[0]!.cards);
    });
  };

  const flow = useFlow({
    state, cards, placed, view: shown, box, readOnly, tool, setTool, selected, setSelected, setPlacing, send, serial, refresh, ground,
    step: (ops) => stack.run(ops, { apply, revs }),
  });

  const comments = useComments({
    state, board, placed, near, view: shown, box, readOnly, tool, setTool, setView, send, live, tellPage: (card, command) => tellPage(card, command), owner, ground,
    picked: picked && using === picked.card ? { card: picked.card, selector: picked.element.selector, rect: picked.element.rect } : null,
    onList: () => setLibraryOpen(false),
  });

  const build = useBuild({ spaceId, board, served, state, selected, owner, itemId });

  const typing = useTyping({
    bodies, apply, stack, send, run, refresh,
    page: {
      mayFocus: (card) => { const a = document.activeElement; return a === ground.current || a === frameOf(card) || a === document.body; },
      focusFrame: (card) => frameOf(card)?.focus({ preventScroll: true }),
      focusBoard: (card) => { if (document.activeElement === frameOf(card)) ground.current?.focus({ preventScroll: true }); },
      tell: (card, command) => tellPage(card, command),
      refuse: (sentence) => setRefused(sentence),
      // Typed in the page, so the column's fields are read again: none of them has the keyboard.
      retext: (card, selector, text) => { retext(card, selector, text); setReread((n) => n + 1); },
    },
  });

  /** The arrows move the selection by a point, or ten with ⇧; held, they are one step when let go. */
  const arrow = (d: Point, by: number) => {
    const n = nudge.current = { x: (nudge.current?.x ?? 0) + d.x * by, y: (nudge.current?.y ?? 0) + d.y * by };
    setPlacing(new Map(cards.filter((c) => selected.includes(c.id)).map((c) => [c.id, movedBy(c, n.x, n.y)])));
  };
  const endNudge = () => {
    if (!nudge.current) return;
    nudge.current = null;
    if (placing) send(placeOps(cards, placing));
  };

  /** Escape during a gesture puts everything back as it was when the pointer went down. */
  const cancelGesture = () => {
    const g = gesture.current;
    if (!g || g.kind === "pan") return;
    gesture.current = null;
    if (ground.current?.hasPointerCapture(g.pointer)) ground.current.releasePointerCapture(g.pointer);
    if (g.kind === "box") { setSelected(g.before); setMarquee(null); } else setPlacing(null);
  };

  /* ⌘0, ⌘+ and ⌘− are the window's own zoom (View ▸ Actual Size, Zoom In, Zoom Out) and stay so. The
     board answers ⌘1 for fit, and the viewer's bare keys while the ground has the keyboard. ⌘D is no
     command of Realm's, so a copy takes it here. While the pointer or the keyboard is in a text
     field, ⌘Z and the rest are the field's. With an element picked, the keys that move, copy or
     remove a card do nothing: it is the element that is chosen. */
  const onKeyDown = (e: ReactKeyboardEvent) => {
    // A menu's keys reach here through its portal; they are the menu's.
    if (!e.currentTarget.contains(e.target as Node) || isEditableTarget(e.target) || overField.current?.isConnected) return;
    const chord = chordFromEvent(e.nativeEvent);
    const busy = gesture.current !== null && gesture.current.kind !== "pan";
    const edits = !readOnly && !busy;
    const dir = chord ? ARROWS.get(chord.replace("shift+", "")) : undefined;
    const act = comments.key(chord) ?? flow.key(chord) ?? (chord === "mod+1" ? fit
      : chord === "+" || chord === "=" || chord === "shift+=" ? () => step(1)
      : chord === "-" ? () => step(-1)
      : chord === "0" ? actual
      : chord === "space" ? () => setSpace(true)
      : chord === "h" ? () => setTool("hand")
      : chord === "v" ? () => setTool("select")
      : chord === "s" && edits ? () => setTool("section")
      : chord === "a" && edits ? () => setTool("arrow")
      : chord === "mod+a" ? () => setSelected(cards.map((c) => c.id))
      : chord === "escape" && busy ? cancelGesture
      : chord === "escape" && (using || picked) ? stepOut
      : chord === "escape" && selected.length > 0 ? () => setSelected([])
      : picked && (dir || chord === "backspace" || chord === "delete" || chord === "mod+d") ? null
      : dir && edits && selected.length > 0 ? () => arrow(dir, chord!.startsWith("shift+") ? 10 : 1)
      : (chord === "backspace" || chord === "delete") && edits ? remove
      : chord === "mod+d" && edits ? duplicate
      : chord === "mod+z" && edits ? undo
      : chord === "mod+shift+z" && edits ? redo
      : null);
    if (!act) return;
    e.preventDefault();
    e.stopPropagation();
    act();
  };
  const onKeyUp = (e: ReactKeyboardEvent) => {
    const chord = chordFromEvent(e.nativeEvent);
    if (chord && ARROWS.has(chord.replace("shift+", ""))) endNudge();
    flow.keyUp(chord);
  };

  /** A pointer's place on the ground, in the ground's pixels. */
  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = ground.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const rectOf = (id: string): Rect | null => {
    const c = placed.find((x) => x.id === id);
    return c ? { x: c.x, y: c.y, w: c.w, h: c.h } : null;
  };
  const hold = (e: ReactPointerEvent, g: Gesture) => {
    gesture.current = g;
    ground.current?.setPointerCapture(e.pointerId);
  };

  const onPointerDown = (e: ReactPointerEvent) => {
    const target = e.target as Element;
    if (target.closest(".board-tools, .board-minizoom, .board-typing, .board-ask") || comments.down(e)) return;
    const hand = tool === "hand" || space || e.button === 1;
    if ((e.button !== 0 && e.button !== 1) || gesture.current) return;
    if (!hand && e.button === 0 && flow.down(e)) { endNudge(); setUsing(null); return; }
    e.preventDefault();
    endNudge();
    // The page in use has no frame for a moment while it loads again, so a press on it lands here: it stays in use.
    if (!hand && using && target.closest(".board-screen") && target.closest<HTMLElement>(".board-card")?.dataset.card === using) return;
    // Any other press that reaches the board is outside that page.
    setUsing(null);
    ground.current?.focus({ preventScroll: true });
    if (hand) {
      hold(e, { kind: "pan", pointer: e.pointerId, x: e.clientX, y: e.clientY });
      setPanning(true);
      return;
    }
    const start = { x: e.clientX, y: e.clientY };
    const handle = target.closest<HTMLElement>("[data-handle]");
    if (handle && !readOnly) {
      const id = handle.dataset.card!, from = rectOf(id);
      if (from) hold(e, { kind: "resize", pointer: e.pointerId, start, id, corner: handle.dataset.handle as Corner, from, to: null });
      return;
    }
    const id = target.closest<HTMLElement>(".board-card")?.dataset.card;
    pressed.current = id ?? null;
    if (id) {
      const next = e.shiftKey ? toggled(selected, id) : selected.includes(id) ? selected : [id];
      setSelected(next);
      if (readOnly || !next.includes(id)) return;
      const from = new Map(next.flatMap((x) => { const r = rectOf(x); return r ? [[x, r] as const] : []; }));
      hold(e, { kind: "move", pointer: e.pointerId, start, from, to: null, alone: !e.shiftKey && next.length > 1 ? id : null });
      return;
    }
    hold(e, { kind: "box", pointer: e.pointerId, start: local(e), before: selected, base: e.shiftKey ? selected : [], moved: false });
  };

  const onPointerMove = (e: ReactPointerEvent) => {
    // ⌥ let go while a page had the keys is heard here, once the pointer is back on the board.
    if (alt && !e.altKey) setAlt(false);
    if (flow.move(e)) return;
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    if (g.kind === "pan") {
      setView((v) => (v ? panView(v, e.clientX - g.x, e.clientY - g.y) : v));
      gesture.current = { ...g, x: e.clientX, y: e.clientY };
      return;
    }
    if (g.kind === "box") {
      const at = local(e);
      if (!g.moved && Math.hypot(at.x - g.start.x, at.y - g.start.y) < CLICK_SLOP) return;
      g.moved = true;
      const span = spanOf(g.start, at);
      setMarquee(span);
      const from = toBoard(shown, span);
      const touched = cardsInBox(cards, { ...from, w: span.w / shown.scale, h: span.h / shown.scale });
      setSelected([...g.base, ...touched.filter((x) => !g.base.includes(x))]);
      return;
    }
    const dx = e.clientX - g.start.x, dy = e.clientY - g.start.y;
    if (!g.to && Math.hypot(dx, dy) < CLICK_SLOP) return;
    const s = shown.scale;
    if (g.kind === "move") {
      g.to = new Map([...g.from].map(([id, r]) => [id, movedBy(r, dx / s, dy / s)]));
      setPlacing(g.to);
    } else {
      g.to = resizedBy(g.from, g.corner, dx / s, dy / s);
      setPlacing(new Map([[g.id, g.to]]));
    }
  };

  const onPointerUp = (e: ReactPointerEvent) => {
    if (flow.up(e)) return;
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    gesture.current = null;
    if (g.kind === "pan") setPanning(false);
    else if (g.kind === "box") {
      setMarquee(null);
      if (!g.moved && g.base.length === 0) setSelected([]);
    } else if (g.kind === "move") {
      if (g.to) send(placeOps(cards, g.to));
      else if (g.alone) setSelected([g.alone]);
    } else if (g.to) send(placeOps(cards, new Map([[g.id, g.to]])));
  };
  /** A gesture whose pointer went away (cancelled, its capture lost, the window left) ends as Escape ends it. */
  const dropGesture = () => {
    if (flow.cancel()) return;
    if (gesture.current?.kind === "pan") { gesture.current = null; setPanning(false); } else cancelGesture();
  };
  const endGesture = useRef(dropGesture);
  endGesture.current = dropGesture;
  const onPointerCancel = (e: ReactPointerEvent) => {
    if (gesture.current?.pointer === e.pointerId) dropGesture();
  };

  /** A double-click on a live screen goes inside it, where a click picks an element of its page; on a note it opens its Markdown for typing. */
  const onDoubleClick = (e: ReactMouseEvent) => {
    const id = pressed.current;
    if ((e.target as Element).closest(".board-typing, .board-ask, .board-comment-ui") || flow.doubleClick()) return;
    if (id && live.has(id)) { setSelected([id]); setUsing(id); }
    else if (id && !readOnly && tool === "select" && !space && cards.some((c) => c.id === id && c.kind === "note")) { setSelected([id]); typing.startNote(id); }
  };

  /** Escape, on the board or typed in the page: the element first, then the screen. */
  const stepOut = () => {
    if (picked) { setPicked(null); setRefused(null); } else setUsing(null);
    ground.current?.focus({ preventScroll: true });
  };

  /** What a screen's page said, already checked to be from its own frame and of a known shape. */
  const heard = (id: string, m: CardFrameMessage) => {
    if (comments.heard(id, m)) return;
    if (m.type === CARD_FRAME_ESCAPE) { if (using === id) stepOut(); return; }
    if (m.type === CARD_FRAME_HOVER) { if (using === id) setOver({ card: id, rect: m.rect }); return; }
    if (m.type === CARD_FRAME_RECT) { setPicked((p) => (p && p.card === id ? { ...p, element: { ...p.element, rect: m.rect } } : p)); return; }
    if (m.type === CARD_FRAME_HEIGHT) { if (picked?.card === id) tellPage(id, { type: CARD_FRAME_FIND, selector: picked.element.selector }); return; }
    if (m.type === CARD_FRAME_FOUND) { found(id, m.element); return; }
    if (m.type === CARD_FRAME_SPOT) { library.spotted(id, m.spot); return; }
    if (m.type === CARD_FRAME_TEXT) { typing.endScreen(id, m); return; }
    if (m.type !== CARD_FRAME_PICK) return;
    setSelected([id]);
    // The click put the keyboard in the page; the board takes it back, so ⌘Z is its undo.
    if (document.activeElement === frameOf(id)) ground.current?.focus({ preventScroll: true });
    if (using !== id) { setUsing(m.clicks >= 2 ? id : null); return; }
    // The second click of a double-click on the element just picked: its text is typed in place.
    if (m.clicks >= 2 && picked?.card === id && picked.element.selector === m.selector) {
      typing.startScreen(id, { selector: m.selector, text: m.text }, screenHash(id));
      return;
    }
    if (!m.inspection) return;
    setPicked({ card: id, element: { ...m.inspection, selector: m.selector, tag: m.tag, url: "", text: m.text, rect: m.rect } });
    setRefused(null);
  };

  const frameOf = (card: string) => ground.current?.querySelector<HTMLIFrameElement>(`.board-card[data-card="${CSS.escape(card)}"] .board-screen-frame:last-child`);
  /** The picked element's page, told what the column changes so it shows at once. */
  const tellPage = (card: string, command: CardFrameCommand) => frameOf(card)?.contentWindow?.postMessage(command, "*");

  /** The picked element as its page has it after loading again: an edit saved, an undo, the agent's
   *  change. The column reads it afresh, except under the keyboard, where what is typed stays. */
  const found = (id: string, m: Extract<CardFrameMessage, { type: typeof CARD_FRAME_FOUND }>["element"]) => {
    if (picked?.card !== id) return;
    if (!m?.inspection) { setPicked(null); return; }
    const typing = column.current?.contains(document.activeElement) ?? false;
    setPicked({ card: id, element: { ...picked.element, ...m.inspection, rect: m.rect, text: typing ? picked.element.text : m.text } });
    if (!typing) setReread((n) => n + 1);
  };

  /** The picked element's text as the file will hold it, so the next keystroke's edit says what it was. */
  const retext = (card: string, selector: string, text: string) =>
    setPicked((p) => (p && p.card === card && p.element.selector === selector ? { ...p, element: { ...p.element, text } } : p));

  /** An edit from the column: shown in the page now, saved into the card's file, and put back in the
   *  page and the column when refused. */
  const edit = (edits: DesignEdit[]) => {
    if (!picked) return;
    const { card, element } = picked;
    const styles = edits.filter((e): e is DesignEdit & { prop: Exclude<DesignEdit["prop"], "text"> } => e.prop !== "text");
    const text = edits.find((e) => e.prop === "text");
    tellPage(card, { type: CARD_FRAME_STYLE, selector: element.selector, edits });
    if (text) retext(card, element.selector, text.value);
    const op: BoardOp = text
      ? { op: "card.edit", id: card, selector: element.selector, text: { was: element.text, to: text.value } }
      : { op: "card.edit", id: card, selector: element.selector, styles };
    send([op], ([r]) => {
      if (!r?.refused) { setRefused(null); return; }
      setRefused(r.refused);
      setReread((n) => n + 1);
      if (text) retext(card, element.selector, element.text);
      tellPage(card, { type: CARD_FRAME_STYLE, selector: element.selector, edits: edits.map((e) => (e.prop === "text" ? { prop: "text", value: element.text } : { prop: e.prop, value: "" })) });
    });
  };

  /** Components from the Library column: pressed into the chosen screen, carried onto a screen or the ground. */
  const library = useLibraryCarry({
    open: libraryOpen, reread: landed, spaceId, board, ground, view: shown, cards: placed, live, selected, readOnly,
    tellPage: (card, x, y) => tellPage(card, { type: CARD_FRAME_DROP, x, y }),
    send: (ops, then) => send(ops, (results) => {
      const refusal = results.find((r) => r.refused)?.refused;
      if (refusal) throw new Error(refusal);
      then?.(results);
    }),
    select: setSelected,
  });

  const figma = useFigmaImport({
    spaceId, board, libraries: library.libraries?.libraries ?? null,
    onLanded: (r) => { setLanded((n) => n + 1); stack.record(...r.undo); },
    onDone: (ids) => { if (ids.length) { setBring(ids); void refresh().catch(() => {}); } },
  });
  // The screens an import placed are chosen and in view once the board holds them.
  useEffect(() => {
    const those = bring && cards.filter((c) => bring.includes(c.id));
    if (!bring || !box || !those || those.length < bring.length) return;
    setBring(null);
    setSelected(bring);
    setView(fitView(those, box));
  }, [bring, cards, box]);

  /** The picked element as an instance of a component, read from the screen's file, with what its library says of it. */
  const pickedText = picked ? bodies[picked.card]?.text : undefined;
  const chosenInstance = useMemo(() => {
    if (!picked || pickedText === undefined) return null;
    const found = instanceAt(pickedText, picked.element.selector);
    return found && { ...found, listing: library.component(found.component) };
  }, [picked, pickedText, library]);
  const changeInstance = (variant: Record<string, string>, props: Record<string, string>) => {
    if (!picked) return;
    send([{ op: "card.component", id: picked.card, instance: { selector: picked.element.selector, variant, props } }], ([r]) => { if (r?.refused) throw new Error(r.refused); });
  };
  const detach = () => {
    if (!picked) return;
    const { card, element } = picked;
    send([{ op: "card.component", id: card, detach: { selector: element.selector } }], ([r]) => {
      if (r?.refused) throw new Error(r.refused);
      setPicked(null);
    });
  };

  const onContextMenu = (e: ReactMouseEvent) => {
    // A note being typed in keeps the text field's own menu.
    if ((e.target as Element).closest(".board-note-edit")) return;
    e.preventDefault();
    const id = (e.target as Element).closest<HTMLElement>(".board-card")?.dataset.card;
    if (!id || readOnly || gesture.current) return;
    if (!selected.includes(id)) setSelected([id]);
    setCardMenu({ x: e.clientX, y: e.clientY });
  };

  const zoomItems: MenuItem[] = [
    { label: "Zoom in", kbd: "+", onSelect: () => step(1) },
    { label: "Zoom out", kbd: "−", onSelect: () => step(-1) },
    { label: "Zoom to 100%", kbd: "0", onSelect: actual },
    { label: "Zoom to fit", kbd: "⌘1", onSelect: fit },
  ];
  /** Save picture: the screen drawn at twice its size, through the Mac's save panel, named after the card. */
  const pictured = selected.length === 1 && served && window.realm?.files?.saveImage ? cards.find((c) => c.id === selected[0] && c.kind === "screen" && c.file) : undefined;
  const savePicture = async () => {
    if (!pictured?.file || !served || !state) return;
    const r = await rpc().call("canvas.cardPicture", { spaceId, board: served, card: pictured.file, w: pictured.w, h: pictured.h, urgent: true });
    const bytes = Uint8Array.from(atob(r.png), (c) => c.charCodeAt(0));
    const note = licensedHereOnly(pictured, state.doc.libraries) ? licensedHereNote() : undefined;
    await window.realm?.files?.saveImage?.(bytes, pictureName(pictured.title), note);
  };
  const fromFigma = selected.length === 1 && !readOnly ? cards.find((c) => c.id === selected[0] && c.kind === "screen" && c.figma) : undefined;
  const cardItems: MenuItem[] = [
    ...build.menuItems,
    ...(fromFigma ? [{ label: "Get the latest from Figma", onSelect: () => figma.refresh({ card: fromFigma.id }) }, { kind: "separator" as const }] : []),
    ...(pictured ? [{ label: "Save picture…", onSelect: () => run(savePicture) }, { kind: "separator" as const }] : []),
    { label: "Duplicate", kbd: "⌘D", onSelect: duplicate },
    ...flow.cardItems,
    { kind: "separator" },
    { label: "Bring to front", onSelect: () => order("front") },
    { label: "Send to back", onSelect: () => order("back") },
    { kind: "separator" },
    { label: "Remove", kbd: "⌫", onSelect: remove },
  ];

  const name = documentStem(path.split("/").pop() ?? path);
  const broken = state?.broken ?? null;
  const said = broken ? "Read-only" : state && state.doc.cards.length === 0 ? "New" : state ? "Saved" : "";
  const dots = groundDots(shown);
  const empty = state !== null && cards.length === 0;
  const chosen = near.filter((c) => selected.includes(c.id));
  const pickedName = picked && elementName(picked.element.selector, picked.element.tag);
  /** An instance goes by its component's name, wherever the board names what is picked. */
  const chosenName = chosenInstance ? chosenInstance.component.split("/").slice(1).join("/") : pickedName?.name;
  const pickedFile = picked && cards.find((c) => c.id === picked.card)?.file;
  /** A screen's frame address: the file's hash and its look's, held as it was while a text is typed in its page. */
  const screenHash = (id: string) => bodies[id] && `${bodies[id]!.hash}${bodies[id]!.look ?? ""}`;
  const frameHash = (id: string) => (typing.retyping?.card === id ? typing.retyping.shown : screenHash(id));
  const leaveNote = () => {
    if (document.activeElement instanceof HTMLTextAreaElement && document.activeElement.closest(".board-note-edit")) ground.current?.focus({ preventScroll: true });
    typing.leaveNote();
  };
  /** Where an element of a screen's page is drawn over the ground: its rect is in the page's own pixels, from the card's corner. */
  const elementBox = ({ card, rect }: { card: string; rect: Rect }): CSSProperties => {
    const c = placed.find((k) => k.id === card), at = toScreen(shown, { x: (c?.x ?? 0) + rect.x, y: (c?.y ?? 0) + rect.y });
    return { left: at.x, top: at.y, width: rect.w * shown.scale, height: rect.h * shown.scale };
  };
  /** What the Ask box is about: the picked element in the screen in use, else the one card chosen. */
  const askAbout: (AskTarget & { at: Rect }) | null = (() => {
    if (!box) return null;
    if (picked && chosenName && using === picked.card) {
      const b = elementBox({ card: picked.card, rect: picked.element.rect });
      return { card: picked.card, name: chosenName, element: picked.element, at: { x: Number(b.left), y: Number(b.top), w: Number(b.width), h: Number(b.height) } };
    }
    const c = chosen.length === 1 && selected.length === 1 ? chosen[0]! : null;
    if (!c) return null;
    const at = toScreen(shown, c);
    return { card: c.id, name: c.title || c.kind[0]!.toUpperCase() + c.kind.slice(1), at: { x: at.x, y: at.y, w: c.w * shown.scale, h: c.h * shown.scale } };
  })();
  const askNow = askAbout && askKey(askAbout);
  /** Out of the way while a note or a page is typed in, a box is drawn, or a gesture holds the cards or a component. */
  const askAside = typing.note?.open || typing.retyping || marquee || library.carrying || (placing && gesture.current) || comments.busy;
  const askOpen = askAside || askShut === askNow ? null : askAbout;
  // A box closed by Escape opens again once the selection has been somewhere else.
  useEffect(() => { if (askShut && askNow !== askShut) setAskShut(null); }, [askNow, askShut]);
  // Typing in the element itself closes it too: it would come back over the next line of the page, often the next one to fix.
  const askTyped = typing.retyping && askNow;
  useEffect(() => { if (askTyped) setAskShut(askTyped); }, [askTyped]);

  return (
    <div className="board-pane" onKeyDown={onKeyDown} onKeyUp={onKeyUp} onBlur={endNudge}
      onPointerOver={(e) => {
        overField.current = isEditableTarget(e.target) ? (e.target as Element) : null;
        const card = (e.target as Element).closest<HTMLElement>(".board-card[data-kind='screen']")?.dataset.card ?? null;
        setHovered(card);
        // Back on the board from the page in use: its element is no longer under the pointer.
        if (card !== using) setOver(null);
      }}
      onPointerLeave={() => { overField.current = null; setHovered(null); }}
      onPaste={(e) => {
        const link = !readOnly && !isEditableTarget(e.target) ? pastedFigmaLink(e.clipboardData.getData("text/plain")) : null;
        if (link) { e.preventDefault(); figma.open(link); }
      }}>
      <div className="board-bar">
        <span className="board-name">{name}</span>
        {said && <span className="board-state">{said}</span>}
        <span className="board-bar-gap" />
        <button type="button" className="icon-btn" aria-pressed={layersOpen} title="Layers" aria-label="Layers"
          onClick={() => {
            layerChoices.set(board, !layersOpen);
            setLayerChoice(!layersOpen);
          }}>
          <Icon name="toolLayers" size={16} />
        </button>
        {comments.barButton}
        <button type="button" className="icon-btn" aria-pressed={libraryOpen} title="Library: components to put on a screen" aria-label="Library"
          disabled={readOnly} onClick={() => setLibraryOpen((o) => !o)}>
          <Icon name="libraryBook" size={16} />
        </button>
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
          data-tool={space ? "hand" : tool} data-panning={panning || undefined}
          data-moving={panning || wheeling || placing !== null || marquee !== null || library.carrying || undefined} data-alt={alt || undefined}
          style={{ backgroundSize: `${dots.size}px ${dots.size}px`, backgroundPosition: `${dots.x}px ${dots.y}px` }}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerCancel}
          onLostPointerCapture={onPointerCancel} onDoubleClick={onDoubleClick}
          onContextMenu={onContextMenu}>
          {flow.under}
          <div className="board-layer" data-mounted={near.length}
            style={{ transform: `translate(${shown.left}px, ${shown.top}px) scale(${shown.scale})` }}>
            {near.map((card: BoardCard) => (
              <BoardCardView key={card.id} card={card} selected={selected.includes(card.id)}
                text={card.kind !== "note" ? undefined : typing.note?.card === card.id ? typing.note.text : bodies[card.id]?.text}
                editor={typing.note?.card === card.id && typing.note.open
                  ? <NoteEditor text={typing.note.text} label={`${card.title || "Note"}, Markdown`} onType={typing.typeNote} onLeave={leaveNote} />
                  : null}
                using={using === card.id}
                frame={served && card.kind === "screen" && card.file
                  ? <ScreenFace key={card.file} spaceId={spaceId} board={served} file={card.file} title={card.title} size={kept.get(card.id) ?? card}
                      version={`${card.rev}.${versions[card.id] ?? 0}`} live={live.has(card.id)} hash={frameHash(card.id)}
                      using={using === card.id} onMessage={(m) => heard(card.id, m)} />
                  : null}
                picture={card.kind === "image" && pictures && card.file ? pictureUrl(pictures, path, card.file, versions[card.id] ?? 0) : null} />
            ))}
          </div>
          {flow.over}
          {/* The selection is drawn over the layer at the screen's own size, so it reads the same at any zoom. */}
          <div className="board-selection" style={{ "--board-scale": shown.scale } as CSSProperties}>
            {chosen.map((c) => {
              const at = toScreen(shown, c);
              return (
                <div key={c.id} className="board-sel" data-sel={c.id}
                  style={{ left: at.x, top: at.y, width: c.w * shown.scale, height: c.h * shown.scale }}>
                  <div className="board-sel-ring">
                    {!readOnly && CORNERS.map((k) => <span key={k} className={`board-sel-handle ${k}`} data-handle={k} data-card={c.id} />)}
                  </div>
                </div>
              );
            })}
            {using && over && <div className="board-el" style={elementBox(over)} />}
            {picked && pickedName && using === picked.card && (
              <div className="board-el" data-picked="" style={elementBox({ card: picked.card, rect: picked.element.rect })}>
                <span className="board-el-name">{chosenName}</span>
              </div>
            )}
            {library.marks}
            {Object.values(typing.changed).map((c) => {
              const k = placed.find((x) => x.id === c.card);
              if (!k) return null;
              // Under the card, never over the text the choice is about.
              const at = toScreen(shown, { x: k.x, y: k.y + k.h });
              return <ChangedBar key={c.card} changed={c} style={{ left: at.x, top: at.y, width: k.w * shown.scale }}
                onKeep={() => typing.keepMine(c.card)} onTake={() => typing.takeTheirs(c.card)} />;
            })}
            {askOpen && state && (
              <BoardAsk target={askOpen} anchor={askOpen.at} ground={box!} owner={owner}
                onSend={async (prompt) => { await rpc().call("canvas.ask", boardAsk({ spaceId, board }, owner!, askOpen, prompt)); }}
                onNewSession={() => run(async () => {
                  const made = await newSession(null, undefined, spaceId);
                  if (made && itemId) await openInSidePane(made, itemId, { show: true });
                })}
                onClose={() => { setAskShut(askKey(askOpen)); ground.current?.focus({ preventScroll: true }); }} />
            )}
            {marquee && <div className="board-marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} />}
          </div>
          {comments.over}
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
            <button type="button" className="icon-btn" aria-pressed={tool === "section"} title="Section: drag out an area for related cards (S)" aria-label="Section"
              disabled={readOnly} onClick={() => setTool("section")}>
              <Icon name="squareRoundCorner" size={18} />
            </button>
            <button type="button" className="icon-btn" aria-pressed={tool === "arrow"} title="Arrow: drag from one card to another (A)" aria-label="Arrow"
              disabled={readOnly} onClick={() => setTool("arrow")}>
              <Icon name="arrowRight" size={18} />
            </button>
            {comments.toolButton}
          </div>
          <div className="board-minizoom" aria-hidden="true"><span>{zoomLabel(shown.scale)}</span></div>
        </div>
        {layersOpen && (
          <aside ref={layers} className="board-layers" aria-label="Layers">
            <div className="board-layers-head">Layers</div>
            {layerRows}
          </aside>
        )}
        {libraryOpen && state && (
          <LibraryPanel spaceId={spaceId} served={served} listing={library.libraries} instance={chosenInstance} figma={{ job: figma.job, open: () => figma.open(), refresh: (id) => figma.refresh({ library: id }) }}
            onPut={library.put} onCarry={library.carry} onInstance={changeInstance} onDetach={detach} />
        )}
        {!libraryOpen && comments.column}
        {!libraryOpen && !comments.listOpen && picked && pickedName && using === picked.card && (
          <aside ref={column} className="board-inspector dm-insp" aria-label="Inspector">
            <div className="dm-head">
              <div className="dm-name">{pickedName.name}<span className="dm-tagchip">{pickedName.tag}</span></div>
              {pickedFile && <div className="dm-src"><Icon name="transcriptFileCode" size={12} />{pickedFile}</div>}
            </div>
            {refused && <div className="board-refused" role="status"><Icon name="alert" size={12} /><span>{refused}</span></div>}
            <InspectorFields key={`${picked.card}\n${picked.element.selector}\n${reread}`} element={picked.element} onEdit={(_, change) => edit(change.edits)} />
            {build.footButton}
          </aside>
        )}
      </div>
      {library.ghost}
      {figma.sheet}
      {cardMenu && <Menu items={cardItems} at={cardMenu} label={selected.length > 1 ? `${selected.length} cards` : "Card"} onClose={() => setCardMenu(null)} />}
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
