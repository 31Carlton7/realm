import { describe, expect, it } from "vitest";
import type { Fetch } from "./aws";
import { BILLING_QUERY_MAX_BYTES, billingQuery, findBillingTable, gceMachines, gcpBillingAccount, gcpBillingSpend, gcpInstances, invoiceMonth } from "./gcp";

const TABLE = "proj-1.billing.gcp_billing_export_v1_0123AB_CDEF45_6789GH";

function recorder(respond: (url: string) => unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(respond(url)), { status: 200 });
  }) as unknown as Fetch;
  return { fetch, calls };
}

describe("gcpBillingSpend", () => {
  // Dec 1 2026 03:00 UTC is still Nov 30 in Pacific time, which is the clock Google's invoice month runs on.
  const now = Date.parse("2026-12-01T03:00:00Z");

  it("sends one query, capped at maximumBytesBilled, for this invoice month", async () => {
    const { fetch, calls } = recorder(() => ({ jobComplete: true, rows: [{ f: [{ v: "USD" }, { v: "41.27" }] }] }));
    const spend = await gcpBillingSpend({ project: "proj-1", token: async () => "tok", fetch, now: () => now }, TABLE);

    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://bigquery.googleapis.com/bigquery/v2/projects/proj-1/queries");
    expect(calls[0]!.init.method).toBe("POST");
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      query: billingQuery(TABLE),
      useLegacySql: false,
      timeoutMs: 30_000,
      maximumBytesBilled: "1073741824",
      parameterMode: "NAMED",
      queryParameters: [{ name: "month", parameterType: { type: "STRING" }, parameterValue: { value: "202611" } }],
    });
    expect(BILLING_QUERY_MAX_BYTES).toBe(1024 ** 3);
    expect(spend).toEqual({
      amount: 41.27, currency: "USD", periodStart: Date.UTC(2026, 10, 1, 8), asOf: now, source: "BigQuery billing export",
    });
  });

  it("is null for a month with no rows yet, and refuses an unfinished job", async () => {
    const empty = recorder(() => ({ jobComplete: true, rows: [] }));
    expect(await gcpBillingSpend({ project: "p", token: async () => "t", fetch: empty.fetch, now: () => now }, TABLE)).toBeNull();
    const slow = recorder(() => ({ jobComplete: false }));
    await expect(gcpBillingSpend({ project: "p", token: async () => "t", fetch: slow.fetch, now: () => now }, TABLE)).rejects.toThrow(/did not finish/);
  });

  it("only queries a table named like a billing export", () => {
    expect(() => billingQuery("p.d.users`; DROP TABLE x; --")).toThrow(/Not a billing export table/);
    expect(billingQuery(TABLE)).toContain(`FROM \`${TABLE}\` WHERE invoice.month = @month`);
  });

  it("names the invoice month in Pacific time", () => {
    expect(invoiceMonth(Date.parse("2026-12-01T07:59:00Z"))).toBe("202611");
    expect(invoiceMonth(Date.parse("2026-12-01T08:00:00Z"))).toBe("202612");
  });
});

describe("gceMachines", () => {
  it("maps statuses and zones, with uptime from lastStartTimestamp only while running", () => {
    const machines = gceMachines({
      items: {
        "zones/us-central1-a": { instances: [
          { id: "1", name: "agent-a", status: "RUNNING", zone: "https://www.googleapis.com/compute/v1/projects/p/zones/us-central1-a", lastStartTimestamp: "2026-12-05T01:02:03.000-08:00" },
          { id: "2", name: "agent-b", status: "TERMINATED", zone: "projects/p/zones/us-central1-a", lastStartTimestamp: "2026-12-01T00:00:00Z" },
          { id: "3", name: "agent-c", status: "STAGING", zone: "projects/p/zones/us-central1-a" },
          { id: "4", name: "agent-d", status: "SUSPENDED", zone: "projects/p/zones/us-central1-a" },
        ] },
        "zones/europe-west1-b": {},
      },
    });
    expect(machines).toEqual([
      { provider: "gcp", kind: "vm", id: "agent-a", name: "agent-a", region: "us-central1-a", state: "up", status: "RUNNING", upSince: Date.parse("2026-12-05T09:02:03Z") },
      { provider: "gcp", kind: "vm", id: "agent-b", name: "agent-b", region: "us-central1-a", state: "down", status: "TERMINATED", upSince: null },
      { provider: "gcp", kind: "vm", id: "agent-c", name: "agent-c", region: "us-central1-a", state: "changing", status: "STAGING", upSince: null },
      { provider: "gcp", kind: "vm", id: "agent-d", name: "agent-d", region: "us-central1-a", state: "down", status: "SUSPENDED", upSince: null },
    ]);
  });
});

