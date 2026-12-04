import { DownloadButton } from "@/components/Buttons"
import { AppleIcon, LinuxIcon, WindowsIcon } from "@/components/icons"
import u from "@/components/site/site.module.css"
import type { Downloads } from "@/lib/release"

import s from "./landing.module.css"

/**
 * The foot of the page: the download for the reader's system beside the app's icon, then every build
 * of the current release by name, each straight from the release feed (lib/release), with what it is.
 */
export function Download({ downloads, version, changelog }: { downloads: Downloads; version: string; changelog: string }) {
  const builds = [
    { href: downloads.mac, Icon: AppleIcon, name: "Mac", detail: "Apple silicon. Signed, notarized, and updates itself." },
    { href: downloads.windows, Icon: WindowsIcon, name: "Windows", detail: "x64 installer. A preview, not signed yet." },
    { href: downloads.linux, Icon: LinuxIcon, name: "Linux AppImage", detail: "x64, runs on any distribution. A preview." },
    { href: downloads.deb, Icon: LinuxIcon, name: "Linux deb", detail: "x64, installs with apt. A preview." },
  ]
  return (
    <section className={`${u.panel} ${u.sqPanel} ${s.download}`} id="download" aria-labelledby="download-title">
      <div className={`${u.wrap} ${s.downloadInner}`}>
        <div className={s.downloadCopy}>
          <img src="/app-icon.png" alt="" width={72} height={72} />
          <div>
            <h2 className={u.h2} id="download-title">
              Download Realm
            </h2>
            <p className={`${u.body} ${s.body2}`}>Free, and in active development.</p>
          </div>
        </div>
        <div className={s.downloadActions}>
          <DownloadButton downloads={downloads} size="lg" />
          <a className={u.textLink} href={`/changelog/${changelog}`}>
            Read the release notes for {version}
          </a>
        </div>
      </div>
      <ul className={`${u.wrap} ${s.builds}`}>
        {builds.map(({ href, Icon, name, detail }) => (
          <li key={name}>
            <a href={href} className={s.build}>
              <Icon className={s.buildIcon} />
              <span className={s.buildName}>{name}</span>
              <span className={s.buildDetail}>{detail}</span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  )
}
