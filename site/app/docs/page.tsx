import type { Metadata } from "next"
import type { Route } from "next"
import Link from "next/link"

import { ArrowIcon } from "@/components/icons"
import d from "@/components/docs/docs.module.css"
import u from "@/components/site/site.module.css"
import { DOCS_SUMMARY } from "@/content/docs"
import { docs, groups, plainText } from "@/lib/docs"
import { partImage, sceneImage, shotCorner } from "@/lib/pictures"

export const metadata: Metadata = {
  title: "Docs",
  description: DOCS_SUMMARY,
  alternates: { canonical: "/docs" },
  openGraph: { title: "Realm docs", description: DOCS_SUMMARY, url: "/docs" },
  twitter: { card: "summary_large_image", title: "Realm docs", description: DOCS_SUMMARY },
}

/** The four parts of the window, as the picture above them shows them, left to right. */
const REGIONS = [
  { name: "The rail", text: "Home, the Library, Connections, Scheduled tasks and Code review, then a tile for each space, with your profile and Settings at its foot." },
  { name: "The sidebar", text: "One space at a time, with its teammates and sessions under Needs you. A space is one project." },
  { name: "A session", text: "One conversation with one agent, and the prompter you talk to it through." },
  { name: "The side panel", text: "What the session works with: documents, a terminal, a browser, its sub-agents, a device." },
]

/**
 * The docs' front page. It explains, so its first view shows the product (design.md): the whole
 * window, with its four parts named under it. Then every page, under its group, each with the
 * sentence that says what it covers.
 */
export default function DocsHome() {
  const first = docs[0]
  // A phone gets a capture laid out at a phone's width, never the window drawn at a third of its size.
  const turn = partImage("turn-phone")
  const windowImage = sceneImage("workspace")
  return (
    <div className="max-w-[60rem]">
      <header>
        <h1 className={u.display}>Docs</h1>
        <p className={`${u.lede} mt-[18px] max-w-[40rem]`}>{DOCS_SUMMARY}</p>
        {first ? (
          <p className="mt-6 text-[16px] text-ink-2">
            New to Realm?{" "}
            <Link href={`/docs/${first.slug}` as Route} className="group inline-flex min-h-11 items-center gap-2 font-[500] text-accent-ink">
              <span className="link-line">{first.title}</span>
              <ArrowIcon className="nudge h-3.5 w-3.5" />
            </Link>
          </p>
        ) : null}
      </header>

      <section aria-labelledby="window-title" className="mt-14">
        <h2 id="window-title" className="sr-only">
          The window
        </h2>
        <figure className={d.window}>
          <div className={u.shot} {...shotCorner(windowImage, { shape: "circle", phone: turn ?? undefined })}>
            <picture>
              {turn ? <source media="(max-width: 639px)" srcSet={turn.src} width={turn.width} height={turn.height} /> : null}
              <img
                src={windowImage.src}
                srcSet={windowImage.srcSet}
                sizes="(min-width: 1024px) 960px, 100vw"
                width={windowImage.width}
                height={windowImage.height}
                alt="Realm's window. On the left, the rail of icons with a tile for each space, and the sidebar with two sessions under Needs you and the Dashboard space's teammates and sessions under them. In the middle, a session that fixed a crash, with a card for the two code files it changed. On the right, the side panel with the file its answer named, open at that line."
                fetchPriority="high"
                decoding="async"
              />
            </picture>
          </div>
          <figcaption className={u.meta}>
            {turn ? (
              <>
                <span className="max-sm:hidden">A session that fixed a crash, beside the file its answer named.</span>
                <span className="sm:hidden">A session's turn: the work in one row, the answer, and the two files it edited.</span>
              </>
            ) : (
              "A session that fixed a crash, beside the file its answer named."
            )}
          </figcaption>
        </figure>
        <dl className="mt-12 grid gap-x-10 gap-y-6 sm:grid-cols-2">
          {REGIONS.map((region) => (
            <div key={region.name}>
              <dt className="text-[15px] font-[500] text-ink">{region.name}</dt>
              <dd className="mt-1 text-[16px] leading-[1.55] text-ink-2">{region.text}</dd>
            </div>
          ))}
        </dl>
      </section>

      <div className="mt-20 space-y-14">
        {groups.map((group) => (
          <section key={group.title} aria-labelledby={`group-${group.pages[0]?.slug}`}>
            <h2 id={`group-${group.pages[0]?.slug}`} className={u.h3}>
              {group.title}
            </h2>
            <ul className="mt-5 grid gap-3 sm:grid-cols-2">
              {group.pages.map((doc) => (
                <li key={doc.slug} className="flex">
                  <Link
                    href={`/docs/${doc.slug}` as Route}
                    className="row-link group flex w-full flex-col rounded-[12px] bg-canvas p-5 [--row-hover:var(--color-surface)]"
                  >
                    <span className="flex items-center gap-2 text-[17px] leading-[1.35] font-[500] text-ink">
                      {doc.title}
                      <ArrowIcon className="nudge h-3.5 w-3.5 text-ink-2" />
                    </span>
                    <span className="mt-1.5 text-[15px] leading-[1.55] text-ink-2">{plainText(doc.summary)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}
