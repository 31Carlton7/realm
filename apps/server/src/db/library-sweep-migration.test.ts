import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { createSweepBackups, LIBRARY_SWEEP_KEY, runLibrarySweep, undoLibrarySweep } from "../sessions/library-sweep";
import { SettingsStore } from "../store/settings";
import { openDatabase } from "./database";
import { migrations } from "./migrations";

const tables = (db: ReturnType<typeof openDatabase>) =>
  (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'library_sweep_%' ORDER BY name").all() as { name: string }[]).map((r) => r.name);

it("is no migration, so picking the sweep onto 3.0.x leaves 3.1's migrations in their places", () => {
  // THE mutant: the backup tables back in the list, where on 3.0.x they take browsersIncognitoMigration's slot.
  expect(migrations.some((m) => m.includes("library_sweep"))).toBe(false);
  const db = openDatabase(join(tempDir("realm-library-sweep-backups-"), "realm.db"));
  try {
    expect(tables(db)).toEqual([]);
  } finally {
    db.close();
  }
});

it("lets every migration apply on a home that already has the backup tables", () => {
  const path = join(tempDir("realm-library-sweep-backups-"), "realm.db");
  const before = new DatabaseSync(path);
  createSweepBackups(before);
  before.close();
  const db = openDatabase(path);
  try {
    expect(db.prepare("SELECT MAX(version) AS v FROM schema_version").get()).toEqual({ v: migrations.length });
    expect(tables(db)).toEqual(["library_sweep_artifacts", "library_sweep_events"]);
  } finally {
    db.close();
  }
});

it("makes the backup tables, which keep a compressed payload as bytes and a plain one as text", () => {
  const db = openDatabase(join(tempDir("realm-library-sweep-backups-"), "realm.db"));
  try {
    createSweepBackups(db);
    expect(tables(db)).toEqual(["library_sweep_artifacts", "library_sweep_events"]);
    db.prepare("INSERT INTO library_sweep_events (seq, session_id, payload_json) VALUES (1, 's', ?), (2, 's', ?)").run("{}", new Uint8Array([1, 2, 3]));
    expect(db.prepare("SELECT typeof(payload_json) AS t FROM library_sweep_events ORDER BY seq").all()).toEqual([{ t: "text" }, { t: "blob" }]);
    db.prepare("INSERT INTO library_sweep_artifacts VALUES ('s:1:/w/a.png', 's', 1, 'output', '/w/a.png', 'a.png', 'png', 1)").run();
    expect(db.prepare("SELECT COUNT(*) AS n FROM library_sweep_artifacts").get()).toEqual({ n: 1 });
    // Met twice, it keeps what a backup already holds.
    createSweepBackups(db);
    expect(db.prepare("SELECT COUNT(*) AS n FROM library_sweep_events").get()).toEqual({ n: 2 });
  } finally {
    db.close();
  }
});

it("lets an undo run on a home the sweep never touched", () => {
  const db = openDatabase(join(tempDir("realm-library-sweep-backups-"), "realm.db"));
  try {
    expect(undoLibrarySweep(db, new SettingsStore(db))).toEqual({ events: 0, rows: 0 });
  } finally {
    db.close();
  }
});

/** A home as v3.0.10 left it, written by hand: the tables the sweep and 3.1's two migrations touch, at
 *  the version before those two, with one turn that listed a file the other session wrote alongside it. */
function homeAt3010(path: string): void {
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
    CREATE TABLE spaces (id TEXT PRIMARY KEY, folder_path TEXT);
    CREATE TABLE environments (id TEXT PRIMARY KEY, path TEXT NOT NULL);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, space_id TEXT, environment_id TEXT);
    CREATE TABLE session_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, ts INTEGER NOT NULL, type TEXT NOT NULL, payload_json TEXT NOT NULL);
    CREATE TABLE artifacts (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL, path TEXT NOT NULL, name TEXT NOT NULL, ext TEXT NOT NULL, ts INTEGER NOT NULL);
    CREATE TABLE browsers (id TEXT PRIMARY KEY, url TEXT NOT NULL);
    CREATE TABLE document_workspaces (id TEXT PRIMARY KEY, tabs_json TEXT NOT NULL);
    INSERT INTO environments VALUES ('ea', '/w/a'), ('eb', '/w/b');
    INSERT INTO sessions VALUES ('a', NULL, 'ea'), ('b', NULL, 'eb');
    INSERT INTO session_events (session_id, ts, type, payload_json) VALUES
      ('b', 900, 'status', '{"status":"running"}'),
      ('b', 1100, 'tool_call', '{"toolUseId":"w","name":"Write","input":{"file_path":"/w/b/x.png","content":""},"parentToolUseId":null}'),
      ('a', 1000, 'status', '{"status":"running"}'),
      ('b', 1500, 'status', '{"status":"idle"}'),
      ('a', 2000, 'status', '{"status":"idle"}'),
      ('a', 2000, 'files_made', '{"settledAt":2000,"files":[{"path":"/w/b/x.png","size":1}],"totalFiles":1}');
    INSERT INTO artifacts VALUES ('b:2:/w/b/x.png', 'b', 2, 'output', '/w/b/x.png', 'x.png', 'png', 1100),
      ('a:6:/w/b/x.png', 'a', 6, 'output', '/w/b/x.png', 'x.png', 'png', 2000);
  `);
  before.prepare("INSERT INTO schema_version VALUES (?, 0)").run(V3010);
  before.close();
}

/** v3.0.10's version: on main, the one before browsers.incognito (then pinned_paths_json); on the
 *  3.0.x line, which has neither, the whole list. */
const INCOGNITO = migrations.findIndex((m) => m.includes("ALTER TABLE browsers ADD COLUMN incognito"));
const V3010 = INCOGNITO >= 0 ? INCOGNITO : migrations.length;

const columns = (db: DatabaseSync, table: string) => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

it("updates a home from v3.0.10, through 3.0.11's sweep, to 3.1's migrations, and sweeps it once", async () => {
  if (INCOGNITO >= 0) {
    expect(migrations[INCOGNITO + 1]).toContain("ALTER TABLE document_workspaces ADD COLUMN pinned_paths_json");
  }
  const path = join(tempDir("realm-library-sweep-update-"), "realm.db");
  homeAt3010(path);

  // 3.0.11: no migration; the sweep runs on the home as it is.
  const on3011 = new DatabaseSync(path);
  const swept = await runLibrarySweep({ db: on3011, settings: new SettingsStore(on3011), home: "/nowhere", groups: ["indexedElsewhere"] });
  expect(swept).toMatchObject({ files: 1, madeRows: 1, groups: { indexedElsewhere: 1 } });
  expect(on3011.prepare("SELECT MAX(version) AS v FROM schema_version").get()).toEqual({ v: V3010 });
  const marker = new SettingsStore(on3011).get(LIBRARY_SWEEP_KEY);
  on3011.close();

  // 3.1: both migrations in their places, the marker kept, and no second sweep. (On the 3.0.x line,
  // the same home opened again.)
  const db = openDatabase(path);
  try {
    if (INCOGNITO >= 0) {
      expect(columns(db, "browsers")).toContain("incognito");
      expect(columns(db, "document_workspaces")).toContain("pinned_paths_json");
    }
    const settings = new SettingsStore(db);
    expect(settings.get(LIBRARY_SWEEP_KEY)).toEqual(marker);
    expect(await runLibrarySweep({ db, settings, home: "/nowhere" })).toBeNull();
    expect(db.prepare("SELECT id FROM artifacts ORDER BY id").all()).toEqual([{ id: "b:2:/w/b/x.png" }]);
  } finally {
    db.close();
  }
});

/** v3.2.3's version, the newest release when this was written: every migration before
 *  sessions.forked_from_seq (#1609). */
const V323 = 107;

/** A home as v3.2.3 left it, written by hand from that tag's migrations: the tables the sweep reads and
 *  writes, with their columns and indexes at v3.2.3, and the three tables they reference cut down to
 *  their keys. Two sessions ran side by side in their own spaces, and the first one's turn listed two
 *  files under the second one's checkout: `x.png`, which the other session also indexed, and `y.png`,
 *  which only this turn did. */
function homeAt323(path: string): void {
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
    CREATE TABLE profiles (id TEXT PRIMARY KEY);
    CREATE TABLE items (id TEXT PRIMARY KEY);
    CREATE TABLE agent_accounts (id TEXT PRIMARY KEY);
    INSERT INTO profiles VALUES ('p');
    CREATE TABLE spaces (
      id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      name TEXT NOT NULL, icon TEXT NOT NULL, sort_order INTEGER NOT NULL, folder_path TEXT NOT NULL,
      layout_json TEXT, active_item_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      color TEXT NOT NULL DEFAULT '#7c6cff', groups_json TEXT);
    CREATE TABLE environments (
      id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      path TEXT NOT NULL, branch TEXT, kind TEXT NOT NULL, port_block_start INTEGER,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE, project_id TEXT,
      agent_kind TEXT NOT NULL, model TEXT, effort TEXT, permission_mode TEXT NOT NULL DEFAULT 'default', status TEXT NOT NULL,
      provider_session_id TEXT, title TEXT NOT NULL, last_event_seq INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, terminal_item_id TEXT REFERENCES items(id) ON DELETE SET NULL,
      environment_id TEXT REFERENCES environments(id), dispatched_by_kind TEXT, dispatched_by_session_id TEXT,
      fast_mode INTEGER NOT NULL DEFAULT 0, seen_seq INTEGER NOT NULL DEFAULT 0, provider_cursor TEXT, rewind_fork_json TEXT,
      rewind_refusal TEXT, activity_at INTEGER NOT NULL DEFAULT 0, teammate_id TEXT, teammate_home INTEGER NOT NULL DEFAULT 0,
      asked_by_session_id TEXT, account_id TEXT REFERENCES agent_accounts(id) ON DELETE SET NULL, host TEXT NOT NULL DEFAULT 'local',
      plan_seq INTEGER NOT NULL DEFAULT 0, host_project_json TEXT, made_through_link INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE session_events (
      seq INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      ts INTEGER NOT NULL, type TEXT NOT NULL, payload_json TEXT NOT NULL);
    CREATE INDEX session_events_session ON session_events(session_id, seq);
    CREATE INDEX session_events_usage ON session_events(ts, session_id) WHERE type = 'usage';
    CREATE INDEX session_events_messages ON session_events(ts, session_id) WHERE type = 'user_message';
    CREATE INDEX session_events_permissions ON session_events(session_id, seq) WHERE type IN ('permission_request', 'permission_response');
    CREATE INDEX session_events_type ON session_events(session_id, type, seq);
    CREATE TABLE artifacts (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, seq INTEGER NOT NULL,
      kind TEXT NOT NULL, path TEXT NOT NULL, name TEXT NOT NULL, ext TEXT NOT NULL, ts INTEGER NOT NULL);
    CREATE INDEX artifacts_recent ON artifacts(ts DESC, id DESC);
    CREATE INDEX artifacts_session ON artifacts(session_id);
    INSERT INTO spaces (id, profile_id, name, icon, sort_order, folder_path, created_at, updated_at) VALUES
      ('sa', 'p', 'A', 'folder', 0, '/w/a', 0, 0), ('sb', 'p', 'B', 'folder', 1, '/w/b', 0, 0);
    INSERT INTO environments (id, space_id, path, kind, created_at, updated_at) VALUES
      ('ea', 'sa', '/w/a/main', 'worktree', 0, 0), ('eb', 'sb', '/w/b/main', 'worktree', 0, 0);
    INSERT INTO sessions (id, space_id, agent_kind, status, title, created_at, updated_at, environment_id) VALUES
      ('a', 'sa', 'claude', 'idle', 'A', 0, 0, 'ea'), ('b', 'sb', 'claude', 'idle', 'B', 0, 0, 'eb');
    INSERT INTO session_events (seq, session_id, ts, type, payload_json) VALUES
      (1, 'b', 900, 'status', '{"status":"running"}'),
      (2, 'b', 1100, 'tool_call', '{"toolUseId":"w","name":"Write","input":{"file_path":"/w/b/main/x.png","content":""},"parentToolUseId":null}'),
      (3, 'a', 1000, 'status', '{"status":"running"}'),
      (4, 'b', 1500, 'status', '{"status":"idle"}'),
      (5, 'a', 2000, 'status', '{"status":"idle"}'),
      (6, 'a', 2000, 'files_made', '${JSON.stringify(MADE_323)}'),
      (7, 'a', 2001, 'turn_deliverables', '${JSON.stringify(CARD_323)}');
    INSERT INTO artifacts VALUES ('b:2:/w/b/main/x.png', 'b', 2, 'output', '/w/b/main/x.png', 'x.png', 'png', 1100),
      ('a:6:/w/b/main/x.png', 'a', 6, 'output', '/w/b/main/x.png', 'x.png', 'png', 2000),
      ('a:6:/w/b/main/y.png', 'a', 6, 'output', '/w/b/main/y.png', 'y.png', 'png', 2000),
      ('a:7:/w/b/main/y.png', 'a', 7, 'deliverable', '/w/b/main/y.png', 'y.png', 'png', 2001);
  `);
  before.prepare("INSERT INTO schema_version VALUES (?, 0)").run(V323);
  before.close();
}

