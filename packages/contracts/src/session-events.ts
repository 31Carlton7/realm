import { z } from "zod";
import { PlanAlertSchema, PlanLimitsUnavailableSchema, PlanWindowSchema } from "./plan-limits";
import { MentionRefSchema } from "./mention-refs";
import { MAX_TAB_REFS, TabCardSchema } from "./tab-context";
import { AskAnswersSchema, AskCardSchema } from "./ui-ask";
import { AppViewRefSchema } from "./mcp-apps";
import { MoveConversationSchema, MovePlaceSchema, MoveStepSchema } from "./session-move";
import { IdSchema } from "./ids";
import { AgentViewSenderSchema } from "./agent-views";
import { DelegationGroupSchema } from "./delegation";

export const RUN_LABEL_POOL_VERSION = 2;

const TurnDeliverableSchema = z.object({
  path: z.string(),
  kind: z.enum(["video", "image", "pdf", "html", "document", "code", "audio", "data", "other"]),
  size: z.number().int().nonnegative(),
  change: z.enum(["made", "changed"]),
  named: z.literal(true).optional(),
});

const P = {
  delegation_completed: z.lazy(() => DelegationGroupSchema),
  /** `from` is present ONLY when another session delivered this message (Plan 20's interjection).
   *  Absent means the user typed it, and absence is the ordinary case — the same polarity
   *  `dispatchedBy` uses. Optional so every row ever written still parses; no migration, no backfill.
   *  The pane reads it to label the bubble: rendering another agent's words as the user's would be a
   *  lie by omission, and the user would believe they had typed it. */
  user_message: z.object({
    text: z.string(),
    /** The server's delivery identity. A reports turn carries Realm's text; a follow-up carries the person's. */
    delegation: z.object({ groupId: IdSchema, deliveryId: IdSchema, kind: z.enum(["reports", "follow-up"]) }).optional(),
    attachments: z.array(z.object({ path: z.string(), mime: z.string() })),
    /** Another session's agent wrote it. `teammateId` when that session is a teammate's
     *  (`team_message`), so the transcript can draw who sent it. */
    from: z.object({ sessionId: z.string(), title: z.string(), teammateId: z.string().optional() }).optional(),
    /** It started no turn of its own: it came with the message before it, or was read by a turn already
     *  running (`agent_wait`). So a teammate's meter does not count it as a wake. */
    joined: z.literal(true).optional(),
    /** Left for the chat to read (`team_message` with `kind: "fyi"`), and handed over with this turn. */
    fyi: z.literal(true).optional(),
    /** The team board wrote it, about something Realm saw: `from` names Realm, and no session. */
    board: z.literal(true).optional(),
    /** This turn was written by the session's own goal rather than typed by anyone — a continuation,
     *  or the handover a spent budget asks for. Absent on everything a person sent, including the
     *  objective itself, which the user really did write. The transcript attributes it for `from`'s
     *  reason: a reader must never come away believing they typed it. */
    goal: z.enum(["continuation", "budget"]).optional(),
    /** A scheduled task's run began with this message, written from the task rather than typed. `note`
     *  is what Realm appended for the agent — the unattended rules — and stays in `text`, which is what
     *  the agent was handed; the transcript draws the task's name above the bubble instead and keeps
     *  the note out of it, so the bubble reads as the instructions the person wrote. Optional, so every
     *  row ever written still parses. `scheduleId` is on a teammate's clock's turn in its chat, where
     *  no run is behind the message (contracts/teammates.ts `TeammateSchedule`). */
    scheduled: z.object({ task: z.string(), note: z.string(), scheduleId: z.string().optional() }).optional(),
    /** What the message's `@[…]` chips named — files, Library items, apps — so the log can draw each
     *  chip with its own mark a week later. Kept apart from `attachments`, which stay the files the
     *  user attached: a mentioned file is a chip in the sentence, and a tile above it would be the
     *  same file shown twice. Optional, so every row written before mentions existed still parses. */
    refs: z.array(MentionRefSchema).optional(),
    /** The panes the user handed over as cards (`tab-context.ts`), as they were read when it was sent:
     *  the log draws each card and opens its pane on a click. What the agent was handed of them rides
     *  on the wire alone. Optional, so every row written before tabs existed still parses. */
    tabs: z.array(TabCardSchema).max(MAX_TAB_REFS).optional(),
    /** Said aloud in voice mode and transcribed on this Mac. The text is the transcription, which is
     *  what the agent was handed; the mark is what tells a reader a misheard word was not a typo. */
    spoken: z.literal(true).optional(),
    /** Sent by a view the agent wrote, on the person's click in it (agent views, slice 3). The text is
     *  exactly what was sent; the mark names the view so a reader knows where it came from. */
    fromView: AgentViewSenderSchema.optional(),
  }),
  assistant_text: z.object({ messageId: z.string(), text: z.string() }),
  /** `at` is where the delta starts in the text streamed so far for its message, stamped by the server
   *  on the way out (`appendDelta`). Absent from what an adapter emits. */
  assistant_delta: z.object({ messageId: z.string(), delta: z.string(), at: z.number().int().optional() }),
  thinking: z.object({ messageId: z.string(), text: z.string() }),
  /** `kind` and `paths` are what an ACP agent says about a call beside its free-text title — ACP's
   *  `ToolKind` (`edit`, `read`, `execute`…) and the files its `locations` name. They are how the
   *  transcript knows an ACP call edited a file at all, since its name is a sentence. Absent for every
   *  other agent, whose tool names already say both, and on every call written before they existed. */
  tool_call: z.object({ toolUseId: z.string(), name: z.string(), input: z.record(z.unknown()), parentToolUseId: z.string().nullable(),
    kind: z.string().optional(), paths: z.array(z.string()).optional() }),
  /** `view` is present when the call reached an MCP server that drew its result in a view of its own
   *  (MCP Apps), and Realm is showing that server's views. The server writes it, never an adapter:
   *  the agent's harness reports only the text, and the gateway is what saw the call carry a view.
   *  Optional, so every result ever persisted still parses. */
  /** `patch` is the unified diff of what a file edit changed, with the file's own line numbers, where
   *  the agent reported one. `images` are the pictures the result carried (a screenshot tool's), saved
   *  by the server under `<REALM_HOME>/tool-images/<session>/`; `content` still says `[image]` for each. */
  tool_result: z.object({ toolUseId: z.string(), content: z.string(), isError: z.boolean(), view: AppViewRefSchema.optional(), patch: z.string().optional(),
    images: z.array(z.object({ path: z.string(), mime: z.string() })).optional() }),
  /**
   * A sub-agent the HARNESS is running in its own process, started or stopped.
   *
   * The gap this closes: a BACKGROUND sub-agent (`Agent`/`Task` launched async) returns its tool
   * result within a second — "Async agent launched successfully" — and then works for minutes with
   * nothing on the wire. Realm's only signal that a call was still running was a tool result that
   * had not arrived, so ten background agents looked exactly like ten finished ones, and the
   * delegation dock showed nothing for the whole run.
   *
   * `toolUseId` ties the event to its launching call. `taskId` and `runId` identify the task
   * and, on newer Claude builds, the specific run of a task that can be resumed.
   *
   * `stopped` rather than `finished` because that is what the notification means — it fires each time
   * the agent comes to rest, and the parent may send it another message and start it again. Realm
   * drops the row on the first stop, which under-reports a resumed agent rather than leaving a row
   * that outlives the work it names.
   */
  background_task: z.object({
    toolUseId: z.string(),
    status: z.enum(["running", "stopped"]),
    taskId: z.string().optional(),
    runId: z.string().optional(),
    outcome: z.enum(["completed", "failed", "stopped"]).optional(),
    outputFile: z.string().optional(),
    /** The harness's own one-line account of how it ended. Absent on `running`, and absent on a stop
     *  whose notification carried no summary — never defaulted to a sentence Realm made up. */
    summary: z.string().optional(),
  }),
  /** `ask` is present when the request is a QUESTION rather than a permission — from any of the four
   *  feeds `ui-ask.ts` describes — and it is Realm's own: an adapter or the server writes it, never an
   *  agent's arguments, which is what makes it safe to route the card on. Optional, so every request
   *  ever persisted still parses. */
  /** `toolUseId` is the call the request is about, when the agent's harness names one. */
  /** `reason` is the agent's own account of why it asks, where its harness sends one apart from the
   *  thing asked about (Codex's approvals). The title stays what is asked about. */
  /** `writeRoot` is the folder an Allow also lets the agent write anywhere in for the rest of the
   *  session (Codex's file-change `grantRoot`). */
  /** `command` is the command the request would run, where the agent says its call runs one but the
   *  tool is no command tool of Realm's (an ACP call of kind `execute`). */
  permission_request: z.object({ requestId: z.string(), toolName: z.string(), input: z.record(z.unknown()), title: z.string(), suggestions: z.array(z.unknown()),
    ask: AskCardSchema.optional(), toolUseId: z.string().optional(), reason: z.string().optional(), writeRoot: z.string().optional(),
    command: z.string().optional() }),
  /** `answers` present only for a question: its id (Claude's: the question text) -> what was chosen or
   *  typed, several as a list. Persisted so a replayed transcript records what was actually answered,
   *  not just that it was allowed — and so a masked answer is only ever `HIDDEN_ANSWER` here.
   *
   *  `fullAccess` marks an Allow nobody clicked: the agent's own harness asked about a tool call in a
   *  session in Full access, and Realm answered it without drawing a card (`fullAccessAllows`). The
   *  transcript holds no card for that id; this row is the record that the call was asked about at all,
   *  and `toolUseId` is the call, when the harness named one, so its row can say it ran without asking. */
  permission_response: z.object({ requestId: z.string(), decision: z.enum(["allow", "allow_always", "deny"]), answers: AskAnswersSchema.optional(),
    fullAccess: z.object({ toolName: z.string(), title: z.string(), toolUseId: z.string().optional() }).optional(),
    /** Who answered the card. Absent on every answer the person gave, and on every event from before a
     *  lead could answer its sub-agent's card; `lead` is that session, and the note it gave. */
    answeredBy: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("person") }),
      z.object({ kind: z.literal("lead"), sessionId: z.string(), title: z.string(), note: z.string().optional() }),
    ]).optional() }),
  status: z.object({ status: z.enum(["idle", "running", "waiting_permission", "error", "ended"]),
    /** The turn ended because the USER pressed stop, not because the agent finished or failed.
     *  Present only on the settle that an interrupt produced. It is what lets the transcript say
     *  "Stopped" instead of banking the harness's own diagnostic as an error the user has to read —
     *  a cancelled turn is not a fault, and reporting it as one is the loudest lie in the log. */
    interrupted: z.boolean().optional(),
    /** The vocabulary in use when the run started. Older events have no version. */
    runLabelPool: z.number().int().positive().optional() }),
  /**
   * The turn failed.
   *
   * `fix` is present only where Realm can name a specific thing the user can do, which today is an
   * auth failure it has already verified (`failover.ts` → `authFix`). Optional rather than a second
   * event type so every error row ever written still parses, and so the transcript keeps ONE shape
   * for "the turn failed" — a failure with a fix is not a different kind of block, it is the same
   * block with somewhere to go.
   *
   * `failure` is the classifier's verdict, carried so a client can react to the kind without
   * re-running a phrase table of its own (the prompter re-probes on `auth`, because the agent's
   * sign-in state is the one thing an auth failure proves is worth re-reading).
   */
  error: z.object({
    message: z.string(),
    failure: z.enum(["usage_limit", "provider_down", "transient", "auth", "fatal"]).optional(),
    fix: z.object({ title: z.string(), hint: z.string(), command: z.string().nullable() }).optional(),
    /** The agent's other signed-in accounts, offered where this one hit its usage limit — the person
     *  picks one; nothing moves on its own. */
    accounts: z.array(z.object({ id: z.string(), label: z.string() })).optional(),
  }),
  /**
   * The next-move suggestion the prompter offers as its hint text, written by a model once per
   * settled turn (`SessionSummaryService`).
   *
   * Persisted, and `throughSeq` is why: a hint is about the turn that just ended, so reopening a
   * session should find the same suggestion rather than pay for it again — and an out-of-order
   * arrival must not overwrite a newer one. The renderer drops it the moment the user sends
   * anything, because at that point it is a suggestion about a turn that is no longer the last one.
   *
   * Absence is ordinary, not a failure: no generator, no Claude CLI, nothing worth suggesting, or a
   * call that failed all land here as "no event", and the prompter falls back to the deterministic
   * ladder in `prompt-hint.ts`.
   */
  prompt_hint: z.object({ text: z.string(), throughSeq: z.number().int() }),
  /**
   * The provider's accounting of the ACCOUNT's plan quota, as it changes.
   *
   * Carried on the session's event channel because that is the only wire an adapter has, but it is
   * not about this session and is deliberately absent from `PERSISTED_EVENT_TYPES`: a transcript is
   * what happened in a conversation, and "your weekly window is at 78%" was true of the account for
   * a moment and will be wrong by the time anyone re-reads the log. The server folds it into
   * per-agent state instead, where the newest reading simply replaces the last.
   */
  rate_limit: z.object({
    subscriptionType: z.string().nullable(),
    organization: z.string().nullable(),
    windows: z.array(PlanWindowSchema),
    alert: PlanAlertSchema,
    alertWindow: z.string().nullable(),
    unavailable: PlanLimitsUnavailableSchema.nullable(),
    detail: z.string().nullable(),
  }),
  /**
   * The session changed agents mid-flight: the one it was on could not finish the turn
   * (`failover.ts` decides when), or the person switched it (`reason: "switch"`). Persisted, and
   * rendered — a session that changes hands has to say so, or the reader is left comparing two
   * agents' voices and wondering which of them wrote what.
   *
   * `attempt` counts the same-agent retries that were spent before the handoff, so the record is
   * complete: "we waited three times, then moved" is a different story to "we moved immediately",
   * and only the first one explains where thirty seconds went.
   */
  handoff: z.object({
    from: z.string(), to: z.string(),
    reason: z.enum(["usage_limit", "provider_down", "transient", "auth", "fatal", "switch"]),
    /** The sentence shown. Built server-side so every surface tells it identically. */
    note: z.string(),
    attempt: z.number().int(),
    /** The hand-off note a switch wrote under Realm's home — what the incoming agent was handed. */
    summaryPath: z.string().optional(),
  }),
  /**
   * A same-agent retry is about to happen, after `waitMs`. Ephemeral rather than persisted: it is a
   * "hold on" for someone watching the pane right now, and a transcript reopened tomorrow should
   * show the turn that eventually ran, not three announcements of it being about to.
   */
  retrying: z.object({ reason: z.enum(["provider_down", "transient", "auth"]), attempt: z.number().int(), waitMs: z.number().int() }),
  /**
   * `contextTokens` is how much of the window the conversation OCCUPIES, and `contextWindow` is what
   * that was measured against. Both are the harness's own measurement — Claude's `getContextUsage`,
   * Codex's `tokenUsage.last` against `modelContextWindow` — never arithmetic on the other numbers
   * here.
   *
   * That arithmetic was tried, and it is wrong twice over. `inputTokens` on a `cumulative` series is
   * the session's running total and grows without bound. And the per-turn `usage` on Claude's result,
   * which reads like exactly the right thing, sums every REQUEST the turn made: a turn with thirty
   * tool calls re-reads its whole prompt from cache thirty times, so `input + cache_read +
   * cache_creation` reached 1.19M against a 1M window — a meter that could only climb, pinned at
   * 100%, on a session that had never come close to filling anything.
   *
   * The window rides along rather than being looked up in the model catalog because the two are not
   * the same number: Claude measures against the AUTOCOMPACT window, which on a 1M-window model is
   * often the 200K compaction boundary. A fraction whose halves come from different sources is a
   * fraction of nothing.
   *
   * Optional, and absent is a real answer rather than zero: only an adapter that can state the figure
   * emits it, every persisted row written before these fields existed parses without them, and a
   * reader with no value draws no context meter.
   */
  usage: z.object({ costUsd: z.number(), inputTokens: z.number(), outputTokens: z.number(), numTurns: z.number(),
    /**
     * Cached input, read and written. Claude's are disjoint from `inputTokens` (Anthropic's split);
     * Codex's read count sits INSIDE its `inputTokens` (OpenAI's) — `usageSampleFromPayload` puts both
     * in one vocabulary. Absent on events from before they were recorded, which is why a Codex event
     * without one cannot be priced as if its input were all uncached.
     */
    cacheReadTokens: z.number().optional(),
    cacheWriteTokens: z.number().optional(),
    /** Claude only: the token fields are the query's RUNNING TOTALS across every model it called,
     *  sub-agents included (the result's `modelUsage`), rather than the turn's main loop alone. */
    cumulativeTokens: z.boolean().optional(),
    contextTokens: z.number().optional(),
    contextWindow: z.number().optional(),
    /**
     * What fast mode ACTUALLY did on this turn, as the harness reported it — not what the session
     * asked for. `cooldown` is its own state rather than a flavour of `off`: it means the request
     * was honoured and then paused by a rate limit, which is a different thing to tell the user
     * than "your plan does not include this".
     *
     * On the `usage` event because that event is Realm's name for "the four numbers off the result",
     * and this is a fifth fact off the same result — the same reason `contextTokens` is here.
     * Absent from every engine that has no such concept. `claude` reports it off the result;
     * `codex` reports the service tier the thread is actually on (`priority` is its Fast), which it
     * announces before every turn — the other engines say nothing, and the switch is not offered.
     */
    fastMode: z.enum(["off", "cooldown", "on"]).optional(),
    /** Why it could not serve, verbatim from the harness (`free`, `model_not_allowed`, …). Present
     *  only alongside a `fastMode` that is not `on`, and only when the harness said. */
    fastModeReason: z.string().optional(),
    /** Whether fast mode was ASKED FOR on the turn this reports. The state above answers "what did it
     *  do"; this answers "what was it asked to do" — and without it a refusal from before the switch
     *  was flipped is indistinguishable from a refusal of the switch itself. Absent on events written
     *  before it existed, and on every harness that does not report fast mode at all. */
    fastModeRequested: z.boolean().optional() }),
  /**
   * The harness replaced the conversation so far with a summary of it, because it stopped fitting.
   *
   * A seam, like `handoff`, and for the same reason: everything above the line is out of the model's
   * context and everything below it is working from a précis. The transcript still holds every one of
   * those messages, so without this event a reader scrolling back has no way to tell which of them the
   * agent can still see — and the meter above would have nothing to explain its own drop.
   *
   * `postTokens` is absent on builds that do not report it. The PAIR is what makes the line worth
   * reading, so a half-stated one is dropped rather than shown alone. `trigger` is carried and not
   * rendered: a manual compaction is one the user asked for and already knows about, and the line
   * says the same true thing either way.
   */
  compacted: z.object({ trigger: z.enum(["manual", "auto"]), preTokens: z.number(), postTokens: z.number().optional() }),
  /**
   * The agent below this line is NOT reading the conversation above it.
   *
   * Written when a session that HELD a provider session id came back without it — the provider was
   * asked to continue and declined, or the build could not be asked at all. Everything in the
   * transcript is still here and still true; what changed is that the agent no longer has it.
   *
   * A sibling of `handoff` and `compacted` rather than a variant of either, because it reports a
   * third thing: `handoff` is a different agent, `compacted` is the same agent with a summarised
   * context, and this is the same agent with NO context. All three draw as the same seam, because
   * what they have in common — "what is above is not what is below" — is the part the reader needs.
   *
   * Failover needs no special case here: it clears the token BEFORE the restart, so the session has
   * no id to have been refused and `handoff` is the only seam that speaks there.
   */
  /**
   * A teammate's access changed from inside a chat: the Lead's `team_set_access`, or the person's Undo
   * of one. Written to the Lead's chat and to the teammate's. `by` is the Lead's handle, or null when
   * the person did it; only a line the Lead wrote offers Undo, which puts `teammateId` back on `from`.
   * `note` is the sentence shown, built server-side so every surface tells it identically.
   */
  access_changed: z.object({
    teammateId: z.string(),
    handle: z.string(),
    by: z.string().nullable(),
    from: z.string(),
    to: z.string(),
    note: z.string(),
  }),
  /**
   * An agent's `space_create` made a space: the line in the chat that asked, with an Open that moves
   * the window there. `note` is the sentence shown, built server-side.
   */
  space_made: z.object({
    spaceId: z.string(),
    name: z.string(),
    note: z.string(),
  }),
  /**
   * Realm filled a sign-in for an agent (`agent-signins.ts`): the site and the kind, never the value.
   * Written for every agent fill, carded or not. `note` is the sentence shown, built server-side.
   */
  signin_filled: z.object({
    site: z.string(),
    kind: z.enum(["password", "generated", "code"]),
    note: z.string(),
  }),
  context_reset: z.object({
    agent: z.string(),
    reason: z.enum(["declined", "unsupported"]),
    /** The sentence shown. Built server-side so every surface tells it identically. */
    note: z.string(),
  }),
  /**
   * A move of this session to another place is under way, at `step` (`session-move.ts`). Persisted,
   * so a client that opens the session mid-move finds the progress row; the `moved` or `move_failed`
   * with the same `moveId` closes it, and boot writes `move_failed` for a move a restart cut short.
   */
  moving: z.object({ moveId: z.string(), step: MoveStepSchema }),
  /**
   * The session moved, and runs at `to` from here on. A seam, like `handoff`: everything above ran
   * at `from`, and its paths are under that root.
   *
   * `preface` is what the agent is told on its first turn after the move — kept here because it is
   * Realm's words to the agent rather than anything the user typed. `changedFiles` is how many
   * uncommitted paths came with it; `leftBehind` names what did not (the terminal, secret-looking
   * ignored files).
   */
  moved: z.object({
    moveId: z.string(),
    from: MovePlaceSchema, to: MovePlaceSchema,
    conversation: MoveConversationSchema,
    changedFiles: z.number().int(),
    leftBehind: z.array(z.string()),
    preface: z.string(),
    /** The sentence shown. Built server-side so every surface tells it identically. */
    note: z.string(),
  }),
  /** A move did not happen. The session is where it was, as it was, apart from the checkpoint taken
   *  before the move. `step` is where it stopped. */
  move_failed: z.object({
    moveId: z.string(),
    step: MoveStepSchema,
    reason: z.string(),
    /** Where the session still is. Absent when its checkout was gone, and on a failure written before it was kept. */
    from: MovePlaceSchema.optional(),
    /** The sentence shown. Built server-side so every surface tells it identically. */
    note: z.string(),
  }),
  /** A plan the agent proposed. Both shapes are carried because the three protocols send genuinely
   *  different artifacts and neither derives from the other:
   *
   *   - **Claude** — `ExitPlanMode`'s `input.plan`, markdown prose. No structure at all.
   *   - **Codex** — TWO things. The `plan` ThreadItem is `{id, text}`, prose again; `turn/plan/updated`
   *     is `{step, status}[]`, a checklist. (`codex app-server generate-ts`, codex 0.146.0.)
   *   - **ACP** — the `plan` update's `entries: {content, status}[]`, a checklist
   *     (docs/dev/acp-protocol.md:182).
   *
   *  Collapsing the checklist to prose would throw away per-step status; synthesising steps out of
   *  Claude's markdown would invent structure it never sent. So a plan carries whichever it was given
   *  and at least one is always present — a mapper holding neither emits nothing rather than a card
   *  with no plan in it.
   *
   *  `planId` is the identity a REVISION lands on. Codex re-sends the whole plan on every
   *  `turn/plan/updated` and ACP says its `plan` is "not incremental: replace the whole list each
   *  time", so a repeat has to replace the card already drawn rather than stack a second one.
   *
   *  Both payload fields optional, per this file's rule that a new field must not break rows already
   *  on disk — transcripts are rebuilt from `session_events` at every relaunch. */
  plan: z.object({
    planId: z.string(),
    text: z.string().optional(),
    steps: z.array(z.object({ text: z.string(), status: z.enum(["pending", "in_progress", "completed"]) })).optional(),
  }),
  /** The reader's verdict on one assistant message, and the only event here the USER authors about
   *  the agent rather than to it.
   *
   *  It is an event, not a settings row, for three reasons. A transcript is rebuilt from this log at
   *  every relaunch, so a verdict kept anywhere else has to be re-joined to a message by a second
   *  lookup that can silently drift. `permission_response` is the precedent — a user's decision
   *  recorded beside the thing it decides. And `session_events` is `ON DELETE CASCADE` from
   *  `sessions`, while the settings table has no delete at all: KV feedback would outlive by years
   *  the session it was about.
   *
   *  `rating: null` is a retraction — the reader taking it back. Append-only, so the LAST rating for
   *  a `messageId` wins and the earlier ones stay as the record of a mind being changed.
   *
   *  This never leaves the machine. Nothing reads it but the transcript that drew it. */
  feedback: z.object({ messageId: z.string(), rating: z.enum(["up", "down"]).nullable() }),
  /**
   * A model-written account of the session so far, replacing the derived one the panes fall back to.
   *
   * An EVENT rather than a column on the session row, because everything a summary needs is already
   * true of this rail: it is persisted, it replays in order when a transcript loads, and it
   * broadcasts to every open pane without a second channel. That is also what makes it cached — a
   * reopened session reads the last one off its own log instead of paying for another call.
   *
   * `throughSeq` is the event it was written from. It is what stops a settle from re-summarising a
   * transcript nothing has been added to (a status flap, a reconnect), and it is how a pane knows a
   * summary is stale rather than merely old.
   */
  summary: z.object({ text: z.string(), throughSeq: z.number().int() }),
  /**
   * What one turn did to its checkout, as git measured it when the turn settled: the tree Realm's
   * checkpoint captured in front of the turn, against the checkout as the turn left it.
   *
   * Written by the server, never by an agent. Every agent edits its own way — an `Edit`, an
   * `apply_patch`, a `sed` in a shell, a codegen step — and git's account is the one that is the same
   * for all of them, and the only one that counts lines a tool call never stated (a `Write` over a
   * file says nothing about what was there). Only for a turn a checkpoint fronted: a plain folder, a
   * message steered into a running turn and a capture that failed have no "before", so they get no
   * event rather than a guess, and the transcript falls back to what the tool calls said.
   */
  design_edit: z.object({
    checkpointId: IdSchema, label: z.string(),
    /** The element the edit was scoped to: the name the transcript shows, and the selector that finds it. */
    element: z.object({ name: z.string(), selector: z.string() }).optional(),
    /** The source file the element came from, when the page told us. */
    file: z.string().optional(),
    /** One line per property the edit changed, drawn under the "Selected" line. */
    changes: z.array(z.object({ prop: z.string(), from: z.string().optional(), to: z.string() })).optional(),
  }),
  turn_changes: z.object({
    /** The `turn` checkpoint captured in front of the turn — the "before", and what Undo restores. */
    checkpointId: z.string(),
    /** The `ts` of the status event that settled the turn: which run line this belongs to. */
    settledAt: z.number(),
    /** The checkout root every `path` is relative to — what a client opens them against. */
    root: z.string(),
    /** The checkout's tree when the turn settled — the "after" a review diffs against. Nothing
     *  references it, so a `git gc` past `gc.pruneExpire` may collect it; the review then says so. */
    afterTree: z.string(),
    /** The tree the turn was measured from, when it is not the checkpoint's: a turn that checked out,
     *  merged or rebased onto commits made before it began is measured with those already applied. */
    beforeTree: z.string().optional(),
    files: z.array(z.object({
      path: z.string(),
      /** Where a rename came from; null otherwise. */
      oldPath: z.string().nullable(),
      status: z.enum(["added", "modified", "deleted", "renamed", "type-changed"]),
      /** Lines added and removed — null for a binary file, which git does not count in lines. */
      additions: z.number().int().nullable(),
      deletions: z.number().int().nullable(),
    })),
    /** The true count when `files` was cut short at TURN_CHANGES_MAX_FILES. */
    totalFiles: z.number().int(),
  }),
  /**
   * The pictures and movies one turn left on disk, found by looking rather than by reading the tool
   * calls: written when a turn that ran a tool settles.
   *
   * Written by the server, never by an agent. No agent writes an image with `Write` — a picture is
   * always the side effect of something else (a shell command, a render script, the clipboard saved
   * from osascript, a download), and often lands in a folder that is not the session's checkout. So
   * the server walks the folders the turn could have meant (its cwd, its space's folder, every
   * directory a tool call or the reply named) for media modified while the turn ran, and the
   * artifacts index lists what it finds. Only for a turn that ran a tool: a turn of pure prose made
   * nothing, and is not worth a walk.
   */
  files_made: z.object({
    /** The `ts` of the status event that settled the turn: which run line this belongs to. */
    settledAt: z.number(),
    /** Absolute paths, newest first. */
    files: z.array(z.object({ path: z.string(), size: z.number().int() })),
    /** The true count when `files` was cut short at TURN_MEDIA_MAX. */
    totalFiles: z.number().int(),
  }),
  /** Files still present at the settle: those the reply names in a realm-file block first, then strongest kinds. */
  turn_deliverables: z.object({
    settledAt: z.number(),
    /** The log position before the turn's first tool, used to replace its provisional Library entries. */
    startedAfterSeq: z.number().int().nullable(),
    files: z.array(TurnDeliverableSchema),
    totalFiles: z.number().int().nonnegative(),
  }),
  init: z.object({
    providerSessionId: z.string(), model: z.string(), tools: z.array(z.string()), cwd: z.string(),
    /** The instruction files the agent says it loaded — Codex `thread/start` `instructionSources`, W3's
     *  ground truth for the memory pane. Absent for agents that report nothing (all the others today). */
    instructionSources: z.array(z.string()).optional(),
    /** The agent's OWN session modes — ACP `session/new`/`session/load` `modes.availableModes`,
     *  captured verbatim (Plan 14 W3). Per-session ground truth for the Build/Plan chip on ACP
     *  sessions: the chip only appears when THIS list carries a Plan-equivalent (`acpPlanMode`).
     *  Absent for agents whose plan support is static (Claude, Codex) and for ACP builds that
     *  returned no `modes`. */
    availableModes: z.array(z.object({ id: z.string(), name: z.string(), description: z.string().optional() })).optional(),
    /** Whether the harness says THIS session's model can run fast mode, read from its own model list
     *  rather than from a table here (claude-adapter.ts asks `supportedModels()` after the handshake).
     *  Absent means the question was not answered — an agent that has no such concept, or a list the
     *  CLI declined — and the prompter offers nothing rather than guessing. */
    supportsFastMode: z.boolean().optional(),
    /** The same answer for EVERY model the harness listed, keyed by the id a session would pin ("" for
     *  the harness's own default). One session's handshake is then enough for the next session on any
     *  of those models to offer the switch before its first message (`MODEL_FAST_SUPPORT_KEY`). */
    fastModeModels: z.record(z.string(), z.boolean()).optional(),
    /** The reasoning levels the harness says each model it listed takes, keyed the same way; `[]` is
     *  a model that takes none (`MODEL_EFFORTS_KEY`). */
    effortModels: z.record(z.string(), z.array(z.string())).optional(),
    /** Whether this session's model can run Ultra (`ultracode`), and whether ultracode is applied
     *  right now, both as Claude Code's `get_settings` reports them under `applied`. What Realm asked
     *  for is the session's `effort`; these say what took. Absent until the harness has answered. */
    ultracodeAvailable: z.boolean().optional(),
    ultracodeApplied: z.boolean().optional(),
    /** THIS session's own reasoning levels, where they are a session setting — an ACP agent's
     *  `thought_level` option — and the one the agent started it on. */
    efforts: z.array(z.object({ id: z.string(), label: z.string() })).optional(),
    defaultEffort: z.string().optional(),
    /** Whether Realm ASKED this handshake to continue an earlier conversation. False on a session's
     *  first boot, true on every boot after one. */
    resumeRequested: z.boolean().optional(),
    /**
     * What came of that ask. Absent when the adapter does not report it.
     *
     * - `continued` — the provider ACCEPTED the resume request. Deliberately not "the conversation is
     *   the same one": the Claude SDK forks to a fresh session id on resume, so "accepted" is the
     *   strongest claim Realm can make for every agent that reports this, and the one it makes.
     * - `declined` — the provider was asked and said no. Codex when the thread is gone from
     *   `~/.codex`; ACP when `session/load` rejects. The adapter started a fresh conversation instead.
     * - `unsupported` — never asked, because this build cannot. ACP where `initialize` did not answer
     *   `loadSession: true`.
     */
    resumeOutcome: z.enum(["continued", "declined", "unsupported"]).optional(),
  }),
} as const;

