import { site } from "@/lib/site"

/** `owner/name`, from the repository's address. */
export const repoPath = new URL(site.repo).pathname.replace(/^\/|\/$/g, "")

/**
 * One of the repository's public API answers, kept for an hour so visitors never meet GitHub's
 * 60-an-hour limit (Next caches no `fetch` unless asked). Null when GitHub does not answer.
 */
export async function github<T>(path = ""): Promise<T | null> {
  try {
    const response = await fetch(`https://api.github.com/repos/${repoPath}${path}`, {
      headers: { Accept: "application/vnd.github+json" },
      cache: "force-cache",
      next: { revalidate: 3600 },
    })
    return response.ok ? ((await response.json()) as T) : null
  } catch {
    return null
  }
}

/** The repository's stars, or null when GitHub cannot be asked. */
export async function stars(): Promise<number | null> {
  return (await github<{ stargazers_count?: number }>())?.stargazers_count ?? null
}
