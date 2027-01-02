import type { DelegationGroup, DelegationReport } from "@realm/contracts";
import { Icon, type IconName } from "@realm/ui";
import { memo, useRef, useState, type ReactNode } from "react";
import { FileMark } from "../../components/file-icon";
import { useCardStates } from "../../components/file-card/use-file-card";
import { usePrLive } from "../code-review/pr-live";
import { OUTCOME_STATE, STATE_LABEL } from "../agents-tab/subagent-state";
import { memberVerdict, shownTakeaway } from "./delegation-takeaway";
import { Markdown } from "./Markdown";
import { formatDuration } from "./tool-group";

export function delegationGroupSize(count: number): string {
  return `${count} sub-agent${count === 1 ? "" : "s"}`;
}

type Member = DelegationGroup["members"][number];

export type GroupCardActions = {
  onOpen?: (childId: string) => void;
  onReply?: (childId: string) => void;
  /** Ask the lead to start a failed sub-agent again. */
  onRetryMember?: (title: string) => void;
  /** The member's whole report, fetched when someone reads or copies it. */
  loadReport?: (groupId: string, childId: string) => Promise<DelegationReport | null>;
  onFile?: (path: string, at: HTMLElement) => void;
};

const MARK: Partial<Record<string, IconName>> = { done: "checkCircle", failed: "alert", timeout: "alert", stopped: "stop", cancelled: "stop" };

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

function kb(size: number | undefined): string | null {
  return size === undefined ? null : size < 1024 ? `${size} B` : `${Math.round(size / 1024)} KB`;
}

function Outputs({ member, small, onFile }: { member: Member; small: boolean; onFile?: GroupCardActions["onFile"] }) {
  const files = member.files ?? [];
  const { size } = useCardStates(small ? [] : files, false);
  const { live } = usePrLive(small ? null : member.pr ?? null, `delegation:${member.sessionId}`);
  if (!files.length && !member.pr) return null;
  return (
    <span className="delegation-group-outs">
      {files.map((path) => (
        <button key={path} type="button" className="delegation-group-out" title={`${nameOf(path)} · opens on the right`}
          aria-label={`Open ${nameOf(path)}`} onClick={(e) => onFile?.(path, e.currentTarget)}>
          <FileMark path={path} size={16} />
          <span className="delegation-group-out-name">{nameOf(path)}</span>
          {!small && kb(size(path)) && <span className="delegation-group-out-meta">{kb(size(path))}</span>}
        </button>
      ))}
      {member.pr && (
        <a className="delegation-group-out" data-pr href={`https://github.com/${member.pr.owner}/${member.pr.repo}/pull/${member.pr.number}`}
          target="_blank" rel="noreferrer" title={live?.title ?? `Pull request #${member.pr.number}`}>
          <Icon name="pull-request" size={16} className="delegation-group-out-pr" />
          <span className="delegation-group-out-name">#{member.pr.number}{!small && live?.title ? ` ${live.title}` : ""}</span>
        </a>
      )}
    </span>
  );
}

