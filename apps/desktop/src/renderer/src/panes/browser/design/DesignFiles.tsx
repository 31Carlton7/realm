import { useEffect, useState } from "react";
import { SYSTEM_BROWSER_FRAME, connectorServerName, type Connector, type McpServer } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useApp } from "../../../state/store";
import { McpSignInSheet } from "../../../components/sidebar/McpSignInSheet";
import { AddConnectionSheet } from "../../connections/AddConnectionSheet";
import { ConnectionMark } from "../../connections/ConnectionMark";
import { connectionStatus } from "../../connections/connection-state";
import { designSources, type DesignSession, type DesignSource } from "./design-sources";
import { ColumnScroll } from "./ChangeList";

/** The card's name: the vendor where the agent holds it, the market's tile name for one of Realm's servers. */
const cardName = (s: DesignSource): string => (s.via === "claudeAi" ? s.connector.name.replace(/ \(.*\)$/, "") : s.connector.name.replace(" (desktop app)", " desktop"));

/** The one line under a card's name, as the Connections page says it. */
function cardLine(s: DesignSource, refusal: string | undefined): string {
  if (refusal) return refusal;
  if (s.via === "claudeAi") return "Connected through Claude";
  if (s.state === "ready") return `Ready · ${connectionStatus(s.server!, s.connector).line}`;
  if (s.state === "offline") return s.connector.offline ?? connectionStatus(s.server!, s.connector).line;
  return s.connector.needs ?? (s.state === "signedOut" ? "Signed out" : "Not connected");
}

/** The tooltip on a card's button: the steps its one line leaves out, and, on a Claude session whose
 *  tools Realm has not seen list claude.ai's connector, that the agent may reach the app that way. */
function buttonTip(s: DesignSource): string | undefined {
  const lines = [s.state === "none" ? s.connector.setup : undefined,
    s.agentMay ? `A Claude session can also use claude.ai's ${cardName({ ...s, via: "claudeAi" })} connector, if it is on in your claude.ai account.` : undefined];
  return lines.filter(Boolean).join(" ") || undefined;
}

function SourceCard({ source, refusal, busy, onConnect, onRetry }: { source: DesignSource; refusal?: string; busy: boolean; onConnect(): void; onRetry(): void }) {
  const name = cardName(source);
  const tip = buttonTip(source);
  return <div className="dm-cxc" role="group" aria-label={name}>
    <ConnectionMark icon={source.connector.icon} size={28} />
    <div className="dm-cxc-b"><div className="dm-cxc-n">{name}</div><div className="dm-cxc-a">{cardLine(source, refusal)}</div></div>
    {source.state === "offline" && <button type="button" className="btn sm" title={tip} disabled={busy} aria-busy={busy || undefined} onClick={onRetry}>{busy ? "Trying…" : "Try again"}</button>}
    {(source.state === "signedOut" || source.state === "none") && <button type="button" className="btn sm" title={tip} disabled={busy} aria-busy={busy || undefined} onClick={onConnect}>{busy ? "Connecting…" : "Connect"}</button>}
  </div>;
}

/**
 * The Design tab. Until a frame is linked, its top is the empty state; under it, always, Figma and
 * Paper as the space's connections leave them, each with the one action its state needs, and the way
 * into the rest of the market.
 */
export function DesignFiles({ sources, refused = {}, busy = {}, onConnect, onRetry, onMarket }: {
  sources: DesignSource[];
  /** A sign-in refusal's sentence, by connector id, until Connect is pressed again. */
  refused?: Readonly<Record<string, string | undefined>>;
  /** The connectors whose Connect or Try again is still running, by id. */
  busy?: Readonly<Record<string, boolean | undefined>>;
  onConnect(source: DesignSource): void;
  onRetry(source: DesignSource): void;
  onMarket(): void;
}) {
  // A frame comes in through a server Realm itself calls; claude.ai's connector is the agent's alone.
  const ready = sources.some((s) => s.state === "ready" && s.server !== null);
  return <ColumnScroll>
    <div className="dm-empty">
      <span className="dm-tile"><Icon name="penTool" size={20} /></span>
      <span className="dm-empty-title">Compare with a design</span>
      <span className="dm-empty-cap">{ready ? "Paste a Figma or Paper link, or use the app's selection." : "Connect Figma or Paper to bring a frame in."}</span>
    </div>
    <div className="dm-sec">
      <div className="dm-sec-t">Connections</div>
      {sources.map((s) => <SourceCard key={s.vendor} source={s} refusal={refused[s.connector.id]} busy={busy[s.connector.id] === true} onConnect={() => onConnect(s)} onRetry={() => onRetry(s)} />)}
      <button type="button" className="btn sm ghost dm-market" onClick={onMarket}>Open the connector market</button>
    </div>
  </ColumnScroll>;
}

