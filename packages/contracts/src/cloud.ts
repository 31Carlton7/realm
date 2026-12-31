import { z } from "zod";
import { DriverIdSchema, DriverMetaSchema, SetupStateSchema } from "./computers";
import { IdSchema } from "./ids";

/**
 * Cloud sessions: a session that runs on a machine Realm made on the user's own cloud account, where
 * a headless realm-server does the work and this Mac forwards to it and mirrors what it writes.
 *
 * Three providers, and they are not the same kind of thing:
 *
 *   - `gcp` — a Compute Engine VM with a persistent disk.
 *   - `aws` — an EC2 instance with an EBS volume. The same shape as `gcp`.
 *   - `azure` — a virtual machine with a managed disk, the same shape again. Signed in and checked
 *     only, behind REALM_AZURE_HOSTS=1, until making one is built.
 *   - `blaxel` — a sandbox: a micro-VM Blaxel puts on standby by itself when no request reaches it,
 *     and wakes on the next one. There is no "stop" to call and no tailnet to join; Realm reaches it
 *     through the sandbox's preview URL.
 *
 * A provider is a driver id (`DriverIdSchema`), checked against the server's registry rather than a
 * list here, so a row written by a later build still parses and a provider not built is refused by
 * name rather than doing nothing.
 */

/** The providers whose accounts Realm can store and disconnect: account sign-in is still written
 *  per provider (`cloud/accounts.ts`). */
export const CloudAccountProviderSchema = z.enum(["gcp", "aws", "blaxel", "azure"]);
export type CloudAccountProvider = z.infer<typeof CloudAccountProviderSchema>;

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
 *   - `ssh-tunnel`: realm serve listens on the host's 127.0.0.1 only; the Mac reaches it through an
 *     `ssh -L` the tunnel manager keeps (`computers/tunnels.ts`), to the row's SSH target and remote port.
 */
export const CloudHostEndpointSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("tailnet"), hostname: z.string().min(1), port: z.number().int().min(1).max(65535) }),
  z.object({ kind: z.literal("preview"), url: z.string().url() }),
  z.object({ kind: z.literal("ssh-tunnel") }),
]);
export type CloudHostEndpoint = z.infer<typeof CloudHostEndpointSchema>;

/** The regions Blaxel offers self-service sandboxes in (docs.blaxel.ai/Infrastructure/Regions). */
export const BLAXEL_REGIONS = ["us-pdx-1", "us-was-1", "eu-lon-1", "eu-fra-1"] as const;
/** Blaxel's own pick of the region closest to the person (same page). A sandbox made with it is kept
 *  as the region Blaxel chose. */
export const BLAXEL_AUTO_REGION = "auto";

/** Where a sandbox's volume is mounted, as its home, so REALM_HOME, worktrees, caches and agent sign-ins
 *  outlive standby and a crash (the sandbox's own filesystem is a RAM overlay). */
export const BLAXEL_HOME = "/home/realm";

/** Sandbox memory sizes in MB that Realm offers. Blaxel's docs give 8 GB 4 CPUs and 16 GB 6 CPUs, and no count for the other sizes. */
export const BLAXEL_MEMORY_MB = [2048, 4096, 8192, 16384, 32768] as const;

const DOCUMENTED_CPUS: Record<number, number> = { 8192: 4, 16384: 6 };

/** "8 GB, 4 CPUs": a memory size as Realm says it everywhere, with the CPU count where Blaxel's docs give one. */
export const blaxelMemoryWord = (mb: number) => {
  const cpus = DOCUMENTED_CPUS[mb];
  return `${mb / 1024} GB${cpus ? `, ${cpus} CPUs` : ""}`;
};

/** The image a new sandbox is made with. Rows from before it was the default were made with
 *  `blaxel/base-image:latest`, and `StoredCloudHostSpecSchema` reads them so. */
export const BLAXEL_DEFAULT_IMAGE = "blaxel/ts-app:latest";

/** Blaxel's public sandbox images (docs.blaxel.ai/Sandboxes/Templates). Any other image the workspace
 *  can pull, one built with `bl deploy` included, is typed in instead. */
export const BLAXEL_IMAGES = [
  "blaxel/base-image:latest", "blaxel/py-app:latest", "blaxel/ts-app:latest", "blaxel/node:latest",
  "blaxel/claude-code:latest", "blaxel/codex:latest", "blaxel/nextjs:latest", "blaxel/vite:latest",
  "blaxel/astro:latest", "blaxel/expo:latest", "blaxel/chromium:latest", "blaxel/lightpanda:latest",
  "blaxel/playwright-chromium:latest", "blaxel/playwright-firefox:latest", "blaxel/docker-in-sandbox:latest",
  "blaxel/xfce-vnc:latest", "blaxel/cua-xfce:latest", "blaxel/jupyter-notebook:latest",
  "blaxel/jupyter-server:latest", "blaxel/benchmark:latest",
] as const;

