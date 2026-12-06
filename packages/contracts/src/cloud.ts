import { z } from "zod";

/**
 * Cloud sessions: a session that runs on a machine Realm made on the user's own cloud account, where
 * a headless realm-server does the work and this Mac forwards to it and mirrors what it writes.
 *
 * Three providers, and they are not the same kind of thing:
 *
 *   - `gcp` — a Compute Engine VM with a persistent disk.
 *   - `aws` — an EC2 instance with an EBS volume. The same shape as `gcp`.
 *   - `blaxel` — a sandbox: a micro-VM Blaxel puts on standby by itself when no request reaches it,
 *     and wakes on the next one. There is no "stop" to call and no tailnet to join; Realm reaches it
 *     through the sandbox's preview URL.
 *
 * `azure` is reserved so a row written by a later build still parses; every provider not built is
 * refused by name rather than doing nothing.
 */
export const CloudProviderIdSchema = z.enum(["gcp", "aws", "blaxel", "azure"]);
export type CloudProviderId = z.infer<typeof CloudProviderIdSchema>;

/**
 * Where a host is in its life, as its provider last said. `paused` is a stopped VM on gcp and aws,
 * and a sandbox in standby on blaxel; either way the disk is kept and compute is not billed.
 * `unknown` is a row nobody has asked about since this Mac started.
 */
export const CloudHostStateSchema = z.enum([
  "unknown", "creating", "starting", "running", "pausing", "paused", "destroying", "failed",
]);
export type CloudHostState = z.infer<typeof CloudHostStateSchema>;

/**
 * How a host pauses. `stop` is something Realm (or the host's own idle timer) asks for, and `start`
 * undoes it in tens of seconds. `standby` is the provider's: it happens on its own once traffic stops
 * and the next request resumes it, so `pause` and `start` are no-ops for such a host.
 */
export const CloudPauseKindSchema = z.enum(["stop", "standby"]);
export type CloudPauseKind = z.infer<typeof CloudPauseKindSchema>;

/**
 * How this Mac reaches the host's realm-server.
 *   - `tailnet` — `realm serve --tailscale` on the host; the Mac dials its tailnet name. No port open.
 *   - `preview` — an HTTPS URL the provider serves in front of a port in the sandbox (blaxel). The
 *     provider terminates TLS, so Realm's access token is the only lock on it.
 */
export const CloudHostEndpointSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("tailnet"), hostname: z.string().min(1), port: z.number().int().min(1).max(65535) }),
  z.object({ kind: z.literal("preview"), url: z.string().url() }),
]);
export type CloudHostEndpoint = z.infer<typeof CloudHostEndpointSchema>;

/** What a host is made as. `size` is the provider's own word (`e2-standard-4`, `m7i.xlarge`, a Blaxel
 *  memory in MB as a string) because a size translated between providers is a size nobody asked for. */
export const CloudHostSpecSchema = z.object({
  provider: CloudProviderIdSchema,
  region: z.string().min(1),
  size: z.string().min(1),
  diskGb: z.number().int().positive(),
  /** Minutes with no turn running before a `stop` host stops itself. Null leaves it running. */
  idleStopMinutes: z.number().int().positive().nullable(),
  /** Spot or preemptible capacity, where the provider has it. A reclaim kills the turn in flight. */
  spot: z.boolean().default(false),
});
export type CloudHostSpec = z.infer<typeof CloudHostSpecSchema>;

/** What a new host is made as unless the user picks otherwise: a 4 vCPU / 16 GB VM with a 100 GB disk
 *  that stops after 30 idle minutes, or an 8 GB Blaxel sandbox with a 50 GB volume, which pauses by
 *  itself. Spot is opt-in everywhere. */
export const DEFAULT_CLOUD_HOST_SPECS = {
  gcp: { provider: "gcp", region: "us-central1", size: "e2-standard-4", diskGb: 100, idleStopMinutes: 30, spot: false },
  aws: { provider: "aws", region: "us-east-1", size: "m7g.xlarge", diskGb: 100, idleStopMinutes: 30, spot: false },
  blaxel: { provider: "blaxel", region: "us-pdx-1", size: "8192", diskGb: 50, idleStopMinutes: null, spot: false },
} as const satisfies Record<Exclude<CloudProviderId, "azure">, CloudHostSpec>;

