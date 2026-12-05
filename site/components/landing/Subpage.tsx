import type { ReactNode } from "react"

import s from "@/components/site/site.module.css"

import { Footer } from "./Footer"
import { Header, type Section } from "./Header"

/**
 * A page past the landing one, in the reader's light or dark: the site's header, the page, and the
 * foot. An index (`wash`) starts on a wash of blue under the header, as the 3.0 design's do.
 */
export function Subpage({ current, wash = false, children }: { current?: Section; wash?: boolean; children: ReactNode }) {
  return (
    <div className={`${s.subpage} ${wash ? s.wash : ""}`}>
      <Header current={current} />
      {children}
      <Footer />
    </div>
  )
}
