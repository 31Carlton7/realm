import { Icon, type IconName } from "@realm/ui";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";
import { AGENT_META, LOCAL_HOST, type AgentKind, AGENT_SKILL_SUPPORT, MAC_SKILL_ID, PLAN_PERMISSION_MODE, basenameOf, defaultAccountId, defaultModelKey, expandLinkChips, hasAccounts, holdsGoalMode, keepLiveRefs, offeredModes, sessionModeOf, type Item, type LinkChip, type MentionRef, type UnlabelledRef, type SessionMode, type TabEntry, type Skill, runnableCommands, scanMentions, sessionEvent, type UserCommand, type TurnChanges, SESSION_VIEWS, SESSION_VIEW_COPY, type SessionView } from "@realm/contracts";

/** A stable empty list for the commands selector. A fresh `[]` in the selector is a new reference on
 *  every render, which is how a zustand subscription turns into a render loop. */
const EMPTY_COMMANDS: readonly UserCommand[] = Object.freeze([]);

/** Stable empty array for `useSyncExternalStore`: a fresh `[]` per render reads as a change forever. */
const NO_LINKS: LinkChip[] = [];
import { sessionCounts, spaceCheckoutPath, useApp, useAppStore, type AppState, type DraftTab, type PickedAttachment, type TranscriptEntry } from "../../state/store";
import { desktopDictation } from "../../voice/use-dictation";
import { anchorVoice } from "../../voice/voice-anchor";
import { agentAvailability, isBlocked } from "../../state/agent-availability";
import type { PaneProps } from "../registry";
import type { MenuItem } from "../../components/Menu";
import { Composer, checkoutMenuItems } from "./Composer";
import { HeldSends, StoppedComputer } from "./HeldSends";
import type { QueueActions } from "./ComposerQueue";
import { useFileDrop } from "../../components/use-file-drop";
import { InstallCard } from "./InstallCard";
import { Transcript } from "./Transcript";
import { TerminalDock } from "./TerminalDock";
import { blockKey, emptyTranscript, reduceTranscript, type UserBlock } from "./transcript-model";
import { promptHint } from "./prompt-hint";
import { latestTodos } from "./session-todos";
import { ShellGlyph } from "../../components/ShellGlyph";
import { SessionSummaryHost, useSummaryLive } from "./SessionSummary";
import { SessionFilesHost } from "./SessionFiles";
import { GoalStrip } from "./GoalStrip";
import { SessionBackdrop } from "./HeroBackdrop";
import { useEarlierAgents, useSessionSubagents } from "./session-subagents";
import { orchestratorOrder } from "../agents-tab/subagent-state";
import { useAsSubagent } from "../agents-tab/SubagentViewer";
import { useSelectInRealm } from "../../app-pick/start";
import { useTranscriptHold } from "../../state/use-transcript-hold";
import { PathMenu, asRef } from "./PathMenu";
import { SessionTui } from "./SessionTui";
import { TerminalPrompter } from "./TerminalPrompter";
import { moveTargetLabel } from "./move-place";
import type { SlashCommand } from "./slash-commands";
import { recentSkillIds, rememberSkillUse } from "./slash-skills";
import { sessionAsker } from "./PendingRequest";
import { MediaSessionContext } from "../../components/viewer/open";
import { capabilities } from "../../platform";
import { visibleAgentsSession } from "../../state/view-room";
import { FindBar } from "../../find/FindBar";
import { HomeGroups } from "../../components/home/HomeGroups";
import { ToolThumbOpen } from "./ToolThumbs";

/** Stable empty array: a fresh `[]` from the selector on every render makes useSyncExternalStore
 *  re-render (and warn) forever. */
const NO_ATTACHMENTS: PickedAttachment[] = [];
const NO_SKILLS: Skill[] = [];
const NO_MENTIONS: string[] = [];
const NO_REFS: MentionRef[] = [];
const NO_TABS: DraftTab[] = [];
const NO_SAVED: number[] = [];

const STATUS_LABEL = { idle: "Idle", running: "Running", waiting_permission: "Needs permission", error: "Error", ended: "Ended", moving: "Moving" } as const;


/** PanelBar right-side meta for a session item: model label, cost (only once real spend exists), status dot.
 *  PanelBar owns the icon + title; this is everything the old .session-header showed on its right. */
export function SessionMeta({ item }: { item: Item }) {
  const id = item.refId;
  const status = useApp((s) => s.sessionStatus[id] ?? s.sessions[id]?.status ?? "idle");
  // A new session's prompter, before its first send, is not a session that is idle: there is nothing
  // yet to have a state, so the bar draws none.
  const unstarted = useApp((s) => (s.sessions[id]?.lastEventSeq ?? 0) === 0 && (s.transcripts[id]?.lastSeq ?? 0) === 0);
  if (unstarted && status === "idle") return null;
  return (
    <>
      {/* The status dot, alone. The cost used to sit here; it now rides the summary button, which is
          where the rest of what a session produced already lives — and a number in the bar was one
          more thing competing with the title for a strip that has four buttons on the other end. */}
      <span className="status-dot" data-status={status} title={STATUS_LABEL[status]} aria-label={`Status: ${STATUS_LABEL[status]}`} />
    </>
  );
}

/** What each mode's `/`-command says in the picker. The ids ARE the mode ids — `/plan`, `/ask`,
 *  `/build`, `/goal` — because a command is typed from memory and the word it is named after is the
 *  word on the chip. */
const MODE_COMMAND: Record<SessionMode, { label: string; hint: string; icon: "tool" | "plan" | "search" | "target" }> = {
  build: { label: "Build", hint: "Read, write and run — the usual way", icon: "tool" },
  plan: { label: "Plan", hint: "Work out an approach without changing anything", icon: "plan" },
  ask: { label: "Ask", hint: "Questions only — no edits, no commands", icon: "search" },
  goal: { label: "Goal", hint: "Work towards an objective across turns", icon: "target" },
};

/**
 * A session's own actions, as data — one list, read by the bar and by the ⋯ menu.
 *
 * Data rather than a component per button, because the two halves have to agree: the bar draws the
 * first `keep` of them (components/pane-bar-fit.ts) and the menu picks up exactly where it left off.
 *
 * What is here is what is about THIS session, and nothing else: the panels that dock to the session's
 * own pane. The tools a session opens beside itself — documents, the terminal, its agents, a page, a
 * device, a machine — are launched from the side pane they open in (`side-tools.ts`), which is where
 * the seven glyphs this bar used to carry now live. A bar of icons that each open something somewhere
 * else said nothing about the session it headed, and was the loudest thing at the top of the window.
 */
type BarAction = {
  id: string;
  /** The menu's wording: a phrase, because a row has room for one. */
  label: string;
  /** The button's tooltip: the short form of the same thing. */
  title: string;
  icon: IconName;
  /** The button's accessible name, which names the pane — two session panes in a split otherwise
   *  offer a screen reader two identically-named buttons. The menu row is already inside a menu
   *  labelled for the pane, so it takes the plain `label`. */
  aria: string;
  onSelect: () => void;
  /** A toggle: `data-on` on the button, a tick in the menu. */
  on?: boolean;
  /** `aria-pressed` instead of `data-on`. The two are one appearance and two accessible names: a
   *  toggle whose NAME holds still takes `pressed`; one whose name flips to its next action takes
   *  `on`, because "Hide terminal, pressed" is a sentence at war with itself. */
  pressed?: boolean;
  /** It opens a docked panel rather than doing something — the button says so. */
  dialog?: boolean;
};

function useSessionActions(item: Item): BarAction[] {
  const id = item.refId;
  const dock = useApp((s) => s.sessionDock[id]?.kind);
  const toggleSessionDock = useApp((s) => s.toggleSessionDock);
  const closeSessionDock = useApp((s) => s.closeSessionDock);
  const terminalDocked = useApp((s) => s.terminalDock === "bottom");
  const showSessionTerminal = useApp((s) => s.showSessionTerminal);
  const summaryLive = useSummaryLive(item);
  const run = useApp((s) => s.run);
  return useMemo(() => {
    const list: BarAction[] = [];
    /* What the session made, from both of the places that know: the summary, folded out of the
       transcript (outputs, sources, plans, spend), and its files, read off the disk — which is the
       only list that has a file a shell line or a script wrote. Two answers to one question ("where
       did that go?") are one control, and the panel says which it is showing (DockViews). Always
       offered, because the files always have something to show; it opens on the summary once there
       is one. */
    const open = dock === "summary" || dock === "files";
    list.push({
      id: "summary", label: "Summary and files", title: "Summary and files", icon: "info",
      aria: `Summary and files for ${item.title}`, dialog: true, on: open,
      onSelect: () => (open ? closeSessionDock(id) : toggleSessionDock(id, { kind: summaryLive ? "summary" : "files" })),
    });
    /* The terminal is a tab of the side pane, launched from there — unless Settings has docked it to
       this pane's foot, where it is the session's own panel and this bar is what shows and hides it. */
    if (terminalDocked) list.push({
      id: "terminal", label: "Terminal", title: "Terminal (⌘J)", icon: "terminal",
      aria: `${dock === "terminal" ? "Hide" : "Show"} terminal for ${item.title}`, dialog: true, pressed: dock === "terminal",
      onSelect: () => run(() => showSessionTerminal(id)),
    });
    return list;
  }, [id, item.title, dock, terminalDocked, summaryLive, toggleSessionDock, closeSessionDock, showSessionTerminal, run]);
}

/**
 * PanelBar action cluster for a session. `keep` is how many of the list above still fit as buttons;
 * the rest are in the ⋯ menu, put there by `useSessionMenuItems`.
 *
 * The two hosts are outside the slice on purpose: each mounts a docked panel and its lightbox, and
 * those have to stay whatever the bar has room for. An action that moved into the ⋯ menu must still
 * be able to open the thing it opens.
 */
export function SessionPanelActions({ item, keep }: { item: Item; keep: number }) {
  const actions = useSessionActions(item);
  return (<>
    {actions.slice(0, keep).map((a) => (
      <button key={a.id} className="icon-btn" data-on={a.on || undefined}
        aria-label={a.aria} title={a.title} aria-pressed={a.pressed}
        aria-haspopup={a.dialog ? "dialog" : undefined}
        aria-expanded={a.dialog ? (a.on ?? a.pressed ?? false) : undefined}
        onClick={a.onSelect}>
        {a.id === "summary" ? <ShellGlyph name="info" size={16} /> : <Icon name={a.icon} size={14} />}
      </button>
    ))}
    <SessionSummaryHost item={item} />
    <SessionFilesHost item={item} />
  </>);
}

