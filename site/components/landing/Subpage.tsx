import type { ReactNode } from "react"

import { Nodes } from "@/components/ruled/Parts"
import r from "@/components/ruled/ruled.module.css"
import s from "@/components/site/site.module.css"

import { Footer } from "./Footer"
import { Header, type Section } from "./Header"

/**
 * A page past the landing one, in the reader's light or dark: the site's header, the page in the landing
 * page's ruled column, and the foot under a line across it. An index (`wash`) starts on a wash of blue
 * under the header.
 */
export function Subpage({ current, wash = false, children }: { current?: Section; wash?: boolean; children: ReactNode }) {
  return (
    <div className={`${r.page} ${s.subpage} ${wash ? s.wash : ""}`}>
      <Header current={current} />
      <div className={`${r.frame} ${s.field}`}>
        {children}
        <div className={`${r.join} ${r.foot}`}>
          <Nodes />
          <Footer />
        </div>
      </div>
    </div>
  )
}
