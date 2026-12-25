import { DEFAULT_CLOUD_HOST_SPECS } from "@realm/contracts";
import { describe, expect, it } from "vitest";
import { CtlError } from "../ctl/errors";
import { GCP_DRIVER } from "../computers/drivers";
import { gcpActiveAccount, gcpBillingAccounts, gcpProjects, GcpProvider, OS_LOGIN_REQUIRED, type Gcloud } from "./gcp";

/** A gcloud that answers from a table keyed by its first words, and keeps every call it was asked. */
function fakeGcloud(answers: Record<string, unknown | Error>) {
  const calls: string[][] = [];
  const run: Gcloud = async (args) => {
    calls.push(args);
    const key = Object.keys(answers).find((k) => args.join(" ").startsWith(k));
    if (key === undefined) throw new Error(`unexpected gcloud ${args.join(" ")}`);
    const a = answers[key];
    if (a instanceof Error) throw a;
    return a;
  };
  return { run, calls };
}

const REF = "projects/realm-hosts/zones/us-central1-a/instances/realm-h1";
const ZONE_URL = "https://www.googleapis.com/compute/v1/projects/realm-hosts/zones/us-central1-a";
/** `compute instances describe` and `list` as gcloud answers them, cut to what Realm reads, ids scrubbed. */
const RECORDED_VM = {
  name: "realm-h1", zone: ZONE_URL, status: "RUNNING",
  machineType: `${ZONE_URL}/machineTypes/e2-standard-4`,
  labels: { "made-by": "realm" },
  disks: [{ boot: true, deviceName: "persistent-disk-0", diskSizeGb: "100", source: `${ZONE_URL}/disks/realm-h1` }],
  scheduling: { provisioningModel: "STANDARD", automaticRestart: true },
  networkInterfaces: [{ networkIP: "10.128.0.2", accessConfigs: [{ name: "external-nat", natIP: "203.0.113.7", type: "ONE_TO_ONE_NAT" }] }],
};
const signedIn = { "auth list": [{ account: "someone@example.com", status: "ACTIVE" }] };

describe("reading the gcloud sign-in", () => {
  it("names the active account, or none", async () => {
    expect(await gcpActiveAccount(fakeGcloud(signedIn).run)).toBe("someone@example.com");
    expect(await gcpActiveAccount(fakeGcloud({ "auth list": [] }).run)).toBeNull();
  });

  it("lists billing accounts by id, and only the projects billed to the one chosen", async () => {
    const g = fakeGcloud({
      "billing accounts list": [
        { name: "billingAccounts/AAAAAA-111111-000000", displayName: "Credits", open: true },
        { name: "billingAccounts/BBBBBB-222222-000000", displayName: "Old", open: false },
      ],
      "billing projects list": [
        { projectId: "zeta", billingEnabled: true }, { projectId: "off", billingEnabled: false }, { projectId: "alpha", billingEnabled: true },
      ],
    });
    expect(await gcpBillingAccounts(g.run)).toEqual([
      { id: "AAAAAA-111111-000000", name: "Credits", open: true },
      { id: "BBBBBB-222222-000000", name: "Old", open: false },
    ]);
    expect(await gcpProjects(g.run, "AAAAAA-111111-000000")).toEqual(["alpha", "zeta"]);
    expect(g.calls.at(-1)).toEqual(["billing", "projects", "list", "--billing-account=AAAAAA-111111-000000"]);
  });
});

