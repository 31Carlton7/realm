import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { QueueStore } from "../sessions/queue-store";
import { openDatabase } from "./database";
import { migrations } from "./migrations";

/** The migration that adds `queued_messages`, found by its text: another may land after it. */
const VERSION = migrations.findIndex((sql) => sql.includes("CREATE TABLE IF NOT EXISTS queued_messages")) + 1;

it("adds the queue to the database before it, and keeps what is in it when met twice", () => {
  const path = join(tempDir("realm-queued-messages-"), "realm.db");
  const old = new DatabaseSync(path);
  // The one table the queue's rows point at, as the version before had it, with a chat in it.
  old.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    INSERT INTO schema_version VALUES (${VERSION - 1}, 100);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL);
    INSERT INTO sessions VALUES ('chat', 'Chat', 'idle', 50), ('other', 'Other', 'idle', 60);
  `);
  old.close();

  const db = openDatabase(path);
  const msg = { text: "hello", attachments: [], byPerson: true, queuedId: "q1" };
  new QueueStore(db, "/home").save("chat", [{ prompt: { id: "q1", text: "hello", attachments: [], ts: 7 }, msg }]);
  db.exec(migrations[VERSION - 1]!);
  db.close();

  const again = openDatabase(path);
  const store = new QueueStore(again, "/home");
  expect(again.prepare("SELECT title FROM sessions ORDER BY id").all()).toEqual([{ title: "Chat" }, { title: "Other" }]);
  expect([...store.restore()]).toEqual([["chat", [{ prompt: expect.objectContaining({ id: "q1", text: "hello", ts: 7, restored: true }), msg }]]]);
  again.exec("DELETE FROM sessions WHERE id = 'chat'");
  expect(store.has("q1")).toBe(false);
  again.close();
});
