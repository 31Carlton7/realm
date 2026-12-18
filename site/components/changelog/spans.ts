/** The inline spans an entry may use: `code`, **bold**, and a [link](https://…). Anything else is a block. */
export const SPAN = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g

const LINK = /^\[([^\]]+)\]\(([^)\s]+)\)$/

/** A span that is a link, as its words and where it goes. */
export function linkOf(part: string): { text: string; href: string } | undefined {
  const match = LINK.exec(part)
  return match ? { text: match[1]!, href: match[2]! } : undefined
}
