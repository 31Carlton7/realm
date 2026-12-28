import { readFile } from "node:fs/promises"
import { join } from "node:path"

import { ImageResponse } from "next/og"
import type { ReactNode } from "react"

import { articleBySlug, articles } from "@/lib/blog"
import { changelog, entryBySlug, formatDate, isWithdrawn, releases, type Entry } from "@/lib/changelog"
import { coverOfEntry, type CoverName } from "@/lib/covers"
import { docBySlug, docs, groupOf, plainText } from "@/lib/docs"
import { drawing, drawingFor, type DrawingName } from "@/lib/og/drawings"
import metrics from "@/lib/og/fonts/metrics.json"
import { BAND, CARD, COLUMN, DRAWING, HEAD, PAD, stripEdges } from "@/lib/og/layout"

/**
 * The share cards of the changelog, the docs and the blog, drawn by next/og at build in the landing
 * page's language (components/ruled): a white ground, one ruled column with a node at each crossing, and
 * the site's own faces (lib/og/fonts, derived by scripts/og-fonts.py). Each kind has its own picture:
 *   a release   its number, cut out of its cover
 *   a change    its title over a strip of its release's cover
 *   changelog   one strip of cover for every release so far
 *   docs        a line drawing of the page's group, on the sky
 *   blog        its newest articles, on a sheet lying on the newest one's cover
 *   an article  its own first page, lying on its cover
 * The home's card and the tours' are pictures in app/ (scripts/home-card.mjs).
 *
 * scripts/moving-cards.mjs draws the moving cards' frames with these same functions, handing them the
 * moment's own art or drawing where a card takes one.
 */

/** The site's inks (app/globals.css), in hex: Satori reads no oklch. */
const INK = "#1a1c1f"
const INK_2 = "#606163"
const RULE = "rgba(26, 28, 31, 0.16)"
const GROUND = "#ffffff"
/** What stands where a withdrawn build has no cover. */
const BLANK = "#dfe1e4"

/** The headings' weight on the site is 560; the cut the cards carry is 580, which Satori has to be told is 600. */
const HEADING = 600

// Every path below is spelled out from the site's root, so the build traces only these files into the
// server's output rather than the whole project.
let fonts: Promise<NonNullable<ConstructorParameters<typeof ImageResponse>[1]>["fonts"]> | undefined
const loadFonts = () =>
  (fonts ??= Promise.all([
    readFile(join(process.cwd(), "lib/og/fonts/Inter-400.ttf")),
    readFile(join(process.cwd(), "lib/og/fonts/Inter-580.ttf")),
    readFile(join(process.cwd(), "lib/og/fonts/JetBrainsMono-400.ttf")),
  ]).then(([regular, heading, mono]) => [
    { name: "Inter", data: regular, weight: 400, style: "normal" },
    { name: "Inter", data: heading, weight: HEADING, style: "normal" },
    // For the few symbols entries use that Inter has no glyph for.
    { name: "JetBrains Mono", data: mono, weight: 400, style: "normal" },
  ]))

const dataUri = (type: string) => (bytes: Buffer) => `data:${type};base64,${bytes.toString("base64")}`
const covers = new Map<CoverName, Promise<string>>()
const loadCover = (name: CoverName) => {
  if (!covers.has(name)) covers.set(name, readFile(join(process.cwd(), "public/covers", `${name}-og.jpg`)).then(dataUri("image/jpeg")))
  return covers.get(name)!
}
let mark: Promise<Buffer> | undefined
const loadMark = () => (mark ??= readFile(join(process.cwd(), "public/realm-mark.svg")))
let stage: Promise<string> | undefined
const loadStage = () => (stage ??= readFile(join(process.cwd(), "public/og/stage.jpg")).then(dataUri("image/jpeg")))

/** The two Inter cuts' advances (scripts/og-fonts.py), which the words are measured by before Satori
 *  sets them, so a title takes the size that fits and a summary is cut where it fits. */
type Cut = "400" | "580"
const advance = (cut: Cut) => metrics[cut] as Record<string, number>

/** A line's width in px as Satori sets it: each character's advance at this size and the tracking after
 *  it. Kerning is left out: Inter's mostly tightens a line, and the box keeps 8 px in hand for the rest. */
