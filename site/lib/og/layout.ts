/** The share cards' one layout, in CSS px: lib/og/card.tsx and scripts/home-card.mjs both draw by it. */

export const CARD = { width: 1200, height: 630 } as const

/** The ruled column (lib/og/card.tsx): where its two lines run, the head's height, and how far in the words start. */
export const COLUMN = { left: 56, width: 1088 } as const
export const HEAD = 112
export const PAD = 36

/** The sky at the right of a docs card, and the drawing on it. */
export const DRAWING = { left: 700, width: 500, height: 630 } as const

/** FNV-1a: a stable number from a slug, so an entry keeps its cover from build to build. */
export function hash(text: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}
