import { OnboardingGlyph as OnboardingIcon } from "../../components/OnboardingGlyph";
import { FirstAsks } from "../../components/FirstAsks";
import { LINK_SERVICE_META, LOCAL_HOST, MAC_SKILL_ID, elementChipToken, scanElementChips, type LinkChip, type MentionRef, type SessionRef, type UnlabelledRef, type DelegationGroup, type Host, type HostProject, type CloneSource } from "@realm/contracts";
import { AGENT_META, AGENT_SUPPORTS_ASK_MODE, AGENT_SUPPORTS_PERMISSION_MODES, DEFAULT_MODEL_LABEL, SELECTABLE_AGENT_KINDS, AGENT_SUPPORTS_PLAN_MODE, PERMISSION_MODES, SESSION_MODES, acpAskMode, acpPlanMode, sessionModeOf, attachmentDisposition, attachmentNote, attachmentSummary, basenameOf, formatAttachmentSize, isDirectoryMime, steerInterrupts, steerNote, tightestWindow, currentAlert, type AcpSessionMode, type MidTurnMode, type PlanLimits, type AgentKind, type DiffSummary, type Environment, type GitInfo, type McpServer, type ModelInfo, type QueuedPrompt, type QueueTurn, type MoveTarget, type Session, type SessionMode, type SessionStatus, type Skill } from "@realm/contracts";
import { brandMarks, Icon, iconSvg, type BrandName, type IconName } from "@realm/ui";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from "react";
import { Menu, type MenuItem } from "../../components/Menu";
import { SpaceIcon, SpaceTile } from "../../components/SpaceIcon";
import { Spinner } from "../../components/Spinner";
import { ScrollFades } from "../../components/ScrollFades";
import { ms } from "../../components/edge-blur";
import { useFileDrop } from "../../components/use-file-drop";
import { useItemDrop } from "../../components/use-item-drop";
import type { AgentProbe, DraftTab, PickedAttachment, PrompterLayout, SessionOptions, SubmitKey } from "../../state/store";
import { agentAvailability, availabilityNote } from "../../state/agent-availability";
import { MentionPicker, mentionOptionId, mentionQueryAt } from "./MentionPicker";
import { fileMark, labelCandidatesFor, mentionOptions, mentionRows, refFor, useMentionAnswers, type MentionRow, type MentionSources } from "./mention-sources";
import { SlashPicker } from "./SlashPicker";
import { indexSlashSkills } from "./slash-skills";
import { buildSlashMenu, slashRowOpens, type SlashControl, type SlashView } from "./slash-menu";
import { slashCallIn, slashQueryAt, type SlashCommand } from "./slash-commands";
import { chipLabel, effortInForce, effortOptions, fastModeAvailability, fastModeTip, modelRows, type EffortControl, type FastMode } from "./model-catalog";
import { SkillPicker } from "./SkillPicker";
import { ModelPicker, type AccountControl } from "./ModelPicker";
import { ActiveAgents, useRowAgents } from "./ActiveAgents";
import { delegationGroupSize } from "./DelegationGroupCard";
import { usePrompterStack } from "./PrompterStack";
import type { SessionSubagent } from "./session-subagents";
import { AddSubAgent } from "./AddSubAgent";
import { CHILD_ORIGINS } from "../session-labels";
import { heroGreeting } from "./greeting";
import { appendQuote, chipAround, chipSpans, continueList, deleteChipAt, highlightSegments, indentList, isChipKind, removeChip, stepOverChip, toggleList, type DraftEdit, type Segment } from "./draft-format";
import { AttachmentTile, MoreSquare, useOneRow } from "./AttachmentTile";
import { DraftTabRow } from "./TabCards";
import { ComposerQueue, type QueueActions } from "./ComposerQueue";
import { sessionModelLabel } from "@realm/view";
import { whenLabel } from "../schedules/SchedulesPage";
import { TodoStrip } from "./TodoStrip";
import { WhatChanged, hasChanges } from "./WhatChanged";
import { useElapsed } from "./use-elapsed";
import { formatDuration } from "./tool-group";
import { UnderstripPr } from "./UnderstripPr";
import { SessionUsage } from "./SessionUsage";
import type { Usage } from "./transcript-model";
import type { Todo } from "./rich/tool-view";
import { nextMicLevel, useDictation, type DictationPort } from "../../voice/use-dictation";
import { VoiceButton } from "../../voice/VoiceButton";
import { heardPieces, paintRange, placeDictation, spliceRun } from "../../voice/dictation-draft";
import { prefersReducedMotion } from "../../reduced-motion";
import { MachineChip } from "./MachineChip";
import { ComposerTextarea, type ComposerInput, type DraftRange } from "./ComposerInput";
import { ComposerRichInput, type ComposerRichHandle } from "./ComposerRichInput";
import type { DraftPaint } from "./draft-paint";
import { chipToken } from "./chip-look";
import { teammateHandles } from "./teammate-mentions";
import { brandMarkSvg } from "./Markdown";
import { formatCommandFor } from "./draft-keys";

/** Stable default for the `usage` prop — a fresh object per render would make the under-strip's ring
 *  re-render on every keystroke for no change. No `contextTokens`, so it draws no ring at all. */
const EMPTY_USAGE: Usage = { costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 };
/** Stable empty default, for the same reason. */
const NO_COMMANDS: SlashCommand[] = [];
const NO_RECENT: readonly string[] = [];
/** Stable empty default, for the same reason. */
const NO_GREETINGS: readonly string[] = [];
const NO_FAST_SUPPORT: Record<string, boolean> = {};
const NO_EFFORT_SUPPORT: Record<string, string[]> = {};
const NO_ICONS: Readonly<Record<string, string | null>> = {};
/** The listening pill's bars. Each shows the mic's level as it was a few frames ago (a frame is about
 *  21ms) at a height of its own, so a syllable runs across them instead of lifting all four as one. */
const MIC_BARS = [{ lag: 4, gain: 0.6 }, { lag: 0, gain: 1 }, { lag: 2, gain: 0.8 }, { lag: 6, gain: 0.65 }] as const;
const MIC_HISTORY = 7;
const HERO_PLACEHOLDER = "Ask anything, @ for files, / for skills";
/** "Messages", "Messages and Mail", "Messages, Mail and Notes". */
const listNames = (names: readonly string[]): string =>
  names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

/** Borderless ghost chip that opens a Menu, upward unless placed down (§4 control row). With nothing to pick it is not a
 *  control at all but a label — an agent whose CLI owns model choice still deserves its model named,
 *  and a disabled button would leave the tab order and be announced as unavailable. */
export function ChipMenu({ ariaLabel, title, label, icon, iconSize = 12, tint, items, warning, caret = true, placement = "up", pending = false, className, menuClassName }: { ariaLabel: string; title?: string; label: ReactNode;
  /** A glyph's name, or a mark drawn by the caller — the space chip wears the space's own icon. */
  icon?: string | ReactNode;
  /** The glyph's rung: 12 beside the under-strip's 11px labels, 14 on the control row, where it sits
   *  beside the model chip's own 14px mark. */
  iconSize?: number;
  /** A colour for the glyph alone — the space chip wears its space's (Plan 27). */
  tint?: string; items: MenuItem[]; warning?: boolean;
  /** The chevron. Off for a control whose mark already says what it opens onto — see the permission
   *  control, which is a glyph and a word the way Codex's is. */
  caret?: boolean | ReactNode; placement?: "up" | "down";
  /** No items YET, with an answer on its way that may bring some: the label keeps its place unseen,
   *  so the chip never draws one shape and then the other. */
  pending?: boolean;
  /** A class beside the chip's own, for a chip the stylesheet places. */
  className?: string;
  menuClassName?: string }) {
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  // A sibling of chip-label, never inside it: chip-label truncates with an ellipsis, which needs a
  // plain inline box — an icon nested in there gets no gap and sits off the text's centre line.
  const mark = typeof icon === "string" ? <Icon name={icon} size={iconSize} /> : icon;
  const glyph = icon ? (tint
    ? <span className="chip-brand chip-tint" style={{ color: tint }}>{mark}</span>
    : typeof icon === "string" ? <Icon name={icon} size={iconSize} className="chip-brand" /> : <span className="chip-brand">{mark}</span>) : null;
  if (items.length === 0) {
    return <span className="chip-base ghost-chip" data-static data-pending={pending || undefined} title={title ?? ariaLabel} data-warning={warning || undefined}>{glyph}<span className="chip-label">{label}</span></span>;
  }
  return (
    <>
      {/* Toggle, not a bare open: Menu deliberately ignores pointerdown on its own anchor, so closing
          by clicking the chip a second time is this handler's job. */}
      <button ref={btn} type="button" className={`chip-base ghost-chip${className ? ` ${className}` : ""}`} aria-label={ariaLabel} title={title ?? ariaLabel} aria-haspopup="menu" aria-expanded={open}
        data-warning={warning || undefined} onClick={() => setOpen((v) => !v)}>
        {glyph}
        <span className="chip-label">{label}</span>
        {caret === true ? <OnboardingIcon name="ArrowDown01" size={12} className="chip-caret" /> : caret}
      </button>
      {open && <Menu items={items} onClose={() => setOpen(false)} anchorRef={btn} placement={placement} label={ariaLabel} className={menuClassName} />}
    </>
  );
}

/**
 * Pending attachments (§4 row 1): one removable chip per file, then a note row only for a fate worth
 * saying out loud before send.
 *
 * The adapters do different things with the same file — Claude inlines an image and is handed every
 * other file's path, Codex takes paths for everything, an ACP agent gets a link — and every one of
 * them is on the chip's tooltip. Only a file the agent will DROP earns a row: it is the one outcome
 * the user would not otherwise learn about, and the only moment it is actionable is before the
 * message is sent. A handoff the agent completes itself (path, link) used to get a row too, and it
 * read as narration under every Codex message; see `attachmentSummary`.
 */
/**
 * The provider's own warning that this account is close to a limit, or past one.
 *
 * Shown only when the provider says so — `alert` comes from Claude's `allowed_warning`/`rejected`,
 * never from a utilization Realm compared against a number it chose. That is what keeps this row
 * silent at 31% and present at 92% without Realm having an opinion about where the line is.
 *
 * Above the prompter rather than in the transcript, and for the same reason the queue is: it is about
 * what will happen to the NEXT message, not about anything that was said.
 */
function LimitRow({ limits }: { limits: PlanLimits | null }) {
  // The reading is kept across launches, so a warning about a window that has since reset is over.
  if (!limits || currentAlert(limits, Date.now()) === "none") return null;
  const named = limits.windows.find((w) => w.id === limits.alertWindow);
  // The window the provider named, or the fullest one it reported. A warning with neither is still
  // worth showing — the account is near a limit and the useful half of that sentence is not the name.
  const w = named ?? tightestWindow(limits.windows);
  const pct = w?.utilization === null || w?.utilization === undefined ? null : Math.round(w.utilization);
  return (
    <p className="composer-limit" data-alert={limits.alert}>
      <Icon name="alert" size={12} className="attach-note-glyph" />
      <span>
        {limits.alert === "exceeded"
          ? `${w ? w.label : "Plan"} limit reached.`
          : `${w ? w.label : "Plan"} limit ${pct === null ? "nearly used" : `at ${pct}%`}.`}
        {w?.resetsAt ? ` Resets ${whenLabel(w.resetsAt)}.` : ""}
      </span>
    </p>
  );
}

/**
 * The other sessions this draft points at.
 *
 * A row of pills rather than tokens in the text, and that is forced: `draft-format.ts` allows a
 * painted run to change "colour, background and underline" and never "weight, family, size or
 * spacing", because the mirror sits under a real textarea. A mark inside a run moves every glyph
 * after it. So a reference that shows WHO it points at lives beside the box, like an attachment.
 *
 * The mark is the agent's own, in the agent's own colour — a session is recognised by which agent is
 * running it long before anyone reads the title.
 */
/** Stable, so a Composer with no references does not get a new array on every render. */
const NO_SESSION_REFS: readonly SessionRef[] = [];
const NO_REFS: readonly MentionRef[] = [];
const NO_TABS: readonly DraftTab[] = [];
const NO_QUEUED: QueuedPrompt[] = [];
const NO_GROUPS: readonly DelegationGroup[] = [];
const NO_QUEUE_ACTIONS: QueueActions = { onRelease: () => {}, onDrop: () => {}, onBeginEdit: async () => false, onSaveEdit: () => {}, onCancelEdit: () => {}, onMove: () => {} };
const NO_SPACES: readonly { id: string; name: string }[] = [];
const NO_HOSTS: readonly Host[] = [];

function SessionRefRow({ refs, onRemove }: { refs: readonly SessionRef[]; onRemove: (sessionId: string) => void }) {
  if (refs.length === 0) return null;
  return (
    <ul className="composer-refs" aria-label="Sessions this message points at">
      {refs.map((r) => (
        <li key={r.sessionId} className="composer-ref">
          <Icon name={AGENT_META[r.agent as AgentKind]?.icon ?? "chat"} size={14} colored className="composer-ref-mark" />
          <span className="composer-ref-title">{r.title}</span>
          <button type="button" className="composer-ref-remove" aria-label={`Stop pointing at ${r.title}`}
            title="Remove" onClick={() => onRemove(r.sessionId)}><Icon name="close" size={12} /></button>
        </li>
      ))}
    </ul>
  );
}

/** Every file a prompter's row has drawn in this window, so only a file new to it arrives. */
const drawnAttachments = new Set<string>();

function AttachmentRow({ kind, attachments, onRemove }: {
  kind: AgentKind; attachments: PickedAttachment[]; onRemove: (path: string) => void;
}) {
  const row = useRef<HTMLUListElement>(null);
  const disclosure = useRef<HTMLLIElement>(null);
  const [expanded, setExpanded] = useState(false);
  const { visible, hidden } = useOneRow(row, disclosure, attachments, expanded);
  /* Squares on their way out, each with the place it stood in and whether it takes the row with it:
     the file is gone from `attachments`. */
  const [leaving, setLeaving] = useState<readonly { file: PickedAttachment; at: number; fold: boolean }[]>([]);
  const places = useRef(new Map<string, DOMRect>());
  /* The row's reopening, kept so a second fold within its run can stop it: it sits above the CSS fold
     and would hold the row open, then snap it shut when it ended. */
  const reopening = useRef<Animation | undefined>(undefined);
  /* A file arrives the first time a row draws it; coming back to a session with files waiting draws
     them where they are. */
  const arriving = useRef(new Set<string>()).current;
  for (const a of attachments) if (!drawnAttachments.has(a.path)) arriving.add(a.path);
  useEffect(() => { for (const a of attachments) drawnAttachments.add(a.path); }, [attachments]);

  /* Neighbours slide into the room a square leaves, and away from one that arrives, rather than
     jumping: each square starts where it stood and travels to its new place on the move rung. Under
     Reduce motion `--travel` is 0, so they are simply there. */
  useLayoutEffect(() => {
    const list = row.current;
    if (!list) return;
    const style = getComputedStyle(list);
    const travel = parseFloat(style.getPropertyValue("--travel"));
    const now = new Map<string, DOMRect>();
    for (const tile of list.querySelectorAll<HTMLElement>(".composer-attach-item:not([data-overflow]) > .attach-tile")) {
      const path = tile.dataset.path!;
      const box = tile.getBoundingClientRect();
      now.set(path, box);
      const before = places.current.get(path);
      // Along its row only: a square the row wrapped onto the next line is simply there.
      if (travel > 0 && before && before.top === box.top && before.left !== box.left && typeof tile.animate === "function") {
        tile.animate([{ transform: `translateX(${before.left - box.left}px)` }, { transform: "none" }],
          { duration: ms(style.getPropertyValue("--dur-move")), easing: style.getPropertyValue("--spring-smooth") });
      }
    }
    places.current = now;
  }, [attachments, visible, leaving]);

  /* A square leaves the way it came, faster, and the row closes over it once it has gone. The file
     leaves the draft at once, so a Send during the exit cannot carry it: only its square stays
     behind, in its old place, until the exit has played. The last square takes the row with it: the
     row folds away on the square's exit rung, so the words below rise with it rather than jump, and
     the square shrinks into the row's top as it folds rather than being cut flat by its foot. Under
     Reduce motion `--travel` is 0 and the square only fades. */
  const remove = (path: string) => {
    const list = row.current;
    const tile = list?.querySelector<HTMLElement>(`.attach-tile[data-path="${CSS.escape(path)}"]`);
    const at = attachments.findIndex((a) => a.path === path);
    onRemove(path);
    if (!list || !tile || at === -1 || typeof tile.getAnimations !== "function") return;
    const fold = attachments.length === 1 && parseFloat(getComputedStyle(list).getPropertyValue("--travel")) > 0;
    setLeaving((was) => [...was, { file: attachments[at]!, at, fold }]);
    const gone = () => setLeaving((was) => was.filter((l) => l.file.path !== path));
    if (fold) {
      reopening.current?.cancel();
      list.style.setProperty("--fold-from", `${list.getBoundingClientRect().height}px`);
      list.setAttribute("data-folding", "");
    }
    /* Each animation is waited for on its own: a fold stopped by a file attached again is cancelled,
       and that must not end the square's exit with it. */
    requestAnimationFrame(() => {
      void Promise.all([...tile.getAnimations(), ...list.getAnimations()].map((a) => a.finished.catch(() => {}))).finally(gone);
    });
  };

  const drawn: { file: PickedAttachment; index: number; gone: boolean; fold: boolean }[] = attachments.map((file, index) => ({ file, index, gone: false, fold: false }));
  for (const l of leaving) {
    if (!attachments.some((a) => a.path === l.file.path)) drawn.splice(Math.min(l.at, drawn.length), 0, { file: l.file, index: l.at, gone: true, fold: l.fold });
  }
  /* A file attached while the row folds away stops the fold, and the row opens again from the height
     it had reached, on the arriving square's rung, while the leaving square finishes its exit. A row
     that has folded away opens closed, with only the files new to the window arriving. */
  useLayoutEffect(() => {
    const list = row.current;
    if (!list || attachments.length === 0 || !list.hasAttribute("data-folding")) return;
    const style = getComputedStyle(list);
    const from = { height: `${list.getBoundingClientRect().height}px`, paddingTop: style.paddingTop };
    list.removeAttribute("data-folding");
    const to = { height: `${list.getBoundingClientRect().height}px`, paddingTop: style.paddingTop };
    if (typeof list.animate !== "function") return;
    reopening.current = list.animate([from, to], { duration: ms(style.getPropertyValue("--dur-enter")), easing: style.getPropertyValue("--spring-smooth") });
  }, [attachments]);
  useEffect(() => { if (drawn.length === 0) { setExpanded(false); arriving.clear(); } }, [drawn.length, arriving]);
  if (drawn.length === 0) return null;

  return (
    <>
      <ul ref={row} className="composer-attachments composer-files" data-expanded={expanded || undefined} aria-label="Attachments">
        {drawn.map(({ file: a, index, gone, fold }) => (
          <li key={a.path} className="composer-attach-item" data-overflow={(!gone && index >= visible) || undefined} data-enter={arriving.has(a.path) || undefined} data-leaving={gone || undefined} data-fold={(gone && fold) || undefined} inert={gone}>
            <AttachmentTile path={a.path} mime={a.mime} name={a.name} disposition={attachmentDisposition(kind, a.mime)}
              detail={`${isDirectoryMime(a.mime) ? "Folder" : formatAttachmentSize(a.size)} · ${attachmentNote(kind, a.mime)}`}
              onRemove={() => remove(a.path)} siblings={attachments} preview={gone || index < visible} />
          </li>
        ))}
        <MoreSquare more={disclosure} hidden={hidden} expanded={expanded} onToggle={() => setExpanded(!expanded)} />
      </ul>
      {attachmentSummary(kind, attachments).map((row) => (
        <p key={row.disposition} className="composer-attach-note" data-disposition={row.disposition}>
          {row.disposition === "ignored" && <Icon name="alert" size={12} className="attach-note-glyph" />}
          {/* A real space, not the flex gap. The gap separates the two boxes on screen but leaves the
              row's text content — what a screen reader announces and what a copy takes — reading
              "…never see them:report.pdf", which is the run-on the colon was added to fix. */}
          <span>{row.note}{" "}</span>
          <span className="attach-note-files">{row.files.join(", ")}</span>
        </p>
      ))}
    </>
  );
}

