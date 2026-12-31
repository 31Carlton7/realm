import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";
import { ItemsStore } from "../store/items";

const SECTION = migrations.findIndex((m) => m.includes("ADD COLUMN section"));

/** The home as the build before `items.section` left it, written by hand: only the tables an item
 *  read touches. */
function previousHome(path: string): void {
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE spaces (id TEXT PRIMARY KEY);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, terminal_item_id TEXT);
    CREATE TABLE browsers (id TEXT PRIMARY KEY, favicon TEXT);
    CREATE TABLE search_index (text TEXT, kind TEXT, ref TEXT, seq INTEGER);
    CREATE TABLE items (
      id TEXT PRIMARY KEY, space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
      kind TEXT NOT NULL, title TEXT NOT NULL, sort_order INTEGER NOT NULL, pinned INTEGER NOT NULL DEFAULT 0,
      ref_id TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      archived INTEGER NOT NULL DEFAULT 0);
    INSERT INTO spaces VALUES ('space');
    INSERT INTO sessions VALUES ('s1', NULL);
    INSERT INTO items (id, space_id, kind, title, sort_order, ref_id, created_at, updated_at)
      VALUES ('i1', 'space', 'session', 'Old session', 0, 's1', 1, 1);
  `);
  before.prepare("INSERT INTO schema_version VALUES (?, 0)").run(SECTION);
  before.close();
}

it("reads an item from before the column as in no section, and files it under one after", () => {
  // Main recorded the column at version 109. Later 4.0 migrations must not displace it.
  expect(SECTION + 1).toBe(109);
  const path = join(tempDir("realm-item-section-migration-"), "realm.db");
  previousHome(path);

  const db = openDatabase(path);
  try {
    const store = new ItemsStore(db);
    expect(store.get("i1")).not.toHaveProperty("section");
    store.setSection("i1", "Reviews");
    expect(store.get("i1")?.section).toBe("Reviews");
    expect(store.list("space").map((i) => i.section)).toEqual(["Reviews"]);
  } finally {
    db.close();
  }
});

it("skips the column on a home that already has it, so the migration can be met twice", () => {
  const path = join(tempDir("realm-item-section-migration-"), "realm.db");
  previousHome(path);
  const first = openDatabase(path);
  new ItemsStore(first).setSection("i1", "Reviews");
  first.close();
  const rewound = new DatabaseSync(path);
  rewound.prepare("DELETE FROM schema_version WHERE version > ?").run(SECTION);
  rewound.close();

  const db = openDatabase(path);
  try {
    expect(new ItemsStore(db).get("i1")?.section).toBe("Reviews");
  } finally {
    db.close();
  }
});
