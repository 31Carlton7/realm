import type { Route } from "next"
import Link from "next/link"

import u from "@/components/site/site.module.css"
import { articles } from "@/lib/blog"
import { releases } from "@/lib/changelog"

import { ArticleCard } from "./ArticleCard"
import s from "./blog.module.css"

/** The head of a row of cards: what they are, and the way to all of them. */
export function SectionHead({ id, title, link }: { id: string; title: string; link: { href: Route; label: string } }) {
  return (
    <header className={s.relatedHead}>
      <h2 className={u.h2} id={id}>
        {title}
      </h2>
      <Link className={u.textLink} href={link.href}>
        {link.label}
      </Link>
    </header>
  )
}

export const ALL_RELEASES = { href: "/changelog", label: "All release notes" } as const

/** The foot of an article: two more to read, other articles first, then the newest releases. */
export function KeepReading({ current }: { current: string }) {
  const next = [...articles.filter((article) => article.slug !== current), ...releases].slice(0, 2)
  return (
    <section className={`${u.wrap} ${s.journalRelated}`} aria-labelledby="more-title">
      <SectionHead id="more-title" title="Related posts" link={{ href: "/changelog", label: "Browse the changelog" }} />
      <div className={s.relatedGrid}>
        {next.map((item) => (
          <ArticleCard key={item.slug} item={item} variant="card" />
        ))}
      </div>
    </section>
  )
}