export type SessionEventType = keyof typeof P;

/**
 * Tool names that spawn sub-agents INSIDE the harness.
 *
 * `Workflow` is here because it is what a real run turned out to use — a request for ten research
 * agents produced one `Workflow` call, not ten `Task` ones, so a list that knew only about `Task`
 * showed nothing for exactly the case that prompted asking for this card.
 */
export const HARNESS_AGENT_TOOLS = ["Task", "Agent", "Workflow"] as const;

const variant = <T extends SessionEventType>(t: T) => z.object({ type: z.literal(t), ts: z.number(), payload: P[t] });

export const SessionEventSchema = z.discriminatedUnion("type", [
  variant("user_message"),
  variant("delegation_completed"),
  variant("assistant_text"),
  variant("assistant_delta"),
  variant("thinking"),
  variant("tool_call"),
  variant("tool_result"),
  variant("background_task"),
  variant("permission_request"),
  variant("permission_response"),
  variant("status"),
  variant("error"),
  variant("handoff"),
  variant("retrying"),
  variant("usage"),
  variant("compacted"),
  variant("init"),
  variant("context_reset"),
  variant("access_changed"),
  variant("space_made"),
  variant("signin_filled"),
  variant("moving"),
  variant("moved"),
  variant("move_failed"),
  variant("plan"),
  variant("feedback"),
  variant("summary"),
  variant("design_edit"),
  variant("turn_changes"),
  variant("files_made"),
  variant("turn_deliverables"),
  variant("rate_limit"),
  variant("prompt_hint"),
]);