/** The variable Realm sets on every sandbox, so Blaxel keeps no log of what runs there: setup prints
 *  Realm's access token (docs.blaxel.ai/Sandboxes/Processes). A person's variable of that name, in
 *  any letter case, is never sent, and no edit can change or remove Realm's. */
export const BLAXEL_LOGGING_VARIABLE = "SANDBOX_DISABLE_PROCESS_LOGGING";
export const isRealmVariable = (name: string) => name.trim().toUpperCase() === BLAXEL_LOGGING_VARIABLE;

/** What the sheets offer for a sandbox's two expiry durations. Any other duration Blaxel takes is kept. */
export const BLAXEL_MAX_AGE_CHOICES = [["1h", "1 hour"], ["1d", "1 day"], ["7d", "7 days"], ["30d", "30 days"]] as const;
export const BLAXEL_IDLE_CHOICES = [["1h", "1 hour"], ["1d", "1 day"], ["7d", "7 days"]] as const;
/** How long Blaxel keeps a deleted sandbox's record and logs, besides its own 5 minutes. Its quota
 *  may cap it. */
export const BLAXEL_RETENTION_CHOICES = [["1h", "1 hour"], ["1d", "1 day"], ["7d", "7 days"]] as const;

/** Ports a sandbox cannot declare: 80, 443 and 8080 are Blaxel's own, and realm serve listens on 8787. */
export const BLAXEL_RESERVED_PORTS = [80, 443, 8080, 8787] as const;

/** A Blaxel duration: a whole number of seconds, minutes, hours, days or weeks ("30m", "7d"), and at
 *  least Blaxel's own minimum for the policy, which it refuses below (docs.blaxel.ai/Sandboxes/Expiration). */
const UNIT_SECONDS: Record<string, number> = { s: 1, m: 60, h: 3_600, d: 86_400, w: 604_800 };
const DURATION = /^[1-9]\d*[smhdw]$/;
const blaxelDuration = (minSeconds: number, min: string) => z.string()
  .regex(DURATION, "a duration such as 30m, 24h or 7d")
  .refine((v) => !DURATION.test(v) || Number(v.slice(0, -1)) * UNIT_SECONDS[v.slice(-1)]! >= minSeconds, `at least ${min}`);

/** Blaxel's kernel options (`runtime.extraArgs`, docs.blaxel.ai/api-reference/compute/create-sandbox),
 *  each sent as `enabled`. nfs works only on Mark 3.0; the rest but iptables only on Carbon (Mark 3.1). */
export const BLAXEL_KERNEL_OPTIONS = ["iptables", "nfs", "tun", "android", "landlock", "kernelExtensions", "kernelPreview"] as const;
export type BlaxelKernelOption = (typeof BLAXEL_KERNEL_OPTIONS)[number];
export const BLAXEL_KERNEL_WORDS: Record<BlaxelKernelOption, string> = {
  iptables: "iptables", nfs: "NFS", tun: "TUN", android: "Android", landlock: "Landlock",
  kernelExtensions: "Kernel extensions", kernelPreview: "Preview kernel",
};
/** Which generation a kernel option needs, as the sheet says it beside the option. */
export const BLAXEL_KERNEL_GENERATION: Partial<Record<BlaxelKernelOption, string>> = {
  nfs: "Mark 3.0 only", tun: "Carbon only", android: "Carbon only", landlock: "Carbon only",
  kernelExtensions: "Carbon only, with Android", kernelPreview: "Carbon only",
};

/** Pairs the `extraArgs` reference says Blaxel refuses at create. */
const KERNEL_CLASHES: [BlaxelKernelOption, BlaxelKernelOption][] = [
  ["android", "nfs"], ["landlock", "android"], ["landlock", "nfs"], ["kernelPreview", "landlock"], ["kernelPreview", "nfs"],
];

/** The first kernel choice Blaxel would refuse, in a sentence naming both sides, or null. */
export function blaxelKernelProblem(kernel: readonly BlaxelKernelOption[]): string | null {
  const on = (k: BlaxelKernelOption) => kernel.includes(k);
  const word = (k: BlaxelKernelOption) => BLAXEL_KERNEL_WORDS[k];
  for (const [a, b] of KERNEL_CLASHES) {
    if (on(a) && on(b)) return `${word(a)} cannot be used with ${word(b)}.`;
  }
  if (on("kernelExtensions") && !on("android")) return `${word("kernelExtensions")} work only with ${word("android")}.`;
  if (on("kernelPreview") && on("tun") && !on("android")) return `${word("kernelPreview")} cannot be used with ${word("tun")} unless ${word("android")} is on too.`;
  return null;
}

