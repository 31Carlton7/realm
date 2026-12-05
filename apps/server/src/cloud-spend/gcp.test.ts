import { describe, expect, it } from "vitest";
import type { Fetch } from "./aws";
import { BILLING_QUERY_MAX_BYTES, billingQuery, gceMachines, gcpBillingSpend, invoiceMonth } from "./gcp";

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
