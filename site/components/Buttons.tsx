import type { ReactNode } from "react"

import { AppleIcon, LinuxIcon, WindowsIcon } from "@/components/icons"
import s from "@/components/site/site.module.css"
import type { Downloads, Platform } from "@/lib/release"

/**
 * The site's two button weights, the 3.0 design's primary and secondary (components/site/site.module.css).
 * The primary is the download and nothing else, so a page never has two equal calls to action
 * (design.md, Reject these defaults): the accent fill under white, which scripts/check-contrast.mjs
 * holds to 4.5 : 1 in both modes.
 */
export const PLATFORMS: { id: Platform; name: string; Icon: typeof AppleIcon; icon: string }[] = [
  { id: "mac", name: "Mac", Icon: AppleIcon, icon: "h-4 w-4 -translate-y-px" },
  { id: "windows", name: "Windows", Icon: WindowsIcon, icon: "h-3.5 w-3.5" },
  { id: "linux", name: "Linux", Icon: LinuxIcon, icon: "h-4 w-4" },
]

/**
 * The download, for the reader's own system. All three builds are in the markup and globals.css shows
 * the one `data-os` names — set before the first paint by app/layout.tsx — so the button is right in
 * its first frame, with no swap once the page wakes. Without the script, or on a system Realm has no
 * build for, it is the Mac's.
 */
export function DownloadButton({ downloads, compact = false, size = "md" }: { downloads: Downloads; compact?: boolean; size?: "md" | "lg" }) {
  return PLATFORMS.map(({ id, name, Icon, icon }) => (
    <a
      key={id}
      href={downloads[id]}
      data-platform={id}
      className={`${s.btn} ${s.primary} ${size === "lg" ? s.sqMd : `${s.md} ${s.sqSm}`}`}
    >
      <Icon className={icon} />
      {compact ? "Download" : `Download for ${name}`}
    </a>
  ))
}

export function QuietButton({ href, children, external = false }: { href: string; children: ReactNode; external?: boolean }) {
  return (
    <a href={href} {...(external ? { target: "_blank", rel: "noreferrer noopener" } : {})} className={`${s.btn} ${s.secondary} ${s.sqMd}`}>
      {children}
    </a>
  )
}
