import { Icon } from "@realm/ui";
import { useEffect, useMemo, useState } from "react";
import { AGENT_META, type AgentKind, type Space } from "@realm/contracts";
import { useApp } from "../../state/store";
import { SpaceIcon } from "../SpaceIcon";
import { Spinner } from "../Spinner";
import { nextRunningTick, runningFor, runningRows, spaceUsualAgent, type RunningRow } from "./model";
import { listedSessionsOf, useSidebarState, useSpaceTint } from "./use-sidebar-model";

/**
 * Running: what is at work right now, in every space of the profile — Needs you's sibling, under it.
 *
 * Needs you lists what waits on an answer and leaves working sessions to their spaces; with six spaces
 * that means a session at work in one you are not looking at is found only by going there. This is the
 * one place they are all seen. Drawn only while something works, as Needs you is.
 *
 * A row is the column's anatomy: the working mark where a session row keeps its glyph, the title, the
 * space it is in when that is not the one on screen, the agent only when it is not the space's usual
 * one, and how long the turn has run at the far end. A lead's working sub-agents are a count on its row
 * (`runningRows`). A click opens the session, as every row does; Stop under the pointer interrupts the
 * turn through the call the prompter's own Stop makes.
 */
export function Running() {
  const state = useSidebarState();
  const turnSince = useApp((s) => s.sessionTurnSince);
  const rows = useMemo(() => runningRows(state, turnSince), [state, turnSince]);
  const usual = useMemo(() => {
    if (rows.length === 0) return new Map<string, AgentKind | null>();
    const wanted = new Set(rows.map((r) => r.spaceId));
    const bySpace = new Map<string, ReturnType<typeof listedSessionsOf>>();
    for (const r of listedSessionsOf(state)) {
      if (!wanted.has(r.spaceId)) continue;
      const held = bySpace.get(r.spaceId);
      if (held) held.push(r); else bySpace.set(r.spaceId, [r]);
    }
    return new Map([...bySpace].map(([id, list]) => [id, spaceUsualAgent(list)]));
  }, [rows, state]);
  const now = useRunningClock(rows);
  if (rows.length === 0) return null;
  return (
    <section className="sb-running" aria-label="Running">
      <div className="group-label">Running<span className="sb-running-count" aria-hidden="true">{rows.length}</span></div>
      <div className="item-list">
        {rows.map((r) => (
          <RunningItem key={r.session.id} row={r} space={state.spaces.find((sp) => sp.id === r.spaceId)}
            onScreen={r.spaceId === state.activeSpaceId} usual={usual.get(r.spaceId) ?? null} now={now} />
        ))}
      </div>
    </section>
  );
}

/**
 * The clock the rows read, moved only when one of their labels would change (`nextRunningTick`): each
 * second while a turn is under a minute old, then each minute. A window nobody can see draws nothing,
 * so the clock stops while the document is hidden and reads the time afresh when it is shown.
 */
function useRunningClock(rows: readonly RunningRow[]): number {
  const [now, setNow] = useState(() => Date.now());
  const sinces = rows.map((r) => r.since).join(",");
  useEffect(() => {
    if (!sinces) return;
    const starts = sinces.split(",").map(Number);
    let timer: ReturnType<typeof setTimeout> | null = null;
    const arm = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (document.hidden) return;
      const at = Date.now();
      setNow(at);
      timer = setTimeout(arm, nextRunningTick(starts, at) + 5);
    };
    arm();
    document.addEventListener("visibilitychange", arm);
    return () => { if (timer) clearTimeout(timer); document.removeEventListener("visibilitychange", arm); };
  }, [sinces]);
  return now;
}

function RunningItem({ row, space, onScreen, usual, now }: { row: RunningRow; space: Space | undefined; onScreen: boolean; usual: AgentKind | null; now: number }) {
  const revealSession = useApp((s) => s.revealSession);
  const interruptSession = useApp((s) => s.interruptSession);
  const run = useApp((s) => s.run);
  const tint = useSpaceTint(space?.color);
  const kind = row.session.agentKind;
  const agent = usual && kind !== usual ? AGENT_META[kind] : null;
  const elapsed = runningFor(now - row.since);
  const agents = row.agentsWorking > 0 ? `${row.agentsWorking} sub-agent${row.agentsWorking === 1 ? "" : "s"} working` : "";
  // The space and the agent are in the name whether or not the row shows them: the row drops the space
  // on screen because the column's head says it, and the usual agent because every row would say it.
  const said = [`${row.title}${space ? ` in ${space.name}` : ""}`, agent ? `on ${agent.label}` : "", agents,
    // Minutes, not seconds: a name that changes every second is read out again every second.
    `${row.working ? "working" : "waiting on its sub-agents"} for ${now - row.since < 60_000 ? "under a minute" : elapsed}`].filter(Boolean).join(", ");
  return (
    <div className="item" data-actions={row.working ? 1 : 0} data-session={row.session.id}>
      <button type="button" className="item-row" aria-label={said} data-tip="clipped"
        onClick={() => run(() => revealSession(row.session.id, row.spaceId))}>
        <span className="sb-lead"><Spinner size={12} className="item-spinner" /></span>
        <span className="item-title" data-tip-text>{row.title}</span>
        {(agent || !onScreen) && (
          <span className="item-where sb-running-where">
            {agent && <span className="sb-running-agent" title={agent.label}><Icon name={agent.icon} size={12} /></span>}
            {!onScreen && space && (
              <>
                <span className="sb-running-space" style={tint ? { color: tint } : undefined}><SpaceIcon icon={space.icon || "folder"} size={12} /></span>
                <span className="sb-running-space-name">{space.name}</span>
              </>
            )}
          </span>
        )}
        <span className="item-trail">
          {row.agentsWorking > 0 && (
            <span className="item-tally" title={agents}><Icon name="team" size={14} /><span className="item-count">{row.agentsWorking}</span></span>
          )}
          <time className="item-age sb-running-time" title={`Working for ${elapsed}`}>{elapsed}</time>
        </span>
      </button>
      {row.working && (
        <span className="item-actions">
          <button type="button" className="item-act" aria-label={`Stop ${row.title}`} title="Stop this turn"
            onClick={() => run(() => interruptSession(row.session.id))}>
            <Icon name="stop" size={12} />
          </button>
        </span>
      )}
    </div>
  );
}
