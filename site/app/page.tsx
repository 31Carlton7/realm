import { RuledLanding } from "@/components/ruled/RuledLanding"
import { downloads } from "@/lib/release"

/**
 * The landing page (components/ruled). The version it names is the changelog's newest, which
 * scripts/check-release-drift.mjs holds it to. Its card is app/opengraph-image.jpg
 * (scripts/home-card.mjs), which every page without a card of its own shows too.
 */
export default async function HomePage() {
  return <RuledLanding downloads={await downloads()} />
}
