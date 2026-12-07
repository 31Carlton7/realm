import Link from "next/link"

import b from "@/components/blog/blog.module.css"
import u from "@/components/site/site.module.css"
import { releaseNeighbours, releaseOf, shortTitle, type Entry } from "@/lib/changelog"

/**
 * The way on from an entry, under its notes.
 *
 * From a release: the changes that shipped in it, then the releases either side of it. From a change:
 * the release it shipped in, and the changes either side of it in that release. Newer is on the left
 * and older on the right, the way the index reads down.
 */
export function Onward({ entry }: { entry: Entry }) {
  const release = releaseOf(entry.slug)
  if (!release) return null

  if (entry.version) {
    const { newer, older } = releaseNeighbours(release.slug)
    return (
      <nav className={b.nextRelease} aria-label="More releases">
        {release.changes.length > 0 ? (
          <section aria-labelledby="shipped-title">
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
        ) : null}
        <Pair newer={newer ? { entry: newer, label: "Newer release" } : undefined} older={older ? { entry: older, label: "Previous release" } : undefined} />
      </nav>
    )
  }

  const index = release.changes.findIndex((change) => change.slug === entry.slug)
  const newer = release.changes[index - 1]
  const older = release.changes[index + 1]
  return (
    <nav className={b.nextRelease} aria-label="More in this release">
      <p className={u.meta}>Shipped in</p>
      <Link className={u.textLink} href={`/changelog/${release.slug}`}>
        {shortTitle(release)}
      </Link>
      <Pair
        newer={newer ? { entry: newer, label: `Newer in ${release.version}` } : undefined}
        older={older ? { entry: older, label: `Older in ${release.version}` } : undefined}
      />
    </nav>
  )
}

type Side = { entry: Entry; label: string }

function Pair({ newer, older }: { newer?: Side; older?: Side }) {
  if (!newer && !older) return null
  return (
    <div className={b.neighbours}>
      {newer ? <Neighbour side={newer} /> : <span aria-hidden />}
      {older ? <Neighbour side={older} /> : null}
    </div>
  )
}

function Neighbour({ side }: { side: Side }) {
  return (
    <div>
      <p className={u.meta}>{side.label}</p>
      <Link className={u.textLink} href={`/changelog/${side.entry.slug}`}>
        {shortTitle(side.entry)}
      </Link>
    </div>
  )
}
