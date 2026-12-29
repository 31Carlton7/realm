import { z } from "zod";
import { PrRefSchema } from "./code-review";
import { MemoryPressureSchema } from "./resources";
import { AgentKindSchema, IdSchema, SessionSchema } from "./entities";
import { SessionEventSchema } from "./session-events";
import { SkillIdSchema } from "./skills";
import { AskAnswersSchema } from "./ui-ask";

/**
 * `agent_run`'s constraints (Plan 13 W1) — every field optional, and each one only ever NARROWS what
 * the child would otherwise get:
 *
 * - `agentKind` picks the child's agent; omitted, the child keeps the caller's kind (with the same
 *   skills-injection fallback `browser_agent_run` uses).
 * - `environmentId` runs the child in an EXISTING environment of the caller's space (a worktree the
 *   parent already made, the primary, a project checkout). Same-space is enforced server-side.
 * - `newWorktree` creates a fresh worktree via Plan 7's seam — `true` titles it from the goal's first
 *   words, a string titles it verbatim. Mutually exclusive with `environmentId` (enforced in the
 *   service, where the refusal can be worded properly).
 * - `base` is what that worktree starts from: a branch, tag or commit. Omitted, the latest main branch,
 *   or the space's folder when it has commits of its own. Refused without `newWorktree`.
 * - `permissionMode` requests a mode for the child; the service caps it at min(parent's, requested)
 *   and `bypassPermissions` is never granted — a requested bypass degrades to `default`, stated in
 *   the tool result.
 * - `maxTurns` scales the settle deadline (there is no adapter seam that counts turns — this is a
 *   time budget, stated honestly in the tool description); `timeoutMs` overrides it wholesale.
 * - `skills` narrows the child's skill set to a SUBSET of the space's enabled skills; an id that is
 *   not enabled-and-valid in the space refuses the whole call loudly.
 * - `model` puts the child on a model by the name a person uses for it ("GPT-6 Luna", "Fable",
 *   "Opus 5.5", or an id). The server resolves it against the models the agents on this Mac reported
 *   (`delegation/models.ts`) to the harness that runs it, so it needs no `agentKind` beside it; with
 *   one, the name is looked up on that harness alone. Omitted, the child runs on its parent's model
 *   when it runs on its parent's harness, and on the harness's default otherwise.
 */
export const AgentRunConstraintsSchema = z.object({
  agentKind: AgentKindSchema.optional(),
  model: z.string().trim().min(1).max(120).optional(),
  environmentId: IdSchema.optional(),
  newWorktree: z.union([z.boolean(), z.string().min(1).max(80)]).optional(),
  base: z.string().trim().min(1).max(200).optional(),
  /** Both read-only modes are requestable: they are the two most restrictive things a parent can ask
   *  a child to be, and leaving one out of the enum refuses the constraint outright rather than
   *  tightening. `MODE_RANK` ranks them equal — see `delegation/dispatch.ts`. The grant is
   *  min(parent, requested), so `bypassPermissions` is granted only to the child of a parent already
   *  in it, and an omitted mode is the parent's own. */
  permissionMode: z.enum(["plan", "ask", "default", "acceptEdits", "bypassPermissions"]).optional(),
  maxTurns: z.number().int().min(1).max(200).optional(),
  timeoutMs: z.number().int().min(5_000).max(3_600_000).optional(),
  skills: z.array(SkillIdSchema).max(50).optional(),
});
export type AgentRunConstraints = z.infer<typeof AgentRunConstraintsSchema>;

/** `agent_send`: a lead adds to one of its own sub-agents' task, or changes its course. A child that
 *  has finished starts a new turn with its context kept, on a fresh budget (`timeoutMs`, or the one it
 *  started with). */
export const AgentSendArgsSchema = z.object({
  handle: IdSchema,
  message: z.string().trim().min(1).max(20_000),
  /** auto: steer a running turn, start an idle child. queue: wait for the current turn to end. */
  mode: z.enum(["auto", "queue", "steer"]).default("auto"),
  timeoutMs: z.number().int().min(5_000).max(3_600_000).optional(),
});

