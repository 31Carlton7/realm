import { Icon, TeammateIcon } from "@realm/ui";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { BoardRow, Teammate } from "@realm/contracts";
import { flipPlaces, flipPlay, type FlipPlaces } from "../../components/flip";
import { Spinner } from "../../components/Spinner";
import { useDissolve } from "../../components/ScrollFades";
import { useNow } from "../../components/sidebar/use-sidebar-model";
import { useApp } from "../../state/store";
import type { TeamBoardView } from "../../state/teammates-slice";
import { age } from "../code-review/code-review-model";
import { boardByStage, boardClosed, boardGroups, boardMark, staleVerdict, waitsOnPerson, type BoardColumn } from "./board-model";

/** How many cards a column shows before its "Show all". */
const COLUMN_ROWS = 5;

/**
 * A space's team board on its Team page: every open piece of work in a column for its stage, or in the
 * list under whoever acts next, and what closed in the last seven days. It reads and opens; the
 * teammates and GitHub change it.
 */
export function TeamBoard({ spaceId, members }: { spaceId: string; members: readonly Teammate[] }) {
  const rows = useApp((s) => s.teamBoard[spaceId]);
  const loadTeamBoard = useApp((s) => s.loadTeamBoard);
  const view = useApp((s) => s.teamBoardView);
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
      <span className="end"><ViewControl view={view} /></span>
    </div>
  );
  if (view === "board") return (
    <section className="tm-board" aria-label="Board" data-view="board">
      {head}
      <Columns key={spaceId} columns={boardByStage(rows, now)} members={members} now={now} />
    </section>
  );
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

const VIEWS: { id: TeamBoardView; label: string }[] = [{ id: "list", label: "List" }, { id: "board", label: "Board" }];

/** List or Board, one choice for every space's Team page. */
function ViewControl({ view }: { view: TeamBoardView }) {
  const setTeamBoardView = useApp((s) => s.setTeamBoardView);
  const run = useApp((s) => s.run);
  const name = useId();
  return (
    <fieldset className="sf-seg tm-board-views" role="radiogroup" aria-label="Board view">
      {VIEWS.map((o) => (
        <label key={o.id} data-on={o.id === view || undefined}>
          <input type="radio" name={name} value={o.id} checked={o.id === view} onChange={() => run(() => setTeamBoardView(o.id))} />{o.label}
        </label>
      ))}
    </fieldset>
  );
}

/**
 * The board as columns, one to a stage. Each card moves on its own as checks and reviews change; nothing is
 * dragged. A card that changes column glides there and the cards round it close up, from where each stood
 * in the board drawn before. The first paint, a space switched to (keyed) and the list turned to columns
 * mount anew, so they cut.
 */
function Columns({ columns, members, now }: { columns: BoardColumn[]; members: readonly Teammate[]; now: number }) {
  const strip = useRef<HTMLDivElement>(null);
  useDissolve(strip, "x");
  const order = columns.map((c) => `${c.id}:${c.rows.map((r) => r.id).join(",")}`).join(" ");
  const drawn = useRef(order);
  const before = useRef<FlipPlaces | null>(null);
  // Read while the old board is still on screen: by the layout effect, it is gone.
  if (order !== drawn.current && strip.current) before.current = flipPlaces(strip.current);
  useLayoutEffect(() => {
    if (order === drawn.current) return;
    drawn.current = order;
    if (before.current && strip.current) flipPlay(strip.current, before.current);
    before.current = null;
  }, [order]);
  return (
    <div className="tm-cols" ref={strip}>
      {columns.map((c) => <Column key={c.id} column={c} members={members} now={now} />)}
    </div>
  );
}

/** A column: its newest five, then "Show all N" with the column's count, as the sidebar's lists say it, which
 *  opens the rest in place. */
function Column({ column, members, now }: { column: BoardColumn; members: readonly Teammate[]; now: number }) {
  const [expanded, setExpanded] = useState(false);
  const restId = useId();
  const card = (r: BoardRow) => <Card key={r.id} row={r} owner={members.find((t) => t.id === r.ownerId)} now={now} />;
  const rest = column.rows.slice(COLUMN_ROWS);
  return (
    <div className="tm-col" role="group" aria-label={column.label} data-done={column.done || undefined}>
      <h3 className="tm-col-head"><span className="t">{column.label}</span><span className="n">{column.rows.length}</span></h3>
      {column.rows.length === 0 && <p className="tm-col-empty">{column.empty}</p>}
      {column.rows.slice(0, COLUMN_ROWS).map(card)}
      {rest.length > 0 && <>
        <div id={restId} className="fold-rest" data-open={expanded || undefined} inert={!expanded}>
          <div className="fold-clip"><div className="tm-col-rest">{expanded && rest.map(card)}</div></div>
        </div>
        <button type="button" className="tm-more" aria-expanded={expanded} aria-controls={restId}
          onClick={() => setExpanded((v) => !v)}>{expanded ? "Show fewer" : `Show all ${column.rows.length}`}</button>
      </>}
    </div>
  );
}

/** A row as a card: what a list row shows, its title on up to two lines. Where it waits on the person,
 *  the card says so first. */
function Card({ row, owner, now }: { row: BoardRow; owner: Teammate | undefined; now: number }) {
  const { words, glyph, tone } = boardMark(row);
  const under = [staleVerdict(row), row.note].filter(Boolean).join(" · ");
  const stood = age(row.movedAt, now);
  const open = useOpenRow(row);
  const yours = waitsOnPerson(row);
  return (
    <button type="button" className="tm-col-card" data-entry={row.id} onClick={open} data-yours={yours || undefined}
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
