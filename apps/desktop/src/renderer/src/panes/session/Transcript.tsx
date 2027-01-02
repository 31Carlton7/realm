import { Icon, TeammateIcon } from "@realm/ui";
import { Fragment, memo, startTransition, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { type ChipRun, moveFailedSentence, movedSentence, mediaCandidatesIn, teammateWords, type MentionRef, type SessionMode, type Teammate, type SessionStatus, type AskAnswers, type Asker, type Checkpoint, type TurnChanges, type DelegationGroup } from "@realm/contracts";
import { AccessLine } from "./AccessLine";
import { DesignEditLines } from "./DesignEditLines";
import { SpaceMadeLine } from "./SpaceMadeLine";
import { AttachmentTile } from "./AttachmentTile";
import { UserTabs } from "./TabCards";
import { CommandCopy } from "../../components/CommandCopy";
import { rpc } from "../../rpc/client";
import { useAppStoreMaybe, type AppState, type PermissionDecision } from "../../state/store";
import { useOpenViewer } from "../../components/viewer/open";
import { Markdown } from "./Markdown";
import { MessageActions } from "./MessageActions";
import { SelectionBar } from "./SelectionBar";
import { MessageSources } from "./MessageSources";
import { sourcesFor, type Source } from "./message-sources";
import { PendingRequest } from "./PendingRequest";
import { TerminalPermission, inlineChoices } from "./TerminalPermission";
import { PlanCard } from "./PlanCard";
import { AnsweredQuestion } from "./QuestionCard";
import { ToolChanges } from "./rich/ToolViews";
import { AgentViewMessage } from "./rich/ui-block-md";
import { DrawnToolSteps, ToolCard, ToolCwd, ToolGroup, ToolWaiting, SubagentToolLedger } from "./ToolCard";
import { ThoughtBlock } from "./ThoughtBlock";
import { joinThoughts, withItsThought, type Joined } from "./thought-items";
import { isDelegationLine, LeadSessionContext } from "./DelegationLine";
import { DelegationGroupCard, delegationGroupSize, type GroupCardActions } from "./DelegationGroupCard";
import { DelegationWaitInline, DelegationWaitTray } from "./DelegationWaitTray";
import { TeammateCallsContext } from "./TeammateCallLine";
import { NO_HANDLES, TeammateMentions, sameMark, teammateHandles } from "./teammate-mentions";
import { markUserTokens, tokenRun } from "./user-text";
import { formatDuration, groupDelegationStarts, groupTranscript, newestTeammateCalls, withEnter } from "./tool-group";
import { blockKey, creditOf, goalTurnLabel, lastUserMessage, waitingToolIds, type Block, type PendingPermission, type Rating, type Transcript as TranscriptModel, type UserBlock } from "./transcript-model";
import { dateFormat, stampLabel, stampTitle, useNow } from "./timestamps";
import { touchedFiles, type FileLinkContext } from "./file-links";
import { MadeInTurn } from "../../components/file-card/MadeInTurn";
import type { CardSpace } from "../../components/file-card/DeliverableCard";
import { EditSummary } from "./EditSummary";
import { turnEdits, undoOffer, type TurnEdits } from "./turn-edits";
import { useDissolve, useEdgeBlur } from "../../components/ScrollFades";
import { runLabelFor, type RunLabel } from "./run-label";
import { formatTokens } from "./SessionUsage";
import { Finding, Fold, useFinding } from "../../find/fold";
import { createEnterTracker } from "./transcript-enter";
import { TranscriptSummary } from "./TranscriptSummary";
import { ReportFold } from "../agents-tab/ReportFold";
import { MoveProgress, moveStepLabel } from "./MoveProgress";
import { moveFailureReason, moveLeftAsItWas } from "./move-place";
import { MediaStrip } from "./media/MediaView";
import { useMediaFiles } from "./media/use-media";
import { NEAR_END_PX, SETTLE_MS, applyScrollTop, markOf, recallScroll, rememberScroll, type ScrollMark } from "../scroll-memory";
import { ScrollTrack } from "./ScrollTrack";
import { samePrompts, trackPrompts, type TrackPrompt } from "./scroll-track";
import type { SessionSubagent } from "./session-subagents";
import { landPrompt, landingInset, reserveLandingRoom } from "./transcript-landing";
import { prefersReducedMotion } from "../../reduced-motion";
import { TerminalHead, TerminalLines } from "./TerminalTranscript";
import { useLeavingRequests } from "./leaving-requests";
import { skipRowsWhileWidthMoves, type WidthSkip } from "./width-skip";
import { isPermissionCard } from "./PendingRequest";
import { followHold } from "./follow-hold";
import { mergeBackNote, type MergeBackNote } from "./merge-back";

/** Permission cards share the blocks' key space; the prefix keeps a requestId from colliding with one. */
const permKey = (requestId: string) => `perm:${requestId}`;
/** Answered cards still folding out of the column. */
const LEAVING_ROWS = ":scope > .pending-request[data-leaving]";
/** Cards still asking for an answer. */
const ASKING_ROWS = ":scope > .pending-request:not([data-leaving])";
/** The rows drawn after one: the working line, the closing line. */
const UNDER_LEAVING = `${LEAVING_ROWS} ~ :not(.pending-request)`;

/**
 * How much of a long transcript is drawn: the newest WINDOW_BLOCKS blocks, and EARLIER_BLOCKS more
 * each time the reader asks for earlier ones (FILL_BLOCKS at a time as they scroll up).
 *
 * Every block on screen is work on every event — each streamed word re-renders the column, and the
 * per-message passes (sources, the enter tracker, the scroll track) walk what is drawn. A session a
 * few weeks long is tens of thousands of blocks: drawn whole, the column was ~70,000 nodes, opening it
 * took four seconds, and a reply streaming into it held frames for 400ms at a time. A window keeps
 * that cost the size of the window, whatever the length of the session. Earlier turns come back as the
 * reader scrolls up to them, the way a chat app loads its history.
 */
export const WINDOW_BLOCKS = 400;
export const EARLIER_BLOCKS = 400;
/** How far before the cut the window may reach to open on a prompt rather than mid-answer. */
const SNAP_BLOCKS = 200;
/**
 * A pane opening on the end of its log (`stage`) draws about a screenful in its first frame, from the
 * prompt before it when one is that close again (so its first run is drawn whole), and then the rest
 * of its window above the reader, FILL_BLOCKS a frame. Drawn whole, a window of a few hundred tool
 * runs and answers held the switch to it for most of a second.
 */
export const FIRST_BLOCKS = 30;
export const FILL_BLOCKS = 60;

/** Where the drawn part of a transcript starts, aiming for `want` blocks: on the prompt just before
 *  the cut when there is one within `snap` of it, so the window opens on a question rather than
 *  mid-answer. */
export function windowStart(blocks: readonly Block[], want = WINDOW_BLOCKS, end = blocks.length, snap = SNAP_BLOCKS): number {
  if (end <= want) return 0;
  const cut = end - want;
  for (let i = cut; i >= Math.max(0, cut - snap); i--) if (blocks[i]!.kind === "user") return i;
  return withItsThought(blocks, cut);
}
/** A turn's edit card, keyed off the run line it sits above. */
const editKey = (runKey: string) => `edit:${runKey}`;
/** A turn's measured changes, listed the way its card lists them (in the order the turn edited
 *  them), so Review opens on the files in the order the reader just read them. */
const inCardOrder = (c: TurnChanges, card: TurnEdits): TurnChanges => {
  const byPath = new Map(c.files.map((f) => [f.path, f]));
  return { ...c, files: card.files.map((f) => byPath.get(f.shown)).filter((f): f is TurnChanges["files"][number] => f !== undefined) };
};

/**
 * What a settled turn's line says about it. The run's own verb in the past tense — "Simmered for 4s"
 * under the "Simmering…" the reader was watching — except where that would misreport the turn: one
 * the user stopped, one that failed, and one measured from the outside because it never reported
 * running, which has no verb of its own to settle into.
 */
function runSummary(b: Extract<Block, { kind: "run" }>, eggs: boolean, packLabels: readonly RunLabel[]): string {
  const took = formatDuration(b.ms);
  if (b.stopped) return `Stopped after ${took}`;
  if (b.failed) return `Failed after ${took}`;
  if (b.derived) return `Worked for ${took}`;
  return `${runLabelFor(b.startedAt, undefined, eggs, packLabels, b.runLabelPool).past} for ${took}`;
}

/** Stable empty default: a fresh array per render would re-run the label memo every keystroke. */
const NO_PACK_LABELS: readonly RunLabel[] = [];
const NO_MENTIONS: readonly string[] = [];
const NO_APP_ICONS: Readonly<Record<string, string | null>> = {};
const NO_SOURCES: readonly Source[] = [];
const NO_PROMPTS: readonly TrackPrompt[] = [];
const NO_SAVED: readonly number[] = [];
const NO_WAITING: ReadonlySet<string> = new Set();

/** An error that is a sentence — "The agent's CLI exited before it answered." — rather than captured
 *  output: one line, opening on a capital and closing on a stop, with nothing in it shaped like a
 *  stack frame or a `Error:` prefix. Exported for the test. */
export const isProseError = (text: string): boolean =>
  !text.includes("\n") && /^[A-Z][a-z']/.test(text) && /[.!?]$/.test(text) && !/^\w*(Error|Exception)\b|\bat \S+:\d+/.test(text);

/** An error's own words, capped, in a box that dissolves at an end once there is more of them. A
 *  sentence is set as the sentence it is; only real output — stderr, a stack — keeps the mono box. */
function ErrorText({ text }: { text: string }) {
  const box = useRef<HTMLPreElement>(null);
  useDissolve(box);
  if (isProseError(text)) return <p className="msg-error-text">{text}</p>;
  return <pre ref={box}>{text}</pre>;
}

/**
 * A turn goal mode started, in the log: one line, and the prompt behind it.
 *
 * Nobody typed this, so it is attributed like a peer session's question — a reader who came away
 * believing they had asked for it would be reading their own log wrong.
 *
 * Shut by default, and that is the whole reason this is a component rather than another bubble. The
 * continuation is five paragraphs of instructions, it is nearly identical every turn, and it is
 * derived from an objective that is already on screen in the prompter's strip. Drawn open, a goal
 * that ran ten turns would be ninety percent boilerplate with the work buried in it. It is still
 * HERE — what the agent was handed is a fact about the run, and a log that hid it would be lying by
 * omission — it is just not the loudest thing in the column.
 */
function GoalTurn({ kind, text }: { kind: "continuation" | "budget"; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="msg-user-from msg-goal-turn" aria-expanded={open} onClick={() => setOpen(!open)}>
        {goalTurnLabel(kind)}
        <Icon name="chevronRight" size={12} className="msg-goal-caret" />
      </button>
      <Fold open={open} onOpen={() => setOpen(true)}><div className="msg-user msg-goal-prompt">{text}</div></Fold>
    </>
  );
}

/** What a click on a token opens, or null when it names nothing that can be opened: a picked page
 *  element, or an app the message granted computer use for. */
function useTokenOpen(onOpenSubagent: ((childId: string) => void) | undefined) {
  const store = useAppStoreMaybe();
  const openViewer = useOpenViewer();
  return useCallback((run: ChipRun, ref: MentionRef | null): (() => void) | null => {
    // Each opener reads the store when it is pressed, not when the message was drawn.
    const act = (go: (st: AppState) => Promise<unknown>) =>
      store ? () => { const st = store.getState(); st.run(() => go(st)); } : null;
    if (run.chip?.kind === "mention") return act((st) => st.openSkillPage(run.text.slice(1)));
    if (!ref) return null;
    if (ref.kind === "file" || ref.kind === "library") return openViewer ? () => openViewer({ files: [{ path: ref.path, name: ref.label }] }) : null;
    if (ref.kind === "agent") return onOpenSubagent ? () => onOpenSubagent(ref.sessionId) : null;
    if (ref.kind === "role") {
      const { sessionId, childId } = ref;
      if (sessionId) return act((st) => st.peekSession(sessionId));
      if (childId && onOpenSubagent) return () => onOpenSubagent(childId);
    }
    return null;
  }, [store, openViewer, onOpenSubagent]);
}

/** A token in the log. With somewhere to go it is a link there, opened by a click or Return; without,
 *  it is only its tone. */
function Token({ open, children, ...attrs }: { open: (() => void) | null; children: ReactNode; title?: string; "data-kind": string }) {
  if (!open) return <span className="msg-token" {...attrs}>{children}</span>;
  return (
    <span className="msg-token" {...attrs} role="link" tabIndex={0} onClick={open}
      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); open(); } }}>{children}</span>
  );
}

