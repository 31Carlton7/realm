import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { z } from "zod";
import {
  CloudSpendFigureSchema, CloudSpendSnapshotSchema, sortCloudMachines,
  type CloudMachine, type CloudProviderReading, type CloudSpendFigure, type CloudSpendProviderId, type CloudSpendSnapshot,
} from "@realm/contracts";
import { awsAccountId, awsBudgetSpend, awsInstances, awsRegions, type Fetch } from "./aws";
import { readAwsCredentials } from "./aws-credentials";
import { blaxelAccountId, blaxelSandboxes, blaxelSpend, readBlaxelKey } from "./blaxel";
import { findBillingTable, gcpBillingSpend, gcpInstances, invoiceMonth } from "./gcp";
import { GcpTokenSource, readGcpKey } from "./gcp-auth";
import { KEYCHAIN_SERVICE, readKeychainItem, runFile, type RunFile } from "./keychain";

/** Free list calls: a few minutes, so a VM started a moment ago shows soon without a poll loop. */
export const MACHINES_TTL_MS = 3 * 60_000;
/** Free spend reads (AWS Budgets, Blaxel billing): hourly. Neither provider refreshes faster. */
export const FREE_SPEND_TTL_MS = 60 * 60_000;
/** The metered read (GCP's BigQuery export query): once a day, kept across launches, never forced. */
export const METERED_SPEND_TTL_MS = 24 * 60 * 60_000;

/** Settings keys. `cloud.gcp.project` and `cloud.gcp.billingTable` are optional overrides; the rest
 *  are Realm's own cache. */
const GCP_PROJECT_KEY = "cloud.gcp.project";
const GCP_TABLE_KEY = "cloud.gcp.billingTable";
const GCP_SPEND_CACHE_KEY = "cloud.gcp.spendCache";

/**
 * A snapshot to answer with instead of calling any provider, for captures. Read only from the
 * environment, which nothing in a shipped build sets.
 */
const FIXTURE_ENV = "REALM_CLOUD_SPEND_FIXTURE";

const GcpSpendCacheSchema = z.object({ asOf: z.number(), figure: CloudSpendFigureSchema.nullable() });

type Settings = { get(key: string): unknown; set(key: string, value: unknown): void };

type CloudSpendDeps = {
  settings: Settings;
  fetch?: Fetch;
  now?: () => number;
  env?: NodeJS.ProcessEnv;
  home?: string;
  run?: RunFile;
};

type ProviderResult = { reading: CloudProviderReading; machines: CloudMachine[] };

const SETUP: Record<CloudSpendProviderId, { setup: string; command: string }> = {
  gcp: {
    setup: "Add a read-only service account key (Compute Viewer, BigQuery Data Viewer, BigQuery Job User) to your Keychain",
    command: "security add-generic-password -s realm-cloud-gcp -a PROJECT_ID -w \"$(cat key.json)\"",
  },
  aws: {
    setup: "Add an access key for an IAM user with AWSBudgetsReadOnlyAccess and AmazonEC2ReadOnlyAccess to your Keychain",
    command: "security add-generic-password -s realm-cloud-aws -a ACCESS_KEY_ID -w",
  },
  blaxel: {
    setup: "Add a Blaxel API key from a viewer account to your Keychain",
    command: "security add-generic-password -s realm-cloud-blaxel -a WORKSPACE -j ACCOUNT_ID -w",
  },
};

const blank = (provider: CloudSpendProviderId): CloudProviderReading => ({
  provider, status: "connected", account: null, spend: null, spendNote: null, setup: null, setupCommand: null, error: null,
});

const notConnected = (provider: CloudSpendProviderId): ProviderResult => ({
  reading: { ...blank(provider), status: "not-connected", setup: SETUP[provider].setup, setupCommand: SETUP[provider].command },
  machines: [],
});

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Cached<T> = { value: T; at: number };

/**
 * Settings ▸ Usage ▸ Cloud. Reads each provider with the user's read-only credentials, re-found on
 * every read so a key added while Realm is open is picked up, and caches what it read: machine lists
 * for a few minutes, free spend hourly, and the metered GCP query daily and across launches.
 */
export class CloudSpendService {
  private fetch: Fetch;
  private now: () => number;
  private env: NodeJS.ProcessEnv;
  private home: string;
  private run: RunFile;
  private machines = new Map<CloudSpendProviderId, Cached<CloudMachine[]>>();
  private freeSpend = new Map<CloudSpendProviderId, Cached<CloudSpendFigure | null>>();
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

