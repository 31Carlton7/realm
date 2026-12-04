import Link from "next/link"

import backdrops from "@/content/backdrops.json"
import s from "@/components/site/site.module.css"
import { articles } from "@/lib/blog"
import { latestRelease } from "@/lib/changelog"
import { site } from "@/lib/site"

import { Mark } from "./Mark"
import l from "./landing.module.css"

/**
 * The site's foot on every page: the mark and the version, the links, and who makes Realm. Only the
 * landing page shows the app's pictures, so only it passes `credits` for them.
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
          <span className={s.ver}>{latestRelease.version.replace(/^v/, "")}</span>
        </a>
        <nav className={s.footLinks} aria-label="More">
          <Link href="/#product">Product</Link>
          {articles.length > 0 ? <Link href="/blog">Blog</Link> : null}
          <Link href="/changelog">Changelog</Link>
          <Link href="/docs">Docs</Link>
          <Link href="/#download">Download</Link>
          <a href={site.repo}>Source</a>
        </nav>
        <span className={s.meta}>
          Free and open source. Made by <a href={site.author.site.href}>{site.author.name}</a>.{" "}
          <a href={site.author.x.href}>{site.author.x.handle}</a>
        </span>
      </div>
    </footer>
  )
}
