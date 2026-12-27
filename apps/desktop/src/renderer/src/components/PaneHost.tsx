import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type JSX } from "react";
import { Panel, PanelGroup, PanelResizeHandle, type ImperativePanelGroupHandle } from "react-resizable-panels";
import { PANE_DIVIDER, allItems, clampPanelShare, findLeaf, firstLeaf, minRoomOf, primaryLeaves, tabOwner, type Item, type Layout, type LayoutLeaf, type LayoutSplit, type Room } from "@realm/contracts";
import { useApp, type DropEdge } from "../state/store";
import { useYourBackgrounds } from "../state/your-backgrounds";
import { resolveBackdrop } from "../panes/session/backdrop-gallery";
import type { PanelPlace } from "../state/view-room";
import { Icon } from "@realm/ui";
import { EmptyState } from "./EmptyState";
import { PanelBar } from "./PanelBar";
import { PanelEdge } from "./PanelEdge";
import { OwnerCueContext } from "./owner-cue";
import { PaneFor } from "../panes/registry";
import { closeIntent } from "../state/close-intent";
import { useChord } from "./sidebar/use-sidebar-model";
import { isRealmPaneDrag, REALM_ITEM_TYPE, REALM_NEW_SESSION_TYPE } from "./drag-types";
import { nextWarmPanes, type WarmPanes } from "./warm-panes";

/** The longest the session's content is held after it is shown again: the width transition's own length, with room to spare. */
const SESSION_BACK_MS = 700;

export type PaneHostProps = {
  layout: Layout; items: Item[]; focusedLeafId: string | null;
  /** The view's FOCUSED pane (⌘⇧F). When set — and still present in `layout` — that pane fills the
   *  main panes' place (the panel stays beside it), or, for the panel, the panel fills the host. The
   *  tree itself is untouched: this is a view state, and clearing it puts every pane back exactly
   *  where it was. A stale id renders the ordinary split. */
  zoomedLeafId?: string | null;
  /** Where the side panel stands (state/view-room.ts): beside the main panes at a width, put away by
   *  the toggle, stepping aside for want of room, filling the host, or not there. Absent, it is read
   *  off `sidePanesHidden` and drawn beside the panes at its share. Put away or aside it stays
   *  MOUNTED — a browser's page, a terminal's scrollback and an agent's hold on them stay — and is not
   *  drawn, and the main panes take its width. */
  panelPlace?: PanelPlace;
  /** The session put away (`sessionHidden`): with the panel beside, it takes the host's width and the
   *  main panes slide out, their content held at the width it had. `sessionPill` rides at the panel's foot. */
  sessionHidden?: boolean;
  sessionPill?: JSX.Element;
  /** The panel put away (the toggle at the window's top right), for a host given no `panelPlace`. */
  sidePanesHidden?: boolean;
  /** The panel's share of the host, for the frame before the host has measured itself. */
  panelShare?: number;
  /** A page is over the host (PageOverlay): what it covers takes neither the keyboard nor a pointer. */
  covered?: boolean;
  /** The host measured itself: the room the main panes and the panel share. */
  onRoom?: (room: Room) => void;
  /** The panel's edge dragged (or reset) to `share` of the host. */
  onResizePanel?: (share: number, opts: { commit?: boolean }) => void;
  /** Why splitting `leafId` along `dir` is not offered, or null when it is — the sentence its menu row
   *  and its drop zones wear. Absent: every split is. */
  splitRefusal?: (leafId: string, dir: "row" | "col") => string | null;
  onFocus: (leafId: string) => void;
  /** Called when the user asks a pane to fill the host (the panel bar's focus button / menu). */
  onZoom?: (leafId: string) => void;
  /** Called by the zoomed pane's own "Unfocus" control. */
  onUnzoom?: () => void;
  /** Layout-only close: the item leaves the screen but keeps existing in its space. */
  onClose: (itemId: string) => void;
  /** Drop an EMPTY pane out of the layout. Keyed by leaf, because there is no item to key on. */
  onCloseEmpty?: (leafId: string) => void;
  /** An EMPTY pane's "New session": a new session made in that pane, by leaf. Absent: the pane only
   *  says what can be dragged into it. */
  onNewSessionHere?: (leafId: string) => void;
  /** Take a session out of the split it shares — ⌘W's answer for that pane (`closeIntent`). Keyed by
   *  leaf, because what leaves is decided by where the pane is. */
  onUnsplit?: (leafId: string) => void;
  onSplit: (leafId: string, dir: "row" | "col") => void;
  onResize?: (splitId: string, sizes: number[]) => void;
  /** Double-click on a divider: put every child of that split back on equal shares. */
  onEqualize?: (splitId: string) => void;
  /** Task 7 wires the drop-zone UI; the store's openItemAt is already self-drop-safe. */
  onDropItem?: (itemId: string, leafId: string, edge: DropEdge) => void;
  /** Create a fresh session at the selected drop zone. Unlike an item drag, no session exists until drop. */
  onDropNewSession?: (leafId: string, edge: DropEdge) => void;
};

