import {
  BLAXEL_LOGGING_VARIABLE, BLAXEL_REALM_PREVIEW, BLAXEL_RESERVED_PORTS, DEFAULT_CLOUD_HOST_SPECS, BlaxelSandboxOptionsSchema, isRealmVariable, newId,
  type CloudPreview, type CloudPreviewInput,
  type CloudHost, type CloudHostSpec, type CloudHostState,
} from "@realm/contracts";
import { refuseUnlisted } from "../computers/drivers";
import { CtlError } from "../ctl/errors";
import { NotFoundError } from "../store/rows";
import type { CloudHostsStore, HostReach } from "../store/cloud-hosts";
import { BLAXEL_REALM_PORT, refuseOverProxySecrets, variablesChanged } from "./blaxel";
import type { CloudProvider, CloudProviders, FoundHost } from "./provider";

/** Setting Realm up on a machine: `key` makes the computer's own key and answers its public line, for
 *  one Realm logs in to over SSH, and `made` starts setup once the provider has made the machine. */
export type BringUp = { key(hostId: string): Promise<string>; made(hostId: string): void };

/**
 * Adding and removing cloud machines, each only because the user asked. Nothing in Realm calls
 * `remove` on its own — not a deleted space, not an idle host, not a failed create — because a
 * machine Realm deletes unasked may be holding work nobody brought back.
 */
export class CloudHostService {
  /** Removes running in this process: a row in `destroying` that is not here is one whose Remove
   *  stopped short, so its machine may still be billing. */
  private removing = new Set<string>();

  constructor(
    private store: CloudHostsStore, readonly providers: CloudProviders, private clock: () => number = Date.now,
    private removeWaitMs = REMOVE_WAIT_MS, private bringUp: BringUp | null = null,
  ) {}

  list(): CloudHost[] {
    return this.store.list().map((h) => ({ ...h, removeUnfinished: this.removeUnfinished(h) }));
  }

  get(id: string): CloudHost | null { return this.store.get(id); }

  reach(id: string): HostReach | null { return this.store.reach(id); }

  account(id: string): string | null { return this.store.account(id); }

  claimUnowned(provider: string, account: string): void { this.store.claimUnowned(provider, account); }

  countOn(accountId: string): number { return this.store.countOn(accountId); }

  /** The row made as the provider's `ref`, unless it is being removed. */
  rowOf(ref: string): CloudHost | null {
    return this.store.list().find((h) => h.providerRef === ref && h.lastState !== "destroying") ?? null;
  }

  /** Makes a machine of `spec`, or of the default shape, as `account`: who the CLI is signed in as, or
   *  the stored account `accountId`. The row is written first, so a create that fails or never returns
   *  still leaves a record of what may be billing. */
  async add(
    provider: string, spaceId: string | null, spec: CloudHostSpec | undefined = defaultSpec(provider),
    account: string | null = null, accountId: string | null = null,
  ): Promise<CloudHost> {
    if (!spec) throw new CtlError("CLOUD_SPEC_MISMATCH", `Pick a shape for a ${provider} machine`);
    if (spec.provider !== provider) throw new CtlError("CLOUD_SPEC_MISMATCH", `A ${spec.provider} shape cannot make a ${provider} machine`);
    // Written out whole, so the row says what the sandbox was made with even after the defaults change.
    if (provider === "blaxel") spec = { ...spec, blaxel: BlaxelSandboxOptionsSchema.parse(spec.blaxel ?? {}) };
    const p = this.providers.get(provider, accountId);
    await p.connect();
    const id = newId();
    // Compute Engine and Blaxel names are lowercase letters, digits and hyphens, starting with a letter.
    const name = `realm-${id.slice(-10).toLowerCase()}`;
    this.store.insert({ id, spaceId, name, spec: { ...withoutEnvValues(spec), idleStopSet: true }, account, accountId });
    this.store.setState(id, "creating", this.clock());
    // A machine set up through the provider's own exec API (a Blaxel sandbox) needs no key.
    const bringUp = p.target || p.exec ? this.bringUp : null;
    try {
      const access = bringUp && p.target ? { sshPublicKey: await bringUp.key(id) } : undefined;
      const made = await p.create(name, spec, access);
      this.store.setCreated(id, made.providerRef, made.endpoint, null);
      if (made.region) this.store.setRegion(id, made.region);
      this.store.setState(id, "running", this.clock());
    } catch (e) {
      // A create can fail after the provider has made the machine, so ask for it by name before
      // saying it was never made. A provider that cannot be asked, or does not answer, leaves that open.
      const found = p.findByName ? await p.findByName(name).catch(() => undefined) : undefined;
      if (!found) {
        if (found === null) this.store.setNeverMade(id);
        this.store.setState(id, "failed", this.clock());
        throw e;
      }
      this.store.setCreated(id, found.providerRef, found.endpoint, null);
      this.store.setState(id, found.state, this.clock());
      const why = e instanceof Error ? e.message : String(e);
      throw new CtlError("CLOUD_MADE_ANYWAY",
        `The provider made it anyway: ${name} is ${STATE_WORD[found.state] ?? found.state}, about $${p.estimate(spec).runningPerHour.toFixed(2)} an hour while it runs. (${why})`);
    }
    bringUp?.made(id);
    return this.store.get(id)!;
  }

