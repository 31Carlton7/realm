import type { Route } from "next"
import Link from "next/link"

import { Cover } from "@/components/Cover"
import u from "@/components/site/site.module.css"
import { articles } from "@/lib/blog"
import { releases } from "@/lib/changelog"
import { coverFor } from "@/lib/covers"

import s from "./landing.module.css"

/**
 * Four covers in a row, each a way into an article or a release: the newest articles first, then the
 * newest releases, skipping one whose cover is already in the row (3.0.3 shares its article's). A
 * release is named only in its link's label, never in words on the page, so the page still names no
 * version but the newest (scripts/check-release-drift.mjs).
 */
export function FromBlog() {
  const blog = articles.length > 0
  const items = [
    ...articles.map((article) => ({ href: `/blog/${article.slug}` as Route, label: article.title, cover: article.cover })),
    ...releases.map((release) => ({ href: `/changelog/${release.slug}` as Route, label: `Realm ${release.version} release notes`, cover: coverFor(release.slug) })),
  ]
    .filter((item, index, all) => all.findIndex((other) => other.cover === item.cover) === index)
    .slice(0, 4)
  return (
    <section className={`${u.wrap} ${s.coverGallery}`} aria-labelledby="gallery-title">
      <div className={s.galleryHead}>
        <h2 className={u.h2} id="gallery-title">
          {blog ? "From the blog and changelog." : "From the changelog."}
        </h2>
        <Link className={u.textLink} href={blog ? "/blog" : "/changelog"}>
          {blog ? "Read the blog" : "Read the changelog"}
        </Link>
      </div>
      <div className={s.galleryArt}>
        {items.map((item) => (
          <Link key={item.href} href={item.href} aria-label={item.label}>
            <Cover name={item.cover} sizes="(max-width: 740px) 50vw, 280px" lazy />
          </Link>
        ))}
      </div>
    </section>
  )
}
