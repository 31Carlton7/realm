"use client"

import { useEffect, useRef, useState } from "react"

import s from "./ruled.module.css"

type State = "waiting" | "playing" | "held" | "paused"

const picture = (space: string) => document.querySelector<HTMLImageElement>(`[data-space="${space}"] [data-look="${document.documentElement.dataset.mode === "dark" ? "dark" : "light"}"] img`)

/** Fetches a space's picture before the space is shown, so the window never opens on an empty plate. */
const ready = async (space: string) => {
  const img = picture(space)
  if (!img) return
  img.loading = "eager"
  await img.decode().catch(() => {})
}

/**
 * Walks the picker through its spaces, and is the button that stops it. The time each one gets is the
 * wash that crosses its tab (`.tabs label::before`): the stylesheet runs it, holds it while a tab is
 * under the pointer or the keyboard, and its end is what moves the picker on. Picking a space by hand
 * ends the walk, and so does asking the system for less motion or less data, until it is played.
 */
export function Tour() {
  const button = useRef<HTMLButtonElement>(null)
  const [state, setState] = useState<State>("waiting")
  const running = state === "playing" || state === "held"

  useEffect(() => {
    const start = () => {
      const { saveData } = (navigator as { connection?: { saveData?: boolean } }).connection ?? {}
      const quiet = saveData || matchMedia("(prefers-reduced-motion: reduce)").matches
      setState((now) => (now === "waiting" ? (quiet ? "paused" : "playing") : now))
    }
    if (document.readyState === "complete") return start()
    addEventListener("load", start, { once: true })
    return () => removeEventListener("load", start)
  }, [])

  useEffect(() => {
    const picker = button.current?.closest("fieldset")
    const tabs = picker?.querySelector<HTMLElement>("[data-tabs]")
    if (!picker || !tabs) return
    const spaces = [...tabs.querySelectorAll("input")]
    const chosen = () => spaces.findIndex((space) => space.checked)
    const after = () => spaces[(chosen() + 1) % spaces.length]
    const listening = new AbortController()
    const on = (type: string, heard: (event: Event) => void) => tabs.addEventListener(type, heard, { signal: listening.signal, passive: true })

    /** Brings the chosen tab to the middle of the strip when the strip is wider than the screen, and leaves the page where it is. */
    const centre = () => {
      const tab = spaces[chosen()].parentElement!
      const still = matchMedia("(prefers-reduced-motion: reduce)").matches
      tabs.scrollTo({ left: tab.offsetLeft - (tabs.clientWidth - tab.offsetWidth) / 2, behavior: still ? "instant" : "smooth" })
    }

    // A click and not a change, so that picking the space already showing keeps it there.
    on("click", () => setState("paused"))
    on("change", centre)
    for (const type of ["pointerover", "pointerdown", "focusin"]) {
      on(type, ({ target }) => {
        const space = (target as Element).closest("label")?.querySelector("input")
        if (space) void ready(space.value)
      })
    }

    // A strip pushed along by hand is being read: moving it then would take it out from under the finger.
    let held = false
    on("touchstart", () => (held = true))
    on("touchend", () => (held = false))
    on("scroll", () => held && setState("paused"))

    // Only a tab's wash counts: the strip's own fade is an animation too.
    const wash = (event: Event) => (event as AnimationEvent).pseudoElement === "::before"
    on("animationstart", (event) => void (wash(event) && ready(after().value)))
    on("animationend", async (event) => {
      if (!wash(event)) return
      const from = chosen()
      const next = after()
      await ready(next.value)
      if (listening.signal.aborted || chosen() !== from || button.current?.dataset.tour === "paused") return
      next.checked = true
      centre()
    })
    return () => listening.abort()
  }, [])

  useEffect(() => {
    const spaces = button.current?.closest("fieldset")?.parentElement
    if (!running || !spaces) return
    let near = true
    const look = () => setState(near && !document.hidden ? "playing" : "held")
    const seen = new IntersectionObserver(([entry]) => {
      near = entry.isIntersecting
      look()
    })
    seen.observe(spaces)
    document.addEventListener("visibilitychange", look)
    return () => {
      seen.disconnect()
      document.removeEventListener("visibilitychange", look)
    }
  }, [running])

  const paused = state === "paused"
  const label = paused ? "Play the tour" : "Pause the tour"
  return (
    <button ref={button} type="button" className={s.tour} data-tour={state} aria-label={label} title={label} onClick={() => setState(paused ? "playing" : "paused")}>
      <svg aria-hidden viewBox="0 0 16 16" width="16" height="16" fill="currentColor">
        {paused ? (
          <path d="M4.5 3.4c0-1 1.1-1.6 1.9-1l6.7 4.5c.8.5.8 1.7 0 2.2l-6.7 4.5c-.8.6-1.9 0-1.9-1z" />
        ) : (
          <>
            <rect x="3.5" y="2.5" width="3.5" height="11" rx="1.2" />
            <rect x="9" y="2.5" width="3.5" height="11" rx="1.2" />
          </>
        )}
      </svg>
    </button>
  )
}
