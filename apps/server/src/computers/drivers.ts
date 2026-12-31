import {
  BLAXEL_AUTO_REGION, BLAXEL_GRACE_MAX_SECONDS, BLAXEL_IDLE_CHOICES, BLAXEL_IMAGES, BLAXEL_KERNEL_OPTIONS, BLAXEL_KERNEL_WORDS, BLAXEL_MAX_AGE_CHOICES,
  BLAXEL_MEMORY_MB, BLAXEL_REGIONS, BLAXEL_RETENTION_CHOICES, DEFAULT_CLOUD_HOST_SPECS, blaxelMemoryWord,
  type Capabilities, type DriverMeta, type DriverOption,
} from "@realm/contracts";
import { AZURE_DISK_TIERS_GB } from "../cloud/azure-prices";
import type { CloudProvider } from "../cloud/provider";
import { CtlError } from "../ctl/errors";
import type { MachineDriverFactory } from "./driver";

/** AWS stays behind REALM_AWS_HOSTS=1 until an add and a remove have run against real AWS. */
export const awsHostsOn = () => process.env.REALM_AWS_HOSTS === "1";

/** Azure stays behind REALM_AZURE_HOSTS=1 until making, stopping and removing a machine are built and
 *  have run against real Azure. Without it Realm never runs az. */
export const azureHostsOn = () => process.env.REALM_AZURE_HOSTS === "1";

/** Another Mac stays behind REALM_MAC_HOSTS=1 until Realm can be installed on one: with it on, checking a
 *  computer the person has and its Connect step read a Mac instead of refusing it. */
export const macHostsOn = () => process.env.REALM_MAC_HOSTS === "1";

/**
 * Which kinds of computer Add offers in this release, one switch each, so a kind comes back by its line
 * here alone. 3.2 offers a Linux computer the person has and Google Cloud; AWS waits on its gate, and
 * Blaxel on 3.2.x. A kind switched off still lists, edits and removes the computers already made with
 * it. Another Mac is not a kind yet: checking a computer the person has refuses one unless macHostsOn.
 */
export const OFFERED_IN_ADD: Record<string, () => boolean> = {
  existing: () => true,
  gcp: () => true,
  aws: awsHostsOn,
  azure: azureHostsOn,
  blaxel: () => false,
};

/** Whether Add offers the kind `id`. One this list does not name yet, such as a test's, is offered. */
export const offeredInAdd = (id: string): boolean => OFFERED_IN_ADD[id]?.() ?? true;

/** How long a computer waits with no turn and no client before it stops itself. Its switch is never. */
export const IDLE_STOP_CHOICES = [
  { value: "15", label: "15 minutes" }, { value: "30", label: "30 minutes" }, { value: "60", label: "1 hour" },
  { value: "120", label: "2 hours" }, { value: "240", label: "4 hours" },
];

/**
 * Refuses a changed value that `driver` lists no choice for, from the list alone, so it is refused
 * before a provider or the computer is asked anything. A value the computer already has stays, listed
 * or not, so one made with a type no longer offered still saves its other fields. A field fixed at
 * create is left to the caller, which refuses any change to it.
 */
export function refuseUnlisted(driver: DriverMeta, was: Record<string, unknown>, next: Record<string, unknown>): void {
  for (const option of driver.options) {
    if (option.type !== "choice" || !option.choices || option.mutable === "no" || !(option.key in next)) continue;
    const value = String(next[option.key]);
    if (value === String(was[option.key]) || option.choices.some((c) => c.value === value)) continue;
    // A label that only adds detail to its value ("e2-micro · 2 shared vCPU, 1 GB") is named by the value;
    // one that says it differently ("8 GB, 4 CPUs" for 8192) is named as the sheet says it.
    const words = option.choices.map((c) => (c.label.startsWith(c.value) ? c.value : c.label));
    const offered = words.join(words.some((w) => w.includes(",")) ? "; " : ", ");
    throw new CtlError("CLOUD_SPEC_FIXED", `${driver.name} offers ${offered} as its ${option.label.toLowerCase()}, not ${value}`);
  }
}

/** A VM's fields as today's create takes them. Its labels, and when it stops itself once Realm runs
 *  on it, can be changed after create; a driver that can change its size says so itself. */
