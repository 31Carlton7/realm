import { Icon } from "@realm/ui";
import { useMemo, useState } from "react";
import type { Space } from "@realm/contracts";
import { useApp, useProfileSpaces } from "../../state/store";
import { teammateOfHome } from "../../state/teammates-slice";
import { LOCAL_HOST, newestRows, pinnedItems, rowsByHost, SECTION_ROWS, teammateSessionRows, type SessionRow, type SidebarState } from "./model";
import { ListRowView } from "./SessionRows";
import { TeamSection } from "./TeamSection";
import { needsYouOf, useNewSessionIn } from "./use-sidebar-model";

/**
 * The space the column shows (direction A): its team, then its sessions. One space at a time — the
 * rail's tiles change which — so nothing here is a section of a longer list, and the space's name is
 * the column's title (`SpaceTitle`), not a head of its own.
 *
 * "Group sessions by" in the title's menu changes how the sessions under the team are cut: one list
 * (Project), a list per computer they run on (Where it runs), or each teammate's own under its row
 * and then yours (Teammate).
 */
export function SpaceSections({ state, rows, onChanged }: { state: SidebarState; rows: SessionRow[]; onChanged: () => void }) {
  const space = useApp((s) => s.spaces.find((sp) => sp.id === s.activeSpaceId));
  const spaces = useProfileSpaces();
  const teammates = useApp((s) => s.teammates);
  // Pinned teammates stand in the pinned row instead of the team list.
  const pinned = useMemo(() => new Set(pinnedItems(state, spaces).flatMap((i) => {
    const mate = i.kind === "session" ? teammateOfHome(teammates, i.refId, i.spaceId) : null;
    return mate ? [mate.id] : [];
  })), [state, spaces, teammates]);
  // A session that needs you is listed once, under Needs you, not again here.
  const asking = useMemo(() => new Set(needsYouOf(state).map((r) => r.session.id)), [state]);
  const grouping = useApp((s) => s.sessionGrouping);
  const teamSessions = useMemo(() => grouping === "teammate"
    ? { of: (id: string) => teammateSessionRows(state, id), onChanged } : undefined, [grouping, state, onChanged]);
  if (!space) return null;
  const own = rows.filter((r) => r.spaceId === space.id);
  const hosts = rowsByHost(own);
  return (
    <section className="sb-section" key={space.id} aria-label={space.name}>
      <TeamSection spaceId={space.id} pinned={pinned} sessions={teamSessions} />
      {grouping === "host"
        ? (hosts.length > 0 ? hosts : [{ host: LOCAL_HOST, rows: [] }]).map(({ host, rows: on }) => (
          <SpaceSessions key={host.id} label={host.label} space={space} rows={on} asking={asking} onChanged={onChanged} />
        ))
        : <SpaceSessions label={grouping === "teammate" ? "Your sessions" : "Sessions"} space={space} rows={own} asking={asking} onChanged={onChanged} />}
    </section>
  );
}

/**
 * The space's own sessions — the ones no teammate started — under a caption ("Sessions", or the group
 * they are in): the five that moved last, then "Show all N", which lists the rest of them in place.
 * Activity, which spans every space, stays on its own toggle: a count that names this space opens this
 * space.
 */
function SpaceSessions({ label, space, rows, asking, onChanged }: {
  label: string; space: Space; rows: SessionRow[]; asking: ReadonlySet<string>; onChanged: () => void;
}) {
  const newSessionIn = useNewSessionIn();
  const [expanded, setExpanded] = useState(false);
  // A fan-out stays whole, its waiting count on its own row; a lone session in Needs you is not repeated.
  const all = useMemo(() => newestRows(rows, Infinity).filter((r) => r.kind === "fan-out" || !asking.has(r.id)), [rows, asking]);
  const shown = expanded ? all : all.slice(0, SECTION_ROWS);
  return (
    <div className="sb-sessions" role="group" aria-label={label}>
      <div className="sb-section-head">
        <span className="group-label">{label}</span>
        <button type="button" className="icon-btn" aria-label="New session in this space" title="New session"
          onClick={() => newSessionIn(space.id)}><Icon name="add" size={14} /></button>
      </div>
      <div className="item-list">
        {shown.map((r) => <ListRowView key={r.id} row={r} nestSubagents onChanged={onChanged} />)}
      </div>
      {all.length > SECTION_ROWS && (
        <button type="button" className="sb-more" aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}>{expanded ? "Show fewer" : `Show all ${all.length}`}</button>
      )}
    </div>
  );
}
