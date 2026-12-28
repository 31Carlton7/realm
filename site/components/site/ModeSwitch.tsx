"use client"

import { useSyncExternalStore } from "react"

import { MODE_KEY } from "./mode"
import s from "./site.module.css"

type Mode = "light" | "dark"

const MODES: { mode: Mode; label: string; icon: React.ReactNode }[] = [
  {
    mode: "light",
    label: "Light",
    icon: (
      <>
        <circle cx="8" cy="8" r="2.8" />
        <path d="M8 1.5v1.3M8 13.2v1.3M1.5 8h1.3M13.2 8h1.3M3.4 3.4l.9.9M11.7 11.7l.9.9M3.4 12.6l.9-.9M11.7 4.3l.9-.9" />
      </>
    ),
  },
  { mode: "dark", label: "Dark", icon: <path d="M13.5 9.6A5.6 5.6 0 0 1 6.4 2.5a5.6 5.6 0 1 0 7.1 7.1z" /> },
]

const root = () => document.documentElement

const watch = (changed: () => void) => {
  const observer = new MutationObserver(changed)
  observer.observe(root(), { attributeFilter: ["data-mode"] })
  return () => observer.disconnect()
}

/** Light or dark, in the foot of every page. The page starts in the system's own look until one is picked here. */
export function ModeSwitch() {
  const now = useSyncExternalStore(watch, () => root().dataset.mode, () => undefined)
  const pick = (mode: Mode) => {
    root().dataset.mode = mode
    localStorage.setItem(MODE_KEY, mode)
  }
  return (
    <div className={s.modes} role="group" aria-label="Appearance">
      {MODES.map(({ mode, label, icon }) => (
        <button key={mode} type="button" data-pick={mode} aria-pressed={now === mode} aria-label={label} title={label} onClick={() => pick(mode)}>
          <svg aria-hidden viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
            {icon}
          </svg>
        </button>
      ))}
    </div>
  )
}
