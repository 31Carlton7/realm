import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_CLOUD_HOST_SPECS } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { describe, expect, it } from "vitest";
import { providerVerdict } from "../computers/host-key";
import { AWS_DRIVER, cloudDrivers } from "../computers/drivers";
import { CtlError } from "../ctl/errors";
import { openDatabase } from "../db/database";
import { CloudHostsStore } from "../store/cloud-hosts";
import { aws, awsAccount, AwsProvider, type Aws } from "./aws";
import { CloudHostService } from "./hosts";
import { CloudProviders } from "./provider";

/** `describe-regions` for an account that can use us-east-1 and nothing else Realm has prices for. */
const onlyUsEast1 = { Regions: [{ RegionName: "us-east-1", OptInStatus: "opt-in-not-required" }, { RegionName: "me-central-1", OptInStatus: "opted-in" }] };

/** Every region Realm has prices for, the ones an account can use without opting in. */
const PRICED_REGIONS = [
  "us-east-1", "us-east-2", "us-west-1", "us-west-2", "ca-central-1", "sa-east-1", "eu-west-1", "eu-west-2", "eu-west-3",
  "eu-central-1", "eu-north-1", "ap-south-1", "ap-northeast-1", "ap-northeast-2", "ap-northeast-3", "ap-southeast-1", "ap-southeast-2",
];
const everyRegion = { Regions: [...PRICED_REGIONS, "af-south-1", "me-central-1"].map((RegionName) => ({ RegionName })) };

/** An aws CLI that answers from a table keyed by its first words, and keeps every call it was asked.
 *  An answer that is a function is called with the argv, for an EC2 that changes as it is told.
 *  `describe-regions` answers us-east-1 unless the table says otherwise, and is left out of `calls`,
 *  which holds the calls that make, change or find things. Nothing here reaches AWS. */
function fakeAws(given: Record<string, unknown | Error | ((args: string[]) => unknown)>) {
  const answers: typeof given = { "ec2 describe-regions": onlyUsEast1, ...given };
  const calls: string[][] = [];
  const run: Aws = async (args) => {
    if (args[1] !== "describe-regions") calls.push(args);
    const key = Object.keys(answers).find((k) => args.join(" ").startsWith(k));
    if (key === undefined) throw new Error(`unexpected aws ${args.join(" ")}`);
    const a = answers[key];
    if (a instanceof Error) throw a;
    return typeof a === "function" ? a(args) : a;
  };
  return { run, calls };
}

const REF = "us-east-1/i-00000000000000001";
const signedIn = { "sts get-caller-identity": { Account: "000000000000", Arn: "arn:aws:iam::000000000000:user/someone", UserId: "AIDAFAKE" } };
const signedOut = new CtlError("CLOUD_SIGNED_OUT", "Not signed in to AWS. Run aws configure or aws sso login. (Unable to locate credentials)");
const groupMissing = new CtlError("CLOUD_PROVIDER_FAILED", "An error occurred (InvalidGroup.NotFound) when calling the DescribeSecurityGroups operation: The security group 'realm-hosts' does not exist in default VPC");
const ruleThere = new CtlError("CLOUD_PROVIDER_FAILED", "An error occurred (InvalidPermission.Duplicate) when calling the AuthorizeSecurityGroupIngress operation: the specified rule already exists");
const launched = { "ec2 run-instances": { Instances: [{ InstanceId: "i-00000000000000001", State: { Name: "pending" } }] } };
const KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIREALMKEY realm-h1";

const madeByRealm = [{ Key: "made-by", Value: "realm" }];
const anywhere = (protocol: string, port: number) => ({ IpProtocol: protocol, FromPort: port, ToPort: port, IpRanges: [{ CidrIp: "0.0.0.0/0" }] });
const sshRule = anywhere("tcp", 22);
const tailscaleRule = anywhere("udp", 41641);
/** `describe-security-groups` answering one realm-hosts group. */
const group = (GroupId: string, IpPermissions: unknown[], Tags: unknown[] = madeByRealm) =>
  ({ "ec2 describe-security-groups": { SecurityGroups: [{ GroupId, GroupName: "realm-hosts", Tags, IpPermissions }] } });
const groupThere = group("sg-0fake0000000000002", [sshRule]);

/** The flag's value in a recorded argv. */
const flag = (argv: string[], name: string) => argv[argv.indexOf(name) + 1];
/** Every security group a rule call named. */
const ruleGroups = (calls: string[][]) => calls.filter((c) => /security-group-(ingress|egress)/.test(c[1]!)).map((c) => flag(c, "--group-id"));

/**
 * A console as cloud-init's keys_to_console writes it on first boot (cloud-init's
 * tools/write-ssh-key-fingerprints: fingerprints through logger, then the key files between markers),
 * over a serial console's CRLF, with a kernel line printed into the block. Built from that documented
 * format: no recorded EC2 console output was available.
 */
const CONSOLE = [
  "[    9.104512] cloud-init[512]: Cloud-init v. 22.4.2 running 'modules:final' at Tue, 29 Dec 2026 12:00:00 +0000.",
  "<14>Dec 29 12:00:01 cloud-init: #############################################################",
  "<14>Dec 29 12:00:01 cloud-init: -----BEGIN SSH HOST KEY FINGERPRINTS-----",
  "<14>Dec 29 12:00:01 cloud-init: 256 SHA256:AAAAFINGERPRINTECDSA root@ip-192-0-2-10 (ECDSA)",
  "<14>Dec 29 12:00:01 cloud-init: 256 SHA256:AAAAFINGERPRINTED25519 root@ip-192-0-2-10 (ED25519)",
  "<14>Dec 29 12:00:01 cloud-init: -----END SSH HOST KEY FINGERPRINTS-----",
  "<14>Dec 29 12:00:01 cloud-init: #############################################################",
  "-----BEGIN SSH HOST KEY KEYS-----",
  "ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYHOSTECDSA= root@ip-192-0-2-10",
  "[    9.201733] random: crng init done",
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5HOSTED25519 root@ip-192-0-2-10",
  "-----END SSH HOST KEY KEYS-----",
  "Cloud-init v. 22.4.2 finished at Tue, 29 Dec 2026 12:00:01 +0000. Up 9.30 seconds",
].join("\r\n");
const HOST_KEYS = ["ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYHOSTECDSA=", "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5HOSTED25519"];

