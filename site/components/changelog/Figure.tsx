import type { StaticImageData } from "next/image"
import type { ReactNode } from "react"

import u from "@/components/site/site.module.css"
import { CAPTURE_DENSITY, sceneSrcSet, WINDOW } from "@/lib/frames"
import { shotCorner } from "@/lib/pictures"

import styles from "./prose.module.css"

/** A capture with a narrower cut for phones is one of public/blog, shot at this density. */
const CUT_DENSITY = 2

/**
 * A capture of the app in an entry or an article, in the 3.0 design's frame (site.module.css .shot)
 * with its caption under it, drawn at its size in the app and never wider than the column.
 *
 * An entry's figure is either a whole window (a scene, shot at the window's size, with a 1× copy) or a
 * crop of one, written at the capture's density (lib/frames.ts), so its size in the app is a third of
 * its pixels. One with a `phone` cut is an article's, at CUT_DENSITY, and a phone is shown that cut.
 *
 * Its frame has the window's corner at the capture's scale: round, as the 2.x window an entry's
 * captures come from drew it, and a squircle for an article's, which are 3.0's.
 */
export function Figure({ image, phone, alt, caption }: { image: StaticImageData; phone?: StaticImageData; alt: string; caption: ReactNode }) {
  const scene = image.width === WINDOW.width * CAPTURE_DENSITY ? /\/([a-z-]+)-\d+\.[^/]*$/.exec(image.src)?.[1] : undefined
  const density = phone ? CUT_DENSITY : CAPTURE_DENSITY
  const width = Math.round(image.width / density)
  const height = Math.round(image.height / density)
  const cut = phone ? { src: phone.src, width: Math.round(phone.width / CUT_DENSITY), height: Math.round(phone.height / CUT_DENSITY) } : undefined
  return (
    <figure className={styles.media}>
      <div className={`${u.shot} ${styles.frame}`} {...shotCorner({ width, height }, { shape: cut ? "squircle" : "circle", phone: cut })}>
        <picture>
          {cut ? <source media="(max-width: 639px)" srcSet={cut.src} width={cut.width} height={cut.height} /> : null}
          <img
            src={image.src}
            srcSet={scene ? sceneSrcSet(scene) : undefined}
            sizes={scene ? "(min-width: 1024px) 760px, 100vw" : undefined}
            width={width}
            height={height}
            alt={alt}
            decoding="async"
            draggable={false}
            loading="lazy"
            style={{ width }}
          />
        </picture>
      </div>
      <figcaption className={u.meta}>{caption}</figcaption>
    </figure>
  )
}
