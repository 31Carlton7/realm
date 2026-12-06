import s from "./landing.module.css"

/** A capture shot at 2x (`src`) and scaled to 1x (`src1x`); `w` and `h` are points, its size in the app. */
export type Picture = { src: string; src1x: string; w: number; h: number }

/**
 * One component from the app, as captured. A phone gets the same component laid out at a phone's
 * width, never the wide one shrunk (design.md).
 */
export type Shot = Picture & {
  alt: string
  phone?: Picture
}

export const srcSet = (p: Picture) => `${p.src1x} ${p.w}w, ${p.src} ${p.w * 2}w`

/** `sizes` overrides the width the browser picks a file for, for a crop the layout sizes itself. */
export function Crop({ shot, sizes, className }: { shot: Shot; sizes?: { wide: string; phone: string }; className?: string }) {
  const { phone } = shot
  return (
    <picture className={`${s.crop} ${className ?? ""}`}>
      {phone && (
        <source
          media="(max-width: 720px)"
          srcSet={srcSet(phone)}
          sizes={sizes?.phone ?? `${phone.w}px`}
          width={phone.w}
          height={phone.h}
        />
      )}
      <img
        src={shot.src}
        srcSet={srcSet(shot)}
        sizes={sizes?.wide ?? `${shot.w}px`}
        width={shot.w}
        height={shot.h}
        alt={shot.alt}
        decoding="async"
      />
    </picture>
  )
}