export type SessionEvent = z.infer<typeof SessionEventSchema>;
/** Every event kind, by name — what a read filtered by kind (`sessions.events` `types`) accepts. */
export const SessionEventTypeSchema = z.enum(Object.keys(P) as [SessionEventType, ...SessionEventType[]]);

/** One turn's changes, and one file of them (`turn_changes`). */
export type TurnChanges = z.infer<(typeof P)["turn_changes"]>;
export type TurnFile = TurnChanges["files"][number];

export type TurnDeliverable = z.infer<typeof TurnDeliverableSchema>;

/** The most files one `turn_changes` event lists. A codegen turn can touch thousands, and the event is
 *  a row in the session's log for good — `totalFiles` still says how many there really were. */
export const TURN_CHANGES_MAX_FILES = 200;

/** One turn's media (`files_made`). */
export type FilesMade = z.infer<(typeof P)["files_made"]>;
export type TurnDeliverables = z.infer<(typeof P)["turn_deliverables"]>;

/** The most files one `files_made` event lists, for the same reason as TURN_CHANGES_MAX_FILES. */
export const TURN_MEDIA_MAX = 200;
export type SessionEventOf<T extends SessionEventType> = Extract<SessionEvent, { type: T }>;
export type SessionEventPayload<T extends SessionEventType> = z.infer<(typeof P)[T]>;

