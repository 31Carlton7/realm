import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "@realm/ui";
import { SearchField } from "../components/SearchField";
import { getTerminalHub, TERMINAL_FIND_LIMIT, terminalFindDecorations, type SearchLike } from "../panes/terminal-hub";
import { registerFinder, type FindOpen } from "./finders";

type Found = { count: number; current: number };
const NONE: Found = { count: 0, current: -1 };

/**
 * ⌘F in a terminal pane: the session's find bar, finding in the terminal's scrollback through xterm's
 * search addon. The addon marks the matches and keeps them current as output arrives, and says where
 * the selected one stands among them.
 */
export function TerminalFindBar({ itemId, terminalId }: { itemId: string; terminalId: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found>(NONE);
  const [focusTick, setFocusTick] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const returnTo = useRef<HTMLElement | null>(null);
  const queryRef = useRef(query);
  queryRef.current = query;

  /** The terminal's search addon, once its xterm is built. */
  const search = useCallback((): SearchLike | null => {
    const hub = getTerminalHub();
    return hub.has(terminalId) ? hub.acquire(terminalId).search : null;
  }, [terminalId]);

  const step = useCallback((dir: "next" | "previous") => {
    const q = queryRef.current;
    if (q === "") return;
    const opts = { decorations: terminalFindDecorations() };
    if (dir === "next") search()?.findNext(q, opts);
    else search()?.findPrevious(q, opts);
  }, [search]);

  const close = useCallback(() => {
    setOpen(false);
    search()?.clearDecorations();
    setFound(NONE);
    const back = returnTo.current;
    returnTo.current = null;
    if (back?.isConnected) back.focus();
  }, [search]);

  useEffect(() => registerFinder(itemId, {
    open: (opts?: FindOpen) => {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && !focused.closest(".find-bar")) returnTo.current = focused;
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

  useEffect(() => {
    if (!open) return;
    const sub = search()?.onDidChangeResults(({ resultIndex, resultCount }) => setFound({ count: resultCount, current: resultIndex }));
    return () => sub?.dispose();
  }, [open, search]);

  // Typing finds at once, growing the match it is on rather than jumping past it. The addon keeps the
  // marks' colours with the query, so a change of theme marks them again, on the same match.
  useEffect(() => {
    if (!open) return;
    if (query === "") { search()?.clearDecorations(); setFound(NONE); return; }
    const find = () => search()?.findNext(query, { incremental: true, decorations: terminalFindDecorations() });
    find();
    return getTerminalHub().onColorsChange(() => { search()?.clearDecorations(); find(); });
  }, [open, query, search]);

  if (!open) return null;

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === "Enter") { e.preventDefault(); step(e.shiftKey ? "previous" : "next"); }
  };
  const more = found.count >= TERMINAL_FIND_LIMIT ? "+" : "";
  const count = query === "" ? ""
    : found.count === 0 ? "No matches"
    : found.current === -1 ? `${found.count}${more} matches`
    : `${found.current + 1} of ${found.count}${more}`;
  const label = "Find in terminal";

  return (
    <div className="find-bar" role="search">
      <div className="find-field">
        <Icon name="search" size={14} />
        <SearchField ref={input} value={query} placeholder={label} aria-label={label}
          onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown} />
        <span className="find-count" aria-live="polite">{count}</span>
      </div>
      <button type="button" className="icon-btn" aria-label="Previous match" title="Previous match (⇧↩)"
        disabled={found.count === 0} onClick={() => step("previous")}>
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
