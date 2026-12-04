import { ArticleCard } from "@/components/blog/ArticleCard"
import blog from "@/components/blog/blog.module.css"
import { SectionHead } from "@/components/blog/KeepReading"
import { articles } from "@/lib/blog"

import s from "./landing.module.css"

/** The newest articles on the landing page. Never releases: their titles name versions older than the newest. */
export function FromBlog() {
  const shown = articles.slice(0, 3)
  if (shown.length === 0) return null
  return (
    <section className={s.fromBlog} aria-labelledby="from-blog-title">
      <div className={s.column}>
        <SectionHead id="from-blog-title" title="From the blog" link={{ href: "/blog", label: "All posts" }} />
        {shown.length === 1 ? (
          <ArticleCard item={shown[0]!} variant="row" />
        ) : (
          <div className={shown.length === 2 ? "grid grid-cols-1 gap-8 sm:grid-cols-2" : blog.three}>
            {shown.map((article) => (
              <ArticleCard key={article.slug} item={article} variant="card" />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
