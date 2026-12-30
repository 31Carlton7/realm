import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { cardsInSection, sectionAround, shownArrows, type BoardApplyResult, type BoardCard, type BoardOp, type BoardSection, type BoardState } from "@realm/contracts";
import type { MenuItem } from "../../components/Menu";
import { CLICK_SLOP, CORNERS, movedBy, placeOps, resizedBy, spanOf, type Corner } from "./board-arrange";
import { isNear, toBoard, toScreen, type Box, type Point, type Rect, type View } from "./board-geometry";
import { ARROW_REACH, arrowRoute, cardAt, distanceTo, flowId, headOf, midpoint, onScreen, pathOf, routeBounds, routeToPoint, sectionMoved, sectionOp, variantOp, type Route } from "./board-flow";

/** The two tools of the board's pill that lay a flow out. */
export type FlowTool = "section" | "arrow";

type Kind = "section" | "arrow";
/** A held pointer drawing a section, moving or sizing one, or drawing an arrow from a card. */
type Gesture =
  | { kind: "draw"; pointer: number; start: Point; now: Point }
  | { kind: "move"; pointer: number; id: string; start: Point; from: Rect; cards: Map<string, Rect>; moved: boolean }
  | { kind: "resize"; pointer: number; id: string; corner: Corner; start: Point; from: Rect; moved: boolean }
  | { kind: "arrow"; pointer: number; from: string; now: Point };

/** The line a label leaves showing either side of it, in pixels, before it stands aside. */
const LABEL_MARGIN = 24;
/** Under this many pixels a drawn section is a click, and draws nothing. */
const LEAST_DRAWN = 16;
const DIRECTIONS: Record<string, Point> = { left: { x: -1, y: 0 }, right: { x: 1, y: 0 }, up: { x: 0, y: -1 }, down: { x: 0, y: 1 } };

export type FlowDeps = {
  state: BoardState | null;
  /** The cards as the board holds them, back to front. */
  cards: readonly BoardCard[];
  /** The same cards where they are drawn now, a gesture's moves included. */
  placed: readonly BoardCard[];
  view: View;
  box: Box | null;
  readOnly: boolean;
  tool: string;
  setTool: (tool: "select") => void;
  selected: readonly string[];
  setSelected: (ids: string[]) => void;
  setPlacing: (to: Map<string, Rect> | null) => void;
  send: (ops: BoardOp[], then?: (results: BoardApplyResult[]) => void) => void;
  serial: (task: () => Promise<unknown>) => void;
  /** Send ops as one step of the board's undo, and answer their results. */
  step: (ops: BoardOp[]) => Promise<BoardApplyResult[]>;
  refresh: (ids: readonly string[]) => Promise<Record<string, string>>;
  ground: RefObject<HTMLDivElement | null>;
};

/**
 * A board's sections and arrows: drawing, choosing, moving and naming them, and the layers they are
 * drawn on. BoardView hands each pointer and key here first; what this answers is not the cards'.
 *
 * Both are drawn over the ground in its own pixels, so a section's name and an arrow's line keep
 * their size at any zoom: sections under the cards' layer, arrows over it. A section is chosen by a
 * click on its name or its empty ground, and dragging either moves it with the cards more than half
 * inside it when the drag starts; its corners size it alone. An arrow is chosen by a click near its
 * line. Each gesture, rename or removal is one step of the board's undo.
 */
