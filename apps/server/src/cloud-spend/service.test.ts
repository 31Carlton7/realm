import { describe, expect, it } from "vitest";
import { COST_EXPLORER_NOT_READY, type Fetch } from "./aws";
import { keychainService, type RunFile } from "./keychain";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { defaultRealmHome } from "../paths";
import { COST_EXPLORER_TTL_MS, CloudSpendService, FREE_SPEND_TTL_MS, MACHINES_TTL_MS, METERED_SPEND_TTL_MS } from "./service";

/** A home with nothing in it, so no ~/.aws or gcloud file is ever read. */
const HOME = "/nonexistent/realm-cloud-spend-test-home";

const GCP_KEY = JSON.stringify({ type: "authorized_user", client_id: "cid", client_secret: "cs", refresh_token: "rt" });

type Items = Partial<Record<string, { account: string; comment?: string; secret: string }>>;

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
type NetOpts = { gcpQueryStatus?: number; ceStatus?: number; ceNotReady?: boolean; noBudget?: boolean; noExportTable?: boolean; awaitingTable?: boolean; emptyMonth?: boolean; staleProject?: boolean };

function cloud(opts: NetOpts = {}) {
  const hits: string[] = [];
  const fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const body = String(init.body ?? "");
    const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
    const hit = (name: string) => { hits.push(name); };
    if (url.host === "oauth2.googleapis.com") { hit("gcp:token"); return json({ access_token: "ya29", expires_in: 3600 }); }
    if (url.host === "compute.googleapis.com" && url.pathname.includes("/proj-closed/")) { hit("gcp:instances"); return json({ error: { message: "Compute Engine API has not been used" } }, 403); }
    if (url.host === "compute.googleapis.com") { hit("gcp:instances"); return json({ items: { "zones/us-central1-a": { instances: [{ id: "1", name: "gce-1", status: "RUNNING", zone: "zones/us-central1-a", lastStartTimestamp: "2026-12-05T08:00:00Z" }] } } }); }
    if (url.host === "cloudbilling.googleapis.com" && url.pathname.endsWith("/billingInfo")) {
      hit("gcp:billingInfo");
      return opts.staleProject ? json({ error: { message: "The caller does not have permission" } }, 403) : json({ billingAccountName: "billingAccounts/AAAAAA-BBBBBB-CCCCCC" });
    }
    if (url.host === "cloudbilling.googleapis.com" && url.pathname === "/v1/billingAccounts") {
      hit("gcp:billingAccounts");
      return json({ billingAccounts: [{ name: "billingAccounts/AAAAAA-BBBBBB-CCCCCC", displayName: "Credits account", open: true }] });
    }
    if (url.host === "cloudbilling.googleapis.com" && url.pathname.endsWith("/projects")) {
      hit("gcp:linkedProjects");
      const ids = opts.staleProject ? ["proj-a", "proj-closed"] : ["proj-1"];
      return json({ projectBillingInfo: ids.map((projectId) => ({ projectId, billingEnabled: true })) });
    }
    if (url.host === "cloudbilling.googleapis.com") { hit("gcp:billingAccount"); return json({ displayName: "Credits account" }); }
    if (url.pathname.endsWith("/datasets/billing")) { hit("gcp:dataset"); return json({ access: [{ role: "OWNER", userByEmail: "billing-export-bigquery@system.gserviceaccount.com" }] }); }
    if (opts.awaitingTable && url.pathname.endsWith("/tables")) { hit("gcp:tables"); return json({}); }
    if (url.pathname.endsWith("/datasets")) { hit("gcp:datasets"); return json(opts.noExportTable ? {} : { datasets: [{ datasetReference: { datasetId: "billing" } }] }); }
    if (url.pathname.endsWith("/tables")) { hit("gcp:tables"); return json({ tables: [{ tableReference: { tableId: "gcp_billing_export_v1_AAAAAA_BBBBBB_CCCCCC" } }] }); }
    if (url.pathname.endsWith("/queries")) {
      hit("gcp:query");
      if (opts.emptyMonth) return json({ jobComplete: true });
      return opts.gcpQueryStatus ? json({ error: { message: "Access Denied" } }, opts.gcpQueryStatus) : json({ jobComplete: true, rows: [{ f: [{ v: "USD" }, { v: "20.5" }] }] });
    }
    if (url.host === "sts.amazonaws.com") { hit("aws:sts"); return new Response(xml("<GetCallerIdentityResponse><GetCallerIdentityResult><Account>123456789012</Account></GetCallerIdentityResult></GetCallerIdentityResponse>")); }
    if (url.host.startsWith("ec2.") && body.includes("DescribeRegions")) { hit("aws:regions"); return new Response(xml("<DescribeRegionsResponse><regionInfo><item><regionName>us-east-1</regionName></item></regionInfo></DescribeRegionsResponse>")); }
    if (url.host.startsWith("ec2.")) { hit("aws:instances"); return new Response(xml("<DescribeInstancesResponse><reservationSet/></DescribeInstancesResponse>")); }
    if (url.host === "ce.us-east-1.amazonaws.com") {
      hit("aws:ce");
      if (opts.ceNotReady) return json({ __type: "com.amazon.insights.cloudcost.exception#DataUnavailableException", Message: "Data is not available. Please try to adjust the time period. If just enabled Cost Explorer, data might not be ingested yet" }, 400);
      return opts.ceStatus
        ? json({ __type: "AccessDeniedException", Message: "not authorized to perform ce:GetCostAndUsage" }, opts.ceStatus)
        : json({ ResultsByTime: [{ Total: { UnblendedCost: { Amount: "8.5", Unit: "USD" } } }] });
    }
    if (url.host === "budgets.amazonaws.com") { hit("aws:budgets"); return json({ Budgets: opts.noBudget ? [] : [{ BudgetName: "Monthly", BudgetType: "COST", TimeUnit: "MONTHLY", CalculatedSpend: { ActualSpend: { Amount: "3", Unit: "USD" } } }] }); }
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

function setup(items: Items, opts: NetOpts & { settings?: ReturnType<typeof settingsMap>; home?: string; realmHome?: string; env?: NodeJS.ProcessEnv; run?: RunFile; disconnected?: (provider: string, account: string | null) => boolean } = {}) {
  const clock = { now: Date.parse("2026-12-05T12:00:00Z") };
  const net = cloud(opts);
  const settings = opts.settings ?? settingsMap();
  const service = new CloudSpendService({ settings, fetch: net.fetch, now: () => clock.now, env: opts.env ?? {}, home: opts.home ?? HOME, realmHome: opts.realmHome ?? defaultRealmHome(), run: opts.run ?? keychain(items), disconnected: opts.disconnected });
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
      ["aws", "connected", "123456789012", 8.5],
      ["blaxel", "connected", "charm", 1.25],
    ]);
    expect(snap.machines.map((m) => [m.id, m.state])).toEqual([["gce-1", "up"], ["sb", "down"]]);
    expect(snap.providers[0]).toMatchObject({ billingAccount: "Credits account", creditNote: expect.stringMatching(/no API that reports credit balances/) });
  });

  it("says the export is on and waiting when its dataset has no table yet, and runs no query", async () => {
    const { service, net } = setup({ "realm-cloud-gcp": ALL["realm-cloud-gcp"] }, { awaitingTable: true });
    const gcp = (await service.snapshot()).providers[0]!;
    expect(gcp).toMatchObject({ status: "connected", spend: null, spendNote: expect.stringMatching(/^Billing export to BigQuery is on, but has no data/) });
    expect(net.count("gcp:query")).toBe(0);
  });

  it("does not call the export off when its table has nothing for this month, cached answer included", async () => {
    const { service, net } = setup({ "realm-cloud-gcp": ALL["realm-cloud-gcp"] }, { emptyMonth: true });
    for (let i = 0; i < 2; i++) {
      expect((await service.snapshot()).providers[0]!.spendNote).toMatch(/^Billing export to BigQuery is on, but has no data/);
    }
    expect(net.count("gcp:query")).toBe(1);
  });

  it("says plainly that the BigQuery export is off, with no spend figure, rather than $0", async () => {
    const { service, net } = setup({ "realm-cloud-gcp": ALL["realm-cloud-gcp"] }, { noExportTable: true });
    const gcp = (await service.snapshot()).providers[0]!;
    expect(gcp).toMatchObject({ status: "connected", billingAccount: "Credits account", spend: null, credit: null });
    expect(gcp.spendNote).toMatch(/^Billing export to BigQuery is off, so spend is unknown\. Turn on .*BigQuery export.* for Credits account/);
    expect(net.count("gcp:query")).toBe(0);
  });

  it("finds the billing account from the list when gcloud's project is stale, and reads every project billed to it", async () => {
    const { service, net } = setup({ "realm-cloud-gcp": { account: "stale-project", secret: GCP_KEY } }, { staleProject: true, noExportTable: true });
    const gcp = (await service.snapshot()).providers[0]!;
    expect(gcp).toMatchObject({ status: "connected", account: "2 projects", billingAccount: "Credits account", spend: null });
    expect(gcp.spendNote).toMatch(/^Billing export to BigQuery is off/);
    expect(net.count("gcp:datasets")).toBe(4); // each project: once for the table, once for a pending export
    // One project's Compute refused; the other's machine still shows.
    expect((await service.snapshot()).machines.map((m) => m.id)).toEqual(["gce-1"]);
  });

  it("takes AWS spend from Cost Explorer at most every six hours, refresh or relaunch, failures included", async () => {
    const aws = { "realm-cloud-aws": ALL["realm-cloud-aws"] };
    const { service, net, settings, clock } = setup(aws);
    expect((await service.snapshot()).providers[1]!.spend).toMatchObject({ amount: 8.5, source: "AWS Cost Explorer, before credits" });
    clock.now += COST_EXPLORER_TTL_MS - 60_000;
    expect((await service.snapshot(true)).providers[1]!.spend?.amount).toBe(8.5);
    expect(net.count("aws:ce")).toBe(1);
    // Budgets is free, so a refresh still reads it.
    expect(net.count("aws:budgets")).toBe(2);

    const relaunched = setup(aws, { settings });
    relaunched.clock.now = clock.now;
    expect((await relaunched.service.snapshot(true)).providers[1]!.spend?.amount).toBe(8.5);
    expect(relaunched.net.count("aws:ce")).toBe(0);

    clock.now += 60_000;
    await service.snapshot();
    expect(net.count("aws:ce")).toBe(2);
  });

  it("falls back to Budgets when Cost Explorer is refused, and does not ask again for six hours", async () => {
    const aws = { "realm-cloud-aws": ALL["realm-cloud-aws"] };
    const { service, net, settings, clock } = setup(aws, { ceStatus: 400 });
    expect((await service.snapshot()).providers[1]!.spend).toMatchObject({ amount: 3, source: "AWS Budgets: Monthly" });
    const relaunched = setup(aws, { settings, ceStatus: 400 });
    relaunched.clock.now = clock.now + COST_EXPLORER_TTL_MS - 1;
    expect((await relaunched.service.snapshot(true)).providers[1]!.spend?.source).toBe("AWS Budgets: Monthly");
    expect(net.count("aws:ce") + relaunched.net.count("aws:ce")).toBe(1);
  });

  it("says plainly that Cost Explorer has no data yet while AWS prepares it, cached answer included", async () => {
    const aws = { "realm-cloud-aws": ALL["realm-cloud-aws"] };
    const { service, net, settings, clock } = setup(aws, { ceNotReady: true, noBudget: true });
    const reading = (await service.snapshot()).providers[1]!;
    expect(reading).toMatchObject({ status: "connected", spend: null, error: null, spendNote: COST_EXPLORER_NOT_READY });
    const relaunched = setup(aws, { settings, ceNotReady: true, noBudget: true });
    relaunched.clock.now = clock.now + 60_000;
    expect((await relaunched.service.snapshot()).providers[1]!.spendNote).toBe(COST_EXPLORER_NOT_READY);
    expect(net.count("aws:ce") + relaunched.net.count("aws:ce")).toBe(1);
  });

  it("gives back the AWS credit the user entered, and clears it", async () => {
    const { service } = setup({ "realm-cloud-aws": ALL["realm-cloud-aws"] });
    expect((await service.snapshot()).providers[1]!.credit).toBeNull();
    service.setCredit("aws", 500);
    expect((await service.snapshot()).providers[1]!.credit).toEqual({ amount: 500, currency: "USD" });
    service.setCredit("aws", null);
    expect((await service.snapshot()).providers[1]!.credit).toBeNull();
  });

  it("reads Blaxel with the bl CLI's sign-in, and says when it has expired instead of calling", async () => {
    const home = tempDir("realm-bl-service-");
    const expiry = Date.parse("2026-12-05T13:00:00Z");
    const jwt = `h.${Buffer.from(JSON.stringify({ exp: expiry / 1000 })).toString("base64url")}.s`;
    mkdirSync(join(home, ".blaxel"));
    writeFileSync(join(home, ".blaxel", "config.yaml"), `context:\n  workspace: charm\nworkspaces:\n- name: charm\n  credentials:\n    access_token: ${jwt}\n`);
    const { service, net, clock } = setup({}, { home });
    expect((await service.snapshot()).providers[2]).toMatchObject({ status: "connected", account: "charm" });
    expect(net.count("blaxel:sandboxes")).toBe(1);

    clock.now = expiry;
    expect((await service.snapshot(true)).providers[2]).toMatchObject({ status: "error", error: expect.stringMatching(/sign-in has expired/) });
    expect(net.count("blaxel:sandboxes")).toBe(1);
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

/** The keychain stand-in, plus `security delete-generic-password`, which removes the item from `items`
 *  and answers exit 44 once there is none. Every call is kept. */
function deletingKeychain(items: Items) {
  const calls: string[][] = [];
  const read = keychain(items);
  const run: RunFile = async (cmd, args) => {
    calls.push([cmd, ...args]);
    if (args[0] !== "delete-generic-password") return read(cmd, args);
    const service = args[2] as keyof Items;
    if (!items[service]) throw Object.assign(new Error("The specified item could not be found in the keychain."), { code: 44 });
    delete items[service];
    return { stdout: "" };
  };
  return { run, calls, deletes: () => calls.filter((c) => c[1] === "delete-generic-password") };
}

describe("CloudSpendService.disconnect", () => {
  it("marks a reading realmKey only when the credential is Realm's own Keychain item", async () => {
    const home = tempDir("realm-cloud-spend-bl-");
    mkdirSync(join(home, ".blaxel"), { recursive: true });
    writeFileSync(join(home, ".blaxel", "config.yaml"), "context:\n  workspace: from-cli\nworkspaces:\n- name: from-cli\n  credentials:\n    access_token: tok\n");
    const { service } = setup({ "realm-cloud-gcp": ALL["realm-cloud-gcp"] }, { home });
    const snap = await service.snapshot();
    expect(snap.providers.map((p) => [p.provider, p.status, p.realmKey])).toEqual([["gcp", "connected", true], ["aws", "not-connected", false], ["blaxel", "connected", false]]);
    expect(snap.providers.map((p) => p.keyName)).toEqual(["realm-cloud-gcp", null, null]);
  });

  it("hides AWS's realmKey without REALM_AWS_HOSTS=1, fixture included, and refuses to delete its item", async () => {
    const items = { ...ALL };
    const kc = deletingKeychain(items);
    const { service } = setup(items, { run: kc.run });
    expect((await service.snapshot()).providers.find((p) => p.provider === "aws")).toMatchObject({ realmKey: false, keyName: null });
    await expect(service.disconnect("aws")).rejects.toThrow(/cannot disconnect aws/);
    expect(kc.deletes()).toEqual([]);
    expect(items["realm-cloud-aws"]).toBeDefined();

    const on = setup({ ...ALL }, { env: { REALM_AWS_HOSTS: "1" } });
    expect((await on.service.snapshot()).providers.find((p) => p.provider === "aws")).toMatchObject({ realmKey: true, keyName: "realm-cloud-aws" });
  });

  it("deletes only realm-cloud-gcp, forgets the cached spend, and the next read is not connected", async () => {
    const items = { ...ALL };
    const kc = deletingKeychain(items);
    const { service, settings, net } = setup(items, { run: kc.run });
    settings.set("cloud.gcp.project", "proj-1");
    expect((await service.snapshot()).providers[0]).toMatchObject({ status: "connected", realmKey: true, spend: { amount: 20.5 } });
    expect(settings.get("cloud.gcp.spendCache")).not.toBeNull();

    await service.disconnect("gcp");
    expect(kc.deletes()).toEqual([
      ["/usr/bin/security", "delete-generic-password", "-s", "realm-cloud-gcp"],
      ["/usr/bin/security", "delete-generic-password", "-s", "realm-cloud-gcp"],
    ]);
    expect(Object.keys(items)).toEqual(["realm-cloud-aws", "realm-cloud-blaxel"]);
    expect(settings.get("cloud.gcp.spendCache")).toBeNull();
    expect(settings.get("cloud.gcp.project")).toBe("proj-1");

    const before = net.count("gcp:instances");
    const snap = await service.snapshot();
    expect(snap.providers.map((p) => [p.provider, p.status])).toEqual([["gcp", "not-connected"], ["aws", "connected"], ["blaxel", "connected"]]);
    expect(snap.machines.some((m) => m.provider === "gcp")).toBe(false);
    expect(net.count("gcp:instances")).toBe(before);
  });

  it("with the flag, deletes realm-cloud-aws and the credit typed in for it", async () => {
    const items = { ...ALL };
    const kc = deletingKeychain(items);
    const { service, settings } = setup(items, { run: kc.run, env: { REALM_AWS_HOSTS: "1" } });
    service.setCredit("aws", 500);
    await service.snapshot();
    await service.disconnect("aws");
    expect(kc.deletes().every((c) => c[3] === "realm-cloud-aws")).toBe(true);
    expect(settings.get("cloud.aws.credit")).toBeNull();
    expect((await service.snapshot()).providers[1]).toMatchObject({ provider: "aws", status: "not-connected", credit: null, realmKey: false });
  });

  it("reports a delete the Keychain refused, rather than calling it done", async () => {
    const run: RunFile = async (_cmd, args) => {
      if (args[0] === "delete-generic-password") throw Object.assign(new Error("User interaction is not allowed."), { code: 36 });
      return keychain(ALL)(_cmd, args);
    };
    const { service } = setup({}, { run });
    await expect(service.disconnect("blaxel")).rejects.toThrow(/User interaction is not allowed/);
  });
});

describe("CloudSpendService in a home other than the default", () => {
  const REAL = { ...ALL };

  it("disconnects only its own item, and the default home's items are all still there", async () => {
    const realmHome = tempDir("realm-cloud-spend-scratch-");
    const own = keychainService("realm-cloud-gcp", realmHome);
    const items: Items = { ...REAL, [own]: ALL["realm-cloud-gcp"] };
    const kc = deletingKeychain(items);
    const { service } = setup(items, { run: kc.run, realmHome });
    expect(own).toMatch(/^realm-cloud-gcp-[0-9a-f]{8}$/);
    expect((await service.snapshot()).providers[0]).toMatchObject({ provider: "gcp", status: "connected", realmKey: true, keyName: own });

    await service.disconnect("gcp");
    expect(kc.deletes().map((c) => c[3])).toEqual([own, own]);
    expect(Object.keys(items)).toEqual(Object.keys(REAL));
  });

  it("reads none of the default home's items, and its commands name its own items", async () => {
    const realmHome = tempDir("realm-cloud-spend-scratch-");
    const kc = deletingKeychain({ ...REAL });
    const { service, net } = setup({}, { run: kc.run, realmHome });
    const snap = await service.snapshot();
    expect(snap.providers.map((p) => [p.provider, p.status, p.realmKey])).toEqual([["gcp", "not-connected", false], ["aws", "not-connected", false], ["blaxel", "not-connected", false]]);
    expect(snap.providers.map((p) => p.setupCommand?.split(" -s ")[1]?.split(" ")[0]))
      .toEqual(["realm-cloud-gcp", "realm-cloud-aws", "realm-cloud-blaxel"].map((s) => keychainService(s, realmHome)));
    expect(kc.calls.every((c) => c[3] !== "realm-cloud-gcp" && c[3] !== "realm-cloud-aws" && c[3] !== "realm-cloud-blaxel")).toBe(true);
    expect(net.hits).toEqual([]);
  });
});

describe("CloudSpendService with a disconnected CLI account", () => {
  it("names the bl workspace disconnected in Settings and reads nothing with it, while Realm's own key still reads", async () => {
    const home = tempDir("realm-cloud-spend-bl-");
    mkdirSync(join(home, ".blaxel"), { recursive: true });
    writeFileSync(join(home, ".blaxel", "config.yaml"), "context:\n  workspace: from-cli\nworkspaces:\n- name: from-cli\n  credentials:\n    access_token: tok\n");
    const off = (provider: string, account: string | null) => provider === "blaxel" && account === "from-cli";
    const cli = setup({}, { home, disconnected: off });
    const snap = await cli.service.snapshot();
    expect(snap.providers.find((p) => p.provider === "blaxel")).toMatchObject({ status: "not-connected", account: "from-cli", setup: "Disconnected in Settings ▸ Devices", setupCommand: null });
    expect(snap.machines.some((m) => m.provider === "blaxel")).toBe(false);
    expect(cli.net.count("blaxel:sandboxes")).toBe(0);

    const key = setup({ "realm-cloud-blaxel": ALL["realm-cloud-blaxel"] }, { home, disconnected: () => true });
    expect((await key.service.snapshot()).providers.find((p) => p.provider === "blaxel")).toMatchObject({ status: "connected", realmKey: true });
  });
});
