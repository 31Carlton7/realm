import { utimes } from "node:fs/promises";
import { dirname } from "node:path";
import { tempAttachmentDir } from "@realm/contracts/src/temp-attachments";
import type { Db } from "../db/database";
import { HOW_TO_ANSWER, type QueuedMessage } from "./inbox";
import type { SendMessage } from "./service";

type Row = { id: string; session_id: string; queued_at: number; message_json: string };

/** How long a pasted or sent file is kept for a queued message, past the day the attachments folder
 *  keeps one (`sweepTempAttachments`, which goes by the file's time). */
const KEEP_FILES_MS = 30 * 24 * 60 * 60 * 1000;

/** Whether a queued message is saved. The person's and other agents' are. Realm's own are not: a goal
 *  and a schedule start again by themselves, and a design edit's checkout is locked only in memory. */
const saved = (msg: SendMessage): boolean => (msg.byPerson === true || msg.from !== undefined) && !msg.goal && !msg.scheduled && !msg.designEdit;

/** A saved message as it comes back. The person's waits for them (`QueuedPrompt.restored`). A sender
 *  that was blocked on the answer no longer is, since its wait ended with the server. */
function restore(row: Row): QueuedMessage {
  const { awaited, ...rest } = JSON.parse(row.message_json) as SendMessage;
  const stale = `${rest.batchNote ?? ""}\n\n[Realm] Realm restarted after this was sent, so its sender is no longer waiting for your answer.`;
  const msg: SendMessage = awaited ? { ...rest, batchNote: stale, note: `${stale} ${HOW_TO_ANSWER}` } : rest;
  const { model, effort, fastMode } = msg.runsWith ?? {};
  return {
    prompt: { id: row.id, text: msg.text, attachments: msg.attachments, ts: row.queued_at, model, effort, fastMode, ...(msg.byPerson ? { restored: true as const } : {}), ...(msg.fyi ? { fyi: true as const } : {}) },
    msg,
  };
}

/**
 * The messages waiting in sessions' queues, on disk. A row is written when its message queues and goes
 * in the transaction that puts the message on the transcript (`SessionService.persist`), so a crash
 * leaves a message in one place or the other. Rows go with their session.
 */
export class QueueStore {
  constructor(private readonly db: Db, private readonly home: string) {}

  /** Write a session's queue in its order. It never removes a row: one missing from `queue` may be on
   *  its way to the transcript. */
  save(sessionId: string, queue: readonly QueuedMessage[]): void {
    const put = this.db.prepare(`
      INSERT INTO queued_messages (id, session_id, position, queued_at, message_json) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET position = excluded.position, message_json = excluded.message_json
      WHERE position != excluded.position OR message_json != excluded.message_json
    `);
    queue.forEach(({ prompt, msg }, i) => {
      if (!saved(msg)) return;
      if (put.run(prompt.id, sessionId, i, prompt.ts, JSON.stringify(msg)).changes > 0) this.keepFiles(msg, Date.now() + KEEP_FILES_MS);
    });
  }

  has(id: string): boolean {
    return this.db.prepare("SELECT 1 FROM queued_messages WHERE id = ?").get(id) !== undefined;
  }

  remove(id: string): void {
    const row = this.db.prepare("DELETE FROM queued_messages WHERE id = ? RETURNING message_json").get(id) as Pick<Row, "message_json"> | undefined;
    if (row) this.keepFiles(JSON.parse(row.message_json) as SendMessage, Date.now());
  }

  /** What was waiting when the server last stopped, by session, in the order it was to go. */
  restore(): Map<string, QueuedMessage[]> {
    const rows = this.db.prepare("SELECT id, session_id, queued_at, message_json FROM queued_messages ORDER BY session_id, position, queued_at").all() as Row[];
    const queues = new Map<string, QueuedMessage[]>();
    for (const row of rows) {
      const queue = queues.get(row.session_id);
      if (queue) queue.push(restore(row)); else queues.set(row.session_id, [restore(row)]);
    }
    return queues;
  }

  private keepFiles(msg: SendMessage, until: number): void {
    const dir = tempAttachmentDir(this.home);
    for (const { path } of [...msg.attachments, ...(msg.tabs?.images ?? [])]) {
      if (dirname(path) === dir) void utimes(path, until / 1000, until / 1000).catch(() => {});
    }
  }
}
