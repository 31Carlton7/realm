import type { Metadata } from "next"
import Link from "next/link"

import b from "@/components/blog/blog.module.css"
import { BackLink } from "@/components/changelog/Contents"
import { Subpage } from "@/components/landing/Subpage"
import u from "@/components/site/site.module.css"
import { doorwayVideo } from "@/lib/og/doorway"
import { shotCorner } from "@/lib/pictures"
import { siteOpenGraph } from "@/lib/site"

const TITLE = "Realm 3 tour"
const DESCRIPTION = "A short video of what is new in Realm 3."

// The card is the picture beside this file, and its loop is og:video. That loop is the card's own, eight
// silent seconds, not the tour: a link preview may fetch only a few megabytes.
export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { ...siteOpenGraph, title: TITLE, description: DESCRIPTION, url: "/tour/3-0-3", videos: [doorwayVideo("tour")] },
}

/**
 * The page the app's "Watch the tour" button opens (realm.computer/tour/3-0-3). It plays one video,
 * public/tour/3-0-3.mp4, with its first frame in public/tour/3-0-3-poster.webp. Both are dropped in
 * when the tour is cut; the page needs no other change. Keep the video under the size Vercel serves
 * from public/ (100 MB per file) and in H.264 with AAC, so Safari and Chromium both play it.
 */
export default function TourPage() {
  return (
    <Subpage>
      <main>
        <header className={`${u.wrap} ${b.storyHeading}`}>
          <BackLink href="/changelog/v3-0-4" label="Back to the changelog" />
          <h1 className={u.display} id="tour-title">
            Realm 3 tour
          </h1>
          <p className={`${u.lede} ${b.summary}`}>What is new in Realm 3, shown in a running app.</p>
        </header>

        <div className={u.wrap}>
          <figure className={u.shot} aria-labelledby="tour-title" {...shotCorner({ width: 1920, height: 1080 })}>
            <video className="block aspect-video h-auto w-full" controls playsInline preload="metadata" poster="/tour/3-0-3-poster.webp">
              <source src="/tour/3-0-3.mp4" type="video/mp4" />
            </video>
          </figure>
        </div>

        <p className={`${u.wrap} ${u.body}`}>
          The full list of changes is in the <Link className={u.textLink} href="/changelog/v3-0-4">changelog</Link>.
        </p>
      </main>
    </Subpage>
  )
}
