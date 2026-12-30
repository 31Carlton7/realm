import { execFile } from "node:child_process";
import { DEFAULT_CLOUD_HOST_SPECS, type AzureSubscription, type CloudAccount, type CloudEstimate, type CloudHostEndpoint, type CloudHostSpec, type CloudHostState, type SshTarget } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import { AZURE_PRICED_REGIONS, azureEstimate } from "./azure-prices";
import { cliEnv, noCliEnv, type CliEnvOf } from "./cli-env";
import { consoleHostKeys, hostKeyOf } from "./console-host-keys";
import type { CloudProvider, CreateAccess, CreatedHost, FoundHost } from "./provider";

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

export const AZURE_NOT_BUILT = "Realm cannot remove Azure machines yet.";
const notBuilt = () => new CtlError("CLOUD_AZURE_NOT_BUILT", AZURE_NOT_BUILT);

/** The admin user Realm logs in as, the same name as on Google Cloud. */
const AZURE_LOGIN_USER = "realm";
/** Debian 12 as Debian publishes it on Azure. Arm sizes carry a `p` among their feature letters
 *  (Standard_D4ps_v6, Standard_B2pls_v2). */
const DEBIAN_ARM64 = "Debian:debian-12:12-arm64:latest";
const DEBIAN_X64 = "Debian:debian-12:12-gen2:latest";
const isArm = (size: string) => /^Standard_[A-Z]+\d+[a-z]*p[a-z]*_v\d+$/.test(size);

const MADE_BY_REALM = "made-by=realm";
/** Azure's power states, and what each means for the bill. A VM that is `stopped` is still allocated
 *  and billed for compute, so it is never shown as paused: only `deallocated` is. */
const POWER: Record<string, CloudHostState> = {
  running: "running", starting: "starting", stopping: "pausing", stopped: "pausing", deallocating: "pausing", deallocated: "paused",
};

/** How long after a Start the backstop leaves a machine that still reads `stopped` alone: a started
 *  machine can read `stopped` before Azure shows it `starting`. */
export const START_GRACE_MS = 5 * 60_000;

/** The row Realm keeps for a machine, for the backstop: null for a machine that is no row of Realm's or
 *  whose row is being removed. `log` writes to that computer's own log. */
export type AzureRows = { rowOf(ref: string): { id: string } | null; log(hostId: string, line: string): void };

/** A machine's ref is its VM's ARM id, which names the subscription and the machine's own resource group. */
const vmRef = (subscription: string, group: string, name: string) =>
  `/subscriptions/${subscription}/resourceGroups/${group}/providers/Microsoft.Compute/virtualMachines/${name}`;

function parseRef(ref: string): { subscription: string; group: string; name: string } {
  const m = /^\/subscriptions\/([^/]+)\/resourceGroups\/([^/]+)\/providers\/Microsoft\.Compute\/virtualMachines\/([^/]+)$/i.exec(ref);
  if (!m) throw new CtlError("CLOUD_HOST_GONE", `${ref} is not an Azure virtual machine`);
  return { subscription: m[1]!, group: m[2]!, name: m[3]! };
}

const vmArgs = (ref: string) => {
  const { subscription, group, name } = parseRef(ref);
  return ["--resource-group", group, "--name", name, "--subscription", subscription];
};

const notFound = (e: unknown) => e instanceof CtlError && /\b(ResourceGroupNotFound|ResourceNotFound)\b/.test(e.message);

/** The keys a Run Command reply printed on its stdout, which Azure puts between `[stdout]` and `[stderr]`. */
function runCommandKeys(reply: unknown): string[] {
  const message = (reply as { value?: { message?: string }[] } | null)?.value?.map((v) => v.message ?? "").join("\n") ?? "";
  const stdout = /\[stdout\]([^]*?)(?:\[stderr\]|$)/.exec(message)?.[1] ?? "";
  return stdout.split(/\r?\n/).flatMap((l) => hostKeyOf(l) ?? []);
}

