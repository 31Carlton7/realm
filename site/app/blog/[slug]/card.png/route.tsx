import { articles } from "@/lib/blog"
import { articleCard } from "@/lib/og/card"
import { doorwayArticle } from "@/lib/og/doorway"

// An article's share card (lib/og/card.tsx), drawn at build for every article without a picture of its
// own (lib/og/doorway.ts). The article's page names it in its tags. It is a route rather than an
// opengraph-image file because a file gives every article one type and one alt text, and the Doorway
// picture has its own.
export const dynamic = "force-static"
export const dynamicParams = false

export function generateStaticParams() {
  return articles.filter((article) => !doorwayArticle(article.slug)).map((article) => ({ slug: article.slug }))
}

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  return (await articleCard(slug)) ?? new Response("Not found", { status: 404 })
}