export function sessionEvent<T extends SessionEventType>(type: T, payload: SessionEventPayload<T>, ts = Date.now()): SessionEventOf<T> {
  return { type, ts, payload } as SessionEventOf<T>;
}

/** Tools whose request runs `input.command`. */
const COMMAND_TOOLS: ReadonlySet<string> = new Set(["Bash", "exec_command"]);

/** The command a permission request would run: an ACP call's `command`, or a command tool's own. */
export function permissionCommand(p: Pick<SessionEventPayload<"permission_request">, "toolName" | "input" | "command">): string | null {
  if (p.command?.trim()) return p.command;
  const own = p.input.command;
  return COMMAND_TOOLS.has(p.toolName) && typeof own === "string" && own.trim() ? own : null;
}

/** What an Allow also grants when a request carries a `writeRoot`, said the same on every surface that answers it. */
export function writeAccessLine(root: string): string {
  return `Can write anywhere in ${root} for this session`;
}

/** Event types the server persists; the rest (assistant_delta) are ephemeral. */
export const PERSISTED_EVENT_TYPES: SessionEventType[] = ["user_message", "delegation_completed", "assistant_text", "thinking", "tool_call", "tool_result", "background_task", "permission_request", "permission_response", "status", "error", "usage", "init", "plan", "feedback", "handoff", "compacted", "context_reset", "access_changed", "space_made", "signin_filled", "moving", "moved", "move_failed", "summary", "prompt_hint", "design_edit", "turn_changes", "files_made", "turn_deliverables"];

