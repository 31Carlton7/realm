import { BlaxelSandboxOptionsSchema, CloudHostSpecSchema, blaxelNetworkWords, isRealmVariable, realmRuns, type CloudHostSpec, type CloudHostState, type ComputerEdit, type ComputerState, type ComputerStatus, type DriverMeta, type RemovedThing, type SetupState } from "@realm/contracts";
import type { CloudHostService } from "../cloud/hosts";
import { CtlError } from "../ctl/errors";
import type { CloudHostsStore, Computer } from "../store/cloud-hosts";
import { NotFoundError } from "../store/rows";
import { refuseUnlisted } from "./drivers";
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
    /** Writes stop-when-idle's minutes to realm serve on the computer, null for never. */
    idleStop: (hostId: string, minutes: number | null) => Promise<void>;
    /** Whether realm serve on the computer is running a turn or waiting on someone. */
    busy: (hostId: string) => Promise<boolean>;
    /** Refuses a computer on a disconnected account. */
    guard: (computer: Computer) => void;
    /** Closes the computer's SSH tunnel, once Stop has landed: nothing there answers it now. */
    closeTunnel?: (hostId: string) => void;
    clock?: () => number;
  }) {}

  /** With `ask` false the provider is asked nothing and `status` is null, so Remove's confirm opens on
   *  a machine whose provider does not answer, such as one whose CLI is signed out. */
  async state(id: string, ask = true): Promise<ComputerState> {
    const { computer: was, driver } = this.get(id);
    const made = driver.kind === "machine" && was.spec !== null;
    let status: ComputerStatus | null = null;
    if (made && was.providerRef === null) status = "not-found";
    else if (made && was.providerRef !== null && ask) {
      const state = await this.provider(was).state(was.providerRef);
      if (state !== null) this.d.store.observe(id, state, this.now());
      status = statusOf(state);
    }
    const computer = this.d.store.computer(id) ?? was;
    const price = made && computer.spec ? this.provider(computer).estimate(computer.spec) : null;
    return {
      id,
      name: computer.name,
      driver,
      account: computer.account,
      options: computer.spec ? optionsOf(computer.spec) : {},
      status,
      since: status === "running" ? this.d.store.runningSince(id) : status === "stopped" ? computer.lastStateAt : null,
      setup: this.d.setup(id),
      labels: this.labels(computer),
      price: price && { perHour: price.runningPerHour, perMonthStopped: price.pausedPerMonth, perHourBySize: this.sizePrices(computer, driver) },
      removes: removes(computer, driver, await this.d.secrets(id)),
      keeps: driver.kind === "attach"
        ? `${computer.name} and its files stay. So does Realm's line in its ~/.ssh/authorized_keys, the one ending in ${sshKeyComment(id)}.`
        : null,
    };
  }

  /** The minutes a computer stops itself after, null for never, for one whose driver stops it from
   *  inside. Undefined for the rest. */
  idleStop(id: string): number | null | undefined {
    const { computer, driver } = this.get(id);
    return driver.capabilities.idleStop === "host" && computer.spec ? ownIdleStop(computer.spec) : undefined;
  }

  /** Whether its provider says it is stopped now, kept on its row. False for a computer Realm did not
   *  make, and for a sandbox on standby, which wakes when it is called. */
  async stopped(id: string): Promise<boolean> {
    const { computer, driver } = this.get(id);
    if (driver.kind !== "machine" || computer.providerRef === null) return false;
    const provider = this.provider(computer);
    if (provider.pauseKind !== "stop") return false;
    const state = await provider.state(computer.providerRef);
    if (state !== null) this.d.store.observe(id, state, this.now());
    return statusOf(state) === "stopped";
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
    const now = computer.spec ? optionsOf(computer.spec) : {};
    const options = Object.entries(edit.options ?? {}).map(([key, value]): [string, unknown] => {
      const option = driver.options.find((o) => o.key === key);
      if (!option || option.mutable === "no" || !computer.spec || !(key in now)) {
        throw new CtlError("CLOUD_SPEC_FIXED", `${option?.label ?? key} can only be chosen when ${computer.name} is made`);
      }
      return [key, option.type === "size" && typeof value === "string" ? Number(value) : value];
    });
    refuseUnlisted(driver, now, Object.fromEntries(options));
    const restarting = options.flatMap(([key, value]) => {
      const option = driver.options.find((o) => o.key === key)!;
      return option.mutable === "restart" && differs(value, now[key]) ? [option] : [];
    });
    if (restarting[0]) await this.refuseMidTurn(computer, driver, restarting[0].label);
    // The computer stops itself, so its minutes go to Realm there, never to the provider. First, so a
    // computer that cannot hear them changes nothing.
    let was = computer.spec;
    const idle = options.find(([key]) => key === "idleStopMinutes");
    if (idle && was) {
      const minutes = this.idleMinutes(computer, driver, idle[1]);
      try {
        await this.d.idleStop(id, minutes);
      } catch {
        throw new CtlError("HOST_UNREACHABLE", `Realm on ${computer.name} did not answer, so when it stops itself is unchanged. Start it, then save again.`);
      }
      was = { ...was, idleStopMinutes: minutes, idleStopSet: true };
      this.d.store.setSpec(id, was);
    }
    // Then the provider, so a change it refuses leaves the name and labels as they were. A sandbox's
    // own options, and its labels, which it keeps on the provider too, go back into `spec.blaxel`.
    if (was) {
      const changes = options.filter(([key]) => key !== "idleStopMinutes");
      const own = changes.filter(([key]) => key in CloudHostSpecSchema.shape);
      const sandbox = changes.filter(([key]) => !(key in CloudHostSpecSchema.shape));
      const spec: CloudHostSpec = { ...was, ...Object.fromEntries(own) };
      if (spec.provider === "blaxel" && (sandbox.length > 0 || edit.labels !== undefined)) {
        spec.blaxel = {
          ...BlaxelSandboxOptionsSchema.parse(was.blaxel ?? {}), ...Object.fromEntries(sandbox), ...(edit.labels !== undefined && { labels: edit.labels }),
        } as CloudHostSpec["blaxel"];
      }
      if (JSON.stringify(spec) !== JSON.stringify(was)) await this.d.hosts.update(id, spec);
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

  /** A change that stops or restarts a running computer waits for no turn there, so none is cut off. A
   *  computer whose Realm cannot be asked could be running one, so it is refused too: one Realm stops
   *  can change once stopped, and a sandbox once its Realm answers again. A sandbox Blaxel says is on
   *  standby is asked too: Blaxel can say so for seconds after a request woke it. */
  private async refuseMidTurn(computer: Computer, driver: DriverMeta, what: string): Promise<void> {
    if (computer.providerRef === null || !realmRuns(this.d.setup(computer.id))) return;
    const p = this.provider(computer);
    const state = await p.state(computer.providerRef);
    if (state !== "running" && !(p.pauseKind === "standby" && state === "paused")) return;
    const change = `change its ${what.toLowerCase()}`;
    let busy: boolean;
    try {
      busy = await this.d.busy(computer.id);
    } catch {
      throw new CtlError("HOST_UNREACHABLE", `Realm on ${computer.name} did not answer, so it cannot tell whether a turn is running there. ${driver.capabilities.stop
        ? `Stop ${computer.name}, then ${change}.` : `Try again once it answers.`}`);
    }
    if (busy) throw new CtlError("HOST_BUSY", `A turn is running on ${computer.name}. Changing its ${what.toLowerCase()} ${driver.capabilities.stop ? "stops" : "restarts"} it, so save again once the turn ends.`);
  }

  /** What it would cost an hour at each size Edit offers, for the price line under a new choice. */
  private sizePrices(computer: Computer, driver: DriverMeta): Record<string, number> | undefined {
    const size = driver.options.find((o) => o.key === "size" && o.mutable !== "no");
    if (!size?.choices || !computer.spec) return undefined;
    const p = this.provider(computer);
    const prices: Record<string, number> = {};
    for (const c of size.choices) {
      try {
        prices[c.value] = p.estimate({ ...computer.spec, size: c.value }).runningPerHour;
      } catch {
        // A size the provider has no list price for shows no price.
      }
    }
    return prices;
  }

  /** Stop when idle's new minutes, null for never. Only where the computer stops itself, and only once
   *  this Mac's Realm runs on it: an older one has no watcher, and would take the value and never stop. */
  private idleMinutes(computer: Computer, driver: DriverMeta, value: unknown): number | null {
    if (driver.capabilities.idleStop !== "host" || this.d.setup(computer.id) !== "ready") {
      throw new CtlError("CLOUD_SPEC_FIXED", `${computer.name} can stop itself when idle once Realm on it is set up and up to date`);
    }
    const minutes = value === null || value === "" ? 0 : Number(value);
    if (!Number.isInteger(minutes) || minutes < 0) throw new CtlError("USAGE", `Stop when idle takes whole minutes, not ${String(value)}`);
    return minutes === 0 ? null : minutes;
  }

  /** A machine its provider already says is where it was asked to go is left alone. Every state goes
   *  through `observe`, so a row whose Remove did not finish stays `destroying` and still says so. */
  private async power(id: string, to: "start" | "stop"): Promise<ComputerState> {
    const { computer, driver } = this.get(id);
    if (driver.kind !== "machine" || !driver.capabilities.stop) throw new CtlError("CLOUD_SPEC_FIXED", `${driver.name} cannot ${to} ${computer.name}`);
    if (computer.providerRef === null) throw new CtlError("CLOUD_HOST_GONE", `${computer.name} was never made`);
    const p = this.provider(computer);
    const was = await p.state(computer.providerRef).catch(() => null);
    if (was !== null && statusOf(was) === (to === "start" ? "running" : "stopped")) {
      this.d.store.observe(id, was, this.now());
    } else {
      this.d.store.observe(id, to === "start" ? "starting" : "pausing", this.now());
      try {
        await (to === "start" ? p.start(computer.providerRef) : p.pause(computer.providerRef));
      } finally {
        this.d.store.observe(id, (await p.state(computer.providerRef).catch(() => null)) ?? "unknown", this.now());
      }
    }
    if (to === "stop") this.d.closeTunnel?.(id);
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

/** A computer's options as Edit reads them, by `DriverOption.key`: its spec's own fields, and a
 *  sandbox's Blaxel options beside them. A sandbox's labels are the row's, and Realm's own variable
 *  is not the person's to see or change. */
function optionsOf(spec: CloudHostSpec): Record<string, unknown> {
  const { provider: _, blaxel, idleStopSet: __, ...own } = spec;
  const options = { ...own, idleStopMinutes: ownIdleStop(spec) };
  if (spec.provider !== "blaxel") return options;
  const { labels: ___, envs, network, ...sandbox } = BlaxelSandboxOptionsSchema.parse(blaxel ?? {});
  return { ...options, ...sandbox, network: blaxelNetworkWords(network), envs: envs.filter((e) => !isRealmVariable(e.name)).map(({ name, secret }) => ({ name, secret })) };
}

/** Whether an edited value is not the one a computer has: a variable list by its JSON, a number or
 *  word by how it reads. */
function differs(value: unknown, now: unknown): boolean {
  return typeof value === "object" && value !== null ? JSON.stringify(value) !== JSON.stringify(now) : String(value) !== String(now);
}

/** Stop when idle's minutes, null for never. A computer made before 3.2 has 30 stored that nobody
 *  chose and nothing enforced, so it stays on until a person sets it in Edit. */
function ownIdleStop(spec: CloudHostSpec): number | null {
  return spec.idleStopSet ? spec.idleStopMinutes : null;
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