const ID = "i-00000000000000001";
const SIR = "sir-0fake0001";
const realmTags = (name = "realm-h1") => [{ Key: "Name", Value: name }, { Key: "made-by", Value: "realm" }];
const instanceGone = new CtlError("CLOUD_PROVIDER_FAILED", "An error occurred (InvalidInstanceID.NotFound) when calling the DescribeInstances operation: The instance ID 'i-00000000000000001' does not exist");
const denied = new CtlError("CLOUD_PROVIDER_FAILED", "An error occurred (UnauthorizedOperation) when calling the DescribeInstances operation");
/** `describe-instances` answering the one instance a host's ref names. */
const instanceAs = (extra: object = {}) => ({ Reservations: [{ Instances: [{
  InstanceId: ID, InstanceType: "m7g.xlarge", State: { Name: "running" }, Tags: realmTags(),
  BlockDeviceMappings: [{ DeviceName: "/dev/xvda", Ebs: { VolumeId: "vol-00000000000000001" } }], ...extra,
}] }] });
const onDemand = instanceAs();

describe("reading the aws sign-in", () => {
  it("names the account the CLI reaches, or none when it has no credentials", async () => {
    expect(await awsAccount(fakeAws(signedIn).run)).toBe("000000000000");
    expect(await awsAccount(fakeAws({ "sts get-caller-identity": signedOut }).run)).toBeNull();
    await expect(awsAccount(fakeAws({ "sts get-caller-identity": new CtlError("CLOUD_PROVIDER_FAILED", "Could not connect to the endpoint URL") }).run)).rejects.toThrow(/Could not connect/);
  });
});

