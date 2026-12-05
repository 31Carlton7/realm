import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";

it("adds profile-scoped stars to an existing Library and can replay the migration", () => {
  const path = join(tempDir("realm-"), "realm.db");
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, permission_mode TEXT NOT NULL DEFAULT 'default');
    CREATE TABLE session_goals (session_id TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE library_files (
      id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id), path TEXT NOT NULL,
      name TEXT NOT NULL, ext TEXT NOT NULL, size INTEGER NOT NULL, digest TEXT NOT NULL, ts INTEGER NOT NULL);
    INSERT INTO profiles VALUES ('work', 'Work'), ('personal', 'Personal');
    INSERT INTO library_files VALUES ('old', 'work', '/library/brief.pdf', 'brief.pdf', 'pdf', 42, 'hash', 100);
  `);
  before.exec("INSERT INTO schema_version VALUES (73, 0)");
  before.close();

  const db = openDatabase(path);
  try {
    expect(db.prepare("SELECT path FROM library_files").get()?.path).toBe("/library/brief.pdf");
    expect(db.prepare("SELECT * FROM library_stars").all()).toEqual([]);
    db.exec("INSERT INTO library_stars VALUES ('work', '/library/brief.pdf'), ('personal', '/library/brief.pdf')");
    db.exec(migrations[73]!);
    expect(db.prepare("SELECT COUNT(*) AS count FROM library_stars").get()?.count).toBe(2);
    db.exec("DELETE FROM profiles WHERE id = 'personal'");
    expect(db.prepare("SELECT profile_id FROM library_stars").get()?.profile_id).toBe("work");
  } finally {
    db.close();
  }
});