/**
 * The Design tab wired to the space's servers. Connect and Try again go through the market's own
 * path (`connectApp`, `retryMcpServer`), and the market opens here as the Add a connection sheet.
 */
export function DesignConnections({ spaceId, session }: { spaceId: string; session: DesignSession }) {
  const servers = useApp((s) => s.connectors[spaceId]);
  const refreshConnectors = useApp((s) => s.refreshConnectors);
  const connectApp = useApp((s) => s.connectApp);
  const retryMcpServer = useApp((s) => s.retryMcpServer);
  const refreshMcpTools = useApp((s) => s.refreshMcpTools);
  const promoteMcpServer = useApp((s) => s.promoteMcpServer);
  const openDestinationPage = useApp((s) => s.openDestinationPage);
  const run = useApp((s) => s.run);
  const spaceName = useApp((s) => s.spaces.find((x) => x.id === spaceId)?.name ?? "");
  const [market, setMarket] = useState(false);
  const [refused, setRefused] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState<Record<string, boolean | undefined>>({});
  /** Runs one card's action with its button busy until the card has settled. */
  const working = (id: string, act: () => Promise<void>) => run(async () => {
    setBusy((b) => ({ ...b, [id]: true }));
    try { await act(); } finally { setBusy((b) => ({ ...b, [id]: undefined })); }
  });
  const [signIn, setSignIn] = useState<{ serverId: string; reason?: string } | null>(null);
  useEffect(() => { run(() => refreshConnectors(spaceId)); }, [spaceId, run, refreshConnectors]);
  const list: readonly McpServer[] = servers ?? [];

  const connect = (c: Connector, addTo?: "every" | "space", onStarted?: () => void) => working(c.id, async () => {
    const existed = list.some((s) => s.name === connectorServerName(c));
    setRefused((r) => ({ ...r, [c.id]: undefined }));
    const started = await connectApp(spaceId, c.id);
    if (started.kind === "refused") { setRefused((r) => ({ ...r, [c.id]: started.reason })); return; }
    onStarted?.();
    if (started.kind === "browser") window.open(started.authUrl, SYSTEM_BROWSER_FRAME);
    else if (started.kind === "choose") setSignIn({ serverId: started.serverId, reason: started.reason });
    if (addTo === "every" && !existed) await promoteMcpServer(spaceId, started.serverId);
    await check(started.serverId, started.kind === "added" || started.kind === "connected");
  });
  /** Re-reads the space's servers, asking the hub for a server's tools first where that is what
   *  connects it, so a card says Ready or offline rather than not checked yet. */
  const check = async (serverId: string, connects: boolean) => {
    if (connects) await refreshMcpTools(serverId);
    await refreshConnectors(spaceId);
  };
  const toPage = () => { setMarket(false); openDestinationPage("connections-page"); };
  const signInServer = signIn ? list.find((s) => s.id === signIn.serverId) : undefined;

  return <>
    <DesignFiles sources={designSources(list, session)} refused={refused} busy={busy}
      onConnect={(s) => connect(s.connector)}
      onRetry={(s) => { const id = s.server?.id; if (id) working(s.connector.id, async () => { await retryMcpServer(id); await check(id, true); }); }}
      onMarket={() => setMarket(true)} />
    {market && <AddConnectionSheet spaceName={spaceName} servers={list} refused={refused}
      onClose={() => setMarket(false)} onOpen={toPage} onServer={toPage} onImport={toPage}
      onConnect={(c, addTo) => connect(c, addTo, () => setMarket(false))} />}
    {signIn && signInServer && <McpSignInSheet server={signInServer} reason={signIn.reason} onClose={() => setSignIn(null)} />}
  </>;
}
