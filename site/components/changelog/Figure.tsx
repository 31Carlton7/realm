import type { StaticImageData } from "next/image"
import type { ReactNode } from "react"

import { Screen } from "@/components/realms/Screen"
import { CAPTURE_DENSITY, WINDOW } from "@/lib/frames"
import { footOf, sceneImage } from "@/lib/pictures"

/** The corner a crop of the window is drawn with: the app's card corner, on the window's own ground. */
const CROP_RADIUS = 12

/** A capture with a narrower cut for phones is one of public/blog, shot at this density. */
const CUT_DENSITY = 2

const partOf = (image: StaticImageData, density: number) => ({
  src: image.src,
  width: Math.round(image.width / density),
  height: Math.round(image.height / density),
  radius: CROP_RADIUS,
})

/**
 * A capture of the app in an entry, shown as the landing page shows its pictures (components/realms/
 * Screen): its own edge for a frame, its caption hanging from its foot.
 *
 * An entry's figure is either a whole window (a scene, shot at the window's size, which also has a 1×
 * copy for phones) or a crop of one, written at the capture's density (lib/frames.ts), so its size in
 * the app is a third of its pixels. One with a `phone` cut is an article's, at CUT_DENSITY.
 */
export function Figure({ image, phone, alt, caption }: { image: StaticImageData; phone?: StaticImageData; alt: string; caption: ReactNode }) {
  if (phone) {
    return <Screen kind="part" image={partOf(image, CUT_DENSITY)} phone={{ image: partOf(phone, CUT_DENSITY) }} alt={alt} caption={caption} />
  }
  const scene = image.width === WINDOW.width * CAPTURE_DENSITY ? /\/([a-z-]+)-\d+\.[^/]*$/.exec(image.src)?.[1] : undefined
  if (scene) {
    return <Screen kind="window" image={sceneImage(scene)} alt={alt} caption={caption} zoom={1} sizes="(min-width: 1024px) 928px, 100vw" />
  }
  // A crop is one of public/product/details, named before the hash the build adds to the file.
  const crop = /\/([a-z-]+)\.[^/]*$/.exec(image.src)?.[1]
  return (
    <Screen
      kind="part"
      image={{ ...partOf(image, CAPTURE_DENSITY), foot: crop ? footOf(`details/${crop}`) : undefined }}
      alt={alt}
      caption={caption}
    />
  )
}
