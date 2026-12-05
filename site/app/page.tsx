import { Landing } from "@/components/landing/Landing"
import { latestRelease } from "@/lib/changelog"
import { downloads } from "@/lib/release"

/**
 * The landing page: the Worlds hero, a turning row of spaces, then the 3.0 design's sections
 * (components/landing). The version it names is the changelog's newest, which
 * scripts/check-release-drift.mjs holds it to.
 */
export default async function HomePage() {
  return (
    <Landing downloads={await downloads()} changelog={latestRelease.slug} />
  )
}
