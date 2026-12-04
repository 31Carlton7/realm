import { coverSrcSet, type CoverName } from "@/lib/covers"

/** A cover's art. Decorative, and it takes no children: the title beside it says everything. */
export function Cover({ name, sizes, className, lazy = false }: { name: CoverName; sizes: string; className?: string; lazy?: boolean }) {
  return (
    <img
      src={`/covers/${name}-1600.webp`}
      srcSet={coverSrcSet(name)}
      sizes={sizes}
      width={1600}
      height={900}
      alt=""
      decoding="async"
      loading={lazy ? "lazy" : undefined}
      className={className}
    />
  )
}
