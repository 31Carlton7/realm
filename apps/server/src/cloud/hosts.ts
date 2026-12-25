import { DEFAULT_CLOUD_HOST_SPECS, BlaxelSandboxOptionsSchema, newId, type CloudHost, type CloudHostSpec } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import { NotFoundError } from "../store/rows";
import type { CloudHostsStore, HostReach } from "../store/cloud-hosts";
import type { CloudProviders } from "./provider";

/**
 * Adding and removing cloud machines, each only because the user asked. Nothing in Realm calls
 * `remove` on its own — not a deleted space, not an idle host, not a failed create — because a
 * machine Realm deletes unasked may be holding work nobody brought back.
 */
export class CloudHostService {
  constructor(private store: CloudHostsStore, readonly providers: CloudProviders, private clock: () => number = Date.now) {}

  list(): CloudHost[] { return this.store.list(); }

  get(id: string): CloudHost | null { return this.store.get(id); }

  reach(id: string): HostReach | null { return this.store.reach(id); }

  account(id: string): string | null { return this.store.account(id); }

  claimUnowned(provider: string, account: string): void { this.store.claimUnowned(provider, account); }

  countOn(accountId: string): number { return this.store.countOn(accountId); }

  /** Makes a machine of `spec`, or of the default shape, as `account`: who the CLI is signed in as, or
   *  the stored account `accountId`. The row is written first, so a create that fails or never returns
   *  still leaves a record of what may be billing. */
  async add(
    provider: string, spaceId: string | null, spec: CloudHostSpec | undefined = defaultSpec(provider),
    account: string | null = null, accountId: string | null = null,
  ): Promise<CloudHost> {
    if (!spec) throw new CtlError("CLOUD_SPEC_MISMATCH", `Pick a shape for a ${provider} machine`);
    if (spec.provider !== provider) throw new CtlError("CLOUD_SPEC_MISMATCH", `A ${spec.provider} shape cannot make a ${provider} machine`);
    const p = this.providers.get(provider, accountId);
    await p.connect();
    const id = newId();
    // Compute Engine and Blaxel names are lowercase letters, digits and hyphens, starting with a letter.
    const name = `realm-${id.slice(-10).toLowerCase()}`;
    this.store.insert({ id, spaceId, name, spec: withoutEnvValues(spec), account, accountId });
    this.store.setState(id, "creating", this.clock());
    try {
      const made = await p.create(name, spec);
      this.store.setCreated(id, made.providerRef, made.endpoint, null);
      this.store.setState(id, "running", this.clock());
    } catch (e) {
      this.store.setState(id, "failed", this.clock());
      throw e;
    }
    return this.store.get(id)!;
  }

  /** Changes a made Blaxel sandbox's memory, display name, labels and expiry. Everything else about
   *  it is fixed at create, and a change to any of that is refused before Blaxel is asked. */
  async update(id: string, spec: CloudHostSpec): Promise<CloudHost> {
    const host = this.store.get(id);
    if (!host) throw new NotFoundError("cloud host", id);
    const p = this.providers.get(host.provider, host.accountId);
    if (!p.update || host.provider !== "blaxel") throw new CtlError("CLOUD_SPEC_FIXED", `A ${host.provider} machine cannot be changed after it is made`);
    if (host.providerRef === null) throw new CtlError("CLOUD_HOST_GONE", `${host.name} was never made`);
    if (spec.provider !== "blaxel") throw new CtlError("CLOUD_SPEC_MISMATCH", `A ${spec.provider} shape cannot change a blaxel sandbox`);
    const was = BlaxelSandboxOptionsSchema.parse(host.spec.blaxel ?? {});
    const next = BlaxelSandboxOptionsSchema.parse(spec.blaxel ?? {});
    const unchanged = { region: spec.region === host.spec.region, volume: spec.diskGb === host.spec.diskGb, image: next.image === was.image,
      ports: sameJson(next.ports, was.ports), variables: sameJson(next.envs.map((e) => e.name), was.envs.map((e) => e.name)),
      "standby grace": next.standbyGraceSeconds === was.standbyGraceSeconds };
    const changed = Object.entries(unchanged).filter(([, same]) => !same).map(([what]) => what);
    if (changed.length > 0) throw new CtlError("CLOUD_SPEC_FIXED", `A sandbox's ${changed.join(", ")} can only be chosen when it is made`);
    const kept: CloudHostSpec = { ...spec, blaxel: { ...next, envs: was.envs } };
    await p.update(host.providerRef, kept);
    this.store.setSpec(id, kept);
    return this.store.get(id)!;
  }

  /** Whether the machine itself answers, for the Restarting state after a sandbox's memory changes. A
   *  provider whose control plane is the whole story says yes. */
  async answers(id: string): Promise<boolean> {
    const host = this.store.get(id);
    if (!host) throw new NotFoundError("cloud host", id);
    if (host.providerRef === null) throw new CtlError("CLOUD_HOST_GONE", `${host.name} was never made`);
    const p = this.providers.get(host.provider, host.accountId);
    return p.answers ? p.answers(host.providerRef) : true;
  }

  /** Deletes the machine and its disk. The row goes only once the provider says the machine is gone. */
  async remove(id: string): Promise<void> {
    const host = this.store.get(id);
    if (!host) throw new NotFoundError("cloud host", id);
    if (host.providerRef === null) {
      this.store.delete(id);
      return;
    }
    const p = this.providers.get(host.provider, host.accountId);
    this.store.setState(id, "destroying", this.clock());
    try {
      await p.destroy(host.providerRef);
    } catch (e) {
      this.store.setState(id, "unknown", this.clock());
      throw e;
    }
    if (await p.state(host.providerRef) !== null) {
      this.store.setState(id, "unknown", this.clock());
      throw new CtlError("CLOUD_HOST_STILL_THERE", `${host.name} is still on ${host.provider} after the delete`);
    }
    this.store.delete(id);
  }
}

/** A spec as Realm keeps it: variable values go to the provider at create and are not written down. */
function withoutEnvValues(spec: CloudHostSpec): CloudHostSpec {
  return spec.blaxel ? { ...spec, blaxel: { ...spec.blaxel, envs: spec.blaxel.envs.map(({ name, secret }) => ({ name, secret })) } } : spec;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function defaultSpec(provider: string): CloudHostSpec | undefined {
  const defaults: Record<string, CloudHostSpec> = DEFAULT_CLOUD_HOST_SPECS;
  return defaults[provider];
}
