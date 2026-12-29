import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";

const FORKED_FROM = migrations.findIndex((m) => m.includes("ADD COLUMN forked_from_seq"));
const AGENT_VIEWS = migrations.findIndex((m) => m.includes("CREATE TABLE IF NOT EXISTS agent_views"));

const SESSIONS = `
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY, space_id TEXT NOT NULL, agent_kind TEXT NOT NULL, permission_mode TEXT NOT NULL,
    status TEXT NOT NULL, title TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    host TEXT NOT NULL DEFAULT 'local', made_through_link INTEGER NOT NULL DEFAULT 0`;
const AGENT_VIEWS_TABLE = `
  CREATE TABLE agent_views (
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    id TEXT NOT NULL, ref TEXT NOT NULL UNIQUE, title TEXT NOT NULL, source TEXT NOT NULL,
    state_json TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY (session_id, id));`;

function columns(db: DatabaseSync, table: string): string[] {
  return (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
}

/** A home written by the `next/4.0` build before main's `forked_from_seq` was merged in: `agentViews` sat
 *  in the slot `forked_from_seq` now has, so versions 1..(that slot + 1) are recorded and no such column. */
function oldFourPointZeroHome(path: string): void {
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    ${SESSIONS});
    ${AGENT_VIEWS_TABLE}
    INSERT INTO sessions (id, space_id, agent_kind, permission_mode, status, title, created_at, updated_at)
      VALUES ('s', 'space', 'claude', 'default', 'idle', 'Kept', 1, 1);`);
  const record = old.prepare("INSERT INTO schema_version VALUES (?, 0)");
  for (let v = 1; v <= FORKED_FROM + 1; v++) record.run(v);
  old.close();
}

it("adds forked_from_seq to a home that ran next/4.0 before main's column was merged in", () => {
  const path = join(tempDir("realm-forked-repair-"), "realm.db");
  oldFourPointZeroHome(path);

  const db = openDatabase(path);
  try {
    expect(columns(db, "sessions")).toContain("forked_from_seq");
    expect(db.prepare("SELECT title, forked_from_seq FROM sessions WHERE id = 's'").get()).toMatchObject({
      title: "Kept",
      forked_from_seq: null,
    });
    expect(db.prepare("SELECT MAX(version) AS v FROM schema_version").get()).toEqual({ v: migrations.length });
  } finally {
    db.close();
  }
});

it("leaves a home from main, which already has the column and lacks agent_views, with both", () => {
  const path = join(tempDir("realm-forked-repair-"), "realm.db");
  const main = new DatabaseSync(path);
  main.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    ${SESSIONS}, forked_from_seq INTEGER);
    INSERT INTO sessions (id, space_id, agent_kind, permission_mode, status, title, created_at, updated_at, forked_from_seq)
      VALUES ('s', 'space', 'claude', 'default', 'idle', 'Kept', 1, 1, 9);`);
  const record = main.prepare("INSERT INTO schema_version VALUES (?, 0)");
  for (let v = 1; v <= FORKED_FROM + 1; v++) record.run(v);
  main.close();
  expect(AGENT_VIEWS).toBeGreaterThan(FORKED_FROM);

  const db = openDatabase(path);
  try {
    expect(columns(db, "sessions").filter((c) => c === "forked_from_seq")).toHaveLength(1);
    expect(columns(db, "agent_views")).toContain("state_json");
    expect(db.prepare("SELECT forked_from_seq FROM sessions WHERE id = 's'").get()).toEqual({ forked_from_seq: 9 });
  } finally {
    db.close();
  }
});

it("ends a fresh home with the column and the table, once each", () => {
  const db = openDatabase(join(tempDir("realm-forked-repair-"), "realm.db"));
  try {
    expect(columns(db, "sessions").filter((c) => c === "forked_from_seq")).toHaveLength(1);
    expect(columns(db, "agent_views")).toContain("ref");
  } finally {
    db.close();
  }
});