/** A fork's or side chat's result brought back: one line, which unfolds to the whole note. */
function MergeBackTurn({ note }: { note: MergeBackNote }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="msg-user-from msg-goal-turn msg-merge-line" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="msg-merge-text">From {note.what} {note.title}: {note.firstLine}</span>
        <Icon name="chevronRight" size={12} className="msg-goal-caret" />
      </button>
      {open && <div className="msg-user msg-goal-prompt" data-selectable>{note.note}</div>}
    </>
  );
}

/** The session that asked a question, as a token that opens it beside this one. */
function AskerToken({ from }: { from: { sessionId: string; title: string } }) {
  const store = useAppStoreMaybe();
  const open = store ? () => { const st = store.getState(); st.run(() => st.peekSession(from.sessionId)); } : null;
  return (
    <Token data-kind="session" title="Open beside this one" open={open}>
      <span className="msg-token-name">{from.title}</span>
    </Token>
  );
}

/**
 * A user message's text, rendered as markdown with what it names drawn as tokens.
 *
 * A token is the prompter's chip at rest: its mark and its name in the accent ink, a weight up from
 * the words round it, and no fill (the owner, 12-05). One that points somewhere is a link to it, and
 * its name underlines under the pointer or the keyboard; one that does not is only its tone.
 *
 * The text is drawn as a reply is: quotes, lists, code and links (the owner, 12-29: a sent quote
 * read as raw `>` and `**`). It was plain text with its markers showing, to show the words in the
 * record unchanged; the record still is: Copy and Quote take the text as typed, and the agent was sent
 * exactly that. Line breaks are kept and a tag typed is shown as typed, since nobody writes either
 * meaning it to vanish. Tokens are found in the rendered text, never inside code or a link.
 *
 * A mention is recognised against the LIVE library, exactly as the composer recognises it, so a skill
 * deleted since the message was sent goes back to being the `@name` the user typed — which is also
 * what the agent was told, the server having failed to resolve it too.
 */
function UserText({ text, mentionIds, refs, appIcons, onOpenSubagent }: { text: string; mentionIds: readonly string[]; refs?: readonly MentionRef[]; appIcons: Readonly<Record<string, string | null>>; onOpenSubagent?: (childId: string) => void }) {
  const byLabel = useMemo(() => new Map((refs ?? []).map((r) => [r.label, r])), [refs]);
  const handles = useContext(TeammateMentions);
  const openerFor = useTokenOpen(onOpenSubagent);
  const mark = useCallback((html: string) => markUserTokens(html, {
    mentionIds, refs: byLabel, appIcons, handles, opens: (run, ref) => openerFor(run, ref) !== null,
  }), [mentionIds, byLabel, appIcons, handles, openerFor]);
  const openToken = useCallback((at: EventTarget) => {
    const raw = at instanceof Element ? at.closest("[data-chip]")?.getAttribute("data-chip") : null;
    const found = raw ? tokenRun(raw, { mentionIds, refs: byLabel }) : null;
    const open = found && openerFor(found.run, found.ref);
    open?.();
    return !!open;
  }, [mentionIds, byLabel, openerFor]);
  return <Markdown className="msg-user" text={text} typed mark={mark} openToken={openToken} />;
}

/**
 * The tiles above a user message. Each opens in the media viewer on click, with the message's other
 * files beside it.
 *
 * A screenshot was already visible as a 56px thumbnail, which answers "did I attach the right file"
 * and nothing else; a video attachment could not be played at all. Both are files the user chose,
 * so both are files they should be able to look at without leaving for Finder — and a PDF too, in
 * macOS's own render of it, with the session's prompter under it to ask about it.
 */
function UserAttachments({ attachments }: { attachments: readonly { path: string; mime: string }[] }) {
  return (
    <ul className="msg-user-files" aria-label="Attached files">
      {attachments.map((a) => <li key={a.path}><AttachmentTile path={a.path} mime={a.mime} siblings={attachments} /></li>)}
    </ul>
  );
}

/**
 * An assistant message, plus whatever media it is pointing at.
 *
 * The strip is deliberately NOT part of the markdown. A message that says "the three videos are in
 * `~/Desktop/mockups/`" and lists their names has embedded nothing — there is no `![](…)` to fill —
 * but it is unmistakably telling the reader to go and look, and having to leave for Finder to find
 * out whether the render is any good is the gap this closes.
 *
 * Nothing is drawn while the message is still streaming. Half a path is a different path, and a
 * strip that appeared, changed and disappeared as the sentence completed would be worse than one
 * that waits for the full stop.
 */
const AssistantMessage = memo(function AssistantMessage({ text, streaming, seq, enter, cwd, actions, hover = false, quote, onPath, sources = NO_SOURCES, fileLinks, place = null }: {
  /** The session and message this reply is, so a view in it keeps its state. */
  place?: { sessionId: string; messageId: string } | null;
  text: string; streaming: boolean; seq?: number; enter: boolean; cwd: string | null;
  /** The checkout, for the files this message names — handed over only once it has finished, for
   *  the media strip's reason: half a path is a different path. */
  fileLinks?: FileLinkContext;
  /** A file path in the prose was clicked. Absent in the read-only mounts, which leave paths as
   *  plain text rather than drawing a control that opens nothing. */
  onPath?: (path: string, at: HTMLElement) => void;
  /** Draw the action row under the newest answer when no edit summary follows it. */
  actions?: ReactNode;
  /** Every other finished message keeps Copy and Quote in a row shown while it is pointed at. */
  hover?: boolean;
  /** Put a message in the prompter as a quote. Absent in the read-only mounts. */
  quote?: (text: string) => void;
  /** The pages this turn actually fetched. Empty for the overwhelming majority of messages, which
   *  is the honest answer: an agent that ran no fetch tool read nothing to cite. */
  sources?: readonly Source[];
}) {
  const candidates = useMemo(() => (streaming ? [] : mediaCandidatesIn(text, cwd)), [streaming, text, cwd]);
  const files = useMediaFiles(candidates);
  const cite = useMemo(() => sources.map((s) => s.url), [sources]);
  const viewPlace = useMemo(() => place, [place?.sessionId, place?.messageId]);
  return (
    // `data-enter` rides the ROW, not the prose: §6's entrance rule reaches `.transcript-col`'s
    // direct children only, and the message stopped being one the moment it grew a wrapper.
    <div className="msg-assistant-row" data-seq={seq} data-enter={enter || undefined}
      data-hover-actions={(!actions && hover) || undefined}
      data-state={streaming ? "streaming" : "complete"} aria-busy={streaming}>
      <AgentViewMessage.Provider value={viewPlace}>
        <Markdown className="msg-assistant" text={text} cite={cite} onPath={onPath} arrive streaming={streaming} files={streaming ? undefined : fileLinks} views />
      </AgentViewMessage.Provider>
      <MediaStrip files={files} />
      {actions ?? (hover && <MessageActions text={text} hover onQuote={quote && (() => quote(text))} />)}
      {!streaming && sources.length > 0 && <MessageSources sources={sources} />}
    </div>
  );
}, (a, b) => a.text === b.text && a.streaming === b.streaming && a.enter === b.enter && a.cwd === b.cwd
  && a.place?.sessionId === b.place?.sessionId && a.place?.messageId === b.place?.messageId
  && a.actions === b.actions && a.hover === b.hover && a.quote === b.quote && a.onPath === b.onPath && a.fileLinks === b.fileLinks
  // A settled message's sources are found again on every frame of the transcript, as a new array of
  // the same pages: the memo would never hold if it compared them by identity.
  && sameSources(a.sources ?? NO_SOURCES, b.sources ?? NO_SOURCES));

function sameSources(a: readonly Source[], b: readonly Source[]): boolean {
  return a === b || (a.length === b.length && a.every((s, i) => s.url === b[i]!.url));
}

const NO_TEAMMATES: readonly Teammate[] = [];
const NO_GROUPS: readonly DelegationGroup[] = [];

/** What sent a message from a clock. A scheduled task's run is named by its task; a teammate's clock
 *  writes into its chat on its own cadence, so its turn says only that, and when — quietly, since
 *  the clock is the teammate's routine and not news. */
function scheduledLine(s: { task: string; scheduleId?: string }, ts: number): string {
  return s.scheduleId ? `Scheduled · ${dateFormat({ weekday: "short", hour: "numeric", minute: "2-digit" }).format(ts)}` : `Scheduled run · ${s.task}`;
}

/** Who sent a teammate's message: its icon and its name, or the handle the message carried when the
 *  teammate is not one this space holds (archived, say). */
function TeammateSender({ from, fyi, teammates }: { from: { title: string; teammateId?: string }; fyi?: boolean; teammates: readonly Teammate[] }) {
  const t = teammates.find((x) => x.id === from.teammateId);
  return <span className="msg-teammate-head">{t && <TeammateIcon icon={t.icon} size={16} lead={t.lead} />}{fyi ? creditOf({ fyi: true }, from.title) : t?.name ?? from.title}</span>;
}

type ChatItems = Joined<ReturnType<typeof groupDelegationStarts>[number]>[];

function renderTranscriptItems(
  items: ChatItems, viewer: boolean,
  render: (item: ChatItems[number], index: number) => ReactNode,
): ReactNode[] {
  const rendered: ReactNode[] = [];
  const isTool = (item: (typeof items)[number] | undefined) =>
    item?.kind === "group" || item?.kind === "thought" || (item?.kind === "block" && item.block.kind === "tool");
  for (let i = 0; i < items.length;) {
    const item = items[i]!;
    if (!isTool(item)) {
      rendered.push(render(item, i++));
      continue;
    }
    const rows: ReactNode[] = [];
    while (isTool(items[i])) rows.push(render(items[i]!, i++));
    rendered.push(<div className={viewer ? "subagent-tool-ledger" : "tool-ledger"} key={item.key}>{rows}</div>);
  }
  return rendered;
}

/** Reply puts the keyboard in the opened sub-agent's own message field, once the viewer has drawn it. */
function focusSubagentMessage(tries = 10) {
  requestAnimationFrame(() => {
    const field = document.querySelector<HTMLInputElement>(".subagent-view-compose input");
    if (field) field.focus();
    else if (tries > 0) focusSubagentMessage(tries - 1);
  });
}

/** Scrolling message list. Follows the bottom while the reader is near it; otherwise offers a "new messages" pill.
 *  Content lives in a centered 720px `.transcript-col` so messages share rails with the prompter (§4);
 *  the scrollbar stays at the pane edge because `.transcript` itself is the scroller. */
