import type { Metadata, Route } from "next"
import Link from "next/link"

import d from "@/components/docs/docs.module.css"
import { Chevron, Nodes, Stage } from "@/components/ruled/Parts"
import { Window } from "@/components/ruled/Window"
import r from "@/components/ruled/ruled.module.css"
import { DOCS_SUMMARY } from "@/content/docs"
import { docs, groups, plainText } from "@/lib/docs"
import { movingCard } from "@/lib/og/moving"

export const metadata: Metadata = {
  title: "Docs",
  description: DOCS_SUMMARY,
  alternates: { canonical: "/docs" },
  openGraph: { title: "Realm docs", description: DOCS_SUMMARY, url: "/docs", ...movingCard(`docs-${docs.length}`) },
  twitter: { card: "summary_large_image", title: "Realm docs", description: DOCS_SUMMARY },
}

/** The four parts of the window, left to right, and where each one's number stands on the picture. */
const PARTS = [
  { name: "The rail", at: 1.95, text: "Home, the Library, Connections, Scheduled tasks and Code review, then a tile for each space, with your profile and Settings at its foot." },
  { name: "The sidebar", at: 14.6, text: "One space at a time, with its teammates and sessions under Needs you. A space is one project." },
  { name: "A session", at: 42.4, text: "One conversation with one agent, and the prompter you talk to it through." },
  { name: "The side panel", at: 64, text: "What the session works with: documents, a terminal, a browser, its sub-agents, a device." },
]

/**
 * The docs' front page. It explains, so its first view shows the product (design.md): the whole window,
 * with its four parts numbered on it and named under it. Then every page, under its group, each with the
 * sentence that says what it covers.
 */
export default function DocsHome() {
  const first = docs[0]
  return (
    <main id="content" className={d.home}>
      <header className={r.featureHead}>
        <h1 className={r.display}>Docs</h1>
        <div>
          <p>{DOCS_SUMMARY}</p>
          {first ? (
            <Link className={r.more} href={`/docs/${first.slug}` as Route}>
              {first.title}
              <Chevron />
            </Link>
          ) : null}
        </div>
      </header>

      <section className={r.join} aria-labelledby="window-title">
        <Nodes />
        <h2 id="window-title" className="sr-only">
          The window
        </h2>
        <div className={r.stage}>
          <Stage sky="stage-a" />
          <Window name="space-mobile" alt="Realm’s window: the rail of space pictures, the sidebar with a space’s team and sessions, a session checking a trail map, and the side panel with that map on an iPhone simulator" size="(max-width: 740px) 760px, (max-width: 1248px) calc(100vw - 96px), 1120px">
            {PARTS.map(({ name, at }, i) => (
              <span key={name} className={d.mark} style={{ left: `${at}%` }} aria-hidden>
                {i + 1}
              </span>
            ))}
          </Window>
        </div>
        <ol className={d.parts}>
          {PARTS.map(({ name, text }) => (
            <li key={name}>
              <h3>{name}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>
      </section>

      {groups.map((group) => (
        <section key={group.title} className={`${r.join} ${d.group}`} aria-labelledby={`group-${group.pages[0]?.slug}`}>
          <Nodes />
          <h2 id={`group-${group.pages[0]?.slug}`} className={r.h3}>
            {group.title}
          </h2>
          <ul>
            {group.pages.map((doc) => (
              <li key={doc.slug}>
                <Link href={`/docs/${doc.slug}` as Route}>
                  <span>
                    {doc.title}
                    <Chevron />
                  </span>
                  {plainText(doc.summary)}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </main>
  )
}
