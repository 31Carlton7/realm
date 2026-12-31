import { appendDelta, bareToolName, HARNESS_AGENT_TOOLS, type MovePlace, type MoveStep, type AcpSessionMode, type AppViewRef, type AskAnswers, type AskCard, type MentionRef, type SessionEvent, type TabCard, type SessionEventPayload, type TurnChanges, type FilesMade, type TurnDeliverables, type DelegationGroup } from "@realm/contracts";
import { questionOf } from "@realm/view";

export type PlanStep = NonNullable<SessionEventPayload<"plan">["steps"]>[number];

/** A sub-agent's card that its lead answered (`permission_response.answeredBy`), by the lead's name. */
export type LeadAnswer = { title: string; note?: string; decision: "allow" | "allow_always" | "deny" };

export type Block =
  /** `attachments` present only when the message carried any — an attachment-only message (Plan 14
   *  W5) still renders a bubble naming its files rather than an empty one. */
  /** `from` is present only when ANOTHER session delivered this message (Plan 20). Absent means the
   *  user typed it — the ordinary case — and the pane must not attribute those to anyone. */
  | { kind: "user"; text: string; attachments?: { path: string; mime: string }[]; from?: { sessionId: string; title: string; teammateId?: string }; goal?: "continuation" | "budget";
      /** What the message's `@[…]` chips named, so each keeps its mark in the log. */
      refs?: MentionRef[];
      /** The panes handed over as cards, as they were read when it was sent. */
      tabs?: TabCard[];
      /** A scheduled task's run began here (the event's `scheduled`). `text` is the task's instructions
       *  alone: the note Realm appended for the agent is taken out of it, and kept here. */
      scheduled?: { task: string; note: string; scheduleId?: string };
      afterResults?: true;
      /** Nobody asked for an answer to it: another agent left it for this turn. */
      fyi?: true;
      /** Realm's team board wrote it, and `from` is this chat. */
      board?: true;
      /** Said in voice mode: the text is what this Mac heard. */
      spoken?: true;
      /** Sent by a view the agent wrote, on the person's click: the view's title, shown on the message. */
      fromView?: string;
      /** The `user_message` event this is, by its seq, when the log was read from the server: what a
       *  saved turn names (saved-turns.ts in contracts). Absent on a transcript built from bare events. */
      seq?: number; ts: number }
  | { kind: "delegation_completed"; group: DelegationGroup; ts: number }
  | { kind: "delegation_report"; ts: number }
  /** `seq`: the `assistant_text` event it is, as on a user block. Absent while it streams. */
  | { kind: "assistant"; messageId: string; text: string; streaming: boolean; seq?: number; ts: number }
  | { kind: "thinking"; messageId: string; text: string; ts: number }
  /** `parentToolUseId` is the Task/Agent call this one was made UNDER — Claude's
   *  `parent_tool_use_id`, set only on a sub-agent's own calls. Absent is the ordinary case: the
   *  agent made the call itself, and every adapter that reports no hierarchy at all leaves it
   *  absent throughout, so those transcripts nest nothing and read exactly as before. */
  /** `background` is set only on a call that launched a BACKGROUND sub-agent: `running` from the
   *   moment the launch result lands, `stopped` when the harness notifies. Absent on every ordinary
   *   call, including a blocking sub-agent — whose "still going" is simply `result === null`.
   *   `cutOff`: it stopped without finishing — the agent was stopped, or its process ended under it. */
  /** `toolKind` and `paths` are an ACP call's own account of itself (the `tool_call` event's `kind`
   *  and `paths`) — absent for every other agent, whose tool names say both. */
  /** `view` is the view an MCP server drew for this call (MCP Apps), carried by its result — absent
   *   on every call that drew none, and on every call from before views existed. */
  /** `ranUnasked`: the agent's CLI asked about this call and Full access said Allow without a card
   *   (`permission_response.fullAccess`). Absent on every call nobody was asked about, and on every
   *   call a person answered. */
  | { kind: "tool"; toolUseId: string; name: string; input: Record<string, unknown>; parentToolUseId?: string; result: { content: string; isError: boolean; patch?: string; images?: { path: string; mime: string }[] } | null; background?: "running" | "stopped"; cutOff?: true;
      /** When the call stopped working: its result landing, or — for a background agent — the stop
       *  notification, which comes minutes after the result. What a finished sub-agent's elapsed
       *  time is measured to. */
      endedAt?: number; toolKind?: string; paths?: string[]; view?: AppViewRef; ranUnasked?: true; answeredByLead?: LeadAnswer; ts: number }
  /** `fix` is the thing to do about it, carried from the server on the failures where Realm knows
   *   one (today: an auth failure it re-probed). Absent on every other error, which is most of
   *   them — a block that invented a remedy would be worse than the bare message. */
  | { kind: "error"; message: string; fix?: { title: string; hint: string; command: string | null }; accounts?: { id: string; label: string }[]; ts: number }
  /**
   * The session changed agents mid-turn, because the one it was on could not finish (failover).
   *
   * Rendered rather than swallowed, and rendered AT the point it happened rather than summarised at
   * the top: everything above this line is one agent's voice and everything below is another's, and
   * a reader comparing the two needs to know where the seam is. `attempt` is how many same-agent
   * retries were spent first, which is what explains the gap in the timestamps.
   */
  | { kind: "handoff"; from: string; to: string; note: string; attempt: number; summaryPath?: string; ts: number }
  /**
   * A retry is pending. Ephemeral in every sense — the event is not persisted, and the block is
   * REPLACED by the next one rather than stacking, so three attempts leave one line saying what is
   * happening now instead of three saying what already did.
   */
  /** `reason` is carried because the wait does not mean the same thing in each case: a `transient`
   *   retry is the same request again, where an `auth` one is Realm having checked the agent's
   *   sign-in and found nothing wrong with it. The reader deserves the difference. */
  | { kind: "retrying"; reason: "provider_down" | "transient" | "auth"; attempt: number; waitMs: number; ts: number }
  /**
   * The harness summarised the conversation above and dropped it. A seam for the same reason
   * `handoff` is one: the messages are all still here, and this line is the only thing that says the
   * agent below it can no longer see them.
   *
   * `postTokens` is absent where the harness did not report it, and the pair is then not drawn — half
   * of a before-and-after is a number with nothing to compare it to.
   */
  | { kind: "compacted"; preTokens: number; postTokens?: number; ts: number }
  /**
   * The agent below this line has NO context, rather than a summarised one.
   *
   * The third member of the seam family, and the one that reports the sharpest version of the same
   * fact: `handoff` is a different agent, `compacted` is the same agent with less, this is the same
   * agent with nothing. Written when a session that held a provider session id came back without it —
   * the provider was asked to continue and declined, or the build could not be asked at all.
   */
  | { kind: "design_edit"; label: string; element?: { name: string; selector: string }; file?: string; changes?: { prop: string; from?: string; to: string }[]; ts: number }
  | { kind: "context_reset"; note: string; reason: "declined" | "unsupported"; ts: number }
  /**
   * A teammate's access changed from inside a chat (`access_changed`): the Lead's `team_set_access`,
   * or the person's Undo of one. `latest` is false once a later line for the same teammate is here,
   * so Undo is offered only where it takes back that change and nothing after it.
   */
  | { kind: "access_changed"; teammateId: string; handle: string; by: string | null; from: string; to: string; note: string; latest: boolean; ts: number }
  /** An agent's `space_create` made a space (`space_made`), with an Open that moves the window there. */
  | { kind: "space_made"; spaceId: string; name: string; note: string; ts: number }
  /** Realm filled a sign-in for an agent (`signin_filled`): the site and the kind, never the value. */
  | { kind: "signin_filled"; note: string; ts: number }
  /**
   * The session moved to another checkout, and runs there from here on. The fourth seam: everything
   * above it ran at `from`, and its paths are under that root.
   */
  | { kind: "moved"; from: MovePlace; to: MovePlace; conversation: "native" | "notes"; ts: number }
  /** A move that did not happen, and where it stopped. The session is where it was. */
  | { kind: "move_failed"; step: MoveStep; reason: string; from?: MovePlace; note: string; ts: number }
  /**
   * Where you stopped reading.
   *
   * Not an event — nothing happened here. It is a mark about THIS reader, inserted while the
   * transcript is rebuilt at open time, which is why it is placed by the store rather than derived
   * from anything on the wire. It appears at most once, and only when there is something on both
   * sides of it: a session opened for the first time has nothing above the line, and one you are
   * caught up on has nothing below it.
   */
  | { kind: "unseen-mark"; ts: number }
  /** A plan the agent proposed. `text` is prose, `steps` a checklist, and at least one is present —
   *  which of them depends on the protocol, not on the agent's mood (see the `plan` event). A revised
   *  plan REPLACES this block rather than appending a second one, so `ts` stays the moment the plan
   *  first appeared: the card keeps its place in the scrollback, and claiming the revision's time
   *  would put it out of order with the messages around it. */
  | { kind: "plan"; planId: string; text?: string; steps?: PlanStep[]; ts: number }
  /**
   * A question put to the user — by any agent or server, on the card Realm wrote for it — and, once
   * it has one, its answer: the persisted `permission_response.answers`, masked ones already a mark.
   *
   * It takes the place of the call that asked it (Claude's `AskUserQuestion`, `realm-ui`'s `ui_ask` and `ui_choose_folder`)
   * rather than sitting beside it: a generic tool row above "Codex asked: Which branch? — main" says
   * the same thing twice, the second time as JSON. `toolUseId` is that call's, kept so its result can
   * find nothing to land on. Drawn only once answered; while it waits, the live card is the question.
   */
  | { kind: "question"; requestId: string; card: AskCard; input: Record<string, unknown>; toolUseId?: string;
      decision?: "allow" | "allow_always" | "deny"; answers?: AskAnswers; answeredByLead?: LeadAnswer; ts: number }
  /** A finished run, banked where it finished. `ms` is how long the agent actually worked — the time
   *  the run sat parked on a permission prompt is subtracted, because a run the user left waiting on
   *  an Allow button for twenty minutes did not work for twenty minutes. `startedAt` rides along as
   *  the label's seed, so the settled line says "Cooked for 2m" under the "Cooking…" the reader was
   *  just watching (see run-label.ts). */
  | { kind: "run"; ms: number; startedAt: number; ts: number; runLabelPool?: number;
      /** The user pressed stop. The line says so instead of reporting the work as finished — and it
       *  is the only thing the transcript keeps about a cancelled turn, because the harness's own
       *  diagnostic for one is a fact about an API call, not about anything the reader did. */
      stopped?: boolean;
      /** The turn ended on a failure: the harness settled it with `error`, or the last thing it left
       *  in the log is the error it died on. The line says "Failed after", because the run label's
       *  playful past tense reads as a job that finished. Never set alongside `stopped`. */
      failed?: boolean;
      /** Measured from the user's message rather than from a `running` status, because the turn never
       *  reported one (see `unsettledTurn`). The line uses plain words for it, not the run's verb. */
      derived?: boolean };

