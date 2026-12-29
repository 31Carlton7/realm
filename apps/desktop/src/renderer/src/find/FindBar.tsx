import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from "react";
import { SEARCH_GROUP_LIMIT_MAX, type SessionSearchHit } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { SearchField } from "../components/SearchField";
import { useAppStore } from "../state/store";
import { openFinderWhenReady, registerFinder, type FindOpen, type FindScope } from "./finders";
import { SessionHits, useSessionHits } from "./SessionHits";
import { clearMatches, findRanges, matchTop, paintMatches, revealIn, unfold } from "./text-find";

type Found = { count: number; current: number };

/** The drawn message with the highest seq at or before `seq`: the hit's own, or where it would be.
 *  Null while every message drawn comes after it. */
function messageAtOrBefore(col: Element, seq: number): Element | null {
  let found: Element | null = null, foundSeq = -1;
  for (const el of col.querySelectorAll("[data-seq]")) {
    const at = Number(el.getAttribute("data-seq"));
    if (at <= seq && at > foundSeq) { found = el; foundSeq = at; }
  }
  return found;
}
const NONE: Found = { count: 0, current: -1 };

/**
 * ⌘F in a session: a bar at the top of the pane, outside the transcript's scroller so it never
 * scrolls away, that finds in the words drawn in the transcript.
 *
 * The transcript is drawn a window at a time, so the count says "12+" while earlier messages are left
 * to draw, and stepping back past the first match draws them and goes on from there.
 *
 * All sessions widens it to every session in the space, from the server's index: a row a session
 * under the bar, and picking one opens that session with its own bar finding the same words, drawn
 * back to the message that matched and on it.
 */
