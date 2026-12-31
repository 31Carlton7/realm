import { agentBin } from "./cli/bins";
import { CodexDownloader, realmCodexRoot } from "./cli/codex-download";
import { CliService } from "./cli/service";
import { CliInstaller } from "./cli/install";
import { openDatabase, type Db } from "./db/database";
import { appDataDir, dbPath } from "./paths";
import { ProfilesStore } from "./store/profiles";
import { SpacesStore } from "./store/spaces";
import { IconAssetsStore } from "./store/icon-assets";
import { AvatarStore } from "./store/avatar";
import { LibraryFilesStore } from "./store/library-files";
import { IconGenerationService } from "./icons/service";
import { ProjectsStore } from "./store/projects";
import { ItemsStore } from "./store/items";
import { SettingsStore } from "./store/settings";
import { LibraryFileDetailsIndex } from "./store/library-file-details";
import { ArtifactsStore } from "./store/artifacts";
import { PayloadCompactor } from "./store/payload-compaction";
import { EventRetention, agentsNeedTheServer } from "./store/event-retention";
import { StorageService } from "./storage/service";
import { allocationMeasurer, extentMeasurer } from "./storage/measure";
import { maintenanceWindow } from "./daemon/state";
import { TerminalHistoryStore, TerminalsStore } from "./store/terminals";
import { Drain } from "./daemon/drain";