export type Rating = "up" | "down";
/** `ask` is set when the request is a question — the card Realm wrote for it (`permission_request.ask`).
 *  `toolKind` is the ACP kind of the call the request is about, taken from that call's block: an ACP
 *  agent names its request by the call's title, so the kind is the only thing that says it runs a
 *  command. Absent for every other agent, and where no call matches. */
export type PendingPermission = { requestId: string; toolName: string; input: Record<string, unknown>; title: string; ask?: AskCard; toolKind?: string;
  /** The agent's own words on why it asks (`permission_request.reason`). */
  reason?: string;
  /** The folder an Allow also lets the agent write anywhere in (`permission_request.writeRoot`). */
  writeRoot?: string };
export type Usage = { costUsd: number; inputTokens: number; outputTokens: number; numTurns: number;
  /** How much of the window the conversation occupies, as the harness measured it — see the `usage`
   *  event's own note for why this is never derived from the numbers beside it. Undefined for every
   *  engine that cannot say, which is most of them; the prompter draws no context meter there rather
   *  than a full or an empty one. */
  contextTokens?: number;
  /** The window `contextTokens` was measured against, when the harness stated it. Preferred over the
   *  model catalog's figure, which is a different number: Claude measures against the autocompact
   *  window, often the 200K boundary on a 1M-window model. */
  contextWindow?: number;
  /** What fast mode actually DID on the last turn, as the harness reported it — never what the
   *  session asked for. Undefined where the engine does not report it at all. */
  fastMode?: "off" | "cooldown" | "on";
  /** Why it could not serve, in the harness's own vocabulary. */
  fastModeReason?: string;
  /** Whether the turn this reports ASKED for fast mode. Undefined on transcripts written before it
   *  was stamped, and on engines that do not report fast mode at all. */
  fastModeRequested?: boolean };
