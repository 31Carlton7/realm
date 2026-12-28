import sizes from "@/content/landing.json"

import s from "./ruled.module.css"

export type ShotName = keyof typeof sizes

export const avifSet = (file: string, widths: readonly number[]) => widths.map((w) => `/landing/${file}-${w}.avif ${w}w`).join(", ")

/**
 * A picture of the app from scripts/shoot-landing.mjs, in the reader's light or dark. Both looks are in
 * the markup and the one not in use is `display: none`, so, being lazy, it is never fetched. `size` is
 * the `sizes` of the box it is drawn in: the browser then takes the file with a pixel for every one of
 * the screen's.
 */
export function AppShot({ name, alt, size, className = "" }: { name: ShotName; alt: string; size: string; className?: string }) {
  const { w, h, widths } = sizes[name]
  return (["light", "dark"] as const).map((mode) => (
    <picture key={mode} className={`${s.shot} ${className}`} data-look={mode}>
      <source type="image/avif" srcSet={avifSet(`${name}-${mode}`, widths)} sizes={size} />
      <img src={`/landing/${name}-${mode}.webp`} width={w} height={h} alt={alt} loading="lazy" decoding="async" draggable={false} />
    </picture>
  ))
}

/** A sky (scripts/render-sky.mjs) with its grain, filling the box it is in. */
export function Sky({ name, widths, size, height }: { name: "sky" | "stage-a" | "stage-b" | "close"; widths: readonly number[]; size: string; height: number }) {
  return (
    <div className={s.sky} data-sky aria-hidden>
      {(["light", "dark"] as const).map((mode) => (
        <picture key={mode} className={s.shot} data-look={mode}>
          <source type="image/avif" srcSet={avifSet(`${name}-${mode}`, widths)} sizes={size} />
          <img src={`/landing/${name}-${mode}-1920.webp`} width={widths.at(-1)} height={height} alt="" loading="lazy" decoding="async" draggable={false} />
        </picture>
      ))}
    </div>
  )
}
