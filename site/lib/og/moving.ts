import type { Metadata } from "next"

import { CARD } from "@/lib/og/layout"
import drawn from "@/lib/og/moving.json"
import { site } from "@/lib/site"

const names: string[] = drawn

/**
 * The moving card called `name`, for a page's Open Graph block: a silent loop that starts on the page's
 * still card. Messages plays it in the still's place, and an app that plays no video keeps the still. A
 * page whose loop has not been drawn (scripts/moving-cards.mjs) gets nothing here, and so only its still.
 *
 * The address is a full one because Next completes a relative image address, but not a video's.
 */
export const movingCard = (name: string): Pick<NonNullable<Metadata["openGraph"]>, "videos"> =>
  names.includes(name) ? { videos: [{ url: `https://${site.domain}/og/moving/${name}.mp4`, type: "video/mp4", ...CARD }] } : {}