/** Seconds a sandbox has after Blaxel's standby (SIGUSR2) and delete (SIGTERM) signals before it is
 *  frozen or deleted. Blaxel sends neither signal at 0, its own default, and refuses over 300
 *  (docs.blaxel.ai/Sandboxes/Lifecycle-signals). Realm's default is 0 too: realm serve handles neither
 *  signal yet, so SIGUSR2 would end it, or the sandbox would bill the whole wait at every standby. */
export const BLAXEL_GRACE_MAX_SECONDS = 300;
const graceSeconds = z.number().int().min(0).max(BLAXEL_GRACE_MAX_SECONDS).default(0);

/** Hosts a sandbox reaches while Realm sets it up and runs its agents, so the sheet warns about a proxy
 *  allowlist that leaves one out. Setup's downloads fall back to the Mac's copy; an agent's API has no
 *  fallback. */
export const BLAXEL_REALM_HOSTS = [
  // Realm's server tarball: computers/downloads.json, a GitHub release, which redirects to its file host.
  "github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com",
  // The pinned `claude` package: NPM_REGISTRY in apps/server/src/computers/install-file.ts.
  "registry.npmjs.org",
  // Claude Code's own API, which every turn on the sandbox dials.
  "api.anthropic.com",
] as const;

/** Whether a proxy domain pattern covers a host. `*.example.com` covers `a.example.com` and
 *  `a.b.example.com` but not `example.com` (docs.blaxel.ai/Sandboxes/Proxy-domains). */
export function blaxelDomainCovers(pattern: string, host: string): boolean {
  const p = pattern.trim().toLowerCase();
  return p === "*" || p === host || (p.startsWith("*.") && host.endsWith(p.slice(1)));
}

/** Realm's hosts an allowlist leaves out. An empty allowlist lets every host through. */
export function blaxelHostsLeftOut(allowed: readonly string[]): string[] {
  if (allowed.length === 0) return [];
  return BLAXEL_REALM_HOSTS.filter((host) => !allowed.some((p) => blaxelDomainCovers(p, host)));
}

/** Firewall rulesets (`network.firewall.rulesets`). Blaxel's third, `default`, does nothing. */
export const BLAXEL_FIREWALL_RULESETS = ["proxy", "dedicated-ip"] as const;
export type BlaxelFirewallRuleset = (typeof BLAXEL_FIREWALL_RULESETS)[number];
export const BLAXEL_FIREWALL_WORDS: Record<BlaxelFirewallRuleset, string> = {
  proxy: "Only through the proxy", "dedicated-ip": "Only through the egress gateway",
};

const domain = z.string().trim().regex(/^(\*|(\*\.)?[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*)$/, "a domain such as api.example.com or *.example.com");
const secretName = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/, "up to 64 letters, digits, dashes and underscores");

/**
 * A sandbox's network (docs.blaxel.ai/Sandboxes/Proxy and the create reference's `network`). `vpc`
 * goes in the spec beside `network`. A proxy rule's secret values are sent to Blaxel at create and
 * never kept, like variable values: a stored spec has only their names. The top-level
 * `allowedDomains` and `forbiddenDomains` are deprecated in favour of the proxy's and not offered.
 */
export const BlaxelNetworkSchema = z.object({
  vpc: z.string().trim().min(1).nullable().default(null),
  subnet: z.string().trim().min(1).nullable().default(null),
  /** A gateway that exists in the workspace's default VPC, for a dedicated outbound IP. */
  egressGateway: z.string().trim().min(1).nullable().default(null),
  egressMode: z.string().trim().min(1).nullable().default(null),
  allowedDomains: z.array(domain).default([]),
  forbiddenDomains: z.array(domain).default([]),
  /** Domains that skip the proxy and go direct. */
  bypass: z.array(domain).default([]),
  routing: z.array(z.object({
    destinations: z.array(domain).min(1),
    headers: z.record(z.string()).default({}),
    body: z.record(z.string()).default({}),
    secrets: z.array(z.object({ name: secretName, value: z.string().optional() })).default([]),
  }).superRefine((r, ctx) => {
    const names = r.secrets.map((s) => s.name);
    names.forEach((name, i) => {
      if (names.indexOf(name) !== i) ctx.addIssue({ code: "custom", path: ["secrets", i, "name"], message: `${name} is listed twice` });
    });
  })).default([]),
  firewall: z.array(z.enum(BLAXEL_FIREWALL_RULESETS)).default([]),
});
export type BlaxelNetwork = z.infer<typeof BlaxelNetworkSchema>;

