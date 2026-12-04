"use client"

import Link from "next/link"
import { useEffect, useState } from "react"

import { Mark } from "@/components/landing/Mark"

import { MODE_KEY } from "./mode"
import s from "./site.module.css"

export type Section = "docs" | "changelog" | "blog"

const SUN = (
  <svg className={s.sun} aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
    <circle cx="8" cy="8" r="2.8" />
    <path d="M8 1.5v1.3M8 13.2v1.3M1.5 8h1.3M13.2 8h1.3M3.4 3.4l.9.9M11.7 11.7l.9.9M3.4 12.6l.9-.9M11.7 4.3l.9-.9" />
  </svg>
)

const MOON = (
  <svg className={s.moon} aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
    <path d="M13.5 9.6A5.6 5.6 0 0 1 6.4 2.5a5.6 5.6 0 1 0 7.1 7.1z" />
  </svg>
)

/**
 * The header on every page: the mark, the name and the newest version, then the site's links, the
 * light and dark switch where a page has both, and the download. It is fixed, and takes the header's
 * glass once the page has scrolled under it. The brand and the links are `data-clear` blocks, so the
 * landing page's sky keeps its stars off them.
 */
export function SiteHead({ current, blog, version, modes }: { current?: Section; blog: boolean; version: string; modes: boolean }) {
  const [scrolled, setScrolled] = useState(false)
  const [dark, setDark] = useState(true)

  useEffect(() => {
    const onScroll = () => setScrolled(scrollY > 8)
    addEventListener("scroll", onScroll, { passive: true })
    onScroll()
    return () => removeEventListener("scroll", onScroll)
  }, [])

  useEffect(() => {
    setDark(document.documentElement.dataset.mode === "dark")
  }, [])

  const toggle = () => {
    const next = document.documentElement.dataset.mode === "dark" ? "light" : "dark"
    document.documentElement.dataset.mode = next
    localStorage.setItem(MODE_KEY, next)
    setDark(next === "dark")
  }

  const here = (section: Section) => (current === section ? ("page" as const) : undefined)

  return (
    <header className={s.siteHead} data-scrolled={scrolled || undefined}>
      <a className={s.brand} href="/" data-clear>
        <Mark className={s.brandMark} />
        <span>Realm</span>
        <span className={s.ver}>{version}</span>
      </a>
      <nav className={s.siteNav} aria-label="Site" data-clear>
        <Link className={`${s.link} ${s.navProduct}`} href="/#product">
          Product
        </Link>
        {blog ? (
          <Link className={`${s.link} ${s.navBlog}`} href="/blog" aria-current={here("blog")}>
            Blog
          </Link>
        ) : null}
        <Link className={`${s.link} ${s.navChangelog}`} href="/changelog" aria-current={here("changelog")}>
          Changelog
        </Link>
        <Link className={`${s.link} ${s.navDocs}`} href="/docs" aria-current={here("docs")}>
          Docs
        </Link>
        {modes ? (
          <button
            className={`${s.btn} ${s.ghost} ${s.md} ${s.sqSm} ${s.modeBtn}`}
            type="button"
            aria-label="Dark mode"
            aria-pressed={dark}
            title="Toggle dark mode"
            onClick={toggle}
          >
            {SUN}
            {MOON}
          </button>
        ) : null}
        <a className={`${s.btn} ${s.primary} ${s.md} ${s.sqSm}`} href="/#download">
          Download
        </a>
      </nav>
    </header>
  )
}
