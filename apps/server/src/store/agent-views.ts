import { AGENT_VIEWS_PER_SESSION, agentViewStateJson, type AgentViewPlace, type AgentViewState } from "@realm/contracts";
import type { Db } from "../db/database";
import { now } from "./rows";

/**
 * Views the agent wrote that Realm keeps (migration `agentViewsMigration`): one row per view opened as a
 * tab or that saved state, never one per view drawn. Every read and write names the session as well as
 * the view, so one session's state is never served for another's view. Rows go with their session
 * (ON DELETE CASCADE), as `app_views` do.
 */
export type AgentViewRecord = { title: string; source: string; state: AgentViewState | null };

type Row = { title: string; source: string; state_json: string | null };

const parse = (json: string | null): AgentViewState | null => {
  if (json === null) return null;
  try { const v: unknown = JSON.parse(json); return v && typeof v === "object" ? v as AgentViewState : null; } catch { return null; }
};

export class AgentViewsStore {
  constructor(private db: Db) {}

  get(p: AgentViewPlace): AgentViewRecord | null {
    const row = this.db.prepare("SELECT title, source, state_json FROM agent_views WHERE session_id = ? AND id = ?").get(p.sessionId, p.viewId) as Row | undefined;
    return row ? { title: row.title, source: row.source, state: parse(row.state_json) } : null;
  }

  /** Makes the row, or touches it. The source is the agent's, kept so a tab draws without the message. */
  keep(p: AgentViewPlace & { title: string; source: string }): void {
    this.db.prepare(`INSERT INTO agent_views (session_id, id, title, source, state_json, updated_at) VALUES (?, ?, ?, ?, NULL, ?)
      ON CONFLICT (session_id, id) DO UPDATE SET title = excluded.title, source = excluded.source, updated_at = excluded.updated_at`)
      .run(p.sessionId, p.viewId, p.title, p.source, now());
    this.bound(p.sessionId);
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

  /** At most `AGENT_VIEWS_PER_SESSION` rows a session; the least recently touched go first. */
  private bound(sessionId: string): void {
    this.db.prepare(`DELETE FROM agent_views WHERE session_id = ? AND id NOT IN (
      SELECT id FROM agent_views WHERE session_id = ? ORDER BY updated_at DESC, rowid DESC LIMIT ?)`)
      .run(sessionId, sessionId, AGENT_VIEWS_PER_SESSION);
  }
}
