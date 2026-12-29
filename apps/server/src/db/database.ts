import { DatabaseSync } from "node:sqlite";
import { migrationAdds, migrationReads, migrations } from "./migrations";
import { registerPayloadFunction } from "../store/event-payload";

export type Db = DatabaseSync;

export const hasColumn = (db: Db, table: string, column: string): boolean =>
  db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name = ?").get(table, column) !== undefined;

export type Statement = ReturnType<Db["prepare"]>;

/**
 * Prepared statements kept by their SQL, for a store's hot paths: preparing costs about three times
 * running a point read (0.032 ms against 0.010 ms for `sessions.get`), and these run on every event
 * and nearly every call. Only for fixed SQL text, so the map stays as small as the code that calls it.
 */
export function statements(db: Db): (sql: string) => Statement {
  const cache = new Map<string, Statement>();
  return (sql) => {
    let stmt = cache.get(sql);
    if (!stmt) cache.set(sql, (stmt = db.prepare(sql)));
    return stmt;
  };
}

export function openDatabase(path: string): Db {
  const db = new DatabaseSync(path);
  // WAL with `synchronous = NORMAL` stays consistent through a crash; only the last commits before a
  // power loss can go, and a commit stops waiting on an fsync (FULL made every streamed event pay
  // one). `journal_size_limit` gives the WAL back to the disk after a checkpoint instead of keeping
  // its high-water mark (36 MB on a real home). `busy_timeout` makes a second connection, the CLI's
  // or a script's, wait for a write lock rather than fail at once.
  db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA journal_size_limit = ${64 * 1024 * 1024};
    PRAGMA busy_timeout = 5000; PRAGMA temp_store = MEMORY; PRAGMA foreign_keys = ON;`);
  registerPayloadFunction(db);
  db.exec("CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)");
  const row = db.prepare("SELECT COALESCE(MAX(version), 0) AS v FROM schema_version").get() as { v: number };
  for (let v = row.v; v < migrations.length; v++) {
    const sql = migrations[v]!;
    db.exec("BEGIN");
    try {
      const added = migrationAdds.get(sql);
      const reads = migrationReads.get(sql)?.every(([t, c]) => hasColumn(db, t, c)) ?? true;
      if (reads && !(added && hasColumn(db, ...added))) db.exec(sql);
      db.prepare("INSERT INTO schema_version (version, applied_at) VALUES (?, ?)").run(v + 1, Date.now());
      db.exec("COMMIT");
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  }
  // A new home's migrations leave about 2.4 MB in the WAL, under the 4 MB auto-checkpoint, so the
  // quit's `db.close()` would copy and fsync all of it on the way out. Done here instead,
  // where a slow disk delays a boot rather than the exit. PASSIVE never waits on another connection.
  if (row.v < migrations.length) db.exec("PRAGMA wal_checkpoint(PASSIVE)");
  return db;
}