describe("gcpBillingAccount", () => {
  const ACCOUNT = "billingAccounts/0123AB-CDEF45-6789GH";
  /** Cloud Billing answered from a table of path → [status, body]. */
  function billing(routes: Record<string, [number, unknown]>) {
    const calls: string[] = [];
    const fetch = (async (url: string) => {
      const path = new URL(url).pathname.replace(/^\/v1\//, "");
      calls.push(path);
      const [status, body] = routes[path] ?? [404, { error: { message: `no route ${path}` } }];
      return new Response(JSON.stringify(body), { status });
    }) as unknown as Fetch;
    return { fetch, calls };
  }
  const ctx = (fetch: Fetch, project: string | null = "proj-1") => ({ project, token: async () => "tok", fetch, now: () => 0 });
  const linked = { projectBillingInfo: [{ projectId: "proj-1", billingEnabled: true }, { projectId: "proj-off", billingEnabled: false }, { projectId: "proj-2", billingEnabled: true }] };

  it("takes the project's billing account where the project can be read, by its display name, with the projects billed to it", async () => {
    const { fetch, calls } = billing({
      "projects/proj-1/billingInfo": [200, { billingAccountName: ACCOUNT, billingEnabled: true }],
      [ACCOUNT]: [200, { displayName: "Startup credits", open: true }],
      [`${ACCOUNT}/projects`]: [200, linked],
    });
    expect(await gcpBillingAccount(ctx(fetch))).toEqual({ id: "0123AB-CDEF45-6789GH", displayName: "Startup credits", projects: ["proj-1", "proj-2"] });
    expect(calls).not.toContain("billingAccounts");
  });

  it("falls back to the one open billing account when gcloud's project cannot be read", async () => {
    const { fetch } = billing({
      "projects/stale/billingInfo": [403, { error: { message: "The caller does not have permission" } }],
      billingAccounts: [200, { billingAccounts: [{ name: "billingAccounts/CLOSED", open: false }, { name: ACCOUNT, displayName: "Startup credits", open: true }] }],
      [`${ACCOUNT}/projects`]: [200, linked],
    });
    expect(await gcpBillingAccount(ctx(fetch, "stale"))).toEqual({ id: "0123AB-CDEF45-6789GH", displayName: "Startup credits", projects: ["proj-1", "proj-2"] });
    expect(await gcpBillingAccount(ctx(fetch, null))).toMatchObject({ id: "0123AB-CDEF45-6789GH" });
  });

  it("is null with no open billing account, and refuses to guess between several", async () => {
    const none = billing({ "projects/proj-1/billingInfo": [200, { billingEnabled: false }], billingAccounts: [200, {}] });
    expect(await gcpBillingAccount(ctx(none.fetch))).toBeNull();
    const two = billing({ billingAccounts: [200, { billingAccounts: [{ name: "billingAccounts/A", open: true }, { name: "billingAccounts/B", open: true }] }] });
    await expect(gcpBillingAccount(ctx(two.fetch, null))).rejects.toThrow(/2 billing accounts are open/);
  });
});

describe("findBillingTable", () => {
  const ctx = (fetch: Fetch) => ({ project: "proj-1", token: async () => "tok", fetch, now: () => 0 });

  it("picks the export table of the project's billing account over another account's", async () => {
    const { fetch } = recorder((url) => (url.endsWith("/datasets?all=true")
      ? { datasets: [{ datasetReference: { datasetId: "billing" } }] }
      : { tables: [{ tableReference: { tableId: "gcp_billing_export_v1_OTHER1_OTHER2_OTHER3" } }, { tableReference: { tableId: "gcp_billing_export_v1_0123AB_CDEF45_6789GH" } }] }));
    expect(await findBillingTable(ctx(fetch), "0123AB-CDEF45-6789GH")).toBe(TABLE);
  });

  it("is null when the project has no datasets, or its BigQuery API was never turned on", async () => {
    expect(await findBillingTable(ctx(recorder(() => ({})).fetch), "0123AB-CDEF45-6789GH")).toBeNull();
    const disabled = (async () => new Response(JSON.stringify({ error: { message: "BigQuery API has not been used in project", details: [{ reason: "SERVICE_DISABLED" }] } }), { status: 403 })) as unknown as Fetch;
    expect(await findBillingTable(ctx(disabled), null)).toBeNull();
    const denied = (async () => new Response(JSON.stringify({ error: { message: "Permission denied" } }), { status: 403 })) as unknown as Fetch;
    await expect(findBillingTable(ctx(denied), null)).rejects.toThrow("Permission denied");
  });
});

describe("gcpInstances", () => {
  it("lists none in a project where Compute Engine was never turned on, and still throws other refusals", async () => {
    const answer = (body: unknown) => (async () => new Response(JSON.stringify(body), { status: 403 })) as unknown as Fetch;
    const ctx = (fetch: Fetch) => ({ project: "proj-1", token: async () => "tok", fetch, now: () => 0 });
    expect(await gcpInstances(ctx(answer({ error: { message: "Compute Engine API has not been used", details: [{ reason: "SERVICE_DISABLED" }] } })))).toEqual([]);
    await expect(gcpInstances(ctx(answer({ error: { message: "Required 'compute.instances.list' permission" } })))).rejects.toThrow("compute.instances.list");
  });
});
