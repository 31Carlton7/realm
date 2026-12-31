import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { z } from "zod";
import {
  CloudSpendFigureSchema, CloudSpendSnapshotSchema, sortCloudMachines,
  type CloudCredit, type CloudCreditProviderId, type CloudMachine, type CloudProviderReading, type CloudSpendFigure,
  type CloudSpendProviderId, type CloudSpendSnapshot,
} from "@realm/contracts";
import { COST_EXPLORER_NOT_READY, awsAccountId, awsBudgetSpend, awsCostExplorerSpend, awsInstances, awsRegions, type Fetch } from "./aws";
import { readAwsCredentials } from "./aws-credentials";
import { blaxelAccountId, blaxelSandboxes, blaxelSpend, readBlaxelKey } from "./blaxel";
import { billingExportAwaitingTable, findBillingTable, gcpBillingAccount, gcpBillingSpend, gcpInstances, invoiceMonth, type GcpBillingAccount } from "./gcp";
import { GcpTokenSource, readGcpKey } from "./gcp-auth";
import { CtlError } from "../ctl/errors";
import { KEYCHAIN_SERVICE, deleteKeychainItem, keychainService, hasKeychainItem, readKeychainItem, runFile, type RunFile } from "./keychain";

/** Free list calls: a few minutes, so a VM started a moment ago shows soon without a poll loop. */
export const MACHINES_TTL_MS = 3 * 60_000;
/** Free spend reads (AWS Budgets, Blaxel billing): hourly. Neither provider refreshes faster. */
export const FREE_SPEND_TTL_MS = 60 * 60_000;
/** The metered read (GCP's BigQuery export query): once a day, kept across launches, never forced. */
export const METERED_SPEND_TTL_MS = 24 * 60 * 60_000;
/** AWS Cost Explorer bills $0.01 a request: at most four a day, kept across launches, never forced,
 *  and counted from the attempt, so a failing call is not retried sooner either. */
export const COST_EXPLORER_TTL_MS = 6 * 60 * 60_000;

/** Settings keys. `cloud.gcp.project` and `cloud.gcp.billingTable` are optional overrides,
 *  `cloud.aws.credit` is the credit typed into the card, and the rest are Realm's own cache. */
const GCP_PROJECT_KEY = "cloud.gcp.project";
const GCP_TABLE_KEY = "cloud.gcp.billingTable";
const GCP_SPEND_CACHE_KEY = "cloud.gcp.spendCache";
const AWS_COST_CACHE_KEY = "cloud.aws.costExplorerCache";
const CREDIT_KEY: Record<CloudCreditProviderId, string> = { aws: "cloud.aws.credit" };

const GCP_CREDIT_NOTE = "Google has no API that reports credit balances. Billing > Credits in the console shows what is left.";

/**
 * A snapshot to answer with instead of calling any provider, for captures. Read only from the
 * environment, which nothing in a shipped build sets.
 */
const FIXTURE_ENV = "REALM_CLOUD_SPEND_FIXTURE";

const GcpSpendCacheSchema = z.object({ asOf: z.number(), figure: CloudSpendFigureSchema.nullable() });
const AwsCostCacheSchema = z.object({ asOf: z.number(), figure: CloudSpendFigureSchema.nullable(), error: z.string().nullable() });

type Settings = { get(key: string): unknown; set(key: string, value: unknown): void };

type CloudSpendDeps = {
  settings: Settings;
  fetch?: Fetch;
  now?: () => number;
  env?: NodeJS.ProcessEnv;
  home?: string;
  /** The Realm home this server runs in, which names its Keychain items. */
  realmHome: string;
  run?: RunFile;
  /** Whether the user disconnected this CLI account in Settings ▸ Devices (`DisconnectedAccounts`). */
  disconnected?: (provider: CloudSpendProviderId, account: string | null) => boolean;
};

type ProviderResult = { reading: CloudProviderReading; machines: CloudMachine[] };

/** `command` takes the item's name in this home, so the line the card copies adds the key this
 *  server reads. */
const SETUP: Record<CloudSpendProviderId, { setup: string; command: (service: string) => string }> = {
  gcp: {
    setup: "Add a read-only service account key (Compute Viewer, BigQuery Data Viewer, BigQuery Job User) to your Keychain",
    command: (service) => `security add-generic-password -s ${service} -a PROJECT_ID -w "$(cat key.json)"`,
  },
  aws: {
    setup: "Add an access key for an IAM user with ce:GetCostAndUsage, AWSBudgetsReadOnlyAccess and AmazonEC2ReadOnlyAccess to your Keychain",
    command: (service) => `security add-generic-password -s ${service} -a ACCESS_KEY_ID -w`,
  },
  blaxel: {
    setup: "Add a Blaxel API key from a viewer account to your Keychain",
    command: (service) => `security add-generic-password -s ${service} -a WORKSPACE -j ACCOUNT_ID -w`,
  },
  // Not read yet: Usage has no Azure figure until Realm reads Cost Management.
  azure: {
    setup: "Realm does not read Azure spend yet",
    command: () => "",
  },
};

