"use client"

import Link from "next/link"
import { useEffect, useState, type ReactNode } from "react"

import { Mark } from "@/components/landing/Mark"

import s from "./site.module.css"

export type Section = "docs" | "changelog"

/**
 * The header on every page: the mark and the name, then the site's links, the repository
 * (`repo`, drawn on the server), and the download. It is fixed, and takes the page's own colour once the page has
 * scrolled under it, so nothing shows through. In the docs it has that line from the start, because their
 * columns run up to it. The brand and the links are `data-clear` blocks, so the landing page's sky keeps
 * its stars off them.
 */
export function SiteHead({ current, repo }: { current?: Section; repo: ReactNode }) {
  const [scrolled, setScrolled] = useState(false)

  useEffect(() => {
    const onScroll = () => setScrolled(scrollY > 8)
    addEventListener("scroll", onScroll, { passive: true })
    onScroll()
    return () => removeEventListener("scroll", onScroll)
  }, [])

  const here = (section: Section) => (current === section ? ("page" as const) : undefined)

  return (
    <header className={s.siteHead} data-scrolled={scrolled || undefined} data-lined={current === "docs" || undefined}>
      <a className={s.brand} href="/" data-clear>
        <Mark className={s.brandMark} />
        <span>Realm</span>
      </a>
      <nav className={s.siteNav} aria-label="Site" data-clear>
        <Link className={`${s.btn} ${s.ghost} ${s.md} ${s.navChangelog}`} href="/changelog" aria-current={here("changelog")}>
          Changelog
        </Link>
        <Link className={`${s.btn} ${s.ghost} ${s.md}`} href="/docs" aria-current={here("docs")}>
          Docs
        </Link>
        {repo}
        <a className={`${s.btn} ${s.primary} ${s.md}`} href="/#download">
          Download
        </a>
      </nav>
    </header>
  )
}
