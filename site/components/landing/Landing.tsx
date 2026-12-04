import type { CSSProperties, ReactNode } from "react"

import { TESTFLIGHT_LINK } from "@/content/docs/mobile"
import early from "@/content/early.json"
import { faq } from "@/content/home"
import type { Downloads } from "@/lib/release"
import u from "@/components/site/site.module.css"
import { site } from "@/lib/site"

import { Compare } from "./Compare"
import { Crop, type Picture, type Shot } from "./Crop"
import { Download } from "./Download"
import { Footer } from "./Footer"
import { FromBlog } from "./FromBlog"
import { Hero } from "./Hero"
import { Start } from "./Start"
import s from "./landing.module.css"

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
 * The landing page: round three's hero, deep navy space over a new session in the app, then the 3.0
 * design's sections on the dark ground. Each one is a claim and the component from the app it is
 * about, drawn at its size in the app. The page is always dark, whatever the reader's mode.
 */
export function Landing({ downloads, version, changelog }: { downloads: Downloads; version: string; changelog: string }) {
  return (
    <main className={s.page} data-mode="dark">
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

      <section className={`${u.panel} ${u.sqPanel} ${s.workspace}`} id="product" aria-labelledby="teammates-title">
        <div className={`${u.wrap} ${s.workspaceInner}`}>
          <div className={s.workspaceCopy}>
            <h2 className={u.h2} id="teammates-title">
              Tell the Lead what you need and it asks the teammate who fits.
            </h2>
            <p className={`${u.lede} ${s.lede2}`}>
              A teammate is an agent that stays in your space, with its own name, job, model and folder. The Lead&apos;s
              chat shows who it asked and whether they&apos;re working or done. Tell it to give a teammate more access and
              it will, with a line in both chats and an Undo. It only does that in a turn you started, and never above its
              own access.
            </p>
          </div>
          <Frame
            shots={[
              shot(
                "lead",
                `The Lead's chat. It asked Desktop Polish, Engines and Docs Writer for parts of a release; Engines is working and the other two are done. Below, after "give polish full access", a line says the Lead set @polish to Full access at your request, with an Undo.`,
                "lead-phone",
              ),
            ]}
            caption="The Lead's chat: three teammates asked, then @polish raised to Full access."
            corner={u.sqXl}
            hideCaption
          />
        </div>
      </section>

      <div className={`${u.wrap} ${s.evidence}`}>
        <Feature
          id="computer"
          reverse
          claim="Set the whole team's access once, then see what each teammate is doing."
          body={
            <>
              Team access sits at the head of the Team list. One setting puts every teammate in a space on Ask each time,
              Accept edits or Full access, and Full access asks you to confirm first. Each teammate has a Computer tab
              that shows what needs you, what&apos;s working now, what its sessions hold open on this Mac, and what each
              finished session merged or shipped.
            </>
          }
          shots={[
            shot(
              "computer",
              "A teammate's Computer tab: Now lists a merge waiting on you and two sessions working, On this Mac lists a build, a dev server and a browser tab, and Done lists finished sessions by day with the pull requests they merged and the releases they shipped.",
              "computer-phone",
            ),
            shot("access", "The sidebar's Team access row set to Full access, over the team's four teammates."),
          ]}
          caption="The Release Captain's Computer tab, and Team access on Full access."
        />

        <Feature
          id="agents"
          claim="Choose the agent and model for each session, and attach the tabs it should read."
          body={
            <>
              The picker lists Claude&apos;s models and the other agents on your computer, like Codex, Cursor and Gemini,
              and each one signs in the way it already does. Attach a browser tab or a terminal to a message and the agent
              reads what it shows. If a page is too long to send whole, the card says so.
            </>
          }
          shots={[
            shot(
              "picker",
              "The model picker: Fable 5.2, Fable 5.1 and Opus 5.5, ticked, then under Other agents Codex on GPT-5.6, Cursor on Composer, and Gemini.",
              undefined,
              true,
            ),
            shot(
              "prompter",
              `The prompter with two cards attached, a browser tab named "Find bar preview" and a terminal named realm, over the message "Does the build output match what this PR says it fixes?", set to Opus 5.5.`,
              "prompter-phone",
              true,
            ),
          ]}
          caption="The model picker, cut to three of Claude's models and three other agents, and a message with a tab and a terminal attached."
        />
      </div>

      <Start downloads={downloads} />

      <div className={`${u.wrap} ${s.evidence}`}>
        <Feature
          id="subagents"
          claim="Keep talking to a session while its sub-agents work."
          body={
            <>
              When a session splits work across sub-agents, a tray above the prompter shows each one, what it is doing and
              how long it has run. You can keep asking the session things meanwhile. A request that needs their results
              waits for them, and says so.
            </>
          }
          shots={[
            shot(
              "subagents",
              "The prompter with a tray above it: Waiting on 3 sub-agents, 1 of 3 done. Security review is reading src/auth/reset.ts, Test coverage reports 48 tests pass and 1 gap, and Docs check is editing README.md. Above it, a held request: Make it 12 hours once the review is done, which runs when results land.",
              "subagents-phone",
            ),
          ]}
          caption="Three sub-agents reviewing a pull request, and a request held until they finish."
        />

        <Feature
          id="simulator"
          reverse
          claim="Watch your iPhone app while the agent works on it."
          body={
            <>
              Open a simulator in the pane next to a session. It runs live, you can tap and type in it, and the agent looks
              at the same screen you do. It needs Xcode on your Mac.
            </>
          }
          shots={[
            shot(
              "simulator",
              "The simulator pane, live at 1206 by 2622: an iPhone 17 Pro showing an app's Dashboard with 48.2k requests, a 0.4% error rate, a bar chart and an API keys row.",
            ),
          ]}
          caption="An iPhone 17 Pro simulator, live in the pane, showing the app's dashboard."
        />

        <Feature
          id="library"
          claim="Find anything a session made, in every space."
          body={
            <>
              Screenshots, documents, PDFs and videos land in the Library as sessions make them, newest first. Filter by
              kind or by space, see which agent made each one, and star the ones you come back to.
            </>
          }
          shots={[
            shot(
              "library",
              "The Library's Recents across four spaces: a grid of files under Today and Yesterday, each a preview over its name, its kind and size, and the agent or person who made it.",
              "library-phone",
            ),
          ]}
          caption="Recents in the Library: what was made or added in four spaces, newest first."
        />
      </div>

      <Compare />

      <section className={`${u.panel} ${u.sqPanel} ${s.phonePanel}`} aria-labelledby="phone-title">
        <div className={`${u.wrap} ${s.phoneInner}`}>
          <div className={s.phoneCopy}>
            <h2 className={u.h2} id="phone-title">
              See what needs you, and answer it, away from your desk.
            </h2>
            <p className={`${u.lede} ${s.lede2}`}>
              Pair your iPhone in Settings ▸ Devices. It reaches your computer through Realm&apos;s relay, encrypted end
              to end. It shows what&apos;s waiting on you, and you can answer a permission or reply from the notification,
              or message any teammate.
            </p>
            {TESTFLIGHT_LINK ? (
              <>
                <a className={`${u.btn} ${u.primary} ${u.sqMd}`} href={TESTFLIGHT_LINK}>
                  Join on TestFlight
                </a>
                <p className={`${u.meta} ${s.meta2}`}>A free beta, for iOS 26.</p>
              </>
            ) : null}
          </div>
          <figure className={`${u.shot} ${s.phoneFrame}`}>
            <Crop
              shot={shot(
                "phone",
                "Realm for iPhone's Home, connected to a MacBook Pro: one session needs you in Work, one scheduled result, and two sessions waiting on you, Staging migration and Sync service storage.",
              )}
              sizes={{ wide: "266px", phone: "230px" }}
            />
            <figcaption className="sr-only">Realm for iPhone&apos;s Home: what needs you, from every space.</figcaption>
          </figure>
        </div>
      </section>

      <FromBlog />

      <section className={`${u.wrap} ${s.open}`} aria-labelledby="open-title">
        <h2 className={u.h2} id="open-title">
          Open source, and yours.
        </h2>
        <p className={u.lede}>
          MIT licensed. Your work stays on your computer, under ~/Realm, and every agent runs on your own sign-in.
        </p>
        <a className={u.textLink} href={site.repo}>
          Read the source on GitHub
        </a>
      </section>

      <section className={`${u.wrap} ${s.faq}`} aria-labelledby="faq-title">
        <h2 className={u.h2} id="faq-title">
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
      </section>

      <Download downloads={downloads} version={version} changelog={changelog} />

      <Footer credits />
    </main>
  )
}

