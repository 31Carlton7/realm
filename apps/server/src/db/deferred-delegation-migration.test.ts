import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { DeferredDelegation } from "../delegation/deferred";
import { openDatabase } from "./database";
import { migrations } from "./migrations";

it("adds deferred delegation to a v71 database and preserves its rows when reapplied", () => {
  const path = join(tempDir("realm-deferred-migration-"), "realm.db");
  const old = new DatabaseSync(path);
  // The relevant v71 tables and columns, with an existing lead and child.
  old.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    INSERT INTO schema_version VALUES (71, 100);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
    CREATE TABLE environments (id TEXT PRIMARY KEY, path TEXT NOT NULL);
    INSERT INTO environments VALUES ('env', '/work/tree');
    CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL, dispatched_by_session_id TEXT,
      environment_id TEXT REFERENCES environments(id), created_at INTEGER NOT NULL);
    CREATE TABLE checkpoints (id TEXT PRIMARY KEY);
    INSERT INTO sessions VALUES ('lead', 'Lead', 'idle', NULL, 'env', 50), ('child', 'Child', 'running', 'lead', 'env', 120);
  `);
  old.close();

  const db = openDatabase(path);
  const deferred = new DeferredDelegation(db);
  const child = { childId: "child", title: "Child", startedAt: 100 };
  const groupId = deferred.register("lead", [child], false);
  deferred.enqueue("lead", groupId, "send", { text: "Follow up", attachments: [] });
  deferred.recordReport(groupId, "child", "done", 200, "Finished", "Child report");
  db.exec(migrations[71]!);
  db.close();

  const reopened = openDatabase(path);
  const restored = new DeferredDelegation(reopened);
  expect(reopened.prepare("SELECT title, status FROM sessions WHERE id = 'child'").get()).toEqual({ title: "Child", status: "running" });
  expect(restored.register("lead", [child], false)).toBe(groupId);
  expect(restored.get("lead", groupId)?.members).toEqual([{ sessionId: "child", title: "Child", outcome: "done", summary: "Finished", takeaway: "Finished", files: [], elapsedMs: 80 }]);
  expect(restored.queued("lead")).toMatchObject([{ id: "send", message: { text: "Follow up" } }]);
  reopened.exec("DELETE FROM sessions WHERE id = 'lead'");
  expect(restored.get("lead", groupId)).toBeNull();
  expect(reopened.prepare("SELECT count(*) AS n FROM delegation_follow_ups").get()).toEqual({ n: 0 });
  reopened.close();
});
