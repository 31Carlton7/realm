import { join } from "node:path";
import { DEFAULT_CLOUD_HOST_SPECS, type CloudHostSpec, type SetupState } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { keychainService } from "../cloud-spend/keychain";
import { CloudSpendService } from "../cloud-spend/service";
import { CtlError } from "../ctl/errors";
import { openDatabase } from "../db/database";
import { CloudHostsStore } from "../store/cloud-hosts";
import { SettingsStore } from "../store/settings";
import type { MachineDriverFactory } from "../computers/driver";
import { cloudDrivers, OFFERED_IN_ADD } from "../computers/drivers";
import { AwsProvider, type Aws } from "./aws";
import { BlaxelProvider } from "./blaxel";
import { GcpProvider, type Gcloud } from "./gcp";
import { CloudHostService } from "./hosts";
import { CloudProviders } from "./provider";
import { DisconnectedAccounts } from "./disconnected";
import { FakeCloudProvider } from "./fake";
import { CloudService, GCP_BILLING_ACCOUNT_KEY, GCP_PROJECT_KEY } from "./service";

const ACCOUNTS = [
  { name: "billingAccounts/AAAAAA-111111-000000", displayName: "Credits", open: true },
  { name: "billingAccounts/BBBBBB-222222-000000", displayName: "Old", open: false },
];

type Answers = { account?: string | null; accounts?: typeof ACCOUNTS; fail?: string; blaxelWorkspace?: string | null; awsAccount?: string | null; realmKeys?: string[];
  keyName?: (provider: "gcp" | "aws" | "blaxel" | "azure") => string; db?: string; setUp?: SetupState; realm?: boolean };

/** Each answer is read when the CLI is asked, so a test can sign a CLI in to another account midway. */
function setup(answers: Answers = {}, more: MachineDriverFactory[] = []) {
  const calls: string[] = [];
  const gcloud: Gcloud = async (args) => {
    const said = args.join(" ");
    calls.push(said);
    if (answers.fail && said.startsWith(answers.fail)) throw new Error("gcloud crashed");
    if (said.startsWith("auth list")) return answers.account === null ? [] : [{ account: answers.account ?? "someone@example.com" }];
    if (said.startsWith("billing accounts list")) return answers.accounts ?? ACCOUNTS;
    if (said.startsWith("billing projects list")) return [{ projectId: "realm-hosts", billingEnabled: true }];
    if (said.startsWith("compute instances create")) return [];
    throw new Error(`unexpected ${said}`);
  };
  const awsCalls: string[] = [];
  const aws: Aws = async (args) => {
    const said = args.join(" ");
    awsCalls.push(said);
    if (said.startsWith("sts get-caller-identity")) {
      if (answers.awsAccount === null) throw new CtlError("CLOUD_SIGNED_OUT", "Unable to locate credentials");
      return { Account: answers.awsAccount ?? "000000000000" };
    }
    if (said.startsWith("ec2 describe-regions")) return { Regions: [{ RegionName: "us-east-1" }] };
    if (said.startsWith("ec2 describe-security-groups")) return { SecurityGroups: [{ GroupId: "sg-00000000000000001", Tags: [{ Key: "made-by", Value: "realm" }] }] };
    if (said.startsWith("ec2 authorize-security-group-ingress")) return { Return: true };
    if (said.startsWith("ec2 run-instances")) return { Instances: [{ InstanceId: "i-00000000000000001" }] };
    throw new Error(`unexpected aws ${said}`);
  };
  const ec2 = new AwsProvider(aws);
  const db = openDatabase(answers.db ?? join(tempDir("realm-cloud-"), "realm.db"));
  const settings = new SettingsStore(db);
  const gcp = new GcpProvider(gcloud, () => settings.get(GCP_PROJECT_KEY) as string | null);
  const blaxelWorkspace = () => (answers.blaxelWorkspace === undefined ? "ws-one" : answers.blaxelWorkspace);
  const blaxelCalls: string[] = [];
  const http = (async (url: string, init: RequestInit) => {
    const path = url.replace(/^https:\/\/[^/]+\/v0/, "");
    blaxelCalls.push(`${init.method} ${path}`);
    return new Response(JSON.stringify(path.endsWith("/previews") ? { spec: { url: "https://h.preview.bl.run" } } : {}), { status: 200 });
  }) as typeof fetch;
  const blaxel = new BlaxelProvider(async () => ({ workspace: "ws-one", token: "tok" }), http);
  const keyAsks: string[] = [];
  const realmKey = answers.realmKeys && (async (p: string) => { keyAsks.push(p); return answers.realmKeys!.includes(p); });
  const keyDeletes: string[] = [];
  const realmAsks: string[] = [];
  const store = new CloudHostsStore(db);
  const cloud = new CloudService({
    gcloud, aws, az: async () => { throw new Error("unexpected az"); }, settings, gcp, ec2, blaxel, blaxelWorkspace, realmKey, keyName: answers.keyName, disconnected: new DisconnectedAccounts(settings),
    deleteRealmKey: async (p) => { keyDeletes.push(p); },
    ...(answers.setUp && { setup: () => answers.setUp! }),
    realmAnswers: async (id) => { realmAsks.push(id); return answers.realm ?? true; },
    hosts: new CloudHostService(store, new CloudProviders([...cloudDrivers({ gcp, aws: ec2, blaxel }), ...more])),
  });
  return { cloud, settings, store, db, calls, blaxel, blaxelCalls, awsCalls, keyAsks, keyDeletes, realmAsks };
}

