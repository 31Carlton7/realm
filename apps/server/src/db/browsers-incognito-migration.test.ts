import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";
import { BrowsersStore } from "../store/browsers";

const BROWSERS_INCOGNITO = migrations.findIndex((m) => m.includes("browsers ADD COLUMN incognito"));

/** The home as the build before `browsers.incognito` left it, written by hand: the one table, one pane. */
function previousHome(path: string): void {
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE browsers (
      id TEXT PRIMARY KEY, space_id TEXT NOT NULL, url TEXT NOT NULL, title TEXT NOT NULL,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, favicon TEXT NOT NULL DEFAULT '');
    INSERT INTO browsers (id, space_id, url, title, created_at, updated_at) VALUES ('old', 's1', 'https://example.com/', 'Example', 1, 1);
  `);
  before.prepare("INSERT INTO schema_version VALUES (?, 0)").run(BROWSERS_INCOGNITO);
  before.close();
}

it("keeps every pane made before it, none of them incognito", () => {
  expect(BROWSERS_INCOGNITO).toBeGreaterThan(0);
  const path = join(tempDir("realm-browsers-incognito-"), "realm.db");
  previousHome(path);
  const db = openDatabase(path);
  try {
    const column = (db.prepare("PRAGMA table_info(browsers)").all() as { name: string; dflt_value: string | null }[]).find((c) => c.name === "incognito");
    expect(column?.dflt_value).toBe("0");
    expect(new BrowsersStore(db).get("old")).toMatchObject({ url: "https://example.com/", title: "Example", incognito: false });
  } finally {
    db.close();
  }
});

it("skips the column on a home that already has it, so the migration can be met twice", () => {
  const path = join(tempDir("realm-browsers-incognito-"), "realm.db");
  previousHome(path);
  openDatabase(path).close();
  const rewound = new DatabaseSync(path);
  rewound.exec("UPDATE browsers SET incognito = 1");
  rewound.prepare("DELETE FROM schema_version WHERE version > ?").run(BROWSERS_INCOGNITO);
  rewound.close();
  const db = openDatabase(path);
  try {
    expect(new BrowsersStore(db).get("old")?.incognito).toBe(true);
  } finally {
    db.close();
  }
});