describe("AwsProvider", () => {
  it("labels the account by id in us-east-1, and says how to sign in when signed out", async () => {
    expect(await new AwsProvider(fakeAws(signedIn).run).connect()).toEqual({ provider: "aws", label: "000000000000", regions: ["us-east-1"] });
    await expect(new AwsProvider(fakeAws({ "sts get-caller-identity": signedOut }).run).connect()).rejects.toThrow(/aws configure or aws sso login/);
  });

  it("makes the realm-hosts group the first time, open only to SSH, then launches with the computer's key in user data", async () => {
    const a = fakeAws({
      "ec2 describe-security-groups": groupMissing,
      "ec2 create-security-group": { GroupId: "sg-0fake0000000000001" },
      "ec2 authorize-security-group-ingress": { Return: true },
      ...launched,
    });
    expect(await new AwsProvider(a.run).create("realm-h1", DEFAULT_CLOUD_HOST_SPECS.aws, { sshPublicKey: `${KEY}\n` })).toEqual({ providerRef: REF, endpoint: null });
    expect(a.calls.map((c) => c.slice(0, 2).join(" "))).toEqual([
      "ec2 describe-security-groups", "ec2 create-security-group", "ec2 authorize-security-group-ingress", "ec2 run-instances",
    ]);
    expect(JSON.parse(flag(a.calls[1]!, "--tag-specifications")!)).toEqual([{ ResourceType: "security-group", Tags: madeByRealm }]);
    expect(a.calls[2]).toEqual(["ec2", "authorize-security-group-ingress", "--group-id", "sg-0fake0000000000001", "--region", "us-east-1", "--protocol", "tcp", "--port", "22", "--cidr", "0.0.0.0/0"]);
    const launch = a.calls[3]!;
    expect(flag(launch, "--region")).toBe("us-east-1");
    expect(flag(launch, "--instance-type")).toBe("m7g.xlarge");
    expect(flag(launch, "--image-id")).toBe("resolve:ssm:/aws/service/debian/release/bookworm/latest/arm64");
    expect(flag(launch, "--security-group-ids")).toBe("sg-0fake0000000000001");
    expect(flag(launch, "--instance-initiated-shutdown-behavior")).toBe("stop");
    expect(flag(launch, "--metadata-options")).toBe("HttpTokens=required,InstanceMetadataTags=enabled");
    expect(JSON.parse(flag(launch, "--block-device-mappings")!)).toEqual([{ DeviceName: "/dev/xvda", Ebs: { VolumeSize: 100, VolumeType: "gp3", DeleteOnTermination: true } }]);
    expect(JSON.parse(flag(launch, "--tag-specifications")!)[0]).toEqual({ ResourceType: "instance", Tags: [
      { Key: "Name", Value: "realm-h1" }, { Key: "made-by", Value: "realm" }, { Key: "realm-idle-stop-minutes", Value: "30" },
    ] });
    expect(flag(launch, "--user-data")).toBe([
      "#cloud-config",
      `ssh_authorized_keys: ["${KEY}"]`,
      'runcmd: [["loginctl","enable-linger","admin"]]',
      "",
    ].join("\n"));
    expect(launch).not.toContain("--instance-market-options");
    expect(JSON.parse(flag(launch, "--tag-specifications")!).map((t: { ResourceType: string }) => t.ResourceType)).toEqual(["instance", "volume"]);
    expect(launch).not.toContain("--key-name");
  });

  it("refuses a key that is not one line, before anything is made", async () => {
    const a = fakeAws({});
    await expect(new AwsProvider(a.run).create("realm-h6", DEFAULT_CLOUD_HOST_SPECS.aws, { sshPublicKey: `${KEY}\nruncmd: [reboot]` })).rejects.toThrow(/not one line/);
    expect(a.calls).toEqual([]);
  });

  it("reuses the group once it is open to SSH, and asks for spot only when the spec does, stopping on a reclaim", async () => {
    const a = fakeAws({ ...groupThere, ...launched });
    await new AwsProvider(a.run).create("realm-h2", { ...DEFAULT_CLOUD_HOST_SPECS.aws, spot: true, idleStopMinutes: null });
    expect(a.calls.map((c) => c[1])).toEqual(["describe-security-groups", "run-instances"]);
    const launch = a.calls[1]!;
    expect(JSON.parse(flag(launch, "--instance-market-options")!)).toEqual({
      MarketType: "spot", SpotOptions: { SpotInstanceType: "persistent", InstanceInterruptionBehavior: "stop" },
    });
    const named = [{ Key: "Name", Value: "realm-h2" }, { Key: "made-by", Value: "realm" }];
    expect(JSON.parse(flag(launch, "--tag-specifications")!).slice(1)).toEqual([
      { ResourceType: "volume", Tags: named }, { ResourceType: "spot-instances-request", Tags: named },
    ]);
    expect(launch.join(" ")).not.toContain("realm-idle-stop-minutes");
  });

  it("opens SSH on a group Realm made for Tailscale, and takes the Tailscale rule off it", async () => {
    const a = fakeAws({
      ...group("sg-0fake0000000000003", [tailscaleRule]),
      "ec2 authorize-security-group-ingress": { Return: true }, "ec2 revoke-security-group-ingress": { Return: true }, ...launched,
    });
    await new AwsProvider(a.run).create("realm-h4", DEFAULT_CLOUD_HOST_SPECS.aws, { sshPublicKey: KEY });
    const where = ["--group-id", "sg-0fake0000000000003", "--region", "us-east-1"];
    expect(a.calls.slice(1, 3)).toEqual([
      ["ec2", "authorize-security-group-ingress", ...where, "--protocol", "tcp", "--port", "22", "--cidr", "0.0.0.0/0"],
      ["ec2", "revoke-security-group-ingress", ...where, "--protocol", "udp", "--port", "41641", "--cidr", "0.0.0.0/0"],
    ]);
    expect(a.calls.map((c) => c[1])).not.toContain("create-security-group");
  });

  it("takes a rule that is already there, or a Tailscale rule already gone, as done", async () => {
    const a = fakeAws({
      ...group("sg-0fake0000000000004", [tailscaleRule]), "ec2 authorize-security-group-ingress": ruleThere,
      "ec2 revoke-security-group-ingress": new CtlError("CLOUD_PROVIDER_FAILED", "An error occurred (InvalidPermission.NotFound) when calling the RevokeSecurityGroupIngress operation"),
      ...launched,
    });
    expect(await new AwsProvider(a.run).create("realm-h7", DEFAULT_CLOUD_HOST_SPECS.aws)).toEqual({ providerRef: REF, endpoint: null });
    expect(a.calls.map((c) => c[1])).toEqual(["describe-security-groups", "authorize-security-group-ingress", "revoke-security-group-ingress", "run-instances"]);
  });

  it("leaves a realm-hosts group Realm did not make as it is, and launches nothing", async () => {
    const a = fakeAws({ ...group("sg-0fake0000000000005", [tailscaleRule], [{ Key: "team", Value: "web" }]), ...launched });
    await expect(new AwsProvider(a.run).create("realm-h8", DEFAULT_CLOUD_HOST_SPECS.aws)).rejects.toThrow(/Realm did not make \(sg-0fake0000000000005\)/);
    expect(a.calls.map((c) => c[1])).toEqual(["describe-security-groups"]);
  });

  it("changes rules only on its own group, never another the instance or account has", async () => {
    const a = fakeAws({
      ...group("sg-0fake0000000000003", [tailscaleRule]),
      "ec2 authorize-security-group-ingress": { Return: true }, "ec2 revoke-security-group-ingress": { Return: true }, ...launched,
    });
    await new AwsProvider(a.run).create("realm-h9", DEFAULT_CLOUD_HOST_SPECS.aws, { sshPublicKey: KEY });
    expect(ruleGroups(a.calls)).toEqual(["sg-0fake0000000000003", "sg-0fake0000000000003"]);
    expect(flag(a.calls[a.calls.length - 1]!, "--security-group-ids")).toBe("sg-0fake0000000000003");
  });

  it("launches nothing when a rule change is refused", async () => {
    const denied = new CtlError("CLOUD_PROVIDER_FAILED", "UnauthorizedOperation");
    const a = fakeAws({ ...group("sg-0fake0000000000002", []), "ec2 authorize-security-group-ingress": denied });
    await expect(new AwsProvider(a.run).create("realm-h5", DEFAULT_CLOUD_HOST_SPECS.aws)).rejects.toThrow(/UnauthorizedOperation/);
    expect(a.calls.map((c) => c[1])).toEqual(["describe-security-groups", "authorize-security-group-ingress"]);
    const b = fakeAws({ ...group("sg-0fake0000000000002", [sshRule, tailscaleRule]), "ec2 revoke-security-group-ingress": denied });
    await expect(new AwsProvider(b.run).create("realm-h5", DEFAULT_CLOUD_HOST_SPECS.aws)).rejects.toThrow(/UnauthorizedOperation/);
    expect(b.calls.map((c) => c[1])).toEqual(["describe-security-groups", "revoke-security-group-ingress"]);
  });

  it("launches nothing when the group lookup fails for any reason but a missing group", async () => {
    const a = fakeAws({ "ec2 describe-security-groups": new CtlError("CLOUD_PROVIDER_FAILED", "UnauthorizedOperation") });
    await expect(new AwsProvider(a.run).create("realm-h3", DEFAULT_CLOUD_HOST_SPECS.aws)).rejects.toThrow(/UnauthorizedOperation/);
    expect(a.calls).toHaveLength(1);
  });

  it("puts the computer's public key, and nothing secret, in every call an add makes", async () => {
    const a = fakeAws({ ...signedIn, ...groupThere, ...launched });
    const store = new CloudHostsStore(openDatabase(join(tempDir("realm-aws-add-"), "realm.db")));
    const made: string[] = [];
    const hosts = new CloudHostService(store, new CloudProviders(cloudDrivers({ aws: new AwsProvider(a.run) })), () => 7, undefined,
      { key: async (hostId) => `ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIREALMKEY realm-${hostId}`, made: (hostId) => made.push(hostId) });
    const host = await hosts.add("aws", null);
    expect(made).toEqual([host.id]);
    const launch = a.calls.find((c) => c[1] === "run-instances")!;
    expect(flag(launch, "--user-data")).toContain(`ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIREALMKEY realm-${host.id}`);
    expect(launch).not.toContain("--key-name");
    for (const argv of a.calls) expect(argv.join(" ")).not.toMatch(/PRIVATE KEY|(?<!Http)token|secret|password/i);
  });

  it("starts, stops and terminates by the instance's own region, waiting until it is gone", async () => {
    const a = fakeAws({ "ec2 describe-instances": onDemand, "ec2": null });
    const ec2 = new AwsProvider(a.run);
    await ec2.start(REF);
    await ec2.pause(REF);
    await ec2.destroy(REF);
    const where = ["--instance-ids", "i-00000000000000001", "--region", "us-east-1"];
    expect(a.calls).toEqual([
      ["ec2", "start-instances", ...where],
      ["ec2", "stop-instances", ...where],
      ["ec2", "describe-instances", ...where],
      ["ec2", "terminate-instances", ...where],
      ["ec2", "wait", "instance-terminated", ...where],
      ["ec2", "describe-volumes", "--filters", "Name=volume-id,Values=vol-00000000000000001", "--region", "us-east-1"],
    ]);
    await expect(ec2.start("projects/p/zones/z/instances/x")).rejects.toThrow(/not an EC2 instance/);
  });

  it("maps EC2's instance states, and null once it is terminated or unknown to EC2", async () => {
    const status = (s: string) => new AwsProvider(fakeAws({ "ec2 describe-instances": { Reservations: [{ Instances: [{ State: { Name: s } }] }] } }).run).state(REF);
    expect(await status("pending")).toBe("starting");
    expect(await status("running")).toBe("running");
    expect(await status("stopping")).toBe("pausing");
    expect(await status("stopped")).toBe("paused");
    expect(await status("shutting-down")).toBe("destroying");
    expect(await status("terminated")).toBeNull();
    expect(await status("rebooting")).toBe("unknown");
    const gone = fakeAws({ "ec2 describe-instances": new CtlError("CLOUD_PROVIDER_FAILED", "An error occurred (InvalidInstanceID.NotFound) when calling the DescribeInstances operation") });
    expect(await new AwsProvider(gone.run).state(REF)).toBeNull();
    const denied = fakeAws({ "ec2 describe-instances": new CtlError("CLOUD_PROVIDER_FAILED", "UnauthorizedOperation") });
    await expect(new AwsProvider(denied.run).state(REF)).rejects.toThrow(/UnauthorizedOperation/);
  });

  it("has no endpoint of its own, since it is reached through an SSH tunnel", async () => {
    expect(await new AwsProvider(fakeAws({}).run).endpoint(REF)).toBeNull();
  });

  it("logs in as admin at the public address EC2 has for it now, none while it has none", async () => {
    const at = (ip?: string) => new AwsProvider(fakeAws({ "ec2 describe-instances": { Reservations: [{ Instances: [{ State: { Name: "running" }, ...(ip ? { PublicIpAddress: ip } : {}) }] }] } }).run).target(REF);
    expect(await at("203.0.113.7")).toEqual({ host: "203.0.113.7", port: 22, user: "admin" });
    expect(await at("198.51.100.9")).toEqual({ host: "198.51.100.9", port: 22, user: "admin" });
    expect(await at()).toBeNull();
  });

  it("reads the host keys cloud-init wrote to the console, by the instance's own region", async () => {
    const a = fakeAws({ "ec2 get-console-output": { InstanceId: "i-00000000000000001", Output: CONSOLE } });
    expect(await new AwsProvider(a.run).hostKeys(REF)).toEqual(HOST_KEYS);
    expect(a.calls).toEqual([["ec2", "get-console-output", "--instance-id", "i-00000000000000001", "--region", "us-east-1", "--latest"]]);
  });

  it("shows no host keys while the console has none, or the block is not finished, or the instance is gone", async () => {
    const keysFrom = (answer: unknown) => new AwsProvider(fakeAws({ "ec2 get-console-output": answer }).run).hostKeys(REF);
    expect(await keysFrom({ InstanceId: "i-00000000000000001" })).toEqual([]);
    expect(await keysFrom(null)).toEqual([]);
    expect(await keysFrom({ Output: CONSOLE.slice(0, CONSOLE.indexOf("-----END SSH HOST KEY KEYS-----")) })).toEqual([]);
    expect(await keysFrom({ Output: CONSOLE.replace(/-----BEGIN SSH HOST KEY KEYS-----[^]*$/, "") })).toEqual([]);
    expect(await keysFrom(new CtlError("CLOUD_PROVIDER_FAILED", "An error occurred (InvalidInstanceID.NotFound) when calling the GetConsoleOutput operation"))).toEqual([]);
    await expect(keysFrom(new CtlError("CLOUD_PROVIDER_FAILED", "UnauthorizedOperation"))).rejects.toThrow(/UnauthorizedOperation/);
  });

  it("takes only the first block, so a later one printed to the console replaces nothing", async () => {
    const later = "\r\n-----BEGIN SSH HOST KEY KEYS-----\r\nssh-ed25519 AAAAC3NzaC1lZDI1NTE5LATERKEY\r\n-----END SSH HOST KEY KEYS-----";
    expect(await new AwsProvider(fakeAws({ "ec2 get-console-output": { Output: CONSOLE + later } }).run).hostKeys(REF)).toEqual(HOST_KEYS);
  });

  it("says a key SSH offers that is not the console's does not match", async () => {
    const shown = await new AwsProvider(fakeAws({ "ec2 get-console-output": { Output: CONSOLE } }).run).hostKeys(REF);
    expect(providerVerdict(["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5HOSTED25519"], shown)).toBe("match");
    expect(providerVerdict(["ssh-ed25519 AAAAC3NzaC1lZDI1NTE5SOMEONEELSE"], shown)).toBe("mismatch");
  });

  it("prices the default shape at on-demand list price plus its IPv4 address, a stopped one by its gp3 volume", () => {
    const ec2 = new AwsProvider(fakeAws({}).run);
    expect(ec2.estimate(DEFAULT_CLOUD_HOST_SPECS.aws)).toEqual({ runningPerHour: 0.1682, pausedPerMonth: 8, source: "EC2 on-demand list price, us-east-1, Dec 2026" });
    expect(ec2.estimate({ ...DEFAULT_CLOUD_HOST_SPECS.aws, size: "m7g.2xlarge", diskGb: 50 })).toMatchObject({ runningPerHour: 0.3314, pausedPerMonth: 4 });
    expect(() => ec2.estimate({ ...DEFAULT_CLOUD_HOST_SPECS.aws, size: "t3.micro" })).toThrow(/no list price/);
  });

  it("has a list price for every preset and instance type Add offers, in every region Realm makes instances in", async () => {
    const ec2 = new AwsProvider(fakeAws({ "ec2 describe-regions": everyRegion }).run);
    const regions = await ec2.regions();
    expect(regions).toEqual(PRICED_REGIONS);
    expect(AWS_DRIVER.presets.map((p) => [p.id, p.options.size])).toEqual([["small", "m7g.large"], ["medium", "m7g.xlarge"], ["large", "m7g.2xlarge"]]);
    const types = AWS_DRIVER.options.find((o) => o.key === "size")!.choices!.map((c) => c.value);
    expect(types).toEqual(["t4g.small", "t4g.medium", "m7g.large", "m7g.xlarge", "m7g.2xlarge"]);
    for (const region of regions) {
      for (const p of AWS_DRIVER.presets) expect(ec2.estimate({ ...DEFAULT_CLOUD_HOST_SPECS.aws, ...p.options, region }).runningPerHour).toBeGreaterThan(0);
      for (const size of types) expect(ec2.estimate({ ...DEFAULT_CLOUD_HOST_SPECS.aws, size, region }).runningPerHour).toBeGreaterThan(0);
    }
    expect(types.map((size) => ec2.estimate({ ...DEFAULT_CLOUD_HOST_SPECS.aws, size }).runningPerHour)).toEqual([0.0218, 0.0386, 0.0866, 0.1682, 0.3314]);
  });

  it("prices by the spec's region, and gives no price for a region it has none for", () => {
    const ec2 = new AwsProvider(fakeAws({}).run);
    expect(ec2.estimate({ ...DEFAULT_CLOUD_HOST_SPECS.aws, region: "eu-central-1" })).toEqual({
      runningPerHour: 0.2005, pausedPerMonth: 9.52, source: "EC2 on-demand list price, eu-central-1, Dec 2026",
    });
    expect(() => ec2.estimate({ ...DEFAULT_CLOUD_HOST_SPECS.aws, region: "me-central-1" })).toThrow("Realm has no list price for m7g.xlarge in me-central-1");
  });
});

