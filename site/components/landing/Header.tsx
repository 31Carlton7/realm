import { SiteHead, type Section } from "@/components/site/SiteHead"
import { latestRelease } from "@/lib/changelog"

export type { Section }

/** The site's header on every page (components/site/SiteHead), with the newest release's version, so
 *  the header always names the current build. */
export function Header({ current }: { current?: Section }) {
  return <SiteHead current={current} version={latestRelease.version.replace(/^v/, "")} />
}
