import { describe, expect, it } from "vitest";
import {
  BlaxelSandboxOptionsSchema, CloudHostEndpointSchema, CloudHostSpecSchema, DEFAULT_CLOUD_HOST_SPECS, StoredCloudHostSpecSchema, blaxelEstimate,
  BLAXEL_REALM_HOSTS, BlaxelNetworkSchema, blaxelDomainCovers, blaxelHostsLeftOut, blaxelKernelProblem, blaxelNetworkWords, isRealmVariable, type BlaxelKernelOption,
} from "./cloud";

describe("cloud contracts", () => {
  it("takes Realm's logging variable in any letter case or padding as Realm's, and nothing else", () => {
    for (const name of ["SANDBOX_DISABLE_PROCESS_LOGGING", "sandbox_disable_process_logging", " Sandbox_Disable_Process_Logging "]) expect(isRealmVariable(name)).toBe(true);
    for (const name of ["SANDBOX_DISABLE_PROCESS_LOGGING_2", "PROCESS_LOGGING", ""]) expect(isRealmVariable(name)).toBe(false);
  });

  it("defaults a spec to on-demand capacity and refuses an endpoint shape no provider uses", () => {
    expect(CloudHostSpecSchema.parse({ provider: "gcp", region: "us-central1", size: "e2-standard-4", diskGb: 100, idleStopMinutes: 30 }).spot).toBe(false);
    expect(CloudHostEndpointSchema.safeParse({ kind: "ssh", host: "x" }).success).toBe(false);
  });

  it("makes every default spec a valid one for its own provider", () => {
    for (const [id, spec] of Object.entries(DEFAULT_CLOUD_HOST_SPECS)) {
      expect(CloudHostSpecSchema.parse(spec)).toEqual(spec);
      expect(spec.provider).toBe(id);
    }
  });

  it("asks Blaxel for no standby or delete signal unless the person does, since realm serve handles neither, and keeps a row written before the options parsing", () => {
    expect(BlaxelSandboxOptionsSchema.parse({})).toEqual({
      image: "blaxel/base-image:latest", displayName: null, labels: {}, ports: [], envs: [],
      maxAge: null, idleDelete: null, deleteAt: null, standbyGraceSeconds: 0, terminationGraceSeconds: 0,
      externalId: null, terminatedRetention: null, diskPercent: null, kernel: [], volumeTemplate: null, scratchGb: null, scratchPath: null,
      network: { vpc: null, subnet: null, egressGateway: null, egressMode: null, allowedDomains: [], forbiddenDomains: [], bypass: [], routing: [], firewall: [] },
    });
    expect(CloudHostSpecSchema.parse(DEFAULT_CLOUD_HOST_SPECS.blaxel).blaxel).toBeUndefined();
  });

  it("refuses Blaxel's own ports, realm serve's, a port or variable listed twice, and a duration Blaxel can't read", () => {
    const problems = (o: object) => BlaxelSandboxOptionsSchema.safeParse(o).error?.issues.map((i) => i.message) ?? [];
    for (const port of [80, 443, 8080, 8787]) expect(problems({ ports: [{ target: port }] })).toEqual([`Port ${port} is taken by Blaxel or realm serve`]);
    expect(problems({ ports: [{ target: 3000 }, { target: 3000, protocol: "TCP" }] })).toEqual(["Port 3000 is listed twice"]);
    expect(problems({ envs: [{ name: "A" }, { name: "A" }] })).toEqual(["A is listed twice"]);
    expect(problems({ envs: [{ name: "1BAD" }] })).toHaveLength(1);
    expect(problems({ maxAge: "24 hours" })).toHaveLength(1);
    expect(problems({ maxAge: "0m" })).toHaveLength(1);
    expect(problems({ maxAge: "30m", idleDelete: "2w", ports: [{ target: 3000 }] })).toEqual([]);
  });

  it("refuses the kernel choices Blaxel's reference says it refuses, naming both, and nothing it does not", () => {
    const refused: [BlaxelKernelOption[], string][] = [
      [["android", "nfs"], "Android cannot be used with NFS."],
      [["landlock", "android"], "Landlock cannot be used with Android."],
      [["landlock", "nfs"], "Landlock cannot be used with NFS."],
      [["kernelPreview", "landlock"], "Preview kernel cannot be used with Landlock."],
      [["kernelPreview", "nfs"], "Preview kernel cannot be used with NFS."],
      [["kernelPreview", "tun"], "Preview kernel cannot be used with TUN unless Android is on too."],
      [["kernelExtensions"], "Kernel extensions work only with Android."],
      [["kernelExtensions", "tun"], "Kernel extensions work only with Android."],
    ];
    for (const [kernel, why] of refused) {
      expect(blaxelKernelProblem(kernel)).toBe(why);
      expect(BlaxelSandboxOptionsSchema.safeParse({ kernel }).error?.issues.map((i) => i.message)).toEqual([why.slice(0, -1)]);
    }
    const allowed: BlaxelKernelOption[][] = [[], ["iptables"], ["nfs", "iptables"], ["nfs", "tun"], ["tun", "iptables"], ["android", "kernelExtensions", "tun", "iptables"],
      ["android", "kernelPreview", "tun"], ["kernelPreview", "iptables"], ["landlock", "tun", "iptables"]];
    for (const kernel of allowed) {
      expect(blaxelKernelProblem(kernel)).toBeNull();
      expect(BlaxelSandboxOptionsSchema.safeParse({ kernel }).success).toBe(true);
    }
    expect(BlaxelSandboxOptionsSchema.safeParse({ kernel: ["gpu"] }).success).toBe(false);
  });

  it("takes an external id, a memory share and a scratch disk only as Blaxel and Realm's own volume allow", () => {
    const problems = (o: object) => BlaxelSandboxOptionsSchema.safeParse(o).error?.issues.map((i) => i.message) ?? [];
    expect(problems({ externalId: "Run-42" })).toEqual([]);
    for (const externalId of ["run_42", "run 42", "a".repeat(65), ""]) expect(problems({ externalId })).toHaveLength(1);
    expect(problems({ diskPercent: 10 })).toEqual([]);
    expect(problems({ diskPercent: 95 })).toEqual([]);
    for (const diskPercent of [9, 96, 50.5]) expect(problems({ diskPercent })).toHaveLength(1);
    expect(problems({ terminatedRetention: "7d" })).toEqual([]);
    expect(problems({ terminatedRetention: "a week" })).toHaveLength(1);
    expect(problems({ volumeTemplate: "tools:latest" })).toEqual([]);
    expect(problems({ volumeTemplate: "my tools" })).toHaveLength(1);
    expect(problems({ scratchGb: 20, scratchPath: "/scratch" })).toEqual([]);
    expect(problems({ scratchGb: 20, scratchPath: "/data/tmp/" })).toEqual([]);
    expect(problems({ scratchGb: 20 })).toEqual(["A scratch disk needs both a size and a path"]);
    expect(problems({ scratchPath: "/scratch" })).toEqual(["A scratch disk needs both a size and a path"]);
    for (const scratchPath of ["/home/realm", "/home/realm/", "/home/realm/tmp", "/home", "/",
      "//home/realm", "/home//realm", "/home/./realm", "/home/x/../realm", "/..", "/scratch/.."]) {
      expect(problems({ scratchGb: 20, scratchPath }).join()).toMatch(/cannot go at|absolute path/);
    }
    expect(problems({ scratchGb: 20, scratchPath: "/home/realmish" })).toEqual([]);
    expect(problems({ scratchGb: 20, scratchPath: "/home/realm/../../scratch" })).toEqual([]);
    expect(problems({ scratchGb: 20, scratchPath: "scratch" })).toHaveLength(1);
  });

  it("refuses a duration under Blaxel's own minimum: a minute idle, five minutes of age", () => {
    const problems = (o: object) => BlaxelSandboxOptionsSchema.safeParse(o).error?.issues.map((i) => i.message) ?? [];
    for (const idleDelete of ["30s", "59s"]) expect(problems({ idleDelete })).toEqual(["at least 1m"]);
    for (const idleDelete of ["60s", "1m", "1h"]) expect(problems({ idleDelete })).toEqual([]);
    for (const maxAge of ["4m", "299s", "60s"]) expect(problems({ maxAge })).toEqual(["at least 5m"]);
    for (const maxAge of ["300s", "5m", "1d"]) expect(problems({ maxAge })).toEqual([]);
  });

  it("takes a grace from 0, which Blaxel sends no signal at, to Blaxel's 300 s", () => {
    for (const grace of [0, 300]) {
      expect(BlaxelSandboxOptionsSchema.safeParse({ standbyGraceSeconds: grace, terminationGraceSeconds: grace }).success).toBe(true);
    }
    for (const grace of [-1, 301, 1.5]) {
      expect(BlaxelSandboxOptionsSchema.safeParse({ standbyGraceSeconds: grace }).success).toBe(false);
      expect(BlaxelSandboxOptionsSchema.safeParse({ terminationGraceSeconds: grace }).success).toBe(false);
    }
  });

  it("reads a sandbox row from before the graces as made with none, and keeps every grace a row has", () => {
    const row = { provider: "blaxel", region: "us-pdx-1", size: "8192", diskGb: 50, idleStopMinutes: null, spot: false };
    expect(StoredCloudHostSpecSchema.parse(row).blaxel).toMatchObject({ standbyGraceSeconds: 0, terminationGraceSeconds: 0, image: "blaxel/base-image:latest" });
    expect(StoredCloudHostSpecSchema.parse({ ...row, blaxel: { standbyGraceSeconds: 12 } }).blaxel).toMatchObject({ standbyGraceSeconds: 12, terminationGraceSeconds: 0 });
    expect(StoredCloudHostSpecSchema.parse({ ...row, blaxel: { standbyGraceSeconds: 0, terminationGraceSeconds: 45 } }).blaxel)
      .toMatchObject({ standbyGraceSeconds: 0, terminationGraceSeconds: 45 });
    expect(StoredCloudHostSpecSchema.parse(DEFAULT_CLOUD_HOST_SPECS.gcp)).toEqual(DEFAULT_CLOUD_HOST_SPECS.gcp);
  });

  it("prices a Blaxel sandbox from its memory and volume, and nothing for a size that is not MB", () => {
    expect(blaxelEstimate({ size: "8192", diskGb: 50 })).toMatchObject({ runningPerHour: 0.3312, pausedPerMonth: 7.6 });
    expect(blaxelEstimate({ size: "large", diskGb: 50 })).toBeNull();
  });
});

