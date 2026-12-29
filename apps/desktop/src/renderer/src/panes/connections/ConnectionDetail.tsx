import { Icon } from "@realm/ui";
import { connectorById, type Connector, type McpServer } from "@realm/contracts";
import { useEffect, useRef, useState } from "react";
import { Menu, type MenuItem } from "../../components/Menu";
import { PageScroll } from "../../components/ScrollFades";
import { MCP_STILL_STARTING_MS } from "../../components/sidebar/McpSection";
import { useApp, type McpTestResult } from "../../state/store";
import { ConnectionMark } from "./ConnectionMark";
import { serverHost, signsIn, type ConnectionEntry } from "./connection-state";

const CONNECTED_VIA: Record<NonNullable<McpServer["oauthVia"]>, string> = {
  browser: "Connected", cli: "Connected with the GitHub CLI's sign-in", device: "Connected with a code entered on GitHub", token: "Connected with a pasted token",
};
/** How many tools show before "Show all". */
const TOOLS_SHOWN = 3;

/**
 * One connection, beside the list: what it is and how it is signed in, where it is available and
 * whether new sessions get it, which of its tools the agent may use, and Remove last, in its own card.
 * Everything here is an action the old server rows had (enable, test, edit, sign out, move, tool
 * allowlist, remove); the page only lays them out as the design draws them.
 */
