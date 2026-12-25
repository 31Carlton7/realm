import type { Db } from "../db/database";
import { payloadSql } from "./event-payload";

/** Seqs looked at per batch: a few milliseconds of the event loop each, whatever the history holds. */
export const TOOL_NAME_SEQ_WINDOW = 2000;

const complete = new WeakSet<Db>();

/**
 * True once every tool call has its `event_tool_names` row, session and time included, so a reader
 * may use the table alone. False while `ToolNameBackfill` is still working through the calls written
 * before the columns existed; a reader then takes the name from each call's payload, as before.
 * Remembered once true: every call since the migration was given its row by `append`.
 */
export function toolNamesComplete(db: Db): boolean {
  if (complete.has(db)) return true;
  const r = db.prepare("SELECT done >= target AS ok FROM event_tool_names_backfill WHERE id = 1").get() as { ok: number } | undefined;
  if (!r?.ok) return false;
  complete.add(db);
  return true;
}

type Deps = { db: Db; log?: (line: string) => void; pauseMs?: number; busyPauseMs?: number };

/**
 * Gives the tool calls written before `event_tool_names` held every call their rows, after boot, in
 * the background (as `PayloadCompactor` does its work).
 *
 * Each batch is one stretch of seqs and one transaction: a row for every call in it that has none
 * (its name read from the payload), the session and time filled in on the rows compressed calls
 * already had, and the cursor moved. So an interrupted run resumes where it stopped, and a batch run
 * twice changes nothing. It ends at the last seq there was when the migration ran: every call after
 * that was written whole by `SessionEventsStore.append`.
 *
 * It does not wait for agents to finish, unlike the compactor: a batch is short, and a home where
 * something is always running would otherwise never get the faster reads.
 */
export class ToolNameBackfill {
  private stopped = false;
  constructor(private d: Deps) {}

  stop(): void { this.stopped = true; }

  async run(): Promise<void> {
    const log = this.d.log ?? ((l: string) => console.error(l));
    let rows = 0;
    for (;;) {
      if (this.stopped) return;
      if (this.d.db.isTransaction) { await sleep(this.d.busyPauseMs ?? 1000); continue; }
      let step: { rows: number; finished: boolean };
      try { step = this.step(); } catch (e) {
        log(`[events] tool-name backfill paused: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
      rows += step.rows;
      if (step.finished) {
        if (rows > 0) log(`[events] named ${rows} tool calls for the Usage page`);
        return;
      }
      await sleep(this.d.pauseMs ?? 20);
    }
  }

  /** One batch. Synchronous: the caller decides when the event loop can spare it. */
  step(): { rows: number; finished: boolean } {
    const db = this.d.db;
    const at = db.prepare("SELECT done, target FROM event_tool_names_backfill WHERE id = 1").get() as { done: number; target: number } | undefined;
    if (!at || at.done >= at.target) return { rows: 0, finished: true };
    const through = Math.min(at.done + TOOL_NAME_SEQ_WINDOW, at.target);
    db.exec("BEGIN");
    try {
      const r = db.prepare(`
        INSERT INTO event_tool_names (seq, tool, session_id, ts)
        SELECT ev.seq, COALESCE(tn.tool, json_extract(${payloadSql("ev.payload_json")}, '$.name'), ''), ev.session_id, ev.ts
          FROM session_events ev LEFT JOIN event_tool_names tn ON tn.seq = ev.seq
         WHERE ev.seq > ? AND ev.seq <= ? AND ev.type = 'tool_call'
        ON CONFLICT(seq) DO UPDATE SET session_id = excluded.session_id, ts = excluded.ts`).run(at.done, through);
      db.prepare("UPDATE event_tool_names_backfill SET done = ? WHERE id = 1").run(through);
      db.exec("COMMIT");
      return { rows: Number(r.changes), finished: through >= at.target };
    } catch (e) { db.exec("ROLLBACK"); throw e; }
  }
}

const sleep = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms).unref?.(); });
