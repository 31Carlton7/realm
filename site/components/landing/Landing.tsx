import type { CSSProperties, ReactNode } from "react"

import { TESTFLIGHT_LINK } from "@/content/docs/mobile"
import early from "@/content/early.json"
import { faq } from "@/content/home"
import worlds from "@/content/worlds.json"
import type { Downloads } from "@/lib/release"
import { site } from "@/lib/site"

import { Compare } from "./Compare"
import { Crop, type Picture, type Shot } from "./Crop"
import { Download } from "./Download"
import { Footer } from "./Footer"
import { FromBlog } from "./FromBlog"
import { Hero } from "./Hero"
import { Start } from "./Start"
import { World } from "./World"
import s from "./landing.module.css"

const world = (id: string) => {
  const found = worlds.find((w) => w.id === id)
  if (!found) throw new Error(`no world "${id}" in content/worlds.json`)
  return found
}

const captures: Record<string, { w: number; h: number }> = early
const picture = (name: string): Picture => {
  const size = captures[name]
  if (!size) throw new Error(`no capture "${name}" in content/early.json`)
  return { src: `/early/${name}.webp`, src1x: `/early/${name}-1x.webp`, ...size }
}
const shot = (name: string, alt: string, phone?: string, cut = false): Shot => ({
  ...picture(name),
  alt,
  ...(phone ? { phone: picture(phone) } : {}),
  ...(cut ? { cut } : {}),
})

/**
 * The landing page, round three: deep navy space over a new session in the app, and past it, each
 * section in one of the worlds Realm itself opens new sessions onto, with one component from the app
 * in it. The worlds are the app's own pictures (scripts/copy-worlds.mjs), credited at the foot.
 */
