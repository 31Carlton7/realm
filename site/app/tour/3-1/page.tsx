import type { Metadata } from "next"
import Link from "next/link"

import b from "@/components/blog/blog.module.css"
import { BackLink } from "@/components/changelog/Contents"
import { Subpage } from "@/components/landing/Subpage"
import u from "@/components/site/site.module.css"
import { doorwayVideo } from "@/lib/og/doorway"
import { shotCorner } from "@/lib/pictures"
import { siteOpenGraph } from "@/lib/site"

const TITLE = "Realm 3.1 tour"
const DESCRIPTION = "A short video of what is new in Realm 3.1."

// The card is the picture beside this file, and its loop is og:video. That loop is the card's own, eight
// silent seconds, not the tour: a link preview may fetch only a few megabytes.
export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { ...siteOpenGraph, title: TITLE, description: DESCRIPTION, url: "/tour/3-1", videos: [doorwayVideo("tour-3-1")] },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },
}

/**
 * The page the app's "Watch the tour" button opens (realm.computer/tour/3-1). It plays one video,
 * public/tour/3-1.mp4, with its poster in public/tour/3-1-poster.webp. Both are dropped in
 * when the tour is cut; the page needs no other change. Keep the video under the size Vercel serves
 * from public/ (100 MB per file) and in H.264 with AAC, so Safari and Chromium both play it.
 */
export default function TourPage() {
  return (
    <Subpage>
      <main>
        <header className={`${u.wrap} ${b.storyHeading}`}>
          <BackLink href="/changelog/v3-1-0" label="Back to the changelog" />
          <h1 className={u.display} id="tour-title">
            Realm 3.1 tour
          </h1>
          <p className={`${u.lede} ${b.summary}`}>Jupyter notebooks open as notebooks, Realm watches your pull request for you, browser panes get incognito tabs, and typing / opens a new menu.</p>
        </header>

        <div className={u.wrap}>
          <figure className={u.shot} aria-labelledby="tour-title" {...shotCorner({ width: 1920, height: 1080 })}>
            <video className="block aspect-video h-auto w-full" controls playsInline preload="metadata" poster="/tour/3-1-poster.webp">
              <source src="/tour/3-1.mp4" type="video/mp4" />
            </video>
          </figure>
        </div>

        <p className={`${u.wrap} ${u.body}`}>
          The full list of changes is in the <Link className={u.textLink} href="/changelog/v3-1-0">changelog</Link>.
        </p>
      </main>
    </Subpage>
  )
}
