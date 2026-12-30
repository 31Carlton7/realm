import { Icon } from "@realm/ui";
import { useId, useMemo, useState, type ReactNode } from "react";
import type { Space } from "@realm/contracts";
import { useApp, useProfileSpaces } from "../../state/store";
import { teammateOfHome } from "../../state/teammates-slice";
import {
  LOCAL_HOST, newestRows, newRunsOn, pinnedItems, rowsByHost, SECTION_ROWS, splitBySection, splitBySide, teammateSessionRows,
  type SessionRow, type SessionSide, type SidebarState,
} from "./model";
import { ListRowView } from "./SessionRows";
import { SessionSection } from "./SessionSection";
import { TeamSection } from "./TeamSection";
import { needsYouOf, useNewSessionIn } from "./use-sidebar-model";

/**
 * The space the column shows (direction A): its team, then its sessions. One space at a time — the
 * rail's tiles change which — so nothing here is a section of a longer list, and the space's name is
 * the column's title (`SpaceTitle`), not a head of its own.
 *
 * "Group sessions by" in the title's menu changes how the sessions under the team are cut: one list
 * (Project), a list per computer they run on (Where it runs), or each teammate's own under its row
 * and then yours (Teammate). Whatever the cut, the sections the person filed sessions under come first,
 * and a session in one is listed there rather than in the cut below.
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
  const chosen = useApp((s) => (s.activeSpaceId ? s.sidebarSides[s.activeSpaceId] : undefined));
  const inSpace = useMemo(() => (space ? rows.filter((r) => r.spaceId === space.id) : []), [rows, space]);
  const { sections, rest: own } = useMemo(() => splitBySection(inSpace), [inSpace]);
  // Each side's rows across the whole space, for the switch: whether there is one, and its marks.
  const sides = useMemo(() => splitBySide(listedOf(inSpace, asking)), [inSpace, asking]);
  if (!space) return null;
  // No run listed, no switch: the caption reads as it always has. The choice is kept for when one lands.
  const switchable = sides.scheduled.length > 0;
  const side: SessionSide = switchable && chosen === "scheduled" ? "scheduled" : "sessions";
  const switcher = switchable ? <SideSwitch space={space} side={side} news={{
    sessions: side !== "sessions" && newRunsOn(sides.sessions, asking),
    scheduled: side !== "scheduled" && newRunsOn(sides.scheduled, asking),
  }} /> : null;
  const hosts = rowsByHost(own);
  return (
    <section className="sb-section" key={space.id} aria-label={space.name}>
      <TeamSection spaceId={space.id} pinned={pinned} sessions={teamSessions} />
      {sections.map(([name, members]) => (
        <SessionSection key={name} spaceId={space.id} name={name} rows={members} asking={asking} onChanged={onChanged} />
      ))}
      {grouping === "host" ? (
        <>
          {/* One switch over every computer's group, each group listing the side it chose. */}
          {switcher && <SideHead space={space} side={side} switcher={switcher} />}
          {(hosts.length > 0 ? hosts : [{ host: LOCAL_HOST, rows: [] }]).map(({ host, rows: on }) => (
            <SpaceSessions key={host.id} label={host.label} space={space} rows={on} side={side} asking={asking}
              underSwitch={switcher !== null} onChanged={onChanged} />
          ))}
        </>
      ) : (
        <SpaceSessions label={grouping === "teammate" ? "Your sessions" : "Sessions"} space={space} rows={own} side={side}
          asking={asking} switcher={switcher} onChanged={onChanged} />
      )}
    </section>
  );
}

/** A space's rows as its list orders them, with a fan-out whole (its waiting count on its own row) and
 *  a lone session in Needs you left out, since it is listed there. */
function listedOf(rows: readonly SessionRow[], asking: ReadonlySet<string>) {
  return newestRows(rows, Infinity).filter((r) => r.kind === "fan-out" || !asking.has(r.id));
}

/**
 * The space's own sessions — the ones no teammate started — under a caption ("Sessions", or the group
 * they are in), or under the Sessions | Scheduled switch when the space has runs: the five of the side
 * showing that moved last, then "Show all N", which lists the rest of that side in place. Activity,
 * which spans every space, stays on its own toggle: a count that names this space opens this space.
 *
 * `underSwitch`: a computer's group under the one switch that heads them all ("Where it runs"), which
 * is a caption only; the "+" is the switch's.
 */
