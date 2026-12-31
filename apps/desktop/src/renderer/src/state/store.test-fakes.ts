/** Shared in-memory Api fake for renderer tests (store, sidebar, palette). Not a test file itself. */
import { type CalendarAccess, CHILDREN_PAGE, COMPUTER_FORBIDDEN_BUNDLE_IDS, DEFAULT_FAILOVER_POLICY, LIBRARY_PAGE_SIZE, MCP_SECRET_STORAGE_NOTE, MEMORY_DOC_MAX, type ElementChip, type PlanLimits, type QueuedPrompt, type Goal, type UnlockedEggPack, type UnlockPolicy, unlockPolicyRank, sessionListRow } from "@realm/contracts";
import type { NotebookSetup, MadeByRealm, MoveOptions, PendingMove, GuideProgress, Lecture, MeetingNotesList, PlynnMeeting, AgentsFileState, Attachment, BrowserCredential, Passkey, Checkpoint, DiffSummary, Environment, FileDiff, GitInfo, IconAsset, ImportApplyParams, ImportResult, ImportScan, Item, McpCall, McpServer, McpSignInOptions, McpTool, MemoryClaudeBackfill, MemoryClaudeImport, MemoryRemoteCheck, MemoryRepoCommit, MemoryRepoState, MemorySources, MemoryState, Notification, Profile, Project, RestorePreview, ReviewResult, DelegatedRun, DelegationGroup, DelegationStrain, Session, Ship, ShipResult, InstalledFont, CatalogFont, Skill, SkillResource, StoredTheme, EditorTheme, Space, StoredSessionEvent, StreamedMessage, WorktreeStatus, SkillSource, DocumentWorkspace, Run, RunAttempt, FailoverPolicy, LibraryEntry, UserCommand, Script, ScriptInput, SandboxState, ProjectGrepResult, ProjectFilesResult, InstalledEditor } from "@realm/contracts";
import type { AddMcpServerInput, AgentProbe, Api, BranchList, CredentialStatus, DelegableModels, McpTestResult, PickedAttachment, UpdateMcpServerInput } from "./store";
import { artifactTypeOf, basenameOf, libraryFilterKey, type LibraryBrowseEntry, expandCommand, extOf, LIBRARY_ADD_MAX, mimeForPath, nextFireOf, rankPaths, type InstalledApp, type LibraryAddInput, type LibraryAddResult, type MentionRef } from "@realm/contracts";
import type { Account, CliStatus, DelegatedChild, LayaStatus, ModelInfo, ResourcePolicies, ResourceReport, StorageReport, Schedule, SearchResults, UsageDay, UsageRecords, UsageSummary, UsageTotals } from "@realm/contracts";
import { TEAMMATE_CLOCK_PROMPT, type BoardRow, type MemoryLibraryEntry, type MemoryLibraryFile, type MemoryLibrarySource, type SavedTurn, type Teammate, type TeammateSchedule, type TeammateScheduleInput, type TeammateUsage } from "@realm/contracts";
import { HARNESS_AGENT_TOOLS, PRODUCTION_REMOTE_RELAY, type PairRequest, type PairedPhone, type RemoteStatus } from "@realm/contracts";
import type { SessionHeld, TabCard, TabEntry, TabRef } from "@realm/contracts";
import { DEFAULT_CLOUD_HOST_SPECS, type CloneSource, type CloudHost, type CloudStatus, type ComputerAgent, type ComputerDriver, type HostKeyCheck, type ComputerRealm, type ComputerState, type ExistingCheck, type Host, type HostProject, type RemoteSuggestion, type SshConfigHost, type SshTarget } from "@realm/contracts";
import { RpcError } from "../rpc/client";

/** Zeroed usage totals — the shape every row of a `UsageSummary` carries. */
export const usageTotals = (extra: Partial<UsageTotals> = {}): UsageTotals =>
  ({ costUsd: 0, reportedUsd: 0, estimatedUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, turns: 0, sessions: 0, unmeasuredSessions: 0, runtimeMs: 0, ...extra });

/** A summary with nothing in it — the "no agent has run yet" answer, which is what a fresh home
 *  really returns and therefore what the panel's empty state must be tested against. */
/** A Mac with nothing of Realm's on it yet: what Settings ▸ Memory draws before any reading. */
export function emptyResourceReport(): ResourceReport {
  return {
    at: 0, measure: "footprint", parts: [], categories: [], others: [],
    machine: { totalBytes: 24 * 1024 ** 3, availablePercent: 47, pressure: "normal", pressureWhy: null, swap: { usedBytes: 0, totalBytes: 0 }, compressedBytes: null, swapOutPerSecond: null, load: [1, 1, 1], cpus: 8 },
    realm: { processes: 0, residentBytes: 0, footprintBytes: 0 },
    freeable: { engines: { count: 0, bytes: 0 }, simulators: { count: 0, bytes: 0 }, browsers: { count: 0, bytes: 0 }, laya: { count: 0, bytes: 0 } },
  };
}

/** The windows as Realm ships them. */
export function defaultResourcePolicies(): ResourcePolicies {
  return {
    engineIdleMinutes: 30, mcpIdleMinutes: 30, layaIdleMinutes: 10, simulatorIdleMinutes: 30, browserHiddenMinutes: 20, browserKeepHidden: 3, adaptive: true,
    windowIdleMinutes: 240, unloadIdleWindows: true, agentsAtOnce: 0, agentsNow: 8,
    effective: { engines: 30, mcp: 30, laya: 10, simulators: 30, browsers: 20, windows: 240 },
  };
}

export const emptyUsageSummary = (extra: Partial<UsageSummary> = {}): UsageSummary => ({
  from: 0, to: 0, bucket: "day", buckets: [], totals: usageTotals(), series: [],
  breakdowns: { agent: [], model: [], space: [], environment: [], host: [] },
  sessions: [],
  activity: { toolCalls: 0, userMessages: 0, errors: 0, mcpCalls: 0, mcpFailures: 0, mcpMedianMs: 0, topTools: [], topMcpServers: [] },
  budget: { budget: { monthlyUsd: null, thresholds: [0.5, 0.8, 1], includeEstimated: true }, monthSpendUsd: 0, monthStart: 0, projectedUsd: null },
  unmeasuredKinds: [], unpricedModels: [], unsplitTokens: 0, mainLoopOnlySessions: 0, outside: null,
  ...extra,
});

/** The page about you on a home where nothing has happened yet — what `usage.records` really
 *  answers on a fresh install, and so what the page's empty state must be tested against. */
export const emptyUsageRecords = (extra: Partial<UsageRecords> = {}): UsageRecords => ({
  tokens: { input: 0, output: 0 }, unmeasuredSessions: 0, peakDay: null, longestTurn: null,
  streak: { current: { days: 0, from: null, to: null }, longest: { days: 0, from: null, to: null } },
  models: [], efforts: [], skills: [], tools: [],
  ...extra,
});

export const profile = (id: string, name: string, extra: Partial<Profile> = {}): Profile =>
  ({ id, name, icon: "user", color: "#000000", sortOrder: 0, browserPartition: `persist:browser-${id}`, createdAt: 0, updatedAt: 0, ...extra });
export const space = (id: string, profileId: string, name: string, extra: Partial<Space> = {}): Space =>
  ({ id, profileId, name, icon: "folder", color: "#7c6cff", sortOrder: 0, folderPath: "/tmp", groups: null, layout: null, activeItemId: null, createdAt: 0, updatedAt: 0, ...extra });
export const item = (id: string, spaceId: string, extra: Partial<Item> = {}): Item =>
  ({ id, spaceId, kind: "terminal", title: "t", sortOrder: 0, pinned: false, archived: false, refId: id, createdAt: 0, updatedAt: 0, ...extra });
export const session = (id: string, spaceId: string, extra: Partial<Session> = {}): Session =>
  ({ id, spaceId, projectId: null, agentKind: "fake", model: null, effort: null, fastMode: false, permissionMode: "default", environmentId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", cwd: "/tmp", status: "idle",
    providerSessionId: null, title: "Fake agent session", lastEventSeq: 0, seenSeq: 0, terminalItemId: null, dispatchedBy: null, teammateId: null, teammateHome: false, activityAt: 0, host: "local", createdAt: 0, updatedAt: 0, ...extra });
/** A teammate with its chat made, idle, in no group. */
export const teammate = (id: string, spaceId: string, extra: Partial<Teammate> = {}): Teammate =>
  ({ id, spaceId, handle: id, name: id, brief: "", icon: { shape: "circle", color: "blue" }, agentKind: "fake", model: null, effort: null,
    permissionMode: "default", folder: "/tmp", lead: false, group: null, sortOrder: 0, archived: false, homeSessionId: null, compactWindow: null, createdAt: 0, updatedAt: 0,
    schedule: null, state: "idle", stateSince: null, unread: false, liveTask: null, taskSessions: [], ...extra });

/** An open row of a space's team board, owned by nobody and waiting on nobody. */
export const boardRow = (id: number, spaceId: string, extra: Partial<BoardRow> = {}): BoardRow =>
  ({ id, spaceId, pr: null, title: `Row ${id}`, ownerId: null, sessionId: null, next: null, verdict: null, verdictHead: null, verdictBy: null, note: null,
    state: "open", headSha: null, draft: false, checks: "none", conflicts: false, failedRounds: 0, movedAt: 0, createdAt: 0, closedAt: null, ...extra });

/** A teammate's clock as the server would hold it after `input`, over the one it had. */
const clockAfter = (input: TeammateScheduleInput, cur: TeammateSchedule | null): TeammateSchedule => ({
  id: cur?.id ?? "01ARZ3NDEKTSV4RRFFQ69G5CLK", cron: input.cron ?? cur?.cron ?? "", prompt: input.prompt ?? cur?.prompt ?? TEAMMATE_CLOCK_PROMPT,
  enabled: input.enabled ?? cur?.enabled ?? true, nextRunAt: null, lastRunAt: null, lastSkippedAt: null,
});

export const skillRow = (id: string, extra: Partial<Skill> = {}): Skill =>
  ({ id, name: id, description: `does ${id}`, path: `/realm-home/skills/${id}/SKILL.md`, enabled: true, valid: true, reason: null,
    scope: { kind: "space", spaceId: null },
    origin: { kind: "library", key: "library", label: "Realm library", root: "/realm-home/skills" }, ...extra });

/** A skill found OUTSIDE Realm's library — the discovery case. Off by default, exactly as the server
 *  lists it, so a test that forgets to enable one is testing the real default. */
export const externalSkillRow = (id: string, origin: Partial<Skill["origin"]> = {}, extra: Partial<Skill> = {}): Skill =>
  skillRow(id, {
    enabled: false,
    path: `/home/.agents/skills/${id}/SKILL.md`,
    origin: { kind: "user", key: "agents", label: "~/.agents/skills", root: "/home/.agents/skills", ...origin },
    ...extra,
  });

export const agentsFileState = (extra: Partial<AgentsFileState> = {}): AgentsFileState =>
  ({ enabled: false, path: "/realm-home/spaces/s1/AGENTS.md", exists: false, managedByRealm: false, writable: true, reason: null, ...extra });

export const checkpoint = (id: string, environmentId: string, extra: Partial<Checkpoint> = {}): Checkpoint =>
  ({ id, environmentId, sessionId: null, kind: "turn", label: "a turn", ref: `refs/realm/checkpoints/${environmentId}/${id}`,
    commitSha: `sha-${id}`, headSha: "head", headRef: "refs/heads/main",
    /* Null by default so the base fake is the case that still exists in the wild: a checkpoint with
       no conversation cursor, which restores files only. A test that wants the rewind path asks for
       it by name through `extra`, rather than every unrelated test silently exercising it. */
    sessionSeq: null, providerCursor: null, createdAt: 0, ...extra });
export const preview = (id: string, environmentId: string, extra: Partial<RestorePreview> = {}): RestorePreview =>
  ({ checkpointId: id, environmentId, path: "/tmp", label: "a turn", createdAt: 0, filesChanged: 0, commitsRolledBack: 0,
    headMovable: true, headReason: null, intact: true, rewindsConversation: false, ...extra });

/** A single-space simplification (the real row's `enabled`/`allowedTools` are per-space; these fakes
 *  only ever exercise one space at a time, so a flat field is enough). */
export const mcpServer = (id: string, extra: Partial<McpServer> = {}): McpServer =>
  ({ id, name: `srv-${id}`, transport: "stdio", command: "npx", args: ["-y", "@modelcontextprotocol/server-everything"], url: "",
    envKeys: [], headerKeys: [], authKind: "none", oauthStatus: "unconfigured", status: "idle", tools: [], allowedTools: null,
    enabled: false, scope: { kind: "space", spaceId: null }, showViews: true, createdAt: 0, ...extra });
export const mcpTool = (name: string, description = ""): McpTool => ({ name, description });
/** A logged call (W7). `serverName: ""` + `tool` holding the full namespaced string is the
 *  blocked-attribution shape (plan amendment); tests that need it pass that combination explicitly. */
export const mcpCall = (id: string, sessionId: string, extra: Partial<McpCall> = {}): McpCall =>
  ({ id, sessionId, serverId: "mcp1", serverName: "srv1", tool: "echo", argsJson: "{}", resultSummary: "ok",
    ok: true, durationMs: 120, ts: 0, ...extra });

/** A durable ship-log row (Plan 14 W1). */
export const shipRow = (id: string, spaceId: string, extra: Partial<Ship> = {}): Ship =>
  ({ id, environmentId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", spaceId, branch: "main", sha: `sha-${id}`,
    subject: `shipped ${id}`, prUrl: null, pushState: "pushed", createdAt: 0, ...extra });

/** A durable run. Defaults to a queued run with no attempts yet. */
export const runRow = (id: string, spaceId: string, extra: Partial<Run> = {}): Run =>
  ({ id, spaceId, title: `Run ${id}`, goal: `do ${id}`, agentKind: "claude", environmentId: null,
    constraints: null, dedupeKey: null, state: "queued", attempt: 0, maxAttempts: 1, sessionId: null, scheduleId: null,
    roleId: null, wokeOn: null, costUsd: null, deadlineAt: null, result: null, error: null, createdAt: 0, startedAt: null, settledAt: null, updatedAt: 0, ...extra });

/** One attempt of a run. */
export const runAttempt = (id: string, runId: string, n: number, extra: Partial<RunAttempt> = {}): RunAttempt =>
  ({ id, runId, n, sessionId: null, outcome: "succeeded", detail: null, startedAt: 0, settledAt: 0, ...extra });

/** A feed row (W5). Defaults to an unread, already-acted session_done; ids must sort as ULIDs do. */
export const notification = (id: string, extra: Partial<Notification> = {}): Notification =>
  ({ id, category: "session_done", spaceId: "s1", sessionId: null, refId: null, title: "a session",
    body: "Finished a turn", createdAt: 0, readAt: null, actedAt: 0, ...extra });

export const iconAsset = (id: string, profileId: string, extra: Partial<IconAsset> = {}): IconAsset =>
  ({ id, profileId, kind: "generated", mime: "image/svg+xml", dataText: `<svg viewBox="0 0 48 48"><circle cx="24" cy="24" r="20"/></svg>`,
    prompt: "a circle", createdAt: 0, ...extra });

/** One "Apps on this Mac" row, with the derived flags set the way main/mac-access.ts sets them:
 *  Full Disk Access never has a command, a granted row has nothing left to offer, and a DENIED row
 *  offers System Settings but NOT a prompt — denials are sticky, so a Grant button there could not
 *  work. Tests that assert on those flags are asserting on this rule. */
export const macRow = (id: string, label: string, group: MacAccessRow["group"], state: MacAccessState): MacAccessRow => {
  const hasCommand = group !== "disk";
  return {
    id, label, group, state, detail: `${label}: ${state}`,
    grantCommand: hasCommand ? `mac ${label.toLowerCase()} list --json` : null,
    canPrompt: hasCommand && state !== "granted" && state !== "denied",
    needsSettings: state !== "granted" && (!hasCommand || state === "denied" || state === "writeOnly"),
    launchesApp: group === "automation",
  };
};

/** Realm Mobile's status on a Mac that has never paired: the link off, no phone, no window. */
export const remoteStatus = (extra: Partial<RemoteStatus> = {}): RemoteStatus =>
  ({ state: "off", relay: PRODUCTION_REMOTE_RELAY, macName: "Carlton's MacBook Pro", phones: [], pairing: null, ...extra });

/** A paired phone, seen a minute after it was added. */
export const pairedPhone = (phoneId: string, extra: Partial<PairedPhone> = {}): PairedPhone =>
  ({ phoneId, name: "Carlton's iPhone", model: "iPhone18,1", addedAt: 0, lastSeen: 60_000, ...extra });

/** A pairing link the length a real one is (PROTOCOL.md §2): the relay, two ids, two 32-byte keys, the
 *  Mac's name and the expiry, base64url'd after the `#`. A QR test drawing a toy string would be
 *  testing a smaller code than the one a phone is shown. */