function vmOptions(sizeLabel: string): DriverOption[] {
  return [
    { key: "region", label: "Region", type: "string", group: "basic", mutable: "no", required: true },
    { key: "size", label: sizeLabel, type: "string", group: "advanced", mutable: "no", required: true },
    { key: "diskGb", label: "Disk", type: "size", group: "advanced", mutable: "no", min: 1 },
    { key: "idleStopMinutes", label: "Stop when idle", type: "duration", choices: IDLE_STOP_CHOICES, default: 30, group: "advanced", mutable: "live" },
    { key: "spot", label: "Spot", type: "boolean", group: "advanced", mutable: "no", default: false },
    { key: "labels", label: "Labels", type: "labels", group: "advanced", mutable: "live" },
  ];
}

/** A VM is logged in to over SSH with the computer's own key and reached through a tunnel (SPEC 5.2).
 *  A rename changes Realm's name for one, never the instance's. */
const VM_CAPABILITIES: Capabilities = {
  stop: true, resize: "none", growDisk: "none", spot: true, gpu: false, idleStop: "host", rename: true, shell: "ssh", link: "ssh-tunnel",
};

const choices = (values: readonly (string | number)[]) => values.map((v) => ({ value: String(v), label: String(v) }));

/** The default shape, the one preset each driver has until Small, Medium and Large come in. */
function defaultPreset(spec: (typeof DEFAULT_CLOUD_HOST_SPECS)[keyof typeof DEFAULT_CLOUD_HOST_SPECS], vcpu: number, memoryGb: number) {
  const { provider: _, ...options } = spec;
  return { id: "default", label: "Default", vcpu, memoryGb, options };
}

/** Small, Medium and Large (SPEC decision 3), Medium being the default shape. */
const sizePreset = (provider: "gcp" | "aws" | "azure", id: string, label: string, size: string, vcpu: number, memoryGb: number) => {
  const { provider: _, ...options } = DEFAULT_CLOUD_HOST_SPECS[provider];
  return { id, label, vcpu, memoryGb, options: { ...options, size } };
};

/** The E2 types Realm has list prices for (`GCP_HOURLY`), which a VM can move between in place. */
const GCP_MACHINE_TYPES = [
  { value: "e2-micro", label: "e2-micro · 2 shared vCPU, 1 GB" },
  { value: "e2-small", label: "e2-small · 2 shared vCPU, 2 GB" },
  { value: "e2-standard-2", label: "e2-standard-2 · 2 vCPU, 8 GB" },
  { value: "e2-standard-4", label: "e2-standard-4 · 4 vCPU, 16 GB" },
  { value: "e2-standard-8", label: "e2-standard-8 · 8 vCPU, 32 GB" },
];

/** Its machine type changes from Edit with a stop and start (`GcpProvider.update`). */
export const GCP_DRIVER: DriverMeta = {
  id: "gcp", kind: "machine", name: "Google Cloud", logo: "googleCloud",
  options: vmOptions("Machine type").map((o): DriverOption => (o.key === "size" ? { ...o, type: "choice", choices: GCP_MACHINE_TYPES, mutable: "restart" } : o)),
  presets: [
    sizePreset("gcp", "small", "Small", "e2-standard-2", 2, 8),
    sizePreset("gcp", "medium", "Medium", DEFAULT_CLOUD_HOST_SPECS.gcp.size, 4, 16),
    sizePreset("gcp", "large", "Large", "e2-standard-8", 8, 32),
  ],
  capabilities: { ...VM_CAPABILITIES, resize: "cold" },
};

/** The Graviton types Realm has list prices for (`aws.ts`), arm64 like the Debian image it boots.
 *  Setup asks of the instance only arm64 and 5 GB free on its volume, which the disk size sets. The
 *  t4g types are burstable, for a light computer. */
const AWS_INSTANCE_TYPES = [
  { value: "t4g.small", label: "t4g.small · 2 burstable vCPU, 2 GB" },
  { value: "t4g.medium", label: "t4g.medium · 2 burstable vCPU, 4 GB" },
  { value: "m7g.large", label: "m7g.large · 2 vCPU, 8 GB" },
  { value: "m7g.xlarge", label: "m7g.xlarge · 4 vCPU, 16 GB" },
  { value: "m7g.2xlarge", label: "m7g.2xlarge · 8 vCPU, 32 GB" },
];