export const CloudHostSchema = z.object({
  id: z.string(),
  provider: CloudProviderIdSchema,
  /** Null once the space it was made for is deleted: the host still exists and still bills. */
  spaceId: z.string().nullable(),
  name: z.string(),
  region: z.string(),
  spec: CloudHostSpecSchema,
  /** The provider's id for it — instance name, instance id, sandbox name. Null until create returns. */
  providerRef: z.string().nullable(),
  endpoint: CloudHostEndpointSchema.nullable(),
  realmVersion: z.string().nullable(),
  lastState: CloudHostStateSchema,
  lastStateAt: z.number().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type CloudHost = z.infer<typeof CloudHostSchema>;

/** The account a provider is signed in as, read from the user's own CLI sign-in and never written. */
export const CloudAccountSchema = z.object({
  provider: CloudProviderIdSchema,
  /** A GCP project, an AWS account id and profile, a Blaxel workspace. */
  label: z.string(),
  regions: z.array(z.string()),
});
export type CloudAccount = z.infer<typeof CloudAccountSchema>;

/** List prices for a spec, in USD. `pausedPerMonth` is what a paused host still costs: the disk, or a
 *  Blaxel volume and standby snapshot. `source` says where the numbers came from and when. */
export const CloudEstimateSchema = z.object({
  runningPerHour: z.number().nonnegative(),
  pausedPerMonth: z.number().nonnegative(),
  source: z.string(),
});
export type CloudEstimate = z.infer<typeof CloudEstimateSchema>;

/** A Google Cloud billing account as gcloud lists it. `id` is the bare id, without `billingAccounts/`. */
export const GcpBillingAccountSchema = z.object({ id: z.string(), name: z.string(), open: z.boolean() });
export type GcpBillingAccount = z.infer<typeof GcpBillingAccountSchema>;

/** A CLI sign-in the user disconnected from Realm: the gcloud account email, the AWS account id or
 *  the Blaxel workspace. Realm lists no machine made on it, makes none, and reads nothing with it,
 *  until the user reconnects it. The CLI stays signed in; Realm only remembers not to use it. */
export const CloudDisconnectedAccountSchema = z.object({
  provider: z.enum(["gcp", "aws", "blaxel"]),
  account: z.string().min(1),
  disconnectedAt: z.number(),
});
export type CloudDisconnectedAccount = z.infer<typeof CloudDisconnectedAccountSchema>;

/** What Settings shows about cloud machines. For GCP: the gcloud account (null with `problem` saying
 *  why), the billing accounts it can see and the projects billed to the chosen one, the user's two
 *  picks, and the shape and price a new machine would have. */
export const CloudStatusSchema = z.object({
  gcp: z.object({
    account: z.string().nullable(),
    problem: z.string().nullable(),
    billingAccounts: z.array(GcpBillingAccountSchema),
    billingAccount: z.string().nullable(),
    projects: z.array(z.string()),
    project: z.string().nullable(),
    spec: CloudHostSpecSchema,
    estimate: CloudEstimateSchema,
    /** Realm holds a key of its own for this provider in the Keychain, which Disconnect deletes.
     *  Separate from the CLI sign-in above, which stays whatever Disconnect does. */
    realmKey: z.boolean().default(false),
  }),
  /** The workspace the bl CLI is signed in to (null with `problem` saying why), and the shape and
   *  price a new sandbox would have. */
  blaxel: z.object({
    workspace: z.string().nullable(),
    problem: z.string().nullable(),
    spec: CloudHostSpecSchema,
    estimate: CloudEstimateSchema,
    realmKey: z.boolean().default(false),
  }),
  /** The account id the aws CLI is signed in to (null with `problem` saying why), and the shape and
   *  price a new instance would have. Null unless the server runs with REALM_AWS_HOSTS=1. */
  aws: z.object({
    account: z.string().nullable(),
    problem: z.string().nullable(),
    spec: CloudHostSpecSchema,
    estimate: CloudEstimateSchema,
    realmKey: z.boolean().default(false),
  }).nullable(),
  /** Machines made on a disconnected account are left out until it is reconnected. */
  hosts: z.array(CloudHostSchema),
  disconnectedAccounts: z.array(CloudDisconnectedAccountSchema).default([]),
});
export type CloudStatus = z.infer<typeof CloudStatusSchema>;
