import { Icon } from "@realm/ui";
import { useEffect, useLayoutEffect, useState } from "react";
import type { PrCheck } from "@realm/contracts";
import { Spinner } from "../../components/Spinner";
import { FOLDED_ROWS } from "../../components/settings/FoldedList";
import { formatDuration } from "../session/tool-group";

/** Failed, then running, then queued, then passed, then skipped: what needs looking at comes first. */
function rank(c: PrCheck): number {
  if (c.state === "failure") return 0;
  if (c.phase === "running") return 1;
  if (c.phase === "queued") return 2;
  return c.state === "success" ? 3 : 4;
}

/** The checks in reading order. The sort is stable, so a row moves only when its state does. */
function orderChecks(checks: readonly PrCheck[]): PrCheck[] {
  return checks.map((c, i) => ({ c, i, r: rank(c) })).sort((a, b) => a.r - b.r || a.i - b.i).map(({ c }) => c);
}

/** A check's time: how long it has run, how long it took, or that it waits its turn. A skipped
 *  check never ran, so it has none. */
function checkTime(c: PrCheck, now: number): string {
  if (c.phase === "queued") return "Queued";
  if (c.state === "skipped" || c.state === "neutral") return "";
  if (c.startedAt === null) return "";
  if (c.phase === "running") return formatDuration(Math.max(0, now - c.startedAt));
  return c.completedAt === null ? "" : formatDuration(Math.max(0, c.completedAt - c.startedAt));
}

/** Each rank's glyph and the word that says it without colour; running is the loader. */
const MARKS: readonly { icon: string | null; word: string }[] = [
  { icon: "errorCircle", word: "Failed" },
  { icon: null, word: "Running" },
  { icon: "pending", word: "Queued" },
  { icon: "checkCircle", word: "Passed" },
  { icon: "minus", word: "Skipped" },
];

const quiet = () => document.documentElement.hasAttribute("data-quiet");

/**
 * `Date.now()`, again each second while `ticking`, for a running check's time. It holds still while
 * the window is quiet (`data-quiet`), as the loader beside it does, and catches up when it wakes. A
 * new reading (`readAt`) is timed against the clock read with it, quiet or not, so a check that
 * arrives while the window rests is not timed from before it started.
 */
export function useCheckClock(ticking: boolean, readAt: number): number {
  const [now, setNow] = useState(() => Date.now());
  const [still, setStill] = useState(quiet);
  useLayoutEffect(() => setNow(Date.now()), [readAt]);
  useEffect(() => {
    const watch = new MutationObserver(() => setStill(quiet()));
    watch.observe(document.documentElement, { attributes: true, attributeFilter: ["data-quiet"] });
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    if (!ticking || still) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [ticking, still]);
  return now;
}

function CheckRow({ c, now, onLog }: { c: PrCheck; now: number; onLog: (url: string) => void }) {
  const r = rank(c);
  const mark = MARKS[r]!;
  return (
    <li className="cr-check" data-rank={r} data-tip="clipped">
      <span className="cr-check-mark" role="img" aria-label={mark.word}>
        {mark.icon ? <Icon name={mark.icon} size={14} /> : <Spinner size={14} />}
      </span>
      <span className="cr-check-name" data-tip-text>
        {c.name}{c.workflow && <span className="cr-check-workflow"> · {c.workflow}</span>}
      </span>
      {c.required && <span className="cr-check-required">Required</span>}
      <span className="cr-check-time">{checkTime(c, now)}</span>
      {c.url && (
        <button type="button" className="btn-quiet cr-check-log" title={`Open ${c.name}'s log on GitHub`} onClick={() => onLog(c.url!)}>Log</button>
      )}
    </li>
  );
}

/**
 * A pull request's checks, one row each, from `checks` and the clock `now` alone: failed, running and
 * queued rows always show, and past three the passed and skipped ones fold behind "Show all <n>".
 */
export function PrChecks({ checks, now, onLog }: { checks: readonly PrCheck[]; now: number; onLog: (url: string) => void }) {
  const [open, setOpen] = useState(false);
  const ordered = orderChecks(checks);
  const settledAt = ordered.findIndex((c) => rank(c) >= 3);
  const cut = settledAt === -1 ? ordered.length : settledAt + FOLDED_ROWS;
  const shown = ordered.slice(0, cut);
  const folded = ordered.slice(cut);
  // Keyed by what the check is, so a row that moves keeps its element; a name run twice counts on.
  const seen = new Map<string, number>();
  const keys = new Map(checks.map((c) => {
    const id = `${c.workflow ?? ""}\u0000${c.name}`;
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    return [c, `${id}\u0000${n}`];
  }));
  const rows = (list: PrCheck[]) => list.map((c) => <CheckRow key={keys.get(c)} c={c} now={now} onLog={onLog} />);
  return (
    <div className="fold cr-checks-fold">
      <ul className="cr-checks">{rows(shown)}</ul>
      {folded.length > 0 && (
        <>
          <div className="fold-rest" data-open={open || undefined} inert={!open}>
            <div className="fold-clip"><ul className="cr-checks">{rows(folded)}</ul></div>
          </div>
          <button type="button" className="btn-quiet fold-more" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Show fewer" : `Show all ${checks.length}`}
          </button>
        </>
      )}
    </div>
  );
}
