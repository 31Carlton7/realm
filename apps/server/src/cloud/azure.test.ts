import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_CLOUD_HOST_SPECS, type CloudHostSpec } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { cloudDrivers } from "../computers/drivers";
import { CtlError } from "../ctl/errors";
import { openDatabase } from "../db/database";
import { CloudHostsStore } from "../store/cloud-hosts";
import { SettingsStore } from "../store/settings";
import { AwsProvider } from "./aws";
import { AZURE_NOT_BUILT, AzureProvider, azIn, withoutSecrets, type Az } from "./azure";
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
    throw new Error(`unexpected az ${said}`);
  };
  return { run, calls };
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
    await expect(family.p.create("realm-x", spec)).rejects.toMatchObject({
      code: "CLOUD_AZURE_QUOTA", message: expect.stringMatching(/can run 2 more Standard DPSv6 Family vCPUs in eastus; Standard_D4ps_v6 needs 4/),
    });
    const total = provider({ cores: { used: 7, limit: 10 } });
    await expect(total.p.create("realm-x", spec)).rejects.toMatchObject({ code: "CLOUD_AZURE_QUOTA", message: expect.stringMatching(/3 more vCPUs/) });
    for (const args of [...family.calls, ...total.calls]) expect(args.slice(0, 2)).not.toEqual(["vm", "create"]);
  });
});

describe("Azure machines before they are built", () => {
  it("refuses every machine call with one code, and never says a machine is gone", async () => {
    const { p } = provider();
    const ref = `/subscriptions/${SUBSCRIPTION}/resourceGroups/realm-x/providers/Microsoft.Compute/virtualMachines/realm-x`;
    await expect(p.create("realm-x", spec)).rejects.toMatchObject({ code: "CLOUD_AZURE_NOT_BUILT", message: AZURE_NOT_BUILT });
    for (const call of [p.start(ref), p.pause(ref), p.destroy(ref), p.state(ref), p.target(ref), p.hostKeys(ref)]) {
      await expect(call).rejects.toMatchObject({ code: "CLOUD_AZURE_NOT_BUILT", message: AZURE_NOT_BUILT });
    }
  });

  it("keeps a row Remove cannot delete", async () => {
    vi.stubEnv("REALM_AZURE_HOSTS", "1");
    const { store, hosts, settings } = setup();
    settings.set(AZURE_SUBSCRIPTION_KEY, SUBSCRIPTION);
    store.insert({ id: "h1", spaceId: null, name: "realm-x", spec });
    store.setCreated("h1", "/subscriptions/x/resourceGroups/realm-x/providers/Microsoft.Compute/virtualMachines/realm-x", null, null);
    await expect(hosts.remove("h1")).rejects.toMatchObject({ code: "CLOUD_REMOVE_UNFINISHED" });
    expect(store.get("h1")).not.toBeNull();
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
