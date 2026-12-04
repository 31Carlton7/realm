import { BLOG_INDEX_ALT, blogIndexCard } from "@/lib/og/card"
import { CARD } from "@/lib/og/layout"

// The blog's share card (lib/og/card.tsx); its twin beside it serves the same picture to the other network.
export const alt = BLOG_INDEX_ALT
export const size = CARD
export const contentType = "image/png"

export default function Image() {
  return blogIndexCard()
}
