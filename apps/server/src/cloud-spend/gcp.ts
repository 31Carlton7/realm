import type { CloudMachine, CloudMachineState, CloudSpendFigure } from "@realm/contracts";
import type { Fetch } from "./aws";

/**
 * Google Cloud, read only: Cloud Billing for the billing account, the BigQuery billing export for
 * spend and Compute Engine for machines.
 *
 * The Budget API is not used for spend because a Budget carries no spent amount; Google reports
 * spend only through budget Pub/Sub messages and the billing export. The export is one SQL query a
 * day, billed by bytes scanned: well inside BigQuery's free monthly query allowance, and capped per
 * query by `maximumBytesBilled` so a table larger than expected fails rather than bills.
 */
export const BILLING_QUERY_MAX_BYTES = 1024 ** 3;
const BQ = "https://bigquery.googleapis.com/bigquery/v2";
const COMPUTE = "https://compute.googleapis.com/compute/v1";
const BILLING = "https://cloudbilling.googleapis.com/v1";
const TABLE_ID = /^[\w-]+\.[\w-]+\.gcp_billing_export_v1_[\w]+$/;

type Ctx = { project: string; token: () => Promise<string>; fetch: Fetch; now: () => number };

type GoogleError = { message?: string; status?: string; details?: { reason?: string }[] };

class GcpApiError extends Error {
  constructor(readonly status: number, readonly reason: string | null, message: string) { super(message); }
}

/** The API was never turned on in the project, so there is nothing of its kind there to read. */
const serviceDisabled = (e: unknown) => e instanceof GcpApiError && e.reason === "SERVICE_DISABLED";

async function getJson<T>(ctx: Pick<Ctx, "token" | "fetch">, url: string, init: RequestInit = {}): Promise<T> {
  const res = await ctx.fetch(url, { ...init, headers: { ...init.headers as Record<string, string>, authorization: `Bearer ${await ctx.token()}` } });
  const body = await res.json() as T & { error?: GoogleError };
  if (!res.ok) {
    const reason = body.error?.details?.find((d) => d.reason)?.reason ?? null;
    throw new GcpApiError(res.status, reason, body.error?.message ?? `HTTP ${res.status}`);
  }
  return body;
}

export type GcpBillingAccount = { id: string; displayName: string; projects: string[] };

type BillingCtx = Omit<Ctx, "project"> & { project: string | null };

/**
 * The billing account spend is charged to, from Cloud Billing (free reads): the project's own where
 * the signed-in account can read it, else the one open billing account the account can see, since
 * gcloud's configured project is often an old one. `projects` are those billed to it. Null when there
 * is no such account; an error when several are open and nothing says which.
 */
