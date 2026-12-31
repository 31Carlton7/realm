import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { BlaxelSandboxOptionsSchema, DEFAULT_CLOUD_HOST_SPECS } from "@realm/contracts";
import { describe, expect, it } from "vitest";
import { FakeCloudProvider } from "../cloud/fake";
import { CloudHostService } from "../cloud/hosts";
import { CloudProviders } from "../cloud/provider";
import { CtlError } from "../ctl/errors";
import { openDatabase } from "../db/database";
import { CloudHostsStore } from "../store/cloud-hosts";
import { ComputerSetupStore } from "../store/computer-setup";
import { ATTACH_DRIVERS, cloudDrivers, EXISTING_DRIVER } from "./drivers";
import { ComputerEdits } from "./edit";

function setup(o: { held?: { key: boolean; token: boolean }; hidden?: boolean; unreachable?: boolean; turn?: boolean } = {}) {
  const db = openDatabase(join(tempDir("realm-edit-"), "realm.db"));
  const store = new CloudHostsStore(db);
  const setups = new ComputerSetupStore(db);
  const gcp = new FakeCloudProvider("gcp");
  const blaxel = new FakeCloudProvider("blaxel");
  const providers = new CloudProviders(cloudDrivers({ gcp, blaxel }));
  const hosts = new CloudHostService(store, providers, () => 1_000);
  const forgotten: string[] = [];
  const told: [string, number | null][] = [];
  const askedBusy: string[] = [];
  const tunnelsClosed: string[] = [];
  let clock = 5_000;
  const edits = new ComputerEdits({
    store, hosts,
    driver: (id) => providers.driver(id) ?? ATTACH_DRIVERS.find((d) => d.id === id),
    setup: (id) => setups.setup(id).state,
    secrets: async () => o.held ?? { key: false, token: false },
    forget: async (id) => { forgotten.push(id); },
    idleStop: async (id, minutes) => {
      if (o.unreachable) throw new Error("tunnel down");
      told.push([id, minutes]);
    },
    busy: async (id) => {
      askedBusy.push(id);
      if (o.unreachable) throw new Error("tunnel down");
      return o.turn ?? false;
    },
    guard: () => { if (o.hidden) throw new Error("disconnected"); },
    closeTunnel: (id) => { tunnelsClosed.push(id); },
    clock: () => clock,
  });
  return { store, setups, gcp, blaxel, hosts, edits, forgotten, told, askedBusy, tunnelsClosed, tick: (ms: number) => { clock += ms; } };
}

