import type { DelegationGroup } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useId, useRef, useState } from "react";
import { useDissolve } from "../../components/ScrollFades";
import { Spinner } from "../../components/Spinner";
import { latestDoing } from "../../state/session-activity";
import { useApp } from "../../state/store";
import { StateMark } from "../agents-tab/StateMark";
import { OUTCOME_STATE, reportSummary, STATE_LABEL } from "../agents-tab/subagent-state";
import { DelegationRoleGlyph } from "./DelegationRoleGlyph";
import { delegationGroupSize } from "./DelegationGroupCard";
import type { SessionSubagent } from "./session-subagents";
import { formatDuration } from "./tool-group";
import { useElapsed } from "./use-elapsed";

function WaitRow({ leadId, member, child, now, onOpen }: {
  leadId: string;
  member: DelegationGroup["members"][number];
  child: SessionSubagent | undefined;
  now: number;
  onOpen?: (childId: string) => void;
}) {
  const live = useApp((s) => s.sessionActivity[member.sessionId]);
  const fetched = useApp((s) => s.subagents[leadId]?.find((agent) => agent.session.id === member.sessionId));
  const liveProgress = useApp((s) => s.sessionPlanProgress[member.sessionId]);
  const state = member.outcome ? OUTCOME_STATE[member.outcome] : child?.state ?? "working";
  const status = member.outcome === "gone" ? "Unavailable" : STATE_LABEL[state];
  const doing = state === "working" ? latestDoing(live, fetched?.activity ?? null) : null;
  const summary = member.summary ? reportSummary(member.summary) : "";
  const fileAction = !summary ? doing?.fileAction : undefined;
  const step = summary || doing?.text || status;
  const progress = liveProgress && (!fetched?.progress || liveProgress.seq > fetched.progress.seq)
    ? liveProgress : fetched?.progress;
  const checklist = progress?.total ? progress : undefined;
  const running = state === "working";

  return (
    <li className="delegation-wait-row" data-state={state}>
      <span className="delegation-wait-who">
        <DelegationRoleGlyph title={member.title} />
        <span className="delegation-wait-clip" title={member.title}>{member.title}</span>
      </span>
      <span className="delegation-wait-step">
        {member.outcome && member.outcome !== "gone" && (state === "done" ? <Icon name="check" size={14} /> : <StateMark state={state} />)}
        {step !== status && <span className="sr-only">{status}. </span>}
        {fileAction ? (
          <span className="delegation-wait-file" title={`${fileAction} ${step}`}>
            {fileAction} <code className="delegation-wait-clip">{step}</code>
          </span>
        ) : <span className="delegation-wait-clip" title={step}>{step}</span>}
      </span>
      {running ? (
        <span className="delegation-wait-track" role="progressbar" aria-label={member.title}
          aria-valuenow={checklist?.done} aria-valuemax={checklist?.total}>
          {checklist
            ? <i style={{ width: `${Math.floor(checklist.done * 100 / checklist.total)}%` }} />
            : <i className="delegation-wait-indeterminate" />}
        </span>
      ) : <span className="delegation-wait-track" aria-hidden="true">{state === "done" && <i />}</span>}
      <span className="delegation-wait-time" aria-live="off">
        {child && formatDuration(Math.max(0, (child.endedAt ?? now) - child.startedAt))}
      </span>
      {onOpen && member.outcome !== "gone" && (
        <button type="button" className="delegation-wait-button delegation-wait-open" aria-label={`Open ${member.title}`}
          title="Open its session" onClick={() => onOpen(member.sessionId)}><Icon name="external" size={16} /></button>
      )}
    </li>
  );
}

export function DelegationWaitTray({ leadId, group, subagents, onOpen, inline = false }: {
  leadId: string;
  group: DelegationGroup;
  subagents?: readonly SessionSubagent[];
  onOpen?: (childId: string) => void;
  inline?: boolean;
}) {
  const [expanded, setExpanded] = useState(!inline);
  const headingId = useId();
  const membersId = useId();
  const list = useRef<HTMLUListElement>(null);
  useDissolve(list);
  const elapsed = useElapsed(group.startedAt, true);
  const done = group.members.filter((member) => member.outcome === "done").length;
  const members = (
    <ul ref={list} className="delegation-wait-members" id={membersId} hidden={!expanded}>
      {expanded && group.members.map((member) => (
        <WaitRow key={member.sessionId} leadId={leadId} member={member}
          child={subagents?.find((agent) => agent.id === member.sessionId)} now={group.startedAt + elapsed} onOpen={onOpen} />
      ))}
    </ul>
  );
  if (inline) {
    return (
      <details className="delegation-wait-inline" onToggle={(event) => setExpanded(event.currentTarget.open)}>
        <summary className="delegation-transcript-note">
          <Spinner size={12} />
          Waiting on {delegationGroupSize(group.members.filter((member) => !member.outcome).length)}
          <span aria-live="off">· {formatDuration(elapsed)}</span>
        </summary>
        {members}
      </details>
    );
  }
  return (
    <section className="delegation-wait" aria-labelledby={headingId} data-expanded={expanded || undefined}>
      <div className="delegation-wait-head">
        <Spinner size={12} />
        <strong id={headingId}>Waiting on {delegationGroupSize(group.members.length)}</strong>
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
      {members}
    </section>
  );
}
