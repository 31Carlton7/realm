// Goal became a mode beside Build, Plan and Ask, one at a time. A session saved in Plan or Ask with
// a goal not yet finished reopens in Goal, on the permission that asks each time. Idempotent: the
// second run finds no session left in a read-only mode with such a goal.
/** The computer a session's turns run on (`Session.host`): 'local' for this Mac, or a cloud host's id.
 *  Every session before it ran here. */
const sessionHostMigration = "ALTER TABLE sessions ADD COLUMN host TEXT NOT NULL DEFAULT 'local';";

/** The CLI account a cloud host was made on (`cloud_hosts.account`): a gcloud account email, an AWS
 *  account id or a Blaxel workspace. Null for a host made before it, until that provider's account is
 *  disconnected and the host is counted as made on it. */
const cloudHostAccountMigration = "ALTER TABLE cloud_hosts ADD COLUMN account TEXT;";

/** The account Realm stores that a cloud host was made on (`cloud_hosts.account_id`, a
 *  `CloudStoredAccount.id`). Null for a host made with the CLI's own sign-in, every host before it. */
const cloudHostAccountIdMigration = "ALTER TABLE cloud_hosts ADD COLUMN account_id TEXT;";

const goalModeMigration = `
  UPDATE sessions SET permission_mode = 'default'
  WHERE permission_mode IN ('plan', 'ask')
    AND id IN (SELECT session_id FROM session_goals WHERE status IN ('active', 'paused', 'blocked', 'budget_limited'));
`;

/** Settings ▸ Dictation ▸ Clean up dictation is gone: dictation is always tidied, on the Mac, by
 *  `cleanDictation`. Its switch comes out of the dictation row, which keeps the microphone. Guarded by
 *  `json_valid`, so a row that is not JSON is left as it is, and a no-op once the key is gone. */
const dropDictationCleanUpMigration = `
  UPDATE settings SET value_json = json_remove(value_json, '$.cleanUp')
  WHERE key = 'ui.voice'
    AND CASE WHEN json_valid(value_json) THEN json_type(value_json, '$.cleanUp') IS NOT NULL ELSE 0 END;
`;

/** Terminal view now names Realm's own terminal-style transcript, and the agent's own TUI that held
 *  the name is Native terminal (`SESSION_VIEWS`). A default or a session's choice stored as `terminal`
 *  before that meant the TUI, so it moves to `native` and nobody's sessions change kind. The overrides
 *  row is rebuilt value by value, keeping every other entry's JSON as it was: json_each hands an
 *  object or array back as JSON already, but a boolean or null as a number or nothing. Guarded by
 *  `json_valid` and a remaining `terminal`, so a second run finds nothing to do. */
const nativeTerminalViewMigration = `
  UPDATE settings SET value_json = '"native"' WHERE key = 'sessions.view' AND value_json = '"terminal"';
  UPDATE settings SET value_json = (
    SELECT json_group_object(key, CASE
      WHEN value = 'terminal' THEN 'native'
      WHEN type IN ('true', 'false', 'null') THEN json(type)
      ELSE value END)
    FROM json_each(settings.value_json))
  WHERE key = 'sessions.viewOverrides'
    AND CASE WHEN json_valid(value_json) THEN json_type(value_json) = 'object' ELSE 0 END
    AND EXISTS (SELECT 1 FROM json_each(settings.value_json) WHERE value = 'terminal');
`;

/** The seq of a session's newest plan: its last `plan` event or top-level `TodoWrite` call
 *  (`sessions.plan_seq`, 0 for none). `SessionEventsStore.append` keeps it current, so a sub-agent
 *  row's progress is one indexed read instead of a scan of every tool call in the log: on a
 *  20,000-event lead with no TodoWrite that scan inflated every compressed call and took 280 ms.
 *  The backfill does that scan once per session, here. */
const sessionPlanSeqMigration = "ALTER TABLE sessions ADD COLUMN plan_seq INTEGER NOT NULL DEFAULT 0;";
const sessionPlanSeqBackfill = `
  UPDATE sessions SET plan_seq = max(
    COALESCE((SELECT seq FROM session_events WHERE session_id = sessions.id AND type = 'plan' ORDER BY seq DESC LIMIT 1), 0),
    COALESCE((SELECT call.seq FROM session_events call LEFT JOIN event_tool_names tn ON tn.seq = call.seq
      WHERE call.session_id = sessions.id AND call.type = 'tool_call'
        AND COALESCE(tn.tool, json_extract(CASE WHEN typeof(call.payload_json) = 'blob' THEN realm_event_payload(call.payload_json) ELSE call.payload_json END, '$.name')) = 'TodoWrite'
        AND COALESCE(json_extract(CASE WHEN typeof(call.payload_json) = 'blob' THEN realm_event_payload(call.payload_json) ELSE call.payload_json END, '$.parentToolUseId'), '') = ''
      ORDER BY call.seq DESC LIMIT 1), 0));
`;

/** An incognito browser tab (3.1, `BrowserSchema.incognito`). */
const browsersIncognitoMigration = "ALTER TABLE browsers ADD COLUMN incognito INTEGER NOT NULL DEFAULT 0;";

/** The Documents strip's pinned tabs (3.1, `DocumentWorkspaceSchema.pinnedPaths`), beside the tabs. */
const documentsPinnedMigration = "ALTER TABLE document_workspaces ADD COLUMN pinned_paths_json TEXT NOT NULL DEFAULT '[]';";

/** Computers Realm sets up and reaches over SSH (3.2). Each `cloud_hosts` column is its own ALTER, so `migrationAdds` can
 *  skip one a home already has. `driver` is the registry id the row is driven by; every row before it
 *  is driven by its provider's driver. The JSON columns hold no secret or key material. */
const cloudHostDriverMigration = "ALTER TABLE cloud_hosts ADD COLUMN driver TEXT;";
const cloudHostDriverBackfill = "UPDATE cloud_hosts SET driver = provider WHERE driver IS NULL;";
const cloudHostOptionsMigration = "ALTER TABLE cloud_hosts ADD COLUMN options_json TEXT;";
const cloudHostSshMigration = "ALTER TABLE cloud_hosts ADD COLUMN ssh_json TEXT;";
const cloudHostKeyMigration = "ALTER TABLE cloud_hosts ADD COLUMN host_key_fp TEXT;";
const cloudHostOsMigration = "ALTER TABLE cloud_hosts ADD COLUMN os TEXT;";
const cloudHostArchMigration = "ALTER TABLE cloud_hosts ADD COLUMN arch TEXT;";
const cloudHostRemotePortMigration = "ALTER TABLE cloud_hosts ADD COLUMN remote_port INTEGER;";
/** not-set-up | setting-up | ready | failed | needs-update. No row before it has had Realm set up on it. */
const cloudHostSetupStateMigration = "ALTER TABLE cloud_hosts ADD COLUMN setup_state TEXT NOT NULL DEFAULT 'not-set-up';";
const cloudHostLabelsMigration = "ALTER TABLE cloud_hosts ADD COLUMN labels_json TEXT;";
const cloudHostRunningSinceMigration = "ALTER TABLE cloud_hosts ADD COLUMN running_since INTEGER;";
/** A session on another computer: the project there it runs in (`HostProject`, as JSON), or null. */
const sessionHostProjectMigration = "ALTER TABLE sessions ADD COLUMN host_project_json TEXT;";
/** 1 once a failed create's provider, asked for the machine by name, said it has none. A failed row
 *  from before it may have been made. */
const cloudHostNeverMadeMigration = "ALTER TABLE cloud_hosts ADD COLUMN never_made INTEGER NOT NULL DEFAULT 0;";
/** Computers set up before setup recorded how they are reached. Every computer setup runs on is
 *  reached through its SSH tunnel. */
const cloudHostTunnelBackfill = `UPDATE cloud_hosts SET endpoint_json = '{"kind":"ssh-tunnel"}'
  WHERE endpoint_json IS NULL AND setup_state IN ('ready', 'needs-update', 'rolled-back');`;
/** 1 for a session another machine made through its access token: a Mac's link to this computer. Work
 *  such a session starts on its own here never shows on that Mac (`refuseThroughLink`). */
const sessionThroughLinkMigration = "ALTER TABLE sessions ADD COLUMN made_through_link INTEGER NOT NULL DEFAULT 0;";
/** How far the source's transcript had got when a fork or side chat was made of it (`forkedFrom`); the
 *  source itself is `dispatched_by_session_id`. Null for every other session. */
const sessionForkedFromSeqMigration = "ALTER TABLE sessions ADD COLUMN forked_from_seq INTEGER;";

/** Views the agent wrote that Realm keeps: opened as a tab, or holding state they saved
 *  (`store/agent-views.ts`). Keyed by session and view; the rows go with their session. */
export const agentViewsMigration = `
  CREATE TABLE IF NOT EXISTS agent_views (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    ref TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    source TEXT NOT NULL,
    state_json TEXT,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (session_id, id));
`;

/** Views saved to the Library (`store/library-views.ts`): a copy per profile, never a file. The session it
 *  came from is read through a join, so it is named while it exists and the copy outlives it. One copy per
 *  view, so saving twice is one item.
 *  Exported so its test finds it wherever it stands in the list: a migration merged on main goes before it. */
export const libraryViewsMigration = `
  CREATE TABLE IF NOT EXISTS library_views (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    session_id TEXT,
    view_id TEXT NOT NULL,
    title TEXT NOT NULL,
    source TEXT NOT NULL,
    state_json TEXT,
    ts INTEGER NOT NULL,
    updated_at INTEGER NOT NULL);
  CREATE UNIQUE INDEX IF NOT EXISTS library_views_origin ON library_views(profile_id, session_id, view_id);
  CREATE INDEX IF NOT EXISTS library_views_profile ON library_views(profile_id, ts);
`;

/** `forked_from_seq` again, at the end of the list. `migrations` runs by position, and a database that
 *  ran `next/4.0` before main's `sessionForkedFromSeqMigration` was placed ahead of `agentViewsMigration`
 *  has that slot already recorded, so it would never add the column. `migrationAdds` skips this where the
 *  column exists; the SQL differs from the original only so the two keys stay apart. */
const sessionForkedFromSeqRepairMigration = "ALTER TABLE sessions ADD COLUMN forked_from_seq INTEGER; -- repair";

const sessionImportEnvironmentMigration = `
  DROP TRIGGER IF EXISTS sessions_environment_required_insert;
  DROP TRIGGER IF EXISTS sessions_environment_required_update;
  CREATE TRIGGER sessions_environment_required_insert BEFORE INSERT ON sessions
    WHEN NEW.environment_id IS NULL AND NEW.status != 'importing'
    BEGIN SELECT RAISE(ABORT, 'sessions.environment_id is required'); END;
  CREATE TRIGGER sessions_environment_required_update BEFORE UPDATE OF environment_id, status ON sessions
    WHEN NEW.environment_id IS NULL AND NEW.status != 'importing'
    BEGIN SELECT RAISE(ABORT, 'sessions.environment_id is required'); END;
`;

/** The sidebar section a session's row is filed under (`Item.section`), a name the person gave it.
 *  Null for the plain list, which is every row before it.
 */
const itemSectionMigration = "ALTER TABLE items ADD COLUMN section TEXT;";

/** Older 4.0 homes recorded agent_views at the position main uses for items.section.
 *  Check again after the existing 4.0 migrations. A home with sections keeps its rows. */
const itemSectionRepairMigration = "ALTER TABLE items ADD COLUMN section TEXT; -- repair";

