import type { ReactNode } from "react"

import { TESTFLIGHT_LINK } from "@/content/docs/mobile"
import early from "@/content/early.json"
import { shotCorner } from "@/lib/pictures"
import type { Downloads } from "@/lib/release"
import u from "@/components/site/site.module.css"

import { Compare } from "./Compare"
import { srcSet, type Picture } from "./Crop"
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

/**
 * The landing page: the 3.0 design's home page (realm-3-0-design/site/home) section for section, with
 * its captures in the reader's light or dark.
 */
export function Landing({ downloads, changelog }: { downloads: Downloads; changelog: string }) {
  return (
    <main className={s.page}>
      <Hero
        downloads={downloads}
        fallback={
          <Shot name="space" className={s.heroFallback}>
            <Capture name="space" alt="A Realm space with a coding session and changed files" sizes="(max-width: 980px) 100vw, 680px" />
          </Shot>
        }
      />

      <section className={`${u.panel} ${u.sqPanel} ${s.workspace}`} id="product" aria-labelledby="product-title">
        <div className={`${u.wrap} ${s.workspaceInner}`}>
          <div className={s.workspaceCopy}>
            <h2 className={u.h2} id="product-title">
              Pick up where you left off.
            </h2>
            <p className={`${u.lede} ${s.lede2}`}>
              A space keeps a project’s sessions and open panes together. Switch projects, then come back to the same
              layout.
            </p>
          </div>
          <Shot name="space">
            <Capture
              name="space"
              alt="The Acme API space with sessions on the left and a code change ready for review"
              sizes="(max-width: 740px) 125vw, 1240px"
            />
          </Shot>
        </div>
      </section>

      <div className={`${u.wrap} ${s.evidence}`}>
        <section className={`${s.feature} ${s.reverse}`} aria-labelledby="design-title" id="design-mode">
          <div className={s.featureCopy}>
            <h2 className={u.h2} id="design-title">
              Point to the part you want to change.
            </h2>
            <p className={`${u.body} ${s.body2}`}>Use Design mode to pick an element in the browser pane and give the agent its context.</p>
          </div>
          <div className={s.designDemo}>
            <fieldset className={s.demoControls}>
              <legend className="sr-only">Design mode preview</legend>
              <label>
                <input type="radio" name="design-step" value="pick" defaultChecked />
                Pick an element
              </label>
              <label>
                <input type="radio" name="design-step" value="apply" />
                Apply an edit
              </label>
            </fieldset>
            <Shot name="design-pick" className={s.demoWindow}>
              <Capture
                name="design-pick"
                alt="Design mode highlights the headline in the browser pane"
                className={s.demoPick}
              />
              <Capture
                name="design-apply"
                alt="Design mode shows the edit being applied beside the browser pane"
                className={s.demoApply}
              />
            </Shot>
          </div>
        </section>

        <Feature
          id="library"
          claim="Find what the session made."
          body="Open screenshots and documents from the Library without digging through a transcript."
          capture="library"
          alt="The Library shows recent screenshots and documents from Realm sessions"
        />
      </div>

      <Start downloads={downloads} />

      <div className={`${u.wrap} ${s.evidence}`}>
        <Feature
          id="simulator"
          claim="See what your agents see."
          body="Keep the simulator beside a session while an agent checks your app. Open a browser, terminal or document in the same space."
          capture="simulator"
          alt="A Mobile app session next to a live iPhone simulator"
        />
        <Feature
          id="team"
          reverse
          claim="Follow the work as it branches."
          body="See what a teammate delegated and check the status of each sub-agent from the original session."
          capture="subagents"
          alt="A Realm session showing three sub-agents and their progress"
        />
      </div>

      <Compare />

      <section className={`${u.panel} ${u.sqPanel} ${s.phonePanel}`} aria-labelledby="phone-title">
        <div className={`${u.wrap} ${s.phoneInner}`}>
          <div className={s.phoneCopy}>
            <h2 className={u.h2} id="phone-title">
              Pick up the session on your iPhone.
            </h2>
            <p className={`${u.lede} ${s.lede2}`}>Pair with your Mac to follow sessions, answer permission requests and send the next prompt.</p>
            {TESTFLIGHT_LINK ? (
              <>
                <a className={`${u.btn} ${u.primary} ${u.sqMd}`} href={TESTFLIGHT_LINK}>
                  Join on TestFlight
                </a>
                <p className={`${u.meta} ${s.meta2}`}>Requires iOS 26 and an awake Mac running Realm.</p>
              </>
            ) : null}
          </div>
          <figure className={`${u.shot} ${s.phoneFrame}`}>
            <Capture
              name="phone"
              alt="An iPhone session shows three delegated tasks in progress"
              sizes="(max-width: 740px) 230px, 266px"
            />
          </figure>
        </div>
      </section>

      <FromBlog />

      <Download downloads={downloads} changelog={changelog} />

      <Footer />
    </main>
  )
}

/**
 * The frame a capture of the app's window sits in, cut to the window's own corner at the capture's
 * size (lib/pictures.ts shotCorner). The light capture is the dark one's size.
 */
function Shot({ name, className = "", children }: { name: string; className?: string; children: ReactNode }) {
  const { w, h } = picture(name)
  return (
    <figure className={`${u.shot} ${className}`} {...shotCorner({ width: w, height: h })}>
      {children}
    </figure>
  )
}

/**
 * A capture from the app in light and dark, each at 2x (`<name>.webp`, `<name>-light.webp`) and scaled
 * to 1x (`-1x`), sized in points by content/early.json. The mode the reader is not in is hidden, and
 * lazy, so it is never fetched.
 */
function Capture({ name, alt, sizes, className }: { name: string; alt: string; sizes?: string; className?: string }) {
  return (
    <>
      {[
        { capture: picture(`${name}-light`), mode: s.forLight },
        { capture: picture(name), mode: s.forDark },
      ].map(({ capture, mode }) => (
        <img
          key={capture.src}
          className={`${className ?? ""} ${mode}`}
          src={capture.src}
          srcSet={srcSet(capture)}
          sizes={sizes ?? "(max-width: 740px) 100vw, 760px"}
          width={capture.w}
          height={capture.h}
          alt={alt}
          loading="lazy"
          decoding="async"
        />
      ))}
    </>
  )
}

/** One feature: its claim and what it means beside the capture of it, on either side. */
function Feature({
  id,
  claim,
  body,
  capture,
  alt,
  reverse = false,
}: {
  id: string
  claim: string
  body: string
  capture: string
  alt: string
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
      <Shot name={capture}>
        <Capture name={capture} alt={alt} />
      </Shot>
    </section>
  )
}