/** Each session view's glyph, as the ••• menu draws it. */
const VIEW_ICONS = { chat: "chat", terminal: "sourceCode", native: "terminal" } as const satisfies Record<SessionView, IconName>;

/**
 * What the session's ⋯ "Move to" lists, or null when the checkout chip would not offer a move: the
 * session has not started (the chip switches its checkout outright), it is a teammate's, a move is
 * waiting or under way, or there is nowhere else to go. The chip reads the same rules in the Composer.
 */
function useMoveTargets(item: Item) {
  const id = item.refId;
  const session = useApp((s) => s.sessions[id]);
  const started = useApp((s) => (s.sessions[id]?.lastEventSeq ?? 0) > 0 || (s.transcripts[id]?.lastSeq ?? 0) > 0);
  const status = useApp((s) => s.sessionStatus[id] ?? s.sessions[id]?.status ?? "idle");
  const pending = useApp((s) => s.pendingMoves[id] !== undefined);
  const teammate = useApp((s) => s.teammates[item.spaceId]?.some((t) => t.homeSessionId === id) ?? false);
  const environments = useApp((s) => s.environments);
  const space = useApp((s) => s.spaces.find((sp) => sp.id === session?.spaceId));
  const isRepo = useApp((s) => { const path = session ? spaceCheckoutPath(s, session.spaceId) : null; return path !== null && !!s.gitInfo[path]; });
  return useMemo(() => {
    if (item.kind !== "session" || !session || !started || teammate || pending || status === "moving") return null;
    const own = Object.values(environments).filter((e) => e.spaceId === session.spaceId);
    if (own.length < 2 && !isRepo) return null;
    return { environments: own, currentId: session.environmentId, spaceName: space?.name ?? "this space", spaceIcon: space?.icon, hasNewWorktree: isRepo };
  }, [item.kind, session, started, teammate, pending, status, environments, space, isRepo]);
}

/** The overflow, as menu rows — the same cluster, continued. The separator goes BELOW them so they
 *  read as the group they came from rather than as the first of the layout rows. */
export function useSessionMenuItems(item: Item, keep: number): MenuItem[] {
  const actions = useSessionActions(item);
  const shareSession = useApp((s) => s.shareSession);
  const view = useApp((s) => s.sessionViewOverrides[item.refId] ?? s.sessionViewDefault);
  const setSessionView = useApp((s) => s.setSessionView);
  const run = useApp((s) => s.run);
  const openSheet = useApp((s) => s.openSheet);
  const moveTargets = useMoveTargets(item);
  const started = useApp((s) => (s.sessions[item.refId]?.lastEventSeq ?? 0) > 0 || (s.transcripts[item.refId]?.lastSeq ?? 0) > 0);
  const openSideChat = useApp((s) => s.openSideChat);
  const forkSessionNow = useApp((s) => s.forkSessionNow);
  return useMemo(() => {
    if (item.kind !== "session") return [];
    /* Beside Rename: like it, an act on the session itself rather than on the pane showing it. */
    const share: MenuItem = { label: "Share as web page…", icon: <Icon name="browser" size={14} />, noAgent: "session share", onSelect: () => shareSession(item.refId) };
    /* Both carry the conversation so far, so before the first message there is nothing to carry. */
    const branch: MenuItem[] = started ? [
      { label: "Side chat", icon: <Icon name="comment" size={14} />, title: "Ask about this session beside it, starting in Plan",
        onSelect: () => run(() => openSideChat(item.refId)) },
      { label: "Fork", icon: <Icon name="fork" size={14} />, title: "A new session in a new worktree, at this session's files as they are now",
        onSelect: () => run(() => forkSessionNow(item.refId)) },
    ] : [];
    /* Three rows that act as one choice, fenced off as a group, the one in force ticked. */
    const views = SESSION_VIEWS.map((v): MenuItem => ({ label: SESSION_VIEW_COPY.options[v], icon: <Icon name={VIEW_ICONS[v]} size={14} />,
      checked: view === v, onSelect: () => run(() => setSessionView(item.refId, v)) }));
    /* Beside Share, which is also an act on the session itself. The targets are the checkout chip's. */
    const move: MenuItem[] = moveTargets
      ? [{ kind: "submenu", label: "Move to", icon: <Icon name="branch" size={14} />,
        items: checkoutMenuItems({ ...moveTargets, pick: (envId) => { if (envId !== moveTargets.currentId) openSheet({ kind: "move-session", sessionId: item.refId, to: { kind: "environment", environmentId: envId } }); },
          newWorktree: () => openSheet({ kind: "move-session", sessionId: item.refId, to: { kind: "worktree" } }) }) }]
      : [];
    const overflow = actions.slice(keep);
    if (overflow.length === 0) return [share, ...move, ...branch, { kind: "separator" }, ...views];
    /* Fenced on both sides: these are the bar's cluster, continued, and without the leading rule they
       read as a continuation of the views instead. */
    return [
      share,
      ...move,
      ...branch,
      { kind: "separator" },
      ...views,
      { kind: "separator" },
      ...overflow.map((a): MenuItem => ({
        label: a.label,
        icon: <Icon name={a.icon} size={14} />,
        // A toggle keeps saying which way it is pointing; a plain action must not grow a tick column.
        checked: a.on ?? a.pressed,
        onSelect: a.onSelect,
      })),
      { kind: "separator" },
    ];
  }, [actions, keep, item.kind, item.refId, shareSession, view, setSessionView, run, moveTargets, openSheet, started, openSideChat, forkSessionNow]);
}

/**
 * Where a peek's prompter would be (W11b): what the tab is, which space the session lives in when it
 * is not this one, and the way in. Peeks answer cards and nothing more — no composer, by the user's
 * decision — so writing to the session is opening it, and the button says where that will be.
 */
function PeekBar({ spaceName, elsewhere, onOpen }: { spaceName: string; elsewhere: boolean; onOpen: () => void }) {
  return (
    <div className="peek-bar" role="group" aria-label="Peek">
      <span className="peek-where"><Icon name="peek" size={14} /><span className="peek-where-text">{elsewhere ? `Peek · ${spaceName}` : "Peek"}</span></span>
      <button type="button" className="btn" onClick={onOpen}
        title={elsewhere ? `Switches to ${spaceName} and opens it there` : "Keeps it as a tab here"}>Open session</button>
    </div>
  );
}

/**
 * A side chat's head: whose side chat it is, and Add to chat, which puts this side chat into that
 * session's prompter as a chip. The person still decides what to send with it.
 */
function SideChatHead({ sessionId, sourceId }: { sessionId: string; sourceId: string }) {
  const source = useApp((s) => s.sessions[sourceId]);
  const self = useApp((s) => s.sessions[sessionId]);
  const added = useApp((s) => s.draftSessionRefs[sourceId]?.some((r) => r.sessionId === sessionId) ?? false);
  const addSessionRef = useApp((s) => s.addSessionRef);
  return (
    <div className="side-chat-head" role="group" aria-label="Side chat">
      <span className="peek-where"><Icon name="comment" size={14} /><span className="peek-where-text">{source ? `Side chat of ${source.title}` : "Side chat"}</span></span>
      {source && self && (
        <button type="button" className="btn" disabled={added}
          title={added ? `In ${source.title}'s prompter` : `Puts this side chat in ${source.title}'s prompter, to send when you choose`}
          onClick={() => addSessionRef(sourceId, { sessionId, title: self.title, agent: self.agentKind })}>
          {added ? "Added" : "Add to chat"}
        </button>
      )}
    </div>
  );
}

/** Stable, so a pane with no references hands the Composer the same array every render. */
const EMPTY_REFS: readonly { sessionId: string; title: string; agent: string }[] = [];

const trimSlash = (path: string): string => path.replace(/\/+$/, "");

