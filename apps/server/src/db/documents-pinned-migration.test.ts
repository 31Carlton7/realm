import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";
import { DocumentsStore } from "../store/documents";

const DOCUMENTS_PINNED = migrations.findIndex((m) => m.includes("document_workspaces ADD COLUMN pinned_paths_json"));

/** The home as the build before pinned documents left it, written by hand: the one table, one strip. */
function previousHome(path: string): void {
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE document_workspaces (
      id TEXT PRIMARY KEY, space_id TEXT NOT NULL, environment_id TEXT NOT NULL,
      open_paths_json TEXT NOT NULL DEFAULT '[]', active_path TEXT,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    INSERT INTO document_workspaces (id, space_id, environment_id, open_paths_json, active_path, created_at, updated_at)
      VALUES ('old', 's1', 'e1', '["plan.md","notes.md"]', 'plan.md', 1, 1);
  `);
  before.prepare("INSERT INTO schema_version VALUES (?, 0)").run(DOCUMENTS_PINNED);
  before.close();
}

it("keeps every strip made before it, with nothing pinned, and keeps a pin from then on", () => {
  expect(DOCUMENTS_PINNED).toBeGreaterThan(0);
  const path = join(tempDir("realm-documents-pinned-"), "realm.db");
  previousHome(path);
  const db = openDatabase(path);
  try {
    const store = new DocumentsStore(db);
    expect(store.get("old")).toMatchObject({ openPaths: ["plan.md", "notes.md"], activePath: "plan.md", pinnedPaths: [] });
    store.setTabs("old", ["plan.md", "notes.md"], "plan.md", ["notes.md"]);
    // A write that says nothing about pins keeps them; one that closes the pinned file drops its pin.
    expect(store.setTabs("old", ["plan.md", "notes.md", "todo.md"], "todo.md")?.pinnedPaths).toEqual(["notes.md"]);
    expect(store.setTabs("old", ["plan.md"], "plan.md")?.pinnedPaths).toEqual([]);
  } finally {
    db.close();
  }
});

it("skips the column on a home that already has it, so the migration can be met twice", () => {
  const path = join(tempDir("realm-documents-pinned-"), "realm.db");
  previousHome(path);
  openDatabase(path).close();
  const rewound = new DatabaseSync(path);
  rewound.exec(`UPDATE document_workspaces SET pinned_paths_json = '["notes.md"]'`);
  rewound.prepare("DELETE FROM schema_version WHERE version > ?").run(DOCUMENTS_PINNED);
  rewound.close();
  const db = openDatabase(path);
  try {
    expect(new DocumentsStore(db).get("old")?.pinnedPaths).toEqual(["notes.md"]);
  } finally {
    db.close();
  }
});