/** A sandbox's network as Edit's read-only line says it, or null at every default. Secrets by name only. */
export function blaxelNetworkWords(n: BlaxelNetwork): string | null {
  const list = (xs: readonly string[]) => xs.join(", ");
  const parts = [
    n.vpc && `VPC ${n.vpc}`, n.subnet && `subnet ${n.subnet}`,
    n.egressGateway && `egress through ${n.egressGateway}${n.egressMode ? ` (${n.egressMode})` : ""}`,
    !n.egressGateway && n.egressMode && `egress ${n.egressMode}`,
    n.allowedDomains.length > 0 && `allows ${list(n.allowedDomains)}`,
    n.forbiddenDomains.length > 0 && `forbids ${list(n.forbiddenDomains)}`,
    n.bypass.length > 0 && `bypasses ${list(n.bypass)}`,
    ...n.routing.map((r) => `to ${list(r.destinations)}${r.secrets.length > 0 ? ` with secrets ${list(r.secrets.map((x) => x.name))}` : ""}`),
    n.firewall.length > 0 && `firewall: ${list(n.firewall.map((f) => BLAXEL_FIREWALL_WORDS[f].toLowerCase()))}`,
  ].filter((p): p is string => typeof p === "string" && p !== "");
  return parts.length > 0 ? parts.join("; ") : null;
}

/** Whether a sandbox has secrets Blaxel's proxy injects, whose values Realm does not keep. */
export const blaxelHasProxySecrets = (n: BlaxelNetwork) => n.routing.some((r) => r.secrets.length > 0);

/** The first network choice Blaxel would refuse with the kernel and memory-for-files choices, in a
 *  sentence naming both sides, or null. Firewalled sandboxes run on Mark 3.0 only
 *  (docs.blaxel.ai/Sandboxes/Proxy-domains); Android, Landlock and the preview kernel are refused on
 *  Mark 3.0 and memory for files is Carbon only (create reference, `runtime`). Without Android, the
 *  preview kernel cannot be used with a dedicated egress gateway (same). */
export function blaxelNetworkProblem(n: BlaxelNetwork, kernel: readonly BlaxelKernelOption[], diskPercent: number | null): string | null {
  if (n.firewall.length > 0) {
    const carbon = kernel.find((k) => k === "android" || k === "landlock" || k === "kernelPreview");
    if (carbon) return `A firewall runs only on Mark 3.0, and ${BLAXEL_KERNEL_WORDS[carbon]} needs Carbon.`;
    if (diskPercent !== null) return "A firewall runs only on Mark 3.0, and memory for files needs Carbon.";
  }
  if (n.egressGateway !== null && kernel.includes("kernelPreview") && !kernel.includes("android")) {
    return `${BLAXEL_KERNEL_WORDS.kernelPreview} cannot be used with an egress gateway unless ${BLAXEL_KERNEL_WORDS.android} is on too.`;
  }
  return null;
}

/** The absolute path a mount really lands on, so `/home//realm` and `/home/x/../realm` are seen as
 *  `/home/realm`. By hand because the renderer has no `node:path`. */
function resolvedPath(path: string): string {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "" && part !== ".") parts.push(part);
  }
  return `/${parts.join("/")}`;
}

/**
 * Everything about a Blaxel sandbox besides its region, memory and volume size, which are the spec's
 * own `region`, `size` and `diskGb`. Each field defaults to what Realm made before the options
 * existed, so a spec with no `blaxel` at all makes the same sandbox it always did.
 *
 * The three expiry fields become Blaxel expiration policies (`ttl-max-age`, `ttl-idle`, `date`), and
 * each deletes the sandbox when it comes due. Its volume is a separate resource and stays.
 *
 * Variable values are sent to Blaxel at create and never kept: a stored spec has only their names.
 */
