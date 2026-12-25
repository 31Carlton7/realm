import { BOARD_KEPT_MS, boardActor, boardState, prKey, type BoardChecks, type BoardRow, type BoardVerdict, type PrRef } from "@realm/contracts";
import type { Db } from "../db/database";
import { now } from "../store/rows";

/** What a row's owner or `next` is told, each once for a head, so a relaunch does not tell it again. */
export type BoardNews = "checks_failed" | "checks_finished" | "conflicts";
const TOLD: Record<BoardNews, string> = { checks_failed: "told_failed", checks_finished: "told_finished", conflicts: "told_conflicts" };

type Raw = {
  id: number; space_id: string; pr_owner: string | null; pr_repo: string | null; pr_number: number | null; title: string;
  owner_id: string | null; session_id: string | null; next_id: string | null; verdict: BoardVerdict | null; verdict_head: string | null;
  verdict_by: string | null; note: string | null; state: BoardRow["state"]; head_sha: string | null; draft: number; checks: BoardChecks;
  conflicts: number; failed_rounds: number; moved_at: number; created_at: number; closed_at: number | null;
};

const toRow = (r: Raw): BoardRow => ({
  id: r.id, spaceId: r.space_id, pr: r.pr_owner && r.pr_repo && r.pr_number ? { owner: r.pr_owner, repo: r.pr_repo, number: r.pr_number } : null,
  title: r.title, ownerId: r.owner_id, sessionId: r.session_id, next: r.next_id, verdict: r.verdict, verdictHead: r.verdict_head, verdictBy: r.verdict_by,
  note: r.note, state: r.state, headSha: r.head_sha, draft: r.draft === 1, checks: r.checks, conflicts: r.conflicts === 1, failedRounds: r.failed_rounds,
  movedAt: r.moved_at, createdAt: r.created_at, closedAt: r.closed_at,
});

export type BoardPatch = Partial<Omit<BoardRow, "id" | "spaceId" | "pr" | "sessionId" | "movedAt" | "createdAt" | "closedAt">>;

const COLUMNS: Record<keyof BoardPatch, string> = {
  title: "title", ownerId: "owner_id", next: "next_id", verdict: "verdict", verdictHead: "verdict_head", verdictBy: "verdict_by", note: "note",
  state: "state", headSha: "head_sha", draft: "draft", checks: "checks", conflicts: "conflicts", failedRounds: "failed_rounds",
};

/** The team board's rows (`team_board`), one per pull request in a space and one per piece of other work. */
export class BoardStore {
  /** `changed` hears the space of every row added or changed. */
  constructor(private readonly db: Db, private readonly clock: () => number = now, private readonly changed: (spaceId: string) => void = () => {}) {}

  get(id: number): BoardRow | null {
    const r = this.db.prepare("SELECT * FROM team_board WHERE id = ?").get(id) as Raw | undefined;
    return r ? toRow(r) : null;
  }

  /** A space's rows, oldest first: the open ones, or the ones closed in the last seven days too. */
  list(spaceId: string, closedToo = false): BoardRow[] {
    return (this.db.prepare("SELECT * FROM team_board WHERE space_id = ? AND (state = 'open' OR (? AND closed_at > ?)) ORDER BY id")
      .all(spaceId, closedToo ? 1 : 0, this.clock() - BOARD_KEPT_MS) as Raw[]).map(toRow);
  }

  byPr(spaceId: string, ref: PrRef): BoardRow | null {
    const r = this.db.prepare("SELECT * FROM team_board WHERE space_id = ? AND pr_key = ?").get(spaceId, prKey(ref)) as Raw | undefined;
    return r ? toRow(r) : null;
  }

  openPrs(): BoardRow[] {
    return (this.db.prepare("SELECT * FROM team_board WHERE pr_key IS NOT NULL AND state = 'open' ORDER BY id").all() as Raw[]).map(toRow);
  }

  add(input: { spaceId: string; pr: PrRef | null; title: string; ownerId: string | null; sessionId: string | null }): BoardRow {
    const t = this.clock();
    const { pr } = input;
    const { id } = this.db.prepare(`INSERT INTO team_board (space_id, pr_key, pr_owner, pr_repo, pr_number, title, owner_id, session_id, moved_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`)
      .get(input.spaceId, pr && prKey(pr), pr?.owner ?? null, pr?.repo ?? null, pr?.number ?? null, input.title, input.ownerId, input.sessionId, t, t) as { id: number };
    this.changed(input.spaceId);
    return this.get(id)!;
  }

  update(row: BoardRow, patch: BoardPatch): BoardRow {
    const sets: string[] = []; const vals: (string | number | null)[] = [];
    for (const [key, value] of Object.entries(patch) as [keyof BoardPatch, string | number | boolean | null | undefined][]) {
      if (value === undefined || value === row[key]) continue;
      sets.push(`${COLUMNS[key]} = ?`);
      vals.push(typeof value === "boolean" ? Number(value) : value);
    }
    if (sets.length === 0) return row;
    const after = { ...row, ...patch } as BoardRow;
    const t = this.clock();
    if (boardState(after) !== boardState(row) || boardActor(after) !== boardActor(row)) { sets.push("moved_at = ?"); vals.push(t); }
    if (after.state !== row.state) { sets.push("closed_at = ?"); vals.push(after.state === "open" ? null : t); }
    this.db.prepare(`UPDATE team_board SET ${sets.join(", ")} WHERE id = ?`).run(...vals, row.id);
    this.changed(row.spaceId);
    return this.get(row.id)!;
  }

  /** A session's open rows for the requests it opened. */
  openedBy(sessionId: string): BoardRow[] {
    return (this.db.prepare("SELECT * FROM team_board WHERE session_id = ? AND pr_key IS NOT NULL AND state = 'open' ORDER BY id").all(sessionId) as Raw[]).map(toRow);
  }

  /** Records that `kind` needs no more telling at `head`. */
  tell(id: number, kind: BoardNews, head: string): void {
    this.db.prepare(`UPDATE team_board SET ${TOLD[kind]} = ? WHERE id = ?`).run(head, id);
  }

  told(id: number, kind: BoardNews, head: string): boolean {
    return this.db.prepare(`SELECT 1 FROM team_board WHERE id = ? AND ${TOLD[kind]} = ?`).get(id, head) !== undefined;
  }

  /** Counts a failed round, once for a head. */
  countRound(row: BoardRow): BoardRow {
    this.db.prepare("UPDATE team_board SET failed_rounds = failed_rounds + 1, round_head = ? WHERE id = ? AND round_head IS NOT ?").run(row.headSha, row.id, row.headSha);
    return this.get(row.id)!;
  }

  /** Drops the rows that closed more than seven days ago. */
  sweep(): void {
    this.db.prepare("DELETE FROM team_board WHERE state != 'open' AND closed_at <= ?").run(this.clock() - BOARD_KEPT_MS);
  }
}
