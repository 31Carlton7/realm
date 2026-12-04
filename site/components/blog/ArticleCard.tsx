import Link from "next/link"

import { inline } from "@/components/changelog/Prose"
import { Cover } from "@/components/Cover"
import type { Article } from "@/lib/blog"
import { formatDate, shortTitle, type Release } from "@/lib/changelog"
import { coverFor } from "@/lib/covers"

import s from "./blog.module.css"

const WIDE = "min(1184px, 100vw - 56px)"
const SIZES = { featured: WIDE, row: WIDE, card: "(max-width: 639px) calc(100vw - 40px), 600px" }

/** One article or release: its cover over (or, as a `row`, beside) its date, title and summary. */
export function ArticleCard({ item, variant }: { item: Article | Release; variant: "featured" | "card" | "row" }) {
  const release = "version" in item
  const Title = variant === "featured" ? "h2" : "h3"
  return (
    <Link href={release ? `/changelog/${item.slug}` : `/blog/${item.slug}`} className={`${s.card} ${s[variant]}`}>
      <span className={s.art}>
        <Cover name={release ? coverFor(item.slug) : item.cover} sizes={SIZES[variant]} />
      </span>
      <div className={s.text}>
        <p className={s.meta}>
          <time dateTime={item.date}>{formatDate(item.date)}</time> · {release ? "Release" : "Article"}
          {!release && item.draft ? <span className="text-orange"> · Draft</span> : null}
        </p>
        <Title className={s.title}>{release ? shortTitle(item) : item.title}</Title>
        <p className={s.summary}>{release ? inline(item.summary) : item.summary}</p>
      </div>
    </Link>
  )
}