describe("the regions AWS offers", () => {
  it("offers only the regions the account can use that Realm has prices for", async () => {
    const a = fakeAws({ ...signedIn, "ec2 describe-regions": { Regions: [
      { RegionName: "eu-west-1" }, { RegionName: "us-east-1" }, { RegionName: "me-central-1" }, { RegionName: "ap-southeast-2" },
    ] } });
    expect(await new AwsProvider(a.run).connect()).toEqual({ provider: "aws", label: "000000000000", regions: ["us-east-1", "eu-west-1", "ap-southeast-2"] });
  });

  it("makes nothing in a region the account cannot use, or at a size it has no price for", async () => {
    const a = fakeAws({ ...groupThere, ...launched });
    const ec2 = new AwsProvider(a.run);
    await expect(ec2.create("realm-h1", { ...DEFAULT_CLOUD_HOST_SPECS.aws, region: "eu-west-1" }, { sshPublicKey: KEY })).rejects.toThrow("This AWS account cannot make instances in eu-west-1");
    await expect(ec2.create("realm-h1", { ...DEFAULT_CLOUD_HOST_SPECS.aws, size: "t3.micro" }, { sshPublicKey: KEY })).rejects.toThrow(/no list price for t3.micro/);
    expect(a.calls).toEqual([]);
  });

  it("says so when describe-regions fails or lists none Realm uses, rather than offering no regions", async () => {
    const failed = fakeAws({ ...signedIn, "ec2 describe-regions": denied });
    await expect(new AwsProvider(failed.run).connect()).rejects.toThrow(/^AWS did not say which regions this account can use: .*UnauthorizedOperation/);
    await expect(new AwsProvider(failed.run).listMade()).rejects.toThrow(/did not say which regions/);
    await expect(new AwsProvider(fakeAws({ ...signedIn, "ec2 describe-regions": { Regions: [{ RegionName: "me-central-1" }] } }).run).connect())
      .rejects.toThrow(/can use none of the regions Realm makes instances in/);
    await expect(new AwsProvider(fakeAws({ "ec2 describe-regions": signedOut }).run).regions()).rejects.toMatchObject({ code: "CLOUD_SIGNED_OUT" });
  });

  it("looks for what it made in each region the account can use, priced by that region", async () => {
    const a = fakeAws({
      "ec2 describe-regions": { Regions: [{ RegionName: "us-east-1" }, { RegionName: "eu-central-1" }] },
      "ec2 describe-instances": (argv: string[]) => (flag(argv, "--region") === "eu-central-1"
        ? { Reservations: [{ Instances: [{ InstanceId: ID, InstanceType: "m7g.xlarge", State: { Name: "stopped" }, Tags: realmTags() }] }] }
        : { Reservations: [] }),
      "ec2 describe-volumes": (argv: string[]) => (flag(argv, "--region") === "eu-central-1"
        ? { Volumes: [{ VolumeId: "vol-00000000000000001", Size: 100, State: "in-use", Tags: realmTags(), Attachments: [{ InstanceId: ID }] }] }
        : { Volumes: [] }),
      "ec2 describe-spot-instance-requests": { SpotInstanceRequests: [] },
    });
    expect(await new AwsProvider(a.run).listMade()).toEqual([
      { kind: "machine", name: "realm-h1", ref: `eu-central-1/${ID}`, of: null, perHour: 0.2005, perMonth: 9.52, consoleUrl: null },
    ]);
    expect(new Set(a.calls.map((argv) => flag(argv, "--region")))).toEqual(new Set(["us-east-1", "eu-central-1"]));
    expect(await new AwsProvider(a.run).findByName("realm-h1")).toEqual({ providerRef: `eu-central-1/${ID}`, endpoint: null, state: "paused" });
  });

  it("searches every region, a few at a time", async () => {
    let running = 0, most = 0;
    const slow = (answer: unknown) => async () => {
      most = Math.max(most, ++running);
      await new Promise((r) => setTimeout(r, 1));
      running--;
      return answer;
    };
    const a = fakeAws({
      "ec2 describe-regions": everyRegion,
      "ec2 describe-instances": slow({ Reservations: [] }),
      "ec2 describe-volumes": slow({ Volumes: [] }),
      "ec2 describe-spot-instance-requests": slow({ SpotInstanceRequests: [] }),
    });
    expect(await new AwsProvider(a.run).listMade()).toEqual([]);
    expect(new Set(a.calls.map((argv) => flag(argv, "--region")))).toEqual(new Set(PRICED_REGIONS));
    expect(most).toBe(12);
  });
});


