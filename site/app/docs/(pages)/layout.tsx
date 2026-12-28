import { DocsNav } from "@/components/docs/DocsNav"
import d from "@/components/docs/docs.module.css"
import { groups } from "@/lib/docs"

/**
 * A page of the docs beside a map of them all. The map is the layout's, so it stays where it is while the
 * reader moves from page to page; on a phone it folds into one control at the head of the page. The docs'
 * front page is a map itself, so it goes without.
 */
export default function PagesLayout({ children }: { children: React.ReactNode }) {
  const nav = groups.map((group) => ({ title: group.title, pages: group.pages.map(({ slug, title }) => ({ slug, title })) }))
  return (
    <div className={d.shell}>
      <aside className={d.side}>
        <DocsNav groups={nav} />
      </aside>
      <main id="content" className={d.main}>
        {children}
      </main>
    </div>
  )
}