export function FindBar({ itemId, sessionId, spaceId, paneRef }: {
  itemId: string; sessionId: string; spaceId: string; paneRef: RefObject<HTMLElement | null>;
}) {
  const store = useAppStore();
  const scopeName = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<FindScope>("session");
  const [active, setActive] = useState(0);
  const hits = useSessionHits(spaceId, query, open && scope === "all");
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
  /** Set while the transcript is drawn back to a hit picked from All sessions: the hit's seq. */
  const landOn = useRef<number | null>(null);
  const [landing, setLanding] = useState(0);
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
    revealIn(range, box);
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
    const earlier = paneRef.current?.querySelector<HTMLButtonElement>(".transcript-earlier");
    setMore(earlier != null);
    const list = ranges.current;
    if (landOn.current !== null && col) {
      const from = messageAtOrBefore(col, landOn.current);
      if (from) {
        landOn.current = null;
        if (list.length > 0) {
          const at = list.findIndex((r) => from.contains(r.startContainer) || (from.compareDocumentPosition(r.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0);
          show(at === -1 ? list.length - 1 : at, true);
          return;
        }
      } else if (earlier) {
        show(-1, false);
        earlier.click();
        return;
      } else if (col.querySelector("[data-seq]")) {
        // The whole log is drawn and every message in it comes after the hit.
        landOn.current = null;
      }
      // Nothing drawn yet: a session opened for the first time is still reading its log.
    }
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
    const at = list.findIndex((r) => matchTop(r) >= top);
    show(at === -1 ? list.length - 1 : at, true);
  }, [paneRef, show]);

  const hitCount = hits?.length ?? 0;
  const step = useCallback((dir: "next" | "previous") => {
    if (scopeRef.current === "all") {
      if (hitCount > 0) setActive((at) => (at + (dir === "next" ? 1 : hitCount - 1)) % hitCount);
      return;
    }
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
  }, [paneRef, show, hitCount]);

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
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => registerFinder(itemId, {
    open: (opts?: FindOpen) => {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && !focused.closest(".find-bar")) returnTo.current = focused;
      // A bar that was closed opens on this session; one already up keeps the scope it is on.
      setScope(opts?.scope ?? (openRef.current ? scopeRef.current : "session"));
      setOpen(true);
      if (opts?.query !== undefined) setQuery(opts.query);
      landOn.current = opts?.seq ?? null;
      if (opts?.seq !== undefined) setLanding((n) => n + 1);
      setFocusTick((n) => n + 1);
    },
    step,
  }), [itemId, step]);

  // New hits start at the first row. Reset during render: an effect runs after the rows are drawn,
  // and would take back an arrow pressed on them in between.
  const [activeHits, setActiveHits] = useState(hits);
  if (activeHits !== hits) { setActiveHits(hits); setActive(0); }

  const pickHit = (hit: SessionSearchHit) => {
    if (hit.sessionId === sessionId) {
      landOn.current = hit.seq;
      setScope("session");
      setLanding((n) => n + 1);
      setFocusTick((n) => n + 1);
      return;
    }
    const words = query;
    const s = store.getState();
    s.run(async () => {
      if (!await s.revealSession(hit.sessionId, hit.spaceId)) return;
      const target = store.getState().items.find((it) => it.kind === "session" && it.refId === hit.sessionId);
      if (target) openFinderWhenReady(target.id, { query: words, scope: "session", seq: hit.seq });
    });
  };

  useEffect(() => {
    if (focusTick === 0) return;
    input.current?.focus();
    input.current?.select();
  }, [focusTick]);

  // Typing finds at once; the transcript drawing, streaming or unfolding finds again, keeping its place.
  // Widened to All sessions, the transcript's own highlight goes until the bar is back on it.
  useEffect(() => {
    if (!open) return;
    if (scope === "all") { clearMatches(highlightOwner); ranges.current = []; setFound(NONE); return; }
    const wrap = paneRef.current?.querySelector(".transcript-wrap");
    if (!wrap || query.trim() === "") { search(query, true); return; }
    /* A long run draws only the rows near the view (ToolSteps); marked, it draws them all while the
       bar looks, and the observer below finds again once they are drawn. */
    wrap.setAttribute("data-finding", "");
    search(query, true);
    let timer = 0;
    const observer = new MutationObserver(() => {
      clearTimeout(timer);
      timer = window.setTimeout(() => search(queryRef.current, false), 120);
    });
    observer.observe(wrap, { childList: true, subtree: true, characterData: true });
    return () => { observer.disconnect(); clearTimeout(timer); wrap.removeAttribute("data-finding"); };
  }, [open, query, scope, landing, paneRef, search, highlightOwner]);

  useEffect(() => () => clearMatches(highlightOwner), [highlightOwner]);

  if (!open) return null;

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (scope === "all") {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); step(e.key === "ArrowDown" ? "next" : "previous"); return; }
      if (e.key === "Enter") { e.preventDefault(); const hit = hits?.[active]; if (hit) pickHit(hit); }
      return;
    }
    if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? "previous" : "next"); }
  };
  const count = query.trim() === "" ? ""
    : scope === "all" ? (hits === null ? "" : hits.length === 0 ? "No matches" : `${hits.length}${hits.length === SEARCH_GROUP_LIMIT_MAX ? "+" : ""} ${hits.length === 1 ? "session" : "sessions"}`)
    : found.count === 0 ? (more ? "No matches yet" : "No matches")
    : `${found.current + 1} of ${found.count}${more ? "+" : ""}`;
  const label = scope === "all" ? "Find in all sessions" : "Find in session";
  const stepCount = scope === "all" ? hitCount : found.count;

  return (
    <div className="find-bar" role="search">
      <div className="find-field">
        <Icon name="search" size={14} />
        <SearchField ref={input} value={query} placeholder={label} aria-label={label}
          onChange={(e) => { landOn.current = null; setQuery(e.target.value); }} onKeyDown={onKeyDown} />
        <span className="find-count" aria-live="polite">{count}</span>
      </div>
      <fieldset className="seg find-scope">
        <legend className="visually-hidden">Find in</legend>
        {(["session", "all"] as const).map((s) => (
          <label key={s} className="seg-opt" data-selected={scope === s || undefined}>
            <input type="radio" name={scopeName} value={s} checked={scope === s}
              onChange={() => { setScope(s); setFocusTick((n) => n + 1); }} />
            {s === "session" ? "This session" : "All sessions"}
          </label>
        ))}
      </fieldset>
      <button type="button" className="icon-btn" aria-label="Previous match" title="Previous match (⇧↩)"
        disabled={stepCount === 0 && !(scope === "session" && more)} onClick={() => step("previous")}>
        <Icon name="chevronUp" size={14} />
      </button>
      <button type="button" className="icon-btn" aria-label="Next match" title="Next match (↩)"
        disabled={stepCount === 0} onClick={() => step("next")}>
        <Icon name="chevronDown" size={14} />
      </button>
      <button type="button" className="icon-btn" aria-label="Close find" title="Close (Esc)" onClick={close}>
        <Icon name="close" size={14} />
      </button>
      {scope === "all" && hits && <SessionHits hits={hits} active={active} currentSessionId={sessionId} onPick={pickHit} />}
    </div>
  );
}
