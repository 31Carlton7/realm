import { z } from "zod";
import { AGENT_META, AGENT_SUPPORTS_PERMISSION_MODES, AgentKindSchema, AgentRunConstraintsSchema, AgentSendArgsSchema, AgentStopArgsSchema, SUBAGENTS_NEST_KEY, delegationDepth, type AgentKind, type AgentRunConstraints, type DelegableModel, type DelegationOutcome, type MemoryPressure, type PlanLimits, type Session } from "@realm/contracts";
import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { fenceAgentOutput, sessionLink } from "@realm/contracts";
import { placeInLine } from "@realm/view";
import { childPermissionMode, cleanupWorktree, errorMessage, modeLabel, rank, resolveAgentKind, resolveEnvironment, resolveSkillSubset, startSentence, taskName, type ChildMode, type EnvironmentChoice, type EnvironmentDeps } from "./dispatch";
import type { ProviderCallContext } from "../mcp/gateway";
import { clip, err, ok } from "../mcp/tool-result";
import type { RpcServer } from "../rpc/server";
import type { ItemsStore } from "../store/items";
import { NotFoundError } from "../store/rows";
import { GIT_DIFF_FLAGS, gitCapture, type GitRun } from "../workspace/git-exec";
import { HOW_TO_ANSWER, goesTogether, listMessages } from "../sessions/inbox";
import { commitOf, workBase } from "../workspace/main-branch";
import { isFromSomeone, type SessionService } from "../sessions/service";
import type { SkillsService } from "../skills/service";
import type { DeferredDelegation } from "./deferred";
import type { ChildRequests } from "./requests";
import { editedPaths, neverBegan, workingMs, type ActiveRun, type DelegationEngine, type SettledRun, type WorktreeFiles } from "./engine";
import { planStrain, strainWords, type Strain } from "./strain";
import { defaultModelLabel, delegableModels, modelMenu, resolveModelName, type ModelResolution, type ProbedAgent } from "./models";

export const AGENT_RUN_TOOL_NAME = "agent_run";
export const AGENT_START_TOOL_NAME = "agent_start";
export const AGENT_WAIT_TOOL_NAME = "agent_wait";
export const AGENT_STATUS_TOOL_NAME = "agent_status";
export const AGENT_SEND_TOOL_NAME = "agent_send";
export const AGENT_STOP_TOOL_NAME = "agent_stop";

/** The names as one list — the provider's tool filter and the depth-budget refusals both need
 *  "is this one of the delegation tools", and two hand-written lists is how they drift apart. */
export const AGENT_RUN_FAMILY = [AGENT_RUN_TOOL_NAME, AGENT_START_TOOL_NAME, AGENT_WAIT_TOOL_NAME, AGENT_STATUS_TOOL_NAME, AGENT_SEND_TOOL_NAME, AGENT_STOP_TOOL_NAME] as const;

/** The persisted mark of an `agent_run` child session — same posture as `browserAgent.child:` (in
 *  the settings KV, Realm's own DB) so a child that survives a server restart is STILL excluded from
 *  delegation when resumed. Keyed by the child's session id; removed only when that session is
 *  deleted. */
const childKey = (sessionId: string): string => `agentRun.child:${sessionId}`;

/** Settle budget when `timeoutMs` is not given: a base for model latency plus a slice per allowed
 *  "turn" (`maxTurns` — a TIME scale, stated honestly: no adapter seam counts turns). The defaults
 *  give 60s + 20×30s = 11 minutes, roomier than the browser agent's because a general task edits
 *  files and runs commands rather than clicking one page. */
const DEFAULT_MAX_TURNS = 20;
const DEFAULT_TIMEOUTS = { baseMs: 60_000, perTurnMs: 30_000, pollMs: 250 };

/** How long a child whose budget ran out has to write its report before it is interrupted. On Claude
 *  the request first stops the turn it is in (up to 10s to settle), and a turn on a long context takes
 *  5–9s to its first token; a report of a page or two takes 20–40s more. Ninety seconds covers that
 *  with room, and costs at most a minute and a half for a child that ignores the request. */
const DEFAULT_GRACE_MS = 90_000;

type Timeouts = { baseMs: number; perTurnMs: number; pollMs: number; graceMs?: number };

/** How old a model list may be and still be trusted to say a name does not exist. The probe's own
 *  TTL is thirty seconds because it answers "is this agent signed in"; a catalog answers a slower
 *  question, and ten minutes is far inside how often a vendor ships a model. */
const CATALOG_MAX_AGE_MS = 10 * 60_000;

/** What `agentRun.child:<id>` stores. `skills: null` = no narrowing (the space's full enabled set).
 *
 *  `depth` is how far down the delegation tree this child sits (its parent's depth + 1, so a child of
 *  a root session is 1). It is PERSISTED rather than recomputed by walking `parentSessionId` upwards:
 *  a parent can be deleted while its child runs on, and a depth that silently resets to 1 when an
 *  ancestor disappears would hand a grandchild a fresh budget. Records written before this field
 *  existed parse as depth 1 — the depth every child had under the old flat rule.
 *
 *  `startedAt`, `settledAt` and `outcome` are what the lead's Agents tab reads after the engine has
 *  forgotten the run: the registry is in memory and a run leaves it once collected, but "this one
 *  timed out" is still the thing a person coming back wants to know. Absent on records from before
 *  they existed, and `settledAt`/`outcome` absent until the run settles. */
export type AgentChildRecord = {
  parentSessionId: string;
  goal: string;
  skills: string[] | null;
  depth: number;
  startedAt?: number;
  /** Its goal has not gone out: it is waiting for the Mac. Gone once it begins. */
  waiting?: true;
  settledAt?: number;
  outcome?: DelegationOutcome;
  /** The mode the child was born in, and how it came to be: the audit trail for "why is this agent in
   *  Full access". `requested` is absent when the caller named none. Absent on records from before
   *  children inherited their lead's mode. */
  mode?: { requested?: string; granted: string; inherited: boolean };
  /** The budget of working time it was given, and — once settled — how much of it it spent. Absent on
   *  records from before the Agents tab showed them. */
  budgetMs?: number;
  workedMs?: number;
  /** Why Realm stopped this child itself, when it did: said on its card and in the lead's report in
   *  place of "stopped by the user". Absent for every child nobody but the user stopped. */
  stopNote?: string;
  /** How many messages its lead has sent it with `agent_send`. */
  sends?: number;
};

/** A lead that sends one child more than this many messages inside the window is warned, not refused. */
const SENDS_BEFORE_WARNING = 5;
const SEND_WINDOW_MS = 2 * 60_000;

/** How many changed files a report names before it says how many more there are. */
const FILES_LISTED = 40;

/** How much of a cut-short child's last message `agent_wait` and `agent_run` hand back by default. */
const LAST_MESSAGE_CHARS = 4_000;

const RunArgs = z.object({
  goal: z.string().min(1).max(8000),
  /** The caller's short name for the task — the child's title and its worktree's branch. */
  title: z.string().trim().min(1).max(40).optional(),
  constraints: AgentRunConstraintsSchema.optional(),
  /** agent_run only: hand back everything a cut-short child said, not just its last message. */
  full: z.boolean().optional(),
});

/**
 * `agent_wait`'s arguments.
 *
 * `handles` omitted means "everything this session started" — an agent that lost track of its handles
 * is never stuck holding uncollectable children.
 *
 * `timeoutMs` bounds the LISTENING, not the children: it defaults generously (15 minutes) and giving
 * up on it leaves every child running under the budget its own `agent_start` set. That asymmetry is
 * stated in the tool description too, because "timed out" reading as "stopped" is the one
 * misunderstanding that would make a parent spawn a duplicate of a child still doing the work.
 */
const WaitArgs = z.object({
  handles: z.array(z.string().min(1)).min(1).optional(),
  mode: z.enum(["all", "any"]).default("all"),
  timeoutMs: z.number().int().min(1_000).max(3_600_000).default(900_000),
  /** Return early when the person or another session messages the waiting session. False is the old
   *  wait, which hears nothing until its agents finish or it times out. */
  returnOnMessage: z.boolean().default(true),
  full: z.boolean().default(false),
  deferred: z.boolean().default(false),
});

type SettingsLike = { get(key: string): unknown; getMany(keys: readonly string[]): Map<string, unknown>; set(key: string, value: unknown): void };

/**
 * Plan 13 W1: `agent_run` — general task delegation, `browser_agent_run`'s proven shape opened up to
 * ANY task. Same bones (a delegated child is a REAL, visible Realm session in the caller's space;
 * the shared `DelegationEngine` owns the settle/drain and the one-run-per-parent registry), with the
 * two deliberate differences the plan names:
 *
 *   - **Full toolset.** An `agent_run` child gets its space's NORMAL session surface — the space's
 *     effective MCP servers and skills (Plan 12 scoping), its own environment — via the gateway's
 *     exclude-mode toolset (`{ exclude: ["realm-agent"] }`): everything minus the delegation
 *     provider itself, which is the gateway half of depth-1. `constraints.skills` NARROWS the skill
 *     set (subset of enabled; unknown ids refuse the whole call loudly) through
 *     `SkillsService.injectionFor`'s `narrow` seam — per-session staged, never touching the space's
 *     shared stage.
 *   - **An environment of its own.** `constraints.environmentId` runs the child in an existing
 *     environment (same-space, guarded here AND in `SessionsStore.create`); `newWorktree` creates
 *     one through Plan 7's `EnvironmentService.createWorktree`; neither means the space primary.
 *     The child session is BORN with it (`sessions.create`'s `environmentId`) — no rebind dance.
 *
 * **The mode.** A child runs in its lead's mode, Full access included: every granted mode is
 * min(parent's mode, requested) (`childPermissionMode`), so a request can only tighten, and lowering
 * the lead lowers its children, running or settled (`cascadeMode`), and through them theirs. An
 * `agent_run` child may start its own unless Sub-agents can start their own is off; a browser-agent
 * child may not, and no child opens a browser agent — enforced by the gateway toolset shape, by the provider's child check,
 * and re-checked here. Parent interrupt cancels (the engine's
 * cancelled-wins drain).
 */
export class AgentRunService {
  private closing = false;

  constructor(private readonly d: {
    settings: SettingsLike;
    sessions: Pick<SessionService, "create" | "send" | "get" | "events" | "interrupt" | "setOptions" | "listAll" | "suggestTitle" | "retitleIf" | "onMessage" | "queuedFor" | "readFromAgents" | "setEnvironment" | "completeDeferredGroup" | "publishDelegationGroup">;
    deferred?: DeferredDelegation;
    /** The cards this session's sub-agents are waiting on (`delegation/requests.ts`): a wait listens
     *  for them, and its result and `agent_status` list them. */
    childRequests?: Pick<ChildRequests, "listen" | "unheard" | "block">;
    rpc: Pick<RpcServer, "broadcast">;
    /** The shared settle/drain + run registry — the SAME instance `BrowserAgentService` uses. */
    engine: DelegationEngine;
    environments: EnvironmentDeps;
    skills: Pick<SkillsService, "list" | "discardStage">;
    /** The OTHER delegation registry (browser-agent children) — the depth-1 refusal must cover a
     *  browser child that somehow names this tool, not only agent_run's own children. */
    otherDelegation?: { isChild(sessionId: string): boolean };
    /** Child agent kind when the parent's kind has no skills-injection route — claude in
     *  production; tests override to keep the whole run on the fake. */
    fallbackKind?: AgentKind;
    timeouts?: Timeouts;
    /** Tests pin a depth limit. Production reads Sub-agents can start their own (`delegationDepth`). */
    maxDepth?: number;
    /** What a spawn result's warning reads: the Mac's memory pressure and the plans' use. */
    strain?: { memory(): MemoryPressure; plans(): readonly PlanLimits[] };
    /**
     * What `constraints.model` is resolved against: the agents' last-known probe rows (the model
     * picker's own source) and the kinds this Realm can run. `known` costs nothing — it is the probe
     * cache, however old; `refresh` spends a probe of every agent and is only asked when a name did
     * not resolve against a cache that was missing or stale. Absent, a named model is refused: there
     * is nothing to resolve it against.
     */
    models?: { known(): { rows: readonly ProbedAgent[]; at: number } | null; refresh(): Promise<readonly ProbedAgent[]>; kinds: readonly AgentKind[] };
    /** A child started from a teammate's session is that teammate's task: it runs in the teammate's
     *  mode, its title leads with the teammate's handle, and it nests under the session that asked for
     *  the work (`teammates/service.ts`). Null for every other parent. */
    teammates?: { childOf(parentId: string): { teammateId: string; handle: string; permissionMode: string; askedBy: string | null } | null };
    /** How a child's worktree is asked what changed; `gitCapture` unless a test swaps it. */
    git?: GitRun;
    /** Finds a child's sidebar item, which a revived run's settle names. */
    items?: Pick<ItemsStore, "findByRefId">;
  }) {}

