import { mcpServerMark } from "../../components/mcp-mark";
import { BRANDS } from "./brands";
import { CONNECTORS, connectorServerName, type Connector, type McpServer } from "@realm/contracts";

/** What a connection needs from the person, in the order the page sorts it: nothing, a sign-in, or
 *  the server not answering. The dot is the status colour the page draws on the mark. */
export type Dot = "g" | "o" | "r";

/** What one row of the page says: its dot, the plain words, and the one action that fixes it. */
export type ConnectionStatus = {
  needsYou: boolean;
  dot: Dot;
  /** The words under the name. For a problem this is the problem; otherwise what is connected. */
  line: string;
  /** The one button on a row that needs something. */
  action?: "signIn" | "finish" | "retry" | "token";
};

export type ConnectionEntry = {
  server: McpServer;
  connector?: Connector;
  name: string;
  icon: string;
  status: ConnectionStatus;
};

const ACTION_LABEL: Record<NonNullable<ConnectionStatus["action"]>, string> = {
  signIn: "Sign in", finish: "Finish signing in", retry: "Try again", token: "Use a token",
};
export const actionLabel = (a: NonNullable<ConnectionStatus["action"]>): string => ACTION_LABEL[a];

/** Where a server lives, for the sentence that says Realm can't reach it. */
export function serverHost(s: McpServer): string {
  if (s.transport === "stdio") return [s.command, ...s.args].filter(Boolean).join(" ") || s.name;
  try { return new URL(s.url).host; } catch { return s.url || s.name; }
}

/** Whether this row signs in through OAuth, or is one that could. A connector with no sign-in (the
 *  Figma desktop app) never does. */
export const signsIn = (s: McpServer, c?: Connector): boolean => (c ? c.oauth !== "none" : s.authKind === "oauth");

/** The connector a server row was registered for, matched on the name Realm gave it. */
export const connectorFor = (s: McpServer): Connector | undefined => CONNECTORS.find((c) => connectorServerName(c) === s.name);

/**
 * The state of one connection in plain words. `refusal` is the sentence a server's registration
 * refusal came back with (held by the page until Connect is pressed again).
 */
export function connectionStatus(server: McpServer, connector: Connector | undefined, refusal?: string): ConnectionStatus {
  const oauth = signsIn(server, connector);
  if (refusal && oauth && server.oauthStatus !== "connected") {
    return { needsYou: true, dot: "r", line: refusal, action: "token" };
  }
  if (oauth && server.oauthStatus === "reconnect_needed") return { needsYou: true, dot: "o", line: "Signed out", action: "signIn" };
  if (oauth && server.oauthStatus === "unconfigured") return { needsYou: true, dot: "o", line: "Not signed in yet", action: "finish" };
  if (server.status === "error" || server.status === "circuit_open") {
    const why = connector?.offline ?? (server.status === "circuit_open" ? "It keeps failing, so Realm is waiting before it tries again." : "");
    return { needsYou: true, dot: "r", line: `Can't reach ${serverHost(server)}.${why ? ` ${why}` : ""}`, action: "retry" };
  }
  const parts: string[] = [];
  if (!server.enabled) parts.push("Off in this space");
  parts.push(server.tools.length > 0 ? `${server.tools.length} ${server.tools.length === 1 ? "tool" : "tools"}` : server.status === "idle" ? "Not checked yet" : "No tools");
  return { needsYou: false, dot: "g", line: parts.join(" · ") };
}

/** Every connection a space has: the apps from Connect, and any other server alongside them. Realm's
 *  own gateway toolsets are not connections and are listed apart. Needs-you first, then by name. */
export function connectionEntries(servers: readonly McpServer[], refused: Readonly<Record<string, string | undefined>>): ConnectionEntry[] {
  return servers.map((server): ConnectionEntry => {
    const connector = connectorFor(server);
    return {
      server, connector,
      name: connector?.name ?? server.name,
      icon: connector?.icon ?? (server.name.toLowerCase() in BRANDS ? server.name.toLowerCase() : mcpServerMark(server.name)),
      status: connectionStatus(server, connector, connector ? refused[connector.id] : undefined),
    };
  }).sort((a, b) => Number(b.status.needsYou) - Number(a.status.needsYou) || a.name.localeCompare(b.name));
}

/** Whether the search box holds a server's address rather than a name to look for. */
export const looksLikeAddress = (q: string): boolean => /^(https?:\/\/\S+|[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/\S*)?)$/i.test(q.trim());
export const addressUrl = (q: string): string => (/^https?:\/\//i.test(q.trim()) ? q.trim() : `https://${q.trim()}`);
