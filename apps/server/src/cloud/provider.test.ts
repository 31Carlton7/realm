import type { CloudHostSpec } from "@realm/contracts";
import { describe, expect, it } from "vitest";
import { cloudDrivers } from "../computers/drivers";
import { FakeCloudProvider, fakeCloudProviders } from "./fake";
import { CloudProviders } from "./provider";

const spec = (provider: CloudHostSpec["provider"]): CloudHostSpec =>
  ({ provider, region: "fake-region-1", size: "small", diskGb: 50, idleStopMinutes: 30, spot: false });

describe("CloudProviders", () => {
  it("refuses a provider this build does not drive, by name", () => {
    const providers = new CloudProviders(cloudDrivers({ gcp: new FakeCloudProvider("gcp"), blaxel: new FakeCloudProvider("blaxel") }));
    expect(providers.get("blaxel").id).toBe("blaxel");
    expect(() => providers.get("hetzner")).toThrow(/cannot run hosts on hetzner/);
  });

  it("gives each stored account its own driver, and refuses one on another provider", () => {
    const stored = new Map([["acct-a", new FakeCloudProvider("gcp")], ["acct-b", new FakeCloudProvider("gcp")], ["acct-c", new FakeCloudProvider("aws")]]);
    const cli = new FakeCloudProvider("gcp");
    const providers = new CloudProviders(cloudDrivers({ gcp: cli }, (id) => stored.get(id)));
    expect(providers.get("gcp")).toBe(cli);
    expect(providers.get("gcp", "acct-a")).toBe(stored.get("acct-a"));
    expect(providers.get("gcp", "acct-b")).toBe(stored.get("acct-b"));
    expect(() => providers.get("gcp", "acct-c")).toThrow(/That account is on aws, not gcp/);
    expect(() => providers.get("gcp", "acct-gone")).toThrow(/cannot run hosts on gcp/);
  });
});

describe("FakeCloudProvider", () => {
  it("stops and starts a VM provider, which learns its tailnet address after create", async () => {
    const gcp = new FakeCloudProvider("gcp");
    expect(gcp.pauseKind).toBe("stop");
    const { providerRef, endpoint } = await gcp.create("realm-h1", spec("gcp"));
    expect(endpoint).toBeNull();
    expect(await gcp.endpoint(providerRef)).toEqual({ kind: "tailnet", hostname: "realm-h1.fake.ts.net", port: 443 });
    await gcp.pause(providerRef);
    expect(await gcp.state(providerRef)).toBe("paused");
    await gcp.start(providerRef);
    expect(await gcp.state(providerRef)).toBe("running");
    await gcp.destroy(providerRef);
    expect(await gcp.state(providerRef)).toBeNull();
    expect(gcp.calls).toEqual([
      "create realm-h1", `endpoint ${providerRef}`, `pause ${providerRef}`, `state ${providerRef}`,
      `start ${providerRef}`, `state ${providerRef}`, `destroy ${providerRef}`, `state ${providerRef}`,
    ]);
  });

  it("leaves a standby provider to pause and wake by itself, reached by its preview URL", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    expect(blaxel.pauseKind).toBe("standby");
    const { providerRef, endpoint } = await blaxel.create("realm-h2", spec("blaxel"));
    expect(endpoint).toEqual({ kind: "preview", url: `https://${providerRef}.preview.fake.invalid` });
    await blaxel.pause(providerRef);
    expect(await blaxel.state(providerRef)).toBe("running");
    blaxel.idle(providerRef);
    await blaxel.start(providerRef);
    expect(await blaxel.state(providerRef)).toBe("paused");
    blaxel.touch(providerRef);
    expect(await blaxel.state(providerRef)).toBe("running");
  });

  it("says how to sign in rather than pretending to connect, and refuses a machine it does not have", async () => {
    await expect(new FakeCloudProvider("aws", { signedIn: false }).connect()).rejects.toThrow(/not signed in to aws/);
    expect(await new FakeCloudProvider("aws").connect()).toEqual({ provider: "aws", label: "fake-aws", regions: ["fake-region-1"] });
    await expect(new FakeCloudProvider("aws").destroy("nope")).rejects.toThrow(/no machine nope/);
  });

  it("prices a paused host by its disk", () => {
    const p = new FakeCloudProvider("aws", { rates: { runningPerHour: 0.16, diskPerGbMonth: 0.08 } });
    expect(p.estimate({ ...spec("aws"), diskGb: 100 })).toEqual({ runningPerHour: 0.16, pausedPerMonth: 8, source: "fake" });
  });
});

describe("fakeCloudProviders", () => {
  it("names the providers REALM_FAKE_CLOUD lists only for a server booted as a harness", () => {
    expect(fakeCloudProviders({ REALM_FAKE_CLOUD: "gcp, blaxel", REALM_ENABLE_FAKE_AGENT: "1" })).toEqual(new Set(["gcp", "blaxel"]));
    expect(fakeCloudProviders({ REALM_FAKE_CLOUD: "gcp,blaxel" })).toEqual(new Set());
    expect(fakeCloudProviders({ REALM_FAKE_CLOUD: "gcp", REALM_ENABLE_FAKE_AGENT: "0" })).toEqual(new Set());
    expect(fakeCloudProviders({ REALM_ENABLE_FAKE_AGENT: "1" })).toEqual(new Set());
  });
});
