import type { Route } from "next"
import Link from "next/link"

import { DownloadButton } from "@/components/Buttons"
import { Footer } from "@/components/landing/Footer"
import { Header } from "@/components/landing/Header"
import { TESTFLIGHT_LINK } from "@/content/docs/mobile"
import type { Downloads } from "@/lib/release"
import { latestRelease } from "@/lib/changelog"
import { site } from "@/lib/site"

import { Agents } from "./Agents"
import { Closed, Gateway, OneFolder } from "./Drawings"
import { Chevron, Drawn, Feature, Nodes, Section, Split, Stage, Tile, Tiles } from "./Parts"
import { AppShot, Sky } from "./Shot"
import { Spaces } from "./Spaces"
import { Versus } from "./Versus"
import { Writing } from "./Writing"
import s from "./ruled.module.css"

/**
 * The landing page: a sky with Realm's window in it, then one ruled column whose sections meet at a
 * line with a node of the mark's own hexagon at each end. Every picture is the app at the size it has in
 * the app, and nothing here wakes but the header.
 */
export function RuledLanding({ downloads }: { downloads: Downloads }) {
  return (
    <main className={s.page}>
      <Header />

      <section className={s.hero} aria-labelledby="home-title">
        <Sky name="sky" widths={[1280, 1920, 2880, 3840]} size="max(100vw, 1000px)" height={3440} />
        <div className={s.heroCopy} data-clear>
          <h1 className={s.display} id="home-title">
            {site.headline}
          </h1>
          <p className={s.lede}>Put Claude and Codex to work on your Mac. Give every project a space for its sessions, browser, documents and files.</p>
          <div className={s.actions}>
            <DownloadButton downloads={downloads} size="lg" />
            <Link className={s.quiet} href={`/changelog/${latestRelease.slug}` as Route}>
              What’s new in {latestRelease.version.replace(/^v/, "")}
              <Chevron />
            </Link>
          </div>
        </div>
        <Spaces />
      </section>

      <div className={s.frame}>
        <Agents />

        <Section id="product" title="The work, next to the agent doing it." lede="A browser, a simulator, documents and terminals open in panes beside the session, and stay there when you come back.">
          <Tiles>
            <Tile shot="design" alt="A button picked in Design mode, with a prompt under it asking for a pill with an arrow" title="Point at what to change">
              Pick an element in the browser and the agent gets it with your prompt.
            </Tile>
            <Tile shot="simulator" alt="A trail map open in an iPhone simulator" title="Watch it run on a phone">
              The agent taps through your app in a live simulator while you look on.
            </Tile>
            <Tile shot="document" alt="A README open in Realm’s document editor" title="Edit what it wrote">
              Open the file it made, fix a line yourself, and carry on.
            </Tile>
          </Tiles>
        </Section>

        <Split shot="steps" sky="stage-b" alt="A session’s steps: files read and edited, tests that passed and a typecheck that failed" title="See every step." aside="Open the ones that matter.">
          Searches, edits and commands fold into one line each. A failed check is marked where it happened, and what the agent did about it comes next.
        </Split>

        <Feature shot="agents" sky="stage-a" alt="A session reviewing a pull request with three sub-agents, each with its progress, over a prompter that still takes questions" title="Hand off the parts." aside="Keep talking to the lead.">
          Each piece of the work goes to its own sub-{"\u2060"}agent, on the model you choose. You see how far each one is, and can open any of them.
        </Feature>

        <Feature shot="library" sky="stage-b" alt="The Library, with study guides, images, PDFs and web pages from four spaces" title="Find what they made." aside="It’s all in one Library.">
          Everything your agents make, and everything you give them, is kept together across every space.
        </Feature>

        <Section title="Your agents, your accounts, your apps." lede="Realm runs the tools you have installed, signed in the way they already are.">
          <Tiles>
            <Tile shot="models" alt="The model menu, listing Claude and Codex models" title="Pick a model per session">
              Claude, Codex and the rest sit in one menu, each on its own plan or key.
            </Tile>
            <Tile shot="connections" alt="Connected apps: GitHub, Linear, Notion, Google Drive and Stripe" title="Connect an app once">
              Every agent in the space can use it. There is no config file per tool.
            </Tile>
            <Tile shot="usage" alt="The Usage page: spend, tokens and sessions, with a chart of spend by day for Claude and Codex" title="See what it costs">
              Spend and tokens by day, your plans’ limits and your heaviest sessions.
            </Tile>
          </Tiles>
        </Section>

        <Section title="It runs on your computer." lede="Your sessions stay with you, and your sign-ins stay out of the model." link={{ href: "/docs/privacy" as Route, label: "Read what leaves your Mac" }}>
          <Tiles>
            <Drawn drawing={<OneFolder />} title="One folder holds it all">
              Sessions, transcripts and settings are kept in ~/Realm. Nothing is added to your repository.
            </Drawn>
            <Drawn drawing={<Gateway />} title="Agents never get the token">
              A call to a connected app goes through Realm, which adds the sign-in itself.
            </Drawn>
            <Drawn drawing={<Closed />} title="No analytics">
              Realm has no telemetry. What you send an agent goes to that agent’s own service.
            </Drawn>
          </Tiles>
        </Section>

        <Versus />

        <section className={`${s.join} ${s.split}`} data-flip aria-labelledby="phone-title">
          <Nodes />
          <div className={s.splitCopy}>
            <h2 className={s.h3} id="phone-title">
              Leave your desk. <span>Keep the session.</span>
            </h2>
            <div>
              <p>Pair your iPhone with your Mac to follow sessions, answer permission requests and send the next prompt.</p>
              {TESTFLIGHT_LINK ? (
                <a className={s.more} href={TESTFLIGHT_LINK}>
                  Join on TestFlight
                  <Chevron />
                </a>
              ) : null}
              <p className={s.fine}>Requires iOS 26 and an awake Mac running Realm.</p>
            </div>
          </div>
          <div className={`${s.stage} ${s.phoneStage}`}>
            <Stage sky="stage-a" />
            <div className={s.phone}>
              <AppShot name="phone" alt="Realm on an iPhone: a pull request’s review, with two sub-agents running and one done" size="306px" />
              <img src="/landing/iphone.svg" width={440} height={906} alt="" loading="lazy" decoding="async" draggable={false} />
            </div>
          </div>
        </section>

        <Writing />

        <section className={`${s.join} ${s.close}`} id="download" aria-labelledby="download-title">
          <Nodes />
          <Sky name="close" widths={[1280, 1920, 2880]} size="max(1100px, min(100vw, 1248px))" height={1280} />
          <div className={s.closeCopy} data-clear>
            <h2 className={s.h2} id="download-title">
              Open a project in Realm.
            </h2>
            <DownloadButton downloads={downloads} size="lg" />
            <p>Free and open source. For Macs with Apple silicon.</p>
          </div>
        </section>
        <p className={`${s.join} ${s.others}`}>
          <Nodes />
          Previews for other systems: <a href={downloads.windows}>Windows</a>, <a href={downloads.linux}>Linux AppImage</a>, <a href={downloads.deb}>Linux deb</a>
        </p>
        <div className={`${s.join} ${s.foot}`}>
          <Nodes />
          <Footer />
        </div>
      </div>
    </main>
  )
}
