import { join } from "node:path";
import { DEFAULT_CLOUD_HOST_SPECS } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CtlError } from "../ctl/errors";
import { openDatabase } from "../db/database";
import { CloudHostsStore } from "../store/cloud-hosts";
import { SettingsStore } from "../store/settings";
import { AwsProvider, type Aws } from "./aws";
import { BlaxelProvider } from "./blaxel";
import { GcpProvider, type Gcloud } from "./gcp";
import { CloudHostService } from "./hosts";
import { CloudProviders } from "./provider";
import { CloudService, GCP_BILLING_ACCOUNT_KEY, GCP_PROJECT_KEY } from "./service";

const ACCOUNTS = [
  { name: "billingAccounts/AAAAAA-111111-000000", displayName: "Credits", open: true },
  { name: "billingAccounts/BBBBBB-222222-000000", displayName: "Old", open: false },
];

function setup(answers: { account?: string | null; accounts?: typeof ACCOUNTS; fail?: string; blaxelWorkspace?: string | null; awsAccount?: string | null; realmKeys?: string[] } = {}) {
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
    if (said.startsWith("ec2 describe-security-groups")) return { SecurityGroups: [{ GroupId: "sg-00000000000000001" }] };
    if (said.startsWith("ec2 authorize-security-group-ingress")) return { Return: true };
    if (said.startsWith("ec2 run-instances")) return { Instances: [{ InstanceId: "i-00000000000000001" }] };
    throw new Error(`unexpected aws ${said}`);
  };
  const ec2 = new AwsProvider(aws);
  const db = openDatabase(join(tempDir("realm-cloud-"), "realm.db"));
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
  const cloud = new CloudService({ gcloud, aws, settings, gcp, ec2, blaxel, blaxelWorkspace, realmKey, hosts: new CloudHostService(new CloudHostsStore(db), new CloudProviders([gcp, ec2, blaxel])) });
  return { cloud, settings, calls, blaxel, blaxelCalls, awsCalls, keyAsks };
}

describe("CloudService", () => {
  afterEach(() => { vi.unstubAllEnvs(); });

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
    const { cloud, blaxelCalls } = setup();
    const after = await cloud.add("blaxel", null);
    expect(after.hosts).toMatchObject([{ provider: "blaxel", lastState: "running", endpoint: { kind: "preview", url: "https://h.preview.bl.run" } }]);
    expect(blaxelCalls).toEqual(["POST /volumes", "POST /sandboxes", expect.stringMatching(/^POST \/sandboxes\/realm-[a-z0-9]+\/previews$/)]);
  });

  it("adds a Blaxel sandbox of the shape chosen, then changes what Blaxel allows changing", async () => {
    const { cloud, blaxel } = setup();
    const chosen = { ...DEFAULT_CLOUD_HOST_SPECS.blaxel, region: "eu-fra-1", size: "4096", diskGb: 10 };
    const [made] = (await cloud.add("blaxel", null, chosen)).hosts;
    expect(made).toMatchObject({ region: "eu-fra-1", spec: { size: "4096", diskGb: 10 } });
    const update = vi.fn(async () => {});
    blaxel.update = update;
    const after = await cloud.update(made!.id, { ...made!.spec, size: "8192" });
    expect(update).toHaveBeenCalledWith(made!.providerRef, expect.objectContaining({ size: "8192" }));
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

  it("adds an EC2 instance and lists it by region and instance id, with no endpoint until it joins the tailnet", async () => {
    vi.stubEnv("REALM_AWS_HOSTS", "1");
    const { cloud, awsCalls } = setup();
    const after = await cloud.add("aws", null);
    expect(after.hosts).toMatchObject([{ provider: "aws", lastState: "running", providerRef: "us-east-1/i-00000000000000001", endpoint: null }]);
    expect(awsCalls.filter((c) => c.startsWith("ec2"))).toEqual([expect.stringMatching(/^ec2 describe-security-groups/), expect.stringMatching(/^ec2 authorize-security-group-ingress/), expect.stringMatching(/^ec2 run-instances/)]);
  });
});