function MemberRow({ groupId, member, many, actions }: { groupId: string; member: Member; many: boolean; actions: GroupCardActions }) {
  const state = member.outcome ? OUTCOME_STATE[member.outcome] : "working";
  const gone = member.outcome === "gone";
  const failed = !gone && (state === "failed" || state === "timeout");
  const verdict = memberVerdict(member);
  const label = gone ? "Unavailable" : state === "done" ? verdict : STATE_LABEL[state];
  const takeaway = shownTakeaway(member, label);
  const [report, setReport] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const scrollAt = useRef<{ el: HTMLElement; top: number } | null>(null);
  const row = useRef<HTMLDivElement>(null);
  // The actions are laid over the line, so the line is clipped under however wide they are.
  const fitActions = () => {
    const acts = row.current?.querySelector<HTMLElement>(":scope > .delegation-group-acts");
    if (acts) row.current!.style.setProperty("--acts-w", `${acts.offsetWidth}px`);
  };
  const canRead = state === "done" && !!actions.loadReport;
  // A report the server cannot hand back (the agent was deleted, the connection dropped) still opens as the stored summary.
  const fullReport = async () => report ?? (await actions.loadReport?.(groupId, member.sessionId).catch(() => null))?.text ?? member.summary ?? "";
  const copy = async () => { void navigator.clipboard.writeText(await fullReport()); };
  const toggle = async () => {
    const scroller = row.current?.closest<HTMLElement>(".transcript") ?? null;
    if (open) {
      setOpen(false);
      const at = scrollAt.current;
      // Folding puts the transcript back where it stood when the report was opened.
      if (at) requestAnimationFrame(() => { at.el.scrollTop = at.top; });
      return;
    }
    scrollAt.current = scroller ? { el: scroller, top: scroller.scrollTop } : null;
    setReport(await fullReport());
    setOpen(true);
  };
  const quiet = (name: string, icon: IconName, onClick: () => void): ReactNode => (
    <button type="button" className="delegation-group-icon" aria-label={name} title={name} onClick={onClick}><Icon name={icon} size={14} /></button>
  );
  const reply = actions.onReply && !gone ? quiet("Reply to this agent", "undo", () => actions.onReply!(member.sessionId)) : null;
  const copyButton = canRead ? quiet("Copy report", "copy", () => void copy()) : null;
  const openButton = actions.onOpen && !gone ? quiet(`Open ${member.title} on the right`, "panelRight", () => actions.onOpen!(member.sessionId)) : null;
  return (
    <div role="listitem" ref={row} className="delegation-group-member" data-state={state} data-open={open || undefined}
      onPointerEnter={fitActions} onFocus={fitActions}>
      <div className="delegation-group-line">
        <span className="delegation-group-mark" data-state={state}><Icon name={MARK[state] ?? "checkCircle"} size={16} /></span>
        <span className="delegation-group-name" data-tip="clipped"><span data-tip-text>{member.title}</span></span>
        {many ? <Outputs member={member} small onFile={actions.onFile} /> : state === "done" && <span className="delegation-group-time">· finished</span>}
        <span className="delegation-group-gap" />
        {member.elapsedMs != null && <span className="delegation-group-time" data-elapsed>{formatDuration(member.elapsedMs)}</span>}
      </div>
      {(label || takeaway) && (
        <div className="delegation-group-takeaway" data-selectable>
          {label && <em className="delegation-group-state" data-state={verdict?.endsWith(" to fix") ? "warning" : state}>{label}</em>}
          {label && takeaway && " · "}
          {takeaway}
        </div>
      )}
      {!many && <Outputs member={member} small={false} onFile={actions.onFile} />}
      <div className="delegation-group-acts">
        {failed && actions.onRetryMember && (
          <button type="button" className="delegation-group-act" onClick={() => actions.onRetryMember!(member.title)}>Retry</button>
        )}
        {reply}{copyButton}
        {canRead && (
          <button type="button" className="delegation-group-act" aria-expanded={open} onClick={() => void toggle()}>
            Read<Icon name="chevronRight" size={14} className="delegation-group-chev" />
          </button>
        )}
        {openButton}
      </div>
      <div className="delegation-group-fold">
        <div>
          {open && report !== null && (
            <div className="delegation-group-drawer">
              <Markdown text={report} className="delegation-group-report" />
              <div className="delegation-group-bar">
                {actions.onReply && <button type="button" className="delegation-group-act" onClick={() => actions.onReply!(member.sessionId)}><Icon name="undo" size={14} />Reply</button>}
                <button type="button" className="delegation-group-act" onClick={() => void copy()}><Icon name="copy" size={14} />Copy report</button>
                {actions.onOpen && <button type="button" className="delegation-group-act" onClick={() => actions.onOpen!(member.sessionId)}><Icon name="panelRight" size={14} />Open on the right</button>}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/** Memoized: a teammate's chat holds many of these, and none of them changes while the log below it grows. */
export const DelegationGroupCard = memo(function DelegationGroupCard({ group, onRetry, enter, ...actions }: GroupCardActions & {
  enter?: boolean;
  group: DelegationGroup;
  onRetry?: (groupId: string) => void;
}) {
  const many = group.members.length > 1;
  return (
    <section className="delegation-group" data-enter={enter || undefined} data-many={many || undefined} data-group={group.id} aria-label="Sub-agent reports">
      {many && (
        <div className="delegation-group-head">
          <strong>{delegationGroupSize(group.members.length)} finished</strong>
          <span className="delegation-group-time">{formatDuration(group.elapsedMs)}</span>
        </div>
      )}
      <div role="list" className="delegation-group-members">
        {group.members.map((member) => <MemberRow key={member.sessionId} groupId={group.id} member={member} many={many} actions={actions} />)}
      </div>
      {onRetry && <div className="delegation-group-retry">
        <span>Report delivery needs a retry</span>
        <button type="button" className="delegation-group-act" onClick={() => onRetry(group.id)}>Retry delivery</button>
      </div>}
    </section>
  );
});
