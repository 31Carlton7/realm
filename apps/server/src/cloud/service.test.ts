import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../db/database";
import { CloudHostsStore } from "../store/cloud-hosts";
import { SettingsStore } from "../store/settings";
import { BlaxelProvider } from "./blaxel";
import { GcpProvider, type Gcloud } from "./gcp";
import { CloudHostService } from "./hosts";
import { CloudProviders } from "./provider";
import { CloudService, GCP_BILLING_ACCOUNT_KEY, GCP_PROJECT_KEY } from "./service";

const ACCOUNTS = [
  { name: "billingAccounts/AAAAAA-111111-000000", displayName: "Credits", open: true },
  { name: "billingAccounts/BBBBBB-222222-000000", displayName: "Old", open: false },
];

function setup(answers: { account?: string | null; accounts?: typeof ACCOUNTS; fail?: string; blaxelWorkspace?: string | null } = {}) {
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
  const cloud = new CloudService({ gcloud, settings, gcp, blaxel, blaxelWorkspace, hosts: new CloudHostService(new CloudHostsStore(db), new CloudProviders([gcp, blaxel])) });
  return { cloud, settings, calls, blaxelCalls };
}

describe("CloudService", () => {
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
});
