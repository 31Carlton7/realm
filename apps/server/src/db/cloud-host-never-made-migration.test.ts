import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";
import { CloudHostsStore } from "../store/cloud-hosts";

const NEVER_MADE = migrations.findIndex((m) => m.includes("ADD COLUMN never_made"));

/** The home as the build before `cloud_hosts.never_made` left it, written by hand: a failed add with
 *  no ref, which may have been made, and a running machine. */
function previousHome(path: string): void {
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE cloud_hosts (
      id TEXT PRIMARY KEY, provider TEXT NOT NULL, space_id TEXT, name TEXT NOT NULL, region TEXT NOT NULL,
      spec_json TEXT NOT NULL, provider_ref TEXT, endpoint_json TEXT, realm_version TEXT,
      last_state TEXT NOT NULL DEFAULT 'unknown', last_state_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      account TEXT, account_id TEXT, driver TEXT, options_json TEXT, ssh_json TEXT, host_key_fp TEXT, os TEXT, arch TEXT,
      remote_port INTEGER, setup_state TEXT NOT NULL DEFAULT 'not-set-up', labels_json TEXT, running_since INTEGER);
    INSERT INTO cloud_hosts (id, provider, driver, name, region, spec_json, provider_ref, last_state, created_at, updated_at) VALUES
      ('lost', 'gcp', 'gcp', 'realm-lost', 'us-central1', '{"provider":"gcp","region":"us-central1","size":"e2-standard-4","diskGb":100,"idleStopMinutes":30,"spot":false}', NULL, 'failed', 1, 1),
      ('up', 'gcp', 'gcp', 'realm-up', 'us-central1', '{"provider":"gcp","region":"us-central1","size":"e2-standard-4","diskGb":100,"idleStopMinutes":30,"spot":false}', 'gcp-1', 'running', 2, 2);
  `);
  before.prepare("INSERT INTO schema_version VALUES (?, 0)").run(NEVER_MADE);
  before.close();
}

it("says no row from before was looked up and found missing, so a failed add may still have been made", () => {
  expect(NEVER_MADE).toBeGreaterThan(0);
  const path = join(tempDir("realm-never-made-migration-"), "realm.db");
  previousHome(path);
  const db = openDatabase(path);
  try {
    expect(new CloudHostsStore(db).list()).toMatchObject([
      { id: "lost", lastState: "failed", providerRef: null, neverMade: false },
      { id: "up", lastState: "running", providerRef: "gcp-1", neverMade: false },
    ]);
  } finally {
    db.close();
  }
});

it("skips the column on a home that already has it, so the migration can be met twice", () => {
  const path = join(tempDir("realm-never-made-migration-"), "realm.db");
  previousHome(path);
  openDatabase(path).close();
  const rewound = new DatabaseSync(path);
  rewound.prepare("UPDATE cloud_hosts SET never_made = 1 WHERE id = 'lost'").run();
  rewound.prepare("DELETE FROM schema_version WHERE version > ?").run(NEVER_MADE);
  rewound.close();

  const db = openDatabase(path);
  try {
    expect(new CloudHostsStore(db).get("lost")?.neverMade).toBe(true);
  } finally {
    db.close();
  }
});
