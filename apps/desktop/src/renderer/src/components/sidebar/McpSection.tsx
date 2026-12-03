import { MCP_SECRET_STORAGE_NOTE, MCP_SERVER_NAME_MAX, SYSTEM_BROWSER_FRAME, McpServerNameSchema, mcpSupportNote, type AgentKind, type McpServer, type McpServerStatus, type McpTransport } from "@realm/contracts";
import { useEffect, useState, type FormEvent } from "react";
import { Icon } from "@realm/ui";
import { McpSignInSheet } from "./McpSignInSheet";
import { useApp, type McpTestResult } from "../../state/store";
import { Sheet } from "../Sheet";
import { MoveScopeConfirm, ScopeGroups } from "../scoped/ScopeGroups";

/** The hub's PUSHED state, worded honestly: `idle` means the hub has never dialed this server — it
 *  says nothing about health, so the dot must not imply any was checked (W4's "not checked" rule). */
const STATUS_LABEL: Record<McpServerStatus, string> = {
  idle: "Not checked yet", connected: "Connected", error: "Error", circuit_open: "Circuit open",
};
/** Binding note 1 (W5 review): mid-session token expiry surfaces as failing calls → circuit_open, and
 *  Retry is the one-click fix (it reconnects AND silently refreshes OAuth). The breaker also closes by
 *  itself once the server answers again, so the copy says that a wait is all it needs too. */
const CIRCUIT_OPEN_COPY = "This server's connection keeps failing. Realm tries it again on its own after a short wait; Retry tries now and refreshes the connection.";
const isAcpKind = (k: AgentKind) => k.startsWith("acp:");
/** How long a Test waits before it says the server is still starting, and offers to stop. Most
 *  servers answer well inside it; a first `npx -y` or `uvx` run is downloading the server first. */
export const MCP_STILL_STARTING_MS = 4_000;

/** One row of a server's env/header secrets being entered — new key/value pairs only. Existing keys are
 *  named (never their values, which Realm never receives back) so touching this section is an honest
 *  "replace everything below" rather than a merge nobody can verify. */
type SecretRow = { key: string; value: string };

/**
 * MCP servers, auth and per-space/per-tool policy — the **Connections** tab of the space page (born
 * in Plan 8 W5's settings sheet, promoted with it in Plan 12 W3), following the sibling panels'
 * idiom (`useApp`, `run()`, a `form settings-panel` root wrapping `.field` sections).
 *
 * Every state here has to say something, per the plan's honesty rule: a server with no cached tools
 * names the action that would get it some; a blocked circuit names its own fix; a secret field never
 * lets the user forget where the value is going.
 */
