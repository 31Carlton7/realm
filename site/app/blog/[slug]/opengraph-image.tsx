import { articles } from "@/lib/blog"
import { ARTICLE_ALT, articleCard } from "@/lib/og/card"
import { CARD } from "@/lib/og/layout"

// An article's share card (lib/og/card.tsx), drawn at build for every article; its twin beside it serves
// the same picture to the other network.
export const alt = ARTICLE_ALT
export const size = CARD
export const contentType = "image/png"

export function generateStaticParams() {
  return articles.map((article) => ({ slug: article.slug }))
}

export default async function Image({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  return (await articleCard(slug)) ?? new Response("Not found", { status: 404 })
}
