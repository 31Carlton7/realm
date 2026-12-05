"use client"

import { useEffect, useRef, type ReactNode } from "react"

import u from "@/components/site/site.module.css"

import s from "./landing.module.css"
import { worlds } from "./worlds/scene"

/**
 * The hero's row of worlds (worlds/scene.ts), each world's name under its tile. If WebGL is missing or
 * its context is lost, the canvas is marked `data-failed` and `fallback` shows instead. Once mounted,
 * the hero is marked `data-anim` and then `data-in`, so its title comes in word by word and the rest
 * fades up; under Reduce Motion it is never marked and the copy simply shows.
 */
export function Worlds({ fallback }: { fallback: ReactNode }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const labels = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = canvas.current
    const names = labels.current
    const hero = el?.parentElement
    if (!el || !hero) return
    const fail = () => {
      el.dataset.failed = ""
    }
    let stage: ReturnType<typeof worlds> | undefined
    try {
      stage = worlds(el, { assets: "/worlds-hero/", labels: names, onFail: fail })
    } catch (error) {
      console.warn("Realm scene unavailable", error)
      fail()
    }
    let frame = 0
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      hero.dataset.anim = ""
      void document.fonts.ready.then(() => {
        frame = requestAnimationFrame(() => {
          hero.dataset.in = ""
        })
      })
    }
    return () => {
      cancelAnimationFrame(frame)
      stage?.destroy()
      names?.replaceChildren()
    }
  }, [])

  return (
    <>
      <canvas ref={canvas} className={s.scene} aria-hidden />
      <figure className={`${s.heroFallback} ${u.shot}`}>{fallback}</figure>
      <div ref={labels} className={s.worldLabels} aria-hidden />
    </>
  )
}
