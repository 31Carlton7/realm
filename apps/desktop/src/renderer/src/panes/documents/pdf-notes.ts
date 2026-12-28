/** A box on a page, in fractions of the page from its top-left. */
export type Box = { x: number; y: number; w: number; h: number };

const GAP = 0.01, EDGE = 0.015;

const overlap = (a: Box, b: Box): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/**
 * Where an agent's note goes on its page: of five spots (right of the marked words, the right margin,
 * the left margin, below, above), the one that covers least of `cover` (the page's words, the other
 * marks and the notes already placed). `anchor` is what the note is about, `last` the line it ends
 * on; with neither, the note sits at the top of the page.
 */
export function placeNote(size: { w: number; h: number }, anchor: Box | null, last: Box | null, cover: readonly Box[]): { x: number; y: number } {
  const clamp = (x: number, y: number) => ({
    x: Math.min(Math.max(x, EDGE), 1 - size.w - EDGE),
    y: Math.min(Math.max(y, EDGE), 1 - size.h - EDGE),
  });
  if (!anchor) return clamp(0.04, 0.03);
  const end = last ?? anchor;
  const spots = [
    clamp(end.x + end.w + GAP, end.y),
    clamp(1 - size.w - EDGE, anchor.y),
    clamp(EDGE, anchor.y),
    clamp(anchor.x, anchor.y + anchor.h + GAP),
    clamp(anchor.x, anchor.y - size.h - GAP),
  ];
  let best = spots[0]!, least = Infinity;
  for (const s of spots) {
    const box = { ...s, ...size };
    let covered = overlap(box, anchor);
    for (const c of cover) covered += overlap(box, c);
    if (covered < least - 1e-9) { least = covered; best = s; }
  }
  return best;
}
