import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";
import { SessionsStore } from "../store/sessions";

const FORKED_FROM = migrations.findIndex((m) => m.includes("ADD COLUMN forked_from_seq"));

/** The home as the build before `sessions.forked_from_seq` left it, written by hand: only the tables
 *  a session read touches. */
function previousHome(path: string): void {
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE environments (id TEXT PRIMARY KEY, space_id TEXT NOT NULL, path TEXT NOT NULL);
    CREATE TABLE sessions (
      id TEXT PRIMARY KEY, space_id TEXT NOT NULL, project_id TEXT, agent_kind TEXT NOT NULL,
      model TEXT, effort TEXT, permission_mode TEXT NOT NULL, status TEXT NOT NULL,
      provider_session_id TEXT, title TEXT NOT NULL, last_event_seq INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      terminal_item_id TEXT, environment_id TEXT REFERENCES environments(id),
      dispatched_by_kind TEXT, dispatched_by_session_id TEXT,
      fast_mode INTEGER NOT NULL DEFAULT 0, seen_seq INTEGER NOT NULL DEFAULT 0,
      provider_cursor TEXT, rewind_fork_json TEXT, rewind_refusal TEXT,
      activity_at INTEGER NOT NULL DEFAULT 0,
      teammate_id TEXT, teammate_home INTEGER NOT NULL DEFAULT 0, asked_by_session_id TEXT,
      account_id TEXT, host TEXT NOT NULL DEFAULT 'local', plan_seq INTEGER, host_project_json TEXT,
      made_through_link INTEGER NOT NULL DEFAULT 0);
    INSERT INTO environments VALUES ('env', 'space', '/fixture/realm');
    INSERT INTO sessions (id, space_id, agent_kind, permission_mode, status, title, created_at, updated_at, environment_id)
      VALUES ('src', 'space', 'claude', 'default', 'idle', 'Source', 1, 1, 'env');
    INSERT INTO sessions (id, space_id, agent_kind, permission_mode, status, title, created_at, updated_at, environment_id, dispatched_by_kind, dispatched_by_session_id)
      VALUES ('old-fork', 'space', 'claude', 'default', 'idle', 'Fork: Source', 2, 2, 'env', 'fork', 'src');
  `);
  before.prepare("INSERT INTO schema_version VALUES (?, 0)").run(FORKED_FROM);
  before.close();
}

it("reads a fork from before the column as having no forkedFrom, and records one after", () => {
  expect(FORKED_FROM).toBeGreaterThan(0);
  const path = join(tempDir("realm-forked-from-migration-"), "realm.db");
  previousHome(path);

  const db = openDatabase(path);
  try {
    const store = new SessionsStore(db);
    expect(store.get("old-fork")).toMatchObject({ dispatchedBy: { kind: "fork", sessionId: "src" }, forkedFrom: null });
    store.markForkedFrom("old-fork", 7);
    expect(store.get("old-fork")?.forkedFrom).toEqual({ sessionId: "src", seq: 7 });
    expect(store.get("src")?.forkedFrom).toBeNull();
  } finally {
    db.close();
  }
});

it("skips the column on a home that already has it, so the migration can be met twice", () => {
  const path = join(tempDir("realm-forked-from-migration-"), "realm.db");
  previousHome(path);
  const first = openDatabase(path);
  new SessionsStore(first).markForkedFrom("old-fork", 3);
  first.close();
  const rewound = new DatabaseSync(path);
  rewound.prepare("DELETE FROM schema_version WHERE version > ?").run(FORKED_FROM);
  rewound.close();

  const db = openDatabase(path);
  try {
    expect(new SessionsStore(db).get("old-fork")?.forkedFrom).toEqual({ sessionId: "src", seq: 3 });
  } finally {
    db.close();
  }
});
