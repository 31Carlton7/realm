import { CARD } from "@/lib/og/layout"
import { site } from "@/lib/site"

/**
 * The Doorway share cards: the home page's, the Realm 3 article's and each tour's. Each is a finished
 * picture with a short silent loop beside it that starts on the same frame (scripts/share-cards.mjs
 * draws both). Every other page's card is still drawn at build (lib/og/card.tsx).
 */
export type DoorwayCard = "home" | "article" | "tour" | "tour-3-1"

/**
 * A card's loop as og:video. Discord and Messages play one; every other network shows the picture. The
 * address is written out in full because the tags are read by crawlers that resolve nothing.
 */
export function doorwayVideo(card: DoorwayCard) {
  const url = `https://${site.domain}/og/doorway/${card}.mp4`
  return { url, secureUrl: url, type: "video/mp4", ...CARD }
}

/** The articles whose card is the Doorway picture rather than one drawn from their cover, with what it shows. */
const ARTICLES: Record<string, string> = {
  "realm-3":
    "The words Realm 3 beside Realm's mark, over a sea at night. On the right a tall rounded doorway stands in the still water, lit blue, and opens onto a dawn sky with a low sun over a day sea. Two more doorways stand further off.",
}

/** An article's Doorway picture and loop as its page's tags name them, or nothing for an article without one. */
export function doorwayArticle(slug: string) {
  const alt = ARTICLES[slug]
  if (!alt) return undefined
  return { image: { url: "/og/doorway/article.jpg", type: "image/jpeg", alt, ...CARD }, video: doorwayVideo("article") }
}
