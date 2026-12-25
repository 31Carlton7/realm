import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { BlaxelSandboxOptionsSchema, DEFAULT_CLOUD_HOST_SPECS, type CloudHostSpec } from "@realm/contracts";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../db/database";
import { CloudHostsStore } from "../store/cloud-hosts";
import { cloudDrivers } from "../computers/drivers";
import { FakeCloudProvider } from "./fake";
import { CloudHostService } from "./hosts";
import { CloudProviders } from "./provider";

function setup(gcp = new FakeCloudProvider("gcp"), blaxel?: FakeCloudProvider) {
  const store = new CloudHostsStore(openDatabase(join(tempDir("realm-cloud-"), "realm.db")));
  return { gcp, store, hosts: new CloudHostService(store, new CloudProviders(cloudDrivers({ gcp, blaxel })), () => 7) };
}

const SANDBOX: CloudHostSpec = {
  ...DEFAULT_CLOUD_HOST_SPECS.blaxel,
  blaxel: { ...BlaxelSandboxOptionsSchema.parse({}), ports: [{ target: 3000, protocol: "HTTP" }], envs: [{ name: "TOKEN", value: "s3cret", secret: true }] },
};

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

  it("refuses a provider it was not given before writing anything", async () => {
    const { hosts } = setup();
    await expect(hosts.add("blaxel", null)).rejects.toThrow(/cannot run hosts on blaxel/);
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

  it("makes a sandbox of the shape chosen, handing the variable values to Blaxel and writing down only their names", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { store, hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null, SANDBOX);
    expect([...blaxel.machines.values()][0]!.spec.blaxel!.envs).toEqual([{ name: "TOKEN", value: "s3cret", secret: true }]);
    expect(made.spec.blaxel!.envs).toEqual([{ name: "TOKEN", secret: true }]);
    expect(JSON.stringify(store.get(made.id))).not.toContain("s3cret");
    expect(made.spec.blaxel!.ports).toEqual([{ target: 3000, protocol: "HTTP" }]);
  });

  it("refuses a shape made for another provider before writing anything", async () => {
    const { hosts } = setup();
    await expect(hosts.add("gcp", null, DEFAULT_CLOUD_HOST_SPECS.blaxel)).rejects.toThrow(/blaxel shape cannot make a gcp machine/);
    expect(hosts.list()).toEqual([]);
  });

  it("changes a sandbox's memory, labels and expiry, and keeps the variables it was made with", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null, SANDBOX);
    const next: CloudHostSpec = { ...made.spec, size: "16384", blaxel: { ...made.spec.blaxel!, labels: { team: "web" }, maxAge: "7d" } };
    const changed = await hosts.update(made.id, next);
    expect(blaxel.calls.at(-1)).toBe(`update ${made.providerRef}`);
    expect(changed.spec).toMatchObject({ size: "16384", blaxel: { labels: { team: "web" }, maxAge: "7d", envs: [{ name: "TOKEN", secret: true }] } });
  });

  it("refuses to change what a sandbox only takes at create, and asks Blaxel nothing", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null, SANDBOX);
    const o = made.spec.blaxel!;
    const changes: [CloudHostSpec, string][] = [
      [{ ...made.spec, region: "eu-lon-1" }, "region"],
      [{ ...made.spec, diskGb: 80 }, "volume"],
      [{ ...made.spec, blaxel: { ...o, image: "blaxel/node:latest" } }, "image"],
      [{ ...made.spec, blaxel: { ...o, ports: [] } }, "ports"],
      [{ ...made.spec, blaxel: { ...o, envs: [{ name: "OTHER", secret: false }] } }, "variables"],
      [{ ...made.spec, blaxel: { ...o, standbyGraceSeconds: 5 } }, "standby grace"],
    ];
    for (const [next, what] of changes) {
      await expect(hosts.update(made.id, next)).rejects.toThrow(new RegExp(`sandbox's ${what} can only be chosen when it is made`));
    }
    expect(blaxel.calls.filter((c) => c.startsWith("update"))).toEqual([]);
  });

  it("asks the provider whether the machine itself answers, and takes a provider that cannot tell for yes", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null, SANDBOX);
    expect(await hosts.answers(made.id)).toBe(true);
    const asked: string[] = [];
    Object.assign(blaxel, { answers: async (ref: string) => { asked.push(ref); return false; } });
    expect(await hosts.answers(made.id)).toBe(false);
    expect(asked).toEqual([made.providerRef]);
  });

  it("refuses to change a VM after it is made", async () => {
    const { hosts } = setup();
    const made = await hosts.add("gcp", null);
    await expect(hosts.update(made.id, { ...made.spec, size: "e2-standard-8" })).rejects.toThrow(/gcp machine cannot be changed/);
  });
});