const blank = (provider: CloudSpendProviderId): CloudProviderReading => ({
  provider, status: "connected", account: null, billingAccount: null, spend: null, spendNote: null, credit: null, creditNote: null,
  setup: null, setupCommand: null, error: null, realmKey: false, keyName: null,
});

/** A CLI sign-in the user disconnected: named, and read no further. */
const disconnected = (provider: CloudSpendProviderId, account: string | null): ProviderResult => ({
  reading: { ...blank(provider), status: "not-connected", account, setup: "Disconnected in Settings ▸ Devices" },
  machines: [],
});

const notConnected = (provider: CloudSpendProviderId, service: string): ProviderResult => ({
  reading: { ...blank(provider), status: "not-connected", setup: SETUP[provider].setup, setupCommand: SETUP[provider].command(service) },
  machines: [],
});

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Cached<T> = { value: T; at: number };

/**
 * Settings ▸ Usage ▸ Cloud. Reads each provider with the user's read-only credentials, re-found on
 * every read so a key added while Realm is open is picked up, and caches what it read: machine lists
 * for a few minutes, free spend hourly, AWS Cost Explorer four times a day and the GCP query daily,
 * both across launches.
 */
export class CloudSpendService {
  private fetch: Fetch;
  private now: () => number;
  private env: NodeJS.ProcessEnv;
  private home: string;
  private run: RunFile;
  private machines = new Map<CloudSpendProviderId, Cached<CloudMachine[]>>();
  private freeSpend = new Map<CloudSpendProviderId, Cached<CloudSpendFigure | null>>();
  private gcpBilling: Cached<GcpBillingAccount | null> | null = null;
  private inflight: Promise<CloudSpendSnapshot> | null = null;
  private gcpTokens: { fingerprint: string; source: GcpTokenSource } | null = null;
  private gcpFailure: { at: number; error: unknown } | null = null;

  constructor(private deps: CloudSpendDeps) {
    this.fetch = deps.fetch ?? fetch;
    this.now = deps.now ?? Date.now;
    this.env = deps.env ?? process.env;
    this.home = deps.home ?? homedir();
    this.run = deps.run ?? runFile;
  }

  setCredit(provider: CloudCreditProviderId, amount: number | null): void {
    this.deps.settings.set(CREDIT_KEY[provider], amount);
  }

  private credit(provider: CloudCreditProviderId): CloudCredit | null {
    const amount = this.deps.settings.get(CREDIT_KEY[provider]);
    return typeof amount === "number" && Number.isFinite(amount) ? { amount, currency: "USD" } : null;
  }

  async snapshot(refresh = false): Promise<CloudSpendSnapshot> {
    const fixture = this.env[FIXTURE_ENV];
    // Two windows opening Usage at once share one read rather than asking every provider twice.
    const snapshot = fixture
      ? CloudSpendSnapshotSchema.parse(JSON.parse(readFileSync(fixture, "utf8")))
      : await (this.inflight ??= this.read(refresh).finally(() => { this.inflight = null; }));
    return {
      ...snapshot,
      providers: snapshot.providers.map((p) => {
        const realmKey = p.realmKey && this.gateOn(p.provider);
        return { ...p, realmKey, keyName: realmKey ? this.service(p.provider) : null };
      }),
    };
  }

  /** AWS and Azure stay behind the same flags as their cloud machines, Disconnect included. */
  private gateOn(provider: CloudSpendProviderId): boolean {
    if (provider === "aws") return this.env.REALM_AWS_HOSTS === "1";
    if (provider === "azure") return this.env.REALM_AZURE_HOSTS === "1";
    return true;
  }

  private isDisconnected(provider: CloudSpendProviderId, account: string | null): boolean {
    return this.deps.disconnected?.(provider, account) ?? false;
  }

  /** This home's name for the provider's Keychain item. */
  service(provider: CloudSpendProviderId): string {
    return keychainService(KEYCHAIN_SERVICE[provider], this.deps.realmHome);
  }

  hasRealmKey(provider: CloudSpendProviderId): Promise<boolean> {
    return hasKeychainItem(this.service(provider), this.run);
  }