export function Landing({ downloads, version, changelog }: { downloads: Downloads; version: string; changelog: string }) {
  return (
    <main className={s.page}>
      <Hero
        downloads={downloads}
        version={version}
        changelog={changelog}
        session={shot(
          "session",
          `A new, empty session in Realm on the Aurora picture, green curtains of light over a dark treeline, asking "What's next in Realm?" over the prompter, set to Opus 5.5.`,
          "session-phone",
        )}
      />

      <Realm
        id="teammates"
        world={world("church")}
        focus={[0.5, 0.6]}
        stage="corner"
        quiet="Teammates and their Lead."
        claim="Tell the Lead what you need and it asks the teammate who fits."
        body={
          <>
            A teammate is an agent that stays in your space, with its own name, job, model and folder. The Lead&apos;s
            chat shows who it asked and whether they&apos;re working or done. Tell it to give a teammate more access and
            it will, with a line in both chats and an Undo. It only does that in a turn you started, and never above its
            own access.
          </>
        }
        main={shot(
          "lead",
          `The Lead's chat. It asked Desktop Polish, Engines and Docs Writer for parts of a release; Engines is working and the other two are done. Below, after "give polish full access", a line says the Lead set @polish to Full access at your request, with an Undo.`,
          "lead-phone",
        )}
        caption="The Lead's chat: three teammates asked, then @polish raised to Full access."
      />

      <Realm
        id="computer"
        world={world("hubble")}
        stage="pair"
        quiet="Team access and the Computer tab."
        claim="Set the whole team's access once, then see what each teammate is doing."
        body={
          <>
            Team access sits at the head of the Team list. One setting puts every teammate in a space on Ask each time,
            Accept edits or Full access, and Full access asks you to confirm first. Each teammate has a Computer tab that
            shows what needs you, what&apos;s working now, what its sessions hold open on this Mac, and what each finished
            session merged or shipped.
          </>
        }
        main={shot(
          "computer",
          "A teammate's Computer tab: Now lists a merge waiting on you and two sessions working, On this Mac lists a build, a dev server and a browser tab, and Done lists finished sessions by day with the pull requests they merged and the releases they shipped.",
          "computer-phone",
        )}
        aside={shot("access", "The sidebar's Team access row set to Full access, over the team's four teammates.")}
        caption="The Release Captain's Computer tab, and Team access on Full access."
      />

      <Realm
        id="agents"
        world={world("sky")}
        focus={[0.6, 0.3]}
        stage="pair"
        spans={{ row: 956, column: 504, phone: 420 }}
        quiet="Every agent in one place."
        claim="Choose the agent and model for each session, and attach the tabs it should read."
        body={
          <>
            The picker lists Claude&apos;s models and the other agents on your computer, like Codex, Cursor and Gemini,
            and each one signs in the way it already does. Attach a browser tab or a terminal to a message and the agent
            reads what it shows. If a page is too long to send whole, the card says so.
          </>
        }
        main={shot(
          "prompter",
          `The prompter with two cards attached, a browser tab named "Find bar preview" and a terminal named realm, over the message "Does the build output match what this PR says it fixes?", set to Opus 5.5.`,
          "prompter-phone",
          true,
        )}
        aside={shot(
          "picker",
          "The model picker: Fable 5.2, Fable 5.1 and Opus 5.5, ticked, then under Other agents Codex on GPT-5.6, Cursor on Composer, and Gemini.",
          undefined,
          true,
        )}
        caption="The model picker, cut to three of Claude's models and three other agents, and a message with a tab and a terminal attached."
      />

      <Realm
        id="subagents"
        world={world("golden-skyline")}
        focus={[0.85, 0.3]}
        stage="pair"
        spans={{ row: 735, column: 735, phone: 390 }}
        quiet="Sub-agents."
        claim="Keep talking to a session while its sub-agents work."
        body={
          <>
            When a session splits work across sub-agents, a tray above the prompter shows each one, what it is doing and
            how long it has run. You can keep asking the session things meanwhile. A request that needs their results
            waits for them, and says so.
          </>
        }
        main={shot(
          "subagents",
          "The prompter with a tray above it: Waiting on 3 sub-agents, 1 of 3 done. Security review is reading src/auth/reset.ts, Test coverage reports 48 tests pass and 1 gap, and Docs check is editing README.md. Above it, a held request: Make it 12 hours once the review is done, which runs when results land.",
          "subagents-phone",
        )}
        caption="Three sub-agents reviewing a pull request, and a request held until they finish."
      />

      <Realm
        id="simulator"
        world={world("sky-islands")}
        focus={[0.3, 0.5]}
        stage="phone"
        spans={{ row: 350, column: 350, phone: 350 }}
        quiet="The simulator, beside the session."
        claim="Watch your iPhone app while the agent works on it."
        body={
          <>
            Open a simulator in the pane next to a session. It runs live, you can tap and type in it, and the agent looks
            at the same screen you do. It needs Xcode on your Mac.
          </>
        }
        main={shot(
          "simulator",
          "The simulator pane, live at 1206 by 2622: an iPhone 17 Pro showing an app's Dashboard with 48.2k requests, a 0.4% error rate, a bar chart and an API keys row.",
        )}
        caption="An iPhone 17 Pro simulator, live in the pane, showing the app's dashboard."
      />

      <Realm
        id="library"
        world={world("bierstadt")}
        focus={[0.5, 0.2]}
        stage="pair"
        spans={{ row: 1068, column: 1068, phone: 430 }}
        quiet="The Library."
        claim="Find anything a session made, in every space."
        body={
          <>
            Screenshots, documents, PDFs and videos land in the Library as sessions make them, newest first. Filter by
            kind or by space, see which agent made each one, and star the ones you come back to.
          </>
        }
        main={shot(
          "library",
          "The Library's Recents across four spaces: a grid of files under Today and Yesterday, each a preview over its name, its kind and size, and the agent or person who made it.",
          "library-phone",
        )}
        caption="Recents in the Library: what was made or added in four spaces, newest first."
      />

      <Start downloads={downloads} />

      <Realm
        id="phone"
        world={world("heade")}
        focus={[0.55, 0.25]}
        stage="phone"
        spans={{ row: 402, column: 402, phone: 402 }}
        quiet="Realm on your iPhone."
        claim="See what needs you, and answer it, away from your desk."
        body={
          <>
            Pair your iPhone in Settings ▸ Devices. It reaches your computer through Realm&apos;s relay, encrypted end to
            end. It shows what&apos;s waiting on you, and you can answer a permission or reply from the notification, or
            message any teammate.{" "}
            {TESTFLIGHT_LINK ? (
              <>
                It&apos;s a free beta on <a href={TESTFLIGHT_LINK} className={s.inline}>TestFlight</a>, for iOS 26.
              </>
            ) : null}
          </>
        }
        main={shot(
          "phone",
          "Realm for iPhone's Home, connected to a MacBook Pro: one session needs you in Work, one scheduled result, and two sessions waiting on you, Staging migration and Sync service storage.",
        )}
        caption="Realm for iPhone's Home: what needs you, from every space."
      />

      <Compare />

      <FromBlog />

      <section className={s.open} aria-labelledby="open-title">
        <div className={s.column}>
          <h2 className={s.h2} id="open-title">
            <span className={s.h2Quiet}>Open source, and yours.</span> MIT licensed. Your work stays on your computer,
            under ~/Realm, and every agent runs on your own sign-in.
          </h2>
          <p className={s.openLink}>
            <a href={site.repo}>Read the source on GitHub</a>
          </p>
        </div>
      </section>

      <section className={s.faq} aria-labelledby="faq-title">
        <div className={s.column}>
          <h2 className={s.h2} id="faq-title">
            Questions
          </h2>
          <div className={s.faqList}>
            {faq.map((item, i) => (
              <details key={item.q} name="faq" open={i === 0} className={s.faqItem}>
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <Download downloads={downloads} version={version} changelog={changelog} />

      <Footer credits />
    </main>
  )
}

type RealmProps = {
  id: string
  world: { file: string; name: string }
  quiet: string
  claim: string
  body: ReactNode
  main: Shot
  aside?: Shot
  caption: string
  /** Where the world's subject sits, kept in the frame. */
  focus?: [number, number]
  /**
   * How the figure sits under the claim, at the column's full width. `corner`: one component in the
   * frame's upper right, so the world's horizon shows below and beside it. `pair`: two components side
   * by side, stacked when they do not fit. Every crop on a stage shares one scale, its size in the app.
   */
  stage: "corner" | "pair" | "phone"
  /**
   * The width in points of what a stage holds, side by side (`row`), stacked (`column`) and on a phone,
   * which sets the scale it shares when the frame is narrower. A pair's defaults are the Computer tab's.
   */
  spans?: { row: number; column: number; phone: number }
}

/** A frame's width, the column's less its padding (landing.module.css .column), for the world's srcset. */
const FRAME_SIZES = "(max-width: 720px) calc(100vw - 40px), min(1184px, 100vw - 56px)"

/** One section: its claim, and one component from the app set in one of the app's worlds. */
function Realm({ id, world, quiet, claim, body, main, aside, caption, focus = [0.5, 0.5], stage, spans }: RealmProps) {
  const style = spans
    ? ({ "--span-row": spans.row, "--span-column": spans.column, "--span-phone": spans.phone } as CSSProperties)
    : undefined
  return (
    <section className={s.realm} aria-labelledby={`${id}-title`} data-stage={stage} style={style}>
      <div className={s.column}>
        <div className={s.claim}>
          <h2 className={s.h2} id={`${id}-title`}>
            <span className={s.h2Quiet}>{quiet}</span> {claim}
          </h2>
          <p className={s.body}>{body}</p>
        </div>
        <figure>
          <div className={s.frame}>
            <World file={world.file} x={focus[0]} y={focus[1]} sizes={FRAME_SIZES} className={s.frameWorld} />
            <div className={s.stage}>
              {aside && <Crop shot={aside} />}
              <Crop shot={main} />
            </div>
          </div>
          <figcaption className={s.caption}>{caption}</figcaption>
        </figure>
      </div>
    </section>
  )
}
