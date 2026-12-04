import type { Metadata } from "next"
import { notFound } from "next/navigation"

import { ArticleCard } from "@/components/blog/ArticleCard"
import b from "@/components/blog/blog.module.css"
import { ALL_RELEASES, SectionHead } from "@/components/blog/KeepReading"
import { Subpage } from "@/components/landing/Subpage"
import u from "@/components/site/site.module.css"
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
    <Subpage current="blog" wash>
      <main className={`${u.wrap} ${b.journal}`} aria-labelledby="blog-title">
        <div className={b.journalHead}>
          <h1 className={u.display} id="blog-title">
            Blog
          </h1>
          <p className={u.lede}>{BLOG_SUMMARY}</p>
        </div>

        <ArticleCard item={newest} variant="featured" />

        {others.length > 0 ? (
          <div className={`${b.recent} ${b.relatedGrid}`}>
            {others.map((article) => (
              <ArticleCard key={article.slug} item={article} variant="card" />
            ))}
          </div>
        ) : null}

        <section className={`${b.recent} ${b.journalRelated}`} aria-labelledby="from-changelog-title">
          <SectionHead id="from-changelog-title" title="From the changelog" link={ALL_RELEASES} />
          <div className={b.relatedGrid}>
            {releases.slice(0, 2).map((release) => (
              <ArticleCard key={release.slug} item={release} variant="card" />
            ))}
          </div>
        </section>
      </main>
    </Subpage>
  )
}
