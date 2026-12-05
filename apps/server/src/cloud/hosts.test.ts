import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../db/database";
import { CloudHostsStore } from "../store/cloud-hosts";
import { FakeCloudProvider } from "./fake";
import { CloudHostService } from "./hosts";
import { CloudProviders } from "./provider";

function setup(gcp = new FakeCloudProvider("gcp")) {
  const store = new CloudHostsStore(openDatabase(join(tempDir("realm-cloud-"), "realm.db")));
  return { gcp, store, hosts: new CloudHostService(store, new CloudProviders([gcp]), () => 7) };
}

describe("CloudHostService", () => {
  it("makes a machine of the default shape and records what the provider returned", async () => {
    const { gcp, hosts } = setup();
    const made = await hosts.add("gcp", null);
    expect(made).toMatchObject({ provider: "gcp", spec: { size: "e2-standard-4", diskGb: 100, idleStopMinutes: 30, spot: false }, lastState: "running", lastStateAt: 7 });
    expect(made.name).toMatch(/^realm-[0-9a-z]{10}$/);
    expect(gcp.calls).toEqual(["connect", `create ${made.name}`]);
    expect(made.providerRef).toBe("gcp-1");
  });

  it("keeps the row of a create that failed, so nothing that may bill goes unrecorded", async () => {
    const gcp = new FakeCloudProvider("gcp");
    gcp.create = async () => { throw new Error("quota exceeded"); };
    const { hosts } = setup(gcp);
    await expect(hosts.add("gcp", null)).rejects.toThrow(/quota/);
    expect(hosts.list()).toMatchObject([{ lastState: "failed", providerRef: null }]);
  });

  it("refuses a provider this build cannot drive before writing anything", async () => {
    const { hosts } = setup();
    await expect(hosts.add("aws", null)).rejects.toThrow(/cannot run hosts on aws/);
    expect(hosts.list()).toEqual([]);
  });

  it("removes the machine first and the row only once the provider says it is gone", async () => {
    const { gcp, hosts } = setup();
    const made = await hosts.add("gcp", null);
    await hosts.remove(made.id);
    expect(gcp.machines.size).toBe(0);
    expect(hosts.list()).toEqual([]);
  });

  it("keeps the row when the delete fails or the machine is still there", async () => {
    const { gcp, hosts } = setup();
    const made = await hosts.add("gcp", null);
    const destroy = gcp.destroy.bind(gcp);
    gcp.destroy = async () => { throw new Error("permission denied"); };
    await expect(hosts.remove(made.id)).rejects.toThrow(/permission denied/);
    expect(hosts.list()).toMatchObject([{ id: made.id, lastState: "unknown" }]);

    gcp.destroy = async () => { /* says yes, deletes nothing */ };
    await expect(hosts.remove(made.id)).rejects.toThrow(/still on gcp/);
    expect(hosts.list()).toHaveLength(1);

    gcp.destroy = destroy;
    await hosts.remove(made.id);
    expect(hosts.list()).toEqual([]);
  });
});
