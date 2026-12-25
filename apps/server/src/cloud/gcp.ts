import { execFile } from "node:child_process";
import type { CloudAccount, CloudEstimate, CloudHostEndpoint, CloudHostSpec, CloudHostState, GcpBillingAccount, SshTarget } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import { cliEnv, noCliEnv, type CliEnvOf } from "./cli-env";
import type { CloudProvider, CreateAccess, CreatedHost, FoundHost, MadeThing } from "./provider";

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

/** Compute Engine list prices in us-central1, USD. E2 is priced per vCPU and per GB of memory, so each
 *  standard shape is twice the one below it. Spot prices move up to daily; the 4 and 8 are the Nov 29
 *  2026 ones, and the rest are put at the same share of list. */
export const GCP_HOURLY: Record<string, { onDemand: number; spot: number }> = {
  "e2-micro": { onDemand: 0.0084, spot: 0.005 },
  "e2-small": { onDemand: 0.0168, spot: 0.010 },
  "e2-standard-2": { onDemand: 0.067, spot: 0.040 },
  "e2-standard-4": { onDemand: 0.134, spot: 0.080 },
  "e2-standard-8": { onDemand: 0.268, spot: 0.160 },
};
const PD_BALANCED_PER_GB_MONTH = 0.10;

/** The user Realm logs in to its VMs as. The guest agent makes it from the `ssh-keys` entry, with
 *  passwordless sudo, which idle stop's poweroff needs. */
export const GCP_LOGIN_USER = "realm";

export const OS_LOGIN_REQUIRED = "This Google Cloud project requires OS Login, which Realm cannot use yet. Pick another project, or ask its admin to allow metadata SSH keys.";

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

/** The last part of a Compute Engine resource URL: a zone's or machine type's name. */
const lastPart = (url: string) => url.slice(url.lastIndexOf("/") + 1);