describe("GcpProvider", () => {
  it("makes the default VM with OS Login off, guest attributes on, project keys shut out, no service account and the computer's key", async () => {
    const g = fakeGcloud({ ...signedIn, "resource-manager org-policies describe": {}, "compute instances create": [{ name: "realm-h1" }], "compute disks add-labels": null });
    const gcp = new GcpProvider(g.run, () => "realm-hosts");
    expect(await gcp.connect()).toEqual({ provider: "gcp", label: "realm-hosts", regions: ["us-central1"] });
    expect(await gcp.create("realm-h1", DEFAULT_CLOUD_HOST_SPECS.gcp, { sshPublicKey: "ssh-ed25519 AAAAC3NzaKEY realm-h1\n" })).toEqual({ providerRef: REF, endpoint: null });
    expect(g.calls.slice(1)).toEqual([
      ["resource-manager", "org-policies", "describe", "compute.requireOsLogin", "--project=realm-hosts", "--effective"],
      [
        "compute", "instances", "create", "realm-h1", "--project=realm-hosts", "--zone=us-central1-a",
        "--machine-type=e2-standard-4", "--boot-disk-size=100GB", "--boot-disk-type=pd-balanced",
        "--image-family=debian-12", "--image-project=debian-cloud", "--labels=made-by=realm",
        "--no-service-account", "--no-scopes",
        "--metadata=enable-oslogin=FALSE,enable-guest-attributes=TRUE,block-project-ssh-keys=TRUE,ssh-keys=realm:ssh-ed25519 AAAAC3NzaKEY realm-h1",
      ],
      ["compute", "disks", "add-labels", "realm-h1", "--project=realm-hosts", "--zone=us-central1-a", "--labels=made-by=realm"],
    ]);
  });

  it("asks for spot capacity only when the spec does, stopping rather than deleting on a reclaim", async () => {
    const g = fakeGcloud({ "resource-manager": {}, "compute instances create": null, "compute disks": null });
    await new GcpProvider(g.run, () => "p").create("realm-h2", { ...DEFAULT_CLOUD_HOST_SPECS.gcp, spot: true, idleStopMinutes: null });
    const create = g.calls.find((c) => c[2] === "create")!;
    expect(create).toContain("--provisioning-model=SPOT");
    expect(create).toContain("--instance-termination-action=STOP");
    expect(create).toContain("--metadata=enable-oslogin=FALSE,enable-guest-attributes=TRUE,block-project-ssh-keys=TRUE");
  });

  it("stops before making anything in a project that enforces OS Login, and goes on where the policy cannot be read", async () => {
    const enforced = fakeGcloud({ "resource-manager org-policies describe": { constraint: "constraints/compute.requireOsLogin", booleanPolicy: { enforced: true } } });
    await expect(new GcpProvider(enforced.run, () => "p").create("realm-h3", DEFAULT_CLOUD_HOST_SPECS.gcp)).rejects.toThrow(OS_LOGIN_REQUIRED);
    expect(enforced.calls.some((c) => c[2] === "create")).toBe(false);
    const unreadable = fakeGcloud({
      "resource-manager": new CtlError("CLOUD_PROVIDER_FAILED", "PERMISSION_DENIED: Permission 'orgpolicy.policy.get' denied"),
      "compute instances create": null, "compute disks": null,
    });
    await new GcpProvider(unreadable.run, () => "p").create("realm-h3", DEFAULT_CLOUD_HOST_SPECS.gcp);
    expect(unreadable.calls.some((c) => c[2] === "create")).toBe(true);
  });

  it("still answers the machine it made when its boot disk cannot be labelled", async () => {
    const g = fakeGcloud({ "resource-manager": {}, "compute instances create": null, "compute disks add-labels": new CtlError("CLOUD_PROVIDER_FAILED", "Required 'compute.disks.setLabels' permission") });
    expect(await new GcpProvider(g.run, () => "realm-hosts").create("realm-h1", DEFAULT_CLOUD_HOST_SPECS.gcp)).toEqual({ providerRef: REF, endpoint: null });
  });

  it("refuses to make a machine before a project is chosen, and says how to sign in", async () => {
    await expect(new GcpProvider(fakeGcloud({}).run, () => null).create("x", DEFAULT_CLOUD_HOST_SPECS.gcp)).rejects.toThrow(/Choose the Google Cloud project/);
    await expect(new GcpProvider(fakeGcloud({ "auth list": [] }).run, () => "p").connect()).rejects.toThrow(/gcloud auth login/);
  });

  it("starts, stops and deletes by the instance's own project and zone, the disk with it", async () => {
    const g = fakeGcloud({ "compute instances": null });
    const gcp = new GcpProvider(g.run, () => "some-other-project");
    await gcp.start(REF);
    await gcp.pause(REF);
    await gcp.destroy(REF);
    const where = ["realm-h1", "--project=realm-hosts", "--zone=us-central1-a"];
    expect(g.calls).toEqual([
      ["compute", "instances", "start", ...where],
      ["compute", "instances", "stop", ...where],
      ["compute", "instances", "delete", ...where, "--delete-disks=all"],
    ]);
    await expect(gcp.start("i-0abc")).rejects.toThrow(/not a Compute Engine instance/);
  });

  it("reads the VM's status, and null once Compute Engine has no such instance", async () => {
    const status = (s: string) => new GcpProvider(fakeGcloud({ "compute instances describe": { status: s } }).run, () => "p").state(REF);
    expect(await status("RUNNING")).toBe("running");
    expect(await status("TERMINATED")).toBe("paused");
    expect(await status("STAGING")).toBe("starting");
    expect(await status("REPAIRING")).toBe("unknown");
    const gone = fakeGcloud({ "compute instances describe": new CtlError("CLOUD_PROVIDER_FAILED", "ERROR: (gcloud.compute.instances.describe) Could not fetch resource:\n - The resource 'projects/p/zones/z/instances/realm-h1' was not found") });
    expect(await new GcpProvider(gone.run, () => "p").state(REF)).toBeNull();
    const denied = fakeGcloud({ "compute instances describe": new CtlError("CLOUD_PROVIDER_FAILED", "Required 'compute.instances.get' permission") });
    await expect(new GcpProvider(denied.run, () => "p").state(REF)).rejects.toThrow(/permission/);
  });

  it("logs in at the VM's external address as realm, and has none while it has no address", async () => {
    const vm = (natIP?: string) => fakeGcloud({ "compute instances describe": { ...RECORDED_VM, networkInterfaces: [{ accessConfigs: natIP ? [{ natIP }] : [] }] } }).run;
    expect(await new GcpProvider(vm("203.0.113.7"), () => "p").target(REF)).toEqual({ host: "203.0.113.7", port: 22, user: "realm" });
    expect(await new GcpProvider(vm(), () => "p").target(REF)).toBeNull();
  });

  it("reads host keys from guest attributes, none before the guest agent has written them", async () => {
    const g = fakeGcloud({ "compute instances get-guest-attributes": [
      { namespace: "hostkeys", key: "ssh-ed25519", value: "AAAAC3NzaHOSTED25519" },
      { namespace: "hostkeys", key: "ecdsa-sha2-nistp256", value: "AAAAE2VjZHOSTECDSA\n" },
    ] });
    expect(await new GcpProvider(g.run, () => "p").hostKeys(REF)).toEqual(["ssh-ed25519 AAAAC3NzaHOSTED25519", "ecdsa-sha2-nistp256 AAAAE2VjZHOSTECDSA"]);
    expect(g.calls[0]).toEqual(["compute", "instances", "get-guest-attributes", "realm-h1", "--project=realm-hosts", "--zone=us-central1-a", "--query-path=hostkeys/"]);
    const none = fakeGcloud({ "compute instances get-guest-attributes": new CtlError("CLOUD_PROVIDER_FAILED", "ERROR: (gcloud.compute.instances.get-guest-attributes) NOT_FOUND: The resource 'projects/p/zones/z/instances/realm-h1/guestAttributes/hostkeys/' was not found") });
    expect(await new GcpProvider(none.run, () => "p").hostKeys(REF)).toEqual([]);
    const denied = fakeGcloud({ "compute instances get-guest-attributes": new CtlError("CLOUD_PROVIDER_FAILED", "Required 'compute.instances.getGuestAttributes' permission") });
    await expect(new GcpProvider(denied.run, () => "p").hostKeys(REF)).rejects.toThrow(/permission/);
  });

  it("finds a machine Realm made by its name, in the zone it is in, and nothing for a name it has not", async () => {
    const g = fakeGcloud({ "compute instances list": [{ ...RECORDED_VM, zone: "https://www.googleapis.com/compute/v1/projects/realm-hosts/zones/us-central1-a", status: "STAGING" }] });
    expect(await new GcpProvider(g.run, () => "realm-hosts").findByName("realm-h1")).toEqual({ providerRef: REF, endpoint: null, state: "starting" });
    expect(g.calls[0]).toEqual(["compute", "instances", "list", "--project=realm-hosts", "--filter=name=realm-h1 AND labels.made-by=realm"]);
    expect(await new GcpProvider(fakeGcloud({ "compute instances list": [] }).run, () => "realm-hosts").findByName("realm-h1")).toBeNull();
    expect(await new GcpProvider(fakeGcloud({ "compute instances list": [{ ...RECORDED_VM, name: "realm-h10" }] }).run, () => "realm-hosts").findByName("realm-h1")).toBeNull();
  });

  it("lists every VM and every disk labelled made-by=realm, a VM's own disk once, with prices and console links", async () => {
    const g = fakeGcloud({
      "compute instances list": [RECORDED_VM, { ...RECORDED_VM, name: "realm-spot", status: "TERMINATED", scheduling: { provisioningModel: "SPOT" } }],
      "compute disks list": [
        { name: "realm-h1", zone: ZONE_URL, sizeGb: "100", users: [`${ZONE_URL}/instances/realm-h1`] },
        { name: "realm-left", zone: ZONE_URL, sizeGb: "50" },
        { name: "realm-gone", zone: ZONE_URL, sizeGb: "20", users: [`${ZONE_URL}/instances/realm-other`] },
      ],
    });
    const made = await new GcpProvider(g.run, () => "realm-hosts").listMade();
    expect(g.calls).toContainEqual(["compute", "instances", "list", "--filter=labels.made-by=realm", "--project=realm-hosts"]);
    expect(g.calls).toContainEqual(["compute", "disks", "list", "--filter=labels.made-by=realm", "--project=realm-hosts"]);
    expect(made).toEqual([
      { kind: "machine", name: "realm-h1", ref: REF, of: null, perHour: 0.134, perMonth: 10,
        consoleUrl: "https://console.cloud.google.com/compute/instancesDetail/zones/us-central1-a/instances/realm-h1?project=realm-hosts" },
      { kind: "machine", name: "realm-spot", ref: "projects/realm-hosts/zones/us-central1-a/instances/realm-spot", of: null, perHour: 0.08, perMonth: 10,
        consoleUrl: "https://console.cloud.google.com/compute/instancesDetail/zones/us-central1-a/instances/realm-spot?project=realm-hosts" },
      { kind: "disk", name: "realm-left", ref: "projects/realm-hosts/zones/us-central1-a/disks/realm-left", of: null, perHour: null, perMonth: 5,
        consoleUrl: "https://console.cloud.google.com/compute/disksDetail/zones/us-central1-a/disks/realm-left?project=realm-hosts" },
      { kind: "disk", name: "realm-gone", ref: "projects/realm-hosts/zones/us-central1-a/disks/realm-gone", of: "projects/realm-hosts/zones/us-central1-a/instances/realm-other",
        perHour: null, perMonth: 2, consoleUrl: "https://console.cloud.google.com/compute/disksDetail/zones/us-central1-a/disks/realm-gone?project=realm-hosts" },
    ]);
  });

  it("lists nothing before a project is chosen, and asks gcloud nothing", async () => {
    const g = fakeGcloud({});
    expect(await new GcpProvider(g.run, () => null).listMade()).toEqual([]);
    expect(g.calls).toEqual([]);
  });

  it("has a list price for every preset Add offers", () => {
    const gcp = new GcpProvider(fakeGcloud({}).run, () => "p");
    expect(GCP_DRIVER.presets.map((p) => [p.id, gcp.estimate({ ...DEFAULT_CLOUD_HOST_SPECS.gcp, ...p.options }).runningPerHour])).toEqual([
      ["small", 0.067], ["medium", 0.134], ["large", 0.268],
    ]);
    expect(gcp.estimate({ ...DEFAULT_CLOUD_HOST_SPECS.gcp, size: "e2-micro" }).runningPerHour).toBe(0.0084);
  });

  it("has a list price for every machine type Edit offers", () => {
    const gcp = new GcpProvider(fakeGcloud({}).run, () => "p");
    const types = GCP_DRIVER.options.find((o) => o.key === "size")!.choices!.map((c) => c.value);
    expect(types.map((size) => gcp.estimate({ ...DEFAULT_CLOUD_HOST_SPECS.gcp, size }).runningPerHour)).toEqual([0.0084, 0.0168, 0.067, 0.134, 0.268]);
  });

  it("prices the default shape at list price, spot cheaper, a stopped one by its disk", () => {
    const gcp = new GcpProvider(fakeGcloud({}).run, () => "p");
    expect(gcp.estimate(DEFAULT_CLOUD_HOST_SPECS.gcp)).toMatchObject({ runningPerHour: 0.134, pausedPerMonth: 10 });
    expect(gcp.estimate({ ...DEFAULT_CLOUD_HOST_SPECS.gcp, spot: true }).runningPerHour).toBe(0.08);
    expect(() => gcp.estimate({ ...DEFAULT_CLOUD_HOST_SPECS.gcp, size: "n2-standard-2" })).toThrow(/no list price/);
  });
});

