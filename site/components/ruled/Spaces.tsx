import sizes from "@/content/landing.json"

import { AppShot, avifSet, type ShotName } from "./Shot"
import { Tour } from "./Tour"
import { Lights } from "./Window"
import s from "./ruled.module.css"

/** What each space is for, which is what its tab says: the name on the window is the project's own. In the order the window's own rail has them. */
const SPACES: { name: ShotName; label: string; picture: string; alt: string }[] = [
  { name: "space-site", label: "Web dev", picture: "fieldnote", alt: "The Fieldnote space: a session beside the web page it is editing, with a button picked in Design mode" },
  { name: "space-docs", label: "Documents", picture: "garden", alt: "The Riverside Garden space: a session cutting a grant proposal to one page, with the document, its planting plan and its budget open beside it" },
  { name: "space-mobile", label: "Mobile dev", picture: "ridgeline", alt: "The Ridgeline space: a session checking a trail map on a live iPhone simulator" },
  { name: "space-sheets", label: "Spreadsheets", picture: "bakery", alt: "The Juniper Bakery space: a session that worked out what sold best, with a chart of it, beside the week’s sales in a spreadsheet" },
  { name: "space-api", label: "API dev", picture: "harbor", alt: "The Harbor API space: a session that added rate limiting, with the two files it changed ready to review" },
  { name: "space-browser", label: "Browser tasks", picture: "trip", alt: "The Summer Trip space: Claude’s own cursor holding a lakeside campsite in the browser, with the payment left to you" },
  { name: "space-school", label: "Assignments", picture: "biology", alt: "The Biology 110 space: a session that checked a lab report against the rubric and is asking before it submits it" },
]

/** The window's width in the page, and, on a phone, the width it is drawn at before the frame crops it. */
const WINDOW = "(max-width: 740px) 760px, (max-width: 1368px) calc(100vw - 48px), 1320px"

/** Names the look in use before the first picture is laid out, so the opening's window is fetched with the page rather than after it. */
const PRELOAD = `(function(){var m=document.documentElement.dataset.mode==="dark"?"dark":"light",l=document.createElement("link");l.rel="preload";l.as="image";l.type="image/avif";l.fetchPriority="high";l.imageSizes=${JSON.stringify(WINDOW)};l.imageSrcset=${JSON.stringify(avifSet("space-site-MODE", sizes["space-site"].widths))}.replaceAll("MODE",m);document.head.append(l)})()`

/**
 * Realm's window, with the space it shows picked above it: radio buttons and no script, so it works
 * before the page wakes and the arrow keys move through it. Tour then walks through them by itself.
 */
export function Spaces() {
  return (
    <div className={s.spaces}>
      <script dangerouslySetInnerHTML={{ __html: PRELOAD }} />
      <fieldset className={s.picker} data-clear>
        <legend className="sr-only">Show a space</legend>
        <div className={s.tabs} data-tabs>
          {SPACES.map(({ name, label, picture }, i) => (
            <label key={name}>
              <input type="radio" name="space" value={name} defaultChecked={i === 0} />
              <img src={`/landing/spaces/${picture}.svg`} width={20} height={20} alt="" draggable={false} />
              {label}
            </label>
          ))}
        </div>
        <Tour />
        <noscript>
          <style>{"[data-tour]{display:none}"}</style>
        </noscript>
      </fieldset>
      <div className={s.window}>
        {SPACES.map(({ name, alt }) => (
          <div key={name} className={s.pane} data-space={name}>
            <AppShot name={name} alt={alt} size={WINDOW} />
          </div>
        ))}
        <Lights points={sizes["space-site"].w} />
      </div>
    </div>
  )
}
