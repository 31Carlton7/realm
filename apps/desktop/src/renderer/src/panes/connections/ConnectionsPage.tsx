import { Icon } from "@realm/ui";
import { MCP_SECRET_STORAGE_NOTE, SYSTEM_BROWSER_FRAME, connectorServerName, type Connector, type McpServer } from "@realm/contracts";
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { EmptyState } from "../../components/EmptyState";
import { useFindShortcut } from "../../components/use-find-shortcut";
import { PageRail } from "../../components/page-nav";
import { usePageSection } from "../../components/page-entrance";
import { PageScroll } from "../../components/ScrollFades";
import { SpaceTile } from "../../components/SpaceIcon";
import { Sheet } from "../../components/Sheet";
import { useApp } from "../../state/store";
import { McpServerForm, McpServerRow } from "../../components/sidebar/McpSection";
import { McpSignInSheet } from "../../components/sidebar/McpSignInSheet";
import type { PaneProps } from "../registry";
import { AddConnectionSheet } from "./AddConnectionSheet";
import { ImportServersSheet } from "./ImportServersSheet";
import { BuiltInTools } from "./BuiltInTools";
import { ConnectionDetail } from "./ConnectionDetail";
import { ConnectionMark } from "./ConnectionMark";
import { actionLabel, connectionEntries, type ConnectionEntry } from "./connection-state";

type Filter = { kind: "all" } | { kind: "needs" } | { kind: "connected" } | { kind: "every" } | { kind: "space" };

/** Where a connection is available, in the words the list and the filters share. */
export const reachOf = (s: McpServer): "every" | "space" => (s.scope.kind === "profile" || s.scope.spaceId === null ? "every" : "space");

/**
 * The Connections page: every app and server a space's agents can use, in one list. What needs the
 * person comes first, one action to a problem; opening a row puts its detail beside the list.
 *
 * Servers are the store's `mcpServers` for the space whose layout holds this pane (`item.spaceId`).
 * An app from the add sheet and a server somebody typed in are the same row once added, so the page
 * has no second system for either. Realm's own toolsets and the CLI-login switch sit under the list:
 * they are not connections, but this page is where they were reached and stays where they are.
 */
