import type { Metadata } from "next"
import { notFound } from "next/navigation"

import b from "@/components/blog/blog.module.css"
import { KeepReading } from "@/components/blog/KeepReading"
import { BackLink, Contents } from "@/components/changelog/Contents"
import { Prose } from "@/components/changelog/Prose"
import { Cover } from "@/components/Cover"
import { Subpage } from "@/components/landing/Subpage"
import u from "@/components/site/site.module.css"
import { articleBySlug, articles } from "@/lib/blog"
import { formatLongDate, outline } from "@/lib/changelog"
import { site } from "@/lib/site"

type Params = { params: Promise<{ slug: string }> }

export const dynamicParams = false

export function generateStaticParams() {
  return articles.map((article) => ({ slug: article.slug }))
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params
  const article = articleBySlug(slug)
  if (!article) return {}

  return {
    title: article.title,
    description: article.summary,
    authors: [{ name: site.author.name }],
    openGraph: {
      type: "article",
      title: article.title,
      description: article.summary,
      publishedTime: article.date,
      authors: [site.author.name],
    },
  }
}

/**
 * One article, as the 3.0 design's story: the way back, the title, summary and date, its cover across
 * the whole page, then the reading column beside a list of its sections, and two more to read.
 */
export default async function ArticlePage({ params }: Params) {
  const { slug } = await params
  const article = articleBySlug(slug)
  if (!article) notFound()

  const sections = outline(article.body)

  return (
    <Subpage current="blog">
      <main className={b.story}>
        <article aria-labelledby="article-title">
          <header className={`${u.wrap} ${b.storyHeading}`}>
            <BackLink href="/blog" label="Back to Blog" />
            <h1 className={u.display} id="article-title">
              {article.title}
            </h1>
            <p className={`${u.lede} ${b.summary}`}>{article.summary}</p>
            <p className={`${u.meta} ${b.articleMeta}`}>
              <time dateTime={article.date}>{formatLongDate(article.date)}</time>
              <span className={b.dot}>Article</span>
              {article.draft ? <span className={`${b.dot} ${b.withdrawn}`}>Draft</span> : null}
            </p>
          </header>

          <figure className={b.storyHero} aria-hidden="true">
            <Cover name={article.cover} sizes="100vw" />
          </figure>

          <div className={`${u.wrap} ${b.articleLayout} ${b.storyLayout}`}>
            <Contents items={sections.map((section) => ({ id: section.id, label: section.text }))} />
            <Prose blocks={article.body} story />
          </div>
        </article>

        <KeepReading current={slug} />
      </main>
    </Subpage>
  )
}
