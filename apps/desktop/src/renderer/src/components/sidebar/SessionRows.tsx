import { Icon } from "@realm/ui";
import { memo, useEffect, useState } from "react";
import { itemIdOfLeaf, type Item } from "@realm/contracts";
import { age } from "../../panes/code-review/code-review-model";
import { STATE_LABEL } from "../../panes/agents-tab/subagent-state";
import { useSessionSubagents } from "../../panes/session/session-subagents";
import { isDelegationLine } from "../../panes/session/tool-group";
import { sessionSignal, type RowSignal } from "../../state/attention";
import { useApp } from "../../state/store";
import { visibleAgentsSession } from "../../state/view-room";
import { RenameInput } from "../RenameInput";
import { SpaceIcon } from "../SpaceIcon";
import { Spinner } from "../Spinner";
import { useSessionAudible } from "../audio-state";
import { useItemContextMenu } from "./ItemContextMenu";
import { ItemGlyph } from "./ItemList";
import { FanOutChevron, SessionGlyph } from "./SidebarGlyphs";
import { sameRow, sidebarSubagents, tallyWords, type FanOutRow, type ListRow, type SessionRow, type Tally } from "./model";
import { usePrefetchOnHover } from "./prefetch";
import { useArchiveAnywhere, useNow, useSpaceTint } from "./use-sidebar-model";

/**
 * A tally at a row's far end, in the rows' own signals: how many wait on you, beside the amber dot,
 * and how many are working, beside the spinner. Failures count as waiting on you, as they do on a row.
 * Unread has no count — the rows under it are bold, and the words say it.
 */
export function TallyMarks({ tally }: { tally: Tally }) {
  const waiting = tally.waiting + tally.failed;
  return (
    <>
      {waiting > 0 && (
        <span className="item-tally"><span className="item-count">{waiting}</span><span className="status-dot item-status" data-status="waiting_permission" /></span>
      )}
      {tally.running > 0 && (
        <span className="item-tally"><span className="item-count">{tally.running}</span><Spinner size={12} className="item-spinner" /></span>
      )}
    </>
  );
}

/**
 * The far end of a row: the amber dot while it needs you, a spinner while it works, and otherwise how
 * long ago it last moved — the one slot every row of the column keeps its state in. A session making
 * sound (`useSessionAudible`) wears a speaker just before it, so the row playing is the one to find.
 */
export function SignalTrail({ signal, at, now, audible = false }: { signal: RowSignal; at: number | null; now: number; audible?: boolean }) {
  const state = signal.needsYou ? <span className="status-dot item-status" data-status="waiting_permission" />
    : signal.working ? <Spinner size={12} className="item-spinner" />
    : at ? <span className="item-age">{age(at, now)}</span> : null;
  if (!audible) return state;
  return <><span className="item-sound" title="Playing sound"><Icon name="volumeOn" size={14} /></span>{state}</>;
}

/** One row of the list, whichever kind it is. `where` names its space where the list holds several. */
export const ListRowView = memo(function ListRowView({ row, where, nestSubagents, onChanged }: { row: ListRow; where?: string; nestSubagents?: boolean; onChanged: () => void }) {
  return row.kind === "session"
    ? <SessionRowView row={row} where={where} nestSubagents={nestSubagents} onChanged={onChanged} />
    : <FanOutRowView row={row} where={where} nestSubagents={nestSubagents} onChanged={onChanged} />;
}, (a, b) => a.where === b.where && a.nestSubagents === b.nestSubagents && a.onChanged === b.onChanged && sameRow(a.row, b.row));

/** What a session row says about itself: its signal, its sub-agents' request in words, and the whole
 *  of it as the row's accessible name — one sentence whichever shape the row is drawn in. */
export function sessionWords(row: SessionRow, where?: string): { signal: RowSignal; agents: string; said: string } {
  const signal = sessionSignal(row.status, row.unread);
  const agents = row.agentsWaiting > 0 ? `${row.agentsWaiting} sub-agent${row.agentsWaiting === 1 ? " needs" : "s need"} you` : "";
  const named = `${row.title}${row.scheduled ? ", from a schedule" : ""}${where ? ` in ${where}` : ""}${agents ? `, ${agents}` : ""}`;
  return { signal, agents, said: signal.words ? `${named} — ${signal.words}` : named };
}

/** Open a session from its row: wherever it is (`revealSession`), and a lead with sub-agents waiting
 *  on the one that has waited longest, in its Agents tab, where the request is answered. */
export function useOpenSessionRow(row: SessionRow): () => Promise<void> {
  const revealSession = useApp((s) => s.revealSession);
  const openAgentsTab = useApp((s) => s.openAgentsTab);
  return async () => {
    await revealSession(row.id, row.spaceId);
    if (row.firstWaiting) await openAgentsTab(row.id, { childId: row.firstWaiting });
  };
}

