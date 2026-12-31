import type { Db } from "../db/database";
import {
  CloudHostEndpointSchema, CloudHostStateSchema, ComputerLabelsSchema, DriverIdSchema, SshTargetSchema, StoredCloudHostSpecSchema,
  type CloudHost, type CloudHostEndpoint, type CloudHostSpec, type CloudHostState, type ComputerLabels, type SshTarget,
} from "@realm/contracts";
import { now } from "./rows";

export type HostReach = Pick<CloudHost, "id" | "provider" | "name" | "endpoint" | "account" | "accountId" | "providerRef">;

type Row = {
  id: string; provider: string; space_id: string | null; name: string; region: string; spec_json: string;
  provider_ref: string | null; endpoint_json: string | null; realm_version: string | null;
  last_state: string; last_state_at: number | null; created_at: number; updated_at: number;
  account: string | null; account_id: string | null; never_made: number;
};

/** A row as Edit reads it, whatever kind of computer it is. */
export type Computer = {
  id: string; name: string; driver: string; spec: CloudHostSpec | null; providerRef: string | null;
  account: string | null; accountId: string | null; lastState: CloudHostState; lastStateAt: number | null;
};

/** Null for a row this build cannot read, a provider id or a spec it has never heard of: it cannot
 *  drive that host, and a list that throws on it would hide every host it can. Whether a driver for
 *  the id is registered is the caller's to check (`CloudProviders.driver`). */
function toHost(r: Row): CloudHost | null {
  const provider = DriverIdSchema.safeParse(r.provider);
  const spec = StoredCloudHostSpecSchema.safeParse(JSON.parse(r.spec_json));
  if (!provider.success || !spec.success) return null;
  const state = CloudHostStateSchema.safeParse(r.last_state);
  return {
    id: r.id, provider: provider.data, spaceId: r.space_id, name: r.name, region: r.region,
    spec: spec.data,
    providerRef: r.provider_ref,
    endpoint: r.endpoint_json === null ? null : CloudHostEndpointSchema.parse(JSON.parse(r.endpoint_json)),
    realmVersion: r.realm_version,
    lastState: state.success ? state.data : "unknown",
    lastStateAt: r.last_state_at,
    createdAt: r.created_at, updatedAt: r.updated_at,
    account: r.account, accountId: r.account_id, neverMade: r.never_made === 1,
  };
}

/** The machines Realm made on the user's cloud accounts. A row is deleted only when the user removes
 *  the machine and the provider confirms it is gone; deleting its space keeps both. See the
 *  cloud_hosts migration. */
export class CloudHostsStore {
  constructor(private db: Db) {}

