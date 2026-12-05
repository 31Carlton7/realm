import { cpus } from "node:os";
import { HostKindSchema, LOCAL_HOST, type Host } from "@realm/contracts";
import type { Db } from "../db/database";

type CloudRow = { id: string; provider: string; name: string; region: string; last_state: string };

/** The chip's short name, "M4 Max" from "Apple M4 Max"; null where the CPU names no Apple chip. */
export function chipName(model: string | undefined): string | null {
  const m = model?.match(/^Apple (M\d.*)$/);
  return m ? m[1]!.trim() : null;
}

/**
 * The computers a session can run on: this Mac, then the cloud hosts recorded in `cloud_hosts`.
 *
 * That table comes with the cloud provider work, so it is read only where it exists, and a row whose
 * provider this build does not know is left out rather than failing the list. No cloud host is
 * available yet: nothing here can forward a turn to one.
 */
export class Hosts {
  constructor(private db: Db, private machineName: string) {}

  list(): Host[] {
    const chip = chipName(cpus()[0]?.model);
    const here: Host = {
      id: LOCAL_HOST, kind: "mac", name: "This Mac", machine: [this.machineName, chip].filter(Boolean).join(" · ") || null,
      region: null, state: null, pauseKind: null, available: true,
    };
    return [here, ...this.cloud()];
  }

  private cloud(): Host[] {
    if (!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'cloud_hosts'").get()) return [];
    const rows = this.db.prepare("SELECT id, provider, name, region, last_state FROM cloud_hosts ORDER BY created_at").all() as CloudRow[];
    return rows.flatMap((r) => {
      const kind = HostKindSchema.safeParse(r.provider);
      if (!kind.success || kind.data === "mac") return [];
      return [{
        id: r.id, kind: kind.data, name: r.name, machine: null, region: r.region, state: r.last_state,
        pauseKind: kind.data === "blaxel" ? "standby" as const : "stop" as const, available: false,
      }];
    });
  }
}
