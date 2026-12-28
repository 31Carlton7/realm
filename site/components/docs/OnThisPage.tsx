"use client"

import { useEffect, useState } from "react"

import d from "./docs.module.css"

/** A docs page's sections, pinned beside it, with the one being read marked: the last whose head has passed under the header. */
export function OnThisPage({ items }: { items: { id: string; label: string }[] }) {
  const [here, setHere] = useState(items[0]?.id)

  useEffect(() => {
    const heads = items.map(({ id }) => document.getElementById(id)).filter((head) => head !== null)
    const read = () => {
      const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 2
      const passed = atEnd ? heads.filter((head) => head.getBoundingClientRect().top < innerHeight) : heads.filter((head) => head.getBoundingClientRect().top < 120)
      setHere((passed.at(-1) ?? heads[0])?.id)
    }
    read()
    addEventListener("scroll", read, { passive: true })
    return () => removeEventListener("scroll", read)
  }, [items])

  return (
    <nav className={d.sections} aria-label="On this page">
      <p>On this page</p>
      <ol>
        {items.map(({ id, label }) => (
          <li key={id}>
            <a href={`#${id}`} aria-current={here === id ? "location" : undefined}>
              {label}
            </a>
          </li>
        ))}
      </ol>
    </nav>
  )
}
