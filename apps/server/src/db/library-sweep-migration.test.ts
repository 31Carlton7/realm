import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";

const LIBRARY_SWEEP = migrations.findIndex((m) => m.includes("CREATE TABLE IF NOT EXISTS library_sweep_events"));

/** The home as the build before the sweep left it, written by hand: an event and its Library row. */
function previousHome(path: string): void {
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE session_events (seq INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL, ts INTEGER NOT NULL, type TEXT NOT NULL, payload_json TEXT NOT NULL);
    CREATE TABLE artifacts (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL, path TEXT NOT NULL, name TEXT NOT NULL, ext TEXT NOT NULL, ts INTEGER NOT NULL);
    INSERT INTO session_events (session_id, ts, type, payload_json) VALUES ('s', 1, 'files_made', '{"settledAt":1,"files":[{"path":"/w/a.png","size":1}],"totalFiles":1}');
    INSERT INTO artifacts VALUES ('s:1:/w/a.png', 's', 1, 'output', '/w/a.png', 'a.png', 'png', 1);
  `);
  before.prepare("INSERT INTO schema_version VALUES (?, 0)").run(LIBRARY_SWEEP);
  before.close();
}

it("adds the sweep's backup tables, which keep a compressed payload as bytes and a plain one as text", () => {
  expect(LIBRARY_SWEEP).toBeGreaterThan(0);
  const path = join(tempDir("realm-library-sweep-migration-"), "realm.db");
  previousHome(path);
  const db = openDatabase(path);
  try {
    db.prepare("INSERT INTO library_sweep_events (seq, session_id, payload_json) VALUES (1, 's', ?), (2, 's', ?)").run("{}", new Uint8Array([1, 2, 3]));
    expect(db.prepare("SELECT typeof(payload_json) AS t FROM library_sweep_events ORDER BY seq").all()).toEqual([{ t: "text" }, { t: "blob" }]);
    db.prepare("INSERT INTO library_sweep_artifacts SELECT * FROM artifacts").run();
    expect(db.prepare("SELECT COUNT(*) AS n FROM library_sweep_artifacts").get()).toEqual({ n: 1 });
  } finally {
    db.close();
  }
});

it("can be met twice, and keeps what a backup already holds", () => {
  const path = join(tempDir("realm-library-sweep-migration-"), "realm.db");
  previousHome(path);
  const first = openDatabase(path);
  first.prepare("INSERT INTO library_sweep_events (seq, session_id, payload_json) VALUES (1, 's', '{}')").run();
  first.close();
  const rewound = new DatabaseSync(path);
  rewound.prepare("DELETE FROM schema_version WHERE version > ?").run(LIBRARY_SWEEP);
  rewound.close();
  const db = openDatabase(path);
  try {
    expect(db.prepare("SELECT COUNT(*) AS n FROM library_sweep_events").get()).toEqual({ n: 1 });
  } finally {
    db.close();
  }
});