  snapshot(refresh = false): Promise<CloudSpendSnapshot> {
    const fixture = this.env[FIXTURE_ENV];
    if (fixture) return Promise.resolve(CloudSpendSnapshotSchema.parse(JSON.parse(readFileSync(fixture, "utf8"))));
    // Two windows opening Usage at once share one read rather than asking every provider twice.
    this.inflight ??= this.read(refresh).finally(() => { this.inflight = null; });
    return this.inflight;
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
    const source = readGcpKey(this.env, await readKeychainItem(KEYCHAIN_SERVICE.gcp, this.run), this.home);
    if (!source) return notConnected("gcp");
    const override = this.deps.settings.get(GCP_PROJECT_KEY);
    const project = typeof override === "string" && override ? override : source.project;
    const reading = blank("gcp");
    if (!project) {
      return { reading: { ...reading, status: "error", error: "The Google credential names no project. Put the project id in the Keychain item's account field." }, machines: [] };
    }
    reading.account = project;
    const fingerprint = JSON.stringify(source.key);
    if (this.gcpTokens?.fingerprint !== fingerprint) this.gcpTokens = { fingerprint, source: new GcpTokenSource(source.key, this.fetch, this.now) };
    const tokens = this.gcpTokens.source;
    const ctx = { project, token: () => tokens.get(), fetch: this.fetch, now: this.now };

    let machines: CloudMachine[] = [];
    try {
      machines = await this.cachedMachines("gcp", refresh, () => gcpInstances(ctx));
    } catch (e) {
      return { reading: { ...reading, status: "error", error: message(e) }, machines: [] };
    }
    try {
      reading.spend = await this.gcpSpend(ctx);
      if (!reading.spend) reading.spendNote = "Turn on Billing > Billing export > BigQuery export (Standard usage cost) into a dataset in this project.";
    } catch (e) {
      reading.spendNote = `Spend could not be read: ${message(e)}`;
    }
    return { reading, machines };
  }

  /**
   * The last answer while it is under a day old and from this month, empty answers included; one
   * query otherwise. A failed query is not retried for an hour, so a broken table cannot turn every
   * open of the page into a billed scan.
   */
  private async gcpSpend(ctx: Parameters<typeof gcpBillingSpend>[0]): Promise<CloudSpendFigure | null> {
    const cached = GcpSpendCacheSchema.safeParse(this.deps.settings.get(GCP_SPEND_CACHE_KEY));
    if (cached.success && this.now() - cached.data.asOf < METERED_SPEND_TTL_MS && invoiceMonth(cached.data.asOf) === invoiceMonth(this.now())) {
      return cached.data.figure;
    }
    if (this.gcpFailure && this.now() - this.gcpFailure.at < FREE_SPEND_TTL_MS) throw this.gcpFailure.error;
    try {
      const override = this.deps.settings.get(GCP_TABLE_KEY);
      let table = typeof override === "string" && override ? override : null;
      if (!table) {
        table = await findBillingTable(ctx);
        if (!table) return null;
        this.deps.settings.set(GCP_TABLE_KEY, table);
      }
      const figure = await gcpBillingSpend(ctx, table);
      this.deps.settings.set(GCP_SPEND_CACHE_KEY, { asOf: this.now(), figure });
      this.gcpFailure = null;
      return figure;
    } catch (e) {
      this.gcpFailure = { at: this.now(), error: e };
      throw e;
    }
  }

  private async aws(refresh: boolean): Promise<ProviderResult> {
    const source = readAwsCredentials(this.env, await readKeychainItem(KEYCHAIN_SERVICE.aws, this.run), this.home);
    if (!source) return notConnected("aws");
    const ctx = { credentials: source.credentials, fetch: this.fetch, now: () => new Date(this.now()) };
    const reading = blank("aws");
    let account: string;
    try {
      account = await awsAccountId(ctx);
    } catch (e) {
      return { reading: { ...reading, status: "error", error: message(e) }, machines: [] };
    }
    reading.account = account;

    const [machines, spend] = await Promise.allSettled([
      this.cachedMachines("aws", refresh, async () => {
        const regions = await awsRegions(ctx, source.region ?? "us-east-1");
        const lists = await Promise.all(regions.map((r) => awsInstances(ctx, r)));
        return lists.flat();
      }),
      this.cachedFreeSpend("aws", refresh, () => awsBudgetSpend(ctx, account)),
    ]);
    if (spend.status === "fulfilled") {
      reading.spend = spend.value;
      if (!spend.value) reading.spendNote = "Create a monthly cost budget in AWS Billing > Budgets. Budgets are free, and Realm reads spend from one.";
    } else {
      reading.spendNote = `Spend could not be read: ${message(spend.reason)}`;
    }
    if (machines.status === "rejected") {
      return { reading: { ...reading, status: "error", error: `Instances could not be listed: ${message(machines.reason)}` }, machines: [] };
    }
    return { reading, machines: machines.value };
  }

  private async blaxel(refresh: boolean): Promise<ProviderResult> {
    const key = readBlaxelKey(this.env, await readKeychainItem(KEYCHAIN_SERVICE.blaxel, this.run));
    if (!key) return notConnected("blaxel");
    const ctx = { key, fetch: this.fetch, now: this.now };
    const reading = { ...blank("blaxel"), account: key.workspace };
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
      if (!reading.spend) reading.spendNote = "Put the Blaxel account id in the Keychain item's comment (-j) to see spend.";
    } catch (e) {
      reading.spendNote = `Spend could not be read: ${message(e)}`;
    }
    return { reading, machines };
  }
}
