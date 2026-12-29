import type { Metadata } from "next"
import Link from "next/link"

import { ArticleCard } from "@/components/blog/ArticleCard"
import b from "@/components/blog/blog.module.css"
import { Subpage } from "@/components/landing/Subpage"
import u from "@/components/site/site.module.css"
import { releases, unreleased } from "@/lib/changelog"
import { movingCard } from "@/lib/og/moving"
import { siteOpenGraph } from "@/lib/site"

const DESCRIPTION = "Every release of Realm, newest first, with the changes that shipped in each."

export const metadata: Metadata = {
  title: "Changelog",
  description: DESCRIPTION,
  openGraph: { ...siteOpenGraph, ...movingCard(`changelog-${releases.length}`) },
  twitter: { card: "summary_large_image", title: "Realm changelog", description: DESCRIPTION },
}

/** Releases shown with their covers before the rest fold under "Earlier releases". */
const RECENT = 4

/**
 * The changelog: the newest release large, the next few beside their covers, and every earlier one
 * behind a disclosure. A release's own page lists the changes that shipped in it.
 */
export default function ChangelogPage() {
  const [latest, ...rest] = releases
  const recent = rest.slice(0, RECENT)
  const earlier = rest.slice(RECENT)

  return (
    <Subpage current="changelog" wash>
      <main className={`${u.wrap} ${b.journal}`} aria-labelledby="changelog-title">
        <div className={b.journalHead}>
          <h1 className={u.display} id="changelog-title">
            Changelog
          </h1>
          <p className={u.lede}>Every release of Realm, newest first, with the changes that shipped in each.</p>
        </div>

        {latest ? (
          <section aria-label="Latest release">
            <ArticleCard item={latest} variant="featured" />
          </section>
        ) : null}

        {unreleased.length > 0 ? (
          <section className={b.recent} aria-labelledby="unreleased-title">
            <h2 className={u.h2} id="unreleased-title">
              Not in a release yet
            </h2>
            <ul className={b.changes}>
              {unreleased.map((entry) => (
                <li key={entry.slug}>
                  <Link href={`/changelog/${entry.slug}`}>
                    <span>{entry.title}</span>
                    <span>{entry.area}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className={b.recent} aria-labelledby="recent-title">
          <h2 className={u.h2} id="recent-title">
            Recent releases
          </h2>
          <div className={b.releaseList}>
            {recent.map((release) => (
              <ArticleCard key={release.slug} item={release} variant="row" />
            ))}
          </div>
          {earlier.length > 0 ? (
            <details className={b.archive}>
              <summary>Earlier releases</summary>
              <div className={b.releaseList}>
                {earlier.map((release) => (
                  <ArticleCard key={release.slug} item={release} variant="row" lazy />
                ))}
              </div>
            </details>
          ) : null}
        </section>
      </main>
    </Subpage>
  )
}
