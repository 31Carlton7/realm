import Link from "next/link"

import b from "@/components/blog/blog.module.css"
import { WayOn } from "@/components/ruled/WayOn"
import u from "@/components/site/site.module.css"
import { releaseNeighbours, releaseOf, shortTitle, type Entry } from "@/lib/changelog"

/** Under an entry's notes: the changes that shipped in a release, or the release a change shipped in. */
export function Shipped({ entry }: { entry: Entry }) {
  const release = releaseOf(entry.slug)
  if (!release) return null

  if (!entry.version) {
    return (
      <div className={b.shipped}>
        <p className={u.meta}>Shipped in</p>
        <Link className={u.textLink} href={`/changelog/${release.slug}`}>
          {shortTitle(release)}
        </Link>
      </div>
    )
  }

  if (release.changes.length === 0) return null
  return (
    <section className={b.shipped} aria-labelledby="shipped-title">
      <p className={u.meta} id="shipped-title">
        {release.changes.length} {release.changes.length === 1 ? "change" : "changes"} shipped in {release.version}
      </p>
      <ul className={b.changes}>
        {release.changes.map((change) => (
          <li key={change.slug}>
            <Link href={`/changelog/${change.slug}`}>
              <span>{change.title}</span>
              <span>{change.area}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

/**
 * The way on from an entry: the releases either side of a release, or the changes either side of a
 * change in its own. Newer is on the left and older on the right, the way the index reads down.
 */
export function Onward({ entry }: { entry: Entry }) {
  const release = releaseOf(entry.slug)
  if (!release) return null

  const side = (label: string, to?: Entry) => to && { href: `/changelog/${to.slug}`, label, title: shortTitle(to) }
  if (entry.version) {
    const { newer, older } = releaseNeighbours(release.slug)
    return <WayOn className={b.wayOn} label="More releases" before={side("Newer release", newer)} after={side("Previous release", older)} />
  }

  const index = release.changes.findIndex((change) => change.slug === entry.slug)
  return (
    <WayOn
      className={b.wayOn}
      label="More in this release"
      before={side(`Newer in ${release.version}`, release.changes[index - 1])}
      after={side(`Older in ${release.version}`, release.changes[index + 1])}
    />
  )
}
