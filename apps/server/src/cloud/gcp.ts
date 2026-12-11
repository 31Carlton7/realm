import { execFile } from "node:child_process";
import type { CloudAccount, CloudEstimate, CloudHostEndpoint, CloudHostSpec, CloudHostState, GcpBillingAccount } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import { cliEnv, noCliEnv, type CliEnvOf } from "./cli-env";
import type { CloudProvider, CreatedHost } from "./provider";

/** Runs `gcloud <args>` as the user's own sign-in and hands back its JSON output. Realm never reads or
 *  writes gcloud's credentials itself; it asks the CLI the user signed in with. */
export type Gcloud = (args: string[]) => Promise<unknown>;

/** gcloud with `env` laid over each call: a stored account's CLOUDSDK_CONFIG, or nothing for the
 *  user's own sign-in. */
export const gcloudIn = (envOf: CliEnvOf = noCliEnv): Gcloud => async (args) => {
  const env = cliEnv(await envOf());
  return new Promise((resolve, reject) => {
    execFile("gcloud", [...args, "--format=json", "--quiet"], { timeout: 300_000, maxBuffer: 16 << 20, env }, (err, stdout, stderr) => {
      if ((err as NodeJS.ErrnoException | null)?.code === "ENOENT") {
        reject(new CtlError("CLOUD_SIGNED_OUT", "The Google Cloud CLI is not installed. Install it, then run gcloud auth login."));
      } else if (err) {
        reject(new CtlError("CLOUD_PROVIDER_FAILED", String(stderr).trim() || err.message));
      } else {
        resolve(stdout.trim() === "" ? null : JSON.parse(stdout));
      }
    });
  });
};

export const gcloud = gcloudIn();

/** The account gcloud is signed in as, or null when nobody is. */
export async function gcpActiveAccount(run: Gcloud): Promise<string | null> {
  const accounts = await run(["auth", "list", "--filter=status:ACTIVE"]) as { account: string }[] | null;
  return accounts?.[0]?.account ?? null;
}

/** Every billing account the signed-in user can see. Which one carries credit is the user's call:
 *  Realm reads the list and never names an account itself. */
