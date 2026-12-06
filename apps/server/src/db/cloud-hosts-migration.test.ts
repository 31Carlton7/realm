import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";

const CLOUD_HOSTS = migrations.findIndex((m) => m.includes("CREATE TABLE IF NOT EXISTS cloud_hosts"));

it("adds cloud_hosts to an existing home, keeps a host when its space goes, and can replay the migration", () => {
  expect(CLOUD_HOSTS).toBeGreaterThan(0);
  const path = join(tempDir("realm-"), "realm.db");
  const before = new DatabaseSync(path);
  // The home as the build before this one left it, written by hand: only the tables the new one touches.
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE spaces (
      id TEXT PRIMARY KEY, profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
      name TEXT NOT NULL, icon TEXT NOT NULL, sort_order INTEGER NOT NULL, folder_path TEXT NOT NULL,
      layout_json TEXT, active_item_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    INSERT INTO profiles VALUES ('work', 'Work');
    INSERT INTO spaces VALUES ('realm', 'work', 'Realm', 'cube', 0, '/fixture/realm', NULL, NULL, 1, 1);
  `);
  before.prepare("INSERT INTO schema_version VALUES (?, 0)").run(CLOUD_HOSTS);
  before.close();

  const db = openDatabase(path);
  try {
    expect(db.prepare("SELECT name FROM spaces").get()?.name).toBe("Realm");
    db.exec(`INSERT INTO cloud_hosts (id, provider, space_id, name, region, spec_json, provider_ref, created_at, updated_at)
      VALUES ('h1', 'gcp', 'realm', 'realm-h1', 'us-central1', '{}', 'projects/p/zones/z/instances/realm-h1', 5, 5),
             ('h2', 'blaxel', 'realm', 'realm-h2', 'us-pdx-1', '{}', NULL, 6, 6)`);
    const row = db.prepare("SELECT last_state, last_state_at, endpoint_json FROM cloud_hosts WHERE id = 'h1'").get();
    expect(row).toEqual({ last_state: "unknown", last_state_at: null, endpoint_json: null });

    // One provider resource is one row; hosts not yet created may share the empty ref.
    expect(() => db.exec(`INSERT INTO cloud_hosts (id, provider, name, region, spec_json, provider_ref, created_at, updated_at)
      VALUES ('dup', 'gcp', 'x', 'us-central1', '{}', 'projects/p/zones/z/instances/realm-h1', 7, 7)`)).toThrow(/UNIQUE/);
    db.exec(`INSERT INTO cloud_hosts (id, provider, name, region, spec_json, created_at, updated_at)
      VALUES ('h3', 'blaxel', 'realm-h3', 'us-pdx-1', '{}', 8, 8)`);

    db.exec(migrations[CLOUD_HOSTS]!);
    expect(db.prepare("SELECT COUNT(*) AS n FROM cloud_hosts").get()?.n).toBe(3);

    // A deleted space must not take the record of a billed machine with it.
    db.exec("DELETE FROM spaces WHERE id = 'realm'");
    expect(db.prepare("SELECT id, space_id FROM cloud_hosts ORDER BY id").all()).toEqual([
      { id: "h1", space_id: null }, { id: "h2", space_id: null }, { id: "h3", space_id: null },
    ]);
  } finally {
    db.close();
  }
});
