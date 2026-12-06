import { describe, expect, it } from "vitest";
import { signAws } from "./aws-sigv4";
import { awsBudgetSpend, awsCostExplorerSpend, awsInstances, ec2Machines, type Fetch } from "./aws";
import { parseXml } from "./xml";

const credentials = { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY" };

describe("signAws", () => {
  // The worked example in AWS's "Create a signed AWS API request" guide (IAM ListUsers).
  it("reproduces AWS's published example signature", () => {
    const headers = signAws({
      method: "GET",
      url: "https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08",
      region: "us-east-1",
      service: "iam",
      headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
      body: "",
      credentials,
      now: new Date("2015-08-30T12:36:00Z"),
    });
    expect(headers["x-amz-date"]).toBe("20150830T123600Z");
    expect(headers.authorization).toBe(
      "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request, "
      + "SignedHeaders=content-type;host;x-amz-date, "
      + "Signature=5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7",
    );
  });

  it("signs a session token when there is one", () => {
    const headers = signAws({
      method: "POST", url: "https://sts.amazonaws.com/", region: "us-east-1", service: "sts",
      headers: {}, body: "", credentials: { ...credentials, sessionToken: "tok" }, now: new Date(0),
    });
    expect(headers["x-amz-security-token"]).toBe("tok");
    expect(headers.authorization).toContain("SignedHeaders=host;x-amz-date;x-amz-security-token,");
  });
});

const EC2_PAGE = (items: string, next = "") => `<?xml version="1.0" encoding="UTF-8"?>
<DescribeInstancesResponse xmlns="http://ec2.amazonaws.com/doc/2016-11-15/">
  <requestId>r</requestId>
  <reservationSet>${items}</reservationSet>
  ${next ? `<nextToken>${next}</nextToken>` : ""}
</DescribeInstancesResponse>`;

const instance = (id: string, state: string, extra = "") => `<item><instancesSet><item>
  <instanceId>${id}</instanceId>
  <instanceState><code>16</code><name>${state}</name></instanceState>
  <launchTime>2026-12-05T08:00:00.000Z</launchTime>
  <placement><availabilityZone>us-west-2a</availabilityZone></placement>
  ${extra}
</item></instancesSet></item>`;

describe("ec2Machines", () => {
  it("maps each instance state and takes the Name tag, uptime only while running", () => {
    const doc = parseXml(EC2_PAGE([
      instance("i-1", "running", "<tagSet><item><key>Owner</key><value>x</value></item><item><key>Name</key><value>agent &amp; box</value></item></tagSet>"),
      instance("i-2", "stopped"),
      instance("i-3", "pending"),
      instance("i-4", "terminated"),
    ].join("")));
    expect(ec2Machines(doc, "us-west-2")).toEqual([
      { provider: "aws", kind: "vm", id: "i-1", name: "agent & box", region: "us-west-2a", state: "up", status: "running", upSince: Date.parse("2026-12-05T08:00:00Z") },
      { provider: "aws", kind: "vm", id: "i-2", name: "i-2", region: "us-west-2a", state: "down", status: "stopped", upSince: null },
      { provider: "aws", kind: "vm", id: "i-3", name: "i-3", region: "us-west-2a", state: "changing", status: "pending", upSince: null },
    ]);
  });

  it("follows nextToken across pages", async () => {
    const bodies: string[] = [];
    const fetch = (async (_url: string, init: RequestInit) => {
      bodies.push(String(init.body));
      const page = bodies.length === 1 ? EC2_PAGE(instance("i-1", "running"), "abc") : EC2_PAGE(instance("i-2", "running"));
      return new Response(page, { status: 200 });
    }) as unknown as Fetch;
    const machines = await awsInstances({ credentials, fetch, now: () => new Date(0) }, "us-west-2");
    expect(machines.map((m) => m.id)).toEqual(["i-1", "i-2"]);
    expect(bodies[0]).not.toContain("NextToken");
    expect(new URLSearchParams(bodies[1]).get("NextToken")).toBe("abc");
  });
});

type Budget = Record<string, unknown>;
const budget = (name: string, over: Budget = {}): Budget => ({
  BudgetName: name, BudgetType: "COST", TimeUnit: "MONTHLY", CostFilters: {},
  TimePeriod: { Start: 1764547200 },
  CalculatedSpend: { ActualSpend: { Amount: "12.5", Unit: "USD" } },
  ...over,
});

function budgetsFetch(pages: Budget[][]) {
  const calls: { url: string; target: string; body: Record<string, unknown> }[] = [];
  const fetch = (async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    calls.push({ url, target: headers["x-amz-target"]!, body });
    const i = calls.length - 1;
    return new Response(JSON.stringify({ Budgets: pages[i], ...(i < pages.length - 1 ? { NextToken: `p${i + 1}` } : {}) }));
  }) as unknown as Fetch;
  return { fetch, calls };
}