export function ConnectionsPage({ item, focused = false }: PaneProps) {
  const spaceId = item.spaceId;
  const space = useApp((s) => s.spaces.find((x) => x.id === spaceId));
  const servers = useApp((s) => s.mcpServers);
  const tab = useApp((s) => s.connectionsTab);
  const setTab = useApp((s) => s.setConnectionsTab);
  const refreshMcpServers = useApp((s) => s.refreshMcpServers);
  const clearMcpServers = useApp((s) => s.clearMcpServers);
  const openActivity = useApp((s) => s.openActivity);
  const connectApp = useApp((s) => s.connectApp);
  const beginMcpSignIn = useApp((s) => s.beginMcpSignIn);
  const promoteMcpServer = useApp((s) => s.promoteMcpServer);
  const retryMcpServer = useApp((s) => s.retryMcpServer);
  const run = useApp((s) => s.run);

  const [filter, setFilter] = useState<Filter>(() => (tab === "servers" ? { kind: "needs" } : { kind: "all" }));
  const [query, setQuery] = useState("");
  const searchField = useRef<HTMLInputElement>(null);
  useFindShortcut(searchField, focused);
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState<{ url?: string; addTo: "every" | "space" } | null>(null);
  const [importing, setImporting] = useState<"every" | "space" | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [appFor, setAppFor] = useState<Connector | null>(null);
  const [signIn, setSignIn] = useState<{ serverId: string; reason?: string } | null>(null);
  // Per connection: the sentence a registration refusal came back with, until it is tried again.
  const [refused, setRefused] = useState<Record<string, string | undefined>>({});
  usePageSection(filter.kind);

  // Fetched on mount, cleared first: opening the page for another space must not flash the last
  // space's rows. `clearMcpServers` also records which space's list is mounted, which the store's
  // `mcp.changed` refetch checks before it writes.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- run/refreshMcpServers/clearMcpServers are stable store actions
  useEffect(() => {
    if (!space) return;
    clearMcpServers(spaceId); run(() => refreshMcpServers(spaceId));
    return () => clearMcpServers(null);
  }, [spaceId, space === undefined]);
  // A server's health notice opens the page on what needs attention.
  useEffect(() => { if (tab === "servers") { setFilter({ kind: "needs" }); setTab("apps"); } }, [tab, setTab]);

  const entries = useMemo(() => connectionEntries(servers, refused), [servers, refused]);
  if (!space) return <div className="pane-placeholder muted">This page's space no longer exists.</div>;

  const needs = entries.filter((e) => e.status.needsYou);
  const every = entries.filter((e) => reachOf(e.server) === "every");
  const inSpace = entries.filter((e) => reachOf(e.server) === "space");
  const q = query.trim().toLowerCase();
  const shown = entries.filter((e) =>
    (filter.kind === "all" || (filter.kind === "needs" ? e.status.needsYou : filter.kind === "connected" ? !e.status.needsYou : reachOf(e.server) === filter.kind))
    && (!q || e.name.toLowerCase().includes(q) || e.server.name.toLowerCase().includes(q)));
  const open = entries.find((e) => e.server.id === openId) ?? null;

  /* A vendor with no client on the fly (GitHub) may connect with no browser at all, through its CLI's
     sign-in, or come back as `choose`, which opens the sheet of other ways in rather than an error. */
  const connect = (c: Connector, opts: { client?: { clientId: string; clientSecret?: string }; addTo?: "every" | "space"; onStarted?: () => void } = {}) => run(async () => {
    const existed = servers.some((s) => s.name === connectorServerName(c));
    setRefused((r) => ({ ...r, [c.id]: undefined }));
    const started = await connectApp(spaceId, c.id, opts.client);
    if (started.kind === "refused") { setRefused((r) => ({ ...r, [c.id]: started.reason })); return; }
    opts.onStarted?.();
    if (started.kind === "browser") window.open(started.authUrl, SYSTEM_BROWSER_FRAME);
    else if (started.kind === "choose") setSignIn({ serverId: started.serverId, reason: started.reason });
    if (opts.addTo === "every" && !existed) await promoteMcpServer(spaceId, started.serverId);
  });
  /* A vendor that issues no client on the fly asks for the user's own app first, whenever the row
     holds no client yet, which includes a row left behind by a Connect that failed for exactly that
     reason. `authKind` reads "oauth" once a client is stored; Reconnect on such a row reuses it. */
  const press = (c: Connector, addTo?: "every" | "space", onStarted?: () => void) => {
    const row = servers.find((s) => s.name === connectorServerName(c));
    if (c.oauth === "app" && row?.authKind !== "oauth") setAppFor(c); else connect(c, { addTo, onStarted });
  };
  /** Sign a row in again: the connector's own flow, or the OAuth flow of a server somebody added. */
  const signInAgain = (e: ConnectionEntry) => {
    if (e.connector) { press(e.connector); return; }
    run(async () => {
      setRefused((r) => ({ ...r, [e.server.id]: undefined }));
      const started = await beginMcpSignIn(e.server.id);
      if (started.kind === "browser") window.open(started.authUrl, SYSTEM_BROWSER_FRAME);
      else if (started.kind === "choose") setSignIn({ serverId: e.server.id, reason: started.reason });
      else if (started.kind === "refused") setRefused((r) => ({ ...r, [e.server.id]: started.reason }));
    });
  };
  const act = (e: ConnectionEntry) => {
    const a = e.status.action;
    if (a === "retry") run(() => retryMcpServer(e.server.id));
    else if (a === "token") setSignIn({ serverId: e.server.id });
    else if (a) signInAgain(e);
  };

  const pick = (f: Filter) => { setFilter(f); setOpenId(null); };
  const signInServer = signIn ? servers.find((s) => s.id === signIn.serverId) : undefined;
  const editServer = editing ? servers.find((s) => s.id === editing) : undefined;

  const side = (
    <div className="cx-side">
      <SideRow on={filter.kind === "all"} icon="plug-01" label="All" n={entries.length} onClick={() => pick({ kind: "all" })} />
      <SideRow on={filter.kind === "needs"} icon="alertCircle" label="Needs you" n={needs.length} dot={needs.length > 0} onClick={() => pick({ kind: "needs" })} />
      <SideRow on={filter.kind === "connected"} icon="checkCircle" label="Connected" n={entries.length - needs.length} onClick={() => pick({ kind: "connected" })} />
      <div className="sb-label">Available in</div>
      <SideRow on={filter.kind === "every"} icon="globe2" label="Every space" n={every.length} onClick={() => pick({ kind: "every" })} />
      <SideRow on={filter.kind === "space"} label={space.name} n={inSpace.length} onClick={() => pick({ kind: "space" })}
        lead={<SpaceTile icon={space.icon} color={space.color} size={16} glyph={10} />} />
    </div>
  );

  const search = (
    <label className="cx-field">
      <Icon name="search" size={16} />
      <input ref={searchField} aria-label="Search connections" placeholder="Search connections" value={query} onChange={(e) => setQuery(e.target.value)} />
    </label>
  );
  const group = (title: string, rows: ConnectionEntry[], compact: boolean) => rows.length > 0 && (
    <>
      <div className="cx-sec">{title}</div>
      {compact ? rows.map((e) => <ConnectionRow key={e.server.id} e={e} space={space} open={e.server.id === openId} compact onOpen={() => setOpenId(e.server.id)} onAct={act} />)
        : <div className="cx-card">{rows.map((e) => <ConnectionRow key={e.server.id} e={e} space={space} open={false} onOpen={() => setOpenId(e.server.id)} onAct={act} />)}</div>}
    </>
  );
  const needsShown = shown.filter((e) => e.status.needsYou);
  const okShown = shown.filter((e) => !e.status.needsYou);

  return (
    <div className="page connections-page-pane cx-root">
      <PageRail label="Connections" title="Connections">{side}</PageRail>
      {open ? (
        <div className="cx split">
          <div className="cx-list">
            <PageScroll wide>
              {search}
              {group("Needs you", needsShown, true)}
              {group("Connected", okShown, true)}
            </PageScroll>
          </div>
          <ConnectionDetail entry={open} spaceId={spaceId} spaceName={space.name} onReconnect={() => signInAgain(open)}
            onEdit={() => setEditing(open.server.id)} onRemoved={() => setOpenId(null)} refusal={open.connector ? refused[open.connector.id] : refused[open.server.id]}
            onUseDesktop={(c) => connect(c)} />
        </div>
      ) : (
        <div className="cx">
          <PageScroll wide>
            <header className="page-head cx-head">
              <div className="page-title"><h1>{headline(filter)}</h1></div>
              <button type="button" className="cx-btn md ghost" onClick={() => run(() => openActivity())}>Activity</button>
              <button type="button" className="cx-btn md primary" onClick={() => setAdding(true)}><Icon name="add" size={16} />Add connection</button>
            </header>
            <div className="cx-lede">Apps your agents can use. Each one asks before it changes anything.<span className="why" title="Change what a connection may do without asking in its own page."><Icon name="info" size={14} /></span></div>
            <div className="cx-tools">{search}</div>
            {shown.length === 0 && (entries.length === 0
              ? <EmptyState icon="plug-01" title="No connections yet">Add one to give this space's agents more to work with.</EmptyState>
              : <EmptyState icon="search" title="Nothing matches" />)}
            {group("Needs you", needsShown, false)}
            {group("Connected", okShown, false)}
            <BuiltInTools spaceId={spaceId} />
            {/* A property of the servers listed, on screen whenever the list is. */}
            <p className="cx-note">{MCP_SECRET_STORAGE_NOTE}</p>
          </PageScroll>
        </div>
      )}
      {adding && (
        <AddConnectionSheet spaceName={space.name} servers={servers} refused={refused}
          onClose={() => setAdding(false)}
          onOpen={(id) => { setAdding(false); setOpenId(id); }}
          onConnect={(c, addTo) => press(c, addTo, () => setAdding(false))}
          onServer={(url, addTo) => { setAdding(false); setForm({ url, addTo }); }}
          onImport={(addTo) => { setAdding(false); setImporting(addTo); }} />
      )}
      {importing && <ImportServersSheet spaceId={spaceId} spaceName={space.name} initialAddTo={importing} onClose={() => setImporting(null)} />}
      {form && (
        <Sheet title="Add an MCP server" onClose={() => setForm(null)} width={560}>
          <McpServerForm spaceId={spaceId} initial={form.url ? { url: form.url } : undefined}
            onDone={(added) => {
              const to = form.addTo; setForm(null);
              if (!added) return;
              setOpenId(added.id);
              if (to === "every") run(() => promoteMcpServer(spaceId, added.id));
            }} />
        </Sheet>
      )}
      {editServer && (
        /* The server's own row, with every control it has had: Enabled, Test, Edit, Move, Remove, its views
           and idle switches, the tool allowlist, and Disconnect inside Edit. The detail view replaces this. */
        <Sheet title={`Edit ${editServer.name}`} onClose={() => setEditing(null)} width={560}>
          <ul className="env-list"><McpServerRow spaceId={spaceId} server={editServer} /></ul>
        </Sheet>
      )}
      {appFor && <AppClientSheet connector={appFor} onClose={() => setAppFor(null)}
        onSubmit={(client) => { setAppFor(null); connect(appFor, { client }); }} />}
      {signIn && signInServer && <McpSignInSheet server={signInServer} reason={signIn.reason} onClose={() => setSignIn(null)} />}
    </div>
  );
}

