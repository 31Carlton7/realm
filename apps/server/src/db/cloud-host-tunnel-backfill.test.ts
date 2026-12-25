import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "@realm/test-utils";
import { expect, it } from "vitest";
import { openDatabase } from "./database";
import { migrations } from "./migrations";
import { CloudHostsStore } from "../store/cloud-hosts";

const BACKFILL = migrations.findIndex((m) => m.includes(`SET endpoint_json = '{"kind":"ssh-tunnel"}'`));
const SPEC = '{"provider":"gcp","region":"us-central1","size":"e2-standard-4","diskGb":100,"idleStopMinutes":30,"spot":false}';

/** The home as the build before setup recorded how a computer is reached left it, written by hand: a
 *  machine and a computer the person has, both set up, with no address; one that never finished setup;
 *  and an AWS machine at its tailnet name. */
function previousHome(path: string): void {
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE cloud_hosts (
      id TEXT PRIMARY KEY, provider TEXT NOT NULL, space_id TEXT, name TEXT NOT NULL, region TEXT NOT NULL,
      spec_json TEXT NOT NULL, provider_ref TEXT, endpoint_json TEXT, realm_version TEXT,
      last_state TEXT NOT NULL DEFAULT 'unknown', last_state_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      account TEXT, account_id TEXT, driver TEXT, options_json TEXT, ssh_json TEXT, host_key_fp TEXT, os TEXT, arch TEXT,
      remote_port INTEGER, setup_state TEXT NOT NULL DEFAULT 'not-set-up', labels_json TEXT, running_since INTEGER,
      never_made INTEGER NOT NULL DEFAULT 0);
    INSERT INTO cloud_hosts (id, provider, driver, name, region, spec_json, provider_ref, endpoint_json, setup_state, created_at, updated_at) VALUES
      ('gcp', 'gcp', 'gcp', 'realm-gcp', 'us-central1', '${SPEC}', 'gcp-1', NULL, 'ready', 1, 1),
      ('lab', 'existing', 'existing', 'lab', '', '{}', NULL, NULL, 'needs-update', 2, 2),
      ('half', 'gcp', 'gcp', 'realm-half', 'us-central1', '${SPEC}', 'gcp-2', NULL, 'failed', 3, 3),
      ('aws', 'aws', 'aws', 'realm-aws', 'us-east-1', '{}', 'i-1', '{"kind":"tailnet","hostname":"realm-aws.tail.ts.net","port":443}', 'ready', 4, 4);
  `);
  before.prepare("INSERT INTO schema_version VALUES (?, 0)").run(BACKFILL);
  before.close();
}

it("reaches a computer set up before setup recorded it through its SSH tunnel", () => {
  expect(BACKFILL).toBeGreaterThan(0);
  const path = join(tempDir("realm-tunnel-backfill-"), "realm.db");
  previousHome(path);
  const db = openDatabase(path);
  try {
    const store = new CloudHostsStore(db);
    expect(["gcp", "lab", "half", "aws"].map((id) => store.reach(id)?.endpoint)).toEqual([
      { kind: "ssh-tunnel" }, { kind: "ssh-tunnel" }, null, { kind: "tailnet", hostname: "realm-aws.tail.ts.net", port: 443 },
    ]);
  } finally {
    db.close();
  }
});
