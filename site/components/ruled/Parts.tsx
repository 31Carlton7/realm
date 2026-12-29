import type { Route } from "next"
import Link from "next/link"
import type { ReactNode } from "react"

import { AppShot, Sky, type ShotName } from "./Shot"
import { Window } from "./Window"
import s from "./ruled.module.css"

/** The two nodes where a section's line crosses the column's edges. */
export function Nodes() {
  return <i className={s.nodes} aria-hidden />
}

export function Chevron() {
  return (
    <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="m4.5 2.5 3.5 3.5-3.5 3.5" />
    </svg>
  )
}

export function Section({ id, title, lede, link, children }: { id?: string; title: string; lede: string; link?: { href: Route; label: string }; children: ReactNode }) {
  return (
    <section className={`${s.join} ${s.section}`} id={id}>
      <Nodes />
      <div className={s.sectionHead}>
        <h2 className={s.h2}>{title}</h2>
        <p>{lede}</p>
        {link ? (
          <Link className={s.more} href={link.href}>
            {link.label}
            <Chevron />
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  )
}

export function Tiles({ children }: { children: ReactNode }) {
  return <div className={s.tiles}>{children}</div>
}

export function Tile({ shot, alt, title, children }: { shot: ShotName; alt: string; title: string; children: ReactNode }) {
  return (
    <article>
      <div className={s.tile}>
        <AppShot name={shot} alt={alt} size="(max-width: 740px) calc(100vw - 72px), (max-width: 1320px) 31vw, 350px" />
      </div>
      <h3>{title}</h3>
      <p>{children}</p>
    </article>
  )
}

export function Drawn({ drawing, title, children }: { drawing: ReactNode; title: string; children: ReactNode }) {
  return (
    <article>
      <div className={s.tile}>{drawing}</div>
      <h3>{title}</h3>
      <p>{children}</p>
    </article>
  )
}

const STAGE = [828, 1248, 1872, 2496]

/** One of the two skies a picture stands on (scripts/render-sky.mjs). */
export function Stage({ sky, size = "max(900px, min(100vw, 1248px))" }: { sky: "stage-a" | "stage-b"; size?: string }) {
  return <Sky name={sky} widths={STAGE} size={size} height={1664} />
}

/** A claim over the whole window it is about, drawn at the size it has on a Mac. */
export function Feature({ shot, sky, alt, title, aside, children }: { shot: ShotName; sky: "stage-a" | "stage-b"; alt: string; title: string; aside: string; children: ReactNode }) {
  return (
    <section className={`${s.join} ${s.feature}`}>
      <Nodes />
      <div className={s.featureHead}>
        <h2 className={s.h2}>
          {title} <span>{aside}</span>
        </h2>
        <p>{children}</p>
      </div>
      <div className={s.stage}>
        <Stage sky={sky} />
        <Window name={shot} alt={alt} size="(max-width: 740px) 760px, (max-width: 1248px) calc(100vw - 96px), 1120px" />
      </div>
    </section>
  )
}

/** A claim beside one part of the window. */
export function Split({ shot, sky, alt, title, aside, children }: { shot: ShotName; sky: "stage-a" | "stage-b"; alt: string; title: string; aside: string; children: ReactNode }) {
  return (
    <section className={`${s.join} ${s.split}`}>
      <Nodes />
      <div className={s.splitCopy}>
        <h2 className={s.h3}>
          {title} <span>{aside}</span>
        </h2>
        <p>{children}</p>
      </div>
      <div className={s.stage}>
        <Stage sky={sky} />
        <div className={s.card}>
          <AppShot name={shot} alt={alt} size="640px" />
        </div>
      </div>
    </section>
  )
}