function width(text: string, size: number, cut: Cut, tracking = 0): number {
  const table = advance(cut)
  let units = 0
  let count = 0
  for (const char of text) {
    units += table[char] ?? table["M"]!
    count++
  }
  return (units * size) / metrics.unitsPerEm + tracking * count
}

/** How many lines `text` takes in a box this wide, broken at spaces the way Satori breaks them. */
function lineCount(text: string, box: number, size: number, cut: Cut, tracking = 0): number {
  const room = box - 8
  let count = 1
  let line = ""
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word
    if (line && width(next, size, cut, tracking) > room) {
      count++
      line = word
    } else line = next
  }
  return count
}

/** How a run of words is set: its line height, and its tracking in ems. */
type Setting = { line: number; tracking: number }
const TITLE: Setting = { line: 1.04, tracking: -0.045 }
/** A release's few words, too small to be set as tight as a title. */
const SENTENCE: Setting = { line: 1.24, tracking: -0.02 }

/** Type any smaller cannot be read where a card is shown at 500 px wide. */
const SMALLEST = 28

/**
 * A title's size: the largest, from `most` down, that sets it in the box, where a word on its own line
 * still has to fit the width.
 */
function titleSize(text: string, box: { width: number; height: number }, most: number, { line, tracking: ems } = TITLE): number {
  const fits = (size: number) => {
    const tracking = ems * size
    const longest = Math.max(...text.split(" ").map((word) => width(word, size, "580", tracking)))
    return longest <= box.width - 8 && lineCount(text, box.width, size, "580", tracking) * size * line <= box.height
  }
  let size = most
  while (size > SMALLEST && !fits(size)) size -= 2
  return size
}

/** A hyphen inside a word holds the word together: Satori would otherwise break "sign-in" after its
 *  hyphen, which the measuring above, breaking only at spaces, does not expect. */
const keepWords = (text: string) => text.replace(/(?<=\w)-(?=\w)/g, "\u2011")

const Title = ({ text, size, top = 0, setting = TITLE }: { text: string; size: number; top?: number; setting?: Setting }) => (
  <div style={{ display: "flex", marginTop: top, fontSize: size, fontWeight: HEADING, lineHeight: setting.line, letterSpacing: setting.tracking * size, textWrap: "balance" }}>{text}</div>
)

/** Realm's name at the head of every card, the section beside it unless the title says it, and what dates or counts the card at the far end. */
const Head = ({ mark, label, meta }: { mark: string; label?: string; meta?: string }) => (
  <div style={{ display: "flex", alignItems: "center", height: HEAD, padding: `0 ${PAD}px`, fontSize: 32, letterSpacing: -0.8 }}>
    <img src={mark} alt="" width={40} height={48} />
    <div style={{ display: "flex", marginLeft: 14, fontWeight: HEADING }}>Realm</div>
    {label ? <div style={{ display: "flex", marginLeft: 11, color: INK_2 }}>{label}</div> : null}
    {meta ? <div style={{ display: "flex", marginLeft: "auto", fontSize: 28, color: INK_2, letterSpacing: -0.5 }}>{meta}</div> : null}
  </div>
)