/**
 * EC2 holding one spot instance and its persistent request, changing as it is told: a cancel takes
 * unless `cancels` is false, and a terminate ends the instance. `replacement` is another instance
 * launched for the same request.
 */
function spotEc2({ cancels = true, replacement = false, gone = false, requestTags = realmTags() } = {}) {
  let request = gone ? "open" : "active";
  let instance = "running";
  return fakeAws({
    "ec2 describe-instances --instance-ids": gone ? instanceGone : () => instanceAs({ State: { Name: instance }, InstanceLifecycle: "spot", SpotInstanceRequestId: SIR }),
    "ec2 describe-spot-instance-requests": () => ({ SpotInstanceRequests: [{ SpotInstanceRequestId: SIR, State: request, InstanceId: ID, Tags: requestTags }] }),
    "ec2 cancel-spot-instance-requests": () => {
      if (cancels) request = "cancelled";
      return { CancelledSpotInstanceRequests: [{ SpotInstanceRequestId: SIR, State: cancels ? "cancelled" : "active" }] };
    },
    "ec2 terminate-instances": () => { instance = "terminated"; return {}; },
    "ec2 wait": null,
    "ec2 describe-instances --region": () => ({ Reservations: replacement ? [{ Instances: [{ InstanceId: "i-00000000000000002", State: { Name: "pending" }, SpotInstanceRequestId: SIR }] }] : [] }),
    "ec2 describe-volumes": { Volumes: [] },
  });
}