/** Transcript + composer for one agent session (item.refId = session id). PanelBar renders the header. */
export function SessionPane({ item, visible, focused = false }: PaneProps) {
  const id = item.refId;
  const session = useApp((s) => s.sessions[id]);
  const items = useApp((st) => st.items);
  const sessions = useApp((st) => st.sessions);
  const sessionRefs = useApp((st) => st.draftSessionRefs[id]) ?? EMPTY_REFS;
  const addSessionRef = useApp((st) => st.addSessionRef);
  const removeSessionRef = useApp((st) => st.removeSessionRef);
  const [refNote, setRefNote] = useState<string | null>(null);
  /* The agent kind is read off the session the item points at, so the pill wears the right mark. A
     session whose row has not loaded yet falls back to this one's kind rather than to nothing —
     a pill with no mark reads as a broken image. */
  const sessionAgent = (refId: string): string => sessions[refId]?.agentKind ?? session?.agentKind ?? "claude";
  const status = useApp((s) => s.sessionStatus[id] ?? s.sessions[id]?.status ?? "idle");
  /* A warm pane that is not on screen keeps the transcript it last drew rather than following the
     store: a streaming answer would otherwise re-render and re-parse in up to three hidden panes per
     pane, every frame, for nobody. The selector changes with `visible`, so the render that shows the
     pane reads the transcript as it is then, before it paints. */
  const held = useRef<{ id: string; entry: TranscriptEntry | undefined } | null>(null);
  const entry = useApp(useCallback((s: AppState): TranscriptEntry | undefined => {
    if (!visible && held.current?.id === id && held.current.entry) return held.current.entry;
    return s.transcripts[id];
  }, [visible, id]));
  held.current = { id, entry };
  const spaces = useApp((s) => s.spaces);
  const moveSessionToSpace = useApp((s) => s.moveSessionToSpace);
  const cancelSessionMove = useApp((s) => s.cancelSessionMove);
  const pendingMoveTo = useApp((s) => { const to = s.pendingMoves[id]; return to ? moveTargetLabel(to, s.environments) : null; });
  const openSession = useApp((s) => s.openSession);
  const sendMessage = useApp((s) => s.sendMessage);
  const delegationGroups = useApp((s) => s.delegationGroups[id]);
  const agentsBeside = useApp((s) => visibleAgentsSession(s) === id);
  const retryDelegationReports = useApp((s) => s.retryDelegationReports);
  const interruptSession = useApp((s) => s.interruptSession);
  const appStore = useAppStore();
  const dictation = useMemo(() => (capabilities().dictation ? desktopDictation(() => appStore.getState().voicePrefs.microphone) : null), [appStore]);
  const voiceOn = useApp((s) => s.voicePrefs.conversation) && capabilities().dictation;
  const openVoice = useApp((s) => s.openVoice);
  const queued = useApp((s) => s.sessionQueues[id]);
  const queueTurn = useApp((s) => s.queueTurns[id] ?? null);
  const midTurnMode = useApp((s) => s.midTurnMode);
  // This session's own agent's row. A warning about the Claude account means nothing in a Cursor
  // pane, so the row is selected by kind rather than showing whichever provider warned last.
  const planLimits = useApp((s) => s.planLimits.find((r) => r.agentKind === s.sessions[id]?.agentKind) ?? null);
  const refreshSessionQueue = useApp((s) => s.refreshSessionQueue);
  const releaseQueuedPrompt = useApp((s) => s.releaseQueuedPrompt);
  const beginQueuedEdit = useApp((s) => s.beginQueuedEdit);
  const cancelQueuedEdit = useApp((s) => s.cancelQueuedEdit);
  const saveQueuedEdit = useApp((s) => s.saveQueuedEdit);
  const dequeuePrompt = useApp((s) => s.dequeuePrompt);
  const moveQueuedPrompt = useApp((s) => s.moveQueuedPrompt);
  const retryLastTurn = useApp((s) => s.retryLastTurn);
  const rateMessage = useApp((s) => s.rateMessage);
  const respondPermission = useApp((s) => s.respondPermission);
  const setParkedPermission = useApp((s) => s.setParkedPermission);
  const openSheet = useApp((s) => s.openSheet);
  const openAgentsTabFor = useApp((s) => s.openAgentsTab);
  const forkFromCheckpoint = useApp((s) => s.forkFromCheckpoint);
  const setSessionOptions = useApp((s) => s.setSessionOptions);
  const setSessionAgent = useApp((s) => s.setSessionAgent);
  const switchSessionAgent = useApp((s) => s.switchSessionAgent);
  const accounts = useApp((s) => s.accounts);
  const accountSignIns = useApp((s) => s.accountSignIns);
  const refreshAccounts = useApp((s) => s.refreshAccounts);
  const addAccount = useApp((s) => s.addAccount);
  const setSessionAccount = useApp((s) => s.setSessionAccount);
  const sendAccountSignInCode = useApp((s) => s.sendAccountSignInCode);
  const cancelAccountSignIn = useApp((s) => s.cancelAccountSignIn);
  const removeAccount = useApp((s) => s.removeAccount);
  const agentHasAccounts = useApp((s) => { const k = s.sessions[id]?.agentKind; return k ? hasAccounts(k) : false; });
  const setSessionMode = useApp((s) => s.setSessionMode);
  const planReturn = useApp((s) => s.planReturn[id] ?? null);
  /* Looked at, not opened: a peek keeps the transcript and its cards and gives up the prompter. */
  const peek = useApp((s) => s.peek?.item.id === item.id);
  const view = useApp((s) => s.sessionViewOverrides[id] ?? s.sessionViewDefault);
  const terminalPrompter = useApp((s) => s.terminalPrompter);
  const activeSpaceId = useApp((s) => s.activeSpaceId);
  const openPeek = useApp((s) => s.openPeek);
  const run = useApp((s) => s.run);
  // The list the picker's foot draws, read once: everything after rides `accounts.changed`.
  useEffect(() => { if (agentHasAccounts) run(() => refreshAccounts()); }, [agentHasAccounts, run, refreshAccounts]);
  const markSessionSeen = useApp((s) => s.markSessionSeen);
  /* Stable, so the queue's rows are not handed a new set of callbacks on every keystroke of the draft. */
  const queueActions = useMemo<QueueActions>(() => ({
    onRelease: (queuedId) => run(() => releaseQueuedPrompt(id, queuedId)),
    onDrop: (queuedId) => run(() => dequeuePrompt(id, queuedId)),
    onBeginEdit: (queuedId) => beginQueuedEdit(id, queuedId).catch(() => false),
    onSaveEdit: (queuedId, text, drivenBy) => run(() => saveQueuedEdit(id, queuedId, text, drivenBy)),
    onCancelEdit: (queuedId) => run(() => cancelQueuedEdit(id, queuedId)),
    onMove: (queuedId, before) => run(() => moveQueuedPrompt(id, queuedId, before)),
  }), [id, run, releaseQueuedPrompt, dequeuePrompt, beginQueuedEdit, saveQueuedEdit, cancelQueuedEdit, moveQueuedPrompt]);
  const transcript = entry?.t ?? emptyTranscript();
  const { brief, report } = useAsSubagent(session, transcript.blocks, status);
  /* Having the pane with the keyboard IS reading it. `applySessionEvent` stamps what arrives while the
     pane is focused; this stamps what was already here when the focus did. Without it a session
     opened to read its news kept the unread ring — and its row in every list of what needs you —
     until it said something new. Unfocused, nothing: a pane restored behind another one has been
     opened, not read. Nor in a window nobody is looking at — and coming back to the window is when
     the focused pane is read, so the effect runs again then. */
  const readTo = entry?.lastSeq ?? 0;
  const windowActive = useApp((s) => s.windowActive);
  useEffect(() => { if (focused && windowActive && readTo > 0) void run(() => markSessionSeen(id)); }, [focused, windowActive, readTo, id, markSessionSeen, run]);
  /* "Mark as unread" on a session being looked at holds it unread until the person leaves it: the pane
     losing the keyboard, closing, or this one showing another session. Coming back reads it as usual. */
  const releaseUnreadHold = useApp((s) => s.releaseUnreadHold);
  useEffect(() => () => releaseUnreadHold(id), [id, focused, releaseUnreadHold]);
  // Store-owned, keyed by session id (A-M9): layout reshapes/remounts never lose typed text, and a
  // suggestion chip in the empty state can fill the draft without sending it. The pane only WRITES it;
  // the composer reads it (`DraftedComposer`), so a keystroke re-renders the composer and not this.
  const setDraft = useApp((s) => s.setDraft);
  const onboardingSession = useApp((s) => s.onboardingSessionId === id);
  const [firstRunSession] = useState(onboardingSession);
  const onboardingFolded = useApp((s) => s.onboardingFolded);
  /* `session` is not proven until the early return below, and a hook cannot move past it — hence the
     optional chain. The store refreshes this list when a session opens; the pane only reads it. */
  const sessionCommands = useApp((s) => s.sessionCommands[id] ?? EMPTY_COMMANDS);
  const expandCommand = useApp((s) => s.expandCommand);
  const startGoal = useApp((s) => s.startGoal);
  const setGoalStatus = useApp((s) => s.setGoalStatus);
  const resumeGoal = useApp((s) => s.resumeGoal);
  const clearGoal = useApp((s) => s.clearGoal);
  const addLinkChip = useApp((s) => s.addLinkChip);
  const selectInRealm = useSelectInRealm(id);
  const draftLinks = useApp((s) => s.draftLinks[id] ?? NO_LINKS);
  // Attachments are part of the draft and are held the same way, for the same reason.
  const attachments = useApp((s) => s.pendingAttachments[id] ?? NO_ATTACHMENTS);
  // The @-mention picker's source (W4): the space's library, narrowed to what THIS session's agent can
  // be handed — empty for a Cursor (or fake) session, which is what keeps `@` from opening anything
  // there. `spaceSkills` rows are store-held references, so the memo only re-filters on real change.
  const spaceSkillList = useApp((s) => { const sess = s.sessions[id]; return (sess && s.spaceSkills[sess.spaceId]) || NO_SKILLS; });
  /* @Mac: the `mac` skill, offered wherever the space's library holds it — on or off, and whatever the
     agent, because where it cannot be invoked it is handed over by its instructions instead. */
  const macSkill = useMemo(() => spaceSkillList.find((k) => k.id === MAC_SKILL_ID && k.valid) ?? null, [spaceSkillList]);
  const agentKind = useApp((s) => s.sessions[id]?.agentKind);
  /* What harnesses have said about fast mode, per model — the answer a session that has not started
     yet can offer the switch on. Its own `init` overrides it the moment it has one. */
  const fastSupport = useApp((s) => s.fastSupport);
  const effortSupport = useApp((s) => s.effortSupport);
  const defaultModel = useApp((s) => (session ? s.modelDefaults[defaultModelKey(session.agentKind, session.accountId)] ?? null : null));
  const mentionSkills = useMemo(
    () => (agentKind && AGENT_SKILL_SUPPORT[agentKind] === "injected" ? spaceSkillList.filter((k) => k.enabled && k.valid) : NO_SKILLS),
    [agentKind, spaceSkillList],
  );
  // The transcript recognises a sent message's `@name` against this same live set, so a bubble's
  // chips and the composer's agree about what is a skill and what is just an address.
  const liveMentionIds = useMemo(() => {
    const ids = mentionSkills.map((k) => k.id);
    return macSkill && !ids.includes(MAC_SKILL_ID) ? [...ids, MAC_SKILL_ID] : ids;
  }, [mentionSkills, macSkill]);
  // The "+ → Skills" picker's source: the same space list, unfiltered by enabled — the picker's whole
  // job is to show what is NOT on yet. Still gated on the agent, because a Cursor session cannot be
  // handed a skills directory at all and a picker there would promise something that never arrives.
  const allSkills = useMemo(
    () => (agentKind && AGENT_SKILL_SUPPORT[agentKind] === "injected" ? spaceSkillList : NO_SKILLS),
    [agentKind, spaceSkillList],
  );
  // Read once per space and again after a send that named one; nothing else writes it.
  const [recentSkills, setRecentSkills] = useState(() => (session ? recentSkillIds(session.spaceId) : []));
  const draftMentionIds = useApp((s) => s.draftMentions[id] ?? NO_MENTIONS);
  // Recognised mentions whose skill has since been disabled/deleted — the draft still carries the
  // token, so the prompter warns that it will go as plain text.
  const staleMentions = useMemo(() => {
    const live = new Set(liveMentionIds);
    return draftMentionIds.filter((m) => !live.has(m));
  }, [draftMentionIds, liveMentionIds]);
  const attachFiles = useApp((s) => s.attachFiles);
  const attachFromPicker = useApp((s) => s.attachFromPicker);
  const removeAttachment = useApp((s) => s.removeAttachment);
  // Under-strip + "+" menu (Plan 12 W1).
  const hosts = useApp((s) => s.hosts);
  const loadHosts = useApp((s) => s.loadHosts);
  useEffect(() => { loadHosts().catch(() => {}); }, [loadHosts]);
  const userName = useApp((s) => s.userName);
  const environments = useApp((s) => s.environments);
  const setSessionEnvironment = useApp((s) => s.setSessionEnvironment);
  const pickSessionHost = useApp((s) => s.pickSessionHost);
  const setSessionHost = useApp((s) => s.setSessionHost);
  const loadHostProjects = useApp((s) => s.loadHostProjects);
  const sessionHost = session?.host ?? LOCAL_HOST;
  const hostProjects = useApp((s) => s.hostProjects[sessionHost] ?? null);
  // The project chip on another computer lists what Realm has there, read again each time it goes there.
  useEffect(() => { if (sessionHost !== LOCAL_HOST) loadHostProjects(sessionHost).catch(() => {}); }, [sessionHost, loadHostProjects]);
  const loadCloneSource = useApp((s) => s.loadCloneSource);
  const cloneSource = useApp((s) => s.cloneSources[id] ?? null);
  // What "Clone this space's repo" would clone: this Mac's checkout, read when the session goes there.
  useEffect(() => { if (sessionHost !== LOCAL_HOST) loadCloneSource(id).catch(() => {}); }, [sessionHost, id, loadCloneSource]);
  const heldForHost = useApp((s) => (sessionHost === LOCAL_HOST ? null : s.sessionHeld[id] ?? null));
  const loadSessionHeld = useApp((s) => s.loadSessionHeld);
  const powerComputer = useApp((s) => s.powerComputer);
  useEffect(() => { if (sessionHost !== LOCAL_HOST) loadSessionHeld(id).catch(() => {}); }, [sessionHost, id, loadSessionHeld]);
  const heldHostName = hosts.find((h) => h.id === heldForHost?.hostId)?.name ?? "This computer";
  const moveSessionToNewWorktree = useApp((s) => s.moveSessionToNewWorktree);
  // A plain folder has no worktrees, so its prompter offers none (store.ts, `spaceIsPlainFolder`).
  // Until git has answered for the space's checkout the prompter offers none either, and holds the
  // workspace chip rather than drawing a caret the answer may take back.
  const checkoutPath = useApp((s) => (session ? spaceCheckoutPath(s, session.spaceId) : null));
  const checkoutGit = useApp((s) => (checkoutPath === null ? "none" : !(checkoutPath in s.gitInfo) ? "unknown" : s.gitInfo[checkoutPath] === null ? "plain" : "repo"));
  const refreshGitInfo = useApp((s) => s.refreshGitInfo);
  useEffect(() => { if (checkoutPath !== null && checkoutGit === "unknown") run(() => refreshGitInfo(checkoutPath)); }, [checkoutPath, checkoutGit, refreshGitInfo, run]);
  const connectors = useApp((s) => { const sess = s.sessions[id]; return (sess && s.connectors[sess.spaceId]) ?? null; });
  const refreshConnectors = useApp((s) => s.refreshConnectors);
  const attachFoldersFromPicker = useApp((s) => s.attachFoldersFromPicker);
  const openSpacePage = useApp((s) => s.openSpacePage);
  const setSkillEnabled = useApp((s) => s.setSkillEnabled);
  const spaceEnvironments = useMemo(
    () => Object.values(environments).filter((e) => session && e.spaceId === session.spaceId),
    [environments, session],
  );
  // The environments map loads with the profile, which may be BEFORE this session (and its
  // lazily-created primary row) exists — so a session whose own environment is missing from the map
  // re-fetches its space's once. Also what makes the diff button above appear.
  const refreshEnvironments = useApp((s) => s.refreshEnvironments);
  const missingOwnEnv = session !== undefined && !environments[session.environmentId];
  const ownSpace = session?.spaceId ?? null;
  useEffect(() => { if (missingOwnEnv) run(() => refreshEnvironments(ownSpace)); }, [missingOwnEnv, ownSpace, refreshEnvironments, run]);
  /* Once per mounted session: the pane catching up on a queue that filled while it was closed. */
  useEffect(() => { run(() => refreshSessionQueue(id)); }, [id, refreshSessionQueue, run]);
  /* The turns saved in this log, for its track, read once as the pane mounts and kept by `session.saved`;
     and a prompt to open AT, when the Library sent the reader here for one. */
  const savedSeqs = useApp((s) => s.savedTurns[id] ?? NO_SAVED);
  const saveTurn = useApp((s) => s.saveTurn);
  const refreshSavedTurns = useApp((s) => s.refreshSavedTurns);
  useEffect(() => { run(() => refreshSavedTurns(id)); }, [id, refreshSavedTurns, run]);
  const onSaveTurn = useCallback((seq: number, saved: boolean) => { run(() => saveTurn(id, seq, saved)); }, [id, saveTurn, run]);
  const promptFor = useApp((s) => (s.promptFor?.sessionId === id ? s.promptFor : null));
  const promptTaken = useApp((s) => s.promptTaken);
  /* A long session opens on its newest turns; scrolling up past them, or a saved turn further back,
     reads the log back to there. A failed read says so like any other action. */
  const loadEarlierEvents = useApp((s) => s.loadEarlierEvents);
  const loadEventsThrough = useApp((s) => s.loadEventsThrough);
  const onEarlier = useCallback((throughSeq?: number) => {
    const read = throughSeq === undefined ? loadEarlierEvents(id) : loadEventsThrough(id, throughSeq);
    run(() => read);
    return read;
  }, [id, loadEarlierEvents, loadEventsThrough, run]);
  const gitInfo = useApp((s) => { const cwd = s.sessions[id]?.cwd; return cwd ? s.gitInfo[cwd] ?? null : null; });
  const changes = useApp((s) => { const cwd = s.sessions[id]?.cwd; return cwd ? s.diffs[cwd] ?? null : null; });
  // What is docked to this pane's right edge, if anything — one strip, one occupant.
  const dock = useApp((s) => s.sessionDock[id]);
  const closeSessionDock = useApp((s) => s.closeSessionDock);
  const terminalDocked = useApp((s) => s.terminalDock === "bottom");
  /* A callback ref, and the panel is gated on the STATE it sets — not on the ref alone.
     React attaches refs bottom-up, so a child rendered inside this div runs its own layout effect
     before this div's ref is assigned: the panel measured `null`, fell back to the whole window,
     and pinned itself without the pane ever being told to make room. Setting state re-renders once
     with the node in hand, which is what the gate below waits for. */
  const paneRef = useRef<HTMLDivElement | null>(null);
  const [paneEl, setPaneEl] = useState<HTMLDivElement | null>(null);
  const setPane = useCallback((el: HTMLDivElement | null) => { paneRef.current = el; setPaneEl(el); }, []);
  useEffect(() => (paneEl && !peek ? anchorVoice(id, paneEl) : undefined), [id, paneEl, peek]);
  /* Opened from a list of sessions — the Active rows, another room's list, a notification — so the
     keyboard lands here, in the prompter, and the hand that clicked can type. Unless something in the
     pane already has it: a permission card takes the keyboard for itself the moment it is on screen
     (U-H4), and the answer it is asking for comes first. Either way the request is spent
     (`keyboardTaken`), so a later remount of this pane never pulls the caret back out of wherever the
     person has put it since. */
  const keyboardFor = useApp((s) => (s.keyboardFor?.sessionId === id ? s.keyboardFor.n : 0));
  const keyboardTaken = useApp((s) => s.keyboardTaken);
  useEffect(() => {
    if (!focused || !paneEl || keyboardFor === 0) return;
    if (!paneEl.contains(document.activeElement)) paneEl.querySelector<HTMLElement>(".composer-input")?.focus();
    keyboardTaken(keyboardFor);
  }, [focused, paneEl, keyboardFor, keyboardTaken]);
  const agentProbe = useApp((s) => s.agentProbe);
  const probeAgents = useApp((s) => s.probeAgents);
  const modelFavorites = useApp((s) => s.modelFavorites);
  const modelInfo = useApp((s) => s.modelInfo);
  const refreshModelCatalog = useApp((s) => s.refreshModelCatalog);
  const refreshModelFavorites = useApp((s) => s.refreshModelFavorites);
  const refreshFastSupport = useApp((s) => s.refreshFastSupport);
  const toggleModelFavorite = useApp((s) => s.toggleModelFavorite);
  const prefillTerminal = useApp((s) => s.prefillTerminal);
  const cliStatus = useApp((s) => s.cliStatus);
  const cliJob = useApp((s) => (session ? s.cliJobs[session.agentKind] : undefined));
  const runCliAction = useApp((s) => s.runCliAction);
  const startSignIn = useApp((s) => s.startSignIn);
  const dismissCliJob = useApp((s) => s.dismissCliJob);
  const refreshCliStatus = useApp((s) => s.refreshCliStatus);
  const cliRow = session ? cliStatus.find((r) => r.kind === session.agentKind) : undefined;
  const openDiff = useApp((s) => s.openDiff);
  const openDiffAt = useApp((s) => s.openDiffAt);
  const exportSession = useApp((s) => s.exportSession);
  const shareSession = useApp((s) => s.shareSession);
  const submitKey = useApp((s) => s.submitKey);
  const formatAsYouType = useApp((s) => s.formatAsYouType);
  const easterEggs = useApp((s) => s.easterEggs);
  const [sends, setSends] = useState(0);
  const [pendingPrompt, setPendingPrompt] = useState<{ block: UserBlock; after: number } | null>(null);
  const base = transcript.base ?? 0;
  let landing: { prompt: UserBlock; key: string } | undefined;
  let shownTranscript = transcript;
  if (pendingPrompt) {
    const { block, after } = pendingPrompt;
    const echoed = transcript.blocks.findIndex((b) =>
      b.kind === "user" && (b.seq ?? 0) > after && !b.from && !b.goal && !b.scheduled && b.text === block.text);
    if (echoed < 0) {
      shownTranscript = reduceTranscript(transcript, sessionEvent("user_message", {
        text: block.text, attachments: block.attachments ?? [], refs: block.refs, tabs: block.tabs,
      }, block.ts));
    }
    landing = { prompt: block, key: blockKey(block, base + (echoed < 0 ? shownTranscript.blocks.length - 1 : echoed)) };
  }
  /* A passage quoted out of the transcript, on its way to the prompter. Held HERE because the two
     components that need it are siblings — the bar that reads the selection and the card that owns
     the caret — and a counter rather than a bare string so that quoting the same sentence twice is
     two events rather than one prop that did not change. */
  const [quote, setQuote] = useState<{ text: string; n: number } | null>(null);
  /** The file path whose menu is open, and the element it was clicked on. */
  const [pathMenu, setPathMenu] = useState<{ path: string; at: HTMLElement } | null>(null);
  /* A file the prose names inside this session's checkout opens straight in the documents pane, at
     the line it named — beside the session, as the side pane's Documents does, never in its place.
     Stable, because every finished message re-checks its links against it. */
  const openDocumentPath = useApp((s) => s.openDocumentPath);
  const ownEnvironmentId = session?.environmentId ?? null;
  const checkoutRoot = useApp((s) => { const sess = s.sessions[id]; return sess ? s.environments[sess.environmentId]?.path ?? sess.cwd : null; });
  const openFileAt = useCallback((path: string, line: number | null) => { run(() => openDocumentPath(path, ownEnvironmentId, null, { line: line ?? undefined, beside: { sessionId: id } })); },
    [run, openDocumentPath, ownEnvironmentId, id]);
  const checkout = useMemo(() => (checkoutRoot ? { root: checkoutRoot, onOpen: openFileAt } : null), [checkoutRoot, openFileAt]);
  /* A read's thumbnail opens its file where a reply's picture does. None on another computer, whose
     files this Mac cannot draw, and none in Terminal view, which prints what a terminal would. */
  const toolThumbnails = useApp((s) => s.toolThumbnails);
  const thumbsHere = toolThumbnails && (session?.host ?? LOCAL_HOST) === LOCAL_HOST && view !== "terminal";
  const openThumb = useMemo(() => (thumbsHere ? (path: string) => openFileAt(path, null) : null), [thumbsHere, openFileAt]);
  /* The edit cards' half: every checkpoint in this checkout (whether a turn's Undo is honest), the
     turn's own diff for Review, and Undo through the checkpoint restore's own confirmation. */
  const envCheckpoints = useApp((s) => (ownEnvironmentId ? s.envCheckpoints[ownEnvironmentId] : undefined));
  const refreshEnvCheckpoints = useApp((s) => s.refreshEnvCheckpoints);
  const openCheckpoints = useApp((s) => s.openCheckpoints);
  const askRestoreCheckpoint = useApp((s) => s.askRestoreCheckpoint);
  const reviewTurn = useApp((s) => s.reviewTurn);
  useEffect(() => { if (ownEnvironmentId) run(() => refreshEnvCheckpoints(ownEnvironmentId)); }, [ownEnvironmentId, refreshEnvCheckpoints, run]);
  const turnEditing = useMemo(() => (ownEnvironmentId ? {
    sessionId: id, checkpoints: envCheckpoints,
    onReview: (changes: TurnChanges, asked: string | null) => { run(() => reviewTurn(ownEnvironmentId, { changes, asked })); },
    onFork: (checkpointId: string) => { run(() => forkFromCheckpoint(checkpointId)); },
    onUndo: (checkpointId: string) => { run(async () => { await openCheckpoints(ownEnvironmentId, id); await askRestoreCheckpoint(checkpointId); }); },
  } : null), [id, ownEnvironmentId, envCheckpoints, run, reviewTurn, forkFromCheckpoint, openCheckpoints, askRestoreCheckpoint]);
  /* The whole pane takes a dropped file, not just the prompter: with a transcript on screen the card
     is a strip at the bottom, and aiming at it with a file in hand is the chore this removes. The
     session id is closed over here, so a four-pane split lands each file in the pane it was dropped
     on rather than in whichever session was last focused. The prompter claims the drag when the
     pointer is actually over it, so a drop is only ever handled once. */
  const fileDrop = useFileDrop((files) => run(() => attachFiles(id, files)));

  // A layout effect, so the log's end is asked for ahead of what the prompter and its strips read in
  // their own effects (the sub-agents, the queue, the checkpoints), which run after every layout one.
  // Held while this pane is mounted, its warm slot included; closed, it is let go (`holdTranscripts`).
  useTranscriptHold(id);
  useLayoutEffect(() => { run(() => openSession(id)); }, [id, openSession, run]);
  // Cheap by construction: the store dedups concurrent calls and the server holds a TTL cache, so a
  // four-pane split (or a tab-back) costs one round trip, not a process spawn per agent.
  useEffect(() => { run(() => probeAgents()); }, [id, probeAgents, run]);
  // Alongside the probe and just as cheap: the server caches this for six hours and the store
  // collapses concurrent calls, so a split of four panes costs one round trip and no network.
  useEffect(() => { run(() => refreshCliStatus()); }, [id, refreshCliStatus, run]);
  // One settings read, alongside the probe. Favourites only ever change through this app's own
  // toggle (which writes through and updates the store), so there is nothing to poll for.
  useEffect(() => { run(() => refreshModelFavorites()); }, [refreshModelFavorites, run]);
  // The remembered fast-mode answers, on the same terms: the store re-reads them whenever a harness
  // states one, so a mount only has to catch up on whatever was filed before this renderer started.
  useEffect(() => { run(() => refreshFastSupport()); }, [refreshFastSupport, run]);
  // Prices and context windows for the picker's detail pane. Same shape as the two reads above and
  // just as cheap: the server caches the catalog for a day, the store collapses concurrent calls, and
  // a failure leaves `modelInfo` empty — which the picker renders as rows without prices.
  useEffect(() => { run(() => refreshModelCatalog()); }, [refreshModelCatalog, run]);
  const goal = useApp((st) => st.goals[id]) ?? null;
  const goalArmed = useApp((st) => st.goalArmed[id] === true);
  const refreshGoal = useApp((st) => st.refreshGoal);
  // Seeded once per pane: the store only hears about a goal when it CHANGES, and a pane opened onto
  // a session whose objective was set last week has missed every event that ever carried it.
  useEffect(() => { void run(() => refreshGoal(id)); }, [id, run, refreshGoal]);
  /* The friend labels, from whichever packs this Realm has been told the word for. Flattened here
     rather than in the transcript so the pane is the one place that knows a pack has a shape. */
  const eggPacks = useApp((st) => st.eggPacks);
  const packLabels = useMemo(() => eggPacks.flatMap((p) => p.labels), [eggPacks]);
  const packGreetings = useMemo(() => eggPacks.flatMap((p) => p.greetings), [eggPacks]);
  // Where else the chip may move it: the profile's other spaces. Another profile's would take the
  // session out of this window, which is the sidebar menu's deliberate act, not a composer guess.
  const otherSpaces = useMemo(() => {
    const here = spaces.find((s) => s.id === session?.spaceId);
    return here ? spaces.filter((s) => s.profileId === here.profileId && s.id !== here.id) : [];
  }, [spaces, session?.spaceId]);
  /* The `@` list beyond the skills (mention-sources.ts): the checkout's files and the Library over the
     wire, the apps and their icons from main by way of the store, and whether macOS lets Realm drive
     them. Every function is held still, because the list keys its fetches on them. */
  const installedApps = useApp((st) => st.installedApps);
  const appIcons = useApp((st) => st.appIcons);
  const accessibility = useApp((st) => { const row = st.computerAccess?.rows.find((r) => r.id === "accessibility"); return row ? row.state === "granted" : null; });
  const a11yRow = useApp((st) => st.computerAccess?.rows.find((r) => r.id === "accessibility") ?? null);
  const computerRequesting = useApp((st) => st.computerRequesting);
  const computerAwaiting = useApp((st) => st.computerAwaiting);
  const requestComputerAccess = useApp((st) => st.requestComputerAccess);
  const repairComputerAccess = useApp((st) => st.repairComputerAccess);
  /* Allow, or Repair where macOS stopped honouring a grant an earlier build held — the same action
     the Settings row leads with, so the prompter and Settings never offer different fixes. */
  const accessibilityAction = useMemo(() => {
    if (!a11yRow || a11yRow.state === "granted") return null;
    const repairFirst = a11yRow.stale && a11yRow.canRepair;
    const label = computerRequesting === a11yRow.id ? "Waiting for macOS…"
      : computerAwaiting === a11yRow.id ? "Open System Settings again"
      : repairFirst ? "Repair" : "Allow in System Settings";
    return {
      label, busy: computerRequesting !== null,
      title: computerAwaiting === a11yRow.id ? `Switch Realm on in System Settings ▸ ${a11yRow.settingsPlace}.`
        : (repairFirst ? a11yRow.repairExplanation : a11yRow.askExplanation),
      run: () => { void run(() => (repairFirst ? repairComputerAccess(a11yRow.id) : requestComputerAccess(a11yRow.id))); },
    };
  }, [a11yRow, computerRequesting, computerAwaiting, run, requestComputerAccess, repairComputerAccess]);
  const loadInstalledApps = useApp((st) => st.loadInstalledApps);
  const ensureAppIcons = useApp((st) => st.ensureAppIcons);
  const refreshComputerAccess = useApp((st) => st.refreshComputerAccess);
  const addMentionRef = useApp((st) => st.addMentionRef);
  const mentionFilesFor = useApp((st) => st.mentionFiles);
  const libraryArtifacts = useApp((st) => st.libraryArtifacts);
  const draftRefs = useApp((st) => st.draftRefs[id] ?? NO_REFS);
  const profileId = spaces.find((s) => s.id === session?.spaceId)?.profileId ?? null;
  const mentionFiles = useCallback(async (q: string) => (await mentionFilesFor(id, q)).hits, [id, mentionFilesFor]);
  // One row per FILE (`perFile`): the list names things to hand over, not the moments they were touched.
  const mentionLibrary = useCallback(async (q: string) => (await libraryArtifacts({ profileId, query: q, limit: 20, perFile: true })).entries, [profileId, libraryArtifacts]);
  // Each opening re-reads both: an app installed, or Accessibility granted, since the last `@`.
  const onMentionOpen = useCallback(() => { run(() => loadInstalledApps()); run(() => refreshComputerAccess()); }, [run, loadInstalledApps, refreshComputerAccess]);
  const ensureIcons = useCallback((paths: readonly string[]) => { void ensureAppIcons(paths); }, [ensureAppIcons]);
  const addRef = useCallback((ref: UnlabelledRef, candidates: readonly string[]) => addMentionRef(id, ref, candidates), [id, addMentionRef]);
  const spaceTabsFor = useApp((st) => st.spaceTabs);
  const addDraftTabs = useApp((st) => st.addDraftTabs);
  const removeDraftTab = useApp((st) => st.removeDraftTab);
  const draftTabs = useApp((st) => st.draftTabs[id] ?? NO_TABS);
  const mentionTabs = useCallback(() => spaceTabsFor(id), [id, spaceTabsFor]);
  const addTabs = useCallback((tabs: readonly TabEntry[]) => addDraftTabs(id, tabs), [id, addDraftTabs]);
  const cwd = session?.cwd ?? "";
  // Its own sub-agents that are sessions: `@Write the tests` passes the message to that one too.
  const subagents = useSessionSubagents(id);
  // The prompter's row of agents still going, which a long session's earliest may be among.
  useEarlierAgents(id, visible);
  const children = useApp((st) => st.subagents[id]);
  const mentionAgents = useMemo(() => orchestratorOrder(subagents.filter((a) => a.source === "delegated"), (a) => a.state)
    .map((a) => ({ id: a.id, title: a.title, state: a.state, agentKind: children?.find((c) => c.session.id === a.id)?.session.agentKind ?? null })), [subagents, children]);
  // The space's teammates, for `@`: every one but the teammate whose chat this is.
  const spaceTeammates = useApp((st) => st.teammates[item.spaceId]);
  const teammate = spaceTeammates?.find((t) => t.homeSessionId === id) ?? null;
  const mentionTeammates = useMemo(() => (spaceTeammates ?? []).filter((t) => t.homeSessionId !== id), [spaceTeammates, id]);
  const mentionSources = useMemo(() => ({ cwd, mac: macSkill, apps: installedApps, appIcons, accessibility, accessibilityAction, files: mentionFiles, library: mentionLibrary, onOpen: onMentionOpen, ensureIcons, addRef, teammates: mentionTeammates, agents: mentionAgents, tabs: mentionTabs, addTabs }),
    [cwd, macSkill, installedApps, appIcons, accessibility, accessibilityAction, mentionFiles, mentionLibrary, onMentionOpen, ensureIcons, addRef, mentionTeammates, mentionAgents, mentionTabs, addTabs]);
  /* The apps the log's own messages named keep their icons after a relaunch: asked for once each,
     when the transcript first carries them. */
  const loggedApps = useMemo(() => [...new Set(transcript.blocks.flatMap((b) => (b.kind === "user" && b.refs ? b.refs.flatMap((r) => (r.kind === "app" ? [r.path] : [])) : [])))].join("\n"),
    [transcript.blocks]);
  useEffect(() => { if (loggedApps) ensureIcons(loggedApps.split("\n")); }, [loggedApps, ensureIcons]);

  const space = spaces.find((s) => s.id === session?.spaceId);
  const cardSpace = useMemo(() => (space ? { name: space.name, color: space.color, icon: space.icon } : null), [space?.name, space?.color, space?.icon]);

  /* EVERY hook is above this line, and that is load-bearing rather than tidy: an early return with
     hooks below it renders a different NUMBER of hooks depending on whether the session row has
     loaded, which React answers by throwing (#310) — and since this pane is mounted at boot, the
     throw takes the whole window down to a blank screen. */
  if (!session) return <div className="pane-placeholder muted">Loading session…</div>;
  /* What the empty session's greeting names, and links to the space's page: the space, when the
     session works in the space's own folder; otherwise the checkout it works in, by its folder name,
     because that is the place the next message runs. The environment's kind says which when it has
     loaded; until then the paths do. */
  const ownEnv = environments[session.environmentId];
  const inSpaceFolder = ownEnv ? ownEnv.kind === "primary" : space !== undefined && trimSlash(session.cwd) === trimSlash(space.folderPath);
  const place = space ? { name: inSpaceFolder ? space.name : basenameOf(session.cwd), title: `Open ${space.name}`,
    onOpen: () => openSpacePage(space.id) } : undefined;
  // Hero vs docked (§4): the prompter centers as the hero only while there is nothing to read —
  // no transcript blocks and no visible permission cards (pending ones only show while waiting).
  // A transcript not read yet is empty too, so the row's seq says whether there is a log on its way:
  // a session with history opens docked rather than greeting and then jumping when the page lands.
  const unread = !entry && session.lastEventSeq > 0;
  const hero = !unread && shownTranscript.blocks.length === 0 && (status !== "waiting_permission" || transcript.pendingPermissions.length === 0);
  // The agent is switchable only until the session's first event (W3; the server is the authority —
  // sessions.setAgent refuses after that). Both halves matter: the row's own seq covers a session
  // whose transcript has not been fetched yet, the transcript's covers events that arrived since.
  const canSwitchAgent = session.lastEventSeq === 0 && (entry?.lastSeq ?? 0) === 0;
  // The agent this session runs can't run here (W4): the prompter is REPLACED, not disabled — a text box
  // that always fails the first message is the failure this flow exists to remove. An un-probed agent is
  // never blocked; the card only appears on a probe that actually said no.
  //
  // …except while a turn is actually in flight. Stop lives on the prompter, so a probe that goes sour
  // mid-stream (its 5s timeout losing a race under load) would otherwise take away the one control that
  // can end the turn — and an agent that is streaming has self-evidently started.
  const availability = agentAvailability(session.agentKind, agentProbe);
  // Only an INSTALL is offered as a command Realm runs, and only on the card about a missing CLI: a
  // signed-out agent's fix is its sign-in, which the card starts itself.
  const cliOffer = availability.state === "missing" && cliRow?.action === "install" ? cliRow.command : null;
  // The prompter's suggested prompt, derived from THIS session (prompt-hint.ts): the last turn, the
  // working tree, the mode. Computed here rather than in Composer because everything it reads is
  // already the pane's — Composer only draws it and fills it in on ⇥.
  // A teammate's chat is a conversation with it, not a prompt to be finished: its prompter keeps
  // "Message <name>", and no suggestion stands in for it.
  const hint = teammate ? null : promptHint({
    blocks: transcript.blocks, gitInfo, status, inPlan: session.permissionMode === PLAN_PERMISSION_MODE,
    generated: transcript.promptHint?.text ?? null,
  });
  // Derived at render like the hint above, not memoised and not stored: one backward walk over
  // blocks the pane already holds, and a slice beside the transcript could only disagree with it.
  const todos = latestTodos(transcript.blocks);
  const waitingOnGroup = delegationGroups?.some((group) => group.status === "waiting");
  const lastExchange = transcript.blocks.findLast((block) => block.kind === "user");
  const repliedAfterResults = lastExchange?.kind === "user" && lastExchange.afterResults;
  const blocked = isBlocked(availability) && status !== "running" && status !== "waiting_permission";
  /* The prompter's `/` commands.
     Built here rather than in Composer for the same reason the prompt hint is: every one of them is
     already the pane's — they wrap handlers that exist a few lines below, so the list can never
     offer something the prompter cannot do. Derived at render rather than memoised: it is four
     objects, and a memo whose deps are the six things these close over would cost more to keep
     honest than it saves. */
  /* The agent's own advertised modes, off the init event. Hoisted out of the Composer's props so the
     `/`-commands and the mode chip are answering from one value rather than two reads of it. */
  const acpModes = transcript.init ? transcript.init.availableModes ?? [] : null;
  /* Claude Code's own `/compact`, sent as a turn: offered once the session has a conversation, and
     only to Claude, the harness that takes it typed. */
  // Not while session references wait in the draft: the send would carry them off with the `/compact`.
  const onCompact = session.agentKind === "claude" && transcript.init && sessionRefs.length === 0 ? () => send("/compact") : undefined;
  const slashCommands: SlashCommand[] = [
    /* The mode axis, as commands. The chip beside the prompter is the same switch, and this is the
       same list it draws (`offeredModes`), so a command can never offer a mode the chip says this
       agent does not have. Build is in the list because leaving a mode has to be as easy as
       entering one — a `/plan` with no `/build` is a door that only opens one way.
       What the user typed after the command stays in the box: `/plan look at the auth code` sets
       the mode and leaves the sentence ready to send. */
    ...offeredModes(session.agentKind, acpModes).map((m): SlashCommand => m === "goal" ? {
      /* `/goal` on its own switches to Goal mode, and the next message is the objective.
         `/goal <objective>` and Enter starts the goal at once, the objective being its first turn. */
      id: m, label: MODE_COMMAND[m].label, hint: MODE_COMMAND[m].hint, icon: MODE_COMMAND[m].icon,
      takesArgument: true,
      onBare: () => run(() => setSessionMode(id, "goal")),
      /* No empty-objective guard here, deliberately: both callers already refuse one — the picker
         calls `onBare` instead, and Enter returns without calling this — and the server refuses an
         empty objective with a sentence. A third check would be a branch no test could reach, which
         is a branch nobody can be sure still works. */
      run: (rest) => run(async () => { await setSessionMode(id, "goal"); await startGoal(id, rest.trim()); }),
    } : {
      id: m, label: MODE_COMMAND[m].label, hint: MODE_COMMAND[m].hint, icon: MODE_COMMAND[m].icon,
      run: () => run(() => setSessionMode(id, m)),
    }),
    {
      id: "export", label: "Export session", hint: "Save this transcript as Markdown", icon: "download",
      run: () => run(() => exportSession(id)),
    },
    {
      id: "share", label: "Share as web page", hint: "Save this session as one web page", icon: "browser",
      // The whole conversation, written out as a page to hand to someone: the person's to choose to share.
      noAgent: "session share",
      run: () => shareSession(id),
    },
    // Each of the rest is gated on the thing it would act on actually existing: a command that could
    // only no-op is the dead chrome the pane bar bans, and a picker is a worse place for one than a
    // toolbar because the user typed its name expecting it to work.
    ...(environments[session.environmentId] ? [{
      id: "diff", label: "Show changes", hint: "Open the diff for this checkout", icon: "branch",
      run: () => run(() => openDiff(session.environmentId)),
    } as SlashCommand] : []),
    { id: "attach", label: "Add files", hint: "Attach files to this message", icon: "attach", run: () => run(() => attachFromPicker(id)) },
    ...(allSkills.length > 0 ? [{
      id: "skills", label: "Manage skills", hint: "Open this space's skills", icon: "sparkles",
      run: () => openSpacePage(session.spaceId, "skills"),
    } as SlashCommand] : []),
    { id: "connections", label: "Manage connections", hint: "Open this space's connectors", icon: "plug", run: () => openSpacePage(session.spaceId, "connections") },
    /* The user's own commands, from `<space>/commands`, the checkout's `.claude/commands`,
       `~/Realm/commands` and `~/.claude/commands`.
       Appended after the app's own so the built-ins lead the picker — and they can never collide with
       one, because the server marks a file whose name a built-in owns invalid, and only the runnable
       ones arrive here. */
    ...runnableCommands(sessionCommands).map((c): SlashCommand => ({
      id: c.name, label: c.name, hint: c.description, icon: "sparkles",
      /* Derived, not declared: a template that advertises an argument is one that needs one, so the
         picker arms the box instead of running on nothing — the same gesture `/goal` already has. */
      takesArgument: c.argumentHint !== null,
      run: (rest) => run(async () => {
        const { text } = await expandCommand(id, c.name, rest);
        /* The DRAFT, never a send. An unmatched `$3` is left standing in `text` precisely so the user
           reads it before Return; sending here would turn that into a silent failure. */
        setDraft(id, text);
      }),
    })),
  ];
  const send = (text: string, afterGroupId?: string) => {
    // The skills a message names lead the next bare `/`, in this space. Read by the same scanner the
    // server resolves mentions with, so `@lint,` counts here exactly when it reaches the agent.
    const named = scanMentions(text, allSkills.map((k) => k.id)).map((t) => t.id);
    if (named.length > 0) { rememberSkillUse(session.spaceId, named.reverse()); setRecentSkills(recentSkillIds(session.spaceId)); }
    if (afterGroupId || pendingPrompt || status === "running" || status === "waiting_permission") {
      run(() => sendMessage(id, text, afterGroupId));
      return;
    }
    const block: UserBlock = {
      kind: "user", ts: Date.now(), text: expandLinkChips(text, draftLinks),
      attachments: attachments.length ? attachments : undefined,
      refs: keepLiveRefs(text, draftRefs),
      tabs: draftTabs.flatMap(({ card }) => card ? [card] : []),
    };
    const pending = { block, after: entry?.lastSeq ?? sessionCounts(appStore.getState(), id).last };
    setPendingPrompt(pending);
    run(async () => {
      try { await sendMessage(id, text); }
      finally { setPendingPrompt((now) => now === pending ? null : now); }
    });
  };
  const pickModel = (kind: AgentKind, modelId: string | null) => run(async () => {
    // Order matters and both halves are one user action: setAgent clears `model` (a
    // claude-opus-5 on a Codex session is a lie), so the model has to land after it, or the
    // pick would set the agent and drop the model the user actually chose. A null id is the agent's
    // own Default row, which setAgent has already unpinned and the same agent has to be told.
    if (kind !== session.agentKind) await setSessionAgent(id, kind);
    if (modelId !== null || kind === session.agentKind) await setSessionOptions(id, { model: modelId });
  });
  // Once setup's sidebar has folded away, the first session is an ordinary one in an ordinary window.
  const ready = onboardingSession && hero && !peek && !onboardingFolded;
  const terminalHead = { agent: AGENT_META[session.agentKind].label, branch: gitInfo?.branch ?? null };
  /* Terminal view draws its own prompter, docked under the transcript even in an empty session. */
  const terminal = view === "terminal" && !peek;
  const install = blocked && isBlocked(availability) ? (
    <InstallCard kind={session.agentKind} availability={availability} placement={ready ? "ready" : "dock"}
      onOpenInTerminal={(command) => run(() => prefillTerminal(id, command))}
      offer={cliOffer} job={cliJob ?? null}
      onInstall={() => run(() => runCliAction(session.agentKind, "install"))}
      onSignInInTerminal={() => run(() => startSignIn(session.agentKind, session.spaceId, session.id))}
      onDismissJob={() => dismissCliJob(session.agentKind)} />
  ) : null;
  const body = (
    <div ref={setPane} className="session-pane" data-visible={visible || undefined} data-focused={focused || undefined} data-composer={hero && !terminal ? "hero" : "docked"} data-view={terminal ? "terminal" : undefined}
      data-peek={peek || undefined} data-agents-beside={agentsBeside || undefined} data-onboarding-ready={ready || undefined} data-first-run-session={firstRunSession || undefined}
      data-dropping={fileDrop.dropping || undefined} {...(peek ? {} : fileDrop.handlers)}>
      {/* The first session shows the background Make it yours left, as every new session does. */}
      {!peek && <SessionBackdrop sessionId={id} hero={hero} shown={visible} />}
      <FindBar itemId={item.id} sessionId={id} spaceId={session.spaceId} paneRef={paneRef} />
      {session.dispatchedBy?.kind === "side_chat" && session.dispatchedBy.sessionId && <SideChatHead sessionId={id} sourceId={session.dispatchedBy.sessionId} />}
      <ToolThumbOpen.Provider value={openThumb}>
      <Transcript space={cardSpace} transcript={shownTranscript} historyPending={unread} landing={landing} sessionStatus={status} visible={visible} focused={focused} cwd={session.cwd} track teammates={spaceTeammates}
        saved={savedSeqs} onSave={onSaveTurn} reveal={promptFor} onRevealed={promptTaken} onEarlier={onEarlier}
        onExpandPlan={(planId) => openSheet({ kind: "session-plan", sessionId: id, planId })}
        // A plan, or an answer, handed to other models: this session's Agents tab, with it as the work.
        onImplementWith={peek ? undefined : (text) => run(() => openAgentsTabFor(id, { plan: text }))}
        sessionId={id} brief={brief} report={report} agentsBeside={agentsBeside}
        delegationGroups={delegationGroups} subagents={peek || blocked ? subagents : undefined}
        onOpenSubagent={peek ? undefined : (childId) => run(() => openAgentsTabFor(id, { childId }))}
        onRetryReports={peek ? undefined : (groupId) => run(() => retryDelegationReports(id, groupId))}
        mode={sessionModeOf(session.permissionMode)}
        eggs={easterEggs} packLabels={packLabels}
        onPath={(p, at) => setPathMenu({ path: p, at })} checkout={checkout} turnEditing={turnEditing}
        onOpenChanges={(path) => run(() => openDiffAt(session.environmentId, path))}
        onQuote={(text) => setQuote((q) => ({ text, n: (q?.n ?? 0) + 1 }))}
        sends={sends}
        // Keyed by SESSION, not by pane: a space switch tears this pane down and rebuilds it, and
        // what the reader is owed back is their place in this log (scroll-memory.ts).
        scrollKey={id}
        stage
        mentionIds={liveMentionIds} appIcons={appIcons}
        onDecide={(requestId, d, answers) => { const sent = respondPermission(id, requestId, d, answers); run(() => sent); return sent; }}
        onRetry={() => { setSends((n) => n + 1); run(() => retryLastTurn(id)); }}
        signInShown={blocked}
        onContinueOn={(accountId) => { setSends((n) => n + 1); run(async () => { await setSessionAccount(id, accountId); await retryLastTurn(id); }); }}
        onRate={(messageId, rating) => run(() => rateMessage(id, messageId, rating))}
        agentLabel={AGENT_META[session.agentKind].label} asker={sessionAsker(session, spaceTeammates)}
        onCancelMove={peek ? undefined : () => run(() => cancelSessionMove(id))}
        face={view === "terminal" ? "terminal" : "chat"} terminalHead={terminalHead}
        afterMessages={heldForHost && heldForHost.sends.length > 0 ? <HeldSends sends={heldForHost.sends} /> : undefined} />
      </ToolThumbOpen.Provider>
      {peek
        ? <PeekBar spaceName={space?.name ?? "another space"} elsewhere={session.spaceId !== activeSpaceId} onOpen={() => run(() => openPeek())} />
        : install && !ready ? install
        : terminal ? <TerminalPrompter session={session} status={status} placeholder={teammate ? `Message ${teammate.name}` : undefined} layout={terminalPrompter}
            permission={status === "waiting_permission" ? transcript.pendingPermissions[0] : undefined}
            onDecide={(requestId, d) => run(() => respondPermission(id, requestId, d))}
            onSend={(text) => send(text)} onStop={() => run(() => interruptSession(id))}
            attachments={attachments} onAttachFiles={(files) => run(() => attachFiles(id, files))} onRemoveAttachment={(path) => removeAttachment(id, path)}
            tabs={draftTabs} onRemoveTab={(itemId) => removeDraftTab(id, itemId)}
            slashCommands={slashCommands} mentions={mentionSources} mentionSkills={mentionSkills}
            allSkills={allSkills} recentSkills={recentSkills} onToggleSkill={(skillId, enabled) => run(() => setSkillEnabled(session.spaceId, skillId, enabled))}
            onPermission={(permissionMode) => run(() => setSessionOptions(id, { permissionMode }))} onCompact={onCompact}
            planReturn={planReturn} onParkPermission={(permissionMode) => run(() => setParkedPermission(id, permissionMode))}
            modes={offeredModes(session.agentKind, acpModes)} mode={goalArmed || holdsGoalMode(goal) ? "goal" : undefined} onMode={(mode) => run(() => setSessionMode(id, mode))}
            canSwitchAgent={canSwitchAgent} ran={transcript.init?.model ?? defaultModel} onPickModel={pickModel} dictation={dictation} />
        : <DraftedComposer onboardingReady={ready} onboardingInstall={ready ? install : null} session={session} status={status} gitInfo={gitInfo} changes={changes} todos={todos} quote={quote}
            placeholder={teammate ? `Message ${teammate.name}` : waitingOnGroup ? "Ask anything. The review keeps running." : repliedAfterResults ? "Reply" : undefined}
            onOpenDiff={() => run(() => openDiff(session.environmentId))}
            attachments={attachments}
            onAttachPick={() => run(() => attachFromPicker(id))}
            onAttachFiles={(files) => run(() => attachFiles(id, files))}
            onRemoveAttachment={(path) => removeAttachment(id, path)}
            sessionRefs={sessionRefs}
            onRemoveSessionRef={(refId) => removeSessionRef(id, refId)}
            /* A dropped sidebar item is only meaningful here if it is a SESSION: a terminal or a
               browser has no transcript to consult and no `agent_ask` to answer with, so those are
               ignored rather than turned into a reference that would resolve to nothing. */
            onDropItem={(itemId) => {
              const it = items.find((x) => x.id === itemId);
              if (!it || it.kind !== "session") return;
              const outcome = addSessionRef(id, { sessionId: it.refId, title: it.title, agent: sessionAgent(it.refId) });
              if (outcome === "self") setRefNote("That is this session.");
              else if (outcome === "duplicate") setRefNote(`${it.title} is already on this message.`);
              else if (outcome === "full") setRefNote("That is as many sessions as one message can point at.");
              else setRefNote(null);
            }}
            delegationGroups={delegationGroups} waitSubagents={subagents} agentsBeside={agentsBeside}
            onOpenSubagent={(childId) => run(() => openAgentsTabFor(id, { childId }))}
            onSend={send}
            onStop={() => run(() => interruptSession(id))}
            dictation={dictation}
            voice={voiceOn ? { name: teammate?.name ?? AGENT_META[session.agentKind].label, onOpen: (held) => openVoice(id, held) } : undefined}
            onOptions={(o) => run(() => setSessionOptions(id, o))}
            onPickModel={pickModel}
            onSwitchAgent={(kind, modelId) => switchSessionAgent(id, kind, modelId)}
            account={hasAccounts(session.agentKind) ? {
              accounts: accounts.filter((a) => a.kind === session.agentKind),
              current: session.accountId ?? defaultAccountId(session.agentKind),
              onPick: (accountId) => setSessionAccount(id, accountId === defaultAccountId(session.agentKind as "claude" | "codex") ? null : accountId),
              onAdd: () => addAccount(session.agentKind),
              signInOf: (accountId) => accountSignIns[accountId],
              onCode: (accountId, code) => run(() => sendAccountSignInCode(accountId, code)),
              onCancel: (accountId) => run(async () => { await cancelAccountSignIn(accountId); await removeAccount(accountId); }),
              onOpen: () => run(() => refreshAccounts(true)),
            } : undefined}
            onMode={(mode) => run(() => setSessionMode(id, mode))} planReturn={planReturn}
            onParkPermission={(permissionMode) => run(() => setParkedPermission(id, permissionMode))}
            // The agent's own modes off THIS session's init event (Plan 14 W3): null = handshake not
            // seen yet, [] = the agent named none — the difference between "wait" and "no Plan here".
            acpModes={acpModes}
            canSwitchAgent={canSwitchAgent}
            agentProbe={agentProbe}
            modelFavorites={modelFavorites} modelInfo={modelInfo}
            onToggleModelFavorite={(key) => run(() => toggleModelFavorite(key))}
            mentionSkills={mentionSkills} allSkills={allSkills} recentSkills={recentSkills} staleMentions={staleMentions} onCompact={onCompact}
            onToggleSkill={(skillId, enabled) => run(() => setSkillEnabled(session.spaceId, skillId, enabled))}
            onManageSkills={() => openSpacePage(session.spaceId, "skills")}
            hosts={hosts} onAddComputer={() => openSheet({ kind: "add-computer" })} userName={userName} environments={spaceEnvironments}
            onPickHost={(hostId) => run(() => pickSessionHost(id, hostId))} hostProjects={hostProjects}
            onPickHostProject={(project) => run(() => setSessionHost(id, session.host, project))}
            cloneSource={cloneSource}
            onCloneRepo={(source) => openSheet({ kind: "clone-repo", sessionId: id, hostId: session.host, name: hosts.find((h) => h.id === session.host)?.name ?? "that computer", ...(source ? { source } : {}) })}
            onSelectEnvironment={(envId) => run(() => setSessionEnvironment(id, envId))}
            onNewWorktree={checkoutGit === "repo" ? () => run(() => moveSessionToNewWorktree(id)) : undefined}
            workspacePending={checkoutGit === "unknown"}
            onMoveSession={teammate ? undefined : (to) => openSheet({ kind: "move-session", sessionId: id, to })}
            pendingMove={pendingMoveTo === null ? null : { to: pendingMoveTo, onCancel: () => run(() => cancelSessionMove(id)) }}
            otherSpaces={otherSpaces} onMoveToSpace={(spaceId) => run(() => moveSessionToSpace(id, spaceId))}
            connectors={connectors} onConnectorsOpened={() => run(() => refreshConnectors(session.spaceId))}
            onAddFolder={() => run(() => attachFoldersFromPicker(id))}
            onManageConnections={() => openSpacePage(session.spaceId, "connections")}
            submitKey={submitKey} formatAsYouType={formatAsYouType}
            eggs={easterEggs}
            hero={hero} workingSince={visible ? transcript.run?.startedAt ?? null : null} spaceName={space?.name ?? "this space"} spaceIcon={space?.icon} spaceColor={space?.color} place={place}
            promptHint={waitingOnGroup || repliedAfterResults ? null : hint} usage={transcript.usage} slashCommands={slashCommands}
            packGreetings={packGreetings}
            goalMode={goalArmed ? "armed" : holdsGoalMode(goal) ? "held" : null}
            onStartGoal={(objective) => run(() => startGoal(id, objective))}
            goal={<GoalStrip goal={goal}
              onPause={() => run(() => setGoalStatus(id, "paused", "You paused it."))}
              onResume={() => run(() => resumeGoal(id))}
              onDrop={() => run(() => clearGoal(id))}
              onDone={() => run(() => setGoalStatus(id, "complete", "Marked done by you."))} />}
            sessionInit={transcript.init} defaultModel={defaultModel} fastSupport={fastSupport} effortSupport={effortSupport}
            links={draftLinks} onLinkPaste={(url) => addLinkChip(id, url)}
            mentions={mentionSources} refs={draftRefs} tabs={draftTabs} onRemoveTab={(itemId) => removeDraftTab(id, itemId)} selectInRealm={selectInRealm}
            queued={queued ?? []} queueTurn={queueTurn} midTurnMode={midTurnMode} planLimits={planLimits}
            queueActions={queueActions}
            home={hero && !peek ? <HomeGroups /> : null}
            hostNote={heldForHost?.stopped ? <StoppedComputer name={heldHostName} onStart={() => { const started = powerComputer(heldForHost.hostId, "start"); run(() => started); return started; }} /> : null} />}
      {/* Last child and BELOW the prompter's dock, so the glow passes under the card exactly as the
          transcript does — an affordance that blurred across the prompter would be the fade band's
          old bug wearing a different colour. Decorative: the drop is announced by what it does. */}
      {fileDrop.dropping && <div className="session-drop" aria-hidden="true" />}
      {/* The terminal, when Settings docks it to the pane's foot — see TerminalDock. Its default place
          is a tab of the side pane, which is not this pane's to draw, so a dock left open when the
          setting moved back is not drawn either. Rendered from the pane rather than wrapping it in
          a split, which would cut the pane in half for a shell most turns
          never ask for. */}
      {dock?.kind === "terminal" && terminalDocked && paneEl && (
        <TerminalDock sessionId={id} title={terminalTitle(session.cwd)} visible={visible}
          anchorRef={paneRef} onClose={() => closeSessionDock(id)} />
      )}
      {/* Opened from a path in the prose. Owned by the PANE rather than by the message, because the
          menu outlives the render that produced it — a streaming turn re-renders the transcript
          constantly, and a menu parented to a message would be torn down under the pointer. */}
      {pathMenu && (
        <PathMenu path={pathMenu.path} anchorRef={asRef(pathMenu.at)} environmentId={session.environmentId}
          cwd={session.cwd} sessionId={id} onClose={() => setPathMenu(null)} />
      )}
    </div>
  );
  // A peek answers cards and nothing more, so it keeps the transcript whichever view the session is in.
  if (view === "native" && !peek) return <SessionTui sessionId={id} agentKind={session.agentKind} title={terminalTitle(session.cwd)} visible={visible} />;
  // What this pane shows — its transcript's media, its prompter's chips — is asked about in this session.
  return <MediaSessionContext.Provider value={id}>{body}</MediaSessionContext.Provider>;
}

/** The drawer's empty-state hint names where the shell opened — the session's cwd, by basename. */
function terminalTitle(cwd: string): string {
  return cwd.replace(/\/+$/, "").split("/").pop() || cwd;
}

/**
 * The composer, reading its own draft.
 *
 * The draft used to be read by the session pane and handed down, so every keystroke re-rendered the
 * PANE — and with it the whole transcript, whose messages re-parsed their Markdown each time. On a
 * session with a few thousand turns that was most of a frame per character (measured: 176 ms median
 * per keystroke on a 3,000-row transcript). Read here, a keystroke re-renders the composer alone.
 */
function DraftedComposer(props: Omit<ComponentProps<typeof Composer>, "draft" | "onDraftChange">) {
  const id = props.session.id;
  const draft = useApp((s) => s.drafts[id] ?? "");
  const setDraft = useApp((s) => s.setDraft);
  const onDraftChange = useCallback((text: string) => setDraft(id, text), [setDraft, id]);
  const prompterLayout = useApp((s) => s.prompterLayout);
  const viewFill = useApp((s) => s.viewFills[id] ?? 0);
  return <Composer {...props} draft={draft} onDraftChange={onDraftChange} prompterLayout={prompterLayout} viewFill={viewFill} />;
}
