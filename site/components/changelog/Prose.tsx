import type { ReactNode } from "react"

import { outline, type Block } from "@/lib/changelog"

import docs from "../docs/docs.module.css"
import { Figure } from "./Figure"
import styles from "./prose.module.css"
import { SPAN, linkOf } from "./spans"

export function inline(text: string): ReactNode[] {
  return text.split(SPAN).map((part, index) => {
    if (part.length > 2 && part.startsWith("`") && part.endsWith("`")) {
      return <code key={index}>{part.slice(1, -1)}</code>
    }
    if (part.length > 4 && part.startsWith("**") && part.endsWith("**")) {
      return <strong key={index}>{inline(part.slice(2, -2))}</strong>
    }
    const link = linkOf(part)
    if (link) {
      return (
        <a key={index} href={link.href} target="_blank" rel="noreferrer noopener" className={docs.link}>
          {link.text}
        </a>
      )
    }
    return part
  })
}

/** An entry's body, block by block. Section heads carry the ids `outline` gives them, so a table of
 *  contents built from the same blocks links to them. */
export function Prose({ blocks, story = false }: { blocks: Block[]; story?: boolean }) {
  const ids = new Map(outline(blocks).map((section) => [section.index, section.id]))
  return (
    <div className={`${styles.prose} ${story ? styles.story : ""}`}>
      {blocks.map((block, key) => {
        switch (block.kind) {
          case "p":
            return <p key={key}>{inline(block.text)}</p>
          case "h": {
            const id = ids.get(key)
            return (
              <h2 key={key} id={id}>
                <a href={`#${id}`}>{inline(block.text)}</a>
              </h2>
            )
          }
          case "ul":
            return (
              <ul key={key}>
                {block.items.map((item, index) => (
                  <li key={index}>{inline(item)}</li>
                ))}
              </ul>
            )
          case "code":
            return (
              <pre key={key}>
                <code>{block.text}</code>
              </pre>
            )
          case "note":
            return (
              <div key={key} role="note" className={styles.note}>
                <span>Note</span>
                {inline(block.text)}
              </div>
            )
          case "figure":
            return <Figure key={key} image={block.image} phone={block.phone} alt={block.alt} caption={inline(block.caption)} />
        }
      })}
    </div>
  )
}