/** Whether the sessions stand on a wallpaper, which a session lays opaque on the canvas: every tab
 *  of the side panel and every pane of the split that is not a session then take the canvas too,
 *  whatever their kind, and the panes' sheet when there is none (main.css). Which picture a session
 *  shows (shuffle's pick, the Motion switch) never decides whether it has one, so neither is read. */
function useSessionsOverWall(): boolean {
  const pref = useApp((s) => s.background);
  const mine = useYourBackgrounds();
  return useMemo(() => resolveBackdrop(pref, "", false, mine) !== null, [pref, mine]);
}

const EDGES = ["left", "right", "top", "bottom", "center"] as const;
const EDGE_THRESHOLD = 0.32;

/** What an empty pane offers: the shortest path to work in it — a session made right here — and the
 *  other way it fills, a drag from the sidebar. */
function EmptyPane({ onNewSession }: { onNewSession?: () => void }) {
  const chord = useChord("session.new");
  if (!onNewSession) return <EmptyState icon="session" title="Nothing open in this pane">Drag a session in from the sidebar.</EmptyState>;
  return (
    <EmptyState icon="session" title="Nothing open in this pane"
      actions={<button type="button" className="btn primary" title={chord ? `Start a session in this pane (${chord})` : "Start a session in this pane"} onClick={onNewSession}>New session</button>}>
      Start a session here, or drag one in from the sidebar.
    </EmptyState>
  );
}

/**
 * Pure pointer→edge mapping: (x, y) relative to a panel-sized rect → the nearest edge zone within
 * EDGE_THRESHOLD of that edge, else "center". At a corner, both axes can be in range; the axis whose
 * fraction is smaller (the pointer has penetrated further into that edge's territory) wins. On an exact
 * tie, horizontal (left/right) beats vertical (top/bottom) — an arbitrary but fixed choice.
 * Coordinates outside the rect (the pointer has overshot the panel mid-drag) are not clamped: the
 * overshot side's fraction just goes negative, which is still <= EDGE_THRESHOLD, so it keeps winning
 * that edge deterministically instead of collapsing to "center".
 */
export function zoneAt(x: number, y: number, rect: { width: number; height: number }): DropEdge {
  const { width, height } = rect;
  if (width <= 0 || height <= 0) return "center";
  const all: { edge: DropEdge; frac: number }[] = [
    { edge: "left", frac: x / width },
    { edge: "right", frac: (width - x) / width },
    { edge: "top", frac: y / height },
    { edge: "bottom", frac: (height - y) / height },
  ];
  const candidates = all.filter((c) => c.frac <= EDGE_THRESHOLD);
  if (candidates.length === 0) return "center";
  return candidates.reduce((best, c) => (c.frac < best.frac ? c : best)).edge;
}

function zoneAtEvent(e: ReactDragEvent<HTMLElement>): DropEdge {
  const rect = e.currentTarget.getBoundingClientRect();
  return zoneAt(e.clientX - rect.left, e.clientY - rect.top, rect);
}

/** The leaf at the top right of `n`: the last child of a row and the first of a column, all the way
 *  down — the one whose bar the side panel's toggle sits over when the panel is not drawn. */
export function topRightLeaf(n: Layout, sidesHidden = false): LayoutLeaf | null {
  if (n.type === "leaf") return sidesHidden && n.tabs ? null : n;
  for (const c of n.dir === "row" ? [...n.children].reverse() : n.children) {
    const leaf = topRightLeaf(c, sidesHidden);
    if (leaf) return leaf;
  }
  return null;
}