/**
 * `text` with `delta` joined on, where the delta starts at `at` in it. A delta the text already
 * holds adds nothing, and one overlapping its end adds only the rest: that is how a client that read
 * a message part-way through (`sessions.streaming`) applies the deltas on either side of the read
 * without doubling any. Without an `at`, or past the end, the delta is appended as it is.
 */
export function appendDelta(text: string, delta: string, at?: number): string {
  if (at === undefined || at >= text.length) return text + delta;
  return text + delta.slice(text.length - at);
}

export const StoredSessionEventSchema = z.object({ seq: z.number().int(), sessionId: z.string(), event: SessionEventSchema });
export type StoredSessionEvent = { seq: number; sessionId: string; event: SessionEvent };

/** A reply part-way through streaming: its text so far, and when its first delta came. */
export const StreamedMessageSchema = z.object({ messageId: z.string(), text: z.string(), ts: z.number() });
export type StreamedMessage = z.infer<typeof StreamedMessageSchema>;

/**
 * The events a client applies after a session's log when it read the log and then
 * `sessions.streaming` while events kept arriving. `arrived` is everything broadcast meanwhile,
 * deltas included, in the order it came. The streamed text goes in where the read was taken — after
 * the last arrived event it had already seen — and the deltas before that point are dropped: each is
 * either inside that text or belongs to a reply whose `assistant_text` is already applied.
 */
export function withStreamed(sessionId: string, arrived: StoredSessionEvent[], read: { seq: number; message: StreamedMessage | null }): StoredSessionEvent[] {
  let cut = 0;
  arrived.forEach((e, i) => { if (e.seq >= 0 && e.seq <= read.seq) cut = i + 1; });
  const m = read.message;
  const streamed = m ? [{ seq: -1, sessionId, event: sessionEvent("assistant_delta", { messageId: m.messageId, delta: m.text, at: 0 }, m.ts) }] : [];
  return [...arrived.slice(0, cut).filter((e) => e.seq >= 0), ...streamed, ...arrived.slice(cut)];
}
