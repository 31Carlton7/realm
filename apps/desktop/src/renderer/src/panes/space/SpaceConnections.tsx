import { MCP_SECRET_STORAGE_NOTE, SYSTEM_BROWSER_FRAME, mcpSupportNote, type AgentKind } from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useEffect, useMemo, useState } from "react";
import { useApp } from "../../state/store";
import { EmptyState } from "../../components/EmptyState";
import { Sheet } from "../../components/Sheet";
import { McpServerForm, McpServerRow } from "../../components/sidebar/McpSection";
import { McpSignInSheet } from "../../components/sidebar/McpSignInSheet";
import { BuiltInTools } from "../connections/BuiltInTools";
import { ConnectionRow } from "../connections/ConnectionsPage";
import { connectionEntries, type ConnectionEntry } from "../connections/connection-state";

const isAcpKind = (k: AgentKind) => k.startsWith("acp:");

/**
 * A space's Connections tab (mockup 53's list, inside the space page): the servers this space's
 * agents can use, what needs the person first, each row opening its server's full controls in a
 * sheet. Realm's own toolsets and the CLI-login switch sit under the list, as on the Connections page.
 */
export function SpaceConnections({ spaceId }: { spaceId: string }) {
  const space = useApp((s) => s.spaces.find((x) => x.id === spaceId));
  const servers = useApp((s) => s.mcpServers);
  const sessions = useApp((s) => s.sessions);
  const refreshMcpServers = useApp((s) => s.refreshMcpServers);
  const clearMcpServers = useApp((s) => s.clearMcpServers);
  const openActivity = useApp((s) => s.openActivity);
  const retryMcpServer = useApp((s) => s.retryMcpServer);
  const beginMcpSignIn = useApp((s) => s.beginMcpSignIn);
  const run = useApp((s) => s.run);
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [signIn, setSignIn] = useState<{ serverId: string; reason?: string } | null>(null);
  const [refused, setRefused] = useState<Record<string, string | undefined>>({});

  // Cleared first so another space's rows never flash here; `clearMcpServers` also records which
  // space's list is mounted, which the store's `mcp.changed` refetch checks before it writes.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- run/refreshMcpServers/clearMcpServers are stable store actions
  useEffect(() => {
    clearMcpServers(spaceId); run(() => refreshMcpServers(spaceId));
    return () => clearMcpServers(null);
  }, [spaceId]);

  const entries = useMemo(() => connectionEntries(servers, refused), [servers, refused]);
  if (!space) return null;
  const agentKinds = [...new Set(Object.values(sessions).filter((s) => s.spaceId === spaceId).map((s) => s.agentKind))].sort();

  const act = (e: ConnectionEntry) => {
    const a = e.status.action;
    if (a === "retry") { run(() => retryMcpServer(e.server.id)); return; }
    if (a === "token") { setSignIn({ serverId: e.server.id }); return; }
    const key = e.connector?.id ?? e.server.id;
    run(async () => {
      setRefused((r) => ({ ...r, [key]: undefined }));
      const started = await beginMcpSignIn(e.server.id);
      if (started.kind === "browser") window.open(started.authUrl, SYSTEM_BROWSER_FRAME);
      else if (started.kind === "choose") setSignIn({ serverId: e.server.id, reason: started.reason });
      else if (started.kind === "refused") setRefused((r) => ({ ...r, [key]: started.reason }));
    });
  };

  const group = (title: string, rows: ConnectionEntry[]) => rows.length > 0 && (
    <>
      <div className="cx-sec">{title}</div>
      <div className="cx-card">
        {rows.map((e) => <ConnectionRow key={e.server.id} e={e} space={space} open={false} onOpen={() => setOpenId(e.server.id)} onAct={act} />)}
      </div>
    </>
  );
  const open = servers.find((s) => s.id === openId);
  const signInServer = signIn ? servers.find((s) => s.id === signIn.serverId) : undefined;

  return (
    <div className="cx-panel space-cx">
      <div className="space-cx-tools">
        <p className="cx-lede">Apps and servers this space's agents can use. Each one asks before it changes anything.</p>
        <button type="button" className="cx-btn md ghost" onClick={() => run(() => openActivity())}>Activity</button>
        <button type="button" className="cx-btn md primary" onClick={() => setAdding(true)}><Icon name="add" size={16} />Add server</button>
      </div>
      {entries.length === 0 && <EmptyState icon="plug-01" title="No connections yet">Add a server to give this space's agents tools.</EmptyState>}
      {group("Needs you", entries.filter((e) => e.status.needsYou))}
      {group("Connected", entries.filter((e) => !e.status.needsYou))}
      <BuiltInTools spaceId={spaceId} />
      {agentKinds.map((k) => (
        <p key={k} className="cx-note">{mcpSupportNote(k)}{isAcpKind(k) ? " A build without http MCP support gets no tools." : ""}</p>
      ))}
      <p className="cx-note">{MCP_SECRET_STORAGE_NOTE}</p>
      {adding && (
        <Sheet title="Add an MCP server" onClose={() => setAdding(false)} width={560}>
          <McpServerForm spaceId={spaceId} onDone={() => setAdding(false)} />
        </Sheet>
      )}
      {open && (
        // The server's own row with every control it has: the space's switch, Test, Edit, Move,
        // Remove, its views and idle switches, and the tool allowlist.
        <Sheet title={open.name} onClose={() => setOpenId(null)} width={560}>
          <ul className="env-list"><McpServerRow spaceId={spaceId} server={open} /></ul>
        </Sheet>
      )}
      {signIn && signInServer && <McpSignInSheet server={signInServer} reason={signIn.reason} onClose={() => setSignIn(null)} />}
    </div>
  );
}
