import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { describe, expect, it, vi } from "vitest";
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
    db.exec(`INSERT INTO cloud_hosts (id, provider, name, region, spec_json, last_state, created_at, updated_at)
      VALUES ('h1', 'gcp', 'acme-gpu-1', 'us-central1', '{}', 'running', 1, 1),
        ('h2', 'blaxel', 'sandbox-7', 'us-pdx-1', '{}', 'paused', 2, 2), ('h3', 'oracle', 'later', 'x', '{}', 'running', 3, 3);`);
    expect(new Hosts(db, "Studio").list().slice(1)).toEqual([
      { id: "h1", kind: "gcp", driver: { name: "Google Cloud", logo: "googleCloud" }, name: "acme-gpu-1", machine: null, region: "us-central1", state: "running", pauseKind: "stop", available: false, setup: "not-set-up", identityChanged: false },
      { id: "h2", kind: "blaxel", driver: { name: "Blaxel", logo: "blaxel" }, name: "sandbox-7", machine: null, region: "us-pdx-1", state: "paused", pauseKind: "standby", available: false, setup: "not-set-up", identityChanged: false },
    ]);
  });

  it("says how far setup got on each computer, and nothing of it for this Mac", () => {
    const db = fresh();
    db.exec(`INSERT INTO cloud_hosts (id, provider, name, region, spec_json, last_state, created_at, updated_at)
      VALUES ('h1', 'gcp', 'one', 'us-central1', '{}', 'running', 1, 1), ('h2', 'gcp', 'two', 'us-central1', '{}', 'running', 2, 2);`);
    const hosts = new Hosts(db, "Studio", undefined, undefined, undefined, (id) => (id === "h1" ? "failed" : "ready")).list();
    expect(hosts.map((h) => h.setup)).toEqual([null, "failed", "ready"]);
  });

  it("names and marks an AWS host from its driver while REALM_AWS_HOSTS is off, though Add does not offer AWS", () => {
    vi.stubEnv("REALM_AWS_HOSTS", undefined);
    const db = fresh();
    db.exec(`INSERT INTO cloud_hosts (id, provider, name, region, spec_json, last_state, created_at, updated_at)
      VALUES ('h1', 'aws', 'build-box', 'us-east-1', '{}', 'paused', 1, 1);`);
    expect(new Hosts(db, "Studio").list()[1]).toMatchObject({ id: "h1", kind: "aws", driver: { name: "AWS", logo: "aws" } });
    vi.unstubAllEnvs();
  });

  it("leaves out a host made on a disconnected account, so the machine chip never offers it", () => {
    const db = fresh();
    db.exec(`INSERT INTO cloud_hosts (id, provider, name, region, spec_json, account, created_at, updated_at)
      VALUES ('off', 'blaxel', 'sandbox-off', 'us-pdx-1', '{}', 'ws-one', 1, 1), ('on', 'blaxel', 'sandbox-on', 'us-pdx-1', '{}', 'ws-two', 2, 2);`);
    const hosts = new Hosts(db, "Studio", () => false, (provider, account) => provider === "blaxel" && account === "ws-one").list();
    expect(hosts.map((h) => h.id)).toEqual(["local", "on"]);
  });

  it("names an Apple chip by its short name", () => {
    expect(chipName("Apple M4 Max")).toBe("M4 Max");
    expect(chipName("Intel(R) Core(TM) i9")).toBeNull();
  });
});