/** Add leaves Blaxel out in 3.2, so a test that makes a sandbox on purpose offers it first. */
const offerBlaxel = () => vi.spyOn(OFFERED_IN_ADD, "blaxel").mockReturnValue(true);

describe("CloudService", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("calls a restarted machine back only once Realm on it answers too, where Realm runs there", async () => {
    vi.spyOn(CloudHostService.prototype, "answers").mockResolvedValue(true);
    const bare = setup({ realm: false });
    expect(await bare.cloud.answers("h1")).toEqual({ answers: true });
    expect(bare.realmAsks).toEqual([]);
    const silent = setup({ setUp: "ready", realm: false });
    expect(await silent.cloud.answers("h1")).toEqual({ answers: false });
    expect(silent.realmAsks).toEqual(["h1"]);
    expect(await setup({ setUp: "ready", realm: true }).cloud.answers("h1")).toEqual({ answers: true });
    vi.spyOn(CloudHostService.prototype, "answers").mockResolvedValue(false);
    const down = setup({ setUp: "ready" });
    expect(await down.cloud.answers("h1")).toEqual({ answers: false });
    expect(down.realmAsks).toEqual([]);
  });

  it("reports no AWS row and asks the aws CLI nothing unless REALM_AWS_HOSTS=1", async () => {
    const { cloud, awsCalls } = setup();
    vi.stubEnv("REALM_AWS_HOSTS", undefined);
    expect((await cloud.status()).aws).toBeNull();
    expect(awsCalls).toEqual([]);
    vi.stubEnv("REALM_AWS_HOSTS", "1");
    expect((await cloud.status()).aws).toMatchObject({ account: "000000000000" });
  });

  it("says which providers Realm holds a Keychain key for, apart from the CLI sign-in, and asks about AWS only behind the flag", async () => {
    vi.stubEnv("REALM_AWS_HOSTS", undefined);
    const { cloud, keyAsks } = setup({ account: null, realmKeys: ["gcp", "aws"] });
    const off = await cloud.status();
    expect([off.gcp.account, off.gcp.realmKey, off.blaxel.realmKey, off.aws]).toEqual([null, true, false, null]);
    expect(keyAsks).not.toContain("aws");
    vi.stubEnv("REALM_AWS_HOSTS", "1");
    expect((await cloud.status()).aws?.realmKey).toBe(true);
  });

  it("names each key as the server's home does, and names none where there is no key", async () => {
    vi.stubEnv("REALM_AWS_HOSTS", "1");
    const realmHome = tempDir("realm-cloud-keyname-");
    const spend = new CloudSpendService({ settings: new Map<string, unknown>(), realmHome });
    const { cloud } = setup({ account: null, realmKeys: ["gcp", "aws"], keyName: (p) => spend.service(p) });
    const status = await cloud.status();
    expect([status.gcp.keyName, status.aws?.keyName, status.blaxel.keyName])
      .toEqual([keychainService("realm-cloud-gcp", realmHome), keychainService("realm-cloud-aws", realmHome), null]);
    expect(status.gcp.keyName).toMatch(/^realm-cloud-gcp-[0-9a-f]{8}$/);
  });

  it("reports no Realm key when nothing is wired to look", async () => {
    const status = await setup().cloud.status();
    expect([status.gcp.realmKey, status.blaxel.realmKey]).toEqual([false, false]);
  });

  it("picks the one open billing account itself and lists its projects, choosing no project", async () => {
    const { cloud, calls } = setup();
    const { gcp } = await cloud.status();
    expect(gcp).toMatchObject({ account: "someone@example.com", problem: null, billingAccount: "AAAAAA-111111-000000", projects: ["realm-hosts"], project: null });
    expect(calls).toContain("billing projects list --billing-account=AAAAAA-111111-000000");
  });

  it("leaves the choice to the user when several billing accounts are open", async () => {
    const { cloud } = setup({ accounts: [ACCOUNTS[0]!, { ...ACCOUNTS[1]!, open: true }] });
    expect((await cloud.status()).gcp).toMatchObject({ billingAccount: null, projects: [] });
  });

  it("keeps the user's picks, and drops a project no longer billed to the account", async () => {
    const { cloud, settings } = setup();
    expect((await cloud.chooseGcp("AAAAAA-111111-000000", "realm-hosts")).gcp.project).toBe("realm-hosts");
    expect(settings.get(GCP_BILLING_ACCOUNT_KEY)).toBe("AAAAAA-111111-000000");
    settings.set(GCP_PROJECT_KEY, "moved-elsewhere");
    expect((await cloud.status()).gcp.project).toBeNull();
  });

  it("says why when gcloud is signed out or fails, and still lists the machines", async () => {
    expect((await setup({ account: null }).cloud.status()).gcp).toMatchObject({ account: null, problem: expect.stringMatching(/gcloud auth login/) });
    const failing = await setup({ fail: "billing accounts list" }).cloud.status();
    expect(failing).toMatchObject({ gcp: { account: null, problem: "gcloud crashed" }, hosts: [] });
  });

  it("adds a machine in the chosen project and lists it", async () => {
    const { cloud, calls } = setup();
    await cloud.chooseGcp("AAAAAA-111111-000000", "realm-hosts");
    const after = await cloud.add("gcp", null);
    expect(after.hosts).toMatchObject([{ provider: "gcp", lastState: "running" }]);
    expect(calls.find((c) => c.startsWith("compute instances create"))).toContain("--project=realm-hosts");
  });

  it("names the workspace bl is signed in to and the default sandbox's price, asking Blaxel nothing", async () => {
    const { cloud, blaxelCalls } = setup();
    expect((await cloud.status()).blaxel).toMatchObject({ workspace: "ws-one", problem: null, spec: { size: "8192", diskGb: 50 }, estimate: { runningPerHour: 0.3312 } });
    expect(blaxelCalls).toEqual([]);
    expect((await setup({ blaxelWorkspace: null }).cloud.status()).blaxel).toMatchObject({ workspace: null, problem: expect.stringMatching(/bl login/) });
  });

  it("adds a Blaxel sandbox with its volume and preview, and lists it with the preview as its endpoint", async () => {
    offerBlaxel();
    const { cloud, blaxelCalls } = setup();
    const after = await cloud.add("blaxel", null);
    expect(after.hosts).toMatchObject([{ provider: "blaxel", lastState: "running", endpoint: { kind: "preview", url: "https://h.preview.bl.run" } }]);
    expect(blaxelCalls).toEqual(["POST /volumes", "POST /sandboxes", expect.stringMatching(/^POST \/sandboxes\/realm-[a-z0-9]+\/previews$/)]);
  });

  it("adds a Blaxel sandbox of the shape chosen, then changes what Blaxel allows changing", async () => {
    offerBlaxel();
    const { cloud, blaxel } = setup();
    const chosen = { ...DEFAULT_CLOUD_HOST_SPECS.blaxel, region: "eu-fra-1", size: "4096", diskGb: 10 };
    const [made] = (await cloud.add("blaxel", null, chosen)).hosts;
    expect(made).toMatchObject({ region: "eu-fra-1", spec: { size: "4096", diskGb: 10 } });
    const update = vi.fn(async () => {});
    blaxel.update = update;
    const after = await cloud.update(made!.id, { ...made!.spec, size: "8192" });
    expect(update).toHaveBeenCalledWith(made!.providerRef, expect.objectContaining({ size: "8192" }), expect.objectContaining({ size: "4096" }));
    expect(after.hosts[0]!.spec.size).toBe("8192");
  });

  it("names the account the aws CLI is signed in to and the default instance's price, or says how to sign in", async () => {
    vi.stubEnv("REALM_AWS_HOSTS", "1");
    const { cloud, awsCalls } = setup();
    expect((await cloud.status()).aws).toMatchObject({ account: "000000000000", problem: null, spec: { size: "m7g.xlarge", diskGb: 100 }, estimate: { runningPerHour: 0.1682, pausedPerMonth: 8 } });
    expect(awsCalls).toEqual(["sts get-caller-identity"]);
    expect((await setup({ awsAccount: null }).cloud.status()).aws).toMatchObject({ account: null, problem: expect.stringMatching(/aws sso login/) });
  });

  it("refuses to add an EC2 instance, asking the aws CLI nothing, unless REALM_AWS_HOSTS=1", async () => {
    vi.stubEnv("REALM_AWS_HOSTS", undefined);
    const { cloud, awsCalls } = setup();
    await expect(cloud.add("aws", null)).rejects.toMatchObject({ code: "CLOUD_PROVIDER_UNAVAILABLE" });
    expect(awsCalls).toEqual([]);
    expect((await cloud.status()).hosts).toEqual([]);
  });

  it("adds an EC2 instance and lists it by region and instance id, with no endpoint of its own, and by its driver once AWS is gated off", async () => {
    vi.stubEnv("REALM_AWS_HOSTS", "1");
    const { cloud, awsCalls } = setup();
    const after = await cloud.add("aws", null);
    expect(after.hosts).toMatchObject([{ provider: "aws", lastState: "running", providerRef: "us-east-1/i-00000000000000001", endpoint: null }]);
    expect(awsCalls.filter((c) => c.startsWith("ec2") && !c.startsWith("ec2 describe-regions"))).toEqual([expect.stringMatching(/^ec2 describe-security-groups/), expect.stringMatching(/^ec2 authorize-security-group-ingress/), expect.stringMatching(/^ec2 run-instances/)]);
    vi.stubEnv("REALM_AWS_HOSTS", undefined);
    expect(cloud.drivers().map((d) => d.id)).not.toContain("aws");
    expect((await cloud.status()).hosts).toMatchObject([{ provider: "aws", driver: { name: "AWS", logo: "aws" } }]);
  });
});