/** `run`, signed in. */
const signedInTo = (run: Aws): Aws => async (args) => args[0] === "sts" ? signedIn["sts get-caller-identity"] : run(args);

/** A host row for `REF`, as an add that finished leaves it. */
function madeHost(run: Aws) {
  const store = new CloudHostsStore(openDatabase(join(tempDir("realm-aws-remove-"), "realm.db")));
  const hosts = new CloudHostService(store, new CloudProviders(cloudDrivers({ aws: new AwsProvider(run) })), () => 7);
  const row = store.insert({ id: "h1", spaceId: null, name: "realm-h1", spec: { ...DEFAULT_CLOUD_HOST_SPECS.aws, spot: true }, account: "000000000000" });
  store.setCreated(row.id, REF, null, null);
  store.setState(row.id, "running", 7);
  return hosts;
}

describe("removing an AWS host", () => {
  it("cancels a spot instance's request before it terminates the instance, then reads both back", async () => {
    const a = spotEc2();
    await new AwsProvider(a.run).destroy(REF);
    expect(a.calls.map((c) => c.slice(0, 3).join(" "))).toEqual([
      "ec2 describe-instances --instance-ids",
      "ec2 describe-spot-instance-requests --spot-instance-request-ids",
      "ec2 cancel-spot-instance-requests --spot-instance-request-ids",
      "ec2 terminate-instances --instance-ids",
      "ec2 wait instance-terminated",
      "ec2 describe-spot-instance-requests --spot-instance-request-ids",
      "ec2 describe-instances --region",
      "ec2 describe-volumes --filters",
    ]);
    expect(a.calls[2]).toEqual(["ec2", "cancel-spot-instance-requests", "--spot-instance-request-ids", SIR, "--region", "us-east-1"]);
    expect(a.calls[6]).toEqual(["ec2", "describe-instances", "--region", "us-east-1", "--filters", `Name=spot-instance-request-id,Values=${SIR}`,
      "Name=instance-state-name,Values=pending,running,shutting-down,stopping,stopped"]);
  });

  it("keeps the row, saying Removing may not have finished, while the request still reads open", async () => {
    const a = spotEc2({ cancels: false });
    await expect(new AwsProvider(a.run).destroy(REF)).rejects.toMatchObject({ code: "CLOUD_REMOVE_UNFINISHED", message: `EC2 still has spot request ${SIR}, active` });
    const b = spotEc2({ cancels: false });
    const hosts = madeHost(signedInTo(b.run));
    await expect(hosts.remove("h1")).rejects.toThrow(`Removing may not have finished. realm-h1 may still be billing. (EC2 still has spot request ${SIR}, active)`);
    expect(hosts.list()).toMatchObject([{ id: "h1", lastState: "destroying" }]);
    // The instance itself is gone, which alone would have dropped the row.
    expect(await new AwsProvider(b.run).state(REF)).toBeNull();
  });

  it("drops the row once the request reads cancelled and nothing carries its id", async () => {
    const a = spotEc2();
    const hosts = madeHost(signedInTo(a.run));
    await hosts.remove("h1");
    expect(hosts.list()).toEqual([]);
  });

  it("says an instance launched for the request is still there, and terminates only the one it was given", async () => {
    const a = spotEc2({ replacement: true });
    await expect(new AwsProvider(a.run).destroy(REF)).rejects.toThrow("EC2 still has instance i-00000000000000002, launched for its spot request");
    expect(a.calls.filter((c) => c[1] === "terminate-instances")).toEqual([["ec2", "terminate-instances", "--instance-ids", ID, "--region", "us-east-1"]]);
  });

  it("cancels the open request of an instance EC2 no longer knows, found by the instance's id", async () => {
    const a = spotEc2({ gone: true });
    await new AwsProvider(a.run).destroy(REF);
    expect(a.calls.map((c) => c[1])).toEqual([
      "describe-instances", "describe-spot-instance-requests", "cancel-spot-instance-requests", "describe-spot-instance-requests", "describe-instances",
    ]);
    expect(a.calls[1]).toEqual(["ec2", "describe-spot-instance-requests", "--filters", `Name=instance-id,Values=${ID}`, "--region", "us-east-1"]);
  });

  it("leaves a request without Realm's tag as it is, and says so", async () => {
    const a = spotEc2({ gone: true, requestTags: [] });
    await expect(new AwsProvider(a.run).destroy(REF)).rejects.toMatchObject({ code: "CLOUD_REMOVE_UNFINISHED", message: expect.stringContaining(`spot request ${SIR}, which does not carry Realm's tag`) });
    expect(a.calls.map((c) => c[1])).not.toContain("cancel-spot-instance-requests");
  });

  it("terminates nothing that does not carry Realm's tag", async () => {
    const a = fakeAws({ "ec2 describe-instances": instanceAs({ Tags: [{ Key: "Name", Value: "realm-h1" }] }), "ec2": null });
    await expect(new AwsProvider(a.run).destroy(REF)).rejects.toThrow(/does not carry Realm's made-by tag/);
    expect(a.calls.map((c) => c[1])).toEqual(["describe-instances"]);
  });

  it("makes no spot call for an on-demand instance", async () => {
    const a = fakeAws({ "ec2 describe-instances": onDemand, "ec2": null });
    await new AwsProvider(a.run).destroy(REF);
    expect(a.calls.map((c) => c[1])).toEqual(["describe-instances", "terminate-instances", "wait", "describe-volumes"]);
    for (const argv of a.calls) expect(argv.join(" ")).not.toMatch(/spot/);
  });

  it("says the instance's volume is still there when it is not deleted", async () => {
    const a = fakeAws({ "ec2 describe-instances": onDemand, "ec2 describe-volumes": { Volumes: [{ VolumeId: "vol-00000000000000001", State: "available" }] }, "ec2": null });
    await expect(new AwsProvider(a.run).destroy(REF)).rejects.toThrow("EC2 still has volume vol-00000000000000001, available");
    const b = fakeAws({ "ec2 describe-instances": onDemand, "ec2 describe-volumes": { Volumes: [{ VolumeId: "vol-00000000000000001", State: "deleting" }] }, "ec2": null });
    await new AwsProvider(b.run).destroy(REF);
  });

  it("keeps the row when the terminate fails, after the request is already cancelled", async () => {
    const a = spotEc2();
    const failing: Aws = async (args) => args[1] === "terminate-instances" ? Promise.reject(denied) : a.run(args);
    const hosts = madeHost(signedInTo(failing));
    await expect(hosts.remove("h1")).rejects.toThrow(/^Removing may not have finished\. realm-h1 may still be billing\. \(.*UnauthorizedOperation/);
    expect(hosts.list()).toMatchObject([{ id: "h1", lastState: "destroying" }]);
    expect(a.calls.map((c) => c[1])).toContain("cancel-spot-instance-requests");
  });

  it("keeps the row of an instance that is gone when its request cannot be read", async () => {
    const a = spotEc2({ gone: true });
    const unread: Aws = async (args) => args[1] === "describe-spot-instance-requests" ? Promise.reject(denied) : a.run(args);
    const hosts = madeHost(signedInTo(unread));
    await expect(hosts.remove("h1")).rejects.toThrow(/^Removing may not have finished\. .*UnauthorizedOperation/);
    expect(hosts.list()).toMatchObject([{ id: "h1", lastState: "destroying" }]);
  });

  it("keeps the row when the request cannot be read back after the terminate", async () => {
    const a = spotEc2();
    let reads = 0;
    const unread: Aws = async (args) => args[1] === "describe-spot-instance-requests" && ++reads > 1 ? Promise.reject(denied) : a.run(args);
    const hosts = madeHost(signedInTo(unread));
    await expect(hosts.remove("h1")).rejects.toThrow(/^Removing may not have finished\. .*UnauthorizedOperation/);
    expect(a.calls.map((c) => c[1])).toContain("terminate-instances");
    expect(hosts.list()).toMatchObject([{ id: "h1", lastState: "destroying" }]);
  });

  it("stops before cancelling or terminating anything when a read fails", async () => {
    const a = fakeAws({ "ec2 describe-instances": denied, "ec2": null });
    await expect(new AwsProvider(a.run).destroy(REF)).rejects.toThrow(/UnauthorizedOperation/);
    expect(a.calls).toHaveLength(1);
    const b = fakeAws({ "ec2 describe-instances": instanceAs({ SpotInstanceRequestId: SIR }), "ec2 describe-spot-instance-requests": denied, "ec2": null });
    await expect(new AwsProvider(b.run).destroy(REF)).rejects.toThrow(/UnauthorizedOperation/);
    expect(b.calls.map((c) => c[1])).toEqual(["describe-instances", "describe-spot-instance-requests"]);
  });
});

describe("finding what Realm made on AWS", () => {
  const byName = (instances: object[]) => ({ "ec2 describe-instances": { Reservations: [{ Instances: instances }] } });

  it("finds the instance by its Name and Realm's tag, not one terminated, and asks EC2 with both", async () => {
    const a = fakeAws(byName([{ InstanceId: ID, State: { Name: "stopped" }, Tags: realmTags() }]));
    expect(await new AwsProvider(a.run).findByName("realm-h1")).toEqual({ providerRef: REF, endpoint: null, state: "paused" });
    expect(a.calls).toEqual([["ec2", "describe-instances", "--region", "us-east-1", "--filters", "Name=tag:Name,Values=realm-h1", "Name=tag:made-by,Values=realm",
      "Name=instance-state-name,Values=pending,running,shutting-down,stopping,stopped"]]);
    expect(await new AwsProvider(fakeAws(byName([{ InstanceId: ID, State: { Name: "terminated" }, Tags: realmTags() }])).run).findByName("realm-h1")).toBeNull();
    expect(await new AwsProvider(fakeAws({ "ec2 describe-instances": { Reservations: [] } }).run).findByName("realm-h1")).toBeNull();
  });

  it("never takes an instance without Realm's tag, or another name", async () => {
    const theirs = [{ InstanceId: ID, State: { Name: "running" }, Tags: [{ Key: "Name", Value: "realm-h1" }] },
      { InstanceId: "i-00000000000000002", State: { Name: "running" }, Tags: realmTags("realm-h2") }];
    expect(await new AwsProvider(fakeAws(byName(theirs)).run).findByName("realm-h1")).toBeNull();
  });

  it("refuses to pick between two instances of one name", async () => {
    const two = fakeAws(byName([{ InstanceId: ID, State: { Name: "running" }, Tags: realmTags() }, { InstanceId: "i-00000000000000002", State: { Name: "pending" }, Tags: realmTags() }]));
    await expect(new AwsProvider(two.run).findByName("realm-h1")).rejects.toThrow(`EC2 has 2 instances named realm-h1: ${REF}, us-east-1/i-00000000000000002`);
  });

  it("throws, rather than saying there is none, when EC2 cannot be read", async () => {
    await expect(new AwsProvider(fakeAws({ "ec2 describe-instances": denied }).run).findByName("realm-h1")).rejects.toThrow(/UnauthorizedOperation/);
    await expect(new AwsProvider(fakeAws({ "ec2 describe-instances": { Reservations: [] }, "ec2 describe-volumes": denied, "ec2": null }).run).listMade()).rejects.toThrow(/UnauthorizedOperation/);
  });

  it("lists Realm's instances, volumes left without one and open spot requests, by its tag only", async () => {
    const a = fakeAws({
      "ec2 describe-instances": { Reservations: [{ Instances: [
        { InstanceId: ID, InstanceType: "m7g.xlarge", State: { Name: "running" }, Tags: realmTags() },
        { InstanceId: "i-0000000000000000a", InstanceType: "m7g.xlarge", State: { Name: "running" }, Tags: [{ Key: "Name", Value: "mine" }] },
      ] }] },
      "ec2 describe-volumes": { Volumes: [
        { VolumeId: "vol-00000000000000001", Size: 100, State: "in-use", Tags: realmTags(), Attachments: [{ InstanceId: ID }] },
        { VolumeId: "vol-00000000000000002", Size: 20, State: "available", Tags: realmTags("realm-h3") },
        { VolumeId: "vol-0000000000000000a", Size: 500, State: "available", Tags: [] },
      ] },
      "ec2 describe-spot-instance-requests": { SpotInstanceRequests: [
        { SpotInstanceRequestId: SIR, State: "open", Tags: realmTags("realm-h4") },
        { SpotInstanceRequestId: "sir-0fake0002", State: "cancelled", Tags: realmTags("realm-h5") },
        { SpotInstanceRequestId: "sir-0fake000a", State: "open", Tags: [] },
      ] },
    });
    expect(await new AwsProvider(a.run).listMade()).toEqual([
      { kind: "machine", name: "realm-h1", ref: REF, of: null, perHour: 0.1682, perMonth: 8, consoleUrl: null },
      { kind: "volume", name: "realm-h3", ref: "us-east-1/vol-00000000000000002", of: null, perHour: null, perMonth: 1.6, consoleUrl: null },
      { kind: "spot-request", name: "realm-h4", ref: `us-east-1/${SIR}`, of: null, perHour: null, perMonth: null, consoleUrl: null },
    ]);
    for (const argv of a.calls) expect(argv.slice(2, 6)).toEqual(["--region", "us-east-1", "--filters", "Name=tag:made-by,Values=realm"]);
  });
});

describe("the aws runner", () => {
  function onPath(script: string) {
    const dir = tempDir("realm-aws-cli-");
    writeFileSync(join(dir, "aws"), `#!/bin/sh\n${script}\n`);
    chmodSync(join(dir, "aws"), 0o755);
    const path = process.env.PATH;
    process.env.PATH = dir;
    return () => { process.env.PATH = path; };
  }

  it("asks for JSON with no pager and parses it", async () => {
    const restore = onPath(`printf '{"args":"%s","pager":"%s"}' "$*" "$AWS_PAGER"`);
    try {
      expect(await aws(["sts", "get-caller-identity"])).toEqual({ args: "sts get-caller-identity --output json", pager: "" });
    } finally { restore(); }
  });

  it("tells a missing sign-in from any other failure", async () => {
    let restore = onPath(`echo "Unable to locate credentials. You can configure credentials by running \\"aws configure\\"." >&2; exit 253`);
    try {
      await expect(aws(["sts", "get-caller-identity"])).rejects.toMatchObject({ code: "CLOUD_SIGNED_OUT", message: expect.stringMatching(/aws sso login/) });
    } finally { restore(); }
    restore = onPath(`echo "An error occurred (UnauthorizedOperation) when calling the RunInstances operation" >&2; exit 254`);
    try {
      await expect(aws(["ec2", "run-instances"])).rejects.toMatchObject({ code: "CLOUD_PROVIDER_FAILED", message: expect.stringMatching(/UnauthorizedOperation/) });
    } finally { restore(); }
  });

  it("says to install the CLI when there is none", async () => {
    const restore = onPath("");
    process.env.PATH = tempDir("realm-aws-none-");
    try {
      await expect(aws(["sts", "get-caller-identity"])).rejects.toMatchObject({ code: "CLOUD_SIGNED_OUT", message: expect.stringMatching(/not installed/) });
    } finally { restore(); }
  });
});