/** Where a transcript read from its end begins: `from`, the seq of the first event it was built from,
 *  and `settledAt`, when the turn before that one settled — what the first turn's edit card measures
 *  its checkpoint against (turn-edits.ts) — or null when the read did not reach it. */
export type Earlier = { from: number; settledAt: number | null };
type ToolBlock = Extract<Block, { kind: "tool" }>;

export type Transcript = {
  blocks: Block[];
  /** Open permission requests, oldest first (an agent may ask for several tools at once). */
  pendingPermissions: PendingPermission[];
  usage: Usage;
  /** `availableModes`: the agent's OWN session modes as the init event carried them (Plan 14 W3) —
   *  undefined when the agent named none. Per-session ground truth for the ACP Build/Plan chip. */
  init: { model: string; tools: string[]; providerSessionId: string; availableModes?: AcpSessionMode[];
    /** Whether the harness says this session's model can run fast mode. Undefined is "not stated",
     *  which is what every engine but `claude` leaves it as — and what the prompter reads as "offer
     *  no switch" rather than as "no". */
    supportsFastMode?: boolean;
    /** Claude's answer for this session's model: whether it can run Ultra, and whether it is. Both
     *  undefined until Claude Code has said. */
    ultracodeAvailable?: boolean; ultracodeApplied?: boolean;
    /** THIS session's own reasoning levels (an ACP `thought_level` option) and the one it started on. */
    efforts?: { id: string; label: string }[]; defaultEffort?: string } | null;
  /** The run in flight: when it started, and the permission-prompt time to take off its clock.
   *  `waitingSince` is the open half of that accounting. Null between runs. */
  run: { startedAt: number; waitedMs: number; waitingSince: number | null; runLabelPool?: number } | null;
  /** What the reader made of each answer, keyed by `messageId`. Only rated messages appear: absent
   *  is "not judged", which is a different state from either verdict and must stay tellable. */
  feedback: Record<string, Rating>;
  /** The model-written account of this session, and the event it was written from. Null until one
   *  has been produced (a session that has never settled, a machine with no Claude CLI to write it,
   *  a summary still in flight) — and null is exactly when the panes fall back to the derived text,
   *  so the surfaces never wait on a model to say something. */
  summary: { text: string; throughSeq: number } | null;
  /** The model-written next-move suggestion, when the server produced one for the LAST turn. Null is
   *  the ordinary case — no generator, no Claude CLI, a decline, or a turn the user has already
   *  answered — and it is exactly when the prompter falls back to the deterministic ladder. */
  promptHint: { text: string; throughSeq: number } | null;
  /** What each turn did to its checkout, as git measured it at the settle (`turn_changes`), keyed by
   *  the `ts` of the run line it belongs to. Keyed rather than placed, because the measurement lands
   *  after the settle — sometimes after the next message has already gone — and must still sit with
   *  its own turn. Optional: absent on every transcript nothing has been measured in. */
  changes?: Record<number, TurnChanges>;
  /** The media each turn left on disk (`files_made`), keyed the same way and for the same reason as
   *  `changes`. Nothing draws it yet; the documents home counts it to know the index has moved. */
  made?: Record<number, FilesMade>;
  /** The ranked files each turn left (`turn_deliverables`), keyed like `changes`: the "Made in this
   *  turn" row under the turn reads it. */
  deliverables?: Record<number, TurnDeliverables>;
  /** Set while the log's start is still on the server. A long session opens on its newest turns and
   *  reads further back as the reader goes there (`prependTranscript`). Absent once — or because — it
   *  holds everything. */
  earlier?: Earlier;
  /** The harness sub-agents the session started before `earlier`, each as its launching call's block
   *  with every outcome since folded on (`sessions.harnessAgents`). Read only for the surfaces that
   *  list a session's agents, so they are not missing the ones started before the turns held. Not
   *  drawn: they are not part of the stretch on screen. Absent until read. */
  earlierAgents?: ToolBlock[];
  /** Where `blocks[0]` sits in the transcript's own numbering: 0 for one built from the start, below
   *  zero once earlier blocks have been put in front. A block's position-based key is its index plus
   *  this (`blockKey`), so loading earlier turns never renames, remounts or replays the ones on screen. */
  base?: number;
  /** A move under way, at the step its newest `moving` names. The `moved` or `move_failed` with the
   *  same `moveId` clears it, so a move that ended never reads as in progress. */
  move?: { moveId: string; step: MoveStep } | null;
  /** Calls Full access allowed before the call itself reached the transcript: the Claude CLI asks
   *  ahead of the message that carries the call. Taken off as each call lands. */
  allowedAhead?: string[];
};

/** Stable render identity for a block. Tool calls key on their own id so a card keeps its expanded
 *  state; everything else keys on position, which is stable because blocks are only ever appended or
 *  replaced in place (a streaming assistant block becomes its final self at the same index) — or put
 *  in front, which is why callers pass the index plus the transcript's `base`. */
export const blockKey = (b: Block, i: number): string =>
  b.kind === "tool" ? `tool:${b.toolUseId}` : b.kind === "plan" ? `plan:${b.planId}` : b.kind === "question" ? `question:${b.requestId}` : `${b.kind}:${i}`;

/** The question a request carries (`@realm/view`, where Realm Mobile's rows read it too). */
export { questionOf } from "@realm/view";

/** A call that asks the user: Claude's own tool, or realm-ui's two under whichever prefix the harness gives them. */
const ASKING_TOOL = /^AskUserQuestion$|realm-ui__ui_(ask|choose_folder)$/;
/** Inputs as the same call's two halves report them — key order is the only thing allowed to differ. */
const sameInput = (a: unknown, b: unknown): boolean => stable(a) === stable(b);
const stable = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) =>
  x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))) : x);

/** Whether a call is the one a request asks about: the same tool, by its bare name as well, because a
 *  permission can name a tool without the `mcp__server__` prefix its call carries, and the same input. */
const asksAbout = (b: ToolBlock, p: Pick<PendingPermission, "toolName" | "input">): boolean =>
  (b.name === p.toolName || bareToolName(b.name) === bareToolName(p.toolName)) && sameInput(b.input, p.input);

