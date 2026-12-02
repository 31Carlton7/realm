import type { DelegationGroup } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { StateMark } from "../agents-tab/StateMark";
import { OUTCOME_STATE, reportSummary, STATE_LABEL } from "../agents-tab/subagent-state";
import { formatDuration } from "./tool-group";

export function delegationGroupSize(group: DelegationGroup): string {
  const count = group.members.length;
  return `${count} sub-agent${count === 1 ? "" : "s"}`;
}

export function DelegationGroupCard({ group, onOpen, onRetry }: {
  group: DelegationGroup;
  onOpen?: (childId: string) => void;
  onRetry?: () => void;
}) {
  return (
    <details className="delegation-group" data-group={group.id}>
      <summary className="delegation-group-head">
        <Icon name="checkCircle" size={16} className="delegation-group-done" />
        <strong>{delegationGroupSize(group)} finished</strong>
        <span className="delegation-group-time">{formatDuration(group.elapsedMs)}</span>
        {onRetry && (
          <span role="img" aria-label="Report delivery needs a retry" className="delegation-group-warning">
            <Icon name="alert" size={14} />
          </span>
        )}
        <Icon className="delegation-group-chevron" name="chevronDown" size={14} />
      </summary>
      <ul className="delegation-group-members">
        {group.members.map((member) => {
          const state = member.outcome ? OUTCOME_STATE[member.outcome] : "working";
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
