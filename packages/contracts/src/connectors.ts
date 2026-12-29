import type { LinkService } from "./links";

/**
 * The apps Realm can connect a space to in one click: each a vendor's OWN remote MCP server, reached
 * over streamable HTTP with OAuth, so there is nothing to install and no token to paste, or the
 * server the vendor's desktop app runs on this Mac (`oauth: "none"`). Connecting
 * one creates an MCP server row exactly as the "Add server" form would and starts the OAuth flow;
 * from then on it is an ordinary server in the list, with the same tools policy and activity log.
 *
 * Endpoints are the vendors' published ones (checked 2026-09-09). They are data, not code: when a
 * vendor moves, the URL moves here and nothing else changes. `link` names which pasted URLs this
 * connection gives the agent context for — the reason the marketplace and the prompter's link
 * chips are one feature.
 */
export type Connector = {
  id: string;
  name: string;
  /** What the agent can do with it, in one line. */
  blurb: string;
  /** The brand mark, from `@realm/ui`'s brand set. */
  icon: string;
  url: string;
  transport: "http" | "sse";
  /** The vendor's page about the server. */
  docs: string;
  /** The link service this connection answers for, when there is one. */
  link?: LinkService;
  /**
   * How the client is registered with the vendor's authorization server. `dynamic` (the default)
   * is RFC 7591 registration at first connect, which needs nothing from the user. `app` means the
   * vendor issues no client on the fly: the user creates an app of their own in the vendor's
   * console and pastes its client id and secret, and the callback goes through Realm's HTTPS relay
   * (`OAUTH_RELAY_URL`) because such vendors also refuse a loopback `http://` redirect. `none` is a
   * server an app on this Mac serves on loopback, which takes no sign-in at all.
   */
  oauth?: "dynamic" | "app" | "none";
  /** For `oauth: "app"`: where to create the app, and what to set there, in one line each. */
  app?: { url: string; steps: string[] };
  /** What the connection needs that Realm cannot set up for you, in one line under the blurb. Short
   *  enough for two lines on design mode's card beside its Connect. */
  needs?: string;
  /** The steps behind `needs`, for Connect's tooltip, where `needs` alone leaves them out. */
  setup?: string;
  /** For a server an app on this Mac serves: what is wrong when nothing answers at `url`. Two lines
   *  at most on design mode's card beside its Try again. */
  offline?: string;
  /** The id of the connector for this vendor's desktop app, offered when this one's sign-in is refused. */
  desktop?: string;
  /** claude.ai carries its own connector for this app, which Claude sessions pick up. */
  claudeAi?: boolean;
};

/**
 * The HTTPS callback vendors without dynamic registration are given. It is a stateless bounce on
 * the site: the `state` Realm sends carries the gateway's loopback port ahead of the nonce, and the
 * page 302s to `http://127.0.0.1:<port>/oauth/callback` with the code and state intact. The site
 * and the server both read `relayTarget`, so the two cannot disagree about the shape.
 */
export const OAUTH_RELAY_URL = "https://realm.computer/oauth/callback";

/** `<port>.<nonce>`: the port is what the relay needs; the nonce is what the row is holding. */
export const relayState = (port: number, nonce: string): string => `${port}.${nonce}`;

/** Where a relayed callback goes, or null for a state that names no plausible loopback port. Only
 *  ever a loopback address: the relay is a public page, and it must not be a redirector to anywhere. */
export function relayTarget(state: string | null, code: string | null, error: string | null): string | null {
  const m = /^(\d{4,5})\.[A-Za-z0-9_-]{16,}$/.exec(state ?? "");
  if (!m) return null;
  const port = Number(m[1]);
  if (port < 1024 || port > 65535) return null;
  const u = new URL(`http://127.0.0.1:${port}/oauth/callback`);
  u.searchParams.set("state", state!);
  if (code) u.searchParams.set("code", code);
  if (error) u.searchParams.set("error", error);
  return u.toString();
}

