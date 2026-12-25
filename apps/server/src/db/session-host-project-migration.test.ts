import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";
import { SessionsStore } from "../store/sessions";

const HOST_PROJECT = migrations.findIndex((m) => m.includes("ADD COLUMN host_project_json"));

/** The home as the build before `sessions.host_project_json` left it, written by hand: only the tables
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
      account_id TEXT, host TEXT NOT NULL DEFAULT 'local', plan_seq INTEGER);
    INSERT INTO environments VALUES ('env', 'space', '/fixture/realm');
    INSERT INTO sessions (id, space_id, agent_kind, permission_mode, status, title, created_at, updated_at, environment_id, host)
      VALUES ('old', 'space', 'claude', 'default', 'idle', 'On a computer', 1, 1, 'env', 'cloud-1');
  `);
  before.prepare("INSERT INTO schema_version VALUES (?, 0)").run(HOST_PROJECT);
  before.close();
}

it("leaves a session from before host projects on its computer's own folder", () => {
  expect(HOST_PROJECT).toBeGreaterThan(0);
  const path = join(tempDir("realm-host-project-migration-"), "realm.db");
  previousHome(path);

  const db = openDatabase(path);
  try {
    expect(new SessionsStore(db).get("old")).toMatchObject({ title: "On a computer", host: "cloud-1", hostProject: null });
  } finally {
    db.close();
  }
});

it("skips the column on a home that already has it, so the migration can be met twice", () => {
  const path = join(tempDir("realm-host-project-migration-"), "realm.db");
  previousHome(path);
  openDatabase(path).close();
  const project = { id: "01JABCDEFGHJKMNPQRSTVWXYZ0", name: "web-app", path: "/home/realm/web-app", environmentId: null };
  const rewound = new DatabaseSync(path);
  rewound.prepare("UPDATE sessions SET host_project_json = ?").run(JSON.stringify(project));
  rewound.prepare("DELETE FROM schema_version WHERE version > ?").run(HOST_PROJECT);
  rewound.close();

  const db = openDatabase(path);
  try {
    expect(new SessionsStore(db).get("old")?.hostProject).toEqual(project);
  } finally {
    db.close();
  }
});

it("reads a project it cannot parse as none, rather than failing the session", () => {
  const path = join(tempDir("realm-host-project-migration-"), "realm.db");
  previousHome(path);
  openDatabase(path).close();
  const db = openDatabase(path);
  try {
    for (const json of [JSON.stringify({ id: "p", folder: "/srv" }), "{"]) {
      db.prepare("UPDATE sessions SET host_project_json = ?").run(json);
      expect(new SessionsStore(db).get("old")).toMatchObject({ host: "cloud-1", hostProject: null });
    }
  } finally {
    db.close();
  }
});