export function Transcript({ transcript, historyPending = false, sessionStatus, onDecide, onRetry, onRate, onPath, visible = true, focused = false, cwd = null, sends = 0, landing, mentionIds = NO_MENTIONS, appIcons = NO_APP_ICONS, onExpandPlan, onImplementWith, mode, eggs = false, packLabels = NO_PACK_LABELS, scrollKey = null, stage = false, sessionId = null, onQuote, checkout = null, turnEditing = null, track = false, saved = NO_SAVED, onSave, reveal = null, onRevealed, onEarlier, requestsOwnEscape = true, brief = null, report = null, afterMessages, workingLine = true, collectedReport, teammates = NO_TEAMMATES, onContinueOn, signInShown = false, agentLabel = "the agent", asker, onCancelMove, delegationGroups = NO_GROUPS, subagents, onOpenSubagent, onRetryReports, agentsBeside = false, onOpenChanges, space, face = "chat", terminalHead = null }: {
  historyPending?: boolean;
  transcript: TranscriptModel; sessionStatus: SessionStatus; /** A promise back is the send: if it fails, the card that left on the press comes back. */
  onDecide: (requestId: string, d: PermissionDecision, answers?: AskAnswers) => unknown; visible?: boolean;
  /** Take the turn a usage limit stopped onto another of the agent's accounts. Absent draws no offer. */
  onContinueOn?: (accountId: string) => void;
  /** The sign-in card stands in for the prompter, so an error's login command would be a second way
   *  to do what the card already does. */
  signInShown?: boolean;
  /** The session's agent by name, for the move's progress row ("Starting Claude"). */
  agentLabel?: string;
  /** Who a permission card says is asking (`sessionAsker`). */
  asker?: Asker;
  /** Stop a move under way (`sessions.cancelMove`). Absent draws no Cancel on the progress row. */
  onCancelMove?: () => void;
  /** A message drawn as something other than its bubble: a sub-agent's first message, which carries
   *  the brief its lead wrote, shown as that brief (the sub-agent viewer's `AskedFor`). Matched on the
   *  message's text; every other message stays the user's bubble. */
  brief?: { text: string; node: ReactNode } | null;
  /** This log is a sub-agent's, and it has ended: its last message is the report its lead collected,
   *  drawn inside the report's fold (`ReportFold`) under the sub-agent's id, as its viewer draws it. */
  report?: { id: string; failed: boolean } | null;
  afterMessages?: ReactNode;
  /** False where the caller says the run's state on a row of its own (the sub-agent viewer's foot row). */
  workingLine?: boolean;
  /** The viewer renders the collected report after the log. Do not repeat its final message. */
  collectedReport?: string | null;
  /** The space's teammates, so a message one of them sent is drawn as from it. */
  teammates?: readonly Teammate[];
  /** Read the log further back than the transcript holds (`transcript.earlier`): the stretch before it,
   *  or back to `throughSeq` — a prompt asked for by its seq. Absent leaves the log where it starts. */
  onEarlier?: (throughSeq?: number) => Promise<void> | void;
  /** Draw the scroll track down the log's left edge (ScrollTrack.tsx) — every session pane's. Off in the
   *  quick chat, whose 380px window is one short exchange with no scrollback to find a place in. */
  track?: boolean;
  /** The turns the reader saved in this log, by their prompts' event seqs — marked on the track. */
  saved?: readonly number[];
  /** Save a turn, or unsave it, from the track. Absent draws no bookmark rather than a dead one. */
  onSave?: (seq: number, saved: boolean) => void;
  /** A prompt the track should go to as soon as it has it, as a pulse, and the word that it did. */
  reveal?: { seq: number; n: number } | null;
  onRevealed?: (n: number) => void;
  /** The session this log is — what a sub-agent's line links back to (its row in this session's
   *  Agents tab). Null in the read-only mounts, where the line reads and links nowhere. */
  sessionId?: string | null;
  delegationGroups?: readonly DelegationGroup[];
  subagents?: readonly SessionSubagent[];
  onOpenSubagent?: (childId: string) => void;
  onRetryReports?: (groupId: string) => void;
  agentsBeside?: boolean;
  /** Hand a plan, or an answer, to other models: the Agents tab, opened with it. Absent in the
   *  read-only mounts, which draw no button for it rather than a dead one. */
  onImplementWith?: (text: string) => void;
  /** The session's checkout and how to open a file in it — what turns a file the prose names into a
   *  link (file-links.ts). Null in the read-only mounts, which leave those names as text. `onOpen`
   *  must be stable: it is part of what every finished message re-checks its links against. */
  checkout?: { root: string; onOpen: (path: string, line: number | null) => void } | null;
  /** The space the session is in, named on the "Made in this turn" row. */
  space?: CardSpace | null;
  /** How the blocks are drawn: as chat, or as a terminal agent's lines (Terminal view). Everything
   *  else here (the scroller, paging, landing, the track, the request cards) is the same for both. */
  face?: "chat" | "terminal";
  /** What Terminal view's head line names beside the checkout: the agent and the branch. */
  terminalHead?: { agent: string; branch: string | null } | null;
  /** What the "Edited N files" cards need beyond the checkout: whose turns these are, every
   *  checkpoint in the checkout (what decides whether Undo is honest), and where Review and Undo go.
   *  Null in the read-only mounts, which draw no card. */
  turnEditing?: { sessionId: string; checkpoints: readonly Checkpoint[] | undefined;
    onReview: (changes: TurnChanges, asked: string | null) => void; onUndo: (checkpointId: string) => void; onFork?: (checkpointId: string) => void } | null;
  /** Ask the last user message again. Offered on the newest assistant message only: "retry" names
   *  the turn that just finished, and a button on message three of forty would silently act on
   *  message forty instead. Absent in the read-only mounts the suite and the fork preview use. */
  onRetry?: () => void;
  /** Open the session's Changes pane: what an edit call's body offers as "Open in Changes". */
  onOpenChanges?: (path: string) => void;
  /** Record what the reader made of one answer, or with null take an earlier verdict back. Absent
   *  means the thumbs are not drawn at all, rather than drawn dead. */
  onRate?: (messageId: string, rating: Rating | null) => void;
  /** Put a passage the reader selected into the prompter as a quote. Absent — the read-only mounts —
   *  leaves the selection bar its Copy button and no Quote, rather than a Quote that does nothing. */
  onQuote?: (text: string) => void;
  /** The pane sits in the focused leaf: the first pending permission card autofocuses (U-H4). */
  focused?: boolean;
  /** False where the surface around the log owns Escape (a sub-agent's viewer, where it means
   *  "back"): the request cards then neither answer on Escape nor offer it as a key. */
  requestsOwnEscape?: boolean;
  /** The session's working directory — the base a message's bare filenames are joined against when
   *  it names no directory of its own. Null in tests and wherever the session is not yet known. */
  cwd?: string | null;
  /** How many messages the prompter below has sent, counted by the pane. Sending is an unambiguous
   *  statement that the bottom is where the reader wants to be, so it re-pins from wherever they had
   *  scrolled to — and because the pin is `atBottom` itself, it holds across the RPC until the
   *  `user_message` block lands, which is what stops a send answering itself with the pill. */
  sends?: number;
  landing?: { prompt: UserBlock; key: string };
  /** Open a file path the agent named. Absent leaves prose paths inert — see `AssistantMessage`. */
  onPath?: (path: string, at: HTMLElement) => void;
  /** Skill ids the space currently offers — what a user bubble's `@name` is recognised against, by
   *  the same scan the composer uses. Empty means nothing chips, which is the honest state for a
   *  session whose agent Realm cannot inject skills into at all. */
  mentionIds?: readonly string[];
  /** App icons by bundle path, for the chips of the apps a message named. Absent draws each with
   *  computer use's pointer instead — the read-only mounts have no icon cache to read. */
  appIcons?: Readonly<Record<string, string | null>>;
  /** Open one plan in full. Absent in the read-only mounts, which have no sheet host to open into,
   *  and the card then draws no Expand button rather than a dead one. */
  onExpandPlan?: (planId: string) => void;
  /** Build / Plan / Ask, as the session is in RIGHT NOW. Only the live shimmer reads it: a run that
   *  has already settled carries no record of the mode it ran under, so labelling the settled line
   *  from the current mode would rename every earlier run the moment the user switches. */
  mode?: SessionMode;
  /** Whether the run labels may name one of Carlton's friends. Unlike `mode` above, this one DOES
   *  reach the settled line: flipping the switch does rename the runs already in the log, but the
   *  alternative renames three runs in four at the moment they settle, which is the pairing the
   *  labels exist to keep. A rare deliberate switch beats a constant broken promise. */
  eggs?: boolean;
  /** Working labels from an unlocked friend pack. They join the egg pool rather than replacing it. */
  packLabels?: readonly RunLabel[];
  /** What this log is, for the scroll memory that survives the unmount a space switch causes — the
   *  session id, from the pane. Null (the default) opts out entirely, which is right for the
   *  read-only mounts: a fork preview and a test are not somebody's place in a log. */
  scrollKey?: string | null;
  /** Draw the end first and the rest of the window over the next frames (`FIRST_BLOCKS`): a pane
   *  being switched to. A reader being put back where they were gets the window whole. */
  stage?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const colRef = useRef<HTMLDivElement>(null);
  const tailRef = useRef<HTMLDivElement>(null);
  /* Where this reader was last time this log was on screen, read ONCE at mount. A space switch
     unmounts every pane in the space being left (store.selectSpace clears `items` and `sessions`),
     so coming back is a fresh mount over a transcript the store never threw away — and without this
     the reader landed at the newest message no matter where they had been reading. Null on a first
     open and after a relaunch, which is what keeps a cold start opening at the end as it always
     has. See scroll-memory.ts. */
  const [mark] = useState(() => (scrollKey ? recallScroll(scrollKey) : null));
  const atBottom = useRef(mark ? mark.atEnd : true);
  const landedPrompt = useRef(mark?.landedPrompt);
  const lastLocalPrompt = useRef<UserBlock | undefined>(undefined);
  const landingTop = useRef<number | null>(null);
  const landingTarget = useRef(0);
  // Measured once per landing: a band that changes depth mid-reply must not move the prompt.
  const landInset = useRef(0);
  const stopLanding = useRef<(() => void) | null>(null);
  const cancelLanding = () => {
    stopLanding.current?.();
    stopLanding.current = null;
    landingTop.current = null;
  };
  /* The offset the first paints owe this reader, and the flag that stops the two mount-time effects
     below from overruling it. Held until it LANDS rather than cleared on the first attempt: a
     transcript's media strips arrive several frames after its text (use-media resolves them through
     main), so the column is short at mount and an offset written into it is silently clamped. */
  const restore = useRef(mark && !mark.atEnd ? mark.top : null);
  const restoring = mark !== null && !mark.atEnd;
  /* The window's start (`windowStart`). Null follows the newest blocks: a reader at the bottom of a
     live session has the oldest rows drop away above them as new ones arrive. A number holds it — set
     the moment the reader scrolls up, so what they are reading never moves, and moved back each time
     they reach for more. A remount puts back the window the remembered offset was measured in. */
  /* Held in the transcript's own numbering (index + `base`), not as an index: when an earlier stretch
     is read in front, every index moves and the block the window starts on does not. */
  const [floor, setFloor] = useState<number | null>(() => (mark && !mark.atEnd ? mark.from ?? null : null));
  const base = transcript.base ?? 0;
  /* Where a staged window starts, in the transcript's numbering, so blocks read in front of it later
     stay undrawn until the fill reaches them. Decided on the first render with blocks to draw. */
  const count0 = transcript.blocks.length;
  const stageAt = () => windowStart(transcript.blocks, FIRST_BLOCKS, count0, FIRST_BLOCKS) + base;
  const [staged, setStaged] = useState<number | null | undefined>(() => (!stage || restoring ? null : count0 > 0 ? stageAt() : undefined));
  if (staged === undefined && count0 > 0) setStaged(stageAt());
  const full = windowStart(transcript.blocks);
  const auto = staged == null ? full : Math.max(full, Math.min(count0, staged - base));
  const start = floor === null ? auto : Math.max(0, Math.min(floor - base, auto));
  const startRef = useRef(start);
  startRef.current = start;
  const autoRef = useRef(auto);
  autoRef.current = auto;
  /* The staged window's fill: a step further up each frame after the one painted, as a transition,
     so a click or a keystroke meanwhile is not held behind it. A reader who scrolls up holds the
     window instead (`floor`), and reaching for more draws it as it always has. */
  useEffect(() => {
    if (staged == null || floor !== null || staged - base <= full) return;
    const to = full + base;
    let timer = 0;
    const frame = requestAnimationFrame(() => {
      timer = window.setTimeout(() => startTransition(() => setStaged((s) => (s == null ? s : Math.max(to, s - FILL_BLOCKS)))));
    });
    return () => { cancelAnimationFrame(frame); clearTimeout(timer); };
  }, [staged, floor, base, full]);
  const baseRef = useRef(base);
  baseRef.current = base;
  const more = transcript.earlier !== undefined && onEarlier !== undefined;
  const shown = useMemo(() => (start === 0 ? transcript.blocks : transcript.blocks.slice(start)), [transcript.blocks, start]);
  const [pill, setPill] = useState(false);
  const count = transcript.blocks.length;
  const lastText = transcript.blocks.findLast((block) => block.kind !== "delegation_completed");
  // `?? 0` because not every text-bearing block has text: a checklist-only plan carries none.
  const lastLen = lastText && "text" in lastText ? lastText.text?.length ?? 0 : 0;
  // Permission cards only make sense while the adapter is actually waiting; stale requests (crash, restart) are closed server-side.
  const permissions = sessionStatus === "waiting_permission" ? transcript.pendingPermissions : [];
  // A permission card leaves rather than cutting out, answered here or anywhere else. Terminal view
  // prints its requests as a terminal would, and a terminal draws no exit.
  const leaves = (p: PendingPermission) => face === "chat" && isPermissionCard(p);
  const { shown: requests, choose, unchoose, left } = useLeavingRequests(permissions, leaves);
  const answer = (p: PendingPermission, ...decision: [d: PermissionDecision, answers?: AskAnswers]) => {
    if (leaves(p)) choose(p.requestId);
    const sent = onDecide(p.requestId, ...decision);
    if (sent instanceof Promise) sent.catch(() => unchoose(p.requestId));
  };
  const firstLive = requests.find((r) => !r.leaving)?.permission;
  /* The calls those requests are about, so each one's row says "Waiting for you" rather than spinning
     like work in progress. Kept as the SAME set while the ids hold, because every streaming delta
     rebuilds the blocks and a fresh set would re-render every card in the transcript with it. */
  const waitingKey = permissions.length ? waitingToolIds(transcript.blocks, permissions).join("\n") : "";
  const waiting = useMemo(() => (waitingKey ? new Set(waitingKey.split("\n")) : NO_WAITING), [waitingKey]);
  /* Kept as the same object while the newest calls and the team hold, for the reason `waiting` is. */
  const newestCallsKey = newestTeammateCalls(transcript.blocks).join("\n");
  const teammateCalls = useMemo(() => ({ teammates, newest: new Set(newestCallsKey ? newestCallsKey.split("\n") : []) }), [teammates, newestCallsKey]);
  /* Kept as the same map until a handle changes: every message reads it, and the team is read again
     each time one of its chats moves. A terminal prints a name as it was written. */
  const handlesRef = useRef(NO_HANDLES);
  const handles = useMemo(() => {
    const next = face === "terminal" ? NO_HANDLES : teammateHandles(teammates), held = handlesRef.current;
    const same = next.size === held.size && [...next].every(([handle, m]) => sameMark(held.get(handle), m));
    return same ? held : (handlesRef.current = next);
  }, [teammates, face]);
  /* The newest answer in the transcript — the only message that wears an action bar.
     A bar under every finished message meant forty of them in a long session, all but one of which
     acted on something the reader had scrolled past; the copy the reader actually reaches for is
     the answer that just arrived. Keyed rather than indexed so the bar follows the message, not a
     position: a block appended mid-render must not move the bar onto the wrong text. */
  const lastAssistantIndex = useMemo(() => transcript.blocks.findLastIndex((b) => b.kind === "assistant"), [transcript.blocks]);
  const lastAssistant = transcript.blocks[lastAssistantIndex];
  const lastAssistantKey = lastAssistant ? blockKey(lastAssistant, lastAssistantIndex + base) : null;
  // Retry rides that same message, and only when there is something to ask again — a session whose
  // only messages came from a peer has nothing of the user's to re-send.
  const retryKey = onRetry && lastUserMessage(transcript) ? lastAssistantKey : null;
  const busy = sessionStatus === "running" || sessionStatus === "waiting_permission";
  /* The bar waits for the whole TURN to settle, not just for this message to stop streaming.
     An agent that finishes a sentence and then runs six more tools has a complete message and an
     unfinished answer, and a Retry offered there would re-ask a question that is still being
     answered — while Copy would take half of what is coming. `busy` is exactly that distinction. */
  const settled = !busy && !landing;
  // Per message, not per transcript: a turn's fetches belong to the answer they were made for, and
  // one list at the bottom would credit the newest message with everything ever read.
  /* The caller's path handler is usually an inline arrow, new each render; a settled message holds a
     stable one that reads the newest, so its memo is not broken by every frame of another message. */
  const onPathRef = useRef(onPath);
  onPathRef.current = onPath;
  const stablePath = useCallback((path: string, at: HTMLElement) => onPathRef.current?.(path, at), []);
  const messagePath = onPath ? stablePath : undefined;
  // A finished sub-agent card's two handlers, held the same way and for the same reason.
  const groupHandlers = useRef({ onOpenSubagent, onRetryReports });
  groupHandlers.current = { onOpenSubagent, onRetryReports };
  const openFromCard = useCallback((childId: string) => groupHandlers.current.onOpenSubagent?.(childId), []);
  const retryFromCard = useCallback((groupId: string) => groupHandlers.current.onRetryReports?.(groupId), []);
  const appStore = useAppStoreMaybe();
  const cardActions = useMemo((): GroupCardActions => ({
    onOpen: (childId) => groupHandlers.current.onOpenSubagent?.(childId),
    onReply: (childId) => {
      groupHandlers.current.onOpenSubagent?.(childId);
      focusSubagentMessage();
    },
    onRetryMember: sessionId && appStore ? (title) => {
      const draft = appStore.getState().drafts[sessionId] ?? "";
      const ask = `Start "${title}" again: it failed before it reported.`;
      appStore.getState().setDraft(sessionId, draft.trim() ? `${draft.trimEnd()}\n\n${ask}` : ask);
    } : undefined,
    loadReport: sessionId ? async (groupId, childId) => (await rpc().call("delegation.report", { sessionId, groupId, childId })).report : undefined,
    onFile: stablePath,
  }), [sessionId, appStore, stablePath]);
  const sourcesByKey = useMemo(() => {
    const out = new Map<string, Source[]>();
    for (let i = start; i < transcript.blocks.length; i++) {
      const b = transcript.blocks[i]!;
      if (b.kind !== "assistant" || b.streaming) continue;
      const found = sourcesFor(transcript.blocks, i);
      if (found.length > 0) out.set(blockKey(b, i + base), found);
    }
    return out;
  }, [transcript.blocks, start, base]);
  /* Each settled turn's edits, and every turn as Undo weighs it (turn-edits.ts). The card is its own
     entry in the enter tracker: it lands a beat after its run line, when git's account arrives. */
  const edits = useMemo(() => (turnEditing
    ? turnEdits(transcript.blocks, { changes: transcript.changes, checkpoints: turnEditing.checkpoints, sessionId: turnEditing.sessionId, cwd, root: checkout?.root ?? null,
      base, ...(transcript.earlier ? { settledAt: transcript.earlier.settledAt } : {}) })
    : null), [transcript.blocks, transcript.changes, transcript.earlier, base, turnEditing, cwd, checkout?.root]);
  /* The run that closes the newest answer, where its actions and its time share one row. */
  const subagentLedger = useContext(SubagentToolLedger);
  const footerKey = useMemo(() => {
    if (!settled || !sessionId || subagentLedger || lastAssistantIndex < 0) return null;
    for (let i = lastAssistantIndex + 1; i < transcript.blocks.length; i++) {
      const block = transcript.blocks[i]!;
      if (block.kind === "user" || block.kind === "delegation_report") break;
      if (block.kind !== "run") continue;
      if (block.failed || block.stopped) break;
      return blockKey(block, i + base);
    }
    return null;
  }, [settled, sessionId, subagentLedger, transcript.blocks, lastAssistantIndex, base]);
  /* The answer that closes each turn: its last finished words before the turn's line or the next
     message. A turn with a line holds that answer's Copy and Quote in the line; one without wears a
     row of its own. Words between a turn's tool calls get neither, and keep main's rhythm. */
  const closing = useMemo(() => {
    const byLine = new Map<string, { key: string; text: string }>(), bare = new Set<string>();
    let last: { key: string; text: string } | null = null;
    transcript.blocks.forEach((block, i) => {
      if (block.kind === "assistant") last = block.streaming ? null : { key: blockKey(block, i + base), text: block.text };
      else if (block.kind === "run") { if (last) byLine.set(blockKey(block, i + base), last); last = null; }
      else if (block.kind === "user") { if (last) bare.add(last.key); last = null; }
    });
    return { byLine, bare };
  }, [transcript.blocks, base]);
  const waitingGroups = delegationGroups.filter((group) => group.status === "waiting");
  const waitingOnDelegation = waitingGroups.length > 0;
  const delegationReview = useMemo(() => transcript.blocks.some((block) =>
    block.kind === "delegation_completed" || (block.kind === "tool" && isDelegationLine(block))), [transcript.blocks]);
  /* What the window has just drawn further back is history, not news: it is told to the tracker as
     seen so it does not play the entrance new blocks get. */
  const startKey = start + base;
  const drawnFrom = useRef(startKey);
  const quiet = startKey < drawnFrom.current ? transcript.blocks.slice(start, drawnFrom.current - base).map((b, j) => blockKey(b, startKey + j)) : undefined;
  drawnFrom.current = Math.min(drawnFrom.current, startKey);
  // Retire old marks while motion is off so restoring it cannot animate the log.
  const [reduced, setReduced] = useState(prefersReducedMotion);
  useEffect(() => {
    const motion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const change = () => setReduced(prefersReducedMotion());
    motion?.addEventListener?.("change", change);
    return () => motion?.removeEventListener?.("change", change);
  }, []);
  const animate = visible && !historyPending && !reduced;
  const tracker = useMemo(createEnterTracker, [sessionId, animate, face]);
  const drawnToolSteps = useMemo(() => new Set<string>(), [sessionId]);
  const blockKeys = useMemo(() => shown.map((b, j) => blockKey(b, startKey + j)), [shown, startKey]);
  // A single call can become the first step of a group. Calls already in the log,
  // including those outside a virtual window, must not enter when mounted as steps.
  useLayoutEffect(() => {
    for (const key of blockKeys) if (key.startsWith("tool:")) drawnToolSteps.add(key);
  }, [blockKeys, drawnToolSteps]);
  const working = workingLine && sessionStatus === "running" && (lastText?.kind !== "assistant" || !lastText.streaming);
  const workingKey = `working:${transcript.run?.startedAt ?? 0}`;
  const summaryKey = transcript.summary ? `written:${transcript.summary.throughSeq}` : `summary:${base + transcript.blocks.length}`;
  const entering = tracker.observe([
    ...blockKeys,
    ...permissions.map((p) => permKey(p.requestId)),
    ...[...(edits?.cards.keys() ?? [])].map(editKey),
    ...(working ? [workingKey] : []),
    ...waitingGroups.map(group => `waiting:${group.id}`),
    ...(transcript.move ? [`moving:${transcript.move.moveId}`] : []),
    ...(!busy ? [summaryKey] : []),
  ], quiet?.flatMap((key) => [key, editKey(key)]));
  const isEntering = (key: string) => animate && entering.has(key);
  /* The scroll track's prompts, and which of them changed files — counted off the Edited cards this
     log draws, and off git's measurements where it draws none, so a tick marked as an edit is always
     a turn with a card or a measurement behind it. Kept as the SAME list while it says the same thing:
     every streamed token rebuilds the blocks, and the track would otherwise re-render every tick. */
  const promptsRef = useRef<readonly TrackPrompt[]>(NO_PROMPTS);
  const prompts = useMemo(() => {
    if (!track) return NO_PROMPTS;
    const next = trackPrompts(transcript.blocks, (i) => {
      const b = transcript.blocks[i]!;
      if (b.kind !== "run") return 0;
      if (edits) return edits.cards.get(blockKey(b, i + base))?.totalFiles ?? 0;
      const measured = transcript.changes?.[b.ts];
      return measured && measured.files.length > 0 ? measured.totalFiles : 0;
    }, new Set(saved), base);
    // Only the prompts the window draws: a tick is placed on its row, and a row that is not drawn has
    // nowhere to be measured.
    const drawn = start === 0 ? next : next.filter((p) => Number(p.key.slice(p.key.indexOf(":") + 1)) >= startKey);
    return samePrompts(promptsRef.current, drawn) ? promptsRef.current : (promptsRef.current = drawn);
  }, [track, transcript.blocks, transcript.changes, edits, saved, start, startKey, base]);

  /* The ONE place the pin is written, so the pin and the remembered mark can never disagree — and
     so a programmatic jump is remembered too. Only `onScroll` would otherwise record anything, and
     a scroll event is async: a reader who scrolls up, sends, and immediately switches space would
     be put back halfway up a log they had already asked to be at the bottom of. */
  const pinnedTop = useRef(0);
  const pin = (m: ScrollMark) => {
    atBottom.current = m.atEnd;
    pinnedTop.current = m.top;
    if (scrollKey) rememberScroll(scrollKey, {
      ...m, from: startRef.current + baseRef.current, landedPrompt: landedPrompt.current,
    });
  };
  /** Follow the content down, and record that this is where the reader chose to be. */
  const stick = (el: HTMLElement) => {
    // A card folding out gives back its height, and the rows the turn adds meanwhile (a Deny's answer
    // above the card, the working line and closing line under it) grow the column by less than that:
    // chased now, the rows step up and then slide back down as the card folds. Held, the clamp follows
    // the fold to the bottom, so they only ease down.
    // Only growth past where the end will be once the card has gone is followed: that much the fold
    // cannot give back.
    // Held, a row added under the card runs past the pane while the card still stands, and would be
    // drawn behind the prompter until the fold reached it. It is kept hidden until it fits, and fades
    // in then (`holdUnder`).
    // A card that still asks is never held below the pane: one arriving while the last one folds is
    // followed to at once.
    let folding = 0;
    colRef.current?.querySelectorAll<HTMLElement>(LEAVING_ROWS).forEach((row) => { folding += row.offsetHeight; });
    const held = folding > 0 && !colRef.current?.querySelector(ASKING_ROWS) && el.scrollHeight - folding - el.clientHeight <= el.scrollTop;
    if (!held) el.scrollTop = el.scrollHeight;
    holdUnder(held && el.scrollHeight - el.scrollTop > el.clientHeight, el);
    pin({ top: el.scrollTop, atEnd: true });
  };
  /* The rows added under a folding card, hidden (`data-under-card="held"`) while they would
     be drawn past the pane's end, behind the prompter, and shown on the working line's own fade once
     they fit or the card has gone. A row already under the card when it was answered was seen there,
     and is left alone. The card itself, pushed behind the prompter by the reply drawn above it (a
     Deny's answer), keeps its fade and is cut at the prompter's top (`data-fold-overflows`, by
     `--fold-past`), so the part behind the prompter is never drawn there.
     Marked on the elements themselves: it changes on the frames the fold runs, and a render per frame
     would be the whole transcript's. */
  const heldUnder = useRef(false);
  const seenUnder = useRef(new WeakSet<Element>());
  const holdUnder = (hide: boolean, scroller?: HTMLElement) => {
    const col = colRef.current;
    if (!col || (!hide && !heldUnder.current)) return;
    // The prompter's top is the scroller's foot, less the room the scroller keeps under its rows for it.
    const card = hide ? [...col.querySelectorAll<HTMLElement>(LEAVING_ROWS)].at(-1) : undefined;
    const past = card && scroller ? card.getBoundingClientRect().bottom
      - (scroller.getBoundingClientRect().bottom - (parseFloat(getComputedStyle(scroller).paddingBottom) || 0)) : 0;
    col.toggleAttribute("data-fold-overflows", past > 1);
    if (card && past > 1) card.style.setProperty("--fold-past", `${past}px`);
    heldUnder.current = hide;
    if (hide) col.querySelectorAll<HTMLElement>(UNDER_LEAVING).forEach((row) => { if (!seenUnder.current.has(row) && !row.dataset.underCard) row.dataset.underCard = "held"; });
    else col.querySelectorAll<HTMLElement>(':scope > [data-under-card="held"]').forEach((row) => { row.dataset.underCard = "shown"; });
  };
  /* The end is not followed while the pointer is over a view's head or a press is held (follow-hold.ts),
     and is caught up with when that ends. A send still goes to the end at once (`scrollToBottom`). */
  const hold = useRef<ReturnType<typeof followHold> | null>(null);
  const follow = (el: HTMLElement) => { if (!hold.current?.held()) stick(el); };
  useLayoutEffect(() => {
    const scroller = ref.current;
    if (!scroller) return;
    hold.current = followHold(scroller, () => {
      if (atBottom.current && visibleRef.current && restore.current === null && !stopLanding.current) stick(scroller);
    });
    return () => { hold.current?.stop(); hold.current = null; };
  }, []);
  const leavingCount = requests.filter((r) => r.leaving).length;
  useLayoutEffect(() => {
    if (leavingCount === 0) { holdUnder(false); return; }
    colRef.current?.querySelectorAll(UNDER_LEAVING).forEach((row) => seenUnder.current.add(row));
  }, [leavingCount]);

  const hasLandingRoom = () => parseFloat(tailRef.current?.style.height ?? "") > 0;
  /* The scroller's width as the observer below last saw it. A browser reports the scroll a resize
     causes before it runs the resize observers, so a scroll arriving at any other width is the layout
     moving the reader, not the reader moving: a file opening beside the chat narrows the pane, and
     the reflow would otherwise read as the reader leaving the bottom. */
  const seenWidth = useRef(0);
  const onScroll = () => {
    const el = ref.current; if (!el || stopLanding.current || restore.current !== null) return;
    if (el.clientWidth !== seenWidth.current) return;
    if (el.scrollTop === landingTop.current) return;
    /* A stick's own scroll, reported a frame after it was written and before the resize observers run.
       The column may have grown below the reader since, which reads as far from the end although the
       reader has not moved; taken as theirs, it unpinned them and the observer left them there. */
    if (atBottom.current && el.scrollTop === pinnedTop.current) return;
    const mark = markOf(el);
    if (hasLandingRoom()) mark.atEnd = false;
    pin(mark);
    // Back at the end, the window follows the newest blocks again. A hold kept past here grows by
    // every block a long run adds, and each new event re-renders all of them.
    if (atBottom.current) { setPill(false); setFloor(null); }
    // Leaving the bottom holds the window where it is, so the rows being read stay put while more
    // arrive below them.
    else if (floor === null && startRef.current > 0) setFloor(startRef.current + baseRef.current);
  };
  /* Draw further back, keeping the reader's view where it is: the column grows ABOVE them, so the
     distance to the bottom is what is held, not the offset from the top. */
  const holdFromEnd = useRef<number | null>(null);
  /* At the top of what the store holds, the next stretch is read from the server (`onEarlier`), and
     drawn when it lands: the window is pinned where it is first, so the read itself moves nothing on
     screen, and the effect below then draws further back exactly as it does from memory. */
  /** The key the window started on when the read was asked for, while it is in flight. */
  const awaitingEarlier = useRef<number | null>(null);
  const [earlierReads, setEarlierReads] = useState(0);
  const earlierStep = useRef(EARLIER_BLOCKS);
  const showEarlier = useCallback((step: number) => {
    const el = ref.current, from = startRef.current;
    if (el) holdFromEnd.current = el.scrollHeight - el.scrollTop;
    if (from === 0) {
      if (!more || awaitingEarlier.current !== null) return;
      awaitingEarlier.current = baseRef.current;
      earlierStep.current = step;
      setFloor(baseRef.current);
      void Promise.resolve(onEarlier()).catch(() => {}).finally(() => setEarlierReads((n) => n + 1));
      return;
    }
    setFloor(windowStart(transcript.blocks, step, from, Math.min(step, SNAP_BLOCKS)) + baseRef.current);
  }, [transcript.blocks, more, onEarlier]);
  useEffect(() => {
    const asked = awaitingEarlier.current;
    if (asked === null || startRef.current === 0) return;
    awaitingEarlier.current = null;
    // A window that was shorter than its size has already grown into what landed; one that was full
    // is drawn further back now, as it would have been from memory.
    if (startRef.current + baseRef.current >= asked) showEarlier(earlierStep.current);
  }, [base]);
  // A read that put nothing in front (it failed, or the transcript was replaced) frees the next one.
  useEffect(() => { awaitingEarlier.current = null; }, [earlierReads]);
  useLayoutEffect(() => {
    const el = ref.current, held = holdFromEnd.current;
    if (!el || held === null) return;
    holdFromEnd.current = null;
    el.scrollTop = el.scrollHeight - held;
  }, [start, base]);
  /* Reaching the top of what is drawn draws more, before the reader gets there: the sentinel is the
     "Show earlier" control itself, watched with a margin of most of a screen. A scroll draws FILL_BLOCKS
     at a time, and the observer made for the new start asks again next frame while the control is still
     in reach: EARLIER_BLOCKS in one commit held a scroll for up to 300 ms. */
  const earlierRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = earlierRef.current, root = ref.current;
    if (!el || !root || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting) && !atBottom.current) showEarlier(FILL_BLOCKS); },
      { root, rootMargin: "600px 0px 0px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [showEarlier, start]);
  /* A prompt asked for by its seq (a saved turn opened from the Library) has to be drawn before the
     track can go to it. */
  useLayoutEffect(() => {
    if (!reveal) return;
    const at = transcript.blocks.findIndex((b) => b.kind === "user" && b.seq === reveal.seq);
    if (at >= 0 && at < startRef.current) setFloor(at + baseRef.current);
    // Further back than the store holds: read back to it, and this runs again when it lands.
    else if (at < 0 && transcript.earlier && reveal.seq < transcript.earlier.from) onEarlier?.(reveal.seq);
  }, [reveal?.n, base]);
  const writeLanding = (el: HTMLElement, top: number) => {
    el.scrollTop = top;
    landingTop.current = el.scrollTop;
    pin({ top: landingTop.current, atEnd: false });
  };
  const syncLandingRoom = () => {
    const el = ref.current, tail = tailRef.current, key = landedPrompt.current;
    if (!el || !tail || !key) return null;
    const row = colRef.current?.querySelector<HTMLElement>(`[data-prompt="${key}"]`);
    if (!row) return null;
    el.setAttribute("data-landing", "");
    if (!landInset.current) landInset.current = landingInset(el);
    const previous = landingTarget.current;
    landingTarget.current = reserveLandingRoom(el, tail, row, landInset.current);
    const shift = landingTarget.current - previous;
    if (shift && landingTop.current !== null) writeLanding(el, landingTop.current + shift);
    return row;
  };
  const clearLandingRoom = () => {
    cancelLanding();
    landedPrompt.current = undefined;
    landInset.current = 0;
    ref.current?.removeAttribute("data-landing");
    tailRef.current?.style.removeProperty("height");
  };
  const scrollToBottom = () => {
    clearLandingRoom();
    const el = ref.current;
    if (el) stick(el); else atBottom.current = true;
    setPill(false);
    // The window follows the newest blocks again, without waiting for the scroll to report itself.
    setFloor(null);
  };
  /* A prompt picked on the scroll track. The reader has chosen where to be, so it is recorded as their
     own scroll would be — and recorded FIRST: a smooth scroll reports itself a frame at a time, and a
     token arriving before the first frame would stick a log that was at its end straight back there.
     A restore still settling is the reader's no longer, as a wheel would have made it. `instant` is a
     landing rather than a move: a saved turn opened from the Library. */
  const jumpRef = useRef((_top: number, _instant?: boolean) => {});
  jumpRef.current = (top, instant = false) => {
    const el = ref.current; if (!el) return;
    cancelLanding();
    restore.current = null;
    const to = Math.max(0, Math.min(top, el.scrollHeight - el.clientHeight));
    pin({ top: to, atEnd: !hasLandingRoom() && el.scrollHeight - to - el.clientHeight < NEAR_END_PX });
    el.scrollTo({ top: to, behavior: instant || prefersReducedMotion() ? "instant" : "smooth" });
  };
  const jump = useCallback((top: number, instant?: boolean) => jumpRef.current(top, instant), []);

  /* A warm pane behind the one on screen sits in a `display: none` slot (warm-panes.ts) and can still be
     streaming. Every follow below reads and writes its scroller, a forced layout per delta for a box
     nobody can see, so a hidden pane leaves its scroller alone and this effect catches it up when
     `visible` comes back. */
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  /* A long chat shown again skips its far rows first (width-skip.ts), so the reads below lay out only the
     rows near the reader. Before them, as layout effects run in order. */
  const widthSkip = useRef<WidthSkip | null>(null);
  useLayoutEffect(() => { if (visible) widthSkip.current?.shown(); }, [visible]);
  useLayoutEffect(() => {
    if (!visible) { cancelLanding(); return; }
    const el = ref.current;
    if (!el || !landing) return;
    const fresh = lastLocalPrompt.current !== landing.prompt;
    if (!fresh && landedPrompt.current === landing.key) return;

    if (fresh) cancelLanding();
    landedPrompt.current = landing.key;
    el.setAttribute("data-landing", "");
    if (fresh || !landInset.current) landInset.current = landingInset(el);
    const row = colRef.current?.querySelector<HTMLElement>(`[data-prompt="${landing.key}"]`);
    if (!row) return;
    row.setAttribute("data-land", "");
    syncLandingRoom();
    if (!fresh) return;

    lastLocalPrompt.current = landing.prompt;
    restore.current = null;
    // Held where the newest blocks start, not where the reader had scrolled back to: every row they had
    // reached for would otherwise be drawn, and gone through on each event, for the whole reply.
    setFloor(autoRef.current > 0 ? autoRef.current + baseRef.current : null);
    setPill(false);
    stopLanding.current = landPrompt(el, row, () => landingTarget.current,
      (top) => writeLanding(el, top), () => { stopLanding.current = null; });
  }, [visible, landing?.prompt, landing?.key]);

  useLayoutEffect(() => cancelLanding, []);

  // Rows dropped from above a landed prompt take its place in the scrollback with them.
  useLayoutEffect(() => { if (visible && landedPrompt.current) syncLandingRoom(); }, [startKey]);

  const landingSettled = landedPrompt.current ? settled : null;
  useLayoutEffect(() => {
    if (!visible) return;
    const el = ref.current;
    // Coming back to a reader who had scrolled up: put them where they were, and raise NO pill —
    // nothing arrived, the pane was simply rebuilt around the same log.
    if (landedPrompt.current) {
      if (!syncLandingRoom() && !landing && restore.current === null) {
        clearLandingRoom();
        if (el) pin(markOf(el));
      }
    }
    const top = restore.current;
    if (top !== null) { if (!el || applyScrollTop(el, top)) restore.current = null; return; }
    if (atBottom.current) { if (el) follow(el); }
    else if (count > 0 && !stopLanding.current && (!landedPrompt.current || (el && !markOf(el).atEnd))) setPill(true);
  }, [count, lastLen, permissions.length, landingSettled, visible]);
  const lastSend = useRef(sends);
  useLayoutEffect(() => {
    if (!visible || lastSend.current === sends) return;
    lastSend.current = sends;
    scrollToBottom();
  }, [sends, visible]);

  /* A restore cannot stay owed forever. A log that has genuinely got SHORTER — a compaction, a
     session whose media is gone — would otherwise have every resize drag the scroller back to a
     position it can no longer reach, against a reader who has moved on. So it expires: on landing
     (above), on the reader reaching for the scroller, or on the deadline, whichever comes first. */
  useEffect(() => {
    // Counted from when the pane is first shown: a pane rebuilt hidden has had no chance to land it.
    if (!visible || restore.current === null) return;
    const el = ref.current;
    const drop = () => { restore.current = null; };
    const timer = setTimeout(drop, SETTLE_MS);
    el?.addEventListener("wheel", drop, { passive: true });
    el?.addEventListener("pointerdown", drop);
    return () => {
      clearTimeout(timer);
      el?.removeEventListener("wheel", drop);
      el?.removeEventListener("pointerdown", drop);
    };
  }, [visible]);

  /* Content that grows AFTER its block arrived. The effect above fires on new blocks and on the
     streaming message getting longer, and neither describes a media strip: it appears once main has
     confirmed the files, several frames later, and then grows again as each picture decodes. Without
     this the reader is left looking at the top of a video whose controls are under the prompter.
     Only while already at the bottom — a reader who has scrolled up must not be yanked down. */
  useLayoutEffect(() => {
    const col = colRef.current, scroller = ref.current;
    if (!col || !scroller) return;
    seenWidth.current = scroller.clientWidth;
    const followInset = () => {
      if (visibleRef.current && atBottom.current && restore.current === null && !stopLanding.current) stick(scroller);
    };
    scroller.addEventListener("transcript-inset-change", followInset);
    const ro = new ResizeObserver(() => {
      const el = ref.current; if (!el) return;
      const widthMoved = el.clientWidth !== seenWidth.current;
      seenWidth.current = el.clientWidth;
      if (!visibleRef.current) return;
      if (landedPrompt.current && syncLandingRoom() === null && restore.current === null) clearLandingRoom();
      // A restore still owed takes the column growing as its cue: this observer fires exactly when
      // the media that was missing at mount lands, which is the frame the offset finally fits in.
      const top = restore.current;
      if (top !== null) { if (applyScrollTop(el, top)) restore.current = null; return; }
      if (atBottom.current) follow(el);
      // The layout itself carried the reader to the end (a shorter column clamped their offset); the
      // scroll it caused was ignored above, so pin here.
      else if (widthMoved && !stopLanding.current && !hasLandingRoom()) pin(markOf(el));
    });
    ro.observe(col);
    ro.observe(scroller);
    return () => {
      scroller.removeEventListener("transcript-inset-change", followInset);
      ro.disconnect();
    };
  }, []);
  useLayoutEffect(() => {
    widthSkip.current = skipRowsWhileWidthMoves(ref.current!, colRef.current!, wrap.current, () => atBottom.current);
    return widthSkip.current;
  }, []);

  /* The transcript dissolves at BOTH edges instead of being clipped at either: the column's alpha
     runs out over the last band and the edge blur softens it on the way, under the pane bar and
     under the prompter. Without the top end a message scrolling up to the bar arrives at a hard cut. */
  useEdgeBlur(ref, useDissolve(ref, "y", () => !!colRef.current?.querySelector(LEAVING_ROWS)));
  const wrap = useRef<HTMLDivElement>(null);
  const finding = useFinding(wrap);
  // The reader's day, for choosing how each timestamp is said — never for what time it says.
  const now = useNow();
  /* What a bare file name in the prose may resolve to. Kept as the SAME set while its contents hold:
     every streaming delta rebuilds the block list, and a new set each time would have every finished
     message on screen re-check its links once per token. */
  const touchedRef = useRef<Set<string> | null>(null);
  const touched = useMemo(() => {
    const next = cwd ? touchedFiles(transcript.blocks, transcript.changes, cwd) : null;
    const prev = touchedRef.current;
    if (prev && next && prev.size === next.size && [...next].every((p) => prev.has(p))) return prev;
    return (touchedRef.current = next);
  }, [cwd, transcript.blocks, transcript.changes]);
  /* The error the last turn ended on, while nothing has been sent since: the one whose offer of
     another account still means something. */
  const openError = useMemo(() => {
    for (let k = transcript.blocks.length - 1; k >= 0; k--) {
      const b = transcript.blocks[k]!;
      if (b.kind === "user" || b.kind === "delegation_report") return null;
      if (b.kind === "error") return b;
    }
    return null;
  }, [transcript.blocks]);
  const fileLinks = useMemo<FileLinkContext | undefined>(() => (checkout && cwd && touched
    ? { cwd, root: checkout.root, known: touched, onOpen: checkout.onOpen, working: busy } : undefined), [checkout, cwd, touched, busy]);

  /* The pane hands a new `onQuote` on every render; read through a ref so a finished message's memo
     holds, and changes only when quoting itself comes or goes. */
  const quoteRef = useRef(onQuote);
  quoteRef.current = onQuote;
  const quoteText = useCallback((text: string) => quoteRef.current?.(text), []);
  const quote = onQuote ? quoteText : undefined;

  const transcriptItems = groupDelegationStarts(groupTranscript(shown, startKey, subagentLedger));
  const chatItems = face === "chat" ? joinThoughts(transcriptItems) : [];
  const answerActions = (timing?: ReactNode, checkpoint?: string | null) => {
    if (!settled || lastAssistant?.kind !== "assistant" || lastAssistant.streaming) return null;
    const fork = turnEditing?.onFork;
    return <MessageActions text={lastAssistant.text} timing={timing} onQuote={quote && (() => quote(lastAssistant.text))}
      onRetry={retryKey ? onRetry : undefined} retryBusy={busy}
      rating={transcript.feedback[lastAssistant.messageId] ?? null}
      onRate={onRate && ((value) => onRate(lastAssistant.messageId, value))}
      onImplementWith={onImplementWith && (() => onImplementWith(lastAssistant.text))}
      onFork={checkpoint && fork && turnEditing?.checkpoints?.some((entry) => entry.id === checkpoint && entry.kind === "turn")
        ? () => fork(checkpoint) : undefined} />;
  };

  return (
    <div className="transcript-wrap" ref={wrap} data-face={face === "terminal" ? "terminal" : undefined} data-delegation-review={delegationReview || undefined}
      data-delegation-waiting={waitingOnDelegation || undefined}>
      {/* Outside the scroller, and that is load-bearing: `.transcript` carries the edge dissolve,
          and a mask applies to everything its element paints. A bar mounted inside would be faded by
          it against the bottom end — the deeper of the two bands — which is measured rather than
          asserted (see `selection-bar-live.mjs`). */}
      <SelectionBar scrollRef={ref} wrapRef={wrap} onQuote={onQuote} />
      <div className="transcript" ref={ref} onScroll={onScroll} onWheel={cancelLanding} onPointerDown={cancelLanding} onKeyDown={cancelLanding} role="log" aria-live="polite" aria-label="Transcript">
        <LeadSessionContext.Provider value={sessionId}>
        <div className="transcript-col" ref={colRef}>
        <Finding.Provider value={finding}>
        <ToolCwd.Provider value={cwd}>
        <DrawnToolSteps.Provider value={drawnToolSteps}>
        <ToolChanges.Provider value={onOpenChanges ?? null}>
        <ToolWaiting.Provider value={waiting}>
        <TeammateCallsContext.Provider value={teammateCalls}>
        <TeammateMentions.Provider value={handles}>
        {(start > 0 || more) && (
          <button ref={earlierRef} type="button" className="btn-quiet transcript-earlier" onClick={() => showEarlier(EARLIER_BLOCKS)}>Show earlier messages</button>
        )}
        {face === "terminal" && <div className="terminal-view">
          {start === 0 && !more && cwd && terminalHead && <TerminalHead cwd={cwd} agent={terminalHead.agent} branch={terminalHead.branch} />}
          <TerminalLines items={transcriptItems} blocks={transcript.blocks} sessionStatus={sessionStatus} busy={busy} cwd={cwd}
            waiting={waiting} onPath={onPath} fileLinks={fileLinks} runText={(b) => runSummary(b, eggs, packLabels)}
            editsFor={(key) => edits?.cards.get(key)} stamp={(ts) => <time dateTime={new Date(ts).toISOString()} title={stampTitle(ts)}>{stampLabel(ts, now)}</time>}
            onOpenSubagent={onOpenSubagent} onRetryReports={onRetryReports}
            retryable={(id) => delegationGroups.some((group) => group.id === id && group.status === "retry")}
            openError={openError} onContinueOn={onContinueOn} />
        </div>}
        {face === "chat" && renderTranscriptItems(chatItems, subagentLedger, (it, i) => {
          if (it.kind === "delegation-starts") {
            return (
              <details key={it.key} className="delegation-starts" data-enter={isEntering(it.key) || undefined}>
                <summary className="delegation-transcript-note">
                  {agentsBeside && <Icon name="team" size={14} />}
                  Started {delegationGroupSize(it.count)}
                  {agentsBeside ? <span className="delegation-viewing">Viewing</span> : <Icon name="chevronRight" size={14} className="delegation-disclosure" />}
                </summary>
                <div className="tool-ledger">
                  {it.rows.map((step) => (
                    <ToolCard key={step.key} block={step.block} sessionStatus={sessionStatus} nested={withEnter(step.nested, isEntering)} />
                  ))}
                </div>
              </details>
            );
          }
          /* The turn ended on this run when nothing but its closing line (or the error that ended
             it) follows — no word from the agent, no further call. */
          const next = chatItems[i + 1];
          const endsTurn = !next || (next.kind === "block" && (next.block.kind === "run" || next.block.kind === "error"));
          if (it.kind === "thought") {
            return <ThoughtBlock key={it.key} text={it.block.text} steps={withEnter(it.steps, isEntering)} sessionStatus={sessionStatus}
              endsTurn={endsTurn} enter={isEntering(it.key)} />;
          }
          if (it.kind === "group") {
            // The group container itself never animates in: when a run crosses the grouping
            // threshold the cards it swallows are already on screen, and wrapping them in a fresh
            // entrance would replay motion for items the reader has been watching.
            return <ToolGroup key={it.key} sessionStatus={sessionStatus} steps={withEnter(it.steps, isEntering)} endsTurn={endsTurn} />;
          }
          const b = it.block, key = it.key, enter = isEntering(key);
          switch (b.kind) {
            case "delegation_report": return null;
            case "delegation_completed": {
              const retry = onRetryReports && delegationGroups.some((group) => group.id === b.group.id && group.status === "retry");
              return <DelegationGroupCard key={key} enter={enter} group={b.group} {...cardActions} onOpen={onOpenSubagent && openFromCard}
                onReply={onOpenSubagent && cardActions.onReply} onFile={onPath && stablePath} onRetry={retry ? retryFromCard : undefined} />;
            }
            case "user": if (brief && b.text === brief.text) return <div key={key} className="msg-brief" data-prompt={key} data-seq={b.seq} data-enter={enter || undefined}>{brief.node}</div>;
              // Another teammate's message is that teammate talking, so it stands on the agents' side
              // under its sender, as prose like any reply, never in the person's bubble.
              if (b.from?.teammateId) return (
                <div key={key} className="msg-teammate-row" data-prompt={key} data-seq={b.seq} data-enter={enter || undefined}>
                  <TeammateSender from={b.from} fyi={b.fyi} teammates={teammates} />
                  <Markdown className="msg-assistant" text={teammateWords(b.text)} onPath={onPath} files={fileLinks} />
                  <time className="msg-user-at" dateTime={new Date(b.ts).toISOString()} title={stampTitle(b.ts)}
                    aria-label={`Sent ${stampTitle(b.ts)}`} tabIndex={0}>{stampLabel(b.ts, now)}</time>
                </div>);
              const merged = b.from ? mergeBackNote(b.text, b.from) : null;
              return (
              // Attachments sit ABOVE the bubble, not inside it (and not below): what was sent was a
              // stack of files with a note under it, and the tiles are the subject rather than a
              // footnote to the text. It is also the only arrangement that survives the two
              // degenerate cases — an attachment-only message has no bubble to sit inside, and a long
              // message would otherwise push its own files off the bottom of the card.
              <Fragment key={key}>
                <div className="msg-user-row" data-prompt={key} data-seq={b.seq} data-enter={enter || undefined} data-from={b.from || b.goal ? "" : undefined}
                  data-scheduled={b.scheduled ? "" : undefined} data-spoken={b.spoken ? "" : undefined}>
                  {/* A question another session asked is NOT the user's words. Rendering it as a plain
                      user bubble would have the user believing they typed it — a lie by omission — so
                      the bubble is attributed and styled apart. The fenced text itself is left exactly
                      as the peer received it: the user should see what the agent was actually handed. */}
                  {b.from && !merged && <span className="msg-user-from">{b.board ? creditOf(b, b.from.title) : <>{creditOf(b, "")}<AskerToken from={b.from} /></>}</span>}
                  {/* A scheduled run's first message IS the person's words — the task's instructions — so
                      its bubble stays theirs; it is the clock that sent it, and the line above says so.
                      The note Realm added for the agent is under the pointer, not in the bubble. */}
                  {b.scheduled && <span className="msg-user-from" title={b.scheduled.note}>{scheduledLine(b.scheduled, b.ts)}</span>}
                  {/* Said aloud, so the words are what this Mac heard: a misheard one is not a typo. */}
                  {b.spoken && <span className="msg-user-from msg-spoken" title="Said in voice mode and transcribed on this Mac"><Icon name="mic" size={12} />Spoken</span>}
                  {/* A view the agent wrote sent it on the person's click; the text is exactly what was sent. */}
                  {b.fromView && <span className="msg-user-from msg-from-view">Sent from {b.fromView}</span>}
                  {b.attachments && <UserAttachments attachments={b.attachments} />}
                  {b.tabs && <UserTabs tabs={b.tabs} />}
                  {/* An attachment-only message has no text at all, and an empty bubble would read as a
                      send that lost its words rather than one that carried only files. */}
                  {b.goal
                    ? <GoalTurn kind={b.goal} text={b.text} />
                    : merged ? <MergeBackTurn note={merged} />
                    : b.text && <UserText text={b.text} mentionIds={mentionIds} refs={b.refs} appIcons={appIcons} onOpenSubagent={onOpenSubagent} />}
                  {/* When it was sent, under the bubble — shown to the pointer, and to the keyboard,
                      which is why it takes focus: a time only a mouse can reveal is one a keyboard
                      reader never gets. */}
                  <div className="msg-user-meta">
                    <time className="msg-user-at" dateTime={new Date(b.ts).toISOString()} title={stampTitle(b.ts)}
                      aria-label={`Sent ${stampTitle(b.ts)}`} tabIndex={0}>{stampLabel(b.ts, now)}</time>
                    {b.text && !b.goal && <MessageActions text={merged?.note ?? b.text} hover onQuote={quote && (() => quote(merged?.note ?? b.text))} />}
                  </div>
                </div>
                {b.afterResults && <span className="delegation-transcript-note">
                  <Icon name="clock" size={14} /> Sent during the wait, ran when the results landed
                </span>}
              </Fragment>);
            case "assistant": {
              if (settled && key === lastAssistantKey && collectedReport && b.text.trim() === collectedReport.trim()) return null;
              // The newest answer of a settled turn wears the bar; an earlier turn's closing answer with
              // no line to hold its Copy and Quote keeps them in a row shown to the pointer.
              const bar = settled && key === lastAssistantKey;
              const message = <AssistantMessage key={key} text={b.text} streaming={b.streaming} seq={b.seq} enter={enter} cwd={cwd}
                actions={bar && !footerKey ? answerActions() : null} hover={!bar && closing.bare.has(key)} quote={quote} onPath={messagePath} fileLinks={fileLinks}
                sources={sourcesByKey.get(key)} place={sessionId ? { sessionId, messageId: b.messageId } : null} />;
              return report && settled && key === lastAssistantKey
                ? <ReportFold key={key} id={report.id} text={b.text} failed={report.failed} className="msg-report">{message}</ReportFold>
                : message;
            }
            case "thinking": return null;
            case "tool": return <ToolCard key={key} block={b} sessionStatus={sessionStatus} enter={enter} nested={withEnter(it.nested, isEntering)} />;
            case "plan": return <PlanCard key={key} text={b.text} steps={b.steps} enter={enter}
              onExpand={onExpandPlan && (() => onExpandPlan(b.planId))} onImplementWith={onImplementWith} />;
            // Drawn once it is answered. While it waits, the live card at the foot of the column IS the
            // question, and a second copy of it here would be two places to answer one thing.
            case "question": return b.decision ? <AnsweredQuestion key={key} card={b.card} decision={b.decision} answers={b.answers} answeredByLead={b.answeredByLead} enter={enter} /> : null;
            // A failure Realm knows the answer to says the answer here, under the message, because
            // this is where the reader is already looking. The command is offered to copy and
            // nothing more, and not at all while the sign-in card holds the prompter's place: the
            // card is where this session signs in, and one way is the way to show.
            case "error": return <div key={key} className="msg-error" role="alert" data-enter={enter || undefined}>
              <Icon name="alert" size={14} />
              <div className="msg-error-body">
                <ErrorText text={b.message} />
                {b.fix?.command && !signInShown && <CommandCopy command={b.fix.command} />}
                {/* The agent's other accounts, each one click from finishing the turn there. Only on
                    the error the last turn ended on: an older one's turn has been moved on from. */}
                {b.accounts && onContinueOn && b === openError && (
                  <div className="msg-error-actions">
                    {b.accounts.map((a) => <button key={a.id} type="button" className="btn" onClick={() => onContinueOn(a.id)}>Continue on {a.label}</button>)}
                  </div>
                )}
              </div>
            </div>;
            // The shimmer the reader was watching, settled: same verb, past tense, with the wait it
            // cost them. It stays in the scrollback rather than vanishing with the spinner — "how
            // long did that take" is a question asked after the fact, not during.
            // A turn the user stopped says so, on the same quiet line and in the same place. It does
            // not get the run's playful past tense: "Simmered for 4s" reads as a job that finished.
            case "run": {
              if (subagentLedger && !b.failed && !b.stopped) return null;
              /* What the turn changed, just above the line that closes it — the "Edited N files" card,
                 Codex's. Only on a turn that changed something, and only where a transcript can act
                 on one. */
              const edited = edits?.cards.get(key);
              const measured = transcript.changes?.[b.ts];
              const quiet = !!(sessionId && !b.failed && !b.stopped);
              const closed = closing.byLine.get(key);
              const answer = closed && !(settled && closed.key === lastAssistantKey) ? closed.text : undefined;
              /* Files the reply already drew as cards are not gathered a second time. */
              const made = transcript.deliverables?.[b.ts];
              const gather = made && !made.files.every((f) => f.named);
              return <Fragment key={key}>
                {gather && checkout && <MadeInTurn deliverables={made} space={space} onOpen={(p) => checkout.onOpen(p, null)} />}
                {edited && turnEditing && <EditSummary edits={edited} enter={isEntering(editKey(key))}
                  undo={undoOffer(edited, edits!.turns, turnEditing.checkpoints, turnEditing.sessionId)}
                  onOpen={(p) => checkout?.onOpen(p, null)}
                  onReview={measured ? () => turnEditing.onReview(inCardOrder(measured, edited), edited.asked) : undefined}
                  onUndo={turnEditing.onUndo} />}
                {key === footerKey ? answerActions(
                  <span className="msg-run msg-footer-timing">
                    <span>{runSummary(b, eggs, packLabels)}</span>
                    <span className="msg-timing-separator" aria-hidden="true">·</span>
                    <time className="msg-run-at" dateTime={new Date(b.ts).toISOString()} title={stampTitle(b.ts)}>{stampLabel(b.ts, now)}</time>
                  </span>, edited?.checkpointId,
                ) : (
                  <div className="msg-run muted" data-enter={!quiet && enter ? true : undefined} data-quiet={quiet || undefined}>
                    {/* The turn's answer keeps its Copy and Quote in the line that closes it, shown
                        with the line, as the newest turn's bar holds its actions and its time. */}
                    {answer !== undefined && <MessageActions text={answer} hover={!quiet} onQuote={quote && (() => quote(answer))} />}
                    <span>{runSummary(b, eggs, packLabels)}</span>
                    {/* When it finished. A finished timestamp keeps the date it came from on its tooltip. */}
                    <time className="msg-run-at" tabIndex={quiet ? 0 : undefined}
                      dateTime={new Date(b.ts).toISOString()} title={stampTitle(b.ts)}>{stampLabel(b.ts, now)}</time>
                  </div>
                )}
              </Fragment>;
            }
            // The seam. Everything above it is one agent's voice and everything below is another's,
            // so it is drawn AS a seam — a rule across the column with the sentence set into it —
            // rather than as a card, which would read as one more thing an agent said.
            case "handoff": return <div key={key} className="msg-handoff" role="note" data-enter={enter || undefined}>
              {/* No glyph. The rule IS the mark — an icon here would make it a small card again,
                  which is the one thing a seam must not read as. */}
              <span>{b.note}</span>
              {b.attempt > 0 && <span className="msg-handoff-tries">after {b.attempt} {b.attempt === 1 ? "retry" : "retries"}</span>}
              {/* What the new agent was handed, opened beside the session as any file it names is. */}
              {b.summaryPath && checkout && <>
                <span className="msg-handoff-tries" aria-hidden="true">·</span>
                <button type="button" className="msg-handoff-link" title={b.summaryPath}
                  onClick={() => checkout.onOpen(b.summaryPath!, null)}>Summary</button>
              </>}
            </div>;
            // Present tense, because this one is about right now: it is the only block in the
            // transcript that will be replaced rather than joined by what comes next.
            // An auth wait says what it is waiting ON. "Retrying…" under a message that just said
            // the session expired reads as Realm ignoring it; the agent's credentials having been
            // re-read, and found sound, is the fact that makes another attempt sensible.
            case "retrying": return <div key={key} className="msg-run muted" data-enter={enter || undefined}>
              {b.reason === "auth"
                ? (b.attempt === 1 ? "Signed in — trying again…" : `Signed in — trying again (attempt ${b.attempt})…`)
                : (b.attempt === 1 ? "Retrying…" : `Retrying (attempt ${b.attempt})…`)}
            </div>;
            // The other seam, wearing the handover's shape because it reports the same kind of thing:
            // the transcript above this line is no longer what the agent below it is reading. Sharing
            // the class rather than copying it — two rules across the same column, half a pixel
            // apart in weight, would be a distinction that means nothing.
            case "compacted": return <div key={key} className="msg-handoff" role="note" data-enter={enter || undefined}>
              <span>Context compacted</span>
              {b.postTokens !== undefined && <span className="msg-handoff-tries">{formatTokens(b.preTokens)} → {formatTokens(b.postTokens)}</span>}
            </div>;
            // The third seam, and the same class again for the same reason: what a reader needs from
            // all three is "what is above this line is not what is below it", and drawing that three
            // slightly different ways would be a distinction that means nothing. The sentence is
            // built server-side so every surface tells it identically — this renders it, never
            // rewrites it.
            case "access_changed": return <AccessLine key={key} block={b} enter={enter} />;
            case "space_made": return <SpaceMadeLine key={key} block={b} enter={enter} />;
            case "design_edit": return <DesignEditLines key={key} block={b} enter={enter} />;
            case "context_reset": return <div key={key} className="msg-handoff" role="note" data-enter={enter || undefined}>
              <span>{b.note}</span>
            </div>;
            // Not a seam: one line saying Realm filled a sign-in, drawn in the same quiet style.
            case "signin_filled": return <div key={key} className="msg-handoff" data-signin-filled role="note" data-enter={enter || undefined}>
              <span>{b.note}</span>
            </div>;
            // A move is a seam too: the paths above it are under the old checkout's root. It wraps
            // rather than cut, because the end that gets cut is where the session went.
            case "moved": return <div key={key} className="msg-handoff" data-move role="note" data-enter={enter || undefined}>
              <span title={`${movedSentence(b)}\n${b.from.cwd} → ${b.to.cwd}`}>{movedSentence(b)}</span>
            </div>;
            // A move that did not happen changed nothing, so it is told as calmly as the seams are.
            // Where the session still is reads inline; the error that stopped it is the tooltip's.
            // A failure that did not keep where the session is says its step and reason instead.
            case "move_failed": {
              const line = moveFailedSentence(b);
              const left = moveLeftAsItWas(b.note, line);
              return b.from
                ? <div key={key} className="msg-handoff" data-move="failed" role="note" title={moveFailureReason(b.reason)} data-enter={enter || undefined}>
                  <span>{line}</span>
                  {left && <span className="move-failed-reason" data-selectable>{left}</span>}
                </div>
                : <div key={key} className="msg-handoff" data-move="failed" role="note" title={b.note} data-enter={enter || undefined}>
                  <span className="move-failed-head">Couldn't move this session.<span className="msg-handoff-tries">{moveStepLabel(b.step, agentLabel)}</span></span>
                  <span className="move-failed-reason" data-selectable>{moveFailureReason(b.reason)}</span>
                  {left && <span className="move-failed-reason" data-selectable>{left}</span>}
                </div>;
            }
            // Not a seam: nothing changed about the agent here, and wearing the seam's class would
            // say it had. This is a mark about the READER — where they stopped — so it is the one
            // rule in the column that carries the accent, and it says so in the second person.
            case "unseen-mark": return <div key={key} className="msg-unseen" role="separator" aria-label="New since you were here" data-enter={enter || undefined}>
              <span>New since you were here</span>
            </div>;
          }
        })}
        {/* Only what really is a permission keeps the Allow / Allow always / Deny gate — a question
            and a plan get cards of their own (`PendingRequest`). */}
        {requests.map(({ permission: p, leaving, chosen }) => {
          // Terminal view prints a yes-or-no as a line its prompter answers; the rest keep their card.
          const choices = face === "terminal" ? inlineChoices(p) : null;
          return choices
            ? <TerminalPermission key={p.requestId} permission={p} choices={choices} asker={asker} onDecide={(d) => onDecide(p.requestId, d)} />
            : <PendingRequest key={p.requestId} permission={p} asker={asker} autoFocus={focused && p === firstLive}
              enter={isEntering(permKey(p.requestId))} ownsEscape={requestsOwnEscape} leaving={leaving} chosen={chosen} onLeft={() => left(p.requestId)}
              onDecide={(...decision) => answer(p, ...decision)} />;
        })}
        {/* Plan 9 W2: BUI LoadingState's shimmer label — shown by the session's real status, never a clock.
            The word is this run's (run-label.ts), and `run.startedAt` holds it still: seeding it on
            anything that moves would re-roll the verb on every streaming delta. */}
        {sessionStatus === "moving" && transcript.move && <MoveProgress enter={isEntering(`moving:${transcript.move.moveId}`)} step={transcript.move.step} agent={agentLabel} onCancel={onCancelMove} />}
        {working && (face === "terminal"
          ? <div className="terminal-view t-working"><div className="t-block t-run"><span className="g" aria-hidden="true">✻</span><div className="x shimmer-text">{runLabelFor(transcript.run?.startedAt ?? 0, mode, eggs, packLabels, transcript.run?.runLabelPool).present}…</div></div></div>
          : <div className="msg-working muted" data-enter={isEntering(workingKey) || undefined}><span className="shimmer-text">{runLabelFor(transcript.run?.startedAt ?? 0, mode, eggs, packLabels, transcript.run?.runLabelPool).present}…</span></div>)}
        {/* Last in the column, so it reads as the closing line of the session rather than as another
            message in it. Draws nothing while a turn is live, and nothing on a session with nothing
            to count. */}
        {/* Terminal view says what the sub-agents are doing on their own lines, and prints no closing
            card: a terminal has nowhere to draw one. */}
        {face === "chat" && subagents && sessionId && waitingGroups.map((group) => (
          <DelegationWaitTray key={group.id} enter={isEntering(`waiting:${group.id}`)} leadId={sessionId} group={group} subagents={subagents} onOpen={onOpenSubagent} />
        ))}
        {face === "chat" && agentsBeside && waitingGroups.map((group) => (
          <DelegationWaitInline key={group.id} enter={isEntering(`waiting:${group.id}`)} group={group} />
        ))}
        {face === "chat" && !subagentLedger && <TranscriptSummary enter={isEntering(summaryKey)} blocks={transcript.blocks} status={sessionStatus} written={transcript.summary?.text ?? null} brief={brief?.text ?? null} whole={transcript.earlier === undefined} />}
        {afterMessages}
        </TeammateMentions.Provider>
        </TeammateCallsContext.Provider>
        </ToolWaiting.Provider>
        </ToolChanges.Provider>
        </DrawnToolSteps.Provider>
        </ToolCwd.Provider>
        </Finding.Provider>
        </div>
        </LeadSessionContext.Provider>
        {(landing || landedPrompt.current) && <div ref={tailRef} aria-hidden="true" />}
      </div>
      {/* Outside the scroller for the same reason, and AFTER it: the track reads the scroller's ref in
          its first layout effect, which React runs for an earlier sibling before this one's ref is
          attached. It also leaves the track just behind the prompter in the tab order, rather than
          behind every timestamp in the log. */}
      {track && <ScrollTrack scrollRef={ref} prompts={prompts} onJump={jump} now={now} onSave={onSave} reveal={reveal} onRevealed={onRevealed} />}
      {pill && <button className="pill new-msgs-pill" onClick={() => { setFloor(null); scrollToBottom(); }}><Icon name="arrowDown" size={12} /> New messages</button>}
    </div>
  );
}