  /**
   * At server start, every add the app quit during: a row still `creating` with no ref. Its provider
   * is asked for the machine by name; one found gets its ref and real state, and `found` is told so
   * setup can go on from Wait. One not found was never made. A provider that cannot look a machine
   * up by name, or cannot be reached, leaves the row as it is, and so do a row on an account the user
   * disconnected (`hidden`) and a CLI sign-in row whose CLI is now signed in as someone else: asking
   * another account for the name would wrongly say it was never made.
   */
  async recover(found: (id: string) => void = () => {}, hidden: (h: CloudHost) => boolean = () => false): Promise<void> {
    const stuck = this.store.list().filter((h) => h.lastState === "creating" && h.providerRef === null && !hidden(h));
    for (const h of stuck) {
      let p;
      try {
        p = this.providers.get(h.provider, h.accountId);
      } catch {
        continue;
      }
      if (!p.findByName) continue;
      if (h.accountId === null) {
        const signedIn = await p.connect().catch(() => null);
        if (signedIn === null || signedIn.label !== h.account) continue;
      }
      const machine = await p.findByName(h.name).catch(() => undefined);
      if (machine === undefined) continue;
      if (machine === null) {
        this.store.setNeverMade(h.id);
        this.store.setState(h.id, "failed", this.clock());
        continue;
      }
      this.store.setCreated(h.id, machine.providerRef, machine.endpoint, null);
      this.store.setState(h.id, machine.state, this.clock());
      found(h.id);
    }
  }

  /** Changes a made machine where its provider allows it: what a Blaxel sandbox lets change
   *  (`BLAXEL_DRIVER`), or a VM's machine type. Everything else is fixed at create, and a change to any
   *  of that is refused before the provider is asked. */
  async update(id: string, spec: CloudHostSpec): Promise<CloudHost> {
    const host = this.store.get(id);
    if (!host) throw new NotFoundError("cloud host", id);
    const p = this.providers.get(host.provider, host.accountId);
    if (!p.update) throw new CtlError("CLOUD_SPEC_FIXED", `A ${host.provider} machine cannot be changed after it is made`);
    if (host.providerRef === null) throw new CtlError("CLOUD_HOST_GONE", `${host.name} was never made`);
    if (spec.provider !== host.provider) throw new CtlError("CLOUD_SPEC_MISMATCH", `A ${spec.provider} shape cannot change a ${host.provider} machine`);
    const driver = this.providers.driver(host.provider);
    if (driver) refuseUnlisted(driver, host.spec, spec);
    if (host.provider === "blaxel") return this.updateSandbox(host, host.providerRef, p, spec);
    const kept = machineTypeChange(host.spec, spec);
    try {
      await p.update(host.providerRef, kept, host.spec);
    } catch (e) {
      // Any step can fail after the machine took the new size, or Google can take it after a call
      // timed out, so the row gets what the provider says the machine is now, never what was asked for.
      const now = await p.sizeNow?.(host.providerRef).catch(() => undefined);
      if (now) {
        this.store.setSpec(id, { ...host.spec, size: now.size });
        this.store.observe(id, now.state, this.clock());
      }
      throw e;
    }
    this.store.setSpec(id, kept);
    return this.store.get(id)!;
  }

