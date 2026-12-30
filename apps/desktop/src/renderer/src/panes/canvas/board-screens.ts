import { USER_IMPORT, type BoardCard, type BoardLibrary } from "@realm/contracts";
import type { Box, Rect, View } from "./board-geometry";
import { thisComputer } from "../../platform";

/** Each live screen is a page of its own, about 23 MB. Eleven at once still pan at 120 frames a second on an M4 Pro (`scripts/canvas-perf.mjs`). */
export const MAX_LIVE_SCREENS = 11;
/** Under this zoom a screen is too small to use, and shows its picture. */
export const LIVE_SCREEN_SCALE = 0.4;

type Screen = Rect & { id: string };

/** How much of the card the ground shows, in the ground's pixels. */
function shownArea(c: Rect, v: View, box: Box): number {
  const x0 = Math.max(0, c.x * v.scale + v.left), x1 = Math.min(box.w, (c.x + c.w) * v.scale + v.left);
  const y0 = Math.max(0, c.y * v.scale + v.top), y1 = Math.min(box.h, (c.y + c.h) * v.scale + v.top);
  return Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
}

/**
 * The screens that run their page: those on the ground at 40% or more, the most shown first, and
 * never more than `MAX_LIVE_SCREENS`. `wanted` (the one in use, the hovered one, the chosen ones) go
 * ahead of the rest whatever the zoom, so hovering or choosing one wakes it and the least shown sleeps.
 */
export function liveScreens(screens: readonly Screen[], v: View, box: Box, wanted: readonly string[]): Set<string> {
  const shown = screens.map((c) => ({ id: c.id, area: shownArea(c, v, box) })).filter((s) => s.area > 0);
  const first = wanted.filter((id) => shown.some((s) => s.id === id));
  const rest = v.scale < LIVE_SCREEN_SCALE ? [] : shown.filter((s) => !first.includes(s.id)).sort((a, b) => b.area - a.area).map((s) => s.id);
  return new Set([...new Set(first), ...rest].slice(0, MAX_LIVE_SCREENS));
}

/** What the save panel says over a picture of a screen that uses a library brought in for this computer only. */
export const licensedHereNote = (): string => `This picture holds parts licensed for use on ${thisComputer()} only.`;

/** Whether the screen uses a component of a library marked `user-import`. */
export function licensedHereOnly(card: Pick<BoardCard, "uses">, libraries: readonly BoardLibrary[]): boolean {
  return (card.uses ?? []).some((u) => libraries.some((l) => l.id === u.component.split("/")[0] && l.license.scope === USER_IMPORT));
}

/** A screen's picture's file name: its title, with nothing in it that names a folder. */
export function pictureName(title: string): string {
  const name = title.replace(/[/:\\]/g, "-").trim();
  return `${name || "Screen"}.png`;
}
