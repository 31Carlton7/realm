import { DatabaseSync } from "node:sqlite";
import { migrationAdds, migrationReads, migrations } from "./migrations";
import { registerPayloadFunction } from "../store/event-payload";

export type Db = DatabaseSync;

export const hasColumn = (db: Db, table: string, column: string): boolean =>
  db.prepare("SELECT 1 FROM pragma_table_info(?) WHERE name = ?").get(table, column) !== undefined;

export function openDatabase(path: string): Db {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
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
  return db;
}
