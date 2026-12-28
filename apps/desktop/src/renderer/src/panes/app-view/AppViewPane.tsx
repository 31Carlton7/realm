import { parseAgentViewTabRef, type AgentViewPlace } from "@realm/contracts";
import { useEffect, useState } from "react";
import { rpc } from "../../rpc/client";
import type { PaneProps } from "../registry";
import { AgentView } from "./AgentView";
import { AppView } from "./AppView";

/** A view as a tab of its session's side pane: an MCP server's, the same view as under the tool call
 *  given the whole pane, or one the agent wrote, read from what Realm kept of it. */
export function AppViewPane({ item }: PaneProps) {
  const place = parseAgentViewTabRef(item.refId);
  return (
    <div className="app-view-pane">
      {place ? <AgentViewTab key={item.refId} place={place} /> : <AppView viewId={item.refId} mode="tab" />}
    </div>
  );
}

type Kept = { kind: "loading" } | { kind: "ready"; title: string; source: string } | { kind: "gone"; reason: string };

/** The source comes from Realm's own row, not the message, so the tab draws after a restart, and for
 *  a reply that is not on screen. */
function AgentViewTab({ place }: { place: AgentViewPlace }) {
  const [kept, setKept] = useState<Kept>({ kind: "loading" });
  useEffect(() => {
    let cancelled = false;
    rpc().call("agentViews.get", place).then(
      (v) => { if (!cancelled) setKept(v ? { kind: "ready", title: v.title, source: v.source } : { kind: "gone", reason: "Realm no longer has this view." }); },
      (e: unknown) => { if (!cancelled) setKept({ kind: "gone", reason: e instanceof Error ? e.message : String(e) }); },
    );
    return () => { cancelled = true; };
  }, [place.sessionId, place.viewId]);
  if (kept.kind === "loading") return null;
  if (kept.kind === "gone") {
    return <section className="app-view" data-mode="tab" data-state="unavailable"><p className="app-view-note">{kept.reason}</p></section>;
  }
  return <AgentView title={kept.title} source={kept.source} place={place} mode="tab" onFailed={() => {}} />;
}
