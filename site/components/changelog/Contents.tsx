import s from "@/components/blog/blog.module.css"
import u from "@/components/site/site.module.css"

/** "On this page": a link to each section of an entry or an article, pinned beside the reading column. */
export function Contents({ items }: { items: { id: string; label: string }[] }) {
  return (
    <nav className={s.contents} aria-label="On this page" hidden={items.length === 0}>
      <h2>On this page</h2>
      <ol>
        {items.map((item) => (
          <li key={item.id}>
            <a className={u.textLink} href={`#${item.id}`}>
              {item.label}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  )
}

/** The way back from an entry or an article to its index. */
export function BackLink({ href, label }: { href: string; label: string }) {
  return (
    <a className={`${u.textLink} ${s.back}`} href={href}>
      <svg aria-hidden="true" viewBox="0 0 20 20" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <path d="M15 10H5m0 0 4 4m-4-4 4-4" />
      </svg>
      {label}
    </a>
  )
}
