import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { PERMISSION_MODES, sessionModeOf, type Session, type SessionStatus } from "@realm/contracts";
import { useApp } from "../../state/store";
import { sessionModelLabel } from "../agents-tab/subagent-state";

/** The prompt grows with what is typed up to this many lines, then scrolls. */
const MAX_LINES = 8;
const MODE_WORDS = { build: "Build", plan: "Plan", ask: "Ask mode", goal: "Goal" } as const;

/**
 * Terminal view's prompter: one `>` line with a quiet line under it saying what the next send runs on
 * and the keys that act on it. Compact (mockup A) draws the line between two rules, the width of the
 * transcript; Raised (mockup B) sets it on the prompter's lifted surface at the prompter's width,
 * centred (`terminalPrompter`, Settings ▸ Appearance). It writes the same draft the Composer does and sends through the same path, so
 * switching views keeps what was typed.
 */
export function TerminalPrompter({ session, status, placeholder, onSend, onStop }: {
  session: Session; status: SessionStatus; placeholder?: string;
  onSend: (text: string) => void; onStop: () => void;
}) {
  const id = session.id;
  const draft = useApp((s) => s.drafts[id] ?? "");
  const setDraft = useApp((s) => s.setDraft);
  const probe = useApp((s) => s.agentProbe);
  const style = useApp((s) => s.terminalPrompter);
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
    if (e.key === "Enter" && !e.shiftKey) {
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

  const permission = PERMISSION_MODES.find((m) => m.id === session.permissionMode)?.label;
  const mode = sessionModeOf(session.permissionMode);
  return (
    <div className="terminal-prompter" data-style={style}>
      <label className="tp-input">
        <span className="g" aria-hidden="true">&gt;</span>
        <textarea ref={field} rows={1} value={draft} placeholder={placeholder ?? "Ask, or type / for commands"} aria-label="Message"
          spellCheck={false} onChange={(e) => setDraft(id, e.target.value)} onKeyDown={onKeyDown} />
      </label>
      <div className="tp-status">
        <span>{sessionModelLabel(session.agentKind, session.model, probe)}</span>
        {session.effort && <span className="q">{session.effort}</span>}
        <span className="sep">·</span><span>{MODE_WORDS[mode]}</span>
        {mode === "build" && permission && <><span className="sep">·</span><span className="q">{permission}</span></>}
        <span className="spacer" />
        <span className="q">{running ? "esc to stop" : "⏎ to send · ⇧⏎ for a new line"}</span>
      </div>
    </div>
  );
}
