import { execFile } from "node:child_process";
import { DEFAULT_CLOUD_HOST_SPECS, type AzureSubscription, type CloudAccount, type CloudEstimate, type CloudHostEndpoint, type CloudHostSpec, type CloudHostState, type SshTarget } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import { AZURE_PRICED_REGIONS, azureEstimate } from "./azure-prices";
import { cliEnv, noCliEnv, type CliEnvOf } from "./cli-env";
import { consoleHostKeys, hostKeyOf } from "./console-host-keys";
import type { CloudProvider, CreateAccess, CreatedHost, FoundHost, MadeThing } from "./provider";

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

/** What Azure says when a delete lock blocks a delete. */
const LOCKED = /\bScopeLocked\b/;

/** How long Remove polls for a deleted group to be gone, ending before hosts.ts's REMOVE_WAIT_MS so
 *  the reason it gives is this one, and how often it asks. */
export const GROUP_DELETE_WAIT_MS = 10 * 60_000;
const GROUP_POLL_MS = 15_000;

const same = (a: string | undefined, b: string) => a !== undefined && a.toLowerCase() === b.toLowerCase();
const tagOf = (tags: Record<string, string> | null | undefined, key: string) => Object.entries(tags ?? {}).find(([k]) => same(k, key))?.[1];
const madeByRealm = (tags: Record<string, string> | null | undefined) => tagOf(tags, "made-by") === "realm";

/** A thing in a resource group as `az resource list` shows it. */
type Resource = { id?: string; name?: string; type?: string; tags?: Record<string, string> | null };
type Attached = { id?: string; deleteOption?: string };
type Vm = {
  location?: string; tags?: Record<string, string> | null; hardwareProfile?: { vmSize?: string };
  storageProfile?: { osDisk?: { diskSizeGb?: number; managedDisk?: { id?: string }; deleteOption?: string }; dataDisks?: { managedDisk?: { id?: string }; deleteOption?: string }[] };
  networkProfile?: { networkInterfaces?: Attached[] };
};

const VM_TYPE = "Microsoft.Compute/virtualMachines";
const DISK_TYPE = "Microsoft.Compute/disks";
/** What Realm names the OS disk of the machine `name`. */
const osDiskOf = (name: string) => `${name}-disk`;

/** Realm's own pieces, deleted one by one in this order when the group holds something Realm did not
 *  make. Each piece's children, such as a VM's extensions, go with it. */
const DELETE_ORDER: [type: string, args: (name: string) => string[]][] = [
  [VM_TYPE, (name) => ["vm", "delete", "--name", name, "--yes"]],
  ["Microsoft.Network/networkInterfaces", (name) => ["network", "nic", "delete", "--name", name]],
  [DISK_TYPE, (name) => ["disk", "delete", "--name", name, "--yes"]],
  ["Microsoft.Network/publicIPAddresses", (name) => ["network", "public-ip", "delete", "--name", name]],
  ["Microsoft.Network/networkSecurityGroups", (name) => ["network", "nsg", "delete", "--name", name]],
  ["Microsoft.Network/virtualNetworks", (name) => ["network", "vnet", "delete", "--name", name]],
];

/**
 * Which of a group's things are Realm's: those tagged made-by=realm, their children (a VM extension is
 * listed as a thing of its own, with no tags), and the OS disk of a VM of Realm's under the name Realm
 * gave it, which the VM's create does not tag until Realm's own `disk update` after it. A disk swapped
 * in as the OS disk since then has another name, and is not Realm's.
 */
function realmsIn(things: Resource[], vms: { name: string; vm: Vm }[]): (thing: Resource) => boolean {
  const tagged = things.filter((t) => t.id && madeByRealm(t.tags)).map((t) => t.id!.toLowerCase());
  const osDisks = vms.filter(({ vm }) => madeByRealm(vm.tags)).flatMap(({ name, vm }) => {
    const id = vm.storageProfile?.osDisk?.managedDisk?.id;
    return id && same(id.split("/").at(-1), osDiskOf(name)) ? [id] : [];
  });
  return (t) => {
    const id = t.id?.toLowerCase();
    if (id === undefined) return false;
    return tagged.some((mine) => id === mine || id.startsWith(`${mine}/`)) || osDisks.some((disk) => same(disk, id));
  };
}

const named = (things: Resource[]) => things.map((t) => t.name ?? t.id ?? "something with no name").join(", ");

/** The keys a Run Command reply printed on its stdout, which Azure puts between `[stdout]` and `[stderr]`. */
function runCommandKeys(reply: unknown): string[] {
  const message = (reply as { value?: { message?: string }[] } | null)?.value?.map((v) => v.message ?? "").join("\n") ?? "";
  const stdout = /\[stdout\]([^]*?)(?:\[stderr\]|$)/.exec(message)?.[1] ?? "";
  return stdout.split(/\r?\n/).flatMap((l) => hostKeyOf(l) ?? []);
}

