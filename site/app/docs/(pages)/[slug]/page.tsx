import type { Metadata } from "next"
import { notFound } from "next/navigation"

import d from "@/components/docs/docs.module.css"
import { DocsProse } from "@/components/docs/DocsProse"
import { inline } from "@/components/docs/inline"
import { OnThisPage } from "@/components/docs/OnThisPage"
import { PrevNext } from "@/components/docs/PrevNext"
import { Nodes } from "@/components/ruled/Parts"
import { allDocs, docBySlug, groupOf, headings, isUnlisted, neighbours } from "@/lib/docs"
import { DOCS_ALT } from "@/lib/og/card"
import { CARD } from "@/lib/og/layout"

type Params = { params: Promise<{ slug: string }> }

export function generateStaticParams() {
  return allDocs.map((doc) => ({ slug: doc.slug }))
}

export const dynamicParams = false

/** The page's share card. Its files stand in `docs/[slug]`, outside this group: inside it, Next adds a hash to their address. */
const card = (slug: string, network: "opengraph" | "twitter") => ({ url: `/docs/${slug}/${network}-image`, ...CARD, alt: DOCS_ALT, type: "image/png" })

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params
  const doc = docBySlug(slug)
  if (!doc) return {}
  return {
    title: doc.title,
    description: doc.summary,
    alternates: { canonical: `/docs/${doc.slug}` },
    openGraph: { type: "article", title: `${doc.title} · Realm docs`, description: doc.summary, url: `/docs/${doc.slug}`, images: [card(doc.slug, "opengraph")] },
    twitter: { card: "summary_large_image", title: `${doc.title} · Realm docs`, description: doc.summary, images: [card(doc.slug, "twitter")] },
    // A page not yet in the nav is not ready to be found either.
    ...(isUnlisted(doc.slug) ? { robots: { index: false, follow: false } } : {}),
  }
}

/**
 * One docs page: its group and title, the lede, the body, and the way on. Beside a wide page, a map of
 * its sections that marks the one being read; on a narrower one the same map folds under the lede, where
 * it is one tap rather than a column.
 */
export default async function DocPage({ params }: Params) {
  const { slug } = await params
  const doc = docBySlug(slug)
  if (!doc) notFound()

  const group = groupOf(slug)
  const sections = headings(doc.body).filter((heading) => heading.level === 2)
  const { previous, next } = neighbours(slug)
  const mapped = sections.length >= 2

  return (
    <div className={d.page}>
      <article className={d.article} aria-labelledby="doc-title">
        <header className={d.head}>
          {group ? <p>{group.title}</p> : null}
          <h1 id="doc-title">{doc.title}</h1>
          <p className={d.lede}>{inline(doc.summary)}</p>
          {mapped ? (
            <details className={d.fold}>
              <summary>On this page</summary>
              <ol>
                {sections.map((section) => (
                  <li key={section.id}>
                    <a href={`#${section.id}`}>{section.text}</a>
                  </li>
                ))}
              </ol>
            </details>
          ) : null}
        </header>
        <div className={d.body}>
          <Nodes />
          <DocsProse blocks={doc.body} />
        </div>
        <PrevNext previous={previous ?? "home"} next={next} />
      </article>
      <div className={d.toc}>{mapped ? <OnThisPage items={sections.map(({ id, text }) => ({ id, label: text }))} /> : null}</div>
    </div>
  )
}
