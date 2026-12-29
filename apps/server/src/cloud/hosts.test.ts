import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { BlaxelSandboxOptionsSchema, DEFAULT_CLOUD_HOST_SPECS, type CloudHostSpec } from "@realm/contracts";
import { describe, expect, it, vi } from "vitest";
import { CtlError } from "../ctl/errors";
import { openDatabase } from "../db/database";
import { CloudHostsStore } from "../store/cloud-hosts";
import { cloudDrivers } from "../computers/drivers";
import { FakeCloudProvider } from "./fake";
import { GcpProvider, type Gcloud } from "./gcp";
import { CloudHostService } from "./hosts";
import { CloudProviders, type CloudProvider, type CreateAccess } from "./provider";

function setup(gcp = new FakeCloudProvider("gcp"), blaxel?: FakeCloudProvider, removeWaitMs?: number) {
  const store = new CloudHostsStore(openDatabase(join(tempDir("realm-cloud-"), "realm.db")));
  return { gcp, store, hosts: new CloudHostService(store, new CloudProviders(cloudDrivers({ gcp, blaxel })), () => 7, removeWaitMs) };
}

/** A fake that keeps the access each create was given. */
class KeyedFake extends FakeCloudProvider {
  readonly given: (CreateAccess | undefined)[] = [];
  target?: CloudProvider["target"];
  exec?: CloudProvider["exec"];
  override create(name: string, spec: CloudHostSpec, access?: CreateAccess) {
    this.given.push(access);
    return super.create(name, spec);
  }
}

