import { DEFAULT_CLOUD_HOST_SPECS } from "@realm/contracts";
import { describe, expect, it } from "vitest";
import { CtlError } from "../ctl/errors";
import { gcpActiveAccount, gcpBillingAccounts, gcpProjects, GcpProvider, type Gcloud } from "./gcp";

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
  it("makes the default VM in the chosen project, on demand, with OS Login and the idle-stop minutes", async () => {
    const g = fakeGcloud({ ...signedIn, "compute instances create": [{ name: "realm-h1" }] });
    const gcp = new GcpProvider(g.run, () => "realm-hosts");
    expect(await gcp.connect()).toEqual({ provider: "gcp", label: "realm-hosts", regions: ["us-central1"] });
    expect(await gcp.create("realm-h1", DEFAULT_CLOUD_HOST_SPECS.gcp)).toEqual({ providerRef: REF, endpoint: null });
    expect(g.calls.at(-1)).toEqual([
      "compute", "instances", "create", "realm-h1", "--project=realm-hosts", "--zone=us-central1-a",
      "--machine-type=e2-standard-4", "--boot-disk-size=100GB", "--boot-disk-type=pd-balanced",
      "--image-family=debian-12", "--image-project=debian-cloud", "--labels=made-by=realm",
      "--metadata=enable-oslogin=TRUE,realm-idle-stop-minutes=30",
    ]);
  });

  it("asks for spot capacity only when the spec does, stopping rather than deleting on a reclaim", async () => {
    const g = fakeGcloud({ "compute instances create": null });
    await new GcpProvider(g.run, () => "p").create("realm-h2", { ...DEFAULT_CLOUD_HOST_SPECS.gcp, spot: true, idleStopMinutes: null });
    expect(g.calls[0]).toContain("--provisioning-model=SPOT");
    expect(g.calls[0]).toContain("--instance-termination-action=STOP");
    expect(g.calls[0]).toContain("--metadata=enable-oslogin=TRUE");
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

  it("prices the default shape at list price, spot cheaper, a stopped one by its disk", () => {
    const gcp = new GcpProvider(fakeGcloud({}).run, () => "p");
    expect(gcp.estimate(DEFAULT_CLOUD_HOST_SPECS.gcp)).toMatchObject({ runningPerHour: 0.134, pausedPerMonth: 10 });
    expect(gcp.estimate({ ...DEFAULT_CLOUD_HOST_SPECS.gcp, spot: true }).runningPerHour).toBe(0.08);
    expect(() => gcp.estimate({ ...DEFAULT_CLOUD_HOST_SPECS.gcp, size: "n2-standard-2" })).toThrow(/no list price/);
  });
});
