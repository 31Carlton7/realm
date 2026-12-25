import { SetupStateSchema, SetupStepIdSchema, type ComputerSetup, type SetupState, type SetupStep, type SetupStepId } from "@realm/contracts";
import type { SetupStore } from "../computers/setup";
import type { Db } from "../db/database";
import { now } from "./rows";

type StepRow = { step: string; state: SetupStep["state"]; started_at: number | null; ended_at: number | null; error: string | null; fix: string | null };

const ORDER = SetupStepIdSchema.options;
const SSH_TUNNEL = JSON.stringify({ kind: "ssh-tunnel" });

/** A computer's setup as `computer_setup_steps` and the `cloud_hosts` row keep it. */
export class ComputerSetupStore implements SetupStore {
  constructor(private readonly db: Db) {}

  /** The driver the row is driven by: its own, or its provider's for a row made before drivers. */
  driver(hostId: string): string | null {
    const r = this.db.prepare("SELECT COALESCE(driver, provider) AS driver FROM cloud_hosts WHERE id = ?").get(hostId) as { driver: string } | undefined;
    return r?.driver ?? null;
  }

  setup(hostId: string): ComputerSetup {
    const host = this.db.prepare("SELECT setup_state FROM cloud_hosts WHERE id = ?").get(hostId) as { setup_state: string } | undefined;
    const rows = this.db.prepare("SELECT step, state, started_at, ended_at, error, fix FROM computer_setup_steps WHERE host_id = ?").all(hostId) as StepRow[];
    const steps = rows
      .filter((r) => SetupStepIdSchema.safeParse(r.step).success)
      .map((r): SetupStep => ({ step: r.step as SetupStepId, state: r.state, startedAt: r.started_at, endedAt: r.ended_at, error: r.error, fix: r.fix }))
      .sort((a, b) => ORDER.indexOf(a.step) - ORDER.indexOf(b.step));
    const state = SetupStateSchema.safeParse(host?.setup_state);
    return { hostId, state: state.success ? state.data : "not-set-up", steps };
  }

  begin(hostId: string, steps: SetupStepId[], fresh: boolean): void {
    this.db.exec("BEGIN");
    try {
      if (fresh) this.db.prepare("DELETE FROM computer_setup_steps WHERE host_id = ?").run(hostId);
      for (const step of steps) this.step(hostId, step, { state: "waiting", startedAt: null, endedAt: null, error: null, fix: null });
      this.setState(hostId, "setting-up");
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  /** Fails every run a stopped server left setting up, with its running step, so Try again can start it. */
  failInterrupted(): void {
    const at = now();
    this.db.prepare(`UPDATE computer_setup_steps SET state = 'failed', ended_at = ?, error = 'Realm stopped before this step finished', fix = 'Try again.'
      WHERE state = 'running' AND host_id IN (SELECT id FROM cloud_hosts WHERE setup_state = 'setting-up')`).run(at);
    this.db.prepare("UPDATE cloud_hosts SET setup_state = 'failed', updated_at = ? WHERE setup_state = 'setting-up'").run(at);
  }

  step(hostId: string, step: SetupStepId, row: Omit<SetupStep, "step">): void {
    this.db.prepare(`INSERT INTO computer_setup_steps (host_id, step, state, started_at, ended_at, error, fix) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (host_id, step) DO UPDATE SET state = excluded.state, started_at = excluded.started_at, ended_at = excluded.ended_at, error = excluded.error, fix = excluded.fix`)
      .run(hostId, step, row.state, row.startedAt, row.endedAt, row.error, row.fix);
  }

  /** A computer that has been set up is reached through its SSH tunnel from then on, as every computer
   *  setup runs on is. */
  setState(hostId: string, state: SetupState): void {
    this.db.prepare(`UPDATE cloud_hosts SET setup_state = ?, updated_at = ?,
      endpoint_json = CASE WHEN ? = 'ready' THEN COALESCE(endpoint_json, '${SSH_TUNNEL}') ELSE endpoint_json END WHERE id = ?`)
      .run(state, now(), state, hostId);
  }

  facts(hostId: string): { os: string | null; arch: string | null; remotePort: number | null } {
    const r = this.db.prepare("SELECT os, arch, remote_port FROM cloud_hosts WHERE id = ?").get(hostId) as { os: string | null; arch: string | null; remote_port: number | null } | undefined;
    return { os: r?.os ?? null, arch: r?.arch ?? null, remotePort: r?.remote_port ?? null };
  }

  setFacts(hostId: string, facts: { os?: string; arch?: string; remotePort?: number }): void {
    this.db.prepare("UPDATE cloud_hosts SET os = COALESCE(?, os), arch = COALESCE(?, arch), remote_port = COALESCE(?, remote_port), updated_at = ? WHERE id = ?")
      .run(facts.os ?? null, facts.arch ?? null, facts.remotePort ?? null, now(), hostId);
  }
}
