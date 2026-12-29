import { coverSrcSet, type CoverName } from "@/lib/covers"

/**
 * A cover's art. Decorative, and it takes no children: the title beside it says everything. The
 * `<picture>` round it is for React, which preloads a bare `<img>`: a link to this page is prefetched
 * with that preload in it, so every cover on the blog came down with the landing page.
 */
export function Cover({ name, sizes, className, lazy = false }: { name: CoverName; sizes: string; className?: string; lazy?: boolean }) {
  return (
    <picture style={{ display: "contents" }}>
      <img
        src={`/covers/${name}-1600.webp`}
        srcSet={coverSrcSet(name)}
        sizes={sizes}
        width={1600}
        height={900}
        alt=""
        decoding="async"
        draggable={false}
        loading={lazy ? "lazy" : undefined}
        className={className}
      />
    </picture>
  )
}