  /**
   * Deletes Realm's Keychain item for the provider and everything read with it: cached machines and
   * spend, the GCP token and spend answer, the AWS Cost Explorer answers and the credit typed in. The
   * `cloud.gcp.project` and `cloud.gcp.billingTable` overrides stay: the user may have set them, and
   * Settings ▸ Devices picks the project for cloud machines too.
   */
  async disconnect(provider: CloudSpendProviderId): Promise<void> {
    if (!this.gateOn(provider)) throw new CtlError("CLOUD_PROVIDER_UNAVAILABLE", `Realm cannot disconnect ${provider} yet`);
    await deleteKeychainItem(this.service(provider), this.run);
    this.machines.delete(provider);
    this.freeSpend.delete(provider);
    if (provider === "gcp") {
      this.gcpTokens = null;
      this.gcpBilling = null;
      this.gcpFailure = null;
      this.deps.settings.set(GCP_SPEND_CACHE_KEY, null);
    }
    if (provider === "aws") {
      this.deps.settings.set(AWS_COST_CACHE_KEY, null);
      this.deps.settings.set(CREDIT_KEY.aws, null);
    }
  }

  private async read(refresh: boolean): Promise<CloudSpendSnapshot> {
    const results = await Promise.all([this.gcp(refresh), this.aws(refresh), this.blaxel(refresh)]);
    return {
      providers: results.map((r) => r.reading),
      machines: sortCloudMachines(results.flatMap((r) => r.machines)),
      machinesAsOf: this.now(),
    };
  }

  private fresh<T>(cache: Map<CloudSpendProviderId, Cached<T>>, id: CloudSpendProviderId, ttl: number, refresh: boolean): Cached<T> | null {
    const hit = cache.get(id);
    return hit && !refresh && this.now() - hit.at < ttl ? hit : null;
  }

  private async cachedMachines(id: CloudSpendProviderId, refresh: boolean, load: () => Promise<CloudMachine[]>): Promise<CloudMachine[]> {
    const hit = this.fresh(this.machines, id, MACHINES_TTL_MS, refresh);
    if (hit) return hit.value;
    const value = await load();
    this.machines.set(id, { value, at: this.now() });
    return value;
  }

  private async cachedFreeSpend(id: CloudSpendProviderId, refresh: boolean, load: () => Promise<CloudSpendFigure | null>): Promise<CloudSpendFigure | null> {
    const hit = this.fresh(this.freeSpend, id, FREE_SPEND_TTL_MS, refresh);
    if (hit) return hit.value;
    const value = await load();
    this.freeSpend.set(id, { value, at: this.now() });
    return value;
  }

  private async gcp(refresh: boolean): Promise<ProviderResult> {
    const source = readGcpKey(this.env, await readKeychainItem(this.service("gcp"), this.run), this.home);
    if (!source) return notConnected("gcp", this.service("gcp"));
    if (!source.fromKeychain && this.isDisconnected("gcp", source.account ?? null)) return disconnected("gcp", source.account ?? null);
    const override = this.deps.settings.get(GCP_PROJECT_KEY);
    const pinned = typeof override === "string" && override ? override : null;
    const project = pinned ?? source.project;
    const reading = { ...blank("gcp"), creditNote: GCP_CREDIT_NOTE, realmKey: source.fromKeychain === true };
    const fingerprint = JSON.stringify(source.key);
    if (this.gcpTokens?.fingerprint !== fingerprint) this.gcpTokens = { fingerprint, source: new GcpTokenSource(source.key, this.fetch, this.now) };
    const tokens = this.gcpTokens.source;
    const base = { token: () => tokens.get(), fetch: this.fetch, now: this.now };
    const ctxFor = (p: string) => ({ ...base, project: p });

    let billing: GcpBillingAccount | null = null;
    let billingError: unknown = null;
    try {
      billing = await this.gcpBillingAccount({ ...base, project }, refresh);
      reading.billingAccount = billing?.displayName ?? null;
    } catch (e) {
      billingError = e;
    }
    const projects = pinned ? [pinned] : billing?.projects.length ? billing.projects : project ? [project] : [];
    if (projects.length === 0) {
      return { reading: { ...reading, status: "error", error: "No Google Cloud project to read. Set one with gcloud config set project." }, machines: [] };
    }
    reading.account = projects.length === 1 ? projects[0]! : `${projects.length} projects`;

    let machines: CloudMachine[];
    try {
      machines = await this.cachedMachines("gcp", refresh, () => this.gcpMachines(projects.map(ctxFor)));
    } catch (e) {
      return { reading: { ...reading, status: "error", error: message(e) }, machines: [] };
    }
    if (billingError) {
      reading.spendNote = `The billing account could not be read: ${message(billingError)}`;
    } else if (!billing) {
      reading.spendNote = "No open billing account, so nothing is charged.";
    } else {
      try {
        const spend = await this.gcpSpend(projects.map(ctxFor), billing.id);
        if (spend === "export-off") {
          reading.spendNote = `Billing export to BigQuery is off, so spend is unknown. Turn on Billing > Billing export > BigQuery export (Standard usage cost) for ${billing.displayName}.`;
        } else if (spend === "no-data") {
          reading.spendNote = "Billing export to BigQuery is on, but has no data for this month yet. New data usually appears within a day.";
        } else {
          reading.spend = spend;
        }
      } catch (e) {
        reading.spendNote = `Spend could not be read: ${message(e)}`;
      }
    }
    return { reading, machines };
  }

