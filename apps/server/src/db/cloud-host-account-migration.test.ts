import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";
import { CloudHostsStore } from "../store/cloud-hosts";

const CLOUD_HOST_ACCOUNT = migrations.findIndex((m) => m.includes("cloud_hosts ADD COLUMN account"));

/** The home as the build before `cloud_hosts.account` left it, written by hand: the one table. */
function previousHome(path: string): void {
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE cloud_hosts (
      id TEXT PRIMARY KEY, provider TEXT NOT NULL, space_id TEXT, name TEXT NOT NULL, region TEXT NOT NULL,
      spec_json TEXT NOT NULL, provider_ref TEXT, endpoint_json TEXT, realm_version TEXT,
      last_state TEXT NOT NULL DEFAULT 'unknown', last_state_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
    INSERT INTO cloud_hosts (id, provider, name, region, spec_json, last_state, created_at, updated_at)
      VALUES ('old', 'blaxel', 'realm-old', 'us-pdx-1', '{"provider":"blaxel","region":"us-pdx-1","size":"8192","diskGb":50,"idleStopMinutes":null}', 'paused', 1, 1);
  `);
  before.prepare("INSERT INTO schema_version VALUES (?, 0)").run(CLOUD_HOST_ACCOUNT);
  before.close();
}

it("keeps every host made before it, on no account yet", () => {
  expect(CLOUD_HOST_ACCOUNT).toBeGreaterThan(0);
  const path = join(tempDir("realm-host-account-"), "realm.db");
  previousHome(path);
  const db = openDatabase(path);
  try {
    const store = new CloudHostsStore(db);
    expect(store.get("old")).toMatchObject({ name: "realm-old", lastState: "paused" });
    expect(store.account("old")).toBeNull();
  } finally {
    db.close();
  }
});

it("skips the column on a home that already has it, so the migration can be met twice", () => {
  const path = join(tempDir("realm-host-account-"), "realm.db");
  previousHome(path);
  openDatabase(path).close();
  const rewound = new DatabaseSync(path);
  rewound.exec("UPDATE cloud_hosts SET account = 'ws-one'");
  rewound.prepare("DELETE FROM schema_version WHERE version > ?").run(CLOUD_HOST_ACCOUNT);
  rewound.close();
  const db = openDatabase(path);
  try {
    expect(new CloudHostsStore(db).account("old")).toBe("ws-one");
  } finally {
    db.close();
  }
});
