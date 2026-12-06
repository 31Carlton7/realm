import { execFile } from "node:child_process";
import type { CloudAccount, CloudEstimate, CloudHostEndpoint, CloudHostSpec, CloudHostState } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import { cliEnv, noCliEnv, type CliEnvOf } from "./cli-env";
import type { CloudProvider, CreatedHost } from "./provider";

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

/** The port Tailscale's WireGuard listens on. Open to it, two tailnet nodes talk directly instead of
 *  through a relay; realm serve itself is reached only over the tailnet, so no port of its is open. */
const TAILSCALE_UDP_PORT = 41641;
const SECURITY_GROUP = "realm-hosts";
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

/**
 * EC2 instances through the user's aws sign-in, in the account's default VPC. A host is a Debian
 * instance on Graviton with a gp3 root volume that goes with it on terminate, no key pair and no
 * instance profile. An idle stop from inside the host stops it rather than terminating it.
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

  async create(name: string, spec: CloudHostSpec): Promise<CreatedHost> {
    const group = await this.securityGroup(spec.region);
    const tags = [{ Key: "Name", Value: name }, { Key: "made-by", Value: "realm" },
      ...(spec.idleStopMinutes === null ? [] : [{ Key: "realm-idle-stop-minutes", Value: String(spec.idleStopMinutes) }])];
    const made = await this.run([
      "ec2", "run-instances", "--region", spec.region,
      "--image-id", DEBIAN_IMAGE, "--instance-type", spec.size, "--count", "1",
      "--security-group-ids", group,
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
      if (e instanceof CtlError && /InvalidInstanceID\.NotFound/.test(e.message)) return null;
      throw e;
    }
  }

  /** Null until the host runtime joins the tailnet and reports its name; nothing here can dial it yet. */
  async endpoint(_ref: string): Promise<CloudHostEndpoint | null> { return null; }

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
   *  Tailscale's, outbound left open. Groups cost nothing, so it stays when the hosts go. The rule is
   *  asked for on every launch, since a group can outlive a rule add that failed. */
  private async securityGroup(region: string): Promise<string> {
    const id = await this.findGroup(region) ?? await this.makeGroup(region);
    try {
      await this.run([
        "ec2", "authorize-security-group-ingress", "--group-id", id, "--region", region,
        "--protocol", "udp", "--port", String(TAILSCALE_UDP_PORT), "--cidr", "0.0.0.0/0",
      ]);
    } catch (e) {
      if (!(e instanceof CtlError && /InvalidPermission\.Duplicate/.test(e.message))) throw e;
    }
    return id;
  }

  private async findGroup(region: string): Promise<string | null> {
    try {
      const found = await this.run(["ec2", "describe-security-groups", "--group-names", SECURITY_GROUP, "--region", region]) as { SecurityGroups?: { GroupId?: string }[] } | null;
      return found?.SecurityGroups?.[0]?.GroupId ?? null;
    } catch (e) {
      if (e instanceof CtlError && /InvalidGroup\.NotFound/.test(e.message)) return null;
      throw e;
    }
  }

  private async makeGroup(region: string): Promise<string> {
    const made = await this.run([
      "ec2", "create-security-group", "--group-name", SECURITY_GROUP, "--region", region,
      "--description", "Realm cloud hosts: Tailscale in, everything out",
      "--tag-specifications", JSON.stringify([{ ResourceType: "security-group", Tags: [{ Key: "made-by", Value: "realm" }] }]),
    ]) as { GroupId?: string } | null;
    if (!made?.GroupId) throw new CtlError("CLOUD_PROVIDER_FAILED", `EC2 made ${SECURITY_GROUP} but named no group`);
    return made.GroupId;
  }
}
