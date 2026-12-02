import type { DelegationGroup, DelegationOutcome } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { Spinner } from "../../components/Spinner";
import { StateMark } from "../agents-tab/StateMark";
import { reportSummary, STATE_LABEL, type SubagentState } from "../agents-tab/subagent-state";
import type { SessionSubagent } from "./session-subagents";
import { formatDuration } from "./tool-group";
import { useElapsed } from "./use-elapsed";

const OUTCOME_STATE: Record<DelegationOutcome, SubagentState> = {
  done: "done", stopped: "stopped", interrupted: "cancelled", timeout: "timeout", failed: "failed", gone: "failed",
};

export function delegationGroupSize(group: DelegationGroup): string {
  const count = group.members.length;
  return `${count} sub-agent${count === 1 ? "" : "s"}`;
}

export function DelegationGroupCard({ group, subagents, onOpen, onRetry }: {
  group: DelegationGroup;
  subagents?: readonly SessionSubagent[];
  onOpen?: (childId: string) => void;
  onRetry?: () => void;
}) {
  const waiting = group.completedAt === null;
  const elapsed = useElapsed(group.startedAt, waiting);
  const settled = group.members.filter((member) => member.outcome !== null).length;
  return (
    <details className="delegation-group" data-group={group.id} open={waiting || undefined}>
      <summary className="delegation-group-head">
        {waiting ? <Spinner size={16} /> : <Icon name="checkCircle" size={16} className="delegation-group-done" />}
        <strong>{waiting ? `Waiting for ${delegationGroupSize(group)}` : `${delegationGroupSize(group)} finished`}</strong>
        <span className="delegation-group-time">
          {waiting && `${settled} of ${group.members.length} finished · `}
          <span aria-live="off">{formatDuration(waiting ? elapsed : group.elapsedMs)}</span>
        </span>
        {onRetry && (
          <span role="img" aria-label="Report delivery needs a retry" className="delegation-group-warning">
            <Icon name="alert" size={14} />
          </span>
        )}
        <Icon className="delegation-group-chevron" name="chevronDown" size={14} />
      </summary>
      <ul className="delegation-group-members">
        {group.members.map((member) => {
          const child = subagents?.find((agent) => agent.id === member.sessionId);
          const state = member.outcome ? OUTCOME_STATE[member.outcome] : child?.state ?? "working";
          const duration = child && waiting ? Math.max(0, (child.endedAt ?? group.startedAt + elapsed) - child.startedAt) : null;
          const summary = member.summary && reportSummary(member.summary);
          return (
            <li className="delegation-group-member" key={member.sessionId}>
              <span className="delegation-group-mark" data-state={state}><StateMark state={state} /></span>
              <div className="delegation-group-text">
                <div className="delegation-group-name">
                  <span data-tip="clipped"><span data-tip-text>{member.title}</span></span>
                  <span className="delegation-group-state">{member.outcome === "gone" ? "Unavailable" : STATE_LABEL[state]}</span>
                </div>
                {summary && <div className="delegation-group-report" data-selectable>{summary}</div>}
              </div>
              {duration !== null && <span className="delegation-group-time" aria-live="off">{formatDuration(duration)}</span>}
              {onOpen && member.outcome !== "gone" && (
                <button type="button" className="btn-quiet delegation-group-open" aria-label={`Open ${member.title}`}
                  onClick={() => onOpen(member.sessionId)}>
                  Open <Icon name="external" size={12} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {onRetry && <div className="delegation-group-retry">
        <span>Report delivery needs a retry</span>
        <button type="button" className="btn-quiet" onClick={onRetry}>Retry delivery</button>
      </div>}
    </details>
  );
}
