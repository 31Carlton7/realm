import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { PERMISSION_MODES, sessionModeOf, type Session, type SessionStatus, type TerminalPrompterStyle } from "@realm/contracts";
import { useApp, type PermissionDecision } from "../../state/store";
import { inlineDecisionFor } from "./TerminalPermission";
import type { PendingPermission } from "./transcript-model";
import { sessionModelLabel } from "../agents-tab/subagent-state";

/** The prompt grows with what is typed up to this many lines, then scrolls. */
const MAX_LINES = 8;
const MODE_WORDS = { build: "Build", plan: "Plan", ask: "Ask mode", goal: "Goal" } as const;

/**
 * Terminal view's prompter: one `>` line with a quiet line under it saying what the next send runs on
 * and the keys that act on it. Compact (mockup A) draws the line between two rules across the pane;
 * raised (mockup B) puts it on the prompter's own surface at its usual width, centred. It writes the
 * same draft the Composer does and sends through the same path, so switching views keeps what was
 * typed.
 *
 * While a permission is printed inline and nothing is typed, y, a and n answer it, as they would in
 * a terminal agent. Once there is a draft those keys are just letters.
 */
export function TerminalPrompter({ session, status, placeholder, layout = "compact", permission, onDecide, onSend, onStop }: {
  session: Session; status: SessionStatus; placeholder?: string; layout?: TerminalPrompterStyle;
  /** The oldest request waiting on an answer, which the keys answer. */
  permission?: PendingPermission; onDecide?: (requestId: string, d: PermissionDecision) => void;
  onSend: (text: string) => void; onStop: () => void;
}) {
  const id = session.id;
  const draft = useApp((s) => s.drafts[id] ?? "");
  const setDraft = useApp((s) => s.setDraft);
  const probe = useApp((s) => s.agentProbe);
  const field = useRef<HTMLTextAreaElement>(null);
  const running = status === "running" || status === "waiting_permission";

  // Grows a line at a time with the draft, up to MAX_LINES, then scrolls inside itself.
  useLayoutEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    const line = parseFloat(getComputedStyle(el).lineHeight) || 20;
    el.style.height = `${Math.min(el.scrollHeight, line * MAX_LINES)}px`;
  }, [draft]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    const answer = permission && !draft && !e.metaKey && !e.ctrlKey && !e.altKey ? inlineDecisionFor(permission, e.key) : null;
    if (answer && permission && onDecide) {
      e.preventDefault();
      onDecide(permission.requestId, answer);
    } else if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const text = draft.trim();
      if (!text) return;
      onSend(text);
      setDraft(id, "");
    } else if (e.key === "Escape" && running) {
      e.preventDefault();
      onStop();
    }
  };

  const access = PERMISSION_MODES.find((m) => m.id === session.permissionMode)?.label;
  const mode = sessionModeOf(session.permissionMode);
  const asking = permission ? inlineDecisionFor(permission, "y") !== null : false;
  return (
    <div className="terminal-prompter" data-layout={layout}>
      <label className="tp-input">
        <span className="g" aria-hidden="true">&gt;</span>
        <textarea ref={field} rows={1} value={draft} placeholder={placeholder ?? "Ask, or type / for commands"} aria-label="Message"
          spellCheck={false} onChange={(e) => setDraft(id, e.target.value)} onKeyDown={onKeyDown} />
      </label>
      <div className="tp-status">
        <span>{sessionModelLabel(session.agentKind, session.model, probe)}</span>
        {session.effort && <span className="q">{session.effort}</span>}
        <span className="sep">·</span><span>{MODE_WORDS[mode]}</span>
        {mode === "build" && access && <><span className="sep">·</span><span className="q">{access}</span></>}
        <span className="spacer" />
        <span className="q">{asking && !draft ? "y to allow · n to deny" : running ? "esc to stop" : "⏎ to send · ⇧⏎ for a new line"}</span>
      </div>
    </div>
  );
}
