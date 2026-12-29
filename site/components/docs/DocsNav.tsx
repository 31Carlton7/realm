"use client"

import type { Route } from "next"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { useState } from "react"

import d from "./docs.module.css"

/** The nav's shape, which the server hands over: titles and slugs only, never a page's body. */
export type NavGroup = { title: string; pages: { slug: string; title: string }[] }

/**
 * The docs' own map: every page under its group, in reading order, with the one being read marked, set as
 * the app's sidebar is.
 *
 * Beside the page from 1024px, in a column that stays put while the page scrolls. Below that there is
 * no column to give it, so it folds into one control at the head of the page that names where the
 * reader is and opens the whole map in place; following a link folds it again.
 */
export function DocsNav({ groups }: { groups: NavGroup[] }) {
  const path = usePathname() ?? ""
  const current = path.replace(/^\/docs\/?/, "")
  // Open on the page it was opened on, so a link followed from it lands on a page with it folded.
  const [openOn, setOpenOn] = useState<string | null>(null)
  const open = openOn === path
  const here = groups.flatMap((group) => group.pages).find((doc) => doc.slug === current)

  return (
    <nav aria-label="Docs" className={`${d.map} docs-nav-scroll`}>
      <button type="button" aria-expanded={open} aria-controls="docs-map" onClick={() => setOpenOn(open ? null : path)}>
        <span>
          <span>Docs</span>
          {here?.title ?? "Overview"}
        </span>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
          <path d="M4 6l4 4 4-4" />
        </svg>
      </button>
      <div id="docs-map" data-open={open || undefined}>
        <ol>
          <Row href="/docs" label="Overview" here={false} />
        </ol>
        {groups.map((group, index) => (
          <div key={group.title}>
            {/* Not a heading: the map comes before the page's h1, and its groups are labels for lists. */}
            <p id={`docs-group-${index}`}>{group.title}</p>
            <ol aria-labelledby={`docs-group-${index}`}>
              {group.pages.map((doc) => (
                <Row key={doc.slug} href={`/docs/${doc.slug}`} label={doc.title} here={doc.slug === current} />
              ))}
            </ol>
          </div>
        ))}
      </div>
    </nav>
  )
}

function Row({ href, label, here }: { href: string; label: string; here: boolean }) {
  return (
    <li>
      <Link href={href as Route} aria-current={here ? "page" : undefined}>
        {label}
      </Link>
    </li>
  )
}
