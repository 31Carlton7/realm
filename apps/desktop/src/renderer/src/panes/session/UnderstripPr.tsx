import { useEffect, useRef, useState, type RefObject } from "react";
import { useApp } from "../../state/store";
import { prWords } from "../code-review/code-review-model";
import { useBranchPr } from "../diff/PrStatusRow";

/** Whether the number has wrapped to the button's hidden second line, read only when the button's
 *  size changes. While it has, nothing of the button is drawn, so it leaves the Tab order. */
function useWrappedAway(button: RefObject<HTMLButtonElement | null>, number: RefObject<HTMLSpanElement | null>, drawn: boolean): boolean {
  const [away, setAway] = useState(false);
  useEffect(() => {
    const el = button.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setAway((number.current?.offsetTop ?? 0) >= el.clientHeight));
    ro.observe(el);
    return () => ro.disconnect();
  }, [button, number, drawn]);
  return away;
}

/**
 * The end of the under-strip's words: the checkout's pull request and where it stands, "PR #1072 ·
 * checks running". Nothing is drawn for a checkout with no request. The reading is the one the
 * Changes pane and the Pull request tab hold, and it is watched only while this line is mounted.
 */
export function UnderstripPr({ sessionId, cwd, environmentId }: { sessionId: string; cwd: string; environmentId: string }) {
  const result = useApp((s) => s.shipResults[cwd]);
  const openPullRequest = useApp((s) => s.openPullRequest);
  const run = useApp((s) => s.run);
  const live = useBranchPr(cwd, environmentId, result);
  const button = useRef<HTMLButtonElement>(null);
  const number = useRef<HTMLSpanElement>(null);
  const away = useWrappedAway(button, number, live != null);
  if (!live) return null;
  const words = prWords(live);
  return (
    <div className="understrip-pr-slot">
      <button ref={button} type="button" className="understrip-pr" tabIndex={away ? -1 : undefined} aria-hidden={away || undefined} title={`${live.title} (#${live.ref.number})`}
        onClick={() => run(() => openPullRequest(live.ref, { sessionId }))}>
        <span ref={number} className="understrip-pr-number">· PR #{live.ref.number}</span>
        {" "}
        {words && <span className="understrip-pr-words"><span>· {words}</span></span>}
      </button>
    </div>
  );
}