/** The calls the agent is blocked on, by id: for each open permission, the last call still without a
 *  result that names the same tool with the same input. The decision itself stays in the request
 *  card at the column's foot; this only lets the call's own row say it is waiting rather than spin
 *  as if it were running. A request no visible call matches is left to the foot card alone. */
export function waitingToolIds(blocks: readonly Block[], pending: readonly PendingPermission[]): string[] {
  const out: string[] = [];
  for (const p of pending) {
    for (let i = blocks.length - 1; i >= 0; i--) {
      const b = blocks[i]!;
      if (b.kind !== "tool" || b.result !== null || out.includes(b.toolUseId)) continue;
      if (asksAbout(b, p)) { out.push(b.toolUseId); break; }
    }
  }
  return out;
}

export const emptyTranscript = (): Transcript => ({ blocks: [], pendingPermissions: [], usage: { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 }, init: null, run: null, feedback: {}, summary: null, promptHint: null });

export type UserBlock = Extract<Block, { kind: "user" }>;

/** What a turn goal mode started says in place of a message, from contracts so a phone says the same. */
export { goalTurnLabel } from "@realm/contracts";

/**
 * The message a retry would ask again: the last one the USER wrote.
 *
 * A `from`-bearing block is skipped rather than returned. Those are another session's words
 * delivered into this one, and re-sending one would put the user's hand on a question they never
 * asked — the same reason the bubble is attributed instead of drawn plain.
 *
 * Null means there is nothing to ask again, which is the honest state of a session before its first
 * send and of one whose only messages arrived from a peer.
 */
export const lastUserMessage = (t: Transcript): UserBlock | null => {
  for (let i = t.blocks.length - 1; i >= 0; i--) {
    const b = t.blocks[i]!;
    if (b.kind === "delegation_report") return null;
    if (b.kind === "user" && !b.from) return b;
  }
  return null;
};

/** Drop the trailing run of blocks that a failure/recovery event supersedes. Trailing only — an
 *  error from an EARLIER turn is that turn's history and must survive whatever this one does. */
const dropPending = (blocks: Block[]): Block[] => {
  let end = blocks.length;
  while (end > 0 && (blocks[end - 1]!.kind === "retrying" || blocks[end - 1]!.kind === "error")) end--;
  return blocks.slice(0, end);
};

const findLast = (blocks: Block[], pred: (b: Block) => boolean): number => { for (let i = blocks.length - 1; i >= 0; i--) if (pred(blocks[i]!)) return i; return -1; };

/** Who a message that is not the person's came from, in words. Only a question was asked. */
export const creditOf = (b: Pick<UserBlock, "fyi" | "board">, title: string): string =>
  (b.board ? "From the team board" : `${b.fyi ? "FYI from" : "Asked by"} ${title}`);

/** A scheduled run's message without the note Realm appended for the agent, or the blank line it was
 *  joined on with. What came after it — a reply to a run that stopped to ask — stays. */
const withoutNote = (text: string, note: string): string => {
  const at = text.indexOf(note);
  return at < 0 ? text : text.slice(0, at).trimEnd() + text.slice(at + note.length);
};

/** What the agent said or did, as opposed to the seams and marks Realm draws around it. */
const AGENT_OUTPUT = new Set<Block["kind"]>(["assistant", "thinking", "tool", "error", "plan"]);

/**
 * The trailing turn, when it produced something and was never banked as a run.
 *
 * The run line is written when a `running` status settles, and a turn that failed before its agent
 * ever reported running — a CLI that would not start, a send into an adapter that had already exited
 * — never opened one. It still has two real timestamps, the message that asked and the last thing
 * that came back, and those are enough to say when it ended and how long it took. Null when the turn
 * already has its run line, has produced nothing yet, or has no message of the user's to measure from.
 */
function unsettledTurn(blocks: readonly Block[]): { startedAt: number; lastTs: number; failed: boolean } | null {
  let last: Block | null = null;
  for (let i = blocks.length - 1; i >= 0; i--) {
    const b = blocks[i]!;
    if (b.kind === "run") return null;
    if (b.kind === "user" || b.kind === "delegation_report") return last ? { startedAt: b.ts, lastTs: last.ts, failed: last.kind === "error" } : null;
    if (!last && AGENT_OUTPUT.has(b.kind)) last = b;
  }
  return null;
}

const derivedRun = (u: { startedAt: number; failed: boolean }, ts: number): Block =>
  ({ kind: "run", ms: Math.max(0, ts - u.startedAt), startedAt: u.startedAt, ts, derived: true, ...(u.failed ? { failed: true } : {}) });

/**
 * Pure reducer: normalized session events → what the transcript renders. Deltas accumulate into the
 * open streaming assistant block; the final `assistant_text` replaces it.
 *
 * `markUnseen` inserts the "new since you were here" rule immediately BEFORE this event's block.
 *
 * An argument rather than a synthetic event because it is not one: nothing happened at that point in
 * the session, and putting it on the wire would mean persisting one reader's place in a log that is
 * shared by every window.
 *
 * `seq` is the stored event's own, where the caller has it: a message keeps it, as the one name a saved
 * turn can be kept by.
 */
