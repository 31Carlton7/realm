import type { DelegationGroup } from "@realm/contracts";
import { Icon } from "@realm/ui";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { memo } from "react";
import { OUTCOME_STATE, STATE_LABEL } from "../agents-tab/subagent-state";
import { DelegationRoleGlyph } from "./DelegationRoleGlyph";
import { formatDuration } from "./tool-group";

export function delegationGroupSize(count: number): string {
  return `${count} sub-agent${count === 1 ? "" : "s"}`;
}

// Authors can put a verdict on its own line without changing the run's execution status.
const REPORT_VERDICT = /^\*\*(Passed|Done|[1-9][0-9]* to fix)\*\*[ \t]*\r?\n+/;

/** Memoized: a teammate's chat holds many of these, each rendering its reports' Markdown, and none of
 *  them changes while the log below it grows. */
export const DelegationGroupCard = memo(function DelegationGroupCard({ group, onOpen, onRetry }: {
  group: DelegationGroup;
  onOpen?: (childId: string) => void;
  onRetry?: (groupId: string) => void;
}) {
  return (
    <section className="delegation-group" data-group={group.id} aria-label="Sub-agent reports">
      <div className="delegation-group-head">
        <Icon name="checkCircle" size={16} className="delegation-group-done" />
        <strong>{delegationGroupSize(group.members.length)} finished</strong>
        <span className="delegation-group-time">{formatDuration(group.elapsedMs)}</span>
      </div>
      <ul className="delegation-group-members">
        {group.members.map((member) => {
          const state = member.outcome ? OUTCOME_STATE[member.outcome] : "working";
          const verdict = state === "done" && member.summary ? member.summary.match(REPORT_VERDICT) : null;
          const summary = verdict ? member.summary?.slice(verdict[0].length) : member.summary;
          const label = verdict?.[1] ?? (member.outcome === "gone" ? "Unavailable" : STATE_LABEL[state]);
          return (
            <li className="delegation-group-member" key={member.sessionId}>
              <DelegationRoleGlyph title={member.title} />
              <div className="delegation-group-text">
                <div className="delegation-group-name">
                  <span data-tip="clipped"><span data-tip-text>{member.title}</span></span>
                  <span className="delegation-group-state" data-state={label.endsWith(" to fix") ? "warning" : state}>{label}</span>
                </div>
                {summary && <div className="delegation-group-report" data-selectable dangerouslySetInnerHTML={{
                  __html: DOMPurify.sanitize(marked.parseInline(summary, { async: false }), { ALLOWED_TAGS: ["strong", "code"], ALLOWED_ATTR: [] }),
                }} />}
              </div>
              {onOpen && member.outcome !== "gone" && (
                <div className="delegation-group-end">
                  <button type="button" className="delegation-group-open" aria-label={`Open ${member.title}`}
                    onClick={() => onOpen(member.sessionId)}>
                    Open <Icon name="external" size={14} />
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {onRetry && <div className="delegation-group-retry">
        <span>Report delivery needs a retry</span>
        <button type="button" className="btn-quiet" onClick={() => onRetry(group.id)}>Retry delivery</button>
      </div>}
    </section>
  );
});
