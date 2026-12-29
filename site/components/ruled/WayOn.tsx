import type { Route } from "next"
import Link from "next/link"

import { Nodes } from "./Parts"
import s from "./ruled.module.css"

type Side = { href: string; label: string; title: string; rel?: "prev" | "next" }

/** The foot of a page that has others either side of it: one half of the column for each, the whole half a link. */
export function WayOn({ label, before, after, className = "" }: { label: string; before?: Side; after?: Side; className?: string }) {
  if (!before && !after) return null
  return (
    <nav aria-label={label} className={`${s.wayOn} ${className}`}>
      <Nodes />
      {before ? <Half {...before} /> : null}
      {after ? <Half {...after} end /> : null}
    </nav>
  )
}

function Half({ href, label, title, rel, end }: Side & { end?: boolean }) {
  return (
    <Link href={href as Route} rel={rel} data-end={end}>
      <span>{label}</span>
      {title}
    </Link>
  )
}
