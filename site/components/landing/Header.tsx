import { SiteHead, type Section } from "@/components/site/SiteHead"
import { articles } from "@/lib/blog"
import { latestRelease } from "@/lib/changelog"

export type { Section }

/** The site's header on every page (components/site/SiteHead), with the blog's link once it has an
 *  article and the newest release's version, so the header always names the current build. */
export function Header({ current, modes = true }: { current?: Section; modes?: boolean }) {
  return <SiteHead current={current} blog={articles.length > 0} version={latestRelease.version.replace(/^v/, "")} modes={modes} />
}
