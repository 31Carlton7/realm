import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import type { CloudHostSpec } from "@realm/contracts";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../db/database";
import { CloudHostsStore } from "./cloud-hosts";

const spec: CloudHostSpec = { provider: "aws", region: "us-east-1", size: "m7g.xlarge", diskGb: 100, idleStopMinutes: 30, spot: false };

function setup() {
  const db = openDatabase(join(tempDir("realm-cloud-"), "realm.db"));
  return { db, store: new CloudHostsStore(db) };
}

describe("CloudHostsStore", () => {
  it("round-trips a host from insert through create, state and delete", () => {
    const { store } = setup();
    const made = store.insert({ id: "h1", spaceId: null, name: "realm-h1", spec });
    expect(made).toMatchObject({ provider: "aws", region: "us-east-1", spec, providerRef: null, endpoint: null, lastState: "unknown" });

    store.setCreated("h1", "i-0abc", { kind: "tailnet", hostname: "realm-h1.tail.ts.net", port: 443 }, "3.0.4");
    store.setState("h1", "paused", 42);
    expect(store.get("h1")).toMatchObject({
      providerRef: "i-0abc", realmVersion: "3.0.4", lastState: "paused", lastStateAt: 42,
      endpoint: { kind: "tailnet", hostname: "realm-h1.tail.ts.net", port: 443 },
    });

    store.delete("h1");
    expect(store.get("h1")).toBeNull();
  });

  it("records a new host's driver as its provider, not yet set up", () => {
    const { db, store } = setup();
    store.insert({ id: "h1", spaceId: null, name: "realm-h1", spec: { ...spec, provider: "gcp", region: "us-central1" } });
    expect(db.prepare("SELECT driver, setup_state FROM cloud_hosts WHERE id = 'h1'").get()).toEqual({ driver: "gcp", setup_state: "not-set-up" });
  });

  it("reads the SSH target and remote port setup recorded, and nothing before both are there", () => {
    const { db, store } = setup();
    store.insert({ id: "h1", spaceId: null, name: "realm-h1", spec });
    expect(store.ssh("h1")).toBeNull();
    db.prepare("UPDATE cloud_hosts SET ssh_json = ? WHERE id = 'h1'").run(JSON.stringify({ host: "10.0.0.5", port: 22, user: "realm", alias: "box" }));
    expect(store.ssh("h1")).toBeNull();
    db.prepare("UPDATE cloud_hosts SET remote_port = 4318 WHERE id = 'h1'").run();
    expect(store.ssh("h1")).toEqual({ target: { host: "10.0.0.5", port: 22, user: "realm", alias: "box" }, remotePort: 4318 });
  });

  it("records each provider's own driver", () => {
    const { db, store } = setup();
    store.insert({ id: "a", spaceId: null, name: "a", spec });
    store.insert({ id: "b", spaceId: null, name: "b", spec: { ...spec, provider: "blaxel", region: "us-pdx-1", size: "8192" } });
    expect(db.prepare("SELECT id, driver FROM cloud_hosts ORDER BY id").all()).toEqual([{ id: "a", driver: "aws" }, { id: "b", driver: "blaxel" }]);
  });

  it("lists every host, and reads past values a newer build wrote", () => {
    const { db, store } = setup();
    store.insert({ id: "a", spaceId: null, name: "a", spec });
    store.insert({ id: "b", spaceId: null, name: "b", spec: { ...spec, provider: "blaxel", region: "us-pdx-1", size: "8192" } });
    db.exec(`INSERT INTO cloud_hosts (id, provider, name, region, spec_json, last_state, created_at, updated_at)
      VALUES ('c', 'oracle', 'c', 'x', '{}', 'running', 9e15, 9e15)`);
    db.exec("UPDATE cloud_hosts SET last_state = 'hibernating' WHERE id = 'a'");
    expect(store.list().map((h) => [h.id, h.lastState])).toEqual([["a", "unknown"], ["b", "unknown"]]);
  });
});
