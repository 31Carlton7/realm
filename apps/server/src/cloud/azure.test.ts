import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_CLOUD_HOST_SPECS, type CloudHostSpec } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { cloudDrivers } from "../computers/drivers";
import { providerVerdict } from "../computers/host-key";
import { CtlError } from "../ctl/errors";
import { openDatabase } from "../db/database";
import { CloudHostsStore } from "../store/cloud-hosts";
import { SettingsStore } from "../store/settings";
import { AwsProvider } from "./aws";
import { AZURE_NOT_BUILT, AzureProvider, START_GRACE_MS, azIn, withoutSecrets, type Az, type AzureRows } from "./azure";
import { BlaxelProvider } from "./blaxel";
import { GcpProvider } from "./gcp";
import { CloudHostService } from "./hosts";
import { CloudProviders } from "./provider";
import { DisconnectedAccounts } from "./disconnected";
import { AZURE_SUBSCRIPTION_KEY, CloudService } from "./service";

const SUBSCRIPTION = "00000000-0000-0000-0000-00000000000a";
const DISABLED = "00000000-0000-0000-0000-00000000000b";
const SUBSCRIPTIONS = [
  { id: SUBSCRIPTION, name: "Pay-As-You-Go", state: "Enabled", isDefault: true },
  { id: DISABLED, name: "Old trial", state: "Disabled", isDefault: false },
];
const SKU = { name: "Standard_D4ps_v6", family: "standardDPSv6Family", locations: ["eastus"], capabilities: [{ name: "vCPUs", value: "4" }], restrictions: [] };

type Answers = {
  signedIn?: boolean; registered?: Record<string, string>; sku?: object | null;
  cores?: { used: number; limit: number }; family?: { used: number; limit: number };
  /** Answers every call the reads above do not, for the machine calls. */
  more?: (args: string[]) => unknown;
};

/** Every argv any fake az was asked, across the whole file. */
const everyArgv: string[][] = [];

/** A recorded az: answers the reads Realm makes and throws on anything else. */
function fakeAz(answers: Answers = {}) {
  const calls: string[][] = [];
  const run: Az = async (args) => {
    calls.push(args);
    everyArgv.push(args);
    const said = args.join(" ");
    if (said.startsWith("account show")) {
      if (answers.signedIn === false) throw new CtlError("CLOUD_SIGNED_OUT", "Not signed in to Azure. Run az login. (Please run 'az login' to setup account.)");
      return { id: SUBSCRIPTION, user: { name: "you@example.com", type: "user" } };
    }
    if (said.startsWith("account list")) return SUBSCRIPTIONS;
    if (said.startsWith("provider show")) {
      const ns = args[args.indexOf("--namespace") + 1]!;
      return { namespace: ns, registrationState: answers.registered?.[ns] ?? "Registered" };
    }
    if (said.startsWith("vm list-skus")) return answers.sku === null ? [] : [answers.sku ?? SKU];
    if (said.startsWith("vm list-usage")) {
      const cores = answers.cores ?? { used: 0, limit: 10 };
      const family = answers.family ?? { used: 0, limit: 10 };
      return [
        { name: { value: "cores", localizedValue: "Total Regional vCPUs" }, currentValue: cores.used, limit: cores.limit },
        { name: { value: "standardDPSv6Family", localizedValue: "Standard DPSv6 Family vCPUs" }, currentValue: String(family.used), limit: String(family.limit) },
      ];
    }
    if (answers.more) return answers.more(args);
    throw new Error(`unexpected az ${said}`);
  };
  return { run, calls };
}

const KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5COMPUTERKEY realm-computer";
const REF = `/subscriptions/${SUBSCRIPTION}/resourceGroups/realm-x/providers/Microsoft.Compute/virtualMachines/realm-x`;
const notFound = (what: string) => new CtlError("CLOUD_PROVIDER_FAILED", what === "group"
  ? "(ResourceGroupNotFound) Resource group 'realm-x' could not be found."
  : "(ResourceNotFound) The Resource 'Microsoft.Compute/virtualMachines/realm-x' under resource group 'realm-x' was not found.");

/** The steps of a create, in the order Azure is asked for them, by the start of their argv. */
const STEPS = ["group create", "network vnet create", "network nsg create", "network nsg rule create", "network public-ip create", "network nic create", "vm create", "disk update"];
const stepOf = (args: string[]) => STEPS.find((s) => args.join(" ").startsWith(`${s} `));

type World = { failAt?: string; power?: string; groupTags?: Record<string, string>; reply?: (args: string[]) => unknown };

