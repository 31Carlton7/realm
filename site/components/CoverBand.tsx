import s from "@/components/landing/landing.module.css"
import type { CoverName } from "@/lib/covers"

import { Cover } from "./Cover"

/** A cover across the whole page, between a title and what it heads. Frameless, with no words on it. */
export function CoverBand({ name, size }: { name: CoverName; size: "entry" | "article" }) {
  return (
    <figure className={s.coverBand} data-size={size} aria-hidden>
      <Cover name={name} sizes="100vw" />
    </figure>
  )
}
