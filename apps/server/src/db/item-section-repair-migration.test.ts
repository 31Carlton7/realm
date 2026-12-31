import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";

// Main and the 4.0 preview both recorded version 109. Main added items.section there,
// while the preview created agent_views and went on to library_views at version 111.
it.each([109, 110, 111, 112, 113])("adds sections to a preview home at version %i without losing a saved view", (version) => {
  const path = join(tempDir("realm-preview-sections-"), "realm.db");
  const old = new DatabaseSync(path);
  old.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE items (id TEXT PRIMARY KEY, title TEXT NOT NULL);
    INSERT INTO items VALUES ('i', 'Notes');
    CREATE TABLE sessions (id TEXT PRIMARY KEY, forked_from_seq INTEGER);
    CREATE TABLE agent_views (
      session_id TEXT NOT NULL, id TEXT NOT NULL, ref TEXT NOT NULL UNIQUE, title TEXT NOT NULL,
      source TEXT NOT NULL, state_json TEXT, updated_at INTEGER NOT NULL, PRIMARY KEY (session_id, id));
    INSERT INTO agent_views VALUES ('s', 'v', 'ref', 'Schedule', 'source', '{"day":2}', 1);
  `);
  old.prepare("INSERT INTO schema_version VALUES (?, 0)").run(version);
  old.close();

  for (let pass = 0; pass < 2; pass++) {
    const db = openDatabase(path);
    try {
      expect(db.prepare("SELECT title, section FROM items WHERE id = 'i'").get()).toEqual({
        title: "Notes", section: pass ? "Work" : null,
      });
      expect(db.prepare("SELECT state_json FROM agent_views WHERE id = 'v'").get()).toEqual({ state_json: '{"day":2}' });
      expect(db.prepare("SELECT MAX(version) AS v FROM schema_version").get()).toEqual({ v: migrations.length });
      if (!pass) db.exec("UPDATE items SET section = 'Work' WHERE id = 'i'");
    } finally {
      db.close();
    }
  }
});