/** Its instance type is fixed once made. */
export const AWS_DRIVER: DriverMeta = {
  id: "aws", kind: "machine", name: "AWS", logo: "aws",
  options: vmOptions("Instance type").map((o): DriverOption => (o.key === "size" ? { ...o, type: "choice", choices: AWS_INSTANCE_TYPES } : o)),
  presets: [
    sizePreset("aws", "small", "Small", "m7g.large", 2, 8),
    sizePreset("aws", "medium", "Medium", DEFAULT_CLOUD_HOST_SPECS.aws.size, 4, 16),
    sizePreset("aws", "large", "Large", "m7g.2xlarge", 8, 32),
  ],
  capabilities: VM_CAPABILITIES,
};

/** The sizes Realm has list prices for (`azure-prices.ts`): Cobalt 100 arm64, the smallest burstable
 *  arm64 size that still runs Realm, and x64. */
const AZURE_SIZES = [
  { value: "Standard_D2ps_v6", label: "D2ps v6 · 2 vCPU, 8 GB, arm64" },
  { value: "Standard_D4ps_v6", label: "D4ps v6 · 4 vCPU, 16 GB, arm64" },
  { value: "Standard_D8ps_v6", label: "D8ps v6 · 8 vCPU, 32 GB, arm64" },
  { value: "Standard_B2pls_v2", label: "B2pls v2 · 2 burstable vCPU, 4 GB, arm64" },
  { value: "Standard_D2s_v5", label: "D2s v5 · 2 vCPU, 8 GB, x64" },
  { value: "Standard_D4s_v5", label: "D4s v5 · 4 vCPU, 16 GB, x64" },
];

/** Signed in and checked only: making a machine comes later. Its size is fixed once made, and its disk
 *  is one of the tiers Azure bills by, since a size between two bills as the larger. */
export const AZURE_DRIVER: DriverMeta = {
  id: "azure", kind: "machine", name: "Azure", logo: "linux",
  options: vmOptions("Size").map((o): DriverOption => {
    if (o.key === "size") return { ...o, type: "choice", choices: AZURE_SIZES };
    if (o.key === "diskGb") return { ...o, type: "choice", choices: AZURE_DISK_TIERS_GB.map((gb) => ({ value: String(gb), label: `${gb} GB` })) };
    return o;
  }),
  presets: [
    sizePreset("azure", "small", "Small", "Standard_D2ps_v6", 2, 8),
    sizePreset("azure", "medium", "Medium", DEFAULT_CLOUD_HOST_SPECS.azure.size, 4, 16),
    sizePreset("azure", "large", "Large", "Standard_D8ps_v6", 8, 32),
  ],
  capabilities: VM_CAPABILITIES,
};

const durations = (presets: readonly (readonly [string, string])[]) => [{ value: "", label: "Never" }, ...presets.map(([value, label]) => ({ value, label }))];

/** What Blaxel lets change on a made sandbox, option by option from its docs: memory, image and
 *  variables restart it; the volume grows in place and never shrinks; the name in Blaxel, labels, the
 *  expiry, the external id and how long its record is kept apply at once. Region, ports, both graces,
 *  memory for files, kernel, volume template, scratch disk and network are fixed at create (`CloudHostService.update`). */
