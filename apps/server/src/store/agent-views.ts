import { AGENT_VIEWS_PER_SESSION, agentViewStateJson, newId, type AgentViewKept, type AgentViewPlace, type AgentViewState } from "@realm/contracts";
import type { Db } from "../db/database";
import { now } from "./rows";

/**
 * Views the agent wrote that Realm keeps (migration `agentViewsMigration`): one row per view opened as a
 * tab or that saved state, never one per view drawn. Every read and write by place names the session as
 * well as the view, so one session's state is never served for another's view. A row's `ref` is a ULID
 * of its own, the refId of its tab. Rows go with their session (ON DELETE CASCADE), as `app_views` do.
 */
export type AgentViewRecord = { ref: string; title: string; source: string; state: AgentViewState | null };

type Row = { session_id: string; id: string; ref: string; title: string; source: string; state_json: string | null };

/** A stored state, or null for none or one that no longer parses. */
export const parseViewState = (json: string | null): AgentViewState | null => {
  if (json === null) return null;
  try { const v: unknown = JSON.parse(json); return v && typeof v === "object" ? v as AgentViewState : null; } catch { return null; }
};

export class AgentViewsStore {
  constructor(private db: Db) {}

  get(p: AgentViewPlace): AgentViewRecord | null {
    const row = this.db.prepare("SELECT * FROM agent_views WHERE session_id = ? AND id = ?").get(p.sessionId, p.viewId) as Row | undefined;
    return row ? { ref: row.ref, title: row.title, source: row.source, state: parseViewState(row.state_json) } : null;
  }

  byRef(ref: string): AgentViewKept | null {
    const row = this.db.prepare("SELECT * FROM agent_views WHERE ref = ?").get(ref) as Row | undefined;
    return row ? { ref: row.ref, sessionId: row.session_id, viewId: row.id, title: row.title, source: row.source, kept: row.state_json !== null } : null;
  }

  /** Makes the row, or touches it, and returns its ref. The source is the agent's, kept so a tab draws
   *  without the message. */
  keep(p: AgentViewPlace & { title: string; source: string }): string {
    this.db.prepare(`INSERT INTO agent_views (session_id, id, ref, title, source, state_json, updated_at) VALUES (?, ?, ?, ?, ?, NULL, ?)
      ON CONFLICT (session_id, id) DO UPDATE SET title = excluded.title, source = excluded.source, updated_at = excluded.updated_at`)
      .run(p.sessionId, p.viewId, newId(), p.title, p.source, now());
    this.bound(p.sessionId);
    return this.get(p)!.ref;
  }

  /** False, and nothing written, for a view not kept yet or a state over the limit. */
  save(p: AgentViewPlace, state: AgentViewState): boolean {
    const json = agentViewStateJson(state);
    if (json === null) return false;
    const r = this.db.prepare("UPDATE agent_views SET state_json = ?, updated_at = ? WHERE session_id = ? AND id = ?").run(json, now(), p.sessionId, p.viewId);
    return Number(r.changes) > 0;
  }

  clear(p: AgentViewPlace): void {
    this.db.prepare("UPDATE agent_views SET state_json = NULL, updated_at = ? WHERE session_id = ? AND id = ?").run(now(), p.sessionId, p.viewId);
  }

  /** At most `AGENT_VIEWS_PER_SESSION` rows a session; the least recently touched go first, and one whose
   *  tab is open goes last, so a tab is not left with nothing to draw. */
  private bound(sessionId: string): void {
    this.db.prepare(`DELETE FROM agent_views WHERE session_id = ? AND id NOT IN (
      SELECT id FROM agent_views v WHERE session_id = ?
      ORDER BY EXISTS (SELECT 1 FROM items i WHERE i.kind = 'app-view' AND i.archived = 0 AND i.ref_id = v.ref) DESC, updated_at DESC, rowid DESC LIMIT ?)`)
      .run(sessionId, sessionId, AGENT_VIEWS_PER_SESSION);
  }
}