/** An Azure that keeps what a create made, so a later read finds it. `failAt` throws at that step
 *  with nothing of it made. */
function world(w: World = {}) {
  const made = new Set<string>();
  const more = (args: string[]) => {
    const said = args.join(" ");
    const step = stepOf(args);
    if (step) {
      if (step === w.failAt) throw new CtlError("CLOUD_PROVIDER_FAILED", `(OperationNotAllowed) ${step} refused`);
      made.add(step);
      return { id: "made" };
    }
    if (said.startsWith("group show")) {
      if (!made.has("group create")) throw notFound("group");
      return { name: "realm-x", tags: w.groupTags ?? { "made-by": "realm", "realm-host": "realm-x" } };
    }
    if (said.startsWith("vm get-instance-view")) {
      if (!made.has("vm create")) throw notFound("vm");
      return { instanceView: { statuses: [{ code: "ProvisioningState/succeeded" }, { code: `PowerState/${w.power ?? "running"}` }] } };
    }
    if (w.reply) return w.reply(args);
    throw new Error(`unexpected az ${said}`);
  };
  return { made, more };
}

function machine(w: World = {}) {
  const azure = world(w);
  return { ...provider({ more: azure.more }), made: azure.made };
}

const spec: CloudHostSpec = { ...DEFAULT_CLOUD_HOST_SPECS.azure };

function provider(answers: Answers = {}, chosen: string | null = SUBSCRIPTION) {
  const az = fakeAz(answers);
  return { ...az, p: new AzureProvider(az.run, () => chosen) };
}

function setup(answers: Answers = {}) {
  const az = fakeAz(answers);
  const db = openDatabase(join(tempDir("realm-azure-"), "realm.db"));
  const settings = new SettingsStore(db);
  const nothing = async () => { throw new Error("unexpected cli"); };
  const gcp = new GcpProvider(nothing, () => null);
  const ec2 = new AwsProvider(nothing);
  const blaxel = new BlaxelProvider(async () => ({ workspace: "ws-one", token: "tok" }), (async () => new Response("{}")) as typeof fetch);
  const azure = new AzureProvider(az.run, () => settings.get(AZURE_SUBSCRIPTION_KEY) as string | null);
  const store = new CloudHostsStore(db);
  const hosts = new CloudHostService(store, new CloudProviders(cloudDrivers({ gcp, aws: ec2, blaxel, azure })));
  const cloud = new CloudService({
    gcloud: nothing, aws: nothing, az: az.run, settings, gcp, ec2, blaxel, blaxelWorkspace: () => null,
    disconnected: new DisconnectedAccounts(settings), hosts,
  });
  return { cloud, settings, store, hosts, calls: az.calls };
}

afterEach(() => { vi.unstubAllEnvs(); });

