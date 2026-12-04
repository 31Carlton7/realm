import { AGENT_META, type AgentKind } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { Spinner } from "../../components/Spinner";
import { formatDuration } from "../session/tool-group";
import { STATE_LABEL, type SubagentState } from "./subagent-state";

/** The state's mark: the session dot where something is live, the transcript's own glyphs where it
 *  has ended — so the tab and the tool rows above it say "done" and "failed" with the same shapes. */
export function StateMark({ state }: { state: SubagentState }) {
  switch (state) {
    case "working": return <span className="status-dot" data-status="running" aria-hidden="true" />;
    case "waiting": return <span className="status-dot" data-status="waiting_permission" aria-hidden="true" />;
    case "queued": return <span className="status-dot" data-status="idle" aria-hidden="true" />;
    case "done": return <Icon name="check" size={12} />;
    case "failed": case "timeout": return <Icon name="errorCircle" size={12} />;
    case "stopped": case "cancelled": return <Icon name="stop" size={12} />;
  }
}

export function SubagentStatusPill({ state, elapsed }: { state: SubagentState; elapsed: number | null }) {
  return (
    <span className="subagent-status-pill" data-state={state}>
      {state === "working" ? <Spinner size={12} />
        : state === "failed" || state === "timeout" ? <Icon name="alertCircle" size={12} />
        : <StateMark state={state} />}
      {state === "working" ? "Running" : STATE_LABEL[state]}{elapsed !== null && ` · ${formatDuration(elapsed)}`}
    </span>
  );
}

export function SubagentModelMark({ kind, size = 14 }: { kind: AgentKind; size?: 12 | 14 | 16 }) {
  if (kind === "claude") {
    return (
      <svg className="subagent-model-mark" data-harness="claude" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <g stroke="var(--claude)" strokeWidth="2.6" strokeLinecap="round">
          <path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" />
        </g>
      </svg>
    );
  }
  return <Icon name={kind === "codex" ? "chatGpt" : AGENT_META[kind].icon} size={size} colored
    className={kind === "codex" ? "subagent-model-mark subagent-model-codex" : "subagent-model-mark"} />;
}
