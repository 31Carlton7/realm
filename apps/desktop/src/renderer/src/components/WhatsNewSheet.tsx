import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Icon } from "@realm/ui";
import { useApp, useAppStore } from "../state/store";
import { Sheet } from "./Sheet";
import { useDissolve } from "./ScrollFades";
import { STAGES, StageCards, StageFilm, stageLayout, tourLength, useStageTour, type Stage } from "./whats-new-stages";
import markUrl from "../assets/realm-mark.svg";

/**
 * What's new in the Realm that is running: the whole changelog as one list to scroll, this version's
 * release first and every release before it under that (main/whats-new.ts, which bakes the notes in
 * at build time). Opens on its own once after an update, and again from the rail, Help ▸ What's New
 * or the palette. Closing it — Continue, the ×, Escape or a click outside — marks this version's notes
 * as seen.
 */
export function WhatsNewSheet() {
  const closeSheet = useApp((s) => s.closeSheet);
  const [news, setNews] = useState<WhatsNew | null>(null);
  useEffect(() => {
    let live = true;
    void window.realm?.whatsNew?.notes().then((n) => { if (live) setNews(n); });
    return () => { live = false; };
  }, []);
  const close = useCallback(() => {
    void window.realm?.whatsNew?.seen();
    closeSheet();
  }, [closeSheet]);
  return news ? <Notes news={news} close={close} /> : null;
}

function Notes({ news, close }: { news: WhatsNew; close: () => void }) {
  const list = useRef<HTMLDivElement>(null);
  useDissolve(list);
  const { version, notes, earlier, url } = news;
  const stages = STAGES[version];
  const tour = useStageTour(stages ?? [], stageLayout(notes?.layout));
  const title = `What’s new in Realm ${version}`;
  const art = notes?.image ? ({ "--wn-art": `url("${notes.image}")` } as CSSProperties) : undefined;
  const footer = (
    <footer className="wn-footer">
      <a href={url} target="_blank" rel="noreferrer">See the full changelog<Icon name="external" size={14} className="hi" /></a>
      <button type="button" className="wn-button" data-action="close" onClick={close}>Continue</button>
    </footer>
  );
  return (
    <Sheet title="What's new" onClose={close} width={tour.layout === "film" ? 1060 : 1000} panelClass="wn" layout={tour.layout} playing={tour.playing}>
      {stages && tour.layout === "film" ? <StageFilm stages={stages} tour={tour} title={title} mark={markUrl} footer={footer} /> : <>
      <header className="wn-hero" style={art}>
        <div className="wn-release">
          <h1>{title}</h1>
          {stages ? (
            <button type="button" className="wn-watch" data-action="watch" onClick={tour.watch}><Icon name="play" size={16} className="hi wn-play-icon" /><span>Watch the tour</span><time>{notes?.duration ?? tourLength(stages)}</time></button>
          ) : notes?.tour && (
            <a className="wn-watch" href={notes.tour} target="_blank" rel="noreferrer"><Icon name="play" size={16} className="hi wn-play-icon" /><span>Watch the tour</span>{notes.duration && <time>{notes.duration}</time>}</a>
          )}
        </div>
        <img className="wn-mark" src={markUrl} alt="" draggable={false} />
      </header>
      <section className="wn-body">
        <div className="wn-list" ref={list}>
          {notes ? <Release notes={notes} stages={stages} fallback="What changed since your last update." /> : (
            <section className="wn-notes" aria-label={`Realm ${version}`}>
              <ReleaseHead version={version} date={null} />
              <p className="wn-none">The notes for this version are in the full changelog.</p>
            </section>
          )}
          {earlier.map((r) => <Release key={r.version} notes={r} />)}
        </div>
        {footer}
      </section>
      </>}
      <button type="button" className="wn-icon" data-action="close" aria-label="Close" onClick={close}><Icon name="close" size={18} className="hi" /></button>
    </Sheet>
  );
}

const ReleaseHead = ({ version, date }: { version: string; date: string | null }) => (
  <header className="wn-notes-head">
    <h2>Realm {version}</h2>
    {date && <time dateTime={date}>{releaseDate(date)}</time>}
  </header>
);

/** One release: its heading, the changelog's opening line as the lede, its stages when it has them, and its groups. */
function Release({ notes, stages, fallback }: { notes: WhatsNewRelease; stages?: readonly Stage[]; fallback?: string }) {
  const [first, ...rest] = notes.groups;
  const lede = first && first.title === null && first.items.length > 0 ? first.items[0] : null;
  const groups = (lede && first ? [{ ...first, items: first.items.slice(1) }, ...rest] : notes.groups).filter((g) => g.items.length > 0);
  return (
    <section className="wn-notes" aria-label={`Realm ${notes.version}`}>
      <ReleaseHead version={notes.version} date={notes.date} />
      {(lede || fallback) && <p className="wn-lede">{lede ? lede.map((s, k) => <Span key={k} span={s} />) : fallback}</p>}
      {stages && <StageCards stages={stages} />}
      {groups.map((g, i) => (
        <section key={i} className="wn-group" aria-label={g.title ?? undefined}>
          {g.title && <h3>{g.title}</h3>}
          <ul>{g.items.map((item, j) => <li key={j}><Feature item={item} /></li>)}</ul>
        </section>
      ))}
    </section>
  );
}

/** A change whose bold lead is a sentence ("**A new window.** The frame…") is that title over its body;
 *  any other is one line, its bold kept where it falls. */
function Feature({ item }: { item: WhatsNewSpan[] }) {
  const [lead, ...body] = item;
  if (!lead?.strong || lead.code || !/[.!?]$/.test(lead.text) || body.length === 0) {
    return <p>{item.map((s, k) => <Span key={k} span={s} />)}</p>;
  }
  const [head, ...tail] = body;
  return (
    <>
      <b>{lead.text.replace(/\.$/, "")}</b>
      <p><Span span={{ ...head!, text: head!.text.trimStart() }} />{tail.map((s, k) => <Span key={k} span={s} />)}</p>
    </>
  );
}

function Span({ span }: { span: WhatsNewSpan }) {
  const text = span.code ? <code>{span.text}</code> : span.text;
  return span.strong ? <strong>{text}</strong> : <>{text}</>;
}

const dateFormat = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
/** `2026-10-12` → `October 12, 2026`, fixed to UTC so the day never shifts under the reader's clock. */
export const releaseDate = (date: string): string => dateFormat.format(new Date(`${date}T00:00:00Z`));

/**
 * Opens the sheet once after an update. Main answers `claim` true for the first window to ask after
 * the version changed, and false for every other ask — so a second window, or a reload, does not open
 * it again. It waits for a space: first run has its own page, and an update never lands there.
 */
export function WhatsNewBridge() {
  const store = useAppStore();
  const ready = useApp((s) => s.booted && s.spaces.length > 0);
  const asked = useRef(false);
  useEffect(() => {
    const bridge = window.realm?.whatsNew;
    if (!ready || asked.current || !bridge) return;
    asked.current = true;
    void bridge.claim().then((owed) => {
      if (owed && store.getState().sheet === null) store.getState().openSheet({ kind: "whats-new" });
    });
  }, [ready, store]);
  return null;
}
