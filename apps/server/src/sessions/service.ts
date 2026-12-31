import { LOCAL_HOST, designContext, designFrameContext, type DesignFrameRef, sessionListRow, type SessionListRow, designElementName, type Checkpoint, type DesignElement, type DesignRun, type HostProject, type RelayedSender, type AgentViewSender, agentViewTextRefusal, agentViewTitleRefusal } from "@realm/contracts";
import { realpathSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import { setImmediate } from "node:timers/promises";
import { ENGINE_IDLE_MINUTES_DEFAULT, ENGINE_IDLE_MINUTES_KEY, AGENT_MEMORY_CHANNEL, AGENT_SESSION_RESUME, AGENT_META, AGENT_SKILL_SUPPORT, AGENT_SUPPORTS_PERMISSION_MODES, DEFAULT_PERMISSION_MODE_KEY, DIRECTORY_MIME, MAC_SKILL_ID, MAX_ATTACHMENT_BYTES, MID_TURN_MODE_KEY, MODEL_DEFAULTS_KEY, MODEL_EFFORTS_KEY, MODEL_FAST_SUPPORT_KEY, defaultModelKey, readModelDefaults, PERMISSION_MODES, PERSISTED_EVENT_TYPES, TURN_CHANGES_MAX_FILES, TURN_MEDIA_MAX, artifactsFromEvent, SkillIdSchema, elementChipToken, elementContext, fastSupportKey, handoffContextKey, isImageMime, isSecretPath, macSkillContext, mentionRefContext, moveFailedSentence, mimeForPath, newId, readEffortSupport, readFastSupport, sessionRefContext, keepLiveChips, keepLiveRefs, resolveMidTurnMode, scanMentions, sessionEvent, steerInterrupts, stripMentionAts, type AgentKind, type Attachment, type ElementChip, type Environment, type MentionRef, type MoveOptions, type MoveTarget, type MoveWhen, type PendingMove, type SessionRef, type TabRef, type QueuedPrompt, type QueueTurn, type Session, type SessionEvent, type SessionEventPayload, type StoredSessionEvent, type StreamedMessage, type AskAnswers, type AskCard } from "@realm/contracts";
import { CODEX_SANDBOX_REFUSAL, RestartRequiredError, runsInFullAccess, type AdapterRegistry, type AgentAdapter, type AgentHandle, type PermissionDecision, type ProbeResult, type SaveToolImage, type SkillMention, type UserMessage } from "@realm/adapters";
import type { Db } from "../db/database";
import { ASKS_IN_FULL_ACCESS, RUN_LABEL_POOL_VERSION, fullAccessAllows, fullAccessLogLine, isReadOnlyMode } from "@realm/contracts";
import type { RpcServer } from "../rpc/server";
import type { ItemsStore } from "../store/items";
import type { ProjectsStore } from "../store/projects";
import { CHILD_KINDS, type SessionsStore, type SessionEventsStore, type SessionUpdate } from "../store/sessions";
import type { EnvironmentsStore } from "../store/environments";
import type { SpacesStore } from "../store/spaces";
import type { SettingsStore } from "../store/settings";
import type { TerminalService } from "../terminals/service";
import type { Answerer } from "../browsers/permissions";
import { NotFoundError, RpcError } from "../store/rows";
import { buildHandoffContext, defaultAccountId, hasAccounts, shouldSurfaceWrite, switchNote, type AccountKind } from "@realm/contracts";
import type { FailoverHooks } from "./failover";
import { recordWithMessage } from "../hosts/deliveries";
import { relayedOf, relayedSender, type HostRouter } from "../hosts/router";
import { MacLeads } from "../hosts/mac-leads";
import type { Held } from "../store/host-outbox";
import { windowDriveNote, type WindowSender } from "../app-ui/drive-ledger";
import type { QueueStore } from "./queue-store";
import { agentMessages, composeTurn, fyiNote, fyisFor, nextTurn, placed, queueRank, turnLabel, type QueuedMessage } from "./inbox";
import { handOver, modeAfterSwitch, modelNameOf } from "./handover";
import { moveFallbackKey, moveInFlightKey, movePrefaceKey, placeOf, runMove, undoInterruptedMove, type MoveFallback, type MoveInFlight, type MovePlan } from "./move";
import type { Rehomed } from "../accounts/service";
import type { CheckpointGit } from "../workspace/checkpoints";
import { portEnv, type PortAllocator } from "../workspace/ports";
import type { WorktreeService } from "../workspace/worktrees";
import type { CheckpointService } from "../checkpoints/service";
import { decodeArmedRewind, isRewindRefusal, type ArmedRewind } from "../checkpoints/rewind";
import { ProbeCache } from "./probe-cache";
import type { SkillsService } from "../skills/service";
import type { McpGateway } from "../mcp/gateway";
import { capabilitiesContext, DELIVERABLE_GUIDANCE } from "../mcp/capabilities";
import type { MemoryService } from "../memory/service";
import { indexQuery } from "../memory/context-budget";
import type { ExecutionSandboxService } from "../sandbox/service";
import { sandboxWrapFor, type SpawnWrap } from "../sandbox/spawn-wrap";
import type { AlwaysScope, AppViewRef, MemorySources } from "@realm/contracts";
import { SecretAnswers } from "./secret-answers";
import { DeltaBatcher } from "./delta-batcher";
import {
  canonicalRealPath, keepOwnMedia, MTIME_SLACK_MS, REACH_EVENT_TYPES, sweepTurnMedia, turnSearchRoots, turnsReach, type MadeFile, type OtherTurn, type SweepRoot,
} from "./turn-media";
import { turnDeliverables } from "./turn-deliverables";
import type { SettledTurn } from "../goals/service";
import type { GatheredTabs } from "./tab-context";
import type { DeferredDelegation, DeferredDelivery } from "../delegation/deferred";
import { claudeTranscriptExists, tuiLaunch } from "./tui";

/**
 * One message as the prompter hands it over. `elements` are the browser-pane elements the user picked
 * as chips: they never enter the transcript (which keeps what the user typed, chips and all) and are
 * appended, fenced, to the text the ADAPTER sees — the same split mentions already follow.
 */
export type SendMessage = { text: string; attachments: { path: string; mime: string }[]; mentions?: string[]; elements?: ElementChip[]; sessionRefs?: SessionRef[];
  /** What the message's `@[…]` chips name — files, Library items, apps (`mention-refs.ts`). Files
   *  are attached for the adapter; apps are granted computer use for this session; all of them are
   *  recorded on the transcript so its chips keep their marks. */
  mentionRefs?: MentionRef[];
  /** Written by the session's own goal rather than typed. Rides to the transcript event and nowhere
   *  else: what the AGENT is handed is the same prompt either way. */
  goal?: "continuation" | "budget";
  /** A scheduled task's run, and the note the run appended to the task's instructions — the same
   *  transcript-only ride as `goal`: the agent is handed the text, note and all. `scheduleId` names
   *  a teammate's clock, which writes into its chat with no run behind it. */
  scheduled?: { task: string; note: string; scheduleId?: string };
  /** The mode this turn runs in, set on the session as the turn goes out — after any turn it was
   *  queued behind has ended, so that one keeps the mode it ran in. It stays, as the chip's would. */
  permissionMode?: string;
  /** Written by another session's agent (`session_open`'s first message) — transcript-only, as `goal`
   *  is, so the pane never shows an agent's words as something the user typed. */
  from?: { sessionId: string; title: string; teammateId?: string };
  /** Realm's word to the agent about what changed around it since its last message — the teammates it
   *  was given. On the wire after the user's text, and never on the transcript, which keeps what the
   *  user typed. */
  note?: string;
  /** Said under the message instead of `note` when it shares a turn with other agents' messages, whose
   *  way to answer is said once for all of them (`composeTurn`). */
  batchNote?: string;
  /** Its sender is blocked until the turn it starts ends, and takes that turn's final text as the
   *  answer (`team_message` with `wait`). */
  awaited?: true;
  /** It starts no turn and ends no wait (`leaveFyi`). */
  fyi?: true;
  /** Realm's team board wrote it (`TeammatesService.fromBoard`). */
  board?: true;
  /** The queue row it came from, which goes when the message reaches the transcript (`QueueStore`). */
  queuedId?: string;
  designEdit?: true;
  /** Another session's agent typed it into this session's prompter while driving Realm's window
   *  (`windowSender`); `from` names that session. The agent is told so at the wire (`windowDriveNote`). */
  windowDrive?: true;
  /** The panes the user handed over as cards, as the prompter named them; read once, at `send`, into
   *  `tabs` — so a message that waits in the queue sends what the user saw as they pressed send. */
  tabRefs?: TabRef[];
  /** The cards as read: kept on the transcript, their blocks and screenshots on the wire. */
  tabs?: GatheredTabs;
  /** FYIs came with it, or with the turn it was steered into. Kept on the message, so a retry of the
   *  turn knows it too (`turnHasFyis`). */
  withFyis?: true;
  /** The person sent it: set by the RPC methods the person's windows and phone call, and by nothing an
   *  agent can reach. A turn is the person's (`personStartedTurn`) only when every message in it is. */
  byPerson?: boolean;
  /** Transcribed from voice mode. Marks the transcript's message; the agent is told at the wire
   *  (`SPOKEN_NOTE`). */
  spoken?: true;
  /** Sent by a view the agent wrote, on the person's click in it. Marks the transcript's message, and
   *  the agent is told at the wire (`fromViewNote`). Held to `refuseFromView`. */
  fromView?: AgentViewSender;
  /** The model, level and fast mode the session was set to when this message was queued, put back on
   *  the session as its turn goes out, as `permissionMode` is. A picker moved while it waits is about
   *  the messages typed after, not this one. Only for the agent it was queued on. */
  runsWith?: QueuedRun };

/** What the agent is told about a message said aloud. Voice mode skips code and tables when it reads
 *  a reply, so the agent is asked to keep the answer in prose and leave those in the chat. Added in
 *  `resolveMentions` rather than kept on the message, so a retry of the turn says it once. */
export const SPOKEN_NOTE = "\n\n[Realm] The person said this aloud in voice mode and it was transcribed, so a word may be misheard. Your reply will be read aloud: answer in short spoken sentences, and leave code, tables and long lists in the chat, saying that you have.";

/** What the agent is told about a message a view sent, so it does not take the view's text for something
 *  the person typed. Added at the wire like `SPOKEN_NOTE`, so the transcript keeps the text exactly. */
export function fromViewNote(title: string): string {
  return `\n\n[Realm] This message was sent by the view ${JSON.stringify(title)} that you wrote, when the person clicked a control in it. It is the view's text, not words the person typed.`;
}

/** A message the person typed or another session sent, as opposed to one Realm wrote itself. */
export const isFromSomeone = (msg: Pick<SendMessage, "byPerson" | "from">): boolean => msg.byPerson === true || msg.from !== undefined;

/** What a queued message runs on — see `SendMessage.runsWith`. */
export type QueuedRun = { agentKind: AgentKind; model: string | null; effort: string | null; fastMode: boolean };

/* The placeholder a session wears until its first message names it. Not "<Agent> session": the
 * agent is already shown on the row, and repeating it there says nothing about WHICH session this
 * is — which is the only question a title in a list of ten of them answers. */
const DEFAULT_TITLE = "New session";
/** The settings key that says the turn-media catch-up has run on this home (`backfillTurnMedia`). */
export const MEDIA_BACKFILL_KEY = "artifacts.mediaBackfill";
/** How far back the catch-up looks: far enough for last week's work, near enough that the files are
 *  likely still where the turn left them and their mtimes still the turn's. */
export const MEDIA_BACKFILL_DAYS = 14;
export const TITLE_MAX = 40;
/** First line of the message, whitespace-collapsed, clipped to TITLE_MAX at a word: "Survey every
 *  theme hook across the rend…" is a word nobody wrote. A line with no space in its back half (a
 *  path, a URL) is cut where it has to be. */
export function titleFromMessage(text: string): string {
  const line = text.trim().split("\n").find((l) => l.trim()) ?? "";
  const one = line.replace(/\s+/g, " ").trim();
  if (one.length <= TITLE_MAX) return one;
  const room = one.slice(0, TITLE_MAX - 1);
  const space = one[TITLE_MAX - 1] === " " ? room.length : room.lastIndexOf(" ");
  const cut = space >= TITLE_MAX / 2 ? room.slice(0, space) : room;
  return `${cut.replace(/[\s,;:.–—-]+$/, "")}…`;
}

export type CreateSessionInput = { spaceId: string; agentKind: AgentKind; projectId: string | null; environmentId?: string | null; model: string | null; effort: string | null; permissionMode: string | null; title?: string;
  /** Plan 13 W1: the dispatch origin recorded on the row when a delegation tool (or W2's dispatch
   *  gesture) creates the session. Absent/null for every user-created session — never defaulted. */
  dispatchedBy?: import("@realm/contracts").DispatchedBy | null;
  /** A teammate's home session, or a session its agent started (`teammates/service.ts`). */
  teammate?: { id: string; home: boolean; askedBy?: string | null } | null;
  /** No item row, and so no place in any list — see `sessions.create`'s schema. */
  unlisted?: boolean;
  /** The computer it runs on; this Mac when absent. */
  host?: string };

/**
 * The permission mode a session starts in when its creator named none (Plan 12 W6) — every
 * instant-create path, which is every path there is since W3 retired the session sheet.
 *
 * `raw` is whatever sits under `DEFAULT_PERMISSION_MODE_KEY` and is treated as untrusted twice over:
 * it must be a real `PERMISSION_MODES` id (which excludes `"plan"` — a mode axis, not a permission),
 * and the agent must be one whose permission model Realm can actually set. An unsupported agent
 * (`AGENT_SUPPORTS_PERMISSION_MODES` false) starts on `"default"` no matter what is stored: its
 * adapter never reads the field, and a session row claiming `bypassPermissions` about an agent Realm
 * has no lever on would be a lie the composer's chip then repeats.
 */
export function resolveDefaultPermissionMode(kind: AgentKind, raw: unknown): string {
  if (!AGENT_SUPPORTS_PERMISSION_MODES[kind]) return "default";
  return PERMISSION_MODES.some((m) => m.id === raw) ? (raw as string) : "default";
}
/** `skillsInjected` remembers whether THIS handle was started with Realm's library — the fact mention
 *  resolution gates on, because a `/realm:<name>` prepend into a session that never loaded the plugin
 *  is a command that does not exist there. */
/** How long a steer waits for the interrupted turn to settle before sending anyway. */
const INTERRUPT_SETTLE_TIMEOUT_MS = 10_000;

/** How long a queued message stays held for an edit with nobody saving or letting go — a window
 *  closed mid-edit, a client that dropped. Long enough for anyone actually typing. */
export const QUEUE_HOLD_TTL_MS = 10 * 60_000;
/** How long an agent probe's answer is reused before it is refreshed (behind the reader). Installs,
 *  sign-ins, auth failures and "Check again" force a fresh one, so this only bounds the drift nobody
 *  told Realm about — a CLI upgraded or removed from a terminal. */
export const AGENT_PROBE_TTL_MS = 15 * 60_000;
/** How long a CLI that crashed or hung on a probe is left alone by unforced probes. */
export const PROBE_CRASH_BACKOFF_MS = 60 * 60_000;
/** Minutes an engine may sit idle before its process is stopped (`reapIdle`). 0 keeps engines forever.
 *  In contracts, because the Memory page sets it. */
export { ENGINE_IDLE_MINUTES_DEFAULT, ENGINE_IDLE_MINUTES_KEY };
/** How often live engines are looked over for one that has sat idle long enough. */
const REAP_SWEEP_MS = 60_000;

/** How long a teammate's chat sits quiet before Realm has it summarised (`compactIdle`). Short of five
 *  minutes, when the provider's cached copy of the chat lapses and reading it once more costs in full. */
const IDLE_COMPACT_MS = 90_000;
/** How full the chat's window is before that is worth doing. The CLI compacts by itself at about 87%,
 *  in the middle of a reply; this is far enough below it for the next message or two to fit. */
const IDLE_COMPACT_AT = 0.64;

type Live = { handle: AgentHandle; pump: Promise<void>; skillsInjected: boolean; startedAt: number };

/**
 * Owns the session trio: DB row + sidebar item + live adapter handle. Adapter handles are started lazily on the
 * first `send` (and restarted with `resume` after they end), so a persisted session survives server restarts.
 * Every adapter event (except deltas) is persisted with a global, monotonically increasing seq (unique across sessions;
 * clients page per session with `afterSeq`) and broadcast as `session.event`.
 */
export class SessionService {
  private live = new Map<string, Live>();
  /** When each live engine last did anything: started, or sent an event. */
  private lastActive = new Map<string, number>();
  /** What each live engine last said its context holds, of the window it compacts against. */
  private contextUse = new Map<string, { tokens: number; window: number }>();
  /** The wait before a quiet teammate's chat is summarised, and the chats being summarised now. */
  private idleCompactTimers = new Map<string, NodeJS.Timeout>();
  private compactingIdle = new Set<string>();
  /** Engines `reapIdle` is stopping, by session: a send waits for the old process to be gone before it
   *  starts the next, so two never hold the same provider session at once. */
  private reaping = new Map<string, Promise<void>>();
  /** Sessions shown in Native terminal: the agent's own TUI drives them, so Realm starts no engine for
   *  them until it ends. Session id → the TUI's terminal, and the id it claimed for a fresh session. */
  private tuis = new Map<string, { terminalId: string; claimedId: string | null }>();
  /** Handles stopped for being idle. Their teardown (an `ended` status, a "session ended" error) is
   *  not news: the session is as idle as it was, and resumes on its next send. */
  private reapedHandles = new WeakSet<AgentHandle>();
  /** Background sub-agents still working inside each session's engine after its turn settled — the
   *  `background_task` events' launching calls, until each says it stopped. An engine holding one is
   *  never idle: stopping it would stop them. */
  private background = new Map<string, Set<string>>();
  /**
   * Claude Code's own scheduling, which runs inside the engine and dies with it: `/loop`, `CronCreate`
   * and `ScheduleWakeup`. No event says when one is due or done, so it is read off the calls: a cron
   * created and not deleted holds the engine for the engine's life, and a wakeup holds it while the
   * last turn to settle scheduled one (a loop schedules the next in every turn it wakes for).
   */
  private crons = new Map<string, number>();
  private wakeups = new Set<string>();
  /** Sessions whose turn in flight has scheduled a wakeup; read when the turn settles. */
  private wakingTurn = new Set<string>();
  /** Sessions whose turn in flight Realm sent — the person's, a peer's, a retry — rather than one the
   *  engine started on its own, which is what a wakeup firing is. */
  private realmTurn = new Set<string>();
  /** Sessions whose turn in flight the person started, and that nothing but the person has written
   *  into since. Cleared when the turn settles, so a turn the engine starts on its own is nobody's.
   *  `fyis`: other agents' FYIs came with it. */
  private personTurns = new Map<string, { fyis: boolean }>();
  private designLocks = new Set<string>();
  private designWakes = new Map<string, boolean>();
  private designEdits = new Map<string, {
    checkpoint: Checkpoint; startedAt: number; targetFile: string | null; model: string | null; finishing: boolean;
    element: { name: string; selector: string } | null;
  }>();

  /** Sessions a message has been written into since their last settle. Recorded as the message goes
   *  out, because the engine's `running` comes back through the pump a few ticks later, and a second
   *  message landing in between would otherwise read the session as idle and claim the turn as its own. */
  private written = new Set<string>();
  private preparing = new Map<string, Promise<unknown>>();
  private wakeAfterPrepare = new Map<string, boolean>();
  private deferredTurns = new Map<string, { work: DeferredDelivery; failed: boolean }>();
  private preparingFollowUps = new Map<string, Promise<void>>();
  private reapTimer: ReturnType<typeof setInterval> | null = null;
  /**
   * Messages waiting for the current turn to end, in the order they go (`placed`), per session.
   *
   * Each is on disk too (`QueueStore`), and comes back after a restart (`restoreQueues`). A queue
   * exists only because a turn is in flight and after a restart none is, so one that simply drained
   * would send, the moment the app came up, what the person queued yesterday and has stopped
   * expecting. So the two kinds come back differently: another agent's message goes out by itself,
   * since its sender was told it had been sent and nobody would send it again, and the person's waits
   * in the tray (`QueuedPrompt.restored`) until they send or remove it. `queuedFor` leaves those out:
   * nothing that asks what goes next, or whether a chat is busy, counts them.
   */
  private queued = new Map<string, QueuedMessage[]>();
  /** The queued message someone is editing, per session (`sessions.holdQueued`). The drain stops at
   *  it, and its timer lets go if nobody comes back. */
  private queueHolds = new Map<string, { queuedId: string; timer: NodeJS.Timeout }>();
  /** Sessions whose settle reached a held head and so did not drain: the drain is owed, and paid when
   *  the hold lets go. A settle the user caused never owes one — Stop has to mean stop. */
  private drainOwed = new Set<string>();
  /** What was queued when the user pressed Stop, per session, until the stopped turn settles. Those
   *  stay parked; a message typed after the Stop, before the settle, goes out on it. */
  private parkedByStop = new Map<string, Set<string>>();
  /** Sessions switched to a permission mode their running engine takes only at launch. The engine is
   *  started again — same conversation, the row's mode — before the next message goes out. */
  private restartOwed = new Set<string>();
  /** What the running turn went out on, per session, from its delivery to its settle (`QueueTurn`). */
  private turnOn = new Map<string, QueueTurn>();
  /** What a queued message's turn moved on the session (`set`), and what the session said before it
   *  (`was`): put back when that turn ends, so the picker is again what the person last chose. */
  private putBack = new Map<string, { was: Partial<QueueTurn>; set: Partial<QueueTurn> }>();
  /** `QUEUE_HOLD_TTL_MS`, as a field so a test can wait out a hold without waiting ten minutes. */
  queueHoldTtlMs = QUEUE_HOLD_TTL_MS;
  /** Who is told when the person or another session sends this session a message (`onMessage`). */
  private messageListeners = new Map<string, Set<(m: { queued: boolean }) => void>>();
  /** The reply each session is streaming, as far as its deltas have got (`sessions.streaming`).
   *  Gone once its `assistant_text` is stored, or the turn settles. */
  private streamed = new Map<string, StreamedMessage>();
  /** The deltas each session has streamed and not yet sent, a few tokens to a frame. Flushed before
   *  anything else of that session is persisted or sent, so the order a client sees is the order the
   *  engine said it in. */
  private deltas = new DeltaBatcher((sessionId, event) => this.d.rpc.broadcast("session.event", { seq: -1, sessionId, event, ephemeral: true }));
  /** Called on the next settle of each session — see `interruptAndSettle`. */
  private settleWaiters = new Map<string, Set<() => void>>();
  /**
   * The truncating resume the CURRENT handle was booted with, per session — the in-memory half of a
   * restore's armed fork.
   *
   * The durable half is the session row (`rewind_fork_json`), which is what survives the restart
   * between a restore and the next send. This map is narrower and shorter-lived: it exists so the pump
   * can recognise the CLI's refusal as belonging to a fork THIS process asked for, and so it can name
   * the checkpoint whose cursor must then be forgotten. Empty for every session that has not just been
   * restored, which is nearly all of them.
   */
  private forkInFlight = new Map<string, ArmedRewind>();
  /**
   * The message a forked start carried, held only until that start proves itself.
   *
   * A fork refusal kills the turn before the agent sees a word of it, so without this the user's
   * message would be silently eaten by a recovery they never asked for. Set only when a fork is
   * actually in flight and dropped on the first sign the boot worked, so an ordinary session never
   * holds a copy of what it just sent.
   */
  private rewindTurns = new Map<string, SendMessage>();
  /** Sessions whose turn in flight has called a tool — the only turns whose checkout is worth asking
   *  git about at the settle (`recordTurnChanges`). A turn of conversation changes no file. */
  private toolTurns = new Set<string>();
  /** Where the turn in flight began, per session: its `running` status's ts, and the last seq written
   *  before it. The window the turn-media sweep reads mtimes against, and where it reads the turn's
   *  own events from (`recordTurnMedia`). */
  private turnStarted = new Map<string, { ts: number; seq: number }>();
  /** What goal mode is told about each turn when it settles (`SettledTurn`): opened by the turn's
   *  `user_message`, counted from its events, handed over and dropped at the settle. */
  private turnSeen = new Map<string, { continuation: boolean; startedAt: number; toolCalls: number; finalText: string | null }>();
  /** A settled turn's measurement still in flight, per session. The next message waits for it: an agent
   *  that started writing before the snapshot was taken would have its first edits counted as the last
   *  turn's — and a steered message, which takes no checkpoint, starts the moment the settle lands. */
  private measuring = new Map<string, Promise<void>>();
  private closing = false;
  /** Set by `stopProbing`: the app is closing, and a probe started now would spawn past `endProbes`. */
  private probingStopped = false;
  /** The questions open right now, by requestId, from whichever feed raised them — what an answer is
   *  read against to learn which of it is masked. */
  private asked = new Map<string, { sessionId: string; card: AskCard }>();
  /** A lead's answer to its sub-agent's card, until the card's response is persisted with it. */
  private answeredByLead = new Map<string, NonNullable<SessionEventPayload<"permission_response">["answeredBy"]>>();
  /** On a computer: the sessions Macs mirror here, and which of those show their sub-agents. */
  readonly macLeads = new MacLeads((id) => this.d.sessions.get(id)?.dispatchedBy?.sessionId ?? null);
  /** Requests `allowInFullAccess` answered, until the adapter's own response to each comes through. */
  private allowedInFullAccess = new Set<string>();
  /** Masked answers, kept out of every event and call record (see `secret-answers.ts`). */
  private secrets = new SecretAnswers();
  /** Set while the daemon is going quiet for a handoff. See `ensureLive` for the rule that matters. */
  private draining = false;
  /** Sessions changing agents (`switchAgent`). A message sent meanwhile waits for the switch, so it is
   *  the new agent's first rather than one more for the agent being left. */
  private switching = new Map<string, Promise<unknown>>();
  /** Moves asked for during a turn, run when it settles (`sessions.move` with `after-turn`). */
  private pendingMoves = new Map<string, Omit<MovePlan, "signal">>();
  /** The move under way per session, so `cancelMove` can stop it before it commits. */
  private moveAborts = new Map<string, AbortController>();
  /** The move under way per session and the step it is at, for a client that opens it mid-move. */
  private movesUnderWay = new Map<string, PendingMove>();
  /** A move's boot, waiting on the engine's `init`. */
  private bootWaiters = new Map<string, { resolve: (init: SessionEventPayload<"init">) => void; reject: (e: Error) => void }>();
  /** How long a move waits for the engine it boots to report in. A field so a test can shorten it. */
  moveBootTimeoutMs = 60_000;
  constructor(private d: { db: Db; rpc: RpcServer; sessions: SessionsStore; events: SessionEventsStore; items: ItemsStore; spaces: SpacesStore; projects: ProjectsStore; environments: EnvironmentsStore; settings: SettingsStore; worktrees: WorktreeService; ports: PortAllocator; terminals: TerminalService; adapters: AdapterRegistry; skills: SkillsService; gateway: McpGateway; memory: MemoryService; checkpoints?: CheckpointService;
    /** Failover (fallbacks + forks). Optional so a server built without it behaves exactly as
     *  before: no retries, no handoffs, an error is an error. */
    failover?: FailoverHooks;
    /** Forwards the calls of a session that runs on another computer (`sessions.host`) to it. Absent,
     *  only this Mac can run a session. */
    hostRouter?: HostRouter;
    /** Reads the panes a message hands over as cards (`TabContextReader`). Absent, cards are dropped. */
    tabs?: { gather(spaceId: string, refs: readonly TabRef[]): Promise<GatheredTabs> };
    /** What a switch hands the incoming agent (`sessions/handover.ts`): the hand-off note, written on
     *  the frontier model and saved under Realm's home. Optional — without it a switch still happens,
     *  carrying the conversation verbatim, and writes no file. */
    handoffNotes?: { write(session: Session, sides: { from: string; to: string }, how?: "switched" | "moved"): Promise<{ path: string; notes: string }> };
    /** The accounts an agent runs on (`accounts/service.ts`): the folder variable a session's engine
     *  starts under, and carrying a conversation between two accounts' folders. Optional — without it
     *  every session runs on its CLI's own folder. */
    accounts?: {
      envFor(kind: AgentKind, accountId: string | null | undefined): Record<string, string>;
      accountFor(kind: AgentKind, accountId: string | null | undefined): { label: string } | null;
      carry(kind: AgentKind, providerSessionId: string, fromId: string | null, toId: string | null, cwd?: string): Promise<boolean>;
      rehome?(kind: AgentKind, providerSessionId: string, accountId: string | null, cwd: { from: string; to: string }): Promise<Rehomed | null>;
    };
    /** What moving a session to another checkout needs beyond the stores (`sessions.move`): the git
     *  half of checkpoints, and making and unmaking a worktree with its row. Optional — without it a
     *  session cannot move. */
    moves?: {
      git: CheckpointGit;
      createWorktree(input: { spaceId: string; title: string | null; from: string; base: string | null }): Promise<Environment>;
      discardWorktree(env: Environment, sourcePath: string): Promise<void>;
    };
    /** The Seatbelt policy an agent CLI is spawned under. Optional so a harness built without it
     *  spawns exactly what Realm spawned before this feature existed. */
    sandbox?: ExecutionSandboxService;
    /** The documents service, for surfacing a file the agent wrote. Optional like every other
     *  nicety here: a server built without it simply shows nothing. */
    documents?: { openPath(p: { spaceId: string; environmentId?: string; path: string; base?: string; openedBy?: string }): Promise<unknown> };
    /** Plan 11 W3: routes broker-owned permission requestIds (`bperm_…`) and cleans a deleted
     *  session's pending prompts + allow-always grants. Optional — a harness without browser tools
     *  behaves exactly as before. */
    browserPermissions?: { owns(requestId: string): boolean; skippedUnderBypass(requestId: string): boolean; resolve(requestId: string, decision: PermissionDecision, answers?: AskAnswers, sessionId?: string, by?: Answerer): boolean; release(sessionId: string): void };
    /** Computer use granted by a mention, per session (`computer/session-grants.ts`): what an
     *  `@Messages` in a delivered message writes, and what a deleted session takes with it. Optional —
     *  a harness without it treats an app mention as text and grants nothing. */
    computerGrants?: { grant(sessionId: string, apps: readonly { bundleId: string; name: string }[]): boolean; release(sessionId: string): void };
    /** Plan 11 W5 (+ Plan 13 W1): delegation hooks — in production one closure fanning out to BOTH
     *  delegation registries (browser-agent children and agent_run children). `parentInterrupted`
     *  cancels a session's in-flight delegated run when THAT session is interrupted; `release`
     *  forgets a deleted session's child record/run; `extraSystemContext` is the policy preamble a
     *  delegated child starts with; `afterCompaction` (optional) is what a delegated child is told
     *  again after it compacts its conversation; `skillsFilter` (optional, Plan 13 W1) narrows which of the
     *  space's enabled skills an agent_run child is staged — null/undefined for every other session.
     *  `modeSet` (optional) is told a session's permission mode was just set, so its children
     *  come down with it (`AgentRunService.cascadeMode`).
     *  Optional — a harness without delegation behaves exactly as before. */
    browserAgents?: { parentInterrupted(sessionId: string): void; startedByPerson?(sessionId: string): boolean; dropWaiting?(sessionId: string): void; release(sessionId: string): void; extraSystemContext(sessionId: string): string | undefined; skillsFilter?(sessionId: string): string[] | null;
      afterCompaction?(sessionId: string): string | undefined;
      modeSet?(sessionId: string, mode: string): Promise<void> };
    /** Plan 12 W5: the notifications feed's session hooks. `handleSessionEvent` gets the session row as
     *  it stood BEFORE the event (so a status event carries its previous status implicitly); it is
     *  called from `onEvent` — the pump and `emitExternal` alike — and from `markStaleOnBoot`'s
     *  synthetic denies, so the feed reconciles on every path an answer can travel. `probeResults`
     *  feeds CLI availability regressions. `workChanged` is told a queued message was dropped or a
     *  session deleted, which may be the last of the work another session waits on. Optional — a
     *  harness without it behaves exactly as before. */
    notifications?: { handleSessionEvent(session: Session, ev: SessionEvent): void; probeResults(results: ProbeResult[]): void; workChanged?(sessionId: string): void };
    /** Upgrades the heuristic first-line title (`maybeTitleFrom`) to a short model-written summary.
     *  Optional and OFF by default: it is a real, billed LLM call on every session's first message,
     *  so only `main.ts`'s real server process wires it, and only with the scripted agent off
     *  (`billed-calls.ts`) — tests go through `createApp` without it, live checks boot `main.ts`
     *  with the scripted agent on, and both get the heuristic title only, never a live network call. */
    titleGenerator?: (text: string) => Promise<string>;
    /** The user's home, for the folders the turn-media sweep refuses (`~`, `~/Library`) and the `~` it
     *  expands. Defaults to the OS's; a test passes a scratch one. */
    userHome?: string;
    /** The machine's name, as `system.info` gives it, for the Move sheet's header. */
    machineName?: () => Promise<string>;
    /** Writes the model's account of a session when a turn settles (`SessionSummaryService`). Wired
     *  and gated for exactly the same reasons as `titleGenerator` above: it is a billed call, so only
     *  the real server process passes one, and it is `void`ed off the settle rather than awaited. */
    /** The settle's model-written fields — the summary and the prompter's hint, from one call. */
    summaries?: { onSettled(sessionId: string): Promise<void>; onEnded(sessionId: string): Promise<void>; forget(sessionId: string): void };
    /** Where a `rate_limit` reading goes. Per account, not per session — see PlanLimitsService. */
    planLimits?: { apply(kind: AgentKind, reading: SessionEventPayload<"rate_limit">, o: { accountId: string | null }): void };
    /** Goal mode (`GoalService`), which is the one thing here that can start a turn nobody asked
     *  for. Optional and absent in most tests, exactly like the two above: a suite that never
     *  mentions goals must not have a session continue itself behind its back. */
    goals?: {
      onUsage(sessionId: string, reading: SessionEventPayload<"usage">): void;
      onError(sessionId: string): void;
      onSettled(sessionId: string, opts: { interrupted: boolean; queuedNext?: boolean; turn?: SettledTurn }): Promise<unknown>;
      /** The session went into Plan or Ask, which ends Goal mode. */
      leaveGoalMode?(sessionId: string): void;
    };
    /** The views MCP servers draw for tool calls (`apps/views.ts`): told every call the agent
     *  reports, and asked, when its result arrives, for the view that call drew. Optional — without
     *  it a tool result is only ever its text. */
    views?: {
      noteCall(sessionId: string, toolUseId: string, name: string, input: Record<string, unknown>): void;
      claim(sessionId: string, toolUseId: string): AppViewRef | null;
      forget(sessionId: string): void;
    };
    /** Where the pictures tool results carry are kept (`tool-images.ts`). Absent, a screenshot
     *  result is only its `[image]` text, as it always was. */
    toolImages?: { saver(sessionId: string): SaveToolImage; forget(sessionId: string): void };
    /** Whether something other than a turn is counting on this session's engine staying up — an
     *  active goal, a durable run, a delegation either end of it. The idle
     *  reaper never stops an engine this answers true for. */
    keepEngine?: (sessionId: string) => boolean;
    /** Whether this session is a sub-agent whose goal has not gone out yet (it is waiting for the Mac).
     *  A message sent to it is queued behind the goal, which is what tells it who it is. */
    awaitsGoal?: (sessionId: string) => boolean;
    /** Whether this is a sub-agent that was stopped before its goal went out (`AgentRunService.neverBegan`). */
    neverBegan?: (sessionId: string) => boolean;
    /** Whether a delegation is waiting on this session's report, so a plan it finishes goes back as
     *  that report instead of waiting for the person to approve it. Absent, every plan asks. */
    handsBackPlan?: (sessionId: string) => boolean;
    /** The idle window as memory pressure leaves it (`adaptIdleMinutes`): shorter when the Mac is
     *  short of memory. Only the window — what counts as idle is this service's alone. */
    adaptIdle?: (minutes: number) => number;
    /** The sessions whose engine is still running a shell command its agent backgrounded — a dev
     *  server, a watcher — read off the process table (`resources/`). Asked only when an engine is
     *  about to be reaped; absent, no engine is assumed to hold one. */
    backgroundShells?: () => Promise<ReadonlySet<string> | null>;
    /** Teammates the person added (`delegation/teammates.ts`): what this session's agent is told about
     *  them on its next message, spent by asking. Optional — without it nothing is ever added. */
    teammates?: { joinedNote(sessionId: string): string };
    /** The `agent_start` agents this session has not collected, as a line for a message from someone
     *  (`AgentRunService.uncollectedNote`). Empty, or absent, when there are none. */
    uncollectedNote?: (sessionId: string) => string;
    /** A sub-agent's cards, carried to its lead (`delegation/requests.ts`). Told of every card a
     *  session persists and every answer; it keeps only those of sessions with a lead. */
    childRequests?: { opened(sessionId: string, card: SessionEventPayload<"permission_request">): void; closed(response: SessionEventPayload<"permission_response">): void };
    deferred?: DeferredDelegation;
    /** The queue on disk. Absent, a restart clears it. */
    queueStore?: QueueStore;
    liveDelegatedRuns?: (id: string) => import("@realm/contracts").DelegatedRun[];
    passMentions?: (id: string, text: string, refs: MentionRef[]) => Promise<MentionRef[]>;
    /** A teammate's home session is told who it is and who its team is on every start
     *  (`teammates/service.ts`). Undefined for every other session. `seen` hears a teammate
     *  session's read mark move. */
    teammateHome?: {
      contextFor(sessionId: string): string | undefined;
      seen(session: Session): void;
      /** The window a teammate's home chat is compacted against; undefined for every other session. */
      compactWindowFor?(sessionId: string): number | undefined;
      /** How long the chat sits quiet before it is summarised; `IDLE_COMPACT_MS` unless a test says. */
      idleCompactMs?: number;
      /** What a teammate's home chat is told straight after a compaction. */
      afterCompaction?(sessionId: string): string | undefined;
    };
    /** Where a session's engine keeps its own memory (`memory/claude-redirect.ts`): the space's folder
     *  of the user's memory repo, and what is committed when a Claude turn settles. Optional — without
     *  it every engine keeps its memory where it always has. */
    agentMemory?: { dirFor(spaceId: string): string | null; turnSettled(s: { id: string; spaceId: string; title: string }): Promise<void> };
  }) {
    // Unref'd: a sweep with nothing to do must not be what keeps a finished process alive.
    this.reapTimer = setInterval(() => { void this.reapIdle().catch(() => {}); }, REAP_SWEEP_MS);
    this.reapTimer.unref?.();
  }

  /** Cached probe (TTL + in-flight dedup): each `probeAll` spawns a child process per registered agent,
   *  and the renderer asks on every prompter mount. Kept for `AGENT_PROBE_TTL_MS` and refreshed behind
   *  the reader once stale; what can make an answer wrong sooner (an install, a sign-in, an auth
   *  failure, "Check again") forces a probe — see ProbeCache. */
  private probeCache = new ProbeCache((opts) => this.probeAll(opts), { ttlMs: AGENT_PROBE_TTL_MS, background: true });
  /** CLIs that crashed or hung on a probe, and the row to show for them until `until`. */
  private probeBackoff = new Map<AgentKind, { until: number; row: ProbeResult }>();

  probe(opts: { force?: boolean } = {}): Promise<ProbeResult[]> { return this.probeCache.get(opts); }
  /** The last probe's rows, stale or not, without spending a new one — see `ProbeCache.peek`. */
  probeCached(): { rows: ProbeResult[]; at: number } | null { const p = this.probeCache.peek(); return p && { rows: p.value, at: p.at }; }

  /**
   * One agent's probe, fresh, for a caller that needs to know about one CLI now. Every adapter's
   * probe is another wait: an ACP agent's opens a throwaway session that can run to its 30 s timeout,
   * and a sign-in that waited on all of them said "done" half a minute after the CLI had. What it
   * learns replaces that agent's row in the cache — and in whatever a probe still out lands with —
   * so the next cheap read agrees with what this caller was just told. `undefined` for an agent
   * with no adapter.
   */
  async probeAgent(kind: AgentKind): Promise<ProbeResult | undefined> {
    const adapter = this.d.adapters[kind];
    if (!adapter) return undefined;
    const row = await this.probeAdapter(adapter, true);
    this.probeCache.amend((rows) => rows.map((r) => (r.kind === kind ? row : r)));
    return row;
  }

  /** One adapter's probe throwing must not hide the others; it reports as unavailable with the reason. */
  async probeAll({ force = false }: { force?: boolean } = {}): Promise<ProbeResult[]> {
    const probes = await Promise.all(Object.values(this.d.adapters).map((a) => this.probeAdapter(a, force)));
    // A probe refused or ended at shutdown says nothing about the CLI, and the notifications record
    // each agent's availability in the db for the next launch to compare against.
    if (this.probingStopped) return probes;
    // Every probe that actually ran reports here — the feed's agent_probe rows come from the same
    // results the install card renders, never from a second probe of their own.
    this.d.notifications?.probeResults(probes);
    return probes;
  }

  /**
   * The first step of shutdown, before any agent is signalled. No probe, engine or turn starts from
   * here on, and an agent that exits now is not recorded: its row keeps its last real status, which
   * `markStaleOnBoot` resets next launch, the same as for the agents `closeAll` stops.
   */
  beginClosing(): void { this.probingStopped = true; this.closing = true; }

  /**
   * One adapter's row. A CLI that crashed or hung on its last probe is not spawned again until
   * `PROBE_CRASH_BACKOFF_MS` has passed (a homebrew `opencode` macOS refused to run crashed on every
   * probe, a dozen crash reports in twenty minutes); its row says Realm couldn't check it. A forced
   * probe is somebody asking on purpose, so it asks the CLI regardless.
   */
  private async probeAdapter(adapter: AgentAdapter, force: boolean): Promise<ProbeResult> {
    if (this.probingStopped) return { kind: adapter.kind, available: false, version: null, loggedIn: null, reason: "Realm is shutting down" };
    const held = this.probeBackoff.get(adapter.kind);
    if (held && !force && Date.now() < held.until) return held.row;
    const row = await adapter.probe().catch((e: unknown): ProbeResult =>
      ({ kind: adapter.kind, available: false, version: null, loggedIn: null, reason: e instanceof Error ? e.message : String(e) }));
    if (row.crashed && !this.probingStopped) {
      const held = { ...row, reason: `couldn't check: ${row.reason ?? "the CLI crashed"}` };
      this.probeBackoff.set(adapter.kind, { until: Date.now() + PROBE_CRASH_BACKOFF_MS, row: held });
      return held;
    }
    this.probeBackoff.delete(adapter.kind);
    return row;
  }

  isLive(id: string): boolean { return this.live.has(id); }
  list(spaceId: string): Session[] { return this.d.sessions.list(spaceId); }
  /** `null` = every profile. See `SessionsStore.listAll` for why the scoping is a join and not a filter. */
  listAll(profileId: string | null = null): Session[] { return this.d.sessions.listAll(profileId); }
  /** `listAll` as list rows, with each running session's newest checklist count (`progress`). */
  listRows(profileId: string | null = null): SessionListRow[] {
    const all = this.listAll(profileId);
    const plans = this.d.events.latestPlanProgress(all.filter((s) => s.status === "running").map((s) => s.id));
    return all.map((s) => {
      const progress = plans.get(s.id);
      return progress ? { ...sessionListRow(s), progress } : sessionListRow(s);
    });
  }
  /** Each of a space's sessions' newest reply, as one line (`SessionEventsStore.lastReplies`). */
  lastReplies(spaceId: string): { sessionId: string; lastReply: string | null }[] { return this.d.events.lastReplies(spaceId); }
  /** How far the user has read this session. See `sessions.markSeen` in the contract. A mark that
   *  moved is told to every client, and to the teammates, whose rows read their sessions' marks. */
  markSeen(id: string, seq: number): void {
    if (!this.d.sessions.markSeen(id, seq)) return;
    const session = this.get(id);
    this.d.rpc.broadcast("session.seen", { sessionId: id, seenSeq: session.seenSeq });
    this.d.teammateHome?.seen(session);
  }
  /** The person's word that a session still has something to read: the mark goes one event behind, and
   *  every client is told what it now stands at, the way a read is. */
  markUnread(id: string): void {
    if (!this.d.sessions.markUnread(id)) return;
    const session = this.get(id);
    this.d.rpc.broadcast("session.seen", { sessionId: id, seenSeq: session.seenSeq, unread: true });
    this.d.teammateHome?.seen(session);
  }
  /** Going quiet for a handoff: finish what is running, start nothing new. */
  setDraining(draining: boolean): void { this.draining = draining; }
  get(id: string): Session { const s = this.d.sessions.get(id); if (!s) throw new NotFoundError("session", id); return s; }
  /** See `sessions.streaming`. */
  streaming(id: string): { seq: number; message: StreamedMessage | null } {
    const m = this.streamed.get(id);
    return { seq: this.get(id).lastEventSeq, message: m ? { ...m } : null };
  }
  /** `beforeSeq` reads the newest page before it instead of the first after `afterSeq` (see `sessions.events`). */
  events(id: string, afterSeq: number, limit: number, opts: { beforeSeq?: number; types?: SessionEvent["type"][] } = {}): StoredSessionEvent[] {
    this.get(id);
    if (opts.beforeSeq !== undefined) return this.d.events.listBefore(id, opts.beforeSeq, limit, opts.types);
    return opts.types ? this.d.events.listOfTypes(id, opts.types, { afterSeq, limit }) : this.d.events.listAfter(id, afterSeq, limit);
  }
  /** See `sessions.harnessAgents`. */
  harnessAgents(id: string, beforeSeq: number): StoredSessionEvent[] {
    this.get(id);
    return this.d.events.harnessLaunches(id, beforeSeq);
  }

  tail(id: string, limit: number, carriedTypes: SessionEvent["type"][], carriedLimit: number): { events: StoredSessionEvent[]; carried: StoredSessionEvent[] } {
    this.get(id);
    return { events: this.d.events.listBefore(id, Number.MAX_SAFE_INTEGER, limit), carried: this.d.events.listBefore(id, Number.MAX_SAFE_INTEGER, carriedLimit, carriedTypes) };
  }

  /* Two signatures for one function, because `unlisted` is the only thing that makes `itemId` null
     and every other caller may go on relying on it. An overload says that in the type instead of
     asking four call sites to assert it. */
  create(input: CreateSessionInput & { unlisted?: false }): { session: Session; itemId: string };
  create(input: CreateSessionInput): { session: Session; itemId: string | null };
  create(input: CreateSessionInput): { session: Session; itemId: string | null } {
    const space = this.d.spaces.get(input.spaceId); if (!space) throw new NotFoundError("space", input.spaceId);
    if (!this.d.adapters[input.agentKind]) throw new RpcError("AGENT_UNAVAILABLE", `${input.agentKind} is not registered`);
    if (input.host !== undefined && input.host !== LOCAL_HOST && !this.d.hostRouter?.knows(input.host)) throw new RpcError("HOST_UNAVAILABLE", `Realm has no computer ${input.host} to run a session on`);
    const project = input.projectId ? this.d.projects.get(input.projectId) : null;
    if (input.projectId && !project) throw new NotFoundError("project", input.projectId);
    const env = this.resolveEnvironment(input.spaceId, input.environmentId ?? null, project?.rootPath ?? null);
    const title = input.title?.trim() || DEFAULT_TITLE;
    // A named mode travels verbatim; null (the instant-create paths) is the user's configured default.
    const permissionMode = input.permissionMode ?? resolveDefaultPermissionMode(input.agentKind, this.d.settings.get(DEFAULT_PERMISSION_MODE_KEY));
    const session = this.d.sessions.create({ spaceId: input.spaceId, projectId: project?.id ?? null, agentKind: input.agentKind, model: input.model, effort: input.effort, permissionMode, environmentId: env.id, title, dispatchedBy: input.dispatchedBy ?? null, teammate: input.teammate ?? null, host: input.host });
    // What a session a Mac made starts here is out of that Mac's sight too, however many steps down.
    const parent = input.dispatchedBy?.sessionId;
    if (parent && this.d.sessions.madeThroughLink(parent)) this.d.sessions.markMadeThroughLink(session.id);
    /* An UNLISTED session gets no item, and so appears in no list anywhere — see `sessions.create`'s
       schema for what that is for. No broadcast either: nothing about this space's items changed,
       and telling every client otherwise would have them all re-fetch to find that out. */
    // Made on its computer now, so the first message does not wait on it. A failure is on the transcript.
    if (this.hosted(session)) this.d.hostRouter!.ready(session.id).catch(() => {});
    if (input.unlisted) return { session, itemId: null };
    const item = this.d.items.create({ spaceId: input.spaceId, kind: "session", title, refId: session.id });
    this.d.rpc.broadcast("items.changed", { spaceId: input.spaceId });
    return { session, itemId: item.id };
  }

  /**
   * Where a new session runs, in priority order: an environment the caller named (the seam W2 uses to
   * start a session in a worktree), the project's own checkout, or the space's primary. The get-or-create
   * is what makes several sessions in one place share one environment rather than accumulate rows.
   * Whether a named environment belongs to this space is `SessionsStore.create`'s check, not a second
   * copy here.
   */
  private resolveEnvironment(spaceId: string, environmentId: string | null, projectRoot: string | null) {
    if (environmentId) {
      const env = this.d.environments.get(environmentId);
      if (!env) throw new NotFoundError("environment", environmentId);
      return env;
    }
    if (projectRoot) return this.d.environments.ensureAt(spaceId, projectRoot, "checkout");
    return this.d.environments.ensurePrimary(spaceId);
  }

  /**
   * Emits `user_message` (persisted + broadcast) and hands the message to the adapter, starting it if
   * needed — unless a turn is already running, in which case what happens is the user's setting.
   *
   * `delivery` is the prompter's override of that setting for ONE message: `"steer"` is the chip's
   * send-now, `"queue"` is a queue asked for explicitly. `"auto"` — every internal caller, since the
   * delegation and run services send into children they have just created — reads the setting.
   */
  async send(id: string, msg: SendMessage, delivery: "auto" | "queue" | "steer" = "auto", opts: { forwardMentions?: boolean } = {}): Promise<void> {
    if (msg.fromView) this.refuseFromView(id, msg);
    if (this.hosted(this.get(id))) return this.d.hostRouter!.send(id, msg.text, msg.attachments, delivery, relayedOf(msg), msg.spoken);
    if (!msg.designEdit) this.refuseDuringDesign(id);
    const mode = delivery === "auto" ? resolveMidTurnMode(this.d.settings.get(MID_TURN_MODE_KEY)) : delivery;
    if (this.d.awaitsGoal?.(id)) {
      msg = await this.preparePrompt(id, msg, opts.forwardMentions === true);
      if (this.d.awaitsGoal(id)) {
        this.enqueue(id, msg);
        this.tellMessage(id, msg, true);
        return;
      }
    }
    let prepared = false;
    if (mode === "queue" && this.preparing.has(id)) {
      msg = await this.preparePrompt(id, msg, opts.forwardMentions === true);
      prepared = true;
      if (this.preparing.has(id) || this.turnActive(id)) {
        this.enqueue(id, msg);
        this.tellMessage(id, msg, true);
        this.wakeScheduler(id);
        return;
      }
    }
    await this.reserveTurn(id, async () => {
      await this.switching.get(id)?.catch(() => {});
      if (!prepared) msg = await this.preparePrompt(id, msg, opts.forwardMentions === true);
      // A durable delivery is a turn of its own. Also queue during the gap before the adapter
      // reports running, when it is too soon to tell the adapter to steer the turn it just received.
      if (this.turnActive(id)) {
        if (mode === "queue" || msg.goal || this.deferredTurns.has(id) || this.nativeTaskTurnActive(id) || !this.statusActive(id)) {
          this.enqueue(id, msg);
          this.tellMessage(id, msg, true);
          return;
        }
        this.tellMessage(id, msg, false);
        await this.steer(id, msg);
        return;
      }
      this.tellMessage(id, msg, false);
      await this.deliver(id, msg);
    });
  }

  /** A design edit: `element` (and `others`) scope it to the page; `frame` is a design frame to match, or,
   *  with no element, to build as new UI. The frame's screenshot goes as an attachment; the caller has
   *  checked it is one Realm wrote. */
  async sendDesign(id: string, spaceId: string, element: DesignElement | null, prompt: string, sender: WindowSender = { byPerson: true }, others: DesignElement[] = [], frame?: DesignFrameRef): Promise<void> {
    const session = this.get(id);
    if (session.spaceId !== spaceId) throw new RpcError("INVALID_PARAMS", "The browser and session must be in the same space.");
    if (!element && !frame) throw new RpcError("INVALID_PARAMS", "A design ask needs an element or a frame.");
    const image = frame?.image ?? null;
    const checkpoints = this.designCheckpoints();
    this.lockDesign(session);
    try {
      const checkpoint = await checkpoints.startDesign(session, prompt);
      const init = this.d.events.lastOfType(id, "init");
      const elements = element ? [element, ...others] : [];
      this.designEdits.set(id, {
        checkpoint, targetFile: elements.find((e) => e.source)?.source?.file ?? null,
        element: element ? { name: designElementName(element.selector, element.tag), selector: element.selector } : null, startedAt: Date.now(),
        model: session.model ?? (init?.type === "init" ? init.payload.model : null), finishing: false,
      });
      const note = (element ? designContext(element, others) : "") + (frame ? designFrameContext(frame, element !== null) : "");
      await this.send(id, { text: prompt, attachments: image ? [image] : [], ...sender, designEdit: true, note }, "queue");
    } catch (error) {
      if (!this.designEdits.has(id)) this.unlockDesign(session.environmentId);
      else if (!this.turnActive(id)) await this.finishDesign(id);
      throw error;
    }
  }

  designRuns(): DesignRun[] {
    const now = Date.now();
    return [...this.designEdits].filter(([, edit]) => !edit.finishing)
      .map(([sessionId, edit]) => ({
        sessionId, model: edit.model, targetFile: edit.targetFile, elapsedMs: Math.max(0, now - edit.startedAt),
      }));
  }

  async restoreDesign(id: string, direction: "undo" | "redo"): Promise<boolean> {
    const session = this.get(id);
    const checkpoints = this.designCheckpoints();
    this.lockDesign(session);
    try {
      const restored = await checkpoints.restoreDesign(session, direction);
      if (restored) this.d.rpc.broadcast("checkpoints.changed", { environmentId: session.environmentId });
      return restored;
    } finally {
      this.unlockDesign(session.environmentId);
    }
  }

  private designCheckpoints(): CheckpointService {
    if (!this.d.checkpoints) throw new RpcError("CHECKPOINT_FAILED", "Design checkpoints are unavailable.");
    return this.d.checkpoints;
  }

  private refuseDuringDesign(id: string): void {
    const session = this.d.sessions.get(id);
    if (session && this.designLocks.has(session.environmentId)) {
      throw new RpcError("CHECKPOINT_ENVIRONMENT_BUSY", "A design edit is using this checkout.");
    }
  }

  private lockDesign(session: Session): void {
    const busy = this.d.sessions.list(session.spaceId).some((s) => s.environmentId === session.environmentId
      && (this.preparing.has(s.id) || this.turnActive(s.id) || this.moveAborts.has(s.id) || this.switching.has(s.id)));
    if (busy || this.designLocks.has(session.environmentId)) {
      throw new RpcError("CHECKPOINT_ENVIRONMENT_BUSY", "Wait for the current turn to finish in this checkout.");
    }
    this.designLocks.add(session.environmentId);
  }

  private unlockDesign(environmentId: string): void {
    this.designLocks.delete(environmentId);
    for (const [id, drain] of this.designWakes) {
      const session = this.d.sessions.get(id);
      if (session && session.environmentId !== environmentId) continue;
      this.designWakes.delete(id);
      if (session) this.wakeScheduler(id, drain);
    }
  }

  private async finishDesign(id: string): Promise<void> {
    const edit = this.designEdits.get(id);
    if (!edit || edit.finishing) return;
    edit.finishing = true;
    try {
      if (await this.designCheckpoints().finishDesign(edit.checkpoint.id)) {
        this.onEvent(id, sessionEvent("design_edit", {
          checkpointId: edit.checkpoint.id, label: edit.checkpoint.label, ...(edit.element ? { element: edit.element } : {}),
          ...(edit.targetFile ? { file: edit.targetFile } : {}),
        }));
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.onEvent(id, sessionEvent("error", { message: `Could not save the design version: ${message}` }));
    } finally {
      this.designEdits.delete(id);
      this.unlockDesign(edit.checkpoint.environmentId);
      this.d.rpc.broadcast("checkpoints.changed", { environmentId: edit.checkpoint.environmentId });
    }
  }

  private async preparePrompt(id: string, msg: SendMessage, forwardMentions: boolean): Promise<SendMessage> {
    return this.gatherTabs(id, forwardMentions ? await this.passMentions(id, msg) : msg);
  }

  private async passMentions(id: string, msg: SendMessage): Promise<SendMessage> {
    if (msg.byPerson && msg.mentionRefs?.length && this.d.passMentions) {
      return { ...msg, mentionRefs: await this.d.passMentions(id, msg.text, msg.mentionRefs) };
    }
    return msg;
  }

  private async gatherTabs(id: string, msg: SendMessage): Promise<SendMessage> {
    if (!msg.tabs && msg.tabRefs?.length && this.d.tabs) {
      return { ...msg, tabs: await this.d.tabs.gather(this.get(id).spaceId, msg.tabRefs) };
    }
    return msg;
  }

  private statusActive(id: string): boolean {
    const status = this.d.sessions.get(id)?.status;
    return status === "running" || status === "waiting_permission";
  }

  private nativeTaskTurnActive(id: string): boolean {
    return this.live.get(id)?.handle.nativeTaskTurnActive?.() === true;
  }

  private turnActive(id: string): boolean {
    return this.written.has(id) || this.statusActive(id) || this.nativeTaskTurnActive(id);
  }

  private async reserveTurn<T>(id: string, deliver: () => Promise<T>): Promise<T> {
    for (let pending = this.preparing.get(id); pending; pending = this.preparing.get(id)) {
      await pending.catch(() => {});
    }
    // Publish the reservation before preparation invokes anything that can re-enter the session.
    const pending = Promise.resolve().then(deliver);
    this.preparing.set(id, pending);
    try { return await pending; }
    finally {
      this.preparing.delete(id);
      const drainOrdinary = this.wakeAfterPrepare.get(id);
      this.wakeAfterPrepare.delete(id);
      if (drainOrdinary !== undefined) this.wakeScheduler(id, drainOrdinary);
    }
  }

  deferredGroups(id: string) { return this.d.deferred?.groups(id) ?? []; }
  deferredReport(id: string, groupId: string, childId: string) { return this.d.deferred?.report(id, groupId, childId) ?? null; }

  publishDelegationGroup(id: string, groupId: string): void {
    const group = this.d.deferred?.get(id, groupId);
    if (group) this.d.rpc.broadcast("delegation.changed", {
      sessionId: id, running: this.d.liveDelegatedRuns?.(id) ?? [], group,
    });
  }

  completeDeferredGroup(id: string, groupId: string, opts: { wake?: boolean } = {}): boolean {
    if (this.closing || !this.d.deferred) return false;
    const group = this.d.deferred.completed(id, groupId);
    if (!group) return false;
    const stored = this.persist(id, sessionEvent("delegation_completed", group), () => this.d.deferred!.markReady(group));
    this.d.rpc.broadcast("session.event", { ...stored, ephemeral: false });
    this.publishDelegationGroup(id, groupId);
    if (opts.wake !== false) this.wakeScheduler(id);
    return true;
  }

  recoverDeferredDeliveries(): void {
    for (const id of this.d.deferred?.recoverDeliveries() ?? []) this.wakeScheduler(id);
  }

  retryDeferredReports(id: string, groupId: string): void {
    if (!this.d.deferred?.retryReports(id, groupId)) return;
    this.publishDelegationGroup(id, groupId);
    this.wakeScheduler(id);
  }

  async sendAfterGroup(id: string, groupId: string, msg: SendMessage, deliveryId = newId()): Promise<void> {
    const deferred = this.d.deferred;
    if (!deferred) throw new RpcError("UNAVAILABLE", "Deferred delegation is unavailable.");
    deferred.requireGroup(id, groupId);
    msg = this.withQueuedOptions(id, msg);
    const previous = this.preparingFollowUps.get(groupId) ?? Promise.resolve();
    const pending = previous.catch(() => {}).then(async () => {
      const prepared = await this.gatherTabs(id, msg);
      deferred.enqueue(id, groupId, deliveryId, prepared);
      this.broadcastQueue(id);
      this.wakeScheduler(id);
    });
    this.preparingFollowUps.set(groupId, pending);
    try { await pending; }
    finally {
      if (this.preparingFollowUps.get(groupId) === pending) this.preparingFollowUps.delete(groupId);
    }
  }

  /**
   * Call `listener` each time the person or another session sends this session a message: what
   * `agent_wait` listens for, so a lead blocked on its sub-agents hears it in seconds rather than
   * when the wait ends. `queued` says whether it waits in Realm's queue for the turn to end. Realm's
   * own messages (a goal's next turn, a schedule's run, a brief) do not count. Returns the unsubscribe.
   */
  onMessage(id: string, listener: (m: { queued: boolean }) => void): () => void {
    const set = this.messageListeners.get(id) ?? new Set();
    set.add(listener);
    this.messageListeners.set(id, set);
    return () => {
      set.delete(listener);
      if (set.size === 0 && this.messageListeners.get(id) === set) this.messageListeners.delete(id);
    };
  }

  private tellMessage(id: string, msg: Pick<SendMessage, "byPerson" | "from">, queued: boolean): void {
    if (!isFromSomeone(msg)) return;
    for (const listener of this.messageListeners.get(id) ?? []) listener({ queued });
  }

  /**
   * Put a message in the queue, in its place, and tell the prompter.
   *
   * The `SendMessage` is kept whole beside the wire shape rather than rebuilt from it at drain time:
   * `mentions` and `elements` are part of what the user composed, and a queue that dropped them
   * would turn an `@skill` typed during a turn into plain text for no reason the user could see.
   */
  private enqueue(id: string, msg: SendMessage): void {
    const queued = this.withQueuedOptions(id, msg);
    const { model, effort, fastMode } = queued.runsWith;
    queued.queuedId ??= newId();
    const prompt = { id: queued.queuedId, text: msg.text, attachments: msg.attachments, ts: Date.now(), model, effort, fastMode };
    this.setQueue(id, placed(this.queued.get(id) ?? [], { prompt, msg: queued }));
    this.broadcastQueue(id);
  }

  /** Leave `msg` for the session to read at the top of its next turn, whatever starts that one. */
  leaveFyi(id: string, msg: SendMessage): void {
    this.get(id);
    const queuedId = newId();
    this.setQueue(id, [...(this.queued.get(id) ?? []), {
      prompt: { id: queuedId, text: msg.text, attachments: msg.attachments, ts: Date.now(), fyi: true }, msg: { ...msg, fyi: true, queuedId },
    }]);
    this.broadcastQueue(id);
  }

  private setQueue(id: string, queue: QueuedMessage[]): void {
    if (queue.length === 0) this.queued.delete(id); else this.queued.set(id, queue);
    this.d.queueStore?.save(id, queue);
  }

  /** Take messages off the queue for a turn. Their rows stay until the turn has said them. */
  private takeQueued(id: string, taken: readonly QueuedMessage[]): void {
    const left = (this.queued.get(id) ?? []).filter((w) => !taken.includes(w));
    if (left.length === 0) this.queued.delete(id); else this.queued.set(id, left);
  }

  /** The turn failed before it said these: put them back where they were, for the next turn or a Send now. */
  private giveBack(id: string, taken: readonly QueuedMessage[]): void {
    if (this.closing) return; // the database may be shut, and the rows are still there for the next server
    const back = taken.filter((w) => this.d.queueStore?.has(w.prompt.id));
    if (back.length === 0) return;
    const rest = (this.queued.get(id) ?? []).filter((w) => !back.some((b) => b.prompt.id === w.prompt.id));
    this.setQueue(id, [...back, ...rest]);
    this.broadcastQueue(id);
  }

  /** The queues the last server left, at boot, ahead of anything queued since it began. Other agents'
   *  messages go out once their chat is idle, which after `markStaleOnBoot` is now. What was sent to a
   *  sub-agent that never got its goal waits for the person, as their own do: it was to follow that goal,
   *  and is no work by itself. */
  restoreQueues(): void {
    for (const [id, queue] of this.d.queueStore?.restore() ?? []) {
      const saved = this.d.neverBegan?.(id) ? queue.map((w) => ({ ...w, prompt: { ...w.prompt, restored: true as const } })) : queue;
      const since = (this.queued.get(id) ?? []).filter((q) => !saved.some((r) => r.prompt.id === q.prompt.id));
      this.queued.set(id, [...saved, ...since]);
      this.wakeScheduler(id);
    }
  }

  private withQueuedOptions(id: string, msg: SendMessage): SendMessage & { runsWith: QueuedRun } {
    const { agentKind, model, effort, fastMode } = this.get(id);
    return { ...msg, runsWith: { agentKind, model, effort, fastMode } };
  }

  /**
   * Send into a running turn.
   *
   * The interrupt is the HANDLE's, for the reason `deliverInterjection` documents: this class's
   * `interrupt` also fires `parentInterrupted`, which would cancel a delegated run this session is
   * blocked on — and the user asked to redirect the agent, not to kill its child.
   *
   * `deliver` rather than a bare `handle.send` afterwards, because this message IS the user's and
   * earns everything a typed message earns — its `user_message` line, a title for an untitled
   * session. The one thing it does not earn is `deliver`'s checkpoint, which is why the capture is
   * skipped: the agent may be mid-write, and `send`'s own comment names that race ("a capture racing
   * the agent's first write would record a tree that never existed").
   */
  private async steer(id: string, msg: SendMessage): Promise<void> {
    // Whether it joins the turn or replaces it, the FYIs that turn was given are still what the agent
    // has just read. Asked before the interrupt, which ends the turn.
    if (this.turnHasFyis(id)) msg = { ...msg, withFyis: true };
    const handle = this.live.get(id)?.handle;
    if (handle && steerInterrupts(this.get(id).agentKind)) await this.interruptAndSettle(id, handle);
    await this.deliver(id, msg, { checkpoint: false });
  }

  /**
   * Stop the running turn and wait for it to SETTLE, not just for the interrupt to be acknowledged.
   *
   * The two are not the same moment on Claude: `q.interrupt()` resolves on the control response,
   * and the cancelled turn's `result` — and with it the `idle` — arrives after. A message pushed in
   * between reaches the CLI while the old turn is still unwinding and is lost with it, and the late
   * `idle` then leaves the session sitting still with the user's message unanswered. Waiting for the
   * settle makes the new message the next turn rather than the tail of the old one.
   *
   * Bounded, so an adapter that never reports the settle costs a pause rather than the message.
   */
  private async interruptAndSettle(id: string, handle: AgentHandle): Promise<void> {
    const status = this.d.sessions.get(id)?.status;
    if (status !== "running" && status !== "waiting_permission") { await handle.interrupt(); return; }
    let done!: () => void;
    const settled = new Promise<void>((resolve) => { done = resolve; });
    const waiters = this.settleWaiters.get(id) ?? new Set();
    waiters.add(done);
    this.settleWaiters.set(id, waiters);
    const timer = setTimeout(done, INTERRUPT_SETTLE_TIMEOUT_MS);
    try {
      await handle.interrupt();
      await settled;
    } finally {
      clearTimeout(timer);
      waiters.delete(done);
      if (waiters.size === 0 && this.settleWaiters.get(id) === waiters) this.settleWaiters.delete(id);
    }
  }

  /**
   * Send what goes next, if anything waits. Called on the settle — the transition INTO idle — which
   * is the moment the turn that was blocking it ended.
   *
   * One of the person's messages per settle, not the whole queue: each is its own turn, and draining
   * three of them into one `handle.send` would merge three things the user asked separately. Other
   * agents' messages are the opposite case, and go together (`nextTurn`). The next settle takes the
   * next, which is also what keeps the queue draining if more is queued meanwhile.
   *
   * The person's messages, and one whose sender is blocked on the answer, go ahead of sub-agents'
   * reports. One being edited holds what is behind it in the queue, and never the reports.
   */
  private wakeScheduler(id: string, drainOrdinary = true, parked?: ReadonlySet<string>): boolean {
    if (this.closing || !this.d.sessions.get(id) || this.moveAborts.has(id)) return false;
    const heldId = this.queueHolds.get(id)?.queuedId;
    const deferred = this.draining ? undefined : this.d.deferred?.next(id, heldId);
    const waiting = drainOrdinary ? this.queuedFor(id).filter((w) => !parked?.has(w.prompt.id)) : [];
    const [next] = waiting;
    if (!deferred && !next) return false;
    if (this.turnActive(id)) return true;
    const session = this.d.sessions.get(id);
    if (session && this.designLocks.has(session.environmentId)) {
      this.designWakes.set(id, drainOrdinary || this.designWakes.get(id) === true);
      return true;
    }
    if (this.preparing.has(id)) {
      this.wakeAfterPrepare.set(id, drainOrdinary || this.wakeAfterPrepare.get(id) === true);
      return true;
    }
    const personsFollowUp = deferred?.kind === "follow-up" && deferred.message.byPerson === true;
    const ahead = next !== undefined && next.prompt.id !== heldId && waiting.some((w) => queueRank(w.msg) <= (personsFollowUp ? 0 : 1));
    if (deferred && !ahead) {
      void this.reserveTurn(id, () => this.deliverDeferred(id)).catch((error) => {
        if (!this.closing && this.d.sessions.get(id)) console.error("[delegation] Could not deliver a deferred turn", error);
      });
    } else if (next) {
      // A held ordinary message keeps its place at the front of that queue.
      if (next.prompt.id === heldId) { this.drainOwed.add(id); return true; }
      const turn = nextTurn(waiting, heldId);
      void this.reserveTurn(id, () => this.deliver(id, composeTurn(turn), { queued: turn })).catch(() => this.giveBack(id, turn));
      this.takeQueued(id, turn);
      this.broadcastQueue(id);
    }
    return true;
  }

  private async deliverDeferred(id: string): Promise<void> {
    const deferred = this.d.deferred!;
    await this.switching.get(id)?.catch(() => {});
    if (this.closing || this.draining || this.turnActive(id) || !this.d.sessions.get(id)) return;
    const work = deferred.next(id, this.queueHolds.get(id)?.queuedId);
    if (!work || !deferred.start(work)) return;
    this.publishDelegationGroup(id, work.groupId);
    this.broadcastQueue(id);
    try {
      const msg = work.kind === "reports" ? { text: work.text, attachments: [] } : await this.passMentions(id, work.message);
      await this.deliver(id, msg, { deferred: work });
    } catch (error) {
      if (this.closing) return;
      if (this.deferredTurns.get(id)?.work === work) {
        this.deferredTurns.delete(id);
        this.written.delete(id);
      }
      deferred.settle(work, false);
      this.publishDelegationGroup(id, work.groupId);
      this.broadcastQueue(id);
      this.wakeAfterPrepare.set(id, true);
      throw error;
    }
  }

  /** What this session still has waiting to go out. Read by goal mode, which stands down when the
   *  user has typed something: their message is the next turn, and the goal picks up behind it. */
  queuedFor(id: string): QueuedMessage[] { return (this.queued.get(id) ?? []).filter((w) => !w.prompt.restored && !w.msg.fyi); }

  /** Whether a message one of `senders` wrote is waiting in any session's queue. */
  queuedFrom(senders: ReadonlySet<string>): boolean {
    return [...this.queued.keys()].some((id) => this.queuedFor(id).some((w) => senders.has(w.msg.from?.sessionId ?? "")));
  }

  /**
   * Take the other agents' messages off the queue for the turn that is running, which is about to read
   * them (`agent_wait`). Each goes on the transcript here, as it would have when its own turn began,
   * and the turn stops being the person's: it now holds words the person did not write.
   */
  readFromAgents(id: string): QueuedMessage[] {
    if (!this.turnActive(id)) return [];
    const read = agentMessages(this.queuedFor(id), this.queueHolds.get(id)?.queuedId);
    if (read.length === 0) return [];
    this.notePersonTurn(id, false);
    for (const w of read) this.publishServerEvent(id, this.userMessage(w.msg, { joined: true }), { update: this.unqueue(w.msg) });
    this.takeQueued(id, read);
    this.broadcastQueue(id);
    return read;
  }

  /**
   * Hold one queued message while it is edited, or let it go — see `sessions.holdQueued`. Answers
   * whether it is now held: false for a let-go, and for a message that is no longer queued.
   */
  holdQueued(id: string, queuedId: string, held: boolean): boolean {
    this.get(id);
    if (!held) { this.letGoQueued(id, queuedId); return false; }
    if (!this.wireQueue(id).some((w) => w.id === queuedId)) return false;
    const prev = this.queueHolds.get(id);
    if (prev) clearTimeout(prev.timer);
    const timer = setTimeout(() => this.letGoQueued(id, queuedId), this.queueHoldTtlMs);
    timer.unref?.();
    this.queueHolds.set(id, { queuedId, timer });
    this.broadcastQueue(id);
    // The last hold wins: one moved off a head that had stopped a drain lets that drain go.
    if (prev && prev.queuedId !== queuedId) this.resumeQueue(id, prev.queuedId);
    return true;
  }

  /**
   * Replace a queued message's text where it stands, and let go of its hold — see
   * `sessions.editQueued`. False when the message is no longer queued: the drain got there first.
   *
   * What the edit took out goes with it: an element chip or a named thing lives exactly as long as
   * its `@[…]` token does (`keepLiveChips`), as in the prompter. Skill mentions need nothing here —
   * they are re-scanned from the text at delivery (`resolveMentions`).
   */
  editQueued(id: string, queuedId: string, text: string, attachments?: { path: string; mime: string }[], sender: WindowSender = { byPerson: true }): boolean {
    this.get(id);
    const queue = this.queued.get(id) ?? [];
    const w = queue.find((x) => x.prompt.id === queuedId);
    const deferred = this.d.deferred?.queued(id).find((x) => x.id === queuedId);
    const old = w?.msg ?? deferred?.message;
    if (!old) { this.letGoQueued(id, queuedId); return false; }
    const files = attachments ?? old.attachments;
    if (text.length === 0 && files.length === 0 && !old.tabs?.cards.length) throw new Error("a message needs text or at least one attachment");
    // Words an agent driving the window wrote are that agent's, whoever queued the message first:
    // a person's queued message rewritten by an agent must not go out as the person's. Edited words are
    // typed, so they are no longer what this Mac heard, or what a view sent, either.
    const { byPerson: _wasPerson, spoken: _wasSpoken, fromView: _wasView, ...rest } = old;
    const by: Partial<SendMessage> = sender.from ? { from: sender.from, windowDrive: sender.windowDrive } : { byPerson: old.byPerson };
    const msg: SendMessage = { ...rest, ...by, text, attachments: files,
      ...(old.elements ? { elements: keepLiveChips(text, old.elements) } : {}),
      ...(old.mentionRefs ? { mentionRefs: keepLiveRefs(text, old.mentionRefs) } : {}) };
    if (w) {
      const rank = queueRank(w.msg);
      w.msg = msg;
      w.prompt = { ...w.prompt, text, attachments: files };
      // An agent's rewrite of the person's message goes when an agent's message does.
      this.setQueue(id, queueRank(msg) === rank ? queue : placed(queue.filter((x) => x !== w), w));
    } else {
      this.d.deferred!.edit(id, queuedId, msg);
    }
    if (this.queueHolds.get(id)?.queuedId === queuedId) this.letGoQueued(id, queuedId);
    else this.broadcastQueue(id);
    return true;
  }

  /** Let go of a hold, if `queuedId` is the one held, and pay the drain it stopped. */
  private letGoQueued(id: string, queuedId: string, opts: { payDrain?: boolean } = {}): void {
    const hold = this.queueHolds.get(id);
    if (!hold || hold.queuedId !== queuedId) return;
    clearTimeout(hold.timer);
    this.queueHolds.delete(id);
    this.broadcastQueue(id);
    if (opts.payDrain === false) this.drainOwed.delete(id);
    else this.resumeQueue(id, queuedId);
  }

  private resumeQueue(id: string, releasedId: string): void {
    this.payOwedDrain(id);
    if (this.d.deferred?.isPromptReady(id, releasedId)) this.wakeScheduler(id);
  }

  /** The drain a held head stopped, run now if the session is still sitting idle. A turn in flight
   *  will drain on its own settle, so the debt is simply dropped then. */
  private payOwedDrain(id: string): void {
    if (!this.drainOwed.delete(id)) return;
    if (this.d.sessions.get(id)?.status !== "idle") return;
    this.wakeScheduler(id);
  }

  /** Throw away the goal's own turns still waiting in this session's queue — continuations and the
   *  budget handover — and keep everything the person typed. Goal mode calls it when a goal stops:
   *  a continuation that queued behind the turn that called `update_goal` would otherwise go out
   *  after the goal was done, and start the loop that was just ended. */
  dropGoalTurns(id: string): void {
    const waiting = this.queued.get(id);
    if (!waiting) return;
    const left = waiting.filter((w) => !w.msg.goal);
    if (left.length === waiting.length) return;
    this.setQueue(id, left);
    // A hold on a goal turn just dropped has nothing left to hold.
    const hold = this.queueHolds.get(id);
    if (hold && !left.some((w) => w.prompt.id === hold.queuedId)) this.letGoQueued(id, hold.queuedId);
    this.broadcastQueue(id);
  }

  /** Drop a queued message before its turn comes. An id the queue no longer holds is a no-op: the
   *  drain got there first, which is a race the prompter cannot win and should not have to. */
  dequeue(id: string, queuedId: string): void {
    this.get(id);
    if (this.d.deferred?.cancel(id, queuedId)) {
      this.letGoQueued(id, queuedId);
      this.broadcastQueue(id);
      this.wakeScheduler(id);
      return;
    }
    const waiting = this.queued.get(id);
    if (!waiting) return;
    const left = waiting.filter((w) => w.prompt.id !== queuedId);
    if (left.length === waiting.length) return;
    this.d.queueStore?.remove(queuedId);
    this.setQueue(id, left);
    this.broadcastQueue(id);
    // Dropped while held: what was waiting behind it is next, and owed the drain it was stopping.
    this.letGoQueued(id, queuedId);
    this.d.notifications?.workChanged?.(id);
  }

  /**
   * Move a queued message in front of `before`, or to the end when `before` is null — see
   * `sessions.moveQueued`. A message or an anchor the queue no longer holds makes it a no-op: the
   * drain got there first. The hold travels with its message, and a drain a held head was stopping
   * is paid once the head is a message nobody is editing.
   */
  moveQueued(id: string, queuedId: string, before: string | null): void {
    this.get(id);
    const waiting = this.queued.get(id);
    const moving = waiting?.find((w) => w.prompt.id === queuedId);
    if (!waiting || !moving || before === queuedId) return;
    const left = waiting.filter((w) => w !== moving);
    const at = before === null ? left.length : left.findIndex((w) => w.prompt.id === before);
    if (at < 0) return;
    left.splice(at, 0, moving);
    if (left.every((w, i) => w === waiting[i])) return;
    this.setQueue(id, left);
    this.broadcastQueue(id);
    if (this.queueHolds.get(id)?.queuedId !== this.queuedFor(id)[0]?.prompt.id) this.payOwedDrain(id);
  }

  /**
   * Send one queued message NOW, ahead of the turn it was waiting for — the chip's send-now.
   *
   * By id and through the server rather than by the prompter re-sending the text, because the queue
   * holds the whole `SendMessage` and the wire shape does not: an `@skill` typed during a turn would
   * come back as plain text if the prompter rebuilt the message from what it was shown.
   *
   * Routed through `send` rather than straight into `steer`, so a queue released after the turn has
   * already ended is an ordinary send instead of an interrupt of nothing.
   */
  async releaseQueued(id: string, queuedId: string): Promise<void> {
    this.get(id);
    if (this.d.deferred?.sendNow(id, queuedId)) {
      this.letGoQueued(id, queuedId, { payDrain: false });
      this.broadcastQueue(id);
      this.wakeScheduler(id);
      return;
    }
    const waiting = this.queued.get(id) ?? [];
    const held = waiting.find((w) => w.prompt.id === queuedId);
    if (!held) return; // the drain got there first
    this.takeQueued(id, [held]);
    // This message IS the next turn, so a drain its hold was stopping is not owed as well — paying it
    // would send the one behind it at the same moment.
    this.letGoQueued(id, queuedId, { payDrain: false });
    this.broadcastQueue(id);
    const { fyi: _sentNow, ...msg } = held.msg;
    try { await this.send(id, msg, "steer"); } catch (e) { this.giveBack(id, [held]); throw e; }
  }

  queuedPrompts(id: string): QueuedPrompt[] {
    this.get(id);
    return this.wireQueue(id);
  }

  /** The move waiting behind this session's turn, or the one under way and its step. */
  pendingMove(id: string): PendingMove | null {
    const queued = this.pendingMoves.get(id);
    if (queued) return { moveId: queued.moveId, to: queued.to, step: null };
    return this.movesUnderWay.get(id) ?? null;
  }

  /** What the running turn went out on, or null between turns. */
  queueTurn(id: string): QueueTurn | null {
    this.get(id);
    return this.turnOn.get(id) ?? null;
  }

  private wireQueue(id: string): QueuedPrompt[] {
    const held = this.queueHolds.get(id)?.queuedId;
    const ordinary = (this.queued.get(id) ?? []).map((w) => ({
      ...w.prompt, held: w.prompt.id === held, ...(w.msg.from && !w.msg.byPerson ? { from: w.msg.from } : {}),
    }));
    const deferred: QueuedPrompt[] = (this.d.deferred?.queued(id) ?? []).map((w) => ({
      id: w.id, text: w.message.text, attachments: w.message.attachments, ts: w.ts, held: w.id === held,
      afterGroupId: w.groupId, deferredStatus: w.status, model: w.message.runsWith?.model,
      effort: w.message.runsWith?.effort, fastMode: w.message.runsWith?.fastMode,
    }));
    return [...ordinary, ...deferred];
  }

  private broadcastQueue(id: string): void {
    this.d.rpc.broadcast("session.queue", { sessionId: id, queued: this.wireQueue(id), move: this.pendingMove(id), turn: this.turnOn.get(id) ?? null });
  }

  /** Put a queued message's model, level and fast mode back on the session, where they have moved
   *  since it was queued, and tell the windows: their picker has to say what this turn runs on. What
   *  the session said before is kept for the turn's end (`putBackAfterTurn`). */
  private async runQueuedWith(id: string, w: QueuedRun): Promise<void> {
    const s = this.get(id);
    if (s.agentKind !== w.agentKind) return;
    const o: Partial<QueueTurn> = {
      ...(w.model !== s.model ? { model: w.model } : {}),
      ...(w.effort !== s.effort ? { effort: w.effort } : {}),
      ...(w.fastMode !== s.fastMode ? { fastMode: w.fastMode } : {}),
    };
    const keys = Object.keys(o) as (keyof QueueTurn)[];
    if (keys.length === 0) return;
    // A second message sent into the same turn (a steer on Codex) keeps the first one's `was`: that
    // is what the person had chosen.
    const prev = this.putBack.get(id);
    const was = Object.fromEntries(keys.map((k) => [k, s[k]])) as Partial<QueueTurn>;
    this.putBack.set(id, { was: { ...was, ...prev?.was }, set: { ...prev?.set, ...o } });
    await this.setOptions(id, o);
    this.d.rpc.broadcast("items.changed", { spaceId: s.spaceId });
  }

  /** Record what this turn goes out on, and tell a prompter with rows waiting. */
  private noteTurnOn(id: string): void {
    const { model, effort, fastMode } = this.get(id);
    this.turnOn.set(id, { model, effort, fastMode });
    if (this.queued.has(id)) this.broadcastQueue(id);
  }

  /**
   * The turn a queued message ran ended: the session goes back to what it said before that message
   * moved it, unless the picker moved during the turn — then the person's choice stands. Called on
   * the settle, ahead of the drain, and synchronous up to `setOptions`' own write of the row, so the
   * next queued message reads the session as put back.
   */
  private async putBackAfterTurn(id: string): Promise<void> {
    const owed = this.putBack.get(id);
    this.putBack.delete(id);
    const s = this.d.sessions.get(id);
    if (!owed || !s) return;
    if (!(Object.keys(owed.set) as (keyof QueueTurn)[]).every((k) => s[k] === owed.set[k])) return;
    await this.setOptions(id, owed.was);
    this.d.rpc.broadcast("items.changed", { spaceId: s.spaceId });
  }

  /** Everything a typed message earns on its way to the adapter. Reached only from `send` and from
   *  the two paths that have already chosen — a caller that came here has passed the queue gate.
   *  `queued`: what the queue gave this turn, `msg` being all of it as the engine is sent it. */
  private async deliver(id: string, msg: SendMessage, opts: { checkpoint?: boolean; deferred?: DeferredDelivery; queued?: QueuedMessage[] } = {}): Promise<void> {
    const batch = opts.queued && opts.queued.length > 1 ? opts.queued : null;
    await this.measuring.get(id);
    // A message on its way is activity: the sweep must not stop this engine while the awaits below run.
    if (this.live.has(id)) this.lastActive.set(id, Date.now());
    // Claim the environment's port block before the adapter can be spawned — `ensureLive` reads it
    // back off the row, so this is the only place the (async) allocation has to happen.
    await this.ensurePorts(id);
    // The turn's checkpoint (W4), captured BEFORE the message reaches the adapter and awaited rather
    // than fired off: a capture racing the agent's first write would record a tree that never existed.
    // It reports its own failures and returns null — a checkpoint is a safety net, and a safety net
    // that can refuse a message is a worse failure than not having one.
    if (!msg.designEdit && opts.checkpoint !== false) await this.checkpointTurn(id, batch ? turnLabel(batch) : msg.text);
    // An app the message mentions is granted BEFORE the handle starts, so a session that starts on
    // this message lists the computer tools from its first read of them.
    await this.grantMentionedApps(id, msg);
    if (msg.permissionMode !== undefined && msg.permissionMode !== this.get(id).permissionMode) await this.setOptions(id, { permissionMode: msg.permissionMode });
    if (msg.runsWith) await this.runQueuedWith(id, msg.runsWith);
    // Stopped the way the idle sweep stops an engine, so this message starts a fresh one that resumes
    // the conversation in the mode the old one could not switch to.
    if (this.restartOwed.delete(id)) void this.reap(id);
    await this.reaping.get(id);
    if (opts.deferred && (this.turnActive(id) || this.moveAborts.has(id))) {
      this.d.deferred!.requeue(opts.deferred);
      this.publishDelegationGroup(id, opts.deferred.groupId);
      this.broadcastQueue(id);
      return;
    }
    if (this.nativeTaskTurnActive(id)) {
      if (msg.designEdit) throw new RpcError("CHECKPOINT_ENVIRONMENT_BUSY", "Wait for the current turn to finish in this checkout.");
      if (opts.queued) {
        this.setQueue(id, [...opts.queued, ...(this.queued.get(id) ?? [])]);
        this.broadcastQueue(id);
      } else {
        this.enqueue(id, msg);
      }
      return;
    }
    if (this.closing) throw new RpcError("DAEMON_CLOSING", "Realm is shutting down");
    this.noteTurnOn(id);
    const handle = this.ensureLive(id, undefined, msg.text);
    // A message steered into a running turn starts none, so the FYIs wait for the one that does.
    const fyis = opts.checkpoint === false ? { read: [], old: [] } : this.waitingFyis(id);
    const left = fyiNote(fyis);
    if (left) msg = { ...msg, note: `${msg.note ?? ""}${left}`, withFyis: true };
    // A start that carried a restore's fork can be refused at fork time, before the model sees a word
    // of this message — so the message is held until that boot proves itself, and re-sent plainly if it
    // does not. Only on this path: `deliverInterjection` and `resendTurn` do their own bookkeeping, and
    // a peer's question re-sent behind the user's back is not a recovery anyone asked for.
    if (!opts.deferred && this.forkInFlight.has(id)) this.rewindTurns.set(id, msg);
    // The teammates this session was given since its last message, told on this one — before the
    // failover keeps the message, so a retry of the turn says it again.
    const joined = this.d.teammates?.joinedNote(id);
    if (joined) msg = { ...msg, note: `${msg.note ?? ""}${joined}` };
    const uncollected = isFromSomeone(msg) ? this.d.uncollectedNote?.(id) : "";
    if (uncollected) msg = { ...msg, note: `${msg.note ?? ""}${uncollected}` };
    // The first message after a move tells the agent it moved, once (`moved`'s `preface`).
    const preface = this.d.settings.get(movePrefaceKey(id));
    if (typeof preface === "string") {
      this.d.settings.set(movePrefaceKey(id), null);
      msg = { ...msg, note: `${msg.note ?? ""}\n\n${preface}` };
    }
    // Recorded BEFORE the message goes out, because the failure this enables recovery from can
    // arrive on the very first event back. A new turn also clears the previous one's retry budget
    // and chain position — those are per-turn, not per-session.
    if (opts.deferred || msg.designEdit) this.d.failover?.cancel(id);
    else this.d.failover?.turnStarted(id, msg);
    if (opts.deferred?.kind !== "reports") this.maybeTitleFrom(id, batch ? batch[0]!.msg.text : msg.text);
    this.notePersonTurn(id, msg.byPerson === true, msg.withFyis);
    const work = opts.deferred;
    if (work) this.deferredTurns.set(id, { work, failed: false });
    if (this.closing) return; // nothing is recorded from here on, so what was queued stays saved
    for (const [i, said] of (batch?.map((w) => w.msg) ?? [msg]).entries()) this.onEvent(id, this.userMessage(said, { work, joined: i > 0 }), this.unqueue(said));
    this.sayFyis(id, fyis);
    try {
      const prompt = this.resolveMentions(id, msg);
      if (work?.kind === "reports" && handle.sendDelegationReports) await handle.sendDelegationReports(prompt.text);
      else await handle.send(prompt);
    } catch (error) {
      if (!this.statusActive(id)) this.written.delete(id);
      throw error;
    }
  }

  private waitingFyis(id: string): ReturnType<typeof fyisFor> {
    return fyisFor(this.queued.get(id) ?? [], Date.now(), this.queueHolds.get(id)?.queuedId);
  }

  /** The turn was told these: the ones it reads go on the transcript, and all of them off the queue. The
   *  turn stays whoever's it was, as it does when it reads another chat with a tool. */
  private sayFyis(id: string, { read, old }: ReturnType<typeof fyisFor>): void {
    if (read.length + old.length === 0) return;
    for (const w of read) this.onEvent(id, this.userMessage(w.msg, { joined: true }), this.unqueue(w.msg));
    for (const w of old) this.d.queueStore?.remove(w.prompt.id);
    this.takeQueued(id, [...read, ...old]);
    this.broadcastQueue(id);
  }

  /**
   * The transcript records what the USER wrote — `@mac` and all. Only the wire is rewritten. Named
   * things ride beside the text, as the chips they were; their files are not `attachments`, which stay
   * the files the user attached — the chip already shows a mentioned file.
   */
  private userMessage(msg: SendMessage, { work, joined }: { work?: DeferredDelivery; joined: boolean }): SessionEvent {
    const refs = this.mentionedRefs(msg);
    return sessionEvent("user_message", { text: msg.text, attachments: msg.attachments, ...(msg.goal ? { goal: msg.goal } : {}),
      ...(work ? { delegation: { groupId: work.groupId, deliveryId: work.deliveryId, kind: work.kind } } : {}),
      ...(msg.scheduled ? { scheduled: msg.scheduled } : {}), ...(msg.from ? { from: msg.from } : {}), ...(joined ? { joined } : {}), ...(msg.fyi ? { fyi: msg.fyi } : {}), ...(msg.board ? { board: msg.board } : {}), ...(refs.length ? { refs } : {}),
      ...(msg.tabs?.cards.length ? { tabs: msg.tabs.cards } : {}), ...(msg.spoken ? { spoken: msg.spoken } : {}), ...(msg.fromView ? { fromView: msg.fromView } : {}) });
  }

  /** What takes a message's queue row away, in the transaction that records it. */
  private unqueue(msg: SendMessage): (() => void) | undefined {
    const { queuedId } = msg;
    return queuedId === undefined ? undefined : () => this.d.queueStore?.remove(queuedId);
  }

  /** The refs the message really carries: a declared ref whose `@[label]` is not in the text is a
   *  claim the sentence does not make — the same rule mentions follow. */
  private mentionedRefs(msg: SendMessage): MentionRef[] {
    return (msg.mentionRefs ?? []).filter((r) => msg.text.includes(elementChipToken(r.label)));
  }

  /**
   * Computer use for the apps this message mentions, for this session (`ComputerSessionGrants`).
   *
   * A session already running is told its tool list changed, and the message waits — briefly — for
   * its agent to read the new one: otherwise the turn this message starts could begin with a tool
   * list that does not have the tools the message says it has. An agent that does not re-read on the
   * notification costs that wait once, and sees the tools from its next start.
   */
  private async grantMentionedApps(id: string, msg: SendMessage): Promise<void> {
    const apps = this.mentionedRefs(msg).filter((r): r is Extract<MentionRef, { kind: "app" }> => r.kind === "app");
    if (apps.length === 0 || !this.d.computerGrants) return;
    const added = this.d.computerGrants.grant(id, apps.map((a) => ({ bundleId: a.bundleId, name: a.name })));
    if (added && this.live.has(id)) await this.d.gateway.refreshTools(id);
  }

  /**
   * Deliver a turn's message AGAIN, after a failover retry or a handoff (`FailoverService`).
   *
   * Deliberately not `send`, for three reasons that each matter:
   *  - no second `user_message`, because the user typed it once and a transcript that shows it twice
   *    is a transcript lying about what was asked;
   *  - no second checkpoint, because the tree has not moved since the first one and a checkpoint per
   *    retry would bury the real ones;
   *  - no `maybeTitleFrom`, which would re-title a session on text it already considered.
   *
   * `ensureLive` is what makes a handoff work at all: the row's `agentKind` has already been
   * rewritten by the time this runs, so this starts the NEW adapter.
   */
  async resendTurn(id: string, msg: SendMessage): Promise<void> {
    if (this.closing) return;
    if (!this.d.sessions.get(id)) return; // deleted while a backoff was pending
    await this.ensurePorts(id);
    await this.reaping.get(id);
    if (!msg.designEdit) this.refuseDuringDesign(id);
    const handle = this.ensureLive(id, undefined, msg.text);
    this.noteRealmTurn(id);
    this.written.add(id);
    if (msg.byPerson === true) this.personTurns.set(id, { fyis: msg.withFyis === true }); else this.personTurns.delete(id);
    await handle.send(this.resolveMentions(id, msg));
  }

  /**
   * `@`-mention resolution (Plan 8 W4). The one rule: a literal `@name` must never reach an agent —
   * `@` means nothing defined on any of the three wires. So every token the prompter declared as a
   * mention loses its `@` here (the id stays in place, keeping the sentence readable), whether or not
   * it still resolves — a skill disabled or deleted between typing and sending degrades to plain text.
   *
   * Every declared mention that still holds up is handed over as one of the message's skills, in the
   * order the text names them (each adapter maps the list to its own wire: Codex takes one native item
   * each, Claude dispatches the first and names the rest). "Holds up" means all of: it actually
   * appears as a token in the text (the declared list is a claim, not an instruction), the skill is
   * currently enabled and valid in the session's space, the agent has an injection route at all, and
   * THIS live session was started with the library — a `/realm:` prepend into a session that never
   * loaded the plugin invokes nothing.
   */
  private resolveMentions(id: string, msg: SendMessage): UserMessage {
    const declared = [...new Set(msg.mentions ?? [])].filter((m) => SkillIdSchema.safeParse(m).success);
    const s = this.get(id);
    const tokens = declared.length > 0 ? scanMentions(msg.text, declared) : [];
    const refs = this.mentionedRefs(msg);
    // The `mac` skill's row, read only when something here needs it: an app the CLI drives is pointed
    // at it, and an @mac that does not resolve natively is handed over by it.
    const macCalled = tokens.some((t) => t.id === MAC_SKILL_ID);
    const library = refs.some((r) => r.kind === "app") || macCalled || (tokens.length > 0 && AGENT_SKILL_SUPPORT[s.agentKind] === "injected")
      ? this.d.skills.list(s.spaceId).skills : [];
    const mac = library.find((x) => x.id === MAC_SKILL_ID && x.valid);
    const files = this.refAttachments(refs);
    // The blocks ride the same way and in this order: what the user picked ON a page or in Realm's
    // window, who else they pointed at, the files and apps they named, then the panes they handed
    // over. Appended to the user's own text rather than sent as a system note, because all three agent
    // wires take one markdown string and nothing else. A pick in Realm's window names its picture only
    // if it is still attached.
    const context = elementContext(msg.elements ?? [], msg.attachments) + sessionRefContext(msg.sessionRefs ?? [])
      + mentionRefContext(refs, { macSkill: mac ? this.canonical(mac.path) : null, missing: files.missing, withheld: files.withheld })
      + (msg.tabs?.context ?? "") + (msg.note ?? "") + (msg.windowDrive && msg.from ? windowDriveNote(msg.from.title) : "") + (msg.spoken ? SPOKEN_NOTE : "") + (msg.fromView ? fromViewNote(msg.fromView.title) : "");
    const attachments = [...msg.attachments, ...files.attach, ...(msg.tabs?.images ?? [])];
    if (tokens.length === 0) return { text: msg.text + context, attachments };
    const skills: SkillMention[] = [];
    if (AGENT_SKILL_SUPPORT[s.agentKind] === "injected" && this.live.get(id)?.skillsInjected) {
      for (const t of tokens) {
        const k = library.find((x) => x.id === t.id && x.enabled && x.valid);
        // The path goes out CANONICALIZED: Codex matches a skill input item against the skills it
        // discovered by resolved path, and silently ignores one it cannot place (proven live — a
        // `/var/...` path for a skill it knew as `/private/var/...` invoked nothing). realpath of the
        // library file is exactly what the staged symlink resolves to, so the two always agree.
        if (k && !skills.some((x) => x.id === k.id)) skills.push({ id: k.id, name: k.name, path: this.canonical(k.path) });
      }
    }
    // @Mac when it could not be invoked natively — switched off in this space, or an agent with no way
    // to be handed skills — is handed over by its instructions for this session instead, and the
    // space's switch is left as it was.
    const macNote = macCalled && !skills.some((k) => k.id === MAC_SKILL_ID) && mac ? macSkillContext(this.canonical(mac.path)) : "";
    return { text: stripMentionAts(msg.text, tokens) + context + macNote, attachments, ...(skills.length > 0 ? { skills } : {}) };
  }

  /**
   * The mentioned files, as the adapter attaches them — so an image reaches Claude as an image and a
   * PDF reaches it as a path, exactly as one dragged onto the prompter does.
   *
   * Each is looked at first, because an attachment that is gone fails the whole turn in the adapter:
   * a file deleted between the pick and the send is left out and SAID to be missing in the block,
   * and an image over the inlining cap goes as its path alone. A file that exists to hold a secret is
   * never attached however it was named — the picker never offers one, and this is the copy of that
   * rule that holds for a request the picker did not make.
   */
  private refAttachments(refs: readonly MentionRef[]): { attach: Attachment[]; missing: Set<string>; withheld: Set<string> } {
    const attach: Attachment[] = [];
    const missing = new Set<string>(), withheld = new Set<string>();
    for (const r of refs) {
      if (r.kind === "app" || r.kind === "role" || r.kind === "agent") continue;
      if (isSecretPath(r.path)) { withheld.add(r.path); continue; }
      let st;
      try { st = statSync(r.path); } catch { missing.add(r.path); continue; }
      const mime = st.isDirectory() ? DIRECTORY_MIME : mimeForPath(r.path);
      if (isImageMime(mime) && st.size > MAX_ATTACHMENT_BYTES) continue;
      if (!attach.some((a) => a.path === r.path)) attach.push({ path: r.path, mime });
    }
    return { attach, missing, withheld };
  }

  /** Best-effort realpath. A file that cannot be resolved (racing deletion) keeps its library path —
   *  a mention is a nicety, and a nicety never fails the message carrying it. */
  private canonical(path: string): string {
    try { return realpathSync(path); } catch { return path; }
  }

  /**
   * Deliver a message into a session FROM ANOTHER SESSION (Plan 20), interrupting its turn first when
   * its agent kind has no mid-turn injection route (`AGENT_MIDTURN_DELIVERY`).
   *
   * Deliberately NOT `send`, because `send` does three things that are each wrong here:
   *
   *  - `checkpointTurn` would capture a git checkpoint MID-EDIT — the peer may be halfway through
   *    writing files. That is precisely the race `send`'s own comment awaits to avoid ("a capture
   *    racing the agent's first write would record a tree that never existed"), and it would put one
   *    checkpoint per question into the environment's list.
   *  - `maybeTitleFrom` would rename an untitled peer after the QUESTION rather than its own work.
   *  - the `user_message` would go out unlabelled, so the peer's pane would show another agent's
   *    words as something the user typed.
   *
   * The `interrupt` below is the HANDLE's, not this class's: `SessionService.interrupt` also fires
   * `parentInterrupted`, which would cancel the target's OWN delegated run and kill its child. Callers
   * refuse a target that has a run in flight, so this is belt and braces — but the two must not be
   * the same call.
   *
   * Returns whether an interrupt actually happened, so the caller can say so truthfully rather than
   * assuming: a session that was not live had no turn to stop.
   */
  async deliverInterjection(id: string, msg: { text: string; from: { sessionId: string; title: string } },
    opts: { interruptFirst: boolean }): Promise<{ interrupted: boolean }> {
    // Read BEFORE ensureLive: a session whose row says `running` but whose handle died has nothing to
    // interrupt, and interrupting a handle we just started would abort a turn that never began.
    const wasLive = this.live.has(id);
    await this.ensurePorts(id);
    await this.reaping.get(id);
    this.refuseDuringDesign(id);
    const handle = this.ensureLive(id, undefined, msg.text);
    const interrupted = wasLive && opts.interruptFirst;
    if (interrupted) await this.interruptAndSettle(id, handle);
    // After the interrupt, not before: the turn it stopped is measured from that settle, and this
    // message's turn must not write until git has finished looking (`deliver` waits in its own place).
    await this.measuring.get(id);
    this.refuseDuringDesign(id);
    // This turn is the peer's, so failover has nothing of the user's to replay if it fails.
    this.d.failover?.cancel(id);
    // Steered into a turn already going, it starts none: that turn stays whoever's it was.
    const joined = this.turnActive(id);
    const fyis = joined ? { read: [], old: [] } : this.waitingFyis(id);
    this.notePersonTurn(id, false);
    this.onEvent(id, sessionEvent("user_message", { text: msg.text, attachments: [], from: msg.from, ...(joined ? { joined } : {}) }));
    this.sayFyis(id, fyis);
    await handle.send({ text: msg.text + fyiNote(fyis) + ((isFromSomeone(msg) && this.d.uncollectedNote?.(id)) || ""), attachments: [] });
    this.tellMessage(id, msg, false);
    return { interrupted };
  }

  /** `keepDelegated`: the caller has settled this session's delegated runs itself, and only the turn
   *  is stopped (a teammate's clock running past its time keeps the task sessions it started).
   *  `subAgents`: a Mac stopping a session it mirrors here (`HostRouter.interrupt`) also stops every
   *  sub-agent under it, those no run here tracks included; `only` leaves the session's own turn be.
   *  `startedBefore`: a Stop the Mac held while the link was down is for the sub-agents at work when
   *  it was pressed, and one started since is left be, as are the runs the session started since. */
  async interrupt(id: string, opts: { keepDelegated?: boolean; subAgents?: "too" | "only"; startedBefore?: number } = {}): Promise<void> {
    if (this.hosted(this.get(id))) return this.d.hostRouter!.interrupt(id, opts.subAgents === "only" ? "only" : undefined);
    if (opts.subAgents === "only") {
      if (opts.startedBefore === undefined) this.d.browserAgents?.parentInterrupted(id);
      return this.stopSubAgents(id, opts.startedBefore);
    }
    if (opts.subAgents === "too") await this.stopSubAgents(id);
    // Interrupting a session also cancels its delegated browser-agent run (W5): the child is
    // interrupted and the blocked `browser_agent_run` call resolves as cancelled. BEFORE the handle
    // interrupt, and unconditional — the run wait lives in the gateway, not the adapter, so it must
    // be cancelled even when the parent's adapter process is already gone.
    if (!opts.keepDelegated) this.d.browserAgents?.parentInterrupted(id);
    // A scheduled retry dies with the turn it belonged to. Resuming work somebody just cancelled is
    // the rudest thing failover could do, and the one that would make people turn it off.
    this.d.failover?.cancel(id);
    if (this.statusActive(id)) this.parkedByStop.set(id, new Set(this.queuedFor(id).map((w) => w.prompt.id)));
    await this.live.get(id)?.handle.interrupt();
  }

  /** Stops each sub-agent running or waiting down `id`'s line, but one a person started, or whose turn
   *  now is the person's own: a lead's Stop is for the work its lead gave it, not a chat with it. */
  private async stopSubAgents(id: string, startedBefore = Number.POSITIVE_INFINITY): Promise<void> {
    for (const child of this.d.sessions.listDispatchedBy(id)) {
      if (!CHILD_KINDS.has(child.dispatchedBy!.kind) || this.d.browserAgents?.startedByPerson?.(child.id) || this.personStartedTurn(child.id)) continue;
      if (child.createdAt > startedBefore) continue;
      await this.stopSubAgents(child.id, startedBefore);
      if (this.statusActive(child.id)) await this.interrupt(child.id);
      // Still waiting for a slot, or being set up.
      else this.d.browserAgents?.dropWaiting?.(child.id);
    }
  }

  /**
   * A view's send speaks as the person, so it is held here as well as in Realm's window. Its text is plain
   * text (`agentViewTextRefusal`) with nothing beside it: no files, skills, chips or cards. It never lands
   * while a card waits for the person (a permission, a question, a plan or a sign-in): a typed message
   * would steer or queue past one, and a view must not be what moves the turn on from it. A session on
   * another computer is refused, because the mark would not travel with the message.
   */
  private refuseFromView(id: string, msg: SendMessage): void {
    const refusal = agentViewTextRefusal(msg.text);
    const titled = msg.fromView ? agentViewTitleRefusal(msg.fromView.title) : null;
    if (refusal ?? titled) throw new RpcError("VIEW_SEND_REFUSED", `Realm did not send the view's message: ${refusal ?? titled}`);
    if (msg.attachments.length || msg.mentions?.length || msg.elements?.length || msg.sessionRefs?.length || msg.mentionRefs?.length || msg.tabRefs?.length) {
      throw new RpcError("VIEW_SEND_REFUSED", "Realm did not send the view's message: a view sends text alone");
    }
    if (this.d.events.openPermissionRequests(id).length > 0) throw new RpcError("VIEW_SEND_REFUSED", "Realm did not send the view's message: the session is waiting for your answer on a card");
    if (this.hosted(this.get(id))) throw new RpcError("VIEW_SEND_REFUSED", "Realm did not send the view's message: views cannot send to a session on another computer yet");
  }

  respondPermission(id: string, requestId: string, decision: PermissionDecision, answers?: AskAnswers, by: Answerer = "process", scope?: AlwaysScope): void | Promise<void> {
    if (this.hosted(this.get(id))) {
      // The host would take it for the lead's own card, find none, and drop it.
      const child = this.d.sessions.listDispatchedBy(id).find((c) => this.d.events.findDanglingPermissions(c.id).includes(requestId));
      if (child) throw new RpcError("WRONG_SESSION", `That card is sub-agent "${child.title}"'s: answer it on that session (${child.id}), not on the one that started it`);
      return this.d.hostRouter!.respondPermission(id, requestId, decision, answers, scope);
    }
    // A masked answer is remembered BEFORE it goes anywhere, so the first event to quote it back — the
    // agent's tool result, often the very next thing on the wire — already finds it scrubbed.
    const asked = this.asked.get(requestId);
    if (asked && asked.sessionId === id && answers && decision !== "deny") this.secrets.rememberFrom(id, asked.card, answers);
    if (typeof by === "object") this.answeredByLead.set(requestId, { kind: "lead", sessionId: by.lead, title: this.get(by.lead).title, ...(by.note ? { note: by.note } : {}) });
    // Browser-tool permission requests (Plan 11 W3) are raised by the SERVER, not the adapter — the
    // broker owns their requestIds and routes the answer back to the blocked tool call. Deliberately
    // BEFORE the live-handle check: the prompt blocks an MCP call inside the gateway, which stays
    // answerable even if the adapter process died while the card sat unanswered. Questions Realm
    // asks itself (`ui_ask`, an MCP server's elicitation) ride the same route, answers and all.
    if (this.d.browserPermissions?.owns(requestId)) {
      if (!this.d.browserPermissions.resolve(requestId, decision, answers, id, by)) throw new RpcError("FORBIDDEN", "only the person at Realm can answer this card");
      return;
    }
    const l = this.live.get(id);
    if (!l) throw new RpcError("SESSION_NOT_LIVE", "the agent is not running; the request is stale (send a message to resume)");
    l.handle.respondPermission(requestId, decision, answers, scope);
  }

  /**
   * Answer Allow on every card the session is waiting on that Full access would not have asked. For a
   * session just moved into `bypassPermissions`: the person has said to stop asking, and the cards
   * already up are asking. A question, a plan to approve, and a gate Realm asks
   * even in Full access (`alwaysPrompt`, `promptUnderBypass`) still wait for the person, and so does a
   * Bash card Claude's adapter would still raise in Full access (`runsInFullAccess`). One-shot
   * `allow`, never `allow_always`, so nothing is written to the agent's own settings.
   */
  allowOpenPermissions(id: string): void {
    const session = this.get(id);
    if (session.permissionMode !== "bypassPermissions") return;
    const broker = this.d.browserPermissions;
    for (const card of this.d.events.openPermissionRequests(id)) {
      if (card.ask || ASKS_IN_FULL_ACCESS.has(card.toolName)) continue;
      if (session.agentKind === "claude" && card.toolName === "Bash" && !runsInFullAccess(card.toolName, card.input)) continue;
      if (broker?.owns(card.requestId) ? !broker.skippedUnderBypass(card.requestId) : !this.live.has(id)) continue;
      this.respondPermission(id, card.requestId, "allow");
    }
  }

  /**
   * A tool permission request from the agent's own harness that Full access answers (`fullAccessAllows`):
   * allowed here and never drawn. The `permission_response` kept in its place carries `fullAccess`, so
   * the transcript still records that the call was asked about, and the adapter's own response to the
   * same id is dropped by the pump. The mode is read per request, so a session that has left Full
   * access is asked again. Requests Realm raises itself do not come this way: the broker emits those
   * through `emitExternal`, and decides for itself what Full access skips.
   */
  private allowInFullAccess(id: string, handle: AgentHandle, request: SessionEventPayload<"permission_request">): boolean {
    if (!fullAccessAllows(this.d.sessions.get(id)?.permissionMode, request)) return false;
    console.error(`[session ${id.slice(-6)}] ${fullAccessLogLine(request.input, "the agent asked")}`);
    this.allowedInFullAccess.add(request.requestId);
    this.onEvent(id, sessionEvent("permission_response", { requestId: request.requestId, decision: "allow", fullAccess: { toolName: request.toolName, title: request.title, ...(request.toolUseId ? { toolUseId: request.toolUseId } : {}) } }));
    handle.respondPermission(request.requestId, "allow");
    return true;
  }

  /** `text` with every masked answer this session was given replaced by the mark — what the gateway
   *  runs a call's record through before Activity keeps it. */
  scrubSecrets(id: string, text: string): string {
    return this.secrets.scrubText(id, text);
  }

  /**
   * Persist + broadcast one event on a session's transcript from OUTSIDE its adapter pump — the
   * browser permission broker's `permission_request`/`permission_response`/`status` events (Plan 11
   * W3). Same `onEvent` path the pump uses, so persistence rules, status rows and broadcasts cannot
   * diverge between the two producers.
   */
  emitExternal(id: string, ev: SessionEvent): void {
    this.onEvent(id, ev);
  }
  /**
   * Record what the reader thought of one answer. Goes down the same `onEvent` path as everything
   * else on the transcript, so it persists and broadcasts by the rules already in force and lands
   * in the panes showing this session without a second channel.
   *
   * `get` first, so a verdict on a session that no longer exists is a NOT_FOUND rather than an
   * orphan row the foreign key would have refused anyway.
   */
  recordFeedback(id: string, messageId: string, rating: "up" | "down" | null): void {
    this.get(id);
    this.onEvent(id, sessionEvent("feedback", { messageId, rating }));
  }
  async setOptions(id: string, o: { model?: string | null; effort?: string | null; permissionMode?: string; fastMode?: boolean }): Promise<Session> {
    // Held for the host before the row moves: the row says it at once, and the router puts the old
    // options back if the host refuses the change or may not have had it.
    if (this.hosted(this.get(id))) await this.d.hostRouter!.setOptions(id, o);
    const modeInForce = this.get(id).permissionMode;
    const s = this.d.sessions.update({ id, ...o });
    // The row moves whether or not a process is live. A session that has not started yet keeps the
    // request in the column and hands it over at `start` (ensureLive reads the row), which is what
    // makes the switch mean the same thing before the first message as after it. The level goes to a
    // live one too: Claude and Codex both take it on the next turn.
    try {
      await this.live.get(id)?.handle.setOptions({ model: o.model, effort: o.effort, permissionMode: o.permissionMode, fastMode: o.fastMode });
    } catch (e) {
      if (!(e instanceof RestartRequiredError)) {
        // The agent still runs the mode it had, so the row says so too: a prompter showing a mode
        // nothing is running in, and the next start quietly launching it, would both be lies.
        if (o.permissionMode !== undefined) this.d.sessions.update({ id, permissionMode: modeInForce });
        throw e;
      }
      // Not reaped here: a turn may be running on this engine, and the switch is about the next one.
      this.restartOwed.add(id);
    }
    // A lead's children run in its mode; lowering it lowers them, before this returns.
    if (o.permissionMode !== undefined) await this.d.browserAgents?.modeSet?.(id, o.permissionMode);
    if (o.permissionMode !== undefined && isReadOnlyMode(o.permissionMode)) this.d.goals?.leaveGoalMode?.(id);
    return s;
  }

  /**
   * Re-point a session that has not started yet at another agent. Authoritative guard: one persisted
   * event is enough to lock the kind forever — a transcript, a providerSessionId and a resume are all
   * tied to the agent that produced them, so there is no coherent "switch" after the first message.
   * The client hides the affordance too, but this is the check that matters.
   *
   * `model` is cleared because model ids are per-kind (a `claude-opus-5` on a Codex session is a lie);
   * the new kind falls back to its adapter default until the user picks from its own model list. The
   * title is left alone — it used to be re-derived here, back when an untouched default read
   * "Claude session" and so would have named the wrong agent after the switch. DEFAULT_TITLE names
   * no agent, so there is nothing left to keep in step.
   */
  setAgent(id: string, agentKind: AgentKind): Session {
    const s = this.get(id);
    if (s.agentKind === agentKind) return s;
    if (!this.d.adapters[agentKind]) throw new RpcError("AGENT_UNAVAILABLE", `${agentKind} is not registered`);
    if (this.d.events.hasAny(id)) throw new RpcError("SESSION_STARTED", "this session has already run; its agent can no longer be changed");
    return this.d.sessions.update({ id, agentKind, model: null, accountId: null });
  }

  /**
   * Move a session onto another agent mid-conversation — the picker's switch (`sessions.switchAgent`).
   *
   * An untouched session is only re-pointed, as `setAgent` does. One that has run hands over in place,
   * by the move failover makes (`handOver`) with the person's reason on it: Realm writes a hand-off
   * note of the conversation (`HandoffNotes`), and the new agent's next start is handed it as system
   * context with the file's path. The permission mode stays where the new agent can be put in it and
   * otherwise goes to the default, as a fork's does.
   *
   * Refused while a turn is live: a switch is about the next turn, and stopping one mid-write to
   * change agents under it is what Stop is for, not the picker.
   */
  async switchAgent(id: string, o: { agentKind: AgentKind; model?: string | null; effort?: string | null }): Promise<Session> {
    const s = this.get(id);
    if (!this.d.adapters[o.agentKind]) throw new RpcError("AGENT_UNAVAILABLE", `${o.agentKind} is not registered`);
    if (s.agentKind === o.agentKind || !this.d.events.hasAny(id)) {
      if (s.agentKind !== o.agentKind) this.setAgent(id, o.agentKind);
      if (o.model || o.effort !== undefined) return this.setOptions(id, { ...(o.model ? { model: o.model } : {}), ...(o.effort !== undefined ? { effort: o.effort } : {}) });
      return this.get(id);
    }
    this.refuseMidTurn(s, "switch");
    await this.whileSwitching(id, (async () => {
      const probes = await this.probe();
      const sides = { from: modelNameOf(s.agentKind, s.model, probes), to: modelNameOf(o.agentKind, o.model ?? null, probes) };
      // Accounts are an agent's own, so the new one starts on its CLI's own folder.
      await this.switchOver(s, { agentKind: o.agentKind, model: o.model ?? null, effort: o.effort ?? null, accountId: null }, sides);
    })());
    return this.get(id);
  }

  /**
   * Run a session on another of its agent's accounts (`sessions.setAccount`).
   *
   * The engine is stopped — it was started under the old account's folder — and the provider's own
   * record of the conversation is copied into the new account's, so the next turn resumes it there as
   * it was and nothing is said in the transcript, because nothing about the conversation changed.
   * Where the record cannot be carried the session moves the way a switch of agents does: a fresh
   * conversation with a hand-off note, and a line saying so.
   */
  async setAccount(id: string, accountId: string | null): Promise<Session> {
    const s = this.get(id);
    if ((s.accountId ?? null) === accountId) return s;
    const accounts = this.d.accounts;
    const to = accounts?.accountFor(s.agentKind, accountId ?? (hasAccounts(s.agentKind) ? defaultAccountId(s.agentKind) : null));
    if (!accounts || !to) throw new RpcError("BAD_REQUEST", `that account is not one of ${AGENT_META[s.agentKind].label}'s`);
    this.refuseMidTurn(s, "switch accounts");
    const carried = async () => {
      await this.reap(id);
      if (s.providerSessionId === null || await accounts.carry(s.agentKind, s.providerSessionId, s.accountId ?? null, accountId, s.cwd)) {
        this.d.sessions.update({ id, accountId });
        return;
      }
      const from = accounts.accountFor(s.agentKind, s.accountId ?? defaultAccountId(s.agentKind as AccountKind))?.label ?? AGENT_META[s.agentKind].label;
      await this.switchOver(s, { agentKind: s.agentKind, model: s.model, effort: s.effort, accountId }, { from, to: to.label });
    };
    await this.whileSwitching(id, carried());
    return this.get(id);
  }

  /** A switch waits out a live turn rather than pulling the agent out from under it. */
  private refuseMidTurn(s: Session, what: string): void {
    if (s.status === "running" || s.status === "waiting_permission") {
      throw new RpcError("SESSION_BUSY", `${AGENT_META[s.agentKind].label} is still working on this turn. Stop it or let it finish, then ${what}.`);
    }
    if (this.switching.has(s.id)) throw new RpcError("SESSION_SWITCHING", "this session is already switching");
  }

  /** Held from before the switch's first await, so no message can slip in ahead of it. */
  private async whileSwitching(id: string, work: Promise<void>): Promise<void> {
    this.switching.set(id, work);
    try { await work; } finally { this.switching.delete(id); }
  }

  private async switchOver(s: Session, o: { agentKind: AgentKind; model: string | null; effort: string | null; accountId: string | null }, sides: { from: string; to: string }): Promise<void> {
    this.refuseDuringDesign(s.id);
    const written = (await this.d.handoffNotes?.write(s, sides)) ?? null;
    // Torn down the way an idle engine is (`reap`): the session is as idle as it was, and an engine
    // leaving is not news a reader needs beside the line that says why.
    await handOver({ sessions: this.d.sessions, settings: this.d.settings, stop: (id) => this.reap(id), emit: (id, ev) => this.onEvent(id, ev) }, s, {
      to: o.agentKind, model: o.model, effort: o.effort, accountId: o.accountId,
      permissionMode: modeAfterSwitch(o.agentKind, s.permissionMode, resolveDefaultPermissionMode(o.agentKind, this.d.settings.get(DEFAULT_PERMISSION_MODE_KEY))),
      context: () => buildHandoffContext({
        from: s.agentKind, turns: this.d.events.transcript(s.id, Date.now()),
        ...(written ? { switched: { notes: written.notes, path: written.path } } : {}),
      }),
      event: { from: s.agentKind, to: o.agentKind, reason: "switch", note: switchNote(sides.from, sides.to), attempt: 0, ...(written ? { summaryPath: written.path } : {}) },
    });
  }

  /**
   * Re-point a session that has not started yet at another environment (Plan 12 W1 — the under-strip's
   * workspace selector). Same authority and same guard as `setAgent`, for the same reason: one persisted
   * event ties the transcript to the checkout it ran in — its cwds, its turn checkpoints, its terminal —
   * and "moving" it afterwards would leave every one of those pointing at the wrong tree. The store's
   * `setEnvironment` owns the wrong-space refusal, mirroring `create`; `cwd` needs no touch at all,
   * because it is read off the environment row on every read.
   */
  setEnvironment(id: string, environmentId: string): Session {
    const s = this.get(id);
    if (s.environmentId === environmentId) return s;
    if (this.d.events.hasAny(id)) throw new RpcError("SESSION_STARTED", "this session has already run; it can no longer move to another checkout");
    return this.d.sessions.setEnvironment(id, environmentId);
  }

  /**
   * Puts an untouched session on another computer and a project there, or back on this Mac. Refused
   * once it has run, as `setEnvironment` is: its transcript belongs to the computer it ran on. Refused
   * too while it is being made on its computer or a message may already be there. A message still
   * waiting for a computer it never reached goes with it, and is sent where it is now. A session
   * already made on a computer for it is let go of, and its first message makes it again there.
   */
  setHost(id: string, host: string, project: HostProject | null): Session {
    const s = this.get(id);
    if (this.d.events.hasAny(id)) throw new RpcError("SESSION_STARTED", "this session has already run; it can no longer move to another computer");
    if (host !== LOCAL_HOST && !this.d.hostRouter?.knows(host)) throw new RpcError("HOST_UNAVAILABLE", `Realm has no computer ${host} to run a session on`);
    const held = s.host === LOCAL_HOST || !this.d.hostRouter ? [] : this.d.hostRouter.takeBack(id);
    if (held === null) throw new RpcError("SESSION_STARTED", "this session is starting on its computer, or its first message may already be there; it can no longer move to another one");
    if (s.host !== LOCAL_HOST) this.d.hostRouter?.forget(id);
    const moved = this.d.sessions.setHost(id, host, host === LOCAL_HOST ? null : project);
    void this.resend(id, held);
    return moved;
  }

  /** Sends again, in order, the messages a session held for the computer it has just left. */
  private async resend(id: string, held: Held[]): Promise<void> {
    for (const h of held) {
      if (h.method !== "sessions.send") continue;
      const p = h.params as { text: string; attachments?: { path: string; mime: string }[]; delivery: "auto" | "queue" | "steer"; relayed?: RelayedSender; spoken?: true };
      try {
        await this.send(id, { text: p.text, attachments: p.attachments ?? [], ...(p.relayed ? relayedSender(p.relayed) : { byPerson: true }), ...(p.spoken ? { spoken: p.spoken } : {}) }, p.delivery);
      } catch (e) {
        this.onEvent(id, sessionEvent("error", { message: `Could not send "${p.text.slice(0, 80)}" after the move: ${e instanceof Error ? e.message : String(e)}` }));
      }
    }
  }

  /**
   * Move a session into another space (the sidebar's "Move to space…"). Unlike `setAgent`/`setEnvironment`
   * there is no started-guard, because the thing those guards protect is preserved here rather than
   * broken: a transcript is tied to the CHECKOUT it ran in, so a session that has run takes that
   * checkout with it (`carryEnvironment`) and its cwd never changes. Only the space does.
   *
   * The two cases differ in exactly one way, and the difference is the point:
   *  - **Never run** — nothing ties it to a checkout, so it lands on the destination's PRIMARY
   *    environment, wired identically to a session created fresh there (the same fallback a plain
   *    `create` with no environment named gets).
   *  - **Has run** — the destination adopts a row for the SAME path, so cwd, turn checkpoints, and
   *    the terminal panel all still name the tree the transcript describes.
   *
   * `projectId` is always cleared either way: projects are space-scoped rows, and the old one names
   * nothing in the destination.
   *
   * `place` overrides both for an imported transcript being re-filed, which ran in no Realm checkout:
   * its row names wherever the import put it, which for an archive was the catch-all's own folder. It
   * lands on a checkout at `place` (where it ran, or its project's nearest surviving folder), or on
   * the destination's primary when there is none.
   */
  moveToSpace(id: string, spaceId: string, place?: { checkoutAt: string | null }): Session {
    const s = this.get(id);
    if (s.spaceId === spaceId) return s;
    if (!this.d.spaces.get(spaceId)) throw new NotFoundError("space", spaceId);
    const env = place
      ? place.checkoutAt ? this.d.environments.ensureAt(spaceId, place.checkoutAt, "checkout") : this.d.environments.ensurePrimary(spaceId)
      : this.d.events.hasAny(id)
        ? this.carryEnvironment(spaceId, s.environmentId)
        : this.d.environments.ensurePrimary(spaceId);
    // The session's terminal panel, if it was ever opened (openTerminal has no started-guard, so an
    // unstarted session can have a live pty too). Its pty was spawned AT a cwd, so it survives the
    // move exactly when that cwd does — otherwise it is torn down rather than left pointing at a tree
    // the session no longer runs in.
    const term = s.terminalItemId ? this.d.items.get(s.terminalItemId) : null;
    const keepTerminal = term !== null && env.path === s.cwd;
    if (term && !keepTerminal) this.closeTerminalItem(term.refId);
    this.d.db.exec("BEGIN");
    let updated: Session;
    try {
      updated = this.d.sessions.moveToSpace(id, spaceId, env.id, null);
      const item = this.d.items.findByRefId(id);
      if (item) this.d.items.moveToSpace(item.id, spaceId);
      // Its Agents and Outputs tabs are views of this session and go where the session goes.
      for (const kind of ["agents", "outputs"] as const) {
        const tab = this.d.items.findTab(id, kind);
        if (tab) this.d.items.moveToSpace(tab.id, spaceId);
      }
      // The hidden terminal item and its row follow the session, or the destination would own a
      // session whose terminal the ORIGIN space's deletion would kill.
      if (term && keepTerminal) { this.d.items.moveToSpace(term.id, spaceId); this.d.terminals.moveToSpace(term.refId, spaceId); }
      this.d.db.exec("COMMIT");
    } catch (e) { this.d.db.exec("ROLLBACK"); throw e; }
    // The memory its starts were frozen to was the origin space's: the next start composes the destination's.
    this.d.memory.forgetSession(id);
    // The origin space drops the item and the destination picks it up, the same two-broadcast shape
    // `delete`/`create` each use for their own single side of this.
    this.d.rpc.broadcast("items.changed", { spaceId: s.spaceId });
    this.d.rpc.broadcast("items.changed", { spaceId });
    return updated;
  }

  /**
   * Keep a quick chat (`sessions.keep`). The session was created `unlisted`, so it has no item and
   * `moveToSpace` has none to carry: this moves it and then makes the item `create` would have made.
   */
  keep(id: string, spaceId: string): { session: Session; itemId: string } {
    const session = this.moveToSpace(id, spaceId);
    const listed = this.d.items.findByRefId(id);
    if (listed) return { session, itemId: listed.id };
    const item = this.d.items.create({ spaceId, kind: "session", title: session.title, refId: id });
    this.d.rpc.broadcast("items.changed", { spaceId });
    return { session, itemId: item.id };
  }

  /**
   * The destination space's environment row for a checkout a moving session has already run in.
   * Environments are space-scoped (`environments_space_path` is UNIQUE per space, not globally), so
   * "the same checkout in another space" means a second row at the same path — which is legal, and is
   * what keeps the session's cwd stable across the move.
   *
   * The origin's row is deliberately left standing, per the store's stated lifecycle policy: nothing
   * removes an environment implicitly, and other sessions may still point at it. One consequence worth
   * naming: the port block does NOT travel (`environments_port_block` is UNIQUE, and the origin row
   * keeps its own), so the adopted row allocates a fresh block on the session's next send.
   */
  private carryEnvironment(spaceId: string, environmentId: string): Environment {
    const src = this.d.environments.get(environmentId);
    if (!src) return this.d.environments.ensurePrimary(spaceId); // row vanished underneath us; wire it like a fresh session
    const existing = this.d.environments.findByPath(spaceId, src.path);
    if (existing) return existing;
    // `primary` is a per-space singleton (`environments_one_primary`) that NAMES the space's own
    // folder, so a carried-over primary can only land as a plain `checkout` in the destination.
    return this.d.environments.create({
      spaceId, path: src.path, kind: src.kind === "primary" ? "checkout" : src.kind, branch: src.branch,
    });
  }

  /**
   * Move a started session to another checkout of its space, or a new worktree, mid-conversation
   * (`sessions.move`, `runMove`). The one path past `setEnvironment`'s started-guard: that guard holds
   * because a transcript is tied to its checkout, and a move answers it by taking what ties them —
   * the uncommitted changes, the engine's record of the conversation — along, and by telling the
   * agent on its next turn that the paths above are under the old root.
   *
   * Mid-turn, `now` is refused, `after-turn` queues the move for the settle, and `stop` denies any
   * open permission card, stops the turn and moves.
   */
  async move(id: string, req: { to: MoveTarget; keepSourceChanges: boolean; when: MoveWhen }): Promise<Session> {
    // Asked before the refusals, so nothing awaits between them and the claim below.
    const work = req.when === "stop" ? [] : await this.engineWork(id);
    const s = this.get(id);
    this.refuseDuringDesign(id);
    this.refuseMove(s, req);
    const plan = { moveId: newId(), to: req.to, keepSourceChanges: req.keepSourceChanges, stopping: req.when === "stop" };
    const midTurn = s.status === "running" || s.status === "waiting_permission";
    if (midTurn && req.when === "now") this.refuseMidTurn(s, "move it");
    if (work.length > 0) throw new RpcError("MOVE_STOPS_WORK", `its agent is still running ${work.join(", ")}, which moving would stop`);
    if (midTurn && req.when === "after-turn") {
      this.pendingMoves.set(id, plan);
      this.broadcastQueue(id);
      return s;
    }
    // Claimed before the first await: a second request while this one stops the turn is refused
    // rather than run beside it.
    const abort = new AbortController();
    this.moveAborts.set(id, abort);
    if (midTurn) {
      this.denyOpenCards(id);
      const handle = this.live.get(id)?.handle;
      if (handle) {
        try { await this.interruptAndSettle(id, handle); } catch (e) { this.moveAborts.delete(id); throw e; }
      }
    }
    // A stop is the person's, as the Stop button is: the queue stays parked behind it.
    await this.moveNow(id, plan, abort, midTurn);
    return this.get(id);
  }

  /** Drop a move queued behind the turn, or stop one under way (it rolls back as a failure would). */
  cancelMove(id: string): boolean {
    if (this.pendingMoves.delete(id)) {
      this.broadcastQueue(id);
      return true;
    }
    const abort = this.moveAborts.get(id);
    abort?.abort();
    return abort !== undefined;
  }

  /** What the Move sheet shows: where the session can go, and what would go with it. */
  async moveOptions(id: string): Promise<MoveOptions> {
    const s = this.get(id);
    const env = this.d.environments.get(s.environmentId);
    if (!env) throw new NotFoundError("environment", s.environmentId);
    const git = this.d.moves?.git;
    const isRepo = git ? await git.isRepository(env.path) : false;
    const hazard = isRepo ? await this.d.worktrees.hazard({ path: env.path, branch: env.branch, fallbackRepo: env.path }) : null;
    const secrets = isRepo && git ? await git.secretLookingIgnored(env.path) : [];
    const mode = AGENT_SESSION_RESUME[s.agentKind].mode;
    const machineName = await this.d.machineName?.();
    return {
      from: await placeOf(git, env),
      ...(machineName ? { machineName } : {}),
      busy: s.status === "running" || s.status === "waiting_permission",
      blocked: this.moveRefusal(s),
      pending: this.pendingMoves.has(id) || this.moveAborts.has(id),
      move: this.pendingMove(id),
      conversation: s.providerSessionId !== null && mode !== "none" ? "native" : "notes",
      changedFiles: hazard?.dirtyFiles ?? 0,
      leftBehind: [...(s.terminalItemId ? ["the terminal"] : []), ...secrets],
      stops: await this.engineWork(id),
      environments: await Promise.all(this.d.environments.list(s.spaceId).filter((e) => e.id !== env.id)
        .map(async (e) => ({ environmentId: e.id, path: e.path, branch: (await placeOf(git, e)).branch, kind: e.kind }))),
      worktree: isRepo ? { available: true, reason: null } : { available: false, reason: `${env.path} is not a git repository, so it has no worktrees` },
    };
  }

  /** Why this session cannot move at all, or null. */
  private moveRefusal(s: Session): string | null {
    if (!this.d.moves) return "this build cannot move sessions";
    if (s.teammateHome) return "a teammate's chat stays where its teammate works";
    const child = this.d.sessions.listAll().find((c) => c.dispatchedBy?.sessionId === s.id && (c.status === "running" || c.status === "waiting_permission"));
    if (child) return `its sub-agent "${child.title}" is still running`;
    return null;
  }

  /** Every refusal a move makes before anything is touched, thrown. */
  private refuseMove(s: Session, req: { to: MoveTarget; keepSourceChanges: boolean }): void {
    const refusal = this.moveRefusal(s);
    if (refusal) throw new RpcError("SESSION_MOVE_REFUSED", `This session cannot move: ${refusal}.`);
    if (this.switching.has(s.id) || this.pendingMoves.has(s.id) || this.moveAborts.has(s.id)) throw new RpcError("SESSION_SWITCHING", "this session is already switching");
    if (req.to.kind === "environment") {
      const env = this.d.environments.get(req.to.environmentId);
      if (!env) throw new NotFoundError("environment", req.to.environmentId);
      if (env.spaceId !== s.spaceId) throw new RpcError("ENVIRONMENT_WRONG_SPACE", "that environment belongs to another space");
      if (env.id === s.environmentId) throw new RpcError("BAD_REQUEST", "this session already runs in that checkout");
      if (this.isEnvironmentBusy(env.id)) throw new RpcError("ENVIRONMENT_BUSY", "another session is working in that checkout; move once it has finished its turn");
    }
    if (!req.keepSourceChanges && this.otherTurnIn(s.environmentId, s.id)) {
      throw new RpcError("ENVIRONMENT_BUSY", "another session is working in this checkout, so its changes cannot be cleared from it");
    }
  }

  /** The adapter denies its own cards when its engine stops; the ones Realm raises itself (browser
   *  tools, `ui_ask`, elicitations) wait in the gateway, and only an answer here clears them. */
  private denyOpenCards(id: string): void {
    for (const requestId of this.d.events.findDanglingPermissions(id)) this.respondPermission(id, requestId, "deny");
  }

  /** What the engine runs beyond a turn, which stopping it stops too — named for a move. */
  private async engineWork(id: string): Promise<string[]> {
    const work: string[] = [];
    const tasks = this.background.get(id)?.size ?? 0;
    if (tasks > 0) work.push(tasks === 1 ? "a background task" : `${tasks} background tasks`);
    const shells = await this.d.backgroundShells?.().catch(() => null);
    if (shells?.has(id)) work.push("a background command");
    if ((this.crons.get(id) ?? 0) > 0 || this.wakeups.has(id)) work.push("a scheduled job");
    if (this.forkInFlight.has(id) || this.rewindTurns.has(id)) work.push("a rewind");
    if (this.d.keepEngine?.(id)) work.push("an active goal, durable run or delegation");
    return work;
  }

  /** Whether the engine is still running something its agent started in the background: a sub-agent
   *  that has not said it stopped, or a backgrounded shell command (a `run_in_background` Bash, a
   *  Monitor). A process table that could not be read counts as none, so a delegation waiting on this
   *  is never held by a read that failed. */
  async holdsBackgroundWork(id: string): Promise<boolean> {
    if ((this.background.get(id)?.size ?? 0) > 0) return true;
    const shells = await this.d.backgroundShells?.().catch(() => null);
    return shells?.has(id) ?? false;
  }

  /** Of `ids`, the sessions mid-turn or waiting on someone, with a message queued, with delegated
   *  agents whose reports it has not read, a session it started that is mid-turn or waiting on
   *  someone or whose run has not settled, or whose engine holds a background sub-agent, a
   *  backgrounded shell command or a schedule: each of those starts a turn by itself, or waits on the
   *  person. */
  async holding(ids: string[]): Promise<string[]> {
    const shells = await this.d.backgroundShells?.().catch(() => null);
    const active = (status: Session["status"] | undefined) => status === "running" || status === "waiting_permission";
    return ids.filter((id) => {
      const status = this.d.sessions.get(id)?.status;
      return active(status) || this.queuedFor(id).length > 0 || (this.d.deferred?.groups(id).length ?? 0) > 0
        || this.d.sessions.listDispatchedBy(id).some((c) => active(c.status))
        // A run whose child has gone quiet settles a moment later, and a Mac shows how it ended.
        || (this.d.liveDelegatedRuns?.(id).length ?? 0) > 0
        || (this.background.get(id)?.size ?? 0) > 0 || shells?.has(id) === true || (this.crons.get(id) ?? 0) > 0 || this.wakeups.has(id);
    });
  }

  /** The sessions `ids` started here, for a Mac that mirrors `ids` and shows them (`sessions.children`). */
  childrenFor(ids: string[]): Session[] {
    this.macLeads.adopt(ids);
    return ids.flatMap((id) => this.d.sessions.listDispatchedBy(id));
  }

  /**
   * A session that `leadId`, a hosted session, started on its computer, mirrored here under the lead
   * as a hosted session of its own: same computer, same space and checkout, and dispatched by the lead
   * the way it was there. Its engine runs there, so no agent of its kind need be registered here.
   */
  adoptHosted(leadId: string, there: Session): Session {
    const lead = this.get(leadId);
    const session = this.d.sessions.create({ spaceId: lead.spaceId, projectId: lead.projectId, agentKind: there.agentKind, model: there.model, effort: there.effort,
      permissionMode: there.permissionMode, environmentId: lead.environmentId, title: there.title, dispatchedBy: { kind: there.dispatchedBy!.kind, sessionId: leadId }, host: lead.host });
    this.d.items.create({ spaceId: lead.spaceId, kind: "session", title: session.title, refId: session.id });
    this.d.rpc.broadcast("items.changed", { spaceId: lead.spaceId });
    return session;
  }

  /** Whether a session other than `exceptId` is mid-turn in that checkout. */
  private otherTurnIn(environmentId: string, exceptId: string): boolean {
    return this.d.sessions.listAll().some((o) => o.id !== exceptId && o.environmentId === environmentId && (o.status === "running" || o.status === "waiting_permission"));
  }

  /** Run a move now. Held as a switch, so a message sent meanwhile waits for it, and the queue the
   *  turn left behind drains once it is over, wherever the session ended up — unless the person
   *  stopped that turn, which parks the queue as it does without a move. */
  private async moveNow(id: string, plan: Omit<MovePlan, "signal">, abort: AbortController, interrupted = false): Promise<void> {
    const moves = this.d.moves;
    this.moveAborts.set(id, abort);
    this.movesUnderWay.set(id, { moveId: plan.moveId, to: plan.to, step: null });
    try {
      if (!moves) throw new RpcError("SESSION_MOVE_REFUSED", "This session cannot move: this build cannot move sessions.");
      this.denyOpenCards(id);
      await this.whileSwitching(id, (async () => {
        const accounts = this.d.accounts;
        const handoffNotes = this.d.handoffNotes;
        const checkpoints = this.d.checkpoints;
        await runMove({
          db: this.d.db, sessions: this.d.sessions, events: this.d.events, settings: this.d.settings, git: moves.git,
          environment: (envId) => this.d.environments.get(envId),
          othersWorkingIn: (envId, sid) => this.otherTurnIn(envId, sid),
          capture: async (c) => {
            const cp = await checkpoints?.capture({ environmentId: c.environmentId, sessionId: c.sessionId, kind: "manual", label: c.label });
            const state = cp ? checkpoints!.stateOf(cp.id) : null;
            return state ? { state } : null;
          },
          createWorktree: (w) => moves.createWorktree(w),
          discardWorktree: (env, sourcePath) => moves.discardWorktree(env, sourcePath),
          ...(accounts?.rehome ? { rehome: accounts.rehome.bind(accounts) } : {}),
          ...(handoffNotes ? { handoffNotes } : {}),
          stop: (sid) => this.reap(sid),
          engineWork: (sid) => this.engineWork(sid),
          boot: (sid, env) => this.bootAt(sid, env),
          emit: (sid, ev) => {
            if (ev.type === "moving") {
              this.movesUnderWay.set(sid, { moveId: ev.payload.moveId, to: plan.to, step: ev.payload.step });
              this.broadcastQueue(sid);
            }
            this.onEvent(sid, ev);
          },
          broadcastStatus: (sid, status) => this.d.rpc.broadcast("session.status", { sessionId: sid, status }),
          closeTerminal: (sid) => {
            const itemId = this.d.sessions.get(sid)?.terminalItemId;
            const term = itemId ? this.d.items.get(itemId) : null;
            if (term) this.closeTerminalItem(term.refId);
            return term !== null;
          },
          ...(this.d.userHome ? { home: this.d.userHome } : {}),
        }, this.get(id), { ...plan, signal: abort.signal });
      })());
    } finally {
      this.moveAborts.delete(id);
      this.movesUnderWay.delete(id);
      this.broadcastQueue(id);
      if (!interrupted) this.wakeScheduler(id);
    }
  }

  /** The conversation resumed after a Claude move, so the notes carried in case it did not are put
   *  back to the hand-off context they replaced, and the copies of the record the move set aside go. */
  private dropMoveFallback(id: string): void {
    const fallback = this.d.settings.get(moveFallbackKey(id)) as MoveFallback | null;
    if (!fallback) return;
    this.d.settings.set(handoffContextKey(id), fallback.before ?? null);
    this.d.settings.set(moveFallbackKey(id), null);
    for (const path of fallback.setAside) void rm(path, { recursive: true, force: true }).catch(() => {});
  }

  /**
   * Start the engine at a move's target and wait for its `init`, sending nothing: the moment a resume
   * is accepted or refused. The row still names the source — it moves only when the move commits —
   * so the start is told where it is.
   */
  private async bootAt(id: string, env: Environment): Promise<SessionEventPayload<"init">> {
    await this.d.ports.ensureBlock(env.id);
    let timer: NodeJS.Timeout | undefined;
    const init = new Promise<SessionEventPayload<"init">>((resolve, reject) => {
      this.bootWaiters.set(id, { resolve, reject });
      timer = setTimeout(() => reject(new Error(`the agent did not start within ${Math.round(this.moveBootTimeoutMs / 1000)} s`)), this.moveBootTimeoutMs);
    });
    try {
      this.ensureLive(id, env);
      return await init;
    } finally {
      clearTimeout(timer);
      this.bootWaiters.delete(id);
    }
  }

  /**
   * The session's terminal side panel (W4), created on FIRST call and never before — a session whose
   * panel is never opened must never spawn a pty. Idempotent afterwards: the same trio comes back.
   * A recorded terminal whose pty is gone (it exited, or its cwd vanished at boot) is torn down and
   * replaced, so opening the panel always lands you in a live shell at the session's cwd.
   */
  async openTerminal(id: string): Promise<{ terminalId: string; itemId: string }> {
    await this.ensurePorts(id);
    const s = this.get(id);
    const item = s.terminalItemId ? this.d.items.get(s.terminalItemId) : null;
    if (item) {
      if (this.d.terminals.has(item.refId)) return { terminalId: item.refId, itemId: item.id };
      this.closeTerminalItem(item.refId); // stale: drops the row + item, which nulls the column (ON DELETE SET NULL)
    }
    const opened = this.d.terminals.open({ spaceId: s.spaceId, cwd: s.cwd, cols: 80, rows: 24 });
    this.d.sessions.setTerminalItem(id, opened.itemId);
    return opened;
  }

  /**
   * Native terminal: hand the session to its agent's own TUI. Realm's engine for it stops first, so one
   * process holds the conversation at a time, and the TUI resumes the id Realm last resumed — the
   * next prompt from the chat, after `closeTui`, resumes that same id with whatever the TUI added.
   * Idempotent while the TUI runs; one that has exited is replaced.
   */
  async openTui(id: string, size: { cols: number; rows: number }, face?: "light" | "dark"): Promise<{ terminalId: string }> {
    const open = this.tuis.get(id);
    if (open && this.tuiOwns(id)) return { terminalId: open.terminalId };
    if (this.turnActive(id) || this.preparing.has(id)) throw new RpcError("SESSION_BUSY", "Wait for this turn to finish, or stop it, before switching to Native terminal.");
    const s = this.get(id);
    const accountEnv = this.d.accounts?.envFor(s.agentKind, s.accountId) ?? {};
    const launch = await tuiLaunch(s, { ...process.env, ...accountEnv }, face);
    await this.stop(id);
    const { terminalId } = this.d.terminals.openUnlisted({ spaceId: s.spaceId, cwd: s.cwd, ...size, command: launch.command, env: accountEnv });
    if (launch.claimedId) this.d.sessions.update({ id, providerSessionId: launch.claimedId });
    this.tuis.set(id, { terminalId, claimedId: launch.claimedId });
    return { terminalId };
  }

  /** Whether a running TUI holds the session. One the person quit (`/exit`) holds nothing, and is
   *  closed here, so the chat can take the session back without a trip through the menu. */
  private tuiOwns(id: string): boolean {
    const open = this.tuis.get(id); if (!open) return false;
    if (this.d.terminals.has(open.terminalId)) return true;
    this.closeTui(id);
    return false;
  }

  /** Back to Chat view: end the TUI. An id it claimed and never wrote a turn under goes back to none,
   *  so the next prompt starts a conversation rather than resuming one that does not exist. */
  closeTui(id: string): void {
    const open = this.tuis.get(id); if (!open) return;
    this.tuis.delete(id);
    this.closeTerminalItem(open.terminalId);
    const s = this.d.sessions.get(id);
    if (!open.claimedId || !s || s.providerSessionId !== open.claimedId) return;
    const env = { ...process.env, ...this.d.accounts?.envFor(s.agentKind, s.accountId) };
    if (!claudeTranscriptExists(open.claimedId, s.cwd, env)) this.d.sessions.update({ id, providerSessionId: null });
  }

  /** Kill the session's terminal (pty + row + hidden item), if it has one. Tolerates a half-gone trio. */
  private closeTerminalItem(terminalId: string): void {
    try { this.d.terminals.close(terminalId); }
    catch (e) { if (!(e instanceof NotFoundError)) throw e; }
  }

  /** Dispose the live handle (if any) AND the session's terminal, then remove the item and the row (events cascade). */
  async delete(id: string): Promise<void> {
    const s = this.get(id);
    // Before the stop: its `ended` must not buy a recap of a session that is going away.
    this.d.summaries?.forget(id);
    this.closeTui(id);
    await this.stop(id);
    // `stop()` already released it via the pump's `finally` if the session was live — this is a
    // deliberately redundant, idempotent call for the case it was not (never started, or already
    // stopped): a deleted session's token must never remain valid.
    this.d.gateway.release(id);
    // Same idempotence: a deleted session's pending browser prompts resolve deny, its grants die.
    this.d.browserPermissions?.release(id);
    // …and so does the computer use its mentions granted.
    this.d.computerGrants?.release(id);
    // Its views are stored rows that go with it; what was still waiting for a result goes now.
    this.d.views?.forget(id);
    // And the pictures its tool results carried.
    this.d.toolImages?.forget(id);
    // Its masked answers have nothing left to be kept out of, and its questions nobody left to answer.
    this.secrets.forget(id);
    for (const [requestId, a] of this.asked) if (a.sessionId === id) this.asked.delete(requestId);
    // And its browser-agent state (W5): as a parent, its run is cancelled; as a child, its persisted
    // record and act budget are forgotten — the restriction dies with the session.
    this.d.browserAgents?.release(id);
    // And its carried handoff context, plus any retry still on a timer.
    this.d.failover?.release(id);
    // And the memory block its starts were frozen to.
    this.d.memory.forgetSession(id);
    // Nothing left to send into; its saved rows go with the session's. No broadcast: the session's own row is going away with it.
    this.queued.delete(id);
    clearTimeout(this.queueHolds.get(id)?.timer);
    this.queueHolds.delete(id);
    this.drainOwed.delete(id);
    this.restartOwed.delete(id);
    this.turnOn.delete(id);
    this.putBack.delete(id);
    this.streamed.delete(id);
    this.deltas.discard(id);
    this.pendingMoves.delete(id);
    this.moveAborts.get(id)?.abort();
    this.movesUnderWay.delete(id);
    this.d.settings.set(movePrefaceKey(id), null);
    this.d.settings.set(moveFallbackKey(id), null);
    // …and the rewind bookkeeping. The row carrying the durable half goes below; these two are what a
    // still-draining pump could otherwise read after the session it describes has stopped existing.
    this.forkInFlight.delete(id);
    this.rewindTurns.delete(id);
    this.toolTurns.delete(id);
    this.turnStarted.delete(id);
    this.turnSeen.delete(id);
    this.measuring.delete(id);
    // The terminal belongs to the session: deleting the session must not leave its pty running.
    const term = s.terminalItemId ? this.d.items.get(s.terminalItemId) : null;
    if (term) this.closeTerminalItem(term.refId);
    const item = this.d.items.findByRefId(id);
    if (item) this.d.items.delete(item.id);
    // …and its Agents and Outputs tabs, which are views of nothing once the session is gone.
    for (const kind of ["agents", "outputs"] as const) {
      const tab = this.d.items.findTab(id, kind);
      if (tab) this.d.items.delete(tab.id);
    }
    this.d.sessions.delete(id);
    this.d.notifications?.workChanged?.(id);
    this.d.rpc.broadcast("items.changed", { spaceId: s.spaceId });
  }
  /** Delete every session in the space (used before space deletion). */
  async deleteAllInSpace(spaceId: string): Promise<void> {
    for (const s of this.d.sessions.list(spaceId)) await this.delete(s.id);
  }
  /**
   * What the daemon would tell a person: how many sessions are mid-turn, and how many are stopped
   * waiting for an answer.
   *
   * Statuses rather than handles, deliberately. `liveCount` below is larger — a session keeps its
   * adapter handle after a turn ends, until the adapter itself exits — and "3 working" has to mean
   * three turns in flight, not three warm subprocesses.
   */
  statusCounts(): { working: number; needsYou: number } {
    let working = 0, needsYou = 0;
    for (const s of this.d.sessions.listAll()) {
      if (s.status === "running") working++;
      else if (s.status === "waiting_permission") needsYou++;
    }
    return { working, needsYou };
  }
  /**
   * How many sessions hold a live adapter handle right now.
   *
   * Counts handles, not rows — an idle session that has never been started holds none. But note what
   * it is NOT: a measure of activity. A handle lives until the adapter's own event stream ends, so a
   * session whose turn finished five minutes ago still has one. `statusCounts()` above is the number
   * that means "working", and it is the one the tray, the quit dialog and the drain all read.
   */
  liveCount(): number {
    return this.live.size;
  }
  /**
   * Every live engine: whose it is, what it runs and since when, and what it is doing — what the
   * resource report matches running processes against (`resources/attribute.ts`). `lastActiveAt` is
   * the engine's last event, the clock `reapIdle` reads.
   */
  engines(): { sessionId: string; title: string; kind: AgentKind; providerSessionId: string | null; startedAt: number; lastActiveAt: number; status: Session["status"] }[] {
    const out = [];
    for (const [id, l] of this.live) {
      const row = this.d.sessions.get(id);
      if (!row) continue;
      out.push({ sessionId: id, title: row.title, kind: row.agentKind, providerSessionId: row.providerSessionId, startedAt: l.startedAt, lastActiveAt: this.lastActive.get(id) ?? l.startedAt, status: row.status });
    }
    return out;
  }
  /** Stop every live adapter handle, leaving the service up: the tray's *Stop all agents*. Rows and
   *  items stay exactly as they are, so each session resumes on its next send. */
  async stopAll(): Promise<number> {
    const ids = [...this.live.keys()];
    for (const id of ids) await this.stop(id);
    return ids.length;
  }
  /**
   * Stop every engine that has sat idle for `sessions.engineIdleMinutes` (default 30; 0 never). An
   * idle `claude` holds ~100 MB and wakes a dozen times a second for nothing, and they piled up: 15 idle
   * engines, some 14 h old, were ~1.6 GB. The row is untouched — it stays idle, with its provider session
   * id — so the next send resumes the conversation exactly as it does after a restart.
   *
   * Never mid-turn. An engine is only idle when its row is neither running nor waiting on the user,
   * nothing is queued, held or being set up for it, no question it asked is open, and nothing else is
   * counting on it (`keepEngine`: a goal, a durable run, a delegation). Returns the sessions stopped.
   */
  async reapIdle(now = Date.now()): Promise<string[]> {
    const minutes = this.idleMinutes();
    if (minutes === 0 || this.closing) return [];
    const due = [...this.live.keys()].filter((id) => now - (this.lastActive.get(id) ?? now) >= minutes * 60_000 && this.engineIdle(id));
    if (due.length === 0) return [];
    // A command the agent backgrounded runs under its engine and dies with it. Read once, and only now;
    // a table that could not be read stops nothing, since any of these may be running one.
    const shells = this.d.backgroundShells ? await this.d.backgroundShells().catch(() => null) : new Set<string>();
    if (shells === null) return [];
    const reaped: string[] = [];
    for (const id of due) {
      // Read again: the await above is a moment a message could arrive in.
      if (shells.has(id) || !this.live.has(id) || !this.engineIdle(id)) continue;
      reaped.push(id);
      await this.reap(id);
    }
    return reaped;
  }

  /** The engine idle window in force: the setting, shortened while memory is short. */
  idleMinutes(): number {
    const raw = this.d.settings.get(ENGINE_IDLE_MINUTES_KEY);
    const base = typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? raw : ENGINE_IDLE_MINUTES_DEFAULT;
    return this.d.adaptIdle?.(base) ?? base;
  }

  /** The engines that are idle now — nothing mid-turn, waiting, queued or counting on them. */
  idleEngines(): string[] {
    return [...this.live.keys()].filter((id) => this.engineIdle(id));
  }

  /** Every engine that is idle now and could be stopped without interrupting anything, and the ones
   *  that could not — what the Memory page's "Stop idle engines" counts and does. */
  async stopIdleNow(): Promise<string[]> {
    if (this.closing) return [];
    const idle = [...this.live.keys()].filter((id) => this.engineIdle(id));
    if (idle.length === 0) return [];
    const shells = this.d.backgroundShells ? await this.d.backgroundShells().catch(() => null) : new Set<string>();
    if (shells === null) return [];
    const stopped: string[] = [];
    for (const id of idle) {
      if (shells.has(id) || !this.live.has(id) || !this.engineIdle(id)) continue;
      stopped.push(id);
      await this.reap(id);
    }
    return stopped;
  }

  private engineIdle(id: string): boolean {
    return !this.compactingIdle.has(id) && this.quiet(id) && !(this.d.keepEngine?.(id) ?? false);
  }

  /** Nothing is going on in the session, whoever may still be counting on its engine. */
  private quiet(id: string): boolean {
    const row = this.d.sessions.get(id);
    if (!row || this.turnActive(id) || this.preparing.has(id)) return false;
    if (this.queuedFor(id).length > 0 || this.queueHolds.has(id) || this.drainOwed.has(id)) return false;
    if (this.turnStarted.has(id) || this.measuring.has(id) || this.forkInFlight.has(id) || this.rewindTurns.has(id)) return false;
    for (const a of this.asked.values()) if (a.sessionId === id) return false;
    if ((this.background.get(id)?.size ?? 0) > 0) return false;
    return (this.crons.get(id) ?? 0) === 0 && !this.wakeups.has(id);
  }

  /** A turn settled in a teammate's chat: look at it again once it has been quiet for a while. */
  private armIdleCompaction(id: string): void {
    clearTimeout(this.idleCompactTimers.get(id));
    this.idleCompactTimers.delete(id);
    if (!this.live.get(id)?.handle.compact || !this.d.teammateHome?.compactWindowFor?.(id)) return;
    const timer = setTimeout(() => { this.idleCompactTimers.delete(id); void this.compactIdle(id); }, this.d.teammateHome.idleCompactMs ?? IDLE_COMPACT_MS);
    timer.unref?.();
    this.idleCompactTimers.set(id, timer);
  }

  /**
   * Summarise a teammate's chat that is filling up while nobody is waiting on it. Left to the CLI it
   * happens when a message finds the chat full, and that message waits about a minute for it. One that
   * arrives during this cancels it (`AgentHandle.compact`). Once per settled turn: a summary that
   * failed is tried again after the next one, not in a loop.
   */
  private async compactIdle(id: string): Promise<void> {
    const handle = this.live.get(id)?.handle, use = this.contextUse.get(id);
    if (this.closing || this.draining || this.d.sessions.get(id)?.status !== "idle" || !handle?.compact || !use || use.tokens < use.window * IDLE_COMPACT_AT || !this.quiet(id)) return;
    if (!this.d.teammateHome?.compactWindowFor?.(id)) return; // archived while it waited
    this.compactingIdle.add(id);
    try {
      if (!await handle.compact()) console.log(`[sessions] ${id} was not summarised while idle: a message came first, or the agent could not`);
    } catch (e) {
      console.error(`[sessions] summarising ${id} while idle failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally { this.compactingIdle.delete(id); }
  }

  /**
   * A call to one of the engine's own schedulers (`crons`), or a turn settling (`wakeups`). A loop's
   * hold ends only with a turn the engine started itself — the wakeup firing — that schedules no other:
   * a message the person sends between two firings leaves the next one pending, and the hold with it.
   */
  private noteScheduling(id: string, ev: SessionEvent): void {
    if (ev.type === "user_message") this.realmTurn.add(id);
    else if (ev.type === "tool_call") {
      if (ev.payload.name === "CronCreate") this.crons.set(id, (this.crons.get(id) ?? 0) + 1);
      else if (ev.payload.name === "CronDelete") { const n = (this.crons.get(id) ?? 0) - 1; if (n > 0) this.crons.set(id, n); else this.crons.delete(id); }
      else if (ev.payload.name === "ScheduleWakeup") this.wakingTurn.add(id);
    } else if (ev.type === "status" && ev.payload.status === "idle") {
      const scheduled = this.wakingTurn.delete(id);
      const sent = this.realmTurn.delete(id);
      if (scheduled) this.wakeups.add(id);
      else if (!sent) this.wakeups.delete(id);
    }
  }

  /** `team_set_access` refuses every other turn: one a teammate's message, a schedule, another
   *  session, a goal or the engine itself started. */
  personStartedTurn(id: string): boolean { return this.personTurns.has(id); }

  /** Made by a Mac through its link to this computer: the Mac shows this session, and nothing it starts on its own. */
  madeThroughLink(id: string): boolean { return this.d.sessions.madeThroughLink(id); }
  markMadeThroughLink(id: string): void { this.d.sessions.markMadeThroughLink(id); }

  /** Other agents' FYIs came with the person's turn in flight, so a tool only their turn may use asks
   *  them first (`askCard`). */
  turnHasFyis(id: string): boolean { return this.personTurns.get(id)?.fyis === true; }

  /** A message is going into the session: it starts a turn when none is in flight, and joins the one
   *  that is when one is, which then stays the person's only if this message is the person's too. */
  private notePersonTurn(id: string, byPerson: boolean, withFyis = false): void {
    const status = this.d.sessions.get(id)?.status;
    const midTurn = status === "running" || status === "waiting_permission" || this.written.has(id);
    this.written.add(id);
    if (byPerson && (!midTurn || this.personTurns.has(id))) this.personTurns.set(id, { fyis: withFyis });
    else this.personTurns.delete(id);
  }

  /** Realm sent this turn without a `user_message` of its own: a retry or a handoff's re-send. */
  private noteRealmTurn(id: string): void { this.realmTurn.add(id); }

  /** The engine is gone, and everything it was holding went with it. A background agent lives in the
   *  engine's process, so it will never report its own stop: it is recorded here instead. At shutdown
   *  the next boot records it (`markStaleOnBoot`). */
  private forgetHeld(id: string): void {
    clearTimeout(this.idleCompactTimers.get(id));
    this.idleCompactTimers.delete(id);
    this.contextUse.delete(id);
    if (!this.closing) for (const toolUseId of this.background.get(id) ?? []) this.publishServerEvent(id, sessionEvent("background_task", { toolUseId, status: "stopped", outcome: "stopped" }));
    this.background.delete(id);
    this.crons.delete(id);
    this.wakeups.delete(id);
    this.wakingTurn.delete(id);
    this.realmTurn.delete(id);
    this.personTurns.delete(id);
    this.written.delete(id);
  }

  private noteBackground(id: string, toolUseId: string, status: "running" | "stopped"): void {
    const set = this.background.get(id) ?? new Set<string>();
    if (status === "running") set.add(toolUseId); else set.delete(toolUseId);
    if (set.size > 0) this.background.set(id, set); else this.background.delete(id);
  }

  private reap(id: string): Promise<void> {
    const l = this.live.get(id);
    if (!l) return Promise.resolve();
    // Out of `live` first, so nothing reaches this handle again; a send arriving now waits on
    // `reaping` and then starts a fresh engine that resumes the conversation.
    this.live.delete(id);
    this.lastActive.delete(id);
    this.forgetHeld(id);
    this.reapedHandles.add(l.handle);
    this.d.gateway.release(id);
    const done: Promise<void> = (async () => {
      try { await l.handle.dispose(); await l.pump; } catch { /* already gone */ }
    })().finally(() => { if (this.reaping.get(id) === done) this.reaping.delete(id); });
    this.reaping.set(id, done);
    return done;
  }

  /** Shutdown: dispose live handles; rows/items stay so sessions resume next boot. */
  async closeAll(): Promise<void> {
    this.closing = true;
    this.deltas.clear();
    for (const { timer } of this.queueHolds.values()) clearTimeout(timer);
    this.queueHolds.clear();
    if (this.reapTimer) { clearInterval(this.reapTimer); this.reapTimer = null; }
    this.d.failover?.close();
    for (const id of [...this.live.keys()]) { await this.stop(id); this.d.gateway.release(id); this.d.browserPermissions?.release(id); this.d.computerGrants?.release(id); }
  }
  /**
   * Boot: no adapter survives a restart. Live statuses become idle; `ended` (an adapter that exited — after `error` on a
   * crash) is resumable when we hold a providerSessionId, otherwise it stays terminal. Permissions the user never
   * answered are closed with synthetic persisted denies so clients don't render stale cards.
   */
  markStaleOnBoot(): void {
    for (const s of this.d.sessions.listAll()) {
      // Its host still has the truth, and the mirror catches up from it when the link is back.
      if (this.hosted(s)) continue;
      // Read BEFORE the synthetic denies below append rows of their own — they carry `Date.now()`,
      // and dating the run's terminator at one of them would put the crash at boot time.
      const lastRealTs = this.d.events.lastTs(s.id);
      for (const requestId of this.d.events.findDanglingPermissions(s.id)) {
        const deny = sessionEvent("permission_response", { requestId, decision: "deny" });
        this.persist(s.id, deny);
        // A synthetic deny is still an answer: the feed's permission row must stop reading "pending"
        // the same way it would for a real one.
        this.d.notifications?.handleSessionEvent(s, deny);
      }
      // The row is reset below, but the EVENT LOG is what the transcript replays, and a session that
      // died mid-turn left `running` as its last word there. Nothing would ever close that run, so the
      // next turn's settle would report a span reaching back across the crash. The synthetic idle is
      // dated at the last event the log actually has, which is the last moment there is evidence the
      // agent was working — not now, which would count the hours the app was shut down.
      if (s.status === "running" || s.status === "waiting_permission") {
        this.persist(s.id, sessionEvent("status", { status: "idle" }, lastRealTs ?? Date.now()));
      }
      // A background agent the log still has running died with the app that ran it.
      for (const toolUseId of this.d.events.openBackgroundTasks(s.id)) {
        this.persist(s.id, sessionEvent("background_task", { toolUseId, status: "stopped", outcome: "stopped" }, lastRealTs ?? Date.now()));
      }
      const resumable = s.status === "running" || s.status === "waiting_permission" || (s.status === "ended" && s.providerSessionId !== null);
      if (resumable) this.d.sessions.update({ id: s.id, status: "idle" });
    }
  }

  /** Boot, after `markStaleOnBoot`: a move the server stopped in the middle of never committed — the
   *  commit and the `moving` status leave together — so the session is still where it was, and what
   *  the move had changed elsewhere is taken back from what it kept as it went. Its `move_failed`
   *  closes the progress row its last `moving` left in the transcript. */
  async recoverMoves(): Promise<void> {
    for (const s of this.d.sessions.listAll()) {
      const kept = this.d.settings.get(moveInFlightKey(s.id)) as MoveInFlight | null;
      if (s.status !== "moving" && !kept) continue;
      const moves = this.d.moves;
      const left = kept && moves ? await undoInterruptedMove({
        git: moves.git, environment: (id) => this.d.environments.get(id), discardWorktree: (env, from) => moves.discardWorktree(env, from),
        othersWorkingIn: (envId, sid) => this.otherTurnIn(envId, sid), ...(this.d.userHome ? { home: this.d.userHome } : {}),
      }, s.id, kept) : [];
      this.d.settings.set(moveInFlightKey(s.id), null);
      if (s.status === "moving") this.d.sessions.update({ id: s.id, status: "idle" });
      const reason = "Realm stopped before the move finished";
      const last = this.d.events.lastOfType(s.id, "moving");
      const step = last?.type === "moving" && last.payload.moveId === kept?.moveId ? last.payload.step : "commit";
      const env = this.d.environments.get(s.environmentId);
      const from = env ? await placeOf(moves?.git, env).catch(() => undefined) : undefined;
      this.persist(s.id, sessionEvent("move_failed", { moveId: kept?.moveId ?? "", step, reason, ...(from ? { from } : {}),
        note: [moveFailedSentence({ step, from }), ...left].join(" ") }));
    }
  }

  /**
   * Open a document the agent created, if it created one.
   *
   * Fire-and-forget and failure-tolerant by design: this is a nicety on the transcript's own event
   * rail, and a document that cannot be opened (deleted between the call and the result, outside the
   * workspace, a path the agent invented) must never disturb the turn that produced it.
   */
  private surfaceWrittenDocument(id: string, toolName: string, input: Record<string, unknown>): void {
    if (!this.d.documents) return;
    const path = shouldSurfaceWrite(toolName, input);
    if (path === null) return;
    const s = this.d.sessions.get(id); if (!s) return;
    void this.d.documents.openPath({ spaceId: s.spaceId, environmentId: s.environmentId, path, base: s.cwd, openedBy: id })
      .catch(() => {});
  }

  /** Tear the live adapter down without touching the row — failover's handoff needs exactly this, and
   *  needs it BEFORE the row's `agentKind` moves: a handle outliving its own kind would keep pumping
   *  the old agent's events into a session that now claims to be another one. */
  async stopAgent(id: string): Promise<void> { await this.stop(id); }

  private async stop(id: string): Promise<void> {
    const l = this.live.get(id); if (!l) return;
    await l.handle.dispose();
    await l.pump; // pump ends when the adapter closes its event stream (right after `ended`)
    this.live.delete(id);
  }

  /** Append + bump last_event_seq atomically — and, for a prompt or a reply, the session's activity:
   *  those are the conversation moving, where an init, a status or a summary is Realm keeping its
   *  books and must not move the session's row. */
  private persist(id: string, ev: SessionEvent, update?: () => void): StoredSessionEvent {
    // Every persisted event comes through here, whoever raised it: what the session streamed before it goes out first.
    this.deltas.flush(id);
    if (ev.type === "status" && ev.payload.status === "running") {
      ev = { ...ev, payload: { ...ev.payload, runLabelPool: RUN_LABEL_POOL_VERSION } };
    }
    this.d.db.exec("BEGIN");
    try {
      const stored = this.d.events.append(id, ev);
      update?.();
      // A Mac's send writes its delivery id with the message it made (`HostDeliveries.once`).
      if (ev.type === "user_message") recordWithMessage(id);
      this.d.sessions.setLastEventSeq(id, stored.seq);
      if (ev.type === "user_message" || ev.type === "assistant_text") this.d.sessions.touchActivity(id, ev.ts);
      this.d.db.exec("COMMIT");
      return stored;
    } catch (e) { this.d.db.exec("ROLLBACK"); throw e; }
  }

  /**
   * Put an event Realm itself produced onto the session's rail.
   *
   * The summary service's only way in, and it goes through the SAME persist-then-broadcast the
   * agent's own events take — so a generated summary is stored, replayed on load and fanned out to
   * every open pane without a channel of its own. Silently drops when the session has been deleted
   * underneath a call that was already in flight, which is the ordinary end of a long one.
   *
   * `keepsRead`: an event that only describes the session (its recap, its hint) leaves a session that
   * was read to its last event read. The recap lands after ten quiet minutes, by which time the person
   * has usually read the reply, and without this it marked the session unread again: "Done" on the
   * phone's Home and the sidebar's dot, for nothing new.
   *
   * `update` runs in the event's own transaction.
   */
  publishServerEvent(id: string, ev: SessionEvent, o: { keepsRead?: boolean; update?: () => void } = {}): void {
    const row = this.d.sessions.get(id);
    if (!row) return;
    const wasRead = o.keepsRead === true && row.seenSeq >= row.lastEventSeq;
    const stored = this.persist(id, ev, o.update);
    // The same hook the agent's own events go through. A generated event that skipped it would be on
    // the rail for the panes and invisible to everything that LISTENS to the rail — which is how the
    // summary would have reached the transcript and never reached the notification about it.
    this.d.notifications?.handleSessionEvent(row, ev);
    this.d.rpc.broadcast("session.event", { ...stored, ephemeral: false });
    if (wasRead) this.markSeen(id, stored.seq);
  }

  /** The first message names an untitled session (and its sidebar item) — and, when that session
   *  runs in a worktree Realm opened before it had a name, its BRANCH too (W3). */
  private maybeTitleFrom(id: string, text: string): void {
    const s = this.d.sessions.get(id); if (!s || s.title !== DEFAULT_TITLE) return;
    if (this.d.events.hasType(id, "user_message")) return;
    const title = titleFromMessage(text); if (!title) return;
    this.d.sessions.update({ id, title });
    const item = this.d.items.findByRefId(id);
    if (item) { this.d.items.update({ id: item.id, title }); this.d.rpc.broadcast("items.changed", { spaceId: item.spaceId }); }
    // Fire-and-forget: git work must never delay (or fail) the message that carried the title.
    // `renameBranch` swallows its own failures and returns null when any of its conditions says no.
    void this.renameWorktreeBranch(s.environmentId, title);
    // Same fire-and-forget shape: the sidebar already has the raw-first-line title above, this just
    // swaps in a nicer one a little later, if a title generator is configured at all.
    if (this.d.titleGenerator) void this.upgradeTitle(id, title, text);
  }

  /** A title a delegation tool gave a session it created — `heuristic`, cut from `text` — upgraded to
   *  a model-written one exactly as a session's first message is: billed and gated the same (no
   *  generator, no call), and never over a title anything has moved on since. */
  suggestTitle(id: string, heuristic: string, text: string): void {
    if (this.d.titleGenerator) void this.upgradeTitle(id, heuristic, text);
  }

  /** Rename a session and its sidebar item to `title`, but only while BOTH still read `expected`. A
   *  hand rename touches the item alone, so the pair is what tells a title Realm wrote from one the
   *  person chose. Returns whether it renamed. */
  retitleIf(id: string, expected: string, title: string): boolean {
    const s = this.d.sessions.get(id); if (!s || s.title !== expected) return false;
    const item = this.d.items.findByRefId(id);
    if (item && item.title !== expected) return false;
    this.d.sessions.update({ id, title });
    if (item) { this.d.items.update({ id: item.id, title }); this.d.rpc.broadcast("items.changed", { spaceId: item.spaceId }); }
    return true;
  }

  /** Replaces the heuristic title with a short model-written summary, once the model answers —
   *  but only if nothing has moved the title on since (a second message renamed it, or the user
   *  renamed it by hand): this must never clobber a title that is no longer the one it was asked
   *  to improve on. Checked on BOTH rows: a manual rename (`items.update`, `RenameInput.tsx`) only
   *  ever touches the item's title, never the session's, so the session-row check alone would miss it. */
  private async upgradeTitle(id: string, heuristicTitle: string, text: string): Promise<void> {
    try {
      const title = await this.d.titleGenerator!(text);
      const s = this.d.sessions.get(id); if (!s || s.title !== heuristicTitle) return;
      const item = this.d.items.findByRefId(id);
      if (item && item.title !== heuristicTitle) return;
      this.d.sessions.update({ id, title });
      if (item) { this.d.items.update({ id: item.id, title }); this.d.rpc.broadcast("items.changed", { spaceId: item.spaceId }); }
    } catch { /* a nicer title is a nicety; it never fails a turn */ }
  }

  /** `realm/session` → `realm/fix-the-login-flow`, when the environment is a worktree whose branch
   *  is still the unnamed one and no remote carries it yet. Silent on every other path. */
  private async renameWorktreeBranch(environmentId: string, title: string): Promise<void> {
    try {
      const env = this.d.environments.get(environmentId);
      if (!env || env.kind !== "worktree" || !env.branch) return;
      const renamed = await this.d.worktrees.renameBranch({ path: env.path, branch: env.branch, title });
      if (!renamed) return;
      this.d.environments.setBranch(env.id, renamed);
      this.d.rpc.broadcast("environments.changed", { spaceId: env.spaceId });
    } catch { /* a branch name is a nicety; it never fails a turn */ }
  }

  /** Take the turn's checkpoint and tell clients a new one exists. Optional dependency: a server built
   *  without it (older tests, a stripped harness) simply does not checkpoint. */
  private async checkpointTurn(id: string, text: string): Promise<void> {
    const service = this.d.checkpoints; if (!service) return;
    const taken = await service.captureTurn(id, text, (line) => console.error(line));
    if (taken) this.d.rpc.broadcast("checkpoints.changed", { environmentId: taken.environmentId });
  }

  /**
   * What a settled turn did to its checkout, put on the rail as `turn_changes` for the transcript's
   * "Edited N files" card.
   *
   * After the settle and never ahead of it: git's account costs what a checkpoint does, and the turn
   * is over for the reader the moment the settle lands. A nicety like every other `void` on this
   * path — a checkout that has gone, a snapshot that fails, a daemon on its way down — writes nothing,
   * and the card falls back to what the tool calls themselves said.
   */
  private async recordTurnChanges(id: string, checkpointId: string, settledAt: number) {
    try {
      const changes = await this.d.checkpoints?.turnChanges(checkpointId);
      if (!changes || this.closing) return null;
      this.publishServerEvent(id, sessionEvent("turn_changes", {
        checkpointId, settledAt, ...changes, files: changes.files.slice(0, TURN_CHANGES_MAX_FILES),
      }));
      return changes;
    } catch (e) {
      console.error(`[sessions] could not measure the turn for ${id}: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  }

  /**
   * The pictures and movies a settled turn left on disk, put on the rail as `files_made` — which the
   * artifacts index reads, so the documents home and the Library list them (`turn-media.ts`).
   *
   * What the turn already indexed itself (a Write, an attachment) is not repeated, and a file another
   * session has indexed since this turn began is that session's: two sessions working in one folder
   * must not both claim the same render. Nor is one that another session's turn running alongside
   * reaches too, its own folder included, unless this turn's own write was the one running when it was
   * written (`keepOwnMedia`): that turn may not have settled, so nothing of it is indexed yet. A nicety
   * like `recordTurnChanges`, and fails the same way.
   */
  private async recordTurnMedia(s: Session, events: SessionEvent[], own: ReadonlySet<string>, startedAt: number, settledAt: number): Promise<MadeFile[]> {
    const id = s.id;
    try {
      const home = this.d.userHome ?? homedir();
      const spaceFolder = this.d.spaces.get(s.spaceId)?.folderPath ?? null;
      const roots = await turnSearchRoots({ cwd: s.cwd, spaceFolder, events, home });
      const found = await sweepTurnMedia(roots, { from: startedAt, to: settledAt, max: TURN_MEDIA_MAX });
      if (found.total === 0 || this.closing) return [];
      // What every other session has indexed since the turn began: a range on `artifacts_recent`, a
      // handful of rows, rather than one lookup per picture on a column with no index.
      const elsewhere = new Set(await Promise.all((this.d.db.prepare("SELECT path FROM artifacts WHERE ts >= ? AND session_id <> ?")
        .all(startedAt - MTIME_SLACK_MS, id) as { path: string }[]).map((r) => canonicalRealPath(r.path))));
      const kept = await this.keepOwnFiles(s, events, roots, startedAt, found.files);
      const media = kept.filter((file) => !elsewhere.has(file.path));
      const mine = new Set(await Promise.all([...own].map(canonicalRealPath)));
      const files = media.filter((f) => !mine.has(f.path));
      if (files.length > 0) {
        const totalFiles = found.total - (found.files.length - files.length);
        this.publishServerEvent(id, sessionEvent("files_made", { settledAt, files, totalFiles }));
      }
      return media;
    } catch (e) {
      console.error(`[sessions] could not look for the turn's media for ${id}: ${e instanceof Error ? e.message : String(e)}`);
      return [];
    }
  }

  /** The `files` this turn may call its own rather than a turn of another session's alongside it
   *  (`keepOwnMedia`). `roots` are the folders the turn reaches (`turnSearchRoots`). */
  private async keepOwnFiles(s: Session, events: SessionEvent[], roots: SweepRoot[], startedAt: number, files: MadeFile[]): Promise<MadeFile[]> {
    const home = this.d.userHome ?? homedir();
    const spaceFolder = this.d.spaces.get(s.spaceId)?.folderPath ?? null;
    const { turns: [reach] } = await turnsReach([{ cwd: s.cwd, spaceFolder, events }], home);
    return keepOwnMedia(files, roots, reach!, async () => turnsReach(await this.turnsAlongside(s.id, startedAt), home));
  }

  /** Every other session's turn that ran while this one did, from `since` (less the sweep's slack) to
   *  now: in flight, or settled since. Each carries its events from the start of the turn it was in at
   *  that moment, so a loop started before this turn began is still in its reach, and so is a turn that
   *  settled just before this one began, whose files this one's sweep finds too.
   *
   *  Which turns, and where each one's events start and end, are taken in one step before the first
   *  read: the server answers between reads, and an event logged meanwhile is after this moment. */
  private async turnsAlongside(id: string, since: number): Promise<OtherTurn[]> {
    const lastSettle = this.d.db.prepare(`SELECT MAX(seq) AS seq FROM session_events WHERE session_id = ? AND type = 'status' AND ts < ?
      AND json_extract(payload_json, '$.status') NOT IN ('running', 'waiting_permission')`);
    const alongside: { id: string; afterSeq: number; throughSeq: number; cwd: string; spaceFolder: string | null }[] = [];
    for (const o of this.d.sessions.listAll()) {
      if (o.id === id) continue;
      const live = o.status === "running" || o.status === "waiting_permission";
      if (!live && o.updatedAt < since - MTIME_SLACK_MS) continue;
      const before = lastSettle.get(o.id, since - MTIME_SLACK_MS) as { seq: number | null };
      alongside.push({ id: o.id, afterSeq: before.seq ?? 0, throughSeq: o.lastEventSeq, cwd: o.cwd, spaceFolder: this.d.spaces.get(o.spaceId)?.folderPath ?? null });
    }
    const turns: OtherTurn[] = [];
    for (const o of alongside) {
      await setImmediate();
      const events = this.d.events.listOfTypes(o.id, REACH_EVENT_TYPES, { afterSeq: o.afterSeq, throughSeq: o.throughSeq, limit: 5000 }).map((e) => e.event);
      turns.push({ cwd: o.cwd, spaceFolder: o.spaceFolder, events });
    }
    return turns;
  }

  private async recordTurnDeliverables(s: Session, checkpointId: string | null, started: { ts: number; seq: number } | undefined, settledAt: number): Promise<void> {
    try {
      const stored = started ? this.d.events.listAfter(s.id, started.seq, 5000) : [];
      const events = stored.map((e) => e.event);
      const own = stored.flatMap(({ seq, event }) =>
        artifactsFromEvent({ sessionId: s.id, spaceId: s.spaceId, seq, ts: event.ts, type: event.type, payload: event.payload }));
      const [changes, media] = await Promise.all([
        checkpointId ? this.recordTurnChanges(s.id, checkpointId, settledAt) : null,
        started ? this.recordTurnMedia(s, events, new Set(own.map((a) => a.path)), started.ts, settledAt) : [],
      ]);
      if (this.closing) return;
      const home = this.d.userHome ?? homedir();
      const spaceFolder = this.d.spaces.get(s.spaceId)?.folderPath ?? null;
      const from = started?.ts ?? settledAt;
      const deliverables = await turnDeliverables({
        cwd: s.cwd, spaceFolder, home, events, changes, media, from, to: settledAt,
        keep: async (files) => this.keepOwnFiles(s, events, await turnSearchRoots({ cwd: s.cwd, spaceFolder, events, home }), from, files),
      });
      const hasProvisionalOutput = media.length > 0 || own.some((a) => a.kind === "output");
      if ((deliverables.files.length > 0 || hasProvisionalOutput) && !this.closing) {
        this.publishServerEvent(s.id, sessionEvent("turn_deliverables", {
          settledAt, startedAfterSeq: started?.seq ?? null, ...deliverables,
        }), { keepsRead: true });
      }
    } catch (e) {
      console.error(`[sessions] could not record turn deliverables for ${s.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /**
   * The turn-media sweep, run once over the last `days` of history: what `recordTurnMedia` would have
   * written for each tool turn that settled before this build existed, so a deck made last week is in
   * the documents home and the Library without making it again.
   *
   * Once per home, behind a settings key, and only after it finishes — a run cut short by a quit runs
   * again, and skips every turn that already has its `files_made`. Each turn's window is rebuilt from
   * the session's own `status` events, and its event is written with the settle's `ts`, so the Library
   * orders it with the turn that made it. Written quietly (`setLastEventSeqQuietly`) and broadcast to
   * nobody: an event about last week must not move a session to the top of the list or give it a dot.
   * Oldest turn first across every session, so of two sessions whose windows both saw a file, the one
   * that was working first claims it.
   */
  async backfillTurnMedia({ days = MEDIA_BACKFILL_DAYS, now = Date.now() }: { days?: number; now?: number } = {}): Promise<number> {
    if (this.d.settings.get(MEDIA_BACKFILL_KEY) != null) return 0;
    const since = now - days * 86_400_000;
    const turns: { sessionId: string; start: { ts: number; seq: number }; settledAt: number; events: StoredSessionEvent[] }[] = [];
    for (const s of this.d.sessions.listAll()) {
      if (s.updatedAt < since) continue;
      const before = this.d.db.prepare("SELECT MAX(seq) AS seq FROM session_events WHERE session_id = ? AND ts < ?").get(s.id, since) as { seq: number | null };
      const log: StoredSessionEvent[] = [];
      for (let after = before.seq ?? 0; ;) {
        const page = this.d.events.listAfter(s.id, after, 5000);
        log.push(...page);
        if (page.length < 5000) break;
        after = page.at(-1)!.seq;
      }
      const recorded = new Set(log.flatMap((e) => (e.event.type === "files_made" ? [e.event.payload.settledAt] : [])));
      let live = false;
      let open: { start: { ts: number; seq: number }; from: number; tools: boolean } | null = null;
      for (let i = 0; i < log.length; i++) {
        const { event } = log[i]!;
        if (event.type === "tool_call" && open) open.tools = true;
        if (event.type !== "status") continue;
        const isLive = event.payload.status === "running" || event.payload.status === "waiting_permission";
        if (isLive && !live) open = { start: { ts: event.ts, seq: log[i - 1]?.seq ?? before.seq ?? 0 }, from: i, tools: false };
        if (!isLive && live && open) {
          if (open.tools && !recorded.has(event.ts)) {
            turns.push({ sessionId: s.id, start: open.start, settledAt: event.ts, events: log.slice(open.from, i) });
          }
          open = null;
        }
        live = isLive;
      }
    }
    turns.sort((a, b) => a.settledAt - b.settledAt);
    const claimed = new Set<string>();
    let written = 0;
    for (const turn of turns) {
      if (this.closing) return written;
      const s = this.d.sessions.get(turn.sessionId);
      if (!s) continue;
      try {
        const home = this.d.userHome ?? homedir();
        const events = turn.events.map((e) => e.event);
        const spaceFolder = this.d.spaces.get(s.spaceId)?.folderPath ?? null;
        const roots = await turnSearchRoots({ cwd: s.cwd, spaceFolder, events, home });
        const found = await sweepTurnMedia(roots, { from: turn.start.ts, to: turn.settledAt, max: TURN_MEDIA_MAX });
        if (found.total === 0) continue;
        const alongside = () => turns.flatMap((t) => {
          const o = t.sessionId !== s.id && t.start.ts <= turn.settledAt && t.settledAt >= turn.start.ts - MTIME_SLACK_MS ? this.d.sessions.get(t.sessionId) : null;
          return o ? [{ cwd: o.cwd, spaceFolder: this.d.spaces.get(o.spaceId)?.folderPath ?? null, events: t.events.map((e) => e.event) }] : [];
        });
        const { turns: [reach] } = await turnsReach([{ cwd: s.cwd, spaceFolder, events }], home);
        const kept = await keepOwnMedia(found.files, roots, reach!, () => turnsReach(alongside(), home));
        const own = new Set(await Promise.all(turn.events.flatMap((e) =>
          artifactsFromEvent({ sessionId: s.id, spaceId: s.spaceId, seq: e.seq, ts: e.event.ts, type: e.event.type, payload: e.event.payload }).map((a) => canonicalRealPath(a.path)))));
        const elsewhere = new Set(await Promise.all((this.d.db.prepare("SELECT path FROM artifacts WHERE ts >= ? AND ts <= ? AND session_id <> ?")
          .all(turn.start.ts - MTIME_SLACK_MS, turn.settledAt + MTIME_SLACK_MS, s.id) as { path: string }[]).map((r) => canonicalRealPath(r.path))));
        const files = kept.filter((f) => !own.has(f.path) && !elsewhere.has(f.path) && !claimed.has(f.path));
        if (files.length === 0) continue;
        for (const f of files) claimed.add(f.path);
        const ev = sessionEvent("files_made", { settledAt: turn.settledAt, files, totalFiles: found.total - (found.files.length - files.length) }, turn.settledAt);
        this.d.db.exec("BEGIN");
        try {
          const stored = this.d.events.append(s.id, ev);
          this.d.sessions.setLastEventSeqQuietly(s.id, stored.seq);
          this.d.db.exec("COMMIT");
        } catch (e) { this.d.db.exec("ROLLBACK"); throw e; }
        written++;
      } catch (e) {
        console.error(`[sessions] media catch-up skipped a turn of ${s.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    this.d.settings.set(MEDIA_BACKFILL_KEY, { doneAt: now, days, turns: turns.length, written });
    return written;
  }

  /**
   * What durable context this session's agent loads (memory.sources). The Codex report comes from THIS
   * session's own persisted `init` event and nowhere else — the store query is keyed by the session id,
   * which is what keeps one session's `instructionSources` from ever dressing up another's pane.
   */
  memorySources(id: string): MemorySources {
    const s = this.get(id);
    const skillsInjected = this.d.skills.wouldInject(s.spaceId, s.agentKind);
    let reported: string[] | null = null;
    if (s.agentKind === "codex") {
      const ev = this.d.events.lastOfType(id, "init");
      reported = ev?.type === "init" ? ev.payload.instructionSources ?? null : null;
    }
    return this.d.memory.sourcesFor({ kind: s.agentKind, spaceId: s.spaceId, cwd: s.cwd, skillsInjected, reported });
  }

  /** Whether a session in this environment is mid-turn — what stops a restore rewriting a working tree
   *  under a running tool call. A handle alone is not that: a session keeps its adapter between turns,
   *  and one idle there is writing nothing. */
  isEnvironmentBusy(environmentId: string): boolean {
    if (this.designLocks.has(environmentId)) return true;
    for (const id of this.live.keys()) {
      const s = this.d.sessions.get(id);
      if (s?.environmentId === environmentId && (s.status === "running" || s.status === "waiting_permission")) return true;
    }
    return false;
  }

  /** Allocate the session's environment a port block if it has none yet (W2). Async, and therefore
   *  hoisted out of the sync `ensureLive`/`openTerminal` bodies into their callers. */
  private async ensurePorts(id: string): Promise<void> {
    const s = this.d.sessions.get(id); if (!s) return;
    await this.d.ports.ensureBlock(s.environmentId);
  }

  /** The Seatbelt wrapper this session's agent CLI is spawned through, or `undefined` when its space
   *  has no sandbox (see `sandboxWrapFor`).
   *
   *  `extraWritableRoots: [s.cwd]` because the session's own checkout must be writable even when it is
   *  not one of the space's registered environments — a session pointed at a folder Realm has not
   *  catalogued would otherwise be confined out of the very directory it was opened on. The folder
   *  its engine keeps memory in is writable for the same reason. */
  private wrapFor(s: Session, memoryDir: string | null = null): SpawnWrap | undefined {
    return sandboxWrapFor(this.d.sandbox, { spaceId: s.spaceId, extraWritableRoots: memoryDir ? [s.cwd, memoryDir] : [s.cwd] });
  }

  /** Start the session's engine before anything is sent to it, so its first message does not wait on
   *  a cold start. The quick chat's spare is the caller (`QuickChatEngines`). */
  async warm(id: string): Promise<void> {
    if (this.hosted(this.get(id))) { await this.d.hostRouter!.ready(id); return; }
    await this.ensurePorts(id);
    this.ensureLive(id);
  }

  private hosted(s: Session): boolean {
    return this.d.hostRouter !== undefined && s.host !== LOCAL_HOST;
  }

  /** `at` starts it somewhere other than the row's environment — a move's boot, before the row moves.
   *  `sending` is the message this start is for, which is the session's first prompt when it has none
   *  stored yet. */
  private ensureLive(id: string, at?: Environment, sending?: string): AgentHandle {
    const existing = this.live.get(id); if (existing) return existing.handle;
    // The load-bearing refusal of a drain (Plan 26 Phase 8). A handle that is ALREADY running is
    // fine: the child has exec'd, and the inode survives `install-local.mjs` deleting the bundle
    // under it. Starting a cold one is not — it would exec a path that no longer exists.
    if (this.draining) throw new RpcError("DAEMON_DRAINING", "Realm is finishing an update — this session will start again in a moment");
    // `closeAll` stops the sessions that were live when it began. A message already on its way — a
    // task an agent_start is handing its goal to — must not start an engine after that, or the engine
    // outlives the app and its pump writes to a closed database.
    if (this.closing) throw new RpcError("DAEMON_CLOSING", "Realm is shutting down");
    if (this.tuiOwns(id)) throw new RpcError("SESSION_IN_TERMINAL", "This session is open in Native terminal. Switch it to Chat view or Terminal view to send from Realm.");
    const row = this.get(id);
    const s = at ? { ...row, environmentId: at.id, cwd: at.path } : row;
    const adapter = this.d.adapters[s.agentKind];
    if (!adapter) throw new RpcError("AGENT_UNAVAILABLE", `${s.agentKind} is not registered`);
    // Realm keeps this space's memory in the user's repo: Claude's own auto-memory goes to the space's
    // folder of it, and Codex's own memories are off for the thread, so no engine keeps a second store.
    const memoryDir = this.d.agentMemory?.dirFor(s.spaceId) ?? null;
    // The space's Seatbelt policy, resolved before anything else is allocated so a refusal costs
    // nothing to unwind. `undefined` for a space on `off`, which is what this release ships: no
    // wrapper is installed at all, and every adapter below spawns exactly the argv it always did.
    // See `TerminalService.wrapFor` for the same reasoning at the other spawn site.
    const wrap = this.wrapFor(s, memoryDir);
    // Codex, and only Codex, refuses rather than running unconfined. `CodexAdapter.start` throws on
    // a `wrap` it cannot honour, and this is the same refusal one step earlier — before a gateway
    // token has been minted for a session that will not exist, and as an `RpcError` whose code the
    // renderer can branch on. Both exist on purpose: this one is the refusal a user meets, and the
    // adapter's is the one that holds for any OTHER caller that ever starts a Codex session.
    if (wrap && s.agentKind === "codex") throw new RpcError("SANDBOX_AGENT_UNSUPPORTED", CODEX_SANDBOX_REFUSAL);
    // The environment's port block, read back off the row that ensurePorts just settled: an agent
    // told to `pnpm dev` in a worktree starts on that worktree's ports, not on the space's.
    const env = this.d.environments.get(s.environmentId);
    // Realm's skills library, staged for this space and handed over per-invocation (W1). Null for an
    // agent that has no route for it and for a space with nothing enabled — and null must stay null
    // rather than becoming an empty root, because on Claude the option's presence is also what isolates
    // the session from the user's own settings. An agent_run child with a `skills` constraint (Plan 13
    // W1) stages the narrowed subset under its own session-keyed stage instead of the space's shared
    // one, so other live sessions' symlinked trees are never rebuilt out from under them.
    const only = this.d.browserAgents?.skillsFilter?.(id) ?? null;
    const skills = (only
      ? this.d.skills.injectionFor(s.spaceId, s.agentKind, { only, stageId: id })
      : this.d.skills.injectionFor(s.spaceId, s.agentKind)) ?? undefined;
    // The session's durable context (W3): THIS space's Realm memory document, plus — when the skills
    // injection above is active on a Claude session — the CLAUDE.md content that `settingSources: []`
    // would otherwise silently drop. `skills !== undefined` is the same fact the adapter keys the
    // isolation on, so the re-injection can never disagree with it.
    // Frozen per session (`contextForSession`): a restart gets the bytes the first start did.
    // The stored first prompt before this message: a start after a server restart ranks the indexes
    // as the first start did, so the frozen bytes come out the same.
    const first = this.d.events.listOfTypes(id, ["user_message"], { afterSeq: 0, limit: 1 })[0]?.event;
    const firstPrompt = first?.type === "user_message" ? first.payload.text : sending;
    const query = indexQuery(firstPrompt, s.title === DEFAULT_TITLE ? null : s.title);
    const contextOptions = { spaceId: s.spaceId, kind: s.agentKind, cwd: s.cwd, skillsInjected: skills !== undefined, query };
    const baseContext = this.d.memory.contextForSession(id, contextOptions);
    // The index lines ranked for this session, which Claude's first prompt carries so that its system
    // prompt is the same for every session in the space.
    const promptContext = this.d.memory.promptContextForSession(id, contextOptions);
    // A delegated browser-agent child (W5) additionally carries its browsing-policy preamble —
    // appended AFTER the space's memory so the policy is the last (most binding) thing the agent
    // reads. Undefined for every ordinary session, leaving `systemContext` byte-identical to before.
    const agentContext = this.d.browserAgents?.extraSystemContext(id);
    // A session that was handed over mid-turn carries the previous agent's conversation as written
    // text. LAST, so it is the most recent thing the incoming agent reads — and re-injected on every
    // start rather than sent once, because the adapter it is briefing can be restarted at any time.
    const handoffContext = this.d.failover?.extraSystemContext(id);
    // A teammate's chat: who it is, its team as it is now, and how it works. Beside the capabilities
    // rather than in place of them, because a teammate works with every tool a session has.
    const teammateContext = this.d.teammateHome?.contextFor(id);
    const compactWindow = this.d.teammateHome?.compactWindowFor?.(id);
    // A delegated child's goal is in its first message only, which a compaction replaces with a summary.
    const goalAfterCompaction = this.d.browserAgents?.afterCompaction?.(id);
    // What Realm's own tools are for, named while the agent is still planning rather than left to be
    // discovered in a tool list it may never read (capabilities.ts). FIRST in the join: it is the most
    // general thing in the prompt, and the user's memory documents must be able to overrule it.
    //
    // Skipped for a session that already carries `agentContext` — a delegated child, a reviewer, an
    // unattended worker. Each of those was spawned with a brief written for one job, and generic advice
    // about spawning MORE agents beside a brief that just told it how deep it may go is noise at best.
    // Every agent with a context channel gets it in `systemContext`, in this one order: Claude in its
    // system prompt, Codex in its developer instructions, and the ACP agents at the top of the first
    // prompt each agent process is sent (`firstPrompt`) — a route every one of them reads, where an MCP
    // server's `instructions` reach the model only if the client chooses to pass them on. Only an agent
    // with no channel at all is told through the gateway's own `initialize` answer instead. Never both,
    // so no agent reads it twice.
    const preamble = agentContext ? DELIVERABLE_GUIDANCE : capabilitiesContext(this.d.gateway.realmProvidersFor(id, s.spaceId));
    const noChannel = AGENT_MEMORY_CHANNEL[s.agentKind] === "none";
    const capabilities = noChannel ? undefined : preamble;
    // The ONLY MCP config any agent ever receives (W3): one `realm` gateway entry, minted fresh per
    // session start by `gateway.register`. Third-party server endpoints, API keys and OAuth tokens never
    // leave realm-server — an agent reaches them only by proxy, through the Bearer token below, which
    // `onLog` (like every other log line here) never sees.
    const mcpServers = [this.d.gateway.register(id, s.spaceId, noChannel ? preamble : undefined)];
    const joined = [capabilities, baseContext, teammateContext, agentContext, handoffContext].filter((p): p is string => Boolean(p)).join("\n\n");
    const systemContext = joined.length > 0 ? joined : undefined;
    // The fork a checkpoint restore armed, if one is still waiting. Read off the ROW and not from
    // memory: a restore is refused while any handle in the checkout is live, so the arm is by
    // construction consumed by a later start — often a later PROCESS — and an in-memory one would be
    // dropped by the first restart between the two.
    //
    // Dropped rather than carried when the session holds no provider session id: there is no
    // conversation to truncate, and `resumeSessionAt` without `resume` means nothing.
    const fork = s.providerSessionId ? decodeArmedRewind(this.d.sessions.rewindFork(id)) : null;
    // The two extra options travel structurally — only `ClaudeAdapter` reads them, and only Claude has
    // anywhere to put them (see ClaudeResumeFork). Built as a variable rather than inline so the extra
    // pair is declared where it is passed instead of being an unchecked cast at the call.
    const handsBackPlan = this.d.handsBackPlan;
    const startOptions: import("@realm/adapters").StartOptions & { resumeAt?: string | null; resumeDropsTurn?: string | null } = {
      cwd: s.cwd, model: s.model, effort: s.effort, permissionMode: s.permissionMode, fastMode: s.fastMode, mcpServers, resume: s.providerSessionId,
      skills,
      systemContext,
      ...(promptContext ? { firstPromptContext: promptContext } : {}),
      ...(memoryDir ? { memoryDirectory: memoryDir } : {}),
      // A teammate's home chat is compacted well short of a 1M window; its task sessions are not.
      ...(compactWindow ? { autoCompactWindow: compactWindow } : {}),
      ...(handsBackPlan ? { handsBackPlan: () => handsBackPlan(id) } : {}),
      ...(compactWindow || goalAfterCompaction ? {
        afterCompaction: () => [compactWindow ? this.d.teammateHome?.afterCompaction?.(id) : undefined, goalAfterCompaction].filter(Boolean).join("\n\n") || undefined,
      } : {}),
      // The port block, plus `REALM_SANDBOX*` — a statement of the posture this process was started
      // under, for a log line or a bug report to read. Nothing reads them back. Then
      // `REALM_AGENT_SHELL`, which keeps a dev Realm the agent starts off the screen
      // (apps/desktop/src/main/quiet-windows.ts), and the folder of the account the session runs on,
      // which is what the CLI signs in with.
      env: { ...(env ? portEnv(env) : {}), ...this.d.sandbox?.env(s.spaceId), REALM_AGENT_SHELL: "1", ...this.d.accounts?.envFor(s.agentKind, s.accountId) },
      ...(wrap ? { wrap } : {}),
      ...(fork ? { resumeAt: fork.at, resumeDropsTurn: fork.dropsTurn } : {}),
      onLog: (line) => console.error(`[session ${id.slice(-6)}] ${line}`),
      ...(this.d.toolImages ? { saveToolImage: this.d.toolImages.saver(id) } : {}),
    };
    let handle: AgentHandle;
    try {
      handle = adapter.start(startOptions);
    } catch (e) {
      // `gateway.register` above already minted a token for this session before `adapter.start` had any
      // chance to fail — a throw here must not leave that token valid with no live session behind it
      // (it would otherwise sit there until the NEXT `ensureLive` call re-registers and revokes it,
      // which may be a while for a session nobody retries right away).
      this.d.gateway.release(id);
      throw e;
    }
    if (fork) {
      // Disarmed the moment the process carrying it exists, and not before. The boot is where the
      // truncation happens, so there is nothing left for a later start to do — while leaving the row
      // armed would re-fork a chain that has since moved on. A `start` that THREW keeps the arm, which
      // is why this sits after the try: nothing was asked of the provider in that case.
      this.d.sessions.setRewindFork(id, null);
      this.forkInFlight.set(id, fork);
    }
    const pump = (async () => {
      try {
        for await (const ev of handle.events) {
          if (this.reapedHandles.has(handle)) continue;
          this.lastActive.set(id, Date.now());
          if (ev.type === "permission_request" && this.allowInFullAccess(id, handle, ev.payload)) continue;
          if (ev.type === "permission_response" && this.allowedInFullAccess.delete(ev.payload.requestId)) continue;
          this.onEvent(id, ev);
        }
      }
      catch (e) { console.error(`[sessions] pump failed for ${id}: ${e instanceof Error ? e.message : String(e)}`); }
      finally {
        if (this.live.get(id)?.handle === handle) {
          this.live.delete(id);
          this.forgetHeld(id);
          if (!this.closing) void this.finishDesign(id);
          this.d.gateway.release(id);
          if (this.deferredTurns.has(id) && !this.closing) this.onEvent(id, sessionEvent("status", { status: "error" }));
        }
      }
    })();
    this.live.set(id, { handle, pump, skillsInjected: skills !== undefined, startedAt: Date.now() });
    this.lastActive.set(id, Date.now());
    return handle;
  }

  /**
   * The conversation half of a checkpoint restore, called by `CheckpointService` once the WORKSPACE is
   * already back (`CheckpointDeps.rewindSession`).
   *
   * Two writes, and they are one fact: Realm's transcript loses everything after the checkpoint, and
   * the session's next adapter start is armed to resume the provider conversation at the same point.
   * Neither happens without the other — a transcript truncated alone hides turns the model would still
   * be carrying, which is the lie `AGENT_CONVERSATION_REWIND` exists to refuse.
   *
   * Refuses while the session holds a live handle, and that refusal is not redundant with
   * `CheckpointService`'s environment-busy check: that one guards the checkout, this one guards the
   * arm. The fork is honoured at BOOT, so a live handle would mean a truncated transcript above a
   * conversation nothing is ever going to truncate.
   */
  rewindConversation(input: { sessionId: string; throughSeq: number; fork: string }): boolean {
    if (!this.d.sessions.get(input.sessionId)) return false;
    if (this.live.has(input.sessionId)) return false;
    this.d.events.truncate(input.sessionId, input.throughSeq);
    this.d.sessions.setRewindFork(input.sessionId, input.fork);
    return true;
  }

  /**
   * A turn settled: hand the checkpoint service the provider's chain position, and retire the fork that
   * survived to get here.
   *
   * The cursor is read off the HANDLE, because it is the only thing that ever saw the chain — Realm's
   * own transcript records what was said, not the uuids the provider filed it under. Adapters that have
   * no chain to report simply have no `chainCursor`, and this then records nothing rather than a
   * fabricated position: the structural check is the honest form of "this agent cannot be rewound", the
   * same fact `AGENT_CONVERSATION_REWIND` states statically.
   *
   * Reaching this at all means a forked boot produced a complete turn, so the fork is retired here:
   * the refusal arrives instead of a settle, never after one.
   */
  private noteTurnCursor(id: string, before: Session): void {
    this.forkInFlight.delete(id);
    this.rewindTurns.delete(id);
    if (!this.d.checkpoints) return;
    const handle = this.live.get(id)?.handle as (AgentHandle & { chainCursor?: () => { promptUuid: string | null; endUuid: string | null } }) | undefined;
    const chain = handle?.chainCursor?.();
    if (!chain) return;
    this.d.checkpoints.noteTurnCursor(id, { providerSessionId: before.providerSessionId, ...chain });
  }

  /**
   * The provider refused the fork — the one documented failure of a truncating resume.
   *
   * The refusal is deterministic: the CLI validated that everything past the fork point belonged to the
   * declared turn, found something that did not, and will find it again every time. So this recovers
   * and never retries:
   *
   *  1. the checkpoint's cursor is forgotten, so `rewindsConversation` stops promising a rewind that
   *     this checkpoint can no longer deliver and nothing can arm the same request twice;
   *  2. the refusal is written onto the session verbatim — the CLI's own diagnostic names what it found
   *     in the discarded range, and Realm has nothing better to say than that;
   *  3. the handle booted with the refused fork is torn down and the turn re-sent plainly, because the
   *     refusal happened at fork time and the user's message never reached the model at all.
   *
   * `false` when this was not a fork refusal, which is how the caller knows to let the error travel its
   * ordinary road (failover included).
   */
  private handleRewindRefusal(id: string, message: string): boolean {
    const fork = this.forkInFlight.get(id);
    if (!fork || !isRewindRefusal(message)) return false;
    this.forkInFlight.delete(id);
    const held = this.rewindTurns.get(id);
    this.rewindTurns.delete(id);
    this.d.checkpoints?.forgetProviderCursor(fork.checkpointId);
    this.d.sessions.recordRewindRefusal(id, message);
    console.error(`[sessions] rewind refused for ${id}; resuming plainly: ${message}`);
    // Off the pump: `stop` waits on the very loop this is being called from, so awaiting it here would
    // be waiting on ourselves. The dispose is not optional — the CLI refused at boot, so the process
    // this handle wraps has no usable conversation to send into.
    void (async () => {
      await this.stop(id).catch(() => {});
      if (held && !this.closing) await this.resendTurn(id, held).catch(() => {});
    })();
    return true;
  }

  /**
   * Remember what the harness just said about fast mode, so the next session on any model it answered
   * for can offer the switch before its first message (`MODEL_FAST_SUPPORT_KEY`).
   *
   * Two sources, the broad one first: the harness's answer for every model it listed
   * (`fastModeModels`, keyed by the id a session would pin), then this session's own answer, filed under
   * the model the session ASKED for — not the id the harness resolved it to, because a prompter that
   * has not started a session knows only what it is going to ask for. Written only when an answer
   * changed, so a session's every restated handshake costs a read and no write.
   */
  private noteFastSupport(s: Session, init: SessionEventPayload<"init">): void {
    const answers: Record<string, boolean> = {};
    for (const [model, can] of Object.entries(init.fastModeModels ?? {})) answers[fastSupportKey(s.agentKind, model || null)] = can;
    if (init.supportsFastMode !== undefined) answers[fastSupportKey(s.agentKind, s.model)] = init.supportsFastMode;
    const held = readFastSupport(this.d.settings.get(MODEL_FAST_SUPPORT_KEY));
    if (!Object.entries(answers).every(([key, can]) => held[key] === can)) this.d.settings.set(MODEL_FAST_SUPPORT_KEY, { ...held, ...answers });
    // The levels each model takes, filed the same way and for the same reader: a session that has not
    // started, whose effort control should offer what its model accepts (`MODEL_EFFORTS_KEY`).
    const levels = Object.fromEntries(Object.entries(init.effortModels ?? {}).map(([model, l]) => [fastSupportKey(s.agentKind, model || null), l]));
    if (Object.keys(levels).length === 0) return;
    const kept = readEffortSupport(this.d.settings.get(MODEL_EFFORTS_KEY));
    if (Object.entries(levels).every(([key, l]) => kept[key]?.join() === l.join())) return;
    this.d.settings.set(MODEL_EFFORTS_KEY, { ...kept, ...levels });
  }

  /** What an un-pinned session's harness ran is its CLI's default (`MODEL_DEFAULTS_KEY`): the next
   *  session's picker ticks it before that session's own handshake. Written only when it changed. */
  private noteDefaultModel(s: Session, model: string): void {
    if (!model) return;
    const key = defaultModelKey(s.agentKind, s.accountId);
    const held = readModelDefaults(this.d.settings.get(MODEL_DEFAULTS_KEY));
    if (held[key] !== model) this.d.settings.set(MODEL_DEFAULTS_KEY, { ...held, [key]: model });
  }

  /**
   * Say so when the agent under the transcript cannot read it.
   *
   * A resume that silently starts a fresh thread under an old conversation is the one lie this whole
   * area exists to remove: everything above stays on screen, looking for all the world like context
   * the agent has, and the agent has none of it.
   *
   * The predicate is narrow on purpose. The row must ALREADY have held a provider session id — that
   * is what makes "we asked to continue" true — and the adapter must have reported that the ask did
   * not succeed. A first boot has nothing to continue; an adapter that reports nothing is not made to
   * confess something Realm cannot see.
   *
   * Failover needs no special case: it clears the token BEFORE the restart, so there is no id to have
   * been refused and `handoff` is the only seam that speaks there.
   */
  private noteContextReset(before: Session, init: SessionEventPayload<"init">): void {
    if (before.providerSessionId === null) return;
    // A move's boot: a refused resume there moves the conversation as notes, and the moved line says so.
    if (before.status === "moving") return;
    if (init.resumeOutcome !== "declined" && init.resumeOutcome !== "unsupported") return;
    const label = AGENT_META[before.agentKind]?.label ?? before.agentKind;
    // Persisted and broadcast directly rather than through `onEvent`, which is mid-flight above us.
    // It lands BEFORE the `init` that prompted it, which is the order a reader wants: the seam, then
    // the session that starts after it.
    const stored = this.persist(before.id, sessionEvent("context_reset", {
      agent: before.agentKind,
      reason: init.resumeOutcome,
      // One sentence, built here so every surface tells it identically — the transcript, and anything
      // that later reads the event log. It says what is still true before it says what is not.
      note: `This agent could not continue the earlier conversation. Everything above is still here; ${label} starts from your next message.`,
    }));
    this.d.rpc.broadcast("session.event", { ...stored, ephemeral: false });
  }

  /**
   * A tool call the agent reports is remembered, and its result comes back carrying the view the call
   * drew (MCP Apps), when it drew one. The agent's harness reports only the text; the gateway is what
   * saw the server answer with a view, and `views` is where the two meet (see `AppViews`).
   */
  private withView(id: string, ev: SessionEvent): SessionEvent {
    if (!this.d.views) return ev;
    if (ev.type === "tool_call") { this.d.views.noteCall(id, ev.payload.toolUseId, ev.payload.name, ev.payload.input); return ev; }
    if (ev.type !== "tool_result" || ev.payload.view) return ev;
    const view = this.d.views.claim(id, ev.payload.toolUseId);
    return view ? { ...ev, payload: { ...ev.payload, view } } : ev;
  }

  /** Keep `turnSeen` for the turn in flight: a `user_message` opens it, each tool call counts, and the
   *  agent's latest whole message is the one goal mode reads for a `GOAL COMPLETE:` line. */
  private noteTurnSeen(id: string, ev: SessionEvent): void {
    if (ev.type === "user_message") {
      this.turnSeen.set(id, { continuation: ev.payload.goal === "continuation", startedAt: Date.now(), toolCalls: 0, finalText: null });
      return;
    }
    const seen = this.turnSeen.get(id);
    if (!seen) return;
    if (ev.type === "tool_call") seen.toolCalls += 1;
    else if (ev.type === "assistant_text") seen.finalText = ev.payload.text;
  }

  /** A card's response, marked as the lead's when its lead answered it (`agent_reply`). */
  private withAnsweredBy(ev: SessionEvent): SessionEvent {
    if (ev.type !== "permission_response") return ev;
    const by = this.answeredByLead.get(ev.payload.requestId);
    if (!by) return ev;
    this.answeredByLead.delete(ev.payload.requestId);
    return { ...ev, payload: { ...ev.payload, answeredBy: by } };
  }

  /** `update` runs in the transaction that records the event. */
  private onEvent(id: string, raw: SessionEvent, update?: () => void): void {
    if (this.closing) return; // shutdown: the row keeps its last real status; markStaleOnBoot resets it
    if (raw.type !== "assistant_delta") this.deltas.flush(id);
    const before = this.d.sessions.get(id);
    if (!before) return; // deleted underneath a still-draining pump
    // First, before anything reads it: a masked answer quoted back by the agent never reaches the log,
    // the feed or another window. A no-op for every session that was never asked a secret. Then the
    // view a call drew, if it drew one, rides on its result from here on.
    const ev = this.withAnsweredBy(this.withView(id, this.secrets.scrub(id, raw)));
    const oldMacLead = ev.type === "permission_request" ? this.macLeads.oldMacLead(id) : null;
    // An error line is the one kind every Mac shows, but nothing failed: it goes on the rail as is,
    // never past the delivery, failover and goal checks `onEvent` runs an error through.
    if (oldMacLead) this.publishServerEvent(oldMacLead, sessionEvent("error", { message: `Sub-agent "${before.title}" is waiting for an answer on this computer. Update Realm on your Mac to see and answer it there.` }));
    if (ev.type === "permission_request" && ev.payload.ask) this.asked.set(ev.payload.requestId, { sessionId: id, card: ev.payload.ask });
    else if (ev.type === "permission_response") this.asked.delete(ev.payload.requestId);
    if (ev.type === "permission_request") this.d.childRequests?.opened(id, ev.payload);
    else if (ev.type === "permission_response") this.d.childRequests?.closed(ev.payload);
    else if (ev.type === "background_task") this.noteBackground(id, ev.payload.toolUseId, ev.payload.status);
    this.noteScheduling(id, ev);
    const delivery = this.deferredTurns.get(id);
    if (delivery && ev.type === "error") delivery.failed = true;
    const wasActive = before.status === "running" || before.status === "waiting_permission";
    const seenReply = this.turnSeen.get(id);
    // An idle after output can close a turn without a running status. The boot idle has no output.
    const settledWithoutStatus = ev.type === "status" && ev.payload.status === "idle" && this.written.has(id)
      && ((seenReply?.finalText ?? null) !== null || (seenReply?.toolCalls ?? 0) > 0 || delivery?.failed === true);
    const turnClosed = ev.type === "status" && ev.payload.status !== "running" && ev.payload.status !== "waiting_permission"
      && (wasActive || settledWithoutStatus || ev.payload.status === "ended" || ev.payload.status === "error");
    if (turnClosed) { this.personTurns.delete(id); this.written.delete(id); }
    const work = turnClosed ? delivery?.work : undefined;
    let storedSettle: StoredSessionEvent | undefined;
    if (work && ev.type === "status") {
      storedSettle = this.persist(id, ev, () => this.d.deferred!.settle(work,
        ev.payload.status === "idle" && ev.payload.interrupted !== true && !delivery?.failed));
      this.deferredTurns.delete(id);
    }
    // BEFORE the status update below, so the hook sees the row's PREVIOUS status — a settle is a
    // transition, and only this side of the update still knows both ends of it.
    this.d.notifications?.handleSessionEvent(before, ev);
    if (ev.type === "init") {
      const design = this.designEdits.get(id);
      if (design && ev.payload.model) design.model = ev.payload.model;
      this.noteContextReset(before, ev.payload);
      if (ev.payload.resumeOutcome === "continued") this.dropMoveFallback(id);
      // A move's boot reports to the move, which writes the id only if it commits.
      this.bootWaiters.get(id)?.resolve(ev.payload);
      if (before.status !== "moving") this.d.sessions.update({ id, providerSessionId: ev.payload.providerSessionId });
      if (ev.payload.supportsFastMode !== undefined || ev.payload.fastModeModels || ev.payload.effortModels) this.noteFastSupport(before, ev.payload);
      if (before.model === null) this.noteDefaultModel(before, ev.payload.model);
    }
    // A refused truncating resume is claimed here FIRST, and deliberately kept away from failover: the
    // refusal is deterministic, so every retry mechanism in the building would re-send a request that
    // can only fail again. It is still persisted below — the CLI's diagnostic is the evidence, and
    // hiding it would leave the plain resume that follows with nothing to explain it.
    const rewindRefused = ev.type === "error" && this.handleRewindRefusal(id, ev.payload.message);
    // Failover reads the error BEFORE it is persisted below, but does not suppress it: the failure
    // genuinely happened, and a transcript that hid it would leave the following `retrying` or
    // `handoff` line with nothing to explain. `before` is the row as it was when the turn failed —
    // the handoff rewrites `agentKind`, so reading it afterwards would name the wrong agent.
    if (ev.type === "error" && !rewindRefused && !this.deferredTurns.has(id)) this.d.failover?.onError(before, ev.payload.message);
    if (ev.type === "error") this.bootWaiters.get(id)?.reject(new Error(ev.payload.message));
    // …and goal mode hears about it too: three errored turns in a row is what stops a goal from
    // continuing into a wall it cannot see (a missing CLI errors and settles in milliseconds).
    // Same exemption: the turn is being re-sent plainly, so it has not failed yet.
    if (ev.type === "error" && !rewindRefused) this.d.goals?.onError(id);
    /* A document the agent just WROTE gets shown.
     *
     * This is the gap behind "I asked for a doc and the docs pane never opened": Realm knew about
     * the file the moment the tool call landed and did nothing with it, so a document you asked for
     * arrived as a line of grey text naming a path. `documents.openPath` is the same call the docs
     * agent tool makes, and it broadcasts `documents.openRequested`, which the renderer already
     * knows how to land quietly beside the session.
     *
     * Narrow on purpose (`shouldSurfaceWrite`): a CREATED file, of a kind the pane can render. An
     * edit across twenty files must not open twenty tabs, and a `.ts` does not belong behind a
     * rich-text editor. */
    if (ev.type === "tool_call") this.surfaceWrittenDocument(id, ev.payload.name, ev.payload.input);
    if (ev.type === "tool_call") {
      this.toolTurns.add(id);
      if (seenReply && !this.turnStarted.has(id)) {
        this.turnStarted.set(id, { ts: seenReply.startedAt, seq: before.lastEventSeq });
      }
    }
    this.noteTurnSeen(id, ev);
    // Not persisted and not this session's: the reading describes the ACCOUNT behind every session on
    // that account, so it is folded into per-account state and never into the transcript.
    if (ev.type === "rate_limit") this.d.planLimits?.apply(before.agentKind, ev.payload, { accountId: before.accountId ?? null });
    // A goal's budget is spent by tokens rather than by turns, and this event is where a turn's cost
    // is reported. Counted even on a turn that errored: the tokens were still spent.
    if (ev.type === "usage") this.d.goals?.onUsage(id, ev.payload);
    if (ev.type === "usage" && ev.payload.contextTokens && ev.payload.contextWindow) this.contextUse.set(id, { tokens: ev.payload.contextTokens, window: ev.payload.contextWindow });
    // A move's boot reports its engine's status too; the session stays `moving` until the move ends.
    if (ev.type === "status" && before.status !== "moving") {
      this.d.sessions.update({ id, status: ev.payload.status });
      this.d.rpc.broadcast("session.status", { sessionId: id, status: ev.payload.status });
      // The end of a turn, from any live status — the same moment the transcript banks its run line.
      // Read here, ahead of `noteTurnCursor` below, which claims the checkpoint for its own purposes.
      const settled = turnClosed && (wasActive || settledWithoutStatus);
      if (turnClosed) void this.finishDesign(id);
      const fronting = settled ? this.d.checkpoints?.frontingCheckpoint(id) ?? null : null;
      if (ev.payload.status === "running" && before.status !== "running" && before.status !== "waiting_permission" && !this.turnStarted.has(id)) {
        this.turnStarted.set(id, { ts: ev.ts, seq: before.lastEventSeq });
      }
      const started = settled ? this.turnStarted.get(id) : undefined;
      if (turnClosed) this.turnStarted.delete(id);
      // A turn ending is the conversation moving even when it said nothing (a tool-only turn, an
      // error): the row comes up to say it is done.
      if (settled) this.d.sessions.touchActivity(id, ev.ts);
      // What Claude remembered this turn is committed as the turn ends, however it ended, in a commit
      // that names the session.
      if (settled && before.agentKind === "claude") void this.d.agentMemory?.turnSettled(before);
      // A SETTLE, not any status: the transition out of a live state is the moment the transcript
      // stops moving, and it is the only one worth summarizing. Fired after the events of the turn
      // are persisted below on their own passes — the summary reads the log, so it must not run
      // until the log is the log. `void`, because a turn is never held up for a nicety.
      // Not from `ended`: that idle is a fresh engine reporting it has booted (Codex and the ACP agents
      // do), with the turn it is about to run not yet started.
      if (ev.payload.status === "idle" && (settledWithoutStatus || (before.status !== "idle" && before.status !== "ended"))) {
        // Where the provider's chain now stands, taken on the settle and nowhere else: this is the one
        // moment the answer is complete (the turn's `result` has been mapped) and not yet overwritten
        // (the next turn has not begun). Synchronous and first, ahead of every `void` below — one of
        // those starts the next turn, and a cursor read after that would describe the wrong one.
        this.noteTurnCursor(id, before);
        this.armIdleCompaction(id);
        this.d.checkpoints?.endTurn(id);
        // Ahead of the drain below and of a Send now waiting on this settle, on a Stop as well: what a
        // queued message's turn changed on the session is over with the turn.
        this.turnOn.delete(id);
        void this.putBackAfterTurn(id).catch(() => {});
        if (this.queued.has(id)) this.broadcastQueue(id);
        void this.d.summaries?.onSettled(id);
        /* The turn that was blocking the queue just ended — unless the USER ended it, in which case
         * the queue stays parked. Stop has to mean stop: a queued message that started a fresh turn
         * a moment after the button was pressed would read as the button not working. The messages
         * are not thrown away either, which would lose text the user wrote — they keep their chips,
         * and the send-now on each is how the user releases one deliberately.
         *
         * `void` for the same reason the summary is: this runs inside the adapter pump, and awaiting
         * a send here would hold the pump open across the next turn's first events. */
        let queuedNext = false;
        // A drain an earlier held settle was owed is this settle's to decide now: paid below if the
        // turn ended on its own, and forgotten if the user stopped it.
        this.drainOwed.delete(id);
        // A move asked for during this turn goes first, and the queue drains behind it.
        // Not beside a move already under way, which a request to stop the turn started.
        const move = this.moveAborts.has(id) ? undefined : this.pendingMoves.get(id);
        this.pendingMoves.delete(id);
        const parked = this.parkedByStop.get(id);
        if (move) void this.moveNow(id, move, new AbortController(), ev.payload.interrupted === true).catch(() => {});
        else if (ev.payload.interrupted && parked) queuedNext = this.wakeScheduler(id, true, parked);
        else queuedNext = this.wakeScheduler(id, !ev.payload.interrupted);
        /* …and then the goal, if this session is pursuing one. AFTER the drain and never instead of
           it: a message the user typed during the turn is the next turn, and the goal picks up
           behind it (`GoalService.onSettled` sees the queue and stands down). `void` for the
           reason above — this runs inside the adapter pump, and a continuation's own first events
           must not be waited for from inside it. */
        const seen = this.turnSeen.get(id);
        this.turnSeen.delete(id);
        const turn = seen && { continuation: seen.continuation, toolCalls: seen.toolCalls, wallMs: Date.now() - seen.startedAt, finalText: seen.finalText };
        void this.d.goals?.onSettled(id, { interrupted: ev.payload.interrupted === true, queuedNext, ...(turn ? { turn } : {}) }).catch(() => {});
      }
      if (ev.payload.status === "idle" || ev.payload.status === "ended" || ev.payload.status === "error") {
        if (turnClosed && ev.payload.status !== "idle") this.wakeScheduler(id, false);
        this.parkedByStop.delete(id);
        for (const settle of this.settleWaiters.get(id) ?? []) settle();
      }
      // The engine stopped: whatever the session said since its last recap is all it will say.
      if (ev.payload.status === "ended" && before.status !== "ended") void this.d.summaries?.onEnded(id);
      // Consumed on every settle, whatever follows: a checkout git cannot measure (`fronting` null —
      // a plain folder) is exactly where a turn's pictures land, and must not leave the flag set.
      const hadTools = turnClosed && this.toolTurns.delete(id);
      if (settled && hadTools) {
        const measured = this.recordTurnDeliverables(before, fronting, started, ev.ts)
          .finally(() => { if (this.measuring.get(id) === measured) this.measuring.delete(id); });
        this.measuring.set(id, measured);
      }
    }
    if (PERSISTED_EVENT_TYPES.includes(ev.type)) {
      if (ev.type === "assistant_text" && this.streamed.get(id)?.messageId === ev.payload.messageId) this.streamed.delete(id);
      if (ev.type === "status" && (ev.payload.status === "idle" || ev.payload.status === "ended" || ev.payload.status === "error")) this.streamed.delete(id);
      const stored = storedSettle ?? this.persist(id, ev, delivery && ev.type === "user_message" && ev.payload.delegation
        ? () => this.d.deferred!.markSending(delivery.work) : update);
      this.d.rpc.broadcast("session.event", { ...stored, ephemeral: false });
      // What a chat holds, said between turns, is nothing new to read (`publishServerEvent`'s `keepsRead`).
      if ((ev.type === "compacted" || ev.type === "usage") && before.status === "idle" && !this.written.has(id) && before.seenSeq >= before.lastEventSeq) this.markSeen(id, stored.seq);
      if (work) {
        this.publishDelegationGroup(id, work.groupId);
        this.broadcastQueue(id);
      }
    } else if (ev.type === "assistant_delta") {
      let m = this.streamed.get(id);
      if (m?.messageId !== ev.payload.messageId) this.streamed.set(id, (m = { messageId: ev.payload.messageId, text: "", ts: ev.ts }));
      const at = m.text.length;
      m.text += ev.payload.delta;
      this.deltas.push(id, ev.payload.messageId, ev.payload.delta, at, ev.ts);
    } else {
      this.d.rpc.broadcast("session.event", { seq: -1, sessionId: id, event: ev, ephemeral: true });
    }
  }
}
