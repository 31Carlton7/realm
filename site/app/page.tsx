import type { Metadata } from "next"

import { Landing } from "@/components/landing/Landing"
import { latestRelease } from "@/lib/changelog"
import { doorwayVideo } from "@/lib/og/doorway"
import { downloads } from "@/lib/release"
import { siteOpenGraph } from "@/lib/site"

// The home's card is app/opengraph-image.jpg, which every page without a card of its own shows too.
// Its loop is the home's alone: a page with another picture would otherwise play this one over it.
export const metadata: Metadata = {
  openGraph: { ...siteOpenGraph, videos: [doorwayVideo("home")] },
}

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
