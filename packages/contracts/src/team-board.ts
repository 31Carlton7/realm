import { z } from "zod";
import type { PrRef } from "./code-review";

/**
 * The team board: one row per piece of a space's work, so its state is read in one place rather than
 * sent round in messages. Realm fills in what it can see of a pull request, and agents add who acts
 * next, a verdict and a note.
 */

export const TEAM_BOARD_TOOL = "team_board";
export const TEAM_BOARD_UPDATE_TOOL = "team_board_update";

/** Who acts next when it is nobody on the team. */
export const BOARD_PERSON = "person";
/** How long a merged, closed or done row is kept. */
export const BOARD_KEPT_MS = 7 * 24 * 60 * 60 * 1000;

export type BoardVerdict = "ready" | "needs fixes";
export type BoardChecks = "none" | "running" | "failed" | "passed";

export type BoardRow = {
  id: number;
  spaceId: string;
  /** Null: work with no pull request. */
  pr: PrRef | null;
  title: string;
  /** A teammate's id. */
  ownerId: string | null;
  /** The session that opened the pull request. */
  sessionId: string | null;
  /** A teammate's id, or `BOARD_PERSON`. */
  next: string | null;
  verdict: BoardVerdict | null;
  /** The head the verdict was given at, and who gave it, in words. */
  verdictHead: string | null;
  verdictBy: string | null;
  note: string | null;
  state: "open" | "merged" | "closed" | "done";
  headSha: string | null;
  draft: boolean;
  checks: BoardChecks;
  conflicts: boolean;
  /** Heads whose checks failed since its checks last passed. */
  failedRounds: number;
  /** When what the row says, or who acts next, last changed. */
  movedAt: number;
  createdAt: number;
  closedAt: number | null;
};

/** Whether the row's verdict is about a commit that is no longer the newest. It may name one by its first characters. */
export const verdictStale = (r: Pick<BoardRow, "verdict" | "verdictHead" | "headSha">): boolean =>
  r.verdict !== null && r.verdictHead !== null && r.headSha !== null && !r.headSha.startsWith(r.verdictHead);

/** Where a row stands, in a word or two. */
export function boardState(r: BoardRow): string {
  if (r.state !== "open") return r.state;
  if (r.checks === "failed") return "checks failed";
  if (r.conflicts) return "conflicts";
  const verdict = verdictStale(r) ? null : r.verdict;
  if (verdict === "needs fixes") return "needs fixes";
  if (r.checks === "running") return "checks running";
  if (r.draft) return "draft";
  if (verdict === "ready") return r.pr ? "ready to merge" : "ready";
  if (r.checks === "passed") return "checks passed";
  return "open";
}

/** Who has to act now: the owner while the checks fail or the branch conflicts, else whoever is next. */
export function boardActor(r: BoardRow): string | null {
  if (r.state !== "open") return null;
  if (r.checks === "failed" || r.conflicts) return r.ownerId ?? r.next;
  return r.next;
}

export const TeamBoardArgsSchema = z.object({ filter: z.enum(["mine", "next", "all"]).optional() }).strict();

const handle = z.string().trim().min(1).max(60);
export const TeamBoardUpdateArgsSchema = z.object({
  row: z.number().int().positive().optional(),
  pr: z.union([z.string().trim().min(1).max(300), z.number().int().positive()]).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  owner: handle.optional(),
  next: handle.nullable().optional(),
  verdict: z.enum(["ready", "needs fixes"]).nullable().optional(),
  head: z.string().trim().regex(/^[0-9a-f]{7,40}$/i, "a commit sha, at least 7 characters").optional(),
  note: z.string().trim().max(300).nullable().optional(),
  done: z.boolean().optional(),
}).strict();
export type TeamBoardUpdateArgs = z.infer<typeof TeamBoardUpdateArgsSchema>;
