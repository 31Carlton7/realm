import type { CSSProperties, ReactNode } from "react"

import type { ScreenImage } from "@/components/realms/Screen"
import { headings, type Block, type Shot } from "@/lib/docs"
import { CAPTURE_DENSITY } from "@/lib/frames"
import { partImage, sceneImage } from "@/lib/pictures"
import crops from "@/public/docs/crops.json"

import { CopyButton } from "./CopyButton"
import styles from "./docs.module.css"
import { inline } from "./inline"

/**
 * A docs page's body, block by block. Heads carry the ids `headings` gives them, so the outline built
 * from the same blocks links to them.
 */
export function DocsProse({ blocks }: { blocks: Block[] }) {
  const ids = new Map(headings(blocks).map((heading) => [heading.index, heading.id]))
  return (
    <div className={styles.prose}>
      {blocks.map((block, key) => {
        switch (block.kind) {
          case "p":
            return <p key={key}>{inline(block.text)}</p>
          case "h2":
          case "h3": {
            const id = ids.get(key)
            const Head = block.kind
            return (
              <Head key={key} id={id}>
                <a href={`#${id}`}>{inline(block.text)}</a>
              </Head>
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
          case "steps":
            return (
              <ol key={key} className={styles.steps}>
                {block.items.map((item, index) => (
                  <li key={index}>{inline(item)}</li>
                ))}
              </ol>
            )
          case "code":
            return (
              <div key={key} className={styles.code}>
                {block.label ? (
                  <div className={styles.codeHead}>
                    <span>{block.label}</span>
                    <CopyButton text={block.text} />
                  </div>
                ) : (
                  <CopyButton text={block.text} />
                )}
                <pre>
                  <code>{block.text}</code>
                </pre>
              </div>
            )
          case "callout":
            return (
              <div key={key} role="note" data-tone={block.tone} className={styles.callout}>
                <span>{block.tone === "note" ? "Note" : block.tone === "tip" ? "Tip" : "Careful"}</span>
                {inline(block.text)}
              </div>
            )
          case "table":
            return (
              <div key={key} className={styles.tableWrap}>
                {/* A table of shortcuts keeps its keys in one column at one place on the page, so the
                    page's several tables of them line up rather than each sizing to its own words. */}
                <table className={styles.table} data-shape={block.head.at(-1) === "Keys" ? "keys" : undefined}>
                  <thead>
                    <tr>
                      {block.head.map((cell, index) => (
                        <th key={index} scope="col">
                          {inline(cell)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, r) => (
                      <tr key={r}>
                        {row.map((cell, c) => (
                          <td key={c}>{inline(cell)}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          case "figure":
            return <DocFigure key={key} shot={block.shot} alt={block.alt} caption={inline(block.caption)} phoneCaption={block.phoneCaption ? inline(block.phoneCaption) : undefined} />
        }
      })}
    </div>
  )
}

const SIZES = "(min-width: 1024px) 672px, 100vw"

/** The capture a figure shows: a whole window, a part of one photographed on its own, a crop, or one of the changelog's. */
function capture(shot: Shot): ScreenImage | null {
  if ("detail" in shot) return { src: shot.detail.src, width: shot.detail.width / CAPTURE_DENSITY, height: shot.detail.height / CAPTURE_DENSITY, radius: 12 }
  if ("crop" in shot) {
    const crop = (crops as Record<string, { width: number; height: number; radius: number }>)[shot.crop]
    return crop ? { src: `/docs/${shot.crop}.webp`, ...crop } : null
  }
  return "part" in shot ? partImage(shot.part) : sceneImage(shot.scene)
}

/**
 * A capture on a band across the column, near the size it has in the app, with what it shows under it. A
 * part that was photographed again for a phone is swapped for that on one, and its caption with it.
 */
function DocFigure({ shot, alt, caption, phoneCaption }: { shot: Shot; alt: string; caption: ReactNode; phoneCaption?: ReactNode }) {
  const image = capture(shot)
  if (!image) return null
  const phone = "part" in shot ? partImage(`${shot.part}-phone`) : null
  const shape = {
    "--wide": `${image.width}px`,
    "--aspect": image.width / image.height,
    "--corner": image.radius / image.width,
    ...(phone ? { "--phone-wide": `${phone.width}px`, "--phone-aspect": phone.width / phone.height, "--phone-corner": phone.radius / phone.width } : {}),
  } as CSSProperties
  return (
    <figure className={styles.figure} style={shape} data-phone={phone ? "" : undefined}>
      <div>
        <picture>
          {phone ? <source media="(max-width: 639px)" srcSet={phone.src} width={phone.width} height={phone.height} /> : null}
          <img src={image.src} srcSet={image.srcSet} sizes={image.srcSet ? SIZES : undefined} alt={alt} width={image.width} height={image.height} loading="lazy" decoding="async" draggable={false} />
        </picture>
      </div>
      <figcaption>
        {phone && phoneCaption ? (
          <>
            <span className="max-sm:hidden">{caption}</span>
            <span className="sm:hidden">{phoneCaption}</span>
          </>
        ) : (
          caption
        )}
      </figcaption>
    </figure>
  )
}