const permissionLabel = (id: string) => PERMISSION_MODES.find((m) => m.id === id)?.label ?? id;
/** The word a narrow prompter keeps for each rung. Full access keeps its whole name: it is the rung
 *  that takes a gate away, and the one a reader must not have to decode. */
const PERMISSION_SHORT: Record<string, string> = { default: "Ask", acceptEdits: "Edits" };
/** The permission chip's words, long and short, both in the DOM: the pane's own width picks one in
 *  styles.css, so a narrow row says less and never goes without the mode. */
function PermissionWords({ id }: { id: string }) {
  const long = permissionLabel(id);
  const short = PERMISSION_SHORT[id];
  if (!short) return <>{long}</>;
  return <><span className="perm-long">{long}</span><span className="perm-short" aria-hidden="true">{short}</span></>;
}
/** Each rung's mark, worn by the control and by the rung's own row in its menu, so the row you pick is
 *  the glyph the control then shows. A stored id this table does not know is drawn as `default`'s
 *  asking shield — the label beside it still prints whatever the id was. */
const PERMISSION_ICON: Record<(typeof PERMISSION_MODES)[number]["id"], IconName> = {
  default: "shieldCheck", acceptEdits: "shieldValidated", bypassPermissions: "shieldAlert",
};
const permissionIcon = (id: string): IconName => PERMISSION_ICON[id as keyof typeof PERMISSION_ICON] ?? "shieldQuestion";
const MODE_LABEL: Record<SessionMode, string> = { build: "Build", plan: "Plan", ask: "Ask", goal: "Goal" };
/** `search` for Ask, not the session bubble: the mode is reading and searching, and the bubble is
 *  already what a session row is. */
const MODE_ICON: Record<SessionMode, IconName> = { build: "tool", plan: "plan", ask: "search", goal: "target" };
/** A session's mode as the prompter's control draws it: the mode's name and mark for Plan and Ask,
 *  the permission's for Build — so a Full access sub-agent reads the same in its lead's Agents tab
 *  as in its own prompter. */
export function permissionMark(permissionMode: string): { icon: IconName; label: string } {
  const mode = sessionModeOf(permissionMode);
  return mode === "build" ? { icon: permissionIcon(permissionMode), label: permissionLabel(permissionMode) } : { icon: MODE_ICON[mode], label: MODE_LABEL[mode] };
}
/**
 * bypassPermissions must never be a one-click slip (U-M7): selecting it arms an inline confirm chip
 * for 5s while the control simply stays on the current mode; only the explicit confirm applies it.
 */
export function useBypassConfirm() {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 5000);
    return () => clearTimeout(t);
  }, [armed]);
  return [armed, setArmed] as const;
}
/** A mode's glyph in the "+" menu, in the tone the card wears for it — Plan's, Ask's and Goal's tints
 *  are the mode's ambient signal, and the row naming the mode is the one place it should match them. */
const ModeMark = ({ mode }: { mode: SessionMode }) => <span className="mode-mark" data-mode={mode}><Icon name={MODE_ICON[mode]} size={16} /></span>;
/** Each mode's line in the "+" menu: what it lets the agent do, in the fewest words that still
 *  separate them. The row's title carries the per-agent detail (`modeMeaning`). */
const MODE_DETAIL: Record<SessionMode, string> = {
  build: "Edit files and run commands",
  plan: "Propose an approach, change nothing",
  ask: "Answer questions, change nothing",
  goal: "Keep working toward an objective",
};
const GOAL_MODE_TITLE = "Goal works as Build does, and starts its own next turn until the objective is met. Your next message is the objective.";

/** An environment's display name (under-strip selector, Plan 12 W1): the space's own name for the
 *  primary (the folder IS the space), the branch for a worktree, the folder's basename otherwise. */
export function environmentLabel(e: Environment, spaceName: string): string {
  if (e.kind === "primary") return spaceName;
  return e.branch ?? e.path.replace(/\/+$/, "").split("/").pop() ?? e.path;
}

/**
 * The checkouts a session can be placed in, as menu rows: the chip's menu and the session's ⋯ menu
 * ("Move to") list the same targets in the same words.
 */
export function checkoutMenuItems({ environments, currentId, spaceName, spaceIcon, hasNewWorktree, pick, newWorktree }: {
  environments: Environment[]; currentId: string; spaceName: string; spaceIcon?: string | null; hasNewWorktree: boolean;
  pick: (environmentId: string) => void; newWorktree: () => void;
}): MenuItem[] {
  return [
    ...environments.map((e): MenuItem => ({ label: environmentLabel(e, spaceName), checked: e.id === currentId, onSelect: () => pick(e.id),
      icon: e.kind === "worktree" ? <Icon name="branch" size={16} /> : spaceIcon ? <SpaceIcon icon={spaceIcon} size={16} /> : <Icon name="folder" size={16} /> })),
    ...(hasNewWorktree ? [
      ...(environments.length > 0 ? [{ kind: "separator" } as MenuItem] : []),
      { label: "New worktree…", onSelect: newWorktree },
    ] : []),
  ];
}

/**
 * A connector row's honest state (Plan 12 W1). The dot renders the hub's LAST KNOWN connection state —
 * `mcp.list` reads rows and held status, and `mcp.serverStatus` broadcasts patch the cache live; nothing
 * about opening this menu ever dials a server. `idle` means the hub has not connected yet, and it says
 * "not checked" rather than wearing a green dot for a state nobody observed.
 */
export function connectorState(s: McpServer): { tone: "ok" | "warning" | "muted"; note: string | null } {
  if (s.oauthStatus === "reconnect_needed") return { tone: "warning", note: "reconnect needed" };
  switch (s.status) {
    case "connected": return { tone: "ok", note: null };
    case "error": return { tone: "warning", note: "error" };
    case "circuit_open": return { tone: "warning", note: "unavailable" };
    default: return { tone: "muted", note: "not checked" };
  }
}

/**
 * The "+" menu: everything that can be added to this message or set on this session, in one list
 * drawn as Codex draws its own — sections under a quiet head, and each row a glyph, a name and a line
 * saying what it does.
 *
 * Plan and Ask are only worth choosing between when the row says what each withholds, so every row
 * here carries its line.
 *
 * Three sections. **Add** is what goes with the message or into the space: files (⌘U, bound in
 * the keymap in keys/ — the hint here is visual), a folder, a part of Realm itself (Select in Realm, the
 * in-app element picker — app-pick/) and skills. Skills opens the `SkillPicker`, which lists every
 * skill on the machine; priming the `@` popover could only ever offer the ones already on.
 *
 * **Mode** is the session's Build / Plan / Ask / Goal, as rows to pick rather than a submenu to step into:
 * the OS menu needed the step because it could not change under the pointer, and this one can. The
 * rows are only the modes this agent can be put INTO (the Composer filters them), each titled with
 * what that mode means for this agent; a session whose agent offers none still shows its one mode,
 * because a session always has one and this is where Build — which the card does not tint — is read.
 *
 * **Connectors** lists the space's enabled servers with the hub's last known health — a row read,
 * never a probe — each leading to the space's Connections page, where acting on one lives. No
 * Plugins section: Realm has no plugin system, and parity with Codex's menu is not a reason to
 * invent one.
 */
function PlusMenu({ onAttachPick, onAddFolder, selectInRealm, onSkills, canSkills, onAddSubAgent, connectors, onOpened, onManageConnections, modeRows, resultsRows, btnRef, compact = false, addIcon }: {
  onAttachPick: () => void; onAddFolder: () => void;
  addIcon?: ReactNode;
  /** Point at a part of Realm and add it to this message, and the chord that does it too — the
   *  person's own, so a rebinding in Settings ▸ Keys is the hint here. Absent, there is no row. */
  selectInRealm?: { onSelect: () => void; kbd?: string };
  /** The compact prompter's: files for this message, and nothing about where or how the session
   *  runs — a mode and the space's connectors are chips this prompter does not carry, and their rows
   *  here would be controls that do nothing. Folder… stays with the full prompter: no compact one
   *  wires a folder picker. */
  compact?: boolean;
  /** Open the skill picker. Offered only when `canSkills` — an item that would silently do nothing
   *  (a Cursor session, a machine with no skills anywhere) is never grown. */
  onSkills: () => void; canSkills: boolean;
  /** Open the sub-agent picker, or null for a session that cannot take one — a sub-agent, which may
   *  not start agents of its own. */
  onAddSubAgent: (() => void) | null;
  /** The space's servers, or null when the cache has never been fetched (rendered as loading). */
  connectors: McpServer[] | null;
  /** Fired on open — the store re-reads its cache (a row read, never a probe). */
  onOpened: () => void;
  onManageConnections: () => void;
  /** The Mode section's rows, built by the Composer, which owns the per-agent filtering that decides
   *  whether Plan or Ask is offered at all — and the single static row for an agent that offers none. */
  modeRows: MenuItem[];
  resultsRows: MenuItem[];
  /** The plus button itself, so the Composer can anchor the skill picker on it. Shared rather than
   *  wrapped: the control row's left group is asserted by DOM order, and a wrapper element would be a
   *  new child of it. */
  btnRef?: RefObject<HTMLButtonElement | null>;
}) {
  const ownBtn = useRef<HTMLButtonElement>(null);
  const btn = btnRef ?? ownBtn;
  const [open, setOpen] = useState(false);
  const enabled = (connectors ?? []).filter((s) => s.enabled);
  const items: MenuItem[] = [
    { kind: "header", label: "Add" },
    { label: "Files…", icon: <Icon name="attach" size={16} />, detail: "Attach to this message", kbd: "⌘U", onSelect: onAttachPick },
    ...(compact ? [] : [{ label: "Folder…", icon: <Icon name="folder" size={16} />, detail: "Attach to this message", onSelect: onAddFolder } as MenuItem]),
    /* Not an agent's to press: a pick is the person pointing (`startAppPick`, which refuses its keys). */
    ...(selectInRealm ? [{ label: "Select in Realm", icon: <Icon name="select" size={16} />, detail: "Point at a part of the app", kbd: selectInRealm.kbd, noAgent: "element picker", onSelect: selectInRealm.onSelect } as MenuItem] : []),
    ...(canSkills ? [{ label: "Skills", icon: <Icon name="sparkles" size={16} />, detail: "Turn one on, or mention it", onSelect: onSkills } as MenuItem] : []),
    ...(onAddSubAgent ? [{ label: "Add sub-agent…", icon: <Icon name="team" size={16} />, detail: "Another agent, to help this one", onSelect: onAddSubAgent } as MenuItem] : []),
  ];
  if (!compact) items.push(
    ...resultsRows,
    { kind: "header", label: "Mode" },
    ...modeRows,
    { kind: "header", label: "Connectors" },
    ...enabled.map((s): MenuItem => {
      const st = connectorState(s);
      return {
        label: <span className="connector-row">{s.name}</span>,
        icon: <span className="connector-dot" data-tone={st.tone} />,
        detail: st.note ?? "connected",
        title: `${s.name} — ${st.note ?? "connected"}. Opens this space's connections.`,
        onSelect: onManageConnections,
      };
    }),
    { label: "Manage connections…", icon: <Icon name="plug" size={16} />, onSelect: onManageConnections,
      detail: connectors === null ? "Loading…" : enabled.length === 0 ? "None enabled in this space" : undefined },
  );
  return (
    <>
      {/* Toggle, mirroring ChipMenu: the Menu ignores pointerdown on its own anchor, so closing by a
          second click is this handler's job. Enter/Space come for free on a real button. */}
      <button ref={btn} type="button" className="icon-btn composer-attach" aria-label="Add"
        title={compact ? "Add files" : "Add files, a folder or skills, and set the mode"} aria-haspopup="menu" aria-expanded={open}
        onClick={() => { if (!open) onOpened(); setOpen(!open); }}>
        {addIcon ?? <Icon name="add" size={16} />}
      </button>
      {open && <Menu items={items} onClose={() => setOpen(false)} anchorRef={btn} placement="up" label="Add" className="plus-menu" />}
    </>
  );
}

/** The prompter (design-language §4): one floating card, two states. `hero` centers it at ~38%
 *  viewport height with the greeting above and suggestion chips below (both absolutely positioned
 *  around the card so the hero→docked move is one element transitioning transform, §6: 320ms).
 *  Docked pins it to the pane bottom on the transcript's 680px rails.
 *
 *  Enter sends by default (Shift+Enter inserts a newline); Settings ▸ General can switch that to
 *  ⌘/Ctrl+Enter-to-send, Enter-inserts-a-newline instead — ⌘/Ctrl+Enter always sends either way.
 *  The draft text is owned by the store (keyed by
 *  session id, A-M9) so a suggestion chip can fill it without sending — and layout reshapes never
 *  lose it. */
/**
 * What the current mode MEANS for this agent — the chip title's honesty clause (Plan 14 W3).
 *
 * Claude and Codex have Realm-transmitted semantics and each is described in its OWN terms, because
 * they are not the same guarantee: Codex's Plan can be talked out of the sandbox by approving a
 * prompt, and its Ask cannot. An ACP agent's Plan or Ask is its own mode, described in its own words
 * where it offered any — Realm does not paraphrase an agent's mode into Realm's vocabulary.
 */
function modeMeaning(mode: "plan" | "ask", kind: AgentKind, acpMode: AcpSessionMode | null): string {
  const label = AGENT_META[kind].label;
  const name = MODE_LABEL[mode];
  if (acpMode) {
    return acpMode.description
      ? `${name} is ${label}'s own ${acpMode.name} mode: ${acpMode.description}`
      : `${name} is ${label}'s own ${acpMode.name} mode`;
  }
  if (mode === "ask") {
    if (kind === "codex") return "Ask runs the turn read-only with approvals disabled — there is no prompt through which to escalate, and a mid-session switch applies when the session next starts";
    return "Ask is read-only: the agent may read and search, and every edit or command is refused before it runs";
  }
  if (kind === "codex") return "Plan runs the turn read-only under an untrusted approval policy — the agent proposes, but does not edit";
  return "Plan means the agent researches and proposes, but does not edit";
}

function WorkingPill({ since }: { since: number | null }) {
  const elapsed = useElapsed(since ?? 0, since !== null);
  return (
    <div className="composer-status">
      <Spinner size={12} />
      Working{since !== null && <span className="composer-status-time">· {formatDuration(elapsed)}</span>}
    </div>
  );
}

