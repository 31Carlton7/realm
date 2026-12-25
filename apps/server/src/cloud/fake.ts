import type { CloudAccount, CloudEstimate, CloudHostEndpoint, CloudHostSpec, CloudHostState, CloudPauseKind, CloudProviderId } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import type { CloudProvider, CreatedHost } from "./provider";

type FakeMachine = { name: string; spec: CloudHostSpec; state: CloudHostState; endpoint: CloudHostEndpoint };

/**
 * A provider that makes nothing and bills nothing: machines are entries in a map. It takes the id of
 * the provider it stands in for and behaves the way that one does — a `blaxel` fake is on standby by
 * itself and is reached by a preview URL; a `gcp` or `aws` one stops and starts and is reached over
 * the tailnet. `calls` is every request it was asked, in order, for a test to read back.
 */
export class FakeCloudProvider implements CloudProvider {
  readonly pauseKind: CloudPauseKind;
  readonly machines = new Map<string, FakeMachine>();
  readonly calls: string[] = [];
  private next = 1;

  constructor(
    readonly id: string,
    private opts: { signedIn?: boolean; rates?: { runningPerHour: number; diskPerGbMonth: number } } = {},
  ) {
    this.pauseKind = id === "blaxel" ? "standby" : "stop";
  }

  async connect(): Promise<CloudAccount> {
    this.calls.push("connect");
    if (this.opts.signedIn === false) throw new CtlError("CLOUD_SIGNED_OUT", `not signed in to ${this.id}`);
    return { provider: this.id as CloudProviderId, label: `fake-${this.id}`, regions: ["fake-region-1"] };
  }

  async create(name: string, spec: CloudHostSpec): Promise<CreatedHost> {
    this.calls.push(`create ${name}`);
    const ref = `${this.id}-${this.next++}`;
    const endpoint: CloudHostEndpoint = this.pauseKind === "standby"
      ? { kind: "preview", url: `https://${ref}.preview.fake.invalid` }
      : { kind: "tailnet", hostname: `${name}.fake.ts.net`, port: 443 };
    this.machines.set(ref, { name, spec, state: "running", endpoint });
    return { providerRef: ref, endpoint: this.pauseKind === "standby" ? endpoint : null };
  }

  async update(ref: string, spec: CloudHostSpec): Promise<void> {
    this.calls.push(`update ${ref}`);
    this.machine(ref).spec = spec;
  }

  async start(ref: string): Promise<void> {
    this.calls.push(`start ${ref}`);
    if (this.pauseKind === "stop") this.machine(ref).state = "running";
  }

  async pause(ref: string): Promise<void> {
    this.calls.push(`pause ${ref}`);
    if (this.pauseKind === "stop") this.machine(ref).state = "paused";
  }

  async destroy(ref: string): Promise<void> {
    this.calls.push(`destroy ${ref}`);
    this.machine(ref);
    this.machines.delete(ref);
  }

  async state(ref: string): Promise<CloudHostState | null> {
    this.calls.push(`state ${ref}`);
    return this.machines.get(ref)?.state ?? null;
  }

  async endpoint(ref: string): Promise<CloudHostEndpoint | null> {
    this.calls.push(`endpoint ${ref}`);
    return this.machines.get(ref)?.endpoint ?? null;
  }

  estimate(spec: CloudHostSpec): CloudEstimate {
    const rates = this.opts.rates ?? { runningPerHour: 0.1, diskPerGbMonth: 0.1 };
    return { runningPerHour: rates.runningPerHour, pausedPerMonth: rates.diskPerGbMonth * spec.diskGb, source: "fake" };
  }

  /** What the provider would do on its own: Blaxel's standby when traffic stops, or a VM's idle stop. */
  idle(ref: string): void {
    this.machine(ref).state = "paused";
  }

  /** A request reached it: a standby sandbox wakes. */
  touch(ref: string): void {
    const m = this.machine(ref);
    if (this.pauseKind === "standby") m.state = "running";
  }

  private machine(ref: string): FakeMachine {
    const m = this.machines.get(ref);
    if (!m) throw new CtlError("CLOUD_HOST_GONE", `${this.id} has no machine ${ref}`);
    return m;
  }
}