/** `agent_stop`: a lead stops one of its own sub-agents, and every sub-agent that one started. */
export const AgentStopArgsSchema = z.object({
  handle: IdSchema,
  /** Shown on the child's card and in its report: "Stopped by its lead: <reason>". */
  reason: z.string().trim().min(1).max(200).optional(),
});

/**
 * How deep delegation may nest. A root session (one nobody delegated) is depth 0; the child it
 * spawns is depth 1, and at the depth limit the `agent_run` family disappears from the toolset.
 *
 * **Sub-agents can start their own** (`SUBAGENTS_NEST_KEY`, on unless the person turns it off): any
 * `agent_run` child may start sub-agents, with no depth limit. Realm warns instead of refusing — on
 * memory, plan use, depth and the size of the tree (`strainWords`) — and the machine-paced line
 * (`agentsAtOnce`) holds back starts past what the Mac runs at once. Off is the earlier rule, one
 * orchestrator per tree: only the main session starts sub-agents, `MAX_DELEGATION_DEPTH` levels deep.
 *
 * Neither applies to the other two delegated shapes. A browser-agent child and a reviewer child stay
 * depth-1: a reviewer that can spawn workers is no longer read-only in any sense the human's ship
 * decision can rely on, and that is a safety line, not a budget.
 */
export const MAX_DELEGATION_DEPTH = 1;
export const SUBAGENTS_NEST_KEY = "agents.subagentsNest";
export const SUBAGENTS_NEST_DEFAULT = true;

/** The depth limit the setting comes to: none while sub-agents may start their own. */
export function delegationDepth(nest: unknown): number {
  return (typeof nest === "boolean" ? nest : SUBAGENTS_NEST_DEFAULT) ? Number.POSITIVE_INFINITY : MAX_DELEGATION_DEPTH;
}

/**
 * What one more sub-agent of a session adds to: the open runs in its tree, how deep it would sit, the
 * Mac's memory and the plan it spends from. Realm warns on these rather than refusing a sub-agent:
 * `words` is the warning, or null when there is nothing to say. The spawn result carries it to the
 * agent, and `delegation.changed` to the session's Agents tab.
 */
export const DelegationStrainSchema = z.object({
  treeRunning: z.number().int().nonnegative(),
  depth: z.number().int().positive(),
  memory: MemoryPressureSchema,
  plan: z.object({ label: z.string(), percent: z.number() }).nullable(),
  words: z.string().nullable(),
});
export type DelegationStrain = z.infer<typeof DelegationStrainSchema>;

/**
 * How a delegated run ended — the delegation engine's settle vocabulary, stated once so the engine
 * and `session.agentSettled` cannot describe the same ending two ways (`ReviewOutcomeSchema` is the
 * persisted twin, and the engine's `SettledRun` is typed off this one, so a new ending that reached
 * the engine without reaching the verdict would fail to compile rather than fail to parse).
 *
 * - `done` — the child's turn ended with a report: its last status was idle and it had said something.
 * - `stopped` — a person stopped the child itself, mid-turn: it went idle with the adapter's
 *   `interrupted` mark on that status, holding whatever it had said so far. Only as good as that mark —
 *   an adapter that does not set it reports a stopped turn as `done`.
 * - `interrupted` — the delegating session was interrupted, and the run was cancelled with it.
 * - `timeout` — the child ran past its budget and was interrupted.
 * - `failed` — the child's session errored or ended before it finished.
 * - `gone` — the child's session was deleted mid-run.
 */
export const DelegationOutcomeSchema = z.enum(["done", "stopped", "interrupted", "timeout", "failed", "gone"]);
export type DelegationOutcome = z.infer<typeof DelegationOutcomeSchema>;

export const DelegationGroupSchema = z.object({
  id: IdSchema,
  status: z.enum(["waiting", "ready", "delivering", "retry", "delivered"]),
  startedAt: z.number().int(),
  completedAt: z.number().int().nullable(),
  elapsedMs: z.number().int().nonnegative(),
  members: z.array(z.object({
    sessionId: IdSchema,
    title: z.string(),
    outcome: DelegationOutcomeSchema.nullable(),
    summary: z.string().nullable(),
    /** One plain sentence with the result, after any verdict line. Absent from groups stored before it. */
    takeaway: z.string().nullable().optional(),
    /** The paths the report names in its realm-file block. */
    files: z.array(z.string()).optional(),
    /** The pull request the report links to; absent when it links none. Its status is `codeReview.watch`'s. */
    pr: PrRefSchema.optional(),
    /** From when the child began, not when it joined the line, to its settle; null while it runs. */
    elapsedMs: z.number().int().nonnegative().nullable().optional(),
  })),
});
export type DelegationGroup = z.infer<typeof DelegationGroupSchema>;

