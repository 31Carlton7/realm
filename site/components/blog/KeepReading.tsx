import type { Route } from "next"
import Link from "next/link"

import { articles } from "@/lib/blog"
import { releases } from "@/lib/changelog"

import { ArticleCard } from "./ArticleCard"

/** The head of a row of cards: what they are, and the way to all of them. */
export function SectionHead({ id, title, link }: { id: string; title: string; link: { href: Route; label: string } }) {
  return (
    <div className="mb-7 flex items-baseline justify-between gap-4">
      <h2 id={id} className="text-[24px] leading-[1.25] font-[500] tracking-[-0.025em] text-ink">
        {title}
      </h2>
      <Link href={link.href} className="link-line text-[14px] text-ink">
        {link.label}
      </Link>
    </div>
  )
}

export const ALL_RELEASES = { href: "/changelog", label: "All releases" } as const

/** The foot of an article: two more to read, other articles first, then the newest releases. */
export function KeepReading({ current }: { current: string }) {
  const next = [...articles.filter((article) => article.slug !== current), ...releases].slice(0, 2)
  return (
    <section aria-labelledby="more-title" className="mx-auto mt-24 w-full max-w-[1240px] px-5 sm:px-7">
      <SectionHead id="more-title" title="Keep reading" link={ALL_RELEASES} />
      <div className="grid grid-cols-1 gap-7 sm:grid-cols-2 sm:gap-8">
        {next.map((item) => (
          <ArticleCard key={item.slug} item={item} variant="card" />
        ))}
      </div>
    </section>
  )
}
