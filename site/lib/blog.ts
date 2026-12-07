import { entries } from "@/content/blog"
import type { Block } from "@/lib/changelog"
import { coverNames, type CoverName } from "@/lib/covers"

/**
 * The blog's articles: typed modules in content/blog/, built from the changelog's blocks, for the same
 * reason the changelog is (lib/changelog.ts). A bad slug, date or cover fails the build.
 */
export type Article = {
  /** URL segment, kebab-case. Stable once published. */
  slug: string
  title: string
  /** `YYYY-MM-DD`. */
  date: string
  /** One or two sentences. The article's cards show it. */
  summary: string
  cover: CoverName
  /** Built only when `REALM_SITE_DRAFTS=1` is set. */
  draft?: boolean
  body: Block[]
}

export const showDrafts = process.env.REALM_SITE_DRAFTS === "1"

const seen = new Set<string>()
for (const { slug, date, cover } of entries) {
  if (!/^[a-z0-9-]+$/.test(slug)) throw new Error(`blog: "${slug}" is not a kebab-case slug`)
  if (seen.has(slug)) throw new Error(`blog: the slug "${slug}" is used twice`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error(`blog: "${slug}" is dated "${date}", not YYYY-MM-DD`)
  if (!coverNames.includes(cover)) throw new Error(`blog: "${slug}" has no cover "${cover}"`)
  seen.add(slug)
}

/** The articles this build shows, newest first. While there are none, the blog says so (app/blog/page.tsx). */
export const articles: Article[] = entries.filter((article) => showDrafts || !article.draft).sort((a, b) => b.date.localeCompare(a.date))

export function articleBySlug(slug: string): Article | undefined {
  return articles.find((article) => article.slug === slug)
}

export const BLOG_SUMMARY = "Longer writing about Realm: what changed in a release, and why."