type Usage = { name?: { value?: string; localizedValue?: string }; currentValue?: number | string; limit?: number | string };
type Sku = { name?: string; family?: string; capabilities?: { name?: string; value?: string }[]; locations?: string[]; restrictions?: { type?: string; values?: string[]; reasonCode?: string }[] };

/** What a VM costs, running and deallocated, from its size, region and OS disk; null where Realm has
 *  no price for it. */
function priced(vm: Vm): CloudEstimate | null {
  const size = vm.hardwareProfile?.vmSize, region = vm.location, diskGb = vm.storageProfile?.osDisk?.diskSizeGb;
  if (!size || !region || !diskGb) return null;
  try {
    return azureEstimate({ ...DEFAULT_CLOUD_HOST_SPECS.azure, size, region: region.toLowerCase(), diskGb });
  } catch (e) {
    if (e instanceof CtlError && e.code === "CLOUD_NO_PRICE") return null;
    throw e;
  }
}

/**
 * Virtual machines on the user's az sign-in, on the subscription they chose in Settings, each in a
 * resource group of its own. Realm logs in as `realm` with the computer's own key and pins the host
 * keys Azure's API shows. Stop deallocates, since a VM that is only stopped still bills for compute.
 * Remove deletes the machine's group, or only Realm's things in it when it holds something else.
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
    private sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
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
    const vnet = `${name}-vnet`, nsg = `${name}-nsg`, ip = `${name}-ip`, nic = `${name}-nic`, disk = osDiskOf(name);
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

  /**
   * Deletes the machine's resource group once its tags say Realm made it for this machine. When the
   * group holds anything Realm did not make, the group stays and Realm's own things in it are deleted
   * one by one, then read back. Nothing whose delete would take something of someone else's with it is
   * deleted, and a delete lock is never removed. Every failure throws CLOUD_REMOVE_UNFINISHED, so the
   * row stays.
   */
  async destroy(ref: string): Promise<void> {
    try {
      await this.removeGroup(ref);
    } catch (e) {
      throw new CtlError("CLOUD_REMOVE_UNFINISHED", e instanceof Error ? e.message : String(e));
    }
  }

  private async removeGroup(ref: string): Promise<void> {
    const { subscription, group, name } = parseRef(ref);
    if (!same(group, name) || !/^realm-/i.test(group)) {
      throw new CtlError("CLOUD_PROVIDER_FAILED", `${group} is not a resource group Realm made for ${name}, so Realm leaves it alone`);
    }
    const found = await this.group(subscription, group);
    if (found === null) return;
    if (!madeByRealm(found.tags) || tagOf(found.tags, "realm-host") !== name) {
      throw new CtlError("CLOUD_PROVIDER_FAILED", `The resource group ${group} does not carry Realm's tags for ${name}, so Realm leaves it alone`);
    }
    const vm = await this.vm(ref);
    if (vm && !madeByRealm(vm.tags)) {
      throw new CtlError("CLOUD_PROVIDER_FAILED", `The virtual machine ${name} does not carry Realm's made-by tag, so Realm leaves it alone`);
    }
    const things = await this.things(subscription, group);
    const realms = realmsIn(things, vm ? [{ name, vm }] : []);
    if (vm) {
      const { osDisk, dataDisks } = vm.storageProfile ?? {};
      const disks = [...osDisk ? [osDisk] : [], ...dataDisks ?? []].map((d) => ({ id: d.managedDisk?.id, deleteOption: d.deleteOption }));
      const attached = [...disks, ...vm.networkProfile?.networkInterfaces ?? []];
      const takes = attached.filter((a) => same(a.deleteOption, "Delete") && !things.some((t) => t.id && a.id && same(t.id, a.id) && realms(t)));
      if (takes.length > 0) {
        throw new CtlError("CLOUD_PROVIDER_FAILED", `Deleting ${name} would also delete ${takes.map((a) => a.id ?? "an attached piece").join(", ")}, which Realm did not make, so Realm leaves it alone`);
      }
    }
    const foreign = things.filter((t) => !realms(t));
    if (foreign.length === 0) await this.deleteGroup(subscription, group);
    else await this.deleteRealms(subscription, group, things.filter(realms));
  }

  /** Asks Azure to delete the group and polls until Azure says there is no such group. A read that
   *  fails, or a group still there when the wait runs out, throws. */
  private async deleteGroup(subscription: string, group: string): Promise<void> {
    await this.deleting(group, ["group", "delete", "--name", group, "--subscription", subscription, "--yes", "--no-wait"]);
    const until = this.clock() + GROUP_DELETE_WAIT_MS;
    while (await this.group(subscription, group) !== null) {
      if (this.clock() >= until) throw new CtlError("CLOUD_PROVIDER_FAILED", `Azure was still deleting ${group} after ${GROUP_DELETE_WAIT_MS / 60_000} minutes`);
      await this.sleep(GROUP_POLL_MS);
    }
  }

  /** Deletes Realm's things in `group` by name, in `DELETE_ORDER`, and throws naming any still there. */
  private async deleteRealms(subscription: string, group: string, mine: Resource[]): Promise<void> {
    for (const [type, args] of DELETE_ORDER) {
      for (const thing of mine.filter((t) => same(t.type, type) && t.name)) {
        // A NIC or disk the VM's delete took with it is not found, which the read back below confirms.
        await this.deleting(group, [...args(thing.name!), "--resource-group", group, "--subscription", subscription]).catch((e: unknown) => {
          if (!notFound(e)) throw e;
        });
      }
    }
    const left = (await this.things(subscription, group)).filter((t) => mine.some((m) => m.id && t.id && same(t.id, m.id)));
    if (left.length > 0) throw new CtlError("CLOUD_PROVIDER_FAILED", `Azure still has ${named(left)} in ${group}`);
  }

  /** Runs a delete, putting a delete lock in the owner's words: Realm never removes a lock. */
  private async deleting(group: string, args: string[]): Promise<void> {
    try {
      await this.run(args);
    } catch (e) {
      if (e instanceof CtlError && LOCKED.test(e.message)) {
        throw new CtlError("CLOUD_PROVIDER_FAILED", `${group} has a delete lock that Realm did not put there. Remove the lock in the portal, then Remove again. (${e.message})`);
      }
      throw e;
    }
  }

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
      return { state: await this.withoutVm(ref), stopped: false };
    }
    const power = view?.instanceView?.statuses?.find((s) => s.code?.startsWith("PowerState/"))?.code?.slice("PowerState/".length);
    return { state: POWER[power ?? ""] ?? "unknown", stopped: power === "stopped" };
  }

  /**
   * A machine whose VM Azure does not have: gone when its group is too, or holds only things Realm did
   * not make, which a Remove leaves there. A group that is empty, or still holds anything of Realm's,
   * or a disk named as Realm names a machine's OS disk, is a create or Remove that stopped part way,
   * whose pieces may still bill.
   */
  private async withoutVm(ref: string): Promise<CloudHostState | null> {
    const { subscription, group, name } = parseRef(ref);
    if (await this.group(subscription, group) === null) return null;
    const things = await this.things(subscription, group);
    const realms = realmsIn(things, []);
    const osDisk = (t: Resource) => same(t.type, DISK_TYPE) && same(t.name, osDiskOf(name));
    return things.length > 0 && !things.some((t) => realms(t) || osDisk(t)) ? null : "failed";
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

  /**
   * The groups tagged made-by=realm on the chosen subscription, and Realm's things in each: its
   * machines, priced with their disk and address, and a disk or public IP in a group with no machine
   * of Realm's left. Nothing Realm did not make is listed, and a failed read throws.
   */
  async listMade(): Promise<MadeThing[]> {
    const subscription = this.subscription();
    if (subscription === null) return [];
    const groups = await this.run(["group", "list", "--tag", MADE_BY_REALM, "--subscription", subscription]);
    if (!Array.isArray(groups)) throw new CtlError("CLOUD_PROVIDER_FAILED", "Azure did not list Realm's resource groups");
    const made: MadeThing[] = [];
    for (const g of groups as { name?: string; tags?: Record<string, string> }[]) {
      if (g.name && madeByRealm(g.tags)) made.push(...await this.madeIn(subscription, g.name));
    }
    return made;
  }

  private async madeIn(subscription: string, group: string): Promise<MadeThing[]> {
    const things = await this.things(subscription, group);
    const machines: { name: string; vm: Vm }[] = [];
    for (const t of things) {
      if (!t.name || !same(t.type, VM_TYPE) || !madeByRealm(t.tags)) continue;
      const vm = await this.vm(vmRef(subscription, group, t.name));
      if (vm) machines.push({ name: t.name, vm });
    }
    const realms = realmsIn(things, machines);
    const made: MadeThing[] = machines.map(({ name, vm }) => {
      const price = priced(vm);
      return { kind: "machine", name, ref: vmRef(subscription, group, name), of: null, perHour: price?.runningPerHour ?? null, perMonth: price?.pausedPerMonth ?? null, consoleUrl: null };
    });
    if (machines.length > 0) return made;
    // Only a disk is listed, unpriced: MadeByRealm has no kind for an address, and azure-prices.ts has
    // no price for a disk alone.
    return things.filter((t) => t.id && t.name && same(t.type, DISK_TYPE) && realms(t))
      .map((t) => ({ kind: "disk", name: t.name!, ref: t.id!, of: null, perHour: null, perMonth: null, consoleUrl: null }));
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

  /** The VM, null when Azure says it or its group is not there. */
  private async vm(ref: string): Promise<Vm | null> {
    try {
      return await this.run(["vm", "show", ...vmArgs(ref)]) as Vm | null;
    } catch (e) {
      if (notFound(e)) return null;
      throw e;
    }
  }

  /** Everything in the group. An answer that is not a list throws, never reads as an empty group. */
  private async things(subscription: string, group: string): Promise<Resource[]> {
    const listed = await this.run(["resource", "list", "--resource-group", group, "--subscription", subscription]);
    if (!Array.isArray(listed)) throw new CtlError("CLOUD_PROVIDER_FAILED", `Azure did not list what ${group} holds`);
    return listed as Resource[];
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
