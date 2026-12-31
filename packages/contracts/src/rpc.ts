import { DrivenBySchema, RelayedSenderSchema } from "./app-drive";
import { DesignDirectionSchema, DesignElementSchema, DesignFrameRefSchema, DesignFrameSchema, DesignPromptSchema, DesignRunSchema, DesignVersionSchema } from "./browser-design";
import { z } from "zod";
import { PairRequestSchema, PairingWindowSchema, RemoteStatusSchema } from "./remote";
import { CloudAccountAddSchema, CloudAccountProviderSchema, CloudHostSpecSchema, CloudPreviewInputSchema, CloudPreviewSchema, CloudStatusSchema, MadeByRealmSchema } from "./cloud";
import { CloneSourceSchema, ComputerAgentSchema, ComputerDriverSchema, ComputerEditSchema, ComputerRealmSchema, ComputerSignInSchema, ComputerSetupSchema, ComputerStateSchema, DriverIdSchema, SessionHeldSchema, ExistingCheckSchema, HostKeyCheckSchema, RemoteSuggestionSchema, SetupStepIdSchema, SshConfigHostSchema, SshTargetSchema } from "./computers";
import { LIVE_ANSWER_TRIGGERS, LiveAnswerEventSchema, ScreenPictureSchema } from "./meetings";
import type { CliJobStart, CliStatus } from "./cli";
import { HostSchema } from "./hosts";
import { ProfileSchema, SpaceSchema, ProjectSchema, ItemSchema, ItemKindSchema, SectionNameSchema, IdSchema, HexColorSchema, SessionSchema, SessionListRowSchema, HostProjectSchema, LOCAL_HOST, AgentKindSchema, SessionStatusSchema, EnvironmentSchema, CheckpointSchema, BrowserSchema, BrowserHistoryPageSchema, IconAssetSchema, DocumentWorkspaceSchema, DocumentEntrySchema, DocumentKindSchema, QueuedPromptSchema, QueueTurnSchema } from "./entities";

import { ElementChipSchema, MAX_ELEMENT_CHIPS } from "./chips";
import { LayoutSchema } from "./layout";
import { SpaceGroupsSchema } from "./groups";
import { SessionEventTypeSchema, StoredSessionEventSchema, StreamedMessageSchema } from "./session-events";
import { SAVED_TURNS_MAX, SavedTurnSchema } from "./saved-turns";
import { LibraryAddResultSchema, LibraryAddSchema, LibraryBrowseResultSchema, LibraryBrowseSchema, LibraryStarSchema, LibraryEntrySchema, LibraryQuerySchema, LibraryRemoveResultSchema, LibraryRemoveSchema, LibraryRestoreResultSchema, LibraryRestoreSchema } from "./library";
import { SkillSchema, SkillDetailSchema, SkillIdSchema, SkillSourceSchema } from "./skills";
import { CommandOriginKindSchema, UserCommandSchema } from "./commands";
import { ScriptInputSchema, ScriptSchema } from "./scripts";
import { KeybindingSchema, KeybindingsFileSchema } from "./keybindings";
import {
  PROJECT_FILES_LIMIT, PROJECT_FILES_LIMIT_MAX, PROJECT_GREP_LIMIT, PROJECT_GREP_LIMIT_MAX,
  PROJECT_QUERY_MAX, ProjectFilesResultSchema, ProjectGrepResultSchema,
} from "./project-search";
import { CatalogFontSchema, EditorThemeSchema, InstalledFontSchema, StoredThemeSchema } from "./theme-seed";
import { McpCallSchema, McpImportCandidateSchema, McpSecretsSchema, McpServerNameSchema, McpServerSchema, McpServerStatusSchema, McpToolSchema, McpTransportSchema, McpOauthStatusSchema, McpSignInOptionsSchema } from "./mcp";
import { AppViewSchema } from "./mcp-apps";
import { AGENT_VIEW_SOURCE_MAX, AGENT_VIEW_TITLE_MAX, AgentViewPlaceSchema, AgentViewSenderSchema, AgentViewStateSchema, AgentViewThemeSchema } from "./agent-views";
import { BrowserActorSchema } from "./browser-agent";
import { CLAUDE_PROJECT_LEFT_OUT, MEMORY_DOC_MAX, MemoryClaudeBackfillSchema, MemoryClaudeImportSchema, MemoryRemoteCheckSchema, MemoryRepoCommitSchema, MemoryRepoScopeSchema, MemoryRepoStateSchema, MemorySourcesSchema, MemoryStateSchema } from "./memory";
import { MemoryLibraryEntrySchema, MemoryLibraryFileSchema, MemoryLibrarySourceSchema, MemoryLibraryTypeSchema } from "./memory-library";
import { NotificationSchema } from "./notifications";
import { RunAttemptSchema, RunConstraintsSchema, RunSchema, RunStateSchema } from "./runs";
import { ReviewResultSchema } from "./review";
import {
  GhStatusSchema, PrDetailSchema, PrLiveSchema, PrFilesSchema, PrPageSchema, PrPlaceSchema, PrRefSchema, PrReviewSchema, PrSectionSchema, PrSummarySchema,
  PR_PATCHES_PER_CALL, ReviewInstructionsSchema, ReviewerPickSchema, SubmitReviewSchema, SubmittedReviewSchema,
} from "./code-review";
import { AddTeammateSchema, ChildrenCursorSchema, DelegableModelSchema, DelegatedChildSchema, DelegatedRunSchema, DelegationGroupSchema, DelegationOutcomeSchema, DelegationStrainSchema, DelegationReportSchema, SubagentIdSchema } from "./delegation";
import { SEARCH_GROUP_LIMIT, SEARCH_GROUP_LIMIT_MAX, SEARCH_QUERY_MAX, SearchResultsSchema, SessionSearchHitSchema } from "./search";
import { ImportNewSpaceSchema, ImportRefileCandidateSchema, ImportRefileResultSchema, ImportResultSchema, ImportScanSchema, ImportSourceSchema, SessionImportProgressSchema, SessionImportStatusSchema } from "./import";
import { GuideProgressSchema, GuideStorageSchema } from "./documents";
import { CLOUD_CREDIT_PROVIDERS, CloudSpendProviderIdSchema, CloudSpendSnapshotSchema } from "./cloud-spend";
import { UsageBucketSchema, UsageBudgetSchema, UsageDaySchema, UsageRecordsSchema, UsageSummarySchema } from "./usage";
import { PlanLimitsSchema } from "./plan-limits";
import { AccountSchema } from "./accounts";
import { BoardRowSchema } from "./team-board";
import { TeammateUsageSchema } from "./teammate-usage";
import { CreateScheduleSchema, ScheduleSchema, UpdateScheduleSchema } from "./schedules";
import { CreateTeammateSchema, ReorderTeammatesSchema, TeamAccessModeSchema, TeamAccessSchema, TeammatePermissionModeSchema, TeammateSchema, TeammateTaskSessionSchema, UpdateTeammateSchema } from "./teammates";
import { GuestSpecSchema, MachineSchema, MachineSourceSchema, MachineStateSchema, VncEndpointSchema } from "./machine";
import { MAX_SESSION_REFS, SessionRefSchema } from "./session-refs";
import { MAX_MENTION_REFS, MENTION_FILES_LIMIT, MentionRefSchema } from "./mention-refs";
import { SIMULATOR_CA_DEBUG, SimulatorActSchema, SimulatorAppSchema, SimulatorAxTreeSchema, SimulatorDeviceSchema, SimulatorEventSchema, SimulatorSchema, SimulatorStateSchema, SimulatorPlatformSchema, SimulatorUiStateSchema } from "./simulator";
import { GoalSchema, GoalStatusSchema } from "./goal";
import { HiddenAppInfoSchema, HiddenAppLaunchSchema, ViewerOpenSchema, ViewerResizeSchema, ViewerSchema } from "./viewer";
import { UnlockedEggPackSchema } from "./egg-pack";
import { FailoverPolicySchema } from "./failover";
import { MoveOptionsSchema, MoveTargetSchema, MoveWhenSchema, PendingMoveSchema } from "./session-move";
import { LayaModeSchema, LayaStatusSchema } from "./laya";
import { BoardApplyResultSchema, BoardRefSchema, BoardStateSchema, CanvasLibrariesResultSchema, CanvasLibraryPictureResultSchema, CanvasApplyParamsSchema, CanvasChangedSchema, CanvasReadParamsSchema, CanvasRestoreParamsSchema, CanvasSelectParamsSchema } from "./canvas";
import { CanvasAskParamsSchema } from "./board-ask";
import { FigmaConnectParamsSchema, FigmaImportParamsSchema, FigmaJobSchema, FigmaLookParamsSchema, FigmaLookResultSchema, FigmaRefreshParamsSchema, FigmaRefreshResultSchema, FigmaStatusSchema } from "./figma-import";
import { LatexCompileParamsSchema, LatexCompileResultSchema, LatexEngineStatusSchema, LatexExportPaperParamsSchema, LatexExportPaperSchema, LatexMainFileParamsSchema, LatexMainFileSchema, LatexPdfPlaceSchema, LatexSourcePlaceSchema, LatexSyncToPdfParamsSchema, LatexSyncToSourceParamsSchema } from "./latex";
import { LatexNewDocumentParamsSchema, LatexPaperFilesParamsSchema, LatexPaperFilesSchema } from "./latex-outline";
import { CellRunStateSchema, KernelStateSchema, NotebookKernelSchema, NotebookOutputSchema, NotebookSetupSchema } from "./notebooks";
import { FreeActionSchema, ResourcePoliciesSchema, ResourcePolicyKeySchema, ResourceReportSchema } from "./resources";
import { StorageCleanResultSchema, StorageKindSchema, StorageReportSchema } from "./storage";
import { LectureSchema, PlynnImportResultSchema, PlynnMeetingSchema, StartLectureResultSchema } from "./school";
import { MeetingNotesListSchema, MeetingNotesProgressSchema, MeetingTranscriptLineSchema, SaveMeetingNotesParamsSchema, SaveMeetingNotesResultSchema } from "./meeting-notes";
import { ExecutionSandboxPolicySchema, ExecutionSandboxPrefsSchema } from "./execution-sandbox";
import { AskAnswersSchema } from "./ui-ask";
import { ALWAYS_SCOPES } from "./always-scope";
import { TerminalProgramSchema, TerminalStatusSchema } from "./terminal-programs";
import { MAX_TAB_REFS, TAB_KINDS, TabCardSchema, TabRefSchema } from "./tab-context";

const TreeShaSchema = z.string().regex(/^[0-9a-f]{40}([0-9a-f]{24})?$/);

/** An agent's mark on a page of a PDF (`docs_mark`), held by the renderer only: never written into the
 *  file or the database, gone when the tab closes or the app restarts. Pages count from 0; `box` is in
 *  fractions of the page from its top-left. `by` is the session that made it. */
export const PdfAgentMarkSchema = z.object({
  id: z.string(), by: z.string().optional(), page: z.number().int().nonnegative(),
  quote: z.string().optional(), note: z.string().optional(),
  box: z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() }).optional(),
});
export type PdfAgentMark = z.infer<typeof PdfAgentMarkSchema>;
/** What an agent asked a PDF to do as it opened: go to a page, and take a mark there. */
export const PdfShowSchema = z.object({ page: z.number().int().nonnegative().optional(), mark: PdfAgentMarkSchema.optional() });
export type PdfShow = z.infer<typeof PdfShowSchema>;

export const RpcRequestSchema = z.object({ id: z.string(), method: z.string(), params: z.unknown() });
export const RpcErrorSchema = z.object({ code: z.string(), message: z.string() });
export const RpcResponseSchema = z.discriminatedUnion("ok", [
  z.object({ id: z.string(), ok: z.literal(true), result: z.unknown() }),
  z.object({ id: z.string(), ok: z.literal(false), error: RpcErrorSchema }),
]);
export const RpcEventSchema = z.object({ event: z.string(), payload: z.unknown() });
export type RpcRequest = z.infer<typeof RpcRequestSchema>;
export type RpcResponse = z.infer<typeof RpcResponseSchema>;
export type RpcEvent = z.infer<typeof RpcEventSchema>;
export type RpcError = z.infer<typeof RpcErrorSchema>;

export type WireMessage =
  | { kind: "request"; msg: RpcRequest } | { kind: "response"; msg: RpcResponse } | { kind: "event"; msg: RpcEvent };

export function parseWireMessage(raw: string): WireMessage {
  const json: unknown = JSON.parse(raw);
  const req = RpcRequestSchema.safeParse(json); if (req.success) return { kind: "request", msg: req.data };
  const res = RpcResponseSchema.safeParse(json); if (res.success) return { kind: "response", msg: res.data };
  const ev = RpcEventSchema.safeParse(json); if (ev.success) return { kind: "event", msg: ev.data };
  throw new Error("Unrecognized wire message");
}

/** Working-tree summary for a session/terminal cwd (composer context row). Null result = not a git
 *  repo, or git itself is missing/failing — the UI simply shows no git chips. */
export const GitInfoSchema = z.object({
  branch: z.string(),
  additions: z.number().int(),
  deletions: z.number().int(),
  /** Entries in `git status --porcelain` (staged + unstaged + untracked). */
  dirty: z.number().int(),
  ahead: z.number().int(),
  behind: z.number().int(),
});
export type GitInfo = z.infer<typeof GitInfoSchema>;

/** How a path differs from what git last recorded. `untracked` and `conflicted` are not `git diff`
 *  statuses but are what the user is looking at, so the pane needs words for them. */
export const DiffFileStatusSchema = z.enum(["added", "modified", "deleted", "renamed", "copied", "type-changed", "untracked", "conflicted"]);
export type DiffFileStatus = z.infer<typeof DiffFileStatusSchema>;

/** One changed path. `staged` and `unstaged` are independent: a file edited after being staged is
 *  both, and has two different patches — which is why `workspace.fileDiff` takes a side. */
export const DiffFileSchema = z.object({
  path: z.string(),
  /** Where a rename or copy came from; null otherwise. */
  oldPath: z.string().nullable(),
  status: DiffFileStatusSchema,
  staged: z.boolean(),
  unstaged: z.boolean(),
  binary: z.boolean(),
  /** Staged plus unstaged, as `--numstat` counts them. Zero for untracked files: their content is
   *  only read when the pane expands them (see the truncation policy in git-diff.ts). */
  additions: z.number().int(),
  deletions: z.number().int(),
});
export type DiffFile = z.infer<typeof DiffFileSchema>;

/** `workspace.diff`: the whole working tree as a file list. Null result = not a git repository. */
export const DiffSummarySchema = z.object({
  /** The checkout root every `path` is relative to — NOT the cwd that was asked about. */
  root: z.string(),
  branch: z.string().nullable(),
  /** At most DIFF_MAX_FILES entries. */
  files: z.array(DiffFileSchema),
  /** The true count, even when `files` was cut short. */
  totalFiles: z.number().int(),
  truncated: z.boolean(),
});
export type DiffSummary = z.infer<typeof DiffSummarySchema>;

/** `meta` is git's `\ No newline at end of file`: it renders inside the hunk but numbers no line. */
export const DiffLineSchema = z.object({
  kind: z.enum(["context", "add", "del", "meta"]),
  text: z.string(),
  oldLine: z.number().int().nullable(),
  newLine: z.number().int().nullable(),
});
export type DiffLine = z.infer<typeof DiffLineSchema>;

export const DiffHunkSchema = z.object({
  /** The text after `@@ … @@` — usually the enclosing function. */
  header: z.string(),
  oldStart: z.number().int(), oldLines: z.number().int(),
  newStart: z.number().int(), newLines: z.number().int(),
  lines: z.array(DiffLineSchema),
});
export type DiffHunk = z.infer<typeof DiffHunkSchema>;

/** `workspace.fileDiff`: one file's patch, one side of the index. A binary file carries no hunks. */
export const FileDiffSchema = z.object({
  path: z.string(), oldPath: z.string().nullable(), staged: z.boolean(),
  binary: z.boolean(),
  hunks: z.array(DiffHunkSchema),
  /** True when the patch was cut short by the size or line ceiling; `truncatedReason` says which. */
  truncated: z.boolean(),
  truncatedReason: z.string().nullable(),
  additions: z.number().int(), deletions: z.number().int(),
});
export type FileDiff = z.infer<typeof FileDiffSchema>;

/**
 * The three steps of `workspace.ship`, each reporting an explained state rather than raw stderr.
 *
 * Every non-happy state here is a thing the UI has words and a next action for. `failed` is the
 * deliberate catch-all, and only it carries git's own message.
 */
export const CommitOutcomeSchema = z.object({
  state: z.enum(["committed", "nothing-to-commit", "skipped", "no-identity", "failed"]),
  sha: z.string().nullable(), subject: z.string().nullable(), reason: z.string().nullable(),
});
export type CommitOutcome = z.infer<typeof CommitOutcomeSchema>;

/** `no-upstream` is the one the UI must offer to fix (`--set-upstream`); `rejected` is the one it must
 *  NOT offer to fix, because the only fix is a force-push and Realm does not have one. */
export const PushOutcomeSchema = z.object({
  state: z.enum(["pushed", "up-to-date", "no-remote", "no-upstream", "rejected", "detached", "skipped", "failed"]),
  remote: z.string().nullable(), branch: z.string().nullable(), reason: z.string().nullable(),
});
export type PushOutcome = z.infer<typeof PushOutcomeSchema>;

/** `compare` is the degraded path: no `gh`, not signed in, or not a host we can address — the user
 *  gets a URL to open, never silence. */
export const PrOutcomeSchema = z.object({
  state: z.enum(["created", "existing", "compare", "unavailable", "skipped"]),
  url: z.string().nullable(), reason: z.string().nullable(),
});
export type PrOutcome = z.infer<typeof PrOutcomeSchema>;

export const ShipResultSchema = z.object({ commit: CommitOutcomeSchema, push: PushOutcomeSchema, pr: PrOutcomeSchema });
export type ShipResult = z.infer<typeof ShipResultSchema>;

/**
 * One durable ship-log row (Plan 14 W1): what a `workspace.ship` actually DID to a checkout, written
 * the moment the legs settle — never what was hoped. A row exists when something durable happened (a
 * commit was made, or a push reached the remote); `pushState` then records the push leg verbatim, so
 * a commit whose push was rejected logs `rejected`, not silence and not `pushed`.
 *
 * Like a notification, this is a LOG: plain references, no foreign keys server-side — the record of a
 * ship stays true (and stays worth showing) after its worktree is removed.
 */
export const ShipSchema = z.object({
  id: IdSchema,
  environmentId: IdSchema,
  spaceId: IdSchema,
  /** Null when HEAD was detached at commit time — the commit still happened and still logs. */
  branch: z.string().nullable(),
  sha: z.string(),
  subject: z.string(),
  /** The PR/compare URL when the PR leg produced one; null when it was skipped or had none. */
  prUrl: z.string().nullable(),
  /** The push leg's outcome, verbatim (`PushOutcomeSchema.state`). `skipped` = a commit-only ship. */
  pushState: PushOutcomeSchema.shape.state,
  createdAt: z.number().int(),
});
export type Ship = z.infer<typeof ShipSchema>;

/** What removing a worktree would destroy, asked of git at the moment of asking (Plan 7 W2).
 *  `environments.removeWorktree` re-reads these and refuses unless the acknowledgement matches, so
 *  a confirmation the user gave before the agent wrote another file fails closed. */
export const WorktreeStatusSchema = z.object({
  environmentId: IdSchema,
  path: z.string(),
  branch: z.string().nullable(),
  /** False when the directory has already been removed by hand: removal then only prunes. */
  present: z.boolean(),
  /** Lines of `git status --porcelain` — uncommitted edits plus untracked files. */
  dirtyFiles: z.number().int(),
  /** Commits on the branch that no remote ref and no other local branch contains — what deleting
   *  the branch loses. */
  unpushedCommits: z.number().int(),
  /** False for `primary` and `checkout`, and while any session still runs here. */
  removable: z.boolean(),
  /** Why not, when `removable` is false — the same code `removeWorktree` would throw. */
  blockedBy: z.string().nullable(),
});
export type WorktreeStatus = z.infer<typeof WorktreeStatusSchema>;

/** The caller's informed consent to lose exactly this much work. Both numbers must equal what git
 *  reports at removal time; `null` means "only proceed if there is nothing to lose". */
export const WorktreeAckSchema = z.object({
  dirtyFiles: z.number().int().nonnegative(),
  unpushedCommits: z.number().int().nonnegative(),
});
export type WorktreeAck = z.infer<typeof WorktreeAckSchema>;

/**
 * What restoring a checkpoint would cost, asked of git at the moment of asking (Plan 7 W4).
 *
 * Restoring is the most destructive thing Realm does to a working tree, so this exists to be SHOWN
 * before it happens, and `checkpoints.restore` re-reads it and refuses unless the acknowledgement
 * matches — a confirmation given before the agent wrote another file fails closed.
 *
 * Nothing here is unrecoverable: restore captures the state it is about to overwrite as a
 * `pre-restore` checkpoint first, and `undoCheckpointId` names it afterwards. The counts still matter,
 * because "you can undo this" is not a reason to hide what it does.
 */
export const RestorePreviewSchema = z.object({
  checkpointId: IdSchema,
  environmentId: IdSchema,
  /** The checkout that will be rewritten. */
  path: z.string(),
  label: z.string(),
  createdAt: z.number().int(),
  /** Paths that differ between the checkpoint and the checkout right now. */
  filesChanged: z.number().int(),
  /** Commits that would be rolled off the branch. Zero when HEAD cannot be moved. */
  commitsRolledBack: z.number().int(),
  /** False when the checkout has left the branch the checkpoint was taken on: files restore, HEAD does not. */
  headMovable: z.boolean(),
  headReason: z.string().nullable(),
  /** False when the ref is gone or no longer points at the recorded commit — the checkpoint is unusable. */
  intact: z.boolean(),
  /** True when restoring this checkpoint also rewinds the agent's memory of those turns. Per
   *  checkpoint and per session, not per adapter: the row needs both cursors, and the session's
   *  provider conversation must still be the one they name. Claude only — see AGENT_CONVERSATION_REWIND. */
  rewindsConversation: z.boolean(),
});
export type RestorePreview = z.infer<typeof RestorePreviewSchema>;

/** The caller's consent, naming exactly the numbers it was shown. */
export const RestoreAckSchema = z.object({
  filesChanged: z.number().int().nonnegative(),
  commitsRolledBack: z.number().int().nonnegative(),
});
export type RestoreAck = z.infer<typeof RestoreAckSchema>;

export const RestoreResultSchema = z.object({
  environmentId: IdSchema,
  /** The checkout that was rewritten — what the client invalidates its diffs and git chips for. */
  path: z.string(),
  /** The `pre-restore` checkpoint holding what was just overwritten — restore it to undo this restore. */
  undoCheckpointId: IdSchema.nullable(),
  headMoved: z.boolean(),
  filesChanged: z.number().int(),
  commitsRolledBack: z.number().int(),
  /** Untracked, non-ignored files deleted because they postdate the checkpoint. */
  filesRemoved: z.number().int(),
  /** False whenever the workspace was restored but the agent still remembers the turns. */
  conversationRewound: z.boolean(),
});
export type RestoreResult = z.infer<typeof RestoreResultSchema>;

/**
 * The wire shapes for the CLI manager. They mirror `CliStatus` and `CliJobStart` in cli.ts, which
 * carry the prose; the `satisfies` is the lock that stops the wire and the type callers program
 * against drifting apart without a typecheck failure.
 */
const CliActionSchema = z.enum(["install", "update"]);
const CliStatusSchema = z.object({
  kind: AgentKindSchema,
  installed: z.boolean(),
  version: z.string().nullable(),
  binPath: z.string().nullable(),
  skipped: z.object({ binPath: z.string(), version: z.string(), command: z.string().nullable() }).optional(),
  provenance: z.enum(["npm", "pnpm", "brew", "uv", "realm", "unknown"]),
  latest: z.string().nullable(),
  updateAvailable: z.boolean(),
  action: z.enum(["install", "update", "none"]),
  command: z.string().nullable(),
  refusal: z.string().nullable(),
}) satisfies z.ZodType<CliStatus>;
const CliJobStartSchema = z.object({
  id: z.string(), kind: AgentKindSchema, action: CliActionSchema, command: z.string(),
}) satisfies z.ZodType<CliJobStart>;

/**
 * An agent CLI's own sign-in, run by Realm with no space around it: the first run's "Sign in with
 * Claude" and "Sign in with ChatGPT", which happen before there is a space for `signin.start`'s
 * terminal pane to open in.
 *
 * The CLI's login command runs in a pty the server owns (both CLIs draw their login as a full-screen
 * TUI that hangs without one), and its rendered screen is read for the two things a person needs:
 * the sign-in page — which the CLI opens in the browser itself, `url` being the way to open it again
 * — and a prompt for a code to paste back from that page, which `agentSignIn.code` types in. The
 * command comes from Realm's own table, never from a caller.
 *
 *  - `starting`  — spawned; nothing to show yet.
 *  - `browser`   — the sign-in page is up; the person finishes in the browser.
 *  - `code`      — the CLI is asking for the code the page shows.
 *  - `done`      — the CLI exited cleanly and a fresh probe of that agent agrees it is signed in.
 *  - `failed`    — it ended any other way; `detail` is the last of what it printed.
 *  - `cancelled` — `agentSignIn.cancel`, or another sign-in for the same agent replaced it.
 */
export const AgentSignInSchema = z.object({
  id: z.string(),
  kind: AgentKindSchema,
  /** The account being signed in (`accounts.ts`), where it is not the CLI's own default folder. */
  accountId: z.string().nullable().optional(),
  state: z.enum(["starting", "browser", "code", "done", "failed", "cancelled"]),
  url: z.string().nullable(),
  detail: z.string().nullable(),
});
export type AgentSignIn = z.infer<typeof AgentSignInSchema>;

/** One agent as a probe found it: installed or not, which version, and whether it is signed in —
 *  `loggedIn: null` when the CLI cannot be asked without starting a session. */
export const AgentProbeRowSchema = z.object({
  kind: AgentKindSchema,
  available: z.boolean(),
  version: z.string().nullable(),
  loggedIn: z.boolean().nullable(),
  reason: z.string().nullable(),
  /** Realm couldn't check this CLI: it crashed or hung on its probe, and is left alone for a while
   *  (`PROBE_CRASH_BACKOFF_MS`) rather than crashed again on every probe. Not the same as not installed. */
  crashed: z.boolean().optional(),
  /** The exit code of an ACP child that exited before it answered `initialize`: the CLI is installed,
   *  but its ACP server cannot start (Hermes without its ACP add-on). */
  acpExitCode: z.number().int().optional(),
  models: z.array(z.object({ id: z.string(), label: z.string(), fastMode: z.boolean().optional(), fastDescription: z.string().optional(), isDefault: z.boolean().optional(),
    efforts: z.array(z.string()).optional(), defaultEffort: z.string().optional() })).nullable().optional(),
  /** An agent's own reasoning levels where they are a session setting rather than a model's — an ACP
   *  agent's `thought_level` option, read off the probe's throwaway session — and the one it starts on. */
  efforts: z.array(z.object({ id: z.string(), label: z.string() })).optional(),
  defaultEffort: z.string().nullable().optional(),
});

/**
 * Everything Settings needs about one space's execution sandbox, in one answer.
 *
 * Mirrors `ExecutionSandboxService.state()` field for field. The lock is on the server side rather
 * than here — `methods.ts` returns that method's value straight out of a handler typed by this
 * schema, so the two drifting apart is a typecheck failure, not a wire bug.
 *
 * `policy` rides along fully resolved because the writable roots are the only honest answer to "what
 * can this actually write" — they are derived from THIS Mac's layout, and a picker that showed three
 * posture names without them would be describing a policy nobody can check.
 */
export const SandboxStateSchema = z.object({
  prefs: ExecutionSandboxPrefsSchema,
  /** True when `prefs` came from the default rather than from this space, so the UI can draw an
   *  override as an override instead of as a duplicate of the default. */
  inherited: z.boolean(),
  defaults: ExecutionSandboxPrefsSchema,
  policy: ExecutionSandboxPolicySchema,
  summary: z.string(),
  /** Whether Seatbelt can be applied on this machine at all. Beside the posture and not behind its
   *  own method, because a picker that hid it would offer three choices of which two refuse to start. */
  available: z.boolean(),
  /** Realm's own words about why not, shown verbatim. Null when available. */
  unavailableReason: z.string().nullable(),
});
export type SandboxState = z.infer<typeof SandboxStateSchema>;

/**
 * A Mac's name for one call to a computer, so a resend after a lost reply returns the first result
 * instead of acting twice (`host_deliveries`). A held call's is a ULID; `HostRouter.attach`'s are made
 * from what they are for (`session:<local session id>`), so a retry sends the same one.
 */
const DeliveryIdSchema = z.string().min(1).max(200);
/** Delivery ids whose replies the Mac has, so the computer can forget them. */
const ConfirmedDeliveriesSchema = z.array(DeliveryIdSchema).optional();