export const BLAXEL_DRIVER: DriverMeta = {
  id: "blaxel", kind: "machine", name: "Blaxel", logo: "blaxel",
  options: [
    { key: "region", label: "Region", type: "choice", choices: [...choices(BLAXEL_REGIONS), { value: BLAXEL_AUTO_REGION, label: "Closest to you" }], group: "basic", mutable: "no", required: true },
    { key: "size", label: "Memory", type: "choice", choices: BLAXEL_MEMORY_MB.map((mb) => ({ value: String(mb), label: blaxelMemoryWord(mb) })), group: "basic", mutable: "restart", required: true },
    { key: "diskGb", label: "Volume", type: "size", group: "advanced", mutable: "live", min: 1 },
    { key: "image", label: "Image", type: "string", choices: choices(BLAXEL_IMAGES), group: "advanced", mutable: "restart" },
    { key: "displayName", label: "Name in Blaxel", type: "string", group: "advanced", mutable: "live" },
    { key: "labels", label: "Labels", type: "labels", group: "advanced", mutable: "live" },
    { key: "ports", label: "Ports", type: "string", group: "advanced", mutable: "no" },
    { key: "envs", label: "Variables", type: "secret", group: "advanced", mutable: "restart" },
    { key: "maxAge", label: "Delete after", type: "duration", choices: durations(BLAXEL_MAX_AGE_CHOICES), group: "advanced", mutable: "live" },
    { key: "idleDelete", label: "Delete when idle for", type: "duration", choices: durations(BLAXEL_IDLE_CHOICES), group: "advanced", mutable: "live" },
    { key: "deleteAt", label: "Delete on", type: "date", group: "advanced", mutable: "live" },
    { key: "standbyGraceSeconds", label: "Standby grace, seconds", type: "number", group: "advanced", mutable: "no", min: 0, max: BLAXEL_GRACE_MAX_SECONDS },
    { key: "terminationGraceSeconds", label: "Termination grace, seconds", type: "number", group: "advanced", mutable: "no", min: 0, max: BLAXEL_GRACE_MAX_SECONDS },
    { key: "externalId", label: "External id", type: "string", group: "advanced", mutable: "live" },
    { key: "terminatedRetention", label: "Keep its record after deletion", type: "duration",
      choices: [{ value: "", label: "5 minutes" }, ...BLAXEL_RETENTION_CHOICES.map(([value, label]) => ({ value, label }))], group: "advanced", mutable: "live" },
    { key: "diskPercent", label: "Memory for files, %", type: "number", group: "advanced", mutable: "no", min: 10, max: 95 },
    { key: "kernel", label: "Kernel", type: "string", choices: BLAXEL_KERNEL_OPTIONS.map((k) => ({ value: k, label: BLAXEL_KERNEL_WORDS[k] })), group: "advanced", mutable: "no" },
    { key: "volumeTemplate", label: "Volume template", type: "string", group: "advanced", mutable: "no" },
    { key: "scratchGb", label: "Scratch disk", type: "size", group: "advanced", mutable: "no", min: 1 },
    { key: "scratchPath", label: "Scratch disk at", type: "string", group: "advanced", mutable: "no" },
    { key: "network", label: "Network", type: "string", group: "advanced", mutable: "no" },
  ],
  presets: [defaultPreset(DEFAULT_CLOUD_HOST_SPECS.blaxel, 4, 8)],
  capabilities: { stop: false, resize: "cold", growDisk: "hot", spot: false, gpu: false, idleStop: "provider", rename: false, shell: "exec", link: "preview", previews: true },
};

/** A computer the person already has, reached over SSH with their own keys first and Realm's after.
 *  Only its name can change once it is added. */
export const EXISTING_DRIVER: DriverMeta = {
  id: "existing", kind: "attach", name: "A computer you have", logo: "linux",
  options: [
    { key: "host", label: "Address", help: "user@host, an IP, or a tailnet name", type: "string", group: "basic", mutable: "no", required: true },
    { key: "name", label: "Name in Realm", type: "string", group: "basic", mutable: "live", required: true },
    { key: "port", label: "Port", type: "number", group: "basic", mutable: "no", default: 22, min: 1, max: 65535 },
    { key: "user", label: "User", type: "string", group: "advanced", mutable: "no" },
  ],
  presets: [],
  capabilities: { stop: false, resize: "none", growDisk: "none", spot: false, gpu: false, idleStop: "none", rename: true, shell: "ssh", link: "ssh-tunnel" },
};

/** The kinds of computer that are attached rather than made, listed before the ones made. */
export const ATTACH_DRIVERS: DriverMeta[] = [EXISTING_DRIVER];

/**
 * The registry: every driver this build has. A provider's CLI sign-in drives the machines made as
 * the CLI, and `stored` gives the driver for an account Realm stores. A test, or a later driver, adds
 * itself to this list and nothing else.
 */
export function cloudDrivers(
  cli: Partial<Record<"gcp" | "aws" | "blaxel" | "azure", CloudProvider>>,
  stored: (accountId: string) => CloudProvider | undefined = () => undefined,
): MachineDriverFactory[] {
  const factory = (meta: DriverMeta, own: CloudProvider | undefined): MachineDriverFactory =>
    ({ ...meta, kind: "machine", forAccount: (accountId) => (accountId === null ? own : stored(accountId)) });
  return [
    factory(GCP_DRIVER, cli.gcp),
    { ...factory(AWS_DRIVER, cli.aws), offered: awsHostsOn },
    factory(BLAXEL_DRIVER, cli.blaxel),
    { ...factory(AZURE_DRIVER, cli.azure), offered: azureHostsOn },
  ];
}
