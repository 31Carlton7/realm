import { articles } from "@/lib/blog"
import { articleCard } from "@/lib/og/card"

// An article's share card (lib/og/card.tsx), drawn at build for every article. The article's page names it
// in its tags.
export const dynamic = "force-static"
export const dynamicParams = false

export function generateStaticParams() {
  return articles.map((article) => ({ slug: article.slug }))
}

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  return (await articleCard(slug)) ?? new Response("Not found", { status: 404 })
}