/** The side panel putting itself away or coming back: which way, the width its content is held at
 *  while the column slides, and — opening — whether the column has been drawn at nothing yet. */
type PanelMove = { dir: "open" | "close"; w: number; armed: boolean };
/** What a render saw of the panel, to tell a move from the frame before. */
type PanelSeen = { kind: PanelPlace["kind"]; id: string | undefined; away: boolean };

/**
 * Whether this render puts the panel away or brings it back, sliding: only the same panel going
 * between beside and away with the session where it was. A space switch, another panel, aside, full,
 * the session's own toggle and the first render are cuts. A move that reverses another keeps the
 * width its content was held at, so the content never reflows mid-flight.
 */
function nextPanelMove(prev: PanelSeen & { move: PanelMove | null }, cur: PanelSeen, rest: number): PanelMove | null {
  if (prev.id === undefined || prev.id !== cur.id || prev.away !== cur.away) return null;
  const w = prev.move?.w ?? rest;
  if (prev.kind === "beside" && cur.kind === "away") return { dir: "close", w, armed: true };
  if (prev.kind === "away" && cur.kind === "beside") return { dir: "open", w, armed: false };
  return null;
}

/** The panel when the layout is in the view's shape: the second child of a row at the root. */
function rootPanelOf(l: Layout): LayoutLeaf | null {
  if (l.type !== "split" || l.dir !== "row" || l.children.length !== 2) return null;
  const last = l.children[1]!;
  return last.type === "leaf" && last.tabs ? last : null;
}

/** Per-leaf drop-zone overlay. Its `hot` state is local so two panels never highlight together. An
 *  edge a split would not fit in lights as refused, and says why on the zone; the panel offers its
 *  middle only, since a drop there is a tab. */
function DropOverlay({ leafId, edges, refusal, onDropItem, onDropNewSession }: {
  leafId: string;
  edges: boolean;
  refusal?: (dir: "row" | "col") => string | null;
  onDropItem?: (itemId: string, leafId: string, edge: DropEdge) => void;
  onDropNewSession?: (leafId: string, edge: DropEdge) => void;
}) {
  const [hot, setHot] = useState<DropEdge | null>(null);
  const zone = (e: ReactDragEvent<HTMLElement>): DropEdge => (edges ? zoneAtEvent(e) : "center");
  const why = (edge: DropEdge) => (edge === "center" ? null : refusal?.(edge === "top" || edge === "bottom" ? "col" : "row") ?? null);
  return (
    <div className="drop-overlay"
      onDragOver={(e) => { if (isRealmPaneDrag(e)) { e.preventDefault(); setHot(zone(e)); } }}
      onDragLeave={() => setHot(null)}
      onDrop={(e) => {
        e.preventDefault();
        const edge = zone(e);
        setHot(null);
        // A refused edge takes no drop: the zone already says why, and the store would only say it again.
        if (why(edge)) return;
        if (Array.from(e.dataTransfer.types).includes(REALM_NEW_SESSION_TYPE)) onDropNewSession?.(leafId, edge);
        else {
          const id = e.dataTransfer.getData(REALM_ITEM_TYPE);
          if (id) onDropItem?.(id, leafId, edge);
        }
      }}>
      {(edges ? EDGES : (["center"] as const)).map((edge) => (
        <div key={edge} className="drop-zone" data-edge={edge} data-hot={hot === edge || undefined} data-refused={hot === edge && why(edge) ? true : undefined} />
      ))}
      {/* Across the pane rather than in the zone, which is a third of it and would stack the words. */}
      {hot && why(hot) && <div className="drop-zone-why" role="status">{why(hot)}</div>}
    </div>
  );
}

function clearRim(ground: HTMLElement) {
  ground.style.removeProperty("--rim-end");
  ground.style.removeProperty("--rim-edge");
  delete ground.dataset.rim;
}

