import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../db/database";
import { Hosts, chipName } from "./hosts";

const fresh = () => openDatabase(join(tempDir("realm-hosts-"), "realm.db"));

describe("Hosts", () => {
  it("lists this Mac alone where no cloud host has ever been recorded", () => {
    const hosts = new Hosts(fresh(), "Studio").list();
    expect(hosts).toHaveLength(1);
    expect(hosts[0]).toMatchObject({ id: "local", kind: "mac", name: "This Mac", available: true });
    expect(hosts[0]!.machine).toMatch(/^Studio/);
  });

  it("lists recorded cloud hosts after this Mac, none of them available yet, and skips a provider it does not know", () => {
    const db = fresh();
    // The cloud_hosts table as the cloud provider work makes it, written by hand: its columns this reads.
    db.exec(`CREATE TABLE cloud_hosts (id TEXT PRIMARY KEY, provider TEXT NOT NULL, name TEXT NOT NULL, region TEXT NOT NULL,
        last_state TEXT NOT NULL DEFAULT 'unknown', created_at INTEGER NOT NULL);
      INSERT INTO cloud_hosts VALUES ('h1', 'gcp', 'acme-gpu-1', 'us-central1', 'running', 1),
        ('h2', 'blaxel', 'sandbox-7', 'us-pdx-1', 'paused', 2), ('h3', 'oracle', 'later', 'x', 'running', 3);`);
    expect(new Hosts(db, "Studio").list().slice(1)).toEqual([
      { id: "h1", kind: "gcp", name: "acme-gpu-1", machine: null, region: "us-central1", state: "running", pauseKind: "stop", available: false },
      { id: "h2", kind: "blaxel", name: "sandbox-7", machine: null, region: "us-pdx-1", state: "paused", pauseKind: "standby", available: false },
    ]);
  });

  it("names an Apple chip by its short name", () => {
    expect(chipName("Apple M4 Max")).toBe("M4 Max");
    expect(chipName("Intel(R) Core(TM) i9")).toBeNull();
  });
});