/** Method registry: params + result schemas. Server validates params; client types results. */
export const Methods = {
  "profiles.list":   { params: z.object({}), result: z.array(ProfileSchema) },
  "profiles.create": { params: z.object({ name: z.string().min(1), icon: z.string().default("user"), color: z.string().default("#6b7280"), deliveryId: DeliveryIdSchema.optional() }), result: ProfileSchema },
  "profiles.update": { params: z.object({ id: IdSchema, name: z.string().min(1).optional(), icon: z.string().optional(), color: z.string().optional(), sortOrder: z.number().int().optional() }), result: ProfileSchema },
  /** Delete a profile with its spaces and their sessions, terminals, machines and simulators — each
   *  stopped the way deleting the space stops it. Refused for the last profile (`LAST_PROFILE`): a
   *  home with none has nowhere to put a space. Folders on disk are kept, as a space's are. */
  "profiles.delete": { params: z.object({ id: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** What deleting a profile takes with it, counted, so the confirm can say so before anyone types
   *  the name. */
  "profiles.usage": { params: z.object({ id: IdSchema }), result: z.object({ spaces: z.number().int(), sessions: z.number().int() }) },

  "spaces.list":   { params: z.object({}), result: z.array(SpaceSchema) },
  "spaces.create": { params: z.object({ profileId: IdSchema, name: z.string().min(1), icon: z.string().default("folder"), color: HexColorSchema.optional(), deliveryId: DeliveryIdSchema.optional() }), result: SpaceSchema },
  /** The folder `spaces.create` would make for this name under this profile, right now — its slug,
   *  and the `-2` it takes when the first choice is already on disk. Read-only: the New space sheet
   *  asks it as the name is typed, to say where a space without a folder of its own will work. */
  "spaces.folderFor": { params: z.object({ profileId: IdSchema, name: z.string().min(1) }), result: z.object({ path: z.string() }) },
  "spaces.update": { params: z.object({ id: IdSchema, name: z.string().min(1).optional(), icon: z.string().optional(), color: HexColorSchema.optional(), profileId: IdSchema.optional(), sortOrder: z.number().int().optional(), activeItemId: IdSchema.nullable().optional() }), result: SpaceSchema },
  "spaces.reorder": { params: z.object({ ids: z.array(IdSchema) }), result: z.object({ ok: z.literal(true) }) },
  "spaces.setLayout": { params: z.object({ id: IdSchema, layout: LayoutSchema }), result: SpaceSchema },
  /**
   * The whole group set, and which item had the keyboard, in ONE write.
   *
   * Group membership, names, the active pointer and each group's zoom all move together, and splitting
   * them into per-field methods would let a reload land between two halves of one gesture. Supersedes
   * `spaces.setLayout`, which stays for the layout-only path.
   *
   * Together rather than in two calls on purpose: focus is a fact ABOUT a layout, and two round trips
   * can be interleaved by another window's write, leaving a stored focus that points into a layout it
   * was never captured against. `activeItemId` is the ITEM and not the leaf, because a leaf id is a
   * fact about one arrangement and does not survive the layout being rebuilt around the same panes.
   */
  "spaces.setGroups": { params: z.object({ id: IdSchema, groups: SpaceGroupsSchema, activeItemId: IdSchema.nullable().optional() }), result: SpaceSchema },
  "spaces.delete": { params: z.object({ id: IdSchema }), result: z.object({ ok: z.literal(true) }) },

  // The icon picker's "Generated"/"Uploaded" library (per-profile, reusable across every space —
  // IconAssetsStore). "generate" is a one-shot Claude Agent SDK call server-side (generateSvgIcon),
  // so it can be slow — callers show a spinner, not an optimistic result.
  "iconAssets.list":     { params: z.object({ profileId: IdSchema }), result: z.array(IconAssetSchema) },
  "iconAssets.generate": { params: z.object({ profileId: IdSchema, prompt: z.string().min(1).max(300) }), result: IconAssetSchema },
  "iconAssets.upload":   { params: z.object({ profileId: IdSchema, path: z.string().min(1) }), result: IconAssetSchema },
  "iconAssets.delete":   { params: z.object({ id: IdSchema }), result: z.object({ ok: z.literal(true) }) },

  "projects.list":   { params: z.object({ spaceId: IdSchema }), result: z.array(ProjectSchema) },
  "projects.create": { params: z.object({ spaceId: IdSchema, name: z.string().min(1), rootPath: z.string(), defaultBranch: z.string().default("main") }), result: ProjectSchema },
  /** Clones `url` into `path` (default ~/realm/<repo>) on this machine and makes it a project in
   *  `spaceId`: what another Mac's `computers.clone` asks. Git never prompts; a repo that needs a
   *  sign-in is refused with GIT_AUTH. A folder already cloned from the same address is used as it is. */
  "projects.clone": { params: z.object({ spaceId: IdSchema, url: z.string().min(1), path: z.string().min(1).optional(), branch: z.string().min(1).optional() }), result: ProjectSchema },
  "projects.delete": { params: z.object({ id: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** A git checkout on disk as a project, idempotently: the project already rooted at `path` (in
   *  `spaceId` when given, else in any space), or a new one — in `spaceId`, or in a new space named
   *  after the folder. Returns the checkout's environment too, which is what `environments.
   *  createWorktree` branches off (`from`). PATH_NOT_DIRECTORY when `path` is not an existing folder. */
  "projects.open": { params: z.object({ path: z.string().min(1), spaceId: IdSchema.optional() }),
    result: z.object({ space: SpaceSchema, project: ProjectSchema, environment: EnvironmentSchema }) },

  /** Every checkout the space knows about — its primary, plus any project root or worktree (W2). */
  "environments.list": { params: z.object({ spaceId: IdSchema }), result: z.array(EnvironmentSchema) },
  "environments.get":  { params: z.object({ id: IdSchema }), result: EnvironmentSchema },
  /** A project's own checkout, made on first use the way a session created in the project makes it.
   *  PATH_NOT_DIRECTORY when the project's folder is gone. */
  "environments.forProject": { params: z.object({ projectId: IdSchema }), result: EnvironmentSchema },
  /** Forget an environment. Refused while any session still references it (ENVIRONMENT_IN_USE) and for a
   *  space's primary checkout (ENVIRONMENT_PRIMARY) — deleting the last session never removes one by
   *  itself. Removes the row only: taking a worktree off disk is W2's job, with its own safety prompts. */
  "environments.delete": { params: z.object({ id: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** Create a `git worktree` AND its environment row as one operation (W2). Deliberately not a bare
   *  `environments.create`: a row pointing at an arbitrary directory could be given `kind:
   *  "worktree"`, and `removeWorktree` would then be reachable for a checkout Realm did not make.
   *  The only way to get a `worktree` row is for Realm to have created the worktree.
   *
   *  `from` names the checkout to branch off (default: the space's primary). Refuses when that is
   *  not a git repository (NOT_A_REPOSITORY — a plain directory is a normal Realm space) or has no
   *  commits yet (WORKTREE_NO_COMMITS). */
  "environments.createWorktree": { params: z.object({ spaceId: IdSchema, title: z.string().nullable().default(null), from: IdSchema.nullable().default(null),
    /** The branch (or commit) the new branch starts from; null = `from`'s HEAD. WORKTREE_BAD_BASE
     *  when it names no commit there. */
    base: z.string().nullable().default(null) }), result: EnvironmentSchema },
  /** The local branches a worktree in this space can start from (`from`'s checkout, default the
   *  primary), most recently committed first, and the one checked out there. Null for a checkout
   *  that is not a git repository. Read-only. */
  "environments.branches": { params: z.object({ spaceId: IdSchema, from: IdSchema.nullable().default(null) }),
    result: z.object({ branches: z.array(z.string()), current: z.string().nullable() }).nullable() },
  /** What `removeWorktree` would cost, and whether it is allowed at all. Read-only. */
  "environments.worktreeStatus": { params: z.object({ id: IdSchema }), result: WorktreeStatusSchema },
  /** Remove the worktree from disk and delete its branch. Refused outright for `primary`
   *  (ENVIRONMENT_PRIMARY) and `checkout` (ENVIRONMENT_NOT_WORKTREE), and while a session still
   *  runs there (ENVIRONMENT_IN_USE). A dirty tree or unpushed commits require `acknowledge` to
   *  carry the *exact* counts git reports at that moment (WORKTREE_UNSAFE otherwise) — `--force`
   *  and `branch -D` are unreachable without it. */
  "environments.removeWorktree": { params: z.object({ id: IdSchema, acknowledge: WorktreeAckSchema.nullable().default(null),
    /** False keeps the branch, and every commit on it: then only the dirty count needs acknowledging. */
    deleteBranch: z.boolean().default(true) }), result: z.object({ ok: z.literal(true) }) },

  /**
   * Checkpoints for a session, or for a whole environment when `sessionId` is null (Plan 7 W4).
   * Newest first. Read-only, and cheap: the rows are the index, git is not consulted.
   */
  "checkpoints.list": { params: z.object({ environmentId: IdSchema, sessionId: IdSchema.nullable().default(null) }), result: z.array(CheckpointSchema) },
  /** Take one now, because the user asked. The automatic per-turn capture is not an RPC — it happens
   *  inside `sessions.send`, in front of the agent. */
  "checkpoints.capture": { params: z.object({ environmentId: IdSchema, sessionId: IdSchema.nullable().default(null), label: z.string().default("Manual checkpoint") }), result: CheckpointSchema },
  /** What `checkpoints.restore` would cost, and whether the checkpoint is still usable. Read-only. */
  "checkpoints.preview": { params: z.object({ id: IdSchema }), result: RestorePreviewSchema },
  /**
   * Put the checkout back the way this checkpoint found it.
   *
   * `acknowledge` must carry the exact counts `checkpoints.preview` reports at the moment of restoring
   * (RESTORE_UNSAFE otherwise), the same contract `environments.removeWorktree` uses. The state being
   * overwritten is captured as a `pre-restore` checkpoint FIRST, and its id comes back as
   * `undoCheckpointId` — so a restore of the wrong thing is itself undoable.
   *
   * Refused while a session is mid-turn in that environment (CHECKPOINT_ENVIRONMENT_BUSY): rewriting
   * a working tree under a running tool call corrupts whatever it is halfway through. An agent idle
   * between turns writes nothing and is left alone — except the one whose conversation the restore
   * rewinds, which is stopped first, because the rewind is honoured when its agent next starts.
   */
  "checkpoints.restore": { params: z.object({ id: IdSchema, acknowledge: RestoreAckSchema }), result: RestoreResultSchema },
  /**
   * One file's patch across one turn, for the transcript's Review: the turn's `turn_changes` event's
   * `beforeTree` (this checkpoint's tree when it has none) against its `afterTree`. Paths relative to
   * the checkout root, the rename's source in `oldPath`. Refused with TREE_GONE once either tree has left the repository —
   * a pruned checkpoint, or an after-tree a `git gc` collected — rather than diffing something else.
   */
  "checkpoints.turnDiff": {
    params: z.object({
      id: IdSchema, beforeTree: TreeShaSchema.optional(), afterTree: TreeShaSchema, path: z.string(), oldPath: z.string().nullable().default(null),
    }),
    result: FileDiffSchema,
  },

  /**
   * Deep search across ONE profile's world (Plan 16 W1): session transcripts (user + assistant text)
   * and item titles from the FTS index, skills and memory documents read live off disk at query time
   * (they are user-editable files; an index over them would only ever be a way to be wrong).
   *
   * Profile scoping is enforced HERE, by the server's space→profile join — a Work search must not
   * surface a School transcript, and no client-side filter is trusted with that. `limit` caps each
   * GROUP, not the whole answer.
   */
  "search.query": {
    params: z.object({ profileId: IdSchema, query: z.string().min(1).max(SEARCH_QUERY_MAX), limit: z.number().int().min(1).max(SEARCH_GROUP_LIMIT_MAX).default(SEARCH_GROUP_LIMIT) }),
    result: SearchResultsSchema,
  },
  /** The transcripts of ONE space, for a session's find bar widened to All sessions: one hit per
   *  session, best first, from the same index `search.query` reads. */
  "search.sessions": {
    params: z.object({ spaceId: IdSchema, query: z.string().min(1).max(SEARCH_QUERY_MAX), limit: z.number().int().min(1).max(SEARCH_GROUP_LIMIT_MAX).default(SEARCH_GROUP_LIMIT_MAX) }),
    result: z.array(SessionSearchHitSchema),
  },

  /**
   * The Library's file browser: every artifact a session wrote or was given, newest first.
   *
   * Read straight off the `artifacts` index rather than folded out of transcripts, because folding
   * is what the per-session summary does and it needs every block of every transcript in memory —
   * affordable for one session, not for two hundred (packages/contracts/src/library.ts).
   *
   * Keyset-paged on `(ts, id)`, never OFFSET: the index grows at the head while a user scrolls it,
   * and an offset page over a growing list silently repeats and skips rows. `total` is how many the
   * scope holds under the same type and name, of which the page is the first `limit`.
   */
  "library.artifacts": {
    params: LibraryQuerySchema,
    result: z.object({ entries: z.array(LibraryEntrySchema), total: z.number() }),
  },
  "library.open": { params: z.object({ profileId: IdSchema }), result: z.object({ seenSince: z.number().nullable() }) },
  "library.browse": { params: LibraryBrowseSchema, result: LibraryBrowseResultSchema },
  "library.star": { params: LibraryStarSchema, result: z.object({ starred: z.boolean() }) },
  /** Every turn saved in a profile's sessions, the newest saved first: the Library's Saved section.
   *  `total` is how many there are, so a list cut at `limit` can say that it was. */
  "library.saved": {
    params: z.object({ profileId: IdSchema, limit: z.number().int().min(1).max(SAVED_TURNS_MAX).default(SAVED_TURNS_MAX) }),
    result: z.object({ entries: z.array(SavedTurnSchema), total: z.number().int() }),
  },
  /**
   * Add files to the Library: the Files toolbar's Add, or files dropped on the page.
   *
   * Each chosen file is COPIED into the profile's own folder in the Realm home and listed as `added`,
   * belonging to no session. The copy keeps the file's name, made safe, and never replaces anything:
   * a different file of the same name is kept beside it as `name 2.ext`, and the same file again is
   * not copied twice. A symbolic link is never followed, among the chosen items or inside a folder.
   * A folder is only described unless `folders` is set (see `LibraryAddSchema`).
   */
  "library.add": {
    params: LibraryAddSchema,
    result: LibraryAddResultSchema,
  },
  /**
   * Take files the person added back out of the Library. Realm's copy goes and the file it was copied
   * from is never touched; a path that is not one of the profile's added files is left alone, and
   * nothing outside the profile's Library folder is ever deleted. The copies wait, hidden, until the
   * removal is undone (`library.restore`) or a few minutes have passed.
   */
  "library.remove": {
    params: LibraryRemoveSchema,
    result: LibraryRemoveResultSchema,
  },
  /** Undo a removal: the copies go back exactly as they were — bytes, names, and their places in the
   *  list — unless a file added since has taken a name, when that copy is kept beside it instead. */
  "library.restore": {
    params: LibraryRestoreSchema,
    result: LibraryRestoreResultSchema,
  },

  /**
   * Import from the agent CLIs' own stores (`packages/contracts/src/import.ts`).
   *
   * `scan` WRITES NOTHING — it opens the CLIs' files read-only, matches what it finds to spaces, and
   * answers. It takes no parameters on purpose: what to include is the user's decision in the
   * preview, not a filter baked into the call, and a scan that silently omitted rows could not be
   * argued with. Filtering flags (`fromRealm`, `scratch`, `imported`) ride on every candidate so the
   * client can default them off and still show what it hid.
   *
   * `apply` writes only for the keys it is handed. A key not produced by a scan
   * resolves to nothing and comes back `skipped` — this is not a "read any path on this machine"
   * call. Space targets are the CLIENT's, taken verbatim: the matcher does not get to overrule what
   * the user re-pointed. `profileId` with a null `spaceId` means "the catch-all space of that
   * profile", created here if it does not exist yet — the one write a scan deliberately would not do.
   */
  "import.scan":  { params: z.object({}), result: ImportScanSchema },
  "import.apply": {
    params: z.object({
      sessions: z.array(z.object({
        key: z.string(), spaceId: IdSchema.nullable().default(null), profileId: IdSchema.nullable().default(null),
        newSpace: ImportNewSpaceSchema.nullable().default(null),
      })).default([]),
      memories: z.array(z.object({ key: z.string(), spaceId: IdSchema.nullable().default(null), profileId: IdSchema.nullable().default(null) })).default([]),
      skills: z.array(SkillIdSchema).default([]),
    }),
    result: ImportResultSchema,
  },
  /** The imported sessions sitting in `spaceId` (the catch-all an import filled, under any name), each
   *  with where it ran and where it would go — the same grouping the import preview uses. Read-only. */
  "import.refile.scan": { params: z.object({ spaceId: IdSchema }), result: z.object({ sessions: z.array(ImportRefileCandidateSchema) }) },
  /** Move those the user filed: into a space, or a new one working in the project's folder. A session
   *  sent back to the space it is in stays. Its id, events and transcript are untouched; only its space and
   *  checkout change (`SessionService.moveToSpace`). */
  "import.refile.apply": {
    params: z.object({
      sessions: z.array(z.object({
        key: IdSchema, spaceId: IdSchema.nullable().default(null), profileId: IdSchema.nullable().default(null),
        newSpace: ImportNewSpaceSchema.nullable().default(null),
      })),
    }),
    result: ImportRefileResultSchema,
  },

  /** Starts discovery and import in the daemon. Returns the active job if one already exists. */
  "import.sessions.start": { params: z.object({ profileId: IdSchema.optional(), sources: z.array(ImportSourceSchema).optional() }), result: SessionImportProgressSchema },
  /** The latest job, including project counts, for a modal that has opened again or reconnected. */
  "import.sessions.status": { params: z.object({}), result: SessionImportStatusSchema.nullable() },
  /** Stops between transcripts and keeps committed sessions. The terminal phase arrives in progress. */
  "import.sessions.cancel": { params: z.object({ jobId: IdSchema }), result: z.object({ ok: z.boolean() }) },

  /** The space's items, ARCHIVED ONES INCLUDED — the sidebar's "Archived" section is drawn from this
   *  same list, and a listing that hid them would leave nothing to unarchive from. Every caller that
   *  wants only live rows filters on `archived` itself. */
  "items.list":   { params: z.object({ spaceId: IdSchema }), result: z.array(ItemSchema) },
  /** Every item across every space (the command palette's jump list); newest-updated first. Archived
   *  rows are excluded — this list's whole job is "what can I jump to", and an archived row answering
   *  it would defeat the archiving.
   *
   *  `search.query` deliberately does NOT filter them: full-text search is what you reach for when
   *  you are looking for something you put away, so archiving hides rows from the listings and from
   *  nothing else. */
  "items.listAll": { params: z.object({}), result: z.array(ItemSchema) },
  "items.create": { params: z.object({ spaceId: IdSchema, kind: ItemKindSchema, title: z.string(), refId: IdSchema }), result: ItemSchema },
  "items.update": { params: z.object({ id: IdSchema, title: z.string().optional(), pinned: z.boolean().optional(), archived: z.boolean().optional(), sortOrder: z.number().int().optional() }), result: ItemSchema },
  "items.delete": { params: z.object({ id: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** File a session's row under a sidebar section, or back in the plain list with `null`. */
  "items.setSection": { params: z.object({ id: IdSchema, section: SectionNameSchema.nullable() }), result: ItemSchema },
  /** Rename a section across a space: every row under `from` moves to `to`, or back to the plain list
   *  with `null` (Remove section). No session is deleted. `count` is how many rows moved. */
  "items.renameSection": { params: z.object({ spaceId: IdSchema, from: z.string().min(1), to: SectionNameSchema.nullable() }), result: z.object({ count: z.number().int() }) },

  /** `command`: run this one command line in the terminal instead of an interactive shell. The pty
   *  ends when the command does, and `terminals.list` reports how — the shape `realm run` drives an
   *  agent CLI through. Absent opens the ordinary shell a person types into. */
  "terminals.create": { params: z.object({ spaceId: IdSchema, cwd: z.string().optional(), cols: z.number().int().default(80), rows: z.number().int().default(24), command: z.string().optional() }), result: z.object({ terminalId: IdSchema, itemId: IdSchema }) },
  /** Every terminal this server has started or restored since it booted, running or not — what a
   *  script polls to learn which of its commands are still going and how the others ended. Exited
   *  terminals stay listed until closed, so a status read after the fact still has an answer. */
  "terminals.list": { params: z.object({ spaceId: IdSchema.optional() }), result: z.array(TerminalStatusSchema) },
  /**
   * What this client is missing, and what came before it.
   *
   * `history` and `live` are separate fields rather than one concatenated string so the pane can draw
   * the seam between "what the last shell left on screen" and "what this one has said" without having
   * to find it. `cursor` is `{runId, seq}` from the last `terminal.data` this client applied; one
   * whose `runId` differs is treated as absent, which is the single rule covering a restarted server,
   * a respawned pty, and a client that has never seen this terminal.
   */
  "terminals.read": { params: z.object({ terminalId: IdSchema, cursor: z.object({ runId: z.string(), seq: z.number().int() }).nullable(),
    /** Read what is there without starting a restored terminal's shell, as opening its pane would. */
    peek: z.boolean().optional() }),
    result: z.object({
      runId: z.string(), seq: z.number().int(), live: z.string(),
      /** Output was dropped between the cursor and `live`. The pane resets before replaying: a hole in
       *  the middle of an escape sequence is a state xterm cannot correct on its own. */
      truncated: z.boolean(), running: z.boolean(),
      history: z.object({ data: z.string(), cols: z.number().int(), rows: z.number().int() }).nullable(),
    }) },
  "terminals.write":  { params: z.object({ terminalId: IdSchema, data: z.string() }), result: z.object({ ok: z.literal(true) }) },
  /** Type a command into a terminal once its shell goes quiet. Never appends a newline: offered, not run. */
  "terminals.prefill": { params: z.object({ terminalId: IdSchema, command: z.string() }), result: z.object({ ok: z.literal(true) }) },
  "terminals.resize": { params: z.object({ terminalId: IdSchema, cols: z.number().int(), rows: z.number().int() }), result: z.object({ ok: z.literal(true) }) },
  "terminals.close":  { params: z.object({ terminalId: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** What every live terminal is running, keyed by terminal id — only the ones running something
   *  other than their shell. A client reads it once on connect and keeps it with `terminal.program`,
   *  because a tab that is not showing still says what its terminal is running, and that tab's
   *  terminal may have started its program before this client was listening. */
  "terminals.programs": { params: z.object({}), result: z.record(IdSchema, TerminalProgramSchema) },

  /** The browser trio is row + item only (Plan 11 W1): the native `WebContentsView` lives in Electron
   *  main and is driven over IPC, never through the server. These methods carry only what must survive
   *  a restart. `url` defaults to "" — a fresh pane opens on its empty state, not a page. An
   *  `incognito` pane keeps nothing of its page here: the url goes back to the caller and no further. */
  "browsers.create": { params: z.object({ spaceId: IdSchema, url: z.string().default(""), incognito: z.boolean().default(false) }), result: z.object({ browserId: IdSchema, itemId: IdSchema, url: z.string() }) },

  /* Machines (Plan 25 W3) — a screen somewhere else, shown and driven in a pane.

     `create` takes a plaintext password and returns `passwordStored`, which is the honest shape for
     the one case that can silently do less than asked: with no encryption key from the desktop app
     the server refuses to store the password at all, and the form has to say so rather than let
     someone believe it was saved. Nothing ever reads a password back out — there is no method here
     that returns one, and `Machine` has no field for one.

     `endpoint` hands back the loopback WebSocket the renderer's RFB client connects to, with its
     one-time token already in the path. It is a METHOD as well as an event payload because a pane
     that mounts onto an already-running machine has missed the event that carried it. */
  "machines.create": {
    params: z.object({
      spaceId: IdSchema,
      name: z.string().min(1).max(120),
      source: MachineSourceSchema.default("vnc"),
      endpoint: VncEndpointSchema.nullable().default(null),
      password: z.string().max(512).nullable().default(null),
      /** Only for `qemu`: what hardware the guest gets and which image it boots. */
      guest: GuestSpecSchema.nullable().default(null),
    }),
    result: z.object({ machineId: IdSchema, itemId: IdSchema, passwordStored: z.boolean() }),
  },
  /**
   * What this Mac can actually offer.
   *
   * The connect flow leaves the local-VM route out ENTIRELY when `qemu.unavailable` is set, rather
   * than offering it disabled — design.md: "Where the owner has said nothing, show nothing, not a
   * disabled control, which invites a user to work out how to enable something nobody has claimed."
   */
  "machines.capabilities": {
    params: z.object({}),
    result: z.object({
      qemu: z.object({
        available: z.boolean(),
        /** Why not, in a sentence. Null when it is. */
        unavailable: z.string().nullable(),
        version: z.string().nullable(),
        /** Hardware acceleration for a guest of this Mac's own architecture. */
        hvf: z.boolean(),
        arches: z.array(z.enum(["aarch64", "x86_64"])),
      }),
      catalog: z.array(z.object({
        id: z.string(), name: z.string(), summary: z.string(),
        arch: z.enum(["aarch64", "x86_64"]), bytes: z.number(), kind: z.enum(["disk", "iso"]),
        memoryMb: z.number(), cpus: z.number(), diskGb: z.number(),
        /** False where this release publishes no checksum for it — see `catalog-data.ts`. Such an
         *  entry is offered as an import rather than a download, because a hash nobody verified
         *  would look like a guarantee. */
        verified: z.boolean(),
      })),
      /** Why Windows and macOS are absent, rather than entries that fail. */
      absent: z.string(),
    }),
  },
  "machines.images.list": { params: z.object({}), result: z.object({ images: z.array(z.object({ sha256: z.string(), kind: z.enum(["qcow2", "iso"]), bytes: z.number(), name: z.string() })) }) },
  /** Start fetching a catalog entry's image for a machine. Answers as soon as the download STARTS —
   *  a call that waited for two gigabytes would hold a socket for minutes, and the pane follows the
   *  `machineImage.progress` events instead. */
  "machines.images.download": { params: z.object({ machineId: IdSchema, catalogId: z.string().min(1).max(64) }), result: z.object({ ok: z.literal(true) }) },
  "machines.images.cancel": { params: z.object({ machineId: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** One frame of a `mac` machine's app, for the pane's poll (Plan 25 W7). Base64 rather than a
   *  URL because it is one image with no second request worth making, and because there is no
   *  origin to serve it from that would not be a second listener. */
  "machines.capture": { params: z.object({ machineId: IdSchema }), result: z.object({ data: z.string().nullable(), mimeType: z.string(), width: z.number(), height: z.number() }) },
  /** Apps on this Mac that a `mac` machine could show. `computerListApps`'s own list, which already
   *  excludes Realm, System Settings, password prompts and terminals — an empty answer means
   *  computer use is not granted, and the route is left out rather than shown empty. */
  "machines.apps": { params: z.object({}), result: z.object({ apps: z.array(z.object({ bundleId: z.string(), name: z.string() })) }) },
  "machines.images.remove": { params: z.object({ sha256: z.string().length(64), kind: z.enum(["qcow2", "iso"]) }), result: z.object({ ok: z.literal(true) }) },
  "machines.list": { params: z.object({ spaceId: IdSchema }), result: z.object({ machines: z.array(MachineSchema), states: z.array(MachineStateSchema) }) },
  "machines.get": { params: z.object({ machineId: IdSchema }), result: z.object({ machine: MachineSchema, state: MachineStateSchema }) },
  "machines.update": {
    params: z.object({
      machineId: IdSchema,
      name: z.string().min(1).max(120).optional(),
      /** The connect flow is the pane's own body, so a machine is created EMPTY and configured here
       *  — which means deciding what kind of machine it is. Absent leaves it alone. */
      source: MachineSourceSchema.optional(),
      guest: GuestSpecSchema.optional(),
      endpoint: VncEndpointSchema.optional(),
      /** Absent leaves the stored password alone; null or "" clears it; a string replaces it. The
       *  three-way distinction is what stops a rename quietly dropping somebody's password. */
      password: z.string().max(512).nullable().optional(),
      /** Headers for the outbound WebSocket upgrade, on the same three-way terms as `password`.
       *  A sandbox behind an authenticating ingress needs one — Namespace's `x-nsc-ingress-auth` is
       *  the documented case — and a browser cannot set a header on a WebSocket at all, which is why
       *  this can exist here and could not exist in the renderer. Sealed like the password. */
      headers: z.record(z.string().max(128), z.string().max(2048)).nullable().optional(),
    }),
    result: z.object({ machine: MachineSchema, passwordStored: z.boolean() }),
  },
  "machines.start": { params: z.object({ machineId: IdSchema }), result: z.object({ state: MachineStateSchema }) },
  "machines.stop": { params: z.object({ machineId: IdSchema }), result: z.object({ state: MachineStateSchema }) },
  "machines.endpoint": { params: z.object({ machineId: IdSchema }), result: z.object({ state: MachineStateSchema }) },
  /** Delete the machine itself — row, item and connection. Closing a PANE is a layout operation and
   *  does not come through here; see `MachineService.closeFromLayout`. */
  "machines.close": { params: z.object({ machineId: IdSchema }), result: z.object({ ok: z.literal(true) }) },

  /* Simulators: an Apple Simulator on this Mac, streamed into a pane.
     `machines.*` in shape, with the differences the thing itself has. There is no `update` and no
     address: the only thing a caller can change is WHICH device, and `start` takes it — a pane that
     had to `update` and then `start` could leave a row pointed at a device nobody asked to watch.
     `devices` is a question about the Mac rather than about any row, which is why it takes no id. */
  "simulators.create": {
    params: z.object({ spaceId: IdSchema, name: z.string().min(1).max(120), udid: z.string().max(128).nullable().default(null) }),
    result: z.object({ simulatorId: IdSchema, itemId: IdSchema }),
  },
  "simulators.devices": { params: z.object({}), result: z.object({ devices: z.array(SimulatorDeviceSchema), available: z.boolean() }) },
  "simulators.list": { params: z.object({ spaceId: IdSchema }), result: z.object({ simulators: z.array(SimulatorSchema), states: z.array(SimulatorStateSchema) }) },
  "simulators.get": { params: z.object({ simulatorId: IdSchema }), result: z.object({ simulator: SimulatorSchema, state: SimulatorStateSchema }) },
  /** Boots the device if it is not booted, serves it if nobody is serving it, and adopts the stream
   *  if somebody already is. `udid` points the row at a device and starts it in one call. */
  "simulators.start": { params: z.object({ simulatorId: IdSchema, udid: z.string().max(128).nullable().default(null),
    /* Sent with the udid because the two are one fact. Optional so an older client, or a
       restart of a row that already knows what it is, keeps working — the service falls back
       to the row's stored platform. */
    platform: SimulatorPlatformSchema.optional(),
    /* A real phone rather than a simulator — the third half of that one fact, sent with it for the
       same reason and optional on the same terms. */
    physical: z.boolean().optional() }), result: z.object({ state: SimulatorStateSchema }) },
  /** Kills the STREAM. The device stays booted: it is usually somebody's Xcode session. */
  "simulators.stop": { params: z.object({ simulatorId: IdSchema }), result: z.object({ state: SimulatorStateSchema }) },
  "simulators.close": { params: z.object({ simulatorId: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** The pane is showing this device right now — sent while it is on screen, about once a minute. What
   *  keeps a simulator Realm booted from being shut down as idle (`SIMULATOR_IDLE_SHUTDOWN_KEY`). */
  "simulators.seen": { params: z.object({ simulatorId: IdSchema }), result: z.object({ ok: z.literal(true) }) },

  /* Viewers: a hidden app on this Mac shown as a picture (`viewer.ts`). In memory only: a viewer is
     a live connection to a running process, and nothing about it survives that process. */
  "viewers.open": { params: ViewerOpenSchema, result: z.object({ viewer: ViewerSchema }) },
  "viewers.list": { params: z.object({}), result: z.object({ viewers: z.array(ViewerSchema) }) },
  "viewers.close": { params: z.object({ viewerId: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** The screencast scaled to a pane's new size; the pane sends it whenever it resizes. */
  "viewers.resize": { params: ViewerResizeSchema, result: z.object({ ok: z.literal(true) }) },
  /** The quiet apps Realm launched and that are still running, for a pane to choose from. */
  "viewers.apps": { params: z.object({}), result: z.object({ apps: z.array(HiddenAppInfoSchema) }) },
  /** Runs an Electron app quietly (no window, no Dock icon, no focus), for a viewer to show. */
  "viewers.launch": { params: HiddenAppLaunchSchema, result: z.object({ app: HiddenAppInfoSchema }) },
  /** The device's own settings, read fresh: appearance, text size, the accessibility switches. */
  "simulators.ui": { params: z.object({ simulatorId: IdSchema }), result: z.object({ ui: SimulatorUiStateSchema }) },
  /** Set one, and answer with what the device reports afterwards — never with the value that was
   *  asked for (see `SimulatorService.setUi`). `detail` carries the CLI's own refusal. */
  "simulators.setUi": {
    params: z.object({ simulatorId: IdSchema, option: z.string().min(1).max(64), value: z.string().min(1).max(64) }),
    result: z.object({ ok: z.boolean(), ui: SimulatorUiStateSchema, detail: z.string() }),
  },
  /** What is on screen, by name: the foreground app's accessibility tree, frames in POINTS. */
  "simulators.ax": { params: z.object({ simulatorId: IdSchema }), result: z.object({ tree: SimulatorAxTreeSchema }) },
  /** Everything installed on the device — the user's own app among Apple's. */
  "simulators.apps": { params: z.object({ simulatorId: IdSchema }), result: z.object({ apps: z.array(SimulatorAppSchema) }) },
  /** A full-resolution PNG in the space's `simulator/` folder. The path is relative to the space, so
   *  the caller can hand it straight to `documents.openPath`. */
  "simulators.screenshot": { params: z.object({ simulatorId: IdSchema }), result: z.object({ path: z.string(), absolute: z.string() }) },
  /** The screen as it is now: a PNG at the device's own size, base64, kept nowhere — the frame a phone
   *  watching the pane is sent a smaller copy of (`session.screen`). `machines.capture`'s sibling. */
  "simulators.capture": { params: z.object({ simulatorId: IdSchema }), result: z.object({ data: z.string(), mimeType: z.string(), width: z.number(), height: z.number() }) },
  /** This Mac's cameras, for the `webcam` feed. */
  "simulators.webcams": { params: z.object({}), result: z.object({ webcams: z.array(z.string()) }) },
  /** What the device has lately been told to do, by anyone. */
  "simulators.events": {
    params: z.object({ simulatorId: IdSchema, limit: z.number().int().min(1).max(200).default(40) }),
    result: z.object({ events: z.array(SimulatorEventSchema) }),
  },
  /**
   * Everything else a device can be told to do that is one command and one answer.
   *
   * One method rather than nine, because on both sides each is a line: a menu item here, a `simctl`
   * or `serve-sim` invocation there. `text` comes back only for the pasteboard read.
   */
  "simulators.act": {
    params: z.object({ simulatorId: IdSchema, act: SimulatorActSchema }),
    result: z.object({ ok: z.boolean(), detail: z.string(), text: z.string().optional() }),
  },
  /** A memory warning, or a CoreAnimation debug overlay. */
  "simulators.poke": {
    params: z.object({
      simulatorId: IdSchema,
      poke: z.union([
        z.object({ kind: z.literal("memory-warning") }),
        z.object({ kind: z.literal("ca-debug"), option: z.enum(SIMULATOR_CA_DEBUG), on: z.boolean() }),
      ]),
    }),
    result: z.object({ ok: z.boolean(), detail: z.string() }),
  },

  /* Goal mode: an objective a session keeps working on across turns.
     `start` both creates the goal and sends its first turn — an objective that sat there until
     someone pressed send would be a note, not a goal. `resume` is the same shape for a stopped one.
     `set` is the one verb the AGENT also reaches, through the `goal` tool provider: pause, blocked
     and complete are the same state change whoever decides it. */
  "goals.get": { params: z.object({ sessionId: IdSchema }), result: z.object({ goal: GoalSchema.nullable() }) },
  /** Every session's goal, for a list of sessions that says which are pursuing one. */
  "goals.list": { params: z.object({}), result: z.object({ goals: z.array(GoalSchema) }) },
  "goals.start": {
    params: z.object({
      sessionId: IdSchema,
      objective: z.string().min(1).max(8_000),
      /** Omitted means no ceiling, which is the default: a budget is a thing you ask for. */
      tokenBudget: z.number().int().positive().nullable().default(null),
    }),
    result: z.object({ goal: GoalSchema }),
  },
  "goals.set": { params: z.object({ sessionId: IdSchema, status: GoalStatusSchema, note: z.string().max(2_000).nullable().default(null) }), result: z.object({ goal: GoalSchema }) },
  "goals.resume": { params: z.object({ sessionId: IdSchema }), result: z.object({ goal: GoalSchema }) },
  "goals.clear": { params: z.object({ sessionId: IdSchema }), result: z.object({ ok: z.literal(true) }) },

  /* Friend packs. `unlock` takes a word and tries it against every sealed pack; the answer is the one
     it opened or null, and deliberately nothing else — no near-miss, no count of how many exist. */
  "eggs.list": { params: z.object({}), result: z.object({ packs: z.array(UnlockedEggPackSchema) }) },
  "eggs.unlock": { params: z.object({ passphrase: z.string().min(1).max(200) }), result: z.object({ pack: UnlockedEggPackSchema.nullable() }) },
  "eggs.forget": { params: z.object({ id: z.string().min(1).max(64) }), result: z.object({ ok: z.literal(true) }) },
  "browsers.get":    { params: z.object({ browserId: IdSchema }), result: BrowserSchema },
  /**
   * Whose browser this is: the profile of the space the pane is in, and that profile's partition
   * (`Profile.browserPartition`). Electron main asks before it gives a pane a view, so a pane's
   * cookie jar is decided by the server's space→profile join rather than by anything a window
   * remembers — a space moved to another profile takes its panes to that profile's jar. The space is
   * where its view is made: in that space's own window, when it has one. `partition` is always the
   * profile's persistent one; for an `incognito` pane main makes the in-memory jar it uses instead.
   */
  "browsers.profile": { params: z.object({ browserId: IdSchema }), result: z.object({ profileId: IdSchema, partition: z.string(), spaceId: IdSchema, incognito: z.boolean() }) },
  /** Last committed navigation state, written back by the renderer (debounced). A `title` also renames
   *  the browser's item — the pane header and sidebar track the page, as in any browser's tab strip —
   *  and a `favicon` becomes the item's mark. Any string is accepted and one that is not
   *  `isFaviconDataUrl` is kept as '', so a bad icon can never cost the url and title beside it.
   *  `failed` says the address did not load: the row keeps it, because the tab still shows it and
   *  Reload retries it, but it is no visit — a blank tab's Recently visited listed every address that
   *  had refused to connect. Optional, and absent means it loaded, which is what every caller before
   *  it meant. */
  "browsers.update": { params: z.object({ browserId: IdSchema, url: z.string().optional(), title: z.string().optional(), favicon: z.string().optional(),
    failed: z.boolean().optional() }), result: z.object({ ok: z.literal(true) }) },
  "browsers.designAsk": {
    /** `others` are the rest of the elements one ask covers (several selected, or Apply's change list), after `element`.
     *  `frame` is the design frame to match (Match this frame), or, with no element, to build (Build it). */
    params: z.object({ browserId: IdSchema, sessionId: IdSchema, element: DesignElementSchema.optional(), others: z.array(DesignElementSchema).max(MAX_ELEMENT_CHIPS - 1).optional(),
      prompt: DesignPromptSchema, drivenBy: DrivenBySchema.optional(), frame: DesignFrameRefSchema.optional() })
      .refine((p) => p.element !== undefined || p.frame !== undefined, { message: "a design ask needs an element or a frame" })
      .refine((p) => p.element !== undefined || p.others === undefined, { message: "others come after an element" }),
    result: z.object({ ok: z.literal(true) }),
  },
  /** A Figma frame read through the space's Figma desktop server (`get_screenshot`, `get_design_context`):
   *  by its link, or the selection in the Figma app. A failure is a sentence the Design tab shows as it is. */
  "browsers.designFrame": {
    params: z.union([z.object({ spaceId: IdSchema, link: z.string().min(1).max(2048) }), z.object({ spaceId: IdSchema, selection: z.literal(true) })]),
    result: DesignFrameSchema,
  },
  "browsers.designVersions": { params: z.object({ sessionId: IdSchema }), result: z.array(DesignVersionSchema) },
  "browsers.designRestore": {
    params: z.object({ sessionId: IdSchema, direction: DesignDirectionSchema }),
    result: z.object({ restored: z.boolean() }),
  },
  "browsers.designRuns": { params: z.object({}), result: z.array(DesignRunSchema) },
  "browsers.close":  { params: z.object({ browserId: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** Delete every incognito pane, row and item. Main calls it once per app launch, before a window
   *  restores its layout: an incognito tab never comes back. Never the server at its own boot, which
   *  would close the live incognito tabs of an app the server restarted under. */
  "browsers.sweepIncognito": { params: z.object({}), result: z.object({ removed: z.number().int() }) },
  /**
   * Where a download from this space's panes lands (Plan 23): `<project root>/downloads`, or
   * `<space folder>/downloads` when the space has no project. Null only for a space that does not exist.
   *
   * The renderer needs this for the pane's blocked-download bar — the user's own downloads go to the
   * same directory the agent's do, resolved by the same server-side rule (`spaceDownloadDir`) rather
   * than by the renderer joining paths of its own.
   */
  "browsers.downloadDir": { params: z.object({ spaceId: IdSchema }), result: z.object({ dir: z.string().nullable() }) },
  /**
   * Where a pane's Take a screenshot lands (Plan 26 W7b): `<space folder>/screenshots`, or null for a
   * space that does not exist. The SPACE's folder rather than a project's, because a screenshot is the
   * user's picture of a page, not a file a checkout needs — the simulator's screenshots live in the
   * same folder for the same reason. Resolved here for `downloadDir`'s reason: one rule, in one place.
   */
  "browsers.screenshotDir": { params: z.object({ spaceId: IdSchema }), result: z.object({ dir: z.string().nullable() }) },
  /**
   * The address field's suggestions (Plan 26 W7c): pages this space's PROFILE has visited whose address
   * or title contains `query`, most visited first and then most recent. Nothing for an empty query —
   * the list is for text someone is typing, not a history browser.
   */
  "browsers.suggest": {
    params: z.object({ spaceId: IdSchema, query: z.string().max(2_048), limit: z.number().int().min(1).max(20).default(6) }),
    result: z.object({ pages: z.array(BrowserHistoryPageSchema) }),
  },
  /**
   * A blank tab's Recently visited (Plan 26 W6): the pages this space's PROFILE went to last, most
   * recent first. A handful by default — the new-tab page lists them under its tools, and the rest of
   * the history is the address field's to search.
   */
  "browsers.recent": {
    params: z.object({ spaceId: IdSchema, limit: z.number().int().min(1).max(20).default(5) }),
    result: z.object({ pages: z.array(BrowserHistoryPageSchema) }),
  },
  /** Forget the pages ONE profile's panes visited — Clear browsing data's other half, after main has
   *  cleared that profile's partition. Each profile has its own cookie jar now, so a clear in one
   *  takes nothing from another. */
  "browsers.clearHistory": { params: z.object({ profileId: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** The browser panes whose page is loaded in one of Realm's windows now — what a phone may watch.
   *  Empty with no window open. */
  "browsers.views": { params: z.object({}), result: z.object({ browserIds: z.array(IdSchema) }) },
  /**
   * A browser pane's page as it is now, for a phone (mobile.v1 `session.browserFrame`): a JPEG at most
   * `maxSide` on its longer side, never enlarged, with every password field on it covered before the
   * picture leaves main. `data` is null when the pane's page is not loaded — it is never loaded for
   * this — and `withheld` says why there is no picture when the page holds a secret field Realm could
   * not cover (one inside a frame of the page).
   */
  "browsers.capture": {
    params: z.object({ browserId: IdSchema, maxSide: z.number().int().min(1).max(4096), quality: z.number().int().min(1).max(100) }),
    result: z.object({ data: z.string().nullable(), width: z.number().int(), height: z.number().int(), withheld: z.string().optional() }),
  },

  /**
   * The document workspace (Plan 17 W1). Unlike the browser trio, the SERVER owns the content here —
   * documents are files on disk, and the server is the only process that reads, writes and watches
   * them. That is deliberate: it is what lets an agent edit a document with its ordinary Write/Edit
   * tools and have the change appear in the open pane, with no agent-facing document API at all.
   *
   * Every `path` on this surface is RELATIVE to the workspace's environment root and is re-validated
   * server-side on arrival (`resolveInRoot`); a client cannot reach outside the checkout by sending
   * an absolute path or a `..` segment.
   */
  /** `environmentId` is optional: omitted, the workspace roots at the space's PRIMARY checkout, created
   *  on demand. That is what lets "Documents" be openable from the sidebar of a space that has never
   *  run a session — the session-scoped gesture passes the session's environment explicitly. */
  "documents.create": { params: z.object({ spaceId: IdSchema, environmentId: IdSchema.optional() }), result: z.object({ documentsId: IdSchema, itemId: IdSchema }) },
  "documents.get":    { params: z.object({ documentsId: IdSchema }), result: DocumentWorkspaceSchema },
  /** The tab strip, persisted on every change. `activePath` outside `openPaths` is corrected, not
   *  rejected — a client racing its own close should not be able to strand the pane on a dead tab.
   *  `pinnedPaths` absent keeps the pins there are; either way a pin outside `openPaths` is dropped. */
  "documents.setTabs": { params: z.object({ documentsId: IdSchema, openPaths: z.array(z.string()), activePath: z.string().nullable(),
    pinnedPaths: z.array(z.string()).optional() }), result: DocumentWorkspaceSchema },
  "documents.close":  { params: z.object({ documentsId: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** One directory level for the pane's file picker. `dir` is "" for the environment root. */
  "documents.list":   { params: z.object({ documentsId: IdSchema, dir: z.string().default("") }), result: z.object({ entries: z.array(DocumentEntrySchema) }) },
  /** A space's folder, for a caller that reads it without opening a pane on it: the phone. */
  "documents.spaceRoot": { params: z.object({ spaceId: IdSchema }), result: z.object({ root: z.string() }) },
  /** `documents.list` over a space's folder, by the same rules, with no pane opened. */
  "documents.listInSpace": { params: z.object({ spaceId: IdSchema, dir: z.string().default("") }), result: z.object({ entries: z.array(DocumentEntrySchema) }) },
  /** `hash` is the content hash the client must send back with its next write — see `documents.write`. */
  "documents.read":   { params: z.object({ documentsId: IdSchema, path: z.string() }), result: z.object({ text: z.string(), hash: z.string() }) },
  /**
   * Save. `baseHash` is the hash the client last read or wrote, and the server refuses the write when
   * the file on disk no longer matches it — the lost-update guard. `null` means "this file should not
   * exist yet" (first save of a new document), which fails the same way if something created it first.
   *
   * A refusal is `CONFLICT` carrying the current text, so the pane can offer keep-mine / take-theirs /
   * diff without a second round trip. This is the check that stops an agent's edit and a user's
   * unsaved paragraph from silently destroying one another.
   */
  "documents.write":  {
    params: z.object({ documentsId: IdSchema, path: z.string(), text: z.string(), baseHash: z.string().nullable() }),
    // A conflict is a RESULT, not an error: it carries the current text so the pane can render
    // keep-mine / take-theirs / diff without a second round trip, and errors have nowhere to put a
    // payload. `ok: false` is the only shape a caller has to branch on.
    result: z.discriminatedUnion("ok", [
      z.object({ ok: z.literal(true), hash: z.string() }),
      z.object({ ok: z.literal(false), currentText: z.string(), currentHash: z.string() }),
    ]),
  },
  /**
   * A file under a space's folder, named by its absolute path, for the media viewer's Markdown editor:
   * the viewer edits a file in place with no documents pane open on it. `BAD_PATH` when the file is
   * outside the folder, which is the viewer's cue to stay read-only.
   */
  "documents.readInSpace": { params: z.object({ spaceId: IdSchema, path: z.string() }), result: z.object({ text: z.string(), hash: z.string() }) },
  /** `documents.write` for the same file: the same lost-update guard, the same refusal outside the folder. */
  "documents.writeInSpace": {
    params: z.object({ spaceId: IdSchema, path: z.string(), text: z.string(), baseHash: z.string().nullable() }),
    result: z.discriminatedUnion("ok", [
      z.object({ ok: z.literal(true), hash: z.string() }),
      z.object({ ok: z.literal(false), currentText: z.string(), currentHash: z.string() }),
    ]),
  },
  /** Create a new document from its kind's template and open it. Fails if the path already exists. */
  "documents.createFile": { params: z.object({ documentsId: IdSchema, path: z.string(), kind: DocumentKindSchema, title: z.string() }), result: z.object({ path: z.string(), hash: z.string() }) },
  /** Make an empty folder in the space's documents folder. Fails if the path already exists. */
  "documents.createFolder": { params: z.object({ documentsId: IdSchema, path: z.string() }), result: z.object({ path: z.string() }) },
  /**
   * Rename a document on disk, carrying its tab with it.
   *
   * This is what lets a document be CREATED before it is named: a new file lands as "Untitled
   * document" and the title is edited afterwards, in place, the way every document app works — rather
   * than the pane demanding a name up front for a file the user has not seen yet.
   *
   * Server-side rather than a write-then-delete in the renderer, for the same reason `write` is: the
   * server owns the watches, and a rename observed as "one file vanished, another appeared" would
   * close the open tab before the new one existed. Refuses to overwrite an existing file.
   */
  "documents.renameFile": { params: z.object({ documentsId: IdSchema, from: z.string(), to: z.string() }), result: z.object({ path: z.string() }) },
  /** Release this workspace's filesystem watches without touching its persisted tabs — what a pane
   *  calls when it unmounts. Closing a pane is layout-only (Plan 4), so the tab strip must survive it;
   *  the watches must not, or every pane ever opened keeps a watcher alive for the whole session. */
  "documents.detach": { params: z.object({ documentsId: IdSchema }), result: z.object({ ok: z.literal(true) }) },

  // ---- Plan 22 (school workflows): previews, guide progress, lectures, the Plynn handoff ----------
  /** Where the document preview server listens. The renderer builds `http://127.0.0.1:<port>/p/<token>/
   *  <documentsId>/<path>` frame URLs from this; the token is minted per server boot and scoped by
   *  path so a guide's relative assets (`img src="fig.png"`) resolve under the same prefix. */
  "documents.previewInfo": { params: z.object({}), result: z.object({ port: z.number().int(), token: z.string() }) },
  /** The media viewer's frame URL for a page of HTML by its absolute path — a study guide in the Library
   *  — or null when it may not frame it (not recorded by a session or the Library, or not on disk). */
  "documents.viewUrl": { params: z.object({ path: z.string() }), result: z.object({ url: z.string().nullable() }) },
  /**
   * Surface ONE file in the documents pane: ensure the workspace over `environmentId` (the primary
   * checkout when omitted), add `path` to its tab strip as the active tab, and broadcast
   * `documents.openRequested` so a mounted pane opens the tab and the store brings the item on screen.
   * The agent-facing `docs_open` tool and the store's own "open this lecture" both come through here.
   * `path` comes back as the tab now names it — relative to the workspace root, whatever shape the
   * caller sent, or absolute for a file outside it (shown read-only) — so a caller that wants a LINE
   * of it shown can say which tab the line belongs to. `path` is read as it was named: `~/…`, a
   * `file://` URL, `out.md:12` (the line comes back as `line`), or relative to `base` when given.
   */
  "documents.openPath": { params: z.object({ spaceId: IdSchema, environmentId: IdSchema.optional(), path: z.string(), base: z.string().optional() }), result: z.object({ documentsId: IdSchema, itemId: IdSchema, environmentId: IdSchema, path: z.string(), line: z.number().int().nullable().optional() }) },
  /** A guide's quiz history from its sidecar; empty when there is none. */
  "documents.progressRead": { params: z.object({ documentsId: IdSchema, path: z.string() }), result: GuideProgressSchema },
  /** Fold one quiz attempt into the sidecar and return the updated history. */
  "documents.progressRecord": { params: z.object({ documentsId: IdSchema, path: z.string(), topic: z.string().min(1).max(200), correct: z.number().int().nonnegative(), total: z.number().int().positive() }), result: GuideProgressSchema },
  /** Keep what a guide holds in its `localStorage` in its sidecar, so it outlives the app; an empty
   *  record removes it. */
  "documents.progressStorage": { params: z.object({ documentsId: IdSchema, path: z.string(), storage: GuideStorageSchema }), result: z.object({ ok: z.literal(true) }) },
  /** Create today's lecture file from the template (a numbered suffix if it exists), open it in the
   *  documents pane, and answer with everything the store needs to arrange the panes. */
  "lectures.start": { params: z.object({ spaceId: IdSchema, title: z.string().default("") }), result: StartLectureResultSchema },
  "lectures.list": { params: z.object({ spaceId: IdSchema }), result: z.object({ lectures: z.array(LectureSchema) }) },
  /** A meeting ended: write its notes as one Markdown file under the space's `meetings/` folder. The
   *  file goes to disk with the person's notes and the transcript before the model is asked for
   *  anything, so no failure of the summary costs the transcript. Answers once the file is final;
   *  `meetings.notesProgress` says where it has got to meanwhile. The transcript, the notes and the
   *  custom info go to the Quick chat model for the summary. Realm keeps them nowhere but the file;
   *  Claude and Codex are asked to keep no session file of the turn, and any other agent keeps what
   *  its own app always keeps. */
  "meetings.saveNotes": { params: SaveMeetingNotesParamsSchema, result: SaveMeetingNotesResultSchema },
  /** Stop the summary `meetings.saveNotes` is waiting on. The file keeps its notes and transcript and
   *  says the summary was cancelled. `cancelled` is false when no summary was being written. */
  "meetings.cancelSummary": { params: z.object({ meetingId: z.string() }), result: z.object({ cancelled: z.boolean() }) },
  /** The Markdown files in a space's `meetings/` folder, the newest meeting first, and the folder
   *  their paths are relative to. */
  "meetings.list": { params: z.object({ spaceId: IdSchema }), result: MeetingNotesListSchema },
  /** Plynn's meetings folder, newest first. `available` is false when the folder does not exist —
   *  Plynn not installed, or no meeting recorded yet — which the sheet says instead of showing an
   *  empty list that looks like a bug. A pure read. */
  "plynn.list": { params: z.object({}), result: z.object({ available: z.boolean(), folder: z.string(), meetings: z.array(PlynnMeetingSchema) }) },
  /** Copy the named recordings under `lectures/` in the space's primary checkout, with a front-matter
   *  header naming the source, and open the first in the documents pane. Plynn's files are untouched. */
  "plynn.import": { params: z.object({ spaceId: IdSchema, files: z.array(z.string()).min(1).max(100) }), result: PlynnImportResultSchema },

  /**
   * The browser agent host's side of the main↔server bridge (Plan 11 W3). Electron main — the process
   * that owns the `WebContentsView`s and their `webContents.debugger` — connects to this same RPC
   * socket as a client and `register`s itself as the ONE executor for browser CDP operations. The
   * server then sends it `browserHost.op` events (targeted at that client only, never broadcast) and
   * main answers each with a `browserHost.result` call. Loopback-only like the whole RPC surface; a
   * renderer could call `register` too, but it would only be volunteering to execute CDP work it has
   * no views for — there is no privilege to gain, every op still runs under main's own guards.
   */
  /** `hasWindow` is re-sent whenever main's window opens or closes, as an ordinary re-register. It is
   *  what lets a refused browser op say something true: "Realm's window is closed — open it from the
   *  menu bar" and "Realm is not running" are different problems with different fixes. */
  /** `ignore` names the broadcast events this socket never reads, so the server does not send them
   *  to it: main reads none of `session.event`, which while agents stream is nearly every frame. A
   *  register without it keeps the list the socket gave before. */
  "browserHost.register": { params: z.object({ hasWindow: z.boolean().optional(), ignore: z.array(z.string()).optional() }), result: z.object({ ok: z.literal(true) }) },
  "browserHost.result": { params: z.object({ callId: z.string(), ok: z.boolean(), result: z.unknown().optional(), error: z.string().optional() }), result: z.object({ ok: z.literal(true) }) },

/**
   * Themes imported from VS Code colour files, and the folder they live in.
   *
   * Files rather than rows, in `~/Realm/themes`, for the reason `~/Realm/skills` is a folder: a
   * theme is something you might hand-edit, copy to another Mac, or delete in Finder.
   */
  "themes.list": { params: z.object({}), result: z.object({ root: z.string(), themes: z.array(StoredThemeSchema) }) },
  /** Translate a VS Code colour theme at `path` and keep it. Re-importing the same file name
   *  replaces it, which is what makes "fix it and import again" work. */
  "themes.import": { params: z.object({ path: z.string().min(1) }), result: StoredThemeSchema },
  /** The colour themes the editors on this Mac have installed and Realm has not imported yet, read
   *  from their extension folders and never written to. */
  "themes.installed": { params: z.object({}), result: z.object({ themes: z.array(EditorThemeSchema) }) },
  /** Forget one. A face still naming it falls back to `realm`, which is `paletteFor`'s own rule. */
  "themes.remove": { params: z.object({ id: z.string().min(1) }), result: z.object({ ok: z.literal(true) }) },
/**
   * Font families fetched from Google Fonts, and the folder they live in.
   *
   * Downloaded once and served from `~/Realm/fonts` rather than linked from Google at runtime: Realm
   * runs on your Mac, and an app that re-fetches its own typeface every launch does not — it would
   * also mean no text the first time you opened it on a plane.
   *
   * Fonts already installed on the Mac are NOT here. Those need no fetching and no storage; the
   * renderer reads them with `queryLocalFonts()` and CSS names them directly.
   */
  "fonts.installed": { params: z.object({}), result: z.object({ root: z.string(), fonts: z.array(InstalledFontSchema) }) },
  /** The Google Fonts catalog, from a day-old disk cache when there is one. A stale list beats an
   *  empty one, so a failed fetch falls back to the cache however old it is. */
  "fonts.catalog": { params: z.object({}), result: z.object({ fonts: z.array(CatalogFontSchema) }) },
  "fonts.install": { params: z.object({ family: z.string().min(1) }), result: InstalledFontSchema },
  "fonts.remove": { params: z.object({ family: z.string().min(1) }), result: z.object({ ok: z.literal(true) }) },
  /** One family's files as base64, for the renderer to build `@font-face` rules from. Base64 over
   *  this socket rather than a second HTTP route: a latin woff2 is tens of kilobytes, they are read
   *  once at boot, and another way to serve bytes out of the Realm home is another set of path
   *  checks to get right. */
  "fonts.faces": {
    params: z.object({ family: z.string().min(1) }),
    result: z.object({ faces: z.array(z.object({ weight: z.number().int(), base64: z.string() })) }),
  },
  /**
   * Start signing an agent CLI in: open a terminal in this space and run that CLI's own login
   * command. Answers as soon as the shell is running with the command typed, NOT when the sign-in
   * finishes — the terminal pane is on screen by then and the rest happens in front of the user,
   * so a call that waited for the CLI to print would leave the button busy while the work it
   * started was already visible. What follows (reading the URL, opening the consent pane) arrives
   * as panes, through the item broadcasts every other pane uses.
   *
   * `sessionId` names the session whose card asked. Both panes are then announced as its own
   * (`terminal.agentOpened`, then `browser.agentOpened`) and open in its side pane; without one they
   * arrive only as items, which a sidebar of sessions does not show.
   *
   * Refuses for an agent with no login command — Gemini's route is an API key, which is a sentence
   * rather than a line to run.
   */
  "signin.start": {
    params: z.object({ spaceId: IdSchema, kind: AgentKindSchema, sessionId: IdSchema.optional() }),
    result: z.object({ terminalId: IdSchema, command: z.string() }),
  },
  /**
   * Start signing `kind` in with no space (`AgentSignInSchema`). Answers at once with the sign-in's
   * first state; every later one arrives as `agentSignIn.changed`. A second start for the same agent
   * replaces the first, which is reported `cancelled`. Refuses an agent with no login command.
   */
  "agentSignIn.start": { params: z.object({ kind: AgentKindSchema }), result: AgentSignInSchema },
  /** Type a code the sign-in page showed back into the CLI that asked for it, and press Return. */
  "agentSignIn.code": { params: z.object({ id: z.string(), code: z.string().min(1).max(4096) }), result: z.object({ ok: z.literal(true) }) },
  /** Stop a sign-in that is still running. Idempotent: a finished one is left as it finished. */
  "agentSignIn.cancel": { params: z.object({ id: z.string() }), result: z.object({ ok: z.literal(true) }) },
  /**
   * The accounts each agent CLI can run on (`accounts.ts`): the CLI's own folder, and every one added
   * here. `refresh` asks each CLI again whether its accounts are signed in, and as whom.
   */
  "accounts.list": { params: z.object({ refresh: z.boolean().optional() }), result: z.object({ accounts: z.array(AccountSchema) }) },
  /** Make a folder for a new account under Realm's home and start the CLI's own login in it. Answers
   *  with the account and the sign-in's first state; the rest arrive as `agentSignIn.changed`. */
  "accounts.add": { params: z.object({ kind: AgentKindSchema, label: z.string().trim().min(1).max(60).optional() }), result: z.object({ account: AccountSchema, signIn: AgentSignInSchema }) },
  /** Sign an existing account in again. */
  "accounts.signIn": { params: z.object({ id: z.string() }), result: AgentSignInSchema },
  "accounts.rename": { params: z.object({ id: z.string(), label: z.string().trim().min(1).max(60) }), result: AccountSchema },
  /** Sign an added account out and delete its folder; its sessions go back to the default account.
   *  Refused for the default account, and while a session on it is working. */
  "accounts.remove": { params: z.object({ id: z.string() }), result: z.object({ ok: z.literal(true) }) },
  "settings.get": { params: z.object({ key: z.string() }), result: z.object({ value: z.unknown() }) },
  "settings.set": { params: z.object({ key: z.string(), value: z.unknown() }), result: z.object({ ok: z.literal(true) }) },

  /** A meeting's live answer (`apps/server/src/meetings/live-answers.ts`). The transcript's last few
   *  minutes and the prompter's custom info go to the quick chat model, and nothing else does:
   *  `.strict()`, and only Realm's own app may ask. It answers at once with the answer's id; the text
   *  streams to the asking window as `meetings.answer` events. `customInfo` has no bound: a long brief
   *  is warned about beside the prompter, not refused. `question` is one the person typed (the
   *  panel's prompter, Fn T), answered from the transcript and the custom info; unbounded likewise.
   *  `screen` goes with the `screen` trigger and only with it; one over the Claude API's own image
   *  limits is refused with what to do (`apps/server/src/meetings/screen-picture.ts`). */
  "meetings.answer": { params: z.object({ lines: z.array(MeetingTranscriptLineSchema).max(5_000), customInfo: z.string(), trigger: z.enum(LIVE_ANSWER_TRIGGERS), question: z.string().optional(), screen: ScreenPictureSchema.optional() }).strict(),
    result: z.object({ answerId: z.string() }) },
  /** Stop the answer in flight, if any: its window gets `cancelled`. */
  "meetings.cancelAnswer": { params: z.object({}).strict(), result: z.object({ ok: z.literal(true) }) },
  /** Start the model's engine for the first answer, as listening starts, so it does not wait on a
   *  cold start. Sends nothing to the model. */
  "meetings.prepareAnswers": { params: z.object({}).strict(), result: z.object({ ok: z.literal(true) }) },
  /** The meeting is over: stop the answer in flight and let the started engine go now, not when it
   *  idles out. */
  "meetings.stopAnswers": { params: z.object({}).strict(), result: z.object({ ok: z.literal(true) }) },

  /* The execution sandbox: what an agent CLI or a shell in this space is allowed to touch.
     Deliberately NOT `settings.get`/`settings.set` on a raw key, even though that is where the rows
     live — this answer carries a RESOLVED policy and a live availability verdict, neither of which a
     stored value has, and both of which the picker needs to avoid offering a choice that cannot run.

     **A change here reaches the NEXT spawn, never a running one.** Seatbelt is applied by
     `sandbox-exec` at the moment a process is exec'd; there is no call that re-confines a process
     that is already running, and Realm does not pretend otherwise by restarting anything on its own.
     So a session or terminal that is already alive keeps the policy it was started with until it is
     stopped and started again — which is the honest behaviour, and the reason `summary` on a live
     session's detail well is a record of how that session BOOTED rather than of what Settings says
     now. */
  "sandbox.get": { params: z.object({ spaceId: IdSchema }), result: SandboxStateSchema },
  /** `prefs: null` clears this space's override and puts it back on the default. The answer is the
   *  space's whole new state, so a caller never has to follow a write with a read. */
  "sandbox.set": { params: z.object({ spaceId: IdSchema, prefs: ExecutionSandboxPrefsSchema.nullable() }), result: SandboxStateSchema },
  /** The posture every space without an override inherits — including spaces that do not exist yet. */
  "sandbox.setDefaults": { params: z.object({ prefs: ExecutionSandboxPrefsSchema }), result: ExecutionSandboxPrefsSchema },

  /**
   * Realm's skills library as this space sees it: every directory under `<realmHome>/skills`, each
   * carrying that space's own enabled flag. Read off disk every call — the library is a folder the
   * user is expected to edit, so there is nothing to invalidate.
   *
   * Malformed skills are listed with `valid: false` rather than dropped. They are never given to an
   * agent, but a skill that vanished because of a typo in its frontmatter has to be findable.
   */
  "skills.list": { params: z.object({ spaceId: IdSchema }), result: z.object({ root: z.string(), skills: z.array(SkillSchema) }) },
  /**
   * One skill, whole — the row, its `SKILL.md` document, its frontmatter and the files bundled beside
   * it. What the Library's skill viewer reads.
   *
   * The row inside the answer comes from the same pass that answers `skills.list`, so the viewer and
   * the list it was opened from cannot disagree about whether a skill is on or where it is defined.
   * An invalid skill still answers: its raw file is how its author finds out what is wrong with it.
   */
  "skills.read": { params: z.object({ spaceId: IdSchema, id: SkillIdSchema }), result: SkillDetailSchema },
  /** One file bundled beside a `SKILL.md`, by its path relative to the skill's own directory. Refused
   *  for anything that resolves outside that directory, symlinks resolved on both sides. */
  "skills.readFile": {
    params: z.object({ spaceId: IdSchema, id: SkillIdSchema, rel: z.string().min(1) }),
    result: z.object({ text: z.string(), truncated: z.boolean() }),
  },
  /** Turn one skill on or off for one space. Unknown ids are accepted: a skill can be removed from
   *  disk and put back, and the preference should survive that. */
  "skills.setEnabled": { params: z.object({ spaceId: IdSchema, id: SkillIdSchema, enabled: z.boolean() }), result: z.object({ ok: z.literal(true) }) },
  /**
   * Move a skill's defining scope from space level to `spaceId`'s profile (W2). Effective-set neutral
   * for every space of that profile at the moment it runs: the per-space disabled-set applies to
   * inherited skills exactly as it applied before, so a skill disabled in a space stays disabled there.
   * What changes is reach — spaces of OTHER profiles stop seeing it, and profile spaces created later
   * inherit it ON by default.
   */
  "skills.promote": { params: z.object({ spaceId: IdSchema, id: SkillIdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** The inverse: pin a profile-scoped skill to `spaceId` alone (must be a space of its profile).
   *  This space's enable state is preserved; sibling spaces stop seeing it. */
  "skills.demote": { params: z.object({ spaceId: IdSchema, id: SkillIdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** Replace an edited bundled skill with the newer version Realm ships. The edited copy is moved to
   *  `movedTo`, outside the library, never deleted. */
  "skills.updateBundled": { params: z.object({ id: SkillIdSchema }), result: z.object({ movedTo: z.string() }) },
  /** Keep an edited bundled skill and stop offering this version. A later version is offered again. */
  "skills.keepEdited": { params: z.object({ id: SkillIdSchema }), result: z.object({ ok: z.literal(true) }) },
  /**
   * The directories this space's scan reads, with what each contributed — Realm's library, the agent
   * directories found on this machine, each installed Claude plugin, the space folder's own, and any
   * the user added. `count` is from the same scan that answered `skills.list`, so the panel and the
   * list cannot disagree about where a skill came from.
   */
  "skills.sources": {
    params: z.object({ spaceId: IdSchema }),
    result: z.object({ sources: z.array(SkillSourceSchema) }),
  },
  /** Add a directory to scan for skills. Absolute paths only, and it must exist — a relative path
   *  would resolve against the server's cwd, which is not a directory the user picked. */
  "skills.addScanRoot": { params: z.object({ path: z.string().min(1) }), result: z.object({ ok: z.literal(true) }) },
  /** Stop scanning a user-added directory. Nothing on disk is touched, and the enabled entries of the
   *  skills under it are kept, so re-adding it restores exactly what was on. */
  "skills.removeScanRoot": { params: z.object({ path: z.string().min(1) }), result: z.object({ ok: z.literal(true) }) },

  /**
   * A space's user-defined slash commands — every file found, valid or not, shadowed or not. The
   * invalid ones are the point: a template with a typo has to be findable, not missing.
   *
   * `spaceId` is nullable because the palette lists commands outside a session: null drops the space
   * folder's `commands/` and keeps the user-level and agent ones. `cwd` is the session's working
   * folder, whose `.claude/commands` is the repo's own; absent or null, that root is not read.
   */
  "commands.list": { params: z.object({ spaceId: IdSchema.nullable(), cwd: z.string().min(1).nullable().default(null) }), result: z.object({ root: z.string(), commands: z.array(UserCommandSchema) }) },
  /** Expand one command's template against what the user typed after it. `missing` names the
   *  placeholders nothing was typed for; they are left STANDING in `text`, so the draft shows them. */
  "commands.expand": {
    params: z.object({ spaceId: IdSchema.nullable(), name: z.string().min(1), args: z.string().default(""), cwd: z.string().min(1).nullable().default(null) }),
    result: z.object({ command: UserCommandSchema, text: z.string(), missing: z.array(z.string()) }),
  },
  /** Every directory scanned and what each contributed — the "why is this command here" panel, the
   *  same shape and the same `count: 0` rule as `skills.sources`. */
  "commands.sources": {
    params: z.object({ spaceId: IdSchema.nullable(), cwd: z.string().min(1).nullable().default(null) }),
    result: z.object({ sources: z.array(z.object({ kind: CommandOriginKindSchema, key: z.string(), label: z.string(), path: z.string(), count: z.number().int(), writable: z.boolean() })) }),
  },

  "scripts.list":    { params: z.object({ spaceId: IdSchema }), result: z.object({ scripts: z.array(ScriptSchema) }) },
  /** Create (null id) or update in place. Update keeps the script's id AND its position, so a rename
   *  cannot move a bound key's label out from under whoever bound it. */
  "scripts.save":    { params: z.object({ spaceId: IdSchema, script: ScriptInputSchema }), result: ScriptSchema },
  "scripts.remove":  { params: z.object({ spaceId: IdSchema, id: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  "scripts.reorder": { params: z.object({ spaceId: IdSchema, ids: z.array(IdSchema) }), result: z.object({ scripts: z.array(ScriptSchema) }) },
  /** Run one, in a terminal. Takes the `script.<id>.run` COMMAND id rather than the script id, so the
   *  keybinding layer and the runner list reach this by the same name. Returns the terminal and its
   *  item: a run the user has to go looking for is a run they will not read. */
  "scripts.run":     { params: z.object({ spaceId: IdSchema, commandId: z.string().min(1) }), result: z.object({ terminalId: IdSchema, itemId: IdSchema, cwd: z.string() }) },

  /**
   * The user's keymap, at `~/Realm/keybindings.json`.
   *
   * A file rather than rows, for the reason `~/Realm/themes` is a folder: a keymap is something you
   * hand-edit, diff, and keep in a dotfiles repo. `get` is ALSO the seed-and-merge path, so there is
   * no separate install step a restored home could miss — and `result.error` is non-null when the
   * file could not be used as written, in which case `rules` is Realm's defaults and the file on disk
   * has been left exactly as the user left it.
   */
  "keybindings.get": { params: z.object({}), result: KeybindingsFileSchema },
  /** Replace the file. Rules are stored exactly as given: order IS precedence (the last matching rule
   *  wins), so the server never sorts, normalises or dedupes them. */
  "keybindings.set": { params: z.object({ rules: z.array(KeybindingSchema) }), result: KeybindingsFileSchema },
  /** Back to what Realm ships — the one call allowed to discard the user's rules. */
  "keybindings.reset": { params: z.object({}), result: KeybindingsFileSchema },

  /**
   * Every MCP server Realm knows about, each carrying this space's own enabled flag.
   *
   * The server list is global; only the enable flag is per-space. `secretNote` is `MCP_SECRET_STORAGE_NOTE`
   * and is returned on every call rather than left for the UI to remember, because a surface that takes an
   * API key has to say where the key is going.
   *
   * Secret VALUES never appear in the result — see `McpServerSchema`.
   */
  "mcp.list": { params: z.object({ spaceId: IdSchema }), result: z.object({ servers: z.array(McpServerSchema), secretNote: z.string() }) },
  /**
   * Define a server. `spaceId` is the space it was added from and the ONLY space it is enabled in:
   * a server is a process to spawn or a URL to send credentials to, so it is opt-in per space rather
   * than live everywhere the moment it exists. Pass `null` to add it enabled nowhere.
   *
   * `env` (stdio) and `headers` (http/sse) carry secret values in the clear, both on this wire and at
   * rest. `MCP_SECRET_STORAGE_NOTE` says so; do not build a UI for this method that does not.
   */
  "mcp.add": {
    params: z.object({
      spaceId: IdSchema.nullable().default(null),
      /** W2: pass a profile id to define the server at PROFILE scope instead — inherited (default ON,
       *  per-space disableable) by every space of that profile. Mutually exclusive with `spaceId`. */
      profileId: IdSchema.nullable().default(null),
      name: McpServerNameSchema,
      transport: McpTransportSchema,
      command: z.string().default(""), args: z.array(z.string()).default([]), env: McpSecretsSchema.default({}),
      url: z.string().default(""), headers: McpSecretsSchema.default({}),
    }),
    result: McpServerSchema,
  },
  /**
   * Change a server in place. Every field is optional and an omitted one is left alone — including
   * `env` and `headers`, so a UI that never received the secret values (it cannot: `mcp.list` does not
   * return them) can save a rename without wiping the API key it was not shown.
   *
   * Passing `env`/`headers` REPLACES the whole map, which is how a key is removed.
   */
  "mcp.update": {
    params: z.object({
      id: IdSchema,
      /** Only so the result can report `enabled` truthfully for the space the editor is open in.
       *  Editing a server never changes which spaces use it. */
      spaceId: IdSchema.nullable().default(null),
      name: McpServerNameSchema.optional(), transport: McpTransportSchema.optional(),
      command: z.string().optional(), args: z.array(z.string()).optional(), env: McpSecretsSchema.optional(),
      url: z.string().optional(), headers: McpSecretsSchema.optional(),
    }),
    result: McpServerSchema,
  },
  /**
   * The MCP servers the user's other tools (Claude Code, Codex, Cursor and the rest) are set up with,
   * user-level and in this space's projects. Reads their config files and WRITES NOTHING, theirs or
   * Realm's. Secret values stay on the server: a candidate names its env and header keys only.
   */
  "mcp.import.scan": { params: z.object({ spaceId: IdSchema }), result: z.object({ servers: z.array(McpImportCandidateSchema) }) },
  /**
   * Add the chosen candidates, by `key`. The configs are read again here, so the values added are the
   * ones in the files now and never ones that crossed the wire. A key the scan does not produce, or
   * one already reaching this space, comes back skipped. `addTo: "every"` adds them here and promotes
   * them to the space's profile, as the form's "Every space" does.
   */
  "mcp.import.apply": {
    params: z.object({ spaceId: IdSchema, keys: z.array(z.string()).min(1), addTo: z.enum(["space", "every"]).default("space") }),
    result: z.object({ added: z.array(McpServerSchema), skipped: z.array(z.object({ key: z.string(), reason: z.string() })) }),
  },
  /** Forget a server everywhere, secrets included. Its per-space enable flags go with it. */
  "mcp.remove": { params: z.object({ id: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** Turn one server on or off for one space. Sessions already running keep the set they started with. */
  "mcp.setEnabled": { params: z.object({ spaceId: IdSchema, id: IdSchema, enabled: z.boolean() }), result: z.object({ ok: z.literal(true) }) },
  /** Whether Realm draws the views a server ships (MCP Apps) — the server's own switch, in every space
   *  at once. Off, its calls carry text only, and its views already in transcripts stop showing. */
  "mcp.setShowViews": { params: z.object({ id: IdSchema, show: z.boolean() }), result: z.object({ ok: z.literal(true) }) },
  /** Whether Realm stops a stdio server that has gone the idle window without a call — the server's
   *  own choice, in every space at once (`McpServer.stopWhenIdle`). */
  "mcp.setStopWhenIdle": { params: z.object({ id: IdSchema, stop: z.boolean() }), result: z.object({ ok: z.literal(true) }) },
  /**
   * Move a server's defining scope from space level to `spaceId`'s profile (W2). Effective-set neutral
   * at the moment it runs: every space of the profile where the server was not enabled gets a per-space
   * disable override, so promotion never arms a space that had not opted in. What changes is reach —
   * profile spaces created later inherit it ON, spaces of other profiles stop seeing it, and toggling
   * an inherited server flips the override instead of the space-scope enabled-set.
   */
  "mcp.promote": { params: z.object({ spaceId: IdSchema, id: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** The inverse: pin a profile-scoped server to `spaceId` alone (must be a space of its profile).
   *  This space's effective on/off state is preserved; sibling spaces stop seeing it. */
  "mcp.demote": { params: z.object({ spaceId: IdSchema, id: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /**
   * Turn a Realm-native tool provider (`realm-browser` today) on or off for one space. Providers are
   * Realm's own in-process toolsets on the gateway, not server rows — and unlike servers they default
   * ON, because they are Realm's own code operating under Realm's own permission flow, not a process
   * the user configured. Sessions already connected see the change on their next `tools/list`
   * (the gateway re-checks at call time too, like any policy edit).
   */
  "mcp.setProviderEnabled": { params: z.object({ spaceId: IdSchema, name: z.string().min(1), enabled: z.boolean() }), result: z.object({ ok: z.literal(true) }) },
  /** The gateway's registered Realm-native providers with this space's switch state (W4: the
   *  Connections surface renders them as rows). Names come from the gateway registry, never config —
   *  a provider is code compiled into Realm, so this list is the same in every space; only `enabled`
   *  is per-space. */
  "mcp.providers.list": { params: z.object({ spaceId: IdSchema }), result: z.object({ providers: z.array(z.object({
    name: z.string(), enabled: z.boolean(),
    /* What the provider can actually do on this Mac, beside what the space asked for: `true` for every
       provider that acts only inside Realm, the toolchain's answer for one that needs something
       installed, and `null` while that answer has not come in. The switch is the request; this is
       what happened, and a row must not show the one as though it were the other. */
    offered: z.boolean().nullable(),
    /** What this Mac lacks when `offered` is false, in the provider's own words ("Xcode or Android Studio"). */
    needs: z.string().nullable(),
  })) }) },
  /**
   * Actually try the server, now: spawn the stdio command (with its stored env) and wait for an MCP
   * initialize response, or hit the http/sse URL (with its stored headers) and report the status. Run
   * from the same server process that spawns sessions, so PATH and environment are the session's —
   * this is a LIVE check, not the banned definition-time validation. `detail` is one sentence and
   * never carries a secret value.
   *
   * Dials the UPSTREAM server directly, deliberately bypassing the hub: it answers "is this row's
   * command/URL reachable at all", which is the question a user asks while the hub's own status dot is
   * already saying `error`. The hub's cached status is the steady-state readout; this is the probe.
   */
  "mcp.test": { params: z.object({ id: IdSchema }), result: z.object({ reached: z.boolean(), detail: z.string() }) },
  /** Stop that server's running `mcp.test`, which then answers "cancelled". `cancelled` is false when
   *  none was running (it had already answered). */
  "mcp.testCancel": { params: z.object({ id: IdSchema }), result: z.object({ cancelled: z.boolean() }) },
  /** The server's live tool list — triggers the hub's lazy connect (W2+). A connect failure comes back
   *  as `error` naming what went wrong, NOT a thrown RPC error: the list is still a renderable result,
   *  just an empty one with a reason attached. `tools` mirrors `mcp.list`'s cache on success. */
  "mcp.tools.list": { params: z.object({ id: IdSchema }), result: z.object({ tools: z.array(McpToolSchema), error: z.string().nullable() }) },
  /** The space's computer-use allowlist: the applications an agent may drive there without a card.
   *  `set` returns the list AS STORED — forbidden bundle ids are dropped rather than accepted, so the
   *  caller renders what is really in effect. */
  "computer.allowedApps.list": { params: z.object({ spaceId: IdSchema }), result: z.object({ apps: z.array(z.string()) }) },
  "computer.allowedApps.set": { params: z.object({ spaceId: IdSchema, apps: z.array(z.string()) }), result: z.object({ apps: z.array(z.string()) }) },
  /** Narrow this space's tools for one server to exactly `tools`; `null` restores "every cached tool
   *  allowed", the same default a server nobody has touched already has. */
  "mcp.setAllowedTools": { params: z.object({ spaceId: IdSchema, id: IdSchema, tools: z.array(z.string()).nullable() }), result: z.object({ ok: z.literal(true) }) },
  /** Realm's own call log (Activity), newest first — see `McpCallSchema`. `before` pages backward by a
   *  composite `{ ts, id }` cursor — a plain `ts` cursor drops same-millisecond siblings at a page
   *  boundary (W1 review amendment; `McpCallLogStore.list`'s doc comment has the full reasoning). W7's
   *  "Load more" passes the last row's `{ ts, id }` back in. `limit` defaults to 50 and is capped at 200,
   *  the same ceiling `McpCallLogStore.list` enforces. */
  "mcp.calls.list": {
    params: z.object({ sessionId: IdSchema.optional(), serverId: IdSchema.optional(), before: z.object({ ts: z.number().int(), id: IdSchema }).optional(), limit: z.number().int().min(1).max(200).optional() }),
    result: z.object({ calls: z.array(McpCallSchema) }),
  },
  /** Begin the OAuth dance for a remote server: the server prepares PKCE state and returns the
   *  authorization URL for the renderer to open in the system browser. `authUrl: null` means it is
   *  connected already, with no browser — the GitHub CLI's existing sign-in was used. A server that
   *  issues no client on the fly fails with `MCP_OAUTH_NO_REGISTRATION`, which is the renderer's cue
   *  to open the sign-in sheet (`mcp.oauth.options`). */
  "mcp.oauth.start": { params: z.object({ id: IdSchema }), result: z.object({ authUrl: z.string().nullable() }) },
  /** The other ways to sign in to a server with no dynamic client registration — see `McpSignInOptionsSchema`. */
  "mcp.oauth.options": { params: z.object({ id: IdSchema }), result: McpSignInOptionsSchema },
  /** Connect with the GitHub CLI's existing sign-in (`gh auth token`). Fails with `MCP_OAUTH_CLI`
   *  and a sentence saying what to do when gh is missing or signed out. */
  "mcp.oauth.useCli": { params: z.object({ id: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** Connect with a token the user pasted, sent as `Authorization: Bearer`. Sealed with the rest of
   *  the row's OAuth state; the agent never receives it. */
  "mcp.oauth.setToken": { params: z.object({ id: IdSchema, token: z.string().trim().min(1) }), result: z.object({ ok: z.literal(true) }) },
  /** Begin a device-flow sign-in: the code to type and the page to type it on. Realm polls. */
  "mcp.oauth.deviceStart": { params: z.object({ id: IdSchema }), result: z.object({ userCode: z.string(), verificationUri: z.string(), expiresIn: z.number() }) },
  /** Resolves once the device-flow sign-in lands; fails with `MCP_OAUTH_EXPIRED` or
   *  `MCP_OAUTH_DENIED` when the code ran out or the person declined. */
  "mcp.oauth.deviceWait": { params: z.object({ id: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** Hand a remote server a client the USER registered, for vendors that issue none dynamically. The
   *  secret is sealed with the rest of the row's OAuth state. `relay` sends the callback through the
   *  site's HTTPS relay instead of the loopback, for vendors that refuse an `http://` redirect. */
  "mcp.oauth.setClient": { params: z.object({ id: IdSchema, clientId: z.string().min(1), clientSecret: z.string().optional(), relay: z.boolean().default(false) }), result: z.object({ ok: z.literal(true) }) },
  /** Forget this server's OAuth connection. The server row survives; `oauthStatus` returns to
   *  `unconfigured` and calls fail until it is reconnected. */
  "mcp.oauth.disconnect": { params: z.object({ id: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** Close a tripped circuit breaker and let the next call try the upstream server again. */
  "mcp.retry": { params: z.object({ id: IdSchema }), result: z.object({ ok: z.literal(true) }) },

  /**
   * One view an MCP server drew for a tool call (MCP Apps), ready to frame: the server reads the
   * `ui://` resource through the hub, builds the frame's CSP from what the resource declared, and
   * hands back an address on an origin of the view's own. Asked for each time a view is mounted —
   * the address is good until it is released, and a second mount gets an origin of its own.
   *
   * `hidden` when the server's views are switched off; `unavailable` with a sentence saying why when
   * the server is gone, is off in the session's space, or did not serve a resource Realm can show.
   */
  "apps.view": {
    params: z.object({ viewId: IdSchema }),
    result: z.discriminatedUnion("state", [
      z.object({ state: z.literal("ready"), view: AppViewSchema }),
      z.object({ state: z.literal("hidden") }),
      z.object({ state: z.literal("unavailable"), reason: z.string() }),
    ]),
  },
  /**
   * A view the agent wrote in its reply (```realm-view), served from the views listener at a fresh
   * address on a host of its own, under Realm's fixed policy (`contracts/agent-views.ts`). Only the
   * fragment and the theme go in. Released with `apps.release` when the frame goes.
   */
  "apps.agentView": {
    /** `saved`: a view saved to the Library, served with its own row's state. Never with `place`. */
    params: z.object({ html: z.string().min(1).max(AGENT_VIEW_SOURCE_MAX), theme: AgentViewThemeSchema, place: AgentViewPlaceSchema.optional(), saved: IdSchema.optional() }),
    /** `kept`: the page was served with state the view saved before (Start over is offered). `ref`: the
     *  kept row's id, the refId of its tab, when Realm keeps the view. */
    result: z.object({ url: z.string(), origin: z.string(), kept: z.boolean(), ref: IdSchema.nullable() }),
  },
  /**
   * The same page `apps.agentView` serves, with the policy it is served under, handed back rather than
   * served: for the phone, which draws it in a web view of its own and cannot reach the views listener.
   * `kept` as `apps.agentView`'s.
   */
  "agentViews.page": {
    params: z.object({ html: z.string().min(1).max(AGENT_VIEW_SOURCE_MAX), theme: AgentViewThemeSchema, place: AgentViewPlaceSchema.optional() }),
    result: z.object({ html: z.string(), csp: z.string(), kept: z.boolean() }),
  },
  /**
   * A view the agent wrote, kept by Realm (slice 2): made the first time it is opened as a tab or
   * saves state, so a tab finds its source without the message. Keyed by session and view; a place in
   * another session is another row.
   */
  "agentViews.keep": {
    params: AgentViewPlaceSchema.extend({ title: z.string().max(AGENT_VIEW_TITLE_MAX), source: z.string().min(1).max(AGENT_VIEW_SOURCE_MAX) }),
    result: z.object({ ref: IdSchema }),
  },
  /** The kept view a tab's refId names, or null when it is not one (an MCP view's tab) or is gone. */
  "agentViews.byRef": {
    params: z.object({ ref: IdSchema }),
    result: z.union([
      z.object({ ref: IdSchema, sessionId: z.string(), viewId: z.string(), title: z.string(), source: z.string(), kept: z.boolean(), saved: z.literal(false).optional() }),
      z.object({ ref: IdSchema, sessionId: z.null(), viewId: z.null(), title: z.string(), source: z.string(), kept: z.boolean(), saved: z.literal(true) }),
    ]).nullable(),
  },
  /**
   * Save to Library: a copy of the view, its state as it stands, in the Library of the profile whose
   * space holds the session. Saving the same view again makes nothing new and gives the same id.
   */
  "libraryViews.save": {
    params: AgentViewPlaceSchema.extend({ title: z.string().min(1).max(AGENT_VIEW_TITLE_MAX), source: z.string().min(1).max(AGENT_VIEW_SOURCE_MAX) }),
    result: z.object({ id: IdSchema, path: z.string(), profileId: IdSchema }),
  },
  /** The Library's copy of this view, if it has one: what its Save to Library button reads. */
  "libraryViews.find": {
    params: AgentViewPlaceSchema,
    result: z.object({ id: IdSchema, path: z.string(), profileId: IdSchema }).nullable(),
  },
  /** What a saved view handed Realm through the bridge, to its own row. Refused over the limit. */
  "libraryViews.state": { params: z.object({ id: IdSchema, state: AgentViewStateSchema }), result: z.object({ ok: z.boolean() }) },
  /** Start over, on a saved view. */
  "libraryViews.clear": { params: z.object({ id: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** What the view handed Realm through the bridge. Refused over the limit; the last good state stays. */
  "agentViews.save": {
    params: AgentViewPlaceSchema.extend({ state: AgentViewStateSchema }),
    result: z.object({ ok: z.boolean() }),
  },
  /** Start over: the state goes, the view stays kept. */
  "agentViews.clear": { params: AgentViewPlaceSchema, result: z.object({ ok: z.literal(true) }) },
  /** A mounted view went away: its address stops serving. A no-op for one already released. */
  "apps.release": { params: z.object({ url: z.string() }), result: z.object({ ok: z.literal(true) }) },
  /**
   * A tool call a view asked for, made because the user clicked to allow it — never on the view's say
   * alone. Its own server only, under the space's policy, recorded in Activity. The result is the
   * server's `CallToolResult`, handed back to the view and to no agent.
   */
  "apps.callTool": { params: z.object({ viewId: IdSchema, name: z.string().min(1), arguments: z.record(z.unknown()).default({}) }), result: z.record(z.unknown()) },

  /**
   * This space's Realm memory document plus the state of its opt-in `AGENTS.md`. The document lives at
   * `<realmHome>/memory/<spaceId>.md` — Realm's home, never any agent's config — and is injected per
   * session (Claude `systemPrompt.append`, Codex `developerInstructions`; Cursor has no channel).
   */
  "memory.get": { params: z.object({ spaceId: IdSchema }), result: MemoryStateSchema },
  /** Replace the document. Sessions already running keep the context they started with; the next start
   *  carries the new text. Also rewrites the space's managed `AGENTS.md` when that toggle is on. */
  "memory.set": { params: z.object({ spaceId: IdSchema, doc: z.string().max(MEMORY_DOC_MAX) }), result: MemoryStateSchema },
  /**
   * The plan's one permitted write: turn the managed `AGENTS.md` in this space's own folder on or off.
   * Refused (AGENTS_FILE_NOT_REALM_FOLDER) when the space's primary checkout is a directory Realm did
   * not create, and (AGENTS_FILE_FOREIGN) when an `AGENTS.md` Realm did not write already sits there.
   * Turning it off removes the file only when it still carries Realm's marker.
   */
  "memory.setAgentsFile": { params: z.object({ spaceId: IdSchema, enabled: z.boolean() }), result: MemoryStateSchema },
  /** The PROFILE memory document (W2) — the standing context every space of the profile inherits ahead
   *  of its own doc. Lives at `<realmHome>/memory/profile-<profileId>.md`. */
  "memory.getProfile": { params: z.object({ profileId: IdSchema }), result: z.object({ profileId: IdSchema, path: z.string(), doc: z.string() }) },
  /** Replace the profile document. Same cap as a space doc; the COMBINED injection is additionally
   *  capped at `MEMORY_COMBINED_MAX` where the CLIs meet it (`systemContextFor`). */
  "memory.setProfile": { params: z.object({ profileId: IdSchema, doc: z.string().max(MEMORY_DOC_MAX) }), result: z.object({ profileId: IdSchema, path: z.string(), doc: z.string() }) },
  /** Per-space toggle for the inherited profile doc (W2): the profile doc is an inherited item like any
   *  other — ON by default, disableable per space, never editable from the space. */
  "memory.setProfileDocEnabled": { params: z.object({ spaceId: IdSchema, enabled: z.boolean() }), result: MemoryStateSchema },
  /**
   * Ground truth (or the honest absence of it) about the durable context one session's agent loads:
   * Codex sessions report the exact files (`instructionSources`, captured from THIS session's own
   * `thread/start`), Claude's hierarchy is modeled by reading the same paths the CLI reads, and Cursor
   * is a stated "nothing reaches this agent" row.
   */
  "memory.sources": { params: z.object({ sessionId: IdSchema }), result: MemorySourcesSchema },
  /**
   * The memory repos one scope sees: a profile's own, or — asked with a space — the ones a session in
   * that space would use: the space's own repo first, if it has one, then its profile's (with
   * `inheritedHere`).
   */
  "memory.repo.get": { params: z.object({ profileId: IdSchema.optional(), spaceId: IdSchema.optional() }), result: z.object({ repos: z.array(MemoryRepoStateSchema) }) },
  /** Make a memory repo for its owner — `<realmHome>/memory/repos/<scope>-<id>` unless a path is
   *  given. Reuses a valid repo already there; refuses (MEMORY_REPO_NOT_EMPTY) a folder that is
   *  anything else. A space's repo sits beside its profile's, never instead of it. */
  "memory.repo.create": { params: z.object({ scope: MemoryRepoScopeSchema, ownerId: IdSchema, path: z.string().min(1).optional() }), result: MemoryRepoStateSchema },
  /** Use an existing memory repo (one the spec's skill or another agent made, or a team's clone).
   *  Writes nothing; refuses a folder that is not a repo with `MEMORY.md` at its top. */
  "memory.repo.attach": { params: z.object({ scope: MemoryRepoScopeSchema, ownerId: IdSchema, path: z.string().min(1) }), result: MemoryRepoStateSchema },
  /** Stop using the repo. The folder and its history stay exactly where they are. */
  "memory.repo.detach": { params: z.object({ scope: MemoryRepoScopeSchema, ownerId: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** Per-space opt-out of the profile's memory repo: ON by default, like the profile document. */
  "memory.repo.setInherited": { params: z.object({ spaceId: IdSchema, enabled: z.boolean() }), result: z.object({ repos: z.array(MemoryRepoStateSchema) }) },
  /** The repo's latest commits, newest first — what agents remembered, in their own commit lines. */
  "memory.repo.log": { params: z.object({ scope: MemoryRepoScopeSchema, ownerId: IdSchema, limit: z.number().int().min(1).max(100).default(20) }), result: z.object({ commits: z.array(MemoryRepoCommitSchema) }) },
  /** Point the repo's `origin` at `url`. Sync goes off: a new remote is checked again before Realm
   *  pushes anything to it. */
  "memory.repo.setRemote": { params: z.object({ scope: MemoryRepoScopeSchema, ownerId: IdSchema, url: z.string().min(1).max(2000) }), result: MemoryRepoStateSchema },
  /** Whether the repo's remote is private, as far as Realm can tell — asked before sync is offered. */
  "memory.repo.checkRemote": { params: z.object({ scope: MemoryRepoScopeSchema, ownerId: IdSchema }), result: MemoryRemoteCheckSchema },
  /**
   * Turn sync (pull fast-forward only, push after every save, never forced) on or off. On is refused
   * for a remote GitHub says is public (MEMORY_REMOTE_PUBLIC), and for one Realm cannot check unless
   * `confirmPrivate` carries the user's own word that it is private (MEMORY_REMOTE_UNCONFIRMED).
   */
  "memory.repo.setSync": { params: z.object({ scope: MemoryRepoScopeSchema, ownerId: IdSchema, enabled: z.boolean(), confirmPrivate: z.boolean().optional() }), result: MemoryRepoStateSchema },
  /** Pull and push now — the row's "Retry now". Answers with the state it leaves, never throws for
   *  a network failure (that is `syncError`). */
  "memory.repo.sync": { params: z.object({ scope: MemoryRepoScopeSchema, ownerId: IdSchema }), result: MemoryRepoStateSchema },
  /**
   * The Claude CLI memory Realm already copied (`<realmHome>/memory/imported/…`) for the owner's
   * spaces, as entries of this repo. `dryRun` counts what would be added and writes nothing — the
   * row's preview; without it the additions land as one commit. Idempotent: what is already in the
   * repo is never added twice, so a second run adds nothing.
   */
  "memory.repo.importClaude": { params: z.object({ scope: MemoryRepoScopeSchema, ownerId: IdSchema, dryRun: z.boolean().default(false) }), result: MemoryClaudeImportSchema },
  /**
   * Claude's own memory (`~/.claude/projects/<project>/memory`, read only), copied into the folders of the
   * profile's spaces. It runs by itself at boot and every few minutes; this answers what the last run
   * did, and `run` runs it now first — the row's "Check now".
   */
  "memory.repo.claudeBackfill": { params: z.object({ profileId: IdSchema, run: z.boolean().default(false) }), result: MemoryClaudeBackfillSchema },
  /**
   * Place one Claude project by hand: bring its memory into a space of this profile, or leave it in
   * Claude's folder (`into: "skip"`). The choice wins over matching, ties included, and is honoured at
   * once — this runs the backfill and answers what it did. A space since deleted is reported again.
   */
  "memory.repo.setClaudeProject": { params: z.object({ profileId: IdSchema, project: z.string().regex(/^[A-Za-z0-9-]{1,255}$/), into: z.union([IdSchema, z.literal(CLAUDE_PROJECT_LEFT_OUT)]) }), result: MemoryClaudeBackfillSchema },

  /**
   * The memory library: every Markdown memory file an agent on this Mac reads, for one profile — its
   * memory repos and documents, and each agent's own files for every space of the profile. Only
   * sources that exist are listed, each with whether Realm's agents read it and how.
   */
  "memory.library.sources": { params: z.object({ profileId: IdSchema }), result: z.object({ sources: z.array(MemoryLibrarySourceSchema) }) },
  /** Every memory file of one source, or of all of them, newest first; with `query`, the files that
   *  match it, best first, each with its best line. */
  "memory.library.list": { params: z.object({ profileId: IdSchema, sourceId: z.string().optional(), query: z.string().max(500).optional() }), result: z.object({ entries: z.array(MemoryLibraryEntrySchema) }) },
  /** One file, whole: its body, frontmatter, links and who reads it — in `profileId`'s spaces, for a file
   *  every profile shares. Refuses any id that is not a file a source lists (MEMORY_FILE_NOT_FOUND): the
   *  library reads nothing else. */
  "memory.library.read": { params: z.object({ id: z.string().min(3).max(2000), profileId: IdSchema.optional() }), result: MemoryLibraryFileSchema },
  /**
   * Replace a file's text. A Realm repo's file is one commit, as an agent's save is; a memory document
   * is the document's own save. A file outside Realm is refused (MEMORY_EXTERNAL_UNCONFIRMED) unless
   * `confirmExternal` carries the person's yes.
   */
  "memory.library.write": { params: z.object({ id: z.string().min(3).max(2000), text: z.string().max(MEMORY_DOC_MAX), confirmExternal: z.boolean().optional() }), result: MemoryLibraryEntrySchema },
  /** A new memory in a Realm repo — at its root, or in a space's folder of the profile's repo — in the
   *  frontmatter the repo's folders use, linked from `MEMORY.md`, as one commit. */
  "memory.library.create": {
    params: z.object({
      sourceId: z.string().min(1).max(200), spaceId: IdSchema.optional(),
      name: z.string().min(1).max(200), description: z.string().min(1).max(500), type: MemoryLibraryTypeSchema, body: z.string().max(MEMORY_DOC_MAX),
    }),
    result: MemoryLibraryEntrySchema,
  },
  /** Delete a file. From a Realm repo it is removed, with its index line, in a commit; outside Realm it
   *  goes to the Trash, and only with `confirmExternal`. */
  "memory.library.delete": { params: z.object({ id: z.string().min(3).max(2000), confirmExternal: z.boolean().optional() }), result: z.object({ trashed: z.boolean() }) },
  /** `memory.library.list` with a query across every source: names, descriptions and bodies. */
  "memory.library.search": { params: z.object({ profileId: IdSchema, query: z.string().min(1).max(500) }), result: z.object({ entries: z.array(MemoryLibraryEntrySchema) }) },

  /** `machineName` is the Mac's user-facing ComputerName ("Carlton's M4 MacBook Pro"), falling back to
   *  the hostname stripped of `.local`. Display-only (the prompter's under-strip machine label, Plan 12
   *  W1): Realm runs agents on this machine and no other, so there is nothing to select. */
  /** `bootId` is what makes a daemon identifiable. A launcher that finds `daemon.json` knows a pid
   *  and a port, and both can lie — a pid is reused, a port is answered by somebody else. Asking the
   *  socket for the id minted at ITS boot and comparing is the only test that settles it. `protocol`
   *  is the same question about the wire, for an app that did not start the daemon it found. */
  /** The computers a session can run on: this Mac, then every cloud host this Mac has a record of. */
  "hosts.list": { params: z.object({}), result: z.object({ hosts: z.array(HostSchema) }) },
  "system.info": { params: z.object({}), result: z.object({ realmHome: z.string(), version: z.string(), machineName: z.string(), userName: z.string(), bootId: z.string(), protocol: z.number(),
    /** When the last window went away, or null while one is attached. The notifications page reads it
     *  to draw a "While you were away" line: with a daemon running headless, "what happened since I
     *  stopped looking" is a question the app can now actually answer. */
    detachedSince: z.number().nullable(),
    /** Where clients on other machines reach this server (`realm serve --listen`); null when it listens
     *  on loopback only. Optional: a server from before the listener existed does not say. */
    remoteUrl: z.string().nullable().optional(),
    /** Who started this server: `app` is Realm's window, `terminal` is `realm serve`. The CLI's token
     *  may accept a phone only on a `terminal` one. Optional: a server from before does not say. */
    owner: z.enum(["app", "terminal"]).optional(),
    /** What this server honours that a Mac must know of before it relies on it (`HOST_FEATURES`).
     *  Optional: a server from before does not say, and has none of them. */
    features: z.array(z.string()).optional() }) },

  /**
   * What the daemon is doing, for the app that is attached to it.
   *
   * `working` counts live adapter handles, not rows — an idle session that would resume on its next
   * send has none, which is the resting state of most of the sidebar. `activeRuns` is the unattended
   * half: work nobody is watching is exactly what must not be stopped by accident.
   */
  "daemon.info": { params: z.object({}), result: z.object({
    pid: z.number(), bootId: z.string(), protocol: z.number(), startedAt: z.number(),
    state: z.enum(["running", "draining"]),
    working: z.number(), needsYou: z.number(), activeRuns: z.number(),
    /** Terminals with a program running in the foreground: a dev server or a build, which stopping
     *  the daemon ends as surely as it ends a turn. */
    programs: z.number(),
    /** Live adapter handles. A different question from `working`, and NOT a measure of activity: a
     *  session whose turn ended keeps its handle until the adapter's own stream ends, so a daemon
     *  anybody has used holds some forever. Reported for diagnosis — what a drain waits on, and what
     *  a person is told, is `working` plus `activeRuns`. */
    liveHandles: z.number(),
  }) },
  /** Stop the daemon: every pty, every agent handle, the database. The tray's *Quit Realm & stop
   *  agents*, and the launcher's handoff. Answers before it closes, so the caller is not waiting on a
   *  socket that is being torn down underneath the reply. */
  "daemon.stop": { params: z.object({}), result: z.object({ ok: z.literal(true) }) },
  /** Stop every live agent handle, leaving the daemon up. The tray's *Stop all agents*. */
  "daemon.stopAgents": { params: z.object({}), result: z.object({ stopped: z.number() }) },
  /**
   * Go quiet so the bundle underneath can be swapped: finish what is running, start nothing new,
   * close once nothing has been running for a while.
   *
   * Experimental, and reached only through `daemon.handoffMode = "drain"`. The default handoff stops
   * the daemon and starts the new one, which loses nothing a restart would not have lost anyway; a
   * drain buys exactly one thing, which is that a turn already in flight finishes rather than being
   * interrupted. `answer` reports whether the drain was started — a daemon already draining says so
   * rather than restarting its own clock.
   */
  "daemon.drain": { params: z.object({}), result: z.object({ draining: z.literal(true), alreadyDraining: z.boolean() }) },

  "workspace.gitInfo": { params: z.object({ cwd: z.string() }), result: GitInfoSchema.nullable() },

  /** Every changed path in the checkout containing `cwd`. Null when it is not a repository. Cheap by
   *  design — one `status` and two `--numstat` — because patches are fetched per file, on expansion. */
  "workspace.diff": { params: z.object({ cwd: z.string() }), result: DiffSummarySchema.nullable() },
  /** One file's patch, on one side of the index. `path` is relative to the checkout ROOT (the `root`
   *  `workspace.diff` reported), and is refused if it is absolute or contains `..`. */
  "workspace.fileDiff": { params: z.object({ cwd: z.string(), path: z.string(), staged: z.boolean().default(false) }), result: FileDiffSchema },
  /** A picture as the last commit has it, as a data URL: the "before" beside a changed image in the
   *  diff pane. `path` is checkout-relative under `workspace.fileDiff`'s rules. Null when the path is
   *  not a picture, is not in HEAD, or is too large to hand over. */
  "workspace.headImage": { params: z.object({ cwd: z.string(), path: z.string() }), result: z.string().nullable() },

  /**
   * Search a CHECKOUT, where `search.query` searches Realm's own records: ⌘⇧F over the text of the
   * files an environment points at, and ⌘P over their names. `cwd` is the environment's path, like
   * every `workspace.*` method, and is re-validated server-side.
   *
   * Both are bounded in the service (apps/server/src/workspace/grep.ts) rather than here — a cap the
   * client applies has already paid for the bytes — and both report `source`: `git` when the
   * directory is a repository, `walk` for the fallback, which is a weaker search and says so rather
   * than passing itself off as the same answer.
   */
  "project.grep": {
    params: z.object({
      cwd: z.string(),
      query: z.string().min(1).max(PROJECT_QUERY_MAX),
      limit: z.number().int().min(1).max(PROJECT_GREP_LIMIT_MAX).default(PROJECT_GREP_LIMIT),
    }),
    result: ProjectGrepResultSchema,
  },
  /** An EMPTY query is legal and means "the first N files", which is what ⌘P shows before a keystroke. */
  "project.files": {
    params: z.object({
      cwd: z.string(),
      query: z.string().max(PROJECT_QUERY_MAX).default(""),
      limit: z.number().int().min(1).max(PROJECT_FILES_LIMIT_MAX).default(PROJECT_FILES_LIMIT),
    }),
    result: ProjectFilesResultSchema,
  },
  /**
   * The prompter's `@` list, Files group: the SESSION's checkout ranked against what follows the `@`.
   *
   * By session rather than by `cwd`, unlike `project.files`: the list is "this session's workspace",
   * and a client-supplied directory is one more thing a caller could point somewhere else. The paths
   * are the ones `project.files` would rank, minus the files that exist to hold a secret
   * (`isSecretPath`) — a mention hands a file to the agent, and the keys are the one thing it must
   * never make easy to hand over. The listing is cached briefly per checkout, so a word typed after
   * the `@` costs one ranking per keystroke rather than one `git ls-files`.
   */
  "mentions.files": {
    params: z.object({
      sessionId: IdSchema,
      query: z.string().max(PROJECT_QUERY_MAX).default(""),
      limit: z.number().int().min(1).max(PROJECT_FILES_LIMIT_MAX).default(MENTION_FILES_LIMIT),
    }),
    result: ProjectFilesResultSchema,
  },
  /** The panes of a session's space that the `@` list can hand over as context (`tab-context.ts`):
   *  its browser tabs, documents, terminals and simulators, unarchived, with a page's address and a
   *  document's open file. Which of them are on screen is the window's to say, not the server's. */
  "tabs.list": {
    params: z.object({ sessionId: IdSchema }),
    result: z.object({ tabs: z.array(z.object({ itemId: IdSchema, kind: z.enum(TAB_KINDS), title: z.string(), favicon: z.string(), url: z.string().optional(), path: z.string().optional(), cwd: z.string().optional(), program: z.string().optional() })) }),
  },
  /** Read one pane as a send would, and say what it comes to — its size, and whether it was cut —
   *  without keeping any of it. What the card in the prompter shows before sending. */
  "tabs.preview": { params: z.object({ sessionId: IdSchema, tab: TabRefSchema }), result: TabCardSchema },
  /** `git add` for exactly these paths — per file, not per hunk. See git-write.ts for why. */
  "workspace.stage": { params: z.object({ cwd: z.string(), paths: z.array(z.string()).min(1) }), result: z.object({ ok: z.literal(true) }) },
  /** Take these paths back out of the index. Never touches the working tree. */
  "workspace.unstage": { params: z.object({ cwd: z.string(), paths: z.array(z.string()).min(1) }), result: z.object({ ok: z.literal(true) }) },
  /**
   * Commit, push and open a pull request as ONE action, each step reporting its own outcome.
   *
   * `commit: false` is the retry path — the flow "no upstream, set one?" leads back here with the
   * commit already made, and a second commit would be wrong. `setUpstream` is only ever true because
   * the user was shown `no-upstream` and said yes. A commit with a blank message is refused outright
   * (COMMIT_EMPTY_MESSAGE) rather than reported as an outcome: it is a mistake, not a state.
   */
  "workspace.ship": {
    params: z.object({
      cwd: z.string(), commit: z.boolean().default(true), message: z.string().default(""),
      push: z.boolean().default(true), setUpstream: z.boolean().default(false), openPr: z.boolean().default(false),
      /** Which checkout row this ship belongs to, for the durable log (Plan 14 W1). The pane names its
       *  environment rather than the server guessing from `cwd` — a path can be registered in two
       *  spaces, and a guess is exactly how a ship row lands in the wrong one. Null (an environment-less
       *  caller) ships exactly as before and logs nothing. */
      environmentId: IdSchema.nullable().default(null),
    }),
    result: ShipResultSchema,
  },
  /** The pull request `gh` finds for the branch checked out at `cwd`, by the same `gh pr view` the
   *  ship's PR leg asks before it opens one. Null when HEAD is detached, `gh` has none for the branch,
   *  or `gh` could not be asked. */
  "workspace.pullRequest": { params: z.object({ cwd: z.string() }), result: z.object({ url: z.string().nullable() }) },
  /** The durable ship log (Plan 14 W1), newest first, one space at a time — the space page's History
   *  tab interleaves these with checkpoints. Cursor pagination exactly as `notifications.list`:
   *  `cursor` is the previous page's `nextCursor`, opaque to clients. */
  "ships.list": {
    params: z.object({ spaceId: IdSchema, cursor: z.string().nullable().default(null), limit: z.number().int().min(1).max(200).default(100) }),
    result: z.object({ ships: z.array(ShipSchema), nextCursor: z.string().nullable() }),
  },

  /**
   * Durable runs — a goal that owns a session across attempts and survives restarts. One space at a
   * time, newest first; cursor pagination exactly as `ships.list` / `notifications.list`. `states`
   * narrows to a subset (the Tasks lens asks for the three live states); an empty array means all.
   */
  /* ── scheduled tasks ─────────────────────────────────────────────────────
     A schedule creates RUNS; it does not execute anything itself, so there is no state machine here
     to expose and no `approve`/`cancel` twin of the runs API. Everything below is CRUD plus one
     button (`runNow`), and every change is announced with `schedules.changed`. */
  "schedules.list": { params: z.object({ spaceId: IdSchema }), result: z.array(ScheduleSchema) },
  /** Refused when the expression will never fire. Validated here rather than at fire time: a
   *  schedule with a bad expression would otherwise sit in the list looking armed and do nothing,
   *  and for unattended work that failure can go unnoticed for weeks. */
  "schedules.create": { params: CreateScheduleSchema, result: ScheduleSchema },
  "schedules.update": { params: UpdateScheduleSchema, result: ScheduleSchema },
  "schedules.delete": { params: z.object({ id: IdSchema }), result: z.object({ deleted: z.boolean() }) },
  /** Fire once, now, WITHOUT moving the schedule's own clock — see `ScheduleService.runNow`. Answers
   *  the schedule, whose `lastRunId` now names the run this created. */
  "schedules.runNow": { params: z.object({ id: IdSchema }), result: ScheduleSchema },
  // Teammates (teammates.ts): permanent agents you message. Every change is broadcast as
  // `teammates.changed` with the space, and the clients re-read what they hold.
  "teammates.list": { params: z.object({ spaceId: IdSchema, archived: z.boolean().default(false) }), result: z.array(TeammateSchema) },
  "teammates.get": { params: z.object({ id: IdSchema }), result: TeammateSchema },
  /** Makes its home session too, so the page opens onto a composer. */
  "teammates.create": { params: CreateTeammateSchema, result: TeammateSchema },
  "teammates.update": { params: UpdateTeammateSchema, result: TeammateSchema },
  /** Archived teammates leave the Team list and `team_list`; their sessions stay. */
  "teammates.archive": { params: z.object({ id: IdSchema, archived: z.boolean().default(true) }), result: TeammateSchema },
  /** Makes `id` the space's Lead, or clears the Lead with null. Answers the space's teammates. */
  "teammates.setLead": { params: z.object({ spaceId: IdSchema, id: IdSchema.nullable() }), result: z.array(TeammateSchema) },
  "teammates.reorder": { params: ReorderTeammatesSchema, result: z.array(TeammateSchema) },
  /** Its home session, made now when it has none — what opening a teammate's page asks for. */
  "teammates.home": { params: z.object({ id: IdSchema }), result: z.object({ sessionId: IdSchema }) },
  /** The person's message to a teammate: a turn in its home session (made now when it has none),
   *  queued behind a live turn. */
  "teammates.message": { params: z.object({ id: IdSchema, text: z.string().trim().min(1).max(20_000), drivenBy: DrivenBySchema.optional() }), result: z.object({ sessionId: IdSchema }) },
  /** The Undo on a `team_set_access` line: puts the teammate back on `from`, when it is still on `to`.
   *  The person's alone, like `teams.access.set`. */
  "teammates.undoAccess": { params: z.object({ id: IdSchema, from: TeammatePermissionModeSchema, to: TeammatePermissionModeSchema }), result: TeammateSchema },
  /** Every session it started, and the ones handed on from them, newest first — its page's list. */
  "teammates.sessions": { params: z.object({ id: IdSchema }), result: z.array(TeammateTaskSessionSchema) },
  /** What the space's teammates cost between two moments, in the Team list's order, or one of them with
   *  `id`. The client owns the range, as `usage.summary`'s does. */
  "teammates.usage": { params: z.object({ spaceId: IdSchema, id: IdSchema.nullable().default(null), from: z.number().int(), to: z.number().int() }), result: z.array(TeammateUsageSchema) },
  /** A space's team board (team-board.ts): its open rows, and the ones closed in the last seven days. */
  "teams.board": { params: z.object({ spaceId: IdSchema }), result: z.array(BoardRowSchema) },
  /** A space's Team access (`TeamAccessSchema`): its setting, and each teammate's mode. */
  "teams.access.get": { params: z.object({ spaceId: IdSchema }), result: TeamAccessSchema },
  /** Puts every teammate in the space on `mode`, and every one made there later; null clears the
   *  setting and leaves each teammate's mode as it is. Answers once their sessions are in it. The
   *  person's alone: no agent tool reaches it, and a phone is refused. */
  "teams.access.set": { params: z.object({ spaceId: IdSchema, mode: TeamAccessModeSchema.nullable() }), result: TeamAccessSchema },
  /** `scheduleId` narrows to the runs one schedule fired — its history on the Scheduled page. */
  "runs.list": {
    params: z.object({ spaceId: IdSchema, scheduleId: IdSchema.nullable().default(null), states: z.array(RunStateSchema).default([]), cursor: z.string().nullable().default(null), limit: z.number().int().min(1).max(200).default(100) }),
    result: z.object({ runs: z.array(RunSchema), nextCursor: z.string().nullable() }),
  },
  /** One run plus its full attempt log, oldest attempt first. Null result = no such run (a run the
   *  caller holds can be deleted with its space under the click). */
  "runs.get": {
    params: z.object({ id: IdSchema }),
    result: z.object({ run: RunSchema, attempts: z.array(RunAttemptSchema) }).nullable(),
  },
  /**
   * Create a run and queue it. The call RETURNS as soon as the row exists — dispatch happens in the
   * background and every later transition arrives as `runs.changed`.
   *
   * **`dedupeKey` makes this idempotent, deliberately.** When the key already names a LIVE run of
   * this space, the existing run is returned unchanged rather than throwing: the caller is a poller
   * that cannot know whether it already fired, and making it distinguish "created" from "already
   * there" is exactly the bookkeeping the key exists to remove. `created` says which happened, for
   * callers that do care.
   */
  "runs.create": {
    params: z.object({
      spaceId: IdSchema,
      goal: z.string().min(1).max(8000),
      /** Omitted: derived from the goal's first words, like every other Realm title. */
      title: z.string().min(1).max(80).optional(),
      constraints: RunConstraintsSchema.nullable().default(null),
      dedupeKey: z.string().min(1).max(200).nullable().default(null),
      maxAttempts: z.number().int().min(1).max(10).default(1),
      /** Wall-clock deadline (epoch ms). Absolute, not a duration: a run outlives the process that
       *  started it, and a relative budget does not survive that. */
      deadlineAt: z.number().int().nullable().default(null),
    }),
    result: z.object({ run: RunSchema, created: z.boolean() }),
  },
  /** Cancel a live run: its current session is interrupted, the open attempt is closed `cancelled`,
   *  and the run goes terminal. A run that is ALREADY terminal is returned untouched — cancelling a
   *  finished run is a no-op, not an error (two windows can click it). */
  "runs.cancel": { params: z.object({ id: IdSchema }), result: RunSchema },
  /** Put a terminal run back on the queue for another attempt. The attempt COUNTER is preserved and
   *  `maxAttempts` is raised to fit if needed — an explicit human retry is not what the automatic
   *  attempt budget is there to stop. Refuses a run that is still live. */
  "runs.retry": { params: z.object({ id: IdSchema }), result: RunSchema },
  /**
   * Answer a `blocked` run: `approved: true` queues another attempt carrying `note` to the agent,
   * `approved: false` cancels it. THE HUMAN GATE — the one transition out of `blocked`, and the
   * reason unattended automation stops at a draft. Refuses a run that is not blocked.
   */
  "runs.approve": {
    params: z.object({ id: IdSchema, approved: z.boolean(), note: z.string().max(4000).nullable().default(null) }),
    result: RunSchema,
  },

  /**
   * The durable notifications feed (Plan 12 W5), newest first. GLOBAL — one feed across every space,
   * matching the sidebar row it feeds (the row sits above the space section). `cursor` is the previous
   * page's `nextCursor`, opaque to clients; `unread` is the whole feed's unread count and the ONE
   * source every badge renders — computed server-side, never by counting rows a client happens to hold.
   */
  "notifications.list": {
    params: z.object({ cursor: z.string().nullable().default(null), limit: z.number().int().min(1).max(200).default(100) }),
    result: z.object({ notifications: z.array(NotificationSchema), nextCursor: z.string().nullable(), unread: z.number().int() }),
  },
  /** Mark rows read: named `ids`, or `all: true` for the whole feed (global, deliberately — see
   *  `notifications.list`; there is no per-space feed for an "all" to leak across). Unknown ids are
   *  ignored, not errors: a row can be deleted (or already read from another window) under the click. */
  "notifications.markRead": {
    params: z.object({ ids: z.array(IdSchema).default([]), all: z.boolean().default(false) }),
    result: z.object({ ok: z.literal(true), unread: z.number().int() }),
  },
  /** Realm Mobile (Plan 28): the link to the relay, the paired phones and any open pairing window. */
  "remote.status": { params: z.object({}), result: RemoteStatusSchema },
  /** Opens a pairing window at the relay (5 minutes, 5 attempts) and returns the link its QR code
   *  carries. Starts the link if no phone was paired yet; a second call replaces the first window. */
  "remote.pair.start": { params: z.object({}), result: PairingWindowSchema },
  "remote.pair.cancel": { params: z.object({}), result: z.object({ ok: z.literal(true) }) },
  /** The owner's answer to `remote.pairRequest`. Only a yes adds the phone. */
  "remote.pair.answer": { params: z.object({ requestId: z.string(), accept: z.boolean() }), result: z.object({ ok: z.literal(true) }) },
  /** Remove: the relay forgets the phone's key and its open channel closes at once. */
  "remote.phones.remove": { params: z.object({ phoneId: z.string() }), result: z.object({ ok: z.literal(true) }) },
  /** Electron main's report of whether the owner is at this Mac: idle past two minutes, the screen
   *  locked, or no Realm window. Pushes go at once while away and wait two minutes otherwise. */
  "remote.away": { params: z.object({ away: z.boolean() }), result: z.object({ ok: z.literal(true) }) },
  /**
   * The reviewer recipe (Plan 13 W3): spawn a read-only reviewer session over this environment. The
   * call returns as soon as the reviewer session exists — the review itself takes minutes, and the
   * verdict arrives as a `review.changed` broadcast + a `review_done` notification when it settles.
   * One review per environment at a time (REVIEW_IN_FLIGHT otherwise). The reviewer is hard-capped
   * read-only (`plan` mode) and can never ship: review informs the human's ship click, never a
   * commit — see contracts/review.ts.
   */
  "review.request": { params: z.object({ environmentId: IdSchema }), result: z.object({ sessionId: IdSchema, itemId: IdSchema }) },
  /** The environment's latest persisted review verdict, or null (never reviewed, dismissed, or
   *  cleared by a ship). */
  "review.get": { params: z.object({ environmentId: IdSchema }), result: z.object({ review: ReviewResultSchema.nullable() }) },
  /** Dismiss the environment's persisted verdict (the diff-pane section's ✕). Server-side so every
   *  window's pane hears the `review.changed` that follows. */
  "review.dismiss": { params: z.object({ environmentId: IdSchema }), result: z.object({ ok: z.literal(true) }) },

  /* ── code review (v2): pull requests through the person's own `gh` ───────────────────────────
     Reads are cached on the server for as long as each is worth (code-review/service.ts); `force`
     skips the cache, which is what Refresh and "Check again" send. The one write is `submit`, and
     only the page's Submit button calls it — no agent tool reaches any of these. */
  /** Whether `gh` is installed and signed in, and as whom. */
  "codeReview.status": { params: z.object({ force: z.boolean().default(false) }), result: GhStatusSchema },
  /** One of the page's three lists, a page at a time; `cursor` is the previous page's `nextCursor`. */
  "codeReview.list": { params: z.object({ section: PrSectionSchema, cursor: z.string().nullable().default(null), force: z.boolean().default(false) }), result: PrPageSchema },
  /** Pull requests matching what was typed. A pasted link is not a search — the page opens it. */
  "codeReview.search": { params: z.object({ query: z.string().trim().min(1).max(256), cursor: z.string().nullable().default(null) }), result: PrPageSchema },
  "codeReview.detail": { params: z.object({ ref: PrRefSchema, force: z.boolean().default(false) }), result: PrDetailSchema },
  /** The changed files at `headSha`, without their patches — those come a screen at a time. */
  "codeReview.files": { params: z.object({ ref: PrRefSchema, headSha: z.string().min(1) }), result: PrFilesSchema },
  "codeReview.patches": { params: z.object({ ref: PrRefSchema, headSha: z.string().min(1), paths: z.array(z.string()).min(1).max(PR_PATCHES_PER_CALL) }), result: z.object({ patches: z.array(FileDiffSchema) }) },
  /** A file's lines at `headSha`, for opening an unchanged band. Null for a file GitHub will not
   *  hand over as text (too large, binary, or gone). */
  "codeReview.fileLines": { params: z.object({ ref: PrRefSchema, headSha: z.string().min(1), path: z.string().min(1) }), result: z.object({ lines: z.array(z.string()).nullable() }) },
  /** Post a review, exactly as composed — on the owner's click of Submit and nothing else. */
  "codeReview.submit": { params: SubmitReviewSchema, result: SubmittedReviewSchema },
  /** The profile's standing review instructions (the gear beside Review with…). */
  "codeReview.instructions": { params: z.object({ profileId: IdSchema }), result: ReviewInstructionsSchema },
  /** Refused, not trimmed, past `REVIEW_INSTRUCTIONS_MAX` (INSTRUCTIONS_TOO_LONG). */
  "codeReview.setInstructions": { params: z.object({ profileId: IdSchema, text: z.string() }), result: ReviewInstructionsSchema },
  /** The profile's reviewer — the model Review with… names, and the level and fast mode its card sets
   *  — or null until one is picked. An agent that cannot be held to read-only is refused. */
  "codeReview.reviewerPick": { params: z.object({ profileId: IdSchema }), result: z.object({ pick: ReviewerPickSchema.nullable() }) },
  "codeReview.setReviewerPick": { params: z.object({ profileId: IdSchema, pick: ReviewerPickSchema }), result: ReviewerPickSchema },
  "codeReview.pins": { params: z.object({ profileId: IdSchema }), result: z.object({ pins: z.array(PrSummarySchema) }) },
  "codeReview.setPinned": { params: z.object({ profileId: IdSchema, pr: PrSummarySchema, pinned: z.boolean() }), result: z.object({ pins: z.array(PrSummarySchema) }) },
  /**
   * Review with… — run a read-only reviewer session on the chosen model over the request's diff,
   * under the profile's saved instructions, at the level and speed the menu's card set. Returns as
   * soon as the session exists; its findings land as `codeReview.reviewChanged`. They are the
   * person's to keep or discard: nothing here posts.
   */
  "codeReview.review": { params: z.object({ ref: PrRefSchema, profileId: IdSchema, spaceId: IdSchema, projectId: IdSchema.nullable().default(null), agentKind: AgentKindSchema, model: z.string().nullable().default(null), effort: z.string().nullable().default(null),
    fastMode: z.boolean().default(false) }), result: PrReviewSchema },
  /** The request's latest reviewer run, or null. */
  "codeReview.reviewGet": { params: z.object({ ref: PrRefSchema }), result: z.object({ review: PrReviewSchema.nullable() }) },
  /**
   * Keep a pull request read while `holder` needs it — `tab:<itemId>`, `changes:<environmentId>` —
   * and answer its reading now. Holders are counted: the request is polled until the last one
   * unwatches, and a new holder reads it at once. Changes after this land as `codeReview.prChanged`.
   */
  "codeReview.watch": { params: z.object({ ref: PrRefSchema, holder: z.string().min(1).max(128) }), result: PrLiveSchema },
  "codeReview.unwatch": { params: z.object({ ref: PrRefSchema, holder: z.string().min(1).max(128) }), result: z.object({ ok: z.literal(true) }) },
  /** Every space of the profile and its projects, with the GitHub repository each checkout pushes to. */
  "codeReview.places": { params: z.object({ profileId: IdSchema }), result: z.object({ places: z.array(PrPlaceSchema) }) },
  /** The session this request's questions went to, while it still exists, and whether it has been
   *  kept in its space's list (`sessions.keep`) or is still the page's own. */
  "codeReview.thread": { params: z.object({ ref: PrRefSchema }), result: z.object({ sessionId: IdSchema.nullable(), spaceId: IdSchema.nullable(), kept: z.boolean() }) },
  /**
   * Ask about this pull request: the question goes to the request's session in the chosen place,
   * continuing it while it lives there; otherwise a new session starts with the request's context —
   * its link and summary, its diff as an attached file, and the checkout when the place has the
   * repository. A new session is unlisted until it is kept (`sessions.keep`); `kept` says which.
   */
  "codeReview.ask": { params: z.object({ ref: PrRefSchema, spaceId: IdSchema, projectId: IdSchema.nullable().default(null), agentKind: AgentKindSchema, model: z.string().nullable().default(null), effort: z.string().nullable().default(null),
    /** How the session a first question starts runs, as the prompter's card and permission chip set it
     *  before there was a session to set it on. Ignored for a thread that is carried on. */
    fastMode: z.boolean().default(false), permissionMode: z.string().nullable().default(null), text: z.string().trim().min(1),
    /** Files the person attached in the prompter, beside the request's own. */
    attachments: z.array(z.object({ path: z.string(), mime: z.string() })).default([]) }), result: z.object({ sessionId: IdSchema, kept: z.boolean() }) },

  /** Live runs and durable groups still waiting to deliver their report turn. Delivered reports
   *  remain in the session log as `delegation_completed` events. */
  "delegation.running": { params: z.object({ sessionId: IdSchema }), result: z.object({ running: z.array(DelegatedRunSchema), groups: z.array(DelegationGroupSchema).optional(),
    /** What one more of its sub-agents would be warned of, as `delegation.changed` carries it. */
    strain: DelegationStrainSchema.nullable().optional() }) },
  /** Requeue a report turn whose last delivery could not be confirmed. */
  "delegation.retry": { params: z.object({ sessionId: IdSchema, groupId: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /** One member's full report; a group carries only its clipped `summary`. Null when the group is not this session's. */
  "delegation.report": { params: z.object({ sessionId: IdSchema, groupId: IdSchema, childId: IdSchema }), result: z.object({ report: DelegationReportSchema.nullable() }) },
  /** The sessions this one delegated to — its sub-agents, settled ones included, newest first. A read
   *  of tables, not of the engine: it answers for runs the registry has already let go, and after a
   *  relaunch. A page of `limit` (CHILDREN_PAGE when absent; `null` is every one) started before
   *  `before`; `nextBefore` is where the next page starts, null when there is none. */
  "delegation.children": { params: z.object({ sessionId: IdSchema, limit: z.number().int().positive().nullable().optional(), before: ChildrenCursorSchema.optional() }),
    result: z.object({ children: z.array(DelegatedChildSchema),
      /** The ones the person took off the prompter's row of agents (`delegation.dismiss`). */
      dismissed: z.array(SubagentIdSchema).default([]),
      nextBefore: ChildrenCursorSchema.nullable().default(null),
      /** How many sub-agents the session has in all, every page together; absent from a server
       *  before it counted them. */
      total: z.number().int().nonnegative().optional() }) },
  /** One of the session's sub-agents, as `delegation.children` lists it (its own sub-agents under it).
   *  Null when `childId` is not one of this session's sub-agents. */
  "delegation.child": { params: z.object({ sessionId: IdSchema, childId: IdSchema }), result: z.object({ child: DelegatedChildSchema.nullable() }) },
  /** Add a teammate from the prompter's "+": started as this session's sub-agent through `agent_start`'s
   *  own path, and the session's agent told about it on its next message. */
  "delegation.addTeammate": { params: AddTeammateSchema, result: z.object({ childId: IdSchema, groupId: IdSchema.optional() }) },
  /** Take one of a session's sub-agents off its prompter's row. It keeps running if it was, and stays in
   *  the Agents tab; the row is the only thing that forgets it. */
  "delegation.dismiss": { params: z.object({ sessionId: IdSchema, id: SubagentIdSchema }), result: z.object({ dismissed: z.array(SubagentIdSchema) }) },
  /** What the Agents tab's composer offers: the models a sub-agent can be put on, and what this
   *  session itself runs — the one choice that needs no name at all. */
  "delegation.models": { params: z.object({ sessionId: IdSchema }), result: z.object({
    models: z.array(DelegableModelSchema), own: z.object({ kind: AgentKindSchema, label: z.string() }) }) },
  /** The session's Agents tab, as an item of its space: the one it has, or a new one. Its `refId` is
   *  the session's id — the tab is a view of that session and of nothing else. */
  "delegation.tab": { params: z.object({ sessionId: IdSchema }), result: z.object({ itemId: IdSchema }) },
  /**
   * Everything the Settings -> Usage tab draws, for one time range, in ONE call.
   *
   * One method rather than a family of them because the page's own rule is that the filter row scopes
   * every chart below it: a stat tile fetched separately from the chart under it can disagree with it
   * for a frame, and a reader who spots that stops trusting both. The server reads the range once and
   * every number on the page is a different grouping of that one read.
   *
   * `from`/`to` are absolute epoch ms - the client owns the presets, because "last 7 days" is a fact
   * about the reader's clock and the server has no business guessing their zone. `spaceId` and
   * `profileId` narrow the scope; both null is every space this machine has.
   */
  "usage.summary": {
    params: z.object({
      from: z.number().int(), to: z.number().int(),
      bucket: UsageBucketSchema.default("day"),
      spaceId: IdSchema.nullable().default(null),
      profileId: IdSchema.nullable().default(null),
    }),
    result: UsageSummarySchema,
  },
  /**
   * Days Realm was used, for the activity calendar — one row per local day that saw a sent message.
   *
   * Its own method rather than a field on `usage.summary` because it answers a different question
   * over a different window: the summary is scoped by the page's filter row, and this is a year of
   * every space regardless of what that row says. Folding it in would make the calendar change when
   * a reader narrowed the chart to one space, which is not what "days I used Realm" means.
   */
  "usage.activeDays": {
    params: z.object({ from: z.number().int(), to: z.number().int() }),
    result: z.array(UsageDaySchema),
  },
  /**
   * Settings ▸ Usage ▸ Cloud: spend per cloud account and the machines up on them. Answered from the
   * server's cache; `refresh` re-reads the free calls (machine lists, AWS Budgets, Blaxel billing)
   * but never brings a metered read (AWS Cost Explorer, GCP's BigQuery export) forward.
   */
  "cloud.spend": {
    params: z.object({ refresh: z.boolean().default(false) }),
    result: CloudSpendSnapshotSchema,
  },
  /** The credit the user has on a cloud account, typed into the Cloud card; null clears it. */
  "cloud.setCredit": {
    params: z.object({ provider: z.enum(CLOUD_CREDIT_PROVIDERS), amount: z.number().nonnegative().finite().nullable() }),
    result: z.object({ ok: z.literal(true) }),
  },
  /**
   * Delete Realm's own Keychain item for a provider (`realm-cloud-<provider>`) and forget what was
   * read with it. The gcloud, aws and bl sign-ins, their config files and the provider's machines are
   * left alone. AWS is refused unless the server runs with REALM_AWS_HOSTS=1, and Azure unless
   * it runs with REALM_AZURE_HOSTS=1.
   */
  "cloud.disconnect": {
    params: z.object({ provider: CloudSpendProviderIdSchema }),
    result: z.object({ ok: z.literal(true) }),
  },
  /** Write the monthly ceiling and its alert thresholds. Answers the STORED budget (thresholds
   *  normalized), so the client renders what was actually saved rather than what it sent. */
  "usage.setBudget": { params: UsageBudgetSchema, result: UsageBudgetSchema },
  /**
   * The page about you: lifetime tokens, the peak day, the longest turn, both streaks and the most
   * used models, efforts, skills and tools — over all of time and every space, in one read.
   *
   * No range and no scope, on purpose. A streak or a record is a fact about the person, and the
   * moment it is narrowed to a window it stops being one: the longest streak "in the last 30 days" is
   * a different and much less interesting number. "Today" is this machine's, as the calendar's days
   * are — Realm runs on the Mac whose calendar it is.
   */
  "usage.records": { params: z.object({}), result: UsageRecordsSchema },
  /**
   * The picture the page about you shows, as a path under the Realm home, or null for none.
   *
   * `avatar.set` COPIES the file it is given into the home and answers with the copy; the path it
   * was handed is never stored, so the picture survives the original being moved, edited or deleted,
   * and nothing outside the home is read again. `avatar.clear` deletes the copy.
   */
  "avatar.get": { params: z.object({}), result: z.object({ path: z.string().nullable() }) },
  "avatar.set": { params: z.object({ path: z.string().min(1) }), result: z.object({ path: z.string() }) },
  "avatar.clear": { params: z.object({}), result: z.object({ path: z.null() }) },
  /** Availability of the local Graphify extractor. `force` bypasses the shared probe cache. */
  "graphify.probe": {
    params: z.object({ force: z.boolean().default(false) }),
    result: z.object({ available: z.boolean(), version: z.string().nullable(), reason: z.string().nullable() }),
  },
  /** Rebuild a space's code graph in its primary checkout and report the generated graph. */
  "graphify.update": {
    params: z.object({ spaceId: IdSchema }),
    result: z.object({
      nodes: z.number().int().nonnegative(), links: z.number().int().nonnegative(),
      communities: z.number().int().nonnegative(), graphPath: z.string(),
    }),
  },
  /** Prices, context windows and reasoning efforts for the model picker, from a public catalog
   *  (`ModelCatalogService`). Never fails: an unreachable catalog answers with whatever was cached,
   *  or with `[]`, and the picker simply shows rows without prices. `force` refetches past the TTL —
   *  the same "check again" gesture `agents.probe` has. */
  "models.catalog": { params: z.object({ force: z.boolean().default(false) }), result: z.object({ rows: z.array(z.object({
    key: z.string(), label: z.string(), vendor: z.string(),
    priceIn: z.number().nullable(), priceOut: z.number().nullable(), context: z.number().nullable(),
    efforts: z.array(z.string()), blurb: z.string().nullable(),
  })) }) },
  /**
   * Every agent CLI's install and update situation: what is on this machine, where it came from, what
   * the provider has published, and the one command a click would run. `force` bypasses both caches
   * behind it — the thirty-second probe and the six-hour version sweep — and is what "Check for
   * updates" and the end of an install both use.
   */
  "cli.status": { params: z.object({ force: z.boolean().default(false) }), result: z.object({ rows: z.array(CliStatusSchema) }) },
  /**
   * Start the install or update `cli.status` offered for this kind, and answer with the exact command
   * now running. Output arrives as `cli.output` events and the outcome as `cli.done`.
   *
   * The server re-derives the command from its OWN status rather than taking one from the caller, and
   * refuses when that status does not currently offer this action. The gate lives here for the same
   * reason the app updater's does: a hand-crafted call must not be able to talk Realm into running a
   * package manager it decided not to offer.
   */
  "cli.run": { params: z.object({ kind: AgentKindSchema, action: CliActionSchema }), result: CliJobStartSchema },
  /**
   * The local Laya runtime Realm manages (`apps/server/src/laya`): its state, the install, the
   * Off/Shadow switch and the decision log. Every method answers the fresh status, and every change
   * is also broadcast as `laya.changed` — an install runs for minutes and reports as it goes.
   *
   * `laya.install` is the ONLY thing that downloads: about 1 GB of PyTorch and 0.8 GB of weights, into
   * `<REALM_HOME>/laya`. Nothing is fetched until it is called, and it refuses rather than guesses
   * when there is no Python it can use. `laya.setMode` refuses `shadow` before an install exists.
   */
  /**
   * `cloud.*` — cloud machines (Settings ▸ Devices). Each answers the fresh status. `cloud.status`
   * reads the gcloud sign-in, its billing accounts and the projects billed to the chosen one, and the
   * workspace bl is signed in to; nothing it calls costs anything. `cloud.hosts.add` makes a billed
   * machine of `spec`, or of the default shape without one, and `cloud.hosts.remove` deletes one and
   * its disk or volume: each is only ever the user's own click. `cloud.hosts.update` changes what a
   * Blaxel sandbox allows changing after create and refuses the rest. `cloud.hosts.answers` asks the
   * machine itself, not its provider's control plane, whether it is up: a sandbox whose memory changed
   * restarts, and Settings shows it Restarting until this says yes.
   */
  "cloud.status": { params: z.object({}), result: CloudStatusSchema },
  "cloud.gcp.choose": { params: z.object({ billingAccount: z.string().min(1), project: z.string().min(1).nullable() }), result: CloudStatusSchema },
  /** The Azure subscription Realm's machines go on, one the az sign-in lists as enabled. Refused
   *  unless the server runs with REALM_AZURE_HOSTS=1. */
  "cloud.azure.choose": { params: z.object({ subscription: z.string().min(1) }), result: CloudStatusSchema },
  "cloud.hosts.add": { params: z.object({ provider: DriverIdSchema, spaceId: IdSchema.nullable(), spec: CloudHostSpecSchema.optional(), accountId: z.string().min(1).optional() }), result: CloudStatusSchema },
  "cloud.hosts.update": { params: z.object({ id: IdSchema, spec: CloudHostSpecSchema }), result: CloudStatusSchema },
  "cloud.hosts.answers": { params: z.object({ id: IdSchema }), result: z.object({ answers: z.boolean() }) },
  "cloud.hosts.remove": { params: z.object({ id: IdSchema }), result: CloudStatusSchema },
  /** A sandbox's previews of its own ports, read from Blaxel each time and never kept. Add and remove
   *  apply at once, outside Edit's Save. Realm's own preview, and a new one on a port Blaxel or Realm
   *  keeps, are refused by the server whatever is sent. */
  "cloud.previews.list": { params: z.object({ id: IdSchema }), result: z.object({ previews: z.array(CloudPreviewSchema) }) },
  "cloud.previews.add": { params: z.object({ id: IdSchema, preview: CloudPreviewInputSchema }), result: z.object({ previews: z.array(CloudPreviewSchema) }) },
  "cloud.previews.remove": { params: z.object({ id: IdSchema, name: z.string().min(1) }), result: z.object({ previews: z.array(CloudPreviewSchema) }) },
  /** Stop using the account the provider's CLI is signed in to, and delete Realm's own Keychain key
   *  for the provider if there is one. The CLI sign-in and its config are left alone. */
  /** `accountId` names an account Realm stores; without it, the CLI sign-in. */
  "cloud.accounts.disconnect": { params: z.object({ provider: CloudAccountProviderSchema, accountId: z.string().min(1).optional() }), result: CloudStatusSchema },
  "cloud.accounts.reconnect": { params: z.object({ provider: CloudAccountProviderSchema, account: z.string().min(1), accountId: z.string().min(1).optional() }), result: CloudStatusSchema },
  /** Adds an account Realm stores. A browser sign-in waits for the user to finish it in the browser. */
  "cloud.accounts.add": { params: CloudAccountAddSchema, result: CloudStatusSchema },
  /** Deletes a stored account's Keychain item and config folder. Refused while machines are on it. */
  "cloud.accounts.remove": { params: z.object({ id: z.string().min(1) }), result: CloudStatusSchema },
  "cloud.accounts.setDefault": { params: z.object({ provider: CloudAccountProviderSchema, id: z.string().min(1) }), result: CloudStatusSchema },
  /** The drivers this build offers, each with what it asks for and can do, and the accounts connected
   *  for it. AWS is left out unless the server runs with REALM_AWS_HOSTS=1. */
  "computers.drivers": { params: z.object({}), result: z.array(ComputerDriverSchema) },
  /** Starts setting Realm up on a computer, from `from` and the steps after it (Try again), or from its
   *  first step. Answers at once with the steps as they stand; each change after that is a
   *  `computers.setup.changed`. A setup already running for it is left to run, and its steps answered. */
  "computers.setup": { params: z.object({ id: IdSchema, from: SetupStepIdSchema.optional() }), result: ComputerSetupSchema },
  /** Where a computer's setup is, for a window that opens after it started. */
  "computers.setup.get": { params: z.object({ id: IdSchema }), result: ComputerSetupSchema },
  /** Asks Realm on a computer its version and protocol and says how it fits this Mac's. A set-up
   *  computer that is older reads `needs-update` from then on, until it is updated. */
  "computers.version": { params: z.object({ id: IdSchema }), result: ComputerRealmSchema },
  /** The projects Realm on a computer has, in every space there, one per folder. */
  "computers.projects": { params: z.object({ id: IdSchema }), result: z.object({ projects: z.array(HostProjectSchema) }) },
  /** Clones `url` on a computer, into ~/realm/<repo> there, as a project in the space there that holds
   *  `spaceId`'s sessions. An SSH address is cloned over HTTPS, since this Mac's keys stay here. A
   *  private repo the computer cannot read is refused with GIT_AUTH. */
  "computers.clone": { params: z.object({ id: IdSchema, spaceId: IdSchema, url: z.string().min(1), branch: z.string().min(1).optional() }), result: HostProjectSchema },
  /** What "Clone this space's repo" would clone for this session, null when its checkout has no `origin`. */
  "computers.cloneSource": { params: z.object({ sessionId: IdSchema }), result: CloneSourceSchema.nullable() },
  /** Claude and Codex on a computer, as Realm there probes them. */
  "computers.agents": { params: z.object({ id: IdSchema }), result: z.array(ComputerAgentSchema) },
  /** Opens a terminal in `spaceId` logged in to the computer over SSH, running that sign-in there. */
  "computers.signIn": { params: z.object({ id: IdSchema, spaceId: IdSchema, what: ComputerSignInSchema }), result: z.object({ terminalId: IdSchema, itemId: IdSchema }) },
  /** Updates Realm on a computer to this Mac's version once no turn is running there, and goes back to
   *  the version it had if the new one fails its check. Answers at once, like `computers.setup`; `from`
   *  tries an update that stopped again from that step. */
  "computers.update": { params: z.object({ id: IdSchema, from: SetupStepIdSchema.optional() }), result: ComputerSetupSchema },
  /** The computers the person already reaches over SSH: the aliases in their `~/.ssh/config`, each as
   *  `ssh -G` resolves it, and the servers `realm remote add` saved. Reads those files and writes nothing. */
  "computers.ssh.hosts": { params: z.object({}), result: z.object({ hosts: z.array(SshConfigHostSchema), remotes: z.array(RemoteSuggestionSchema) }) },
  /** Logs in to a computer with the person's own SSH keys and runs `uname -sm`, changing nothing there.
   *  Its host key comes from their known_hosts; a host they have never connected to has its key read
   *  and answered unchecked, and is only logged in to once `hostKeys` names the keys they trusted. */
  "computers.ssh.check": { params: z.object({ ssh: SshTargetSchema, hostKeys: z.array(z.string().min(1)).min(1).optional() }), result: ExistingCheckSchema },
  /** Records a computer the person has, pins `hostKeys` as its host keys, and starts setting Realm up
   *  on it. Answers with its setup as it stands; `computers.setup.changed` reports the rest. */
  "computers.add": {
    params: z.object({ name: z.string().trim().min(1).max(64), spaceId: IdSchema.nullable(), ssh: SshTargetSchema, hostKeys: z.array(z.string().min(1)).min(1) }),
    result: ComputerSetupSchema,
  },
  /** Where a computer's own log file is (`~/Realm/logs/computers/<id>.log`). */
  "computers.log": { params: z.object({ id: IdSchema }), result: z.object({ path: z.string() }) },
  /** What Edit shows about a computer now: its provider asked afresh, its setup, labels and price, and
   *  exactly what Remove would delete. Edit asks again every few seconds while it is open. `ask: false`
   *  asks the provider nothing and answers a null status, for Remove's confirm. */
  "computers.state": { params: z.object({ id: IdSchema, ask: z.boolean().optional() }), result: ComputerStateSchema },
  /** Start and Stop, for a driver that can stop its computers. Each is only ever the person's click,
   *  and answers once the provider has done it. */
  "computers.start": { params: z.object({ id: IdSchema }), result: ComputerStateSchema },
  "computers.stop": { params: z.object({ id: IdSchema }), result: ComputerStateSchema },
  /** Saves Edit: a new name, labels, and the options its driver lets change. A change to anything its
   *  driver keeps fixed is refused before the provider is asked. */
  "computers.edit": { params: z.object({ id: IdSchema, edit: ComputerEditSchema }), result: ComputerStateSchema },
  /** Removes a computer and deletes what `computers.state` says Remove deletes: a machine Realm made and
   *  its disk, and Realm's key and token for it. A computer the person has is left as it is. */
  "computers.remove": { params: z.object({ id: IdSchema }), result: z.object({}) },
  /** For a computer Realm refuses because its host key changed: the key Realm trusted and the one it
   *  offers now, read with ssh-keyscan, which logs in to nothing. Only Realm's own window may ask. */
  "computers.hostKey.check": { params: z.object({ id: IdSchema }), result: HostKeyCheckSchema },
  /** Pins `keys`, the ones the person was shown, in place of the computer's pinned keys and tries again.
   *  Refused unless Realm refuses the computer for its key now, and when it offers other keys by then.
   *  Only Realm's own window may call it. */
  "computers.hostKey.trust": { params: z.object({ id: IdSchema, keys: z.array(z.string().min(1)).min(1) }), result: z.object({}) },
  /** Everything on each connected account labelled `made-by=realm` that no computer here holds, read
   *  from the providers that can list it. `problems` names an account that could not be asked. */
  "computers.made": { params: z.object({}), result: z.object({ made: z.array(MadeByRealmSchema), problems: z.array(z.string()) }) },
  /**
   * The LaTeX engine (`apps/server/src/latex`). `latex.status` reads what is on disk and never
   * downloads. `latex.install` is the only thing that does: it starts fetching the pinned Tectonic,
   * about 22 MB, into `<REALM_HOME>/latex` and answers at once; progress and the end arrive as
   * `latex.changed`. The download is checked against the checksum pinned in this build before
   * anything is unpacked or run. `latex.cancelInstall` stops it and removes the partial file.
   */
  "latex.status": { params: z.object({}), result: LatexEngineStatusSchema },
  "latex.install": { params: z.object({}), result: LatexEngineStatusSchema },
  "latex.cancelInstall": { params: z.object({}), result: LatexEngineStatusSchema },
  /**
   * Compile a project with `--untrusted --synctex`, into a fresh folder under `<REALM_HOME>/latex`
   * that replaces the last good output only on success. One compile per project at a time: a newer
   * call stops the running one, which then answers `superseded`, and a result older than the newest
   * call is dropped the same way. Every finished compile that was not superseded is also broadcast
   * as `latex.compiled`. Refused when the engine is not installed or the main file is outside the
   * project folder.
   */
  "latex.compile": { params: LatexCompileParamsSchema, result: LatexCompileResultSchema },
  /**
   * The paper an open `.tex` belongs to, so a section compiles as the paper that pulls it in through
   * \input, \include, \subfile or \import. Reads only `.tex` files inside the space's folders, each
   * cut at 512 KB, at most 200 of them. Null when no main file was found.
   */
  "latex.mainFile": { params: LatexMainFileParamsSchema, result: LatexMainFileSchema.nullable() },
  "latex.syncToPdf": { params: LatexSyncToPdfParamsSchema, result: LatexPdfPlaceSchema.nullable() },
  "latex.syncToSource": { params: LatexSyncToSourceParamsSchema, result: LatexSourcePlaceSchema.nullable() },
  /**
   * The paper's files and outline as on disk (`latex/paper-files.ts`), for the files and outline column.
   * Each file is cut at 512 KB; at most 200 `.tex` files and 200 pictures and bibliographies are listed.
   */
  "latex.paperFiles": { params: LatexPaperFilesParamsSchema, result: LatexPaperFilesSchema },
  /**
   * The paper as a ZIP, written into its own build folder for the person to save (`files.saveCopy`):
   * the files its last good compile read, as Tectonic listed them, and what its sources name, only
   * plain files inside the paper's folder and the space's folders, never one that holds secrets.
   * Same checks as a compile. What the paper names and the ZIP lacks comes back in `left`.
   */
  "latex.exportPaper": { params: LatexExportPaperParamsSchema, result: LatexExportPaperSchema },
  /**
   * A new paper from one of Realm's templates, in a new folder at the top of the workspace's folder
   * (the first free name from `name`), then opened in that workspace. Answers with main.tex's path,
   * relative to the workspace's folder. Never writes over a file.
   */
  "latex.newDocument": { params: LatexNewDocumentParamsSchema, result: z.object({ path: z.string() }) },
  "laya.status": { params: z.object({}), result: LayaStatusSchema },
  "laya.install": { params: z.object({}), result: LayaStatusSchema },
  "laya.setMode": { params: z.object({ mode: LayaModeSchema }), result: LayaStatusSchema },
  /** Removes every decision log file. The runtime and the checkpoint stay. */
  "laya.deleteLog": { params: z.object({}), result: LayaStatusSchema },
  /**
   * Fine-tune a checkpoint on this Mac, from the training set Realm ships and the decision log, then
   * score it on the benchmark's held-out split. It becomes the active checkpoint only if it beats the
   * active one there. Runs for tens of minutes; progress is `status.training`, broadcast as it goes.
   * Refused while installing, while a run is going, or with no install to train in.
   */
  "laya.train": { params: z.object({}), result: LayaStatusSchema },
  /** Stops a training run. Nothing it made is kept; the active checkpoint stays as it was. */
  "laya.cancelTraining": { params: z.object({}), result: LayaStatusSchema },
  /**
   * Keep the screens of `apps` while a person uses them on the device in pane `simulatorId` — Realm
   * reads, and never taps. `apps` are names as each app calls itself, each with a letter or a digit in
   * it; none is the app in front as it starts, and on the home screen that is a refusal. The next
   * training run learns from what is kept, which never leaves this Mac.
   */
  "laya.record": { params: z.object({ simulatorId: IdSchema, apps: z.array(z.string().trim().min(1).max(80).regex(/[\p{L}\p{N}]/u)).max(12).default([]) }), result: LayaStatusSchema },
  "laya.stopRecording": { params: z.object({}), result: LayaStatusSchema },
  /** Every recording and every screen it kept, gone. */
  "laya.deleteRecordings": { params: z.object({}), result: LayaStatusSchema },
  /**
   * Running a notebook's cells (`apps/server/src/notebooks`). `notebooks.setup` looks for a way to
   * start Jupyter for the notebook at `path` and starts nothing. `notebooks.installUv` runs Astral's
   * uv installer and answers `setup` for `path` after. It takes only `confirm: true`, which only the
   * person's confirmed click sends: Realm never installs uv on its own. `notebooks.kernel.start`
   * starts the folder's Jupyter Server if it is not up and a kernel for the notebook, or answers the
   * one already running it; it is refused with NO_JUPYTER when `setup` has no server.
   * `notebooks.run` queues `code` as cell `cellId` and answers at once: what it prints arrives as
   * `notebooks.output`, and where it stands as `notebooks.cell`.
   */
  "notebooks.setup": { params: z.object({ path: z.string().min(1) }), result: NotebookSetupSchema },
  "notebooks.installUv": { params: z.object({ confirm: z.literal(true), path: z.string().min(1) }), result: NotebookSetupSchema },
  "notebooks.kernel.start": { params: z.object({ spaceId: IdSchema, path: z.string().min(1) }), result: NotebookKernelSchema },
  "notebooks.kernels": { params: z.object({}), result: z.object({ kernels: z.array(NotebookKernelSchema) }) },
  "notebooks.run": { params: z.object({ kernelId: z.string().min(1), cellId: z.string().min(1).max(256), code: z.string() }), result: z.object({ ok: z.literal(true) }) },
  "notebooks.interrupt": { params: z.object({ kernelId: z.string().min(1) }), result: z.object({ ok: z.literal(true) }) },
  "notebooks.restart": { params: z.object({ kernelId: z.string().min(1) }), result: z.object({ ok: z.literal(true) }) },
  "notebooks.stop": { params: z.object({ kernelId: z.string().min(1) }), result: z.object({ ok: z.literal(true) }) },
  /**
   * What Realm costs this Mac in memory right now, by part — each session's engine, each MCP server,
   * each terminal, Laya, the simulators Realm booted, the windows and their browser panes — beside the
   * Mac's pressure, swap and load, and the other apps' sizes by name (`apps/server/src/resources`).
   * Read at most every few seconds however often it is asked: `fresh` skips that, for a page that
   * has just changed something.
   */
  "resources.snapshot": { params: z.object({ fresh: z.boolean().default(false) }), result: ResourceReportSchema },
  /** The idle windows the Memory page sets, as set and as memory pressure leaves them. */
  "resources.policies": { params: z.object({}), result: ResourcePoliciesSchema },
  /** Write one: a whole number of minutes (0 never), the count of hidden panes kept, or the adaptive
   *  switch. Answers every window as it now stands. */
  "resources.setPolicy": { params: z.object({ key: ResourcePolicyKeySchema, value: z.union([z.number().int().min(0).max(24 * 60), z.boolean()]) }), result: ResourcePoliciesSchema },
  /**
   * Free memory now: stop the engines that are idle, shut down the simulators Realm booted that nobody
   * is using, discard the hidden browser panes, or stop Laya between steps. The same "never interrupt"
   * rules as the policies; only the wait is skipped. Answers how many went.
   */
  "resources.free": { params: z.object({ action: FreeActionSchema }), result: z.object({ freed: z.number().int().nonnegative() }) },
  /**
   * What Realm keeps on disk, row by row, in the blocks it really holds (`storage/service.ts`): realm.db
   * and its unused pages, the worktrees, the browser partitions' Service Worker storage, Laya, the
   * backups and Claude's transcripts. A walk of every file's extents, so it is kept for a minute
   * however often it is asked; `fresh` measures again.
   */
  "storage.report": { params: z.object({ fresh: z.boolean().default(false) }), result: StorageReportSchema },
  /**
   * Clean the entries of one row that the person confirmed, each checked again first: a worktree
   * that has since gained uncommitted or unpushed work, or a session, is refused, never forced. The
   * database is compacted (VACUUM), never deleted. Browser data is the app's to clear, not the
   * server's, so `browser` is refused here.
   */
  "storage.clean": { params: z.object({ kind: StorageKindSchema, ids: z.array(z.string()).max(1000) }), result: StorageCleanResultSchema },
  "agents.probe": { params: z.object({ force: z.boolean().default(false) }), result: z.array(AgentProbeRowSchema) },
  /**
   * One agent's probe, fresh, for a screen that leads with one or two agents and must not wait on
   * the slowest of all of them — `agents.probe` answers when every adapter has, and an ACP agent's
   * model listing can take half a minute. The row also replaces that agent's in the cache
   * `agents.probe` serves. `null` for a kind with no adapter registered.
   */
  "agents.probeOne": { params: z.object({ kind: AgentKindSchema }), result: AgentProbeRowSchema.nullable() },
  "sessions.list":   { params: z.object({ spaceId: IdSchema }), result: z.array(SessionSchema) },
  /** Where each of a space's sessions left off: its newest reply's first line, or null where it has
   *  not replied — for the space's Sessions page to say without opening any. */
  "sessions.digest": { params: z.object({ spaceId: IdSchema }), result: z.array(z.object({ sessionId: IdSchema, lastReply: z.string().nullable() })) },
  /** Every session Realm holds, or every session in ONE profile — the client's sessionId→spaceId map
   *  for cross-space badges. Scoped by the server's space→profile join when `profileId` is given — the
   *  same rule `search.query` states, for the same reason: a client-side filter is not trusted to keep
   *  one profile's work out of another's surfaces.
   *
   *  As list rows (`SessionListRowSchema`): a window reads this at boot and on every reconnect, for
   *  every session in the home, and draws a session's options only once it opens it (`sessions.get`). */
  "sessions.listAll": { params: z.object({ profileId: IdSchema.nullable().default(null) }), result: z.array(SessionListRowSchema) },
  /** `sessions.listAll` with every session whole — for a reader that names each one's model, mode or
   *  checkout without opening it: the phone's lists, and the live scripts. */
  "sessions.listAllFull": { params: z.object({ profileId: IdSchema.nullable().default(null) }), result: z.array(SessionSchema) },
  /**
   * Record how far this user has read a session's transcript.
   *
   * Written under the same predicate the notifications feed already auto-reads by — the session is in
   * the focused pane, so you are looking at it — rather than on any open, because a pane restored
   * behind another one at launch is not something anybody has read.
   *
   * Monotonic server-side: a stale client cannot walk the mark backwards and resurrect a dot on a
   * session somebody has already caught up on.
   */
  "sessions.markSeen": { params: z.object({ id: IdSchema, seq: z.number().int() }), result: z.object({ ok: z.literal(true) }) },
  /**
   * The person's word that a session still has something to read: the read mark goes to one below the
   * newest event (at least 1, since 0 means never opened and draws nothing). `markSeen` still never
   * moves a mark back; this is the one call that does, because the person asked. A session with fewer
   * than two events is left as it is. Told to every client as `session.seen`, like a read.
   */
  "sessions.markUnread": { params: z.object({ id: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  "sessions.get":    { params: z.object({ id: IdSchema }), result: SessionSchema },
  /** `environmentId` pins the session to an existing checkout (the seam W2 uses to open one in a
   *  worktree). Omitted, the session lands in the project's checkout, or the space's primary.
   *  `permissionMode: null` (the instant-create paths, which never ask) means "the user's configured
   *  default" — resolved server-side from `DEFAULT_PERMISSION_MODE_KEY`, in ONE place, so the palette,
   *  ⌘N and "+" can never disagree about what a new session is allowed to do.
   *  `userDispatched` (Plan 13 W2, the ⌘⇧↩ gesture) records `dispatchedBy: { kind: "user-dispatch",
   *  sessionId: null }` on the row — the Tasks lens's seam. Deliberately a boolean and not a
   *  DispatchedBy: the agent origins (`agent_run`/`browser_agent_run`/`review`) are recorded by the
   *  server-side tools that create those children, and a client must not be able to claim them. */
  /**
   * `unlisted` creates the session with NO item row.
   *
   * An item is what puts a session in a space — the sidebar, the pinned grid, the command palette,
   * the Library and the layout all read `items`, so a session without one is genuinely in none of
   * them. That is what the quick chat is: a conversation that belongs to the app rather than to any
   * one space's list of work. It is deleted through `sessions.delete`, which already tolerates a
   * session with no item to take with it.
   *
   * `itemId` is null for exactly those, and for nothing else.
   */
  "sessions.create": { params: z.object({ spaceId: IdSchema, agentKind: AgentKindSchema, projectId: IdSchema.nullable().default(null), environmentId: IdSchema.nullable().default(null), model: z.string().nullable().default(null), effort: z.string().nullable().default(null), permissionMode: z.string().nullable().default(null), title: z.string().optional(), userDispatched: z.boolean().default(false), unlisted: z.boolean().default(false), host: z.string().default(LOCAL_HOST), deliveryId: DeliveryIdSchema.optional() }), result: z.object({ session: SessionSchema, itemId: IdSchema.nullable() }) },
  /** A new quick chat in `spaceId`: an unlisted session on the engine and model the Quick chat model
   *  setting names, whose engine is often already started (`QuickChatEngines`). Always a session that
   *  has never had a message. */
  "sessions.startQuickChat": { params: z.object({ spaceId: IdSchema }), result: z.object({ session: SessionSchema }) },
  /** `mentions`: the skill ids the prompter recognised as `@`-mentions in `text` (Plan 8 W4). The
   *  server re-validates each against the live library before anything resolves — a raw `@name` never
   *  reaches an agent wire, and a stale id degrades to plain text (see `mentions.ts`). */
  /** `text` may be empty ONLY when attachments or tabs carry the message (Plan 14 W5 — attachment-only
   *  sends). A message with neither is nothing at all and is refused here, not by an adapter.
   *
   *  `elements` is OPTIONAL rather than defaulted, and the prompter omits the key outright when the
   *  draft has no element chips — so a message that never touched a browser pane puts exactly the
   *  bytes on this wire that it always has. With `afterGroupId`, persist the prompt until the report
   *  turn settles. A client may reuse its `deliveryId` when retrying the RPC to avoid another prompt.
   *  Without it, a computer keeps the `deliveryId` a Mac sent (`host_deliveries`), and a resend returns
   *  the first result instead of sending the message again.
   *
   *  `spoken` says the text was transcribed from voice mode: the transcript marks it, and the agent is
   *  told its reply will be read aloud. */
  "sessions.send":   { params: z.object({ id: IdSchema, text: z.string(), attachments: z.array(z.object({ path: z.string(), mime: z.string() })).default([]), mentions: z.array(SkillIdSchema).max(32).default([]), elements: z.array(ElementChipSchema).max(MAX_ELEMENT_CHIPS).optional(), sessionRefs: z.array(SessionRefSchema).max(MAX_SESSION_REFS).optional(), mentionRefs: z.array(MentionRefSchema).max(MAX_MENTION_REFS).optional(), tabs: z.array(TabRefSchema).max(MAX_TAB_REFS).optional(), delivery: z.enum(["auto", "queue", "steer"]).default("auto"), afterGroupId: IdSchema.optional(), deliveryId: IdSchema.optional(), confirmedDeliveries: ConfirmedDeliveriesSchema, drivenBy: DrivenBySchema.optional(), relayed: RelayedSenderSchema.optional(), spoken: z.literal(true).optional(), fromView: AgentViewSenderSchema.optional() })
    .refine((p) => p.text.length > 0 || p.attachments.length > 0 || (p.tabs?.length ?? 0) > 0, { message: "a message needs text, an attachment or a tab" }), result: z.object({ ok: z.literal(true) }) },
  /** The Mac has the replies to these delivery ids, so the computer forgets them. Sent when the Mac
   *  has no other call to carry them in `confirmedDeliveries`. */
  "deliveries.confirm": { params: z.object({ ids: z.array(DeliveryIdSchema) }), result: z.object({ ok: z.literal(true) }) },
  /** A file a Mac attached to a message for a session on this computer, written to its attachments
   *  folder; `sessions.send` then names the returned path. `data` is the file in base64. */
  "files.put": { params: z.object({ name: z.string().min(1), mime: z.string(), data: z.string() }), result: z.object({ path: z.string() }) },
  /** Drop one message off the queue before its turn comes. `queuedId` rather than an index: the queue
   *  drains on its own as turns settle, so an index the prompter read a moment ago may already name a
   *  different message. Unknown ids are a no-op — the drain that removed it got there first. */
  "sessions.dequeue": { params: z.object({ id: IdSchema, queuedId: z.string().min(1) }), result: z.object({ ok: z.literal(true) }) },
  /** Every provider's plan quota as last reported, one row per agent kind — including the kinds that
   *  cannot report, which carry `unavailable` so a panel can say why instead of drawing empty bars. */
  "limits.get": { params: z.object({}), result: z.object({ limits: z.array(PlanLimitsSchema) }) },
  /** Send one queued message now, ahead of the turn it was waiting for. By id, and server-side, because
   *  the queue holds the mentions and element chips the message was composed with and `QueuedPrompt`
   *  does not — a prompter that re-sent the text it was shown would drop them. */
  "sessions.releaseQueued": { params: z.object({ id: IdSchema, queuedId: z.string().min(1) }), result: z.object({ ok: z.literal(true) }) },
  /**
   * Hold one queued message while it is edited, or let it go. A held message is not drained, and
   * neither is anything behind it — the queue's order is the order the user asked in. A settle that
   * found it held is owed its drain, paid when the hold lets go; a settle the USER caused (Stop) owes
   * nothing, so letting go after a Stop starts no turn. A hold expires on its own
   * (`QUEUE_HOLD_TTL_MS`) so a window closed mid-edit cannot strand the queue. One hold per session:
   * the last one wins.
   *
   * `held: false` in the answer to a hold means the message is gone — it was sent before the edit
   * began — and the prompter should not open an editor on it.
   */
  "sessions.holdQueued": { params: z.object({ id: IdSchema, queuedId: z.string().min(1), held: z.boolean() }), result: z.object({ ok: z.literal(true), held: z.boolean() }) },
  /**
   * Replace a queued message's text, keeping its place in the queue, and let go of its hold.
   *
   * Every queue change is synchronous on the server, so this cannot interleave with the drain: the
   * message is either still queued and takes the edit, or already gone and the answer is
   * `edited: false` — the prompter then puts the text in the draft rather than losing it. Element
   * chips and named things whose `@[…]` token the edit removed are dropped from what is delivered.
   */
  "sessions.editQueued": { params: z.object({ id: IdSchema, queuedId: z.string().min(1), text: z.string(), attachments: z.array(z.object({ path: z.string(), mime: z.string() })).optional(), drivenBy: DrivenBySchema.optional() })
    .refine((p) => p.text.length > 0 || (p.attachments?.length ?? 1) > 0, { message: "a message needs text or at least one attachment" }), result: z.object({ edited: z.boolean() }) },
  /**
   * Move one queued message to a new place in the queue: in front of `before`, or to the end when
   * `before` is null. By ids rather than indices for the reason `sessions.dequeue` gives — the queue
   * drains on its own, so an index read a moment ago may name another message. A move whose message
   * or anchor has already gone out is a no-op. Moving a message in front of a held head lets go of
   * the drain that head was stopping: the new head is next, and nothing is holding it.
   */
  "sessions.moveQueued": { params: z.object({ id: IdSchema, queuedId: z.string().min(1), before: z.string().min(1).nullable() }), result: z.object({ ok: z.literal(true) }) },
  /** The queue as it stands, for a pane that has just mounted. Live changes arrive on `session.queue`;
   *  this is the initial read, the same split `sessions.events` and `session.event` already use.
   *  `move` is a move waiting behind the turn or under way, which waits ahead of the queue. */
  /** The reply streaming now, as far as it has got — the text its `assistant_delta`s have spelled out,
   *  which is in no stored event until its `assistant_text` lands. `seq` is the session's last stored
   *  event when this was read: a client that opens a session mid-turn applies the events it holds up
   *  to `seq`, then this text, then the deltas that follow (each carries its `at`). */
  "sessions.streaming": { params: z.object({ id: IdSchema }), result: z.object({ seq: z.number().int(), message: StreamedMessageSchema.nullable() }) },
  "sessions.queued": { params: z.object({ id: IdSchema }), result: z.object({ queued: z.array(QueuedPromptSchema), move: PendingMoveSchema.nullable().optional(), turn: QueueTurnSchema.nullable().optional() }) },
  /** `subAgents` also stops every sub-agent running or waiting under it, down the line; `only`, those
   *  alone. Answered from protocol 3: an older server reads it as a plain Stop. `subAgentsOlderThanMs`
   *  leaves be a sub-agent started more recently than that. */
  "sessions.interrupt": { params: z.object({ id: IdSchema, subAgents: z.enum(["too", "only"]).optional(), subAgentsOlderThanMs: z.number().int().nonnegative().optional(), deliveryId: DeliveryIdSchema.optional(), confirmedDeliveries: ConfirmedDeliveriesSchema }), result: z.object({ ok: z.literal(true) }) },
  /** The reader's verdict on one assistant message, appended to that session's own event log and
   *  going nowhere else — there is no endpoint behind this and no aggregate anywhere. `rating: null`
   *  retracts an earlier one. */
  "sessions.recordFeedback": { params: z.object({ id: IdSchema, messageId: z.string().min(1), rating: z.enum(["up", "down"]).nullable() }), result: z.object({ ok: z.literal(true) }) },
  /** The turns the reader saved in one session (saved-turns.ts), as the seqs of their prompts' events,
   *  in the log's order. Live changes arrive on `session.saved`; this is the read a pane mounts with. */
  "sessions.saved": { params: z.object({ id: IdSchema }), result: z.object({ seqs: z.array(z.number().int()) }) },
  /** Save one turn, or unsave it. `seq` names the prompt's own `user_message` event and nothing else:
   *  any other event, or one of another session's, is refused rather than saved as a stray number.
   *  Saving what is saved, or unsaving what is not, changes nothing. Answers with the session's set. */
  "sessions.setSaved": { params: z.object({ id: IdSchema, seq: z.number().int(), saved: z.boolean() }), result: z.object({ seqs: z.array(z.number().int()) }) },
  /** `answers` rides along only for a question: question id -> what was chosen or typed, several as a
   *  list. Deliberately a record of strings rather than a free-form input override — the UI answers a
   *  question, it never gets to rewrite the tool's arguments — and each answer is held to the card it
   *  was asked with before it goes anywhere (`normalizeAnswers`). */
  "sessions.respondPermission": { params: z.object({ id: IdSchema, requestId: z.string(), decision: z.enum(["allow", "allow_always", "deny"]), answers: AskAnswersSchema.optional(), scope: z.enum(ALWAYS_SCOPES).optional(), deliveryId: DeliveryIdSchema.optional(), confirmedDeliveries: ConfirmedDeliveriesSchema }), result: z.object({ ok: z.literal(true) }) },
  /** `fastMode` is a REQUEST — see `Session.fastMode`. The server records it and hands it to the
   *  adapter; whether the harness honours it comes back on the `usage` event. `effort: null` is "the
   *  model's own default", and reaches a running session as much as a level does; `model: null` is the
   *  agent's own default model, which the picker's Default row asks for. */
  "sessions.setOptions": { params: z.object({ id: IdSchema, model: z.string().nullable().optional(), effort: z.string().nullable().optional(), permissionMode: z.string().optional(), fastMode: z.boolean().optional(), deliveryId: DeliveryIdSchema.optional(), confirmedDeliveries: ConfirmedDeliveriesSchema }), result: SessionSchema },
  /** Re-point an untouched session at another agent. Server-guarded: rejected (SESSION_STARTED) once the
   *  session has any event — a transcript belongs to the agent that produced it. Clears `model`, since a
   *  model id from the old kind means nothing to the new one. */
  "sessions.setAgent": { params: z.object({ id: IdSchema, agentKind: AgentKindSchema }), result: SessionSchema },
  /**
   * Move a session that HAS run onto another agent, in place: Realm writes a hand-off note of the
   * conversation (the ask, decisions, what changed, open questions, the last turns verbatim) on the
   * frontier model, saves it under its home's `handoffs/`, and the new agent's first start is handed
   * it as system context with the file's path. A `handoff` event with `reason: "switch"` says so on
   * the transcript. Refused while a turn is live (SESSION_BUSY) — a switch is about the next turn.
   * An untouched session is simply re-pointed, as `setAgent` does. `model: null` is the new agent's
   * own default; `effort` likewise.
   */
  /**
   * Run a session on another account of its agent (`accounts.ts`). The provider's own record of the
   * conversation is copied into the new account's folder so it resumes there as it was; where that
   * cannot be done, the conversation is carried as text the way a switch carries it. Refused while a
   * turn is live (SESSION_BUSY). `accountId: null` is the CLI's own default account.
   */
  "sessions.setAccount": { params: z.object({ id: IdSchema, accountId: z.string().nullable() }), result: SessionSchema },
  "sessions.switchAgent": { params: z.object({ sessionId: IdSchema, agentKind: AgentKindSchema, model: z.string().nullable().optional(), effort: z.string().nullable().optional() }), result: SessionSchema },
  /**
   * The space's failover policy: whether a stalled turn retries, and which agents it may be handed
   * to when retrying is not the answer (`failover.ts`).
   *
   * Space-scoped rather than session-scoped, because the chain is a statement about which agents you
   * are willing to have do your work — and about who gets billed for it — which does not change from
   * one session to the next. `set` returns what was actually stored: kinds this build has no adapter
   * for are dropped rather than refused, so the client renders the truth instead of its request.
   */
  "failover.get": { params: z.object({ spaceId: IdSchema }), result: FailoverPolicySchema },
  "failover.set": { params: z.object({ spaceId: IdSchema, policy: FailoverPolicySchema }), result: FailoverPolicySchema },
  /** Re-point an untouched session at another of its space's environments (the under-strip's workspace
   *  selector, Plan 12 W1). Server-guarded exactly like `setAgent`: rejected (SESSION_STARTED) once the
   *  session has any event — a transcript's cwds, checkpoints and terminal all belong to the checkout
   *  that produced them. Cross-space environments are refused (ENVIRONMENT_WRONG_SPACE). `cwd` follows,
   *  since it is derived from the environment row on every read. */
  "sessions.setEnvironment": { params: z.object({ id: IdSchema, environmentId: IdSchema }), result: SessionSchema },
  /** Puts an untouched session on another computer (the machine chip), and on a project there (the
   *  project chip beside it), or back on this Mac with `LOCAL_HOST`. Guarded like `setEnvironment`:
   *  rejected (SESSION_STARTED) once the session has any event. The session is made on that computer
   *  with its first message. */
  "sessions.setHost": { params: z.object({ id: IdSchema, host: z.string().min(1), project: HostProjectSchema.nullable().default(null) }), result: SessionSchema },
  /** Move an untouched session to another space (the sidebar's "Move to space…"). Server-guarded
   *  exactly like setAgent/setEnvironment: rejected (SESSION_STARTED) once the session has any event.
   *  Re-points environment_id at the destination space's primary checkout and clears project_id — a
   *  project is space-scoped and the old one names nothing in the destination. Any open terminal panel
   *  is torn down (its pty was rooted at the OLD cwd). The item is appended to the destination space's
   *  list; the origin space drops it via items.changed the same way sessions.delete does. Moving to the
   *  space a session is already in is a no-op, even once it has run. */
  "sessions.moveToSpace": { params: z.object({ id: IdSchema, spaceId: IdSchema }), result: SessionSchema },
  /** Keep a quick chat: the `unlisted` session gets its item in `spaceId`, moving there first
   *  (`sessions.moveToSpace`, with everything that carries) when it ran somewhere else. From then on
   *  it is an ordinary session of that space. Keeping one that already has an item moves it and makes
   *  no second item. */
  "sessions.keep": { params: z.object({ id: IdSchema, spaceId: IdSchema }), result: z.object({ session: SessionSchema, itemId: IdSchema }) },
  /** What moving this session would carry and leave behind, and where it can go (the Move sheet). */
  "sessions.moveOptions": { params: z.object({ id: IdSchema }), result: MoveOptionsSchema },
  /**
   * Move a started session to another checkout of its space, or to a new worktree, mid-conversation
   * (`session-move.ts`). The session keeps its id and transcript; its uncommitted changes are copied
   * across from a checkpoint taken first, and the source checkout is left as it was unless
   * `keepSourceChanges` is false, which resets it to HEAD afterwards (the checkpoint undoes that).
   *
   * Answers once the move has committed (`moved`) — or, for `after-turn` during a turn, once it is
   * queued. A move that fails puts everything back, writes `move_failed`, and rejects with
   * MOVE_FAILED. Refused for a teammate's chat, while a sub-agent it started is running
   * (SESSION_MOVE_REFUSED), mid-turn with `when: "now"` (SESSION_BUSY), while another move or switch
   * is under way (SESSION_SWITCHING), and unless `when` is `stop`, while the agent runs background
   * work the move would stop (MOVE_STOPS_WORK).
   */
  "sessions.move": { params: z.object({ id: IdSchema, to: MoveTargetSchema, keepSourceChanges: z.boolean().default(true), when: MoveWhenSchema.default("now") }), result: SessionSchema },
  /** Drop a move queued behind the turn, or stop one under way before it commits (it rolls back
   *  as a failure would). `cancelled` is false when there was nothing left to stop. */
  "sessions.cancelMove": { params: z.object({ id: IdSchema }), result: z.object({ cancelled: z.boolean() }) },
  /** Of `ids`, the sessions whose agent can act without being sent anything: mid-turn, waiting on
   *  someone, or running work it started in the background or a schedule of its own. Another
   *  computer's Realm asks before it lets its link here go, since a turn one of these starts by itself
   *  reaches only a connected client. */
  "sessions.holding": { params: z.object({ ids: z.array(IdSchema) }), result: z.object({ ids: z.array(IdSchema) }) },
  /** What a session on another computer holds for it, and whether that computer is stopped
   *  (`sessions.held.changed` says when it changes). Nothing held for a session on this Mac. */
  "sessions.held": { params: z.object({ id: IdSchema }), result: SessionHeldSchema.nullable() },
  /** The sessions any of `ids` started here (sub-agents, reviews, browser agents), for another
   *  computer's Realm that mirrors `ids` and shows them under each as its own. Answered from protocol 3. */
  "sessions.children": { params: z.object({ ids: z.array(IdSchema) }), result: z.object({ sessions: z.array(SessionSchema) }) },
  /** A session's stored events, oldest first: the first `limit` after `afterSeq` — or, with `beforeSeq`,
   *  the newest `limit` before it, which is how a transcript opens on its end and pages back as the
   *  reader scrolls up. `types` keeps only those kinds. */
  "sessions.events":  { params: z.object({ id: IdSchema, afterSeq: z.number().int().default(0), limit: z.number().int().default(2000),
    beforeSeq: z.number().int().optional(), types: z.array(SessionEventTypeSchema).optional() }), result: z.array(StoredSessionEventSchema) },
  /** How a transcript opens, in one round trip: the newest `limit` events, and the newest `carriedLimit`
   *  of the `carriedTypes` from anywhere in the log (what the prompter and the meter read off the log's
   *  last word on them, which the end may not reach). */
  "sessions.tail": { params: z.object({ id: IdSchema, limit: z.number().int(), carriedTypes: z.array(SessionEventTypeSchema), carriedLimit: z.number().int() }),
    result: z.object({ events: z.array(StoredSessionEventSchema), carried: z.array(StoredSessionEventSchema) }) },
  /** The harness sub-agents a session started before `beforeSeq` — its own `HARNESS_AGENT_TOOLS` calls,
   *  not one a sub-agent made inside itself — each with its result and the `background_task` events
   *  naming it, wherever in the log those landed. Oldest first. What lists the agents of the stretch a
   *  long session's transcript has not read, without reading that stretch. */
  "sessions.harnessAgents": { params: z.object({ id: IdSchema, beforeSeq: z.number().int() }), result: z.array(StoredSessionEventSchema) },
  /** Get-or-create the session's terminal side panel (W4), at the session's cwd. Idempotent: the pty is
   *  spawned on the FIRST call and only then — a session whose panel is never opened never has one. */
  "sessions.openTerminal": { params: z.object({ id: IdSchema }), result: z.object({ terminalId: IdSchema, itemId: IdSchema }) },
  /** Native terminal (`SESSION_VIEW_KEY`): stop Realm's engine for the session and run the agent's own
   *  TUI on the same conversation, in a terminal no listing shows. Idempotent while it runs. Refused
   *  mid-turn, and for an agent with no TUI that can resume it. `face` is the window's light or dark,
   *  which picks the agent's theme that draws in the terminal's sixteen colours — Realm's. */
  "sessions.openTui": { params: z.object({ id: IdSchema, cols: z.number().int().default(80), rows: z.number().int().default(24), face: z.enum(["light", "dark"]).optional() }), result: z.object({ terminalId: IdSchema }) },
  /** Leaving Native terminal: end the TUI, so the next prompt resumes the conversation on Realm's engine. */
  "sessions.closeTui": { params: z.object({ id: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /**
   * "Fork from here" (Plan 16 W3): a NEW worktree restored to this checkpoint's captured tree, plus a
   * NEW session pinned to it, `dispatchedBy: { kind: "fork", sessionId: <ancestor> }`. The ancestor
   * session, its environment and its checkpoints are left byte-untouched — the restore machinery runs
   * against the fresh worktree only, never in place. A fork does not carry the provider
   * conversation — Claude's truncating resume forks the chain of the session it NAMES, and a fork
   * makes a session with no provider id — so the fork is a WORKSPACE fork: the
   * ancestor transcript up to the checkpoint rides into the new session as fenced text, truncated at
   * a stated cap — and the UI says exactly that.
   *
   * Refused when the checkpoint was not taken by a session turn (FORK_NO_SESSION — there is no
   * transcript or agent setup to fork), when that session has since been deleted (FORK_SESSION_GONE),
   * and when the checkpoint's git objects are gone (CHECKPOINT_GONE).
   */
  /** `agentKind` forks the conversation onto a DIFFERENT agent — Claude's work continued by Codex.
   *  Omitted keeps the ancestor's, which is the ordinary fork. A fork is the one place a session may
   *  change agents by hand, and it is coherent there for the same reason failover's handoff is: the
   *  provider conversation is not moved, it is carried across as written text. */
  "sessions.fork": { params: z.object({ checkpointId: IdSchema, agentKind: AgentKindSchema.optional() }), result: z.object({ session: SessionSchema, itemId: IdSchema, environment: EnvironmentSchema }) },
  /** A fork of the session as its files stand now: a checkpoint taken this moment, then `sessions.fork`
   *  from it. The fork records `forkedFrom`. With `prompt`, the fork starts on it; without, nothing
   *  runs until someone writes to it. Refused where the checkout is not a git repository. */
  "sessions.forkNow": { params: z.object({ id: IdSchema, title: z.string().trim().min(1).max(40).optional(), prompt: z.string().trim().min(1).max(8_000).optional(), agentKind: AgentKindSchema.optional() }), result: z.object({ session: SessionSchema, itemId: IdSchema, environment: EnvironmentSchema }) },
  /** A side chat: a session in the SAME checkout as `id`, in Plan, carrying its conversation so far as
   *  text. No checkpoint and no worktree. `dispatchedBy: { kind: "side_chat", sessionId: id }`. */
  "sessions.sideChat": { params: z.object({ id: IdSchema }), result: z.object({ session: SessionSchema, itemId: IdSchema }) },
  /** A fork's or side chat's result, queued into the session it came from as the fork's words. Code is
   *  not merged. Refused for a session that is no fork (NOT_A_FORK) and when the source was deleted
   *  (FORK_SESSION_GONE). Answers with the source's id. */
  "sessions.mergeBack": { params: z.object({ id: IdSchema, summary: z.string().trim().min(1).max(8_000) }), result: z.object({ sessionId: IdSchema }) },
  "sessions.delete": { params: z.object({ id: IdSchema }), result: z.object({ ok: z.literal(true) }) },
  /**
   * Boards (`apps/server/src/canvas/board-service.ts`, the one writer of a board's board.json and
   * comments.json). `board` is a `.board` folder relative to the space's own folder, or absolute inside
   * any of its folders. `canvas.read` answers with the board and the bodies of the cards named in
   * `bodies`; a broken board.json answers with the last good state and `broken` set. `canvas.apply`
   * makes one change and answers with its inverse; thirty cards in one `card.add` are one write and one
   * `canvas.changed`. `canvas.select` keeps the window's selection in the server's memory, never in the
   * file. `canvas.restore` is Restore last good: it keeps the broken file as board.json.broken first.
   */
  "canvas.read": { params: CanvasReadParamsSchema, result: BoardStateSchema },
  "canvas.apply": { params: CanvasApplyParamsSchema, result: BoardApplyResultSchema },
  "canvas.select": { params: CanvasSelectParamsSchema, result: z.object({ ok: z.literal(true) }) },
  /** The Ask box on a board: the words into `sessionId` as a message, the card and its element attached (`boardAskContext`). Queued behind a turn under way. */
  "canvas.ask": { params: CanvasAskParamsSchema, result: z.object({ ok: z.literal(true) }) },
  "canvas.restore": { params: CanvasRestoreParamsSchema, result: BoardStateSchema },
  /**
   * The component libraries a board's screens can use (`canvas/library.ts`): each id once, from the
   * place that wins (the board's own, then the person's imports on this Mac, then Realm's kits), with
   * its license and its components' axes and values. `notices` names libraries the board lists that
   * are not on this Mac.
   */
  "canvas.libraries": { params: BoardRefSchema, result: CanvasLibrariesResultSchema },
  /**
   * A picture of every component of one library, each in its first variant on a cell of one sheet
   * (`LIBRARY_SHEET_CELL`), drawn from one page as a screen is: the Library panel's tiles are its cells.
   * `board` is as `canvas.cardPage` takes it. UNAVAILABLE while no Realm window is open.
   */
  "canvas.libraryPicture": {
    params: z.object({ spaceId: IdSchema, board: z.string().min(1), library: z.string().min(1) }),
    result: CanvasLibraryPictureResultSchema,
  },
  /**
   * A board's screen card, served as an agent view is (`canvas/card-page.ts`): a host of its own, the
   * fixed policy, the board's own pictures and fonts written in, and the board's first script. `board`
   * is the `.board` folder relative to the space's folder, `card` the card's file relative to the board.
   * Released with `apps.release` when the frame goes.
   */
  "canvas.cardPage": {
    params: z.object({ spaceId: IdSchema, board: z.string().min(1), card: z.string().min(1) }),
    result: z.object({ url: z.string(), origin: z.string() }),
  },
  /**
   * A picture of a screen card at its size `w` by `h`, as base64 PNG at twice that, or less for a card
   * whose picture would pass the server's cap on its longest side (Boards C6): drawn
   * in main's hidden window from the page as served, and kept in Realm's cache by what was served.
   * `urgent` (a Save) goes ahead of the pictures the board asks for itself. UNAVAILABLE while no
   * Realm window is open.
   */
  "canvas.cardPicture": {
    params: z.object({
      spaceId: IdSchema, board: z.string().min(1), card: z.string().min(1),
      w: z.number().finite().positive(), h: z.number().finite().positive(), urgent: z.boolean().optional(),
    }),
    result: z.object({ png: z.string() }),
  },
  /**
   * Figma (Boards K4, `canvas/figma/`). `figmaStatus` says whether a token is kept and whose it is.
   * `figmaConnect` checks the token with Figma before keeping it, and answers with what is wrong when
   * Figma refuses it or it lacks `file_content:read` or `library_content:read`; nothing ever answers
   * with the token again. `figmaDisconnect` forgets it. Only Realm's own window may call these three.
   *
   * `figmaLook` reads a link's file once (`files?depth=2`): its pages, and on each the component sets,
   * components and frames a person can pick, the link's own node first. `figmaImport` starts a
   * background job, one per board, and answers at once; `canvas.figma.progress` carries it, and
   * `figmaJob` reads the board's latest. `figmaCancel` stops a job before anything is written.
   * `figmaRefresh` gets the latest of what a library or a screen came from: it asks for the file's
   * version first, and starts an import only when that has moved on.
   */
  "canvas.figmaStatus": { params: z.object({}), result: FigmaStatusSchema },
  "canvas.figmaConnect": { params: FigmaConnectParamsSchema, result: FigmaStatusSchema },
  "canvas.figmaDisconnect": { params: z.object({}), result: FigmaStatusSchema },
  "canvas.figmaLook": { params: FigmaLookParamsSchema, result: FigmaLookResultSchema },
  "canvas.figmaImport": { params: FigmaImportParamsSchema, result: z.object({ job: z.string() }) },
  "canvas.figmaJob": { params: BoardRefSchema, result: FigmaJobSchema.nullable() },
  "canvas.figmaCancel": { params: z.object({ job: z.string().min(1) }), result: z.object({ cancelled: z.boolean() }) },
  "canvas.figmaRefresh": { params: FigmaRefreshParamsSchema, result: FigmaRefreshResultSchema },
} as const;

export type MethodName = keyof typeof Methods;
export type MethodParams<M extends MethodName> = z.input<(typeof Methods)[M]["params"]>;
export type MethodResult<M extends MethodName> = z.infer<(typeof Methods)[M]["result"]>;

export const Events = {
  /** One chunk of a running install's output. Broadcast rather than sent to the asking client: the
   *  Settings page and a session's install card can both be watching the same install. */
  "cli.output": z.object({ id: z.string(), kind: AgentKindSchema, chunk: z.string() }),
  /** An install or update finished. The probe and the version sweep have already been re-run by the
   *  time this lands, so a client that refetches `cli.status` on it reads the new machine. */
  "cli.done": z.object({ id: z.string(), kind: AgentKindSchema, ok: z.boolean(), code: z.number().nullable(), error: z.string().nullable() }),
  /** A space-less agent sign-in moved (`AgentSignInSchema`). Broadcast: the first run in any window
   *  may be the one watching. */
  "agentSignIn.changed": AgentSignInSchema,
  /** An account was added, renamed, removed, or a CLI said something new about one. */
  "accounts.changed": z.object({}),
  /** Laya's status changed: an install step moved, the runtime came up or went down, a row was
   *  logged, the log was deleted. Carries the whole status, which is small. */
  "laya.changed": LayaStatusSchema,
  /** The LaTeX engine's install moved: bytes arrived, it finished, failed or was cancelled. Carries
   *  the whole status, which is small. */
  "latex.changed": LatexEngineStatusSchema,
  /** A compile finished and was the newest for its project. Broadcast, so an open PDF and an agent
   *  watching the same project both hear it. */
  "latex.compiled": LatexCompileResultSchema,
  /** A uv install started or ended (`notebooks.installUv`). */
  "notebooks.setup.changed": NotebookSetupSchema,
  /** A kernel's state moved, from Jupyter's own `status` messages, or it died or was stopped. */
  "notebooks.status": z.object({ kernelId: z.string(), state: KernelStateSchema }),
  /** One output of a running cell, as nbformat stores it. `displayId` is set for a display a later
   *  output may update; `replace` true is that update, and replaces every output with the same id. */
  "notebooks.output": z.object({ kernelId: z.string(), cellId: z.string(), output: NotebookOutputSchema, displayId: z.string().nullable(), replace: z.boolean() }),
  /** The cell's code asked to clear its outputs; with `wait`, only once the next output arrives. */
  "notebooks.clear": z.object({ kernelId: z.string(), cellId: z.string(), wait: z.boolean() }),
  /** Where a cell's run stands, with its execution count once the kernel gave one. */
  "notebooks.cell": z.object({ kernelId: z.string(), cellId: z.string(), state: CellRunStateSchema, count: z.number().int().nullable() }),
  /** A computer's setup moved: a step started, finished or failed, or the run ended. Carries the whole
   *  setup, which is small. Broadcast: setup carries on with the Add modal closed. */
  "computers.setup.changed": ComputerSetupSchema,
  /** What a session on another computer holds changed: a send held or gone, the link up or down, or
   *  its computer stopped or started. */
  "sessions.held.changed": z.object({ sessionId: IdSchema, held: SessionHeldSchema }),
  "profiles.changed": z.object({}),
  "spaces.changed":   z.object({}),
  "items.changed":    z.object({ spaceId: IdSchema }),
  /** A browser was closed — by a window, an agent, any caller of `browsers.close`. Its row and item are
   *  gone, and the window holding its view shuts the page down: only a window's own close path did. */
  "browsers.closed":  z.object({ browserId: IdSchema }),
  /** A worktree was created or removed in this space (W2) — clients re-list environments. */
  "environments.changed": z.object({ spaceId: IdSchema }),
  /** A checkpoint was taken, restored or pruned in this environment (W4). Broadcast on every turn, so
   *  clients holding a checkpoint list re-fetch and everyone else ignores it. */
  "checkpoints.changed": z.object({ environmentId: IdSchema }),
  /** A space's skill set changed — either the library on disk or that space's enabled flags. Clients
   *  holding a skills list re-fetch; a session already running keeps the set it started with. */
  "skills.changed":   z.object({ spaceId: IdSchema }),
  /** A space's scripts changed — added, edited, removed or reordered. Clients holding a list (the
   *  runner, the keybinding editor) re-fetch. There is deliberately no `commands.changed` beside it:
   *  nothing in Realm writes a command file or watches the directory, so nobody could ever emit one. */
  "scripts.changed":  z.object({ spaceId: IdSchema }),
  /** The keymap changed — set, reset, or newly shipped defaults merged in. Carries nothing: the list
   *  is small and re-reading it is cheaper than diffing a payload, exactly as `themes.changed`. */
  "keybindings.changed": z.object({}),
  /** The themes folder changed — imported, removed, or edited on disk. Carries nothing: the list is
   *  small and re-reading it is cheaper than diffing a payload against what each client holds. */
  "themes.changed":   z.object({}),
  /** A font family was installed or removed. */
  "fonts.changed":    z.object({}),
  /** The friend packs that are open changed without anybody unlocking one — the desktop app handed
   *  over the key the remembered words are sealed under, after boot had tried them without it. */
  "eggs.changed":     z.object({}),
  /** The picture on the page about you changed — chosen, replaced or removed. Carries the new path
   *  (or null) so every window shows the same face without a re-read. */
  "avatar.changed":   z.object({ path: z.string().nullable() }),
  /** An MCP server was added, edited, removed, or toggled for a space. Carries no payload because the
   *  server list is global: add/edit/remove change what EVERY space lists, and a per-space event would
   *  leave the other spaces' open settings panes stale. Clients holding a list re-fetch. */
  "mcp.changed":      z.object({}),
  /** One proxied call just completed — the live feed the Activity view appends to. Same shape as a row
   *  from `mcp.calls.list`, so a client can splice it straight into a held list. */
  "mcp.call":         McpCallSchema,
  /** A server row's hub connection state or OAuth status changed. Carries both together because a
   *  status flip is often the direct result of an OAuth transition (e.g. reconnect_needed → error). */
  "mcp.serverStatus": z.object({ id: IdSchema, status: McpServerStatusSchema, oauthStatus: McpOauthStatusSchema }),
  /** A server row's cached tool list was just rewritten from a successful `tools/list`, whoever asked
   *  for it — a Refresh, a session, or the hub's own try after a cool-off. Same shape as `mcp.list`'s. */
  "mcp.serverTools":  z.object({ id: IdSchema, tools: z.array(McpToolSchema) }),
  /** A space's Realm memory document or its managed `AGENTS.md` changed. Clients holding the memory
   *  pane re-fetch; sessions already running keep the context they started with. */
  "memory.changed":   z.object({ spaceId: IdSchema }),
  /** A memory file was written, made or deleted through the library — one outside Realm included, which
   *  no space's `memory.changed` covers. Clients showing the library re-read it. */
  "library.details.changed": z.object({}),
  "memory.library.changed": z.object({}),
  /** Realm itself changed a working tree (stage, unstage, commit, push). Carries the cwd the write
   *  went through; clients refresh every diff they hold, because two panes on the same repository may
   *  have asked from two different subdirectories and only the server knows they are the same tree. */
  "workspace.changed": z.object({ cwd: z.string() }),
  /** A ship-log row was written for this space (Plan 14 W1) — clients holding the space's ship list
   *  (the space page History tab) re-fetch; everyone else ignores it. */
  "ships.changed":    z.object({ spaceId: IdSchema }),
  /**
   * A document on disk changed underneath the pane (Plan 17 W1) — almost always an agent's Write/Edit,
   * occasionally the user's own editor or a git operation.
   *
   * Keyed by ENVIRONMENT, not by workspace: two panes rooted at the same checkout are both looking at
   * the same file and both must hear. `hash` is null when the file was deleted. Realm's own saves do
   * NOT produce this event — the service suppresses echoes of content it already knows about, or the
   * pane would fight its own autosave.
   */
  "documents.fileChanged": z.object({ environmentId: IdSchema, path: z.string(), hash: z.string().nullable() }),
  /** Where `meetings.saveNotes` has got to with one meeting's file. */
  "meetings.notesProgress": MeetingNotesProgressSchema,
  "import.sessions.progress": SessionImportProgressSchema,
  /** `documents.openPath` ran (Plan 22): a mounted pane over this workspace opens the tab, and the
   *  store puts the item on screen if the space is active. Carries the item so the store need not
   *  re-list. `openedBy` is the session whose agent asked, which is the session whose side pane the
   *  tab belongs in; absent when a person opened the file. */
  "documents.openRequested": z.object({ spaceId: IdSchema, environmentId: IdSchema, documentsId: IdSchema, itemId: IdSchema, path: z.string(), openedBy: IdSchema.optional(), pdf: PdfShowSchema.optional() }),
  /** An agent's `docs_mark` clear: the marks session `by` made on an open PDF go; the tab stays as it is. */
  "documents.pdfMarksCleared": z.object({ documentsId: IdSchema, path: z.string(), by: z.string() }),
  /** `runId` and `seq` are what make this the app's one delta stream a client can catch up on. Every
   *  other broadcast carries whole current state and is repaired by a refetch; terminal output is a
   *  delta, so a client that missed some has no way back without a cursor. `runId` changes whenever a
   *  pty is (re)spawned, which is exactly when a seq stops meaning anything. */
  "terminal.data":    z.object({ terminalId: IdSchema, data: z.string(), runId: z.string(), seq: z.number().int() }),
  "terminal.exit":    z.object({ terminalId: IdSchema, exitCode: z.number().int(), signal: z.number().int().nullable().optional() }),
  /** The terminal's foreground program changed: an agent or a tool started, or the shell came back
   *  (null). Whole state, like every broadcast but `terminal.data` — a client that missed one reads
   *  `terminals.programs` and is current again. */
  "terminal.program": z.object({ terminalId: IdSchema, program: TerminalProgramSchema.nullable() }),
  /** A step of a live answer, sent only to the window that asked (`meetings.answer`). */
  "meetings.answer": LiveAnswerEventSchema,
  /** ephemeral = not persisted (seq = -1), e.g. assistant_delta */
  "session.event":    StoredSessionEventSchema.extend({ ephemeral: z.boolean() }),
  "session.status":   z.object({ sessionId: IdSchema, status: SessionStatusSchema }),
  /** Somebody read this session further — in this window, another one, or on the phone
   *  (`sessions.markSeen`). `seenSeq` is the read mark as it now stands. Only sent when the mark moved.
   *  `unread` is set when it moved back on the person's word (`sessions.markUnread`): a client takes
   *  the mark as given, where a read it merely hears of only ever moves it on. */
  "session.seen":     z.object({ sessionId: IdSchema, seenSeq: z.number().int(), unread: z.literal(true).optional() }),
  /** This session's queue changed — a message was queued, sent now, dropped, or drained into a turn.
   *  Carries the whole list rather than a delta: it is a handful of short strings, and a prompter that
   *  applied deltas would have to reason about one arriving before its initial `sessions.queued` read.
   *  Also sent when a move is queued behind the turn, reaches its next step, or ends (`move`). */
  "session.queue":    z.object({ sessionId: IdSchema, queued: z.array(QueuedPromptSchema), move: PendingMoveSchema.nullable().optional(), turn: QueueTurnSchema.nullable().optional() }),
  /** A session's saved turns changed — one saved or unsaved, here or in another window. Carries the
   *  whole set, as `session.queue` carries the whole queue: it is a few numbers. */
  "session.saved":    z.object({ sessionId: IdSchema, seqs: z.array(z.number().int()) }),
  /** A provider restated the account's plan quota. Carries every kind's row rather than the one that
   *  changed: it is a short list, and the panel and the session chip both read the whole thing. */
  "limits.changed":   z.object({ limits: z.array(PlanLimitsSchema) }),
  /** One browser CDP operation for the registered browser host (Plan 11 W3). Sent TARGETED to the one
   *  client that called `browserHost.register`, never broadcast — see that method's doc comment. The
   *  host answers with a `browserHost.result` call carrying the same `callId`. `deadline` (epoch ms) is
   *  when the server stops waiting for that answer: an op the host reads after it is never run. */
  "browserHost.op":   z.object({ callId: z.string(), op: z.string(), params: z.record(z.unknown()), deadline: z.number().optional() }),
  /** A parent session's `browser_agent_run` created a delegated browser-agent session (Plan 11 W5).
   *  The row + item already exist (`items.changed` was broadcast too); this tells the renderer to
   *  bring the child session INTO the layout — the whole point of a delegated agent being a real
   *  session is that the user watches its full trace. */
  "session.agentOpened": z.object({ spaceId: IdSchema, sessionId: IdSchema, itemId: IdSchema }),
  /** An agent's `settings_set` changed one of the settings agents may change (`AGENT_SETTINGS`): every
   *  window takes the new value as if its own Settings had set it. Only those keys — a window that
   *  re-read any setting on this would let a stored value it never offered take effect. */
  "settings.changed": z.object({ key: z.string(), value: z.unknown() }),
  /** An agent's `space_switch`, approved: the window moves to this space as the user's own click would
   *  move it — unless the user is typing, when it stays put. The first window answers it; one opened
   *  for a single profile leaves it alone. The server learns the outcome from `ui.activeSpaceId`.
   *  `firstSession` comes from `space_create`'s `switchTo`: the window lands where the New space
   *  sheet leaves it, on a new session in the space (in `projectId` when the space was made on a
   *  folder), rather than on the empty space's Overview. */
  "space.switchRequested": z.object({ spaceId: IdSchema, requestedBy: IdSchema, firstSession: z.object({ projectId: IdSchema.nullable() }).optional() }),
  /** An agent's `session_open` made a session for the user, and it goes on screen BESIDE that agent's
   *  pane — to the right or below (`edge`), as the user's own split would put it. Not
   *  `session.agentOpened`: that one is a delegated child, which gets no pane. Quiet, like every
   *  agent's open: the keyboard stays where the user left it. */
  "session.openRequested": z.object({ spaceId: IdSchema, sessionId: IdSchema, itemId: IdSchema, openedBy: IdSchema, edge: z.enum(["right", "bottom"]) }),
  /** A delegated child's run settled — the other half of `session.agentOpened`, carrying the same ids
   *  plus how it ended, and sent exactly once per run by the tool that opened the child
   *  (`agent_run`/`agent_start`, `browser_agent_run`, a reviewer). Not for a durable run's worker:
   *  that is nobody's sub-agent, and its ending is `runs.changed`. The renderer takes back the pane
   *  it opened for a child that finished, on its own terms (`applyAgentSettled`); this only says
   *  what happened, so every ending is announced, not just the ones that close anything. */
  "session.agentSettled": z.object({ spaceId: IdSchema, sessionId: IdSchema, itemId: IdSchema, outcome: DelegationOutcomeSchema }),
  /** An agent opened a browser pane via `browser_open` (Plan 11 W3). The row + item already exist
   *  (`items.changed` was broadcast too); this tells the renderer to bring the pane INTO the layout —
   *  an agent-driven browser the user cannot see defeats the point of the architecture. `openedBy` is
   *  the session whose tool call opened it: the pane goes into THAT session's side pane, not beside
   *  whichever pane happens to have focus. */
  "browser.agentOpened": z.object({ spaceId: IdSchema, browserId: IdSchema, itemId: IdSchema, openedBy: IdSchema }),
  /** An agent opened a device in a simulator pane via `simulator_open`. The row + item already exist
   *  (`items.changed` was broadcast too); this brings the pane INTO the layout beside the session, for
   *  `browser.agentOpened`'s reason — a device an agent is running an app on is one the user watches. */
  "simulator.agentOpened": z.object({ spaceId: IdSchema, simulatorId: IdSchema, itemId: IdSchema, openedBy: IdSchema }),
  /** An agent opened a terminal via `terminal_open`. The row + item already exist (`items.changed`
   *  was broadcast too); this brings the pane INTO the layout as a tab of the opener's side pane, for
   *  `browser.agentOpened`'s reason — a shell an agent is typing into is one the user watches. */
  "terminal.agentOpened": z.object({ spaceId: IdSchema, terminalId: IdSchema, itemId: IdSchema, openedBy: IdSchema }),
  /** The notifications feed changed (Plan 12 W5). `unread` is the fresh global unread count — the
   *  sidebar pill applies it directly, so the count has exactly one derivation site (the server's).
   *  `notification` is the row an event just created or re-surfaced, so the renderer can react to it
   *  (auto-reading a `session_done` for the pane the user is looking at) without a refetch race; null
   *  when the change was a markRead or a resolution, where a held list refetches instead. */
  /** `answerable`: a surfaced permission the OS notification can answer with Allow and Deny — not a
   *  question or a plan, which are read in the app. */
  "notifications.changed": z.object({ notification: NotificationSchema.nullable(), unread: z.number().int(), answerable: z.boolean().optional() }),
  /** Realm Mobile's status changed: the link's state, a phone added, removed or seen, a window opened
   *  or closed. Carries the whole status, so Settings applies it without a refetch. */
  "remote.changed": RemoteStatusSchema,
  /** A phone is waiting on the owner's yes to pair (answered with `remote.pair.answer`). */
  "remote.pairRequest": PairRequestSchema,
  /** A run's row changed (created, dispatched, settled, approved). Carries the fresh row so a Tasks
   *  lens applies it directly — the `notifications.changed` posture, no refetch race. `run` is null
   *  only for a bulk change with no single subject, where a held list refetches instead. */
  "runs.changed": z.object({ spaceId: IdSchema, run: RunSchema.nullable() }),
  /** A space's schedules changed — created, edited, deleted, or fired. Carries no row: unlike a run,
   *  a schedule changes rarely and a held list can simply refetch, and the alternative (a fresh row
   *  per event) would have to carry a DELETION as a null and re-introduce the ambiguity `run: null`
   *  already documents. */
  "schedules.changed": z.object({ spaceId: IdSchema }),
  /** A teammate in the space was made, edited, archived or reordered, or its state moved. */
  "teammates.changed": z.object({ spaceId: IdSchema }),
  /** A row of the space's team board was added or changed. A window holding the board reads it again. */
  "teams.board.changed": z.object({ spaceId: IdSchema }),
  /** A space's Team access was set or cleared, with each teammate's mode once it is in it. A teammate
   *  edited on its own says `teammates.changed` alone, and a window holding the access reads it again. */
  "teams.access.changed": TeamAccessSchema.omit({ mixed: true }).extend({ spaceId: IdSchema }),
  /** An environment's persisted review verdict changed (Plan 13 W3): a review settled (`review` is
   *  the fresh result), or was dismissed / cleared by a ship (`review` is null). Diff panes holding
   *  this environment apply the payload directly — no refetch race. */
  "review.changed": z.object({ environmentId: IdSchema, review: ReviewResultSchema.nullable() }),
  /** A pull request's reviewer run started, moved or settled (`key` is its `prKey`). The page holding
   *  it applies the payload as is. */
  "codeReview.reviewChanged": z.object({ key: z.string(), review: PrReviewSchema.nullable() }),
  /** A watched pull request's reading changed (`key` is its `prKey`). Sent only when something in it
   *  did: a poll that read the same request again says nothing. */
  "codeReview.prChanged": z.object({ key: z.string(), live: PrLiveSchema }),
  /** The set of runs a session is waiting on changed — one began, settled, or was collected. Carries
   *  the WHOLE fresh set rather than a delta: the engine's registry is the only copy of this fact,
   *  and a renderer that had to accumulate deltas would drift out of step with it after one dropped
   *  frame. An empty `running` means the session is waiting on nothing, which is the resting state.
   *  Never sent for a reviewer the user started from the diff pane: that run has no delegating
   *  session, so there is no transcript for it to appear in. */
  "delegation.changed": z.object({ sessionId: IdSchema, running: z.array(DelegatedRunSchema),
    /** The sub-agent whose run began, detached or settled, when the change is one run's: a window holding
     *  the lead's list reads that one row (`delegation.child`) rather than the whole list again. Absent
     *  when the whole set moved at once (the lead released, a teammate dismissed). */
    childId: IdSchema.optional(), group: DelegationGroupSchema.optional(),
    /** Only places in line moved: `running` says all of it, and no row needs reading again. */
    placesOnly: z.literal(true).optional(),
    /** What one more of this session's sub-agents would be warned of (`DelegationStrain`): its Agents
     *  tab shows `words`. Absent from a server before nesting, and where nothing measures it. */
    strain: DelegationStrainSchema.nullable().optional() }),
  /** A mutating browser tool call SETTLED on this browser (Plan 11 W4) — the pane chrome's action
   *  ticker appends it. `text` is the same attributed description the permission card showed (page
   *  text only ever inside the `the page labels "…"` framing — never laundered into Realm's voice);
   *  `ok` is whether the action succeeded. Emitted after the act, never before. */
  "browser.action": z.object({ spaceId: IdSchema, browserId: IdSchema, text: z.string(), ok: z.boolean(), ts: z.number() }),
  /** An agent's act/batch step is in flight (`true`) or has settled/failed/timed out (`false`) on
   *  this browser (Plan 11 W4) — feeds the sidebar row and pane header's "agent is driving" dot.
   *  Every `true` is followed by a `false` on the same browserId, whatever the outcome. */
  "browser.driving": z.object({ spaceId: IdSchema, browserId: IdSchema, driving: z.boolean() }),
  /** The terminal pair of the two above, and deliberately the same shape: an agent typing into a
   *  pty is the same event as an agent clicking in a page — "Realm is acting here, watch" — and one
   *  idiom for it is what keeps the pane chrome from growing a second vocabulary for the same fact.
   *  Every `true` is followed by a `false` on the same terminalId, whatever the outcome. */
  "terminal.driving": z.object({ spaceId: IdSchema, terminalId: IdSchema, driving: z.boolean() }),
  /** A mutating terminal tool call SETTLED. `text` is the same description the permission card
   *  showed — what was typed, quoted — never the terminal's own output, which is untrusted and stays
   *  behind its fence. */
  "terminal.action": z.object({ spaceId: IdSchema, terminalId: IdSchema, text: z.string(), ok: z.boolean(), ts: z.number() }),
  /** A machine's live state changed (Plan 25 W3) — the pane's body, the pane bar's power toggle and
   *  the sidebar row's dot all read this one event.
   *
   *  It carries `wsUrl` so the renderer never has to `machines.get` after a start: a viewer that had
   *  to make a round trip to learn where to connect would open its socket a trip late, and the one
   *  thing a screen must not do is show a stale frame while a live connection is already available.
   *
   *  No secret rides it. A broadcast reaches every connected client, main included, and there is no
   *  field here a password could occupy — the URL's token authorises a loopback socket whose far end
   *  the server has ALREADY authenticated. */
  "machine.status": MachineStateSchema,
  /** A simulator's stream changed state — the pane's body and the pane bar's toggle read this one.
   *
   *  It carries `streamUrl` and `wsUrl` for `machine.status`'s reason: the pane must not have to
   *  make a round trip to learn where the pixels are, and both are loopback URLs already inside the
   *  renderer's `img-src`/`connect-src`. Nothing secret rides it — serve-sim's routes are
   *  unauthenticated on 127.0.0.1, which is the same trust boundary the preview UI itself uses. */
  "simulator.status": SimulatorStateSchema,
  /** A session's goal changed — started, counted a turn, stopped, or went away (`goal: null`).
   *
   *  It carries the whole goal for `machine.status`' reason: the prompter's strip draws every field
   *  on it, and a pane that had to fetch after each event would draw a stale objective for a round
   *  trip. Nothing here is a secret — the objective is the user's own words, which they are looking
   *  at in the prompter while this fires. */
  "goal.changed": z.object({ sessionId: IdSchema, goal: GoalSchema.nullable() }),
  /** A mutating machine tool call SETTLED (Plan 25 W4) — the browser ticker's twin. `text` is the
   *  same sentence the permission card showed, which for a machine names the coordinates: they mean
   *  little to a person, but they are the only thing telling two clicks apart. */
  "machine.action": z.object({ spaceId: IdSchema, machineId: IdSchema, text: z.string(), ok: z.boolean(), ts: z.number() }),
  /** An agent's act is in flight (`true`) or has settled (`false`) on this machine. Every `true` is
   *  followed by a `false` whatever the outcome, so a failed act cannot leave the dot lit.
   *  A `true` names the session acting (`actor`, absent for one the store no longer has) and, for a
   *  click or a scroll, the framebuffer point it lands on, so the pane draws that session's cursor there. */
  "machine.driving": z.object({
    spaceId: IdSchema, machineId: IdSchema, driving: z.boolean(),
    actor: BrowserActorSchema.optional(),
    point: z.object({ x: z.number(), y: z.number(), kind: z.enum(["click", "scroll"]) }).optional(),
  }),
  /** An image is being fetched (Plan 25 W5). A DETERMINATE fraction, because here one genuinely
   *  exists — unlike a boot, where drawing an empty meter would be a claim. `error` is a word from
   *  `IMAGE_ERRORS`, so every terminal state is something a person can act on rather than a spinner
   *  that stopped. */
  "machineImage.progress": z.object({
    machineId: IdSchema, sha256: z.string(), received: z.number(), total: z.number().nullable(),
    done: z.boolean(), error: z.string().nullable(), detail: z.string().nullable(),
  }),
  /** A board changed: through `canvas.apply`, or an outside edit the watcher saw. Names only the cards
   *  that changed, so a window re-reads those and nothing else. */
  "canvas.changed": CanvasChangedSchema,
  /** A Figma import's progress, its result or its error (`canvas.figmaImport`). */
  "canvas.figma.progress": FigmaJobSchema,
} as const;
export type EventName = keyof typeof Events;
export type EventPayload<E extends EventName> = z.infer<(typeof Events)[E]>;
