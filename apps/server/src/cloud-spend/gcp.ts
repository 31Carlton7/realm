import type { CloudMachine, CloudMachineState, CloudSpendFigure } from "@realm/contracts";
import type { Fetch } from "./aws";

/**
 * Google Cloud, read only: the BigQuery billing export for spend and Compute Engine for machines.
 *
 * The Budget API is not used for spend because a Budget carries no spent amount; Google reports
 * spend only through budget Pub/Sub messages and the billing export. The export is one SQL query a
 * day, billed by bytes scanned: well inside BigQuery's free monthly query allowance, and capped per
 * query by `maximumBytesBilled` so a table larger than expected fails rather than bills.
 */
export const BILLING_QUERY_MAX_BYTES = 1024 ** 3;
const BQ = "https://bigquery.googleapis.com/bigquery/v2";
const COMPUTE = "https://compute.googleapis.com/compute/v1";
const TABLE_ID = /^[\w-]+\.[\w-]+\.gcp_billing_export_v1_[\w]+$/;

type Ctx = { project: string; token: () => Promise<string>; fetch: Fetch; now: () => number };

async function getJson<T>(ctx: Ctx, url: string, init: RequestInit = {}): Promise<T> {
  const res = await ctx.fetch(url, { ...init, headers: { ...init.headers as Record<string, string>, authorization: `Bearer ${await ctx.token()}` } });
  const body = await res.json() as T & { error?: { message?: string; status?: string } };
  if (!res.ok) throw new Error(body.error?.message ?? `HTTP ${res.status}`);
  return body;
}

/** Finds the standard usage cost export table in the project's datasets. Metadata reads, unbilled. */
export async function findBillingTable(ctx: Ctx): Promise<string | null> {
  const ds = await getJson<{ datasets?: { datasetReference: { datasetId: string } }[] }>(ctx, `${BQ}/projects/${ctx.project}/datasets?all=true`);
  for (const d of ds.datasets ?? []) {
    const id = d.datasetReference.datasetId;
    const tables = await getJson<{ tables?: { tableReference: { tableId: string } }[] }>(ctx, `${BQ}/projects/${ctx.project}/datasets/${id}/tables?maxResults=1000`);
    const hit = tables.tables?.find((t) => /^gcp_billing_export_v1_/.test(t.tableReference.tableId));
    if (hit) return `${ctx.project}.${id}.${hit.tableReference.tableId}`;
  }
  return null;
}

/** "202612": the invoice month, which Google keeps in Pacific time. */
export function invoiceMonth(nowMs: number): string {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit" }).formatToParts(nowMs);
  return `${parts.find((p) => p.type === "year")!.value}${parts.find((p) => p.type === "month")!.value}`;
}

export function billingQuery(table: string): string {
  if (!TABLE_ID.test(table)) throw new Error(`Not a billing export table: ${table}`);
  return `SELECT currency, SUM(cost) + SUM(IFNULL((SELECT SUM(c.amount) FROM UNNEST(credits) c), 0)) AS total
FROM \`${table}\` WHERE invoice.month = @month GROUP BY currency ORDER BY total DESC`;
}

type QueryResponse = { jobComplete?: boolean; rows?: { f: { v: string | null }[] }[] };

/** Month-to-date cost net of credits. Null when the table has no rows for this month yet. */
export async function gcpBillingSpend(ctx: Ctx, table: string): Promise<CloudSpendFigure | null> {
  const month = invoiceMonth(ctx.now());
  const res = await getJson<QueryResponse>(ctx, `${BQ}/projects/${ctx.project}/queries`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      query: billingQuery(table), useLegacySql: false, timeoutMs: 30_000,
      maximumBytesBilled: String(BILLING_QUERY_MAX_BYTES),
      parameterMode: "NAMED",
      queryParameters: [{ name: "month", parameterType: { type: "STRING" }, parameterValue: { value: month } }],
    }),
  });
  if (res.jobComplete === false) throw new Error("The billing query did not finish in 30 seconds");
  const top = res.rows?.[0];
  if (!top) return null;
  const now = ctx.now();
  return {
    amount: Number(top.f[1]?.v ?? 0),
    currency: top.f[0]?.v ?? "USD",
    periodStart: Date.UTC(Number(month.slice(0, 4)), Number(month.slice(4)) - 1, 1, 8),
    asOf: now,
    source: "BigQuery billing export",
  };
}

const GCE_STATE: Record<string, CloudMachineState> = {
  RUNNING: "up",
  PROVISIONING: "changing", STAGING: "changing", STOPPING: "changing", SUSPENDING: "changing", REPAIRING: "changing",
  TERMINATED: "down", SUSPENDED: "down",
};

type GceInstance = { id: string; name: string; status: string; zone: string; lastStartTimestamp?: string };
type AggregatedList = { items?: Record<string, { instances?: GceInstance[] }>; nextPageToken?: string };

export function gceMachines(page: AggregatedList): CloudMachine[] {
  const out: CloudMachine[] = [];
  for (const scope of Object.values(page.items ?? {})) {
    for (const i of scope.instances ?? []) {
      const state = GCE_STATE[i.status] ?? "changing";
      out.push({
        provider: "gcp", kind: "vm", id: i.name, name: i.name,
        region: i.zone.split("/").pop() ?? i.zone,
        state, status: i.status,
        upSince: state === "up" && i.lastStartTimestamp ? Date.parse(i.lastStartTimestamp) : null,
      });
    }
  }
  return out;
}

export async function gcpInstances(ctx: Ctx): Promise<CloudMachine[]> {
  const out: CloudMachine[] = [];
  let token: string | undefined;
  do {
    const url = `${COMPUTE}/projects/${ctx.project}/aggregated/instances?returnPartialSuccess=true${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`;
    const page = await getJson<AggregatedList>(ctx, url);
    out.push(...gceMachines(page));
    token = page.nextPageToken;
  } while (token);
  return out;
}