type Usage = { name?: { value?: string; localizedValue?: string }; currentValue?: number | string; limit?: number | string };
type Sku = { name?: string; family?: string; capabilities?: { name?: string; value?: string }[]; locations?: string[]; restrictions?: { type?: string; values?: string[]; reasonCode?: string }[] };

/**
 * Virtual machines on the user's az sign-in, on the subscription they chose in Settings, each in a
 * resource group of its own. Realm logs in as `realm` with the computer's own key and pins the host
 * keys Azure's API shows. Stop deallocates, since a VM that is only stopped still bills for compute.
 * Deleting machines comes later and refuses with CLOUD_AZURE_NOT_BUILT until then.
 */
export class AzureProvider implements CloudProvider {
  readonly id = "azure" as const;
  readonly pauseKind = "stop" as const;

  /** Each subscription's regions, read once and kept while Realm runs. A failed read is not kept. */
  private regionsOf = new Map<string, Promise<string[]>>();

  /** Refs Realm is deallocating now, by Stop or by the backstop. */
  private deallocating = new Set<string>();
  /** Refs the backstop deallocated in their current stopped spell. */
  private settled = new Set<string>();
  /** When each Start returned, by ref, and Infinity while one runs. */
  private started = new Map<string, number>();

  constructor(
    private run: Az, private subscription: () => string | null,
    private rows: AzureRows | null = null, private clock: () => number = Date.now,
  ) {}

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
  async check(spec: CloudHostSpec): Promise<string> {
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
    return subscription;
  }

  /**
   * Makes the machine in a resource group of its own, named after it, piece by piece so each piece
   * carries Realm's tag: virtual network, network security group and its SSH rule, a static public IP,
   * NIC, then the VM, whose OS disk and NIC go with it when it is deleted. The computer's key is the
   * VM's own SSH login setting, so there is no custom data. A create that fails part way leaves the
   * group, which `findByName` finds.
   */
  async create(name: string, spec: CloudHostSpec, access?: CreateAccess): Promise<CreatedHost> {
    const key = access?.sshPublicKey.trim();
    if (!key) throw new CtlError("CLOUD_PROVIDER_FAILED", "Realm needs the computer's SSH key to make an Azure machine");
    if (/[\r\n]/.test(key)) throw new CtlError("CLOUD_PROVIDER_FAILED", "The computer's SSH key is not one line");
    const subscription = await this.check(spec);
    const tags = ["--tags", MADE_BY_REALM];
    const inGroup = ["--resource-group", name, "--location", spec.region, "--subscription", subscription];
    const vnet = `${name}-vnet`, nsg = `${name}-nsg`, ip = `${name}-ip`, nic = `${name}-nic`, disk = `${name}-disk`;
    await this.run(["group", "create", "--name", name, "--location", spec.region, "--subscription", subscription, "--tags", MADE_BY_REALM, `realm-host=${name}`]);
    await this.run(["network", "vnet", "create", ...inGroup, "--name", vnet, "--address-prefixes", "10.0.0.0/16", "--subnet-name", "default", "--subnet-prefixes", "10.0.0.0/24", ...tags]);
    await this.run(["network", "nsg", "create", ...inGroup, "--name", nsg, ...tags]);
    // Realm logs in over SSH and reaches realm serve through a tunnel, so port 22 is the only port
    // open. It is open to any address, as Google Cloud's default network and Realm's AWS group open it.
    await this.run([
      "network", "nsg", "rule", "create", "--resource-group", name, "--nsg-name", nsg, "--name", "ssh", "--subscription", subscription,
      "--priority", "1000", "--direction", "Inbound", "--access", "Allow", "--protocol", "Tcp",
      "--source-address-prefixes", "*", "--source-port-ranges", "*", "--destination-address-prefixes", "*", "--destination-port-ranges", "22",
    ]);
    await this.run(["network", "public-ip", "create", ...inGroup, "--name", ip, "--sku", "Standard", "--allocation-method", "Static", ...tags]);
    await this.run([
      "network", "nic", "create", ...inGroup, "--name", nic, "--vnet-name", vnet, "--subnet", "default",
      "--network-security-group", nsg, "--public-ip-address", ip, "--accelerated-networking", "true", ...tags,
    ]);
    await this.run([
      "vm", "create", ...inGroup, "--name", name, "--nics", nic,
      "--image", isArm(spec.size) ? DEBIAN_ARM64 : DEBIAN_X64, "--size", spec.size,
      "--admin-username", AZURE_LOGIN_USER, "--authentication-type", "ssh", "--ssh-key-values", key,
      "--os-disk-name", disk, "--os-disk-size-gb", String(spec.diskGb), "--storage-sku", "StandardSSD_LRS",
      // The CLI's default keeps the OS disk and NIC when the VM is deleted.
      "--os-disk-delete-option", "Delete", "--nic-delete-option", "Delete",
      ...(spec.spot ? ["--priority", "Spot", "--eviction-policy", "Deallocate", "--max-price", "-1"] : []),
      ...tags, `realm-host=${name}`,
    ]);
    // The VM's create is not documented to tag the OS disk it makes.
    await this.run(["disk", "update", "--resource-group", name, "--name", disk, "--subscription", subscription, "--set", "tags.made-by=realm"]);
    return { providerRef: vmRef(subscription, name, name), endpoint: null };
  }

