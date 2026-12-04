import { DownloadButton } from "@/components/Buttons"
import u from "@/components/site/site.module.css"
import type { Downloads } from "@/lib/release"

import s from "./landing.module.css"

/** The download again, midway down the landing page, on a panel with the accent rising from a corner. */
export function Start({ downloads }: { downloads: Downloads }) {
  return (
    <section className={`${u.panel} ${u.sqPanel} ${s.installBand}`} aria-labelledby="start-title">
      <div className={`${u.wrap} ${s.bandInner}`}>
        <div>
          <h2 className={u.h2} id="start-title">
            Open your first project in Realm.
          </h2>
          <p className={u.body}>Free and open source under the MIT licence.</p>
        </div>
        <DownloadButton downloads={downloads} size="lg" />
      </div>
    </section>
  )
}