describe("CloudService disconnecting a CLI account", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("stops using the gcloud account, never signs gcloud out, and remembers it after a restart", async () => {
    const path = join(tempDir("realm-cloud-"), "realm.db");
    const { cloud, calls, db } = setup({ account: "dev@example.com", db: path });
    await cloud.chooseGcp("AAAAAA-111111-000000", "realm-hosts");
    const [made] = (await cloud.add("gcp", null)).hosts;

    const after = await cloud.disconnect("gcp");
    expect(after.disconnectedAccounts).toEqual([{ provider: "gcp", account: "dev@example.com", disconnectedAt: expect.any(Number) }]);
    expect(after.hosts).toEqual([]);
    expect(after.gcp).toMatchObject({ account: "dev@example.com", billingAccounts: [], projects: [] });
    expect(calls.filter((c) => /revoke|logout|config set/.test(c))).toEqual([]);
    expect(cloud.runsOn(made!.id)).toBe(false);
    db.close();

    const restarted = setup({ account: "dev@example.com", db: path });
    expect((await restarted.cloud.status()).hosts).toEqual([]);
    expect(restarted.cloud.runsOn(made!.id)).toBe(false);
    // Hidden, never deleted: the row is still there to come back.
    expect(restarted.store.get(made!.id)).not.toBeNull();
  });

  it("refuses to add or change a machine on the disconnected account, but not on another one the CLI signs in to", async () => {
    offerBlaxel();
    const answers: Answers = { blaxelWorkspace: "ws-one" };
    const { cloud, blaxelCalls, blaxel } = setup(answers);
    const [first] = (await cloud.add("blaxel", null)).hosts;
    blaxel.update = vi.fn(async () => {});
    await cloud.disconnect("blaxel");
    const made = blaxelCalls.length;

    await expect(cloud.add("blaxel", null)).rejects.toMatchObject({ code: "CLOUD_ACCOUNT_DISCONNECTED", message: expect.stringMatching(/ws-one on Blaxel/) });
    await expect(cloud.update(first!.id, { ...first!.spec, size: "4096" })).rejects.toMatchObject({ code: "CLOUD_ACCOUNT_DISCONNECTED" });
    expect(blaxelCalls).toHaveLength(made);
    expect(blaxel.update).not.toHaveBeenCalled();

    answers.blaxelWorkspace = "ws-two";
    const status = await cloud.add("blaxel", null);
    expect(status.hosts).toHaveLength(1);
    expect(status.hosts[0]!.id).not.toBe(first!.id);
    expect(status.disconnectedAccounts.map((r) => r.account)).toEqual(["ws-one"]);
    expect(cloud.runsOn(status.hosts[0]!.id)).toBe(true);
  });

  it("counts a machine made before hosts kept their account as made on the one disconnected, and Reconnect brings it back", async () => {
    const answers: Answers = { blaxelWorkspace: "ws-one" };
    const { cloud, store } = setup(answers);
    store.insert({ id: "old", spaceId: null, name: "realm-old", spec: DEFAULT_CLOUD_HOST_SPECS.blaxel });
    await cloud.disconnect("blaxel");
    expect(store.account("old")).toBe("ws-one");

    answers.blaxelWorkspace = "ws-two";
    expect((await cloud.status()).hosts).toEqual([]);
    const back = await cloud.reconnect("blaxel", "ws-one");
    expect(back.hosts.map((h) => h.id)).toEqual(["old"]);
    expect(back.disconnectedAccounts).toEqual([]);
    expect(cloud.runsOn("old")).toBe(true);
  });

  it("deletes Realm's own key as well, and with no CLI sign-in deletes only the key", async () => {
    const signedIn = setup({ realmKeys: ["gcp"] });
    await signedIn.cloud.disconnect("gcp");
    expect(signedIn.keyDeletes).toEqual(["gcp"]);
    expect(new DisconnectedAccounts(signedIn.settings).has("gcp", "someone@example.com")).toBe(true);

    const signedOut = setup({ account: null, realmKeys: ["gcp"] });
    expect((await signedOut.cloud.disconnect("gcp")).disconnectedAccounts).toEqual([]);
    expect(signedOut.keyDeletes).toEqual(["gcp"]);
  });

  it("refuses AWS without REALM_AWS_HOSTS=1, before deleting or recording anything", async () => {
    vi.stubEnv("REALM_AWS_HOSTS", undefined);
    const { cloud, keyDeletes, awsCalls } = setup();
    await expect(cloud.disconnect("aws")).rejects.toMatchObject({ code: "CLOUD_PROVIDER_UNAVAILABLE" });
    expect([keyDeletes, awsCalls]).toEqual([[], []]);
    vi.stubEnv("REALM_AWS_HOSTS", "1");
    expect((await cloud.disconnect("aws")).disconnectedAccounts).toMatchObject([{ provider: "aws", account: "000000000000" }]);
  });
});

