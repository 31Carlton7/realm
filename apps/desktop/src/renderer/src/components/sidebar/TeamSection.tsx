import { Icon, TeammateIcon } from "@realm/ui";
import { useRef, useState, type DragEvent, type MouseEvent } from "react";
import { itemIdOfLeaf, type Teammate } from "@realm/contracts";
import { isLive } from "../../panes/agents-tab/subagent-state";
import { useSessionSubagents } from "../../panes/session/session-subagents";
import { rowSignal } from "../../state/attention";
import { useApp } from "../../state/store";
import { visibleAgentsSession } from "../../state/view-room";
import { groupKey } from "../../state/teammates-slice";
import { groupTeammates, moveToGroup } from "../../panes/teammate/teammate-model";
import { useTeammateMenu } from "../../panes/teammate/TeammateHead";
import { useSessionAudible } from "../audio-state";
import { Menu, type MenuItem } from "../Menu";
import type { SessionRow } from "./model";
import { ListRowView, SignalTrail, SubagentRows } from "./SessionRows";
import { usePrefetchOnHover } from "./prefetch";
import { useNow, useOpenSpacePage } from "./use-sidebar-model";

const TEAMMATE_DRAG_TYPE = "application/x-realm-teammate";

/** Each teammate's own sessions, listed under its row ("Group sessions by › Teammate"). */
type TeamSessions = { of: (teammateId: string) => SessionRow[]; onChanged: () => void };

export function TeamSection({ spaceId, pinned, sessions }: { spaceId: string; pinned: ReadonlySet<string>; sessions?: TeamSessions }) {
  const all = useApp((s) => s.teammates[spaceId]);
  const reorderTeammates = useApp((s) => s.reorderTeammates);
  const openSheet = useApp((s) => s.openSheet);
  const openSpacePage = useOpenSpacePage();
  const run = useApp((s) => s.run);
  const dividers = useApp((s) => s.teamDividers);
  const setTeamDividers = useApp((s) => s.setTeamDividers);
  const [dragging, setDragging] = useState<string | null>(null);
  const { lead, top, groups } = groupTeammates(all?.filter((t) => !pinned.has(t.id)) ?? []);
  /* Dropped on a row: it goes before that row, into that row's group. Dropped on a group's head: to
     the end of the group. The Lead keeps the top; the server holds it there whatever the order says.
     The order written is the whole team's, pinned ones where they were. */
  const drop = (target: { before: string } | { group: string }) => {
    setDragging(null);
    const moved = all?.find((t) => t.id === dragging);
    if (!all || !moved) return;
    const order = "group" in target ? moveToGroup(all, moved.id, target.group) : moveBefore(all, moved, target.before);
    run(() => reorderTeammates({ spaceId, order }));
  };
  const drag = { dragging, start: setDragging, drop, sessions };
  const more = useRef<HTMLButtonElement>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const whole = groupTeammates(all ?? []);
  const everyone = [...(whole.lead ? [whole.lead] : []), ...whole.top, ...whole.groups.flatMap(([, members]) => members)];
  const headMenu: MenuItem[] = [
    { label: "Add a teammate", icon: <Icon name="add" size={16} />, onSelect: () => openSheet({ kind: "teammate", spaceId }) },
    { kind: "submenu", label: "Edit teammate", icon: <Icon name="edit" size={16} />, disabled: everyone.length === 0,
      items: everyone.map((t) => ({ label: t.name, icon: <TeammateIcon icon={t.icon} size={16} lead={t.lead} />,
        onSelect: () => openSheet({ kind: "teammate", spaceId, id: t.id }) })) },
    { label: "Team settings", icon: <Icon name="settings" size={16} />, onSelect: () => openSpacePage(spaceId, "team") },
    { label: "Show dividers", icon: <Icon name="listView" size={16} />, checked: dividers, onSelect: () => run(() => setTeamDividers(!dividers)) },
  ];
  return (
    <div className="sb-team" role="group" aria-label="Team" data-dividers={dividers || undefined}>
      <div className="sb-section-head">
        <button type="button" className="group-label sb-team-link" title="Open Team settings"
          onClick={() => openSpacePage(spaceId, "team")}>
          Team<Icon className="sb-team-chevron" name="chevronRight" size={14} />
        </button>
        <button ref={more} type="button" className="icon-btn" aria-label="Team options" title="Team options" aria-haspopup="menu"
          aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}><Icon name="more" size={14} /></button>
        {menuOpen && <Menu anchorRef={more} align="right" label="Team" onClose={() => setMenuOpen(false)} items={headMenu} />}
      </div>
      {(lead || top.length > 0) && (
        <div className="sb-team-top">
          {[...(lead ? [lead] : []), ...top].map((t) => <TeammateRow key={t.id} teammate={t} drag={drag} />)}
        </div>
      )}
      {groups.map(([name, members]) => <TeamGroup key={name} spaceId={spaceId} name={name} members={members} drag={drag} />)}
    </div>
  );
}

