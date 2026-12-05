import { DownloadButton, QuietButton } from "@/components/Buttons"
import type { Downloads } from "@/lib/release"

import s from "./landing.module.css"

/** The download again, midway down the landing page. */
export function Start({ downloads }: { downloads: Downloads }) {
  return (
    <section className={s.start} aria-labelledby="start-title">
      <div className={s.column}>
        <div className={s.startBox}>
          <div>
            <h2 className={s.h2} id="start-title">
              Open your first project in Realm.
            </h2>
            <p className={s.startLine}>Free and open source under the MIT licence.</p>
          </div>
          <div className={s.startActions}>
            <DownloadButton downloads={downloads} size="lg" />
            <QuietButton href="/docs">Read the docs</QuietButton>
          </div>
        </div>
      </div>
    </section>
  )
}