describe("computers.drivers", () => {
  afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

  it("offers Add a computer you have and Google Cloud, AWS only with REALM_AWS_HOSTS=1, and never Blaxel in 3.2", () => {
    vi.stubEnv("REALM_AWS_HOSTS", undefined);
    expect(setup().cloud.drivers().map((d) => d.id)).toEqual(["existing", "gcp"]);
    vi.stubEnv("REALM_AWS_HOSTS", "1");
    expect(setup().cloud.drivers().map((d) => d.id)).toEqual(["existing", "gcp", "aws"]);
  });

  it("refuses to make a Blaxel sandbox through cloud.add, asking Blaxel nothing", async () => {
    const { cloud, blaxelCalls } = setup();
    await expect(cloud.add("blaxel", null)).rejects.toMatchObject({ code: "CLOUD_PROVIDER_UNAVAILABLE" });
    expect(blaxelCalls).toEqual([]);
    expect((await cloud.status()).hosts).toEqual([]);
  });

  it("still lists and removes a Blaxel sandbox made before Add stopped offering Blaxel", async () => {
    const { cloud, blaxel } = setup();
    offerBlaxel();
    const [made] = (await cloud.add("blaxel", null)).hosts;
    vi.restoreAllMocks();
    expect(cloud.drivers().map((d) => d.id)).not.toContain("blaxel");
    expect((await cloud.status()).hosts).toMatchObject([{ id: made!.id, provider: "blaxel", driver: { name: "Blaxel", logo: "blaxel" } }]);
    const destroy = vi.fn(async () => {});
    blaxel.destroy = destroy;
    blaxel.state = async () => null;
    expect((await cloud.remove(made!.id)).hosts).toEqual([]);
    expect(destroy).toHaveBeenCalledWith(made!.providerRef);
  });

  it("lists a driver added in this file alone, and makes and removes a machine with it", async () => {
    const machine = new FakeCloudProvider("fakecloud");
    const fake: MachineDriverFactory = {
      id: "fakecloud", kind: "machine", name: "Fake Cloud", logo: "cloud", options: [], presets: [],
      capabilities: { stop: true, resize: "none", growDisk: "none", spot: false, gpu: false, idleStop: "none", rename: false, shell: "ssh", link: "ssh-tunnel" },
      forAccount: (accountId) => (accountId === null ? machine : undefined),
    };
    const { cloud } = setup({}, [fake]);
    expect(cloud.drivers().find((d) => d.id === "fakecloud")).toMatchObject({ name: "Fake Cloud", accounts: [{ id: null }] });
    const spec = { ...DEFAULT_CLOUD_HOST_SPECS.gcp, provider: "fakecloud" as CloudHostSpec["provider"] };
    const [host] = (await cloud.add("fakecloud", null, spec)).hosts;
    expect(host).toMatchObject({ provider: "fakecloud", lastState: "running", providerRef: "fakecloud-1" });
    expect((await cloud.remove(host!.id)).hosts).toEqual([]);
    expect(machine.machines.size).toBe(0);
  });

  it("lists what Realm made that no row holds, with its price and console link, and never what a row holds", async () => {
    const machine = new FakeCloudProvider("fakecloud");
    const fake: MachineDriverFactory = {
      id: "fakecloud", kind: "machine", name: "Fake Cloud", logo: "cloud", options: [], presets: [],
      capabilities: { stop: true, resize: "none", growDisk: "none", spot: false, gpu: false, idleStop: "none", rename: false, shell: "ssh", link: "ssh-tunnel" },
      forAccount: (accountId) => (accountId === null ? machine : undefined),
    };
    const { cloud } = setup({}, [fake]);
    const spec = { ...DEFAULT_CLOUD_HOST_SPECS.gcp, provider: "fakecloud" as CloudHostSpec["provider"] };
    await cloud.add("fakecloud", null, spec);
    const lost = machine.leave("realm-lost", spec);
    const listMade = machine.listMade.bind(machine);
    machine.listMade = async () => [...await listMade(),
      { kind: "disk", name: "realm-held-disk", ref: "d-1", of: "fakecloud-1", perHour: null, perMonth: 10, consoleUrl: null },
      { kind: "volume", name: "realm-gone-home", ref: "v-1", of: "fakecloud-99", perHour: null, perMonth: 5, consoleUrl: null }];

    expect(await cloud.made()).toEqual({ problems: [], made: [
      { provider: "fakecloud", accountId: null, account: "fake-fakecloud", kind: "volume", name: "realm-gone-home", ref: "v-1", perHour: null, perMonth: 5, consoleUrl: null },
      { provider: "fakecloud", accountId: null, account: "fake-fakecloud", kind: "machine", name: "realm-lost", ref: lost, perHour: 0.1, perMonth: 10, consoleUrl: `https://console.fake.invalid/fakecloud/${lost}` },
    ] });

    machine.listMade = async () => { throw new Error("rate limited"); };
    expect(await cloud.made()).toEqual({ made: [], problems: ["Could not ask Fake Cloud: rate limited"] });

    // A disconnected sign-in is not asked.
    const gcp = new FakeCloudProvider("gcp");
    gcp.leave("realm-lost", DEFAULT_CLOUD_HOST_SPECS.gcp);
    const other = setup({}, [{ ...fake, id: "gcp", forAccount: (accountId) => (accountId === null ? gcp : undefined) }]);
    expect((await other.cloud.made()).made).toHaveLength(1);
    new DisconnectedAccounts(other.settings).add("gcp", "fake-gcp");
    expect(await other.cloud.made()).toEqual({ made: [], problems: [] });
  });

  it("at start, leaves a machine being made on a disconnected account as it is", async () => {
    const cli = new FakeCloudProvider("gcp");
    const stored = new FakeCloudProvider("gcp");
    const { cloud, settings, store } = setup({}, [{ ...cloudDrivers({ gcp: cli })[0]!, forAccount: (accountId) => (accountId === null ? cli : stored) }]);
    for (const [id, account, accountId] of [["a-cli", "fake-gcp", null], ["b-work", "work", "work"], ["c-home", "home", "home"]] as const) {
      store.insert({ id, spaceId: null, name: `realm-${id}`, spec: DEFAULT_CLOUD_HOST_SPECS.gcp, account, accountId });
      store.setState(id, "creating", 1);
    }
    const disconnected = new DisconnectedAccounts(settings);
    disconnected.add("gcp", "fake-gcp");
    disconnected.add("gcp", "work", "work");
    await cloud.recover(() => {});
    expect(store.get("a-cli")?.lastState).toBe("creating");
    expect(store.get("b-work")?.lastState).toBe("creating");
    expect(store.get("c-home")).toMatchObject({ lastState: "failed", neverMade: true });
    expect([...cli.calls, ...stored.calls].filter((c) => c.startsWith("find"))).toEqual(["find realm-c-home"]);
  });

  it("says each driver links the way its endpoint is dialled today", () => {
    vi.stubEnv("REALM_AWS_HOSTS", "1");
    expect(Object.fromEntries(setup().cloud.drivers().map((d) => [d.id, d.capabilities.link])))
      .toEqual({ existing: "ssh-tunnel", gcp: "ssh-tunnel", aws: "ssh-tunnel" });
  });

  it("refuses a driver this build does not have, by name", async () => {
    await expect(setup().cloud.add("hetzner", null)).rejects.toThrow(/cannot run hosts on hetzner/);
  });
});