export function McpSection({ spaceId, titled = true }: { spaceId: string; titled?: boolean }) {
  const servers = useApp((s) => s.mcpServers);
  const sessions = useApp((s) => s.sessions);
  const refreshMcpServers = useApp((s) => s.refreshMcpServers);
  const clearMcpServers = useApp((s) => s.clearMcpServers);
  const openActivity = useApp((s) => s.openActivity);
  const run = useApp((s) => s.run);
  const [adding, setAdding] = useState(false);

  // Fetch on mount — since Plan 12 W3 that means the space page's Connections tab being shown.
  // Clearing first is deliberate — without it, opening Connections for a different space would flash
  // the PREVIOUS space's server rows (and a stale tools error that belongs to a server not even shown
  // here) until the fetch lands. `clearMcpServers(spaceId)` also records which space's panel is
  // mounted (the store's guard against slow responses and `mcp.changed` refetches landing elsewhere);
  // the cleanup un-records it.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- run/refreshMcpServers/clearMcpServers are stable store actions
  useEffect(() => {
    clearMcpServers(spaceId); run(() => refreshMcpServers(spaceId));
    return () => clearMcpServers(null);
  }, [spaceId]);

  // Same idiom as EnvironmentList's checkout list: this state only ever holds the active space's data,
  // so a Connections tab shown for a non-active space would show nothing here either — an existing,
  // accepted limitation of how `sessions`/`environments` are scoped, not something this section invents.
  const agentKinds = [...new Set(Object.values(sessions).filter((s) => s.spaceId === spaceId).map((s) => s.agentKind))].sort();

  return (
    <div className="form settings-panel">
      <div className="field">
        <div className="mcp-section-head">
          {/* Untitled where the page's own head already says "MCP servers". */}
          {titled && <span>MCP servers</span>}
          {/* Activity is still a sheet; it opens OVER the page (one sheet slot, ruling 4). */}
          <button type="button" className="btn-quiet" onClick={() => run(() => openActivity())}>Activity</button>
        </div>
        {servers.length === 0
          ? <p className="env-empty">No MCP servers yet — add one to give this space's agents tools.</p>
          : (
            // W4: the shared scope grouping — the same "This space" / "From <profile>" / "Everywhere"
            // sections the Library renders, over the same rows this list always held.
            <ScopeGroups listClassName="env-list"
              entries={servers.map((s) => ({ key: s.id, scope: s.scope, row: <McpServerRow key={s.id} spaceId={spaceId} server={s} /> }))} />
          )}
        {/* The form is a MODAL, not a block that unfolds in place.
            Adding a server is a real sequence — a name, a transport, a url or a command, headers,
            secrets — and it sat open in the middle of the page as if it were one more row. In a
            sheet it is a thing you start and finish, and the list behind it stops jumping by four
            hundred pixels every time someone presses the button. */}
        <div className="form-actions" style={{ justifyContent: "flex-start" }}>
          <button type="button" className="btn" onClick={() => setAdding(true)}>
            <Icon name="add" size={14} /> Add server
          </button>
        </div>
        {adding && (
          <Sheet title="Add an MCP server" onClose={() => setAdding(false)} width={560}>
            <McpServerForm spaceId={spaceId} onDone={() => setAdding(false)} />
          </Sheet>
        )}
        <RealmProviders spaceId={spaceId} />
        <SignInSwitch spaceId={spaceId} />
        {agentKinds.length > 0 && (
          <ul className="mcp-agent-notes">
            {agentKinds.map((k) => (
              <li key={k} className="muted">
                {mcpSupportNote(k)}
                {isAcpKind(k) ? " A build without http MCP support gets no tools." : ""}
              </li>
            ))}
          </ul>
        )}
        {/* W5's rule, kept over ours: the storage disclosure is a property of the servers this tab
            already lists, not only of a form that happens to be open — so it is on screen whenever the
            tab is, and the copy at each secret field (SecretsFields) is in addition to it, not instead. */}
        <p className="settings-note">{MCP_SECRET_STORAGE_NOTE}</p>
      </div>
    </div>
  );
}

/**
 * Realm-native gateway toolsets (`realm-browser`, `realm-agent`), rendered as rows like the servers
 * above but honestly different: no status dot (they are in-process — there is no connection to have
 * checked), no editor, no scope moves (they are code, not config — the same in every profile), just
 * this space's switch.
 *
 * The rows are built from whatever the gateway reports, so a provider added in app.ts appears here
 * without a line of work — which is also why the hint below does not say "on by default" flatly any
 * more. Three of them are not: `realm-computer`, `realm-vm` and `realm-app` start off, and the hint
 * names the property they share rather than listing them, so it stays true as the list grows.
 *
 * The switch is what the space ASKED for. A provider that needs something this Mac may not have —
 * the simulator tools, without Xcode or Android Studio — also reports what HAPPENED (`offered`), and
 * where the two differ the row shows that instead of a switch claiming otherwise.
 */
