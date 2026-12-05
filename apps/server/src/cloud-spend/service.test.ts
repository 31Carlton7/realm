import { describe, expect, it } from "vitest";
import type { Fetch } from "./aws";
import type { RunFile } from "./keychain";
import { CloudSpendService, FREE_SPEND_TTL_MS, MACHINES_TTL_MS, METERED_SPEND_TTL_MS } from "./service";

/** A home with nothing in it, so no ~/.aws or gcloud file is ever read. */
const HOME = "/nonexistent/realm-cloud-spend-test-home";

const GCP_KEY = JSON.stringify({ type: "authorized_user", client_id: "cid", client_secret: "cs", refresh_token: "rt" });

type Items = Partial<Record<"realm-cloud-gcp" | "realm-cloud-aws" | "realm-cloud-blaxel", { account: string; comment?: string; secret: string }>>;

function keychain(items: Items): RunFile {
  return async (_cmd, args) => {
    const item = items[args[2] as keyof Items];
    if (!item) throw new Error("The specified item could not be found in the keychain.");
    if (args.includes("-w")) return { stdout: `${item.secret}\n` };
    return { stdout: `attributes:\n    "acct"<blob>="${item.account}"\n    "icmt"<blob>=${item.comment ? `"${item.comment}"` : "<NULL>"}\n` };
  };
}

const xml = (body: string) => `<?xml version="1.0"?>${body}`;

/** Every provider endpoint the service calls, answered from memory, with a count per kind of call. */
function cloud(opts: { gcpQueryStatus?: number } = {}) {
  const hits: string[] = [];
  const fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const body = String(init.body ?? "");
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    const hit = (name: string) => { hits.push(name); };
    if (url.host === "oauth2.googleapis.com") { hit("gcp:token"); return json({ access_token: "ya29", expires_in: 3600 }); }
    if (url.host === "compute.googleapis.com") { hit("gcp:instances"); return json({ items: { "zones/us-central1-a": { instances: [{ id: "1", name: "gce-1", status: "RUNNING", zone: "zones/us-central1-a", lastStartTimestamp: "2026-12-05T08:00:00Z" }] } } }); }
    if (url.pathname.endsWith("/datasets")) { hit("gcp:datasets"); return json({ datasets: [{ datasetReference: { datasetId: "billing" } }] }); }
    if (url.pathname.endsWith("/tables")) { hit("gcp:tables"); return json({ tables: [{ tableReference: { tableId: "gcp_billing_export_v1_ABC" } }] }); }
    if (url.pathname.endsWith("/queries")) {
      hit("gcp:query");
      return opts.gcpQueryStatus ? json({ error: { message: "Access Denied" } }, opts.gcpQueryStatus) : json({ jobComplete: true, rows: [{ f: [{ v: "USD" }, { v: "20.5" }] }] });
    }
    if (url.host === "sts.amazonaws.com") { hit("aws:sts"); return new Response(xml("<GetCallerIdentityResponse><GetCallerIdentityResult><Account>123456789012</Account></GetCallerIdentityResult></GetCallerIdentityResponse>")); }
    if (url.host.startsWith("ec2.") && body.includes("DescribeRegions")) { hit("aws:regions"); return new Response(xml("<DescribeRegionsResponse><regionInfo><item><regionName>us-east-1</regionName></item></regionInfo></DescribeRegionsResponse>")); }
    if (url.host.startsWith("ec2.")) { hit("aws:instances"); return new Response(xml("<DescribeInstancesResponse><reservationSet/></DescribeInstancesResponse>")); }
    if (url.host === "budgets.amazonaws.com") { hit("aws:budgets"); return json({ Budgets: [{ BudgetName: "Monthly", BudgetType: "COST", TimeUnit: "MONTHLY", CalculatedSpend: { ActualSpend: { Amount: "3", Unit: "USD" } } }] }); }
    if (url.host === "api.blaxel.ai" && url.pathname === "/v0/sandboxes") { hit("blaxel:sandboxes"); return json([{ metadata: { name: "sb" }, status: "DEPLOYED", state: "STANDBY" }]); }
    if (url.host === "api.blaxel.ai" && url.pathname.endsWith("/metrics")) { hit("blaxel:metrics"); return json({ summary: { totalCost: 1.25 } }); }
    throw new Error(`unexpected request ${input}`);
  }) as unknown as Fetch;
  const count = (name: string) => hits.filter((h) => h === name).length;
  return { fetch, hits, count };
}

function settingsMap() {
  const m = new Map<string, unknown>();
  return { get: (k: string) => m.get(k) ?? null, set: (k: string, v: unknown) => { m.set(k, v); }, map: m };
}

function setup(items: Items, opts: { gcpQueryStatus?: number; settings?: ReturnType<typeof settingsMap> } = {}) {
  const clock = { now: Date.parse("2026-12-05T12:00:00Z") };
  const net = cloud(opts);
  const settings = opts.settings ?? settingsMap();
  const service = new CloudSpendService({ settings, fetch: net.fetch, now: () => clock.now, env: {}, home: HOME, run: keychain(items) });
  return { service, net, settings, clock };
}