  /** A start Azure refuses, such as for no capacity in the region, fails with Azure's own words. */
  async start(ref: string): Promise<void> {
    this.started.set(ref, Infinity);
    try {
      await this.run(["vm", "start", ...vmArgs(ref)]);
    } finally {
      this.started.set(ref, this.clock());
    }
  }

  /** Deallocates, never `vm stop`: a stopped VM keeps its host and is billed for compute. */
  async pause(ref: string): Promise<void> {
    this.deallocating.add(ref);
    try {
      await this.run(["vm", "deallocate", ...vmArgs(ref)]);
    } finally {
      this.deallocating.delete(ref);
    }
  }

  /** Never resolves: Remove keeps the row unless the provider has deleted the machine. */
  async destroy(_ref: string): Promise<void> { throw notBuilt(); }

  /**
   * The VM's power state (`POWER`). Null only when Azure says neither the VM nor its group exists. A
   * group whose VM is missing is a create that failed part way, and its pieces may still bill, so it
   * is `failed`. Any other failure throws. A machine of Realm's that reads `stopped` is deallocated
   * (`backstop`), and still reads `pausing` until Azure says it is.
   */
  async state(ref: string): Promise<CloudHostState | null> {
    const { state, stopped } = await this.read(ref);
    if (stopped) this.backstop(ref);
    else this.settled.delete(ref);
    return state;
  }

  /** The state `state` answers, and whether Azure's own word for it was `stopped`. */
  private async read(ref: string): Promise<{ state: CloudHostState | null; stopped: boolean }> {
    let view: { instanceView?: { statuses?: { code?: string }[] } } | null;
    try {
      view = await this.run(["vm", "get-instance-view", ...vmArgs(ref)]) as typeof view;
    } catch (e) {
      if (!notFound(e)) throw e;
      const { subscription, group } = parseRef(ref);
      return { state: await this.group(subscription, group) === null ? null : "failed", stopped: false };
    }
    const power = view?.instanceView?.statuses?.find((s) => s.code?.startsWith("PowerState/"))?.code?.slice("PowerState/".length);
    return { state: POWER[power ?? ""] ?? "unknown", stopped: power === "stopped" };
  }

  /**
   * Deallocates a machine of Realm's that Azure shows `stopped`, as after a power off from inside it,
   * which keeps billing for compute. Once in each stopped spell, and again on a later read if that
   * call failed. Never while Realm is already deallocating it, nor soon after a Start was asked, and
   * never for a machine with no row or whose row is being removed. What happens goes to the
   * computer's log; the read that saw it is never failed by it.
   */
  private backstop(ref: string): void {
    if (this.deallocating.has(ref) || this.settled.has(ref)) return;
    const asked = this.started.get(ref);
    if (asked !== undefined && this.clock() - asked < START_GRACE_MS) return;
    let row: { id: string } | null = null;
    try {
      row = this.rows?.rowOf(ref) ?? null;
    } catch {
      return;
    }
    if (row !== null) void this.deallocateStopped(ref, row.id);
  }

