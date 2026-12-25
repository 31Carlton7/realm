import { Icon, TeammateIcon } from "@realm/ui";
import { useEffect, useId, useState } from "react";
import { BOARD_PERSON, type BoardRow, type Teammate } from "@realm/contracts";
import { Spinner } from "../../components/Spinner";
import { useApp } from "../../state/store";
import { age } from "../code-review/code-review-model";
import { useNow } from "../../components/sidebar/use-sidebar-model";
import { boardClosed, boardGroups, boardMark, staleVerdict } from "./board-model";

/**
 * A space's team board on its Team page: every open piece of work under whoever acts next, and what
 * closed in the last seven days behind a fold. It reads and opens; the teammates and GitHub change it.
 */
export function TeamBoard({ spaceId, members }: { spaceId: string; members: readonly Teammate[] }) {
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
  return (
    <section className="tm-board" aria-label="Board">
      <div className="sf-sec"><span className="t">Board</span>{open > 0 && <span className="n">{open}</span>}</div>
      {open === 0 && <p className="tm-empty">Pull requests your teammates open, and work they add, show here until they are done.</p>}
      {groups.map(({ next, rows: waiting }) => {
        const label = next === null ? "Nobody next" : next === BOARD_PERSON ? "Waiting on you" : `Waiting on ${(next as Teammate).name}`;
        return (
          <div key={next === null ? "" : next === BOARD_PERSON ? BOARD_PERSON : (next as Teammate).id} role="group" aria-label={label}>
            <h3 className="tm-caption">{label}</h3>
            {drawn(waiting)}
          </div>
        );
      })}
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

function Row({ row, owner, now }: { row: BoardRow; owner: Teammate | undefined; now: number }) {
  const openPullRequest = useApp((s) => s.openPullRequest);
  const revealSession = useApp((s) => s.revealSession);
  const peekOwner = useApp((s) => s.peekOwner);
  const items = useApp((s) => s.items);
  const toast = useApp((s) => s.toast);
  const run = useApp((s) => s.run);
  const { words, glyph, tone } = boardMark(row);
  const under = [staleVerdict(row), row.note].filter(Boolean).join(" · ");
  const stood = age(row.movedAt, now);

  const open = () => run(async () => {
    if (row.pr) {
      // A tab beside the session in front, where a pull request opened from a session goes.
      const front = items.find((i) => i.id === peekOwner() && i.spaceId === row.spaceId);
      await openPullRequest(row.pr, front ? { sessionId: front.refId } : true);
    } else if (!row.sessionId || !(await revealSession(row.sessionId, row.spaceId))) {
      toast({ tone: "info", text: `The session that added “${row.title}” is gone` });
    }
  });

  return (
    <button type="button" className="sf-row sf-set tm-board-row" onClick={open}
      aria-label={[`${row.pr ? `#${row.pr.number} ` : ""}${row.title}`, `${words}, ${stood}`, owner && `owner ${owner.name}`, under].filter(Boolean).join(". ")}>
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
