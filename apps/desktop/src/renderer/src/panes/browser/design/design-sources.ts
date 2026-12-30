import { connectorById, type AgentKind, type Connector, type McpServer } from "@realm/contracts";
import { connectionStatus, connectorFor } from "../../connections/connection-state";

export type DesignVendor = "figma" | "paper";

/**
 * What design mode can reach for one design app. `connector` is the connection the state is about:
 * the one registered, the remote card for claude.ai's connector, or the desktop app's when nothing is
 * connected. `server` is the row Realm itself can call, absent for claude.ai's connector, which only
 * the agent holds.
 */
export type DesignSource = {
  vendor: DesignVendor;
  connector: Connector;
  server: McpServer | null;
  state: "ready" | "offline" | "signedOut" | "none";
  via: "desktop" | "remote" | "claudeAi";
  /** Whether a design can be sent to the app's canvas through this route. Figma's desktop server only
   *  reads; its remote server and claude.ai's connector write, and both of Paper's servers write. */
  canWrite: boolean;
  /** A Claude session whose tools Realm has not seen list claude.ai's connector for this app: it may
   *  still have it, so the card can say a Claude session can use it, never that it is connected. */
  agentMay?: true;
};

/** What Realm knows of the session the Design tab serves: its agent, and the tools its harness listed
 *  at its last start (`init`), null before it has started. */
export type DesignSession = { agentKind: AgentKind | null; agentTools?: readonly string[] | null };

/** Whether the harness listed claude.ai's connector for this app among the session's tools: Claude
 *  Code names them `mcp__claude_ai_<Name>__<tool>`, and lists a connector only once it is signed in. */
export const holdsClaudeAi = (tools: readonly string[] | null | undefined, connector: Connector): boolean =>
  (tools ?? []).some((t) => t.startsWith(`mcp__claude_ai_${connector.name.replace(/\W+/g, "_")}__`));

const VENDORS: readonly DesignVendor[] = ["figma", "paper"];
const RANK: Record<DesignSource["state"], number> = { ready: 0, offline: 1, signedOut: 2, none: 3 };

function stateOf(server: McpServer, connector: Connector): DesignSource["state"] {
  const { action } = connectionStatus(server, connector);
  if (action === "retry") return "offline";
  if (action) return "signedOut";
  return "ready";
}

const writes = (vendor: DesignVendor, via: DesignSource["via"]): boolean => vendor === "paper" || via !== "desktop";

/**
 * Figma and Paper as the space's connections leave them, for the Design tab to draw. A server switched
 * off in this space is not a source here. Of the routes a vendor has, the one reported is the one
 * that works, then the one that can write, then the desktop app's. A Claude session with no working
 * Figma server of Realm's reaches Figma through claude.ai's own connector when its tools list it.
 */
export function designSources(servers: readonly McpServer[], session: DesignSession): DesignSource[] {
  return VENDORS.map((vendor): DesignSource => {
    const remote = connectorById(vendor)!;
    const routes = servers.flatMap((server) => {
      const connector = connectorFor(server);
      if (!server.enabled || !connector || (connector.id !== remote.id && connector.id !== remote.desktop)) return [];
      const via = connector.id === remote.desktop ? "desktop" as const : "remote" as const;
      return [{ vendor, connector, server, state: stateOf(server, connector), via, canWrite: writes(vendor, via) }];
    }).sort((a, b) => RANK[a.state] - RANK[b.state] || Number(b.canWrite) - Number(a.canWrite) || Number(b.via === "desktop") - Number(a.via === "desktop"));
    const best = routes[0];
    if (best?.state === "ready") return best;
    const claude = remote.claudeAi === true && session.agentKind === "claude";
    if (claude && holdsClaudeAi(session.agentTools, remote)) {
      return { vendor, connector: remote, server: null, state: "ready", via: "claudeAi", canWrite: true };
    }
    const may = claude ? { agentMay: true as const } : {};
    if (best) return { ...best, ...may };
    // Nothing connected: the desktop app's server is the one Connect adds.
    return { vendor, connector: connectorById(remote.desktop!)!, server: null, state: "none", via: "desktop", canWrite: writes(vendor, "desktop"), ...may };
  });
}
