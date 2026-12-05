import { useEffect, useState } from "react";
import { AGENT_META, type AgentKind } from "@realm/contracts";
import { useApp } from "../../state/store";
import { getTerminalHub } from "../terminal-hub";
import { TerminalView } from "../TerminalPane";

/**
 * Native terminal: the session shown in its agent's own TUI instead of Realm's transcript and prompter.
 *
 * The TUI starts when this pane first shows it, never ahead of that — a session in Native terminal that
 * nobody opens runs no process. It keeps running while the pane is hidden, and ends when the session
 * goes to Chat view or Terminal view (the ••• menu, or the default in Settings ▸ Appearance).
 */
export function SessionTui({ sessionId, agentKind, title, visible }: { sessionId: string; agentKind: AgentKind; title: string; visible: boolean }) {
  const tui = useApp((s) => s.sessionTui[sessionId]);
  const openSessionTui = useApp((s) => s.openSessionTui);
  const setSessionView = useApp((s) => s.setSessionView);
  const run = useApp((s) => s.run);
  const terminalId = tui && "terminalId" in tui ? tui.terminalId : null;
  const ended = useEnded(terminalId);

  useEffect(() => {
    if (!tui) void openSessionTui(sessionId);
  }, [tui, sessionId, openSessionTui]);

  const label = AGENT_META[agentKind].label;
  const toChat = () => run(() => setSessionView(sessionId, "chat"));
  return (
    <div className="session-pane session-tui" data-visible={visible || undefined}>
      {terminalId && <TerminalView terminalId={terminalId} title={title} visible={visible} />}
      {tui && "error" in tui && (
        <div className="session-tui-note" role="status">
          <p>{tui.error}</p>
          <button type="button" className="btn" onClick={toChat}>Back to Chat view</button>
        </div>
      )}
      {ended && (
        <div className="session-tui-bar" role="status">
          <span>{label} ended.</span>
          <button type="button" className="btn" onClick={() => run(() => openSessionTui(sessionId))}>Start again</button>
          <button type="button" className="btn" onClick={toChat}>Chat view</button>
        </div>
      )}
    </div>
  );
}

/** Whether the TUI's process has gone — someone typed `/exit`, or it crashed. */
function useEnded(terminalId: string | null): boolean {
  const [ended, setEnded] = useState(false);
  useEffect(() => {
    if (!terminalId) return;
    const hub = getTerminalHub();
    const read = () => setEnded(hub.stateWord(terminalId) === "Not running");
    read();
    return hub.onStateChange((id) => { if (id === terminalId) read(); });
  }, [terminalId]);
  return ended;
}
