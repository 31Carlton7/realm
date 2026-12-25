import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { tempDir } from "@realm/test-utils";
import { describe, expect, it } from "vitest";
import { openDatabase, type Db } from "./database";
import { migrations } from "./migrations";
import { CloudHostsStore } from "../store/cloud-hosts";

const CLOUD_HOST_DRIVER = migrations.findIndex((m) => m.includes("cloud_hosts ADD COLUMN driver"));

const NEW_COLUMNS = ["driver", "options_json", "ssh_json", "host_key_fp", "os", "arch", "remote_port", "setup_state", "labels_json", "running_since"];

/** The home as 3.1 leaves it, written by hand: a host on each provider, one of them on a stored
 *  account, and one on a provider this build has no driver for. */
function previousHome(path: string): void {
  const before = new DatabaseSync(path);
  before.exec(`
    CREATE TABLE schema_version (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL);
    CREATE TABLE sessions (id TEXT PRIMARY KEY);
    CREATE TABLE cloud_hosts (
      id TEXT PRIMARY KEY, provider TEXT NOT NULL, space_id TEXT, name TEXT NOT NULL, region TEXT NOT NULL,
      spec_json TEXT NOT NULL, provider_ref TEXT, endpoint_json TEXT, realm_version TEXT,
      last_state TEXT NOT NULL DEFAULT 'unknown', last_state_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      account TEXT, account_id TEXT);
    INSERT INTO cloud_hosts (id, provider, name, region, spec_json, provider_ref, last_state, account, account_id, created_at, updated_at) VALUES
      ('g', 'gcp', 'realm-g', 'us-central1', '{"provider":"gcp","region":"us-central1","size":"e2-standard-4","diskGb":100,"idleStopMinutes":30,"spot":false}', 'realm-g', 'running', 'stub@example.invalid', NULL, 1, 1),
      ('a', 'aws', 'realm-a', 'us-east-1', '{"provider":"aws","region":"us-east-1","size":"m7g.xlarge","diskGb":100,"idleStopMinutes":30,"spot":false}', NULL, 'failed', NULL, NULL, 2, 2),
      ('b', 'blaxel', 'realm-b', 'us-pdx-1', '{"provider":"blaxel","region":"us-pdx-1","size":"8192","diskGb":50,"idleStopMinutes":null}', 'realm-b', 'paused', NULL, 'acct-1', 3, 3),
      ('o', 'oracle', 'realm-o', 'x', '{}', NULL, 'unknown', NULL, NULL, 4, 4);
  `);
  before.prepare("INSERT INTO schema_version VALUES (?, 0)").run(CLOUD_HOST_DRIVER);
  before.close();
}

function upgraded(): { path: string; db: Db } {
  const path = join(tempDir("realm-computers-"), "realm.db");
  previousHome(path);
  return { path, db: openDatabase(path) };
}

const hosts = (db: Db) => db.prepare(`SELECT id, provider, driver, setup_state, options_json, ssh_json, host_key_fp, os, arch,
  remote_port, labels_json, running_since, account, account_id, provider_ref, last_state FROM cloud_hosts ORDER BY id`).all();

/** Rewinds the home to before this PR's migrations, so the next open meets every one of them again. */
function rewind(path: string): void {
  const db = new DatabaseSync(path);
  db.prepare("DELETE FROM schema_version WHERE version > ?").run(CLOUD_HOST_DRIVER);
  db.close();
}

