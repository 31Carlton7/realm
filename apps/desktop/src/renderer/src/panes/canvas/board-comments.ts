import type { BoardCard, CommentThread } from "@realm/contracts";
import { askPlace } from "./board-ask";
import { toScreen, type Box, type Point, type Rect, type View } from "./board-geometry";

/** A pin's size on the screen, the same at every zoom, and how far a card's own pin sits in from its corner. */
export const PIN = 24;
export const PIN_INSET = 8;

/** Where each pinned element of a screen is in its page, by selector: a rect, or null once the page no longer has it. */
export type Places = ReadonlyMap<string, Rect | null>;

export const shownMessages = (t: CommentThread) => t.messages.filter((m) => !m.retracted);
export const selectorOf = (t: CommentThread): string | null => (t.at && "selector" in t.at ? String(t.at.selector) : null);

/**
 * Where a thread's pin stands, in board points, and whether the element it was put on has gone. On an
 * element: that element's top right corner, from where the page says it is, else from where it was
 * when the thread was opened. On a point of the card: that point. Otherwise, or when the element has
 * gone, the card's top right corner. Always inside the card, so a pin never covers the name over it.
 */
export function pinPlace(t: CommentThread, card: Rect, places: Places | undefined): { at: Point; gone: boolean } {
  const corner = { x: card.x + card.w, y: card.y };
  const selector = selectorOf(t);
  const given = t.at && typeof t.at.x === "number" && typeof t.at.y === "number" ? { x: card.x + t.at.x, y: card.y + t.at.y } : null;
  let at = given ?? corner;
  let gone = false;
  if (selector) {
    const r = places?.get(selector);
    if (r === null) { at = corner; gone = true; }
    else if (r) at = { x: card.x + r.x + r.w, y: card.y + r.y };
  }
  return { at: { x: Math.min(Math.max(at.x, card.x), card.x + card.w), y: Math.min(Math.max(at.y, card.y), card.y + card.h) }, gone };
}

/** A pin's box on the ground: round its point, pulled inside the card's top right so it covers neither the card's edge nor its name. */
export function pinBox(at: Point, card: Rect, view: View): Rect {
  const p = toScreen(view, at), c = toScreen(view, card);
  const right = c.x + card.w * view.scale - PIN_INSET, top = c.y + PIN_INSET;
  const x = Math.min(p.x - PIN / 2, right - PIN), y = Math.max(p.y - PIN / 2, top);
  return { x: Math.max(x, c.x + PIN_INSET), y, w: PIN, h: PIN };
}

/** An element of a card's page, in the ground's pixels. */
export function elementBox(element: Rect, card: Rect, view: View): Rect {
  const p = toScreen(view, { x: card.x + element.x, y: card.y + element.y });
  return { x: p.x, y: p.y, w: element.w * view.scale, h: element.h * view.scale };
}

/**
 * Where a comment's box opens: under or over the whole element it is on, so it never covers what is being
 * talked about. Beside its pin when the element leaves room on neither side, and on a point of a card.
 */
export function commentPlace(pin: Rect, element: Rect | null, size: { w: number; h: number }, ground: Box): Point {
  if (element) {
    const y = Math.min(element.y, pin.y);
    const h = Math.max(element.y + element.h, pin.y + pin.h) - y;
    const at = askPlace({ x: element.x, y, w: element.w, h }, size, ground);
    if (at.y >= y + h || at.y + size.h <= y) return { x: at.x, y: at.y };
  }
  const at = askPlace({ ...pin, x: pin.x + pin.w + 8, w: 0 }, size, ground);
  return { x: at.x, y: at.y };
}

export type Pin = { thread: CommentThread; box: Rect; gone: boolean };
/** Pins that stand on one another at this zoom, drawn as one with a count. */
export type Gathered = { pins: Pin[]; box: Rect };

/** Pins closer than a pin's width are gathered into one, in the order given, so the first one's place leads. */
export function gather(pins: readonly Pin[]): Gathered[] {
  const out: Gathered[] = [];
  for (const pin of pins) {
    const near = out.find((g) => Math.abs(g.box.x - pin.box.x) < PIN && Math.abs(g.box.y - pin.box.y) < PIN);
    if (near) near.pins.push(pin);
    else out.push({ pins: [pin], box: pin.box });
  }
  return out;
}

/** The threads a board shows: on a card still there. Open ones get pins; resolved ones only a row. */
export const onBoard = (threads: readonly CommentThread[], cards: readonly BoardCard[]) =>
  threads.filter((t) => cards.some((c) => c.id === t.card));

/** When this window last read each thread of a board: the time of the newest message seen. Kept on this Mac, never in the board. */
export type Seen = Record<string, number>;
const SEEN_KEY = "realm.boards.comments-seen";

export function readSeen(board: string): Seen {
  try {
    return (JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}") as Record<string, Seen>)[board] ?? {};
  } catch {
    return {};
  }
}

export function writeSeen(board: string, seen: Seen): void {
  let all: Record<string, Seen> = {};
  try { all = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "{}") as Record<string, Seen>; } catch { /* a broken entry is written over */ }
  all[board] = seen;
  localStorage.setItem(SEEN_KEY, JSON.stringify(all));
}

/** An answer from anyone but you, newer than what this window last read of the thread. */
export const isUnread = (t: CommentThread, seen: Seen): boolean =>
  shownMessages(t).some((m) => m.by !== "you" && m.at > (seen[t.id] ?? 0));

/** The newest message's time, which is what reading a thread marks as seen. */
export const newestAt = (t: CommentThread): number => Math.max(0, ...shownMessages(t).map((m) => m.at));

/** The list's order: unread first, then the newest. */
export const listOrder = (threads: readonly CommentThread[], seen: Seen): CommentThread[] =>
  [...threads].sort((a, b) => Number(isUnread(b, seen)) - Number(isUnread(a, seen)) || newestAt(b) - newestAt(a));

/** The first words of a thread, for its row. */
export function firstWords(t: CommentThread, max = 80): string {
  const text = (shownMessages(t)[0]?.text ?? "").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** A card's name, as the Ask box gives it. */
export const cardName = (c: Pick<BoardCard, "title" | "kind">): string => c.title || c.kind[0]!.toUpperCase() + c.kind.slice(1);

/**
 * The open threads as a draft for the session beside the board: the board's path, each thread's card and
 * element, and who said what. The person sends it, or not.
 */
export function askDraft(board: string, threads: readonly CommentThread[], cards: readonly BoardCard[]): string {
  const lines = [`Comments on the board ${board}:`];
  for (const t of threads) {
    const card = cards.find((c) => c.id === t.card);
    const selector = selectorOf(t);
    lines.push(`- On ${card ? `"${cardName(card)}" (card ${card.id})` : `card ${t.card}`}${selector ? `, at \`${selector}\`` : ""}, thread ${t.id}:`);
    for (const m of shownMessages(t)) lines.push(`  ${m.by}: ${m.text.replace(/\n+/g, " ")}`);
  }
  lines.push("Answer each on the board with comment_reply, and resolve the ones you have done.");
  return lines.join("\n");
}
