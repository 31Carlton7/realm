import { z } from "zod";
import { IdSchema } from "./ids";

/** `session_fork`: a new session with a new worktree at a session's current files, its conversation
 *  carried as text. */
export const SessionForkArgsSchema = z.object({
  /** Default: the calling session. Must be in this space. */
  sessionId: IdSchema.optional(),
  title: z.string().trim().min(1).max(40).optional(),
  /** The first message for the fork. Omitted, nothing runs until someone writes to it. */
  prompt: z.string().trim().min(1).max(8_000).optional(),
  /** Another model, by name, as agent_start takes it. */
  model: z.string().trim().min(1).max(120).optional(),
}).strict();
export type SessionForkArgs = z.infer<typeof SessionForkArgsSchema>;

/** `session_merge_back`: a fork's or side chat's result, brought back to the session it came from. */
export const SessionMergeBackArgsSchema = z.object({
  /** The fork (or side chat) whose result is being brought back. Default: the calling session. */
  sessionId: IdSchema.optional(),
  /** What to bring back: the finding, the decision, the branch name. Not the raw transcript. */
  summary: z.string().trim().min(1).max(8_000),
}).strict();
export type SessionMergeBackArgs = z.infer<typeof SessionMergeBackArgsSchema>;
