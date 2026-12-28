import type { Route } from "next"
import Link from "next/link"

import { Cover } from "@/components/Cover"
import { articles } from "@/lib/blog"
import { formatLongDate, releases, releaseTitle } from "@/lib/changelog"
import { coverFor } from "@/lib/covers"

import { Chevron, Nodes } from "./Parts"
import s from "./ruled.module.css"

/**
 * The newest articles, then the newest releases, three in all, skipping one whose cover is already
 * here. A release is named by what it did: the page names no version but the newest one
 * (scripts/check-release-drift.mjs).
 */
export function Writing() {
  const items = [
    ...articles.map((article) => ({ href: `/blog/${article.slug}` as Route, kind: "Article", title: article.title, date: article.date, cover: article.cover })),
    ...releases.map((release) => ({ href: `/changelog/${release.slug}` as Route, kind: "Release", title: releaseTitle(release), date: release.date, cover: coverFor(release.slug) })),
  ]
    .filter((item, index, all) => all.findIndex((other) => other.cover === item.cover) === index)
    .slice(0, 3)
  return (
    <section className={`${s.join} ${s.section} ${s.writing}`} aria-labelledby="writing-title">
      <Nodes />
      <div className={s.writingHead}>
        <h2 className={s.h2} id="writing-title">
          What’s new.
        </h2>
        <Link className={s.more} href="/changelog">
          Read the changelog
          <Chevron />
        </Link>
      </div>
      <div className={s.tiles}>
        {items.map(({ href, kind, title, date, cover }) => (
          <Link key={href} href={href}>
            <div className={`${s.tile} ${s.cover}`}>
              <Cover name={cover} sizes="(max-width: 740px) calc(100vw - 72px), (max-width: 1320px) 31vw, 350px" lazy />
            </div>
            <h3>{title}</h3>
            <p>
              {kind}, <time dateTime={date}>{formatLongDate(date)}</time>
            </p>
          </Link>
        ))}
      </div>
    </section>
  )
}
