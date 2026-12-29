import { SiteHead, type Section } from "@/components/site/SiteHead"
import s from "@/components/site/site.module.css"
import { toolMarks } from "@/lib/agent-marks"
import { stars } from "@/lib/github"
import { site } from "@/lib/site"

export type { Section }

/** 119, then 1.2K. */
const COUNT = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 })

/** The site's header on every page (components/site/SiteHead). */
export function Header({ current }: { current?: Section }) {
  return <SiteHead current={current} repo={<Repository />} />
}

/** GitHub's mark and Realm's stars there, or the mark alone when GitHub could not be asked. */
async function Repository() {
  const count = await stars()
  return (
    <a className={`${s.btn} ${s.tinted} ${s.md}`} href={site.repo} aria-label={count === null ? "Realm on GitHub" : `Realm on GitHub, ${count.toLocaleString("en")} stars`}>
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden>
        <path d={toolMarks.github.d as string} />
      </svg>
      {count === null ? null : <span className={s.stars}>{COUNT.format(count)}</span>}
    </a>
  )
}
