import { variantTitle, type BoardCard, type BoardOp, type BoardSection } from "@realm/contracts";
import { COPY_GAP } from "./board-arrange";
import { toScreen, type Point, type Rect, type View } from "./board-geometry";

/**
 * Sections, arrows and variants as numbers: where an arrow runs between two cards, how near a point is
 * to it, and the ops a variant or a section's move writes. Pure, so each rule is tested without a window.
 */

export type Side = "left" | "right" | "top" | "bottom";
/** How far an arrow keeps from the cards it joins, in board units. */
export const ARROW_CLEAR = 10;
/** How far an arrow goes out past two cards that touch before it turns back, in board units. */
export const ARROW_STUB = 32;
/** The radius of an arrow's bends, in the ground's pixels, the same at any zoom. */
export const ARROW_BEND = 12;
/** How near the pointer must be to an arrow to choose it, in the ground's pixels. */
export const ARROW_REACH = 6;

export type Route = {
  /** The bends from the first card to the second, in board units, ending at the arrow's tip. */
  points: Point[];
  from: Side;
  to: Side;
};

const centre = (r: Rect): Point => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

/** Where along each end's side an arrow leaves and meets: 0 is the side's top or left, 1 its bottom or right. */
export type Along = { from: number; to: number };
const MIDDLE: Along = { from: 0.5, to: 0.5 };

/** A point `t` of the way along a card's side, `out` board units off it. */
function sidePoint(r: Rect, side: Side, out: number, t = 0.5): Point {
  const x = r.x + r.w * t, y = r.y + r.h * t;
  switch (side) {
    case "left": return { x: r.x - out, y };
    case "right": return { x: r.x + r.w + out, y };
    case "top": return { x, y: r.y - out };
    case "bottom": return { x, y: r.y + r.h + out };
  }
}

/**
 * The way from card `a` to card `b`. Cards apart leave and meet at the sides that face each other,
 * with one bend half way when they are not level. Cards that touch or overlap have no facing sides
 * clear enough, so the arrow goes out over both (side by side) or beside both (one over the other)
 * and comes back in, which keeps it off both cards.
 */
export function arrowRoute(a: Rect, b: Rect, along: Along = MIDDLE): Route {
  const ca = centre(a), cb = centre(b);
  const hgap = Math.max(b.x - (a.x + a.w), a.x - (b.x + b.w));
  const vgap = Math.max(b.y - (a.y + a.h), a.y - (b.y + b.h));
  const clear = 2 * ARROW_CLEAR;
  if (hgap >= vgap) {
    if (hgap >= clear) {
      const from: Side = cb.x >= ca.x ? "right" : "left", to: Side = from === "right" ? "left" : "right";
      const p = sidePoint(a, from, ARROW_CLEAR, along.from), q = sidePoint(b, to, ARROW_CLEAR, along.to);
      const mx = (p.x + q.x) / 2;
      return { from, to, points: p.y === q.y ? [p, q] : [p, { x: mx, y: p.y }, { x: mx, y: q.y }, q] };
    }
    // Side by side and touching: over the top of both.
    const p = sidePoint(a, "top", ARROW_CLEAR, along.from), q = sidePoint(b, "top", ARROW_CLEAR, along.to);
    const y = Math.min(a.y, b.y) - ARROW_STUB;
    return { from: "top", to: "top", points: [p, { x: p.x, y }, { x: q.x, y }, q] };
  }
  if (vgap >= clear) {
    const from: Side = cb.y >= ca.y ? "bottom" : "top", to: Side = from === "bottom" ? "top" : "bottom";
    const p = sidePoint(a, from, ARROW_CLEAR, along.from), q = sidePoint(b, to, ARROW_CLEAR, along.to);
    const my = (p.y + q.y) / 2;
    return { from, to, points: p.x === q.x ? [p, q] : [p, { x: p.x, y: my }, { x: q.x, y: my }, q] };
  }
  // One over the other and touching: out beside both, on the right.
  const p = sidePoint(a, "right", ARROW_CLEAR, along.from), q = sidePoint(b, "right", ARROW_CLEAR, along.to);
  const x = Math.max(a.x + a.w, b.x + b.w) + ARROW_STUB;
  return { from: "right", to: "right", points: [p, { x, y: p.y }, { x, y: q.y }, q] };
}

