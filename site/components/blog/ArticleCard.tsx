import Link from "next/link"

import { inline } from "@/components/changelog/Prose"
import { Cover } from "@/components/Cover"
import u from "@/components/site/site.module.css"
import type { Article } from "@/lib/blog"
import { formatLongDate, isWithdrawn, releaseTitle, type Release } from "@/lib/changelog"
import { coverFor } from "@/lib/covers"

import s from "./blog.module.css"

const SIZES = {
  featured: "min(1080px, 100vw - 40px)",
  card: "(max-width: 740px) calc(100vw - 40px), 520px",
  row: "(max-width: 740px) calc(100vw - 40px), 380px",
}

/**
 * One article or release as a cover with its date, title and summary under it (`featured`, `card`) or
 * beside it (`row`, the changelog's list). The whole card is one link; under the pointer the cover dims
 * and the title takes the accent's ink.
 */
export function ArticleCard({ item, variant, lazy = false }: { item: Article | Release; variant: "featured" | "card" | "row"; lazy?: boolean }) {
  const release = "version" in item
  const featured = variant === "featured"
  const Title = featured ? "h2" : "h3"
  return (
    <Link href={release ? `/changelog/${item.slug}` : `/blog/${item.slug}`} className={`${s.releaseLink} ${featured ? s.featured : ""}`}>
      <figure className={`${s.releaseCover} ${featured ? u.sqPanel : u.sqXl}`} aria-hidden="true">
        <Cover name={release ? coverFor(item.slug) : item.cover} sizes={SIZES[variant]} lazy={lazy} />
      </figure>
      <div className={s.releaseCopy}>
        <p className={`${u.meta} ${s.metaLine}`}>
          <time dateTime={item.date}>{formatLongDate(item.date)}</time>
          {release ? <span className={`${s.dot} ${s.mono}`}>{item.version}</span> : <span className={s.dot}>Article</span>}
          {!release && item.draft ? <span className={`${s.dot} ${s.withdrawn}`}>Draft</span> : null}
          {release && isWithdrawn(item) ? <span className={`${s.dot} ${s.withdrawn}`}>Withdrawn</span> : null}
        </p>
        <Title className={featured ? u.h2 : u.h3}>{release ? releaseTitle(item) : item.title}</Title>
        <p className={featured ? u.lede : u.body}>{release ? inline(item.summary) : item.summary}</p>
      </div>
    </Link>
  )
}