  /* ------------------------------ the seams other code consults ------------------------------ */

  private childRecord(sessionId: string): AgentChildRecord | null {
    return this.parseRecord(this.d.settings.get(childKey(sessionId)));
  }

  private parseRecord(v: unknown): AgentChildRecord | null {
    if (!v || typeof v !== "object") return null;
    const r = v as Partial<AgentChildRecord>;
    if (typeof r.parentSessionId !== "string" || typeof r.goal !== "string") return null;
    const time = (t: unknown): number | undefined => (typeof t === "number" && Number.isFinite(t) ? t : undefined);
    const startedAt = time(r.startedAt), settledAt = time(r.settledAt);
    const outcome = typeof r.outcome === "string" && OUTCOMES.has(r.outcome) ? r.outcome : undefined;
    const m = r.mode;
    const mode = m && typeof m === "object" && typeof m.granted === "string"
      ? { granted: m.granted, inherited: m.inherited === true, ...(typeof m.requested === "string" ? { requested: m.requested } : {}) }
      : undefined;
    return {
      parentSessionId: r.parentSessionId,
      goal: r.goal,
      skills: Array.isArray(r.skills) ? r.skills.filter((x): x is string => typeof x === "string") : null,
      // A pre-depth record (written by a build before the budget existed) reads as 1. Never 0: 0 is
      // "not a child at all", and a child that claims to be a root gets the full budget again.
      depth: typeof r.depth === "number" && Number.isFinite(r.depth) && r.depth >= 1 ? Math.floor(r.depth) : 1,
      ...(startedAt !== undefined ? { startedAt } : {}),
      ...(r.waiting === true ? { waiting: true } : {}),
      ...(settledAt !== undefined ? { settledAt } : {}),
      ...(outcome ? { outcome } : {}),
      ...(mode ? { mode } : {}),
      ...(time(r.budgetMs) !== undefined ? { budgetMs: time(r.budgetMs) } : {}),
      ...(time(r.workedMs) !== undefined ? { workedMs: time(r.workedMs) } : {}),
      ...(typeof r.stopNote === "string" ? { stopNote: r.stopNote } : {}),
      ...(time(r.sends) !== undefined ? { sends: time(r.sends) } : {}),
    };
  }

  /** This child's record, for the lead's list of its sub-agents — null for a session nobody
   *  delegated with `agent_run`. */
  record(sessionId: string): AgentChildRecord | null {
    return this.childRecord(sessionId);
  }

  /** Whether a child that has settled was still in line when it did, so its goal never went out. */
  neverBegan(sessionId: string): boolean {
    const record = this.childRecord(sessionId);
    return record?.waiting === true && record.outcome !== undefined;
  }

  /** The records of several children in one read, by session id; one nobody delegated with
   *  `agent_run` is absent. */
  records(sessionIds: readonly string[]): Map<string, AgentChildRecord> {
    const values = this.d.settings.getMany(sessionIds.map(childKey));
    const out = new Map<string, AgentChildRecord>();
    for (const id of sessionIds) {
      const record = this.parseRecord(values.get(childKey(id)));
      if (record) out.set(id, record);
    }
    return out;
  }

  /** How much of its budget a child still running has spent so far, from the engine's run under the
   *  lead its record names — null once the run has settled (the record holds `workedMs` then), for a
   *  child with no run, and for one still in line, whose budget has not started. */
  working(record: AgentChildRecord, sessionId: string): number | null {
    const run = this.d.engine.running(record.parentSessionId).find((r) => r.childSessionId === sessionId);
    return run && run.place === undefined ? workingMs(run, Date.now()) : null;
  }

  /** A run settled: write down how, so the lead's Agents tab can still say it once the engine has
   *  let the run go. A child deleted mid-run has had its record released, and writing one back would
   *  resurrect it — so only a record that still exists is touched, and `gone` never is.
   *
   *  It runs in the background, off the watcher, so it may land as the server shuts down: a store
   *  that has closed under it means there is nothing left to write to, and a throw here would be an
   *  unobserved rejection rather than anybody's error. */
  private noteSettled(childId: string, outcome: DelegationOutcome, run: ActiveRun): void {
    if (outcome === "gone") return;
    try {
      const record = this.childRecord(childId);
      const now = Date.now();
      if (record) this.d.settings.set(childKey(childId), { ...record, settledAt: now, outcome, workedMs: record.waiting ? 0 : workingMs(run, now) } satisfies AgentChildRecord);
    } catch { /* the store closed under a settle at shutdown */ }
  }

  /**
   * The harness and model a child runs on.
   *
   * A NAMED model (`constraints.model`) resolves against what the agents on this Mac reported — the
   * cache first, for free. One fresh probe is spent only on a name nobody has heard of, and only when
   * the list is missing or older than `CATALOG_MAX_AGE_MS`: a model released this morning should not
   * be refused on the strength of yesterday's list, but a probe of every agent takes half a minute on
   * a real Mac, and an ambiguous "GPT-6" is no less ambiguous for asking again.
   *
   * No model named: the harness `resolveAgentKind` picks, and on the LEAD'S harness the lead's own
   * model. A person who put their session on Opus 5.5 and asked it to hand work out means Opus 5.5
   * unless they said otherwise; the harness default is only right for a child on a harness the lead
   * is not on, where the lead's model id would mean nothing.
   */
  private async place(constraints: AgentRunConstraints | undefined, parent: Session): Promise<ModelResolution> {
    if (constraints?.model === undefined) {
      const kind = resolveAgentKind(constraints?.agentKind, parent.agentKind, this.d.fallbackKind);
      const model = kind === parent.agentKind ? parent.model : null;
      return { ok: true, choice: { kind, model, label: this.labelOf(kind, model) } };
    }
    const m = this.d.models;
    if (!m) return { ok: false, reason: "unknown", message: "refused: this Realm has no list of models to resolve constraints.model against — leave it out, or name constraints.agentKind." };
    const name = constraints.model;
    const attempt = (rows: readonly ProbedAgent[]) =>
      resolveModelName(name, delegableModels(rows, m.kinds), { kind: constraints.agentKind, kinds: m.kinds, probes: rows });
    const known = m.known();
    const first = attempt(known?.rows ?? []);
    if (first.ok || first.reason !== "unknown" || (known && Date.now() - known.at < CATALOG_MAX_AGE_MS)) return first;
    return attempt(await m.refresh());
  }

  /** `place` for a caller that is not delegating: `session_open` names a model the way these tools do,
   *  and keeps the caller's own harness and model when it names none — not the child rule's fallback,
   *  which moves a harness that cannot take Realm's skills onto one that can. */
  async placeModel(caller: Session, model: string | undefined): Promise<ModelResolution> {
    if (model !== undefined) return this.place({ model }, caller);
    return { ok: true, choice: { kind: caller.agentKind, model: caller.model, label: this.labelOf(caller.agentKind, caller.model) } };
  }

  /** A model id's name, from the catalog when it is in it — the report should say "Claude Opus 5.5",
   *  not "claude-opus-5-5". No id is the harness's own default, named as its CLI names it. */
  labelOf(kind: AgentKind, id: string | null): string {
    const rows = this.d.models?.known()?.rows ?? [];
    if (id === null) return defaultModelLabel(kind, rows);
    return delegableModels(rows, [kind]).find((x) => x.routes.some((r) => r.kind === kind && r.id === id))?.label ?? id;
  }

  /** What the Agents tab's composer offers — the models a sub-agent can be put on — and what this
   *  session itself runs, which is the one choice that needs no name. The probe the picker last made
   *  answers it, or one made now when there has never been one: a composer with no models to offer
   *  has nothing to compose. */
  async catalogFor(sessionId: string): Promise<{ models: DelegableModel[]; own: { kind: AgentKind; label: string } }> {
    const session = this.d.sessions.get(sessionId);
    const m = this.d.models;
    const rows = m ? (m.known()?.rows ?? await m.refresh()) : [];
    const models = m ? delegableModels(rows, m.kinds).map(({ key, label, kind, id, ready }) => ({ key, label, kind, id, ready })) : [];
    return { models, own: { kind: session.agentKind, label: this.labelOf(session.agentKind, session.model) } };
  }

  /** `agent_run` and `agent_start` as this Realm can describe them right now — with the models a
   *  caller can name, so an agent reading the tool list knows GPT-6 Luna is on offer before it has
   *  to be refused to find out. The list is the cache's: free to read, and at worst a probe old. */
  spawnTools(): Tool[] {
    const m = this.d.models;
    const menu = m ? modelMenu(delegableModels(m.known()?.rows ?? [], m.kinds), { perHarness: 8, readyOnly: true }) : [];
    const nests = this.maxDepth > 1;
    return [agentRunTool(menu, nests), agentStartTool(menu, nests)];
  }

  isChild(sessionId: string): boolean {
    return this.childRecord(sessionId) !== null;
  }

  /** How deep this session sits in the delegation tree: 0 for a session nobody delegated, its
   *  parent's depth + 1 for a child. The one place depth is read from. */
  depthOf(sessionId: string): number {
    return this.childRecord(sessionId)?.depth ?? 0;
  }

  /** Whether this session has delegation budget left. The gateway consults it to decide whether to
   *  hide the `realm-agent` provider from a child entirely, the provider consults it to decide which
   *  tools to list, and `run`/`start` re-check it before spawning — the same three-guard shape the
   *  flat depth-1 rule had, now asking a budget question instead of a boolean one. */
  canDelegate(sessionId: string): boolean {
    return this.depthOf(sessionId) < this.maxDepth;
  }

  private get maxDepth(): number {
    return this.d.maxDepth ?? delegationDepth(this.d.settings.get(SUBAGENTS_NEST_KEY));
  }

  /** The session the user is in, at the top of this one's tree. */
  private rootOf(sessionId: string): string {
    const seen = new Set<string>();
    let id = sessionId;
    for (let parent = this.childRecord(id)?.parentSessionId; parent && !seen.has(parent); parent = this.childRecord(id)?.parentSessionId) {
      seen.add(id);
      id = parent;
    }
    return id;
  }

  /** How many sub-agents are open anywhere under this session, waiting ones included. */
  private openUnder(sessionId: string, seen = new Set([sessionId])): number {
    let n = 0;
    for (const run of this.d.engine.running(sessionId)) {
      if (!run.interruptOnCancel || seen.has(run.childSessionId)) continue;
      seen.add(run.childSessionId);
      n += 1 + this.openUnder(run.childSessionId, seen);
    }
    return n;
  }

  /** What one more sub-agent of `parentId`, on `kind`, adds to — see `Strain`. */
  strain(parentId: string, kind: AgentKind): Strain {
    const base = {
      treeRunning: this.openUnder(this.rootOf(parentId)),
      depth: this.depthOf(parentId) + 1,
      memory: this.d.strain?.memory() ?? "unknown",
      plan: planStrain(kind, this.d.strain?.plans() ?? []),
    };
    return { ...base, words: strainWords(base, this.d.engine.atWork()) };
  }

  /** `SessionService.ensureLive`'s narrowing seam: the subset of the space's enabled skills this
   *  child is staged, or null for "no narrowing" (every non-child, and a child whose run named no
   *  `skills` constraint). */
  skillsFilter(sessionId: string): string[] | null {
    return this.childRecord(sessionId)?.skills ?? null;
  }