describe("cloud computers migration", () => {
  it("gives every host its provider's driver and leaves it not set up, changing nothing else", () => {
    expect(CLOUD_HOST_DRIVER).toBeGreaterThan(0);
    const { db } = upgraded();
    try {
      const cols = (db.prepare("PRAGMA table_info(cloud_hosts)").all() as { name: string }[]).map((c) => c.name);
      expect(cols).toEqual(expect.arrayContaining(NEW_COLUMNS));
      const empty = { options_json: null, ssh_json: null, host_key_fp: null, os: null, arch: null, remote_port: null, labels_json: null, running_since: null };
      expect(hosts(db)).toEqual([
        { id: "a", provider: "aws", driver: "aws", setup_state: "not-set-up", ...empty, account: null, account_id: null, provider_ref: null, last_state: "failed" },
        { id: "b", provider: "blaxel", driver: "blaxel", setup_state: "not-set-up", ...empty, account: null, account_id: "acct-1", provider_ref: "realm-b", last_state: "paused" },
        { id: "g", provider: "gcp", driver: "gcp", setup_state: "not-set-up", ...empty, account: "stub@example.invalid", account_id: null, provider_ref: "realm-g", last_state: "running" },
        { id: "o", provider: "oracle", driver: "oracle", setup_state: "not-set-up", ...empty, account: null, account_id: null, provider_ref: null, last_state: "unknown" },
      ]);
      expect(new CloudHostsStore(db).list().map((h) => h.id)).toEqual(["g", "a", "b"]);
    } finally {
      db.close();
    }
  });

  it("runs twice over a home that already has it, keeping what was written since", () => {
    const { path, db } = upgraded();
    db.exec(`
      UPDATE cloud_hosts SET driver = 'existing', setup_state = 'ready', os = 'linux', arch = 'arm64', remote_port = 4318 WHERE id = 'g';
      INSERT INTO sessions (id) VALUES ('s1');
      INSERT INTO computer_setup_steps (host_id, step, state) VALUES ('g', 'connect', 'done');
      INSERT INTO host_outbox VALUES ('m1', 's1', 'sessions.send', '{}', 'd1', 5);
      INSERT INTO host_deliveries VALUES ('mac-1', 'd1', 'sessions.send', '{}', 5);
    `);
    const before = hosts(db);
    db.close();
    rewind(path);
    const again = openDatabase(path);
    try {
      expect(hosts(again)).toEqual(before);
      expect(again.prepare("SELECT driver, setup_state FROM cloud_hosts WHERE id = 'g'").get()).toEqual({ driver: "existing", setup_state: "ready" });
      expect(again.prepare("SELECT (SELECT COUNT(*) FROM computer_setup_steps) AS steps, (SELECT COUNT(*) FROM host_outbox) AS outbox, (SELECT COUNT(*) FROM host_deliveries) AS deliveries").get())
        .toEqual({ steps: 1, outbox: 1, deliveries: 1 });
    } finally {
      again.close();
    }
  });

  it("keys a step by computer and step, a delivery by Mac and id, and drops a session's held sends with it", () => {
    const { db } = upgraded();
    try {
      db.exec("INSERT INTO computer_setup_steps (host_id, step, state) VALUES ('g', 'connect', 'done'), ('a', 'connect', 'failed')");
      expect(() => db.exec("INSERT INTO computer_setup_steps (host_id, step, state) VALUES ('g', 'connect', 'running')")).toThrow(/UNIQUE/);
      db.exec("INSERT INTO host_deliveries VALUES ('mac-1', 'd1', 'sessions.send', '{}', 1), ('mac-2', 'd1', 'sessions.send', '{}', 1)");
      expect(() => db.exec("INSERT INTO host_deliveries VALUES ('mac-1', 'd1', 'sessions.send', '{}', 2)")).toThrow(/UNIQUE/);

      db.exec(`INSERT INTO sessions (id) VALUES ('s1'), ('s2');
        INSERT INTO host_outbox VALUES ('m1', 's1', 'sessions.send', '{}', 'd1', 1), ('m2', 's2', 'sessions.answer', '{}', 'd2', 2);
        DELETE FROM sessions WHERE id = 's1';`);
      expect(db.prepare("SELECT id FROM host_outbox").all()).toEqual([{ id: "m2" }]);

      const indexes = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'host_%'").all() as { name: string }[]).map((r) => r.name);
      expect(indexes).toEqual(["host_outbox_session"]);
    } finally {
      db.close();
    }
  });

  it("removes a computer's setup steps with it", () => {
    const { db } = upgraded();
    try {
      db.exec("INSERT INTO computer_setup_steps (host_id, step, state) VALUES ('g', 'connect', 'done'), ('g', 'install', 'done'), ('a', 'connect', 'failed')");
      db.exec("DELETE FROM cloud_hosts WHERE id = 'g'");
      expect(db.prepare("SELECT host_id FROM computer_setup_steps").all()).toEqual([{ host_id: "a" }]);
    } finally {
      db.close();
    }
  });
});
