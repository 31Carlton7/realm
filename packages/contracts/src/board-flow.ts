import { BoardSectionSchema, type BoardArrow, type BoardCard, type BoardSection, type KeptSection } from "./canvas";

/**
 * The rules a board's sections and arrows follow, shared by the board on screen and the agent's tools
 * so both name the same cards as a section's and draw the same arrows.
 */

type Rect = { x: number; y: number; w: number; h: number };

/** How far a section drawn round cards stands out from them, in board units: room for their names. */
export const SECTION_PAD = 48;

/** Whether more than half of a card lies inside the section. */
export function inSection(section: Rect, card: Rect): boolean {
  const w = Math.min(section.x + section.w, card.x + card.w) - Math.max(section.x, card.x);
  const h = Math.min(section.y + section.h, card.y + card.h) - Math.max(section.y, card.y);
  return w > 0 && h > 0 && w * h > (card.w * card.h) / 2;
}

/** The ids of the cards in a section, in their order on the board. */
export const cardsInSection = (section: Rect, cards: readonly (Rect & { id: string })[]): string[] =>
  cards.filter((c) => inSection(section, c)).map((c) => c.id);

/** The section drawn round these cards, `SECTION_PAD` out from them, or null for none. */
export function sectionAround(cards: readonly Rect[]): Rect | null {
  if (!cards.length) return null;
  const x0 = Math.min(...cards.map((c) => c.x)), y0 = Math.min(...cards.map((c) => c.y));
  const x1 = Math.max(...cards.map((c) => c.x + c.w)), y1 = Math.max(...cards.map((c) => c.y + c.h));
  return { x: Math.round(x0 - SECTION_PAD), y: Math.round(y0 - SECTION_PAD), w: Math.round(x1 - x0 + 2 * SECTION_PAD), h: Math.round(y1 - y0 + 2 * SECTION_PAD) };
}

/** The arrows that are drawn: both ends on the board, and not a card to itself. */
export function shownArrows(arrows: readonly BoardArrow[], cards: readonly Pick<BoardCard, "id">[]): BoardArrow[] {
  const ids = new Set(cards.map((c) => c.id));
  return arrows.filter((a) => a.from !== a.to && ids.has(a.from) && ids.has(a.to));
}

/** The sections that are drawn: those with a whole place. The rest stay in the file as they are. */
export const shownSections = (sections: readonly KeptSection[]): BoardSection[] =>
  sections.flatMap((s) => { const r = BoardSectionSchema.safeParse(s); return r.success ? [r.data] : []; });

/** The next letter for a variant of `title` among the titles already on the board: "Sign in B", then C. */
export function variantTitle(title: string, taken: readonly string[]): string {
  const base = title.trim() || "Screen";
  for (let i = 1; ; i++) {
    const name = `${base} ${i < 26 ? String.fromCharCode(65 + i) : i + 1}`;
    if (!taken.includes(name)) return name;
  }
}

/** The sections, each with the ids of the cards in it, as an agent reads them. */
export const sectionsWithCards = (sections: readonly BoardSection[], cards: readonly BoardCard[]): (BoardSection & { cards: string[] })[] =>
  sections.map((s) => ({ ...s, cards: cardsInSection(s, cards) }));