  /** Every project's VMs. A project that refuses (Compute never turned on, or no access) is left out,
   *  unless every one refuses. */
  private async gcpMachines(ctxs: Parameters<typeof gcpInstances>[0][]): Promise<CloudMachine[]> {
    const lists = await Promise.allSettled(ctxs.map((c) => gcpInstances(c)));
    const read = lists.filter((l) => l.status === "fulfilled");
    if (read.length === 0) throw (lists[0] as PromiseRejectedResult).reason;
    return read.flatMap((l) => l.value);
  }

  private async gcpBillingAccount(ctx: Parameters<typeof gcpBillingAccount>[0], refresh: boolean): Promise<GcpBillingAccount | null> {
    const hit = this.gcpBilling;
    if (hit && !refresh && this.now() - hit.at < FREE_SPEND_TTL_MS) return hit.value;
    const value = await gcpBillingAccount(ctx);
    this.gcpBilling = { value, at: this.now() };
    return value;
  }

  /**
   * The last answer while it is under a day old and from this month, empty answers included; one
   * query otherwise. A failed query is not retried for an hour, so a broken table cannot turn every
   * open of the page into a billed scan.
   */
  private async gcpSpend(ctxs: Parameters<typeof gcpBillingSpend>[0][], billingAccountId: string): Promise<CloudSpendFigure | "export-off" | "no-data"> {
    const cached = GcpSpendCacheSchema.safeParse(this.deps.settings.get(GCP_SPEND_CACHE_KEY));
    if (cached.success && this.now() - cached.data.asOf < METERED_SPEND_TTL_MS && invoiceMonth(cached.data.asOf) === invoiceMonth(this.now())) {
      return cached.data.figure ?? "no-data";
    }
    if (this.gcpFailure && this.now() - this.gcpFailure.at < FREE_SPEND_TTL_MS) throw this.gcpFailure.error;
    try {
      const override = this.deps.settings.get(GCP_TABLE_KEY);
      let table = typeof override === "string" && override ? override : null;
      if (!table) {
        // A project that refuses the look is skipped; only when all of them refuse is that the answer.
        const refusals: unknown[] = [];
        for (const ctx of ctxs) {
          table = await findBillingTable(ctx, billingAccountId).catch((e) => { refusals.push(e); return null; });
          if (table) break;
        }
        if (!table && refusals.length === ctxs.length) throw refusals[0];
        if (!table) {
          const awaiting = await Promise.all(ctxs.map((ctx) => billingExportAwaitingTable(ctx).catch(() => false)));
          return awaiting.includes(true) ? "no-data" : "export-off";
        }
        this.deps.settings.set(GCP_TABLE_KEY, table);
      }
      const figure = await gcpBillingSpend(ctxs[0]!, table);
      this.deps.settings.set(GCP_SPEND_CACHE_KEY, { asOf: this.now(), figure });
      this.gcpFailure = null;
      return figure ?? "no-data";
    } catch (e) {
      this.gcpFailure = { at: this.now(), error: e };
      throw e;
    }
  }

