import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_CLOUD_HOST_SPECS } from "@realm/contracts";
import { tempDir } from "@realm/test-utils";
import { describe, expect, it } from "vitest";
import { CtlError } from "../ctl/errors";
import { aws, awsAccount, AwsProvider, type Aws } from "./aws";

/** An aws CLI that answers from a table keyed by its first words, and keeps every call it was asked.
 *  Nothing here reaches AWS. */
function fakeAws(answers: Record<string, unknown | Error>) {
  const calls: string[][] = [];
  const run: Aws = async (args) => {
    calls.push(args);
    const key = Object.keys(answers).find((k) => args.join(" ").startsWith(k));
    if (key === undefined) throw new Error(`unexpected aws ${args.join(" ")}`);
    const a = answers[key];
    if (a instanceof Error) throw a;
    return a;
  };
  return { run, calls };
}

const REF = "us-east-1/i-00000000000000001";
const signedIn = { "sts get-caller-identity": { Account: "000000000000", Arn: "arn:aws:iam::000000000000:user/someone", UserId: "AIDAFAKE" } };
const signedOut = new CtlError("CLOUD_SIGNED_OUT", "Not signed in to AWS. Run aws configure or aws sso login. (Unable to locate credentials)");
const groupMissing = new CtlError("CLOUD_PROVIDER_FAILED", "An error occurred (InvalidGroup.NotFound) when calling the DescribeSecurityGroups operation: The security group 'realm-hosts' does not exist in default VPC");
const groupThere = { "ec2 describe-security-groups": { SecurityGroups: [{ GroupId: "sg-0fake0000000000002" }] } };
const ruleThere = new CtlError("CLOUD_PROVIDER_FAILED", "An error occurred (InvalidPermission.Duplicate) when calling the AuthorizeSecurityGroupIngress operation: the specified rule already exists");
const launched = { "ec2 run-instances": { Instances: [{ InstanceId: "i-00000000000000001", State: { Name: "pending" } }] } };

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

  it("makes the realm-hosts group the first time, open only to Tailscale, then launches the default instance in it", async () => {
    const a = fakeAws({
      "ec2 describe-security-groups": groupMissing,
      "ec2 create-security-group": { GroupId: "sg-0fake0000000000001" },
      "ec2 authorize-security-group-ingress": { Return: true },
      ...launched,
    });
    expect(await new AwsProvider(a.run).create("realm-h1", DEFAULT_CLOUD_HOST_SPECS.aws)).toEqual({ providerRef: REF, endpoint: null });
    expect(a.calls.map((c) => c.slice(0, 2).join(" "))).toEqual([
      "ec2 describe-security-groups", "ec2 create-security-group", "ec2 authorize-security-group-ingress", "ec2 run-instances",
    ]);
    expect(a.calls[2]).toEqual(["ec2", "authorize-security-group-ingress", "--group-id", "sg-0fake0000000000001", "--region", "us-east-1", "--protocol", "udp", "--port", "41641", "--cidr", "0.0.0.0/0"]);
    const launch = a.calls[3]!;
    const flag = (name: string) => launch[launch.indexOf(name) + 1];
    expect(flag("--region")).toBe("us-east-1");
    expect(flag("--instance-type")).toBe("m7g.xlarge");
    expect(flag("--image-id")).toBe("resolve:ssm:/aws/service/debian/release/bookworm/latest/arm64");
    expect(flag("--security-group-ids")).toBe("sg-0fake0000000000001");
    expect(flag("--instance-initiated-shutdown-behavior")).toBe("stop");
    expect(flag("--metadata-options")).toBe("HttpTokens=required,InstanceMetadataTags=enabled");
    expect(JSON.parse(flag("--block-device-mappings")!)).toEqual([{ DeviceName: "/dev/xvda", Ebs: { VolumeSize: 100, VolumeType: "gp3", DeleteOnTermination: true } }]);
    expect(JSON.parse(flag("--tag-specifications")!)[0]).toEqual({ ResourceType: "instance", Tags: [
      { Key: "Name", Value: "realm-h1" }, { Key: "made-by", Value: "realm" }, { Key: "realm-idle-stop-minutes", Value: "30" },
    ] });
    expect(launch).not.toContain("--instance-market-options");
    expect(launch).not.toContain("--key-name");
  });

  it("reuses the group once it is there, and asks for spot only when the spec does, stopping on a reclaim", async () => {
    const a = fakeAws({ ...groupThere, "ec2 authorize-security-group-ingress": ruleThere, ...launched });
    await new AwsProvider(a.run).create("realm-h2", { ...DEFAULT_CLOUD_HOST_SPECS.aws, spot: true, idleStopMinutes: null });
    expect(a.calls.map((c) => c[1])).toEqual(["describe-security-groups", "authorize-security-group-ingress", "run-instances"]);
    const launch = a.calls[2]!;
    expect(JSON.parse(launch[launch.indexOf("--instance-market-options") + 1]!)).toEqual({
      MarketType: "spot", SpotOptions: { SpotInstanceType: "persistent", InstanceInterruptionBehavior: "stop" },
    });
    expect(launch.join(" ")).not.toContain("realm-idle-stop-minutes");
  });

  it("adds the Tailscale rule to a group that is there without it", async () => {
    const a = fakeAws({ ...groupThere, "ec2 authorize-security-group-ingress": { Return: true }, ...launched });
    await new AwsProvider(a.run).create("realm-h4", DEFAULT_CLOUD_HOST_SPECS.aws);
    expect(a.calls[1]).toEqual(["ec2", "authorize-security-group-ingress", "--group-id", "sg-0fake0000000000002", "--region", "us-east-1", "--protocol", "udp", "--port", "41641", "--cidr", "0.0.0.0/0"]);
  });

  it("launches nothing when the rule is refused", async () => {
    const a = fakeAws({ ...groupThere, "ec2 authorize-security-group-ingress": new CtlError("CLOUD_PROVIDER_FAILED", "UnauthorizedOperation") });
    await expect(new AwsProvider(a.run).create("realm-h5", DEFAULT_CLOUD_HOST_SPECS.aws)).rejects.toThrow(/UnauthorizedOperation/);
    expect(a.calls.map((c) => c[1])).toEqual(["describe-security-groups", "authorize-security-group-ingress"]);
  });

  it("launches nothing when the group lookup fails for any reason but a missing group", async () => {
    const a = fakeAws({ "ec2 describe-security-groups": new CtlError("CLOUD_PROVIDER_FAILED", "UnauthorizedOperation") });
    await expect(new AwsProvider(a.run).create("realm-h3", DEFAULT_CLOUD_HOST_SPECS.aws)).rejects.toThrow(/UnauthorizedOperation/);
    expect(a.calls).toHaveLength(1);
  });

  it("starts, stops and terminates by the instance's own region, waiting until it is gone", async () => {
    const a = fakeAws({ "ec2": null });
    const ec2 = new AwsProvider(a.run);
    await ec2.start(REF);
    await ec2.pause(REF);
    await ec2.destroy(REF);
    const where = ["--instance-ids", "i-00000000000000001", "--region", "us-east-1"];
    expect(a.calls).toEqual([
      ["ec2", "start-instances", ...where],
      ["ec2", "stop-instances", ...where],
      ["ec2", "terminate-instances", ...where],
      ["ec2", "wait", "instance-terminated", ...where],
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

  it("has no endpoint until the host joins the tailnet", async () => {
    expect(await new AwsProvider(fakeAws({}).run).endpoint(REF)).toBeNull();
  });

  it("prices the default shape at on-demand list price plus its IPv4 address, a stopped one by its gp3 volume", () => {
    const ec2 = new AwsProvider(fakeAws({}).run);
    expect(ec2.estimate(DEFAULT_CLOUD_HOST_SPECS.aws)).toEqual({ runningPerHour: 0.1682, pausedPerMonth: 8, source: "EC2 on-demand list price, us-east-1, Dec 2026" });
    expect(ec2.estimate({ ...DEFAULT_CLOUD_HOST_SPECS.aws, size: "m7g.2xlarge", diskGb: 50 })).toMatchObject({ runningPerHour: 0.3314, pausedPerMonth: 4 });
    expect(() => ec2.estimate({ ...DEFAULT_CLOUD_HOST_SPECS.aws, size: "t3.micro" })).toThrow(/no list price/);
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
    // The CLI's own console sign-in (aws login) lapses with its own words.
    restore = onPath(`echo "aws: [ERROR]: Your session has expired. Please reauthenticate using 'aws login'." >&2; exit 255`);
    try {
      await expect(aws(["sts", "get-caller-identity"])).rejects.toMatchObject({ code: "CLOUD_SIGNED_OUT", message: expect.stringMatching(/Run aws login/) });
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