export const migrations: string[] = [
  // v1
  `
  CREATE TABLE profiles (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, icon TEXT NOT NULL, color TEXT NOT NULL,
    sort_order INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE spaces (
    id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    name TEXT NOT NULL, icon TEXT NOT NULL, sort_order INTEGER NOT NULL, folder_path TEXT NOT NULL,
    layout_json TEXT, active_item_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE INDEX spaces_profile ON spaces(profile_id);
  CREATE TABLE projects (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL, root_path TEXT NOT NULL, default_branch TEXT NOT NULL,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE INDEX projects_space ON projects(space_id);
  CREATE TABLE items (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, title TEXT NOT NULL, sort_order INTEGER NOT NULL, pinned INTEGER NOT NULL DEFAULT 0,
    ref_id TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE INDEX items_space ON items(space_id);
  CREATE TABLE terminals (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    cwd TEXT NOT NULL, shell TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
  `,
  // v2
  `ALTER TABLE spaces ADD COLUMN color TEXT NOT NULL DEFAULT '#7c6cff';`,
  // v3
  `
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, project_id TEXT,
    agent_kind TEXT NOT NULL, model TEXT, effort TEXT, permission_mode TEXT NOT NULL DEFAULT 'default', cwd TEXT NOT NULL,
    status TEXT NOT NULL, provider_session_id TEXT, title TEXT NOT NULL, last_event_seq INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE INDEX sessions_space ON sessions(space_id);
  CREATE TABLE session_events (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    ts INTEGER NOT NULL, type TEXT NOT NULL, payload_json TEXT NOT NULL);
  CREATE INDEX session_events_session ON session_events(session_id, seq);
  `,
  // v4 — a session owns an optional terminal (W4). The column points at the terminal's *item*, which is
  // what the sidebar filters on (items.ts) and what the client never sees. ON DELETE SET NULL so closing
  // the terminal (which deletes its item) clears the pointer without a second write; NULL for every
  // existing session, so nobody gains a pty by migrating.
  `ALTER TABLE sessions ADD COLUMN terminal_item_id TEXT REFERENCES items(id) ON DELETE SET NULL;`,
  // v5 — Environment as a first-class record (Plan 7 W1). A session no longer stores where it runs;
  // it points at an environment, and `cwd` is read back off that row. Several sessions may share one.
  //
  // `hex(randomblob(13))` is 26 uppercase hex chars, which is a strict subset of Crockford base32 (no
  // I/L/O/U appear in 0-9A-F), so backfilled ids satisfy IdSchema without a ULID generator in SQL.
  // Nothing orders environments by id — `created_at` carries the time.
  //
  // The backfill must be invisible: every space gets a primary environment at its own folder, every
  // *other* cwd a session was already running in (a project root) gets a `checkout` environment, and
  // each session adopts the one matching the cwd it had. `checkout` exists so W2's worktree removal can
  // never reach a directory Realm did not create.
  `
  CREATE TABLE environments (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    path TEXT NOT NULL, branch TEXT, kind TEXT NOT NULL, port_block_start INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  -- One environment per checkout per space: two sessions that shared a cwd cannot end up on two rows.
  CREATE UNIQUE INDEX environments_space_path ON environments(space_id, path);
  -- At most one primary per space, enforced by the database rather than by whoever writes next.
  CREATE UNIQUE INDEX environments_one_primary ON environments(space_id) WHERE kind = 'primary';
  ALTER TABLE sessions ADD COLUMN environment_id TEXT REFERENCES environments(id);

  INSERT INTO environments (id, space_id, path, branch, kind, port_block_start, created_at, updated_at)
    SELECT hex(randomblob(13)), s.id, s.folder_path, NULL, 'primary', NULL, s.created_at, s.updated_at FROM spaces s;
  INSERT INTO environments (id, space_id, path, branch, kind, port_block_start, created_at, updated_at)
    SELECT hex(randomblob(13)), d.space_id, d.cwd, NULL, 'checkout', NULL, d.created_at, d.created_at
      FROM (SELECT space_id, cwd, MIN(created_at) AS created_at FROM sessions GROUP BY space_id, cwd) d
      WHERE NOT EXISTS (SELECT 1 FROM environments e WHERE e.space_id = d.space_id AND e.path = d.cwd);
  UPDATE sessions SET environment_id =
    (SELECT e.id FROM environments e WHERE e.space_id = sessions.space_id AND e.path = sessions.cwd);

  ALTER TABLE sessions DROP COLUMN cwd;

  -- environment_id cannot be declared NOT NULL after the fact without rebuilding the table, and a
  -- rebuild needs foreign_keys OFF, which is a no-op inside the migration's transaction. Triggers get
  -- the same guarantee: a session with no environment has no cwd, and must not be writable.
  CREATE TRIGGER sessions_environment_required_insert BEFORE INSERT ON sessions
    WHEN NEW.environment_id IS NULL
    BEGIN SELECT RAISE(ABORT, 'sessions.environment_id is required'); END;
  CREATE TRIGGER sessions_environment_required_update BEFORE UPDATE OF environment_id ON sessions
    WHEN NEW.environment_id IS NULL
    BEGIN SELECT RAISE(ABORT, 'sessions.environment_id is required'); END;
  `,
  // v6 — port blocks (Plan 7 W2). Two environments handed the same base port would mean two agents
  // racing for the same `pnpm dev`, which is the exact problem the block exists to solve, so the
  // invariant lives in the schema rather than in the allocator's care: a second environment claiming
  // a taken start fails its UPDATE instead of duplicating it.
  //
  // The WHERE clause only keeps the index off the rows that have no block — which is most of them,
  // since "no block yet" is the normal state until something spawns. It is NOT what permits several
  // blockless rows: SQLite treats NULLs as distinct in any unique index, partial or not.
  `CREATE UNIQUE INDEX environments_port_block ON environments(port_block_start) WHERE port_block_start IS NOT NULL;`,
  // v7 — checkpoints (Plan 7 W4). The row is an INDEX over a git ref; the ref is what keeps the objects
  // alive. Neither is authoritative alone, so the two are always written and deleted together.
  //
  // `ON DELETE CASCADE` on environment_id and `ON DELETE SET NULL` on session_id encode the difference
  // between them: a checkpoint belongs to a checkout, and merely mentions the session whose turn made
  // it. Deleting a session must not throw away the ability to undo what it did; deleting the
  // environment must, because there is no longer a working tree to restore into. The rows going is not
  // enough on its own — `CheckpointService.forgetEnvironment` deletes the refs first, or the objects
  // stay pinned in the repository forever with nothing pointing at them.
  //
  // The trees are stored because restore needs them and re-deriving them from the commit is one more
  // git call on a destructive path. `worktree_tree` is the commit's own tree; `index_tree` is its
  // second parent's, which is the only reason that parent exists.
  `
  CREATE TABLE checkpoints (
    id TEXT PRIMARY KEY,
    environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
    session_id TEXT REFERENCES sessions(id) ON DELETE SET NULL,
    kind TEXT NOT NULL,
    label TEXT NOT NULL,
    ref TEXT NOT NULL,
    commit_sha TEXT NOT NULL,
    worktree_tree TEXT NOT NULL,
    index_tree TEXT NOT NULL,
    head_sha TEXT,
    head_ref TEXT,
    created_at INTEGER NOT NULL);
  -- Every listing and every retention sweep is "this environment, newest first".
  CREATE INDEX checkpoints_environment ON checkpoints(environment_id, created_at DESC);
  CREATE INDEX checkpoints_session ON checkpoints(session_id, created_at DESC);
  `,
  // v8 — MCP server definitions (Plan 8 W2). Global rows; which spaces use them is per-space state in
  // `settings` (`mcp.enabled:<spaceId>`), the same split W1 used for skills.
  //
  // `name` is UNIQUE because it is the key every agent addresses the server by — a record key for
  // Claude, a `[mcp_servers.NAME]` table for Codex, a `name` field for ACP. Two rows sharing a name
  // would be one server on the wire, with whichever Realm serialized last silently winning.
  //
  // `secrets_json` is named for exactly what it is: the stdio `env` map or the http/sse header map,
  // **in plain text**. Realm has no secret store, and this column is the whole of the honesty about
  // that — see MCP_SECRET_STORAGE_NOTE, which every surface that takes a key must show. It is one
  // column rather than two because a server has one kind or the other, never both.
  `
  CREATE TABLE mcp_servers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    transport TEXT NOT NULL,
    command TEXT NOT NULL DEFAULT '',
    args_json TEXT NOT NULL DEFAULT '[]',
    url TEXT NOT NULL DEFAULT '',
    secrets_json TEXT NOT NULL DEFAULT '{}',
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  `,
  // v9 — MCP gateway (Plan 9). oauth_json holds the whole OAuth state for a remote server (client
  // registration, tokens, expiry) — plaintext, same posture and same honesty note as secrets_json.
  // tools_json caches the last successful tools/list so settings can render a server's tools without a
  // live connection. mcp_call_log is Realm's view of proxied calls (Activity); the transcript keeps the
  // agent's own view, so nothing here mirrors into session_events. server_id survives as NULL after a
  // server row is deleted — the log outlives the config that produced it, which is the point of a log.
  `
  ALTER TABLE mcp_servers ADD COLUMN oauth_json TEXT NOT NULL DEFAULT '';
  ALTER TABLE mcp_servers ADD COLUMN tools_json TEXT NOT NULL DEFAULT '[]';
  CREATE TABLE mcp_call_log (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    server_id TEXT REFERENCES mcp_servers(id) ON DELETE SET NULL,
    server_name TEXT NOT NULL,
    tool TEXT NOT NULL,
    args_json TEXT NOT NULL,
    result_summary TEXT NOT NULL,
    ok INTEGER NOT NULL,
    duration_ms INTEGER NOT NULL,
    ts INTEGER NOT NULL);
  CREATE INDEX mcp_call_log_session ON mcp_call_log(session_id, ts DESC);
  CREATE INDEX mcp_call_log_ts ON mcp_call_log(ts DESC);
  `,
  // v10 — browser panes (Plan 11 W1). The persisted half of a browser item: last committed url + page
  // title, so the pane survives a restart pointing where it pointed. The live WebContentsView belongs
  // to Electron main and has no row here. `url = ''` means never navigated.
  `
  CREATE TABLE browsers (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    url TEXT NOT NULL, title TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE INDEX browsers_space ON browsers(space_id);
  `,
  // v11 — defining scope for MCP servers (Plan 12 W2). Every row is defined at 'space' or 'profile'
  // level. Existing rows all become scope 'space' with scope_space_id NULL — the "pre-scoping row"
  // (`LEGACY_SPACE_SCOPE`): listed in every space, governed by the per-space enabled-set in `settings`
  // exactly as before, so NO space's effective set moves on upgrade. No backfill guesses a row into a
  // space: a row enabled in two spaces has no single defining space, and inventing one would change
  // somebody's set. Profile-scoped rows are inherited (default ON) by every space of scope_profile_id,
  // minus per-space disable overrides (`mcp.profileDisabled:<spaceId>` in settings).
  //
  // Plain TEXT, no foreign keys — the same posture as every per-space settings key (`mcp.enabled:` et
  // al. reference space ids with nothing enforcing them): scope liveness is the SERVICE's question, and
  // `McpService.appliesTo` answers it in the one place the effective set is computed. A defining space
  // that no longer exists degrades the row to a pre-scoping one (visible everywhere, opt-in per space —
  // safe under MCP's default-off polarity, and the row stays reachable in panels instead of being
  // orphaned); a defining profile that no longer exists parks the row (applies nowhere) — profile
  // deletion cascades the profile's spaces away, so there is nowhere it could honestly apply, and W4's
  // cross-scope Connections page is the recovery surface.
  `
  ALTER TABLE mcp_servers ADD COLUMN scope TEXT NOT NULL DEFAULT 'space';
  ALTER TABLE mcp_servers ADD COLUMN scope_space_id TEXT;
  ALTER TABLE mcp_servers ADD COLUMN scope_profile_id TEXT;
  `,
  // v12 — the notifications feed (Plan 12 W5): a durable row per thing that waited on the user, so the
  // feed survives restart. `read_at` is about the USER (they saw the row); `acted_at` is about the
  // WORLD (the underlying condition resolved — permission answered, MCP server recovered). The two are
  // independent on purpose: a permission can be answered before anyone reads the row, and read before
  // anyone answers.
  //
  // Plain TEXT references, no foreign keys — deliberately. A notification is a LOG: "session X asked
  // for permission" stays true (and stays worth showing) after session X is deleted, exactly the
  // posture mcp_call_log takes with its ON DELETE SET NULL. `ref_id` is the category's own reference
  // (a permission requestId — possibly a broker's `bperm_…`, so not necessarily a ULID — an MCP server
  // id, an agent kind, an environment id) and, with `category`, the service's dedup key.
  `
  CREATE TABLE notifications (
    id TEXT PRIMARY KEY,
    category TEXT NOT NULL,
    space_id TEXT,
    session_id TEXT,
    ref_id TEXT,
    title TEXT NOT NULL,
    body TEXT,
    created_at INTEGER NOT NULL,
    read_at INTEGER,
    acted_at INTEGER);
  CREATE INDEX notifications_feed ON notifications(created_at DESC, id DESC);
  CREATE INDEX notifications_unread ON notifications(read_at) WHERE read_at IS NULL;
  CREATE INDEX notifications_dedup ON notifications(category, ref_id);
  `,
  // v13 — the durable ship log (Plan 14 W1). One row per `workspace.ship` that changed something
  // durable (a commit was made, or a push reached the remote), written by GitWriteService.ship at the
  // moment the legs settle. `push_state` records the push leg's ACTUAL outcome — a commit whose push
  // was rejected logs `rejected`; a commit-only ship logs `skipped`.
  //
  // Plain TEXT references, no foreign keys — the notifications posture: a ship row is a LOG, and
  // "branch X was shipped from worktree Y" stays true (and stays worth showing on the History tab)
  // after that worktree is removed or its space deleted.
  //
  // NOTE (merge coordination): Plan 13 W1 also appends a v13 migration in its own worktree. Whichever
  // branch merges second renumbers by moving this block after the other's — the SQL is self-contained,
  // so the fix is a one-line reordering of this array.
  `
  CREATE TABLE ships (
    id TEXT PRIMARY KEY,
    environment_id TEXT NOT NULL,
    space_id TEXT NOT NULL,
    branch TEXT,
    sha TEXT NOT NULL,
    subject TEXT NOT NULL,
    pr_url TEXT,
    push_state TEXT NOT NULL,
    created_at INTEGER NOT NULL);
  -- Every listing is "this space, newest first"; id DESC is the same-millisecond tiebreak the
  -- notifications feed uses, so keyset pagination can never skip or repeat a row.
  CREATE INDEX ships_space ON ships(space_id, created_at DESC, id DESC);
  `,
  // v14 — dispatch origin (Plan 13 W1; renumbered past Plan 14's v13 ships table at merge): who caused a session to exist, when something other than the
  // user's own click created it. `dispatched_by_kind` is a DispatchKindSchema value ('agent_run' /
  // 'browser_agent_run' / 'user-dispatch', the last reserved for W2's composer gesture);
  // `dispatched_by_session_id` is the delegating session, plain TEXT with no foreign key on purpose —
  // the same log posture notifications takes: "session X dispatched this" stays true (and stays worth
  // showing in W2's Tasks lens) after session X is deleted. Both NULL for every existing row and for
  // every session the user creates directly; nothing is backfilled, because absence IS the fact.
  `
  ALTER TABLE sessions ADD COLUMN dispatched_by_kind TEXT;
  ALTER TABLE sessions ADD COLUMN dispatched_by_session_id TEXT;
  `,
  // v15 — the global search index (Plan 16 W1). FTS5, verified compiled into node:sqlite (unicode61
  // and trigram tokenizers both present; this uses unicode61 with full diacritic folding). A plain
  // contentful FTS5 table rather than external-content or contentless: the sources are heterogeneous
  // (events keyed by integer seq, items by ULID), contentless tables cannot honestly DELETE without
  // SQLite ≥3.43's contentless_delete, and the duplicated text is transcript-sized — cheap next to
  // the payload_json that already stores it. `kind`/`ref`/`seq` are UNINDEXED metadata: kind is
  // 'session' (ref = session id, seq = the event) or 'item' (ref = item id).
  //
  // What is NOT here, deliberately: no space_id and no profile_id. Scoping is a QUERY-TIME join
  // through the live sessions/items→spaces tables (SearchService), because a space can be moved to
  // another profile (spaces.update) and a profile id baked into the index would keep answering for
  // the profile it used to be in. Skills and memory docs are not indexed at all — they are
  // user-editable files (the library folder, `~/Realm/memory/*.md` whose paths the UI shows), so
  // they are read live at query time; an index over files Realm does not own every write to would
  // go stale the first time the user edits one in a text editor.
  //
  // Backfill: item titles inline (one small scan). Session events are backfilled CHUNKED ON BOOT
  // (SearchService.runBackfill), resumable across restarts — a large history must not hold the
  // migration transaction open for its whole scan. The settings row written here is the cursor:
  // `target` is MAX(seq) at migration time, frozen so the boot-time backfill and write-time indexing
  // (which starts with this same release, in SessionEventsStore.append) can never double-index a row.
  `
  CREATE VIRTUAL TABLE search_index USING fts5(
    text, kind UNINDEXED, ref UNINDEXED, seq UNINDEXED,
    tokenize = 'unicode61 remove_diacritics 2'
  );
  INSERT INTO search_index (text, kind, ref, seq) SELECT title, 'item', id, NULL FROM items;
  INSERT INTO settings (key, value_json)
    VALUES ('search.backfill', json_object('done', 0, 'target', COALESCE((SELECT MAX(seq) FROM session_events), 0)));
  `,
  // v16 — the icon asset library behind the space icon picker's "Generated"/"Uploaded" sections: one
  // row per AI-generated or uploaded icon, saved per PROFILE (never per-space) so the same generation
  // or upload is reusable by every space under it — the same posture the default icon list already
  // has (one shared set, not copied per space). `Space.icon` keeps its existing `z.string()` shape;
  // a row here is addressed as `"asset:" + id` (`parseSpaceIcon`, packages/contracts/src/presets.ts).
  //
  // `data_text` is a base64 data URL for an uploaded raster image, or raw SVG markup for a generated
  // icon (`mime` disambiguates) — plain TEXT alongside the row, the same posture `layout_json` /
  // `tools_json` / `oauth_json` already take for small JSON/text blobs, so no file-serving IPC or
  // on-disk asset directory is needed: the RPC layer returns the data inline.
  `
  CREATE TABLE icon_assets (
    id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, mime TEXT NOT NULL, data_text TEXT NOT NULL, prompt TEXT,
    created_at INTEGER NOT NULL);
  CREATE INDEX icon_assets_profile ON icon_assets(profile_id, created_at DESC);
  `,
  // v17 — pane groups: a space holds several named split arrangements instead of exactly one, with one
  // of them active (packages/contracts/src/groups.ts).
  //
  // No backfill, deliberately. `groups_json` stays NULL for every existing space and the read path
  // (SpacesStore.toSpace) derives a single "Main" group from the `layout_json` that is already there —
  // so a space nobody has touched since upgrading keeps its exact arrangement, and the first write of a
  // group set is what populates the column. A SQL backfill would have had to mint ULIDs and re-encode
  // every layout blob to gain nothing the read path does not already do.
  //
  // `layout_json` is NOT dropped and does not become dead: it keeps holding the ACTIVE group's layout
  // (setGroups writes both), which is what lets `spaces.setLayout` stay a working layout-only write and
  // what an older build would still find if this database were opened by one.
  `ALTER TABLE spaces ADD COLUMN groups_json TEXT;`,
  // v18 — archiving: a sidebar row can be put away without being deleted. The exact shape `pinned`
  // already has (INTEGER NOT NULL DEFAULT 0 on `items`), for the exact opposite gesture, so the flag
  // rides the one query every listing already goes through (`ItemsStore.list`).
  //
  // No backfill and no index. DEFAULT 0 means every existing row is live, which is the only honest
  // reading of a database written before archiving existed; and the filter is always paired with the
  // `space_id` predicate `items_space` already covers, over a per-space row count in the dozens.
  `ALTER TABLE items ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;`,
  // v19 — document workspaces (Plan 17 W1): the persisted half of a `documents` pane, which is its
  // TAB STRIP and nothing else. Document content is not here and never will be — documents are plain
  // files in the checkout, which is the decision that lets an agent edit them with its ordinary
  // Write/Edit tools and lets git, the diff pane and checkpoints see the changes for free.
  //
  // `environment_id` (not space_id alone) is what the pane is rooted at, following `diff`'s precedent:
  // a document workspace is a view of a CHECKOUT, so sessions sharing an environment share documents.
  // ON DELETE CASCADE from environments matters — removing a worktree must not leave a workspace row
  // pointing at a directory that no longer exists.
  //
  // `open_paths_json` is a JSON array of paths RELATIVE to the environment root; `active_path` is one
  // of them or NULL. Relative because a worktree that moves keeps its tabs, and because a relative
  // path is the only shape the RPC layer can range-check for containment.
  `
  CREATE TABLE document_workspaces (
    id TEXT PRIMARY KEY,
    space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    environment_id TEXT NOT NULL REFERENCES environments(id) ON DELETE CASCADE,
    open_paths_json TEXT NOT NULL DEFAULT '[]', active_path TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE INDEX document_workspaces_env ON document_workspaces(environment_id);
  `,
  // v20 — durable runs: a goal that owns a session across attempts and survives restarts
  // (packages/contracts/src/runs.ts). The supervisor `DelegationEngine` deliberately is not — its
  // registry is in memory because a blocked MCP tool call cannot outlive the process. A run has
  // nobody blocked on it, so it is a row.
  //
  // `session_id` carries NO foreign key, on purpose: the same log posture v14's
  // `dispatched_by_session_id` and the notifications feed already take — "run X produced session Y"
  // stays a true and useful statement after Y is deleted, and an ON DELETE SET NULL here would erase
  // the one pointer from a finished run to the transcript that IS its work.
  //
  // `environment_id` DOES carry one (no ON DELETE clause, i.e. RESTRICT): an environment is a
  // directory on disk, and a run still pointing at one is a reason not to silently drop the row.
  //
  // `runs_dedupe` is the load-bearing line. Scoped to the three LIVE states (RUN_LIVE_STATES —
  // runs.test.ts pins that the two lists agree), so a trigger that fires every fifteen minutes can
  // call `runs.create` naively: at most one live run exists per key, enforced by the database rather
  // than by whoever writes next (v5's `environments_one_primary` posture). Terminal runs fall out of
  // the index, which is what lets tomorrow's run of the same recurring thing exist at all.
  //
  // No `lease_until` column, deliberately. A lease earns its keep with a second writer or a wedged
  // service loop; realm-server is one process, so at boot EVERY `running` row is by definition
  // unsupervised and `RunService.recoverOnBoot` reconciles it against the session's real status.
  // Migrations are append-only: a lease is one ALTER away the day a second writer exists.
  `
  CREATE TABLE runs (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    title TEXT NOT NULL, goal TEXT NOT NULL, agent_kind TEXT NOT NULL,
    environment_id TEXT REFERENCES environments(id),
    constraints_json TEXT, dedupe_key TEXT,
    state TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 0, max_attempts INTEGER NOT NULL DEFAULT 1,
    session_id TEXT, deadline_at INTEGER, result_text TEXT, error TEXT,
    created_at INTEGER NOT NULL, started_at INTEGER, settled_at INTEGER, updated_at INTEGER NOT NULL);
  -- Every listing is "this space, newest first"; id DESC is the same-millisecond tiebreak the
  -- notifications and ships feeds use, so keyset pagination can never skip or repeat a row.
  CREATE INDEX runs_space ON runs(space_id, created_at DESC, id DESC);
  -- At most one LIVE run per key per space. See the comment above — this is the whole point.
  CREATE UNIQUE INDEX runs_dedupe ON runs(space_id, dedupe_key)
    WHERE dedupe_key IS NOT NULL AND state IN ('queued', 'running', 'blocked');
  -- Boot recovery's one scan, and the only query that reads across spaces.
  CREATE INDEX runs_live ON runs(state) WHERE state IN ('queued', 'running', 'blocked');

  CREATE TABLE run_attempts (
    id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    n INTEGER NOT NULL, session_id TEXT, outcome TEXT NOT NULL, detail TEXT,
    started_at INTEGER NOT NULL, settled_at INTEGER);
  CREATE UNIQUE INDEX run_attempts_run_n ON run_attempts(run_id, n);
  `,
  // v21 — the Settings → Usage tab's one index. `session_events` is the biggest table Realm has (every
  // message, thought and tool round of every transcript), and the usage page's questions are all "the
  // `usage` rows in this time window" — a predicate the existing `(session_id, seq)` index cannot
  // serve at all, so each answer was a full scan of every transcript ever written.
  //
  // PARTIAL, on the `type` predicate: a session writes one `usage` row per turn against a `tool_call`
  // and a `tool_result` per tool and an `assistant_text` per message, so the index covers a small
  // fraction of the table and its write cost on the append path stays negligible. A plain `(type, ts)`
  // index would carry an entry for every tool result ever stored to earn the same lookups.
  //
  // `session_id` rides along as a second column so the per-session grouping the aggregator needs is
  // covered by the index rather than by a row fetch per event.
  //
  // Index-only, no schema change: nothing to backfill, nothing that can fail on an existing home, and
  // the migration is a no-op for correctness — every query it speeds up returns the same rows without it.
  `CREATE INDEX session_events_usage ON session_events(ts, session_id) WHERE type = 'usage';`,
  // v22 — the activity calendar's index, on exactly the v21 pattern and for the same reason. The
  // calendar asks one question ("the `user_message` rows in the last year, by local day") which the
  // `(session_id, seq)` index cannot serve, so without this it is a full scan of every transcript
  // ever written — the same scan v21 exists to have removed.
  //
  // PARTIAL again: a `user_message` row is written once per SEND, which is the rarest event type in
  // the table by a wide margin (a single turn writes dozens of tool and text rows against it), so
  // this index covers a smaller fraction of the table than v21's does and its cost on the append
  // path is smaller still. `session_id` rides along so the distinct-session count per day is
  // answered from the index rather than a row fetch per event.
  //
  // Index-only, no schema change: nothing to backfill, nothing that can fail on an existing home,
  // and every query it speeds up returns the same rows without it.
  `CREATE INDEX session_events_messages ON session_events(ts, session_id) WHERE type = 'user_message';`,
  // v23 — scheduled tasks. A schedule OWNS no execution: it creates runs, and `runs` already answers
  // every question about attempts, restarts and the human gate. So this table holds only the WHEN,
  // plus the log of what the last firing did.
  //
  // `next_run_at` is stored rather than derived at read time, and that is the concurrency design: the
  // runner claims a schedule by writing the next occurrence into this column in the same statement
  // that reads it as due, so two ticks landing together cannot both fire it. Deriving it from the
  // expression on every read would make the claim impossible to express as one write.
  //
  // ON DELETE CASCADE from spaces, like every other space-scoped table: deleting a space must not
  // leave a timer pointing into it. `last_run_id` deliberately has NO foreign key — "this schedule
  // produced run X" stays a true and useful statement after X is deleted, the same log posture
  // `sessions.dispatched_by_session_id` and the notifications feed already take.
  `
  CREATE TABLE schedules (
    id TEXT PRIMARY KEY,
    space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    goal TEXT NOT NULL,
    cron TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    constraints_json TEXT,
    next_run_at INTEGER,
    last_run_at INTEGER,
    last_run_id TEXT,
    last_skipped_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL);
  CREATE INDEX schedules_space ON schedules(space_id, created_at);
  -- The runner's ONE query, across every space: the due ones. Partial on the enabled flag so a home
  -- full of paused schedules costs the tick nothing.
  CREATE INDEX schedules_due ON schedules(next_run_at) WHERE enabled = 1;
  `,
  // v24 — fast mode, per session. A plain nullable column with a 0 default, so every existing
  // session comes back with it off, which is what a session that never asked for it means.
  //
  // A REQUEST is what is stored, deliberately: whether the harness served it is a fact about a turn,
  // not about the session, and it rides the `usage` event instead. Storing the outcome here would
  // give the switch two sources of truth that disagree the moment a rate limit lands.
  `ALTER TABLE sessions ADD COLUMN fast_mode INTEGER NOT NULL DEFAULT 0;`,
  // v25 — the Library's file index: one row per file a session wrote or was given.
  //
  // A derived table, not a source of truth. Every row in it can be rebuilt from `session_events` by
  // `artifactsFromEvent`, and it exists only because the question the Library asks — "every file
  // across every session, newest first" — is one `session_events` cannot answer without reading and
  // JSON-parsing every tool call ever made. The per-session summary does exactly that fold in the
  // renderer, which is affordable for one transcript and is not for two hundred.
  //
  // Why not a partial index on `session_events` instead, the v21/v22 trick? Because the predicate is
  // not on a column: "a tool_call whose payload names a Write" lives inside `payload_json`, and an
  // index on `type = 'tool_call'` alone would cover the single most common row in the table to
  // filter almost all of it back out in JS. Materialising is what makes the read a range scan.
  //
  // `id` is `<session>:<seq>:<path>`, deterministic, so re-indexing an event is an upsert rather
  // than a duplicate — which is what lets the append-time writer and the backfill overlap safely on
  // the events either side of the cursor without either knowing about the other.
  //
  // No `space_id`, deliberately. It is one join away through `sessions`, and a copy here would be a
  // second fact to keep in step for the sake of a column that never changes the answer.
  //
  // The cursor row mirrors v15's `search.backfill` exactly, `target` frozen at migration time:
  // events past it are indexed at write time, so the two writers cannot double-count and the
  // backfill can stop and resume across boots.
  `
  CREATE TABLE artifacts (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    kind TEXT NOT NULL,
    path TEXT NOT NULL,
    name TEXT NOT NULL,
    ext TEXT NOT NULL,
    ts INTEGER NOT NULL);
  -- The browser's ONE query: newest first, keyset-paged. The id rides along as the tiebreaker so two
  -- files written in the same millisecond cannot make a page repeat or skip a row.
  -- (No backticks in here: this block is a JS template literal, and one would end it early.)
  CREATE INDEX artifacts_recent ON artifacts(ts DESC, id DESC);
  CREATE INDEX artifacts_session ON artifacts(session_id);
  INSERT OR IGNORE INTO settings (key, value_json)
    VALUES ('artifacts.backfill', json_object('done', 0, 'target', COALESCE((SELECT MAX(seq) FROM session_events), 0)));
  `,
  // v26 — machines (Plan 25 W3): a screen somewhere else, shown and driven in a pane.
  //
  // Modelled on `browsers` down to the index, because it is that table's sibling: a live surface with
  // a durable row, one per space, whose id is an item's `ref_id`.
  //
  // NO STATUS COLUMN, and that is a decision rather than an omission. Status is a fact about a
  // process or a socket, and neither survives a restart — a column would have to be rewritten to
  // 'off' at every boot, and would be a lie for the entire window in which a machine was killed
  // while the server was down. `terminals` has none for the same reason.
  //
  // `ws_port` is PER-RUN, cleared on stop and by `restoreAll`, under a UNIQUE index that SQLite's
  // treatment of NULLs makes partial for free (distinct NULLs do not collide). So any number of
  // stopped machines coexist, and the no-overlap invariant lives in the schema rather than in the
  // allocator's care. Deliberately the opposite of `environments.port_block_start`, which is
  // permanent because a dev server left running should keep the port it was reached at.
  //
  // `endpoint_json` rather than host/port columns: `qemu` and `mac` have no address at all, and two
  // columns that are NULL for half the sources are two columns that mean nothing on half the rows.
  //
  // `password_sealed` holds the sealed box, never a plaintext, and `machineSecretBox` is what opens
  // it. A row whose key is gone is a row whose machine needs the password typed again — which is
  // recoverable, and is why this is a column rather than a reason to refuse to store the row.
  `
  CREATE TABLE machines (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL, source TEXT NOT NULL, endpoint_json TEXT,
    password_sealed TEXT, ws_port INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE INDEX machines_space ON machines(space_id);
  CREATE UNIQUE INDEX machines_ws_port ON machines(ws_port) WHERE ws_port IS NOT NULL;
  `,
  // v27 — headers for the outbound upgrade request (Plan 25 W3, cloud sandboxes).
  //
  // A separate column from `password_sealed` and not a field inside `endpoint_json`, for two
  // different reasons. It is a SECRET — Namespace's `x-nsc-ingress-auth` is a bearer token — so it
  // cannot sit in the plaintext endpoint blob beside the host. And it is not the RFB password:
  // one authenticates to the PROXY in front of the machine and the other to the machine itself, and
  // a sandbox behind an authenticating ingress needs both at once.
  //
  // Nullable with no default and no backfill: every existing row has no headers, which is what
  // NULL means here and is also true.
  `ALTER TABLE machines ADD COLUMN headers_sealed TEXT;`,
  // v28 — simulators: an Apple Simulator, shown and driven in a pane.
  //
  // `machines`' small sibling, and small for a reason that is about the thing rather than about
  // effort. A machine can be anywhere, so its row carries an address, a transport and two sealed
  // secrets; a simulator is always on this Mac, always reached over loopback, and the only durable
  // fact about one is WHICH device the pane is pointed at.
  //
  // No status column, for `machines`' reason: a status is a fact about a process, and the streaming
  // daemon does not survive a restart. No port column either — serve-sim picks its own and publishes
  // it, so a number stored here would be a guess about somebody else's allocator.
  //
  // `udid` is nullable because the pane exists before the device is chosen: the session bar's button
  // makes a row with no device, and the picker inside the pane is what fills it in. That is the same
  // shape as a `machines` row with no endpoint yet.
  `
  CREATE TABLE simulators (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL, udid TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE INDEX simulators_space ON simulators(space_id);
  `,
  // v29 — goal mode: an objective a session keeps working on across turns.
  //
  // One goal per session, which is why `session_id` IS the primary key rather than a column beside
  // one. A second objective on the same thread would be two agents with one transcript, and the
  // thing that makes goal mode safe — a single ceiling and a single "are we there yet" — has nothing
  // to be about once there are two of them. Replacing a goal is an UPSERT here, deliberately: the
  // old objective is finished with, and a history of abandoned objectives is a thing nobody asked
  // for.
  //
  // `status` IS a column, which is the opposite of the call `machines` and `simulators` make one
  // migration up. Their status is a fact about a process and no process survives a restart; this one
  // is a fact about what the USER asked for, and forgetting it on relaunch would silently drop work
  // somebody is waiting on. What Realm does NOT do is resume it by itself at boot — see the
  // service's `parkOnBoot`, which turns an active goal into a paused one, because starting turns at
  // launch is a surprise nobody consented to.
  //
  // `tokens_used` and `turns` are counters rather than a join over the event log. The log is where
  // the truth about a turn lives, but a budget has to be checked on every settle and a scan of a
  // session's events on each one is a cost that grows with the transcript.
  `
  CREATE TABLE session_goals (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    objective TEXT NOT NULL, status TEXT NOT NULL,
    token_budget INTEGER, tokens_used INTEGER NOT NULL DEFAULT 0, turns INTEGER NOT NULL DEFAULT 0,
    note TEXT, started_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE INDEX session_goals_status ON session_goals(status);
  `,
  // v30 — terminal scrollback: what a shell printed, kept across a restart.
  //
  // A separate table and not a column on `terminals`, for two reasons that are both about the hot
  // path. `TerminalsStore` reads `SELECT *`, and `restoreAll` reads EVERY row at boot — putting a
  // 128KB blob on that row would make every one of those reads carry the scrollback of every
  // terminal, to answer questions that never mention it.
  //
  // The cascade is the whole cleanup story, and it has one consequence worth writing down rather
  // than discovering: `onExit` deletes the terminals row, so a shell that exited BEFORE the restart
  // takes its scrollback with it and restores exactly as it does today — as a pane that is not
  // running. Only a terminal that was still alive when Realm went away has anything to replay.
  //
  // `cols` and `rows` are the size the output was PRINTED at, not the size to restore to. A replayed
  // 120-column screen above a freshly spawned 80-column shell is a ragged seam nobody would attribute
  // to the pty's default, so `restoreAll` spawns at these instead of the hardcoded 80×24 it used.
  `
  CREATE TABLE terminal_history (
    terminal_id TEXT PRIMARY KEY REFERENCES terminals(id) ON DELETE CASCADE,
    data TEXT NOT NULL, cols INTEGER NOT NULL, rows INTEGER NOT NULL,
    captured_at INTEGER NOT NULL);
  `,
  // v31 — `sessions.seen_seq`: how far this user has actually READ a session's transcript.
  //
  // Distinct from `last_event_seq`, which is how far the session has been WRITTEN. The gap between
  // the two is the only thing that can answer "what is new since I was last here", and with a daemon
  // that runs while the app is closed that gap is no longer a rare few seconds — it is days.
  //
  // A column on `sessions` and not a table, unlike `terminal_history` one migration up, because the
  // shapes are opposite: this is one small integer read on every listing, and that blob was 128KB
  // read by nothing that asked for it.
  //
  // Defaulted to 0 rather than backfilled to `last_event_seq`. 0 means "never opened", which for an
  // existing session is a claim about the future and not about the past: the first open stamps it,
  // and until then the rules that read it (the sidebar dot, the "new since you were here" line)
  // simply have nothing to draw. Backfilling would assert that every session in the database has
  // been read to the end, which is the one thing nobody can know.
  `ALTER TABLE sessions ADD COLUMN seen_seq INTEGER NOT NULL DEFAULT 0;`,
  // v32 — `simulators.platform`: which toolchain reaches this device, `ios` or `android`.
  //
  // Defaulted to `ios` rather than backfilled, and the default is the whole point: every row written
  // before Android existed IS an iOS row, so the default is a statement of fact about the past
  // rather than a guess about it. Nothing has to be rewritten and nothing can be got wrong.
  //
  // A column and not a lookup off `udid`'s shape. An Apple UDID and an AVD name are distinguishable
  // today — one is a formatted GUID — and that is exactly the kind of inference that breaks silently
  // the first time a vendor changes a format, on rows nobody is looking at.
  `ALTER TABLE simulators ADD COLUMN platform TEXT NOT NULL DEFAULT 'ios';`,
  // v33 — conversation rewind: where BOTH transcripts stood when a checkpoint was taken, and the fork
  // a restore leaves armed for the session's next start.
  //
  // Five nullable columns, no defaults and no backfill, and the absence of a backfill is the whole
  // point rather than laziness. A cursor invented for a row written before these columns existed would
  // be a fabricated claim about where a provider conversation stood — precisely the claim this feature
  // exists not to make. NULL reads as "not known", every read path treats it as "restore the files
  // only", and `CheckpointSchema`'s matching `.default(null)` means a row written by the older build
  // parses rather than failing on the first read after an upgrade.
  //
  // On `checkpoints`:
  //  - `session_seq`     — Realm's own transcript position at capture: the newest stored event's seq.
  //  - `provider_cursor` — opaque, adapter-defined, and written at the END of the turn this checkpoint
  //                        fronted rather than at capture. It needs two uuids that are known at two
  //                        different moments (the kept turn's last chain entry, and the discarded
  //                        turn's prompt), so a row carries the complete pair or it carries nothing.
  //                        Nulled again if the provider ever refuses that exact fork.
  //
  // On `sessions`:
  //  - `provider_cursor`   — where the provider's chain stood after the last settled turn. This is the
  //                          value the NEXT turn's checkpoint copies as its fork point.
  //  - `rewind_fork_json`  — a restore's armed fork target, read by the next `ensureLive`. A column and
  //                          not memory: a restore is refused while any handle in the checkout is live,
  //                          so the arm is by construction consumed by a LATER process, and an in-memory
  //                          one would be silently dropped by the first restart between the two.
  //  - `rewind_refusal`    — the provider's refusal, kept verbatim. Evidence, not control flow: the
  //                          fork column is cleared on a refusal and the checkpoint's cursor with it, so
  //                          nothing can re-send a request the CLI has already answered deterministically.
  //
  // `ALTER TABLE ... ADD COLUMN` and not a table rebuild: these are five nullable columns on two tables
  // with live foreign keys pointing at them, and a rebuild needs `foreign_keys` OFF, which is a no-op
  // inside this migration's transaction (the same trap v5 documents).
  `
  ALTER TABLE checkpoints ADD COLUMN session_seq INTEGER;
  ALTER TABLE checkpoints ADD COLUMN provider_cursor TEXT;
  ALTER TABLE sessions ADD COLUMN provider_cursor TEXT;
  ALTER TABLE sessions ADD COLUMN rewind_fork_json TEXT;
  ALTER TABLE sessions ADD COLUMN rewind_refusal TEXT;
  `,
  // v34 — `simulators.physical`: the row is a real iPhone or iPad on this Mac's cable, not a simulator.
  //
  // v32's reasoning, again: defaulted rather than backfilled, because every row written before real
  // devices existed IS a simulator; and a column rather than an inference, because the difference
  // decides how the device is reached (Realm's test runner, not simctl) and that its input card is
  // asked even under bypassPermissions — nothing a udid's shape should be trusted to say.
  `ALTER TABLE simulators ADD COLUMN physical INTEGER NOT NULL DEFAULT 0;`,
  // v35 — browser history: the pages a profile's browser panes have shown, for the address field's
  // suggestions (Plan 26 W7c).
  //
  // One row per page per PROFILE, not per pane or per space. A profile is the boundary everything else
  // a person carries is scoped to (skills, connections, memory), and a page visited in one of its
  // spaces is a page they would expect to be offered in the next. Keyed on the url itself, so a second
  // visit is an UPDATE of the same row — `visit_count` is how often, `last_visit_at` how recently, and
  // those two are the whole ranking.
  //
  // A new table, empty, with nothing backfilled: Realm kept no record of where a pane had been before
  // this — the `browsers` row holds only where each pane IS — and inventing visits from that would be
  // a claim about the past. The cascade is the cleanup: a profile's history goes with the profile.
  `
  CREATE TABLE browser_history (
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    url TEXT NOT NULL, title TEXT NOT NULL,
    visit_count INTEGER NOT NULL DEFAULT 1, last_visit_at INTEGER NOT NULL,
    PRIMARY KEY (profile_id, url));
  CREATE INDEX browser_history_recent ON browser_history(profile_id, last_visit_at DESC);
  `,
  // v36 — favicons: a browser pane's, and those of the pages its profile's history holds.
  //
  // `browsers.favicon` is the picture itself, a `data:` URL (`isFaviconDataUrl`), never the address it
  // was fetched from. That is what lets a tab restored after a relaunch draw its icon before its page
  // has loaded again, with no request made to the site — and what lets the window draw it at all, since
  // its CSP admits no remote image. '' is "none known", which is the truth for every row written before
  // this column existed: defaulted, not backfilled, because nobody fetched those pages' icons.
  //
  // History does NOT carry a copy per row. A site's icon is shared by every page of it — a profile that
  // has run a thousand searches would hold one search engine's icon a thousand times, in a table built to
  // keep five thousand rows — so the picture is kept once per profile in `browser_favicons`, under a
  // digest of the picture, and a page names it by that digest ('' for none). The cascade cleans up after
  // a profile; Clear browsing data and the history's own trim sweep away pictures no page names any more.
  `
  ALTER TABLE browsers ADD COLUMN favicon TEXT NOT NULL DEFAULT '';
  ALTER TABLE browser_history ADD COLUMN favicon_digest TEXT NOT NULL DEFAULT '';
  CREATE TABLE browser_favicons (
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    digest TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (profile_id, digest));
  `,
  // v37 — a browser cookie jar per profile (Plan 27 Phase 2).
  //
  // Until now every browser pane in every profile used ONE Electron partition, `persist:browser`, so a
  // Work profile was signed in to whatever Personal was. Each profile now names its own partition, and
  // the name is STORED rather than derived from the order: the profile that owns the old shared jar is
  // decided once, here, and reordering profiles later must never hand one profile another's cookies.
  //
  // The backfill gives `persist:browser` to the profile the app lists first (sort order, then age, then
  // insertion), so every sign-in made before this keeps working where the user will look for it; every
  // other profile starts with an empty jar of its own. A home with no profiles yet is left to
  // `ProfilesStore.create`, which gives the first profile it makes the old name for the same reason.
  `
  ALTER TABLE profiles ADD COLUMN browser_partition TEXT NOT NULL DEFAULT '';
  UPDATE profiles SET browser_partition = 'persist:browser-' || id;
  UPDATE profiles SET browser_partition = 'persist:browser'
    WHERE rowid = (SELECT rowid FROM profiles ORDER BY sort_order, created_at, rowid LIMIT 1);
  `,
  // v38 — scheduled tasks keep their runs (Realm v2's Scheduled page lists each task's history and
  // opens any run's session).
  //
  // `runs.schedule_id`: the schedule whose firing created the run. No foreign key, the same log posture
  // as v23's `last_run_id` the other way round — "schedule S fired run X" stays true after S is
  // deleted. It IS backfilled, unlike the columns v31 to v37 add, because the fact is already on the
  // row: the scheduler has always keyed a firing's run as `schedule:<schedule id>:<moment>`, and the
  // backfill only reads that back. A key without the second colon is not one the scheduler wrote, and
  // is left alone. Partial index, for the one question the page asks of it.
  //
  // `schedules.new_session_per_run`, defaulted 1: every schedule written before this already started
  // each run in a fresh session — it was the only thing a run could do — so the default states the
  // past. `schedules.archive_succeeded`, defaulted 0: nothing was ever archived on a schedule's behalf.
  `
  ALTER TABLE runs ADD COLUMN schedule_id TEXT;
  UPDATE runs SET schedule_id = substr(dedupe_key, 10, instr(substr(dedupe_key, 10), ':') - 1)
    WHERE dedupe_key LIKE 'schedule:%' AND instr(substr(dedupe_key, 10), ':') > 1;
  CREATE INDEX runs_schedule ON runs(schedule_id, created_at DESC, id DESC) WHERE schedule_id IS NOT NULL;
  ALTER TABLE schedules ADD COLUMN new_session_per_run INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE schedules ADD COLUMN archive_succeeded INTEGER NOT NULL DEFAULT 0;
  `,
  // v39 — the views MCP servers draw for tool calls (MCP Apps). One row per call that drew one: the
  // call's own arguments and the server's whole result, before Realm compressed anything for the
  // agent, which is what the view is handed again each time it is opened. The tool result in the
  // transcript names the row (`tool_result.view`); the HTML is not kept, and is read from the server
  // again when the view opens.
  //
  // Gone with its session (the transcript that names it goes too). `server_id` is plain text with no
  // foreign key, the log posture again: a view of a server that has since been removed says so,
  // rather than vanishing. Nothing to backfill — no call drew a view before this.
  //
  // `IF NOT EXISTS` so the statement is safe to meet twice; the version table is what keeps it from
  // being asked to.
  `
  CREATE TABLE IF NOT EXISTS app_views (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    tool_use_id TEXT NOT NULL,
    server_id TEXT NOT NULL,
    server_name TEXT NOT NULL,
    tool TEXT NOT NULL,
    tool_json TEXT NOT NULL,
    resource_uri TEXT NOT NULL,
    input_json TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS app_views_session ON app_views(session_id, created_at);
  `,
  // v40 — files a person added to the Library themselves (the Files toolbar's Add, or a drop).
  //
  // A table of their own rather than rows in `artifacts`, for two reasons that are each enough. The
  // index is DERIVED — every row in it can be rebuilt from `session_events`, and v25 says so — and an
  // added file has no event behind it: this row is the only record that it was added. And an artifact
  // is a file a SESSION has, `session_id NOT NULL`, its space and profile one join away; an added file
  // belongs to a profile and to no session, which is what the Library's "Added" says. The Library reads
  // the two as one list (`ArtifactsStore.list`), so to the page they are one kind of thing.
  //
  // `path` is the COPY under the home (`library/<profile>/`), never the file it was copied from: what
  // the Library shows is Realm's to keep, whatever happens to the original. `digest` (sha-256 of the
  // bytes) is how the same file chosen twice is recognised and not copied again. Gone with its
  // profile; the copies stay on disk, as a deleted space leaves its folder. Nothing to backfill —
  // nothing could be added before this — and `IF NOT EXISTS`, so the statement is safe to meet twice.
  `
  CREATE TABLE IF NOT EXISTS library_files (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    name TEXT NOT NULL,
    ext TEXT NOT NULL,
    size INTEGER NOT NULL,
    digest TEXT NOT NULL,
    ts INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS library_files_recent ON library_files(profile_id, ts DESC, id DESC);
  CREATE INDEX IF NOT EXISTS library_files_digest ON library_files(profile_id, digest);
  `,
  // v41 — saved turns: the prompts a reader saved from a session's scroll track, listed again in the
  // Library across every session of the profile.
  //
  // A row names the prompt's own `user_message` event by its seq — globally unique, so it is the key —
  // and keeps nothing else of it: the words are read back off the event whenever the list is drawn.
  // The event's cascade is the cleanup a quote could not have: a rewind that cuts the event out of the
  // log, or the session's deletion, takes the saved turn with it. `session_id` is the event's own,
  // carried for the per-session read a pane mounts with. Nothing to backfill — nothing was ever saved.
  `
  CREATE TABLE IF NOT EXISTS saved_turns (
    event_seq INTEGER PRIMARY KEY REFERENCES session_events(seq) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    saved_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS saved_turns_session ON saved_turns(session_id, event_seq);
  CREATE INDEX IF NOT EXISTS saved_turns_recent ON saved_turns(saved_at DESC, event_seq DESC);
  `,
  // v42 — goal mode's provider is `realm-goal` now, not `goal`, so it sits beside Realm's other
  // providers and an agent searching its deferred tools for `realm-` finds it. The per-space switch is
  // stored BY NAME (`mcp.providersDisabled:<spaceId>`, a JSON array), so a space that had turned the
  // goal tools off would quietly have them back under the new name. Each such list has `goal`
  // swapped for `realm-goal`, once, and comes out sorted as `setProviderEnabled` writes it. Idempotent: a list that no longer
  // holds `goal` is not touched, and a list that somehow holds both comes out with one.
  `
  UPDATE settings SET value_json = (
    SELECT json_group_array(name) FROM (
      SELECT DISTINCT CASE WHEN value = 'goal' THEN 'realm-goal' ELSE value END AS name
      FROM json_each(settings.value_json) ORDER BY name))
  WHERE key LIKE 'mcp.providersDisabled:%'
    AND json_valid(value_json)
    AND EXISTS (SELECT 1 FROM json_each(settings.value_json) WHERE value = 'goal');
  `,
  // v43 — team roles (Teams, Phase 1). A team is a space with standing roles; a role is a saved agent
  // definition, and its work is ordinary `runs` — so this adds one table and tags the two tables a
  // role's work already lives in, rather than a second scheduler beside them.
  //
  // `realmite_json` is the role's creature as the maker left it (`RealmiteSpec`, every part written
  // out), so a role reads back as the creature the person chose even after the generator is retuned.
  // `runs.role_id` / `schedules.role_id` are plain strings with no foreign key, for the reason
  // `runs.schedule_id` has none: "role R ran X" stays true after R is archived. `woke_on` says why a
  // run started (schedule | review | manual) and `cost_usd` is settled from its session's usage.
  // Nothing is backfilled: every run and schedule written before this belongs to no role.
  `
  CREATE TABLE IF NOT EXISTS team_roles (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    name TEXT NOT NULL, brief TEXT NOT NULL, realmite_json TEXT NOT NULL, template TEXT,
    agent_kind TEXT NOT NULL, model TEXT, effort TEXT,
    permission_mode TEXT NOT NULL DEFAULT 'default',
    skills_json TEXT NOT NULL DEFAULT '[]',
    wake_on_review INTEGER NOT NULL DEFAULT 1,
    week_budget_usd REAL, run_cap_usd REAL NOT NULL DEFAULT 3, run_cap_ms INTEGER NOT NULL DEFAULT 1200000,
    max_concurrent INTEGER NOT NULL DEFAULT 1,
    archived INTEGER NOT NULL DEFAULT 0, sort_order INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS team_roles_space ON team_roles(space_id, archived, sort_order);
  ALTER TABLE schedules ADD COLUMN role_id TEXT;
  ALTER TABLE runs ADD COLUMN role_id TEXT;
  ALTER TABLE runs ADD COLUMN woke_on TEXT;
  ALTER TABLE runs ADD COLUMN cost_usd REAL;
  CREATE INDEX IF NOT EXISTS runs_role ON runs(role_id, created_at DESC) WHERE role_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS schedules_role ON schedules(role_id) WHERE role_id IS NOT NULL;
  `,
  // v44 — Review: what a team's roles make, waiting for a person's yes. A review is one batch (six
  // slideshows, one email draft); its items are the pieces, each with the files and text that were
  // approved and the hash of exactly those bytes, so a file changed after the yes is a yes to
  // something else and the item drops back to waiting. `version` counts revisions: a run woken by
  // "Request changes" replaces the items in place, and the earlier version's rows stay, one step back.
  // `act_state` is Phase 3's (posting); Phase 1 only ever writes `none` and `ready`.
  `
  CREATE TABLE IF NOT EXISTS team_reviews (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    role_id TEXT, run_id TEXT, session_id TEXT, record_path TEXT,
    kind TEXT NOT NULL, title TEXT NOT NULL, state TEXT NOT NULL, note TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL, decided_at INTEGER, updated_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS team_reviews_space ON team_reviews(space_id, state, created_at DESC);
  CREATE TABLE IF NOT EXISTS team_review_items (
    id TEXT PRIMARY KEY, review_id TEXT NOT NULL REFERENCES team_reviews(id) ON DELETE CASCADE,
    version INTEGER NOT NULL DEFAULT 1, ord INTEGER NOT NULL,
    files_json TEXT NOT NULL, body TEXT, target_json TEXT,
    content_hash TEXT NOT NULL, approved_hash TEXT,
    act_state TEXT NOT NULL DEFAULT 'none');
  CREATE INDEX IF NOT EXISTS team_review_items_review ON team_review_items(review_id, version, ord);
  `,
  // v45 — the team's activity log: every wake, submission, decision, record change and budget stop,
  // one line each. Append-only by contract — nothing in the code updates or deletes a row
  // (`team/store.test.ts` holds that), so "what did this team do" is answered from one place.
  `
  CREATE TABLE IF NOT EXISTS team_activity (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    ts INTEGER NOT NULL, actor TEXT NOT NULL,
    run_id TEXT, session_id TEXT, verb TEXT NOT NULL, object TEXT,
    detail_json TEXT NOT NULL DEFAULT '{}');
  CREATE INDEX IF NOT EXISTS team_activity_space ON team_activity(space_id, ts DESC);
  CREATE INDEX IF NOT EXISTS team_activity_run ON team_activity(run_id) WHERE run_id IS NOT NULL;
  `,
  // v46 — the team vault's grants (Teams Phase 2): which role of a team may use which secret, and
  // where. A row is ids and names only — the secret itself stays sealed in Electron main's store, and
  // nothing here can open it. `hosts_json` is where the role may use it: a subset of the hosts the
  // secret is pinned to. `created_at` is part of a grant's identity, because main seals a grant's
  // "use without asking" against it: a grant revoked and made again asks again. The role is a plain
  // string, as `runs.role_id` is; a removed role's grants are revoked by the service, not by a cascade
  // on an archived row. Nothing to backfill — no grant existed before this.
  `
  CREATE TABLE IF NOT EXISTS vault_grants (
    secret_id TEXT NOT NULL, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    role_id TEXT NOT NULL, kind TEXT NOT NULL, name TEXT NOT NULL,
    hosts_json TEXT NOT NULL DEFAULT '[]', purpose TEXT,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (secret_id, role_id));
  CREATE INDEX IF NOT EXISTS vault_grants_space ON vault_grants(space_id, role_id);
  `,
  // v47 — handoffs and mentions (Teams Phase 4). A role may pass work to another role along the edges
  // `team_roles.handoffs_json` names (role ids), and a person or a session may wake a role by
  // mentioning it, which starts it as that session's sub-agent. Both are one `team_handoffs` row: who
  // asked (a role, or a session), who was woken, the record it is about, the note and the files
  // passed with it, and what it started — a run for a handoff, a sub-agent session for a mention. The
  // row's outcome is read off that run or session; `outcome`/`settled_at`/`cost_usd` are written only
  // for a mention, whose sub-agent is not a run. `wake_on_mention` is the role page's switch. Nothing is
  // backfilled: a role made before this hands off to nobody and answers mentions, the plan's default.
  `
  ALTER TABLE team_roles ADD COLUMN handoffs_json TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE team_roles ADD COLUMN wake_on_mention INTEGER NOT NULL DEFAULT 1;
  CREATE TABLE IF NOT EXISTS team_handoffs (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    from_role_id TEXT, from_session_id TEXT, to_role_id TEXT NOT NULL,
    record_path TEXT, note TEXT NOT NULL, files_json TEXT NOT NULL DEFAULT '[]',
    run_id TEXT, session_id TEXT, outcome TEXT, cost_usd REAL,
    created_at INTEGER NOT NULL, settled_at INTEGER);
  CREATE INDEX IF NOT EXISTS team_handoffs_space ON team_handoffs(space_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS team_handoffs_to ON team_handoffs(to_role_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS team_handoffs_from ON team_handoffs(from_role_id, created_at DESC) WHERE from_role_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS team_handoffs_session ON team_handoffs(session_id) WHERE session_id IS NOT NULL;
  `,
  // v48 — the lab's devices (Teams Phase 5): the real iPhones, simulators and Android phones attached
  // to the Mac a team's work runs on, which team each serves, the accounts it holds, and when a scan
  // last saw it on the cable. `udid` is how a scan matches a row and is unique where it is known; a
  // device written down before it was ever plugged in has none. `space_id` is the team it serves and
  // falls back to none when that space is deleted, because the phone is still on the desk.
  // `accounts_json` names accounts (service and handle) and never a password — those are the vault's.
  // Nothing references another Phase's table, and nothing is backfilled.
  `
  CREATE TABLE IF NOT EXISTS lab_devices (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, udid TEXT, name TEXT NOT NULL,
    space_id TEXT REFERENCES spaces(id) ON DELETE SET NULL,
    accounts_json TEXT NOT NULL DEFAULT '[]',
    last_seen_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE UNIQUE INDEX IF NOT EXISTS lab_devices_udid ON lab_devices(udid) WHERE udid IS NOT NULL;
  CREATE INDEX IF NOT EXISTS lab_devices_space ON lab_devices(space_id) WHERE space_id IS NOT NULL;
  `,
  // v49 — when a session's conversation last moved: `sessions.activity_at`, what the sidebar and every
  // other list of sessions is ordered by. `updated_at` moves on every write to the row — a resume's
  // init, a status, a cursor, a rename — so ordering by it moved a session for being opened. This
  // moves only when a prompt goes out or the agent answers or finishes a turn (`SessionService`).
  //
  // Backfilled from the log: the newest prompt or reply each session has, else when it was made — the
  // two moments the column will record from here on, read back rather than invented. Safe to meet
  // twice: the version table keeps the ALTER from re-running, and the backfill only ever moves a time
  // forward, so a replay cannot pull a session back from a time written since.
  `
  ALTER TABLE sessions ADD COLUMN activity_at INTEGER NOT NULL DEFAULT 0;
  UPDATE sessions SET activity_at = MAX(activity_at, COALESCE(
    (SELECT MAX(ev.ts) FROM session_events ev WHERE ev.session_id = sessions.id AND ev.type IN ('user_message', 'assistant_text')),
    created_at));
  `,
  // v50 — act tickets (Teams Phase 3: approve → act). Numbered for the integration line, where v47–v49
  // (handoffs, lab, activity_at) come first: at merge this goes LAST, whatever its index, and its test
  // finds it by its text. An approved item's outward act — a post, an email, a DM — is one ticket: one
  // account, one consequence, bound to the hash of the bytes that were approved, and given the next
  // paced slot. `pressed_at` is the person's one click on its sheet; nothing else moves a ticket to
  // `scheduled`. `proof_url` and `screenshot` are what it left behind (or, after a failure, the
  // screenshot of what went wrong, with `error`). One live-or-done ticket per item: an item goes out
  // once. `review_id` and `item_id` are plain strings, as `runs.role_id` is: reviews go only with their
  // space, and the space's cascade takes the tickets. `team_act_holds` is the team's kill switch — a
  // row while every act of the team is held.
  // Nothing to backfill: no item was ever acted on by Realm before this.
  `
  CREATE TABLE IF NOT EXISTS team_act_tickets (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    review_id TEXT NOT NULL, item_id TEXT NOT NULL,
    kind TEXT NOT NULL, channel TEXT NOT NULL, account TEXT NOT NULL, recipient TEXT,
    content_hash TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'ready',
    slot_at INTEGER NOT NULL, slot_why TEXT NOT NULL DEFAULT 'next',
    pressed_at INTEGER, disclosure TEXT, acted_at INTEGER,
    proof_url TEXT, screenshot TEXT, error TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE UNIQUE INDEX IF NOT EXISTS team_act_tickets_item ON team_act_tickets(item_id) WHERE state <> 'cancelled';
  CREATE INDEX IF NOT EXISTS team_act_tickets_review ON team_act_tickets(review_id, state);
  CREATE INDEX IF NOT EXISTS team_act_tickets_account ON team_act_tickets(kind, channel, account, slot_at);
  CREATE INDEX IF NOT EXISTS team_act_tickets_space ON team_act_tickets(space_id, kind, slot_at);
  CREATE TABLE IF NOT EXISTS team_act_holds (
    space_id TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
    held_at INTEGER NOT NULL);
  `,
  // v51 — record types (dynamic Teams, PR 1). A team keeps the kinds of record it needs, each a folder
  // of Markdown files in the space's memory repo; v50 knew only `creators/` with four fixed sections.
  // `team_meta` is one row per team: the template it was made from (NULL for one made before
  // templates, or from "any" roles), copied rather than linked. `team_record_types` is one row per
  // kind: its key (what tools name), its words, its folder (one segment, unique in the space), and the
  // head fields and sections Realm draws, as JSON. `preset` names the preset it came from.
  // Found by its own text in its test (`team/migrate-dynamic.test.ts`), never by number: at merge it
  // stays ahead of the deliverables and risk-class migrations whatever its index.
  //
  // Backfilled, and safe to meet twice (INSERT OR IGNORE on keys that already hold): every team gets
  // a meta row, classed `creator-campaigns` when it has a Creator Manager or Content Producer from the
  // templates, a slideshow review or a review about a `creators/` record, or any act ticket — and each
  // such team gets the Creator type with exactly v50's sections. A team with no such signal gets no
  // type here; a `creators/` folder in its repo is adopted at boot (`team/record-types/adopt.ts`).
  // No existing row changes, nothing is deleted, and no file moves.
  `
  CREATE TABLE IF NOT EXISTS team_meta (
    space_id TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
    template TEXT,
    template_version INTEGER,
    created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS team_record_types (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    one TEXT NOT NULL, many TEXT NOT NULL,
    folder TEXT NOT NULL,
    glyph TEXT NOT NULL DEFAULT 'records',
    title_field TEXT NOT NULL DEFAULT '#',
    status_field TEXT,
    statuses_json TEXT NOT NULL DEFAULT '[]',
    head_json TEXT NOT NULL DEFAULT '[]',
    sections_json TEXT NOT NULL DEFAULT '[]',
    preset TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE UNIQUE INDEX IF NOT EXISTS team_record_types_key ON team_record_types(space_id, key);
  CREATE UNIQUE INDEX IF NOT EXISTS team_record_types_folder ON team_record_types(space_id, folder);
  INSERT OR IGNORE INTO team_meta (space_id, template, template_version, created_at)
    SELECT space_id, CASE WHEN creator THEN 'creator-campaigns' ELSE NULL END, CASE WHEN creator THEN 1 ELSE NULL END, made
    FROM (
      SELECT r.space_id AS space_id, MIN(r.created_at) AS made,
        (EXISTS (SELECT 1 FROM team_roles r2 WHERE r2.space_id = r.space_id AND r2.template IN ('creator-manager', 'content-producer'))
          OR EXISTS (SELECT 1 FROM team_reviews v WHERE v.space_id = r.space_id AND (v.kind = 'slideshows' OR v.record_path LIKE 'creators/%'))
          OR EXISTS (SELECT 1 FROM team_act_tickets t WHERE t.space_id = r.space_id)) AS creator
      FROM team_roles r GROUP BY r.space_id);
  INSERT OR IGNORE INTO team_record_types (id, space_id, key, one, many, folder, glyph, title_field, status_field, statuses_json, head_json, sections_json, preset, sort_order, archived, created_at, updated_at)
    SELECT hex(randomblob(13)), space_id, 'creator', 'Creator', 'Creators', 'creators', 'records', '#', 'Status',
      '["prospect","contacted","signed","paused","ended"]',
      '[{"key":"Status"},{"key":"Contact"},{"key":"Sends from"}]',
      '[{"heading":"Deal","shape":"properties"},{"heading":"Accounts","shape":"entries","parts":["vault","device","consent"]},{"heading":"Deadlines","shape":"list","dated":true},{"heading":"Content","shape":"list","dated":true}]',
      'creator', 0, 0, created_at, created_at
    FROM team_meta WHERE template = 'creator-campaigns';
  `,
  // v52 — generic deliverables (dynamic Teams, PR 2). An item of a review is files, text and metadata,
  // drawn by what it is and carrying an optional proposed outward action, instead of a business's four
  // fixed kinds. `meta_json` is the item's free key/values ("Subject", "Due"); `format` is a renderer
  // hint (images|pdf|markdown|email|message|diff|links|table|text|files; NULL = infer it); `action_json`
  // is the outward act it proposes (NULL = nothing leaves Realm); `edited_by` is 'user' when the person
  // edited that version's text before approving. Numbered for the integration line after v51 (record
  // types): its test finds it by its text.
  //
  // Backfilled: every legacy item gets the action it already implied, by exactly `actKindFor`'s rules
  // (a slideshow is a post; a message is an email on an email channel, else a DM), marked `legacy`, and
  // only where its target names both a channel and an account — the two a ticket needs. Slideshows are
  // drawn as images. `team_reviews.kind` stays, read as a free label; `target_json` stays as the
  // fallback; the hash covers files and body only, and neither moved. Safe to meet twice: each update
  // only fills what is still NULL.
  `
  ALTER TABLE team_review_items ADD COLUMN meta_json TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE team_review_items ADD COLUMN format TEXT;
  ALTER TABLE team_review_items ADD COLUMN action_json TEXT;
  ALTER TABLE team_review_items ADD COLUMN edited_by TEXT;
  UPDATE team_review_items SET action_json = json_object(
      'verb', CASE WHEN (SELECT kind FROM team_reviews r WHERE r.id = review_id) = 'slideshows' THEN 'post'
                   WHEN lower(trim(json_extract(target_json, '$.channel'))) IN ('email', 'mail') THEN 'email' ELSE 'dm' END,
      'connector', 'channel:' || lower(trim(json_extract(target_json, '$.channel'))),
      'account', json_extract(target_json, '$.account'),
      'to', json_extract(target_json, '$.to'),
      'legacy', 1)
    WHERE action_json IS NULL AND target_json IS NOT NULL AND json_valid(target_json)
      AND trim(COALESCE(json_extract(target_json, '$.channel'), '')) <> ''
      AND json_extract(target_json, '$.account') IS NOT NULL
      AND (SELECT kind FROM team_reviews r WHERE r.id = review_id) IN ('slideshows', 'message');
  UPDATE team_review_items SET format = 'images'
    WHERE format IS NULL AND (SELECT kind FROM team_reviews r WHERE r.id = review_id) = 'slideshows';
  `,
  // v53 — tool classes (dynamic Teams, PR 3), after record types and deliverables, and found by its
  // text, never its number. A person's word on what a connector's tool does to the world (the
  // dynamic-Teams plan, §4.2): only these OVERRIDES are stored — Realm's own tools and the vendor
  // table are code (`risk-class.ts`), and a server's annotations are read live. `connector` is
  // `mcp:<server row id>`, `realm:<provider>` or `surface:<origin or bundle id>`; `tool` is a name, or
  // `*` for the whole connector. `seal` is main's stamp, required before a row may LOWER a class below
  // what Realm derived; a row without one only ever raises. Per profile, because a connector's tools
  // do the same thing in every space of it. Nothing to backfill: nobody has said anything yet.
  `
  CREATE TABLE IF NOT EXISTS tool_classes (
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    connector TEXT NOT NULL,
    tool TEXT NOT NULL,
    class TEXT NOT NULL,
    verb TEXT,
    seal TEXT,
    set_at INTEGER NOT NULL,
    PRIMARY KEY (profile_id, connector, tool));
  `,
  // v54 — team policies (dynamic Teams, PR 4a), after the tool classes, and found by its text. What a
  // call to each kind of tool, each connector or each tool does in a team's space: `auto` (goes ahead),
  // `ask` (Realm's card), `ticket` (waits for Review and a press) or `block` (never runs). `scope` is
  // class|verb|connector|tool and `scope_key` what it names ('irreversible-external', 'post',
  // 'mcp:<row id>', 'mcp:<row id>#send_message'). `caps_json` and `checks_json` go with auto and
  // ticket. `seal` is main's stamp, and a row looser than the class floor holds only with one that
  // checks out on this Mac; `set_by` says who wrote it: 'migration', 'template' or 'user'.
  //
  // Backfilled, for every team (a space with a `team_meta` row): the four class floors as explicit
  // rows, so the Policies page shows what is in force — reading and changing this space go ahead,
  // anything elsewhere asks. The creator-campaigns verb rows (posts, DMs, email under a ticket) are
  // v55's, with the generic tickets that carry them out. A team made after this gets the same four
  // rows the moment its `team_meta` row is written (the trigger), so no read ever has to write them.
  // Safe to meet twice: every insert is OR IGNORE on the (space, scope, key) index.
  `
  CREATE TABLE IF NOT EXISTS team_policies (
    id TEXT PRIMARY KEY,
    space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    scope TEXT NOT NULL,
    scope_key TEXT NOT NULL,
    decision TEXT NOT NULL,
    caps_json TEXT NOT NULL DEFAULT '{}',
    checks_json TEXT NOT NULL DEFAULT '[]',
    set_by TEXT NOT NULL,
    seal TEXT,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE UNIQUE INDEX IF NOT EXISTS team_policies_scope ON team_policies(space_id, scope, scope_key);
  INSERT OR IGNORE INTO team_policies (id, space_id, scope, scope_key, decision, caps_json, checks_json, set_by, created_at, updated_at)
    SELECT hex(randomblob(13)), m.space_id, 'class', f.class, f.decision, '{}', '[]', 'migration', m.created_at, m.created_at
    FROM team_meta m CROSS JOIN (
      SELECT 1 AS n, 'read' AS class, 'auto' AS decision
      UNION ALL SELECT 2, 'internal-write', 'auto'
      UNION ALL SELECT 3, 'reversible-external', 'ask'
      UNION ALL SELECT 4, 'irreversible-external', 'ask') f
    ORDER BY m.space_id, f.n;
  CREATE TRIGGER IF NOT EXISTS team_policies_floors AFTER INSERT ON team_meta BEGIN
    INSERT OR IGNORE INTO team_policies (id, space_id, scope, scope_key, decision, caps_json, checks_json, set_by, created_at, updated_at)
      SELECT hex(randomblob(13)), NEW.space_id, 'class', f.class, f.decision, '{}', '[]', 'template', NEW.created_at, NEW.created_at
      FROM (
        SELECT 'read' AS class, 'auto' AS decision
        UNION ALL SELECT 'internal-write', 'auto'
        UNION ALL SELECT 'reversible-external', 'ask'
        UNION ALL SELECT 'irreversible-external', 'ask') f;
  END;
  `,
  // The boot permission scan's index, on the v21/v22 pattern. `markStaleOnBoot` asks every
  // session "which permission_request has no permission_response" before the server listens, and the
  // `(session_id, seq)` index finds a session's rows but not those two types among them: every boot read
  // the whole event log (~320 MB of pages on a heavy home) to keep about a thousand rows. PARTIAL on
  // exactly the query's `type IN (...)`, so the planner can prove the query implies it; the two types
  // are written once per approval, so the append path barely pays for it.
  //
  // Index-only: nothing to backfill, and every query it serves returns the same rows without it.
  // `IF NOT EXISTS` so a home where it was added by hand meets it safely.
  `CREATE INDEX IF NOT EXISTS session_events_permissions ON session_events(session_id, seq)
    WHERE type IN ('permission_request', 'permission_response');`,
  // Compressed event payloads, found by its text. `session_events.payload_json` may now hold a
  // BLOB: a codec byte and the deflated UTF-8 of the same JSON text (`store/event-payload.ts`). The
  // storage class is the marker, so the events table is untouched and a text row stays readable as
  // it always was. New events are written compressed when that pays; the rows already here are
  // compressed after boot, in small batches, by `PayloadCompactor`, which keeps its place in this
  // one-row table (`done` is the last seq it has looked at). Nothing is rewritten in the migration,
  // so it costs the same however large the history is. Safe to meet twice.
  //
  // `event_tool_names` holds a compressed tool call's `name` (as `tool`), so the Usage page can rank tools
  // without inflating every call; a call stored as text has no row, and `json_extract` reads its
  // name as before. It goes with its event (a truncate, a deleted session) by the cascade.
  `
  CREATE TABLE IF NOT EXISTS event_tool_names (
    seq INTEGER PRIMARY KEY REFERENCES session_events(seq) ON DELETE CASCADE,
    tool TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS event_payload_compaction (id INTEGER PRIMARY KEY CHECK (id = 1), done INTEGER NOT NULL);
  INSERT OR IGNORE INTO event_payload_compaction (id, done) VALUES (1, 0);
  `,
  // The phones paired with this Mac (Plan 28, Realm Mobile), found by its text. One row per phone:
  // its signing key, which the relay checks it against and its id is derived from; its Noise key,
  // which every handshake must show again; and what Settings ▸ Devices lists. Public keys only, as `b64u` text —
  // the Mac's own private keys are sealed under the `remote` secret domain and never come near here.
  //
  // Remove deletes the row rather than marking it: the relay is sent the new list at once and forgets
  // the key, so a revoked row would describe a phone that can no longer connect to anything. Nothing
  // to backfill — Phase 1 kept its pairings in a scratch home's `devices.json`, never in a real one —
  // and `IF NOT EXISTS`, so the statement is safe to meet twice.
  `
  CREATE TABLE IF NOT EXISTS remote_devices (
    phone_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    model TEXT NOT NULL,
    dh_pub TEXT NOT NULL,
    sign_pub TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    last_seen INTEGER);
  `,
  // The relay each paired phone dials (Realm Mobile, PROTOCOL.md §3.3): where it paired, then wherever
  // the Mac last saw it. A Mac moved to another relay keeps dialling every relay one of its phones is
  // still on, and tells each phone where to find it now. NULL for every phone paired before this:
  // RemoteService takes those to be on the relay the Mac dialled then, the only one they can have been
  // paired on, and writes it in as it starts.
  `ALTER TABLE remote_devices ADD COLUMN relay TEXT;`,
  // How far Realm has read each session for memory, found by its text (memory/extract.ts). One row per
  // session Realm has learned from: `through_seq` is the last event the extraction read, so the next
  // one starts after it and nothing is read twice; `agent_saved` is whether the session's own agent
  // saved memory at any point, kept because the tool calls that said so are behind the cursor now.
  // It goes with its session by the cascade. Nothing to backfill — no session has been read yet — and
  // `IF NOT EXISTS`, so the statement is safe to meet twice.
  `
  CREATE TABLE IF NOT EXISTS memory_learned (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    through_seq INTEGER NOT NULL,
    agent_saved INTEGER NOT NULL DEFAULT 0,
    learned_at INTEGER NOT NULL);
  `,
  // Teams v2 (contracts/teammates.ts): the first Teams' roles become permanent teammates, in the same
  // table. A teammate is addressed by its handle, drawn by its icon (a shape and a colour), works in its
  // folder (NULL: the space's), may be the space's Lead, sits in one of the person's sidebar groups, and
  // owns one home session. Handles and icons of the roles already here are filled in at boot
  // (`TeammatesStore.backfill`), because the icon is rolled from the old Realmite's seed in code.
  //
  // `sessions.teammate_id` tags a teammate's home session and every session it or its sessions started,
  // so the sidebar lists them under it rather than hiding them; `asked_by_session_id` is the session
  // that handed the work over, which the teammate's Sessions list nests it under. Nothing is dropped:
  // the old Teams' tables and columns stay where they are, unread.
  `
  ALTER TABLE team_roles ADD COLUMN handle TEXT;
  ALTER TABLE team_roles ADD COLUMN icon_json TEXT;
  ALTER TABLE team_roles ADD COLUMN folder TEXT;
  ALTER TABLE team_roles ADD COLUMN is_lead INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE team_roles ADD COLUMN group_name TEXT;
  ALTER TABLE team_roles ADD COLUMN home_session_id TEXT;
  ALTER TABLE sessions ADD COLUMN teammate_id TEXT;
  ALTER TABLE sessions ADD COLUMN teammate_home INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE sessions ADD COLUMN asked_by_session_id TEXT;
  CREATE INDEX IF NOT EXISTS sessions_teammate ON sessions(teammate_id) WHERE teammate_id IS NOT NULL;
  `,
  // The accounts each agent CLI can run on (contracts/accounts.ts), found by its text. An added
  // account is a folder under Realm's home that the CLI's login signed in; `config_dir` NULL is the
  // CLI's own folder, seeded here so every CLI has the account it always had and a rename has a row
  // to land on. `email` and `plan` are what the CLI last reported; whether it is signed in is asked
  // fresh, never kept. `INSERT OR IGNORE`, so the statement is safe to meet twice.
  `
  CREATE TABLE IF NOT EXISTS agent_accounts (
    id TEXT PRIMARY KEY,
    kind TEXT NOT NULL,
    label TEXT NOT NULL,
    config_dir TEXT,
    email TEXT,
    plan TEXT,
    created_at INTEGER NOT NULL);
  INSERT OR IGNORE INTO agent_accounts (id, kind, label, config_dir, created_at) VALUES
    ('default-claude', 'claude', 'Default', NULL, 0), ('default-codex', 'codex', 'Default', NULL, 0);
  `,
  // The account a session runs on. NULL — every session before this — is the CLI's own default
  // account, and an account's removal puts its sessions back there.
  `ALTER TABLE sessions ADD COLUMN account_id TEXT REFERENCES agent_accounts(id) ON DELETE SET NULL;`,
  // A space's Team access (contracts/teammates.ts): the one mode every teammate in it is put on. No row
  // is a space whose teammates are set one by one, which is every space before this, so nothing is
  // backfilled. Its own table rather than a `settings` key, so it goes with its space, and so it is
  // nowhere `settings.set` or an agent's `settings_set` reaches. `IF NOT EXISTS`: safe to meet twice.
  `
  CREATE TABLE IF NOT EXISTS space_team_access (
    space_id TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
    mode TEXT NOT NULL,
    set_at INTEGER NOT NULL);
  `,
  // The mode a scheduled task's runs start in (SEC-08). Every run a schedule fired used to be Full access;
  // now the row holds the mode: the person's pick for a task they made, the making session's mode for
  // one an agent made. A task that exists already keeps the Full access it has always run in, and the
  // person lowers it in the task's Permissions menu. A teammate's clock (`role_id`) is left NULL: it
  // makes no run, and fires in the teammate's mode. The ALTER makes a second run fail before the UPDATE,
  // inside the migration's transaction.
  `
  ALTER TABLE schedules ADD COLUMN permission_mode TEXT;
  UPDATE schedules SET permission_mode = 'bypassPermissions' WHERE role_id IS NULL;
  `,
  // The zone a schedule's next firing is computed in, and the wall-clock slot it last fired
  // (`SchedulesStore`). Both NULL on every row before this: the first tick gives such a row the
  // Mac's zone then, the one its `next_run_at` was computed in, and reads its last slot off
  // `last_run_at`. Nothing is read here, so the migration costs a boot nothing. The ALTERs make a
  // second run fail inside the migration's transaction.
  `
  ALTER TABLE schedules ADD COLUMN time_zone TEXT;
  ALTER TABLE schedules ADD COLUMN last_slot TEXT;
  `,
  // The window a teammate's home chat is compacted against (contracts/teammates.ts). NULL, every
  // teammate before this, is TEAMMATE_HOME_COMPACT_WINDOW, so nothing is backfilled and a later change
  // to the default reaches them. A second run fails on the ALTER, inside the migration's transaction.
  `ALTER TABLE team_roles ADD COLUMN compact_window INTEGER;`,
  // The Command key the double-tap is read on (contracts/global-keys.ts), Left when unset. Before the
  // choice it took either key, and the switch was all a home could save: one saved on keeps Either.
  // An unset switch and one saved off read Left. `INSERT OR IGNORE`: safe to meet twice, and a side
  // already chosen is kept.
  `
  INSERT OR IGNORE INTO settings (key, value_json)
    SELECT 'keys.doubleTapSide', '"either"' FROM settings WHERE key = 'keys.doubleTapCommand' AND value_json = 'true';
  `,
  // The session whose agent made a schedule (`Schedule.createdBySession`). NULL, every row before this,
  // reads as the person's: nothing recorded which agent made which, so none is an agent's own to change
  // without a card. A second run fails on the ALTER, inside the migration's transaction.
  `ALTER TABLE schedules ADD COLUMN created_by_session TEXT;`,
  // How far event retention has read each session (`store/event-retention.ts`): `through_seq` is the
  // last event it looked at, so an idle session is read once and a session that wakes and goes quiet
  // again is read from there. It goes with its session by the cascade. Nothing to backfill, and
  // `IF NOT EXISTS`, so the statement is safe to meet twice.
  `
  CREATE TABLE IF NOT EXISTS event_retention (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    through_seq INTEGER NOT NULL);
  `,
  // A lead's sub-agents, newest first, a page at a time (`delegation.children`): the sessions naming it
  // as their dispatcher, read by that column and ordered by when each was made, id breaking a tie.
  // Without it every read scanned the table and sorted. `IF NOT EXISTS`: safe to meet twice.
  `CREATE INDEX IF NOT EXISTS sessions_dispatched_by ON sessions(dispatched_by_session_id, created_at, id);`,
  // A session's events of one type, newest or oldest first (`lastOfType`, `lastOfTypes`, the typed
  // reads of `listOfTypes` and `listBefore`). `(session_id, seq)` finds a session's rows but not one
  // type among them, so a read for a type the session rarely writes walked its whole log. Index-only:
  // nothing to backfill, every query it serves returns the same rows without it, and it is built in
  // under two seconds on an 800k-event home. `IF NOT EXISTS`: safe to meet twice.
  `CREATE INDEX IF NOT EXISTS session_events_type ON session_events(session_id, type, seq);`,
  `
  CREATE TABLE IF NOT EXISTS delegation_groups (
    id TEXT PRIMARY KEY,
    lead_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    member_key TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    completed_at INTEGER,
    full_report INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'waiting',
    UNIQUE(lead_id, member_key));
  CREATE TABLE IF NOT EXISTS delegation_group_members (
    group_id TEXT NOT NULL REFERENCES delegation_groups(id) ON DELETE CASCADE,
    child_id TEXT NOT NULL,
    title TEXT NOT NULL,
    outcome TEXT,
    settled_at INTEGER,
    summary TEXT,
    report TEXT,
    PRIMARY KEY(group_id, child_id));
  CREATE INDEX IF NOT EXISTS delegation_group_members_child ON delegation_group_members(child_id);
  CREATE TABLE IF NOT EXISTS delegation_follow_ups (
    id TEXT PRIMARY KEY,
    group_id TEXT NOT NULL REFERENCES delegation_groups(id) ON DELETE CASCADE,
    message_json TEXT,
    created_at INTEGER NOT NULL,
    send_now INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending');
  CREATE INDEX IF NOT EXISTS delegation_follow_ups_group ON delegation_follow_ups(group_id);
  `,
  `
  ALTER TABLE checkpoints ADD COLUMN design_after TEXT;
  ALTER TABLE checkpoints ADD COLUMN design_applied INTEGER;
  `,
  `
  CREATE TABLE IF NOT EXISTS library_stars (
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    path TEXT NOT NULL,
    PRIMARY KEY(profile_id, path));
  `,
  `
  CREATE TABLE IF NOT EXISTS library_file_details (
    path TEXT PRIMARY KEY,
    size INTEGER NOT NULL,
    mtime REAL NOT NULL,
    detail TEXT,
    progress REAL,
    progress_mtime REAL,
    progress_size INTEGER);
  CREATE TABLE IF NOT EXISTS library_visits (
    profile_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
    seen_at INTEGER NOT NULL);
  `,
  goalModeMigration,
  dropDictationCleanUpMigration,
  sessionHostMigration,
  // Cloud hosts: a machine Realm made on the user's own cloud account (GCP, AWS or Blaxel) to run a
  // headless realm-server for cloud sessions. A row is the only record on this Mac that a billed
  // resource exists, so losing one leaves a host running that nothing will ever stop: deleting a
  // space sets `space_id` NULL instead of cascading, and leaves the machine running. Realm never
  // destroys a machine on its own: the row goes only when the user removes the machine and the
  // provider confirms it is gone.
  // `last_state` is the provider's last answer, kept so the running-hosts indicator can draw before
  // anyone asks the provider again; the provider is the truth. `provider_ref` is NULL until create
  // returns. Found by its text. Safe to meet twice.
  `
  CREATE TABLE IF NOT EXISTS cloud_hosts (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    space_id TEXT REFERENCES spaces(id) ON DELETE SET NULL,
    name TEXT NOT NULL,
    region TEXT NOT NULL,
    spec_json TEXT NOT NULL,
    provider_ref TEXT,
    endpoint_json TEXT,
    realm_version TEXT,
    last_state TEXT NOT NULL DEFAULT 'unknown',
    last_state_at INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS cloud_hosts_space ON cloud_hosts(space_id);
  CREATE UNIQUE INDEX IF NOT EXISTS cloud_hosts_ref ON cloud_hosts(provider, provider_ref) WHERE provider_ref IS NOT NULL;
  `,
  nativeTerminalViewMigration,
  // A session whose turns run on another computer (`sessions.host`), and the session that runs them
  // there. The host's own realm-server holds the real one; this Mac keeps a mirror of its events, and
  // `mirrored_seq` is the host's seq of the last event mirrored, which is where a dropped link resumes.
  // No foreign key to cloud_hosts: a host row may be removed while a mirror of its work is kept.
  // Found by its text. Safe to meet twice.
  `
  CREATE TABLE IF NOT EXISTS host_sessions (
    session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
    host_id TEXT NOT NULL,
    remote_space_id TEXT NOT NULL,
    remote_session_id TEXT NOT NULL,
    mirrored_seq INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL);
  CREATE UNIQUE INDEX IF NOT EXISTS host_sessions_remote ON host_sessions(host_id, remote_session_id);
  `,
  cloudHostAccountMigration,
  cloudHostAccountIdMigration,
  sessionPlanSeqMigration,
  sessionPlanSeqBackfill,
  browsersIncognitoMigration,
  documentsPinnedMigration,
  cloudHostDriverMigration,
  cloudHostDriverBackfill,
  cloudHostOptionsMigration,
  cloudHostSshMigration,
  cloudHostKeyMigration,
  cloudHostOsMigration,
  cloudHostArchMigration,
  cloudHostRemotePortMigration,
  cloudHostSetupStateMigration,
  cloudHostLabelsMigration,
  cloudHostRunningSinceMigration,
  // Each computer's bring-up steps and how each went, read by the Add modal while it sets up:
  // waiting | running | done | failed | skipped. Found by its text. Safe to meet twice.
  `
  CREATE TABLE IF NOT EXISTS computer_setup_steps (
    host_id TEXT NOT NULL REFERENCES cloud_hosts(id) ON DELETE CASCADE,
    step TEXT NOT NULL,
    state TEXT NOT NULL,
    started_at INTEGER,
    ended_at INTEGER,
    error TEXT,
    fix TEXT,
    PRIMARY KEY (host_id, step));
  `,
  // Sends, answers and interrupts for a session on another computer, held while the link is down and
  // sent in order when it is back. `delivery_id` lets the computer refuse a second copy. Found by its
  // text. Safe to meet twice.
  `
  CREATE TABLE IF NOT EXISTS host_outbox (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    method TEXT NOT NULL,
    params_json TEXT NOT NULL,
    delivery_id TEXT NOT NULL,
    created_at INTEGER NOT NULL);
  CREATE INDEX IF NOT EXISTS host_outbox_session ON host_outbox(session_id, created_at);
  `,
  // On the computer: the delivery ids it has acted on for each Mac (`client`), with the result it gave,
  // kept until that Mac confirms the reply, so a resend returns the first result instead of acting
  // twice. Found by its text. Safe to meet twice.
  `
  CREATE TABLE IF NOT EXISTS host_deliveries (
    client TEXT NOT NULL,
    delivery_id TEXT NOT NULL,
    method TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (client, delivery_id));
  `,
  // The messages waiting for a session's turn to end (`sessions/queue-store.ts`), which a restart used
  // to clear. `message_json` is the whole `SendMessage`. Safe to meet twice.
  `
  CREATE TABLE IF NOT EXISTS queued_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    queued_at INTEGER NOT NULL,
    message_json TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS queued_messages_session ON queued_messages(session_id, position);
  `,
  // The team board (`teammates/board-store.ts`): a row per pull request in a space, and per piece of work
  // without one. `round_head` is the last head a failed
  // round was counted for, and the `told_` columns the head each kind of news was last told for. Safe to meet twice.
  `
  CREATE TABLE IF NOT EXISTS team_board (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
    pr_key TEXT, pr_owner TEXT, pr_repo TEXT, pr_number INTEGER,
    title TEXT NOT NULL,
    owner_id TEXT,
    session_id TEXT,
    next_id TEXT,
    verdict TEXT, verdict_head TEXT, verdict_by TEXT,
    note TEXT,
    state TEXT NOT NULL DEFAULT 'open',
    head_sha TEXT,
    draft INTEGER NOT NULL DEFAULT 0,
    checks TEXT NOT NULL DEFAULT 'none',
    conflicts INTEGER NOT NULL DEFAULT 0,
    failed_rounds INTEGER NOT NULL DEFAULT 0, round_head TEXT,
    told_failed TEXT, told_finished TEXT, told_conflicts TEXT,
    moved_at INTEGER NOT NULL, created_at INTEGER NOT NULL, closed_at INTEGER);
  CREATE UNIQUE INDEX IF NOT EXISTS team_board_pr ON team_board(space_id, pr_key) WHERE pr_key IS NOT NULL;
  CREATE INDEX IF NOT EXISTS team_board_open ON team_board(pr_key) WHERE state = 'open';
  `,
  sessionHostProjectMigration,
  cloudHostNeverMadeMigration,
  cloudHostTunnelBackfill,
  sessionThroughLinkMigration,
  sessionForkedFromSeqMigration,
  itemSectionMigration,
  agentViewsMigration,
  sessionForkedFromSeqRepairMigration,
  libraryViewsMigration,
  `
  CREATE TABLE IF NOT EXISTS session_import_spaces (
    space_id TEXT PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
    updated_at INTEGER NOT NULL
  );
  `,
  sessionImportEnvironmentMigration,
  itemSectionRepairMigration,
];