  private async aws(refresh: boolean): Promise<ProviderResult> {
    const source = readAwsCredentials(this.env, await readKeychainItem(this.service("aws"), this.run), this.home);
    if (!source) return notConnected("aws", this.service("aws"));
    const ctx = { credentials: source.credentials, fetch: this.fetch, now: () => new Date(this.now()) };
    const reading = { ...blank("aws"), realmKey: source.fromKeychain === true };
    let account: string;
    try {
      account = await awsAccountId(ctx);
    } catch (e) {
      return { reading: { ...reading, status: "error", error: message(e) }, machines: [] };
    }
    if (!source.fromKeychain && this.isDisconnected("aws", account)) return disconnected("aws", account);
    reading.account = account;
    reading.credit = this.credit("aws");

    const [machines, explorer, budget] = await Promise.allSettled([
      this.cachedMachines("aws", refresh, async () => {
        const regions = await awsRegions(ctx, source.region ?? "us-east-1");
        const lists = await Promise.all(regions.map((r) => awsInstances(ctx, r)));
        return lists.flat();
      }),
      this.awsCostExplorer(ctx, account),
      this.cachedFreeSpend("aws", refresh, () => awsBudgetSpend(ctx, account)),
    ]);
    if (explorer.status === "fulfilled" && explorer.value) {
      reading.spend = explorer.value;
    } else if (budget.status === "fulfilled" && budget.value) {
      reading.spend = budget.value;
    } else if (explorer.status === "rejected" && message(explorer.reason) === COST_EXPLORER_NOT_READY) {
      reading.spendNote = COST_EXPLORER_NOT_READY;
    } else if (budget.status === "fulfilled") {
      reading.spendNote = explorer.status === "rejected"
        ? `Cost Explorer could not be read (${message(explorer.reason)}), and the account has no cost budget to fall back on.`
        : "Create a monthly cost budget in AWS Billing > Budgets. Budgets are free, and Realm reads spend from one.";
    } else {
      reading.spendNote = `Spend could not be read: ${message(budget.reason)}`;
    }
    if (machines.status === "rejected") {
      return { reading: { ...reading, status: "error", error: `Instances could not be listed: ${message(machines.reason)}` }, machines: [] };
    }
    return { reading, machines: machines.value };
  }

  /** Kept per AWS account, so a different key is asked afresh rather than shown another account's spend. */
  private async awsCostExplorer(ctx: Parameters<typeof awsCostExplorerSpend>[0], account: string): Promise<CloudSpendFigure | null> {
    const kept = this.deps.settings.get(AWS_COST_CACHE_KEY) as Record<string, unknown> | null;
    const cached = AwsCostCacheSchema.safeParse(kept?.[account]);
    const now = this.now();
    const sameMonth = (t: number) => new Date(t).getUTCMonth() === new Date(now).getUTCMonth() && new Date(t).getUTCFullYear() === new Date(now).getUTCFullYear();
    if (cached.success && now - cached.data.asOf < COST_EXPLORER_TTL_MS && sameMonth(cached.data.asOf)) {
      if (cached.data.error) throw new Error(cached.data.error);
      return cached.data.figure;
    }
    const save = (entry: z.infer<typeof AwsCostCacheSchema>) => this.deps.settings.set(AWS_COST_CACHE_KEY, { [account]: entry });
    try {
      const figure = await awsCostExplorerSpend(ctx);
      save({ asOf: now, figure, error: null });
      return figure;
    } catch (e) {
      save({ asOf: now, figure: null, error: message(e) });
      throw e;
    }
  }

  private async blaxel(refresh: boolean): Promise<ProviderResult> {
    const key = readBlaxelKey(this.env, await readKeychainItem(this.service("blaxel"), this.run), this.home);
    if (!key) return notConnected("blaxel", this.service("blaxel"));
    if (!key.fromKeychain && this.isDisconnected("blaxel", key.workspace)) return disconnected("blaxel", key.workspace);
    const ctx = { key, fetch: this.fetch, now: this.now };
    const reading = { ...blank("blaxel"), account: key.workspace, realmKey: key.fromKeychain === true };
    if (key.expires && key.expires <= this.now()) {
      return { reading: { ...reading, status: "error", error: "The bl CLI's sign-in has expired. Run any bl command, such as bl get sandboxes, to renew it." }, machines: [] };
    }
    let machines: CloudMachine[];
    try {
      machines = await this.cachedMachines("blaxel", refresh, () => blaxelSandboxes(ctx));
    } catch (e) {
      return { reading: { ...reading, status: "error", error: message(e) }, machines: [] };
    }
    try {
      reading.spend = await this.cachedFreeSpend("blaxel", refresh, async () => {
        const accountId = await blaxelAccountId(ctx);
        return accountId ? blaxelSpend(ctx, accountId) : null;
      });
      if (!reading.spend) reading.spendNote = "The workspace names no billing account. Put the Blaxel account id in the Keychain item's comment (-j) to see spend.";
    } catch (e) {
      reading.spendNote = `Spend could not be read: ${message(e)}`;
    }
    return { reading, machines };
  }
}