export const BlaxelSandboxOptionsSchema = z.object({
  /** Debian 12 with glibc, which Realm's own Node build needs (seen inside a real sandbox, Dec 29 2026). */
  image: z.string().trim().min(1).default(BLAXEL_DEFAULT_IMAGE),
  /** What Blaxel's console shows instead of the sandbox's name. */
  displayName: z.string().max(63).nullable().default(null),
  labels: z.record(z.string()).default({}),
  /** Ports besides realm serve's, reachable through the sandbox API. */
  ports: z.array(z.object({
    target: z.number().int().min(1).max(65535),
    protocol: z.enum(["HTTP", "TCP", "UDP", "TLS"]).default("HTTP"),
  })).default([]),
  envs: z.array(z.object({
    name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/, "letters, digits and underscores, not starting with a digit"),
    value: z.string().optional(),
    secret: z.boolean().default(false),
  })).default([]),
  /** Delete this long after it was made. */
  maxAge: blaxelDuration(300, "5m").nullable().default(null),
  /** Delete after this long with no standby or wake. A sandbox busy the whole time counts as idle. */
  idleDelete: blaxelDuration(60, "1m").nullable().default(null),
  /** Delete at this moment, ISO 8601. */
  deleteAt: z.string().datetime({ offset: true }).nullable().default(null),
  /** Seconds the sandbox keeps running after Blaxel's standby signal before it is frozen. */
  standbyGraceSeconds: graceSeconds,
  /** Seconds the sandbox keeps running after Blaxel's delete signal before it is deleted. */
  terminationGraceSeconds: graceSeconds,
  /** The person's own id for it, to find it by in Blaxel. Blaxel keeps one once set. */
  externalId: z.string().regex(/^[A-Za-z0-9-]{1,64}$/, "up to 64 letters, digits and dashes").nullable().default(null),
  /** How long Blaxel keeps its record, and logs, after it is deleted. Null is Blaxel's 5 minutes. */
  terminatedRetention: z.string().regex(DURATION, "a duration such as 1h or 7d").nullable().default(null),
  /** The share of its memory its files can use, Carbon only. Null is Blaxel's 80. */
  diskPercent: z.number().int().min(10).max(95).nullable().default(null),
  kernel: z.array(z.enum(BLAXEL_KERNEL_OPTIONS)).default([]),
  /** A volume template its volume starts from: `name`, `name:3` or `name:latest`. */
  volumeTemplate: z.string().trim().regex(/^\S+$/, "a template name, with no spaces").nullable().default(null),
  /** A scratch disk made with the sandbox and gone when it stops: its size and where it is mounted. */
  scratchGb: z.number().int().positive().nullable().default(null),
  scratchPath: z.string().regex(/^\/[^\0]+$/, "an absolute path such as /scratch").nullable().default(null),
  network: BlaxelNetworkSchema.default({}),
}).superRefine((o, ctx) => {
  const ports = o.ports.map((p) => p.target);
  ports.forEach((port, i) => {
    if ((BLAXEL_RESERVED_PORTS as readonly number[]).includes(port)) {
      ctx.addIssue({ code: "custom", path: ["ports", i, "target"], message: `Port ${port} is taken by Blaxel or realm serve` });
    } else if (ports.indexOf(port) !== i) {
      ctx.addIssue({ code: "custom", path: ["ports", i, "target"], message: `Port ${port} is listed twice` });
    }
  });
  const names = o.envs.map((e) => e.name);
  names.forEach((name, i) => {
    if (names.indexOf(name) !== i) ctx.addIssue({ code: "custom", path: ["envs", i, "name"], message: `${name} is listed twice` });
  });
  const kernel = blaxelKernelProblem(o.kernel);
  if (kernel) ctx.addIssue({ code: "custom", path: ["kernel"], message: kernel.slice(0, -1) });
  const network = blaxelNetworkProblem(o.network, o.kernel, o.diskPercent);
  if (network) ctx.addIssue({ code: "custom", path: ["network"], message: network.slice(0, -1) });
  if ((o.scratchGb === null) !== (o.scratchPath === null)) {
    ctx.addIssue({ code: "custom", path: [o.scratchGb === null ? "scratchGb" : "scratchPath"], message: "A scratch disk needs both a size and a path" });
  }
  const path = o.scratchPath === null ? null : resolvedPath(o.scratchPath);
  if (path !== null && (path === "/" || `${BLAXEL_HOME}/`.startsWith(`${path}/`) || path.startsWith(`${BLAXEL_HOME}/`))) {
    ctx.addIssue({ code: "custom", path: ["scratchPath"], message: `The scratch disk cannot go at ${o.scratchPath}: Realm's volume is mounted at ${BLAXEL_HOME}` });
  }
});
export type BlaxelSandboxOptions = z.infer<typeof BlaxelSandboxOptionsSchema>;

/** What a host is made as. `size` is the provider's own word (`e2-standard-4`, `m7i.xlarge`, a Blaxel
 *  memory in MB as a string) because a size translated between providers is a size nobody asked for. */
