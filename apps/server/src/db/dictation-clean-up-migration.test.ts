import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";

const V = 77;

it("drops Clean up dictation from a v76 home's dictation row, keeps its microphone, and can replay", () => {
  const path = join(tempDir("realm-"), "realm.db");
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    INSERT INTO schema_version VALUES (76, 0);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
    INSERT INTO settings VALUES
      ('ui.voice', '{"microphone":"usb-mic","cleanUp":true}'),
      ('ui.theme', '{"cleanUp":true}'),
      ('keys.doubleTapSide', '"either"');
  `);
  before.close();

  const db = openDatabase(path);
  const rows = () => Object.fromEntries((db.prepare("SELECT key, value_json FROM settings").all() as { key: string; value_json: string }[])
    .map((r) => [r.key, r.value_json]));
  const expected = {
    "ui.voice": '{"microphone":"usb-mic"}',
    // Only the dictation row: another row's key of the same name is not this setting.
    "ui.theme": '{"cleanUp":true}',
    "keys.doubleTapSide": '"either"',
  };
  try {
    expect(migrations.length).toBeGreaterThanOrEqual(V);
    expect(rows()).toEqual(expected);
    db.exec(migrations[V - 1]!);
    expect(rows()).toEqual(expected);
  } finally {
    db.close();
  }
});

it.each([
  ["no dictation row", "", []],
  ["a row saved with the switch off", `INSERT INTO settings VALUES ('ui.voice', '{"cleanUp":false}');`, [{ key: "ui.voice", value_json: "{}" }]],
  ["a row with no switch", `INSERT INTO settings VALUES ('ui.voice', '{"microphone":null}');`, [{ key: "ui.voice", value_json: '{"microphone":null}' }]],
  ["a row that is not an object", `INSERT INTO settings VALUES ('ui.voice', '"loud"');`, [{ key: "ui.voice", value_json: '"loud"' }]],
  ["a row that is not JSON", `INSERT INTO settings VALUES ('ui.voice', 'not json');`, [{ key: "ui.voice", value_json: "not json" }]],
])("migrates %s", (_, insert, after) => {
  const path = join(tempDir("realm-"), "realm.db");
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    INSERT INTO schema_version VALUES (76, 0);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL);
    ${insert}
  `);
  before.close();

  const db = openDatabase(path);
  try {
    expect(db.prepare("SELECT MAX(version) AS v FROM schema_version").get()?.v).toBe(migrations.length);
    expect(db.prepare("SELECT key, value_json FROM settings").all().map((r) => ({ ...r }))).toEqual(after);
  } finally {
    db.close();
  }
});

it("records the migration as applied and changes nothing in a home with no settings table", () => {
  const path = join(tempDir("realm-"), "realm.db");
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    INSERT INTO schema_version VALUES (76, 0);
  `);
  before.close();

  const db = openDatabase(path);
  try {
    expect(db.prepare("SELECT MAX(version) AS v FROM schema_version").get()?.v).toBe(migrations.length);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'settings'").get()).toBeUndefined();
  } finally {
    db.close();
  }
});
