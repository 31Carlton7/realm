import type { CloudMachine, CloudMachineState, CloudSpendFigure } from "@realm/contracts";
import { signAws, type AwsCredentials } from "./aws-sigv4";
import { child, children, find, parseXml, text, type XmlNode } from "./xml";

/**
 * AWS, read only: STS for the account id, Cost Explorer and AWS Budgets for spend, EC2 for machines.
 *
 * Everything here is free except Cost Explorer, which bills $0.01 a request, so the service calls it
 * at most a few times a day. Budgets is the free fallback where Cost Explorer is refused.
 */
export type Fetch = typeof fetch;

class AwsApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

type Ctx = { credentials: AwsCredentials; fetch: Fetch; now: () => Date };

async function send(ctx: Ctx, req: { url: string; region: string; service: string; headers: Record<string, string>; body: string }): Promise<string> {
  const headers = signAws({ method: "POST", ...req, credentials: ctx.credentials, now: ctx.now() });
  const res = await ctx.fetch(req.url, { method: "POST", headers, body: req.body });
  const body = await res.text();
  if (!res.ok) {
    const code = /<Code>([^<]+)<\/Code>/.exec(body)?.[1] ?? /"__type"\s*:\s*"(?:[^"#]*#)?([^"]+)"/.exec(body)?.[1] ?? `HTTP ${res.status}`;
    const msg = /<Message>([^<]+)<\/Message>/.exec(body)?.[1] ?? /"[Mm]essage"\s*:\s*"([^"]+)"/.exec(body)?.[1] ?? body.slice(0, 200);
    throw new AwsApiError(res.status, code, msg);
  }
  return body;
}

const query = (ctx: Ctx, host: string, region: string, service: string, params: Record<string, string>) =>
  send(ctx, {
    url: `https://${host}/`, region, service,
    headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
    body: new URLSearchParams(params).toString(),
  }).then(parseXml);

export async function awsAccountId(ctx: Ctx): Promise<string> {
  const doc = await query(ctx, "sts.amazonaws.com", "us-east-1", "sts", { Action: "GetCallerIdentity", Version: "2011-06-15" });
  const account = text(find(doc, "GetCallerIdentityResult"), "Account");
  if (!account) throw new AwsApiError(200, "BadResponse", "STS answered without an account id");
  return account;
}

type Budget = {
  BudgetName: string;
  BudgetType: string;
  TimeUnit?: string;
  CostFilters?: Record<string, unknown>;
  FilterExpression?: unknown;
  TimePeriod?: { Start?: number; End?: number };
  CalculatedSpend?: { ActualSpend?: { Amount: string; Unit: string } };
};

/**
 * The account's spend this period, from the cost budget that covers the most: a monthly COST budget
 * with no filter first, since a filtered one only counts part of the bill. Null when the account has
 * no cost budget at all.
 */