export const CloudHostSpecSchema = z.object({
  provider: DriverIdSchema,
  region: z.string().min(1),
  size: z.string().min(1),
  diskGb: z.number().int().positive(),
  /** Minutes with no turn running before a `stop` host stops itself. Null leaves it running. */
  idleStopMinutes: z.number().int().positive().nullable(),
  /** Set on a computer made by Realm 3.2 or later, or once a person picks idle stop in Edit. Before 3.2
   *  the minutes above were stored and never enforced, so a row without this counts as never. */
  idleStopSet: z.literal(true).optional(),
  /** Spot or preemptible capacity, where the provider has it. A reclaim kills the turn in flight. */
  spot: z.boolean().default(false),
  /** A Blaxel sandbox's other options. Absent means every default. */
  blaxel: BlaxelSandboxOptionsSchema.optional(),
});
export type CloudHostSpec = z.infer<typeof CloudHostSpecSchema>;

/** A spec as a row keeps it. A sandbox made before Realm gave sandboxes lifecycle graces was made with
 *  neither, so a grace its row does not have is 0, never today's default, and one made before the
 *  options existed was made on Blaxel's base image: every change sends the whole sandbox again from the
 *  row, and must not change what it was made with. */
export const StoredCloudHostSpecSchema = z.preprocess((raw) => {
  if (typeof raw !== "object" || raw === null || (raw as { provider?: unknown }).provider !== "blaxel") return raw;
  const spec = raw as { blaxel?: Record<string, unknown> };
  return { ...spec, blaxel: { standbyGraceSeconds: 0, terminationGraceSeconds: 0, image: "blaxel/base-image:latest", ...spec.blaxel } };
}, CloudHostSpecSchema);

/** What a new host is made as unless the user picks otherwise: a 4 vCPU / 16 GB VM with a 100 GB disk
 *  that stops after 30 idle minutes, or an 8 GB Blaxel sandbox with an 8 GB volume, which pauses by
 *  itself. Blaxel refuses a volume over the plan's limit, and on the plan Realm was tried on 9 GB was
 *  refused and 8 GB taken (Dec 29 2026), so the default fits it; any size can still be picked. Spot is
 *  opt-in everywhere. */
export const DEFAULT_CLOUD_HOST_SPECS = {
  gcp: { provider: "gcp", region: "us-central1", size: "e2-standard-4", diskGb: 100, idleStopMinutes: 30, spot: false },
  aws: { provider: "aws", region: "us-east-1", size: "m7g.xlarge", diskGb: 100, idleStopMinutes: 30, spot: false },
  blaxel: { provider: "blaxel", region: "us-pdx-1", size: "8192", diskGb: 8, idleStopMinutes: null, spot: false },
  /** 64 GB, since a managed disk bills at its tier and 100 GB would bill as 128. */
  azure: { provider: "azure", region: "eastus", size: "Standard_D4ps_v6", diskGb: 64, idleStopMinutes: 30, spot: false },
} as const satisfies Record<CloudAccountProvider, CloudHostSpec>;

/** Blaxel list prices, USD (blaxel.ai/pricing, Dec 4 2026). Compute is billed per GB of memory per
 *  active second, CPU scaling with it; standby compute is free, its memory snapshot is not. */
const BLAXEL_PER_GB_SECOND = 0.0000115;
const BLAXEL_VOLUME_PER_GB_MONTH = 0.12;
const BLAXEL_SNAPSHOT_PER_GB_MONTH = 0.20;

/** What a Blaxel volume of this many GB costs a month. */
export const blaxelVolumePerMonth = (gb: number) => BLAXEL_VOLUME_PER_GB_MONTH * gb;

/** What a Blaxel sandbox of this memory (MB, as the spec's `size`) and volume costs, or null for a
 *  size that is not a number of MB. Shared so the create sheet can price a choice as it is made. */
export function blaxelEstimate(spec: Pick<CloudHostSpec, "size" | "diskGb">): CloudEstimate | null {
  const memoryGb = Number(spec.size) / 1024;
  if (!(memoryGb > 0)) return null;
  const round = (n: number) => Math.round(n * 10_000) / 10_000;
  return {
    runningPerHour: round(BLAXEL_PER_GB_SECOND * 3600 * memoryGb),
    pausedPerMonth: round(blaxelVolumePerMonth(spec.diskGb) + BLAXEL_SNAPSHOT_PER_GB_MONTH * memoryGb),
    source: "Blaxel list price, Dec 2026",
  };
}

