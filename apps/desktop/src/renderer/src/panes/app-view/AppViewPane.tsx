import type { AgentViewKept } from "@realm/contracts";
import { useEffect, useState } from "react";
import { rpc } from "../../rpc/client";
import type { PaneProps } from "../registry";
import { AgentView } from "./AgentView";
import { AppView } from "./AppView";

type Tab = { kind: "asking" } | { kind: "agent"; view: AgentViewKept } | { kind: "mcp" };

/** A view as a tab of its session's side pane: an MCP server's, the same view as under the tool call
 *  given the whole pane, or one the agent wrote, read from what Realm kept of it or saved to the Library. Both are "app-view"
 *  items; the refId of an agent view's tab is its kept row's ref, so the server is asked which it is.
 *  The source comes from that row, not the message, so the tab draws after a restart, and for a reply
 *  that is not on screen. */
export function AppViewPane({ item }: PaneProps) {
  const [tab, setTab] = useState<Tab>({ kind: "asking" });
  useEffect(() => {
    let cancelled = false;
    setTab({ kind: "asking" });
    rpc().call("agentViews.byRef", { ref: item.refId }).then(
      (view) => { if (!cancelled) setTab(view ? { kind: "agent", view } : { kind: "mcp" }); },
      () => { if (!cancelled) setTab({ kind: "mcp" }); },
    );
    return () => { cancelled = true; };
  }, [item.refId]);
  return (
    <div className="app-view-pane">
      {tab.kind === "mcp" && <AppView viewId={item.refId} mode="tab" />}
      {tab.kind === "agent" && (
        <AgentView key={tab.view.ref} title={tab.view.title} source={tab.view.source} mode="tab" onFailed={noop}
          {...(tab.view.saved ? { saved: tab.view.ref } : { place: { sessionId: tab.view.sessionId, viewId: tab.view.viewId } })} />
      )}
    </div>
  );
}

const noop = () => {};