/**
 * A session, in the sidebar row's anatomy (ItemList): the title takes the width, bold while unread,
 * the state or the age sits at the far end (`SignalTrail`), and the row's action — the shelf — takes
 * that slot under the pointer or the keyboard. Its accessible name says its state in words.
 *
 * A click opens the session wherever it is (`revealSession`, the one path every list of sessions
 * takes); ⌘-click opens it BESIDE the one in focus — the window's one split. The row of the session
 * in focus is lit, whichever space it is in. A session a schedule started wears a clock in place of
 * the chat glyph.
 *
 * `pinned` is the same row under Pinned: its lead is its space's icon, in the space's colour as its
 * tile wears it, rather than the chat glyph — pins come from every space, and which one is the
 * thing to tell at a glance. Its space's name goes to the accessible name rather than the line
 * (the title is what tells pins apart), and the one action under the pointer is Unpin — what a
 * person does to a pin.
 */
export function SessionRowView({ row, where, pinned = false, nestSubagents = false, onChanged }: {
  row: SessionRow; where?: string; pinned?: boolean; nestSubagents?: boolean; onChanged: () => void;
}) {
  const layout = useApp((s) => s.layout);
  const focused = useApp((s) => (s.layout ? itemIdOfLeaf(s.layout, s.focusedLeafId) === row.item.id : false));
  const activeChild = useApp((s) => nestSubagents && visibleAgentsSession(s) === row.id ? s.agentsShown[row.id] : undefined);
  const working = useApp((s) => nestSubagents && (s.delegatedRuns[row.id]?.some((r) => r.owned) ?? false));
  const openItemBeside = useApp((s) => s.openItemBeside);
  const run = useApp((s) => s.run);
  const archive = useArchiveAnywhere(onChanged);
  const [renaming, setRenaming] = useState(false);
  const [dragging, setDragging] = useState(false);
  const { onContextMenu, element } = useItemContextMenu(() => setRenaming(true), { onChanged });
  const { signal, agents, said } = sessionWords(row, where);
  const now = useNow();
  const space = useApp((s) => (pinned ? s.spaces.find((x) => x.id === row.spaceId) : undefined));
  const tint = useSpaceTint(space?.color);
  const open = useOpenSessionRow(row);
  const prefetch = usePrefetchOnHover(row.id);
  const audible = useSessionAudible(row.id);
  return (
    // Every space of the profile is loaded, so any row can be dragged into the view or lit as its focus.
    <>
      <div className="item sb-row" data-session={row.id} data-active={focused || undefined} data-unread={signal.unread || undefined}
        data-needs-you={signal.needsYou || row.agentsWaiting > 0 || undefined} data-actions="1"
        data-dragging={dragging || undefined} draggable
        onDragStart={(e) => { e.dataTransfer.setData("application/x-realm-item", row.item.id); e.dataTransfer.effectAllowed = "move"; setDragging(true); }}
        onDragEnd={() => setDragging(false)} onContextMenu={onContextMenu(row.item)}>
        {renaming ? <RenameInput item={row.item} onDone={() => { setRenaming(false); onChanged(); }} /> : (
          <>
            <button type="button" className="item-row" aria-label={audible ? `${said}, playing sound` : said} data-tip="clipped" {...prefetch}
              onClick={(e) => run(() => (e.metaKey ? openItemBeside(row.item.id) : open()))}>
              {pinned ? <span className="sb-space-icon" style={tint ? { color: tint } : undefined}><SpaceIcon icon={space?.icon || "folder"} size={16} /></span>
                : row.scheduled ? <Icon name="clock" size={16} /> : <SessionGlyph />}
              <span className="item-title" data-tip-text>{row.title}</span>
              {where && !pinned && <span className="item-where">{where}</span>}
              <span className="item-trail">
                {row.agentsWaiting > 0 && (
                  <span className="item-tally" title={agents}><span className="item-count">{row.agentsWaiting}</span><span className="status-dot item-status" data-status="waiting_permission" /></span>
                )}
                <SignalTrail signal={signal} at={row.at} now={now} audible={audible} />
                {/* The pane glyph W1 draws, for a session on screen in a split: which side it is. */}
                {layout && <ItemGlyph layout={layout} itemId={row.item.id} />}
              </span>
            </button>
            <span className="item-actions">
              {pinned
                ? <UnpinButton item={row.item} onChanged={onChanged} />
                : (
                  <button type="button" className="item-shelf" aria-label={`Archive ${row.title}`} title="Archive" onClick={() => archive(row.item)}>
                    <Icon name="archive" size={12} />
                  </button>
                )}
            </span>
          </>
        )}
        {element}
      </div>
      {nestSubagents && (focused || activeChild || working) && (
        <SubagentRows sessionId={row.id} spaceId={row.spaceId} activeChild={activeChild} />
      )}
    </>
  );
}