const MADE_323 = { settledAt: 2000, files: [{ path: "/w/b/main/x.png", size: 1 }, { path: "/w/b/main/y.png", size: 1 }], totalFiles: 2 };
const CARD_323 = { settledAt: 2000, startedAfterSeq: null, totalFiles: 2,
  files: ["/w/b/main/x.png", "/w/b/main/y.png"].map((path) => ({ path, kind: "image", size: 1, change: "made" })) };

const payloadAt = (db: DatabaseSync, seq: number) => JSON.parse((db.prepare("SELECT payload_json AS p FROM session_events WHERE seq = ?").get(seq) as { p: string }).p);
const artifactIds = (db: DatabaseSync) => (db.prepare("SELECT id FROM artifacts ORDER BY id").all() as { id: string }[]).map((r) => r.id);

it("sweeps a v3.2.3 home with the default groups, then every migration since applies and the undo still works", async () => {
  expect(migrations[V323]).toContain("ADD COLUMN forked_from_seq");
  const path = join(tempDir("realm-library-sweep-update-"), "realm.db");
  homeAt323(path);

  const on323 = new DatabaseSync(path);
  const swept = await runLibrarySweep({ db: on323, settings: new SettingsStore(on323), home: "/nowhere" });
  // `x.png` is indexed by the other session too, a group a default run holds; `y.png` is under its checkout.
  expect(swept).toMatchObject({ files: 1, keptLastRow: 1, groups: { otherFolder: 1, indexedElsewhere: 0, dataVolume: 0 } });
  expect(payloadAt(on323, 6).files).toEqual([{ path: "/w/b/main/x.png", size: 1 }]);
  expect(payloadAt(on323, 7).files.map((f: { path: string }) => f.path)).toEqual(["/w/b/main/x.png"]);
  expect(artifactIds(on323)).toEqual(["a:6:/w/b/main/x.png", "a:6:/w/b/main/y.png", "b:2:/w/b/main/x.png"]);
  expect(on323.prepare("SELECT MAX(version) AS v FROM schema_version").get()).toEqual({ v: V323 });
  on323.close();

  const db = openDatabase(path);
  try {
    expect(db.prepare("SELECT MAX(version) AS v FROM schema_version").get()).toEqual({ v: migrations.length });
    expect(columns(db, "sessions")).toContain("forked_from_seq");
    expect(tables(db)).toEqual(["library_sweep_artifacts", "library_sweep_events"]);
    const settings = new SettingsStore(db);
    expect(await runLibrarySweep({ db, settings, home: "/nowhere" })).toBeNull();

    expect(undoLibrarySweep(db, settings)).toEqual({ events: 2, rows: 1 });
    expect(payloadAt(db, 6)).toEqual(MADE_323);
    expect(payloadAt(db, 7)).toEqual(CARD_323);
    expect(artifactIds(db)).toEqual(["a:6:/w/b/main/x.png", "a:6:/w/b/main/y.png", "a:7:/w/b/main/y.png", "b:2:/w/b/main/x.png"]);
  } finally {
    db.close();
  }
});
