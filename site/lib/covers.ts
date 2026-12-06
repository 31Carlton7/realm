import covers from "@/content/covers.json"
import { isWithdrawn, releaseOf, type Entry } from "@/lib/changelog"
import { hash } from "@/lib/og/layout"

/**
 * The covers: one piece of art recoloured into eighteen families, each a set of files in public/covers
 * (scripts/encode-covers.mjs). A release keeps the one content/covers.json gives it, or else one picked
 * by its slug from `order`. The `extra` covers are only ever assigned, so adding one does not move the
 * pick for a release that has none.
 */
export type CoverName =
  | "cobalt"
  | "glacier"
  | "midnight"
  | "periwinkle"
  | "lagoon"
  | "violet"
  | "orchid"
  | "jade"
  | "teal"
  | "aurora"
  | "moss"
  | "citrus"
  | "sand"
  | "copper"
  | "ember"
  | "crimson"
  | "rose"
  | "silver"
  | "doorway"

const rotation = covers.order as CoverName[]
export const coverNames = [...rotation, ...covers.extra] as CoverName[]

const assigned: Record<string, string> = covers.assign

export const coverFor = (slug: string): CoverName => (assigned[slug] as CoverName | undefined) ?? rotation[hash(slug) % rotation.length]!

/** The cover on an entry's page and card: its release's. A withdrawn build has none. */
export const coverOfEntry = (entry: Entry): CoverName | null => (isWithdrawn(entry) ? null : coverFor(releaseOf(entry.slug)?.slug ?? entry.slug))

export const coverSrcSet = (name: CoverName) => `/covers/${name}-800.webp 800w, /covers/${name}-1600.webp 1600w`
