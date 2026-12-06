import type { Metadata } from "next"
import Link from "next/link"

import b from "@/components/blog/blog.module.css"
import { Subpage } from "@/components/landing/Subpage"
import u from "@/components/site/site.module.css"

// The root layout's description is the home's; a missing page has none of its own.
export const metadata: Metadata = {
  title: "Not found",
  description: null,
}

export default function NotFound() {
  return (
    <Subpage wash>
      <main className={`${u.wrap} ${b.journal} pb-24`} aria-labelledby="missing-title">
        <h1 className={u.display} id="missing-title">
          There is nothing at this address.
        </h1>
        <p className={`${u.lede} mt-5 max-w-[34rem]`}>The page may have been renamed, or it may never have existed.</p>
        <div className="mt-8 flex flex-wrap items-center gap-2.5">
          <Link href="/" className={`${u.btn} ${u.secondary} ${u.sqMd}`}>
            Home
          </Link>
          <Link href="/changelog" className={`${u.btn} ${u.ghost} ${u.sqMd}`}>
            Changelog
          </Link>
        </div>
      </main>
    </Subpage>
  )
}
