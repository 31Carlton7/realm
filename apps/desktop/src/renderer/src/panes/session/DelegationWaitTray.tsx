import type { DelegationGroup } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useId, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { useDissolve } from "../../components/ScrollFades";
import { ms } from "../../components/edge-blur";
import { Spinner } from "../../components/Spinner";
import { prefersReducedMotion } from "../../reduced-motion";
import { latestDoing, type SessionActivity } from "../../state/session-activity";
import { useApp } from "../../state/store";
import { StateMark } from "../agents-tab/StateMark";
import { isLive, OUTCOME_STATE, placeInLine, reportSummary, STATE_LABEL, type SubagentState } from "../agents-tab/subagent-state";
import { delegationGroupSize } from "./DelegationGroupCard";
import { shownTakeaway } from "./delegation-takeaway";
import type { SessionSubagent } from "./session-subagents";
import { formatDuration } from "./tool-group";
import { useElapsed } from "./use-elapsed";

export type WaitMember = DelegationGroup["members"][number];

/** Where a member stands: its group's outcome once its run settled, else its session's live state. */
export function memberState(member: WaitMember, child: SessionSubagent | undefined): SubagentState {
  return member.outcome ? OUTCOME_STATE[member.outcome] : child?.state ?? "working";
}

/** Every open wait's members, each once: a sub-agent two waits share is one row. */
export function waitMembers(groups: readonly DelegationGroup[]): WaitMember[] {
  const seen = new Set<string>();
  return groups.flatMap((group) => group.members).filter((member) => {
    if (seen.has(member.sessionId)) return false;
    seen.add(member.sessionId);
    return true;
  });
}

/** What needs you, then what is working, then what is in line for the Mac, then what has ended, each in the order it was started. */
const RANK: Record<SubagentState, number> = { waiting: 0, working: 1, queued: 1, held: 2, done: 3, failed: 3, timeout: 3, stopped: 3, cancelled: 3 };