/** The `[table, column]` a migration adds, for an ALTER that a database which already has the column
 *  must skip rather than fail on: SQLite has no ADD COLUMN IF NOT EXISTS. */
export const migrationAdds = new Map<string, [string, string]>([
  [sessionHostMigration, ["sessions", "host"]],
  [cloudHostAccountMigration, ["cloud_hosts", "account"]],
  [cloudHostAccountIdMigration, ["cloud_hosts", "account_id"]],
  [sessionPlanSeqMigration, ["sessions", "plan_seq"]],
  [browsersIncognitoMigration, ["browsers", "incognito"]],
  [documentsPinnedMigration, ["document_workspaces", "pinned_paths_json"]],
  [cloudHostDriverMigration, ["cloud_hosts", "driver"]],
  [cloudHostOptionsMigration, ["cloud_hosts", "options_json"]],
  [cloudHostSshMigration, ["cloud_hosts", "ssh_json"]],
  [cloudHostKeyMigration, ["cloud_hosts", "host_key_fp"]],
  [cloudHostOsMigration, ["cloud_hosts", "os"]],
  [cloudHostArchMigration, ["cloud_hosts", "arch"]],
  [cloudHostRemotePortMigration, ["cloud_hosts", "remote_port"]],
  [cloudHostSetupStateMigration, ["cloud_hosts", "setup_state"]],
  [cloudHostLabelsMigration, ["cloud_hosts", "labels_json"]],
  [cloudHostRunningSinceMigration, ["cloud_hosts", "running_since"]],
  [sessionHostProjectMigration, ["sessions", "host_project_json"]],
  [cloudHostNeverMadeMigration, ["cloud_hosts", "never_made"]],
  [sessionThroughLinkMigration, ["sessions", "made_through_link"]],
  [sessionForkedFromSeqMigration, ["sessions", "forked_from_seq"]],
  [sessionForkedFromSeqRepairMigration, ["sessions", "forked_from_seq"]],
  [itemSectionMigration, ["items", "section"]],
  [itemSectionRepairMigration, ["items", "section"]],
]);

