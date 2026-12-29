import { execFile } from "node:child_process";
import type { CloudAccount, CloudEstimate, CloudHostEndpoint, CloudHostSpec, CloudHostState, SshTarget } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import { cliEnv, noCliEnv, type CliEnvOf } from "./cli-env";
import type { CloudProvider, CreateAccess, CreatedHost } from "./provider";

/** Runs `aws <args>` as the user's own sign-in and hands back its JSON output. Realm never reads or
 *  writes the CLI's credentials itself; whichever profile, environment or SSO session the user's `aws`
 *  answers with is the account machines are made on. */
export type Aws = (args: string[]) => Promise<unknown>;

const SIGNED_OUT = /Unable to locate credentials|The config profile \(.*\) could not be found|Token has expired|ExpiredToken|sso login|InvalidClientTokenId|AuthFailure/;

/** aws with `env` laid over each call: a stored account's key and config files, or nothing for the
 *  user's own sign-in. */
export const awsIn = (envOf: CliEnvOf = noCliEnv): Aws => async (args) => {
  const env = cliEnv({ ...await envOf(), AWS_PAGER: "" });
  return new Promise((resolve, reject) => {
    execFile("aws", [...args, "--output", "json"], { timeout: 900_000, maxBuffer: 16 << 20, env }, (err, stdout, stderr) => {
      const said = String(stderr).trim();
      if ((err as NodeJS.ErrnoException | null)?.code === "ENOENT") {
        reject(new CtlError("CLOUD_SIGNED_OUT", "The AWS CLI is not installed. Install it, then run aws configure or aws sso login."));
      } else if (err && SIGNED_OUT.test(said)) {
        reject(new CtlError("CLOUD_SIGNED_OUT", `Not signed in to AWS. Run aws configure or aws sso login. (${said})`));
      } else if (err) {
        reject(new CtlError("CLOUD_PROVIDER_FAILED", said || err.message));
      } else {
        resolve(stdout.trim() === "" ? null : JSON.parse(stdout));
      }
    });
  });
};

export const aws = awsIn();

/** The account id the aws CLI is signed in to, or null when it is signed in to none. */
export async function awsAccount(run: Aws): Promise<string | null> {
  try {
    const me = await run(["sts", "get-caller-identity"]) as { Account?: string } | null;
    return me?.Account ?? null;
  } catch (e) {
    if (e instanceof CtlError && e.code === "CLOUD_SIGNED_OUT") return null;
    throw e;
  }
}

/** Realm logs in over SSH and reaches realm serve through a tunnel, so port 22 is the only port open.
 *  It is open to any address, as Google Cloud's default network opens it (`default-allow-ssh`). */
const SSH_RULE = { protocol: "tcp", port: 22 };
/** Groups Realm made before it logged in over SSH opened this port to Tailscale. The rule is taken off
 *  them and never added. */
const TAILSCALE_RULE = { protocol: "udp", port: 41641 };
const ANYWHERE = "0.0.0.0/0";
const SECURITY_GROUP = "realm-hosts";

/** The user Debian's AWS image makes with passwordless sudo, which idle stop's poweroff needs. */
const AWS_LOGIN_USER = "admin";
/** Debian 12 for arm64, published by Debian as a public SSM parameter in every region, so the image
 *  is looked up at launch rather than pinned to one region's AMI id. */
const DEBIAN_IMAGE = "resolve:ssm:/aws/service/debian/release/bookworm/latest/arm64";
const ROOT_DEVICE = "/dev/xvda";

/** EC2 list prices in us-east-1, USD (aws.amazon.com/ec2/pricing/on-demand, Dec 5 2026). A running
 *  instance also pays for its public IPv4 address. Spot is billed at the market price, capped at the
 *  on-demand one, so on-demand is what a spot host costs at most. */
const ON_DEMAND_HOURLY: Record<string, number> = {
  "m7g.xlarge": 0.1632,
  "m7g.2xlarge": 0.3264,
};
const PUBLIC_IPV4_HOURLY = 0.005;
const GP3_PER_GB_MONTH = 0.08;

