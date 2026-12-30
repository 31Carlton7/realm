import type { BoardOp } from "@realm/contracts";
import type { Point, Rect } from "./board-geometry";

/** Where a page said a component would land: the element it goes into, its place there, and the line drawn. */
export type Spot = { into: string | null; at: number | null; line: Rect };

/** A screen made for a component dropped on the ground: a phone's width, centred on the drop. */
export const NEW_SCREEN = { w: 390, h: 300 };
export const newScreenBox = (at: Point): Rect => ({ x: Math.round(at.x - NEW_SCREEN.w / 2), y: Math.round(at.y - NEW_SCREEN.h / 2), ...NEW_SCREEN });

/**
 * The one op that puts `component` (`lib/Name`) where it was pressed or dropped: into a screen at the
 * page's spot, or at its end when there is none; or, on the ground, a new screen holding only it.
 */
export function dropOps(component: string, to: { card: string; spot: Spot | null } | { at: Point }): BoardOp[] {
  if ("card" in to) {
    return [{ op: "card.component", id: to.card, insert: { component, into: to.spot?.into ?? null, at: to.spot?.at ?? null } }];
  }
  const name = component.slice(component.indexOf("/") + 1);
  return [{ op: "card.add", cards: [{ card: { kind: "screen", title: name, ...newScreenBox(to.at), z: 0, by: "you", rev: 1 }, body: `<div data-rc="${component.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}"></div>\n` }] }];
}