/** The `[table, column]` pairs a migration reads, for a data migration with nothing to move in a
 *  database that lacks one. `openDatabase` records it as applied without running it: SQL alone cannot
 *  skip a statement that names a missing column. */
export const migrationReads = new Map<string, [string, string][]>([
  [sessionImportEnvironmentMigration, [["sessions", "environment_id"], ["sessions", "status"]]],
  [goalModeMigration, [["sessions", "permission_mode"], ["session_goals", "status"]]],
  [sessionHostMigration, [["sessions", "id"]]],
  [dropDictationCleanUpMigration, [["settings", "value_json"]]],
  [nativeTerminalViewMigration, [["settings", "value_json"]]],
  [cloudHostAccountMigration, [["cloud_hosts", "id"]]],
  [cloudHostAccountIdMigration, [["cloud_hosts", "id"]]],
  [sessionPlanSeqMigration, [["sessions", "id"]]],
  [sessionPlanSeqBackfill, [["sessions", "plan_seq"], ["session_events", "payload_json"], ["event_tool_names", "tool"]]],
  [browsersIncognitoMigration, [["browsers", "id"]]],
  [documentsPinnedMigration, [["document_workspaces", "id"]]],
  [cloudHostDriverMigration, [["cloud_hosts", "id"]]],
  [cloudHostOptionsMigration, [["cloud_hosts", "id"]]],
  [cloudHostSshMigration, [["cloud_hosts", "id"]]],
  [cloudHostKeyMigration, [["cloud_hosts", "id"]]],
  [cloudHostOsMigration, [["cloud_hosts", "id"]]],
  [cloudHostArchMigration, [["cloud_hosts", "id"]]],
  [cloudHostRemotePortMigration, [["cloud_hosts", "id"]]],
  [cloudHostSetupStateMigration, [["cloud_hosts", "id"]]],
  [cloudHostLabelsMigration, [["cloud_hosts", "id"]]],
  [cloudHostRunningSinceMigration, [["cloud_hosts", "id"]]],
  [sessionHostProjectMigration, [["sessions", "id"]]],
  [cloudHostNeverMadeMigration, [["cloud_hosts", "id"]]],
  [cloudHostDriverBackfill, [["cloud_hosts", "driver"]]],
  [cloudHostTunnelBackfill, [["cloud_hosts", "setup_state"]]],
  [sessionThroughLinkMigration, [["sessions", "id"]]],
  [sessionForkedFromSeqMigration, [["sessions", "id"]]],
  [sessionForkedFromSeqRepairMigration, [["sessions", "id"]]],
  [itemSectionMigration, [["items", "id"]]],
  [itemSectionRepairMigration, [["items", "id"]]],
]);
