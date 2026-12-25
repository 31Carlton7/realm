import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { BoardStore } from "../teammates/board-store";
import { openDatabase } from "./database";
import { migrations } from "./migrations";

/** The migration that adds `team_board`, found by its text: another may land after it. */
const VERSION = migrations.findIndex((sql) => sql.includes("CREATE TABLE IF NOT EXISTS team_board")) + 1;

it("adds the board to the database before it, keeps its rows when met twice, and drops them with their space", () => {
  const path = join(tempDir("realm-team-board-"), "realm.db");
  const old = new DatabaseSync(path);
  // The one table the board's rows point at, as the version before had it, with a space in it.
  old.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    INSERT INTO schema_version VALUES (${VERSION - 1}, 100);
    CREATE TABLE spaces (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);
    INSERT INTO spaces VALUES ('sp1', 'Widgets', 50), ('sp2', 'Site', 60);
  `);
  old.close();

  const db = openDatabase(path);
  const pr = { owner: "acme", repo: "widgets", number: 7 };
  new BoardStore(db).add({ spaceId: "sp1", pr, title: "Faster search", ownerId: "t1", sessionId: "s1" });
  db.exec(migrations[VERSION - 1]!);
  db.close();

  const again = openDatabase(path);
  const store = new BoardStore(again);
  expect(again.prepare("SELECT name FROM spaces ORDER BY id").all()).toEqual([{ name: "Widgets" }, { name: "Site" }]);
  expect(store.list("sp1")).toMatchObject([{ pr, title: "Faster search", ownerId: "t1", state: "open", checks: "none" }]);
  expect(() => store.add({ spaceId: "sp1", pr, title: "Twice", ownerId: null, sessionId: null })).toThrow(/UNIQUE/);
  store.add({ spaceId: "sp2", pr, title: "The same one, in another space", ownerId: null, sessionId: null });
  again.exec("DELETE FROM spaces WHERE id = 'sp1'");
  expect(store.openPrs()).toMatchObject([{ spaceId: "sp2" }]);
  again.close();
});