/** How often the drain checks whether anything is still running. */
const DRAIN_TICK_MS = 1_000;
import { TerminalService } from "./terminals/service";
import { BrowsersStore } from "./store/browsers";
import { BrowserHistoryStore } from "./store/browser-history";
import { GraphifyService } from "./graphify/service";
import { DocumentsStore } from "./store/documents";
import { DocumentService } from "./documents/service";
import { DocumentPreviewServer } from "./documents/preview";
import { MachineService } from "./machines/service";
import { SimulatorService } from "./simulators/service";
import { ViewerService } from "./viewers/service";
import { HiddenApps } from "./viewers/hidden-apps";
import { HiddenAppLauncher } from "./viewers/launcher";
import { GoalService } from "./goals/service";
import { EggService } from "./eggs/service";
import { createGoalProvider } from "./goals/agent-tools";
import { createWorkspaceProvider } from "./workspace/agent-tools";
import { createSessionOpenTools } from "./workspace/session-open";
import { createSessionForkTools } from "./workspace/session-fork";
import { createSpacesTools, pickFolder } from "./workspace/spaces";
import { createSettingsTools } from "./workspace/settings";
import { createCatalogTools } from "./workspace/catalog";
import { harnessFakeScript } from "./harness-fake-script";
import { GoalsStore } from "./store/goals";
import { MachineWsProxy } from "./machines/ws-proxy";
import { readFileSync, statfsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { homedir } from "node:os";
import { MachinesStore } from "./store/machines";
import { SimulatorsStore } from "./store/simulators";
import { ImageStore } from "./machines/images";
import { AGENT_LOGIN_HINTS, type BrowserActor, DEFAULT_PERMISSION_MODE_KEY, EVENT_RETENTION_EVERY_HOURS, GOAL_PROVIDER_NAME, GuestSpecSchema, POWER_PREVENT_SLEEP_KEY, defaultAccountId, goalToolWireName, hasAccounts, isReadOnlyMode, type GuestSpec } from "@realm/contracts";
import { QemuManager } from "./machines/qemu-manager";
import { createDocsAgentProvider } from "./documents/agent-tools";
import { TextExtractor, pdfPage } from "./documents/text-extract";
import { namedInRoot } from "./documents/paths";
import { revealInFinder } from "./documents/reveal";
import { LectureService } from "./school/lectures";
import { MeetingNotesService } from "./meetings/service";
import { quickChatSummariser } from "./meetings/summary-turn";
import { PlynnService } from "./school/plynn";
import { BrowserService } from "./browsers/service";
import { BrowserHostBridge } from "./browsers/host-bridge";
import { BrowserPermissionBroker } from "./browsers/permissions";
import { createUiAgentProvider } from "./ui/agent-tools";
import { createHubElicitation } from "./mcp/elicitation";
import { createBrowserAgentProvider } from "./browsers/agent-tools";
import { createComputerAgentProvider } from "./computer/agent-tools";
import { DecisionLog } from "./laya/log";
import { LayaService } from "./laya/service";
import { aws, AwsProvider, type Aws } from "./cloud/aws";
import { az, AzureProvider, type Az } from "./cloud/azure";
import { bl, blaxelAuth, BlaxelProvider, blaxelWorkspace, type BlaxelAuth } from "./cloud/blaxel";
import { gcloud, GcpProvider, type Gcloud } from "./cloud/gcp";
import { CloudAccounts } from "./cloud/accounts";
import { CloudHostService } from "./cloud/hosts";
import { DisconnectedAccounts } from "./cloud/disconnected";
import { CloudProviders, type CloudProvider } from "./cloud/provider";
import { fakeCloudProviders, fakeProvider } from "./cloud/fake";
import { ATTACH_DRIVERS, cloudDrivers, EXISTING_DRIVER } from "./computers/drivers";
import { ComputerEdits } from "./computers/edit";
import { checkExisting, fingerprint, remoteSuggestions, scannedKeys, sshConfigHosts } from "./computers/existing";
import { waitForMachine, waitForSandbox } from "./computers/machine-wait";
import { KnownHosts } from "./computers/known-hosts";
import { fileSecrets, type SecretStore } from "./computers/secrets";
import { figmaCheck } from "./canvas/figma/check";
import { FigmaImports } from "./canvas/figma/import";
import type { FakeFigma } from "./canvas/figma/fake-figma";
import { ownIdentity, SSH, sshArgv, sshRoute, type SshLink } from "./computers/ssh";
import { signInCommand } from "./computers/clone";
import { shellQuote } from "./ctl/commands";
import { NotFoundError, RpcError } from "./store/rows";
import { SshAgent, makeSshKey, sshKeyService } from "./computers/ssh-keys";
import { TunnelManager, type TunnelOptions } from "./computers/tunnels";
import type { Shell } from "./computers/driver";
import { SERVER_INSTALL, serverCacheDir, thisMacApp, zipMacApp } from "./computers/install-file";
import { ComputerLog } from "./computers/log";
import { IdleStop, poweroff } from "./computers/idle-stop";
import { IDENTITY_CHANGED, SERVE_PROCESS, STEP_TIMEOUT_MS, SetupError, SetupRunner, busyThrough, callThrough, idleStopSetting, serveInSandbox, turnsRunning, type DaemonInfo } from "./computers/setup";
import { HostKeyTrust } from "./computers/host-key";
import { sshShell } from "./computers/ssh-shell";
import { ComputerSetupStore } from "./store/computer-setup";
import { CtlError } from "./ctl/errors";
import { AZURE_SUBSCRIPTION_KEY, CloudService, GCP_PROJECT_KEY, disconnectedError } from "./cloud/service";
import { CloudHostsStore } from "./store/cloud-hosts";
import { HostOutboxStore } from "./store/host-outbox";
import { HostSessionsStore } from "./store/host-sessions";
import { HostDeliveries } from "./hosts/deliveries";
import { HostRouter } from "./hosts/router";
import { HostTokens, TokenFile } from "./hosts/tokens";
import { cloudHostTarget, dialPreview, previewHeaders } from "./hosts/dial";
import { connect as connectHost } from "./ctl/client";
import { LayaShadow } from "./laya/shadow";
import { createLayaAssist, harnessEvalOverride, type LayaAssist } from "./laya/assist";
import { bundledLayaDir } from "./laya/benchmark";
import { machineState, readEval, trainCheckpoint } from "./laya/training";
import { LayaRecorder } from "./laya/recorder";
import type { LayaRuntime } from "./laya/runtime";
import type { NotebookMachine } from "./notebooks/machine";
import { registerNotebookMethods } from "./notebooks/methods";
import { NotebookService } from "./notebooks/service";
import { ResourceService } from "./resources/service";
import { ServerMemory } from "./resources/server-memory";
import { ResourcePolicies } from "./resources/policies";
import { ResourceControls } from "./resources/controls";
import { createMachineStatusTools } from "./resources/agent-tools";
import { ownFootprint, quietMachineProbe, type MachineProbe } from "./resources/machine";
import type { AppProcess } from "./resources/attribute";
import { durationWords, engineDetail } from "./resources/words";
import { createTerminalAgentProvider } from "./terminals/agent-tools";
import { SignInTickets } from "./browsers/signin";
import { SignInFlow } from "./browsers/signin-flow";
import { AgentSignInService } from "./agents/signin-service";
import { createAppUiProvider } from "./app-ui/agent-tools";
import { AppDriveLedger } from "./app-ui/drive-ledger";
import { createMachineAgentProvider } from "./machines/agent-tools";
import { createSimulatorAgentProvider } from "./simulators/agent-tools";
import { MachineAllowlist } from "./machines/allowlist";
import { ComputerAppAllowlist } from "./computer/allowlist";
import { ComputerSessionGrants } from "./computer/session-grants";
import { BrowserAgentService, createRealmAgentProvider, REALM_AGENT_PROVIDER_NAME } from "./browsers/browser-agent";
import { DelegationEngine } from "./delegation/engine";
import { announceDelegation, type DelegationTree } from "./delegation/announce";
import { HostedChildren } from "./hosts/hosted-children";
import { DeferredDelegation } from "./delegation/deferred";
import { AgentRunService } from "./delegation/agent-run";
import { DelegatedChildren } from "./delegation/children";
import { Teammates } from "./delegation/teammates";
import { ReviewService } from "./delegation/review";
import { CodeReviewService } from "./code-review/service";
import { GhClient, ghRunner } from "./code-review/gh";
import { createPrTools, type PrTools } from "./code-review/agent-tools";
import { PrWatcher, SHIP_WATCH_MS } from "./code-review/watch";
import { AskService } from "./delegation/ask";
import { ChildRequests } from "./delegation/requests";
import { SessionsStore, SessionEventsStore } from "./store/sessions";
import { EnvironmentsStore } from "./store/environments";
import { QueueStore } from "./sessions/queue-store";
import { ToolImages, toolImagesDir } from "./sessions/tool-images";
import { SessionService, resolveDefaultPermissionMode } from "./sessions/service";
import { QuickChatEngines } from "./sessions/quick-chat";
import { LiveAnswers } from "./meetings/live-answers";
import { TabContextReader } from "./sessions/tab-context";
import { RECAP_AFTER_IDLE_MS, SessionSummaryService } from "./sessions/summary";
import { HandoffNotes, type HandoffNotesGenerator } from "./sessions/handover";
import { ToolResultFiles } from "./mcp/tool-results";
import { AccountsService, type AccountsDeps } from "./accounts/service";
import { AccountsStore } from "./store/accounts";
import { PlanLimitsService } from "./limits/service";
import type { LiveAnswerModel, MemoryExtractionInput, MemoryTidyInput, ProbeResult } from "@realm/adapters";
import { SkillsService } from "./skills/service";
import { UserCommandsService } from "./commands/service";
import { ScriptService } from "./scripts/service";
import { KeybindingsService } from "./keybindings/service";
import { ThemesService } from "./themes/service";
import { FontsService } from "./fonts/service";
import { McpServersStore, McpCallLogStore } from "./store/mcp";
import { McpService, oauthStatusOf } from "./mcp/service";
import { McpHub, type HubElicit } from "./mcp/hub";
import { McpGateway } from "./mcp/gateway";
import { McpOauth } from "./mcp/oauth";
import { ASSISTANT_MODEL_SETTING, assistantModelOf, isChild } from "@realm/view";
import { agentsAtOnce, newId, realmRuns, type AgentKind, type ComputerSetup, type ComputerSignIn, type AgentModel, type McpServerStatus, type PressureIdleMinutes, type Session, type SshTarget } from "@realm/contracts";
import { MemoryService } from "./memory/service";
import { CLAUDE_BACKFILL_EVERY_MS, ClaudeMemoryBackfill } from "./memory/claude-backfill";
import { runLibrarySweep } from "./sessions/library-sweep";
import { AgentMemoryFolders } from "./memory/claude-redirect";
import { MemoryLibrary } from "./memory/library";
import { moveToTrash } from "./memory/trash";
import { MemoryRepoService, type RepoOwner } from "./memory/repo";
import { SessionLearner } from "./memory/extract";
import { LearnedCursors } from "./memory/extract-cursor";
import type { MemorySink } from "./memory/sink";
import { MemoryTidier } from "./memory/tidy";
import { MEMORY_PROVIDER_NAME, createMemoryAgentProvider } from "./memory/agent-tools";
import { NotificationsStore } from "./store/notifications";
import { ShipsStore } from "./store/ships";
import { NotificationsService } from "./notifications/service";
import { NotificationRelay, realTransport } from "./notifications/relay";
import { RemoteService } from "./remote/service";
import type { HomeKey } from "./remote/home-key";
import { readTls, startAccess, type Access, type AccessOptions } from "./access/service";
import { checkListen } from "./access/listen";
import { Presence } from "./remote/presence";
import { PhonePushes } from "./remote/push";
import { HeadlessKeepAwake, type HoldAwake } from "./remote/keep-awake";
import { RemoteDevicesStore } from "./store/remote-devices";
import { RunsStore } from "./store/runs";
import { RunService } from "./runs/service";
import { ScheduleService } from "./schedules/service";
import { createScheduleAgentProvider } from "./schedules/agent-tools";
import { createProjectTools } from "./workspace/projects";
import { openProject } from "./workspace/open-project";
import { SchedulesStore } from "./store/schedules";
import { daemonLog } from "./daemon/shutdown";
import { ClaudeAdapter, CodexAdapter, AcpAdapter, FakeAdapter, agentChildren, endProbes, fakeStandIn, readAntigravityLimits, type AgentChildren, runsCarriedClaude, type AdapterRegistry } from "@realm/adapters";
import { FAKE_BLOCK_SCRIPT } from "./ui/fake-blocks";
import { FAKE_FILE_SCRIPT } from "./ui/fake-files";
import { GitInfoService } from "./workspace/git-info";
import { GitDiffService } from "./workspace/git-diff";
import { ProjectSearchService } from "./workspace/grep";
import { MentionFiles } from "./workspace/mention-files";
import { gitCapture } from "./workspace/git-exec";
import { GitWriteService } from "./workspace/git-write";
import { PortAllocator } from "./workspace/ports";
import { WorktreeService, listBranches } from "./workspace/worktrees";
import { EnvironmentService } from "./environments/service";
import { createEnvironmentTools } from "./environments/agent-tools";
import { createNotifyTools } from "./notifications/agent-tools";
import { createConnectionTools } from "./mcp/connection-tools";
import { CheckpointsStore } from "./store/checkpoints";
import { CheckpointGit } from "./workspace/checkpoints";
import { CheckpointService } from "./checkpoints/service";
import { SearchService } from "./search/service";
import { ModelCatalogService } from "./models/catalog";
import { UsageService } from "./usage/service";
import { CloudSpendService } from "./cloud-spend/service";
import { ForkService } from "./sessions/fork";
import { FailoverService } from "./sessions/failover";
import { ImportService, recoverSessionImports } from "./import/service";
import { defaultRoots } from "./import/sources";
import { RpcServer } from "./rpc/server";
import type { ServerOwner } from "./rpc/cli-methods";
import { registerMethods } from "./rpc/methods";
import { AppViewsStore } from "./store/app-views";
import { AgentViewsStore } from "./store/agent-views";
import { LibraryViewsStore } from "./store/library-views";
import { SavedTurnsStore } from "./store/saved-turns";
import { AppViews } from "./apps/views";
import { AppViewServer } from "./apps/server";
import { AppViewService } from "./apps/service";
import { ExecutionSandboxService } from "./sandbox/service";
import { LatexService } from "./latex/service";
import { latexBuildsDir } from "./latex/engine";
import { BoardService } from "./canvas/board-service";
import { importedLibrariesDir, shippedLibrariesDir } from "./canvas/library";
import { createCanvasAgentProvider } from "./canvas/agent-tools";
import { cardPage } from "./canvas/card-page";
import { CardPictures } from "./canvas/card-picture";
import { AGENT_META, BOARD_SUFFIX } from "@realm/contracts";
import { machineName } from "./machine-name";
import { Hosts } from "./hosts/hosts";
import { userFirstName } from "./user-name";
import { TeammatesService } from "./teammates/service";
import { TeamBoard } from "./teammates/board";
import { BoardStore } from "./teammates/board-store";
import { TeammatesStore } from "./teammates/store";
import { createTeammatesProvider } from "./teammates/agent-tools";
import { TeamManageTools } from "./teammates/manage";
import { CrossSpaceTeamTools } from "./teammates/cross-space";

/** `gateway` is exposed for tests and live checks that must speak MCP AS a given session (the
 *  per-session toolset shapes are wired in this file's closures — only a real list/call through the
 *  gateway proves them). Production callers use it via sessions, never directly. */
export type App = { port: number; access: { port: number; url: string } | null; db: Db; rpc: RpcServer; terminals: TerminalService; sessions: SessionService; browserAgents: BrowserAgentService; agentRuns: AgentRunService; childRequests: ChildRequests; teammates: Teammates; reviews: ReviewService; asks: AskService; runs: RunService; schedules: ScheduleService; team: TeammatesService; board: TeamBoard; codeReview: CodeReviewService; prWatcher: PrWatcher; gateway: McpGateway; idleStop: IdleStop | null; close(): Promise<void> };
declare const __REALM_VERSION__: string | undefined;
/** The Realm release this server belongs to, as `system.info` and a paired phone report it: the desktop
 *  app's version, which tsup.config.ts bakes into the bundle. Unbundled (the suite, tsx scripts) there is no
 *  release to name, so it says so. */
export const SERVER_VERSION: string = typeof __REALM_VERSION__ === "string" ? __REALM_VERSION__ : "0.0.0-dev";

/** The Vite dev server's origin, when Electron told us about it by inheriting it into our env. */
function devRendererOrigin(): string | null {
  const url = process.env.ELECTRON_RENDERER_URL;
  if (!url) return null;
  try { return new URL(url).origin; } catch { return null; }
}

/**
 * Claude, Codex and both ACP agents are always registered; availability is reported by `agents.probe` so the
 * New Session sheet can disable the ones that are not installed or not signed in. The scripted fake is only
 * registered when REALM_ENABLE_FAKE_AGENT=1 (offline dev).
 */
export function defaultAdapters(): AdapterRegistry {
  const reg: AdapterRegistry = {
    claude: new ClaudeAdapter(),
    codex: new CodexAdapter(),
    "acp:cursor": new AcpAdapter({
      kind: "acp:cursor",
      bin: agentBin("acp:cursor"),
      args: ["acp"],
      label: "Cursor",
      loginHint: "Run `cursor-agent login`.",
      // Cursor's session/new reports availableModels (verified live).
      modelCatalog: true,
    }),
    // Measured 2026-12-03 (agy 1.5.23): `session/new` answers a `model` option and a `thought_level`
    // one (low, medium, high, xhigh), so the picker gets its model and the effort control its levels.
    "acp:antigravity": new AcpAdapter({
      kind: "acp:antigravity",
      bin: agentBin("acp:antigravity"),
      args: ["acp"],
      label: "Antigravity",
      loginHint: AGENT_LOGIN_HINTS["acp:antigravity"],
      modelCatalog: true,
      catalogNamesDefault: true,
      promptSignInError: /Eligibility check failed/i,
      promptUsage: true,
    }),
    "acp:gemini": new AcpAdapter({
      kind: "acp:gemini",
      bin: agentBin("acp:gemini"),
      args: ["--acp"],
      label: "Gemini",
      // Measured 2026-11-12 (gemini-cli 0.66.0 and 0.68.0): `initialize` advertises oauth-personal,
      // gemini-api-key, vertex-ai and a custom AI gateway, plus loadSession and image prompts.
      // Only the first is dead — `session/new` under it fails -32000 "This client is no longer
      // supported for Gemini Code Assist for individuals" — so the hint names the other three.
      loginHint: AGENT_LOGIN_HINTS["acp:gemini"],
      // session/new answers `models.availableModels` and `currentModelId` (measured 2026-11-12 on
      // gemini-cli 0.66.0 and 0.68.0), so the picker lists what the installed CLI offers, default marked.
      modelCatalog: true,
      catalogNamesDefault: true,
    }),
    // ── Plan 18: agents that speak ACP natively ────────────────────────────────────────────────
    // Every `args` below was confirmed by a live `initialize` on 2026-09-01.
    //
    // `modelCatalog` is what OPENS the probe's throwaway session (`AcpAdapter.probe`); teaching
    // `fetchAcpModels` to read `configOptions` did not, and the note that used to stand here said it
    // did — so opencode and Copilot, whose catalogs that reader was written for, went on showing a
    // single Default row. The flag is now set wherever the agent is known to answer with one:
    // fx (a `model` option carrying 165 rows, measured 2026-09-09) and opencode and Copilot (a
    // `model` category each, measured 2026-09-01 — see Plan 18 §2 and §4). Grok is still off
    // because it puts its models in `initialize._meta.modelState`, a place `session/new` never
    // carries, so the round trip would learn nothing; goose and qwen are off because that sweep
    // recorded no model option for them, which is a reason to ask nothing rather than a finding.
    "acp:opencode": new AcpAdapter({
      kind: "acp:opencode",
      bin: agentBin("acp:opencode"),
      args: ["acp"],
      label: "OpenCode",
      loginHint: "Run `opencode auth login`.",
      modelCatalog: true,
    }),
    "acp:copilot": new AcpAdapter({
      kind: "acp:copilot",
      bin: agentBin("acp:copilot"),
      args: ["--acp"],
      label: "GitHub Copilot",
      loginHint: "Run `copilot login`.",
      modelCatalog: true,
    }),
    "acp:goose": new AcpAdapter({
      kind: "acp:goose",
      bin: agentBin("acp:goose"),
      args: ["acp"],
      label: "goose",
      loginHint: "Run `goose configure` to pick a provider and set its API key.",
    }),
    "acp:qwen": new AcpAdapter({
      kind: "acp:qwen",
      bin: agentBin("acp:qwen"),
      args: ["--acp"],
      label: "Qwen Code",
      loginHint: "Run `qwen` once to sign in with your Qwen account, or set OPENAI_API_KEY.",
    }),
    "acp:grok": new AcpAdapter({
      kind: "acp:grok",
      bin: agentBin("acp:grok"),
      args: ["agent", "stdio"],
      label: "Grok",
      loginHint: "Run `grok login` (browser sign-in, needs SuperGrok or X Premium), or set XAI_API_KEY.",
    }),
    // DeepSeek Harness (`dsh`), added 2026-09-03. NOT from the ACP registry — DeepSeek publishes its
    // own ACP bundle, `@deepseek-ai/dsh-acp`, whose runnable composition is `dsh-acp-demo`.
    //
    // Registered like any other ACP kind and expected to report as MISSING for now: measured
    // 2026-09-03, `@deepseek-ai/dsh-acp-demo@0.0.1-rc.1` cannot be installed at all — two of its
    // required peers (`dsh-workspace-context`, `dsh-bash-env`) are unpublished, so npm aborts on peer
    // resolution and pnpm on the 404. The spec is written now so that the day those packages land,
    // the harness works with no code change; until then the probe says "not installed" and the picker
    // says why (AGENT_LOGIN_HINTS), which is a better answer than pretending the kind does not exist.
    //
    // No `modelCatalog`: dsh-acp takes its provider and model as BOOT CONFIG and exposes neither a
    // `models` field nor a config option, so a probe-time `session/new` would spend a round trip to
    // learn nothing. `AGENT_MODELS["acp:deepseek"]` carries the two models instead.
    "acp:deepseek": new AcpAdapter({
      kind: "acp:deepseek",
      bin: agentBin("acp:deepseek"),
      args: [],
      label: "DeepSeek",
      loginHint: "Set DEEPSEEK_API_KEY — the DeepSeek Harness has no login command of its own.",
    }),
    // OpenHands, added 2026-09-08. Everything below was measured against openhands 1.16.0 rather
    // than read off a docs page:
    //   - `openhands acp` answers `initialize` with protocolVersion 1, `loadSession: true` and
    //     `mcpCapabilities {http: true, sse: true}` — the gateway's entry goes over unfiltered.
    //   - `session/new` refuses with ACP's own -32000 until `~/.openhands/agent_settings.json`
    //     exists, so a signed-out session lands on `acpBootFailureMessage`'s auth branch and the
    //     loginHint below is what the user is told to do about it.
    // No `modelCatalog`: the model lives in that settings file and is never on the wire, so a
    // probe-time session would spend a round trip to learn nothing.
    "acp:openhands": new AcpAdapter({
      kind: "acp:openhands",
      bin: agentBin("acp:openhands"),
      args: ["acp"],
      label: "OpenHands",
      // Its stdout is clean JSON-RPC either way (verified) — this is for `--version`, which prints a
      // seven-line ASCII banner ahead of the number unless the variable is set.
      env: { OPENHANDS_SUPPRESS_BANNER: "1" },
      loginHint: "Run `openhands` once and pick a model with `/settings`; `openhands login` signs in to OpenHands Cloud instead.",
    }),
    "acp:fx": new AcpAdapter({
      kind: "acp:fx",
      bin: agentBin("acp:fx"),
      args: ["acp"],
      label: "fx",
      // fx gates `initialize` ITSELF on being signed in (measured: -32600 with this exact text), so a
      // signed-out fx fails on the boot branch with no `authMethods` to list. This hint is the only
      // thing that tells the user what to run.
      loginHint: "Run `fx login` to sign in with Vercel, `fx setup` for an AI Gateway API key, or set AI_GATEWAY_API_KEY.",
      // Measured 2026-09-09 against fx 0.0.7: `session/new` answers a `configOptions` array whose
      // `model` option carries 165 rows (`openai/gpt-5.2`, `zai/glm-5.3-flash`, …) beside a
      // `provider` and a `mode` option. The blanket "none of Plan 18's agents sets this" above was
      // true of the shapes measured on 2026-09-01 and is not true of fx now — without the flag the
      // probe never opens the throwaway session, so `AGENT_MODELS["acp:fx"]` (empty, on purpose)
      // was the whole catalog and the picker showed one dead Default row.
      modelCatalog: true,
    }),
    // Hermes Agent (Nous Research), added 2026-09-09. Everything here is off the vendor's own docs
    // rather than off a handshake — the CLI is not on this machine (see AgentKindSchema for why
    // that is stated rather than quietly fixed by running its installer):
    //   - `hermes acp` is the documented ACP entry point ("Any of the following starts Hermes in
    //     ACP mode"), with `hermes-acp` and `python -m acp_adapter` as equivalents.
    //   - It logs to stderr "so stdout remains reserved for ACP JSON-RPC traffic" — which is the
    //     one property the stdio transport actually needs of a server.
    //   - Servers passed on `session/new` "are still registered", so the gateway entry goes over.
    //   - `modelCatalog` is on its word too: its ACP page describes a live model menu over the
    //     wire ("The list comes from Hermes itself over ACP") and says model-discovery probes
    //     leave no empty session behind, which is Realm's throwaway probe session described from
    //     the other side. If that turns out to be wrong, `fetchAcpModels` answers null and the
    //     picker falls back to the Default row — the cost of being wrong here is one round trip.
    // The loginHint leads with the ACP extra because a Hermes that is installed but built without
    // it has no `hermes acp` to spawn at all, which reads as "the agent is broken" rather than as
    // "one more install step".
    "acp:hermes": new AcpAdapter({
      kind: "acp:hermes",
      bin: agentBin("acp:hermes"),
      args: ["acp"],
      label: "Hermes",
      modelCatalog: true,
      loginHint: "Run `hermes pm install --extra acp` to add its ACP mode, then `hermes setup` (or `hermes model`) to pick a provider and sign in.",
    }),
  };
  // The offline-dev script: enough to reach the surfaces that only exist for one event type. A plan
  // is here because it is drawn by a card of its own, and without a scripted one the fake agent —
  // whose whole purpose is UI development — can never produce it. Revised in place, since a plan that
  // updates is the behaviour worth looking at. A to-do list is here for the same reason, in two
  // triggers rather than one run: the strip above the prompter shuts itself once every item is done,
  // and both sides of that have to be reachable and holdable long enough to look at.
  if (process.env.REALM_ENABLE_FAKE_AGENT === "1") reg.fake = new FakeAdapter({ delayMs: 15, script: [...harnessFakeScript(), {
    // Code Review's "Review with…" (code-review/reviewer.ts) on the live checks' fixture request
    // (scripts/fixtures/code-review): a summary and three findings in the reply shape the page reads —
    // two on lines the fixture's diff shows, one off it, so anchored and unanchored both appear.
    // FIRST, because the prompt carries the whole diff, and a word in it must not match a later entry.
    on: "Review pull request acme/widgets#42", emit: [
      { kind: "text", paceMs: 30, text: "I read the tokenizer and parser changes against the new tests.\n\n```realm-review\n" + JSON.stringify({
        summary: "Streaming the tokenizer drops the 64 KB read buffer and keeps the parser's API as it was. Two risks stand out: a token that ends on a chunk boundary is split in two, and the parser no longer reports an unterminated string.",
        comments: [
          { path: "src/tokenizer.ts", line: 14, side: "RIGHT", body: "A token that ends exactly at a chunk boundary is pushed before the next chunk arrives, so `ab|cd` comes out as two tokens. Carry the partial token into the next `feed`." },
          { path: "src/parser.ts", line: 31, side: "LEFT", body: "This removes the `UnterminatedString` error and nothing replaces it, so a missing quote now reads to the end of the file without a word." },
          { path: "README.md", line: 400, side: "RIGHT", body: "The README still says the tokenizer buffers its whole input." },
        ],
      }) + "\n```" },
    ],
  }, {
    // …and the docked prompter's first question about it, answered the way an agent that read the
    // attached request would.
    on: "About pull request acme/widgets#42", emit: [
      { kind: "text", paceMs: 25, text: "It replaces the tokenizer's 64 KB read buffer with a stream: `Tokenizer.feed` takes chunks as they arrive and yields each token as soon as it is complete. The parser's public API is unchanged, so no caller has to move. The one change in behaviour is error reporting — an unterminated string used to throw `UnterminatedString`, and that check is gone." },
    ],
  }, {
    // A lead that writes its sub-agent a brief in parts — where it works, what to read first, what
    // to build — the way leads do, for the viewer that draws each part as what it is.
    on: "Hand over a written brief", emit: [
      { kind: "text", paceMs: 30, text: "One sub-agent, with a brief it can work from." },
      { kind: "call", tool: "realm-agent__agent_start", input: { title: "Fold the report card", goal: [
        "Where you work: `/Users/me/realm-worktrees/viewer` (branch `fix/viewer-readable`, off main). Never touch the primary checkout.",
        "",
        "Read first:",
        "- `design.md` — the source of design judgment; read it completely",
        "- `src/viewer.tsx` — the viewer as it stands",
        "- `src/viewer.test.tsx`",
        "",
        "What to build:",
        "Make the report card fold away. Its head becomes a **disclosure**: a real button with `aria-expanded`, operable from the keyboard, with a calm height animation that respects Reduce motion.",
        "",
        "1. Open by default, so nothing is hidden by surprise.",
        "2. Remember the choice per viewer while the tab is open.",
        "",
        "Proof required:",
        "Unit tests for the toggle, and a screenshot of each face, open and closed.",
      ].join("\n") } },
      { kind: "call", tool: "realm-agent__agent_wait", input: {} },
      { kind: "text", paceMs: 30, text: "The report card folds now." },
    ],
  }, {
    // A sub-agent that comes back with a long report, for the fold that starts such a report closed.
    on: "Hand over a survey of the report surfaces", emit: [
      { kind: "call", tool: "realm-agent__agent_start", input: { title: "Survey the report surfaces", goal: "Survey every surface that shows a sub-agent's report, and say how each one folds." } },
      { kind: "call", tool: "realm-agent__agent_wait", input: {} },
      { kind: "text", paceMs: 30, text: "The survey is in." },
    ],
  }, {
    on: "Survey every surface that shows a sub-agent's report", emit: [
      { kind: "text", paceMs: 10, text: [
        "Every surface that shows a sub-agent's report folds under the same head now.",
        "",
        "## Where a report is shown",
        "",
        "- **The Agents tab's viewer** pins it under the sub-agent's head, capped at most of the panel.",
        "- **The sub-agent opened as a session** draws its last message as the report, under the same head.",
        "- **The lead's transcript** says only that the sub-agent finished; a click opens the viewer.",
        "",
        "## How each one folds",
        "",
        "1. The head is a button with `aria-expanded`, and Enter and Space work it.",
        "2. A short report starts open, because there is nothing to hide.",
        "3. A long one starts closed, its first line beside the name.",
        "4. The choice belongs to the sub-agent, so closing it in one place closes it in the other.",
        "",
        "## Checked",
        "",
        "The viewer and the session pane were opened in both faces, and the fold moves on the size rung and holds still under Reduce motion.",
      ].join("\n") },
    ],
  }, {
    on: "Make the report card fold away", emit: [
      { kind: "tool", name: "Read", input: { file_path: "src/viewer.tsx" }, result: "export function Viewer() { … }" },
      { kind: "text", paceMs: 40, text: "Made the report card fold. Its head is a button with `aria-expanded`; it opens by default, and the tab remembers the choice per sub-agent.\n\n- Enter and Space toggle it, as any button\n- the body folds on the size rung and holds still under Reduce motion\n\n**Six tests pass.**" },
    ],
  }, {
    // Work handed to other models: the Agents tab's "Build with…" message, played the way an
    // orchestrating agent plays it — a word on the split, a real `agent_start` per model through
    // this session's own gateway, one `agent_wait`, and the report. FIRST, because a message that
    // hands over a plan also says "plan", and the first entry to match is the one that plays.
    on: "Build this with", emit: [
      { kind: "text", paceMs: 40, text: "I'll split this: the toggle and its tests go to GPT-6 Luna, and the migration to Fable." },
      { kind: "call", tool: "realm-agent__agent_start", input: { title: "Dark-mode toggle", goal: "Build the dark-mode toggle in Settings ▸ App, with its tests", constraints: { model: "GPT-6 Luna" } } },
      { kind: "call", tool: "realm-agent__agent_start", input: { title: "Theme migration", goal: "Write the migration that stores the theme choice", constraints: { model: "Fable" } } },
      { kind: "call", tool: "realm-agent__agent_wait", input: {} },
      { kind: "text", paceMs: 30, text: "Both sub-agents are done. GPT-6 Luna added the toggle and four tests for it; Fable wrote the migration and tested it against the previous schema. Everything passes." },
    ],
  }, {
    // …and the two sub-agents it starts, each a turn long enough to be watched working, one of them
    // stopping on a permission so the tab has a "Needs you" to show.
    on: "Build the dark-mode toggle", emit: [
      { kind: "text", paceMs: 260, text: "Reading the settings page first, then the theme hook the toggle should call." },
      { kind: "tool", name: "Read", input: { file_path: "apps/desktop/src/renderer/src/panes/settings/AppSettings.tsx" }, result: "export function AppSettings() { … }" },
      { kind: "tool", name: "Edit", input: { file_path: "apps/desktop/src/renderer/src/panes/settings/AppSettings.tsx", old_string: "<ThemePicker />", new_string: "<ThemePicker />\n<DarkModeToggle />" }, result: "Edited" },
      { kind: "tool", name: "Bash", needsPermission: true, input: { command: "pnpm vitest run settings" }, result: "Tests  4 passed (4)" },
      { kind: "text", paceMs: 90, text: "Added the dark-mode toggle to Settings ▸ App, wired to the theme hook, with four tests. All four pass." },
    ],
  }, {
    on: "Write the migration that stores", emit: [
      { kind: "text", paceMs: 320, text: "The choice needs a column of its own, so this is an append-only migration with a fixture test." },
      { kind: "tool", name: "Write", input: { file_path: "apps/server/src/db/migrations.ts", content: "ALTER TABLE spaces ADD COLUMN theme TEXT;" }, result: "Written" },
      { kind: "tool", name: "Bash", input: { command: "pnpm vitest run migrations" }, result: "Tests  12 passed (12)" },
      { kind: "text", paceMs: 110, text: "Wrote the migration and tested it against a fixture of the previous schema. All twelve migration tests pass." },
    ],
  }, {
    // Only the main session orchestrates: a lead hands one task to a sub-agent whose script tries to
    // start a sub-agent of its own, through its own gateway, and is refused there.
    on: "Nest a sub-agent", emit: [
      { kind: "call", tool: "realm-agent__agent_start", input: { goal: "Try to start another agent for the copy pass" } },
      { kind: "call", tool: "realm-agent__agent_wait", input: {} },
      { kind: "text", text: "The sub-agent did the copy pass itself." },
    ],
  }, {
    // A tree three levels deep and eleven sub-agents wide, still working: the Agents tab's nesting and
    // the warning a tree of more than ten draws (subagents-nest-live.mjs). Each lead waits on its own.
    on: "Run the release checks as a tree", emit: [
      { kind: "text", text: "Four checks that do not depend on each other, so four sub-agents." },
      ...["Check the desktop build", "Check the server", "Check the phone app", "Check the site"]
        .map((title) => ({ kind: "call" as const, tool: "realm-agent__agent_start", input: { title, goal: `${title} for the release.` } })),
      { kind: "call", tool: "realm-agent__agent_wait", input: {} },
    ],
  }, {
    on: "Check the desktop build for the release", emit: [
      ...["Build the renderer", "Build main", "Sign the bundle"]
        .map((title) => ({ kind: "call" as const, tool: "realm-agent__agent_start", input: { title, goal: `${title} for the desktop check.` } })),
      { kind: "call", tool: "realm-agent__agent_wait", input: {} },
    ],
  }, {
    on: "Build the renderer for the desktop check", emit: [
      ...["Bundle the styles", "Bundle the scripts"]
        .map((title) => ({ kind: "call" as const, tool: "realm-agent__agent_start", input: { title, goal: `${title} for the renderer build.` } })),
      { kind: "call", tool: "realm-agent__agent_wait", input: {} },
    ],
  }, {
    on: "Check the server for the release", emit: [
      ...["Run the server suite", "Check the migrations"]
        .map((title) => ({ kind: "call" as const, tool: "realm-agent__agent_start", input: { title, goal: `${title} for the server check.` } })),
      { kind: "call", tool: "realm-agent__agent_wait", input: {} },
    ],
  }, ...["Build main for", "Sign the bundle for", "Check the phone app for", "Check the site for", "Bundle the styles for", "Bundle the scripts for",
    "Run the server suite for", "Check the migrations for"].map((on) => ({
    on, emit: [{ kind: "text" as const, paceMs: 4000, text: "Working through it step by step, reading each file it touches before changing anything, and running the checks again at the end so the report says what passed." }],
  })), {
    on: "Try to start another agent", emit: [
      { kind: "call", tool: "realm-agent__agent_start", input: { goal: "Do the copy pass" } },
      { kind: "text", text: "I can't start a sub-agent from here, so I did the copy pass myself." },
    ],
  }, {
    // The Agents tab as an orchestrator: four sub-agents at once, in every state it draws — one asks
    // for a permission, one asks a question, one works for a while, one is done in seconds.
    // A lead that sends its own harness's agents off in the background and ends its turn while they
    // work — the transcript's sub-agent strip, live, then folded once both have stopped.
    on: "Restart the stalled agents", emit: [
      { kind: "text", paceMs: 30, text: "Restarting both from where they stopped, and checking the policies page first." },
      { kind: "tool", name: "Task", input: { description: "Check the policies page", prompt: "Read what the policies page left on disk.", subagent_type: "Explore" }, result: "The page renders; two rules are unsaved." },
      { kind: "background", description: "Teams rule engine", prompt: "Finish the gateway rule engine and run its tests.", runMs: 45_000 },
      { kind: "background", description: "Realmite runner game", prompt: "Pick up the runner game from the game-logic file.", runMs: 60_000 },
      { kind: "text", paceMs: 30, text: "I've restarted both from where they stopped. All the earlier work is saved as WIP commits." },
    ],
  }, {
    on: "Orchestrate the theme work", emit: [
      { kind: "text", paceMs: 40, text: "Four parts that do not depend on each other, so four sub-agents." },
      { kind: "call", tool: "realm-agent__agent_start", input: { goal: "Run the settings test suite and report what fails", constraints: { model: "GPT-6 Luna" } } },
      { kind: "call", tool: "realm-agent__agent_start", input: { goal: "Choose the default theme for new users" } },
      { kind: "call", tool: "realm-agent__agent_start", input: { goal: "Survey every theme hook across the renderer", constraints: { model: "Fable" } } },
      { kind: "call", tool: "realm-agent__agent_start", input: { goal: "Tidy the Settings copy for the theme row" } },
      { kind: "call", tool: "realm-agent__agent_wait", input: {} },
      { kind: "text", paceMs: 30, text: "All four sub-agents reported back." },
    ],
  }, {
    on: "Run the settings test suite", emit: [
      { kind: "tool", name: "Bash", needsPermission: true, input: { command: "pnpm vitest run settings" }, result: "Tests  18 passed (18)" },
      { kind: "text", text: "All eighteen settings tests pass." },
    ],
  }, {
    on: "Choose the default theme", emit: [
      { kind: "tool", name: "AskUserQuestion", needsPermission: true, result: "Answered", input: { questions: [{ question: "Which theme should new users start in?", header: "Theme",
        multiSelect: false, options: [{ label: "System", description: "Follow the Mac" }, { label: "Dark" }, { label: "Light" }] }] } },
      { kind: "text", text: "New users start in the theme you picked." },
    ],
  }, {
    on: "Survey every theme hook", emit: [
      { kind: "tool", name: "Read", input: { file_path: "apps/desktop/src/renderer/src/theme/use-theme.ts" }, result: "export function useTheme() { … }" },
      { kind: "text", paceMs: 900, text: "Reading each pane that reads the theme: the session pane, the browser pane, the documents pane, the settings page, the sidebar, the composer, the terminal, the simulator frame, the code review page, the media viewer, and the quick chat window, noting which ones read the token directly and which go through the hook, so the switch can reach all of them in one place without a reload." },
      { kind: "text", text: "Eleven surfaces read the theme; three bypass the hook." },
    ],
  }, {
    on: "Tidy the Settings copy", emit: [
      { kind: "tool", name: "Edit", input: { file_path: "apps/desktop/src/renderer/src/panes/settings/AppSettings.tsx", old_string: "Colour scheme", new_string: "Theme" }, result: "Edited" },
      { kind: "text", text: "Renamed the row to Theme and shortened its note." },
    ],
  }, {
    // A lead that names nothing, opening its goal with a role the way leads do: the child is named
    // by its task read out of the goal (`taskName`), never by the role.
    on: "Hand it over unnamed", emit: [
      { kind: "call", tool: "realm-agent__agent_start", input: { goal: "You are implementing a feature in the settings page. Add the font-size picker; keep it beside the theme in Settings ▸ App." } },
      { kind: "call", tool: "realm-agent__agent_wait", input: {} },
      { kind: "text", text: "The font-size picker is in." },
    ],
  }, {
    on: "Add the font-size picker", emit: [{ kind: "text", paceMs: 40, text: "Added the font-size picker beside the theme." }],
  }, {
    // An app mention gives the session computer use for that app alone. The scripted agent reaches
    // for it as a real one would — a real call through its gateway, so the scoped grant is the
    // production path — and only to LIST what is running: it clicks nothing, ever.
    on: "what is open in", emit: [
      { kind: "text", text: "Checking what is running, through the computer use that mention gave this session." },
      { kind: "call", tool: "realm-computer__computer_list_apps", input: {} },
    ],
  }, { on: "plan", emit: [
    { kind: "text", text: "Here is how I would go about it." },
    { kind: "plan", planId: "fake-plan", text: "## Rework the mapper\n\n1. Carry the plan as its own event.\n2. Draw it as a plan.", steps: [
      { text: "Carry the plan as its own event", status: "in_progress" }, { text: "Draw it as a plan", status: "pending" }] },
    { kind: "plan", planId: "fake-plan", text: "## Rework the mapper\n\n1. Carry the plan as its own event.\n2. Draw it as a plan.", steps: [
      { text: "Carry the plan as its own event", status: "completed" }, { text: "Draw it as a plan", status: "in_progress" }] },
  ] }, {
    on: "todos", emit: [{ kind: "tool", name: "TodoWrite", result: "Todos have been modified successfully", input: { todos: [
      { content: "Carry the plan as its own event", status: "completed", activeForm: "Carrying the plan as its own event" },
      { content: "Draw it as a plan", status: "in_progress", activeForm: "Drawing it as a plan" },
      { content: "Test it", status: "pending", activeForm: "Testing it" }] } }],
  }, {
    on: "all done", emit: [{ kind: "tool", name: "TodoWrite", result: "Todos have been modified successfully", input: { todos: [
      { content: "Carry the plan as its own event", status: "completed", activeForm: "Carrying the plan as its own event" },
      { content: "Draw it as a plan", status: "completed", activeForm: "Drawing it as a plan" },
      { content: "Test it", status: "completed", activeForm: "Testing it" }] } }],
  }, {
    // Failover's surfaces are the same kind of thing as the plan card above: they exist for one
    // event type each, and without a scripted failure the fake agent can never reach them. The
    // message is the real Claude wording, so what this drives is the real classifier and not a
    // special case — a space with a chain hands over, one without says why it could not.
    on: "hit the limit", emit: [{ kind: "throw", message: "Claude AI usage limit reached|1788555903" }],
  }, {
    // The question card, for the same reason as the plan card: it renders for one tool only, and the
    // three shapes a question can take are not reachable from a real agent on demand. One card,
    // paged: options with free text, options without it, and a free-text answer meant to stay unread.
    on: "ask me", emit: [{ kind: "tool", name: "AskUserQuestion", needsPermission: true, result: "Answered", input: { questions: [
      { question: "Which database should this use?", header: "Database", multiSelect: false,
        options: [{ label: "Postgres", description: "Relational, boring, correct" }, { label: "SQLite", description: "Local, zero-ops" }] },
      { question: "Which region should it deploy to?", header: "Region", multiSelect: false, allowOther: false,
        options: [{ label: "us-east-1" }, { label: "eu-west-1" }] },
      { question: "Paste the deploy token.", header: "Token", multiSelect: false, secret: true, options: [] },
    ] } }],
  }, {
    // `realm-ui`'s card, called for real through this session's gateway the way an agent calls it. The
    // fields only Realm can fill have nothing else to pose for: pictures resolved in the workspace (the
    // live check writes `mockups/*.png` into the space's folder), a model per plan step from the
    // catalog, and a file, a branch, a time and a masked token in one card.
    on: "ask with pictures", emit: [{ kind: "call", tool: "realm-ui__ui_ask", input: { questions: [
      { id: "look", prompt: "Which look should the settings page take?", header: "Design", kind: "choice", options: [
        { label: "Calm", description: "Hairlines and quiet ink", image: "mockups/calm.png" },
        { label: "Bold", description: "Big type, strong contrast", image: "mockups/bold.png" },
        { label: "Dense", description: "Everything on one screen", image: "mockups/dense.png" }] },
      { id: "extras", prompt: "What should ship with it?", header: "Scope", kind: "multi", options: [
        { label: "Keyboard shortcuts" }, { label: "A preview of the dark face" }, { label: "Export settings" }] },
    ] } }],
  }, {
    on: "ask who builds", emit: [
      { kind: "text", text: "The plan has three steps. Pick who builds each one, and I'll start the sub-agents on those models." },
      { kind: "call", tool: "realm-ui__ui_ask", input: { questions: [{ id: "builders", prompt: "Who builds each step?", header: "Plan", kind: "model",
        rows: ["Write the migration that stores the theme", "Add the toggle to Settings ▸ App", "Write the tests for both"] }] } },
    ],
  }, {
    on: "ask about the release", emit: [{ kind: "call", tool: "realm-ui__ui_ask", input: { message: "A few things before I cut the release.", questions: [
      { id: "changelog", prompt: "Which file holds the changelog?", kind: "file" },
      { id: "base", prompt: "Which branch should the release go on?", kind: "branch" },
      { id: "when", prompt: "When should it go out?", kind: "time" },
      { id: "token", prompt: "Paste the deploy token.", header: "Token", kind: "text", secret: true },
    ] } }],
  }, {
    // An MCP server's own questions, asked mid-call through the hub: the live check connects
    // `mcp/fixtures/elicit-stdio.mjs` as a Connection named "Linear", whose tools ask with a form, a
    // page to open, and a form asking for a key that Realm must decline.
    on: "file the Linear issue", emit: [{ kind: "call", tool: "Linear__create_issue", input: { title: "Dark mode toggle" } }],
  }, {
    on: "connect Linear", emit: [{ kind: "call", tool: "Linear__connect_workspace", input: {} }],
  }, {
    on: "set the Linear key", emit: [{ kind: "call", tool: "Linear__set_api_key", input: {} }],
  }, {
    // MCP Apps: the views fixture (`mcp/fixtures/apps-stdio.mjs`) connected as "Charts". A chart the
    // server draws in a view of its own, a view that tries its own sandbox, and a tool with no view.
    on: "chart the bundle sizes", emit: [
      { kind: "text", text: "Here are the bundle sizes for the last six releases." },
      { kind: "call", tool: "Charts__show_chart", input: { title: "Bundle size by release", unit: "KB", labels: ["1.2", "1.3", "1.4", "1.5", "1.6", "2.0"], values: [412, 438, 451, 497, 523, 488] } },
      { kind: "text", text: "2.0 is the first release in a year to come in smaller than the one before it." },
    ],
  }, {
    on: "probe the view sandbox", emit: [{ kind: "call", tool: "Charts__probe_sandbox", input: {} }],
  }, {
    on: "add the numbers", emit: [{ kind: "call", tool: "Charts__plain_sum", input: { values: [412, 438, 451] } }],
  }, {
    // The fallback, which is the half of the gate worth being able to see: a question offering
    // neither an option nor free text cannot be answered, so it must arrive as an ordinary
    // permission rather than as a card with no row on it.
    on: "unanswerable", emit: [{ kind: "tool", name: "AskUserQuestion", needsPermission: true, result: "Answered",
      input: { questions: [{ question: "Unanswerable?", header: "None", multiSelect: false, allowOther: false, options: [] }] } }],
  }, {
    // Its milder sibling, for the retry line: a dropped socket, which never moves the session.
    on: "drop the socket", emit: [{ kind: "throw", message: "read ECONNRESET" }],
  }, {
    // A permission the agent HOLDS open. `needsPermission` blocks the adapter until a decision
    // arrives, which makes this the only state a fake session can be parked in and looked at:
    // everything else this agent reaches settles in milliseconds, and a failed spawn ends the
    // session rather than failing it. The surfaces that need a session stopped mid-air — the
    // permission card, the sidebar's blocked mark, Needs you — have nothing else to pose for.
    on: "ask me", emit: [{ kind: "tool", name: "Bash", input: { command: "rm -rf build" }, needsPermission: true, result: "removed" }],
  }, {
    // A question on the permission channel, held open the same way. Claude asks through
    // `AskUserQuestion`, which Realm draws as the question it is — options and a field for an answer
    // of your own — rather than as Allow / Deny, and nothing else this agent says can pose one.
    on: "ask a question", emit: [{ kind: "tool", name: "AskUserQuestion", needsPermission: true, result: "answered", input: { questions: [{
      question: "Which branch should this go on?", header: "Base", multiSelect: false,
      options: [{ label: "main", description: "What ships next" }, { label: "integration/v0.6", description: "The release line" }] }] } }],
  }, {
    // An answer that streams at a real agent's pace, a word at a time. Everything above lands in one
    // burst, and the prose's arrival fade has nothing to show on a message that arrives all at once.
    on: "stream slowly", emit: [{ kind: "text", paceMs: 45, text: "The mapper reads each **SDK message** once and hands back Realm's own events, so nothing downstream ever sees the wire.\n\n"
      + "Three things change in this pass:\n\n1. Plans travel as their own event.\n2. A revision replaces the card in place.\n3. `apps/server/src/sessions/service.ts` persists both.\n\n"
      + "Nothing else moves, and the transcript you already have reads exactly as it did." }],
  },
  // The chart, diagram and comparison blocks an agent writes, which nothing else here can draw.
  ...FAKE_BLOCK_SCRIPT, ...FAKE_FILE_SCRIPT, {
    // A turn held mid-flight for well over a minute, a word every two seconds. Everything above
    // settles in a burst or a few seconds, and the surfaces that show a session WORKING — its row's
    // mark, here or in another room — have nothing else to pose for long enough to be measured.
    on: "keep working", emit: [{ kind: "text", paceMs: 2000, text: "Reading the mapper first, then the reducer that folds its events, then every place the "
      + "sidebar draws a session, so the marks agree wherever a session is shown. After that the tests for each, one "
      + "at a time, and the live check last, because it is the only one that can see the paint." }],
  }, {
    // A turn that really edits a checkout, so the surfaces that exist only for one — the turn's
    // checkpoint and its measurement, the "Edited N files" card, Review, Undo, a file named in the
    // prose — have something true to show. The edits land in the session's own directory and expect
    // the two files `transcript-live.mjs` seeds there; anywhere else they fail, as a real edit would.
    on: "fix the org access", emit: [
      { kind: "tool", name: "Read", input: { file_path: "web/lib/orgs.ts" }, result: "export async function getOrgMembership(…)" },
      { kind: "tool", name: "Edit", apply: true, result: "The file web/lib/orgs.ts has been updated.", input: { file_path: "web/lib/orgs.ts",
        old_string: "  const rows = await db.select().from(organizationMember)\n    .where(and(eq(organizationMember.organizationId, orgId), eq(organizationMember.userId, userId)));\n",
        new_string: "  // Only the stable columns access checks read. The invite metadata beside them\n"
          + "  // drifts between environments, and selecting it is what crashed the layout.\n"
          + "  const rows = await db\n    .select({\n      id: organizationMember.id,\n      organizationId: organizationMember.organizationId,\n"
          + "      userId: organizationMember.userId,\n      role: organizationMember.role,\n    })\n    .from(organizationMember)\n"
          + "    .where(and(\n      eq(organizationMember.organizationId, orgId),\n      eq(organizationMember.userId, userId),\n    ));\n"
          + "  // The invite fields are filled in memory, where an older row cannot crash the read.\n"
          + "  for (const row of rows) withInviteDefaults(row);\n  if (rows.length === 0) return null;\n" } },
      { kind: "tool", name: "Edit", apply: true, result: "The file has been updated.", input: { file_path: "web/lib/agent/chat-runtime/compaction/auto-compact.ts",
        old_string: "export function shouldCompact(tokens: number, limit: number) {\n",
        new_string: "export function shouldCompact(tokens: number, limit: number): boolean {\n  // Kept total for the tests that pass a zero limit.\n  if (limit <= 0) return false;\n" } },
      { kind: "tool", name: "Bash", input: { command: "npx tsc --noEmit --pretty false" }, result: "" },
      { kind: "text", paceMs: 20, text: "Fixed the org access crash path.\n\n"
        + "The important change is in web/lib/orgs.ts (line 83): `getOrgMembership()` now selects only the stable fields it actually needs for access checks: `id`, `organizationId`, `userId`, and `role`. "
        + "It then normalizes the unused invite metadata fields in memory. That avoids the layout crashing on environments where `organization_member` invite columns are out of sync or otherwise fragile.\n\n"
        + "I also kept the earlier compaction helper type-compatible with its tests in `auto-compact.ts:67`, since full TypeScript caught that while verifying.\n\n"
        + "Verified:\n\n- Reproduced `getOrgMembership()` / `canAccessProject()` with the exact org, user, and project IDs from your error: passes\n"
        + "- `npx eslint lib/orgs.ts lib/agent/chat-runtime/compaction/auto-compact.ts --max-warnings=0`: passes\n"
        + "- `npx tsc --noEmit --pretty false`: passes\n- `npm run build`: passes" },
    ],
  }, {
    // A task scheduled from a conversation, through `realm-schedule` and the gateway the way a real
    // agent reaches it. Nothing else this agent says calls a Realm tool, and a task that only ever
    // came from the modal would never show whether the two paths land as one row.
    on: "schedule the weekly review", emit: [
      { kind: "call", tool: "realm-schedule__schedule_create", input: { title: "Weekly review", cron: "0 16 * * 5",
        goal: "Look back over this week in this space: list its sessions with agent_peers and its commits with git log, then write a short status update — what shipped, what is in progress, what is blocked." } },
      { kind: "text", text: "Done — \"Weekly review\" runs every Friday at 4:00 PM, starting this week." },
    ],
  }, {
    // An answer in a board's comment thread through `realm-canvas`, as an agent answers one, so
    // canvas-comments-live.mjs sees the unread dot an agent's reply puts on the person's pin.
    on: "answer the board comment", emit: [
      { kind: "call", tool: "realm-canvas__comment_reply", input: { board: "boards/comments.board", thread: "c0ffee01", text: "Changed it to \"Hold to record a note\"." } },
      { kind: "text", text: "Answered on the board." },
    ],
  }, {
    // A fact saved to the profile's memory repo through `realm-memory`, as an agent in any engine
    // saves one — so the memory row's last commit and its Recent memories have a real one to show.
    on: "remember I prefer tabs", emit: [
      { kind: "call", tool: "realm-memory__memory_save", input: { entry: "Prefers tabs over spaces" } },
      { kind: "text", text: "Saved to your memory repo: you prefer tabs over spaces." },
    ],
  }, {
    // A turn that leaves files behind — a note and a script written, the README edited — so the
    // documents pane beside the session has its own files to list. The tool calls are what the
    // Library's index records; the paths are relative, as an agent names files in its own checkout.
    on: "Draft the launch notes", emit: [
      { kind: "text", paceMs: 30, text: "I'll put the launch plan in a note, and sketch the greeting as a script." },
      { kind: "tool", name: "Write", input: { file_path: "notes/launch-plan.md", content: "# Launch plan\n\n- Friday: pricing page goes live\n- Monday: the announcement\n" }, result: "File created successfully at: notes/launch-plan.md" },
      { kind: "tool", name: "Write", input: { file_path: "scripts/greet.ts", content: "export function greet(name: string): string {\n  return `Welcome to the launch, ${name}.`;\n}\n" }, result: "File created successfully at: scripts/greet.ts" },
      { kind: "tool", name: "Edit", input: { file_path: "README.md", old_string: "# yooo\n", new_string: "# yooo\n\nLaunching on Friday.\n" }, result: "The file README.md has been updated." },
      { kind: "text", paceMs: 30, text: "Wrote the launch plan and the greeting script, and put the launch date in the README." },
    ],
  }, {
    // A change asked for from the media viewer's prompter: a command that writes the new version — a
    // Bash call, which the Library's index cannot see — and an answer naming it, which is what the
    // viewer finds and puts on its stage. The fake runs nothing, so a live check puts the file there.
    on: "Make the sky warmer", emit: [
      { kind: "tool", name: "Bash", input: { command: "magick hero.png -modulate 100,112,94 hero-warm.png", description: "Warm the sky" }, result: "" },
      { kind: "text", paceMs: 30, text: "Warmed the sky and left the ridge as it was. The new version is `hero-warm.png`, beside the original." },
    ],
  }, {
    // A deck composed into ANOTHER space's folder by a shell command, the way the Versed slideshow was
    // made: no write tool names a slide, so only the settle's sweep (sessions/turn-media.ts) finds it.
    // Held on its permission, so a live check can put the slide on disk while the turn is open.
    on: "Compose the deck", emit: [
      { kind: "tool", name: "Bash", input: { command: "cd ../versed/content/decks && node compose.mjs deck v1", description: "Compose the slides" }, needsPermission: true, result: "deck/v1/01.png 1080x1920" },
      { kind: "text", paceMs: 30, text: "Composed the first slide of the deck." },
    ],
  }, {
    // A sub-agent that asks before it acts, so its cards reach its lead (`agent_reply`). It runs in
    // Ask each time under its lead, and asks for a command and a choice of folder.
    on: "Hand over a task that asks first", emit: [
      { kind: "call", tool: "realm-agent__agent_start", input: { title: "List the repo", goal: "List the repo, asking first.", constraints: { permissionMode: "default" } } },
      { kind: "text", text: "Started it. It asks before it lists." },
    ],
  }, {
    on: "List the repo, asking first.", emit: [
      { kind: "tool", name: "Bash", input: { command: "ls", description: "List the repo" }, needsPermission: true, result: "README.md\ndocs\nsrc" },
      { kind: "tool", name: "AskUserQuestion", needsPermission: true, result: "src",
        input: { questions: [{ question: "Which folder should I start in?", header: "Folder", options: [{ label: "src", description: "The code" }, { label: "docs", description: "The pages" }], multiSelect: false }] } },
      { kind: "text", text: "Listed the repo, starting in src." },
    ],
  }, {
    // The live check hands the card's ids in the message, as `{"handle": …, "requestId": …}`.
    on: "Answer the sub-agent's card", emit: [{ kind: "call", tool: "realm-agent__agent_reply", input: {}, argsFromMessage: true }],
  }] });
  /* The fake behind real agents' NAMES, for a live check that has to show work handed across
     harnesses — a sub-agent on the real Codex would be a billed turn. Named kinds only, and only with
     the fake on: each probes as that harness with a scripted catalog and runs the script above. */
  if (process.env.REALM_ENABLE_FAKE_AGENT === "1" && reg.fake) {
    // Codex's levels as its models_cache.json listed them on 2026-12-01: Luna stops at max, and the
    // other two go on to ultra.
    const upToMax = ["low", "medium", "high", "xhigh", "max"];
    const catalogs: Partial<Record<AgentKind, AgentModel[] | null>> = {
      claude: null,
      codex: [{ id: "gpt-6-luna", label: "GPT-6 Luna", efforts: upToMax, defaultEffort: "medium" },
        { id: "gpt-6-astra", label: "GPT-6 Astra", efforts: [...upToMax, "ultra"], defaultEffort: "low" },
        { id: "gpt-5.6-sol", label: "GPT-5.6 Sol", efforts: [...upToMax, "ultra"], defaultEffort: "medium" }],
    };
    for (const kind of (process.env.REALM_FAKE_STANDS_IN ?? "").split(",").map((k) => k.trim()) as AgentKind[]) {
      // Claude's stand-in answers about Ultra as Claude Code 2.1.333 did on 2026-12-01: Haiku 4.5
      // cannot run it, and the other models Realm lists can.
      if (kind in catalogs) reg[kind] = fakeStandIn(reg.fake as FakeAdapter, kind, catalogs[kind] ?? null,
        kind === "claude" ? (model) => model !== "claude-haiku-4-5" : undefined);
    }
  }
  return reg;
}

/** `claudeDir` overrides where MemoryService reads user-level Claude files (`~/.claude` otherwise) —
 *  for tests and live checks, which must never depend on (or expose) the real user's memory files.
 *  `userHome` and `codexHome` are the same seam for SkillsService's user-level skill directories.
 *  Both default to `home`, so a test or live check that does not name them scans its own scratch
 *  home and never the machine's — `main.ts` is the only caller that passes the real one. */
export async function createApp(opts: { home: string; port: number; adapters?: AdapterRegistry; claudeDir?: string; userHome?: string; codexHome?: string;
  /** Where every agent CLI is kept so `close` can end it. The server's own registry unless a test passes one. */
  agentChildren?: AgentChildren;
  /** Called when a drain is accepted, so the caller can record it outside this process — `main.ts`
   *  rewrites the state file, which is what makes a mid-drain launcher wait rather than adopt. */
  onDraining?: () => void;
  /** Where a memory repo goes when Realm's home is inside a space's folder. Unset, it is the app's
   *  Application Support folder under `userHome` — and nowhere at all when no `userHome` is named. */
  memoryFallbackRoot?: string;
  /** Where computers' SSH keys and access tokens are kept: the login Keychain, which only `main.ts`
   *  names. Unset, tokens stay in the home's 0600 file and no SSH key can be used, so a test never
   *  reaches the real Keychain. */
  computerSecrets?: SecretStore;
  /** A live check's fake Figma (`canvas/figma/fake-figma.ts`), which only `main.ts` names. */
  fakeFigma?: FakeFigma | null;
  /** Memory on by default: every profile that has never had a memory repo gets one, at boot and when
   *  it is made. Only `main.ts` turns it on; a test or a script starts every profile with none. */
  memoryRepoByDefault?: boolean;
  /** Where the Claude memory brought into space folders is passed over as a test run's. A test names
   *  its own; the app takes this Mac's temporary folders. */
  claudeTemporaryRoots?: readonly string[];
  /** The RPC token every client must offer as its `realm.<token>` subprotocol. Undefined leaves the
   *  socket open to anything on loopback, which is what the suite's several hundred `createApp` calls
   *  want — production mints one in `main.ts` and writes it to the 0600 state file. */
  token?: string;
  /** The `realm` CLI's token, written to `daemon.json`: it opens only the CLI's own methods. */
  cliToken?: string;
  /** Who started this server, which decides whether the CLI's token may accept a phone. `main.ts`
   *  says `app` when its token came over the spawn pipe; unset is `app`, the stricter. */
  owner?: ServerOwner;
  /** W5 test/live-check knobs for the browser-agent registry: `fallbackKind` (default claude) is the
   *  child agent when the parent's kind has no skills-injection route; `timeouts` shrinks the settle
   *  budget so suites don't wait minutes. Production callers pass neither. */
  browserAgent?: { fallbackKind?: import("@realm/contracts").AgentKind; timeouts?: { baseMs: number; perActMs: number; pollMs: number } };
  /** Plan 13 W1: the same knobs for `agent_run`. `fallbackKind` falls back to `browserAgent`'s when
   *  unset (test harnesses configure the fake once); `timeouts` shrinks the settle budget. */
  agentRun?: { fallbackKind?: import("@realm/contracts").AgentKind; timeouts?: { baseMs: number; perTurnMs: number; pollMs: number; graceMs?: number }; maxDepth?: number; atOnce?: number };
  /** How long a sub-agent's cards are gathered before an idle lead is told (2 s), shortened by suites. */
  childRequests?: { batchMs?: number };
  /** How long a teammate's clock turn may run before it is stopped (`TEAMMATE_CLOCK_TURN_MS`), shortened by suites. */
  teammates?: { clockTurnMs?: number; idleCompactMs?: number; boardGatherMs?: number };
  /** How long the quick chat's spare engine waits before it is stopped (`QUICK_CHAT_WARM_MS`), shortened by suites. */
  quickChat?: { warmMs?: number };
  /** Plan 13 W3: the same knobs for the reviewer recipe. `fallbackKind` (the reviewer's kind when the
   *  requester's has no read-only plan mode, or the user clicked) falls back to `agentRun`'s, then
   *  `browserAgent`'s. */
  review?: { fallbackKind?: import("@realm/contracts").AgentKind; timeouts?: { budgetMs: number; pollMs: number } };
  /** Plan 20's interjection: only timeouts, because an ask spawns nothing and so has no kind to fall
   *  back to. The behaviour suite needs sub-second budgets to exercise the timeout path. */
  ask?: { timeouts?: { budgetMs: number; pollMs: number } };
  /** The Code Review page's `gh`: the command to run, and the reviewer's settle budget. Only
   *  `main.ts` names the real one; left out, the page reads "not installed" and nothing is spawned —
   *  which is what keeps every suite that builds an app away from GitHub. A live check passes a fake. */
  codeReview?: { gh?: string; timeouts?: { budgetMs: number; pollMs: number } };
  /** CLI manager knobs, injected for the same reason `titleGenerator` is omitted: a suite must never
   *  reach a package registry, and it must read a PATH the test built rather than the developer's own
   *  machine. Production callers pass neither and get the process environment and real fetch. */
  cli?: { fetchImpl?: typeof fetch; env?: NodeJS.ProcessEnv; spawnImpl?: typeof import("node:child_process").spawn; download?: CodexDownloader; platform?: string; arch?: string };
  /** The simulator service's CLI seams, for a suite whose simulator tools must reach a device list or
   *  a stream without the developer's own Xcode — and the input socket, so a tap in a suite is
   *  recorded rather than sent to whatever serve-sim this Mac is running. Production callers pass
   *  none and get the real `xcrun simctl`, `serve-sim`, adb and socket. */
  simulator?: Pick<import("./simulators/service").SimulatorServiceDeps, "simctl" | "serveSim" | "android" | "inputChannel" | "physical">;
  /** Real iPhones and iPads — devicectl, usbmuxd and Realm's test runner (`simulators/physical.ts`).
   *  Only `main.ts` passes it: every other `createApp` is a test or a script, and nothing but the real
   *  server may list a phone, build for one or run anything on it. `onExit` is how a runner that
   *  stopped by itself reaches the panes showing it; `onPicture`, how a phone's picture turning into
   *  live video or back into screenshots does. */
  physicalDevices?: (
    onExit: (udid: string, error: import("./simulators/device-runner").RunnerError) => void,
    onPicture: (udid: string, stills: import("./simulators/phone-video").VideoStop | null) => void,
  ) => import("./simulators/service").SimulatorServiceDeps["physical"];
  /** Whether this Mac can run a simulator — the answer behind the simulator tools, the preamble's
   *  paragraph about them and their settings row. `main.ts` passes the real probe
   *  (`toolchainAvailable`); left out, nothing is probed and the answer stays "not known", so a suite
   *  of apps spawns no `xcrun` and behaves the same with or without Xcode. A test that needs an
   *  answer passes one. */
  simulatorToolchain?: () => Promise<boolean>;
  /** Upgrades a session's heuristic first-line title to a short model-written summary in the
   *  background (`SessionService.upgradeTitle`). A real, billed LLM call per session — omitted here
   *  on purpose so tests and live-check scripts never make one; the real server process (`main.ts`)
   *  passes `generateSessionTitle`. */
  titleGenerator?: (text: string) => Promise<string>;
  /** A meeting's live answers. Unset, `meetings.answer` says they are not available. */
  liveAnswers?: LiveAnswerModel;
  /** One call answering BOTH of a settle's model-written fields — the summary and the prompter's
   *  hint. Omitted on any build that must not make a billed call: without it the panes show the
   *  derived line and the prompter keeps its deterministic ladder. */
  summaryGenerator?: (input: { asked: string; transcript: string; facts: string })
    => Promise<{ summary: string; hint: string | null }>;
  /** Asking the CLIs about accounts, signing one out, and where the CLIs keep their own folders
   *  (`machineAccounts`). Only `main.ts` passes them: every other `createApp` is a test or a script,
   *  which must never run a CLI against the machine's own logins, so its accounts are never asked. */
  accounts?: Partial<Pick<AccountsDeps, "probe" | "logout" | "defaults">>;
  /** The hand-off note a switch of agents writes (`sessions/handover.ts`). Omitted for the same
   *  reason: without it a switch carries the conversation verbatim. */
  handoffGenerator?: HandoffNotesGenerator;
  /** Realm learning from quiet sessions for memory, and tidying what it keeps. `extract` and `tidy` are
   *  the billed calls, omitted for `titleGenerator`'s reason: only `main.ts` passes them, and not in a
   *  harness. `sink` stands in for the memory repo's helpers and `idleMs` for the quiet spell, for a test. */
  memoryLearning?: {
    extract?: (input: MemoryExtractionInput) => Promise<string>; tidy?: (input: MemoryTidyInput) => Promise<string>;
    sink?: MemorySink; idleMs?: number;
  };
  /** Plan 22: where Plynn's meeting exports are read from. Tests point this at a fixture; production
   *  leaves it unset for `~/Library/Application Support/Plynn/Meetings`. */
  plynnMeetingsDir?: string;
  /** The machine half of Laya — interpreter search, the venv and its install, the `laya-serve`
   *  process. `main.ts` passes the real one (`realLayaRuntime`); left out, the service reports Laya
   *  unavailable and nothing is ever looked for, installed or spawned — so no app a test builds runs
   *  Python. A test that needs a runtime hands in a fake. */
  laya?: LayaRuntime;
  /** The Mac's memory pressure and free disk as a training run reads them (`machineState`); left
   *  out, the real ones. A test hands in a Mac short of memory. */
  layaMachine?: () => Promise<import("./laya/training").MachineState>;
  /** The machine half of running notebooks: binary search, the uv install, Jupyter Server processes.
   *  Only `main.ts` passes the real one (`realNotebookMachine`); left out, `notebooks.*` answers that
   *  this build runs no notebooks, so no app a test builds starts Python. */
  notebooks?: NotebookMachine;
  /** Realm Mobile (Plan 28). `defaultRelay` is the relay dialled when the `remote.relay` setting names
   *  none; only `main.ts` passes the real one, so no app a test builds reaches a relay it did not name.
   *  The rest are test knobs: development builds' `debug.report`, the pairing link's scheme, the
   *  pairing window's life, and the push hold-back. */
  remote?: { defaultRelay?: string; dev?: boolean; linkBase?: string; pairTtlMs?: number; pushHoldMs?: number; holdAwake?: HoldAwake | null; homeKey?: HomeKey | null };
  /** Laya installs itself once there is a moment for it (`LayaService`'s auto-install). Only `main.ts`
   *  turns this on, and not in a harness: an app a test or a live check builds never downloads. */
  layaAutoInstall?: boolean;
  /** The gcloud that cloud machines are made through. Absent, the user's own `gcloud` on the PATH. */
  gcloud?: Gcloud;
  /** How Realm reaches a computer over SSH: the shell setup runs in, the `ssh -L` a tunnel spawns, and
   *  whether a made machine's port 22 answers. Absent, /usr/bin/ssh and a real TCP connect. */
  ssh?: { shell(hostId: string): Promise<Shell>; spawn: NonNullable<TunnelOptions["spawn"]>; answers(target: SshTarget): Promise<boolean> };
  /** The aws CLI that EC2 machines are made through. Absent, the user's own `aws` on the PATH. */
  aws?: Aws;
  /** The az CLI that Azure machines are made through. Absent, the user's own `az` on the PATH. */
  az?: Az;
  /** The Blaxel sign-in and API cloud sandboxes are made through. Absent, the user's own bl sign-in. */
  blaxel?: { auth: BlaxelAuth; workspace: () => string | null; http?: typeof fetch };
  /** A second listener, for clients on other machines (`realm serve --listen`). Absent, the server
   *  listens on loopback only, as it always has. */
  access?: AccessOptions;
  /** Stop when idle (`computers/idle-stop.ts`), which watches only on a Linux computer serving others
   *  (`access`). A test hands in its own poweroff, tick and clock, and gets the watcher anywhere. */
  idleStop?: { poweroff?: () => Promise<void>; tickMs?: number; now?: () => number };
  /** How long `HostRouter` keeps a computer's link open once nothing needs it. A test shortens it. */
  hostLinkIdleMs?: number;
  /** What Settings ▸ Storage reads beyond the home: the `diskusage` helper (null measures allocation
   *  instead), and Chromium's user data folder, whose partitions are the browser row. Only `main.ts`
   *  passes them, from what the app handed over. */
  storage?: { diskUsageBin?: string | null; browserDataDir?: string | null };
  /** How the resource report reads this machine. Only `main.ts` passes the real one
   *  (`realMachineProbe`); left out, the machine reads as empty and says nothing about its memory, so a
   *  suite never measures the Mac it runs on. A test that needs a machine hands in a fake table. */
  resources?: { probe?: MachineProbe };
}): Promise<App> {
  // A listener the rules refuse, or a certificate that cannot be read, stops the boot before anything
  // is opened: there is no half-started server to tidy up, and the person reads the reason first.
  if (opts.access) {
    checkListen(opts.access.listen);
    if (opts.access.listen.tls) readTls(opts.access.listen.tls);
  }
  const db = openDatabase(dbPath(opts.home));
  const profiles = new ProfilesStore(db);
  // First boot: without a profile the New Space sheet is a dead end (spaces require one), so seed a
  // default. Only when the table is empty — reboots and user-created profiles are left alone.
  if (profiles.list().length === 0) profiles.create({ name: "Personal", icon: "user", color: "#6b7280" });
  const rpc = new RpcServer();
  const spaces = new SpacesStore(db, opts.home);
  const iconAssets = new IconAssetsStore(db);
  const iconGeneration = new IconGenerationService(iconAssets);
  const items = new ItemsStore(db);
  const projects = new ProjectsStore(db);
  const environments = new EnvironmentsStore(db);
  const ports = new PortAllocator(db);
  // Worktrees live under the Realm home, which is also the boundary WorktreeService refuses to
  // remove outside of — so it is given the home rather than deriving one.
  const worktrees = new WorktreeService(opts.home);
  const sessionsStore = new SessionsStore(db);
  recoverSessionImports(db, sessionsStore);
  const settings = new SettingsStore(db);
  const gcloudCli = opts.gcloud ?? gcloud;
  const gcp = new GcpProvider(gcloudCli, () => { const p = settings.get(GCP_PROJECT_KEY); return typeof p === "string" ? p : null; });
  const cloudHosts = new CloudHostsStore(db);
  const awsCli = opts.aws ?? aws;
  const ec2 = new AwsProvider(awsCli);
  const azCli = opts.az ?? az;
  const azure = new AzureProvider(azCli, () => { const s = settings.get(AZURE_SUBSCRIPTION_KEY); return typeof s === "string" ? s : null; }, {
    rowOf: (ref): { id: string } | null => cloudHostService.rowOf(ref),
    log: (hostId, line) => computerLog.write(hostId, line),
  });
  const blaxelWorkspaceOf = opts.blaxel?.workspace ?? (() => blaxelWorkspace());
  const blaxel = new BlaxelProvider(opts.blaxel?.auth ?? blaxelAuth(bl), opts.blaxel?.http);
  const disconnectedAccounts = new DisconnectedAccounts(settings);
  const cloudSpend = new CloudSpendService({ settings, realmHome: opts.home, disconnected: (provider, account) => disconnectedAccounts.has(provider, account) });
  const cloudAccounts = new CloudAccounts({ home: opts.home, settings });
  const storedProvider = (accountId: string) => {
    const account = cloudAccounts.get(accountId);
    return account ? cloudAccounts.provider(account) : undefined;
  };
  // A live check names the providers it wants stood in for by machines that make and bill nothing.
  const fakeCloud = fakeCloudProviders(process.env);
  const standIn = <P extends CloudProvider>(id: string, real: P): CloudProvider => (fakeCloud.has(id) ? fakeProvider(id, process.env.REALM_FAKE_CLOUD_TROUBLE) : real);
  const cloudProviders = new CloudProviders(cloudDrivers({ gcp: standIn("gcp", gcp), aws: standIn("aws", ec2), blaxel: standIn("blaxel", blaxel), azure: standIn("azure", azure) }, storedProvider));
  // Without a Keychain there is no key to make, so a machine is made as before and not set up.
  const cloudHostService = new CloudHostService(cloudHosts, cloudProviders, undefined, undefined, opts.computerSecrets ? {
    key: (hostId) => makeSshKey(hostId, opts.computerSecrets!),
    made: (hostId) => { setupRunner.start(hostId, "machine"); },
  } : null);
  const cloud = new CloudService({
    gcloud: gcloudCli, aws: awsCli, az: azCli, settings, gcp, ec2, blaxel, blaxelWorkspace: blaxelWorkspaceOf, disconnected: disconnectedAccounts,
    accounts: cloudAccounts,
    realmKey: (provider) => cloudSpend.hasRealmKey(provider),
    keyName: (provider) => cloudSpend.service(provider),
    deleteRealmKey: (provider) => cloudSpend.disconnect(provider),
    standIn: (provider) => fakeCloud.has(provider),
    hosts: cloudHostService,
    setup: (hostId) => computerSetup.setup(hostId).state,
    // A dial that fails starts realm serve again in a sandbox that lost it to a restart.
    realmAnswers: (hostId) => callComputer(hostId, "system.info").then(() => true, () => false),
  });
  const computerSecrets = opts.computerSecrets ?? null;
  const hostTokens = new HostTokens(new TokenFile(opts.home), computerSecrets);
  hostTokens.load(cloudHosts.ids())
    .catch((e: Error) => console.error(`[hosts] could not move host-tokens.json into the Keychain: ${e.message}`));
  const sshAgent = new SshAgent(join(opts.home, "run"), computerSecrets);
  const knownHosts = new KnownHosts(join(opts.home, "ssh"));
  const userSshConfig = join(opts.userHome ?? homedir(), ".ssh", "config");
  const sshLink = async (hostId: string, target: SshTarget): Promise<SshLink> => ({
    hostId, route: await sshRoute(target, userSshConfig),
    identityFile: await sshAgent.add(hostId), agentSocket: sshAgent.socket, knownHosts: knownHosts.file,
  });
  /** The person's own login to a computer they have, as their ssh would offer it. */
  const ownLink = async (hostId: string, target: SshTarget): Promise<SshLink> => ({
    hostId, route: await sshRoute(target, userSshConfig), identityFile: "", agentSocket: sshAgent.socket, knownHosts: knownHosts.file, own: await ownIdentity(target, userSshConfig),
  });
  /** A made machine's address as its provider says now, recorded when a restart changed it. Null for a
   *  computer the person has, a provider Realm does not log in to, or one that cannot be asked now, when
   *  the address on record is tried. */
  const machineTarget = async (hostId: string): Promise<SshTarget | null> => {
    const host = cloudHosts.get(hostId);
    if (!host?.providerRef) return null;
    let target: SshTarget | null;
    try {
      target = await cloudProviders.get(host.provider, host.accountId).target?.(host.providerRef) ?? null;
    } catch {
      return null;
    }
    if (target && target.host !== cloudHosts.sshTarget(hostId)?.host) cloudHosts.setSsh(hostId, target, null);
    return target;
  };
  const computerLog = new ComputerLog(join(opts.home, "logs", "computers"));
  const stopLogPrune = computerLog.pruneEvery(60 * 60_000);
  const tunnels = new TunnelManager({
    resolve: async (hostId) => {
      const ssh = cloudHosts.ssh(hostId);
      if (!ssh) throw new CtlError("HOST_UNREACHABLE", "Realm has not set this computer up for SSH yet");
      return { remotePort: ssh.remotePort, link: await sshLink(hostId, await machineTarget(hostId) ?? ssh.target) };
    },
    spawn: opts.ssh?.spawn,
    log: (hostId, line) => computerLog.write(hostId, line),
  });
  const computerSetup = new ComputerSetupStore(db);
  computerSetup.failInterrupted();
  // An add the app quit during: a machine found by name goes on from Wait, so Try again cannot make a second one.
  void cloud.recover((hostId) => {
    if (!computerSetup.setup(hostId).steps.some((s) => s.step === "create")) return;
    const at = Date.now();
    computerSetup.step(hostId, "create", { state: "done", startedAt: null, endedAt: at, error: null, fix: null });
    computerSetup.step(hostId, "wait", { state: "failed", startedAt: null, endedAt: at, error: "Realm quit while this computer was being made. It was made.", fix: "Try again from Wait." });
    computerSetup.setState(hostId, "failed");
  }).catch((e: Error) => console.error(`[cloud] could not look up machines left being made: ${e.message}`));
  const computerEdits = new ComputerEdits({
    store: cloudHosts, hosts: cloudHostService,
    driver: (id) => {
      const made = cloudProviders.driver(id);
      if (!made) return ATTACH_DRIVERS.find((d) => d.id === id);
      const { forAccount: _, offered: __, ...meta } = made;
      return meta;
    },
    setup: (hostId) => computerSetup.setup(hostId).state,
    secrets: async (hostId) => ({ key: (await computerSecrets?.has(sshKeyService(hostId))) ?? false, token: hostTokens.has(hostId) }),
    idleStop: async (hostId, minutes) => { await callComputer(hostId, "settings.set", idleStopSetting(minutes)); },
    busy: (hostId) => busyThere(hostId),
    forget: async (hostId) => {
      await computerSecrets?.delete(sshKeyService(hostId));
      await hostTokens.delete(hostId);
      knownHosts.forget(hostId);
    },
    guard: (c) => {
      if (cloud.hidden({ id: c.id, provider: c.driver, accountId: c.accountId })) throw disconnectedError(c.driver, c.account ?? c.driver);
    },
    closeTunnel: (hostId) => tunnels.close(hostId, "closed: the computer stopped"),
  });
  const hostToken = async (hostId: string): Promise<string> => {
    const token = await hostTokens.get(hostId);
    if (!token) throw new CtlError("HOST_NO_TOKEN", "Realm has no access token for this computer");
    return token;
  };
  /** Whether a computer is a sandbox Realm reaches through its provider's exec API, not SSH. */
  const isSandbox = (hostId: string) => cloudProviders.driver(computerSetup.driver(hostId) ?? "")?.capabilities.shell === "exec";
  const sandboxShell = async (host: { provider: string; accountId: string | null; providerRef: string }): Promise<Shell> => {
    const provider = cloudProviders.get(host.provider, host.accountId);
    if (!provider.exec) throw new CtlError("CLOUD_PROVIDER_UNAVAILABLE", `Realm cannot run commands on ${host.provider} through its API`);
    return provider.exec(host.providerRef);
  };
  /** Starts realm serve again in a set-up sandbox where it is not running. True when it had to. */
  const reviveSandbox = async (hostId: string): Promise<boolean> => {
    const host = cloudHosts.get(hostId);
    if (!host?.providerRef || !isSandbox(hostId) || !realmRuns(computerSetup.setup(hostId).state)) return false;
    const shell = await sandboxShell({ ...host, providerRef: host.providerRef });
    try {
      if (!shell.running || await shell.running(SERVE_PROCESS)) return false;
      computerLog.write(hostId, `dial: ${SERVE_PROCESS} was not running there, so Realm starts it again`);
      await serveInSandbox(shell, AbortSignal.timeout(STEP_TIMEOUT_MS.start));
      return true;
    } catch (e) {
      // The dial reports its own failure, so the log is where this one is said.
      computerLog.write(hostId, `dial: ${SERVE_PROCESS} could not be started: ${e instanceof Error ? e.message : String(e)}`);
      throw e;
    } finally {
      await shell.close();
    }
  };
  /** A computer's realm serve straight on its tailnet name or preview URL. A preview's refusal and a
   *  sandbox's stopped realm serve each get one more try (`dialPreview`). */
  const dialDirect = (host: ReturnType<typeof cloudHosts.reach>, hostId: string, token: string | null) => {
    const dial = (headers: Record<string, string> | null) => connectHost(cloudHostTarget(host, hostId, token, null, headers));
    if (host?.endpoint?.kind !== "preview") return dial(null);
    return dialPreview(dial, { headers: (renew) => previewHeaders(host, cloudProviders, renew), revive: () => reviveSandbox(hostId) });
  };
  /** One call to realm serve on a computer: straight to its tailnet name or preview URL where it has
   *  one, as `HostRouter` dials it, and through its tunnel otherwise. */
  const callComputer = async <T>(hostId: string, method: string, params?: unknown): Promise<T> => {
    const host = cloudHosts.reach(hostId);
    if (host?.endpoint?.kind !== "tailnet" && host?.endpoint?.kind !== "preview") return callThrough<T>(tunnels, hostId, await hostToken(hostId), method, params);
    const client = await dialDirect(host, hostId, await hostToken(hostId));
    try {
      return await client.call<T>(method, params);
    } finally {
      client.close();
    }
  };
  // A sandbox has no tunnel: it is asked through its preview, which starts realm serve again if a restart lost it.
  const busyThere = async (hostId: string) => (isSandbox(hostId)
    ? turnsRunning(await callComputer<DaemonInfo>(hostId, "daemon.info"))
    : busyThrough(tunnels, hostId, await hostToken(hostId)));
  const macApp = thisMacApp();
  const setupRunner = new SetupRunner({
    store: computerSetup,
    sandbox: isSandbox,
    shell: async (hostId) => {
      if (isSandbox(hostId)) {
        const host = cloudHosts.get(hostId);
        if (!host?.providerRef) throw new SetupError("This sandbox was never made", "Remove it and add a new one.");
        return sandboxShell({ ...host, providerRef: host.providerRef });
      }
      if (opts.ssh) return opts.ssh.shell(hostId);
      const target = cloudHosts.sshTarget(hostId);
      if (!target) throw new CtlError("HOST_UNREACHABLE", "Realm does not know where to log in to this computer yet");
      // Realm's key is not on a computer the person has until Add key puts it there, so setup logs in
      // as they do and never asks Realm's agent for it. The tunnel afterwards uses Realm's key alone.
      const link = computerSetup.driver(hostId) === EXISTING_DRIVER.id ? await ownLink(hostId, target) : await sshLink(hostId, target);
      return sshShell(link);
    },
    publicKey: async (hostId) => readFileSync(await sshAgent.add(hostId), "utf8"),
    machine: {
      // The machine is made as Add asks for it, before setup starts. Wait refuses a row with none.
      create: async () => {},
      wait: async (hostId, signal) => {
        const host = cloudHosts.get(hostId);
        if (!host?.providerRef) throw new SetupError("This computer was never made", "Remove it and add a new one.");
        if (isSandbox(hostId)) {
          await waitForSandbox({ provider: cloudProviders.get(host.provider, host.accountId), ref: host.providerRef, signal });
          return "the sandbox's own API answers";
        }
        const up = await waitForMachine({
          provider: cloudProviders.get(host.provider, host.accountId), ref: host.providerRef, signal,
          scan: (target) => scannedKeys({ host: target.host, port: target.port, user: target.user }),
          answers: opts.ssh?.answers, pinned: knownHosts.pinned(hostId),
        });
        cloudHosts.setSsh(hostId, up.target, up.hostKeys?.map(fingerprint) ?? null);
        if (!up.hostKeys) return "the provider showed no host keys in time, so the ones pinned before are kept";
        knownHosts.pin(hostId, up.hostKeys);
        return up.scanned
          ? `the provider showed no host keys in time, so the ones ${up.target.host} offered were trusted: ${up.hostKeys.map(fingerprint).join(", ")}`
          : `host keys from the provider: ${up.hostKeys.map(fingerprint).join(", ")}`;
      },
    },
    // A live check points computers at a stand-in for the GitHub release, serving the CI artifact.
    install: {
      version: SERVER_VERSION, files: SERVER_INSTALL, base: process.env.REALM_SERVER_DOWNLOADS || undefined,
      macApp: macApp ? (signal) => zipMacApp(macApp, serverCacheDir(), SERVER_VERSION, signal) : undefined,
    },
    saveToken: (hostId, token) => hostTokens.set(hostId, token),
    check: async (hostId) => {
      const { version, protocol } = await callComputer<{ version: string; protocol: number }>(hostId, "system.info");
      return { version, protocol };
    },
    busy: (hostId) => busyThere(hostId),
    idleStop: async (hostId) => {
      const minutes = computerEdits.idleStop(hostId);
      if (minutes !== undefined) await callComputer(hostId, "settings.set", idleStopSetting(minutes));
      return minutes;
    },
    emit: (setup) => rpc.broadcast("computers.setup.changed", setup),
    log: (hostId, text) => computerLog.write(hostId, text),
  });
  /** How setup runs for a row: from Create for a computer a driver makes, from Connect for one the
   *  person has. A driver this build does not know cannot be set up. */
  const setupKind = (hostId: string): "machine" | "attach" => {
    const driver = computerSetup.driver(hostId);
    if (driver === null) throw new CtlError("HOST_NOT_FOUND", `no computer ${hostId} is recorded on this Mac`);
    if (driver === "existing") return "attach";
    if (cloudProviders.driver(driver)?.kind === "machine") return "machine";
    throw new CtlError("NEEDS_NEWER_REALM", `This computer was added by a newer Realm (${driver})`);
  };
  /** A computer Realm will not log in to because its host key is not the pinned one, as its tunnel or
   *  setup's Connect found it. */
  const identityRefused = (hostId: string) => tunnels.refusal(hostId)?.code === "HOST_IDENTITY_CHANGED"
    || computerSetup.setup(hostId).steps.some((s) => s.step === "connect" && s.state === "failed" && s.error === IDENTITY_CHANGED);
  const hostKeyTrust = new HostKeyTrust({
    identityRefused,
    pinned: (hostId) => knownHosts.keys(hostId),
    scan: async (hostId) => {
      const target = await machineTarget(hostId) ?? cloudHosts.sshTarget(hostId);
      if (!target) throw new CtlError("HOST_UNREACHABLE", "Realm does not know where this computer is");
      const route = await sshRoute(target, userSshConfig);
      if (route.jump) throw new CtlError("HOST_UNREACHABLE", "Realm cannot read the host key of a computer it reaches through another one");
      return scannedKeys(route);
    },
    providerKeys: async (hostId) => {
      const host = cloudHosts.get(hostId);
      return host?.providerRef ? await cloudProviders.get(host.provider, host.accountId).hostKeys?.(host.providerRef) ?? [] : [];
    },
    pin: (hostId, keys) => {
      knownHosts.pin(hostId, keys);
      const target = cloudHosts.sshTarget(hostId);
      if (target) cloudHosts.setSsh(hostId, target, keys.map(fingerprint));
    },
    log: (hostId, line) => computerLog.write(hostId, line),
    // The tunnel keeps its refusal until it is closed, so closing it lets the next need dial with the new key.
    retry: (hostId) => {
      tunnels.close(hostId, "closed: a new host key was trusted");
      const { state, steps } = computerSetup.setup(hostId);
      const updating = steps.some((s) => s.step === "idle");
      if (state === "failed") setupRunner.start(hostId, updating ? "update" : setupKind(hostId), updating ? undefined : "connect");
      else if (realmRuns(state)) setupRunner.version(hostId).catch((e: Error) => computerLog.write(hostId, `check after the new host key: ${e.message}`));
    },
  });
  /** A terminal in the space, logged in to the computer, running one sign-in there. Without a Keychain
   *  Realm has no key of its own, and a computer the person has still takes theirs. */
  const signInTerminal = async (hostId: string, spaceId: string, what: ComputerSignIn) => {
    const target = cloudHosts.sshTarget(hostId);
    if (!target) return signInOverLink(hostId, spaceId, what);
    const link = !computerSecrets && computerSetup.driver(hostId) === EXISTING_DRIVER.id ? await ownLink(hostId, target) : await sshLink(hostId, target);
    const command = [SSH, ...sshArgv(link, ["-t"], `sh -c ${shellQuote(signInCommand(what))}`)].map(shellQuote).join(" ");
    return terminals.open({ spaceId, cols: 100, rows: 30, command });
  };
  /** The same sign-in on a computer Realm reaches over its own link and not over SSH (a Blaxel
   *  sandbox): the terminal runs in Realm there, and its pane here shows it. */
  const signInOverLink = async (hostId: string, spaceId: string, what: ComputerSignIn) => {
    if (!spaces.get(spaceId)) throw new NotFoundError("space", spaceId);
    if (!realmRuns(computerSetup.setup(hostId).state)) throw new RpcError("HOST_UNREACHABLE", "Realm does not know where to log in to this computer");
    const size = { cols: 100, rows: 30 };
    const remote = await hostRouter.signIn(hostId, spaceId, what, size);
    try {
      return terminals.openRemote({ spaceId, title: "Sign in", ...size, command: signInCommand(what), remote });
    } catch (e) {
      remote.kill();
      throw e;
    }
  };
  /** The computers an add is recording right now, by where Realm logs in to them, since making the
   *  key waits and a second add of the same one must not get past the check before the first inserts. */
  const addingExisting = new Set<string>();
  /** Records a computer the person has, pins the host keys they saw, and starts setting it up. One
   *  added before whose setup failed is set up again under the same row and key; one Realm already
   *  runs on, or one still being added or set up, is refused, so no second row or key is made for it. */
  const addExisting = async (input: { name: string; spaceId: string | null; ssh: SshTarget; hostKeys: string[] }): Promise<ComputerSetup> => {
    const known = cloudHosts.attachedAt(EXISTING_DRIVER.id, input.ssh);
    const name = (known && cloudHosts.computer(known)?.name) ?? "another computer";
    if (known && realmRuns(computerSetup.setup(known).state)) {
      throw new CtlError("COMPUTER_EXISTS", `This computer is already in Realm as ${name}.`);
    }
    const at = `${input.ssh.user}@${input.ssh.host}:${input.ssh.port}`;
    if (addingExisting.has(at) || (known && computerSetup.setup(known).state === "setting-up")) {
      throw new CtlError("COMPUTER_EXISTS", `This computer is already in Realm as ${name}, and is still being set up.`);
    }
    addingExisting.add(at);
    try {
      const id = known ?? newId();
      const hostKeyFp = input.hostKeys.map(fingerprint);
      // Without a Keychain there is no key to make, and Add Realm's key says so.
      if (computerSecrets && !(known && await computerSecrets.has(sshKeyService(id)))) await makeSshKey(id, computerSecrets);
      if (known) {
        cloudHosts.rename(id, input.name);
        cloudHosts.setSpace(id, input.spaceId);
        cloudHosts.setSsh(id, input.ssh, hostKeyFp);
      } else {
        cloudHosts.insertAttached({ id, spaceId: input.spaceId, name: input.name, driver: EXISTING_DRIVER.id, ssh: input.ssh, hostKeyFp });
      }
      knownHosts.pin(id, input.hostKeys);
      computerLog.write(id, `${known ? "added again" : "added"} ${input.name}: ${input.ssh.alias ?? at}, host keys ${hostKeyFp.join(", ")}`);
      return setupRunner.start(id, "attach");
    } finally {
      addingExisting.delete(at);
    }
  };
  sessionsStore.catchUpReadMarksOnce(settings);
  /* The Seatbelt policy an agent CLI or a shell is spawned under — one instance, shared by the two
     spawn sites (TerminalService and SessionService) so they can never resolve a space differently.
     `realmHome` is passed rather than derived: this process's REALM_HOME and `opts.home` are the same
     directory in production, and a test on a scratch home must protect ITS database, not the real one. */
  const sandbox = new ExecutionSandboxService({ settings, environments, realmHome: opts.home });
  // Downloads nothing on its own: Tectonic arrives only through latex.install, the first-use button.
  const latex = new LatexService({
    home: opts.home, userHome: opts.userHome,
    sandboxAvailable: () => sandbox.availability().available,
    spaceFolders: (spaceId) => {
      if (!spaces.get(spaceId)) throw new RpcError("NOT_FOUND", `no such space: ${spaceId}`);
      return environments.list(spaceId).map((e) => e.path);
    },
    publishStatus: (status) => rpc.broadcast("latex.changed", status),
    publishCompiled: (result) => rpc.broadcast("latex.compiled", result),
  });
  // The notifications feed (Plan 12 W5): the ONE writer of notification rows. Every producer below —
  // SessionService's event hook, the hub's onStatus callback, the two stale-ack refusal sites — hands
  // its events here rather than writing rows of its own, so the dedup rule and the category toggles
  // have exactly one home.
  // The relay reads its destinations from settings at send time; wired with the real transport
  // here and nowhere else, so every test and live-check script sends nothing off the machine.
  const notificationsStore = new NotificationsStore(db);
  // Realm Mobile's pushes are the relay's third destination (Plan 28). Late-bound like `sessionService`
  // below: what seals them needs the bridge and the sessions, which are built further down.
  let phonePushes: PhonePushes | null = null;
  const notifications = new NotificationsService({ store: notificationsStore, settings, rpc,
    // Space names for the relay line: with no window anywhere, that line is all a person gets, and a
    // session title alone does not say which space to open.
    spaces: { get: (id: string) => spaces.get(id) },
    sessions: { get: (id: string) => sessionsStore.get(id) ?? null, listDispatchedBy: (id: string) => sessionsStore.listDispatchedBy(id) },
    // Late-bound: the goal loop and the session service's queue are built further down.
    goals: { get: (id: string) => goals.get(id) },
    queued: (id: string) => (sessionService?.queuedFor(id).length ?? 0) > 0,
    queuedFrom: (senders: ReadonlySet<string>) => sessionService?.queuedFrom(senders) ?? false,
    awaitsGoal: (id: string) => delegationEngine.awaitsGoal(id),
    relay: new NotificationRelay({ settings, transport: realTransport, log: (line) => console.error(line),
      phone: { wants: () => phonePushes?.wants() ?? false, send: (n) => phonePushes?.send(n) } }) });
  // `isEnvironmentBusy` is a late-bound closure rather than a constructor argument because the two
  // services genuinely need each other: SessionService checkpoints every turn, and CheckpointService
  // must refuse to restore under a live agent. One direction is the dependency; the other is this.
  let sessionService: SessionService | null = null;
  const checkpointGit = new CheckpointGit();
  const checkpoints = new CheckpointService({
    checkpoints: new CheckpointsStore(db), environments, sessions: sessionsStore, git: checkpointGit,
    isEnvironmentBusy: (id) => sessionService?.isEnvironmentBusy(id) ?? false,
    // The conversation half of a restore. The same late-bound closure as above, and the same knot:
    // SessionService owns the transcript, the live handles and the arm the next start reads.
    rewindSession: (input) => sessionService?.rewindConversation(input) ?? false,
    // …and the stop a rewind needs first: the fork is honoured when the agent next starts.
    releaseSession: async (id) => { await sessionService?.stopAgent(id); },
    notifications,
  });
  const envService = new EnvironmentService({ environments, spaces, worktrees, ports, checkpoints, notifications });
  // Hoisted out of the service's argument list: the `realm-terminal` provider lists a space's
  // terminals from the same store the service writes them to, and two stores over one table would
  // be two answers to "what terminals are there".
  const terminalsStore = new TerminalsStore(db);
  const terminals = new TerminalService({ db, rpc, spaces, items, terminals: terminalsStore, environments, history: new TerminalHistoryStore(db), settings, sandbox });
  // A space's named shell commands. Runs go through TerminalService, which is also where each run
  // picks up its environment's port block (envFor → portEnv) — nothing here duplicates that.
  const scripts = new ScriptService({
    settings, terminals, items,
    spaces: { folderPathOf: (spaceId: string): string | null => spaces.get(spaceId)?.folderPath ?? null },
  });
  const browsersStore = new BrowsersStore(db);
  const browsers = new BrowserService({ db, rpc, spaces, items, browsers: browsersStore, history: new BrowserHistoryStore(db) });

  /* Machines (Plan 25 W3). The proxy and the service are mutually late-bound: the proxy asks the
     service for an address at CONNECT time — never a cached one, so an edited machine cannot be
     reconnected to at its old address — and the service is where the proxy's callbacks land. */
  const machinesStore = new MachinesStore(db);
  const simulatorsStore = new SimulatorsStore(db);
  const machineProxy: MachineWsProxy = new MachineWsProxy({
    targetFor: (id) => machines.targetFor(id),
    onConnected: (id, size) => machines.onConnected(id, size),
    onFailed: (id, error, detail) => machines.onFailed(id, error, detail),
    onClosed: (id) => machines.onClosed(id),
    log: (line) => console.log(line),
  });
  /* Guests live under `<realmHome>/machines`, never in a space's project folder — the deliberate
     opposite of `DOWNLOAD_DIRNAME`, because a download is the user's file and belongs where they see
     it while a 20GB disk image is Realm's infrastructure and inside a git checkout is a hazard. */
  const machinesDir = join(opts.home, "machines");
  const machineImages = new ImageStore({ dir: join(machinesDir, "images") });
  const qemuManager = new QemuManager({ log: (line) => console.log(line) });
  const machines: MachineService = new MachineService({
    db, rpc, spaces, items, machines: machinesStore, proxy: machineProxy,
    machinesDir, images: machineImages, qemu: qemuManager,
    // Late-bound like the proxy above it: `browserBridge` is built further down, and a `mac`
    // machine's driver is only ever reached long after everything here has been constructed.
    bridge: { call: (op, params) => browserBridge.call(op, params) },
  });
  // Guest shapes survive a restart through `settings`, keyed by machine id — Realm's own
  // configuration rather than a secret or an address, so it needs no column and no migration.
  machines.hydrateGuests(machinesStore.all()
    .map((m) => [m.id, GuestSpecSchema.safeParse(settings.get(`machine.guest:${m.id}`))] as const)
    .filter((e): e is [string, { success: true; data: GuestSpec }] => e[1].success)
    .map(([id, parsed]) => [id, parsed.data] as [string, GuestSpec]));
  /* An Apple Simulator in a pane. Nothing is constructed for it beyond this: the pixels come from
     `serve-sim` over loopback and the renderer reads them itself, so there is no proxy, no port and
     no driver — the three things `MachineService` above needs a page of wiring for. */
  let simulatorsLate: SimulatorService | null = null;
  const physicalDevices = opts.physicalDevices?.(
    (udid, error) => simulatorsLate?.runnerStopped(udid, error),
    (udid, stills) => simulatorsLate?.pictureChanged(udid, stills),
  ) ?? opts.simulator?.physical;
  /* This Mac's processes and memory (`resources/machine.ts`): the resource report reads them, and so does
     the simulator sweep before it shuts anything down. A quiet, empty machine unless `main.ts` passed
     the real one. */
  const machineProbe = opts.resources?.probe ?? quietMachineProbe();
  // This process's own memory over time, for server.log and `machine_status` (`resources/server-memory.ts`).
  /* Whether a session has a turn running, and the free space under the home: what the work that can
     wait (Laya's auto-install, the heap snapshot) asks before it starts. `sessions` is built further down. */
  const agentsWorking = (): boolean => sessions.statusCounts().working > 0;
  const homeFreeBytes = (): number | null => { try { const fs = statfsSync(opts.home); return Number(fs.bavail) * Number(fs.bsize); } catch { return null; } };
  const serverMemory = new ServerMemory({ log: (line) => console.error(line), snapshotDir: join(opts.home, "logs"), busy: agentsWorking, freeBytes: homeFreeBytes,
    footprint: () => ownFootprint(),
    activity: () => [...rpc.takeActivity(), `${sessions.statusCounts().working} sessions working`],
    maintenance: maintenanceWindow(opts.home, "heap-snapshot"),
  });
  /* The resource service, built further down once every service it asks exists; the idle windows read
     its pressure through this, as late-bound as the other knots in this file. */
  let resourcesLate: ResourceService | null = null;
  const adaptIdle = (minutes: number, windows?: PressureIdleMinutes): number => resourcesLate?.adapt(minutes, windows) ?? minutes;
  const simulators = new SimulatorService({ rpc, spaces, items, simulators: simulatorsStore, settings, processes: () => machineProbe.processes(), frontApp: async () => (await machineProbe.frontApp?.()) ?? null, home: opts.home, adaptIdle, ...opts.simulator, physical: physicalDevices });
  simulatorsLate = simulators;
  /* The origins Realm loads its own renderer from, measured rather than assumed: a packaged window
     is a `file://` document and Chromium stamps `Origin: file://` on its WebSocket handshake; under
     `pnpm dev` the window is the Vite server and stamps that origin instead. Everything else that
     dials Realm's sockets (main's bridge, the CLI, the live checks) is `ws` from Node and sends no
     Origin at all. */
  const rendererOrigins = ["file://", ...(devRendererOrigin() ? [devRendererOrigin()!] : [])];
  /* Written only by Realm's own launcher, which records each quiet app it starts. */
  const hiddenApps = new HiddenApps();
  const viewers = new ViewerService({
    apps: hiddenApps,
    ownDevtoolsPort: Number(process.env.REALM_DEVTOOLS_PORT) || null,
    allowedOrigins: rendererOrigins,
  });
  const launcher = new HiddenAppLauncher({
    apps: hiddenApps,
    quietMain: process.env.REALM_QUIET_MAIN || null,
    cacheDir: join(opts.home, "cache", "quiet-electron"),
  });
  // Plan 22: the preview listener guides and PDFs are framed from. Its root lookup is late-bound to
  // the service below (a workspace id → its checkout), which is the only thing it needs to know.
  const preview = new DocumentPreviewServer({ rootOf: (id) => documents.rootOfWorkspace(id), readsOutside: (id, abs) => documents.readsOutside(id, abs),
    readsBesidePage: (id, abs) => documents.readsBesidePage(id, abs),
    viewerReads: (abs) => documents.viewerReads(abs), latexBuilds: latexBuildsDir(opts.home) });
  const documents: DocumentService = new DocumentService({
    db, rpc, spaces, items, environments, documents: new DocumentsStore(db), preview,
    // Late-bound like `preview`: the index is built further down, and is asked only once a pane reads.
    recorded: (abs) => artifacts.records(abs),
    guideProgressChanged: (abs) => { if (artifacts.records(abs)) libraryDetails.enqueue(abs); },
  });
  const libraries = { imported: importedLibrariesDir(opts.home), shipped: shippedLibrariesDir() };
  // Boards: the one writer of every board's board.json and comments.json, in any of a space's folders.
  const canvas = new BoardService({
    folders: (spaceId) => ({ primary: documents.rootForSpace(spaceId), all: environments.list(spaceId).map((e) => e.path) }),
    publish: (event) => rpc.broadcast("canvas.changed", event),
    libraries,
  });
  const figma = new FigmaImports({
    home: opts.home,
    secrets: opts.fakeFigma?.secrets ?? opts.computerSecrets ?? fileSecrets(join(opts.home, "figma-token.json")),
    boards: canvas,
    ...(opts.fakeFigma ? { api: opts.fakeFigma.api, pictures: opts.fakeFigma.pictures } : {}),
    publish: (job) => rpc.broadcast("canvas.figma.progress", job),
    // Each component is drawn by main's hidden window and scored against Figma's picture of it.
    score: figmaCheck({
      scratch: join(opts.home, "cache", "figma-check"),
      ready: () => browserBridge.level === "window",
      picture: (page, o) => cardPictures.pictureOf(page, o),
    }),
  });
  // W2: the one slice of the spaces/profiles world the scoped services (skills, MCP, memory) may see.
  // A seam rather than the store so each service declares exactly the questions it asks.
  const scopeSeam = {
    profileIdOf: (spaceId: string): string | null => spaces.get(spaceId)?.profileId ?? null,
    spaceIdsOf: (profileId: string): string[] => spaces.list(profileId).map((sp) => sp.id),
    allSpaceIds: (): string[] => spaces.listAll().map((sp) => sp.id),
    spaceNameOf: (spaceId: string): string | null => spaces.get(spaceId)?.name ?? null,
  };
  // Repo-shipped skills reach the user's library here, once each, before any session can be started.
  const skills = new SkillsService({
    home: opts.home, userHome: opts.userHome, codexHome: opts.codexHome, settings, scopes: scopeSeam,
    // The space's own folder, for its project-level skill directories. A space whose folder is gone
    // reads as project-less rather than failing the scan — the rest of the roots are still valid.
    spaces: {
      folderPathOf: (spaceId: string): string | null => spaces.get(spaceId)?.folderPath ?? null,
      projectRootsOf: (spaceId: string): string[] => projects.list(spaceId).map((p) => p.rootPath),
    },
  });
  // User-defined slash commands: `<space folder>/commands`, `<REALM_HOME>/commands`, and (read-only)
  // `~/.claude/commands`. Same `spaces` seam and same `claudeDir` override the skills and memory
  // services take, so a test can point all three at one fixture.
  const userCommands = new UserCommandsService({
    home: opts.home, claudeDir: opts.claudeDir,
    spaces: { folderPathOf: (spaceId: string): string | null => spaces.get(spaceId)?.folderPath ?? null },
  });
  // The user's keymap, as a file under ~/Realm. Seeded and merged on read; see the service for why a
  // malformed file is reported rather than thrown and never rewritten.
  const keybindings = new KeybindingsService({ home: opts.home, onLog: (line) => console.error(line) });
  // Imported VS Code themes, as files under ~/Realm/themes.
  const themes = new ThemesService({ home: opts.home });
  // Google Fonts, downloaded once into ~/Realm/fonts.
  const fonts = new FontsService({ home: opts.home });

  const { installed, updated } = skills.installBundled();
  if (installed.length) console.error(`[skills] installed bundled skill(s): ${installed.join(", ")}`);
  if (updated.length) console.error(`[skills] updated bundled skill(s): ${updated.join(", ")}`);
  const mcpServersStore = new McpServersStore(db);
  const mcpCalls = new McpCallLogStore(db);
  // The hub's live connection state per server row, read by `McpService.list` (via `statusOf`) so
  // `mcp.list` can report `connected`/`error`/`circuit_open` without asking the hub directly — the same
  // "inject rather than import" split `McpService`'s constructor doc comment explains.
  const mcpStatus = new Map<string, McpServerStatus>();
  const mcp = new McpService({ servers: mcpServersStore, settings, statusOf: (id) => mcpStatus.get(id) ?? "idle", scopes: scopeSeam });
  // `gateway` is assigned after construction below (it needs `hub`, which needs THIS callback) — the
  // same late-bound-closure pattern `sessionService` above uses for the same reason: two things that
  // genuinely need each other, with one direction as the constructor dependency and the other as this.
  let gateway: McpGateway | null = null;
  // Constructed BEFORE the hub (whose `authHeaders` seam calls into it) but referring back to both the
  // hub and the gateway from its callbacks — the same knot `gateway` above is tied with, and untied the
  // same way: nothing in here runs during construction, only later from a live flow. `boundPort` is null
  // until `listen()`, and `oauth.start` refuses rather than minting a redirect URI nothing answers.
  const oauth = new McpOauth({
    servers: mcpServersStore,
    gatewayPort: () => gateway?.boundPort ?? null,
    // A row's OAuth state changed: connected after a callback, `reconnect_needed` after a failed silent
    // refresh, unconfigured after a disconnect.
    onStatus: (id) => {
      // FIRST, before anything else: a hub client built with the OLD credentials must not keep serving.
      // This is the whole reason the callback exists — a disconnected server whose live client still
      // holds a working Bearer would go on making authenticated calls after the user revoked it. (A
      // failed refresh is the one case where there is no live client to drop: `headers()` only ever runs
      // while the hub is BUILDING a transport. Invalidating is a cheap no-op there, and the cases where
      // it matters are exactly the two where it isn't.)
      mcpHub.invalidate(id);
      const row = mcpServersStore.get(id);
      // Same single derivation site the hub's own `onStatus` uses below.
      rpc.broadcast("mcp.serverStatus", { id, status: mcpStatus.get(id) ?? "idle", oauthStatus: row ? oauthStatusOf(row) : "unconfigured" });
      // Both directions warrant it: a server that just connected can contribute tools it could not
      // before, and one that just disconnected can no longer contribute the ones it was. `invalidate`
      // above may already have emitted an equivalent notification — status events can repeat (see
      // `hub.ts`) and `notifyToolsChanged` tolerates that.
      gateway?.notifyToolsChanged();
    },
  });
  // A server's question mid-call goes to the broker's card, which is built further down; nothing asks
  // before a session has made a call, by which point it exists.
  let hubElicit: HubElicit | null = null;
  const mcpHub = new McpHub({
    servers: mcpServersStore,
    stopsWhenIdle: (id) => mcp.stopsWhenIdle(id),
    elicit: (r) => (hubElicit ? hubElicit(r) : Promise.resolve({ action: "decline" as const })),
    // The OAuth seam. `McpOauth` sanitizes its own errors — the hub cannot redact a token that only ever
    // existed inside an error thrown in here (see the seam's own doc comment in `hub.ts`).
    authHeaders: (row) => oauth.headers(row),
    // A 401: a GitHub CLI token is read again, a pasted one flags the row for the user.
    reauthorize: (row) => oauth.reauthorize(row),
    onTools: (id, tools) => rpc.broadcast("mcp.serverTools", { id, tools }),
    onStatus: (id, status) => {
      mcpStatus.set(id, status);
      // `oauthStatusOf` is the ONE place `oauthJson` → `oauthStatus` derivation lives (see its own doc
      // comment) — this callback and `McpService.list`'s `toContract` both call it rather than keeping a
      // second copy, so W5's `reconnect_needed` only has one call site to teach it to.
      const row = mcpServersStore.get(id);
      const oauthStatus = row ? oauthStatusOf(row) : "unconfigured";
      rpc.broadcast("mcp.serverStatus", { id, status, oauthStatus });
      // The feed's mcp_health hook (Plan 12 W5), on the same status flow the UI's dots ride — repeated
      // errors collapse into one open row server-side, so the loop-termination story above is unchanged.
      notifications.mcpServerStatus(id, row?.name ?? null, status);
      // A hub status change is the gateway's only signal that a cached tool list may have changed
      // (`connected` after a reconnect, or `onToolsChanged`'s `list_changed`-triggered relist) — so every
      // status event, not just the interesting ones, tells every registered session to re-list. Status
      // events can repeat (see `hub.ts`), and `notifyToolsChanged` tolerates that.
      //
      // That repetition is also what keeps a broken upstream from looping forever: a re-list triggered by
      // THIS notification can itself fail, which calls `onStatus` again, which calls `notifyToolsChanged`
      // again, which could trigger another re-list... `hub.ts`'s `CIRCUIT_THRESHOLD` is why that chain
      // terminates rather than spinning agent + gateway + hub in a feedback loop: two failed relists emit
      // `"error"` here, the third emits `"circuit_open"`, and every attempt AFTER that fails fast inside
      // `ensureClient` — before `recordFailure` ever runs — so it emits no status event at all. Once a
      // cool-off is over the hub tries once itself; a failed try opens the circuit again with a longer
      // wait and the same one event, so the chain still ends. A future change to that fast-fail path
      // must preserve "no event on an already-open circuit," or this loop stops self-extinguishing.
      gateway?.notifyToolsChanged();
    },
  });
  // Late-bound like `sessionService`/`gateway` above: the gateway consults the delegation
  // registries for per-session toolset shapes (Plan 11 W5 + Plan 13 W1), and those registries need
  // SessionService, which needs the gateway. Nothing reads the seam before a session makes a request.
  let browserAgents: BrowserAgentService | null = null;
  let agentRuns: AgentRunService | null = null;
  let reviews: ReviewService | null = null;
  let asks: AskService | null = null;
  let childRequestsLate: ChildRequests | null = null;
  let teammates: Teammates | null = null;
  let codeReview: CodeReviewService | null = null;
  let prTools: PrTools | null = null;
  // Declared here and built after `modelCatalog` (which it prices with), then read back through the
  // session-event hook below — the same forward-reference `runs` takes, for the same reason.
  let usage: UsageService | null = null;
  let runs: RunService | null = null;
  // Declared alongside `runs` and for the same reason: `close()` below runs on a boot that may have
  // failed before this was constructed, so the handle has to exist as null from the top.
  let schedules: ScheduleService | null = null;
  // Teammates: read back through the session-event hook and the delegation seams below, like `runs`.
  let team: TeammatesService | null = null;
  let board: TeamBoard | null = null;
  // Plan 16 W3: forked sessions carry ancestor context through the same extraSystemContext seam the
  // delegation children use. Late-bound for the same knot: ForkService needs SessionService.create.
  let forks: ForkService | null = null;
  // Failover (fallbacks + forks): built after `sessions`, because it drives it — so the session
  // service takes it as a late-bound hook object, the same knot `notifications` and `browserAgents`
  // are tied with.
  let failover: FailoverService | null = null;
  // Accounts: built beside the sign-in it starts, after `sessions`, which reads it back through a hook.
  const accountsStore = new AccountsStore(db);
  // MCP Apps: the views servers draw for tool calls. The gateway reports a call that drew one, the
  // session service pairs it with the agent's own record of the call, and the views listener frames
  // it — each mounted view on an origin of its own.
  const appViews = new AppViews({ store: new AppViewsStore(db) });
  const appViewServer = new AppViewServer();
  /* A tool result longer than Codex keeps, saved whole for the session to read (`ToolResultFiles`). */
  const toolResults = new ToolResultFiles({ home: opts.home });
  const mcpGateway = new McpGateway({ hub: mcpHub, mcp, sessions: sessionsStore, calls: mcpCalls, rpc, servers: mcpServersStore, onOauthCallback: (url) => oauth.handleCallback(url), views: appViews, toolResults,
    // The live check shortens the heartbeat to watch several go by in one scripted wait; nothing
    // else sets it.
    heartbeatMs: heartbeatOverride(),
    // A browser-agent child is only-mode (realm-browser and nothing else); an agent_run child — and
    // a reviewer child (W3) — is exclude-mode (the space's FULL surface minus the delegation
    // provider — the gateway half of depth-1: a reviewer sees neither agent tool nor agent_review).
    // A session cannot be two kinds of child: each tool's child record is written by exactly one run.
    sessionToolset: (sessionId) => {
      const only = browserAgents?.sessionToolset(sessionId);
      if (only) return only;
      // A reviewer child, and an agent_run child that has SPENT its depth budget, lose the whole
      // realm-agent provider here: with Sub-agents can start their own off, every agent_run child.
      // One that may still delegate keeps it and is narrowed
      // to the agent_run family by the provider's own `tools()` — the coarse gateway hammer cannot
      // express "this provider, but only four of its tools", and inventing a shape that could would
      // put per-tool delegation policy in the gateway, which is exactly where it does not belong.
      const spentChild = agentRuns?.isChild(sessionId) && !agentRuns.canDelegate(sessionId);
      return spentChild || reviews?.isChild(sessionId) || codeReview?.isReviewer(sessionId) ? { exclude: [REALM_AGENT_PROVIDER_NAME] } : null;
    },
    // Activity keeps no masked answer: what a session was told in secret is scrubbed from its calls.
    redact: (sessionId, text) => sessionService?.scrubSecrets(sessionId, text) ?? text });
  gateway = mcpGateway;
  /* The profile's memory repo (Agent Memory Repo): what agents write. The memory documents stay the
     user's standing instructions; this is the memory agents save into and read back, through the
     `realm-memory` tools registered further down. A repo may never sit inside a space's checkout, an
     agent's own config folder or Realm's install — the spec's first rule, and W3's read-only one. */
  const userHome = opts.userHome ?? homedir();
  // A space that works in `/` or the home folder itself is not a project a repo could be mixed into —
  // counted as one, it would forbid every folder on the Mac and no team could ever be made.
  // On Windows a folder on another drive has no relative path to home at all — `relative` answers
  // with an absolute one — and is not around it.
  const holdsUserHome = (p: string): boolean => { const r = relative(resolve(p), userHome); return !r.startsWith("..") && !isAbsolute(r); };
  const memoryRepos = new MemoryRepoService({
    home: opts.home, settings, scopes: scopeSeam,
    forbiddenRoots: () => [
      ...spaces.listAll().flatMap((sp) => [sp.folderPath, ...environments.list(sp.id).map((e) => e.path)]).filter((p): p is string => typeof p === "string" && p !== "" && !holdsUserHome(p)),
      ...[".claude", ".codex", ".cursor", ".agents"].map((d) => join(userHome, d)),
      ...((process as { resourcesPath?: string }).resourcesPath ? [(process as { resourcesPath?: string }).resourcesPath!] : []),
    ],
    // Realm's home kept inside a project folder that is also a space (a preview build's, say) would
    // forbid every repo made under it; the app's own Application Support folder is the second place.
    // Only a caller that names the machine's home gets a default there: a test never writes outside its own.
    fallbackRoot: opts.memoryFallbackRoot ?? (opts.userHome ? join(appDataDir(opts.userHome), "Realm", "memory-repos") : undefined),
    toolsEnabled: (spaceId) => mcp.providerEnabled(spaceId, MEMORY_PROVIDER_NAME),
    committerName: userFirstName,
    // Asked only whether a GitHub remote is private, before sync is turned on; never a test's network.
    gh: ghRunner(opts.codeReview?.gh ?? "gh"),
    // A pull or push settles in the background, after the save that started it has answered.
    onSynced: (o) => memoryRepoChanged(o),
    autoCreate: opts.memoryRepoByDefault === true,
  });
  /** Every space that shows a repo is told it changed: all of a profile's spaces, or the one space. */
  const memoryRepoChanged = (o: RepoOwner): void => {
    for (const spaceId of o.scope === "space" ? [o.id] : spaces.list(o.id).map((sp) => sp.id)) rpc.broadcast("memory.changed", { spaceId });
  };
  const memory = new MemoryService({ home: opts.home, settings, environments, claudeDir: opts.claudeDir, scopes: scopeSeam, repos: memoryRepos });
  // Claude's own memory goes to the space's folder of the profile repo, and is committed as it lands.
  const agentMemory = new AgentMemoryFolders({ repos: memoryRepos, onChanged: (o) => memoryRepoChanged(o) });
  /* …and what Claude keeps outside Realm (`~/.claude/projects/<project>/memory`, read only) is copied
     into the folder of the space that works in each project. Only a caller that names a Claude folder,
     or the machine's home, has one to read: a test that names neither never reads the real one. */
  const claudeConfigDir = opts.claudeDir ?? (opts.userHome ? process.env.CLAUDE_CONFIG_DIR || join(opts.userHome, ".claude") : null);
  const claudeBackfill = claudeConfigDir === null ? null : new ClaudeMemoryBackfill({
    claudeDir: claudeConfigDir, repos: memoryRepos, settings,
    spaces: () => spaces.listAll().map((sp) => ({ id: sp.id, profileId: sp.profileId, name: sp.name, paths: [sp.folderPath, ...environments.list(sp.id).map((e) => e.path)] })),
    profileIds: () => profiles.list().map((p) => p.id),
    temporaryRoots: opts.claudeTemporaryRoots,
    onChanged: (o) => memoryRepoChanged(o),
  });
  /* The memory library: every memory file an agent on this Mac reads, Realm's and each agent's own. The
     agents' folders are read only where this caller named them — the machine's home, or a test's
     stand-in — so a test that names neither never reads the real ones. */
  const memoryLibrary = new MemoryLibrary({
    home: opts.home, userHome: opts.userHome ?? null, settings,
    claudeDir: claudeConfigDir,
    codexHome: opts.codexHome ?? (opts.userHome ? join(opts.userHome, ".codex") : null),
    profiles: () => profiles.list(),
    spaces: () => spaces.listAll().map((sp) => ({
      id: sp.id, profileId: sp.profileId, name: sp.name,
      folders: [...new Set([sp.folderPath, ...environments.list(sp.id).filter((e) => e.kind !== "worktree").map((e) => e.path)].filter((p) => p !== ""))],
    })),
    repos: memoryRepos, docs: memory,
    codexReported: (spaceId) => {
      const latest = sessionsStore.list(spaceId).filter((x) => x.agentKind === "codex").sort((a, b) => b.updatedAt - a.updatedAt)[0];
      const ev = latest ? sessionEvents.lastOfType(latest.id, "init") : null;
      return ev?.type === "init" ? ev.payload.instructionSources ?? null : null;
    },
    trash: (path) => moveToTrash(path, opts.userHome ?? homedir()),
    onChanged: (spaceIds) => {
      for (const spaceId of spaceIds) rpc.broadcast("memory.changed", { spaceId });
      rpc.broadcast("memory.library.changed", {});
    },
  });
  // The browser agent surface (Plan 11 W3): the main↔server op bridge, the permission broker, and the
  // `realm-browser` provider on the gateway. The broker's callbacks are late-bound to `sessionService`
  // (the checkpoints knot again): nothing in it runs before a session exists to run it for.
  const computerAllowlist = new ComputerAppAllowlist({ settings });
  /* Computer use a mention gave one session (`@Messages`), for that app and no other. Written by the
     session service when the message is delivered, read by the computer provider on every list and
     call, and gone with the session or the process. */
  const computerGrants = new ComputerSessionGrants();
  /* Laya in shadow: asked about every computer, device and page step, heard by nobody,
     and logged beside what actually happened (docs/superpowers/specs/2026-09-29-laya-local-decisions.md).
     The service owns the runtime and the log; the shadow is the observer the acting tools report to. */
  const layaLog = new DecisionLog({ path: opts.laya?.logPath ?? join(opts.home, "laya", "decisions.jsonl") });
  /* Assist's availability moves without anyone touching the simulator tools — the mode switched, the
     server came up, a checkpoint was evaluated — and it decides whether their `target` field is
     listed, so every change of it is a re-list. */
  let layaAssist: LayaAssist | null = null;
  let assistListed = false;
  /* What Realm ships for Laya (`resources/laya`): the benchmark, the training script and its lexicon,
     and the download's own evaluation — read when no checkpoint trained here is active. */
  const layaResources = bundledLayaDir();
  const layaRuntime = opts.laya ?? null;
  /* Screens kept while a person uses an app on a device — read, never tapped — for Laya to learn
     from (`laya/recorder.ts`). They stay in the home, under laya/recordings. */
  const layaRecorder = new LayaRecorder({
    dir: join(opts.home, "laya", "recordings"),
    read: (simulatorId) => simulators.ax(simulatorId, { patient: true }),
    deviceName: (simulatorId) => simulators.get(simulatorId).name,
    onChange: () => laya.recordingChanged(),
  });
  const laya = new LayaService({
    runtime: layaRuntime, settings, log: layaLog, recorder: layaRecorder, pressure: () => resourcesLate?.pressure() ?? "unknown",
    publish: (status) => {
      rpc.broadcast("laya.changed", status);
      const listed = layaAssist?.gate().available ?? false;
      if (listed !== assistListed) { assistListed = listed; mcpGateway.notifyToolsChanged(); }
    },
    activeEval: harnessEvalOverride(),
    baseEval: () => (layaRuntime ? readEval(join(layaRuntime.dir, "evals", "convaiinnovations-laya.json")) : null)
      ?? (layaResources ? readEval(join(layaResources, "evals", "convaiinnovations-laya.json")) : null),
    ...(opts.layaAutoInstall ? {
      autoInstall: {
        onboarded: () => spaces.listAll().length > 0,
        busy: agentsWorking,
        freeBytes: homeFreeBytes,
      },
    } : {}),
    ...(layaRuntime && layaResources
      ? { train: (o: Parameters<typeof trainCheckpoint>[1]) => trainCheckpoint({ runtime: layaRuntime, resources: layaResources, logFiles: () => layaLog.files(), recorded: () => layaRecorder.screens(), machine: opts.layaMachine ?? (() => machineState(layaRuntime.dir)) }, o) }
      : {}),
  });
  layaAssist = createLayaAssist({ laya });
  const layaShadow = new LayaShadow({ laya, log: layaLog, onLogged: () => laya.logged() });
  const browserBridge = new BrowserHostBridge({ rpc });
  /* The consent-page gate for ACTS, and the provenance that can lift it for a sign-in Realm is
     running itself. Off per space by default — see `signin.ts`. */
  const signInTickets = new SignInTickets({ settings });
  const browserBroker = new BrowserPermissionBroker({
    // A missing row degrades to "plan" — the refuse-mutations mode — never to a prompt on a ghost.
    permissionMode: (sessionId) => sessionsStore.get(sessionId)?.permissionMode ?? "plan",
    emit: (sessionId, ev) => {
      sessionService?.emitExternal(sessionId, ev);
      // The shadow reads a card's answer as the `user` label for the step it was raised for.
      layaShadow.permissionEvent(sessionId, ev);
    },
  });
  hubElicit = createHubElicitation({ broker: browserBroker, serverName: (id) => mcpServersStore.get(id)?.name ?? null });
  const libraryDetails = new LibraryFileDetailsIndex(db, () => rpc.broadcast("library.details.changed", {}), process.env.REALM_VIDEO_METADATA_BIN);
  const artifacts = new ArtifactsStore(db, settings, libraryDetails);
  const libraryViews = new LibraryViewsStore(db);
  const libraryFiles = new LibraryFilesStore(db, opts.home, (path) => libraryDetails.enqueue(path), libraryViews);
  const sessionEvents = new SessionEventsStore(db, artifacts);
  // Hoisted: `defaultAdapters()` builds live adapter instances, and failover must check membership
  // against the SAME registry the session service starts agents from — two registries would let a
  // chain accept an agent the sessions could not run.
  const adapterRegistry = opts.adapters ?? defaultAdapters();
  // "Is the model installed on this machine" — asked of the same cached probe the prompter uses, so it
  // costs nothing extra, and asked BEFORE a billed call so a machine with no Claude CLI never pays for a
  // refusal. `loggedIn === false` is a real no; null is "the CLI did not say", which is not grounds for
  // withholding the feature.
  const claudeCanAnswer = async (): Promise<boolean> => (await sessions.probe()).some((p: ProbeResult) => p.kind === "claude" && p.available && p.loggedIn !== false);
  /* The session summary writer (one model for every harness, once a session goes quiet or ends).
     Built BEFORE the service it is handed to, and reaching back into it through closures: the
     service needs the summarizer on construction, and the summarizer needs the service's probe and
     its event rail. Both are only ever called long after this line, so the cycle is a reference and
     not an order. */
  // Annotated, not inferred: the two hold references to each other, and inference would have to
  // resolve one through the other.
  const summaries: SessionSummaryService | undefined = opts.summaryGenerator
    ? new SessionSummaryService({
        // 20k events is far past any real session and far short of a memory problem; a transcript
        // longer than that is clipped from the END by the generator anyway.
        listEvents: (id) => sessionEvents.listAfter(id, 0, 20_000),
        lastSummary: (id) => sessionEvents.lastOfType(id, "summary"),
        publish: (id, ev) => sessions.publishServerEvent(id, ev, { keepsRead: true }),
        generate: opts.summaryGenerator,
        available: claudeCanAnswer,
        onError: (line) => console.error(line),
        // Wait for the session to actually go quiet. A rapid exchange otherwise pays for a recap per
        // turn, each superseded by the next before anybody reads it.
        idleMs: RECAP_AFTER_IDLE_MS,
        isIdle: (id) => sessionsStore.get(id)?.status === "idle",
      })
    : undefined;
  /* What a switch of agents hands the incoming one, written on the frontier model when this build may
     make that call and the machine can, and verbatim otherwise. */
  const handoffNotes = new HandoffNotes({
    home: opts.home, events: sessionEvents, generate: opts.handoffGenerator, available: claudeCanAnswer,
    onError: (line) => console.error(line),
  });
  /** The brief a session was started with — a delegated child's, a reviewer's, a fork's carried
   *  context, an unattended worker's — or undefined for a session the person started. A session is a
   *  child of at most one registry. */
  const agentContextOf = (id: string): string | undefined =>
    browserAgents?.extraSystemContext(id) ?? agentRuns?.extraSystemContext(id) ?? reviews?.extraSystemContext(id) ?? forks?.extraSystemContext(id) ?? runs?.extraSystemContext(id) ?? codeReview?.extraSystemContext(id);
  /* Realm learns from quiet sessions for memory (memory/extract.ts), whichever engine ran them, and
     writes only through the profile repo's own helpers — `MemoryRepoService` is the sink, typed as one
     so the compiler holds the two to the same signatures. */
  const learningSink: MemorySink = opts.memoryLearning?.sink ?? memoryRepos;
  const memoryLearner = opts.memoryLearning?.extract
    ? new SessionLearner({
        sessions: sessionsStore, events: sessionEvents, cursors: new LearnedCursors(db), sink: learningSink, settings,
        profileIdOf: scopeSeam.profileIdOf,
        carriesAgentContext: (id) => agentContextOf(id) !== undefined,
        generate: opts.memoryLearning.extract,
        available: claudeCanAnswer,
        idleMs: opts.memoryLearning.idleMs,
        // A save can push the indexes past the size that brings the tidy pass forward.
        onLearned: ({ owner }) => { memoryRepoChanged(owner); memoryTidier?.check(owner.id); },
        onError: (line) => console.error(line),
      })
    : null;
  /* …and keeps each profile's repo tidy, about weekly (memory/tidy.ts), on the same terms. It finds a
     space's folder only where the store has recorded one, so it never allocates one itself. */
  const memoryTidier = opts.memoryLearning?.tidy
    ? new MemoryTidier({
        profileIds: () => profiles.list().map((p) => p.id),
        spaceIdsOf: (profileId) => spaces.list(profileId).map((sp) => sp.id),
        folderRecorded: (spaceId) => memoryRepos.hasSpaceFolder(spaceId),
        sink: learningSink, settings,
        generate: opts.memoryLearning.tidy,
        available: claudeCanAnswer,
        onTidied: (owner) => memoryRepoChanged(owner),
        onError: (line) => console.error(line),
      })
    : null;
  /* The friend packs. Restored at boot from the words this Realm was given — the packs themselves
     ship sealed, so a Realm nobody has told a word to has nothing to show. */
  const eggs = new EggService({ settings });
  { const opened = eggs.restore(); if (opened > 0) console.log(`[eggs] ${opened} friend pack(s) unlocked`); }
  /* Codex's folders are read for its plan bars: the accounts Realm added, and its own ~/.codex only
     when a real home is named, so a test or live check never reads the machine's. */
  const defaultCodexHome = opts.codexHome ?? (opts.userHome ? join(opts.userHome, ".codex") : undefined);
  const planLimits = new PlanLimitsService({ rpc, settings,
    codexHomes: () => [
      ...(defaultCodexHome ? [{ id: defaultAccountId("codex"), home: defaultCodexHome }] : []),
      ...accountsStore.list().flatMap((a) => (a.kind === "codex" && a.configDir ? [{ id: a.id, home: a.configDir }] : [])),
    ],
    /* Antigravity's limits come from asking its CLI, which reads the account in ~/.gemini: only for
       a real home, or a stand-in agy a live check names, never the machine's from a test. */
    ...(opts.userHome || process.env.REALM_ANTIGRAVITY_BIN
      ? { antigravityLimits: () => readAntigravityLimits(agentBin("acp:antigravity")) } : {}) });
  /* Goal mode. Declared before the session service so that service can hold it, and given its own
     seam back — `deliver` goes through `sessions.send`, which is the same door a person's message
     comes through. Late-bound for the reason the machine proxy above is: the two need each other,
     and a goal cannot deliver anything until there is a session service to deliver it. */
  const goals: GoalService = new GoalService({
    rpc, goals: new GoalsStore(db),
    deliver: (sessionId, text, tag) =>
      sessions.send(sessionId, { text, attachments: [], ...(tag === "goal-start" ? {} : { goal: tag === "goal-budget" ? "budget" as const : "continuation" as const }) }, tag === "goal-start" ? "auto" : "queue"),
    // Goal mode runs on the permission new sessions get, the way leaving Plan from a phone does.
    leaveReadOnly: async (sessionId) => {
      const s = sessionsStore.get(sessionId);
      if (s && isReadOnlyMode(s.permissionMode)) {
        await sessions.setOptions(sessionId, { permissionMode: resolveDefaultPermissionMode(s.agentKind, settings.get(DEFAULT_PERMISSION_MODE_KEY)) });
      }
    },
    queued: (sessionId) => sessions.queuedFor(sessionId).length > 0,
    dropQueued: (sessionId) => sessions.dropGoalTurns(sessionId),
    // A goal started or resumed on a session whose agent connected before it: say the list changed,
    // so the turn that follows is planned against the goal tools' current descriptions.
    notifyTools: (sessionId) => mcpGateway.refreshTools(sessionId),
    // The continuation names `update_goal` as THIS agent lists it, or teaches the `GOAL COMPLETE:`
    // line when the session cannot reach the tool at all (its space switched `realm-goal` off).
    closeWith: (sessionId) => {
      const s = sessionsStore.get(sessionId);
      return s && mcpGateway.realmProvidersFor(sessionId, s.spaceId).includes(GOAL_PROVIDER_NAME) ? goalToolWireName(s.agentKind) : null;
    },
    stopped: (sessionId) => notifications.goalStopped(sessionId),
    log: (line) => console.log(line),
  });
  // Read once, for system.info and the Move sheet both.
  const machineNameRead = machineName();
  // The panes a message can hand over as cards, read as it is sent (`tab-context.ts`).
  const tabContext = new TabContextReader({
    items, browsers: browsersStore, bridge: browserBridge, terminals, simulators, home: opts.home,
    documents: { get: (id) => documents.get(id), rootOfWorkspace: (id) => documents.rootOfWorkspace(id), read: async (id, path) => (await documents.read(id, path)).text },
  });
  const deferred = new DeferredDelegation(db);
  const hostedChildren = new HostedChildren(settings);
  const hostRouter = new HostRouter({
    store: new HostSessionsStore(db),
    outbox: new HostOutboxStore(db),
    dial: async (hostId) => {
      const host = cloudHosts.reach(hostId);
      if (host && cloud.hidden(host)) throw disconnectedError(host.provider, host.account!);
      if (host?.endpoint?.kind !== "ssh-tunnel") return dialDirect(host, hostId, await hostTokens.get(hostId));
      return tunnels.dialThrough(hostId, async (port) => connectHost(cloudHostTarget(host, hostId, await hostTokens.get(hostId), port)), { linger: false });
    },
    knows: (id) => cloud.runsOn(id),
    exists: (id) => cloudHosts.reach(id) !== null,
    stopped: (id) => computerEdits.stopped(id),
    heldChanged: (id) => {
      const held = hostRouter.heldOf(id);
      if (held) rpc.broadcast("sessions.held.changed", { sessionId: id, held });
    },
    session: (id) => sessionsStore.get(id),
    children: (id) => sessionsStore.listDispatchedBy(id),
    adopt: (leadId, there): Session => sessions.adoptHosted(leadId, there),
    relay: (id, child) => hostedChildren.note(id, child),
    delegationChanged: (leadId, running, childId) => rpc.broadcast("delegation.changed", { sessionId: leadId, running, ...(childId ? { childId } : {}) }),
    spaceName: (id) => spaces.get(id)?.name ?? null,
    hostName: (id) => cloudHosts.reach(id)?.name ?? null,
    emit: (id, ev) => sessions.emitExternal(id, ev),
    restoreOptions: (id, o) => { sessionsStore.update({ id, ...o }); },
    log: (line) => console.error(line),
    idleLinkMs: opts.hostLinkIdleMs,
  });
  // A process that closed one app and boots another (a test, a script) must not end the new one's agents.
  (opts.agentChildren ?? agentChildren).open();
  const sessions = new SessionService({ db, rpc, queueStore: new QueueStore(db, opts.home), tabs: tabContext, hostRouter, machineName: () => machineNameRead, sessions: sessionsStore, events: sessionEvents, items, spaces, projects, environments, settings, worktrees, ports, terminals, adapters: adapterRegistry, skills, gateway: mcpGateway, memory, agentMemory, checkpoints, sandbox, browserPermissions: browserBroker, computerGrants, titleGenerator: opts.titleGenerator, userHome: opts.userHome, summaries, handoffNotes, planLimits,
    accounts: {
      envFor: (kind, accountId) => accounts.envFor(kind, accountId),
      accountFor: (kind, accountId) => accounts.accountFor(kind, accountId),
      carry: (kind, providerSessionId, fromId, toId, cwd) => accounts.carry(kind, providerSessionId, fromId, toId, cwd),
      rehome: (kind, providerSessionId, accountId, cwd) => accounts.rehome(kind, providerSessionId, accountId, cwd),
    },
    moves: {
      git: checkpointGit,
      createWorktree: async (input) => {
        const env = await envService.createWorktree(input);
        rpc.broadcast("environments.changed", { spaceId: env.spaceId });
        return env;
      },
      // A worktree a failed move made moments ago and handed to nobody: off disk, then its row.
      discardWorktree: async (env, sourcePath) => {
        await worktrees.discard(sourcePath, env.path, env.branch ?? "");
        environments.delete(env.id);
        rpc.broadcast("environments.changed", { spaceId: env.spaceId });
      },
    }, documents, goals, views: appViews, toolImages: new ToolImages(toolImagesDir(opts.home)),
    // What the idle reaper must leave running between turns. Read at sweep time, long after every
    // service named here exists.
    keepEngine: (sessionId) => goals.get(sessionId)?.status === "active"
      || (runs?.listLive().some((r) => r.sessionId === sessionId) ?? false)
      || delegationEngine.involves(sessionId),
    awaitsGoal: (sessionId) => delegationEngine.awaitsGoal(sessionId),
    neverBegan: (sessionId) => agentRuns?.neverBegan(sessionId) ?? false,
    handsBackPlan: (sessionId) => delegationEngine.awaitsReport(sessionId),
    // Sooner when memory is short; never for an engine holding a command its agent backgrounded.
    adaptIdle,
    backgroundShells: () => resourcesLate?.backgroundShells() ?? Promise.resolve(new Set<string>()),
    teammates: { joinedNote: (id) => teammates?.joinedNote(id) ?? "" },
    uncollectedNote: (id) => agentRuns?.uncollectedNote(id) ?? "",
    childRequests: { opened: (id, card) => childRequestsLate?.opened(id, card), closed: (response) => childRequestsLate?.closed(response) },
    deferred, liveDelegatedRuns: (id) => delegationEngine.liveRuns(id),
    passMentions: async (id, text, refs) => {
      const woken = team && refs.some((r) => r.kind === "role") ? await team.passMentioned(id, text, refs) : refs;
      return woken.some((r) => r.kind === "agent") && teammates ? teammates.passMentioned(id, text, woken) : woken;
    },
    teammateHome: {
      contextFor: (id) => team?.contextFor(id), seen: (session) => team?.seen(session),
      compactWindowFor: (id) => team?.compactWindowFor(id),
      ...(opts.teammates?.idleCompactMs === undefined ? {} : { idleCompactMs: opts.teammates.idleCompactMs }),
      afterCompaction: (id) => team?.afterCompaction(delegationEngine.runsOf(id)),
    },
    // The session-event rail, fanned out: the notifications feed AND the durable-run supervisor read
    // the SAME event off the same hook, so a run settles off exactly the status transition the feed
    // reports rather than off a poll of its own (runs/service.ts).
    notifications: {
      handleSessionEvent: (session, ev) => {
        notifications.handleSessionEvent(session, ev); runs?.handleSessionEvent(session, ev); team?.handleSessionEvent(session, ev); board?.handleSessionEvent(session, ev);
        memoryLearner?.handleSessionEvent(session, ev);
        // The usage hook reads the month's spend back from the saved events, and this runs BEFORE the
        // event is saved — in the same call, so a microtask later it is there.
        if (ev.type === "usage") queueMicrotask(() => usage?.handleSessionEvent(session, ev));
      },
      probeResults: (results) => notifications.probeResults(results),
      workChanged: (id) => notifications.workChanged(id),
    },
    // One hook fanning out to BOTH delegation registries. `parentInterrupted` goes to either service
    // (they share the one engine, which owns the registry); the per-child seams try each registry —
    // a session is a child of at most one.
    failover: {
      turnStarted: (id, msg) => failover?.turnStarted(id, msg),
      cancel: (id) => failover?.cancel(id),
      release: (id) => failover?.release(id),
      close: () => failover?.close(),
      onError: (session, message) => { failover?.onError(session, message); },
      extraSystemContext: (id) => failover?.extraSystemContext(id),
    },
    browserAgents: {
      parentInterrupted: (id) => { delegationEngine.dropWaiting(id, "stopped"); browserAgents?.parentInterrupted(id); prTools?.release(id); },
      startedByPerson: (id) => delegationEngine.startedByPerson(id),
      dropWaiting: (id) => delegationEngine.dropWaiting(id, "stopped"),
      release: (id) => { delegationEngine.dropWaiting(id, "gone"); browserAgents?.release(id); agentRuns?.release(id); hostedChildren.release(id); reviews?.release(id); asks?.release(id); forks?.release(id); runs?.release(id); codeReview?.release(id); prTools?.release(id); teammates?.release(id); team?.release(id); void handoffNotes.release(id).catch(() => {}); void toolResults.release(id).catch(() => {}); },
      extraSystemContext: agentContextOf,
      skillsFilter: (id) => agentRuns?.skillsFilter(id) ?? runs?.skillsFilter(id) ?? null,
      afterCompaction: (id) => agentRuns?.afterCompaction(id),
      modeSet: async (id, mode) => { await agentRuns?.cascadeMode(id, mode); },
    } });
  sessionService = sessions;
  // A sub-agent's cards, carried to the session that started it (`agent_reply`).
  const childRequests = new ChildRequests({ settings, sessions, events: sessionEvents, broker: browserBroker, batchMs: opts.childRequests?.batchMs,
    leadOf: (id) => agentRuns?.record(id)?.parentSessionId ?? null });
  childRequestsLate = childRequests;
  // The delegation stack (Plan 11 W5 + Plan 13 W1): ONE engine (settle/drain + one-run-per-parent,
  // shared across both tools), the browser-agent registry, the agent_run registry, and the
  // `realm-agent` provider serving `browser_agent_run` + `agent_run`. A delegated child is a REAL
  // session whose specialization all rides existing seams — see each service's class doc comment,
  // including the bypass-is-never-inherited rule both tools carry.
  const delegationTree: DelegationTree = {
    parentOf: (id) => { const s = sessionsStore.get(id); return s && isChild(s) ? s.dispatchedBy!.sessionId : null; },
    strain: (id) => { const s = sessionsStore.get(id); return s && agentRuns ? agentRuns.strain(id, s.agentKind) : null; },
  };
  const delegationEngine: DelegationEngine = new DelegationEngine({
    sessions, atOnce: () => opts.agentRun?.atOnce ?? resourcesLate?.agentsAtOnce() ?? agentsAtOnce(null, "unknown"),
    onChange: (parentSessionId, childSessionId, placesOnly) => announceDelegation(rpc, delegationEngine, parentSessionId, childSessionId, placesOnly, delegationTree),
  });
  browserAgents = new BrowserAgentService({ settings, sessions, rpc, engine: delegationEngine, skillsRoot: skills.root, fallbackKind: opts.browserAgent?.fallbackKind, timeouts: opts.browserAgent?.timeouts });
  agentRuns = new AgentRunService({ settings, sessions, rpc, engine: delegationEngine, environments: envService, skills, otherDelegation: browserAgents, items,
    deferred, fallbackKind: opts.agentRun?.fallbackKind ?? opts.browserAgent?.fallbackKind, timeouts: opts.agentRun?.timeouts, maxDepth: opts.agentRun?.maxDepth,
    strain: { memory: () => resourcesLate?.pressure() ?? "unknown", plans: () => planLimits.list() },
    // A model named by a delegating agent resolves against the same probe rows the model picker
    // draws, so "GPT-6 Luna" in a tool call and "GPT-6 Luna" in the picker are the same model.
    // `refresh` is only reached once the rows are too old to trust a "no such model", so it forces:
    // an unforced read would hand back those same rows and refresh behind the refusal.
    models: { known: () => sessions.probeCached(), refresh: () => sessions.probe({ force: true }), kinds: Object.keys(adapterRegistry) as AgentKind[] },
    // A teammate's task runs in the teammate's mode and is listed under it (teammates/service.ts).
    teammates: { childOf: (parentId) => team?.childOf(parentId) ?? null },
    childRequests });
  // Children named before they were named by their task wear "Agent: <first line>"; renamed once,
  // here, wherever that string is still exactly what both rows say.
  agentRuns.retitleLegacyChildren();
  agentRuns.recoverDeferredReports();
  agentRuns.settleCutOffChildren();
  browserAgents.retitleLegacyChildren();
  // A teammate the person adds is `agent_start` with the person asking (`delegation/teammates.ts`).
  teammates = new Teammates({ agentRuns, sessions, events: sessionEvents, goals, settings,
    announce: (leadId) => announceDelegation(rpc, delegationEngine, leadId, undefined, undefined, delegationTree) });
  // The reviewer recipe (W3): same engine, read-only cap, review-origin children. `otherDelegation`
  // fans across BOTH sibling registries — no delegated child of any kind may mint a reviewer.
  const agentRunsFinal = agentRuns, browserAgentsFinal = browserAgents;
  reviews = new ReviewService({ settings, sessions, rpc, engine: delegationEngine, environments, notifications,
    otherDelegation: { isChild: (id) => agentRunsFinal.isChild(id) || browserAgentsFinal.isChild(id) },
    fallbackKind: opts.review?.fallbackKind ?? opts.agentRun?.fallbackKind ?? opts.browserAgent?.fallbackKind, timeouts: opts.review?.timeouts });
  /* `realm-simulator`: the simulator pane, as tools. Built here, ahead of the browser provider, because
     the browser tools ask it one question before opening a URL — is this serve-sim's stream of a
     simulator? — and a refusal naming `simulator_open` needs the thing that answers for it. Registered
     further down, beside `realm-vm`, so the settings list keeps the panes that show a screen together. */
  const simulatorTools = createSimulatorAgentProvider({
    mcp, simulators, items, broker: browserBroker, rpc, probe: opts.simulatorToolchain,
    // Laya's shadow hears every tap, swipe, key and keystroke the input tools send, as it hears
    // realm-computer's acts: asked off the step's path, answered to nobody, logged beside what the
    // agent actually did.
    observe: layaShadow.observe,
    assist: layaAssist,
    // A toolchain that turns up (or goes) changes what sessions may list, and what the provider's
    // settings row has to say — both are told rather than left to find out on their next fetch.
    onOfferedChange: () => { mcpGateway.notifyToolsChanged(); rpc.broadcast("mcp.changed", {}); },
  });
  /** Who a session is, for the cursor its acts are drawn as on a page, a machine or Realm's own window. */
  const actorOf = (sessionId: string): BrowserActor | null => {
    const s = sessionsStore.get(sessionId);
    return s ? { sessionId, agentKind: s.agentKind } : null;
  };
  mcpGateway.registerProvider(createBrowserAgentProvider({
    browsers: browsersStore, projects, spaces, browserService: browsers, mcp, bridge: browserBridge, broker: browserBroker, rpc,
    constraints: browserAgents, signIn: signInTickets, simulatorStreams: simulatorTools,
    // Laya's shadow hears every act on a page as it hears the computer's and the simulator's, and a
    // walk asks its Assist for a label nothing matches while — only while — that is open.
    observe: layaShadow.observe, assist: layaAssist,
    // The space folder, for `browser_upload`'s default readable root. Same resolver the documents
    // tools use, so "inside this space" means one thing across the app.
    documents: { rootForSpace: (spaceId) => { try { return documents.rootForSpace(spaceId); } catch { return null; } } },
    // Saved sign-ins are a profile's own: the credential tools name the session's profile to main.
    profileOf: (spaceId) => spaces.get(spaceId)?.profileId ?? null,
    transcript: { note: (sessionId, ev) => sessionService?.publishServerEvent(sessionId, ev) },
    actorOf,
  }));
  // Plan 20's interjection. `delegated` fans across all THREE registries: a delegated child of any
  // kind is never a valid asker, and a target only for the session that started it once its run is
  // over (`parentOf`) — mid-run, its own parent is waiting on it. `permissions` is the SAME broker the
  // browser tools gate on — the card appears on the asker, which is where the blocked call is.
  const reviewsFinal = reviews;
  asks = new AskService({
    sessions, engine: delegationEngine,
    delegated: { isChild: (id) => browserAgentsFinal.isChild(id) || agentRunsFinal.isChild(id) || reviewsFinal.isChild(id),
      parentOf: (id) => agentRunsFinal.record(id)?.parentSessionId ?? null },
    permissions: browserBroker,
    timeouts: opts.ask?.timeouts,
  });
  mcpGateway.registerProvider(createRealmAgentProvider(browserAgents, mcp, agentRuns, reviews, asks, childRequests));
  /* The Code Review page's server side: `gh` behind a cache, and the reviewer a person runs from the
     page on the same engine as every other delegated run — read-only, depth-1 (the toolset closure
     above takes the delegation tools off it), and with no path from its findings to a posted review. */
  const codeReviewGh = opts.codeReview?.gh ? new GhClient(ghRunner(opts.codeReview.gh)) : null;
  codeReview = new CodeReviewService({
    gh: codeReviewGh,
    settings, rpc, sessions, engine: delegationEngine, spaces, projects, items, profiles, git: gitCapture, home: opts.home,
    timeouts: opts.codeReview?.timeouts,
  });
  /* `realm-ui`: questions asked on Realm's own card, with fields only Realm can fill. On by default and
     in every mode — it can only ask, and an answer is the user's click. The model field offers what a
     sub-agent can be put on, from the same catalog `delegation.models` answers with. */
  const agentRunsForUi = agentRuns;
  mcpGateway.registerProvider(createUiAgentProvider({
    mcp, broker: browserBroker, session: (id) => sessions.get(id), models: (id) => agentRunsForUi.catalogFor(id), branches: listBranches,
    folder: (path) => pickFolder({ userHome, realmHome: opts.home }, path),
  }));
  // The one provider a space has to switch ON: it reaches every app on the Mac.
  mcpGateway.registerProvider(createComputerAgentProvider({ mcp, bridge: browserBridge, broker: browserBroker, allowlist: computerAllowlist, grants: computerGrants, observe: layaShadow.observe, assist: layaAssist }));
  /* The `realm-terminal` provider: a pty an agent can type into and read back. On by default, and
     the reasoning is the blast radius — every harness already has a shell tool, so this adds no
     ability to run commands that was not there. What it adds is a terminal that TALKS BACK, which is
     the only way to reach an interactive login, and a visible pane instead of a hidden subprocess.
     The narrowings that matter are inside the provider: a password prompt is refused in every mode,
     and a terminal this session did not open prompts even under bypassPermissions. */
  /* The sign-in flow rides on both: a terminal that talks back and a pane to put the consent page
     in. It is handed to the terminal provider rather than the browser one because the terminal is
     where it starts and where the code is typed back. */
  const signInFlow = new SignInFlow({ terminals, browsers, tickets: signInTickets });
  mcpGateway.registerProvider(createTerminalAgentProvider({
    terminals, rows: terminalsStore, items, mcp, broker: browserBroker, rpc, signIn: signInFlow,
  }));
  /* `realm-app`: Realm's own interface, read and pressed. Off until a space asks, on
     `realm-computer`'s reasoning — that one reaches every app on the Mac, this one reaches the
     window the user answers questions in. The refusal that makes it survivable lives in main, where
     the live DOM is (`app-drive.ts`). */
  const appDrives = new AppDriveLedger();
  mcpGateway.registerProvider(createAppUiProvider({ mcp, bridge: browserBridge, broker: browserBroker, actorOf, ledger: appDrives }));
  // Plan 22 W2: the `realm-docs` provider — search/list/open/progress over the space's own folder.
  // One extractor for the process: PDF text is memoized across every session's searches.
  const extractor = new TextExtractor();
  mcpGateway.registerProvider(createDocsAgentProvider({
    mcp, extractor,
    rootForSpace: (spaceId) => { try { return documents.rootForSpace(spaceId); } catch { return null; } },
    listForSpace: (spaceId, dir) => documents.list(documents.open({ spaceId }).documentsId, dir),
    openPath: (p) => documents.openPath(p),
    clearPdfMarks: (spaceId, abs, by) => documents.clearPdfMarks(spaceId, abs, by),
    placeOf: (sessionId) => { const s = sessionsStore.get(sessionId); return s ? { environmentId: s.environmentId, cwd: s.cwd } : null; },
    reveal: (abs) => revealInFinder(abs),
    progressForSpace: (spaceId, path) => documents.progressRead(documents.open({ spaceId }).documentsId, path),
    readForSpace: async (spaceId, path) => {
      const { rel, abs } = namedInRoot(documents.rootForSpace(spaceId), path);
      const st = await stat(abs).catch(() => null);
      if (!st) throw new Error(`no such file: ${rel}`);
      if (!st.isFile()) throw new Error(`${rel} is not a file`);
      return { path: rel, text: await extractor.text(abs) };
    },
    panesForSpace: (spaceId) => items.list(spaceId).filter((i) => i.kind === "documents" && !i.archived).flatMap((i) => {
      try {
        const ws = documents.get(i.refId);
        return [{ title: i.title, root: documents.rootOfWorkspace(i.refId), openPaths: ws.openPaths, activePath: ws.activePath }];
      } catch { return []; }
    }),
    pdfPage,
    latexForSpace: (spaceId) => latex.compilesForSpace(spaceId),
  }));
  // Boards: pictures of screen cards, drawn by main's hidden window and kept in Realm's cache.
  const cardPictures = new CardPictures({
    dir: join(opts.home, "cache", "card-pictures"),
    page: (spaceId, board, card) => cardPage(documents.rootForSpace(spaceId), board, card, libraries),
    serve: (page) => appViewServer.serveAgentView(page),
    release: (url) => appViewServer.release(url),
    snap: async (job) => Buffer.from(((await browserBridge.call("cardPicture", job)) as { png: string }).png, "base64"),
  });
  // Boards: the agent's side of BoardService, which stays the one writer of every board.
  mcpGateway.registerProvider(createCanvasAgentProvider({
    mcp, boards: canvas,
    folders: (spaceId) => ({ primary: documents.rootForSpace(spaceId), all: environments.list(spaceId).map((e) => e.path) }),
    openBoards: (spaceId) => items.list(spaceId).filter((i) => i.kind === "documents" && !i.archived).flatMap((i) => {
      try {
        const ws = documents.get(i.refId);
        const root = documents.rootOfWorkspace(i.refId);
        return ws.openPaths.filter((p) => p.endsWith(BOARD_SUFFIX) && (root || isAbsolute(p))).map((p) => ({ path: resolve(root ?? "/", p), showing: p === ws.activePath }));
      } catch { return []; }
    }),
    // The agent's name as its transcript shows it ("Gemini", not "Acp:gemini"); the board draws its mark by that name.
    authorOf: (sessionId) => { const kind = sessionsStore.get(sessionId)?.agentKind; return (kind && AGENT_META[kind]?.label) || "agent"; },
    pictures: { windowOpen: () => browserBridge.level === "window", picture: (spaceId, board, card, o) => cardPictures.picture(spaceId, board, card, o) },
    symbolNotice: async (spaceId, board, card) => (await cardPage(documents.rootForSpace(spaceId), board, card, libraries)).notice,
    figma,
  }));
  // Plan 25 W4, on the same terms: off until a space asks for it, a card per MACHINE rather than per
  // tool, and the card kept in bypassPermissions. Registered here and not conditionally — the
  // gateway's own per-space enablement is what decides whether a session sees the tools.
  const machineAllowlist = new MachineAllowlist({ settings });
  mcpGateway.registerProvider(createMachineAgentProvider({ mcp, machines, broker: browserBroker, allowlist: machineAllowlist, rpc, actorOf }));
  /* On by default, unlike `realm-vm` above it: a simulator is a device on THIS Mac that the agent's
     own shell can already boot and install onto with `xcrun simctl`, so the tools add no reach — they
     add the pane, which is the point. Whether a session sees them at all is the toolchain's answer
     (`offered`) and the space's switch, like every other provider. */
  mcpGateway.registerProvider(simulatorTools);
  /* Goal mode's two tools, listed on every session and refused on one with no goal running — see
     the provider. Registered after the session service exists because the goal service it wraps
     delivers through it. */
  mcpGateway.registerProvider(createGoalProvider({ goals, mcp }));
  /* `realm-workspace`: what is in the space, what is on screen, what the other sessions here said, and
     the one tool that brings a closed pane back. Read from the stores and the saved view rather than
     the DOM — the app-ui provider's own argument for why clicking is the fragile route. */
  const turnOf = (id: string) => sessionEvents.listOfTypes(id, ["user_message"], { limit: 1 })[0]?.seq ?? null;
  // `pr_wait` and `pr_status`, on the watcher and the teammates' store made further down.
  prTools = createPrTools({
    watcher: () => prWatcher, gh: codeReviewGh, sessions: sessionsStore, messages: sessions, git: gitCapture,
    openedPrs: (s) => teammatesStore.openedPrs(s.id, s.status),
  });
  mcpGateway.registerProvider(createWorkspaceProvider({
    mcp, sessions: sessionsStore, events: sessionEvents, items, spaces, profiles, settings, documents, bridge: browserBridge, rpc,
  }, [
    createSessionOpenTools({
      sessions, items, spaces, settings, broker: browserBroker, rpc,
      defaultMode: (kind) => resolveDefaultPermissionMode(kind, settings.get(DEFAULT_PERMISSION_MODE_KEY)),
      placeModel: (caller, model) => agentRunsFinal.placeModel(caller, model),
      delegated: { isChild: (id) => browserAgentsFinal.isChild(id) || agentRunsFinal.isChild(id) || reviewsFinal.isChild(id) },
      turnOf,
    }),
    createSessionForkTools({
      sessions: sessionsStore, broker: browserBroker,
      // Built further down, after the session service; the tools only run once the app is up.
      forks: { forkNow: (id, o) => forks!.forkNow(id, o), mergeBack: (id, summary) => forks!.mergeBack(id, summary) },
      defaultMode: (kind) => resolveDefaultPermissionMode(kind, settings.get(DEFAULT_PERMISSION_MODE_KEY)),
      placeModel: (caller, model) => agentRunsFinal.placeModel(caller, model),
      delegated: { isChild: (id) => browserAgentsFinal.isChild(id) || agentRunsFinal.isChild(id) || reviewsFinal.isChild(id) },
    }),
    createSpacesTools({
      spaces, projects, sessions, settings, broker: browserBroker, rpc, userHome, realmHome: opts.home,
      turnOrigin: (id) => team?.turnOrigin(id) ?? "something other than the person",
      turnOf,
    }),
    createProjectTools({
      spaces, projects, sessions, broker: browserBroker, rpc, userHome, realmHome: opts.home,
      turnOrigin: (id) => team?.turnOrigin(id) ?? "something other than the person",
      open: (input) => openProject({ profiles, spaces, projects, environments }, input),
    }),
    createSettingsTools({ settings, themes, broker: browserBroker, rpc }),
    prTools,
    // `machine_status`: the Mac's memory and what of Realm's is heavy, read before heavy work.
    createMachineStatusTools({
      report: async () => {
        if (!resourcesLate) throw new Error("Realm is still starting; ask again in a moment.");
        return resourcesLate.snapshot();
      },
      processes: () => machineProbe.processes(),
      server: () => serverMemory.status(),
      inSpace: (part, spaceId) => {
        if (!part.ownerId) return false;
        switch (part.category) {
          case "engines": return sessionsStore.get(part.ownerId)?.spaceId === spaceId;
          case "terminals": return terminals.list(spaceId).some((t) => t.terminalId === part.ownerId);
          case "browsers": return browsersStore.get(part.ownerId)?.spaceId === spaceId;
          case "simulators": return simulatorsStore.list(spaceId).some((s) => s.udid?.toUpperCase() === part.ownerId!.toUpperCase());
          default: return false;
        }
      },
    }),
    createCatalogTools({
      catalog: (sessionId, spaceId) => mcpGateway.catalogFor(sessionId, spaceId),
      connections: (spaceId) => mcp.list(spaceId).servers,
      skills: (spaceId) => skills.list(spaceId),
      items, laya: () => laya.currentMode(),
    }),
    createEnvironmentTools({
      environments: envService, sessions, broker: browserBroker, rpc,
      turnOrigin: (id) => team?.turnOrigin(id) ?? "something other than the person",
    }),
    createNotifyTools({ notifications, sessions: sessionsStore, settings }),
    createConnectionTools({
      mcp, sessions, broker: browserBroker, rpc,
      policyChanged: (spaceId) => mcpGateway.notifyPolicyChanged(spaceId),
      turnOrigin: (id) => team?.turnOrigin(id) ?? "something other than the person",
    }),
  ]));
  /* Any goal that was running when Realm last closed is parked rather than resumed. A desktop app is
     relaunched by someone opening it, sometimes days later and usually to do something else — see
     `parkOnBoot`. */
  { const parked = goals.parkOnBoot(); if (parked > 0) console.log(`[goal] parked ${parked} goal(s) that were running at shutdown`); }
  // The graphify CLI seam (probe + `graphify update`). Only the space's checkout path crosses into
  // it — it never learns what a space or a database is.
  const graphify = new GraphifyService({ rootForSpace: (id) => documents.rootForSpace(id) });
  const lectures = new LectureService({ spaces, documents });
  const plynn = new PlynnService({ spaces, settings, documents, meetingsDir: opts.plynnMeetingsDir });
  // Durable runs: a goal that owns a session across attempts and survives restarts. Not on the
  // delegation engine on purpose — nobody is blocked on a run, so its state is a row and its settle
  // rides the session-event hook above (runs/service.ts).
  const schedulesStore = new SchedulesStore(db);
  runs = new RunService({ store: new RunsStore(db), settings, sessions, rpc, environments: envService, skills, notifications,
    scheduleMode: (id) => schedulesStore.get(id)?.permissionMode ?? null,
    // A run a schedule fired may owe its schedule something once it is over (archiving a success).
    // Read through the variable, which is assigned on the next statement and before any run settles.
    onSettled: (run) => { schedules?.runSettled(run); },
    fallbackKind: opts.agentRun?.fallbackKind ?? opts.browserAgent?.fallbackKind });
  // Scheduled tasks: the clock in front of the runs above. It owns a timer and they deliberately do
  // not — every fact this one acts on is a column, so a restart replays from the row rather than
  // from anything the process was holding (schedules/service.ts). Started after boot recovery below,
  // not here, so a catch-up firing lands in a world whose live runs have already been reconciled.
  schedules = new ScheduleService({
    store: schedulesStore, runs, rpc,
    spaceExists: (id) => Boolean(spaces.get(id)),
    // A teammate's clock writes into its chat (made just below), not into a run.
    teammates: { clockFired: (schedule) => team?.clockFired(schedule) ?? "gone" },
    // The session's sidebar row: an item, archived the way the row's own Archive does it.
    archiveSession: (sessionId, archived) => {
      const item = items.findByRefId(sessionId);
      if (!item || item.kind !== "session" || item.archived === archived) return;
      items.update({ id: item.id, archived });
      rpc.broadcast("items.changed", { spaceId: item.spaceId });
    },
  });
  /* The `realm-schedule` provider — how a session puts work on the clock from inside a conversation,
     rather than only from the Schedules page. Registered HERE and not up with the other providers
     because it wraps the service declared on the line above; the gateway's per-space enablement is
     what decides whether a session actually sees the tools. */
  mcpGateway.registerProvider(createScheduleAgentProvider({
    schedules, mcp, sessions, broker: browserBroker,
    turnOrigin: (id) => team?.turnOrigin(id) ?? "something other than the person",
    runs,
  }));
  /* Teammates (teammates/service.ts): permanent agents in a space, each with its own chat, kept in the
     table the first Teams' roles were. `realm-team` is listed in every session of a space that has one. */
  const teammatesStore = new TeammatesStore(db);
  { const filled = teammatesStore.backfill(); if (filled > 0) console.log(`[teammates] ${filled} role(s) from the first Teams brought through as teammates`); }
  team = new TeammatesService({
    store: teammatesStore, spaces, environments, sessions, engine: delegationEngine, rpc, schedules, broker: browserBroker,
    ...(opts.teammates?.clockTurnMs ? { clockTurnMs: opts.teammates.clockTurnMs } : {}),
    defaultMode: (kind) => resolveDefaultPermissionMode(kind, settings.get(DEFAULT_PERMISSION_MODE_KEY)),
    toolsChanged: () => mcpGateway.notifyToolsChanged(),
    requestedMode: (id) => agentRuns?.record(id)?.mode?.requested,
    // Built below; no tool or window asks before the server is up.
    usage: { teammates: (p) => usage!.teammates(p) },
  });
  mcpGateway.registerProvider(createTeammatesProvider({
    store: teammatesStore, teammates: team, mcp, board: () => board!,
    manage: new TeamManageTools({
      team, schedules, sessions, broker: browserBroker, userHome, realmHome: opts.home,
      defaultMode: (kind) => resolveDefaultPermissionMode(kind, settings.get(DEFAULT_PERMISSION_MODE_KEY)),
    }),
    across: new CrossSpaceTeamTools({ team, spaces, sessions, broker: browserBroker }),
  }));
  /* `realm-memory`: the memory repo's tools, on by default and listed only where the space's profile
     has a repo — which every profile has unless its repo was detached. Every engine saves and searches
     through them; the index itself travels in each session's context. A save repaints every open memory
     row of the profile. */
  mcpGateway.registerProvider(createMemoryAgentProvider({ repos: memoryRepos, mcp, onChanged: memoryRepoChanged }));
  // The durable ship log (Plan 14 W1): GitWriteService stays a pure git service — the recorder is the
  // one seam through which a settled ship becomes a row, and the broadcast rides the same write so a
  // History tab already open sees the ship land.
  // Global search (Plan 16 W1). The service reads; the index writes live in the stores' own choke
  // points (SessionEventsStore.append, ItemsStore) so no producer can skip them.
  const search = new SearchService({ db, settings, profiles, spaces, skills, memory, memoryRepos });
  // Model prices and context windows for the picker (public catalog, cached in `settings`). Nothing
  // depends on it: every method returns rows, and an unreachable catalog returns the stale ones.
  const modelCatalog = new ModelCatalogService({ settings });

  // The CLI manager reads the same probe every other caller does, so an install card and this service
  // never disagree about whether an agent is there. The installer's afterRun is what makes a finished
  // install visible: it bypasses both caches before the `cli.done` event goes out.
  const cli = new CliService({ probe: (o) => sessions.probe(o), codexRoot: realmCodexRoot(opts.home), ...opts.cli });
  const cliInstaller = new CliInstaller({
    onOutput: (e) => rpc.broadcast("cli.output", e),
    onDone: (e) => rpc.broadcast("cli.done", e),
    afterRun: () => cli.refresh(),
    // The same injection the version check gets, and for the same reason one step further along: a
    // suite must not reach a registry, and it must not RUN a package manager or a vendor updater on
    // the developer's machine either. Production passes neither and gets the real spawn and env.
    env: opts.cli?.env,
    spawnImpl: opts.cli?.spawnImpl,
    // Production only gets the real download; a suite passes its own or none, like the spawn above.
    download: opts.cli ? opts.cli.download : new CodexDownloader({ root: realmCodexRoot(opts.home) }),
  });
  /* The first run's sign-in (`agentSignIn.*`): the CLI's own login, in a pty with no space around it.
     A clean exit is confirmed by a fresh probe of that one agent. The CLI manager's env too,
     for the reason the installer takes it: a suite's PATH must be the one the test built, so no
     `createApp` in a suite can find — let alone start — the developer's real `codex login`. */
  const agentSignIn = new AgentSignInService({
    rpc, probe: (kind) => sessions.probeAgent(kind), env: opts.cli?.env,
    // An added account's sign-in already asked that account fresh; the CLI's own account did not.
    onDone: (kind, accountId) => { if (!accountId && hasAccounts(kind)) accounts.signedIn(defaultAccountId(kind)); },
  });
  /* The accounts each agent CLI runs on: folders under this home, signed in by the sign-in above, and
     the folder variable a session's engine starts under (read back through the hook the sessions hold). */
  const accounts: AccountsService = new AccountsService({
    home: opts.home, store: accountsStore, rpc, signIn: agentSignIn,
    probe: opts.accounts?.probe ?? (async () => ({ signedIn: null, email: null, plan: null })),
    logout: opts.accounts?.logout, defaults: opts.accounts?.defaults,
    sessions: {
      busy: (accountId) => accountsStore.sessionsOn(accountId).some((id) => { const st = sessionsStore.get(id)?.status; return st === "running" || st === "waiting_permission"; }),
      stopOn: async (accountId) => { await Promise.all(accountsStore.sessionsOn(accountId).map((id) => sessions.stopAgent(id))); },
    },
  });
  // Spend and activity for Settings → Usage, and the budget watcher behind it. Reads only; the one
  // thing it writes is the budget row, and the one thing it emits is a threshold notification.
  usage = new UsageService({ db, settings, catalog: modelCatalog, notifications,
    codexHome: opts.codexHome ?? (opts.userHome ? join(opts.userHome, ".codex") : null) });
  // Session forks (Plan 16 W3). `createSession` is SessionService's own create — the fork's session
  // is a session like any other (item, broadcast, adapter check), just dispatched by "fork".
  forks = new ForkService({ adapters: adapterRegistry, checkpoints: new CheckpointsStore(db), environments, envService, worktrees,
    sessionsStore, events: sessionEvents, settings, git: checkpointGit, rpc,
    // A fork is a session like any other, so it takes the LISTED overload and gets an item.
    createSession: (input) => sessions.create({ ...input, unlisted: false }),
    capture: (input) => checkpoints.capture(input),
    send: (id, msg, delivery) => sessions.send(id, msg, delivery) });
  // Failover. Its three effects all land back on the session service — put an event on the
  // transcript, replay the turn, tear the adapter down — which is why it is built here rather than
  // beside the stores it reads.
  failover = new FailoverService({
    sessions: sessionsStore, events: sessionEvents, settings, adapters: adapterRegistry,
    emit: (id, ev) => sessions.emitExternal(id, ev),
    resend: (id, msg) => sessions.resendTurn(id, msg),
    stop: (id) => sessions.stopAgent(id),
    probe: (opts) => sessions.probe(opts),
    carriedClaude: () => runsCarriedClaude(),
    accounts: { accountFor: (kind, id) => accounts.accountFor(kind, id), others: (kind, id) => accounts.others(kind, id) },
  });
  // Importing the agent CLIs' own history (transcripts, memory folders, skills). Reads ~/.claude,
  // ~/.codex and ~/.cursor and never writes them; everything it produces lands in this database or
  // under Realm's home.
  const importRoots = defaultRoots(opts.userHome ?? opts.home);
  if (opts.claudeDir) importRoots.claude = opts.claudeDir;
  if (opts.codexHome) importRoots.codex = opts.codexHome;
  const imports = new ImportService({ home: opts.home, db, rpc, spaces, profiles, projects, environments,
    sessions: sessionsStore, events: sessionEvents, items, settings, memory, roots: importRoots,
    moveSession: (id, spaceId, place) => { sessions.moveToSpace(id, spaceId, place); } });
  const ships = new ShipsStore(db);
  /* Pull requests kept live while a tab, a Changes pane or a ship holds them (code-review/watch.ts).
     A ship's request is watched for a day, so its merge is caught with nothing open; boot picks up
     the last day's ships again and reaches no further back. */
  const prWatcher = new PrWatcher({ gh: codeReviewGh, rpc, codeReview: { applyLive: (live) => codeReview?.applyLive(live) }, notifications,
    spaceOf: (holder) => {
      const [kind, id = ""] = holder.split(/:(.*)/s);
      if (kind === "tab") return items.get(id)?.spaceId ?? null;
      if (kind === "changes") return environments.get(id)?.spaceId ?? null;
      if (kind === "ship") return ships.get(id)?.spaceId ?? null;
      return null;
    } });
  const boardStore = new BoardStore(db, undefined, (spaceId) => rpc.broadcast("teams.board.changed", { spaceId }));
  board = new TeamBoard({ store: boardStore, teammates: teammatesStore, team, sessions: sessionsStore, watcher: prWatcher, git: gitCapture,
    ...(opts.teammates?.boardGatherMs === undefined ? {} : { gatherMs: opts.teammates.boardGatherMs }) });
  for (const ship of ships.withPrSince(Date.now() - SHIP_WATCH_MS)) prWatcher.watchShip(ship);
  // The ship leg's `gh` is the Code Review page's, so a live check's fake answers `pr create` too.
  const gitWrite = new GitWriteService({ ghCommand: opts.codeReview?.gh, shipLog: (entry) => {
    const ship = ships.record(entry);
    rpc.broadcast("ships.changed", { spaceId: entry.spaceId });
    prWatcher.watchShip(ship);
  } });
  // Two shell-outs for two labels: asked for together so boot waits once, not twice.
  const [machine, user] = await Promise.all([machineNameRead, userFirstName()]);
  // Realm Mobile (Plan 28): the paired phones, the link to the relay, and the pushes held back while
  // the owner is at this Mac. Nothing dials until a phone is paired or a pairing window opens.
  const presence = new Presence({ attached: () => browserBridge.connected });
  const remote = new RemoteService({ rpc, settings, phones: new RemoteDevicesStore(db), macName: machine, version: SERVER_VERSION,
    reportsDir: join(opts.home, "remote", "reports"), home: opts.home, defaultRelay: opts.remote?.defaultRelay, dev: opts.remote?.dev,
    linkBase: opts.remote?.linkBase, pairTtlMs: opts.remote?.pairTtlMs, homeKey: opts.remote?.homeKey, log: (line) => console.error(line) });
  phonePushes = new PhonePushes({ remote, presence, settings, holdMs: opts.remote?.pushHoldMs,
    notification: (id) => notificationsStore.get(id),
    needsYou: () => sessions.statusCounts().needsYou,
    titleOf: (id) => items.findByRefId(id)?.title ?? sessionsStore.get(id)?.title ?? null,
    log: (line) => console.error(line) });
  /* What Realm costs this Mac in memory, by part (`resources/`): each service says what it owns, the
     app says which of its processes is which, and the service sizes them all itself. */
  const resources = new ResourceService({
    probe: machineProbe, settings,
    owners: () => ({
      engines: sessions.engines().map((e) => ({ sessionId: e.sessionId, title: e.title, kind: e.kind, providerSessionId: e.providerSessionId, startedAt: e.startedAt, detail: engineDetail(e, Date.now()) })),
      terminals: terminals.processes(),
      mcp: mcpHub.processes().map((m) => ({ serverId: m.serverId, name: mcpServersStore.get(m.serverId)?.name ?? m.serverId, pid: m.pid, detail: null })),
      laya: laya.process(),
      simulators: simulators.realmBooted().map((b) => ({ udid: b.udid, name: b.name, bootedAt: b.bootedAt, detail: "Booted by Realm" })),
    }),
    app: async () => {
      if (!browserBridge.connected) return null;
      const now = Date.now();
      return ((await browserBridge.call("appMetrics", {})) as AppProcess[]).map((a) => (a.kind === "browser"
        ? { ...a, detail: a.hiddenSince ? `Hidden ${durationWords(now - a.hiddenSince)}` : "On screen" } : a));
    },
  });
  /* The policies that act through the app on the server's clock: browser panes off screen past their
     window are discarded, page and scroll kept (`resources/policies.ts`). */
  resourcesLate = resources;
  const resourcePolicies = new ResourcePolicies({
    settings, mcp: mcpHub, adapt: adaptIdle,
    busySpaces: () => [...new Set(sessions.listAll().filter((s) => s.status === "running" || s.status === "waiting_permission").map((s) => s.spaceId))],
    app: () => (browserBridge.connected ? { call: (op, params) => browserBridge.call(op, params) } : null),
  });
  /* The Memory page's side: the report with what each "free memory now" button would let go of, the
     windows as set and as pressure leaves them, and the buttons. */
  const resourceControls = new ResourceControls({
    settings, snapshot: (o) => resources.snapshot(o), adapt: adaptIdle,
    engines: sessions, simulators, laya,
    browsers: () => (browserBridge.connected ? { call: (op, params) => browserBridge.call(op, params) } : null),
    browserPolicyChanged: () => { void resourcePolicies.tick(); },
    agents: { atOnce: () => resources.agentsAtOnce(), changed: () => delegationEngine.advance() },
  });
  /* Settings ▸ Storage. The VACUUM is retention's (below), asked for at any size. */
  const storage = new StorageService({
    home: opts.home, dbPath: dbPath(opts.home),
    dbPages: () => ({
      free: (db.prepare("PRAGMA freelist_count").get() as { freelist_count: number }).freelist_count,
      pageSize: (db.prepare("PRAGMA page_size").get() as { page_size: number }).page_size,
    }),
    compact: () => eventRetention.reclaim(1),
    busy: () => agentsNeedTheServer(sessions.statusCounts()),
    worktrees: {
      list: () => spaces.listAll().flatMap((sp) => environments.list(sp.id).filter((e) => e.kind === "worktree").map((e) => ({ id: e.id, spaceId: sp.id, path: e.path, branch: e.branch }))),
      primaryOf: (spaceId) => environments.list(spaceId).find((e) => e.kind === "primary")?.path ?? null,
      status: (id) => envService.worktreeStatus(id),
      unpushed: async (path) => {
        const r = await gitCapture(path, ["rev-list", "--count", "HEAD", "--not", "--remotes"]).catch(() => null);
        return r?.code === 0 ? Number(r.stdout.trim()) || 0 : null;
      },
      remove: (id) => envService.removeWorktree(id, null),
    },
    browserDataDir: opts.storage?.browserDataDir ?? null,
    partitions: () => profiles.list().map((p) => ({ name: p.name, browserPartition: p.browserPartition })),
    laya,
    claudeDir: claudeConfigDir,
    claudeFolders: () => [
      ...spaces.listAll().map((sp) => sp.folderPath),
      ...(db.prepare("SELECT DISTINCT e.path FROM sessions s JOIN environments e ON e.id = s.environment_id WHERE s.agent_kind = 'claude'").all() as { path: string }[]).map((r) => r.path),
    ],
    pnpmStore: opts.userHome ? join(opts.userHome, "Library", "pnpm", "store") : null,
    measurer: opts.storage?.diskUsageBin ? extentMeasurer(opts.storage.diskUsageBin) : allocationMeasurer(),
  });
  /* Memory just got short: every idle window shrinks now, and what is already past the shorter one goes
     at once rather than on each policy's next tick. */
  resources.onPressure((pressure) => {
    // Eased, there is room for more of the sub-agents waiting their turn.
    delegationEngine.advance();
    if (pressure !== "warn" && pressure !== "critical") return;
    void sessions.reapIdle().catch(() => {});
    void resourcePolicies.tick();
    void simulators.sweepIdle().catch(() => {});
    laya.idleChanged();
  });
  // One searcher for ⌘P and the `@` list's Files, so the two read a checkout the same way.
  const projectSearch = new ProjectSearchService();
  /** The remote listener, once it is up (below, after the loopback socket). */
  let access: Access | null = null;
  let idleStop: IdleStop | null = null;
  const offIdleStop: (() => void)[] = [];
  const owner = opts.owner ?? "app";
  const quickChats = new QuickChatEngines({ sessions, settings, registered: Object.keys(adapterRegistry) as AgentKind[], ...(opts.quickChat?.warmMs ? { warmMs: opts.quickChat.warmMs } : {}) });
  const liveAnswers = new LiveAnswers({ model: () => assistantModelOf(settings.get(ASSISTANT_MODEL_SETTING), quickChats.model()), engine: opts.liveAnswers ?? null });
  const meetingNotes = new MeetingNotesService({ documents, rpc, summarise: quickChatSummariser({
    adapters: adapterRegistry, model: () => quickChats.model(), probes: () => sessions.probeCached()?.rows ?? [],
    // One fixed folder for every summary turn: an agent CLI remembers each folder it is started in.
    cwd: join(opts.home, "meeting-summary"),
  }) });
  let drainTimer: ReturnType<typeof setInterval> | undefined;
  // A Mac's held calls this computer has acted on. A Mac that never came back to confirm them is
  // let go after 30 days, checked at start and once a day.
  const deliveries = new HostDeliveries(db);
  deliveries.forgetStale();
  const forgetStaleDeliveries = setInterval(() => deliveries.forgetStale(), 24 * 60 * 60_000);
  forgetStaleDeliveries.unref?.();
  const notebooks = new NotebookService({
    machine: opts.notebooks ?? null, home: opts.home,
    spaceFolder: (id) => spaces.get(id)?.folderPath ?? null,
    broadcast: (event, payload) => rpc.broadcast(event, payload),
  });
  registerNotebookMethods(rpc, notebooks);
  registerMethods({
    rpc, home: opts.home, version: SERVER_VERSION, machineName: machine, userName: user, hosts: new Hosts(db, machine, (id) => hostTokens.has(id), (provider, account, accountId) => disconnectedAccounts.has(provider, account, accountId), (provider) => cloudProviders.driver(provider) ?? ATTACH_DRIVERS.find((d) => d.id === provider), (hostId) => computerSetup.setup(hostId).state, identityRefused),
    profiles, spaces, projects, environments, envService, items, settings, skills, themes, fonts, mcp, hub: mcpHub, gateway: mcpGateway, oauth, calls: mcpCalls, memory, memoryRepos, claudeBackfill, memoryLibrary, terminals, browsers, machines, simulators, viewers, hiddenApps, launcher, goals, eggs, browserBridge, documents, sessions, quickChats, liveAnswers, gitInfo: new GitInfoService(), gitDiff: new GitDiffService(), projectSearch, mentionFiles: new MentionFiles({ search: projectSearch, git: gitCapture }), tabContext, gitWrite, ships, ports, checkpoints, notifications, runs, reviews, search, artifacts, savedTurns: new SavedTurnsStore(db), cloudSpend, forks, failover, imports, lectures, meetingNotes, plynn, modelCatalog, usage, graphify, schedules, team, delegation: delegationEngine, delegationTree, computerAllowlist, signIn: signInFlow, browserPermissions: browserBroker, cli, cliInstaller,
    children: new DelegatedChildren({ sessions: sessionsStore, events: sessionEvents, items, rpc, agentRuns, browserAgents, hostedChildren, requests: childRequests }), hostedRuns: (id) => hostRouter.delegatedRuns(id), agentRuns, teammates, board: boardStore,
    iconAssets, iconGeneration, avatar: new AvatarStore(opts.home, settings), planLimits, userCommands, scripts, keybindings, sandbox, laya, latex, canvas, cardPictures, figma, cloud, hostProjects: (id) => hostRouter.projects(id),
    held: { of: (id) => hostRouter.heldOf(id), started: (id) => hostRouter.started(id), removed: (id) => hostRouter.removed(id) },
    computerWork: { clone: (id, spaceId, url, branch) => hostRouter.clone(id, spaceId, url, branch), agents: (id) => hostRouter.agents(id), signIn: signInTerminal }, computerSetup: { start: (id, from) => setupRunner.start(id, setupKind(id), from), get: (id) => computerSetup.setup(id), version: (id) => setupRunner.version(id), update: (id, from) => {
      if (computerSetup.setup(id).state === "not-set-up") throw new CtlError("USAGE", "Realm is not set up on this computer yet, so there is nothing to update");
      return setupRunner.start(id, "update", from);
    } },
    computerEdits,
    hostKeys: hostKeyTrust,
    existingComputers: {
      sshHosts: async () => ({ hosts: await sshConfigHosts(opts.userHome ?? homedir()), remotes: remoteSuggestions(process.env, opts.userHome ?? homedir()) }),
      check: (ssh, hostKeys) => checkExisting(ssh, opts.userHome ?? homedir(), hostKeys),
      add: addExisting,
      log: (id) => computerLog.file(id),
    }, resources: resourceControls, storage, agentSignIn, accounts,
    libraryFiles, remote, presence,
    access: () => (access ? { url: access.url } : null),
    deliveries,
    owner,
    appViews: new AppViewService({ views: appViews, agentViews: new AgentViewsStore(db), libraryViews, hub: mcpHub, mcp, servers: mcpServersStore, sessions: sessionsStore, server: appViewServer, gateway: mcpGateway, log: (line) => console.log(line) }),
    codeReview,
    prWatcher,
    appDrives,
    memoryLearning: memoryLearner,
    summaries,
    /* A drain was accepted: watch for quiescence and close once it holds. The watcher owns the clock
       and the close; `methods.ts` owns the refusals that make quiescence reachable at all. Unref'd —
       a daemon with nothing to do must not be held open by its own timer. */
    onDrain: () => {
      opts.onDraining?.();
      const drain = new Drain({
        counts: () => ({ working: sessions.statusCounts().working, activeRuns: runs.activeCount() }),
        now: () => Date.now(),
        close: () => { clearInterval(drainTimer); void closeApp(); },
        log: (line) => console.error(line),
      });
      drainTimer = setInterval(() => drain.tick(), DRAIN_TICK_MS);
      drainTimer.unref?.();
      drain.tick();
    },
  });
  sessions.markStaleOnBoot();
  await sessions.recoverMoves();
  hostRouter.resume();
  await quickChats.dropLeftover();
  // AFTER markStaleOnBoot, which is what turns a session that was mid-turn back into a resumable
  // row — recovery reconciles each live run against that reconciled world, not the pre-boot one.
  runs.recoverOnBoot();
  sessions.recoverDeferredDeliveries();
  sessions.restoreQueues();
  board.start();
  // …and only then does the clock start. A schedule that came due while the app was closed fires on
  // this first tick, and it must not race the recovery that decides which runs are still alive.
  schedules.start();
  memoryTidier?.start();
  // The pre-v15 event history reaches the search index here: chunked, yielding, resumable across
  // boots (SearchService.runBackfill's doc comment states the design). Fire-and-forget — search over
  // the not-yet-covered range is merely incomplete while it runs, and a failure only pauses it.
  void search.runBackfill();
  /* Memory is on by default: a profile that has never had a repo gets one before the first session can
     start, so that session's memory already has somewhere to go. A detached one stays detached. */
  for (const p of profiles.list()) {
    const made = await memoryRepos.ensureProfileRepo(p.id);
    if (made) console.log(`[memory] made ${p.name}'s memory repo at ${made.path}`);
  }
  // A space moved to another profile whose memory could not be carried over then is carried now.
  for (const sp of spaces.listAll()) {
    if (memoryRepos.carryPending(sp.id)) void memoryRepos.followSpace(sp.id).catch((e) => console.error(`[memory] the memory of ${sp.name} not carried over yet: ${e instanceof Error ? e.message : String(e)}`));
  }
  // …and what Claude wrote in a space folder that no settled turn committed is committed now. Then the
  // memory Claude kept outside Realm is brought in, and again every few minutes, so a Claude run in a
  // terminal reaches the repo too.
  void agentMemory.sweep(profiles.list().map((p) => p.id)).then(async () => {
    if (!opts.memoryRepoByDefault || !claudeBackfill) return;
    await claudeBackfill.run();
    claudeBackfill.start(CLAUDE_BACKFILL_EVERY_MS);
  });
  /* Saves made while the network was down are pushed now, and what other machines pushed is pulled:
     every synced repo, in the background, never holding up the boot. */
  for (const p of profiles.list()) void memoryRepos.queueSync({ scope: "profile", id: p.id });
  for (const sp of spaces.listAll()) void memoryRepos.queueSync({ scope: "space", id: sp.id });
  // The pre-v25 history reaches the Library's file index the same way, on the same terms: chunked,
  // yielding, resumable, and merely incomplete rather than wrong while it runs.
  void artifacts.runBackfill(() => false);
  // The event payloads written before v56 are compressed the same way: in batches, after boot,
  // resumable, and standing aside while an agent works (`PayloadCompactor` states the design).
  let librarySweepStopped = false;
  const payloadCompactor = new PayloadCompactor({ db, busy: () => sessions.statusCounts().working > 0 });
  void payloadCompactor.run();
  const eventRetention = new EventRetention({
    db, dbPath: dbPath(opts.home), settings,
    busy: () => agentsNeedTheServer(sessions.statusCounts()),
    freeDiskBytes: () => { try { const fs = statfsSync(opts.home); return Number(fs.bavail) * Number(fs.bsize); } catch { return null; } },
    maintenance: maintenanceWindow(opts.home, "vacuum"),
  });
  eventRetention.start(10 * 60_000, EVENT_RETENTION_EVERY_HOURS * 60 * 60_000);
  // …and the pictures the last fortnight's turns made, which no write tool named: once per home, in
  // the background (`SessionService.backfillTurnMedia`).
  // Then, once per home, the files a turn listed before #1263 that are clearly another session's
  // (`runLibrarySweep`): out of the turn's lists and the Library, never off the disk.
  void sessions.backfillTurnMedia().catch((e) => console.error(`[sessions] media catch-up failed: ${e instanceof Error ? e.message : String(e)}`))
    .then(() => runLibrarySweep({ db, settings, home: userHome, stopped: () => librarySweepStopped }))
    .then((swept) => { if (swept) console.log(`[library] took ${swept.files} file(s) of other sessions out of ${swept.turns} turn(s) in ${swept.ms} ms`); })
    .catch((e) => console.error(`[library] sweep failed: ${e instanceof Error ? e.message : String(e)}`));
  // Copies removed from the Library while the last run was up, whose Undo went with it.
  void libraryFiles.sweep();
  // Saved tool results past their week.
  void toolResults.sweep();
  terminals.restoreAll();
  // Brings laya-serve back only if the user left Laya on and an install is on disk.
  laya.boot();
  // Memory pressure, read every half minute from here on.
  resources.start();
  // …and this process's own memory, every five minutes into server.log.
  serverMemory.start();
  // …and the simulators Realm booted, looked over once a minute for one nobody is using.
  simulators.startIdleSweep();
  // …and the browser panes that have been off screen long enough to give their memory back.
  resourcePolicies.start();
  // Starts nothing, and clears every recorded ws port: a port held against last run's listener is a
  // lie, and the UNIQUE index would refuse to reissue it to the machine it belonged to.
  machines.restoreAll();
  // The gateway must be accepting connections before any session can start (its listener mints the URL
  // every `sessions.create` → send hands an adapter), and well before the RPC socket opens to clients.
  await mcpGateway.listen();
  await preview.listen();
  await appViewServer.listen();
  await machineProxy.listen();
  const port = await rpc.listen(opts.port, "127.0.0.1", {
    token: opts.token,
    cliToken: opts.cliToken,
    owner,
    allowedOrigins: rendererOrigins,
  });
  // After the socket is up, so the first `remote.changed` has somebody to reach.
  remote.start();
  // With no Realm app attached to keep the Mac awake, the server does it itself: a daemon left running
  // after the app quit may have a session its owner is answering from their phone.
  const keepAwake = new HeadlessKeepAwake({
    attached: () => browserBridge.connected,
    wanted: () => settings.get(POWER_PREVENT_SLEEP_KEY) === true,
    counts: () => sessions.statusCounts(),
    phones: () => remote.status().phones.length,
    hold: opts.remote?.holdAwake,
  });
  const offKeepAwake = [
    rpc.onBroadcast((event) => { if (event === "session.status" || event === "remote.changed") keepAwake.refresh(); }),
    browserBridge.onHostChange(() => keepAwake.refresh()),
  ];
  keepAwake.refresh();
  /**
   * Shut this app down.
   *
   * Named so the drain watcher can call the very same sequence the RPC `close` does. A second path
   * through shutdown is exactly how the two drift, and the drain is the one thing in this file that
   * closes the app without a caller asking it to. A second call while that runs gets the first one's
   * promise rather than closing everything again.
   */
  let closing: Promise<void> | null = null;
  const closeApp = (): Promise<void> => (closing ??= closeOnce());
  const closeOnce = async (): Promise<void> => {
    // Nothing starts from here on, and an agent ending now is not recorded as a crash.
    sessions.beginClosing();
    // An agent probe still asking its CLI goes first and at once: opencode and Hermes ignore the EOF a
    // dispose gives them, and would hold the quit for the probe's own timeout.
    endProbes();
    // Then every agent, while the server is still here to see them exit: the SDK's own SIGKILL is on
    // an unref'd timer, and a CLI that ignores SIGTERM mid-turn would otherwise outlive the server.
    const ended = await (opts.agentChildren ?? agentChildren).end();
    if (ended.total > 0) daemonLog(`agents ended: ${ended.onTerm} on SIGTERM, ${ended.onKill} needed SIGKILL, ${ended.ms} ms`);
    await imports.close();
    figma.close();
    search.stop(); // before db.close: the backfill loop must not start a chunk on a closing handle
    claudeBackfill?.stop(); // likewise for Claude's memory: no run starts on a closing handle
    payloadCompactor.stop(); // likewise its batches
    librarySweepStopped = true; // and the Library sweep's next turn
    eventRetention.stop(); // and retention's, and its VACUUM
    schedules?.close(); // before runs: a tick must not create a run on a service that is stopping
    team?.close(); // and a teammate's clock turn must not stop a session on one
    runs?.close(); // likewise: an in-flight dispatch must not write to a closing handle
    agentRuns?.close();
    codeReview?.close(); // and a reviewer settling now must not write its findings to one
    board?.close(); // nor the board's next word reach a chat
    prWatcher.close(); // nor a pull request's next read land on one
    summaries?.close(); // a debounced recap must not fire onto a closing handle, or outlive the process
    memoryLearner?.close(); // likewise a session's quiet timer
    memoryTidier?.close(); // and the tidy pass's clock
    resources.close();
    serverMemory.close();
    resourcePolicies.close();
    terminals.closeAll();
    cliInstaller.disposeAll();
    // While the socket is still open, so a window that outlives this daemon hears the sign-in end.
    agentSignIn.disposeAll();
    // The last steps' rows go down first, then laya-serve — which must not outlive the app holding
    // a gigabyte of weights — and any install in flight.
    await layaShadow.close();
    await laya.close();
    latex.stop(); // a compile or a download in flight must not outlive the server
    canvas.close();
    await notebooks.close(); // Jupyter Servers, and the kernels they run
    await quickChats.stop();
    liveAnswers.close();
    meetingNotes.close();
    hostRouter.close();
    await setupRunner.close(); // a run's last row goes to the database, which closes below
    clearInterval(forgetStaleDeliveries);
    tunnels.closeAll();
    stopLogPrune();
    sshAgent.stop();
    await sessions.closeAll();
    // Gateway before hub: stop accepting new proxied calls before the upstream clients they'd need go
    // away, so a request racing shutdown fails cleanly (connection refused) rather than mid-call.
    documents.dispose();
    // Awaited, and before `db.close()`: an un-awaited close leaves live sockets to somebody else's
    // Mac open past the process, and the service writes a ws port back to the row as each drops.
    await machines.closeAll();
    // Realm's test runner comes off every phone it is on: a phone is its owner's once Realm is gone.
    await simulators.closeAll();
    await preview.close();
    await appViewServer.close();
    await viewers.closeAll();
    launcher.closeAll();
    await mcpGateway.close();
    await mcpHub.close();
    // Before the socket closes and the database with it: a held push must not fire into either, and
    // the relay is told goodbye rather than left to notice a silence.
    phonePushes?.close();
    for (const off of offKeepAwake) off();
    keepAwake.close();
    for (const off of offIdleStop) off();
    idleStop?.close();
    remote.close();
    await access?.close();
    await rpc.close();
    // After the socket, so no late `daemon.drain` can start another, and before the database closes.
    clearInterval(drainTimer);
    // Again, for a probe that was already past `beginClosing` and still resolving its CLI then, and
    // spawned while the steps above ran.
    endProbes();
    await libraryDetails.close();
    db.close();
  };

  if (opts.access) {
    try {
      access = await startAccess({ rpc, home: opts.home, log: (line) => console.error(line), tokensNow: (valid) => deliveries.forgetRevoked(valid), ...opts.access });
    } catch (e) {
      // The port was taken, most likely. Nothing may be left running for a boot that failed.
      await closeApp();
      throw e;
    }
    if (process.platform === "linux" || opts.idleStop) {
      idleStop = new IdleStop({
        settings,
        busy: () => {
          const { working, needsYou } = sessions.statusCounts();
          // A build or a dev server in a terminal there keeps going once the Mac has gone.
          return working + needsYou + (runs?.activeCount() ?? 0) + Object.keys(terminals.programs()).length > 0;
        },
        clients: () => rpc.clientCount,
        poweroff: opts.idleStop?.poweroff ?? poweroff,
        log: (line) => console.error(line),
        now: opts.idleStop?.now,
      });
      const watching = idleStop;
      offIdleStop.push(
        rpc.onClients(() => watching.touch()),
        rpc.onBroadcast((event) => { if (event === "session.status" || event === "terminal.program") watching.touch(); }),
      );
      idleStop.start(opts.idleStop?.tickMs);
    }
  }

  return {
    port, access: access ? { port: access.port, url: access.url } : null, db, rpc, terminals, sessions, browserAgents, agentRuns, childRequests, teammates, reviews, asks, runs, schedules, team, board, codeReview, prWatcher, gateway: mcpGateway, idleStop,
    close: closeApp,
  };
}

/** `REALM_MCP_HEARTBEAT_MS`, for live checks only: a positive whole number of milliseconds, or the
 *  gateway's own default. */
function heartbeatOverride(): number | undefined {
  const ms = Number(process.env.REALM_MCP_HEARTBEAT_MS);
  return Number.isInteger(ms) && ms > 0 ? ms : undefined;
}
