import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";

it("moves a v75 session in Plan or Ask with an unfinished goal into Goal, and can replay the migration", () => {
  const path = join(tempDir("realm-"), "realm.db");
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    INSERT INTO schema_version VALUES (75, 0);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, permission_mode TEXT NOT NULL DEFAULT 'default');
    CREATE TABLE session_goals (
      session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
      objective TEXT NOT NULL, status TEXT NOT NULL,
      token_budget INTEGER, tokens_used INTEGER NOT NULL DEFAULT 0, turns INTEGER NOT NULL DEFAULT 0,
      note TEXT, started_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    INSERT INTO sessions VALUES
      ('plan-paused', 'plan'), ('ask-blocked', 'ask'), ('plan-spent', 'plan'), ('plan-done', 'plan'),
      ('plan-alone', 'plan'), ('full-goal', 'bypassPermissions');
    INSERT INTO session_goals (session_id, objective, status, started_at, updated_at) VALUES
      ('plan-paused', 'Ship the notes', 'paused', 0, 0),
      ('ask-blocked', 'Fix the build', 'blocked', 0, 0),
      ('plan-spent', 'Port the tests', 'budget_limited', 0, 0),
      ('plan-done', 'Write the doc', 'complete', 0, 0),
      ('full-goal', 'Tidy the repo', 'paused', 0, 0);
  `);
  before.close();

  const db = openDatabase(path);
  const modes = () => Object.fromEntries((db.prepare("SELECT id, permission_mode FROM sessions").all() as { id: string; permission_mode: string }[])
    .map((r) => [r.id, r.permission_mode]));
  const expected = {
    "plan-paused": "default", "ask-blocked": "default", "plan-spent": "default",
    // A finished goal no longer holds Goal mode, and a session with no goal is untouched.
    "plan-done": "plan", "plan-alone": "plan",
    // Already on a permission: the one the person chose stays.
    "full-goal": "bypassPermissions",
  };
  try {
    expect(modes()).toEqual(expected);
    // The goals themselves are kept: the session reopens pursuing the same objective.
    expect(db.prepare("SELECT COUNT(*) AS n FROM session_goals").get()?.n).toBe(5);
    db.exec(migrations[75]!);
    expect(modes()).toEqual(expected);
  } finally {
    db.close();
  }
});

it.each([
  ["a sessions table from before permission_mode", `CREATE TABLE sessions (id TEXT PRIMARY KEY);
    CREATE TABLE session_goals (session_id TEXT PRIMARY KEY, status TEXT NOT NULL);`],
  ["no session_goals table", "CREATE TABLE sessions (id TEXT PRIMARY KEY, permission_mode TEXT NOT NULL DEFAULT 'plan');"],
])("records the migration as applied and changes nothing on %s", (_, schema) => {
  const path = join(tempDir("realm-"), "realm.db");
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    INSERT INTO schema_version VALUES (75, 0);
    ${schema}
    INSERT INTO sessions (id) VALUES ('s');
  `);
  const was = before.prepare("SELECT * FROM sessions").all();
  // The columns the home had: a later migration may add its own.
  const rows = (db: DatabaseSync) => db.prepare(`SELECT ${Object.keys(was[0]!).join(", ")} FROM sessions`).all();
  before.close();

  const db = openDatabase(path);
  try {
    expect(db.prepare("SELECT MAX(version) AS v FROM schema_version").get()?.v).toBe(migrations.length);
    expect(rows(db)).toEqual(was);
  } finally {
    db.close();
  }
});