/**
 * Every arrow's way at once. Arrows that leave or meet the same side of one card share it out evenly,
 * in the order of the cards at their other ends, so two never meet at one point or cross there.
 */
export function arrowRoutes(arrows: readonly { id: string; from: string; to: string }[], cards: ReadonlyMap<string, Rect>): Map<string, Route> {
  const first = new Map(arrows.map((a) => [a.id, arrowRoute(cards.get(a.from)!, cards.get(a.to)!)]));
  const ends = new Map<string, { id: string; end: keyof Along; at: number }[]>();
  for (const a of arrows) {
    const r = first.get(a.id)!;
    for (const [end, card, side, other] of [["from", a.from, r.from, a.to], ["to", a.to, r.to, a.from]] as const) {
      const c = centre(cards.get(other)!);
      const key = `${card} ${side}`;
      ends.set(key, [...(ends.get(key) ?? []), { id: a.id, end, at: side === "left" || side === "right" ? c.y : c.x }]);
    }
  }
  const along = new Map(arrows.map((a) => [a.id, { ...MIDDLE }]));
  for (const shared of ends.values()) {
    if (shared.length < 2) continue;
    shared.sort((p, q) => p.at - q.at).forEach((e, i) => { along.get(e.id)![e.end] = (i + 1) / (shared.length + 1); });
  }
  return new Map(arrows.map((a) => {
    const t = along.get(a.id)!;
    return [a.id, t.from === 0.5 && t.to === 0.5 ? first.get(a.id)! : arrowRoute(cards.get(a.from)!, cards.get(a.to)!, t)];
  }));
}

/** The way from a card's facing side to a point the pointer holds, while an arrow is being drawn. */
export function routeToPoint(a: Rect, p: Point): Route {
  return arrowRoute(a, { x: p.x, y: p.y, w: 0.001, h: 0.001 });
}

/** The route drawn on the ground: its bends in the ground's pixels, with points that repeat dropped. */
export const onScreen = (r: Route, v: View): Point[] =>
  r.points.map((p) => toScreen(v, p)).filter((p, i, all) => i === 0 || Math.hypot(p.x - all[i - 1]!.x, p.y - all[i - 1]!.y) > 0.5);

/**
 * An SVG path through the points with soft bends: each corner a quarter curve of `ARROW_BEND`, or
 * less where the legs beside it are short. The line stops short of the tip by `trim` pixels, under
 * the head.
 */