export const CONNECTORS: readonly Connector[] = [
  { id: "linear", name: "Linear", blurb: "Read and update issues, projects and cycles. Paste an issue link and the agent has it.",
    icon: "linear", url: "https://mcp.linear.app/mcp", transport: "http", docs: "https://linear.app/docs/mcp", link: "linear" },
  { id: "notion", name: "Notion", blurb: "Search and read pages and databases, and write back.",
    icon: "notion", url: "https://mcp.notion.com/mcp", transport: "http", docs: "https://developers.notion.com/docs/mcp", link: "notion" },
  // Slack issues no client on the fly and refuses a loopback redirect (docs.slack.dev/ai/mcp-server,
  // checked 2026-09-09): a Slack app of the user's own, and the site's HTTPS relay for the callback.
  { id: "slack", name: "Slack", blurb: "Read channels and threads, search messages, post as you.",
    icon: "slack", url: "https://mcp.slack.com/mcp", transport: "http", docs: "https://docs.slack.dev/ai/mcp-server/", link: "slack",
    oauth: "app", app: { url: "https://api.slack.com/apps", steps: [
      "Create an app in your workspace (From scratch).",
      `Under OAuth & Permissions, add the redirect URL ${OAUTH_RELAY_URL}.`,
      "Copy the Client ID and Client Secret from Basic Information.",
      "Install the app to the workspace, or have an admin approve it.",
    ] } },
  { id: "github", name: "GitHub", blurb: "Issues, pull requests, code search and Actions on your repositories.",
    icon: "github", url: "https://api.githubcopilot.com/mcp/", transport: "http", docs: "https://docs.github.com/en/copilot/how-tos/context/model-context-protocol/using-the-github-mcp-server", link: "github" },
  { id: "atlassian", name: "Jira & Confluence", blurb: "Jira issues and boards, Confluence pages, through Atlassian's own server.",
    icon: "jira", url: "https://mcp.atlassian.com/v1/mcp", transport: "http", docs: "https://support.atlassian.com/atlassian-rovo-mcp-server/", link: "jira" },
  // Figma's remote server signs in only the clients its MCP catalog lists, so its registration
  // refuses Realm (developers.figma.com/docs/figma-mcp-server/remote-server-installation, checked
  // 2026-12-01). The desktop app's own server is the way through, and claude.ai's connector for Claude.
  { id: "figma", name: "Figma", blurb: "Read designs, components and variables straight from a file link.",
    icon: "figma", url: "https://mcp.figma.com/mcp", transport: "http", docs: "https://help.figma.com/hc/en-us/articles/32132100833559", link: "figma",
    desktop: "figma-desktop", claudeAi: true },
  // developers.figma.com/docs/figma-mcp-server/local-server-installation, checked 2026-12-01.
  { id: "figma-desktop", name: "Figma (desktop app)", blurb: "The same designs through the Figma app on this Mac, with no sign-in.",
    icon: "figma", url: "http://127.0.0.1:3845/mcp", transport: "http", docs: "https://developers.figma.com/docs/figma-mcp-server/local-server-installation/", link: "figma",
    oauth: "none",
    needs: "Needs Figma's desktop MCP server on.",
    setup: "Open the Figma app and turn on Enable desktop MCP server in Dev Mode. It needs a Dev or Full seat on a paid plan.",
    offline: "The Figma app or its MCP server is off." },
  // paper.design/docs/mcp, checked 2026-12-28: the remote server is in early access and signs in to
  // Paper. Its authorization server lists a registration endpoint (login.paper.design's metadata,
  // same day); whether that registration takes Realm is unchecked without a sign-in, and a refusal
  // offers the desktop app's server.
  { id: "paper", name: "Paper", blurb: "Read and write artboards in your Paper files.",
    icon: "paper", url: "https://mcp.paper.design", transport: "http", docs: "https://paper.design/docs/mcp",
    desktop: "paper-desktop" },
  // paper.design/docs/mcp, checked 2026-12-28: Paper Desktop's own setup is now stdio through its CLI,
  // and it still serves this Streamable HTTP endpoint, the older setup, while a file is open.
  { id: "paper-desktop", name: "Paper (desktop app)", blurb: "Your open Paper file through Paper Desktop on this Mac, with no sign-in.",
    icon: "paper", url: "http://127.0.0.1:29979/mcp", transport: "http", docs: "https://paper.design/docs/mcp",
    oauth: "none",
    needs: "Needs Paper Desktop open with a file.",
    offline: "Paper Desktop isn't open with a file." },
  { id: "sentry", name: "Sentry", blurb: "Issues, stack traces and releases, so an error link is a starting point.",
    icon: "sentry", url: "https://mcp.sentry.dev/mcp", transport: "http", docs: "https://docs.sentry.io/product/sentry-mcp/", link: "sentry" },
];

export const connectorById = (id: string): Connector | undefined => CONNECTORS.find((c) => c.id === id);

/**
 * The connector whose server is at `url`, or undefined: same host, and the connector's own path or its
 * `/sse` sibling (a vendor's older SSE endpoint). A longer path is a different server, and GitHub's
 * `/mcp/readonly` mapped onto the full `/mcp/` connector would hand an agent write tools that the
 * other tool's setup withheld.
 */
export function connectorForUrl(url: string): Connector | undefined {
  const at = parseUrl(url);
  // A query can narrow a server too (`?readonly=1`), so an address with one is not the connector.
  if (!at || at.search) return undefined;
  const path = trimSlashes(at.pathname);
  return CONNECTORS.find((c) => {
    const own = parseUrl(c.url);
    if (!own || own.host !== at.host) return false;
    const base = trimSlashes(own.pathname);
    return path === base || path === base.replace(/\/mcp$/, "/sse");
  });
}

const trimSlashes = (p: string): string => p.replace(/\/+$/, "");
const parseUrl = (url: string): URL | null => { try { return new URL(url); } catch { return null; } };

/** The MCP server name a connector registers under: `McpServerNameSchema`-safe and stable, so the
 *  page can tell "connected" by name rather than by guessing at URLs someone may have edited. */
export const connectorServerName = (c: Connector): string => `realm-${c.id}`;
