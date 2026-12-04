import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { ArticleCard } from "@/components/blog/ArticleCard"
import { ALL_RELEASES, SectionHead } from "@/components/blog/KeepReading"
import { Subpage } from "@/components/landing/Subpage"
import { articles, BLOG_SUMMARY } from "@/lib/blog"
import { releases } from "@/lib/changelog"

export const metadata: Metadata = {
  title: "Blog",
  description: BLOG_SUMMARY,
}

/** The blog: the newest article large, any others under it, then the newest releases. */
export default function BlogPage() {
  const [newest, ...others] = articles
  if (!newest) notFound()

  return (
    <Subpage
      current="blog"
      head={
        <>
          <h1 id="blog-title" className="text-[clamp(2.5rem,5vw,3.5rem)] leading-[1] font-[500] tracking-[-0.045em] text-ink">
            Blog
          </h1>
          <p className="mt-5 text-[17px] leading-[1.6] text-ink-2">{BLOG_SUMMARY}</p>
        </>
      }
    >
      <main aria-labelledby="blog-title" className="mx-auto w-full max-w-[1240px] px-5 pb-16 sm:px-7">
        <ArticleCard item={newest} variant="featured" />
        {others.length > 0 ? (
          <div className="mt-16 grid gap-8 sm:grid-cols-2">
            {others.map((article) => (
              <ArticleCard key={article.slug} item={article} variant="card" />
            ))}
          </div>
        ) : null}
        <section aria-labelledby="from-changelog-title" className="mt-24">
          <SectionHead id="from-changelog-title" title="From the changelog" link={ALL_RELEASES} />
          <div className="grid grid-cols-1 gap-7 sm:grid-cols-2 sm:gap-8">
            {releases.slice(0, 2).map((release) => (
              <ArticleCard key={release.slug} item={release} variant="card" />
            ))}
          </div>
        </section>
      </main>
    </Subpage>
  )
}
