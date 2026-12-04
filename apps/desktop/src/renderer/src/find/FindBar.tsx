import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { Icon } from "@realm/ui";
import { SearchField } from "../components/SearchField";
import { registerFinder, type FindScope } from "./finders";
import { clearMatches, findRanges, paintMatches, unfold } from "./text-find";

type Found = { count: number; current: number };
const NONE: Found = { count: 0, current: -1 };

/**
 * ⌘F in a session: a bar at the top of the pane, outside the transcript's scroller so it never
 * scrolls away, that finds in the words drawn in the transcript.
 *
 * The transcript is drawn a window at a time, so the count says "12+" while earlier messages are left
 * to draw, and stepping back past the first match draws them and goes on from there.
 */
export function FindBar({ itemId, paneRef }: { itemId: string; paneRef: RefObject<HTMLElement | null> }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found>(NONE);
  const [more, setMore] = useState(false);
  const [focusTick, setFocusTick] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const ranges = useRef<Range[]>([]);
  const current = useRef(-1);
  const returnTo = useRef<HTMLElement | null>(null);
  /** Set while a step back is waiting on earlier messages: the match it should land before, or "last"
   *  when nothing drawn matched. */
  const backFrom = useRef<Range | "last" | null>(null);
  const highlightOwner = useRef({}).current;

  const column = () => paneRef.current?.querySelector(".transcript-col") ?? null;
  const scroller = () => paneRef.current?.querySelector<HTMLElement>(".transcript") ?? null;

  const show = useCallback((at: number, scroll: boolean) => {
    current.current = at;
    paintMatches(highlightOwner, ranges.current, at);
    setFound({ count: ranges.current.length, current: at });
    const range = ranges.current[at];
    if (!range || !scroll) return;
    unfold(range);
    const box = scroller();
    if (!box) return;
    const r = range.getBoundingClientRect(), b = box.getBoundingClientRect();
    if (r.top < b.top + b.height * 0.2 || r.bottom > b.bottom - b.height * 0.3) {
      box.scrollTop += r.top - (b.top + b.height / 2 - r.height / 2);
    }
  }, [highlightOwner]);

  /** Find again in what is drawn now. A fresh query lands on the first match at or below the top of
   *  the view; a redraw keeps the match it was on. */
  const search = useCallback((q: string, fresh: boolean) => {
    if (fresh) backFrom.current = null;
    const col = column();
    const was = ranges.current[current.current];
    ranges.current = col ? findRanges(col, q) : [];
    setMore(paneRef.current?.querySelector(".transcript-earlier") != null);
    const list = ranges.current;
    if (list.length === 0) { show(-1, false); return; }
    const back = backFrom.current;
    if (back) {
      backFrom.current = null;
      const at = back === "last" ? -1 : list.findIndex((r) => r.compareBoundaryPoints(Range.START_TO_START, back) >= 0);
      show(at > 0 ? at - 1 : list.length - 1, true);
      return;
    }
    if (!fresh && was) {
      const at = list.findIndex((r) => r.compareBoundaryPoints(Range.START_TO_START, was) >= 0);
      show(at === -1 ? list.length - 1 : at, false);
      return;
    }
    const top = scroller()?.getBoundingClientRect().top ?? 0;
    const at = list.findIndex((r) => r.getBoundingClientRect().top >= top);
    show(at === -1 ? list.length - 1 : at, true);
  }, [paneRef, show]);

  const step = useCallback((dir: "next" | "previous") => {
    const list = ranges.current;
    const at = current.current;
    const earlier = paneRef.current?.querySelector<HTMLButtonElement>(".transcript-earlier");
    if (dir === "previous" && at <= 0 && earlier) {
      backFrom.current = list[0] ?? "last";
      earlier.click();
      return;
    }
    if (list.length === 0) return;
    if (dir === "next") { show((at + 1) % list.length, true); return; }
    show(at <= 0 ? list.length - 1 : at - 1, true);
  }, [paneRef, show]);

  const close = useCallback(() => {
    setOpen(false);
    clearMatches(highlightOwner);
    ranges.current = [];
    setFound(NONE);
    const back = returnTo.current;
    returnTo.current = null;
    if (back?.isConnected) back.focus();
  }, [highlightOwner]);

  const queryRef = useRef(query);
  queryRef.current = query;
  useEffect(() => registerFinder(itemId, {
    open: (opts?: { query?: string; scope?: FindScope }) => {
      const active = document.activeElement;
      if (active instanceof HTMLElement && active !== input.current) returnTo.current = active;
      setOpen(true);
      if (opts?.query !== undefined) setQuery(opts.query);
      setFocusTick((n) => n + 1);
    },
    step,
  }), [itemId, step]);

  useEffect(() => {
    if (focusTick === 0) return;
    input.current?.focus();
    input.current?.select();
  }, [focusTick]);

  // Typing finds at once; the transcript drawing, streaming or unfolding finds again, keeping its place.
  useEffect(() => {
    if (!open) return;
    search(query, true);
    const wrap = paneRef.current?.querySelector(".transcript-wrap");
    if (!wrap || query.trim() === "") return;
    let timer = 0;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = window.setTimeout(() => search(queryRef.current, false), 120);
    });
    observer.observe(wrap, { childList: true, subtree: true, characterData: true });
    return () => { observer.disconnect(); clearTimeout(timer); };
  }, [open, query, paneRef, search]);

  useEffect(() => () => clearMatches(highlightOwner), [highlightOwner]);

  if (!open) return null;

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? "previous" : "next"); }
  };
  const count = query.trim() === "" ? ""
    : found.count === 0 ? (more ? "No matches yet" : "No matches")
    : `${found.current + 1} of ${found.count}${more ? "+" : ""}`;

  return (
    <div className="find-bar" role="search">
      <div className="find-field">
        <Icon name="search" size={14} />
        <SearchField ref={input} value={query} placeholder="Find in session" aria-label="Find in session"
          onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown} />
        <span className="find-count" aria-live="polite">{count}</span>
      </div>
      <button type="button" className="icon-btn" aria-label="Previous match" title="Previous match (⇧↩)"
        disabled={found.count === 0 && !more} onClick={() => step("previous")}>
        <Icon name="chevronUp" size={14} />
      </button>
      <button type="button" className="icon-btn" aria-label="Next match" title="Next match (↩)"
        disabled={found.count === 0} onClick={() => step("next")}>
        <Icon name="chevronDown" size={14} />
      </button>
      <button type="button" className="icon-btn" aria-label="Close find" title="Close (Esc)" onClick={close}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