const NODE = dataUri("image/svg+xml")(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="18" height="16"><path fill="${INK}" d="M4.5 0H13.5L18 8L13.5 16H4.5L0 8Z"/></svg>`))

/** The column's two lines, and a line across the card at each height in `rows` with a node where they cross. */
const Rules = ({ columns, rows }: { columns: readonly number[]; rows: readonly number[] }) => (
  <div style={{ display: "flex", position: "absolute", left: 0, top: 0, width: CARD.width, height: CARD.height }}>
    {columns.map((x) => (
      <div key={x} style={{ position: "absolute", left: x - 1, top: 0, width: 2, height: CARD.height, backgroundColor: RULE }} />
    ))}
    {rows.map((y) => (
      <div key={y} style={{ position: "absolute", left: 0, top: y - 1, width: CARD.width, height: 2, backgroundColor: RULE }} />
    ))}
    {rows.flatMap((y) => columns.map((x) => <img key={`${x} ${y}`} src={NODE} alt="" width={18} height={16} style={{ position: "absolute", left: x - 9, top: y - 8 }} />))}
  </div>
)

const respond = async (children: ReactNode) =>
  new ImageResponse(<div style={{ display: "flex", position: "relative", width: CARD.width, height: CARD.height, backgroundColor: GROUND, fontFamily: "Inter", color: INK }}>{children}</div>, {
    ...CARD,
    fonts: await loadFonts(),
  })

/** A card on the ruled column: the head over a line, and what the card holds under it. */
async function ruled(label: string | undefined, meta: string, children: ReactNode) {
  const mark = dataUri("image/svg+xml")(await loadMark())
  return respond(
    <>
      <Rules columns={[COLUMN.left, COLUMN.left + COLUMN.width]} rows={[HEAD]} />
      <div style={{ display: "flex", flexDirection: "column", position: "absolute", left: COLUMN.left, top: 0, width: COLUMN.width, height: CARD.height }}>
        <Head mark={mark} label={label} meta={meta} />
        {children}
      </div>
    </>,
  )
}

/** The words' width inside the ruled column. */
const WORDS = COLUMN.width - 2 * PAD

const NUMBER_TRACKING = -0.055

/** A release's few words: its `short`, else its own name (`Realm v0.5.1: signed and notarized`), else its summary's first sentence. */
function releaseWords(entry: Entry): string {
  const name = entry.title.match(/^Realm\s+\S+:\s*(.+)$/)?.[1]
  const words = entry.short ?? name ?? plainText(entry.summary).match(/^.+?[.!?](?=\s|$)/)?.[0] ?? entry.summary
  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** The box a release's words are set in, over its number. */
const SENTENCE_BOX = { width: WORDS, height: 108 }

/** The words, less the clauses at their end that do not fit the box at the smallest size. */
function trimmed(words: string): string {
  const most = Math.floor(SENTENCE_BOX.height / (SMALLEST * SENTENCE.line))
  const clauses = words.split(/(?<=[,;:])\s/)
  while (clauses.length > 1 && lineCount(clauses.join(" "), SENTENCE_BOX.width, SMALLEST, "580", SENTENCE.tracking * SMALLEST) > most) clauses.pop()
  return clauses.join(" ").replace(/[,;:]$/, "…")
}

/** A release: its number as large as the column takes, cut out of its cover. A withdrawn build has no cover, and its number is blank. */
async function releaseCard(entry: Entry & { version: string }, cover: CoverName | null, moment?: string) {
  const number = entry.version.replace(/^v/, "")
  const size = Math.min(420, Math.floor((WORDS + 20) / (width(number, 1, "580") + NUMBER_TRACKING * number.length)))
  const words = keepWords(trimmed(releaseWords(entry)))
  const wordsSize = titleSize(words, SENTENCE_BOX, 42, SENTENCE)
  const art = moment ?? (cover ? await loadCover(cover) : undefined)
  return ruled(
    "Changelog",
    `${cover ? "" : "Withdrawn · "}${formatDate(entry.date)}`,
    <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", height: CARD.height - HEAD, padding: `30px ${PAD}px 0` }}>
      <Title text={words} size={wordsSize} setting={SENTENCE} />
      <div
        style={{
          display: "flex",
          width: COLUMN.width,
          marginLeft: -size * 0.04,
          marginBottom: 44 - size * 0.137,
          fontSize: size,
          fontWeight: HEADING,
          lineHeight: 1,
          letterSpacing: NUMBER_TRACKING * size,
          ...(art ? { color: "transparent", backgroundImage: `url(${art})`, backgroundSize: "100% 100%", backgroundClip: "text" } : { color: BLANK }),
        }}
      >
        {number}
      </div>
    </div>,
  )
}

/** A change that shipped inside a release: its title, over a strip of the release's cover. */
async function changeCard(entry: Entry, cover: CoverName | null) {
  const strip = 176
  const room = CARD.height - HEAD - strip
  const title = keepWords(entry.title)
  return ruled(
    "Changelog",
    formatDate(entry.date),
    <div style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", height: room, padding: `0 ${PAD}px` }}>
        <Title text={title} size={titleSize(title, { width: WORDS, height: room - 56 }, 128)} />
      </div>
      {cover ? <img src={await loadCover(cover)} alt="" width={COLUMN.width} height={strip} style={{ objectFit: "cover" }} /> : null}
    </div>,
  )
}

/** An entry's card, or nothing for a slug the changelog does not have. */
export async function entryCard(slug: string, moment?: string): Promise<ImageResponse | null> {
  const entry = entryBySlug(slug)
  if (!entry) return null
  const cover = coverOfEntry(entry)
  return entry.version ? releaseCard({ ...entry, version: entry.version }, cover, moment) : changeCard(entry, cover)
}

/** The changelog's card: a strip of cover for every release so far, the first on the left. */
export async function indexCard() {
  const room = CARD.height - HEAD - BAND
  const oldestFirst = [...releases].reverse()
  const edges = stripEdges(oldestFirst.length)
  const strips = await Promise.all(
    oldestFirst.map(async ({ slug }, index) => {
      const cover = coverOfEntry(entryBySlug(slug)!)
      return { slug, art: cover && (await loadCover(cover)), ...edges[index]! }
    }),
  )
  return ruled(
    undefined,
    `${releases.length} releases since ${formatDate(oldestFirst[0]!.date)}`,
    <div style={{ display: "flex", flexDirection: "column" }}>
      <div style={{ display: "flex", alignItems: "center", height: room, padding: `0 ${PAD}px 12px` }}>
        <Title text="Changelog" size={184} />
      </div>
      <div style={{ display: "flex", position: "relative", height: BAND }}>
        {strips.map(({ slug, art, left, right }) =>
          art ? (
            <img key={slug} src={art} alt="" width={right - left} height={BAND} style={{ position: "absolute", left, top: 0, objectFit: "cover" }} />
          ) : (
            <div key={slug} style={{ position: "absolute", left, top: 0, width: right - left, height: BAND, backgroundColor: BLANK }} />
          ),
        )}
      </div>
    </div>,
  )
}

/** A moment of the docs home's moving card: its sky, and how far each plate is raised. */
type DocsMoment = { sky?: string; lifts?: readonly number[] }

/** A docs card: the words on the page, and a drawing on the sky beside them. */
async function docsFace({ label, over, title, most, picture }: { label?: string; over: string; title: string; most: number; picture: DrawingName }, moment: DocsMoment = {}) {
  const [markSvg, sky] = await Promise.all([loadMark(), moment.sky ?? loadStage()])
  const words = DRAWING.left - COLUMN.left - 2 * PAD
  const text = keepWords(title)
  return respond(
    <>
      <Rules columns={[COLUMN.left]} rows={[HEAD]} />
      <div style={{ display: "flex", flexDirection: "column", position: "absolute", left: COLUMN.left, top: 0, width: DRAWING.left - COLUMN.left, height: CARD.height }}>
        <Head mark={dataUri("image/svg+xml")(markSvg)} label={label} />
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", flexGrow: 1, padding: `0 ${PAD}px 24px` }}>
          <div style={{ display: "flex", fontSize: 30, letterSpacing: -0.6, color: INK_2 }}>{over}</div>
          <Title text={text} size={titleSize(text, { width: words, height: 360 }, most)} top={14} />
        </div>
      </div>
      <img src={sky} alt="" width={DRAWING.width} height={DRAWING.height} style={{ position: "absolute", left: DRAWING.left, top: 0 }} />
      <img src={dataUri("image/svg+xml")(Buffer.from(drawing(picture, markSvg.toString(), moment.lifts)))} alt="" width={DRAWING.width} height={DRAWING.height} style={{ position: "absolute", left: DRAWING.left, top: 0 }} />
    </>,
  )
}

/** A docs page's card: its group over its title, beside the group's drawing. */
export async function docsCard(slug: string): Promise<ImageResponse | null> {
  const doc = docBySlug(slug)
  if (!doc) return null
  const group = groupOf(slug)?.title
  return docsFace({ label: "Docs", over: group ?? "Realm docs", title: doc.title, most: 104, picture: drawingFor(group) })
}

/** The docs home's card. */
export const docsIndexCard = (moment?: DocsMoment) => docsFace({ over: `${docs.length} pages`, title: "Docs", most: 208, picture: "docs" }, moment)

/** Where the sheet lies on a blog card: its cover shows over it and, wider, at its right. */
const SHEET = { left: 72, top: 60, width: 808 } as const
/** The cover is drawn a tenth larger than the card, from its left edge, which moves its subject out from under the sheet. */
const UNDER = { width: CARD.width * 1.1, height: CARD.height * 1.1 }

/** A sheet of paper on a cover, running off the foot of the card, over `under` more. */
async function paper({ cover, label, meta, under = 0 }: { cover: CoverName; label?: string; meta?: string; under?: number }, children: ReactNode) {
  const [art, markSvg] = await Promise.all([loadCover(cover), loadMark()])
  return respond(
    <>
      <img src={art} alt="" {...UNDER} style={{ position: "absolute", left: 0, top: (CARD.height - UNDER.height) / 2 }} />
      {Array.from({ length: under }, (_, n) => under - n).map((n) => (
        <div key={n} style={{ position: "absolute", left: SHEET.left + n * 36, top: SHEET.top + n * 28, width: SHEET.width, height: CARD.height, borderRadius: 26, backgroundColor: `rgba(255, 255, 255, ${0.8 - n * 0.24})` }} />
      ))}
      <div style={{ display: "flex", flexDirection: "column", position: "absolute", ...SHEET, height: CARD.height, borderRadius: 26, backgroundColor: GROUND, boxShadow: "0 16px 48px rgba(12, 28, 72, 0.28)" }}>
        <Head mark={dataUri("image/svg+xml")(markSvg)} label={label} meta={meta} />
        <div style={{ display: "flex", flexDirection: "column", padding: `12px ${PAD}px 0` }}>{children}</div>
      </div>
    </>,
  )
}

const Paragraph = ({ text, top }: { text: string; top: number }) => (
  <div style={{ display: "flex", marginTop: top, fontSize: 32, lineHeight: 1.44, letterSpacing: -0.5, color: INK_2 }}>{text}</div>
)

/** An article's card, or nothing for a slug this build does not have. */
export async function articleCard(slug: string): Promise<ImageResponse | null> {
  const article = articleBySlug(slug)
  if (!article) return null
  const title = keepWords(article.title)
  const opening = article.body.flatMap((block) => (block.kind === "p" ? [plainText(block.text)] : [])).slice(0, 4)
  return paper(
    { cover: article.cover, label: "Blog", meta: formatDate(article.date) },
    <div style={{ display: "flex", flexDirection: "column" }}>
      <Title text={title} size={titleSize(title, { width: SHEET.width - 2 * PAD, height: 230 }, 184)} />
      {opening.map((text, index) => (
        <Paragraph key={index} text={text} top={index ? 22 : 30} />
      ))}
    </div>,
  )
}

/** The blog's card: its newest articles, on the newest one's cover. */
export const blogIndexCard = () =>
  paper(
    { cover: articles[0]?.cover ?? "cobalt", under: 2 },
    <div style={{ display: "flex", flexDirection: "column" }}>
      <Title text="Blog" size={200} />
      {articles.slice(0, 2).map(({ slug, title, date, summary }) => (
        <div key={slug} style={{ display: "flex", flexDirection: "column", marginTop: 32, paddingTop: 22, borderTop: `2px solid ${RULE}` }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <div style={{ display: "flex", fontSize: 40, fontWeight: HEADING, letterSpacing: -1 }}>{title}</div>
            <div style={{ display: "flex", fontSize: 28, letterSpacing: -0.5, color: INK_2 }}>{formatDate(date)}</div>
          </div>
          <Paragraph text={summary} top={8} />
        </div>
      ))}
    </div>,
  )

export const ENTRY_ALT =
  "A card from Realm's changelog: Realm's mark and name and the date at the head, and under them either the release's number in large figures cut out of its cover art, or the change's title over a band of that art."

export const indexAlt = () =>
  `Realm's changelog: the word Changelog over a band of ${releases.length} strips, one of each release's cover art since ${formatDate(releases.at(-1)!.date)}.`

export const DOCS_ALT =
  "A card from Realm's docs: the page's title on white, beside a white line drawing on a blue sky with Realm's mark in it."

export const ARTICLE_ALT = "A card from Realm's blog: the article's title and first lines on a white page, lying on the article's cover art."

export const BLOG_INDEX_ALT = "Realm's blog: the word Blog and the newest article's title and summary on a white page, lying on that article's cover art."
