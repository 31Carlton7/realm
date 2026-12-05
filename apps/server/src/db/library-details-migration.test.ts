import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";

it("adds file details and visits to a v74 Library and can replay the migration", () => {
  const path = join(tempDir("realm-"), "realm.db");
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    INSERT INTO schema_version VALUES (74, 0);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, permission_mode TEXT NOT NULL DEFAULT 'default');
    CREATE TABLE session_goals (session_id TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE profiles (id TEXT PRIMARY KEY);
    INSERT INTO profiles VALUES ('work');
    CREATE TABLE library_stars (profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      path TEXT NOT NULL, PRIMARY KEY(profile_id, path));
    INSERT INTO library_stars VALUES ('work', '/fixture/report.pdf');
  `);
  before.close();

  const db = openDatabase(path);
  try {
    db.exec(`INSERT INTO library_visits VALUES ('work', 100);
      INSERT INTO library_file_details (path, size, mtime, detail)
        VALUES ('/fixture/report.pdf', 50, 100, '{"kind":"pages","count":2}')`);
    db.exec(migrations[74]!);
    expect(db.prepare("SELECT seen_at FROM library_visits").get()?.seen_at).toBe(100);
    expect(db.prepare("SELECT size FROM library_file_details").get()?.size).toBe(50);
    expect(db.prepare("SELECT path FROM library_stars").get()?.path).toBe("/fixture/report.pdf");
    db.exec("DELETE FROM profiles WHERE id = 'work'");
    expect(db.prepare("SELECT * FROM library_visits").all()).toEqual([]);
  } finally {
    db.close();
  }
});