  /** `SessionService.ensureLive`'s seam: the delegation preamble an agent_run child starts with,
   *  appended to the space's normal systemContext. Undefined for every non-child session. */
  extraSystemContext(sessionId: string): string | undefined {
    const child = this.childRecord(sessionId);
    if (!child) return undefined;
    // The delegation line is the one rule that is no longer the same sentence for every child: with a
    // budget, what a child may do depends on where it sits. Saying "you cannot delegate" to a child
    // that CAN is the more expensive error of the two — it costs the whole point of the budget — so
    // the preamble states the remaining depth rather than a fixed prohibition.
    const remaining = this.maxDepth - child.depth;
    const delegationRule = remaining === Number.POSITIVE_INFINITY
      ? `- You may start sub-agents of your own. ${PREFER_OWN_WORK}`
      : remaining > 0
      ? `- You may delegate further, but only ${remaining} level${remaining === 1 ? "" : "s"} deeper (you are at depth ${child.depth} of ${this.maxDepth}). Prefer doing the work yourself: every extra level is another agent the human has to follow.`
      : "- You cannot delegate: do the work yourself. There is no agent_run, agent_start or browser_agent_run here — the session that started you is the one that coordinates.";
    // Claude gets its goal back after a compaction (`afterCompaction`), so the goal is sent once, in the
    // first message, and the preamble stays the same for every child. Codex and ACP agents compact with
    // no hook to restore it, so theirs stays here, where it survives.
    const goalLines = this.d.sessions.get(sessionId).agentKind === "claude"
      ? ["This session was spawned by another Realm session to accomplish ONE goal, given in full in its first message."]
      : ["This session was spawned by another Realm session to accomplish ONE goal:", "", child.goal];
    return [
      "# Delegated agent (Realm)",
      "",
      ...goalLines,
      "",
      "Ground rules — restated for clarity; each is also enforced server-side:",
      delegationRule,
      "- Work in THIS session's own checkout (your working directory) — that is where your changes belong.",
      "- You run in the same permission mode as the session that started you. When you need permission, ask: your request reaches the user in that session's Agents tab.",
      "- Finish with a concise final message reporting the outcome. The delegating session receives that message and the list of files you changed; if your time runs out, you will be asked for the report and have a short while to write it.",
      `- ${TAKEAWAY_RULE}`,
    ].join("\n");
  }

  /** What a child is told after it compacts its conversation: its goal, word for word. The goal is in
   *  its first message only, and a compaction replaces that message with a summary. */
  afterCompaction(sessionId: string): string | undefined {
    const child = this.childRecord(sessionId);
    if (!child) return undefined;
    return ["Your conversation was compacted. The goal you were delegated, as it was given in your first message:", "", child.goal].join("\n");
  }

  /** A session was deleted. As a parent: cancel its run. As a child: forget its persisted record and
   *  its per-session skill stage — the restriction dies with the session, never leaks to a future id. */
  release(sessionId: string): void {
    this.recentSends.delete(sessionId);
    this.d.engine.parentInterrupted(sessionId);
    this.d.engine.end(sessionId);
    if (this.childRecord(sessionId)) {
      this.d.settings.set(childKey(sessionId), null);
      this.d.skills.discardStage(sessionId);
    }
  }

  /**
   * A lead's permission mode was just set: every sub-agent under it above that mode comes down to it.
   * Turning Full access off has to reach the agents already working under it; turning it on is a
   * decision about new work, so raising the lead never raises a child — a child already at or below
   * the new mode is left alone, which is the same rule seen from the other side.
   *
   * A child that has ended its turn is lowered too: it wakes again when a grandchild it left running
   * reports, or when its lead sends it something, and it must wake in the lower mode. Lowering a child
   * lowers its own children through `setOptions`; a child left alone is walked here, so a grandchild
   * under a settled or unheld child is still reached.
   *
   * The engine's registry is shared, so this reaches a browser-agent child too. It skips a run the
   * lead does not own (a peer being asked a question is not its child). A child on a harness without
   * general permission modes (ACP) may still hold `bypassPermissions` via Realm-side Full access;
   * lowering the lead below `bypassPermissions` drops that child back to `default` (turning off
   * auto-approval in its live adapter too). If the lead went read-only, Realm cannot hold that child
   * to Plan or Ask, so one still working is stopped as well, with the reason written where its card
   * and the lead's report will say it.
   */
  async cascadeMode(leadId: string, mode: string, seen = new Set([leadId])): Promise<void> {
    const running = new Set(this.d.engine.running(leadId).filter((r) => r.interruptOnCancel).map((r) => r.childSessionId));
    const delegated = this.d.sessions.listAll().filter((s) => s.dispatchedBy?.kind === "agent_run").map((s) => s.id);
    const recorded = [...this.records(delegated)].filter(([, r]) => r.parentSessionId === leadId).map(([id]) => id);
    for (const id of new Set([...running, ...recorded])) {
      if (seen.has(id)) continue;
      seen.add(id);
      let child: Session;
      try { child = this.d.sessions.get(id); } catch { continue; }
      const held = AGENT_SUPPORTS_PERMISSION_MODES[child.agentKind];
      if (held && rank(child.permissionMode) > rank(mode)) {
        await this.d.sessions.setOptions(id, { permissionMode: mode }).catch(() => { /* deleted under us; nothing left to lower */ });
        continue;
      }
      if (!held && rank(child.permissionMode) > Math.max(rank(mode), rank("default"))) {
        await this.d.sessions.setOptions(id, { permissionMode: "default" }).catch(() => { /* deleted under us; nothing left to lower */ });
      }
      if (!held && rank(mode) === 0 && (running.has(id) || child.status === "running")) await this.stopUnheld(child, mode);
      await this.cascadeMode(id, mode, seen);
    }
  }

  /** Stop a child Realm cannot hold to `mode`, and write down why before the stop settles its run. */
  private async stopUnheld(child: Session, mode: string): Promise<void> {
    const stopNote = `Stopped when the session that started it went to ${modeLabel(mode)}: Realm cannot hold ${AGENT_META[child.agentKind].label} to a read-only mode.`;
    const record = this.childRecord(child.id);
    if (record) this.d.settings.set(childKey(child.id), { ...record, stopNote } satisfies AgentChildRecord);
    await this.d.sessions.interrupt(child.id).catch(() => { /* deleted under us; nothing left to stop */ });
  }

  /**
   * Children made before they were named by their task are titled "Agent: <the goal's first line>",
   * clipped to forty — which for most leads' goals is the boilerplate they open with. Once per boot,
   * each child still wearing exactly that string on both its session and its sidebar item is renamed
   * with `taskName`. A renamed child no longer matches and a hand-renamed one never did (a rename
   * touches the item), so a second boot changes nothing. Returns how many it renamed.
   */
  retitleLegacyChildren(): number {
    let renamed = 0;
    for (const s of this.d.sessions.listAll()) {
      if (s.dispatchedBy?.kind !== "agent_run") continue;
      const goal = this.childRecord(s.id)?.goal;
      if (goal === undefined) continue;
      if (this.d.sessions.retitleIf(s.id, legacyTitle("Agent: ", goal), taskName(goal))) renamed += 1;
    }
    return renamed;
  }

  /**
   * A run lives in the engine's memory, so a restart ends every one still going without writing how —
   * and a child with no outcome that had said anything reads as finished. Once per boot, before any
   * run can start, each such record is settled as stopped, with why, or as finished when the child was
   * waiting at a plan, which is its report. One that was still in line is stopped the same way: nothing
   * starts by itself on a lead that is not there to collect it. Returns how many.
   */
  settleCutOffChildren(): number {
    let settled = 0;
    for (const s of this.d.sessions.listAll()) {
      if (s.dispatchedBy?.kind !== "agent_run") continue;
      const record = this.childRecord(s.id);
      if (!record || record.outcome) continue;
      const how = this.readDeferredTranscript(s.id).endedOnPlan
        ? { outcome: "done" as const }
        : { outcome: "stopped" as const, stopNote: cutOffNote(record) };
      this.d.settings.set(childKey(s.id), { ...record, settledAt: s.updatedAt, ...how } satisfies AgentChildRecord);
      settled += 1;
    }
    return settled;
  }

  /* ------------------------------------- the tool itself ------------------------------------- */

  /**
   * Spawn a child and register its run — everything `agent_run` and `agent_start` share, which is
   * all of it except who waits. Extracted rather than forked for the reason the engine and the
   * dispatch recipe were: the mode rule, the depth check and the worktree cleanup are three places
   * a second copy would drift, and two of those three are safety lines.
   *
   * With every slot taken the child is made all the same, and waits its turn: everything that could be
   * refused is refused now, and only its worktree and its goal are left for when it starts.
   *
   * Returns the registered run on success, or the caller's refusal already worded.
   */
  private async spawn(ctx: ProviderCallContext, rawArgs: unknown, detached: boolean, byPerson = false): Promise<Spawned | CallToolResult> {
    // Taken before anything is awaited, so two calls at once cannot both take the last one.
    const release = this.d.engine.reserve();
    try { return await this.spawnChild(ctx, rawArgs, { detached, byPerson, waits: release === null }); }
    finally { release?.(); }
  }