/**
 * The frame a section's capture sits in (site.module.css .shot), holding one component from the app
 * or two stacked, every one at its size in the app times one shared scale: a pixel a point, unless the
 * frame is narrower than the widest of them. Its caption hangs under it.
 */
function Frame({
  shots,
  caption,
  corner,
  hideCaption = false,
}: {
  shots: Shot[]
  caption: string
  corner: string
  hideCaption?: boolean
}) {
  const span = Math.max(...shots.map((shot) => shot.w))
  const spanPhone = Math.max(...shots.map((shot) => shot.phone?.w ?? shot.w))
  const style = { "--span": span, "--span-phone": spanPhone } as CSSProperties
  return (
    <figure className={s.figure}>
      <div className={`${u.shot} ${corner} ${s.shot}`}>
        <div className={s.stack} style={style}>
          {shots.map((shot) => (
            <Crop key={shot.src} shot={shot} />
          ))}
        </div>
      </div>
      <figcaption className={hideCaption ? "sr-only" : s.caption}>{caption}</figcaption>
    </figure>
  )
}

/** One feature: its claim and what it means beside the capture of it, on either side. */
function Feature({
  id,
  claim,
  body,
  shots,
  caption,
  reverse = false,
}: {
  id: string
  claim: string
  body: ReactNode
  shots: Shot[]
  caption: string
  reverse?: boolean
}) {
  return (
    <section className={`${s.feature} ${reverse ? s.reverse : ""}`} aria-labelledby={`${id}-title`}>
      <div className={s.featureCopy}>
        <h2 className={u.h2} id={`${id}-title`}>
          {claim}
        </h2>
        <p className={`${u.body} ${s.body2}`}>{body}</p>
      </div>
      <Frame shots={shots} caption={caption} corner={u.sqLg} />
    </section>
  )
}
