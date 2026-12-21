import type { Db } from "../db/database";
import type { Browser } from "@realm/contracts";
import { now } from "./rows";

type Row = { id: string; space_id: string; url: string; title: string; favicon: string; incognito: number; created_at: number; updated_at: number };
const toBrowser = (r: Row): Browser => ({
  id: r.id, spaceId: r.space_id, url: r.url, title: r.title, favicon: r.favicon, incognito: r.incognito === 1, createdAt: r.created_at, updatedAt: r.updated_at,
});

export class BrowsersStore {
  constructor(private db: Db) {}
  insert(input: { id: string; spaceId: string; url: string; title: string; incognito: boolean }): Browser {
    const t = now();
    this.db.prepare("INSERT INTO browsers (id, space_id, url, title, incognito, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(input.id, input.spaceId, input.url, input.title, input.incognito ? 1 : 0, t, t);
    return { ...input, favicon: "", createdAt: t, updatedAt: t };
  }
  get(id: string): Browser | null {
    const r = this.db.prepare("SELECT * FROM browsers WHERE id = ?").get(id) as Row | undefined; return r ? toBrowser(r) : null;
  }
  /** A space's browser panes, oldest first — the `browser_list` tool's view (Plan 11 W3). */
  list(spaceId: string): Browser[] {
    return (this.db.prepare("SELECT * FROM browsers WHERE space_id = ? ORDER BY created_at").all(spaceId) as Row[]).map(toBrowser);
  }
  /** Every incognito pane, in every space: what a launch sweeps. */
  incognito(): Browser[] {
    return (this.db.prepare("SELECT * FROM browsers WHERE incognito = 1").all() as Row[]).map(toBrowser);
  }
  update(id: string, patch: { url?: string; title?: string; favicon?: string }): Browser | null {
    const cur = this.get(id); if (!cur) return null;
    this.db.prepare("UPDATE browsers SET url = ?, title = ?, favicon = ?, updated_at = ? WHERE id = ?")
      .run(patch.url ?? cur.url, patch.title ?? cur.title, patch.favicon ?? cur.favicon, now(), id);
    return this.get(id);
  }
  /** Idempotent, like TerminalsStore.delete. */
  delete(id: string): void {
    this.db.prepare("DELETE FROM browsers WHERE id = ?").run(id);
  }
}