export function useFlow(d: FlowDeps) {
  const [picked, setChosen] = useState<{ kind: Kind; id: string } | null>(null);
  const [naming, setNaming] = useState<{ kind: Kind; id: string; value: string; was: string } | null>(null);
  /** Where a section being moved, sized or nudged is drawn until the board holds it there. */
  const [held, setHeld] = useState<{ id: string; rect: Rect } | null>(null);
  const [draft, setDraft] = useState<Rect | null>(null);
  const [drawing, setDrawing] = useState<{ from: string; to: Point } | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const nudge = useRef<{ id: string; by: Point; cards: Map<string, Rect>; from: Rect } | null>(null);
  /** What the last press landed on, for a double-click: the ground holds the pointer, so it is the click's target. */
  const pressed = useRef<{ kind: Kind; id: string } | null>(null);

  const { state, view, box, readOnly } = d;
  const sections = state?.doc.sections ?? [];
  const byId = new Map(d.placed.map((c) => [c.id, c]));
  const arrows = state ? shownArrows(state.doc.arrows, d.placed) : [];
  const routes = new Map<string, Route>(arrows.map((a) => [a.id, arrowRoute(byId.get(a.from)!, byId.get(a.to)!)]));
  const placeOf = (s: BoardSection): Rect => (held?.id === s.id ? held.rect : s);

  /** The section or arrow chosen, while it is still on the board. */
  const chosen = picked && (picked.kind === "section" ? sections.some((s) => s.id === picked.id) : routes.has(picked.id)) ? picked : null;
  // A card chosen lets go of the section or arrow.
  useEffect(() => { if (d.selected.length) setChosen(null); }, [d.selected]);
  // A label longer than the straight run it sits on would hide its whole line: it stands aside until the arrow is chosen.
  useLayoutEffect(() => {
    for (const el of d.ground.current?.querySelectorAll<HTMLElement>(".board-arrow-label") ?? []) {
      el.toggleAttribute("data-cramped", el.offsetWidth + LABEL_MARGIN > Number(el.dataset.room));
    }
  });
  // The board read after a write holds the section where it was drawn.
  useEffect(() => { if (!gesture.current && !nudge.current) setHeld(null); }, [state]);

  const choose = (kind: Kind, id: string) => {
    if (chosen?.kind !== kind || chosen.id !== id) setChosen({ kind, id });
    if (d.selected.length) d.setSelected([]);
  };
  const focusGround = () => d.ground.current?.focus({ preventScroll: true });
  const local = (e: { clientX: number; clientY: number }): Point => {
    const r = d.ground.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const hold = (e: ReactPointerEvent, g: Gesture) => {
    gesture.current = g;
    d.ground.current?.setPointerCapture(e.pointerId);
  };
  /** The arrow within reach of a point of the ground, nearest first. */
  const arrowNear = (at: Point): string | null => {
    let best: { id: string; dist: number } | null = null;
    for (const [id, r] of routes) {
      const dist = distanceTo(onScreen(r, view), at);
      if (dist <= ARROW_REACH && (!best || dist < best.dist)) best = { id, dist };
    }
    return best?.id ?? null;
  };
  const startNaming = (kind: Kind, id: string) => {
    const was = kind === "section" ? sections.find((s) => s.id === id)?.name ?? "" : state?.doc.arrows.find((a) => a.id === id)?.label ?? "";
    setNaming({ kind, id, value: was, was });
  };
  const addSection = (rect: Rect) => {
    const id = flowId(sections.map((s) => s.id));
    d.send([{ op: "section.add", sections: [{ id, name: "", ...rect }] }]);
    d.setSelected([]);
    setChosen({ kind: "section", id });
    setNaming({ kind: "section", id, value: "", was: "" });
  };

  /** A press on the ground. True when it was a section's or an arrow's, or a field's here. */
  const down = (e: ReactPointerEvent): boolean => {
    const target = e.target as Element;
    if (target.closest(".board-flow-field")) return true;
    pressed.current = null;
    if (!state || !box) return false;
    const at = local(e), p = toBoard(view, at);
    if (d.tool === "section" || d.tool === "arrow") {
      e.preventDefault();
      focusGround();
      if (readOnly) return true;
      if (d.tool === "section") { hold(e, { kind: "draw", pointer: e.pointerId, start: p, now: p }); return true; }
      const card = cardAt(d.placed, p);
      if (card) hold(e, { kind: "arrow", pointer: e.pointerId, from: card.id, now: p });
      else d.setTool("select");
      return true;
    }
    const from = target.closest<HTMLElement>("[data-arrow-from]")?.dataset.arrowFrom;
    if (from && !readOnly) {
      e.preventDefault();
      hold(e, { kind: "arrow", pointer: e.pointerId, from, now: p });
      return true;
    }
    const corner = target.closest<HTMLElement>("[data-section-corner]");
    if (corner && !readOnly) {
      e.preventDefault();
      const s = sections.find((x) => x.id === corner.dataset.section);
      if (s) hold(e, { kind: "resize", pointer: e.pointerId, id: s.id, corner: corner.dataset.sectionCorner as Corner, start: { x: e.clientX, y: e.clientY }, from: placeOf(s), moved: false });
      return true;
    }
    if (!target.closest(".board-card")) {
      const arrow = arrowNear(at);
      if (arrow) {
        e.preventDefault();
        choose("arrow", arrow);
        pressed.current = { kind: "arrow", id: arrow };
        d.ground.current?.querySelector<SVGGElement>(`[data-arrow="${arrow}"]`)?.focus({ preventScroll: true });
        return true;
      }
    }
    const el = target.closest<HTMLElement>("[data-section]");
    const s = el && sections.find((x) => x.id === el.dataset.section);
    if (el && s) {
      e.preventDefault();
      choose("section", s.id);
      el.focus({ preventScroll: true });
      if (target.closest("[data-section-name]")) pressed.current = { kind: "section", id: s.id };
      if (!readOnly) {
        const from = placeOf(s);
        const inside = new Map(d.cards.filter((c) => cardsInSection(from, [c]).length).map((c) => [c.id, { x: c.x, y: c.y, w: c.w, h: c.h }]));
        hold(e, { kind: "move", pointer: e.pointerId, id: s.id, start: { x: e.clientX, y: e.clientY }, from, cards: inside, moved: false });
      }
      return true;
    }
    if (chosen) setChosen(null);
    return false;
  };

  /** The pointer moving. True while a gesture of this file holds it. */
  const move = (e: ReactPointerEvent): boolean => {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return false;
    if (g.kind === "draw") {
      g.now = toBoard(view, local(e));
      setDraft(spanOf(g.start, g.now));
      return true;
    }
    if (g.kind === "arrow") {
      g.now = toBoard(view, local(e));
      setDrawing({ from: g.from, to: g.now });
      return true;
    }
    const dx = e.clientX - g.start.x, dy = e.clientY - g.start.y;
    if (!g.moved && Math.hypot(dx, dy) < CLICK_SLOP) return true;
    g.moved = true;
    const s = view.scale;
    if (g.kind === "move") {
      setHeld({ id: g.id, rect: sectionMoved(g.from, dx / s, dy / s) });
      if (g.cards.size) d.setPlacing(new Map([...g.cards].map(([id, r]) => [id, movedBy(r, dx / s, dy / s)])));
    } else {
      setHeld({ id: g.id, rect: resizedBy(g.from, g.corner, dx / s, dy / s) });
    }
    return true;
  };

  /** The pointer let go. True when it ends a gesture of this file. */
  const up = (e: ReactPointerEvent): boolean => {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return false;
    gesture.current = null;
    if (g.kind === "draw") {
      setDraft(null);
      d.setTool("select");
      const r = spanOf(g.start, g.now);
      if (r.w * view.scale >= LEAST_DRAWN && r.h * view.scale >= LEAST_DRAWN) addSection({ x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.w), h: Math.round(r.h) });
    } else if (g.kind === "arrow") {
      setDrawing(null);
      d.setTool("select");
      const to = cardAt(d.placed, g.now);
      const taken = state?.doc.arrows ?? [];
      if (to && to.id !== g.from && !taken.some((a) => a.from === g.from && a.to === to.id)) {
        d.send([{ op: "arrow.add", arrows: [{ id: flowId(taken.map((a) => a.id)), from: g.from, to: to.id }] }]);
      }
    } else if (g.moved) {
      const s = sections.find((x) => x.id === g.id);
      const to = held?.id === g.id ? held.rect : null;
      const op = s && to ? sectionOp(s, to) : null;
      const cards = g.kind === "move" && to ? new Map([...g.cards].map(([id, r]) => [id, movedBy(r, to.x - g.from.x, to.y - g.from.y)])) : new Map<string, Rect>();
      d.send([...(op ? [op] : []), ...placeOps(d.cards, cards)]);
    }
    return true;
  };

  /** Escape, or the pointer gone: everything goes back to where it was when the pointer went down. */
  const cancel = (): boolean => {
    const g = gesture.current;
    if (!g) return false;
    gesture.current = null;
    if (d.ground.current?.hasPointerCapture(g.pointer)) d.ground.current.releasePointerCapture(g.pointer);
    setDraft(null); setDrawing(null); setHeld(null); d.setPlacing(null);
    return true;
  };

  /** A double-click on a section's name renames it; on an arrow, it gives the arrow a label. */
  const doubleClick = (): boolean => {
    const p = pressed.current;
    if (!p || readOnly) return false;
    startNaming(p.kind, p.id);
    return true;
  };

  const remove = () => {
    if (!chosen) return;
    d.send([chosen.kind === "section" ? { op: "section.remove", ids: [chosen.id] } : { op: "arrow.remove", ids: [chosen.id] }]);
    setChosen(null);
    focusGround();
  };
  /** The arrows move a chosen section with its cards, a point or ten with ⇧; held, one step when let go. */
  const nudgeBy = (dir: Point, by: number) => {
    if (chosen?.kind !== "section") return;
    const s = sections.find((x) => x.id === chosen.id);
    if (!s) return;
    const n = nudge.current ??= { id: s.id, by: { x: 0, y: 0 }, from: { x: s.x, y: s.y, w: s.w, h: s.h }, cards: new Map(d.cards.filter((c) => cardsInSection(s, [c]).length).map((c) => [c.id, c])) };
    n.by = { x: n.by.x + dir.x * by, y: n.by.y + dir.y * by };
    setHeld({ id: n.id, rect: sectionMoved(n.from, n.by.x, n.by.y) });
    if (n.cards.size) d.setPlacing(new Map([...n.cards].map(([id, r]) => [id, movedBy(r, n.by.x, n.by.y)])));
  };
  const endNudge = () => {
    const n = nudge.current;
    if (!n) return;
    nudge.current = null;
    const s = sections.find((x) => x.id === n.id);
    const op = s && sectionOp(s, sectionMoved(n.from, n.by.x, n.by.y));
    d.send([...(op ? [op] : []), ...placeOps(d.cards, new Map([...n.cards].map(([id, r]) => [id, movedBy(r, n.by.x, n.by.y)])))]);
  };

  /** A key on the board: what it does to the chosen section or arrow, or null when it is not this file's. */
  const key = (chord: string | null): (() => void) | null => {
    if (!chord || naming) return null;
    if (gesture.current && chord === "escape") return () => { cancel(); };
    if (!chosen) return null;
    const dir = DIRECTIONS[chord.replace("shift+", "")];
    if (chord === "escape") return () => { setChosen(null); focusGround(); };
    if (readOnly) return null;
    if (chord === "backspace" || chord === "delete") return remove;
    if (chord === "enter") return () => startNaming(chosen.kind, chosen.id);
    if (dir && chosen.kind === "section") return () => nudgeBy(dir, chord.startsWith("shift+") ? 10 : 1);
    return null;
  };
  const keyUp = (chord: string | null) => { if (chord && DIRECTIONS[chord.replace("shift+", "")]) endNudge(); };

  const commitName = () => {
    if (!naming) return;
    const value = naming.value.trim();
    setNaming(null);
    if (value !== naming.was) {
      d.send([naming.kind === "section" ? { op: "section.set", id: naming.id, fields: { name: value } } : { op: "arrow.set", id: naming.id, label: value }]);
    }
    focusGround();
  };
  const field = (label: string) => (
    <input className="board-flow-field" autoFocus value={naming!.value} aria-label={label} spellCheck={false}
      onChange={(e) => setNaming((n) => (n ? { ...n, value: e.target.value } : n))}
      onBlur={commitName}
      onKeyDown={(e: ReactKeyboardEvent) => {
        if (e.key === "Enter") { e.preventDefault(); commitName(); }
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setNaming(null); focusGround(); }
      }} />
  );

  const chosenCards = d.cards.filter((c) => d.selected.includes(c.id));
  const oneScreen = chosenCards.length === 1 && chosenCards[0]!.kind === "screen" ? chosenCards[0]! : null;
  const cardItems: MenuItem[] = readOnly ? [] : [
    ...(chosenCards.length ? [{ label: "Section from selection", onSelect: () => { const r = sectionAround(chosenCards); if (r) addSection(r); } }] : []),
    ...(oneScreen ? [{
      label: "Duplicate as variant", onSelect: () => d.serial(async () => {
        const texts = await d.refresh([oneScreen.id]);
        const op = variantOp(d.cards, oneScreen.id, texts[oneScreen.id] ?? "");
        if (op) d.setSelected((await d.step([op]))[0]!.cards);
      }),
    }] : []),
  ];

  const titleOf = (id: string) => byId.get(id)?.title || "a card";
  const near = (r: Rect) => !!box && isNear(r, view, box);
  const shownSections = sections.filter((s) => near(placeOf(s)));

  const under: ReactNode = (
    <div className="board-flow-under">
      {shownSections.map((s) => {
        const r = placeOf(s), at = toScreen(view, r);
        const isChosen = chosen?.kind === "section" && chosen.id === s.id;
        const count = cardsInSection(r, d.placed).length;
        const style: CSSProperties = { left: at.x, top: at.y, width: r.w * view.scale, height: r.h * view.scale };
        return (
          <div key={s.id} className="board-section" data-section={s.id} data-chosen={isChosen || undefined} style={style}
            tabIndex={0} role="group" aria-label={`Section ${s.name || "without a name"}, ${count} card${count === 1 ? "" : "s"}`}
            onFocus={(e) => { if (e.target === e.currentTarget) choose("section", s.id); }}>
            {naming?.kind === "section" && naming.id === s.id
              ? <span className="board-section-name" data-naming="">{field("Section name")}</span>
              : <span className="board-section-name" data-section-name="" title={readOnly ? undefined : "Double-click to rename"}>{s.name || "Section"}</span>}
            {isChosen && !readOnly && CORNERS.map((k) => <span key={k} className={`board-section-corner ${k}`} data-section={s.id} data-section-corner={k} />)}
          </div>
        );
      })}
      {draft && (() => {
        const at = toScreen(view, draft);
        return <div className="board-section" data-draft="" style={{ left: at.x, top: at.y, width: draft.w * view.scale, height: draft.h * view.scale }} />;
      })()}
    </div>
  );

  const lines = arrows.flatMap((a) => {
    const route = routes.get(a.id)!;
    if (!near(routeBounds(route.points))) return [];
    return [{ arrow: a, points: onScreen(route, view) }];
  });
  const preview = drawing && byId.get(drawing.from)
    ? onScreen((() => { const to = cardAt(d.placed, drawing.to); return to && to.id !== drawing.from ? arrowRoute(byId.get(drawing.from)!, to) : routeToPoint(byId.get(drawing.from)!, drawing.to); })(), view)
    : null;
  const one = d.selected.length === 1 && d.tool === "select" && !readOnly ? d.placed.find((c) => c.id === d.selected[0]) : undefined;
  const handleAt = one && toScreen(view, { x: one.x + one.w, y: one.y + one.h / 2 });

  const over: ReactNode = box && (
    <div className="board-flow-over">
      <svg className="board-arrows" width={box.w} height={box.h} aria-label="Arrows">
        {lines.map(({ arrow, points }) => (
          <g key={arrow.id} data-arrow={arrow.id} data-chosen={chosen?.kind === "arrow" && chosen.id === arrow.id ? "" : undefined}
            tabIndex={0} role="button" aria-label={`Arrow from ${titleOf(arrow.from)} to ${titleOf(arrow.to)}${arrow.label ? `, ${arrow.label}` : ""}`}
            onFocus={() => choose("arrow", arrow.id)}>
            <path className="board-arrow-line" d={pathOf(points, 4)} />
            <path className="board-arrow-head" d={headOf(points)} />
          </g>
        ))}
        {preview && <g data-drawing=""><path className="board-arrow-line" d={pathOf(preview, 4)} /><path className="board-arrow-head" d={headOf(preview)} /></g>}
      </svg>
      {lines.map(({ arrow, points }) => {
        const isNaming = naming?.kind === "arrow" && naming.id === arrow.id;
        if (!arrow.label && !isNaming) return null;
        const mid = midpoint(points);
        return (
          <span key={arrow.id} className="board-arrow-label" data-chosen={chosen?.kind === "arrow" && chosen.id === arrow.id ? "" : undefined}
            data-naming={isNaming ? "" : undefined} data-room={mid.room} style={{ left: mid.x, top: mid.y }}>
            {isNaming ? field("Arrow label") : arrow.label}
          </span>
        );
      })}
      {one && handleAt && (
        <span className="board-arrow-from" data-arrow-from={one.id} style={{ left: handleAt.x, top: handleAt.y }}
          title="Drag to another card to draw an arrow (A)" aria-hidden="true" />
      )}
    </div>
  );

  return { down, move, up, cancel, doubleClick, key, keyUp, cardItems, under, over };
}