export function pathOf(points: readonly Point[], trim = 0): string {
  if (points.length < 2) return "";
  const pts = points.map((p) => ({ ...p }));
  const last = pts[pts.length - 1]!, before = pts[pts.length - 2]!;
  const len = Math.hypot(last.x - before.x, last.y - before.y);
  if (trim > 0 && len > trim) {
    last.x -= ((last.x - before.x) / len) * trim;
    last.y -= ((last.y - before.y) / len) * trim;
  }
  let d = `M${r1(pts[0]!.x)},${r1(pts[0]!.y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i - 1]!, c = pts[i]!, n = pts[i + 1]!;
    const into = Math.hypot(c.x - p.x, c.y - p.y), out = Math.hypot(n.x - c.x, n.y - c.y);
    const r = Math.min(ARROW_BEND, into / 2, out / 2);
    if (r < 0.5) { d += `L${r1(c.x)},${r1(c.y)}`; continue; }
    const a = { x: c.x - ((c.x - p.x) / into) * r, y: c.y - ((c.y - p.y) / into) * r };
    const b = { x: c.x + ((n.x - c.x) / out) * r, y: c.y + ((n.y - c.y) / out) * r };
    d += `L${r1(a.x)},${r1(a.y)}Q${r1(c.x)},${r1(c.y)} ${r1(b.x)},${r1(b.y)}`;
  }
  return `${d}L${r1(pts[pts.length - 1]!.x)},${r1(pts[pts.length - 1]!.y)}`;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

/** The head at the tip: a small triangle pointing along the last leg, in the ground's pixels. */
export function headOf(points: readonly Point[], size = 8): string {
  if (points.length < 2) return "";
  const tip = points[points.length - 1]!, from = points[points.length - 2]!;
  const len = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
  const ux = (tip.x - from.x) / len, uy = (tip.y - from.y) / len;
  const bx = tip.x - ux * size, by = tip.y - uy * size, half = size * 0.55;
  return `M${r1(tip.x)},${r1(tip.y)}L${r1(bx - uy * half)},${r1(by + ux * half)}L${r1(bx + uy * half)},${r1(by - ux * half)}Z`;
}

/** The point half way along the route, where its label goes, the length of the straight run it is on, and whether that run goes up or down. */
export function midpoint(points: readonly Point[]): Point & { room: number; upright: boolean } {
  const legs = points.slice(1).map((p, i) => Math.hypot(p.x - points[i]!.x, p.y - points[i]!.y));
  let left = legs.reduce((s, l) => s + l, 0) / 2;
  for (let i = 0; i < legs.length; i++) {
    if (left <= legs[i]! || i === legs.length - 1) {
      const t = legs[i]! ? Math.min(1, left / legs[i]!) : 0, p = points[i]!, q = points[i + 1]!;
      return { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t, room: legs[i]!, upright: Math.abs(q.y - p.y) > Math.abs(q.x - p.x) };
    }
    left -= legs[i]!;
  }
  return { ...(points[0] ?? { x: 0, y: 0 }), room: 0, upright: false };
}

/** How far a point is from the route's nearest leg. */
export function distanceTo(points: readonly Point[], p: Point): number {
  let best = Infinity;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy)));
  }
  return best;
}

/** The rectangle round a route's points, for telling whether it is near the view. */
export function routeBounds(points: readonly Point[]): Rect {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x || 1, h: Math.max(...ys) - y || 1 };
}

/** The top card under a board point, or null. `cards` are in their order on the board, back to front. */
export function cardAt<C extends Rect & { id: string }>(cards: readonly C[], p: Point): C | null {
  for (let i = cards.length - 1; i >= 0; i--) {
    const c = cards[i]!;
    if (p.x >= c.x && p.x <= c.x + c.w && p.y >= c.y && p.y <= c.y + c.h) return c;
  }
  return null;
}

/** A section's place moved, on whole board units. */
export const sectionMoved = (s: Rect, dx: number, dy: number): Rect => ({ x: Math.round(s.x + dx), y: Math.round(s.y + dy), w: s.w, h: s.h });

/** The `section.set` of a section's new place, naming only what changed, or null when nothing did. */
export function sectionOp(s: BoardSection, to: Rect): BoardOp | null {
  const fields: Partial<Rect> = {};
  for (const k of ["x", "y", "w", "h"] as const) if (to[k] !== s[k]) fields[k] = to[k];
  return Object.keys(fields).length ? { op: "section.set", id: s.id, fields } : null;
}

/** Six hex characters, as the board names a section or an arrow it makes. */
export function flowId(taken: readonly string[]): string {
  for (;;) {
    const id = [...crypto.getRandomValues(new Uint8Array(3))].map((b) => b.toString(16).padStart(2, "0")).join("");
    if (!taken.includes(id)) return id;
  }
}

/** What the board gives each card itself, so a variant does not copy it. */
const OWN = new Set(["id", "rev", "by", "file", "uses"]);

/**
 * A `card.add` of a variant of a screen: a copy of it, named with the next letter ("Sign in B", then
 * C), right of the original and the variants of it already on its row, and naming the card it is a
 * variant of. A variant of a variant is one of the original's.
 */
export function variantOp(cards: readonly BoardCard[], id: string, text: string): BoardOp | null {
  const card = cards.find((c) => c.id === id);
  if (!card) return null;
  const root = cards.find((c) => c.id === card.of) ?? card;
  const family = cards.filter((c) => c.id === root.id || c.of === root.id);
  const row = family.filter((c) => c.y < card.y + card.h && c.y + c.h > card.y);
  const right = Math.max(...row.map((c) => c.x + c.w));
  const fields = Object.fromEntries(Object.entries(card).filter(([k]) => !OWN.has(k)));
  return {
    op: "card.add",
    cards: [{
      card: { ...fields, kind: card.kind, of: root.id, title: variantTitle(root.title, cards.map((c) => c.title)), x: right + COPY_GAP, y: card.y, w: card.w, h: card.h, z: Math.max(...cards.map((c) => c.z)) + 1 },
      body: text,
    }],
  } as BoardOp;
}