function SpaceSessions({ label, space, rows, side, asking, switcher, underSwitch = false, onChanged }: {
  label: string; space: Space; rows: SessionRow[]; side: SessionSide; asking: ReadonlySet<string>;
  switcher?: ReactNode; underSwitch?: boolean; onChanged: () => void;
}) {
  // Each side folds and opens on its own.
  const [expanded, setExpanded] = useState<Readonly<Record<SessionSide, boolean>>>({ sessions: false, scheduled: false });
  const all = useMemo(() => splitBySide(listedOf(rows, asking))[side], [rows, asking, side]);
  const open = expanded[side];
  const shown = open ? all : all.slice(0, SECTION_ROWS);
  return (
    <div className="sb-sessions" role="group" aria-label={switcher && side === "scheduled" ? "Scheduled" : label}>
      {underSwitch ? <div className="sb-section-head"><span className="group-label">{label}</span></div>
        : <SideHead space={space} side={side} switcher={switcher} label={label} />}
      <div className="item-list">
        {shown.map((r) => <ListRowView key={r.id} row={r} nestSubagents onChanged={onChanged} />)}
      </div>
      {all.length > SECTION_ROWS && (
        <button type="button" className="sb-more" aria-expanded={open}
          onClick={() => setExpanded((e) => ({ ...e, [side]: !e[side] }))}>{open ? "Show fewer" : `Show all ${all.length}`}</button>
      )}
    </div>
  );
}

/**
 * The head of a space's list: its switch or its caption, then the "+" for the side showing. On
 * Scheduled the "+" is the Schedules page's own Schedule a task, in this space, never a new session.
 * A head holding the switch says so (`data-side-switch`), for the rules that size and space it.
 */
function SideHead({ space, side, switcher, label }: { space: Space; side: SessionSide; switcher?: ReactNode; label?: string }) {
  const newSessionIn = useNewSessionIn();
  const scheduleTaskIn = useApp((s) => s.scheduleTaskIn);
  return (
    <div className="sb-section-head" data-side-switch={switcher ? "" : undefined}>
      {switcher ?? <span className="group-label">{label}</span>}
      {side === "scheduled"
        ? <button type="button" className="icon-btn" aria-label="Schedule a task in this space" title="Schedule a task"
          onClick={() => scheduleTaskIn(space.id)}><Icon name="add" size={14} /></button>
        : <button type="button" className="icon-btn" aria-label="New session in this space" title="New session"
          onClick={() => newSessionIn(space.id)}><Icon name="add" size={14} /></button>}
    </div>
  );
}

/** The switch's two sides, and what its name adds while the side wears the dot. */
const SIDES: readonly { side: SessionSide; label: string; fresh: string }[] = [
  { side: "sessions", label: "Sessions", fresh: "unread" },
  { side: "scheduled", label: "Scheduled", fresh: "new runs" },
];

/**
 * Sessions | Scheduled: the one segmented control, in the caption's place, so the list under it does
 * not move. The side not showing wears the unread dot while something on it is new and resting, and
 * says so in its name. The choice is remembered per space.
 */
function SideSwitch({ space, side, news }: { space: Space; side: SessionSide; news: Readonly<Record<SessionSide, boolean>> }) {
  const setSidebarSide = useApp((s) => s.setSidebarSide);
  const run = useApp((s) => s.run);
  const name = useId();
  return (
    <fieldset className="seg sb-side-seg">
      <legend className="visually-hidden">Show in {space.name}</legend>
      {SIDES.map((o) => (
        <label key={o.side} className="seg-opt" data-selected={side === o.side || undefined}>
          <input type="radio" name={name} value={o.side} checked={side === o.side}
            aria-label={news[o.side] ? `${o.label}, ${o.fresh}` : o.label}
            onChange={() => run(() => setSidebarSide(space.id, o.side))} />
          {o.label}
          {news[o.side] && <span className="status-dot" data-status="unseen" aria-hidden="true" />}
        </label>
      ))}
    </fieldset>
  );
}
