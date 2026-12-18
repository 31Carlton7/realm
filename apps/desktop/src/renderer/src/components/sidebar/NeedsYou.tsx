import { Icon } from "@realm/ui";
import { useMemo, useRef, useState } from "react";
import { useApp } from "../../state/store";
import { AnswerHere } from "../../panes/session/AnswerHere";
import { NEEDS_YOU_LABEL, type NeedsYouRow } from "./model";
import { needsYouOf, useSidebarState } from "./use-sidebar-model";
import { SessionGlyph } from "./SidebarGlyphs";

/**
 * Needs you: the one list of what waits on an answer (Plan 27).
 *
 * Sessions waiting on a permission or a question, the longest-waiting first, then the ones that
 * failed — from every space and every profile, each naming its space and its profile when that is
 * not the one on screen. A sub-agent's request is not a row here: it is a count on its lead's row,
 * answered in the lead's Agents tab (`needsYou`). Drawn only when something is in it. It replaces the
 * head band's "N need you" pill and the Active section; working and unread are not here, they show in
 * their spaces and under Recent.
 *
 * A row opens its session, as every row in the sidebar does. A waiting row also answers in place:
 * its disclosure unfolds the session's own request card under it — the transcript's card, through
 * the same respond call, so an answer given anywhere takes the card away everywhere.
 */
export function NeedsYou() {
  const state = useSidebarState();
  const rows = useMemo(() => needsYouOf(state), [state]);
  if (rows.length === 0) return null;
  return (
    <section className="sb-needs" aria-label="Needs you">
      <div className="group-label">Needs you</div>
      <div className="item-list">
        {rows.map((r) => <NeedsYouItem key={r.session.id} row={r} />)}
      </div>
    </section>
  );
}

function NeedsYouItem({ row }: { row: NeedsYouRow }) {
  const spaces = useApp((s) => s.spaces);
  const profiles = useApp((s) => s.profiles);
  const activeProfileId = useApp((s) => s.activeProfileId);
  const activeSpaceId = useApp((s) => s.activeSpaceId);
  const revealSession = useApp((s) => s.revealSession);
  const run = useApp((s) => s.run);
  const [answering, setAnswering] = useState(false);
  const disclose = useRef<HTMLButtonElement>(null);
  const space = spaces.find((sp) => sp.id === row.spaceId);
  const profile = space && space.profileId !== activeProfileId ? profiles.find((p) => p.id === space.profileId) : undefined;
  // The accessible name says where the session is. The row shows the space and the profile only when
  // each is not the one on screen: the column's head already names those, and the title is what
  // needs the width (design.md, the yielding order).
  const where = [space?.name, profile?.name].filter(Boolean).join(" · ");
  const shownWhere = [space?.id === activeSpaceId ? undefined : space?.name, profile?.name].filter(Boolean).join(" · ");
  const waiting = row.status === "waiting_permission";
  const said = NEEDS_YOU_LABEL[row.status];
  const answerId = `needs-you-answer-${row.session.id}`;
  return (
    <>
      <div className="item" data-actions={waiting ? 1 : 0}>
        <button type="button" className="item-row" aria-label={`${row.title}${where ? ` in ${where}` : ""} — ${said}`}
          data-tip="clipped" onClick={() => run(() => revealSession(row.session.id, row.spaceId))}>
          {row.scheduled ? <Icon name="clock" size={16} /> : <SessionGlyph />}
          <span className="item-title" data-tip-text>{row.title}</span>
          {shownWhere && <span className="item-where">{shownWhere}</span>}
          {/* Amber for a failure too: the column's one dot means "needs you", and the words say which. */}
          <span className="item-trail"><span className="status-dot item-status" data-status="waiting_permission" title={said} /></span>
        </button>
        {waiting && (
          <span className="item-actions">
            <button ref={disclose} type="button" className="item-disclose" aria-expanded={answering} aria-controls={answering ? answerId : undefined}
              aria-label={`Answer ${row.title} here`} title={answering ? "Hide the question" : "Answer here"}
              onClick={() => setAnswering((v) => !v)}>
              <Icon name="chevronRight" size={12} />
            </button>
          </span>
        )}
      </div>
      {waiting && answering && (
        <AnswerHere id={answerId} session={row.session} onLeave={() => { setAnswering(false); disclose.current?.focus(); }} />
      )}
    </>
  );
}
