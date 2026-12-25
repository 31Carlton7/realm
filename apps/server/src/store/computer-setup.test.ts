import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import type { CloudHostSpec } from "@realm/contracts";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../db/database";
import { CloudHostsStore } from "./cloud-hosts";
import { ComputerSetupStore } from "./computer-setup";

const spec: CloudHostSpec = { provider: "gcp", region: "us-central1", size: "e2-standard-4", diskGb: 100, idleStopMinutes: 30, spot: false };

function setup() {
  const db = openDatabase(join(tempDir("realm-setup-"), "realm.db"));
  new CloudHostsStore(db).insert({ id: "h1", spaceId: null, name: "box", spec });
  return { db, store: new ComputerSetupStore(db) };
}

describe("ComputerSetupStore", () => {
  it("reads a row's driver, and its provider for a row made before drivers", () => {
    const { db, store } = setup();
    db.prepare("UPDATE cloud_hosts SET driver = 'existing' WHERE id = 'h1'").run();
    expect(store.driver("h1")).toBe("existing");
    db.prepare("UPDATE cloud_hosts SET driver = NULL WHERE id = 'h1'").run();
    expect(store.driver("h1")).toBe("gcp");
    expect(store.driver("nope")).toBeNull();
  });

  it("keeps each step in run order, and starting again clears what the last run left on the steps it reruns", () => {
    const { store } = setup();
    expect(store.setup("h1")).toEqual({ hostId: "h1", state: "not-set-up", steps: [] });
    store.begin("h1", ["connect", "install", "start"], true);
    store.step("h1", "start", { state: "failed", startedAt: 3, endedAt: 4, error: "linger is off", fix: "Run it" });
    store.step("h1", "connect", { state: "done", startedAt: 1, endedAt: 2, error: null, fix: null });
    store.setState("h1", "failed");
    expect(store.setup("h1").steps.map((s) => s.step)).toEqual(["connect", "install", "start"]);

    store.begin("h1", ["start"], false);
    expect(store.setup("h1")).toMatchObject({
      state: "setting-up",
      steps: [{ step: "connect", state: "done", startedAt: 1 }, { step: "install", state: "waiting" }, { step: "start", state: "waiting", error: null, fix: null, startedAt: null }],
    });
  });

  it("starting a run from its first step drops every step an earlier run left", () => {
    const { store } = setup();
    store.begin("h1", ["connect", "add-key", "install", "start", "check"], true);
    store.setState("h1", "ready");
    store.begin("h1", ["install", "idle", "start", "check", "rollback"], true);
    expect(store.setup("h1").steps.map((s) => s.step)).toEqual(["install", "idle", "start", "check", "rollback"]);

    store.begin("h1", ["connect", "install"], true);
    expect(store.setup("h1").steps.map((s) => s.step)).toEqual(["connect", "install"]);
  });

  it("records what Connect and Start learned, each without clearing the other", () => {
    const { store } = setup();
    store.setFacts("h1", { os: "linux", arch: "arm64" });
    store.setFacts("h1", { remotePort: 8787 });
    expect(store.facts("h1")).toEqual({ os: "linux", arch: "arm64", remotePort: 8787 });
  });

  it("fails a run a stopped server left setting up, at the step it was on, so Try again can start it", () => {
    const { db, store } = setup();
    new CloudHostsStore(db).insert({ id: "h2", spaceId: null, name: "done", spec });
    store.begin("h1", ["connect", "install"], true);
    store.step("h1", "connect", { state: "done", startedAt: 1, endedAt: 2, error: null, fix: null });
    store.step("h1", "install", { state: "running", startedAt: 3, endedAt: null, error: null, fix: null });
    store.begin("h2", ["connect"], true);
    store.step("h2", "connect", { state: "done", startedAt: 1, endedAt: 2, error: null, fix: null });
    store.setState("h2", "ready");
    store.failInterrupted();
    expect(store.setup("h1")).toMatchObject({
      state: "failed",
      steps: [{ step: "connect", state: "done" }, { step: "install", state: "failed", error: "Realm stopped before this step finished", fix: "Try again." }],
    });
    expect(store.setup("h2")).toMatchObject({ state: "ready", steps: [{ step: "connect", state: "done" }] });
  });

  it("loses its steps with the computer", () => {
    const { db, store } = setup();
    store.begin("h1", ["connect"], true);
    new CloudHostsStore(db).delete("h1");
    expect((db.prepare("SELECT COUNT(*) AS n FROM computer_setup_steps").get() as { n: number }).n).toBe(0);
  });
});