export function ConnectionDetail({ entry, spaceId, spaceName, refusal, onReconnect, onEdit, onRemoved, onUseDesktop }: {
  entry: ConnectionEntry; spaceId: string; spaceName: string; refusal?: string;
  onReconnect: () => void; onEdit: () => void; onRemoved: () => void; onUseDesktop: (c: Connector) => void;
}) {
  const { server, connector, status } = entry;
  const run = useApp((s) => s.run);
  const setMcpEnabled = useApp((s) => s.setMcpEnabled);
  const setMcpShowViews = useApp((s) => s.setMcpShowViews);
  const setMcpStopWhenIdle = useApp((s) => s.setMcpStopWhenIdle);
  const setMcpAllowedTools = useApp((s) => s.setMcpAllowedTools);
  const refreshMcpTools = useApp((s) => s.refreshMcpTools);
  const removeMcpServer = useApp((s) => s.removeMcpServer);
  const promoteMcpServer = useApp((s) => s.promoteMcpServer);
  const demoteMcpServer = useApp((s) => s.demoteMcpServer);
  const disconnectMcpOauth = useApp((s) => s.disconnectMcpOauth);
  const testMcpServer = useApp((s) => s.testMcpServer);
  const cancelMcpTest = useApp((s) => s.cancelMcpTest);
  const openActivity = useApp((s) => s.openActivity);
  const toolsError = useApp((s) => s.mcpToolsError[server.id] ?? null);
  const [menu, setMenu] = useState<"more" | "reach" | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [test, setTest] = useState<McpTestResult | "testing" | "starting" | null>(null);
  const more = useRef<HTMLButtonElement>(null);
  const reach = useRef<HTMLButtonElement>(null);

  // Another connection opened beside the list is another page's worth of state.
  useEffect(() => { setConfirmRemove(false); setShowAll(false); setTest(null); setMenu(null); }, [server.id]);
  useEffect(() => {
    if (test !== "testing") return;
    const t = setTimeout(() => setTest((now) => (now === "testing" ? "starting" : now)), MCP_STILL_STARTING_MS);
    return () => clearTimeout(t);
  }, [test]);

  const waiting = test === "testing" || test === "starting";
  /* Dials the upstream server directly: the dot is the hub's steady-state opinion, which says nothing
     right after an edit. The result is the row's own, and stale once it is edited. */
  const runTest = () => {
    setTest("testing");
    run(async () => {
      try { setTest(await testMcpServer(server.id)); }
      catch (e) { setTest({ reached: false, detail: e instanceof Error ? e.message : String(e) }); throw e; }
    });
  };
  const every = server.scope.kind === "profile" || server.scope.spaceId === null;
  const inherited = server.scope.kind === "profile";
  const endpoint = server.transport === "stdio" ? [server.command, ...server.args].filter(Boolean).join(" ") : server.url;
  const hasViews = server.tools.some((t) => t.view);
  const signs = signsIn(server, connector);
  const allowed = server.allowedTools;
  const isAllowed = (name: string) => allowed === null || allowed.includes(name);
  const toggleTool = (name: string, checked: boolean) => {
    const universe = server.tools.map((t) => t.name);
    const next = new Set(allowed ?? universe);
    if (checked) next.add(name); else next.delete(name);
    // All ticked collapses back to null, the state of a server nobody has narrowed.
    run(() => setMcpAllowedTools(spaceId, server.id, universe.every((n) => next.has(n)) ? null : universe.filter((n) => next.has(n))));
  };
  const desktop = refusal && connector?.desktop ? connectorById(connector.desktop) : undefined;

  const moreItems: MenuItem[] = [
    waiting ? { label: "Cancel test", onSelect: () => run(() => cancelMcpTest(server.id)) } : { label: "Test connection", onSelect: runTest },
    { label: "Edit server…", onSelect: onEdit },
    { label: "Activity", onSelect: () => run(() => openActivity()) },
    ...(signs && server.oauthStatus === "connected" ? [{ label: "Sign out", noAgent: "connection sign-out", onSelect: () => run(() => disconnectMcpOauth(server.id)) }] : []),
    ...(connector ? [{ label: `About ${connector.name}`, onSelect: () => window.open(connector.docs, "_blank", "noopener") }] : []),
  ];
  const reachItems: MenuItem[] = [
    { label: "Every space", checked: every, noAgent: "connection reach", onSelect: () => { if (!every) run(() => promoteMcpServer(spaceId, server.id)); } },
    { label: spaceName, checked: !every, noAgent: "connection reach", onSelect: () => { if (every) run(() => demoteMcpServer(spaceId, server.id)); } },
  ];
  const statusWords = status.needsYou ? (status.dot === "o" ? status.line : "Needs attention")
    : signs && server.oauthStatus === "connected" ? CONNECTED_VIA[server.oauthVia ?? "browser"] : "Connected";

  return (
    <div className="cx-detail">
      <PageScroll wide>
      <div className="dt-head">
        <ConnectionMark icon={entry.icon} size={44} />
        <div>
          <h1>{entry.name}</h1>
          <div className="a"><span className="dot" style={{ background: `var(--${status.dot === "g" ? "green" : status.dot === "o" ? "orange" : "red"})` }} />{statusWords}</div>
        </div>
        <div className="end">
          {signs
            ? <button type="button" className="cx-btn md" onClick={onReconnect}><Icon name="reload" size={16} />Reconnect</button>
            : <button type="button" className="cx-btn md" onClick={waiting ? () => run(() => cancelMcpTest(server.id)) : runTest}>{waiting ? "Cancel" : "Test"}</button>}
          <button type="button" ref={more} className="cx-btn md icon ghost" aria-label={`More for ${entry.name}`} onClick={() => setMenu("more")}><Icon name="more" size={16} /></button>
        </div>
      </div>
      {menu === "more" && <Menu items={moreItems} anchorRef={more} align="right" label={`${entry.name} options`} onClose={() => setMenu(null)} />}

      {(status.needsYou || test) && (
        <div className="dcard">
          {status.needsYou && <div className="cx-test" role="status">{refusal ?? status.line}</div>}
          {desktop && <div className="cx-test"><button type="button" className="cx-btn" onClick={() => onUseDesktop(desktop)}>Use {connector?.name} desktop app</button></div>}
          {test && <div className="cx-test">{test === "testing" ? "Testing…" : test === "starting" ? "Still starting. A first run of npx or uvx downloads the server before it answers." : test.detail}</div>}
        </div>
      )}

      <div className="dcard group">
        <div className="row"><div className="l"><div className="t">Available in</div></div>
          <button type="button" ref={reach} className="cx-btn md" aria-label="Available in" onClick={() => setMenu("reach")}>{every ? "Every space" : spaceName}<Icon name="chevronDown" size={14} /></button></div>
        {menu === "reach" && <Menu items={reachItems} anchorRef={reach} align="right" label="Available in" onClose={() => setMenu(null)} />}
        <div className="row"><div className="l"><div className="t">Use in new sessions</div>
          {inherited && <div className="c">Defined for every space of this profile. This switch is this space's.</div>}</div>
          <input type="checkbox" role="switch" className="switch" aria-label={`Use ${entry.name} in new sessions`} checked={server.enabled}
            onChange={(e) => run(() => setMcpEnabled(spaceId, server.id, e.target.checked))} /></div>
        {hasViews && <div className="row"><div className="l"><div className="t">Show views</div><div className="c">Whether Realm draws the views this server's tools ship, in every space.</div></div>
          <input type="checkbox" role="switch" className="switch" aria-label={`Show ${server.name}'s views`} checked={server.showViews}
            onChange={(e) => run(() => setMcpShowViews(server.id, e.target.checked))} /></div>}
        {server.stopWhenIdle !== undefined && <div className="row"><div className="l"><div className="t">Stop when idle</div><div className="c">Realm stops it after Settings ▸ RAM's idle window and starts it again on the next call.</div></div>
          <input type="checkbox" role="switch" className="switch" aria-label={`Stop ${server.name} when idle`} checked={server.stopWhenIdle}
            onChange={(e) => run(() => setMcpStopWhenIdle(server.id, e.target.checked))} /></div>}
        <div className="row"><div className="l"><div className="t">Server</div></div><span className="v mono-s" title={endpoint}>{endpoint || serverHost(server)}</span></div>
      </div>

      <div className="dsec">Permissions</div>
      <div className="dcard group">
        <div className="row"><div className="l"><div className="t">Tools the agent can use</div>
          <div className="c">Untick a tool below to keep it out of this space's sessions.</div></div>
          <span className="v">{allowed === null ? "All" : `${allowed.length} of ${server.tools.length}`}</span>
          <button type="button" className="cx-btn md" onClick={() => run(() => refreshMcpTools(server.id))}>Refresh tools</button></div>
      </div>

      <div className="dsec">Tools<span className="cnt">{server.tools.length}</span>
        {server.tools.length > TOOLS_SHOWN && <span className="end"><button type="button" className="cx-btn ghost" style={{ height: 20, padding: "0 4px" }} onClick={() => setShowAll((v) => !v)}>{showAll ? "Show fewer" : "Show all"}</button></span>}</div>
      <div className="dcard">
        {toolsError && <div className="cx-test" role="alert">{toolsError}</div>}
        {server.tools.length === 0 && <div className="cx-test">Not connected yet. Refresh tools to connect.</div>}
        {(showAll ? server.tools : server.tools.slice(0, TOOLS_SHOWN)).map((t) => (
          <label key={t.name} className="tool">
            <span className="nm" title={t.name}>{t.name}</span>
            <span className="d" title={t.description}>{t.description}</span>
            {t.appOnly && <span className="scope" title="Only this server's own view calls it, on your click. The agent is never shown it.">For its view</span>}
            <input type="checkbox" className="checkbox" aria-label={`Allow ${t.name}`} checked={isAllowed(t.name)} onChange={(e) => toggleTool(t.name, e.target.checked)} />
          </label>
        ))}
      </div>

      <div className="dsec danger">Danger zone</div>
      <div className="dcard">
        <div className="row"><div className="l"><div className="t">Remove {entry.name}</div>
          <div className="c">{signs ? `Signs it out and takes its ${server.tools.length} tools out of ${inherited ? "every space of this profile" : every ? "every space" : spaceName}.` : `Takes its ${server.tools.length} tools out of ${inherited ? "every space of this profile" : every ? "every space" : spaceName}.`} Past sessions keep their history.</div></div>
          {confirmRemove
            ? <><button type="button" className="cx-btn md" onClick={() => setConfirmRemove(false)}>Cancel</button>
                <button type="button" className="cx-btn md redtext" onClick={() => run(async () => { await removeMcpServer(server.id); onRemoved(); })}>Remove for good</button></>
            : <button type="button" className="cx-btn md redtext" onClick={() => setConfirmRemove(true)}><Icon name="trash" size={16} />Remove</button>}
        </div>
      </div>
      </PageScroll>
    </div>
  );
}
