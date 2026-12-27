import { Icon, TeammateIcon } from "@realm/ui";
import { useEffect, useId, useRef, useState } from "react";
import type { BoardRow, Teammate } from "@realm/contracts";
import { Spinner } from "../../components/Spinner";
import { useDissolve } from "../../components/ScrollFades";
import { useNow } from "../../components/sidebar/use-sidebar-model";
import { useApp } from "../../state/store";
import { age } from "../code-review/code-review-model";
import { boardByNext, boardByStage, boardClosed, boardGroups, boardMark, staleVerdict, waitsOnPerson, type BoardColumn } from "./board-model";

/** How the board is laid out: the list under whoever acts next, or columns by stage or by who is next.
 *  The two column layouts are a concept to choose between; the one not chosen goes. */
export type BoardView = "list" | "stage" | "next";

/**
 * A space's team board on its Team page: every open piece of work under whoever acts next, and what
 * closed in the last seven days behind a fold. It reads and opens; the teammates and GitHub change it.
 */
export function TeamBoard({ spaceId, members, view = "list", onView }: {
  spaceId: string; members: readonly Teammate[]; view?: BoardView; onView?: (view: BoardView) => void }) {
  const rows = useApp((s) => s.teamBoard[spaceId]);
  const loadTeamBoard = useApp((s) => s.loadTeamBoard);
  const run = useApp((s) => s.run);
  const now = useNow();
  const [showClosed, setShowClosed] = useState(false);
  const closedId = useId();
  useEffect(() => { run(() => loadTeamBoard(spaceId)); }, [spaceId, loadTeamBoard, run]);
  if (!rows) return null;
  const groups = boardGroups(rows, members);
  const closed = boardClosed(rows);
  const open = groups.reduce((n, g) => n + g.rows.length, 0);
  const drawn = (list: readonly BoardRow[]) => (
    <div className="sf-card group">
      {list.map((r) => <Row key={r.id} row={r} owner={members.find((t) => t.id === r.ownerId)} now={now} />)}
    </div>
  );
  const head = (
    <div className="sf-sec">
      <span className="t">Board</span>{open > 0 && <span className="n">{open}</span>}
      {onView && <span className="end"><ViewControl view={view} onView={onView} /></span>}
    </div>
  );
  if (view !== "list") {
    const columns = view === "stage" ? boardByStage(rows) : boardByNext(rows, members);
    return (
      <section className="tm-board" aria-label="Board" data-view="columns">
        {head}
        <Columns columns={columns} members={members} now={now} marked={view === "stage"} />
      </section>
    );
  }
  return (
    <section className="tm-board" aria-label="Board">
      {head}
      {open === 0 && <p className="tm-empty">Pull requests your teammates open, and work they add, show here until they are done.</p>}
      {groups.map((g) => (
        <div key={g.next} role="group" aria-label={g.label}>
          <h3 className="tm-caption">{g.label}</h3>
          {drawn(g.rows)}
        </div>
      ))}
      {closed.length > 0 && (
        <div className="fold tm-board-closed">
          <button type="button" className="tm-more" aria-expanded={showClosed} aria-controls={closedId} onClick={() => setShowClosed((v) => !v)}>
            Done this week <span className="item-count">{closed.length}</span>
          </button>
          <div id={closedId} className="fold-rest" data-open={showClosed || undefined} inert={!showClosed}>
            <div className="fold-clip">{drawn(closed)}</div>
          </div>
        </div>
      )}
    </section>
  );
}

/** Opens what a row is about: its pull request's tab, or the session that added it. */
function useOpenRow(row: BoardRow): () => void {
  const openPullRequest = useApp((s) => s.openPullRequest);
  const revealSession = useApp((s) => s.revealSession);
  const peekOwner = useApp((s) => s.peekOwner);
  const items = useApp((s) => s.items);
  const toast = useApp((s) => s.toast);
  const run = useApp((s) => s.run);
  return () => run(async () => {
    if (row.pr) {
      // A tab beside the session in front, where a pull request opened from a session goes.
      const front = items.find((i) => i.id === peekOwner() && i.spaceId === row.spaceId);
      await openPullRequest(row.pr, front ? { sessionId: front.refId } : true);
    } else if (!row.sessionId || !(await revealSession(row.sessionId, row.spaceId))) {
      toast({ tone: "info", text: `The session that added “${row.title}” is gone` });
    }
  });
}