export function PaneHost(p: PaneHostProps) {
  const byId = new Map(p.items.map((i) => [i.id, i]));
  const [dragging, setDragging] = useState(false);
  const host = useRef<HTMLDivElement>(null);
  const column = useRef<HTMLDivElement>(null);

  // Window-level, not per-panel: a drag can start over the sidebar (a different subtree) and must light
  // up every panel's overlay at once; it ends on dragend (cancelled) or drop (completed) anywhere.
  useEffect(() => {
    const onDragStart = (e: DragEvent) => { if (isRealmPaneDrag(e)) setDragging(true); };
    const onDragEnd = () => setDragging(false);
    const onDrop = () => setDragging(false);
    window.addEventListener("dragstart", onDragStart);
    window.addEventListener("dragend", onDragEnd);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragstart", onDragStart);
      window.removeEventListener("dragend", onDragEnd);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  /* The host's own box is the room: the window less the rail and the sidebar, whatever they are doing.
     Observed rather than computed from the window, because the sidebar slides and drags. */
  const onRoom = p.onRoom;
  const [room, setRoom] = useState<Room | null>(null);
  useLayoutEffect(() => {
    const el = host.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const report = () => {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) return;
      const next = { width: Math.round(r.width), height: Math.round(r.height) };
      setRoom((cur) => (cur && cur.width === next.width && cur.height === next.height ? cur : next));
      onRoom?.(next);
    };
    report();
    const ro = new ResizeObserver(report);
    ro.observe(el);
    return () => ro.disconnect();
  }, [onRoom]);

  const layout = p.layout;
  /* The sessions each main pane keeps drawn (warm-panes.ts). Worked out during the render from what
     the last commit kept, and committed after it, so a render React throws away keeps nothing. */
  const warm = useRef(new Map<string, WarmPanes>());
  const warming = new Map<string, WarmPanes>();
  useLayoutEffect(() => { warm.current = warming; });
  const onScreen = new Set(allItems(layout));
  const panel = rootPanelOf(layout);
  const main = panel ? (layout as LayoutSplit).children[0]! : layout;
  // A focused pane renders ALONE in its place — not a `display:none` on its siblings, which would keep
  // every other pane mounted and (for terminals and browser views) fighting for size behind it.
  const zoomed = p.zoomedLeafId ? findLeaf(layout, p.zoomedLeafId) : null;
  const place: PanelPlace = !panel ? { kind: "none" }
    : p.panelPlace ?? (zoomed?.id === panel.id ? { kind: "full" } : p.sidePanesHidden ? { kind: "away" } : { kind: "beside", width: 0 });
  const panelDrawn = place.kind === "beside" || place.kind === "full";
  const shownMain = place.kind === "full" ? null : zoomed && !zoomed.tabs ? zoomed : main;
  // The leaf at the host's top-left, which is the first one depth-first for both split directions.
  // With the sidebar collapsed its bar is what sits under the macOS traffic lights, and it is the
  // only pane that has to leave room for them — a fact about where a pane IS, which CSS cannot ask.
  const firstLeafId = firstLeaf(shownMain ?? panel!).id;
  // …and the one at its top right, which leaves room for the side panel's toggle the same way: the
  // panel's own bar while it is drawn, else the main panes' top right (`topRight`, below).
  const mainTopRightId = shownMain ? topRightLeaf(shownMain, true)?.id : undefined;
  const mainCount = primaryLeaves(main).length;
  /* A pane alone in the main panes' place looks the same focused and unfocused, so its bar takes no
     focus toggle — a control whose entire effect is invisible is the dead chrome the pane bar bans.
     Still offered while a zoom is live, because closing a sibling can leave a focused solo pane and a
     toggle that vanished would strand it lit-with-no-off. The panel always has one: its full view
     takes the main panes' place too. */
  const canFocus = (leaf: LayoutLeaf) => !!leaf.tabs || mainCount > 1 || !!zoomed;
  /* A session's bar has no close; while it shares the window its menu can take it out of the split.
     Not under pane focus, where the other panes are out of sight and the row would remove the one on
     screen to show panes nobody was looking at — ⌘W still does it, as it closes whatever has focus. */
  const unsplits = (leafId: string) => !zoomed && closeIntent(layout, leafId, (id) => byId.get(id))?.kind === "unsplit";

  /* The owner cue. While several sessions' tabs share the strip, the pane whose session owns the tab
     the keyboard is in wears the mark, and a tab under the pointer marks its own session's pane. */
  const owners = panel?.tabs ? new Set(panel.tabs.map((t) => tabOwner(panel, t))) : new Set<string | undefined>();
  const shared = owners.size > 1;
  const activeOwner = shared && panel && p.focusedLeafId === panel.id && panel.itemId ? tabOwner(panel, panel.itemId) : undefined;
  const overWall = useSessionsOverWall();
  /* A session lays its own wall, unless it is in Native terminal: that draws the agent's own TUI and
     no wall, so it stands on the canvas every other pane of the split does. A peeked one shows the
     transcript instead of the TUI, and lays its wall again. */
  const viewOverrides = useApp((s) => s.sessionViewOverrides);
  const viewDefault = useApp((s) => s.sessionViewDefault);
  const peekedId = useApp((s) => s.peek?.item.id);
  const laysWall = (it: Item) => it.kind === "session" && ((viewOverrides[it.refId] ?? viewDefault) !== "native" || it.id === peekedId);
  const cue = useCallback((owner: string | null) => {
    const el = host.current; if (!el) return;
    for (const n of el.querySelectorAll("[data-owner-hover]")) n.removeAttribute("data-owner-hover");
    if (!owner) return;
    for (const n of el.querySelectorAll<HTMLElement>(".panel[data-item]")) if (n.dataset.item === owner) n.setAttribute("data-owner-hover", "");
  }, []);

  const roomWidth = room?.width ?? 0;
  const need = shownMain ? minRoomOf(shownMain).width : 0;
  const sessionAway = !!p.sessionHidden && place.kind === "beside";
  /* The panel put away or brought back slides, on the session toggle's box and curve: the column
     narrows to nothing or widens from it, and its content rides the moving edge at the width it has at
     rest (`--panel-w`). Decided while rendering, as the sidebar's cut is (App.tsx): the toggle's own
     commit has to keep the column drawn, or it is display:none before anything could slide it. */
  const restWidth = useRef(0);
  const seen: PanelSeen = { kind: place.kind, id: panel?.id, away: sessionAway };
  const [slide, setSlide] = useState<PanelSeen & { move: PanelMove | null }>({ ...seen, move: null });
  let move = slide.move;
  if (slide.kind !== seen.kind || slide.id !== seen.id || slide.away !== seen.away) {
    const rest = place.kind === "beside" && place.width > 0 ? place.width : restWidth.current || clampPanelShare(p.panelShare) * roomWidth;
    move = nextPanelMove(slide, seen, Math.round(rest));
    setSlide({ ...seen, move });
  }
  useLayoutEffect(() => {
    const el = column.current;
    if (!move || !el) return;
    const end = () => setSlide((s) => (s.move === move ? { ...s, move: null } : s));
    // With motion reduced the column has no transition, so there is no end to wait for.
    if (!(parseFloat(getComputedStyle(el).transitionDuration) > 0)) { end(); return; }
    if (!move.armed) {
      // Opening, the column is drawn at nothing first, so the width it opens to is a change to run.
      void el.offsetWidth;
      setSlide((s) => (s.move === move ? { ...s, move: { ...move, armed: true } } : s));
      return;
    }
    const timer = setTimeout(end, SESSION_BACK_MS);
    return () => clearTimeout(timer);
  }, [move]);
  // Its bar keeps the window's top right until it has gone, while the main panes' bar makes room
  // from the first frame, so its title moves with the edge.
  const topRight = new Set(panelDrawn ? [panel!.id] : move?.dir === "close" ? [panel!.id, mainTopRightId] : [mainTopRightId]);
  // The main panes' width while they are in view, kept for the slide out: their content holds it, so
  // the column narrows over a picture that does not reflow.
  const mainBox = useRef<HTMLDivElement>(null);
  const mainWidth = useRef(0);
  // Coming back, the content holds that width as it does going out, until the column has finished
  // widening (`sessionBack`, the panel's width transition ending), so it slides in rather than reflowing.
  const [sessionBack, setSessionBack] = useState(false);
  const wasAway = useRef(false);
  useLayoutEffect(() => {
    if (wasAway.current && !sessionAway) setSessionBack(true);
    wasAway.current = sessionAway;
  }, [sessionAway]);
  useEffect(() => {
    if (!sessionBack) return;
    // The transition's end is the usual cue; with motion reduced there is none, so a timer backs it up.
    const timer = setTimeout(() => setSessionBack(false), SESSION_BACK_MS);
    return () => clearTimeout(timer);
  }, [sessionBack]);
  const sessionHeld = sessionAway || sessionBack;
  useLayoutEffect(() => {
    // Not on the render that brings the column back: its box has no width yet, and the hold needs the old one.
    if (!sessionHeld && mainBox.current && mainBox.current.offsetWidth > 0) mainWidth.current = mainBox.current.offsetWidth;
    if (place.kind === "beside" && !move && !sessionHeld && column.current) restWidth.current = column.current.offsetWidth;
  });
  const besideStyle: CSSProperties | undefined = place.kind === "beside" && !sessionAway
    ? (place.width > 0 ? { width: place.width } : { width: `${clampPanelShare(p.panelShare) * 100}%` })
    : undefined;
  const panelStyle = move
    ? { ...(move.dir === "open" && move.armed ? besideStyle : { width: 0 }), "--panel-w": `${move.w}px` } as CSSProperties
    : besideStyle;
  /* Beside the panes the panel floats on the frame's colour, so the panes' rim ends where they do
     (sidebar.css, `--rim-end`): the panel's width and its edge's in from the host's right, written on
     the box that draws the rim in the same commit as the panel's own width. Put away, the session
     leaves the panel the host's width and takes its edge. */
  const floating = place.kind === "beside" && !!shownMain;
  const panelWidth = panelStyle?.width;
  const rimEnd = !floating ? undefined : sessionAway ? "100%" : typeof panelWidth === "number" ? `${panelWidth}px` : panelWidth;
  // Changed in place, never cleared and set again: a layout read between the two would snap the rim
  // and start its transition over from nothing.
  useLayoutEffect(() => {
    const ground = host.current?.closest<HTMLElement>(".main");
    if (!ground) return;
    if (rimEnd === undefined) { clearRim(ground); return; }
    ground.style.setProperty("--rim-end", rimEnd);
    ground.style.setProperty("--rim-edge", sessionAway ? "0px" : `${PANE_DIVIDER}px`);
    ground.dataset.rim = sessionAway ? "away" : "beside";
  }, [rimEnd, sessionAway]);
  useLayoutEffect(() => {
    const ground = host.current?.closest<HTMLElement>(".main");
    return () => { if (ground) clearRim(ground); };
  }, []);
  return (
    <OwnerCueContext.Provider value={cue}>
      <div className="panehost" ref={host} data-zoomed={zoomed ? true : undefined} data-panel={panel ? place.kind : undefined} data-session-away={sessionAway || undefined} data-session-back={sessionBack || undefined} data-panel-move={move?.dir} inert={p.covered || undefined}>
        {shownMain && (
          <div key="main" ref={mainBox} className="view-main" inert={sessionAway || undefined}
            style={sessionHeld && mainWidth.current > 0 ? { "--session-w": `${mainWidth.current}px` } as CSSProperties : undefined}>
            {renderNode(shownMain)}
          </div>
        )}
        {panel && (place.kind === "beside" || move) && !sessionAway && (
          <PanelEdge key="edge" width={place.kind === "beside" ? place.width : 0} roomWidth={roomWidth} need={need} column={column} onResize={p.onResizePanel ?? (() => {})} />
        )}
        {panel && (
          <div key="panel" id="side-panel" ref={column} className="view-panel" data-full={place.kind === "full" || undefined} data-over-wall={overWall || undefined}
            hidden={(!panelDrawn && !move) || undefined} inert={move?.dir === "close" || undefined} style={panelStyle}
            onTransitionEnd={(e) => {
              if (e.target !== e.currentTarget || e.propertyName !== "width") return;
              setSessionBack(false);
              setSlide((s) => (s.move ? { ...s, move: null } : s));
            }}>
            {renderNode(panel)}
            {sessionAway && p.sessionPill}
          </div>
        )}
      </div>
    </OwnerCueContext.Provider>
  );

  /** What a main pane mounts: the item it shows, and the sessions it showed before that are still
   *  around and on screen nowhere else. */
  function warmSlots(leafId: string, item: Item): Item[] {
    const keep = (id: string) => byId.get(id)?.kind === "session" && !onScreen.has(id);
    const next = nextWarmPanes(warm.current.get(leafId), item.id, keep);
    warming.set(leafId, next);
    return next.order.map((id) => byId.get(id)!);
  }

  /** `top`: the node's box starts at the window's top, under the frame's strip. */
  function renderNode(n: Layout, top = true): JSX.Element {
    if (n.type === "leaf") {
      const item = n.itemId ? byId.get(n.itemId) ?? null : null;
      const tabs = n.tabs ? n.tabs.map((id) => byId.get(id)).filter((t): t is Item => !!t) : undefined;
      const isPanel = n.id === panel?.id;
      // Shown: a tab of a panel that is not drawn is mounted (its view kept) and not visible.
      const live = !isPanel || panelDrawn || !!move;
      const refusal = !n.tabs && p.splitRefusal ? (dir: "row" | "col") => p.splitRefusal!(n.id, dir) : undefined;
      return (
        <div className="panel" data-leaf-id={n.id} data-item={n.itemId ?? undefined} data-focused={n.id === p.focusedLeafId || undefined}
          data-tabbed={tabs ? true : undefined} data-window-top={top || undefined}
          data-first-leaf={n.id === firstLeafId || undefined} data-top-right={topRight.has(n.id) || undefined}
          data-rim-right={(floating && n.id === mainTopRightId) || undefined}
          data-owner-active={!n.tabs && n.itemId !== null && n.itemId === activeOwner ? true : undefined}
          data-empty={!item || undefined}
          data-over-wall={overWall && !isPanel && item && !laysWall(item) ? true : undefined}
          onPointerDownCapture={(e) => {
            // A tab chosen from the panel's strip shows without taking the keyboard from the prompter
            // that has it; a click into the tab itself is what moves it.
            if (isPanel && (e.target as Element).closest(".panel-bar")) return;
            p.onFocus(n.id);
          }}>
          {item && <PanelBar item={item} leafId={n.id} tabs={tabs} owners={isPanel && shared ? n.owners : undefined}
            onSplit={n.tabs ? undefined : (dir) => p.onSplit(n.id, dir)}
            splitRefusal={refusal}
            onClose={() => p.onClose(item.id)}
            onUnsplit={p.onUnsplit && unsplits(n.id) ? () => p.onUnsplit!(n.id) : undefined}
            zoomed={n.id === p.zoomedLeafId}
            onZoom={canFocus(n) && p.onZoom ? () => p.onZoom!(n.id) : undefined} onUnzoom={canFocus(n) ? p.onUnzoom : undefined} />}
          {/* An empty pane gets a bar of its own: a title-less strip whose only control is the ×
              that drops the box. It had no bar at all, which left ⌘W as the one way to be rid of it
              and no way to discover that: the pane said "open something from the sidebar" and gave
              no answer to "and if I do not want to".

              The × rather than the trash: nothing is deleted, so it takes no confirm and does not
              wear the glyph that says an object is going (design.md).

              A direct child of `.panel`, which is what lets the traffic-light padding reach it
              (`.panel[data-first-leaf] > .panel-bar`) when this empty pane is the first leaf and the
              sidebar is collapsed. That attribute lives on the panel, not on the bar. */}
          {!item && p.onCloseEmpty && (
            <div className="panel-bar panel-bar-empty">
              <span className="panel-actions">
                <button className="icon-btn" aria-label="Close this empty pane"
                  title="Close this pane (⌘W)" onClick={() => p.onCloseEmpty!(n.id)}>
                  <Icon name="close" size={14} />
                </button>
              </span>
            </div>
          )}
          <div className="panel-body">
            {!item && <EmptyPane onNewSession={p.onNewSessionHere ? () => p.onNewSessionHere!(n.id) : undefined} />}
            {/* Keyed by item.id: openItem's primary gesture replaces a leaf's item in place, and this
                div is otherwise the same React position across totally different sessions/terminals.
                Keying gives each item its own tree, so component-local state (composer draft, expanded
                thinking blocks, …) never leaks from the old item to the new one. The sessions it showed
                last stay mounted behind it, hidden, so going back to one shows the tree it has rather
                than building it again (warm-panes.ts). A slot coming out of `hidden` starts its
                animations over, so .panel-body .pane-slot's rl-settle (motion.css) plays on every swap
                but one into a session, whose slot holds its picture, or a browser, whose page is a
                native view the tween cannot move: those swaps are a cut. */}
            {item && !tabs && warmSlots(n.id, item).map((it) => (
              <div key={it.id} className="pane-slot" hidden={it.id !== item.id || undefined}>
                <PaneFor item={it} visible={it.id === item.id} focused={it.id === item.id && n.id === p.focusedLeafId} />
              </div>
            ))}
            {/* The panel mounts the tab showing, and every BROWSER tab behind it, hidden. A browser's
                view exists only while a pane holds it or main retains it, and main retains three: a
                tab never mounted is a page an agent cannot drive ("the pane is not open in the
                app"), and one unmounted is a view the fourth retain evicts. Mounted with
                `visible={false}`, the view is hidden and kept — what a column per browser bought,
                without the columns. Every other kind mounts only while it is the tab showing. */}
            {/* Put away or stepping aside, the strip stays mounted and shows nothing: a browser's view
                is hidden and kept rather than given up. */}
            {item && tabs && tabs.filter((t) => t.id === item.id || t.kind === "browser").map((t) => (
              <div key={t.id} className="pane-slot" hidden={t.id !== item.id || undefined}>
                <PaneFor item={t} visible={t.id === item.id && live} focused={t.id === item.id && n.id === p.focusedLeafId} />
              </div>
            ))}
          </div>
          {dragging && <DropOverlay leafId={n.id} edges={!n.tabs} refusal={refusal} onDropItem={p.onDropItem} onDropNewSession={p.onDropNewSession} />}
        </div>
      );
    }
    return (
      <SplitGroup node={n} top={top} overWall={overWall} onResize={p.onResize} onEqualize={p.onEqualize}>
        {n.children.map((c, i) => <Fragment key={c.id}>{renderNode(c, top && (n.dir === "row" || i === 0))}</Fragment>)}
      </SplitGroup>
    );
  }
}

/**
 * One layout split as a PanelGroup. PanelGroup reads `defaultSize` at mount only, which was fine
 * while every size change originated in a drag (the group is the source of truth mid-drag) — but
 * W2.4's sheet-snap/restore changes an EXISTING split's sizes in the STORE, so those are pushed
 * imperatively (setLayout — instant, resize is on the do-NOT-animate list). The onLayout echo
 * round-trips through resizeSplit, whose sameSizes guard stops the loop.
 */
function SplitGroup({ node, top, overWall, onResize, onEqualize, children }: {
  node: LayoutSplit; top: boolean; overWall: boolean; onResize?: (splitId: string, sizes: number[]) => void;
  onEqualize?: (splitId: string) => void;
  children: JSX.Element[];
}) {
  const ref = useRef<ImperativePanelGroupHandle>(null);
  const sizes = node.sizes;
  useEffect(() => {
    const g = ref.current; if (!g) return;
    const current = g.getLayout();
    if (current.length !== sizes.length) return; // children changed — the remount path owns this
    if (sizes.some((want, i) => Math.abs(want - (current[i] ?? NaN)) >= 0.01)) g.setLayout(sizes);
  }, [sizes]);
  return (
    <PanelGroup ref={ref} id={node.id} direction={node.dir === "row" ? "horizontal" : "vertical"} onLayout={(s) => onResize?.(node.id, s)}>
      {node.children.map((c, i) => (
        <Fragment key={c.id}>
          {/* Double-click restores the whole group's equal shares — the sizes every split is born
              with — rather than only the two panels this handle sits between, so one gesture per
              divider is enough to undo any amount of dragging. It goes through the STORE, not
              setLayout: the sizes effect above is what pushes the result into the group, and the
              store no-ops on an already-equal split, so an undragged divider ignores the gesture. */}
          {/* A divider between panes side by side at the window's top runs up to the frame's rim and
              stops: the strip above is one ground across the window (`data-top`, styles.css). */}
          {/* Over a wallpaper the divider stands on the canvas the panes beside it do (main.css). */}
          {i > 0 && <PanelResizeHandle className="resize-handle" data-top={(top && node.dir === "row") || undefined}
            data-over-wall={overWall || undefined}
            onDoubleClick={() => onEqualize?.(node.id)} />}
          <Panel id={c.id} order={i} defaultSize={node.sizes[i] ?? 100 / node.children.length} minSize={10}>{children[i]}</Panel>
        </Fragment>
      ))}
    </PanelGroup>
  );
}