function headline(f: Filter): string {
  return f.kind === "needs" ? "Needs you" : f.kind === "connected" ? "Connected" : "Connections";
}

function SideRow({ on, icon, label, n, dot, lead, onClick }: { on: boolean; icon?: string; label: string; n: number; dot?: boolean; lead?: ReactNode; onClick: () => void }) {
  return (
    <button type="button" className={on ? "sb-row on" : "sb-row"} aria-pressed={on} onClick={onClick}>
      {lead ?? (icon && <Icon name={icon} size={16} />)}
      <span className="t">{label}</span>
      {dot && <span className="dot needs" />}
      <span className="n">{n}</span>
    </button>
  );
}

/** One row of the list: the mark with its status dot, the name and a plain line, then the one action
 *  a problem has (or where the connection is available), then a chevron. Opening it is the row. */
export function ConnectionRow({ e, space, open, compact = false, onOpen, onAct }: { e: ConnectionEntry; space: { name: string; color: string; icon: string }; open: boolean; compact?: boolean; onOpen: () => void; onAct: (e: ConnectionEntry) => void }) {
  const { status } = e;
  const every = reachOf(e.server) === "every";
  return (
    <div role="button" tabIndex={0} className={open ? "cxr on" : "cxr"} aria-label={e.name} onClick={onOpen}
      onKeyDown={(k) => { if (k.target === k.currentTarget && (k.key === "Enter" || k.key === " ")) { k.preventDefault(); onOpen(); } }}>
      <ConnectionMark icon={e.icon} size={compact ? 28 : 32} dot={status.dot} />
      <div className="b">
        <div className="n">{e.name}</div>
        {!compact && <div className={status.needsYou && status.dot === "r" ? "a err" : "a"}>{status.line}</div>}
      </div>
      <div className="end">
        {status.action && !compact && <button type="button" className="cx-btn" onClick={(ev) => { ev.stopPropagation(); onAct(e); }}>{actionLabel(status.action)}</button>}
        {status.action && compact && (
          <span className={`st-ic ${status.dot}`}>{status.dot === "o" ? "Sign in" : <Icon name="alertCircle" size={14} />}</span>
        )}
        {!status.action && !compact && (
          <span className="scope">{every ? "Every space" : <><SpaceTile icon={space.icon} color={space.color} size={14} glyph={9} />{space.name}</>}</span>
        )}
        {!compact && <Icon name="chevronRight" size={16} className="chev" />}
      </div>
    </div>
  );
}

