import { AGENT_META, type AgentKind } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { Spinner } from "../../components/Spinner";
import { formatDuration } from "../session/tool-group";
import { placeInLine, STATE_LABEL, type SubagentState } from "./subagent-state";

/** The state's mark: the session dot where something is live, the transcript's own glyphs where it
 *  has ended — so the tab and the tool rows above it say "done" and "failed" with the same shapes. */
export function StateMark({ state }: { state: SubagentState }) {
  switch (state) {
    case "working": return <span className="status-dot" data-status="running" aria-hidden="true" />;
    case "waiting": return <span className="status-dot" data-status="waiting_permission" aria-hidden="true" />;
    case "queued": return <span className="status-dot" data-status="idle" aria-hidden="true" />;
    case "held": return <Icon name="clock" size={12} />;
    case "done": return <Icon name="check" size={12} />;
    case "failed": case "timeout": return <Icon name="errorCircle" size={12} />;
    case "stopped": case "cancelled": return <Icon name="stop" size={12} />;
  }
}

export function SubagentStatusPill({ state, elapsed, place }: { state: SubagentState; elapsed: number | null; place?: number }) {
  return (
    <span className="subagent-status-pill" data-state={state}>
      {state === "working" ? <Spinner size={12} />
        : state === "failed" || state === "timeout" ? <Icon name="alertCircle" size={12} />
        : <StateMark state={state} />}
      {state === "working" ? "Running" : STATE_LABEL[state]}
      {state === "held" ? place !== undefined && ` · ${placeInLine(place)}`
        : elapsed !== null && <span className="subagent-status-elapsed">{` · ${formatDuration(elapsed)}`}</span>}
    </span>
  );
}

export function SubagentModelMark({ kind, size = 14 }: { kind: AgentKind; size?: 12 | 14 | 16 }) {
  return <Icon name={kind === "codex" ? "chatGpt" : AGENT_META[kind].icon} size={size} colored
    className={kind === "codex" ? "subagent-model-mark subagent-model-codex" : "subagent-model-mark"} />;
}
