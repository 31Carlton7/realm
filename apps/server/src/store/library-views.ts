import { agentViewStateJson, libraryViewPath, newId, type AgentViewKept, type AgentViewPlace, type AgentViewState, type LibraryEntry } from "@realm/contracts";
import type { Db } from "../db/database";
import { now } from "./rows";

/** A saved view's row as stored: what an undo puts back whole. */
export type LibraryViewRow = {
  id: string; profile_id: string; session_id: string | null; view_id: string; title: string; source: string;
  state_json: string | null; ts: number; updated_at: number;
};

export type LibraryViewSaved = { id: string; path: string; profileId: string };

const parse = (json: string | null): AgentViewState | null => {
  if (json === null) return null;
  try { const v: unknown = JSON.parse(json); return v && typeof v === "object" ? v as AgentViewState : null; } catch { return null; }
};

/**
 * Views saved to the Library (migration `libraryViewsMigration`). A saved view is a row, never a file: its
 * title, its source, the state it had when it was saved and has kept since, the session it came from while
 * that session exists, and when. It belongs to the profile whose space held the session, and every read by
 * place goes through that profile, so one profile's Library never lists another's.
 *
 * The copy's state is its own: `setState` writes this row alone, and the reply's state (`agent_views`)
 * is never read again after the save.
 */
export class LibraryViewsStore {
  constructor(private db: Db) {}

  private profileOf(sessionId: string): string | null {
    const row = this.db.prepare("SELECT sp.profile_id AS profile_id FROM sessions s JOIN spaces sp ON sp.id = s.space_id WHERE s.id = ?")
      .get(sessionId) as { profile_id: string } | undefined;
    return row?.profile_id ?? null;
  }

  /** Saves a copy, or finds the one saved before: the same view saved twice is one item. Null when the
   *  session is not in any profile's space. */
  save(p: AgentViewPlace & { title: string; source: string; state: AgentViewState | null }): LibraryViewSaved | null {
    const profileId = this.profileOf(p.sessionId);
    if (profileId === null) return null;
    const at = now();
    this.db.prepare(`INSERT INTO library_views (id, profile_id, session_id, view_id, title, source, state_json, ts, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (profile_id, session_id, view_id) DO NOTHING`)
      .run(newId(), profileId, p.sessionId, p.viewId, p.title, p.source, p.state === null ? null : agentViewStateJson(p.state), at, at);
    return this.find(p);
  }

  find(p: AgentViewPlace): LibraryViewSaved | null {
    const profileId = this.profileOf(p.sessionId);
    if (profileId === null) return null;
    const row = this.db.prepare("SELECT id FROM library_views WHERE profile_id = ? AND session_id = ? AND view_id = ?")
      .get(profileId, p.sessionId, p.viewId) as { id: string } | undefined;
    return row ? { id: row.id, path: libraryViewPath(row.id), profileId } : null;
  }

  byRef(id: string): AgentViewKept | null {
    const row = this.db.prepare("SELECT * FROM library_views WHERE id = ?").get(id) as LibraryViewRow | undefined;
    return row ? { ref: row.id, sessionId: null, viewId: null, title: row.title, source: row.source, kept: row.state_json !== null, saved: true } : null;
  }

  state(id: string): AgentViewState | null {
    const row = this.db.prepare("SELECT state_json FROM library_views WHERE id = ?").get(id) as { state_json: string | null } | undefined;
    return parse(row?.state_json ?? null);
  }

  /** False, and nothing written, for a view not saved or a state over the limit. */
  setState(id: string, state: AgentViewState): boolean {
    const json = agentViewStateJson(state);
    if (json === null) return false;
    return Number(this.db.prepare("UPDATE library_views SET state_json = ?, updated_at = ? WHERE id = ?").run(json, now(), id).changes) > 0;
  }

  clear(id: string): void {
    this.db.prepare("UPDATE library_views SET state_json = NULL, updated_at = ? WHERE id = ?").run(now(), id);
  }

  /** The profile's saved views among `ids`, taken out whole: what `put` gives back for an undo. */
  take(profileId: string, ids: readonly string[]): LibraryViewRow[] {
    if (ids.length === 0) return [];
    const rows = this.db.prepare(`SELECT * FROM library_views WHERE profile_id = ? AND id IN (${ids.map(() => "?").join(", ")}) ORDER BY ts DESC, id DESC`)
      .all(profileId, ...ids) as LibraryViewRow[];
    const drop = this.db.prepare("DELETE FROM library_views WHERE id = ?");
    for (const r of rows) drop.run(r.id);
    return rows;
  }

  /** Rows `take` took, back as they were: the same id, time and state. A session deleted since is not
   *  named again. */
  put(rows: readonly LibraryViewRow[]): void {
    const ins = this.db.prepare(`INSERT OR IGNORE INTO library_views (id, profile_id, session_id, view_id, title, source, state_json, ts, updated_at)
      VALUES (?, ?, (SELECT id FROM sessions WHERE id = ?), ?, ?, ?, ?, ?, ?)`);
    for (const r of rows) ins.run(r.id, r.profile_id, r.session_id, r.view_id, r.title, r.source, r.state_json, r.ts, r.updated_at);
  }

  entryOf(r: LibraryViewRow): LibraryEntry {
    const s = r.session_id === null ? undefined : this.db.prepare("SELECT title, agent_kind, space_id FROM sessions WHERE id = ?")
      .get(r.session_id) as { title: string; agent_kind: string | null; space_id: string } | undefined;
    return {
      id: r.id, sessionId: s ? r.session_id : null, spaceId: s?.space_id ?? null, kind: "view", path: libraryViewPath(r.id), name: r.title, ext: "", ts: r.ts,
      sessionTitle: s?.title ?? null, agentKind: s?.agent_kind ?? null,
    };
  }
}