  private async deallocateStopped(ref: string, hostId: string): Promise<void> {
    const why = "Azure showed this machine stopped, which still bills for compute";
    this.deallocating.add(ref);
    try {
      await this.run(["vm", "deallocate", ...vmArgs(ref)]);
      this.settled.add(ref);
      this.rows?.log(hostId, `${why}, so Realm deallocated it`);
    } catch (e) {
      this.rows?.log(hostId, `${why}, and Realm could not deallocate it: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.deallocating.delete(ref);
    }
  }

  /** The machine Realm made as `name`: its resource group, tagged as Realm's, and the VM in it. A group
   *  with no VM is still found, so a create that failed part way keeps a ref Remove can use. */
  async findByName(name: string): Promise<FoundHost | null> {
    const subscription = this.subscription();
    if (subscription === null) throw new CtlError("CLOUD_NO_PROJECT", "Choose the Azure subscription for Realm's machines in Settings ▸ Devices.");
    const group = await this.group(subscription, name);
    if (group === null) return null;
    if (group.tags?.["made-by"] !== "realm") {
      throw new CtlError("CLOUD_PROVIDER_FAILED", `The resource group ${name} does not carry Realm's made-by tag, so Realm leaves it alone`);
    }
    const providerRef = vmRef(subscription, name, name);
    return { providerRef, endpoint: null, state: (await this.read(providerRef)).state ?? "failed" };
  }

  /** Reached through the SSH tunnel, never at an address of its own. */
  async endpoint(_ref: string): Promise<CloudHostEndpoint | null> { return null; }

  /** The machine's static public IP, which Realm made with it. */
  async target(ref: string): Promise<SshTarget | null> {
    const { subscription, group, name } = parseRef(ref);
    try {
      const ip = await this.run(["network", "public-ip", "show", "--resource-group", group, "--name", `${name}-ip`, "--subscription", subscription]) as { ipAddress?: string } | null;
      return ip?.ipAddress ? { host: ip.ipAddress, port: 22, user: AZURE_LOGIN_USER } : null;
    } catch (e) {
      if (notFound(e)) return null;
      throw e;
    }
  }

  /**
   * The VM's host keys, read through Azure's signed-in API: Run Command prints the key files through
   * the VM agent, and the boot log is read for cloud-init's key block when Run Command shows none.
   * Empty while neither shows any. When both calls fail, Run Command's error is thrown.
   */
  async hostKeys(ref: string): Promise<string[]> {
    const args = vmArgs(ref);
    let failed: unknown = null;
    try {
      const keys = runCommandKeys(await this.run(["vm", "run-command", "invoke", ...args, "--command-id", "RunShellScript", "--scripts", "cat /etc/ssh/ssh_host_*_key.pub"]));
      if (keys.length > 0) return keys;
    } catch (e) {
      if (notFound(e)) return [];
      failed = e;
    }
    try {
      const log = await this.run(["vm", "boot-diagnostics", "get-boot-log", ...args]);
      return consoleHostKeys(typeof log === "string" ? log : "");
    } catch (e) {
      if (failed === null && notFound(e)) return [];
      throw failed ?? e;
    }
  }

  estimate(spec: CloudHostSpec): CloudEstimate {
    return azureEstimate(spec);
  }

  /** The resource group, null when Azure says there is none. */
  private async group(subscription: string, name: string): Promise<{ tags?: Record<string, string> } | null> {
    try {
      return await this.run(["group", "show", "--name", name, "--subscription", subscription]) as { tags?: Record<string, string> } | null;
    } catch (e) {
      if (notFound(e)) return null;
      throw e;
    }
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