/** A service that makes keys with `key` and writes down every machine it hands on to setup. */
function withBringUp(gcp: FakeCloudProvider, key: (hostId: string) => Promise<string>) {
  const made: string[] = [];
  const store = new CloudHostsStore(openDatabase(join(tempDir("realm-cloud-"), "realm.db")));
  const hosts = new CloudHostService(store, new CloudProviders(cloudDrivers({ gcp })), () => 7, undefined, { key, made: (hostId) => made.push(hostId) });
  return { hosts, made };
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

  it("makes a machine Realm logs in to with the computer's own key, and sets it up once it is made", async () => {
    const gcp = new KeyedFake("gcp");
    gcp.target = async () => ({ host: "203.0.113.7", port: 22, user: "realm" });
    const { hosts, made } = withBringUp(gcp, async (hostId) => `ssh-ed25519 AAAAKEY realm-${hostId}`);
    const host = await hosts.add("gcp", null);
    expect(gcp.given).toEqual([{ sshPublicKey: `ssh-ed25519 AAAAKEY realm-${host.id}` }]);
    expect(made).toEqual([host.id]);
    gcp.trouble = { createThrows: true };
    await expect(hosts.add("gcp", null)).rejects.toThrow(/made it anyway/);
    expect(made).toEqual([host.id]);
  });

  it("fails the add, not leaves it making, when the Keychain will not make the computer's key", async () => {
    const gcp = new KeyedFake("gcp");
    gcp.target = async () => ({ host: "203.0.113.7", port: 22, user: "realm" });
    const { hosts, made } = withBringUp(gcp, async () => { throw new Error("The Keychain is locked"); });
    await expect(hosts.add("gcp", null)).rejects.toThrow(/Keychain is locked/);
    expect(hosts.list()).toMatchObject([{ lastState: "failed", providerRef: null }]);
    expect(gcp.given).toEqual([]);
    expect(made).toEqual([]);
  });

  it("makes a machine Realm does not log in to with no key, and leaves it unset up", async () => {
    const gcp = new KeyedFake("gcp");
    const { hosts, made } = withBringUp(gcp, async () => { throw new Error("no key wanted"); });
    await hosts.add("gcp", null);
    expect(gcp.given).toEqual([undefined]);
    expect(made).toEqual([]);
  });

  it("sets up a machine Realm reaches through its provider's exec API, with no key made for it", async () => {
    const sandbox = new KeyedFake("gcp");
    sandbox.exec = async () => { throw new Error("not run here"); };
    const { hosts, made } = withBringUp(sandbox, async () => { throw new Error("no key wanted"); });
    const host = await hosts.add("gcp", null);
    expect(sandbox.given).toEqual([undefined]);
    expect(made).toEqual([host.id]);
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

  it("keeps the row when the delete fails or the machine is still there, saying it may still bill", async () => {
    const { gcp, hosts } = setup();
    const made = await hosts.add("gcp", null);
    const destroy = gcp.destroy.bind(gcp);
    gcp.destroy = async () => { throw new Error("permission denied"); };
    await expect(hosts.remove(made.id)).rejects.toThrow(`Removing may not have finished. ${made.name} may still be billing. (permission denied)`);
    expect(hosts.list()).toMatchObject([{ id: made.id, lastState: "destroying", removeUnfinished: { consoleUrl: "https://console.fake.invalid/gcp/gcp-1" } }]);

    gcp.destroy = async () => { /* says yes, deletes nothing */ };
    await expect(hosts.remove(made.id)).rejects.toThrow(/may still be billing/);
    expect(hosts.list()).toHaveLength(1);

    gcp.destroy = destroy;
    await hosts.remove(made.id);
    expect(hosts.list()).toEqual([]);
  });

  it("keeps the row of a Remove that runs past its wait, and Try Remove again finishes it", async () => {
    const gcp = new FakeCloudProvider("gcp");
    const { hosts, store } = setup(gcp, undefined, 20);
    const made = await hosts.add("gcp", null);
    gcp.trouble = { destroy: "hangs" };
    await expect(hosts.remove(made.id)).rejects.toThrow(`Removing may not have finished. ${made.name} may still be billing. (no answer in 0 s)`);
    expect(hosts.list()).toMatchObject([{ id: made.id, lastState: "destroying", removeUnfinished: { consoleUrl: expect.stringContaining("gcp-1") } }]);
    // The provider still has it running, and that does not move the row out of Removing.
    store.observe(made.id, "running", 8);
    expect(hosts.get(made.id)?.lastState).toBe("destroying");

    gcp.trouble = {};
    await hosts.remove(made.id);
    expect(hosts.list()).toEqual([]);
  });

  it("keeps the row when the provider cannot say whether the machine is gone after a delete", async () => {
    const gcp = new FakeCloudProvider("gcp");
    const { hosts } = setup(gcp);
    const made = await hosts.add("gcp", null);
    gcp.state = async () => { throw new Error("rate limited"); };
    await expect(hosts.remove(made.id)).rejects.toThrow(`Removing may not have finished. ${made.name} may still be billing.`);
    expect(hosts.list()).toMatchObject([{ id: made.id, lastState: "destroying" }]);
  });

  it("drops the row of a Remove whose delete errored once the provider says the machine is gone", async () => {
    const gcp = new FakeCloudProvider("gcp");
    const { hosts } = setup(gcp);
    const made = await hosts.add("gcp", null);
    gcp.destroy = async (ref) => { gcp.machines.delete(ref); throw new Error("timed out waiting for the delete"); };
    await hosts.remove(made.id);
    expect(hosts.list()).toEqual([]);
  });

  it("keeps a Google Cloud machine's row as it was when gcloud is signed out, and says what to run", async () => {
    const asked: string[] = [];
    const signedOut: Gcloud = async (args) => {
      asked.push(args.join(" "));
      if (args[0] === "auth") return [];
      throw new CtlError("CLOUD_PROVIDER_FAILED", "You do not currently have an active account selected.");
    };
    const store = new CloudHostsStore(openDatabase(join(tempDir("realm-cloud-"), "realm.db")));
    const hosts = new CloudHostService(store, new CloudProviders(cloudDrivers({ gcp: new GcpProvider(signedOut, () => "realm-hosts") })), () => 7);
    store.insert({ id: "h1", spaceId: null, name: "build-box", spec: DEFAULT_CLOUD_HOST_SPECS.gcp, account: null, accountId: null });
    store.setCreated("h1", "realm-hosts/us-central1-a/build-box", null, null);
    store.setState("h1", "failed", 1);
    await expect(hosts.remove("h1")).rejects.toMatchObject({
      code: "CLOUD_SIGNED_OUT",
      message: "Realm could not delete build-box, so it stays here and may still be billing. Not signed in to Google Cloud. Run gcloud auth login. Then remove it again.",
    });
    expect(hosts.list()).toMatchObject([{ id: "h1", lastState: "failed", removeUnfinished: null }]);
    expect(asked.some((a) => a.includes("delete"))).toBe(false);
  });

  it("says a row is being removed, not unfinished, while its Remove is still running", async () => {
    const gcp = new FakeCloudProvider("gcp");
    const { hosts } = setup(gcp);
    const made = await hosts.add("gcp", null);
    let finish = null as (() => void) | null;
    gcp.destroy = (ref) => new Promise((resolve) => { finish = () => { gcp.machines.delete(ref); resolve(); }; });
    const removing = hosts.remove(made.id);
    await vi.waitFor(() => expect(finish).not.toBeNull());
    expect(hosts.list()).toMatchObject([{ lastState: "destroying", removeUnfinished: null }]);
    finish!();
    await removing;
  });

  it("finds a machine the provider made even though its create threw, and saves its ref", async () => {
    const gcp = new FakeCloudProvider("gcp", { trouble: { createThrows: true } });
    const { hosts } = setup(gcp);
    await expect(hosts.add("gcp", null)).rejects.toThrow(/^The provider made it anyway: realm-[0-9a-z]{10} is running, about \$0\.10 an hour while it runs\. \(gcp timed out making/);
    expect(gcp.calls.filter((c) => c.startsWith("find"))).toHaveLength(1);
    expect(hosts.list()).toMatchObject([{ providerRef: "gcp-1", lastState: "running" }]);
  });

  it("marks a create that threw and made nothing as never made", async () => {
    const gcp = new FakeCloudProvider("gcp");
    gcp.create = async () => { throw new Error("quota exceeded"); };
    const { hosts } = setup(gcp);
    await expect(hosts.add("gcp", null)).rejects.toThrow("quota exceeded");
    expect(hosts.list()).toMatchObject([{ providerRef: null, lastState: "failed", neverMade: true }]);
  });

  it("does not say a failed create was never made when the look-up by name failed or cannot be asked", async () => {
    const gcp = new FakeCloudProvider("gcp");
    gcp.create = async () => { throw new Error("timed out"); };
    gcp.findByName = async () => { throw new Error("rate limited"); };
    const { hosts } = setup(gcp);
    await expect(hosts.add("gcp", null)).rejects.toThrow("timed out");
    Object.assign(gcp, { findByName: undefined });
    await expect(hosts.add("gcp", null)).rejects.toThrow("timed out");
    expect(hosts.list()).toMatchObject([{ providerRef: null, lastState: "failed", neverMade: false }, { providerRef: null, lastState: "failed", neverMade: false }]);
  });

  it("at start, looks up every add the app quit during: found gets its ref, not found was never made", async () => {
    const gcp = new FakeCloudProvider("gcp");
    const { hosts, store } = setup(gcp);
    const spec = DEFAULT_CLOUD_HOST_SPECS.gcp;
    for (const id of ["a-never", "b-made", "c-done"]) {
      store.insert({ id, spaceId: null, name: `realm-${id}`, spec, account: "fake-gcp" });
      store.setState(id, "creating", 1);
    }
    const ref = gcp.leave("realm-b-made", spec);
    gcp.idle(ref);
    store.setCreated("c-done", "gcp-9", null, null);
    const found: string[] = [];
    await hosts.recover((id) => found.push(id));
    expect(found).toEqual(["b-made"]);
    expect(hosts.get("b-made")).toMatchObject({ providerRef: ref, lastState: "paused", neverMade: false });
    expect(hosts.get("a-never")).toMatchObject({ providerRef: null, lastState: "failed", neverMade: true });
    // A row with a ref already is not looked up.
    expect(hosts.get("c-done")?.lastState).toBe("creating");
    expect(gcp.calls.filter((c) => c.startsWith("find"))).toEqual(["find realm-a-never", "find realm-b-made"]);
  });

  it("at start, leaves a stuck row alone when its provider cannot be asked, and goes on to the next", async () => {
    const gcp = new FakeCloudProvider("gcp");
    gcp.findByName = async (name) => { if (name === "realm-a") throw new Error("offline"); return null; };
    const { hosts, store } = setup(gcp);
    for (const id of ["a", "b"]) {
      store.insert({ id, spaceId: null, name: `realm-${id}`, spec: DEFAULT_CLOUD_HOST_SPECS.gcp, account: "fake-gcp" });
      store.setState(id, "creating", 1);
    }
    await hosts.recover();
    expect(hosts.get("a")).toMatchObject({ providerRef: null, lastState: "creating" });
    expect(hosts.get("b")).toMatchObject({ lastState: "failed", neverMade: true });
  });

  it("at start, leaves a CLI row alone when the CLI is now signed in as someone else, or the row is hidden", async () => {
    const gcp = new FakeCloudProvider("gcp");
    const { hosts, store } = setup(gcp);
    for (const [id, account] of [["a-switched", "dev@example.com"], ["b-unknown", null], ["c-hidden", "fake-gcp"], ["d-mine", "fake-gcp"]] as const) {
      store.insert({ id, spaceId: null, name: `realm-${id}`, spec: DEFAULT_CLOUD_HOST_SPECS.gcp, account });
      store.setState(id, "creating", 1);
    }
    await hosts.recover(() => {}, (h) => h.id === "c-hidden");
    for (const id of ["a-switched", "b-unknown", "c-hidden"]) expect(hosts.get(id)).toMatchObject({ lastState: "creating", neverMade: false });
    expect(hosts.get("d-mine")).toMatchObject({ lastState: "failed", neverMade: true });
    expect(gcp.calls.filter((c) => c.startsWith("find"))).toEqual(["find realm-d-mine"]);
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

  it("writes down every option a sandbox was made with, defaults included, so a later default cannot change it", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { store, hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null);
    expect(JSON.parse(JSON.stringify(store.get(made.id)!.spec)).blaxel).toMatchObject({ standbyGraceSeconds: 0, terminationGraceSeconds: 0 });
    expect([...blaxel.machines.values()][0]!.spec.blaxel).toMatchObject({ standbyGraceSeconds: 0, terminationGraceSeconds: 0 });
  });

  it("keeps a sandbox made before the graces without them through a change, so Blaxel is never sent one it was not made with", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { store, hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null);
    store.setSpec(made.id, { ...DEFAULT_CLOUD_HOST_SPECS.blaxel, blaxel: { labels: { team: "web" } } } as unknown as CloudHostSpec);
    const was = hosts.get(made.id)!.spec;
    expect(was.blaxel).toMatchObject({ standbyGraceSeconds: 0, terminationGraceSeconds: 0, labels: { team: "web" } });
    await hosts.update(made.id, { ...was, size: "16384" });
    expect(blaxel.machines.get(made.providerRef!)!.spec.blaxel).toMatchObject({ standbyGraceSeconds: 0, terminationGraceSeconds: 0 });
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
    const envs = [{ name: "TOKEN", value: "s3cret", secret: true }];
    const next: CloudHostSpec = { ...made.spec, size: "16384", blaxel: { ...made.spec.blaxel!, labels: { team: "web" }, maxAge: "7d", envs } };
    const changed = await hosts.update(made.id, next);
    expect(blaxel.calls.at(-1)).toBe(`update ${made.providerRef}`);
    expect(changed.spec).toMatchObject({ size: "16384", blaxel: { labels: { team: "web" }, maxAge: "7d" } });
    expect(changed.spec.blaxel!.envs).toEqual([{ name: "TOKEN", secret: true }]);
  });

  it("refuses to change what a sandbox only takes at create, or to shrink its volume, and asks Blaxel nothing", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null, SANDBOX);
    const o = made.spec.blaxel!;
    const changes: [CloudHostSpec, RegExp][] = [
      [{ ...made.spec, region: "eu-lon-1" }, /sandbox's region can only be chosen when it is made/],
      [{ ...made.spec, region: "ap-tyo-1" }, /sandbox's region can only be chosen when it is made/],
      [{ ...made.spec, blaxel: { ...o, ports: [] } }, /sandbox's ports can only be chosen when it is made/],
      [{ ...made.spec, blaxel: { ...o, standbyGraceSeconds: 5 } }, /sandbox's standby grace can only be chosen when it is made/],
      [{ ...made.spec, blaxel: { ...o, terminationGraceSeconds: 5 } }, /sandbox's termination grace can only be chosen when it is made/],
      [{ ...made.spec, blaxel: { ...o, diskPercent: 50 } }, /sandbox's memory for files can only be chosen when it is made/],
      [{ ...made.spec, blaxel: { ...o, kernel: ["tun"] } }, /sandbox's kernel can only be chosen when it is made/],
      [{ ...made.spec, blaxel: { ...o, volumeTemplate: "tools:1" } }, /sandbox's volume template can only be chosen when it is made/],
      [{ ...made.spec, blaxel: { ...o, scratchGb: 10, scratchPath: "/scratch" } }, /sandbox's scratch disk can only be chosen when it is made/],
      [{ ...made.spec, blaxel: { ...o, network: { ...o.network, allowedDomains: ["api.example.com"] } } }, /sandbox's network can only be chosen when it is made/],
      [{ ...made.spec, diskGb: 40 }, /volume can grow but never shrink: it has 50 GB/],
      [{ ...made.spec, diskGb: 60.5 }, /volume can grow but never shrink/],
    ];
    for (const [next, why] of changes) await expect(hosts.update(made.id, next)).rejects.toThrow(why);
    expect(blaxel.calls.filter((c) => /^(update|grow) /.test(c))).toEqual([]);
  });

  it("changes a sandbox's external id and how long its record is kept, but never takes the external id away", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null, { ...SANDBOX, blaxel: { ...SANDBOX.blaxel!, externalId: "run-1" } });
    const o = made.spec.blaxel!;
    const changed = await hosts.update(made.id, { ...made.spec, blaxel: { ...o, externalId: "run-2", terminatedRetention: "1d" } });
    expect(changed.spec.blaxel).toMatchObject({ externalId: "run-2", terminatedRetention: "1d" });
    const updates = blaxel.calls.filter((c) => c.startsWith("update")).length;
    await expect(hosts.update(made.id, { ...changed.spec, blaxel: { ...changed.spec.blaxel!, externalId: null } }))
      .rejects.toThrow("Blaxel keeps a sandbox's external id once it has one. Give it another instead of run-2");
    expect(blaxel.calls.filter((c) => c.startsWith("update")).length).toBe(updates);
  });

  it("keeps the region Blaxel picked for a sandbox made in the closest one, on the row and in its spec", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { store, hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null, { ...SANDBOX, region: "auto" });
    expect(made).toMatchObject({ region: "us-was-1", spec: { region: "us-was-1" } });
    expect(store.get(made.id)).toMatchObject({ region: "us-was-1", spec: { region: "us-was-1", blaxel: { ports: [{ target: 3000, protocol: "HTTP" }] } } });
    const vm = await hosts.add("gcp", null);
    expect(vm.region).toBe("us-central1");
  });

  const SECRETS: CloudHostSpec = { ...SANDBOX, blaxel: BlaxelSandboxOptionsSchema.parse({ ...SANDBOX.blaxel, network: {
    allowedDomains: ["api.example.com"], routing: [{ destinations: ["api.example.com"], headers: { Authorization: "Bearer {{SECRET:key-one}}" }, secrets: [{ name: "key-one", value: "pr0xy-v4lue" }] }],
  } }) };

  it("hands a proxy secret's value to Blaxel and writes down only its name and where it goes", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { store, hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null, SECRETS);
    expect([...blaxel.machines.values()][0]!.spec.blaxel!.network.routing[0]!.secrets).toEqual([{ name: "key-one", value: "pr0xy-v4lue" }]);
    expect(made.spec.blaxel!.network.routing).toEqual([{ destinations: ["api.example.com"], headers: { Authorization: "Bearer {{SECRET:key-one}}" }, body: {}, secrets: [{ name: "key-one" }] }]);
    expect(made.spec.blaxel!.network.allowedDomains).toEqual(["api.example.com"]);
    expect(JSON.stringify(store.get(made.id))).not.toContain("pr0xy");
  });

  it("changes nothing but the volume on a sandbox with proxy secrets, and says why", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { store, hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null, SECRETS);
    await expect(hosts.update(made.id, { ...made.spec, size: "16384" })).rejects.toThrow(/proxy secrets, and Realm does not keep their values/);
    await expect(hosts.update(made.id, { ...made.spec, blaxel: { ...made.spec.blaxel!, displayName: "Other" } })).rejects.toThrow(/Make a new sandbox to change it/);
    expect(blaxel.calls.filter((c) => /^(update|grow) /.test(c))).toEqual([]);
    expect((await hosts.update(made.id, { ...made.spec, diskGb: 60 })).spec.diskGb).toBe(60);
    expect(blaxel.calls.filter((c) => /^(update|grow) /.test(c))).toEqual([`grow ${made.providerRef} 60`]);
    expect(store.get(made.id)!.spec.blaxel!.network.routing[0]!.secrets).toEqual([{ name: "key-one" }]);
  });

  it("changes a sandbox with a network but no proxy secrets, its network kept as it was made", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { hosts } = setup(undefined, blaxel);
    const network = { vpc: "vpc-a", allowedDomains: ["*.example.com"], firewall: ["proxy"] };
    const made = await hosts.add("blaxel", null, { ...SANDBOX, blaxel: BlaxelSandboxOptionsSchema.parse({ ...SANDBOX.blaxel, network }) });
    const changed = await hosts.update(made.id, { ...made.spec, size: "16384" });
    expect(blaxel.calls.filter((c) => /^(update|grow) /.test(c))).toEqual([`update ${made.providerRef}`]);
    expect(changed.spec.blaxel!.network).toEqual(made.spec.blaxel!.network);
  });

  it("grows a sandbox's volume first, then sends the rest in one change, and keeps both", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null, SANDBOX);
    const changed = await hosts.update(made.id, { ...made.spec, diskGb: 80, size: "16384", blaxel: { ...made.spec.blaxel!, image: "blaxel/node:latest" } });
    expect(blaxel.calls.filter((c) => /^(update|grow) /.test(c))).toEqual([`grow ${made.providerRef} 80`, `update ${made.providerRef}`]);
    expect(changed.spec).toMatchObject({ diskGb: 80, size: "16384", blaxel: { image: "blaxel/node:latest" } });
  });

  it("grows only the volume when nothing else changed, with no change sent to the sandbox", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null, SANDBOX);
    expect((await hosts.update(made.id, { ...made.spec, diskGb: 60 })).spec.diskGb).toBe(60);
    expect(blaxel.calls.filter((c) => /^(update|grow) /.test(c))).toEqual([`grow ${made.providerRef} 60`]);
  });

  it("keeps the grown volume on the row when the rest is refused, and says what changed and what did not", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null, SANDBOX);
    blaxel.trouble = { update: "fails" };
    const next = { ...made.spec, diskGb: 80, size: "16384", blaxel: { ...made.spec.blaxel!, maxAge: "7d" } };
    await expect(hosts.update(made.id, next)).rejects.toThrow("Its volume grew to 80 GB. Its memory and expiry did not change. blaxel refused the change");
    expect(hosts.get(made.id)!.spec).toMatchObject({ diskGb: 80, size: SANDBOX.size, blaxel: { maxAge: null } });
  });

  it("changes nothing, and says so, when the volume will not grow", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null, SANDBOX);
    blaxel.growDisk = async () => { throw new CtlError("CLOUD_PROVIDER_FAILED", "Blaxel refused PUT /volumes/x: 500"); };
    await expect(hosts.update(made.id, { ...made.spec, diskGb: 80, size: "16384" }))
      .rejects.toMatchObject({ code: "CLOUD_PROVIDER_FAILED", message: "Its volume and memory did not change. Blaxel refused PUT /volumes/x: 500" });
    expect(hosts.get(made.id)!.spec).toMatchObject({ diskGb: 50, size: SANDBOX.size });
    expect(blaxel.calls.filter((c) => c.startsWith("update"))).toEqual([]);
  });

  it("changes a sandbox's variables, and keeps their names on the row and never a value", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null, SANDBOX);
    const envs = [{ name: "TOKEN", secret: true }, { name: "NEW", value: "v4lue", secret: false }];
    const changed = await hosts.update(made.id, { ...made.spec, blaxel: { ...made.spec.blaxel!, envs } });
    expect(blaxel.machines.get(made.providerRef!)!.spec.blaxel!.envs).toEqual([{ name: "TOKEN", secret: true }, { name: "NEW", value: "v4lue", secret: false }]);
    expect(changed.spec.blaxel!.envs).toEqual([{ name: "TOKEN", secret: true }, { name: "NEW", secret: false }]);
    expect(JSON.stringify(hosts.get(made.id))).not.toContain("v4lue");
  });

  it("refuses a variable with no value to keep, one made secret or not without a new value, and any change to Realm's logging variable", async () => {
    const blaxel = new FakeCloudProvider("blaxel");
    const { hosts } = setup(undefined, blaxel);
    const made = await hosts.add("blaxel", null, SANDBOX);
    const withEnvs = (envs: { name: string; value?: string; secret: boolean }[]) => ({ ...made.spec, blaxel: { ...made.spec.blaxel!, envs } });
    await expect(hosts.update(made.id, withEnvs([{ name: "OTHER", secret: false }]))).rejects.toThrow("OTHER needs a value");
    await expect(hosts.update(made.id, withEnvs([{ name: "TOKEN", secret: false }]))).rejects.toThrow("Give TOKEN a new value to change whether it is secret");
    for (const name of ["SANDBOX_DISABLE_PROCESS_LOGGING", "sandbox_disable_process_logging", "Sandbox_Disable_Process_Logging"]) {
      await expect(hosts.update(made.id, withEnvs([{ name, value: "false", secret: false }]))).rejects.toThrow(/Realm sets SANDBOX_DISABLE_PROCESS_LOGGING itself/);
      await expect(hosts.update(made.id, withEnvs([{ name, secret: false }]))).rejects.toThrow(/Realm sets SANDBOX_DISABLE_PROCESS_LOGGING itself/);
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

  it("changes a VM's machine type and keeps the rest of what it was made with", async () => {
    const { gcp, hosts } = setup();
    const made = await hosts.add("gcp", null);
    const changed = await hosts.update(made.id, { ...made.spec, size: "e2-small", idleStopMinutes: 15 });
    expect(gcp.calls.at(-1)).toBe(`update ${made.providerRef}`);
    expect(changed.spec).toEqual({ ...made.spec, size: "e2-small" });
    expect(gcp.machines.get(made.providerRef!)!.spec.size).toBe("e2-small");
  });

  describe("after a machine type change fails part way", () => {
    const REF = "projects/realm-hosts/zones/us-central1-a/instances/realm-h1";
    const fail = (verb: string) => new CtlError("CLOUD_PROVIDER_FAILED", `ERROR: (gcloud.compute.instances.${verb}) Could not fetch resource`);

    /** A running e2-standard-4 VM behind gcloud: `set-machine-type` changes what `describe` answers,
     *  `stop` and `start` its status, and a verb in `fails` throws instead. After `describeFailsAfter`
     *  answers, `describe` throws too. */
    function vmOn(fails: string[], describeFailsAfter = Infinity) {
      const vm = { name: "realm-h1", status: "RUNNING", machineType: "zones/us-central1-a/machineTypes/e2-standard-4" };
      let described = 0;
      const verbs: string[] = [];
      const run: Gcloud = async (args) => {
        const verb = args[2]!;
        verbs.push(verb);
        if (fails.includes(verb)) throw fail(verb);
        if (verb === "describe") {
          if (++described > describeFailsAfter) throw fail(verb);
          return { ...vm };
        }
        if (verb === "stop") vm.status = "TERMINATED";
        if (verb === "start") vm.status = "RUNNING";
        if (verb === "set-machine-type") vm.machineType = `zones/us-central1-a/machineTypes/${args.at(-1)!.replace("--machine-type=", "")}`;
        return null;
      };
      const store = new CloudHostsStore(openDatabase(join(tempDir("realm-cloud-"), "realm.db")));
      const hosts = new CloudHostService(store, new CloudProviders(cloudDrivers({ gcp: new GcpProvider(run, () => "realm-hosts") })), () => 7);
      store.insert({ id: "h1", spaceId: null, name: "realm-h1", spec: DEFAULT_CLOUD_HOST_SPECS.gcp, account: null, accountId: null });
      store.setCreated("h1", REF, null, null);
      store.setState("h1", "running", 1);
      return { hosts, verbs, change: (size = "e2-standard-8") => hosts.update("h1", { ...DEFAULT_CLOUD_HOST_SPECS.gcp, size }) };
    }

    it("refuses a type the driver does not offer without asking Google anything", async () => {
      const { hosts, verbs, change } = vmOn([]);
      await expect(change("n2-standard-2")).rejects.toMatchObject({ code: "CLOUD_SPEC_FIXED", message: expect.stringContaining("not n2-standard-2") });
      expect(verbs).toEqual([]);
      expect(hosts.get("h1")).toMatchObject({ spec: { size: "e2-standard-4" }, lastState: "running" });
    });

    it("keeps the new type Google reports when the start after it fails, and passes the start's error on", async () => {
      const { hosts, change } = vmOn(["start"]);
      await expect(change()).rejects.toThrow("gcloud.compute.instances.start");
      expect(hosts.get("h1")).toMatchObject({ spec: { size: "e2-standard-8" }, lastState: "paused" });
    });

    it("keeps the old type Google reports when it refuses the new one", async () => {
      const { hosts, change } = vmOn(["set-machine-type"]);
      await expect(change()).rejects.toThrow("gcloud.compute.instances.set-machine-type");
      expect(hosts.get("h1")).toMatchObject({ spec: { size: "e2-standard-4" }, lastState: "running" });
    });

    it("keeps the type Google reports when the stop fails", async () => {
      const { hosts, change } = vmOn(["stop"]);
      await expect(change()).rejects.toThrow("gcloud.compute.instances.stop");
      expect(hosts.get("h1")).toMatchObject({ spec: { size: "e2-standard-4" }, lastState: "running" });
    });

    it("leaves the row as it was when Google cannot be asked afterwards, and passes the first error on", async () => {
      const { hosts, change } = vmOn(["start"], 1);
      const before = hosts.get("h1")!;
      await expect(change()).rejects.toThrow("gcloud.compute.instances.start");
      expect(hosts.get("h1")).toMatchObject({ spec: before.spec, lastState: "running" });
    });
  });

  it("refuses to change a VM's region, disk or spot, and asks the provider nothing", async () => {
    const { gcp, hosts } = setup();
    const made = await hosts.add("gcp", null);
    const changes: [CloudHostSpec, string][] = [
      [{ ...made.spec, size: "e2-small", region: "europe-west1" }, "region"],
      [{ ...made.spec, diskGb: 200 }, "disk"],
      [{ ...made.spec, spot: true }, "spot"],
    ];
    for (const [next, what] of changes) {
      await expect(hosts.update(made.id, next)).rejects.toThrow(new RegExp(`machine's ${what} can only be chosen when it is made`));
    }
    await expect(hosts.update(made.id, { ...DEFAULT_CLOUD_HOST_SPECS.blaxel })).rejects.toThrow(/blaxel shape cannot change a gcp machine/);
    expect(gcp.calls.filter((c) => c.startsWith("update"))).toEqual([]);
  });

  it("refuses to change a machine whose provider cannot change it", async () => {
    const gcp = new FakeCloudProvider("gcp");
    Object.assign(gcp, { update: undefined });
    const { hosts } = setup(gcp);
    const made = await hosts.add("gcp", null);
    await expect(hosts.update(made.id, { ...made.spec, size: "e2-standard-8" })).rejects.toThrow(/gcp machine cannot be changed/);
  });
});