const ALL: Items = {
  "realm-cloud-gcp": { account: "proj-1", secret: GCP_KEY },
  "realm-cloud-aws": { account: "AKIAEXAMPLE", secret: "secret" },
  "realm-cloud-blaxel": { account: "charm", comment: "acc-1", secret: "bl_key" },
};

describe("CloudSpendService", () => {
  it("says Not set up, with its one command, for each provider without a credential, and calls nothing", async () => {
    const { service, net } = setup({});
    const snap = await service.snapshot();
    expect(snap.providers.map((p) => [p.provider, p.status])).toEqual([["gcp", "not-connected"], ["aws", "not-connected"], ["blaxel", "not-connected"]]);
    expect(snap.providers.map((p) => p.setupCommand?.split(" -s ")[1]?.split(" ")[0])).toEqual(["realm-cloud-gcp", "realm-cloud-aws", "realm-cloud-blaxel"]);
    expect(snap.machines).toEqual([]);
    expect(net.hits).toEqual([]);
  });

  it("reads one provider while the others stay not set up", async () => {
    const { service } = setup({ "realm-cloud-blaxel": ALL["realm-cloud-blaxel"] });
    const snap = await service.snapshot();
    expect(snap.providers.map((p) => p.status)).toEqual(["not-connected", "not-connected", "connected"]);
    expect(snap.providers[2]).toMatchObject({ account: "charm", spend: { amount: 1.25, source: "Blaxel billing metrics" } });
    expect(snap.machines).toEqual([expect.objectContaining({ provider: "blaxel", id: "sb", state: "down", status: "STANDBY" })]);
  });

  it("reads all three, running machines first", async () => {
    const { service } = setup(ALL);
    const snap = await service.snapshot();
    expect(snap.providers.map((p) => [p.provider, p.status, p.account, p.spend?.amount])).toEqual([
      ["gcp", "connected", "proj-1", 20.5],
      ["aws", "connected", "123456789012", 3],
      ["blaxel", "connected", "charm", 1.25],
    ]);
    expect(snap.machines.map((m) => [m.id, m.state])).toEqual([["gce-1", "up"], ["sb", "down"]]);
  });

  it("never re-runs the GCP query within a day, refresh or not, and keeps the answer across launches", async () => {
    const { service, net, settings, clock } = setup(ALL);
    await service.snapshot();
    expect(net.count("gcp:query")).toBe(1);

    clock.now += METERED_SPEND_TTL_MS - 60_000;
    const later = await service.snapshot(true);
    expect(net.count("gcp:query")).toBe(1);
    expect(later.providers[0]!.spend?.amount).toBe(20.5);
    // A refresh still re-reads what is free.
    expect(net.count("gcp:instances")).toBe(2);
    expect(net.count("aws:budgets")).toBe(2);

    const relaunched = setup(ALL, { settings });
    relaunched.clock.now = clock.now;
    await relaunched.service.snapshot(true);
    expect(relaunched.net.count("gcp:query")).toBe(0);

    clock.now += 2 * 60_000;
    await service.snapshot();
    expect(net.count("gcp:query")).toBe(2);
  });

  it("waits an hour after a failed GCP query before trying again", async () => {
    const { service, net, clock } = setup(ALL, { gcpQueryStatus: 403 });
    const first = await service.snapshot();
    expect(first.providers[0]).toMatchObject({ status: "connected", spend: null, spendNote: "Spend could not be read: Access Denied" });
    expect(net.count("gcp:query")).toBe(1);

    clock.now += FREE_SPEND_TTL_MS - 1;
    const again = await service.snapshot(true);
    expect(net.count("gcp:query")).toBe(1);
    expect(again.providers[0]!.spendNote).toBe("Spend could not be read: Access Denied");

    clock.now += 1;
    await service.snapshot(true);
    expect(net.count("gcp:query")).toBe(2);
  });

  it("caches machine lists for minutes and free spend for an hour, and refresh re-reads both", async () => {
    const { service, net, clock } = setup({ "realm-cloud-aws": ALL["realm-cloud-aws"] });
    await service.snapshot();
    clock.now += MACHINES_TTL_MS - 1;
    await service.snapshot();
    expect([net.count("aws:instances"), net.count("aws:budgets")]).toEqual([1, 1]);

    clock.now += 1;
    await service.snapshot();
    expect([net.count("aws:instances"), net.count("aws:budgets")]).toEqual([2, 1]);

    clock.now += FREE_SPEND_TTL_MS;
    await service.snapshot();
    expect(net.count("aws:budgets")).toBe(2);

    await service.snapshot(true);
    expect([net.count("aws:instances"), net.count("aws:budgets")]).toEqual([4, 3]);
  });

  it("shares one read between callers that ask at once", async () => {
    const { service, net } = setup({ "realm-cloud-blaxel": ALL["realm-cloud-blaxel"] });
    await Promise.all([service.snapshot(), service.snapshot()]);
    expect(net.count("blaxel:sandboxes")).toBe(1);
  });
});
