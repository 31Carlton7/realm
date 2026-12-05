import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";

const HOST_SESSIONS = migrations.findIndex((m) => m.includes("CREATE TABLE IF NOT EXISTS host_sessions"));

it("adds host_sessions to an existing home, goes with its session, and can replay the migration", () => {
  expect(HOST_SESSIONS).toBeGreaterThan(0);
  const path = join(tempDir("realm-"), "realm.db");
  const before = new DatabaseSync(path);
  // The home as the build before this one left it, written by hand: only the tables the new one touches.
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, space_id TEXT NOT NULL, host TEXT NOT NULL DEFAULT 'local');
    INSERT INTO sessions VALUES ('s1', 'realm', 'h1'), ('s2', 'realm', 'local');
  `);
  before.prepare("INSERT INTO schema_version VALUES (?, 0)").run(HOST_SESSIONS);
  before.close();

  const db = openDatabase(path);
  try {
    db.exec("PRAGMA foreign_keys = ON");
    db.exec(`INSERT INTO host_sessions (session_id, host_id, remote_space_id, remote_session_id, created_at) VALUES ('s1', 'h1', 'rs', 'r1', 5)`);
    expect(db.prepare("SELECT mirrored_seq FROM host_sessions").get()).toEqual({ mirrored_seq: 0 });
    // One host session mirrors into one local session.
    expect(() => db.exec(`INSERT INTO host_sessions (session_id, host_id, remote_space_id, remote_session_id, created_at) VALUES ('s2', 'h1', 'rs', 'r1', 6)`)).toThrow(/UNIQUE/);

    db.exec(migrations[HOST_SESSIONS]!);
    expect(db.prepare("SELECT COUNT(*) AS n FROM host_sessions").get()?.n).toBe(1);

    db.exec("DELETE FROM sessions WHERE id = 's1'");
    expect(db.prepare("SELECT COUNT(*) AS n FROM host_sessions").get()?.n).toBe(0);
  } finally {
    db.close();
  }
});