describe("a Blaxel sandbox's network", () => {
  it("names each of Realm's hosts an allowlist leaves out, and none when there is no allowlist", () => {
    expect(blaxelHostsLeftOut([])).toEqual([]);
    expect(blaxelHostsLeftOut(["api.example.com"])).toEqual([...BLAXEL_REALM_HOSTS]);
    expect(blaxelHostsLeftOut(["github.com", "*.githubusercontent.com", "registry.npmjs.org"])).toEqual(["api.anthropic.com"]);
    expect(blaxelHostsLeftOut(["*"])).toEqual([]);
  });

  it("covers a subdomain with a wildcard, but not the bare domain", () => {
    expect(blaxelDomainCovers("*.example.com", "a.b.example.com")).toBe(true);
    expect(blaxelDomainCovers("*.example.com", "example.com")).toBe(false);
    expect(blaxelDomainCovers("*.example.com", "notexample.com")).toBe(false);
    expect(blaxelDomainCovers("API.example.com", "api.example.com")).toBe(true);
  });

  it.each([
    [{ firewall: ["proxy"] }, ["android"], null, "A firewall runs only on Mark 3.0, and Android needs Carbon"],
    [{ firewall: ["dedicated-ip"] }, ["landlock"], null, "A firewall runs only on Mark 3.0, and Landlock needs Carbon"],
    [{ firewall: ["proxy"] }, ["kernelPreview"], null, "A firewall runs only on Mark 3.0, and Preview kernel needs Carbon"],
    [{ firewall: ["proxy"] }, [], 50, "A firewall runs only on Mark 3.0, and memory for files needs Carbon"],
    [{ egressGateway: "gw-a" }, ["kernelPreview"], null, "Preview kernel cannot be used with an egress gateway unless Android is on too"],
  ] as const)("refuses %j with kernel %j and memory for files %j, naming both", (network, kernel, diskPercent, message) => {
    const parsed = BlaxelSandboxOptionsSchema.safeParse({ network, kernel, diskPercent });
    expect(parsed.success).toBe(false);
    expect(parsed.error!.issues.map((i) => i.message)).toContain(message);
  });

  it.each([
    [{ firewall: ["proxy"] }, ["tun", "iptables"], null],
    [{ egressGateway: "gw-a" }, ["kernelPreview", "android"], null],
    [{ egressGateway: "gw-a", egressMode: "dedicated", vpc: "vpc-a" }, [], 50],
  ] as const)("takes %j with kernel %j and memory for files %j", (network, kernel, diskPercent) => {
    expect(BlaxelSandboxOptionsSchema.safeParse({ network, kernel, diskPercent }).success).toBe(true);
  });

  it("refuses a domain that is not one, and a secret listed twice in a rule", () => {
    expect(BlaxelNetworkSchema.safeParse({ allowedDomains: ["https://api.example.com"] }).success).toBe(false);
    expect(BlaxelNetworkSchema.safeParse({ routing: [{ destinations: ["a.example.com"], secrets: [{ name: "k" }, { name: "k" }] }] }).success).toBe(false);
    expect(BlaxelNetworkSchema.safeParse({ routing: [{ destinations: [] }] }).success).toBe(false);
  });

  it("says a network with its secrets by name only, and nothing at every default", () => {
    expect(blaxelNetworkWords(BlaxelNetworkSchema.parse({}))).toBeNull();
    expect(blaxelNetworkWords(BlaxelNetworkSchema.parse({
      vpc: "vpc-a", egressGateway: "gw-a", egressMode: "dedicated", allowedDomains: ["*.example.com"],
      routing: [{ destinations: ["api.example.com"], secrets: [{ name: "key-one", value: "v4lue" }] }], firewall: ["proxy"],
    }))).toBe("VPC vpc-a; egress through gw-a (dedicated); allows *.example.com; to api.example.com with secrets key-one; firewall: only through the proxy");
  });
});
