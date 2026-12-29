import type { CSSProperties, ReactNode } from "react"

import sizes from "@/content/landing.json"

import { AppShot, type ShotName } from "./Shot"
import s from "./ruled.module.css"

/** The Mac's own three buttons, which the captures leave room for. `points` is the width the window was laid out at. */
export function Lights({ points }: { points: number }) {
  return (
    <span className={s.lights} style={{ "--points": points } as CSSProperties} aria-hidden>
      <i />
      <i />
      <i />
    </span>
  )
}

/** Realm's whole window, at the shape it was photographed. What it is given stands on top of it. */
export function Window({ name, alt, size, children }: { name: ShotName; alt: string; size: string; children?: ReactNode }) {
  const { w, h } = sizes[name]
  return (
    <div className={s.window} style={{ "--shape": `${w} / ${h}` } as CSSProperties} data-shot={name}>
      <AppShot name={name} alt={alt} size={size} />
      <Lights points={w} />
      {children}
    </div>
  )
}