export async function gcpBillingAccounts(run: Gcloud): Promise<GcpBillingAccount[]> {
  const rows = await run(["billing", "accounts", "list"]) as { name: string; displayName: string; open: boolean }[] | null;
  return (rows ?? []).map((r) => ({ id: r.name.replace(/^billingAccounts\//, ""), name: r.displayName, open: r.open }));
}

/** The projects billed to one account, the only ones a machine made there would bill against. */
export async function gcpProjects(run: Gcloud, billingAccountId: string): Promise<string[]> {
  const rows = await run(["billing", "projects", "list", `--billing-account=${billingAccountId}`]) as { projectId: string; billingEnabled: boolean }[] | null;
  return (rows ?? []).filter((r) => r.billingEnabled).map((r) => r.projectId).sort();
}

/** Compute Engine list prices in us-central1, USD. E2 is priced per vCPU and per GB of memory, so the
 *  8-vCPU shape is exactly twice the 4. Spot prices move up to daily; these are the Nov 29 2026 ones. */
const HOURLY: Record<string, { onDemand: number; spot: number }> = {
  "e2-standard-4": { onDemand: 0.134, spot: 0.080 },
  "e2-standard-8": { onDemand: 0.268, spot: 0.160 },
};
const PD_BALANCED_PER_GB_MONTH = 0.10;

const STATES: Record<string, CloudHostState> = {
  PROVISIONING: "creating", STAGING: "starting", RUNNING: "running",
  STOPPING: "pausing", SUSPENDING: "pausing", TERMINATED: "paused", SUSPENDED: "paused",
};

/** `projects/<project>/zones/<zone>/instances/<name>`: everything a later call needs, so a host made
 *  under one project can still be stopped or removed after the user switches to another. */
function parseRef(ref: string): { project: string; zone: string; name: string } {
  const m = /^projects\/([^/]+)\/zones\/([^/]+)\/instances\/([^/]+)$/.exec(ref);
  if (!m) throw new CtlError("CLOUD_HOST_GONE", `${ref} is not a Compute Engine instance`);
  return { project: m[1]!, zone: m[2]!, name: m[3]! };
}

function instanceArgs(verb: string, ref: string): string[] {
  const { project, zone, name } = parseRef(ref);
  return ["compute", "instances", verb, name, `--project=${project}`, `--zone=${zone}`];
}

/**
 * Compute Engine VMs through the user's gcloud sign-in. A host is a Debian VM with a pd-balanced boot
 * disk, OS Login on and no service account key; the boot disk goes with the VM on destroy.
 */
export class GcpProvider implements CloudProvider {
  readonly id = "gcp" as const;
  readonly pauseKind = "stop" as const;

  constructor(private run: Gcloud, private project: () => string | null) {}

  async connect(): Promise<CloudAccount> {
    if (await gcpActiveAccount(this.run) === null) throw new CtlError("CLOUD_SIGNED_OUT", "Not signed in to Google Cloud. Run gcloud auth login.");
    return { provider: "gcp", label: this.chosenProject(), regions: ["us-central1"] };
  }

  async create(name: string, spec: CloudHostSpec): Promise<CreatedHost> {
    const project = this.chosenProject();
    // The region's `-a` zone. us-central1, the only region Realm offers, has one.
    const zone = `${spec.region}-a`;
    const metadata = ["enable-oslogin=TRUE", ...(spec.idleStopMinutes === null ? [] : [`realm-idle-stop-minutes=${spec.idleStopMinutes}`])];
    await this.run([
      "compute", "instances", "create", name, `--project=${project}`, `--zone=${zone}`,
      `--machine-type=${spec.size}`, `--boot-disk-size=${spec.diskGb}GB`, "--boot-disk-type=pd-balanced",
      "--image-family=debian-12", "--image-project=debian-cloud", "--labels=made-by=realm",
      `--metadata=${metadata.join(",")}`,
      ...(spec.spot ? ["--provisioning-model=SPOT", "--instance-termination-action=STOP"] : []),
    ]);
    return { providerRef: `projects/${project}/zones/${zone}/instances/${name}`, endpoint: null };
  }

  async start(ref: string): Promise<void> { await this.run(instanceArgs("start", ref)); }

  async pause(ref: string): Promise<void> { await this.run(instanceArgs("stop", ref)); }

  async destroy(ref: string): Promise<void> { await this.run([...instanceArgs("delete", ref), "--delete-disks=all"]); }

  async state(ref: string): Promise<CloudHostState | null> {
    try {
      const vm = await this.run(instanceArgs("describe", ref)) as { status: string };
      return STATES[vm.status] ?? "unknown";
    } catch (e) {
      if (e instanceof CtlError && /was not found|notFound/.test(e.message)) return null;
      throw e;
    }
  }

  /** Null until the host runtime joins the tailnet and reports its name; nothing here can dial it yet. */
  async endpoint(_ref: string): Promise<CloudHostEndpoint | null> { return null; }

  estimate(spec: CloudHostSpec): CloudEstimate {
    const price = HOURLY[spec.size];
    if (!price) throw new CtlError("CLOUD_NO_PRICE", `Realm has no list price for ${spec.size}`);
    return {
      runningPerHour: spec.spot ? price.spot : price.onDemand,
      pausedPerMonth: PD_BALANCED_PER_GB_MONTH * spec.diskGb,
      source: "Compute Engine list price, us-central1, Nov 2026",
    };
  }

  private chosenProject(): string {
    const project = this.project();
    if (project === null) throw new CtlError("CLOUD_NO_PROJECT", "Choose the Google Cloud project for Realm's machines in Settings ▸ Devices.");
    return project;
  }
}
