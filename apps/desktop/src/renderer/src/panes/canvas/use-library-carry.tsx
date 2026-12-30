import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import type { BoardApplyResult, BoardCard, BoardOp, LibraryListing } from "@realm/contracts";
import { rpc } from "../../rpc/client";
import { toBoard, toScreen, type Point, type Rect, type View } from "./board-geometry";
import { CLICK_SLOP } from "./board-arrange";
import { dropOps, newScreenBox, type Spot } from "./library-drop";

/** Where a carried component would land: a screen and its spot in the page, the ground at a point, or nowhere. */
type Target = { kind: "screen"; card: string; spot: Spot | null } | { kind: "ground"; at: Point } | null;

/**
 * Putting a library's component on the board from the Library column. A press puts it at the end of
 * the chosen screen, or on a new screen in the middle of the view; carried, it goes into the element
 * of a live screen's page under the pointer, with the page's line showing where, at the end of a
 * screen that is asleep, or on a new screen where it is dropped on the ground. Each is one op, so one
 * undo step. `libraries` is read while `open`, and again each time `reread` moves.
 */
export function useLibraryCarry({ open, reread, spaceId, board, ground, view, cards, live, selected, readOnly, tellPage, send, select }: {
  open: boolean; reread?: number; spaceId: string; board: string;
  ground: RefObject<HTMLDivElement | null>; view: View; cards: readonly BoardCard[]; live: ReadonlySet<string>; selected: readonly string[]; readOnly: boolean;
  tellPage: (card: string, x: number, y: number) => void;
  send: (ops: BoardOp[], then?: (results: BoardApplyResult[]) => void) => void;
  select: (ids: string[]) => void;
}) {
  const [libraries, setLibraries] = useState<{ libraries: LibraryListing[]; notices: string[] } | null>(null);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    rpc().call("canvas.libraries", { spaceId, board }).then((r) => { if (alive) setLibraries(r); }, () => { if (alive) setLibraries({ libraries: [], notices: [] }); });
    return () => { alive = false; };
  }, [open, reread, spaceId, board]);

  const [carried, setCarried] = useState<{ component: string; x: number; y: number } | null>(null);
  const [target, setTarget] = useState<Target>(null);
  const latest = useRef({ view, cards, live, selected, target });
  latest.current = { view, cards, live, selected, target };

  const chosenScreen = (): string | null => {
    const { selected: ids, cards: all } = latest.current;
    return ids.length === 1 && all.some((c) => c.id === ids[0] && c.kind === "screen" && c.file) ? ids[0]! : null;
  };
  const middle = (): Point => {
    const el = ground.current, v = latest.current.view;
    return toBoard(v, { x: (el?.clientWidth ?? 0) / 2, y: (el?.clientHeight ?? 0) / 2 });
  };
  const land = (component: string, to: Target) => {
    const ops = dropOps(component, to?.kind === "screen" ? { card: to.card, spot: to.spot } : { at: to?.kind === "ground" ? to.at : middle() });
    send(ops, (results) => select(results[0]?.cards.slice(0, 1) ?? []));
  };

  const put = (component: string) => {
    if (readOnly) return;
    const card = chosenScreen();
    land(component, card ? { kind: "screen", card, spot: null } : null);
  };

  /** Where the pointer is over the board, said to the page under it when that is a live screen's. */
  const aim = (x: number, y: number): Target => {
    const el = ground.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (x < r.left || x > r.right || y < r.top || y > r.bottom) return null;
    const { view: v, cards: all, live: awake, target: was } = latest.current;
    const id = document.elementFromPoint(x, y)?.closest<HTMLElement>(".board-card")?.dataset.card;
    const card = id ? all.find((c) => c.id === id) : undefined;
    const at = toBoard(v, { x: x - r.left, y: y - r.top });
    if (!card) return { kind: "ground", at };
    if (card.kind !== "screen" || !card.file) return null;
    if (awake.has(card.id)) tellPage(card.id, at.x - card.x, at.y - card.y);
    return { kind: "screen", card: card.id, spot: was?.kind === "screen" && was.card === card.id ? was.spot : null };
  };

  const carry = (component: string, e: ReactPointerEvent) => {
    if (e.button !== 0 || readOnly) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).focus({ preventScroll: true });
    const start = { x: e.clientX, y: e.clientY };
    let moved = false;
    const move = (m: PointerEvent) => {
      if (!moved && Math.hypot(m.clientX - start.x, m.clientY - start.y) < CLICK_SLOP) return;
      moved = true;
      setCarried({ component, x: m.clientX, y: m.clientY });
      setTarget(aim(m.clientX, m.clientY));
    };
    const end = (u: { type: string }) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("keydown", escape, true);
      const to = latest.current.target;
      setCarried(null);
      setTarget(null);
      if (!moved) { put(component); return; }
      if (u.type === "pointerup" && to) land(component, to);
    };
    const cancel = () => { moved = true; latest.current.target = null; end({ type: "pointercancel" }); };
    const escape = (k: KeyboardEvent) => { if (k.key === "Escape") { k.preventDefault(); k.stopPropagation(); cancel(); } };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("keydown", escape, true);
  };

  /** A page's answer to where the component would land; one from a screen no longer under the pointer is dropped. */
  const spotted = (card: string, spot: Spot | null) => {
    setTarget((t) => (t?.kind === "screen" && t.card === card ? { ...t, spot } : t));
  };

  const component = (ref: string): LibraryListing["components"][number] | null => {
    const slash = ref.indexOf("/");
    const lib = libraries?.libraries.find((l) => l.id === ref.slice(0, slash));
    return lib?.components.find((c) => c.name === ref.slice(slash + 1)) ?? null;
  };

  let marks: ReactNode = null;
  if (carried && target?.kind === "screen" && target.spot) {
    const card = cards.find((c) => c.id === target.card);
    if (card) {
      const line = target.spot.line, at = toScreen(view, { x: card.x + line.x, y: card.y + line.y });
      marks = <div className="board-drop-line" style={{ left: at.x, top: at.y, width: Math.max(2, line.w * view.scale), height: Math.max(2, line.h * view.scale) }} />;
    }
  } else if (carried && target?.kind === "screen") {
    const card = cards.find((c) => c.id === target.card);
    if (card) {
      const at = toScreen(view, { x: card.x, y: card.y + card.h });
      marks = <div className="board-drop-line" style={{ left: at.x, top: at.y - 2, width: card.w * view.scale, height: 2 }} />;
    }
  } else if (carried && target?.kind === "ground") {
    const box: Rect = newScreenBox(target.at), at = toScreen(view, box);
    marks = <div className="board-drop-ground" style={{ left: at.x, top: at.y, width: box.w * view.scale, height: box.h * view.scale }} />;
  }
  const ghost = carried ? <div className="board-carry" style={{ left: carried.x, top: carried.y }}>{carried.component.split("/").slice(1).join("/")}</div> : null;

  return { libraries, put, carry, spotted, component, marks, ghost, carrying: carried !== null };
}