export function Composer({ session, status, workingSince = null, gitInfo, changes = null, onOpenDiff, draft, onDraftChange, attachments, onAttachPick, onAttachFiles, onRemoveAttachment, sessionRefs = NO_SESSION_REFS, onRemoveSessionRef, onDropItem, onSend, onStop, onOptions, queued = [], queueTurn = null, queueActions, midTurnMode = "queue", planLimits = null, onParkPermission, onPickModel, onSwitchAgent, account, onMode, planReturn, canSwitchAgent, agentProbe, modelFavorites, modelInfo, onToggleModelFavorite, hero, spaceName, spaceIcon, spaceColor, place, userName = "", mentionSkills = [], allSkills = [], recentSkills = NO_RECENT, onCompact, onToggleSkill, onManageSkills, staleMentions = [], hosts = NO_HOSTS, onAddComputer, onPickHost, hostProjects = null, onPickHostProject, cloneSource = null, onCloneRepo, environments = [], onSelectEnvironment, onNewWorktree, workspacePending = false, onMoveSession, pendingMove = null, otherSpaces = NO_SPACES, onMoveToSpace, connectors = null, onConnectorsOpened, onAddFolder, onManageConnections, acpModes = null, submitKey = "enter", formatAsYouType = false, eggs = false, promptHint = null, todos = [], usage = EMPTY_USAGE, slashCommands = NO_COMMANDS, goal = null, goalMode = null, onStartGoal, packGreetings = NO_GREETINGS, sessionInit = null, defaultModel = null, fastSupport = NO_FAST_SUPPORT, effortSupport = NO_EFFORT_SUPPORT, links, onLinkPaste, mentions, refs = NO_REFS, tabs = NO_TABS, onRemoveTab, selectInRealm, quote = null, viewFill = 0, compact = false, unsaved = false, bare = false, placeholder = "Ask anything", dictation = null, voice, accessory = null, onboardingReady = false, onboardingInstall = null, delegationGroups, waitSubagents, agentsBeside = false, onOpenSubagent, hostNote = null, prompterLayout = "one-row-below", home = null }: {
  session: Session; status: SessionStatus; gitInfo: GitInfo | null;
  workingSince?: number | null;
  /** The checkout's changed files (`workspace.diff`), for the pill over the card. */
  changes?: DiffSummary | null;
  /**
   * The quick chat's prompter: the card, and only the card.
   *
   * Everything the flag removes is a fact about WHERE and HOW a session runs — the permission and
   * mode chips, the machine, the workspace, the meter, the agents in flight. A quick chat is a
   * question you ask in a corner of the screen; none of those are the question, and a row of them
   * under a 280px card would be most of the window. What stays is what the ask still needs: the
   * model, attachments, and send — and who is working on it, since a sub-agent can be added from
   * this prompter's "+" too, and the row above the card is where it is seen.
   */
  compact?: boolean;
  /** `session` stands in for one the first send will make (`draftSession`): main has no row by its id
   *  to read sub-agents or runs of, and refuses an id that is no ULID. */
  unsaved?: boolean;
  /** Words only: no "+" and no model picker, for a prompter whose words go to something that is not
   *  the session's agent (the quick chat panel's meeting assistant). */
  bare?: boolean;
  /** What the empty box says. The media viewer's prompter names the file it is asking about. */
  placeholder?: string;
  onboardingReady?: boolean;
  onboardingInstall?: ReactNode;
  /**
   * A passage the reader selected in the transcript, waiting to be quoted into the draft.
   *
   * A pulse (`{ text, n }`) rather than a plain string, because the same passage quoted twice is two
   * requests and a value-equal prop would deliver only the first. It lands HERE rather than being
   * appended to the draft by whoever handled the click, so that the insertion can end where every
   * other insertion in this file ends — in `pendingSel`, which is the one path that focuses the
   * textarea and places the caret. A store write alone would leave the quote in a prompter the
   * reader still has to click into.
   */
  quote?: { text: string; n: number } | null;
  /** Bumped when a view the agent wrote filled the draft (`fillFromView`): the prompter takes focus,
   *  with the caret at the end of what it put there. */
  viewFill?: number;
  /** Open the diff pane for the session's checkout (W3) — what the branch/diff chips do. */
  onOpenDiff: () => void;
  draft: string; onDraftChange: (text: string) => void;
  /** The session's plan as it stands, pinned above the card. Empty draws nothing at all. */
  todos?: readonly Todo[];
  /** Part of the draft, and store-owned for the same reason: a remount must not drop them. */
  attachments: PickedAttachment[];
  /** The attach button — the native multi-select picker. */
  onAttachPick: () => void;
  /** Dropped or pasted Files. The store resolves paths (and writes pathless pastes out). */
  onAttachFiles: (files: File[]) => void;
  onRemoveAttachment: (path: string) => void;
  delegationGroups?: readonly DelegationGroup[];
  waitSubagents?: readonly SessionSubagent[];
  agentsBeside?: boolean;
  onOpenSubagent?: (childId: string) => void;
  onSend: (text: string, afterGroupId?: string) => void; onStop: () => void; onOptions: (o: SessionOptions) => void;
  /** Dictation into this draft, where this prompter offers it (`voice/use-dictation.ts`). */
  dictation?: DictationPort | null;
  /** Voice mode, while it is turned on: who it talks to, and how to open it. */
  voice?: { name: string; onOpen: (held: boolean) => void };
  /** A control of the host's, set in the row beside send (the quick chat panel's meeting assistant). */
  accessory?: ReactNode;
  /** The other sessions this draft points at, and the two ways they change. */
  sessionRefs?: readonly SessionRef[]; onRemoveSessionRef?: (sessionId: string) => void;
  /** One of Realm's own sidebar items was dropped on the prompter. The pane decides what it means. */
  onDropItem?: (itemId: string) => void;
  queued?: QueuedPrompt[]; queueTurn?: QueueTurn | null; queueActions?: QueueActions; midTurnMode?: MidTurnMode; planLimits?: PlanLimits | null;
  /** Set the permission Build will return to, while a read-only mode is in force. Absent leaves the
   *  chip a label, which is what the read-only mounts want. */
  onParkPermission?: (permissionMode: string) => void;
  /** Sets agent AND model in one action — the picker's rows are (agent, model) pairs. */
  onPickModel: (kind: AgentKind, modelId: string | null) => void;
  /** Moves a session that has run onto another agent with a summary of this one (`sessions.switchAgent`).
   *  Absent where a prompter cannot, which leaves other agents' models unoffered once it has run. */
  onSwitchAgent?: (kind: AgentKind, modelId: string | null) => Promise<void>;
  /** The accounts the session's agent runs on, set from the picker's foot. Absent where it has none. */
  account?: AccountControl;
  /** Build ⇄ Plan. The store parks and restores the permission mode around the trip. */
  onMode: (mode: SessionMode) => void;
  /** ACP sessions only (Plan 14 W3): the agent's OWN modes as the session's init event carried them —
   *  null until the handshake has been seen, [] when it named none. What decides whether Build/Plan
   *  exists HERE, per session; the static AGENT_SUPPORTS_PLAN_MODE table answers for the other kinds. */
  acpModes?: AcpSessionMode[] | null;
  /** The permission mode Plan is holding for this session, if any — what returning to Build restores. */
  planReturn: string | null;
  /** False once the session has produced an event — see ModelPicker. */
  canSwitchAgent: boolean;
  /** Latest `agents.probe`, for the picker's per-agent availability note. Empty before the first probe. */
  agentProbe: AgentProbe[];
  /** Canonical model keys the user has starred, and the toggle behind the picker's stars. */
  modelFavorites: string[];
  /** The model catalog by canonical key — prices, context windows and reasoning efforts for the
   *  picker's detail pane. `{}` is a supported state (never fetched, or offline). */
  modelInfo: Record<string, ModelInfo>;
  onToggleModelFavorite: (key: string) => void;
  hero: boolean; spaceName: string;
  /** The space's icon (`Space.icon`), which the workspace chip wears for the space's own folder. */
  spaceIcon?: string;
  /** The space's colour for the workspace tile. */
  spaceColor?: string;
  /**
   * The place the hero greeting names, and where it leads: the space's page. `name` is the space's own
   * name when the session runs in the space's folder, and the checkout's folder name when it runs
   * somewhere else — a worktree, a linked project — because that is the place it is working in. Absent,
   * the greeting names `spaceName` and links nowhere.
   */
  place?: { name: string; title: string; onOpen: () => void };
  /** The person's first name, for the hero greeting. "" (the default) means the greeting keeps to
   *  the space — never a "Good evening, " with nothing after the comma. */
  userName?: string;
  /** What `@` may complete to HERE (W4): the space's enabled, valid skills — and only for an agent
   *  Realm can inject skills into. Empty (the default) means typing `@` opens nothing, which is how a
   *  Cursor session never grows an affordance that would silently do nothing. */
  mentionSkills?: Skill[];
  /** Every skill visible to this space — enabled or not — for the "+ → Skills" picker. `mentionSkills`
   *  stays the ENABLED subset, because that is what an `@` in the draft can actually resolve to. */
  allSkills?: Skill[];
  /** The skills last sent in this space, newest first — what a bare `/` leads with. */
  recentSkills?: readonly string[];
  /** Send Claude Code's own `/compact`, where the session has a conversation to compact. */
  onCompact?: () => void;
  /** Turn a skill on or off for this space, from the picker. */
  onToggleSkill?: (id: string, enabled: boolean) => void;
  /** Open the space's skills settings (scan folders, per-agent notes). */
  onManageSkills?: () => void;
  /** Recognised mentions still in the draft whose skill has since been disabled or deleted — shown in
   *  the warning tone, because at send they degrade to plain text (the `@` stripped) and do not invoke. */
  staleMentions?: string[];
  /** The under-strip's machine label (Plan 12 W1). Display only — no caret, no menu: Realm runs agents
   *  on this Mac and no other, and a one-item dropdown pretending otherwise is the lie the plan bans.
   *  "" (boot not answered) renders nothing rather than a wrong name. */
  /** The computers this session could run on (`hosts.list`); empty until they load, when the chip waits. */
  hosts?: readonly Host[];
  onAddComputer?: () => void;
  /** Puts the session on another computer, before its first message. */
  onPickHost?: (hostId: string) => void;
  /** On another computer, the projects Realm has there; null until they load. */
  hostProjects?: readonly HostProject[] | null;
  /** Puts the session on a project on its computer, or on none, before its first message. */
  onPickHostProject?: (project: HostProject | null) => void;
  /** What "Clone this space's repo" clones on another computer; null when the checkout has no origin. */
  cloneSource?: CloneSource | null;
  /** Clones a repo on the session's computer: `cloneSource`, or one the person names when null. */
  onCloneRepo?: (source: CloneSource | null) => void;
  /** The space's environments — the workspace selector's options. May momentarily lack the session's
   *  own row (the map loads separately); the chip then labels itself from the session's cwd. */
  environments?: Environment[];
  /** Selecting an existing environment / "New worktree…". Only reachable while the selector is a menu
   *  (no events yet — the same guard as the agent switch; the server enforces it regardless). */
  onSelectEnvironment?: (environmentId: string) => void;
  /** Absent where the space is a plain folder: it has no worktrees, so the menu offers none. Absent
   *  too while git has not answered (`workspacePending`). */
  onNewWorktree?: () => void;
  /** Git has not yet said whether the space's checkout is a repository, so whether New worktree
   *  belongs on the menu is not known. */
  workspacePending?: boolean;
  /** A started session's selector: picking another checkout, or New worktree, asks to move it there
   *  (the Move sheet) rather than switching. Absent, a started session's chip is a label. */
  onMoveSession?: (to: MoveTarget) => void;
  /** A move waiting for this turn to end, which the queue says and can call off. */
  pendingMove?: { to: string; onCancel: () => void } | null;
  /** A line under the card about the session's computer, such as that it is stopped. */
  hostNote?: ReactNode;
  /** Settings ▸ General ▸ Prompter layout. Classic is the card with its control row and the strip
   *  under it. One row keeps the card to "+", the words, the mic and send, and moves the model, the
   *  access, the computer and the context meter to a second row: inside the card, or under it on the
   *  pane's ground, which is the default. Only the session's lifted prompter reads it. */
  prompterLayout?: PrompterLayout;
  /** What a fresh prompter holds under it (`HomeGroups`): drawn only while the prompter is the hero,
   *  so the groups go with the landing when the chat begins. */
  home?: ReactNode;
  /** The profile's other spaces, for the chip's "Move to …" rows (Plan 27). A new session goes to the
   *  space of the session in focus; this is where that guess is corrected, on the same before-the-
   *  first-message terms as the checkout — and the server's guard is the enforcement, as there. */
  otherSpaces?: readonly { id: string; name: string }[];
  onMoveToSpace?: (spaceId: string) => void;
  /** The "+" menu's Connectors source: the space's servers as last fetched, or null = never fetched. */
  connectors?: McpServer[] | null;
  /** The "+" menu opened — refresh the connectors cache (a row read, never a probe). */
  onConnectorsOpened?: () => void;
  /** The "+" menu's Folder… — attaches the chosen folders to this message. */
  onAddFolder?: () => void;
  /** The "+" menu's Manage connections — the space settings' Connections tab. */
  onManageConnections?: () => void;
  /** Which key sends the draft (Settings ▸ General). Default "enter": plain Enter sends. "cmdEnter":
   *  only ⌘/Ctrl+Enter sends, plain Enter inserts a newline. */
  submitKey?: SubmitKey;
  /** Settings ▸ General ▸ Format as you type: the rich box (`ComposerRichInput`) in the textarea's
   *  place. Off by default, and the textarea is exactly as it was. */
  formatAsYouType?: boolean;
  /** Whether the easter eggs are on. Passed straight to the model picker. */
  eggs?: boolean;
  /** The session-derived suggested prompt (`prompt-hint.ts`), or null when there is nothing specific
   *  to offer. Shown as the hint text over the empty box and filled in by ⇥. */
  promptHint?: string | null;
  /** This session's latest usage sample — the under-strip's context ring and its hover panel. The
   *  empty default is what a pane with no transcript yet passes, and it draws no ring. */
  usage?: Usage;
  /** What a `/` at the start of the draft may complete to. These RUN here; nothing in the list is
   *  ever transmitted, which is the whole difference between this and an `@`-mention. Empty (the
   *  default) means typing `/` opens nothing at all. */
  slashCommands?: SlashCommand[];
  /** The session's goal strip, already built by the pane — `null` for a session pursuing none. A
   *  node rather than the goal itself, for `hero`'s reason: everything it needs to DO belongs to the
   *  pane, and a Composer that took four goal callbacks would be a Composer that knows about goals. */
  goal?: React.ReactNode;
  /** Goal mode: `armed` waits for the objective, which the next send starts instead of sending a
   *  message; `held` is a goal not yet finished, whose strip holds its ways out. Null outside it. */
  goalMode?: "armed" | "held" | null;
  /** Start the goal the armed box was waiting for, with what was typed as its objective. */
  onStartGoal?: (objective: string) => void;
  /** Hero-greeting lines from an unlocked friend pack. Drawn only with the eggs on, like everything
   *  else a pack brings — the switch is the consent boundary and a pack is not a way around it. */
  packGreetings?: readonly string[];
  /** This session's own handshake, where it has one — its model and what the harness said about
   *  that model's fast mode. */
  sessionInit?: { model: string; supportsFastMode?: boolean; efforts?: { id: string; label: string }[]; defaultEffort?: string; ultracodeAvailable?: boolean; ultracodeApplied?: boolean } | null;
  /** What this agent's CLI ran the last time a session pinned no model (`MODEL_DEFAULTS_KEY`): the
   *  model in force until this session's own handshake says. */
  defaultModel?: string | null;
  /** What harnesses have said about fast mode, per agent and model (`MODEL_FAST_SUPPORT_KEY`) — how
   *  a session that has not started can offer the switch on the harness's word. */
  fastSupport?: Record<string, boolean>;
  /** The reasoning levels harnesses have said each model takes (`MODEL_EFFORTS_KEY`). */
  effortSupport?: Record<string, string[]>;
  /** The draft's link chips (store `draftLinks`): what a `@[label]` token in the text stands for,
   *  so the mirror can wear the app's mark on it. */
  links?: readonly LinkChip[];
  /** A pasted URL Realm can name becomes a chip through this; null means "paste it as text". */
  onLinkPaste?: (url: string) => LinkChip | null;
  /** Everything the `@` list reads beyond the skills: the checkout's files, the Library, the apps on
   *  this Mac and @Mac (`mention-sources.ts`). Absent, `@` offers the skills alone, as it always did. */
  mentions?: MentionSources & { addRef(ref: UnlabelledRef, candidates: readonly string[]): string };
  /** The draft's named files and apps (store `draftRefs`): what an `@[label]` token stands for, so the
   *  mirror can wear the right mark on it. */
  refs?: readonly MentionRef[];
  /** The panes picked from the `@` list's Tabs, as cards beside the draft (store `draftTabs`). */
  tabs?: readonly DraftTab[]; onRemoveTab?: (itemId: string) => void;
  /** The + menu's Select in Realm (app-pick/): put the in-app element picker up for this prompter. */
  selectInRealm?: { onSelect: () => void; kbd?: string };
}) {
  const input = useRef<ComposerInput & Partial<ComposerRichHandle>>(null);
  /* Turning the setting over swaps one box for the other with a draft open: the draft is the store's,
     so it stays, and the caret and the keyboard are carried across (the layout effect below). The old
     box is gone by then, so whether it held the keyboard is kept as it changes. */
  const boxFocused = useRef(false);
  const shownBox = useRef(formatAsYouType);
  /** The box, for the `@` and `/` lists to open from. */
  const inputBox = useMemo(() => ({ get current() { return input.current?.element ?? null; } }), []);
  const firstSessionScroll = useRef<HTMLDivElement>(null);
  const running = status === "running" || status === "waiting_permission";
  const kind = session.agentKind;
  // Hidden exactly like the model menu is empty when the agent has no models: an option Realm cannot
  // transmit is worse than no option at all.
  const canSetPermissionMode = AGENT_SUPPORTS_PERMISSION_MODES[kind];
  // Build/Plan (Plan 14 W3): static for the kinds whose adapters act on Realm's plan wire value,
  // per-SESSION for ACP kinds — their mode ids are agent-defined, so the chip exists exactly when
  // THIS session's handshake advertised a plan-equivalent. No handshake yet on a session that has
  // started = the brief materialization window: the chip renders disabled (a static label) rather
  // than promising a mapping that may not exist. A fresh session shows nothing at all.
  const isAcpKind = kind.startsWith("acp:");
  const acpPlan = isAcpKind ? acpPlanMode(acpModes) : null;
  const acpAsk = isAcpKind ? acpAskMode(acpModes) : null;
  const canPlan = isAcpKind ? acpPlan !== null : AGENT_SUPPORTS_PLAN_MODE[kind];
  // Asked separately from Plan and answered separately: Cursor advertises both, opencode neither, and
  // an agent offering one is not offering the other.
  const canAsk = isAcpKind ? acpAsk !== null : AGENT_SUPPORTS_ASK_MODE[kind];
  const acpModesPending = isAcpKind && acpModes === null && !canSwitchAgent && status !== "error" && status !== "ended";
  const mode: SessionMode = goalMode ? "goal" : sessionModeOf(session.permissionMode);
  // Plan and Ask both REPLACE the permission axis rather than sitting beside it. Goal runs on it.
  const inReadOnly = mode === "plan" || mode === "ask";
  const [confirmBypass, setConfirmBypass] = useBypassConfirm();

  /* The card CLAIMS a file drag from the session pane around it, which is also a drop target. Both
     lighting up for one drag would say the file is about to land in two places. */
  const drop = useFileDrop(onAttachFiles, true);
  // A second vocabulary on the same box: files attach, one of Realm's own items points. The
  // hooks claim different `dataTransfer` types, so neither ever sees the other's drag.
  const itemDrop = useItemDrop((itemId) => onDropItem?.(itemId));
  /* …except in the quick chat, where the card takes no drag at all and the handlers below are left
     off it. That window is 380px of one thing: its own glow covers the card as well as the
     transcript, and a card that claimed inside it would swap a glow around the window for a
     rectangle around its bottom strip. `dropping` stays false with nothing attached, so the card's
     ring and its "Drop to attach" hint come off with the handlers. */
  const dropHandlers = compact ? {} : drop.handlers;
  /* COMPOSED, not two spreads. Two `{...handlers}` on one element is one set silently overwriting
     the other — which is how the file drop stopped working the moment the item drop was added, and
     what the prompter's own drop tests caught. Each hook ignores the drag it does not own, so
     calling both in order is safe and exactly one of them ever acts. `compact` turns both off
     together, the way it already turned the file one off alone. */
  const bothDrops = compact ? {} : {
    onDragEnter: (e: DragEvent) => { drop.handlers.onDragEnter(e); itemDrop.handlers.onDragEnter(e); },
    onDragOver: (e: DragEvent) => { drop.handlers.onDragOver(e); itemDrop.handlers.onDragOver(e); },
    onDragLeave: (e: DragEvent) => { drop.handlers.onDragLeave(e); itemDrop.handlers.onDragLeave(e); },
    onDrop: (e: DragEvent) => { drop.handlers.onDrop(e); itemDrop.handlers.onDrop(e); },
  };
  /** Pasting an image: it has no path yet, which the store handles. A paste with no files is text —
   *  fall through untouched, or ⌘V would stop working in the one box people paste into most. */
  const onPaste = (e: ClipboardEvent<HTMLElement>) => {
    const files = Array.from(e.clipboardData?.files ?? []);
    if (files.length > 0) { e.preventDefault(); onAttachFiles(files); return; }
    /* One URL to an app the agent can reach — a Slack thread, a Linear issue, a Notion page — lands
       as a chip wearing that app's mark and a name a person can read, and the agent is sent the
       link. Only a paste that is exactly a URL: a sentence with a link in it is prose, and prose
       stays as typed. A URL Realm cannot name is pasted as text, which is what it was. */
    const text = (e.clipboardData?.getData("text/plain") ?? "").trim();
    if (!onLinkPaste || !/^https?:\/\/\S+$/.test(text)) return;
    const chip = onLinkPaste(text);
    if (!chip) return;
    e.preventDefault();
    const sel = input.current?.selection();
    const start = sel?.start ?? draft.length, end = sel?.end ?? start;
    const before = draft.slice(0, start), after = draft.slice(end);
    const lead = before === "" || /\s$/.test(before) ? "" : " ";
    const tail = after === "" || /^\s/.test(after) ? " " : " ";
    /* The rich box takes it as one step ⌘Z gives back, the chip formed at once. */
    if (formatAsYouType && input.current) input.current.insert(`${lead}${elementChipToken(chip.label)}${tail}`, { start, end });
    else onDraftChange(`${before}${lead}${elementChipToken(chip.label)}${tail}${after}`);
  };

  const hintId = `prompt-hint-${session.id}`;

  // The greeting is picked once per session (and re-picked only if the space is renamed or the name
  // arrives late from boot): the time of day is read at that moment, so an open hero never rewrites
  // itself mid-sentence at 6pm.
  const placeName = place?.name ?? spaceName;
  const greeting = useMemo(() => heroGreeting({ spaceName: placeName, userName, seed: session.id, extra: eggs ? packGreetings : [] }),
    [placeName, userName, session.id, eggs, packGreetings]);

  // ── Rich text (highlight mirror, ComposerInput.tsx) ────────────────────
  /* @Mac colours as a mention wherever the space has the skill, on or off and whatever the agent —
     it is handed over by its instructions where it cannot be invoked (`macSkillContext`). */
  const macSkill = mentions ? mentions.mac : mentionSkills.find((s) => s.id === MAC_SKILL_ID) ?? null;
  const liveMentionIds = useMemo(() => {
    const ids = mentionSkills.map((s) => s.id);
    return macSkill && !ids.includes(MAC_SKILL_ID) ? [...ids, MAC_SKILL_ID] : ids;
  }, [mentionSkills, macSkill]);
  /** Which `@[label]` tokens are LINK chips, by label — the mirror wears the app's mark on those. */
  const linkByLabel = useMemo(() => new Map((links ?? []).map((l) => [l.label, l])), [links]);
  const linkOf = (tokenText: string): LinkChip | null => { const c = scanElementChips(tokenText)[0]; return c ? linkByLabel.get(c.label) ?? null : null; };
  /** Which `@[label]` tokens name a file, a Library item or an app — the mirror wears its mark. */
  const refByLabel = useMemo(() => new Map(refs.map((r) => [r.label, r])), [refs]);
  const refOf = (tokenText: string): MentionRef | null => { const c = scanElementChips(tokenText)[0]; return c ? refByLabel.get(c.label) ?? null : null; };
  /** An app chip whose app macOS will not let Realm drive — said by its tone, and by the note below. */
  const appBlocked = mentions?.accessibility === false;
  // Coloured as a mention only if `scanMentions` resolves it — the same call the server re-runs on the
  // sent text. Stale ids get the warning tone the note below the card already explains.
  /* The command ids the mirror may colour — the same list the picker offers, so a run and the popover
     under it can never disagree about whether `/goal` is a command. */
  const commandIds = useMemo(() => slashCommands.map((c) => c.id), [slashCommands]);
  const segments = useMemo(() => highlightSegments(draft, liveMentionIds, staleMentions, commandIds),
    [draft, liveMentionIds, staleMentions, commandIds]);
  /* Chip geometry, in draft offsets rather than pixels. The mirror is behind the textarea and takes no
     pointer events, so a click never reaches a painted run — but it does not have to: the browser has
     already resolved the point to a caret by the time `click` fires, and `selectionStart` is that same
     answer in the coordinate system the chips are already in. */
  const chips = useMemo(() => chipSpans(segments, formatAsYouType), [segments, formatAsYouType]);
  /* The rich box makes these runs chips, read off the same segments as the paint, so what it makes a
     chip and what the prompter paints as one never disagree. A URL is one there. */
  const chipsIn = useCallback((text: string) => chipSpans(highlightSegments(text, liveMentionIds, staleMentions, commandIds), true),
    [liveMentionIds, staleMentions, commandIds]);
  /** Where each painted run begins, so a chip span can carry its own draft offset as an attribute. */
  const segStarts = useMemo(() => { const out: number[] = []; let at = 0; for (const s of segments) { out.push(at); at += s.text.length; } return out; }, [segments]);
  /**
   * The chip under the pointer, by start offset — and, for a chip that wears a mark, where its × goes.
   *
   * The × is the chip's own mark turned into a button: it takes the mark's place rather than a slot
   * of its own, because a run may not grow a pixel (draft-format.ts) and the mark is the one place in
   * the token that is not text. Positioned in the editor's own box, over the textarea, since the
   * mirror under it takes no pointer events.
   */
  const [hotChip, setHotChip] = useState<{ start: number; kind: string; name: string; remove: { left: number; top: number } | null } | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  /* Hover is the one chip gesture with no selection behind it to read, so it is the one place the
     composer needs real geometry — and it takes it from the mirror's own runs rather than from a
     caret-from-point API, which would have to guess which layer the point belongs to. Nothing else
     changes: the runs are measured, never hit-tested, so the mirror keeps taking no pointer events.
     The pill reaches a couple of pixels past its glyphs (`--chip-spread`), so the hit does too. */
  /** A chip's mark: inside its run in the mirror, hung beside it (`data-chip-mark`) in the rich box. */
  const markOf = (run: HTMLElement) => (run.querySelector(".chip-mark")
    ?? editorRef.current?.querySelector(`[data-chip-mark="${run.dataset.chip}"] > .chip-mark`))?.getBoundingClientRect();
  const onHoverChip = (e: ReactMouseEvent<HTMLElement>) => {
    const m = editorRef.current;
    let hit: HTMLElement | null = null;
    if (m && chips.length > 0) {
      for (const el of m.querySelectorAll<HTMLElement>("[data-chip]")) {
        // A run that wraps has one box per line; the pointer is in the chip if it is in any of them,
        // or on its mark, which a command hangs outside its run.
        const mark = markOf(el);
        for (const r of [...el.getClientRects(), ...(mark ? [mark] : [])]) {
          if (e.clientX >= r.left - 2 && e.clientX < r.right + 2 && e.clientY >= r.top && e.clientY < r.bottom) { hit = el; break; }
        }
        if (hit) break;
      }
    }
    const start = hit ? Number(hit.dataset.chip) : null;
    if (start === (hotChip?.start ?? null)) return;
    if (!hit || start === null) { setHotChip(null); return; }
    const mark = markOf(hit);
    const box = editorRef.current?.getBoundingClientRect();
    setHotChip({
      start, kind: hit.className.split(" ")[0]!.replace(/^ch-/, ""), name: hit.dataset.name ?? hit.textContent ?? "",
      // 16px button, centred on the 12px mark it replaces.
      remove: mark && box ? { left: mark.left - box.left - 2, top: mark.top - box.top - 2 } : null,
    });
  };
  /** Leaving the textarea for the × it is showing is not leaving the chip. */
  const leaveChip = (e: ReactMouseEvent) => {
    if (e.relatedTarget instanceof Element && e.relatedTarget.closest(".chip-remove, .composer-input")) return;
    setHotChip(null);
  };

  // ── @-mention picker (W4) ──────────────────────────────────────────────
  // The caret is tracked as state (onSelect fires for typing, clicks and arrow moves alike) because
  // the token under it is what decides whether the popover shows. The token itself is derived, never
  // stored — the draft is the only source of truth, so a pane remount that restores the draft
  // restores the mention with it.
  const [caret, setCaret] = useState(0);
  /** The other end of the selection, tracked beside the caret for one question: is the selection
   *  exactly one chip? Then the chip draws its own selected state and the textarea's square
   *  selection steps aside — the "square highlight" a clicked chip used to wear. */
  const [selEnd, setSelEnd] = useState(0);
  const selectedChip = selEnd > caret ? chips.find((c) => c.start === caret && c.end === selEnd) ?? null : null;
  const [mentionActive, setMentionActive] = useState(0);
  // The "+ → Skills" picker. Anchored on the plus itself, so it opens over the button the user pressed.
  const [skillPickerOpen, setSkillPickerOpen] = useState(false);
  const [subAgentOpen, setSubAgentOpen] = useState(false);
  const [pickerAbove, setPickerAbove] = useState(false);
  const [modelPickerAbove, setModelPickerAbove] = useState(false);
  const agents = useRowAgents(unsaved ? null : session.id);
  const waitingGroups = delegationGroups?.filter((group) => group.status === "waiting") ?? [];
  const groupedAgents = new Set(waitingGroups.flatMap((group) => group.members.map((member) => member.sessionId)));
  const rowAgents = groupedAgents.size === 0 ? agents : agents.filter((agent) => !groupedAgents.has(agent.id));
  const showReview = !compact && hasChanges(changes);
  // One row, under (Settings ▸ General ▸ Prompter layout) draws no Working pill: send turned Stop and
  // the session's row already say a turn is running.
  const showWork = !compact && status === "running" && (onboardingReady || prompterLayout !== "one-row-below");
  const plusRef = useRef<HTMLButtonElement>(null);
  /** Token start Esc was pressed on: that token stays closed until it is left or retyped. */
  const [mentionDismissed, setMentionDismissed] = useState<number | null>(null);
  /** Where the selection belongs after a pick or a list edit rewrites the draft; applied once the new
   *  text renders. A range, not a point: toggling a bullet over three selected lines must leave those
   *  three lines selected, or the next ⌘⇧8 would undo only the line the caret collapsed onto. */
  const pendingSel = useRef<{ start: number; end: number } | null>(null);
  /** The bars in the listening pill: their levels are written straight onto it each frame, never
   *  through state, so a frame of audio re-renders nothing. */
  const micMeter = useRef<HTMLSpanElement>(null);
  /** The level shown on each of the last few frames, newest first. */
  const micHistory = useRef<number[]>([]);
  const dictate = useDictation({
    port: dictation, draft, onDraftChange,
    caret: () => { const at = input.current?.selection()?.end ?? draft.length; return chipAround(chips, at)?.end ?? at; },
    select: (at) => { pendingSel.current = { start: at, end: at }; },
    level: (rms) => {
      const meter = micMeter.current;
      if (!meter) return;
      const history = micHistory.current;
      history.unshift(nextMicLevel(history[0] ?? 0, rms));
      history.length = Math.min(history.length, MIC_HISTORY);
      // Under Reduce motion every bar shows the level now, so nothing runs across them.
      const still = prefersReducedMotion();
      MIC_BARS.forEach((bar, i) => {
        (meter.children[i] as HTMLElement).style.setProperty("--mic-level", ((still ? history[0]! : history[bar.lag] ?? 0) * bar.gain).toFixed(3));
      });
    },
  });
  useEffect(() => {
    if (dictate.live) return;
    micHistory.current = [];
    MIC_BARS.forEach((_, i) => (micMeter.current?.children[i] as HTMLElement | undefined)?.style.removeProperty("--mic-level"));
  }, [dictate.live]);
  /* While dictating, the words heard so far sit at the caret in the box, drawn as not yet typed, and
     the draft itself is untouched until they land. Each word is a piece of its own, so a new one eases
     in and a final one takes the typed ink; once they land, the ones that were not final yet settle. */
  const dictating = dictate.live ? placeDictation(draft, dictate.live.at, dictate.live.words) : null;
  /** The hint replaces the placeholder, so it lives and dies with the placeholder: an empty draft
   *  only, and not while dictating, when the box shows the words heard rather than the draft, which
   *  stays empty until they land. A single narrowed const rather than a boolean, so the ⇥ handler and
   *  the markup below both get the string itself out of the one check. */
  const hint = promptHint && draft === "" && !dictate.live && goalMode !== "armed" ? promptHint : null;
  const dictatedAt = dictate.live ? Math.min(dictate.live.at, draft.length) : 0;
  type Painted = Segment & { heard?: { settled: number }; settling?: true };
  const landed = dictate.landed?.draft === draft ? dictate.landed : null;
  const painted: readonly Painted[] = dictating && dictate.live && dictating.text !== draft
    ? spliceRun<Painted>(segments, dictatedAt, { text: dictating.text.slice(dictatedAt, dictating.text.length - (draft.length - dictatedAt)), kind: null, heard: { settled: dictating.start - dictatedAt + dictate.live.settled } })
    : landed ? paintRange<Painted>(segments, landed.start + landed.from, landed.end, { settling: true })
    : segments;
  /* A command opening the draft wears its mark in the first line's indent (`data-opens-command`). */
  const lead = painted[0];
  const opensCommand = lead?.kind === "slash" && !!slashCommands.find((c) => c.id === lead.text.slice(1).toLowerCase())?.icon;
  /* The caret rides the end of the words being heard, where it will be once they land, so landing
     moves nothing. */
  const heardEnd = dictating?.end ?? null;
  const heardText = dictating?.text;
  useLayoutEffect(() => {
    if (heardEnd === null) return;
    input.current?.select(heardEnd, heardEnd);
    setCaret(heardEnd);
    setSelEnd(heardEnd);
  }, [heardEnd, heardText]);
  const paintedStarts = painted === segments ? segStarts : painted.map((_, i) => painted.slice(0, i).reduce((n, r) => n + r.text.length, 0));
  const mentionToken = useMemo(
    () => (mentionSkills.length > 0 || mentions ? mentionQueryAt(draft, Math.min(caret, draft.length)) : null),
    [mentionSkills.length, mentions, draft, caret],
  );
  // The two kinds that are asked over the wire — the checkout's files, the Library — for the query
  // being typed; everything else is ranked here, from what the pane already holds.
  const answers = useMentionAnswers(mentions, mentionToken ? mentionToken.query : null);
  const mentionMatches = useMemo((): MentionRow[] => {
    if (!mentionToken) return [];
    const options = mentionOptions({ mac: macSkill, skills: mentionSkills, files: answers.files, cwd: mentions?.cwd ?? session.cwd,
      library: answers.library, apps: mentions?.apps ?? [], teammates: mentions?.teammates ?? [], agents: mentions?.agents ?? [], tabs: answers.tabs });
    return mentionRows(options, mentionToken.query, { accessibility: mentions?.accessibility ?? null });
  }, [mentionToken, macSkill, mentionSkills, answers, mentions, session.cwd]);
  /* The icons the list and the draft's chips are about to draw, fetched once each. Keyed on the
     paths' string so a re-render with the same rows asks for nothing. */
  const iconPaths = useMemo(() => [...new Set([
    ...mentionMatches.flatMap((r) => (r.kind === "app" ? [r.app.path] : [])),
    ...refs.flatMap((r) => (r.kind === "app" ? [r.path] : [])),
  ])].join("\n"), [mentionMatches, refs]);
  const ensureIcons = mentions?.ensureIcons;
  useEffect(() => { if (iconPaths) ensureIcons?.(iconPaths.split("\n")); }, [iconPaths, ensureIcons]);
  const mentionOpen = mentionToken !== null && mentionMatches.length > 0 && mentionDismissed !== mentionToken.start;
  // Leaving the token (or deleting it) clears the dismissal, so a fresh `@` in the same spot reopens.
  useEffect(() => { if (mentionToken === null && mentionDismissed !== null) setMentionDismissed(null); }, [mentionToken, mentionDismissed]);
  useLayoutEffect(() => {
    if (shownBox.current === formatAsYouType) return;
    shownBox.current = formatAsYouType;
    const field = input.current;
    if (!field) return;
    if (boxFocused.current) field.focus();
    field.select(caret, selEnd);
  }, [formatAsYouType]);
  useLayoutEffect(() => {
    if (pendingSel.current === null) return;
    const sel = pendingSel.current; pendingSel.current = null;
    const field = input.current;
    if (field) { field.focus(); field.select(sel.start, sel.end); }
    setCaret(sel.start);
    setSelEnd(sel.end);
  }, [draft]);
  /* A passage quoted out of the transcript.
     The counter is what makes one arrival one insertion, and `applied` is what keeps it that way:
     this effect writes the draft, which is one of its own dependencies, so it runs a second time
     immediately — and the guard is what turns that second run into a no-op rather than a doubled
     quote. Depending on the values honestly (rather than on the counter alone, with the rest read
     out of refs written during render) is what makes the insertion see the CURRENT draft. */
  const applied = useRef(0);
  useEffect(() => {
    if (!quote || quote.n === applied.current) return;
    applied.current = quote.n;
    const edit = appendQuote(draft, quote.text);
    onDraftChange(edit.text);
    pendingSel.current = { start: edit.start, end: edit.end };
  }, [quote, draft, onDraftChange]);
  const filled = useRef(viewFill);
  useEffect(() => {
    if (viewFill === filled.current) return;
    filled.current = viewFill;
    const field = input.current;
    if (field) { field.focus(); field.select(draft.length, draft.length); }
    setCaret(draft.length);
    setSelEnd(draft.length);
  }, [viewFill, draft]);
  /** Insert the picked row's token over the WHOLE token typed (start..end, not start..caret — `@ma|c`
   *  must not leave a stray `c`): `@id ` for a skill and for @Mac, `@[label] ` for a file, a Library
   *  item or an app, whose entry the store keeps beside the text. The trailing space is the canonical
   *  delimiter the send-time scan expects. */
  const pickMention = (row: MentionRow) => {
    if (!mentionToken) return;
    // A pane is a card beside the draft, not a token in it: the `@` and what was typed after it go.
    if (row.kind === "tab" || row.kind === "tabs") {
      mentions?.addTabs?.(row.kind === "tab" ? [row.tab] : row.tabs);
      onDraftChange(draft.slice(0, mentionToken.start) + draft.slice(mentionToken.end).replace(/^ /, ""));
      pendingSel.current = { start: mentionToken.start, end: mentionToken.start };
      setMentionActive(0);
      return;
    }
    let token: string;
    if (row.kind === "skill") token = `@${row.skill.id}`;
    else if (row.kind === "mac") token = `@${MAC_SKILL_ID}`;
    else {
      const ref = refFor(row);
      if (!ref || !mentions) return;
      token = elementChipToken(mentions.addRef(ref, labelCandidatesFor(row)));
    }
    input.current?.insert(`${token} `, mentionToken);
    setMentionActive(0);
  };
  /** A sub-agent's name put at the front of the draft, from its chip's menu: the `@` list's pick,
   *  for the person who reached for the agent rather than the keyboard. */
  const addressAgent = (agent: { id: string; title: string }) => {
    if (!mentions) return;
    input.current?.insert(`${elementChipToken(mentions.addRef({ kind: "agent", sessionId: agent.id }, [agent.title]))} `, { start: 0, end: 0 });
  };
  const mentionCur = Math.min(mentionActive, mentionMatches.length - 1);

  // ── `/` commands ───────────────────────────────────────────────────────
  // Same shape as the mention picker above, and deliberately so: to the person typing, `@` and `/`
  // are one gesture with two sigils. What differs is what a pick DOES — a mention becomes part of
  // the message, a command runs and the draft is cleared of it.
  /** The chosen row, by its DOM id rather than its index, so a row that comes or goes above it (Compact
   *  session, as a turn ends) does not move the choice onto another row under the pointer. */
  const [slashActive, setSlashActive] = useState("");
  /** The token Escape dismissed, by where it starts: a draft can hold several, and dismissing one
   *  must not keep the next one shut. */
  const [slashDismissedAt, setSlashDismissedAt] = useState<number | null>(null);
  /* The list lights a row by itself only when something matched by NAME — a command, or a skill's
     name (`slashLitRow`). Otherwise (`/compact`, a command the agent itself takes, matching only a
     skill's description) it opens unlit, and Enter and Tab keep their ordinary meaning until an arrow
     or the pointer chooses a row. Reset by every edit. */
  const [slashChosen, setSlashChosen] = useState(false);
  /** Which level of the `/` list is showing: the bare menu, every skill, every command, or one
   *  setting's choices (slash-menu.ts). Back to the menu whenever the token goes. */
  const [slashView, setSlashView] = useState<SlashView>("root");
  const slashToken = useMemo(
    () => (slashCommands.length > 0 || allSkills.length > 0 ? slashQueryAt(draft, Math.min(caret, draft.length)) : null),
    [slashCommands.length, allSkills.length, draft, caret],
  );
  /* Every skill this space can see, on or off, for an agent Realm can hand skills to — `allSkills` is
     empty for any other, which leaves the skills out. Folded once per library; a keystroke only ranks. */
  const slashSkillIndex = useMemo(() => indexSlashSkills(allSkills), [allSkills]);
  /* A `/` past the draft's start offers only skills (`buildSlashMenu`'s `skillsOnly`). */
  const slashMid = (slashToken?.start ?? 0) > 0;
  // Leaving the token, or moving to another one, clears the dismissal and the level, so a fresh `/`
  // reopens on the menu.
  const slashStart = slashToken?.start ?? null;
  useEffect(() => {
    setSlashDismissedAt((at) => (at === slashStart ? at : null));
    setSlashView("root");
  }, [slashStart]);
  const hoverSlash = (i: number) => { setSlashChosen(true); setSlashActive(slashMenu.rows[i]?.dom ?? ""); };
  /** Show another level of the list, its own lit row first. */
  const openSlashView = (view: SlashView) => { setSlashView(view); setSlashChosen(false); setSlashActive(""); };
  /** Take the `/` token out of the draft, keeping anything typed after it. */
  const clearSlashToken = () => {
    if (!slashToken) return "";
    const rest = draft.slice(slashToken.end).replace(/^\s+/, "");
    onDraftChange(rest);
    pendingSel.current = { start: 0, end: 0 };
    return rest;
  };
  /** Run a command and take its token out of the draft. The token is removed BEFORE the command
   *  runs, so one that opens a dialog does not leave `/export` sitting in the box behind it — and
   *  anything else the user had typed after the token survives, because only the token is cut. */
  const pickSlash = (c: SlashCommand) => {
    if (!slashToken) return;
    const rest = draft.slice(slashToken.end).replace(/^\s+/, "");
    setSlashActive("");
    // `/goal` alone switches the mode: the token goes, and so does the picker.
    if (c.takesArgument && !rest && c.onBare) {
      onDraftChange("");
      pendingSel.current = { start: 0, end: 0 };
      c.onBare();
      return;
    }
    /* A command that needs an argument is ARMED rather than run: the picker is open, so nothing has
       been typed after it yet, and running now would run it on nothing. The box keeps the command
       and gains a space; Enter is what finishes the gesture (see `send`). */
    if (c.takesArgument && !rest) {
      const armed = `/${c.id} `;
      onDraftChange(armed);
      pendingSel.current = { start: armed.length, end: armed.length };
      return;
    }
    onDraftChange(rest);
    pendingSel.current = { start: 0, end: 0 };
    // What followed the command goes to the command as well as back into the box: `/plan look at the
    // auth code` flips the mode and leaves the sentence ready to send.
    c.run(rest);
  };
  /** Put a skill from the `/` list in the draft as `@<id>`, the token the `@` list leaves, over the
   *  `/query` typed; anything after the token stays. A skill off in this space is switched on first,
   *  through the same call the + → Skills switch makes, because an `@` of a skill that is off reaches
   *  the agent as plain text. */
  const pickSlashSkill = (skill: Skill) => {
    if (!slashToken) return;
    setSlashActive("");
    if (!skill.enabled) onToggleSkill?.(skill.id, true);
    // Only the token is replaced, wherever it sits; the space after it is what lets a `/` typed next
    // open the list again for another skill.
    const head = draft.slice(0, slashToken.start) + `@${skill.id} `;
    // Spaces only: a newline after the token is the person's line break, not padding.
    onDraftChange(head + draft.slice(slashToken.end).replace(/^[ \t]+/, ""));
    pendingSel.current = { start: head.length, end: head.length };
  };
  /** The row at `i` chosen: a skill or a command is picked, a level opens, a setting acts. */
  const pickSlashAt = (i: number) => {
    const row = slashMenu.rows[i];
    if (!row) return;
    if (row.kind === "skill") pickSlashSkill(row.skill);
    else if (row.kind === "command") pickSlash(row.command);
    else if (row.kind === "view") openSlashView(row.view);
    else if (row.kind === "back") openSlashView("root");
    else if (row.kind === "control") {
      if (row.control.options) openSlashView(`control:${row.control.id}`);
      else { clearSlashToken(); row.control.run?.(); }
    } else { clearSlashToken(); row.option.onSelect(); }
  };

  /** The "+" menu's Skills item: prime the @-mention picker — insert `@` at the caret (led by a space
   *  when it would otherwise glue onto a word, a shape mentionQueryAt refuses as an email) and put the
   *  caret after it; the existing picker takes over. Deliberately not a second picker. */
  /** Insert `@<id>` at the caret, the same shape `pickMention` leaves behind — so a skill added from
   *  the picker and one completed by typing `@` produce byte-identical drafts. */
  const insertMention = (id: string) => {
    const pos = Math.min(caret, draft.length);
    const lead = pos > 0 && !/\s/.test(draft[pos - 1]!) ? " " : "";
    const trail = /^\s/.test(draft.slice(pos)) ? "" : " ";
    // the [draft] layout effect focuses the textarea here
    input.current?.insert(`${lead}@${id}${trail}`, { start: pos, end: pos });
  };

  // ── Under-strip (Plan 12 W1): machine label + workspace selector ───────
  const currentEnv = environments.find((e) => e.id === session.environmentId) ?? null;
  const envLabel = currentEnv ? environmentLabel(currentEnv, spaceName) : (session.cwd.replace(/\/+$/, "").split("/").pop() ?? session.cwd);
  // The chip names the space, so it wears the space's icon, as the sidebar draws it; a worktree is
  // named by its branch, and wears the branch.
  // off-ladder: Direction D fits a 9px glyph inside the workspace strip's 14px tile.
  const spaceMark = spaceIcon
    ? <SpaceTile icon={spaceIcon} color={spaceColor ?? ""} size={14} glyph={9} />
    : "folder";
  const envIcon = currentEnv?.kind === "worktree" ? "branch" : spaceMark;
  // Before the first event a pick switches the checkout outright; ChipMenu with no items degrades to a
  // caret-less label. Same guard the agent switch reads; the server enforces it regardless, so this is
  // the honest affordance, not the enforcement. A plain folder's session with
  // nowhere to move to has nothing to choose at all, and gets the label too rather than a menu whose
  // one row is the checkout it is already in.
  const choosable = environments.length > 1 || onNewWorktree !== undefined || otherSpaces.length > 0;
  // A started session moves instead (the Move sheet), and only between checkouts: another space is the
  // sidebar's to offer. While a move is waiting or under way there is nothing to pick.
  const movable = !canSwitchAgent && onMoveSession !== undefined && status !== "moving" && pendingMove === null
    && (environments.length > 1 || onNewWorktree !== undefined);
  const checkoutItems = (pick: (environmentId: string) => void, newWorktree: () => void): MenuItem[] =>
    checkoutMenuItems({ environments, currentId: session.environmentId, spaceName, spaceIcon, hasNewWorktree: onNewWorktree !== undefined, pick, newWorktree });
  // On another computer the chip picks the project there instead: the checkouts above are this Mac's.
  const hostName = hosts.find((h) => h.id === session.host)?.name ?? "that computer";
  const hostProjectItems: MenuItem[] = !canSwitchAgent || !onPickHostProject ? [] : [
    { kind: "header", label: `Project on ${hostName}${hostProjects?.length === 0 ? " · nothing there yet" : ""}` },
    ...(hostProjects ?? []).map((p): MenuItem => ({ label: p.name, detail: p.path, icon: <Icon name="folder" size={16} />,
      checked: p.id === session.hostProject?.id, onSelect: () => onPickHostProject(p) })),
    ...(onCloneRepo ? [
      ...(cloneSource ? [{ label: "Clone this space's repo", icon: <Icon name="branch" size={16} />, disabled: cloneSource.ahead > 0,
        title: `${cloneSource.repo} at ${cloneSource.branch}, into ~/realm/${cloneSource.repo.split("/").pop()}`,
        detail: cloneSource.ahead > 0 ? `Push your branch first: ${cloneSource.ahead === 1 ? "1 commit is" : `${cloneSource.ahead} commits are`} only on this Mac` : `${cloneSource.repo}, into ~/realm/${cloneSource.repo.split("/").pop()}`,
        onSelect: () => onCloneRepo(cloneSource) } as MenuItem] : []),
      { label: "Clone another repo…", detail: `Any git address ${hostName} can reach`, icon: <Icon name="fork" size={16} />, onSelect: () => onCloneRepo(null) } as MenuItem,
    ] : []),
    ...(hostProjects?.length || onCloneRepo ? [{ kind: "separator" } as MenuItem] : []),
    { label: "No project", detail: `Realm's own folder on ${hostName}`, icon: <Icon name="folder" size={16} />, checked: !session.hostProject, onSelect: () => onPickHostProject(null) },
  ];
  const envItems: MenuItem[] = movable
    ? checkoutItems((id) => { if (id !== session.environmentId) onMoveSession({ kind: "environment", environmentId: id }); }, () => onMoveSession({ kind: "worktree" }))
    : !canSwitchAgent || !choosable ? [] : [
      ...checkoutItems((id) => onSelectEnvironment?.(id), () => onNewWorktree?.()),
      ...(otherSpaces.length > 0 ? [{ kind: "separator" } as MenuItem] : []),
      ...otherSpaces.map((sp): MenuItem => ({ label: `Move to ${sp.name}`, noAgent: "move to space", onSelect: () => onMoveToSpace?.(sp.id) })),
    ];

  // Attachment-only messages (Plan 14 W5): a send needs text OR at least one attachment this agent
  // will actually receive. Attachments whose disposition is `ignored` — today only the fake agent's,
  // which reads none of them — can't carry a message by themselves, because the adapter would deliver
  // literally nothing, so they don't unlock the button and its tooltip says why. A tab's card goes as
  // text, which every agent reads, so one carries a message by itself.
  const deliverable = attachments.some((a) => attachmentDisposition(kind, a.mime) !== "ignored") || tabs.length > 0;

  /* While a turn runs the corner button is Stop, so a message typed into the box has no button of its
     own and the keyboard is its only route. The tooltip on the one button that IS there is where that
     gets said — and it says which of the two things the send will do, because the answer is a setting
     and a tooltip that guessed would be wrong for half of its readers. */
  const stopTitle = draft.trim() || deliverable
    ? midTurnMode === "steer"
      ? `Stop (interrupt). ⌘↵ sends your message instead — ${steerInterrupts(kind) ? "which also stops this turn" : `into the turn ${AGENT_META[kind].label} is running`}.`
      : "Stop (interrupt). ⌘↵ queues your message for when this turn ends."
    : "Stop (interrupt)";
  const slashCall = slashCallIn(draft, slashCommands);
  const send = (afterGroupId?: string) => {
    if (onboardingInstall) return;
    /* A draft that IS a call to an argument-taking command runs it instead of going to the agent.
       This is the other half of `pickSlash`'s arming: by the time an objective has been typed after
       `/goal`, the picker has long since stepped aside (`slashQueryAt` closes it once the caret
       leaves the token), so Enter is the only gesture left to finish the gesture with. */
    if (slashCall) {
      if (afterGroupId || !slashCall.rest) return;
      onDraftChange("");
      slashCall.command.run(slashCall.rest);
      return;
    }
    const text = draft.trim();
    // Armed Goal mode: what was typed is the objective, and starting the goal sends it.
    if (goalMode === "armed" && text && !afterGroupId) {
      onDraftChange("");
      onStartGoal?.(text);
      return;
    }
    if (!text && !deliverable) return;
    if (afterGroupId) onSend(text, afterGroupId);
    else onSend(text);
    onDraftChange("");
  };
  const canDefer = !onboardingInstall && (!!draft.trim() || deliverable) && !slashCall && goalMode !== "armed";
  const resultsRows: MenuItem[] = waitingGroups.map((group) => ({
    label: waitingGroups.length === 1 ? "When results land" : group.members.map((member) => member.title).join(", "),
    detail: waitingGroups.length === 1 ? `After ${delegationGroupSize(group.members.length)} finish` : delegationGroupSize(group.members.length),
    icon: <Icon name="clock" size={16} />,
    disabled: !canDefer,
    onSelect: () => send(group.id),
  }));
  if (resultsRows.length > 1) resultsRows.unshift({ kind: "header", label: "When results land" });

  /** Apply a list rewrite: the draft is the source of truth, so this is one `onDraftChange` plus the
   *  selection to restore once React has painted the new text (same channel a mention pick uses). */
  const applyEdit = (edit: DraftEdit) => {
    onDraftChange(edit.text);
    pendingSel.current = { start: edit.start, end: edit.end };
  };

  /**
   * A click that lands inside a chip takes the whole token instead of dropping a caret into the
   * middle of one.
   *
   * Both kinds, unlike ⌫ and ←: a click is AIMED. Nobody clicks the third character of `@mac` on the
   * way to somewhere else, whereas the caret arrives there constantly just by moving. Aiming at the
   * pill is the user saying "that thing", and from a selection everything else is already free —
   * typing replaces it, ⌫ removes it, and the selection says so on screen.
   *
   * A drag is left alone: a range the user drew by hand is more specific than anything guessable from
   * it. The caret lands at the token's start rather than its end so that selecting `@mac` does not
   * also reopen the mention picker over the token it just selected.
   */
  const onClickChip = () => {
    const sel = input.current?.selection();
    if (!sel || sel.start !== sel.end) return;
    const chip = chipAround(chips, sel.start);
    if (!chip) return;
    input.current?.select(chip.start, chip.end);
    setCaret(chip.start);
    setSelEnd(chip.end);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const sel = input.current?.selection() ?? { start: 0, end: 0 };
    if (dictate.live && e.key === "Escape") { e.preventDefault(); e.stopPropagation(); dictate.stop(); return; }
    // ⌘Z right after a clean-up takes it back to exactly what was heard; after that it is the box's own undo.
    if (e.key === "z" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && dictate.undo()) { e.preventDefault(); return; }
    // ⌘/Ctrl+Enter sends even while the picker is open — the send gesture never changes meaning.
    // Shift is deliberately excluded AND untouched: ⌘⇧↩ is dispatch (Plan 13 W2), bound at the
    // window level in the keymap (keys/) — consuming it here would turn dispatch into a plain send.
    // Option likewise: ⌥⌘↩ allows the front approval popup (`approvals.allowFront`).
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey) { e.preventDefault(); send(); return; }
    /* The rich box's formatting keys. ⌘E is find's "Use Selection" everywhere else; taken here, the
       keymap's window listener sees it handled and leaves it. */
    const format = input.current?.run ? formatCommandFor(e) : null;
    if (format) { e.preventDefault(); input.current!.run!(format); return; }
    /* In a code block Enter is a new line whatever sends, and the list keys stay out: a `- ` there is
       code. After a fence that opens a block, Enter opens it. The box makes the line itself. */
    const inCode = input.current?.inCodeBlock?.() ?? false;
    const entersLine = input.current?.entersLine?.() ?? false;
    // ⌫ behind and ⌦ in front of an element chip take the whole token (see `deleteChipAt` for why
    // only that kind). A collapsed selection and no modifiers: ⌥⌫ and a live selection are the user
    // already being specific, and guessing wider destroys text they can no longer see.
    /* The rich box's chips are atoms: it takes them whole itself, as one step ⌘Z gives back. */
    const atoms = !!input.current?.run;
    if (!atoms && (e.key === "Backspace" || e.key === "Delete") && !e.metaKey && !e.ctrlKey && !e.altKey && sel.start === sel.end) {
      const edit = deleteChipAt(chips, draft, sel.start, e.key === "Backspace" ? -1 : 1);
      if (edit) { e.preventDefault(); applyEdit(edit); return; }
    }
    // ←/→ cross an element chip in one press. Bare arrows only: ⌥← and ⌘← already have widths of their
    // own, and ⇧← is the user drawing a range by hand, which is precisely when a 19-character jump is
    // the wrong help. A live selection collapses to its edge first, the way it does everywhere else.
    if (!atoms && (e.key === "ArrowLeft" || e.key === "ArrowRight") && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey
      && sel.start === sel.end) {
      const to = stepOverChip(chips, sel.start, e.key === "ArrowRight" ? 1 : -1);
      if (to !== null) { e.preventDefault(); input.current?.select(to, to); setCaret(to); setSelEnd(to); return; }
    }
    // ⌘⇧8 bulleted / ⌘⇧7 numbered — the shortcuts these have everywhere else. Keyed off `code`, not
    // `key`: with Shift down the digit row reports "*" and "&", and those differ by layout.
    if ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.code === "Digit8" || e.code === "Digit7")) {
      e.preventDefault();
      applyEdit(toggleList(draft, sel.start, sel.end, e.code === "Digit7"));
      return;
    }
    // In a code block Enter is a line, even with the `@` or `/` list open over it.
    if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && entersLine) return;
    // Ahead of the mention branch, and they can never both be open: each token needs its sigil at the
    // start of a word, and the caret is inside one word at a time.
    if (slashOpen) {
      if (e.key === "ArrowDown") { e.preventDefault(); hoverSlash(Math.min(slashCount - 1, slashCur + 1)); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); hoverSlash(Math.max(0, slashCur - 1)); return; }
      // → opens the lit row's level, as it opens a submenu; ← steps back out while nothing is typed
      // in it. Anywhere else the arrows move the caret as they always do.
      const atEnd = sel.start === sel.end && sel.end === slashToken?.end;
      if (e.key === "ArrowRight" && atEnd && slashRowOpens(slashMenu.rows[slashCur])) { e.preventDefault(); pickSlashAt(slashCur); return; }
      if (e.key === "ArrowLeft" && slashView !== "root" && !slashToken?.query) { e.preventDefault(); openSlashView("root"); return; }
      // Unlit, Enter and Tab fall through to their ordinary meaning (send, and the rest).
      if ((e.key === "Enter" || e.key === "Tab") && slashCur >= 0) { e.preventDefault(); pickSlashAt(slashCur); return; }
      // Escape reaches us through the popover hook's own window listener → onClose → dismissal.
    }
    if (mentionOpen) {
      if (e.key === "ArrowDown") { e.preventDefault(); setMentionActive(Math.min(mentionMatches.length - 1, mentionCur + 1)); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); setMentionActive(Math.max(0, mentionCur - 1)); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pickMention(mentionMatches[mentionCur]!); return; }
      // Escape reaches us through the popover hook's own window listener → onClose → dismissal.
    }
    // ⇥ takes the suggested prompt — the sentence the user is reading in the empty box. Gated on an
    // EMPTY draft, which is exactly when the hint is on screen: once there is text, Tab goes back to
    // meaning list-indent (below) or focus-move, and neither is worth a hidden second meaning. Shift
    // is excluded so ⇧⇥ still walks focus backwards out of the textarea.
    if (e.key === "Tab" && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && hint) {
      e.preventDefault();
      onDraftChange(hint);
      // Caret at the end, through the same channel a mention pick uses — the prompt is a starting
      // point to edit, so it must land ready to type after, not with the caret parked at 0.
      pendingSel.current = { start: hint.length, end: hint.length };
      return;
    }
    // Tab shifts a list item a level — but ONLY inside one. `indentList` returns null on a plain
    // draft, which leaves Tab as Tab: stealing it unconditionally would trap keyboard users in the
    // textarea. The picker above already claimed Tab when it is open.
    if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey && !inCode) {
      const edit = indentList(draft, sel.start, sel.end, e.shiftKey ? -1 : 1);
      if (edit) { e.preventDefault(); applyEdit(edit); return; }
    }
    // A newline landing in a list carries the list on. This is exactly the Enter that would INSERT
    // one — Shift+Enter in either mode, plus plain Enter under "cmdEnter" — so list continuation can
    // never eat a send. A non-empty selection falls through: Enter there means "replace this".
    if (e.key === "Enter" && !e.metaKey && !e.ctrlKey && (e.shiftKey || submitKey === "cmdEnter")) {
      const edit = sel.start === sel.end ? continueList(draft, sel.start) : null;
      if (edit) { e.preventDefault(); applyEdit(edit); return; }
    }
    // Plain Enter (Settings ▸ General, default "enter"): the picker above already claimed Enter when
    // open, so this never fights mention-picking. Shift+Enter stays a newline in both modes.
    if (submitKey === "enter" && e.key === "Enter" && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); send(); }
  };

  // Only the modes this agent can actually be put INTO. Build and Goal are always offered — Build is
  // the absence of the others and Realm runs Goal itself — and a menu row for a mode nothing would
  // enforce is the lie the per-kind tables exist to prevent. Each read-only row is titled with what
  // that mode means for THIS agent, which is exactly what the user needs before choosing it.
  const modeTitleFor = (m: SessionMode) => m === "build" ? MODE_DETAIL.build : m === "goal" ? GOAL_MODE_TITLE : modeMeaning(m, kind, m === "ask" ? acpAsk : acpPlan);
  const offeredModes = SESSION_MODES.filter((m) => (m.id === "plan" ? canPlan : m.id === "ask" ? canAsk : true));
  /* While an ACP agent has not named its modes yet the section is one static row that says so:
     offering Plan before the agent has answered would be a guess, and so would offering Goal on a
     session whose agent may not be able to start. */
  const modeRows: MenuItem[] = acpModesPending
    ? [{ label: MODE_LABEL[mode], icon: <ModeMark mode={mode} />, checked: true, disabled: true, onSelect: () => {},
        detail: "Waiting for the agent's modes", title: "Waiting for the agent's modes" }]
    : offeredModes.map((m) => ({ label: m.label, icon: <ModeMark mode={m.id} />, detail: MODE_DETAIL[m.id], noAgent: "session mode",
        title: modeTitleFor(m.id), checked: m.id === mode, onSelect: () => onMode(m.id) }));

  const handsOver = !canSwitchAgent && !!onSwitchAgent;
  // Built HERE rather than inside ModelPicker so the chip, the list, the effort levels and the
  // fast-mode answer all read the same rows: two independent `modelRows` calls could disagree about
  // which harness a model resolved to.
  const ran = sessionInit?.model ?? defaultModel;
  const rows = useMemo(
    () => modelRows({ kind, model: session.model, agentProbe, canSwitchAgent, handoff: handsOver, favorites: modelFavorites, ran }),
    [kind, session.model, agentProbe, canSwitchAgent, handsOver, modelFavorites, ran]);
  /* The active model's context window, joined through the SAME canonical key the picker's rows use —
     the session stores a per-harness wire id (`gpt-5.3-codex[reasoning=medium]`), which no catalog is
     keyed by, so the selected ROW is the only thing that can bridge the two. Null whenever the
     catalog has no entry for the model, which is ordinary rather than exceptional: every adapter
     "Default" row and a good many real models have none, and the ring is simply not drawn there. */
  const contextWindow = useMemo(() => {
    const selected = rows.find((r) => r.selected);
    return (selected && modelInfo[selected.key]?.context) ?? null;
  }, [rows, modelInfo]);

  // Effort's one home is the model picker's foot, and only where the harness receives a level: the
  // levels this model takes, as its own harness names them, and its default. A level the session set
  // under another model is not one this model takes, and the track shows what runs instead.
  const levels = effortOptions({ kind, model: session.model, agentProbe, info: modelInfo[rows.find((r) => r.selected)?.key ?? ""],
    remembered: effortSupport, init: sessionInit });
  const effort: EffortControl | undefined = levels.levels.length === 0 ? undefined
    : { ...levels, value: effortInForce(kind, session.effort, sessionInit), onChange: (id) => onOptions({ effort: id }) };
  /* The switch and the truth, kept apart. `on` is what the session asked for and lives in its row;
     `state`/`reason` are what the last finished turn reported and live on the usage sample — see the
     `usage` event's own note for why those can differ, routinely. `availability` is what can be
     said before either: absent only where Realm has no way to ask this harness at all. */
  const fastAvailability = fastModeAvailability({ kind, model: session.model, init: sessionInit, agentProbe, remembered: fastSupport, rows });
  const fast: FastMode | undefined = fastAvailability.state === "none" ? undefined
    : { on: session.fastMode, state: usage.fastMode ?? null, reason: usage.fastModeReason ?? null,
        requested: usage.fastModeRequested ?? null, onChange: (on) => onOptions({ fastMode: on }), availability: fastAvailability,
        tip: fastModeTip(kind, session.model, agentProbe) };

  /* One builder, two targets. In Build the picker writes the LIVE permission; in Plan or Ask it
     writes the park — the value returning to Build will restore — because that is the only real,
     settable thing behind the label there. The bypass confirm is on both paths deliberately: a
     "Full access" chosen in Plan is still a full-access session the moment the plan is approved, and
     a gate you can walk around by being in the right mode is not a gate. No agent may pick a rung
     either: on a teammate's chat the mode is the teammate's, and its tasks follow it. */
  const buildPermissionItems = (current: string, apply: (id: string) => void) =>
    PERMISSION_MODES.map((m) => ({
      label: m.label, checked: current === m.id, icon: <Icon name={permissionIcon(m.id)} size={14} />, noAgent: "permission mode",
      onSelect: () => {
        if (m.id === "bypassPermissions" && current !== "bypassPermissions") { setConfirmBypass(true); return; }
        setConfirmBypass(false);
        apply(m.id);
      },
    }));
  const permission = inReadOnly ? planReturn ?? "default" : session.permissionMode;
  const permissionItems = buildPermissionItems(permission, (id) => {
    if (inReadOnly) onParkPermission?.(id);
    else onOptions({ permissionMode: id });
  });

  /* The `/` list's settings: the prompter's own controls in another place, each with its value in
     force at the row's end (slash-menu.ts). Model opens the model picker on its chip, because that is
     a panel with a search, an effort track and a switch, not a list. Permission and workspace open
     their chip's own menu rows in place, so a pick there is the chip's pick. Compact is Claude Code's
     own `/compact` (SessionPane), offered while nothing runs and nothing else would go with it. Claude Desktop's Remote Control and Plugins rows have
     no counterpart here and are left out. */
  const openModelPicker = useRef<(() => void) | null>(null);
  const envOptions = envItems.flatMap((item, i) => "onSelect" in item && typeof item.label === "string"
    ? [{ key: `env-${i}`, label: item.label, checked: item.checked, noAgent: item.noAgent, onSelect: item.onSelect }] : []);
  const slashControls: SlashControl[] = compact || onboardingReady ? [] : [
    ...(!bare ? [{ id: "model", label: "Model", value: chipLabel(kind, session.model, rows, agentProbe, ran), icon: "cpu", opens: true,
      run: () => openModelPicker.current?.() } satisfies SlashControl] : []),
    ...(canSetPermissionMode ? [{ id: "permission", label: "Permission mode", value: permissionLabel(permission), icon: permissionIcon(permission), noAgent: "permission mode",
      options: PERMISSION_MODES.map((m, i) => ({ key: m.id, label: m.label, checked: permission === m.id, icon: permissionIcon(m.id), noAgent: "permission mode",
        onSelect: (permissionItems[i] as { onSelect: () => void }).onSelect })) } satisfies SlashControl] : []),
    ...(envOptions.length > 0 ? [{ id: "workspace", label: "Workspace", value: envLabel, icon: currentEnv?.kind === "worktree" ? "branch" : "folder",
      options: envOptions } satisfies SlashControl] : []),
    ...(onCompact && !running && attachments.length === 0 && tabs.length === 0
      ? [{ id: "compact", label: "Compact session", icon: "archive", title: "Summarise the conversation so far to free up context",
          run: onCompact } satisfies SlashControl] : []),
  ];
  const slashMenu = buildSlashMenu({
    view: slashView, query: slashToken?.query ?? "", index: slashSkillIndex, recentIds: recentSkills,
    commands: slashCommands, controls: slashControls, skillsOnly: slashMid,
  });
  const slashCount = slashMenu.rows.length;
  const slashOpen = slashToken !== null && slashCount > 0 && slashDismissedAt !== slashToken.start;
  const slashChosenAt = slashChosen ? slashMenu.rows.findIndex((r) => r.dom === slashActive) : -1;
  const slashCur = slashChosenAt >= 0 ? slashChosenAt : slashToken ? slashMenu.lit : -1;
  /* A picker the card opens grows up through the hero greeting, which sits 20px over the card: the
     list is up to 280px tall and the line is the one thing on the screen that is not the next
     action, so the line steps aside while one is up (`.hero-greeting[data-yield]`). Only while it is
     ABOVE the card: in a short pane the list flips below it and the line is in nobody's way. The
     model picker reports its own side, open or not. */
  const greetingYields = (pickerAbove && (slashOpen || mentionOpen || skillPickerOpen || subAgentOpen)) || modelPickerAbove;

  const lifted = !compact && !onboardingReady;
  const queueRun = { model: session.model, effort: session.effort, fastMode: session.fastMode, turn: queueTurn, modelName: (m: string | null) => sessionModelLabel(kind, m, agentProbe) };
  const queue = (
    <ComposerQueue kind={kind} queued={queued} running={running} submitKey={submitKey} actions={queueActions ?? NO_QUEUE_ACTIONS} pendingMove={pendingMove}
      run={queueRun} />
  );
  const stack = usePrompterStack({
    enabled: !compact,
    sessionId: session.id,
    queued,
    running,
    groups: agentsBeside ? NO_GROUPS : waitingGroups,
    subagents: waitSubagents,
    onOpenSubagent,
    queue: <ComposerQueue kind={kind} queued={queued} running={running} submitKey={submitKey} actions={queueActions ?? NO_QUEUE_ACTIONS}
      run={queueRun} variant="stack" />,
  });

  const dockRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const dock = dockRef.current;
    const pane = firstSessionScroll.current?.parentElement;
    if (!lifted || !dock || !pane?.classList.contains("session-pane") || typeof ResizeObserver === "undefined") return;
    /* The card is watched as well as the dock: it can shrink by exactly what the tray grows, leaving
       the dock's height alone. The column is measured rather than restated in CSS because its width
       depends on the scroller's gutters, which the stylesheet cannot read.
       Each value is written on its one reader, not on the pane: written there it was inherited by every
       row, and each change of the dock's height restyled the whole transcript. The heights go on the
       wrap, whose rule turns them into its margin and `--transcript-tuck` (registered, not inherited,
       in prompter.css), and the width on the dock. */
    const card = dock.querySelector<HTMLElement>(":scope > .composer");
    let wrap: HTMLElement | null = null;
    let column: Element | null = null;
    const clear = (el: HTMLElement | null) => { el?.style.removeProperty("--composer-dock-height"); el?.style.removeProperty("--composer-stack-height"); };
    const observer = new ResizeObserver(() => reserveTranscriptSpace());
    const reserveTranscriptSpace = () => {
      const nextWrap = pane.querySelector<HTMLElement>(":scope > .transcript-wrap");
      if (nextWrap !== wrap) { clear(wrap); wrap = nextWrap; }
      const scroller = wrap?.querySelector(":scope > .transcript") ?? null;
      if (wrap) {
        const dockHeight = `${dock.offsetHeight}px`;
        const stackHeight = `${card?.offsetTop ?? 0}px`;
        if (wrap.style.getPropertyValue("--composer-dock-height") !== dockHeight
          || wrap.style.getPropertyValue("--composer-stack-height") !== stackHeight) {
          wrap.style.setProperty("--composer-dock-height", dockHeight);
          wrap.style.setProperty("--composer-stack-height", stackHeight);
          // The scroller's own resize observation can arrive on a later frame. Let it follow this
          // inset before paint so the transcript and the moving tray stay together.
          scroller?.dispatchEvent(new Event("transcript-inset-change"));
        }
      }
      const col = scroller?.querySelector(":scope > .transcript-col") ?? null;
      if (col !== column) {
        if (column) observer.unobserve(column);
        if (col) observer.observe(col);
        column = col;
      }
      const width = col?.getBoundingClientRect().width ?? 0;
      if (width > 0) dock.style.setProperty("--transcript-col-w", `${width}px`);
      else dock.style.removeProperty("--transcript-col-w");
    };
    reserveTranscriptSpace();
    observer.observe(dock);
    if (card) observer.observe(card);
    return () => {
      observer.disconnect();
      clear(wrap);
      dock.style.removeProperty("--transcript-col-w");
    };
  }, [lifted]);

  /** How a painted run looks: its class and attributes, and a chip's mark. One answer for the mirror
   *  under the textarea and for the rich box's paint. */
  const lookOf = (s: Painted, at: number) => {
    const link = s.kind === "element" ? linkOf(s.text) : null;
    /* Every chip wears an icon over the sigil that opens its token — a skill mention's
       `@`, a picked element's `@[`, a link's `@[` with the app's own mark — and the
       delimiters go transparent. The token keeps every character, so the mirror stays the
       width of the textarea's text under it (the rule draft-format.ts states), and the
       eye sees an icon and a name. A run may not carry padding, but `@[` and `]` are glyph
       widths of their own, and the mark hangs in the first of them. A command's `/` is too
       narrow to hold one, so its mark (the command's own, as the `/` list draws it) sits in
       an indent both layers give the first line: a command only ever opens the draft. */
    /* A named file wears its type, an app its own icon (the pointer of computer use until the
       icon has arrived), and @mac the Apple mark — the special row, special in the text too. */
    const ref = s.kind === "element" && !link ? refOf(s.text) : null;
    const appIcon = ref?.kind === "app" ? mentions?.appIcons[ref.path] : null;
    const icon = link ? LINK_SERVICE_META[link.service].icon
      : ref ? (ref.kind === "app" ? "pointer" : ref.kind === "role" ? "team" : ref.kind === "agent" ? "bot" : fileMark(ref.path))
      : s.kind === "element" ? "target"
      : s.kind === "mention" || s.kind === "mention-stale" ? (s.text === `@${MAC_SKILL_ID}` ? "apple" : "sparkles")
      : s.kind === "slash" ? slashCommands.find((c) => c.id === s.text.slice(1).toLowerCase())?.icon ?? null : null;
    const bracketed = s.kind === "element"; // `@[…]`, where a mention is a bare `@`
    const open = bracketed ? 2 : 1;
    const chip = isChipKind(s.kind);
    const attrs: Record<string, string | undefined> = {
      class: `ch-${s.kind}`, "data-service": link?.service, "data-ref": ref?.kind,
      "data-warn": ref?.kind === "app" && appBlocked ? "" : undefined,
      "data-chip": chip ? String(at) : undefined,
      "data-name": chip && icon ? (bracketed ? s.text.slice(open, -1) : s.text.slice(open)) : undefined,
      "data-hot": chip && at === hotChip?.start ? "" : undefined,
      "data-selected": chip && at === selectedChip?.start ? "" : undefined,
      title: link ? `${LINK_SERVICE_META[link.service].label} · ${link.url}` : undefined,
    };
    return { ref, appIcon, icon, bracketed, open, attrs };
  };
  /* The rich box draws the draft itself, so the mirror's runs reach it as paint over the same
     offsets: the ink and attributes of each run, a chip's mark, and the words being dictated. */
  const paint = useMemo((): readonly DraftPaint[] | undefined => {
    if (!formatAsYouType) return undefined;
    const out: DraftPaint[] = [];
    painted.forEach((s, i) => {
      const at = paintedStarts[i]!;
      const end = at + s.text.length;
      if (s.heard) {
        out.push({ from: at, to: end, attrs: { class: "ch-dictating" } });
        let k = at;
        for (const p of heardPieces(s.text, s.heard.settled)) {
          if (p.word) out.push({ from: k, to: k + p.text.length, attrs: p.settled ? { class: "ch-heard", "data-settled": "" } : { class: "ch-heard" } });
          k += p.text.length;
        }
        return;
      }
      if (s.settling) { out.push({ from: at, to: end, attrs: { class: "ch-settling" } }); return; }
      /* Markers, backticks and asterisks are the box's own formatting; it paints only what names
         something. */
      if (!s.kind || s.kind === "code" || s.kind === "punct" || s.kind === "marker") return;
      const { appIcon, icon, bracketed, open, attrs } = lookOf(s, at);
      const set = Object.fromEntries(Object.entries(attrs).filter((e): e is [string, string] => e[1] !== undefined));
      out.push({ from: at, to: end, attrs: set });
      if (!icon) return;
      out.push({ from: at, to: at + open, attrs: { class: "chip-sigil" } });
      if (bracketed) out.push({ from: end - 1, to: end, attrs: { class: "chip-sigil" } });
      // The anchor takes the chip's tone for its mark, not its selection: it has no width to light.
      const { "data-chip": chipAt, "data-selected": _selected, ...looks } = set;
      out.push({ at, attrs: { ...looks, "data-chip-mark": chipAt ?? String(at) }, mark: appIcon ? { src: appIcon } : { svg: icon in brandMarks ? brandMarkSvg(icon as BrandName) : iconSvg(icon, 12) } });
    });
    return out;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- lookOf reads the same values listed here
  }, [formatAsYouType, painted, paintedStarts, hotChip, selectedChip, links, refs, mentions?.appIcons, appBlocked, slashCommands]);
  /* A chip in the rich box is drawn as the sent message draws the same characters. */
  const handles = useMemo(() => teammateHandles(mentions?.teammates ?? []), [mentions?.teammates]);
  const appIcons = mentions?.appIcons;
  const chipLook = useCallback((text: string, kind: string) => chipToken(document, text, kind, {
    mentionIds: liveMentionIds, refs: refByLabel, appIcons: appIcons ?? {}, handles, links: linkByLabel, appBlocked,
    commandIcon: (id) => slashCommands.find((c) => c.id === id)?.icon ?? null,
  }), [liveMentionIds, refByLabel, appIcons, handles, linkByLabel, appBlocked, slashCommands]);
  /* The two boxes take the same props; the textarea draws the draft through its mirror, and the
     rich one draws it itself, with `paint` over it. */
  const boxProps = {
    value: draft, heard: dictating?.text ?? null, onEdit: applyEdit,
    placeholder: hint ? [""] : goalMode === "armed" ? ["Describe the goal to work toward"] : hero && placeholder === "Ask anything" ? [HERO_PLACEHOLDER, placeholder, ""] : [placeholder],
    onChange: (value: string, sel: DraftRange) => { onDraftChange(value); setCaret(sel.start); setSelEnd(sel.end); setMentionActive(0); setSlashActive(""); setSlashChosen(false); setHotChip(null); },
    onSelect: (sel: DraftRange) => { setCaret(sel.start); setSelEnd(sel.end); },
    onClick: onClickChip, onMouseMove: onHoverChip, onMouseLeave: leaveChip,
    onKeyDown, onPaste, onScroll: () => setHotChip(null),
    chipSelected: selectedChip !== null,
    "aria-describedby": hint ? hintId : undefined,
    "aria-controls": slashOpen ? "slash-list" : mentionOpen ? "mention-list" : undefined,
    "aria-activedescendant": slashOpen ? slashMenu.rows[slashCur]?.dom
      : mentionOpen ? mentionOptionId(mentionMatches[mentionCur]!.key) : undefined,
    hint: hint && (
      /* The suggested prompt, in the placeholder's own place. Not the native `placeholder`: that
         cannot carry the ⇥ cap, and a textarea placeholder wraps to a second line the one-row
         empty box has no room for — this one ellipsizes instead. The real placeholder steps
         aside while it shows, or the two would stack in the same box. */
      <div id={hintId} className="composer-hint">
        <span className="composer-hint-text">{hint}</span>
        <kbd>Tab</kbd>
        <span className="visually-hidden">Press Tab to fill in this suggested prompt.</span>
      </div>
    ),
  };
  const editor = (
    <div ref={editorRef} className="composer-editor" data-opens-command={opensCommand || undefined}
      onFocus={() => { boxFocused.current = true; }}
      onBlur={(e) => { if (e.target.isConnected && !e.currentTarget.contains(e.relatedTarget as Node | null)) boxFocused.current = false; }}>
      {formatAsYouType ? <ComposerRichInput ref={input as RefObject<ComposerRichHandle>} paint={paint} chipsIn={chipsIn} chipLook={chipLook}
        hotChip={hotChip?.start ?? null} {...boxProps}>{null}</ComposerRichInput> : (
      <ComposerTextarea ref={input} {...boxProps}>
        {painted.map((s, i) => {
          if (s.heard) {
            return (
              <span key={i} className="ch-dictating">
                {heardPieces(s.text, s.heard.settled).map((p, k) => (p.word
                  ? <span key={k} className="ch-heard" data-settled={p.settled || undefined}>{p.text}</span>
                  : p.text))}
              </span>
            );
          }
          if (s.settling) return <span key={i} className="ch-settling">{s.text}</span>;
          if (!s.kind) return s.text;
          const { ref, appIcon, icon, bracketed, open, attrs } = lookOf(s, paintedStarts[i]!);
          return (
            <span key={i} className={attrs.class} data-service={attrs["data-service"]} data-ref={ref?.kind}
              data-warn={attrs["data-warn"]} data-chip={attrs["data-chip"]} data-name={attrs["data-name"]}
              data-hot={attrs["data-hot"]} data-selected={attrs["data-selected"]} title={attrs.title}>
              {icon
                /* The sigil and the name's first glyph are held on one line (`.chip-lead`): the
                   mark is an out-of-flow box, and the line breaker may break after one where the
                   textarea, reading one word, never would. */
                ? <><span className="chip-lead"><span className="chip-sigil">{s.text.slice(0, open)}{appIcon
                    ? <img src={appIcon} alt="" className="chip-mark chip-app" draggable={false} />
                    : <Icon name={icon} size={12} className="chip-mark" />}</span>{s.text.slice(open, open + 1)}</span>{bracketed ? s.text.slice(open + 1, -1) : s.text.slice(open + 1)}{bracketed && <span className="chip-sigil">]</span>}</>
                : s.text}
            </span>
          );
        })}
        {/* A draft ending in a newline: the block would drop that last empty line, and the mirror
            would sit one line short of the textarea from there down. */}
        {draft.endsWith("\n") && "\n"}
      </ComposerTextarea>
      )}
      {/* The hovered chip's × — its mark, turned into a button for as long as the pointer is on
          the chip. Out of the tab order: it exists only under a pointer, and the keyboard already
          has the chip whole (a click or an arrow selects it, ⌫ takes an element chip in one). */}
      {hotChip?.remove && (
        <button type="button" className="chip-remove" data-kind={hotChip.kind} tabIndex={-1} aria-label={`Remove ${hotChip.name}`} title="Remove"
          style={{ left: hotChip.remove.left, top: hotChip.remove.top }}
          onMouseDown={(e) => e.preventDefault() /* the textarea keeps its focus and its caret */}
          onMouseLeave={leaveChip}
          onClick={() => { const edit = removeChip(chips, draft, hotChip.start); setHotChip(null); if (edit) applyEdit(edit); }}>
          <Icon name="close" size={12} />
        </button>
      )}
    </div>
  );
  const plusMenu = (
    !bare && <PlusMenu onAttachPick={onAttachPick} onAddFolder={() => onAddFolder?.()} selectInRealm={selectInRealm}
      onSkills={() => setSkillPickerOpen(true)} canSkills={allSkills.length > 0}
      onAddSubAgent={session.dispatchedBy && CHILD_ORIGINS.has(session.dispatchedBy.kind) ? null : () => setSubAgentOpen(true)}
      connectors={connectors} onOpened={() => onConnectorsOpened?.()}
      onManageConnections={() => onManageConnections?.()}
      modeRows={modeRows} resultsRows={resultsRows} btnRef={plusRef} compact={compact}
      addIcon={!compact || onboardingReady ? <OnboardingIcon name="Add01" /> : undefined} />
  );
  const permissionChip = (
    canSetPermissionMode && !compact && (
      <ChipMenu ariaLabel="Permission mode" warning={permission === "bypassPermissions"}
        icon={onboardingReady
          ? <OnboardingIcon name="SecurityCheck" size={14} /> : permissionIcon(permission)}
        iconSize={14} caret={onboardingReady && <OnboardingIcon name="ArrowDown01" size={12} className="chip-caret" />}
        title={inReadOnly ? `${MODE_LABEL[mode]} is read-only — this is what returning to Build will restore`
          : `Permission mode: ${permissionLabel(permission)}`}
        label={<PermissionWords id={permission} />} items={permissionItems} />
    )
  );
  const bypassConfirm = (
    confirmBypass && (
      /* data-no-agent for PermissionCard's reason: this is the other live self-grant route.
         The card answers one request; this escalates the whole session to a mode where
         nothing is asked again. An agent that could press it would not need to answer a
         permission card, because there would not be another one. */
      <button className="chip-base composer-chip bypass-confirm" data-no-agent="permission mode confirmation"
        onClick={() => { setConfirmBypass(false); if (inReadOnly) onParkPermission?.("bypassPermissions"); else onOptions({ permissionMode: "bypassPermissions" }); }}>
        Allow everything? Confirm
      </button>
    )
  );
  const modeWord = (
    !compact && mode !== "build" && (goalMode === "held" ? (
      <span className="chip-base ghost-chip composer-mode-label" data-static="" data-mode="goal" title="Working toward a goal across turns">Goal</span>
    ) : (
      <button type="button" className="chip-base ghost-chip composer-mode-label" data-mode={mode}
        title={`${MODE_LABEL[mode]} mode. Click to go back to Build`}
        onClick={() => onMode("build")}>
        {/* "Ask mode", because the permission chip beside it says "Ask each time", and "Ask" narrow. */}
        {mode === "ask" ? "Ask mode" : MODE_LABEL[mode]}
      </button>
    ))
  );
  const speechModelNote = (
    dictate.live?.fetching && (
      <p className="composer-dictation-fetching" role="status">
        Getting this Mac's speech model…
        {dictate.live.fetching.progress !== null && <span className="composer-dictation-progress">{Math.round(dictate.live.fetching.progress * 100)}%</span>}
      </p>
    )
  );
  const modelPicker = (
    !bare && <ModelPicker kind={kind} model={session.model} agentProbe={agentProbe} ran={ran} effort={effort} rows={rows} info={modelInfo}
      onToggleFavorite={onToggleModelFavorite}
      onPick={onPickModel} fast={fast} eggs={eggs} account={account} onPlace={setModelPickerAbove} showAgentName={onboardingReady} openRef={openModelPicker}
      switchAgent={handsOver && onSwitchAgent ? { busy: status === "running" || status === "waiting_permission", onSwitch: onSwitchAgent } : undefined} />
  );
  const micButton = (
    dictation && !onboardingReady && (
      <button type="button" className="icon-btn composer-attach composer-dictate" aria-pressed={dictate.live !== null}
        aria-label={dictate.live ? "Stop dictation" : "Dictate"} title={dictate.live ? "Stop dictation (Esc)" : "Dictate"}
        onMouseDown={(e) => e.preventDefault() /* the box keeps its focus and its caret */}
        onClick={() => (dictate.live ? dictate.stop() : dictate.start())}>
        <Icon name="mic" size={16} className="dictate-mic" />
        <span ref={micMeter} className="dictate-live" aria-hidden="true">
          {MIC_BARS.map((_, i) => <span key={i} className="dictate-bar" />)}
          <span className="dictate-stop" />
        </span>
      </button>
    )
  );
  const voiceButton = voice && !onboardingReady && <VoiceButton name={voice.name} onVoice={voice.onOpen} />;
  const sendButton = (
    <button className="composer-send" data-state={running ? "stop" : "send"}
      aria-label={running ? "Stop" : "Send"}
      title={running ? stopTitle
        : !draft.trim() && attachments.length > 0 && !deliverable ? `${AGENT_META[kind].label} ignores these attachments — add a message to send`
        : "Send (⌘↵)"}
      disabled={!running && (!!onboardingInstall || (!draft.trim() && !deliverable))}
      onClick={() => (running ? onStop() : send())}>
      {!compact || onboardingReady ? <OnboardingIcon name="ArrowUp02" className="send-icon" />
        : <Icon name="arrowUp" size={16} className="send-icon" />}
      {compact || onboardingReady ? <Icon name="stop" size={14} className="stop-icon" />
        : <svg className="stop-icon" width={10} height={10} viewBox="0 0 10 10" fill="currentColor" aria-hidden="true">
          <rect width={10} height={10} rx={2} />
        </svg>}
    </button>
  );
  const machineChip = (
    hosts.length > 0 && onAddComputer && <MachineChip hosts={hosts} current={session.host} onAddComputer={onAddComputer} onPick={canSwitchAgent ? onPickHost : undefined} />
  );
  const checkoutChip = (
    session.host !== LOCAL_HOST ? (
      <ChipMenu ariaLabel="Project" icon="folder" iconSize={14} label={session.hostProject?.name ?? "No project yet"} items={hostProjectItems} className="strip-host-project"
        menuClassName="machine-menu" title={session.hostProject ? `Project on ${hostName}: ${session.hostProject.path}` : `No project on ${hostName} yet`} />
    ) : (
      <ChipMenu ariaLabel="Workspace" icon={envIcon} iconSize={14} label={envLabel} items={envItems} pending={workspacePending}
        title={`Workspace: ${envLabel}${gitInfo && currentEnv?.kind !== "worktree" ? ` on ${gitInfo.branch}` : ""}${canSwitchAgent || movable ? "" : " — a session's checkout can only change before its first message"}`} />
    )
  );
  const workspaceChips = (<>
    {checkoutChip}
    {session.host === LOCAL_HOST && gitInfo && <UnderstripPr sessionId={session.id} cwd={session.cwd} environmentId={session.environmentId} />}
  </>);
  const contextMeter = <SessionUsage usage={usage} contextWindow={contextWindow} />;
  /* One row (Settings ▸ General ▸ Prompter layout): the card is "+", the words, the mic and send,
     and everything that sets how the message runs moves to a second row in a fixed order — the model,
     the access and the mode it sets aside, the computer and its checkout — with the context meter at
     the far end, inside the card under the words. The fixed controls keep their own elements and
     handlers, so a pick there is the pick it is in Classic. */
  const oneRow = lifted && prompterLayout !== "classic";
  /* Under the card, on the pane's ground where the strip was, the row is two groups: what the send
     may do and where it runs on the left, from under the "+", and the model beside the meter on the
     right, ending under send. The checkout joins the left group only before the first message. */
  const settingsRow = oneRow && (prompterLayout === "one-row-below" ? (
    <div className="composer-understrip composer-settings" data-place="ground">
      {permissionChip}
      {bypassConfirm}
      {modeWord}
      {machineChip}
      {canSwitchAgent && <div className="composer-settings-where">{checkoutChip}</div>}
      {speechModelNote}
      <div className="understrip-end">
        {modelPicker}
        {contextMeter}
      </div>
    </div>
  ) : (
    <div className="composer-understrip composer-settings" data-place="card">
      {modelPicker}
      {permissionChip}
      {bypassConfirm}
      {modeWord}
      {machineChip}
      {/* The checkout and its pull request are the row's one run of names nobody bounds, so they
          take the slack and give it back first. */}
      <div className="composer-settings-where">{workspaceChips}</div>
      <div className="understrip-end">
        {speechModelNote}
        {contextMeter}
      </div>
    </div>
  ));

  const dock = (
    <div ref={dockRef} className="composer-dock" data-layout={lifted ? "lifted" : undefined} data-prompter={oneRow ? prompterLayout : undefined}>
      {onboardingReady && onboardingInstall && (
        <div className="hero-greeting onboarding-ready" data-yield={greetingYields || undefined}>{onboardingInstall}</div>
      )}
      {hero && !onboardingReady && (
        /* The place the line names is a link to the space's page: a real button, so the keyboard
           reaches it, drawn as a link in prose. Click the person's name instead and the line nods
           back — the one flourish left, which nothing announces, nothing reaches by keyboard, and
           nothing depends on having happened.
           The mark goes on the element and comes off when the animation ends, so there is no state,
           no timer and nothing to clean up. Taking it off and putting it straight back would replay
           nothing — the browser only sees the value it holds at the end of the frame — so the read
           of `offsetWidth` between the two forces the removal to land first. Under
           prefers-reduced-motion the global kill means no animation runs and no `animationend`
           arrives, which is the correct outcome: the greeting simply does not nod. */
        <div className="hero-greeting" data-yield={greetingYields || undefined}
          onClick={(e) => {
            if (!(e.target instanceof HTMLElement) || e.target.tagName !== "EM") return;
            const line = e.currentTarget;
            line.removeAttribute("data-nod");
            void line.offsetWidth;
            line.setAttribute("data-nod", "");
          }}
          onAnimationEnd={(e) => e.currentTarget.removeAttribute("data-nod")}>
          {/* One child, not one per run: the box is a flex container, and each run as its own
              anonymous flex item would have its leading and trailing spaces collapsed away —
              "working on in" would sit flush against the space's name. */}
          <span>
            {greeting.map((part, i) => (part.place && place
              ? <button key={i} type="button" className="hero-greeting-place" title={place.title} onClick={place.onOpen}>{part.text}</button>
              : part.em ? <em key={i}>{part.text}</em> : <Fragment key={i}>{part.text}</Fragment>))}
          </span>
        </div>
      )}
      {!compact && goal}
      {!compact && <TodoStrip todos={todos} />}
      {(showWork || showReview || stack.showPill || rowAgents.length > 0) && (
        <div className="composer-overstrip">
          {showWork && <WorkingPill since={workingSince} />}
          {showReview && <WhatChanged changes={changes} onOpen={onOpenDiff} />}
          {stack.pill}
          <ActiveAgents sessionId={session.id} agents={rowAgents} onMessage={mentions ? addressAgent : undefined} />
        </div>
      )}
      {!compact && <LimitRow limits={planLimits} />}
      {!compact && pendingMove && (
        <ComposerQueue kind={kind} queued={NO_QUEUED} running={running} submitKey={submitKey} actions={queueActions ?? NO_QUEUE_ACTIONS} pendingMove={pendingMove} />
      )}
      {stack.sheet}
      {/* The whole card is the drop target — aiming at a 44px textarea with a file in hand is a chore.
          §6 forbids animating during a drag, so the state change is a static ring, not a transition. */}
      {/* The card wears the MODE. Ask and Plan both mean "the agent will not change anything", and
          that is the single most consequential fact about the next send — worth more than a chip in
          a row of chips, which is where it used to live alone. Build is the default and stays
          neutral: a colour that is always on is a colour that says nothing. */}
      <div className="composer" data-mode={mode} data-dropping={drop.dropping || itemDrop.dropping || undefined} data-listening={dictate.live ? true : undefined} {...bothDrops}>
        {compact && <LimitRow limits={planLimits} />}
        {compact && queue}
        {/* Keyed by session: a prompter turned to another session in place starts a fresh row, so a
            square still leaving from the last session is not drawn in this one. */}
        <AttachmentRow key={session.id} kind={kind} attachments={attachments} onRemove={onRemoveAttachment} />
        <DraftTabRow tabs={tabs} onRemove={onRemoveTab ?? (() => {})} />
        <SessionRefRow refs={sessionRefs} onRemove={onRemoveSessionRef ?? (() => {})} />
        {/* A mention whose skill vanished after typing (W4): warning tone, same row language as the
            attachment fates — the last moment the degradation is actionable is before send. */}
        {staleMentions.length > 0 && (
          <p className="composer-attach-note composer-mention-note" data-disposition="ignored">
            <Icon name="alert" size={12} className="attach-note-glyph" />
            <span>{staleMentions.length === 1 ? "No longer an enabled skill — sent as plain text, without the @:" : "No longer enabled skills — sent as plain text, without the @:"}</span>
            <span className="attach-note-files">{staleMentions.map((m) => `@${m}`).join(", ")}</span>
          </p>
        )}
        {/* An app in the draft that macOS will not let Realm drive. The mention still grants computer
            use, and the agent would be refused at its first look — the one moment that is worth
            knowing before send, which is now. The chip wears the warning tone for the same reason. */}
        {appBlocked && refs.some((r) => r.kind === "app") && (
          <p className="composer-attach-note composer-mention-note" data-disposition="ignored">
            <Icon name="alert" size={12} className="attach-note-glyph" />
            {/* The apps by name, in the sentence: an app's name is a name, not an identifier to set
                in mono after a colon. */}
            <span>Computer use cannot drive {listNames(refs.flatMap((r) => (r.kind === "app" ? [r.name] : [])))} until macOS gives Realm Accessibility.</span>
            {/* The grant is one click from where it was missed: the same Allow the Settings row
                carries, which asks, opens the pane and watches for the switch. */}
            {mentions?.accessibilityAction && (
              <button type="button" className="btn-quiet composer-mention-allow" disabled={mentions.accessibilityAction.busy}
                title={mentions.accessibilityAction.title ?? undefined} onClick={mentions.accessibilityAction.run}>
                {mentions.accessibilityAction.label}
              </button>
            )}
          </p>
        )}
        {/* The mirror and the textarea are one control in two layers, so they share a positioned box.
            aria-hidden on the mirror: it is a duplicate of text the textarea already exposes. It is
            also where the app's caret reads its place (`data-caret-mirror`, caret.ts): laid out glyph
            for glyph like the textarea, a Range over the character beside the caret IS the caret. */}
        {oneRow ? (
          /* Messages' line: the words between the "+" and send, both held on the draft's last line as
             it grows upward. */
          <div className="composer-bar composer-line">
            <div className="composer-opts">{plusMenu}</div>
            {editor}
            <div className="composer-actions">
              {micButton}
              {voiceButton}
              {accessory}
              {sendButton}
            </div>
          </div>
        ) : editor}
        {dictate.note && (
          <p className="composer-attach-note composer-dictation-note" data-kind={dictate.note.kind} role="status">
            {dictate.note.kind === "cleaned" ? (
              <>
                <span>Cleaned</span>
                <span aria-hidden="true">·</span>
                <button type="button" className="btn-quiet composer-dictation-undo" title="Put back exactly what was heard (⌘Z)" onClick={() => dictate.undo()}>Undo</button>
              </>
            ) : <span>{dictate.note.text}</span>}
            <button type="button" className="composer-ref-remove composer-dictation-dismiss" aria-label="Dismiss" title="Dismiss" onClick={dictate.dismiss}>
              <Icon name="close" size={12} />
            </button>
          </p>
        )}
        {slashOpen && (
          <SlashPicker menu={slashMenu} activeIndex={slashCur} anchorRef={inputBox}
            onPick={pickSlashAt} onHover={hoverSlash} onClose={() => setSlashDismissedAt(slashToken?.start ?? null)} onPlace={setPickerAbove}
            onEscape={() => { if (slashView === "root") return false; openSlashView("root"); return true; }} />
        )}
        {mentionOpen && (
          <MentionPicker rows={mentionMatches} activeIndex={mentionCur} anchorRef={inputBox} appIcons={mentions?.appIcons ?? NO_ICONS}
            onPick={pickMention} onHover={setMentionActive}
            onClose={() => setMentionDismissed(mentionToken.start)} onPlace={setPickerAbove} />
        )}
        {subAgentOpen && <AddSubAgent session={session} anchorRef={plusRef} canWorktree={gitInfo !== null} onClose={() => setSubAgentOpen(false)} onPlace={setPickerAbove} />}
        {skillPickerOpen && (
          <SkillPicker skills={allSkills} anchorRef={plusRef}
            onToggle={(sk, enabled) => onToggleSkill?.(sk.id, enabled)}
            onMention={(sk) => insertMention(sk.id)}
            onManage={() => onManageSkills?.()}
            onPlace={setPickerAbove} onClose={() => setSkillPickerOpen(false)} />
        )}
        {drop.dropping && <div className="composer-drop-hint" aria-hidden="true">Drop to attach</div>}
        {itemDrop.dropping && <div className="composer-drop-hint" aria-hidden="true">Drop to point this message at that session</div>}
        {oneRow ? prompterLayout === "one-row" && settingsRow : (
        <div className="composer-bar">
          <div className="composer-opts">
            {/* The "+" opens the add menu now (Plan 12 W1) — its Add files… reaches the SAME picker
                through the same handler the bare attach button used to call directly. */}
            {plusMenu}
            {/* Left group order (prompter rework): "+" · permission · mode · branch. The permission
                and mode chips sit against the attach button; the git chip trails them. */}
            {/* In Plan and in Ask the permission mode is not in effect — Claude's `plan` replaces it
                outright, Realm's own gate refuses in Ask, and Codex forces read-only either way — so
                the picker writes the PARK instead of the live value: what returning to Build will
                restore. It was a dead label for exactly that reason, which was half right. Offering a
                picker whose selection changes nothing would be a lie; so would having no way to
                answer "what should happen when I approve this plan?" at the moment you are asking
                it. Same control, same list, pointed at the value that is actually settable here. */}
            {/* One chip, ungrouped. The mode moved into the "+" menu (see PlusMenu), and with it the
                reason this pair was drawn as a segmented control — a group of one is nine seam rules
                that can never fire, and it left the permission chip wearing a squared corner and a
                hairline ring that no other chip in the row has. */}
            {/* A glyph and a word, as Codex draws it: no fill and no chevron at rest, a hover fill like
                every chip on this row. Full access keeps its tone on the two of them and nowhere else
                — the red wash it used to sit on read as a second warning about one setting. */}
            {permissionChip}
            {bypassConfirm}
            {/* The mode in words, beside the permission it sets aside: plain text in the row's ink, and
                nothing at all in Build. A click on Plan, Ask or a Goal still waiting for its objective
                goes back to Build. A running goal's ways out are on its strip right above, so its
                word is only a word. */}
            {modeWord}
          </div>
          {/* The first dictation on a Mac waits for its speech model to come from Apple. */}
          {speechModelNote}
          <div className="composer-actions">
            {/* ONE chip, not two. A harness is only ever chosen FOR a model, so that choice lives on
                the model's own row in the picker, where there is one. The chip still wears the
                harness's mark, so nothing a harness chip said is lost. */}
            {modelPicker}
            {micButton}
            {voiceButton}
            {accessory}
            {/* Send↔stop morph (§6): both icons stay in the DOM; data-state cross-fades them (160ms,
                opacity + scale .25→1 + 4px blur). ⌘↵ still sends while running — only the button morphs. */}
            {/* Attachments the agent will receive can go alone (Plan 14 W5 relaxed sessions.send's
                text.min(1) for exactly this); ones it would IGNORE cannot — rather than let the
                button look broken there, it says why. */}
            {sendButton}
          </div>
        </div>
        )}
      </div>

      {!compact && hostNote}
      {oneRow ? prompterLayout === "one-row-below" && settingsRow : onboardingReady ? (
        <>
          <div className="composer-understrip" data-place={prompterLayout === "one-row-below" ? "ground" : undefined}>
            <OnboardingIcon name="Laptop" size={14} />This Mac<span>·</span><span className="onboarding-space-title">{spaceName}</span>
          </div>
          {!onboardingInstall && <FirstAsks draft={draft} onPick={(ask) => { onDraftChange(ask); input.current?.focus(); }} />}
        </>
      ) : !compact && (
      <div className="composer-understrip">
        {machineChip}
        {workspaceChips}
        <div className="understrip-end">
          {contextMeter}
        </div>
      </div>
      )}
      {hero && !onboardingReady && home}
    </div>
  );
  return (
    <div className={onboardingReady ? "composer-position onboarding-first-session" : "composer-position"} ref={firstSessionScroll}>
      {onboardingReady && <ScrollFades scroller={firstSessionScroll} />}
      {dock}
    </div>
  );
}