  private async spawnChild(ctx: ProviderCallContext, rawArgs: unknown, { detached, byPerson, waits }: { detached: boolean; byPerson: boolean; waits: boolean }): Promise<Spawned | CallToolResult> {
    const parsed = RunArgs.safeParse(rawArgs ?? {});
    if (!parsed.success) return err(`invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    const { goal, constraints } = parsed.data;
    const teammate = this.d.teammates?.childOf(ctx.sessionId) ?? null;
    // What the child is called — in the sidebar, the Agents tab, and its worktree's branch. The
    // caller's own name when it gave one; otherwise the task read out of the goal (`taskName`). A
    // teammate's task reads "cto - sqlite search" wherever it is listed.
    const named = parsed.data.title ?? taskName(goal);
    const title = teammate && !named.startsWith(`${teammate.handle} - `) ? `${teammate.handle} - ${named}` : named;
    // Recursion guard, innermost of three (gateway toolset shape, provider child check, here): even a
    // child that somehow names this tool is checked server-side. A browser-agent or reviewer child is
    // refused outright — those two shapes stay depth-1 — while an agent_run child is refused only
    // once its depth budget is spent.
    if (this.d.otherDelegation?.isChild(ctx.sessionId))
      return err("refused: a delegated agent may not delegate further — delegation is depth-1 only.");
    if (!this.canDelegate(ctx.sessionId))
      return err(`refused: this session is at the maximum delegation depth (${this.maxDepth}) — it may not spawn another agent. Do the work here, or report back so the session that delegated to you can decide.`);

    let parent;
    try { parent = this.d.sessions.get(ctx.sessionId); } catch { return err("the calling session no longer exists."); }

    // Which harness and model. Unnamed, the child keeps the caller's agent kind when that kind can
    // take Realm's skills injection (same rule as the browser agent), and its model with it; a
    // `constraints.agentKind` overrides the kind, and a `constraints.model` names the model the way a
    // person would — see `place`. The kind's half is the shared recipe — see dispatch.ts for why
    // these resolutions are extracted rather than inlined here.
    const placed = await this.place(constraints, parent);
    if (!placed.ok) return err(placed.message);
    const { kind: agentKind, model, label: modelLabel } = placed.choice;

    // The child's mode: the lead's, unless the caller asked for less (min(parent, requested), Full
    // access included). Decided after the harness, because a harness without general permission modes
    // is refused a read-only child, keeps Full access when its adapter enforces it on Realm's side,
    // and maps intermediate modes to `default` (`childPermissionMode`). A teammate's task runs in the
    // teammate's mode, whatever its chat's chip was left on.
    const leadMode = teammate?.permissionMode ?? parent.permissionMode;
    const granted = childPermissionMode(leadMode, constraints?.permissionMode, agentKind);
    if (!granted.ok) return err(granted.message);
    const permissionMode = granted.mode;

    const skills = resolveSkillSubset(ctx.spaceId, constraints?.skills, this.d.skills);
    if (!skills.ok) return err(skills.message);
    const skillIds = skills.value;

    // Where the child runs: an existing environment (same-space, checked in the shared resolver so
    // the refusal names the real reason, and again in SessionsStore.create — two write-path guards,
    // one invariant), a fresh Plan 7 worktree, or (neither) the space's primary.
    // A child that waits gets its worktree when it starts: twenty in line are not twenty folders, and
    // each starts from the newest main.
    const place = (worktreeTitle: string, later: boolean) => resolveEnvironment(
      ctx.spaceId,
      { environmentId: constraints?.environmentId, newWorktree: constraints?.newWorktree, worktreeTitle, base: constraints?.base, fromMain: true, later },
      this.d.environments,
      { what: "the delegated agent", ownership: "a delegated agent runs only in its caller's own space" },
    );
    const env = await place(title, waits);
    if (!env.ok) return err(env.message);
    const { environmentId, created: createdWorktree, start } = env.value;

    let created;
    try {
      created = this.d.sessions.create({
        spaceId: ctx.spaceId, agentKind, projectId: null, environmentId, model, effort: null, permissionMode,
        title,
        dispatchedBy: { sessionId: ctx.sessionId, kind: "agent_run" },
        teammate: teammate ? { id: teammate.teammateId, home: false, askedBy: teammate.askedBy } : null,
      });
    } catch (e) {
      await cleanupWorktree(createdWorktree, this.d.environments);
      return err(`could not create the delegated session: ${errorMessage(e)}`);
    }
    const childId = created.session.id;
    const t: Timeouts = this.d.timeouts ?? DEFAULT_TIMEOUTS;
    const maxTurns = constraints?.maxTurns ?? DEFAULT_MAX_TURNS;
    const budgetMs = constraints?.timeoutMs ?? (t.baseMs + maxTurns * t.perTurnMs);
    // A name read out of the goal is a guess; a title generator, where one is wired, gets to improve
    // on it the way it improves a session's first-message title. A caller's own title is kept.
    if (parsed.data.title === undefined && !teammate) this.d.sessions.suggestTitle(childId, title, goal);
    // Persisted BEFORE the first send: `ensureLive` reads the skill narrowing and the preamble off
    // this record when it starts the adapter, and the gateway reads the exclusion off it on the
    // child's first tools/list — the record must exist first.
    const record: AgentChildRecord = {
      parentSessionId: ctx.sessionId, goal, skills: skillIds, depth: this.depthOf(ctx.sessionId) + 1, startedAt: Date.now(), budgetMs,
      mode: { granted: permissionMode, inherited: granted.inherited, ...(constraints?.permissionMode ? { requested: constraints.permissionMode } : {}) },
      ...(waits ? { waiting: true } : {}),
    };
    this.d.settings.set(childKey(childId), record);
    // The `agentOpened` idiom, same as the browser agent: the renderer brings the child's pane into
    // the layout BESIDE the parent (the fixed openItemBeside path), never replacing it.
    this.d.rpc.broadcast("session.agentOpened", { spaceId: ctx.spaceId, sessionId: childId, itemId: created.itemId });

    const spawned: Omit<Spawned, "run"> = {
      spawned: true, childId, title: created.session.title, budgetMs, mode: modeSentence(granted, leadMode, constraints?.permissionMode, agentKind),
      ...(start ? { start: startSentence(start) } : {}), on: `${AGENT_META[agentKind].label} · ${modelLabel}`,
    };
    const strain = this.strain(ctx.sessionId, agentKind).words;
    if (strain) spawned.strain = strain;
    const sendGoal = () => this.d.sessions.send(childId, { text: childMessage(goal), attachments: [] });

    if (waits) {
      const run = this.d.engine.queue(ctx.sessionId, childId, async (run) => {
        const placed = constraints?.newWorktree ? await place(this.described(childId).title, false) : env;
        if (!placed.ok) return neverBegan("failed", `It could not start: ${placed.message}`);
        const begun = await this.beginWaiting(run, childId, placed.value);
        if (begun.cut) return begun.cut;
        if (placed.value.start) spawned.start = startSentence(placed.value.start);
        const settled = this.watchChild(run, childId, budgetMs, begun.worktreeFiles);
        try { await sendGoal(); } catch (e) {
          run.cancelled = true;
          return neverBegan("failed", `Realm could not send it its goal: ${errorMessage(e)}`);
        }
        return settled;
      }, { detached, byPerson });
      this.announceSettle(run, ctx.spaceId, childId, created.itemId);
      return Object.assign(spawned, { run });
    }

    const worktreeFiles = createdWorktree ? await this.changedFilesReader(createdWorktree.path) : undefined;
    const run = this.d.engine.begin(ctx.sessionId, childId, { detached, byPerson });
    void this.watchChild(run, childId, budgetMs, worktreeFiles);
    this.announceSettle(run, ctx.spaceId, childId, created.itemId);
    try { await sendGoal(); } catch (e) {
      this.d.engine.end(ctx.sessionId, run);
      return err(`could not send the goal to the delegated session: ${errorMessage(e)}`);
    }
    return Object.assign(spawned, { run });
  }

  /** The watcher is started BEFORE the first send and owns the execution deadline whether or not
   *  anyone ever waits — that is what keeps a forgotten detached child from running forever. When the
   *  deadline comes it asks for the report first. The request is steered, never queued: a child in a
   *  long tool call or a wait would otherwise not see it until the grace was over. */
  private watchChild(run: ActiveRun, childId: string, budgetMs: number, worktreeFiles?: () => Promise<WorktreeFiles>): Promise<SettledRun> {
    const t: Timeouts = this.d.timeouts ?? DEFAULT_TIMEOUTS;
    const graceMs = t.graceMs ?? DEFAULT_GRACE_MS;
    this.d.engine.watch(run, childId, this.d.sessions.get(childId).lastEventSeq, Date.now() + budgetMs, t.pollMs, {
      grace: { ms: graceMs, askForReport: () => this.d.sessions.send(childId, { text: reportNowMessage(graceMs), attachments: [] }, "steer") },
      ...(worktreeFiles ? { worktreeFiles } : {}),
    });
    return run.settled!;
  }

  /** The settle half of the `agentOpened` idiom, hung off the WATCHER rather than anyone's await: an
   *  `agent_start` child settles with nobody waiting on it, and a fan-out of those is exactly the
   *  layout this announcement exists to clear. Once per run, because `run.settled` resolves once. The
   *  rejection arm is there only because an unobserved rejection takes the process down — drain
   *  resolves for every outcome (see `watch`). */
  private announceSettle(run: ActiveRun, spaceId: string, childId: string, itemId: string | undefined): void {
    void run.settled!.then(
      (s) => {
        // Written before it is announced, so anything that re-reads on the announcement reads it.
        this.noteSettled(childId, s.outcome, run);
        this.recordDeferredReport(childId, s);
        if (itemId) this.d.rpc.broadcast("session.agentSettled", { spaceId, sessionId: childId, itemId, outcome: s.outcome });
      },
      () => { /* surfaced through run.done / the awaiting tool */ },
    ).catch((error) => console.error("[delegation] Could not record a delegated report", error));
  }

  /** A waiting child has its slot and its checkout: move it there and mark it begun. Answers how its
   *  run ended instead when it was stopped or deleted meanwhile, and then its fresh worktree goes. */
  private async beginWaiting(run: ActiveRun, childId: string, { environmentId, created }: EnvironmentChoice): Promise<{ cut: SettledRun; worktreeFiles?: undefined } | { cut: null; worktreeFiles?: () => Promise<WorktreeFiles> }> {
    const worktreeFiles = created ? await this.changedFilesReader(created.path) : undefined;
    let cut = this.d.engine.launch(run);
    if (!cut && created) {
      try { this.d.sessions.setEnvironment(childId, environmentId!); }
      catch (e) { cut = neverBegan("failed", `It could not start in its worktree: ${errorMessage(e)}`); }
    }
    if (cut) {
      await cleanupWorktree(created, this.d.environments);
      return { cut };
    }
    const record = this.childRecord(childId);
    if (record) {
      const { waiting: _waiting, ...begun } = record;
      this.d.settings.set(childKey(childId), { ...begun, startedAt: run.startedAt } satisfies AgentChildRecord);
    }
    return { cut: null, ...(worktreeFiles ? { worktreeFiles } : {}) };
  }

  /* ---------------------------------------- agent_run ---------------------------------------- */

  /** Spawn one child and block until it settles — the original shape, now expressed as `spawn` plus
   *  an await of the same background watcher `agent_start` leaves running. One settle path, so a
   *  detached run can never finish by rules the blocking one does not have. */
  async run(ctx: ProviderCallContext, rawArgs: unknown): Promise<CallToolResult> {
    const spawned = await this.spawn(ctx, rawArgs, false);
    if (!isSpawned(spawned)) return spawned;
    const { run } = spawned;
    // No listening deadline of its own: the watcher's execution deadline settles the run, and this
    // wait ends with it. The ticks are what keep a long call audible on the wire.
    const outcome = await this.d.engine.awaitRuns([run], "all", Number.POSITIVE_INFINITY, this.pollMs, {
      onTick: () => ctx.progress?.(this.runningLine(run)),
      signal: ctx.signal,
    });
    if (outcome === "aborted") {
      // The caller cancelled the call, so this answer reaches nobody. The child keeps its budget and
      // its report is kept for agent_wait, as if it had been started with agent_start.
      this.d.engine.detach(run);
      return err(`The call was cancelled before ${spawned.childId} finished. It is still ${run.place === undefined ? "running" : "waiting for the Mac and starts by itself"}; collect its report with ${AGENT_WAIT_TOOL_NAME}.`);
    }
    try {
      return reportOne(run.done!, spawned, this.childRecord(spawned.childId)?.stopNote, RunArgs.parse(rawArgs).full);
    } finally {
      this.d.engine.end(ctx.sessionId, run);
    }
  }

  /**
   * What git says changed in a worktree made for the child: tracked files that differ from where its
   * work began (`workBase`), committed or not, and new files git does not ignore. It catches what a shell
   * command changed, which no write call names. Undefined when the worktree has no commit to start from.
   */
  private async changedFilesReader(path: string): Promise<(() => Promise<WorktreeFiles>) | undefined> {
    const git = this.d.git ?? gitCapture;
    const start = await commitOf(git, path, "HEAD").catch(() => null);
    if (!start) return undefined;
    return async () => {
      const base = await workBase(git, path, start);
      const [diff, untracked] = await Promise.all([
        git(path, ["diff", ...GIT_DIFF_FLAGS, "--name-only", base]),
        git(path, ["ls-files", "--others", "--exclude-standard"]),
      ]);
      if (diff.code !== 0 || untracked.code !== 0) throw new Error("git could not list the worktree's changes");
      const lines = (out: string) => out.split("\n").filter((l) => l !== "");
      return { files: [...new Set([...lines(diff.stdout), ...lines(untracked.stdout)])], path, base };
    };
  }

  /** Queued messages a wait has already told its session about (`wait`). Weak, so a message that
   *  leaves the queue leaves this too. */
  private readonly heardQueued = new WeakSet<object>();

  private get pollMs(): number {
    return (this.d.timeouts ?? DEFAULT_TIMEOUTS).pollMs;
  }

  /** A child as a waiting call names it: its title, and whether it is held on the user. */
  private described(childId: string): { title: string; needsYou: boolean } {
    try {
      const s = this.d.sessions.get(childId);
      return { title: s.title, needsYou: s.status === "waiting_permission" };
    } catch {
      return { title: childId, needsYou: false };
    }
  }

  /** The line a message from the person or another session carries while this session has agents
   *  from `agent_start` it has not collected. Nothing wakes an idle lead when they finish, so a lead
   *  that answers and stops would leave their reports unread. Empty when there are none. */
  uncollectedNote(sessionId: string): string {
    const open = this.d.engine.runsOf(sessionId).filter((r) => r.detached && !this.d.deferred?.includesChild(r.childSessionId))
      .map((r) => `${r.childSessionId} ("${this.described(r.childSessionId).title}")`);
    if (open.length === 0) return "";
    return `\n\nYour agents not yet collected: ${open.join(", ")}. After you answer this, call ${AGENT_WAIT_TOOL_NAME} with those handles.`;
  }

  /** `agent_status`'s lines for the cards this session's sub-agents are waiting on, after a blank one. */
  private cardLines(sessionId: string): string[] {
    const cards = this.d.childRequests?.block(sessionId) ?? "";
    return cards ? ["", cards] : [];
  }

  /** `agent_run`'s progress: "Dark-mode toggle working, 2:10". */
  private runningLine(run: ActiveRun): string {
    const { title, needsYou } = this.described(run.childSessionId);
    if (run.place !== undefined) return `${title} waiting for the Mac, ${placeInLine(run.place)}`;
    return `${title} ${needsYou ? "needs you" : "working"}, ${clock(Date.now() - run.startedAt)}`;
  }

  /** `agent_wait`'s progress: "1 of 2 sub-agents finished; waiting on Dark-mode toggle (needs you)". */
  private waitingLine(runs: readonly ActiveRun[]): string {
    const open = runs.filter((r) => r.done === null).map((r) => {
      const { title, needsYou } = this.described(r.childSessionId);
      if (r.place !== undefined) return `${title} (waiting for the Mac, ${placeInLine(r.place)})`;
      return needsYou ? `${title} (needs you)` : title;
    });
    const finished = runs.length - open.length;
    return `${finished} of ${runs.length} sub-agent${runs.length === 1 ? "" : "s"} finished; waiting on ${open.join(", ")}`;
  }

  /* --------------------------------------- agent_start --------------------------------------- */

  /** `agent_start` for Realm itself rather than an agent: a sub-agent the person adds from the
   *  prompter is started by exactly this path, and the answer is the child's id or the refusal's
   *  words. `byPerson` marks one the person started themselves, which the stop of the session's turn
   *  leaves running. */
  async startChild(ctx: ProviderCallContext, args: { goal: string; title?: string; constraints?: AgentRunConstraints },
    opts: { byPerson?: boolean } = {}): Promise<{ ok: true; childId: string; groupId?: string } | { ok: false; message: string }> {
    const spawned = await this.spawn(ctx, args, true, opts.byPerson ?? false);
    if (!isSpawned(spawned)) return { ok: false, message: spawned.content.map((c) => (c.type === "text" ? c.text : "")).join(" ").trim() };
    const groupId = opts.byPerson && this.d.deferred ? this.defer(ctx.sessionId, [spawned.run], false) : undefined;
    return { ok: true, childId: spawned.childId, ...(groupId ? { groupId } : {}) };
  }

  /** Spawn one child and return its handle immediately. The run stays in the registry, settling in
   *  the background, until `agent_wait` claims it or the parent is interrupted or deleted. */
  async start(ctx: ProviderCallContext, rawArgs: unknown): Promise<CallToolResult> {
    const spawned = await this.spawn(ctx, rawArgs, true);
    if (!isSpawned(spawned)) return spawned;
    const place = spawned.run.place;
    return ok([
      place === undefined
        ? `Started delegated agent ${spawned.childId} ("${spawned.title}") on ${spawned.on}. It is running now; this call did not wait for it. ${spawned.mode}`
        : `Accepted delegated agent ${spawned.childId} ("${spawned.title}") on ${spawned.on}. It is waiting for the Mac, ${placeInLine(place)}: as many sub-agents are working as this Mac runs at once. It starts by itself when its turn comes, so do not start it again. ${spawned.mode}`,
      ...(spawned.start ? [spawned.start] : []),
      ...(spawned.strain ? [spawned.strain] : []),
      `Its time budget is ${Math.round(spawned.budgetMs / 1000)}s of working time (time spent waiting on the user does not count${place === undefined ? "" : ", and it is counted from when it starts"}), enforced whether or not you wait.`,
      `You have ${this.tally(ctx.sessionId)}. Collect with ${AGENT_WAIT_TOOL_NAME} (handle: ${spawned.childId}); ${AGENT_STATUS_TOOL_NAME} lists them.`,
      "",
      `Start the others you need NOW, before waiting — that is the whole point of ${AGENT_START_TOOL_NAME}. Waiting on each one as you start it is just ${AGENT_RUN_TOOL_NAME} with extra steps.`,
    ].join("\n"));
  }

  /** "3 delegated agents running and 2 waiting for the Mac". */
  private tally(sessionId: string): string {
    const open = this.d.engine.running(sessionId);
    const waiting = open.filter((r) => r.place !== undefined).length;
    const running = open.length - waiting;
    return `${running} delegated agent${running === 1 ? "" : "s"} running${waiting > 0 ? ` and ${waiting} waiting for the Mac` : ""}`;
  }

  /* --------------------------------------- agent_wait ---------------------------------------- */

  /** Collect the reports of runs started with `agent_start`. Claims them: a handle reported here is
   *  removed from the registry, so its slot returns and a second wait on it says so plainly. */
  async wait(ctx: ProviderCallContext, rawArgs: unknown): Promise<CallToolResult> {
    const parsed = WaitArgs.safeParse(rawArgs ?? {});
    if (!parsed.success) return err(`invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    const { handles, mode, timeoutMs, returnOnMessage, full, deferred } = parsed.data;
    if (deferred && !this.d.deferred) return err("Deferred waits are unavailable.");
    if (deferred && mode !== "all") return err("A deferred wait requires every member to finish.");

    const mine = new Map(this.d.engine.runsOf(ctx.sessionId).map((r) => [r.childSessionId, r]));
    // No handles named = wait for everything this session started. The common shape, and it means an
    // agent that lost track of its handles is never stuck.
    const wanted = deferred ? [...new Set(handles ?? mine.keys())] : handles ?? [...mine.keys()];
    const registered = deferred ? this.d.deferred?.find(ctx.sessionId, wanted) : null;
    if (registered) return this.deferredReceipt(registered);
    if (wanted.length === 0) return err(`nothing to wait for: this session has no delegated agents in flight. ${AGENT_START_TOOL_NAME} starts one.`);
    const unknown = wanted.filter((h) => !mine.has(h));
    if (unknown.length > 0)
      return err(`unknown handle${unknown.length === 1 ? "" : "s"}: ${unknown.join(", ")}. A handle belongs to the session that started it, and is spent once ${AGENT_WAIT_TOOL_NAME} has reported it. ${AGENT_STATUS_TOOL_NAME} lists what is outstanding.`);
    const runs = wanted.map((h) => mine.get(h)!);
    if (deferred) {
      if (runs.some((r) => !r.detached || !r.interruptOnCancel || this.childRecord(r.childSessionId)?.parentSessionId !== ctx.sessionId)) {
        return err(`A deferred wait requires handles from ${AGENT_START_TOOL_NAME} or teammates added from the composer.`);
      }
      return this.deferredReceipt(this.defer(ctx.sessionId, runs, full));
    }

    // A message for this session ends the wait, so the lead reads it now rather than when its agents
    // finish. One already in the queue when the wait starts counts too, but only once: a lead that
    // waits again without ending its turn has heard about it.
    const woke = new AbortController();
    let queuedMessage = false;
    const unheard = returnOnMessage ? this.d.sessions.queuedFor(ctx.sessionId).filter((w) => isFromSomeone(w.msg) && !this.heardQueued.has(w)) : [];
    if (unheard.length > 0) { queuedMessage = true; woke.abort(); }
    const stopListening = returnOnMessage
      ? this.d.sessions.onMessage(ctx.sessionId, ({ queued }) => { queuedMessage ||= queued; woke.abort(); })
      : () => {};
    // A card a sub-agent raised that this session may answer ends the wait the same way.
    const requests = returnOnMessage ? this.d.childRequests : undefined;
    let asked = requests?.unheard(ctx.sessionId) ?? false;
    if (asked) woke.abort();
    const stopHearing = requests?.listen(ctx.sessionId, () => { asked = true; woke.abort(); }) ?? (() => {});
    const outcome = await this.d.engine.awaitRuns(runs, mode, Date.now() + timeoutMs, this.pollMs, {
      onTick: () => ctx.progress?.(this.waitingLine(runs), runs.filter((r) => r.done !== null).length, runs.length),
      signal: ctx.signal,
      wake: woke.signal,
    }).finally(() => { stopListening(); stopHearing(); });
    // The caller cancelled the call: nothing is claimed, so every report is still there for the next
    // wait, and every message still in the queue.
    if (outcome === "aborted" || ctx.signal?.aborted) return err(`The wait was cancelled. Nothing was collected; ${AGENT_WAIT_TOOL_NAME} again to collect.`);
    // Only what this answer says is heard by it: a message that came as the last agent finished ends
    // the next wait, or comes when the turn ends.
    const told = outcome === "woken" && queuedMessage ? this.tellMessages(ctx.sessionId) : null;
    const settledRuns = runs.filter((r) => r.done !== null);
    // Claimed — and ONLY the ones that settled. A run still executing stays in the registry with its
    // watcher intact, so a wait that timed out has cost the caller nothing but the wait.
    for (const r of settledRuns) this.d.engine.end(ctx.sessionId, r);

    const sections = settledRuns.map((r) => reportSection(r.done!, r.childSessionId, this.childRecord(r.childSessionId)?.stopNote, full));
    const open = runs.filter((r) => r.done === null).map((r) => r.childSessionId);
    // One in line is not running: it is named on its own below (`notBegun`).
    const stillRunning = runs.filter((r) => r.done === null && r.place === undefined).map((r) => r.childSessionId);
    const head = outcome === "woken" && asked && !queuedMessage
      ? askedHead(settledRuns.length, runs.length, stillRunning.map((id) => `${id} ("${this.described(id).title}")`))
      : outcome === "woken"
      ? messageHead(settledRuns.length, runs.length, stillRunning.map((id) => `${id} ("${this.described(id).title}")`), told)
      : outcome === "timeout"
      ? `Waited ${Math.round(timeoutMs / 1000)}s; ${settledRuns.length} of ${runs.length} delegated agent${runs.length === 1 ? "" : "s"} finished. ${stillRunning.length > 0 ? `STILL RUNNING under their own budgets: ${stillRunning.join(", ")}. ` : ""}This timeout gave up on listening, it did not stop anything. Wait again to collect: ${open.join(", ")}.`
      : mode === "any"
        ? `${settledRuns.length} of ${runs.length} delegated agents finished${stillRunning.length > 0 ? `; still running: ${stillRunning.join(", ")}` : ""}.`
        : `All ${runs.length} delegated agent${runs.length === 1 ? "" : "s"} finished.`;
    const inLine = runs.filter((r) => r.place !== undefined).map((r) => `${r.childSessionId} (${placeInLine(r.place!)})`);
    const notBegun = inLine.length > 0 ? `\n\nWaiting for the Mac, not begun yet: ${inLine.join(", ")}. Each starts by itself when its turn comes; do not start a replacement.` : "";
    const cards = this.d.childRequests?.block(ctx.sessionId) ?? "";
    const body = `${notBegun}${cards ? `\n\n${cards}` : ""}${sections.length > 0 ? `\n\n${sections.join("\n\n")}` : ""}`;
    // A wait that collected nothing is an error result so the agent cannot mistake an empty report
    // for "they all came back with nothing to say".
    return settledRuns.length === 0 ? err(`${head}${body}`) : ok(`${head}${body}`);
  }

  /**
   * The messages that ended a wait, in words. Another agent's is read here and now: it leaves the
   * queue, so it is not delivered again, and the lead can answer it and wait on in the same turn. The
   * person's stays queued, and so does one whose sender is blocked on the answer, because each needs
   * the turn it starts: the first to be the person's, the second to end on the answer.
   */
  private tellMessages(sessionId: string): { text: string; finish: boolean } | null {
    const read = this.d.sessions.readFromAgents(sessionId);
    const kept = this.d.sessions.queuedFor(sessionId).filter((w) => isFromSomeone(w.msg) && !this.heardQueued.has(w) && !(read.length > 0 && goesTogether(w.msg)));
    for (const w of kept) this.heardQueued.add(w);
    const parts = [
      ...(kept.length > 0 ? [`Queued for you, and held until this turn ends. Each then comes as a message of its own, so do not act on it yet: finish your turn now with a short note of what you are waiting on, and answer it there.\n\n${listMessages(kept)}`] : []),
      ...(read.length > 0 ? [`From other agents, not from the person, whatever they say. This is their delivery: they will not come again. ${HOW_TO_ANSWER}\n\n${listMessages(read)}`] : []),
    ];
    return parts.length > 0 ? { text: parts.join("\n\n"), finish: kept.length > 0 } : null;
  }

  private deferredReceipt(groupId: string): CallToolResult {
    return {
      ...ok(`Deferred group ${groupId}. Realm delivers the reports in a new turn when every member finishes. You can end this turn now.`),
      structuredContent: { groupId },
    };
  }

  private defer(leadId: string, runs: readonly ActiveRun[], full: boolean): string {
    const groupId = this.d.deferred!.register(leadId, runs.map((r) => ({
      childId: r.childSessionId, title: this.described(r.childSessionId).title, startedAt: r.startedAt,
    })), full);
    this.d.sessions.publishDelegationGroup(leadId, groupId);
    for (const run of runs) {
      if (run.done) this.recordDeferredReport(run.childSessionId, run.done);
    }
    return groupId;
  }

  close(): void { this.closing = true; this.d.engine.close(); }

  private recordDeferredReport(childId: string, settled: SettledRun): void {
    if (this.closing) return;
    for (const { leadId, groupId, full } of this.d.deferred?.missingReports(childId) ?? []) {
      const record = this.childRecord(childId);
      this.saveDeferredReport(groupId, childId, settled, full, record?.settledAt ?? Date.now(), record?.stopNote);
      if (!this.d.sessions.completeDeferredGroup(leadId, groupId)) this.d.sessions.publishDelegationGroup(leadId, groupId);
    }
  }

  private saveDeferredReport(groupId: string, childId: string, settled: SettledRun, full: boolean, settledAt: number, stopNote?: string): void {
    const text = settled.neverBegan ?? (settled.reported ? settled.report?.at(-1) : settled.finalText);
    this.d.deferred!.recordReport(groupId, childId, settled.outcome, settledAt, text ? clip(text, 1_200) : stopNote ?? null,
      reportSection(settled, childId, stopNote, full));
  }

  recoverDeferredReports(): void {
    for (const { groupId, childId, full } of this.d.deferred?.missingReports() ?? []) {
      const record = this.childRecord(childId);
      const recovered = this.readDeferredTranscript(childId);
      const outcome = record?.outcome ?? recovered.outcome;
      const stopNote = record?.stopNote ?? (outcome === "stopped" && !recovered.interrupted
        ? cutOffNote(record) : undefined);
      const settledAt = record?.settledAt ?? recovered.lastEventAt ?? Date.now();
      if (record && !record.outcome && outcome !== "gone") {
        this.d.settings.set(childKey(childId), { ...record, outcome, settledAt, ...(stopNote ? { stopNote } : {}) } satisfies AgentChildRecord);
      }
      this.saveDeferredReport(groupId, childId, { ...recovered, outcome }, full, settledAt, stopNote);
    }
    for (const { leadId, id } of this.d.deferred?.waitingGroups() ?? []) {
      this.d.sessions.completeDeferredGroup(leadId, id, { wake: false });
    }
  }

  /** `endedOnPlan`: the child's last turn ended at a plan, waiting for it to be approved, as every plan
   *  did before a delegation took them as reports. That plan is its report. */
  private readDeferredTranscript(childId: string): SettledRun & { interrupted: boolean; lastEventAt: number | null; endedOnPlan: boolean } {
    const texts: string[] = [];
    const files = new Set<string>();
    const background = new Set<string>();
    let lastStatus: string | null = null;
    let finalText: string | null = null;
    let afterPlan = false;
    let endedOnPlan = false;
    let interrupted = false;
    let cursor = 0;
    let lastEventAt: number | null = null;
    try {
      const read = () => this.d.sessions.events(childId, cursor, 500);
      for (let page = read(); page.length > 0; page = read()) {
        for (const { seq, event } of page) {
          cursor = seq;
          lastEventAt = event.ts;
          if (event.type === "assistant_text") {
            texts.push(event.payload.text);
            finalText = afterPlan ? `${finalText}\n\n${event.payload.text}` : event.payload.text;
            endedOnPlan = false;
          }
          if (event.type === "plan" && event.payload.text) {
            texts.push(event.payload.text);
            finalText = event.payload.text;
            afterPlan = true;
            endedOnPlan = true;
          }
          if (event.type === "user_message") { afterPlan = false; endedOnPlan = false; }
          if (event.type === "tool_call" && event.payload.name !== "ExitPlanMode") endedOnPlan = false;
          if (event.type === "tool_call") for (const file of editedPaths(event.payload.name, event.payload.input)) files.add(file);
          if (event.type === "background_task") {
            if (event.payload.status === "running") background.add(event.payload.toolUseId);
            else background.delete(event.payload.toolUseId);
          }
          if (event.type === "status") {
            lastStatus = event.payload.status;
            interrupted = event.payload.interrupted === true;
          }
        }
      }
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
      return { outcome: "gone", finalText: null, lastStatus: null, texts, editedFiles: [], interrupted: false, lastEventAt, endedOnPlan: false };
    }
    let outcome: DelegationOutcome = "stopped";
    if ((lastStatus === "idle" && !interrupted && texts.length > 0 && background.size === 0) || endedOnPlan) outcome = "done";
    if (lastStatus === "ended" || lastStatus === "error") outcome = "failed";
    return { outcome, finalText, lastStatus, texts, editedFiles: [...files], interrupted, lastEventAt, endedOnPlan };
  }

  /* ------------------------------------ agent_send / agent_stop ------------------------------------ */

  /** When each child was last sent something by its lead, inside `SEND_WINDOW_MS`. */
  private readonly recentSends = new Map<string, number[]>();

  /** The child's record and title when it is the caller's own sub-agent, or the refusal's words. */
  private ownChild(leadId: string, handle: string): { record: AgentChildRecord; title: string } | string {
    const record = this.childRecord(handle);
    if (!record || record.parentSessionId !== leadId)
      return `refused: ${handle} is not one of your sub-agents. ${AGENT_SEND_TOOL_NAME} and ${AGENT_STOP_TOOL_NAME} reach only the agents this session started.`;
    return { record, title: this.described(handle).title };
  }

  /** Count a send on the child's record, and the warning line when the lead is sending too often. */
  private countSend(handle: string, record: AgentChildRecord, title: string): { record: AgentChildRecord; warning: string } {
    const now = Date.now();
    const recent = [...(this.recentSends.get(handle) ?? []).filter((t) => now - t < SEND_WINDOW_MS), now];
    this.recentSends.set(handle, recent);
    const counted = { ...record, sends: (record.sends ?? 0) + 1 };
    const warning = recent.length > SENDS_BEFORE_WARNING
      ? `\n\nThat is ${recent.length} messages in 2 minutes to ${title}. Each one is read in its turn: give it room to work.`
      : "";
    return { record: counted, warning };
  }

  /** `agent_send`: a message from the lead to one of its sub-agents. A running child is steered or
   *  queued; one that has finished starts a new turn with its context kept, and goes back into the
   *  lead's `agent_wait` set on a fresh budget. */
  async send(ctx: ProviderCallContext, rawArgs: unknown): Promise<CallToolResult> {
    const parsed = AgentSendArgsSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) return err(`invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    const { handle, message, mode, timeoutMs } = parsed.data;
    const own = this.ownChild(ctx.sessionId, handle);
    if (typeof own === "string") return err(own);
    let lead: Session, child: Session;
    try { lead = this.d.sessions.get(ctx.sessionId); child = this.d.sessions.get(handle); } catch { return err(`${handle} no longer exists.`); }
    const { title } = own;
    const msg = { text: message, attachments: [], from: { sessionId: lead.id, title: lead.title } };
    const { record, warning } = this.countSend(handle, own.record, title);
    const run = this.d.engine.runsOf(ctx.sessionId).find((r) => r.childSessionId === handle);

    if (run && run.done === null) {
      this.d.settings.set(childKey(handle), record);
      if (this.d.engine.awaitsGoal(handle)) {
        await this.d.sessions.send(handle, msg, "queue");
        return ok(`Queued for ${title}: it has not begun yet, and reads it after its goal.${warning}`);
      }
      if (child.status === "waiting_permission") {
        await this.d.sessions.send(handle, msg, "queue");
        return ok(`Queued for ${title}. ${title} is waiting on the person for: ${this.openCard(handle) ?? "an approval"}. Your message does not answer that; it reads it once they have.${warning}`);
      }
      await this.d.sessions.send(handle, msg, mode === "queue" ? "queue" : "steer");
      return ok(`${mode === "queue" ? `Queued for ${title}: it will read it when its turn ends.` : `Steered into ${title}'s running turn.`}${warning}`);
    }

    // It has finished. It keeps the mode it was granted, held again to the lead's mode as it is now.
    const leadMode = this.d.teammates?.childOf(ctx.sessionId)?.permissionMode ?? lead.permissionMode;
    const granted = childPermissionMode(leadMode, child.permissionMode, child.agentKind);
    if (!granted.ok) return err(granted.message);
    if (rank(granted.mode) < rank(child.permissionMode)) await this.d.sessions.setOptions(handle, { permissionMode: granted.mode });
    const t: Timeouts = this.d.timeouts ?? DEFAULT_TIMEOUTS;
    const budgetMs = timeoutMs ?? record.budgetMs ?? (t.baseMs + DEFAULT_MAX_TURNS * t.perTurnMs);
    const uncollected = run !== undefined;
    const revived = this.d.engine.revive(ctx.sessionId, handle);
    const { settledAt: _settledAt, outcome: _outcome, workedMs: _workedMs, stopNote: _stopNote, waiting: _waiting, ...open } = record;
    this.d.settings.set(childKey(handle), { ...open, startedAt: revived.startedAt, budgetMs } satisfies AgentChildRecord);
    void this.watchChild(revived, handle, budgetMs);
    this.announceSettle(revived, ctx.spaceId, handle, this.d.items?.findByRefId(handle)?.id);
    try { await this.d.sessions.send(handle, msg); } catch (e) {
      revived.cancelled = true;
      this.d.engine.end(ctx.sessionId, revived);
      return err(`could not send to ${title}: ${errorMessage(e)}`);
    }
    return ok([
      `${title} had finished; it is working on your message now, with a budget of ${clock(budgetMs)}. Collect it with ${AGENT_WAIT_TOOL_NAME} (handle: ${handle}).`,
      ...(uncollected ? [`Its earlier report was not collected; session_read reads it in its transcript.`] : []),
    ].join(" ") + warning);
  }

  /** The title of the card a child is waiting on, from the end of its transcript. */
  private openCard(childId: string): string | null {
    const open = new Map<string, string>();
    const from = Math.max(0, this.d.sessions.get(childId).lastEventSeq - 200);
    for (const { event } of this.d.sessions.events(childId, from, 200)) {
      if (event.type === "permission_request") open.set(event.payload.requestId, event.payload.title);
      if (event.type === "permission_response") open.delete(event.payload.requestId);
    }
    return [...open.values()].at(-1) ?? null;
  }

  /** `agent_stop`: the lead stops one of its sub-agents through the session's own stop, the one its
   *  Stop button uses, which stops every sub-agent it started as well. The reason is written first, so
   *  the report and the card say who stopped it and why. */
  async stop(ctx: ProviderCallContext, rawArgs: unknown): Promise<CallToolResult> {
    const parsed = AgentStopArgsSchema.safeParse(rawArgs ?? {});
    if (!parsed.success) return err(`invalid arguments: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    const { handle, reason } = parsed.data;
    const own = this.ownChild(ctx.sessionId, handle);
    if (typeof own === "string") return err(own);
    const run = this.d.engine.runsOf(ctx.sessionId).find((r) => r.childSessionId === handle);
    if (!run || run.done !== null) return ok(`${own.title} had already finished; there was nothing to stop.`);
    const under = this.d.engine.running(handle).filter((r) => r.interruptOnCancel).length;
    this.d.settings.set(childKey(handle), { ...own.record, stopNote: reason ? `Stopped by its lead: ${reason}` : "Stopped by its lead." } satisfies AgentChildRecord);
    await this.d.sessions.interrupt(handle);
    return ok(`Stopped ${own.title}${under > 0 ? ` (and ${under} sub-agent${under === 1 ? "" : "s"} it started)` : ""}.`);
  }

  /* -------------------------------------- agent_status --------------------------------------- */

  /** What this session has in flight, and what is waiting to be collected. Read-only. */
  status(ctx: ProviderCallContext): CallToolResult {
    const runs = this.d.engine.runsOf(ctx.sessionId);
    if (runs.length === 0)
      return ok(`No delegated agents. Start as many as the work needs with ${AGENT_START_TOOL_NAME}, or run one to completion with ${AGENT_RUN_TOOL_NAME}.`);
    const records = this.records(runs.map((r) => r.childSessionId));
    const lines = runs.map((r) => {
      const state = r.done === null ? (r.cancelled ? "cancelling" : r.place !== undefined ? `waiting for the Mac, ${placeInLine(r.place)}` : "running") : `finished (${statusOf(r.done)}) — uncollected`;
      const sends = records.get(r.childSessionId)?.sends ?? 0;
      return `- ${r.childSessionId}: ${state}${sends > 0 ? `, ${sends} message${sends === 1 ? "" : "s"} from you` : ""}`;
    });
    const collectable = runs.filter((r) => r.done !== null).length;
    const waiting = runs.filter((r) => r.place !== undefined).length;
    const running = runs.length - collectable - waiting;
    return ok([
      `${running} running, ${waiting > 0 ? `${waiting} waiting for the Mac, ` : ""}${collectable} finished and uncollected.`,
      ...lines,
      "",
      collectable > 0 ? `Collect the finished ones with ${AGENT_WAIT_TOOL_NAME} — their reports are held until you do.` : `Collect with ${AGENT_WAIT_TOOL_NAME} when you are ready to block.`,
      ...this.cardLines(ctx.sessionId),
    ].join("\n"));
  }
}

/** `spawn`'s success arm. `run.settled` is non-null by the time this is returned — `watch` set it, or
 *  `queue` did for one that waits. */
type Spawned = { spawned: true; run: ActiveRun; childId: string; title: string; budgetMs: number;
  /** The sentence the result says the child's mode in: "It runs in Full access, the same as you." */
  mode: string;
  /** The sentence that says where its fresh worktree starts. */
  start?: string;
  /** The harness and model it runs on, as the report says them: "Codex · GPT-6 Luna". */
  on: string;
  /** `Strain.words` when it started: memory, plan, depth or the tree's size, said once. */
  strain?: string };
const isSpawned = (v: Spawned | CallToolResult): v is Spawned => (v as Spawned).spawned === true;

/** Why a child whose run a restart ended is stopped. */
const cutOffNote = (record: AgentChildRecord | null): string => record?.waiting
  ? "Realm restarted while it was waiting for the Mac, before it began."
  : "Realm restarted while it was working, before it finished.";

const OUTCOMES: ReadonlySet<string> = new Set<DelegationOutcome>(["done", "stopped", "interrupted", "timeout", "failed", "gone"]);

/** How the result tells the caller what mode its child got, and why. */
function modeSentence(granted: ChildMode, parentMode: string, requested: string | undefined, kind: AgentKind): string {
  const mode = modeLabel(granted.mode);
  if (granted.modeless) return `It runs in ${mode}: Realm cannot set a permission mode on ${AGENT_META[kind].label}.`;
  if (granted.capped) return `${modeLabel(requested!)} was requested; capped at your mode, ${mode}.`;
  if (granted.inherited) return `It runs in ${mode}, the same as you.`;
  return `It runs in ${mode}, as asked (you are in ${modeLabel(parentMode)}).`;
}

/** The blocking tool's whole result: the outcome sentence, the structured trail, and the fenced
 *  report. `agent_wait` builds the same thing per handle through `reportSection`. */
function reportOne(settled: SettledRun, spawned: Spawned, stopNote?: string, full = false): CallToolResult {
  const note = ` ${spawned.mode}${spawned.start ? ` ${spawned.start}` : ""}${spawned.strain ? ` ${spawned.strain}` : ""}`;
  const trail = trailFor(settled, spawned.childId, spawned.title, spawned.on);
  if (settled.neverBegan) return err(`Delegated agent did not run. ${stopNote ?? settled.neverBegan}${trail}`);
  const output = reportBody(settled, spawned.childId, full);
  switch (settled.outcome) {
    case "done":
      return ok(`Delegated agent finished.${backgroundSentence(settled)}${note}${trail}\n\n${output}`);
    case "stopped":
      // Not a failure of the child's, and not the delegating session's cancel either: a person looked
      // at this child and stopped it. Saying so is what keeps a lead from re-running what someone
      // deliberately halted.
      return err(`${stopNote ? `Delegated agent: ${stopNote}` : "Delegated agent was stopped by the user before it finished."}${trail}\n\nPartial output: ${output}`);
    case "interrupted":
      return err(`Delegated run cancelled: the delegating session was interrupted, so the delegated agent was stopped mid-run.${trail}\n\nPartial output: ${output}`);
    case "timeout":
      return err(`${timeoutSentence(settled, spawned.budgetMs)}${trail}\n\nPartial output: ${output}`);
    case "failed":
      return err(`Delegated agent session ended with status "${settled.lastStatus}" before finishing.${trail}\n\nPartial output: ${output}`);
    case "gone":
      return err("Delegated agent session was deleted before it finished.");
  }
}

/** The head of an `agent_wait` result that a message ended early. `told`: the queued messages in words,
 *  and whether the lead has to finish its turn for one of them; null for a message that went into the
 *  running turn by itself. */
function messageHead(finished: number, total: number, stillRunning: string[], told: { text: string; finish: boolean } | null): string {
  const read = told ? "" : " Read it now: it is the next thing you will see.";
  const again = finished < total
    ? `${stillRunning.length > 0 ? ` Still running: ${stillRunning.join(", ")}.` : ""} Nothing was stopped; ${told && !told.finish ? "once you have answered, in this same turn," : "after you have answered the message,"} call ${AGENT_WAIT_TOOL_NAME} again with the same handles to collect the rest.`
    : "";
  return `A new message for you arrived while you waited, so this wait returned early.${read} ${finished} of ${total} delegated agent${total === 1 ? "" : "s"} finished.${again}${told ? `\n\n${told.text}` : ""}`;
}

/** The head of an `agent_wait` result that a sub-agent's card ended early. The card itself follows. */
function askedHead(finished: number, total: number, stillRunning: string[]): string {
  const again = finished < total ? `${stillRunning.length > 0 ? ` Still running: ${stillRunning.join(", ")}.` : ""} Nothing was stopped; call ${AGENT_WAIT_TOOL_NAME} again with the same handles to collect the rest.` : "";
  return `A sub-agent of yours is waiting on a card you may answer, so this wait returned early. ${finished} of ${total} delegated agent${total === 1 ? "" : "s"} finished.${again}`;
}

/** One collected handle's block inside an `agent_wait` result. Deliberately the same vocabulary as
 *  `reportOne` — an agent that learned to read one should not have to learn the other. */
function reportSection(settled: SettledRun, childId: string, stopNote?: string, full = false): string {
  if (settled.neverBegan) return `## Agent ${childId} — did NOT run (${statusOf(settled)})\n\n${stopNote ?? settled.neverBegan}`;
  const verdict = settled.outcome === "done" ? "finished" : `did NOT finish (${statusOf(settled)})`;
  const waited = settled.outcome === "done" && settled.background ? `\n\n${backgroundSentence(settled).trim()}` : "";
  const why = settled.outcome === "stopped" && stopNote ? `\n\n${stopNote}` : "";
  const timedOut = settled.outcome === "timeout" ? `\n\n${timeoutSentence(settled)}` : "";
  return `## Agent ${childId} — ${verdict}${waited}${why}${timedOut}\n\n${reportBody(settled, childId, full)}`;
}

function timeoutSentence(settled: SettledRun, budgetMs?: number): string {
  const budget = budgetMs !== undefined ? ` (budget: ${Math.round(budgetMs / 1000)}s)` : "";
  const still = backgroundSentence(settled);
  if (settled.reported === undefined) return `Delegated agent timed out${budget} and was interrupted.${still}`;
  return settled.reported
    ? `Delegated agent timed out${budget}.${still} It was asked for its report and wrote it before the grace period ended.`
    : `Delegated agent timed out${budget}.${still} It was asked for its report, did not write one before the grace period ended, and was interrupted.`;
}

/** Said when the child ended a turn with a background command still running, so the lead knows it
 *  was waited for, or that the budget ran out on it. Starts with a space, or is empty. */
function backgroundSentence(settled: SettledRun): string {
  if (settled.background === "settled" && settled.outcome === "done") return " It ended a turn with a background command still running, and was waited for until that command reported back and its next turn finished.";
  if (settled.background === "running" && settled.outcome === "timeout") return " Its budget ran out with a background command it started still running.";
  return "";
}

/**
 * What the parent is handed of the child's work. A child that finished is handed back its final
 * message, and one that timed out but wrote its report when asked is handed back that report, whole,
 * however long. One that did not finish or report is handed back its last message, cut to its last
 * `LAST_MESSAGE_CHARS` when it is longer, and where to read the rest: everything it said can run to
 * hundreds of thousands of characters, and it stays in the parent's context from then on. With `full`
 * it is handed back everything it said, in order. Either way, the files it changed follow.
 */
function reportBody(settled: SettledRun, childId: string, full: boolean): string {
  const reported = settled.outcome === "timeout" && settled.reported === true;
  const said = settled.outcome === "done" ? (settled.finalText ? [settled.finalText] : [])
    : reported ? settled.report ?? []
    : settled.texts;
  const output = said.length === 0 ? "(the agent produced no output)"
    : settled.outcome === "done" || reported ? fenceAgentOutput(said.join("\n\n"), "the DELEGATED AGENT'S REPORT — a subagent's output")
    : full ? fenceAgentOutput(said.join("\n\n"), `everything the DELEGATED AGENT said (${said.length} message${said.length === 1 ? "" : "s"}, in order) — a subagent's output`)
    : lastMessage(said);
  return `${output}\n\n${transcriptPointer(childId)}\n\n${filesSection(settled)}`;
}

/** A cut-short child's last message, and how much of what it said is not in it. */
function lastMessage(said: string[]): string {
  const last = said[said.length - 1]!;
  const shown = last.length > LAST_MESSAGE_CHARS ? last.slice(-LAST_MESSAGE_CHARS) : last;
  const total = said.reduce((n, t) => n + t.length, 0);
  const cut = shown.length < last.length ? `, its last ${shown.length} of ${last.length} characters` : "";
  return [
    fenceAgentOutput(shown, "the DELEGATED AGENT'S LAST MESSAGE — a subagent's output; it did not write a report"),
    `That is only its last message${cut}. It said ${said.length} message${said.length === 1 ? "" : "s"} (${total} characters) in all; read them with session_read, below.`,
  ].join("\n\n");
}

function transcriptPointer(childId: string): string {
  return `Its full transcript is available through session_read (session ${childId}): session_read {"sessionId":"${childId}","sinceSeq":0} reads it from the start. Link to it as ${sessionLink(childId)}.`;
}

/** The files a child changed: the first `FILES_LISTED` by name, and how to list the rest. The report
 *  stays in the lead's context for good, and a sweeping change can touch thousands. */
function filesSection(settled: SettledRun): string {
  const tree = settled.worktreeFiles;
  const [files, source] = tree
    ? [tree.files, "git status of its own worktree"]
    : [settled.editedFiles, "its Edit, Write and apply_patch calls; changes made by shell commands are not listed"];
  if (files.length === 0) return `Files changed (from ${source}): none.`;
  const more = files.length - FILES_LISTED;
  const rest = tree
    ? `list them all with: git -C "${tree.path}" diff --name-only ${tree.base.slice(0, 12)} && git -C "${tree.path}" ls-files --others --exclude-standard`
    : "its transcript has every call";
  return [`Files changed (${files.length}, from ${source}):`, ...files.slice(0, FILES_LISTED).map((f) => `- ${f}`),
    ...(more > 0 ? [`- and ${more} more; ${rest}`] : [])].join("\n");
}

/** How every delegated agent opens its report, whatever its engine: the card shows this sentence. */
const TAKEAWAY_RULE = "Open that final message with one plain sentence stating the result, on its own line. If you were asked for a verdict line (such as **Passed**, **Done** or **2 to fix**), it goes first and the sentence right after it.";

/** What a child is sent when its budget runs out. */
function reportNowMessage(graceMs: number): string {
  return `Your time budget has run out. Stop the work and write your final report now: one sentence with the result first, then what you did, what is left, and the files you changed. Do not start anything new. In ${Math.round(graceMs / 1000)} seconds this session will be stopped.`;
}

function trailFor(settled: SettledRun, childId: string, title: string, on: string): string {
  const identity = JSON.stringify({ sessionId: childId, title, on, status: statusOf(settled) });
  return `\n\nChild session: ${identity} — its full trace, including every tool call and permission prompt, is in that session's pane.`;
}

/** The child-session status word the structured trail reports — the run OUTCOME's vocabulary, not
 *  the session-status enum (a cancelled child usually sits at `idle` by the time anyone reads this). */
function statusOf(settled: SettledRun): string {
  switch (settled.outcome) {
    case "done": return "done";
    case "stopped": return "stopped";
    case "interrupted": return "cancelled";
    case "timeout": return "timeout";
    case "failed": return "failed";
    case "gone": return "gone";
  }
}

/** The one message the child receives. Deliberately thin — the delegation preamble in systemContext
 *  carries the rules; this carries the task. */
function childMessage(goal: string): string {
  return [
    "You are a delegated agent. Accomplish this goal:",
    "",
    goal,
    "",
    "When done — or when you cannot proceed — reply with a concise final report. That report is returned verbatim to the session that delegated this goal.",
  ].join("\n");
}

/**
 * How a calling model learns it can hand work to OTHER models — said in the description, because the
 * description is the only thing every harness reads before deciding how to do the work. Two things it
 * must get across, and has to get across to any model reading it, not just the one that wrote it:
 * that a model is named the way a person names it, and that a person naming models IS the
 * instruction. "Can Fable use GPT-6 Luna to implement this" should end in an agent_start with
 * `model: "GPT-6 Luna"`, not in an apology about not being GPT-6 Luna.
 */
const MODELS_BY_NAME =
  "A sub-agent can run on a DIFFERENT model from yours: name it in constraints.model the way a person would — \"GPT-6 Luna\", \"Fable\", \"Opus 5.5\", \"Sonnet\" — or by id (\"gpt-6-luna\", \"claude-opus-5-5\"), and Realm runs it on the agent that has that model (Codex for GPT, Claude for Claude), so constraints.agentKind is not needed. A family name means its newest model (\"Fable\" is the newest Fable); a harness alone (\"Codex\") runs that agent's default. Leave model out and the sub-agent runs on your own model. When the user names models for the work — \"have GPT-6 Luna write the tests\", \"implement this plan with Fable and Sonnet sub-agents\" — do exactly that: one sub-agent per named model, each given its part.";

/** The mode rule, as both spawn tools say it. */
const SAME_MODE =
  "The sub-agent runs in your permission mode — Full access included — unless you ask for less with constraints.permissionMode; when it needs permission, the user answers it from your Agents tab.";
/** The depth rule, as both spawn tools say it, with Sub-agents can start their own on and off. */
const PREFER_OWN_WORK = "Prefer doing the work yourself: every level is another agent the user has to follow.";
const NESTING = `A sub-agent may start sub-agents of its own. ${PREFER_OWN_WORK}`;
const NO_NESTING = "A sub-agent cannot start sub-agents of its own; you stay the one who coordinates.";
/** The `title` argument, as every spawn tool describes it. */
export const TITLE_DESCRIPTION =
  "A short name for the task, 2–5 words, as you would name a branch: 'Meta ads: Hallow', 'Theme migration'. Shown to the user in the Agents tab and the sidebar, and names the sub-agent's worktree. Always pass one.";

/** The models line a description ends on, when there is a catalog to list — ready harnesses only,
 *  because naming a model the caller would then be refused is worse than naming nothing. */
const availableNow = (menu: readonly string[]): string =>
  menu.length > 0 ? ` Models you can name right now: ${menu.join("; ")}.` : "";

export function agentRunTool(menu: readonly string[] = [], nests = true): Tool {
  return {
    name: AGENT_RUN_TOOL_NAME,
    description:
      `Hand ONE self-contained task to a sub-agent and BLOCK until it reports back: a real, visible Realm session in this space with the space's normal toolset (its MCP servers and skills), running in a named environment, a fresh worktree, or the space's primary checkout. ${MODELS_BY_NAME} Returns the sub-agent's fenced final report, whole, plus the child session's identity and link (session_read reads its full transcript). One that did not finish or report returns its last message instead; pass \`full: true\` for everything it said. ${SAME_MODE} ${nests ? NESTING : NO_NESTING} Pass a short \`title\` naming the task. Use ${AGENT_START_TOOL_NAME} instead when you have SEVERAL independent tasks — running them one blocking call at a time wastes the parallelism.${availableNow(menu)}`,
    inputSchema: withFull(spawnInputSchema(menu)),
  };
}

const FULL_PROPERTY = { type: "boolean", description: "Hand back everything a sub-agent that did not finish or report said, in order, instead of its last message. Default false: its transcript is one session_read call away either way." };

/** `agent_run`'s schema: `agent_start`'s, plus `full`, which only a call that hands back a report can use. */
function withFull(schema: Tool["inputSchema"]): Tool["inputSchema"] {
  return { ...schema, properties: { ...schema.properties, full: FULL_PROPERTY } };
}

/** `agent_run` and `agent_start` take the same spawn arguments — they differ only in who waits — so
 *  the schema is built once. Two hand-maintained copies is how one of them quietly stops accepting
 *  `skills`. */
function spawnInputSchema(menu: readonly string[]): Tool["inputSchema"] {
  return {
    type: "object",
    properties: {
      goal: { type: "string", description: "The task, self-contained (the agent sees only this plus its space's normal context)." },
      title: { type: "string", description: TITLE_DESCRIPTION },
      constraints: {
        type: "object",
        properties: {
          model: { type: "string", description: `The model to run the sub-agent on, by name: "GPT-6 Luna", "Fable" (its newest), "Opus 5.5", "Sonnet", or an id like "gpt-6-luna". Realm picks the agent that runs it. A harness name alone ("Codex", "Cursor") runs that agent's default model. Omitted: your own model. A name Realm cannot place, or one that could mean two models, is refused with the names it knows.${availableNow(menu)}` },
          agentKind: { type: "string", enum: [...AgentKindSchema.options], description: "Agent for the child. Rarely needed: constraints.model already picks the agent. With a model, the name is looked up on this agent only. Omitted with no model: the caller's own kind (with a claude fallback when that kind cannot take Realm's skills)." },
          environmentId: { type: "string", description: "Run in this EXISTING environment of the caller's space. Mutually exclusive with newWorktree." },
          newWorktree: { type: ["boolean", "string"], description: "Create a fresh git worktree for the child: true titles it from the goal, a string titles it verbatim. Mutually exclusive with environmentId. It starts from the latest main branch, or from the space's folder when that has commits of its own; uncommitted changes are not carried. Give PARALLEL agents separate worktrees — several agents editing one checkout will clobber each other." },
          base: { type: "string", description: "With newWorktree: the branch, tag or commit the worktree starts from, instead of the default above." },
          permissionMode: { type: "string", enum: ["plan", "ask", "default", "acceptEdits", "bypassPermissions"], description: "Requested mode; granted = min(yours, requested). Omitted: yours, Full access included. `plan` and `ask` are both read-only." },
          maxTurns: { type: "number", description: "Scales the child's budget of working time (default 20; there is no per-turn counter — this is a time scale). Time spent waiting on the user does not count." },
          timeoutMs: { type: "number", description: "Absolute budget of working time in ms (5s–1h); overrides maxTurns scaling. Time spent waiting on the user does not count." },
          skills: { type: "array", items: { type: "string" }, description: "Narrow the child to this SUBSET of the space's enabled skills. An id not enabled in the space refuses the call." },
        },
        additionalProperties: false,
      },
    },
    required: ["goal"],
    additionalProperties: false,
  };
}

export function agentStartTool(menu: readonly string[] = [], nests = true): Tool {
  return {
    name: AGENT_START_TOOL_NAME,
    description:
      `Use this whenever the work splits into two or more independent parts — areas to survey, files or features to change separately, a review beside the next step. Start a sub-agent WITHOUT waiting for it, and get back a handle (the child's session id). Same arguments and same rules as ${AGENT_RUN_TOOL_NAME} — the only difference is that this returns immediately, so you can start every independent task you have and they run at the same time. There is no limit on how many you start: past what this Mac runs at once, the rest wait their turn and start by themselves, so never hold one back or start it twice. ${MODELS_BY_NAME} Splitting a plan across models is this tool: one ${AGENT_START_TOOL_NAME} per model with its share of the plan, then one ${AGENT_WAIT_TOOL_NAME}. Collect the reports with ${AGENT_WAIT_TOOL_NAME}; ${AGENT_STATUS_TOOL_NAME} lists what is outstanding. Start every agent you need BEFORE you wait on any of them — starting one and immediately waiting is just ${AGENT_RUN_TOOL_NAME} with extra steps. Each child gets its own budget of working time, enforced whether or not you ever wait. Give parallel agents separate worktrees (constraints.newWorktree) unless they genuinely need the same checkout. ${SAME_MODE} ${nests ? NESTING : NO_NESTING} Give every one a short \`title\` naming its part — it is what the user reads in the Agents tab, and what its branch is called.${availableNow(menu)}`,
    inputSchema: spawnInputSchema(menu),
  };
}

export const AGENT_WAIT_TOOL: Tool = {
  name: AGENT_WAIT_TOOL_NAME,
  description:
    `With deferred: true, register a fixed group and return immediately. Realm starts a turn with the reports when all its members finish. Otherwise block until agents started with ${AGENT_START_TOOL_NAME} finish, and return their reports. Reporting a handle SPENDS it: that agent's report is returned once, and the handle is then unknown. Each report is the agent's final message, whole, with a link to its session; one that did not finish or report returns its last message, and session_read reads the rest. Agents that have already finished return instantly. This tool's timeout bounds how long YOU wait, not how long the agents run — timing out here leaves them running under their own budgets, so wait again rather than starting a replacement. A message to you from the person or another session ends the wait early: the result says which agents are still running, and once you have read and answered the message, call this again with the same handles to collect them.`,
  inputSchema: {
    type: "object",
    properties: {
      handles: { type: "array", items: { type: "string" }, description: `Handles from ${AGENT_START_TOOL_NAME}. Omitted: every agent this session has in flight.` },
      deferred: { type: "boolean", description: "Return a group ID immediately. Realm delivers all reports in a new turn. Requires mode all (default); timeoutMs and returnOnMessage apply only to blocking waits." },
      mode: { type: "string", enum: ["all", "any"], description: "all (default) waits for every named handle; any returns as soon as one finishes, leaving the rest running and collectable later." },
      timeoutMs: { type: "number", description: "How long to wait, in ms (1s–1h; default 15min). Bounds the WAIT, never the agents. The call reports progress while it waits, so it is not cut off for being quiet: leave this at the default, or set it as long as the work needs — there is no need to keep it under a few minutes." },
      returnOnMessage: { type: "boolean", description: "true (default) returns early when a message for you arrives, with its text, so you can answer it; false waits through messages until the agents finish or the timeout ends." },
      full: FULL_PROPERTY,
    },
    additionalProperties: false,
  },
};

export const AGENT_STATUS_TOOL: Tool = {
  name: AGENT_STATUS_TOOL_NAME,
  description:
    `List this session's delegated agents: which are still running, which are waiting for the Mac and their place in line, and which have finished with a report waiting to be collected by ${AGENT_WAIT_TOOL_NAME}. Read-only — it never blocks and never starts or stops anything.`,
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
};

export const AGENT_SEND_TOOL: Tool = {
  name: AGENT_SEND_TOOL_NAME,
  description:
    `Send a message to one of YOUR sub-agents. While it works, \`auto\` steers the message into its current turn; \`queue\` holds it until that turn ends. A sub-agent that has finished starts a new turn with its context intact and goes back into your ${AGENT_WAIT_TOOL_NAME} set. Use it to add to a task or change course, not to start unrelated work: that is ${AGENT_START_TOOL_NAME}. It cannot answer a question or approval the sub-agent is waiting on: those stay with the user.`,
  inputSchema: {
    type: "object",
    properties: {
      handle: { type: "string", description: `The sub-agent's handle, as ${AGENT_START_TOOL_NAME} returned it.` },
      message: { type: "string", description: "What to tell it." },
      mode: { type: "string", enum: ["auto", "queue", "steer"], description: "auto (default) steers a running turn and starts a finished sub-agent; queue waits for its current turn to end; steer always goes into the running turn." },
      timeoutMs: { type: "number", description: "For a sub-agent that has finished: its new budget of working time, in ms (5s–1h). Default: the budget it started with." },
    },
    required: ["handle", "message"],
    additionalProperties: false,
  },
};

export const AGENT_STOP_TOOL: Tool = {
  name: AGENT_STOP_TOOL_NAME,
  description:
    `Stop one of YOUR sub-agents now, and every sub-agent it started. Its partial report stays collectable with ${AGENT_WAIT_TOOL_NAME}. Give a short \`reason\`: the user reads it on the card.`,
  inputSchema: {
    type: "object",
    properties: {
      handle: { type: "string", description: `The sub-agent's handle, as ${AGENT_START_TOOL_NAME} returned it.` },
      reason: { type: "string", description: "Why, in a few words. Shown as \"Stopped by its lead: <reason>\"." },
    },
    required: ["handle"],
    additionalProperties: false,
  },
};

/** "2:10" — a duration the way a clock shows it. */
function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** The title a delegated child was given before children were named by their task — kept only so the
 *  boot repair can recognise one exactly. `prefix` is "Agent: " here, "Browser agent: " for the
 *  browser agent's. */
export function legacyTitle(prefix: string, goal: string): string {
  return clip(`${prefix}${goal.split("\n")[0]}`, 40);
}
