import { Fragment, type CSSProperties, type ReactNode } from "react"

import { DownloadButton } from "@/components/Buttons"
import u from "@/components/site/site.module.css"
import type { Downloads } from "@/lib/release"

import { Header } from "./Header"
import { Worlds } from "./Worlds"
import s from "./landing.module.css"

const TITLE = "A space for every project."

/**
 * The 3.0 design's Worlds hero (realm-3-0-design/site/hero-2-worlds): the copy over a turning row of
 * spaces, each a doorway with that project's work inside (Worlds.tsx). `fallback`, a still of a
 * space, shows where the row would be without WebGL. The copy is one `data-clear` block, which
 * tests/clear-text.test.mjs and scripts/check-hero-text.mjs hold to quiet ground.
 */
export function Hero({ downloads, fallback }: { downloads: Downloads; fallback: ReactNode }) {
  return (
    <section className={`${s.hero} ${s.heroWorlds}`} aria-labelledby="home-title">
      <Header />
      <Worlds fallback={fallback} />
      <div className={s.heroCopy} data-clear>
        <h1 className={`${u.display} ${s.display}`} id="home-title" data-words>
          {TITLE.split(" ").map((word, i) => (
            <Fragment key={i}>
              {i > 0 ? " " : null}
              <span className={s.w} style={{ "--wi": i } as CSSProperties}>
                {word}
              </span>
            </Fragment>
          ))}
        </h1>
        <p className={`${u.lede} ${s.lede}`} data-reveal style={{ "--i": 5 } as CSSProperties}>
          Run Claude Code and Codex on your Mac. Give every project a space for its sessions, browser, terminal and files.
        </p>
        <div className={s.actions} data-reveal style={{ "--i": 7 } as CSSProperties}>
          <DownloadButton downloads={downloads} size="lg" />
          <a className={`${u.btn} ${u.secondary} ${u.sqMd}`} href="#product">
            See the workspace
          </a>
        </div>
      </div>
    </section>
  )
}