/** The whole team's order with `moved` put before the row it was dropped on, in that row's group. */
function moveBefore(all: readonly Teammate[], moved: Teammate, before: string): { id: string; group: string | null }[] {
  const rest = all.filter((t) => t.id !== moved.id);
  const group = rest.find((t) => t.id === before)?.group ?? null;
  const at = rest.findIndex((t) => t.id === before);
  return [...rest.slice(0, at), { ...moved, group }, ...rest.slice(at)].map((t) => ({ id: t.id, group: t.group }));
}

type Drag = { dragging: string | null; start: (id: string | null) => void; drop: (target: { before: string } | { group: string }) => void; sessions?: TeamSessions };

/**
 * A group the person made, as a caption over its teammates. A click folds it, and a folded group with
 * someone waiting keeps the amber dot. A right-click renames it: every teammate in it moves to the new
 * name in one write, which is all a group is.
 */
function TeamGroup({ spaceId, name, members, drag }: { spaceId: string; name: string; members: Teammate[]; drag: Drag }) {
  const folded = useApp((s) => s.teamGroupsFolded.includes(groupKey(spaceId, name)));
  const setTeamGroupFolded = useApp((s) => s.setTeamGroupFolded);
  const all = useApp((s) => s.teammates[spaceId]);
  const reorderTeammates = useApp((s) => s.reorderTeammates);
  const run = useApp((s) => s.run);
  const [over, setOver] = useState(false);
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const waiting = members.filter((t) => t.state === "needs-you").length;
  const rename = (next: string) => {
    setRenaming(false);
    const to = next.trim();
    if (!to || to === name || !all) return;
    run(() => reorderTeammates({ spaceId, order: all.map((t) => ({ id: t.id, group: t.group === name ? to : t.group })) }));
  };
  const said = `${name}, ${members.length} teammate${members.length === 1 ? "" : "s"}${waiting ? `, ${waiting} need${waiting === 1 ? "s" : ""} you` : ""}`;
  return (
    <>
        <div className="item sb-row sb-team-group" data-actions="0" data-drag-over={over || undefined}
          onDragOver={(e) => { if (drag.dragging) { e.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); setOver(false); drag.drop({ group: name }); }}
          onContextMenu={(e: MouseEvent) => { e.preventDefault(); setMenuAt({ x: e.clientX, y: e.clientY }); }}>
          {renaming
            ? <GroupNameInput name={name} onDone={rename} />
            : (
              <button type="button" className="item-row sb-caption" aria-expanded={!folded} aria-label={said} data-tip="clipped"
                onClick={() => run(() => setTeamGroupFolded(spaceId, name, !folded))}>
                <span className="item-title" data-tip-text>{name}</span>
                <span className="sb-caret" data-open={!folded || undefined}><Icon name="chevronRight" size={12} /></span>
                {folded && waiting > 0 && <span className="item-trail"><span className="status-dot item-status" data-status="waiting_permission" /></span>}
              </button>
            )}
          {menuAt && <Menu at={menuAt} label={name} onClose={() => setMenuAt(null)} items={[
            { label: "Rename group…", icon: <Icon name="edit" size={16} />, onSelect: () => setRenaming(true) },
            { label: folded ? "Show its teammates" : "Fold it", onSelect: () => run(() => setTeamGroupFolded(spaceId, name, !folded)) },
          ]} />}
        </div>
        {!folded && <div className="sb-team-members">{members.map((t) => <TeammateRow key={t.id} teammate={t} drag={drag} />)}</div>}
    </>
  );
}

function GroupNameInput({ name, onDone }: { name: string; onDone: (next: string) => void }) {
  const [value, setValue] = useState(name);
  return (
    <input className="rename" aria-label={`Rename the group ${name}`} autoFocus value={value} maxLength={60}
      onChange={(e) => setValue(e.target.value)} onBlur={() => onDone(value)}
      onKeyDown={(e) => { if (e.key === "Enter") onDone(value); if (e.key === "Escape") { e.preventDefault(); onDone(name); } }} />
  );
}

/** When a teammate last moved: its chat's last turn, or the newest of the sessions it started. */
export function teammateLastMoved(t: Teammate, activityAt: Readonly<Record<string, number>>): number | null {
  const home = t.homeSessionId ? activityAt[t.homeSessionId] ?? 0 : 0;
  const newest = Math.max(home, ...t.taskSessions.map((s) => s.updatedAt));
  return newest > 0 ? newest : null;
}

/** Pin or unpin a teammate: its chat's item, the one thing a pin is held on. Absent until it has one. */
export function usePinTeammate(t: Teammate): MenuItem | null {
  const chat = useApp((s) => (t.homeSessionId ? (s.allItems.find((i) => i.kind === "session" && i.refId === t.homeSessionId)
    ?? s.items.find((i) => i.kind === "session" && i.refId === t.homeSessionId)) : undefined));
  const updateItem = useApp((s) => s.updateItem);
  const refreshAllItems = useApp((s) => s.refreshAllItems);
  const run = useApp((s) => s.run);
  if (!chat) return null;
  return {
    label: chat.pinned ? "Unpin" : "Pin", icon: <Icon name={chat.pinned ? "unpin" : "pin"} size={16} />,
    onSelect: () => run(async () => { await updateItem({ id: chat.id, pinned: !chat.pinned }); await refreshAllItems(); }),
  };
}