type Rule = { protocol: string; port: number };
type Group = {
  GroupId: string; Tags?: { Key?: string; Value?: string }[];
  IpPermissions?: { IpProtocol?: string; FromPort?: number; ToPort?: number; IpRanges?: { CidrIp?: string }[] }[];
};

const opensToAnywhere = (group: Group, rule: Rule) => (group.IpPermissions ?? []).some((p) =>
  p.IpProtocol === rule.protocol && p.FromPort === rule.port && p.ToPort === rule.port && (p.IpRanges ?? []).some((r) => r.CidrIp === ANYWHERE));

/**
 * cloud-init's first-boot config: the computer's key for the image's own user, and linger, so Realm's
 * user service runs with nobody logged in. Anyone who can describe the instance can read user data, so
 * it holds a public key and nothing else.
 */
function userData(access: CreateAccess | undefined): string {
  const key = access?.sshPublicKey.trim();
  if (key !== undefined && /[\r\n]/.test(key)) throw new CtlError("CLOUD_PROVIDER_FAILED", "The computer's SSH key is not one line");
  return [
    "#cloud-config",
    // JSON is YAML, so the key goes in quoted whatever it holds.
    ...(key ? [`ssh_authorized_keys: ${JSON.stringify([key])}`] : []),
    `runcmd: ${JSON.stringify([["loginctl", "enable-linger", AWS_LOGIN_USER]])}`,
    "",
  ].join("\n");
}

const HOST_KEYS_BEGIN = "-----BEGIN SSH HOST KEY KEYS-----";
const HOST_KEYS_END = "-----END SSH HOST KEY KEYS-----";

/** The host keys cloud-init's keys_to_console writes between its markers on first boot, each
 *  `type key`. Only the first block counts: cloud-init writes it once per instance, before anyone can
 *  log in. Lines in it that are not a key, such as kernel messages printed over it, are skipped. */
function consoleHostKeys(output: string): string[] {
  const lines = output.split(/\r?\n/).map((l) => l.replace(/\r/g, "").trim());
  const begin = lines.indexOf(HOST_KEYS_BEGIN);
  const end = lines.indexOf(HOST_KEYS_END, begin + 1);
  if (begin === -1 || end === -1) return [];
  return lines.slice(begin + 1, end).flatMap((l) => {
    const m = /^((?:ssh|ecdsa|sk)-[a-z0-9@.-]+) ([A-Za-z0-9+/]+={0,3})(?: |$)/.exec(l);
    return m ? [`${m[1]} ${m[2]}`] : [];
  });
}

const STATES: Record<string, CloudHostState> = {
  pending: "starting", running: "running", stopping: "pausing", stopped: "paused", "shutting-down": "destroying",
};

/** `<region>/<instance id>`: an instance id is only unique within its region, and every later call
 *  needs both. */
function parseRef(ref: string): { region: string; instanceId: string } {
  const m = /^([a-z]{2}(?:-[a-z]+)+-\d+)\/(i-[0-9a-f]+)$/.exec(ref);
  if (!m) throw new CtlError("CLOUD_HOST_GONE", `${ref} is not an EC2 instance`);
  return { region: m[1]!, instanceId: m[2]! };
}

function instanceArgs(verb: string, ref: string): string[] {
  const { region, instanceId } = parseRef(ref);
  return ["ec2", verb, "--instance-ids", instanceId, "--region", region];
}

const instanceGone = (e: unknown) => e instanceof CtlError && /InvalidInstanceID\.NotFound/.test(e.message);

/**
 * EC2 instances through the user's aws sign-in, in the account's default VPC. A host is a Debian
 * instance on Graviton with a gp3 root volume that goes with it on terminate, no key pair and no
 * instance profile. Realm logs in as `admin` with the computer's own key, put there by cloud-init
 * (SPEC 5.2), and pins the host keys the instance writes to its console. An idle stop from inside the
 * host stops it rather than terminating it.
 */
export class AwsProvider implements CloudProvider {
  readonly id = "aws" as const;
  readonly pauseKind = "stop" as const;