  /**
   * A sandbox's change in two calls: its volume grown first, then the rest in one PUT, variables
   * included. When a call fails, the row keeps what Blaxel took, and the error names what changed and
   * what did not.
   */
  private async updateSandbox(host: CloudHost, ref: string, p: CloudProvider, spec: CloudHostSpec): Promise<CloudHost> {
    const next = sandboxChange(host.spec, spec);
    const grows = next.diskGb > host.spec.diskGb;
    const rest = sandboxParts(host.spec, next);
    if (rest.length > 0) refuseOverProxySecrets(host.spec);
    if (grows) {
      if (!p.growDisk) throw new CtlError("CLOUD_SPEC_FIXED", `${host.name}'s volume cannot grow`);
      try {
        await p.growDisk(ref, next);
      } catch (e) {
        throw partSaved(e, null, ["volume", ...rest]);
      }
      this.store.setSpec(host.id, { ...host.spec, diskGb: next.diskGb });
    }
    if (rest.length > 0) {
      try {
        await p.update!(ref, next, host.spec);
      } catch (e) {
        throw partSaved(e, grows ? `Its volume grew to ${next.diskGb} GB.` : null, rest);
      }
    }
    this.store.setSpec(host.id, withoutEnvValues(next));
    return this.store.get(host.id)!;
  }

  /** The sandbox's previews as its provider lists them now. Realm's own is marked by name and by port. */
  async previews(id: string): Promise<CloudPreview[]> {
    const { ref, p } = this.previewing(id);
    return (await p.listPreviews!(ref)).map((v) => ({ ...v, realm: isRealmPreview(v.name, v.port) }));
  }

  /** Makes a preview of one of the person's own ports. A port Blaxel or Realm keeps is refused, and so
   *  is a port the live list already has a preview on, whatever the renderer believed. */
  async addPreview(id: string, preview: CloudPreviewInput): Promise<CloudPreview[]> {
    const { ref, p } = this.previewing(id);
    if ((BLAXEL_RESERVED_PORTS as readonly number[]).includes(preview.port)) {
      throw new CtlError("CLOUD_PREVIEW_RESERVED", preview.port === BLAXEL_REALM_PORT
        ? `Port ${preview.port} is realm serve's, which only Realm's own private preview reaches`
        : `Port ${preview.port} is Blaxel's own, so it cannot have a preview`);
    }
    const listed = await p.listPreviews!(ref);
    const name = `port-${preview.port}`;
    if (listed.some((v) => v.port === preview.port || v.name === name)) throw new CtlError("CLOUD_PREVIEW_TAKEN", `Port ${preview.port} already has a preview`);
    await p.addPreview!(ref, name, preview);
    return this.previews(id);
  }

  /** Removes one of the person's previews. Realm's own is refused by its name and by its port, as
   *  Blaxel lists them now, so a renderer naming it differently changes nothing. */
  async removePreview(id: string, name: string): Promise<CloudPreview[]> {
    const { ref, p } = this.previewing(id);
    const listed = (await p.listPreviews!(ref)).find((v) => v.name === name);
    if (!listed) throw new CtlError("CLOUD_PREVIEW_GONE", `${name} is not one of the sandbox's previews`);
    if (isRealmPreview(listed.name, listed.port) || (listed.port !== null && (BLAXEL_RESERVED_PORTS as readonly number[]).includes(listed.port))) {
      throw new CtlError("CLOUD_PREVIEW_RESERVED", "Realm's own preview stays: Realm reaches the sandbox through it");
    }
    await p.removePreview!(ref, name);
    return this.previews(id);
  }

