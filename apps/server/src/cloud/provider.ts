import type {
  CloudAccount, CloudEstimate, CloudHostEndpoint, CloudHostSpec, CloudHostState, CloudPauseKind, CloudPreviewInput, MadeByRealm, SshTarget,
} from "@realm/contracts";
import type { MachineDriverFactory, Shell } from "../computers/driver";
import { CtlError } from "../ctl/errors";

/** What create made: the provider's id for the machine, and where its realm-server answers when the
 *  provider knows that up front (a Blaxel preview URL does; a VM's tailnet name comes once it joins).
 *  `region` is where the provider put a machine asked for in its automatic region. */
export type CreatedHost = { providerRef: string; endpoint: CloudHostEndpoint | null; region?: string };

/** What a machine Realm sets up over SSH is made with: the public line of the computer's own key. */
export type CreateAccess = { sshPublicKey: string };

/** A machine found by the name Realm gave it, for a create that threw or never returned. */
export type FoundHost = CreatedHost & { state: CloudHostState };

/** A preview as the provider lists it now, header names only. */
export type ListedPreview = { name: string; port: number | null; url: string | null; public: boolean; expires: string | null; ttl: string | null; headerNames: string[] };

/** One thing on the account labelled `made-by=realm`. `of` is the machine a disk, volume or spot
 *  request belongs to, by its provider ref. */
export type MadeThing = Pick<MadeByRealm, "kind" | "name" | "ref" | "perHour" | "perMonth" | "consoleUrl"> & { of: string | null };

/**
 * One cloud account Realm can make hosts on. Credentials are the user's own CLI sign-in (gcloud,
 * aws, bl), read and never written. Nothing here installs agent logins: every host signs in as its
 * own device, and Codex auth is never copied off the Mac.
 */
export interface CloudProvider {
  /** Its driver id (`computers/drivers.ts`). */
  readonly id: string;
  /** `stop` hosts are started and stopped by Realm or their own idle timer; `standby` hosts pause and
   *  wake by themselves, so `start` and `pause` do nothing for them. */
  readonly pauseKind: CloudPauseKind;
  /** The account the user's sign-in reaches, or a CtlError saying how to sign in. */
  connect(): Promise<CloudAccount>;
  /** `access` is given to a provider Realm logs in to over SSH (one with `target`), and puts the key on
   *  the machine as it is made. */
  create(name: string, spec: CloudHostSpec, access?: CreateAccess): Promise<CreatedHost>;
  /** Changes a made machine from `was` to `spec`, for a provider that allows changes after create. The
   *  caller has already refused a change to anything that can only be chosen at create. */
  update?(providerRef: string, spec: CloudHostSpec, was: CloudHostSpec): Promise<void>;
  /** Grows the machine's disk to `spec.diskGb` while it runs. A disk never shrinks. */
  growDisk?(providerRef: string, spec: CloudHostSpec): Promise<void>;
  /** The size and state the provider says the machine has now, read after an `update` that failed
   *  part way, when the machine may or may not have taken the new size. */
  sizeNow?(providerRef: string): Promise<{ size: string; state: CloudHostState }>;
  /** Whether the machine itself answers, for a provider whose control plane can say it is up first. */
  answers?(providerRef: string): Promise<boolean>;
  start(providerRef: string): Promise<void>;
  pause(providerRef: string): Promise<void>;
  /** Deletes the machine and its disk, logins included. */
  destroy(providerRef: string): Promise<void>;
  /** Null when the provider has no such machine — destroyed, or deleted outside Realm. */
  state(providerRef: string): Promise<CloudHostState | null>;
  endpoint(providerRef: string): Promise<CloudHostEndpoint | null>;
  /** Headers every request to the endpoint carries besides Realm's own access token, for a provider
   *  that puts a lock of its own in front of it (a Blaxel private preview's token). `renew` makes a new
   *  lock in place of the one kept, after the endpoint refused it. */
  accessHeaders?(providerRef: string, renew?: boolean): Promise<Record<string, string>>;
  /** The machine's previews of its ports, for a provider that has them (a Blaxel sandbox). The caller
   *  refuses Realm's own preview and the ports it keeps before `addPreview` or `removePreview`. */
  listPreviews?(providerRef: string): Promise<ListedPreview[]>;
  addPreview?(providerRef: string, name: string, preview: CloudPreviewInput): Promise<void>;
  removePreview?(providerRef: string, name: string): Promise<void>;
  /** List prices, no network: an estimate for a host nobody has made yet. */
  estimate(spec: CloudHostSpec): CloudEstimate;
  /** The machine named `name`, null when the provider has none. */
  findByName?(name: string): Promise<FoundHost | null>;
  /** Everything on the account carrying Realm's `made-by=realm` label. */
  listMade?(): Promise<MadeThing[]>;
  /** Where Realm logs in to the machine over SSH, asked again before each dial since an address can
   *  change on a restart. Null while it has none. Absent for a provider Realm does not log in to. */
  target?(providerRef: string): Promise<SshTarget | null>;
  /** The machine's SSH host keys as the provider shows them, to pin before the first login. Empty
   *  while it shows none yet. */
  hostKeys?(providerRef: string): Promise<string[]>;
  /** A Shell through the provider's own API, for a machine Realm does not log in to over SSH. */
  exec?(providerRef: string): Promise<Shell>;
  /** The machine's page in the provider's own console. */
  consoleUrl?(providerRef: string): string;
}

/** The providers this build can drive, by id: each driver's `forAccount(null)` as the CLI sign-in,
 *  and `forAccount(accountId)` as an account Realm stores. One not registered is refused by name. */
export class CloudProviders {
  private byId = new Map<string, MachineDriverFactory>();

  constructor(drivers: MachineDriverFactory[]) {
    for (const d of drivers) this.byId.set(d.id, d);
  }

  get(id: string, accountId: string | null = null): CloudProvider {
    const p = this.byId.get(id)?.forAccount(accountId);
    if (!p) throw new CtlError("CLOUD_PROVIDER_UNAVAILABLE", `Realm cannot run hosts on ${id} yet`);
    if (p.id !== id) throw new CtlError("CLOUD_SPEC_MISMATCH", `That account is on ${p.id}, not ${id}`);
    return p;
  }

  driver(id: string): MachineDriverFactory | undefined {
    return this.byId.get(id);
  }

  /** The drivers a new computer can be made with in this run: without REALM_AWS_HOSTS=1, not AWS. */
  offered(): MachineDriverFactory[] {
    return [...this.byId.values()].filter((d) => d.offered?.() ?? true);
  }

  offers(id: string): boolean {
    const d = this.byId.get(id);
    return d !== undefined && (d.offered?.() ?? true);
  }
}