  constructor(private run: Aws) {}

  async connect(): Promise<CloudAccount> {
    const account = await awsAccount(this.run);
    if (account === null) throw new CtlError("CLOUD_SIGNED_OUT", "Not signed in to AWS. Run aws configure or aws sso login.");
    return { provider: "aws", label: account, regions: ["us-east-1"] };
  }

  async create(name: string, spec: CloudHostSpec, access?: CreateAccess): Promise<CreatedHost> {
    const config = userData(access);
    const group = await this.securityGroup(spec.region);
    const tags = [{ Key: "Name", Value: name }, { Key: "made-by", Value: "realm" },
      ...(spec.idleStopMinutes === null ? [] : [{ Key: "realm-idle-stop-minutes", Value: String(spec.idleStopMinutes) }])];
    const made = await this.run([
      "ec2", "run-instances", "--region", spec.region,
      "--image-id", DEBIAN_IMAGE, "--instance-type", spec.size, "--count", "1",
      "--security-group-ids", group,
      "--user-data", config,
      "--block-device-mappings", JSON.stringify([{ DeviceName: ROOT_DEVICE, Ebs: { VolumeSize: spec.diskGb, VolumeType: "gp3", DeleteOnTermination: true } }]),
      "--instance-initiated-shutdown-behavior", "stop",
      "--metadata-options", "HttpTokens=required,InstanceMetadataTags=enabled",
      "--tag-specifications", JSON.stringify([{ ResourceType: "instance", Tags: tags }, { ResourceType: "volume", Tags: [{ Key: "made-by", Value: "realm" }] }]),
      ...(spec.spot ? ["--instance-market-options", JSON.stringify({ MarketType: "spot", SpotOptions: { SpotInstanceType: "persistent", InstanceInterruptionBehavior: "stop" } })] : []),
    ]) as { Instances?: { InstanceId?: string }[] } | null;
    const instanceId = made?.Instances?.[0]?.InstanceId;
    if (!instanceId) throw new CtlError("CLOUD_PROVIDER_FAILED", `EC2 launched ${name} but named no instance`);
    return { providerRef: `${spec.region}/${instanceId}`, endpoint: null };
  }

  async start(ref: string): Promise<void> { await this.run(instanceArgs("start-instances", ref)); }

  async pause(ref: string): Promise<void> { await this.run(instanceArgs("stop-instances", ref)); }

  /** Terminates the instance and waits, up to the CLI's ten minutes, until EC2 says it is gone. */
  async destroy(ref: string): Promise<void> {
    await this.run(instanceArgs("terminate-instances", ref));
    const { region, instanceId } = parseRef(ref);
    await this.run(["ec2", "wait", "instance-terminated", "--instance-ids", instanceId, "--region", region]);
  }

  /** EC2 lists a terminated instance for about an hour after; to Realm it is already gone. */
  async state(ref: string): Promise<CloudHostState | null> {
    try {
      const found = await this.run(instanceArgs("describe-instances", ref)) as { Reservations?: { Instances?: { State?: { Name?: string } }[] }[] } | null;
      const name = found?.Reservations?.[0]?.Instances?.[0]?.State?.Name;
      if (name === undefined || name === "terminated") return null;
      return STATES[name] ?? "unknown";
    } catch (e) {
      if (instanceGone(e)) return null;
      throw e;
    }
  }

  /** Reached through an SSH tunnel (`target`), never at an address of its own. */
  async endpoint(_ref: string): Promise<CloudHostEndpoint | null> { return null; }

  /** The instance's public IPv4 address, which a stop and start changes. */
  async target(ref: string): Promise<SshTarget | null> {
    const found = await this.run(instanceArgs("describe-instances", ref)) as { Reservations?: { Instances?: { PublicIpAddress?: string }[] }[] } | null;
    const ip = found?.Reservations?.[0]?.Instances?.[0]?.PublicIpAddress;
    return ip ? { host: ip, port: 22, user: AWS_LOGIN_USER } : null;
  }