  private previewing(id: string): { ref: string; p: CloudProvider } {
    const host = this.store.get(id);
    if (!host) throw new NotFoundError("cloud host", id);
    if (host.providerRef === null) throw new CtlError("CLOUD_HOST_GONE", `${host.name} was never made`);
    const p = this.providers.get(host.provider, host.accountId);
    if (!p.listPreviews || !p.addPreview || !p.removePreview) throw new CtlError("CLOUD_SPEC_FIXED", `${host.name} has no previews`);
    return { ref: host.providerRef, p };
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
      const found = await this.madeWithoutRef(host);
      if (found === null) {
        this.store.delete(id);
        return;
      }
      this.store.setCreated(id, found.providerRef, found.endpoint, null);
      host.providerRef = found.providerRef;
    }
    const p = this.providers.get(host.provider, host.accountId);
    // A provider whose CLI is signed out can delete nothing, so the row stays as it was and says what
    // to run. Any other trouble connecting is left to the delete, which reports it.
    await p.connect().catch((e: unknown) => {
      if (e instanceof CtlError && e.code === "CLOUD_SIGNED_OUT") {
        throw new CtlError("CLOUD_SIGNED_OUT", `Realm could not delete ${host.name}, so it stays here and may still be billing. ${e.message} Then remove it again.`);
      }
    });
    const ref = host.providerRef;
    this.store.setState(id, "destroying", this.clock());
    this.removing.add(id);
    try {
      let failed: unknown = null;
      try {
        await within(p.destroy(ref), this.removeWaitMs);
      } catch (e) {
        failed = e;
      }
      // Only the provider saying the machine is gone removes the row. Until then it stays in
      // `destroying`, which `list` reports as a Remove that may not have finished.
      // A provider can also say the machine is gone but something of it is not (an AWS spot request
      // still open), which keeps the row too.
      const now = await within(p.state(ref), this.removeWaitMs).catch(() => undefined);
      const partLeft = failed instanceof CtlError && failed.code === "CLOUD_REMOVE_UNFINISHED";
      if (now !== null || partLeft) {
        const why = failed instanceof Error ? ` (${failed.message})` : "";
        throw new CtlError("CLOUD_REMOVE_UNFINISHED", `Removing may not have finished. ${host.name} may still be billing.${why}`);
      }
      this.store.delete(id);
    } finally {
      this.removing.delete(id);
    }
  }

  /**
   * A row with no ref whose create failed before the provider was asked for it by name, or whose
   * look-up failed, may still have a machine billing. Its provider is asked now; a look-up that fails
   * keeps the row. A row the provider already said it never made, or whose provider cannot look a
   * machine up by name, has nothing to delete.
   */
  private async madeWithoutRef(host: CloudHost): Promise<FoundHost | null> {
    if (host.neverMade) return null;
    let p;
    try {
      p = this.providers.get(host.provider, host.accountId);
    } catch {
      return null;
    }
    if (!p.findByName) return null;
    try {
      return await p.findByName(host.name);
    } catch (e) {
      throw new CtlError("CLOUD_REMOVE_UNFINISHED",
        `Realm could not ask whether ${host.name} was made, so it stays here and may still be billing. (${e instanceof Error ? e.message : String(e)})`);
    }
  }

  private removeUnfinished(h: CloudHost): CloudHost["removeUnfinished"] {
    if (h.lastState !== "destroying" || this.removing.has(h.id) || h.providerRef === null) return null;
    let consoleUrl: string | null = null;
    try {
      consoleUrl = this.providers.get(h.provider, h.accountId).consoleUrl?.(h.providerRef) ?? null;
    } catch {
      // A driver this build no longer has, or an account since removed: there is still no link to give.
    }
    return { consoleUrl };
  }
}

/** How long Remove waits on the provider before saying it may not have finished: longer than AWS's
 *  own ten minutes for a terminate, so a provider's own wait ends first and says why. */
export const REMOVE_WAIT_MS = 12 * 60_000;

/** `work`, or a rejection once `ms` have passed. `work` itself carries on. */
function within<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`no answer in ${Math.round(ms / 1000)} s`)), ms);
  });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

const STATE_WORD: Partial<Record<CloudHostState, string>> = { running: "running", paused: "stopped", starting: "starting", pausing: "stopping" };

/** A spec as Realm keeps it: variable and proxy secret values go to the provider at create and are
 *  not written down. */