describe("ComputerEdits", () => {
  it("asks the provider afresh, and says how long it has run and what it costs an hour", async () => {
    const { hosts, gcp, edits, tick } = setup();
    const made = await hosts.add("gcp", null);
    tick(60_000);
    const state = await edits.state(made.id);
    expect(state).toMatchObject({
      name: made.name, status: "running", since: 1_000, setup: "not-set-up",
      options: { region: DEFAULT_CLOUD_HOST_SPECS.gcp.region, size: "e2-standard-4", diskGb: 100 },
      price: { perHour: 0.1, perMonthStopped: 10 },
    });
    expect(state.driver.id).toBe("gcp");
    expect(gcp.calls).toContain(`state ${made.providerRef}`);
  });

  it("reads a machine stopped behind Realm's back as stopped, from when Realm saw it", async () => {
    const { hosts, gcp, edits, tick } = setup();
    const made = await hosts.add("gcp", null);
    gcp.idle(made.providerRef!);
    tick(10_000);
    expect(await edits.state(made.id)).toMatchObject({ status: "stopped", since: 15_000 });
    tick(10_000);
    // Seen stopped again: still stopped since the first time.
    expect(await edits.state(made.id)).toMatchObject({ status: "stopped", since: 15_000 });
  });

  it("stops and starts a machine, and its uptime starts again", async () => {
    const { hosts, gcp, edits, tick } = setup();
    const made = await hosts.add("gcp", null);
    tick(1_000);
    expect(await edits.stop(made.id)).toMatchObject({ status: "stopped", since: 6_000 });
    expect(gcp.machines.get(made.providerRef!)!.state).toBe("paused");
    tick(1_000);
    expect(await edits.start(made.id)).toMatchObject({ status: "running", since: 7_000 });
    expect(gcp.calls.filter((c) => /^(start|pause) /.test(c))).toEqual([`pause ${made.providerRef}`, `start ${made.providerRef}`]);
  });

  it("leaves a machine its provider already says is stopped, or running, where it is, and closes its tunnel on Stop", async () => {
    const { hosts, gcp, edits, tunnelsClosed } = setup();
    const made = await hosts.add("gcp", null);
    expect(await edits.start(made.id)).toMatchObject({ status: "running" });
    expect(tunnelsClosed).toEqual([]);
    gcp.idle(made.providerRef!);
    expect(await edits.stop(made.id)).toMatchObject({ status: "stopped" });
    expect(gcp.calls.filter((c) => /^(start|pause) /.test(c))).toEqual([]);
    expect(tunnelsClosed).toEqual([made.id]);
  });

  it("stops a machine whose state could not be read first, rather than taking it for stopped", async () => {
    const { hosts, gcp, edits } = setup();
    const made = await hosts.add("gcp", null);
    const state = gcp.state.bind(gcp);
    let failed = false;
    gcp.state = async (ref) => {
      if (failed) return state(ref);
      failed = true;
      throw new CtlError("CLOUD_SIGNED_OUT", "Not signed in to Google Cloud.");
    };
    expect(await edits.stop(made.id)).toMatchObject({ status: "stopped" });
    expect(gcp.calls).toContain(`pause ${made.providerRef}`);
  });

  it("keeps a machine whose Remove did not finish marked so through Stop and Start", async () => {
    const { hosts, gcp, edits } = setup();
    const made = await hosts.add("gcp", null);
    gcp.trouble = { destroy: "fails" };
    await expect(hosts.remove(made.id)).rejects.toThrow(/may still be billing/);
    expect(await edits.stop(made.id)).toMatchObject({ status: "stopped" });
    expect(await edits.stop(made.id)).toMatchObject({ status: "stopped" });
    expect(await edits.start(made.id)).toMatchObject({ status: "running" });
    expect(hosts.list()).toMatchObject([{ id: made.id, lastState: "destroying", removeUnfinished: { consoleUrl: expect.stringContaining(made.providerRef!) } }]);
  });

  it("says a VM is stopped only when its provider says so, and never starts it to find out", async () => {
    const { hosts, gcp, blaxel, edits, store } = setup();
    const vm = await hosts.add("gcp", null);
    expect(await edits.stopped(vm.id)).toBe(false);
    gcp.idle(vm.providerRef!);
    expect(await edits.stopped(vm.id)).toBe(true);
    expect(store.get(vm.id)!.lastState).toBe("paused");
    expect(gcp.calls.some((c) => c.startsWith("start"))).toBe(false);
    // A sandbox on standby wakes when it is called, so it is never stopped in this sense.
    const sandbox = await hosts.add("blaxel", null);
    blaxel.idle(sandbox.providerRef!);
    expect(await edits.stopped(sandbox.id)).toBe(false);
  });

  it("refuses Stop where the driver cannot stop its computers", async () => {
    const { hosts, blaxel, edits } = setup();
    const made = await hosts.add("blaxel", null);
    await expect(edits.stop(made.id)).rejects.toThrow(/cannot stop/);
    expect(blaxel.calls.some((c) => c.startsWith("pause"))).toBe(false);
  });

  it("renames a VM and keeps its labels, without touching the instance", async () => {
    const { hosts, gcp, edits, store } = setup();
    const made = await hosts.add("gcp", null);
    const state = await edits.edit(made.id, { name: "build-box", labels: { team: "web" } });
    expect(state).toMatchObject({ name: "build-box", labels: { team: "web" } });
    expect(store.get(made.id)!.name).toBe("build-box");
    expect(gcp.calls.some((c) => c.startsWith("update"))).toBe(false);
  });

  it("refuses an option the driver fixes at create, before the provider is asked", async () => {
    const { hosts, gcp, edits, store } = setup();
    const made = await hosts.add("gcp", null);
    await expect(edits.edit(made.id, { name: "renamed", options: { region: "europe-west1" } })).rejects.toThrow(/Region can only be chosen when/);
    expect(gcp.calls.some((c) => c.startsWith("update"))).toBe(false);
    expect(store.get(made.id)!.name).toBe(made.name);
  });

  it("tells Realm on a set-up VM when to stop itself, keeps it on the row, and never asks the provider", async () => {
    const { hosts, setups, gcp, edits, store, told } = setup();
    const made = await hosts.add("gcp", null);
    setups.setState(made.id, "ready");
    expect(edits.idleStop(made.id)).toBe(30);
    expect((await edits.edit(made.id, { options: { idleStopMinutes: "60" } })).options.idleStopMinutes).toBe(60);
    expect(await edits.edit(made.id, { options: { idleStopMinutes: "0" } })).toMatchObject({ options: { idleStopMinutes: null } });
    expect(told).toEqual([[made.id, 60], [made.id, null]]);
    expect(store.get(made.id)!.spec.idleStopMinutes).toBeNull();
    expect(edits.idleStop(made.id)).toBeNull();
    expect(gcp.calls.some((c) => c.startsWith("update"))).toBe(false);
  });

  it("refuses idle stop until this Mac's Realm is set up on it, and where the computer does not stop itself", async () => {
    const { hosts, setups, edits, store, told } = setup();
    const made = await hosts.add("gcp", null);
    // An older Realm there has no watcher: it would take the minutes and never stop.
    for (const state of ["not-set-up", "failed", "needs-update", "rolled-back"] as const) {
      setups.setState(made.id, state);
      await expect(edits.edit(made.id, { options: { idleStopMinutes: 60 } })).rejects.toThrow(/once Realm on it is set up and up to date/);
    }
    setups.setState(made.id, "ready");
    await expect(edits.edit(made.id, { options: { idleStopMinutes: 2.5 } })).rejects.toThrow(/whole minutes/);
    const sandbox = await hosts.add("blaxel", null);
    setups.setState(sandbox.id, "ready");
    await expect(edits.edit(sandbox.id, { options: { idleStopMinutes: 60 } })).rejects.toThrow(/can only be chosen when/);
    expect(edits.idleStop(sandbox.id)).toBeUndefined();
    expect(told).toEqual([]);
    expect(store.get(made.id)!.spec.idleStopMinutes).toBe(30);
  });

  it("keeps a VM made before 3.2 on until a person sets idle stop in Edit", async () => {
    const { setups, edits, store, told } = setup();
    // As Realm 3.1 wrote it: 30 stored, never enforced, and nobody chose it.
    store.insert({ id: "old", spaceId: null, name: "realm-old", account: "fake-gcp",
      spec: { provider: "gcp", region: "us-central1", size: "e2-standard-4", diskGb: 100, idleStopMinutes: 30, spot: false } });
    for (const state of ["needs-update", "ready"] as const) {
      setups.setState("old", state);
      expect(edits.idleStop("old")).toBeNull();
      expect((await edits.state("old")).options.idleStopMinutes).toBeNull();
    }
    expect((await edits.edit("old", { options: { idleStopMinutes: 60 } })).options.idleStopMinutes).toBe(60);
    expect(told).toEqual([["old", 60]]);
    expect(edits.idleStop("old")).toBe(60);
  });

  it("stops a VM made in 3.2 after 30 idle minutes unless a person picks otherwise", async () => {
    const { hosts, edits } = setup();
    const made = await hosts.add("gcp", null);
    expect(edits.idleStop(made.id)).toBe(30);
    expect((await edits.state(made.id)).options).toMatchObject({ idleStopMinutes: 30 });
    expect((await edits.state(made.id)).options).not.toHaveProperty("idleStopSet");
  });

  it("changes nothing when Realm on the VM cannot be told", async () => {
    const { hosts, setups, edits, store } = setup({ unreachable: true });
    const made = await hosts.add("gcp", null);
    setups.setState(made.id, "ready");
    await expect(edits.edit(made.id, { name: "renamed", options: { idleStopMinutes: 60 } })).rejects.toThrow(/did not answer, so when it stops itself is unchanged/);
    expect(store.get(made.id)).toMatchObject({ name: made.name, spec: { idleStopMinutes: 30 } });
  });

  it("changes a running VM's machine type once Realm there says no turn is running, and prices each type", async () => {
    const { hosts, setups, gcp, edits, askedBusy } = setup();
    const made = await hosts.add("gcp", null);
    setups.setState(made.id, "ready");
    const state = await edits.edit(made.id, { options: { size: "e2-small" } });
    expect(askedBusy).toEqual([made.id]);
    expect(gcp.calls).toContain(`update ${made.providerRef}`);
    expect(state.options.size).toBe("e2-small");
    expect(Object.keys(state.price!.perHourBySize!)).toEqual(["e2-micro", "e2-small", "e2-standard-2", "e2-standard-4", "e2-standard-8"]);
  });

  it("refuses a new machine type while a turn runs there, or while Realm there cannot say, and changes nothing", async () => {
    for (const o of [{ turn: true }, { unreachable: true }]) {
      const { hosts, setups, gcp, edits, store } = setup(o);
      const made = await hosts.add("gcp", null);
      setups.setState(made.id, "ready");
      await expect(edits.edit(made.id, { name: "renamed", options: { size: "e2-small" } }))
        .rejects.toThrow(o.turn ? /A turn is running on realm-.*save again once the turn ends/ : /cannot tell whether a turn is running there. Stop realm-/);
      expect(gcp.calls.some((c) => c.startsWith("update") || c.startsWith("pause"))).toBe(false);
      expect(store.get(made.id)).toMatchObject({ name: made.name, spec: { size: "e2-standard-4" } });
    }
  });

  it("refuses a machine type the driver does not offer before asking the provider or Realm there anything", async () => {
    const { hosts, setups, gcp, edits, store, told, askedBusy } = setup();
    const made = await hosts.add("gcp", null);
    setups.setState(made.id, "ready");
    const asked = gcp.calls.length;
    const refused = edits.edit(made.id, { name: "renamed", options: { size: "n2-standard-2", idleStopMinutes: 60 } });
    await expect(refused).rejects.toBeInstanceOf(CtlError);
    await expect(refused).rejects.toMatchObject({ code: "CLOUD_SPEC_FIXED", message: expect.stringContaining("not n2-standard-2") });
    expect(gcp.calls.slice(asked)).toEqual([]);
    expect(told).toEqual([]);
    expect(askedBusy).toEqual([]);
    expect(store.get(made.id)).toMatchObject({ name: made.name, spec: { size: "e2-standard-4", idleStopMinutes: 30 } });
  });

  it("saves the other fields of a machine made with a type the driver no longer offers", async () => {
    const { hosts, setups, gcp, edits } = setup();
    const made = await hosts.add("gcp", null, { ...DEFAULT_CLOUD_HOST_SPECS.gcp, size: "n2-standard-2" });
    setups.setState(made.id, "ready");
    const state = await edits.edit(made.id, { name: "renamed", options: { size: "n2-standard-2", idleStopMinutes: 60 } });
    expect(state).toMatchObject({ name: "renamed", options: { size: "n2-standard-2", idleStopMinutes: 60 } });
    expect(gcp.calls.some((c) => c.startsWith("update"))).toBe(false);
  });

  it("changes a stopped VM's machine type, or one with no Realm on it, without asking Realm there", async () => {
    const { hosts, setups, gcp, edits, askedBusy } = setup({ turn: true });
    const stopped = await hosts.add("gcp", null);
    setups.setState(stopped.id, "ready");
    gcp.idle(stopped.providerRef!);
    expect((await edits.edit(stopped.id, { options: { size: "e2-small" } })).options.size).toBe("e2-small");
    const bare = await hosts.add("gcp", null);
    expect((await edits.edit(bare.id, { options: { size: "e2-micro" } })).options.size).toBe("e2-micro");
    expect(askedBusy).toEqual([]);
  });

  it("changes a sandbox's memory through its provider, and its labels with it", async () => {
    const { hosts, blaxel, edits } = setup();
    const made = await hosts.add("blaxel", null);
    const state = await edits.edit(made.id, { options: { size: "16384" }, labels: { team: "web" } });
    expect(state.options.size).toBe("16384");
    expect(blaxel.calls).toContain(`update ${made.providerRef}`);
    expect(blaxel.machines.get(made.providerRef!)!.spec.blaxel?.labels).toEqual({ team: "web" });
  });

  it("reads a sandbox's own options beside its spec's, with variables by name only and Realm's own left out", async () => {
    const { hosts, edits } = setup();
    const blaxel = { ...BlaxelSandboxOptionsSchema.parse({}), displayName: "Web", labels: { team: "web" }, maxAge: "7d",
      envs: [{ name: "TOKEN", value: "s3cret", secret: true }, { name: "SANDBOX_DISABLE_PROCESS_LOGGING", value: "true", secret: false }] };
    const made = await hosts.add("blaxel", null, { ...DEFAULT_CLOUD_HOST_SPECS.blaxel, blaxel });
    const { options } = await edits.state(made.id);
    expect(options).toMatchObject({ size: DEFAULT_CLOUD_HOST_SPECS.blaxel.size, displayName: "Web", maxAge: "7d", envs: [{ name: "TOKEN", secret: true }] });
    expect(options).not.toHaveProperty("labels");
    expect(JSON.stringify(options)).not.toMatch(/s3cret|SANDBOX_DISABLE_PROCESS_LOGGING/);
  });

  it("reads a sandbox's network as one fixed line, its proxy secrets by name and never by value, and refuses a change to it", async () => {
    const { hosts, edits, blaxel } = setup();
    const options = BlaxelSandboxOptionsSchema.parse({ network: { allowedDomains: ["*.example.com"],
      routing: [{ destinations: ["api.example.com"], secrets: [{ name: "key-one", value: "pr0xy-v4lue" }] }] } });
    const made = await hosts.add("blaxel", null, { ...DEFAULT_CLOUD_HOST_SPECS.blaxel, blaxel: options });
    const state = await edits.state(made.id);
    expect(state.options.network).toBe("allows *.example.com; to api.example.com with secrets key-one");
    expect(JSON.stringify(state)).not.toContain("pr0xy");
    await expect(edits.edit(made.id, { options: { network: "" } })).rejects.toThrow("Network can only be chosen when");
    await expect(edits.edit(made.id, { options: { displayName: "Other" } })).rejects.toThrow("Realm does not keep their values");
    expect(blaxel.calls.filter((c) => c.startsWith("update"))).toEqual([]);
  });

  it("reads no network for a sandbox made before Realm offered one", async () => {
    const { hosts, edits } = setup();
    const made = await hosts.add("blaxel", null);
    expect((await edits.state(made.id)).options.network).toBeNull();
  });

  it("puts a sandbox's name in Blaxel and expiry into its Blaxel options, and grows its volume, with no restart to ask about", async () => {
    const { hosts, setups, blaxel, edits, askedBusy } = setup({ turn: true });
    const made = await hosts.add("blaxel", null);
    setups.setState(made.id, "ready");
    const deleteAt = "2027-02-01T08:00:00.000Z";
    const state = await edits.edit(made.id, { options: { displayName: "Web", maxAge: "7d", deleteAt, diskGb: 80 } });
    expect(state.options).toMatchObject({ displayName: "Web", maxAge: "7d", deleteAt, diskGb: 80 });
    expect(hosts.get(made.id)!.spec.blaxel).toMatchObject({ displayName: "Web", maxAge: "7d", deleteAt });
    expect(hosts.get(made.id)!.spec).not.toHaveProperty("displayName");
    expect(blaxel.calls).toContain(`grow ${made.providerRef} 80`);
    expect(askedBusy).toEqual([]);
  });

  it("keeps the graces a sandbox was made with through an Edit", async () => {
    const { hosts, edits } = setup();
    const old = { ...BlaxelSandboxOptionsSchema.parse({}), standbyGraceSeconds: 12, terminationGraceSeconds: 45 };
    const made = await hosts.add("blaxel", null, { ...DEFAULT_CLOUD_HOST_SPECS.blaxel, blaxel: old });
    await edits.edit(made.id, { options: { size: "16384", displayName: "Web" } });
    expect(hosts.get(made.id)!.spec.blaxel).toMatchObject({ standbyGraceSeconds: 12, terminationGraceSeconds: 45 });
    await expect(edits.edit(made.id, { options: { standbyGraceSeconds: 30 } })).rejects.toThrow(/can only be chosen when/);
  });

  it("refuses a sandbox's memory or variables while a turn runs there, or while Realm there cannot say, and says it restarts", async () => {
    for (const o of [{ turn: true }, { unreachable: true }]) {
      const { hosts, setups, blaxel, edits, store } = setup(o);
      const made = await hosts.add("blaxel", null);
      setups.setState(made.id, "ready");
      for (const options of [{ size: "16384" }, { envs: [{ name: "NEW", value: "v", secret: false }] }]) {
        const refused = edits.edit(made.id, { options });
        await expect(refused).rejects.toMatchObject(o.turn
          ? { code: "HOST_BUSY", message: expect.stringMatching(/A turn is running on realm-.*restarts it, so save again once the turn ends/) }
          : { code: "HOST_UNREACHABLE", message: expect.stringMatching(/cannot tell whether a turn is running there\. Try again once it answers\.$/) });
      }
      expect(blaxel.calls.some((c) => c.startsWith("update"))).toBe(false);
      expect(store.get(made.id)!.spec).toMatchObject({ size: DEFAULT_CLOUD_HOST_SPECS.blaxel.size });
    }
  });

  it("asks Realm there before restarting a sandbox Blaxel says is on standby, and an unchanged variable list asks nothing", async () => {
    const { hosts, setups, blaxel, edits, askedBusy } = setup({ turn: true });
    const made = await hosts.add("blaxel", null, { ...DEFAULT_CLOUD_HOST_SPECS.blaxel, blaxel: { ...BlaxelSandboxOptionsSchema.parse({}), envs: [{ name: "TOKEN", value: "s3cret", secret: true }] } });
    setups.setState(made.id, "ready");
    await edits.edit(made.id, { options: { envs: [{ name: "TOKEN", secret: true }], displayName: "Web" } });
    expect(askedBusy).toEqual([]);
    // Blaxel can still say standby seconds after a request woke the sandbox, so a turn may be running.
    blaxel.idle(made.providerRef!);
    const updates = blaxel.calls.filter((c) => c.startsWith("update")).length;
    await expect(edits.edit(made.id, { options: { size: "16384" } })).rejects.toMatchObject({ code: "HOST_BUSY" });
    expect(askedBusy).toEqual([made.id]);
    expect(blaxel.calls.filter((c) => c.startsWith("update"))).toHaveLength(updates);
  });

  it("restarts a sandbox on standby once Realm there says no turn is running", async () => {
    const { hosts, setups, blaxel, edits, askedBusy } = setup();
    const made = await hosts.add("blaxel", null);
    setups.setState(made.id, "ready");
    blaxel.idle(made.providerRef!);
    expect((await edits.edit(made.id, { options: { size: "16384" } })).options.size).toBe("16384");
    expect(askedBusy).toEqual([made.id]);
  });

  it("changes a sandbox's external id and record retention from Edit, and refuses its create-only options", async () => {
    const { hosts, blaxel, edits } = setup();
    const made = await hosts.add("blaxel", null, { ...DEFAULT_CLOUD_HOST_SPECS.blaxel, blaxel: BlaxelSandboxOptionsSchema.parse({ kernel: ["iptables"], diskPercent: 50 }) });
    const state = await edits.edit(made.id, { options: { externalId: "run-7", terminatedRetention: "1d" } });
    expect(state.options).toMatchObject({ externalId: "run-7", terminatedRetention: "1d", kernel: ["iptables"], diskPercent: 50 });
    expect(blaxel.machines.get(made.providerRef!)!.spec.blaxel).toMatchObject({ externalId: "run-7", terminatedRetention: "1d", kernel: ["iptables"], diskPercent: 50 });
    for (const options of [{ kernel: [] }, { diskPercent: 60 }, { volumeTemplate: "tools:1" }, { scratchGb: 10 }, { scratchPath: "/tmp/x" }]) {
      await expect(edits.edit(made.id, { options })).rejects.toThrow(/can only be chosen when/);
    }
  });

  it("offers a VM's Edit exactly the options it had before sandboxes gained theirs", async () => {
    const { hosts, edits } = setup();
    const made = await hosts.add("gcp", null);
    expect(Object.keys((await edits.state(made.id)).options).sort()).toEqual(["diskGb", "idleStopMinutes", "region", "size", "spot"]);
  });

  it("refuses a rename where the driver cannot rename", async () => {
    const { hosts, edits } = setup();
    const made = await hosts.add("blaxel", null);
    await expect(edits.edit(made.id, { name: "other" })).rejects.toThrow(/cannot rename/);
  });

  it("lists exactly what Remove deletes, and deletes it", async () => {
    const { hosts, gcp, edits, forgotten, store } = setup({ held: { key: true, token: true } });
    const made = await hosts.add("gcp", null);
    expect((await edits.state(made.id)).removes).toEqual([
      { what: "machine", label: `The machine ${made.name}`, detail: "e2-standard-4" },
      { what: "disk", label: "Its disk, and every file on it", detail: "100 GB" },
      { what: "key", label: "Realm's key for it, in your Keychain", detail: null },
      { what: "token", label: "Its access token, in your Keychain", detail: null },
    ]);
    await edits.remove(made.id);
    expect(gcp.machines.size).toBe(0);
    expect(store.computer(made.id)).toBeNull();
    expect(forgotten).toEqual([made.id]);
  });

  it("lists what Remove deletes without asking the provider, for a machine whose provider does not answer", async () => {
    const { hosts, gcp, edits } = setup({ held: { key: true, token: false } });
    const made = await hosts.add("gcp", null);
    gcp.state = async () => { throw new CtlError("CLOUD_SIGNED_OUT", "Not signed in to Google Cloud. Run gcloud auth login."); };
    await expect(edits.state(made.id)).rejects.toThrow("Not signed in to Google Cloud");
    expect(await edits.state(made.id, false)).toMatchObject({
      name: made.name, status: null,
      removes: [{ what: "machine" }, { what: "disk" }, { what: "key" }],
    });
  });

  it("leaves a computer the person has alone on Remove, and says what stays", async () => {
    const { store, edits, forgotten } = setup({ held: { key: true, token: false } });
    store.insertAttached({ id: "h1", spaceId: null, name: "homelab", driver: EXISTING_DRIVER.id, ssh: { host: "192.0.2.4", port: 22, user: "dev" }, hostKeyFp: [] });
    const state = await edits.state("h1");
    expect(state).toMatchObject({ name: "homelab", status: null, price: null, options: {}, removes: [{ what: "key" }] });
    expect(state.keeps).toMatch(/homelab and its files stay.*realm-h1/);
    await edits.remove("h1");
    expect(store.computer("h1")).toBeNull();
    expect(forgotten).toEqual(["h1"]);
  });

  it("says when Realm on it is out of date or an update rolled back", async () => {
    const { store, setups, edits } = setup();
    store.insertAttached({ id: "h1", spaceId: null, name: "homelab", driver: EXISTING_DRIVER.id, ssh: { host: "192.0.2.4", port: 22, user: "dev" }, hostKeyFp: [] });
    setups.setState("h1", "needs-update");
    expect((await edits.state("h1")).setup).toBe("needs-update");
    setups.setState("h1", "rolled-back");
    expect((await edits.state("h1")).setup).toBe("rolled-back");
  });

  it("refuses a computer on a disconnected account", async () => {
    const { hosts, edits } = setup({ hidden: true });
    const made = await hosts.add("gcp", null);
    await expect(edits.state(made.id)).rejects.toThrow(/disconnected/);
  });
});
