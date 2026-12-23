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

/** v3.0.10's version: on main, the one before browsers.incognito (then pinned_paths_json, last); on the
 *  3.0.x line, which has neither, the whole list. */
const INCOGNITO = migrations.findIndex((m) => m.includes("ALTER TABLE browsers ADD COLUMN incognito"));
const V3010 = INCOGNITO >= 0 ? INCOGNITO : migrations.length;

const columns = (db: DatabaseSync, table: string) => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);

it("updates a home from v3.0.10, through 3.0.11's sweep, to 3.1's migrations, and sweeps it once", async () => {
  if (INCOGNITO >= 0) {
    expect(INCOGNITO).toBe(migrations.length - 2);
    expect(migrations.at(-1)).toContain("ALTER TABLE document_workspaces ADD COLUMN pinned_paths_json");
  }
  const path = join(tempDir("realm-library-sweep-update-"), "realm.db");
  homeAt3010(path);

  // 3.0.11: no migration; the sweep runs on the home as it is.
  const on3011 = new DatabaseSync(path);
  const swept = await runLibrarySweep({ db: on3011, settings: new SettingsStore(on3011), home: "/nowhere" });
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