export function reduceTranscript(t: Transcript, e: SessionEvent, markUnseen = false, seq?: number): Transcript {
  const blocks = t.blocks.slice(); const last = blocks.at(-1);
  if (markUnseen && !blocks.some((b) => b.kind === "unseen-mark")) blocks.push({ kind: "unseen-mark", ts: e.ts });
  switch (e.type) {
    case "delegation_completed":
      blocks.push({ kind: "delegation_completed", group: e.payload, ts: e.ts });
      return { ...t, blocks };
    /* The hint is cleared here, and that is the whole of how a stale suggestion is prevented: it was
       written about the turn that had just ended, and the moment the user sends anything it is a
       suggestion about a turn that is no longer the last one. The prompter shows the deterministic
       ladder in the gap until the session next goes quiet and a new one is written.
       The written summary goes too, for the same reason: it is only written once the session goes
       quiet, so it would otherwise describe the session as it stood before this exchange, and the
       derived line is the honest one until the next is written. */
    case "user_message": {
      // The turn before this one never settled into a run line: it is closed at the last thing it
      // produced, ahead of the unseen mark if this event carries one — it is the end of a turn the
      // reader has already seen.
      const open = t.run ? null : unsettledTurn(t.blocks);
      if (open) blocks.splice(t.blocks.length, 0, derivedRun(open, open.lastTs));
      if (e.payload.delegation?.kind === "reports") {
        blocks.push({ kind: "delegation_report", ts: e.ts });
        return { ...t, blocks, promptHint: null, summary: null };
      }
      const scheduled = e.payload.scheduled;
      blocks.push({ kind: "user", text: scheduled ? withoutNote(e.payload.text, scheduled.note) : e.payload.text, ...(e.payload.attachments.length ? { attachments: e.payload.attachments } : {}), ...(e.payload.from ? { from: e.payload.from } : {}), ...(e.payload.fyi ? { fyi: true } : {}), ...(e.payload.board ? { board: true } : {}), ...(e.payload.goal ? { goal: e.payload.goal } : {}), ...(e.payload.refs?.length ? { refs: e.payload.refs } : {}), ...(e.payload.tabs?.length ? { tabs: e.payload.tabs } : {}), ...(scheduled ? { scheduled } : {}), ...(e.payload.delegation?.kind === "follow-up" ? { afterResults: true } : {}), ...(e.payload.spoken ? { spoken: true } : {}), ...(e.payload.fromView ? { fromView: e.payload.fromView.title } : {}), ...(seq !== undefined ? { seq } : {}), ts: e.ts });
      return { ...t, blocks, promptHint: null, summary: null };
    }
    case "assistant_delta": {
      const i = last?.kind === "delegation_completed"
        ? findLast(blocks, (b) => b.kind !== "delegation_completed" && b.kind !== "unseen-mark")
        : t.blocks.length - 1;
      const open = blocks[i];
      if (open?.kind === "assistant" && open.messageId === e.payload.messageId && open.streaming) blocks[i] = { ...open, text: appendDelta(open.text, e.payload.delta, e.payload.at) };
      else blocks.push({ kind: "assistant", messageId: e.payload.messageId, text: e.payload.delta, streaming: true, ts: e.ts });
      return { ...t, blocks };
    }
    case "assistant_text": {
      const i = findLast(blocks, (b) => b.kind === "assistant" && b.messageId === e.payload.messageId && b.streaming);
      const block: Block = { kind: "assistant", messageId: e.payload.messageId, text: e.payload.text, streaming: false, ...(seq !== undefined ? { seq } : {}), ts: e.ts };
      if (i >= 0) blocks[i] = block; else blocks.push(block);
      return { ...t, blocks };
    }
    case "thinking": blocks.push({ kind: "thinking", messageId: e.payload.messageId, text: e.payload.text, ts: e.ts }); return { ...t, blocks };
    case "tool_call": {
      // The asking call can land AFTER its question (a gateway tool is raised by the server while the
      // agent's own stream is still catching up). Then the question already holds its place.
      if (ASKING_TOOL.test(e.payload.name)) {
        const q = findLast(blocks, (b) => b.kind === "question" && b.toolUseId === undefined && sameInput(b.input, e.payload.input));
        const b = q >= 0 ? blocks[q] : undefined;
        if (b && b.kind === "question") { blocks[q] = { ...b, toolUseId: e.payload.toolUseId }; return { ...t, blocks }; }
      }
      /* A call named again is the same call, said more fully — Codex's image tool has no path until the
         picture lands (map-codex.ts). It keeps its place and its start, and takes the newer input. */
      const known = findLast(blocks, (b) => b.kind === "tool" && b.toolUseId === e.payload.toolUseId);
      const was = known >= 0 ? blocks[known] : undefined;
      if (was && was.kind === "tool") { blocks[known] = { ...was, input: e.payload.input }; return { ...t, blocks }; }
      const ahead = t.allowedAhead?.includes(e.payload.toolUseId) ?? false;
      blocks.push({ kind: "tool", toolUseId: e.payload.toolUseId, name: e.payload.name, input: e.payload.input, ...(e.payload.parentToolUseId ? { parentToolUseId: e.payload.parentToolUseId } : {}),
        ...(e.payload.kind ? { toolKind: e.payload.kind } : {}), ...(e.payload.paths?.length ? { paths: e.payload.paths } : {}), ...(ahead ? { ranUnasked: true as const } : {}), result: null, ts: e.ts });
      return ahead ? { ...t, blocks, allowedAhead: t.allowedAhead!.filter((id) => id !== e.payload.toolUseId) } : { ...t, blocks };
    }
    case "tool_result": {
      const settle = (b: ToolBlock): ToolBlock => ({ ...b, result: { content: agentReportOf(b.name, e.payload.content), isError: e.payload.isError, ...(e.payload.patch ? { patch: e.payload.patch } : {}), ...(e.payload.images?.length ? { images: e.payload.images } : {}) }, ...(e.payload.view ? { view: e.payload.view } : {}),
        // Never over a background agent's stop, which can land first: that is when it really ended.
        ...(b.endedAt === undefined ? { endedAt: e.ts } : {}) });
      const i = findLast(blocks, (b) => b.kind === "tool" && b.toolUseId === e.payload.toolUseId);
      const b = i >= 0 ? blocks[i] : undefined;
      if (b && b.kind === "tool") blocks[i] = settle(b);
      else return settleEarlierAgent({ ...t, blocks }, e.payload.toolUseId, settle);
      return { ...t, blocks };
    }
    /* A background sub-agent started or stopped. Folded onto the LAUNCHING call's block, which is
       where the dock reads it from and where the transcript already shows the call itself.
       A notification naming a call this transcript has never seen is dropped on the floor rather
       than pushing a block of its own: the row it would create has no label, no start time and
       nothing to open, and inventing one out of an unattributable message is how a stray `<task-
       notification>` in some quoted text becomes a phantom agent. */
    case "background_task": {
      // A stop only ever settles a call this transcript watched START. The harness notifies about
      // every task it finishes, including the shell commands a sub-agent runs inside itself, and
      // those arrive naming a real `tool_use_id` — the Bash call's. Marking that block `stopped`
      // would be recording an agent's end on a call that never had an agent behind it.
      const settle = (b: ToolBlock): ToolBlock => e.payload.status === "stopped" && b.background !== "running" ? b
        : { ...b, background: e.payload.status, ...(e.payload.status === "stopped" ? { endedAt: e.ts } : {}), ...(e.payload.outcome === "stopped" ? { cutOff: true as const } : {}) };
      const i = findLast(blocks, (b) => b.kind === "tool" && b.toolUseId === e.payload.toolUseId);
      const b = i >= 0 ? blocks[i] : undefined;
      if (!b || b.kind !== "tool") return settleEarlierAgent(t, e.payload.toolUseId, settle);
      const settled = settle(b);
      if (settled === b) return t;
      blocks[i] = settled;
      return { ...t, blocks };
    }
    case "permission_request": {
      const asked = blocks.findLast((b): b is ToolBlock => b.kind === "tool" && b.result === null && asksAbout(b, e.payload));
      const toolKind = asked?.toolKind;
      const p: PendingPermission = { requestId: e.payload.requestId, toolName: e.payload.toolName, input: e.payload.input, title: e.payload.title, ...(e.payload.ask ? { ask: e.payload.ask } : {}), ...(toolKind ? { toolKind } : {}), ...(e.payload.reason ? { reason: e.payload.reason } : {}), ...(e.payload.writeRoot ? { writeRoot: e.payload.writeRoot } : {}) };
      const card = questionOf(e.payload);
      if (card && !blocks.some((b) => b.kind === "question" && b.requestId === p.requestId)) {
        const question: Block = { kind: "question", requestId: p.requestId, card, input: e.payload.input, ts: e.ts };
        const i = findLast(blocks, (b) => b.kind === "tool" && b.result === null && ASKING_TOOL.test(b.name) && sameInput(b.input, e.payload.input));
        const asked = i >= 0 ? blocks[i] : undefined;
        if (asked && asked.kind === "tool") blocks[i] = { ...question, toolUseId: asked.toolUseId, ts: asked.ts };
        else blocks.push(question);
      }
      return { ...t, blocks, pendingPermissions: [...t.pendingPermissions.filter((x) => x.requestId !== p.requestId), p] };
    }
    case "permission_response": {
      const unasked = e.payload.fullAccess?.toolUseId;
      if (unasked) {
        const i = findLast(blocks, (b) => b.kind === "tool" && b.toolUseId === unasked);
        const b = i >= 0 ? blocks[i] : undefined;
        if (b?.kind !== "tool") return { ...t, allowedAhead: [...(t.allowedAhead ?? []), unasked] };
        blocks[i] = { ...b, ranUnasked: true };
        return { ...t, blocks };
      }
      const by = e.payload.answeredBy?.kind === "lead"
        ? { answeredByLead: { title: e.payload.answeredBy.title, ...(e.payload.answeredBy.note ? { note: e.payload.answeredBy.note } : {}), decision: e.payload.decision } }
        : {};
      const q = findLast(blocks, (b) => b.kind === "question" && b.requestId === e.payload.requestId);
      const asked = q >= 0 ? blocks[q] : undefined;
      if (asked && asked.kind === "question") blocks[q] = { ...asked, decision: e.payload.decision, ...(e.payload.answers ? { answers: e.payload.answers } : {}), ...by };
      const pending = t.pendingPermissions.find((p) => p.requestId === e.payload.requestId);
      const call = by.answeredByLead && !asked && pending ? findLast(blocks, (b) => b.kind === "tool" && b.result === null && asksAbout(b, pending)) : -1;
      if (call >= 0) blocks[call] = { ...(blocks[call] as ToolBlock), ...by };
      if (!t.pendingPermissions.some((p) => p.requestId === e.payload.requestId)) return asked ? { ...t, blocks } : t;
      return { ...t, blocks, pendingPermissions: t.pendingPermissions.filter((p) => p.requestId !== e.payload.requestId) };
    }
    // A failure and the recovery from it are ONE thing, and only one of them should be on screen.
    //
    // The events are all persisted — the record stays complete, and a bug report still has the
    // harness's own words. What changes is which of them the transcript draws, because "the agent
    // hit its usage limit" printed as a red alert directly above "Claude hit its usage limit,
    // continuing on Codex" tells the reader twice, and the first telling says the turn failed when
    // it did not.
    //
    // The three cases, and why the pair below is symmetric rather than one-directional:
    //   error → retrying   the wait supersedes the failure
    //   error → handoff    the seam supersedes the failure
    //   retrying → error   the ladder ran out; the failure supersedes the wait, and is final
    case "error":
      return { ...t, blocks: [...dropPending(blocks),
        { kind: "error", message: e.payload.message, ...(e.payload.fix ? { fix: e.payload.fix } : {}),
          ...(e.payload.accounts?.length ? { accounts: e.payload.accounts } : {}), ts: e.ts }] };
    case "handoff":
      return { ...t, blocks: [...dropPending(blocks),
        { kind: "handoff", from: e.payload.from, to: e.payload.to, note: e.payload.note, attempt: e.payload.attempt,
          ...(e.payload.summaryPath ? { summaryPath: e.payload.summaryPath } : {}), ts: e.ts }] };
    case "design_edit":
      return { ...t, blocks: [...blocks, { kind: "design_edit", label: e.payload.label, element: e.payload.element, file: e.payload.file, changes: e.payload.changes, ts: e.ts }] };
    case "context_reset":
      return { ...t, blocks: [...dropPending(blocks),
        { kind: "context_reset", note: e.payload.note, reason: e.payload.reason, ts: e.ts }] };
    case "access_changed": {
      const p = e.payload;
      const earlier = blocks.map((b) => (b.kind === "access_changed" && b.teammateId === p.teammateId && b.latest ? { ...b, latest: false } : b));
      return { ...t, blocks: [...earlier, { kind: "access_changed", teammateId: p.teammateId, handle: p.handle, by: p.by, from: p.from, to: p.to, note: p.note, latest: true, ts: e.ts }] };
    }
    case "space_made":
      return { ...t, blocks: [...blocks, { kind: "space_made", spaceId: e.payload.spaceId, name: e.payload.name, note: e.payload.note, ts: e.ts }] };
    case "signin_filled":
      return { ...t, blocks: [...blocks, { kind: "signin_filled", note: e.payload.note, ts: e.ts }] };
    case "retrying": {
      // Replace rather than stack: attempt 2 says what attempt 1 said, one number later, and a
      // transcript that keeps both is a transcript reporting the wait instead of the work.
      return { ...t, blocks: [...dropPending(blocks),
        { kind: "retrying", reason: e.payload.reason, attempt: e.payload.attempt, waitMs: e.payload.waitMs, ts: e.ts }] };
    }
    case "plan": {
      const i = findLast(blocks, (b) => b.kind === "plan" && b.planId === e.payload.planId);
      const block: Block = {
        kind: "plan", planId: e.payload.planId,
        ...(e.payload.text ? { text: e.payload.text } : {}),
        ...(e.payload.steps ? { steps: e.payload.steps } : {}),
        ts: i >= 0 ? blocks[i]!.ts : e.ts,
      };
      if (i >= 0) blocks[i] = block; else blocks.push(block);
      return { ...t, blocks };
    }
    // Append-only, so the last verdict for a message wins and a retraction is a `null` rating
    // rather than a row going away — the log records the reader changing their mind, not just
    // where they landed.
    // Last one wins, and only forwards. Events replay in seq order on load, but a summary generated
    // for an older transcript can still land LATE — the call takes seconds and a fast turn can settle
    // under it — and overwriting a newer account with an older one would make the line go backwards
    // in front of the reader.
    case "summary":
      return t.summary && t.summary.throughSeq > e.payload.throughSeq ? t
        : { ...t, summary: { text: e.payload.text, throughSeq: e.payload.throughSeq } };
    /* Same forward-only rule as the summary above it, and for the same reason: a hint generated for
       an earlier turn can land after a newer one on a slow machine, and the newer answer wins. */
    case "prompt_hint":
      return t.promptHint && t.promptHint.throughSeq > e.payload.throughSeq ? t
        : { ...t, promptHint: { text: e.payload.text, throughSeq: e.payload.throughSeq } };
    // Beside the blocks, not among them: it belongs to a run line that is already on screen.
    case "turn_changes":
      return { ...t, changes: { ...t.changes, [e.payload.settledAt]: e.payload } };
    case "files_made":
      return { ...t, made: { ...t.made, [e.payload.settledAt]: e.payload } };
    case "turn_deliverables":
      return { ...t, deliverables: { ...t.deliverables, [e.payload.settledAt]: e.payload } };
    case "feedback": {
      const { [e.payload.messageId]: _prev, ...rest } = t.feedback;
      return { ...t, feedback: e.payload.rating ? { ...rest, [e.payload.messageId]: e.payload.rating } : rest };
    }
    // A plan-quota reading is about the ACCOUNT, not this conversation, and the store folds it into
    // per-agent state off the event stream. The transcript is unchanged by it on purpose: a block
    // saying "weekly window at 78%" would be a sentence nobody said, stuck between two that were.
    case "rate_limit": return t;
    // The progress row is one row: each step replaces the last. How the move ended clears it only when
    // it is the same move, and lands in the transcript as its moved line or failed notice.
    case "moving": return { ...t, move: { moveId: e.payload.moveId, step: e.payload.step } };
    case "moved":
      return { ...t, move: t.move?.moveId === e.payload.moveId ? null : t.move, blocks: [...dropPending(blocks),
        { kind: "moved", from: e.payload.from, to: e.payload.to, conversation: e.payload.conversation, ts: e.ts }] };
    case "move_failed":
      return { ...t, move: t.move?.moveId === e.payload.moveId ? null : t.move, blocks: [...blocks, { kind: "move_failed", step: e.payload.step, reason: e.payload.reason, from: e.payload.from, note: e.payload.note, ts: e.ts }] };
    // The four numbers are replaced wholesale; the context measurement is CARRIED when the new event
    // does not state one. Not staleness — occupancy does not reset between turns, so the last
    // measurement is still the last true thing known about this window, and the adapter restates the
    // event a beat later with the answer (claude-adapter.ts `reportContextUsage`). Blanking the ring
    // in that gap would flicker it off and on again after every single turn.
    case "usage": {
      const carry = e.payload.contextTokens === undefined && t.usage.contextTokens !== undefined
        ? { contextTokens: t.usage.contextTokens, ...(t.usage.contextWindow === undefined ? {} : { contextWindow: t.usage.contextWindow }) }
        : {};
      return { ...t, usage: { ...e.payload, ...carry } };
    }
    // The seam, and the meter's answer for why it just fell. `postTokens` is what the window holds
    // now, so the ring stops reading the pre-compaction figure the moment the boundary lands rather
    // than at the end of the next turn — which on a long turn is minutes of a meter known to be wrong.
    case "compacted": {
      const post = e.payload.postTokens;
      return { ...t,
        blocks: [...dropPending(blocks), { kind: "compacted", preTokens: e.payload.preTokens, ...(post === undefined ? {} : { postTokens: post }), ts: e.ts }],
        usage: post === undefined ? t.usage : { ...t.usage, contextTokens: post } };
    }
    // Replaced, not merged — with one exception, and the exception is the point.
    //
    // A resume sends a fresh handshake under a new `providerSessionId`, and the Claude adapter
    // restates the whole record when it learns whether the model can run fast mode; in both cases
    // the newer event is the more complete description of the same session.
    //
    // `supportsFastMode` is the exception because it is a fact about the MODEL, not about this
    // handshake, and it is learned a `supportedModels()` round trip LATE — after the init that
    // triggered it. Every later plain handshake (a resume, the next query's own init) would replace
    // that hard-won answer with silence, and the prompter's Speed control would disappear mid-session
    // for no reason the user could see: the "shows up occasionally" this fixes. So the answer
    // survives a restatement of the SAME model, and only that — on a different model it describes
    // something else and has to be earned again.
    //
    // `??` and not `||`: `false` is an answer ("this model cannot"), and the switch stays hidden on
    // it just as it does on silence — but it must not be mistaken for "not stated" and re-inherited
    // from the model before it.
    //
    // Claude's two answers about Ultra arrive the same way, a `get_settings` round trip late, and are
    // kept the same way.
    case "init": {
      const sameModel = t.init?.model === e.payload.model;
      const fast = e.payload.supportsFastMode ?? (sameModel ? t.init?.supportsFastMode : undefined);
      const ultracodeAvailable = e.payload.ultracodeAvailable ?? (sameModel ? t.init?.ultracodeAvailable : undefined);
      const ultracodeApplied = e.payload.ultracodeApplied ?? (sameModel ? t.init?.ultracodeApplied : undefined);
      return { ...t, init: { model: e.payload.model, tools: e.payload.tools, providerSessionId: e.payload.providerSessionId,
        ...(e.payload.availableModes ? { availableModes: e.payload.availableModes } : {}),
        ...(e.payload.efforts ? { efforts: e.payload.efforts, ...(e.payload.defaultEffort ? { defaultEffort: e.payload.defaultEffort } : {}) } : {}),
        ...(fast === undefined ? {} : { supportsFastMode: fast }),
        ...(ultracodeAvailable === undefined ? {} : { ultracodeAvailable }),
        ...(ultracodeApplied === undefined ? {} : { ultracodeApplied }) } };
    }
    case "status": {
      const run = t.run;
      switch (e.payload.status) {
        // A second `running` inside an open run is ordinary — the user queued another message, or the
        // adapter re-announced it as the last permission cleared — and must NOT restart the clock.
        case "running":
          if (!run) return { ...t, run: { startedAt: e.ts, waitedMs: 0, waitingSince: null,
            ...(e.payload.runLabelPool === undefined ? {} : { runLabelPool: e.payload.runLabelPool }) } };
          if (run.waitingSince === null) return t;
          return { ...t, run: { ...run, waitedMs: run.waitedMs + (e.ts - run.waitingSince), waitingSince: null } };
        case "waiting_permission":
          if (!run || run.waitingSince !== null) return t;
          return { ...t, run: { ...run, waitingSince: e.ts } };
        // idle / error / ended all settle the run. Each also arrives with no run open — an adapter
        // announces `idle` when it boots and `ended` after the `idle` that closed the last turn — and
        // there the event is nothing: no clock was started, so there is no span to report. Unless the
        // turn produced something without ever starting one (`unsettledTurn`), which still gets its
        // line, dated at the last thing it produced rather than at whenever the adapter went quiet.
        default: {
          if (!run) {
            const open = unsettledTurn(t.blocks);
            if (!open) return t;
            blocks.splice(t.blocks.length, 0, derivedRun(open, open.lastTs));
            return { ...t, blocks };
          }
          const waited = run.waitedMs + (run.waitingSince === null ? 0 : e.ts - run.waitingSince);
          // A stop wins over a failure: the harness's diagnostic for a cancelled turn is about the
          // API call it cut short, and the reader pressed stop — that is what the line has to say.
          const failed = e.payload.status === "error" || last?.kind === "error";
          blocks.push({ kind: "run", ms: Math.max(0, e.ts - run.startedAt - waited), startedAt: run.startedAt, ts: e.ts,
            ...(run.runLabelPool === undefined ? {} : { runLabelPool: run.runLabelPool }),
            ...(e.payload.interrupted ? { stopped: true } : failed ? { failed: true } : {}) });
          return { ...t, blocks, run: null };
        }
      }
    }
  }
}