function RealmProviders({ spaceId }: { spaceId: string }) {
  const providers = useApp((s) => s.mcpProviders);
  const setMcpProviderEnabled = useApp((s) => s.setMcpProviderEnabled);
  const run = useApp((s) => s.run);
  if (providers.length === 0) return null;
  return (
    <div className="field">
      <span>Realm's own tools</span>
      <p className="settings-hint">Built into Realm and served through the same gateway — they run under Realm's own permission flow, not as a process you configured. The switch is this space's. Most are on by default; the ones that reach outside a pane Realm made — other Mac apps, another machine, Realm's own interface — start off.</p>
      <ul className="env-list">
        {providers.map((p) => (
          <li key={p.name} className="env-row mcp-row">
            <div className="env-main">
              <span className="env-name">{p.name}</span>
              <span className="env-kind">Built-in</span>
            </div>
            <div className="env-actions">
              {p.offered === true ? (
                <label className="mcp-enable">
                  <input type="checkbox" role="switch" className="switch" aria-label={`Provider ${p.name} in this space`} checked={p.enabled}
                    onChange={(e) => run(() => setMcpProviderEnabled(spaceId, p.name, e.target.checked))} />
                  Enabled
                </label>
              ) : (
                /* What actually happened, where the switch would be. A switch here reads "Enabled" over
                   tools that do nothing on this Mac, so the row says why instead — and tells the two
                   reasons apart, because one resolves itself in a moment and the other waits on an
                   install. The space's choice is kept either way; the switch comes back as it was.
                   Dim text rather than a warning pill: on a Mac that will never have Xcode this row
                   says it on every visit, and that is a fact about the Mac, not a fault in Realm. */
                <span className="mcp-provider-state" data-state={p.offered === null ? "checking" : "missing"}
                  title={p.offered === false ? `This space's switch is kept, and comes back as it was once ${p.needs ?? "what it needs"} is on this Mac.` : undefined}>
                  {p.offered === null ? "Checking…" : p.needs ? `Needs ${p.needs}` : "Not available on this Mac"}
                </span>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function McpServerRow({ spaceId, server }: { spaceId: string; server: McpServer }) {
  const run = useApp((s) => s.run);
  const setMcpEnabled = useApp((s) => s.setMcpEnabled);
  const setMcpShowViews = useApp((s) => s.setMcpShowViews);
  const setMcpStopWhenIdle = useApp((s) => s.setMcpStopWhenIdle);
  const removeMcpServer = useApp((s) => s.removeMcpServer);
  const retryMcpServer = useApp((s) => s.retryMcpServer);
  const testMcpServer = useApp((s) => s.testMcpServer);
  const cancelMcpTest = useApp((s) => s.cancelMcpTest);
  const promoteMcpServer = useApp((s) => s.promoteMcpServer);
  const demoteMcpServer = useApp((s) => s.demoteMcpServer);
  const openProfilePage = useApp((s) => s.openProfilePage);
  const profiles = useApp((s) => s.profiles);
  const space = useApp((s) => s.spaces.find((x) => x.id === spaceId));
  const [editing, setEditing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmMove, setConfirmMove] = useState(false);
  const [test, setTest] = useState<McpTestResult | "testing" | "starting" | null>(null);
  const waiting = test === "testing" || test === "starting";
  useEffect(() => {
    if (test !== "testing") return;
    const t = setTimeout(() => setTest((now) => (now === "testing" ? "starting" : now)), MCP_STILL_STARTING_MS);
    return () => clearTimeout(t);
  }, [test]);

  const endpoint = server.transport === "stdio" ? [server.command, ...server.args].filter(Boolean).join(" ") : server.url;
  // MCP Apps: a server whose tools draw their results in views of their own. Read off the cached
  // tools, so the row says so before anything has connected this launch.
  const hasViews = server.tools.some((t) => t.view);
  // Inherited = defined at the profile (§2's contract): toggleable here (the per-space override — the
  // same setEnabled wire, routed server-side), never editable in place. The editor still opens, but as
  // "Edit in profile": the SAME McpServerForm, wearing a banner that names the defining scope — mcp.update
  // edits the one row every profile space shares, and the user must know that before saving.
  const inherited = server.scope.kind === "profile";
  const profileId = server.scope.kind === "profile" ? server.scope.profileId : space?.profileId;
  const profileName = profiles.find((p) => p.id === profileId)?.name ?? "profile";

  // W5's live check, kept through the merge: the status dot is the HUB's steady-state opinion, which
  // says nothing useful right after an edit (still `idle`) or once a breaker has tripped. Test dials
  // the upstream server directly and answers "is what I just typed reachable at all". Local state, not
  // the store — a probe result belongs to the row the user clicked, and is stale the moment they edit.
  const runTest = () => {
    setTest("testing");
    run(async () => {
      try { setTest(await testMcpServer(server.id)); }
      catch (e) { setTest({ reached: false, detail: e instanceof Error ? e.message : String(e) }); throw e; }
    });
  };

  return (
    <li className="env-row mcp-row">
      <div className="env-main">
        <span className="env-name">{server.name}</span>
        <span className="env-kind">{server.transport}</span>
        {hasViews && <span className="env-kind" title="Its tools draw their results in views of their own, shown under the call and openable as a tab.">Views</span>}
        <span className="mcp-state" data-state={server.status}>{STATUS_LABEL[server.status]}</span>
        {/* The hub status only says whether calls currently succeed — it says nothing about auth,
            so a server needing reauth otherwise looks completely normal until Edit is opened. */}
        {server.authKind === "oauth" && server.oauthStatus === "reconnect_needed" && (
          <span className="mcp-reauth-badge">Needs reauth</span>
        )}
      </div>
      <div className="env-meta">
        <code className="env-path">{endpoint || "(no endpoint set)"}</code>
        {/* `detail` is built server-side from things that cannot be secrets (see live-check.ts), so it
            renders verbatim — same rule as the tools error below. */}
        {test && <span className="mcp-test" data-waiting={waiting || undefined} data-reached={!waiting && test.reached ? "true" : undefined}>
          {test === "testing" ? "Testing…"
            : test === "starting" ? "Still starting — a first run of npx or uvx downloads the server before it answers."
            : test.detail}
        </span>}
      </div>
      <div className="env-actions">
        <label className="mcp-enable">
          {/* Always the per-space wire, whatever the scope: for an inherited server the server side
              flips this space's override, never the defining scope's state (the named W4 mutant). */}
          <input type="checkbox" role="switch" className="switch" checked={server.enabled}
            title={inherited ? `Defined in ${profileName} — this switch is this space's override.` : undefined}
            onChange={(e) => run(() => setMcpEnabled(spaceId, server.id, e.target.checked))} />
          Enabled
        </label>
        {waiting
          ? <button type="button" className="btn-quiet" onClick={() => run(() => cancelMcpTest(server.id))}>Cancel</button>
          : <button type="button" className="btn-quiet" onClick={runTest}>Test</button>}
        {/* Never a bare "Edit" on an inherited row — in-place editing is the mutant §2 forbids. Since
            Plan 14 W2 the defining scope has a real page, so "Edit in profile" JUMPS there (primary);
            the banner-wearing inline form survives as the fallback behind "Edit here…" — the same
            form, opened AS the profile's, for when leaving the tab mid-thought isn't worth it. */}
        {inherited && !editing && (
          <button type="button" className="btn-quiet" onClick={() => openProfilePage("connections")}>Edit in profile</button>
        )}
        <button type="button" className="btn-quiet" onClick={() => setEditing((v) => !v)}>
          {editing ? "Close" : inherited ? "Edit here…" : "Edit"}
        </button>
        {!confirmMove && (
          <button type="button" className="btn-quiet" onClick={() => setConfirmMove(true)}>
            {inherited ? "Move to this space…" : "Move to profile…"}
          </button>
        )}
        {confirmDelete
          ? <>
              {/* Removal always acts at the defining scope; for an inherited row that reach is named. */}
              {inherited && <span className="muted">Removes it for every space of {profileName}.</span>}
              <button type="button" className="btn-quiet" onClick={() => setConfirmDelete(false)}>Cancel</button>
              <button type="button" className="btn-quiet danger" onClick={() => run(() => removeMcpServer(server.id))}>Remove</button>
            </>
          : <button type="button" className="btn-quiet" onClick={() => setConfirmDelete(true)}>Remove…</button>}
      </div>
      {confirmMove && (
        <MoveScopeConfirm direction={inherited ? "demote" : "promote"} name={server.name} profileName={profileName}
          onCancel={() => setConfirmMove(false)}
          onConfirm={() => { setConfirmMove(false); run(() => (inherited ? demoteMcpServer : promoteMcpServer)(spaceId, server.id)); }} />
      )}
      {/* The server's own switches, not this space's — a view is the vendor's drawing, and whether to
          see it is a choice about the vendor; whether its process may stop is a choice about the
          process — so they sit on a line of their own, apart from Enabled, whose scope is the space. */}
      {(hasViews || server.stopWhenIdle !== undefined) && (
        <div className="mcp-views">
          {hasViews && (
            <label className="mcp-enable" title={`Whether Realm shows ${server.name}'s views, in every space. Off, its tools answer in text only.`}>
              <input type="checkbox" role="switch" className="switch" aria-label={`Show ${server.name}'s views`} checked={server.showViews}
                onChange={(e) => run(() => setMcpShowViews(server.id, e.target.checked))} />
              Show views
            </label>
          )}
          {server.stopWhenIdle !== undefined && (
            <label className="mcp-enable" title={`Whether Realm stops ${server.name} after Settings ▸ RAM's idle window without a call, and starts it again on the next. Off by default for a server that holds a browser or a device, which stopping would lose.`}>
              <input type="checkbox" role="switch" className="switch" aria-label={`Stop ${server.name} when idle`} checked={server.stopWhenIdle}
                onChange={(e) => run(() => setMcpStopWhenIdle(server.id, e.target.checked))} />
              Stop when idle
            </label>
          )}
        </div>
      )}
      {server.status === "circuit_open" && (
        <div className="mcp-circuit">
          <span>{CIRCUIT_OPEN_COPY}</span>
          <button type="button" className="btn-quiet" onClick={() => run(() => retryMcpServer(server.id))}>Retry</button>
        </div>
      )}
      {editing && <McpServerForm spaceId={spaceId} server={server} onDone={() => setEditing(false)}
        scopeNote={inherited ? `Defined in ${profileName}. Changes here apply to every space of ${profileName}.` : undefined} />}
      {server.enabled && <McpToolsPolicy spaceId={spaceId} server={server} />}
    </li>
  );
}

/** Under an enabled server: its cached tools as an allowlist, plus the one action that populates them. */
function McpToolsPolicy({ spaceId, server }: { spaceId: string; server: McpServer }) {
  const run = useApp((s) => s.run);
  const setMcpAllowedTools = useApp((s) => s.setMcpAllowedTools);
  const refreshMcpTools = useApp((s) => s.refreshMcpTools);
  const toolsError = useApp((s) => s.mcpToolsError[server.id] ?? null);

  const allowed = server.allowedTools; // null = every cached tool allowed
  const isAllowed = (name: string) => allowed === null || allowed.includes(name);

  const toggle = (name: string, checked: boolean) => {
    const universe = server.tools.map((t) => t.name);
    const next = new Set(allowed ?? universe);
    if (checked) next.add(name); else next.delete(name);
    // All-checked collapses back to null — the same "every cached tool allowed" state a server nobody
    // has narrowed already has, rather than an explicit list that happens to equal the full set.
    const explicit = universe.every((n) => next.has(n)) ? null : universe.filter((n) => next.has(n));
    run(() => setMcpAllowedTools(spaceId, server.id, explicit));
  };

  return (
    <div className="mcp-tools">
      <div className="mcp-tools-head">
        <span className="env-kind">Tools</span>
        <button type="button" className="btn-quiet" onClick={() => run(() => refreshMcpTools(server.id))}>Refresh tools</button>
      </div>
      {/* A connect failure is a RESULT (mcp.tools.list's `error`), not a thrown RPC error — and the
          text is already sanitized server-side, so it renders verbatim, never re-parsed. */}
      {toolsError && <p className="mcp-error">{toolsError}</p>}
      {server.tools.length === 0
        ? <p className="env-empty">Not connected yet — Refresh tools to connect.</p>
        : (
          <ul className="mcp-tool-list">
            {server.tools.map((t) => (
              <li key={t.name}>
                <label>
                  <input type="checkbox" className="checkbox" checked={isAllowed(t.name)} onChange={(e) => toggle(t.name, e.target.checked)} />
                  <span className="mcp-tool-name">{t.name}</span>
                  {t.appOnly && <span className="env-kind" title="Only this server's own view calls it, on your click. The agent is never shown it.">For its view</span>}
                </label>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}

const emptyRows: SecretRow[] = [];

/** Add/edit form: the W2 fields (name, transport, endpoint, secrets) plus auth. `server` present = edit;
 *  absent = a fresh add. Self-contained on purpose — everything the form needs to reason about (dirty
 *  URL, oauth vs key, existing key names) lives in this one component. */
export function McpServerForm({ spaceId, server, onDone, scopeNote, initial }: { spaceId: string; server?: McpServer; onDone: (added?: McpServer) => void;
  /** A fresh add that starts from an address someone pasted: a remote server at that URL. */
  initial?: { url: string };
  /** Set when this form is the DEFINING scope's editor opened from an inheriting space ("Edit in
   *  profile"): one sentence naming the scope and the reach of a save. Rendered first — the user must
   *  read it before any field. */
  scopeNote?: string }) {
  const run = useApp((s) => s.run);
  const addMcpServer = useApp((s) => s.addMcpServer);
  const updateMcpServer = useApp((s) => s.updateMcpServer);

  const [name, setName] = useState(server?.name ?? "");
  const [transport, setTransport] = useState<McpTransport>(server?.transport ?? (initial ? "http" : "stdio"));
  const [command, setCommand] = useState(server?.command ?? "");
  const [argsText, setArgsText] = useState((server?.args ?? []).join(" "));
  const [url, setUrl] = useState(server?.url ?? initial?.url ?? "");
  const [authChoice, setAuthChoice] = useState<"key" | "oauth">("key");
  const [secretRows, setSecretRows] = useState<SecretRow[]>(emptyRows);

  const isOauthRow = server?.authKind === "oauth";
  // Binding note 3: a URL or transport edit on an OAuth-connected server silently disconnects it
  // server-side — this has to be said BEFORE the user saves, not discovered after. Trimmed so the
  // comparison matches what actually gets sent on submit (untrimmed whitespace must not read as clean).
  const dirtyUrlOrTransport = !!server && isOauthRow && (transport !== server.transport || url.trim() !== server.url);

  // W5's check, kept: the name is what every agent keys the server by on the wire (a TOML bare key for
  // Codex), so a name the wire would reject has to be refused HERE — the RPC would reject it anyway,
  // but as a red error banner that never names the field that caused it.
  const nameOk = McpServerNameSchema.safeParse(name.trim()).success;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!nameOk) return;
    const secrets = Object.fromEntries(secretRows.filter((r) => r.key.trim()).map((r) => [r.key.trim(), r.value]));
    run(async () => {
      if (server) {
        const patch: Parameters<typeof updateMcpServer>[0] = { id: server.id, spaceId, name: trimmed, transport };
        if (transport === "stdio") { patch.command = command.trim(); patch.args = argsText.split(/\s+/).filter(Boolean); }
        else { patch.url = url.trim(); }
        // Omitted entirely unless at least one row actually named a key: mcp.update REPLACES the whole
        // map, and `secrets` built from rows that are all blank is `{}` — sending that would wipe every
        // stored key. Gating on the built object (not `secretRows.length`) is what keeps a stray
        // "+ Add key" click with nothing typed from being a silent delete-everything.
        if (Object.keys(secrets).length > 0) { if (transport === "stdio") patch.env = secrets; else patch.headers = secrets; }
        await updateMcpServer(patch);
      } else {
        const patch: Parameters<typeof addMcpServer>[0] = { spaceId, name: trimmed, transport };
        if (transport === "stdio") { patch.command = command.trim(); patch.args = argsText.split(/\s+/).filter(Boolean); patch.env = secrets; }
        else { patch.url = url.trim(); if (authChoice === "key") patch.headers = secrets; }
        onDone(await addMcpServer(patch));
        return;
      }
      onDone();
    });
  };

  return (
    <form className="form mcp-form" onSubmit={submit}>
      {scopeNote && <p className="settings-note scope-note">{scopeNote}</p>}
      <label className="field"><span>Name</span>
        <input aria-label="Server name" value={name} onChange={(e) => setName(e.target.value)} required />
      </label>
      {name.trim().length > 0 && !nameOk && <p className="mcp-error">
        {name.trim().length > MCP_SERVER_NAME_MAX ? `At most ${MCP_SERVER_NAME_MAX} characters.` : "Letters, digits, underscore or hyphen only."}
      </p>}
      <label className="field"><span>Transport</span>
        <select aria-label="Transport" value={transport} onChange={(e) => setTransport(e.target.value as McpTransport)}>
          <option value="stdio">stdio</option>
          <option value="http">http</option>
          <option value="sse">sse</option>
        </select>
      </label>
      {/* Hoisted ABOVE the transport branch (spec review defect 1): an oauth row's warning and its
          Connect/Disconnect/Reconnect controls describe the STORED row, not whatever transport happens
          to be selected in this pending edit — so they must survive the user flipping the Transport
          select to stdio, not disappear along with the (rightly hidden) headers form. */}
      {server && isOauthRow && (
        <>
          {dirtyUrlOrTransport && (
            <p className="mcp-warning">Changing the URL or transport disconnects this server's OAuth connection — you will need to reconnect.</p>
          )}
          <McpOauthControls server={server} />
        </>
      )}
      {transport === "stdio"
        ? <>
            <label className="field"><span>Command</span>
              <input aria-label="Command" value={command} onChange={(e) => setCommand(e.target.value)} />
            </label>
            <label className="field"><span>Arguments</span>
              <input aria-label="Arguments" value={argsText} onChange={(e) => setArgsText(e.target.value)} placeholder="space-separated" />
            </label>
            {/* Never the forbidden cell: an oauth row switched (even mid-edit, unsaved) to stdio must
                not suddenly offer an env-var key form for a server that authenticates via OAuth. */}
            {!isOauthRow && (
              <SecretsFields label="Environment variables" existingKeys={server?.envKeys ?? []} rows={secretRows} setRows={setSecretRows} />
            )}
          </>
        : <>
            <label className="field"><span>URL</span>
              <input aria-label="Server URL" value={url} onChange={(e) => setUrl(e.target.value)} />
            </label>
            {!server && (
              <div className="field"><span>Authentication</span>
                <div className="mcp-auth-choice" role="radiogroup" aria-label="Authentication">
                  <label><input type="radio" name="mcp-auth" checked={authChoice === "key"} onChange={() => setAuthChoice("key")} /> API key headers</label>
                  <label><input type="radio" name="mcp-auth" checked={authChoice === "oauth"} onChange={() => setAuthChoice("oauth")} /> OAuth</label>
                </div>
              </div>
            )}
            {(server ? !isOauthRow : authChoice === "key") && (
              <SecretsFields label="Headers" existingKeys={server?.headerKeys ?? []} rows={secretRows} setRows={setSecretRows} />
            )}
            {!server && authChoice === "oauth" && (
              <p className="muted">Save this server, then open Edit to Connect and authorize.</p>
            )}
            {/* The offer to switch TO oauth — only for an existing, not-yet-oauth remote server. An
                oauth row's own controls are the hoisted block above, shown regardless of transport. */}
            {server && !isOauthRow && <McpOauthControls server={server} />}
          </>}
      <div className="form-actions">
        <button type="button" className="btn-quiet" onClick={() => onDone()}>Cancel</button>
        {/* "Add", not "Add server": the sheet is titled "Add an MCP server", and a submit that repeats
            its own dialog's title is the second half of a sentence nobody is reading twice. */}
        <button type="submit" className="btn primary" disabled={!nameOk}>{server ? "Save" : "Add"}</button>
      </div>
    </form>
  );
}

/**
 * Binding note 4: `MCP_SECRET_STORAGE_NOTE` has to be visible wherever a secret is entered — this is
 * that surface, always rendered whenever the field itself is on screen, whether or not any row is
 * filled in yet.
 *
 * Existing key NAMES are shown for context, but their values never come back from the server (they are
 * write-only), so this can only ever be a "set/replace" affordance: `mcp.update`/`mcp.add` replace the
 * whole map, and this component has no way to resend a value it was never given. Touching this section
 * at all means re-entering every key the user wants to keep — the hint says so.
 */
function SecretsFields({ label, existingKeys, rows, setRows }: { label: string; existingKeys: string[]; rows: SecretRow[]; setRows: (r: SecretRow[]) => void }) {
  const addRow = () => setRows([...rows, { key: "", value: "" }]);
  const updateRow = (i: number, patch: Partial<SecretRow>) => setRows(rows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  const removeRow = (i: number) => setRows(rows.filter((_, idx) => idx !== i));
  return (
    <div className="field mcp-secrets">
      <span>{label}</span>
      {existingKeys.length > 0 && (
        <p className="mcp-secret-hint">
          Currently set: {existingKeys.join(", ")}. Typing at least one key below replaces the whole set
          for this server — anything not listed is removed. Leaving every row blank (or adding none)
          keeps the current keys exactly as they are.
        </p>
      )}
      {rows.map((row, i) => (
        <div className="mcp-secret-row" key={i}>
          <input aria-label={`${label} key`} value={row.key} onChange={(e) => updateRow(i, { key: e.target.value })} placeholder="KEY" />
          <input aria-label={`${label} value`} type="password" value={row.value} onChange={(e) => updateRow(i, { value: e.target.value })} placeholder="value" />
          <button type="button" className="btn-quiet" aria-label={`Remove ${label} row ${i + 1}`} onClick={() => removeRow(i)}><Icon name="close" size={12} /></button>
        </div>
      ))}
      <div className="form-actions" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="btn-quiet" onClick={addRow}>+ Add key</button>
      </div>
      <p className="mcp-secret-note">{MCP_SECRET_STORAGE_NOTE}</p>
    </div>
  );
}

/**
 * Binding note 2: `authKind` and `oauthStatus` answer different questions. `authKind !== "oauth"` offers
 * OAuth as something to switch TO (the key form stays visible beside it — see the caller). Once
 * `authKind === "oauth"`, this is the ONLY auth control rendered for the row (the caller never shows the
 * key form alongside it) — `reconnect_needed` renders "Reconnect" with a warning, never the key form.
 */
function McpOauthControls({ server }: { server: McpServer }) {
  const run = useApp((s) => s.run);
  const beginMcpSignIn = useApp((s) => s.beginMcpSignIn);
  const disconnectMcpOauth = useApp((s) => s.disconnectMcpOauth);
  // Open = the sheet of other ways in; `reason` set when Connect could not start a browser sign-in.
  const [signIn, setSignIn] = useState<{ reason?: string } | null>(null);
  const [refused, setRefused] = useState<string | null>(null);

  const connect = () => run(async () => {
    setRefused(null);
    const started = await beginMcpSignIn(server.id);
    // The renderer opens it; main's window-open handler routes it to the system browser
    // (apps/desktop/src/main/index.ts's setWindowOpenHandler), by name, whatever Settings says links
    // open in: a sign-in wants the cookies the person's own browser keeps.
    if (started.kind === "browser") window.open(started.authUrl, SYSTEM_BROWSER_FRAME);
    else if (started.kind === "choose") setSignIn({ reason: started.reason });
    else if (started.kind === "refused") setRefused(started.reason);
  });
  // The sheet behind "Use a token instead" takes a client ID of the person's own, and only a row
  // that is not on OAuth yet offers it.
  const followUp = <>
    {refused && <p className="mcp-error" role="status">{refused}</p>}
    {refused && server.authKind !== "oauth" && <p className="mcp-hint">If you have a client ID of your own for it, add it under Use a token instead.</p>}
    {signIn && <McpSignInSheet server={server} reason={signIn.reason} onClose={() => setSignIn(null)} />}
  </>;

  if (server.authKind !== "oauth") {
    return (
      <div className="field"><span>OAuth</span>
        <div className="form-actions" style={{ justifyContent: "flex-start" }}>
          <button type="button" className="btn-quiet" onClick={connect}>Connect via OAuth instead</button>
          {/* Any remote server that takes a bearer can be given one, sealed, instead of a header. */}
          <button type="button" className="btn-quiet" onClick={() => setSignIn({})}>Use a token instead</button>
        </div>
        {followUp}
      </div>
    );
  }
  if (server.oauthStatus === "reconnect_needed") {
    return (
      <div className="field"><span>OAuth</span>
        <p className="mcp-warning">This connection needs to be reauthorized before this server will work again.</p>
        <div className="form-actions" style={{ justifyContent: "flex-start" }}>
          <button type="button" className="btn-quiet" onClick={connect}>Reconnect</button>
        </div>
        {followUp}
      </div>
    );
  }
  if (server.oauthStatus === "connected") {
    return (
      <div className="field"><span>OAuth</span>
        <p className="muted">{CONNECTED_VIA[server.oauthVia ?? "browser"]}</p>
        <div className="form-actions" style={{ justifyContent: "flex-start" }}>
          <button type="button" className="btn-quiet" onClick={() => run(() => disconnectMcpOauth(server.id))}>Disconnect</button>
        </div>
      </div>
    );
  }
  // authKind is "oauth" (a flow was started) but oauthStatus is still "unconfigured" — abandoned browser tab.
  return (
    <div className="field"><span>OAuth</span>
      <div className="form-actions" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="btn-quiet" onClick={connect}>Connect</button>
      </div>
      {followUp}
    </div>
  );
}

/** Where the token in use came from — what to fix when it stops working. */
const CONNECTED_VIA: Record<NonNullable<McpServer["oauthVia"]>, string> = {
  browser: "Connected.",
  cli: "Connected with the GitHub CLI's sign-in.",
  device: "Connected with a code entered on GitHub.",
  token: "Connected with a pasted token.",
};

/**
 * Whether Realm may finish a sign-in it started — including the click on Authorize.
 *
 * Here rather than in Settings because it is a per-SPACE decision, and this panel is the one surface
 * that already mounts for a single space; an app-level page would have to grow a space picker to ask
 * a question this tab already knows the answer to.
 *
 * Off is the real default and the copy says what off MEANS, because a switch whose label only
 * describes the on state leaves a reader guessing whether the feature works at all without it. It
 * does: Realm opens the terminal, runs the login, and puts the consent page in front of them either
 * way. The switch decides only who presses the button.
 */
function SignInSwitch({ spaceId }: { spaceId: string }) {
  const spaceSignInEnabled = useApp((s) => s.spaceSignInEnabled);
  const setSpaceSignInEnabled = useApp((s) => s.setSpaceSignInEnabled);
  const run = useApp((s) => s.run);
  const [enabled, setEnabled] = useState<boolean | null>(null);

  // Loaded per space, for the reason the store action gives. Null until it lands: rendering a switch
  // as OFF while its real value is still in flight is a claim about a permission, and it would flip
  // under the pointer a moment later.
  useEffect(() => {
    let live = true;
    void spaceSignInEnabled(spaceId).then((v) => { if (live) setEnabled(v); }).catch(() => { if (live) setEnabled(false); });
    return () => { live = false; };
  }, [spaceId, spaceSignInEnabled]);

  if (enabled === null) return null;
  return (
    <div className="field">
      <span>Approve agent CLI logins</span>
      <p className="settings-hint">
        When an agent CLI is signed out, Realm can open a terminal, run its login command and open the
        sign-in page in a pane. It stops there: approving the sign-in is yours. Turn this on and Realm
        will also press Approve — but only on the page it opened, from a login it started itself, for
        a few minutes.
      </p>
      <label className="mcp-enable">
        <input type="checkbox" role="switch" className="switch" aria-label="Approve agent CLI logins in this space"
          checked={enabled}
          onChange={(e) => {
            const next = e.target.checked;
            setEnabled(next); // answer the gesture now; the write is the slow part
            run(async () => {
              try { await setSpaceSignInEnabled(spaceId, next); }
              catch (err) { setEnabled(!next); throw err; } // put the switch back rather than lie
            });
          }} />
        Approve logins Realm started
      </label>
    </div>
  );
}