describe("awsBudgetSpend", () => {
  const ctx = (fetch: Fetch) => ({ credentials, fetch, now: () => new Date("2026-12-05T12:00:00Z") });

  it("picks the unfiltered monthly COST budget over usage, filtered and quarterly ones", async () => {
    const { fetch, calls } = budgetsFetch([
      [
        budget("Usage", { BudgetType: "USAGE", CalculatedSpend: { ActualSpend: { Amount: "999", Unit: "GB" } } }),
        budget("EC2 only", { CostFilters: { Service: ["Amazon Elastic Compute Cloud - Compute"] }, CalculatedSpend: { ActualSpend: { Amount: "3", Unit: "USD" } } }),
        budget("Quarterly", { TimeUnit: "QUARTERLY", CalculatedSpend: { ActualSpend: { Amount: "40", Unit: "USD" } } }),
      ],
      [budget("Monthly")],
    ]);
    const spend = await awsBudgetSpend(ctx(fetch), "123456789012");
    expect(spend).toEqual({
      amount: 12.5, currency: "USD", periodStart: 1764547200 * 1000,
      asOf: Date.parse("2026-12-05T12:00:00Z"), source: "AWS Budgets: Monthly",
    });
    expect(calls.map((c) => c.body)).toEqual([{ AccountId: "123456789012" }, { AccountId: "123456789012", NextToken: "p1" }]);
  });

  it("reads Budgets and never Cost Explorer", async () => {
    const { fetch, calls } = budgetsFetch([[budget("Monthly")]]);
    await awsBudgetSpend(ctx(fetch), "1");
    for (const c of calls) {
      expect(c.url).toBe("https://budgets.amazonaws.com/");
      expect(c.target).toBe("AWSBudgetServiceGateway.DescribeBudgets");
      expect(c.url).not.toMatch(/\bce\./);
    }
  });

  it("falls back to a filtered budget, saying so, and is null with no cost budget", async () => {
    const filtered = budgetsFetch([[budget("EC2", { FilterExpression: { Dimensions: {} } })]]);
    expect((await awsBudgetSpend(ctx(filtered.fetch), "1"))?.source).toBe("AWS Budgets: EC2 (filtered)");
    const none = budgetsFetch([[budget("Usage", { BudgetType: "USAGE" })]]);
    expect(await awsBudgetSpend(ctx(none.fetch), "1")).toBeNull();
  });
});

describe("awsCostExplorerSpend", () => {
  function ceFetch(answer: unknown) {
    const calls: { url: string; target: string; body: Record<string, unknown> }[] = [];
    const fetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, target: (init.headers as Record<string, string>)["x-amz-target"]!, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify(answer));
    }) as unknown as Fetch;
    return { fetch, calls };
  }

  it("asks for this month to date, before credits and refunds, in one request", async () => {
    const { fetch, calls } = ceFetch({ ResultsByTime: [{ Total: { UnblendedCost: { Amount: "18.6", Unit: "USD" } } }] });
    // The 1st: End must still fall after Start.
    const now = new Date("2026-12-01T05:00:00Z");
    const spend = await awsCostExplorerSpend({ credentials, fetch, now: () => now });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual({
      url: "https://ce.us-east-1.amazonaws.com/",
      target: "AWSInsightsIndexService.GetCostAndUsage",
      body: {
        TimePeriod: { Start: "2026-12-01", End: "2026-12-02" },
        Granularity: "MONTHLY",
        Metrics: ["UnblendedCost"],
        Filter: { Not: { Dimensions: { Key: "RECORD_TYPE", Values: ["Credit", "Refund"] } } },
      },
    });
    expect(spend).toEqual({ amount: 18.6, currency: "USD", periodStart: Date.UTC(2026, 11, 1), asOf: now.getTime(), source: "AWS Cost Explorer, before credits" });
  });

  it("is null when Cost Explorer has no result for the month", async () => {
    const { fetch } = ceFetch({ ResultsByTime: [] });
    expect(await awsCostExplorerSpend({ credentials, fetch, now: () => new Date("2026-12-05T12:00:00Z") })).toBeNull();
  });
});
