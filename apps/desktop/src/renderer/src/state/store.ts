import { CONNECTORS, connectorServerName, describeLink, expandLinkChips, keepLiveLinks, linkChipLabel, type LinkChip , type StoredTheme, type InstalledFont, type CatalogFont, MAX_SESSION_REFS, type SessionRef, type DelegationOutcome, type DelegatedProgress, type DelegatedChild, type ChildrenCursor, type DelegableModel, type AddTeammate } from "@realm/contracts";
import { CARET_DEFAULT, CARET_KEY, parseCaretPrefs, type CaretPrefs, type CaretShape, type UnlockPolicy, type UnlockPolicyStatus } from "@realm/contracts";
import { SETTING_THEME_NAME, newId, mediaKindFor, type EditorTheme, type SessionImportProgress } from "@realm/contracts";
import { parsePhoneCard, type PhoneCard } from "../components/home/phone-card";
import type { BroughtOver } from "../components/first-asks";
import { prKey, prName, type PrRef } from "@realm/contracts";
import { prKeyOfItem } from "../panes/pull-request/pr-item";
import { destinationTarget } from "./page-item";
import { MAC_SKILL_ID, MAX_TAB_REFS, keepLiveRefs, mentionRefLabel, type AppViewRef, type InstalledApp, type MentionRef, type TabCard, type TabEntry, type TabRef, type UnlabelledRef } from "@realm/contracts";
import type { HostKeyCheck, SavedTurn, SessionHeld } from "@realm/contracts";
import { memoryLearningKey, memoryLearningOn } from "@realm/contracts";
import { BACKGROUND_EFFECT_SETTING, BACKGROUND_MOTION_SETTING, BACKGROUND_SETTING, effectChoice, type EffectChoice, DEFAULT_BACKGROUND, LEGACY_BACKGROUND_KEY, backgroundPref, migratedBackground } from "@realm/contracts";
import { GALLERY } from "../panes/session/backdrop-gallery";
import { attachmentDisposition } from "@realm/contracts";
import { withStreamed, type StreamedMessage } from "@realm/contracts";
import { VIEWER_SLOT, ownerOf, type Marking, type OpenViewerInput, type ViewerFile, type ViewerState } from "./viewer";
import type { PickedElement } from "@realm/contracts";
import { loadInstalledFaces, localFamilies, publishFontFaces } from "./font-sources";
import { createStore, useStore, type StoreApi } from "zustand";
import { EMPTY_TRAIL, pushStop, settleStop, stepTarget, type WindowStop, type WindowTrail } from "./window-trail";
import { parseSpaceScreens, sameScreen, screensSettingKey, type SpaceScreen, type SpaceScreens } from "./space-screens";
import { sessionWindowView, withoutPanesElsewhere, panesElsewhere } from "./session-window";
import { DRAFT_SLICES, giveSession, takeSession } from "./session-handoff";
import {
  allItems, closeItem as layoutClose, closeLeaf as layoutCloseLeaf, vacateItem, emptyLayout, moveTab as layoutMoveTab, openInSidePane as layoutOpenInSidePane, equalizeSplit as layoutEqualize, findLeaf, findLeafOfItem, findPanel, itemIdOfLeaf, openItem as layoutOpen, sideTabsOf, tabOwner, updateSizes, AgentKindSchema, LayoutSchema, modeWireValue, sessionModeOf, holdsGoalMode,
  lectureWrapUpPrompt, localDateStamp, sessionEvent,
  groupsFromLayout, SpaceGroupsSchema,
  besidePane, clampPanelShare, columnOf, emptyInView, firstPaneLeaf, normalizeView, openBesideInView, parseStoredView, primaryLeaves, pruneView, rememberSidePane, showInView, splitEmptyInView, viewFromGroups, withoutItem, type BesideEdge, type Room, type StoredView, type WindowView,
  forgetNavItems, navEntry, pushNav, reconcileNav, stepNav,
  SETTING_ACTIVE_SPACE, SETTING_SIDE_PANES_HIDDEN, viewSettingKey, SETTING_THEME, SETTING_SUBMIT_KEY, SETTING_FORMAT_AS_YOU_TYPE, AGENT_SETTINGS,
  AGENT_META, AGENT_SKILL_SUPPORT, AGENT_SUPPORTS_PERMISSION_MODES, annotationChipLabel, basenameOf, elementChipLabel, elementChipToken, formatAttachmentSize, keepLiveChips, MAX_ELEMENT_CHIPS, MAX_ATTACHMENT_BYTES, mentionIds, mimeForPath, PAGE_REF_IDS,
  AGENT_VIEWS_KEY, AGENT_VIEWS_SEND_KEY, AGENT_SIGNIN_DEFAULT, AGENT_SIGNIN_KEY, DEFAULT_NOTIFICATION_SOUND_VOLUME, DEFAULT_PERMISSION_MODE_KEY, MID_TURN_MODE_KEY, resolveMidTurnMode, type MidTurnMode, NOTIFICATIONS_DESKTOP_KEY, NOTIFICATIONS_DISABLED_KEY, NOTIFICATIONS_IMESSAGE_KEY, NOTIFICATIONS_SESSION_DONE_KEY, sessionDoneWhen, type SessionDoneWhen, NOTIFICATIONS_SLACK_WEBHOOK_KEY, NOTIFICATIONS_SOUND_KEY, NOTIFICATIONS_SOUND_VOLUME_KEY, NOTIFICATIONS_APPROVAL_POPUPS_KEY, NOTIFICATION_CATEGORIES, type AlwaysScope, PERMISSION_MODES, MODEL_FAVORITES_KEY, MODEL_DEFAULTS_KEY, MODEL_EFFORTS_KEY, MODEL_FAST_SUPPORT_KEY, readEffortSupport, readFastSupport, readModelDefaults, EDITOR_CURSOR_BLINK_KEY, TERMINALS_CURSOR_BLINK_DEFAULT, TERMINALS_CURSOR_BLINK_KEY, TERMINALS_CURSOR_STYLE_DEFAULT, TERMINALS_CURSOR_STYLE_KEY, terminalCaretShape, isTerminalColorScheme, TERMINALS_COLORS_DEFAULT, TERMINALS_COLORS_KEY, type TerminalColorScheme, TERMINALS_HISTORY_DEFAULT, TERMINALS_HISTORY_KEY, EVENT_RETENTION_DAYS_DEFAULT, EVENT_RETENTION_DAYS_KEY, parseRetentionDays, parseSpaceIcon, type ModelInfo, isReducedMotionPref, REDUCED_MOTION_DEFAULT, REDUCED_MOTION_KEY, type ReducedMotionPref, COMPUTER_PROVIDER_NAME, isTerminalDockEdge, TERMINALS_DOCK_DEFAULT, TERMINALS_DOCK_KEY, type TerminalDockEdge, isSessionView, sessionViewOverrides, SESSION_VIEW_DEFAULT, SESSION_VIEW_KEY, SESSION_VIEW_OVERRIDES_KEY, type SessionView, TERMINAL_PROMPTER_DEFAULT, TERMINAL_PROMPTER_KEY, terminalPrompterStyle, type TerminalPrompterStyle, CHAT_PICTURES_DEFAULT, CHAT_PICTURES_KEY, chatPictures, type ChatPictures, TOOL_THUMBNAILS_DEFAULT, TOOL_THUMBNAILS_KEY, toolThumbnails, POWER_PREVENT_SLEEP_DEFAULT, POWER_PREVENT_SLEEP_KEY, UPDATES_AUTO_INSTALL_DEFAULT, UPDATES_AUTO_INSTALL_KEY, autoInstallUpdates, MEETINGS_OPEN_DEFAULT, MEETINGS_OPEN_KEY, MEETING_AUTO_START_DEFAULT, MEETING_AUTO_START_KEY, type CalendarAccess, FILES_OPEN_IN_KEY, isOpenFilesIn, type OpenFilesIn, isLinksOpenIn, LINKS_OPEN_IN_DEFAULT, LINKS_OPEN_IN_KEY, type LinksOpenIn, type EditorId, type InstalledEditor,
  type DestinationPageKind, type NotificationCategory, type NavEntry, type PaneHistory, type DocumentEntry, type DocumentKind, type DocumentWorkspace,
  parseScriptCommandId, DEFAULT_KEYBINDINGS,
  type MoveOptions, type MoveTarget, type MoveWhen, type PendingMove,
  type Account, type AgentKind, type AgentSignIn, type Attachment, type Keybinding, type LibraryBrowse, type LibraryBrowseResult, type LibraryEntry, type LibraryQuery, type LibraryStarInput, type FailoverPolicy, type LayaMode, type LayaStatus, type CloudAccountAdd, type CloudHostSpec, type CloudPreview, type CloudPreviewInput, type CloudStatus, type CloudAccountProvider, type MadeByRealm, type CloneSource, type ComputerAgent, type ComputerDriver, type ComputerEdit, type ComputerRealm, type ComputerSetup, type ComputerSignIn, type ComputerState, type DriverId, type ExistingCheck, type SetupStepId, type SshTarget, type CliJobEnd, type CliJobOutput, type CliJobStart, type CliStatus, type BrowserCredential, type BrowserPickedElement, type Passkey, type DelegatedRun, type DelegationGroup, type DelegationStrain, type ElementChip, type BrowserCredentialInput, type Checkpoint, type TurnChanges, type DiffSummary, type Environment, type FileDiff, type GitInfo, type IconAsset, type ImportApplyParams, type ImportRefileCandidate, type ImportRefileParams, type ImportRefileResult, type ImportResult, type ImportScan, type Item, type GuideProgress, type Lecture, type MeetingNotesList, type PlynnImportResult, type PlynnMeeting, type StartLectureResult, type Layout, type LayoutLeaf, type MachineImageProgress, type MachineState, type SimulatorState, type Goal, type GoalStatus, type Host, type HostProject, type UnlockedEggPack, type McpCall, type McpImportCandidate, type McpOauthStatus, type McpServer, type McpSignInOptions, type McpServerStatus, type McpTransport, type MemoryClaudeBackfill, type MemoryClaudeImport, type MemoryLibraryEntry, type MemoryLibraryFile, type MemoryLibrarySource, type MemoryLibraryType, type MemoryRemoteCheck, type MemoryRepoCommit, type MemoryRepoScope, type MemoryRepoState, type MemorySources, type MemoryState, type MethodResult, type Notification, type PlanLimits, type Profile, type Project, type QueuedPrompt, type QueueTurn, type RestorePreview, type RestoreResult, type ReviewResult, type SearchResults, type Session, type SessionListRow, type SessionMode, type SessionStatus, type Ship, type ShipResult, type Skill, type SkillDetail, type UserCommand, type Script, type ScriptInput, type SandboxState, type ExecutionSandboxPrefs, type ProjectGrepResult, type ProjectFilesResult, type Space, type SpaceGroups, type StoredSessionEvent, type WorktreeAck, type WorktreeStatus, type SkillSource, type Run, type RunAttempt, type RunState, type Schedule, type CreateScheduleInput, type UpdateScheduleInput, type UsageBudget, type UsageBucketKind, type UsageDay, type UsageRecords, type UsageSummary, type ResourceReport, type ResourcePolicies, type ResourcePolicyKey, type FreeAction, type StorageReport, type StorageKind, type StorageEntry, type StorageCleanResult,
} from "@realm/contracts";
import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import { boundsOf, type Rect } from "./no-overlay";
import { pushToast, type Toast, type ToastInput } from "./toasts";
import { libraryAddNotices } from "./library-add";
import { libraryRemoveNotice, libraryRestoreNotice } from "./library-remove";
import { forgetThumbnails } from "../components/use-thumbnail";
import { closeIntent } from "./close-intent";
import { teammatesSlice, type TeammatesApi, type TeammatesSlice } from "./teammates-slice";
import { notebooksSlice, type NotebooksApi, type NotebooksSlice } from "./notebooks-slice";
import { panelPlace, splitRefusal } from "./view-room";
import type { LibraryAddInput, LibraryAddResult, LibraryRemoveInput, LibraryRemoveResult, LibraryRestoreInput, LibraryRestoreResult } from "@realm/contracts";
import { getMachineHub } from "../panes/machine/machine-hub";
import { CHILD_ORIGINS } from "../panes/session-labels";
import { FALLBACK_AGENT, LAST_AGENT_SETTING, QUICK_CHAT_MODEL_SETTING, QUICK_CHAT_SETTING, planProgressOf, type QuickChatModel } from "@realm/view";
import { CUE_BY_CATEGORY, cueVolume, type CueName } from "./cues";
import { CONTRAST_RANGE, DEFAULT_FONTS, DEFAULT_GROUND_ALPHA, DEFAULT_PANE_ALPHA, DEFAULT_SELECTION, clampContrast, clampGroundAlpha, clampPaneAlpha, paneAlphaFromGround,
  isOverridden, parseFontPref, type FontPref,
  isThemeName, overrideKey, parseThemeOverrides, themeModes,
  type Mode, type ThemeName, type ThemeOverride, type ThemeOverrides, type ThemeSelection, setCustomThemes, type ThemeDef }  from "@realm/ui";
import type { ThemePref } from "../theme/useTheme";
import { emptyTranscript, lastUserMessage, prependTranscript, reduceAll, reduceTranscript, type Earlier, type Rating, type Transcript } from "../panes/session/transcript-model";
import type { ToolBlock } from "../panes/session/tool-group";
import { CARRIED_LIMIT, CARRIED_TYPES, EARLIER_EVENTS, FIRST_EVENTS, FIRST_PAGE, TAIL_EVENTS, readBack, stretchOf } from "./transcript-paging";
import { TailCache } from "./tail-cache";
import { TranscriptRetention } from "./transcript-retention";
import { activityOf, type SessionActivity } from "./session-activity";
import { exportFileName, exportSessionMarkdown } from "../panes/session/export-session";
import { rankTabs, type SpaceTab } from "../panes/session/mention-sources";
import type { SharedSession } from "../panes/session/share/page";
import { draftRun, withOptions } from "../panes/session/draft-run";
import { usableModel } from "../panes/session/model-catalog";
import { allowlistKey, getBrowserBridges, parseAllowlist } from "../panes/browser/browser-client";
import { openedIncognito } from "../panes/browser/incognito";
import { SIDEBAR_WIDTH, clampSidebarWidth } from "../components/sidebar/sidebar-width";
import { isSessionGrouping, type SessionGrouping } from "../components/sidebar/session-grouping";
import type { SettingsTab } from "../panes/settings/settings-index";
import { DEFAULT_VOICE_PREFS, VOICE_PREFS_KEY, readVoicePrefs, type VoicePrefs } from "../voice/voice-prefs";
import type { AskAnswers } from "@realm/contracts";
import { NOTIFICATIONS_IPHONE_KEY, type PairRequest, type PairingWindow, type RemoteStatus } from "@realm/contracts";
import { appDriver } from "../app-drive-lease";

export type CreateSpaceInput = { name: string; icon: string; profileId: string; color?: string };
/** What the New space sheet hands over: the row, and what is made WITH it — the folder its sessions
 *  work in (its first project) and its memory document. */
export type NewSpaceInput = CreateSpaceInput & { folder?: string | null; memory?: string };
/** What a New space attempt has made so far, filled in as each step lands. The sheet keeps one across
 *  a failed Create and hands it back, so pressing Create again finishes the job rather than making a
 *  second space beside the first. */
export type NewSpaceProgress = { spaceId?: string; memory?: string; folder?: string; projectId?: string };
export type NewProfileInput = { name: string; icon?: string; color?: string };
export type UpdateProfileInput = { id: string; name?: string; icon?: string; color?: string };
/** What deleting a profile takes with it. */
export type ProfileUsage = { spaces: number; sessions: number };
export type UpdateSpaceInput = { id: string; name?: string; icon?: string; color?: string; profileId?: string };
export type UpdateItemInput = { id: string; title?: string; pinned?: boolean; archived?: boolean };
export type CreateSessionInput = { spaceId: string; agentKind: AgentKind; projectId?: string | null; environmentId?: string | null; model?: string | null; effort?: string | null; permissionMode?: string; title?: string;
  /** Plan 13 W2 (⌘⇧↩): record `dispatchedBy: { kind: "user-dispatch" }` on the row — the Tasks
   *  lens's seam. The only origin a client may claim; the agent origins are server-recorded. */
  userDispatched?: boolean;
  /** No item in the space's list until it is kept (`keepSession`): the quick chat's and the media
   *  viewer's question sessions. */
  unlisted?: boolean };

/** `mcp.add` params, minus the wire's own defaulting — undefined fields simply aren't sent. */
export type AddMcpServerInput = {
  spaceId: string | null; name: string; transport: McpTransport;
  command?: string; args?: string[]; env?: Record<string, string>;
  url?: string; headers?: Record<string, string>;
};
/** `mcp.update` params. `spaceId` is only so the result can report `enabled` for the space the editor
 *  is open in — passing it never changes which spaces have this server enabled. */
export type UpdateMcpServerInput = {
  id: string; spaceId?: string | null; name?: string; transport?: McpTransport;
  command?: string; args?: string[]; env?: Record<string, string>;
  url?: string; headers?: Record<string, string>;
};
/** The last path segment, as a project or a space is named after its folder. */
export function folderName(path: string): string {
  return path.replace(/\/+$/, "").split("/").pop() || path;
}

export type SessionOptions = { model?: string | null; effort?: string | null; permissionMode?: string; fastMode?: boolean };
/** A pending attachment as the prompter holds it. `path`/`mime` are the wire fields; `name` labels the
 *  chip and `size` is what the MAX_ATTACHMENT_BYTES check reads — neither is transmitted. */
export type PickedAttachment = Attachment & { name: string; size: number };
/** A pane's card in a draft: the pane as the `@` list offered it, and its preview once read (null
 *  while the read is on its way). */
export type DraftTab = TabEntry & { card: TabCard | null };
export { FALLBACK_AGENT };
export type PermissionDecision = "allow" | "allow_always" | "deny";
/** Where a sidebar row was dropped on a pane: an edge splits there, center replaces the pane's item.
 *  Canonical home of this type — PaneHost imports it from here. */
export type DropEdge = "left" | "right" | "top" | "bottom" | "center";
/** Live css-pixel rect where one browser pane's NATIVE view paints (Plan 11 W2), keyed by the
 *  browser ITEM id. What the no-overlay primitives avoid. */
export type BrowserRect = { itemId: string; x: number; y: number; width: number; height: number };
/** One settled agent action on a browser (W4's ticker line): the permission system's attributed
 *  description, whether it succeeded, and when it settled. */
export type BrowserActionTick = { text: string; ok: boolean; ts: number };
/** How many recent actions the per-browser ring buffer keeps — the ticker shows the latest; the
 *  hover reveal shows the rest. Small on purpose: this is a glance, not a transcript. */
export const BROWSER_ACTIONS_MAX = 8;
export type AgentProbe = MethodResult<"agents.probe">[number];
/** `mcp.test`'s answer: reached or not, and one sentence saying why. Built server-side from things that
 *  cannot be secrets (see live-check.ts), so a UI may render `detail` verbatim. */
export type McpTestResult = { reached: boolean; detail: string };
/** A `session.event` broadcast: persisted rows carry their seq; ephemeral ones (deltas) have seq -1. */
export type LiveSessionEvent = StoredSessionEvent & { ephemeral: boolean };

/** `ui.lastModels` as stored: entries of a known agent kind with a model id or null. Anything else —
 *  a kind this build does not know, a value of another shape — is dropped rather than guessed at. */
function parseLastModels(raw: unknown): Partial<Record<AgentKind, string | null>> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Partial<Record<AgentKind, string | null>> = {};
  for (const [k, v] of Object.entries(raw)) {
    const kind = AgentKindSchema.safeParse(k);
    if (kind.success && (typeof v === "string" || v === null)) out[kind.data] = v;
  }
  return out;
}

/** Each kind's currently-known model ids, for kinds that could enumerate at all. A kind absent from
 *  the map is one whose catalog is unknown, which is not the same as one whose catalog is empty. */
function modelIdsByKind(probe: AgentProbe[]): Map<AgentKind, Set<string>> {
  const out = new Map<AgentKind, Set<string>>();
  for (const p of probe) if (p.models) out.set(p.kind, new Set(p.models.map((m) => m.id)));
  return out;
}

/**
 * One install or update as the renderer follows it: the exact command that is running, everything it
 * has said so far, and how it ended.
 *
 * `output` is one growing string rather than a list of chunks because that is what it is — a package
 * manager's narration arrives split at arbitrary byte boundaries, and rejoining it is the only way
 * a half-written line reads as a line.
 */
export type CliJob = {
  id: string;
  kind: AgentKind;
  command: string;
  output: string;
  state: "running" | "ok" | "failed";
  error: string | null;
};
export type TranscriptEntry = { lastSeq: number; t: Transcript };

/** What main reports about the secret store itself. `available`: macOS will encrypt (no store
 *  without it). `canPromptTouchID`: this Mac can satisfy a fill — Settings says so plainly rather
 *  than letting the user enroll a password and find out at a sign-in prompt. */
export type CredentialStatus = { available: boolean; canPromptTouchID: boolean; canPromptDeviceOwner: boolean; presenceTtlMs: number };
/** What a Share with ▸ <profile> did: copied, into the profile named, or why not. */
export type ShareResult = { ok: true; profileName: string } | { ok: false; error: string };

/** Everything the store needs from the outside world: realm-server RPC plus what main provides over
 *  the preload bridge. Tests substitute a fake. */
export type Api = TeammatesApi & NotebooksApi & {
  listProfiles(): Promise<Profile[]>;
  /** Icon/color left out are the server's defaults (`user` / grey) — the New space sheet's inline
   *  add asks only for a name; the New profile sheet asks for all three. */
  createProfile(input: NewProfileInput): Promise<Profile>;
  /** Plan 27 Phase 2: rename, recolour and re-icon a profile — never its browser partition. */
  updateProfile(input: UpdateProfileInput): Promise<Profile>;
  /** Delete a profile with its spaces and their sessions. The server refuses the last profile. */
  deleteProfile(id: string): Promise<void>;
  /** What a delete would take with it, for the confirm that says so. */
  profileUsage(id: string): Promise<ProfileUsage>;
  /** The profile this WINDOW was opened for (`window.realm.profileId`), or null for the first window,
   *  which shows whichever profile its saved space is in. */
  boundProfileId(): string | null;
  /** Open a profile in a window of its own, or bring forward the window already showing it. */
  openProfileWindow(profileId: string): Promise<void>;
  /** Whether ANOTHER window shows this profile — which, if so, main has just brought forward. */
  focusProfileWindow(profileId: string): Promise<boolean>;
  /** The space this WINDOW was opened for (`window.realm.spaceId`), or null. */
  boundSpaceId(): string | null;
  /** The space this window lands on after a relaunch (`window.realm.landSpaceId`), or null. */
  landingSpaceId(): string | null;
  /** Open a space in a window of its own, or bring forward the window already showing it. */
  openSpaceWindow(spaceId: string): Promise<void>;
  /** Whether ANOTHER window shows this space — which, if so, main has just brought forward, and
   *  handed `sessionId` to open there. Asked `by` an agent, main never takes the person away from
   *  the app they are in to do it. */
  focusSpaceWindow(spaceId: string, sessionId?: string, by?: "agent"): Promise<boolean>;
  /** A window on the next space no window shows. False when every space is open. */
  newWindow(): Promise<boolean>;
  /** A sign-in first run started has finished in the browser: this window comes forward, once, and only
   *  when no Realm window is in front already. */
  raiseAfterSignIn(): Promise<void>;
  /** The session this WINDOW holds alone when it is a session window (`window.realm.sessionWindow`),
   *  with its space; null for every other window. */
  boundSessionWindow?(): { sessionId: string; spaceId: string | null } | null;
  /** A session in a window of its own, or that window brought forward. */
  openSessionWindow?(sessionId: string, spaceId: string): Promise<boolean>;
  /** Whether a session is open in a window of its own — which, if so, main has brought forward. */
  focusSessionWindow?(sessionId: string): Promise<boolean>;
  /** Close a session's own window and open the session in the window showing its space. */
  returnSessionWindow?(sessionId: string): Promise<void>;
  /** The sessions open in windows of their own. */
  listSessionWindows?(): Promise<string[]>;
  onSessionWindows?(cb: (sessionIds: string[]) => void): () => void;
  /** A session window's title, which is its session's. */
  setSessionWindowTitle?(title: string): void;
  /** Global list across all profiles, in user sort order. */
  listSpaces(): Promise<Space[]>;
  listItems(spaceId: string): Promise<Item[]>;
  /** Every item across every space, newest-updated first, archived rows left out (palette search). */
  listAllItems(): Promise<Item[]>;
  /** `search.query` — deep search over ONE profile's transcripts, item titles, skills and memory
   *  (Plan 16 W2). Profile scoping is the server's; the client only names which profile it is in. */
  search(profileId: string, query: string): Promise<SearchResults>;
  /** `library.artifacts` — one keyset page of the file index, plus how many the scope holds
   *  under the same type and name. Read off the index, never folded out of transcripts (packages/contracts/src/library.ts). */
  libraryArtifacts(query: LibraryQuery): Promise<{ entries: LibraryEntry[]; total: number }>;
  openLibrary(profileId: string): Promise<{ seenSince: number | null }>;
  browseLibrary(query: LibraryBrowse): Promise<LibraryBrowseResult>;
  starLibraryFile(input: LibraryStarInput): Promise<{ starred: boolean }>;
  /** `library.add` — copy files into a profile's Library by path (the picker's, a drop's). */
  addLibraryFiles(input: LibraryAddInput): Promise<LibraryAddResult>;
  /** `library.remove` — take files a person added back out of a profile's Library, by path. */
  removeLibraryFiles(input: LibraryRemoveInput): Promise<LibraryRemoveResult>;
  /** `library.restore` — undo a removal, while the server still holds its copies. */
  restoreLibraryFiles(input: LibraryRestoreInput): Promise<LibraryRestoreResult>;
  listProjects(spaceId: string): Promise<Project[]>;
  /** Every checkout the space knows about: its primary, plus any worktree Realm made (W2). */
  listEnvironments(spaceId: string): Promise<Environment[]>;
  /** `environments.createWorktree` — makes the worktree on disk AND its row, as one operation. `base`
   *  is the branch it starts from; absent, the space folder's HEAD. */
  createWorktree(spaceId: string, title: string | null, base?: string | null): Promise<Environment>;
  /** `environments.branches` — what a worktree in this space can start from. Null for a plain folder. */
  listBranches(spaceId: string): Promise<BranchList | null>;
  createSpace(input: CreateSpaceInput): Promise<Space>;
  /** `spaces.folderFor` — the folder `createSpace` would make for this name, without making it. */
  spaceFolderFor(profileId: string, name: string): Promise<string>;
  updateSpace(input: UpdateSpaceInput): Promise<Space>;
  reorderSpaces(ids: string[]): Promise<void>;
  deleteSpace(id: string): Promise<void>;
  createProject(spaceId: string, name: string, rootPath: string): Promise<Project>;
  /** `environments.forProject` — the project's own checkout, made on first use. */
  projectCheckout(projectId: string): Promise<Environment>;
  /** `cwd`: the checkout the shell starts in — the server's primary one when absent. */
  createTerminal(spaceId: string, cwd?: string): Promise<{ terminalId: string; itemId: string }>;
  /** `browsers.create` — row + item; the native view is the pane's own business (Plan 11 W1). An
   *  `incognito` row keeps no address, so `url` comes back for the pane to open. */
  createBrowser(spaceId: string, url?: string, opts?: { incognito?: boolean }): Promise<{ browserId: string; itemId: string; url: string }>;
  /** `machines.create` — row + item, with no address yet (Plan 25 W3). The connect flow is the
   *  pane's own body rather than a sheet, so the pane has to exist before there is an address. */
  createMachine(spaceId: string, name: string): Promise<{ machineId: string; itemId: string }>;
  createSimulator(spaceId: string, name: string): Promise<{ simulatorId: string; itemId: string }>;
  goalGet(sessionId: string): Promise<{ goal: Goal | null }>;
  eggsList(): Promise<{ packs: UnlockedEggPack[] }>;
  eggsUnlock(passphrase: string): Promise<{ pack: UnlockedEggPack | null }>;
  eggsForget(id: string): Promise<void>;
  goalStart(sessionId: string, objective: string, tokenBudget: number | null): Promise<{ goal: Goal }>;
  goalSet(sessionId: string, status: GoalStatus, note: string | null): Promise<{ goal: Goal }>;
  goalResume(sessionId: string): Promise<{ goal: Goal }>;
  goalClear(sessionId: string): Promise<void>;
  /** Plan 17 W1. `environmentId` omitted roots the workspace at the space's primary checkout. */
  createDocuments(spaceId: string, environmentId?: string): Promise<{ documentsId: string; itemId: string }>;
  getDocuments(documentsId: string): Promise<DocumentWorkspace>;
  setDocumentTabs(documentsId: string, openPaths: string[], activePath: string | null, pinnedPaths?: string[]): Promise<DocumentWorkspace>;
  detachDocuments(documentsId: string): Promise<void>;
  listDocumentEntries(documentsId: string, dir: string): Promise<DocumentEntry[]>;
  readDocument(documentsId: string, path: string): Promise<{ text: string; hash: string }>;
  writeDocument(documentsId: string, path: string, text: string, baseHash: string | null):
    Promise<{ ok: true; hash: string } | { ok: false; currentText: string; currentHash: string }>;
  createDocumentFile(documentsId: string, path: string, kind: DocumentKind, title: string): Promise<{ path: string; hash: string }>;
  createDocumentFolder(documentsId: string, path: string): Promise<{ path: string }>;
  renameDocumentFile(documentsId: string, from: string, to: string): Promise<{ path: string }>;
  /** Plan 22 (school workflows): previews, guide progress, lectures, the Plynn handoff. */
  previewInfo(): Promise<{ port: number; token: string }>;
  openDocumentPath(spaceId: string, path: string, environmentId?: string, base?: string): Promise<{ documentsId: string; itemId: string; environmentId: string; path: string; line?: number | null }>;
  readGuideProgress(documentsId: string, path: string): Promise<GuideProgress>;
  recordGuideAttempt(documentsId: string, path: string, topic: string, correct: number, total: number): Promise<GuideProgress>;
  /** Keep a guide's own `localStorage` in its sidecar, so it outlives the app. */
  writeGuideStorage(documentsId: string, path: string, storage: Record<string, string>): Promise<unknown>;
  startLecture(spaceId: string, title: string): Promise<StartLectureResult>;
  listLectures(spaceId: string): Promise<Lecture[]>;
  listMeetingNotes(spaceId: string): Promise<MeetingNotesList>;
  plynnList(): Promise<{ available: boolean; folder: string; meetings: PlynnMeeting[] }>;
  plynnImport(spaceId: string, files: string[]): Promise<PlynnImportResult>;
  updateItem(input: UpdateItemInput): Promise<Item>;
  /** File a session's row under a sidebar section, or back in the plain list with null. */
  setItemSection(id: string, section: string | null): Promise<Item>;
  /** Every row of the space under `from` to `to`, or to the plain list with null. How many moved. */
  renameItemSection(spaceId: string, from: string, to: string | null): Promise<number>;
  /** Deleting a terminal item closes its pty server-side. */
  deleteItem(id: string): Promise<void>;
  getSetting(key: string): Promise<unknown>;
  listComputerAllowedApps(spaceId: string): Promise<string[]>;
  /** Resolves to the list AS STORED, which may be shorter than the one sent. */
  setComputerAllowedApps(spaceId: string, apps: string[]): Promise<string[]>;
  setSetting(key: string, value: unknown): Promise<void>;
  /** `system.info` — the under-strip's display-only machine label (Plan 12 W1) and the person's
   *  first name for the hero greeting. One call: boot wants both labels at the same moment. */
  systemInfo(): Promise<{ userName: string; detachedSince: number | null }>;
  listHosts(): Promise<Host[]>;
  /** `computers.drivers`: the kinds of computer this server can make, each with its accounts. */
  computerDrivers(): Promise<ComputerDriver[]>;
  /** `computers.ssh.hosts`: the person's SSH aliases as ssh resolves them, and their saved remotes. */
  computerSshHosts(): Promise<MethodResult<"computers.ssh.hosts">>;
  /** `computers.ssh.check`: a first login with the person's own keys, which changes nothing there. */
  computerCheck(ssh: SshTarget, hostKeys?: string[]): Promise<ExistingCheck>;
  /** `computers.add`: records a computer the person has and starts setting it up. */
  computerAdd(input: { name: string; spaceId: string | null; ssh: SshTarget; hostKeys: string[] }): Promise<ComputerSetup>;
  /** `computers.setup`: Try again from `from`. */
  computerSetup(id: string, from?: SetupStepId): Promise<ComputerSetup>;
  computerSetupGet(id: string): Promise<ComputerSetup>;
  computerLog(id: string): Promise<{ path: string }>;
  /** `computers.state`: what Edit shows about a computer now, its provider asked afresh unless `ask` is false. */
  computerState(id: string, ask?: boolean): Promise<ComputerState>;
  computerStart(id: string): Promise<ComputerState>;
  computerStop(id: string): Promise<ComputerState>;
  /** `sessions.held`: what a session on another computer holds for it. Null for one on this Mac. */
  sessionHeld(id: string): Promise<SessionHeld | null>;
  computerEdit(id: string, edit: ComputerEdit): Promise<ComputerState>;
  /** `computers.remove`: deletes what `computerState(id).removes` lists. */
  computerRemove(id: string): Promise<void>;
  /** `computers.hostKey.check` and `.trust`, for a computer refused because its host key changed. */
  computerHostKeyCheck(id: string): Promise<HostKeyCheck>;
  computerHostKeyTrust(id: string, keys: string[]): Promise<void>;
  /** `computers.made`: what Realm made on each connected account that no row holds. */
  computerMade(): Promise<{ made: MadeByRealm[]; problems: string[] }>;
  /** `computers.update`: Update Realm on it, or Try again from `from`. */
  computerUpdate(id: string, from?: SetupStepId): Promise<ComputerSetup>;
  /** `computers.version`: Realm's version there, and how it fits this Mac's. */
  computerVersion(id: string): Promise<ComputerRealm>;
  /** `computers.projects`: the projects Realm has on that computer. */
  computerProjects(id: string): Promise<{ projects: HostProject[] }>;
  /** `computers.clone`: clones a repo on that computer as a project there. */
  computerClone(id: string, spaceId: string, url: string, branch?: string): Promise<HostProject>;
  /** `computers.cloneSource`: what "Clone this space's repo" would clone for the session. */
  computerCloneSource(sessionId: string): Promise<CloneSource | null>;
  /** `computers.agents`: Claude and Codex on that computer. */
  computerAgents(id: string): Promise<ComputerAgent[]>;
  /** `computers.signIn`: a terminal in the space, signing in on that computer. */
  computerSignIn(id: string, spaceId: string, what: ComputerSignIn): Promise<{ terminalId: string; itemId: string }>;
  /** Native folder picker; resolves null when cancelled. */
  pickFolder(): Promise<string | null>;
  /** Native multi-select file picker; resolves [] when cancelled. */
  pickFiles(): Promise<PickedAttachment[]>;
  /** Native multi-select folder picker, each folder already described (`DIRECTORY_MIME`); [] when
   *  cancelled. */
  pickFolders(): Promise<PickedAttachment[]>;
  /** The filesystem path behind a dropped File. "" when it has none — a pasted image, which has to be
   *  written out with `saveTempAttachment` before any adapter can be given a path. */
  pathForFile(file: File): string;
  /** Write a pathless (pasted) file under Realm's home so it HAS a path. `mime` is what the browser
   *  reported for the clipboard item; the main process falls back to the extension when it is empty. */
  saveTempAttachment(name: string, mime: string, bytes: Uint8Array): Promise<PickedAttachment>;
  /** Drop the renderer-side xterm instance/scrollback for a closed terminal. */
  disposeTerminal(terminalId: string): void;
  /** Destroy the native WebContentsView behind a browser item. The pane unmounting does NOT do this
   *  — it only releases the view — so closing and deleting have to say so themselves. */
  destroyBrowserView(browserId: string): void;
  /** The space icon picker's per-profile library (`iconAssets.*`). */
  listIconAssets(profileId: string): Promise<IconAsset[]>;
  /** One-shot Claude call; can take a few seconds. Throws `ICON_INVALID`/`ICON_TOO_LARGE` on a
   *  response that failed the server's structural check. */
  generateIconAsset(profileId: string, prompt: string): Promise<IconAsset>;
  /** Native single-image picker for an icon upload; null when cancelled. */
  describePaths(paths: string[]): Promise<PickedAttachment[]>;
  pickIconImage(): Promise<PickedFile | null>;
  compressIconImage(path: string): Promise<PickedFile | null>;
  uploadIconAsset(profileId: string, path: string): Promise<IconAsset>;
  deleteIconAsset(id: string): Promise<void>;
  listSessions(spaceId: string): Promise<Session[]>;
  /** Every session across every space (sessionId→spaceId map for cross-space badges). `null` = every
   *  profile. The chat feed passes the active one; callers resolving a session by id pass null. Scoped
   *  by the server's space→profile join, never by a filter here. */
  listAllSessions(profileId?: string | null): Promise<SessionListRow[]>;
  /** Each of a space's sessions' newest reply, as one line — null where it has not replied. */
  sessionsDigest(spaceId: string): Promise<{ sessionId: string; lastReply: string | null }[]>;
  getSession(id: string): Promise<Session>;
  createSession(input: CreateSessionInput): Promise<{ session: Session; itemId: string }>;
  /** A new quick chat's session: NO item row, and so in no list anywhere, on the engine and model the
   *  Quick chat model setting names. Its own method rather than a flag on `createSession`, because the
   *  two differ in what they RETURN: everything else gets an item and goes on to place it. */
  startQuickChat(spaceId: string): Promise<{ session: Session }>;
  /** `sessions.delete` — the row, its transcript and its pty. The one route for a session with no
   *  item to delete through. */
  deleteSession(id: string): Promise<void>;
  /** `sessions.fork` (Plan 16 W3): a new worktree restored to the checkpoint + a new session carrying
   *  the ancestor transcript as text. The ancestor is untouched. */
  forkSession(checkpointId: string, agentKind?: AgentKind): Promise<{ session: Session; itemId: string; environment: Environment }>;
  /** `sessions.forkNow`: a fork of the session as its files stand now. */
  forkSessionNow(id: string): Promise<{ session: Session; itemId: string; environment: Environment }>;
  /** `sessions.sideChat`: a session in the same checkout, in Plan, carrying the conversation so far. */
  sideChat(id: string): Promise<{ session: Session; itemId: string }>;
  /** `skills.list` for a space: the library folder and every skill in it, valid or not — the mention
   *  picker (W4) reads the skills, the settings panel (W5) also shows the root and the invalid rows. */
  listSkills(spaceId: string): Promise<{ root: string; skills: Skill[] }>;
  /** `project.grep` / `project.files`: search the checkout an environment points at, as opposed to
   *  `search.query`, which searches Realm's own records. */
  projectGrep(cwd: string, query: string, limit?: number): Promise<ProjectGrepResult>;
  projectFiles(cwd: string, query: string, limit?: number): Promise<ProjectFilesResult>;
  /** `scripts.list` — a space's named shell commands. */
  listScripts(spaceId: string): Promise<{ scripts: Script[] }>;
  /** `scripts.save` — create (null id) or update in place. Update keeps the id AND the position,
   *  which is what keeps a `script.<id>.run` binding attached across a rename. */
  saveScript(spaceId: string, script: ScriptInput): Promise<Script>;
  /** `scripts.remove` — the row only. A keybindings.json rule naming it is left alone; ScriptsPanel
   *  warns at the point of removal instead. */
  removeScript(spaceId: string, id: string): Promise<void>;
  /** `scripts.reorder` — the whole order, by id. */
  reorderScripts(spaceId: string, ids: string[]): Promise<{ scripts: Script[] }>;
  /** `sandbox.get` — this space's execution-sandbox state: its posture, whether that came from the
   *  default, the resolved policy, and whether Seatbelt can be applied on this Mac at all. */
  getSandbox(spaceId: string): Promise<SandboxState>;
  /** `sandbox.set` — `null` clears the override and puts the space back on the default. Answers with
   *  the space's whole new state, so a caller never follows a write with a read. */
  setSandbox(spaceId: string, prefs: ExecutionSandboxPrefs | null): Promise<SandboxState>;
  /** `scripts.run` — run a space's named shell command in a terminal, by its `script.<id>.run` id. */
  runScript(spaceId: string, commandId: string): Promise<{ terminalId: string; itemId: string; cwd: string }>;
  /** `commands.list` — a space's user-defined slash commands. `spaceId` is nullable so the palette can
   *  ask outside a session, which drops the space folder's `commands/` and keeps the rest. `cwd` adds
   *  the session's working folder's `.claude/commands`. */
  listCommands(spaceId: string | null, cwd: string | null): Promise<{ root: string; commands: UserCommand[] }>;
  /** `commands.expand` — one command's template against what was typed after it. `missing` names the
   *  placeholders nothing was typed for; they are left STANDING in `text` so the draft shows them. */
  expandCommand(spaceId: string | null, name: string, args: string, cwd: string | null): Promise<{ command: UserCommand; text: string; missing: string[] }>;
  /** `themes.list` — the imported VS Code themes and the folder they live in. */
  listThemes(): Promise<{ root: string; themes: StoredTheme[] }>;
  /** The native picker for a `.json`/`.jsonc` colour theme; null when cancelled. */
  pickThemeFile(): Promise<string | null>;
  /** `themes.import` — translate the file at `path` and keep it. */
  importTheme(path: string): Promise<StoredTheme>;
  /** `themes.installed`: the editors' colour themes on this Mac not imported yet. */
  listEditorThemes(): Promise<{ themes: EditorTheme[] }>;
  /** `themes.remove` */
  removeTheme(id: string): Promise<void>;
  /** `fonts.installed` — families downloaded into `~/Realm/fonts`. */
  listInstalledFonts(): Promise<{ root: string; fonts: InstalledFont[] }>;
  /** `fonts.catalog` — what Google Fonts offers. */
  fontCatalog(): Promise<{ fonts: CatalogFont[] }>;
  /** `fonts.install` / `fonts.remove` / `fonts.faces` */
  installFont(family: string): Promise<InstalledFont>;
  removeFont(family: string): Promise<void>;
  fontFaces(family: string): Promise<{ faces: { weight: number; base64: string }[] }>;
  /** `skills.sources` — the directories the scan reads for this space, and what each contributed. */
  listSkillSources(spaceId: string): Promise<{ sources: SkillSource[] }>;
  /** `skills.read` — one skill whole, for the Library's skill viewer: the row, the `SKILL.md`
   *  document, its frontmatter and the files bundled beside it. */
  readSkill(spaceId: string, id: string): Promise<SkillDetail>;
  /** `skills.readFile` — one bundled file's text, by its path relative to the skill's directory. */
  readSkillFile(spaceId: string, id: string, rel: string): Promise<{ text: string; truncated: boolean }>;
  /** `skills.addScanRoot` / `skills.removeScanRoot` — the user's own extra directories. Machine-global. */
  addSkillScanRoot(path: string): Promise<void>;
  removeSkillScanRoot(path: string): Promise<void>;
  /** `skills.setEnabled` — one skill, one SPACE. The store is a per-space disabled set. */
  setSkillEnabled(spaceId: string, id: string, enabled: boolean): Promise<void>;
  /** `skills.promote` — move a skill's defining scope from space level into `spaceId`'s profile (W2
   *  RPC, W4 UI). Effective-set neutral at the moment it runs; what changes is reach. */
  promoteSkill(spaceId: string, id: string): Promise<void>;
  /** `skills.demote` — pin a profile-scoped skill to `spaceId` alone. */
  demoteSkill(spaceId: string, id: string): Promise<void>;
  /** `skills.updateBundled` — take Realm's newer version of an edited bundled skill. */
  updateBundledSkill(id: string): Promise<void>;
  /** `skills.keepEdited` — keep the edited copy and stop offering this version. */
  keepEditedSkill(id: string): Promise<void>;
  /** `mcp.test` — a live connection attempt from realm-server; resolves reached/failed with a sentence.
   *  The rest of the MCP surface is declared with the gateway methods further down. */
  testMcpServer(id: string): Promise<McpTestResult>;
  /** `mcp.testCancel` — stop that test; the pending `testMcpServer` then resolves "cancelled". */
  cancelMcpTest(id: string): Promise<void>;
  /** `memory.get` — this space's Realm memory document and its AGENTS.md state. */
  getMemory(spaceId: string): Promise<MemoryState>;
  /** `memory.set` — replaces the document; the server refuses past MEMORY_DOC_MAX rather than truncate. */
  setMemory(spaceId: string, doc: string): Promise<MemoryState>;
  /** `memory.setAgentsFile` — the one permitted write outside Realm's home; refused off primary folders. */
  setAgentsFile(spaceId: string, enabled: boolean): Promise<MemoryState>;
  /** `memory.sources` — what one session's agent actually loads, on the best authority per agent. */
  memorySources(sessionId: string): Promise<MemorySources>;
  /** `mentions` are the skill ids the draft's `@`-tokens were recognised as; the server re-validates
   *  and resolves them so a raw `@name` never reaches an agent (contracts/mentions.ts). */
  /** `drivenBy` is the agent driving the window when the send began (`appDriver`), read by a caller
   *  that awaits something first; a caller that does not leaves it to be read at the call. */
  sendMessage(id: string, text: string, attachments: Attachment[], mentions: string[], elements?: ElementChip[], delivery?: "auto" | "queue" | "steer", sessionRefs?: SessionRef[], mentionRefs?: MentionRef[], tabs?: TabRef[], afterGroupId?: string, drivenBy?: string): Promise<void>;
  /** The session's space's panes the `@` list can hand over (`tabs.list`). */
  listTabs(sessionId: string): Promise<{ tabs: TabEntry[] }>;
  /** One pane read as a send would read it, for its card's size (`tabs.preview`). */
  previewTab(sessionId: string, tab: TabRef): Promise<TabCard>;
  /** `mentions.files` — the session's checkout ranked for the `@` list, secrets left out server-side. */
  mentionFiles(sessionId: string, query: string, limit?: number): Promise<ProjectFilesResult>;
  interruptSession(id: string): Promise<void>;
  /** `sessions.send` with `spoken`: a message said in voice mode. */
  sendSpoken(id: string, text: string): Promise<void>;
  /** `sessions.send` with `fromView`: a message a view the agent wrote sent on the person's click. */
  sendFromView(id: string, text: string, title: string): Promise<void>;
  /** `sessions.interrupt` with `subAgents: "only"`: every sub-agent under the session, at any depth. */
  stopSubagents(id: string): Promise<void>;
  /** `sessions.dequeue` — drop a queued message before its turn comes. */
  dequeuePrompt(id: string, queuedId: string): Promise<void>;
  /** `sessions.releaseQueued` — send one queued message now. Server-side by id, so the mentions and
   *  element chips it was composed with survive; see `QueuedPrompt`. */
  releaseQueuedPrompt(id: string, queuedId: string): Promise<void>;
  /** `sessions.holdQueued` — hold a queued message while it is edited, or let it go. Answers whether
   *  it is now held: false when it has already gone out. */
  holdQueuedPrompt(id: string, queuedId: string, held: boolean): Promise<boolean>;
  /** `sessions.editQueued` — replace a queued message's text where it stands. False when it had
   *  already gone out. */
  editQueuedPrompt(id: string, queuedId: string, text: string, drivenBy?: string): Promise<boolean>;
  /** `sessions.moveQueued` — put a queued message in front of `before`, or last when it is null. */
  moveQueuedPrompt(id: string, queuedId: string, before: string | null): Promise<void>;
  /** `sessions.queued` — the messages waiting behind the turn, and any move waiting or under way. */
  sessionQueue(id: string): Promise<{ queued: QueuedPrompt[]; move: PendingMove | null; turn?: QueueTurn | null }>;
  /** `limits.get` — every provider's plan quota as last reported. */
  planLimits(): Promise<PlanLimits[]>;
  recordFeedback(id: string, messageId: string, rating: Rating | null): Promise<void>;
  /** `sessions.saved` — the turns saved in one session, by the seqs of their prompts' events. */
  savedTurns(sessionId: string): Promise<number[]>;
  /** `sessions.setSaved` — save one turn, or unsave it; answers with the session's saved set. */
  setTurnSaved(sessionId: string, seq: number, saved: boolean): Promise<number[]>;
  /** `library.saved` — every saved turn in a profile's sessions, the newest saved first. */
  librarySaved(profileId: string): Promise<{ entries: SavedTurn[]; total: number }>;
  respondPermission(id: string, requestId: string, decision: PermissionDecision, answers?: AskAnswers, scope?: AlwaysScope): Promise<void>;
  setSessionOptions(id: string, o: SessionOptions): Promise<Session>;
  /** `sessions.setAgent` — rejected by the server once the session has any event. */
  setSessionAgent(id: string, agentKind: AgentKind): Promise<Session>;
  /** `sessions.switchAgent` — a session that has run moves to another agent with a hand-off note. */
  switchSessionAgent(sessionId: string, agentKind: AgentKind, model: string | null): Promise<Session>;
  failoverGet(spaceId: string): Promise<FailoverPolicy>;
  failoverSet(spaceId: string, policy: FailoverPolicy): Promise<FailoverPolicy>;
  /** `laya.*` — the local Laya runtime (Settings ▸ Engines). Each answers the fresh status; the server
   *  makes every refusal, so the section never has to guess whether a click is allowed. */
  /** `cloud.*` — cloud machines (Settings ▸ Devices). Each answers the fresh status. */
  cloudStatus(): Promise<CloudStatus>;
  cloudChooseGcp(billingAccount: string, project: string | null): Promise<CloudStatus>;
  /** `accountId` is a stored account, or `cli`; the provider's default account when left out. */
  cloudAddHost(provider: DriverId, spaceId: string | null, spec?: CloudHostSpec, accountId?: string): Promise<CloudStatus>;
  cloudUpdateHost(id: string, spec: CloudHostSpec): Promise<CloudStatus>;
  cloudHostAnswers(id: string): Promise<{ answers: boolean }>;
  cloudRemoveHost(id: string): Promise<CloudStatus>;
  cloudPreviews(id: string): Promise<{ previews: CloudPreview[] }>;
  cloudAddPreview(id: string, preview: CloudPreviewInput): Promise<{ previews: CloudPreview[] }>;
  cloudRemovePreview(id: string, name: string): Promise<{ previews: CloudPreview[] }>;
  /** Stops using the account the provider's CLI is signed in to and deletes Realm's own Keychain key
   *  for it, if any. The CLI stays signed in. */
  cloudDisconnect(provider: CloudAccountProvider, accountId?: string): Promise<CloudStatus>;
  cloudReconnect(provider: CloudAccountProvider, account: string, accountId?: string): Promise<CloudStatus>;
  /** Accounts Realm stores beside each CLI sign-in: added by browser sign-in or key, removed with
   *  their Keychain item and config folder. */
  cloudAddAccount(input: CloudAccountAdd): Promise<CloudStatus>;
  cloudRemoveAccount(id: string): Promise<CloudStatus>;
  cloudSetDefaultAccount(provider: CloudAccountProvider, id: string): Promise<CloudStatus>;
  layaStatus(): Promise<LayaStatus>;
  layaInstall(): Promise<LayaStatus>;
  layaSetMode(mode: LayaMode): Promise<LayaStatus>;
  layaDeleteLog(): Promise<LayaStatus>;
  /** `laya.train` / `laya.cancelTraining`: a training run on this Mac, and stopping it. */
  layaTrain(): Promise<LayaStatus>;
  layaCancelTraining(): Promise<LayaStatus>;
  /** `laya.record` / `laya.stopRecording` / `laya.deleteRecordings`: the screens of an app kept while
   *  a person uses it on a device pane — read, never tapped — for Train to learn from. */
  layaRecord(simulatorId: string, apps: string[]): Promise<LayaStatus>;
  layaStopRecording(): Promise<LayaStatus>;
  layaDeleteRecordings(): Promise<LayaStatus>;
  /** `sessions.setEnvironment` — same guard: rejected once the session has any event. */
  setSessionEnvironment(id: string, environmentId: string): Promise<Session>;
  /** `sessions.setHost`: the same guard, rejected once the session has any event. */
  setSessionHost(id: string, host: string, project: HostProject | null): Promise<Session>;
  /** `sessions.moveToSpace` — same guard as setAgent/setEnvironment: rejected once the session has any event. */
  moveSessionToSpace(id: string, spaceId: string): Promise<Session>;
  /** `sessions.keep`: list an unlisted session (the quick chat) in a space, moving it there first. */
  keepSession(id: string, spaceId: string): Promise<{ session: Session; itemId: string }>;
  /** `sessions.moveOptions`: what moving a started session would carry and leave, for the Move sheet. */
  sessionMoveOptions(id: string): Promise<MoveOptions>;
  /** `sessions.move`: a started session to another checkout or a new worktree. */
  moveSession(id: string, to: MoveTarget, keepSourceChanges: boolean, when: MoveWhen): Promise<Session>;
  /** `sessions.cancelMove`: drop a move waiting on the turn, or stop one before it commits. */
  cancelSessionMove(id: string): Promise<{ cancelled: boolean }>;
  /** Persisted events with seq > afterSeq, ascending, at most `limit`. */
  sessionEvents(id: string, afterSeq: number, limit: number): Promise<StoredSessionEvent[]>;
  /** The newest `limit` persisted events before `beforeSeq`, ascending — of `types` only, when given. */
  sessionEventsBefore(id: string, beforeSeq: number, limit: number, types?: StoredSessionEvent["event"]["type"][]): Promise<StoredSessionEvent[]>;
  /** `sessions.tail`: the newest `limit` persisted events, and the newest `carriedLimit` of `carriedTypes`. */
  sessionTail(id: string, limit: number, carriedTypes: StoredSessionEvent["event"]["type"][], carriedLimit: number): Promise<{ events: StoredSessionEvent[]; carried: StoredSessionEvent[] }>;
  /** `sessions.harnessAgents`: the harness sub-agents the session started before `beforeSeq`, with their outcomes. */
  sessionHarnessAgents(id: string, beforeSeq: number): Promise<StoredSessionEvent[]>;
  /** `sessions.streaming`: the reply streaming now, as far as it has got, and the last seq it covers. */
  sessionStreaming(id: string): Promise<{ seq: number; message: StreamedMessage | null }>;
  /** `sessions.openTerminal` — get-or-create the session's terminal side panel. The FIRST call is what
   *  spawns the pty, so this must only ever be called when the panel is actually being shown. */
  openSessionTerminal(sessionId: string): Promise<{ terminalId: string; itemId: string }>;
  /** `sessions.openTui` — Native terminal: the agent's own TUI on this session, Realm's engine stopped. */
  openSessionTui(sessionId: string, cols: number, rows: number, face: "light" | "dark"): Promise<{ terminalId: string }>;
  /** `sessions.closeTui` — back to Chat view; the next prompt resumes the same conversation. */
  closeSessionTui(sessionId: string): Promise<void>;
  /** Type a command into a terminal once its shell goes quiet; never appends a newline. */
  prefillTerminal(terminalId: string, command: string): Promise<void>;
  /** `force` bypasses the server's probe cache (the install card's retry / focus refresh). */
  probeAgents(force: boolean): Promise<AgentProbe[]>;
  /** `agents.probeOne` — one agent, fresh; null for a kind with no adapter. */
  probeAgent(kind: AgentKind): Promise<AgentProbe | null>;
  /** `cli.status` — install/update situation per agent CLI. `force` bypasses the server's probe
   *  cache AND its six-hour version sweep; that is the "Check for updates" gesture. */
  cliStatus(force: boolean): Promise<CliStatus[]>;
  /** `cli.run` — start the install or update the status offered. Rejects when the server is not
   *  offering that action, which is the only place that decision is ever made. */
  runCli(kind: AgentKind, action: "install" | "update"): Promise<CliJobStart>;
  /** `signin.start` — open a terminal in this space and run the agent CLI's own login command.
   *  Resolves once the shell is running with the command typed, NOT when the sign-in finishes: the
   *  terminal and then the consent pane arrive as `sessionId`'s panes, the way an agent's own do. */
  startSignIn(spaceId: string, kind: AgentKind, sessionId: string | null): Promise<{ terminalId: string; command: string }>;
  /** `agentSignIn.start` — sign `kind` in with no space around it (the first run's buttons). Its
   *  progress arrives as `agentSignIn.changed`. */
  agentSignInStart(kind: AgentKind): Promise<AgentSignIn>;
  /** `agentSignIn.code` — type the sign-in page's code back into the CLI that asked for it. */
  agentSignInCode(id: string, code: string): Promise<void>;
  /** `agentSignIn.cancel` — stop a sign-in that is still running. */
  agentSignInCancel(id: string): Promise<void>;
  /** `accounts.*` — the accounts each agent CLI runs on (contracts/accounts.ts). */
  listAccounts(refresh: boolean): Promise<Account[]>;
  addAccount(kind: AgentKind, label?: string): Promise<{ account: Account; signIn: AgentSignIn }>;
  accountSignIn(id: string): Promise<AgentSignIn>;
  renameAccount(id: string, label: string): Promise<Account>;
  removeAccount(id: string): Promise<void>;
  /** `sessions.setAccount` — run a session on another of its agent's accounts. */
  setSessionAccount(id: string, accountId: string | null): Promise<Session>;
  /** `models.catalog` — prices, context windows and reasoning efforts for the picker. Never rejects
   *  on a dead network: the server answers with its cache, or with nothing. */
  modelCatalog(force: boolean): Promise<ModelInfo[]>;
  /** `usage.summary` — the whole Usage tab for one range in one call, so no two numbers on the page
   *  can disagree about which slice they describe. */
  usageSummary(p: { from: number; to: number; bucket: UsageBucketKind; spaceId: string | null; profileId: string | null }): Promise<UsageSummary>;
  /** Days Realm was used, for the activity calendar. Unscoped by design — see `usage.activeDays`. */
  usageActiveDays(p: { from: number; to: number }): Promise<UsageDay[]>;
  /** Settings ▸ Memory (`resources.*`): the report, the idle windows, and the free-memory buttons. */
  resourcesSnapshot(fresh: boolean): Promise<ResourceReport>;
  resourcesPolicies(): Promise<ResourcePolicies>;
  resourcesSetPolicy(key: ResourcePolicyKey, value: number | boolean): Promise<ResourcePolicies>;
  resourcesFree(action: FreeAction): Promise<{ freed: number }>;
  /** Settings ▸ Storage (`storage.*`): what Realm keeps on disk, and the cleanups the person confirmed. */
  storageReport(fresh: boolean): Promise<StorageReport>;
  storageClean(kind: StorageKind, ids: string[]): Promise<StorageCleanResult>;
  /** `usage.setBudget`. Answers the STORED budget (thresholds normalized), which is what the panel
   *  then renders — so a threshold the server dropped never lingers on screen as if it had stuck. */
  setUsageBudget(budget: UsageBudget): Promise<UsageBudget>;
  /** `usage.records` — the page about you: lifetime figures, streaks and the most-used lists. */
  usageRecords(): Promise<UsageRecords>;
  /** `avatar.get` / `avatar.set` / `avatar.clear`. The path is always the server's COPY under the
   *  Realm home — `setAvatar` answers with it, and never with the path it was handed. */
  getAvatar(): Promise<string | null>;
  setAvatar(path: string): Promise<string>;
  clearAvatar(): Promise<void>;
  /** `import.scan` — everything the agent CLIs have on disk, matched to spaces. A pure read: it
   *  creates nothing, so it is safe to call on mount and on every "Re-scan" click. */
  importScan(): Promise<ImportScan>;
  /** `import.apply` — the only writer. Takes the targets the USER settled on in the preview, which
   *  is why the panel passes them back explicitly instead of letting the server re-match. */
  importApply(selection: ImportApplyParams): Promise<ImportResult>;
  /** `import.refile.scan` — the imported sessions in a space, with where each ran. A read. */
  importRefileScan(spaceId: string): Promise<{ sessions: ImportRefileCandidate[] }>;
  /** `import.refile.apply` — moves the ones the user filed. */
  importRefileApply(selection: ImportRefileParams): Promise<ImportRefileResult>;
  /** The macOS Permissions tab's rows (Plan 12 W6) — main-process IPC, not RPC. Honest by
   *  construction: the probe behind it never triggers a TCC prompt (see main/tcc.ts). */
  tccProbe(): Promise<TccRow[]>;
  /**
   * Settings → Sign-ins (main's `secret-store.ts`). Note the absence of a read: `credentialAdd`
   * takes a value and answers with `BrowserCredential`, which has no field for one. The renderer
   * cannot read a saved credential back and neither can anything it talks to.
   *
   * Every call names a PROFILE (Plan 27 Phase 2): sign-ins and passkeys are a profile's own, and a
   * share copies one into another profile, answering with that profile's name.
   */
  credentialList(profileId: string): Promise<BrowserCredential[]>;
  credentialStatus(): Promise<CredentialStatus>;
  credentialAdd(profileId: string, input: BrowserCredentialInput): Promise<BrowserCredential>;
  credentialRemove(profileId: string, id: string): Promise<boolean>;
  credentialShare(profileId: string, id: string, toProfileId: string): Promise<ShareResult>;
  credentialSetPresenceTtl(ms: number): Promise<number>;
  /** A profile's unlock policy, and the one way to change it — IPC to main, never RPC. */
  credentialUnlockPolicy(profileId: string): Promise<UnlockPolicyStatus | null>;
  credentialSetUnlockPolicy(profileId: string, policy: UnlockPolicy): Promise<{ ok: true; status: UnlockPolicyStatus } | { ok: false; error: string }>;
  /** The passkeys Realm holds, and the one way to forget one. No `add`: a passkey is created by a
   *  site asking for one in a pane and the user answering Touch ID. */
  passkeyList(profileId: string): Promise<Passkey[]>;
  passkeyRemove(profileId: string, id: string): Promise<boolean>;
  passkeyShare(profileId: string, id: string, toProfileId: string): Promise<ShareResult>;
  /** Deep-link one permission row's System Settings pane. Takes the ROW id; main owns the URLs. */
  openTccPane(pane: string): Promise<void>;
  /** `mac doctor` through main — the prompt-free audit behind the "Apps on this Mac" rows. */
  macAccessStatus(): Promise<MacAccessStatus>;
  /** Raise ONE capability's macOS prompt and resolve the re-read audit. Unlike every other Api
   *  method this one is expected to sit pending: the child blocks in the consent dialog until the
   *  user clicks. Takes a CAPABILITY id; main owns the command. */
  macAccessGrant(id: string): Promise<MacAccessStatus>;
  macAccessOpenSettings(id: string): Promise<void>;
  /** The real macOS icon for a capability's app, as a data URL. Null where there is no app (Full
   *  Disk Access) or where its bundle is not installed — the renderer shows nothing for both. */
  macAppIcon(id: string): Promise<string | null>;
  /** Select Realm's .app in Finder — the start of the drag into Full Disk Access. */
  macAccessRevealApp(): Promise<void>;
  /** Computer control's two grants — a prompt-free read. */
  computerAccessStatus(): Promise<ComputerAccessStatus>;
  /** Raise ONE grant's macOS prompt, then re-read. Like `macAccessGrant` this may sit pending while
   *  the dialog is up. Takes a ROW id; main owns what is asked. */
  computerAccessRequest(id: string): Promise<ComputerAccessStatus>;
  /** Clear Realm's stale entry for ONE grant (tccutil reset in main), ask again, open its pane. */
  computerAccessRepair(id: string): Promise<ComputerAccessStatus>;
  /** The Updates row's state (Plan 15 W1) — main-process IPC. The gate lives in main (updater.ts):
   *  a gated build answers `disabled` with its reason, and `checkUpdates` on such a build returns
   *  that same state rather than pretending to check. */
  updateStatus(): Promise<UpdateStatus>;
  checkUpdates(): Promise<UpdateStatus>;
  /** Start the download of an update main knows of and is not fetching; main answers any other
   *  state unchanged. */
  downloadUpdate(): Promise<UpdateStatus>;
  /** Quit-and-install; main ignores it unless an update is actually downloaded. */
  installUpdate(): Promise<void>;
  /** Tell main whether a downloaded update installs the next time Realm quits. */
  setAutoInstallUpdates(on: boolean): Promise<void>;
  /** Every change of main's updater state, a download's progress included. Optional: a renderer
   *  with no preload bridge simply never hears one. */
  onUpdateStatus?(cb: (status: UpdateStatus) => void): () => void;
  /** Ask main to post an OS toast for a surfaced feed row. Answers whether one was actually shown —
   *  main suppresses it while the Realm window is focused, and that call is main's to make. */
  showDesktopNotification(input: { id: string; title: string; body: string | null; spaceId: string | null; sessionId?: string | null; answer?: { sessionId: string; requestId: string } | null }): Promise<boolean>;
  /** Play one cue at `volume` (0…1). Synchronous and never throws — the synthesiser is a no-op wherever
   *  Web Audio is missing or still locked, and a silent renderer must not take the feed handler with
   *  it. Unlike the toast the sound is made in the window, but it still answers to main's decision
   *  rather than its own (see applyNotificationsChanged). */
  playCue(cue: CueName, volume: number): void;
  /**
   * Re-read every open terminal's output from the server.
   *
   * `terminal.data` is the app's ONE true delta stream — every other event carries whole current
   * state, which is why the refetches below repair them. A client that missed terminal output has no
   * way back without asking, so this is the one place a cursor is needed rather than a refetch.
   */
  resyncTerminals(): void;
  /** Push the dock badge. Every unread change goes through here; 0 clears it. */
  setBadgeCount(count: number): Promise<void>;
  /** Tell main which answer this window should give for `prefers-reduced-motion`. */
  setReducedMotion(pref: ReducedMotionPref): Promise<void>;
  /** Tell main the keep-awake switch moved; main holds the blocker while a session works. */
  setPreventSleep(on: boolean): Promise<void>;
  /** Tell main the Meetings switch moved; main reads the calendar only while it is on. */
  setOpensMeetings(on: boolean): Promise<void>;
  /** Tell main "Start the assistant when a call starts" moved; main watches calls only while it is on. */
  setStartsAssistant(on: boolean): Promise<void>;
  /** Calendar access as macOS reports it for Realm, read again. Null while nothing is reading it:
   *  the switch is off, or this OS has no calendar to read. Never asks. */
  calendarAccess(): Promise<CalendarAccess | null>;
  /** Every change of it. Optional: a renderer with no preload bridge simply never hears one. */
  onCalendarAccess?(cb: (access: CalendarAccess | null) => void): () => void;
  /** Have macOS ask for the calendar. Only the button in Settings calls it. */
  askForCalendar(): Promise<void>;
  /** Open System Settings on Privacy ▸ Calendars, where a refusal is undone. */
  openCalendarSettings(): Promise<void>;
  /** Tell main where a clicked link opens (Settings ▸ General ▸ Links); main routes the click. */
  setLinksOpenIn(pref: LinksOpenIn): void;
  /** The apps installed on this Mac (main's scan), for the `@` list. [] without the bridge. */
  installedApps(): Promise<InstalledApp[]>;
  /** Those apps' own icons by bundle path. Main answers only for bundles its scan found. */
  appIcons(paths: string[]): Promise<Record<string, string | null>>;
  /** The code editors installed on this Mac. */
  listEditors(): Promise<InstalledEditor[]>;
  /** Open an existing path in one of them; false when main refused (not installed, no such path).
   *  `base` is the directory a relative path is relative to — a session's working directory. */
  openInEditor(id: EditorId, path: string, base?: string): Promise<boolean>;
  /** `workspace.gitInfo`: null when cwd is not a git repo (server caches ~3s). */
  gitInfo(cwd: string): Promise<GitInfo | null>;
  /** `workspace.diff` — the changed-file list. Null when cwd is not a repo. */
  diff(cwd: string): Promise<DiffSummary | null>;
  /** `workspace.fileDiff` — one file's patch, one side of the index. */
  fileDiff(cwd: string, path: string, staged: boolean): Promise<FileDiff>;
  /** `workspace.headImage` — a picture as the last commit has it, as a data URL; null when there is none. */
  headImage(cwd: string, path: string): Promise<string | null>;
  stagePaths(cwd: string, paths: string[]): Promise<void>;
  unstagePaths(cwd: string, paths: string[]): Promise<void>;
  /** `workspace.ship` — commit, push and open a PR as one call. */
  ship(input: ShipInput): Promise<ShipResult>;
  /** `items.create` — used only for the diff pane's item, whose refId is an ENVIRONMENT id. */
  createItem(spaceId: string, kind: Item["kind"], title: string, refId: string): Promise<Item>;
  /** `environments.worktreeStatus` — what removal would cost, asked of git right now. */
  worktreeStatus(environmentId: string): Promise<WorktreeStatus>;
  /** `environments.removeWorktree`. The acknowledgement must equal what the server reads at the
   *  moment it runs, or it refuses — see `confirmRemoveWorktree`. */
  removeWorktree(environmentId: string, acknowledge: WorktreeAck, deleteBranch?: boolean): Promise<void>;
  /** `checkpoints.list` — a session's turns, or the whole checkout's when `sessionId` is null (W4). */
  listCheckpoints(environmentId: string, sessionId: string | null): Promise<Checkpoint[]>;
  /** `checkpoints.capture` — take one now, because the user asked. */
  captureCheckpoint(environmentId: string, sessionId: string | null): Promise<Checkpoint>;
  /** `checkpoints.preview` — what restoring would cost, asked of git right now. */
  previewCheckpoint(id: string): Promise<RestorePreview>;
  /** `checkpoints.restore`. The acknowledgement must equal what the server re-reads, or it refuses. */
  restoreCheckpoint(id: string, acknowledge: { filesChanged: number; commitsRolledBack: number }): Promise<RestoreResult>;
  /** `checkpoints.turnDiff` — one file's patch across one turn, for the edit card's Review. */
  turnDiff(id: string, afterTree: string, path: string, oldPath: string | null, beforeTree?: string): Promise<FileDiff>;
  /** `mcp.list` — every server Realm knows about, carrying this space's own enable flag + allowlist. */
  listMcpServers(spaceId: string): Promise<{ servers: McpServer[]; secretNote: string }>;
  addMcpServer(input: AddMcpServerInput): Promise<McpServer>;
  /** `mcp.import.scan` — the servers the other tools are set up with. Reads their configs, writes nothing. */
  scanMcpImport(spaceId: string): Promise<McpImportCandidate[]>;
  /** `mcp.import.apply` — add the chosen ones, by key. */
  applyMcpImport(spaceId: string, keys: string[], addTo: "space" | "every"): Promise<MethodResult<"mcp.import.apply">>;
  updateMcpServer(input: UpdateMcpServerInput): Promise<McpServer>;
  removeMcpServer(id: string): Promise<void>;
  setMcpEnabled(spaceId: string, id: string, enabled: boolean): Promise<void>;
  /** `mcp.setShowViews` — whether Realm draws a server's views, in every space. */
  setMcpShowViews(id: string, show: boolean): Promise<void>;
  /** `mcp.setStopWhenIdle` — whether Realm stops a stdio server left idle, in every space. */
  setMcpStopWhenIdle(id: string, stop: boolean): Promise<void>;
  /** `mcp.promote` / `mcp.demote` — move a server's defining scope (W2 RPCs, W4 UI). */
  promoteMcpServer(spaceId: string, id: string): Promise<void>;
  demoteMcpServer(spaceId: string, id: string): Promise<void>;
  /** `mcp.providers.list` — the gateway's Realm-native toolsets with THIS space's switch state (W4). */
  listMcpProviders(spaceId: string): Promise<McpProvider[]>;
  /** `mcp.setProviderEnabled` — providers default ON (Realm's own code); this is the per-space off switch. */
  setMcpProviderEnabled(spaceId: string, name: string, enabled: boolean): Promise<void>;
  /** `memory.getProfile` / `memory.setProfile` — the profile doc at its DEFINING scope; a save applies
   *  to every space of the profile, which is why the editor for it must say so (W4's Library page). */
  getProfileMemory(profileId: string): Promise<ProfileMemoryDoc>;
  setProfileMemory(profileId: string, doc: string): Promise<ProfileMemoryDoc>;
  /** `memory.setProfileDocEnabled` — THIS space's inheritance override for the profile doc, never a
   *  write to the doc itself. */
  setProfileDocEnabled(spaceId: string, enabled: boolean): Promise<MemoryState>;
  /** `memory.repo.get` — a profile's memory repo, or the ones a space's sessions use (with `inheritedHere`). */
  getMemoryRepos(scope: { profileId: string } | { spaceId: string }): Promise<MemoryRepoState[]>;
  /** `memory.repo.create` — under Realm's home unless a path is given; reuses a memory repo already there. */
  createMemoryRepo(owner: MemoryRepoOwner, path?: string): Promise<MemoryRepoState>;
  /** `memory.repo.attach` — use an existing memory repo; refused for anything else, and writes nothing. */
  attachMemoryRepo(owner: MemoryRepoOwner, path: string): Promise<MemoryRepoState>;
  /** `memory.repo.detach` — the folder and its history stay where they are. */
  detachMemoryRepo(owner: MemoryRepoOwner): Promise<void>;
  /** `memory.repo.setInherited` — THIS space's opt-out of its profile's repo. */
  setMemoryRepoInherited(spaceId: string, enabled: boolean): Promise<MemoryRepoState[]>;
  /** `memory.repo.log` — the latest commits, newest first. */
  memoryRepoLog(owner: MemoryRepoOwner, limit: number): Promise<MemoryRepoCommit[]>;
  /** `memory.repo.setRemote` — point `origin` at a URL; sync goes off until it is checked again. */
  setMemoryRepoRemote(owner: MemoryRepoOwner, url: string): Promise<MemoryRepoState>;
  /** `memory.repo.checkRemote` — whether the remote is private, as far as Realm can tell. */
  checkMemoryRepoRemote(owner: MemoryRepoOwner): Promise<MemoryRemoteCheck>;
  /** `memory.repo.setSync` — refused for a public remote, and for an unchecked one without the user's word. */
  setMemoryRepoSync(owner: MemoryRepoOwner, enabled: boolean, confirmPrivate: boolean): Promise<MemoryRepoState>;
  /** `memory.repo.sync` — pull and push now; a network failure comes back as `syncError`, not a throw. */
  syncMemoryRepo(owner: MemoryRepoOwner): Promise<MemoryRepoState>;
  /** `memory.repo.importClaude` — the imported Claude memory as entries; `dryRun` only counts. */
  importClaudeMemory(owner: MemoryRepoOwner, dryRun: boolean): Promise<MemoryClaudeImport>;
  /** `memory.repo.claudeBackfill` — what bringing in Claude's own memory last did; `run` runs it now. */
  claudeBackfill(profileId: string, run: boolean): Promise<MemoryClaudeBackfill>;
  /** `memory.repo.setClaudeProject` — a Claude project placed by hand (a space's id, or "skip"), then a run. */
  setClaudeProject(profileId: string, project: string, into: string): Promise<MemoryClaudeBackfill>;
  /** `memory.library.*` — every memory file an agent on this Mac reads, for one profile: the Library's
   *  Memory page. Returned rather than stored, like `usageSummary`: one page reads them, while it is open. */
  memoryLibrarySources(profileId: string): Promise<MemoryLibrarySource[]>;
  memoryLibraryList(profileId: string, o?: { sourceId?: string; query?: string }): Promise<MemoryLibraryEntry[]>;
  memoryLibraryRead(id: string, profileId: string): Promise<MemoryLibraryFile>;
  /** Refused with MEMORY_EXTERNAL_UNCONFIRMED for a file outside Realm unless `confirmExternal`. */
  memoryLibraryWrite(id: string, text: string, confirmExternal: boolean): Promise<MemoryLibraryEntry>;
  memoryLibraryCreate(input: MemoryLibraryNew): Promise<MemoryLibraryEntry>;
  memoryLibraryDelete(id: string, confirmExternal: boolean): Promise<{ trashed: boolean }>;
  /** `mcp.tools.list` — triggers a lazy connect. A connect failure comes back as `error`, not a throw:
   *  the list is still a renderable result. */
  mcpToolsList(id: string): Promise<{ tools: McpServer["tools"]; error: string | null }>;
  /** `null` = every cached tool allowed. */
  setMcpAllowedTools(spaceId: string, id: string, tools: string[] | null): Promise<void>;
  /** `mcp.oauth.start` — the renderer opens the returned URL itself (`window.open`). `null` = it
   *  connected with no browser (the GitHub CLI's sign-in). */
  startMcpOauth(id: string): Promise<{ authUrl: string | null }>;
  /** The routes the sign-in sheet offers a server that issues no client on the fly. */
  mcpSignInOptions(id: string): Promise<McpSignInOptions>;
  /** Connect with the GitHub CLI's existing sign-in; rejects with what to do when it has none. */
  connectMcpWithCli(id: string): Promise<void>;
  /** Connect with a pasted bearer token. */
  setMcpToken(id: string, token: string): Promise<void>;
  /** Begin a device-flow sign-in: the code to type and the page to type it on. */
  startMcpDevice(id: string): Promise<{ userCode: string; verificationUri: string; expiresIn: number }>;
  /** Resolves when that sign-in lands; rejects when it expired or was declined. */
  waitMcpDevice(id: string): Promise<void>;
  /** A client the user registered with the vendor, for servers that issue none dynamically. */
  setMcpOauthClient(id: string, client: { clientId: string; clientSecret?: string; relay: boolean }): Promise<void>;
  disconnectMcpOauth(id: string): Promise<void>;
  /** `mcp.retry` — closes a tripped circuit breaker and drops the stale client. */
  retryMcpServer(id: string): Promise<void>;
  /** `mcp.calls.list` — Realm's own call log (Activity), newest first. `before` pages backward by the
   *  composite `{ ts, id }` cursor (W1 amendment); omitted, it starts from the top. */
  mcpCallsList(params: McpCallsFilter & { before?: { ts: number; id: string }; limit?: number }): Promise<{ calls: McpCall[] }>;
  /** `ships.list` (Plan 14 W1): one page of a space's durable ship log, newest first. */
  listShips(spaceId: string, cursor?: string | null, limit?: number): Promise<{ ships: Ship[]; nextCursor: string | null }>;
  /** `runs.list` (durable runs): one page of a space's runs, newest first. `states` narrows; an
   *  empty array means every state. */
  listSchedules(spaceId: string): Promise<Schedule[]>;
  createSchedule(input: CreateScheduleInput): Promise<Schedule>;
  updateSchedule(input: UpdateScheduleInput): Promise<Schedule>;
  deleteSchedule(id: string): Promise<{ deleted: boolean }>;
  runScheduleNow(id: string): Promise<Schedule>;
  listRuns(spaceId: string, states?: RunState[], cursor?: string | null, limit?: number): Promise<{ runs: Run[]; nextCursor: string | null }>;
  /** `runs.list` narrowed to one schedule's runs — a task's history on the Scheduled page. */
  listScheduleRuns(spaceId: string, scheduleId: string, cursor: string | null, limit: number): Promise<{ runs: Run[]; nextCursor: string | null }>;
  /** `runs.create` — queue a durable run. Returns the row plus whether it was newly created (a
   *  `dedupeKey` collision returns the live run instead of a second one). */
  createRun(input: { spaceId: string; goal: string; title?: string }): Promise<{ run: Run; created: boolean }>;
  /** `runs.get` — one run plus its full attempt log. Null when the run is gone. */
  getRun(id: string): Promise<{ run: Run; attempts: RunAttempt[] } | null>;
  /** `runs.cancel` / `runs.retry` / `runs.approve` — the three writes the lens offers. Each returns
   *  the fresh row; the server also broadcasts `runs.changed`, so the reply is belt-and-braces. */
  cancelRun(id: string): Promise<Run>;
  retryRun(id: string): Promise<Run>;
  approveRun(id: string, approved: boolean, note: string | null): Promise<Run>;
  /** `notifications.list` (Plan 12 W5): one page of the global feed, plus the server's unread count —
   *  the ONE source every unread badge renders. */
  listNotifications(cursor: string | null, limit?: number): Promise<{ notifications: Notification[]; nextCursor: string | null; unread: number }>;
  /** `notifications.markRead` — named ids, or the whole (global) feed. */
  markNotificationsRead(input: { ids?: string[]; all?: boolean }): Promise<{ ok: true; unread: number }>;
  /** Realm Mobile (Plan 28): `remote.status` — the link to the relay, the paired phones and any open
   *  pairing window. */
  remoteStatus(): Promise<RemoteStatus>;
  /** `remote.pair.start` — opens a pairing window (replacing any other) and returns the link its QR
   *  code carries. */
  startRemotePairing(): Promise<PairingWindow>;
  /** `remote.pair.cancel` — closes the open pairing window, whoever opened it. */
  cancelRemotePairing(): Promise<void>;
  /** `remote.pair.answer` — the owner's answer to a phone waiting to pair. Only a yes adds it. */
  answerRemotePairing(requestId: string, accept: boolean): Promise<void>;
  /** `remote.phones.remove` — the relay forgets the phone and its channel closes at once. */
  removeRemotePhone(phoneId: string): Promise<void>;
  /** `sessions.markSeen` — how far this user has read a session's transcript. */
  markSessionSeen(id: string, seq: number): Promise<void>;
  /** `sessions.markUnread` — put a session's read mark one event behind its log. */
  markSessionUnread(id: string): Promise<void>;
  /** `review.request` (Plan 13 W3): spawn the read-only reviewer over this environment. Returns as
   *  soon as the reviewer session exists; the verdict arrives as a `review.changed` broadcast. */
  requestReview(environmentId: string): Promise<{ sessionId: string; itemId: string }>;
  /** `review.get` — the environment's persisted verdict, or null. */
  getReview(environmentId: string): Promise<{ review: ReviewResult | null }>;
  /** `review.dismiss` — clear the persisted verdict (server-side, so every window's pane hears it). */
  dismissReview(environmentId: string): Promise<void>;
  /** `delegation.running` — the sessions this one is waiting on right now. The server's registry is
   *  in memory, so this is the only way a pane mounted mid-run learns about it; from then on
   *  `delegation.changed` carries every change. */
  listDelegatedRuns(sessionId: string): Promise<MethodResult<"delegation.running">>;
  retryDelegationReports(sessionId: string, groupId: string): Promise<void>;
  /** `delegation.children`: a page of the sessions this one delegated to, settled ones included, the
   *  newest ones started before `before` (the newest of all without it), handed back oldest first;
   *  `nextBefore` is where the next older page starts, null when there is none; `total` is how many
   *  there are in all, null from a server that does not count them. And the sub-agents the person
   *  took off its prompter's row. */
  listDelegatedChildren(sessionId: string, before?: ChildrenCursor): Promise<{ children: DelegatedChild[]; dismissed: string[]; nextBefore: ChildrenCursor | null; total: number | null }>;
  /** `delegation.children` with no limit: every one, oldest first, for a share of the whole transcript. */
  listAllDelegatedChildren(sessionId: string): Promise<DelegatedChild[]>;
  /** `delegation.child`: one of them, as the list has it; null when it is not this session's. */
  getDelegatedChild(sessionId: string, childId: string): Promise<DelegatedChild | null>;
  /** `delegation.addTeammate` — an agent added from the prompter's "+", as the session's sub-agent. */
  addTeammate(input: AddTeammate): Promise<{ childId: string }>;
  /** `delegation.dismiss` — take one of a session's sub-agents off its prompter's row. */
  dismissSubagent(sessionId: string, id: string): Promise<{ dismissed: string[] }>;
  /** `delegation.models` — what a sub-agent can be put on, and what this session runs itself. */
  delegableModels(sessionId: string): Promise<DelegableModels>;
  /** `delegation.tab` — the session's Agents tab, made the first time it is asked for. */
  agentsTab(sessionId: string): Promise<{ itemId: string }>;
};

/** The Agents tab composer's catalog: one row per model on the route a delegation would take, and
 *  the model the session itself is on — the one choice that needs no name. */
export type DelegableModels = { models: DelegableModel[]; own: { kind: AgentKind; label: string } };

/** The two narrowing dimensions Activity's chips apply — `undefined` means "not filtering by this". */
export type McpCallsFilter = { sessionId?: string; serverId?: string };

/** `memory.getProfile`'s shape: the profile doc at its defining scope — no per-space fields, because
 *  the defining scope has none (`enabledHere` belongs to `MemoryState.profile`, a space's view). */
export type ProfileMemoryDoc = { profileId: string; path: string; doc: string };
/** Whose a memory repo is: a profile's, or one space's own. */
export type MemoryRepoOwner = { scope: MemoryRepoScope; id: string };
/** A new memory for `memory.library.create`: into a Realm repo's root, or a space's folder of it. */
export type MemoryLibraryNew = { sourceId: string; spaceId?: string; name: string; description: string; type: MemoryLibraryType; body: string };
/** A session section's key in `sectionsFolded`: its space and its name. */
export const sectionKey = (spaceId: string, name: string) => `${spaceId}/${name}`;
/** One owner's key in the per-repo maps (`memoryRepoLog`). */
export const memoryRepoKey = (o: MemoryRepoOwner): string => `${o.scope}:${o.id}`;

/** One Realm-native gateway toolset as `mcp.providers.list` reports it for a space (W4). `enabled` is
 *  the space's switch; `offered` is whether the provider can do anything on this Mac at all (`null`
 *  while its probe has not answered), and `needs` what it lacks when it cannot. */
export type McpProvider = { name: string; enabled: boolean; offered: boolean | null; needs: string | null };

/** Feed page size (W5). Modest: the page is a glance at what waited, not an archive browser —
 *  "Load more" pages further on the server's cursor. */
export const NOTIFICATIONS_PAGE = 50;

/** What the diff pane sends to `workspace.ship`. `cwd` is the environment's checkout. */
export type ShipInput = { cwd: string; commit: boolean; message: string; push: boolean; setUpstream: boolean; openPr: boolean;
  /** The pane's environment — the durable log's attribution (Plan 14 W1). The diff pane always has
   *  one (its item's refId IS the environment id), so every pane-driven ship names it. */
  environmentId: string };

/**
 * One file's patch, keyed by which side of the index it is. Two sides of one path are two entries:
 * they are genuinely different patches.
 *
 * NUL separates the parts, because it is the one byte a path cannot contain — a space would make
 * `a/b c.ts` and the pair (`a/b`, `c.ts`) the same key. Spelled as the escape `\u0000` and never as
 * a literal byte: a source file containing one is "binary" to grep, which then silently finds
 * nothing in it.
 */
export const patchKey = (cwd: string, path: string, staged: boolean) => `${cwd}\u0000${path}\u0000${staged ? "s" : "u"}`;

/** What a diff pane shows when it shows one turn: the turn's measured changes, and the message that
 *  asked for them, which is how the pane names the turn. */
export type TurnDiffScope = { changes: TurnChanges; asked: string | null };
/** A turn's patch for one file — the trees name the turn, the path the file. */
export const turnPatchKey = (changes: TurnChanges, path: string) => `${changes.checkpointId}\u0000${changes.afterTree}\u0000${path}`;

/** Which key sends the composer draft. "enter" (default): plain Enter sends, Shift+Enter inserts a
 *  newline. "cmdEnter": plain Enter inserts a newline, only ⌘/Ctrl+Enter sends. */
export type SubmitKey = "enter" | "cmdEnter";
/** A session's file browser as rows or as cards. A word rather than a boolean, so the stored row
 *  says what it means when someone reads the settings table. */
export type FilesView = "list" | "grid";

export const PERSIST_DEBOUNCE_MS = 300;
/** How often a row sent to System Settings re-reads its grant, and for how long. */
export const COMPUTER_ACCESS_POLL_MS = 2_000;
export const COMPUTER_ACCESS_WATCH_MS = 180_000;
/** Where a pane a person opened goes when no pane was named: in place (false), beside the focused
 *  pane (true), or into the side pane of the session whose bar asked for it. */
export type Beside = boolean | { sessionId: string };
/** Which question the command palette is asking: ⌘K searches Realm's own records, ⌘⇧P the checkout's
 *  contents. Finding a file by its NAME is the documents pane's own search (⌘P, `findInDocuments`). */
export type PaletteMode = "all" | "grep";
/** What a blank browser tab's new-tab page offers: the panes a session opens beside itself. */
export type NewTabTool = "terminal" | "documents" | "agents" | "simulator" | "machine" | "viewer";
/** What a documents pane is asked from outside it: put the keyboard in its search, or show one of its
 *  files at a line. `path` is the tab's own name for the file (`documents.openPath` answers it). */
export type DocumentsAsk = { documentsId: string; seq: number } & ({ search: true } | { path: string; line: number });

/** The space last made current, and the window's view per profile — in contracts, because the
 *  server reads both to tell an agent what is on screen (`realm-workspace`'s `workspace_state`). */
export { SETTING_ACTIVE_SPACE, viewSettingKey };
/** The profile the window was last on: what a window main bound to no profile opens on. */
export const SETTING_ACTIVE_PROFILE = "ui.activeProfileId";
/** In contracts, as `SETTING_SUBMIT_KEY` is: an agent's `settings_set` writes them (`AGENT_SETTINGS`). */
export { SETTING_THEME };
const SETTING_ONBOARDING_PENDING = "ui.onboardingPending";
/** The setup step a first run was on when Realm last closed, so it opens there again. */
const SETTING_ONBOARDING_STEP = "ui.onboardingStep";
/** Home's iPhone card (`components/home/phone-card.ts`): app-wide, so one put away stays away in every space. */
const SETTING_PHONE_CARD = "ui.phoneCard";
export type OnboardingStep = { step: string; every: boolean };
const parseOnboardingStep = (v: unknown): OnboardingStep | null =>
  v && typeof v === "object" && typeof (v as OnboardingStep).step === "string" ? { step: (v as OnboardingStep).step, every: (v as OnboardingStep).every === true } : null;
/** The palette, one key per face (`SETTING_THEME_NAME`, in contracts because `theme_import` writes
 *  it) — a second axis from `ui.theme`'s light/dark: that says which mode,
 *  these say what the colours are in it. A key each rather than one compound value so the two faces
 *  are written independently, which is what choosing them independently means.
 *
 *  `ui.themeName` is what a single selection used to be stored under; it is READ as the fallback for
 *  both faces and never written again. A home last opened by an older build keeps the palette it had
 *  wherever that palette has a face, which for a dark-only one is the dark slot alone. */
const SETTING_THEME_NAME_LEGACY = "ui.themeName";
/** Colours the user has moved off a palette's own seeds, keyed by palette and face. One row rather
 *  than a key per palette: they are read together on every boot and there is no palette whose
 *  override is interesting on its own. */
const SETTING_THEME_OVERRIDES = "ui.themeOverrides";
/** How far the ink ramp spreads below primary text, 0–100. Not per palette: it is a statement about
 *  the eyes reading the screen, not about One Dark. */
const SETTING_CONTRAST = "ui.contrast";
/** The UI and code faces, and the UI weight. One row: they are read together and set together. */
const SETTING_FONTS = "ui.fonts";
/** How opaque the sidebar's ground is over the macOS window material, in percent. */
const SETTING_GROUND_ALPHA = "ui.groundAlpha";
/** How opaque the panes' ground is, in percent, over their own range (`PANE_ALPHA_RANGE`). Absent in
 *  a home saved while one control moved both; boot carries that home's value over once. */
export const SETTING_PANE_ALPHA = "ui.paneAlpha";
/** Agent of the most recent session the user created or switched to — what "+"/⌘N reach for next. */
export const SETTING_LAST_AGENT = LAST_AGENT_SETTING;
/** Per agent kind, the model of the last message the user sent — what "+"/⌘N put the next session
 *  of that kind on. `null` is a send on the harness's own default, and is remembered as one. */
export const SETTING_LAST_MODELS = "ui.lastModels";
/** Whether the app keeps its decorative motion off for good. See `lowPower`. */
const SETTING_LOW_POWER = "ui.lowPower";
/** Whether your own messages keep the theme's solid bubble. See `themeBubble`. */
const SETTING_THEME_BUBBLE = "ui.themeBubble";
/** How the session's prompter lays out its controls. See `prompterLayout`. */
const SETTING_PROMPTER_LAYOUT = "ui.prompterLayout";
/** Classic: the card's control row and the strip under it. One row: "+", the words, the mic and send
 *  on one line, with the model, the access, the computer and the context meter on a second row,
 *  inside the card ("one-row") or under it on the pane's ground ("one-row-below"). */
export const PROMPTER_LAYOUTS = ["classic", "one-row", "one-row-below"] as const;
export type PrompterLayout = (typeof PROMPTER_LAYOUTS)[number];
/** What a home that never chose a layout gets. A layout picked by hand, Classic included, is kept. */
export const DEFAULT_PROMPTER_LAYOUT: PrompterLayout = "one-row-below";
const isPrompterLayout = (v: unknown): v is PrompterLayout => PROMPTER_LAYOUTS.includes(v as PrompterLayout);
/** What a fresh prompter shows under the ask box. See `home`. */
const SETTING_HOME = "ui.home";
/** Plain: the ask box, then what waits on you, what is working and what finished unread. Greeting:
 *  the greeting and the ask box alone, the landing as it was before 4.0. */
export const HOME_CHOICES = ["plain", "greeting"] as const;
export type HomeChoice = (typeof HOME_CHOICES)[number];
const isHomeChoice = (v: unknown): v is HomeChoice => HOME_CHOICES.includes(v as HomeChoice);
/** Whether the playful bits are allowed to run at all. Off unless the stored value is exactly
 *  `true`: a key nobody could read is not a request to be surprised. */
const SETTING_EASTER_EGGS = "ui.easterEggs";
/** Set once the konami sequence has been entered, and never unset. Separate from the switch above
 *  because turning the eggs back off hides the ones not yet found — it does not take back one that
 *  already was. */
const SETTING_KONAMI_UNLOCKED = "ui.konamiUnlocked";
/** Whether the sidebar is collapsed to the top rail. Persisted so a collapsed window stays
 *  collapsed across launches — the whole point of collapsing is reclaiming the column for good. */
const SETTING_SIDEBAR_COLLAPSED = "ui.sidebarCollapsed";
/** How wide the sidebar column is, in pixels. Its own key rather than a field on the one above: the
 *  two answer different questions, and a width remembered through a collapse is what makes bringing
 *  the sidebar back restore the column the user had rather than the one Realm ships. */
const SETTING_SIDEBAR_WIDTH = "ui.sidebarWidth";
/** Whether the space strip sorts by activity instead of the user's own drag order. See
 *  `sidebarActivityOrder`. */
const SETTING_SIDEBAR_ACTIVITY_ORDER = "ui.sidebarActivityOrder";
/** Whether a delete asks first. On unless the user has said otherwise — see `confirmDelete`. */
const SETTING_CONFIRM_DELETE = "ui.confirmDelete";
/** How a session's file browser lays a folder out — see `filesView`. */
export const SETTING_FILES_VIEW = "ui.filesView";
/** How far along a space-less sign-in is, so a late report of an earlier step is not applied over a
 *  later one. The three endings share a rank: whichever the server says last is the answer. */
const SIGN_IN_ORDER: Record<AgentSignIn["state"], number> = { starting: 0, browser: 1, code: 2, done: 3, failed: 3, cancelled: 3 };
/** How the Library lays its files out. Its own key, not the session browser's: the Library opens on
 *  tiles, as Codex's does, and a person who reads a folder as rows has not said anything about it. */
export const SETTING_LIBRARY_VIEW = "ui.libraryView";
/** How the documents pane's home lays its files out. Its own key again: a pane that is often a narrow
 *  column beside a session is read as rows until the person asks for the previews. */
export const SETTING_DOCUMENTS_VIEW = "ui.documentsView";
/** What each space's documents home is filtered to and sorted by, as one object keyed by space id. */
export const SETTING_DOCUMENTS_BROWSE = "ui.documentsBrowse";
/** Where the Running tray stands, its size, and how its spaces are ordered and folded, as
 *  `components/running/tray-model.ts` reads it back. One key: the four are one layout, chosen together. */
export const SETTING_RUNNING_TRAY = "ui.runningTray";
/** The quick chat: which session it is, and where its window sits. One key, because the two are only
 *  ever read together — a position with no conversation to put in it is nothing. Named in
 *  `@realm/view`, because the server reads the session id from it to leave the quick chat out of
 *  Realm Mobile's Needs you, as the sidebar does. */
export const SETTING_QUICK_CHAT = QUICK_CHAT_SETTING;
/** Whether this page is the quick chat panel's (main/quick-chat-panel.ts) rather than a Realm window's. */
const inQuickChatPanel = (): boolean => window.realm?.surface === "quick-chat";
/** The session a stored `SETTING_QUICK_CHAT` names, or null. */
const quickChatIdOf = (raw: unknown): string | null => {
  const id = raw && typeof raw === "object" ? (raw as { sessionId?: unknown }).sessionId : null;
  return typeof id === "string" ? id : null;
};
/** Which sub-agent each lead's Agents tab was showing, by lead session id — so a tab restored after a
 *  relaunch opens where it was left. Capped at `AGENTS_SHOWN_MAX` leads, the newest kept. */
export const SETTING_AGENTS_SHOWN = "ui.agentsShown";
const AGENTS_SHOWN_MAX = 100;

/** The stored map, as far as it can be read: string ids under string keys, the newest last. */
export function parseAgentsShown(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [lead, id] of Object.entries(raw as Record<string, unknown>)) if (typeof id === "string" && id) out[lead] = id;
  return out;
}
export const EVENTS_PAGE = 1000;
/** How many log ends read ahead of a click are kept (`prefetchSession`), and the longest one kept. A
 *  row's two neighbours and the last few rows hovered; at a few hundred KB each, a few MB in all. */
export const TAIL_CACHE_SIZE = 8;
export const TAIL_CACHE_EVENTS = 2000;
/** How long a transcript nothing shows is kept, and how many such are kept at most
 *  (`transcript-retention.ts`): a pane closed by mistake, or a look at another space and back, comes
 *  back to the transcript it left rather than a read. A live check sets `realm.transcriptGraceMs`
 *  (read at launch) to wait less. */
export const TRANSCRIPT_GRACE_MS = Number(globalThis.localStorage?.getItem("realm.transcriptGraceMs")) || 30_000;
export const TRANSCRIPTS_LET_GO = 4;
/** A first open's read of a log's end (`readTail`), or a catch-up's read on from what is held. */
type TailRead = { events: StoredSessionEvent[]; earlier: Earlier | null; carried: StoredSessionEvent[] };
/** Activity's page size — matches `mcp.calls.list`'s own default, so "fewer than a page came back"
 *  (the "Load more" hide condition) means the same thing on both sides of the wire. */
export const MCP_CALLS_PAGE = 50;
/** How many of a task's runs the Scheduled page holds per fetch: enough to show three under the task
 *  and know whether "Show older" has anything behind it. */
export const SCHEDULE_RUNS_PAGE = 10;
/** Ceiling on `mcpCalls` while the sheet is open and live events are prepending (W7 plan: "cap the
 *  in-memory list... so a chatty agent can't grow it unboundedly"). Only the live-prepend path
 *  (`applyMcpCall`) enforces this — `loadMoreMcpCalls` is a page the user explicitly asked for, and
 *  trimming it would make "Load more" lie about what it just fetched. */
export const MCP_CALLS_LIVE_CAP = 500;
/**
 * What a session pane's right-hand strip is showing. One union rather than two flags, because the
 * strip is one place: see `sessionDock`.
 */
export type SessionDock = { kind: "summary" } | { kind: "files" } | { kind: "terminal" };

/** The space page's tab rail (Plan 12 W3). "connections" is what the retired sheet called "mcp" —
 *  openers that used `tab: "mcp"` (the plus-menu's "Manage connections…") map to it. */
export type SpacePageTab = "general" | "team" | "memory" | "skills" | "connections" | "scripts" | "sandbox" | "sessions" | "worktrees" | "tasks" | "history";
/** The profile page's rail (Plan 14 W2). */
/** The profile Skills tab's filter (where a skill is defined) and name sort. */
export type ProfileSkillsView = { scope: "all" | "profile" | "everywhere"; sort: "asc" | "desc" };
export type ProfilePageTab = "general" | "skills" | "connections" | "memory";
/** The Library page's sections. */
export type LibraryTab = "files" | "saved" | "skills" | "memory";
/** The Connections page's sections: the apps a click connects, and the servers they become. */
export type ConnectionsTab = "apps" | "servers";
/** The Settings page's tabs, in rail order — the store holds which one is showing so an opener can land
 *  on one (the browser pane's "Browser settings" opens Sign-ins). `settings-index.ts` owns their order
 *  and headings. */
export type SettingsPageTab = SettingsTab;

/** Sessions are never created through a sheet (W3): "+"/⌘N/palette create one instantly and every
 *  choice lives on the prompter's chips. What remains here is genuinely form-shaped. */
export type Sheet =
  /** Space settings retired from this union (Plan 12 W3): a space is a PAGE now — a `space-page` item
   *  in the layout, opened via `openSpacePage` — not a modal. */
  | { kind: "new-space" }
  /** Plan 27 Phase 2: a profile of its own — name, icon, colour. */
  | { kind: "new-profile" }
  /** Removing a worktree: the one destructive confirm in Plan 7, which must name what would be lost
   *  and pass an acknowledgement it re-read at the moment of confirming (W3). */
  | { kind: "remove-worktree"; environmentId: string }
  /** A worktree with a name and the branch it starts from; Create lands in a new session there. */
  | { kind: "new-worktree"; spaceId: string }
  /** A checkout's checkpoints, and the confirm for restoring one (W4). One sheet in two states: the
   *  list, and — once `selected` is set — the confirmation naming exactly what restoring would cost. */
  | { kind: "checkpoints"; environmentId: string; sessionId: string | null }
  /** Realm's log of every proxied MCP call (W7), global across spaces/sessions — see `openActivity`.
   *  Opened from McpSection ("Activity") or the palette ("MCP Activity"); replaces whatever sheet was
   *  open (the one-slot ruling — see the sheet-plumbing note above), including space settings itself. */
  | { kind: "activity" }
  /** This version's notes: opened once after an update, and from the rail or Help (WhatsNewSheet). */
  | { kind: "whats-new" }
  /** Plan 22: start a lecture (title prompt), wrap one up (pick which), import Plynn recordings. */
  | { kind: "new-lecture" }
  /** The ways to add a computer sessions can run on, from the machine chip's "Add a computer…".
   *  With `hostId`, the window opens on that computer's setup. */
  | { kind: "add-computer"; hostId?: string; name?: string }
  /** Edit computer: what is true of it now, and what its driver lets change. */
  | { kind: "edit-computer"; hostId: string; remove?: boolean; hostKey?: boolean }
  /** The ask before a session goes to a computer whose Realm does not match this Mac's: `realm` is
   *  what `computers.version` said of it. */
  | { kind: "computer-older"; sessionId: string; hostId: string; name: string; realm: ComputerRealm }
  /** Cloning a repo on the session's computer, from the project chip: `source` is this space's own
   *  repo, cloned at once; without it the window asks for an address. */
  | { kind: "clone-repo"; sessionId: string; hostId: string; name: string; source?: CloneSource }
  | { kind: "wrap-up-lecture" }
  | { kind: "plynn-import" }
  /** One plan out of a session's summary, named by the session that proposed it and the plan's own
   *  id. Read live for the same reason: a plan the agent revises while the sheet is open should show
   *  the revision, not the snapshot that was taken when the row was clicked. */
  | { kind: "session-plan"; sessionId: string; planId: string }
  /** A session as a web page: what the page includes, its size, and Save (share/ShareSheet.tsx). */
  | { kind: "share-session"; sessionId: string }
  /** Moving a started session to `to`: what goes with it, what stays, and when (MoveSheet.tsx). */
  | { kind: "move-session"; sessionId: string; to: MoveTarget }
  /** New teammate in a space, or — with `id` — the same sheet editing that one (TeammateSheet.tsx). */
  | { kind: "teammate"; spaceId: string; id?: string };

export type AppState = TeammatesSlice & NotebooksSlice & {
  /** False until `boot()` has finished once. */
  booted: boolean;
  /** Latched at boot. An import can create spaces while setup is still open. */
  onboardingPending: boolean;
  onboardingSessionId: string | null;
  /** Whether first run took Get started's short path, so Ready lists only the steps it walked. */
  onboardingGuided: boolean;
  /** The steps setup walked, so the first session's sidebar lists exactly those. */
  onboardingSteps: readonly string[] | null;
  /** Where an unfinished setup was left, read at boot: the step, and whether "Choose each step" took it there. */
  onboardingStep: OnboardingStep | null;
  /** Whether setup's space works in a folder the person chose, rather than one Realm made. */
  onboardingFolderPicked: boolean;
  /** Set once the setup sidebar has given way to the space's own: on the first send, or on going
   *  anywhere else. It does not come back in this window. */
  onboardingFolded: boolean;
  /** The newest conversation setup's import has brought over so far, for "Pick up where I left off". */
  importLatest: BroughtOver | null;
  phoneCard: PhoneCard | null;
  profiles: Profile[];
  /** The profile this window shows (Plan 27). Every space of it is loaded at once — its items,
   *  sessions, checkouts and projects — and nothing unloads as the focus moves between them. Switching
   *  it (`selectProfile`) is the one switch left, and a deliberate one. Persisted; a window main bound
   *  to a profile opens on that one (`Api.boundProfileId`). */
  activeProfileId: string | null;
  /** All spaces across profiles, in user sort order. */
  spaces: Space[];
  /**
   * The current space, DERIVED: the space of the session in focus — the pane with the keyboard, or
   * the session whose side pane has it — else the one last made current in this profile, else its
   * first. It is where a new session or terminal goes when none was named, and nothing loads or
   * unloads when it changes. Never set directly; `selectSpace` changes it by opening something.
   */
  activeSpaceId: string | null;
  themePref: ThemePref;
  /** The palette each face wears. Orthogonal to `themePref`, which says only WHEN to switch faces:
   *  a palette cannot move the mode, because each slot is offered only palettes that have its face
   *  (see `paletteFor`). */
  themeNames: ThemeSelection;
  /** Per-palette, per-face colour edits, merged into the palette's seeds before derivation — so a
   *  moved background gets the same surface ladder and the same contrast correction a vendored one
   *  does, rather than a raw value written past the machinery. */
  themeOverrides: ThemeOverrides;
  /** Themes imported from VS Code colour files (`themes.list`). Held so the picker can offer them;
   *  `setCustomThemes` is what makes their names actually resolve. */
  customThemes: StoredTheme[];
  /** Google Fonts families downloaded into `~/Realm/fonts`. */
  installedFonts: InstalledFont[];
  /** Families installed on this Mac (`queryLocalFonts`). Empty where the API is missing or refused —
   *  an extra source of choices, never a dependency of the picker. */
  localFonts: string[];
  /** The Google Fonts catalog, fetched only when the picker asks for it: it is two thousand entries
   *  and a 2.7MB download, and most launches never open that list. Null = not asked yet. */
  fontCatalog: CatalogFont[] | null;
  /** The ink ramp's spread. Floored by the derivation at every setting, so this is a preference and
   *  never a legibility risk. */
  contrast: number;
  /** Which type faces the app wears. Not per palette — a face is a fact about reading, not about
   *  One Dark. */
  fonts: FontPref;
  /** The sidebar's opacity over the macOS vibrancy material, 55–100 (`GROUND_ALPHA_RANGE`, whose
   *  floor is where the nav labels start washing out). Persisted on every platform — a preference
   *  set on a Mac should survive opening the same home somewhere without a material, and come back
   *  unchanged. */
  groundAlpha: number;
  /** The panes' opacity over the same material, 84–100 (`PANE_ALPHA_RANGE`, whose floor is where body
   *  text would fall under WCAG AA over the worst desktop). Its own control since Plan 26. */
  paneAlpha: number;
  /** Settings ▸ Appearance ▸ Reduce motion. "system" follows the Mac; "on" and "off" override it by
   *  changing what the window reports for `prefers-reduced-motion` (see `@realm/contracts` motion). */
  reduceMotion: ReducedMotionPref;
  /**
   * Keep the decorative motion off, always.
   *
   * Measured, not guessed (`apps/desktop/scripts/power-audit.mjs`): with every CSS animation stopped
   * the window costs about 1% of a core, and with them running it costs half of one PER PANE — most
   * of it the spinner orb's forty dots and the status pings, which never stop while an agent is
   * working. On a laptop away from power that is the difference the battery actually feels.
   *
   * Off by default. The motion is part of how the app reads, and a person who wants it back should
   * not have to find out it was taken away.
   */
  lowPower: boolean;
  /** Which background a new session shows (`ui.background`): `off`, `shuffle`, a gallery id or
   *  `mine:<id>`. Unset is the default look, so a home that never chose gets it. */
  background: string;
  /** Whether a background that can move does (`ui.backgroundMotion`). On by default. */
  backgroundMotion: boolean;
  /** The effect every background is printed through (`ui.backgroundEffect`). Dither unless the row
   *  names another. */
  backgroundEffect: EffectChoice;
  /** Whether your own messages keep the theme's solid bubble (`ui.themeBubble`) rather than the
   *  see-through one on the prompter's ground. Off by default: see-through. */
  themeBubble: boolean;
  /** The session prompter's layout (`ui.prompterLayout`). One row, under unless the row names another. */
  prompterLayout: PrompterLayout;
  /** What a fresh prompter shows under the ask box (`ui.home`). Plain unless the row names another. */
  home: HomeChoice;
  /**
   * Whether the window has the user's attention right now.
   *
   * Not a preference — the window's own focus, tracked so that decorative motion can stop while
   * nobody is looking at it. An agent working for an hour while its person is in Xcode used to cost
   * the same as one being watched.
   */
  windowActive: boolean;
  /** Whether the playful bits run. Top-level rather than inside `settingsPrefs` for the reason the
   *  notification switches are: the transcript and the model picker read it on every render, and
   *  `settingsPrefs` stays null until someone opens Settings. */
  easterEggs: boolean;
  /** Whether the konami palette has been earned. Survives `easterEggs` going back off. */
  konamiUnlocked: boolean;
  /** The friend packs this Realm has been given the words for. Empty for everyone who has not been
   *  told one, which is everyone by default — the packs ship sealed. */
  eggPacks: UnlockedEggPack[];
  submitKey: SubmitKey;
  /** Whether the prompter is the rich box, which turns markdown into formatting as it is typed
   *  (Settings ▸ General ▸ Format as you type). Off, the plain textarea. */
  formatAsYouType: boolean;
  /** What a message typed during a running turn does. Top-level rather than inside `settingsPrefs`
   *  for the reason the notification switches are: the prompter reads it on every keystroke, and
   *  `settingsPrefs` stays null until someone opens Settings. */
  midTurnMode: MidTurnMode;
  /** Sidebar hidden, its toggle moved to the top rail. The toggle is rendered in BOTH states —
   *  a collapse with no way back is a trap — which is why this is one boolean and not a mode. */
  sidebarCollapsed: boolean;
  /** The side panel put away by the toggle at the window's top right: every tab stays open —
   *  mounted, a browser's page and an agent's hold on it included — and the panel is not drawn, so
   *  the main panes take its width. Persisted, as the window's other arrangements are. */
  sidePanesHidden: boolean;
  /** The session put away by the toggle left of that one: the side panel takes the window's width and
   *  the session rides along as a pill at its foot. Only means anything while the panel is beside
   *  the panes; not persisted, so a window always opens with its session in view. */
  sessionHidden: boolean;
  /** The pane host's box, as it last measured itself: the room the main panes and the panel share,
   *  which is what decides whether a split is offered and where the panel stands (`view-room.ts`).
   *  Null until measured — and in jsdom, where everything fits. */
  viewRoom: Room | null;
  /** How many times the person has toggled the sidebar — its button, ⌘B — this window. The toggle is
   *  the one change to the column that is drawn moving; the shell reads this across a change in
   *  `sidebarCollapsed` to tell it from navigation, which takes effect at once (App.tsx, `useSidebarCut`). */
  sidebarToggles: number;
  /** The column's width in pixels, inside SIDEBAR_WIDTH's range. Top-level because the shell paints
   *  it and the handle inside the sidebar writes it. */
  sidebarWidth: number;
  /**
   * Whether a session's file browser lists a folder as rows or lays it out as cards.
   *
   * One answer for the whole app, not one per session or per folder: it is a statement about how
   * this person likes to look for a file, and a layout that changed as they moved between sessions
   * would be one they had to keep re-choosing. Persisted, because a choice that reverts to rows
   * on every launch is a chore rather than a preference.
   */
  filesView: FilesView;
  /** The Library's grid or rows (`SETTING_LIBRARY_VIEW`); tiles unless the person chose rows. */
  libraryView: FilesView;
  /** The documents home's rows or cards (`SETTING_DOCUMENTS_VIEW`); rows unless the person chose cards. */
  documentsView: FilesView;
  /** Bumped each time this window adds files to the Library, takes them out, or puts them back. A list
   *  of the Library's files already on screen — the page's own, the documents pane's home under it —
   *  asks again when it moves. */
  libraryRevision: number;
  /**
   * The space strip sorts by activity instead of the order you last dragged it into.
   *
   * "Activity" is `spaceActivity`'s own answer: a space with a session waiting on a permission
   * outranks every timestamp, and otherwise it is whichever space a session last moved in. Turning
   * this off does not lose the dragged order — it was never touched, only not read from — so the
   * strip picks up exactly where it was left.
   */
  sidebarActivityOrder: boolean;
  // ——— Plan 27: the sidebar's own remembered choices (one block; nothing else in this file is the
  //     sidebar's). Read by `hydrateSidebarPrefs` when the sidebar mounts, so boot is untouched. ———
  /** Which lens the sidebar's list wears: the space on screen, or every session of the profile by time
   *  (`ui.sidebarLens`). */
  sidebarLens: "spaces" | "recent";
  /** What the space's sessions are grouped by under the column's title (`ui.sidebarGroupBy`). */
  sessionGrouping: SessionGrouping;
  hydrateSidebarPrefs(): Promise<void>;
  setSidebarLens(lens: "spaces" | "recent"): Promise<void>;
  setSessionGrouping(grouping: SessionGrouping): Promise<void>;
  /** Which side of a space's Sessions | Scheduled switch is showing, by space (`ui.sidebarSides`).
   *  Only Scheduled is written down; a space with no entry shows Sessions. */
  sidebarSides: Readonly<Record<string, "scheduled">>;
  setSidebarSide(spaceId: string, side: "sessions" | "scheduled"): Promise<void>;
  /** The session sections folded in the sidebar, as `<spaceId>/<name>` (`ui.sidebarSectionsFolded`),
   *  as a teammate group's fold is kept. */
  sectionsFolded: readonly string[];
  setSectionFolded(spaceId: string, name: string, folded: boolean): Promise<void>;
  /** File a session's row under a section of its space, or back in the plain list with null. */
  setItemSection(itemId: string, section: string | null): Promise<void>;
  /** Rename a section across its space, or remove it with null: its sessions go back to the plain
   *  list and none is deleted. A fold follows the name. */
  renameSection(spaceId: string, from: string, to: string | null): Promise<void>;
  /** A space whose Schedule a task sheet the Schedules page opens on next, from the sidebar's "+"
   *  on its Scheduled side. The page takes it and clears it. */
  scheduleTaskFor: string | null;
  scheduleTaskIn(spaceId: string): void;
  takeScheduleTask(): string | null;
  /** The space whose name the column's title is being edited for, from a tile's Rename… or the
   *  title's own menu. Null when nothing is being renamed. */
  renamingSpaceId: string | null;
  renameSpaceInColumn(spaceId: string | null): void;
  // ——— end Plan 27 ———
  /**
   * Whether deleting something asks first.
   *
   * On by default, because a delete here is not a close: the object goes, and nothing in the app
   * brings it back. Off is for someone who deletes often enough that the second click has stopped
   * being a question and become a keystroke they spend — at which point the guard is costing them
   * real time and protecting nothing, since a guard you answer without reading is not one.
   *
   * Scope is the two-step "Really delete?" on an ITEM and on a schedule. It does not reach the
   * confirms that are not deletes — removing a split keeps its panes, discarding a quick chat
   * throws away a draft — nor the ones that spell out a named object and offer an explicit Cancel.
   */
  confirmDelete: boolean;
  /** The items of every space of the active profile the window has read (`heldSpaces`), archived ones
   *  included (the space's own lists show those apart). Each space's slice is refreshed on its own
   *  `items.changed`. */
  items: Item[];
  /** The spaces of the active profile whose items, sessions, checkouts and projects the window holds.
   *  Boot reads the space it lands in; another is read the first time the window goes to it. */
  heldSpaces: string[];
  /** The window's one view (contracts/view.ts): the main panes, the one side panel beside them with
   *  every on-screen session's tabs, the tabs of the sessions not on screen, and the panel's share of
   *  the room. Null before boot. The source of truth; `layout` mirrors it. Persisted per profile
   *  (`ui.view:<profileId>`), which is per window. */
  view: WindowView | null;
  /** The view's layout, mirrored on every write (see `writeView`). Its own field so every reader that
   *  only ever wanted "what is on screen" — the pane host, the sidebar glyph, focus, the hotkeys —
   *  reads one tree. Never set alone. */
  layout: Layout | null;
  /**
   * Browsers an agent opened this run while none of its session's chain was on screen — kept in that
   * session's side pane off screen (`view.sidePanes`) and MOUNTED hidden all the same, by the shell.
   * A browser's native view exists only while a pane holds it, and one that never had a pane is a page
   * the agent that just opened it cannot drive. In memory only: after a relaunch the agent's turn is
   * over, and the tab comes back with its session.
   */
  offscreenBrowsers: string[];
  /** Items across every space (palette search); refreshed when the palette opens. */
  allItems: Item[];
  /** Agent of the last session created or switched to, persisted across launches; null until one exists
   *  (then instant-create falls back to FALLBACK_AGENT). */
  lastAgentKind: AgentKind | null;
  /** The model of the last message sent on each agent kind (`SETTING_LAST_MODELS`). A kind absent
   *  from it has never been sent on, and starts on its harness's default. */
  lastModels: Partial<Record<AgentKind, string | null>>;
  /** Arms the inline rename of the pane showing this item (palette → PanelBar seam). */
  renamingItemId: string | null;
  /** The leaf pane that has focus (pane clicks, open/split target). Reset to the first leaf whenever the
   *  layout no longer contains it. */
  focusedLeafId: string | null;
  /**
   * Where "new since you were here" is drawn, per session, FROZEN at the moment the pane opened.
   *
   * Frozen because the alternative is a line that runs away from you: stamping `seen_seq` as you read
   * and re-reading it on every event would keep pushing the rule to the bottom, so it would never mark
   * anything. This is captured once, from the value stored before this open, and stays put until the
   * pane is opened again.
   *
   * Absent for a session opened for the first time (nothing was missed) and for one already caught
   * up — in both cases there is no line to draw.
   */
  newSinceSeq: Record<string, number>;
  /** Per-pane back/forward trails, keyed by leaf id (see `PaneHistory`). Written in exactly one place —
   *  `writeView`, which reconciles it against the layout on every structural write — plus the two
   *  explicit actions (`navigateInPane`, `stepPaneNav`) and the item prune in `refreshItems`. */
  paneHistory: PaneHistory;
  /**
   * Where the window has been, across spaces — what Go back and Go forward step through (see
   * `WindowTrail`). Recorded from one place, a subscription to every write, so no path that moves the
   * keyboard has to remember to: a compound move (a profile switch, opening a session of another
   * profile) holds the recording until it lands and is one stop, not its halfway points. NOT persisted,
   * for the reason the pane trails are not: it is the trail you walked in this sitting.
   */
  windowTrail: WindowTrail;
  /**
   * The session that should have the keyboard once its pane is up, as a pulse (`n` grows) — set when
   * a session is opened from a list of sessions rather than from its own pane, so the hand that
   * clicked can type at once. The pane takes it (SessionPane); a card already holding the keyboard
   * there — a permission waiting for an answer — keeps it.
   */
  keyboardFor: { sessionId: string; n: number } | null;
  /** The pane took (or declined) the keyboard it was handed: the request is spent, so a later remount
   *  of the same pane can never pull the caret back out of wherever the person has put it since. */
  keyboardTaken(n: number): void;
  /** The projects of every space of the active profile. */
  projects: Project[];
  /** The checkouts of every space of the active profile, by id — what tells the prompter a session
   *  is in a worktree. Sparse by design: a space that has never run anything has none until one is
   *  created. Filter by `spaceId` for one space's. */
  environments: Record<string, Environment>;
  /** What the foot of the window is saying — newest last, at most `TOAST_LIMIT` (toasts.ts). A failed
   *  `run` lands here, and so does every receipt that used to draw a notice of its own. */
  toasts: Toast[];
  /** The strip a browser view gives up at the window's foot while the toasts or the approval popups
   *  have nowhere else to stand (`placeToastStack` found no clear spot), in window px — the two
   *  together when both ask. Null almost always. */
  toastReserve: Rect | null;
  /** The element picker over Realm's own window, while it is up (app-pick/): the session whose prompter
   *  a pick goes to. Null almost always. */
  appPick: { sessionId: string } | null;
  /** Socket health, mirrored from RpcClient.onStatusChange. "reconnecting" shows the banner;
   *  "offline" is the client having given up, and the banner offers a restart. */
  connectionState: "connected" | "reconnecting" | "offline";
  /** The user's keymap as the server last reported it, or Realm's defaults until it answers. Held
   *  here rather than in `App` alone because anything that PRINTS a shortcut has to read the same
   *  list the handler reads — a hardcoded `⌘T` in a menu becomes a lie the moment someone rebinds it. */
  keybindings: readonly Keybinding[];
  paletteOpen: boolean;
  /** The last thing a documents pane was asked to do from outside it — ⌘P's "search here", a line to
   *  show — numbered so asking twice is two asks. Held here rather than sent to the pane because the
   *  pane may not exist yet when it is asked: the open that makes it is the same gesture. */
  documentsAsk: DocumentsAsk | null;
  /** The space overview (⌘⇧Space): every space across every profile, sectioned. Its own flag rather
   *  than a `Sheet`, for the same reason `paletteOpen` is — it must toggle from its own hotkey while
   *  open, which an `!overlayOpen` clause would forbid. */
  spacesOpen: boolean;
  /** profileId → the space last current in that profile, THIS RUN: the current space's fallback when
   *  no session has focus. A restart starts from the saved one (`SETTING_ACTIVE_SPACE`). */
  lastSpaceByProfile: Record<string, string>;
  sheet: Sheet | null;
  /** Every visible browser view's rect, reference-stable between real changes (W2). */
  browserRects: BrowserRect[];
  /** How many modals are up (`useModalLayer`). While any is, every browser pane shows a still of its
   *  page in place of its view, so the modal's scrim dims the page with the rest of the window. */
  modalLayers: number;
  /** W4: recent settled agent actions per browserId (ring, newest last, `BROWSER_ACTIONS_MAX` deep) —
   *  the pane chrome's ticker. Kept across space switches like sessionStatus: broadcasts fire for
   *  every space and a ticker that forgets on switch would lie by omission. */
  browserActions: Record<string, BrowserActionTick[]>;
  /** W4: browserIds an agent act/batch step is CURRENTLY in flight on — the "agent is driving" dot
   *  on the sidebar row and pane chrome. Every set is cleared by the matching settle broadcast. */
  browserDriving: Record<string, boolean>;
  /** terminalIds an agent is CURRENTLY typing into, from `terminal.driving`. The terminal half of
   *  the field above and deliberately its twin: an agent typing into a pty and an agent clicking in
   *  a page are one event to a person watching, and the pane chrome draws them with one idiom. */
  terminalDriving: Record<string, boolean>;
  /** Live machine state by machineId (Plan 25 W3), from `machine.status`. Absent means `off`, which
   *  is the only thing that is true about a machine nobody has connected to. */
  machineState: Record<string, MachineState>;
  /** The goal each session is pursuing, by session id, from `goal.changed`. Absent means none, which
   *  is every session until someone runs `/goal`. */
  goals: Record<string, Goal>;
  /** Live simulator state by simulatorId, from `simulator.status`. Absent means `off` — a pane
   *  nobody has pointed at a device yet, which is what the side pane's Simulator makes. */
  simulatorState: Record<string, SimulatorState>;
  /** Which machines are currently swallowing Realm's own shortcuts (Plan 25 W3). Absent is off,
   *  which is the default and the answer for every machine nobody has turned it on for. Renderer
   *  state, never persisted: a grab is about the keyboard in front of you right now. */
  machineGrab: Record<string, boolean>;
  /** An image being fetched for a machine (Plan 25 W5), keyed by machine id. Absent means there is
   *  none — which is every machine most of the time, and is why this is a map rather than a field. */
  machineImageProgress: Record<string, MachineImageProgress>;
  /** How each machine's screen is sized (Plan 25 W7). Absent is `fit`, which is the default and the
   *  answer for every machine nobody has changed it for. Renderer state: a scale is about the pane
   *  in front of you, not about the machine. */
  machineScale: Record<string, "fit" | "actual">;
  /** The sessions of every space of the active profile, by id — plus the quick chat's and a peek's,
   *  which may be another profile's. */
  sessions: Record<string, Session>;
  /** Statuses across spaces: seeded by refreshAllSessions, kept current by session.status broadcasts
   *  (which fire for every space) — entries survive space switches. */
  sessionStatus: Record<string, SessionStatus>;
  /** The last thing each session was seen DOING, folded out of the `session.event` broadcast — what
   *  a sub-agent's card in its lead's Agents tab draws under its task. One entry per session, newest
   *  answer only, and only for sessions that have done something since this window connected: a line
   *  nobody has heard yet is absent rather than invented (`session-activity.ts`). Never persisted. */
  sessionActivity: Record<string, SessionActivity>;
  /** The latest checklist received by this window, even when the child transcript is closed. */
  sessionPlanProgress: Record<string, DelegatedProgress>;
  /** Messages waiting for a session's current turn to end, oldest first, from `session.queue`. The
   *  key is dropped when a queue empties, so a session with nothing waiting holds nothing here. */
  sessionQueues: Record<string, QueuedPrompt[]>;
  /** What each session's running turn went out on, beside its queue (`session.queue`'s `turn`): held
   *  only while something is waiting, since only a queued row reads it. */
  queueTurns: Record<string, QueueTurn>;
  /** Where a move asked for with "Move after this turn" goes, while it waits for the turn to end:
   *  the server's queue `move` with no step yet, from `session.queue` and `sessions.queued`. The
   *  prompter's queue says so and can call it off. Dropped once the move starts, ends or is cancelled. */
  pendingMoves: Record<string, MoveTarget>;
  /** The turns the reader saved in each session, as their prompts' event seqs, from `sessions.saved`
   *  and kept current by `session.saved`. A session not read yet holds nothing here. */
  savedTurns: Record<string, number[]>;
  /** Bumped whenever any session's saved turns change — what the Library's Saved list re-reads on. */
  savedTurnsRev: number;
  /** The prompt a session should be opened AT, as a pulse (`n` grows) for its track to take: a saved
   *  turn clicked in the Library. Spent by `promptTaken`, like `keyboardFor`. */
  promptFor: { sessionId: string; seq: number; n: number } | null;
  /** What each provider last said about the account's plan quota, one row per agent kind. Seeded by
   *  `refreshPlanLimits` and kept current by `limits.changed`. Empty until the first read: a row
   *  invented here would be a quota figure nobody reported. */
  planLimits: PlanLimits[];
  /** sessionId → spaceId for EVERY known session. session.status broadcasts carry only a sessionId;
   *  this map is what lets an inactive space's strip button wear its badge. */
  sessionSpace: Record<string, string>;
  /**
   * When each session's STATUS last moved, by session id — how long Needs you has been waiting on it.
   *
   * Kept beside `sessionSpace` rather than read off `sessions`, and for the same reason that map
   * exists: `sessions` holds only the ACTIVE space's rows, while the sidebar reads every space in the
   * profile. Seeded from `listAllSessions` at boot and kept current by the status broadcasts. Not an
   * order: opening a session can move its status, and a row must not move for being opened.
   */
  sessionUpdatedAt: Record<string, number>;
  /**
   * When each session's conversation last moved, by session id (`Session.activityAt`) — what every
   * list of sessions, and "Sort by activity", is ordered by.
   *
   * Seeded with `sessionUpdatedAt`, and moved by a prompt going out (stamped as it is sent, so the row
   * comes up at once), a prompt or a reply arriving, and a turn settling. Never by selecting, reading,
   * a status the session passes through on a resume, or any other write to its row. Never backwards.
   */
  sessionActivityAt: Record<string, number>;
  /**
   * When each live session's current TURN began, by session id: the sidebar's Running clock.
   *
   * Not `sessionUpdatedAt`, which moves on every status change: a turn that stops on a permission and
   * goes on once it is answered is still one turn, and its clock must not start again at the answer.
   * Stamped as a session starts working from rest, kept through `waiting_permission`, and dropped when
   * the turn settles. A session already working when the window read the list has no moment heard
   * here, and no entry: the Running tray shows no clock for it rather than a guess.
   */
  sessionTurnSince: Record<string, number>;
  /**
   * How far each session's log has been written (`last`) and read (`seen`), exactly, as this window has
   * heard: every persisted event moves `last`, every read mark moves `seen`.
   *
   * Kept out of `sessions` and `allSessions` because those are what the sidebar derives its rows from,
   * and a counter that moves per event in them made every event re-derive every row of every space
   * (perf review, renderer finding 2). Those rows' own `lastEventSeq` and `seenSeq` are moved only
   * when what is read off them changes: whether it is unread (`isUnread`, `runUnread`) and whether it has
   * run at all. Read the exact counts with `sessionCounts`.
   */
  sessionSeq: Record<string, { last: number; seen: number }>;
  /**
   * Every session in the home, as a row — what the sidebar draws a session of ANOTHER profile from.
   *
   * `sessions` holds only the window's profile's rows, and the maps above hold one fact apiece; a row
   * for a session elsewhere needs its title and its read mark as well. Seeded by the same
   * `listAllSessions` that seeds those maps, and kept current by what this window already hears for
   * every space: a persisted `session.event` moves `lastEventSeq` on (`applySessionEvent`), and every
   * row the server answers a write with lands here too (`mergeSession`).
   */
  allSessions: Record<string, SessionListRow>;
  /** Transcripts by session id: the ones something on screen holds (`holdTranscripts`), and a few let
   *  go lately (`TRANSCRIPT_GRACE_MS`). A session not here takes no events; an open reads it again. */
  transcripts: Record<string, TranscriptEntry>;
  /** The fetched slice of the GLOBAL notifications feed (W5), newest first — what a clicked toast is
   *  looked up in. Empty until a click needs it; broadcasts prepend surfaced rows once it is held. */
  notifications: Notification[];
  /** The whole feed's unread count, applied VERBATIM from `notifications.list`/`notifications.changed`
   *  — never derived by counting `notifications`, which only holds the pages fetched so far. One
   *  derivation site (the server's store), one number everywhere. */
  notificationsUnread: number;
  /** Whether the feed is allowed to reach the OS — toasts and the dock badge (`NOTIFICATIONS_DESKTOP_KEY`,
   *  default-on). Held HERE rather than inside `settingsPrefs` because it is needed from the moment
   *  the first broadcast can arrive, and `settingsPrefs` stays null until the Settings page mounts —
   *  a toast that only worked after a visit to Settings would be a toast that does not work. */
  desktopNotifications: boolean;
  /** Whether a toast main actually posted also plays a cue, and how loud (0…1). Held out beside
   *  `desktopNotifications`, and for the reason given there. */
  soundCues: boolean;
  /** Settings ▸ Notifications ▸ Approval popups (`NOTIFICATIONS_APPROVAL_POPUPS_KEY`): whether a
   *  request whose card is not on screen gets a card in the window's corner. Read at boot, because
   *  the first request can arrive before anyone opens Settings. */
  approvalPopups: boolean;
  /** The request the approval stack has in front, which ⌥⌘↵ answers. Null when the stack is empty
   *  or off. */
  approvalFront: { sessionId: string; spaceId: string; requestId: string; kind: "permission" | "open" } | null;
  /** Where notifications are relayed beyond this Mac (`NOTIFICATIONS_IMESSAGE_KEY`,
   *  `NOTIFICATIONS_SLACK_WEBHOOK_KEY`). Empty strings mean nowhere, which is the default. */
  notificationRelay: { imessage: string; slackWebhook: string };
  /** Whether those moments also go to paired phones as pushes (`NOTIFICATIONS_IPHONE_KEY`). On unless
   *  someone switched it off: pairing a phone was the opt-in. */
  iphoneNotifications: boolean;
  /** Realm Mobile (Plan 28) as `remote.status` last answered and `remote.changed` keeps it: the link to
   *  the relay, the paired phones and any open pairing window. Null until Settings first reads it. */
  remote: RemoteStatus | null;
  /** Why the last `remote.status` read failed, for the Devices page to say; null once one lands. */
  remoteError: string | null;
  /** A phone that proved it holds the code and waits on the owner's answer (`remote.pairRequest`).
   *  Held until it is answered, or until its pairing window closes — and never let go because a sheet
   *  showing it was put away, which would leave the phone waiting on a question nobody can see. */
  pairRequest: PairRequest | null;
  soundVolume: number;
  /** What the probes last said, one row per agent. Mostly a whole `agents.probe`, but `probeAgent`
   *  upserts single rows into it, so a kind missing from it is not yet known to be missing — that
   *  is what `agentsProbed` is for. */
  agentProbe: AgentProbe[];
  /** A whole probe has answered at least once, so a kind it did not report is not on this Mac. */
  agentsProbed: boolean;
  /** Per-agent install/update situation. Empty until something asks; the engines list and the
   *  install card both read it, and neither may block on it. */
  cliStatus: CliStatus[];
  /** What the last "Check for new models" turned up. Null until one has run; an empty `added` is a
   *  real answer ("nothing new"), which is why this is not just an array. */
  modelCheck: { at: number; added: { kind: AgentKind; id: string; label: string }[] } | null;
  /** The install or update running (or just finished) for each kind, keyed by kind rather than by job
   *  id because that is how every reader asks: "is this row busy, and what did it say". */
  cliJobs: Record<string, CliJob>;
  /** The latest space-less sign-in per agent (`agentSignIn.*`), as the server last reported it. */
  agentSignIns: Partial<Record<AgentKind, AgentSignIn>>;
  /** Every agent CLI's accounts (`accounts.list`), and the latest sign-in of each one by its id. */
  accounts: Account[];
  accountSignIns: Record<string, AgentSignIn>;
  /** The Settings page's App-tab preferences (Plan 12 W6), read from the server's settings rows:
   *  which notification categories are switched OFF (`NOTIFICATIONS_DISABLED_KEY` — default-on
   *  polarity, matching the service), and the permission mode new sessions start in
   *  (`DEFAULT_PERMISSION_MODE_KEY`). Null until the page first loads them — the page fetches on
   *  mount, and a null renders as loading rather than as every-toggle-on lies. */
  /** `quickChatModel` is the stored value as read; `quickChatModelOf` says what it means. */
  settingsPrefs: { disabledCategories: NotificationCategory[]; sessionDoneWhen: SessionDoneWhen; defaultPermissionMode: string; quickChatModel: unknown } | null;
  /** Canonical model keys the user has starred (`MODEL_FAVORITES_KEY`), for the model picker's
   *  favourites tab, its favourites-first ordering and its 1…9 shortcuts. Empty rather than null
   *  before it loads: unlike the settings page, an unstarred picker is a perfectly honest picker,
   *  so there is nothing to hold back while the read is in flight. */
  modelFavorites: string[];
  /** What each harness last said about fast mode, per agent and requested model
   *  (`MODEL_FAST_SUPPORT_KEY`, keyed by `fastSupportKey`) — how a session that has not started yet
   *  can offer the switch. The server writes it; this only mirrors it. */
  fastSupport: Record<string, boolean>;
  /** The reasoning levels each harness said a model takes (`MODEL_EFFORTS_KEY`), filed the same way —
   *  what a session's effort control offers before its own harness has answered. */
  effortSupport: Record<string, string[]>;
  /** The model each harness last ran un-pinned (`MODEL_DEFAULTS_KEY`): its CLI's default, by `defaultModelKey`. */
  modelDefaults: Record<string, string>;
  /** The model catalog, keyed by canonical model key — what the picker's detail pane reads for a
   *  model's price, context window and reasoning efforts. Empty before the first load AND on a dead
   *  network, which are the same thing as far as the picker is concerned: rows render without
   *  prices rather than waiting for them. */
  modelInfo: Record<string, ModelInfo>;
  /** The Permissions tab's TCC rows, exactly as main's prompt-free probe reported them; null until
   *  the tab first probes. Never synthesised client-side — a row with no probe basis says so. */
  tccRows: TccRow[] | null;
  /** Enrolled sign-ins of `credentialsProfileId`; null until first load. Metadata only — see
   *  `credentialList`. */
  credentials: BrowserCredential[] | null;
  credentialStatus: CredentialStatus | null;
  /** Passkeys Realm holds for `credentialsProfileId`; null until first load. Metadata only — the
   *  private key has no field to travel in, here or anywhere the renderer can reach. */
  passkeys: Passkey[] | null;
  /** Whose sign-ins and passkeys `credentials` and `passkeys` are — they are a profile's own, and a
   *  list read for one profile must never be shown as another's. */
  credentialsProfileId: string | null;
  /** The loaded profile's unlock policy (`credentialsProfileId`'s), or null before it loads. */
  unlockPolicy: UnlockPolicyStatus | null;
  /** The `mac` CLI's access, exactly as `mac doctor` reported it through main; null until the
   *  Permissions tab first asks. Never synthesised client-side: an audit that could not run comes
   *  back with every row `unknown`, which is what "we don't know" looks like. */
  macAccess: MacAccessStatus | null;
  /** The capability whose macOS dialog is up right now (a "Grant all" run walks these one at a
   *  time), or null. Drives the row spinner AND the interlock that stops a second prompt racing the
   *  first — macOS shows one consent dialog at a time, and two in flight lose an answer. */
  macGranting: string | null;
  /** Computer control's grants; null until the Permissions tab first asks. */
  computerAccess: ComputerAccessStatus | null;
  /** The row whose macOS dialog is up right now, or null — the same one-dialog-at-a-time interlock
   *  the mac rows need, for the same reason. */
  computerRequesting: string | null;
  /** The row sent to System Settings and not yet switched on: the page polls while it is set, so the
   *  row turns to Granted by itself when the user comes back. */
  computerAwaiting: string | null;
  /** The ids a "Grant all" run still has to reach, so the page can say "3 of 11" honestly rather
   *  than showing an unattributed spinner. Empty when no run is in flight. */
  macGrantQueue: string[];
  /** The Updates row's state (Plan 15 W1), exactly as main's gated updater reported it; null until
   *  the App tab first asks. A disabled state renders its reason — never a dead button. */
  updateStatus: UpdateStatus | null;
  /** Sessions open in windows of their own (main's `window:session-windows`): no pane of them here,
   *  and a click on one brings its window forward. */
  sessionWindows: string[];
  /** The session this window holds alone, when it is a session window; else null. */
  windowSession: string | null;
  /** Composer drafts by session id — store-owned so layout reshapes/pane remounts never lose typed
   *  text (A-M9). Never persisted; dropped when the session's item is deleted. */
  drafts: Record<string, string>;
  /** Pending attachments by session id. Store-owned for exactly the reason drafts are: they are part of
   *  the draft, and a pane remount must not silently drop the file the user just dragged in. Cleared by
   *  a successful send, and with the session's item. */
  pendingAttachments: Record<string, PickedAttachment[]>;
  /** Skill ids the draft's `@`-tokens have been recognised as, per session (W4). Store-owned like the
   *  draft itself, and maintained by `setDraft`: an id stays recognised while its token stays in the
   *  text — which is what lets a skill disabled or DELETED after typing still degrade to plain text at
   *  send (the server strips the `@`) instead of going out as a literal `@name`. */
  draftMentions: Record<string, string[]>;
  /** Elements the draft's `@[…]` chips stand for, per session. The sidecar to `drafts` that
   *  `draftMentions` is for `@id`, and maintained the same way by `setDraft`: an entry lives exactly
   *  as long as its token survives in the text, so deleting a chip forgets what it named. The draft
   *  itself stays a plain string — a chip is paint over a token, not a node. */
  draftElements: Record<string, ElementChip[]>;
  /** Other sessions this draft points at. A sidecar like `draftElements`, but with NO token in the
   *  text: a reference is a pill beside the box, because an icon inside a painted run would move
   *  every glyph after it (`draft-format.ts`). */
  draftSessionRefs: Record<string, SessionRef[]>;
  /** Per session: the link chips a draft holds (`@[ENG-123]` standing for a Linear URL), keyed the
   *  way `draftElements` is and kept alive by the same rule. Expanded to markdown links at send. */
  draftLinks: Record<string, LinkChip[]>;
  /** Per session: what the draft's `@[…]` tokens for files, Library items and apps stand for, kept
   *  alive by the rule the other sidecars follow — an entry lives while its token does. */
  draftRefs: Record<string, MentionRef[]>;
  /** Per session: the panes picked from the `@` list's Tabs, as cards beside the box. No token in the
   *  text, like `draftSessionRefs`: a card is a thing attached, and goes when its × is pressed. */
  draftTabs: Record<string, DraftTab[]>;
  /** The apps on this Mac as main last listed them, or null before the `@` list first asked. */
  installedApps: InstalledApp[] | null;
  /** App icons by bundle path: a data URL, or null for an app whose icon main could not read. */
  appIcons: Record<string, string | null>;
  /** The skills library by space id (`skills.list`) — what the mention picker offers. Refreshed when a
   *  skills-capable session opens and on `skills.changed`. */
  spaceSkills: Record<string, Skill[]>;
  /** A session's user-defined slash commands, keyed by session id, since its checkout's
   *  `.claude/commands` are among them. Every file found, including the invalid and shadowed ones —
   *  the picker filters to the runnable ones itself, because a settings panel that wants to explain why `/foo` stopped working needs the rows the picker discards. */
  sessionCommands: Record<string, UserCommand[]>;
  /** A space's project scripts, keyed by space id. Held in the renderer — rather than asked for when a
   *  key is pressed — because the keybinding hook has to decide whether to swallow a keystroke
   *  SYNCHRONOUSLY, and `preventDefault` after an await is a no-op. */
  spaceScripts: Record<string, Script[]>;
  /** Per-space scan sources, for the skills panel's "where these come from" section. */
  spaceSkillSources: Record<string, SkillSource[]>;
  /** Where the library lives on disk (`skills.list` root) — the settings panel's "drop a folder here"
   *  hint. Global, not per-space; "" until the first fetch. */
  skillsRoot: string;
  /** `memory.get` by space id — the memory panel's document + AGENTS.md state. */
  spaceMemory: Record<string, MemoryState>;
  /** `iconAssets.list` by profile id — the space icon picker's "Generated"/"Uploaded" library. One
   *  set per profile (never per-space): a generated or uploaded icon is reusable by every space
   *  under that profile, the same posture the built-in icon list already has. */
  iconAssets: Record<string, IconAsset[]>;
  /** `memory.sources` by session id — fetched when the memory panel asks about a session. */
  sessionMemorySources: Record<string, MemorySources>;
  /** The permission mode a session was on when it left Build for a read-only mode (Plan or Ask), by
   *  session id — see `setSessionMode`. One entry per session, not one per mode: a trip through both
   *  is still one absence from Build, and the permission to come back to is the same either way.
   *  Not persisted: after a restart a session already in Plan or Ask returns to `default`, which is
   *  the safe direction to be wrong in. */
  planReturn: Record<string, string>;
  /** Sessions put in Goal mode with no objective yet, by session id: the next message sent becomes
   *  the goal. Once a goal starts, the goal itself holds the mode (`holdsGoalMode`). Not persisted:
   *  an empty Goal mode has nothing in it to lose. */
  goalArmed: Record<string, true>;
  /** Git working-tree summaries by cwd; null = known non-repo. Refreshed event-driven only (session
   *  status transitions to idle/error, space activation, session open) — never polled. */
  gitInfo: Record<string, GitInfo | null>;
  /** `workspace.diff` by checkout path; null = known non-repo, absent = never asked (W3). */
  diffs: Record<string, DiffSummary | null>;
  /** Checkouts with a diff fetch in flight — the pane's only spinner. */
  diffLoading: Record<string, boolean>;
  /** Patches by `patchKey(cwd, path, staged)`. Fetched on expansion, never with the list: the
   *  truncation policy in git-diff.ts is only affordable because of this. */
  patches: Record<string, FileDiff>;
  /** The commit message being typed, per checkout. Store-owned like `drafts`, for the same reason:
   *  a pane remount must not eat it. */
  commitMessages: Record<string, string>;
  /** The last `workspace.ship` outcome per checkout — what the pane turns into an explained state. */
  shipResults: Record<string, ShipResult>;
  /** Checkouts with a ship in flight, so the button can refuse to fire twice. */
  shipping: Record<string, boolean>;
  /** The latest persisted review verdict per ENVIRONMENT id (Plan 13 W3) — the diff pane's `review`
   *  section. null = known none (dismissed, shipped, or never reviewed); absent = never asked. */
  reviews: Record<string, ReviewResult | null>;
  /** Environments whose review is in flight — set on request, cleared when the verdict's
   *  `review.changed` lands. Client-side convenience only; the server owns the real in-flight guard. */
  reviewing: Record<string, boolean>;
  /** `environments.worktreeStatus` by environment id — what the removal sheet shows. */
  worktreeStatuses: Record<string, WorktreeStatus>;
  /** `environments.branches` by space id, read when the new-worktree sheet opens. */
  worktreeBranches: Record<string, BranchList | null>;
  /** Set when a confirmed removal's re-read disagreed with the numbers the user was shown: the sheet
   *  says the tree moved and asks again rather than acknowledging a count nobody saw. */
  worktreeAckStale: string | null;
  /** `checkpoints.list` by environment id (W4). Absent = never asked. */
  checkpoints: Record<string, Checkpoint[]>;
  /** Every checkpoint in a checkout, unfiltered, for the transcript's edit cards. Whether a turn's
   *  Undo would put back that turn's work and nothing more is a question about EVERY later
   *  checkpoint in the checkout, whoever took it — so this is never the sheet's per-session list.
   *  Absent = never asked; held ones follow `checkpoints.changed`. */
  envCheckpoints: Record<string, Checkpoint[]>;
  /** The turn a diff pane is showing instead of the working tree (an edit card's Review), by
   *  environment id. Absent = the pane shows the checkout as it is. */
  diffTurns: Record<string, TurnDiffScope>;
  /** The file a diff pane was opened on and has yet to bring up, by environment id. */
  diffAsked: Record<string, string>;
  /** One file's patch across one turn, by `turnPatchKey`. Fetched on expansion, like `patches`. */
  turnPatches: Record<string, FileDiff>;
  /** `ships.list` first page by space id (Plan 14 W1) — the History tab's other half. Absent = never
   *  asked; the `ships.changed` handler only refreshes spaces already held here. */
  ships: Record<string, Ship[]>;
  /** `runs.list` first page by space id — the Tasks lens's run half. Absent = never asked, which is
   *  what keeps `runs.changed` from fetching for a space nobody is looking at. */
  runs: Record<string, Run[]>;
  /** Held per space, like runs and ships: a space whose schedules nobody has opened has nothing to
   *  go stale, and `schedules.changed` only refetches for the ones a page is actually showing. */
  schedules: Record<string, Schedule[]>;
  /** The runs each schedule fired, newest first, by schedule id — the Scheduled page's history under
   *  each task. Held-only like `runs`: `runs.changed` folds a run into its schedule's list when that
   *  list is held, and `nextCursor` is where "Show older" picks up. */
  scheduleRuns: Record<string, { runs: Run[]; nextCursor: string | null }>;
  /** Which run the Tasks lens has selected, PER SPACE — the same posture as `spacePageTab`, so two
   *  space pages open side by side do not fight over one selection. */
  selectedRunId: Record<string, string | null>;
  /** The selected run's attempt log, by run id. Fetched on selection (`runs.get`); the list rows
   *  carry the run itself, so this holds only what a row cannot. */
  runAttempts: Record<string, RunAttempt[]>;
  /** What each session is waiting on right now, by DELEGATING session id — the server's in-memory
   *  delegation registry, mirrored. A session waiting on nothing holds no entry rather than an empty
   *  array, so the map stays the size of the delegation actually happening. */
  delegatedRuns: Record<string, DelegatedRun[]>;
  delegationGroups: Record<string, DelegationGroup[]>;
  /** What one more sub-agent of each session would be warned of, by DELEGATING session id, as
   *  `delegation.changed` last said it. A session the server says nothing of holds no entry. */
  delegationStrain: Record<string, DelegationStrain>;
  /** The sub-agents a lead session started (`delegation.children`), by LEAD session id, oldest first:
   *  what its Agents tab lists and its transcript's delegation lines read. The newest page, and each
   *  older page Show older asked for; besides those, any older one still running or that something
   *  named (`loadSubagent`). Fetched while either is on screen, and kept current by each
   *  `delegation.changed` for the lead, which is every begin, settle and collect. */
  subagents: Record<string, DelegatedChild[]>;
  /** Where each lead's next older page of `subagents` starts, by LEAD session id: the oldest row of
   *  the run of pages held. Null once every one is held. */
  subagentsBefore: Record<string, ChildrenCursor | null>;
  /** How many sub-agents each lead has in all, held or not, by LEAD session id, as the last page read
   *  counted them and moved by each one a patch adds or drops since. Absent when the server does not
   *  count. */
  subagentsTotal: Record<string, number>;
  /** The ids `delegation.child` said are not a lead's sub-agents, by LEAD session id, so a line or a
   *  viewer naming one stops waiting for it. */
  subagentMisses: Record<string, string[]>;
  /** The sub-agents taken off each lead's prompter row (`delegation.dismiss`), by LEAD session id:
   *  child session ids, and launching call ids for the harness's own. Read with `subagents`. */
  dismissedSubagents: Record<string, string[]>;
  /** What a lead's Agents tab was last asked to start its composer from ("Implement with…").
   *  Counted, so the same ask twice is two asks rather than a prop that did not change. */
  agentsAsk: Record<string, { plan?: string; n: number }>;
  /** The sub-agent each lead's Agents tab is showing in its viewer, by LEAD session id — a harness
   *  agent's launching call id or a delegated child's session id. Absent: the tab's overview.
   *  Persisted (`SETTING_AGENTS_SHOWN`), so a restored tab opens where it was left. */
  agentsShown: Record<string, string>;
  /** Whether a sub-agent's report is open, by the sub-agent's id, where the reader chose — the viewer
   *  and the sub-agent's own transcript fold the same report, so they keep one answer. Absent: as its
   *  length decides (`ReportFold`). Kept while the app runs. */
  reportsOpen: Record<string, boolean>;
  setReportOpen(id: string, open: boolean): void;
  /** The checkpoint the sheet is asking about, as the preview it is showing. Null = the list state;
   *  the preview carries its own `checkpointId`, so there is nothing else to remember. */
  checkpointPreview: RestorePreview | null;
  /** Set when a confirmed restore's re-read disagreed with the preview the user was shown. */
  checkpointAckStale: boolean;
  /** The last restore's outcome, so the sheet can say what happened and name the undo. */
  restoreResult: RestoreResult | null;
  /** sessionId → the terminal id behind its dock or tab; filled by the first openSessionTerminal. */
  sessionTerminals: Record<string, string>;
  /**
   * What is docked to a session pane's strip — its summary, its files, or its terminal. Absent
   * means nothing is. (A sub-agent is no longer one: it opens in the lead's Agents tab.)
   *
   * ONE slot, because there is one strip. Its contents are contents for one place, and holding their
   * open states separately is how two panels come to be drawn over each other: each measures the
   * same edge and each claims it.
   *
   * In memory only. These are things you look at while working and then stop looking at; restoring
   * one across a relaunch would reopen a panel nobody is reading.
   */
  sessionDock: Record<string, SessionDock | undefined>;
  /**
   * The app-level page showing over the workspace, if any — Library, Connections, Notifications,
   * Scheduled tasks, Settings, a space's Overview, a profile, or You.
   *
   * An OVERLAY, not a layout item, and that is the whole of what these pages are now. They used to be
   * real items with sentinel refIds: opening one split a pane, zoomed it, and left a row in the
   * sidebar's Open list — so reading your notifications rearranged the workspace, and unzooming
   * afterwards left four pages side by side with the session you were actually working in. None of
   * that is what "show me my settings" asks for.
   *
   * The page components are unchanged: the overlay synthesises the `Item` they take (`pageItemOf`),
   * because what they need from one is a kind, a refId and the space to read from — never a row.
   */
  pageOverlay: { kind: Item["kind"]; refId: string; spaceId: string } | null;
  /** Which simulator panes are showing the device's accessibility tree over the picture. Per pane
   *  and in memory: an inspector is a thing you open to answer a question and close again, and one
   *  that came back after a relaunch would be chrome nobody asked for. */
  simulatorElements: Record<string, boolean>;
  /**
   * The quick chat's session. Null when there is none.
   *
   * Created UNLISTED — no item row, and so no place in the sidebar, the pinned grid, the command
   * palette, the Library or any layout. It belongs to the app rather than to a space's list of work,
   * which is why it also stays up as you move between spaces: the window is the only place it is
   * ever shown, and switching spaces is not a reason to lose sight of it.
   *
   * It still RUNS somewhere — an agent needs a working directory — so the row carries the space it
   * was made in. That is a fact about where its commands land, not about which list it appears in.
   */
  quickChat: {
    sessionId: string;
    /** The space it was saved to, once it has been: from then on it is that space's session, which
     *  this window happens to still be showing, and closing the window deletes nothing. */
    keptIn: string | null;
  } | null;
  /** The media viewer, when a file is open in it — see `state/viewer.ts`. Transient: a file is looked
   *  at, not kept, so it is never written into the saved view and a profile switch takes it away. */
  viewer: ViewerState | null;
  /** Dictation's settings (`voice/voice-prefs.ts`), read at boot. */
  voicePrefs: VoicePrefs;
  /** Voice mode, while it is open over the window: the session it talks to, and whether the press on
   *  the prompter's button that opened it is still down. Transient, like the viewer. */
  voice: { sessionId: string; held: boolean } | null;
  /**
   * A session looked at without being opened (W11b): a tab of the focused session's side pane, from
   * any space, beside `owner` (the session item it was opened beside). TRANSIENT, which is the whole of
   * what makes it a peek: it is never written into the saved view, and opening its session (or a
   * profile switch) takes it away. One at a time — the next replaces it, as a preview tab does.
   *
   * `item` is the session's own row, from whichever space holds it: another profile's is in no list
   * of this window's, and the pane host needs the row to draw the tab.
   */
  peek: { item: Item; owner: string } | null;
  /** The session item a peek would open beside right now — the focused session, the session whose
   *  side pane has the focus, or else the first session on screen. Null when no session is. */
  peekOwner(): string | null;
  /** Peek at a session (see `peek`). Already open in this space: that pane is gone to instead.
   *  False when there is no session on screen to be beside, or the session has no row. */
  peekSession(sessionId: string, spaceId?: string | null): Promise<boolean>;
  /** The peek's "Open session": the normal way in. A session of this space keeps its tab, which stops
   *  being a peek; another space's goes there, the way its row would open it. */
  openPeek(): Promise<void>;
  /**
   * Where the quick chat's window sits, as its top-left in viewport pixels — null until it has been
   * dragged, which is what puts it in the bottom-right corner.
   *
   * Outlives the chat itself on purpose: closing removes the conversation, not the place on screen
   * the user put the window. Reopening in a corner they had already moved away from would be the
   * app forgetting something it plainly watched them decide.
   *
   * Persisted with the session id (`SETTING_QUICK_CHAT`), so a relaunch finds both the conversation
   * and the corner it was left in.
   */
  quickChatPos: { x: number; y: number } | null;
  /** The computers a session can run on (`hosts.list`), for the machine chip. Empty until `loadHosts`. */
  hosts: Host[];
  /** The drivers `computers.drivers` lists, read once with the first `loadHosts`: what Add a computer
   *  and Settings ▸ Devices name and draw each kind of computer by. Null until then. */
  computerDrivers: ComputerDriver[] | null;
  /** Each computer's setup as `computers.setup.changed` last said it, by host id. */
  computerSetups: Record<string, ComputerSetup>;
  /** What each session on another computer holds for it, by session id, as `sessions.held.changed`
   *  last said. */
  sessionHeld: Record<string, SessionHeld>;
  /** The projects Realm has on each computer, by host id, as `computers.projects` last said. */
  hostProjects: Record<string, HostProject[]>;
  /** What "Clone this space's repo" would clone for each session on another computer, by session id. */
  cloneSources: Record<string, CloneSource | null>;
  /** `system.info.userName` — the account's first name, for the hero prompter's greeting. "" when the
   *  host reports no real name (or before boot's fetch answers), which the greeting reads as "greet
   *  the space, not the person" rather than as a blank to print. */
  userName: string;
  /** The picture on the page about you and on its entry in the profile chip's menu: the server's
   *  copy under the Realm home, or null until one is chosen (the face is then an initial). */
  avatarPath: string | null;
  /**
   * When Realm's last window went away, or null while one is open.
   *
   * The notifications page draws a line at it. Null means there is nothing to draw — a server nobody
   * has detached from has no "while you were away" to report — and the page then renders exactly what
   * it always has, which is why this can be absent without a second code path.
   */
  detachedSince: number | null;
  /** The prompter's Connectors submenu source (Plan 12 W1), by space id: the same `mcp.list` projection
   *  the settings sheet reads, cached HERE so the menu shows LAST KNOWN state — `mcp.list` reads rows
   *  and the hub's held status, it dials nothing, so refreshing on menu open never probes a server.
   *  `mcp.serverStatus` broadcasts patch it live; absent = never fetched, rendered as such. */
  connectors: Record<string, McpServer[]>;
  /** The per-space browser origin allowlist (Plan 14 W4), by space id — `browser.allowedOrigins:<id>`
   *  as last fetched. null = no list = allow everything (W1's default posture); absent = never
   *  fetched. The Connections tab's Browser origins section reads and writes this. */
  browserAllowlists: Record<string, string[] | null>;
  /** The per-space computer-use allowed-apps list, by space id — the bundle ids an agent may drive
   *  in that space without a permission card. Absent = never fetched; `[]` = the list is empty and
   *  every app is asked about, which is the default. */
  computerAllowedApps: Record<string, string[]>;
  /** MCP servers for the space whose Connections tab is currently mounted (W6) — `mcp.list`'s
   *  per-space projection. Empty until `refreshMcpServers` runs; McpSection fetches on mount. */
  mcpServers: McpServer[];
  /** Realm-native gateway providers for that same mounted space (W4) — fetched alongside
   *  `mcpServers`, under the same `mcpPanelSpaceId` guard, cleared with them. */
  mcpProviders: McpProvider[];
  /** Profile memory docs at their defining scope, by profile id (W4: the Library page's
   *  "Edit in profile" editor). Absent = never fetched. */
  profileMemory: Record<string, ProfileMemoryDoc>;
  /** Each profile's Learn from sessions switch, by profile id. Absent = never fetched. */
  memoryLearning: Record<string, boolean>;
  /** The profile's memory repo by profile id: null = none attached, absent = never fetched. */
  profileMemoryRepo: Record<string, MemoryRepoState | null>;
  /** The memory repos a space's sessions use, by space id (each with `inheritedHere`). */
  spaceMemoryRepos: Record<string, MemoryRepoState[]>;
  /** A repo's latest commits, by `memoryRepoKey` of its owner — the row's "Recent memories". */
  memoryRepoLog: Record<string, MemoryRepoCommit[]>;
  /** Which space's Connections panel (McpSection) is mounted right now, null when none is. Set
   *  synchronously by `clearMcpServers` on mount/unmount; it is the guard that keeps a slow
   *  `mcp.list` response — or an `mcp.changed` refetch — from clobbering another space's list
   *  (Plan 12 W3: the sheet whose open/closed state used to be this guard is gone). */
  mcpPanelSpaceId: string | null;
  /** The space page's selected tab, PER SPACE (Plan 12 W3): switching spaces must never carry one
   *  space's tab — and with it another space's data fetch — onto a different space's page. Absent =
   *  "general". */
  spacePageTab: Record<string, SpacePageTab>;
  /** Which of a space's sessions its Sessions page lists, PER SPACE — the live ones or the archived
   *  ones — so the sidebar's "Archived sessions" can land on the archived ones. Absent = "active". */
  spaceSessionsView: Record<string, "active" | "archived">;
  /** Where each session left off — its newest reply's first line, null where it has not replied —
   *  for the space's Sessions page. Read per space when the page is up (`loadSessionReplies`). */
  sessionReplies: Record<string, string | null>;
  /** The profile page's tab, per PROFILE id (Plan 14 W2) — in the store, not component state, because
   *  openers land on a section ("Edit in profile" on an MCP row lands on Connections; the memory
   *  row's on Memory) whether or not the page is already open. */
  profilePageTab: Record<string, ProfilePageTab>;
  /** The profile Skills tab's location filter and sort, per profile — in the store so they survive
   *  leaving the tab, as `profilePageTab` does. */
  profileSkillsView: Record<string, ProfileSkillsView>;
  /** The Settings page's tab. In the store rather than the page for `profilePageTab`'s reason: an
   *  opener lands on a section whether or not the page is already up. One value, not keyed — Settings
   *  are the app's, not a space's. */
  settingsPageTab: SettingsPageTab;
  /** The Library page's section, per space — in the store for `profilePageTab`'s reason: Profile
   *  settings ▸ Memory lands on the Library's Memory section whether or not the page is already up. */
  libraryTab: Record<string, LibraryTab>;
  /** The Connections page's section — in the store so a server's health notice lands on the servers. */
  connectionsTab: ConnectionsTab;
  /** Moves whenever memory changes anywhere — an agent's save, an edit in another window, a file the
   *  library wrote outside Realm — so the Library's Memory page reads its list again. */
  memoryLibraryRev: number;
  /** The memory `openMemoryLibrary(id)` asked for, until the Memory section takes it. */
  memoryLibraryFocus: string | null;
  /**
   * The skill the Library page is READING, per space — null (or absent) means it is showing its tabs.
   *
   * Store state rather than the Library page's own, and for the reason the profile page's tab is:
   * a skill row is a door on three surfaces (the Library's own list, the space page's Skills tab,
   * the profile page's), and the two that are not the Library reach the viewer by naming the skill
   * here and then opening the page — the same two-step `openProfilePage` uses. A skill must not open
   * one way from one list and another from the next.
   */
  librarySkill: Record<string, string | null>;
  /** The last `mcp.tools.list` error per server id, `null` once a refresh succeeds. A RESULT, not an
   *  exception (see the Api doc comment) — kept apart from `error` so it renders inline on the row that
   *  caused it instead of stealing the app's one error banner. */
  mcpToolsError: Record<string, string | null>;
  /** Activity's loaded page(s), newest first (W7). Empty until `openActivity`/`refreshMcpCalls` runs. */
  mcpCalls: McpCall[];
  /** Activity's active narrowing — both `undefined` is "everything" (binding rule 5: the sheet shows
   *  every space/session by default). Read by `refreshMcpCalls`/`loadMoreMcpCalls` and by the live
   *  `mcp.call` matcher in `applyMcpCall`. */
  mcpCallsFilter: McpCallsFilter;
  /** False once a fetch (initial or "Load more") returns fewer rows than it asked for — the signal
   *  ActivitySheet uses to hide the button rather than offering a page that would come back empty. */
  mcpCallsHasMore: boolean;
  activeSpace(): Space | undefined;
  activeIndex(): number;
  /** The ACTIVE PROFILE's spaces, in the global sort order. `spaces` stays the whole list — the
   *  palette, the overview and cross-space badges all still want it — but the sidebar is scoped:
   *  a profile is the separator, so a list of one profile's spaces is a list that fits. */
  profileSpaces(): Space[];
  boot(): Promise<void>;
  /**
   * Make a space current: its most recent session opens in the main view, in the focused pane's
   * place. Nothing unloads and nothing slides; a space is read the first time the window goes to it
   * and held from then on. A space with no session shows its Overview, which says how to start one.
   * A space in another profile switches the window to that profile first. A space open in ANOTHER
   * window brings that window forward instead, and this one stays as it is: a space is open in at
   * most one window. `by` says an agent asked, and then that window comes forward only inside Realm.
   */
  selectSpace(id: string, by?: "agent"): Promise<void>;
  /** Read a space of the window's profile ahead of the window going there, once: a space already read,
   *  or being read, is not read again. */
  readSpace(id: string): Promise<void>;
  /** Switch the window to another profile: its spaces load, and its own view comes back. The one
   *  switch left, and a rare, deliberate one. A no-op for the profile already showing. */
  selectProfile(profileId: string): Promise<void>;
  /** Step within the ACTIVE PROFILE, never across it — ⌃Tab and ⌘1…9 page over the same bounded set
   *  the sidebar's sections show. Crossing profiles is a deliberate act (the switcher, or overview). */
  nextSpace(): Promise<void>;
  prevSpace(): Promise<void>;
  /** Create a profile and merge it into `profiles`; returns it so callers can select it. A bare name
   *  takes the server's default icon and colour (the New space sheet's inline add). */
  createProfile(input: string | NewProfileInput): Promise<Profile>;
  /** Plan 27 Phase 2 — profiles made real. Each answers with the server's row, merged into `profiles`. */
  updateProfile(input: UpdateProfileInput): Promise<Profile>;
  renameProfile(id: string, name: string): Promise<Profile>;
  recolourProfile(id: string, color: string): Promise<Profile>;
  /** Delete a profile with its spaces and sessions (the server stops them as deleting each space
   *  would, and refuses the last profile). The window falls back to another profile's space. */
  deleteProfile(id: string): Promise<void>;
  profileUsage(id: string): Promise<ProfileUsage>;
  /** Re-read `profiles` — `profiles.changed`, from this window or another. */
  refreshProfiles(): Promise<void>;
  /** The New profile sheet (name, icon, colour). */
  openNewProfileSheet(): void;
  /** "Open in new window": the profile in a window of its own — or the window already showing it,
   *  brought forward, since a profile is open in at most one window. */
  openProfileWindow(profileId: string): Promise<void>;
  /** The profile switcher's choice. A profile already open in another window brings THAT window
   *  forward and this one stays as it is; otherwise this window switches to it (`selectProfile`). */
  switchProfile(profileId: string): Promise<void>;
  /** "Open in new window" on a space: a window of its own, or the one already showing it. */
  openSpaceWindow(spaceId: string): Promise<void>;
  /** File ▸ New Window (⌘⇧N): a window on the next space nobody is looking at — or, with every space
   *  already open, the New space sheet here. */
  newWindow(): Promise<void>;
  /** Open in new window: the session in a window of its own, with its draft and reading place. Its
   *  pane here goes once main says the window is open (`applySessionWindows`). */
  openSessionInWindow(sessionId: string): Promise<void>;
  /** Move back to main window: this session window closes and the window showing its space opens it. */
  returnSessionToMainWindow(sessionId: string): Promise<void>;
  /** Main says which sessions are open in windows of their own: their panes leave this window, and one
   *  that came back brings its draft and place with it. */
  applySessionWindows(sessionIds: string[]): Promise<void>;
  /** A session window's page is going (closed, or unloaded): its draft and place are written down for
   *  whichever window shows the session next. */
  handOffWindowSession(): void;
  /** The New space sheet's Create: the space, then a session in it with the keyboard — never the
   *  space's Overview (see `openNewSpace`). The sheet stays up while it runs and is closed HERE, just
   *  before the landing. `made` carries a failed attempt's work into the next; an aborted `signal` (the
   *  sheet dismissed mid-run) stops it where it stands. */
  createSpace(input: NewSpaceInput, attempt?: { made?: NewSpaceProgress; signal?: AbortSignal }): Promise<void>;
  /** Where a space of this name would work if it is given no folder (`spaces.folderFor`). */
  spaceFolderFor(profileId: string, name: string): Promise<string>;
  updateSpace(input: UpdateSpaceInput): Promise<void>;
  deleteSpace(id: string): Promise<void>;
  reorderSpaces(ids: string[]): Promise<void>;
  setThemePref(pref: ThemePref): Promise<void>;
  setThemeName(mode: Mode, name: ThemeName): Promise<void>;
  /** Re-read the imported themes and publish them to the palette registry. */
  refreshCustomThemes(): Promise<void>;
  /** Pick a VS Code colour theme file and import it; returns the id so the caller can select it. */
  importThemeFile(): Promise<string | null>;
  /** Settings ▸ Appearance's Import a theme: a new session, with the import of a theme's file (one an
   *  editor installed, or one picked in the system's dialog) already sent to its agent, whose
   *  `theme_import` wears the theme when it lands; or, for a theme to be described, the prompter
   *  holding the start of that request, for the words only the person has. */
  importThemeInSession(theme: { label: string; path: string } | "file" | "describe"): Promise<void>;
  /** The editors' colour themes on this Mac that are not imported yet. */
  listEditorThemes(): Promise<EditorTheme[]>;
  /** Forget an imported theme. A face still naming it falls back to `realm`. */
  removeCustomTheme(id: string): Promise<void>;
  /** Re-read the downloaded families and publish their `@font-face` rules to the document. */
  refreshFonts(): Promise<void>;
  /** Read the families installed on this Mac. Cheap, and only worth doing when a picker opens. */
  refreshLocalFonts(): Promise<void>;
  /** Fetch the Google Fonts catalog, once per launch. */
  refreshFontCatalog(): Promise<void>;
  /** Download a family and publish it. */
  installFont(family: string): Promise<void>;
  /** Remove a downloaded family, moving any role that was wearing it back to the bundled face. */
  removeFont(family: string): Promise<void>;
  /** Merges into the palette's existing edits; an undefined role clears that one. */
  setThemeOverride(name: ThemeName, mode: Mode, patch: ThemeOverride & { syntax?: Partial<Record<string, string>> }): Promise<void>;
  resetThemeOverride(name: ThemeName, mode: Mode): Promise<void>;
  setContrast(level: number): Promise<void>;
  setFonts(patch: Partial<FontPref>): Promise<void>;
  setGroundAlpha(pct: number): Promise<void>;
  setPaneAlpha(pct: number): Promise<void>;
  setReduceMotion(pref: ReducedMotionPref): Promise<void>;
  setLowPower(v: boolean): Promise<void>;
  setBackground(v: string): Promise<void>;
  setBackgroundMotion(v: boolean): Promise<void>;
  setBackgroundEffect(v: EffectChoice): Promise<void>;
  setThemeBubble(v: boolean): Promise<void>;
  setPrompterLayout(v: PrompterLayout): Promise<void>;
  setHome(v: HomeChoice): Promise<void>;
  setSidebarActivityOrder(v: boolean): Promise<void>;
  setConfirmDelete(v: boolean): Promise<void>;
  /** The window gained or lost focus. Called by App's own listeners; nothing else writes it. */
  setWindowActive(v: boolean): void;
  setEasterEggs(v: boolean): Promise<void>;
  refreshEggPacks(): Promise<void>;
  unlockEggPack(passphrase: string): Promise<UnlockedEggPack | null>;
  forgetEggPack(id: string): Promise<void>;
  /** Record that the konami sequence landed. One way: there is no relocking. */
  unlockKonami(): Promise<void>;
  /** Flip the sidebar between full column and top rail, and persist it. On a page that takes the
   *  sidebar away it shows or hides it for that page alone, and persists nothing. */
  toggleSidebar(): Promise<void>;
  /** Lay the session file browser out as `view`, and remember it (`SETTING_FILES_VIEW`). */
  setFilesView(view: FilesView): Promise<void>;
  /** Lay the Library's files out as `view`, and remember it (`SETTING_LIBRARY_VIEW`). */
  setLibraryView(view: FilesView): Promise<void>;
  /** Lay the documents home out as `view`, and remember it (`SETTING_DOCUMENTS_VIEW`). */
  setDocumentsView(view: FilesView): Promise<void>;
  /** What a space's documents home was last filtered and sorted by (`SETTING_DOCUMENTS_BROWSE`), as stored; null if never chosen. */
  loadDocumentsBrowse(spaceId: string): Promise<unknown>;
  /** Remember what a space's documents home is filtered and sorted by. */
  saveDocumentsBrowse(spaceId: string, browse: unknown): Promise<void>;
  /** The Running tray's layout as stored (`SETTING_RUNNING_TRAY`); null if never set. */
  loadRunningTray(): Promise<unknown>;
  /** Remember the Running tray's layout. */
  saveRunningTray(prefs: unknown): Promise<void>;
  /** Set the sidebar's width, clamped to SIDEBAR_WIDTH and persisted on a debounce. */
  setSidebarWidth(px: number): Promise<void>;
  setSubmitKey(v: SubmitKey): Promise<void>;
  setFormatAsYouType(v: boolean): Promise<void>;
  refreshSpaces(): Promise<void>;
  /** Re-read one space's items — or, with no space named, every space of the active profile's — and
   *  take whatever was deleted off the screen. */
  refreshItems(spaceId?: string | null): Promise<void>;
  refreshAllItems(): Promise<void>;
  /** Put one space's list into `allItems` in place of the rows it had there, as `items.listAll` would
   *  give them: archived rows left out, newest-updated first. */
  putSpaceItems(spaceId: string, list: Item[]): void;
  /** Re-read one space's rows into `allItems` (`items.list`), rather than every space's. */
  refreshSpaceItems(spaceId: string): Promise<void>;
  /** Deep search scoped to the ACTIVE profile (Plan 16 W2). Returns results for the palette to append
   *  below its instant rows — deliberately not stored in state: the palette owns the debounce and the
   *  stale-response guard, and nothing else reads these. Null with no profile (an unscoped search
   *  would be the leak W1 exists to prevent). */
  searchDeep(query: string): Promise<SearchResults | null>;
  /** One page of the Library's file index. Not cached in the store: the page owns its own cursor,
   *  filter and query, and those belong to one component's scroll position rather than to the app. */
  libraryArtifacts(query: LibraryQuery): Promise<{ entries: LibraryEntry[]; total: number }>;
  openLibrary(profileId: string): Promise<{ seenSince: number | null }>;
  browseLibrary(query: LibraryBrowse): Promise<LibraryBrowseResult>;
  starLibraryFile(input: LibraryStarInput): Promise<{ starred: boolean }>;
  /** Add files to a profile's Library by path — the picker's, a drop's — and say what happened, as
   *  toasts (`libraryAddNotices`). A folder comes back described, for the page to offer, unless
   *  `folders` asks for its files. */
  addLibraryFiles(profileId: string, paths: readonly string[], opts?: { folders?: boolean }): Promise<LibraryAddResult | null>;
  /** Take files the person added out of a profile's Library, by path — a file's menu, the viewer's, or
   *  Delete on the file in focus — and say so in a toast whose Undo puts every one back. What went with
   *  them goes too, and comes back with them: their chips in this window's prompters, their places in
   *  the viewer, their pictures. Paths that are not added files are left alone by the server. */
  removeLibraryFiles(profileId: string, paths: readonly string[]): Promise<LibraryRemoveResult | null>;
  /** The `@` list's Files: the session's checkout ranked against a query. Not cached here either — the
   *  server keeps the listing, and the answer belongs to the keystroke that asked. */
  mentionFiles(sessionId: string, query: string): Promise<ProjectFilesResult>;
  /** Re-read one space's projects, or every space of the active profile's. */
  refreshProjects(spaceId?: string | null): Promise<void>;
  /** Re-read one space's checkouts, or every space of the active profile's. */
  refreshEnvironments(spaceId?: string | null): Promise<void>;
  /** Link a folder into `spaceId` — the current space when none is named. */
  linkProject(rootPath: string, spaceId?: string | null): Promise<void>;
  pickAndLinkProject(spaceId?: string | null): Promise<void>;
  /** The OS folder dialog, bare: the path or null when cancelled. Onboarding asks before a space
   *  exists, so it cannot go through `pickAndLinkProject`, which links into the active one. */
  pickFolder(): Promise<string | null>;
  /** The on-disk path Electron pins to a dropped File, or "" for one that has none (a paste, a
   *  drag out of a browser). The preload bridge's answer, exposed so drop targets need no bridge. */
  pathForFile(file: File): string;
  /**
   * First run, in one move: the profile if none exists, the default agent, the first space, the
   * folder it works in (when one was given), and a session open in it — so the screen after
   * onboarding is a prompter pointed at the user's code. Lives here rather than in the sheet
   * because it needs the ids each step returns, and the component would otherwise re-read them
   * out of state between awaits.
   *
   * `icon` and `color` are the space's own identity, chosen on the first screen rather than
   * assigned. Both are required by the caller because both have a real default there — a form that
   * cannot say what it picked would be a form that picked nothing.
   */
  completeOnboarding(input: { name: string; agentKind: AgentKind; folder: string | null; icon: string; color: string; guided?: boolean; steps?: readonly string[] }): Promise<void>;
  keepOnboardingPending(): Promise<void>;
  /** Remembers the setup step on screen, so a first run quit halfway opens on it again. */
  saveOnboardingStep(at: OnboardingStep): Promise<void>;
  setPhoneCard(card: PhoneCard): Promise<void>;
  foldOnboarding(): void;
  /** `import.sessions.progress`: keeps the newest conversation brought over for the first asks. */
  applyImportProgress(progress: SessionImportProgress): void;
  /** A terminal in `spaceId` — the current space when none is named — opened into the target or
   *  focused pane. */
  newTerminal(targetLeafId?: string | null, spaceId?: string | null): Promise<void>;
  /** A browser pane, opened into the target or focused pane. `beside` opens it next to the focused
   *  pane instead, or in a session's side pane. Its space: `spaceId`, else the session it is beside's,
   *  else the current one. */
  newBrowser(targetLeafId?: string | null, beside?: Beside, spaceId?: string | null): Promise<void>;
  /** Opens a machine pane BESIDE the caller, with the connect flow ready — see `newBrowser`. */
  newMachine(targetLeafId?: string | null, beside?: Beside, spaceId?: string | null): Promise<void>;
  /** A simulator pane, opened beside. Which device it shows is chosen inside the pane. */
  newSimulator(targetLeafId?: string | null, beside?: Beside, spaceId?: string | null): Promise<void>;
  /** An App pane, opened beside. Which hidden app it shows is chosen inside the pane. */
  newViewer(targetLeafId?: string | null, beside?: Beside, spaceId?: string | null): Promise<void>;
  /** A pull request's own tab, beside `beside`'s session: the space's one tab for that request,
   *  shown where it is when it is open, else made once. */
  openPullRequest(ref: PrRef, beside?: Beside): Promise<void>;
  updateItem(input: UpdateItemInput): Promise<void>;
  /** Shelve (or restore) a row. Archiving closes the pane first — a hidden row whose pane is still on
   *  screen is the one state the sidebar could not explain — so this is `updateItem` plus that close,
   *  in that order; unarchiving only clears the flag and leaves the item unopened in its space. */
  archiveItem(itemId: string, archived: boolean): Promise<void>;
  /** Settings ▸ Archived: every space's archived sessions, the most recently active first. Null
   *  until the page has read them. */
  archivedSessions: Item[] | null;
  refreshArchivedSessions(): Promise<void>;
  /** Back into its space's list, unopened — `archiveItem(id, false)`, from wherever the space is. */
  restoreArchivedSession(itemId: string): Promise<void>;
  /** The session itself, and its transcript, as the sidebar's own Delete does. */
  deleteArchivedSession(itemId: string): Promise<void>;
  /**
   * Open an item in the main view, in the focused pane's place (that pane's item and its side pane
   * leave the screen; the item stays in its space), and focus it. An explicit `leafId` targets that
   * pane instead — a side pane's takes the item as a tab. With no `leafId`, an item already on screen
   * is only focused (click = go there): layout untouched, nothing persisted. A tool opened while the
   * keyboard is in a side pane joins that side pane as a tab; a session always takes a main pane.
   */
  openItem(itemId: string, leafId?: string | null): Promise<void>;
  /** Open an item from any space, any profile — the palette's and the feed's way in. A space of
   *  another profile switches the window to it first. */
  revealItem(itemId: string, spaceId: string): Promise<void>;
  /** Open an item beside the focused pane (⌘-click, a run's session): a new pane to its right while
   *  there is room for one, else in place of the pane beside it — never squeezed in. Focuses it; an
   *  item already on screen is gone to instead. */
  openItemBeside(itemId: string): Promise<void>;
  /** `openItemBeside` minus the focus move (Plan 13 W2's dispatch): the pane appears beside — or
   *  fills the focused-but-empty leaf — and `focusedLeafId` is NOT touched, because the whole point
   *  of dispatching is that the user keeps typing where they are. An already-open item is left
   *  entirely alone (no "go there": that would be a focus steal by another name). */
  openItemBesideQuiet(itemId: string): Promise<void>;
  /**
   * Open an item in the side pane of the session that asked for it: a tab of the pane it has, or a
   * new one to its right. A sub-agent's request walks up to the nearest session in its delegation
   * chain that is on screen, so a browser a child opens lands beside the session the user is
   * watching. False when none of them is on screen.
   *
   * `focus` moves the keyboard to it, for a person who asked; an agent's open leaves the keyboard
   * where it is, and its tab comes to the front of the strip without taking anything else.
   *
   * THE way something becomes a tab of a session's side pane: every tool a session opens beside
   * itself (terminal, documents, browser, machine, simulator) and every agent's open lands here, whatever
   * kind it is — make the item, then hand it to this. A person's open (`focus`) also brings the side
   * panes back if they were put away (`sidePanesHidden`); an agent's quiet one adds its tab and
   * leaves them as the person left them. `show` is a person's open that leaves the keyboard where it
   * was — a sub-agent clicked in the lead's transcript is read beside the prompter being typed in —
   * unless the panel has no room beside the panes, where it takes their place and the keyboard with it.
   */
  openInSidePane(sessionId: string, itemId: string, opts?: { focus?: boolean; show?: boolean }): Promise<boolean>;
  /** The toggle at the window's top right: put the side panel away with its tabs, or bring it back —
   *  in the main panes' place when there is no room for it beside them. With nothing open in it, it
   *  opens a new tab for the session in focus. */
  toggleSidePanes(): Promise<void>;
  /** Hide the session so the side panel takes the width, or bring it back. Hiding it brings the side
   *  panel back first if it was put away, since a window with neither is empty. */
  toggleSessionPane(): Promise<void>;
  /** The pane host measured itself (`viewRoom`). */
  setViewRoom(room: Room | null): void;
  /** The panel's edge dragged: its share of the main area, remembered for this window. Persisted on
   *  the trailing debounce a divider's drag is, or at once with `commit` (the drag's end, a reset). */
  resizePanel(share: number, opts?: { commit?: boolean }): void;
  /** Why "Split right" or "Split down" from `leafId` (the focused pane by default) is not offered —
   *  the sentence the palette and the pane's menu show — or null when it is. */
  splitRefusal(dir: "row" | "col", leafId?: string | null): string | null;
  /** A tab moved within its strip (drag to reorder) — handed to `owner` when it was dropped into
   *  another session's run. */
  moveTab(leafId: string, itemId: string, index: number, owner?: string): Promise<void>;
  /** A side panel tab pinned (drawn first, kept still while the rest scroll) or unpinned. */
  pinTab(itemId: string, pinned: boolean): Promise<void>;
  /**
   * A new, blank browser tab in a side pane, with the keyboard: `leafId`'s strip when it names one,
   * else the strip the focused pane is in or serves — made beside the focused session when it has
   * none yet. `full` then fills the host with that pane, which is pane focus under the name a tab
   * strip gives it ("full view"). `incognito` makes it an incognito tab.
   */
  newTab(leafId?: string | null, opts?: { full?: boolean; incognito?: boolean }): Promise<void>;
  /** `url` in a new incognito tab, where `openLinkInBrowser` would open it. */
  openInIncognito(url: string): Promise<void>;
  /** `browser.agentOpened` / `simulator.agentOpened` / `terminal.agentOpened`, from any space of the
   *  profile: into the side pane of the session that opened it — on screen, or kept for when that
   *  session is next shown. Never a column of its own beside whatever has focus. */
  applyAgentPaneOpened(p: { spaceId: string; itemId: string; openedBy: string }): Promise<void>;
  /** Layout-only close: the item leaves the screen but keeps existing in its space. Never deletes.
   *  A session's side pane is kept for when it is shown again. `keepPane` leaves the main pane it
   *  filled on screen, empty, instead of closing it. */
  closeFromLayout(itemId: string, opts?: { keepPane?: boolean }): Promise<void>;
  /** Drop an empty pane out of the layout. Keyed by LEAF, because an empty pane has no item. */
  closeEmptyPane(leafId: string): Promise<void>;
  /** ⌘W, and every control that says it: what closing means in `leafId` (the focused pane by
   *  default) — a tab leaves its strip, a pane leaves its split, a session alone hands the keyboard to
   *  its prompter (`closeIntent`). Nothing while a page covers the panes. Layout-only throughout. */
  closeInPane(leafId?: string | null): Promise<void>;
  /** Destructive: closes from the layout, deletes the item server-side (kills ptys), and drops local
   *  terminal/session state. */
  deleteItem(itemId: string): Promise<void>;
  /** An empty pane beside the focused one (beside the pane of the session whose tab is showing, from
   *  the panel), focused — refused, in a toast that says why, when there is no room for it. */
  splitFocused(dir: "row" | "col"): Promise<void>;
  /** "Split right" / "Split down" as the key, the menu bar, the palette and the pane bar mean them: a
   *  NEW session beside the focused pane (beside its session's pane, from the panel), in that pane's
   *  space, focused — refused before anything is made when there is no room, so a refusal never leaves
   *  a session behind. With no space to make one in, the empty pane `splitFocused` makes. */
  splitNewSession(dir: "row" | "col"): Promise<void>;
  /** Drag-to-split: center replaces the leaf's item (or, on the panel, adds it as a tab); an edge
   *  opens it beside the pane on that side — refused, in a toast, when there is no room. */
  openItemAt(itemId: string, leafId: string, edge: DropEdge): Promise<void>;
  focusLeaf(leafId: string): void;

  // ——— Per-pane back/forward (the PanelBar arrows) ———
  /** Record a move WITHIN a pane — a notification selected, a page tab switched — on the trail of the
   *  leaf currently showing `itemId`. Item swaps record themselves (see writeView); this is for the
   *  second coordinate a pane navigates on, which no layout write can see. A no-op when the item is
   *  not on screen: there is no pane, so there is no trail to write to. */
  navigateInPane(itemId: string, view: string | null): void;
  /** Step one pane `delta` stops along its own trail (`-1` back, `+1` forward) and put it back exactly
   *  as it stood — item AND in-pane view. No-op at either end. */
  stepPaneNav(leafId: string, delta: number): Promise<void>;
  /** Step the window `delta` stops along `windowTrail` (`-1` back, `+1` forward): back onto the pane
   *  that had the keyboard there, opening it again if it has left the screen. No-op at either end.
   *  Back from a page is Home (`goHome`), not the stop before it (#1134). */
  stepWindow(delta: number): Promise<void>;
  /** Is there somewhere to go `delta` steps along the window's trail? */
  canStepWindow(delta: number): boolean;
  /** Move pane focus to the structural neighbor in that direction (see neighborLeafId); no-op without one. */
  focusNeighbor(dir: FocusDir): void;
  /** Functional sizes update for one split; persisted with a trailing debounce. No-op if unchanged.
   *  Until the view has been restored, sizes apply locally but never persist — PanelGroup fires
   *  onLayout at mount with normalized sizes, and that echo is not a user action. */
  resizeSplit(splitId: string, sizes: number[]): void;
  /** Double-click-a-divider: give every child of one split the same share again. No-op (nothing set,
   *  nothing persisted) when the split was never dragged off its equal shares. */
  equalizeSplit(splitId: string): void;

  // ——— Pane focus (⌘⇧F): one pane fills the window, the view behind it untouched ———
  /** The view's focused-full-screen leaf, or null when it shows its whole split. */
  zoomedLeafId(): string | null;
  /** Focus a pane: `leafId` fills the whole pane host while the rest of the view stays exactly as it
   *  is — nothing is closed, moved, or removed, and `unfocusPane` puts it all back. */
  focusPaneFull(leafId: string): Promise<void>;
  /** Clear the pane focus, restoring the split. No-op when nothing is focused. */
  unfocusPane(): Promise<void>;
  /** Focus `leafId` (default: the focused leaf) unless it already is, in which case unfocus. */
  toggleFocusPane(leafId?: string | null): Promise<void>;
  /** Flush a pending debounced layout persist immediately — wired to `pagehide` (A-M4): a resize inside
   *  the debounce window of quitting would otherwise never reach the server. No-op when nothing is pending. */
  flushPersist(): Promise<void>;
  /** On the reconnecting→connected edge, runs a boot-lite refresh (spaces/items/sessions) and catches
   *  every open transcript up from its lastSeq — the events missed while the socket was down. */
  applyConnectionState(state: "connected" | "reconnecting" | "offline"): void;

  setSpacesOpen(open: boolean): void;
  openSheet(sheet: Sheet): void;
  loadHosts(): Promise<void>;
  loadComputerDrivers(): Promise<void>;
  applyComputerSetup(setup: ComputerSetup): void;
  applySessionHeld(sessionId: string, held: SessionHeld): void;
  loadSessionHeld(sessionId: string): Promise<void>;
  /** The person's SSH aliases and saved remotes, read fresh each time Add a computer opens. */
  listSshHosts(): Promise<MethodResult<"computers.ssh.hosts">>;
  /** A first login with the person's own keys; `hostKeys` are the keys they trusted. */
  checkComputer(ssh: SshTarget, hostKeys?: string[]): Promise<ExistingCheck>;
  /** Reads a computer's setup, for a window opened after it started. */
  loadComputerSetup(id: string): Promise<void>;
  /** Adds a computer the person has in the active space and starts its setup. Answers its host id. */
  addExistingComputer(input: { name: string; ssh: SshTarget; hostKeys: string[] }): Promise<string>;
  /** Try again from `from` and the steps after it. */
  retryComputerSetup(id: string, from: SetupStepId): Promise<void>;
  /** Opens the computer's log file in Documents. */
  openComputerLog(id: string): Promise<void>;
  /** What Edit shows about a computer now, read afresh each time. `ask` false asks its provider nothing. */
  readComputer(id: string, ask?: boolean): Promise<ComputerState>;
  /** Start, Stop and Save from the Edit window. Each answers the computer's state after it, and reads
   *  the lists that name it again. */
  powerComputer(id: string, to: "start" | "stop"): Promise<ComputerState>;
  editComputer(id: string, edit: ComputerEdit): Promise<ComputerState>;
  /** Removes a computer from the Edit window, and the lists that showed it. */
  removeComputer(id: string): Promise<void>;
  /** A sandbox's previews from the Edit window, read from its provider each time. Add and remove
   *  apply at once and answer the list after. */
  computerPreviews(id: string): Promise<CloudPreview[]>;
  addComputerPreview(id: string, preview: CloudPreviewInput): Promise<CloudPreview[]>;
  removeComputerPreview(id: string, name: string): Promise<CloudPreview[]>;
  /** The key Realm trusted for a computer refused for its host key, and the one it offers now. */
  checkHostKey(id: string): Promise<HostKeyCheck>;
  /** Pins the keys the person was shown and tries the computer again, then reads the lists that name it. */
  trustHostKey(id: string, keys: string[]): Promise<void>;
  /** Update Realm on a computer, or Try again from `from` after it rolled back. */
  updateComputer(id: string, from?: SetupStepId): Promise<void>;
  loadHostProjects(hostId: string): Promise<void>;
  loadCloneSource(sessionId: string): Promise<void>;
  /** Claude and Codex on a computer, as Realm there probes them. */
  listComputerAgents(hostId: string): Promise<ComputerAgent[]>;
  /** Puts an untouched session on another computer, asking first (`computer-older`) when Realm there
   *  does not match this Mac's. */
  pickSessionHost(sessionId: string, hostId: string): Promise<void>;
  setSessionHost(sessionId: string, hostId: string, project: HostProject | null): Promise<void>;
  /** Updates Realm on the computer, puts the session there, and shows the update's steps. */
  updateComputerFor(sessionId: string, hostId: string, name: string): Promise<void>;
  /** Clones `url` on the session's computer and puts the session on that project. */
  cloneOnComputer(sessionId: string, hostId: string, url: string, branch?: string): Promise<void>;
  /** Opens a terminal in the active space signing in to `what` on the computer, closing any window. */
  signInOnComputer(hostId: string, what: ComputerSignIn): Promise<void>;
  closeSheet(): void;
  /** Each browser pane reports the rect its native view paints; null when it stops (unmount, no
   *  page). The registration point for W2's no-overlay invariant. */
  setBrowserRect(itemId: string, rect: { x: number; y: number; width: number; height: number } | null): void;
  /** A modal is up until the returned function is called. */
  openModalLayer(): () => void;
  /** W4 broadcasts: one settled action for the ticker's ring buffer / the driving flag flip. */
  applyBrowserAction(p: { browserId: string; text: string; ok: boolean; ts: number }): void;
  applyBrowserDriving(p: { browserId: string; driving: boolean }): void;
  applyTerminalDriving(p: { terminalId: string; driving: boolean }): void;
  applyMachineState(s: MachineState): void;
  applySimulatorState(s: SimulatorState): void;
  applyGoalChanged(p: { sessionId: string; goal: Goal | null }): void;
  /** Read this session's goal from the server, for a pane that just mounted. */
  refreshGoal(sessionId: string): Promise<void>;
  /** Start pursuing an objective on this session. The objective is also its first turn. */
  startGoal(sessionId: string, objective: string, tokenBudget?: number | null): Promise<void>;
  /** Pause, abandon — or, from the agent's side, complete and blocked. */
  setGoalStatus(sessionId: string, status: GoalStatus, note?: string | null): Promise<void>;
  resumeGoal(sessionId: string): Promise<void>;
  clearGoal(sessionId: string): Promise<void>;
  setMachineGrab(machineId: string, on: boolean): void;
  applyMachineImageProgress(p: MachineImageProgress): void;
  setMachineScale(machineId: string, mode: "fit" | "actual"): void;
  /** Re-read one space's sessions, or every space of the active profile's. */
  refreshSessions(spaceId?: string | null): Promise<void>;
  /** Seed sessionSpace + statuses for every space (boot, reconnect, unknown-session broadcasts). */
  refreshAllSessions(): Promise<void>;
  /** A session's full row, read from the server when this window holds only its list row
   *  (`allSessions` has what `sessions.listAll` lists, not a session's options or checkout). Lands in
   *  `sessions`, like an opened session's. Null when the session is gone. */
  loadSession(id: string): Promise<Session | null>;
  /** Every session in the profile, as rows — what the MCP activity list names its calls from.
   *  Fetched on demand rather than held in state: the store keeps rows for the spaces that are open,
   *  and a list that wants all of them asks the server, which already has them in one query. */
  listAllSessions(profileId?: string | null): Promise<SessionListRow[]>;
  /** Put a waiting_permission session's pane in front of the user — switching space if needed — which
   *  is what surfaces its card, since Transcript autofocuses the first pending permission of a focused
   *  pane. With no argument it chooses one (the active space first); a permission notification passes
   *  the session its own row names. False when there was nothing to land on. */
  jumpToPermission(sessionId?: string | null): Promise<boolean>;
  /** Bring a session to the main view from any list — the notifications feed, the Usage tab's
   *  leaderboard, the sidebar — and hand it the keyboard. A session of another profile switches the
   *  window to that profile first. False when its space holds no item for that session, so a caller
   *  with a fallback can take it. */
  revealSession(sessionId: string, spaceId: string | null): Promise<boolean>;
  /** Bring a session's request into view: a sub-agent's on its card in its lead's Agents tab, where
   *  the count on the lead's row also goes; anything else, or a sub-agent whose lead this window does
   *  not hold, in its own pane. False when neither landed. */
  revealRequest(sessionId: string, spaceId: string | null): Promise<boolean>;
  /** Load (or catch up) a session's transcript. A first open reads from the end (`transcript-paging.ts`):
   *  the last screenful first, drawn as soon as it lands, then the rest of the tail in front of it,
   *  which is when the promise settles. After that, events after the last known seq are fetched and
   *  reduced. A second open while a read is on its way returns at once and reads nothing; with `join`
   *  it settles with that read instead, and fails if it fails. */
  openSession(id: string, opts?: { join?: boolean }): Promise<void>;
  /** Say these sessions' transcripts are on screen, so the window keeps them; the function returned
   *  lets go. One nothing holds is dropped after a grace (`transcript-retention.ts`). */
  holdTranscripts(ids: readonly string[]): () => void;
  /** Read the end of a session's log ahead of its open (`tail-cache.ts`), so a click on its row paints
   *  without waiting on the server. Nothing for a session already held, already read or running. */
  prefetchSession(id: string): void;
  /** Read the stretch of an opened transcript before what it holds, and put it in front. Nothing when it
   *  already starts at the log's start. */
  loadEarlierEvents(id: string): Promise<void>;
  /** Read back until the transcript holds `seq` — 0 for the whole log. */
  loadEventsThrough(id: string, seq: number): Promise<void>;
  /** Read the harness sub-agents a transcript's session started before the stretch it holds, into
   *  `earlierAgents`, without reading that stretch. Nothing when it holds the whole log or has read them. */
  loadEarlierAgents(id: string): Promise<void>;
  /** Persisted events apply at once; ephemeral `assistant_delta`s are buffered and land on the next
   *  painted frame — see `pendingDeltas` for why that is where the app's power goes. */
  applySessionEvent(ev: LiveSessionEvent): void;
  /** Write every buffered delta into its transcript now. Scheduled per frame by `applySessionEvent`;
   *  called directly only where a caller must see the stream's current text without waiting. */
  flushSessionDeltas(): void;
  applySessionStatus(sessionId: string, status: SessionStatus): void;
  /** `turn` left out keeps what the session's last read said: a reorder shown before the server
   *  answers knows nothing about the turn. */
  applySessionQueue(sessionId: string, queued: QueuedPrompt[], move?: PendingMove | null, turn?: QueueTurn | null): void;
  applyPlanLimits(limits: PlanLimits[]): void;
  refreshPlanLimits(): Promise<void>;
  refreshSessionQueue(sessionId: string): Promise<void>;
  refreshSavedTurns(sessionId: string): Promise<void>;
  applySavedTurns(sessionId: string, seqs: number[]): void;
  /** Save a turn, or unsave it. Shown at once and put back if the server refuses. */
  saveTurn(sessionId: string, seq: number, saved: boolean): Promise<void>;
  listSavedTurns(profileId: string): Promise<{ entries: SavedTurn[]; total: number }>;
  /** Bring a session forward at one of its prompts — `revealSession`, then the track takes `promptFor`. */
  revealPrompt(sessionId: string, spaceId: string | null, seq: number): Promise<boolean>;
  promptTaken(n: number): void;
  dequeuePrompt(sessionId: string, queuedId: string): Promise<void>;
  releaseQueuedPrompt(sessionId: string, queuedId: string): Promise<void>;
  /** Open a queued message for editing. It is held, so the queue will not send the old text while
   *  the new one is typed. False when it had already gone out — there is nothing left to edit. */
  beginQueuedEdit(sessionId: string, queuedId: string): Promise<boolean>;
  /** Close an edit without saving: the message goes back to waiting its turn as it was. */
  cancelQueuedEdit(sessionId: string, queuedId: string): Promise<void>;
  /** Save an edit. A message that went out before the save is not lost: the edit lands in the
   *  session's draft, and a toast says why. */
  saveQueuedEdit(sessionId: string, queuedId: string, text: string, drivenBy?: string): Promise<void>;
  /** Move a queued message in front of `before`, or to the end. Shown at once — a dragged row that
   *  waited on the round trip would snap back before it moved — and the server's broadcast, which
   *  follows, is the order that stands. */
  moveQueuedPrompt(sessionId: string, queuedId: string, before: string | null): Promise<void>;
  /** Create a session, open its item in the main view, open its transcript, and give its prompter the
   *  keyboard. It goes to `input.spaceId`, else the current space — the space of the session in focus.
   *  When `edge` is supplied with a target leaf, it opens there the way a dragged row would. */
  newSession(input: Omit<CreateSessionInput, "spaceId"> & { spaceId?: string | null }, targetLeafId?: string | null, edge?: DropEdge): Promise<string | null>;
  /** The one instant-create path behind "+", ⌘N and the palette's plain "New session" (W3): no
   *  questions — last-used agent (else FALLBACK_AGENT), the space's own folder, the model last sent
   *  on with that agent (`lastModels`, else the adapter's default) and the default permission mode;
   *  its prompter gets the keyboard. Everything else is changed on the prompter's chips afterwards. `spaceId`
   *  names the space (a space section's own +); omitted, the current space. */
  newSessionInstant(targetLeafId?: string | null, edge?: DropEdge, spaceId?: string | null): Promise<string | null>;
  /** Make a fresh `git worktree` and open a session in it (W2), rather than in the space folder.
   *  Fails loudly when the space is not a git repository — there is no worktree to fall back to,
   *  and silently landing in the space folder would be the collision the user asked to avoid. */
  newSessionInWorktree(targetLeafId?: string | null, spaceId?: string | null, named?: { title: string | null; base: string | null }): Promise<void>;
  /** Arm (or with null, disarm) inline rename for the pane holding this item. */
  requestRename(itemId: string | null): void;
  /** `drivenBy`: from a caller that awaited something first, the agent driving the window when it
   *  began (`appDriver`); otherwise read at the send. */
  sendMessage(id: string, text: string, afterGroupId?: string, drivenBy?: string): Promise<void>;
  /** ⌘⇧↩ "dispatch" (Plan 13 W2): ONE gesture = create a session that inherits the composer's whole
   *  setup (agent, model, effort, permission mode, and the environment the under-strip currently
   *  names — a worktree if that is what the selector shows), send the draft + attachments + mentions
   *  to it, record the `user-dispatch` origin, and bring its pane in BESIDE without focusing it.
   *  The draft clears exactly as a normal send; an empty draft is a no-op. */
  dispatchDraft(sessionId: string): Promise<void>;
  /** Ask the last user message again, as a NEW turn. Not a regenerate — no adapter can rewind a
   *  conversation, so the superseded answer stays in the transcript and in the agent's context.
   *  A no-op while a turn is live, and a no-op when the user has not sent anything yet. */
  retryLastTurn(id: string): Promise<void>;
  interruptSession(id: string): Promise<void>;
  /** Stop every sub-agent under a session, at any depth, and leave the session itself alone. */
  stopSubagents(id: string): Promise<void>;
  /** Write this session's transcript out as Markdown, to a file the USER names in a native dialog.
   *  Resolves the saved path, or null when they cancelled — and null too where there is no bridge to
   *  ask with (jsdom, and a renderer that loaded before the preload). */
  exportSession(id: string): Promise<string | null>;
  /** The whole conversation as the Markdown `exportSession` writes, or null for a session not here. */
  sessionMarkdown(id: string): Promise<string | null>;
  /** The Share sheet for a session — `/share`, and the session's ⋯ menu. */
  shareSession(id: string): void;
  /** Share from the title menu: the chat printed to a PDF and handed to the share sheet at `at`, or
   *  saved where the person says where there is no share sheet. False when no PDF was made; a
   *  failure is said in a toast. */
  shareSessionPdf(id: string, at?: { x: number; y: number }): Promise<boolean>;
  /** What a shared page of the session is built from, read whole from the server and the disk
   *  (share/gather.ts). Null for a session this window does not know. */
  gatherShare(id: string): Promise<SharedSession | null>;
  /** Rate one assistant message, or with null take an earlier rating back. Optimistic: the verdict
   *  is on screen before the round trip, because a thumb that waits on the disk reads as a dead
   *  button. The broadcast that follows lands on the same reducer and settles to the same state. */
  rateMessage(sessionId: string, messageId: string, rating: Rating | null): Promise<void>;
  respondPermission(id: string, requestId: string, decision: PermissionDecision, answers?: AskAnswers, scope?: AlwaysScope): Promise<void>;
  setSessionOptions(id: string, o: SessionOptions): Promise<void>;
  /** Move a session between Build and Plan (the prompter's mode chip), parking and restoring the
   *  permission mode around the trip. See the implementation for why the parking is necessary. */
  setSessionMode(id: string, mode: SessionMode): Promise<void>;
  /** Choose the permission a read-only mode will hand back to Build, without leaving that mode. */
  setParkedPermission(id: string, permissionMode: string): Promise<void>;
  /** Switch an unstarted session's agent (prompter model picker). The server refuses once events exist —
   *  cross-agent rows go unavailable there, so this is only ever called while it is legal. */
  setSessionAgent(id: string, agentKind: AgentKind): Promise<void>;
  /** Move a session that has run onto another agent: the server writes a hand-off note of the
   *  conversation and the new agent starts fresh with it (`sessions.switchAgent`). */
  switchSessionAgent(id: string, agentKind: AgentKind, model: string | null): Promise<void>;
  /** The active space's failover policy, or null before it has been read. Null is "not known yet"
   *  rather than "off" — a switch rendered off against an unread row would lie for one frame and
   *  then jump. */
  failover: FailoverPolicy | null;
  loadFailover(): Promise<void>;
  setFailover(policy: FailoverPolicy): Promise<void>;
  /** Laya's status, or null before Settings first reads it. `laya.changed` keeps it current after —
   *  an install reports as it goes, and the step count moves while agents work. */
  laya: LayaStatus | null;
  loadLaya(): Promise<void>;
  /** Cloud machines and the gcloud and bl sign-ins, or null before Settings ▸ Devices first reads them. Add
   *  makes the machine in the active space, of `spec` or the default shape; Update changes what a Blaxel
   *  sandbox allows after create; Remove deletes one and its disk or volume. */
  cloud: CloudStatus | null;
  loadCloud(): Promise<void>;
  chooseGcp(billingAccount: string, project: string | null): Promise<void>;
  addCloudHost(provider: DriverId, spec?: CloudHostSpec, accountId?: string): Promise<void>;
  updateCloudHost(id: string, spec: CloudHostSpec): Promise<void>;
  /** Machines restarting after a memory change, until the machine itself answers, and those that did
   *  not answer within CLOUD_RESTART_LIMIT_MS. */
  cloudRestarts: Record<string, "restarting" | "unreachable">;
  awaitCloudRestart(id: string): Promise<void>;
  removeCloudHost(id: string): Promise<void>;
  /** Machines, disks and volumes with Realm's label that no row holds, or null before Settings ▸
   *  Devices first asks. Listed only: Realm deletes none of them. */
  cloudMade: { made: MadeByRealm[]; problems: string[] } | null;
  loadCloudMade(): Promise<void>;
  disconnectCloud(provider: CloudAccountProvider, accountId?: string): Promise<void>;
  reconnectCloud(provider: CloudAccountProvider, account: string, accountId?: string): Promise<void>;
  addCloudAccount(input: CloudAccountAdd): Promise<void>;
  removeCloudAccount(id: string): Promise<void>;
  setDefaultCloudAccount(provider: CloudAccountProvider, id: string): Promise<void>;
  installLaya(): Promise<void>;
  setLayaMode(mode: LayaMode): Promise<void>;
  deleteLayaLog(): Promise<void>;
  trainLaya(): Promise<void>;
  cancelLayaTraining(): Promise<void>;
  recordLaya(simulatorId: string, apps: string[]): Promise<void>;
  stopLayaRecording(): Promise<void>;
  deleteLayaRecordings(): Promise<void>;
  applyLaya(status: LayaStatus): void;
  /** Move an unstarted session to another of its space's environments (the under-strip's workspace
   *  selector, Plan 12 W1). Same server guard as the agent switch — after the first event the chip is a
   *  label, so this is only ever called while it is legal. */
  setSessionEnvironment(id: string, environmentId: string): Promise<void>;
  /** The id of a project's own checkout, made if no session has run there yet. */
  projectCheckout(projectId: string): Promise<string>;
  /** The selector's "New worktree…": make the worktree (titled from the draft's first words, or the
   *  server's "session" default) AND move the session into it — one action, so creating without
   *  selecting cannot happen. */
  moveSessionToNewWorktree(sessionId: string): Promise<void>;
  /** Move a STARTED session (the Move sheet). Resolves when the move is done or queued; a refusal
   *  rejects, for the sheet to say. */
  moveSession(sessionId: string, to: MoveTarget, opts: { keepSourceChanges: boolean; when: MoveWhen }): Promise<void>;
  cancelSessionMove(sessionId: string): Promise<void>;
  /** What the Move sheet shows before anything happens (`sessions.moveOptions`). */
  sessionMoveOptions(sessionId: string): Promise<MoveOptions>;
  /** Sidebar's "Move to space…" (item context menu). Same server guard as the agent/environment
   *  switches — closes the item out of the current space's layout first, then re-homes it; any open
   *  terminal for the session is torn down client-side to match the server's teardown. */
  moveSessionToSpace(sessionId: string, spaceId: string): Promise<void>;
  /** Fetch a space's servers into `connectors` (plus-menu open, `mcp.changed`). */
  refreshConnectors(spaceId: string): Promise<void>;
  /** Fetch a space's browser origin allowlist into `browserAllowlists` (Connections tab mount). */
  refreshBrowserAllowlist(spaceId: string): Promise<void>;
  /** Persist a space's browser origin allowlist AND push it into every live browser view of that
   *  space, so the fence moves without a pane reopen (Plan 14 W4). null = back to allow-all. */
  setBrowserAllowlist(spaceId: string, allowlist: string[] | null): Promise<void>;
  /** Fetch a space's computer-use allowed-apps list (Connections tab mount). */
  refreshComputerAllowedApps(spaceId: string): Promise<void>;
  /** Settings ▸ Computer use: each space's `realm-computer` provider as the gateway reports it FOR
   *  THAT SPACE — null when it reports none. Kept apart from `mcpProviders`, which is the one space a
   *  Connections panel has open; a page that lists every space cannot share a list keyed to one. */
  computerControl: Record<string, McpProvider | null>;
  refreshComputerControl(spaceId: string): Promise<void>;
  /** The space's own switch, from the page that gathers them. The switch stays the space's: this is
   *  the same provider write the Connections tab makes, and that tab hears of it on its next read. */
  setComputerControl(spaceId: string, enabled: boolean): Promise<void>;
  /** Persist a space's computer-use allowed-apps list. The server stores what it will really honour
   *  — a forbidden bundle id is dropped rather than accepted — so the list it returns is what lands
   *  in the store, never the one that was sent. */
  setComputerAllowedApps(spaceId: string, apps: string[]): Promise<void>;
  /** Refresh `agentProbe`. Unforced calls (prompter mount, onboarding) ride the server's TTL cache and
   *  are deduped here too; `force` is the install card's "Check again" and its window-focus refresh. */
  probeAgents(force?: boolean): Promise<void>;
  /** Probe one agent, fresh, and put its row in `agentProbe` — for a screen that leads with one or
   *  two agents and must not wait on the slowest of all of them (an ACP agent's model listing can
   *  take half a minute; `agents.probe` answers when every adapter has). */
  probeAgent(kind: AgentKind): Promise<void>;
  /** Refresh `cliStatus`. Unforced rides the server's caches; `force` is "Check for updates" and the
   *  refresh after an install finishes. */
  refreshCliStatus(force?: boolean): Promise<void>;
  runCliAction(kind: AgentKind, action: "install" | "update"): Promise<void>;
  /** Start signing this agent in, in `spaceId` (else the current space). The panes it opens are the
   *  feedback — in `sessionId`'s side pane, the session whose card asked. */
  startSignIn(kind: AgentKind, spaceId?: string | null, sessionId?: string | null): Promise<void>;
  /** Sign `kind` in from the first run, with no space: the CLI's own login, its page in the browser,
   *  and a code typed back if it asks. Progress lands in `agentSignIns`; a finished one re-probes. */
  startAgentSignIn(kind: AgentKind): Promise<void>;
  sendAgentSignInCode(kind: AgentKind, code: string): Promise<void>;
  cancelAgentSignIn(kind: AgentKind): Promise<void>;
  /** First run's sign-in finished in the browser: bring this window back, if Realm is not in front. */
  raiseAfterSignIn(): Promise<void>;
  /** An `agentSignIn.changed` event, or a start's own answer. */
  applyAgentSignIn(s: AgentSignIn): void;
  /** Re-read the accounts; `ask` has each CLI asked again about the ones not asked lately. */
  refreshAccounts(ask?: boolean): Promise<void>;
  /** Make a new account for `kind` and start its CLI's login in its folder. Answers with its id. */
  addAccount(kind: AgentKind): Promise<string>;
  signInAccount(id: string): Promise<void>;
  sendAccountSignInCode(accountId: string, code: string): Promise<void>;
  cancelAccountSignIn(accountId: string): Promise<void>;
  renameAccount(id: string, label: string): Promise<void>;
  removeAccount(id: string): Promise<void>;
  /** Run a session on another account of its agent — `null` is the CLI's own. */
  setSessionAccount(id: string, accountId: string | null): Promise<void>;
  /**
   * Whether this SPACE lets Realm finish a sign-in itself, including the click on Authorize.
   *
   * Read and written per call rather than held in store state, unlike the app-level switches loaded
   * at boot: this one is keyed by space, and the only surface that shows it is a panel that already
   * mounts for one space and fetches its own rows. Caching it globally would mean a value in the
   * store that is only true for whichever space was looked at last.
   */
  spaceSignInEnabled(spaceId: string): Promise<boolean>;
  setSpaceSignInEnabled(spaceId: string, enabled: boolean): Promise<void>;
  applyCliOutput(e: CliJobOutput): void;
  applyCliDone(e: CliJobEnd): void;
  /** Drop a finished job's output panel. A running job cannot be dismissed — hiding output while a
   *  package manager is still writing to the machine is the one moment it matters most. */
  dismissCliJob(kind: AgentKind): void;
  /** The Usage tab's read. Returns rather than stores, for the same reason `importScan` does: it is
   *  a range's worth of rows that only one panel ever looks at, and parking it globally would keep
   *  it alive for every pane that never opens Settings. */
  usageSummary(p: { from: number; to: number; bucket: UsageBucketKind; spaceId: string | null; profileId: string | null }): Promise<UsageSummary>;
  /** Days Realm was used, for the activity calendar. Unscoped by design — see `usage.activeDays`. */
  usageActiveDays(p: { from: number; to: number }): Promise<UsageDay[]>;
  /** Settings ▸ Memory's reads and writes. Returned rather than stored, like `usageSummary`: one page
   *  looks at them, and only while it is open. */
  resourcesSnapshot(fresh: boolean): Promise<ResourceReport>;
  resourcesPolicies(): Promise<ResourcePolicies>;
  resourcesSetPolicy(key: ResourcePolicyKey, value: number | boolean): Promise<ResourcePolicies>;
  resourcesFree(action: FreeAction): Promise<{ freed: number }>;
  /** Settings ▸ Storage's read and its cleanups, returned rather than stored for the same reason. The
   *  browser row's entries are cleared by the app, which owns the live partitions; every other row by
   *  the server, which checks each entry again first. */
  storageReport(fresh: boolean): Promise<StorageReport>;
  storageClean(kind: StorageKind, entries: StorageEntry[]): Promise<StorageCleanResult>;
  setUsageBudget(budget: UsageBudget): Promise<UsageBudget>;
  /** The page about you's one read. Returns rather than stores, like `usageSummary`: one page looks
   *  at it, and only while it is open. */
  usageRecords(): Promise<UsageRecords>;
  /** Pick a picture in the native dialog and make a copy of it yours. A cancelled dialog changes
   *  nothing. */
  chooseAvatar(): Promise<void>;
  /** Go back to the initial. Deletes the copy; the original was never Realm's to touch. */
  removeAvatar(): Promise<void>;
  /** `avatar.changed`: another window chose or removed a picture, or this one's own change echoed. */
  applyAvatarChanged(path: string | null): void;
  /** Scan the agent CLIs' stores. Returns the answer rather than storing it: a scan is hundreds of
   *  candidates the Import panel holds while the user edits targets, and parking that in the global
   *  store would keep it alive for every pane that never opens the panel. */
  importScan(): Promise<ImportScan>;
  /** Apply a selection, then refresh the surfaces it may have changed (spaces, items and the skills
   *  library all move under an import) so the sidebar reflects it without a reconnect. */
  importApply(selection: ImportApplyParams): Promise<ImportResult>;
  /** The imported sessions already in a space, for the Import panel's "Sort sessions in Imported". */
  importRefileScan(spaceId: string): Promise<{ sessions: ImportRefileCandidate[] }>;
  /** Move the ones the user filed, then refresh spaces and items as `importApply` does. */
  importRefileApply(selection: ImportRefileParams): Promise<ImportRefileResult>;
  /** Remember the agent a fresh session should use (onboarding's default-agent pick). Same setting the
   *  prompter's agent chip writes, so the two never disagree. */
  setDefaultAgent(kind: AgentKind): Promise<void>;
  /** Show the session's terminal, wherever `showSessionTerminal` puts it, and TYPE `command` into it
   *  without a trailing newline: Realm offers the command, the user presses Return. Nothing here ever
   *  runs an installer. */
  prefillTerminal(sessionId: string, command: string): Promise<void>;
  setDraft(sessionId: string, text: string): void;
  /** Drop an element picked in a browser pane — or a part of Realm's own window (app-pick/) — into a
   *  session's composer, as a chip. Answers the label the chip went in under, so the picker can name
   *  what it just sent — or null when the draft is already carrying `MAX_ELEMENT_CHIPS`. */
  addElementChip(sessionId: string, element: PickedElement): string | null;
  /** Plan 26 W7d: an annotation — several elements pinned on one page and Sent together — as ONE chip,
   *  `@[3 annotations]`, whose sidecar entries share its label and carry their pin numbers. `shot` is
   *  the screenshot of the pins, named so the agent is told which attachment shows them. Answers the
   *  label, or null when the draft cannot carry that many more elements. */
  addAnnotationChip(sessionId: string, elements: readonly BrowserPickedElement[], shot: string | null): string | null;
  /** Point this draft at another session. Answers why it refused, so the pane can say so. */
  addSessionRef(sessionId: string, ref: SessionRef): "ok" | "self" | "duplicate" | "full";
  removeSessionRef(sessionId: string, refId: string): void;
  /** The space's panes for the `@` list, the window's open ones first. */
  spaceTabs(sessionId: string): Promise<SpaceTab[]>;
  /** Put these panes' cards beside the draft and read each one's size. A pane already there, or past
   *  `MAX_TAB_REFS`, is left out. */
  addDraftTabs(sessionId: string, tabs: readonly TabEntry[]): void;
  removeDraftTab(sessionId: string, itemId: string): void;
  /** A sent card was clicked: go to its pane, or say it is closed. */
  openTabCard(card: TabCard): Promise<void>;
  /** Register a pasted link as a chip and hand back the chip, or null for a URL Realm cannot name
   *  (`describeLink`) — in which case the paste goes through as text. The composer inserts the
   *  token at its caret; this only owns the sidecar, which is why it does not touch the draft. */
  addLinkChip(sessionId: string, url: string): LinkChip | null;
  /** Name a file, a Library item or an app in a draft: the sidecar entry for an `@[label]` token, under
   *  the first of `candidates` no other chip in the draft wears. Answers that label — the composer
   *  writes the token, this only owns what it stands for. */
  addMentionRef(sessionId: string, ref: UnlabelledRef, candidates: readonly string[]): string;
  /** Ask main what is installed. Cheap to repeat: main keeps its scan and re-reads only a folder
   *  that changed. */
  loadInstalledApps(): Promise<void>;
  /** Fetch the icons of these apps that are not already held. */
  ensureAppIcons(paths: readonly string[]): Promise<void>;
  /** Connect one of the marketplace's apps to a space: create its MCP server row (once) and start
   *  OAuth, handing back the URL to open. */
  /** `added` is a connector with no sign-in (`oauth: "none"`): the row is all there is to make. */
  connectApp(spaceId: string, connectorId: string, client?: { clientId: string; clientSecret?: string }): Promise<(McpSignInStart | { kind: "added" }) & { serverId: string }>;
  /** Fetch a space's skills library into `spaceSkills` (session open, `skills.changed`). */
  refreshSkills(spaceId: string): Promise<void>;
  /** Fetch a session's user-defined slash commands into `sessionCommands` (session open): its space's,
   *  its working folder's `.claude/commands`, and the user-level ones. */
  refreshCommands(sessionId: string): Promise<void>;
  /** Expand one user command's template against what was typed after it. Straight through to the
   *  server, which owns the placeholder rules — the renderer must not grow a second copy of them. */
  expandCommand(sessionId: string, name: string, args: string): Promise<{ text: string; missing: string[] }>;
  /** Fetch a space's project scripts into `spaceScripts` (session open, `scripts.changed`). */
  refreshScripts(spaceId: string): Promise<void>;
  /* The execution sandbox, straight through to the server. No slice: nothing outside the settings
     panel reads it, and the policy is recomputed from the machine's own layout on every read, so a
     cached copy would be a second answer that can disagree with the one a spawn actually uses. */
  getSandbox(spaceId: string): Promise<SandboxState>;
  setSandbox(spaceId: string, prefs: ExecutionSandboxPrefs | null): Promise<SandboxState>;
  /** The active space's primary checkout — what ⌘⇧P searches. Null before environments land,
   *  which is a case the palette must say something about rather than showing an empty list. */
  projectCwd(): string | null;
  /** File names in a checkout: `cwd` when named (a documents pane searches its own, a question's file
   *  field its session's workspace), else the active space's primary. */
  searchProjectFiles(query: string, cwd?: string | null): Promise<ProjectFilesResult | null>;
  searchProjectText(query: string): Promise<ProjectGrepResult | null>;
  /** Which question the palette is asking. ⌘K is "all"; ⌘⇧P opens the same surface narrowed. */
  paletteMode: PaletteMode;
  setPaletteOpen(open: boolean, mode?: PaletteMode): void;
  /**
   * ⌘P: the documents pane, with the keyboard in its search — the one place a file is found, opened
   * or made. The pane of the session the keyboard is in (or the one the focused side pane serves) as
   * a tab of its side pane, the way the side pane's Documents opens it; with no session, the space's.
   */
  findInDocuments(): Promise<void>;
  /** The pane that acted on `documentsAsk` says so, so a pane that mounts later — the same one, back
   *  from a space switch — is not asked again. A newer ask than `seq` is left for its own pane. */
  takeDocumentsAsk(seq: number): void;
  /**
   * A tool picked on a blank browser tab's new-tab page. It opens where the tab stood — a tab of the
   * same strip, or the pane the browser had — and the blank tab goes. A terminal starts in, and
   * documents open on, the checkout of the session the tab's side pane serves.
   */
  openFromNewTab(itemId: string, tool: NewTabTool): Promise<void>;
  setKeybindings(rules: readonly Keybinding[]): void;
  /* Each of these re-reads the space's scripts afterwards, and the refresh is load-bearing rather
     than cosmetic: `spaceScripts` is what `ownsScriptCommand` reads SYNCHRONOUSLY when a keystroke
     arrives, so a stale copy is a bound key that does nothing (or worse, one that runs a script the
     user just deleted). */
  saveScript(spaceId: string, script: ScriptInput): Promise<void>;
  removeScript(spaceId: string, id: string): Promise<void>;
  reorderScripts(spaceId: string, ids: string[]): Promise<void>;
  /** Whether the active space defines the script this `script.<id>.run` id names. Synchronous on
   *  purpose: the keybinding hook must decide whether to swallow the keystroke before it returns. */
  ownsScriptCommand(commandId: string): boolean;
  /** Run a project script by its `script.<id>.run` command id, in the active space, and adopt the
   *  terminal it opens. Returns false when this space defines no such script. */
  runScriptCommand(commandId: string): Promise<boolean>;
  /** One skill, whole — the Library's skill viewer. A pass-through: the document is what the viewer
   *  is showing right now, not app state a second surface could want, so nothing is cached. */
  readSkill(spaceId: string, id: string): Promise<SkillDetail>;
  /** One file bundled beside a `SKILL.md`, on the same terms. */
  readSkillFile(spaceId: string, id: string, rel: string): Promise<{ text: string; truncated: boolean }>;
  /** Fetch the scan sources into `spaceSkillSources`. Separate from `refreshSkills` because the panel
   *  wants it and the composer never does — a session open should not pay for it. */
  refreshSkillSources(spaceId: string): Promise<void>;
  /** Add/remove a user scan directory, then re-read this space's list and sources. */
  addSkillScanRoot(spaceId: string, path: string): Promise<void>;
  removeSkillScanRoot(spaceId: string, path: string): Promise<void>;
  /** The native folder picker, then `addSkillScanRoot` — the same two-step `pickAndLinkProject` uses,
   *  so the panel never has to reach past the store for a dialog. */
  pickAndAddSkillScanRoot(spaceId: string): Promise<void>;
  /** Toggle one skill for ONE space (the settings panel), then re-read that space's library. */
  setSkillEnabled(spaceId: string, id: string, enabled: boolean): Promise<void>;
  /** Move a skill's defining scope into `spaceId`'s profile (W4's "Move to profile"), then re-read. */
  promoteSkill(spaceId: string, id: string): Promise<void>;
  /** Pin a profile-scoped skill to `spaceId` alone (W4's "Move to this space"), then re-read. */
  demoteSkill(spaceId: string, id: string): Promise<void>;
  /** Take or decline Realm's newer version of an edited bundled skill, then re-read `spaceId`. */
  updateBundledSkill(spaceId: string, id: string): Promise<void>;
  keepEditedSkill(spaceId: string, id: string): Promise<void>;
  /** `mcp.test`, resolved to the caller: the result is per-click UI state, not store state. The rest of
   *  the MCP actions live with the gateway slice below (`refreshMcpServers` and friends). */
  testMcpServer(id: string): Promise<McpTestResult>;
  cancelMcpTest(id: string): Promise<void>;
  /** Fetch a space's memory document + AGENTS.md state into `spaceMemory`. */
  refreshMemory(spaceId: string): Promise<void>;
  /** Replace the memory document. The caller must already be under MEMORY_DOC_MAX — the panel refuses
   *  to send an over-cap doc rather than let the server truncate or reject it invisibly. */
  saveMemoryDoc(spaceId: string, doc: string): Promise<void>;
  /** Turn the managed AGENTS.md on/off. The server refuses outside Realm-created folders; the panel
   *  never offers the toggle there, so a refusal here is a real race, surfaced via `run`. */
  setAgentsFile(spaceId: string, enabled: boolean): Promise<void>;
  /** Fetch what one session's agent actually loads into `sessionMemorySources`. */
  refreshMemorySources(sessionId: string): Promise<void>;
  /** Fetch a profile's icon asset library into `iconAssets`. */
  refreshIconAssets(profileId: string): Promise<void>;
  /** Ask Claude for an SVG icon from a description, save it, and prepend it into `iconAssets`. Can
   *  take a few seconds (a real model call) — callers show a spinner, not an optimistic result. */
  generateIcon(profileId: string, prompt: string): Promise<IconAsset>;
  /** The icon picker's "Uploaded" tab: native single-image picker, then upload; null if cancelled. */
  uploadIconImage(profileId: string): Promise<IconAsset | null>;
  /** A file DROPPED on the icon picker, rather than chosen through the OS dialog. Resolves the
   *  path Electron pins to the File and uploads it the same way; rejects with a sentence for a
   *  file that is not an image or that has no file on disk (a picture dragged out of a browser). */
  uploadIconFile(profileId: string, file: File): Promise<IconAsset>;
  /** Remove a generated/uploaded icon from the library. Any space still pointing at it degrades to
   *  the folder glyph (`SpaceIcon`'s missing-asset fallback) — the caller is responsible for warning
   *  if a space in view uses it. */
  deleteIconAsset(profileId: string, id: string): Promise<void>;
  /** Attach dropped or pasted Files. A dropped file already has a path; a pasted one does not, and is
   *  written under Realm's home first (see main/attachments.ts). */
  attachFiles(sessionId: string, files: readonly File[]): Promise<void>;
  /** The prompter's attach button — the native multi-select picker. */
  attachFromPicker(sessionId: string): Promise<void>;
  /** The "+" menu's Folder… — the native folder picker, each folder a chip the agent is given the
   *  path of, exactly as one dragged in from Finder is. */
  attachFoldersFromPicker(sessionId: string): Promise<void>;
  /** Attach files already on disk and already described — a browser pane's screenshot, which main
   *  wrote and measured. Same path as a drop: the same cap, the same dedupe by path. */
  attachPicked(sessionId: string, picked: readonly PickedAttachment[]): void;
  /** Attach files by path — a file listed by the documents pane, added to the next message. Main
   *  describes them, as it does a drop; one that is no longer on disk is said, not silently skipped. */
  attachPaths(sessionId: string, paths: readonly string[]): Promise<void>;
  /** Drop one pending attachment (its chip's ×). Keyed by path, which is unique within the row. */
  removeAttachment(sessionId: string, path: string): void;
  /**
   * The session's terminal, where Settings ▸ General puts it. The side pane's Terminal (or, docked at
   * the foot, the session bar's toggle), ⌘J and View ▸ Show Terminal all run this, so they cannot drift
   * apart.
   *
   * Right, the default: a tab of the session's side pane, with the keyboard — the one it already has,
   * or a new shell started in its checkout. Like the bar's other side-pane buttons, a second press goes
   * to it rather than putting it away. Bottom: the dock at the pane's foot, which a second press hides.
   */
  showSessionTerminal(sessionId: string): Promise<void>;
  /** Get-or-create the terminal behind an already-open panel (restore path after a reload). No-op once
   *  known, so a session whose panel stays shut never reaches the server. */
  ensureSessionTerminal(sessionId: string): Promise<void>;
  /** Dock something to this session pane's right-hand strip, replacing whatever was there. Passing
   *  what is already docked closes it, so one call serves every toggle that opens this strip. */
  toggleSessionDock(sessionId: string, dock: SessionDock): void;
  /** Undock. Nothing is destroyed — this closes a view. */
  closeSessionDock(sessionId: string): void;
  /** Open the quick chat, making its session if there is not one already. A second call is a no-op:
   *  there is one quick chat, and a button that stacked windows would be a way to lose one. */
  openQuickChat(): Promise<void>;
  /** Close it, which DELETES the session — the window is the only place it was ever shown, so
   *  leaving the row behind would be leaving litter nobody asked to keep. One that was saved to a
   *  space is that space's session and is left alone. */
  closeQuickChat(): Promise<void>;
  /** Save the quick chat to a space (`sessions.keep`). The window stays up. */
  keepQuickChat(spaceId: string): Promise<void>;
  /** Put the window away and bring the saved chat forward as the session it now is. */
  openKeptQuickChat(): Promise<void>;
  /** Where the window sits, from a drag. Clamped by the window itself, which is the only thing that
   *  knows how big it is. */
  setQuickChatPos(pos: { x: number; y: number }): void;
  /** Another page opened or deleted the quick chat: take it as the setting has it now. */
  syncQuickChat(): Promise<void>;
  /** The quick chat panel was opened (main/quick-chat-panel.ts): wear the look as it is set now, show
   *  the chat there is, and make one when there is none. Only the panel's own page calls this. */
  showQuickChatPanel(): Promise<void>;
  /** Show files in the media viewer, replacing whatever it was showing. Loads the owner session's
   *  transcript when it is not held yet, so the exchange can be drawn as it arrives. */
  openViewer(input: OpenViewerInput): void;
  closeViewer(): void;
  openVoice(sessionId: string, held?: boolean): void;
  closeVoice(): void;
  /** A message heard in voice mode, sent to the session marked as spoken. The draft and its chips stay. */
  sendSpoken(id: string, text: string): Promise<void>;
  /** A view the agent wrote, on the person's click (agent-view-controls.ts): its text goes on a new line
   *  after the draft, never in place of it, and the prompter takes focus (`viewFills`). */
  fillFromView(sessionId: string, text: string): void;
  /** Bumped per session by each fill from a view, so the prompter knows to take focus. */
  viewFills: Record<string, number>;
  /** A view's send: the person's message with the view's title on it. */
  sendFromView(id: string, text: string, title: string): Promise<void>;
  loadVoicePrefs(): Promise<void>;
  setVoicePrefs(patch: Partial<VoicePrefs>): Promise<void>;
  /** The next or previous sibling. Stops at the ends: the list is the one the eye just walked. */
  stepViewer(delta: 1 | -1): void;
  /** Files the viewer's exchange produced: added after the one on show, which `show` moves to — a
   *  new version of the picture is what the person asked to see. Paths already listed are left. */
  addViewerFiles(paths: readonly string[], show: boolean): void;
  /** Show one file in the viewer that is already open — a picture in its own exchange, clicked —
   *  keeping the exchange and the way back: it is the same look going on, not a new one. */
  showViewerFile(file: ViewerFile): void;
  /** Start or stop marking up the file on show, or record what has been drawn on it. */
  setViewerMarks(marking: Marking | null): void;
  /** The person took the viewed file off the next message (its chip's ×). */
  detachViewerFile(path: string): void;
  /** Aim the viewer's prompter at a session, or at "new": a session its next send makes. */
  setViewerTarget(target: string | null): void;
  /** Keep the session the viewer's first question made in its space's list, where it was unlisted;
   *  with `open`, close the viewer and go to it. The viewer stays up otherwise. */
  saveViewerSession(open: boolean): Promise<void>;
  /** The agent and model the viewer's prompter will make a session with, while it has none. */
  pickViewerAgent(agentKind: AgentKind, model: string | null): void;
  /** The level, fast mode or permission set on the viewer's prompter while it has no session: held
   *  for the one its first send makes. */
  setViewerOptions(o: SessionOptions): void;
  /**
   * Ask about the viewed file: the message goes to the viewer's session — made now, in its space, if
   * there was none — carrying the file through the same attachment wire the prompter uses, with any
   * files dropped on the viewer's prompter after it. The first send marks where this viewer's
   * exchange begins in that session's transcript.
   */
  sendFromViewer(text: string): Promise<void>;
  refreshGitInfo(cwd: string): Promise<void>;
  /** Re-read one checkout's changed-file list. Also refreshes `gitInfo` for it, so the prompter's
   *  chips and the diff pane can never disagree about the same tree. */
  refreshDiff(cwd: string): Promise<void>;
  /** Re-read every checkout the client currently holds a diff for. What a `workspace.changed`
   *  broadcast triggers: two panes may be looking at one repository through two different cwds, and
   *  only the server knows they are the same tree. */
  refreshAllDiffs(): Promise<void>;
  /** Fetch one file's patch, if it is not already held. */
  loadPatch(cwd: string, path: string, staged: boolean): Promise<void>;
  /** A changed picture as the last commit had it — the review's "before". Asked for, not held: the
   *  row that draws it asks again whenever the checkout is re-read. */
  headImage(cwd: string, path: string): Promise<string | null>;
  stagePaths(cwd: string, paths: string[]): Promise<void>;
  unstagePaths(cwd: string, paths: string[]): Promise<void>;
  setCommitMessage(cwd: string, text: string): void;
  /** Commit, push and open a PR as one action; stores the outcome for the pane to explain. */
  ship(input: ShipInput): Promise<void>;
  /** Open (or go to) the diff for an environment, in the environment's own space — as a tab of the
   *  side pane beside the session working in that checkout (else beside the pane in focus), never as
   *  a pane of its own. The one way Changes opens, whoever asks. The item has the ENVIRONMENT's id as
   *  its refId, so it survives the session that opened it and cannot show another checkout's tree. */
  openDiff(environmentId: string, targetLeafId?: string | null): Promise<void>;
  /** Open Changes on one file: its row opened and scrolled to. */
  openDiffAt(environmentId: string, path: string): Promise<void>;
  /** The pane has brought the asked-for file up. */
  diffAnswered(environmentId: string): void;
  /** An edit card's Review: put the checkout's diff pane on one turn's changes, opened the way every
   *  diff pane is opened (`openDiff`), so it lands wherever that puts the pane. */
  reviewTurn(environmentId: string, scope: TurnDiffScope): Promise<void>;
  /** Open (or focus) the document workspace for an environment — the `openDiff` gesture, for files.
   *  `environmentId` omitted uses the primary checkout of `spaceId`, else of the current space.
   *  `beside` splits right and opens there instead of taking over the focused pane — the same
   *  argument `newBrowser` takes, and for the same reason: a pane opened FROM another pane is a
   *  second view, not a replacement for the one you asked from. Answers the workspace it opened. */
  openDocuments(environmentId?: string | null, targetLeafId?: string | null, beside?: Beside, spaceId?: string | null): Promise<{ documentsId: string; itemId: string } | null>;
  /**
   * Plan 22. Put one file on screen: the server adds it to the workspace's tab strip (creating the
   * workspace when needed) and the item comes into the layout. `documents.openRequested` — which
   * the server broadcasts for this AND for an agent's `docs_open` — is what a mounted pane opens
   * the tab on; `applyDocumentOpenRequested` is the store's half, and it leaves an item that is
   * already on screen alone.
   *
   * THE way into the documents pane by path, from anywhere: `at.line` (1-based) puts the cursor on
   * that line of a code file, which is what a path quoted as `file.ts:42` means. Absolute and `~/`
   * paths are taken as an agent writes them; the server places them in the workspace.
   *
   * `at.beside` opens the pane where `openDocuments` would — beside a session, as a tab of its side
   * pane — rather than in the focused leaf's place: a file named in a transcript is a look at it, and
   * the reader keeps the transcript they asked from.
   */
  openDocumentPath(path: string, environmentId?: string | null, spaceId?: string | null, at?: { line?: number; beside?: Beside; base?: string }): Promise<void>;
  applyDocumentOpenRequested(p: { spaceId: string; environmentId: string; documentsId: string; itemId: string; path: string; openedBy?: string }): Promise<void>;
  /** Start a lecture in `spaceId` (else the current space): the dated notes file open in the documents
   *  pane as the main view, and a session beside it to ask things during class. Nothing is sent to
   *  the session. */
  startLecture(title: string, spaceId?: string | null): Promise<void>;
  /** Wrap a lecture up: a new session beside the focused pane, sent the wrap-up prompt. */
  wrapUpLecture(lecture: Lecture, spaceId?: string | null): Promise<void>;
  listLectures(spaceId?: string | null): Promise<Lecture[]>;
  /** The files in a space's `meetings/` folder, the newest meeting first, and that space's folder. A passthrough. */
  listMeetingNotes(spaceId: string): Promise<MeetingNotesList>;
  /** The preview frame's ingredients and the guide progress bridge (PreviewFrame). Passthroughs. */
  previewInfo(): Promise<{ port: number; token: string }>;
  readGuideProgress(documentsId: string, path: string): Promise<GuideProgress>;
  recordGuideAttempt(documentsId: string, path: string, topic: string, correct: number, total: number): Promise<GuideProgress>;
  /** Keep a guide's own `localStorage` in its sidecar, so it outlives the app. */
  writeGuideStorage(documentsId: string, path: string, storage: Record<string, string>): Promise<unknown>;
  plynnList(): Promise<{ available: boolean; folder: string; meetings: PlynnMeeting[] }>;
  /** Import into `spaceId`, else the current space; the server opens the first imported file, so
   *  the pane follows. */
  plynnImport(files: string[], spaceId?: string | null): Promise<PlynnImportResult>;
  /** Thin pass-throughs to the document RPCs. Panes never hold `api` themselves (it is the store's
   *  test seam), so every server call a document pane makes arrives here. */
  getDocuments(documentsId: string): Promise<DocumentWorkspace>;
  setDocumentTabs(documentsId: string, openPaths: string[], activePath: string | null, pinnedPaths?: string[]): Promise<DocumentWorkspace>;
  detachDocuments(documentsId: string): Promise<void>;
  listDocumentEntries(documentsId: string, dir: string): Promise<DocumentEntry[]>;
  readDocument(documentsId: string, path: string): Promise<{ text: string; hash: string }>;
  writeDocument(documentsId: string, path: string, text: string, baseHash: string | null):
    Promise<{ ok: true; hash: string } | { ok: false; currentText: string; currentHash: string }>;
  createDocumentFile(documentsId: string, path: string, kind: DocumentKind, title: string): Promise<{ path: string; hash: string }>;
  createDocumentFolder(documentsId: string, path: string): Promise<{ path: string }>;
  renameDocumentFile(documentsId: string, from: string, to: string): Promise<{ path: string }>;
  /** "Request review" (Plan 13 W3): spawn the read-only reviewer over this environment. Marks it
   *  `reviewing` until the verdict's `review.changed` lands; the reviewer's pane arrives via the
   *  server's `session.agentOpened`. */
  requestReview(environmentId: string): Promise<void>;
  /** Fetch the environment's persisted verdict into `reviews` (diff pane mount/env change). */
  refreshReview(environmentId: string): Promise<void>;
  /** The review section's ✕ — server-side clear, then the local slice. */
  dismissReview(environmentId: string): Promise<void>;
  /** The `review.changed` handler: apply the payload directly (no refetch race) and clear the
   *  in-flight flag. */
  applyReviewChanged(payload: { environmentId: string; review: ReviewResult | null }): void;
  /** The `browsers.closed` handler: a browser closed anywhere — an agent, another window — has its page
   *  shut down here too, not only when this window's own pane closed it. */
  applyBrowserClosed(browserId: string): void;
  /** Fetch what this session is waiting on (session pane mount). Covers the runs that began before
   *  this window connected — every later change arrives as `delegation.changed`. */
  refreshDelegatedRuns(sessionId: string): Promise<void>;
  /** The `delegation.changed` handler. The payload is the WHOLE set, so it replaces rather than
   *  merges; an empty one drops the key instead of parking an empty array nobody will clear. */
  applyDelegationChanged(payload: { sessionId: string; running: DelegatedRun[]; childId?: string; placesOnly?: true; group?: DelegationGroup; strain?: DelegationStrain | null }): void;
  retryDelegationReports(sessionId: string, groupId: string): Promise<void>;
  /** Re-read a lead's newest page of sub-agents into `subagents`, keeping the older pages held. */
  refreshSubagents(sessionId: string): Promise<void>;
  /** Show older: read the page before the cursor, and add it among the rows held, in order. */
  loadOlderSubagents(sessionId: string): Promise<void>;
  /** Read one of a lead's sub-agents that something names but no page held has (`delegation.child`),
   *  and put it in its place, or remember that it is not the lead's. */
  loadSubagent(sessionId: string, childId: string): Promise<void>;
  /** Read a lead's sub-agents on a mount: joins a read already in flight for the lead, so a lead's pane
   *  and its Agents tab opening together read once. A change re-reads with `refreshSubagents`. */
  loadSubagents(sessionId: string): Promise<void>;
  /** Add a sub-agent to a session from its prompter's "+". It arrives in `subagents`
   *  by the `delegation.changed` its start announces. */
  addSubAgent(input: AddTeammate): Promise<void>;
  /** Take a sub-agent off its lead's prompter row, here at once and in every window by the
   *  `delegation.changed` the server sends. */
  dismissSubagent(leadId: string, id: string): Promise<void>;
  /** The session's Agents tab, as a tab of its side pane the way its other tools open. `childId`
   *  opens it on that sub-agent's viewer, null on the overview, and absent wherever it was left; a
   *  `plan` starts the overview's composer from it. */
  openAgentsTab(sessionId: string, ask?: { plan?: string; childId?: string | null; compose?: boolean }): Promise<void>;
  /** Show one sub-agent in the lead's Agents tab, or with null its overview — the viewer's own
   *  switcher. Remembered (`agentsShown`). */
  showSubagent(leadId: string, id: string | null): void;
  /** Read the remembered `agentsShown`, once. */
  hydrateAgentsShown(): Promise<void>;
  /** A view an MCP server drew for one of the session's tool calls, as a tab of the session's side
   *  pane — the one it has, or a new one. Never a split: a view is the session's, not the layout's. */
  openAppView(sessionId: string, view: AppViewRef): Promise<void>;
  /** A view the agent wrote, as a tab of its session's side pane: one tab per view, an "app-view"
   *  item whose refId is the kept view's `ref` (`store/agent-views.ts` on the server). */
  openAgentView(sessionId: string, ref: string, title: string): Promise<void>;
  /** A view saved to the Library, drawn again as a tab beside the Library in `spaceId`. It has no session
   *  to sit beside, and is never handed to the documents viewer. */
  openLibraryView(spaceId: string, id: string, title: string): Promise<void>;
  /** Everything the session made, as a Library tab of its side pane narrowed to it: the session
   *  summary's See all. One tab per session, found by its refId. */
  openSessionOutputs(sessionId: string): Promise<void>;
  /** A teammate's page: its chat (the home session, made now when it has none) wherever it is, with
   *  its computer beside it the first time it is opened. */
  openTeammate(id: string): Promise<void>;
  /** A teammate's computer, as a tab of its chat's side pane — the one it has, or a new one. */
  showTeammateComputer(id: string): Promise<void>;
  /** The tab has taken what it was asked for; a remount must not take it again. */
  clearAgentsAsk(sessionId: string): void;
  /** `delegation.models`, for the composer. Not held in the store: it is read when the tab mounts. */
  delegableModels(sessionId: string): Promise<DelegableModels>;
  /**
   * Send the Agents tab's instruction to the session's own agent.
   *
   * Not `sendMessage`, which carries the prompter's sidecars — its attachments, chips and session
   * references — with whatever it sends: a half-written draft in the prompter is not part of what the
   * Agents tab is asking for. And it leaves Plan first, answering a plan still waiting for approval
   * with Keep planning: a lead in Plan can only start sub-agents that read, which is not what
   * "build this" asked for.
   */
  delegateWork(sessionId: string, text: string): Promise<void>;
  /** The `session.agentOpened` handler. A durable run's worker opens beside the focused pane; a
   *  delegated child opens nowhere — it is listed under its lead's running-agents control — and is
   *  remembered so its clean finish can be read (`applyAgentSettled`). */
  applyAgentOpened(payload: { spaceId: string; sessionId: string; itemId: string }): Promise<void>;
  /** The `space.switchRequested` handler: an agent's approved `space_switch`, carried out as the
   *  user's own `selectSpace` — except while they are `typing`, and in a window bound to one profile
   *  (the first window is the one whose space the server reads back). With `firstSession` (a space
   *  `space_create` just made) it lands where the New space sheet does, on a new session there. */
  applySpaceSwitchRequested(payload: { spaceId: string; firstSession?: { projectId: string | null } }, typing: boolean): Promise<void>;
  /** The `settings.changed` handler: an agent's `settings_set`, or any `settings.set` over RPC, taken
   *  as if this window's own Settings had made it — for the keys in `LIVE_SETTINGS`, and
   *  only a value the app offers. */
  applySettingChanged(payload: { key: string; value?: unknown }): void;
  /** The `session.openRequested` handler: a session an agent's `session_open` made for the user goes
   *  on screen beside that agent's pane, on the edge it asked for — quietly, the keyboard left where it
   *  was. With the agent's pane not on screen it stays a sidebar row; with no room for a split it takes
   *  the place of the pane beside the agent's, as any open beside does. */
  applySessionOpenRequested(payload: { spaceId: string; sessionId: string; itemId: string; openedBy: string; edge: "right" | "bottom" }): Promise<void>;
  /** The `session.agentSettled` handler: a delegated child that finished cleanly has its "Finished a
   *  turn" row read — its report is already in the lead's transcript. */
  applyAgentSettled(payload: { spaceId: string; sessionId: string; itemId: string; outcome: DelegationOutcome }): void;
  /** Show a space's Overview over the workspace — any space of the active profile. `tab` lands the
   *  page on a section — the plus-menu's "Manage connections…" passes "connections"; omitted keeps
   *  whatever tab the page last showed. While it is up, that space is the current one. */
  openSpacePage(spaceId: string, tab?: SpacePageTab): void;
  /** The page's tab, per space — see `spacePageTab`. */
  setSpacePageTab(spaceId: string, tab: SpacePageTab): void;
  /** The Sessions page's filter, per space — see `spaceSessionsView`. */
  setSpaceSessionsView(spaceId: string, view: "active" | "archived"): void;
  /** Read one space's `sessionReplies`. */
  loadSessionReplies(spaceId: string): Promise<void>;
  /** Open (or focus) the ACTIVE space's profile page (Plan 14 W2) — a `profile-page` destination item
   *  (sentinel refId; the page derives its profile live from the item's space). `tab` lands the page
   *  on a section — the retargeted "Edit in profile" affordances pass one. */
  openProfilePage(tab?: ProfilePageTab): void;
  /** The profile page's tab, per profile — see `profilePageTab`. */
  setProfilePageTab(profileId: string, tab: ProfilePageTab): void;
  /** The profile Skills tab's filter and sort, per profile — see `profileSkillsView`. */
  setProfileSkillsView(profileId: string, view: ProfileSkillsView): void;
  /** Open Settings over the workspace, on `tab` when one is given — `openProfilePage`'s two steps. */
  openSettingsPage(tab?: SettingsPageTab): void;
  setSettingsPageTab(tab: SettingsPageTab): void;
  /** Which skill the Library page is reading, for `spaceId` — see `librarySkill`. Null closes it. */
  setLibrarySkill(spaceId: string, id: string | null): void;
  /** The Library page's section, for `spaceId` — see `libraryTab`. */
  setLibraryTab(spaceId: string, tab: LibraryTab): void;
  setConnectionsTab(tab: ConnectionsTab): void;
  /** Open the Library on its Memory section, from a page that is not the Library — `openSkillPage`'s
   *  two steps. */
  openMemoryLibrary(memoryId?: string): Promise<void>;
  /** A memory the Library's Memory section should select and scroll to; it takes it and clears it. */
  takeMemoryLibraryFocus(): string | null;
  /** Memory changed somewhere: see `memoryLibraryRev`. */
  memoryLibraryChanged(): void;
  /** The Library's Memory page's reads and writes — `Api`'s, returned rather than stored. */
  memoryLibrarySources(profileId: string): Promise<MemoryLibrarySource[]>;
  memoryLibraryList(profileId: string, o?: { sourceId?: string; query?: string }): Promise<MemoryLibraryEntry[]>;
  memoryLibraryRead(id: string, profileId: string): Promise<MemoryLibraryFile>;
  memoryLibraryWrite(id: string, text: string, confirmExternal: boolean): Promise<MemoryLibraryEntry>;
  memoryLibraryCreate(input: MemoryLibraryNew): Promise<MemoryLibraryEntry>;
  memoryLibraryDelete(id: string, confirmExternal: boolean): Promise<{ trashed: boolean }>;
  /** Open the Library on one skill's page, from a list that is not the Library's own. The same
   *  two-step `openProfilePage` uses: name the destination, then go there. */
  openSkillPage(id: string): Promise<void>;
  /** Show or hide the device's accessibility tree over a simulator's picture. */
  toggleSimulatorElements(simulatorId: string): void;
  /** The native file picker, for the surfaces that need a PATH rather than an attachment — the
   *  simulator's camera feed is a file on this Mac, not something to attach to a message. */
  pickFiles(): Promise<PickedAttachment[]>;
  /** Show an app-level page over the workspace. An OVERLAY, not a layout item — see `pageOverlay`. */
  openDestinationPage(kind: DestinationPageKind): void;
  /** Put the page overlay away. */
  closePageOverlay(): void;
  /** The rail's Home: back to the work. Whatever page is up is put away, landing on the space and
   *  session that were in front of it — or, with nothing in front, on a fresh prompter. */
  goHome(): Promise<void>;
  /** Read both Settings-page preference keys into `settingsPrefs` (Plan 12 W6). Junk in a row —
   *  an unknown category, a mode PERMISSION_MODES doesn't name — is dropped/defaulted here, once,
   *  so the page never renders a state the server would not honor. */
  refreshSettingsPrefs(): Promise<void>;
  /** Read `MODEL_FAVORITES_KEY` into `modelFavorites`. Junk in the row — a non-array, a non-string
   *  element — is dropped here rather than surviving into the picker's ordering. */
  refreshModelFavorites(): Promise<void>;
  /** Read `MODEL_FAST_SUPPORT_KEY` into `fastSupport`, keeping only boolean answers, and the levels
   *  each model takes (`MODEL_EFFORTS_KEY`) into `effortSupport` — the two answers a harness gives
   *  about its models in the same handshake. */
  refreshFastSupport(): Promise<void>;
  /** Read the model catalog into `modelInfo`. Cheap and idempotent: the server holds a day-long
   *  cache, so every session pane calling this on mount costs one round trip. */
  refreshModelCatalog(force?: boolean): Promise<void>;
  /** Ask every provider for its model list again and refetch the public catalog, then record which
   *  ids are new since the last answer. Both halves force past a cache that is otherwise correct. */
  checkForNewModels(): Promise<void>;
  /** Star or un-star ONE model by canonical key, persisting the whole list. Recomputed from the held
   *  list so a double-click can't write a duplicate, and so only THIS key ever moves. */
  toggleModelFavorite(key: string): Promise<void>;
  /** Flip ONE category's off switch and persist the whole disabled set under
   *  `NOTIFICATIONS_DISABLED_KEY`. Disabling stops NEW rows only — the service's contract. */
  setNotificationCategoryEnabled(category: NotificationCategory, enabled: boolean): Promise<void>;
  /** When a session finishing notifies (`NOTIFICATIONS_SESSION_DONE_KEY`): once its work is done, or
   *  after every turn. Read by the server, which writes the rows. */
  setSessionDoneWhen(when: SessionDoneWhen): Promise<void>;
  /** Persist the default permission mode for new sessions (`DEFAULT_PERMISSION_MODE_KEY`) —
   *  consumed server-side at `sessions.create`. The bypass confirm lives in the page, not here:
   *  by the time this runs the user has already said it twice. */
  setDefaultPermissionMode(mode: string): Promise<void>;
  setMidTurnMode(mode: MidTurnMode): Promise<void>;
  /** Persist what new quick chats start on (`QUICK_CHAT_MODEL_SETTING`), read server-side when one opens. */
  setQuickChatModel(pick: QuickChatModel): Promise<void>;
  /** Re-run the main-process TCC probe (prompt-free by construction) into `tccRows`. */
  refreshTcc(): Promise<void>;
  /** Load one profile's sign-ins and passkeys, and the store's own state (encryption available,
   *  Touch ID usable). */
  refreshCredentials(profileId: string): Promise<void>;
  addCredential(profileId: string, input: BrowserCredentialInput): Promise<void>;
  removeCredential(profileId: string, id: string): Promise<void>;
  setCredentialPresenceTtl(ms: number): Promise<void>;
  /** Change how a profile's sign-ins are unlocked. Answers main's refusal in words (macOS did not
   *  confirm the user, say) rather than throwing, so the sheet can show it where it was asked. */
  setUnlockPolicy(profileId: string, policy: UnlockPolicy): Promise<{ ok: true } | { ok: false; error: string }>;
  removePasskey(profileId: string, id: string): Promise<void>;
  /** Share with ▸ <profile>: COPY one of `profileId`'s sign-ins (or passkeys) into `toProfileId`. The
   *  original stays, and the list shown does not change; the answer says what happened. */
  shareCredential(profileId: string, id: string, toProfileId: string): Promise<ShareResult>;
  sharePasskey(profileId: string, id: string, toProfileId: string): Promise<ShareResult>;
  /** Deep-link a permission row's System Settings pane (by row id; main owns the URLs). */
  openTccPane(pane: string): Promise<void>;
  /** The real macOS icon for a capability's app, as a data URL, or null. */
  macAppIcon(id: string): Promise<string | null>;
  /** Re-run `mac doctor` into `macAccess`. Prompt-free, so the tab may call it freely. */
  refreshMacAccess(): Promise<void>;
  /** Raise ONE capability's prompt. A no-op while another prompt is up (macOS shows one dialog at
   *  a time) and on any row that cannot be prompted — the page never asks for what cannot be asked. */
  grantMacAccess(id: string): Promise<void>;
  /** Walk every promptable row in order, one dialog at a time. Granted, denied and prompt-less rows
   *  are skipped — asking there is impossible or guaranteed to fail — and the page names what was
   *  left for System Settings rather than letting a short run read as full coverage. */
  grantAllMacAccess(): Promise<void>;
  openMacAccessPane(id: string): Promise<void>;
  revealRealmApp(): Promise<void>;
  refreshComputerAccess(): Promise<void>;
  /** Raise ONE computer-control grant's macOS prompt and open the pane its switch is in, then watch
   *  for the switch. A no-op while another prompt is up, and on a row already granted. */
  requestComputerAccess(id: string): Promise<void>;
  /** Repair ONE grant macOS no longer honours (tccutil reset, ask again), then watch for the switch.
   *  A no-op while another prompt is up, and on any row that does not offer it. */
  repairComputerAccess(id: string): Promise<void>;
  /** Fetch the Updates row's current state from main's gated updater into `updateStatus`. */
  refreshUpdateStatus(): Promise<void>;
  /** Run a real update check (or receive the disabled state unchanged — main's gate decides).
   *  The interim `checking` shown is main's genuine in-flight state, not renderer theatre. */
  checkForUpdates(): Promise<void>;
  /** Fetch an update main knows of but is not downloading (`available`) — a no-op in main otherwise. */
  downloadUpdate(): Promise<void>;
  /** Restart into a downloaded update; a no-op in main unless one is actually downloaded. */
  installUpdate(): Promise<void>;
  /** Install a downloaded update the next time Realm quits (Settings ▸ General ▸ Updates). On by default. */
  autoInstallUpdates: boolean;
  setAutoInstallUpdates(on: boolean): Promise<void>;
  /** Hold `updateStatus` to main's every change while the returned stop has not been called. */
  watchUpdateStatus(): () => void;
  /** Fetch the feed's first page (replacing what is held — sized to cover at least what was held, so
   *  a refetch triggered by `notifications.changed` never drops a row a click may still look up). */
  refreshNotifications(): Promise<void>;
  /** Mark rows read — named ids, or the whole global feed ("all"). Applies the server's returned
   *  unread count; the broadcast that follows carries the same number. */
  markNotificationsRead(ids: string[] | "all"): Promise<void>;
  /**
   * Record that this user has read a session up to its newest event.
   *
   * Called under the same predicate the notifications feed auto-reads by — the session is in the
   * focused pane — because that is the only thing the renderer actually knows about reading. A pane
   * restored behind another one at launch has been opened but not read, and stamping it would erase
   * the dot that is the whole point.
   */
  markSessionSeen(sessionId: string): Promise<void>;
  /**
   * "Mark as unread": the person's word that a session on screen still has something to read. The dot
   * shows at once and goes back if the server refuses. While the session is the focused pane it stays
   * unread (`releaseUnreadHold` ends that): nothing that arrives, and not the pane's own read, clears it.
   * A session with fewer than two events cannot be marked.
   */
  markSessionUnread(sessionId: string): Promise<void>;
  /** "Mark as read" from a row: the mark to the newest event, whether or not the transcript is held. */
  markSessionRead(sessionId: string): Promise<void>;
  /** The person left the session, or spoke in it: reading it clears the dot again. */
  releaseUnreadHold(sessionId: string): void;
  /** Sends at once the read marks a watched chat's events left waiting. */
  sendReadMarks(): void;
  /** The `session.seen` handler: the read mark moved, here, in another window or on the phone. A
   *  teammate's row follows on the `teammates.changed` the server sends with it. */
  applySessionSeen(payload: { sessionId: string; seenSeq: number; unread?: true }): void;
  /** The `notifications.changed` handler: applies the server's unread count, folds a surfaced row into
   *  the held feed, and auto-reads a `session_done` for the session pane the user is looking at (the
   *  renderer is the one honest holder of focus — see the server service's doc comment). */
  applyNotificationsChanged(payload: { notification: Notification | null; unread: number; answerable?: boolean }): void;
  /** Land on the thing the notification is ABOUT, and mark the row read — it has, by definition, been
   *  seen. A row naming a session lands on that session's pane (a `permission` through
   *  jumpToPermission, whose focus move is what pops the card); a row about something with a page of
   *  its own lands there — an MCP server on Connections, a probe on Settings ▸ Engines, a budget on
   *  Usage, a run on Scheduled. Anything else has nowhere to go, and the window coming forward is the
   *  whole of the landing. */
  openNotificationTarget(n: Notification): Promise<void>;
  /** A clicked OS toast, by row id (main knows nothing but the id). Resolves the row from the held
   *  feed — refetching once if the page was never opened — and lands on it like any other jump. */
  activateDesktopNotification(id: string): Promise<void>;
  /** The Settings→App desktop switch. Writes `NOTIFICATIONS_DESKTOP_KEY` and immediately pushes the
   *  badge the new answer implies, so switching off clears the dock rather than freezing a number. */
  setDesktopNotifications(enabled: boolean): Promise<void>;
  /** Whether Realm keeps terminal scrollback on disk. Off by default — see the contract. */
  terminalHistory: boolean;
  /** Whether views the agent writes in a reply are drawn (Settings ▸ Appearance). Off shows their code. */
  agentViews: boolean;
  setAgentViews(on: boolean): Promise<void>;
  /** Whether a view's send goes as a message (Settings ▸ Appearance). Off, it fills the prompter instead. */
  /** Null until the setting is read: a view's send fills the prompter until then. */
  agentViewsSend: boolean | null;
  setAgentViewsSend(on: boolean): Promise<void>;
  /** Whether a terminal's cursor blinks (Settings ▸ Appearance ▸ Cursor). Reaches live terminals through the hub. */
  terminalCursorBlink: boolean;
  /** What shape a terminal's cursor is (Settings ▸ Appearance ▸ Cursor). Reaches live terminals through the hub. */
  terminalCursorStyle: CaretShape;
  /** The caret everywhere else — the prompter, every field, the code editor (Settings ▸ Appearance ▸
   *  Cursor). Drawn by `caret.ts`, which App's bridge hands this to. */
  caret: CaretPrefs;
  setTerminalHistory(enabled: boolean): Promise<void>;
  /** Days before an untouched session's long tool output is cut; 0 is off, the default. See the contract. */
  eventRetentionDays: number;
  setEventRetentionDays(days: number): Promise<void>;
  setTerminalCursorBlink(on: boolean): Promise<void>;
  setTerminalCursorStyle(style: CaretShape): Promise<void>;
  /** Realm's sixteen colours or xterm's (Settings ▸ General ▸ Terminals). Reaches live terminals
   *  through the hub. */
  terminalColors: TerminalColorScheme;
  setTerminalColors(scheme: TerminalColorScheme): Promise<void>;
  setCaret(patch: Partial<CaretPrefs>): Promise<void>;
  /** Which edge of a session pane its terminal (⌘J) docks to (Settings ▸ General ▸ Terminals). */
  terminalDock: TerminalDockEdge;
  setTerminalDock(edge: TerminalDockEdge): Promise<void>;
  /** How a session pane shows its session unless the session says otherwise (Settings ▸ Appearance). */
  sessionViewDefault: SessionView;
  setSessionViewDefault(view: SessionView): Promise<void>;
  /** Terminal view's prompter (Settings ▸ Appearance): the compact line, or the raised surface. */
  terminalPrompter: TerminalPrompterStyle;
  setTerminalPrompter(style: TerminalPrompterStyle): Promise<void>;
  /** The pictures a reply names (Settings ▸ Appearance): one row of thumbnails, or a card each. */
  chatPictures: ChatPictures;
  setChatPictures(style: ChatPictures): Promise<void>;
  /** A tool call that reads a picture, a video or a PDF shows it small under its line (Settings ▸ Appearance). */
  toolThumbnails: boolean;
  setToolThumbnails(on: boolean): Promise<void>;
  /** Each session's own choice from its ••• menu, which beats the default. */
  sessionViewOverrides: Record<string, SessionView>;
  setSessionView(sessionId: string, view: SessionView): Promise<void>;
  /** A session in Native terminal: the terminal its TUI runs in, or why it could not start one. */
  sessionTui: Record<string, { terminalId: string } | { error: string }>;
  /** Start (or find) the session's TUI. Called by the pane that shows it, never ahead of that. */
  openSessionTui(sessionId: string): Promise<void>;
  /** Keep the Mac awake while a session works (Settings ▸ General ▸ Power). Off by default. */
  preventSleep: boolean;
  setPreventSleep(on: boolean): Promise<void>;
  /** Open a calendar meeting's link when it starts (Settings ▸ General ▸ Meetings). On by default. */
  opensMeetings: boolean;
  setOpensMeetings(on: boolean): Promise<void>;
  /** Start the meeting assistant when a call starts (Settings ▸ General ▸ Meetings). */
  startsAssistant: boolean;
  setStartsAssistant(on: boolean): Promise<void>;
  /** Calendar access as macOS reports it for Realm; null until asked, or with the switch off. */
  calendarAccess: CalendarAccess | null;
  refreshCalendarAccess(): Promise<void>;
  watchCalendarAccess(): () => void;
  askForCalendar(): Promise<void>;
  openCalendarSettings(): Promise<void>;
  /** Where a clicked web link opens (Settings ▸ General ▸ Links): the default browser unless asked. */
  linksOpenIn: LinksOpenIn;
  setLinksOpenIn(pref: LinksOpenIn): Promise<void>;
  /** A web link in a Realm Browser tab: a new tab in the side pane of the session in view, the way
   *  ⌘T opens one, already on `url` — and with no session on screen, a browser beside the focus.
   *  `background` (a middle-click) puts it behind the tab showing. */
  openLinkInBrowser(url: string, opts?: { background?: boolean }): Promise<void>;
  /** A new tab a browser pane's page asked for (a target=_blank link, a ⌘- or middle-click): a tab
   *  beside that page's, as `openLinkInBrowser` makes one — behind it, keyboard untouched, when
   *  `background`. Without `focus` (the page that asked did not have the keyboard: an agent clicked)
   *  it never takes the keyboard, and comes to the front as an agent's page does. `onCreated` is how
   *  main learns which browser hosts the page Chromium already made. A page in an incognito tab
   *  (`incognito`) opens its tabs incognito, in its own jar. */
  openPageTab(browserId: string, url: string, opts: { background: boolean; focus: boolean; incognito?: boolean; onCreated?: (browserId: string) => void }): Promise<void>;
  /** Which editor the transcript's path menu offers — an id, "realm" for none, null for the first
   *  installed one (see `resolveEditor`). */
  openFilesIn: OpenFilesIn | null;
  setOpenFilesIn(pref: OpenFilesIn): Promise<void>;
  /** The editors this Mac has, read at boot and again when Settings shows the choice. */
  editors: InstalledEditor[];
  refreshEditors(): Promise<void>;
  openPathInEditor(id: EditorId, path: string, base?: string): Promise<void>;
  /** The Settings→App sound switch and its level (0…1). Each writes its key and holds the answer, so
   *  the next broadcast sounds under the new one without waiting for a settings refresh. */
  setSoundCues(enabled: boolean): Promise<void>;
  setApprovalPopups(enabled: boolean): Promise<void>;
  setApprovalFront(front: AppState["approvalFront"]): void;
  /** Settings→App: the iMessage handle and Slack webhook the server relays to. Written through as
   *  typed; the server reads them at send time, so there is nothing to restart. */
  setNotificationRelay(patch: Partial<{ imessage: string; slackWebhook: string }>): Promise<void>;
  /** Settings ▸ Notifications: whether paired phones get the relayed moments as pushes. */
  setIphoneNotifications(enabled: boolean): Promise<void>;
  /** Read Realm Mobile's status. Never throws: a failed read is kept as `remoteError` for the Devices
   *  page to say, and everywhere else a status nobody could read is a Mac with no phone. */
  refreshRemote(): Promise<void>;
  /** The `remote.changed` handler: the whole status, applied as it stands. A held pair request whose
   *  window has closed goes with it — answered elsewhere, expired, cancelled or replaced. */
  applyRemoteChanged(status: RemoteStatus): void;
  /** The `remote.pairRequest` handler: hold the phone's request until someone answers it. */
  applyPairRequest(request: PairRequest): void;
  /** Open a pairing window and hand back its link. The held status takes the window at once, so the
   *  page that opened it knows the window is its own before the broadcast says so. */
  startPairing(): Promise<PairingWindow>;
  /** Close the open pairing window. */
  cancelPairing(): Promise<void>;
  /** Answer the held request — only ever from a Pair or Cancel the owner clicked. Let go once the
   *  server has the answer; a failed answer stays held, so it can be given again. */
  answerPairRequest(requestId: string, accept: boolean): Promise<void>;
  /** Remove a paired phone: the relay forgets it and its channel closes. */
  removePhone(phoneId: string): Promise<void>;
  setSoundVolume(volume: number): Promise<void>;
  /** Open the removal confirmation for a worktree, reading its cost first. */
  askRemoveWorktree(environmentId: string): Promise<void>;
  /** Confirm it: re-read the cost, and remove ONLY if it still matches what the user was shown.
   *  `deleteBranch: false` keeps the branch; `deleteSessions` deletes the sessions still in it first,
   *  which removal otherwise refuses over. */
  confirmRemoveWorktree(environmentId: string, opts?: { deleteBranch?: boolean; deleteSessions?: boolean }): Promise<void>;
  /** Open the new-worktree sheet for a space, reading the branches it can start from first. A plain
   *  folder has none to make, and gets the session `newSessionInWorktree` gives it instead. */
  askNewWorktree(spaceId?: string | null): Promise<void>;
  /** Open the checkpoint sheet for a checkout, listing that session's turns (or all of them). */
  openCheckpoints(environmentId: string, sessionId?: string | null): Promise<void>;
  /** Re-list without opening anything — what the `checkpoints.changed` broadcast triggers. */
  refreshCheckpoints(environmentId: string, sessionId: string | null): Promise<void>;
  /** Re-list a checkout's checkpoints, all of them, into `envCheckpoints`. */
  refreshEnvCheckpoints(environmentId: string): Promise<void>;
  /** Put a diff pane on a turn back on the checkout as it is. */
  closeTurnDiff(environmentId: string): void;
  loadTurnPatch(changes: TurnChanges, path: string, oldPath: string | null): Promise<void>;
  /** Re-fetch one space's ship log (first page — the History tab's glance, not an archive browser);
   *  what the History tab mounts and the `ships.changed` broadcast triggers for held spaces. */
  refreshShips(spaceId: string): Promise<void>;
  /** Re-fetch one space's schedules. What the Scheduled tasks page mounts, and what
   *  `schedules.changed` triggers for spaces already held. */
  refreshSchedules(spaceId: string): Promise<void>;
  /** The four schedule writes. Each re-lists rather than folding a row in: unlike a run, a schedule
   *  changes rarely, so a refetch costs nothing and there is one code path instead of two. */
  createSchedule(input: CreateScheduleInput): Promise<Schedule>;
  updateSchedule(input: UpdateScheduleInput): Promise<Schedule>;
  deleteSchedule(id: string, spaceId: string): Promise<void>;
  /** Fire once now, without moving the schedule's own clock (see `ScheduleService.runNow`). Answers
   *  the schedule, whose `lastRunId` names the run this made. */
  runScheduleNow(id: string, spaceId: string): Promise<Schedule>;
  /** Re-fetch the first page of one schedule's runs. */
  refreshScheduleRuns(schedule: Pick<Schedule, "id" | "spaceId">): Promise<void>;
  /** The page after the one held — "Show older" under a task. */
  loadOlderScheduleRuns(schedule: Pick<Schedule, "id" | "spaceId">): Promise<void>;
  /** Re-fetch one space's runs (first page). What the Tasks tab mounts and what `runs.changed`
   *  triggers for spaces already held. */
  refreshRuns(spaceId: string): Promise<void>;
  /** Queue a durable run in this space and select it, so the lens lands on the thing just made. */
  createRun(spaceId: string, goal: string, title?: string): Promise<void>;
  /** Select a run in the Tasks lens and load its attempt log. `null` clears the selection. */
  selectRun(spaceId: string, runId: string | null): Promise<void>;
  /** The three run writes. Each applies the returned row AND re-reads the attempt log, because every
   *  one of them opens or closes an attempt. */
  cancelRun(id: string): Promise<void>;
  retryRun(id: string): Promise<void>;
  approveRun(id: string, approved: boolean, note: string | null): Promise<void>;
  /** The `runs.changed` handler: folds the fresh row into a held space's list in place (no refetch
   *  race), and re-reads the attempt log when the changed run is the selected one. */
  applyRunsChanged(payload: { spaceId: string; run: Run | null }): void;
  /** Move the sheet from its list state into its confirm state, with a freshly read preview. */
  askRestoreCheckpoint(id: string): Promise<void>;
  /** Back to the list, forgetting the preview. */
  cancelRestoreCheckpoint(): void;
  confirmRestoreCheckpoint(id: string): Promise<void>;
  /** `checkpoints.capture` — a point the user asked for, next to the ones every turn takes. */
  captureCheckpoint(environmentId: string, sessionId: string | null): Promise<void>;
  /** "Fork from here" (Plan 16 W3): server makes worktree + session; this adopts the new pane and
   *  closes the sheet. The ancestor session and its checkout are untouched — workspace fork only.
   *  `agentKind` forks onto a DIFFERENT agent; omitted keeps the ancestor's. */
  forkFromCheckpoint(checkpointId: string, agentKind?: AgentKind): Promise<void>;
  /** The session's ⋯ Fork: a fork of it as it stands, opened like any new session. */
  forkSessionNow(sessionId: string): Promise<void>;
  /** The session's ⋯ Side chat: a side chat of it, opened as a tab of its side panel. */
  openSideChat(sessionId: string): Promise<void>;
  /** Re-fetch this space's MCP servers. Called on `McpSection` mount (sheet open) and on `mcp.changed`
   *  while that space's settings sheet is the one showing. Applies the result only if the sheet is
   *  still open for this exact space — a slow response after the user closed or switched must not
   *  clobber whatever the sheet is showing now. */
  refreshMcpServers(spaceId: string): Promise<void>;
  /** Drop whatever `mcpServers`/`mcpToolsError` currently hold and record which space's panel is
   *  mounted (`mcpPanelSpaceId` — null on unmount). Called synchronously when `McpSection` mounts
   *  (or re-mounts for a different space) — BEFORE `refreshMcpServers` kicks off its fetch — so
   *  opening the Connections tab for a different space never flashes the previous space's rows (or a
   *  tools error belonging to a server not even shown here) while the new list is in flight. */
  clearMcpServers(spaceId: string | null): void;
  addMcpServer(input: AddMcpServerInput): Promise<McpServer>;
  scanMcpImport(spaceId: string): Promise<McpImportCandidate[]>;
  /** Add the chosen servers from other tools to this space (or every space of its profile), then
   *  refetch the list so they show up at once. */
  importMcpServers(spaceId: string, keys: string[], addTo: "space" | "every"): Promise<MethodResult<"mcp.import.apply">>;
  updateMcpServer(input: UpdateMcpServerInput): Promise<McpServer>;
  removeMcpServer(id: string): Promise<void>;
  setMcpEnabled(spaceId: string, id: string, enabled: boolean): Promise<void>;
  /** Show or stop showing a server's views (MCP Apps) — the server's switch, the same in every space. */
  setMcpShowViews(id: string, show: boolean): Promise<void>;
  /** Whether Realm stops a stdio server once it has gone the idle window without a call. */
  setMcpStopWhenIdle(id: string, stop: boolean): Promise<void>;
  /** Move a server's defining scope into `spaceId`'s profile, then re-read (guarded like any refresh). */
  promoteMcpServer(spaceId: string, id: string): Promise<void>;
  /** Pin a profile-scoped server to `spaceId` alone, then re-read. */
  demoteMcpServer(spaceId: string, id: string): Promise<void>;
  /** Flip one Realm-native provider for ONE space (providers default ON — this is the off switch). */
  setMcpProviderEnabled(spaceId: string, name: string, enabled: boolean): Promise<void>;
  /** Fetch one profile's memory doc at its defining scope into `profileMemory` (the Library page's
   *  "Edit in profile" editor). */
  refreshProfileMemory(profileId: string): Promise<void>;
  /** Replace the PROFILE doc — every space of the profile sees the change; callers must have said so.
   *  Patches every `spaceMemory` snapshot that inherits this doc, so no open panel goes stale. */
  saveProfileMemoryDoc(profileId: string, doc: string): Promise<void>;
  /** THIS space's inheritance override for the profile doc — never a write to the doc itself. */
  setProfileDocEnabled(spaceId: string, enabled: boolean): Promise<void>;
  /** Fetch a profile's Learn from sessions switch into `memoryLearning`. */
  refreshMemoryLearning(profileId: string): Promise<void>;
  /** Turn Realm's learning from sessions (and its tidying) on or off for every space of the profile. */
  setMemoryLearning(profileId: string, on: boolean): Promise<void>;
  /** Fetch a profile's memory repo into `profileMemoryRepo`. */
  refreshProfileMemoryRepo(profileId: string): Promise<void>;
  /** Fetch the memory repos a space's sessions use into `spaceMemoryRepos`. */
  refreshSpaceMemoryRepos(spaceId: string): Promise<void>;
  /** Fetch one owner's repo: the profile's into `profileMemoryRepo`, a space's with its list. */
  refreshMemoryRepoOf(owner: MemoryRepoOwner): Promise<void>;
  /** Make the owner's memory repo in its default place under Realm's home. */
  createMemoryRepo(owner: MemoryRepoOwner): Promise<void>;
  /** Ask for a folder and use the memory repo in it. Nothing happens when the picker is cancelled. */
  attachMemoryRepo(owner: MemoryRepoOwner): Promise<void>;
  /** Stop using the owner's repo; the folder stays. */
  detachMemoryRepo(owner: MemoryRepoOwner): Promise<void>;
  /** THIS space's opt-out of its profile's memory repo — never a change to the repo or the profile. */
  setMemoryRepoInherited(spaceId: string, enabled: boolean): Promise<void>;
  /** Fetch the repo's latest commits into `memoryRepoLog`. */
  refreshMemoryRepoLog(owner: MemoryRepoOwner): Promise<void>;
  /** Point the repo's `origin` at `url`. */
  setMemoryRepoRemote(owner: MemoryRepoOwner, url: string): Promise<void>;
  /** Whether the repo's remote is private, for the row to decide what it asks before sync. */
  checkMemoryRepoRemote(owner: MemoryRepoOwner): Promise<MemoryRemoteCheck>;
  /** Turn sync on (with the user's word, where Realm cannot check) or off. */
  setMemoryRepoSync(owner: MemoryRepoOwner, enabled: boolean, confirmPrivate?: boolean): Promise<void>;
  /** Pull and push now — the row's "Retry now". */
  syncMemoryRepo(owner: MemoryRepoOwner): Promise<void>;
  /** Import the Claude memory Realm copied — `dryRun` for the preview count — answering what it adds. */
  importClaudeMemory(owner: MemoryRepoOwner, dryRun: boolean): Promise<MemoryClaudeImport>;
  /** What bringing in Claude's own memory last did for a profile's repo — or, with `run`, does now. */
  claudeBackfill(profileId: string, run: boolean): Promise<MemoryClaudeBackfill>;
  /** Bring a Claude project's memory into a space of the profile, or leave it out ("skip"), at once. */
  setClaudeProject(profileId: string, project: string, into: string): Promise<MemoryClaudeBackfill>;
  /** Narrow (or, with `null`, reset) this space's allowlist for one server. */
  setMcpAllowedTools(spaceId: string, id: string, tools: string[] | null): Promise<void>;
  /** Refresh one server's cached tools. Never throws for a connect failure — that lands in
   *  `mcpToolsError`, a result the row renders inline, per `mcp.tools.list`'s contract. */
  refreshMcpTools(id: string): Promise<void>;
  /** Close a tripped circuit breaker; the next call (including the next tools refresh) tries again. */
  retryMcpServer(id: string): Promise<void>;
  /** Begin the OAuth dance; the caller (the row/form) opens the returned URL itself. */
  startMcpOauth(id: string): Promise<{ authUrl: string | null }>;
  /** `startMcpOauth` with its one expected refusal read as an answer — see `McpSignInStart`. */
  beginMcpSignIn(id: string): Promise<McpSignInStart>;
  /** The sign-in sheet's routes — each `Api`'s own call, see there. */
  mcpSignInOptions(id: string): Promise<McpSignInOptions>;
  connectMcpWithCli(id: string): Promise<void>;
  setMcpToken(id: string, token: string): Promise<void>;
  startMcpDevice(id: string): Promise<{ userCode: string; verificationUri: string; expiresIn: number }>;
  waitMcpDevice(id: string): Promise<void>;
  setMcpOauthClient(id: string, client: { clientId: string; clientSecret?: string; relay: boolean }): Promise<void>;
  disconnectMcpOauth(id: string): Promise<void>;
  /** Patch one server's live status from an `mcp.serverStatus` broadcast. Idempotent: applying the same
   *  payload twice (the event can repeat, and can arrive without a matching `mcp.changed`) leaves the
   *  same state, and a server not currently in `mcpServers` is a no-op rather than an error. */
  applyMcpServerStatus(payload: { id: string; status: McpServerStatus; oauthStatus: McpOauthStatus }): void;
  /** Replace one server's tools from an `mcp.serverTools` broadcast, and drop the row's last refresh
   *  error: a list just came back, so whatever failed before is no longer the news. */
  applyMcpServerTools(payload: { id: string; tools: McpServer["tools"] }): void;
  /** Open the Activity sheet (McpSection's "Activity" button, the palette's "MCP Activity"): resets any
   *  filter left over from a previous visit — Activity always opens showing everything, per binding
   *  rule 5 — and loads the first page. Replaces whatever sheet was open (ruling 4: one sheet slot). */
  openActivity(): Promise<void>;
  /** Re-fetch Activity's first page with the current filter, replacing `mcpCalls` outright (never a
   *  merge — a filter change can drop rows the old page had and add ones it didn't). */
  refreshMcpCalls(): Promise<void>;
  /** Fetch the next page after the last loaded row's `{ ts, id }` (W1's composite cursor) and append. */
  loadMoreMcpCalls(): Promise<void>;
  /** Narrow (or, with `null`, clear) Activity's session or server filter and re-fetch. Only the given
   *  key changes — passing `{ sessionId: null }` leaves any active server filter exactly as it was. */
  setMcpCallsFilter(patch: { sessionId?: string | null; serverId?: string | null }): Promise<void>;
  /** Apply one `mcp.call` broadcast (App.tsx's live wiring, W7): prepended only while the sheet is open
   *  AND the row matches the active filter, and only once per id — the event can repeat (binding rule
   *  6), and a resend must not duplicate the row. */
  applyMcpCall(call: McpCall): void;
  /** Run an action, surfacing any rejection as an error toast (and console.error). Use at UI call sites. */
  run(action: () => Promise<unknown>): void;
  /** Put a toast up; the id is for a caller that may take its own down again (a receipt replaced by
   *  the next one). */
  toast(input: ToastInput): string;
  dismissToast(id: string): void;
  /** Put the element picker up for `sessionId`'s prompter, or with null take it down. What starts one is
   *  `startAppPick` (app-pick/), which refuses where a pick could not be the person's own. */
  setAppPick(sessionId: string | null): void;
  /** `owner` keeps the toasts', the approval stack's and the Running tray's asks apart, so one letting
   *  go of the corner doesn't take it from another. */
  setToastReserve(rect: Rect | null, owner?: "toasts" | "approvals" | "running-tray"): void;
};

/**
 * How a Connect began: the browser's sign-in page to open, connected already (the GitHub CLI's
 * sign-in, no browser at all), or a server that issues no client on the fly — `choose` is the cue
 * for the sign-in sheet, and `reason` is the server's sentence naming what is possible instead.
 * `refused` is a server whose registration turned Realm away (it accepts only the apps it lists), and
 * `reason` is the sentence to show where Connect was pressed.
 */
export type McpSignInStart = { kind: "browser"; authUrl: string } | { kind: "connected" } | { kind: "choose" | "refused"; reason: string };

/** What `environments.branches` answers: the local branches, most recently committed first, and the
 *  one checked out (null when HEAD is detached). */
export type BranchList = { branches: string[]; current: string | null };

/** The title "New worktree…" sends (Plan 12 W1): the draft's first few words — enough to recognise the
 *  branch by — or null, which the server names "session". Slugging is the server's job (slugifyBranch);
 *  this only decides what the worktree is ABOUT. */
export function worktreeTitleFrom(draft: string): string | null {
  const words = draft.trim().split(/\s+/).filter(Boolean).slice(0, 4).join(" ");
  return words ? words.slice(0, 40) : null;
}

/** The checkout a space's worktrees branch from: its primary environment, which is what
 *  `environments.createWorktree` uses when no `from` is named — the space's own folder until one exists. */
export function spaceCheckoutPath(s: Pick<AppState, "environments" | "spaces">, spaceId: string): string | null {
  const primary = Object.values(s.environments).find((e) => e.spaceId === spaceId && e.kind === "primary");
  return primary?.path ?? s.spaces.find((sp) => sp.id === spaceId)?.folderPath ?? null;
}

/**
 * Whether git has said a space's own checkout is not a repository — a plain folder, which is what a
 * space made from nothing is (`~/Realm/<profile>/<space>`). Such a space has no worktrees and cannot
 * make one, so nothing offers to: offering it was how a space someone had just made came up under a
 * red "is not a git repository, so it has no worktrees". A folder nobody has asked git about yet is
 * NOT plain — the actions ask for themselves (`checkoutIsRepo`), and say nothing either way.
 */
export function spaceIsPlainFolder(s: Pick<AppState, "environments" | "spaces" | "gitInfo">, spaceId: string): boolean {
  const path = spaceCheckoutPath(s, spaceId);
  return path !== null && s.gitInfo[path] === null;
}

/** Prune-only: drop ids that no longer exist. Never adds — an unopened item is simply an item of its space. */
export function reconcileLayout(layout: Layout | null, items: Item[]): Layout {
  let l: Layout = layout ?? emptyLayout();
  const ids = new Set(items.map((i) => i.id));
  for (const t of allItems(l)) if (!ids.has(t)) l = layoutClose(l, t);
  return l;
}

/** Every stop for one item gone from the back/forward trails, on `forgetNavItems`' terms. */
function forgetNavItem(h: PaneHistory, itemId: string): PaneHistory {
  const keep = new Set(Object.values(h).flatMap((lh) => lh.entries.map((e) => e.itemId)).filter((id) => id !== itemId));
  return forgetNavItems(h, keep);
}

/** True when a leaf with this id exists anywhere in the layout (splits don't count). */
export function hasLeafIn(l: Layout, leafId: string): boolean {
  return l.type === "leaf" ? l.id === leafId : l.children.some((c) => hasLeafIn(c, leafId));
}

/** Keep `turns` in step with a session row read from the server (`AppState.sessionTurnSince`): a
 *  session at rest has no turn. A working one keeps the moment its turn was heard to start, and one
 *  whose start this window never heard gets none — its row's `updatedAt` is when its status last moved,
 *  which can be days before the turn on screen, so it would be a guess. */
function turnSinceOf(turns: Record<string, number>, row: Pick<SessionListRow, "id" | "status">): void {
  if (row.status !== "running" && row.status !== "waiting_permission") delete turns[row.id];
}

/** The one status a space's strip button wears, from all its sessions. Priority: a permission is a
 *  question for the user (most urgent), an error needs eyes, running is just progress (U-H3). */
export function spaceBadge(
  sessionStatus: Record<string, SessionStatus>, sessionSpace: Record<string, string>, spaceId: string,
): "waiting_permission" | "error" | "running" | null {
  let error = false, running = false;
  for (const [id, st] of Object.entries(sessionStatus)) {
    if (sessionSpace[id] !== spaceId) continue;
    if (st === "waiting_permission") return "waiting_permission";
    if (st === "error") error = true;
    else if (st === "running") running = true;
  }
  return error ? "error" : running ? "running" : null;
}

/**
 * How recently a space moved, as one number to sort by — the key behind "Sort by activity".
 *
 * `Infinity` for a space holding a session that is WAITING on the user. That is not a timestamp
 * trick standing in for a priority: a question is the one thing on this rail that will not resolve
 * itself, and a space holding one belongs first however long it has been there. Every finite answer
 * loses to it, including a touch from a second ago.
 *
 * Otherwise the NEWEST session in the space, never the sum: a space with six idle sessions has not
 * been six times as active as a space with one, and adding them would sort by how many sessions
 * someone happens to keep around.
 *
 * Zero for a space with nothing in it, which sorts last without needing a case of its own.
 *
 * Iterates `sessionSpace` rather than `sessionStatus` — unlike `spaceBadge` above, whose question IS
 * about status. A session with a timestamp and no status entry is ordinary here (nothing has
 * broadcast about it yet), and iterating statuses would score its space at zero.
 */
/** How far a session's log has been written and read, as this window knows it: the larger of what its
 *  row was last listed with and what it has heard since (`sessionSeq`). */
export function sessionCounts(s: Pick<AppState, "sessions" | "allSessions" | "sessionSeq">, id: string): { last: number; seen: number } {
  const row = s.sessions[id] ?? s.allSessions[id];
  const heard = s.sessionSeq[id];
  return { last: Math.max(row?.lastEventSeq ?? 0, heard?.last ?? 0), seen: Math.max(row?.seenSeq ?? 0, heard?.seen ?? 0) };
}

export function spaceActivity(
  sessionStatus: Record<string, SessionStatus>,
  sessionSpace: Record<string, string>,
  sessionActivityAt: Record<string, number>,
  spaceId: string,
): number {
  let newest = 0;
  for (const [id, sid] of Object.entries(sessionSpace)) {
    if (sid !== spaceId) continue;
    if (sessionStatus[id] === "waiting_permission") return Infinity;
    const at = sessionActivityAt[id];
    if (at !== undefined && at > newest) newest = at;
  }
  return newest;
}

export type FocusDir = "left" | "right" | "up" | "down";

/**
 * The leaf you land on moving `dir` from `leafId` — structurally, not geometrically: leaf rects are
 * not in the store, so this walks the tree instead. From the leaf, climb toward the root; the first
 * ancestor split whose axis matches the direction (row for left/right, col for up/down) and that has
 * a sibling on that side wins. Descend into that sibling to the "nearest" leaf: at splits along the
 * movement axis take the near edge (moving right → leftmost child, moving up → bottom child); at
 * cross-axis splits take the first child — an approximation, since the true nearest child would
 * depend on the origin leaf's cross-axis position, which the tree does not encode. Null = no
 * neighbor that way (callers no-op).
 */
export function neighborLeafId(l: Layout, leafId: string, dir: FocusDir): string | null {
  const axis = dir === "left" || dir === "right" ? "row" : "col";
  const forward = dir === "right" || dir === "down";
  // Path from the leaf up to the root (pushed post-recursion, so index 0 is the innermost split).
  const path: { split: Extract<Layout, { type: "split" }>; index: number }[] = [];
  const find = (n: Layout): boolean => {
    if (n.type === "leaf") return n.id === leafId;
    for (let i = 0; i < n.children.length; i++) {
      if (find(n.children[i]!)) { path.push({ split: n, index: i }); return true; }
    }
    return false;
  };
  if (!find(l)) return null;
  const descend = (n: Layout): string => {
    if (n.type === "leaf") return n.id;
    const pick = n.dir === axis ? (forward ? n.children[0]! : n.children.at(-1)!) : n.children[0]!;
    return descend(pick);
  };
  for (const { split, index } of path) {
    if (split.dir !== axis) continue;
    const sibling = split.children[index + (forward ? 1 : -1)];
    if (sibling) return descend(sibling);
  }
  return null;
}

/** The id of the empty leaf sitting IMMEDIATELY next to `leafId` in its own split — i.e. the leaf a
 *  fresh `splitLeaf(..., null)` just created. Adjacency, not "any empty leaf in the split", matters
 *  since splitLeaf grows an existing same-direction split instead of nesting: a row can hold several
 *  empty leaves, and only the one the split just put beside `leafId` is the new one. splitLeaf appends
 *  after the target (`before` is a drop-edge concern, never splitFocused's), so the following slot wins
 *  a tie. */
export function findEmptySiblingOf(l: Layout, leafId: string): string | null {
  if (l.type === "leaf") return null;
  const at = l.children.findIndex((c) => c.type === "leaf" && c.id === leafId);
  if (at >= 0) {
    for (const c of [l.children[at + 1], l.children[at - 1]]) {
      if (c && c.type === "leaf" && c.itemId === null) return c.id;
    }
    return null;
  }
  for (const c of l.children) { const f = findEmptySiblingOf(c, leafId); if (f) return f; }
  return null;
}

/** Space RPC results are not zod-parsed on the client (the rpc envelope leaves `result` untouched), so a
 *  legacy-shaped layout from an older server would arrive unmigrated. Today's server migrates on read
 *  (LayoutSchema in apps/server store/spaces.ts); parsing again here is version-skew defense. Corrupt
 *  input degrades to null rather than breaking the space, mirroring the server. */
function seedLayout(layout: Layout | null): Layout | null {
  if (!layout) return null;
  const p = LayoutSchema.safeParse(layout);
  return p.success ? p.data : null;
}

/**
 * A space's named splits as a home last run with rooms stored them — read once, for the migration to
 * the window's one view (`viewFromGroups`), and never written again. Same version-skew posture as
 * `seedLayout`: a server that predates groups sends `groups: undefined` and only a `layout`, which
 * becomes the single "Main" group. Corrupt group JSON falls back the same way rather than to nothing.
 */
export function seedGroups(space: { id?: string; groups?: SpaceGroups | null; layout?: Layout | null } | undefined): SpaceGroups {
  if (space?.groups) {
    const p = SpaceGroupsSchema.safeParse(space.groups);
    if (p.success) return p.data;
  }
  // Same deterministic default id the server derives (spaces.ts), so two reads agree.
  return groupsFromLayout(seedLayout(space?.layout ?? null), space?.id);
}

function findSplitSizes(l: Layout, splitId: string): number[] | null {
  if (l.type === "leaf") return null;
  if (l.id === splitId) return l.sizes;
  for (const c of l.children) { const s = findSplitSizes(c, splitId); if (s) return s; }
  return null;
}
const sameSizes = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - (b[i] ?? NaN)) < 0.01);
const isThemePref = (x: unknown): x is ThemePref => x === "system" || x === "light" || x === "dark";
const isSubmitKey = (x: unknown): x is SubmitKey => x === "enter" || x === "cmdEnter";

/**
 * An imported theme as the palette registry wants it.
 *
 * A `StoredTheme` is one FACE — a VS Code theme states one — so the other slot is null, and
 * `themeModes` then offers it only to the face it actually has. That is the same contract the
 * one-faced vendored palettes are under (Monokai has no light face), so nothing downstream has to
 * learn a second rule for imports.
 */
const themeDefOf = (t: StoredTheme): ThemeDef => ({
  name: t.id,
  label: t.label,
  // Provenance, in the same slot a vendored palette states its upstream — an imported theme's
  // upstream is the file it was translated from, and the picker shows it for the same reason.
  credit: `Imported from ${t.source.file.split("/").pop() ?? t.source.file}`,
  blurb: t.source.derived.length === 0
    ? "Imported from a VS Code colour theme."
    : `Imported from a VS Code colour theme. ${t.source.derived.length} of the thirteen colours were not stated in the file and were worked out from the rest.`,
  dark: t.mode === "dark" ? t.seed : null,
  light: t.mode === "light" ? t.seed : null,
});

/** The item kinds that used to be pages in the layout, pruned as each space's list arrives
 *  (`refreshItems`). Read off the kind's name rather than off the pages this build has: a home
 *  upgraded from that version may hold a row for a page since removed, whose kind no list here names. */
const isPageItemKind = (kind: string): boolean => kind.endsWith("-page");

/** One face's palette, from its own key or from the single selection an older build stored. A
 *  palette is only accepted for a face it HAS: the legacy key can name a dark-only palette, and
 *  putting that in the light slot would leave the window with no light palette to fall back from. */
const storedPalette = (stored: unknown, legacy: unknown, mode: Mode): ThemeName => {
  const name = isThemeName(stored) ? stored : isThemeName(legacy) ? legacy : DEFAULT_SELECTION[mode];
  return themeModes(name).includes(mode) ? name : DEFAULT_SELECTION[mode];
};

/** Forget both sides of every named path in one checkout — what staging or unstaging invalidates. */
function dropPatches(patches: Record<string, FileDiff>, cwd: string, paths: string[]): Record<string, FileDiff> {
  const doomed = new Set(paths.flatMap((p) => [patchKey(cwd, p, true), patchKey(cwd, p, false)]));
  return Object.fromEntries(Object.entries(patches).filter(([k]) => !doomed.has(k)));
}

/** How long a watched session's read mark waits for the next one before it is sent. */
const READ_MARK_MS = 250;

/** Run `fn` on the next frame the window actually paints. rAF and not a timer, and the distinction is
 *  the whole point: a timer keeps firing into a window nobody can see, while Chromium simply stops
 *  servicing frame callbacks for one that is minimised, on another Space or fully covered. Falls back
 *  to a timer only where there is no frame clock at all (tests under jsdom). */
const scheduleFrame = (fn: () => void): number =>
  typeof requestAnimationFrame === "function" ? requestAnimationFrame(fn) : (setTimeout(fn, 16) as unknown as number);

/** Resolves once the store has booted. What main asks of a window it has just opened (a tray or toast
 *  click with no window up) arrives as soon as the page loads, while boot is still reading the home,
 *  and a landing tried then finds no space to land in. */
export function whenBooted(store: StoreApi<AppState>): Promise<void> {
  if (store.getState().booted) return Promise.resolve();
  return new Promise((resolve) => {
    const off = store.subscribe((s) => { if (s.booted) { off(); resolve(); } });
  });
}

/** How long a Blaxel sandbox gets to answer after a memory change before Settings says it did not. One
 *  answered about 4 s after the change (Dec 6 2026). */
export const CLOUD_RESTART_LIMIT_MS = 5 * 60_000;
export const CLOUD_RESTART_POLL_MS = 3_000;

export function createAppStore(api: Api): StoreApi<AppState> {
  return createStore<AppState>((set, get, storeApi) => {
    let persistTimer: ReturnType<typeof setTimeout> | null = null;
    /** Per space, the newest-started fetch of its items. Reconcile is destructive (it takes off the
     *  screen whatever a list no longer holds), so only the newest fetch of a space may apply: the Api
     *  makes no ordering promise, and a response snapshotted before a concurrent item creation would
     *  otherwise close the just-opened item. */
    const itemsFetchSeq = new Map<string, number>();
    const nextItemsSeq = (sid: string): number => { const n = (itemsFetchSeq.get(sid) ?? 0) + 1; itemsFetchSeq.set(sid, n); return n; };
    /** Per checkout, the newest-started diff refresh: a Stage click starts two (its own and the
     *  `workspace.changed` broadcast's), git may answer them in either order, and only the newest
     *  describes the tree as it is now. */
    const diffFetchSeq = new Map<string, number>();
    /** Bumped by every profile switch, so a response for the profile being left can never land. */
    let profileEpoch = 0;
    /** Bumped by every new watch, so only the newest one polls. */
    let computerWatch = 0;
    /**
     * After Allow or Repair the switch is flipped in System Settings, out of Realm's sight, so the row
     * re-reads until it shows the grant — every couple of seconds for a few minutes, which is how long
     * someone spends finding a row in System Settings. A focused window re-reads too (the page listens),
     * so the row is right the moment they come back even after the watch has given up.
     */
    const watchComputerAccess = async (id: string): Promise<void> => {
      const mine = ++computerWatch;
      set({ computerAwaiting: id });
      const until = Date.now() + COMPUTER_ACCESS_WATCH_MS;
      try {
        while (mine === computerWatch && Date.now() < until) {
          await new Promise((r) => setTimeout(r, COMPUTER_ACCESS_POLL_MS));
          if (mine !== computerWatch) return;
          const status = await api.computerAccessStatus();
          if (mine !== computerWatch) return;
          set({ computerAccess: status });
          if (status.rows.find((r) => r.id === id)?.state === "granted") break;
        }
      } catch { /* a failed read ends the watch; focus still re-reads */ }
      if (mine === computerWatch) set({ computerAwaiting: null });
    };
    /** A repo the server answered with, where its rows read it: a profile's under the profile, a
     *  space's in that space's list, in front of the profile repo it sits beside. */
    const putRepo = (r: MemoryRepoState): void => {
      if (r.scope === "profile") { set({ profileMemoryRepo: { ...get().profileMemoryRepo, [r.ownerId]: r } }); return; }
      const rest = (get().spaceMemoryRepos[r.ownerId] ?? []).filter((x) => x.scope !== "space");
      set({ spaceMemoryRepos: { ...get().spaceMemoryRepos, [r.ownerId]: [r, ...rest] } });
    };
    /** The ONE place the unread count is written — and therefore the one place the dock badge is
     *  pushed. Five paths change the count (boot, refresh, page, markRead, broadcast); a badge each
     *  of them had to remember separately is a badge that drifts from the pill beside it. Switched
     *  off means ZERO, not "stop pushing": a frozen badge is a number the dock keeps asserting after
     *  the user turned the surface off. */
    const applyUnread = (unread: number) => {
      set({ notificationsUnread: unread });
      void api.setBadgeCount(get().desktopNotifications ? unread : 0).catch(() => {});
    };
    /** Per-profile ordering for icon-library reads and writes. A picker refresh can be in flight when
     *  generation/upload finishes; without these guards its older snapshot can land last and make an
     *  `asset:` space icon fall back to a folder until the next refresh. */
    const iconAssetFetchSeq = new Map<string, number>();
    const iconAssetMutationSeq = new Map<string, number>();
    const fetchIconAssets = async (profileId: string) => {
      const fetchSeq = (iconAssetFetchSeq.get(profileId) ?? 0) + 1;
      const mutationSeq = iconAssetMutationSeq.get(profileId) ?? 0;
      iconAssetFetchSeq.set(profileId, fetchSeq);
      const list = await api.listIconAssets(profileId);
      if (iconAssetFetchSeq.get(profileId) !== fetchSeq || (iconAssetMutationSeq.get(profileId) ?? 0) !== mutationSeq) return;
      set({ iconAssets: { ...get().iconAssets, [profileId]: list } });
    };
    /** Load only libraries needed by unresolved space icons. Awaiting this before publishing a new
     *  spaces snapshot prevents a saved custom icon from flashing—or remaining—as the folder fallback. */
    const hydrateSpaceIcons = async (spaces: Space[]) => {
      const loadedIds = new Set(Object.values(get().iconAssets).flat().map((asset) => asset.id));
      const profileIds = new Set(spaces.flatMap((space) => {
        const ref = parseSpaceIcon(space.icon);
        return ref.kind === "asset" && !loadedIds.has(ref.id) ? [space.profileId] : [];
      }));
      await Promise.allSettled([...profileIds].map(fetchIconAssets));
    };
    const markIconAssetMutation = (profileId: string) => {
      iconAssetMutationSeq.set(profileId, (iconAssetMutationSeq.get(profileId) ?? 0) + 1);
    };
    /** False until the window's view has been restored (boot, a profile switch). While false nothing
     *  persists — resizeSplit applies sizes locally, because react-resizable-panels fires onLayout at
     *  mount with normalized sizes and that echo is not a user action, and no write may replace the
     *  stored view with the half-built one on screen. */
    let layoutHydrated = false;
    /** Where this window keeps its view of `pid`: a window opened for one of the profile's spaces keeps
     *  its own, so it and the profile's other window never write over each other's panes. */
    const windowSpaceOf = (pid: string): string | null => {
      // A session window keeps a view of its own, apart from every space window's.
      const own = api.boundSessionWindow?.();
      if (own) return `session${own.sessionId}`;
      const bound = api.boundSpaceId();
      return get().spaces.some((sp) => sp.id === bound && sp.profileId === pid) ? bound : null;
    };
    const windowViewKey = (pid: string): string => viewSettingKey(pid, windowSpaceOf(pid));
    /** A session's draft and place handed over by the window it was in (session-handoff.ts). */
    const takeHandoff = (sessionId: string) => {
      const draft = takeSession(localStorage, sessionId);
      if (!draft) return;
      const s = get() as unknown as Record<string, Record<string, unknown>>;
      // The returning draft replaces the old one, including anything removed in the other window.
      const changes: Record<string, Record<string, unknown>> = {};
      for (const k of DRAFT_SLICES) {
        if (s[k][sessionId] === draft[k]) continue;
        const slice = { ...s[k] };
        if (draft[k] === undefined) delete slice[sessionId];
        else slice[sessionId] = draft[k];
        changes[k] = slice;
      }
      if (Object.keys(changes).length) set(changes as Partial<AppState>);
    };
    /** The screen this window last showed of each space (`SpaceScreen`), stored beside its view and
     *  keyed the same way, so a relaunch and a second window each bring back their own. */
    let spaceScreens: SpaceScreens = {};
    let screensTimer: ReturnType<typeof setTimeout> | null = null;
    const persistScreens = async () => {
      if (screensTimer) { clearTimeout(screensTimer); screensTimer = null; }
      const pid = get().activeProfileId;
      if (!pid) return;
      const mine = Object.fromEntries(Object.entries(spaceScreens)
        .filter(([sid]) => get().spaces.some((sp) => sp.id === sid && sp.profileId === pid)));
      await api.setSetting(screensSettingKey(pid, windowSpaceOf(pid)), mine);
    };
    const scheduleScreensPersist = () => {
      if (screensTimer) clearTimeout(screensTimer);
      screensTimer = setTimeout(() => { screensTimer = null; get().run(persistScreens); }, PERSIST_DEBOUNCE_MS);
    };
    const persist = async () => {
      if (persistTimer) { clearTimeout(persistTimer); persistTimer = null; }
      const { activeProfileId: pid, view, peek } = get();
      if (!pid || !view || !layoutHydrated) return;
      // A peek is never saved: what persists is the view without its tab, and the focus it had goes
      // to the session it was opened beside.
      const kept = peek ? withoutItem(view, peek.item.id) : view;
      // Focus rides along as the ITEM, not the leaf: the same pane rebuilt into a new split gets a new
      // leaf, so a stored leaf id would restore focus to nothing the first time a divider moved.
      const focusedItem = itemIdOfLeaf(get().layout, get().focusedLeafId);
      const focusedLeaf = get().focusedLeafId;
      const stored: StoredView = { v: 1, layout: kept.layout, zoomedLeafId: kept.zoomedLeafId, sidePanes: kept.sidePanes,
        focusedItemId: peek && focusedItem === peek.item.id ? peek.owner : focusedItem,
        focusedLeafId: focusedLeaf && findLeaf(kept.layout, focusedLeaf) ? focusedLeaf : null,
        ...(kept.panelShare !== undefined ? { panelShare: kept.panelShare } : {}),
        ...(kept.pinnedTabs ? { pinnedTabs: kept.pinnedTabs } : {}) };
      await api.setSetting(windowViewKey(pid), stored);
    };
    const schedulePersist = () => {
      if (persistTimer) clearTimeout(persistTimer);
      persistTimer = setTimeout(() => { persistTimer = null; get().run(persist); }, PERSIST_DEBOUNCE_MS);
    };
    /** `agentsShown` is read on first use rather than at boot (`hydrateAgentsShown`), and nothing is
     *  written back before it has been: a write first would replace every other lead's mark. */
    let agentsShownRead: Promise<void> | null = null;
    let agentsShownLoaded = false;
    let agentsShownTimer: ReturnType<typeof setTimeout> | null = null;
    /** The quick chat's session and window position, on a debounce: opening and closing write straight
     *  through (one deliberate act each), while a drag, which moves every frame, waits for it. */
    let quickTimer: ReturnType<typeof setTimeout> | null = null;
    const persistQuickChat = async () => {
      if (quickTimer) { clearTimeout(quickTimer); quickTimer = null; }
      const qc = get().quickChat; const pos = get().quickChatPos;
      // The position is kept even with no chat: closing removes the conversation, not the corner the
      // user put the window in.
      // A saved chat is its space's session by now, so a relaunch does not bring the window back.
      // `panel` marks a chat the panel is showing: a window leaves it there (`restoreQuickChat`).
      const live = qc && !qc.keptIn ? qc : null;
      await api.setSetting(SETTING_QUICK_CHAT, { sessionId: live?.sessionId ?? null, pos, ...(live && inQuickChatPanel() ? { panel: true } : {}) });
      window.realm?.quickChatPanel?.chatChanged();
    };
    const scheduleQuickChatPersist = () => {
      if (quickTimer) clearTimeout(quickTimer);
      quickTimer = setTimeout(() => { quickTimer = null; get().run(persistQuickChat); }, PERSIST_DEBOUNCE_MS);
    };
    /**
     * Bring back the quick chat a previous run left open.
     *
     * The session is CONFIRMED to still exist before the window is restored. A stored id can outlive
     * its row — the space it ran in was deleted, the session was deleted from elsewhere — and a
     * window opened onto a session that is gone is a window with a prompter that cannot send.
     */
    const restoreQuickChat = async (raw: unknown, asked = false) => {
      const v = raw && typeof raw === "object" ? raw as { sessionId?: unknown; pos?: unknown; panel?: unknown } : null;
      const pos = v?.pos && typeof v.pos === "object"
        && typeof (v.pos as { x?: unknown }).x === "number" && typeof (v.pos as { y?: unknown }).y === "number"
        ? v.pos as { x: number; y: number } : null;
      set({ quickChatPos: pos });
      const id = quickChatIdOf(raw);
      if (!id) return;
      // A chat the panel is showing stays in the panel: a window puts its card up for it only when
      // asked to (`openQuickChat`), not because it was launched.
      if (v?.panel === true && !asked && !inQuickChatPanel()) return;
      const session = await api.getSession(id).catch(() => null);
      if (!session) { set({ quickChat: null }); await persistQuickChat(); return; }
      set({ sessions: { ...get().sessions, [session.id]: session }, sessionStatus: { ...get().sessionStatus, [session.id]: session.status },
        sessionSpace: { ...get().sessionSpace, [session.id]: session.spaceId }, quickChat: { sessionId: session.id, keptIn: null } });
      await get().openSession(session.id);
    };
    /** Everything this page holds about the quick chat's session, let go. The session itself is left
     *  alone: `closeQuickChat` deletes it, and a page told another one did (`followQuickChat`) has
     *  nothing left to delete. */
    const forgetQuickChat = (id: string) => {
      set({ quickChat: null });
      dropTranscript(id);
      const { [id]: _s, ...sessions } = get().sessions;
      const { [id]: _st, ...sessionStatus } = get().sessionStatus;
      const { [id]: _sp, ...sessionSpace } = get().sessionSpace;
      const { [id]: _d, ...drafts } = get().drafts;
      const { [id]: _a, ...pendingAttachments } = get().pendingAttachments;
      set({ sessions, sessionStatus, sessionSpace, drafts, pendingAttachments });
    };
    /**
     * The quick chat as the setting has it now, after another page opened or deleted it. There is one
     * quick chat, shown in the panel, in a window's card, or both. A chat this page shows that is no
     * longer the one is dropped. The panel then shows the new one; a window puts up no card it was
     * not asked for. A chat saved to a space is no longer the quick chat, so the page showing it
     * keeps showing it.
     */
    const followQuickChat = async (raw: unknown) => {
      if (get().quickChat?.keptIn) return;
      const id = quickChatIdOf(raw);
      const mine = get().quickChat?.sessionId ?? null;
      if (mine === id) return;
      if (mine) forgetQuickChat(mine);
      if (id && inQuickChatPanel()) await restoreQuickChat(raw);
    };
    /** The space a chat made in the panel runs in: the one the app was last in, else the first. The
     *  current space is derived from the profile and its last space, so those are what is set. */
    const aimQuickChatPanel = (saved: unknown) => {
      const spaces = get().spaces;
      const space = spaces.find((sp) => sp.id === saved) ?? spaces[0];
      if (space) set({ activeProfileId: space.profileId, lastSpaceByProfile: { ...get().lastSpaceByProfile, [space.profileId]: space.id } });
    };
    /** `refreshSessions` REBUILDS each refreshed space's slice of `sessions`, and a profile switch
     *  empties it, so the quick chat's row — which may belong to another profile's space entirely —
     *  has to be put back afterwards or the window loses the session it is showing. */
    const keepQuickChatSession = (next: Record<string, Session>): Record<string, Session> => {
      const id = get().quickChat?.sessionId;
      const held = id ? get().sessions[id] : undefined;
      return id && held && !next[id] ? { ...next, [id]: held } : next;
    };
    /** How many looks the viewer has had, so a new one is never mistaken for the last. */
    let looks = 0;
    /** A session this window can still reach: one it holds a row for, or one `sessionSpace` — which
     *  spans every space of the profile — places somewhere. A deleted session is neither. */
    const reachableSession = (id: string): boolean => get().sessions[id] !== undefined || id in get().sessionSpace;
    /** The session the viewer's prompter is asking right now, if any. */
    const viewerOwner = (): string | null => {
      const v = get().viewer;
      return v ? ownerOf(v, v.files[v.index], reachableSession) : null;
    };
    /** The viewer's exchange is read off its session's own transcript, which a Library file's session
     *  — open in no pane — does not have loaded. */
    const holdViewerSession = () => {
      const id = viewerOwner();
      if (id && !get().transcripts[id]) get().run(() => get().openSession(id));
    };
    /** A look that ends with its question's session never saved takes the session with it, as a quick
     *  chat closed unkept does: it has no item to be found by, and keeping it would be litter. */
    const discardUnsavedViewerSession = (v: ViewerState) => {
      if (v.started && v.saved === false) void api.deleteSession(v.started).catch(() => {});
    };
    /** The quick chat's row, and the peek's for the same reason: a peek may be another profile's. The
     *  viewer's too — the Library's files come from every space, and its prompter asks the session one
     *  came from wherever that session lives. */
    const keepHeldSessions = (next: Record<string, Session>): Record<string, Session> => {
      let kept = keepQuickChatSession(next);
      for (const id of [get().peek?.item.refId, viewerOwner()]) {
        const held = id ? get().sessions[id] : undefined;
        if (id && held && !kept[id]) kept = { ...kept, [id]: held };
      }
      return kept;
    };
    /** Sessions with an openSessionTerminal call in flight — StrictMode double-mounts and a prefill
     *  racing the dock's restore effect must not spawn two ptys for one session. A Map, not a Set: later
     *  callers JOIN the in-flight call instead of returning early, so `prefillTerminal` (which races the
     *  drawer's own restore effect) still has a terminal id to write into when it resumes. */
    const ensuringTerminal = new Map<string, Promise<void>>();
    /** End a session's TUI and forget its terminal, so the pane draws the transcript again. */
    const closeTui = async (sessionId: string) => {
      const { [sessionId]: _gone, ...rest } = get().sessionTui;
      set({ sessionTui: rest });
      await api.closeSessionTui(sessionId);
    };
    /** In-flight `agents.probe` calls, kept apart by force: a forced probe must never be satisfied by a
     *  cheap one already in flight (that one may predate the install the user just ran). */
    const probing: { plain: Promise<void> | null; forced: Promise<void> | null } = { plain: null, forced: null };
  const cliChecking: { plain: Promise<void> | null; forced: Promise<void> | null } = { plain: null, forced: null };
    // The catalog's in-flight read, collapsed the same way the probe's is — one round trip per tick
    // however many panes mounted at once.
    const catalogPending: { plain: Promise<void> | null; forced: Promise<void> | null } = { plain: null, forced: null };
    /** Flush a pending debounced persist — before the profile changes (persist writes the active
     *  profile's view), and on `pagehide`. */
    const flushPersist = async () => {
      if (quickTimer) await persistQuickChat();
      if (screensTimer) await persistScreens();
      if (persistTimer) await persist();
    };
    /** The active profile's spaces' ids. */
    const profileSpaceIds = (): string[] => get().spaces.filter((sp) => sp.profileId === get().activeProfileId).map((sp) => sp.id);
    /** Whether a space is one of the window's — the test every space-scoped write and broadcast answers
     *  to now, where it used to be "is it the space the window is showing". */
    const inProfile = (sid: string | null | undefined): boolean =>
      !!sid && get().activeProfileId !== null && get().spaces.some((sp) => sp.id === sid && sp.profileId === get().activeProfileId);
    /** The space a create goes to: the one named, else the current one. */
    const spaceFor = (sid?: string | null): string | null => sid ?? get().activeSpaceId;
    /** The space of the session a pane is opened beside — a tool from a session's side pane is that
     *  session's, whichever space the other pane on screen is from. */
    const besideSpace = (beside: Beside): string | null =>
      typeof beside === "object" ? get().sessions[beside.sessionId]?.spaceId ?? get().items.find((i) => i.kind === "session" && i.refId === beside.sessionId)?.spaceId ?? null : null;
    /** Whether anything is looking at the gateway's call log — its sheet. Three readers ask: both
     *  fetches' supersession guards, and the live-call gate; a second surface adds a term here rather
     *  than to each of them. */
    const watchingCalls = () => get().sheet?.kind === "activity";
    const mergeSpace = (s: Space) => set({ spaces: get().spaces.map((x) => (x.id === s.id ? s : x)) });
    /**
     * The write that says a session's conversation moved at `at` (`sessionActivityAt`), or undefined
     * when it already says as much: the time only ever goes forward, so a list refetched a moment
     * after a send cannot pull the row back under the one the send just put it above.
     *
     * A patch, like `logGrew` below, so it can ride a write already being made.
     */
    const movedAt = (id: string, at: number): Partial<AppState> | undefined =>
      at > (get().sessionActivityAt[id] ?? 0) ? { sessionActivityAt: { ...get().sessionActivityAt, [id]: at } } : undefined;
    const mergeSession = (s: Session) => set({ sessions: { ...get().sessions, [s.id]: s }, sessionStatus: { ...get().sessionStatus, [s.id]: s.status },
      sessionSpace: { ...get().sessionSpace, [s.id]: s.spaceId }, allSessions: { ...get().allSessions, [s.id]: s },
      ...movedAt(s.id, s.activityAt) });
    /**
     * The write a persisted event owes the rows that describe its session: their `lastEventSeq`, which
     * is how far the log has been WRITTEN and so half of what the unread ring reads. Undefined when
     * neither row is behind — a repeat or an out-of-order event is not news, and no write is made.
     *
     * Returned as a patch rather than set on the spot so it can ride the write the event was already
     * going to make (`applySessionEvent`); a `set` of its own would be a second store notification per
     * event, the cost that function exists to keep down.
     */
    const logGrew = (id: string, seq: number, read = false): Partial<AppState> | undefined => {
      const now = sessionCounts(get(), id);
      return seq > now.last ? countsMoved(id, { last: seq, seen: read ? Math.max(seq, now.seen) : now.seen }) : undefined;
    };
    /** The write a read mark at `seq` owes the rows that describe its session: their `seenSeq`, the
     *  other half of what the unread ring reads (`logGrew`'s twin). Undefined when neither is behind. */
    const readTo = (id: string, seq: number): Partial<AppState> | undefined => {
      const now = sessionCounts(get(), id);
      return seq > now.seen ? countsMoved(id, { last: now.last, seen: seq }) : undefined;
    };
    /** The exact counts into `sessionSeq`, and into a row that describes the session only when what the
     *  sidebar reads off it changes (`sessionSeq`): the rows' maps keep their identity otherwise. */
    const countsMoved = (id: string, next: { last: number; seen: number }): Partial<AppState> => {
      const patch: Partial<AppState> = { sessionSeq: { ...get().sessionSeq, [id]: next } };
      // What every reader of a row reads off the two counts: the sidebar's ring (`isUnread`), a
      // scheduled run's mark (`runUnread`, which counts a session never opened as unread) and "has run".
      const shows = (r: { lastEventSeq: number; seenSeq: number }) => `${r.lastEventSeq > r.seenSeq}:${r.seenSeq > 0}:${r.lastEventSeq > 0}`;
      const row = { lastEventSeq: next.last, seenSeq: next.seen };
      const all = get().allSessions[id], own = get().sessions[id];
      if (all && shows(all) !== shows(row)) patch.allSessions = { ...get().allSessions, [id]: { ...all, ...row } };
      if (own && shows(own) !== shows(row)) patch.sessions = { ...get().sessions, [id]: { ...own, ...row } };
      return patch;
    };
    /** Re-read one run's attempt log. Every run write opens or closes an attempt, so a panel left
     *  holding the old log would misreport the history it exists to show. */
    const loadRunAttempts = async (runId: string) => {
      const detail = await api.getRun(runId);
      if (detail) set({ runAttempts: { ...get().runAttempts, [runId]: detail.attempts } });
    };
    /** Shared tail of cancel/retry/approve: apply the row the call returned, then refresh the log. */
    const afterRunWrite = async (r: Run) => { get().applyRunsChanged({ spaceId: r.spaceId, run: r }); await loadRunAttempts(r.id); };
    /** Last-used agent: applied to state now, persisted best-effort (a failed write only costs the
     *  memory on the next launch, so it must never fail the creation the user just asked for). */
    const rememberAgent = (agentKind: AgentKind) => {
      if (get().lastAgentKind === agentKind) return;
      set({ lastAgentKind: agentKind });
      get().run(() => api.setSetting(SETTING_LAST_AGENT, agentKind));
    };
    /** The model a message was just sent on, the same posture: a failed write never fails the send. */
    const rememberModel = (agentKind: AgentKind, model: string | null) => {
      const now = get().lastModels;
      if (agentKind in now && now[agentKind] === model) return;
      const lastModels = { ...now, [agentKind]: model };
      set({ lastModels });
      get().run(() => api.setSetting(SETTING_LAST_MODELS, lastModels));
    };
    /** Recorded on SEND, never on pick: a model picked and abandoned is not the one the user used. */
    const rememberSentOn = (sessionId: string) => {
      const remember = (row: Session) => { rememberModel(row.agentKind, row.model); rememberAgent(row.agentKind); };
      const row = get().sessions[sessionId];
      if (row) remember(row);
      else get().run(async () => { const full = await get().loadSession(sessionId); if (full) remember(full); });
    };
    /** `newSession`, answering with the session it made — null when there was no space to make it in. */
    const makeSession = async (input: Parameters<AppState["newSession"]>[0], targetLeafId: string | null, edge: DropEdge | undefined): Promise<string | null> => {
      const { spaceId, ...rest } = input;
      const sid = spaceFor(spaceId); if (!sid) return null;
      const { session, itemId } = await api.createSession({ ...rest, spaceId: sid });
      rememberAgent(rest.agentKind);
      if (inProfile(sid)) mergeSession(session);
      await adoptItem(sid, itemId, targetLeafId, false, edge);
      await get().openSession(session.id);
      return session.id;
    };
    /** What a session made with no other say is put on: the last agent, and the model last sent on it
     *  if that harness still offers it. */
    const instantPick = (): { agentKind: AgentKind; model: string | null } => {
      const agentKind = get().lastAgentKind ?? FALLBACK_AGENT;
      return { agentKind, model: usableModel(agentKind, get().lastModels[agentKind] ?? null, get().agentProbe) };
    };
    /** Persisted events that arrive while openSession is fetching; replayed after the fetch so order is kept. */
    const loading = new Map<string, StoredSessionEvent[]>();
    /** Each of those reads, for an open that asks to `join` it. */
    const reading = new Map<string, Promise<void>>();
    /** The earlier-stretch read in flight per session, so a second ask joins it rather than reading twice. */
    const loadingEarlier = new Map<string, Promise<void>>();
    /** The same for `loadEarlierAgents`, by session and the `earlier.from` it reads before. */
    const loadingEarlierAgents = new Map<string, Promise<void>>();
    /** Log ends read ahead of an open (`prefetchSession`), and the reads still in flight, which an open
     *  waits for rather than reading the same end twice. */
    const tails = new TailCache<TailRead>(TAIL_CACHE_SIZE, TAIL_CACHE_EVENTS);
    const prefetching = new Map<string, Promise<void>>();
    /** The read of each lead's sub-agents in flight, which `loadSubagents` joins; and of its older
     *  pages and single rows, which a second ask joins. */
    const readingSubagents = new Map<string, Promise<void>>();
    const readingOlderSubagents = new Map<string, Promise<void>>();
    const readingSubagent = new Map<string, Promise<void>>();
    /** The newest row of each lead's newest page as it was last read: the top of the run of pages held,
     *  every row between it and the cursor held. Rows a patch added above it may have gaps under them. */
    const pagesTop = new Map<string, ChildrenCursor | null>();
    /** The rows of each lead's that `loadSubagent` read alone, outside any page. */
    const readAlone = new Map<string, Set<string>>();
    /** The server's order: by when the session was made, then by id. */
    const olderThan = (a: ChildrenCursor, b: ChildrenCursor) => a.createdAt < b.createdAt || (a.createdAt === b.createdAt && a.id < b.id);
    const byStart = (a: DelegatedChild, b: DelegatedChild) => (olderThan(a.session, b.session) ? -1 : olderThan(b.session, a.session) ? 1 : 0);
    const setTotal = (leadId: string, total: number | null) => {
      const { [leadId]: _old, ...rest } = get().subagentsTotal;
      set({ subagentsTotal: total === null ? rest : { ...rest, [leadId]: total } });
    };
    const moveTotal = (leadId: string, by: number) => {
      const total = get().subagentsTotal[leadId];
      if (total !== undefined) set({ subagentsTotal: { ...get().subagentsTotal, [leadId]: Math.max(0, total + by) } });
    };
    /** A held list, oldest first, with `child` added in that order. */
    const placeSubagent = (held: DelegatedChild[], child: DelegatedChild) => {
      const after = held.findIndex((c) => olderThan(child.session, c.session));
      return after < 0 ? [...held, child] : [...held.slice(0, after), child, ...held.slice(after)];
    };
    /** Put the one row `delegation.child` answers in place of the held one: replaced, or dropped when
     *  it is no longer the lead's. One not held goes where it started among the held rows, unless it is
     *  older than the oldest page held and not running: Show older brings that one with its page, and
     *  taking it in alone would leave a gap above it. A new one is the newest, so it always comes in. */
    const patchSubagent = async (leadId: string, childId: string) => {
      const child = await api.getDelegatedChild(leadId, childId);
      const held = get().subagents[leadId];
      if (!held) return;
      const at = held.findIndex((c) => c.session.id === childId);
      if (at >= 0) {
        set({ subagents: { ...get().subagents, [leadId]: child === null ? held.filter((_, i) => i !== at) : held.map((c, i) => (i === at ? child : c)) } });
        if (child === null) moveTotal(leadId, -1);
        return;
      }
      if (child === null) return;
      const before = get().subagentsBefore[leadId] ?? null;
      const running = get().delegatedRuns[leadId]?.some((r) => r.sessionId === childId) ?? false;
      if (before && olderThan(child.session, before) && !running) return;
      set({ subagents: { ...get().subagents, [leadId]: placeSubagent(held, child) } });
      // Newer than every row held, it began after the count was read; any other was counted in it.
      const newest = held.at(-1);
      if (!newest || olderThan(newest.session, child.session)) moveTotal(leadId, 1);
    };
    /** Runs of the lead's in flight that no held page has: a sub-agent started before the newest page
     *  and still working, which the prompter's row and the tab's working ones must not leave out. */
    const readRunningSubagents = (leadId: string) => {
      const held = get().subagents[leadId];
      if (!held) return;
      for (const r of get().delegatedRuns[leadId] ?? []) {
        if (!held.some((c) => c.session.id === r.sessionId)) void get().run(() => get().loadSubagent(leadId, r.sessionId));
      }
    };
    const setStrain = (sessionId: string, strain: DelegationStrain | null) => {
      const { [sessionId]: _was, ...rest } = get().delegationStrain;
      set({ delegationStrain: strain ? { ...rest, [sessionId]: strain } : rest });
    };
    const setDelegation = (sessionId: string, running: DelegatedRun[], groups?: DelegationGroup[]) => {
      const { [sessionId]: _idle, ...rest } = get().delegatedRuns;
      const delegatedRuns = running.length === 0 ? rest : { ...rest, [sessionId]: running };
      if (!groups) { set({ delegatedRuns }); return; }
      const { [sessionId]: _delivered, ...otherGroups } = get().delegationGroups;
      set({ delegatedRuns, delegationGroups: groups.length === 0 ? otherGroups : { ...otherGroups, [sessionId]: groups } });
    };
    /** `also` is folded into the SAME write. A transcript move and a session's activity line are two
     *  facts about one event, and two `set` calls for them is two notifications — a render of every
     *  subscribed pane — per event, per streaming session. */
    const setTranscript = (id: string, entry: TranscriptEntry, also?: Partial<AppState>) => {
      set({ ...also, transcripts: { ...get().transcripts, [id]: entry },
        ...(get().onboardingSessionId === id && entry.t.blocks.length > 0 ? { onboardingSessionId: null } : {}) });
      const card = get().phoneCard;
      if (card?.at === "waiting" && card.sessionId === id && entry.t.blocks.some((b) => b.kind === "assistant" && !b.streaming)) {
        void get().run(() => get().setPhoneCard({ at: "due" }));
      }
    };
    const dropTranscript = (id: string) => { pendingDeltas.delete(id); tails.delete(id); const { [id]: _gone, ...rest } = get().transcripts; set({ transcripts: rest }); };
    /** What holds each transcript, and the sweep that drops the ones nothing has held for a while. */
    const retention = new TranscriptRetention(TRANSCRIPT_GRACE_MS, TRANSCRIPTS_LET_GO);
    let sweepTimer: ReturnType<typeof setTimeout> | null = null;
    const sweepTranscripts = () => {
      if (sweepTimer) { clearTimeout(sweepTimer); sweepTimer = null; }
      // One being read is not dropped under its read: the next sweep comes back for it.
      const present = Object.keys(get().transcripts).filter((id) => !loading.has(id));
      const gone = retention.evict(present, Date.now());
      if (gone.length > 0) {
        for (const id of gone) { pendingDeltas.delete(id); tails.delete(id); }
        const rest = { ...get().transcripts };
        // The "new since you were here" rule goes with the transcript it was drawn in: the next open
        // places it again from the read mark as it is then, as a first open does.
        const marks = { ...get().newSinceSeq };
        for (const id of gone) { delete rest[id]; delete marks[id]; }
        set({ transcripts: rest, newSinceSeq: marks });
      }
      const due = retention.nextDueIn(Date.now());
      if (due !== null) sweepTimer = setTimeout(sweepTranscripts, due + 50);
    };
    /**
     * The end of a log as a first open draws it: the last screenful or so, starting on a prompt,
     * reaching back to the reader's mark when it is in reach, and the log's last word on what the
     * prompter reads from wherever it was said. Small, so it lands in a frame or two even when every
     * event in it is a long tool result.
     */
    const readTail = async (id: string): Promise<TailRead> => {
      let carried: StoredSessionEvent[] = [];
      const tail = await readBack(async (before, limit) => {
        if (before !== Number.MAX_SAFE_INTEGER) return api.sessionEventsBefore(id, before, limit);
        const first = await api.sessionTail(id, limit, CARRIED_TYPES, CARRIED_LIMIT);
        carried = first.carried;
        return first.events;
      }, Number.MAX_SAFE_INTEGER, FIRST_EVENTS, markOf(id), FIRST_PAGE);
      return { ...tail, carried };
    };
    /** How far back an open reads to reach the reader's mark (`readBack`'s `reach`). */
    const markOf = (id: string) => {
      const markAt = sessionCounts(get(), id).seen;
      return markAt > 0 ? markAt : null;
    };
    /** A log end read ahead of the click: the first page an open reads, and only that. One that does
     *  not reach a prompt there is not kept, and the open reads it as it would have. */
    const readTailAhead = async (id: string): Promise<TailRead | null> => {
      const first = await api.sessionTail(id, FIRST_PAGE, CARRIED_TYPES, CARRIED_LIMIT);
      const tail = stretchOf(first.events, FIRST_EVENTS, markOf(id), first.events.length < FIRST_PAGE);
      return tail && { ...tail, carried: first.carried };
    };
    /**
     * Reduce a read onto the session's transcript and draw it. `markFrom` is where the stretch drawn
     * starts, for the "new since you were here" rule: a mark before it is out of reach.
     */
    const foldRead = (id: string, read: TailRead, streamed: readonly StoredSessionEvent[], markFrom: Earlier | null) => {
      // The rule's position, read from the mark as it was BEFORE this open, and only when there
      // is something on both sides of it: a session opened for the first time (`seenSeq` 0) has
      // missed nothing, and one already caught up has nothing to divide.
      const row = get().sessions[id];
      const seen = sessionCounts(get(), id).seen;
      // A mark before the stretch read is out of reach: the rule would land on its first event.
      const seenSeq = row && seen > 0 && (markFrom === null || seen >= markFrom.from) ? seen : null;
      let { lastSeq, t } = get().transcripts[id] ?? { lastSeq: 0, t: emptyTranscript() };
      const { earlier } = read;
      if (earlier !== null && !get().transcripts[id]) {
        // What the log last said before the stretch read, about what outlives it — see `CARRIED_TYPES`.
        for (const e of read.carried) if (e.seq < earlier.from) t = reduceTranscript(t, e.event, false, e.seq);
        t = { ...t, earlier };
      }
      let marked = get().newSinceSeq[id] !== undefined;
      for (const e of [...read.events, ...streamed]) {
        if (e.seq < 0) { t = reduceTranscript(t, e.event); continue; }
        if (e.seq <= lastSeq) continue;
        // The FIRST event past the mark carries it. `reduceTranscript` refuses a second one, so
        // re-entering this loop on a later page cannot draw two rules.
        const mark = seenSeq !== null && !marked && e.seq > seenSeq;
        if (mark) marked = true;
        t = reduceTranscript(t, e.event, mark, e.seq);
        lastSeq = e.seq;
      }
      setTranscript(id, { lastSeq, t });
      if (marked && get().newSinceSeq[id] === undefined && seenSeq !== null) {
        set({ newSinceSeq: { ...get().newSinceSeq, [id]: seenSeq } });
      }
    };
    /** Read at least `want` events of the stretch before what the transcript holds, and put it in front. */
    const readEarlier = (id: string, want: number): Promise<void> => {
      const from = get().transcripts[id]?.t.earlier?.from;
      if (from === undefined) return Promise.resolve();
      const inFlight = loadingEarlier.get(id);
      if (inFlight) return inFlight;
      const load = (async () => {
        try {
          const read = await readBack((before, limit) => api.sessionEventsBefore(id, before, limit), from, want);
          // Closed, reopened from scratch or already extended while this read: what it read is not
          // the stretch in front of what is held now.
          const cur = get().transcripts[id];
          if (!cur || cur.t.earlier?.from !== from) return;
          let older = emptyTranscript();
          for (const e of read.events) older = reduceTranscript(older, e.event, false, e.seq);
          setTranscript(id, { ...cur, t: prependTranscript(older, cur.t, read.earlier ?? undefined) });
        } finally { loadingEarlier.delete(id); }
      })();
      loadingEarlier.set(id, load);
      return load;
    };
    /** The rest of an open's tail, read in front of what the first paint drew once that has painted:
     *  the next frame, then a task after it. A 1000-event page is megabytes the renderer parses while
     *  it lays out the end it just drew, and a read the server answers ahead of the open's other
     *  requests; `whenIdle` counts a window waiting on those requests as idle. A read further back
     *  made first — the reader scrolling up, an export — has read it already, so this one then reads
     *  nothing. */
    const fillTail = (id: string, want: number) => {
      const from = get().transcripts[id]?.t.earlier?.from;
      if (from === undefined) return;
      scheduleFrame(() => setTimeout(() => { if (get().transcripts[id]?.t.earlier?.from === from) get().run(() => readEarlier(id, want)); }, 0));
    };

    /**
     * Ephemeral `assistant_delta` text that has arrived but not yet been written to the store, per
     * session. Deltas are the only ephemeral event type, so this holds strings rather than events.
     *
     * Applying a delta the moment it lands is what a naive stream does, and it is the app's single
     * largest power cost: each one re-runs the transcript reducer, re-renders the pane, re-parses
     * the whole accumulated message through marked + highlight.js + DOMPurify, rebuilds that
     * message's DOM, and makes the transcript's follow-the-bottom effect read `scrollHeight` — a
     * forced synchronous reflow — before the next delta arrives a few milliseconds later. Streaming
     * one 2.5KB answer that way costs ~36x what rendering the finished answer once costs, per
     * session, and three agents streaming at once is most of a core.
     *
     * So deltas accumulate here and land in ONE store write per animation frame. The frame is the
     * honest cadence: it is the fastest rate the reader can be shown anything, and no faster.
     *
     * The bigger win is what a frame callback does NOT do. Chromium stops servicing rAF for a window
     * that is minimised, on another Space, or fully covered, so an agent streaming while the user is
     * in another app costs nothing here at all — the text piles up as a string and is reduced in a
     * single pass when the window comes back. Dropping the work is safe because deltas are cosmetic:
     * `assistant_delta` is not persisted, and the `assistant_text` that follows carries the whole
     * message and replaces the streaming block outright.
     *
     * Held as the runs the reducer would have built anyway — consecutive deltas for one message
     * concatenated, a new message starting a new run — so a flush replays exactly the block sequence
     * an unbuffered stream produced, and the buffer costs the message's own text rather than one
     * object per token.
     */
    const pendingDeltas = new Map<string, { messageId: string; delta: string; at?: number; ts: number }[]>();
    let deltaFrame = 0;
    const queueDelta = (sessionId: string, messageId: string, delta: string, at: number | undefined, ts: number) => {
      let runs = pendingDeltas.get(sessionId);
      if (!runs) pendingDeltas.set(sessionId, (runs = []));
      const open = runs.at(-1);
      if (open && open.messageId === messageId) open.delta += delta;
      else runs.push({ messageId, delta, at, ts });
      if (!deltaFrame) deltaFrame = scheduleFrame(() => { deltaFrame = 0; get().flushSessionDeltas(); });
    };
    /* The read mark of a session being watched, told to the server once per READ_MARK_MS rather than
       once per event: the window's own rows moved with the event, and only the newest mark counts.
       `now` skips the wait, for the events that have the server announce the team: every window re-reads
       it straight away, and a mark still waiting shows the chat on screen as unread until it lands. */
    const pendingReads = new Map<string, { seq: number; timer: ReturnType<typeof setTimeout> }>();
    /* Sessions the person marked unread while looking at them: nothing reads these until they leave or speak. */
    const heldUnread = new Set<string>();
    /* Marks this window sent and has not yet heard back: "read" once a read of ours went out after it, so
       the echo of the mark, arriving late, does not put the dot back on a session the person returned to. */
    const ownUnread = new Map<string, "sent" | "read">();
    const noteRead = (sessionId: string) => { if (ownUnread.has(sessionId)) ownUnread.set(sessionId, "read"); };
    const sendRead = (sessionId: string, seq: number) => { noteRead(sessionId); void get().run(() => api.markSessionSeen(sessionId, seq)); };
    const queueRead = (sessionId: string, seq: number, now: boolean) => {
      const waiting = pendingReads.get(sessionId);
      if (now) {
        if (waiting) { clearTimeout(waiting.timer); pendingReads.delete(sessionId); }
        sendRead(sessionId, seq);
      } else if (waiting) {
        waiting.seq = seq;
      } else {
        const timer = setTimeout(() => { sendRead(sessionId, pendingReads.get(sessionId)!.seq); pendingReads.delete(sessionId); }, READ_MARK_MS);
        pendingReads.set(sessionId, { seq, timer });
      }
    };
    /** Drain one session's pending deltas into a transcript, without touching the store. The caller
     *  owns the write, so a persisted event can fold its own deltas into the same `set`. */
    const drainInto = (sessionId: string, t: Transcript): Transcript => {
      const runs = pendingDeltas.get(sessionId);
      if (!runs) return t;
      pendingDeltas.delete(sessionId);
      for (const r of runs) t = reduceTranscript(t, sessionEvent("assistant_delta", { messageId: r.messageId, delta: r.delta, at: r.at }, r.ts));
      return t;
    };
    /**
     * Append to a session's chip row, refusing anything over the cap and skipping anything already there.
     *
     * The cap is enforced HERE rather than left to the Claude adapter's throw, and it is enforced for
     * every agent kind — see MAX_ATTACHMENT_BYTES. The refusal rides the app's one error channel so it
     * says which file and which ceiling, instead of the file simply not appearing.
     */
    const addAttachments = (sessionId: string, picked: readonly PickedAttachment[]) => {
      const current = get().pendingAttachments[sessionId] ?? [];
      const seen = new Set(current.map((a) => a.path));
      const next = [...current];
      const refused: string[] = [];
      for (const a of picked) {
        if (seen.has(a.path)) continue; // the same file dropped twice is one attachment
        if (a.size > MAX_ATTACHMENT_BYTES) { refused.push(`${a.name} (${formatAttachmentSize(a.size)})`); continue; }
        seen.add(a.path);
        next.push(a);
      }
      set({ pendingAttachments: { ...get().pendingAttachments, [sessionId]: next } });
      if (refused.length > 0) get().toast({ tone: "warning", text: `Too large to attach — the limit is ${formatAttachmentSize(MAX_ATTACHMENT_BYTES)}: ${refused.join(", ")}` });
    };
    /**
     * Put a history entry's IN-PANE view back — the half of a stop that no layout write can restore.
     *
     * Each kind owns the meaning of its own `view` string, and each one is written back to the very
     * state the pane already reads, so a step Back is indistinguishable from having clicked there:
     * the space/profile pages' tab. A kind with no in-pane
     * view (a session, a terminal) has nothing to restore and falls through — its `view` is always
     * null. Junk can't reach here: every view string is one this app minted via `navigateInPane`.
     */
    const applyNavView = (entry: NavEntry) => {
      const item = get().items.find((i) => i.id === entry.itemId);
      if (!item) return;
      if (item.kind === "space-page") {
        // The space page's refId IS its space id — the key `spacePageTab` is already stored under.
        get().setSpacePageTab(item.refId, (entry.view ?? "general") as SpacePageTab);
        return;
      }
      if (item.kind === "profile-page") {
        // The profile is derived live from the vantage space, exactly as the page itself derives it.
        const profileId = get().spaces.find((sp) => sp.id === item.spaceId)?.profileId;
        if (profileId) get().setProfilePageTab(profileId, (entry.view ?? "general") as ProfilePageTab);
      }
    };
    /** Whether this session is the pane with the keyboard, in a window someone is looking at. The one
     *  thing the renderer knows about attention. The window counts: a turn that finishes in the
     *  focused pane of a window behind another app, or behind Realm's other window, was seen by
     *  nobody, and it keeps its dot until the window comes back (SessionPane reads it then). */
    const isFocusedSession = (sessionId: string): boolean => {
      if (!get().windowActive) return false;
      const focused = get().items.find((i) => i.id === itemIdOfLeaf(get().layout, get().focusedLeafId));
      return focused?.kind === "session" && focused.refId === sessionId;
    };
    /** Focus keeps its leaf while the layout still has it; otherwise it resets to the first main pane. */
    const focusIn = (layout: Layout) => {
      const f = get().focusedLeafId;
      return f && hasLeafIn(layout, f) ? f : firstPaneLeaf(layout).id;
    };
    /**
     * The delegated children this window saw start (`applyAgentOpened`), keyed by session id, with the
     * child's "Finished a turn" row once the feed delivers it.
     *
     * A child no longer gets a pane, so its finish is nobody's moment to come back for: its report is
     * already in the lead's transcript. A clean finish reads the row (`applyAgentSettled`), so a
     * fan-out of ten does not leave ten. Every other ending — a failure, a stop, a timeout — keeps
     * its row for the person who has to look. A child the user has written to is theirs, and keeps
     * its rows like any session (`sendMessage` drops the entry). In memory: a reload forgets, and a
     * row nobody is tracking simply stays, which is the safe direction.
     */
    const delegatedChildren = new Map<string, { doneRow?: string }>();
    /** A page's new tab, by its item, and the tab it was opened from — which comes back on screen when
     *  the new one closes in front (`closeFromLayout`). `showing` is the tab its strip showed at the
     *  last write; the link goes once its strip shows any other tab, since then the person has moved on. */
    const openers = new Map<string, { opener: string; showing: string | null }>();
    const forgetOpenersPast = (layout: Layout) => {
      for (const [tab, link] of openers) {
        const showing = findLeafOfItem(layout, tab)?.itemId ?? null;
        if (showing === tab || (showing !== null && showing === link.showing)) link.showing = showing;
        else openers.delete(tab);
      }
    };
    /**
     * The ONE way the view is written. It is brought to its one shape here (`normalizeView`: the main
     * panes, the one panel beside them, each tab in its session's run and leaving with its session),
     * and `layout` is re-mirrored in the same set, so the two can never be observed disagreeing.
     *
     * Also THE recording site for per-pane history: every structural change — open, split, drop,
     * close — ends here, so reconciling once covers all of them (see reconcileNav). `extra` still
     * wins, which is what lets `stepPaneNav` seat its own cursor: the reconcile that runs first then
     * sees the stepped entry already current and records nothing.
     */
    const writeView = (view: WindowView, extra: Partial<AppState> = {}): Partial<AppState> => {
      // A peek lives exactly as long as its tab does, and is checked HERE because this is where every
      // close, prune and rebuild of a layout lands: closed, pruned or rebuilt out, it is over.
      const was = get().peek;
      const next = "peek" in extra ? extra.peek ?? null : was;
      const keep = "focusedLeafId" in extra ? extra.focusedLeafId ?? null : get().focusedLeafId;
      const shaped = normalizeView(view, { keep, transient: next ? new Set([next.item.id]) : undefined });
      const held = new Set(allItems(shaped.layout));
      const peek = next && held.has(next.item.id) ? next : null;
      // A peek that has left takes its stops in the back/forward trails with it: it was never this
      // view's, and Back would put it there for good — another profile's session included.
      const history = was && !held.has(was.item.id) ? forgetNavItem(get().paneHistory, was.item.id) : get().paneHistory;
      // Focus keeps its leaf while the view still has it — and only then: a leaf that went with this
      // write hands it on, to the pane of the session whose tab it was in (the panel closing), or to
      // the pane beside the one that left the split — else to the first pane.
      const focusedLeafId = keep && findLeaf(shaped.layout, keep) ? keep : landing(get().layout, keep, shaped.layout);
      forgetOpenersPast(shaped.layout);
      return { view: shaped, layout: shaped.layout, paneHistory: reconcileNav(history, shaped.layout), ...extra, focusedLeafId, peek };
    };
    /** Where the keyboard lands when the leaf it was in went with a write: the pane of the session whose
     *  tab it was in, or the pane beside the one that left — whichever is still there — else the first. */
    const landing = (before: Layout | null, gone: string | null, after: Layout): string => {
      const near = before && gone ? [columnOf(before, gone), besidePane(before, gone)] : [];
      for (const leaf of near) if (leaf && findLeaf(after, leaf.id)) return leaf.id;
      return firstPaneLeaf(after).id;
    };
    /** The view as it stands, or an empty one before boot has restored any. Its layout is read from
     *  the `layout` mirror, which is the same tree — and the one a test sets directly. */
    const viewNow = (): WindowView => {
      const v = get().view;
      return { layout: get().layout ?? v?.layout ?? emptyLayout(), zoomedLeafId: v?.zoomedLeafId ?? null, sidePanes: v?.sidePanes ?? {},
        ...(v?.panelShare !== undefined ? { panelShare: v.panelShare } : {}), ...(v?.pinnedTabs ? { pinnedTabs: v.pinnedTabs } : {}) };
    };
    /** A new layout for the view, everything else about it kept. */
    const writeLayout = (layout: Layout, extra: Partial<AppState> = {}): Partial<AppState> => writeView({ ...viewNow(), layout }, extra);
    /**
     * Drop a pane focus that is standing in front of the pane we are about to send the user to.
     *
     * A focused pane renders ALONE (PaneHost), so activating an item in any other leaf would move the
     * keyboard somewhere invisible: the click lands, the keyboard moves, and the screen does not change.
     * Returns `view` untouched whenever the focus is already right (or absent). `null` means "we do not
     * know which leaf yet", which is not a reason to disturb anything.
     */
    const revealing = (view: WindowView, leafId: string | null): WindowView => {
      if (!leafId) return view;
      const z = view.zoomedLeafId;
      return z === null || z === leafId ? view : { ...view, zoomedLeafId: null };
    };
    /** The session item a side pane opened for `sessionId` belongs to: its own item when it is a main
     *  pane on screen, else the nearest one up its delegation chain that is. A session that is itself
     *  a tab (a previewed sub-agent) is passed over for its parent, and used only when none is found —
     *  `openInSidePane` then puts the item in that same strip. */
    const sideOwnerOf = async (sessionId: string): Promise<string | null> => {
      let id: string | null = sessionId;
      let asTab: string | null = null;
      for (let hops = 0; id && hops < 8; hops++) {
        const sid: string = id;
        const item = get().items.find((i) => i.kind === "session" && i.refId === sid);
        const leaf = item ? findLeafOfItem(get().layout ?? emptyLayout(), item.id) : null;
        if (item && leaf) {
          if (!leaf.tabs) return item.id;
          asTab ??= item.id;
        }
        const session: Session | null = get().sessions[sid] ?? await api.getSession(sid).catch(() => null);
        id = session?.dispatchedBy?.sessionId ?? null;
      }
      return asTab;
    };
    /**
     * The session item whose side pane should keep `sessionId`'s open while none of its chain is on
     * screen: the session the user opens to see that work — the top of its delegation chain, since a
     * sub-agent is not a row of its own (Plan 26). Null when no session of the chain has an item.
     */
    const keeperOf = async (sessionId: string): Promise<string | null> => {
      let id: string | null = sessionId;
      let keeper: string | null = null;
      for (let hops = 0; id && hops < 8; hops++) {
        const sid: string = id;
        const item = get().items.find((i) => i.kind === "session" && i.refId === sid);
        if (item) keeper = item.id;
        const session: Session | null = get().sessions[sid] ?? await api.getSession(sid).catch(() => null);
        id = session?.dispatchedBy?.sessionId ?? null;
      }
      return keeper;
    };
    /**
     * Ask git, now, whether a space's own checkout is a repository — and keep the answer where the
     * prompter and the sidebar read it (`spaceIsPlainFolder`). Every action that would make a worktree
     * asks this first instead of letting the server refuse, because a plain folder simply HAS no
     * worktrees: that is a fact about the space, not a failure to report. (An empty repository reads
     * the same way — git has no HEAD to branch a worktree from until its first commit.)
     */
    const checkoutIsRepo = async (spaceId: string): Promise<boolean> => {
      const path = spaceCheckoutPath(get(), spaceId);
      if (!path) return false;
      await get().refreshGitInfo(path);
      return get().gitInfo[path] != null;
    };
    /** `workspace.diff` into `diffs`, without the `gitInfo` refresh `refreshDiff` adds — for a caller
     *  already asking for that itself. Only the newest of overlapping reads lands: an older answer
     *  arriving last would put a staged file back under Unstaged. */
    const readDiff = async (cwd: string) => {
      const seq = (diffFetchSeq.get(cwd) ?? 0) + 1;
      diffFetchSeq.set(cwd, seq);
      set({ diffLoading: { ...get().diffLoading, [cwd]: true } });
      try {
        const summary = await api.diff(cwd);
        if (seq !== diffFetchSeq.get(cwd)) return;
        // Patches for files that are no longer in the list are dropped here rather than left to
        // rot: a stale patch under a collapsed row is what makes a diff pane lie after a commit.
        const live = new Set((summary?.files ?? []).map((f) => f.path));
        const patches = Object.fromEntries(Object.entries(get().patches).filter(([key, p]) => !key.startsWith(`${cwd}\u0000`) || live.has(p.path)));
        set({ diffs: { ...get().diffs, [cwd]: summary }, patches });
      } finally {
        if (seq === diffFetchSeq.get(cwd)) {
          const { [cwd]: _done, ...rest } = get().diffLoading;
          set({ diffLoading: rest });
        }
      }
    };
    /** The changed-file list rides along with the summary: the prompter's "what changed" pill is drawn
     *  from it, so it has to move whenever the branch and counts do. */
    const dropPendingMove = (sessionId: string) => {
      if (!get().pendingMoves[sessionId]) return;
      const { [sessionId]: _gone, ...pendingMoves } = get().pendingMoves;
      set({ pendingMoves });
    };
    /** The session ran somewhere else from here: its row names the new checkout, its git chips must
     *  describe that tree, and a terminal the server closed loses its xterm handle here too. */
    const settleMove = async (sessionId: string) => {
      const row = await api.getSession(sessionId);
      if (!get().sessions[row.id]) return;
      mergeSession(row);
      refreshGitFor(sessionId);
      const termId = get().sessionTerminals[sessionId];
      if (termId && row.terminalItemId === null) {
        api.disposeTerminal(termId);
        const { [sessionId]: _tid, ...sessionTerminals } = get().sessionTerminals;
        set({ sessionTerminals });
      }
    };
    const refreshGitFor = (sessionId: string) => {
      const cwd = get().sessions[sessionId]?.cwd;
      if (cwd) get().run(() => Promise.all([get().refreshGitInfo(cwd), readDiff(cwd)]));
    };
    /** App icons asked of main and not yet answered, so a list re-rendering while they are on their
     *  way does not ask for them again. */
    const iconsInFlight = new Set<string>();
    /** The skill ids a session's draft may mention RIGHT NOW: enabled + valid in its space, and only
     *  for an agent Realm can inject skills into — save `mac`, below. Otherwise empty for a Cursor (or
     *  fake) session, which is what keeps skill mentions from being offered, or recognised, there (W4). */
    const mentionableIds = (sessionId: string): string[] => {
      const s = get().sessions[sessionId];
      if (!s) return [];
      const library = get().spaceSkills[s.spaceId] ?? [];
      const ids = AGENT_SKILL_SUPPORT[s.agentKind] !== "injected" ? [] : library.filter((k) => k.enabled && k.valid).map((k) => k.id);
      // @Mac is the one skill every agent can be handed — by its instructions, where it cannot be
      // invoked — so it is mentionable wherever the space's library holds it, on or off.
      if (!ids.includes(MAC_SKILL_ID) && library.some((k) => k.id === MAC_SKILL_ID && k.valid)) ids.push(MAC_SKILL_ID);
      return ids;
    };
    /**
     * Focus the pane holding this item full-screen.
     *
     * Skipped when the item is the ONLY pane: a view with one leaf looks identical focused and not,
     * so the focus would buy nothing and cost an "Unfocus" control offering to return the user to the
     * arrangement they are already looking at. A no-op too when it is already focused (`focusPaneFull`
     * returns without a write).
     */
    const zoomItemPane = async (itemId: string) => {
      const layout = get().layout ?? emptyLayout();
      // A root that is a leaf IS the only leaf — a split always holds at least two.
      if (layout.type === "leaf") return;
      const leaf = findLeafOfItem(layout, itemId);
      if (leaf) await get().focusPaneFull(leaf.id);
    };
    /** One space's slice of `items` replaced, keeping the profile's spaces in their own order. */
    const withSpaceItems = (sid: string, fresh: Item[]): Item[] => {
      const ids = profileSpaceIds();
      const order = ids.includes(sid) ? ids : [...ids, sid];
      return order.flatMap((id) => (id === sid ? fresh : get().items.filter((i) => i.spaceId === id)));
    };
    /** Per space, the newest load of its items — what a load another overtook waits for (below). */
    const latestItemsLoad = new Map<string, Promise<boolean>>();
    /** Fetch one space's items into `items` — unless a newer fetch of that space started since, or the
     *  window has left that space's profile. Answers whether this fetch's list is the one applied. */
    const loadSpaceItems = (sid: string): Promise<boolean> => {
      const seq = nextItemsSeq(sid);
      const epoch = profileEpoch;
      const load = (async () => {
        const fresh = await api.listItems(sid);
        if (epoch !== profileEpoch || !inProfile(sid)) return false;
        /* Overtaken by a newer fetch of this space: its answer is dropped, and this waits for the newer
           one to land and answers with that. Returning at once would hand the caller the list from
           before — and the prune that follows a refresh would take off the screen whatever was opened
           ahead of its row, the next fetch's to bring (an agent's browsers, opened in a row, kept only
           the last). */
        if (seq !== itemsFetchSeq.get(sid)) return (await latestItemsLoad.get(sid)?.catch(() => false)) ?? false;
        set({ items: withSpaceItems(sid, fresh) });
        return true;
      })();
      latestItemsLoad.set(sid, load);
      return load;
    };
    /** The documents pane's asks are numbered so the same ask made twice (⌘P, ⌘P) is two. */
    let documentsAskSeq = 0;
    /**
     * What a new-tab page opened takes the blank tab's place: into the leaf holding it — a tab of the
     * same strip, where the new tab stood, or the pane itself — and the blank tab goes, since a
     * browser that never had a page is nothing anyone needs back.
     *
     * Something already open somewhere (one documents pane per checkout) is gone TO instead: the
     * user's own arrangement is not rearranged to fill a new tab.
     */
    const replaceNewTab = async (sid: string, blankId: string, itemId: string) => {
      await loadSpaceItems(sid);
      if (!inProfile(sid)) return;
      const layout = get().layout ?? emptyLayout();
      const leaf = findLeafOfItem(layout, blankId);
      if (findLeafOfItem(layout, itemId) || !leaf) await get().openItem(itemId);
      else await get().openItem(itemId, leaf.id);
      if (itemId !== blankId) await get().deleteItem(blankId);
    };

    /**
     * Take the page off the workspace.
     *
     * A page — Library, Connections, Notifications, Scheduled tasks, Settings, a space's Overview —
     * covers the pane host. So a click on a sidebar row while one is up moved the focus and the
     * layout underneath and changed nothing the user could see: the row read as a click that missed,
     * and the keyboard ended up in a pane behind an opaque cover.
     *
     * The rule is focus, not who asked: every path that MOVES FOCUS into a pane reveals the pane it
     * just focused. `openItemBesideQuiet` — the agent's quiet opens, a document written beside you —
     * deliberately does not move focus, and does not call this: a pane appearing off to the side is
     * not a reason to close what someone is reading.
     */
    const revealPanes = () => { if (get().pageOverlay) set({ pageOverlay: null }); };
    /** The session item `leafId` works for: the session it shows, or — the panel — the session whose
     *  tab is showing in it. Null for anything else. */
    const sessionAt = (leafId: string): string | null => {
      const leaf = get().layout ? findLeaf(get().layout!, leafId) : null;
      const id = leaf?.tabs ? (leaf.itemId ? tabOwner(leaf, leaf.itemId) : undefined) : leaf?.itemId;
      return id && get().items.some((i) => i.id === id && i.kind === "session") ? id : null;
    };
    /** The session the keyboard is working for (`sessionAt` the focus). */
    const servedSession = (): string | null => (get().focusedLeafId ? sessionAt(get().focusedLeafId!) : null);
    /** An open beside `fromLeafId`'s pane: a new pane to its right while there is room for one, else in
     *  the place of the pane beside it — the pane asked from is the one being looked at, and stays. */
    const besideLayout = (l: Layout, fromLeafId: string | null, itemId: string): Layout => {
      if (!get().splitRefusal("row", fromLeafId)) return openBesideInView(l, fromLeafId, itemId);
      const other = besidePane(l, fromLeafId);
      return other ? showInView(l, other.id, itemId) : showInView(l, fromLeafId, itemId);
    };
    /** The main pane at the top right of the split — the one a session dropped on the panel goes beside. */
    const topRightPane = (l: Layout): string | null => {
      const walk = (n: Layout): LayoutLeaf | null => {
        if (n.type === "leaf") return n.tabs ? null : n;
        for (const c of n.dir === "row" ? [...n.children].reverse() : n.children) { const f = walk(c); if (f) return f; }
        return null;
      };
      return walk(l)?.id ?? null;
    };
    /** `itemId` as a tab of the side panel, in the run of `owner` (a session's item id) — the panel
     *  there is, or a new one at the right. `openInSidePane`'s body once it has found its session; also
     *  what the diff uses when the pane in focus is not a session (`openDiff`).
     *
     *  A person's open (`focus`) shows the tab and moves the keyboard to it. An agent's never takes the
     *  keyboard, and takes the panel only from its own session: its tab comes to the front when the
     *  panel is showing that session's tabs (or nothing), or that session is the one the keyboard is
     *  working for — and otherwise waits in the strip, so two agents opening pages side by side do not
     *  pull the panel back and forth under the person reading it. */
    const openInSidePaneOf = async (owner: string, itemId: string, opts: { focus?: boolean; show?: boolean; front?: boolean } = {}): Promise<boolean> => {
      const view = viewNow();
      const panel = findPanel(view.layout);
      const showingOwner = panel?.itemId ? tabOwner(panel, panel.itemId) : undefined;
      const front = opts.front ?? (!!opts.focus || !!opts.show || !panel || showingOwner === owner || servedSession() === owner);
      const layout = layoutOpenInSidePane(view.layout, owner, itemId, { front });
      if (!layout) return false;
      const leaf = findLeafOfItem(layout, itemId)!;
      if (opts.focus) {
        revealPanes();
        revealSidePanes();
        set(writeView(revealing({ ...view, layout }, leaf.id), { focusedLeafId: leaf.id }));
        showPanelIfAside();
      } else {
        if (opts.show) { revealPanes(); revealSidePanes(); }
        set(writeView({ ...view, layout }));
        if (opts.show && panelPlace(get()).kind === "aside") { set({ focusedLeafId: leaf.id }); showPanelIfAside(); }
      }
      await persist();
      return true;
    };
    /** `newTab`'s browser, and a link's: a tab in the side pane of the session the ask is about, on
     *  `url` (blank without one). Answers the browser's item, or null when it never reached the screen.
     *  `background` puts it behind the tab showing and leaves the keyboard where it is; `quiet` leaves
     *  the keyboard too, and shows the tab by the rule an agent's pages follow. `onCreated` hears the
     *  browser's id before the tab is placed, which is before its pane can mount. */
    const openBrowserTab = async (leafId: string | null, url?: string, opts: { background?: boolean; quiet?: boolean; incognito?: boolean; onCreated?: (browserId: string) => void } = {}): Promise<string | null> => {
      // For the session the ask came from — read before the awaits, since the click or the key was
      // about the panes as they stood when it landed: the session pane `leafId` (else the focus) is
      // in, or in the panel the session whose tab is showing, else the first session on screen.
      const owner = leafId ? sessionAt(leafId) ?? get().peekOwner() : get().peekOwner();
      const ownerItem = owner ? get().items.find((i) => i.id === owner) : undefined;
      const sid = ownerItem?.spaceId ?? get().activeSpaceId; if (!sid) return null;
      const { browserId, itemId } = await api.createBrowser(sid, url, opts.incognito ? { incognito: true } : undefined);
      if (opts.incognito) openedIncognito(browserId, url ?? "");
      opts.onCreated?.(browserId);
      await loadSpaceItems(sid);
      if (!inProfile(sid)) return null;
      // A tab of that session's run — and with no session on screen, an ordinary browser beside the
      // focused pane.
      if (opts.background || opts.quiet) {
        const place = opts.background ? { front: false } : {};
        if (!(ownerItem && await openInSidePaneOf(ownerItem.id, itemId, place))) await get().openItemBesideQuiet(itemId);
      } else if (!(ownerItem && await openInSidePaneOf(ownerItem.id, itemId, { focus: true }))) await get().openItemBeside(itemId);
      return itemId;
    };
    /** Bring the side panel back if it was put away: a person just asked to look at something in it
     *  (a tool asked for by its key, a tab, a row whose item is a tab), and a keyboard parked in a pane
     *  nobody can see is a click that missed. */
    const revealSidePanes = () => {
      if (!get().sidePanesHidden) return;
      set({ sidePanesHidden: false });
      void api.setSetting(SETTING_SIDE_PANES_HIDDEN, false).catch(() => {});
    };
    /** …and where there is no room for it beside the panes, show it in their place: the panel fills the
     *  host as a full view (⌥⌘B's), from which ⌘⇧F or the toggle goes back. Run after the write that
     *  put the tab in it, so the leaf it zooms is the one on screen. */
    const showPanelIfAside = () => {
      if (panelPlace(get()).kind !== "aside") return;
      const panel = findPanel(get().layout ?? emptyLayout());
      if (panel) set(writeView({ ...viewNow(), zoomedLeafId: panel.id }));
    };

    /** When a session item's conversation last moved (`sessionActivityAt`), else when it was made. */
    const lastMovedAt = (item: Item): number =>
      get().sessionActivityAt[item.refId] ?? get().sessions[item.refId]?.activityAt ?? item.createdAt;

    /** Adopt a freshly created item: refresh items, then open it into targetLeafId ?? the focused leaf.
     *  (A concurrent items.changed refresh can't have opened it — reconcile is prune-only.) Takes an
     *  itemsFetchSeq slot so any older in-flight refreshItems response is dropped instead of pruning
     *  the item this fetch is about to open. */
    const adoptItem = async (sid: string, itemId: string, targetLeafId: string | null, beside: Beside = false, edge?: DropEdge) => {
      // Superseded by a newer fetch of the space? That one started after this item existed, so its
      // list has it too — the open below goes ahead either way.
      await loadSpaceItems(sid);
      if (!inProfile(sid)) return;
      if (edge && targetLeafId) { await get().openItemAt(itemId, targetLeafId, edge); return; }
      // Opened for a session — its side pane's "+", a key, the palette: a tab of that session's side
      // pane, with the keyboard, since a person asked to look at it.
      if (typeof beside === "object" && targetLeafId === null && await get().openInSidePane(beside.sessionId, itemId, { focus: true })) return;
      if (beside !== false && targetLeafId === null) { await get().openItemBeside(itemId); return; }
      await get().openItem(itemId, targetLeafId);
    };

    /** The terminal each session's Terminal (⌘J, the side pane's "+") made, by session id — what a press goes back to
     *  after its tab was put away with ⌘W, rather than starting a second shell. In memory only: after
     *  a relaunch the tab in the session's side pane says the same thing, and `terminalTabOf` reads it. */
    const terminalTabs = new Map<string, string>();
    /** Presses in flight, joined rather than repeated, so a double click cannot start two shells. */
    const showingTerminal = new Map<string, Promise<string | null>>();
    /** Pull request tabs on their way, by request, so a double click makes one. */
    const openingPr = new Map<string, Promise<void>>();
    /** The session's terminal, when it has one: a terminal among its side pane's tabs, the one showing
     *  first — whether its button made it, the new-tab page did, or it came back with the layout after
     *  a relaunch — else the one its button made, wherever that is now, while the item still exists. */
    const terminalTabOf = (sessionId: string): Item | null => {
      const items = get().items;
      const owner = items.find((i) => i.kind === "session" && i.refId === sessionId);
      const layout = get().layout ?? emptyLayout();
      const mine = owner ? sideTabsOf(layout, owner.id) : [];
      const showing = findPanel(layout)?.itemId ?? null;
      const tabs = showing && mine.includes(showing) ? [showing, ...mine] : mine;
      return tabs.map((id) => items.find((i) => i.id === id)).find((i) => i?.kind === "terminal")
        ?? items.find((i) => i.id === terminalTabs.get(sessionId)) ?? null;
    };
    /**
     * The session's terminal on screen, as a tab of its side pane with the keyboard, answering its
     * terminal id. One it has is gone to — left where it is if the user made it a pane of their own —
     * and only a session with none gets a new shell, started in its checkout the way the new-tab
     * page's Terminal starts one, in the session's own space.
     */
    const showTerminalTab = (sessionId: string): Promise<string | null> => {
      const pending = showingTerminal.get(sessionId);
      if (pending) return pending;
      const p = (async () => {
        const sid = get().sessions[sessionId]?.spaceId ?? get().activeSpaceId; if (!sid) return null;
        const tab = terminalTabOf(sessionId);
        if (tab) {
          if (findLeafOfItem(get().layout ?? emptyLayout(), tab.id)) await get().openItem(tab.id);
          else if (!(await get().openInSidePane(sessionId, tab.id, { focus: true }))) await get().openItemBeside(tab.id);
          return tab.refId;
        }
        const { terminalId, itemId } = await api.createTerminal(sid, get().sessions[sessionId]?.cwd);
        terminalTabs.set(sessionId, itemId);
        await adoptItem(sid, itemId, null, { sessionId });
        return terminalId;
      })().finally(() => { showingTerminal.delete(sessionId); });
      showingTerminal.set(sessionId, p);
      return p;
    };

    /* ── One profile's work, read a space at a time ───────────────────────────────────────────────
       A space of the window's profile is held once it has been read: its items, sessions, checkouts
       and projects. Boot reads the space the window lands in, and the spaces of any pane it puts back;
       another space is read the first time the window goes to it, and held from then on. Only a
       profile switch lets go. */

    /** Each space's first read, by space id, so two asks for one space read it once. */
    let holding = new Map<string, Promise<void>>();
    const heldSpaceIds = (): string[] => profileSpaceIds().filter((sid) => get().heldSpaces.includes(sid));
    const everySpaceHeld = () => heldSpaceIds().length === profileSpaceIds().length;
    /** Read `sid` once, if it is a space of this profile the window does not hold yet. */
    const holdSpace = (sid: string): Promise<void> => {
      if (!inProfile(sid)) return Promise.resolve();
      const ahead = holding.get(sid);
      if (ahead) return ahead;
      const epoch = profileEpoch;
      const read = (async () => {
        await Promise.all([get().refreshItems(sid), get().refreshSessions(sid), get().refreshEnvironments(sid), get().refreshProjects(sid)]);
        if (epoch !== profileEpoch || !inProfile(sid) || get().heldSpaces.includes(sid)) return;
        set({ heldSpaces: [...get().heldSpaces, sid] });
      })();
      holding.set(sid, read);
      // A read that failed is asked again next time, rather than leaving the space never read.
      read.catch(() => { if (holding.get(sid) === read) holding.delete(sid); });
      return read;
    };
    const holdEverySpace = () => Promise.all(profileSpaceIds().map(holdSpace));
    /** The read of the space `itemId` is in, owed before it goes on screen, or null when there is
     *  none to wait for, so the open goes on in the same tick, as a switch must. One the window
     *  cannot place is in a space it has not read, or nowhere, so every space not read yet is read. */
    const holdSpaceOfItem = (itemId: string): Promise<unknown> | null => {
      const at = get().items.find((i) => i.id === itemId)?.spaceId ?? get().allItems.find((i) => i.id === itemId)?.spaceId;
      if (at) return inProfile(at) && !get().heldSpaces.includes(at) ? holdSpace(at) : null;
      return everySpaceHeld() ? null : holdEverySpace();
    };

    /** What may be on screen: every live item of the profile, and a peek from another profile. */
    const liveIds = (): Set<string> => {
      const live = new Set(get().items.filter((i) => !i.archived).map((i) => i.id));
      const peek = get().peek;
      if (peek && !inProfile(peek.item.spaceId)) live.add(peek.item.id);
      return live;
    };
    /** What may be remembered: every item of the profile, archived ones too — a session put away
     *  keeps its side pane for when it comes back. */
    const existIds = (): Set<string> => {
      const all = new Set(get().items.map((i) => i.id));
      for (const id of liveIds()) all.add(id);
      return all;
    };
    /** A remembered side pane belongs to a session that may be in a space not read yet. Until every
     *  space is read, one whose session the window has no row for is not the window's to forget: it
     *  is kept as it was, and judged once its space is read. */
    const unjudged = (view: WindowView): string[] => {
      if (everySpaceHeld()) return [];
      const known = new Set(get().items.map((i) => i.id));
      return Object.entries(view.sidePanes).filter(([owner]) => !known.has(owner)).flatMap(([owner, sp]) => [owner, ...sp.tabs]);
    };
    const pruneSets = (view: WindowView) => {
      const keep = unjudged(view);
      return { live: new Set([...liveIds(), ...keep]), exist: new Set([...existIds(), ...keep]) };
    };
    /** Take off the screen — and out of every remembered side pane — what no longer exists. */
    const pruneOnScreen = () => {
      const view = get().view;
      if (!view || !layoutHydrated) return;
      const peek = get().peek;
      const live = liveIds();
      const sets = pruneSets(view);
      const next = pruneView(view, sets.live, sets.exist, { keep: get().focusedLeafId, transient: peek ? new Set([peek.item.id]) : undefined });
      if (next !== view) set(writeView(next));
      const kept = get().offscreenBrowsers.filter((id) => live.has(id));
      if (kept.length !== get().offscreenBrowsers.length) set({ offscreenBrowsers: kept });
    };
    /** After `spaces` changed: load the spaces that joined the profile and drop the ones that left it,
     *  with whatever they had on screen. */
    const syncProfileSpaces = async (before: string[]) => {
      const now = profileSpaceIds();
      const gone = new Set(before.filter((id) => !now.includes(id)));
      const added = now.filter((id) => !before.includes(id));
      if (gone.size > 0) {
        // A page over the workspace about a space that has gone is about nothing.
        if (get().pageOverlay && gone.has(get().pageOverlay!.spaceId)) set({ pageOverlay: null });
        const held = new Set([get().quickChat?.sessionId, get().peek?.item.refId].filter(Boolean));
        for (const sid of gone) holding.delete(sid);
        set({
          heldSpaces: get().heldSpaces.filter((sid) => !gone.has(sid)),
          items: get().items.filter((i) => !gone.has(i.spaceId)),
          projects: get().projects.filter((pr) => !gone.has(pr.spaceId)),
          environments: Object.fromEntries(Object.entries(get().environments).filter(([, e]) => !gone.has(e.spaceId))),
          sessions: Object.fromEntries(Object.entries(get().sessions).filter(([id, se]) => !gone.has(se.spaceId) || held.has(id))),
        });
        pruneOnScreen();
      }
      if (added.length > 0) await Promise.all(added.map(holdSpace));
    };
    /**
     * A new space, opened on its first session — how first run ends and how the New space sheet's
     * Create does. Not on the space's Overview, which is where `selectSpace` takes a space with
     * nothing in it: someone who has just named a space came to work in it, not to read its
     * settings. A folder becomes the space's first project and the session opens IN it rather than
     * in the empty folder Realm allocates; the memory is written before the session exists, so its
     * first turn reads it. Then the keyboard, the way an open from a list hands it over, so the hand
     * that pressed Create can type.
     *
     * The sheet asks with `made` and `signal`. `made` is what a failed attempt already made — that
     * space, now wearing whatever was changed since, its memory and project — so a retry skips it.
     * An aborted `signal` (the sheet dismissed while this ran) starts nothing further and moves
     * nothing: whatever was already made stays made, and the window stays where the person went.
     */
    const openNewSpace = async (input: CreateSpaceInput & { folder: string | null; memory?: string; agentKind: AgentKind; model?: string | null; firstDraft?: string },
      made: NewSpaceProgress = {}, signal?: AbortSignal) => {
      const stopped = () => signal?.aborted === true;
      const before = profileSpaceIds();
      const row = { name: input.name, icon: input.icon, profileId: input.profileId, color: input.color };
      const again = made.spaceId !== undefined && get().spaces.some((x) => x.id === made.spaceId);
      const space = again ? await api.updateSpace({ id: made.spaceId!, ...row }) : await api.createSpace(row);
      made.spaceId = space.id;
      set({ spaces: again ? get().spaces.map((x) => (x.id === space.id ? space : x)) : [...get().spaces.filter((x) => x.id !== space.id), space] });
      if (get().activeProfileId === input.profileId) await syncProfileSpaces(before);
      else if (!stopped()) await get().selectProfile(input.profileId);
      if (stopped()) return;
      // A full replace, so a retry writes it only when it changed — cleared included.
      const doc = input.memory?.trim() ? input.memory : "";
      if (doc !== (made.memory ?? "")) { await get().saveMemoryDoc(space.id, doc); made.memory = doc; }
      if (stopped()) return;
      let projectId: string | null = null;
      if (input.folder && made.projectId && made.folder === input.folder) projectId = made.projectId;
      else if (input.folder) {
        const project = await api.createProject(space.id, folderName(input.folder), input.folder);
        made.projectId = projectId = project.id; made.folder = input.folder;
        await get().refreshProjects(space.id);
      }
      if (stopped()) return;
      // The sheet that asked closes once the session is made and before it is opened.
      await openFirstSession(space.id, projectId, input, { stopped, beforeOpen: () => { if (get().sheet?.kind === "new-space") get().closeSheet(); } });
    };
    /**
     * The space just made current, with nothing of it to bring back: its sessions in the sidebar, if
     * it has any, beside an empty pane that starts a session in it.
     *
     * The current space is DERIVED (`currentSpaceOf`): a page about a space, else the focused pane's
     * item, else the space last made current. So the pane in focus is emptied — as opening one of its
     * sessions would replace it — or the other space's session still in it takes the window back the
     * moment nothing covers it. Its own Space settings page is no landing: Back from it closed the page
     * and left the window in whichever space that session belonged to.
     */
    const showSpaceEmpty = async () => {
      const view = viewNow();
      const { layout, leafId } = emptyInView(view.layout, get().focusedLeafId);
      set(writeView(revealing({ ...view, layout }, leafId), { focusedLeafId: leafId, pageOverlay: null }));
      await persist();
    };
    /** A new space's first session, opened with the keyboard: where the New space sheet lands, and
     *  where an agent's `space_create` with `switchTo` lands too. */
    const openFirstSession = async (spaceId: string, projectId: string | null, pick: { agentKind: AgentKind; model?: string | null; firstDraft?: string },
      opts: { stopped?: () => boolean; beforeOpen?: () => void } = {}) => {
      const { session, itemId } = await api.createSession({ spaceId, agentKind: pick.agentKind, model: pick.model ?? null, projectId });
      rememberAgent(pick.agentKind);
      if (inProfile(spaceId)) mergeSession(session);
      if (opts.stopped?.()) return;
      opts.beforeOpen?.();
      if (pick.firstDraft !== undefined) {
        get().setDraft(session.id, pick.firstDraft);
        set({ onboardingSessionId: session.id });
      }
      await adoptItem(spaceId, itemId, null);
      await get().openSession(session.id);
      set({ keyboardFor: { sessionId: session.id, n: (get().keyboardFor?.n ?? 0) + 1 } });
    };
    /**
     * The window's view for the active profile, from what was saved — or, the first time a profile is
     * opened by a build without rooms, from the active split of the space it was last in, so the user
     * sees what they last saw. That migration is written straight back, so it happens once; the
     * spaces' own `groups_json` and `layout_json` are read for it and never written again.
     */
    const restoreView = async (lastSpaceId: string | null, saved: unknown) => {
      const pid = get().activeProfileId;
      if (!pid) return;
      const stored = parseStoredView(saved);
      let view: WindowView;
      let focusItem: string | null;
      let focusLeaf: string | null = null;
      if (stored) {
        view = { layout: stored.layout, zoomedLeafId: stored.zoomedLeafId, sidePanes: stored.sidePanes,
          ...(stored.panelShare !== undefined ? { panelShare: stored.panelShare } : {}),
          ...(stored.pinnedTabs ? { pinnedTabs: stored.pinnedTabs } : {}) };
        focusItem = stored.focusedItemId;
        focusLeaf = stored.focusedLeafId ?? null;
      } else {
        const mine = get().spaces.filter((sp) => sp.profileId === pid);
        const from = mine.find((sp) => sp.id === lastSpaceId)
          ?? mine.find((sp) => allItems(viewFromGroups(seedGroups(sp), null).layout).length > 0) ?? null;
        view = from ? viewFromGroups(seedGroups(from), from.activeItemId) : { layout: emptyLayout(), zoomedLeafId: null, sidePanes: {} };
        focusItem = from?.activeItemId ?? null;
      }
      // A Plan 27 view had a side pane per session; folded into the one panel, the strip the keyboard
      // was in keeps its tab showing.
      const sets = pruneSets(view);
      view = pruneView(view, sets.live, sets.exist, { keep: focusLeaf });
      const focus = (focusItem ? findLeafOfItem(view.layout, focusItem)?.id : undefined)
        ?? (focusLeaf && findLeaf(view.layout, focusLeaf) ? focusLeaf : undefined) ?? firstPaneLeaf(view.layout).id;
      set(writeView(view, { focusedLeafId: focus, peek: null }));
      layoutHydrated = true;
      if (!stored) await persist();
    };
    /**
     * Make `pid` the window's profile: the last one's work is dropped, the space it lands in is read,
     * and its own view comes back. `lastSpaceId` is where a new session goes until something has focus.
     */
    const enterProfile = async (pid: string, lastSpaceId: string | null) => {
      profileEpoch++;
      layoutHydrated = false;
      const last = lastSpaceId && get().spaces.some((sp) => sp.id === lastSpaceId && sp.profileId === pid) ? lastSpaceId : null;
      holding = new Map();
      set({
        activeProfileId: pid, heldSpaces: [], items: [], projects: [], environments: {}, sessions: keepQuickChatSession({}),
        view: null, layout: null, focusedLeafId: null, peek: null, viewer: null, voice: null, offscreenBrowsers: [],
        // Diffs and patches are keyed by checkout path, and every pane that could show one belongs to
        // the profile being left.
        diffs: {}, diffLoading: {}, patches: {},
        ...(last ? { lastSpaceByProfile: { ...get().lastSpaceByProfile, [pid]: last } } : {}),
      });
      const epoch = profileEpoch;
      const ids = profileSpaceIds();
      const landing = last ?? (ids.includes(get().lastSpaceByProfile[pid] ?? "") ? get().lastSpaceByProfile[pid]! : ids[0]);
      const [screens, saved] = await Promise.all([
        api.getSetting(screensSettingKey(pid, windowSpaceOf(pid))).catch(() => null),
        api.getSetting(windowViewKey(pid)).catch(() => null),
        landing ? holdSpace(landing) : undefined,
      ]);
      if (epoch !== profileEpoch) return;
      /* The spaces of the panes the view puts back are read before it is, or the prune would take a
         pane of a space not read yet off the screen. Its items name no space, so a pane the landing
         space does not have means reading every space. A view never stored is built from one of the
         spaces' own splits (a home upgraded from rooms), so any of those counts. */
      const view = parseStoredView(saved);
      const shown = view ? allItems(view.layout)
        : get().spaces.filter((sp) => sp.profileId === pid).flatMap((sp) => allItems(viewFromGroups(seedGroups(sp), null).layout));
      const known = new Set(get().items.map((i) => i.id));
      if (shown.some((id) => !known.has(id))) await holdEverySpace();
      if (epoch !== profileEpoch) return;
      const stored = parseSpaceScreens(screens);
      spaceScreens = { ...spaceScreens, ...stored };
      await restoreView(last, saved);
      if (epoch !== profileEpoch) return;
      // The view brings back the panes; a page left up over the space the window comes back in is
      // the rest of what was on screen. Read from what was stored: landing in the restored view has
      // already been recorded, without the page.
      const cur = currentSpaceOf(get());
      const page = cur ? stored[cur]?.page : null;
      if (cur && page && !get().pageOverlay) set({ pageOverlay: { ...page, spaceId: cur } });
      // The session with the keyboard gets its checkout's git context, as an open does.
      const focused = get().items.find((i) => i.id === itemIdOfLeaf(get().layout, get().focusedLeafId));
      if (focused?.kind === "session") refreshGitFor(focused.refId);
    };
    /** The tail of the agent-pane queue (`applyAgentPaneOpened`). */
    let agentPanes: Promise<void> = Promise.resolve();
    const openAgentPane = async ({ spaceId, itemId, openedBy }: { spaceId: string; itemId: string; openedBy: string }) => {
      if (!inProfile(spaceId)) return;
      await get().refreshItems(spaceId);
      if (!inProfile(spaceId)) return;
      if (await get().openInSidePane(openedBy, itemId)) return;
      await keepInSidePane(openedBy, itemId);
    };
    /**
     * An item a session's agent opened while none of that session's chain is on screen: kept in the
     * side pane its session will have when it is next shown. Never a pane of its own beside whatever
     * has focus (design.md: what an agent opens arrives in ONE side pane beside its session).
     */
    const keepInSidePane = async (sessionId: string, itemId: string): Promise<boolean> => {
      const keeper = await keeperOf(sessionId);
      if (!keeper) return false;
      const view = viewNow();
      if (findLeafOfItem(view.layout, itemId)) return true;
      const next = rememberSidePane(view, keeper, itemId);
      const isBrowser = get().items.find((i) => i.id === itemId)?.kind === "browser";
      if (isBrowser && !get().offscreenBrowsers.includes(itemId)) set({ offscreenBrowsers: [...get().offscreenBrowsers, itemId] });
      if (next === view) return true;
      set(writeView(next));
      await persist();
      return true;
    };

    /** The item whose pane has the keyboard, or undefined when the focused pane holds nothing. */
    const focusedItemOf = (s: AppState): Item | undefined => {
      const leaf = s.layout && s.focusedLeafId ? findLeaf(s.layout, s.focusedLeafId) : null;
      // In the side panel, the session whose tab is showing is the one in focus.
      const id = leaf?.tabs ? (leaf.itemId ? tabOwner(leaf, leaf.itemId) : undefined) ?? leaf.itemId : leaf?.itemId ?? null;
      return id ? s.items.find((i) => i.id === id) ?? (s.peek?.item.id === id ? s.peek.item : undefined) : undefined;
    };

    /* ── The current space ────────────────────────────────────────────────────────────────────────
       DERIVED, never chosen: the space of the session in focus, else the one last current in this
       profile, else its first. Kept in `activeSpaceId` because thirty readers already ask that field
       which space they are in; what changed is that nothing loads or unloads when it moves. Recorded
       from one place, a subscription to every write, registered ahead of the trail's so a stop is
       never written against the space the focus just left. */
    const currentSpaceOf = (s: AppState): string | null => {
      const pid = s.activeProfileId;
      if (!pid) return null;
      const mine = (sid: string | null | undefined): sid is string => !!sid && s.spaces.some((sp) => sp.id === sid && sp.profileId === pid);
      // A space's own Overview, while it is up, is about that space — and its New session button
      // means that space.
      if (s.pageOverlay?.kind === "space-page" && mine(s.pageOverlay.refId)) return s.pageOverlay.refId;
      // Any other page is opened over a space, and put back over the one a switch went to.
      if (s.pageOverlay && mine(s.pageOverlay.spaceId)) return s.pageOverlay.spaceId;
      const item = focusedItemOf(s);
      if (item && mine(item.spaceId)) return item.spaceId;
      const last = s.lastSpaceByProfile[pid];
      if (mine(last)) return last;
      return s.spaces.find((sp) => sp.profileId === pid)?.id ?? null;
    };
    storeApi.subscribe(() => {
      const s = get();
      // Nothing to derive it from until a profile is the window's.
      if (!s.activeProfileId) return;
      const cur = currentSpaceOf(s);
      if (cur === s.activeSpaceId) return;
      const pid = s.activeProfileId;
      set({ activeSpaceId: cur, ...(pid && cur && s.lastSpaceByProfile[pid] !== cur ? { lastSpaceByProfile: { ...s.lastSpaceByProfile, [pid]: cur } } : {}) });
      // Only the first window says where the app was left: a window opened for one profile is that
      // profile's, and its focus must not decide where the first window opens next launch.
      if (cur && layoutHydrated && api.boundProfileId() === null) void api.setSetting(SETTING_ACTIVE_SPACE, cur).catch(() => {});
      // However the window got there, the space it is now in is read, once.
      if (cur && !get().heldSpaces.includes(cur)) get().run(() => holdSpace(cur));
    });
    /* A focus move on its own is saved too, on the debounce: where the keyboard is belongs to the view
       a relaunch brings back, and with it the current space — where a new session goes. A write that
       moves the focus WITH the layout persists straight through, which clears this timer. */
    storeApi.subscribe((s, prev) => {
      if (s.focusedLeafId !== prev.focusedLeafId && s.focusedLeafId && s.view && layoutHydrated) schedulePersist();
    });
    // A native close can tear down the renderer before pagehide reaches the other window.
    // Keep the hand-off current as the detached draft changes. Unrelated store updates
    // (including streamed replies) leave storage alone.
    storeApi.subscribe((s, prev) => {
      const id = s.windowSession;
      if (!id || !s.booted) return;
      if (DRAFT_SLICES.some((k) => s[k][id] !== prev[k][id])) giveSession(localStorage, id, s);
    });
    /* A session coming on screen takes the draft and place its own window left, however it was opened:
       that window may have closed while no page had the session loaded. Taken here, ahead of the render,
       so the transcript mounts at its place. */
    const sessionsShown = (s: AppState): string[] => {
      const shown = new Set([...allItems(s.layout ?? emptyLayout()), s.peek?.item.id]);
      return s.items.flatMap((i) => (i.kind === "session" && shown.has(i.id) ? [i.refId] : []));
    };
    storeApi.subscribe((s, prev) => {
      if (s.layout === prev.layout && s.peek === prev.peek && s.items === prev.items) return;
      const before = new Set(sessionsShown(prev));
      for (const id of sessionsShown(s)) {
        if (!before.has(id) && !s.sessionWindows.includes(id)) takeHandoff(id);
      }
    });

    /* ── The window's trail ──────────────────────────────────────────────────────────────────────
       Recorded from ONE place: a subscription to every write. Every way the keyboard moves — a row
       clicked, a pane clicked, a space made current, a pane closed under you — ends in a write, so
       offering each one to `pushStop` catches them all, and `pushStop` itself ignores the writes that
       land where the window already stands. A compound move holds the recording (`holdTrail`) and is
       recorded once when it lands: a profile switch passes through an empty view and a restored one on
       its way to the pane you asked for, and neither of those is somewhere you were. */
    let trailHeld = 0;
    /** Where the window stands now — null while the view is still loading, which is nowhere yet. */
    const here = (): WindowStop | null => {
      const s = get();
      const spaceId = currentSpaceOf(s);
      if (!spaceId || !layoutHydrated) return null;
      return { spaceId, itemId: itemIdOfLeaf(s.layout, s.focusedLeafId) };
    };
    const noteStop = () => {
      const stop = here(); if (!stop) return;
      const t = get().windowTrail;
      const next = pushStop(t, stop);
      if (next !== t) set({ windowTrail: next });
    };
    /** Record what the window shows of its current space. Run a microtask after the write that asked,
     *  so a move made of several writes in one go — `openItem` puts the page away and THEN moves the
     *  focus — is recorded once, where it landed, and not as the page closing over the space being left. */
    const noteScreen = () => {
      const s = get();
      const spaceId = currentSpaceOf(s);
      if (!spaceId || !layoutHydrated) return;
      // A peek is a look, not a place: what is left is the session it was opened beside, as `persist` keeps.
      const focused = focusedItemOf(s);
      const shown = focused && s.peek?.item.id === focused.id ? s.items.find((i) => i.id === s.peek!.owner) : focused;
      const page = s.pageOverlay?.spaceId === spaceId ? { kind: s.pageOverlay.kind, refId: s.pageOverlay.refId } : null;
      // A page over a space keeps the item that had the keyboard there before it, for when it closes.
      const itemId = shown?.spaceId === spaceId ? shown.id : page ? spaceScreens[spaceId]?.itemId ?? null : null;
      if (!itemId && !page) {
        // Nothing of it in front: what was is forgotten, or a page put away here would come back over
        // the space on the next visit.
        if (!spaceScreens[spaceId]) return;
        const { [spaceId]: _forgotten, ...rest } = spaceScreens;
        spaceScreens = rest;
        scheduleScreensPersist();
        return;
      }
      const screen: SpaceScreen = { itemId, page };
      if (sameScreen(spaceScreens[spaceId], screen)) return;
      spaceScreens = { ...spaceScreens, [spaceId]: screen };
      scheduleScreensPersist();
    };
    let screenNoted = false;
    const queueScreenNote = () => {
      if (screenNoted) return;
      screenNoted = true;
      queueMicrotask(() => { screenNoted = false; noteScreen(); });
    };
    storeApi.subscribe(() => { if (trailHeld === 0) { noteStop(); queueScreenNote(); } });
    /** The space switch still landing. A page opened meanwhile waits for it, or the switch's own
     *  restore of the space's screen puts the page away. */
    let spaceSwitch: Promise<void> | null = null;
    const switchingSpace = (switching: Promise<void>): Promise<void> => {
      spaceSwitch = switching;
      const done = () => { if (spaceSwitch === switching) spaceSwitch = null; };
      switching.then(done, done);
      return switching;
    };
    const holdTrail = async <T,>(fn: () => Promise<T>): Promise<T> => {
      trailHeld++;
      try { return await fn(); } finally { if (--trailHeld === 0) { noteStop(); queueScreenNote(); } }
    };
    /** A sub-agent's request, opened on its card in its lead's Agents tab. False for a session that is
     *  nobody's sub-agent, or whose lead this window does not hold. */
    const revealLead = async (sessionId: string): Promise<boolean> => {
      const child = get().sessions[sessionId] ?? get().allSessions[sessionId];
      const leadId = child?.dispatchedBy && CHILD_ORIGINS.has(child.dispatchedBy.kind) ? child.dispatchedBy.sessionId : null;
      const lead = leadId ? get().sessions[leadId] ?? get().allSessions[leadId] : undefined;
      if (!lead || !await get().revealSession(lead.id, lead.spaceId)) return false;
      await get().openAgentsTab(lead.id, { childId: sessionId });
      return true;
    };

    /** Toast ids, per window: the id is what a toast's timer and its exit are keyed to. */
    let toastSeq = 0;
    const toastReserves = new Map<string, Rect>();
    let groundAlphaTimer: ReturnType<typeof setTimeout> | null = null;
    let paneAlphaTimer: ReturnType<typeof setTimeout> | null = null;
    let sidebarWidthTimer: ReturnType<typeof setTimeout> | null = null;
    const onboardingSpace: NewSpaceProgress = {};
    let contrastTimer: ReturnType<typeof setTimeout> | null = null;

    return {
      booted: false, onboardingPending: false, onboardingSessionId: null, onboardingGuided: false, onboardingSteps: null, onboardingStep: null, onboardingFolderPicked: false, onboardingFolded: false, importLatest: null, phoneCard: null,
      sessionQueues: {}, queueTurns: {}, pendingMoves: {}, planLimits: [], profiles: [], activeProfileId: null, spaces: [], activeSpaceId: null, themePref: "system", themeNames: DEFAULT_SELECTION, themeOverrides: {}, customThemes: [], installedFonts: [], localFonts: [], fontCatalog: null, contrast: CONTRAST_RANGE.default, fonts: DEFAULT_FONTS, groundAlpha: DEFAULT_GROUND_ALPHA, paneAlpha: DEFAULT_PANE_ALPHA, reduceMotion: REDUCED_MOTION_DEFAULT, lowPower: false, background: DEFAULT_BACKGROUND, backgroundMotion: false, backgroundEffect: "dither", themeBubble: false, prompterLayout: DEFAULT_PROMPTER_LAYOUT, home: "plain", windowActive: true, easterEggs: false, konamiUnlocked: false, eggPacks: [], submitKey: "enter", formatAsYouType: false, midTurnMode: "queue", closeFinishedAgentPanes: true, sidebarCollapsed: false, sidebarWidth: SIDEBAR_WIDTH.default, filesView: "list", libraryView: "grid", documentsView: "list", sidebarActivityOrder: false, confirmDelete: true, items: [], heldSpaces: [], view: null, layout: null, offscreenBrowsers: [], focusedLeafId: null, newSinceSeq: {}, projects: [], environments: {}, sidebarToggles: 0, sidePanesHidden: false, sessionHidden: false, viewRoom: null, toasts: [], toastReserve: null,
      ...teammatesSlice(api, get, set),
      ...notebooksSlice(api, get, set),
      allItems: [], archivedSessions: null, lastAgentKind: null, lastModels: {}, renamingItemId: null,
      connectionState: "connected",
      appPick: null,
      libraryRevision: 0,
      keybindings: DEFAULT_KEYBINDINGS, paletteOpen: false, paletteMode: "all", documentsAsk: null, peek: null, spacesOpen: false, lastSpaceByProfile: {}, sheet: null, browserRects: [], modalLayers: 0, browserActions: {}, browserDriving: {}, terminalDriving: {}, machineState: {}, simulatorState: {}, goals: {}, machineGrab: {}, machineImageProgress: {}, machineScale: {},
      failover: null,
      laya: null,
      cloud: null, cloudRestarts: {}, cloudMade: null,
      savedTurns: {}, savedTurnsRev: 0, promptFor: null,
      spacePageTab: {}, spaceSessionsView: {}, sessionReplies: {}, profilePageTab: {}, profileSkillsView: {}, settingsPageTab: "general", libraryTab: {}, connectionsTab: "apps", memoryLibraryRev: 0, memoryLibraryFocus: null, librarySkill: {}, mcpPanelSpaceId: null,
      sessions: {}, sessionStatus: {}, sessionActivity: {}, sessionPlanProgress: {}, sessionSpace: {}, sessionUpdatedAt: {}, sessionActivityAt: {}, sessionTurnSince: {}, sessionSeq: {}, allSessions: {}, transcripts: {}, agentProbe: [], agentsProbed: false, cliStatus: [], cliJobs: {}, agentSignIns: {}, accounts: [], accountSignIns: {}, modelCheck: null, settingsPrefs: null, tccRows: null, credentials: null, credentialStatus: null, passkeys: null, credentialsProfileId: null, unlockPolicy: null, macAccess: null, macGranting: null, macGrantQueue: [], computerAccess: null, computerRequesting: null, computerAwaiting: null, updateStatus: null, sessionWindows: [], windowSession: api.boundSessionWindow?.()?.sessionId ?? null, drafts: {}, pendingAttachments: {}, draftMentions: {}, draftElements: {}, draftSessionRefs: {}, draftLinks: {}, draftRefs: {}, draftTabs: {}, installedApps: null, appIcons: {}, spaceSkills: {}, skillsRoot: "", sessionCommands: {}, spaceScripts: {}, spaceMemory: {}, sessionMemorySources: {}, planReturn: {}, goalArmed: {}, gitInfo: {}, iconAssets: {}, modelFavorites: [], fastSupport: {}, effortSupport: {}, modelDefaults: {}, modelInfo: {}, spaceSkillSources: {},
      diffs: {}, diffLoading: {}, patches: {}, commitMessages: {}, shipResults: {}, shipping: {}, reviews: {}, reviewing: {},
      worktreeStatuses: {}, worktreeBranches: {}, worktreeAckStale: null,
      checkpoints: {}, ships: {}, runs: {}, schedules: {}, scheduleRuns: {}, selectedRunId: {}, runAttempts: {}, delegatedRuns: {}, delegationGroups: {}, delegationStrain: {}, subagents: {}, subagentsBefore: {}, subagentsTotal: {}, subagentMisses: {}, dismissedSubagents: {}, agentsAsk: {}, agentsShown: {}, reportsOpen: {}, checkpointPreview: null, checkpointAckStale: false, restoreResult: null, envCheckpoints: {}, diffTurns: {}, diffAsked: {}, turnPatches: {},
      sessionTerminals: {}, sessionDock: {}, pageOverlay: null, simulatorElements: {}, quickChat: null, quickChatPos: null, viewer: null, voice: null, voicePrefs: DEFAULT_VOICE_PREFS,
      hosts: [], computerDrivers: null, computerSetups: {}, sessionHeld: {}, hostProjects: {}, cloneSources: {}, userName: "", avatarPath: null, detachedSince: null, connectors: {}, browserAllowlists: {}, computerAllowedApps: {}, computerControl: {},
      mcpServers: [], mcpProviders: [], mcpToolsError: {},
      profileMemory: {}, memoryLearning: {}, profileMemoryRepo: {}, spaceMemoryRepos: {}, memoryRepoLog: {},
      mcpCalls: [], mcpCallsFilter: {}, mcpCallsHasMore: false,
      notifications: [], notificationsUnread: 0, desktopNotifications: true, terminalHistory: TERMINALS_HISTORY_DEFAULT, eventRetentionDays: EVENT_RETENTION_DAYS_DEFAULT, terminalCursorBlink: TERMINALS_CURSOR_BLINK_DEFAULT, agentViews: true, agentViewsSend: null, viewFills: {}, terminalCursorStyle: TERMINALS_CURSOR_STYLE_DEFAULT, terminalColors: TERMINALS_COLORS_DEFAULT, terminalDock: TERMINALS_DOCK_DEFAULT, sessionViewDefault: SESSION_VIEW_DEFAULT, sessionViewOverrides: {}, terminalPrompter: TERMINAL_PROMPTER_DEFAULT, chatPictures: CHAT_PICTURES_DEFAULT, toolThumbnails: TOOL_THUMBNAILS_DEFAULT, sessionTui: {}, preventSleep: POWER_PREVENT_SLEEP_DEFAULT, autoInstallUpdates: UPDATES_AUTO_INSTALL_DEFAULT, opensMeetings: MEETINGS_OPEN_DEFAULT, startsAssistant: MEETING_AUTO_START_DEFAULT, calendarAccess: null, linksOpenIn: LINKS_OPEN_IN_DEFAULT, openFilesIn: null, editors: [], caret: CARET_DEFAULT, soundCues: true, approvalPopups: true, approvalFront: null, notificationRelay: { imessage: "", slackWebhook: "" }, soundVolume: DEFAULT_NOTIFICATION_SOUND_VOLUME, paneHistory: {}, windowTrail: EMPTY_TRAIL, keyboardFor: null, iphoneNotifications: true, remote: null, remoteError: null, pairRequest: null,

      activeSpace() { const id = get().activeSpaceId; return id ? get().spaces.find((s) => s.id === id) : undefined; },
      profileSpaces() { const pid = get().activeProfileId; return pid === null ? [] : get().spaces.filter((s) => s.profileId === pid); },
      activeIndex() { const id = get().activeSpaceId; return id ? get().spaces.findIndex((s) => s.id === id) : -1; },

      async boot() {
        const [profiles, spaces, saved, savedProfile, theme, light, dark, legacyName, overrides, contrast, fonts, groundAlpha, paneAlpha, motion, lowPower, submitKey, sidebarCollapsed, sidebarWidth, activityOrder, askDelete, lastAgent, eggs, konami, quick, filesView, libraryView, documentsView, system, avatarPath, sidePanesHidden, lastModels, background, backgroundMotion, backgroundEffect, themeBubble, onboardingPending, prompterLayout, home, phoneCard, formatAsYouType] = await Promise.all([
          api.listProfiles(), api.listSpaces(), api.getSetting(SETTING_ACTIVE_SPACE), api.getSetting(SETTING_ACTIVE_PROFILE), api.getSetting(SETTING_THEME),
          api.getSetting(SETTING_THEME_NAME.light), api.getSetting(SETTING_THEME_NAME.dark), api.getSetting(SETTING_THEME_NAME_LEGACY), api.getSetting(SETTING_THEME_OVERRIDES), api.getSetting(SETTING_CONTRAST), api.getSetting(SETTING_FONTS), api.getSetting(SETTING_GROUND_ALPHA), api.getSetting(SETTING_PANE_ALPHA), api.getSetting(REDUCED_MOTION_KEY), api.getSetting(SETTING_LOW_POWER), api.getSetting(SETTING_SUBMIT_KEY), api.getSetting(SETTING_SIDEBAR_COLLAPSED), api.getSetting(SETTING_SIDEBAR_WIDTH), api.getSetting(SETTING_SIDEBAR_ACTIVITY_ORDER), api.getSetting(SETTING_CONFIRM_DELETE), api.getSetting(SETTING_LAST_AGENT),
          api.getSetting(SETTING_EASTER_EGGS), api.getSetting(SETTING_KONAMI_UNLOCKED),
          api.getSetting(SETTING_QUICK_CHAT),
          api.getSetting(SETTING_FILES_VIEW),
          api.getSetting(SETTING_LIBRARY_VIEW),
          api.getSetting(SETTING_DOCUMENTS_VIEW),
          // Labels, not dependencies: a failure here must not take boot down with it — the strip
          // simply shows no machine name, and the greeting no name.
          api.systemInfo().catch(() => ({ userName: "", detachedSince: null })),
          // Same posture: a face that fails to load is an initial, never a failed boot.
          api.getAvatar().catch(() => null),
          api.getSetting(SETTING_SIDE_PANES_HIDDEN),
          api.getSetting(SETTING_LAST_MODELS),
          api.getSetting(BACKGROUND_SETTING),
          api.getSetting(BACKGROUND_MOTION_SETTING),
          api.getSetting(BACKGROUND_EFFECT_SETTING),
          api.getSetting(SETTING_THEME_BUBBLE),
          api.getSetting(SETTING_ONBOARDING_PENDING),
          api.getSetting(SETTING_PROMPTER_LAYOUT),
          api.getSetting(SETTING_HOME),
          api.getSetting(SETTING_PHONE_CARD),
          api.getSetting(SETTING_FORMAT_AS_YOU_TYPE),
        ]);
        /* Phase 1 kept the background in this window's localStorage. Carried into the setting once, if the
           setting is unset, and then forgotten; a window that never chose one writes nothing. */
        const legacyBackground = window.localStorage?.getItem(LEGACY_BACKGROUND_KEY) ?? null;
        const carriedBackground = migratedBackground(background, legacyBackground, (id) => GALLERY.some((g) => g.id === id));
        if (carriedBackground) void api.setSetting(BACKGROUND_SETTING, carriedBackground).catch(() => {});
        if (legacyBackground !== null) window.localStorage?.removeItem(LEGACY_BACKGROUND_KEY);
        const agent = AgentKindSchema.safeParse(lastAgent);
        /* The panes' own value, or — in a home saved while one control moved both — the value that
           control had them at, written back once so the two are independent from here on. Writing
           it is what makes the carry-over happen once: read-only, the panes would follow the
           sidebar again on every launch until someone happened to touch their slider. */
        const carriedPane = typeof paneAlpha === "number" ? clampPaneAlpha(paneAlpha)
          : typeof groundAlpha === "number" ? paneAlphaFromGround(groundAlpha) : DEFAULT_PANE_ALPHA;
        if (typeof paneAlpha !== "number" && typeof groundAlpha === "number") void api.setSetting(SETTING_PANE_ALPHA, carriedPane).catch(() => {});
        // Every boot, "system" included: the window may still hold the answer an earlier preference
        // gave it, and asking is how it is put back.
        void api.setReducedMotion(isReducedMotionPref(motion) ? motion : REDUCED_MOTION_DEFAULT).catch(() => {});
        /* The imported themes are registered BEFORE the saved selection is read, because
           `storedPalette` checks each name against the registry: read first, a face wearing an
           imported theme found no such name and was set to `realm` — on every launch, which the
           owner met as "every update puts my theme back to the default". Also before the spaces
           are published, so the first painted frame already wears it. */
        await get().refreshCustomThemes().catch(() => {});
        set({ profiles, themePref: isThemePref(theme) ? theme : "system", themeNames: { light: storedPalette(light, legacyName, "light"), dark: storedPalette(dark, legacyName, "dark") },
          themeOverrides: parseThemeOverrides(overrides), contrast: typeof contrast === "number" ? clampContrast(contrast) : CONTRAST_RANGE.default, fonts: parseFontPref(fonts),
          groundAlpha: typeof groundAlpha === "number" ? clampGroundAlpha(groundAlpha) : DEFAULT_GROUND_ALPHA, lowPower: lowPower === true,
          background: backgroundPref(carriedBackground ?? background), backgroundMotion: backgroundMotion !== false,
          backgroundEffect: effectChoice(backgroundEffect),
          themeBubble: themeBubble === true,
          prompterLayout: isPrompterLayout(prompterLayout) ? prompterLayout : DEFAULT_PROMPTER_LAYOUT,
          home: isHomeChoice(home) ? home : "plain", phoneCard: parsePhoneCard(phoneCard),
          paneAlpha: carriedPane, reduceMotion: isReducedMotionPref(motion) ? motion : REDUCED_MOTION_DEFAULT,
          submitKey: isSubmitKey(submitKey) ? submitKey : "enter", formatAsYouType: formatAsYouType === true, sidebarCollapsed: sidebarCollapsed === true,
          sidePanesHidden: sidePanesHidden === true,
          sidebarWidth: typeof sidebarWidth === "number" ? clampSidebarWidth(sidebarWidth) : SIDEBAR_WIDTH.default,
          // Rows unless the row says cards: an unset key, and a word a newer build wrote that this
          // one does not know, both get the layout the panel shipped with.
          filesView: filesView === "grid" ? "grid" : "list",
          // Tiles unless the row says rows — the same posture the other way round.
          libraryView: libraryView === "list" ? "list" : "grid",
          documentsView: documentsView === "grid" ? "grid" : "list",
          // Defaulted OFF: the strip's resting order is the one the user dragged it into, and a
          // preference nobody could read must not rearrange their spaces on them at launch.
          sidebarActivityOrder: activityOrder === true,
          // Ids, and nothing else: a value an older or newer build wrote in another shape is read as
          // "nothing unfolded", which is the resting state rather than a guess at what was meant.
          // Only an explicit false turns it off: an unset key and a missing row both mean "nobody
          // has said", and the answer to that for a destructive step is to keep asking.
          confirmDelete: askDelete !== false,
          lastAgentKind: agent.success ? agent.data : null, lastModels: parseLastModels(lastModels),
          easterEggs: eggs === true, konamiUnlocked: konami === true,
          userName: system.userName, avatarPath, detachedSince: system.detachedSince });
        // AppShell is already mounted during boot: keep spaces unpublished until each saved custom
        // icon can resolve, rather than visibly rendering its folder fallback first.
        // Same reason, same place: a preference naming a downloaded family needs its `@font-face` in
        // the document before the first paint that reads `--font-ui`.
        await get().refreshFonts().catch(() => {});
        /* The friend packs this Realm has the words for. At boot rather than when Settings opens,
           because the transcript's labels and greetings read them too. Not a dependency of boot. */
        void get().refreshEggPacks().catch(() => {});
        await hydrateSpaceIcons(spaces);
        set({ spaces, onboardingPending: onboardingPending === true || spaces.length === 0 });
        if (get().onboardingPending) set({ onboardingStep: parseOnboardingStep(await api.getSetting(SETTING_ONBOARDING_STEP)) });
        /* Which profile this window shows. The bound one first — a window opened for a profile is that
           profile's — then the one it was last on, then (a home last run with rooms) the profile of the
           space it was in, then the first profile that has any space, then the first at all. */
        /* The quick chat panel's page stops here. It wears the look read above and holds the chat, and
           it shows no space, so it enters no profile's view, restores no layout and claims nothing a
           window would. It runs again each time the panel opens (`showQuickChatPanel`), which is how
           a theme changed in a window since reaches it. */
        if (inQuickChatPanel()) {
          aimQuickChatPanel(saved);
          set({ caret: parseCaretPrefs(await api.getSetting(CARET_KEY).catch(() => null), { editorBlink: null }) });
          await followQuickChat(quick);
          set({ booted: true });
          return;
        }
        const savedSpace = typeof saved === "string" ? spaces.find((sp) => sp.id === saved) : undefined;
        const known = (id: unknown): id is string => typeof id === "string" && profiles.some((p) => p.id === id);
        // A window brought back after a relaunch lands where it was, ahead of everything else.
        const landing = spaces.find((sp) => sp.id === api.landingSpaceId());
        const pid = [landing?.profileId, api.boundProfileId(), savedProfile, savedSpace?.profileId].find(known)
          ?? profiles.find((p) => spaces.some((sp) => sp.profileId === p.id))?.id ?? profiles[0]?.id ?? null;
        /* A window opened for a space lands on it — where it was left, or its own empty view the first
           time, when the window has no view of its own yet to bring back. */
        const own = api.boundSessionWindow?.() ?? null;
        const ownSpace = own ? spaces.find((sp) => sp.id === own.spaceId && sp.profileId === pid) : undefined;
        const boundSpace = landing ?? ownSpace ?? spaces.find((sp) => sp.id === api.boundSpaceId() && sp.profileId === pid);
        if (pid) await enterProfile(pid, boundSpace?.id ?? savedSpace?.id ?? null);
        if (boundSpace && (get().activeSpaceId !== boundSpace.id || allItems(get().layout ?? emptyLayout()).length === 0)) {
          await get().selectSpace(boundSpace.id);
        }
        // A session window shows its one session, with the draft and place the window it came from
        // handed over. A session gone since closes the window.
        if (own) {
          const item = get().items.find((i) => i.kind === "session" && i.refId === own.sessionId && !i.archived);
          if (!item) { window.close(); return; }
          set(writeView(sessionWindowView(item, get().view)));
          layoutHydrated = true;
          await persist();
          takeHandoff(own.sessionId);
        }
        set({ sessionWindows: (await api.listSessionWindows?.().catch(() => null)) ?? [] });
        // Cross-space badges need every session's space + status, not just the profile's.
        await get().refreshAllSessions();
        await restoreQuickChat(quick);
        // The desktop switch, read BEFORE the count lands because the badge push honors it — and read
        // at boot at all because the first broadcast can arrive long before anyone opens Settings.
        // A failed read keeps the default-on answer: a preference nobody could read is not a
        // preference to switch the feature off.
        // The rest are read alongside it: none of them is first paint's, and one at a time they were
        // fifteen round trips in a row ahead of it.
        const read = (key: string) => api.getSetting(key).catch(() => null);
        const [desktop, sound, volume, imessage, slackWebhook, iphone, midTurn, terminalHistory, retention, cursorBlink,
          cursorStyle, caret, colorScheme, dockEdge, awake, opensMeetingsPref, startsAssistant, linksIn, openIn, editors, popups, view, viewOverrides, prompterStyle, pictures, thumbnails, autoInstall, voicePrefs] = await Promise.all([
          read(NOTIFICATIONS_DESKTOP_KEY), read(NOTIFICATIONS_SOUND_KEY), read(NOTIFICATIONS_SOUND_VOLUME_KEY),
          read(NOTIFICATIONS_IMESSAGE_KEY), read(NOTIFICATIONS_SLACK_WEBHOOK_KEY), read(NOTIFICATIONS_IPHONE_KEY),
          read(MID_TURN_MODE_KEY), read(TERMINALS_HISTORY_KEY), read(EVENT_RETENTION_DAYS_KEY),
          read(TERMINALS_CURSOR_BLINK_KEY), read(TERMINALS_CURSOR_STYLE_KEY), read(CARET_KEY), read(TERMINALS_COLORS_KEY),
          read(TERMINALS_DOCK_KEY), read(POWER_PREVENT_SLEEP_KEY), read(MEETINGS_OPEN_KEY), read(MEETING_AUTO_START_KEY),
          read(LINKS_OPEN_IN_KEY), read(FILES_OPEN_IN_KEY), api.listEditors().catch(() => []), read(NOTIFICATIONS_APPROVAL_POPUPS_KEY),
          read(SESSION_VIEW_KEY), read(SESSION_VIEW_OVERRIDES_KEY), read(TERMINAL_PROMPTER_KEY), read(CHAT_PICTURES_KEY), read(TOOL_THUMBNAILS_KEY),
          // Told apart from an unset key: a stored "off" nobody could read must not reach main as on.
          api.getSetting(UPDATES_AUTO_INSTALL_KEY).then((value) => ({ value }), () => null), read(VOICE_PREFS_KEY),
        ]);
        set({ voicePrefs: readVoicePrefs(voicePrefs) });
        // Defaulted the OTHER way: a preference nobody could read must not switch scrollback ON,
        // because what it keeps is whatever a shell printed.
        set({ terminalHistory: terminalHistory === true });
        // Read as the server reads it, so the control shows the window that is applied. A failed read is off.
        set({ eventRetentionDays: parseRetentionDays(retention) });
        // Defaulted ON, so only an explicit `false` turns it off — an unset key and a failed read
        // both mean "nobody has said", which is the blinking cursor every other terminal draws.
        set({ terminalCursorBlink: cursorBlink !== false });
        void read(AGENT_VIEWS_KEY).then((v) => set({ agentViews: v !== false }));
        void read(AGENT_VIEWS_SEND_KEY).then((v) => set({ agentViewsSend: v !== false }));
        // The style is a word, so an unrecognised one is the default rather than a shape nothing draws.
        set({ terminalCursorStyle: terminalCaretShape(cursorStyle) });
        // The caret, field by field. The code editor's old blink switch is asked only while the caret
        // has never been stored, because it is the one thing a home that predates this said about it.
        const editorBlink = caret === null ? await read(EDITOR_CURSOR_BLINK_KEY) : null;
        set({ caret: parseCaretPrefs(caret, { editorBlink }) });
        set({ terminalColors: isTerminalColorScheme(colorScheme) ? colorScheme : TERMINALS_COLORS_DEFAULT });
        set({ terminalDock: isTerminalDockEdge(dockEdge) ? dockEdge : TERMINALS_DOCK_DEFAULT });
        set({ sessionViewDefault: isSessionView(view) ? view : SESSION_VIEW_DEFAULT, sessionViewOverrides: sessionViewOverrides(viewOverrides), terminalPrompter: terminalPrompterStyle(prompterStyle), chatPictures: chatPictures(pictures), toolThumbnails: toolThumbnails(thumbnails) });
        // Only an explicit `true` keeps a Mac awake: an unset key and a failed read both mean nobody
        // asked, and the battery is not ours to spend on a guess.
        set({ preventSleep: awake === true });
        void api.setPreventSleep(awake === true).catch(() => {});
        if (autoInstall) {
          set({ autoInstallUpdates: autoInstallUpdates(autoInstall.value) });
          void api.setAutoInstallUpdates(autoInstallUpdates(autoInstall.value)).catch(() => {});
        }
        // On unless turned off: only an explicit `false` stops Realm opening meetings.
        const opensMeetings = opensMeetingsPref !== false;
        set({ opensMeetings });
        void api.setOpensMeetings(opensMeetings).catch(() => {});
        set({ startsAssistant: typeof startsAssistant === "boolean" ? startsAssistant : MEETING_AUTO_START_DEFAULT });
        const linksOpenIn = isLinksOpenIn(linksIn) ? linksIn : LINKS_OPEN_IN_DEFAULT;
        set({ linksOpenIn });
        api.setLinksOpenIn(linksOpenIn);
        set({ openFilesIn: isOpenFilesIn(openIn) ? openIn : null, editors });
        const str = (v: unknown) => (typeof v === "string" ? v : "");
        set({ desktopNotifications: desktop !== false, soundCues: sound !== false, soundVolume: cueVolume(volume), approvalPopups: popups !== false,
          notificationRelay: { imessage: str(imessage), slackWebhook: str(slackWebhook) }, iphoneNotifications: iphone !== false,
          midTurnMode: resolveMidTurnMode(midTurn) });
        // The sidebar's unread pill needs the count before the page is ever opened. One row, not a
        // page — the count rides every list result. A badge, not a dependency: a failure here must
        // not take boot down with it.
        const feed = await api.listNotifications(null, 1).catch(() => null);
        if (feed) applyUnread(feed.unread);
        // Last, so `booted && spaces.length === 0` is only ever true for a genuinely empty home.
        set({ booted: true });
        // The launch check: what agent CLIs are here, and has anything published a newer version.
        // AFTER booted and never awaited, so it cannot delay the first paint or make a session wait
        // on a network call — and unforced, so it rides the server's six-hour cache rather than
        // asking a registry on every launch. It only ever LOOKS; applying an update stays a click.
        void get().refreshCliStatus().catch(() => {});
      },
      readSpace(id) { return get().heldSpaces.includes(id) ? Promise.resolve() : holdSpace(id); },
      selectSpace(id, by) { return switchingSpace(holdTrail(async () => {
        const space = get().spaces.find((s) => s.id === id);
        if (!space) return;
        if (id !== get().activeSpaceId && !get().windowSession && await api.focusSpaceWindow(id, undefined, by)) return;
        if (space.profileId !== get().activeProfileId) await get().selectProfile(space.profileId);
        if (get().activeProfileId !== space.profileId) return;
        if (!get().heldSpaces.includes(id)) {
          // The log of the session the space comes back to is read alongside the space, not after it.
          const back = spaceScreens[id]?.itemId;
          const row = back ? get().allItems.find((i) => i.id === back) : undefined;
          if (row?.kind === "session") get().prefetchSession(row.refId);
          await holdSpace(id);
          if (get().activeProfileId !== space.profileId) return;
        }
        // Remembered first: with nothing focused, this is the space a new session goes to.
        set({ lastSpaceByProfile: { ...get().lastSpaceByProfile, [space.profileId]: id } });
        /* Where this window left the space, put back as it was: the same pane, with its side pane, and
           the page that was up over it. A session that was deleted or archived since is not guessed
           at — the space's own view, with nothing in front.
           The panes land BEFORE any page goes back over them: the page closes later, and what is in
           focus under it decides the space then (`showSpaceEmpty`). */
        const left = spaceScreens[id];
        if (left) {
          const item = get().items.find((i) => i.id === left.itemId && i.spaceId === id && !i.archived);
          if (item) await get().openItem(item.id);
          else await showSpaceEmpty();
          if (left.page) set({ pageOverlay: { ...left.page, spaceId: id } });
          return;
        }
        // A page about a space follows: its space page re-pointed is the same question asked of this one.
        const page = get().pageOverlay;
        const follows: AppState["pageOverlay"] = page?.kind === "space-page" ? { kind: "space-page", refId: id, spaceId: id }
          : page?.kind === "profile-page" ? { ...page, spaceId: id } : null;
        // One of its sessions already on screen: going there makes it current without moving a pane.
        const layout = get().layout ?? emptyLayout();
        const shown = allItems(layout).map((itemId) => get().items.find((i) => i.id === itemId))
          .filter((i): i is Item => !!i && i.kind === "session" && i.spaceId === id && !findLeafOfItem(layout, i.id)?.tabs);
        const newest = shown.sort((a, b) => lastMovedAt(b) - lastMovedAt(a))[0];
        if (newest) await get().openItem(newest.id);
        // Never left anywhere in this window: the space's own view with nothing in front, as for a
        // session gone since — not its newest session, which is whatever last ran on its own.
        else await showSpaceEmpty();
        if (follows) set({ pageOverlay: follows });
      })); },
      async nextSpace() {
        const list = get().profileSpaces(); const i = list.findIndex((s) => s.id === get().activeSpaceId);
        const n = list[i + 1]; if (i >= 0 && n) await get().selectSpace(n.id);
      },
      async prevSpace() {
        const list = get().profileSpaces(); const i = list.findIndex((s) => s.id === get().activeSpaceId);
        const p = list[i - 1]; if (i > 0 && p) await get().selectSpace(p.id);
      },
      selectProfile(profileId) { return holdTrail(async () => {
        if (get().activeProfileId === profileId) return;
        if (!get().profiles.some((p) => p.id === profileId) && !get().spaces.some((sp) => sp.profileId === profileId)) return;
        await flushPersist();
        // A page over the workspace is about a space of the profile being left.
        set({ pageOverlay: null });
        await enterProfile(profileId, get().lastSpaceByProfile[profileId] ?? null);
        // The first window's choice is the app's; a profile's own window keeps its switch to itself.
        if (api.boundProfileId() === null) get().run(() => api.setSetting(SETTING_ACTIVE_PROFILE, profileId));
      }); },
      async refreshSpaces() {
        const before = profileSpaceIds();
        const spaces = await api.listSpaces();
        await hydrateSpaceIcons(spaces);
        set({ spaces });
        await syncProfileSpaces(before);
        /* A window whose profile has gone — deleted here or in another window — or has no space left
           shows nothing it could act in. It moves to the first profile that has a space, as the
           switcher would only ever let it pick one. */
        const pid = get().activeProfileId;
        const hasSpace = (id: string) => get().spaces.some((sp) => sp.profileId === id);
        if (pid && !(get().profiles.some((p) => p.id === pid) && hasSpace(pid))) {
          const next = get().profiles.find((p) => p.id !== pid && hasSpace(p.id));
          if (next) await get().selectProfile(next.id);
        }
      },
      async refreshItems(spaceId = null) {
        const ids = spaceId ? (inProfile(spaceId) ? [spaceId] : []) : heldSpaceIds();
        await Promise.all(ids.map(async (sid) => {
          if (!(await loadSpaceItems(sid))) return; // the profile changed, or a newer fetch owns the truth
          /* App-level pages used to be layout ITEMS, and a home upgraded from that version still holds
             one per page it ever opened. They are pruned as each space's list arrives; their refIds
             are sentinels with nothing behind them, so this costs nothing (design.md: "there is
             nothing behind the item to lose"). */
          const stalePages = get().items.filter((i) => i.spaceId === sid && isPageItemKind(i.kind));
          if (stalePages.length === 0) return;
          for (const it of stalePages) await api.deleteItem(it.id).catch(() => {});
          await loadSpaceItems(sid);
        }));
        // Boot restores the view once every space has loaded; until then nothing is pruned, because a
        // list that has not arrived yet is not a list that lost its items.
        if (!layoutHydrated) return;
        // The prune has to reach the back/forward trails too, or Back would offer to return a pane to an
        // item deleted here or in another window — before the view's own reconcile, so the layout's
        // occupants are re-seeded on top of the pruned trails, never the other way round.
        set({ paneHistory: forgetNavItems(get().paneHistory, liveIds()) });
        pruneOnScreen();
      },
      async refreshAllItems() {
        set({ allItems: await api.listAllItems() });
      },
      putSpaceItems(spaceId, list) {
        const live = list.filter((i) => !i.archived);
        // The same rows keep the same list: a new one re-runs every derivation over every space's rows.
        const had = new Set(get().allItems.filter((i) => i.spaceId === spaceId));
        if (had.size === live.length && live.every((i) => had.has(i))) return;
        const next = [...get().allItems.filter((i) => i.spaceId !== spaceId), ...live];
        set({ allItems: next.sort((a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt) });
      },
      async refreshSpaceItems(spaceId) {
        get().putSpaceItems(spaceId, await api.listItems(spaceId));
      },
      /* No store slice: the Library page owns its own page list, because it is paged, filtered and
         open in at most one pane. A store slice would have to hold a cursor, a filter and a query
         that belong to a single component's scroll position. */
      libraryArtifacts: (q) => api.libraryArtifacts(q),
      openLibrary: (profileId) => api.openLibrary(profileId),
      browseLibrary: (query) => api.browseLibrary(query),
      async starLibraryFile(input) {
        const star = await api.starLibraryFile(input);
        set({ libraryRevision: get().libraryRevision + 1 });
        return star;
      },
      async addLibraryFiles(profileId, paths, opts = {}) {
        if (paths.length === 0) return null;
        try {
          const result = await api.addLibraryFiles({ profileId, paths: [...paths], folders: opts.folders ?? false });
          // A copy made where a removed one was is a new file at an old path: what the window holds for
          // the path is about the file that went — a sent message's tile showing it as gone, say.
          forgetThumbnails(result.added.map((e) => e.path));
          for (const notice of libraryAddNotices(result)) get().toast(notice);
          return result;
        } finally {
          // Even an add that stopped part way may have copied files in before it did.
          set({ libraryRevision: get().libraryRevision + 1 });
        }
      },
      async removeLibraryFiles(profileId, paths) {
        if (paths.length === 0) return null;
        const result = await api.removeLibraryFiles({ profileId, paths: [...paths] });
        const removal = result.removal;
        if (removal === null) return result;
        const gone = new Set(result.removed.map((e) => e.path));
        /* A chip naming a file that is gone would fail the next send — an attachment that is not there
           fails the whole turn — so it comes off every prompter that has it, and goes back on with the
           undo, where it was in its row. */
        const chips: { slot: string; index: number; chip: PickedAttachment }[] = [];
        const pending: Record<string, PickedAttachment[]> = {};
        for (const [slot, list] of Object.entries(get().pendingAttachments)) {
          list.forEach((chip, index) => { if (gone.has(chip.path)) chips.push({ slot, index, chip }); });
          pending[slot] = list.some((a) => gone.has(a.path)) ? list.filter((a) => !gone.has(a.path)) : list;
        }
        /* The viewer on one of them moves on to the next file it holds, or closes holding none: a look
           at a file that is no longer anywhere could only say so. */
        const was = get().viewer;
        const taken = was ? was.files.flatMap((file, index) => (gone.has(file.path) ? [{ file, index }] : [])) : [];
        let viewer = was;
        if (was && taken.length > 0) {
          const files = was.files.filter((f) => !gone.has(f.path));
          const shown = was.files[was.index]!;
          const index = gone.has(shown.path)
            ? Math.min(was.files.slice(0, was.index).filter((f) => !gone.has(f.path)).length, files.length - 1)
            : files.indexOf(shown);
          viewer = files.length === 0 ? null : { ...was, files, index, ...(gone.has(shown.path) ? { detached: null, marking: null } : {}) };
        }
        forgetThumbnails(gone);
        set({ pendingAttachments: pending, viewer, libraryRevision: get().libraryRevision + 1 });
        if (viewer && viewer !== was) holdViewerSession();

        const undo = async () => {
          const back = await api.restoreLibraryFiles({ removal });
          /* Only a file back at its own path takes its chip and its place again: one put back beside a
             file added since under its name is a different path, and the old path names the other file. */
          const here = new Set(back.restored.map((e) => e.path));
          const now = { ...get().pendingAttachments };
          for (const { slot, index, chip } of chips) {
            const list = now[slot] ?? [];
            if (!here.has(chip.path) || list.some((a) => a.path === chip.path)) continue;
            now[slot] = [...list.slice(0, index), chip, ...list.slice(index)];
          }
          const cur = get().viewer;
          let look = cur;
          if (cur && was && cur.look === was.look) {
            let files = cur.files;
            for (const { file, index } of taken) {
              if (here.has(file.path) && !files.some((f) => f.path === file.path)) files = [...files.slice(0, index), file, ...files.slice(index)];
            }
            // The file the removal took off the stage goes back on it.
            const shown = was.files[was.index]!;
            const index = gone.has(shown.path) && here.has(shown.path) ? files.findIndex((f) => f.path === shown.path) : files.indexOf(cur.files[cur.index]!);
            look = { ...cur, files, index };
          }
          forgetThumbnails(gone);
          set({ pendingAttachments: now, viewer: look, libraryRevision: get().libraryRevision + 1 });
          if (look !== cur) holdViewerSession();
          const said = libraryRestoreNotice(back);
          if (said) get().toast({ tone: "info", text: said });
        };
        get().toast({
          tone: "info", text: libraryRemoveNotice(result, new Set(chips.map((c) => c.slot)).size),
          action: { label: "Undo", run: () => get().run(undo) },
        });
        return result;
      },
      mentionFiles: (sessionId, query) => api.mentionFiles(sessionId, query),
      async searchDeep(query) {
        const profileId = get().activeProfileId;
        if (!profileId) return null;
        return api.search(profileId, query);
      },
      async refreshProjects(spaceId = null) {
        const ids = spaceId ? (inProfile(spaceId) ? [spaceId] : []) : heldSpaceIds();
        const epoch = profileEpoch;
        const lists = await Promise.all(ids.map(async (sid) => [sid, await api.listProjects(sid)] as const));
        if (epoch !== profileEpoch) return;
        const fresh = lists.filter(([sid]) => inProfile(sid));
        const replaced = new Set(fresh.map(([sid]) => sid));
        set({ projects: [...get().projects.filter((pr) => !replaced.has(pr.spaceId)), ...fresh.flatMap(([, list]) => list)] });
      },
      async refreshEnvironments(spaceId = null) {
        const ids = spaceId ? (inProfile(spaceId) ? [spaceId] : []) : heldSpaceIds();
        const epoch = profileEpoch;
        const lists = await Promise.all(ids.map(async (sid) => [sid, await api.listEnvironments(sid)] as const));
        if (epoch !== profileEpoch) return;
        const fresh = lists.filter(([sid]) => inProfile(sid));
        const replaced = new Set(fresh.map(([sid]) => sid));
        const kept = Object.entries(get().environments).filter(([, e]) => !replaced.has(e.spaceId));
        set({ environments: Object.fromEntries([...kept, ...fresh.flatMap(([, list]) => list.map((e) => [e.id, e] as const))]) });
      },
      async createProfile(input) {
        const p = await api.createProfile(typeof input === "string" ? { name: input } : input);
        set({ profiles: [...get().profiles.filter((x) => x.id !== p.id), p] });
        return p;
      },
      async updateProfile(input) {
        const p = await api.updateProfile(input);
        set({ profiles: get().profiles.map((x) => (x.id === p.id ? p : x)) });
        return p;
      },
      renameProfile(id, name) { return get().updateProfile({ id, name }); },
      recolourProfile(id, color) { return get().updateProfile({ id, color }); },
      profileUsage(id) { return api.profileUsage(id); },
      async deleteProfile(id) {
        await api.deleteProfile(id);
        set({ profiles: get().profiles.filter((p) => p.id !== id) });
        // Its spaces are gone with it; `refreshSpaces` moves a window that was showing one of them.
        await get().refreshSpaces();
      },
      async refreshProfiles() { set({ profiles: await api.listProfiles() }); },
      openNewProfileSheet() { get().openSheet({ kind: "new-profile" }); },
      openProfileWindow(profileId) { return api.openProfileWindow(profileId); },
      openSpaceWindow(spaceId) { return api.openSpaceWindow(spaceId); },
      async newWindow() {
        if (!(await api.newWindow())) get().openSheet({ kind: "new-space" });
      },
      async openSessionInWindow(sessionId) {
        const spaceId = get().sessionSpace[sessionId] ?? get().sessions[sessionId]?.spaceId;
        if (!spaceId || !api.openSessionWindow || get().windowSession === sessionId) return;
        if (get().sessionWindows.includes(sessionId) && await api.focusSessionWindow?.(sessionId)) return;
        // What its last window left and nothing has shown since goes on to the next one.
        takeHandoff(sessionId);
        giveSession(localStorage, sessionId, get());
        await api.openSessionWindow(sessionId, spaceId);
      },
      async returnSessionToMainWindow(sessionId) {
        giveSession(localStorage, sessionId, get());
        await api.returnSessionWindow?.(sessionId);
      },
      async applySessionWindows(sessionIds) {
        const was = get().sessionWindows;
        set({ sessionWindows: sessionIds });
        if (get().windowSession) return;
        // Back from its own window to this one, the window holding its space: its draft and place come too.
        for (const id of was) if (!sessionIds.includes(id) && get().items.some((i) => i.kind === "session" && i.refId === id)) takeHandoff(id);
        if (!layoutHydrated || panesElsewhere(viewNow(), get().items, sessionIds).length === 0) return;
        set(writeView(withoutPanesElsewhere(viewNow(), get().items, sessionIds)));
        await persist();
      },
      handOffWindowSession() {
        const own = get().windowSession;
        if (own) giveSession(localStorage, own, get());
      },
      async switchProfile(profileId) {
        if (await api.focusProfileWindow(profileId)) return;
        await get().selectProfile(profileId);
      },
      async createSpace({ folder = null, memory, ...input }, attempt) {
        // Another profile's switches the window, as a click on one of its spaces would.
        await openNewSpace({ ...input, folder, memory, ...instantPick() }, attempt?.made, attempt?.signal);
      },
      spaceFolderFor(profileId, name) { return api.spaceFolderFor(profileId, name); },
      async updateSpace(input) {
        const before = profileSpaceIds();
        mergeSpace(await api.updateSpace(input));
        // Moved to another profile, or into this one: the window's set of spaces changed.
        await syncProfileSpaces(before);
      },
      async deleteSpace(id) {
        const before = profileSpaceIds();
        const wasCurrent = get().activeSpaceId === id;
        // Decide the successor before awaiting so a concurrent spaces.changed refresh can't move the goalposts.
        const list = get().profileSpaces(); const idx = list.findIndex((s) => s.id === id);
        const neighbor = list.filter((s) => s.id !== id)[Math.max(0, idx - 1)] ?? null;
        await api.deleteSpace(id);
        set({ spaces: get().spaces.filter((s) => s.id !== id) });
        await syncProfileSpaces(before);
        // What the window showed of it has gone with it. Only an empty window lands somewhere else:
        // the panes of other spaces on screen are still exactly what the user was looking at.
        if (wasCurrent && allItems(get().layout ?? emptyLayout()).length === 0 && neighbor && get().spaces.some((s) => s.id === neighbor.id)) {
          await get().selectSpace(neighbor.id);
        }
      },
      async reorderSpaces(ids) {
        const prev = get().spaces;
        const byId = new Map(prev.map((s) => [s.id, s]));
        const ordered = ids.map((id) => byId.get(id)).filter((s): s is Space => !!s);
        const rest = prev.filter((s) => !ids.includes(s.id));
        set({ spaces: [...ordered, ...rest] }); // optimistic; the server broadcasts spaces.changed only on success
        try { await api.reorderSpaces(ids); }
        catch (e) { set({ spaces: prev }); throw e; }
      },
      async setThemePref(pref) {
        set({ themePref: pref });
        await api.setSetting(SETTING_THEME, pref);
      },
      async setThemeName(mode, name) {
        set({ themeNames: { ...get().themeNames, [mode]: name } });
        await api.setSetting(SETTING_THEME_NAME[mode], name);
      },
      async refreshCustomThemes() {
        const { themes } = await api.listThemes();
        /* Published to `@realm/ui`'s registry BEFORE the store, because `applyTheme` resolves a name
           through it: setting the state first would re-render the window with a palette whose name
           does not resolve yet, which paints one frame of Realm's own colours over the theme. */
        setCustomThemes(themes.map(themeDefOf));
        set({ customThemes: themes });
      },
      async importThemeFile() {
        const path = await api.pickThemeFile();
        if (!path) return null;
        const theme = await api.importTheme(path);
        await get().refreshCustomThemes();
        return theme.id;
      },
      async importThemeInSession(theme) {
        const drivenBy = appDriver();
        let file = theme === "describe" ? null : theme;
        if (file === "file") {
          const path = await api.pickThemeFile();
          if (!path) return;
          file = { label: path.split("/").pop()!, path };
        }
        const id = await get().newSession({ ...instantPick(), spaceId: null });
        if (!id) return;
        if (!file) { get().setDraft(id, "Make me a colour theme for Realm and switch to it: "); return; }
        await get().sendMessage(id, `Import the colour theme "${file.label}" from ${file.path} into Realm with theme_import, so Realm switches to it.`, undefined, drivenBy);
      },
      async listEditorThemes() { return (await api.listEditorThemes()).themes; },
      async refreshFonts() {
        const { fonts } = await api.listInstalledFonts();
        /* Published BEFORE the state, for `refreshCustomThemes`'s reason: a preference naming a
           family whose `@font-face` is not in the document yet paints one frame in the fallback. */
        publishFontFaces(await loadInstalledFaces(fonts, (family) => api.fontFaces(family)));
        set({ installedFonts: fonts });
      },
      async refreshLocalFonts() { set({ localFonts: await localFamilies() }); },
      async refreshFontCatalog() {
        if (get().fontCatalog) return; // two thousand entries and a 2.7MB fetch — once per launch
        const { fonts } = await api.fontCatalog();
        set({ fontCatalog: fonts });
      },
      async installFont(family) {
        await api.installFont(family);
        await get().refreshFonts();
      },
      async removeFont(family) {
        await api.removeFont(family);
        /* A role still wearing it is moved off HERE, not left to fall back at paint time: the stack
           would quietly land on the system face while the SETTING went on naming a family whose
           files are gone — the state that survives a restart and confuses everyone. */
        const f = get().fonts;
        const next = { ...f, ...(f.ui === family ? { ui: "bundled" as const } : {}), ...(f.code === family ? { code: "bundled" as const } : {}) };
        if (next.ui !== f.ui || next.code !== f.code) await get().setFonts(next);
        await get().refreshFonts();
      },
      async removeCustomTheme(id) {
        await api.removeTheme(id);
        /* A face still naming it is moved off it HERE rather than left to fall back at paint time:
           `paletteFor` would quietly answer `realm` for a name that no longer resolves, and the
           picker would go on showing a selected card for a theme that is gone. */
        const names = get().themeNames;
        for (const mode of ["dark", "light"] as const) {
          if (names[mode] === id) await get().setThemeName(mode, "realm");
        }
        await get().refreshCustomThemes();
      },
      async setThemeOverride(name, mode, patch) {
        const key = overrideKey(name, mode);
        const prev = get().themeOverrides[key] ?? {};
        // An undefined role means "back to the palette's own", so it is DELETED rather than spread
        // in: a stored `{ accent: undefined }` survives JSON as a missing key on the way out and as
        // a present one on the way in, and the two disagree about whether the palette is edited.
        const merged: ThemeOverride = { ...prev, ...patch, syntax: { ...prev.syntax, ...patch.syntax } };
        for (const [role, hex] of Object.entries({ ...patch, ...patch.syntax })) {
          if (hex !== undefined) continue;
          delete (merged as Record<string, unknown>)[role];
          delete (merged.syntax as Record<string, unknown> | undefined)?.[role];
        }
        if (!Object.keys(merged.syntax ?? {}).length) delete merged.syntax;
        const next = { ...get().themeOverrides };
        if (isOverridden(merged)) next[key] = merged; else delete next[key];
        set({ themeOverrides: next });
        await api.setSetting(SETTING_THEME_OVERRIDES, next);
      },
      async setFonts(patch) {
        const next = { ...get().fonts, ...patch };
        set({ fonts: next });
        await api.setSetting(SETTING_FONTS, next);
      },
      async setContrast(level) {
        // Clamped before it is stored, like the ground's alpha: an out-of-range value written by an
        // older build or by hand must not be what the next boot reads back.
        const next = clampContrast(level);
        set({ contrast: next });
        // The window follows the thumb, and a drag fires on every step. Same debounce, same reason.
        if (contrastTimer) clearTimeout(contrastTimer);
        contrastTimer = setTimeout(() => { contrastTimer = null; get().run(() => api.setSetting(SETTING_CONTRAST, next)); }, PERSIST_DEBOUNCE_MS);
      },
      async resetThemeOverride(name, mode) {
        const next = { ...get().themeOverrides };
        delete next[overrideKey(name, mode)];
        set({ themeOverrides: next });
        await api.setSetting(SETTING_THEME_OVERRIDES, next);
      },
      async setGroundAlpha(pct) {
        // Clamped before it is stored, not just before it is painted: an out-of-range value written
        // by an older build (or by hand) must not be what the next boot reads back.
        const next = clampGroundAlpha(pct);
        set({ groundAlpha: next });
        // The window follows the thumb — a transparency control the user cannot see the effect of
        // while dragging is a guessing game — but a drag fires on every step, and the settings table
        // does not need forty rows of one gesture. Same debounce the layout persist uses.
        if (groundAlphaTimer) clearTimeout(groundAlphaTimer);
        // Through `run`, like the layout persist above: this fires long after the caller's promise
        // settled, so a failed write has nowhere else to surface and would otherwise be swallowed.
        groundAlphaTimer = setTimeout(() => { groundAlphaTimer = null; get().run(() => api.setSetting(SETTING_GROUND_ALPHA, next)); }, PERSIST_DEBOUNCE_MS);
      },
      async setPaneAlpha(pct) {
        // Exactly setGroundAlpha's shape: clamped before it is stored, painted on every step of the
        // drag, written once it settles.
        const next = clampPaneAlpha(pct);
        set({ paneAlpha: next });
        if (paneAlphaTimer) clearTimeout(paneAlphaTimer);
        paneAlphaTimer = setTimeout(() => { paneAlphaTimer = null; get().run(() => api.setSetting(SETTING_PANE_ALPHA, next)); }, PERSIST_DEBOUNCE_MS);
      },
      async setReduceMotion(pref) {
        set({ reduceMotion: pref });
        await Promise.all([api.setSetting(REDUCED_MOTION_KEY, pref), api.setReducedMotion(pref)]);
      },
      async setSidebarActivityOrder(v) {
        set({ sidebarActivityOrder: v });
        await api.setSetting(SETTING_SIDEBAR_ACTIVITY_ORDER, v);
      },
      // ——— Plan 27: the sidebar's remembered choices (see `sidebarLens`) ———
      sidebarLens: "spaces",
      renamingSpaceId: null,
      renameSpaceInColumn(spaceId) { set({ renamingSpaceId: spaceId }); },
      sessionGrouping: "project",
      async hydrateSidebarPrefs() {
        const before = get().sidebarLens;
        const beforeGrouping = get().sessionGrouping;
        const beforeSides = get().sidebarSides;
        const beforeFolds = get().sectionsFolded;
        const [lens, grouping, sides, folds] = await Promise.all([api.getSetting("ui.sidebarLens"), api.getSetting("ui.sidebarGroupBy"),
          api.getSetting("ui.sidebarSides"), api.getSetting("ui.sidebarSectionsFolded")]);
        // Anything but the words it knows reads as the resting state. A choice made while the setting
        // was being read wins over what it said.
        if (get().sidebarLens === before) set({ sidebarLens: lens === "recent" ? "recent" : "spaces" });
        if (get().sessionGrouping === beforeGrouping) set({ sessionGrouping: isSessionGrouping(grouping) ? grouping : "project" });
        if (get().sidebarSides === beforeSides) {
          const read = sides && typeof sides === "object" ? Object.entries(sides).filter(([, side]) => side === "scheduled") : [];
          set({ sidebarSides: Object.fromEntries(read) as Record<string, "scheduled"> });
        }
        if (get().sectionsFolded === beforeFolds) {
          set({ sectionsFolded: Array.isArray(folds) ? folds.filter((x): x is string => typeof x === "string") : [] });
        }
      },
      async setSidebarLens(lens) {
        set({ sidebarLens: lens });
        await api.setSetting("ui.sidebarLens", lens);
      },
      async setSessionGrouping(grouping) {
        set({ sessionGrouping: grouping });
        await api.setSetting("ui.sidebarGroupBy", grouping);
      },
      sidebarSides: {},
      async setSidebarSide(spaceId, side) {
        const sides: Record<string, "scheduled"> = { ...get().sidebarSides };
        if (side === "scheduled") sides[spaceId] = side; else delete sides[spaceId];
        set({ sidebarSides: sides });
        await api.setSetting("ui.sidebarSides", sides);
      },
      sectionsFolded: [],
      async setSectionFolded(spaceId, name, folded) {
        const key = sectionKey(spaceId, name);
        // A fold of a space that is gone is dropped on the next write, as a teammate group's is.
        const known = new Set(get().spaces.map((sp) => sp.id));
        const kept = get().sectionsFolded.filter((k) => k !== key && known.has(k.slice(0, k.indexOf("/"))));
        const next = folded ? [...kept, key] : kept;
        set({ sectionsFolded: next });
        await api.setSetting("ui.sidebarSectionsFolded", next);
      },
      async setItemSection(itemId, section) {
        const it = await api.setItemSection(itemId, section);
        const swap = (list: readonly Item[]) => list.map((x) => (x.id === it.id ? it : x));
        set({ items: swap(get().items), allItems: swap(get().allItems) });
      },
      async renameSection(spaceId, from, to) {
        await api.renameItemSection(spaceId, from, to);
        if (get().sectionsFolded.includes(sectionKey(spaceId, from))) {
          await get().setSectionFolded(spaceId, from, false);
          if (to) await get().setSectionFolded(spaceId, to, true);
        }
        await Promise.all([get().refreshItems(spaceId), get().refreshAllItems()]);
      },
      scheduleTaskFor: null,
      scheduleTaskIn(spaceId) {
        // The page lives over the active space, which is the one the sidebar's list belongs to.
        set({ scheduleTaskFor: spaceId });
        get().openDestinationPage("schedules-page");
      },
      takeScheduleTask() {
        const spaceId = get().scheduleTaskFor;
        if (spaceId) set({ scheduleTaskFor: null });
        return spaceId;
      },
      // ——— end Plan 27 ———
      async setConfirmDelete(v) {
        set({ confirmDelete: v });
        await api.setSetting(SETTING_CONFIRM_DELETE, v);
      },
      async setLowPower(v) {
        set({ lowPower: v });
        await api.setSetting(SETTING_LOW_POWER, v);
      },
      async setBackground(v) {
        set({ background: v });
        await api.setSetting(BACKGROUND_SETTING, v);
      },
      async setBackgroundMotion(v) {
        set({ backgroundMotion: v });
        await api.setSetting(BACKGROUND_MOTION_SETTING, v);
      },
      async setBackgroundEffect(v) {
        set({ backgroundEffect: v });
        await api.setSetting(BACKGROUND_EFFECT_SETTING, v);
      },
      async setThemeBubble(v) {
        set({ themeBubble: v });
        await api.setSetting(SETTING_THEME_BUBBLE, v);
      },
      async setPrompterLayout(v) {
        set({ prompterLayout: v });
        await api.setSetting(SETTING_PROMPTER_LAYOUT, v);
      },
      async setHome(v) {
        set({ home: v });
        await api.setSetting(SETTING_HOME, v);
      },
      setWindowActive(v) {
        // Guarded: focus and blur both fire more than once for one switch (the window, then the
        // page), and a state write per event would be a re-render per event.
        if (get().windowActive === v) return;
        set({ windowActive: v });
        /* Coming back to the window is reading what was announced while it was away. There is no
           feed page to read it on any more, so without this the Dock's count only ever climbs — a
           number nobody can clear. The rows stay; only their read mark moves. */
        if (v && get().notificationsUnread > 0) void get().run(() => get().markNotificationsRead("all"));
      },
      async refreshEggPacks() {
        const { packs } = await api.eggsList();
        set({ eggPacks: packs });
      },
      /** Try a word. Returns the group it opened, or null — which is what the field says back. */
      async unlockEggPack(passphrase) {
        const { pack } = await api.eggsUnlock(passphrase);
        if (pack) set({ eggPacks: [...get().eggPacks.filter((p) => p.id !== pack.id), pack] });
        return pack;
      },
      async forgetEggPack(id) {
        await api.eggsForget(id);
        set({ eggPacks: get().eggPacks.filter((p) => p.id !== id) });
      },
      async setEasterEggs(v) {
        set({ easterEggs: v });
        await api.setSetting(SETTING_EASTER_EGGS, v);
      },
      async unlockKonami() {
        if (get().konamiUnlocked) return;
        set({ konamiUnlocked: true });
        // The only sound Realm makes that no notification asked for. It obeys the same switch the
        // notification cues do: someone who turned sound off meant all of it.
        if (get().soundCues) api.playCue("chime", get().soundVolume);
        await api.setSetting(SETTING_KONAMI_UNLOCKED, true);
      },
      async toggleSidebar() {
        const sidebarToggles = get().sidebarToggles + 1;
        const next = !get().sidebarCollapsed;
        set({ sidebarCollapsed: next, sidebarToggles });
        await api.setSetting(SETTING_SIDEBAR_COLLAPSED, next);
      },
      async setFilesView(view) {
        set({ filesView: view });
        await api.setSetting(SETTING_FILES_VIEW, view);
      },
      async setLibraryView(view) {
        set({ libraryView: view });
        await api.setSetting(SETTING_LIBRARY_VIEW, view);
      },
      async setDocumentsView(view) {
        set({ documentsView: view });
        await api.setSetting(SETTING_DOCUMENTS_VIEW, view);
      },
      async loadDocumentsBrowse(spaceId) {
        const all = await api.getSetting(SETTING_DOCUMENTS_BROWSE);
        return typeof all === "object" && all !== null ? (all as Record<string, unknown>)[spaceId] ?? null : null;
      },
      loadRunningTray() { return api.getSetting(SETTING_RUNNING_TRAY); },
      async saveRunningTray(prefs) { await api.setSetting(SETTING_RUNNING_TRAY, prefs); },
      async saveDocumentsBrowse(spaceId, browse) {
        const all = await api.getSetting(SETTING_DOCUMENTS_BROWSE);
        await api.setSetting(SETTING_DOCUMENTS_BROWSE, { ...(typeof all === "object" && all !== null ? all : {}), [spaceId]: browse });
      },
      async setSidebarWidth(px) {
        // Clamped before it is stored rather than only before it is painted, for the reason
        // setGroundAlpha is: an out-of-range value from an older build, or from the settings file by
        // hand, must not be what the next boot reads back.
        const next = clampSidebarWidth(px);
        if (next === get().sidebarWidth) return;
        set({ sidebarWidth: next });
        // The column follows the pointer, so this runs on every move of a drag. Same debounce the
        // layout persist and the transparency slider use, and through `run` for the same reason:
        // the write lands long after the caller's promise settled, so a failure has nowhere else to
        // surface.
        if (sidebarWidthTimer) clearTimeout(sidebarWidthTimer);
        sidebarWidthTimer = setTimeout(() => { sidebarWidthTimer = null; get().run(() => api.setSetting(SETTING_SIDEBAR_WIDTH, next)); }, PERSIST_DEBOUNCE_MS);
      },
      async setSubmitKey(v) {
        set({ submitKey: v });
        await api.setSetting(SETTING_SUBMIT_KEY, v);
      },
      async setFormatAsYouType(v) {
        set({ formatAsYouType: v });
        await api.setSetting(SETTING_FORMAT_AS_YOU_TYPE, v);
      },
      async linkProject(rootPath, spaceId = null) {
        const sid = spaceFor(spaceId); if (!sid) return;
        await api.createProject(sid, folderName(rootPath), rootPath);
        await get().refreshProjects(sid);
      },
      pickFolder() { return api.pickFolder(); },
      pathForFile(file) { return api.pathForFile(file); },
      async keepOnboardingPending() {
        await api.setSetting(SETTING_ONBOARDING_PENDING, true);
      },
      async setPhoneCard(card) {
        set({ phoneCard: card });
        await api.setSetting(SETTING_PHONE_CARD, card);
      },
      foldOnboarding() {
        if (!get().onboardingFolded) set({ onboardingFolded: true });
      },
      applyImportProgress(progress) {
        const latest = progress.latest ?? null;
        if (latest && latest.sessionId !== get().importLatest?.sessionId) set({ importLatest: { sessionId: latest.sessionId, title: latest.title } });
      },
      async saveOnboardingStep(at) {
        set({ onboardingStep: at });
        await api.setSetting(SETTING_ONBOARDING_STEP, at);
      },
      async completeOnboarding({ name, agentKind, folder, icon, color, guided = false, steps }) {
        set({ onboardingGuided: guided, onboardingSteps: steps ?? null, onboardingFolderPicked: folder !== null, onboardingFolded: false });
        // app.ts seeds a "Personal" profile on first boot; creating one here is belt-and-braces so
        // the very first screen can never be a dead end.
        const profileId = get().activeProfileId ?? get().profiles[0]?.id ?? (await get().createProfile("Personal")).id;
        await get().setDefaultAgent(agentKind);
        await get().keepOnboardingPending();
        const firstDraft = folder ? "Read the README and tell me how to run the tests." : "Help me plan the first task for this project.";
        await openNewSpace({ name, icon, color, profileId, folder, agentKind, firstDraft }, onboardingSpace);
        const first = get().onboardingSessionId;
        if (first) await get().setPhoneCard({ at: "waiting", sessionId: first });
        if (get().sidebarCollapsed) await get().toggleSidebar();
        await api.setSetting(SETTING_ONBOARDING_PENDING, false);
        await api.setSetting(SETTING_ONBOARDING_STEP, null);
        set({ onboardingPending: false, onboardingStep: null });
      },
      async pickAndLinkProject(spaceId = null) {
        const path = await api.pickFolder();
        if (path) await get().linkProject(path, spaceId);
      },
      async newTerminal(targetLeafId = null, spaceId = null) {
        const sid = spaceFor(spaceId); if (!sid) return;
        const { itemId } = await api.createTerminal(sid);
        await adoptItem(sid, itemId, targetLeafId);
      },
      ownsScriptCommand(commandId) {
        const sid = get().activeSpaceId; if (!sid) return false;
        const id = parseScriptCommandId(commandId); if (id === null) return false;
        return (get().spaceScripts[sid] ?? []).some((sc) => sc.id === id);
      },
      async runScriptCommand(commandId) {
        const sid = get().activeSpaceId; if (!sid) return false;
        if (!get().ownsScriptCommand(commandId)) return false;
        const { itemId } = await api.runScript(sid, commandId);
        await adoptItem(sid, itemId, null);
        return true;
      },
      /**
       * `beside` splits rather than replaces. A browser opened from a session's pane bar is a place
       * to look at something WHILE the session works — evicting the session to show it is the exact
       * opposite of what the button is for. Explicit rather than always-on: the sidebar's own "new
       * browser" is a navigation, and that one should land where you are looking.
       */
      async newBrowser(targetLeafId = null, beside = false, spaceId = null) {
        const sid = spaceFor(spaceId ?? besideSpace(beside)); if (!sid) return;
        const { itemId } = await api.createBrowser(sid);
        await adoptItem(sid, itemId, targetLeafId, beside);
      },
      /** Beside, never instead — a machine opened from a session's side pane is a place to look at
       *  something WHILE the session works, exactly like a browser tab beside it. */
      async newMachine(targetLeafId = null, beside = false, spaceId = null) {
        const sid = spaceFor(spaceId ?? besideSpace(beside)); if (!sid) return;
        const { itemId } = await api.createMachine(sid, "New machine");
        await adoptItem(sid, itemId, targetLeafId, beside);
      },
      /** Beside, for `newMachine`'s reason: a simulator is something to watch WHILE the session
       *  works on the app running inside it. */
      async newSimulator(targetLeafId = null, beside = false, spaceId = null) {
        const sid = spaceFor(spaceId ?? besideSpace(beside)); if (!sid) return;
        const { itemId } = await api.createSimulator(sid, "Simulator");
        await adoptItem(sid, itemId, targetLeafId, beside);
      },
      async newViewer(targetLeafId = null, beside = false, spaceId = null) {
        const sid = spaceFor(spaceId ?? besideSpace(beside)); if (!sid) return;
        const { id } = await api.createItem(sid, "viewer", "App", newId());
        await adoptItem(sid, id, targetLeafId, beside);
      },
      async openPullRequest(ref, beside = false) {
        const sid = spaceFor(besideSpace(beside)); if (!sid) return;
        const key = prKey(ref);
        const pending = openingPr.get(key);
        if (pending) return pending;
        const p = (async () => {
          const held = get().items.find((i) => i.kind === "pull-request" && i.spaceId === sid && prKeyOfItem(i) === key);
          if (held && findLeafOfItem(get().layout ?? emptyLayout(), held.id)) { await get().openItem(held.id); return; }
          // The item names its request: its refId is an id like every item's, so the request rides in the title.
          const id = held?.id ?? (await api.createItem(sid, "pull-request", prName(ref), newId())).id;
          await adoptItem(sid, id, null, beside);
        })().finally(() => { openingPr.delete(key); });
        openingPr.set(key, p);
        return p;
      },
      async updateItem(input) {
        const it = await api.updateItem(input);
        if (get().items.some((x) => x.id === it.id)) set({ items: get().items.map((x) => (x.id === it.id ? it : x)) });
      },
      async archiveItem(itemId, archived) {
        // Close FIRST, then flip the flag — deleteItem's ordering, for deleteItem's reason: a row the
        // sidebar has hidden whose pane is still on screen is the one state neither surface can
        // explain, and doing it in this order means a failure in between leaves the item visible
        // rather than invisible-but-open. Unarchiving touches no layout: the row comes back to its
        // space unopened, exactly where closing would have left it.
        // The pane it filled stays on screen, empty: archiving puts a session away, it does not ask for another.
        if (archived) await get().closeFromLayout(itemId, { keepPane: true });
        await get().updateItem({ id: itemId, archived });
        // Back/forward must not walk into a shelved pane. Same prune deleteItem owes the trails, for
        // the same reason — the difference is only that the item still exists to come back to.
        if (archived) {
          const live = new Set(get().items.filter((i) => !i.archived).map((i) => i.id));
          set({ paneHistory: forgetNavItems(get().paneHistory, live) });
        }
      },
      async refreshArchivedSessions() {
        // Each space's own list, not `items.listAll`: that one leaves archived rows out on purpose,
        // because the palette offers what is live.
        const lists = await Promise.all(get().spaces.map((sp) => api.listItems(sp.id).catch(() => [] as Item[])));
        const at = (i: Item) => get().sessionActivityAt[i.refId] ?? i.createdAt;
        set({ archivedSessions: lists.flat().filter((i) => i.kind === "session" && i.archived).sort((a, b) => at(b) - at(a)) });
      },
      async restoreArchivedSession(itemId) {
        await get().archiveItem(itemId, false);
        set({ archivedSessions: (get().archivedSessions ?? []).filter((i) => i.id !== itemId) });
      },
      async deleteArchivedSession(itemId) {
        await get().deleteItem(itemId);
        set({ archivedSessions: (get().archivedSessions ?? []).filter((i) => i.id !== itemId) });
      },
      /** Agent-opened panes arrive BESIDE the user's focused pane, never replacing it. Replacing was a
       *  live-found deadlock: the browser evicted the very session whose permission card the user had to
       *  answer — and eviction destroys an agent's browser view mid-task (close is final for browsers).
       *  If the focused pane is empty, filling it is fine; with no room for another pane, the one
       *  beside it gives up its place. */
      async openItemBeside(itemId) {
        const reading = holdSpaceOfItem(itemId);
        if (reading) await reading;
        revealPanes();
        const view = viewNow();
        if (findLeafOfItem(view.layout, itemId)) { await get().openItem(itemId); return; }
        const layout = besideLayout(view.layout, get().focusedLeafId, itemId);
        const leaf = findLeafOfItem(layout, itemId);
        // Opened under a live pane focus, the new pane would be behind the focused one, invisible.
        set(writeView(revealing({ ...view, layout }, leaf?.id ?? null), { focusedLeafId: leaf?.id ?? get().focusedLeafId }));
        await persist();
      },
      async revealItem(itemId, spaceId) {
        const space = get().spaces.find((sp) => sp.id === spaceId);
        if (space && space.profileId !== get().activeProfileId) await get().selectProfile(space.profileId);
        if (!get().heldSpaces.includes(spaceId)) await holdSpace(spaceId);
        if (!get().items.some((i) => i.id === itemId)) return;
        await get().openItem(itemId);
      },
      async openInSidePane(sessionId, itemId, opts = {}) {
        const owner = await sideOwnerOf(sessionId);
        if (!owner) return false;
        // Read after the walk: it may have fetched, and the view is whatever it is now.
        return openInSidePaneOf(owner, itemId, opts);
      },
      async toggleSidePanes() {
        const layout = get().layout ?? emptyLayout();
        const panel = findPanel(layout);
        if (!panel) {
          // Nothing to show or hide: the toggle is the way to the side panel, as Codex's is to its
          // panel, so it opens one — on a new tab for the session the keyboard is working for, or the
          // first one on screen. With no session there is nothing for a tab to belong to.
          const owner = get().peekOwner();
          const leaf = owner ? findLeafOfItem(layout, owner) : null;
          if (!leaf) return;
          set({ focusedLeafId: leaf.id });
          await get().newTab();
          return;
        }
        const place = panelPlace(get()).kind;
        const hidden = place === "beside" || place === "full";
        // The keyboard does not stay in a panel that has just gone: it goes to the session whose tab
        // it was in. A panel filling the host gives the host back as it goes.
        const focused = get().focusedLeafId ? findLeaf(layout, get().focusedLeafId!) : null;
        const back = hidden && focused?.tabs ? columnOf(layout, focused.id)?.id ?? firstPaneLeaf(layout).id : null;
        if (place === "full") set(writeView({ ...viewNow(), zoomedLeafId: null }, back ? { focusedLeafId: back } : {}));
        // The panel put away takes the session's place with it: a window shows one or the other.
        set({ sidePanesHidden: hidden, ...(hidden ? { sessionHidden: false } : {}), ...(back ? { focusedLeafId: back } : {}) });
        // Brought back where there is no room beside the panes, it takes their place.
        if (!hidden) showPanelIfAside();
        await api.setSetting(SETTING_SIDE_PANES_HIDDEN, hidden);
        if (place === "full" || !hidden) await persist();
      },
      async toggleSessionPane() {
        if (get().sessionHidden) { set({ sessionHidden: false }); return; }
        const layout = get().layout;
        if (!layout || !findPanel(layout)) return;
        if (get().sidePanesHidden) await get().toggleSidePanes();
        if (panelPlace(get()).kind === "beside") set({ sessionHidden: true });
      },
      setViewRoom(room) {
        const cur = get().viewRoom;
        if (cur === room || (cur && room && cur.width === room.width && cur.height === room.height)) return;
        set({ viewRoom: room });
      },
      resizePanel(share, opts = {}) {
        const next = clampPanelShare(share);
        const view = viewNow();
        if (view.panelShare === next) { if (opts.commit) get().run(persist); return; }
        set(writeView({ ...view, panelShare: next }));
        if (!layoutHydrated) return;
        if (opts.commit) get().run(persist); else schedulePersist();
      },
      splitRefusal(dir, leafId) {
        return splitRefusal(get(), leafId === undefined ? get().focusedLeafId : leafId, dir, !get().sidebarCollapsed);
      },
      async moveTab(leafId, itemId, index, owner) {
        const layout = get().layout; if (!layout) return;
        const next = layoutMoveTab(layout, leafId, itemId, index, owner);
        set(writeLayout(next));
        await persist();
      },
      async pinTab(itemId, pinned) {
        const view = viewNow();
        const was = view.pinnedTabs ?? [];
        if (was.includes(itemId) === pinned) return;
        set(writeView({ ...view, pinnedTabs: pinned ? [...was, itemId] : was.filter((t) => t !== itemId) }));
        await persist();
      },
      async newTab(leafId = null, opts = {}) {
        const itemId = await openBrowserTab(leafId, undefined, { incognito: opts.incognito });
        if (itemId && opts.full) await zoomItemPane(itemId);
      },
      async openInIncognito(url) {
        await openBrowserTab(null, url, { incognito: true });
      },
      async openLinkInBrowser(url, opts) {
        await openBrowserTab(null, url, opts);
      },
      async openPageTab(browserId, url, opts) {
        const layout = get().layout;
        const opener = get().items.find((i) => i.kind === "browser" && i.refId === browserId);
        const leaf = layout && opener ? findLeafOfItem(layout, opener.id) : null;
        const itemId = await openBrowserTab(leaf?.id ?? null, url, { background: opts.background, quiet: !opts.focus, incognito: opts.incognito, onCreated: opts.onCreated });
        const showing = itemId && get().layout ? findLeafOfItem(get().layout!, itemId)?.itemId ?? null : null;
        if (itemId && opener && showing) openers.set(itemId, { opener: opener.id, showing });
      },
      peekOwner() {
        const layout = get().layout; if (!layout) return null;
        const items = get().items;
        const isSession = (id: string | null | undefined) => !!id && items.some((i) => i.id === id && i.kind === "session");
        // The keyboard in the panel: the session whose tab is showing. In a session's own pane: that one.
        const here = get().focusedLeafId ? sessionAt(get().focusedLeafId!) : null;
        if (here) return here;
        // Elsewhere — a terminal, a page, nothing: the first session on screen that is not a tab.
        return allItems(layout).find((id) => isSession(id) && !findLeafOfItem(layout, id)!.tabs) ?? null;
      },
      async peekSession(sessionId, spaceId = null) {
        if (!get().activeProfileId) return false;
        const where = get().sessionSpace[sessionId] ?? spaceId ?? get().activeSpaceId;
        if (!where) return false;
        const epoch = profileEpoch;
        if (inProfile(where) && !get().heldSpaces.includes(where)) {
          await holdSpace(where);
          if (epoch !== profileEpoch) return false;
        }
        // A sub-agent has one viewer, its lead's Agents tab: looking at it is opening it there.
        if (await revealLead(sessionId)) return true;
        // A session of this profile has its row once its space is read; another profile's is asked for.
        const item = inProfile(where)
          ? get().items.find((i) => i.kind === "session" && i.refId === sessionId)
          : (await api.listItems(where)).find((i) => i.kind === "session" && i.refId === sessionId);
        if (!item || epoch !== profileEpoch) return false;
        // On screen already: looking at it is going there.
        if (findLeafOfItem(get().layout ?? emptyLayout(), item.id) && get().peek?.item.id !== item.id) { await get().openItem(item.id); return true; }
        const owner = get().peekOwner();
        if (!owner) return false;
        // The row, held so the pane can draw it: another profile's is not in `sessions`.
        if (!get().sessions[sessionId]) {
          const row = await api.getSession(sessionId).catch(() => null);
          if (!row || epoch !== profileEpoch) return false;
          set({ sessions: { ...get().sessions, [row.id]: row }, sessionStatus: { ...get().sessionStatus, [row.id]: get().sessionStatus[row.id] ?? row.status },
            sessionSpace: { ...get().sessionSpace, [row.id]: row.spaceId } });
        }
        // One at a time: the last peek leaves first. Not persisted — there is nothing to save.
        const prior = get().peek;
        const view = prior ? withoutItem(viewNow(), prior.item.id) : viewNow();
        const layout = layoutOpenInSidePane(view.layout, owner, item.id);
        if (!layout) return false;
        const leaf = findLeafOfItem(layout, item.id)!;
        revealPanes();
        revealSidePanes();
        set(writeView(revealing({ ...view, layout }, leaf.id), { focusedLeafId: leaf.id, peek: { item, owner } }));
        showPanelIfAside();
        return true;
      },
      async openPeek() {
        const peek = get().peek; if (!peek) return;
        // The normal way in, as its row would open it: in the main view, in the place of the session
        // it was peeked beside — or, another profile's, with the window switched to that profile.
        await get().revealSession(peek.item.refId, peek.item.spaceId);
      },
      applyAgentPaneOpened(p) {
        // One at a time, in the order they were announced: an agent opening three browsers in a row
        // gets three tabs in that order, not whichever refresh happened to land first.
        const next = agentPanes.then(() => openAgentPane(p));
        agentPanes = next.catch(() => {});
        return next;
      },
      async openItemBesideQuiet(itemId) {
        const view = viewNow();
        // Already on screen: leave it — and the focus — entirely alone. openItem's "go there" focus
        // move is exactly the steal this variant exists to not perform.
        if (findLeafOfItem(view.layout, itemId)) return;
        // openItemBeside's placement, minus its focus move: the pane appears at the side while
        // focusedLeafId — and with it the composer the user is typing in — stays put.
        set(writeView({ ...view, layout: besideLayout(view.layout, get().focusedLeafId, itemId) }));
        await persist();
      },
      async openItem(itemId, leafId = null) {
        // A session open in a window of its own is in one place: its window comes forward instead.
        const asked = get().items.find((i) => i.id === itemId);
        if (asked?.kind === "session" && asked.refId !== get().windowSession && get().sessionWindows.includes(asked.refId)
          && await api.focusSessionWindow?.(asked.refId)) return;
        const reading = holdSpaceOfItem(itemId);
        if (reading) await reading;
        revealPanes(); // the row was clicked to be looked at — see `revealPanes`
        let view = viewNow();
        // Opening a session that is only being peeked at is the ordinary way in: the peek ends, and
        // it takes the main pane of the column it was peeked beside.
        let peekColumn: string | null = null;
        if (leafId === null && get().peek?.item.id === itemId) {
          const at = findLeafOfItem(view.layout, itemId);
          peekColumn = at ? columnOf(view.layout, at.id)?.id ?? null : null;
          view = withoutItem(view, itemId);
          set({ peek: null });
        }
        const current = view.layout;
        // Activation without an explicit target (a sidebar row, the palette, the pinned grid) of an item
        // already on screen means "go there": focus its pane, touch nothing, persist nothing.
        if (leafId === null) {
          const at = findLeafOfItem(current, itemId);
          if (at) {
            if (at.tabs) revealSidePanes();
            // A tab behind another: "go there" means bringing it to the front of its strip too.
            const fronted = at.itemId === itemId ? view : { ...view, layout: layoutOpen(current, at.id, itemId) };
            // …and a pane focus parked on ANOTHER leaf would swallow the move: the pane asked for is
            // not the one on screen. Only then is this a write at all.
            const revealed = revealing(fronted, at.id);
            if (revealed === view) { set({ focusedLeafId: at.id }); if (at.tabs) showPanelIfAside(); return; }
            set(writeView(revealed, { focusedLeafId: at.id }));
            if (at.tabs) showPanelIfAside();
            await persist();
            return;
          }
        }
        const target = leafId ? findLeaf(current, leafId) : null;
        const focused = get().focusedLeafId ? findLeaf(current, get().focusedLeafId!) : null;
        const item = get().items.find((i) => i.id === itemId);
        let layout: Layout;
        // Into a side pane, as a tab, when that is where it was dropped.
        if (target?.tabs) layout = layoutOpen(current, target.id, itemId);
        else if (target) layout = showInView(current, target.id, itemId);
        // A tool opened with the keyboard in a side pane joins it; a session always takes a main pane.
        else if (focused?.tabs && item?.kind !== "session") layout = layoutOpen(current, focused.id, itemId);
        else layout = showInView(current, peekColumn ?? get().focusedLeafId, itemId);
        const leaf = findLeafOfItem(layout, itemId);
        if (leaf?.tabs) revealSidePanes();
        set(writeView(revealing({ ...view, layout }, leaf?.id ?? null), { focusedLeafId: leaf?.id ?? null }));
        if (leaf?.tabs) showPanelIfAside();
        await persist();
      },
      async closeFromLayout(itemId, { keepPane = false } = {}) {
        // Closing is the one thing that ends a browser's view. An unmounting pane only releases it
        // (another pane may be about to show it), and this runs for every close path there is — the
        // panel bar's ×, ⌘W, the sidebar row, archive and delete.
        const closing = get().items.find((i) => i.id === itemId);
        if (closing?.kind === "browser") api.destroyBrowserView(closing.refId);
        // A turn's review is a look, not a setting: closing its pane ends it, so the next way in shows the checkout as it is.
        if (closing?.kind === "diff" && get().diffTurns[closing.refId]) get().closeTurnDiff(closing.refId);
        const opener = openers.get(itemId)?.opener;
        openers.delete(itemId);
        const view = viewNow();
        if (!findLeafOfItem(view.layout, itemId)) {
          // Only a tab of a side pane kept off screen: it leaves that, and the screen is untouched.
          if (get().offscreenBrowsers.includes(itemId)) set({ offscreenBrowsers: get().offscreenBrowsers.filter((id) => id !== itemId) });
          if (!Object.values(view.sidePanes).some((sp) => sp.tabs.includes(itemId))) return;
          const sidePanes: WindowView["sidePanes"] = {};
          for (const [owner, sp] of Object.entries(view.sidePanes)) {
            const tabs = sp.tabs.filter((t) => t !== itemId);
            if (tabs.length > 0) sidePanes[owner] = { tabs, itemId: tabs.includes(sp.itemId) ? sp.itemId : tabs[0]! };
          }
          set(writeView({ ...view, sidePanes }));
          await persist();
          return;
        }
        set(writeLayout(keepPane ? vacateItem(view.layout, itemId) : layoutClose(view.layout, itemId, opener)));
        await persist();
        // Closing the last pane lands in a fresh prompter, never the empty-state placeholder.
        // Deliberately scoped to this path: a prune also empties the view while taking deleted items
        // off it, and a server hiccup there must not manufacture sessions.
        if (!keepPane && allItems(get().layout ?? emptyLayout()).length === 0) await get().newSessionInstant();
      },
      /**
       * Drop a deliberately-empty pane out of the layout.
       *
       * Separate from `closeFromLayout`, which is keyed by ITEM: an empty leaf has no item to look it
       * up by, and every branch of that function — the browser view, the side pane kept off screen,
       * the fresh-prompter rescue — is about an item that was open. None of it applies to an empty box.
       *
       * No `newSessionInstant` rescue either, and that asymmetry is deliberate: closing the last
       * pane with something IN it lands you in a fresh prompter, because you were working. Dropping
       * the last empty box would then immediately put another box back, and the control would read
       * as broken. `closeLeaf` keeps one empty leaf when the tree would otherwise vanish, which is
       * the honest floor.
       */
      async closeEmptyPane(leafId) {
        const layout = layoutCloseLeaf(get().layout ?? emptyLayout(), leafId);
        set(writeLayout(layout, { focusedLeafId: focusIn(layout) }));
        await persist();
      },
      async closeInPane(leafId = null) {
        // A page covers the panes: the one this would act on is under it, out of sight.
        if (get().pageOverlay) return;
        const s = get();
        const intent = closeIntent(s.layout, leafId ?? s.focusedLeafId, (id) => (s.peek?.item.id === id ? s.peek.item : s.items.find((i) => i.id === id)));
        if (!intent) return;
        if (intent.kind === "empty") { await get().closeEmptyPane(intent.leafId); return; }
        // The pulse a session opened from a list takes, so a card holding the keyboard keeps it.
        if (intent.kind === "prompter") { set({ keyboardFor: { sessionId: intent.sessionId, n: (get().keyboardFor?.n ?? 0) + 1 } }); return; }
        await get().closeFromLayout(intent.itemId);
      },
      async deleteItem(itemId) {
        await get().closeFromLayout(itemId);
        // The old destructive close, minus the layout removal handled above.
        const it = get().items.find((i) => i.id === itemId);
        await api.deleteItem(itemId); // server closes the pty for terminal items
        const items = get().items.filter((i) => i.id !== itemId);
        // This path prunes `items` itself rather than going through refreshItems, so it owes the
        // back/forward trails the same prune: an item deleted here must leave no way back to it.
        set({ items, paneHistory: forgetNavItems(get().paneHistory, new Set(items.map((i) => i.id))) });
        // A session deleted takes the side pane it was keeping off screen with it.
        pruneOnScreen();
        if (it?.kind === "terminal") {
          api.disposeTerminal(it.refId);
          // The flag dies with the terminal, for the browser's reason: a reused id must start blank
          // rather than inherit a frame from the pty before it.
          const { [it.refId]: _td, ...terminalDriving } = get().terminalDriving;
          set({ terminalDriving });
        }
        if (it?.kind === "browser") {
          // The ticker and driving dot die with the browser — a reused id must start blank.
          const { [it.refId]: _ba, ...browserActions } = get().browserActions;
          const { [it.refId]: _bd, ...browserDriving } = get().browserDriving;
          set({ browserActions, browserDriving });
        }
        if (it?.kind === "machine") {
          // Same reason the browser's ticker is pruned: a reused id must not inherit the last
          // machine's dot, which would show a deleted machine as `running` in the sidebar.
          const { [it.refId]: _ms, ...machineState } = get().machineState;
          const { [it.refId]: _mg, ...machineGrab } = get().machineGrab;
          const { [it.refId]: _mp, ...machineImageProgress } = get().machineImageProgress;
          const { [it.refId]: _ms2, ...machineScale } = get().machineScale;
          set({ machineState, machineGrab, machineImageProgress, machineScale });
          getMachineHub().dispose(it.refId);
        }
        if (it?.kind === "session") {
          dropTranscript(it.refId); loading.delete(it.refId);
          // The server killed the pty with the session; drop the renderer half (xterm + scrollback) too.
          const termId = get().sessionTerminals[it.refId];
          if (termId) api.disposeTerminal(termId);
          const { [it.refId]: _st, ...sessionStatus } = get().sessionStatus; const { [it.refId]: _se, ...sessions } = get().sessions;
          const { [it.refId]: _dr, ...drafts } = get().drafts; const { [it.refId]: _sp, ...sessionSpace } = get().sessionSpace;
          const { [it.refId]: _ua, ...sessionUpdatedAt } = get().sessionUpdatedAt;
          const { [it.refId]: _aa, ...sessionActivityAt } = get().sessionActivityAt;
          const { [it.refId]: _as, ...allSessions } = get().allSessions;
          const { [it.refId]: _tid, ...sessionTerminals } = get().sessionTerminals;
          const { [it.refId]: _dk, ...sessionDock } = get().sessionDock;
          const { [it.refId]: _pr, ...planReturn } = get().planReturn;
          const { [it.refId]: _at, ...pendingAttachments } = get().pendingAttachments;
          const { [it.refId]: _dm, ...draftMentions } = get().draftMentions; // part of the draft, dropped with it
          const { [it.refId]: _de, ...draftElements } = get().draftElements; // likewise
          const { [it.refId]: _dsr, ...draftSessionRefs } = get().draftSessionRefs; // likewise
          const { [it.refId]: _dl, ...draftLinks } = get().draftLinks;
          const { [it.refId]: _drf, ...draftRefs } = get().draftRefs;
          const { [it.refId]: _dt, ...draftTabs } = get().draftTabs;
          const { [it.refId]: _ac, ...sessionActivity } = get().sessionActivity;
          const { [it.refId]: _pp, ...sessionPlanProgress } = get().sessionPlanProgress;
          set({ sessionStatus, sessions, drafts, pendingAttachments, draftMentions, draftElements, draftSessionRefs, draftLinks, draftRefs, draftTabs, planReturn, sessionSpace, sessionUpdatedAt, sessionActivityAt, allSessions, sessionTerminals, sessionDock, sessionActivity, sessionPlanProgress });
        }
      },
      async splitFocused(dir) {
        // A pane is never squeezed below its floor: with no room, the key and the menu bar — which
        // cannot draw the command unavailable, as the palette and the pane's menu do — say why.
        const why = get().splitRefusal(dir);
        if (why) { get().toast({ tone: "warning", text: why }); return; }
        const { layout, leafId } = splitEmptyInView(get().layout ?? emptyLayout(), get().focusedLeafId, dir);
        set(writeView(revealing({ ...viewNow(), layout }, leafId), { focusedLeafId: leafId }));
        await persist();
      },
      async splitNewSession(dir) {
        const why = get().splitRefusal(dir);
        if (why) { get().toast({ tone: "warning", text: why }); return; }
        const layout = get().layout ?? emptyLayout();
        const anchor = columnOf(layout, get().focusedLeafId) ?? primaryLeaves(layout)[0] ?? null;
        // The anchor pane's own space: a session from another space can share the view, and what is
        // opened beside a session belongs to that session's space.
        const sid = spaceFor(anchor?.itemId ? get().items.find((i) => i.id === anchor.itemId)?.spaceId : null);
        if (!sid) return get().splitFocused(dir);
        await get().newSessionInstant(anchor?.id ?? null, dir === "row" ? "right" : "bottom", sid);
      },
      async openItemAt(itemId, leafId, edge) {
        const reading = holdSpaceOfItem(itemId);
        if (reading) await reading;
        // Self-drop: the item already occupies the target leaf. Splitting would first close the item
        // (pruning that very leaf) and teleport it to the far side; replacing is a no-op anyway.
        const current = get().layout ?? emptyLayout();
        if (findLeafOfItem(current, itemId)?.id === leafId) return;
        const target = findLeaf(current, leafId);
        const isSession = get().items.some((i) => i.id === itemId && i.kind === "session");
        // On the panel a drop is a tab, its edges included — the panel is not a pane of the split. A
        // session is never a tab by a drop: it joins the split, at the right of the main panes.
        if (target?.tabs && !isSession) { revealPanes(); return get().openItem(itemId, leafId); }
        const at = target?.tabs ? topRightPane(current) : leafId;
        const side: DropEdge = target?.tabs ? "right" : edge;
        if (side === "center") { revealPanes(); return get().openItem(itemId, at); }
        // An edge opens it beside the pane it was dropped on, on that side — while there is room for
        // another pane; a drop with none is refused, and the toast says why.
        const why = get().splitRefusal(side === "top" || side === "bottom" ? "col" : "row", at);
        if (why) { get().toast({ tone: "warning", text: why }); return; }
        revealPanes(); // after the refusals: those move nothing, so they reveal nothing
        const layout = openBesideInView(current, at, itemId, side as BesideEdge);
        const leaf = findLeafOfItem(layout, itemId);
        set(writeView(revealing({ ...viewNow(), layout }, leaf?.id ?? null), { focusedLeafId: leaf?.id ?? null }));
        await persist();
      },
      focusLeaf(leafId) { set({ focusedLeafId: leafId }); },
      navigateInPane(itemId, view) {
        const leaf = findLeafOfItem(get().layout ?? emptyLayout(), itemId);
        if (!leaf) return;
        set({ paneHistory: pushNav(get().paneHistory, leaf.id, { itemId, view }) });
      },
      async stepPaneNav(leafId, delta) {
        const stepped = stepNav(get().paneHistory, leafId, delta);
        if (stepped === get().paneHistory) return; // nowhere to go — no layout write, nothing persisted
        const entry = navEntry(stepped, leafId)!;
        // Seat the cursor FIRST: writeView reconciles against whatever `paneHistory` holds, and with
        // the cursor already on `entry` it sees the leaf's new occupant as the stop it is standing on
        // and records nothing. Without this the step would push a duplicate and Back would stall.
        set({ paneHistory: stepped });
        const layout = layoutOpen(get().layout ?? emptyLayout(), leafId, entry.itemId);
        set(writeLayout(layout, { focusedLeafId: leafId }));
        applyNavView(entry);
        await persist();
      },
      keyboardTaken(n) { if (get().keyboardFor?.n === n) set({ keyboardFor: null }); },
      async revealPrompt(sessionId, spaceId, seq) {
        const landed = await get().revealSession(sessionId, spaceId);
        if (landed) set({ promptFor: { sessionId, seq, n: (get().promptFor?.n ?? 0) + 1 } });
        return landed;
      },
      promptTaken(n) { if (get().promptFor?.n === n) set({ promptFor: null }); },
      canStepWindow(delta) {
        if (delta < 0 && get().pageOverlay) return true;
        const known = new Set(get().spaces.map((s) => s.id));
        return stepTarget(get().windowTrail, delta, (stop) => known.has(stop.spaceId)) !== null;
      },
      async stepWindow(delta) {
        if (delta < 0 && get().pageOverlay) return get().goHome();
        const t = get().windowTrail;
        const known = new Set(get().spaces.map((s) => s.id));
        const i = stepTarget(t, delta, (stop) => known.has(stop.spaceId));
        if (i === null) return;
        const stop = t.stops[i]!;
        trailHeld++;
        try {
          set({ windowTrail: { stops: t.stops, index: i } });
          const space = get().spaces.find((sp) => sp.id === stop.spaceId);
          if (space && space.profileId !== get().activeProfileId) await get().selectProfile(space.profileId);
          // "Go there": the item's pane gets the keyboard, opened again if it has left the screen.
          const item = stop.itemId ? get().items.find((it) => it.id === stop.itemId && !it.archived) : undefined;
          if (item) await get().openItem(item.id);
          // An item since deleted or put away leaves its space to stand in for it.
          else if (stop.spaceId !== get().activeSpaceId) await get().selectSpace(stop.spaceId);
          // …and the keyboard with it, as an open from a list hands it over: coming back to a session
          // is coming back to typing in it.
          if (item?.kind === "session") set({ keyboardFor: { sessionId: item.refId, n: (get().keyboardFor?.n ?? 0) + 1 } });
        } finally {
          trailHeld--;
          // Where the step landed IS that stop now (`settleStop`): an item gone since must not fork the trail.
          const landed = here();
          if (landed) { const cur = get().windowTrail; const next = settleStop(cur, landed); if (next !== cur) set({ windowTrail: next }); }
        }
      },
      focusNeighbor(dir) {
        const { layout, focusedLeafId } = get();
        if (!layout || !focusedLeafId) return;
        const zoomed = get().view?.zoomedLeafId ?? null;
        const panel = findPanel(layout);
        const beside = panelPlace(get()).kind === "beside";
        // Under a pane focus the one pane and the panel beside it are all there is to move between.
        const next = !zoomed ? neighborLeafId(layout, focusedLeafId, dir)
          : panel && beside && dir === "right" && focusedLeafId === zoomed ? panel.id
          : panel && beside && dir === "left" && focusedLeafId === panel.id ? zoomed : null;
        // Not into a panel that is not drawn beside the panes: the keyboard would be somewhere nobody
        // can see.
        if (next && !(findLeaf(layout, next)?.tabs && !beside)) set({ focusedLeafId: next });
      },
      resizeSplit(splitId, sizes) {
        const l = get().layout; if (!l) return;
        const current = findSplitSizes(l, splitId);
        if (!current || sameSizes(current, sizes)) return;
        set(writeLayout(updateSizes(l, splitId, sizes)));
        if (layoutHydrated) schedulePersist(); // pre-hydration resizes are mount echoes, not user actions
      },
      equalizeSplit(splitId) {
        const l = get().layout; if (!l) return;
        const next = layoutEqualize(l, splitId);
        if (next === l) return; // already equal, or no such split — a double-click that changes nothing
        set(writeLayout(next));
        schedulePersist();
      },

      // ——— Pane focus ———
      zoomedLeafId() { return get().view?.zoomedLeafId ?? null; },
      /** Focus/unfocus never touch the layout — see contracts/view.ts. They still persist: a focused
       *  pane that came back split after a restart would read as the app forgetting, not as a
       *  transient view. */
      async focusPaneFull(leafId) {
        const view = get().view; if (!view) return;
        if (view.zoomedLeafId === leafId || !findLeaf(view.layout, leafId)) return;
        // Focus follows: the pane filling the screen is the one the keyboard should be in.
        set(writeView({ ...view, zoomedLeafId: leafId }, { focusedLeafId: leafId }));
        await persist();
      },
      async unfocusPane() {
        const view = get().view; if (!view || view.zoomedLeafId === null) return;
        set(writeView({ ...view, zoomedLeafId: null }));
        await persist();
      },
      async toggleFocusPane(leafId = null) {
        const view = get().view; if (!view) return;
        const target = leafId ?? get().focusedLeafId;
        if (!target) return;
        if (view.zoomedLeafId === target) await get().unfocusPane();
        else await get().focusPaneFull(target);
      },

      flushPersist: () => flushPersist(),
      applyConnectionState(state) {
        const prev = get().connectionState;
        if (prev === state) return;
        set({ connectionState: state });
        if (state !== "connected") return;
        // A turn that started while the socket was down was never heard to start, and one held from
        // before may since have ended and another begun: the Running clocks start over, unknown.
        set({ sessionTurnSince: {} });
        // The socket was down: change events were lost, so refetch what they would have delivered.
        get().run(() => Promise.all([get().refreshSpaces(), get().refreshItems(), get().refreshSessions(), get().refreshAllSessions()]));
        // openSession fetches events after each transcript's lastSeq — exactly the missed tail.
        for (const id of Object.keys(get().transcripts)) get().run(() => get().openSession(id));
        // …and the terminals, which are the same problem with a different cursor.
        api.resyncTerminals();
        // The delegation registry lives in the server's MEMORY, so it is the one thing here with no
        // table behind it: if the socket dropped because the server went away, every run being
        // mirrored died with it and no `delegation.changed` will ever say so. Both key sets, because
        // a run can have ENDED under a session being mirrored and BEGUN under one that was not.
        for (const id of new Set([...Object.keys(get().delegatedRuns), ...Object.keys(get().delegationGroups), ...Object.keys(get().transcripts)])) {
          get().run(() => get().refreshDelegatedRuns(id));
        }
        // The lists of sub-agents are tables, not a registry, so they survived — but every child that
        // began, settled or was collected while the socket was down went unannounced.
        for (const id of Object.keys(get().subagents)) get().run(() => get().refreshSubagents(id));
        // Realm Mobile's status, if anything here has read it: a phone added or a window closed while
        // the socket was down went unannounced, and a held pair request may be over.
        if (get().remote !== null || get().remoteError !== null) void get().refreshRemote();
        get().run(() => get().refreshTeammates());
      },
      // One overlay slot (U-M4/V-F5): sheets and the palette never stack — opening either closes the other.
      setKeybindings(rules) { set({ keybindings: rules }); },
      async saveScript(spaceId, script) { await api.saveScript(spaceId, script); await get().refreshScripts(spaceId); },
      async removeScript(spaceId, id) { await api.removeScript(spaceId, id); await get().refreshScripts(spaceId); },
      async reorderScripts(spaceId, ids) { await api.reorderScripts(spaceId, ids); await get().refreshScripts(spaceId); },
      setPaletteOpen(open, mode = "all") {
        set(open ? { paletteOpen: true, paletteMode: mode, spacesOpen: false, sheet: null } : { paletteOpen: false, paletteMode: "all" });
      },
      async findInDocuments() {
        // ⌘P from inside ⌘⇧P's field is the same question put to the other surface, so that one goes.
        if (get().paletteOpen) get().setPaletteOpen(false);
        const s = get();
        const focused = itemIdOfLeaf(s.layout, s.focusedLeafId);
        const here = focused ? s.items.find((i) => i.id === focused) : undefined;
        let opened: { documentsId: string; itemId: string } | null;
        if (here?.kind === "documents") opened = { documentsId: here.refId, itemId: here.id };
        else {
          // The session the keyboard is in, the one the focused side pane serves, or the first one on
          // screen — `peekOwner`'s answer, which is also where its side pane's Documents opens.
          const owner = s.peekOwner();
          const ownerItem = owner ? s.items.find((i) => i.id === owner) : undefined;
          const session = ownerItem ? s.sessions[ownerItem.refId] : undefined;
          opened = session
            ? await get().openDocuments(session.environmentId, null, { sessionId: session.id })
            : await get().openDocuments(null, null, true);
        }
        if (opened) set({ documentsAsk: { documentsId: opened.documentsId, seq: ++documentsAskSeq, search: true } });
      },
      takeDocumentsAsk(seq) {
        if (get().documentsAsk?.seq === seq) set({ documentsAsk: null });
      },
      async openFromNewTab(itemId, tool) {
        // The blank tab's own space: what opens in its place belongs where the tab did.
        const sid = get().items.find((i) => i.id === itemId)?.spaceId ?? get().activeSpaceId; if (!sid) return;
        // The session the blank tab is for, whose checkout the tool opens on. A browser that is a pane
        // of its own serves nobody, and the space's primary checkout is the server's default.
        const at = findLeafOfItem(get().layout ?? emptyLayout(), itemId);
        const owner = at?.tabs ? tabOwner(at, itemId) : undefined;
        const ownerItem = owner ? get().items.find((i) => i.id === owner) : undefined;
        const session = ownerItem?.kind === "session" ? get().sessions[ownerItem.refId] : undefined;
        // A session's sub-agents are that session's or nobody's: a tab serving none has no Agents row.
        if (tool === "agents" && !session) return;
        const made = tool === "agents" ? await api.agentsTab(session!.id)
          : tool === "terminal" ? await api.createTerminal(sid, session?.cwd)
          : tool === "documents" ? await api.createDocuments(sid, session?.environmentId)
          : tool === "simulator" ? await api.createSimulator(sid, "Simulator")
          : tool === "viewer" ? { itemId: (await api.createItem(sid, "viewer", "App", newId())).id }
          : await api.createMachine(sid, "New machine");
        await replaceNewTab(sid, itemId, made.itemId);
      },
      // Same one-slot rule the palette and the sheets keep: two overlays are never on screen at once.
      setSpacesOpen(open) { set(open ? { spacesOpen: true, paletteOpen: false, sheet: null } : { spacesOpen: false }); },
      openSheet(sheet) { set({ sheet, paletteOpen: false, spacesOpen: false }); },
      async loadHosts() {
        void get().loadComputerDrivers().catch(() => {});
        set({ hosts: await api.listHosts() });
      },
      // The list changes only with the server's build and its environment, so one read is enough.
      async loadComputerDrivers() {
        if (get().computerDrivers === null) set({ computerDrivers: await api.computerDrivers() });
      },
      applyComputerSetup(setup) { set({ computerSetups: { ...get().computerSetups, [setup.hostId]: setup } }); },
      applySessionHeld(sessionId, held) { set({ sessionHeld: { ...get().sessionHeld, [sessionId]: held } }); },
      async loadSessionHeld(sessionId) {
        const held = await api.sessionHeld(sessionId);
        if (held) get().applySessionHeld(sessionId, held);
      },
      listSshHosts: () => api.computerSshHosts(),
      checkComputer: (ssh, hostKeys) => api.computerCheck(ssh, hostKeys),
      async loadComputerSetup(id) { get().applyComputerSetup(await api.computerSetupGet(id)); },
      async addExistingComputer(input) {
        const setup = await api.computerAdd({ ...input, spaceId: get().activeSpaceId });
        get().applyComputerSetup(setup);
        return setup.hostId;
      },
      async retryComputerSetup(id, from) { get().applyComputerSetup(await api.computerSetup(id, from)); },
      async openComputerLog(id) {
        const { path } = await api.computerLog(id);
        set({ sheet: null });
        await get().openDocumentPath(path);
      },
      readComputer: (id, ask) => api.computerState(id, ask),
      async powerComputer(id, to) {
        const state = await (to === "start" ? api.computerStart(id) : api.computerStop(id));
        await get().loadCloud();
        return state;
      },
      async editComputer(id, edit) {
        const state = await api.computerEdit(id, edit);
        await Promise.all([get().loadCloud(), get().loadHosts()]);
        return state;
      },
      computerPreviews: async (id) => (await api.cloudPreviews(id)).previews,
      addComputerPreview: async (id, preview) => (await api.cloudAddPreview(id, preview)).previews,
      removeComputerPreview: async (id, name) => (await api.cloudRemovePreview(id, name)).previews,
      async removeComputer(id) {
        try {
          await api.computerRemove(id);
          set({ sheet: null });
        } finally {
          await Promise.all([get().loadCloud(), get().loadHosts()]);
        }
      },
      checkHostKey: (id) => api.computerHostKeyCheck(id),
      async trustHostKey(id, keys) {
        await api.computerHostKeyTrust(id, keys);
        await Promise.all([get().loadHosts(), get().loadComputerSetup(id)]);
      },
      async updateComputer(id, from) { get().applyComputerSetup(await api.computerUpdate(id, from)); },
      async loadHostProjects(hostId) {
        const { projects } = await api.computerProjects(hostId);
        set({ hostProjects: { ...get().hostProjects, [hostId]: projects } });
      },
      listComputerAgents: (hostId) => api.computerAgents(hostId),
      async loadCloneSource(sessionId) {
        const source = await api.computerCloneSource(sessionId);
        set({ cloneSources: { ...get().cloneSources, [sessionId]: source } });
      },
      async pickSessionHost(sessionId, hostId) {
        const host = get().hosts.find((h) => h.id === hostId);
        if (host && host.kind !== "mac") {
          const realm = await api.computerVersion(hostId);
          if (realm.fit === "older" || realm.fit === "update-mac") {
            get().openSheet({ kind: "computer-older", sessionId, hostId, name: host.name, realm });
            return;
          }
        }
        await get().setSessionHost(sessionId, hostId, null);
      },
      async setSessionHost(sessionId, hostId, project) {
        mergeSession(await api.setSessionHost(sessionId, hostId, project));
      },
      async cloneOnComputer(sessionId, hostId, url, branch) {
        const spaceId = get().sessions[sessionId]?.spaceId; if (!spaceId) return;
        const project = await api.computerClone(hostId, spaceId, url, branch);
        await get().setSessionHost(sessionId, hostId, project);
        await get().loadHostProjects(hostId);
      },
      async signInOnComputer(hostId, what) {
        const sid = get().activeSpaceId; if (!sid) return;
        const { itemId } = await api.computerSignIn(hostId, sid, what);
        set({ sheet: null });
        await adoptItem(sid, itemId, null);
      },
      async updateComputerFor(sessionId, hostId, name) {
        get().applyComputerSetup(await api.computerUpdate(hostId));
        await get().setSessionHost(sessionId, hostId, null);
        get().openSheet({ kind: "add-computer", hostId, name });
      },
      closeSheet() { set({ sheet: null }); },
      // Reference-stable: an unchanged rect never produces a new array, so the popover/palette/
      // sheet subscribers only re-place on real movement, not on every rAF echo.
      setBrowserRect(itemId, rect) {
        const cur = get().browserRects;
        const idx = cur.findIndex((b) => b.itemId === itemId);
        if (!rect) {
          if (idx !== -1) set({ browserRects: cur.filter((b) => b.itemId !== itemId) });
          return;
        }
        const prev = cur[idx];
        if (prev && prev.x === rect.x && prev.y === rect.y && prev.width === rect.width && prev.height === rect.height) return;
        const next: BrowserRect = { itemId, x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        set({ browserRects: idx === -1 ? [...cur, next] : cur.map((b, i) => (i === idx ? next : b)) });
      },
      openModalLayer() {
        set({ modalLayers: get().modalLayers + 1 });
        let open = true;
        return () => { if (open) { open = false; set({ modalLayers: get().modalLayers - 1 }); } };
      },
      applyBrowserAction({ browserId, text, ok, ts }) {
        const cur = get().browserActions[browserId] ?? [];
        const next = [...cur, { text, ok, ts }].slice(-BROWSER_ACTIONS_MAX);
        set({ browserActions: { ...get().browserActions, [browserId]: next } });
      },
      /** The no-churn guard `applyBrowserDriving` makes, for the same reason: a relay that reports the
       *  same size twice must not repaint every sidebar row that carries a dot. */
      applyMachineImageProgress(next) {
        // A finished download leaves the map rather than sitting at 100%: the pane's body is chosen
        // by what is true NOW, and a completed entry would keep it on the download screen while the
        // guest booted behind it.
        if (next.done && !next.error) {
          const { [next.machineId]: _p, ...rest } = get().machineImageProgress;
          set({ machineImageProgress: rest });
          return;
        }
        set({ machineImageProgress: { ...get().machineImageProgress, [next.machineId]: next } });
      },
      setMachineScale(machineId, mode) {
        if (mode === "fit") {
          const { [machineId]: _s, ...rest } = get().machineScale;
          set({ machineScale: rest });
          return;
        }
        set({ machineScale: { ...get().machineScale, [machineId]: mode } });
      },
      setMachineGrab(machineId, on) {
        const cur = get().machineGrab;
        if ((cur[machineId] === true) === on) return;
        if (on) { set({ machineGrab: { ...cur, [machineId]: true } }); return; }
        const { [machineId]: _g, ...rest } = cur;
        set({ machineGrab: rest });
      },
      applyGoalChanged({ sessionId, goal }) {
        const cur = get().goals;
        if (!goal) {
          if (!(sessionId in cur)) return;
          const { [sessionId]: _gone, ...rest } = cur;
          set({ goals: rest });
          return;
        }
        const prev = cur[sessionId];
        // The no-churn guard the other live maps have: a settle publishes the turn count, and a
        // prompter strip must not re-render for a figure that did not move.
        if (prev && prev.status === goal.status && prev.objective === goal.objective && prev.turns === goal.turns
          && prev.tokensUsed === goal.tokensUsed && prev.tokenBudget === goal.tokenBudget && prev.note === goal.note) return;
        set({ goals: { ...cur, [sessionId]: goal } });
      },
      async refreshGoal(sessionId) {
        // A pane mounting onto a session whose goal was set last week has missed every event that
        // ever carried it — the same seeding the simulator pane does, for the same reason.
        const { goal } = await api.goalGet(sessionId);
        get().applyGoalChanged({ sessionId, goal });
      },
      async startGoal(sessionId, objective, tokenBudget = null) {
        const { goal } = await api.goalStart(sessionId, objective, tokenBudget);
        get().applyGoalChanged({ sessionId, goal });
        const { [sessionId]: _started, ...goalArmed } = get().goalArmed;
        set({ goalArmed });
      },
      async setGoalStatus(sessionId, status, note = null) {
        const { goal } = await api.goalSet(sessionId, status, note);
        get().applyGoalChanged({ sessionId, goal });
      },
      async resumeGoal(sessionId) {
        const { goal } = await api.goalResume(sessionId);
        get().applyGoalChanged({ sessionId, goal });
      },
      async clearGoal(sessionId) {
        await api.goalClear(sessionId);
        get().applyGoalChanged({ sessionId, goal: null });
      },
      applySimulatorState(next) {
        const cur = get().simulatorState[next.simulatorId];
        // `machine.status`' no-churn guard: an identical state is not a reason to repaint a pane
        // that is already showing a live stream.
        if (cur && cur.status === next.status && cur.streamUrl === next.streamUrl && cur.wsUrl === next.wsUrl
          && cur.error === next.error && cur.screen?.width === next.screen?.width
          && cur.screen?.height === next.screen?.height && cur.screen?.orientation === next.screen?.orientation
          && (cur.stills ?? null) === (next.stills ?? null)) return;
        set({ simulatorState: { ...get().simulatorState, [next.simulatorId]: next } });
      },
      applyMachineState(next) {
        const cur = get().machineState[next.machineId];
        if (cur && cur.status === next.status && cur.wsUrl === next.wsUrl && cur.width === next.width
          && cur.height === next.height && cur.error === next.error) return;
        set({ machineState: { ...get().machineState, [next.machineId]: next } });
      },
      applyBrowserDriving({ browserId, driving }) {
        const cur = get().browserDriving;
        if (driving) { set({ browserDriving: { ...cur, [browserId]: true } }); return; }
        if (!(browserId in cur)) return; // clearing what was never set: no churn
        const { [browserId]: _gone, ...rest } = cur;
        set({ browserDriving: rest });
      },
      applyTerminalDriving({ terminalId, driving }) {
        const cur = get().terminalDriving;
        if (driving) { set({ terminalDriving: { ...cur, [terminalId]: true } }); return; }
        if (!(terminalId in cur)) return; // same no-churn guard, same reason
        const { [terminalId]: _gone, ...rest } = cur;
        set({ terminalDriving: rest });
      },
      async refreshSessions(spaceId = null) {
        const ids = spaceId ? (inProfile(spaceId) ? [spaceId] : []) : heldSpaceIds();
        const epoch = profileEpoch;
        const lists = await Promise.all(ids.map(async (sid) => [sid, await api.listSessions(sid)] as const));
        if (epoch !== profileEpoch) return;
        const fresh = lists.filter(([sid]) => inProfile(sid));
        const replaced = new Set(fresh.map(([sid]) => sid));
        // Each refreshed space's rows are rebuilt from its list, and its statuses with them — a deleted
        // session's disappears. Every other space's rows, and their statuses, stay as they were.
        const sessions: Record<string, Session> = {};
        const sessionStatus = { ...get().sessionStatus };
        for (const [id, se] of Object.entries(get().sessions)) {
          if (replaced.has(se.spaceId)) delete sessionStatus[id];
          else sessions[id] = se;
        }
        const sessionSpace = { ...get().sessionSpace };
        const sessionUpdatedAt = { ...get().sessionUpdatedAt };
        const sessionActivityAt = { ...get().sessionActivityAt };
        const sessionTurnSince = { ...get().sessionTurnSince };
        const rows: Record<string, Session> = {};
        for (const [, list] of fresh) {
          for (const se of list) {
            rows[se.id] = se; sessions[se.id] = se; sessionStatus[se.id] = se.status; sessionSpace[se.id] = se.spaceId; sessionUpdatedAt[se.id] = se.updatedAt;
            sessionActivityAt[se.id] = Math.max(sessionActivityAt[se.id] ?? 0, se.activityAt);
            turnSinceOf(sessionTurnSince, se);
          }
        }
        set({ sessions: keepHeldSessions(sessions), sessionStatus, sessionSpace, sessionUpdatedAt, sessionActivityAt, sessionTurnSince, allSessions: { ...get().allSessions, ...rows } });
      },
      listAllSessions(profileId = null) { return api.listAllSessions(profileId); },
      async refreshAllSessions() {
        const all = await api.listAllSessions();
        // The list is the truth for existence and mapping; server-persisted statuses are fresh (they
        // are written before each session.status broadcast), so they simply overwrite.
        const sessionSpace: Record<string, string> = {}; const sessionStatus: Record<string, SessionStatus> = {};
        const sessionUpdatedAt: Record<string, number> = {}; const allSessions: Record<string, SessionListRow> = {};
        const sessionActivityAt: Record<string, number> = {};
        const held = get().sessionTurnSince; const sessionTurnSince: Record<string, number> = {};
        // A running session's checklist written before this window heard it, unless a newer one was.
        const sessionPlanProgress = { ...get().sessionPlanProgress };
        for (const s of all) {
          sessionSpace[s.id] = s.spaceId; sessionStatus[s.id] = s.status; sessionUpdatedAt[s.id] = s.updatedAt; allSessions[s.id] = s;
          sessionActivityAt[s.id] = Math.max(get().sessionActivityAt[s.id] ?? 0, s.activityAt);
          if (held[s.id] !== undefined) sessionTurnSince[s.id] = held[s.id]!;
          turnSinceOf(sessionTurnSince, s);
          if (s.progress && s.progress.seq > (sessionPlanProgress[s.id]?.seq ?? 0)) sessionPlanProgress[s.id] = s.progress;
        }
        set({ sessionSpace, sessionStatus, sessionUpdatedAt, sessionActivityAt, sessionTurnSince, allSessions, sessionPlanProgress });
      },
      async loadSession(id) {
        const held = get().sessions[id];
        if (held) return held;
        const row = await api.getSession(id).catch(() => null);
        if (row && !get().sessions[id]) mergeSession(row);
        return get().sessions[id] ?? row;
      },
      async jumpToPermission(sessionId = null) {
        const spaceOf = (id: string) => get().sessionSpace[id] ?? get().sessions[id]?.spaceId ?? null;
        // Two callers with two different amounts of knowledge. The palette's "Respond to pending
        // permission" names nothing and has to CHOOSE: one in the current space first, so answering a
        // question does not drag the user out of the space they are working in. A permission
        // notification names its own session and skips the choice entirely — including when that
        // session is no longer waiting, because a row whose question was answered in another window
        // still belongs on its own pane rather than on whichever session happens to be waiting now.
        const waiting = Object.entries(get().sessionStatus).filter(([, st]) => st === "waiting_permission").map(([id]) => id);
        const active = get().activeSpaceId;
        // The current space first, then the window's profile, and only then another profile's.
        const sid = sessionId ?? waiting.find((id) => spaceOf(id) === active) ?? waiting.find((id) => inProfile(spaceOf(id))) ?? waiting[0] ?? null;
        if (!sid) return false;
        // Landing the pane in the FOCUSED leaf is what surfaces the card: Transcript autofocuses the
        // first pending permission of a focused pane (U-H4). There is nothing further to open.
        return get().revealSession(sid, spaceOf(sid));
      },
      async openSession(id, opts) {
        // A read of this log's end already on its way is waited for rather than made twice.
        const ahead = prefetching.get(id);
        if (ahead) await ahead;
        if (loading.has(id)) return opts?.join ? reading.get(id) : undefined;
        loading.set(id, []);
        let done!: () => void, fail!: (e: unknown) => void;
        const opening = new Promise<void>((resolve, reject) => { done = resolve; fail = reject; });
        opening.catch(() => {}); // nobody may have joined it
        reading.set(id, opening);
        // Buffered deltas are discarded rather than replayed onto the transcript this rebuilds: the
        // fetch re-derives it from persisted events and the reply streaming now, which is the same
        // text those deltas were spelling out.
        pendingDeltas.delete(id);
        // How much of the tail is still to read in front of what the first paint drew.
        let fill = 0;
        try {
          /* A log end read ahead of the click is drawn now, before anything is asked of the server,
             unless the log has since been cut back past it. The read below then goes on from where
             it stops, as a catch-up does. */
          const row0 = get().sessions[id] ?? get().allSessions[id];
          const cached = get().transcripts[id] ? undefined : tails.take(id);
          const early = cached && (!row0 || (cached.events.at(-1)?.seq ?? 0) <= sessionCounts(get(), id).last) ? cached : undefined;
          if (early) foldRead(id, early, [], early.earlier);
          const held = get().transcripts[id];
          const prev = held ?? { lastSeq: 0, t: emptyTranscript() };
          const fetchAll = async () => {
            const all: StoredSessionEvent[] = []; let after = prev.lastSeq;
            for (;;) {
              const page = await api.sessionEvents(id, after, EVENTS_PAGE);
              all.push(...page);
              if (page.length < EVENTS_PAGE || !loading.has(id)) return all;
              after = page.at(-1)!.seq;
            }
          };
          /* A first open reads from the END (`readTail`). A catch-up (a reconnect, a reopen, an open
             drawn from a read ahead) reads forward from what is already held. */
          const [session, read] = await Promise.all([get().sessions[id] ? null : api.getSession(id),
            held ? fetchAll().then((events): TailRead => ({ events, earlier: null, carried: [] })) : readTail(id)]);
          // After the log, so the text a reply has streamed so far — in no stored event yet — picks
          // up where the log stops. Without it a window reloaded mid-turn starts the reply mid-sentence.
          // A session at rest is streaming nothing, and asking would cost a second round trip after
          // the log's. Read as nothing yet, `withStreamed` applies every event that arrived meanwhile.
          const status = get().sessionStatus[id];
          const streaming = status === "idle" || status === "ended" || status === "error" ? { seq: -1, message: null } : await api.sessionStreaming(id);
          if (!loading.has(id)) return; // item closed mid-fetch
          if (session) mergeSession(session);
          refreshGitFor(id); // opening a session refreshes its cwd's git context
          // …and its space's skills library — what the prompter's @ list reads. For every agent: one
          // that cannot be handed skills still gets @Mac, by its instructions, and the list filters
          // the other skills out by agent itself (SessionPane's `mentionSkills`).
          const opened = get().sessions[id];
          if (opened) get().run(() => get().refreshSkills(opened.spaceId));
        /* Unconditional, unlike skills: a user command expands to TEXT in the draft, so it works the
           same for every agent kind — there is no injection the agent has to support. */
        if (opened) get().run(() => get().refreshCommands(id));
        if (opened) get().run(() => get().refreshScripts(opened.spaceId));
          foldRead(id, read, withStreamed(id, loading.get(id) ?? [], streaming), early ? early.earlier : read.earlier);
          if (early || !held) fill = TAIL_EVENTS - (early ?? read).events.length;
        } catch (e) {
          fail(e);
          throw e;
        } finally {
          loading.delete(id);
          if (reading.get(id) === opening) reading.delete(id);
          done();
        }
        // Read with nothing holding it (a store action reading a log to act on it), it starts its grace.
        if (!retention.isHeld(id)) sweepTranscripts();
        // The rest of the tail, read in front of the end already on screen.
        if (fill > 0) fillTail(id, fill);
      },
      holdTranscripts(ids) {
        for (const id of ids) retention.hold(id);
        let held = true;
        return () => {
          if (!held) return;
          held = false;
          const now = Date.now();
          for (const id of ids) retention.release(id, now);
          /* Not swept here: a component whose ids change lets go of the old set and holds the new one in
             the same commit, and a sweep between the two would drop past the cap the ones it holds again. */
          if (sweepTimer) clearTimeout(sweepTimer);
          sweepTimer = setTimeout(sweepTranscripts, 0);
        };
      },
      prefetchSession(id) {
        if (get().transcripts[id] || loading.has(id) || prefetching.has(id) || tails.has(id)) return;
        // A running log outgrows its read before the click: there is nothing to gain from one.
        const status = get().sessionStatus[id] ?? get().sessions[id]?.status;
        if (status === "running" || status === "waiting_permission") return;
        const read = readTailAhead(id)
          .then((tail) => { if (tail && !get().transcripts[id] && !loading.has(id)) tails.put(id, tail); }, () => {})
          .finally(() => prefetching.delete(id));
        prefetching.set(id, read);
      },
      loadEarlierEvents(id) { return readEarlier(id, EARLIER_EVENTS); },
      async loadEventsThrough(id, seq) {
        for (;;) {
          const from = get().transcripts[id]?.t.earlier?.from;
          if (from === undefined || from <= seq) return;
          await get().loadEarlierEvents(id);
          // A read that changed nothing (the transcript was dropped or replaced) must not spin.
          if (get().transcripts[id]?.t.earlier?.from === from) return;
        }
      },
      loadEarlierAgents(id) {
        const t = get().transcripts[id]?.t;
        if (!t?.earlier || t.earlierAgents) return Promise.resolve();
        const from = t.earlier.from;
        // An open moves `from` back as it reads the rest of the tail in front of its first page; a read
        // before the old one answers for a stretch the transcript now holds, and is not joined.
        const key = `${id}:${from}`;
        const inFlight = loadingEarlierAgents.get(key);
        if (inFlight) return inFlight;
        const load = (async () => {
          try {
            const events = await api.sessionHarnessAgents(id, from);
            const cur = get().transcripts[id];
            // Closed, reopened or read further back meanwhile: what was read is not what lies before it.
            if (!cur || cur.t.earlier?.from !== from || cur.t.earlierAgents) return;
            const read = reduceAll(events.map((e) => e.event));
            setTranscript(id, { ...cur, t: { ...cur.t, earlierAgents: read.blocks.filter((b): b is ToolBlock => b.kind === "tool") } });
          } finally { loadingEarlierAgents.delete(key); }
        })();
        loadingEarlierAgents.set(key, load);
        return load;
      },
      applySessionEvent(ev) {
        /* The activity line and checklist progress are derived before the transcript's early
           returns so a lead can show what its sub-agents are doing while their transcripts are closed.
           Carried as a patch rather than written on the spot so it can ride along with whatever write
           this event was already going to make. A `set` of its own would have been a second store
           notification per event per streaming session — the cost `flushSessionDeltas` exists to
           avoid, reintroduced one line above it. `assistant_delta` is not an activity case at all,
           so the streaming path stays exactly as cheap as it was. */
        const doing = activityOf(ev.event);
        const activity = doing ? { sessionActivity: { ...get().sessionActivity, [ev.sessionId]: doing } } : undefined;
        const plan = !ev.ephemeral && ev.seq > 0 ? planProgressOf(ev.event, ev.seq) : undefined;
        const progress = plan && plan.seq > (get().sessionPlanProgress[ev.sessionId]?.seq ?? 0)
          ? { sessionPlanProgress: { ...get().sessionPlanProgress, [ev.sessionId]: plan } }
          : undefined;
        /* …and the log's new length, for the rows that describe this session — another profile's as
           much as this one's (`logGrew`). Carried the same way, for the same reason. */
        /* Watching a transcript move IS reading it: the focused pane's read mark moves with its log in
           this same write, as `markSessionSeen` would move it a moment later. As two writes, the
           session being watched went unread and read again on every event, and the rows the sidebar
           derives from were rewritten twice per event of the very session on screen. */
        const held = get().transcripts[ev.sessionId];
        const reads = !ev.ephemeral && ev.seq > 0 && !loading.has(ev.sessionId) && held !== undefined && ev.seq > held.lastSeq && isFocusedSession(ev.sessionId) && !heldUnread.has(ev.sessionId);
        const grew = !ev.ephemeral && ev.seq > 0 ? logGrew(ev.sessionId, ev.seq, reads) : undefined;
        /* …and, for a prompt or a reply, the session's activity: the conversation moved, so its row
           comes up — the server's `persist` keeps the same rule. */
        const spoke = !ev.ephemeral && (ev.event.type === "user_message" || ev.event.type === "assistant_text")
          ? movedAt(ev.sessionId, ev.event.ts) : undefined;
        const also = activity || progress || grew || spoke ? { ...grew, ...activity, ...progress, ...spoke } : undefined;
        /* An auth failure the server has already re-probed and given up on. Re-read the agents here
           too, and before the transcript returns below, because the answer is about the CLI rather
           than about this session: a signed-out `claude` is signed out for every pane, including the
           ones nobody has opened. What it buys is the prompter — `agentAvailability` turns a probe
           that says `loggedIn: false` into the card holding the login command, and until the store's
           copy of the probe is refreshed the prompter goes on offering a text box that will fail the
           next message the same way. The forced call collapses across sessions (`probeAgents`), so
           four panes failing together still spawn one probe. */
        if (ev.event.type === "error" && ev.event.payload.failure === "auth") {
          void get().run(() => get().probeAgents(true));
        }
        /* A harness just said whether a model can run fast mode, or which model it runs un-pinned,
           and the server has already filed it (it writes before it broadcasts). Re-read here, before
           the returns below, because the answer is wanted by sessions that have not STARTED: the next
           one on this model offers the switch, and ticks its CLI's default, only if this copy has heard. */
        if (ev.event.type === "init" && (ev.event.payload.supportsFastMode !== undefined || ev.event.payload.fastModeModels || ev.event.payload.effortModels
          || get().sessions[ev.sessionId]?.model === null)) {
          void get().run(() => get().refreshFastSupport());
        }
        /* The session changed agents — a failover's handoff, or a switch made in another window. The
           row is what the prompter's chip reads, and the event is the only word of it this window gets. */
        if (ev.event.type === "handoff" && !ev.ephemeral) {
          void get().run(async () => { const row = await api.getSession(ev.sessionId); if (get().sessions[row.id]) mergeSession(row); });
        }
        const type = ev.event.type;
        if (type === "moved") void get().run(() => settleMove(ev.sessionId));
        /** This event makes no other write: the line, and the log's length, are the whole of it. */
        const lineOnly = () => { if (also) set(also); };
        const buf = loading.get(ev.sessionId);
        if (buf) { lineOnly(); buf.push(ev); return; } // deltas too: `withStreamed` decides which the read already holds
        const cur = get().transcripts[ev.sessionId];
        // Not opened yet: openSession fetches everything later, and a log end read ahead of it is
        // behind now.
        if (!cur) { lineOnly(); if (!ev.ephemeral) tails.delete(ev.sessionId); return; }
        // Deltas are buffered and land a frame later; see `pendingDeltas`.
        if (ev.ephemeral) { lineOnly(); if (ev.event.type === "assistant_delta") queueDelta(ev.sessionId, ev.event.payload.messageId, ev.event.payload.delta, ev.event.payload.at, ev.event.ts); return; }
        if (ev.seq <= cur.lastSeq) { lineOnly(); return; }
        // A persisted event is ordered AFTER the deltas still waiting, so it folds them into its own
        // write rather than racing the frame that would have applied them.
        setTranscript(ev.sessionId, { lastSeq: ev.seq, t: reduceTranscript(drainInto(ev.sessionId, cur.t), ev.event, false, ev.seq) }, also);
        // Watching a transcript move IS reading it. Same predicate the notifications auto-read uses —
        // this session is the focused pane — because "which pane has the keyboard" is the only thing
        // the renderer actually knows about attention. A pane in the background, or restored behind
        // another one at launch, keeps its dot.
        if (reads && (get().sessions[ev.sessionId] ?? get().allSessions[ev.sessionId])) queueRead(ev.sessionId, ev.seq, type === "user_message" || type === "status");
      },
      flushSessionDeltas() {
        if (pendingDeltas.size === 0) return;
        // One `set` for every streaming session at once: with several agents running, the alternative
        // is a store notification (and so a render of every subscribed pane) per session per frame.
        const next = { ...get().transcripts };
        let wrote = false;
        for (const sessionId of [...pendingDeltas.keys()]) {
          const cur = next[sessionId];
          if (!cur) { pendingDeltas.delete(sessionId); continue; } // closed while its deltas waited
          next[sessionId] = { lastSeq: cur.lastSeq, t: drainInto(sessionId, cur.t) };
          wrote = true;
        }
        if (wrote) set({ transcripts: next });
      },
      applySessionStatus(sessionId, status) {
        const prev = get().sessionStatus[sessionId];
        const s = get().sessions[sessionId];
        set({ sessionStatus: { ...get().sessionStatus, [sessionId]: status },
          ...(s ? { sessions: { ...get().sessions, [sessionId]: { ...s, status } } } : {}) });
        // A broadcast for a session we can't place (created in another window/space since the last
        // list): fetch the map so its space can wear the badge.
        if (!get().sessionSpace[sessionId]) get().run(() => get().refreshAllSessions());
        /* A status change is the session MOVING, and the activity sort has no other way to learn it:
           this path patches the status locally rather than refetching, so `updatedAt` would sit at
           whatever the last list said until something else forced one — a "sort by activity" that
           only re-sorted on a refetch. Stamped on a real change only; a repeat of the same status is
           a broadcast, not movement.

           `Date.now()` beside the server's own `updatedAt` is not two clocks: realm-server is a
           process on this machine, so both read the same one. */
        if (prev !== status) set({ sessionUpdatedAt: { ...get().sessionUpdatedAt, [sessionId]: Date.now() } });
        // The Running clock: a turn starts when a session leaves rest for work, and a permission met on
        // the way is part of the same turn. Anything else ends it.
        const live = status === "running" || status === "waiting_permission";
        if (status === "running" && prev !== "running" && prev !== "waiting_permission") {
          set({ sessionTurnSince: { ...get().sessionTurnSince, [sessionId]: Date.now() } });
        } else if (!live && sessionId in get().sessionTurnSince) {
          const { [sessionId]: _done, ...sessionTurnSince } = get().sessionTurnSince;
          set({ sessionTurnSince });
        }
        /* A turn ending is the conversation moving, even a turn that said nothing: the server stamps
           the settle (`SessionService.onEvent`), and this is the same moment heard here. Any other
           change — the idle a resume passes through on being opened — leaves the row where it is. */
        const settled = (prev === "running" || prev === "waiting_permission") && status !== "running" && status !== "waiting_permission";
        if (settled) { const moved = movedAt(sessionId, Date.now()); if (moved) set(moved); }
        // A turn just finished (or died): the working tree likely changed, so refresh git context.
        if (prev !== status && (status === "idle" || status === "error")) refreshGitFor(sessionId);
      },
      applyPlanLimits(limits) { set({ planLimits: limits }); },
      async refreshPlanLimits() { set({ planLimits: await api.planLimits() }); },
      applySessionQueue(sessionId, queued, move = null, turn) {
        // An empty queue drops its key rather than storing `[]`: the prompter asks "is anything
        // waiting", and one shape for "no" is fewer than two.
        const rest = { ...get().sessionQueues };
        if (queued.length === 0) delete rest[sessionId]; else rest[sessionId] = queued;
        // A move with a step is under way, and the transcript's progress row says so instead.
        const pendingMoves = { ...get().pendingMoves };
        if (move && move.step === null) pendingMoves[sessionId] = move.to; else delete pendingMoves[sessionId];
        const queueTurns = { ...get().queueTurns };
        if (turn !== undefined) delete queueTurns[sessionId];
        if (turn && queued.length > 0) queueTurns[sessionId] = turn;
        if (queued.length === 0) delete queueTurns[sessionId];
        set({ sessionQueues: rest, pendingMoves, queueTurns });
      },
      async refreshSessionQueue(sessionId) {
        const { queued, move, turn = null } = await api.sessionQueue(sessionId);
        get().applySessionQueue(sessionId, queued, move, turn);
      },
      async refreshSavedTurns(sessionId) {
        get().applySavedTurns(sessionId, await api.savedTurns(sessionId));
      },
      applySavedTurns(sessionId, seqs) {
        set({ savedTurns: { ...get().savedTurns, [sessionId]: seqs }, savedTurnsRev: get().savedTurnsRev + 1 });
      },
      async saveTurn(sessionId, seq, saved) {
        /* At once, because the bookmark is pressed under the pointer and a toggle that waits on a round
           trip reads as one that did not take. The server's answer replaces the guess, and a refusal
           puts back what was there. */
        const was = get().savedTurns[sessionId] ?? [];
        get().applySavedTurns(sessionId, saved ? [...new Set([...was, seq])].sort((a, b) => a - b) : was.filter((x) => x !== seq));
        try { get().applySavedTurns(sessionId, await api.setTurnSaved(sessionId, seq, saved)); }
        catch (e) { get().applySavedTurns(sessionId, was); throw e; }
      },
      listSavedTurns(profileId) { return api.librarySaved(profileId); },
      async dequeuePrompt(sessionId, queuedId) {
        await api.dequeuePrompt(sessionId, queuedId);
      },
      async releaseQueuedPrompt(sessionId, queuedId) {
        await api.releaseQueuedPrompt(sessionId, queuedId);
      },
      beginQueuedEdit(sessionId, queuedId) {
        return api.holdQueuedPrompt(sessionId, queuedId, true);
      },
      async cancelQueuedEdit(sessionId, queuedId) {
        await api.holdQueuedPrompt(sessionId, queuedId, false);
      },
      async saveQueuedEdit(sessionId, queuedId, text, drivenBy) {
        if (await api.editQueuedPrompt(sessionId, queuedId, text, drivenBy)) return;
        // The drain beat the save. The edit is the user's writing, so it goes where a message is
        // written — after what is already in the draft, never over it.
        const draft = get().drafts[sessionId] ?? "";
        get().setDraft(sessionId, draft.trim() ? `${draft.trimEnd()}\n\n${text}` : text);
        get().toast({ tone: "info", text: "That message had already gone out. Your edit is in the prompter." });
      },
      async moveQueuedPrompt(sessionId, queuedId, before) {
        const was = get().sessionQueues[sessionId] ?? [];
        const moving = was.find((q) => q.id === queuedId);
        if (moving && !moving.afterGroupId) {
          const left = was.filter((q) => q !== moving);
          const at = before === null ? left.filter((q) => !q.afterGroupId).length : left.findIndex((q) => q.id === before);
          if (at >= 0) { left.splice(at, 0, moving); get().applySessionQueue(sessionId, left); }
        }
        try { await api.moveQueuedPrompt(sessionId, queuedId, before); }
        catch (e) { void get().refreshSessionQueue(sessionId); throw e; }
      },
      async newSession(input, targetLeafId = null, edge) {
        const id = await makeSession(input, targetLeafId, edge);
        // Made to be typed in, whichever way it was asked for — ⌘N, the palette's agent rows, a worktree,
        // a split — so its prompter gets the keyboard, and a list showing it brings it into view.
        if (id) set({ keyboardFor: { sessionId: id, n: (get().keyboardFor?.n ?? 0) + 1 } });
        return id;
      },
      async newSessionInstant(targetLeafId = null, edge, spaceId = null) {
        return get().newSession({ ...instantPick(), spaceId }, targetLeafId, edge);
      },
      async newSessionInWorktree(targetLeafId = null, spaceId = null, named) {
        const sid = spaceFor(spaceId); if (!sid) return;
        // A plain folder has no worktrees. The session asked for still opens — in the folder, the only
        // checkout such a space has — and nothing is said, because nothing went wrong.
        if (!(await checkoutIsRepo(sid))) {
          await get().newSession({ ...instantPick(), spaceId: sid }, targetLeafId);
          return;
        }
        // The worktree is created FIRST and the session pinned to it. If creating it throws (git
        // refused the add) no session is made at all — `run` surfaces the reason.
        const env = await api.createWorktree(sid, named?.title ?? null, named?.base ?? null);
        if (inProfile(sid)) set({ environments: { ...get().environments, [env.id]: env } });
        await get().newSession({ ...instantPick(), environmentId: env.id, spaceId: sid }, targetLeafId);
      },
      requestRename(itemId) { set({ renamingItemId: itemId }); },
      /**
       * The one path attachments travel. The prompter never passes them in — it cannot forget to, and
       * cannot pass a chip the user already removed, because the list is read here from the same state
       * the chip row renders.
       */
      async sendMessage(id, text, afterGroupId, drivenBy) {
        // A delegated child the user writes to is theirs from here on — see `delegatedChildren`.
        delegatedChildren.delete(id);
        // Speaking in a session is reading it: a session marked unread while on screen is read again.
        heldUnread.delete(id);
        /* The row comes to the top as the prompt goes, not when the server's echo arrives. Not while a
           turn is in flight: the message may be queued, and a queued message moves its session when
           it goes out (the server's `user_message`), not when it is written. */
        const st = get().sessionStatus[id];
        if (!afterGroupId && st !== "running" && st !== "waiting_permission") { const moved = movedAt(id, Date.now()); if (moved) set(moved); }
        const pending = get().pendingAttachments[id] ?? [];
        // What travels as `mentions` is a re-scan of the FINAL text against the recognised ids plus
        // whatever is mentionable now — read synchronously, before the prompter clears the draft (and
        // with it `draftMentions`) behind this call. The raw text goes as written; the server owns the
        // rewrite, so the transcript shows the `@` and the wire never does.
        const mentions = mentionIds(text, new Set([...(get().draftMentions[id] ?? []), ...mentionableIds(id)]));
        // Same synchronous read, same reason: the prompter clears the draft behind this call, and the
        // sidecar goes with it. Re-derived from the FINAL text so a chip deleted before send does not
        // still hand the agent the element it named.
        const elements = keepLiveChips(text, get().draftElements[id] ?? []);
        // The agent gets the link, not the chip: a markdown link its connection to that app can open.
        const wire = expandLinkChips(text, get().draftLinks[id] ?? []);
        // Read here, synchronously, for the reason the two sidecars above are: the prompter clears
        // the draft behind this call and the references go with it.
        const refs = get().draftSessionRefs[id] ?? [];
        // The named files and apps, re-derived from the FINAL text like the elements above.
        const named = keepLiveRefs(text, get().draftRefs[id] ?? []);
        // The panes' cards, which have no token to re-derive from: what is beside the box goes.
        const tabs = get().draftTabs[id] ?? [];
        // The prompter empties its box as this goes. A send that fails puts the draft back, chips and
        // all, unless something new has been typed there since — the attachments above stay for the
        // same reason.
        const draft = (get().drafts[id] ?? "").trim() === text ? {
          drafts: get().drafts[id] ?? "", draftMentions: get().draftMentions[id] ?? [], draftElements: get().draftElements[id] ?? [],
          draftLinks: get().draftLinks[id] ?? [], draftRefs: get().draftRefs[id] ?? [],
        } : null;
        try {
          await api.sendMessage(id, wire, pending.map(({ path, mime }) => ({ path, mime })), mentions, elements, undefined, refs, named,
            tabs.map(({ itemId, kind, title }) => ({ itemId, kind, title })), afterGroupId, drivenBy);
        } catch (e) {
          if (draft && !get().drafts[id]) {
            set({ drafts: { ...get().drafts, [id]: draft.drafts }, draftMentions: { ...get().draftMentions, [id]: draft.draftMentions },
              draftElements: { ...get().draftElements, [id]: draft.draftElements }, draftLinks: { ...get().draftLinks, [id]: draft.draftLinks },
              draftRefs: { ...get().draftRefs, [id]: draft.draftRefs } });
          }
          throw e;
        }
        // The quick chat's model is a throwaway choice, not the one the next session should start on.
        if (get().quickChat?.sessionId !== id) rememberSentOn(id);
        if (refs.length) set({ draftSessionRefs: { ...get().draftSessionRefs, [id]: [] } });
        if (tabs.length) {
          const sent = new Set(tabs.map((t) => t.itemId));
          set({ draftTabs: { ...get().draftTabs, [id]: (get().draftTabs[id] ?? []).filter((t) => !sent.has(t.itemId)) } });
        }
        // Only AFTER the send lands, and only the ones that went: a rejected send that also emptied the
        // chip row would leave the user with no record of what they had attached, and a file dragged in
        // while the request was in flight was never part of this message.
        if (pending.length === 0) return;
        const sent = new Set(pending.map((a) => a.path));
        const left = (get().pendingAttachments[id] ?? []).filter((a) => !sent.has(a.path));
        set({ pendingAttachments: { ...get().pendingAttachments, [id]: left } });
      },
      /**
       * ⌘⇧↩ (Plan 13 W2). The dispatched session inherits the composer's setup VERBATIM — agent,
       * model, effort, permission mode, and `environmentId`, which is how "dispatch into the worktree
       * the under-strip says" works: the selector's current choice IS the source session's
       * environment. The origin is recorded at create (`userDispatched`), the draft travels with its
       * attachments and mentions exactly as `sendMessage` would send them, and the new pane comes in
       * beside WITHOUT focus — the named mutant this kills twice over: a dispatch that steals the
       * pane, and a dispatch that leaves the draft behind to be sent again.
       */
      async dispatchDraft(sessionId) {
        // Read before the await below: the person may press a key while the session is made, and that
        // ends the lease, but this send was still the agent's (see `app-drive-lease.ts`).
        const drivenBy = appDriver();
        const source = get().sessions[sessionId]; if (!source) return;
        const text = (get().drafts[sessionId] ?? "").trim(); if (!text) return;
        const pending = get().pendingAttachments[sessionId] ?? [];
        // Read synchronously BEFORE anything clears — sendMessage's own idiom, same reason.
        const mentions = mentionIds(text, new Set([...(get().draftMentions[sessionId] ?? []), ...mentionableIds(sessionId)]));
        // Read straight off the sidecar, unlike `sendMessage`: there the text is the PROMPTER's and
        // may already have moved on, but here it is this draft trimmed, and `setDraft` has kept the
        // sidecar in step with it on every keystroke.
        const elements = get().draftElements[sessionId] ?? [];
        const named = get().draftRefs[sessionId] ?? [];
        const { session, itemId } = await api.createSession({
          spaceId: source.spaceId, agentKind: source.agentKind, environmentId: source.environmentId,
          model: source.model, effort: source.effort, permissionMode: source.permissionMode,
          userDispatched: true,
        });
        if (inProfile(source.spaceId)) mergeSession(session);
        { const moved = movedAt(session.id, Date.now()); if (moved) set(moved); }
        // Send FIRST, clear after: a rejected send must leave the draft in the composer (run
        // surfaces the reason), exactly as a failed normal send would.
        await api.sendMessage(session.id, text, pending.map(({ path, mime }) => ({ path, mime })), mentions, elements, undefined, get().draftSessionRefs[sessionId] ?? [], named, undefined, undefined, drivenBy);
        rememberSentOn(session.id);
        const sent = new Set(pending.map((a) => a.path));
        const left = (get().pendingAttachments[sessionId] ?? []).filter((a) => !sent.has(a.path));
        set({
          drafts: { ...get().drafts, [sessionId]: "" },
          draftMentions: { ...get().draftMentions, [sessionId]: [] },
          draftElements: { ...get().draftElements, [sessionId]: [] },
          draftSessionRefs: { ...get().draftSessionRefs, [sessionId]: [] },
          draftRefs: { ...get().draftRefs, [sessionId]: [] },
          pendingAttachments: { ...get().pendingAttachments, [sessionId]: left },
        });
        // The new pane arrives beside, quietly. Items are refetched first (the server created the
        // sidebar item) with the same supersession guard adoptItem uses.
        await loadSpaceItems(source.spaceId);
        if (!inProfile(source.spaceId)) return;
        await get().openItemBesideQuiet(itemId);
      },
      /**
       * Ask the last question again.
       *
       * This is NOT a regenerate, and the difference is the whole design. No agent Realm supports
       * can rewind a conversation — the checkpoints sheet already tells the user so, and
       * `sessions.fork` records `AGENT_CONVERSATION_REWIND` as false for every adapter — so the
       * answer the reader was unhappy with is still in the agent's context and cannot be taken out
       * of it. What this does is send the same words as a NEW turn, which is what the user could
       * have done by retyping them. Nothing is removed from the transcript or the event log, and
       * the superseded answer keeps its place: the record is what happened, and the agent
       * remembers it either way.
       *
       * Refused while a turn is live, and refused here rather than only in the bar. The three
       * adapters disagree about what a send mid-turn even means — Claude queues it behind the one
       * running, Codex steers the turn in flight, ACP opens a second concurrent prompt — and none
       * of those is "ask that again". There is deliberately no interrupt-then-send dance either:
       * interrupting denies whatever permission prompt is open, and that is a decision the user
       * did not make by pressing Retry.
       *
       * Mentions are re-scanned rather than replayed, because the persisted `user_message` never
       * carried them — and re-scanning is what an ordinary send does too, so a retry resolves `@name`
       * against the same live library a fresh send would. Element chips are not replayed at all:
       * they point into a browser pane that has since navigated, and handing the agent a stale
       * reference is worse than handing it none.
       */
      async retryLastTurn(id) {
        const status = get().sessionStatus[id] ?? get().sessions[id]?.status ?? "idle";
        if (status === "running" || status === "waiting_permission") return;
        const t = get().transcripts[id]?.t; if (!t) return;
        const msg = lastUserMessage(t); if (!msg) return;
        const mentions = mentionIds(msg.text, new Set(mentionableIds(id)));
        await api.sendMessage(id, msg.text, msg.attachments ?? [], mentions);
      },
      async interruptSession(id) { await api.interruptSession(id); },
      async stopSubagents(id) { await api.stopSubagents(id); },
      /**
       * Export the transcript the pane is showing.
       *
       * Off the STORE's transcript, not a fresh fetch: what the reader asked to export is what they
       * were reading, and a re-read could differ from it by whatever arrived in the meantime. The
       * store's copy is made complete first — a long session opens on its end (`openSession`) — so
       * this is not a shortcut past a page boundary.
       *
       * The bridge is optional and the absence is answered with null rather than an error: there is
       * no renderer-side fallback worth building (a download would land in a folder the user did not
       * choose), and a command that quietly did nothing is better than one that throws into the
       * pane's error toast for a reason the user cannot act on.
       */
      async exportSession(id) {
        const text = await get().sessionMarkdown(id);
        if (text === null) return null;
        const title = get().items.find((i) => i.kind === "session" && i.refId === id)?.title ?? get().sessions[id]?.title ?? "";
        return (await window.realm?.saveText?.({ name: exportFileName(title, Date.now()), text })) ?? null;
      },
      async sessionMarkdown(id) {
        // The whole conversation, not the stretch the pane has read so far.
        await get().loadEventsThrough(id, 0);
        const t = get().transcripts[id]?.t;
        const session = get().sessions[id];
        if (!t || !session) return null;
        const title = get().items.find((i) => i.kind === "session" && i.refId === id)?.title ?? session.title;
        return exportSessionMarkdown({
          title, transcript: t, agentLabel: AGENT_META[session.agentKind].label,
          model: session.model, cwd: session.cwd, now: Date.now(),
        });
      },
      shareSession(id) { get().openSheet({ kind: "share-session", sessionId: id }); },
      async shareSessionPdf(id, at) {
        const failed = () => { get().toast({ tone: "warning", text: "Realm could not make a PDF of this chat." }); return false; };
        try {
          const [shared, { buildSharePage }] = await Promise.all([get().gatherShare(id), import("../panes/session/share/page")]);
          if (!shared) return failed();
          const page = buildSharePage(shared, undefined, "print");
          const made = await window.realm?.shareSessionPdf?.(page.title, page.html, at);
          if (made && !made.ok) return failed();
          return !!made;
        } catch {
          return failed();
        }
      },
      /**
       * Everything the shared page is built from, read FRESH rather than off the pane's transcript —
       * unlike the Markdown export above. The page carries what the pane cannot: each answered
       * permission prompt (the transcript keeps only the open ones), every sub-agent's own log and the
       * pictures, so it reads the log itself. Loaded on demand, with the page builder: neither is
       * needed until someone shares.
       */
      async gatherShare(id) {
        const session = await get().loadSession(id);
        if (!session) return null;
        const { gatherShare } = await import("../panes/session/share/gather");
        const readLog = async (sessionId: string) => {
          const events: StoredSessionEvent["event"][] = [];
          for (let after = 0; ;) {
            const page = await api.sessionEvents(sessionId, after, EVENTS_PAGE);
            events.push(...page.map((e) => e.event));
            if (page.length < EVENTS_PAGE) return events;
            after = page.at(-1)!.seq;
          }
        };
        return gatherShare({
          session,
          title: get().items.find((i) => i.kind === "session" && i.refId === id)?.title ?? session.title,
          space: get().spaces.find((sp) => sp.id === session.spaceId)?.name ?? null,
          probe: get().agentProbe,
          now: Date.now(),
          readLog,
          children: () => api.listAllDelegatedChildren(id),
          resolve: async (path, base) => (await window.realm?.files?.resolve?.(path, base ?? undefined)) ?? null,
          image: async (path) => (await window.realm?.shareImage?.(path)) ?? null,
        });
      },
      async rateMessage(sessionId, messageId, rating) {
        const entry = get().transcripts[sessionId];
        if (entry) {
          const { [messageId]: _prev, ...rest } = entry.t.feedback;
          setTranscript(sessionId, { ...entry, t: { ...entry.t, feedback: rating ? { ...rest, [messageId]: rating } : rest } });
        }
        await api.recordFeedback(sessionId, messageId, rating);
      },
      /**
       * Answering a permission — plus the one case where the answer also settles the MODE axis.
       *
       * `ExitPlanMode` is how a Claude session leaves Plan, and the agent acts on the approval
       * immediately. Realm's own row does not hear about that, so without this the session would go
       * on building while its chip still said Plan, and the parked permission mode would never be
       * restored. Approving the plan IS choosing Build; a denial is "keep planning" and changes
       * nothing.
       */
      async respondPermission(id, requestId, decision, answers, scope) {
        const pending = get().transcripts[id]?.t.pendingPermissions.find((p) => p.requestId === requestId);
        await api.respondPermission(id, requestId, decision, answers, scope);
        if (decision !== "deny" && pending?.toolName === "ExitPlanMode") await get().setSessionMode(id, "build");
      },
      async setSessionOptions(id, o) { mergeSession(await api.setSessionOptions(id, o)); },
      /**
       * Build ⇄ Plan ⇄ Ask ⇄ Goal, one at a time.
       *
       * Goal runs on Build's permission, so choosing it comes back from Plan or Ask the way Build
       * does, and then waits for an objective (`goalArmed`). Leaving Goal drops an unfinished goal,
       * exactly as the strip's Drop does: a goal that went on behind Plan would be two modes at once.
       *
       * The three are one axis in the prompter, but Plan and Ask still travel on the wire as
       * `permissionMode` (the only channel the adapters read the axis on). So a session in either has
       * nowhere left to hold the permission the user actually chose — entering one parks it here, and
       * leaving puts it back.
       *
       * Written as "what is parked" rather than "am I in Plan", because with three modes the binary
       * is wrong in both directions: Plan → Ask is not a return to Build, so it must NOT restore, and
       * it must not overwrite the parked permission with `"plan"` either — the permission the user
       * chose has to survive a trip through both modes and come back at the end of it. So the park is
       * written only on the way IN from Build, and consumed only on the way OUT to Build.
       *
       * Without it, every round trip would quietly demote a session from "Full access" to "Ask each
       * time", or strand it on a `permissionMode` the picker can no longer name. `default` is the
       * fallback only when there is nothing parked (a session that was already in Plan or Ask when
       * the app started).
       */
      async setSessionMode(id, mode) {
        const s = get().sessions[id];
        if (!s) return;
        const { [id]: wasArmed, ...goalArmed } = get().goalArmed;
        if (mode === "goal") {
          if (!holdsGoalMode(get().goals[id])) set({ goalArmed: { ...goalArmed, [id]: true } });
        } else {
          if (wasArmed) set({ goalArmed });
          if (holdsGoalMode(get().goals[id])) await get().clearGoal(id);
        }
        const axis = mode === "goal" ? "build" : mode;
        const from = sessionModeOf(s.permissionMode);
        if (from === axis) return;
        // The park is for agents whose read-only modes REPLACE a real permission axis (Claude, Codex —
        // the kinds Realm can set a permission mode on at all). An ACP agent's Plan and Ask are its
        // own modes: there is no chosen permission to preserve, so leaving returns the row to its
        // resting "default" — parking would fabricate Claude-shaped semantics on an agent that never
        // had them.
        const parks = AGENT_SUPPORTS_PERMISSION_MODES[s.agentKind];
        const wire = modeWireValue(axis);
        if (wire !== null) {
          // Only from Build is `s.permissionMode` a permission; from the other read-only mode it is
          // that mode's own wire value, and parking it would lose the real one.
          if (parks && from === "build") set({ planReturn: { ...get().planReturn, [id]: s.permissionMode } });
          await get().setSessionOptions(id, { permissionMode: wire });
        } else {
          const back = parks ? get().planReturn[id] ?? "default" : "default";
          const { [id]: _used, ...planReturn } = get().planReturn;
          set({ planReturn });
          await get().setSessionOptions(id, { permissionMode: back });
        }
      },
      /**
       * Set the permission Build will return to, from inside Plan or Ask.
       *
       * The picker used to go dead in those modes, and the reasoning was sound as far as it went: the
       * permission is genuinely not in force there — Claude's `plan` replaces it, Realm's own gate
       * refuses in Ask, Codex forces read-only either way — so a control that appeared to change it
       * would have been lying. What that missed is that there is still a real, settable value behind
       * the label: the PARK. Writing it is the honest version of the same gesture, and it is the one
       * moment a user actually thinks about what should happen when the plan is approved.
       *
       * In Build there is no park to write — the permission is live — so this defers to the ordinary
       * path rather than quietly storing a value nothing would ever read.
       */
      async setParkedPermission(id, permissionMode) {
        const s = get().sessions[id];
        if (!s) return;
        if (sessionModeOf(s.permissionMode) === "build") { await get().setSessionOptions(id, { permissionMode }); return; }
        // Only the kinds that park at all (see `setSessionMode`): for an ACP agent Plan and Ask are
        // its own modes with no permission behind them, and a park would be invented state that
        // leaving the mode then reads back as a setting the user never had.
        if (!AGENT_SUPPORTS_PERMISSION_MODES[s.agentKind]) return;
        set({ planReturn: { ...get().planReturn, [id]: permissionMode } });
      },
      async loadFailover() {
        const sid = get().activeSpaceId; if (!sid) return;
        const policy = await api.failoverGet(sid);
        // Re-read the space: an await long enough for the user to switch spaces would otherwise
        // paint one space's chain onto another's settings.
        if (get().activeSpaceId === sid) set({ failover: policy });
      },
      async setFailover(policy) {
        const sid = get().activeSpaceId; if (!sid) return;
        // The server's answer, not the request: kinds this build has no adapter for are dropped
        // rather than refused, so rendering the request would show a chain that was not saved.
        const saved = await api.failoverSet(sid, policy);
        if (get().activeSpaceId === sid) set({ failover: saved });
      },
      async loadLaya() { set({ laya: await api.layaStatus() }); },
      async loadCloud() { set({ cloud: await api.cloudStatus() }); },
      async chooseGcp(billingAccount, project) { set({ cloud: await api.cloudChooseGcp(billingAccount, project) }); },
      /* The machine chip lists hosts from their own read, so it learns of a machine made or removed here
         from that read too. A create that fails still leaves its row, which Settings shows. */
      async addCloudHost(provider, spec, accountId) {
        try {
          set({ cloud: await api.cloudAddHost(provider, get().activeSpaceId, spec, accountId) });
        } catch (e) {
          await get().loadCloud().catch(() => {});
          throw e;
        } finally {
          await get().loadHosts().catch(() => {});
        }
      },
      async updateCloudHost(id, spec) {
        const was = get().cloud?.hosts.find((h) => h.id === id)?.spec.size;
        set({ cloud: await api.cloudUpdateHost(id, spec) });
        if (was !== undefined && was !== spec.size) void get().awaitCloudRestart(id);
      },
      async awaitCloudRestart(id) {
        const setRestart = (to: "restarting" | "unreachable" | null) => set((s) => {
          const { [id]: _, ...rest } = s.cloudRestarts;
          return { cloudRestarts: to === null ? rest : { ...rest, [id]: to } };
        });
        setRestart("restarting");
        for (const until = Date.now() + CLOUD_RESTART_LIMIT_MS; Date.now() < until;) {
          await new Promise((r) => setTimeout(r, CLOUD_RESTART_POLL_MS));
          if (!get().cloud?.hosts.some((h) => h.id === id)) return setRestart(null);
          if (await api.cloudHostAnswers(id).then((r) => r.answers, () => false)) return setRestart(null);
        }
        setRestart("unreachable");
      },
      async removeCloudHost(id) {
        try {
          set({ cloud: await api.cloudRemoveHost(id) });
        } catch (e) {
          // A Remove that stopped short leaves its row saying so.
          await get().loadCloud().catch(() => {});
          throw e;
        } finally {
          await get().loadHosts().catch(() => {});
        }
      },
      async loadCloudMade() { set({ cloudMade: await api.computerMade() }); },
      // The machine chip lists hosts too, and a disconnected account's machines leave it.
      async disconnectCloud(provider, accountId) {
        set({ cloud: await api.cloudDisconnect(provider, accountId) });
        await get().loadHosts().catch(() => {});
      },
      async reconnectCloud(provider, account, accountId) {
        set({ cloud: await api.cloudReconnect(provider, account, accountId) });
        await get().loadHosts().catch(() => {});
      },
      async addCloudAccount(input) { set({ cloud: await api.cloudAddAccount(input) }); },
      async removeCloudAccount(id) { set({ cloud: await api.cloudRemoveAccount(id) }); },
      async setDefaultCloudAccount(provider, id) { set({ cloud: await api.cloudSetDefaultAccount(provider, id) }); },
      async installLaya() { set({ laya: await api.layaInstall() }); },
      async setLayaMode(mode) { set({ laya: await api.layaSetMode(mode) }); },
      async deleteLayaLog() { set({ laya: await api.layaDeleteLog() }); },
      async trainLaya() { set({ laya: await api.layaTrain() }); },
      async cancelLayaTraining() { set({ laya: await api.layaCancelTraining() }); },
      async recordLaya(simulatorId, apps) { set({ laya: await api.layaRecord(simulatorId, apps) }); },
      async stopLayaRecording() { set({ laya: await api.layaStopRecording() }); },
      async deleteLayaRecordings() { set({ laya: await api.layaDeleteRecordings() }); },
      applyLaya(status) { set({ laya: status }); },
      async setSessionAgent(id, agentKind) {
        const row = await api.setSessionAgent(id, agentKind);
        mergeSession(row);
        rememberAgent(agentKind);
        // The server renames an untouched default title to match the new agent; the sidebar row shows it.
        await get().refreshItems(row.spaceId);
      },
      async switchSessionAgent(id, agentKind, model) {
        mergeSession(await api.switchSessionAgent(id, agentKind, model));
        rememberAgent(agentKind);
      },
      async setSessionEnvironment(id, environmentId) {
        // The id travels verbatim and the merged session is the server's answer — the chip renders
        // what was persisted, never what was hoped.
        mergeSession(await api.setSessionEnvironment(id, environmentId));
        refreshGitFor(id); // a different checkout: the branch/diff chips must describe THAT tree now
      },
      async projectCheckout(projectId) {
        const env = await api.projectCheckout(projectId);
        if (inProfile(env.spaceId)) set({ environments: { ...get().environments, [env.id]: env } });
        return env.id;
      },
      async moveSessionToNewWorktree(sessionId) {
        const s = get().sessions[sessionId]; if (!s) return;
        // A plain folder has no worktree to move into, and the prompter does not offer one there; a
        // request that arrives anyway leaves the session where it is.
        if (!(await checkoutIsRepo(s.spaceId))) return;
        // Create FIRST; if it throws (git refused the add) the session stays where it was and `run`
        // surfaces the reason — same shape as newSessionInWorktree.
        const env = await api.createWorktree(s.spaceId, worktreeTitleFrom(get().drafts[sessionId] ?? ""));
        if (inProfile(s.spaceId)) set({ environments: { ...get().environments, [env.id]: env } });
        // …then select it. Creating without selecting is the named mutant this line kills.
        await get().setSessionEnvironment(sessionId, env.id);
      },
      async moveSession(sessionId, to, { keepSourceChanges, when }) {
        mergeSession(await api.moveSession(sessionId, to, keepSourceChanges, when));
      },
      sessionMoveOptions(sessionId) { return api.sessionMoveOptions(sessionId); },
      async cancelSessionMove(sessionId) {
        dropPendingMove(sessionId);
        await api.cancelSessionMove(sessionId);
      },
      async moveSessionToSpace(sessionId, spaceId) {
        const item = get().items.find((i) => i.kind === "session" && i.refId === sessionId);
        // Into another profile's space, it leaves this window: off the screen FIRST, the ordering
        // deleteItem uses. Within the profile it stays exactly where it is — only its space changes.
        const leaving = !inProfile(spaceId);
        if (item && leaving) await get().closeFromLayout(item.id);
        const moved = await api.moveSessionToSpace(sessionId, spaceId);
        mergeSession(moved);
        set({ sessionSpace: { ...get().sessionSpace, [sessionId]: spaceId } });
        // Its item moved with it (same id), so both spaces' lists are read again.
        if (item && leaving) set({ items: get().items.filter((i) => i.id !== item.id) });
        await Promise.all([item && inProfile(item.spaceId) ? loadSpaceItems(item.spaceId) : null, inProfile(spaceId) ? loadSpaceItems(spaceId) : null]);
        // A session that had RUN carried its checkout across, so its terminal's cwd is unchanged and
        // the server kept the pty — the moved row still names the terminal item. A null column is the
        // server saying it tore the trio down (the cwd moved), and only then does the renderer drop
        // its xterm handle to match, the same client-side half deleteItem does.
        const termId = get().sessionTerminals[sessionId];
        if (termId && moved.terminalItemId === null) {
          api.disposeTerminal(termId);
          const { [sessionId]: _tid, ...sessionTerminals } = get().sessionTerminals;
          set({ sessionTerminals });
        }
      },
      async refreshConnectors(spaceId) {
        const { servers } = await api.listMcpServers(spaceId);
        set({ connectors: { ...get().connectors, [spaceId]: servers } });
      },
      async refreshBrowserAllowlist(spaceId) {
        const list = parseAllowlist(await api.getSetting(allowlistKey(spaceId)));
        set({ browserAllowlists: { ...get().browserAllowlists, [spaceId]: list } });
      },
      async setBrowserAllowlist(spaceId, allowlist) {
        await api.setSetting(allowlistKey(spaceId), allowlist);
        set({ browserAllowlists: { ...get().browserAllowlists, [spaceId]: allowlist } });
        // The live half of the write (Plan 14 W4): every browser view of THIS space is re-fenced now —
        // new panes read the setting at create, but a pane already open would otherwise keep enforcing
        // the old list until it was closed and reopened. A browser open anywhere is in a space the window
        // holds, so its browsers are in `items` whichever space the session in focus belongs to.
        const { host } = getBrowserBridges();
        for (const it of get().items) {
          if (it.kind === "browser" && it.spaceId === spaceId) void host.setAllowlist(it.refId, allowlist);
        }
      },
      async refreshComputerAllowedApps(spaceId) {
        const apps = await api.listComputerAllowedApps(spaceId);
        set({ computerAllowedApps: { ...get().computerAllowedApps, [spaceId]: apps } });
      },
      async refreshComputerControl(spaceId) {
        const providers = await api.listMcpProviders(spaceId);
        set({ computerControl: { ...get().computerControl, [spaceId]: providers.find((p) => p.name === COMPUTER_PROVIDER_NAME) ?? null } });
      },
      async setComputerControl(spaceId, enabled) {
        await api.setMcpProviderEnabled(spaceId, COMPUTER_PROVIDER_NAME, enabled);
        const was = get().computerControl[spaceId];
        set({ computerControl: { ...get().computerControl, [spaceId]: was ? { ...was, enabled } : null } });
        // The open Connections panel, if it is THIS space's, says the same thing — and only then: its
        // list is keyed to one space, and patching it for another would flip the wrong row.
        if (get().mcpPanelSpaceId === spaceId) {
          set({ mcpProviders: get().mcpProviders.map((p) => (p.name === COMPUTER_PROVIDER_NAME ? { ...p, enabled } : p)) });
        }
      },
      async setComputerAllowedApps(spaceId, apps) {
        // The server's answer, not the argument: removing an entry also revokes it in every live
        // session, and it refuses to store an app that can never be driven — so what comes back is
        // the only truthful thing to render.
        const stored = await api.setComputerAllowedApps(spaceId, apps);
        set({ computerAllowedApps: { ...get().computerAllowedApps, [spaceId]: stored } });
      },
      usageSummary(p) { return api.usageSummary(p); },
      usageActiveDays(p) { return api.usageActiveDays(p); },
      resourcesSnapshot(fresh) { return api.resourcesSnapshot(fresh); },
      resourcesPolicies() { return api.resourcesPolicies(); },
      resourcesSetPolicy(key, value) { return api.resourcesSetPolicy(key, value); },
      resourcesFree(action) { return api.resourcesFree(action); },
      storageReport(fresh) { return api.storageReport(fresh); },
      async storageClean(kind, entries) {
        if (kind !== "browser") return api.storageClean(kind, entries.map((e) => e.id));
        const bridge = window.realm?.storage;
        const partitions = entries.map((e) => e.detail).filter((p): p is string => p !== null);
        const cleared = new Set(bridge ? await bridge.clearServiceWorkers(partitions) : []);
        return {
          cleaned: entries.filter((e) => e.detail !== null && cleared.has(e.detail)).map((e) => e.id),
          refused: entries.filter((e) => e.detail === null || !cleared.has(e.detail)).map((e) => ({ id: e.id, reason: bridge ? "It could not be cleared" : "Only the app can clear it" })),
        };
      },
      setUsageBudget(budget) { return api.setUsageBudget(budget); },
      usageRecords() { return api.usageRecords(); },
      async chooseAvatar() {
        const picked = await api.pickIconImage();
        if (!picked) return;
        // Downscaled before it is copied, as an icon upload is: a phone photo is megabytes of pixels
        // for a face drawn at 56 points. Best-effort — on a failure the original is copied instead,
        // and the server accepts or refuses it on its own terms.
        const small = await api.compressIconImage(picked.path).catch(() => null);
        set({ avatarPath: await api.setAvatar(small?.path ?? picked.path) });
      },
      async removeAvatar() {
        await api.clearAvatar();
        set({ avatarPath: null });
      },
      applyAvatarChanged(path) { set({ avatarPath: path }); },
      importScan() { return api.importScan(); },
      async importApply(selection) {
        const result = await api.importApply(selection);
        // An import can create spaces, sessions and items, and can add library skills that reach
        // every space. The server broadcasts all of that, but a refresh here makes the panel's own
        // "done" state and the sidebar agree in the same tick rather than one event-loop later.
        await get().refreshSpaces();
        await get().refreshItems();
        return result;
      },
      importRefileScan(spaceId) { return api.importRefileScan(spaceId); },
      async importRefileApply(selection) {
        const result = await api.importRefileApply(selection);
        await get().refreshSpaces();
        await get().refreshItems();
        return result;
      },
      async probeAgents(force = false) {
        // Mount-storm guard: a split of four session panes asks four times in the same tick. The server
        // holds the TTL cache (probe-cache.ts); this only collapses the round trips.
        const pending = probing[force ? "forced" : "plain"];
        if (pending) { await pending; return; }
        const p = api.probeAgents(force)
          .then((agentProbe) => { set({ agentProbe, agentsProbed: true }); })
          .finally(() => { probing[force ? "forced" : "plain"] = null; });
        probing[force ? "forced" : "plain"] = p;
        await p;
      },
      async probeAgent(kind) {
        const row = await api.probeAgent(kind);
        if (!row) return;
        // In place, so the list keeps the server's order; appended when no whole probe has landed yet.
        const rows = get().agentProbe;
        set({ agentProbe: rows.some((r) => r.kind === kind) ? rows.map((r) => (r.kind === kind ? row : r)) : [...rows, row] });
      },
      async refreshCliStatus(force = false) {
        // Same mount-storm collapse as probeAgents, keyed by force for the same reason: an unforced
        // call already in flight may have read the machine before an install finished, which is
        // exactly what the forced one is asking to escape.
        const pending = cliChecking[force ? "forced" : "plain"];
        if (pending) { await pending; return; }
        const p = api.cliStatus(force)
          .then((cliStatus) => { set({ cliStatus }); })
          .finally(() => { cliChecking[force ? "forced" : "plain"] = null; });
        cliChecking[force ? "forced" : "plain"] = p;
        await p;
      },
      async spaceSignInEnabled(spaceId) {
        const raw = await api.getSetting(`${AGENT_SIGNIN_KEY}:${spaceId}`).catch(() => null);
        // The server reads an unset key the same way (`SignInTickets.enabled`), and both have to
        // agree: a switch that rendered on as the server treated it off would be the worst kind of
        // wrong about a permission.
        return raw === undefined || raw === null ? AGENT_SIGNIN_DEFAULT : raw === true;
      },
      async setSpaceSignInEnabled(spaceId, enabled) {
        await api.setSetting(`${AGENT_SIGNIN_KEY}:${spaceId}`, enabled);
      },
      async startSignIn(kind, spaceId = null, sessionId = null) {
        const sid = spaceFor(spaceId);
        if (!sid) return;
        await api.startSignIn(sid, kind, sessionId);
        /* Nothing is stored. What the user gets back is the terminal pane, which the server announces
           as the asking session's (`terminal.agentOpened`), and the card they clicked from stays where
           it is until the agent really is signed in — which only a re-probe can say, and which "Check
           again" and the window-focus listener already ask. A local "signing in…" flag would be this
           client's guess at a state the server is the one holding. */
      },
      async startAgentSignIn(kind) {
        get().applyAgentSignIn(await api.agentSignInStart(kind));
      },
      async sendAgentSignInCode(kind, code) {
        const s = get().agentSignIns[kind];
        if (s) await api.agentSignInCode(s.id, code);
      },
      async cancelAgentSignIn(kind) {
        const s = get().agentSignIns[kind];
        if (s) await api.agentSignInCancel(s.id);
      },
      async raiseAfterSignIn() {
        await api.raiseAfterSignIn();
      },
      applyAgentSignIn(s) {
        // An account's sign-in is that account's, and leaves the agent's own — first run's — alone.
        if (s.accountId) {
          const was = get().accountSignIns[s.accountId];
          if (was && was.id === s.id && SIGN_IN_ORDER[was.state] > SIGN_IN_ORDER[s.state]) return;
          if (was && was.id !== s.id && s.state === "cancelled") return;
          set({ accountSignIns: { ...get().accountSignIns, [s.accountId]: s } });
          if (s.state === "done") get().run(() => get().refreshAccounts(true));
          return;
        }
        const now = get().agentSignIns[s.kind];
        // The sign-in a newer one replaced, reporting its cancellation late, says nothing about the
        // newer one — and a start's own answer arriving after its events must not walk them back.
        if (now && now.id !== s.id && s.state === "cancelled") return;
        if (now && now.id === s.id && SIGN_IN_ORDER[now.state] > SIGN_IN_ORDER[s.state]) return;
        set({ agentSignIns: { ...get().agentSignIns, [s.kind]: s } });
        // Signed in: the probe is what the rest of the app reads, so it is asked again at once rather
        // than at the next window focus.
        // That agent alone, fresh — a second or so, where every agent's probe waits on the slowest
        // of them to say nothing about this one.
        if (s.state === "done") get().run(async () => {
          await get().probeAgent(s.kind);
          // …and its account asked who is signed in, for the card that says so.
          await get().refreshAccounts(true);
        });
      },
      async refreshAccounts(ask = false) {
        set({ accounts: await api.listAccounts(ask) });
      },
      async addAccount(kind) {
        const { account, signIn } = await api.addAccount(kind);
        set({ accounts: [...get().accounts.filter((a) => a.id !== account.id), account] });
        get().applyAgentSignIn(signIn);
        return account.id;
      },
      async signInAccount(id) {
        get().applyAgentSignIn(await api.accountSignIn(id));
      },
      async sendAccountSignInCode(accountId, code) {
        const s = get().accountSignIns[accountId];
        if (s) await api.agentSignInCode(s.id, code);
      },
      async cancelAccountSignIn(accountId) {
        const s = get().accountSignIns[accountId];
        if (s) await api.agentSignInCancel(s.id);
      },
      async renameAccount(id, label) {
        const row = await api.renameAccount(id, label);
        set({ accounts: get().accounts.map((a) => (a.id === id ? row : a)) });
      },
      async removeAccount(id) {
        await api.removeAccount(id);
        set({ accounts: get().accounts.filter((a) => a.id !== id) });
      },
      async setSessionAccount(id, accountId) {
        mergeSession(await api.setSessionAccount(id, accountId));
      },
      async runCliAction(kind, action) {
        const started = await api.runCli(kind, action);
        // The command comes back from the server rather than being remembered from the status that
        // rendered the button: what is shown running is what the server says is running.
        set({ cliJobs: { ...get().cliJobs, [kind]: { ...started, output: "", state: "running", error: null } } });
      },
      applyCliOutput({ id, kind, chunk }) {
        const job = get().cliJobs[kind];
        // A chunk from a job this client did not start (another window's install, broadcast to
        // everyone) has nowhere to go — the panel showing it is the one that has the job.
        if (!job || job.id !== id) return;
        set({ cliJobs: { ...get().cliJobs, [kind]: { ...job, output: job.output + chunk } } });
      },
      applyCliDone({ id, kind, ok, error }) {
        const job = get().cliJobs[kind];
        if (!job || job.id !== id) return;
        set({ cliJobs: { ...get().cliJobs, [kind]: { ...job, state: ok ? "ok" : "failed", error } } });
      },
      dismissCliJob(kind) {
        const job = get().cliJobs[kind];
        if (!job || job.state === "running") return;
        const { [kind]: _gone, ...rest } = get().cliJobs;
        set({ cliJobs: rest });
      },
      async setDefaultAgent(kind) {
        set({ lastAgentKind: kind });
        await api.setSetting(SETTING_LAST_AGENT, kind);
      },
      async prefillTerminal(sessionId, command) {
        // Open, never toggle: this is reached from a button that means "show me the terminal with
        // this in it", and routing it through `toggleSessionDock` would CLOSE an already-open one.
        let terminalId: string | null | undefined;
        if (get().terminalDock === "bottom") {
          if (get().sessionDock[sessionId]?.kind !== "terminal") {
            set({ sessionDock: { ...get().sessionDock, [sessionId]: { kind: "terminal" } } });
          }
          await get().ensureSessionTerminal(sessionId);
          terminalId = get().sessionTerminals[sessionId];
        } else terminalId = await showTerminalTab(sessionId);
        if (!terminalId) return; // the shell never came up; the card still shows the command to copy
        // NO trailing newline, ever: the command is offered, not run. The user presses Return.
        // Goes through prefill (not write) so the server holds it until the shell stops printing its
        // startup — otherwise the leading characters get eaten by that output.
        await api.prefillTerminal(terminalId, command);
      },
      setDraft(sessionId, text) {
        // Re-scan mentions on every edit, against the union of what is mentionable NOW and what was
        // already recognised: a recognised id survives while its `@token` stays in the text (so a skill
        // deleted after typing still degrades at send instead of going literal), and drops the moment
        // the token is edited away. Nothing here is fuzzy — `mentionIds` only ever exact-matches.
        const prev = get().draftMentions[sessionId] ?? [];
        const mentions = mentionIds(text, new Set([...mentionableIds(sessionId), ...prev]));
        const elements = keepLiveChips(text, get().draftElements[sessionId] ?? []);
        const links = keepLiveLinks(text, get().draftLinks[sessionId] ?? []);
        const refs = keepLiveRefs(text, get().draftRefs[sessionId] ?? []);
        /* The previous list whenever the edit left it as it was — which is nearly every keystroke. A
           fresh array of the same chips is a new value to every subscriber, and the session pane
           subscribes to three of these: each character re-rendered the pane and its whole transcript. */
        const same = <T,>(prev: readonly T[] | undefined, next: T[]): T[] =>
          prev !== undefined && prev.length === next.length && prev.every((x, i) => x === next[i]) ? prev as T[] : next;
        set({
          drafts: { ...get().drafts, [sessionId]: text },
          draftMentions: { ...get().draftMentions, [sessionId]: same(prev, mentions) },
          draftElements: { ...get().draftElements, [sessionId]: same(get().draftElements[sessionId], elements) },
          draftLinks: { ...get().draftLinks, [sessionId]: same(get().draftLinks[sessionId], links) },
          draftRefs: { ...get().draftRefs, [sessionId]: same(get().draftRefs[sessionId], refs) },
        });
      },
      addLinkChip(sessionId, url) {
        const ref = describeLink(url);
        if (!ref) return null;
        const taken = [...(get().draftLinks[sessionId] ?? []), ...(get().draftElements[sessionId] ?? []), ...(get().draftRefs[sessionId] ?? [])].map((c) => c.label);
        const chip: LinkChip = { label: linkChipLabel(ref.label, taken), url: ref.url, service: ref.service };
        set({ draftLinks: { ...get().draftLinks, [sessionId]: [...(get().draftLinks[sessionId] ?? []), chip] } });
        return chip;
      },
      addMentionRef(sessionId, ref, candidates) {
        const current = get().draftRefs[sessionId] ?? [];
        // The same thing named twice is one entry under one label — the second token is the same chip.
        const same = current.find((r) => r.kind === ref.kind && (r.kind === "app" ? r.bundleId === (ref as { bundleId?: string }).bundleId
          : r.kind === "role" ? r.roleId === (ref as { roleId?: string }).roleId
          : r.kind === "agent" ? r.sessionId === (ref as { sessionId?: string }).sessionId : r.path === (ref as { path?: string }).path));
        if (same) return same.label;
        const taken = [...current, ...(get().draftLinks[sessionId] ?? []), ...(get().draftElements[sessionId] ?? [])].map((c) => c.label);
        const label = mentionRefLabel(candidates, taken);
        set({ draftRefs: { ...get().draftRefs, [sessionId]: [...current, { ...ref, label } as MentionRef] } });
        return label;
      },
      async loadInstalledApps() {
        set({ installedApps: await api.installedApps().catch(() => get().installedApps ?? []) });
      },
      async ensureAppIcons(paths) {
        const held = get().appIcons;
        const missing = [...new Set(paths)].filter((p) => !(p in held) && !iconsInFlight.has(p));
        if (missing.length === 0) return;
        for (const p of missing) iconsInFlight.add(p);
        try {
          const got = await api.appIcons(missing).catch(() => ({} as Record<string, string | null>));
          // A path main did not answer for is not one of its apps: held as null, so it is not asked again.
          set({ appIcons: { ...get().appIcons, ...Object.fromEntries(missing.map((p) => [p, got[p] ?? null])) } });
        } finally { for (const p of missing) iconsInFlight.delete(p); }
      },
      async connectApp(spaceId, connectorId, client) {
        const c = CONNECTORS.find((x) => x.id === connectorId);
        if (!c) throw new Error(`unknown connector ${connectorId}`);
        // One row per app, however many times Connect is pressed: a second press on a row whose
        // OAuth was abandoned restarts the flow on the SAME row rather than minting a twin.
        const name = connectorServerName(c);
        // `connectors` is keyed by space; `mcpServers` is whichever space's Connections page was
        // mounted last, so it is read only when that is this space.
        const panel = get().mcpPanelSpaceId === spaceId ? get().mcpServers : [];
        const existing = get().connectors[spaceId]?.find((s) => s.name === name) ?? panel.find((s) => s.name === name);
        // A row switched off in this space is switched back on: Connect never leaves it as it was.
        if (existing && !existing.enabled) {
          try { await api.setMcpEnabled(spaceId, existing.id, true); }
          catch (error) {
            return { kind: "refused", serverId: existing.id, reason: `Realm couldn't turn ${c.name} on in this space: ${error instanceof Error ? error.message : String(error)}` };
          }
          const on = (list: McpServer[]) => list.map((s) => (s.id === existing.id ? { ...s, enabled: true } : s));
          set({ mcpServers: on(get().mcpServers), connectors: { ...get().connectors, [spaceId]: on(get().connectors[spaceId] ?? []) } });
        }
        const server = existing ?? await get().addMcpServer({ spaceId, name, transport: c.transport, url: c.url });
        if (c.oauth === "none") return { kind: "added", serverId: server.id };
        // A vendor that issues no client on the fly gets the one the user registered, and the
        // callback through the site's HTTPS relay — the two are one decision (see `Connector.oauth`).
        if (client) await api.setMcpOauthClient(server.id, { ...client, relay: c.oauth === "app" });
        return { ...await get().beginMcpSignIn(server.id), serverId: server.id };
      },
      addSessionRef(sessionId, ref) {
        // Pointing a session at ITSELF is the one case that is never a mistake worth honouring: the
        // agent already has this transcript, and `agent_ask` on your own id blocks on yourself.
        if (ref.sessionId === sessionId) return "self";
        const refs = get().draftSessionRefs[sessionId] ?? [];
        if (refs.some((r) => r.sessionId === ref.sessionId)) return "duplicate";
        // Refused here as well as at the wire, for `addElementChip`'s reason: a ninth reference that
        // looked fine and then bounced on send leaves a message that cannot be posted.
        if (refs.length >= MAX_SESSION_REFS) return "full";
        set({ draftSessionRefs: { ...get().draftSessionRefs, [sessionId]: [...refs, ref] } });
        return "ok";
      },
      removeSessionRef(sessionId, refId) {
        const refs = get().draftSessionRefs[sessionId] ?? [];
        set({ draftSessionRefs: { ...get().draftSessionRefs, [sessionId]: refs.filter((r) => r.sessionId !== refId) } });
      },
      async spaceTabs(sessionId) {
        const { tabs } = await api.listTabs(sessionId);
        const view = get().view;
        return rankTabs(tabs, get().layout ?? view?.layout ?? { type: "leaf", id: "", itemId: null }, view?.sidePanes ?? {});
      },
      addDraftTabs(sessionId, tabs) {
        const have = get().draftTabs[sessionId] ?? [];
        const added = tabs.filter((t, i) => !have.some((h) => h.itemId === t.itemId) && tabs.findIndex((x) => x.itemId === t.itemId) === i)
          .slice(0, Math.max(0, MAX_TAB_REFS - have.length))
          .map(({ itemId, kind, title, favicon, url, path }): DraftTab => ({ itemId, kind, title, favicon, ...(url ? { url } : {}), ...(path ? { path } : {}), card: null }));
        if (added.length === 0) return;
        set({ draftTabs: { ...get().draftTabs, [sessionId]: [...have, ...added] } });
        for (const t of added) {
          void api.previewTab(sessionId, { itemId: t.itemId, kind: t.kind, title: t.title })
            .catch((): TabCard => ({ itemId: t.itemId, kind: t.kind, title: t.title, bytes: 0, truncated: false, closed: true }))
            .then((card) => {
              // Removed while it was read: the answer is for a card that is no longer there.
              const now = get().draftTabs[sessionId] ?? [];
              if (!now.some((x) => x.itemId === t.itemId)) return;
              set({ draftTabs: { ...get().draftTabs, [sessionId]: now.map((x) => (x.itemId === t.itemId ? { ...x, card } : x)) } });
            });
        }
      },
      removeDraftTab(sessionId, itemId) {
        const tabs = get().draftTabs[sessionId] ?? [];
        set({ draftTabs: { ...get().draftTabs, [sessionId]: tabs.filter((t) => t.itemId !== itemId) } });
      },
      async openTabCard(card) {
        const item = get().items.find((i) => i.id === card.itemId && !i.archived);
        if (!item) { get().toast({ text: `${card.title || "That tab"} is closed.`, tone: "info", icon: card.kind }); return; }
        await get().openItem(item.id);
      },
      addElementChip(sessionId, element) {
        const draft = get().drafts[sessionId] ?? "";
        const chips = get().draftElements[sessionId] ?? [];
        // Refused HERE rather than at the wire schema, which also caps at this number: a draft that
        // grew a ninth chip would look fine in the composer and then bounce on send, with the user
        // holding a message they cannot post and no idea which pick did it.
        if (chips.length >= MAX_ELEMENT_CHIPS) return null;
        const label = elementChipLabel(element, chips.map((c) => c.label));
        // Appended at the end rather than at the caret: the pick happened in a DIFFERENT pane, so
        // there is no caret here to speak of — the composer this lands in may never have been focused.
        const lead = draft === "" || /\s$/.test(draft) ? "" : " ";
        set({ draftElements: { ...get().draftElements, [sessionId]: [...chips, { label, element }] } });
        get().setDraft(sessionId, `${draft}${lead}${elementChipToken(label)} `);
        return label;
      },
      addAnnotationChip(sessionId, elements, shot) {
        const draft = get().drafts[sessionId] ?? "";
        const chips = get().draftElements[sessionId] ?? [];
        // Every pin is an element on the wire, so the cap counts them, not the one token — refused
        // here for `addElementChip`'s reason: a draft that would bounce on send must not be built.
        if (elements.length === 0 || chips.length + elements.length > MAX_ELEMENT_CHIPS) return null;
        const label = annotationChipLabel(elements.length, chips.map((c) => c.label));
        const pins = elements.map((element, i) => ({ label, element, pin: i + 1, ...(shot ? { shot } : {}) }));
        const lead = draft === "" || /\s$/.test(draft) ? "" : " ";
        set({ draftElements: { ...get().draftElements, [sessionId]: [...chips, ...pins] } });
        get().setDraft(sessionId, `${draft}${lead}${elementChipToken(label)} `);
        return label;
      },
      async refreshSkills(spaceId) {
        const { root, skills } = await api.listSkills(spaceId);
        set({ spaceSkills: { ...get().spaceSkills, [spaceId]: skills }, skillsRoot: root });
      },
      async refreshCommands(sessionId) {
        const session = get().sessions[sessionId];
        if (!session) return;
        const { commands } = await api.listCommands(session.spaceId, session.cwd || null);
        set({ sessionCommands: { ...get().sessionCommands, [sessionId]: commands } });
      },
      async expandCommand(sessionId, name, args) {
        const session = get().sessions[sessionId];
        if (!session) throw new Error(`no such session: ${sessionId}`);
        return api.expandCommand(session.spaceId, name, args, session.cwd || null);
      },
      getSandbox: (spaceId) => api.getSandbox(spaceId),
      setSandbox: (spaceId, prefs) => api.setSandbox(spaceId, prefs),
      async refreshScripts(spaceId) {
        const { scripts } = await api.listScripts(spaceId);
        set({ spaceScripts: { ...get().spaceScripts, [spaceId]: scripts } });
      },
      projectCwd: () => Object.values(get().environments).find((e) => e.kind === "primary")?.path ?? null,
      async searchProjectFiles(query, cwd = get().projectCwd()) {
        if (!cwd) return null;
        return api.projectFiles(cwd, query);
      },
      async searchProjectText(query) {
        const cwd = get().projectCwd(); if (!cwd) return null;
        return api.projectGrep(cwd, query);
      },
      readSkill: (spaceId, id) => api.readSkill(spaceId, id),
      readSkillFile: (spaceId, id, rel) => api.readSkillFile(spaceId, id, rel),
      async refreshSkillSources(spaceId) {
        const { sources } = await api.listSkillSources(spaceId);
        set({ spaceSkillSources: { ...get().spaceSkillSources, [spaceId]: sources } });
      },
      async addSkillScanRoot(spaceId, path) {
        await api.addSkillScanRoot(path);
        await Promise.all([get().refreshSkills(spaceId), get().refreshSkillSources(spaceId)]);
      },
      async removeSkillScanRoot(spaceId, path) {
        await api.removeSkillScanRoot(path);
        await Promise.all([get().refreshSkills(spaceId), get().refreshSkillSources(spaceId)]);
      },
      async pickAndAddSkillScanRoot(spaceId) {
        const path = await api.pickFolder();
        if (path) await get().addSkillScanRoot(spaceId, path);
      },
      async setSkillEnabled(spaceId, id, enabled) {
        // The spaceId travels verbatim: the store is a per-space disabled set, and writing any other
        // space's key is the named mutant this exists to kill. Re-read rather than patched locally, so
        // what the panel shows is what the server persisted.
        await api.setSkillEnabled(spaceId, id, enabled);
        await get().refreshSkills(spaceId);
      },
      async promoteSkill(spaceId, id) {
        // Same rule as setSkillEnabled: the VANTAGE space id travels verbatim — the server resolves
        // the profile from it. Passing anything else moves the skill into the wrong profile.
        await api.promoteSkill(spaceId, id);
        await get().refreshSkills(spaceId);
      },
      async demoteSkill(spaceId, id) {
        await api.demoteSkill(spaceId, id);
        await get().refreshSkills(spaceId);
      },
      async updateBundledSkill(spaceId, id) {
        await api.updateBundledSkill(id);
        await get().refreshSkills(spaceId);
      },
      async keepEditedSkill(spaceId, id) {
        await api.keepEditedSkill(id);
        await get().refreshSkills(spaceId);
      },
      testMcpServer: (id) => api.testMcpServer(id),
      cancelMcpTest: (id) => api.cancelMcpTest(id),
      async refreshMemory(spaceId) {
        const state = await api.getMemory(spaceId);
        set({ spaceMemory: { ...get().spaceMemory, [spaceId]: state } });
      },
      async saveMemoryDoc(spaceId, doc) {
        const state = await api.setMemory(spaceId, doc);
        set({ spaceMemory: { ...get().spaceMemory, [spaceId]: state } });
      },
      async setAgentsFile(spaceId, enabled) {
        const state = await api.setAgentsFile(spaceId, enabled);
        set({ spaceMemory: { ...get().spaceMemory, [spaceId]: state } });
      },
      async refreshProfileMemory(profileId) {
        const doc = await api.getProfileMemory(profileId);
        set({ profileMemory: { ...get().profileMemory, [profileId]: doc } });
      },
      async saveProfileMemoryDoc(profileId, doc) {
        const saved = await api.setProfileMemory(profileId, doc);
        // Patch every space snapshot that inherits this doc, so an open Memory surface reads what was
        // just written without waiting for its own refetch.
        const spaceMemory = Object.fromEntries(Object.entries(get().spaceMemory).map(([sid, m]) =>
          [sid, m.profile?.profileId === profileId ? { ...m, profile: { ...m.profile, doc: saved.doc } } : m]));
        set({ profileMemory: { ...get().profileMemory, [profileId]: saved }, spaceMemory });
      },
      async setProfileDocEnabled(spaceId, enabled) {
        // The per-space inheritance override — `memory.setProfileDocEnabled`, keyed by SPACE. The one
        // thing this must never do is touch the profile doc itself (the named W4 mutant: an inherited
        // row's toggle writing the defining scope's state).
        const state = await api.setProfileDocEnabled(spaceId, enabled);
        set({ spaceMemory: { ...get().spaceMemory, [spaceId]: state } });
      },
      async refreshMemoryLearning(profileId) {
        const on = memoryLearningOn(await api.getSetting(memoryLearningKey(profileId)));
        set({ memoryLearning: { ...get().memoryLearning, [profileId]: on } });
      },
      async setMemoryLearning(profileId, on) {
        // The server reads this row before every pass, so the switch is in force once it is written.
        await api.setSetting(memoryLearningKey(profileId), on);
        set({ memoryLearning: { ...get().memoryLearning, [profileId]: on } });
      },
      async refreshProfileMemoryRepo(profileId) {
        const [repo] = await api.getMemoryRepos({ profileId });
        set({ profileMemoryRepo: { ...get().profileMemoryRepo, [profileId]: repo ?? null } });
      },
      async refreshSpaceMemoryRepos(spaceId) {
        const repos = await api.getMemoryRepos({ spaceId });
        set({ spaceMemoryRepos: { ...get().spaceMemoryRepos, [spaceId]: repos } });
      },
      async createMemoryRepo(owner) {
        putRepo(await api.createMemoryRepo(owner));
        await get().refreshMemoryRepoLog(owner);
      },
      async attachMemoryRepo(owner) {
        const path = await api.pickFolder();
        if (!path) return;
        putRepo(await api.attachMemoryRepo(owner, path));
        await get().refreshMemoryRepoLog(owner);
      },
      async detachMemoryRepo(owner) {
        await api.detachMemoryRepo(owner);
        if (owner.scope === "profile") set({ profileMemoryRepo: { ...get().profileMemoryRepo, [owner.id]: null } });
        else set({ spaceMemoryRepos: { ...get().spaceMemoryRepos, [owner.id]: (get().spaceMemoryRepos[owner.id] ?? []).filter((r) => r.scope !== "space") } });
        set({ memoryRepoLog: { ...get().memoryRepoLog, [memoryRepoKey(owner)]: [] } });
      },
      async setMemoryRepoInherited(spaceId, enabled) {
        const repos = await api.setMemoryRepoInherited(spaceId, enabled);
        set({ spaceMemoryRepos: { ...get().spaceMemoryRepos, [spaceId]: repos } });
      },
      async refreshMemoryRepoLog(owner) {
        const commits = await api.memoryRepoLog(owner, 8);
        set({ memoryRepoLog: { ...get().memoryRepoLog, [memoryRepoKey(owner)]: commits } });
      },
      async setMemoryRepoRemote(owner, url) { putRepo(await api.setMemoryRepoRemote(owner, url)); },
      checkMemoryRepoRemote(owner) { return api.checkMemoryRepoRemote(owner); },
      async setMemoryRepoSync(owner, enabled, confirmPrivate = false) { putRepo(await api.setMemoryRepoSync(owner, enabled, confirmPrivate)); },
      async syncMemoryRepo(owner) { putRepo(await api.syncMemoryRepo(owner)); },
      async importClaudeMemory(owner, dryRun) {
        const r = await api.importClaudeMemory(owner, dryRun);
        if (!dryRun && r.sha !== null) await Promise.all([get().refreshMemoryRepoLog(owner), get().refreshMemoryRepoOf(owner)]);
        return r;
      },
      async claudeBackfill(profileId, run) {
        const r = await api.claudeBackfill(profileId, run);
        const owner = { scope: "profile" as const, id: profileId };
        if (run && r.sha !== null) await Promise.all([get().refreshMemoryRepoLog(owner), get().refreshMemoryRepoOf(owner)]);
        return r;
      },
      async setClaudeProject(profileId, project, into) {
        const r = await api.setClaudeProject(profileId, project, into);
        const owner = { scope: "profile" as const, id: profileId };
        if (r.sha !== null) await Promise.all([get().refreshMemoryRepoLog(owner), get().refreshMemoryRepoOf(owner)]);
        return r;
      },
      async refreshMemoryRepoOf(owner) {
        if (owner.scope === "profile") await get().refreshProfileMemoryRepo(owner.id);
        else await get().refreshSpaceMemoryRepos(owner.id);
      },
      async refreshMemorySources(sessionId) {
        const sources = await api.memorySources(sessionId);
        set({ sessionMemorySources: { ...get().sessionMemorySources, [sessionId]: sources } });
      },
      async refreshIconAssets(profileId) {
        await fetchIconAssets(profileId);
      },
      async generateIcon(profileId, prompt) {
        const asset = await api.generateIconAsset(profileId, prompt);
        markIconAssetMutation(profileId);
        set({ iconAssets: { ...get().iconAssets, [profileId]: [asset, ...(get().iconAssets[profileId] ?? [])] } });
        return asset;
      },
      async uploadIconImage(profileId) {
        const picked = await api.pickIconImage();
        if (!picked) return null;
        return get().uploadIconFile(profileId, { path: picked.path } as never);
      },
      async uploadIconFile(profileId, file) {
        // `uploadIconImage` above hands a bare `{ path }` through here so the two share one upload
        // path; a real File resolves through the preload bridge. The server checks the bytes (type,
        // size, SVG safety) — this only refuses what could never reach it.
        const path = "path" in file && typeof (file as { path?: unknown }).path === "string" && !(file instanceof File)
          ? (file as { path: string }).path : api.pathForFile(file);
        if (!path) throw new Error("That image has no file on disk. Drop one from the Finder, or upload it.");
        // Downscale before the bytes are sent: `icon_assets.data_text` holds them as base64 forever,
        // and a phone-sized photo is over the server's cap. Best-effort — a failure here uploads the
        // original, which the server accepts or refuses exactly as it did before.
        const compressed = await api.compressIconImage(path).catch(() => null);
        const asset = await api.uploadIconAsset(profileId, compressed?.path ?? path);
        markIconAssetMutation(profileId);
        set({ iconAssets: { ...get().iconAssets, [profileId]: [asset, ...(get().iconAssets[profileId] ?? [])] } });
        return asset;
      },
      async deleteIconAsset(profileId, id) {
        await api.deleteIconAsset(id);
        markIconAssetMutation(profileId);
        set({ iconAssets: { ...get().iconAssets, [profileId]: (get().iconAssets[profileId] ?? []).filter((a) => a.id !== id) } });
      },
      async attachFiles(sessionId, files) {
        const picked: PickedAttachment[] = [];
        // Paths first, in ONE round trip. The renderer knows a dropped item's name and Chromium's
        // idea of its type, and neither can tell a folder from an extensionless file — only a `stat`
        // can, which is why the answer is asked of main rather than guessed here. A failure falls
        // back to the guess: an attachment described a little wrongly beats a drop that does nothing.
        const paths = new Map<File, string>();
        for (const f of files) { const p = api.pathForFile(f); if (p) paths.set(f, p); }
        const described = new Map<string, PickedAttachment>();
        if (paths.size > 0) {
          try { for (const d of await api.describePaths([...paths.values()])) described.set(d.path, d); }
          catch { /* fall through to the name-derived guess below */ }
        }
        for (const f of files) {
          const path = paths.get(f);
          // A dropped file is already on disk. A pasted one is not — and every adapter's contract is a
          // path, so it has to be written out before it can be attached at all.
          if (path) picked.push(described.get(path) ?? { path, mime: f.type || mimeForPath(f.name || path), name: f.name || basenameOf(path), size: f.size });
          else picked.push(await api.saveTempAttachment(f.name || "pasted", f.type, new Uint8Array(await f.arrayBuffer())));
        }
        addAttachments(sessionId, picked);
      },
      async attachFromPicker(sessionId) { addAttachments(sessionId, await api.pickFiles()); },
      async attachFoldersFromPicker(sessionId) { addAttachments(sessionId, await api.pickFolders()); },
      attachPicked(sessionId, picked) { addAttachments(sessionId, picked); },
      async attachPaths(sessionId, paths) {
        const described = await api.describePaths([...paths]);
        // Main describes only what is on disk, so a missing file comes back as nothing at all — said
        // here, rather than as a click that added no chip.
        const gone = paths.filter((p) => !described.some((d) => d.path === p));
        if (gone.length > 0) get().toast({ tone: "warning", text: `No longer on disk: ${gone.map((p) => basenameOf(p)).join(", ")}` });
        addAttachments(sessionId, described);
      },
      removeAttachment(sessionId, path) {
        const left = (get().pendingAttachments[sessionId] ?? []).filter((a) => a.path !== path);
        set({ pendingAttachments: { ...get().pendingAttachments, [sessionId]: left } });
      },
      async ensureSessionTerminal(sessionId) {
        if (get().sessionTerminals[sessionId]) return;
        const pending = ensuringTerminal.get(sessionId);
        if (pending) return pending;
        const p = api.openSessionTerminal(sessionId)
          .then(({ terminalId }) => { set({ sessionTerminals: { ...get().sessionTerminals, [sessionId]: terminalId } }); })
          .finally(() => { ensuringTerminal.delete(sessionId); });
        ensuringTerminal.set(sessionId, p);
        return p;
      },
      async showSessionTerminal(sessionId) {
        if (get().terminalDock === "bottom") { get().toggleSessionDock(sessionId, { kind: "terminal" }); return; }
        await showTerminalTab(sessionId);
      },
      async openQuickChat() {
        if (get().quickChat) return;
        // There may be one already, made in the panel or in another window: this page shows that one.
        await restoreQuickChat(await api.getSetting(SETTING_QUICK_CHAT), true);
        if (get().quickChat) { if (!inQuickChatPanel()) await persistQuickChat(); return; }
        const sid = get().activeSpaceId; if (!sid) return;
        /* Unlisted: no item row, so no sidebar entry, no pinned tile, no palette hit, no Library row
           and no pane. The window is the only place this conversation is ever shown — which is also
           why it is not confined to the space it happens to run in. The server picks its engine and
           model from the Quick chat model setting, not from the last pane's. */
        const { session } = await api.startQuickChat(sid);
        // Unconditional, unlike every other create: the quick chat outlives the active space, so its
        // row has to be in `sessions` whichever space is current (see `keepQuickChatSession`).
        set({ sessions: { ...get().sessions, [session.id]: session }, sessionStatus: { ...get().sessionStatus, [session.id]: session.status },
          sessionSpace: { ...get().sessionSpace, [session.id]: session.spaceId }, quickChat: { sessionId: session.id, keptIn: null } });
        await get().openSession(session.id);
        await persistQuickChat();
      },
      async closeQuickChat() {
        const qc = get().quickChat;
        if (!qc) return;
        // Cleared FIRST so the window goes at once. The delete is a round trip, and a window that sat
        // there waiting for it would look like a close that had not worked.
        if (qc.keptIn) { set({ quickChat: null }); await persistQuickChat(); return; }
        forgetQuickChat(qc.sessionId);
        await persistQuickChat();
        // There is no item to delete THROUGH — an unlisted session has none — so this is the route.
        await api.deleteSession(qc.sessionId);
      },
      async keepQuickChat(spaceId) {
        const qc = get().quickChat;
        if (!qc) return;
        const { session } = await api.keepSession(qc.sessionId, spaceId);
        mergeSession(session);
        set({ quickChat: { sessionId: session.id, keptIn: spaceId } });
        if (inProfile(spaceId)) await loadSpaceItems(spaceId);
        await persistQuickChat();
      },
      async openKeptQuickChat() {
        const qc = get().quickChat;
        if (!qc?.keptIn) return;
        await get().closeQuickChat();
        // The panel has no panes: a Realm window comes forward on the session instead.
        if (inQuickChatPanel()) { window.realm?.quickChatPanel?.openInRealm({ sessionId: qc.sessionId, spaceId: qc.keptIn }); return; }
        await get().revealSession(qc.sessionId, qc.keptIn);
      },
      setQuickChatPos(pos) { set({ quickChatPos: pos }); scheduleQuickChatPersist(); },
      async syncQuickChat() { await followQuickChat(await api.getSetting(SETTING_QUICK_CHAT)); },
      async showQuickChatPanel() {
        // A chat saved to a space since the panel was last open lives there now: this starts a new one.
        if (get().quickChat?.keptIn) await get().closeQuickChat();
        await get().boot();
        if (!get().quickChat) await get().openQuickChat();
      },
      openViewer(input) {
        const files = input.files.filter((f) => f.path !== "");
        if (files.length === 0) return;
        const sessionId = input.sessionId && reachableSession(input.sessionId) ? input.sessionId : null;
        const focused = typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null;
        const before = get().viewer;
        if (before) discardUnsavedViewerSession(before);
        set({ viewer: {
          look: ++looks,
          files: [...files], index: Math.max(0, Math.min(input.index ?? 0, files.length - 1)),
          sessionId, started: null, spaceId: (sessionId && get().sessionSpace[sessionId]) || input.spaceId || null,
          thread: null, detached: null, pick: null, marking: null, opener: input.opener ?? focused,
        } });
        holdViewerSession();
      },
      showViewerFile(file) {
        const v = get().viewer; if (!v) return;
        const at = v.files.findIndex((f) => f.path === file.path);
        if (at === v.index) return;
        if (at >= 0) set({ viewer: { ...v, index: at, detached: null, marking: null } });
        else set({ viewer: { ...v, files: [...v.files.slice(0, v.index + 1), file, ...v.files.slice(v.index + 1)], index: v.index + 1, detached: null, marking: null } });
        holdViewerSession();
      },
      closeViewer() {
        const v = get().viewer;
        if (!v) return;
        set({ viewer: null });
        discardUnsavedViewerSession(v);
      },
      openVoice(sessionId, held = false) {
        get().closeViewer();
        set({ voice: { sessionId, held } });
      },
      closeVoice() { if (get().voice) set({ voice: null }); },
      async sendSpoken(id, text) {
        const st = get().sessionStatus[id];
        if (st !== "running" && st !== "waiting_permission") { const moved = movedAt(id, Date.now()); if (moved) set(moved); }
        await api.sendSpoken(id, text);
      },
      fillFromView(sessionId, text) {
        const draft = (get().drafts[sessionId] ?? "").replace(/\n+$/, "");
        get().setDraft(sessionId, draft === "" ? text : `${draft}\n${text}`);
        set({ viewFills: { ...get().viewFills, [sessionId]: (get().viewFills[sessionId] ?? 0) + 1 } });
      },
      async sendFromView(id, text, title) {
        const st = get().sessionStatus[id];
        if (st !== "running" && st !== "waiting_permission") { const moved = movedAt(id, Date.now()); if (moved) set(moved); }
        await api.sendFromView(id, text, title);
      },
      async loadVoicePrefs() { set({ voicePrefs: readVoicePrefs(await api.getSetting(VOICE_PREFS_KEY)) }); },
      async setVoicePrefs(patch) {
        const next = readVoicePrefs({ ...get().voicePrefs, ...patch });
        set({ voicePrefs: next });
        await api.setSetting(VOICE_PREFS_KEY, next);
      },
      stepViewer(delta) {
        const v = get().viewer; if (!v) return;
        const index = Math.max(0, Math.min(v.index + delta, v.files.length - 1));
        if (index === v.index) return;
        set({ viewer: { ...v, index, detached: null, marking: null } });
        holdViewerSession();
      },
      addViewerFiles(paths, show) {
        const v = get().viewer; if (!v) return;
        const known = new Set(v.files.map((f) => f.path));
        const fresh = [...new Set(paths)].filter((p) => !known.has(p)).map((path) => ({ path }));
        if (fresh.length === 0) return;
        const files = [...v.files.slice(0, v.index + 1), ...fresh, ...v.files.slice(v.index + 1)];
        const isImage = (path: string) => mediaKindFor(mimeForPath(path)) === "image";
        const version = show && !v.version && isImage(fresh[0]!.path) && isImage(v.files[v.index]!.path)
          ? { version: { original: v.files[v.index]!.path, made: fresh[0]!.path } } : {};
        set({ viewer: { ...v, files, ...version, ...(show ? { index: v.index + 1, detached: null, marking: null } : {}) } });
      },
      setViewerMarks(marking) { const v = get().viewer; if (v) set({ viewer: { ...v, marking } }); },
      detachViewerFile(path) { const v = get().viewer; if (v) set({ viewer: { ...v, detached: path } }); },
      setViewerTarget(target) { const v = get().viewer; if (v) set({ viewer: { ...v, target } }); },
      async saveViewerSession(open) {
        const v = get().viewer;
        const id = v?.started, spaceId = v?.spaceId;
        if (!v || !id || !spaceId) return;
        if (!v.saved) {
          const { session } = await api.keepSession(id, spaceId);
          mergeSession(session);
          const now = get().viewer;
          if (now?.look === v.look) set({ viewer: { ...now, saved: true } });
          if (inProfile(spaceId)) await loadSpaceItems(spaceId);
        }
        if (!open) return;
        get().closeViewer();
        await get().revealSession(id, spaceId);
      },
      pickViewerAgent(agentKind, model) {
        const v = get().viewer;
        if (v) set({ viewer: { ...v, pick: { ...(v.pick ?? draftRun(agentKind)), agentKind, model } } });
      },
      setViewerOptions(o) {
        const v = get().viewer;
        if (v) set({ viewer: { ...v, pick: withOptions(v.pick ?? draftRun(get().lastAgentKind ?? FALLBACK_AGENT), o) } });
      },
      async sendFromViewer(text) {
        // Read before the awaits below, for `dispatchDraft`'s reason (`app-drive-lease.ts`).
        const drivenBy = appDriver();
        const v = get().viewer; if (!v) return;
        const file = v.files[v.index]; if (!file) return;
        let sessionId = ownerOf(v, file, reachableSession);
        if (!sessionId) {
          /* Nobody to ask — a file whose session is gone, a documents pane of its own. The question
             starts a session in the file's own space while that still exists, which is where work on
             the file belongs, and otherwise in the space on screen. Made at the send, not at the open:
             looking at a file is not asking about it, and a session per look would be litter. */
          const home = file.from?.spaceId ?? v.spaceId;
          const sid = home && get().spaces.some((sp) => sp.id === home) ? home : get().activeSpaceId;
          if (!sid) return;
          const agentKind = v.pick?.agentKind ?? get().lastAgentKind ?? FALLBACK_AGENT;
          const created = await api.createSession({ spaceId: sid, agentKind, model: v.pick?.model ?? null, effort: v.pick?.effort ?? null, unlisted: true,
            ...(v.pick?.permissionMode ? { permissionMode: v.pick.permissionMode } : {}) });
          // Fast mode is a column a session is made without: set before the send starts the agent, which
          // reads the row, so the first answer is already a fast one.
          const session = v.pick?.fastMode ? await api.setSessionOptions(created.session.id, { fastMode: true }) : created.session;
          rememberAgent(agentKind);
          mergeSession(session);
          sessionId = session.id;
          // The viewer's own from here — of this file and of every other with nobody to ask — and held
          // at once, so a second send while the first is in flight asks the same session.
          const now = get().viewer;
          if (now) set({ viewer: { ...now, started: sessionId, saved: false, spaceId: sid, target: now.target === "new" ? sessionId : now.target } });
        }
        if (!get().transcripts[sessionId]) await get().openSession(sessionId);
        const kind = get().sessions[sessionId]?.agentKind ?? v.pick?.agentKind ?? FALLBACK_AGENT;
        const from = get().transcripts[sessionId]?.t.blocks.length ?? 0;
        const at = Date.now();
        /* The file goes as an attachment, described by main like any picked file. The one refusal is
           the prompter's own, narrowed to where it bites: an image the agent inlines has to fit in the
           request. Anything handed over as a path has no such limit, and a long video asked about is
           exactly that case. */
        const viewed: Attachment[] = [];
        if (v.detached !== file.path) {
          const [d] = await api.describePaths([file.path]).catch(() => []);
          if (!d) get().toast({ tone: "warning", text: `No longer on disk: ${basenameOf(file.path)}` });
          else if (attachmentDisposition(kind, d.mime) === "inline" && d.size > MAX_ATTACHMENT_BYTES) {
            get().toast({ tone: "warning", text: `Too large to attach — the limit is ${formatAttachmentSize(MAX_ATTACHMENT_BYTES)}: ${d.name} (${formatAttachmentSize(d.size)})` });
          } else viewed.push({ path: d.path, mime: d.mime });
        }
        const extras = (get().pendingAttachments[VIEWER_SLOT] ?? []).filter((a) => !viewed.some((w) => w.path === a.path));
        await api.sendMessage(sessionId, text, [...viewed, ...extras.map(({ path, mime }) => ({ path, mime }))], [], [], undefined, [], [], undefined, undefined, drivenBy);
        // Only after the send lands, as `sendMessage` does: a refused send keeps its files.
        const cur = get().viewer;
        if (cur) set({ viewer: { ...cur, detached: null, thread: cur.thread?.sessionId === sessionId ? cur.thread : { sessionId, from, at } } });
        if (extras.length > 0) {
          const sent = new Set(extras.map((a) => a.path));
          set({ pendingAttachments: { ...get().pendingAttachments, [VIEWER_SLOT]: (get().pendingAttachments[VIEWER_SLOT] ?? []).filter((a) => !sent.has(a.path)) } });
        }
      },
      toggleSessionDock(sessionId, dock) {
        const cur = get().sessionDock[sessionId];
        // Same thing again closes it — which is what makes the opener a toggle without every opener
        // having to hold its own idea of whether it is the one currently showing.
        if (cur && cur.kind === dock.kind) {
          get().closeSessionDock(sessionId);
          return;
        }
        set({ sessionDock: { ...get().sessionDock, [sessionId]: dock } });
      },
      closeSessionDock(sessionId) {
        const { [sessionId]: _gone, ...rest } = get().sessionDock;
        set({ sessionDock: rest });
      },
      async refreshGitInfo(cwd) {
        const info = await api.gitInfo(cwd);
        set({ gitInfo: { ...get().gitInfo, [cwd]: info } });
      },
      async refreshDiff(cwd) {
        await readDiff(cwd);
        await get().refreshGitInfo(cwd);
      },
      async refreshAllDiffs() {
        await Promise.all(Object.keys(get().diffs).map((cwd) => get().refreshDiff(cwd)));
      },
      headImage(cwd, path) { return api.headImage(cwd, path); },
      async loadPatch(cwd, path, staged) {
        const key = patchKey(cwd, path, staged);
        if (get().patches[key]) return;
        const patch = await api.fileDiff(cwd, path, staged);
        set({ patches: { ...get().patches, [key]: patch } });
      },
      async stagePaths(cwd, paths) {
        if (paths.length === 0) return;
        await api.stagePaths(cwd, paths);
        // Both sides of every touched path are now different patches. Drop them BEFORE refreshing so
        // an expanded row cannot render the pre-staging hunks under the post-staging label.
        set({ patches: dropPatches(get().patches, cwd, paths) });
        await get().refreshDiff(cwd);
      },
      async unstagePaths(cwd, paths) {
        if (paths.length === 0) return;
        await api.unstagePaths(cwd, paths);
        set({ patches: dropPatches(get().patches, cwd, paths) });
        await get().refreshDiff(cwd);
      },
      setCommitMessage(cwd, text) { set({ commitMessages: { ...get().commitMessages, [cwd]: text } }); },
      async ship(input) {
        if (get().shipping[input.cwd]) return; // one ship per checkout; the button is disabled too
        set({ shipping: { ...get().shipping, [input.cwd]: true } });
        try {
          const result = await api.ship(input);
          set({ shipResults: { ...get().shipResults, [input.cwd]: result } });
          // A commit that landed has emptied the index; the message it used has been spent.
          if (result.commit.state === "committed") get().setCommitMessage(input.cwd, "");
        } finally {
          const { [input.cwd]: _done, ...rest } = get().shipping;
          set({ shipping: rest });
        }
        // Unconditional: a rejected push still leaves a commit the pane must stop offering to make.
        await get().refreshDiff(input.cwd);
      },
      async openDiff(environmentId, targetLeafId = null) {
        const env = get().environments[environmentId];
        if (!env) return;
        // The checkout's own space: a diff of another space's worktree is that space's item.
        const sid = env.spaceId;
        // One diff per environment: a second "show changes" on the same checkout goes to the one that
        // already exists rather than accumulating identical tabs.
        const held = get().items.find((i) => i.kind === "diff" && i.refId === environmentId);
        let itemId = held?.id;
        // Named "Changes" alone: the branch is a line inside the view now, not the tab's name. One
        // made when it was the name is renamed the next time it is opened.
        if (held?.title.startsWith("Changes · ")) await get().updateItem({ id: held.id, title: "Changes" });
        if (!itemId) {
          const created = await api.createItem(sid, "diff", "Changes", environmentId);
          await loadSpaceItems(sid);
          if (!inProfile(sid)) return;
          itemId = created.id;
        }
        if (targetLeafId !== null) { await get().openItem(itemId, targetLeafId); return; }
        const layout = get().layout ?? emptyLayout();
        // On screen already — a tab, or a pane someone made of it: go there.
        if (findLeafOfItem(layout, itemId)) { await get().openItem(itemId); return; }
        /* A TAB of a side pane, never a column of its own (the owner, 10-04: "the diff changes should
           also be a tab instead of its own pane"). Beside a session and its browser it was a third
           column a third of the window wide. Every way in — the branch chip, `/diff`, the
           summary, a space's page, a transcript's Review — comes through here, so every one of them
           lands the same way: in the side pane of the session working in this checkout when one is on
           screen, else of the pane in focus. With nothing on screen to be beside, the empty pane
           takes it. */
        const mains = primaryLeaves(layout).map((leaf) => leaf.itemId).filter((id): id is string => id !== null);
        const items = get().items;
        const working = mains.find((id) => {
          const item = items.find((i) => i.id === id);
          return item?.kind === "session" && get().sessions[item.refId]?.environmentId === environmentId;
        });
        const focused = get().focusedLeafId ? columnOf(layout, get().focusedLeafId)?.itemId ?? null : null;
        const owner = working ?? focused ?? mains[0] ?? null;
        if (owner && await openInSidePaneOf(owner, itemId, { focus: true })) return;
        await get().openItem(itemId);
      },
      async openDocuments(environmentId = null, targetLeafId = null, beside = false, spaceId = null) {
        // The checkout's space when one is named; else the session's it is opened beside; else the
        // named or current space, whose primary checkout the server resolves.
        const sid = (environmentId ? get().environments[environmentId]?.spaceId : undefined) ?? spaceFor(spaceId ?? besideSpace(beside));
        if (!sid) return null;
        // No local "is it already open?" check, unlike openDiff: the SERVER enforces one workspace per
        // environment and returns the existing pair, so this call is idempotent and already answers
        // the question. Doing it here as well would need the environment id the caller may not have
        // passed (the primary checkout is resolved server-side) plus a cache of workspace rows to
        // resolve it against — two new pieces of state to keep honest, for an answer already in hand.
        const made = await api.createDocuments(sid, environmentId ?? undefined);
        const layout = get().layout;
        if (layout && findLeafOfItem(layout, made.itemId)) await get().openItem(made.itemId, targetLeafId);
        else await adoptItem(sid, made.itemId, targetLeafId, beside);
        return made;
      },
      async openDocumentPath(path, environmentId = null, spaceId = null, at = {}) {
        const sid = (environmentId ? get().environments[environmentId]?.spaceId : undefined) ?? spaceFor(spaceId);
        if (!sid) return;
        const opened = await api.openDocumentPath(sid, path, environmentId ?? undefined, at.base);
        // Asked before the pane is brought up, so a pane this open is about to mount finds it there. A
        // line the path itself carried (`report.py:42`) is the server's reading of it.
        const line = at.line ?? opened.line ?? undefined;
        if (line) set({ documentsAsk: { documentsId: opened.documentsId, seq: ++documentsAskSeq, path: opened.path, line } });
        const layout = get().layout;
        if (layout && findLeafOfItem(layout, opened.itemId)) { await get().openItem(opened.itemId); return; }
        await adoptItem(sid, opened.itemId, null, at.beside ?? false);
      },
      async applyDocumentOpenRequested({ spaceId, itemId, openedBy }) {
        if (!inProfile(spaceId)) return;
        const leaf = findLeafOfItem(get().layout ?? emptyLayout(), itemId);
        // On screen in a pane of its own: the pane opens the tab itself.
        if (leaf && !leaf.tabs) return;
        // On screen as the tab showing, likewise. A tab behind another comes to the front below.
        if (leaf && leaf.itemId === itemId) return;
        await get().refreshItems(spaceId);
        // An agent's document goes where its browsers go: the side pane of the session that asked —
        // kept for when that session is shown, if none of its chain is on screen now.
        if (openedBy && await get().openInSidePane(openedBy, itemId)) return;
        if (leaf) return;
        if (openedBy && await keepInSidePane(openedBy, itemId)) return;
        await get().openItemBesideQuiet(itemId);
      },
      async startLecture(title, spaceId = null) {
        const sid = spaceFor(spaceId); if (!sid) return;
        const clean = title.trim();
        const stamp = localDateStamp(new Date());
        // The notes take the main view, in the focused pane's place — what was there stays in its
        // space — and the session to ask things during class opens beside them.
        const r = await api.startLecture(sid, clean);
        await adoptItem(sid, r.itemId, null);
        const agentKind = get().lastAgentKind ?? FALLBACK_AGENT;
        const { session, itemId } = await api.createSession({ spaceId: sid, agentKind, title: `Lecture assistant · ${clean || stamp}` });
        rememberAgent(agentKind);
        if (inProfile(sid)) mergeSession(session);
        await adoptItem(sid, itemId, null, true);
        await get().openSession(session.id);
      },
      async wrapUpLecture(lecture, spaceId = null) {
        const drivenBy = appDriver();
        const sid = spaceFor(spaceId); if (!sid) return;
        const space = get().spaces.find((sp) => sp.id === sid);
        const agentKind = get().lastAgentKind ?? FALLBACK_AGENT;
        const { session, itemId } = await api.createSession({ spaceId: sid, agentKind, title: `Wrap up · ${lecture.title}` });
        rememberAgent(agentKind);
        if (inProfile(sid)) mergeSession(session);
        await adoptItem(sid, itemId, null, true);
        await get().openSession(session.id);
        await get().sendMessage(session.id, lectureWrapUpPrompt(lecture, { course: space?.name ?? "this course" }), undefined, drivenBy);
      },
      async listLectures(spaceId = null) {
        const sid = spaceFor(spaceId); if (!sid) return [];
        return api.listLectures(sid);
      },
      listMeetingNotes: (spaceId) => api.listMeetingNotes(spaceId),
      previewInfo: () => api.previewInfo(),
      readGuideProgress: (documentsId, path) => api.readGuideProgress(documentsId, path),
      recordGuideAttempt: (documentsId, path, topic, correct, total) => api.recordGuideAttempt(documentsId, path, topic, correct, total),
      writeGuideStorage: (documentsId, path, storage) => api.writeGuideStorage(documentsId, path, storage),
      plynnList: () => api.plynnList(),
      async plynnImport(files, spaceId = null) {
        const sid = spaceFor(spaceId); if (!sid) throw new Error("no space to import into");
        const r = await api.plynnImport(sid, files);
        await get().refreshItems(sid);
        return r;
      },
      getDocuments: (documentsId) => api.getDocuments(documentsId),
      setDocumentTabs: (documentsId, openPaths, activePath, pinnedPaths) => api.setDocumentTabs(documentsId, openPaths, activePath, pinnedPaths),
      detachDocuments: (documentsId) => api.detachDocuments(documentsId),
      listDocumentEntries: (documentsId, dir) => api.listDocumentEntries(documentsId, dir),
      readDocument: (documentsId, path) => api.readDocument(documentsId, path),
      writeDocument: (documentsId, path, text, baseHash) => api.writeDocument(documentsId, path, text, baseHash),
      createDocumentFile: (documentsId, path, kind, title) => api.createDocumentFile(documentsId, path, kind, title),
      createDocumentFolder: (documentsId, path) => api.createDocumentFolder(documentsId, path),
      renameDocumentFile: (documentsId, from, to) => api.renameDocumentFile(documentsId, from, to),
      async requestReview(environmentId) {
        if (get().reviewing[environmentId]) return; // the button is disabled too; the server refuses regardless
        set({ reviewing: { ...get().reviewing, [environmentId]: true } });
        try { await api.requestReview(environmentId); }
        catch (e) {
          // The request never started a run — the flag must not stick on a refusal.
          const { [environmentId]: _x, ...reviewing } = get().reviewing;
          set({ reviewing });
          throw e;
        }
        // Stays true until the verdict's review.changed lands (applyReviewChanged clears it).
      },
      async refreshReview(environmentId) {
        const { review } = await api.getReview(environmentId);
        set({ reviews: { ...get().reviews, [environmentId]: review } });
      },
      async dismissReview(environmentId) {
        await api.dismissReview(environmentId);
        // Applied locally too: the broadcast confirms, but the ✕ must not wait a round trip.
        set({ reviews: { ...get().reviews, [environmentId]: null } });
      },
      applyReviewChanged({ environmentId, review }) {
        const { [environmentId]: _done, ...reviewing } = get().reviewing;
        set({ reviews: { ...get().reviews, [environmentId]: review }, reviewing });
      },
      applyBrowserClosed(browserId) { api.destroyBrowserView(browserId); },
      async refreshDelegatedRuns(sessionId) {
        const { running, groups, strain } = await api.listDelegatedRuns(sessionId);
        setDelegation(sessionId, running, groups ?? []);
        if (strain !== undefined) setStrain(sessionId, strain);
        readRunningSubagents(sessionId);
      },
      retryDelegationReports(sessionId, groupId) { return api.retryDelegationReports(sessionId, groupId); },
      applyDelegationChanged({ sessionId, running, childId, placesOnly, group, strain }) {
        if (strain !== undefined) setStrain(sessionId, strain);
        const groups = group ? [...(get().delegationGroups[sessionId] ?? [])] : undefined;
        if (group && groups) {
          const index = groups.findIndex((entry) => entry.id === group.id);
          if (group.status === "delivered") {
            if (index >= 0) groups.splice(index, 1);
          } else if (index >= 0) groups[index] = group;
          else groups.push(group);
        }
        setDelegation(sessionId, running, groups);
        // Only the line moved up: no row of the list changed.
        if (placesOnly) return;
        // The same moment is a change in the lead's list of sub-agents — one began, settled, or was
        // collected — wherever that list is being read: its Agents tab, or its transcript's lines.
        if (!get().subagents[sessionId] && !get().transcripts[sessionId]) return;
        // One run moved in a list already held: that row is read and put in its place. A list still
        // being read is read again, since the read in flight may have been answered before the change.
        if (childId && get().subagents[sessionId] && !readingSubagents.has(sessionId)) void get().run(() => patchSubagent(sessionId, childId));
        else void get().run(() => get().refreshSubagents(sessionId));
      },
      async refreshSubagents(sessionId) {
        const read = api.listDelegatedChildren(sessionId).then(({ children, dismissed, nextBefore, total }) => {
          // Rows older than this page came from Show older or were read alone. The older pages keep
          // their cursor only while they still reach this page: when more than a page began since,
          // the rows between are held by neither, so the cursor starts again under this page and only
          // the rows running or read alone stay. A row in this page's span that it lacks was deleted.
          const top = pagesTop.get(sessionId) ?? null;
          const reaches = nextBefore !== null && top !== null && !olderThan(top, nextBefore);
          const alone = readAlone.get(sessionId);
          const running = get().delegatedRuns[sessionId] ?? [];
          const kept = nextBefore ? (get().subagents[sessionId] ?? []).filter((c) => olderThan(c.session, nextBefore)
            && (reaches || alone?.has(c.session.id) || running.some((r) => r.sessionId === c.session.id))) : [];
          const last = children.at(-1);
          pagesTop.set(sessionId, last ? { createdAt: last.session.createdAt, id: last.session.id } : null);
          set({
            subagents: { ...get().subagents, [sessionId]: [...kept, ...children] },
            subagentsBefore: { ...get().subagentsBefore, [sessionId]: reaches ? get().subagentsBefore[sessionId] ?? null : nextBefore },
            dismissedSubagents: { ...get().dismissedSubagents, [sessionId]: dismissed },
          });
          setTotal(sessionId, total);
          readRunningSubagents(sessionId);
        });
        readingSubagents.set(sessionId, read);
        try { await read; } finally { if (readingSubagents.get(sessionId) === read) readingSubagents.delete(sessionId); }
      },
      loadOlderSubagents(sessionId) {
        const before = get().subagentsBefore[sessionId];
        if (!before) return Promise.resolve();
        const reading = readingOlderSubagents.get(sessionId);
        if (reading) return reading;
        const read = api.listDelegatedChildren(sessionId, before).then(({ children, nextBefore, total }) => {
          // A re-read that moved the cursor meanwhile holds a different run of pages.
          const now = get().subagentsBefore[sessionId];
          if (!now || now.createdAt !== before.createdAt || now.id !== before.id) return;
          // In order, not under the held rows: those can include an older one read alone.
          const held = get().subagents[sessionId] ?? [];
          set({
            subagents: { ...get().subagents, [sessionId]: [...held, ...children.filter((c) => !held.some((h) => h.session.id === c.session.id))].sort(byStart) },
            subagentsBefore: { ...get().subagentsBefore, [sessionId]: nextBefore },
          });
          setTotal(sessionId, total);
        }).finally(() => readingOlderSubagents.delete(sessionId));
        readingOlderSubagents.set(sessionId, read);
        return read;
      },
      loadSubagent(sessionId, childId) {
        const held = get().subagents[sessionId];
        if (!held || held.some((c) => c.session.id === childId) || (get().subagentsBefore[sessionId] ?? null) === null
          || get().subagentMisses[sessionId]?.includes(childId)) return Promise.resolve();
        const key = `${sessionId}:${childId}`;
        const reading = readingSubagent.get(key);
        if (reading) return reading;
        const read = api.getDelegatedChild(sessionId, childId).then((child) => {
          const now = get().subagents[sessionId];
          if (!now || now.some((c) => c.session.id === childId)) return;
          if (child) {
            readAlone.set(sessionId, new Set(readAlone.get(sessionId)).add(childId));
            set({ subagents: { ...get().subagents, [sessionId]: placeSubagent(now, child) } });
            return;
          }
          set({ subagentMisses: { ...get().subagentMisses, [sessionId]: [...(get().subagentMisses[sessionId] ?? []), childId] } });
          // A sub-agent's own sub-agent is listed under it, so it is that one that is read.
          const parent = (get().sessions[childId] ?? get().allSessions[childId])?.dispatchedBy?.sessionId;
          if (parent && parent !== sessionId) return get().loadSubagent(sessionId, parent);
        }).finally(() => readingSubagent.delete(key));
        readingSubagent.set(key, read);
        return read;
      },
      loadSubagents(sessionId) {
        return readingSubagents.get(sessionId) ?? get().refreshSubagents(sessionId);
      },
      async addSubAgent(input) {
        await api.addTeammate(input);
      },
      async dismissSubagent(leadId, id) {
        set({ dismissedSubagents: { ...get().dismissedSubagents, [leadId]: [...(get().dismissedSubagents[leadId] ?? []), id] } });
        const { dismissed } = await api.dismissSubagent(leadId, id);
        set({ dismissedSubagents: { ...get().dismissedSubagents, [leadId]: dismissed } });
      },
      async openAgentsTab(sessionId, ask) {
        const compose = ask?.compose || ask?.plan !== undefined;
        if (compose) set({ agentsAsk: { ...get().agentsAsk, [sessionId]: { plan: ask?.plan, n: (get().agentsAsk[sessionId]?.n ?? 0) + 1 } } });
        const shown = compose ? null : ask?.childId;
        if (shown !== undefined) { await get().hydrateAgentsShown(); get().showSubagent(sessionId, shown); }
        const sid = get().sessions[sessionId]?.spaceId ?? get().allSessions[sessionId]?.spaceId;
        if (!sid) return;
        const { itemId } = await api.agentsTab(sessionId);
        // Opened on one sub-agent — from the lead's transcript, its bar, a card — the tab is shown and
        // the keyboard stays in the lead's prompter, which is what the person was in. Not where the
        // person has dragged the tab into the split: that is theirs, and is gone to as it is.
        const layout = get().layout ?? emptyLayout();
        const at = findLeafOfItem(layout, itemId);
        const quiet = typeof ask?.childId === "string" && (!at || at.id === findPanel(layout)?.id);
        if (quiet && !get().items.some((i) => i.id === itemId)) await loadSpaceItems(sid);
        if (quiet && await get().openInSidePane(sessionId, itemId, { show: true })) return;
        // Already a tab somewhere: brought to the front where it is. Otherwise the documents button's
        // route — a tab of this session's side pane, with the keyboard, because a person asked.
        if (at) { await get().openItem(itemId); return; }
        await adoptItem(sid, itemId, null, { sessionId });
      },
      async openAppView(sessionId, view) {
        const sid = get().sessions[sessionId]?.spaceId ?? get().allSessions[sessionId]?.spaceId;
        if (!sid) return;
        // One tab per view, found by its id: a second Open goes to the tab that is already there.
        let itemId = get().items.find((i) => i.kind === "app-view" && i.refId === view.viewId)?.id;
        if (!itemId) {
          const created = await api.createItem(sid, "app-view", `${view.serverName} · ${view.tool}`, view.viewId);
          itemId = created.id;
        }
        if (findLeafOfItem(get().layout ?? emptyLayout(), itemId)) { await get().openItem(itemId); return; }
        await adoptItem(sid, itemId, null, { sessionId });
      },
      async openAgentView(sessionId, ref, title) {
        const sid = get().sessions[sessionId]?.spaceId ?? get().allSessions[sessionId]?.spaceId;
        if (!sid) return;
        let itemId = get().items.find((i) => i.kind === "app-view" && i.refId === ref)?.id;
        if (!itemId) itemId = (await api.createItem(sid, "app-view", title, ref)).id;
        if (findLeafOfItem(get().layout ?? emptyLayout(), itemId)) { await get().openItem(itemId); return; }
        await adoptItem(sid, itemId, null, { sessionId });
      },
      async openLibraryView(spaceId, id, title) {
        let itemId = get().items.find((i) => i.kind === "app-view" && i.refId === id && !i.archived)?.id;
        if (!itemId) itemId = (await api.createItem(spaceId, "app-view", title, id)).id;
        if (findLeafOfItem(get().layout ?? emptyLayout(), itemId)) { await get().openItem(itemId); return; }
        await adoptItem(spaceId, itemId, null, true);
      },
      async openSessionOutputs(sessionId) {
        const sid = get().sessions[sessionId]?.spaceId ?? get().allSessions[sessionId]?.spaceId;
        if (!sid) return;
        let itemId = get().items.find((i) => i.kind === "outputs" && i.refId === sessionId)?.id;
        if (!itemId) itemId = (await api.createItem(sid, "outputs", "Outputs", sessionId)).id;
        if (findLeafOfItem(get().layout ?? emptyLayout(), itemId)) { await get().openItem(itemId); return; }
        await adoptItem(sid, itemId, null, { sessionId });
      },
      setReportOpen(id, open) { set({ reportsOpen: { ...get().reportsOpen, [id]: open } }); },
      async openTeammate(id) {
        const t = Object.values(get().teammates).flat().find((x) => x.id === id);
        if (!t) return;
        const home = t.homeSessionId ?? (await api.teammateHome(id)).sessionId;
        if (!get().items.some((i) => i.kind === "session" && i.refId === home)) await loadSpaceItems(t.spaceId);
        if (!(await get().revealSession(home, t.spaceId))) return;
        if (!get().items.some((i) => i.kind === "computer" && i.refId === id)) await get().showTeammateComputer(id);
      },
      async showTeammateComputer(id) {
        const t = Object.values(get().teammates).flat().find((x) => x.id === id);
        const home = t?.homeSessionId ?? (t ? (await api.teammateHome(id)).sessionId : null);
        if (!t || !home) return;
        let itemId = get().items.find((i) => i.kind === "computer" && i.refId === id)?.id;
        if (!itemId) {
          itemId = (await api.createItem(t.spaceId, "computer", "Computer", id)).id;
          await loadSpaceItems(t.spaceId);
        }
        if (findLeafOfItem(get().layout ?? emptyLayout(), itemId)) { await get().openItem(itemId); return; }
        // Shown beside the chat, with the keyboard left in its prompter: the person came to talk to it.
        await get().openInSidePane(home, itemId, { show: true });
      },
      showSubagent(leadId, id) {
        if (!agentsShownLoaded) { void get().hydrateAgentsShown().then(() => get().showSubagent(leadId, id)); return; }
        if ((get().agentsShown[leadId] ?? null) === id) return;
        const { [leadId]: _was, ...rest } = get().agentsShown;
        // Re-inserted rather than updated in place, so the map's order is the order leads were last
        // looked at and the cap drops the one looked at longest ago.
        const next = id === null ? rest : { ...rest, [leadId]: id };
        const keys = Object.keys(next);
        for (const k of keys.slice(0, Math.max(0, keys.length - AGENTS_SHOWN_MAX))) delete next[k];
        set({ agentsShown: next });
        if (agentsShownTimer) clearTimeout(agentsShownTimer);
        agentsShownTimer = setTimeout(() => { agentsShownTimer = null; get().run(() => api.setSetting(SETTING_AGENTS_SHOWN, get().agentsShown)); }, PERSIST_DEBOUNCE_MS);
      },
      async hydrateAgentsShown() {
        if (agentsShownRead) return agentsShownRead;
        agentsShownRead = api.getSetting(SETTING_AGENTS_SHOWN).then((raw) => {
          set({ agentsShown: parseAgentsShown(raw) });
        }, () => {}).finally(() => { agentsShownLoaded = true; });
        return agentsShownRead;
      },
      clearAgentsAsk(sessionId) {
        if (!get().agentsAsk[sessionId]) return;
        const { [sessionId]: _taken, ...agentsAsk } = get().agentsAsk;
        set({ agentsAsk });
      },
      delegableModels: (sessionId) => api.delegableModels(sessionId),
      async delegateWork(sessionId, text) {
        const drivenBy = appDriver();
        // The lead may itself be someone's sub-agent; one the user writes to is theirs from here on,
        // exactly as `sendMessage` has it.
        delegatedChildren.delete(sessionId);
        const waiting = (get().sessionStatus[sessionId] ?? get().sessions[sessionId]?.status) === "waiting_permission";
        const plan = waiting ? get().transcripts[sessionId]?.t.pendingPermissions.find((p) => p.toolName === "ExitPlanMode") : undefined;
        if (plan) await get().respondPermission(sessionId, plan.requestId, "deny");
        const session = get().sessions[sessionId];
        if (session && sessionModeOf(session.permissionMode) === "plan") await get().setSessionMode(sessionId, "build");
        await api.sendMessage(sessionId, text, [], [], [], undefined, [], undefined, undefined, undefined, drivenBy);
      },
      async applyAgentOpened({ spaceId, sessionId, itemId }) {
        if (!inProfile(spaceId)) return;
        // Who opened the session decides whether it gets a pane, and the row is where that is written.
        // It is usually held already — `items.changed` refetched the list — and fetched when this
        // broadcast won that race.
        const [session] = await Promise.all([
          get().sessions[sessionId] ?? api.getSession(sessionId).catch(() => null),
          get().refreshItems(spaceId),
        ]);
        // Asked again: the user may have switched profiles while those were fetched.
        if (!inProfile(spaceId)) return;
        // A durable run's worker keeps the focusing open it has always had: it is nobody's sub-agent,
        // and the run is the thing the user started.
        if (session?.dispatchedBy?.kind === "run") { await get().openItemBeside(itemId); return; }
        // A delegated child — agent_run's, a browser agent's, a reviewer — gets NO pane. A column per
        // child is how a fan-out filled a window with panes too narrow to read. It is listed under the
        // lead's running-agents control, and a click there previews it as a tab of the lead's side pane.
        delegatedChildren.set(sessionId, {});
      },
      async applySpaceSwitchRequested({ spaceId, firstSession }, typing) {
        if (typing || api.boundProfileId() !== null) return;
        const mine = () => get().spaces.some((sp) => sp.id === spaceId && sp.profileId === get().activeProfileId);
        // A space `space_create` just made is asked for right behind its `spaces.changed`, before this
        // window has read the list again.
        if (!mine()) await get().refreshSpaces();
        if (!mine()) return;
        if (!firstSession) { await get().selectSpace(spaceId, "agent"); return; }
        // A space an agent just made, the person asked to be taken to: the session the sheet would open.
        if (firstSession.projectId) await get().refreshProjects(spaceId);
        await openFirstSession(spaceId, firstSession.projectId, instantPick());
      },
      applySettingChanged({ key, value }) {
        switch (key) {
          case AGENT_SETTINGS.theme.key: if (isThemePref(value)) set({ themePref: value }); return;
          case AGENT_SETTINGS.reduceMotion.key:
            if (isReducedMotionPref(value)) { set({ reduceMotion: value }); get().run(() => api.setReducedMotion(value)); }
            return;
          case AGENT_SETTINGS.submitKey.key: if (isSubmitKey(value)) set({ submitKey: value }); return;
          case AGENT_SETTINGS.formatAsYouType.key: if (typeof value === "boolean") set({ formatAsYouType: value }); return;
          case AGENT_SETTINGS.midTurnMode.key: set({ midTurnMode: resolveMidTurnMode(value) }); return;
          case AGENT_SETTINGS.terminalCursorBlink.key: if (typeof value === "boolean") set({ terminalCursorBlink: value }); return;
          /* `theme_import` wears the theme it just imported. The themes are read again first, for
             `refreshCustomThemes`'s reason: a name the registry does not hold yet would fall back to
             Realm's own palette, which is the frame this would otherwise paint. */
          case SETTING_THEME_NAME.light: case SETTING_THEME_NAME.dark: {
            const mode: Mode = key === SETTING_THEME_NAME.light ? "light" : "dark";
            get().run(async () => {
              await get().refreshCustomThemes();
              if (isThemeName(value) && themeModes(value).includes(mode)) set({ themeNames: { ...get().themeNames, [mode]: value } });
            });
            return;
          }
        }
      },
      async applySessionOpenRequested({ spaceId, itemId, openedBy, edge }) {
        if (!inProfile(spaceId)) return;
        await get().refreshItems(spaceId);
        if (!inProfile(spaceId)) return;
        const view = viewNow();
        if (findLeafOfItem(view.layout, itemId)) return;
        const opener = get().items.find((i) => i.kind === "session" && i.refId === openedBy);
        const at = opener ? findLeafOfItem(view.layout, opener.id) : null;
        if (!at) return;
        const dir = edge === "right" ? "row" : "col";
        let layout: Layout;
        if (!get().splitRefusal(dir, at.id)) layout = openBesideInView(view.layout, at.id, itemId, edge);
        else {
          const other = besidePane(view.layout, at.id);
          if (!other) return;
          layout = showInView(view.layout, other.id, itemId);
        }
        set(writeView({ ...view, layout }));
        await persist();
      },
      applyAgentSettled({ sessionId, outcome }) {
        const child = delegatedChildren.get(sessionId);
        if (!child) return; // a session the user has joined, or one this window never saw start
        delegatedChildren.delete(sessionId);
        // Only a clean finish. A failure, a person's stop, a timeout or a cancelled run each leave
        // something worth coming back to — and so does a child a message has set running again, or
        // one waiting on a person.
        if (outcome !== "done") return;
        if ((get().sessionStatus[sessionId] ?? get().sessions[sessionId]?.status) !== "idle") return;
        // Both halves of a read: the seen mark behind the sidebar's dot (a no-op unless its transcript
        // is held — a previewed tab), and the row the feed counts.
        get().run(() => get().markSessionSeen(sessionId));
        if (child.doneRow) get().run(() => get().markNotificationsRead([child.doneRow!]));
      },
      openSpacePage(spaceId, tab) {
        // The tab lands even when the page is already up — "Manage connections…" on an open page
        // must still end up on Connections.
        if (tab) get().setSpacePageTab(spaceId, tab);
        /* A space's Overview describes ONE space, and any of the window's spaces can be asked about —
           one not read yet is read as it becomes current. While it is up, that space is the current one. A space
           of another profile is not this window's to show. */
        if (!inProfile(spaceId)) return;
        set({ pageOverlay: { kind: "space-page", refId: spaceId, spaceId } });
      },
      openDestinationPage(kind) {
        /* The page lives over the ACTIVE space — that space is the vantage its scope groups
           ("This space" / "From <profile>" / "Everywhere") are computed from. No active space
           (mid-boot) → no-op, as it always was. */
        if (spaceSwitch) { const open = () => get().openDestinationPage(kind); spaceSwitch.then(open, open); return; }
        const spaceId = get().activeSpaceId;
        if (!spaceId) return;
        set({ pageOverlay: destinationTarget(kind, spaceId) });
      },
      setSpacePageTab(spaceId, tab) { set({ spacePageTab: { ...get().spacePageTab, [spaceId]: tab } }); },
      setSpaceSessionsView(spaceId, view) { set({ spaceSessionsView: { ...get().spaceSessionsView, [spaceId]: view } }); },
      async loadSessionReplies(spaceId) {
        const rows = await api.sessionsDigest(spaceId);
        set({ sessionReplies: { ...get().sessionReplies, ...Object.fromEntries(rows.map((r) => [r.sessionId, r.lastReply])) } });
      },
      openProfilePage(tab) {
        // The tab is keyed by PROFILE — resolved from the active space, the same vantage the page
        // renders from, so the section the opener lands on is the section the page shows.
        const spaceId = get().activeSpaceId;
        const space = get().spaces.find((x) => x.id === spaceId);
        if (!space || !spaceId) return;
        if (tab) get().setProfilePageTab(space.profileId, tab);
        set({ pageOverlay: { kind: "profile-page", refId: PAGE_REF_IDS["profile-page"], spaceId } });
      },
      openSettingsPage(tab) {
        if (tab) get().setSettingsPageTab(tab);
        get().openDestinationPage("settings-page");
      },
      setSettingsPageTab(tab) { set({ settingsPageTab: tab }); },
      /** Put it away. Nothing is destroyed — a page has no object under it, which is why it can be a
       *  view in the first place. */
      closePageOverlay() { set({ pageOverlay: null }); },
      async goHome() {
        /* A page only ever covers the workspace, so putting it away IS the landing: the session that
           was in front, in its space, with nothing moved. With nothing in front — a view emptied by a
           delete — it is a fresh prompter, as closing the last pane gives, never the placeholder. */
        get().closePageOverlay();
        if (allItems(get().layout ?? emptyLayout()).length === 0) await get().newSessionInstant();
      },
      pickFiles() { return api.pickFiles(); },
      toggleSimulatorElements(simulatorId) {
        const on = get().simulatorElements[simulatorId] === true;
        set({ simulatorElements: { ...get().simulatorElements, [simulatorId]: !on } });
      },
      setProfileSkillsView(profileId, view) { set({ profileSkillsView: { ...get().profileSkillsView, [profileId]: view } }); },
      setProfilePageTab(profileId, tab) { set({ profilePageTab: { ...get().profilePageTab, [profileId]: tab } }); },
      setLibrarySkill(spaceId, id) { set({ librarySkill: { ...get().librarySkill, [spaceId]: id } }); },
      setLibraryTab(spaceId, tab) { set({ libraryTab: { ...get().libraryTab, [spaceId]: tab } }); },
      setConnectionsTab(tab) { set({ connectionsTab: tab }); },
      takeMemoryLibraryFocus() {
        const id = get().memoryLibraryFocus;
        if (id !== null) set({ memoryLibraryFocus: null });
        return id;
      },
      async openMemoryLibrary(memoryId) {
        const spaceId = get().activeSpaceId;
        if (!spaceId) return;
        set({ memoryLibraryFocus: memoryId ?? null });
        get().setLibrarySkill(spaceId, null);
        get().setLibraryTab(spaceId, "memory");
        await get().openDestinationPage("library-page");
      },
      async openSkillPage(id) {
        // Keyed by the ACTIVE space, which is the space whose Library page `openDestinationPage`
        // will open and the vantage that page reads its skills from.
        const spaceId = get().activeSpaceId;
        if (!spaceId) return;
        get().setLibrarySkill(spaceId, id);
        await get().openDestinationPage("library-page");
      },
      memoryLibraryChanged() { set({ memoryLibraryRev: get().memoryLibraryRev + 1 }); },
      memoryLibrarySources(profileId) { return api.memoryLibrarySources(profileId); },
      memoryLibraryList(profileId, o) { return api.memoryLibraryList(profileId, o); },
      memoryLibraryRead(id, profileId) { return api.memoryLibraryRead(id, profileId); },
      memoryLibraryWrite(id, text, confirmExternal) { return api.memoryLibraryWrite(id, text, confirmExternal); },
      memoryLibraryCreate(input) { return api.memoryLibraryCreate(input); },
      memoryLibraryDelete(id, confirmExternal) { return api.memoryLibraryDelete(id, confirmExternal); },
      async refreshSettingsPrefs() {
        const [rawDisabled, rawMode, rawDesktop, rawSound, rawVolume, rawMidTurn, rawIphone, quickChatModel, rawSessionDone] = await Promise.all([
          api.getSetting(NOTIFICATIONS_DISABLED_KEY), api.getSetting(DEFAULT_PERMISSION_MODE_KEY), api.getSetting(NOTIFICATIONS_DESKTOP_KEY),
          api.getSetting(NOTIFICATIONS_SOUND_KEY), api.getSetting(NOTIFICATIONS_SOUND_VOLUME_KEY), api.getSetting(MID_TURN_MODE_KEY),
          api.getSetting(NOTIFICATIONS_IPHONE_KEY), api.getSetting(QUICK_CHAT_MODEL_SETTING), api.getSetting(NOTIFICATIONS_SESSION_DONE_KEY),
        ]);
        const disabledCategories = (Array.isArray(rawDisabled) ? rawDisabled : [])
          .filter((c): c is NotificationCategory => (NOTIFICATION_CATEGORIES as readonly string[]).includes(c as string));
        const defaultPermissionMode = PERMISSION_MODES.some((m) => m.id === rawMode) ? (rawMode as string) : "default";
        set({ settingsPrefs: { disabledCategories, sessionDoneWhen: sessionDoneWhen(rawSessionDone), defaultPermissionMode, quickChatModel }, midTurnMode: resolveMidTurnMode(rawMidTurn), desktopNotifications: rawDesktop !== false,
          soundCues: rawSound !== false, soundVolume: cueVolume(rawVolume), iphoneNotifications: rawIphone !== false });
      },
      async refreshModelFavorites() {
        const raw = await api.getSetting(MODEL_FAVORITES_KEY);
        set({ modelFavorites: (Array.isArray(raw) ? raw : []).filter((k): k is string => typeof k === "string") });
      },
      async refreshFastSupport() {
        const [fast, efforts, defaults] = await Promise.all([api.getSetting(MODEL_FAST_SUPPORT_KEY), api.getSetting(MODEL_EFFORTS_KEY), api.getSetting(MODEL_DEFAULTS_KEY)]);
        set({ fastSupport: readFastSupport(fast), effortSupport: readEffortSupport(efforts), modelDefaults: readModelDefaults(defaults) });
      },
      async refreshModelCatalog(force = false) {
        // Same mount-storm shape as probeAgents, for the same reason: a four-pane split asks four
        // times in one tick. Failures are swallowed — a picker with no prices is the fallback the
        // whole catalog path is designed around, so there is nothing to report to the user here.
        //
        // Keyed by force like probeAgents: a mount-time call already in flight was answered from the
        // day-long cache, which is exactly what "Check for new models" is asking to get past.
        const slot = force ? "forced" : "plain";
        if (!catalogPending[slot]) {
          catalogPending[slot] = api.modelCatalog(force)
            .then((rows) => { set({ modelInfo: Object.fromEntries(rows.map((r) => [r.key, r])) }); })
            .catch(() => {})
            .finally(() => { catalogPending[slot] = null; });
        }
        await catalogPending[slot];
      },
      async checkForNewModels() {
        // The probe re-asks each provider for its LIVE catalog (Codex over model/list, the ACP
        // agents through session/new). Nothing new is invented here — the diff below only reports
        // what the providers themselves started saying.
        const before = modelIdsByKind(get().agentProbe);
        await Promise.all([get().probeAgents(true), get().refreshModelCatalog(true)]);
        const added: { kind: AgentKind; id: string; label: string }[] = [];
        for (const p of get().agentProbe) {
          const seen = before.get(p.kind);
          // A kind that could not enumerate before (or cannot now) is skipped rather than counted:
          // "we could not ask" would otherwise read as "everything here is new".
          if (!seen || !p.models) continue;
          for (const m of p.models) if (!seen.has(m.id)) added.push({ kind: p.kind, id: m.id, label: m.label });
        }
        set({ modelCheck: { at: Date.now(), added } });
      },
      async toggleModelFavorite(key) {
        const held = get().modelFavorites;
        // Appended rather than inserted: the favourites list is the SHORTCUT order (1…9), so a newly
        // starred model must not renumber the ones the user has already learned.
        const modelFavorites = held.includes(key) ? held.filter((k) => k !== key) : [...held, key];
        await api.setSetting(MODEL_FAVORITES_KEY, modelFavorites);
        set({ modelFavorites });
      },
      async setNotificationCategoryEnabled(category, enabled) {
        const prefs = get().settingsPrefs; if (!prefs) return; // toggles only exist once prefs loaded
        // Recomputed from the held set so a double-toggle can't write a duplicate, and — the named
        // mutant — only THIS category moves: everything else passes through untouched.
        const disabledCategories = enabled
          ? prefs.disabledCategories.filter((c) => c !== category)
          : [...prefs.disabledCategories.filter((c) => c !== category), category];
        await api.setSetting(NOTIFICATIONS_DISABLED_KEY, disabledCategories);
        set({ settingsPrefs: { ...prefs, disabledCategories } });
      },
      async setSessionDoneWhen(when) {
        const prefs = get().settingsPrefs; if (!prefs) return;
        await api.setSetting(NOTIFICATIONS_SESSION_DONE_KEY, when);
        set({ settingsPrefs: { ...prefs, sessionDoneWhen: when } });
      },
      async setDefaultPermissionMode(mode) {
        const prefs = get().settingsPrefs; if (!prefs) return;
        await api.setSetting(DEFAULT_PERMISSION_MODE_KEY, mode);
        set({ settingsPrefs: { ...prefs, defaultPermissionMode: mode } });
      },
      async setQuickChatModel(pick) {
        const prefs = get().settingsPrefs; if (!prefs) return;
        await api.setSetting(QUICK_CHAT_MODEL_SETTING, pick);
        set({ settingsPrefs: { ...prefs, quickChatModel: pick } });
      },
      async setMidTurnMode(mode) {
        await api.setSetting(MID_TURN_MODE_KEY, mode);
        set({ midTurnMode: mode });
      },
      async refreshTcc() { set({ tccRows: await api.tccProbe() }); },
      async refreshCredentials(profileId) {
        const [credentials, credentialStatus, passkeys, unlockPolicy] = await Promise.all([
          api.credentialList(profileId), api.credentialStatus(), api.passkeyList(profileId), api.credentialUnlockPolicy(profileId),
        ]);
        set({ credentials, credentialStatus, passkeys, unlockPolicy, credentialsProfileId: profileId });
      },
      // Each of these re-reads rather than patching local state: main clamps the TTL and mints the
      // id, so what it returns is the truth and a locally-patched list would be a guess at it.
      async addCredential(profileId, input) { await api.credentialAdd(profileId, input); await get().refreshCredentials(profileId); },
      async removeCredential(profileId, id) { await api.credentialRemove(profileId, id); await get().refreshCredentials(profileId); },
      async setCredentialPresenceTtl(ms) { await api.credentialSetPresenceTtl(ms); set({ credentialStatus: await api.credentialStatus() }); },
      async setUnlockPolicy(profileId, policy) {
        const r = await api.credentialSetUnlockPolicy(profileId, policy);
        if (r.ok && get().credentialsProfileId === profileId) set({ unlockPolicy: r.status });
        return r.ok ? { ok: true } : { ok: false, error: r.error };
      },
      async removePasskey(profileId, id) { await api.passkeyRemove(profileId, id); await get().refreshCredentials(profileId); },
      shareCredential(profileId, id, toProfileId) { return api.credentialShare(profileId, id, toProfileId); },
      sharePasskey(profileId, id, toProfileId) { return api.passkeyShare(profileId, id, toProfileId); },
      async openTccPane(pane) { await api.openTccPane(pane); },
      /** Straight through: an icon is a fact about the machine, with nothing in the store to keep in
       *  step. The caller memoises what it gets (`APP_ICONS`). */
      macAppIcon(id) { return api.macAppIcon(id); },

      async refreshMacAccess() { set({ macAccess: await api.macAccessStatus() }); },
      async grantMacAccess(id) {
        // The interlock: macOS puts up one consent dialog at a time, so a second grant fired while
        // the first is pending would either queue invisibly or lose the user's answer.
        if (get().macGranting !== null) return;
        // Only rows that CAN be prompted — a denied row's dialog will never appear (denials are
        // sticky), and Full Disk Access has no dialog at all.
        if (!get().macAccess?.rows.find((r) => r.id === id)?.canPrompt) return;
        set({ macGranting: id });
        try { set({ macAccess: await api.macAccessGrant(id) }); }
        finally { set({ macGranting: null }); }
      },
      async grantAllMacAccess() {
        if (get().macGranting !== null || get().macGrantQueue.length > 0) return;
        // The plan is computed ONCE, from the audit as it stands: each grant re-reads the whole
        // audit, and recomputing from that would let a row that answers "denied" be retried forever.
        const queue = (get().macAccess?.rows ?? []).filter((r) => r.canPrompt).map((r) => r.id);
        set({ macGrantQueue: queue });
        try {
          for (const id of queue) {
            set({ macGranting: id });
            // One failed prompt must not abandon the rest of the walk — the next capability is
            // still worth asking about, and the re-read audit will show what actually happened.
            try { set({ macAccess: await api.macAccessGrant(id) }); } catch { /* recorded in the audit */ }
            set({ macGranting: null });
          }
        } finally { set({ macGranting: null, macGrantQueue: [] }); }
      },
      async openMacAccessPane(id) { await api.macAccessOpenSettings(id); },
      async revealRealmApp() { await api.macAccessRevealApp(); },

      async refreshComputerAccess() { set({ computerAccess: await api.computerAccessStatus() }); },
      async requestComputerAccess(id) {
        // Same interlock as the mac rows: macOS shows one consent dialog at a time.
        if (get().computerRequesting !== null) return;
        const row = get().computerAccess?.rows.find((r) => r.id === id);
        if (!row || row.state === "granted") return;
        set({ computerRequesting: id });
        try { set({ computerAccess: await api.computerAccessRequest(id) }); }
        finally { set({ computerRequesting: null }); }
        void watchComputerAccess(id);
      },
      async repairComputerAccess(id) {
        if (get().computerRequesting !== null) return;
        if (!get().computerAccess?.rows.find((r) => r.id === id)?.canRepair) return;
        set({ computerRequesting: id });
        try { set({ computerAccess: await api.computerAccessRepair(id) }); }
        finally { set({ computerRequesting: null }); }
        void watchComputerAccess(id);
      },
      async refreshUpdateStatus() { set({ updateStatus: await api.updateStatus() }); },
      async checkForUpdates() {
        const held = get().updateStatus;
        // A gated build's check answers the disabled state unchanged, so no interim is shown at all;
        // an enabled build's IPC call IS a check in flight in main — "checking" reflects that fact.
        if (held && held.state.kind !== "disabled") set({ updateStatus: { ...held, state: { kind: "checking" } } });
        set({ updateStatus: await api.checkUpdates() });
      },
      async downloadUpdate() { set({ updateStatus: await api.downloadUpdate() }); },
      async installUpdate() { await api.installUpdate(); },
      watchUpdateStatus() { return api.onUpdateStatus?.((status) => set({ updateStatus: status })) ?? (() => {}); },
      async refreshNotifications() {
        // Sized to cover what is already showing: a refetch triggered by a broadcast must not shrink
        // the list the user is scrolled into. Capped at the wire's own limit.
        const limit = Math.min(200, Math.max(NOTIFICATIONS_PAGE, get().notifications.length));
        const page = await api.listNotifications(null, limit);
        set({ notifications: page.notifications });
        applyUnread(page.unread);
      },
      sendReadMarks() {
        for (const [sessionId, { seq, timer }] of pendingReads) { clearTimeout(timer); sendRead(sessionId, seq); }
        pendingReads.clear();
      },
      async markSessionSeen(sessionId) {
        const t = get().transcripts[sessionId];
        const row = get().sessions[sessionId] ?? get().allSessions[sessionId];
        if (!t || !row || t.lastSeq <= sessionCounts(get(), sessionId).seen || heldUnread.has(sessionId)) return;
        // Optimistic, because the dot is on screen and waiting a round trip to clear it is a flicker
        // the user reads as the app not noticing them. Only the read mark moves: writing the whole row
        // back would write its status over the live one too, and the row is only as fresh as the last
        // list — the focused pane reads on arrival now, which may be long after that.
        const patch = readTo(sessionId, t.lastSeq);
        if (patch) set(patch);
        noteRead(sessionId);
        await api.markSessionSeen(sessionId, t.lastSeq);
      },
      async markSessionUnread(sessionId) {
        const before = sessionCounts(get(), sessionId);
        if (before.last < 2) return;
        // A read still waiting for its turn would land after this and put the dot out again.
        const waiting = pendingReads.get(sessionId);
        if (waiting) { clearTimeout(waiting.timer); pendingReads.delete(sessionId); }
        if (isFocusedSession(sessionId)) heldUnread.add(sessionId);
        set(countsMoved(sessionId, { last: before.last, seen: before.last - 1 }));
        ownUnread.set(sessionId, "sent");
        try { await api.markSessionUnread(sessionId); }
        catch (e) {
          heldUnread.delete(sessionId);
          set(countsMoved(sessionId, before));
          throw e;
        }
        // The echo comes ahead of the reply, and not at all when the server's mark was already there.
        finally { ownUnread.delete(sessionId); }
      },
      async markSessionRead(sessionId) {
        const before = sessionCounts(get(), sessionId);
        heldUnread.delete(sessionId);
        if (before.last <= before.seen) return;
        set(countsMoved(sessionId, { last: before.last, seen: before.last }));
        noteRead(sessionId);
        try { await api.markSessionSeen(sessionId, before.last); }
        catch (e) { set(countsMoved(sessionId, before)); throw e; }
      },
      releaseUnreadHold(sessionId) { heldUnread.delete(sessionId); },
      applySessionSeen({ sessionId, seenSeq, unread }) {
        if (unread) {
          // Our own mark coming back, after we have read again: the person has moved on from it.
          const own = ownUnread.get(sessionId);
          ownUnread.delete(sessionId);
          if (own === "read") return;
          // The person's word, from another window or the phone: the mark as given, down included. A
          // read still waiting here would put it back.
          const now = sessionCounts(get(), sessionId);
          const waiting = pendingReads.get(sessionId);
          if (waiting) { clearTimeout(waiting.timer); pendingReads.delete(sessionId); }
          if (isFocusedSession(sessionId)) heldUnread.add(sessionId);
          if (seenSeq !== now.seen) set(countsMoved(sessionId, { last: Math.max(now.last, seenSeq), seen: seenSeq }));
          return;
        }
        const patch = readTo(sessionId, seenSeq);
        if (patch) set(patch);
      },
      async markNotificationsRead(ids) {
        const r = ids === "all" ? await api.markNotificationsRead({ all: true }) : await api.markNotificationsRead({ ids });
        const t = Date.now();
        set({ notifications: get().notifications.map((n) => n.readAt === null && (ids === "all" || ids.includes(n.id)) ? { ...n, readAt: t } : n) });
        applyUnread(r.unread);
      },
      applyNotificationsChanged(payload) {
        applyUnread(payload.unread);
        const n = payload.notification;
        if (n) {
          // A surfaced row lands at the top of whatever slice is held (a reopen moves, not
          // duplicates). An unloaded feed stays unloaded — the page fetches on mount.
          if (get().notifications.length > 0) {
            set({ notifications: [n, ...get().notifications.filter((x) => x.id !== n.id)] });
          }
          // The session_done contract's renderer half: the server writes a row for EVERY settle; the
          // focused pane's settle is one the user is watching, so it is read the moment it exists.
          if (n.category === "session_done" && n.sessionId) {
            const focused = get().items.find((i) => i.id === itemIdOfLeaf(get().layout, get().focusedLeafId));
            if (focused?.kind === "session" && focused.refId === n.sessionId) {
              void get().run(() => get().markNotificationsRead([n.id]));
            }
            // A delegated child's row is only NOTED here. Whether it is read is decided by how its run
            // ends (`applyAgentSettled`).
            const child = delegatedChildren.get(n.sessionId);
            if (child) child.doneRow = n.id;
          }
          // The OS hop. Every SURFACED row is a candidate and nothing is re-filtered here: the server
          // already dropped the categories switched off, and absorbed a repeat of a still-open
          // condition into its existing row without surfacing it — so a flapping MCP server toasts
          // once, for free. Note what is NOT consulted: the read bit. The auto-read above is a rule
          // about which PANE is focused; a turn settling on the focused pane while Realm sits behind
          // another app is exactly the toast worth showing. Whether one appears is main's call
          // (window focus), and a failed toast must never take the feed handler down with it.
          //
          // The cue rides that same answer rather than re-deriving it: `show` reports whether a toast
          // was POSTED, so a sound can only follow one that was. The focus rule keeps a single
          // implementation in notify.ts, and nothing sounds while Realm is the app you are in.
          if (get().desktopNotifications) {
            const cue = CUE_BY_CATEGORY[n.category];
            const answer = payload.answerable && n.sessionId && n.refId ? { sessionId: n.sessionId, requestId: n.refId } : null;
            void api.showDesktopNotification({ id: n.id, title: n.title, body: n.body, spaceId: n.spaceId, sessionId: n.sessionId ?? null, ...(answer ? { answer } : {}) })
              .then((posted) => { if (posted && cue && get().soundCues) api.playCue(cue, get().soundVolume); })
              .catch(() => {});
          }
        } else if (get().notifications.length > 0) {
          // A resolution or a markRead from elsewhere: re-read the held slice so a permission row can
          // never keep rendering "pending" after it was answered in some other pane or window.
          void get().run(() => get().refreshNotifications());
        }
      },
      revealSession(sessionId, spaceId) { return holdTrail(async () => {
        // `sessionSpace` is the authority when it has an answer: a session that was MOVED between
        // spaces leaves the caller's remembered id stale, and switching to the old space would open
        // nothing and look like a dead button.
        const target = get().sessionSpace[sessionId] ?? spaceId;
        const space = target ? get().spaces.find((sp) => sp.id === target) : undefined;
        // A space another window shows is opened there: that window comes forward and opens the
        // session itself, so the jump did land, just not here.
        if (target && target !== get().activeSpaceId && await api.focusSpaceWindow(target, sessionId)) return true;
        if (space && space.profileId !== get().activeProfileId) await get().selectProfile(space.profileId);
        if (target && !get().heldSpaces.includes(target)) await holdSpace(target);
        const item = get().items.find((i) => i.kind === "session" && i.refId === sessionId);
        // A session with no item in the space it claims has no pane to be brought forward, so callers
        // need to hear that the jump did NOT land.
        if (!item) return false;
        await get().openItem(item.id);
        // Opened from a list of sessions, so the keyboard follows: the hand that clicked can type.
        set({ keyboardFor: { sessionId, n: (get().keyboardFor?.n ?? 0) + 1 } });
        return true;
      }); },
      async revealRequest(sessionId, spaceId) {
        return await revealLead(sessionId) || await get().revealSession(sessionId, spaceId);
      },
      async openNotificationTarget(n) {
        // Read first, before anything moves: the row is read because the user clicked it, not because
        // a landing turned out to be reachable.
        if (n.readAt === null) await get().markNotificationsRead([n.id]);
        // A row that names a session is about that session's pane; `permission` goes through
        // jumpToPermission because putting the pane in the focused leaf is what pops its card open.
        // A sub-agent's request goes to its lead's Agents tab (`revealRequest`).
        if (n.category === "permission" && n.sessionId !== null && await revealLead(n.sessionId)) return;
        const landed = n.sessionId !== null && (n.category === "permission"
          ? await get().jumpToPermission(n.sessionId)
          : await get().revealSession(n.sessionId, n.spaceId));
        if (landed) return;
        /* The rest have no pane, and there is no feed to land on any more: each goes to the page
           that owns what it is about — the server that fell over, the CLI that stopped answering,
           the month's spend, the run. A worktree refusal, or a session whose item is gone, has no
           such page; the window coming forward is the whole of the landing, and the toast said it. */
        if (n.category === "mcp_health") { get().setConnectionsTab("servers"); get().openDestinationPage("connections-page"); }
        else if (n.category === "agent_probe") get().openSettingsPage("engines");
        else if (n.category === "budget") get().openSettingsPage("usage");
        else if (n.category === "run_blocked" || n.category === "run_done") get().openDestinationPage("schedules-page");
      },
      async activateDesktopNotification(id) {
        // Main hands back an id and nothing else. The feed may never have been loaded — a toast is
        // often the FIRST this renderer hears of a row — so a miss refetches once rather than
        // swallowing the click; the row is by construction at the top of the first page.
        let n = get().notifications.find((x) => x.id === id);
        if (!n) {
          await get().refreshNotifications();
          n = get().notifications.find((x) => x.id === id);
        }
        if (n) await get().openNotificationTarget(n);
      },
      async setNotificationRelay(patch) {
        const next = { ...get().notificationRelay, ...patch };
        set({ notificationRelay: next });
        if (patch.imessage !== undefined) await api.setSetting(NOTIFICATIONS_IMESSAGE_KEY, patch.imessage.trim());
        if (patch.slackWebhook !== undefined) await api.setSetting(NOTIFICATIONS_SLACK_WEBHOOK_KEY, patch.slackWebhook.trim());
      },
      async setIphoneNotifications(enabled) {
        await api.setSetting(NOTIFICATIONS_IPHONE_KEY, enabled);
        set({ iphoneNotifications: enabled });
      },
      async refreshRemote() {
        try {
          get().applyRemoteChanged(await api.remoteStatus());
        } catch (e) {
          set({ remoteError: e instanceof Error ? e.message : String(e) });
        }
      },
      applyRemoteChanged(status) {
        const held = get().pairRequest;
        // A request belongs to its window. Once the status shows that window gone, the phone behind it
        // has had its answer from somewhere — another window, the clock, a cancel or a new code.
        const over = held !== null && status.pairing?.windowId !== held.windowId;
        set({ remote: status, remoteError: null, ...(over ? { pairRequest: null } : {}) });
      },
      applyPairRequest(request) { set({ pairRequest: request }); },
      async startPairing() {
        const pairing = await api.startRemotePairing();
        const held = get().remote;
        if (held) get().applyRemoteChanged({ ...held, pairing });
        return pairing;
      },
      async cancelPairing() {
        await api.cancelRemotePairing();
        const held = get().remote;
        if (held?.pairing) get().applyRemoteChanged({ ...held, pairing: null });
      },
      async answerPairRequest(requestId, accept) {
        await api.answerRemotePairing(requestId, accept);
        if (get().pairRequest?.requestId === requestId) set({ pairRequest: null });
      },
      async removePhone(phoneId) {
        await api.removeRemotePhone(phoneId);
        const held = get().remote;
        if (held) set({ remote: { ...held, phones: held.phones.filter((p) => p.phoneId !== phoneId) } });
      },
      async setAgentViews(on) {
        set({ agentViews: on });
        await api.setSetting(AGENT_VIEWS_KEY, on);
      },
      async setAgentViewsSend(on) {
        set({ agentViewsSend: on });
        await api.setSetting(AGENT_VIEWS_SEND_KEY, on);
      },
      async setTerminalCursorBlink(on) {
        set({ terminalCursorBlink: on });
        await api.setSetting(TERMINALS_CURSOR_BLINK_KEY, on);
      },
      async setTerminalCursorStyle(style) {
        set({ terminalCursorStyle: style });
        await api.setSetting(TERMINALS_CURSOR_STYLE_KEY, style);
      },
      async setTerminalColors(scheme) {
        set({ terminalColors: scheme });
        await api.setSetting(TERMINALS_COLORS_KEY, scheme);
      },
      async setTerminalDock(edge) {
        set({ terminalDock: edge });
        await api.setSetting(TERMINALS_DOCK_KEY, edge);
      },
      async setSessionViewDefault(view) {
        const was = get().sessionViewDefault;
        set({ sessionViewDefault: view });
        await api.setSetting(SESSION_VIEW_KEY, view);
        // Sessions following the default that leave Native terminal hand their session back now.
        if (was === "native" && view !== "native") {
          const overrides = get().sessionViewOverrides;
          await Promise.all(Object.keys(get().sessionTui).filter((id) => !overrides[id]).map((id) => closeTui(id).catch(() => {})));
        }
      },
      async setTerminalPrompter(style) {
        set({ terminalPrompter: style });
        await api.setSetting(TERMINAL_PROMPTER_KEY, style);
      },
      async setChatPictures(style) {
        set({ chatPictures: style });
        await api.setSetting(CHAT_PICTURES_KEY, style);
      },
      async setToolThumbnails(on) {
        set({ toolThumbnails: on });
        await api.setSetting(TOOL_THUMBNAILS_KEY, on);
      },
      async setSessionView(sessionId, view) {
        const was = get().sessionViewOverrides[sessionId] ?? get().sessionViewDefault;
        const overrides = { ...get().sessionViewOverrides, [sessionId]: view };
        set({ sessionViewOverrides: overrides });
        await api.setSetting(SESSION_VIEW_OVERRIDES_KEY, overrides);
        // Chat view and Terminal view share Realm's engine, so only leaving the TUI needs main.
        if (was === "native" && view !== "native") await closeTui(sessionId);
      },
      async openSessionTui(sessionId) {
        try {
          const face = document.documentElement.dataset.mode === "light" ? "light" : "dark";
          const { terminalId } = await api.openSessionTui(sessionId, 100, 30, face);
          set({ sessionTui: { ...get().sessionTui, [sessionId]: { terminalId } } });
        } catch (e) {
          set({ sessionTui: { ...get().sessionTui, [sessionId]: { error: e instanceof Error ? e.message : String(e) } } });
        }
      },
      async setLinksOpenIn(pref) {
        set({ linksOpenIn: pref });
        api.setLinksOpenIn(pref);
        await api.setSetting(LINKS_OPEN_IN_KEY, pref);
      },
      async setAutoInstallUpdates(on) {
        set({ autoInstallUpdates: on });
        await Promise.all([api.setSetting(UPDATES_AUTO_INSTALL_KEY, on), api.setAutoInstallUpdates(on)]);
      },
      async setPreventSleep(on) {
        set({ preventSleep: on });
        // Both: the stored value is what main reads when it next connects with no window, and the
        // push is what reaches a turn already running.
        await Promise.all([api.setSetting(POWER_PREVENT_SLEEP_KEY, on), api.setPreventSleep(on)]);
      },
      async setOpensMeetings(on) {
        set({ opensMeetings: on });
        await Promise.all([api.setSetting(MEETINGS_OPEN_KEY, on), api.setOpensMeetings(on)]);
        await get().refreshCalendarAccess();
      },
      async setStartsAssistant(on) {
        set({ startsAssistant: on });
        await Promise.all([api.setSetting(MEETING_AUTO_START_KEY, on), api.setStartsAssistant(on)]);
      },
      async refreshCalendarAccess() { set({ calendarAccess: await api.calendarAccess() }); },
      watchCalendarAccess() { return api.onCalendarAccess?.((access) => set({ calendarAccess: access })) ?? (() => {}); },
      async askForCalendar() { await api.askForCalendar(); },
      async openCalendarSettings() { await api.openCalendarSettings(); },
      async setOpenFilesIn(pref) {
        set({ openFilesIn: pref });
        await api.setSetting(FILES_OPEN_IN_KEY, pref);
      },
      async refreshEditors() {
        set({ editors: await api.listEditors() });
      },
      async openPathInEditor(id, path, base) {
        const opened = await api.openInEditor(id, path, base);
        // Main refuses a path that no longer exists or an editor since removed; say which, because
        // a menu item that silently does nothing reads as a click that did not land.
        if (!opened) throw new Error(`${path} could not be opened in that editor — it may have moved, or the editor is no longer installed.`);
      },
      async setCaret(patch) {
        const next = { ...get().caret, ...patch };
        set({ caret: next });
        await api.setSetting(CARET_KEY, next);
      },
      async setEventRetentionDays(days) {
        // The server reads the window at its next run, so the control shows only what was written.
        await api.setSetting(EVENT_RETENTION_DAYS_KEY, days);
        set({ eventRetentionDays: days });
      },
      async setTerminalHistory(enabled) {
        // Set the server first. Turning it OFF also purges what was kept, server-side, and a switch
        // that flipped in the UI before the delete happened would be claiming something not yet true.
        await api.setSetting(TERMINALS_HISTORY_KEY, enabled);
        set({ terminalHistory: enabled });
      },
      async setDesktopNotifications(enabled) {
        await api.setSetting(NOTIFICATIONS_DESKTOP_KEY, enabled);
        set({ desktopNotifications: enabled });
        // Republish the count under the new answer: switching off has to CLEAR the dock, not leave
        // the last number sitting there until something else happens to change it.
        applyUnread(get().notificationsUnread);
      },
      async setSoundCues(enabled) {
        await api.setSetting(NOTIFICATIONS_SOUND_KEY, enabled);
        set({ soundCues: enabled });
      },
      async setApprovalPopups(enabled) {
        await api.setSetting(NOTIFICATIONS_APPROVAL_POPUPS_KEY, enabled);
        set({ approvalPopups: enabled });
      },
      setApprovalFront(front) {
        const cur = get().approvalFront;
        if (cur === front || (cur && front && cur.requestId === front.requestId && cur.kind === front.kind)) return;
        set({ approvalFront: front });
      },
      async setSoundVolume(volume) {
        // Stored through the same reader boot uses, so a value the UI could not produce cannot be
        // written by anything else either.
        const v = cueVolume(volume);
        await api.setSetting(NOTIFICATIONS_SOUND_VOLUME_KEY, v);
        set({ soundVolume: v });
      },
      async askNewWorktree(spaceId = null) {
        const sid = spaceFor(spaceId); if (!sid) return;
        if (!(await checkoutIsRepo(sid))) { await get().newSessionInWorktree(null, sid); return; }
        const branches = await api.listBranches(sid);
        set({ worktreeBranches: { ...get().worktreeBranches, [sid]: branches },
          sheet: { kind: "new-worktree", spaceId: sid }, paletteOpen: false });
      },
      async askRemoveWorktree(environmentId) {
        const status = await api.worktreeStatus(environmentId);
        set({ worktreeStatuses: { ...get().worktreeStatuses, [environmentId]: status }, worktreeAckStale: null,
          sheet: { kind: "remove-worktree", environmentId }, paletteOpen: false });
      },
      /**
       * The acknowledgement is read HERE, not taken from what the sheet is displaying.
       *
       * The server refuses an acknowledgement whose counts do not match what git reports at the
       * moment of removal, and it is right to: an agent that wrote another file since the sheet
       * opened has changed what "yes" means. So this re-reads, and if the numbers moved it shows the
       * new ones and removes nothing — the user says yes to a number they have actually seen.
       */
      async confirmRemoveWorktree(environmentId, opts = {}) {
        const deleteBranch = opts.deleteBranch ?? true;
        const shown = get().worktreeStatuses[environmentId];
        const fresh = await api.worktreeStatus(environmentId);
        set({ worktreeStatuses: { ...get().worktreeStatuses, [environmentId]: fresh } });
        if (!shown || fresh.dirtyFiles !== shown.dirtyFiles || fresh.unpushedCommits !== shown.unpushedCommits) {
          set({ worktreeAckStale: environmentId });
          return;
        }
        if (opts.deleteSessions) {
          // The sessions go first, through the one path a session is deleted by, because the server
          // refuses to remove a checkout any session still names. A running one is the sheet's to
          // stop: its turn is not this click's to end.
          const here = Object.values(get().sessions).filter((x) => x.environmentId === environmentId);
          const busy = here.find((x) => ["running", "waiting_permission"].includes(get().sessionStatus[x.id] ?? ""));
          if (busy) throw new Error(`“${busy.title}” is still running in this worktree. Stop it first.`);
          for (const x of here) {
            const it = get().items.find((i) => i.kind === "session" && i.refId === x.id);
            if (it) await get().deleteItem(it.id);
          }
        }
        await api.removeWorktree(environmentId, { dirtyFiles: fresh.dirtyFiles, unpushedCommits: fresh.unpushedCommits }, deleteBranch);
        const { [environmentId]: _gone, ...worktreeStatuses } = get().worktreeStatuses;
        set({ worktreeStatuses, worktreeAckStale: null, sheet: null });
        // The environment is gone; so is anything keyed to its checkout.
        const { [fresh.path]: _d, ...diffs } = get().diffs;
        set({ diffs });
        const item = get().items.find((i) => i.kind === "diff" && i.refId === environmentId);
        if (item) await get().deleteItem(item.id);
        await get().refreshEnvironments();
      },
      async openCheckpoints(environmentId, sessionId = null) {
        const list = await api.listCheckpoints(environmentId, sessionId);
        set({
          checkpoints: { ...get().checkpoints, [environmentId]: list },
          checkpointPreview: null, checkpointAckStale: false, restoreResult: null,
          sheet: { kind: "checkpoints", environmentId, sessionId }, paletteOpen: false,
        });
      },
      async refreshCheckpoints(environmentId, sessionId) {
        const list = await api.listCheckpoints(environmentId, sessionId);
        set({ checkpoints: { ...get().checkpoints, [environmentId]: list } });
      },
      async refreshEnvCheckpoints(environmentId) {
        const list = await api.listCheckpoints(environmentId, null);
        set({ envCheckpoints: { ...get().envCheckpoints, [environmentId]: list } });
      },
      async openDiffAt(environmentId, path) {
        get().closeTurnDiff(environmentId);
        set({ diffAsked: { ...get().diffAsked, [environmentId]: path } });
        await get().openDiff(environmentId);
      },
      diffAnswered(environmentId) {
        const { [environmentId]: _answered, ...rest } = get().diffAsked;
        set({ diffAsked: rest });
      },
      async reviewTurn(environmentId, scope) {
        set({ diffTurns: { ...get().diffTurns, [environmentId]: scope } });
        await get().openDiff(environmentId);
      },
      closeTurnDiff(environmentId) {
        const { [environmentId]: _closed, ...rest } = get().diffTurns;
        set({ diffTurns: rest });
      },
      async loadTurnPatch(changes, path, oldPath) {
        const key = turnPatchKey(changes, path);
        if (get().turnPatches[key]) return;
        const patch = await api.turnDiff(changes.checkpointId, changes.afterTree, path, oldPath, changes.beforeTree);
        set({ turnPatches: { ...get().turnPatches, [key]: patch } });
      },
      async refreshShips(spaceId) {
        const { ships } = await api.listShips(spaceId);
        set({ ships: { ...get().ships, [spaceId]: ships } });
      },
      async refreshSchedules(spaceId) {
        const rows = await api.listSchedules(spaceId);
        set({ schedules: { ...get().schedules, [spaceId]: rows } });
      },
      async createSchedule(input) { const made = await api.createSchedule(input); await get().refreshSchedules(input.spaceId); return made; },
      async updateSchedule(input) {
        const before = Object.values(get().schedules).flat().find((x) => x.id === input.id);
        const next = await api.updateSchedule(input);
        await get().refreshSchedules(next.spaceId);
        // Moved to another space: the one it left lists it no more.
        if (before && before.spaceId !== next.spaceId) await get().refreshSchedules(before.spaceId);
        return next;
      },
      async deleteSchedule(id, spaceId) { await api.deleteSchedule(id); await get().refreshSchedules(spaceId); },
      async runScheduleNow(id, spaceId) { const fired = await api.runScheduleNow(id); await get().refreshSchedules(spaceId); return fired; },
      async refreshScheduleRuns({ id, spaceId }) {
        const page = await api.listScheduleRuns(spaceId, id, null, SCHEDULE_RUNS_PAGE);
        set({ scheduleRuns: { ...get().scheduleRuns, [id]: page } });
      },
      async loadOlderScheduleRuns({ id, spaceId }) {
        const held = get().scheduleRuns[id];
        if (!held?.nextCursor) return;
        const page = await api.listScheduleRuns(spaceId, id, held.nextCursor, SCHEDULE_RUNS_PAGE);
        // Against the list as it stands NOW: a run that fired while the page was in flight went on top.
        const now = get().scheduleRuns[id] ?? held;
        const known = new Set(now.runs.map((r) => r.id));
        set({ scheduleRuns: { ...get().scheduleRuns, [id]: { runs: [...now.runs, ...page.runs.filter((r) => !known.has(r.id))], nextCursor: page.nextCursor } } });
      },
      async refreshRuns(spaceId) {
        const { runs } = await api.listRuns(spaceId);
        set({ runs: { ...get().runs, [spaceId]: runs } });
      },
      async createRun(spaceId, goal, title) {
        const { run: r } = await api.createRun({ spaceId, goal, ...(title ? { title } : {}) });
        get().applyRunsChanged({ spaceId, run: r });
        await get().selectRun(spaceId, r.id);
      },
      async selectRun(spaceId, runId) {
        set({ selectedRunId: { ...get().selectedRunId, [spaceId]: runId } });
        if (!runId) return;
        const detail = await api.getRun(runId);
        // A run deleted under the click clears the selection rather than leaving a panel describing
        // something that is gone.
        if (!detail) { set({ selectedRunId: { ...get().selectedRunId, [spaceId]: null } }); return; }
        set({ runAttempts: { ...get().runAttempts, [runId]: detail.attempts } });
        get().applyRunsChanged({ spaceId: detail.run.spaceId, run: detail.run });
      },
      async cancelRun(id) { await afterRunWrite(await api.cancelRun(id)); },
      async retryRun(id) { await afterRunWrite(await api.retryRun(id)); },
      async approveRun(id, approved, note) { await afterRunWrite(await api.approveRun(id, approved, note)); },
      applyRunsChanged({ spaceId, run }) {
        // A run a schedule fired goes under its task as well, newest first, wherever the Tasks lens is.
        const history = run?.scheduleId ? get().scheduleRuns[run.scheduleId] : undefined;
        if (run?.scheduleId && history) {
          const at = history.runs.findIndex((r) => r.id === run.id);
          set({ scheduleRuns: { ...get().scheduleRuns, [run.scheduleId]: {
            ...history, runs: at === -1 ? [run, ...history.runs] : history.runs.map((r) => (r.id === run.id ? run : r)) } } });
        }
        const held = get().runs[spaceId];
        // Held-only: a space whose runs nobody has asked for has nothing to go stale. A null `run`
        // (a bulk change with no single subject) refetches instead of guessing.
        if (!held) return;
        if (!run) { void get().run(() => get().refreshRuns(spaceId)); return; }
        const i = held.findIndex((r) => r.id === run.id);
        // Newest-first, and a new run is by construction the newest — so an unknown id goes on top
        // rather than triggering a refetch the broadcast already carried the answer for.
        set({ runs: { ...get().runs, [spaceId]: i === -1 ? [run, ...held] : held.map((r) => (r.id === run.id ? run : r)) } });
        if (get().selectedRunId[spaceId] === run.id) void get().run(() => loadRunAttempts(run.id));
      },
      async captureCheckpoint(environmentId, sessionId) {
        await api.captureCheckpoint(environmentId, sessionId);
        await get().refreshCheckpoints(environmentId, sessionId);
      },
      async forkFromCheckpoint(checkpointId, agentKind) {
        const { session, itemId, environment } = await api.forkSession(checkpointId, agentKind);
        if (inProfile(session.spaceId)) {
          mergeSession(session);
          set({ environments: { ...get().environments, [environment.id]: environment } });
        }
        set({ sheet: null });
        await adoptItem(session.spaceId, itemId, null);
        await get().openSession(session.id);
      },
      async forkSessionNow(sessionId) {
        const { session, itemId, environment } = await api.forkSessionNow(sessionId);
        if (inProfile(session.spaceId)) {
          mergeSession(session);
          set({ environments: { ...get().environments, [environment.id]: environment } });
        }
        await adoptItem(session.spaceId, itemId, null);
        await get().openSession(session.id);
      },
      async openSideChat(sessionId) {
        const { session, itemId } = await api.sideChat(sessionId);
        if (inProfile(session.spaceId)) mergeSession(session);
        await adoptItem(session.spaceId, itemId, null, { sessionId });
      },
      async askRestoreCheckpoint(id) {
        const preview = await api.previewCheckpoint(id);
        set({ checkpointPreview: preview, checkpointAckStale: false, restoreResult: null });
      },
      cancelRestoreCheckpoint() {
        set({ checkpointPreview: null, checkpointAckStale: false });
      },
      /**
       * Same contract as `confirmRemoveWorktree`, for the same reason: the acknowledgement is read
       * HERE, freshly, and never taken from what the sheet happens to be displaying. An agent that
       * wrote another file while the confirm was open has changed what "yes" means, so a moved count
       * shows the new numbers and restores nothing.
       */
      async confirmRestoreCheckpoint(id) {
        const shown = get().checkpointPreview;
        const fresh = await api.previewCheckpoint(id);
        set({ checkpointPreview: fresh });
        if (!shown || fresh.filesChanged !== shown.filesChanged || fresh.commitsRolledBack !== shown.commitsRolledBack) {
          set({ checkpointAckStale: true });
          return;
        }
        // The session the server rewinds is the checkpoint's own, whatever the sheet was opened for.
        const checkpointSession = [...Object.values(get().checkpoints), ...Object.values(get().envCheckpoints)].flat().find((c) => c.id === id)?.sessionId ?? null;
        const result = await api.restoreCheckpoint(id, { filesChanged: fresh.filesChanged, commitsRolledBack: fresh.commitsRolledBack });
        set({ checkpointPreview: null, checkpointAckStale: false, restoreResult: result });
        // The tree was rewritten and a `pre-restore` checkpoint now exists: both views are stale.
        const sheet = get().sheet;
        const sessionId = sheet?.kind === "checkpoints" ? sheet.sessionId : null;
        await get().refreshCheckpoints(result.environmentId, sessionId);
        if (result.path in get().diffs) await get().refreshDiff(result.path);
        /* A rewind cut the server's transcript back; this client is still holding the turns it cut.
           The cached entry has to be DROPPED rather than refetched, because `openSession` pages
           forward from `lastSeq` — and after a truncation that mark is ahead of the server, so an
           incremental fetch returns nothing and the undone turns stay on screen looking like the
           restore did not work. Clearing it first makes the reopen re-derive from seq 0. */
        const rewound = checkpointSession ?? sessionId;
        if (result.conversationRewound && rewound) {
          tails.delete(rewound);
          const { [rewound]: _dropped, ...rest } = get().transcripts;
          const { [rewound]: _mark, ...marks } = get().newSinceSeq;
          // The counts heard before the cut are ahead of the log now, as `lastSeq` was: the next list
          // of the session is what says where it stands.
          const { [rewound]: _counts, ...counts } = get().sessionSeq;
          set({ transcripts: rest, newSinceSeq: marks, sessionSeq: counts });
          await get().openSession(rewound);
        }
      },
      async refreshMcpServers(spaceId) {
        // Providers ride along (W4): the Connections surface renders both, and a provider toggled in
        // another surface must not survive a refetch here.
        const [{ servers }, providers] = await Promise.all([api.listMcpServers(spaceId), api.listMcpProviders(spaceId)]);
        // Apply only if this space's panel is STILL the mounted one — a slow response after the user
        // closed the page or switched its space must not clobber what the panel shows now.
        if (get().mcpPanelSpaceId !== spaceId) return;
        set({ mcpServers: servers, mcpProviders: providers });
      },
      clearMcpServers(spaceId) { set({ mcpServers: [], mcpProviders: [], mcpToolsError: {}, mcpPanelSpaceId: spaceId }); },
      scanMcpImport: (spaceId) => api.scanMcpImport(spaceId),
      async importMcpServers(spaceId, keys, addTo) {
        const result = await api.applyMcpImport(spaceId, keys, addTo);
        await get().refreshMcpServers(spaceId);
        return result;
      },
      async addMcpServer(input) {
        const s = await api.addMcpServer(input);
        // Optimistic: `mcp.changed` will also refetch, but that broadcast round-trip must not be the
        // only reason the row the user just created appears.
        set({ mcpServers: [...get().mcpServers, s] });
        return s;
      },
      async updateMcpServer(input) {
        const s = await api.updateMcpServer(input);
        set({ mcpServers: get().mcpServers.map((x) => (x.id === s.id ? s : x)) });
        return s;
      },
      async removeMcpServer(id) {
        await api.removeMcpServer(id);
        set({ mcpServers: get().mcpServers.filter((x) => x.id !== id) });
      },
      async setMcpEnabled(spaceId, id, enabled) {
        await api.setMcpEnabled(spaceId, id, enabled);
        set({ mcpServers: get().mcpServers.map((x) => (x.id === id ? { ...x, enabled } : x)) });
      },
      async setMcpShowViews(id, show) {
        await api.setMcpShowViews(id, show);
        set({ mcpServers: get().mcpServers.map((x) => (x.id === id ? { ...x, showViews: show } : x)) });
      },
      async setMcpStopWhenIdle(id, stop) {
        await api.setMcpStopWhenIdle(id, stop);
        set({ mcpServers: get().mcpServers.map((x) => (x.id === id ? { ...x, stopWhenIdle: stop } : x)) });
      },
      // Promote/demote re-read rather than patch: the scope AND the enabled flag can both change
      // shape server-side (demotion retires overrides), and the refresh guard already protects a
      // panel that moved on. Same shape for skills below.
      async promoteMcpServer(spaceId, id) {
        await api.promoteMcpServer(spaceId, id);
        await get().refreshMcpServers(spaceId);
      },
      async demoteMcpServer(spaceId, id) {
        await api.demoteMcpServer(spaceId, id);
        await get().refreshMcpServers(spaceId);
      },
      async setMcpProviderEnabled(spaceId, name, enabled) {
        await api.setMcpProviderEnabled(spaceId, name, enabled);
        set({ mcpProviders: get().mcpProviders.map((p) => (p.name === name ? { ...p, enabled } : p)) });
      },
      async setMcpAllowedTools(spaceId, id, tools) {
        await api.setMcpAllowedTools(spaceId, id, tools);
        set({ mcpServers: get().mcpServers.map((x) => (x.id === id ? { ...x, allowedTools: tools } : x)) });
      },
      async refreshMcpTools(id) {
        const { tools, error } = await api.mcpToolsList(id);
        set({
          // A failed refresh keeps whatever was cached before — the row still has something to show.
          mcpServers: get().mcpServers.map((x) => (x.id === id ? { ...x, tools: error ? x.tools : tools } : x)),
          mcpToolsError: { ...get().mcpToolsError, [id]: error },
        });
      },
      async retryMcpServer(id) {
        await api.retryMcpServer(id);
        // The real status arrives on the next `mcp.serverStatus` broadcast; optimistically clear the
        // breaker here so the Retry button doesn't sit on a stale "circuit_open" until then.
        set({ mcpServers: get().mcpServers.map((x) => (x.id === id ? { ...x, status: "idle" } : x)) });
      },
      async startMcpOauth(id) {
        return api.startMcpOauth(id);
      },
      mcpSignInOptions: (id) => api.mcpSignInOptions(id),
      connectMcpWithCli: (id) => api.connectMcpWithCli(id),
      setMcpToken: (id, token) => api.setMcpToken(id, token),
      startMcpDevice: (id) => api.startMcpDevice(id),
      waitMcpDevice: (id) => api.waitMcpDevice(id),
      setMcpOauthClient: (id, client) => api.setMcpOauthClient(id, client),
      async beginMcpSignIn(id) {
        try {
          const { authUrl } = await api.startMcpOauth(id);
          return authUrl === null ? { kind: "connected" } : { kind: "browser", authUrl };
        } catch (e) {
          if (!(e instanceof Error)) throw e;
          const code = (e as { code?: unknown }).code;
          if (code === "MCP_OAUTH_NO_REGISTRATION") return { kind: "choose", reason: e.message };
          if (code === "MCP_OAUTH_REGISTRATION_REFUSED") return { kind: "refused", reason: e.message };
          throw e;
        }
      },
      async disconnectMcpOauth(id) {
        await api.disconnectMcpOauth(id);
        set({ mcpServers: get().mcpServers.map((x) => (x.id === id ? { ...x, oauthStatus: "unconfigured" } : x)) });
      },
      applyMcpServerStatus({ id, status, oauthStatus }) {
        // Both holders of `mcp.list` rows: the settings sheet's list and the plus-menu's per-space
        // cache. One patch for both, or an open Connectors submenu would show yesterday's dot.
        const patch = (x: McpServer) => (x.id === id ? { ...x, status, oauthStatus } : x);
        set({ mcpServers: get().mcpServers.map(patch),
          connectors: Object.fromEntries(Object.entries(get().connectors).map(([sid, list]) => [sid, list.map(patch)])) });
      },
      applyMcpServerTools({ id, tools }) {
        const patch = (x: McpServer) => (x.id === id ? { ...x, tools } : x);
        set({ mcpServers: get().mcpServers.map(patch),
          connectors: Object.fromEntries(Object.entries(get().connectors).map(([sid, list]) => [sid, list.map(patch)])),
          mcpToolsError: { ...get().mcpToolsError, [id]: null } });
      },
      async openActivity() {
        // Always opens showing everything (binding rule 5) — a filter left over from a previous visit
        // would silently hide rows the user has no reason to expect are being hidden.
        set({ mcpCallsFilter: {}, mcpCalls: [], mcpCallsHasMore: false, sheet: { kind: "activity" }, paletteOpen: false });
        await get().refreshMcpCalls();
      },
      async refreshMcpCalls() {
        // Captured before the await, per refreshMcpServers's isSpace(sid) idiom: `want` is the filter
        // THIS fetch is answering. Reference equality is enough to detect a newer one superseding it —
        // setMcpCallsFilter and openActivity always replace `mcpCallsFilter` with a new object rather
        // than mutating it in place, so two chip clicks in quick succession never share a reference.
        const want = get().mcpCallsFilter;
        const { calls } = await api.mcpCallsList({ ...want, limit: MCP_CALLS_PAGE });
        // Every activity surface may have closed, or a later filter change may have already started
        // its own fetch, while this one was in flight — a slow response landing after the fact must
        // not clobber whatever the CURRENT filter's fetch put there (or is still waiting to).
        if (!watchingCalls() || get().mcpCallsFilter !== want) return;
        set({ mcpCalls: calls, mcpCallsHasMore: calls.length === MCP_CALLS_PAGE });
      },
      async loadMoreMcpCalls() {
        const last = get().mcpCalls.at(-1);
        if (!last) return; // nothing loaded yet — Load more has nothing to page after
        const want = get().mcpCallsFilter; // same supersession guard as refreshMcpCalls, same reason
        const { calls } = await api.mcpCallsList({ ...want, before: { ts: last.ts, id: last.id }, limit: MCP_CALLS_PAGE });
        if (!watchingCalls() || get().mcpCallsFilter !== want) return;
        set({ mcpCalls: [...get().mcpCalls, ...calls], mcpCallsHasMore: calls.length === MCP_CALLS_PAGE });
      },
      async setMcpCallsFilter(patch) {
        const next: McpCallsFilter = { ...get().mcpCallsFilter };
        if ("sessionId" in patch) { if (patch.sessionId) next.sessionId = patch.sessionId; else delete next.sessionId; }
        if ("serverId" in patch) { if (patch.serverId) next.serverId = patch.serverId; else delete next.serverId; }
        set({ mcpCallsFilter: next });
        // Paging respects the filter (plan requirement), so a filter change re-fetches from the top
        // rather than filtering the already-loaded page client-side.
        await get().refreshMcpCalls();
      },
      applyMcpCall(call) {
        // Nothing is collecting while no activity surface is open — whichever opens next re-fetches
        // anyway, so growing this array for a view nobody has is work for nothing (mirrors
        // checkpoints.changed). Both surfaces count: the sheet is the full log, the sidebar's feed is
        // the same rows in the column, and a feed that stopped updating would be the worse bug.
        if (!watchingCalls()) return;
        if (get().mcpCalls.some((c) => c.id === call.id)) return; // the event can repeat (binding rule 6)
        const { sessionId, serverId } = get().mcpCallsFilter;
        if (sessionId && call.sessionId !== sessionId) return;
        if (serverId && call.serverId !== serverId) return;
        const next = [call, ...get().mcpCalls];
        // Cap enforced ONLY here — see MCP_CALLS_LIVE_CAP's doc comment for why loadMoreMcpCalls doesn't.
        const trimmed = next.length > MCP_CALLS_LIVE_CAP;
        set({
          mcpCalls: trimmed ? next.slice(0, MCP_CALLS_LIVE_CAP) : next,
          // Trimming the tail evicts real rows from memory, not from the log — they are still fetchable
          // by paging further back. That has to re-arm "Load more" even if the page that loaded them
          // had already reported hasMore:false, or those rows would simply vanish with no way back.
          ...(trimmed ? { mcpCallsHasMore: true } : {}),
        });
      },
      run(action) {
        action().catch((e: unknown) => {
          console.error(e);
          // The socket dropped under it. The connection banner already says so, and says when it is
          // back; a toast for every call that was in flight is the same news again, as an error.
          if ((e as { code?: unknown } | null)?.code === "DISCONNECTED") return;
          get().toast({ tone: "error", text: e instanceof Error ? e.message : String(e) });
        });
      },
      toast(input) {
        const id = `toast-${++toastSeq}`;
        set({ toasts: pushToast(get().toasts, input, id) });
        return id;
      },
      dismissToast(id) {
        const cur = get().toasts;
        if (cur.some((t) => t.id === id)) set({ toasts: cur.filter((t) => t.id !== id) });
      },
      setAppPick(sessionId) { set({ appPick: sessionId === null ? null : { sessionId } }); },
      setToastReserve(ask, owner = "toasts") {
        if (ask) toastReserves.set(owner, ask); else toastReserves.delete(owner);
        const rect = boundsOf([...toastReserves.values()]);
        const cur = get().toastReserve;
        // Reference-stable like `setBrowserRect`: every browser pane re-syncs its view on a change.
        if (cur === rect || (cur && rect && cur.x === rect.x && cur.y === rect.y && cur.width === rect.width && cur.height === rect.height)) return;
        set({ toastReserve: rect });
      },
    };
  });
}

export const StoreContext = createContext<StoreApi<AppState> | null>(null);
export function useApp<T>(sel: (s: AppState) => T): T {
  const store = useContext(StoreContext); if (!store) throw new Error("StoreContext missing");
  return useStore(store, sel);
}
/** The active profile's spaces, memoised. `profileSpaces()` itself allocates a fresh array on every
 *  call, so passing it straight to `useApp` would hand React a new snapshot on every unrelated store
 *  write; the two inputs it actually depends on are stable. */
export function useProfileSpaces(): Space[] {
  const spaces = useApp((s) => s.spaces);
  const profileId = useApp((s) => s.activeProfileId);
  return useMemo(() => (profileId === null ? [] : spaces.filter((s) => s.profileId === profileId)), [spaces, profileId]);
}
/** The raw store, for imperative access (hotkeys, event subscriptions). */
export function useAppStore(): StoreApi<AppState> {
  const store = useContext(StoreContext); if (!store) throw new Error("StoreContext missing");
  return store;
}
/** The store or null — for components that unit tests also render bare (Menu, BrowserPane) and
 *  that must degrade to "no store" instead of throwing. */
export function useAppStoreMaybe(): StoreApi<AppState> | null {
  return useContext(StoreContext);
}
const NO_RECTS: BrowserRect[] = [];
/** Holds a modal layer while the calling modal is mounted (`modalLayers`). Every modal goes through
 *  this, so every one of them dims a browser pane's page with the rest of the window. */
export function useModalLayer(): void {
  const store = useContext(StoreContext);
  useEffect(() => store?.getState().openModalLayer(), [store]);
}
/** `browserRects[]` for the two floating-surface primitives; [] outside the provider (bare unit
 *  tests) — which reproduces the pre-W2 placement exactly. */
export function useBrowserRects(): BrowserRect[] {
  const store = useContext(StoreContext);
  const subscribe = useCallback((cb: () => void) => (store ? store.subscribe(cb) : () => {}), [store]);
  return useSyncExternalStore(subscribe, () => (store ? store.getState().browserRects : NO_RECTS));
}