/**
 * The one extra step a vendor like Slack imposes: an app of the user's own, whose client id and
 * secret Realm then presents. The steps name exactly what to set in the vendor's console, the
 * redirect URL above all, which is the site's HTTPS relay rather than this Mac, because that is
 * the part nobody guesses right.
 */
function AppClientSheet({ connector, onClose, onSubmit }: { connector: Connector; onClose: () => void; onSubmit: (client: { clientId: string; clientSecret?: string }) => void }) {
  const [clientId, setClientId] = useState("");
  const [clientSecret, setClientSecret] = useState("");
  const submit = (e: FormEvent) => { e.preventDefault(); if (clientId.trim()) onSubmit({ clientId: clientId.trim(), clientSecret: clientSecret.trim() || undefined }); };
  return (
    <Sheet title={`Connect ${connector.name}`} onClose={onClose} width={520}>
      <form className="form" onSubmit={submit}>
        <p className="settings-note">{connector.name} issues no client to apps it has not met. Create one in your workspace and paste what it gives you.</p>
        <ol className="market-steps">
          {connector.app?.steps.map((s) => <li key={s}>{s}</li>)}
        </ol>
        {connector.app && <a className="market-docs" href={connector.app.url} target="_blank" rel="noreferrer">Open {connector.name}'s app console</a>}
        <label className="field"><span>Client ID</span>
          <input aria-label="Client ID" value={clientId} onChange={(e) => setClientId(e.target.value)} spellCheck={false} autoFocus /></label>
        <label className="field"><span>Client secret</span>
          <input aria-label="Client secret" type="password" value={clientSecret} onChange={(e) => setClientSecret(e.target.value)} /></label>
        <p className="settings-note">Stored sealed with the rest of this server's OAuth state; the agent never receives it.</p>
        <div className="form-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={!clientId.trim()}>Continue to {connector.name}</button>
        </div>
      </form>
    </Sheet>
  );
}

/** What a connector's server row says about its app. A connector with no sign-in is only ever added:
 *  whether its app is running is the row's to say. */
export function connectorState(c: Connector, servers: readonly McpServer[]): "none" | "added" | "pending" | "connected" | "reconnect" {
  const row = servers.find((s) => s.name === connectorServerName(c));
  if (!row) return "none";
  if (c.oauth === "none") return "added";
  if (row.oauthStatus === "connected") return "connected";
  if (row.oauthStatus === "reconnect_needed") return "reconnect";
  return "pending";
}
