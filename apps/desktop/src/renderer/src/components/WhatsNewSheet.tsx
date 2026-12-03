import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Icon } from "@realm/ui";
import { useApp, useAppStore } from "../state/store";
import { Sheet } from "./Sheet";
import { useDissolve } from "./ScrollFades";
import { STAGES, StageDeck, StageFilm, StageGallery, stageLayout, tourLength, useStageTour } from "./whats-new-stages";
import markUrl from "../assets/realm-mark.svg";

/**
 * What's new in the Realm that is running: its version, and its part of the changelog as a
 * list, with the whole changelog one click away (main/whats-new.ts, which bakes the notes in at build
 * time). Opens on its own once after an update, and again from the rail, Help ▸ What's New or the
 * palette. Closing it — Continue, the ×, Escape or a click outside — marks this version's notes as seen.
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
  const { version, notes, url } = news;
  const stages = STAGES[version];
  const tour = useStageTour(stages ?? [], stageLayout(notes?.layout));
  /* The changelog's opening line, the one before any heading, is the lede; the rest is the list. */
  const [first, ...rest] = notes?.groups ?? [];
  const lede = first && first.title === null && first.items.length > 0 ? first.items[0] : null;
  const groups = lede && first ? [{ ...first, items: first.items.slice(1) }, ...rest] : notes?.groups ?? [];
  const listed = groups.filter((g) => g.items.length > 0);
  const title = `What’s new in Realm ${version}`;
  const art = notes?.image ? ({ "--wn-art": `url("${notes.image}")` } as CSSProperties) : undefined;
  const footer = (
    <footer className="wn-footer">
      <a href={url} target="_blank" rel="noreferrer">See the full changelog<Icon name="external" size={14} className="hi" /></a>
      <button type="button" className="wn-button" data-action="close" onClick={close}>Continue</button>
    </footer>
  );
  return (
    <Sheet title="What's new" onClose={close} width={tour.layout === "deck" ? 1000 : tour.layout === "gallery" ? 1040 : 1060} panelClass="wn" layout={stages ? tour.layout : undefined} playing={tour.playing}>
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
      {stages ? (tour.layout === "gallery" ? <StageGallery stages={stages} tour={tour} footer={footer} /> : <StageDeck stages={stages} tour={tour} footer={footer} />) : (
        <section className="wn-body">
          <p className="wn-meta">Realm {version}{notes?.date && <> · {releaseDate(notes.date)}</>}</p>
          <p className="wn-lede">{lede ? lede.map((s, k) => <Span key={k} span={s} />) : "What changed since your last update."}</p>
          <div className="wn-list" ref={list}>
            {listed.length > 0 ? listed.map((g, i) => (
              <section key={i} className="wn-group" aria-label={g.title ?? undefined}>
                {g.title && <h2>{g.title}</h2>}
                <ul>
                  {g.items.map((item, j) => (
                    <li key={j}><span>{item.map((s, k) => <Span key={k} span={s} />)}</span></li>
                  ))}
                </ul>
              </section>
            )) : (
              <p className="wn-none">The notes for this version are in the full changelog.</p>
            )}
          </div>
          {footer}
        </section>
      )}
      </>}
      <button type="button" className="wn-icon" data-action="close" aria-label="Close" onClick={close}><Icon name="close" size={18} className="hi" /></button>
    </Sheet>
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
