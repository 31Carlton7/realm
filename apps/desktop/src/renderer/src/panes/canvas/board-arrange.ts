import type { BoardCard, BoardOp } from "@realm/contracts";
import type { Point, Rect } from "./board-geometry";

/**
 * Arranging cards, as numbers: what a box takes in, where a drag or a corner leaves a card, and the
 * ops that write it. Pure, so each rule is tested without a window.
 */

export type Corner = "tl" | "tr" | "bl" | "br";
export const CORNERS: readonly Corner[] = ["tl", "tr", "bl", "br"];

/** The least a corner can make a card, in board units: room for a label's worth of face. */
export const MIN_SIDE = 48;
/** How far a press may travel and still be a click, in the ground's pixels. */
export const CLICK_SLOP = 3;
/** The space a copy keeps from its original, beside it, in board units. */
export const COPY_GAP = 32;

/** The rectangle two points span, whichever way the box was drawn. */
export function spanOf(a: Point, b: Point): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}

const meets = (a: Rect, b: Rect): boolean => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

/** The cards a box touches, in their order on the board. */
export const cardsInBox = <C extends Rect & { id: string }>(cards: readonly C[], box: Rect): string[] =>
  cards.filter((c) => meets(c, box)).map((c) => c.id);

/** `ids` with `id` taken away when it is there, and added when it is not. */
export const toggled = (ids: readonly string[], id: string): string[] =>
  ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];

/** A card moved by a distance, on whole board units, so the numbers in board.json stay whole. */
export const movedBy = (r: Rect, dx: number, dy: number): Rect => ({ ...r, x: Math.round(r.x + dx), y: Math.round(r.y + dy) });

/** A card with one corner dragged by a distance: the opposite corner stays, and no side goes under `MIN_SIDE`. */
export function resizedBy(r: Rect, corner: Corner, dx: number, dy: number): Rect {
  const left = corner === "tl" || corner === "bl", top = corner === "tl" || corner === "tr";
  const w = Math.max(MIN_SIDE, Math.round(left ? r.w - dx : r.w + dx));
  const h = Math.max(MIN_SIDE, Math.round(top ? r.h - dy : r.h + dy));
  return { x: left ? r.x + r.w - w : r.x, y: top ? r.y + r.h - h : r.y, w, h };
}

/** One `card.set` per card whose place or size is not what the board holds, naming only what changed. */
export function placeOps(cards: readonly BoardCard[], to: ReadonlyMap<string, Rect>): BoardOp[] {
  const ops: BoardOp[] = [];
  for (const c of cards) {
    const r = to.get(c.id);
    if (!r) continue;
    const fields: Partial<Rect> = {};
    for (const k of ["x", "y", "w", "h"] as const) if (r[k] !== c[k]) fields[k] = r[k];
    if (Object.keys(fields).length > 0) ops.push({ op: "card.set", id: c.id, fields });
  }
  return ops;
}

/**
 * The selected cards brought in front of every other card, or sent behind them, keeping their order
 * among themselves. One `card.set` of `z` for each card that moves.
 */
export function orderOps(cards: readonly BoardCard[], ids: readonly string[], to: "front" | "back"): BoardOp[] {
  const chosen = cards.filter((c) => ids.includes(c.id)).sort((a, b) => a.z - b.z);
  const rest = cards.filter((c) => !ids.includes(c.id)).map((c) => c.z);
  if (chosen.length === 0 || rest.length === 0) return [];
  const start = to === "front" ? Math.max(...rest) + 1 : Math.min(...rest) - chosen.length;
  return chosen.flatMap((c, i) => (c.z === start + i ? [] : [{ op: "card.set" as const, id: c.id, fields: { z: start + i } }]));
}

/** What a card's copy is made of: every field but those the board gives each card itself. */
const OWN = new Set(["id", "rev", "by", "file"]);

/**
 * A `card.add` of a copy of each card, beside it on the right and in front of everything. A note or a
 * screen takes its text along into a file of its own; a picture shares its original's file, which the
 * bin keeps while any card still names it.
 */
export function duplicateOp(cards: readonly BoardCard[], ids: readonly string[], texts: Readonly<Record<string, string>>): BoardOp | null {
  const chosen = cards.filter((c) => ids.includes(c.id)).sort((a, b) => a.z - b.z);
  if (chosen.length === 0) return null;
  const top = Math.max(...cards.map((c) => c.z));
  return {
    op: "card.add",
    cards: chosen.map((c, i) => {
      const fields = Object.fromEntries(Object.entries(c).filter(([k]) => !OWN.has(k)));
      const card = { ...fields, kind: c.kind, x: c.x + c.w + COPY_GAP, y: c.y, w: c.w, h: c.h, z: top + 1 + i, title: c.title };
      const hasText = c.kind === "note" || c.kind === "screen";
      return hasText ? { card, body: texts[c.id] ?? "" } : { card: c.file ? { ...card, file: c.file } : card };
    }),
  } as BoardOp;
}
