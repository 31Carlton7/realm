import { cpus } from "node:os";
import { HostKindSchema, LOCAL_HOST, type DriverMeta, type Host, type SetupState } from "@realm/contracts";
import { cloudDrivers } from "../computers/drivers";
import type { Db } from "../db/database";

type CloudRow = { id: string; provider: string; name: string; region: string; last_state: string; endpoint_json: string | null; account: string | null; account_id: string | null };

/** The chip's short name, "M4 Max" from "Apple M4 Max"; null where the CPU names no Apple chip. */
export function chipName(model: string | undefined): string | null {
  const m = model?.match(/^Apple (M\d.*)$/);
  return m ? m[1]!.trim() : null;
}

/**
 * The computers a session can run on: this Mac, then the cloud hosts recorded in `cloud_hosts`.
 *
 * That table comes with the cloud provider work, so it is read only where it exists, and a row whose
 * provider this build does not know is left out rather than failing the list. A cloud host is
 * available once it has an address and this Mac holds a token for it (`HostRouter` dials it then).
 * A host made on a cloud account the user disconnected is left out until it is reconnected.
 */
export class Hosts {
  constructor(
    private db: Db, private machineName: string, private hasToken: (hostId: string) => boolean = () => false,
    private disconnected: (provider: string, account: string | null, accountId: string | null) => boolean = () => false,
    private driver: (provider: string) => DriverMeta | undefined = (provider) => cloudDrivers({}).find((d) => d.id === provider),
    private setup: (hostId: string) => SetupState = () => "not-set-up",
    private identityChanged: (hostId: string) => boolean = () => false,
  ) {}

  list(): Host[] {
    const chip = chipName(cpus()[0]?.model);
    const here: Host = {
      id: LOCAL_HOST, kind: "mac", driver: null, name: "This Mac", machine: [this.machineName, chip].filter(Boolean).join(" · ") || null,
      region: null, state: null, pauseKind: null, available: true, setup: null,
    };
    return [here, ...this.cloud()];
  }

  private cloud(): Host[] {
    if (!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'cloud_hosts'").get()) return [];
    const rows = this.db.prepare("SELECT id, provider, name, region, last_state, endpoint_json, account, account_id FROM cloud_hosts ORDER BY created_at").all() as CloudRow[];
    return rows.flatMap((r) => {
      const kind = HostKindSchema.safeParse(r.provider);
      const driver = this.driver(r.provider);
      if (!kind.success || kind.data === "mac" || !driver || this.disconnected(r.provider, r.account, r.account_id)) return [];
      return [{
        id: r.id, kind: kind.data, driver: { name: driver.name, logo: driver.logo }, name: r.name, machine: null, region: r.region, state: r.last_state,
        pauseKind: driver.capabilities.stop ? "stop" as const : "standby" as const, available: r.endpoint_json !== null && this.hasToken(r.id),
        setup: this.setup(r.id), identityChanged: this.identityChanged(r.id),
      }];
    });
  }
}
