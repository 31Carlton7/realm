import Link from "next/link"

import backdrops from "@/content/backdrops.json"
import { ModeSwitch } from "@/components/site/ModeSwitch"
import s from "@/components/site/site.module.css"
import { latestRelease } from "@/lib/changelog"
import { site } from "@/lib/site"

import { Mark } from "./Mark"
import l from "./landing.module.css"

/**
 * The site's foot on every page: the mark, the links, who makes Realm, the newest version, and the light
 * and dark switch. A page that shows the picture behind the new session passes `credits` for it.
 */
export function Footer({ credits = false }: { credits?: boolean }) {
  return (
    <footer>
      {credits ? (
        <p className={`${s.wrap} ${l.credits}`}>
          The picture behind the new session is one Realm shows there.{" "}
          {backdrops.map((w) => (
            <span key={w.id} className={l.credit}>
              {w.name}: {w.credit}
            </span>
          ))}
        </p>
      ) : null}
      <div className={`${s.siteFoot} ${s.wrap}`}>
        <a className={s.brand} href="/">
          <Mark className={s.brandMark} />
          <span>Realm</span>
        </a>
        <nav className={s.footLinks} aria-label="More">
          <Link href="/#product">Product</Link>
          <Link href="/blog">Blog</Link>
          <Link href="/changelog">Changelog</Link>
          <Link href="/docs">Docs</Link>
          <Link href="/#download">Download</Link>
          <a href={site.repo}>GitHub</a>
        </nav>
        <span className={s.footEnd}>
          <span className={s.meta}>
            Made by <a href={site.author.site.href}>{site.author.name}</a>. Version&nbsp;<span className={s.ver}>{latestRelease.version.replace(/^v/, "")}</span>
          </span>
          <ModeSwitch />
        </span>
      </div>
    </footer>
  )
}
