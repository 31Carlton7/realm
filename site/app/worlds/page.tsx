import type { Metadata } from "next"

import { Landing } from "@/components/landing/Landing"
import { latestRelease } from "@/lib/changelog"
import { downloads } from "@/lib/release"

export const metadata: Metadata = { title: "The Worlds landing page", robots: { index: false, follow: false } }

/** The landing page before the ruled one, kept as the rollback and linked from nowhere. */
export default async function WorldsPage() {
  return <Landing downloads={await downloads()} changelog={latestRelease.slug} />
}
