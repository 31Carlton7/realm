import { Icon } from "@realm/ui";
import { useMemo, useState } from "react";
import type { Space } from "@realm/contracts";
import { useApp, useProfileSpaces } from "../../state/store";
import { teammateOfHome } from "../../state/teammates-slice";
import { needsYou, newestRows, pinnedItems, SECTION_ROWS, type SessionRow, type SidebarState } from "./model";
import { ListRowView } from "./SessionRows";
import { TeamSection } from "./TeamSection";
import { useNewSessionIn } from "./use-sidebar-model";

/**
 * The space the column shows (direction A): its team, then its sessions. One space at a time — the
 * rail's tiles change which — so nothing here is a section of a longer list, and the space's name is
 * the column's title (`SpaceTitle`), not a head of its own.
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
  const asking = useMemo(() => new Set(needsYou(state).map((r) => r.session.id)), [state]);
  if (!space) return null;
  return (
    <section className="sb-section" key={space.id} aria-label={space.name}>
      <TeamSection spaceId={space.id} pinned={pinned} />
      <SpaceSessions space={space} rows={rows.filter((r) => r.spaceId === space.id)} asking={asking} onChanged={onChanged} />
    </section>
  );
}

/**
 * The space's own sessions — the ones no teammate started — under a "Sessions" caption: the five that
 * moved last, then "Show all N", which lists the rest of this space's in place. Activity, which spans
 * every space, stays on its own toggle: a count that names this space opens this space.
 */
function SpaceSessions({ space, rows, asking, onChanged }: { space: Space; rows: SessionRow[]; asking: ReadonlySet<string>; onChanged: () => void }) {
  const newSessionIn = useNewSessionIn();
  const [expanded, setExpanded] = useState(false);
  // A fan-out stays whole, its waiting count on its own row; a lone session in Needs you is not repeated.
  const all = useMemo(() => newestRows(rows, Infinity).filter((r) => r.kind === "fan-out" || !asking.has(r.id)), [rows, asking]);
  const shown = expanded ? all : all.slice(0, SECTION_ROWS);
  return (
    <div className="sb-sessions" role="group" aria-label="Sessions">
      <div className="sb-section-head">
        <span className="group-label">Sessions</span>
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