describe("changing a VM's machine type", () => {
  const where = ["realm-h1", "--project=realm-hosts", "--zone=us-central1-a"];
  const small = { ...DEFAULT_CLOUD_HOST_SPECS.gcp, size: "e2-small" };
  /** `set-machine-type` refused as gcloud writes it to stderr, ids scrubbed. */
  const REFUSED = "ERROR: (gcloud.compute.instances.set-machine-type) Could not fetch resource:\n - Quota 'E2_CPUS' exceeded.  Limit: 8.0 in region us-central1.";

  it("stops a running VM, sets the new type and starts it again", async () => {
    const g = fakeGcloud({ "compute instances describe": RECORDED_VM, "compute instances": null });
    await new GcpProvider(g.run, () => "p").update(REF, small);
    expect(g.calls).toEqual([
      ["compute", "instances", "describe", ...where],
      ["compute", "instances", "stop", ...where],
      ["compute", "instances", "set-machine-type", ...where, "--machine-type=e2-small"],
      ["compute", "instances", "start", ...where],
    ]);
  });

  it("changes a stopped VM in place and leaves it stopped", async () => {
    const g = fakeGcloud({ "compute instances describe": { ...RECORDED_VM, status: "TERMINATED" }, "compute instances": null });
    await new GcpProvider(g.run, () => "p").update(REF, small);
    expect(g.calls.slice(1)).toEqual([["compute", "instances", "set-machine-type", ...where, "--machine-type=e2-small"]]);
  });

  it("passes Google's refusal on as it wrote it, with a VM that was running started again", async () => {
    const g = fakeGcloud({
      "compute instances describe": RECORDED_VM,
      "compute instances set-machine-type": new CtlError("CLOUD_PROVIDER_FAILED", REFUSED),
      "compute instances": null,
    });
    await expect(new GcpProvider(g.run, () => "p").update(REF, small)).rejects.toThrow(REFUSED);
    expect(g.calls.map((c) => c[2])).toEqual(["describe", "stop", "set-machine-type", "start"]);
  });

  it("passes Google's start error on as it wrote it when the start after a new type fails", async () => {
    const NO_ROOM = "ERROR: (gcloud.compute.instances.start) Could not fetch resource:\n - The zone 'projects/realm-hosts/zones/us-central1-a' does not have enough resources available to fulfill the request.  '(resource type:compute)'.";
    const g = fakeGcloud({
      "compute instances describe": RECORDED_VM,
      "compute instances start": new CtlError("CLOUD_PROVIDER_FAILED", NO_ROOM),
      "compute instances": null,
    });
    await expect(new GcpProvider(g.run, () => "p").update(REF, small)).rejects.toThrow(NO_ROOM);
    expect(g.calls.map((c) => c[2])).toEqual(["describe", "stop", "set-machine-type", "start"]);
  });

  it("reads the type and state a VM has now from describe", async () => {
    const g = fakeGcloud({ "compute instances describe": { ...RECORDED_VM, status: "TERMINATED" } });
    expect(await new GcpProvider(g.run, () => "p").sizeNow(REF)).toEqual({ size: "e2-standard-4", state: "paused" });
    expect(g.calls).toEqual([["compute", "instances", "describe", ...where]]);
  });

  it("asks Google nothing for a type Realm has no price for, and changes nothing for the type it has", async () => {
    const g = fakeGcloud({ "compute instances describe": RECORDED_VM, "compute instances": null });
    const gcp = new GcpProvider(g.run, () => "p");
    await expect(gcp.update(REF, { ...small, size: "n2-standard-2" })).rejects.toThrow(/not n2-standard-2/);
    expect(g.calls).toEqual([]);
    await gcp.update(REF, DEFAULT_CLOUD_HOST_SPECS.gcp);
    expect(g.calls.map((c) => c[2])).toEqual(["describe"]);
  });

  it("refuses a VM between states, before stopping anything", async () => {
    const g = fakeGcloud({ "compute instances describe": { ...RECORDED_VM, status: "STOPPING" }, "compute instances": null });
    await expect(new GcpProvider(g.run, () => "p").update(REF, small)).rejects.toThrow(/realm-h1 is stopping/);
    expect(g.calls.map((c) => c[2])).toEqual(["describe"]);
  });
});
