import { BlaxelSandboxOptionsSchema, type CloudHostState, type ComputerEdit, type ComputerState, type ComputerStatus, type DriverMeta, type RemovedThing, type SetupState } from "@realm/contracts";
import type { CloudHostService } from "../cloud/hosts";
import { CtlError } from "../ctl/errors";
import type { CloudHostsStore, Computer } from "../store/cloud-hosts";
import { NotFoundError } from "../store/rows";
import { sshKeyComment } from "./ssh-keys";

/** DevPod's four, from what a provider says about a machine. A machine between two states is busy. */
export function statusOf(state: CloudHostState | null): ComputerStatus {
  if (state === null) return "not-found";
  if (state === "running") return "running";
  if (state === "paused") return "stopped";
  return "busy";
}

/**
 * What the Edit window reads and changes on a computer (SPEC.md section 1, "Edit computer"): its state
 * asked afresh, Start and Stop, a new name, labels, and the options its driver lets change. Each change
 * is checked against the driver's own say first, so a field Edit draws read-only is refused here too.
 */
export class ComputerEdits {
  constructor(private d: {
    store: CloudHostsStore;
    hosts: CloudHostService;
    /** The driver a row was added with, attach drivers included. */
    driver: (id: string) => DriverMeta | undefined;
    setup: (hostId: string) => SetupState;
    /** Whether Realm holds an SSH key and an access token for it. */
    secrets: (hostId: string) => Promise<{ key: boolean; token: boolean }>;
    /** Deletes Realm's key, token and pinned host keys for a computer that is gone. */
    forget: (hostId: string) => Promise<void>;
    /** Refuses a computer on a disconnected account. */
    guard: (computer: Computer) => void;
    clock?: () => number;
  }) {}

  async state(id: string): Promise<ComputerState> {
    const { computer: was, driver } = this.get(id);
    const made = driver.kind === "machine" && was.spec !== null;
    let status: ComputerStatus | null = null;
    if (made && was.providerRef === null) status = "not-found";
    else if (made && was.providerRef !== null) {
      const state = await this.provider(was).state(was.providerRef);
      if (state !== null) this.d.store.observe(id, state, this.now());
      status = statusOf(state);
    }
    const computer = this.d.store.computer(id) ?? was;
    const price = made && computer.spec ? this.provider(computer).estimate(computer.spec) : null;
    const { provider: _, blaxel: __, ...options } = computer.spec ?? { provider: "", blaxel: undefined };
    return {
      id,
      name: computer.name,
      driver,
      account: computer.account,
      options,
      status,
      since: status === "running" ? this.d.store.runningSince(id) : status === "stopped" ? computer.lastStateAt : null,
      setup: this.d.setup(id),
      labels: this.labels(computer),
      price: price && { perHour: price.runningPerHour, perMonthStopped: price.pausedPerMonth },
      removes: removes(computer, driver, await this.d.secrets(id)),
      keeps: driver.kind === "attach"
        ? `${computer.name} and its files stay. So does Realm's line in its ~/.ssh/authorized_keys, the one ending in ${sshKeyComment(id)}.`
        : null,
    };
  }

  start(id: string): Promise<ComputerState> {
    return this.power(id, "start");
  }

  stop(id: string): Promise<ComputerState> {
    return this.power(id, "stop");
  }