/** The rows' order: by `RANK`, keeping the waits' own order within a rank. A sorted copy. */
export function stackOrder<T>(members: readonly T[], stateOf: (member: T) => SubagentState): T[] {
  return members.map((member, i) => ({ member, i, rank: RANK[stateOf(member)] }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i).map(({ member }) => member);
}

/** A teammate's sub-agents are all titled `<handle> - <task>`; where every row shares that prefix it
 *  says nothing, and the task gets the width. A prefix only some rows carry stays. */
export function stripSharedPrefix(titles: readonly string[]): string[] {
  const prefix = /^(.+?) - /.exec(titles[0] ?? "")?.[0];
  if (!prefix || titles.some((title) => !title.startsWith(prefix) || title.length === prefix.length)) return [...titles];
  return titles.map((title) => title.slice(prefix.length));
}

export type PlainStep = { text: string; mono?: boolean; verb?: string };

/**
 * What a working sub-agent is doing, in words where there are words: the plan item it has under way,
 * else the call's own description of itself, else the last thing it said, and only then the command
 * itself, in mono, as the transcript's row shows it.
 */
export function plainStep(active: string | null | undefined, doing: SessionActivity | null, said: string | null): PlainStep | null {
  if (active) return { text: active };
  if (doing?.description) return { text: doing.description };
  if (doing?.icon === "bot") return { text: doing.text };
  if (said) return { text: said };
  if (!doing) return null;
  if (doing.fileAction) return { text: doing.text, mono: true, verb: doing.fileAction };
  return { text: doing.text, mono: doing.icon !== "lock" && doing.icon !== "errorCircle" };
}

/** The newest thing the agent said, kept while the row is up: a call after it replaces the activity,
 *  and the words are still the better account of what it is doing. */
function useLastSaid(doing: SessionActivity | null): string | null {
  const said = useRef<string | null>(null);
  if (doing?.icon === "bot") said.current = doing.text;
  return said.current;
}

function Mark({ state }: { state: SubagentState }) {
  switch (state) {
    case "working": case "queued": return <Spinner size={14} />;
    case "held": return <Icon name="clock" size={16} />;
    case "waiting": return <StateMark state="waiting" />;
    case "done": return <Icon name="check" size={16} />;
    case "failed": case "timeout": return <Icon name="alertCircle" size={16} />;
    case "stopped": case "cancelled": return <Icon name="stop" size={16} />;
  }
}

function AgentRow({ leadId, member, child, name, now, onOpen }: {
  leadId: string;
  member: WaitMember;
  child: SessionSubagent | undefined;
  name: string;
  now: number;
  onOpen?: (childId: string) => void;
}) {
  const live = useApp((s) => s.sessionActivity[member.sessionId]);
  const fetched = useApp((s) => s.subagents[leadId]?.find((agent) => agent.session.id === member.sessionId));
  const state = memberState(member, child);
  const doing = latestDoing(live, fetched?.activity ?? null);
  const said = useLastSaid(doing);
  const summary = member.summary ? reportSummary(member.summary) : "";
  const label = state === "working" || state === "queued" ? null : member.outcome === "gone" ? "Unavailable" : STATE_LABEL[state];
  const takeaway = member.takeaway || member.summary ? shownTakeaway(member, label) : "";
  const step: PlainStep | null =
    state === "held" ? (child?.place !== undefined ? { text: placeInLine(child.place) } : null)
    : state === "waiting" ? (doing?.icon === "lock" ? { text: doing.text } : plainStep(null, doing, said))
    : state === "done" ? (takeaway ? { text: takeaway } : null)
    : state === "failed" || state === "timeout" ? (fetched?.note ? { text: fetched.note }
      : doing?.icon === "errorCircle" ? { text: doing.text } : summary ? { text: summary } : null)
    : state === "stopped" || state === "cancelled" ? (fetched?.note ? { text: fetched.note } : null)
    : plainStep(null, doing, said);
  const words = step ? `${step.verb ? `${step.verb} ` : ""}${step.text}` : "";
  return (
    <li className="stack-agent" data-state={state} data-agent-id={member.sessionId}>
      <span className="stack-agent-mark" key={state}><Mark state={state} /></span>
      <span className="stack-agent-who" title={member.title}>{name}</span>
      <span className="stack-agent-step" title={[label, words].filter(Boolean).join(" · ")}>
        {label && <em>{label}</em>}
        {label && step && <span className="stack-agent-sep" aria-hidden="true"> · </span>}
        {step?.mono ? <>{step.verb && `${step.verb} `}<code>{step.text}</code></> : step?.text}
        {!label && !step && STATE_LABEL[state]}
      </span>
      <span className="stack-agent-time" aria-live="off">
        {child && state !== "held" && formatDuration(Math.max(0, (child.endedAt ?? now) - child.startedAt))}
      </span>
      {onOpen && member.outcome !== "gone" && (
        <button type="button" className="stack-agent-open" aria-label={`Open ${name}`}
          title="Open its session" onClick={() => onOpen(member.sessionId)}><Icon name="external" size={16} /></button>
      )}
    </li>
  );
}

/** From this many rows, the ended ones fold behind "Show N ended" so the live ones stay in view. */
export const ENDED_FOLD_AT = 6;

export type SettleMove = { id: string; glide: number } | { id: string; fade: true };

/** How the rows settle once a state reorders them: every row the change pushed to a new place glides
 *  there from where it stood, all together, and the row whose state changed leaves its old place at
 *  once and fades in at its new one, so no row travels across another. A row new to a list already
 *  drawn fades in too, after the rows it pushed down have cleared its slot; the list's first rows
 *  simply appear. Under Reduce motion it is a cut. */
export function settleMoves(before: ReadonlyMap<string, { top: number; state: string }>,
  after: ReadonlyMap<string, { top: number; state: string }>, reduced: boolean): SettleMove[] {
  if (reduced) return [];
  return [...after].flatMap(([id, now]): SettleMove[] => {
    const was = before.get(id);
    if (!was) return before.size > 0 ? [{ id, fade: true }] : [];
    if (was.top === now.top) return [];
    return was.state !== now.state ? [{ id, fade: true }] : [{ id, glide: was.top - now.top }];
  });
}

const token = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const GLIDE = "settle-glide";
const FADE = "settle-fade";

/** Where a row is drawn, against where it is laid out: the part of a glide still to run. */
const drawnOffset = (row: HTMLElement): number => {
  const y = getComputedStyle(row).translate.split(" ")[1];
  return y ? parseFloat(y) || 0 : 0;
};

/** Plays `settleMoves` on the list's rows. A glide cut short by another move starts again from where
 *  the row is drawn, and a fade waits until every glide still running has cleared the rows, a fade not
 *  yet begun included. */
function useSettleMoves(list: RefObject<HTMLElement | null>, order: string) {
  const placed = useRef(new Map<string, { top: number; state: string }>());
  useLayoutEffect(() => {
    const rows = list.current ? [...list.current.querySelectorAll<HTMLElement>("[data-agent-id]")] : [];
    const now = new Map(rows.map((row) => [row.dataset.agentId!, { top: row.offsetTop, state: row.dataset.state ?? "" }]));
    const moves = settleMoves(placed.current, now, prefersReducedMotion());
    placed.current = now;
    if (moves.length === 0) return;
    const rowOf = (id: string) => rows.find((r) => r.dataset.agentId === id && typeof r.animate === "function");
    const playing = (row: HTMLElement, id: string) => row.getAnimations?.().filter((a) => a.id === id) ?? [];
    const glides = (row: HTMLElement) => playing(row, GLIDE);
    for (const move of moves) {
      const row = rowOf(move.id);
      if (!row) continue;
      const from = "glide" in move ? move.glide + drawnOffset(row) : null;
      for (const old of glides(row)) old.cancel();
      if (from !== null) {
        row.animate([{ translate: `0 ${from}px` }, { translate: "0 0" }],
          { id: GLIDE, duration: ms(token("--dur-pop")), easing: token("--ease-out") });
      }
    }
    const clear = Math.max(0, ...rows.flatMap((row) => glides(row).map((a) =>
      Number(a.effect?.getComputedTiming().endTime ?? 0) - Number(a.currentTime ?? 0))));
    const unseen = rows.filter((row) => playing(row, FADE).some((a) => Number(a.currentTime ?? 0) < Number(a.effect?.getTiming().delay ?? 0)));
    for (const row of unseen) for (const old of playing(row, FADE)) old.cancel();
    const fading = new Set([...moves.flatMap((move) => ("fade" in move ? [rowOf(move.id)] : [])), ...unseen]);
    for (const row of fading) {
      // The row's own enter fade from the stylesheet would show it over the glides; this one replaces it.
      for (const css of row?.getAnimations?.() ?? []) if ("animationName" in css) css.cancel();
      row?.animate([{ opacity: 0 }, { opacity: 1 }],
        { id: FADE, duration: ms(token("--dur-menu")), delay: clear, easing: token("--ease-fade"), fill: "backwards" });
    }
  }, [list, order]);
}

/** A lead's sub-agents as one-line rows, ordered by what each needs from you. */
export function SubagentList({ leadId, members, subagents, now, onOpen, className = "stack-agents", listRef }: {
  leadId: string;
  members: readonly WaitMember[];
  subagents?: readonly SessionSubagent[];
  now: number;
  onOpen?: (childId: string) => void;
  className?: string;
  listRef?: RefObject<HTMLUListElement | null>;
}) {
  const [showEnded, setShowEnded] = useState(false);
  const own = useRef<HTMLUListElement>(null);
  const list = listRef ?? own;
  const childOf = (id: string) => subagents?.find((agent) => agent.id === id);
  const stateOf = (member: WaitMember) => memberState(member, childOf(member.sessionId));
  const ordered = stackOrder(members, stateOf);
  const names = new Map(stripSharedPrefix(ordered.map((member) => member.title)).map((name, i) => [ordered[i]!.sessionId, name]));
  const ended = ordered.filter((member) => !isLive(stateOf(member)));
  const fold = !showEnded && ordered.length >= ENDED_FOLD_AT && ended.length > 0 && ended.length < ordered.length;
  const shown = fold ? ordered.filter((member) => isLive(stateOf(member))) : ordered;
  useSettleMoves(list, shown.map((member) => `${member.sessionId}:${stateOf(member)}`).join(" "));
  return (
    <>
      <ul ref={list} className={className}>
        {shown.map((member) => (
          <AgentRow key={member.sessionId} leadId={leadId} member={member} child={childOf(member.sessionId)}
            name={names.get(member.sessionId) ?? member.title} now={now} onOpen={onOpen} />
        ))}
      </ul>
      {fold && (
        <button type="button" className="stack-show-ended" onClick={() => setShowEnded(true)}>
          Show {ended.length} ended<Icon name="chevronDown" size={12} />
        </button>
      )}
    </>
  );
}

/** A wait in the transcript, where a peek has no prompter to stack it over: its head and its rows. */
export function DelegationWaitTray({ leadId, group, subagents, onOpen, enter }: {
  enter?: boolean;
  leadId: string;
  group: DelegationGroup;
  subagents?: readonly SessionSubagent[];
  onOpen?: (childId: string) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  const membersId = useId();
  const list = useRef<HTMLUListElement>(null);
  useDissolve(list);
  const elapsed = useElapsed(group.startedAt, true);
  const done = group.members.filter((member) => member.outcome === "done").length;
  const size = delegationGroupSize(group.members.length);
  // A narrow pane drops "Waiting on" from the screen; the name keeps the sentence, and the tooltip does while the title is cut short.
  return (
    <section className="delegation-wait" data-enter={enter || undefined} aria-label={`Waiting on ${size}`} data-expanded={expanded || undefined}>
      <div className="delegation-wait-head">
        <Spinner size={12} />
        <strong data-tip="clipped"><span className="delegation-wait-name" data-tip-text><span className="delegation-wait-lead">Waiting on </span>{size}</span></strong>
        <span className="delegation-wait-meta">
          {done} of {group.members.length} done
          <span className="delegation-wait-elapsed" aria-live="off"> · {formatDuration(elapsed)}</span>
        </span>
        <span className="delegation-wait-end">
          <button type="button" className="delegation-wait-button" aria-expanded={expanded}
            aria-controls={membersId} aria-label={expanded ? "Collapse to a pill" : "Expand sub-agents"}
            title={expanded ? "Collapse to a pill" : "Expand sub-agents"} onClick={() => setExpanded(!expanded)}>
            <Icon name={expanded ? "chevronDown" : "chevronUp"} size={16} />
          </button>
        </span>
      </div>
      <div id={membersId} hidden={!expanded}>
        {expanded && <SubagentList leadId={leadId} members={group.members} subagents={subagents} now={group.startedAt + elapsed}
          onOpen={onOpen} className="stack-agents delegation-wait-members" listRef={list} />}
      </div>
    </section>
  );
}

export function DelegationWaitInline({ group, enter }: { group: DelegationGroup; enter?: boolean }) {
  const elapsed = useElapsed(group.startedAt, true);
  const pending = group.members.filter((member) => member.outcome === null).length;
  return (
    <div className="delegation-transcript-note delegation-wait-inline" data-enter={enter || undefined}>
      <Spinner size={12} />
      Waiting on {delegationGroupSize(pending)} · {formatDuration(elapsed)}
    </div>
  );
}