/** One member's whole report, fetched when someone opens it rather than sent with every group. */
export const DelegationReportSchema = z.object({
  text: z.string().nullable(),
  takeaway: z.string().nullable(),
  files: z.array(z.string()),
  pr: PrRefSchema.optional(),
});
export type DelegationReport = z.infer<typeof DelegationReportSchema>;

/**
 * A run the delegation engine is holding open for a parent session, as the renderer reads it.
 *
 * Deliberately thin. The child is a REAL session, so its title, agent, status and space already
 * reach the renderer through the session row and the ordinary status stream; copying any of that
 * here would put a second description of the same thing on the wire, free to drift. What is left is
 * exactly what only the engine's in-memory registry knows — that this parent is waiting on this
 * session, since when, and under which of the two waits.
 */
export const DelegatedRunSchema = z.object({
  sessionId: IdSchema,
  startedAt: z.number().int(),
  /** True while the parent is free to keep working — an `agent_start` it has not collected yet.
   *  False means the parent is blocked inside the delegation call at this moment. */
  detached: z.boolean(),
  /** False when the target is a PEER the parent merely asked a question of (`agent_ask`) rather than
   *  a child it spawned. A peer was doing its own work before the question and is not the parent's
   *  to stop, so calling it a sub-agent would be wrong in both directions. */
  owned: z.boolean(),
  /** Its place in line, from 1, while it waits for the Mac: as many sub-agents are working as the
   *  machine runs at once, and its goal has not gone out. Absent once it has begun. */
  place: z.number().int().positive().optional(),
});
export type DelegatedRun = z.infer<typeof DelegatedRunSchema>;