/**
 * An earlier stretch of the log put in front of the transcript already built from what followed it.
 *
 * `older` is that stretch reduced on its own, from a turn's first prompt to the prompt `newer` starts
 * on, so every call and its result are on the same side of the seam. What only the newer side can
 * know — usage, the model, the run in flight, open permissions, the written summary — is the newer
 * side's. What is keyed to a turn (verdicts, measured changes, files made) is the union of both. The
 * last turn of `older` is closed the way `newer`'s first prompt would have closed it, had it been
 * reduced in one pass.
 */
export function prependTranscript(older: Transcript, newer: Transcript, earlier: Earlier | undefined): Transcript {
  const open = older.run ? null : unsettledTurn(older.blocks);
  // A harness agent read ahead (`earlierAgents`) now has its call in the stretch drawn. Its read-ahead
  // block is the one that knows how it ended: its result or stop may lie on the newer side of the seam.
  const ahead = new Map(newer.earlierAgents?.map((b) => [b.toolUseId, b]));
  const olderBlocks = ahead.size === 0 ? older.blocks : older.blocks.map((b) => (b.kind === "tool" && ahead.get(b.toolUseId)) || b);
  const front = open ? [...olderBlocks, derivedRun(open, open.lastTs)] : olderBlocks;
  const held = new Set(olderBlocks.map((b) => b.kind === "tool" ? b.toolUseId : null));
  const { earlier: _loaded, earlierAgents, ...rest } = newer;
  const changes = older.changes || newer.changes ? { changes: { ...older.changes, ...newer.changes } } : {};
  const made = older.made || newer.made ? { made: { ...older.made, ...newer.made } } : {};
  return {
    ...rest, ...changes, ...made,
    blocks: [...front, ...newer.blocks],
    base: (newer.base ?? 0) - front.length,
    feedback: { ...older.feedback, ...newer.feedback },
    ...(earlier === undefined ? {} : { earlier }),
    ...(earlierAgents ? { earlierAgents: earlierAgents.filter((b) => !held.has(b.toolUseId)) } : {}),
  };
}

