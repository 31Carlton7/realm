import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"

import { KeepReading } from "@/components/blog/KeepReading"
import { Prose } from "@/components/changelog/Prose"
import { Rail } from "@/components/changelog/Rail"
import { CoverBand } from "@/components/CoverBand"
import { ArrowIcon } from "@/components/icons"
import { Subpage } from "@/components/landing/Subpage"
import { articleBySlug, articles } from "@/lib/blog"
import { formatDate, outline } from "@/lib/changelog"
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

/** The fewest sections an article is given a map of, as a changelog entry. */
const MAP_FROM = 3

/** One article, laid out as a changelog entry is, with its cover under the title. */
export default async function ArticlePage({ params }: Params) {
  const { slug } = await params
  const article = articleBySlug(slug)
  if (!article) notFound()

  const sections = outline(article.body)

  return (
    <Subpage
      current="blog"
      indent
      head={
        <>
          <Link
            href="/blog"
            className="-ml-1 inline-flex min-h-10 items-center gap-2 rounded-[8px] px-1 text-[14px] text-ink-2 transition-colors duration-150 ease-out hover:text-ink hover:duration-220 hover:ease-spring"
          >
            <ArrowIcon className="nudge h-3.5 w-3.5 rotate-180 [--nudge:-3px]" />
            <span className="link-line">Blog</span>
          </Link>
          <p className="mt-4 font-mono text-[13px] text-ink-2">
            <time dateTime={article.date}>{formatDate(article.date)}</time> · Article
            {article.draft ? <span className="text-orange"> · Draft</span> : null}
          </p>
          <h1 id="article-title" className="mt-3 text-[clamp(2.25rem,4.4vw,3.25rem)] leading-[1.04] font-[500] tracking-[-0.045em] text-balance text-ink">
            {article.title}
          </h1>
          <p className="mt-5 max-w-[60ch] text-[18px] leading-[1.6] text-ink-2">{article.summary}</p>
        </>
      }
    >
      <CoverBand name={article.cover} size="article" />
      <main>
        <article aria-labelledby="article-title">
          <div className="mx-auto grid w-full max-w-[1240px] grid-cols-1 px-5 sm:px-7 xl:grid-cols-[10rem_minmax(0,44rem)] xl:gap-x-20">
            <div className="hidden xl:block">
              {sections.length >= MAP_FROM ? (
                <Rail label="On this page" className="sticky top-10" items={sections.map((section) => ({ id: section.id, label: section.text }))} />
              ) : null}
            </div>
            <div className="min-w-0 max-w-[44rem]">
              <Prose blocks={article.body} />
            </div>
          </div>
        </article>

        <KeepReading current={slug} />
      </main>
    </Subpage>
  )
}