export const pairingLink = (windowId: string, expiresAt: number): string => {
  const key = (seed: string) => btoa(seed.repeat(32).slice(0, 32)).replace(/=+$/, "");
  const data = { r: PRODUCTION_REMOTE_RELAY, m: "q3VkM8Lw0FhZ1y2aYb9xXw", k: key("k"), s: key("s"), w: windowId, n: "Carlton's MacBook Pro", e: expiresAt };
  const b64u = btoa(JSON.stringify(data)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `https://realm.computer/pair#1.${b64u}`;
};

export type FakeData = {
  /** `system.info.detachedSince` — when Realm's last window went away. Null (the default) is a server
   *  with a window attached, which is what every test that does not care about it wants. */
  detachedSince?: number | null;
  /** Goal mode: the objective each session is pursuing, by session id. */
  goals?: Record<string, Goal>;
  /** Saved turns, by session id, as their prompts' seqs — and the Library's rows for them, which the
   *  fake lists only while their seq is still saved, so an unsave anywhere takes the row out. */
  savedTurns?: Record<string, number[]>;
  savedEntries?: SavedTurn[];
  /** Friend packs the fake server holds, the words that open them, and which are already open. */
  eggPacks?: UnlockedEggPack[];
  eggWords?: Record<string, string>;
  eggsUnlocked?: string[];
  /** Plan 22: lectures per space, Plynn's meetings folder, and guide progress by `documentsId:path`. */
  lectures?: Record<string, Lecture[]>;
  meetingNotes?: Record<string, MeetingNotesList>;
  plynn?: { available: boolean; folder: string; meetings: PlynnMeeting[] };
  guideProgress?: Record<string, GuideProgress>;
  /** Plan 17 W1: document workspace rows, and an in-memory filesystem per workspace. */
  documentWorkspaces?: Record<string, DocumentWorkspace>;
  documentFiles?: Record<string, Record<string, string>>;
  profiles?: Profile[]; spaces?: Space[];
  items?: Record<string, Item[]>; projects?: Record<string, Project[]>;
  /** By space id. `createWorktree` appends one, as the server's createWorktree does. */
  environments?: Record<string, Environment[]>;
  settings?: Record<string, unknown>;
  computerAllowedApps?: Record<string, string[]>;
  sessions?: Session[]; sessionEvents?: Record<string, StoredSessionEvent[]>;
  /** What `sessions.streaming` answers, by session id: the reply part-way through. Absent: none. */
  streaming?: Record<string, StreamedMessage>;
  /** What `sessions.moveOptions` answers, by session id. Absent: a quiet checkout with nothing pending. */
  moveOptions?: Record<string, Partial<MoveOptions>>;
  /** The `move` that `sessions.queued` answers, by session id. Absent: nothing waiting to move. */
  queuedMoves?: Record<string, PendingMove>;
  /** What `accounts.list` answers: each CLI's own account first, as a fresh home has them. */
  accounts?: Account[];
  importScan?: ImportScan; importResult?: ImportResult;
  usageSummary?: UsageSummary;
  usageActiveDays?: UsageDay[];
  /** Settings ▸ Memory's report and windows. */
  resourceReport?: ResourceReport;
  storageReport?: StorageReport;
  resourcePolicies?: ResourcePolicies;
  usageRecords?: UsageRecords;
  /** The server's copy of the picture on the page about you, or null for none. `setAvatar` writes
   *  a new path here as the server would; `clearAvatar` empties it. */
  avatarPath?: string | null;
  schedules?: Schedule[];
  /** Terminals already created for a session (sessionId → the trio openSessionTerminal returns). */
  sessionTerminals?: Record<string, { terminalId: string; itemId: string }>;
  /** By cwd; absent cwd = not a repo (null). */
  gitInfo?: Record<string, GitInfo | null>;
  /** `workspace.diff` by cwd; absent = not a repo (null). */
  diffs?: Record<string, DiffSummary | null>;
  /** `workspace.fileDiff` by `${cwd}|${path}|${staged}`. */
  patches?: Record<string, FileDiff>;
  /** `workspace.headImage` by `${cwd}|${path}`; absent = no picture in HEAD (null). */
  headImages?: Record<string, string>;
  /** What `workspace.ship` answers next. Replace between calls to walk a flow. */
  shipResult?: ShipResult;
  /** `environments.worktreeStatus` by environment id. Mutate between calls to simulate the tree
   *  changing under an open confirmation. */
  worktreeStatus?: Record<string, WorktreeStatus>;
  /** `environments.branches` by space id; absent = a plain folder. */
  branches?: Record<string, BranchList>;
  /** `checkpoints.list` by environment id (W4). */
  checkpoints?: Record<string, Checkpoint[]>;
  /** `ships.list` by space id (Plan 14 W1). Unordered on the way in — the fake sorts newest-first
   *  like the real store. */
  ships?: Record<string, Ship[]>;
  /** `runs.list` by space id. Unordered on the way in — the fake sorts newest-first like the server. */
  runs?: Record<string, Run[]>;
  /** `runs.get`'s attempt log by run id. A run with no entry reports an empty log, which is what a
   *  never-dispatched run genuinely has. */
  runAttempts?: Record<string, RunAttempt[]>;
  /** `checkpoints.preview` by checkpoint id. Mutate between calls to simulate the checkout moving
   *  under an open confirmation, which is exactly what the acknowledgement exists to catch. */
  checkpointPreview?: Record<string, RestorePreview>;
  /** `checkpoints.turnDiff` by `${checkpointId}|${path}`. */
  turnPatches?: Record<string, FileDiff>;
  /** `skills.list` by space id — what the prompter's @-mention picker offers (W4). Toggles via
   *  `setSkillEnabled` are applied per space on top of these rows, mirroring the disabled-set store. */
  skills?: Record<string, Skill[]>;
  /** The library folder `skills.list` reports. */
  skillsRoot?: string;
  /** A space's user-defined slash commands, by space id. Absent → none, which is what a space with no
   *  `commands/` directory really reports. */
  commands?: Record<string, UserCommand[]>;
  /** Each command file's template, by path: a list carries no bodies, so `commands.expand` reads here. */
  commandBodies?: Record<string, string>;
  /** The folder `commands.list` reports as the space's own writable root. */
  commandsRoot?: string;
  /** A space's project scripts, by space id. Absent → none. */
  scripts?: Record<string, Script[]>;
  /** What `sandbox.get` answers with. Defaults to the shipped posture (`off`) inherited from the
   *  default, on a Mac where Seatbelt works — the state a fresh install is in. */
  sandbox?: SandboxState;
  /** What `project.grep` / `project.files` answer. Empty by default: a test that wants project search
   *  results asks for them, rather than every palette test rendering rows it never mentioned. */
  projectGrep?: ProjectGrepResult;
  projectFiles?: ProjectFilesResult;
  /** What `skills.sources` answers, by space id. Absent → the library alone, which is what a machine
   *  with no other agent directories on it really does report. */
  skillSources?: Record<string, SkillSource[]>;
  /** Imported VS Code themes, as `themes.list` answers. */
  customThemes?: StoredTheme[];
  /** What `themes.installed` finds in the editors' extension folders. */
  editorThemes?: EditorTheme[];
  /** Families downloaded into `~/Realm/fonts`, as `fonts.installed` answers. */
  installedFonts?: InstalledFont[];
  /** What `fonts.catalog` answers with. */
  fontCatalog?: CatalogFont[];
  /** What the native theme picker returns — null is "the user cancelled". */
  pickedThemeFile?: string | null;
  /** What `themes.import` answers with; absent gives a plausible dark theme. */
  importedTheme?: StoredTheme;
  /** What `skills.read` answers, by skill id: the `SKILL.md` body and the files bundled beside it.
   *  Absent id → an empty document with no resources, which is what a one-line SKILL.md really is. */
  skillDocs?: Record<string, { body?: string; frontmatter?: Record<string, string>; resources?: SkillResource[] }>;
  /** What `skills.readFile` answers, keyed `<skillId>/<rel>`. Absent → NOT_FOUND, as on the server. */
  skillFiles?: Record<string, string>;
  /** What `mcp.test` answers, by server id. Absent id → reached false, "no test result configured". */
  mcpTest?: Record<string, McpTestResult>;
  /** Realm memory documents by space id. */
  memoryDocs?: Record<string, string>;
  /** AGENTS.md state by space id (default: a writable primary-folder state, disabled). */
  agentsFiles?: Record<string, AgentsFileState>;
  /** `memory.sources` by session id. */
  memorySources?: Record<string, MemorySources>;
  /** What the next `pickFiles()` answers with; consumed by the call (queue, not a constant). */
  pickFiles?: PickedAttachment[];
  /** When the Library was last looked at, as `openLibrary` answers it; a file newer than this is new. */
  librarySeenSince?: number | null;
  /** What the next `pickFolders()` answers with — main's folder picker, already described. Consumed
   *  by the call, like `pickFiles`. */
  pickFolders?: PickedAttachment[];
  /** What `agents.probe` answers. Mutate `api.data.agentProbe` between calls to simulate the user
   *  installing (or logging into) a CLI while the install card is up. */
  agentProbe?: AgentProbe[];
  /** The space's failover policy. Defaults to the real default (retry on, no chain), so a test that
   *  does not care about failover gets the behaviour a fresh install has. */
  failover?: FailoverPolicy;
  /** Laya's status. Defaults to what a fresh install on a Mac with Homebrew's 3.13 says: not
   *  installed, and off. */
  laya?: LayaStatus;
  /** What `notebooks.setup` answers. Defaults to a Mac with Jupyter on PATH. */
  notebookSetup?: NotebookSetup;
  /** Cloud machines. Defaults to a gcloud signed in with one open billing account, two projects
   *  billed to it, none chosen, and no machines. */
  cloud?: CloudStatus;
  /** What `computers.drivers` answers. Defaults to Google Cloud and Blaxel, and AWS where `cloud`
   *  offers it, as the server gates both on the same REALM_AWS_HOSTS. */
  computerDrivers?: ComputerDriver[];
  /** What `computers.made` answers: nothing left behind by default. */
  made?: { made: MadeByRealm[]; problems: string[] };
  /** What `computers.ssh.hosts` answers: none of either by default. */
  sshHosts?: { hosts: SshConfigHost[]; remotes: RemoteSuggestion[] };
  /** How `computers.ssh.check` answers. By default a computer known to the person's known_hosts that
   *  answers with their key, running Linux. */
  computerCheck?: (ssh: SshTarget, hostKeys?: string[]) => ExistingCheck;
  /** What `computers.state` answers, by host id. Start, Stop, Save and Remove change it as the
   *  server would. */
  computerStates?: Record<string, ComputerState>;
  /** What `computers.hostKey.check` answers, by host id. Trusting clears the computer's identityChanged. */
  hostKeyChecks?: Record<string, HostKeyCheck>;
  /** What `sessions.held` answers, by session id. */
  sessionHeld?: Record<string, SessionHeld>;
  /** The computers after this Mac that `hosts.list` answers. None by default. */
  hosts?: Host[];
  /** What `computers.version` answers for each computer: the same as this Mac by default. */
  computerRealm?: Record<string, ComputerRealm>;
  /** What `computers.projects` answers for each computer: none by default. */
  hostProjects?: Record<string, HostProject[]>;
  /** What `computers.cloneSource` answers: none by default. */
  cloneSource?: CloneSource | null;
  /** How `computers.clone` answers: a project named for the repo by default. Throw to refuse. */
  computerClone?: (id: string, url: string, branch?: string) => HostProject;
  /** What `computers.agents` answers for each computer: neither signed in by default. */
  computerAgents?: Record<string, ComputerAgent[]>;
  /** The code editors `editors.list` reports as installed. None by default — a test that wants the
   *  path menu's editor item says which. */
  editors?: InstalledEditor[];
  /** Calendar access as main reports it while the Meetings switch is on. Full by default. */
  calendarAccess?: CalendarAccess;
  /** What main's app scan lists for the `@` list, and the icons it answers by bundle path. None by
   *  default: a test that is not about apps should see no Apps group at all. */
  installedApps?: InstalledApp[];
  appIcons?: Record<string, string>;
  /** The space's panes `tabs.list` offers the `@` list, keyed by session id, and the card
   *  `tabs.preview` answers for each by item id. None by default. */
  spaceTabs?: Record<string, TabEntry[]>;
  tabCards?: Record<string, TabCard>;
  /** Each session's checkout, as `mentions.files` ranks it. Keyed by session id. */
  workspaceFiles?: Record<string, string[]>;
  /** What `cli.status` answers. Empty by default: a test that is not about the CLI manager should
   *  see no install or update offers at all. */
  cliStatus?: CliStatus[];
  modelCatalog?: ModelInfo[];
  /** What the main-process TCC probe answers (W6's Permissions tab). Defaults to the two honest
   *  can't-check rows plus three probed ones, mirroring main/tcc.ts's shape. */
  tccRows?: TccRow[];
  /** The profile this fake window was opened for (`window.realm.profileId`); absent = the first window. */
  boundProfileId?: string | null;
  /** Profiles another (fake) window is showing — what `focusProfileWindow` answers yes for. */
  profilesInOtherWindows?: string[];
  /** The space this fake window was opened for (`window.realm.spaceId`). */
  boundSpaceId?: string | null;
  /** The space this fake window lands on after a relaunch (`window.realm.landSpaceId`). */
  landingSpaceId?: string | null;
  /** Spaces another (fake) window is showing — what `focusSpaceWindow` answers yes for. */
  spacesInOtherWindows?: string[];
  /** What `newWindow` answers: false when every space is already open. */
  newWindowOpens?: boolean;
  /** The session this fake window holds alone, when it is a session window. */
  sessionWindow?: { sessionId: string; spaceId: string | null } | null;
  /** Sessions open in (fake) windows of their own. */
  sessionsInOwnWindows?: string[];
  /** Saved sign-ins. Each is profile p1's unless it names another `profileId` — sign-ins are a
   *  profile's own, and the fake answers each profile with its rows alone, as main does. */
  credentials?: (BrowserCredential & { profileId?: string })[];
  credentialStatus?: CredentialStatus;
  /** Each profile's unlock policy, by profile id; a profile absent here is on Touch ID. `refuseUnlock`
   *  makes the fake answer a weakening as main does when macOS did not confirm the user. */
  unlockPolicies?: Record<string, UnlockPolicy>;
  refuseUnlock?: boolean;
  /** Passkeys Realm holds. Like `credentials`, the fixture carries NO private key field — a fake
   *  that kept one would be a fake that could pass a test main fails. p1's unless named. */
  passkeys?: (Passkey & { profileId?: string })[];
  /** Toasts main actually posted, in order — an OUTPUT, read as `api.data.shownNotifications`. */
  shownNotifications?: { id: string; title: string; body: string | null; answer?: { sessionId: string; requestId: string } | null }[];
  /** The dock badge's last pushed value — also an output. Starts at 0, like a fresh dock. */
  badgeCount?: number;
  /** Whether main would say the Realm window is focused, i.e. whether a requested toast is actually
   *  posted. Defaults to false (Realm in the background) — the state a toast exists for. */
  windowFocused?: boolean;
  /** What `mac doctor` answers through main (the "Apps on this Mac" rows). Defaults to a machine
   *  mid-setup: Calendar granted, Mail never asked, Reminders denied, Full Disk denied. */
  macAccess?: MacAccessStatus;
  /** How the user "answers" each capability's macOS dialog during a grant, by id. Anything not
   *  named here is answered Allow — the fake's default is the happy path, and a test that cares
   *  about a refusal says so. */
  macGrantAnswers?: Record<string, "granted" | "denied">;
  /** Computer control's two grants. Defaults to the state a fresh install is really in: Accessibility
   *  not granted (Realm has never asked for it), Screen Recording already granted. */
  computerAccess?: ComputerAccessStatus;
  /** Whether the user actually went to System Settings and switched a row on after being asked.
   *  Unnamed rows stay as they were, which is what asking alone does. */
  computerGrantAnswers?: Record<string, "granted">;
  /** What main's gated updater reports (Plan 15 W1). Defaults to today's shipped truth: a packaged
   *  local build is unsigned, so the row is disabled as "unsigned". Mutate between calls to script
   *  an enabled build's states. */
  updateStatus?: UpdateStatus;
  /** MCP servers `mcp.list` answers with (W6). One flat list — see `mcpServer`'s doc comment. */
  mcpServers?: McpServer[];
  /** What the next `mcp.tools.list` answers for a given server id, if scripted; otherwise the fake
   *  echoes back the server's own cached `tools`. Consumed once like `pickFiles`... except it is NOT
   *  consumed — tests mutate it between calls to simulate a live upstream tool list. */
  mcpToolsResult?: Record<string, McpTool[]>;
  /** What `mcp.tools.list` answers as `error` for a server id, if set — a connect failure is a result,
   *  never a throw (see the Api doc comment). */
  mcpToolsError?: Record<string, string | null>;
  /** How `mcp.oauth.start` answers per server id: refused for want of a registration (the sign-in
   *  sheet's cue), or connected with the GitHub CLI. Absent = a browser URL. */
  mcpOauthStart?: Record<string, "no-registration" | "registration-refused" | "cli">;
  /** What `mcp.oauth.options` answers per server id. Absent = a server Realm knows nothing about. */
  mcpSignInOptions?: Record<string, McpSignInOptions>;
  /** Set = `mcp.oauth.useCli` refuses with this sentence. */
  mcpCliError?: string;
  /** Set = `mcp.oauth.deviceWait` rejects with this code (the code expired, or was declined). */
  mcpDeviceError?: string;
  /** The full call log `mcp.calls.list` pages over (W7). Unordered on the way in — the fake sorts and
   *  filters like the real store does, so a test can just append in whatever order it likes. */
  mcpCalls?: McpCall[];
  /** Realm-native providers `mcp.providers.list` answers with (W4). Flat like `mcpServers`: these
   *  fakes exercise one space at a time. */
  mcpProviders?: { name: string; enabled: boolean; offered: boolean | null; needs: string | null }[];
  /** The same, per space, for a test where spaces must differ (Settings ▸ Computer use). A space
   *  missing here answers with `mcpProviders`. */
  mcpProvidersBySpace?: Record<string, { name: string; enabled: boolean; offered: boolean | null; needs: string | null }[]>;
  /** Profile memory docs by profile id (W4's Library page). */
  profileMemoryDocs?: Record<string, string>;
  /** Per-space disable override for the inherited profile doc — mirrors the server's polarity
   *  (absent = inherited ON). */
  profileDocDisabled?: Record<string, boolean>;
  /** Each profile's memory repo, by profile id (absent = none attached). */
  memoryRepos?: Record<string, MemoryRepoState>;
  /** Per-space opt-out of the profile's repo — the server's polarity (absent = inherited). */
  memoryRepoInheritDisabled?: Record<string, boolean>;
  /** `memory.repo.log` by owner key (`profile:p1`, `space:s1`). */
  memoryRepoLogs?: Record<string, MemoryRepoCommit[]>;
  /** When set, `memory.repo.attach` refuses with this message, as the server refuses a folder that is
   *  not a memory repo. */
  memoryRepoAttachError?: string;
  /** Each space's own memory repo, by space id (absent = none). */
  spaceOwnMemoryRepos?: Record<string, MemoryRepoState>;
  /** What `memory.repo.checkRemote` answers, by owner key (`profile:p1`); absent = "unknown". */
  memoryRemoteChecks?: Record<string, MemoryRemoteCheck>;
  /** What `memory.repo.importClaude` would add, by owner key; absent = nothing to import. */
  claudeImports?: Record<string, MemoryClaudeImport>;
  /** What `memory.repo.claudeBackfill` answers, by profile id: `last` before "Check now", `next` after
   *  it, `placed` after `memory.repo.setClaudeProject`. Absent = it has not run yet. */
  claudeBackfills?: Record<string, { last: MemoryClaudeBackfill; next?: MemoryClaudeBackfill; placed?: MemoryClaudeBackfill }>;
  /** The memory library (`memory.library.*`): its sources, and every file whole. A write, a create and a
   *  delete change `memoryFiles` as the server would; an external file refuses a write or delete with
   *  MEMORY_EXTERNAL_UNCONFIRMED unless confirmed. */
  memoryLibrarySources?: MemoryLibrarySource[];
  memoryFiles?: MemoryLibraryFile[];
  /** The notifications feed `notifications.list` pages over (W5). Unordered on the way in — the fake
   *  sorts (createdAt DESC, id DESC) and pages like the real store, so tests just append. */
  notifications?: Notification[];
  /** Persisted review verdicts by environment id (Plan 13 W3) — what `review.get` answers. */
  reviews?: Record<string, ReviewResult | null>;
  /** The delegation engine's live registry by delegating session id — what `delegation.running` answers. */
  delegatedRuns?: Record<string, DelegatedRun[]>;
  delegationGroups?: Record<string, DelegationGroup[]>;
  delegationStrain?: Record<string, DelegationStrain>;
  /** Each lead session's sub-agents — what `delegation.children` answers. */
  delegatedChildren?: Record<string, DelegatedChild[]>;
  dismissedSubagents?: Record<string, string[]>;
  /** What `delegation.models` answers, for every session. */
  delegableModels?: DelegableModels;
  /** Every space's teammates, archived ones included; `teammates.list` answers the rest by space. */
  teammates?: Teammate[];
  /** What `teammates.usage` answers for each teammate; one with no entry did nothing. */
  teammateUsage?: Record<string, Partial<TeammateUsage>>;
  /** Every space's team board rows; `teams.board` answers one space's. */
  teamBoard?: BoardRow[];
  /** What `search.query` answers (Plan 16 W2), regardless of query — palette tests script the groups.
   *  Delay it with `delays["search"]` to hold results in flight. */
  searchResults?: SearchResults;
  /** The Library's file index, as one flat list. The fake pages and filters it here rather than
   *  answering a fixed page, so a test can prove the page's own paging without a server. */
  artifacts?: LibraryEntry[];
  /** The profile each ADDED file in `artifacts` belongs to, by entry id — an added file has no space
   *  for the fake to read its profile off, as it has none on the server. */
  addedProfiles?: Record<string, string>;
  /** What `library.add` answers. Absent, the fake copies every path in as an added file (folders are
   *  whatever the test says they are: `addFolders`), and lists it in `artifacts` from then on. */
  libraryAdd?: ((input: LibraryAddInput) => LibraryAddResult) | null;
  /** The paths `library.add` should treat as folders, with what each holds. */
  addFolders?: Record<string, { files: string[]; bytes: number; subfolders: number }>;
  /** Realm Mobile's status, as `remote.status` answers it. Defaults to what a Mac that has never paired
   *  says: the link off, no phones, no window. `startRemotePairing` opens a window here and
   *  `answerRemotePairing` adds the phone a yes answered, so a test reads the server's side back. */
  remote?: RemoteStatus;
  /** When set, `remote.status` fails with this message — a server without Realm Mobile, say. */
  remoteError?: string | null;
  /** The phones waiting to pair, by request id: what a yes adds. A test announces one to the store
   *  with `applyPairRequest`, as the `remote.pairRequest` broadcast would. */
  remoteRequests?: Record<string, PairRequest>;
  /** What `sessions.digest` answers per session id: where each left off. Absent = no replies. */
  lastReplies?: Record<string, string>;
  /** `iconAssets.list` by profile id — the space icon picker's "Generated"/"Uploaded" library. */
  iconAssets?: Record<string, IconAsset[]>;
  /** What `pickIconImage()` answers with. Defaults to null (cancelled) — a test opts in by setting
   *  it, and mutates `api.data.pickIconImage` between calls to change the answer (not consumed). */
  pickIconImage?: PickedFile | null;
};

export type FakeApi = Api & {
  /** Method-call log, e.g. `listItems:s1`, `setSetting:ui.theme=dark`. */
  calls: string[];
  disposed: string[];
  /** Browser ids whose native view the store asked main to destroy. */
  destroyedBrowserViews: string[];
  /** Every `sendMessage`, with the attachments that actually went on the wire. `mentions` is present
   *  only when non-empty, so mention-free assertions stay byte-for-byte what they always were. */
  sent: { id: string; text: string; attachments: Attachment[]; mentions?: string[]; elements?: ElementChip[]; delivery?: "auto" | "queue" | "steer"; mentionRefs?: MentionRef[]; tabs?: TabRef[]; spoken?: true }[];
  /** What `scripts.save` was handed, verbatim — the fields a form sends are the thing worth
   *  asserting, and the `calls` log only carries an id. */
  savedScripts: { spaceId: string; script: ScriptInput }[];
  /** What `sessions.queued` answers. Set by a test that needs a pane to mount over a queue. */
  queuedPrompts: QueuedPrompt[];
  /** What `limits.get` answers. Empty by default: an account nobody has asked about reports nothing,
   *  which is the state the plan card has to render honestly. */
  planLimitRows: PlanLimits[];
  /** Every `mcp.add`/`mcp.update` input exactly as sent — what the secrecy tests read: an update that
   *  should have omitted `env` is caught here, not inferred from state. */
  mcpWrites: (AddMcpServerInput | UpdateMcpServerInput)[];
  /** Every `import.apply` selection exactly as sent — what the Import panel's tests read, so a
   *  filtered-out or re-pointed row is caught on the wire rather than inferred from state. */
  importApplied: ImportApplyParams[];
  /** Per-call artificial latency in ms, keyed like `calls` entries (used by race tests). */
  delays: Record<string, number>;
  onCreateTerminal: (() => void) | null;
  /** Main's updater changing state on its own — a download's progress, its end, its failure — pushed
   *  to whoever is watching, as `updates:changed` is. Also becomes what `updateStatus` answers. */
  emitUpdateStatus: (status: UpdateStatus) => void;
  /** macOS answered the calendar prompt, or the grant changed in System Settings. */
  emitCalendarAccess: (access: CalendarAccess) => void;
  /** Live views of the fake's data (mutable). */
  data: Required<FakeData>;
};

/** Defaults: profiles p1 "Work" / p2 "School"; spaces s1 "Versed" and s2 "Homework", BOTH under p1
 *  (#7c6cff / #3ddc97); items: s1 has one terminal (i1). Pass `overrides` to replace any of these.
 *
 *  Both default spaces share a profile because the sidebar is profile-scoped: its sections, ⌃Tab and
 *  ⌘1…9 all stay within one profile, so a fixture that split its two spaces across two profiles
 *  would model a sidebar with one section in it — not the two-space sidebar these tests mean.
 *  p2 is deliberately left empty; the profile-crossing tests pass their own spaces. */
/** The registry's three cloud drivers as `computers.drivers` sends them, each on its CLI sign-in. */
/** The existing-computer driver as the server lists it: its options name the fields step 2 draws. */
export const FAKE_EXISTING_DRIVER: ComputerDriver = {
  id: "existing", kind: "attach", name: "A computer you have", logo: "linux", presets: [], accounts: [],
  options: [
    { key: "host", label: "Address", help: "user@host, an IP, or a tailnet name", type: "string", group: "basic", mutable: "no", required: true },
    { key: "name", label: "Name in Realm", type: "string", group: "basic", mutable: "live", required: true },
    { key: "port", label: "Port", type: "number", group: "basic", mutable: "no", default: 22, min: 1, max: 65535 },
    { key: "user", label: "User", type: "string", group: "advanced", mutable: "no" },
  ],
  capabilities: { stop: false, resize: "none", growDisk: "none", spot: false, gpu: false, idleStop: "none", rename: true, shell: "ssh", link: "ssh-tunnel" },
};

export function fakeDrivers(aws: boolean): ComputerDriver[] {
  const vm = { stop: true, resize: "none", growDisk: "none", spot: true, gpu: false, idleStop: "host", rename: false, shell: "ssh", link: "tailnet" } as const;
  const driver = (id: string, name: string, logo: string, capabilities: ComputerDriver["capabilities"]): ComputerDriver =>
    ({ id, kind: "machine", name, logo, options: [], presets: [], capabilities, accounts: [{ id: null, label: `${name} sign-in` }] });
  return [
    FAKE_EXISTING_DRIVER,
    driver("gcp", "Google Cloud", "googleCloud", vm),
    ...(aws ? [driver("aws", "AWS", "aws", vm)] : []),
    driver("blaxel", "Blaxel", "blaxel", { ...vm, stop: false, resize: "cold", spot: false, idleStop: "provider", shell: "exec", link: "preview" }),
  ];
}

export function fakeApi(overrides: FakeData = {}): FakeApi {
  const calls: string[] = [];
  const disposed: string[] = [];
  const destroyedBrowserViews: string[] = [];
  const sent: { id: string; text: string; attachments: Attachment[]; mentions?: string[]; elements?: ElementChip[]; delivery?: "auto" | "queue" | "steer"; mentionRefs?: MentionRef[]; tabs?: TabRef[]; spoken?: true }[] = [];
  /** What `scripts.save` was handed, verbatim. A typed capture beside `sent`, because the fields a
   *  form sends are the thing worth asserting and the `calls` log only carries an id. */
  const savedScripts: { spaceId: string; script: ScriptInput }[] = [];
  const queuedPrompts: QueuedPrompt[] = [];
  const planLimitRows: PlanLimits[] = [];
  const data: Required<FakeData> = {
    detachedSince: overrides.detachedSince ?? null,
    profiles: overrides.profiles ?? [profile("p1", "Work"), profile("p2", "School")],
    boundProfileId: overrides.boundProfileId ?? null,
    profilesInOtherWindows: overrides.profilesInOtherWindows ?? [],
    boundSpaceId: overrides.boundSpaceId ?? null,
    landingSpaceId: overrides.landingSpaceId ?? null,
    spacesInOtherWindows: overrides.spacesInOtherWindows ?? [],
    newWindowOpens: overrides.newWindowOpens ?? true,
    sessionWindow: overrides.sessionWindow ?? null,
    sessionsInOwnWindows: overrides.sessionsInOwnWindows ?? [],
    spaces: overrides.spaces ?? [space("s1", "p1", "Versed", { color: "#7c6cff" }), space("s2", "p1", "Homework", { color: "#3ddc97" })],
    items: overrides.items ?? { s1: [item("i1", "s1", { title: "Terminal" })] },
    projects: overrides.projects ?? {},
    environments: overrides.environments ?? {},
    settings: overrides.settings ?? {},
    computerAllowedApps: overrides.computerAllowedApps ?? {},
    goals: overrides.goals ?? {},
    savedTurns: overrides.savedTurns ?? {},
    savedEntries: overrides.savedEntries ?? [],
    eggPacks: overrides.eggPacks ?? [],
    eggWords: overrides.eggWords ?? {},
    eggsUnlocked: overrides.eggsUnlocked ?? [],
    sessions: overrides.sessions ?? [],
    accounts: overrides.accounts ?? [
      { id: "default-claude", kind: "claude", label: "Default", configDir: null, signedIn: null, email: null, plan: null, createdAt: 0 },
      { id: "default-codex", kind: "codex", label: "Default", configDir: null, signedIn: null, email: null, plan: null, createdAt: 0 },
    ],
    sessionEvents: overrides.sessionEvents ?? {},
    streaming: overrides.streaming ?? {},
    moveOptions: overrides.moveOptions ?? {},
    queuedMoves: overrides.queuedMoves ?? {},
    sessionTerminals: overrides.sessionTerminals ?? {},
    gitInfo: overrides.gitInfo ?? {},
    diffs: overrides.diffs ?? {},
    patches: overrides.patches ?? {},
    headImages: overrides.headImages ?? {},
    shipResult: overrides.shipResult ?? {
      commit: { state: "committed", sha: "abc1234", subject: "a commit", reason: null },
      push: { state: "pushed", remote: "origin", branch: "main", reason: null },
      pr: { state: "created", url: "https://github.com/acme/widgets/pull/1", reason: null },
    },
    worktreeStatus: overrides.worktreeStatus ?? {},
    branches: overrides.branches ?? {},
    checkpoints: overrides.checkpoints ?? {},
    ships: overrides.ships ?? {},
    // COPIED, not aliased: `mutateRun` writes rows in place (like the server's own row update), and
    // sharing the caller's array would let one test's cancel leak into the next test's fixture — a
    // module-level `const data: FakeData` is the normal way these suites are written.
    runs: Object.fromEntries(Object.entries(overrides.runs ?? {}).map(([k, v]) => [k, v.map((r) => ({ ...r }))])),
    runAttempts: overrides.runAttempts ?? {},
    checkpointPreview: overrides.checkpointPreview ?? {},
    turnPatches: overrides.turnPatches ?? {},
    skills: overrides.skills ?? {},
    skillsRoot: overrides.skillsRoot ?? "/realm-home/skills",
    commands: overrides.commands ?? {},
    commandBodies: overrides.commandBodies ?? {},
    commandsRoot: overrides.commandsRoot ?? "/realm-home/commands",
    scripts: overrides.scripts ?? {},
    sandbox: overrides.sandbox ?? {
      prefs: { posture: "off", network: true }, inherited: true, defaults: { posture: "off", network: true },
      policy: { posture: "off", network: true, writableRoots: [], readableRoots: [], readOnlyPaths: [], protectedRoots: [] },
      summary: "Not sandboxed — this session runs with your full account.", available: true, unavailableReason: null,
    },
    projectGrep: overrides.projectGrep ?? { hits: [], source: "git", truncated: false },
    projectFiles: overrides.projectFiles ?? { hits: [], source: "git", truncated: false },
    skillSources: overrides.skillSources ?? {},
    customThemes: overrides.customThemes ?? [],
    editorThemes: overrides.editorThemes ?? [],
    installedFonts: overrides.installedFonts ?? [],
    fontCatalog: overrides.fontCatalog ?? [],
    pickedThemeFile: overrides.pickedThemeFile ?? null,
    importedTheme: overrides.importedTheme ?? {
      id: "imported", label: "Imported", mode: "dark" as const,
      seed: { bg: "#101014", ink: "#e6e6e6", accent: "#7aa2f7", green: "#3fb950", orange: "#d29922", red: "#f85149",
        syntax: { comment: "#6a737d", keyword: "#bb9af7", string: "#9ece6a", number: "#ff9e64", title: "#7aa2f7", type: "#2ac3de", attr: "#e0af68" } },
      source: { file: "/themes/Imported.json", derived: [] },
    },
    skillDocs: overrides.skillDocs ?? {},
    skillFiles: overrides.skillFiles ?? {},
    mcpTest: overrides.mcpTest ?? {},
    memoryDocs: overrides.memoryDocs ?? {},
    agentsFiles: overrides.agentsFiles ?? {},
    memorySources: overrides.memorySources ?? {},
    pickFiles: overrides.pickFiles ?? [],
    librarySeenSince: overrides.librarySeenSince ?? null,
    pickFolders: overrides.pickFolders ?? [],
    agentProbe: overrides.agentProbe ?? [{ kind: "fake", available: true, version: "fake", loggedIn: true, reason: null }],
    failover: overrides.failover ?? DEFAULT_FAILOVER_POLICY,
    editors: overrides.editors ?? [],
    installedApps: overrides.installedApps ?? [],
    spaceTabs: overrides.spaceTabs ?? {},
    tabCards: overrides.tabCards ?? {},
    appIcons: overrides.appIcons ?? {},
    workspaceFiles: overrides.workspaceFiles ?? {},
    cloud: overrides.cloud ?? {
      gcp: {
        account: "you@example.com", problem: null,
        billingAccounts: [{ id: "000000-AAAAAA-000000", name: "Credits", open: true }], billingAccount: "000000-AAAAAA-000000",
        projects: ["realm-hosts", "side-project"], project: null,
        spec: DEFAULT_CLOUD_HOST_SPECS.gcp, estimate: { runningPerHour: 0.134, pausedPerMonth: 10, source: "fake" }, realmKey: false, keyName: null,
      },
      aws: { account: "000000000000", problem: null, spec: DEFAULT_CLOUD_HOST_SPECS.aws, estimate: { runningPerHour: 0.1682, pausedPerMonth: 8, source: "fake" }, realmKey: false, keyName: null },
      blaxel: { workspace: "your-team", problem: null, spec: DEFAULT_CLOUD_HOST_SPECS.blaxel, estimate: { runningPerHour: 0.3312, pausedPerMonth: 6, source: "fake" }, realmKey: false, keyName: null },
      hosts: [],
      disconnectedAccounts: [],
      accounts: [],
      azure: null,
      defaultAccounts: { gcp: "cli", aws: "cli", blaxel: "cli", azure: "cli" },
    },
    computerDrivers: overrides.computerDrivers ?? fakeDrivers(overrides.cloud === undefined || overrides.cloud.aws !== null),
    sshHosts: overrides.sshHosts ?? { hosts: [], remotes: [] },
    made: overrides.made ?? { made: [], problems: [] },
    computerStates: overrides.computerStates ?? {},
    hostKeyChecks: overrides.hostKeyChecks ?? {},
    sessionHeld: overrides.sessionHeld ?? {},
    hosts: overrides.hosts ?? [],
    computerRealm: overrides.computerRealm ?? {},
    hostProjects: overrides.hostProjects ?? {},
    cloneSource: overrides.cloneSource ?? null,
    computerClone: overrides.computerClone ?? ((_id, url) => { const name = url.replace(/\.git$/, "").split("/").pop()!; return { id: `cloned-${name}`, name, path: `/home/realm/realm/${name}`, environmentId: null }; }),
    computerAgents: overrides.computerAgents ?? {},
    computerCheck: overrides.computerCheck ?? (() => ({ answered: true, hostKeys: ["ssh-ed25519 AAAAC3Nza"], fingerprints: ["SHA256:q3Vf9xTw"], keySource: "known_hosts", system: "Linux x86_64", problem: null })),
    notebookSetup: overrides.notebookSetup ?? { server: "jupyter", kernel: "server", canInstallUv: false, installing: false, installError: null },
    laya: overrides.laya ?? { mode: "off", installed: false, runtime: { state: "not-installed", python: { path: "/opt/homebrew/bin/python3.13", version: "3.13.12" } }, stepsLogged: 0, dir: "/Users/u/Realm/laya", assist: { available: false, reason: "No checkpoint has been evaluated yet. Train Laya on this Mac first; Assist unlocks when one scores 95% on held-out steps.", threshold: null, accuracy: null } },
    cliStatus: overrides.cliStatus ?? [],
    // The model catalog the picker's detail pane reads. Empty by default because that is the state
    // every test but a catalog test wants: prices are additive, and a fixture that invented them
    // would put numbers into snapshots that have nothing to do with what is being tested.
    modelCatalog: overrides.modelCatalog ?? [],
    credentials: overrides.credentials ?? [],
    credentialStatus: overrides.credentialStatus ?? { available: true, canPromptTouchID: true, canPromptDeviceOwner: true, presenceTtlMs: 0 },
    unlockPolicies: overrides.unlockPolicies ?? {},
    refuseUnlock: overrides.refuseUnlock ?? false,
    passkeys: overrides.passkeys ?? [],
    lectures: overrides.lectures ?? {},
    meetingNotes: overrides.meetingNotes ?? {},
    plynn: overrides.plynn ?? { available: false, folder: "/tmp/plynn/Meetings", meetings: [] },
    guideProgress: overrides.guideProgress ?? {},
    usageSummary: overrides.usageSummary ?? emptyUsageSummary(),
    usageActiveDays: overrides.usageActiveDays ?? [],
    resourceReport: overrides.resourceReport ?? emptyResourceReport(),
    storageReport: overrides.storageReport ?? { measuredAt: 0, method: "extents", items: [] },
    resourcePolicies: overrides.resourcePolicies ?? defaultResourcePolicies(),
    usageRecords: overrides.usageRecords ?? emptyUsageRecords(),
    avatarPath: overrides.avatarPath ?? null,
    schedules: overrides.schedules ?? [],
    importScan: overrides.importScan ?? { sessions: [], memories: [], skills: [], sources: [] },
    importResult: overrides.importResult ?? { sessions: [], memories: [], skills: [], spacesCreated: [] },
    tccRows: overrides.tccRows ?? [
      { id: "filesAndFolders", label: "Files & Folders", state: "unknown", detail: "Can't be checked until used — macOS only reveals these grants by asking." },
      { id: "automation", label: "Automation", state: "unknown", detail: "Can't be checked until used — grants are per-app-pair." },
      { id: "screenRecording", label: "Screen Recording", state: "denied", detail: "macOS reports the grant as refused." },
      { id: "accessibility", label: "Accessibility", state: "granted", detail: "macOS reports Realm as a trusted accessibility client." },
      { id: "fullDisk", label: "Full Disk Access", state: "denied", detail: "macOS refused Realm a file only Full Disk Access unlocks." },
    ],
    shownNotifications: overrides.shownNotifications ?? [],
    badgeCount: overrides.badgeCount ?? 0,
    windowFocused: overrides.windowFocused ?? false,
    macAccess: overrides.macAccess ?? {
      cli: { present: true, path: "/opt/homebrew/bin/mac", version: "0.6.0" },
      host: { name: "Realm", bundlePath: "/Applications/Realm.app", packaged: true },
      rows: [
        macRow("calendar", "Calendar", "data", "granted"),
        macRow("reminders", "Reminders", "data", "denied"),
        macRow("automation:Mail", "Mail", "automation", "notRequested"),
        macRow("fullDiskAccess", "Full Disk Access", "disk", "denied"),
      ],
    },
    macGrantAnswers: overrides.macGrantAnswers ?? {},
    computerGrantAnswers: overrides.computerGrantAnswers ?? {},
    computerAccess: overrides.computerAccess ?? {
      hostName: "Realm", packaged: true, signed: true, helperAvailable: true,
      rows: [
        { id: "accessibility", label: "Accessibility", state: "denied", detail: "Required.", canPrompt: true, needsSettings: true, askExplanation: "macOS will open System Settings.",
          stale: false, canRepair: true, repairExplanation: "Clears Realm's entry and asks again.", settingsPlace: "Privacy & Security ▸ Device Control and Data Access" },
        { id: "screenRecording", label: "Screen Recording", state: "granted", detail: "Optional.", canPrompt: false, needsSettings: false, askExplanation: null,
          stale: false, canRepair: false, repairExplanation: null, settingsPlace: "Privacy & Security ▸ Screen & System Audio Recording" },
      ],
    },
    updateStatus: overrides.updateStatus ?? { version: "0.0.1", state: { kind: "disabled", reason: "unsigned" } },
    calendarAccess: overrides.calendarAccess ?? "full",
    mcpServers: overrides.mcpServers ?? [],
    mcpToolsResult: overrides.mcpToolsResult ?? {},
    mcpToolsError: overrides.mcpToolsError ?? {},
    mcpOauthStart: overrides.mcpOauthStart ?? {},
    mcpSignInOptions: overrides.mcpSignInOptions ?? {},
    mcpCliError: overrides.mcpCliError ?? "",
    mcpDeviceError: overrides.mcpDeviceError ?? "",
    mcpCalls: overrides.mcpCalls ?? [],
    mcpProviders: overrides.mcpProviders ?? [{ name: "realm-browser", enabled: true, offered: true, needs: null }],
    mcpProvidersBySpace: overrides.mcpProvidersBySpace ?? {},
    profileMemoryDocs: overrides.profileMemoryDocs ?? {},
    profileDocDisabled: overrides.profileDocDisabled ?? {},
    memoryRepos: overrides.memoryRepos ?? {},
    memoryRepoInheritDisabled: overrides.memoryRepoInheritDisabled ?? {},
    memoryRepoLogs: overrides.memoryRepoLogs ?? {},
    memoryRepoAttachError: overrides.memoryRepoAttachError ?? "",
    spaceOwnMemoryRepos: overrides.spaceOwnMemoryRepos ?? {},
    memoryRemoteChecks: overrides.memoryRemoteChecks ?? {},
    claudeImports: overrides.claudeImports ?? {},
    claudeBackfills: overrides.claudeBackfills ?? {},
    memoryLibrarySources: overrides.memoryLibrarySources ?? [],
    memoryFiles: overrides.memoryFiles ?? [],
    documentWorkspaces: overrides.documentWorkspaces ?? {},
    documentFiles: overrides.documentFiles ?? {},
    notifications: overrides.notifications ?? [],
    reviews: overrides.reviews ?? {},
    delegatedRuns: overrides.delegatedRuns ?? {},
    delegationGroups: overrides.delegationGroups ?? {},
    delegationStrain: overrides.delegationStrain ?? {},
    delegatedChildren: overrides.delegatedChildren ?? {},
    dismissedSubagents: overrides.dismissedSubagents ?? {},
    delegableModels: overrides.delegableModels ?? { models: [], own: { kind: "claude", label: "Fable 5.1" } },
    teammates: overrides.teammates ?? [],
    teammateUsage: overrides.teammateUsage ?? {},
    teamBoard: overrides.teamBoard ?? [],
    searchResults: overrides.searchResults ?? { sessions: [], items: [], skills: [], memory: [] },
    artifacts: overrides.artifacts ?? [],
    addedProfiles: overrides.addedProfiles ?? {},
    libraryAdd: overrides.libraryAdd ?? null,
    addFolders: overrides.addFolders ?? {},
    iconAssets: overrides.iconAssets ?? {},
    lastReplies: overrides.lastReplies ?? {},
    pickIconImage: overrides.pickIconImage ?? null,
    remote: overrides.remote ?? remoteStatus(),
    remoteError: overrides.remoteError ?? null,
    remoteRequests: overrides.remoteRequests ?? {},
  };
  let n = 100;
  /** `library.remove`'s holds, by removal id: what each took from `artifacts`, and where it stood. */
  const removals = new Map<string, { entry: LibraryEntry; index: number }[]>();
  /** A server row connected the way a sign-in route would leave it. */
  const connectFake = (id: string, via: NonNullable<McpServer["oauthVia"]>) => {
    const i = data.mcpServers.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no mcp server ${id}`);
    data.mcpServers[i] = { ...data.mcpServers[i]!, authKind: "oauth", oauthStatus: "connected", oauthVia: via };
  };
  const findSpace = (id: string) => { const s = data.spaces.find((x) => x.id === id); if (!s) throw new Error(`no space ${id}`); return s; };
  // The library is one folder, so an offer clears from every space's rows at once.
  const clearSkillOffer = (id: string) => {
    for (const rows of Object.values(data.skills)) {
      const i = rows.findIndex((r) => r.id === id);
      if (i >= 0) rows[i] = { ...rows[i]!, updateAvailable: false };
    }
  };
  const findRun = (id: string) => {
    const r = Object.values(data.runs).flat().find((x) => x.id === id);
    if (!r) throw new Error(`no run ${id}`);
    return r;
  };
  /** Apply a write to the stored run IN PLACE, like the server's own row update — a fake that
   *  returned a fresh object while leaving the list stale would let a test pass on a stale read. */
  const mutateRun = (id: string, patch: Partial<Run>): Run => {
    const list = data.runs[findRun(id).spaceId]!;
    const i = list.findIndex((r) => r.id === id);
    const next = { ...list[i]!, ...patch, updatedAt: (list[i]!.updatedAt ?? 0) + 1 };
    list[i] = next;
    return next;
  };
  const mcpWrites: FakeApi["mcpWrites"] = [];
  const importApplied: FakeApi["importApplied"] = [];
  const memState = (spaceId: string): MemoryState => {
    // The inherited profile doc rides along as the real `memory.get` reports it (W2/W4): the space's
    // own profile, ON unless this space disabled it. Null only when the space is unknown.
    const profileId = data.spaces.find((s) => s.id === spaceId)?.profileId ?? null;
    return {
      path: `/realm-home/memory/${spaceId}.md`, doc: data.memoryDocs[spaceId] ?? "",
      agentsFile: data.agentsFiles[spaceId] ?? agentsFileState(),
      profile: profileId === null ? null : {
        profileId, path: `/realm-home/memory/profile-${profileId}.md`,
        doc: data.profileMemoryDocs[profileId] ?? "", enabledHere: !data.profileDocDisabled[spaceId],
      },
    };
  };
  const reposOfSpace = (spaceId: string): MemoryRepoState[] => {
    const profileId = data.spaces.find((x) => x.id === spaceId)?.profileId;
    const r = profileId ? data.memoryRepos[profileId] : undefined;
    const own = data.spaceOwnMemoryRepos[spaceId];
    return [...(own ? [own] : []), ...(r ? [{ ...r, inheritedHere: !data.memoryRepoInheritDisabled[spaceId] }] : [])];
  };
  const ownerKey = (o: { scope: string; id: string }): string => `${o.scope}:${o.id}`;
  const repoOf = (o: { scope: string; id: string }): MemoryRepoState | undefined => (o.scope === "profile" ? data.memoryRepos[o.id] : data.spaceOwnMemoryRepos[o.id]);
  const putRepo = (r: MemoryRepoState): MemoryRepoState => {
    if (r.scope === "profile") data.memoryRepos[r.ownerId] = r; else data.spaceOwnMemoryRepos[r.ownerId] = r;
    return r;
  };
  const updateWatchers = new Set<(status: UpdateStatus) => void>();
  const calendarWatchers = new Set<(access: CalendarAccess | null) => void>();
  let opensMeetings = true;
  const libraryStars = new Map<string, Set<string>>();
  const api: FakeApi = {
    calls, disposed, destroyedBrowserViews, sent, savedScripts, queuedPrompts, planLimitRows, mcpWrites, importApplied, delays: {}, onCreateTerminal: null, data,
    emitUpdateStatus: (status) => { data.updateStatus = status; for (const cb of updateWatchers) cb({ ...status }); },
    emitCalendarAccess: (access) => { data.calendarAccess = access; for (const cb of calendarWatchers) cb(access); },
    // Plan 17 W1. An in-memory filesystem keyed by workspace id: enough for the store's own tests to
    // exercise open/save without touching disk. The DocumentsPane's own behaviour is covered by
    // buffers.test.ts (the transitions) and the server's service.test.ts (the real filesystem).
    createDocuments: async (spaceId, environmentId) => {
      calls.push(`createDocuments:${spaceId}${environmentId ? `:${environmentId}` : ""}`);
      const existing = (data.items[spaceId] ?? []).find((i) => i.kind === "documents");
      if (existing) return { documentsId: existing.refId, itemId: existing.id };
      const documentsId = `docs${++n}`;
      const it = item(`i${++n}`, spaceId, { kind: "documents", title: "Documents", refId: documentsId });
      (data.items[spaceId] ??= []).push(it);
      data.documentWorkspaces[documentsId] = { id: documentsId, spaceId, environmentId: `env-${spaceId}`, openPaths: [], activePath: null, createdAt: 0, updatedAt: 0 };
      return { documentsId, itemId: it.id };
    },
    getDocuments: async (documentsId) => {
      calls.push(`getDocuments:${documentsId}`);
      const ws = data.documentWorkspaces[documentsId];
      if (!ws) throw new Error(`no documents workspace ${documentsId}`);
      return ws;
    },
    setDocumentTabs: async (documentsId, openPaths, activePath, pinnedPaths) => {
      calls.push(`setDocumentTabs:${documentsId}`);
      const ws = data.documentWorkspaces[documentsId];
      if (!ws) throw new Error(`no documents workspace ${documentsId}`);
      const paths = [...new Set(openPaths)];
      const active = activePath !== null && paths.includes(activePath) ? activePath : (paths[0] ?? null);
      const pinned = (pinnedPaths ?? ws.pinnedPaths ?? []).filter((p) => paths.includes(p));
      const next = { ...ws, openPaths: paths, activePath: active, pinnedPaths: pinned };
      data.documentWorkspaces[documentsId] = next;
      return next;
    },
    detachDocuments: async (documentsId) => { calls.push(`detachDocuments:${documentsId}`); },
    listDocumentEntries: async (documentsId, dir) => {
      calls.push(`listDocumentEntries:${documentsId}:${dir}`);
      return Object.keys(data.documentFiles[documentsId] ?? {})
        .map((path) => ({ path, name: path.split("/").pop() ?? path, isDir: false, size: 0 }));
    },
    readDocument: async (documentsId, path) => {
      calls.push(`readDocument:${documentsId}:${path}`);
      const text = data.documentFiles[documentsId]?.[path];
      if (text === undefined) throw new Error(`no such document ${path}`);
      return { text, hash: `h:${text.length}:${text}` };
    },
    writeDocument: async (documentsId, path, text) => {
      calls.push(`writeDocument:${documentsId}:${path}`);
      (data.documentFiles[documentsId] ??= {})[path] = text;
      return { ok: true as const, hash: `h:${text.length}:${text}` };
    },
    previewInfo: async () => { calls.push("previewInfo"); return { port: 4321, token: "tok" }; },
    openDocumentPath: async (spaceId, path, environmentId) => {
      calls.push(`openDocumentPath:${spaceId}:${path}`);
      const { documentsId, itemId } = await api.createDocuments(spaceId, environmentId);
      await wait(`openDocumentPath:${spaceId}`);
      const ws = data.documentWorkspaces[documentsId]!;
      const openPaths = ws.openPaths.includes(path) ? ws.openPaths : [...ws.openPaths, path];
      data.documentWorkspaces[documentsId] = { ...ws, openPaths, activePath: path };
      return { documentsId, itemId, environmentId: ws.environmentId, path };
    },
    readGuideProgress: async (documentsId, path) => {
      calls.push(`readGuideProgress:${documentsId}:${path}`);
      return data.guideProgress[`${documentsId}:${path}`] ?? { version: 1, topics: {} };
    },
    recordGuideAttempt: async (documentsId, path, topic, correct, total) => {
      calls.push(`recordGuideAttempt:${documentsId}:${path}:${topic}:${correct}/${total}`);
      const key = `${documentsId}:${path}`;
      const prev = data.guideProgress[key] ?? { version: 1 as const, topics: {} };
      const t = prev.topics[topic] ?? { attempts: [], best: 0, last: 0 };
      const score = correct / total;
      const next: GuideProgress = { ...prev, version: 1, topics: { ...prev.topics, [topic]: { attempts: [...t.attempts, { at: 1, correct, total }], best: Math.max(t.best, score), last: score } } };
      data.guideProgress[key] = next;
      return next;
    },
    writeGuideStorage: async (documentsId, path, storage) => {
      calls.push(`writeGuideStorage:${documentsId}:${path}:${JSON.stringify(storage)}`);
      const key = `${documentsId}:${path}`;
      const { storage: _was, ...prev } = data.guideProgress[key] ?? { version: 1 as const, topics: {} };
      data.guideProgress[key] = Object.keys(storage).length ? { ...prev, storage } : prev;
      return { ok: true };
    },
    startLecture: async (spaceId, title) => {
      calls.push(`startLecture:${spaceId}:${title}`);
      const path = `lectures/2026-09-02${title ? `-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}` : ""}.md`;
      (data.documentFiles[`docs-any`] ??= {})[path] = `# ${title || "Lecture"}\n`;
      const r = await api.openDocumentPath(spaceId, path);
      (data.documentFiles[r.documentsId] ??= {})[path] = `# ${title || "Lecture"}\n`;
      (data.lectures[spaceId] ??= []).unshift({ path, title: title || "Lecture 2026-09-02", date: "2026-09-02", hasTranscript: false, sizeBytes: 10 });
      return { ...r, path };
    },
    listLectures: async (spaceId) => { calls.push(`listLectures:${spaceId}`); return data.lectures[spaceId] ?? []; },
    listMeetingNotes: async (spaceId) => data.meetingNotes[spaceId] ?? { root: "", notes: [] },
    plynnList: async () => { calls.push("plynnList"); return data.plynn; },
    plynnImport: async (spaceId, files) => {
      calls.push(`plynnImport:${spaceId}:${files.length}`);
      const imported = files.map((file) => ({ file, path: `lectures/imported-${file.split("/").pop()}` }));
      for (const m of data.plynn.meetings) if (files.includes(m.file)) m.imported = true;
      if (imported[0]) {
        const r = await api.openDocumentPath(spaceId, imported[0].path);
        (data.documentFiles[r.documentsId] ??= {})[imported[0].path] = "# imported\n";
      }
      return { imported, skipped: [] };
    },
    createDocumentFile: async (documentsId, path, _kind, title) => {
      calls.push(`createDocumentFile:${documentsId}:${path}`);
      const text = `# ${title}\n`;
      (data.documentFiles[documentsId] ??= {})[path] = text;
      return { path, hash: `h:${text.length}:${text}` };
    },
    createDocumentFolder: async (documentsId, path) => {
      calls.push(`createDocumentFolder:${documentsId}:${path}`);
      return { path };
    },
    renameDocumentFile: async (documentsId, from, to) => {
      calls.push(`renameDocumentFile:${documentsId}:${from}:${to}`);
      const files = (data.documentFiles[documentsId] ??= {});
      if (to !== from && files[to] !== undefined) throw new Error(`${to} already exists`);
      if (files[from] !== undefined) { files[to] = files[from]!; delete files[from]; }
      const ws = data.documentWorkspaces[documentsId];
      if (ws) {
        ws.openPaths = ws.openPaths.map((p) => (p === from ? to : p));
        if (ws.activePath === from) ws.activePath = to;
      }
      return { path: to };
    },
    listProfiles: async () => { calls.push("listProfiles"); return data.profiles; },
    createProfile: async (input) => {
      calls.push(`createProfile:${input.name}`);
      const p = profile(`p${++n}`, input.name, { icon: input.icon ?? "user", color: input.color ?? "#6b7280", sortOrder: data.profiles.length });
      data.profiles.push(p); return p;
    },
    updateProfile: async (input) => {
      calls.push(`updateProfile:${input.id}:${JSON.stringify({ name: input.name, icon: input.icon, color: input.color })}`);
      const p = data.profiles.find((x) => x.id === input.id);
      if (!p) throw new Error(`profile ${input.id} not found`);
      Object.assign(p, { ...(input.name !== undefined ? { name: input.name } : {}), ...(input.icon !== undefined ? { icon: input.icon } : {}), ...(input.color !== undefined ? { color: input.color } : {}) });
      return { ...p };
    },
    deleteProfile: async (id) => {
      calls.push(`deleteProfile:${id}`);
      // The server's own rule: the last profile cannot go.
      if (data.profiles.length <= 1) throw new Error("This is the only profile, so it can't be deleted. Make another profile first.");
      data.profiles = data.profiles.filter((p) => p.id !== id);
      data.spaces = data.spaces.filter((sp) => sp.profileId !== id);
    },
    profileUsage: async (id) => {
      calls.push(`profileUsage:${id}`);
      const spaces = data.spaces.filter((sp) => sp.profileId === id);
      return { spaces: spaces.length, sessions: data.sessions.filter((se) => spaces.some((sp) => sp.id === se.spaceId)).length };
    },
    boundProfileId: () => data.boundProfileId ?? null,
    openProfileWindow: async (profileId) => { calls.push(`openProfileWindow:${profileId}`); },
    /** Another window shows the profile when the test says one does (`profilesInOtherWindows`). */
    focusProfileWindow: async (profileId) => {
      calls.push(`focusProfileWindow:${profileId}`);
      return data.profilesInOtherWindows.includes(profileId);
    },
    boundSpaceId: () => data.boundSpaceId ?? null,
    landingSpaceId: () => data.landingSpaceId ?? null,
    openSpaceWindow: async (spaceId) => { calls.push(`openSpaceWindow:${spaceId}`); },
    /** Another window shows the space when the test says one does (`spacesInOtherWindows`). */
    focusSpaceWindow: async (spaceId, sessionId, by) => {
      const elsewhere = data.spacesInOtherWindows.includes(spaceId);
      if (elsewhere) calls.push(`focusSpaceWindow:${spaceId}${sessionId ? `:${sessionId}` : ""}${by === "agent" ? " by agent" : ""}`);
      return elsewhere;
    },
    newWindow: async () => { calls.push("newWindow"); return data.newWindowOpens; },
    raiseAfterSignIn: async () => { calls.push("raiseAfterSignIn"); },
    boundSessionWindow: () => data.sessionWindow,
    openSessionWindow: async (sessionId, spaceId) => { calls.push(`openSessionWindow:${sessionId}:${spaceId}`); return true; },
    focusSessionWindow: async (sessionId) => {
      const open = data.sessionsInOwnWindows.includes(sessionId);
      if (open) calls.push(`focusSessionWindow:${sessionId}`);
      return open;
    },
    returnSessionWindow: async (sessionId) => { calls.push(`returnSessionWindow:${sessionId}`); },
    listSessionWindows: async () => [...data.sessionsInOwnWindows],
    setSessionWindowTitle: (title) => { calls.push(`setSessionWindowTitle:${title}`); },
    listSpaces: async () => { calls.push("listSpaces"); await wait("listSpaces"); return [...data.spaces]; },
    listItems: async (sid) => { calls.push(`listItems:${sid}`); await wait(`listItems:${sid}`); return data.items[sid] ?? []; },
    listAllItems: async () => {
      calls.push("listAllItems");
      // Mirrors the server (ItemsStore.listAll): archived rows are not offered to the palette.
      return Object.values(data.items).flat().filter((i) => !i.archived).sort((a, b) => b.updatedAt - a.updatedAt);
    },
    search: async (profileId, query) => {
      calls.push(`search:${profileId}:${query}`);
      await wait("search");
      return data.searchResults;
    },
    libraryArtifacts: async (q) => {
      // The profile first, so the query itself stays the call log's last word.
      if (q.profileId != null) calls.push(`libraryArtifactsProfile:${q.profileId}`);
      if (q.sessionId != null) calls.push(`libraryArtifactsSession:${q.sessionId}`);
      calls.push(`libraryArtifacts:${q.spaceId ?? "all"}:${q.kind ?? "any"}:${q.type ?? "any"}:${q.query ?? ""}`);
      await wait("libraryArtifacts");
      // A profile narrows to its spaces, as the server's join does — and to its own added files, which
      // are in no space.
      const ofProfile = (a: LibraryEntry) => q.profileId == null
        || (a.spaceId === null ? data.addedProfiles[a.id] === q.profileId : data.spaces.find((x) => x.id === a.spaceId)?.profileId === q.profileId);
      const scoped = data.artifacts.filter((a) => ofProfile(a)
        && (q.spaceId == null || a.spaceId === q.spaceId) && (q.sessionId == null || a.sessionId === q.sessionId));
      // One row per file, its newest — the server's collapse, done before the keyset as it is there.
      const collapse = (rows: LibraryEntry[]) => !q.perFile ? rows
        : [...rows].sort((a, b) => b.ts - a.ts || (a.id < b.id ? 1 : -1)).filter((a, i, all) => all.findIndex((x) => x.path === a.path) === i);
      const needle = (q.query ?? "").trim().toLowerCase();
      const matching = collapse(scoped.filter((a) =>
        (q.kind == null || a.kind === q.kind)
        && (q.type == null || artifactTypeOf(a.ext) === q.type)
        && (needle === "" || a.name.toLowerCase().includes(needle))));
      // Same keyset the server uses, so a test that pages here is testing the page's real cursor.
      const before = q.before ?? null;
      const after = before === null ? matching
        : matching.filter((a) => a.ts < before.ts || (a.ts === before.ts && a.id < before.id));
      const total = matching.length;
      return { entries: after.slice(0, q.limit ?? LIBRARY_PAGE_SIZE), total };
    },
    openLibrary: async (profileId) => {
      calls.push(`openLibrary:${profileId}`);
      return { seenSince: data.librarySeenSince };
    },
    browseLibrary: async (q) => {
      calls.push(`browseLibrary:${q.profileId}:${libraryFilterKey(q.filter ?? { by: "recents" })}:${q.sort ?? "modified"}:${q.query ?? ""}`);
      await wait("browseLibrary");
      const needle = (q.query ?? "").trim().toLowerCase();
      const matching = data.artifacts.filter((a) => a.name.toLowerCase().includes(needle) && (!q.paths || q.paths.includes(a.path))
        && (a.spaceId === null ? data.addedProfiles[a.id] === q.profileId : data.spaces.find((x) => x.id === a.spaceId)?.profileId === q.profileId));
      const facets = new Map<string, Map<string, LibraryBrowseEntry>>();
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      for (const a of [...matching].sort((a, b) => b.ts - a.ts || b.id.localeCompare(a.id))) {
        const type = artifactTypeOf(a.ext);
        const fileKind = a.kind === "view" ? "view" : a.path.endsWith("/") ? "folder"
          : a.ext === "pdf" ? "pdf"
          : a.ext === "html" || a.ext === "htm" ? (a.path.includes("/guides/") || a.name.endsWith(".guide.html") ? "guide" : "web")
          : type === "document" || type === "image" || type === "video" ? type : "other";
        const starred = libraryStars.get(q.profileId)?.has(a.path) ?? false;
        const day = a.ts >= today.getTime() ? "today" : "older";
        const entry: LibraryBrowseEntry = { ...a, fileKind, starred, day, ...(q.seenSince != null && a.ts > q.seenSince ? { isNew: true } : {}) };
        for (const key of ["recents", a.kind === "output" ? "sessions" : "you", `kind:${fileKind}`,
          ...(starred ? ["starred"] : []), ...(a.spaceId ? [`space:${a.spaceId}`] : [])]) {
          if (!facets.has(key)) facets.set(key, new Map());
          const files = facets.get(key)!;
          const identity = `${a.kind}:${a.path}`;
          if (!files.has(identity)) files.set(identity, entry);
        }
      }
      const selected = facets.get(libraryFilterKey(q.filter ?? { by: "recents" }));
      const entries = [...selected?.values() ?? []];
      const keyOf = (entry: LibraryBrowseEntry) => q.sort === "name" ? entry.name.toLowerCase() : q.sort === "kind" ? entry.fileKind : entry.ts;
      if (q.sort === "name" || q.sort === "kind") entries.sort((a, b) =>
        String(keyOf(a)).localeCompare(String(keyOf(b))) || a.id.localeCompare(b.id));
      const before = q.before;
      const start = before ? entries.findIndex((entry) => keyOf(entry) === before.key && entry.id === before.id) + 1 : 0;
      const limit = q.limit ?? LIBRARY_PAGE_SIZE;
      const visible = entries.slice(start, start + limit);
      const last = visible.at(-1);
      const days: Record<string, number> = {};
      for (const entry of entries) days[entry.day] = (days[entry.day] ?? 0) + 1;
      return { entries: visible, total: entries.length, counts: Object.fromEntries([...facets].map(([key, files]) => [key, files.size])),
        days, next: last && start + limit < entries.length ? { id: last.id, key: keyOf(last) } : null };
    },
    starLibraryFile: async ({ profileId, path, starred }) => {
      if (!libraryStars.has(profileId)) libraryStars.set(profileId, new Set());
      const stars = libraryStars.get(profileId)!;
      if (starred) stars.add(path);
      else stars.delete(path);
      return { starred };
    },
    addLibraryFiles: async (input) => {
      calls.push(`addLibraryFiles:${input.profileId}:${input.folders ? "folders:" : ""}${input.paths.join(",")}`);
      await wait("addLibraryFiles");
      if (data.libraryAdd) return data.libraryAdd(input);
      const result: LibraryAddResult = { added: [], renamed: [], skipped: [], folders: [] };
      const copy = (path: string) => {
        const name = basenameOf(path);
        const entry: LibraryEntry = { id: `added:${++n}`, sessionId: null, spaceId: null, kind: "added", path: `/realm-home/library/${input.profileId}/${name}`,
          name, ext: extOf(name), ts: Date.now(), sessionTitle: null, agentKind: null };
        data.artifacts.unshift(entry);
        data.addedProfiles[entry.id] = input.profileId;
        result.added.push(entry);
      };
      for (const path of input.paths) {
        const folder = data.addFolders[path];
        if (!folder) { copy(path); continue; }
        if (input.folders) for (const f of folder.files) copy(f);
        else result.folders.push({ path, name: basenameOf(path), files: folder.files.length, bytes: folder.bytes, subfolders: folder.subfolders, more: folder.files.length > LIBRARY_ADD_MAX });
      }
      return result;
    },
    /* The server's rule: only the profile's ADDED files are taken, and the index's other listings of
       the same copy go with them — each remembered where it stood, so the undo puts it back there. */
    removeLibraryFiles: async (input) => {
      calls.push(`removeLibraryFiles:${input.profileId}:${input.paths.join(",")}`);
      await wait("removeLibraryFiles");
      const copies = new Set(data.artifacts.filter((a) => a.kind === "added" && input.paths.includes(a.path) && data.addedProfiles[a.id] === input.profileId).map((a) => a.path));
      if (copies.size === 0) return { removed: [], messages: 0, removal: null };
      const taken = data.artifacts.flatMap((entry, index) => (copies.has(entry.path) ? [{ entry, index }] : []));
      data.artifacts = data.artifacts.filter((a) => !copies.has(a.path));
      const removal = `removal:${++n}`;
      removals.set(removal, taken);
      return {
        removed: taken.filter((t) => t.entry.kind === "added").map((t) => t.entry),
        messages: taken.filter((t) => t.entry.kind === "upload").length,
        removal,
      };
    },
    restoreLibraryFiles: async (input) => {
      calls.push(`restoreLibraryFiles:${input.removal}`);
      await wait("restoreLibraryFiles");
      const taken = removals.get(input.removal);
      if (!taken) throw new Error("That removal can't be undone any more: Realm has deleted its copies.");
      removals.delete(input.removal);
      for (const { entry, index } of taken) data.artifacts.splice(index, 0, entry);
      return { restored: taken.filter((t) => t.entry.kind === "added").map((t) => t.entry), renamed: [] };
    },
    listProjects: async (sid) => { calls.push(`listProjects:${sid}`); await wait(`listProjects:${sid}`); return data.projects[sid] ?? []; },
    listBranches: async (sid) => { calls.push(`listBranches:${sid}`); return data.branches[sid] ?? null; },
    listEnvironments: async (sid) => { calls.push(`listEnvironments:${sid}`); await wait(`listEnvironments:${sid}`); return data.environments[sid] ?? []; },
    createWorktree: async (sid, title, base = null) => {
      calls.push(`createWorktree:${sid}`);
      if (base) calls.push(`createWorktreeFrom:${base}`);
      const slug = (title ?? "session").toLowerCase().replace(/[^a-z0-9]+/g, "-");
      const env: Environment = { id: `env${++n}`, spaceId: sid, path: `/tmp/worktrees/${sid}/${slug}`, branch: `realm/${slug}`,
        kind: "worktree", portBlockStart: 41000 + 10 * (data.environments[sid] ?? []).length, createdAt: 0, updatedAt: 0 };
      (data.environments[sid] ??= []).push(env); return env;
    },
    createSpace: async (input) => {
      const s = space(`s${++n}`, input.profileId, input.name, { icon: input.icon, color: input.color ?? "#ffb454", sortOrder: data.spaces.length });
      data.spaces.push(s); return s;
    },
    /** The server's slugs, under a home of `/home`, without the `-2` it adds for a folder on disk. */
    spaceFolderFor: async (profileId, name) => {
      calls.push(`spaceFolderFor:${profileId}:${name}`);
      const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "space";
      return `/home/${slug(data.profiles.find((p) => p.id === profileId)?.name ?? "")}/${slug(name)}`;
    },
    updateSpace: async (input) => {
      const i = data.spaces.findIndex((x) => x.id === input.id); if (i < 0) throw new Error(`no space ${input.id}`);
      const { id: _id, ...patch } = input;
      const s = { ...data.spaces[i]!, ...patch }; data.spaces[i] = s; return s;
    },
    reorderSpaces: async (ids) => {
      calls.push(`reorderSpaces:${ids.join(",")}`);
      data.spaces.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
    },
    deleteSpace: async (id) => { calls.push(`deleteSpace:${id}`); data.spaces = data.spaces.filter((s) => s.id !== id); },
    createProject: async (spaceId, name, rootPath) => {
      const pr: Project = { id: `pr${++n}`, spaceId, name, rootPath, defaultBranch: "main", createdAt: 0, updatedAt: 0 };
      (data.projects[spaceId] ??= []).push(pr); return pr;
    },
    projectCheckout: async (projectId) => {
      calls.push(`projectCheckout:${projectId}`);
      const project = Object.values(data.projects).flat().find((p) => p.id === projectId);
      if (!project) throw new Error(`no project ${projectId}`);
      const { spaceId, rootPath } = project;
      const known = (data.environments[spaceId] ??= []);
      const env = known.find((e) => e.path === rootPath)
        ?? { id: `env${++n}`, spaceId, path: rootPath, branch: null, kind: "checkout" as const, portBlockStart: null, createdAt: 0, updatedAt: 0 };
      if (!known.includes(env)) known.push(env);
      return env;
    },
    createTerminal: async (sid, cwd) => {
      calls.push(`createTerminal:${sid}${cwd ? `:${cwd}` : ""}`);
      const it = item(`i${++n}`, sid, { title: "Terminal" }); (data.items[sid] ??= []).push(it);
      api.onCreateTerminal?.(); await wait("createTerminal");
      return { terminalId: it.refId, itemId: it.id };
    },
    createBrowser: async (sid, url, opts) => {
      calls.push(`createBrowser:${sid}${url ? `:${url}` : ""}${opts?.incognito ? ":incognito" : ""}`);
      const it = item(`i${++n}`, sid, { kind: "browser", title: "Browser" }); (data.items[sid] ??= []).push(it);
      await wait("createBrowser");
      return { browserId: it.refId, itemId: it.id, url: "" };
    },
    createMachine: async (sid, name) => {
      calls.push(`createMachine:${sid}`);
      const it = item(`i${++n}`, sid, { kind: "machine", title: name }); (data.items[sid] ??= []).push(it);
      await wait("createMachine");
      return { machineId: it.refId, itemId: it.id };
    },
    goalGet: async (sessionId) => { calls.push(`goalGet:${sessionId}`); return { goal: data.goals[sessionId] ?? null }; },
    eggsList: async () => { calls.push("eggsList"); return { packs: data.eggPacks.filter((p) => data.eggsUnlocked.includes(p.id)) }; },
    eggsUnlock: async (passphrase) => {
      calls.push(`eggsUnlock:${passphrase}`);
      // The fake's "crypto": a pack opens for the word its fixture names. Everything the app does
      // with the answer is the same either way, and a scrypt round in a unit test is 100ms of nothing.
      const pack = data.eggPacks.find((p) => data.eggWords[p.id] === passphrase) ?? null;
      if (pack && !data.eggsUnlocked.includes(pack.id)) data.eggsUnlocked.push(pack.id);
      return { pack };
    },
    eggsForget: async (id) => { calls.push(`eggsForget:${id}`); data.eggsUnlocked = data.eggsUnlocked.filter((x) => x !== id); },
    goalStart: async (sessionId, objective, tokenBudget) => {
      calls.push(`goalStart:${sessionId}`);
      const goal = { sessionId, objective, status: "active" as const, tokenBudget, tokensUsed: 0, turns: 0, note: null, startedAt: 0, updatedAt: 0 };
      data.goals[sessionId] = goal;
      return { goal };
    },
    goalSet: async (sessionId, status, note) => {
      calls.push(`goalSet:${sessionId}=${status}`);
      const goal = { ...(data.goals[sessionId] ?? { sessionId, objective: "", tokenBudget: null, tokensUsed: 0, turns: 0, startedAt: 0, updatedAt: 0 }), status, note };
      data.goals[sessionId] = goal;
      return { goal };
    },
    goalResume: async (sessionId) => {
      calls.push(`goalResume:${sessionId}`);
      const goal = { ...(data.goals[sessionId] ?? { sessionId, objective: "", tokenBudget: null, tokensUsed: 0, turns: 0, note: null, startedAt: 0, updatedAt: 0 }), status: "active" as const, note: null };
      data.goals[sessionId] = goal;
      return { goal };
    },
    goalClear: async (sessionId) => { calls.push(`goalClear:${sessionId}`); delete data.goals[sessionId]; },
    createSimulator: async (sid, name) => {
      calls.push(`createSimulator:${sid}`);
      const it = item(`i${++n}`, sid, { kind: "simulator", title: name }); (data.items[sid] ??= []).push(it);
      await wait("createSimulator");
      return { simulatorId: it.refId, itemId: it.id };
    },
    updateItem: async (input) => {
      for (const list of Object.values(data.items)) {
        const i = list.findIndex((x) => x.id === input.id);
        if (i >= 0) { const { id: _id, ...patch } = input; const it = { ...list[i]!, ...patch }; list[i] = it; return it; }
      }
      throw new Error(`no item ${input.id}`);
    },
    setItemSection: async (id, section) => {
      calls.push(`setItemSection:${id}=${section}`);
      for (const list of Object.values(data.items)) {
        const i = list.findIndex((x) => x.id === id);
        if (i >= 0) { const { section: _old, ...rest } = list[i]!; const it = section ? { ...rest, section } : rest; list[i] = it; return it; }
      }
      throw new Error(`no item ${id}`);
    },
    renameItemSection: async (spaceId, from, to) => {
      calls.push(`renameItemSection:${spaceId}:${from}=${to}`);
      let count = 0;
      const list = data.items[spaceId] ?? [];
      list.forEach((x, i) => {
        if (x.section !== from) return;
        const { section: _old, ...rest } = x;
        list[i] = to ? { ...rest, section: to } : rest;
        count++;
      });
      return count;
    },
    deleteItem: async (id) => {
      calls.push(`deleteItem:${id}`);
      // Mirrors the server: a session's item takes its session with it.
      const gone = Object.values(data.items).flat().find((i) => i.id === id);
      if (gone?.kind === "session") data.sessions = data.sessions.filter((x) => x.id !== gone.refId);
      for (const k of Object.keys(data.items)) data.items[k] = data.items[k]!.filter((i) => i.id !== id);
    },
    getSetting: async (key) => { calls.push(`getSetting:${key}`); return data.settings[key] ?? null; },
    setSetting: async (key, value) => { calls.push(`setSetting:${key}=${String(value)}`); data.settings[key] = value; },
    listComputerAllowedApps: async (spaceId) => { calls.push(`listComputerAllowedApps:${spaceId}`); return data.computerAllowedApps[spaceId] ?? []; },
    // Mirrors the server: what comes back is what was stored, sorted and with forbidden ids dropped.
    setComputerAllowedApps: async (spaceId, apps) => {
      calls.push(`setComputerAllowedApps:${spaceId}=${apps.join(",")}`);
      const stored = [...new Set(apps.filter((a) => !COMPUTER_FORBIDDEN_BUNDLE_IDS.includes(a as never)))].sort();
      data.computerAllowedApps[spaceId] = stored;
      return stored;
    },
    markSessionSeen: async (id, seq) => {
      calls.push(`markSessionSeen:${id}@${seq}`);
      const row = data.sessions.find((x) => x.id === id);
      if (row) row.seenSeq = Math.max(row.seenSeq, seq);
    },
    markSessionUnread: async (id) => {
      calls.push(`markSessionUnread:${id}`);
      const row = data.sessions.find((x) => x.id === id);
      if (row && row.lastEventSeq >= 2) row.seenSeq = row.lastEventSeq - 1;
    },
    listHosts: async () => [{ id: "local", kind: "mac", driver: null, name: "This Mac", machine: "MacBook Pro · M4 Max", region: null, state: null, pauseKind: null, available: true }, ...data.hosts],
    computerDrivers: async () => { calls.push("computerDrivers"); return data.computerDrivers; },
    computerSshHosts: async () => { calls.push("computerSshHosts"); return data.sshHosts; },
    computerCheck: async (ssh, hostKeys) => {
      calls.push(`computerCheck:${ssh.alias ?? `${ssh.user}@${ssh.host}:${ssh.port}`}${hostKeys ? ":trusted" : ""}`);
      return data.computerCheck(ssh, hostKeys);
    },
    computerAdd: async (input) => {
      calls.push(`computerAdd:${input.name}:${input.spaceId}:${input.hostKeys.join(",")}`);
      const steps = (["connect", "add-key", "install", "claude", "packages", "start", "token", "check"] as const)
        .map((step, i) => ({ step, state: i === 0 ? "running" as const : "waiting" as const, startedAt: i === 0 ? Date.now() : null, endedAt: null, error: null, fix: null }));
      return { hostId: "host-added", state: "setting-up", steps };
    },
    computerSetup: async (id, from) => { calls.push(`computerSetup:${id}:${from ?? ""}`); return { hostId: id, state: "setting-up", steps: [] }; },
    computerSetupGet: async (id) => { calls.push(`computerSetupGet:${id}`); return { hostId: id, state: "not-set-up", steps: [] }; },
    computerLog: async (id) => { calls.push(`computerLog:${id}`); return { path: `/scratch/logs/computers/${id}.log` }; },
    computerState: async (id, ask) => {
      calls.push(`computerState:${id}${ask === false ? ":stored" : ""}`);
      const state = data.computerStates[id];
      if (!state) throw new RpcError("NOT_FOUND", `no computer ${id}`);
      return state;
    },
    computerStart: async (id) => {
      calls.push(`computerStart:${id}`);
      return (data.computerStates[id] = { ...data.computerStates[id]!, status: "running", since: Date.now() });
    },
    sessionHeld: async (id) => { calls.push(`sessionHeld:${id}`); return data.sessionHeld[id] ?? null; },
    computerStop: async (id) => {
      calls.push(`computerStop:${id}`);
      return (data.computerStates[id] = { ...data.computerStates[id]!, status: "stopped", since: Date.now() });
    },
    computerEdit: async (id, edit) => {
      calls.push(`computerEdit:${id}:${JSON.stringify(edit)}`);
      const was = data.computerStates[id]!;
      return (data.computerStates[id] = { ...was, name: edit.name ?? was.name, labels: edit.labels ?? was.labels, options: { ...was.options, ...edit.options } });
    },
    computerMade: async () => { calls.push("computerMade"); return data.made; },
    computerRemove: async (id) => {
      calls.push(`computerRemove:${id}`);
      delete data.computerStates[id];
      data.cloud.hosts = data.cloud.hosts.filter((h) => h.id !== id);
      data.hosts = data.hosts.filter((h) => h.id !== id);
    },
    computerHostKeyCheck: async (id) => {
      calls.push(`computerHostKeyCheck:${id}`);
      const check = data.hostKeyChecks[id];
      if (!check) throw new RpcError("HOST_KEY_NOT_CHANGED", "Realm is not refusing this computer for its host key");
      return check;
    },
    computerHostKeyTrust: async (id, keys) => {
      calls.push(`computerHostKeyTrust:${id}:${keys.join(",")}`);
      if (data.computerStates[id]) data.computerStates[id] = { ...data.computerStates[id]!, identityChanged: false };
      data.hosts = data.hosts.map((h) => (h.id === id ? { ...h, identityChanged: false } : h));
    },
    computerUpdate: async (id, from) => { calls.push(`computerUpdate:${id}:${from ?? ""}`); return { hostId: id, state: "setting-up", steps: [] }; },
    computerVersion: async (id) => { calls.push(`computerVersion:${id}`); return data.computerRealm[id] ?? { version: "3.2.0", protocol: 2, fit: "same" }; },
    computerProjects: async (id) => { calls.push(`computerProjects:${id}`); return { projects: data.hostProjects[id] ?? [] }; },
    computerClone: async (id, spaceId, url, branch) => { calls.push(`computerClone:${id}:${spaceId}:${url}:${branch ?? ""}`); return data.computerClone(id, url, branch); },
    computerCloneSource: async (sessionId) => { calls.push(`computerCloneSource:${sessionId}`); return data.cloneSource; },
    computerAgents: async (id) => { calls.push(`computerAgents:${id}`); return data.computerAgents[id] ?? [{ kind: "claude", available: true, loggedIn: false }, { kind: "codex", available: true, loggedIn: false }]; },
    computerSignIn: async (id, spaceId, what) => {
      calls.push(`computerSignIn:${id}:${spaceId}:${what}`);
      const it = item(`i${++n}`, spaceId, { title: "Terminal" }); (data.items[spaceId] ??= []).push(it);
      return { terminalId: it.refId, itemId: it.id };
    },
    systemInfo: async () => { calls.push("systemInfo"); return { userName: "Carlton", detachedSince: data.detachedSince ?? null }; },
    pickFolder: async () => "/tmp/picked-repo",
    // Whatever a test parks in `data.pickFiles` is what the native picker "returns".
    pickFiles: async () => { calls.push("pickFiles"); return data.pickFiles.splice(0, data.pickFiles.length); },
    pickFolders: async () => { calls.push("pickFolders"); return data.pickFolders.splice(0, data.pickFolders.length); },
    listIconAssets: async (profileId) => { calls.push(`listIconAssets:${profileId}`); return data.iconAssets[profileId] ?? []; },
    generateIconAsset: async (profileId, prompt) => {
      calls.push(`generateIconAsset:${profileId}:${prompt}`);
      await wait("generateIconAsset");
      const a = iconAsset(`ia${++n}`, profileId, { prompt });
      (data.iconAssets[profileId] ??= []).unshift(a); return a;
    },
    // Mirrors main: a path with no extension is described as a FILE here, because the fake has no
    // disk to stat. Tests that need a folder override this with a `DIRECTORY_MIME` row.
    describePaths: async (paths: string[]) => {
      calls.push("describePaths");
      return paths.map((path) => ({ path, mime: mimeForPath(path), name: basenameOf(path), size: 1 }));
    },
    pickIconImage: async () => { calls.push("pickIconImage"); return data.pickIconImage; },
    // Compression is best-effort and path-shaped; the fake reports the call and hands the path back
    // unchanged, so a test asserting the uploaded path sees the one it supplied.
    compressIconImage: async (path: string) => { calls.push("compressIconImage"); return { path, mime: "image/png", name: "icon.png", size: 1 }; },
    uploadIconAsset: async (profileId, path) => {
      calls.push(`uploadIconAsset:${profileId}:${path}`);
      const a = iconAsset(`ia${++n}`, profileId, { kind: "image", mime: "image/png", dataText: "data:image/png;base64,ZmFrZQ==", prompt: null });
      (data.iconAssets[profileId] ??= []).unshift(a); return a;
    },
    deleteIconAsset: async (id) => {
      calls.push(`deleteIconAsset:${id}`);
      for (const k of Object.keys(data.iconAssets)) data.iconAssets[k] = data.iconAssets[k]!.filter((a) => a.id !== id);
    },
    // Electron hands a dropped File its real path; a pasted one has none, which is how attachFiles
    // tells the two apart. Tests set `path` on the fake File to say which it is.
    pathForFile: (file) => (file as File & { path?: string }).path ?? "",
    saveTempAttachment: async (name, mime, bytes) => {
      calls.push(`saveTempAttachment:${name}`);
      return { path: `/realm-home/tmp/attachments/aa-${name}`, mime: mime || "application/octet-stream", name, size: bytes.byteLength };
    },
    disposeTerminal: (id) => { disposed.push(id); },
    destroyBrowserView: (id) => { destroyedBrowserViews.push(id); },
    listSessions: async (sid) => { calls.push(`listSessions:${sid}`); return data.sessions.filter((s) => s.spaceId === sid); },
    sessionsDigest: async (spaceId) => {
      calls.push(`sessionsDigest:${spaceId}`);
      return data.sessions.filter((s) => s.spaceId === spaceId).map((s) => ({ sessionId: s.id, lastReply: data.lastReplies[s.id] ?? null }));
    },
    listAllSessions: async (profileId = null) => {
      calls.push(`listAllSessions:${profileId ?? "all"}`);
      await wait("listAllSessions");
      // Mirrors the server's join rather than returning everything: a test that asserts the feed is
      // profile-scoped must be able to fail.
      const ids = new Set(data.spaces.filter((sp) => profileId === null || sp.profileId === profileId).map((sp) => sp.id));
      return data.sessions.filter((s) => ids.has(s.spaceId)).map(sessionListRow);
    },
    getSession: async (id) => { calls.push(`getSession:${id}`); const s = data.sessions.find((x) => x.id === id); if (!s) throw new Error(`no session ${id}`); return s; },
    createSession: async (input) => {
      // `cwd` is derived from the environment server-side (W1), so the fake derives it too — a
      // session pinned to a worktree that still reported the space folder would make the
      // prompter's environment chip untestable.
      const env = input.environmentId ? (data.environments[input.spaceId] ?? []).find((e) => e.id === input.environmentId) : undefined;
      const s = session(`se${++n}`, input.spaceId, { agentKind: input.agentKind, projectId: input.projectId ?? null, model: input.model ?? null, effort: input.effort ?? null, permissionMode: input.permissionMode ?? "default", title: input.title ?? "Fake agent session",
        // Mirrors the server: `userDispatched` records the one client-claimable origin (Plan 13 W2).
        ...(input.userDispatched ? { dispatchedBy: { kind: "user-dispatch" as const, sessionId: null } } : {}),
        ...(env ? { environmentId: env.id, cwd: env.path } : {}) });
      data.sessions.push(s);
      calls.push(`createSession:${input.agentKind}`);
      // Mirrors the server: an unlisted session has no item until it is kept.
      if (input.unlisted) return { session: s, itemId: null as unknown as string };
      const it = item(`i${++n}`, input.spaceId, { kind: "session", title: s.title, refId: s.id }); (data.items[input.spaceId] ??= []).push(it);
      return { session: s, itemId: it.id };
    },
    /** Mirrors the server: no item row at all, so the session appears in no list anywhere. */
    startQuickChat: async (spaceId) => {
      calls.push(`startQuickChat:${spaceId}`);
      const s = session(`se${++n}`, spaceId, { agentKind: "claude", model: "claude-haiku-5-5", title: "Fake agent session" });
      data.sessions.push(s);
      return { session: s };
    },
    deleteSession: async (id) => {
      calls.push(`deleteSession:${id}`);
      data.sessions = data.sessions.filter((x) => x.id !== id);
      for (const [sid, rows] of Object.entries(data.items)) data.items[sid] = rows.filter((x) => x.refId !== id);
    },
    sendMessage: async (id, text, attachments, mentions, elements, delivery, sessionRefs, mentionRefs, tabs, afterGroupId) => {
      if (afterGroupId) calls.push(`sendAfterGroup:${id}:${afterGroupId}`);
      calls.push(`sendMessage:${id}=${text}${attachments.length ? ` +[${attachments.map((a) => `${a.path}:${a.mime}`).join(",")}]` : ""}`);
      sent.push({ id, text, attachments, ...(mentions.length ? { mentions } : {}), ...(elements?.length ? { elements } : {}), ...(sessionRefs?.length ? { sessionRefs } : {}), ...(mentionRefs?.length ? { mentionRefs } : {}), ...(tabs?.length ? { tabs } : {}), ...(delivery && delivery !== "auto" ? { delivery } : {}) });
    },
    listTabs: async (sessionId) => ({ tabs: data.spaceTabs[sessionId] ?? [] }),
    previewTab: async (_sessionId, tab) => {
      calls.push(`previewTab:${tab.itemId}`);
      return data.tabCards[tab.itemId] ?? { ...tab, bytes: 0, truncated: false, closed: true };
    },
    mentionFiles: async (sessionId, query, limit) => {
      calls.push(`mentionFiles:${sessionId}:${query}`);
      return { hits: rankPaths(data.workspaceFiles[sessionId] ?? [], query, limit ?? 8), truncated: false, source: "git" };
    },
    forkSession: async (checkpointId, agentKind) => {
      // The kind rides the call log, because "which agent did the fork land on" is the whole of what
      // a cross-agent fork changes and a caller that dropped the argument would look identical.
      calls.push(`forkSession:${checkpointId}${agentKind ? `:${agentKind}` : ""}`);
      await wait("forkSession");
      const cp = Object.values(data.checkpoints).flat().find((c) => c.id === checkpointId);
      if (!cp?.sessionId) throw new Error("FORK_NO_SESSION");
      const ancestor = data.sessions.find((x) => x.id === cp.sessionId);
      const spaceId = ancestor?.spaceId ?? "s1";
      const env: Environment = { id: `env${++n}`, spaceId, path: `/tmp/worktrees/${spaceId}/fork`, branch: "realm/fork",
        kind: "worktree", portBlockStart: null, createdAt: 0, updatedAt: 0 };
      (data.environments[spaceId] ??= []).push(env);
      const sess = session(`se${++n}`, spaceId, { environmentId: env.id, cwd: env.path,
        agentKind: agentKind ?? ancestor?.agentKind ?? "fake",
        title: `Fork: ${ancestor?.title ?? "session"}`, dispatchedBy: { kind: "fork", sessionId: cp.sessionId } });
      data.sessions.push(sess);
      const it = item(`i${n}`, spaceId, { kind: "session", refId: sess.id, title: sess.title });
      (data.items[spaceId] ??= []).push(it);
      return { session: sess, itemId: it.id, environment: env };
    },
    forkSessionNow: async (id) => {
      calls.push(`forkSessionNow:${id}`);
      const source = data.sessions.find((x) => x.id === id)!;
      const env: Environment = { id: `env${++n}`, spaceId: source.spaceId, path: `/tmp/worktrees/${source.spaceId}/fork`, branch: "realm/fork",
        kind: "worktree", portBlockStart: null, createdAt: 0, updatedAt: 0 };
      (data.environments[source.spaceId] ??= []).push(env);
      const sess = session(`se${++n}`, source.spaceId, { environmentId: env.id, cwd: env.path, agentKind: source.agentKind,
        title: `Fork: ${source.title}`, dispatchedBy: { kind: "fork", sessionId: id }, forkedFrom: { sessionId: id, seq: source.lastEventSeq } });
      data.sessions.push(sess);
      const it = item(`i${n}`, source.spaceId, { kind: "session", refId: sess.id, title: sess.title });
      (data.items[source.spaceId] ??= []).push(it);
      return { session: sess, itemId: it.id, environment: env };
    },
    sideChat: async (id) => {
      calls.push(`sideChat:${id}`);
      const source = data.sessions.find((x) => x.id === id)!;
      const sess = session(`se${++n}`, source.spaceId, { environmentId: source.environmentId, cwd: source.cwd, agentKind: source.agentKind,
        permissionMode: "plan", title: `Side chat: ${source.title}`, dispatchedBy: { kind: "side_chat", sessionId: id },
        forkedFrom: { sessionId: id, seq: source.lastEventSeq } });
      data.sessions.push(sess);
      const it = item(`i${n}`, source.spaceId, { kind: "session", refId: sess.id, title: sess.title });
      (data.items[source.spaceId] ??= []).push(it);
      return { session: sess, itemId: it.id };
    },
    listThemes: async () => { calls.push("listThemes"); return { root: "/realm-home/themes", themes: [...data.customThemes] }; },
    pickThemeFile: async () => { calls.push("pickThemeFile"); return data.pickedThemeFile; },
    importTheme: async (path) => {
      calls.push(`importTheme:${path}`);
      const t = { ...data.importedTheme, source: { ...data.importedTheme.source, file: path } };
      data.customThemes = [...data.customThemes.filter((x) => x.id !== t.id), t];
      return t;
    },
    listEditorThemes: async () => { calls.push("listEditorThemes"); return { themes: [...data.editorThemes] }; },
    removeTheme: async (id) => { calls.push(`removeTheme:${id}`); data.customThemes = data.customThemes.filter((t) => t.id !== id); },
    listInstalledFonts: async () => { calls.push("listInstalledFonts"); return { root: "/realm-home/fonts", fonts: [...data.installedFonts] }; },
    fontCatalog: async () => { calls.push("fontCatalog"); return { fonts: [...data.fontCatalog] }; },
    installFont: async (family) => {
      calls.push(`installFont:${family}`);
      const f = { family, weights: [400, 500], bytes: 1024 };
      data.installedFonts = [...data.installedFonts.filter((x) => x.family !== family), f];
      return f;
    },
    removeFont: async (family) => { calls.push(`removeFont:${family}`); data.installedFonts = data.installedFonts.filter((f) => f.family !== family); },
    fontFaces: async (family) => { calls.push(`fontFaces:${family}`); return { faces: [{ weight: 400, base64: "AA==" }] }; },
    listSkills: async (spaceId) => { calls.push(`listSkills:${spaceId}`); return { root: data.skillsRoot, skills: [...(data.skills[spaceId] ?? [])] }; },
    /* Empty by default: a space with no `commands/` directory is the overwhelmingly common case, and
       a fake that invented one would make every unrelated test exercise the merge path. */
    projectGrep: async (cwd, query) => { calls.push(`projectGrep:${cwd}:${query}`); return data.projectGrep; },
    projectFiles: async (cwd, query) => { calls.push(`projectFiles:${cwd}:${query}`); return data.projectFiles; },
    listScripts: async (spaceId) => { calls.push(`listScripts:${spaceId}`); return { scripts: [...(data.scripts[spaceId] ?? [])] }; },
    runScript: async (spaceId, commandId) => { calls.push(`runScript:${spaceId}:${commandId}`); return { terminalId: "t-script", itemId: "i-script", cwd: "/repo" }; },
    saveScript: async (spaceId, script) => {
      calls.push(`saveScript:${spaceId}:${script.id ?? "new"}`);
      savedScripts.push({ spaceId, script });
      const list = (data.scripts[spaceId] ??= []);
      // A real 26-char ULID: IdSchema is what `parseScriptCommandId` checks the id against, so a
      // short placeholder here would be rejected as malformed rather than exercising the real path.
      const row: Script = { ...script, id: script.id ?? `01HQ${"0".repeat(21)}${list.length}` };
      const at = list.findIndex((sc) => sc.id === row.id);
      if (at >= 0) list[at] = row; else list.push(row);
      return row;
    },
    removeScript: async (spaceId, id) => {
      calls.push(`removeScript:${spaceId}:${id}`);
      data.scripts[spaceId] = (data.scripts[spaceId] ?? []).filter((sc) => sc.id !== id);
    },
    reorderScripts: async (spaceId, ids) => {
      calls.push(`reorderScripts:${spaceId}:${ids.join(",")}`);
      const by = new Map((data.scripts[spaceId] ?? []).map((sc) => [sc.id, sc]));
      data.scripts[spaceId] = ids.flatMap((id) => { const sc = by.get(id); return sc ? [sc] : []; });
      return { scripts: [...data.scripts[spaceId]!] };
    },
    getSandbox: async (spaceId) => { calls.push(`getSandbox:${spaceId}`); return { ...data.sandbox }; },
    setSandbox: async (spaceId, prefs) => {
      calls.push(`setSandbox:${spaceId}:${prefs === null ? "inherit" : `${prefs.posture}/${prefs.network ? "net" : "nonet"}`}`);
      data.sandbox = { ...data.sandbox, prefs: prefs ?? data.sandbox.defaults, inherited: prefs === null };
      return { ...data.sandbox };
    },
    listCommands: async (spaceId, cwd) => { calls.push(`listCommands:${spaceId}:${cwd}`); return { root: data.commandsRoot, commands: [...(data.commands[spaceId ?? ""] ?? [])] }; },
    expandCommand: async (spaceId, name, args) => {
      calls.push(`expandCommand:${spaceId}:${name}`);
      const command = (data.commands[spaceId ?? ""] ?? []).find((c) => c.name === name);
      if (!command) throw new Error(`no such command: ${name}`);
      /* The real expander, not a lookalike: placeholder handling is the whole behaviour here, and a
         fake that substituted differently would let a test pass against semantics the server does
         not have. */
      return { command, ...expandCommand(data.commandBodies[command.path] ?? "", args) };
    },
    listSkillSources: async (spaceId) => {
      calls.push(`listSkillSources:${spaceId}`);
      const configured = data.skillSources[spaceId];
      if (configured) return { sources: [...configured] };
      return { sources: [{ kind: "library" as const, key: "library", label: "Realm library", path: data.skillsRoot,
        count: (data.skills[spaceId] ?? []).length, removable: false }] };
    },
    readSkill: async (spaceId, id) => {
      calls.push(`readSkill:${spaceId}:${id}`);
      const skill = (data.skills[spaceId] ?? []).find((s) => s.id === id);
      if (!skill) throw new Error(`skill "${id}" is not in this space's skills`);
      const doc = data.skillDocs[id] ?? {};
      return { skill, body: doc.body ?? "", frontmatter: doc.frontmatter ?? {}, resources: doc.resources ?? [], truncated: false };
    },
    readSkillFile: async (spaceId, id, rel) => {
      calls.push(`readSkillFile:${spaceId}:${id}:${rel}`);
      const text = data.skillFiles[`${id}/${rel}`];
      if (text === undefined) throw new Error(`no file at ${rel} in skill "${id}"`);
      return { text, truncated: false };
    },
    addSkillScanRoot: async (path) => { calls.push(`addSkillScanRoot:${path}`); },
    removeSkillScanRoot: async (path) => { calls.push(`removeSkillScanRoot:${path}`); },
    setSkillEnabled: async (spaceId, id, enabled) => {
      calls.push(`setSkillEnabled:${spaceId}:${id}=${enabled}`);
      // Applied to THIS space's rows and no other's — the per-space disabled set, as the server keys it.
      const rows = data.skills[spaceId] ?? [];
      const i = rows.findIndex((s) => s.id === id);
      if (i >= 0) rows[i] = { ...rows[i]!, enabled };
    },
    promoteSkill: async (spaceId, id) => {
      calls.push(`promoteSkill:${spaceId}:${id}`);
      // Mirrors the server: the defining scope becomes the VANTAGE space's profile — one scope map,
      // so the row flips in every space of that profile that lists it.
      const profileId = findSpace(spaceId).profileId;
      for (const [sid, rows] of Object.entries(data.skills)) {
        if (data.spaces.find((s) => s.id === sid)?.profileId !== profileId) continue;
        const i = rows.findIndex((s) => s.id === id);
        if (i >= 0) rows[i] = { ...rows[i]!, scope: { kind: "profile", profileId } };
      }
    },
    updateBundledSkill: async (id) => {
      calls.push(`updateBundledSkill:${id}`);
      clearSkillOffer(id);
    },
    keepEditedSkill: async (id) => {
      calls.push(`keepEditedSkill:${id}`);
      clearSkillOffer(id);
    },
    demoteSkill: async (spaceId, id) => {
      calls.push(`demoteSkill:${spaceId}:${id}`);
      // Mirrors the server: pinned to this space; profile siblings stop listing it.
      for (const [sid, rows] of Object.entries(data.skills)) {
        const i = rows.findIndex((s) => s.id === id);
        if (i < 0) continue;
        if (sid === spaceId) rows[i] = { ...rows[i]!, scope: { kind: "space", spaceId } };
        else if (rows[i]!.scope.kind === "profile") rows.splice(i, 1);
      }
    },
    testMcpServer: async (id) => {
      calls.push(`testMcpServer:${id}`);
      await wait(`testMcpServer:${id}`);
      return data.mcpTest[id] ?? { reached: false, detail: "no test result configured" };
    },
    cancelMcpTest: async (id) => { calls.push(`cancelMcpTest:${id}`); },
    getMemory: async (spaceId) => { calls.push(`getMemory:${spaceId}`); return memState(spaceId); },
    setMemory: async (spaceId, doc) => {
      calls.push(`setMemory:${spaceId}:${doc.length}`);
      // Mirrors the server: past the cap is refused outright, never truncated.
      if (doc.length > MEMORY_DOC_MAX) throw new Error(`the memory document is capped at ${MEMORY_DOC_MAX} characters`);
      data.memoryDocs[spaceId] = doc;
      return memState(spaceId);
    },
    setAgentsFile: async (spaceId, enabled) => {
      calls.push(`setAgentsFile:${spaceId}=${enabled}`);
      const af = data.agentsFiles[spaceId] ?? agentsFileState();
      // Mirrors the server: turning ON is refused where the folder is not Realm's; turning OFF is safe.
      if (enabled && !af.writable) throw new Error(af.reason ?? "Realm will not write an AGENTS.md here");
      data.agentsFiles[spaceId] = { ...af, enabled, exists: enabled || (af.exists && !af.managedByRealm), managedByRealm: enabled };
      return memState(spaceId);
    },
    getProfileMemory: async (profileId) => {
      calls.push(`getProfileMemory:${profileId}`);
      return { profileId, path: `/realm-home/memory/profile-${profileId}.md`, doc: data.profileMemoryDocs[profileId] ?? "" };
    },
    setProfileMemory: async (profileId, doc) => {
      calls.push(`setProfileMemory:${profileId}:${doc.length}`);
      if (doc.length > MEMORY_DOC_MAX) throw new Error(`the memory document is capped at ${MEMORY_DOC_MAX} characters`);
      data.profileMemoryDocs[profileId] = doc;
      return { profileId, path: `/realm-home/memory/profile-${profileId}.md`, doc };
    },
    setProfileDocEnabled: async (spaceId, enabled) => {
      // The per-space override, exactly as the server keys it — the doc itself is untouched.
      calls.push(`setProfileDocEnabled:${spaceId}=${enabled}`);
      data.profileDocDisabled[spaceId] = !enabled;
      return memState(spaceId);
    },
    getMemoryRepos: async (scope) => {
      if ("profileId" in scope) {
        calls.push(`getMemoryRepos:profile:${scope.profileId}`);
        const r = data.memoryRepos[scope.profileId];
        return r ? [{ ...r, inheritedHere: null }] : [];
      }
      calls.push(`getMemoryRepos:space:${scope.spaceId}`);
      return reposOfSpace(scope.spaceId);
    },
    createMemoryRepo: async (o) => {
      calls.push(`createMemoryRepo:${ownerKey(o)}`);
      // Its first commit is made as it is created: just now, whatever the fixture's date says.
      return repoOf(o) ?? putRepo(fakeMemoryRepo({ scope: o.scope, ownerId: o.id, path: `/realm-home/memory/repos/${o.scope}-${o.id}`, lastCommitAt: Date.now() }));
    },
    attachMemoryRepo: async (o, path) => {
      calls.push(`attachMemoryRepo:${ownerKey(o)}:${path}`);
      if (data.memoryRepoAttachError) throw new Error(data.memoryRepoAttachError);
      return putRepo(fakeMemoryRepo({ scope: o.scope, ownerId: o.id, path }));
    },
    detachMemoryRepo: async (o) => {
      calls.push(`detachMemoryRepo:${ownerKey(o)}`);
      if (o.scope === "profile") delete data.memoryRepos[o.id]; else delete data.spaceOwnMemoryRepos[o.id];
    },
    setMemoryRepoInherited: async (spaceId, enabled) => {
      calls.push(`setMemoryRepoInherited:${spaceId}=${enabled}`);
      data.memoryRepoInheritDisabled[spaceId] = !enabled;
      return reposOfSpace(spaceId);
    },
    memoryRepoLog: async (o, limit) => {
      calls.push(`memoryRepoLog:${ownerKey(o)}`);
      return (data.memoryRepoLogs[ownerKey(o)] ?? []).slice(0, limit);
    },
    setMemoryRepoRemote: async (o, url) => {
      calls.push(`setMemoryRepoRemote:${ownerKey(o)}:${url}`);
      return putRepo({ ...repoOf(o)!, remote: url, pushEnabled: false, sync: "off" });
    },
    checkMemoryRepoRemote: async (o) => {
      calls.push(`checkMemoryRepoRemote:${ownerKey(o)}`);
      return data.memoryRemoteChecks[ownerKey(o)] ?? { remote: repoOf(o)?.remote ?? null, verdict: "unknown", detail: "Realm can only ask GitHub whether a repository is private" };
    },
    setMemoryRepoSync: async (o, enabled, confirmPrivate) => {
      calls.push(`setMemoryRepoSync:${ownerKey(o)}:${enabled}:${confirmPrivate}`);
      return putRepo({ ...repoOf(o)!, pushEnabled: enabled, sync: enabled ? "synced" : "off" });
    },
    syncMemoryRepo: async (o) => {
      calls.push(`syncMemoryRepo:${ownerKey(o)}`);
      return repoOf(o)!;
    },
    importClaudeMemory: async (o, dryRun) => {
      calls.push(`importClaudeMemory:${ownerKey(o)}:${dryRun}`);
      const plan = data.claudeImports[ownerKey(o)] ?? { projects: 0, files: 0, entries: 0, skipped: [], sha: null };
      if (dryRun || plan.entries === 0) return { ...plan, sha: null };
      data.claudeImports[ownerKey(o)] = { projects: 0, files: 0, entries: 0, skipped: [], sha: null };
      return { ...plan, sha: "f00dfeed" };
    },
    claudeBackfill: async (profileId, run) => {
      calls.push(`claudeBackfill:${profileId}:${run}`);
      const b = data.claudeBackfills[profileId];
      if (!b) return { imported: 0, updated: 0, removed: 0, total: 0, unmatched: [], chosen: [], skipped: [], error: null, sha: null, at: null };
      if (run && b.next) b.last = b.next;
      return b.last;
    },
    setClaudeProject: async (profileId, project, into) => {
      calls.push(`setClaudeProject:${profileId}:${project}:${into}`);
      const b = data.claudeBackfills[profileId]!;
      if (b.placed) b.last = b.placed;
      return b.last;
    },
    memoryLibrarySources: async (profileId) => {
      calls.push(`memoryLibrarySources:${profileId}`);
      return data.memoryLibrarySources.map((src) => ({ ...src, count: data.memoryFiles.filter((f) => f.sourceId === src.id).length }));
    },
    memoryLibraryList: async (profileId, o = {}) => {
      calls.push(`memoryLibraryList:${profileId}:${o.sourceId ?? ""}:${o.query ?? ""}`);
      const q = (o.query ?? "").trim().toLowerCase();
      return data.memoryFiles
        .filter((f) => (o.sourceId === undefined || f.sourceId === o.sourceId) && (q === "" || `${f.title}\n${f.description ?? ""}\n${f.body}`.toLowerCase().includes(q)))
        .map((f): MemoryLibraryEntry => {
          const line = q === "" ? null : f.body.split("\n").find((l) => l.toLowerCase().includes(q)) ?? null;
          return { id: f.id, sourceId: f.sourceId, path: f.path, rel: f.rel, title: f.title, description: f.description, type: f.type, folder: f.folder, index: f.index, notLoaded: f.notLoaded, updatedAt: f.updatedAt, size: f.size, match: line };
        });
    },
    memoryLibraryRead: async (id) => {
      calls.push(`memoryLibraryRead:${id}`);
      const f = data.memoryFiles.find((x) => x.id === id);
      if (!f) throw new RpcError("MEMORY_FILE_NOT_FOUND", `${id} is not a memory`);
      return f;
    },
    memoryLibraryWrite: async (id, text, confirmExternal) => {
      calls.push(`memoryLibraryWrite:${id}:${confirmExternal}`);
      const f = data.memoryFiles.find((x) => x.id === id)!;
      if (f.external && !confirmExternal) throw new RpcError("MEMORY_EXTERNAL_UNCONFIRMED", `${f.path} is outside Realm`);
      Object.assign(f, { text, body: text.replace(/^---\n[\s\S]*?\n---\n+/, ""), updatedAt: Date.now() });
      return f;
    },
    memoryLibraryCreate: async (input) => {
      calls.push(`memoryLibraryCreate:${input.sourceId}:${input.spaceId ?? ""}:${input.name}`);
      const rel = `${input.spaceId ? `spaces/${input.spaceId}/` : ""}${input.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.md`;
      const f: MemoryLibraryFile = {
        id: `${input.sourceId}:${rel}`, sourceId: input.sourceId, path: `/realm-home/memory/repos/profile-p1/${rel}`, displayPath: `/realm-home/memory/repos/profile-p1/${rel}`, rel,
        title: input.name, description: input.description, type: input.type, folder: null, index: false, notLoaded: 0, updatedAt: Date.now(), size: input.body.length, match: null, text: input.body, body: input.body, frontmatter: [],
        links: [], readBy: [], external: false, writable: true, deletable: true, note: null,
      };
      data.memoryFiles.push(f);
      return f;
    },
    memoryLibraryDelete: async (id, confirmExternal) => {
      calls.push(`memoryLibraryDelete:${id}:${confirmExternal}`);
      const f = data.memoryFiles.find((x) => x.id === id)!;
      if (f.external && !confirmExternal) throw new RpcError("MEMORY_EXTERNAL_UNCONFIRMED", `${f.path} is outside Realm`);
      data.memoryFiles = data.memoryFiles.filter((x) => x.id !== id);
      return { trashed: f.external };
    },
    memorySources: async (sessionId) => {
      calls.push(`memorySources:${sessionId}`);
      const m = data.memorySources[sessionId];
      if (!m) throw new Error(`no memory sources for ${sessionId}`);
      return m;
    },
    sendFromView: async (id, text, title) => { calls.push(`sendFromView:${id}=${text} (${title})`); },
    sendSpoken: async (id, text) => {
      calls.push(`sendSpoken:${id}=${text}`);
      sent.push({ id, text, attachments: [], spoken: true });
    },
    interruptSession: async (id) => { calls.push(`interrupt:${id}`); },
    stopSubagents: async (id) => { calls.push(`stopSubagents:${id}`); },
    dequeuePrompt: async (id, queuedId) => { calls.push(`dequeue:${id}:${queuedId}`); },
    releaseQueuedPrompt: async (id, queuedId) => { calls.push(`releaseQueued:${id}:${queuedId}`); },
    holdQueuedPrompt: async (id, queuedId, held) => {
      calls.push(`holdQueued:${id}:${queuedId}=${held}`);
      return held && queuedPrompts.some((q) => q.id === queuedId);
    },
    editQueuedPrompt: async (id, queuedId, text) => {
      calls.push(`editQueued:${id}:${queuedId}=${text}`);
      const q = queuedPrompts.find((x) => x.id === queuedId);
      if (q) q.text = text;
      return q !== undefined;
    },
    moveQueuedPrompt: async (id, queuedId, before) => {
      calls.push(`moveQueued:${id}:${queuedId}>${before ?? "end"}`);
      const q = queuedPrompts.find((x) => x.id === queuedId);
      if (!q) return;
      queuedPrompts.splice(queuedPrompts.indexOf(q), 1);
      const at = before === null ? queuedPrompts.length : queuedPrompts.findIndex((x) => x.id === before);
      queuedPrompts.splice(at < 0 ? queuedPrompts.length : at, 0, q);
    },
    sessionQueue: async (id) => ({ queued: queuedPrompts, move: data.queuedMoves[id] ?? null }),
    planLimits: async () => { calls.push("planLimits"); return planLimitRows; },
    recordFeedback: async (id, messageId, rating) => { calls.push(`recordFeedback:${id}:${messageId}=${rating ?? "none"}`); },
    savedTurns: async (id) => { calls.push(`savedTurns:${id}`); return data.savedTurns[id] ?? []; },
    setTurnSaved: async (id, seq, saved) => {
      calls.push(`setTurnSaved:${id}:${seq}=${saved}`);
      const was = data.savedTurns[id] ?? [];
      data.savedTurns[id] = saved ? [...new Set([...was, seq])].sort((a, b) => a - b) : was.filter((x) => x !== seq);
      return data.savedTurns[id]!;
    },
    librarySaved: async (profileId) => {
      calls.push(`librarySaved:${profileId}`);
      const entries = data.savedEntries.filter((e) => data.savedTurns[e.sessionId]?.includes(e.seq));
      return { entries, total: entries.length };
    },
    respondPermission: async (id, requestId, decision, _answers, scope) => { calls.push(`respondPermission:${id}:${requestId}:${decision}${scope ? `:${scope}` : ""}`); },
    setSessionOptions: async (id, o) => {
      calls.push(`setSessionOptions:${id}`);
      const i = data.sessions.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no session ${id}`);
      const s = { ...data.sessions[i]!, ...o }; data.sessions[i] = s; return s;
    },
    failoverGet: async (spaceId) => { calls.push(`failoverGet:${spaceId}`); return data.failover; },
    cloudStatus: async () => { calls.push("cloudStatus"); return data.cloud; },
    cloudChooseGcp: async (billingAccount, project) => {
      calls.push(`cloudChooseGcp:${billingAccount}:${project}`);
      data.cloud = { ...data.cloud, gcp: { ...data.cloud.gcp, billingAccount, project } };
      return data.cloud;
    },
    cloudAddHost: async (provider, spaceId, given, accountId) => {
      calls.push((provider === "gcp" ? `cloudAddHost:${spaceId}` : `cloudAddHost:${provider}:${spaceId}`) + (accountId ? `:${accountId}` : ""));
      const stored = data.cloud.accounts.find((a) => a.id === accountId);
      const n = data.cloud.hosts.length + 1;
      const spec = given ?? DEFAULT_CLOUD_HOST_SPECS[provider as keyof typeof DEFAULT_CLOUD_HOST_SPECS];
      const host: CloudHost = {
        id: `01J0000000000000000000000${n}`, provider, spaceId, name: `realm-host${n}`, region: spec.region, spec,
        providerRef: provider === "gcp" ? `projects/${data.cloud.gcp.project}/zones/us-central1-a/instances/realm-host${n}`
          : provider === "aws" ? `us-east-1/i-0000000000000000${n}` : `realm-host${n}`,
        endpoint: provider !== "blaxel" ? null : { kind: "preview", url: `https://host${n}.preview.example.invalid` }, realmVersion: null,
        lastState: "running", lastStateAt: 1, createdAt: 1, updatedAt: 1,
        account: stored?.name ?? null, accountId: stored?.id ?? null,
      };
      data.cloud = { ...data.cloud, hosts: [...data.cloud.hosts, host] };
      return data.cloud;
    },
    cloudUpdateHost: async (id, spec) => {
      calls.push(`cloudUpdateHost:${id}`);
      data.cloud = { ...data.cloud, hosts: data.cloud.hosts.map((h) => (h.id === id ? { ...h, spec } : h)) };
      return data.cloud;
    },
    cloudHostAnswers: async (id) => { calls.push(`cloudHostAnswers:${id}`); return { answers: true }; },
    cloudPreviews: async (id) => { calls.push(`cloudPreviews:${id}`); return { previews: [] }; },
    cloudAddPreview: async (id, preview) => { calls.push(`cloudAddPreview:${id}:${preview.port}`); return { previews: [] }; },
    cloudRemovePreview: async (id, name) => { calls.push(`cloudRemovePreview:${id}:${name}`); return { previews: [] }; },
    cloudRemoveHost: async (id) => {
      calls.push(`cloudRemoveHost:${id}`);
      data.cloud = { ...data.cloud, hosts: data.cloud.hosts.filter((h) => h.id !== id) };
      return data.cloud;
    },
    cloudDisconnect: async (provider, accountId) => {
      calls.push(`cloudDisconnect:${provider}${accountId ? `:${accountId}` : ""}`);
      if (accountId) {
        data.cloud = { ...data.cloud, accounts: data.cloud.accounts.map((a) => (a.id === accountId ? { ...a, disconnected: true } : a)) };
        return data.cloud;
      }
      const { gcp, aws, blaxel } = data.cloud;
      const account = provider === "gcp" ? gcp.account : provider === "aws" ? aws?.account ?? null : blaxel.workspace;
      data.cloud = {
        ...data.cloud,
        gcp: provider === "gcp" ? { ...gcp, realmKey: false, keyName: null } : gcp,
        aws: provider === "aws" && aws ? { ...aws, realmKey: false, keyName: null } : aws,
        blaxel: provider === "blaxel" ? { ...blaxel, realmKey: false, keyName: null } : blaxel,
        disconnectedAccounts: account === null ? data.cloud.disconnectedAccounts : [...data.cloud.disconnectedAccounts, { provider, account, disconnectedAt: 0 }],
      };
      return data.cloud;
    },
    cloudReconnect: async (provider, account, accountId) => {
      calls.push(`cloudReconnect:${provider}:${account}${accountId ? `:${accountId}` : ""}`);
      if (accountId) {
        data.cloud = { ...data.cloud, accounts: data.cloud.accounts.map((a) => (a.id === accountId ? { ...a, disconnected: false } : a)) };
        return data.cloud;
      }
      data.cloud = { ...data.cloud, disconnectedAccounts: data.cloud.disconnectedAccounts.filter((r) => !(r.provider === provider && r.account === account)) };
      return data.cloud;
    },
    cloudAddAccount: async (input) => {
      calls.push(`cloudAddAccount:${input.provider}:${input.method}`);
      const n = data.cloud.accounts.length + 1;
      const name = input.provider === "blaxel" ? input.keyId ?? `stub-workspace-${n}` : input.provider === "aws" ? "000000000001" : `you${n}@example.com`;
      data.cloud = { ...data.cloud, accounts: [...data.cloud.accounts, { id: `acct-${n}`, provider: input.provider, name, method: input.method, project: input.project ?? null, addedAt: 1, disconnected: false }] };
      return data.cloud;
    },
    cloudRemoveAccount: async (id) => {
      calls.push(`cloudRemoveAccount:${id}`);
      data.cloud = { ...data.cloud, accounts: data.cloud.accounts.filter((a) => a.id !== id) };
      return data.cloud;
    },
    cloudSetDefaultAccount: async (provider, id) => {
      calls.push(`cloudSetDefaultAccount:${provider}:${id}`);
      data.cloud = { ...data.cloud, defaultAccounts: { ...data.cloud.defaultAccounts, [provider]: id } };
      return data.cloud;
    },
    layaStatus: async () => { calls.push("layaStatus"); return data.laya; },
    notebookSetup: async (path) => { calls.push(`notebookSetup:${path}`); return data.notebookSetup; },
    notebookInstallUv: async (path) => {
      calls.push(`notebookInstallUv:${path}`);
      data.notebookSetup = { server: "uv", kernel: "server", canInstallUv: false, installing: false, installError: null };
      return data.notebookSetup;
    },
    notebookKernelStart: async (spaceId, path) => {
      calls.push(`notebookKernelStart:${spaceId}:${path}`);
      return { kernelId: "k1", displayName: "Python 3 (ipykernel)", state: "starting", path };
    },
    notebookKernels: async () => { calls.push("notebookKernels"); return []; },
    notebookRun: async (kernelId, cellId) => { calls.push(`notebookRun:${kernelId}:${cellId}`); },
    notebookInterrupt: async (kernelId) => { calls.push(`notebookInterrupt:${kernelId}`); },
    notebookRestart: async (kernelId) => { calls.push(`notebookRestart:${kernelId}`); },
    layaInstall: async () => {
      calls.push("layaInstall");
      data.laya = { ...data.laya, runtime: { state: "installing", step: "environment", detail: "Creating a Python 3.13.12 environment", fraction: null } };
      return data.laya;
    },
    layaSetMode: async (mode) => {
      calls.push(`layaSetMode:${mode}`);
      // The server's refusal, restated: Shadow needs an install.
      if (mode === "shadow" && !data.laya.installed) throw Object.assign(new Error("Install Laya before switching it on."), { code: "LAYA_NOT_INSTALLED" });
      data.laya = { ...data.laya, mode, runtime: mode === "off" ? { state: "off" } : { state: "starting" } };
      return data.laya;
    },
    layaDeleteLog: async () => { calls.push("layaDeleteLog"); data.laya = { ...data.laya, stepsLogged: 0 }; return data.laya; },
    layaTrain: async () => {
      calls.push("layaTrain");
      // The server's refusals, restated: an install to train in, and one run at a time.
      if (!data.laya.installed) throw Object.assign(new Error("Install Laya before training it."), { code: "LAYA_NOT_INSTALLED" });
      if (data.laya.training?.state === "running") throw Object.assign(new Error("Laya is already training."), { code: "LAYA_TRAINING" });
      data.laya = { ...data.laya, training: { state: "running", step: "preparing", detail: "Writing the training set", fraction: null, startedAt: "2026-09-29T07:12:00.000Z" } };
      return data.laya;
    },
    layaCancelTraining: async () => {
      calls.push("layaCancelTraining");
      data.laya = { ...data.laya, training: { state: "cancelled", at: "2026-09-29T07:13:00.000Z" } };
      return data.laya;
    },
    layaRecord: async (simulatorId, apps) => {
      calls.push(`layaRecord:${simulatorId}:${apps.join(",")}`);
      // The server's refusal, restated: one recording at a time.
      if (data.laya.recording) throw Object.assign(new Error(`Laya is already recording ${data.laya.recording.device}. Stop that first.`), { code: "LAYA_RECORDING" });
      // No app named is the app in front, which the server reads; here it is always Instagram.
      data.laya = { ...data.laya, recording: { id: "rec-1", simulatorId, device: "Test iPhone", apps: apps.length ? apps : ["Instagram"], seen: [], screens: 0, startedAt: "2026-09-29T07:12:00.000Z", endedAt: null, lastError: null } };
      return data.laya;
    },
    layaStopRecording: async () => {
      calls.push("layaStopRecording");
      const r = data.laya.recording ?? null;
      const was = data.laya.recorded ?? { recordings: 0, screens: 0, apps: [] };
      data.laya = { ...data.laya, recording: null, recorded: r ? { recordings: was.recordings + 1, screens: was.screens + r.screens, apps: [...new Set([...was.apps, ...r.seen])] } : was };
      return data.laya;
    },
    layaDeleteRecordings: async () => {
      calls.push("layaDeleteRecordings");
      data.laya = { ...data.laya, recording: null, recorded: { recordings: 0, screens: 0, apps: [] } };
      return data.laya;
    },
    failoverSet: async (spaceId, policy) => {
      calls.push(`failoverSet:${spaceId}`);
      // Mirrors the server: unknown kinds are dropped rather than refused, so a test that asserts on
      // what the store holds is asserting on the same shape the real server would have answered.
      data.failover = { retry: policy.retry, chain: policy.chain.filter((k) => k !== "acp:qwen") };
      return data.failover;
    },
    // No icons in a fake window: there is no macOS behind it, and a stand-in would make the tests
    // assert a picture Realm never draws.
    macAppIcon: async () => null,
    setSessionAgent: async (id, agentKind) => {
      calls.push(`setSessionAgent:${id}=${agentKind}`);
      const i = data.sessions.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no session ${id}`);
      // Mirrors the server: a started session refuses, and a switch clears the old kind's model.
      if (data.sessions[i]!.lastEventSeq > 0) throw new Error("this session has already run; its agent can no longer be changed");
      const s = { ...data.sessions[i]!, agentKind, model: null }; data.sessions[i] = s; return s;
    },
    switchSessionAgent: async (id, agentKind, model) => {
      calls.push(`switchSessionAgent:${id}=${agentKind}:${model}`);
      const i = data.sessions.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no session ${id}`);
      const s = { ...data.sessions[i]!, agentKind, model, providerSessionId: null }; data.sessions[i] = s; return s;
    },
    setSessionEnvironment: async (id, environmentId) => {
      calls.push(`setSessionEnvironment:${id}=${environmentId}`);
      const i = data.sessions.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no session ${id}`);
      // Mirrors the server: the same one-persisted-event lock as setAgent, and cwd follows the row.
      if (data.sessions[i]!.lastEventSeq > 0) throw new Error("this session has already run; it can no longer move to another checkout");
      const env = Object.values(data.environments).flat().find((e) => e.id === environmentId);
      if (!env) throw new Error(`no environment ${environmentId}`);
      if (env.spaceId !== data.sessions[i]!.spaceId) throw new Error("that environment belongs to another space");
      const s = { ...data.sessions[i]!, environmentId, cwd: env.path }; data.sessions[i] = s; return s;
    },
    setSessionHost: async (id, host, project) => {
      calls.push(`setSessionHost:${id}=${host}:${project?.id ?? ""}`);
      const i = data.sessions.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no session ${id}`);
      if (data.sessions[i]!.lastEventSeq > 0) throw new Error("this session has already run; it can no longer move to another computer");
      const s = { ...data.sessions[i]!, host, hostProject: host === "local" ? null : project }; data.sessions[i] = s; return s;
    },
    sessionMoveOptions: async (id) => {
      calls.push(`sessionMoveOptions:${id}`);
      const cur = data.sessions.find((x) => x.id === id); if (!cur) throw new Error(`no session ${id}`);
      const envs = data.environments[cur.spaceId] ?? [];
      return {
        from: { machine: null, environmentId: cur.environmentId, cwd: cur.cwd, branch: "main" },
        busy: false, blocked: null, pending: false, conversation: "native", changedFiles: 0, leftBehind: [],
        environments: envs.filter((e) => e.id !== cur.environmentId).map((e) => ({ environmentId: e.id, path: e.path, branch: e.branch, kind: e.kind })),
        worktree: { available: true, reason: null },
        ...data.moveOptions[id],
      };
    },
    moveSession: async (id, to, keepSourceChanges, when) => {
      calls.push(`moveSession:${id}=${JSON.stringify({ to, keepSourceChanges, when })}`);
      const cur = data.sessions.find((x) => x.id === id); if (!cur) throw new Error(`no session ${id}`);
      return cur;
    },
    cancelSessionMove: async (id) => {
      calls.push(`cancelSessionMove:${id}`);
      return { cancelled: true };
    },
    moveSessionToSpace: async (id, spaceId) => {
      calls.push(`moveSessionToSpace:${id}=${spaceId}`);
      const i = data.sessions.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no session ${id}`);
      findSpace(spaceId);
      // Mirrors the server on the one axis the renderer branches on: a session that has RUN carries its
      // checkout across, so its terminal survives and `terminalItemId` stays put; an unstarted one is
      // rewired to the destination and the server tears the terminal trio down (null column).
      const cur = data.sessions[i]!;
      const s = { ...cur, spaceId, projectId: null, terminalItemId: cur.lastEventSeq > 0 ? cur.terminalItemId : null };
      data.sessions[i] = s;
      // …and its item moves with it, keeping its id (ItemsStore.moveToSpace).
      for (const [sid, list] of Object.entries(data.items)) {
        const at = list.findIndex((it) => it.kind === "session" && it.refId === id);
        if (at < 0 || sid === spaceId) continue;
        const [moved] = list.splice(at, 1);
        (data.items[spaceId] ??= []).push({ ...moved!, spaceId });
      }
      return s;
    },
    /** Mirrors the server: the move, then the item an unlisted session never had. */
    keepSession: async (id, spaceId) => {
      calls.push(`keepSession:${id}=${spaceId}`);
      const kept = await api.moveSessionToSpace(id, spaceId);
      const listed = Object.values(data.items).flat().find((it) => it.kind === "session" && it.refId === id);
      if (listed) return { session: kept, itemId: listed.id };
      const it = item(`i${++n}`, spaceId, { kind: "session", title: kept.title, refId: id });
      (data.items[spaceId] ??= []).push(it);
      return { session: kept, itemId: it.id };
    },
    sessionEvents: async (id, afterSeq, limit) => { calls.push(`sessionEvents:${id}:${afterSeq}`); await wait(`sessionEvents:${id}`); return (data.sessionEvents[id] ?? []).filter((e) => e.seq > afterSeq).slice(0, limit); },
    // Read as of the moment it answers, as the server's is: the log's last seq, and the reply so far.
    // No timer unless a test asks for one: suites that wait one tick for a transcript to load would
    // otherwise need a second.
    sessionStreaming: async (id) => {
      if (api.delays[`sessionStreaming:${id}`]) await wait(`sessionStreaming:${id}`);
      return { seq: (data.sessionEvents[id] ?? []).at(-1)?.seq ?? 0, message: data.streaming[id] ?? null };
    },
    sessionEventsBefore: async (id, beforeSeq, limit, types) => {
      calls.push(`sessionEventsBefore:${id}:${beforeSeq === Number.MAX_SAFE_INTEGER ? "end" : beforeSeq}${types ? `:${types.join(",")}` : ""}`);
      await wait(`sessionEvents:${id}`);
      const kept = (data.sessionEvents[id] ?? []).filter((e) => e.seq < beforeSeq && (!types || types.includes(e.event.type)));
      return kept.slice(Math.max(0, kept.length - limit));
    },
    sessionTail: async (id, limit, carriedTypes, carriedLimit) => {
      calls.push(`sessionTail:${id}`);
      await wait(`sessionEvents:${id}`);
      const log = data.sessionEvents[id] ?? [];
      const carried = log.filter((e) => carriedTypes.includes(e.event.type));
      return { events: log.slice(Math.max(0, log.length - limit)), carried: carried.slice(Math.max(0, carried.length - carriedLimit)) };
    },
    // Mirrors the server: the session's own launches before the seq, and every outcome naming one.
    sessionHarnessAgents: async (id, beforeSeq) => {
      calls.push(`sessionHarnessAgents:${id}:${beforeSeq}`);
      await wait(`sessionHarnessAgents:${id}`);
      const log = data.sessionEvents[id] ?? [];
      const launched = new Set(log.flatMap(({ seq, event: e }) => e.type === "tool_call" && seq < beforeSeq && !e.payload.parentToolUseId
        && (HARNESS_AGENT_TOOLS as readonly string[]).includes(e.payload.name) ? [e.payload.toolUseId] : []));
      return log.filter(({ seq, event: e }) => e.type === "tool_call" ? seq < beforeSeq && launched.has(e.payload.toolUseId)
        : (e.type === "tool_result" || e.type === "background_task") && launched.has(e.payload.toolUseId));
    },
    // Mirrors the server: get-or-create, so a second call for the same session returns the same trio —
    // and the hidden item never joins `data.items` (it is not a sidebar item).
    openSessionTerminal: async (id) => {
      calls.push(`openSessionTerminal:${id}`);
      await wait(`openSessionTerminal:${id}`);
      const known = data.sessionTerminals[id];
      if (known) return known;
      const made = { terminalId: `term-${id}`, itemId: `titem-${id}` };
      data.sessionTerminals[id] = made;
      const i = data.sessions.findIndex((s) => s.id === id);
      if (i >= 0) data.sessions[i] = { ...data.sessions[i]!, terminalItemId: made.itemId };
      return made;
    },
    openSessionTui: async (id) => { calls.push(`openSessionTui:${id}`); return { terminalId: `tui-${id}` }; },
    closeSessionTui: async (id) => { calls.push(`closeSessionTui:${id}`); },
    prefillTerminal: async (terminalId, command) => { calls.push(`prefillTerminal:${terminalId}=${command}`); },
    tccProbe: async () => { calls.push("tccProbe"); return [...data.tccRows]; },
    // The fake store mirrors main's asymmetry exactly: `credentials` holds no value field, and
    // `credentialAdd` DISCARDS the value it is handed rather than stashing it somewhere a test could
    // read it back. A fake that kept the password would be a fake that could pass a test main fails.
    credentialList: async (profileId) => {
      calls.push("credentialList");
      return data.credentials.filter((c) => (c.profileId ?? "p1") === profileId).map(({ profileId: _p, ...c }) => c);
    },
    credentialStatus: async () => { calls.push("credentialStatus"); return { ...data.credentialStatus }; },
    credentialAdd: async (profileId, input) => {
      calls.push(`credentialAdd:${input.origin}`);
      const row = { id: `cred-${data.credentials.length + 1}`, origin: input.origin, username: input.username, label: input.label, createdAt: 0, generated: false };
      data.credentials.push({ ...row, profileId });
      return row;
    },
    credentialRemove: async (profileId, id) => {
      calls.push(`credentialRemove:${id}`);
      const before = data.credentials.length;
      data.credentials = data.credentials.filter((c) => !(c.id === id && (c.profileId ?? "p1") === profileId));
      return data.credentials.length !== before;
    },
    credentialShare: async (profileId, id, toProfileId) => {
      calls.push(`credentialShare:${profileId}:${id}:${toProfileId}`);
      const row = data.credentials.find((c) => c.id === id && (c.profileId ?? "p1") === profileId);
      const target = data.profiles.find((p) => p.id === toProfileId);
      if (!row || !target) return { ok: false, error: "That sign-in is no longer saved here." };
      data.credentials.push({ ...row, id: `${row.id}-shared-${toProfileId}`, profileId: toProfileId });
      return { ok: true, profileName: target.name };
    },
    credentialSetPresenceTtl: async (ms) => { calls.push(`credentialSetPresenceTtl:${ms}`); data.credentialStatus.presenceTtlMs = ms; return ms; },
    credentialUnlockPolicy: async (profileId) => ({ policy: data.unlockPolicies[profileId] ?? { kind: "touch-id" }, sessionUntil: null }),
    credentialSetUnlockPolicy: async (profileId, policy) => {
      calls.push(`credentialSetUnlockPolicy:${profileId}:${policy.kind}`);
      const current = data.unlockPolicies[profileId] ?? { kind: "touch-id" };
      if (data.refuseUnlock && unlockPolicyRank(policy) > unlockPolicyRank(current)) {
        return { ok: false, error: "macOS did not confirm it was you, so nothing changed." };
      }
      data.unlockPolicies[profileId] = policy;
      return { ok: true, status: { policy, sessionUntil: null } };
    },
    passkeyList: async (profileId) => {
      calls.push("passkeyList");
      return data.passkeys.filter((p) => (p.profileId ?? "p1") === profileId).map(({ profileId: _p, ...p }) => p);
    },
    passkeyRemove: async (profileId, id) => {
      calls.push(`passkeyRemove:${id}`);
      const before = data.passkeys.length;
      data.passkeys = data.passkeys.filter((p) => !(p.id === id && (p.profileId ?? "p1") === profileId));
      return data.passkeys.length !== before;
    },
    passkeyShare: async (profileId, id, toProfileId) => {
      calls.push(`passkeyShare:${profileId}:${id}:${toProfileId}`);
      const row = data.passkeys.find((p) => p.id === id && (p.profileId ?? "p1") === profileId);
      const target = data.profiles.find((p) => p.id === toProfileId);
      if (!row || !target) return { ok: false, error: "That passkey is no longer saved here." };
      data.passkeys.push({ ...row, id: `${row.id}-shared-${toProfileId}`, profileId: toProfileId });
      return { ok: true, profileName: target.name };
    },
    openTccPane: async (pane) => { calls.push(`openTccPane:${pane}`); },
    macAccessStatus: async () => { calls.push("macAccessStatus"); return structuredClone(data.macAccess); },
    /** Models the real thing: the prompt goes up, the user answers, and the WHOLE audit is re-read —
     *  so what the store receives is the row's post-answer shape, never a client-side guess. */
    macAccessGrant: async (id) => {
      calls.push(`macAccessGrant:${id}`);
      await wait(`macAccessGrant:${id}`);
      const answer = data.macGrantAnswers[id] ?? "granted";
      const rows = data.macAccess.rows.map((r) => (r.id === id ? macRow(r.id, r.label, r.group, answer) : r));
      data.macAccess = { ...data.macAccess, rows };
      return structuredClone(data.macAccess);
    },
    macAccessOpenSettings: async (id) => { calls.push(`macAccessOpenSettings:${id}`); },
    computerAccessStatus: async () => { calls.push("computerAccessStatus"); return structuredClone(data.computerAccess); },
    /** Models the real thing: asking cannot itself grant — macOS only deep-links to System Settings —
     *  so the row comes back UNCHANGED unless the fixture says the user went and flipped the switch. */
    computerAccessRequest: async (id) => {
      calls.push(`computerAccessRequest:${id}`);
      await wait(`computerAccessRequest:${id}`);
      if (data.computerGrantAnswers[id] === "granted") {
        const rows = data.computerAccess.rows.map((r) => (r.id === id ? { ...r, state: "granted" as const, stale: false, canPrompt: false, needsSettings: false, askExplanation: null, canRepair: false, repairExplanation: null } : r));
        data.computerAccess = { ...data.computerAccess, rows };
      }
      return structuredClone(data.computerAccess);
    },
    /** Like the request: a reset cannot grant either, so the row comes back as it was (no longer stale)
     *  unless the fixture says the user switched it on again. */
    computerAccessRepair: async (id) => {
      calls.push(`computerAccessRepair:${id}`);
      await wait(`computerAccessRepair:${id}`);
      const granted = data.computerGrantAnswers[id] === "granted";
      const rows = data.computerAccess.rows.map((r) => (r.id !== id ? r : granted
        ? { ...r, state: "granted" as const, stale: false, canPrompt: false, needsSettings: false, askExplanation: null, canRepair: false, repairExplanation: null }
        : { ...r, stale: false }));
      data.computerAccess = { ...data.computerAccess, rows };
      return structuredClone(data.computerAccess);
    },
    macAccessRevealApp: async () => { calls.push("macAccessRevealApp"); },
    updateStatus: async () => { calls.push("updateStatus"); return { ...data.updateStatus }; },
    // Mirrors main's gate: a disabled updater answers its state unchanged — the fake never checks.
    checkUpdates: async () => {
      calls.push("checkUpdates");
      await wait("checkUpdates");
      return { ...data.updateStatus };
    },
    // Main's own rule (updater.ts): only an `available` update starts downloading.
    downloadUpdate: async () => {
      calls.push("downloadUpdate");
      const st = data.updateStatus.state;
      if (st.kind === "available") data.updateStatus = { ...data.updateStatus, state: { kind: "downloading", version: st.version, percent: null } };
      return { ...data.updateStatus };
    },
    installUpdate: async () => { calls.push("installUpdate"); },
    setAutoInstallUpdates: async (on) => { calls.push(`setAutoInstallUpdates:${on}`); },
    onUpdateStatus: (cb) => { updateWatchers.add(cb); return () => { updateWatchers.delete(cb); }; },
    // Mirrors main's gate exactly (notify.ts): a focused window suppresses the toast, and the call is
    // logged either way — so a test can tell "the renderer never asked" from "main said no".
    showDesktopNotification: async (input) => {
      calls.push(`showDesktopNotification:${input.id}`);
      if (data.windowFocused) return false;
      data.shownNotifications.push(input);
      return true;
    },
    // The request IS the observable, so the suite can assert cue and volume with no Web Audio in it.
    playCue: (cue, volume) => { calls.push(`playCue:${cue}@${volume}`); },
    resyncTerminals: () => { calls.push("resyncTerminals"); },
    setBadgeCount: async (count) => { calls.push(`setBadgeCount:${count}`); data.badgeCount = count; },
    setReducedMotion: async (pref) => { calls.push(`setReducedMotion:${pref}`); },
    setPreventSleep: async (on) => { calls.push(`setPreventSleep:${on}`); },
    setOpensMeetings: async (on) => { calls.push(`setOpensMeetings:${on}`); opensMeetings = on; },
    setStartsAssistant: async (on) => { calls.push(`setStartsAssistant:${on}`); },
    // Main's rule: with the switch off no helper runs, so there is nobody to say.
    calendarAccess: async () => { calls.push("calendarAccess"); return opensMeetings ? data.calendarAccess : null; },
    onCalendarAccess: (cb) => { calendarWatchers.add(cb); return () => { calendarWatchers.delete(cb); }; },
    askForCalendar: async () => { calls.push("askForCalendar"); },
    openCalendarSettings: async () => { calls.push("openCalendarSettings"); },
    setLinksOpenIn: (pref) => { calls.push(`setLinksOpenIn:${pref}`); },
    listEditors: async () => { calls.push("listEditors"); return [...data.editors]; },
    installedApps: async () => { calls.push("installedApps"); return [...data.installedApps]; },
    appIcons: async (paths) => {
      calls.push(`appIcons:${paths.join(",")}`);
      // Main answers only for bundles its own scan found, which is what the fake's list stands for.
      return Object.fromEntries(paths.filter((p) => data.installedApps.some((a) => a.path === p)).map((p) => [p, data.appIcons[p] ?? null]));
    },
    openInEditor: async (id, path, base) => { calls.push(`openInEditor:${id}:${path}${base ? `@${base}` : ""}`); return data.editors.some((e) => e.id === id); },
    probeAgents: async (force) => {
      calls.push(`probeAgents:${force}`);
      await wait("probeAgents");
      return data.agentProbe;
    },
    probeAgent: async (kind) => {
      calls.push(`probeAgent:${kind}`);
      await wait("probeAgent");
      return data.agentProbe.find((r) => r.kind === kind) ?? null;
    },
    cliStatus: async (force) => {
      calls.push(`cliStatus:${force}`);
      await wait("cliStatus");
      return data.cliStatus;
    },
    // No child process anywhere near a test: the fake answers the job the real route would have
    // started, and the test drives its output through applyCliOutput/applyCliDone by hand.
    runCli: async (kind, action) => {
      calls.push(`runCli:${kind}:${action}`);
      const row = data.cliStatus.find((r) => r.kind === kind);
      if (!row || row.action !== action) throw new Error(`Realm is not offering to ${action} ${kind} right now`);
      return { id: `job-${kind}`, kind, action, command: row.command ?? "" };
    },
    startSignIn: async (spaceId, kind, sessionId) => {
      calls.push(`startSignIn:${spaceId}:${kind}${sessionId ? `:${sessionId}` : ""}`);
      return { terminalId: `term-${kind}`, command: `${kind} auth login` };
    },
    // The space-less sign-in answers with the page already up, as a real CLI does within a second; a
    // test moves it on by applying events itself.
    agentSignInStart: async (kind) => {
      calls.push(`agentSignInStart:${kind}`);
      return { id: `si-${kind}`, kind, state: "browser", url: `https://example.com/oauth/authorize?client=${kind}`, detail: null };
    },
    agentSignInCode: async (id, code) => { calls.push(`agentSignInCode:${id}:${code.length}`); },
    agentSignInCancel: async (id) => { calls.push(`agentSignInCancel:${id}`); },
    listAccounts: async (refresh) => { calls.push(`listAccounts:${refresh}`); return data.accounts; },
    addAccount: async (kind, label) => {
      calls.push(`addAccount:${kind}`);
      const n = data.accounts.filter((a) => a.kind === kind).length + 1;
      const account: Account = { id: `acct-${kind}-${n}`, kind, label: label ?? `Account ${n}`, configDir: `/realm/accounts/${kind}/${n}`, signedIn: null, email: null, plan: null, createdAt: n };
      data.accounts = [...data.accounts, account];
      return { account, signIn: { id: `si-${account.id}`, kind, accountId: account.id, state: "browser", url: `https://example.com/oauth/authorize?client=${kind}`, detail: null } };
    },
    accountSignIn: async (id) => {
      calls.push(`accountSignIn:${id}`);
      const a = data.accounts.find((x) => x.id === id)!;
      return { id: `si-${id}`, kind: a.kind, accountId: id, state: "browser", url: null, detail: null };
    },
    renameAccount: async (id, label) => {
      calls.push(`renameAccount:${id}:${label}`);
      data.accounts = data.accounts.map((a) => (a.id === id ? { ...a, label } : a));
      return data.accounts.find((a) => a.id === id)!;
    },
    removeAccount: async (id) => { calls.push(`removeAccount:${id}`); data.accounts = data.accounts.filter((a) => a.id !== id); },
    setSessionAccount: async (id, accountId) => {
      calls.push(`setSessionAccount:${id}=${accountId}`);
      const i = data.sessions.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no session ${id}`);
      const s = { ...data.sessions[i]!, accountId }; data.sessions[i] = s; return s;
    },
    modelCatalog: async (force) => {
      calls.push(`modelCatalog:${force}`);
      await wait("modelCatalog");
      return data.modelCatalog;
    },
    usageActiveDays: async (p) => { calls.push(`usageActiveDays:${p.from}:${p.to}`); return data.usageActiveDays; },
    usageRecords: async () => { calls.push("usageRecords"); return data.usageRecords; },
    getAvatar: async () => { calls.push("getAvatar"); return data.avatarPath; },
    // A fresh name under the home on every pick, as the server's copy has: the path handed in is
    // never what comes back.
    setAvatar: async (path) => { calls.push(`setAvatar:${path}`); data.avatarPath = `/realm-home/avatar/${++n}.png`; return data.avatarPath; },
    clearAvatar: async () => { calls.push("clearAvatar"); data.avatarPath = null; },
    // Copies, as the wire hands over: a store that kept the fake's own objects would see a mutation
    // here as no change at all.
    listSchedules: async (spaceId) => { calls.push(`listSchedules:${spaceId}`); return data.schedules.filter((r) => r.spaceId === spaceId); },
    createSchedule: async (input) => {
      calls.push(`createSchedule:${input.spaceId}`);
      const made: Schedule = {
        id: `sch${data.schedules.length + 1}`, spaceId: input.spaceId, title: input.title, goal: input.goal,
        cron: input.cron, enabled: input.enabled ?? true, constraints: input.constraints ?? null,
        nextRunAt: nextFireOf(input.cron, Date.now()), lastRunAt: null, lastRunId: null, lastSkippedAt: null,
        newSessionPerRun: input.newSessionPerRun ?? true, archiveSucceeded: input.archiveSucceeded ?? false, roleId: null,
        permissionMode: input.permissionMode ?? "bypassPermissions", createdBySession: null, createdAt: Date.now(), updatedAt: Date.now(),
      };
      data.schedules = [made, ...data.schedules];
      return made;
    },
    updateSchedule: async (input) => {
      calls.push(`updateSchedule:${input.id}`);
      const before = data.schedules.find((r) => r.id === input.id)!;
      const next: Schedule = { ...before, ...input, constraints: input.constraints ?? before.constraints };
      data.schedules = data.schedules.map((r) => (r.id === input.id ? next : r));
      return next;
    },
    deleteSchedule: async (id) => {
      calls.push(`deleteSchedule:${id}`);
      const before = data.schedules.length;
      data.schedules = data.schedules.filter((r) => r.id !== id);
      return { deleted: data.schedules.length < before };
    },
    runScheduleNow: async (id) => {
      calls.push(`runScheduleNow:${id}`);
      // A firing is a run under the task, as the server's is: queued, in the schedule's space.
      const fired = data.schedules.find((r) => r.id === id)!;
      const run = runRow(`run${++n}`, fired.spaceId, { scheduleId: id, title: fired.title, goal: fired.goal, createdAt: Date.now() });
      (data.runs[fired.spaceId] ??= []).unshift(run);
      const next = data.schedules.map((r) => (r.id === id ? { ...r, lastRunAt: Date.now(), lastRunId: run.id, lastSkippedAt: null } : r));
      data.schedules = next;
      return next.find((r) => r.id === id)!;
    },
    resourcesSnapshot: async (fresh) => { calls.push(`resourcesSnapshot:${fresh}`); return data.resourceReport; },
    resourcesPolicies: async () => { calls.push("resourcesPolicies"); return data.resourcePolicies; },
    resourcesSetPolicy: async (key, value) => {
      calls.push(`resourcesSetPolicy:${key}:${value}`);
      const field: Record<string, keyof ResourcePolicies> = {
        "sessions.engineIdleMinutes": "engineIdleMinutes", "mcp.idleStopMinutes": "mcpIdleMinutes", "laya.idleStopMinutes": "layaIdleMinutes",
        "simulators.idleShutdownMinutes": "simulatorIdleMinutes", "browser.discardHiddenMinutes": "browserHiddenMinutes", "browser.keepHidden": "browserKeepHidden", "resources.adaptive": "adaptive",
        "windows.idleUnloadMinutes": "windowIdleMinutes", "windows.unloadIdle": "unloadIdleWindows", "agents.atOnce": "agentsAtOnce",
      };
      data.resourcePolicies = { ...data.resourcePolicies, [field[key]!]: value };
      return data.resourcePolicies;
    },
    resourcesFree: async (action) => { calls.push(`resourcesFree:${action}`); return { freed: data.resourceReport.freeable?.[action].count ?? 0 }; },
    storageReport: async (fresh) => { calls.push(`storageReport:${fresh}`); return data.storageReport; },
    storageClean: async (kind, ids) => { calls.push(`storageClean:${kind}:${ids.join(",")}`); return { cleaned: ids, refused: [] }; },
    usageSummary: async (p) => {
      calls.push(`usageSummary:${p.bucket}:${p.spaceId ?? "*"}`);
      await wait("usageSummary");
      return data.usageSummary;
    },
    setUsageBudget: async (budget) => {
      calls.push(`setUsageBudget:${budget.monthlyUsd ?? "off"}`);
      // Mirrors the server: the STORED budget comes back, and the fake's summary keeps it so a panel
      // that re-reads after saving sees what it saved rather than the old row.
      data.usageSummary = { ...data.usageSummary, budget: { ...data.usageSummary.budget, budget } };
      return budget;
    },
    importScan: async () => { calls.push("importScan"); await wait("importScan"); return data.importScan; },
    importApply: async (selection) => {
      calls.push(`importApply:${(selection.sessions ?? []).length}|${(selection.memories ?? []).length}|${(selection.skills ?? []).length}`);
      importApplied.push(selection);
      await wait("importApply");
      return data.importResult;
    },
    importRefileScan: async (spaceId) => { calls.push(`importRefileScan:${spaceId}`); return { sessions: [] }; },
    importRefileApply: async (selection) => { calls.push(`importRefileApply:${selection.sessions.length}`); return { sessions: [], spacesCreated: [] }; },
    gitInfo: async (cwd) => { calls.push(`gitInfo:${cwd}`); await wait(`gitInfo:${cwd}`); return data.gitInfo[cwd] ?? null; },
    diff: async (cwd) => { calls.push(`diff:${cwd}`); await wait(`diff:${cwd}`); return data.diffs[cwd] ?? null; },
    fileDiff: async (cwd, path, staged) => {
      calls.push(`fileDiff:${cwd}|${path}|${staged}`);
      await wait(`fileDiff:${path}`);
      return data.patches[`${cwd}|${path}|${staged}`]
        ?? { path, oldPath: null, staged, binary: false, hunks: [], truncated: false, truncatedReason: null, additions: 0, deletions: 0 };
    },
    headImage: async (cwd, path) => { calls.push(`headImage:${cwd}|${path}`); return data.headImages[`${cwd}|${path}`] ?? null; },
    stagePaths: async (cwd, paths) => { calls.push(`stage:${cwd}|${paths.join(",")}`); },
    unstagePaths: async (cwd, paths) => { calls.push(`unstage:${cwd}|${paths.join(",")}`); },
    ship: async (input) => {
      calls.push(`ship:${input.cwd}|commit=${input.commit}|msg=${input.message}|push=${input.push}|upstream=${input.setUpstream}|pr=${input.openPr}|env=${input.environmentId}`);
      await wait("ship");
      return data.shipResult;
    },
    createItem: async (spaceId, kind, title, refId) => {
      calls.push(`createItem:${spaceId}|${kind}|${refId}`);
      const it = item(`i${++n}`, spaceId, { kind, title, refId });
      (data.items[spaceId] ??= []).push(it);
      return it;
    },
    worktreeStatus: async (id) => {
      calls.push(`worktreeStatus:${id}`);
      const st = data.worktreeStatus[id];
      if (!st) throw new Error(`no worktree status for ${id}`);
      return st;
    },
    removeWorktree: async (id, ack, deleteBranch = true) => {
      calls.push(`removeWorktree:${id}|${ack.dirtyFiles},${ack.unpushedCommits}${deleteBranch ? "" : "|keep-branch"}`);
      const st = data.worktreeStatus[id];
      // Mirrors the server: an acknowledgement that does not match what git says RIGHT NOW is refused.
      if (st && (st.dirtyFiles !== ack.dirtyFiles || (deleteBranch && st.unpushedCommits !== ack.unpushedCommits))) throw new Error("WORKTREE_UNSAFE");
      // …and so is a checkout a session still names.
      if (data.sessions.some((x) => x.environmentId === id)) throw new Error("ENVIRONMENT_IN_USE");
      delete data.worktreeStatus[id];
      for (const list of Object.values(data.environments)) {
        const i = list.findIndex((e) => e.id === id);
        if (i >= 0) list.splice(i, 1);
      }
    },
    listShips: async (spaceId, cursor = null, limit) => {
      calls.push(`listShips:${spaceId}`);
      const cap = Math.max(1, Math.min(limit ?? 100, 200));
      let rows = [...(data.ships[spaceId] ?? [])].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
      if (cursor) {
        const i = cursor.indexOf(":"); const at = Number(cursor.slice(0, i)); const id = cursor.slice(i + 1);
        rows = rows.filter((x) => x.createdAt < at || (x.createdAt === at && x.id < id));
      }
      const page = rows.slice(0, cap);
      return { ships: page, nextCursor: page.length === cap && page.length > 0 ? `${page.at(-1)!.createdAt}:${page.at(-1)!.id}` : null };
    },
    listRuns: async (spaceId, states, cursor = null, limit) => {
      calls.push(`listRuns:${spaceId}`);
      const cap = limit ?? 100;
      let rows = [...(data.runs[spaceId] ?? [])]
        .filter((r) => !states || states.length === 0 || states.includes(r.state))
        .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
      if (cursor) {
        const [ts, id] = [Number(cursor.slice(0, cursor.indexOf(":"))), cursor.slice(cursor.indexOf(":") + 1)];
        rows = rows.filter((r) => r.createdAt < ts || (r.createdAt === ts && r.id < id));
      }
      const page = rows.slice(0, cap);
      return { runs: page, nextCursor: page.length === cap && page.length > 0 ? `${page.at(-1)!.createdAt}:${page.at(-1)!.id}` : null };
    },
    listScheduleRuns: async (spaceId, scheduleId, cursor, limit) => {
      calls.push(`listScheduleRuns:${scheduleId}`);
      let rows = [...(data.runs[spaceId] ?? [])].filter((r) => r.scheduleId === scheduleId)
        .sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
      if (cursor) {
        const [ts, id] = [Number(cursor.slice(0, cursor.indexOf(":"))), cursor.slice(cursor.indexOf(":") + 1)];
        rows = rows.filter((r) => r.createdAt < ts || (r.createdAt === ts && r.id < id));
      }
      const page = rows.slice(0, limit);
      return { runs: page, nextCursor: page.length === limit && page.length > 0 ? `${page.at(-1)!.createdAt}:${page.at(-1)!.id}` : null };
    },
    createRun: async ({ spaceId, goal, title }) => {
      calls.push(`createRun:${spaceId}|${goal}`);
      const r = runRow(`run${++n}`, spaceId, { goal, title: title ?? goal.slice(0, 40), createdAt: Date.now() });
      (data.runs[spaceId] ??= []).unshift(r);
      return { run: r, created: true };
    },
    getRun: async (id) => {
      calls.push(`getRun:${id}`);
      const found = Object.values(data.runs).flat().find((r) => r.id === id);
      return found ? { run: found, attempts: [...(data.runAttempts[id] ?? [])] } : null;
    },
    cancelRun: async (id) => { calls.push(`cancelRun:${id}`); return mutateRun(id, { state: "cancelled", error: "cancelled", settledAt: 1 }); },
    retryRun: async (id) => {
      calls.push(`retryRun:${id}`);
      const before = findRun(id);
      return mutateRun(id, { state: "queued", error: null, settledAt: null, maxAttempts: Math.max(before.maxAttempts, before.attempt + 1) });
    },
    approveRun: async (id, approved, note) => {
      calls.push(`approveRun:${id}|${approved}|${note ?? ""}`);
      return approved
        ? mutateRun(id, { state: "queued", error: null, settledAt: null })
        : mutateRun(id, { state: "cancelled", error: note ? `declined: ${note}` : "declined by the user", settledAt: 1 });
    },
    listCheckpoints: async (environmentId, sessionId) => {
      calls.push(`listCheckpoints:${environmentId}|${sessionId ?? "*"}`);
      const all = data.checkpoints[environmentId] ?? [];
      // A COPY, like every real response: returning the stored array would hand the store the same
      // reference it already holds, and a selector comparing by identity would never re-render.
      return sessionId ? all.filter((c) => c.sessionId === sessionId) : [...all];
    },
    captureCheckpoint: async (environmentId, sessionId) => {
      calls.push(`captureCheckpoint:${environmentId}|${sessionId ?? "*"}`);
      const cp = checkpoint(`cp${++n}`, environmentId, { kind: "manual", sessionId, label: "Manual checkpoint", createdAt: Date.now() });
      (data.checkpoints[environmentId] ??= []).unshift(cp);
      return cp;
    },
    previewCheckpoint: async (id) => {
      calls.push(`previewCheckpoint:${id}`);
      const p = data.checkpointPreview[id];
      if (!p) throw new Error(`no preview for ${id}`);
      return p;
    },
    restoreCheckpoint: async (id, ack) => {
      calls.push(`restoreCheckpoint:${id}|${ack.filesChanged},${ack.commitsRolledBack}`);
      const p = data.checkpointPreview[id];
      if (!p) throw new Error(`no preview for ${id}`);
      // Mirrors the server: an acknowledgement that does not match what git says RIGHT NOW is refused.
      if (p.filesChanged !== ack.filesChanged || p.commitsRolledBack !== ack.commitsRolledBack) throw new Error("RESTORE_UNSAFE");
      const undo = checkpoint(`cp-undo-${id}`, p.environmentId, { kind: "pre-restore", label: `Before restoring \u201c${p.label}\u201d` });
      (data.checkpoints[p.environmentId] ??= []).unshift(undo);
      return { environmentId: p.environmentId, path: p.path, undoCheckpointId: undo.id,
        headMoved: p.headMovable, filesChanged: p.filesChanged, commitsRolledBack: p.headMovable ? p.commitsRolledBack : 0,
        /* Mirrors the server: the same conditions that make `rewindsConversation` true on the preview
           are what make the restore actually rewind. A fake hardcoding `false` would make the rewind
           path unreachable from any test. */
        filesRemoved: 0, conversationRewound: p.rewindsConversation };
    },
    turnDiff: async (id, afterTree, path) => {
      calls.push(`turnDiff:${id}|${afterTree}|${path}`);
      const p = data.turnPatches[`${id}|${path}`];
      if (!p) throw new Error(`no turn patch for ${id}|${path}`);
      return p;
    },
    listMcpServers: async (spaceId) => {
      calls.push(`listMcpServers:${spaceId}`);
      await wait(`listMcpServers:${spaceId}`);
      return { servers: data.mcpServers.map((s) => ({ ...s })), secretNote: MCP_SECRET_STORAGE_NOTE };
    },
    addMcpServer: async (input: AddMcpServerInput) => {
      calls.push(`addMcpServer:${input.name}`);
      mcpWrites.push(input);
      const keys = Object.keys(input.transport === "stdio" ? input.env ?? {} : input.headers ?? {});
      const s = mcpServer(`mcp${++n}`, {
        name: input.name, transport: input.transport,
        command: input.command ?? "", args: input.args ?? [], url: input.url ?? "",
        envKeys: input.transport === "stdio" ? keys : [], headerKeys: input.transport === "stdio" ? [] : keys,
        authKind: keys.length > 0 ? "secrets" : "none",
        enabled: input.spaceId !== null,
      });
      data.mcpServers.push(s);
      return s;
    },
    scanMcpImport: async () => [],
    applyMcpImport: async () => ({ added: [], skipped: [] }),
    updateMcpServer: async (input: UpdateMcpServerInput) => {
      calls.push(`updateMcpServer:${input.id}`);
      mcpWrites.push(input);
      const i = data.mcpServers.findIndex((x) => x.id === input.id);
      if (i < 0) throw new Error(`no mcp server ${input.id}`);
      const cur = data.mcpServers[i]!;
      const transport = input.transport ?? cur.transport;
      const sameTransport = transport === cur.transport;
      const envKeys = input.env ? Object.keys(input.env) : sameTransport ? cur.envKeys : [];
      const headerKeys = input.headers ? Object.keys(input.headers) : sameTransport ? cur.headerKeys : [];
      const secretKeys = transport === "stdio" ? envKeys : headerKeys;
      const s: McpServer = {
        ...cur, name: input.name ?? cur.name, transport,
        command: input.command ?? (sameTransport ? cur.command : ""),
        args: input.args ?? (sameTransport ? cur.args : []),
        url: input.url ?? (sameTransport ? cur.url : ""),
        envKeys: transport === "stdio" ? envKeys : [], headerKeys: transport === "stdio" ? [] : headerKeys,
        // Mirrors toContract: oauth beats secrets beats none, and a URL/transport change on an
        // oauth-connected row clears the connection (binding note 3) — the fake drops it the same way.
        authKind: cur.authKind === "oauth" && sameTransport && (input.url ?? cur.url) === cur.url ? "oauth" : secretKeys.length > 0 ? "secrets" : "none",
        oauthStatus: cur.authKind === "oauth" && sameTransport && (input.url ?? cur.url) === cur.url ? cur.oauthStatus : "unconfigured",
      };
      data.mcpServers[i] = s;
      return s;
    },
    removeMcpServer: async (id) => { calls.push(`removeMcpServer:${id}`); data.mcpServers = data.mcpServers.filter((s) => s.id !== id); },
    setMcpEnabled: async (spaceId, id, enabled) => {
      calls.push(`setMcpEnabled:${spaceId}:${id}=${enabled}`);
      const i = data.mcpServers.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no mcp server ${id}`);
      data.mcpServers[i] = { ...data.mcpServers[i]!, enabled };
    },
    setMcpShowViews: async (id, show) => {
      calls.push(`setMcpShowViews:${id}=${show}`);
      const i = data.mcpServers.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no mcp server ${id}`);
      data.mcpServers[i] = { ...data.mcpServers[i]!, showViews: show };
    },
    setMcpStopWhenIdle: async (id, stop) => {
      calls.push(`setMcpStopWhenIdle:${id}=${stop}`);
      const i = data.mcpServers.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no mcp server ${id}`);
      data.mcpServers[i] = { ...data.mcpServers[i]!, stopWhenIdle: stop };
    },
    promoteMcpServer: async (spaceId, id) => {
      calls.push(`promoteMcpServer:${spaceId}:${id}`);
      const i = data.mcpServers.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no mcp server ${id}`);
      data.mcpServers[i] = { ...data.mcpServers[i]!, scope: { kind: "profile", profileId: findSpace(spaceId).profileId } };
    },
    demoteMcpServer: async (spaceId, id) => {
      calls.push(`demoteMcpServer:${spaceId}:${id}`);
      const i = data.mcpServers.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no mcp server ${id}`);
      data.mcpServers[i] = { ...data.mcpServers[i]!, scope: { kind: "space", spaceId } };
    },
    listMcpProviders: async (spaceId) => { calls.push(`listMcpProviders:${spaceId}`); return (data.mcpProvidersBySpace[spaceId] ?? data.mcpProviders).map((p) => ({ ...p })); },
    setMcpProviderEnabled: async (spaceId, name, enabled) => {
      calls.push(`setMcpProviderEnabled:${spaceId}:${name}=${enabled}`);
      const list = data.mcpProvidersBySpace[spaceId] ?? data.mcpProviders;
      const i = list.findIndex((p) => p.name === name); if (i < 0) throw new Error(`no provider ${name}`);
      list[i] = { ...list[i]!, enabled };
    },
    mcpToolsList: async (id) => {
      calls.push(`mcpToolsList:${id}`);
      const err = data.mcpToolsError[id] ?? null;
      if (err) return { tools: [], error: err };
      const i = data.mcpServers.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no mcp server ${id}`);
      const tools = data.mcpToolsResult[id] ?? data.mcpServers[i]!.tools;
      data.mcpServers[i] = { ...data.mcpServers[i]!, tools };
      return { tools, error: null };
    },
    setMcpAllowedTools: async (spaceId, id, tools) => {
      calls.push(`setMcpAllowedTools:${spaceId}:${id}=${tools === null ? "null" : tools.join(",")}`);
      const i = data.mcpServers.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no mcp server ${id}`);
      data.mcpServers[i] = { ...data.mcpServers[i]!, allowedTools: tools };
    },
    startMcpOauth: async (id) => {
      calls.push(`startMcpOauth:${id}`);
      if (data.mcpOauthStart[id] === "no-registration") throw new RpcError("MCP_OAUTH_NO_REGISTRATION", "GitHub issues no client to apps it has not met.");
      if (data.mcpOauthStart[id] === "registration-refused") throw new RpcError("MCP_OAUTH_REGISTRATION_REFUSED", "Figma only accepts listed apps for sign-in, so Realm can't sign in to it this way yet (HTTP 403).");
      if (data.mcpOauthStart[id] === "cli") { connectFake(id, "cli"); return { authUrl: null }; }
      return { authUrl: `https://oauth.example/authorize?server=${id}` };
    },
    mcpSignInOptions: async (id) => {
      calls.push(`mcpSignInOptions:${id}`);
      return data.mcpSignInOptions[id] ?? { provider: null, cli: null, device: false, token: null };
    },
    connectMcpWithCli: async (id) => {
      calls.push(`connectMcpWithCli:${id}`);
      if (data.mcpCliError) throw new RpcError("MCP_OAUTH_CLI", data.mcpCliError);
      connectFake(id, "cli");
    },
    // The token's length, never its value: a test asserting on the call log is a log too.
    setMcpToken: async (id, token) => { calls.push(`setMcpToken:${id}:${token.length}`); connectFake(id, "token"); },
    startMcpDevice: async (id) => { calls.push(`startMcpDevice:${id}`); return { userCode: "WDJB-MJHT", verificationUri: "https://github.com/login/device", expiresIn: 900 }; },
    waitMcpDevice: async (id) => {
      calls.push(`waitMcpDevice:${id}`);
      if (data.mcpDeviceError) throw new RpcError(data.mcpDeviceError, "the code expired before it was entered — start again for a new one");
      connectFake(id, "device");
    },
    setMcpOauthClient: async (id, client) => { calls.push(`setMcpOauthClient:${id}:${client.clientId}:${client.relay ? "relay" : "loopback"}`); },
    disconnectMcpOauth: async (id) => {
      calls.push(`disconnectMcpOauth:${id}`);
      const i = data.mcpServers.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no mcp server ${id}`);
      data.mcpServers[i] = { ...data.mcpServers[i]!, oauthStatus: "unconfigured" };
    },
    retryMcpServer: async (id) => {
      calls.push(`retryMcpServer:${id}`);
      const i = data.mcpServers.findIndex((x) => x.id === id); if (i < 0) throw new Error(`no mcp server ${id}`);
      data.mcpServers[i] = { ...data.mcpServers[i]!, status: "idle" };
    },
    // Mirrors McpCallLogStore.list (apps/server/src/store/mcp.ts): newest first (ts DESC, id DESC — the
    // same total order the composite cursor relies on to resume a same-millisecond boundary without
    // skipping or repeating a row), filtered by sessionId/serverId equality, paged by the `{ ts, id }`
    // cursor rather than a plain `ts <` — see that store's doc comment for why a plain cursor is wrong.
    mcpCallsList: async (params) => {
      const key = `mcpCallsList:${params.sessionId ?? "*"}:${params.serverId ?? "*"}:${params.before ? `${params.before.ts},${params.before.id}` : "-"}:${params.limit ?? "-"}`;
      calls.push(key);
      await wait(key); // lets a test park a delay on `api.delays[key]` — the supersession-guard tests need this
      const limit = Math.max(1, Math.min(params.limit ?? 50, 200));
      let rows = [...data.mcpCalls];
      if (params.sessionId !== undefined) rows = rows.filter((c) => c.sessionId === params.sessionId);
      if (params.serverId !== undefined) rows = rows.filter((c) => c.serverId === params.serverId);
      if (params.before) {
        const b = params.before;
        rows = rows.filter((c) => c.ts < b.ts || (c.ts === b.ts && c.id < b.id));
      }
      rows.sort((a, b) => b.ts - a.ts || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
      return { calls: rows.slice(0, limit) };
    },
    // Mirrors NotificationsStore.list (apps/server/src/store/notifications.ts): created_at DESC, id
    // DESC, `${createdAt}:${id}` cursor — and the unread count comes from the whole set, never the
    // page, because the pill's number is the SERVER's derivation on the real wire too.
    listNotifications: async (cursor, limit) => {
      calls.push(`listNotifications:${cursor ?? "-"}:${limit ?? "-"}`);
      const cap = Math.max(1, Math.min(limit ?? 100, 200));
      let rows = [...data.notifications].sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
      if (cursor) {
        const i = cursor.indexOf(":"); const at = Number(cursor.slice(0, i)); const id = cursor.slice(i + 1);
        rows = rows.filter((x) => x.createdAt < at || (x.createdAt === at && x.id < id));
      }
      const page = rows.slice(0, cap);
      return { notifications: page, nextCursor: page.length === cap && page.length > 0 ? `${page.at(-1)!.createdAt}:${page.at(-1)!.id}` : null,
        unread: data.notifications.filter((x) => x.readAt === null).length };
    },
    remoteStatus: async () => {
      calls.push("remoteStatus");
      if (data.remoteError) throw new Error(data.remoteError);
      return structuredClone(data.remote);
    },
    // A second start replaces the first window, as the server's does: the old code stops working.
    startRemotePairing: async () => {
      calls.push("startRemotePairing");
      // As long as a real one (16 bytes, base64url), so the link and its code are a real link's size.
      const windowId = `w${++n}`.padEnd(22, "x");
      const expiresAt = Date.now() + 5 * 60_000;
      const pairing = { windowId, url: pairingLink(windowId, expiresAt), expiresAt };
      data.remote = { ...data.remote, pairing };
      return { ...pairing };
    },
    cancelRemotePairing: async () => {
      calls.push("cancelRemotePairing");
      data.remote = { ...data.remote, pairing: null };
    },
    // Only a yes adds the phone, and only one that really asked: the server knows its requests, and a
    // fake that paired any id it was handed could pass a test the server fails.
    answerRemotePairing: async (requestId, accept) => {
      calls.push(`answerRemotePairing:${requestId}=${accept}`);
      const asked = data.remoteRequests[requestId];
      if (!asked) throw new Error(`no pair request ${requestId}`);
      delete data.remoteRequests[requestId];
      if (!accept) return;
      const at = Date.now();
      data.remote = { ...data.remote, phones: [...data.remote.phones, { phoneId: `ph-${requestId}`, name: asked.name, model: asked.model, addedAt: at, lastSeen: at }] };
    },
    removeRemotePhone: async (phoneId) => {
      calls.push(`removeRemotePhone:${phoneId}`);
      data.remote = { ...data.remote, phones: data.remote.phones.filter((p) => p.phoneId !== phoneId) };
    },
    markNotificationsRead: async (input) => {
      calls.push(`markNotificationsRead:${input.all ? "all" : (input.ids ?? []).join(",")}`);
      const t = Date.now();
      for (const x of data.notifications) {
        if (x.readAt === null && (input.all || (input.ids ?? []).includes(x.id))) x.readAt = t;
      }
      return { ok: true as const, unread: data.notifications.filter((x) => x.readAt === null).length };
    },
    requestReview: async (environmentId) => {
      calls.push(`requestReview:${environmentId}`);
      return { sessionId: "01ARZ3NDEKTSV4RRFFQ69G5RVW", itemId: "01ARZ3NDEKTSV4RRFFQ69G5RVI" };
    },
    getReview: async (environmentId) => { calls.push(`getReview:${environmentId}`); return { review: data.reviews[environmentId] ?? null }; },
    dismissReview: async (environmentId) => { calls.push(`dismissReview:${environmentId}`); data.reviews[environmentId] = null; },
    listDelegatedRuns: async (sessionId) => { calls.push(`listDelegatedRuns:${sessionId}`); return { running: data.delegatedRuns[sessionId] ?? [], groups: data.delegationGroups[sessionId] ?? [], strain: data.delegationStrain[sessionId] ?? null }; },
    retryDelegationReports: async (sessionId, groupId) => { calls.push(`retryDelegationReports:${sessionId}:${groupId}`); },
    // Paged as the server pages: `delegatedChildren` is held oldest first, a page is the newest
    // `CHILDREN_PAGE` before the cursor, and it comes back oldest first, as live-api returns it.
    listDelegatedChildren: async (sessionId, before) => {
      calls.push(before ? `listDelegatedChildren:${sessionId}:before:${before.id}` : `listDelegatedChildren:${sessionId}`);
      const newestFirst = [...(data.delegatedChildren[sessionId] ?? [])].reverse();
      const from = before ? newestFirst.findIndex((c) => c.session.id === before.id) + 1 : 0;
      const page = newestFirst.slice(from, from + CHILDREN_PAGE);
      const last = page.at(-1);
      const nextBefore = from + page.length < newestFirst.length && last ? { createdAt: last.session.createdAt, id: last.session.id } : null;
      return { children: page.reverse(), dismissed: data.dismissedSubagents[sessionId] ?? [], nextBefore, total: newestFirst.length };
    },
    listAllDelegatedChildren: async (sessionId) => { calls.push(`listAllDelegatedChildren:${sessionId}`); return data.delegatedChildren[sessionId] ?? []; },
    getDelegatedChild: async (sessionId, childId) => { calls.push(`getDelegatedChild:${sessionId}:${childId}`); return (data.delegatedChildren[sessionId] ?? []).find((c) => c.session.id === childId) ?? null; },
    addTeammate: async (input) => { calls.push(`addTeammate:${JSON.stringify(input)}`); return { childId: "01ARZ3NDEKTSV4RRFFQ69G5TMT" }; },
    dismissSubagent: async (sessionId, id) => {
      calls.push(`dismissSubagent:${sessionId}:${id}`);
      data.dismissedSubagents[sessionId] = [...(data.dismissedSubagents[sessionId] ?? []), id];
      return { dismissed: data.dismissedSubagents[sessionId] };
    },
    delegableModels: async (sessionId) => { calls.push(`delegableModels:${sessionId}`); return data.delegableModels; },
    agentsTab: async (sessionId) => {
      calls.push(`agentsTab:${sessionId}`);
      const spaceId = data.sessions.find((x) => x.id === sessionId)?.spaceId ?? Object.keys(data.items)[0]!;
      const existing = (data.items[spaceId] ?? []).find((i) => i.kind === "agents" && i.refId === sessionId);
      if (existing) return { itemId: existing.id };
      const it = item(`i${++n}`, spaceId, { kind: "agents", title: "Agents", refId: sessionId });
      (data.items[spaceId] ??= []).push(it);
      return { itemId: it.id };
    },
    teammates: async (spaceId) => { calls.push(`teammates:${spaceId}`); return data.teammates.filter((t) => t.spaceId === spaceId && !t.archived); },
    teammateCreate: async (input) => {
      calls.push(`teammateCreate:${JSON.stringify(input)}`);
      const { spaceId, folder, group, schedule, ...rest } = input;
      const made = teammate(`t${++n}`, spaceId, { ...rest, handle: input.handle ?? input.name.toLowerCase(), folder: folder ?? "/tmp", group: group ?? null,
        schedule: schedule ? clockAfter(schedule, null) : null,
        icon: input.icon ?? { shape: "circle", color: "blue" }, homeSessionId: `home${n}` });
      data.teammates.push(made);
      return made;
    },
    teammateUpdate: async ({ id, ...patch }) => {
      calls.push(`teammateUpdate:${id}:${JSON.stringify(patch)}`);
      const i = data.teammates.findIndex((t) => t.id === id);
      const { folder, group, schedule, ...rest } = patch;
      const cur = data.teammates[i]!;
      data.teammates[i] = { ...cur, ...rest, ...(folder !== undefined ? { folder: folder ?? "/tmp" } : {}), ...(group !== undefined ? { group } : {}),
        ...(schedule !== undefined ? { schedule: schedule && clockAfter(schedule, cur.schedule) } : {}) };
      return data.teammates[i]!;
    },
    teammateArchive: async (id, archived) => {
      calls.push(`teammateArchive:${id}:${archived}`);
      const t = data.teammates.find((x) => x.id === id)!;
      t.archived = archived;
      return t;
    },
    teammateSetLead: async (spaceId, id) => {
      calls.push(`teammateSetLead:${spaceId}:${id}`);
      for (const t of data.teammates) if (t.spaceId === spaceId) t.lead = t.id === id;
      return data.teammates.filter((t) => t.spaceId === spaceId && !t.archived);
    },
    teammatesReorder: async (input) => {
      calls.push(`teammatesReorder:${JSON.stringify(input.order)}`);
      input.order.forEach(({ id, group }, i) => { const t = data.teammates.find((x) => x.id === id); if (t) Object.assign(t, { sortOrder: i, group }); });
      return data.teammates.filter((t) => t.spaceId === input.spaceId && !t.archived);
    },
    teammateHome: async (id) => {
      calls.push(`teammateHome:${id}`);
      const t = data.teammates.find((x) => x.id === id)!;
      t.homeSessionId ??= `home-${id}`;
      return { sessionId: t.homeSessionId };
    },
    teammateSessions: async (id) => { calls.push(`teammateSessions:${id}`); return data.teammates.find((x) => x.id === id)?.taskSessions ?? []; },
    teammateUsage: async ({ spaceId, id }) => {
      calls.push(`teammateUsage:${id ?? spaceId}`);
      const none = { costUsd: 0, estimatedUsd: 0, sessions: 0, unmeasuredSessions: 0, unpricedModels: [], unsplitTokens: 0 };
      return data.teammates.filter((t) => (id ? t.id === id : t.spaceId === spaceId && !t.archived)).map((t) => ({
        teammateId: t.id, chat: none, tasks: none, wakes: { person: 0, teammate: 0, reports: 0, clock: 0, session: 0, goal: 0 },
        newTokens: 0, newTokensPartial: false, heavyTurn: null, ...data.teammateUsage[t.id],
      }));
    },
    teamBoard: async (spaceId) => { calls.push(`teamBoard:${spaceId}`); return data.teamBoard.filter((r) => r.spaceId === spaceId); },
    teamAccess: async (spaceId) => {
      calls.push(`teamAccess:${spaceId}`);
      const list = data.teammates.filter((t) => t.spaceId === spaceId && !t.archived).map((t) => ({ handle: t.handle, mode: t.permissionMode }));
      return { mode: null, mixed: new Set(list.map((t) => t.mode)).size > 1, teammates: list };
    },
    teammateUndoAccess: async (id, from, to) => {
      calls.push(`teammateUndoAccess:${id}:${from}:${to}`);
      const t = data.teammates.find((x) => x.id === id)!;
      t.permissionMode = from;
      return t;
    },
    setTeamAccess: async (spaceId, mode) => {
      calls.push(`setTeamAccess:${spaceId}:${mode}`);
      if (mode) for (const t of data.teammates) if (t.spaceId === spaceId) t.permissionMode = mode;
      const list = data.teammates.filter((t) => t.spaceId === spaceId && !t.archived).map((t) => ({ handle: t.handle, mode: t.permissionMode }));
      return { mode, mixed: new Set(list.map((t) => t.mode)).size > 1, teammates: list };
    },
  };
  const wait = (key: string) => new Promise<void>((r) => setTimeout(r, api.delays[key] ?? 0));
  return api;
}

/** A memory repo as `memory.repo.get` reports a clean, valid one; tests override what they are about. */
export function fakeMemoryRepo(o: Partial<MemoryRepoState> = {}): MemoryRepoState {
  return {
    path: "/realm-home/memory/repos/profile-p1", scope: "profile", ownerId: "p1", exists: true, valid: true, clean: true, uncommitted: [],
    head: "a1b2c3d", lastCommitAt: Date.parse("2026-10-08T09:30:00Z"), lastCommitSubject: "Create memory repo", remote: null, pushEnabled: false,
    sync: "off", ahead: 0, behind: 0, syncError: null, lastSyncAt: null,
    indexChars: 19, inheritedHere: null, reason: null, ...o,
  };
}