export async function gcpBillingAccount(ctx: BillingCtx): Promise<GcpBillingAccount | null> {
  let name: string | null = null;
  if (ctx.project) {
    try {
      name = (await getJson<{ billingAccountName?: string }>(ctx, `${BILLING}/projects/${ctx.project}/billingInfo`)).billingAccountName || null;
    } catch (e) {
      if (!(e instanceof GcpApiError && (e.status === 403 || e.status === 404))) throw e;
    }
  }
  let displayName: string | undefined;
  if (name) {
    displayName = (await getJson<{ displayName?: string }>(ctx, `${BILLING}/${name}`)).displayName;
  } else {
    const list = await getJson<{ billingAccounts?: { name: string; displayName?: string; open?: boolean }[] }>(ctx, `${BILLING}/billingAccounts`);
    const open = (list.billingAccounts ?? []).filter((a) => a.open);
    if (open.length === 0) return null;
    if (open.length > 1) throw new Error(`${open.length} billing accounts are open. Set cloud.gcp.project to a project on the one to read.`);
    ({ name, displayName } = open[0]!);
  }
  const projects: string[] = [];
  let token: string | undefined;
  do {
    const page = await getJson<{ projectBillingInfo?: { projectId: string; billingEnabled?: boolean }[]; nextPageToken?: string }>(
      ctx, `${BILLING}/${name}/projects${token ? `?pageToken=${encodeURIComponent(token)}` : ""}`);
    projects.push(...(page.projectBillingInfo ?? []).filter((p) => p.billingEnabled).map((p) => p.projectId));
    token = page.nextPageToken || undefined;
  } while (token);
  const id = name!.replace(/^billingAccounts\//, "");
  return { id, displayName: displayName || id, projects };
}

/** The export table's name ends in the billing account id, its dashes made underscores. */
const exportTableFor = (billingAccountId: string) => `gcp_billing_export_v1_${billingAccountId.replace(/-/g, "_")}`;

/**
 * Finds the standard usage cost export table in the project's datasets, the one for
 * `billingAccountId` where it is known. Metadata reads, unbilled. Null when there is none, which
 * includes a project whose BigQuery API was never turned on: no export can be in it.
 */
export async function findBillingTable(ctx: Ctx, billingAccountId: string | null = null): Promise<string | null> {
  const want = billingAccountId ? exportTableFor(billingAccountId) : null;
  for (const id of await datasetIds(ctx)) {
    const hit = (await tableIds(ctx, id)).find((t) => (want ? t === want : /^gcp_billing_export_v1_/.test(t)));
    if (hit) return `${ctx.project}.${id}.${hit}`;
  }
  return null;
}

/** Turning the export on makes this Google account an owner of the chosen dataset. */
const EXPORT_WRITER = "billing-export-bigquery@system.gserviceaccount.com";

/**
 * Whether a dataset in the project is set up to receive the export and has no export table yet,
 * which lasts up to a day after it is turned on. Metadata reads, unbilled.
 */
export async function billingExportAwaitingTable(ctx: Ctx): Promise<boolean> {
  for (const id of await datasetIds(ctx)) {
    const { access } = await getJson<{ access?: { userByEmail?: string }[] }>(ctx, `${BQ}/projects/${ctx.project}/datasets/${id}`);
    if (!access?.some((a) => a.userByEmail === EXPORT_WRITER)) continue;
    if (!(await tableIds(ctx, id)).some((t) => t.startsWith("gcp_billing_export_"))) return true;
  }
  return false;
}

async function datasetIds(ctx: Ctx): Promise<string[]> {
  try {
    const list = await getJson<{ datasets?: { datasetReference: { datasetId: string } }[] }>(ctx, `${BQ}/projects/${ctx.project}/datasets?all=true`);
    return (list.datasets ?? []).map((d) => d.datasetReference.datasetId);
  } catch (e) {
    if (serviceDisabled(e)) return [];
    throw e;
  }
}

async function tableIds(ctx: Ctx, datasetId: string): Promise<string[]> {
  const list = await getJson<{ tables?: { tableReference: { tableId: string } }[] }>(ctx, `${BQ}/projects/${ctx.project}/datasets/${datasetId}/tables?maxResults=1000`);
  return (list.tables ?? []).map((t) => t.tableReference.tableId);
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
  // The job runs in the table's own project, which has BigQuery on since the export writes there.
  const res = await getJson<QueryResponse>(ctx, `${BQ}/projects/${table.split(".")[0]}/queries`, {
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

/** The project's VMs; none where Compute Engine was never turned on. */
export async function gcpInstances(ctx: Ctx): Promise<CloudMachine[]> {
  const out: CloudMachine[] = [];
  let token: string | undefined;
  do {
    const url = `${COMPUTE}/projects/${ctx.project}/aggregated/instances?returnPartialSuccess=true${token ? `&pageToken=${encodeURIComponent(token)}` : ""}`;
    let page: AggregatedList;
    try {
      page = await getJson<AggregatedList>(ctx, url);
    } catch (e) {
      if (serviceDisabled(e)) return [];
      throw e;
    }
    out.push(...gceMachines(page));
    token = page.nextPageToken;
  } while (token);
  return out;
}