const DelegatedProgressSchema = z.object({
  seq: z.number().int().positive(),
  done: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type DelegatedProgress = z.infer<typeof DelegatedProgressSchema>;

/**
 * One of a session's sub-agents, as the lead's Agents tab lists it.
 *
 * The child's own session row rides along whole — harness, model, title and status are the ROW's and
 * are not copied out of it — beside what only the delegation knows: the task it was handed, when its
 * run began and how it ended. `outcome` is null while the run is going and for a child whose run was
 * never recorded (a browser agent's, a reviewer's: their tools keep no ledger), which the tab reads
 * off the session's status instead.
 *
 * `report` and `activity` are read off the child's transcript at the moment of asking — its last
 * word, and the newest event that says what it was doing — so a tab opened after a relaunch has
 * something true to say about a child that finished yesterday. While the tab is up, the live event
 * stream every window already receives keeps both current.
 */
export type DelegatedChild = {
  session: z.infer<typeof SessionSchema>;
  goal: string | null;
  startedAt: number;
  settledAt: number | null;
  outcome: DelegationOutcome | null;
  report: string | null;
  activity: z.infer<typeof SessionEventSchema> | null;
  progress?: DelegatedProgress;
  note?: string;
  budgetMs?: number | null;
  working?: { ms: number; at: number } | null;
  children?: DelegatedChild[];
  openRequests?: OpenChildRequest[];
};
export const DelegatedChildSchema: z.ZodType<DelegatedChild, z.ZodTypeDef, unknown> = z.lazy(() => z.object({
  session: SessionSchema,
  goal: z.string().nullable(),
  startedAt: z.number().int(),
  settledAt: z.number().int().nullable(),
  outcome: DelegationOutcomeSchema.nullable(),
  report: z.string().nullable(),
  activity: SessionEventSchema.nullable(),
  progress: DelegatedProgressSchema.optional(),
  /** Why Realm stopped this child itself — "Stopped when the session that started it went to Plan…".
   *  Absent when nobody but the user stopped it. */
  note: z.string().optional(),
  /** The budget of working time it was given; null on a record from before budgets were kept, and
   *  for a child whose tool keeps no ledger. */
  budgetMs: z.number().nullable().optional(),
  /** How much of that budget it has spent, as of `at` — the time waiting on the user is not charged.
   *  Settled, it is the final figure. */
  working: z.object({ ms: z.number(), at: z.number() }).nullable().optional(),
  /** The sub-agents this one started, and theirs, at every depth. */
  children: z.array(DelegatedChildSchema).optional(),
  /** The cards it is waiting on, and whether its lead may answer each (`leadAnswerable`). */
  openRequests: z.array(z.object({ requestId: z.string(), title: z.string(), leadAnswerable: z.boolean() })).optional(),
}));

/** Where a page of a lead's sub-agents ends (`delegation.children`): the last child it held, by when
 *  it was made and, for two made in the same millisecond, its id. */
export const ChildrenCursorSchema = z.object({ createdAt: z.number().int(), id: IdSchema });
export type ChildrenCursor = z.infer<typeof ChildrenCursorSchema>;
/** The page `delegation.children` reads when it is not told: the newest few, which is what a lead's
 *  prompter row and the tail of its transcript show. */
export const CHILDREN_PAGE = 20;

/**
 * A model the Agents tab's composer offers: one per MODEL, with the harness a delegation to it would
 * take and whether that harness can run right now.
 *
 * The server's own resolution produces it (`delegation/models.ts`), so the name the composer writes
 * into its instruction is a name `constraints.model` resolves to this very route. A list built in the
 * renderer would be a second opinion about the same question, and the day the two disagreed the
 * composer would offer a model the tool then refused.
 */
export const DelegableModelSchema = z.object({
  key: z.string(),
  label: z.string(),
  kind: AgentKindSchema,
  id: z.string(),
  ready: z.boolean(),
});
export type DelegableModel = z.infer<typeof DelegableModelSchema>;

/** How long a teammate's "Help with…" may be. One line in the picker: a task that needs a page is one
 *  to give the session's own agent, which splits work for a living. */
export const TEAMMATE_BRIEF_MAX = 500;

/**
 * A teammate the user adds from the prompter's "+": an agent started beside the session as its
 * sub-agent, by the same path `agent_start` takes, with the person rather than the agent asking.
 *
 * Every field but the session is optional. No `agentKind` is the session's own harness, and no
 * `model` the session's own model on it (`agent_start`'s rule for a model left out); no brief is
 * "help where you can". `newWorktree` is the one choice of checkout the picker offers: false is the
 * session's own folder, true a fresh worktree beside it.
 */
export const AddTeammateSchema = z.object({
  sessionId: IdSchema,
  agentKind: AgentKindSchema.optional(),
  model: z.string().trim().min(1).max(120).optional(),
  brief: z.string().trim().max(TEAMMATE_BRIEF_MAX).optional(),
  newWorktree: z.boolean().default(false),
});
export type AddTeammate = z.input<typeof AddTeammateSchema>;

/** What a lead's sub-agent is dismissed by: a delegated child's session id, or the launching call's id
 *  for one its own harness runs in-process. Bounded, because it is a key a client writes. */
export const SubagentIdSchema = z.string().min(1).max(120);

/** One card a sub-agent is waiting on, as its lead's Agents tab lists it. */
export type OpenChildRequest = { requestId: string; title: string; leadAnswerable: boolean };

/** `agent_reply`: a lead answers a card one of its own sub-agents is waiting on. One time only: it
 *  never writes an "always allow" rule. */
export const AgentReplyArgsSchema = z.object({
  handle: IdSchema,
  requestId: z.string().min(1),
  /** For a question card: the answers, keyed as the card's questions are. */
  answers: AskAnswersSchema.optional(),
  /** For a plan or a permission: allow or deny. A question is "allow" with answers. */
  decision: z.enum(["allow", "deny"]).default("allow"),
  /** Shown to the child and on the card: why the lead answered this way. */
  note: z.string().trim().max(500).optional(),
});
export type AgentReplyArgs = z.infer<typeof AgentReplyArgsSchema>;
