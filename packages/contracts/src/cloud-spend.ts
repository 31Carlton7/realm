import { z } from "zod";

/**
 * Settings ▸ Usage ▸ Cloud: what the cloud accounts Realm can run agents on have spent this month, and
 * which of their machines are up right now.
 *
 * The provider ids are the cloud host ids (`gcp`, `aws`, `blaxel`), so a machine listed here and a
 * cloud host Realm made are named the same way.
 *
 * Every figure is the provider's own, read with the user's read-only credentials and never written
 * back. Spend is read at most hourly where the read is free and a few times a day where it is
 * metered (AWS Cost Explorer, GCP's BigQuery export), so `asOf` is always shown beside it.
 */
export const CloudSpendProviderIdSchema = z.enum(["gcp", "aws", "blaxel", "azure"]);
export type CloudSpendProviderId = z.infer<typeof CloudSpendProviderIdSchema>;

export const CLOUD_SPEND_PROVIDERS: readonly CloudSpendProviderId[] = ["gcp", "aws", "blaxel"];

export const CLOUD_PROVIDER_LABEL: Record<CloudSpendProviderId, string> = {
  gcp: "Google Cloud",
  aws: "AWS",
  blaxel: "Blaxel",
  azure: "Azure",
};

export const CloudSpendFigureSchema = z.object({
  amount: z.number(),
  currency: z.string(),
  /** Start of the period the amount covers (the calendar month, or the budget's own period). */
  periodStart: z.number(),
  /** When the provider was asked. */
  asOf: z.number(),
  /** Where the figure came from, in words: "BigQuery billing export", "AWS Budgets: Monthly". */
  source: z.string(),
});
export type CloudSpendFigure = z.infer<typeof CloudSpendFigureSchema>;

/** Credit the account holds. No provider reports its credit balance through a free API, so this is
 *  the amount the user typed into the card; spend is taken from it to show what is left. */
export const CloudCreditSchema = z.object({ amount: z.number(), currency: z.string() });
export type CloudCredit = z.infer<typeof CloudCreditSchema>;

export const CLOUD_CREDIT_PROVIDERS = ["aws"] as const satisfies readonly CloudSpendProviderId[];
export type CloudCreditProviderId = (typeof CLOUD_CREDIT_PROVIDERS)[number];

export const CloudProviderReadingSchema = z.object({
  provider: CloudSpendProviderIdSchema,
  /** `not-connected`: no credential was found, and `setup` says the one step that fixes it.
   *  `error`: a credential was found and the provider refused or failed; `error` says how. */
  status: z.enum(["connected", "not-connected", "error"]),
  /** The account the credential reaches: a GCP project, an AWS account id, a Blaxel workspace. */
  account: z.string().nullable(),
  /** The billing account the spend is charged to, by its display name, where the provider has one
   *  separate from `account` (GCP). */
  billingAccount: z.string().nullable(),
  spend: CloudSpendFigureSchema.nullable(),
  /** Why there is no spend figure on a connected provider, and what would give one. */
  spendNote: z.string().nullable(),
  /** The credit the user entered for this account, where the provider takes one (AWS). */
  credit: CloudCreditSchema.nullable(),
  /** What is known about credit where Realm cannot read or be told it. */
  creditNote: z.string().nullable(),
  /** The one step that connects it, in words, and the command it comes down to where there is one. */
  setup: z.string().nullable(),
  setupCommand: z.string().nullable(),
  error: z.string().nullable(),
  /** The credential read is Realm's own Keychain item (`realm-cloud-<provider>`), so Disconnect can
   *  delete it. False for a key from the environment or another tool's config, which Realm never
   *  touches, and for AWS unless the server runs with REALM_AWS_HOSTS=1. */
  realmKey: z.boolean().default(false),
  /** The name of that Keychain item in the server's Realm home, which is what Disconnect deletes.
   *  Null when `realmKey` is false. */
  keyName: z.string().nullable().default(null),
});
export type CloudProviderReading = z.infer<typeof CloudProviderReadingSchema>;

/** `up` is billing for compute; `down` is stopped or in standby (disk or snapshot still bills);
 *  `changing` is on its way between the two. */
export const CloudMachineStateSchema = z.enum(["up", "down", "changing"]);
export type CloudMachineState = z.infer<typeof CloudMachineStateSchema>;

export const CloudMachineSchema = z.object({
  provider: CloudSpendProviderIdSchema,
  kind: z.enum(["vm", "sandbox"]),
  /** The provider's id: instance name, instance id, sandbox name. */
  id: z.string(),
  name: z.string(),
  region: z.string(),
  state: CloudMachineStateSchema,
  /** The provider's own word for it: RUNNING, stopped, STANDBY. */
  status: z.string(),
  /** When it last started, where the provider says. Null for a machine that is down, and for a
   *  Blaxel sandbox, which reports no wake time. */
  upSince: z.number().nullable(),
});
export type CloudMachine = z.infer<typeof CloudMachineSchema>;

export const CloudSpendSnapshotSchema = z.object({
  providers: z.array(CloudProviderReadingSchema),
  machines: z.array(CloudMachineSchema),
  /** When the machine lists were read. */
  machinesAsOf: z.number(),
});
export type CloudSpendSnapshot = z.infer<typeof CloudSpendSnapshotSchema>;

/** Running first, then changing, then down; by longest up within each. */
export function sortCloudMachines(machines: CloudMachine[]): CloudMachine[] {
  const rank: Record<CloudMachineState, number> = { up: 0, changing: 1, down: 2 };
  return [...machines].sort((a, b) =>
    rank[a.state] - rank[b.state]
    || (a.upSince ?? Infinity) - (b.upSince ?? Infinity)
    || a.name.localeCompare(b.name));
}