/** An instance's URL, as a disk's `users` names it, as the ref Realm keeps. */
const refOfUrl = (url: string) => url.replace(/^https:\/\/[^/]+\/compute\/[^/]+\//, "");

const notFound = (e: unknown) => e instanceof CtlError && /was not found|notFound/.test(e.message);

/** An instance as `instances list` and `describe` answer it, with only what Realm reads. */
type Instance = {
  name: string; zone: string; status: string; machineType: string;
  disks?: { diskSizeGb?: string }[];
  scheduling?: { provisioningModel?: string };
  networkInterfaces?: { accessConfigs?: { natIP?: string }[] }[];
};
type Disk = { name: string; zone: string; sizeGb: string; users?: string[] };

/**
 * Compute Engine VMs through the user's gcloud sign-in. A host is a Debian VM with a pd-balanced boot
 * disk and no service account, which Realm logs in to with the computer's own key in the VM's
 * `ssh-keys` (SPEC 5.2): OS Login off, the project's own keys shut out, and its host keys read from
 * guest attributes. The boot disk goes with the VM on destroy.
 */
export class GcpProvider implements CloudProvider {
  readonly id = "gcp" as const;
  readonly pauseKind = "stop" as const;

  constructor(private run: Gcloud, private project: () => string | null) {}

  async connect(): Promise<CloudAccount> {
    if (await gcpActiveAccount(this.run) === null) throw new CtlError("CLOUD_SIGNED_OUT", "Not signed in to Google Cloud. Run gcloud auth login.");
    return { provider: "gcp", label: this.chosenProject(), regions: ["us-central1"] };
  }

  async create(name: string, spec: CloudHostSpec, access?: CreateAccess): Promise<CreatedHost> {
    const project = this.chosenProject();
    // The region's `-a` zone. us-central1, the only region Realm offers, has one.
    const zone = `${spec.region}-a`;
    if (await this.requiresOsLogin(project)) throw new CtlError("CLOUD_OS_LOGIN_REQUIRED", OS_LOGIN_REQUIRED);
    const metadata = ["enable-oslogin=FALSE", "enable-guest-attributes=TRUE", "block-project-ssh-keys=TRUE"];
    if (access) {
      // --metadata splits on commas, and an OpenSSH public line has none.
      if (access.sshPublicKey.includes(",")) throw new CtlError("CLOUD_PROVIDER_FAILED", "The computer's SSH key cannot go in Compute Engine metadata");
      metadata.push(`ssh-keys=${GCP_LOGIN_USER}:${access.sshPublicKey.trim()}`);
    }
    await this.run([
      "compute", "instances", "create", name, `--project=${project}`, `--zone=${zone}`,
      `--machine-type=${spec.size}`, `--boot-disk-size=${spec.diskGb}GB`, "--boot-disk-type=pd-balanced",
      "--image-family=debian-12", "--image-project=debian-cloud", "--labels=made-by=realm",
      "--no-service-account", "--no-scopes", `--metadata=${metadata.join(",")}`,
      ...(spec.spot ? ["--provisioning-model=SPOT", "--instance-termination-action=STOP"] : []),
    ]);
    // An instance's labels do not reach its boot disk, which is named after it, so it is labelled too:
    // a disk that outlives its VM is still listed. The VM is made and listed by its own label either way.
    await this.run(["compute", "disks", "add-labels", name, `--project=${project}`, `--zone=${zone}`, "--labels=made-by=realm"]).catch(() => {});
    return { providerRef: `projects/${project}/zones/${zone}/instances/${name}`, endpoint: null };
  }

  /**
   * Changes a made VM's machine type, the only thing Google lets change in place. Compute Engine takes
   * a new type only while the VM is stopped, so a running one is stopped, changed and started again; a
   * stopped one stays stopped. When Google refuses the type, a VM that was running is started again
   * and Google's error is passed on as it wrote it. When the type is taken and the start after it fails,
   * as it can when the zone has no room or the quota no CPUs for the bigger type, the VM stays stopped
   * with its new type and the start's error is passed on. Which type it ended up with is `sizeNow`'s.
   */
  async update(ref: string, spec: CloudHostSpec): Promise<void> {
    if (!GCP_HOURLY[spec.size]) {
      throw new CtlError("CLOUD_SPEC_FIXED", `Realm can change a Google Cloud machine to ${Object.keys(GCP_HOURLY).join(", ")}, not ${spec.size}`);
    }
    const vm = await this.run(instanceArgs("describe", ref)) as Instance;
    if (lastPart(vm.machineType) === spec.size) return;
    const running = vm.status === "RUNNING";
    if (!running && vm.status !== "TERMINATED") {
      throw new CtlError("CLOUD_HOST_BUSY", `${vm.name} is ${vm.status.toLowerCase()}. Change its machine type once it is running or stopped.`);
    }
    if (running) await this.pause(ref);
    try {
      await this.run([...instanceArgs("set-machine-type", ref), `--machine-type=${spec.size}`]);
    } catch (e) {
      // Google's refusal is the error worth showing; a start that fails after it shows in Edit as Stopped.
      if (running) await this.start(ref).catch(() => {});
      throw e;
    }
    if (running) await this.start(ref);
  }

  async sizeNow(ref: string): Promise<{ size: string; state: CloudHostState }> {
    const vm = await this.run(instanceArgs("describe", ref)) as Instance;
    return { size: lastPart(vm.machineType), state: STATES[vm.status] ?? "unknown" };
  }

  async start(ref: string): Promise<void> { await this.run(instanceArgs("start", ref)); }

  async pause(ref: string): Promise<void> { await this.run(instanceArgs("stop", ref)); }

  async destroy(ref: string): Promise<void> { await this.run([...instanceArgs("delete", ref), "--delete-disks=all"]); }

  async state(ref: string): Promise<CloudHostState | null> {
    try {
      const vm = await this.run(instanceArgs("describe", ref)) as Instance;
      return STATES[vm.status] ?? "unknown";
    } catch (e) {
      if (notFound(e)) return null;
      throw e;
    }
  }

  /** Reached through an SSH tunnel (`target`), never at an address of its own. */
  async endpoint(_ref: string): Promise<CloudHostEndpoint | null> { return null; }

  /** The VM's external address, which a stop and start can change. */
  async target(ref: string): Promise<SshTarget | null> {
    const vm = await this.run(instanceArgs("describe", ref)) as Instance;
    const ip = vm.networkInterfaces?.[0]?.accessConfigs?.[0]?.natIP;
    return ip ? { host: ip, port: 22, user: GCP_LOGIN_USER } : null;
  }

  /** The keys the guest agent wrote under `hostkeys/` in guest attributes, none until it has run. */
  async hostKeys(ref: string): Promise<string[]> {
    try {
      const rows = await this.run([...instanceArgs("get-guest-attributes", ref), "--query-path=hostkeys/"]) as { key: string; value: string }[] | null;
      return (rows ?? []).map((r) => `${r.key} ${r.value.trim()}`);
    } catch (e) {
      if (notFound(e)) return [];
      throw e;
    }
  }

  async findByName(name: string): Promise<FoundHost | null> {
    const project = this.chosenProject();
    const rows = await this.run(["compute", "instances", "list", `--project=${project}`, `--filter=name=${name} AND labels.made-by=realm`]) as Instance[] | null;
    const vm = rows?.find((r) => r.name === name);
    if (!vm) return null;
    return { providerRef: `projects/${project}/zones/${lastPart(vm.zone)}/instances/${name}`, endpoint: null, state: STATES[vm.status] ?? "unknown" };
  }

  /** Every VM labelled `made-by=realm` in the project, and every such disk no listed VM already holds.
   *  Nothing before a project is chosen, since Realm makes machines only in the chosen one. */
  async listMade(): Promise<MadeThing[]> {
    const project = this.project();
    if (project === null) return [];
    const label = ["--filter=labels.made-by=realm", `--project=${project}`];
    const [vms, disks] = await Promise.all([
      this.run(["compute", "instances", "list", ...label]) as Promise<Instance[] | null>,
      this.run(["compute", "disks", "list", ...label]) as Promise<Disk[] | null>,
    ]);
    const made: MadeThing[] = (vms ?? []).map((vm) => {
      const ref = `projects/${project}/zones/${lastPart(vm.zone)}/instances/${vm.name}`;
      const price = GCP_HOURLY[lastPart(vm.machineType)];
      const diskGb = (vm.disks ?? []).reduce((n, d) => n + Number(d.diskSizeGb ?? 0), 0);
      return {
        kind: "machine", name: vm.name, ref, of: null,
        perHour: price ? (vm.scheduling?.provisioningModel === "SPOT" ? price.spot : price.onDemand) : null,
        perMonth: PD_BALANCED_PER_GB_MONTH * diskGb, consoleUrl: this.consoleUrl(ref),
      };
    });
    const listed = new Set(made.map((m) => m.ref));
    for (const disk of disks ?? []) {
      const of = disk.users?.[0] ? refOfUrl(disk.users[0]) : null;
      if (of !== null && listed.has(of)) continue;
      const zone = lastPart(disk.zone);
      made.push({
        kind: "disk", name: disk.name, ref: `projects/${project}/zones/${zone}/disks/${disk.name}`, of, perHour: null,
        perMonth: PD_BALANCED_PER_GB_MONTH * Number(disk.sizeGb),
        consoleUrl: `https://console.cloud.google.com/compute/disksDetail/zones/${zone}/disks/${disk.name}?project=${project}`,
      });
    }
    return made;
  }

  consoleUrl(ref: string): string {
    const { project, zone, name } = parseRef(ref);
    return `https://console.cloud.google.com/compute/instancesDetail/zones/${zone}/instances/${name}?project=${project}`;
  }

  estimate(spec: CloudHostSpec): CloudEstimate {
    const price = GCP_HOURLY[spec.size];
    if (!price) throw new CtlError("CLOUD_NO_PRICE", `Realm has no list price for ${spec.size}`);
    return {
      runningPerHour: spec.spot ? price.spot : price.onDemand,
      pausedPerMonth: PD_BALANCED_PER_GB_MONTH * spec.diskGb,
      source: "Compute Engine list price, us-central1, Nov 2026",
    };
  }

  /** Whether the project or its organisation enforces OS Login, under which a VM ignores the key in its
   *  `ssh-keys`. A sign-in that may not read the policy goes on: the VM is then made as asked. */
  private async requiresOsLogin(project: string): Promise<boolean> {
    const policy = await this.run(["resource-manager", "org-policies", "describe", "compute.requireOsLogin", `--project=${project}`, "--effective"])
      .catch(() => null) as { booleanPolicy?: { enforced?: boolean } } | null;
    return policy?.booleanPolicy?.enforced === true;
  }

  private chosenProject(): string {
    const project = this.project();
    if (project === null) throw new CtlError("CLOUD_NO_PROJECT", "Choose the Google Cloud project for Realm's machines in Settings ▸ Devices.");
    return project;
  }
}