function TeammateRow({ teammate: t, drag }: { teammate: Teammate; drag: Drag }) {
  const openTeammate = useApp((s) => s.openTeammate);
  const focused = useApp((s) => {
    if (!s.layout || !t.homeSessionId) return false;
    const itemId = itemIdOfLeaf(s.layout, s.focusedLeafId);
    return !!itemId && s.items.some((i) => i.id === itemId && i.kind === "session" && i.refId === t.homeSessionId);
  });
  const activeChild = useApp((s) => (t.homeSessionId && visibleAgentsSession(s) === t.homeSessionId ? s.agentsShown[t.homeSessionId] : undefined));
  const selected = focused || !!activeChild;
  const running = useRunningSubagents(t.homeSessionId);
  const counted = selected ? 0 : running;
  const lastMoved = useApp((s) => teammateLastMoved(t, s.sessionActivityAt));
  const now = useNow();
  const run = useApp((s) => s.run);
  const [over, setOver] = useState(false);
  const [menu, setMenu] = useState<{ at: { x: number; y: number } | null } | null>(null);
  const more = useRef<HTMLButtonElement>(null);
  const pin = usePinTeammate(t);
  const rows = useTeammateMenu(t);
  const items = pin ? [pin, { kind: "separator" } as const, ...rows] : rows;
  const prefetch = usePrefetchOnHover(t.homeSessionId);
  const audible = useSessionAudible(t.homeSessionId);
  const subtitle = t.brief.trim().split("\n", 1)[0];
  const signal = rowSignal(t.state, t.unread);
  const agents = counted > 0 ? `${counted} sub-agent${counted === 1 ? "" : "s"} running` : "";
  const said = [`${t.name}${t.lead ? ", the Lead" : ""}${agents ? `, ${agents}` : ""}`, signal.words, t.liveTask ? `on ${t.liveTask}` : ""].filter(Boolean).join(" — ");
  const onContextMenu = (e: MouseEvent) => { e.preventDefault(); setMenu({ at: { x: e.clientX, y: e.clientY } }); };
  const sessions = drag.sessions?.of(t.id) ?? [];
  return (
    <>
    <div className="item sb-row sb-teammate" data-session={t.homeSessionId ?? undefined} data-active={focused || undefined} data-unread={signal.unread || undefined}
      data-needs-you={signal.needsYou || undefined} data-actions="1" data-dragging={drag.dragging === t.id || undefined} data-drag-over={over || undefined} draggable
      onDragStart={(e: DragEvent) => { e.dataTransfer.setData(TEAMMATE_DRAG_TYPE, t.id); e.dataTransfer.effectAllowed = "move"; drag.start(t.id); }}
      onDragEnd={() => drag.start(null)}
      onDragOver={(e) => { if (drag.dragging && drag.dragging !== t.id) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); drag.drop({ before: t.id }); }}
      onContextMenu={onContextMenu}>
      <button type="button" className="item-row" aria-label={audible ? `${said}, playing sound` : said} aria-description={subtitle || undefined} data-tip="clipped" {...prefetch} onClick={() => run(() => openTeammate(t.id))}>
        <TeammateIcon icon={t.icon} size={16} lead={t.lead} />
        <span className="item-title" data-tip-text>{t.name}</span>
        <span className="item-trail">
          {counted > 0 && (
            <span className="item-tally sb-subagent-count" title={agents}><Icon name="team" size={14} /><span className="item-count">{counted}</span></span>
          )}
          {/* The count takes the age's place; a state the teammate is in still shows beside it. */}
          <SignalTrail signal={signal} at={counted > 0 ? null : lastMoved} now={now} audible={audible} />
        </span>
      </button>
      <span className="item-actions">
        <button ref={more} type="button" className="item-act" aria-label={`More for ${t.name}`} title="More" aria-haspopup="menu"
          aria-expanded={menu !== null} onClick={() => setMenu((o) => (o ? null : { at: null }))}>
          <Icon name="more" size={14} />
        </button>
      </span>
      {menu && <Menu {...(menu.at ? { at: menu.at } : { anchorRef: more, align: "right" as const })} label={t.name} onClose={() => setMenu(null)} items={items} />}
    </div>
    {selected && t.homeSessionId && <SubagentRows sessionId={t.homeSessionId} spaceId={t.spaceId} activeChild={activeChild} />}
    {sessions.length > 0 && (
      <div className="item-list sb-sessions sb-teammate-sessions" role="group" aria-label={`${t.name}'s sessions`}>
        {sessions.map((r) => <ListRowView key={r.id} row={r} nestSubagents onChanged={drag.sessions!.onChanged} />)}
      </div>
    )}
    </>
  );
}

/** How many sub-agents a teammate's chat has still going: what its row counts while not selected. */
function useRunningSubagents(sessionId: string | null): number {
  const agents = useSessionSubagents(sessionId ?? "");
  return sessionId ? agents.filter((a) => isLive(a.state)).length : 0;
}
