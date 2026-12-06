import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";

const V = 80;

/** A v79 home, written out by hand: the two tables this migration touches, as they stood. */
function v79(settings: string): string {
  const path = join(tempDir("realm-"), "realm.db");
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    INSERT INTO schema_version VALUES (79, 0);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
    ${settings}
  `);
  before.close();
  return path;
}

const rows = (db: DatabaseSync) => Object.fromEntries((db.prepare("SELECT key, value_json FROM settings").all() as { key: string; value_json: string }[])
  .map((r) => [r.key, r.value_json]));

it("moves #1010's Terminal view to Native terminal in the default and every override, and can replay", () => {
  const path = v79(`
    INSERT INTO settings VALUES
      ('sessions.view', '"terminal"'),
      ('sessions.viewOverrides', '{"se1":"terminal","se2":"chat","se3":"terminal","odd":{"terminal":"terminal"},"flag":true,"n":3}'),
      ('terminals.colors', '"terminal"');
  `);
  const db = openDatabase(path);
  const expected = {
    "sessions.view": '"native"',
    // Only string values that say `terminal` move; anything else in the row keeps its JSON.
    "sessions.viewOverrides": '{"se1":"native","se2":"chat","se3":"native","odd":{"terminal":"terminal"},"flag":true,"n":3}',
    // Another setting whose value happens to be the same word is not this one.
    "terminals.colors": '"terminal"',
  };
  try {
    expect(db.prepare("SELECT MAX(version) AS v FROM schema_version").get()?.v).toBe(migrations.length);
    expect(rows(db)).toEqual(expected);
    db.exec(migrations[V - 1]!);
    expect(rows(db)).toEqual(expected);
    db.exec(migrations[V - 1]!);
    expect(rows(db)).toEqual(expected);
  } finally {
    db.close();
  }
});

it.each([
  ["no view settings", "", {}],
  ["a chat default and chat overrides", `INSERT INTO settings VALUES ('sessions.view', '"chat"'), ('sessions.viewOverrides', '{"se1":"chat"}');`,
    { "sessions.view": '"chat"', "sessions.viewOverrides": '{"se1":"chat"}' }],
  ["an overrides row that is not an object", `INSERT INTO settings VALUES ('sessions.viewOverrides', '["terminal"]');`,
    { "sessions.viewOverrides": '["terminal"]' }],
  ["an overrides row that is not JSON", `INSERT INTO settings VALUES ('sessions.viewOverrides', 'terminal');`,
    { "sessions.viewOverrides": "terminal" }],
])("leaves %s as it was", (_, insert, after) => {
  const db = openDatabase(v79(insert));
  try {
    expect(rows(db)).toEqual(after);
  } finally {
    db.close();
  }
});

it("records the migration as applied in a home with no settings table", () => {
  const path = join(tempDir("realm-"), "realm.db");
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    INSERT INTO schema_version VALUES (79, 0);
  `);
  before.close();
  const db = openDatabase(path);
  try {
    expect(db.prepare("SELECT MAX(version) AS v FROM schema_version").get()?.v).toBe(migrations.length);
  } finally {
    db.close();
  }
});