export const CloudHostSchema = z.object({
  id: z.string(),
  provider: DriverIdSchema,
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
  /** Who it was made as: the gcloud account, AWS account id or Blaxel workspace. Null for a host made
   *  before hosts kept it. */
  account: z.string().nullable().default(null),
  /** The account Realm stores that made it (`CloudStoredAccount.id`), or null for the CLI sign-in. */
  accountId: z.string().nullable().default(null),
  /** The name and mark of the driver that made it, as `Host.driver` carries them: `cloud.status` sets
   *  it from the registry, since `computers.drivers` leaves AWS out while REALM_AWS_HOSTS is off. */
  driver: DriverMetaSchema.pick({ name: true, logo: true }).optional(),
  /** Set when a Remove ran past its wait or the provider refused it, and the provider has not yet
   *  said the machine is gone: it may still be billing. `consoleUrl` is its page on the provider. */
  removeUnfinished: z.object({ consoleUrl: z.string().nullable() }).nullable().optional(),
  /** Its provider, asked by name after a create failed, said it has no such machine. A failed row
   *  without it, and with no `providerRef`, may have been made and may be billing. */
  neverMade: z.boolean().optional(),
  /** Where setting Realm up on it is, as `computers.setup.get` says. */
  setup: SetupStateSchema.optional(),
});
export type CloudHost = z.infer<typeof CloudHostSchema>;

/**
 * Something on a connected account that carries Realm's `made-by=realm` label and that no computer in
 * Settings ▸ Devices holds: a machine Realm lost track of, or a disk, volume or spot request that
 * outlived its machine. Realm only lists these; it offers no delete. `perHour` is what it bills while
 * it runs and `perMonth` what it bills stopped or as storage, either null where the provider gives none.
 */
export const MadeByRealmSchema = z.object({
  provider: DriverIdSchema,
  /** The stored account it is on, or null for the provider CLI's sign-in. */
  accountId: z.string().nullable(),
  account: z.string(),
  kind: z.enum(["machine", "disk", "volume", "spot-request"]),
  name: z.string(),
  ref: z.string(),
  perHour: z.number().nonnegative().nullable(),
  perMonth: z.number().nonnegative().nullable(),
  consoleUrl: z.string().nullable(),
});
export type MadeByRealm = z.infer<typeof MadeByRealmSchema>;

/** The account a provider is signed in as, read from the user's own CLI sign-in and never written. */
export const CloudAccountSchema = z.object({
  provider: DriverIdSchema,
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

/** An Azure subscription the az sign-in can make machines on, by its id and display name. */
export const AzureSubscriptionSchema = z.object({ id: z.string(), name: z.string() });
export type AzureSubscription = z.infer<typeof AzureSubscriptionSchema>;

/** A CLI sign-in the user disconnected from Realm: the gcloud account email, the AWS account id or
 *  the Blaxel workspace. Realm lists no machine made on it, makes none, and reads nothing with it,
 *  until the user reconnects it. The CLI stays signed in; Realm only remembers not to use it. */
export const CloudDisconnectedAccountSchema = z.object({
  provider: CloudAccountProviderSchema,
  account: z.string().min(1),
  disconnectedAt: z.number(),
  /** Set for an account Realm stores, which is told apart by id: it may sign in as the same name as
   *  the CLI does. */
  accountId: z.string().optional(),
});
export type CloudDisconnectedAccount = z.infer<typeof CloudDisconnectedAccountSchema>;

/** The id the CLI sign-in has among a provider's accounts. */
export const CLI_CLOUD_ACCOUNT = "cli";

/**
 * A cloud account Realm stores itself, beside the provider CLI's own sign-in. Its secret is a Keychain
 * item and its CLI config a folder under the Realm home, both handed to the CLI per call through the
 * environment, so ~/.config/gcloud, ~/.aws and ~/.blaxel are never read or written for it. `name` is
 * who it signs in as: a Google account or service account email, an AWS account id, a Blaxel
 * workspace. `project` is the Google Cloud project its machines go in.
 */
export const CloudStoredAccountSchema = z.object({
  /** Names the account's folder, and any RPC client can write the setting it is read from. */
  id: IdSchema,
  provider: CloudAccountProviderSchema,
  name: z.string().min(1),
  method: z.enum(["browser", "key"]),
  project: z.string().nullable().default(null),
  addedAt: z.number(),
});
export type CloudStoredAccount = z.infer<typeof CloudStoredAccountSchema>;

/** How an account is added: a browser sign-in through the provider's CLI, or a key. `keyId` is the
 *  AWS access key id or the Blaxel workspace, `secret` the key itself (a Google service account's
 *  JSON key, an AWS secret access key, a Blaxel API key). */
export const CloudAccountAddSchema = z.object({
  provider: CloudAccountProviderSchema,
  method: z.enum(["browser", "key"]),
  keyId: z.string().min(1).optional(),
  secret: z.string().min(1).optional(),
  project: z.string().min(1).optional(),
});
export type CloudAccountAdd = z.infer<typeof CloudAccountAddSchema>;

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
    /** That key's Keychain item name in the server's Realm home. Null when `realmKey` is false. */
    keyName: z.string().nullable().default(null),
  }),
  /** The workspace the bl CLI is signed in to (null with `problem` saying why), and the shape and
   *  price a new sandbox would have. */
  blaxel: z.object({
    workspace: z.string().nullable(),
    problem: z.string().nullable(),
    spec: CloudHostSpecSchema,
    estimate: CloudEstimateSchema,
    realmKey: z.boolean().default(false),
    keyName: z.string().nullable().default(null),
  }),
  /** The account id the aws CLI is signed in to (null with `problem` saying why), and the shape and
   *  price a new instance would have. Null unless the server runs with REALM_AWS_HOSTS=1. */
  aws: z.object({
    account: z.string().nullable(),
    problem: z.string().nullable(),
    spec: CloudHostSpecSchema,
    estimate: CloudEstimateSchema,
    realmKey: z.boolean().default(false),
    keyName: z.string().nullable().default(null),
  }).nullable(),
  /** Who the az CLI is signed in as (null with `problem` saying why), the enabled subscriptions it
   *  can see and the one chosen for Realm's machines. No price until Realm has Azure's list prices.
   *  Null unless the server runs with REALM_AZURE_HOSTS=1, and absent from an older server. */
  azure: z.object({
    account: z.string().nullable(),
    problem: z.string().nullable(),
    subscriptions: z.array(AzureSubscriptionSchema),
    subscription: z.string().nullable(),
    spec: CloudHostSpecSchema,
    estimate: CloudEstimateSchema.nullable(),
    realmKey: z.boolean().default(false),
    keyName: z.string().nullable().default(null),
  }).nullable().default(null),
  /** Machines made on a disconnected account are left out until it is reconnected. */
  hosts: z.array(CloudHostSchema),
  disconnectedAccounts: z.array(CloudDisconnectedAccountSchema).default([]),
  /** The accounts Realm stores, each with whether it is disconnected. */
  accounts: z.array(CloudStoredAccountSchema.extend({ disconnected: z.boolean() })).default([]),
  /** The account a new machine goes on when none is picked, by provider: a stored account's id, or
   *  `cli` (the default) for the CLI sign-in. */
  defaultAccounts: z.object({ gcp: z.string(), aws: z.string(), blaxel: z.string(), azure: z.string().default(CLI_CLOUD_ACCOUNT) })
    .default({ gcp: CLI_CLOUD_ACCOUNT, aws: CLI_CLOUD_ACCOUNT, blaxel: CLI_CLOUD_ACCOUNT, azure: CLI_CLOUD_ACCOUNT }),
});
export type CloudStatus = z.infer<typeof CloudStatusSchema>;

