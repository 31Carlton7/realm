/** A box on a page, in fractions of the page from its top-left. */
export type Box = { x: number; y: number; w: number; h: number };

const GAP = 0.01, EDGE = 0.015, SLIDE = 0.15, STEP = 0.005;

const overlap = (a: Box, b: Box): number =>
  Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/**
 * Where an agent's note goes on its page, and at which of `sizes` (its natural size first, then any
 * narrower one that fits a margin). For each size it tries right of the marked words, the right
 * margin, the left margin, below and above, and below and above slid up to 15% of the page further
 * from the mark to the first spot that covers nothing. The first spot covering nothing of `cover`
 * (the page's words, the other marks, the notes already placed) wins; on a full page, the one
 * covering least. `anchor` is what the note is about, `last` the line it ends on; with neither, the
 * note sits at the top of the page.
 */
export function placeNote(sizes: readonly { w: number; h: number }[], anchor: Box | null, last: Box | null, cover: readonly Box[]): Box {
  const covered = (b: Box) => cover.reduce((sum, c) => sum + overlap(b, c), anchor ? overlap(b, anchor) : 0);
  let best: Box | null = null, least = Infinity;
  for (const size of sizes) {
    const at = (x: number, y: number): Box => ({
      x: Math.min(Math.max(x, EDGE), 1 - size.w - EDGE), y: Math.min(Math.max(y, EDGE), 1 - size.h - EDGE), ...size,
    });
    if (!anchor) return at(0.04, 0.03);
    const slid = (from: Box, dir: 1 | -1): Box | null => {
      for (let d = STEP; d <= SLIDE; d += STEP) {
        const b = at(from.x, from.y + dir * d);
        if (covered(b) === 0) return b;
      }
      return null;
    };
    const end = last ?? anchor;
    const below = at(anchor.x, anchor.y + anchor.h + GAP), above = at(anchor.x, anchor.y - size.h - GAP);
    const spots = [at(end.x + end.w + GAP, end.y), at(1, anchor.y), at(0, anchor.y), below, slid(below, 1), above, slid(above, -1)];
    for (const s of spots) {
      if (!s) continue;
      const c = covered(s);
      if (c === 0) return s;
      if (c < least - 1e-9) { least = c; best = s; }
    }
  }
  return best ?? { x: EDGE, y: EDGE, ...sizes[0]! };
}

/** The widest empty margin beside a page's words, as a note width, or null where none is worth it. */
export function marginWidth(words: readonly Box[], least: number): number | null {
  if (words.length === 0) return null;
  const left = Math.min(...words.map((b) => b.x)), right = Math.max(...words.map((b) => b.x + b.w));
  const w = Math.max(left, 1 - right) - EDGE - GAP;
  return w >= least ? w : null;
}