function Row({ row, owner, now }: { row: BoardRow; owner: Teammate | undefined; now: number }) {
  const { words, glyph, tone } = boardMark(row);
  const under = [staleVerdict(row), row.note].filter(Boolean).join(" · ");
  const stood = age(row.movedAt, now);
  const open = useOpenRow(row);

  return (
    <button type="button" className="sf-row sf-set tm-board-row" onClick={open}
      aria-label={[`${row.pr ? `#${row.pr.number} ` : ""}${row.title}`, words, stood, owner && `owner ${owner.name}`, under].filter(Boolean).join(", ")}>
      {owner ? <TeammateIcon icon={owner.icon} size={24} lead={owner.lead} /> : <span className="tm-board-unowned"><Icon name={row.pr ? "pullRequest" : "session"} size={16} /></span>}
      <span className="txt">
        <span className="lbl">{row.pr && <span className="tm-board-number">#{row.pr.number}</span>}<b>{row.title}</b></span>
        {under && <span className="cap">{under}</span>}
      </span>
      <span className="tm-board-state" data-tone={tone}>{glyph === "work" ? <Spinner size={12} /> : <Icon name={glyph} size={12} />}{words}</span>
      <span className="time">{stood}</span>
    </button>
  );
}

const VIEWS: { id: BoardView; label: string }[] = [{ id: "list", label: "List" }, { id: "stage", label: "Board" }];
const LAYOUTS: { id: BoardView; label: string }[] = [{ id: "stage", label: "By stage" }, { id: "next", label: "By who’s next" }];

/** List or Board, and while the board is columns, which columns. */
function ViewControl({ view, onView }: { view: BoardView; onView: (view: BoardView) => void }) {
  const name = useId();
  const seg = (legend: string, options: typeof VIEWS, on: (id: BoardView) => boolean, key: string) => (
    <fieldset className="sf-seg tm-board-views" role="radiogroup" aria-label={legend}>
      {options.map((o) => (
        <label key={o.id} data-on={on(o.id) || undefined}>
          <input type="radio" name={`${name}-${key}`} value={o.id} checked={on(o.id)} onChange={() => onView(o.id)} />{o.label}
        </label>
      ))}
    </fieldset>
  );
  return <>
    {view !== "list" && seg("Columns", LAYOUTS, (id) => id === view, "layout")}
    {seg("Board view", VIEWS, (id) => (id === "list") === (view === "list"), "view")}
  </>;
}

/** The board as columns. Each card moves on its own as checks and reviews change; nothing is dragged. */
function Columns({ columns, members, now, marked }: { columns: BoardColumn[]; members: readonly Teammate[]; now: number; marked: boolean }) {
  const strip = useRef<HTMLDivElement>(null);
  useDissolve(strip, "x");
  return (
    <div className="tm-cols" ref={strip}>
      {columns.map((c) => (
        <div key={c.id} className="tm-col" role="group" aria-label={c.label} data-done={c.done || undefined}>
          <h3 className="tm-col-head"><span className="t">{c.label}</span><span className="n">{c.rows.length}</span></h3>
          {c.rows.length === 0
            ? <p className="tm-col-empty">{c.empty}</p>
            : c.rows.map((r) => <Card key={r.id} row={r} owner={members.find((t) => t.id === r.ownerId)} now={now} marked={marked} />)}
        </div>
      ))}
    </div>
  );
}

/** A row as a card: what a list row shows, its title on up to two lines. Where it waits on the person
 *  and the column does not already say so, the card says it first. */
function Card({ row, owner, now, marked }: { row: BoardRow; owner: Teammate | undefined; now: number; marked: boolean }) {
  const { words, glyph, tone } = boardMark(row);
  const under = [staleVerdict(row), row.note].filter(Boolean).join(" · ");
  const stood = age(row.movedAt, now);
  const open = useOpenRow(row);
  const yours = marked && waitsOnPerson(row);
  return (
    <button type="button" className="tm-col-card" onClick={open} data-yours={yours || undefined}
      aria-label={[yours && "Waiting on you", `${row.pr ? `#${row.pr.number} ` : ""}${row.title}`, words, stood, owner && `owner ${owner.name}`, under].filter(Boolean).join(", ")}>
      {yours && <span className="tm-col-yours"><Icon name="user" size={12} />Waiting on you</span>}
      <span className="tm-col-title">
        {owner ? <TeammateIcon icon={owner.icon} size={24} lead={owner.lead} /> : <span className="tm-board-unowned"><Icon name={row.pr ? "pullRequest" : "session"} size={16} /></span>}
        <span className="lbl">{row.pr && <span className="tm-board-number">#{row.pr.number} </span>}<b>{row.title}</b></span>
      </span>
      {under && <span className="tm-col-note">{under}</span>}
      <span className="tm-col-foot">
        <span className="tm-board-state" data-tone={tone}>{glyph === "work" ? <Spinner size={12} /> : <Icon name={glyph} size={12} />}{words}</span>
        <span className="time">{stood}</span>
      </span>
    </button>
  );
}