  /** The keys cloud-init wrote to the console on first boot, none until it has. `--latest` reads the
   *  console as it is now rather than EC2's copy from the last state change, which Graviton (Nitro)
   *  instances allow. */
  async hostKeys(ref: string): Promise<string[]> {
    const { region, instanceId } = parseRef(ref);
    try {
      const said = await this.run(["ec2", "get-console-output", "--instance-id", instanceId, "--region", region, "--latest"]) as { Output?: string } | null;
      return consoleHostKeys(said?.Output ?? "");
    } catch (e) {
      if (instanceGone(e)) return [];
      throw e;
    }
  }

  estimate(spec: CloudHostSpec): CloudEstimate {
    const hourly = ON_DEMAND_HOURLY[spec.size];
    if (hourly === undefined) throw new CtlError("CLOUD_NO_PRICE", `Realm has no list price for ${spec.size}`);
    return {
      runningPerHour: Math.round((hourly + PUBLIC_IPV4_HOURLY) * 10_000) / 10_000,
      pausedPerMonth: GP3_PER_GB_MONTH * spec.diskGb,
      source: "EC2 on-demand list price, us-east-1, Dec 2026",
    };
  }

  /** The `realm-hosts` group in the region's default VPC, made the first time: no inbound rule but
   *  SSH's, outbound left open. Groups cost nothing, so it stays when the hosts go. Its rules are put
   *  right on every launch, since a group can outlive a rule change that failed or come from a Realm
   *  that opened Tailscale's port instead. A group of that name Realm did not make is left alone. */
  private async securityGroup(region: string): Promise<string> {
    const group = await this.findGroup(region) ?? await this.makeGroup(region);
    const id = group.GroupId;
    if (!group.Tags?.some((t) => t.Key === "made-by" && t.Value === "realm")) {
      throw new CtlError("CLOUD_PROVIDER_FAILED", `This account already has a security group named ${SECURITY_GROUP} that Realm did not make (${id}). A group's name cannot be changed, so delete that one if nothing uses it, then add the computer again.`);
    }
    const rule = (verb: string, r: Rule) => this.run([
      "ec2", verb, "--group-id", id, "--region", region, "--protocol", r.protocol, "--port", String(r.port), "--cidr", ANYWHERE,
    ]);
    if (!opensToAnywhere(group, SSH_RULE)) {
      await rule("authorize-security-group-ingress", SSH_RULE).catch((e: unknown) => {
        if (!(e instanceof CtlError && /InvalidPermission\.Duplicate/.test(e.message))) throw e;
      });
    }
    if (opensToAnywhere(group, TAILSCALE_RULE)) {
      await rule("revoke-security-group-ingress", TAILSCALE_RULE).catch((e: unknown) => {
        if (!(e instanceof CtlError && /InvalidPermission\.NotFound/.test(e.message))) throw e;
      });
    }
    return id;
  }

  private async findGroup(region: string): Promise<Group | null> {
    try {
      const found = await this.run(["ec2", "describe-security-groups", "--group-names", SECURITY_GROUP, "--region", region]) as { SecurityGroups?: Group[] } | null;
      const group = found?.SecurityGroups?.[0];
      return group?.GroupId ? group : null;
    } catch (e) {
      if (e instanceof CtlError && /InvalidGroup\.NotFound/.test(e.message)) return null;
      throw e;
    }
  }

  private async makeGroup(region: string): Promise<Group> {
    const made = await this.run([
      "ec2", "create-security-group", "--group-name", SECURITY_GROUP, "--region", region,
      "--description", "Realm cloud hosts: SSH in, everything out",
      "--tag-specifications", JSON.stringify([{ ResourceType: "security-group", Tags: [{ Key: "made-by", Value: "realm" }] }]),
    ]) as { GroupId?: string } | null;
    if (!made?.GroupId) throw new CtlError("CLOUD_PROVIDER_FAILED", `EC2 made ${SECURITY_GROUP} but named no group`);
    return { GroupId: made.GroupId, Tags: [{ Key: "made-by", Value: "realm" }], IpPermissions: [] };
  }
}
