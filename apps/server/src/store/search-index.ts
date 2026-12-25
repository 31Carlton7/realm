import { statements, type Db } from "../db/database";

export type SearchIndexKind = "session" | "item";

/**
 * The one writer of `search_index`.
 *
 * `kind`, `ref` and `seq` are UNINDEXED columns of an FTS5 table, so `DELETE ... WHERE kind = ? AND
 * ref = ?` reads every row of the index to find a handful. `search_refs` is an ordinary table that
 * keeps each FTS row's rowid under its `(kind, ref)`, so a removal looks its rowids up there and
 * deletes them from the FTS table by rowid.
 *
 * The two tables change together or not at all, hence the savepoint (which nests in a caller's
 * transaction and is its own when there is none). FTS5 hands a deleted row's rowid out again, so a
 * `search_refs` row that outlived its FTS row would later delete some other text's row, and an FTS
 * row with no `search_refs` row is a search hit nothing can remove.
 */
export function searchIndex(db: Db) {
  const stmt = statements(db);
  const together = (fn: () => void): void => {
    stmt("SAVEPOINT search_index_write").run();
    try { fn(); } catch (e) {
      stmt("ROLLBACK TO search_index_write").run();
      stmt("RELEASE search_index_write").run();
      throw e;
    }
    stmt("RELEASE search_index_write").run();
  };
  return {
    /** Index `text` for `ref`. `seq` is the event a session's row came from, null for an item's title. */
    add(kind: SearchIndexKind, ref: string, text: string, seq: number | null = null): void {
      together(() => {
        const r = stmt("INSERT INTO search_index (text, kind, ref, seq) VALUES (?, ?, ?, ?)").run(text, kind, ref, seq);
        stmt("INSERT INTO search_refs (kind, ref, fts_rowid, seq) VALUES (?, ?, ?, ?)").run(kind, ref, r.lastInsertRowid, seq);
      });
    },
    /** Remove everything indexed for `ref`, or with `afterSeq` only its rows from later events. */
    remove(kind: SearchIndexKind, ref: string, afterSeq?: number): void {
      together(() => {
        if (afterSeq === undefined) {
          stmt("DELETE FROM search_index WHERE rowid IN (SELECT fts_rowid FROM search_refs WHERE kind = ? AND ref = ?)").run(kind, ref);
          stmt("DELETE FROM search_refs WHERE kind = ? AND ref = ?").run(kind, ref);
        } else {
          stmt("DELETE FROM search_index WHERE rowid IN (SELECT fts_rowid FROM search_refs WHERE kind = ? AND ref = ? AND seq > ?)").run(kind, ref, afterSeq);
          stmt("DELETE FROM search_refs WHERE kind = ? AND ref = ? AND seq > ?").run(kind, ref, afterSeq);
        }
      });
    },
  };
}
