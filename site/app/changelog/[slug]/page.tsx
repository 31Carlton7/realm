import type { Metadata } from "next"
import Link from "next/link"
import { notFound } from "next/navigation"

import b from "@/components/blog/blog.module.css"
import { BackLink, Contents } from "@/components/changelog/Contents"
import { Onward, Shipped } from "@/components/changelog/Onward"
import { inline, Prose } from "@/components/changelog/Prose"
import { Cover } from "@/components/Cover"
import { Subpage } from "@/components/landing/Subpage"
import u from "@/components/site/site.module.css"
import { changelog, entryBySlug, formatLongDate, isWithdrawn, outline, releaseOf, releaseTitle } from "@/lib/changelog"
import { coverOfEntry } from "@/lib/covers"
import { plainText } from "@/lib/docs"
import { movingCard } from "@/lib/og/moving"

type Params = { params: Promise<{ slug: string }> }

export function generateStaticParams() {
  return changelog.map((entry) => ({ slug: entry.slug }))
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params
  const entry = entryBySlug(slug)
  if (!entry) return {}

  return {
    title: entry.title,
    description: plainText(entry.summary),
    openGraph: {
      type: "article",
      title: entry.title,
      description: plainText(entry.summary),
      publishedTime: entry.date,
      ...movingCard(slug),
    },
    twitter: { card: "summary_large_image", title: entry.title, description: plainText(entry.summary) },
  }
}

/**
 * One entry, laid out as the 3.0 design's release post: the way back, its title and date, its
 * release's cover, then the notes in a reading column beside a list of their sections, and the way on:
 * the changes a release shipped and the releases either side, or the release a change shipped in.
 */
export default async function ChangelogEntryPage({ params }: Params) {
  const { slug } = await params
  const entry = entryBySlug(slug)
  if (!entry) notFound()

  const release = releaseOf(slug)
  const sections = outline(entry.body)
  const withdrawn = isWithdrawn(entry)
  const cover = coverOfEntry(entry)
  const first = entry.body[0]
  const repeatsSummary = first?.kind === "p" && first.text === entry.summary

  return (
    <Subpage current="changelog">
      <main className={b.entry}>
        <div className={`${u.wrap} ${b.articlePage}`}>
          <BackLink href="/changelog" label="Back to changelog" />
          <article aria-labelledby="entry-title">
            <header className={b.articleHead}>
              <h1 className={u.display} id="entry-title">
                {releaseTitle(entry)}
              </h1>
              {repeatsSummary ? null : <p className={`${u.lede} ${b.summary}`}>{inline(entry.summary)}</p>}
              <p className={`${u.meta} ${b.articleMeta}`}>
                <time dateTime={entry.date}>{formatLongDate(entry.date)}</time>
                {entry.version ? <span className={`${b.dot} ${b.mono}`}>{entry.version}</span> : <span className={b.dot}>{entry.area}</span>}
                {!entry.version && release ? (
                  <span className={b.dot}>
                    Shipped in{" "}
                    <Link href={`/changelog/${release.slug}`} className={b.mono}>
                      {release.version}
                    </Link>
                  </span>
                ) : null}
                {withdrawn ? <span className={`${b.dot} ${b.withdrawn}`}>Withdrawn</span> : null}
              </p>
            </header>
            {cover ? (
              <figure className={`${b.releaseCover} ${u.sqPanel}`} aria-hidden="true">
                <Cover name={cover} sizes="min(1080px, 100vw - 40px)" />
              </figure>
            ) : null}
            <div className={b.articleLayout}>
              <Contents items={sections.map((section) => ({ id: section.id, label: section.text }))} />
              <Prose blocks={entry.body} />
            </div>
          </article>

          <Shipped entry={entry} />
        </div>
        <Onward entry={entry} />
      </main>
    </Subpage>
  )
}