  async edit(id: string, edit: ComputerEdit): Promise<ComputerState> {
    const { computer, driver } = this.get(id);
    if (edit.name !== undefined && edit.name !== computer.name && !driver.capabilities.rename) {
      throw new CtlError("CLOUD_SPEC_FIXED", `${driver.name} cannot rename ${computer.name}`);
    }
    if (edit.labels !== undefined && !driver.options.some((o) => o.type === "labels" && o.mutable !== "no")) {
      throw new CtlError("CLOUD_SPEC_FIXED", `${driver.name} keeps no labels on ${computer.name}`);
    }
    const options = Object.entries(edit.options ?? {});
    for (const [key] of options) {
      const option = driver.options.find((o) => o.key === key);
      if (!option || option.mutable === "no" || !computer.spec || !(key in computer.spec)) {
        throw new CtlError("CLOUD_SPEC_FIXED", `${option?.label ?? key} can only be chosen when ${computer.name} is made`);
      }
    }
    // The provider first, so a change it refuses leaves the name and labels as they were. A sandbox
    // keeps its labels on the provider too, so they go with the change.
    if (computer.spec) {
      const spec = { ...computer.spec, ...Object.fromEntries(options) };
      if (edit.labels !== undefined && spec.provider === "blaxel") spec.blaxel = { ...BlaxelSandboxOptionsSchema.parse(spec.blaxel ?? {}), labels: edit.labels };
      if (JSON.stringify(spec) !== JSON.stringify(computer.spec)) await this.d.hosts.update(id, spec);
    }
    if (edit.name !== undefined) this.d.store.rename(id, edit.name);
    if (edit.labels !== undefined) this.d.store.setLabels(id, edit.labels);
    return this.state(id);
  }

  /** Deletes what `state().removes` lists. A machine goes only once its provider says it is gone. */
  async remove(id: string): Promise<void> {
    const { driver } = this.get(id);
    if (driver.kind === "machine") await this.d.hosts.remove(id);
    else this.d.store.delete(id);
    await this.d.forget(id);
  }

  private async power(id: string, to: "start" | "stop"): Promise<ComputerState> {
    const { computer, driver } = this.get(id);
    if (driver.kind !== "machine" || !driver.capabilities.stop) throw new CtlError("CLOUD_SPEC_FIXED", `${driver.name} cannot ${to} ${computer.name}`);
    if (computer.providerRef === null) throw new CtlError("CLOUD_HOST_GONE", `${computer.name} was never made`);
    const p = this.provider(computer);
    this.d.store.setState(id, to === "start" ? "starting" : "pausing", this.now());
    try {
      await (to === "start" ? p.start(computer.providerRef) : p.pause(computer.providerRef));
    } finally {
      this.d.store.setState(id, (await p.state(computer.providerRef).catch(() => null)) ?? "unknown", this.now());
    }
    return this.state(id);
  }

  private get(id: string): { computer: Computer; driver: DriverMeta } {
    const computer = this.d.store.computer(id);
    if (!computer) throw new NotFoundError("computer", id);
    this.d.guard(computer);
    const driver = this.d.driver(computer.driver);
    if (!driver) throw new CtlError("NEEDS_NEWER_REALM", `${computer.name} was added by a newer Realm (${computer.driver})`);
    return { computer, driver };
  }

  private provider(computer: Computer) {
    return this.d.hosts.providers.get(computer.driver, computer.accountId);
  }

  /** Realm's own labels, or a sandbox's from before Realm kept any. */
  private labels(computer: Computer) {
    const own = this.d.store.labels(computer.id);
    return Object.keys(own).length > 0 ? own : computer.spec?.blaxel?.labels ?? {};
  }

  private now(): number {
    return (this.d.clock ?? Date.now)();
  }
}

/** Exactly what removing it deletes: the machine and its disk where Realm made one, and Realm's key
 *  and token for it where it holds them. */
function removes(computer: Computer, driver: DriverMeta, held: { key: boolean; token: boolean }): RemovedThing[] {
  const out: RemovedThing[] = [];
  if (driver.kind === "machine" && computer.providerRef !== null && computer.spec) {
    out.push({ what: "machine", label: `The machine ${computer.name}`, detail: computer.spec.size });
    const disk = driver.options.find((o) => o.key === "diskGb");
    if (disk) out.push({ what: "disk", label: `Its ${disk.label.toLowerCase()}, and every file on it`, detail: `${computer.spec.diskGb} GB` });
  }
  if (held.key) out.push({ what: "key", label: "Realm's key for it, in your Keychain", detail: null });
  if (held.token) out.push({ what: "token", label: "Its access token, in your Keychain", detail: null });
  return out;
}