export async function awsBudgetSpend(ctx: Ctx, accountId: string): Promise<CloudSpendFigure | null> {
  const budgets: Budget[] = [];
  let next: string | undefined;
  do {
    const body = await send(ctx, {
      url: "https://budgets.amazonaws.com/", region: "us-east-1", service: "budgets",
      headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": "AWSBudgetServiceGateway.DescribeBudgets" },
      body: JSON.stringify({ AccountId: accountId, ...(next ? { NextToken: next } : {}) }),
    });
    const page = JSON.parse(body) as { Budgets?: Budget[]; NextToken?: string };
    budgets.push(...(page.Budgets ?? []));
    next = page.NextToken || undefined;
  } while (next);

  const unfiltered = (b: Budget) => !b.FilterExpression && Object.keys(b.CostFilters ?? {}).length === 0;
  const withSpend = budgets.filter((b) => b.BudgetType === "COST" && b.CalculatedSpend?.ActualSpend);
  const pick = withSpend.find((b) => unfiltered(b) && b.TimeUnit === "MONTHLY")
    ?? withSpend.find(unfiltered)
    ?? withSpend[0];
  if (!pick) return null;
  const spend = pick.CalculatedSpend!.ActualSpend!;
  const now = ctx.now();
  return {
    amount: Number(spend.Amount),
    currency: spend.Unit,
    // TimePeriod.Start is epoch seconds on the wire.
    periodStart: pick.TimePeriod?.Start ? pick.TimePeriod.Start * 1000 : Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
    asOf: now.getTime(),
    source: `AWS Budgets: ${pick.BudgetName}${unfiltered(pick) ? "" : " (filtered)"}`,
  };
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** What Cost Explorer's DataUnavailableException means, which it answers for up to a day after it is
 *  turned on. */
export const COST_EXPLORER_NOT_READY = "Cost Explorer has no data for this account yet. AWS takes up to a day to prepare it after Cost Explorer is turned on, and Realm asks again in a few hours.";

/**
 * Month-to-date cost from Cost Explorer: one GetCostAndUsage request ($0.01). Credits and refunds are
 * left out, so the figure is what the month used, which is what a credit is spent on.
 */
export async function awsCostExplorerSpend(ctx: Ctx): Promise<CloudSpendFigure | null> {
  const now = ctx.now();
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1);
  // End is exclusive, and must fall after Start on the 1st, so it is tomorrow.
  const end = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  const body = await send(ctx, {
    url: "https://ce.us-east-1.amazonaws.com/", region: "us-east-1", service: "ce",
    headers: { "content-type": "application/x-amz-json-1.1", "x-amz-target": "AWSInsightsIndexService.GetCostAndUsage" },
    body: JSON.stringify({
      TimePeriod: { Start: isoDay(start), End: isoDay(end) },
      Granularity: "MONTHLY",
      Metrics: ["UnblendedCost"],
      Filter: { Not: { Dimensions: { Key: "RECORD_TYPE", Values: ["Credit", "Refund"] } } },
    }),
  }).catch((e: unknown) => {
    if (e instanceof AwsApiError && e.code === "DataUnavailableException") throw new AwsApiError(e.status, e.code, COST_EXPLORER_NOT_READY);
    throw e;
  });
  const page = JSON.parse(body) as { ResultsByTime?: { Total?: { UnblendedCost?: { Amount: string; Unit: string } } }[] };
  const cost = page.ResultsByTime?.[0]?.Total?.UnblendedCost;
  if (!cost) return null;
  return { amount: Number(cost.Amount), currency: cost.Unit, periodStart: start, asOf: now.getTime(), source: "AWS Cost Explorer, before credits" };
}

export async function awsRegions(ctx: Ctx, home: string): Promise<string[]> {
  const doc = await query(ctx, `ec2.${home}.amazonaws.com`, home, "ec2", { Action: "DescribeRegions", Version: "2016-11-15" });
  return children(find(doc, "regionInfo"), "item").map((r) => text(r, "regionName")).filter((r): r is string => !!r);
}

const EC2_STATE: Record<string, CloudMachineState> = {
  running: "up", pending: "changing", stopping: "changing", "shutting-down": "changing", stopped: "down",
};

export function ec2Machines(doc: XmlNode, region: string): CloudMachine[] {
  const out: CloudMachine[] = [];
  for (const reservation of children(find(doc, "reservationSet"), "item")) {
    for (const inst of children(child(reservation, "instancesSet"), "item")) {
      const id = text(inst, "instanceId");
      const status = text(child(inst, "instanceState"), "name") ?? "unknown";
      const state = EC2_STATE[status];
      if (!id || !state) continue;
      const nameTag = children(child(inst, "tagSet"), "item").find((t) => text(t, "key") === "Name");
      const launched = text(inst, "launchTime");
      out.push({
        provider: "aws", kind: "vm", id,
        name: (nameTag && text(nameTag, "value")) || id,
        region: text(child(inst, "placement"), "availabilityZone") ?? region,
        state, status,
        // launchTime is the latest start, so it is the uptime's origin after a stop and start too.
        upSince: state === "up" && launched ? Date.parse(launched) : null,
      });
    }
  }
  return out;
}

export async function awsInstances(ctx: Ctx, region: string): Promise<CloudMachine[]> {
  const out: CloudMachine[] = [];
  let token: string | null = null;
  do {
    const params: Record<string, string> = {
      Action: "DescribeInstances", Version: "2016-11-15", MaxResults: "1000",
      "Filter.1.Name": "instance-state-name",
      ...Object.fromEntries(Object.keys(EC2_STATE).map((s, i) => [`Filter.1.Value.${i + 1}`, s])),
    };
    if (token) params.NextToken = token;
    const doc = await query(ctx, `ec2.${region}.amazonaws.com`, region, "ec2", params);
    out.push(...ec2Machines(doc, region));
    token = text(find(doc, "DescribeInstancesResponse"), "nextToken") || null;
  } while (token);
  return out;
}