  /** `account` is who the host is made as, null where that could not be read. `accountId` is the
   *  stored account it is made on, null for the CLI sign-in. */
  insert(input: { id: string; spaceId: string | null; name: string; spec: CloudHostSpec; account?: string | null; accountId?: string | null }): CloudHost {
    const t = now();
    this.db.prepare(`INSERT INTO cloud_hosts (id, provider, driver, space_id, name, region, spec_json, account, account_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(input.id, input.spec.provider, input.spec.provider, input.spaceId, input.name, input.spec.region, JSON.stringify(input.spec), input.account ?? null, input.accountId ?? null, t, t);
    return this.get(input.id)!;
  }

  /** A computer the person already has: no provider, no region and no spec of a made machine, and
   *  where Realm logs in to it. `hostKeyFp` is its pinned keys' fingerprints. */
  insertAttached(input: { id: string; spaceId: string | null; name: string; driver: string; ssh: SshTarget; hostKeyFp: string[] }): void {
    const t = now();
    this.db.prepare(`INSERT INTO cloud_hosts (id, provider, driver, space_id, name, region, spec_json, ssh_json, host_key_fp, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, '', '{}', ?, ?, ?, ?)`)
      .run(input.id, input.driver, input.driver, input.spaceId, input.name, JSON.stringify(input.ssh), input.hostKeyFp.join(","), t, t);
  }

  /** The computer the person has, added with `driver`, that Realm logs in to as `target`'s user at its
   *  host and port: the oldest, should two have been added before Add looked. */
  attachedAt(driver: string, target: SshTarget): string | null {
    const rows = this.db.prepare("SELECT id, ssh_json FROM cloud_hosts WHERE driver = ? AND ssh_json IS NOT NULL ORDER BY created_at, id").all(driver) as { id: string; ssh_json: string }[];
    return rows.find((r) => {
      const t = SshTargetSchema.safeParse(JSON.parse(r.ssh_json));
      return t.success && t.data.host === target.host && t.data.port === target.port && t.data.user === target.user;
    })?.id ?? null;
  }

  account(id: string): string | null {
    const r = this.db.prepare("SELECT account FROM cloud_hosts WHERE id = ?").get(id) as { account: string | null } | undefined;
    return r?.account ?? null;
  }

  /** Counts every host of `provider` made before hosts recorded their account as made on `account`,
   *  the one signed in when the user disconnects it. Hosts with an account keep theirs. */
  claimUnowned(provider: string, account: string): void {
    this.db.prepare("UPDATE cloud_hosts SET account = ?, updated_at = ? WHERE provider = ? AND account IS NULL AND account_id IS NULL").run(account, now(), provider);
  }

  /** How many hosts a stored account has, hidden ones included. */
  countOn(accountId: string): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM cloud_hosts WHERE account_id = ?").get(accountId) as { n: number }).n;
  }

  get(id: string): CloudHost | null {
    const r = this.db.prepare("SELECT * FROM cloud_hosts WHERE id = ?").get(id) as Row | undefined;
    return r ? toHost(r) : null;
  }

  /** Any computer this Mac has, attached ones included, which have no spec of a made machine (null
   *  here, as for a spec this build cannot read). */
  computer(id: string): Computer | null {
    const r = this.db.prepare("SELECT * FROM cloud_hosts WHERE id = ?").get(id) as (Row & { driver: string | null }) | undefined;
    if (!r) return null;
    const spec = StoredCloudHostSpecSchema.safeParse(JSON.parse(r.spec_json));
    return {
      id: r.id, name: r.name, driver: r.driver ?? r.provider, spec: spec.success ? spec.data : null, providerRef: r.provider_ref,
      account: r.account, accountId: r.account_id, lastState: CloudHostStateSchema.safeParse(r.last_state).data ?? "unknown", lastStateAt: r.last_state_at,
    };
  }

  /** What a session needs to reach a computer, one Realm made or one the person has. `get` leaves out
   *  a computer the person has, which has no spec of a made machine. */
  reach(id: string): HostReach | null {
    const r = this.db.prepare("SELECT * FROM cloud_hosts WHERE id = ?").get(id) as Row | undefined;
    const provider = DriverIdSchema.safeParse(r?.provider);
    if (!r || !provider.success) return null;
    return { id: r.id, provider: provider.data, name: r.name, account: r.account, accountId: r.account_id, providerRef: r.provider_ref,
      endpoint: r.endpoint_json === null ? null : CloudHostEndpointSchema.parse(JSON.parse(r.endpoint_json)) };
  }

  /** Where Realm logs in to a machine it made, once Wait has found that out. `hostKeyFp` is the pinned
   *  keys' fingerprints, null to keep the ones already recorded (a new address, same machine). */
  setSsh(id: string, target: SshTarget, hostKeyFp: string[] | null): void {
    this.db.prepare("UPDATE cloud_hosts SET ssh_json = ?, host_key_fp = COALESCE(?, host_key_fp), updated_at = ? WHERE id = ?")
      .run(JSON.stringify(target), hostKeyFp?.join(",") ?? null, now(), id);
  }

  /** Where Realm logs in to the computer, null for one it has never been told how to reach. */
  sshTarget(id: string): SshTarget | null {
    const r = this.db.prepare("SELECT ssh_json FROM cloud_hosts WHERE id = ?").get(id) as { ssh_json: string | null } | undefined;
    return r?.ssh_json ? SshTargetSchema.parse(JSON.parse(r.ssh_json)) : null;
  }

  /** Where Realm logs in to the computer and the port realm serve listens on there, null until
   *  setup has recorded both. */
  ssh(id: string): { target: SshTarget; remotePort: number } | null {
    const r = this.db.prepare("SELECT ssh_json, remote_port FROM cloud_hosts WHERE id = ?").get(id) as { ssh_json: string | null; remote_port: number | null } | undefined;
    if (!r?.ssh_json || r.remote_port === null) return null;
    return { target: SshTargetSchema.parse(JSON.parse(r.ssh_json)), remotePort: r.remote_port };
  }

  /** Every host, oldest first, whatever space it was made for — the running-hosts indicator's list. */
  list(): CloudHost[] {
    const rows = this.db.prepare("SELECT * FROM cloud_hosts ORDER BY created_at ASC, id ASC").all() as Row[];
    return rows.map(toHost).filter((h) => h !== null);
  }

  /** Every host's id, computers the person has included, which `list` leaves out. */
  ids(): string[] {
    return (this.db.prepare("SELECT id FROM cloud_hosts").all() as { id: string }[]).map((r) => r.id);
  }

  /** What create returned. */
  setCreated(id: string, providerRef: string, endpoint: CloudHostEndpoint | null, realmVersion: string | null): void {
    this.db.prepare("UPDATE cloud_hosts SET provider_ref = ?, endpoint_json = ?, realm_version = ?, updated_at = ? WHERE id = ?")
      .run(providerRef, endpoint === null ? null : JSON.stringify(endpoint), realmVersion, now(), id);
  }

  /** Its provider was asked for it by name and said it has no such machine. */
  setNeverMade(id: string): void {
    this.db.prepare("UPDATE cloud_hosts SET never_made = 1, updated_at = ? WHERE id = ?").run(now(), id);
  }

  /** Where the provider put a machine made in its automatic region: the row's and its spec's region. */
  setRegion(id: string, region: string): void {
    this.db.prepare("UPDATE cloud_hosts SET region = ?, spec_json = json_set(spec_json, '$.region', ?), updated_at = ? WHERE id = ?")
      .run(region, region, now(), id);
  }

  setSpec(id: string, spec: CloudHostSpec): void {
    this.db.prepare("UPDATE cloud_hosts SET spec_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(spec), now(), id);
  }

  /** `running_since` holds when it last started, for its uptime, and is cleared when it stops. */
  setState(id: string, state: CloudHostState, at: number): void {
    this.db.prepare(`UPDATE cloud_hosts SET last_state = ?, last_state_at = ?, updated_at = ?,
      running_since = CASE WHEN ? = 'running' THEN COALESCE(running_since, ?) ELSE NULL END WHERE id = ?`)
      .run(state, at, now(), state, at, id);
  }

  /** What its provider says now, which moves the state's time only when the state itself changed. A
   *  machine being removed stays `destroying` while it is still there: only Remove ends that. */
  observe(id: string, state: CloudHostState, at: number): void {
    const was = this.get(id)?.lastState;
    if (was !== state && was !== "destroying") this.setState(id, state, at);
  }

  /** When it last started, while it runs; null when stopped or never seen running. */
  runningSince(id: string): number | null {
    const r = this.db.prepare("SELECT running_since FROM cloud_hosts WHERE id = ?").get(id) as { running_since: number | null } | undefined;
    return r?.running_since ?? null;
  }

  rename(id: string, name: string): void {
    this.db.prepare("UPDATE cloud_hosts SET name = ?, updated_at = ? WHERE id = ?").run(name, now(), id);
  }

  setSpace(id: string, spaceId: string | null): void {
    this.db.prepare("UPDATE cloud_hosts SET space_id = ?, updated_at = ? WHERE id = ?").run(spaceId, now(), id);
  }

  /** Realm's own labels on it; a row with none has `{}`. */
  labels(id: string): ComputerLabels {
    const r = this.db.prepare("SELECT labels_json FROM cloud_hosts WHERE id = ?").get(id) as { labels_json: string | null } | undefined;
    const parsed = ComputerLabelsSchema.safeParse(r?.labels_json ? JSON.parse(r.labels_json) : {});
    return parsed.success ? parsed.data : {};
  }

  setLabels(id: string, labels: ComputerLabels): void {
    this.db.prepare("UPDATE cloud_hosts SET labels_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(labels), now(), id);
  }

  delete(id: string): void {
    this.db.prepare("DELETE FROM cloud_hosts WHERE id = ?").run(id);
  }
}