function withoutEnvValues(spec: CloudHostSpec): CloudHostSpec {
  if (!spec.blaxel) return spec;
  const { envs, network } = spec.blaxel;
  return { ...spec, blaxel: { ...spec.blaxel, envs: envs.map(({ name, secret }) => ({ name, secret })),
    ...(network && { network: { ...network, routing: network.routing.map((r) => ({ ...r, secrets: r.secrets.map(({ name }) => ({ name })) })) } }) } };
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * A sandbox's change as Blaxel takes it, or a CtlError naming what cannot change. A variable listed
 * without a value keeps the one Blaxel has; a new one needs a value, and so does making one secret
 * or not. Realm's logging variable is never the person's to add, change or remove.
 */
function sandboxChange(was: CloudHostSpec, spec: CloudHostSpec): CloudHostSpec {
  const before = BlaxelSandboxOptionsSchema.parse(was.blaxel ?? {});
  const parsed = BlaxelSandboxOptionsSchema.safeParse(spec.blaxel ?? {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new CtlError("USAGE", `${String(issue.path[0] ?? "The sandbox")}: ${issue.message}`);
  }
  const next = parsed.data;
  const unchanged = { region: spec.region === was.region, ports: sameJson(next.ports, before.ports),
    "standby grace": next.standbyGraceSeconds === before.standbyGraceSeconds, "termination grace": next.terminationGraceSeconds === before.terminationGraceSeconds,
    "memory for files": next.diskPercent === before.diskPercent, kernel: sameJson(next.kernel, before.kernel),
    "volume template": next.volumeTemplate === before.volumeTemplate,
    "scratch disk": next.scratchGb === before.scratchGb && next.scratchPath === before.scratchPath,
    network: sameJson(withoutEnvValues({ ...spec, blaxel: next }).blaxel!.network, withoutEnvValues({ ...was, blaxel: before }).blaxel!.network) };
  const changed = Object.entries(unchanged).filter(([, same]) => !same).map(([what]) => what);
  if (changed.length > 0) throw new CtlError("CLOUD_SPEC_FIXED", `A sandbox's ${changed.join(", ")} can only be chosen when it is made`);
  // Blaxel keeps the external id a PUT leaves out, so one cannot be taken away.
  if (before.externalId !== null && next.externalId === null) {
    throw new CtlError("CLOUD_SPEC_FIXED", `Blaxel keeps a sandbox's external id once it has one. Give it another instead of ${before.externalId}`);
  }
  if (!Number.isInteger(spec.diskGb) || spec.diskGb < was.diskGb) {
    throw new CtlError("CLOUD_SPEC_FIXED", `A sandbox's volume can grow but never shrink: it has ${was.diskGb} GB`);
  }
  for (const e of next.envs) {
    const had = before.envs.find((b) => b.name === e.name);
    if (isRealmVariable(e.name) && (e.value !== undefined || had?.secret !== e.secret)) {
      throw new CtlError("CLOUD_SPEC_FIXED", `Realm sets ${BLAXEL_LOGGING_VARIABLE} itself, so Blaxel keeps no log of what runs there`);
    }
    if (e.value === undefined && !had) throw new CtlError("USAGE", `${e.name} needs a value`);
    if (e.value === undefined && had?.secret !== e.secret) throw new CtlError("USAGE", `Give ${e.name} a new value to change whether it is secret`);
  }
  return { ...spec, blaxel: next };
}

/** What a sandbox's PUT changes, in the words an error says them in. */
function sandboxParts(was: CloudHostSpec, next: CloudHostSpec): string[] {
  const a = BlaxelSandboxOptionsSchema.parse(was.blaxel ?? {});
  const b = BlaxelSandboxOptionsSchema.parse(next.blaxel ?? {});
  const parts: [string, boolean][] = [
    ["memory", was.size !== next.size], ["image", a.image !== b.image], ["variables", variablesChanged(b, a)],
    ["name in Blaxel", a.displayName !== b.displayName], ["labels", !sameJson(a.labels, b.labels)],
    ["expiry", a.maxAge !== b.maxAge || a.idleDelete !== b.idleDelete || a.deleteAt !== b.deleteAt],
    ["external id", a.externalId !== b.externalId], ["record after deletion", a.terminatedRetention !== b.terminatedRetention],
  ];
  return parts.filter(([, changed]) => changed).map(([what]) => what);
}

/** A failed save, said as what changed (`done`, a sentence or null) and the parts that did not. */
function partSaved(e: unknown, done: string | null, unchanged: string[]): CtlError {
  const reason = e instanceof Error ? e.message : String(e);
  const list = unchanged.length > 1 ? `${unchanged.slice(0, -1).join(", ")} and ${unchanged.at(-1)}` : unchanged[0];
  return new CtlError(e instanceof CtlError ? e.code : "CLOUD_PROVIDER_FAILED", `${done ? `${done} ` : ""}Its ${list} did not change. ${reason}`);
}

/** A VM's change: its machine type and nothing else. Its region, disk and spot stay as made. */
function machineTypeChange(was: CloudHostSpec, spec: CloudHostSpec): CloudHostSpec {
  const unchanged = { region: spec.region === was.region, disk: spec.diskGb === was.diskGb, spot: Boolean(spec.spot) === Boolean(was.spot) };
  const changed = Object.entries(unchanged).filter(([, same]) => !same).map(([what]) => what);
  if (changed.length > 0) throw new CtlError("CLOUD_SPEC_FIXED", `A machine's ${changed.join(", ")} can only be chosen when it is made`);
  return { ...was, size: spec.size };
}

function defaultSpec(provider: string): CloudHostSpec | undefined {
  const defaults: Record<string, CloudHostSpec> = DEFAULT_CLOUD_HOST_SPECS;
  return defaults[provider];
}

const isRealmPreview = (name: string, port: number | null) => name === BLAXEL_REALM_PREVIEW || port === BLAXEL_REALM_PORT;