describe("Azure behind REALM_AZURE_HOSTS", () => {
  it("is not a kind Add offers, and az is never run, without the switch", async () => {
    const { cloud, hosts, calls } = setup();
    expect(cloud.drivers().map((d) => d.id)).not.toContain("azure");
    // The registry's own switch, which Made by Realm and Add's RPC read besides the Add list.
    expect(hosts.providers.offers("azure")).toBe(false);
    expect(hosts.providers.offered().map((d) => d.id)).not.toContain("azure");
    expect((await cloud.status()).azure).toBeNull();
    expect(calls).toEqual([]);
  });

  it("is offered with the switch on", () => {
    vi.stubEnv("REALM_AZURE_HOSTS", "1");
    const { cloud, hosts } = setup();
    expect(cloud.drivers().map((d) => d.id)).toContain("azure");
    expect(hosts.providers.offers("azure")).toBe(true);
  });

  it("refuses every Azure call over RPC without the switch, before asking az", async () => {
    const { cloud, settings, calls } = setup();
    await expect(cloud.chooseAzure(SUBSCRIPTION)).rejects.toMatchObject({ code: "CLOUD_PROVIDER_UNAVAILABLE" });
    await expect(cloud.add("azure", null)).rejects.toMatchObject({ code: "CLOUD_PROVIDER_UNAVAILABLE" });
    await expect(cloud.disconnect("azure")).rejects.toMatchObject({ code: "CLOUD_PROVIDER_UNAVAILABLE" });
    await expect(cloud.addAccount({ provider: "azure", method: "browser" })).rejects.toMatchObject({ code: "CLOUD_PROVIDER_UNAVAILABLE" });
    expect(settings.get(AZURE_SUBSCRIPTION_KEY)).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe("Azure sign-in and subscription", () => {
  it("says to run az login when az is signed out", async () => {
    vi.stubEnv("REALM_AZURE_HOSTS", "1");
    await expect(provider({ signedIn: false }).p.connect()).rejects.toMatchObject({ code: "CLOUD_SIGNED_OUT", message: expect.stringMatching(/Run az login/) });
    expect((await setup({ signedIn: false }).cloud.status()).azure).toMatchObject({ account: null, problem: expect.stringMatching(/Run az login/) });
  });

  it("lists only enabled subscriptions, and keeps the one chosen", async () => {
    vi.stubEnv("REALM_AZURE_HOSTS", "1");
    const { cloud, settings } = setup();
    expect((await cloud.status()).azure).toMatchObject({ account: "you@example.com", subscriptions: [{ id: SUBSCRIPTION, name: "Pay-As-You-Go" }], subscription: null });
    expect((await cloud.chooseAzure(SUBSCRIPTION)).azure?.subscription).toBe(SUBSCRIPTION);
    expect(settings.get(AZURE_SUBSCRIPTION_KEY)).toBe(SUBSCRIPTION);
  });

  it("refuses a subscription the sign-in does not list as enabled", async () => {
    vi.stubEnv("REALM_AZURE_HOSTS", "1");
    const { cloud, settings } = setup();
    await expect(cloud.chooseAzure(DISABLED)).rejects.toMatchObject({ code: "CLOUD_ACCOUNT_UNKNOWN" });
    await expect(cloud.chooseAzure("someone-elses")).rejects.toMatchObject({ code: "CLOUD_ACCOUNT_UNKNOWN" });
    expect(settings.get(AZURE_SUBSCRIPTION_KEY)).toBeNull();
  });

  it("connects only on a chosen subscription that is still enabled", async () => {
    await expect(provider({}, null).p.connect()).rejects.toMatchObject({ code: "CLOUD_NO_PROJECT", message: expect.stringMatching(/Choose the Azure subscription/) });
    await expect(provider({}, DISABLED).p.connect()).rejects.toMatchObject({ code: "CLOUD_NO_PROJECT" });
    expect(await provider().p.connect()).toEqual({ provider: "azure", label: SUBSCRIPTION, regions: ["eastus"] });
  });
});

describe("Azure checks before Add", () => {
  it("names the chosen subscription on every call made on it", async () => {
    const { p, calls } = provider();
    await p.check(spec);
    const onSubscription = calls.filter((a) => a[0] !== "account");
    expect(onSubscription.map((a) => a.slice(0, 2).join(" "))).toEqual(["provider show", "provider show", "vm list-skus", "vm list-usage"]);
    for (const args of onSubscription) expect(args.slice(args.indexOf("--subscription"), args.indexOf("--subscription") + 2)).toEqual(["--subscription", SUBSCRIPTION]);
  });

  it("says who can turn on a resource provider that is not registered, and never registers it", async () => {
    const { p, calls } = provider({ registered: { "Microsoft.Network": "NotRegistered" } });
    await expect(p.check(spec)).rejects.toMatchObject({
      code: "CLOUD_AZURE_NOT_REGISTERED", message: expect.stringMatching(/has not turned on Microsoft\.Network.*Contributor or Owner/),
    });
    expect(calls.map((a) => a.join(" ")).filter((a) => !a.startsWith("account"))).toEqual([
      `provider show --namespace Microsoft.Compute --subscription ${SUBSCRIPTION}`, `provider show --namespace Microsoft.Network --subscription ${SUBSCRIPTION}`,
    ]);
  });

  it("refuses a size the region does not offer this subscription", async () => {
    await expect(provider({ sku: null }).p.check(spec)).rejects.toMatchObject({ code: "CLOUD_SPEC_MISMATCH" });
    await expect(provider({ sku: { ...SKU, restrictions: [{ type: "Location", reasonCode: "NotAvailableForSubscription" }] } }).p.check(spec))
      .rejects.toMatchObject({ code: "CLOUD_SPEC_MISMATCH" });
  });

  it("refuses when either quota tier is short, before anything is made", async () => {
    const family = provider({ family: { used: 8, limit: 10 } });
    await expect(family.p.create("realm-x", spec, { sshPublicKey: KEY })).rejects.toMatchObject({
      code: "CLOUD_AZURE_QUOTA", message: expect.stringMatching(/can run 2 more Standard DPSv6 Family vCPUs in eastus; Standard_D4ps_v6 needs 4/),
    });
    const total = provider({ cores: { used: 7, limit: 10 } });
    await expect(total.p.create("realm-x", spec, { sshPublicKey: KEY })).rejects.toMatchObject({ code: "CLOUD_AZURE_QUOTA", message: expect.stringMatching(/3 more vCPUs/) });
    for (const args of [...family.calls, ...total.calls]) expect(args.slice(0, 2)).not.toEqual(["vm", "create"]);
  });
});

describe("Azure create", () => {
  const creates = (calls: string[][]) => calls.filter((a) => stepOf(a) !== undefined);

  it("asks Azure for each piece in order, after the checks, on the chosen subscription", async () => {
    const { p, calls } = machine();
    expect(await p.create("realm-x", spec, { sshPublicKey: KEY })).toEqual({ providerRef: REF, endpoint: null });
    expect(creates(calls).map(stepOf)).toEqual(STEPS);
    const firstCreate = calls.findIndex((a) => stepOf(a) !== undefined);
    expect(calls.slice(0, firstCreate).map((a) => a.slice(0, 2).join(" "))).toContain("vm list-usage");
    for (const args of creates(calls)) expect(args.slice(args.indexOf("--subscription"), args.indexOf("--subscription") + 2)).toEqual(["--subscription", SUBSCRIPTION]);
  });

  it("puts the computer's key in the VM's SSH login, for the realm user, and in no custom data", async () => {
    const { p, calls } = machine();
    await p.create("realm-x", spec, { sshPublicKey: `${KEY}\n` });
    const vm = calls.find((a) => stepOf(a) === "vm create")!;
    const value = (flag: string) => vm[vm.indexOf(flag) + 1];
    expect(value("--ssh-key-values")).toBe(KEY);
    expect(value("--authentication-type")).toBe("ssh");
    expect(value("--admin-username")).toBe("realm");
    for (const args of calls) {
      expect(args).not.toContain("--custom-data");
      expect(args).not.toContain("--user-data");
      if (args !== vm) expect(args.join(" ")).not.toContain("COMPUTERKEY");
    }
  });

  it("refuses without a key, or with one that is not one line, before asking Azure anything", async () => {
    const none = machine();
    await expect(none.p.create("realm-x", spec)).rejects.toThrow(/SSH key/);
    const twoLines = machine();
    await expect(twoLines.p.create("realm-x", spec, { sshPublicKey: `${KEY}\nssh-ed25519 AAAAOTHER` })).rejects.toThrow(/not one line/);
    expect([...none.calls, ...twoLines.calls]).toEqual([]);
  });

  it.each(STEPS.filter((s) => s !== "network nsg rule create"))("tags what %s makes as Realm's", async (step) => {
    const { p, calls } = machine();
    await p.create("realm-x", spec, { sshPublicKey: KEY });
    const args = calls.find((a) => stepOf(a) === step)!;
    if (step === "disk update") expect(args.slice(args.indexOf("--set"), args.indexOf("--set") + 2)).toEqual(["--set", "tags.made-by=realm"]);
    else expect(args.slice(args.indexOf("--tags") + 1)).toContain("made-by=realm");
  });

  it("opens only TCP 22 inbound", async () => {
    const { p, calls } = machine();
    await p.create("realm-x", spec, { sshPublicKey: KEY });
    const rules = calls.filter((a) => stepOf(a) === "network nsg rule create");
    expect(rules).toHaveLength(1);
    const rule = rules[0]!;
    const value = (flag: string) => rule[rule.indexOf(flag) + 1];
    expect([value("--direction"), value("--access"), value("--protocol"), value("--destination-port-ranges")]).toEqual(["Inbound", "Allow", "Tcp", "22"]);
  });

  it("deletes the OS disk and NIC with the VM", async () => {
    const { p, calls } = machine();
    await p.create("realm-x", spec, { sshPublicKey: KEY });
    const vm = calls.find((a) => stepOf(a) === "vm create")!;
    expect(vm[vm.indexOf("--os-disk-delete-option") + 1]).toBe("Delete");
    expect(vm[vm.indexOf("--nic-delete-option") + 1]).toBe("Delete");
  });

  it("makes a spot machine that deallocates on eviction, and an on-demand one with no spot flags", async () => {
    const spot = machine();
    await spot.p.create("realm-x", { ...spec, spot: true }, { sshPublicKey: KEY });
    const vm = spot.calls.find((a) => stepOf(a) === "vm create")!.join(" ");
    expect(vm).toContain("--priority Spot --eviction-policy Deallocate --max-price -1");
    const onDemand = machine();
    await onDemand.p.create("realm-x", spec, { sshPublicKey: KEY });
    expect(onDemand.calls.find((a) => stepOf(a) === "vm create")).not.toContain("--priority");
  });

  it("picks Debian for the size's architecture", async () => {
    const image = async (size: string) => {
      const { p, calls } = provider({ sku: { ...SKU, name: size }, more: world().more });
      await p.create("realm-x", { ...spec, size }, { sshPublicKey: KEY });
      const vm = calls.find((a) => stepOf(a) === "vm create");
      return vm?.[vm.indexOf("--image") + 1];
    };
    expect(await image("Standard_D4ps_v6")).toBe("Debian:debian-12:12-arm64:latest");
    expect(await image("Standard_B2pls_v2")).toBe("Debian:debian-12:12-arm64:latest");
    expect(await image("Standard_D4s_v5")).toBe("Debian:debian-12:12-gen2:latest");
  });

  it.each(STEPS.slice(1))("keeps a ref to find when %s fails", async (failAt) => {
    const { p } = machine({ failAt });
    await expect(p.create("realm-x", spec, { sshPublicKey: KEY })).rejects.toThrow(/refused/);
    const vmMade = STEPS.indexOf(failAt) > STEPS.indexOf("vm create");
    expect(await p.findByName("realm-x")).toEqual({ providerRef: REF, endpoint: null, state: vmMade ? "running" : "failed" });
  });

  it("keeps the row and its ref when a create fails part way through Add", async () => {
    vi.stubEnv("REALM_AZURE_HOSTS", "1");
    const azure = world({ failAt: "network nic create" });
    const db = openDatabase(join(tempDir("realm-azure-"), "realm.db"));
    const settings = new SettingsStore(db);
    settings.set(AZURE_SUBSCRIPTION_KEY, SUBSCRIPTION);
    const az = fakeAz({ more: azure.more });
    const nothing = async () => { throw new Error("unexpected cli"); };
    const store = new CloudHostsStore(db);
    const hosts = new CloudHostService(store, new CloudProviders(cloudDrivers({
      gcp: new GcpProvider(nothing, () => null), aws: new AwsProvider(nothing),
      blaxel: new BlaxelProvider(async () => ({ workspace: "ws-one", token: "tok" }), (async () => new Response("{}")) as typeof fetch),
      azure: new AzureProvider(az.run, () => settings.get(AZURE_SUBSCRIPTION_KEY) as string | null),
    })), undefined, undefined, { key: async () => KEY, made: () => {} });
    await expect(hosts.add("azure", null, spec)).rejects.toThrow();
    const [row] = store.list();
    expect(row?.providerRef).toMatch(/^\/subscriptions\/0{8}-0{4}-0{4}-0{4}-0{11}a\/resourceGroups\/realm-[a-z0-9]+\/providers\/Microsoft\.Compute\/virtualMachines\/realm-[a-z0-9]+$/);
    expect(row?.lastState).toBe("failed");
  });

  it("finds nothing when Azure has no group of that name, and leaves a group without Realm's tag alone", async () => {
    expect(await machine().p.findByName("realm-x")).toBeNull();
    const theirs = machine({ groupTags: { owner: "someone" } });
    await theirs.p.create("realm-x", spec, { sshPublicKey: KEY });
    await expect(theirs.p.findByName("realm-x")).rejects.toThrow(/does not carry Realm's made-by tag/);
  });
});

describe("Azure state", () => {
  it.each([
    ["running", "running"], ["starting", "starting"], ["stopping", "pausing"], ["stopped", "pausing"],
    ["deallocating", "pausing"], ["deallocated", "paused"], ["something-new", "unknown"],
  ])("shows PowerState/%s as %s", async (power, shown) => {
    const { p } = machine({ power });
    await p.create("realm-x", spec, { sshPublicKey: KEY });
    expect(await p.state(REF)).toBe(shown);
  });

  it("is null only when Azure has neither the VM nor its group", async () => {
    expect(await machine().p.state(REF)).toBeNull();
    const half = machine({ failAt: "vm create" });
    await half.p.create("realm-x", spec, { sshPublicKey: KEY }).catch(() => {});
    expect(await half.p.state(REF)).toBe("failed");
  });

  it("throws when Azure cannot be asked", async () => {
    const signedOut = provider({ more: () => { throw new CtlError("CLOUD_SIGNED_OUT", "Not signed in to Azure. Run az login."); } });
    await expect(signedOut.p.state(REF)).rejects.toMatchObject({ code: "CLOUD_SIGNED_OUT" });
    const offline = provider({ more: () => { throw new CtlError("CLOUD_PROVIDER_FAILED", "HTTPSConnectionPool(host='management.azure.com', port=443): Max retries exceeded"); } });
    await expect(offline.p.state(REF)).rejects.toThrow(/Max retries/);
    const vmUnreadable = provider({
      more: (args) => {
        if (args[0] === "group") return { tags: { "made-by": "realm" } };
        throw new CtlError("CLOUD_PROVIDER_FAILED", "(AuthorizationFailed) The client does not have authorization to perform action 'Microsoft.Compute/virtualMachines/read'");
      },
    });
    await expect(vmUnreadable.p.state(REF)).rejects.toThrow(/AuthorizationFailed/);
  });

  it("keeps a row whose group is still there when Remove cannot delete it", async () => {
    vi.stubEnv("REALM_AZURE_HOSTS", "1");
    const { store, hosts, settings } = setup();
    settings.set(AZURE_SUBSCRIPTION_KEY, SUBSCRIPTION);
    store.insert({ id: "h1", spaceId: null, name: "realm-x", spec });
    store.setCreated("h1", REF, null, null);
    await expect(hosts.remove("h1")).rejects.toMatchObject({ code: "CLOUD_REMOVE_UNFINISHED" });
    expect(store.get("h1")).not.toBeNull();
  });

  it("still refuses to remove, and says only that", async () => {
    const { p, calls } = provider();
    await expect(p.destroy(REF)).rejects.toMatchObject({ code: "CLOUD_AZURE_NOT_BUILT", message: AZURE_NOT_BUILT });
    expect(AZURE_NOT_BUILT).toBe("Realm cannot remove Azure machines yet.");
    expect(calls).toEqual([]);
  });
});

/** An Azure VM whose power state a test sets, answering start and deallocate as `o` says, on a row `h1`. */
function powered(o: { power?: string; deallocate?: () => Promise<unknown>; start?: () => Promise<unknown> } = {}) {
  const vm = { power: o.power ?? "stopped" };
  const deallocates: string[][] = [];
  const starts: string[][] = [];
  const az = fakeAz({
    more: async (args) => {
      if (args[0] === "group" && args[1] === "show") return { tags: { "made-by": "realm" } };
      if (args[0] === "vm" && args[1] === "get-instance-view") return { instanceView: { statuses: [{ code: `PowerState/${vm.power}` }] } };
      if (args[0] === "vm" && args[1] === "deallocate") { deallocates.push(args); return o.deallocate ? o.deallocate() : null; }
      if (args[0] === "vm" && args[1] === "start") { starts.push(args); return o.start ? o.start() : null; }
      throw new Error(`unexpected az ${args.join(" ")}`);
    },
  });
  const logged: [string, string][] = [];
  const row: { id: string } | null = { id: "h1" };
  const rows: AzureRows & { row: { id: string } | null } = {
    row,
    rowOf(ref) { return ref === REF ? this.row : null; },
    log: (hostId, line) => { logged.push([hostId, line]); },
  };
  let now = 1_000_000;
  const clock = { advance: (ms: number) => { now += ms; } };
  const p = new AzureProvider(az.run, () => SUBSCRIPTION, rows, () => now);
  return { p, vm, rows, logged, deallocates, starts, calls: az.calls, clock };
}

const IN_GROUP = ["--resource-group", "realm-x", "--name", "realm-x", "--subscription", SUBSCRIPTION];
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("Azure stop and start", () => {
  it("stops by deallocating, never by vm stop, on the machine's own subscription", async () => {
    const { p, calls } = powered({ power: "running" });
    await p.pause(REF);
    expect(calls).toEqual([["vm", "deallocate", ...IN_GROUP]]);
    expect(everyArgv.some((a) => a[0] === "vm" && a[1] === "stop")).toBe(false);
  });

  it("starts on the machine's own subscription", async () => {
    const { p, calls } = powered({ power: "deallocated" });
    await p.start(REF);
    expect(calls).toEqual([["vm", "start", ...IN_GROUP]]);
  });

  it("passes on Azure's own words when a start is refused", async () => {
    const said = "(ZonalAllocationFailed) Allocation failed. We do not have sufficient capacity for the requested VM size in this zone.";
    const { p } = powered({ power: "deallocated", start: async () => { throw new CtlError("CLOUD_PROVIDER_FAILED", said); } });
    await expect(p.start(REF)).rejects.toMatchObject({ code: "CLOUD_PROVIDER_FAILED", message: said });
  });
});

describe("Azure backstop from this Mac", () => {
  it("deallocates a machine of Realm's that reads stopped, which still bills, and keeps showing it as stopping", async () => {
    const { p, deallocates, logged } = powered();
    expect(await p.state(REF)).toBe("pausing");
    await settle();
    expect(deallocates).toEqual([["vm", "deallocate", ...IN_GROUP]]);
    expect(logged).toEqual([["h1", expect.stringMatching(/stopped, which still bills for compute, so Realm deallocated it/)]]);
  });

  it("deallocates once in a stopped spell, and again in the next one", async () => {
    const { p, vm, deallocates } = powered();
    await p.state(REF);
    await settle();
    await p.state(REF);
    await p.state(REF);
    await settle();
    expect(deallocates).toHaveLength(1);
    vm.power = "deallocated";
    await p.state(REF);
    vm.power = "running";
    await p.state(REF);
    vm.power = "stopped";
    await p.state(REF);
    await settle();
    expect(deallocates).toHaveLength(2);
  });

  it("asks once when two reads see stopped while the first deallocate is still running", async () => {
    let finish = () => {};
    const { p, deallocates } = powered({ deallocate: () => new Promise<void>((r) => { finish = r; }) });
    await Promise.all([p.state(REF), p.state(REF)]);
    await p.state(REF);
    expect(deallocates).toHaveLength(1);
    finish();
    await settle();
    await p.state(REF);
    expect(deallocates).toHaveLength(1);
  });

  it("logs a failed deallocate without failing the read, and tries again on a later read", async () => {
    let fail = true;
    const { p, deallocates, logged } = powered({
      deallocate: async () => { if (fail) throw new CtlError("CLOUD_PROVIDER_FAILED", "(AuthorizationFailed) no deallocate/action"); },
    });
    await expect(p.state(REF)).resolves.toBe("pausing");
    await settle();
    expect(logged).toEqual([["h1", expect.stringMatching(/could not deallocate it: \(AuthorizationFailed\) no deallocate\/action/)]]);
    fail = false;
    await p.state(REF);
    await settle();
    expect(deallocates).toHaveLength(2);
    expect(logged[1]![1]).toMatch(/so Realm deallocated it/);
  });

  it.each(["stopping", "deallocating", "deallocated", "starting", "running", "something-new"])("leaves a machine that reads %s alone", async (power) => {
    const { p, deallocates } = powered({ power });
    await p.state(REF);
    await settle();
    expect(deallocates).toEqual([]);
  });

  it("leaves a machine with no row of Realm's alone", async () => {
    const { p, rows, deallocates } = powered();
    rows.row = null;
    expect(await p.state(REF)).toBe("pausing");
    await settle();
    expect(deallocates).toEqual([]);
  });

  it("never deallocates from a look-up by name", async () => {
    const { p, deallocates } = powered();
    expect((await p.findByName("realm-x"))?.state).toBe("pausing");
    await settle();
    expect(deallocates).toEqual([]);
  });

  it("never undoes a start that still reads stopped, during it or just after", async () => {
    let finish = () => {};
    const { p, deallocates, clock } = powered({ start: () => new Promise<void>((r) => { finish = r; }) });
    const starting = p.start(REF);
    clock.advance(START_GRACE_MS * 2);
    await p.state(REF);
    finish();
    await starting;
    clock.advance(START_GRACE_MS - 1);
    await p.state(REF);
    await settle();
    expect(deallocates).toEqual([]);
    clock.advance(1);
    await p.state(REF);
    await settle();
    expect(deallocates).toHaveLength(1);
  });

  it("does not deallocate again while Stop is deallocating", async () => {
    let finish = () => {};
    const { p, vm, deallocates } = powered({ power: "running", deallocate: () => new Promise<void>((r) => { finish = r; }) });
    const stopping = p.pause(REF);
    vm.power = "stopped";
    await p.state(REF);
    finish();
    await stopping;
    expect(deallocates).toHaveLength(1);
  });

  it("finds the row by ref through Realm's hosts, and none for a row being removed", async () => {
    const { store, hosts } = setup();
    store.insert({ id: "h1", spaceId: null, name: "realm-x", spec });
    store.setCreated("h1", REF, null, null);
    expect(hosts.rowOf(REF)?.id).toBe("h1");
    expect(hosts.rowOf(REF.replace("realm-x", "realm-y"))).toBeNull();
    store.setState("h1", "destroying", Date.now());
    expect(hosts.rowOf(REF)).toBeNull();
  });
});

describe("Azure login target and host keys", () => {
  const HOST_KEYS = ["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5HOSTED25519", "ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYHOSTECDSA"];
  /** A Run Command reply as `az vm run-command invoke` prints it. */
  const ranCommand = (stdout: string) => ({
    value: [{ code: "ProvisioningState/succeeded", level: "Info", displayStatus: "Provisioning succeeded", message: `Enable succeeded: \n[stdout]\n${stdout}\n[stderr]\ncat: something: No such file\n` }],
  });
  const bootLog = `[    5.1] cloud-init[600]: ok\n-----BEGIN SSH HOST KEY KEYS-----\n${HOST_KEYS.join("\n")}\n-----END SSH HOST KEY KEYS-----\n`;

  function keysWith(runCommand: () => unknown, log: () => unknown = () => "") {
    const { p, calls } = provider({
      more: (args) => {
        if (args.join(" ").startsWith("vm run-command invoke")) return runCommand();
        if (args.join(" ").startsWith("vm boot-diagnostics get-boot-log")) return log();
        throw new Error(`unexpected az ${args.join(" ")}`);
      },
    });
    return { keys: () => p.hostKeys(REF), calls };
  }

  it("reads the keys Run Command prints, without their comments", async () => {
    const { keys, calls } = keysWith(() => ranCommand(HOST_KEYS.map((k) => `${k} root@realm-x`).join("\n")));
    expect(await keys()).toEqual(HOST_KEYS);
    expect(calls[0]).toEqual([
      "vm", "run-command", "invoke", "--resource-group", "realm-x", "--name", "realm-x", "--subscription", SUBSCRIPTION,
      "--command-id", "RunShellScript", "--scripts", "cat /etc/ssh/ssh_host_*_key.pub",
    ]);
  });

  it("falls back to the boot log when Run Command shows no key or fails", async () => {
    expect(await keysWith(() => ranCommand(""), () => bootLog).keys()).toEqual(HOST_KEYS);
    expect(await keysWith(() => { throw new CtlError("CLOUD_PROVIDER_FAILED", "(Conflict) Run command extension execution is in progress"); }, () => bootLog).keys()).toEqual(HOST_KEYS);
  });

  it("is empty while neither shows a key, and throws when neither can be read", async () => {
    expect(await keysWith(() => ranCommand("cat: /etc/ssh/ssh_host_*_key.pub: No such file"), () => "booting").keys()).toEqual([]);
    const fail = (what: string) => () => { throw new CtlError("CLOUD_PROVIDER_FAILED", what); };
    await expect(keysWith(fail("(AuthorizationFailed) runCommand"), fail("(BootDiagnosticsNotEnabled)")).keys()).rejects.toThrow(/AuthorizationFailed/);
  });

  it("refuses a key SSH offers that is not the one Azure shows", async () => {
    const shown = await keysWith(() => ranCommand(HOST_KEYS.join("\n"))).keys();
    expect(providerVerdict(["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5HOSTED25519"], shown)).toBe("match");
    expect(providerVerdict(["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5SOMEONEELSE"], shown)).toBe("mismatch");
  });

  it("logs in as realm at the machine's public IP, none while it has none", async () => {
    const at = (reply: () => unknown) => provider({ more: reply }).p.target(REF);
    expect(await at(() => ({ ipAddress: "192.0.2.10" }))).toEqual({ host: "192.0.2.10", port: 22, user: "realm" });
    expect(await at(() => ({}))).toBeNull();
    expect(await at(() => { throw notFound("ip"); })).toBeNull();
  });
});

describe("az", () => {
  it("runs every call as JSON with warnings kept out, and keeps tokens out of its errors", async () => {
    const bin = tempDir("realm-az-");
    writeFileSync(join(bin, "az"), [
      "#!/bin/sh",
      'echo "args: $*" >&2',
      'echo \'ERROR: refresh failed {"access_token": "abc123secret", "bearer": "eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl"}\' >&2',
      "exit 1",
      "",
    ].join("\n"));
    chmodSync(join(bin, "az"), 0o755);
    const run = azIn(async () => ({ PATH: bin }));
    const failed = (await run(["account", "show"]).catch((e: unknown) => e)) as CtlError;
    expect(failed).toBeInstanceOf(CtlError);
    expect(failed.message).toContain("args: account show --output json --only-show-errors");
    expect(failed.message).not.toMatch(/abc123secret|eyJhbGciOi/);
  });

  it("hides tokens and secrets in any text", () => {
    expect(withoutSecrets("token eyJa.eyJb.sig and client_secret=hunter2 and \"refresh_token\": \"r-1\"")).toBe(
      "token [token] and client_secret=[hidden] and \"refresh_token\": \"[hidden]\"",
    );
  });
});

afterAll(() => {
  // No argv any test made may change the account: no default subscription set, no provider registered.
  const changes = everyArgv.map((a) => a.join(" ")).filter((a) => /\baccount set\b|\bprovider register\b/.test(a));
  expect(changes).toEqual([]);
  expect(everyArgv.length).toBeGreaterThan(0);
});
