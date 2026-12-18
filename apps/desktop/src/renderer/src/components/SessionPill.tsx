import { useApp } from "../state/store";
import { useTranscriptHold } from "../state/use-transcript-hold";
import { Spinner } from "./Spinner";
import { useElapsed } from "../panes/session/use-elapsed";
import { formatDuration } from "../panes/session/tool-group";

/**
 * The session while it is put away (`sessionHidden`): a pill at the side panel's foot with its title,
 * what it is doing and a Show button. The session keeps running behind it; the pill is how a person
 * sees that, and the way back.
 */
export function SessionPill() {
  const owner = useApp((s) => s.peekOwner());
  const item = useApp((s) => s.items.find((i) => i.id === owner) ?? null);
  const status = useApp((s) => (item ? s.sessionStatus[item.refId] : undefined));
  const since = useApp((s) => (item ? s.transcripts[item.refId]?.t.run?.startedAt ?? null : null));
  // Its pane is put away while the pill stands for it; the run's clock is read off its transcript.
  useTranscriptHold(item?.refId);
  const toggleSessionPane = useApp((s) => s.toggleSessionPane);
  const run = useApp((s) => s.run);
  const working = status === "running";
  const elapsed = useElapsed(since ?? 0, working && since !== null);
  const state = working ? `Working${since !== null ? ` · ${formatDuration(elapsed)}` : ""}`
    : status === "waiting_permission" ? "Needs you" : "Idle";
  return (
    <div className="sess-pill">
      {working && <Spinner size={12} />}
      <b>{item?.title ?? "Session"}</b>
      <span className="m">{state}</span>
      <button type="button" className="btn" onClick={() => run(() => toggleSessionPane())}>Show</button>
    </div>
  );
}
