import { execFile } from "node:child_process";
import { DEFAULT_CLOUD_HOST_SPECS, type AzureSubscription, type CloudAccount, type CloudEstimate, type CloudHostEndpoint, type CloudHostSpec, type CloudHostState, type SshTarget } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import { AZURE_PRICED_REGIONS, azureEstimate } from "./azure-prices";
import { cliEnv, noCliEnv, type CliEnvOf } from "./cli-env";
import type { CloudProvider, CreatedHost } from "./provider";

/** Runs `az <args>` as the user's own sign-in and hands back its JSON output. Realm never reads or
 *  writes the CLI's credentials itself, never runs `az account set`, and never registers, requests or
 *  accepts anything on the subscription: every call is a read, and each one on a subscription names
 *  it with `--subscription`, so the CLI's own default is left as the user set it. */
export type Az = (args: string[]) => Promise<unknown>;

/** What az prints when nobody is signed in or the sign-in has run out. Its exact words are not
 *  documented, so this is a guess to be checked on the first real run. */
const SIGNED_OUT = /az login|AADSTS\d+|refresh token|No subscriptions found/i;

/** Takes anything that looks like a bearer token or a secret out of what az printed, before it is
 *  shown or logged. */
export function withoutSecrets(text: string): string {
  return text
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]*/g, "[token]")
    .replace(/\b((?:access|refresh|id)_?token|client_?secret|password|secret)(["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, "$1$2[hidden]");
}

/** az with `env` laid over each call, always as JSON and with its warnings kept out of stderr. */
export const azIn = (envOf: CliEnvOf = noCliEnv): Az => async (args) => {
  const env = cliEnv(await envOf());
  return new Promise((resolve, reject) => {
    execFile("az", [...args, "--output", "json", "--only-show-errors"], { timeout: 300_000, maxBuffer: 16 << 20, env }, (err, stdout, stderr) => {
      const said = withoutSecrets(String(stderr).trim());
      if ((err as NodeJS.ErrnoException | null)?.code === "ENOENT") {
        reject(new CtlError("CLOUD_SIGNED_OUT", "The Azure CLI is not installed. Install it, then run az login."));
      } else if (err && SIGNED_OUT.test(said)) {
        reject(new CtlError("CLOUD_SIGNED_OUT", `Not signed in to Azure. Run az login. (${said})`));
      } else if (err) {
        reject(new CtlError("CLOUD_PROVIDER_FAILED", said || withoutSecrets(err.message)));
      } else {
        resolve(stdout.trim() === "" ? null : JSON.parse(stdout));
      }
    });
  });
};

export const az = azIn();

/** Who az is signed in as, or null when nobody is. `az account show` with no `--subscription` reads
 *  the CLI's own default, which is only asked for the user here. */
export async function azureAccount(run: Az): Promise<string | null> {
  try {
    const me = await run(["account", "show"]) as { user?: { name?: string } } | null;
    return me?.user?.name ?? null;
  } catch (e) {
    if (e instanceof CtlError && e.code === "CLOUD_SIGNED_OUT") return null;
    throw e;
  }
}

/** The subscriptions the sign-in can make machines on: those Azure says are `Enabled`. `az account
 *  list` lists every subscription of the sign-in and takes no `--subscription`. */
export async function azureSubscriptions(run: Az): Promise<AzureSubscription[]> {
  const rows = await run(["account", "list"]) as { id?: string; name?: string; state?: string }[] | null;
  return (rows ?? []).flatMap((r) => (r.id && r.state === "Enabled" ? [{ id: r.id, name: r.name ?? r.id }] : []));
}

/** The resource providers a VM, its disk, NIC, public IP, network security group and virtual network
 *  need on the subscription. */
export const AZURE_RESOURCE_PROVIDERS = ["Microsoft.Compute", "Microsoft.Network"];

export const AZURE_NOT_BUILT = "Realm cannot make or drive Azure machines yet.";
const notBuilt = () => new CtlError("CLOUD_AZURE_NOT_BUILT", AZURE_NOT_BUILT);

type Usage = { name?: { value?: string; localizedValue?: string }; currentValue?: number | string; limit?: number | string };
type Sku = { name?: string; family?: string; capabilities?: { name?: string; value?: string }[]; locations?: string[]; restrictions?: { type?: string; values?: string[]; reasonCode?: string }[] };

/**
 * Virtual machines on the user's az sign-in, on the subscription they chose in Settings. This build
 * signs in, lists subscriptions and runs the read-only checks Add needs; making, starting, stopping
 * and deleting machines come later and refuse with CLOUD_AZURE_NOT_BUILT until then.
 */
export class AzureProvider implements CloudProvider {
  readonly id = "azure" as const;
  readonly pauseKind = "stop" as const;

  /** Each subscription's regions, read once and kept while Realm runs. A failed read is not kept. */
  private regionsOf = new Map<string, Promise<string[]>>();

  constructor(private run: Az, private subscription: () => string | null) {}

  async connect(): Promise<CloudAccount> {
    if (await azureAccount(this.run) === null) throw new CtlError("CLOUD_SIGNED_OUT", "Not signed in to Azure. Run az login.");
    const subscription = await this.enabledSubscription();
    return { provider: "azure", label: subscription, regions: await this.regions(subscription) };
  }

  /**
   * The regions Realm has prices for where `vm list-skus` offers this subscription the default size,
   * so its family. A failed read, or one offering none of them, throws rather than answering with no
   * regions.
   */
  private regions(subscription: string): Promise<string[]> {
    let regions = this.regionsOf.get(subscription);
    if (!regions) {
      regions = this.readRegions(subscription);
      regions.catch(() => this.regionsOf.delete(subscription));
      this.regionsOf.set(subscription, regions);
    }
    return regions;
  }

  private async readRegions(subscription: string): Promise<string[]> {
    const size = DEFAULT_CLOUD_HOST_SPECS.azure.size;
    let skus: Sku[] | null;
    try {
      skus = await this.run(["vm", "list-skus", "--resource-type", "virtualMachines", "--size", size, "--subscription", subscription]) as Sku[] | null;
    } catch (e) {
      if (e instanceof CtlError && e.code === "CLOUD_SIGNED_OUT") throw e;
      throw new CtlError("CLOUD_PROVIDER_FAILED", `Azure did not say which regions this subscription can use: ${e instanceof Error ? e.message : String(e)}`);
    }
    const offered = new Set((skus ?? []).filter((s) => s.name === size).flatMap((s) => {
      const barred = (s.restrictions ?? []).filter((r) => r.type === "Location").flatMap((r) => r.values ?? []).map((l) => l.toLowerCase());
      return (s.locations ?? []).map((l) => l.toLowerCase()).filter((l) => !barred.includes(l));
    }));
    const regions = AZURE_PRICED_REGIONS.filter((r) => offered.has(r));
    if (regions.length === 0) throw new CtlError("CLOUD_PROVIDER_FAILED", `This Azure subscription is offered ${size} in none of the regions Realm has prices for`);
    return regions;
  }

  /**
   * Everything Azure would refuse a machine of `spec` for, asked before anything is made: the
   * resource providers it needs are registered, the size is offered to this subscription in the
   * region, and both the region's total vCPU quota and the size family's have room for it. Realm
   * never registers a provider or asks for quota itself; it says who can and where.
   */
  async check(spec: CloudHostSpec): Promise<void> {
    const subscription = await this.enabledSubscription();
    const on = ["--subscription", subscription];
    for (const namespace of AZURE_RESOURCE_PROVIDERS) {
      const provider = await this.run(["provider", "show", "--namespace", namespace, ...on]) as { registrationState?: string } | null;
      if (provider?.registrationState !== "Registered") {
        throw new CtlError("CLOUD_AZURE_NOT_REGISTERED",
          `Your Azure subscription has not turned on ${namespace}, which Realm needs to make a machine. Someone with Contributor or Owner on it can turn it on with az provider register --namespace ${namespace} or in the portal under Subscriptions ▸ Resource providers. Then press Try again.`);
      }
    }
    const skus = await this.run(["vm", "list-skus", "--location", spec.region, "--size", spec.size, "--resource-type", "virtualMachines", ...on]) as Sku[] | null;
    const sku = (skus ?? []).find((s) => s.name === spec.size);
    if (!sku || (sku.restrictions ?? []).some((r) => r.type === "Location")) {
      throw new CtlError("CLOUD_SPEC_MISMATCH", `This Azure subscription is not offered ${spec.size} in ${spec.region}. Pick another size or region.`);
    }
    const vcpus = Number(sku.capabilities?.find((c) => c.name === "vCPUs")?.value);
    if (!Number.isFinite(vcpus) || !sku.family) throw new CtlError("CLOUD_PROVIDER_FAILED", `Azure did not say how many vCPUs ${spec.size} has or which family it is in`);
    const usage = await this.run(["vm", "list-usage", "--location", spec.region, ...on]) as Usage[] | null;
    for (const tier of ["cores", sku.family]) {
      const row = (usage ?? []).find((u) => u.name?.value === tier);
      if (!row) throw new CtlError("CLOUD_PROVIDER_FAILED", `Azure did not say how many ${tier === "cores" ? "vCPUs" : `${tier} vCPUs`} this subscription may run in ${spec.region}`);
      const left = Number(row.limit) - Number(row.currentValue);
      if (!(left >= vcpus)) {
        const what = tier === "cores" ? "vCPUs" : row.name?.localizedValue ?? `${tier} vCPUs`;
        throw new CtlError("CLOUD_AZURE_QUOTA",
          `This subscription can run ${Math.max(0, left)} more ${what} in ${spec.region}; ${spec.size} needs ${vcpus}. Pick a smaller size or another region, or ask for more in the portal under Quotas.`);
      }
    }
  }

  /** Runs the checks, so a person trying it learns what Azure would refuse, then refuses: making a
   *  machine comes in a later build. */
  async create(_name: string, spec: CloudHostSpec): Promise<CreatedHost> {
    await this.check(spec);
    throw notBuilt();
  }

  async start(_ref: string): Promise<void> { throw notBuilt(); }

  async pause(_ref: string): Promise<void> { throw notBuilt(); }

  /** Never resolves: Remove keeps the row unless the provider has deleted the machine. */
  async destroy(_ref: string): Promise<void> { throw notBuilt(); }

  /** Never null, which would tell Remove the machine is gone and drop its row. */
  async state(_ref: string): Promise<CloudHostState | null> { throw notBuilt(); }

  /** Reached through the SSH tunnel, never at an address of its own. */
  async endpoint(_ref: string): Promise<CloudHostEndpoint | null> { return null; }

  async target(_ref: string): Promise<SshTarget | null> { throw notBuilt(); }

  async hostKeys(_ref: string): Promise<string[]> { throw notBuilt(); }

  estimate(spec: CloudHostSpec): CloudEstimate {
    return azureEstimate(spec);
  }

  /** The subscription chosen in Settings, while the sign-in still lists it as enabled. */
  private async enabledSubscription(): Promise<string> {
    const chosen = this.subscription();
    if (chosen === null) throw new CtlError("CLOUD_NO_PROJECT", "Choose the Azure subscription for Realm's machines in Settings ▸ Devices.");
    if (!(await azureSubscriptions(this.run)).some((s) => s.id === chosen)) {
      throw new CtlError("CLOUD_NO_PROJECT", `The Azure subscription ${chosen} is not enabled for this sign-in. Choose another in Settings ▸ Devices.`);
    }
    return chosen;
  }
}
