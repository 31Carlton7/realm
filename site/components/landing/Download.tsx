import { DownloadButton } from "@/components/Buttons"
import u from "@/components/site/site.module.css"
import type { Downloads } from "@/lib/release"

import s from "./landing.module.css"

/**
 * The foot of the page: the download for the reader's system beside the app's icon, straight from the
 * release feed (lib/release), and a line under it with the previews for the other systems.
 */
export function Download({ downloads, changelog }: { downloads: Downloads; changelog: string }) {
  return (
    <>
      <section className={`${u.panel} ${u.sqPanel} ${s.download}`} id="download" aria-labelledby="download-title">
        <div className={`${u.wrap} ${s.downloadInner}`}>
          <div className={s.downloadCopy}>
            <img src="/app-icon.png" alt="" width={72} height={72} />
            <div>
              <h2 className={u.h2} id="download-title">
                Download Realm
              </h2>
              <p className={`${u.body} ${s.body2}`}>Free and open source. For Macs with Apple silicon.</p>
            </div>
          </div>
          <div className={s.downloadActions}>
            <DownloadButton downloads={downloads} size="lg" />
            <a className={u.textLink} href={`/changelog/${changelog}`}>
              Read the release notes
            </a>
          </div>
        </div>
      </section>
      <p className={`${u.wrap} ${u.meta} ${s.otherPlatforms}`}>
        Previews for other systems: <a href={downloads.windows}>Windows</a>,{" "}
        <a href={downloads.linux}>Linux AppImage</a>, <a href={downloads.deb}>Linux deb</a>.
      </p>
    </>
  )
}