/** The name of Realm's own preview, in front of realm serve on 8787. */
export const BLAXEL_REALM_PREVIEW = "realm";

/** One of a sandbox's previews as Blaxel lists it now (docs.blaxel.ai/Sandboxes/Preview-url). Header
 *  values can be credentials, so only their names are ever answered. `realm` is Realm's own, which
 *  nobody changes or removes from Realm. */
export const CloudPreviewSchema = z.object({
  name: z.string(),
  port: z.number().int().nullable(),
  url: z.string().nullable(),
  public: z.boolean(),
  expires: z.string().nullable(),
  ttl: z.string().nullable(),
  headerNames: z.array(z.string()),
  realm: z.boolean(),
});
export type CloudPreview = z.infer<typeof CloudPreviewSchema>;

const headers = z.record(z.string().min(1), z.string()).refine((h) => Object.keys(h).length <= 20, "at most 20 headers");

export const CloudPreviewPrefixSchema = z.string().regex(/^[a-z0-9]([a-z0-9-]{0,38}[a-z0-9])?$/, "lowercase letters, digits and dashes");

/** A new preview, as Blaxel's create takes it: `ttl` or `expires`, never both. A request header named
 *  X-Blaxel-* is Blaxel's own. */
export const CloudPreviewInputSchema = z.object({
  port: z.number().int().min(1).max(65_535),
  public: z.boolean().default(false),
  prefixUrl: CloudPreviewPrefixSchema.optional(),
  customDomain: z.string().min(1).optional(),
  requestHeaders: headers.refine((h) => !Object.keys(h).some((k) => /^x-blaxel-/i.test(k)), "X-Blaxel- headers are Blaxel's own").optional(),
  responseHeaders: headers.optional(),
  ttl: z.string().regex(/^[1-9]\d*[smhd]$/, "a duration such as 30m, 24h or 7d").optional(),
  expires: z.string().datetime().optional(),
}).refine((p) => !(p.ttl && p.expires), "an expiry is a duration or a date, not both");
export type CloudPreviewInput = z.infer<typeof CloudPreviewInputSchema>;
