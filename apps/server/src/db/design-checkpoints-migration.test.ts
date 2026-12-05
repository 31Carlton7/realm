import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { CheckpointsStore } from "../store/checkpoints";

it("preserves ordinary checkpoints when adding design versions to a v72 home", () => {
  const path = join(tempDir("realm-design-migration-"), "realm.db");
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    INSERT INTO schema_version VALUES (72, 100);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, permission_mode TEXT NOT NULL DEFAULT 'default');
    CREATE TABLE session_goals (session_id TEXT PRIMARY KEY, status TEXT NOT NULL);
    CREATE TABLE checkpoints (
      id TEXT PRIMARY KEY,
      environment_id TEXT NOT NULL,
      session_id TEXT,
      kind TEXT NOT NULL,
      label TEXT NOT NULL,
      ref TEXT NOT NULL,
      commit_sha TEXT NOT NULL,
      worktree_tree TEXT NOT NULL,
      index_tree TEXT NOT NULL,
      head_sha TEXT,
      head_ref TEXT,
      created_at INTEGER NOT NULL,
      session_seq INTEGER,
      provider_cursor TEXT
    );
    INSERT INTO checkpoints VALUES ('old', 'env', 'session', 'turn', 'Turn', 'refs/old', 'commit',
      'worktree', 'index', 'head', 'refs/heads/main', 101, 6, NULL);
  `);
  old.close();

  const upgraded = openDatabase(path);
  upgraded.close();
  const reopened = openDatabase(path);
  const checkpoints = new CheckpointsStore(reopened);
  expect(checkpoints.get("old")).toMatchObject({ kind: "turn", commitSha: "commit", sessionSeq: 6 });
  expect(checkpoints.designVersions("env", "session")).toEqual([]);
  reopened.close();
});
