import { WayOn } from "@/components/ruled/WayOn"
import type { DocPage } from "@/lib/docs"

/**
 * The way on from a page: the pages either side of it in the docs' reading order, the one before on
 * the left and the one after on the right. The docs home is before the first page.
 */
export function PrevNext({ previous, next }: { previous?: DocPage | "home"; next?: DocPage }) {
  const before = previous === "home" ? { href: "/docs", title: "Docs overview" } : previous && { href: `/docs/${previous.slug}`, title: previous.title }
  return (
    <WayOn
      label="More docs"
      before={before && { ...before, label: "Previous", rel: "prev" }}
      after={next && { href: `/docs/${next.slug}`, title: next.title, label: "Next", rel: "next" }}
    />
  )
}