/** A lead's latest sub-agents as rows under its own (`sidebarSubagents`), a click opening each in the
 *  lead's Agents tab, and "Show all" opening the tab on every one when some are left out. A session
 *  row draws them while it is in focus or working; a teammate's row while it is selected. */
export function SubagentRows({ sessionId, spaceId, activeChild }: { sessionId: string; spaceId: string; activeChild?: string }) {
  const agents = useSessionSubagents(sessionId);
  const shouldLoad = useApp((s) => !s.subagents[sessionId] && (s.transcripts[sessionId]?.t.blocks.some(
    (block) => block.kind === "tool" && isDelegationLine(block),
  ) ?? false));
  const dismissed = useApp((s) => s.dismissedSubagents[sessionId]);
  const loadSubagents = useApp((s) => s.loadSubagents);
  const revealSession = useApp((s) => s.revealSession);
  const openAgentsTab = useApp((s) => s.openAgentsTab);
  const run = useApp((s) => s.run);
  const now = useNow();
  useEffect(() => { if (shouldLoad) run(() => loadSubagents(sessionId)); }, [shouldLoad, sessionId, loadSubagents, run]);

  const listed = agents.filter(({ id }) => id === activeChild || !dismissed?.includes(id));
  const { shown, hidden } = sidebarSubagents(listed, now, activeChild);
  const open = (childId: string | null) => run(async () => {
    if (await revealSession(sessionId, spaceId)) await openAgentsTab(sessionId, { childId });
  });
  return <>
    {shown.map(({ id, title, state }) => (
      <button type="button" key={id} className="sb-subagent-row" aria-current={id === activeChild || undefined}
        aria-label={`${title} — ${STATE_LABEL[state]}`} data-tip="clipped"
        onClick={() => open(id)}>
        <span className="sb-subagent-title" data-tip-text>{title}</span>
        <span className="sb-subagent-status" data-state={state} aria-hidden="true">
          {state === "working" || state === "queued" ? <Spinner size={12} /> :
            state === "waiting" ? <span className="status-dot item-status" data-status="waiting_permission" /> :
            <Icon name={state === "held" ? "clock" : state === "done" ? "check" : state === "stopped" || state === "cancelled" ? "stop" : "alertCircle"} size={14} />}
        </span>
      </button>
    ))}
    {hidden > 0 && <button type="button" className="sb-more" onClick={() => open(null)}>Show all {listed.length} sub-agent{listed.length === 1 ? "" : "s"}</button>}
  </>;
}

/** A pin's one action under the pointer. The menu's Unpin, a click closer. */
export function UnpinButton({ item, onChanged }: { item: Item; onChanged: () => void }) {
  const updateItem = useApp((s) => s.updateItem);
  const run = useApp((s) => s.run);
  return (
    <button type="button" className="item-shelf" aria-label={`Unpin ${item.title}`} title="Unpin"
      onClick={() => run(async () => { await updateItem({ id: item.id, pinned: false }); onChanged(); })}>
      <Icon name="unpin" size={12} />
    </button>
  );
}

/**
 * A fan-out — several agents on one brief — as ONE row that unfolds to its sessions, so twenty
 * siblings do not bury the space. Its count is the number of child sessions. The marks and
 * accessible name say how they are doing.
 */
export function FanOutRowView({ row, where, nestSubagents, onChanged }: { row: FanOutRow; where?: string; nestSubagents?: boolean; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const name = `Fan-out: ${row.title}`;
  const needsYou = row.tally.waiting + row.tally.failed > 0;
  const said = [`${name} — ${row.sessions.length} sessions`, ...tallyWords(row.tally)].join(", ") + (where ? `, in ${where}` : "");
  return (
    <>
      <div className="item sb-row" data-actions="0">
        <button type="button" className="item-row" aria-expanded={open} aria-label={said} data-tip="clipped" onClick={() => setOpen((v) => !v)}>
          <span className="sb-lead sb-caret" data-open={open || undefined}><FanOutChevron /></span>
          <span className="item-title" data-tip-text>{name}</span>
          {where && <span className="item-where">{where}</span>}
          <span className="item-trail">
            <span className="item-count">{row.sessions.length}</span>
            {row.tally.running > 0 && <Spinner size={12} className="item-spinner" />}
            {needsYou && <span className="status-dot item-status" data-status="waiting_permission" />}
          </span>
        </button>
      </div>
      {open && (
        <div className="item-list sb-fanout-rows">
          {row.sessions.map((r) => <SessionRowView key={r.id} row={r} nestSubagents={nestSubagents} onChanged={onChanged} />)}
        </div>
      )}
    </>
  );
}