/** Claude CLI 2.1.354 opens an Agent call's result with a `<tools-used-before-summary>` line that is
 *  for the model, not the reader. Dropped here, as the result is folded, so a stored session and a live
 *  one read alike; the parent agent still receives the text as the CLI sent it. Only the very start. */
const TOOLS_USED_HEAD = /^\s*<tools-used-before-summary>[^<]*<\/tools-used-before-summary>\s*/;
function agentReportOf(toolName: string, content: string): string {
  return (HARNESS_AGENT_TOOLS as readonly string[]).includes(bareToolName(toolName)) ? content.replace(TOOLS_USED_HEAD, "") : content;
}

/** Settle a call the transcript's blocks do not hold when it is one of its `earlierAgents`. */
function settleEarlierAgent(t: Transcript, toolUseId: string, settle: (b: ToolBlock) => ToolBlock): Transcript {
  const at = t.earlierAgents?.findIndex((b) => b.toolUseId === toolUseId) ?? -1;
  if (at < 0) return t;
  return { ...t, earlierAgents: t.earlierAgents!.map((b, i) => (i === at ? settle(b) : b)) };
}

// Wrapped rather than passed directly: `reduce` hands its callback an index as the third argument,
// which would land on `markUnseen` and mark whichever event happened to be at a truthy position.
export const reduceAll = (events: SessionEvent[], start = emptyTranscript()): Transcript =>
  events.reduce((t, e) => reduceTranscript(t, e), start);
