import { existsSync, statSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { prefixedAttachmentName, tempAttachmentDir } from "@realm/contracts/src/temp-attachments";
import { DAEMON_PROTOCOL, HOST_FEATURES, Methods, type ComputerAgent, type ComputerRealm, type ComputerSignIn, type ComputerSetup, type SessionHeld, type DelegatedRun, type ExistingCheck, type HostProject, type MethodName, type MethodResult, type RemoteSuggestion, type SetupStepId, type SshConfigHost, type SshTarget } from "@realm/contracts";
import type { z } from "zod";
import type { CallContext, RpcServer } from "./server";
import { cloneFolder, cloneRepo, cloneSource, httpsUrl } from "../computers/clone";
import type { ServerOwner } from "./cli-methods";
import type { ComputerEdits } from "../computers/edit";
import type { HostKeyTrust } from "../computers/host-key";
import { boardAskContext, LIBRARY_SHEET_CELL, LIBRARY_SHEET_COLUMNS, LIVE_SETTINGS, REMOTE_RELAY_KEY, sessionListRow, TERMINALS_HISTORY_KEY, THEME_SETTINGS } from "@realm/contracts";
import { BOOT_ID } from "../daemon/state";

/** When this process came up, for `daemon.info`. A constant for the same reason `BOOT_ID` is one. */
const STARTED_AT = Date.now();
import type { ProfilesStore } from "../store/profiles";
import type { SpacesStore } from "../store/spaces";
import type { IconAssetsStore } from "../store/icon-assets";
import type { AvatarStore } from "../store/avatar";
import type { IconGenerationService } from "../icons/service";
import type { PlanLimitsService } from "../limits/service";
import type { ProjectsStore } from "../store/projects";
import { openProject } from "../workspace/open-project";
import type { EnvironmentsStore } from "../store/environments";
import type { EnvironmentService } from "../environments/service";
import type { CheckpointService } from "../checkpoints/service";
import type { ItemsStore } from "../store/items";
import type { SettingsStore } from "../store/settings";
import type { ModelCatalogService } from "../models/catalog";
import type { CliService } from "../cli/service";
import { specFor, updateSpecFor, type CliInstaller } from "../cli/install";
import type { SkillsService } from "../skills/service";
import type { UserCommandsService } from "../commands/service";
import type { ScriptService } from "../scripts/service";
import type { KeybindingsService } from "../keybindings/service";
import type { ThemesService } from "../themes/service";
import type { FontsService } from "../fonts/service";
import type { McpService } from "../mcp/service";
import type { ComputerAppAllowlist } from "../computer/allowlist";
import { announceSignIn, type SignInFlow } from "../browsers/signin-flow";
import type { AccountsService } from "../accounts/service";
import type { AgentSignInService } from "../agents/signin-service";
import type { BrowserPermissionBroker } from "../browsers/permissions";
import type { McpHub } from "../mcp/hub";
import type { McpGateway } from "../mcp/gateway";
import { oauthSecretBox, type McpOauth } from "../mcp/oauth";
import { spaceDownloadDir, spaceScreenshotDir } from "../browsers/agent-tools";
import { readDesignFrame } from "../browsers/design-frame";
import type { McpCallLogStore } from "../store/mcp";
import type { MemoryService } from "../memory/service";
import type { MemoryLibrary } from "../memory/library";
import { NEVER_RUN, type ClaudeMemoryBackfill } from "../memory/claude-backfill";
import type { MemoryRepoService, RepoOwner } from "../memory/repo";
import type { TerminalService } from "../terminals/service";
import type { BrowserService } from "../browsers/service";
import type { MachineService } from "../machines/service";
import type { SimulatorService } from "../simulators/service";
import type { ViewerService } from "../viewers/service";
import type { HiddenApps } from "../viewers/hidden-apps";
import type { HiddenAppLauncher } from "../viewers/launcher";
import type { GoalService } from "../goals/service";
import type { EggService } from "../eggs/service";
import { eggSecretBox } from "../eggs/service";
import { machineSecretBox } from "../machines/secret";
import { CATALOG_ABSENT_NOTE } from "../machines/catalog-data";
import { pngSize } from "../machines/qmp-driver";
import type { DocumentService } from "../documents/service";
import type { BrowserHostBridge } from "../browsers/host-bridge";
import type { SessionService } from "../sessions/service";
import type { QuickChatEngines } from "../sessions/quick-chat";
import type { LiveAnswers } from "../meetings/live-answers";
import type { NotificationsService } from "../notifications/service";
import type { UsageService } from "../usage/service";
import type { CloudSpendService } from "../cloud-spend/service";
import type { GraphifyService } from "../graphify/service";
import type { RunService } from "../runs/service";
import type { ScheduleService } from "../schedules/service";
import type { BoardStore } from "../teammates/board-store";
import type { TeammatesService } from "../teammates/service";
import type { ReviewService } from "../delegation/review";
import type { CodeReviewService } from "../code-review/service";
import type { PrWatcher } from "../code-review/watch";
import type { DelegationEngine } from "../delegation/engine";
import type { DelegationTree } from "../delegation/announce";
import type { DelegatedChildren } from "../delegation/children";
import type { AgentRunService } from "../delegation/agent-run";
import type { Teammates } from "../delegation/teammates";
import type { SearchService } from "../search/service";
import type { ArtifactsStore } from "../store/artifacts";
import type { SavedTurnsStore } from "../store/saved-turns";
import type { LibraryFilesStore } from "../store/library-files";
import type { ForkService } from "../sessions/fork";
import type { FailoverService } from "../sessions/failover";
import type { ImportService } from "../import/service";
import type { LectureService } from "../school/lectures";
import type { MeetingNotesService } from "../meetings/service";
import type { PlynnService } from "../school/plynn";
import type { GitInfoService } from "../workspace/git-info";
import type { GitDiffService } from "../workspace/git-diff";
import type { ProjectSearchService } from "../workspace/grep";
import type { MentionFiles } from "../workspace/mention-files";
import type { TabContextReader } from "../sessions/tab-context";
import type { GitWriteService } from "../workspace/git-write";
import type { ShipsStore } from "../store/ships";
import type { PortAllocator } from "../workspace/ports";
import type { ExecutionSandboxService } from "../sandbox/service";
import type { LayaService } from "../laya/service";
import type { LatexService } from "../latex/service";
import { newLatexDocument } from "../latex/new-document";
import type { BoardService } from "../canvas/board-service";
import type { CloudService } from "../cloud/service";
import type { ResourceControls } from "../resources/controls";
import type { StorageService } from "../storage/service";
import type { AppViewService } from "../apps/service";
import type { RemoteService } from "../remote/service";
import type { Presence } from "../remote/presence";
import { remoteSecretBox } from "../remote/secret";
import { NotFoundError, RpcError } from "../store/rows";
import { AppDriveLedger, windowSender } from "../app-ui/drive-ledger";
import type { HostDeliveries } from "../hosts/deliveries";
import type { Hosts } from "../hosts/hosts";
import { relayedSender } from "../hosts/router";
import { cardPage, libraryPage } from "../canvas/card-page";
import type { CardPictures } from "../canvas/card-picture";
import type { FigmaImports } from "../canvas/figma/import";
import { importedLibrariesDir, shippedLibrariesDir } from "../canvas/library";

/** Parsed (post-default) params, i.e. what the handler actually receives. */
type Params<M extends MethodName> = z.infer<(typeof Methods)[M]["params"]>;
type Result<M extends MethodName> = MethodResult<M> | Promise<MethodResult<M>>;

export type Deps = {
  rpc: RpcServer; home: string; version: string; machineName: string; userName: string;
  /** The computers a session can run on (`hosts.list`). Optional where a test builds the methods without one. */
  hosts?: Hosts;
  /** Called once when `daemon.drain` is accepted. `createApp` starts the quiescence watcher here —
   *  the watcher owns the clock and the close, this owns the refusals. */
  onDrain?: () => void;
  profiles: ProfilesStore; spaces: SpacesStore; projects: ProjectsStore; environments: EnvironmentsStore; envService: EnvironmentService; items: ItemsStore; settings: SettingsStore; skills: SkillsService; themes: ThemesService; fonts: FontsService; mcp: McpService; hub: McpHub; gateway: McpGateway; oauth: McpOauth; calls: McpCallLogStore; memory: MemoryService; memoryRepos: MemoryRepoService; claudeBackfill: ClaudeMemoryBackfill | null; memoryLibrary: MemoryLibrary; terminals: TerminalService; browsers: BrowserService; machines: MachineService; simulators: SimulatorService; viewers: ViewerService; hiddenApps: HiddenApps; launcher: HiddenAppLauncher; goals: GoalService; eggs: EggService; browserBridge: BrowserHostBridge; documents: DocumentService; sessions: SessionService; quickChats: QuickChatEngines; liveAnswers: LiveAnswers; gitInfo: GitInfoService; gitDiff: GitDiffService; projectSearch: ProjectSearchService; mentionFiles: MentionFiles; tabContext: TabContextReader; gitWrite: GitWriteService; ships: ShipsStore; ports: PortAllocator; checkpoints: CheckpointService; notifications: NotificationsService; usage: UsageService; graphify: GraphifyService; runs: RunService; schedules: ScheduleService; team: TeammatesService; reviews: ReviewService; search: SearchService; artifacts: ArtifactsStore; forks: ForkService; failover: FailoverService; imports: ImportService; lectures: LectureService; meetingNotes: MeetingNotesService; plynn: PlynnService; modelCatalog: ModelCatalogService; computerAllowlist: ComputerAppAllowlist; signIn: SignInFlow; browserPermissions: BrowserPermissionBroker; cli: CliService; cliInstaller: CliInstaller; userCommands: UserCommandsService; scripts: ScriptService; keybindings: KeybindingsService; sandbox: ExecutionSandboxService;
  iconAssets: IconAssetsStore; iconGeneration: IconGenerationService; avatar: AvatarStore;
  planLimits: PlanLimitsService;
  /** Settings ▸ Usage ▸ Cloud. Optional where a test builds the methods without it. */
  cloudSpend?: CloudSpendService;
  delegation: DelegationEngine;
  /** What one more of a session's sub-agents would be warned of (`delegation.running`'s `strain`). */
  delegationTree?: Pick<DelegationTree, "strain">;
  /** A hosted session's sub-agents' runs on its computer (`HostRouter.delegatedRuns`). */
  hostedRuns?: (sessionId: string) => DelegatedRun[];
  /** A session's sub-agents read back from the tables, and its Agents tab. */
  children: DelegatedChildren;
  agentRuns: AgentRunService;
  /** The agents a person adds to a session from its prompter's "+". Optional where a test builds the
   *  methods without the delegation stack. */
  teammates?: Teammates;
  board: BoardStore;
  laya: LayaService;
  /** The LaTeX engine and its compiles (`latex/service.ts`). Optional where a test builds the methods
   *  without it. */
  latex?: LatexService;
  /** Cloud machines: the gcloud sign-in, the billing account and project picked, add and remove. */
  cloud: CloudService;
  /** Setting Realm up on a computer (`computers/setup.ts`). */
  computerSetup: { start(id: string, from?: SetupStepId): ComputerSetup; get(id: string): ComputerSetup; version(id: string): Promise<ComputerRealm>; update(id: string, from?: SetupStepId): ComputerSetup };
  /** The Edit window's reads and changes (`computers/edit.ts`). */
  computerEdits?: ComputerEdits;
  hostKeys?: HostKeyTrust;
  /** The projects Realm on a computer has (`HostRouter.projects`). */
  hostProjects?: (hostId: string) => Promise<HostProject[]>;
  /** What a session holds for its computer, and the router told when a computer starts or is removed
   *  (`HostRouter.heldOf`, `started`, `removed`). */
  held?: { of(sessionId: string): SessionHeld | null; started(hostId: string): void; removed(hostId: string): void };
  /** Cloning onto a computer and signing in there (`HostRouter.clone`, `HostRouter.agents`, and a
   *  terminal over SSH). */
  computerWork?: {
    clone(hostId: string, spaceId: string, url: string, branch?: string): Promise<HostProject>;
    agents(hostId: string): Promise<ComputerAgent[]>;
    signIn(hostId: string, spaceId: string, what: ComputerSignIn): Promise<{ terminalId: string; itemId: string }>;
  };
  /** Computers the person already has (`computers/existing.ts`): their SSH list, a first login, and
   *  adding one, which starts its setup. `log` is where its log file is. */
  existingComputers?: {
    sshHosts(): Promise<{ hosts: SshConfigHost[]; remotes: RemoteSuggestion[] }>;
    check(ssh: SshTarget, hostKeys?: string[]): Promise<ExistingCheck>;
    add(input: { name: string; spaceId: string | null; ssh: SshTarget; hostKeys: string[] }): Promise<ComputerSetup>;
    log(id: string): string;
  };
  /** What Realm costs this Mac in memory, and the Memory page's controls (`resources/controls.ts`). */
  resources: ResourceControls;
  /** Settings ▸ Storage: what Realm keeps on disk and its cleanups (`storage/service.ts`). */
  storage: StorageService;
  agentSignIn: AgentSignInService;
  accounts: AccountsService;
  /** The views MCP servers draw for tool calls (MCP Apps). */
  appViews: AppViewService;
  /** Pull requests through the person's own `gh` (the Code Review page). */
  codeReview: CodeReviewService;
  prWatcher: PrWatcher;
  /** Agents' acts on Realm's window, so what the window sends meanwhile is theirs (`drive-ledger.ts`).
   *  Optional where a test builds the methods without one. */
  appDrives?: AppDriveLedger;
  /** The turns a reader saved from a session's scroll track. */
  savedTurns: SavedTurnsStore;
  /** The files a person added to the Library themselves, copied in under the profile. */
  libraryFiles: LibraryFilesStore;
  /** Realm Mobile (Plan 28): Settings ▸ Devices, and whether the owner is at this Mac. */
  remote: RemoteService;
  presence: Presence;
  /** Where clients on other machines reach this server (`realm serve --listen`), once it listens. */
  access?: () => { url: string } | null;
  /** The ids of a Mac's held calls this computer has acted on (`HostDeliveries`). */
  deliveries: HostDeliveries;
  /** Who started this server (`ServerOwner`), as `system.info` reports it to `realm pair`. */
  owner: ServerOwner;
  /** Realm's own memory learning, where it is on: archiving a session is the moment it is read. */
  memoryLearning?: { sessionArchived(sessionId: string): void } | null;
  summaries?: { onEnded(sessionId: string): Promise<void> };
  /** Boards (`canvas/board-service.ts`). Optional where a test builds the methods without it. */
  canvas?: BoardService;
  /** Pictures of screen cards (`canvas/card-picture.ts`). Optional where a test builds the methods without it. */
  cardPictures?: CardPictures;
  /** Figma files onto boards (`canvas/figma/import.ts`). Optional where a test builds the methods without it. */
  figma?: FigmaImports;
};

export function registerMethods(d: Deps): void {
  /**
   * Whether this daemon is going quiet for a handoff.
   *
   * Module-scoped to the registration rather than to the module, so two apps in one test process do
   * not share it. The refusals it drives are the visible half of a drain; the half that actually
   * prevents a crash is `SessionService.ensureLive` refusing to start a COLD handle, because that is
   * the one that would exec a bundle `install-local.mjs` has already deleted.
   */
  let draining = false;
  const refuseWhileDraining = (what: string): void => {
    if (draining) throw new RpcError("DAEMON_DRAINING", `Realm is finishing an update — you can ${what} again in a moment`);
  };
  /** `act` once for a call that names a `deliveryId`, as `HostDeliveries` keeps them per caller. */
  const once = <T,>(ctx: CallContext, deliveryId: string | undefined, method: string, act: () => T | Promise<T>, sessionId?: string): Promise<T> =>
    deliveryId === undefined ? Promise.resolve(act()) : d.deliveries.once(ctx.principal, deliveryId, method, act, sessionId);
  const confirm = (ctx: CallContext, ids: readonly string[] | undefined): void => { if (ids?.length) d.deliveries.confirm(ctx.principal, ids); };
  const { rpc } = d;
  const reg = <M extends MethodName>(name: M, fn: (p: Params<M>, ctx: CallContext) => Result<M>) =>
    rpc.register(name, Methods[name].params, async (p, ctx) => fn(p as Params<M>, ctx));
  /** The person, or the agent driving the window, for a window method that writes a message — the
   *  only methods that can make a turn the person's. See `APP_DRIVE_GLOBAL` for the invariant. */
  const appDrives = d.appDrives ?? new AppDriveLedger();
  const senderOf = (drivenBy: string | undefined, ctx: CallContext) => windowSender({
    ledger: appDrives,
    titleOf: (id) => { try { return d.sessions.get(id).title; } catch { return null; } },
  }, drivenBy, ctx.principal);

  reg("hosts.list", () => ({ hosts: d.hosts?.list() ?? [] }));
  reg("system.info", () => ({ realmHome: d.home, version: d.version, machineName: d.machineName, userName: d.userName, bootId: BOOT_ID, protocol: DAEMON_PROTOCOL, detachedSince: d.browserBridge.detachedSince, remoteUrl: d.access?.()?.url ?? null, owner: d.owner, features: [...HOST_FEATURES] }));

  /* The daemon, as seen by the app attached to it. `daemon.stop` signals THIS process rather than
     reaching for a close handle, because that is the same path an external `pnpm daemon:stop`, the
     supervisor and the launcher's handoff all take — one shutdown sequence, not two. The reply is
     sent first; the signal lands on the next tick, so the caller is not waiting on a socket being
     torn down underneath its answer. */
  reg("daemon.info", () => {
    const counts = d.sessions.statusCounts();
    return {
      pid: process.pid, bootId: BOOT_ID, protocol: DAEMON_PROTOCOL, startedAt: STARTED_AT,
      state: draining ? ("draining" as const) : ("running" as const),
      working: counts.working, needsYou: counts.needsYou,
      activeRuns: d.runs.activeCount(), programs: Object.keys(d.terminals.programs()).length, liveHandles: d.sessions.liveCount(),
    };
  });
  reg("daemon.stop", () => {
    // On Windows a signal to oneself is TerminateProcess, which skips the handler; emitting the event
    // runs the same shutdown.
    setTimeout(() => (process.platform === "win32" ? process.emit("SIGTERM", "SIGTERM") : process.kill(process.pid, "SIGTERM")), 50);
    return { ok: true as const };
  });
  reg("daemon.stopAgents", async () => ({ stopped: await d.sessions.stopAll() }));
  reg("daemon.drain", () => {
    const already = draining;
    if (!already) {
      draining = true;
      // Schedules stop FIRST: a tick that fires between here and quiescence would start the very
      // thing the drain is waiting to see the end of.
      d.schedules.close();
      d.sessions.setDraining(true);
      d.onDrain?.();
    }
    return { draining: true as const, alreadyDraining: already };
  });

  reg("workspace.gitInfo", (p) => d.gitInfo.get(p.cwd));
  reg("workspace.diff", (p) => d.gitDiff.summary(p.cwd));
  reg("workspace.fileDiff", (p) => d.gitDiff.file(p.cwd, p.path, p.staged));
  reg("workspace.headImage", (p) => d.gitDiff.headImage(p.cwd, p.path));
  reg("project.grep", (p) => d.projectSearch.grep(p.cwd, p.query, { limit: p.limit }));
  reg("project.files", (p) => d.projectSearch.files(p.cwd, p.query, p.limit));
  // The session's own checkout, resolved here from the row — never a directory the caller names.
  reg("mentions.files", (p) => d.mentionFiles.files(d.sessions.get(p.sessionId).cwd, p.query, p.limit));
  reg("tabs.list", (p) => ({ tabs: d.tabContext.list(d.sessions.get(p.sessionId).spaceId) }));
  reg("tabs.preview", (p) => d.tabContext.preview(d.sessions.get(p.sessionId).spaceId, p.tab));
  // Realm just changed this working tree, so the numbers `workspace.gitInfo` is holding for it are
  // wrong. Invalidating here (rather than trusting the 3s TTL) is what makes the composer's chips
  // and the diff pane agree the moment an action finishes.
  const changed = (cwd: string) => { d.gitInfo.invalidate(cwd); rpc.broadcast("workspace.changed", { cwd }); };
  reg("workspace.stage", async (p) => { await d.gitWrite.stage(p.cwd, p.paths); changed(p.cwd); return { ok: true as const }; });
  reg("workspace.unstage", async (p) => { await d.gitWrite.unstage(p.cwd, p.paths); changed(p.cwd); return { ok: true as const }; });
  reg("workspace.ship", async (p) => {
    // Ship-log attribution (Plan 14 W1): the pane NAMES its environment; the row records that checkout
    // and that checkout's space, never a path-guess (a path can be registered in two spaces). The named
    // environment must actually be the checkout being shipped — a mismatch would file the row under a
    // different tree than the one the commit landed in, so it is refused, not silently mis-logged.
    let log: { environmentId: string; spaceId: string } | null = null;
    if (p.environmentId !== null) {
      const env = d.environments.get(p.environmentId);
      if (!env) throw new NotFoundError("environment", p.environmentId);
      if (env.path !== p.cwd) throw new RpcError("ENVIRONMENT_MISMATCH", `environment ${p.environmentId} is at ${env.path}, not ${p.cwd}`);
      log = { environmentId: env.id, spaceId: env.spaceId };
    }
    const result = await d.gitWrite.ship({ ...p, log });
    // Broadcast even when a step reported a problem: a commit that succeeded before a push that was
    // rejected still moved the tree, and the pane must show that.
    changed(p.cwd);
    // A commit that landed makes any persisted review verdict describe a diff that no longer exists
    // (Plan 13 W3's staleness rule). Note the direction — ship clears review; nothing ever wires
    // review→ship, which is the banned direction.
    if (result.commit.state === "committed") d.reviews.shipped(p.cwd);
    return result;
  });
  reg("workspace.pullRequest", async (p) => ({ url: await d.gitWrite.pullRequestUrl(p.cwd) }));
  // The durable ship log (Plan 14 W1). Space-checked like every per-space listing: a typo'd id should
  // say so, not answer an empty page for a space that is not there.
  reg("ships.list", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return d.ships.list(p);
  });

  reg("profiles.list", () => d.profiles.list());
  // Its memory repo is made before the profile is handed back, so its Memory page opens on one.
  reg("profiles.create", async (p, ctx) => {
    const r = await once(ctx, p.deliveryId, "profiles.create", () => d.profiles.create(p));
    await d.memoryRepos.ensureProfileRepo(r.id);
    rpc.broadcast("profiles.changed", {});
    return r;
  });
  reg("profiles.update", (p) => { const r = d.profiles.update(p); rpc.broadcast("profiles.changed", {}); return r; });
  reg("profiles.delete", async (p) => {
    // Refused up front for the last profile, before anything below is stopped: a delete that fails
    // halfway must not have killed the sessions of a profile it then kept.
    if (d.profiles.get(p.id) && d.profiles.list().length <= 1) d.profiles.delete(p.id);
    // Each space goes the way `spaces.delete` takes it — live sockets, ptys and agent turns stopped —
    // rather than leaving the cascade to drop rows out from under running processes.
    for (const sp of d.spaces.list(p.id)) {
      d.machines.closeAllInSpace(sp.id); d.simulators.closeAllInSpace(sp.id); d.terminals.closeAllInSpace(sp.id);
      await d.sessions.deleteAllInSpace(sp.id);
    }
    d.profiles.delete(p.id);
    rpc.broadcast("spaces.changed", {});
    rpc.broadcast("profiles.changed", {});
    return { ok: true as const };
  });
  reg("profiles.usage", (p) => d.profiles.usage(p.id));

  reg("spaces.list", () => d.spaces.listAll());
  reg("spaces.create", async (p, ctx) => { const r = await once(ctx, p.deliveryId, "spaces.create", () => d.spaces.create(p)); rpc.broadcast("spaces.changed", {}); return r; });
  reg("spaces.folderFor", (p) => ({ path: d.spaces.folderFor(p.profileId, p.name) }));
  reg("spaces.update", async (p) => {
    const before = d.spaces.get(p.id);
    const r = d.spaces.update(p);
    rpc.broadcast("spaces.changed", {});
    // A space moved to another profile takes its memory along: a folder of its own in that profile's
    // repo, with what it had. A carry that cannot land now waits for the next boot, never the move.
    if (before && before.profileId !== r.profileId) {
      try {
        const carried = await d.memoryRepos.followSpace(r.id);
        if (carried?.sha) for (const sp of d.spaces.list(r.profileId)) rpc.broadcast("memory.changed", { spaceId: sp.id });
      } catch (e) { console.error(`[memory] the memory of ${r.name} not carried over yet: ${e instanceof Error ? e.message : String(e)}`); }
    }
    return r;
  });
  reg("spaces.reorder", (p) => { d.spaces.reorder(p.ids); rpc.broadcast("spaces.changed", {}); return { ok: true as const }; });
  reg("spaces.setLayout", (p) => { const r = d.spaces.setLayout(p.id, p.layout); rpc.broadcast("spaces.changed", {}); return r; });
  reg("spaces.setGroups", (p) => { const r = d.spaces.setGroups(p.id, p.groups, p.activeItemId); rpc.broadcast("spaces.changed", {}); return r; });
  reg("spaces.delete", async (p) => {
    // Machines first: their rows go with the space by ON DELETE CASCADE, but a live socket to
    // somebody else's Mac does not, and a leaked connection is worse than a leaked row.
    if (d.spaces.get(p.id)) { d.machines.closeAllInSpace(p.id); d.simulators.closeAllInSpace(p.id); d.terminals.closeAllInSpace(p.id); await d.sessions.deleteAllInSpace(p.id); }
    d.spaces.delete(p.id);
    rpc.broadcast("spaces.changed", {});
    return { ok: true as const };
  });

  // The space icon picker's "Generated"/"Uploaded" library — per-profile, reusable across spaces.
  reg("iconAssets.list", (p) => d.iconAssets.list(p.profileId));
  reg("iconAssets.generate", (p) => d.iconGeneration.generate(p.profileId, p.prompt));
  reg("iconAssets.upload", (p) => d.iconGeneration.upload(p.profileId, p.path));
  reg("iconAssets.delete", (p) => { d.iconAssets.delete(p.id); return { ok: true as const }; });

  // Imported VS Code themes. `list` never throws on a bad file — one unreadable theme is one theme,
  // not the whole folder — so the only failure a client can see here is an import it just asked for.
  reg("themes.list", () => ({ root: d.themes.root, themes: d.themes.list() }));
  reg("themes.import", (p) => { const t = d.themes.import(p.path); rpc.broadcast("themes.changed", {}); return t; });
  reg("themes.installed", () => ({ themes: d.themes.installed() }));
  reg("themes.remove", (p) => { d.themes.remove(p.id); rpc.broadcast("themes.changed", {}); return { ok: true as const }; });
  // Google Fonts. `catalog` and `install` reach the network; everything else is the local folder.
  reg("fonts.installed", () => ({ root: d.fonts.root, fonts: d.fonts.list() }));
  reg("fonts.catalog", async () => ({ fonts: await d.fonts.catalog() }));
  reg("fonts.install", async (p) => { const f = await d.fonts.install(p.family); rpc.broadcast("fonts.changed", {}); return f; });
  reg("fonts.remove", (p) => { d.fonts.remove(p.family); rpc.broadcast("fonts.changed", {}); return { ok: true as const }; });
  reg("fonts.faces", (p) => ({ faces: d.fonts.faces(p.family) }));
  /* Answers on the terminal, not on the outcome — see the method's own doc comment. The waiting half
     is deliberately not awaited: it opens the consent pane by itself, announced as the asking
     session's when there is one, and it cannot reject. */
  reg("signin.start", async (p) => {
    const started = await d.signIn.start(p.spaceId, p.kind);
    if (!started.ok) throw new RpcError("BAD_REQUEST", started.reason);
    void (p.sessionId ? announceSignIn(rpc, p.spaceId, p.sessionId, started) : started.settled);
    return { terminalId: started.terminalId, command: started.command };
  });
  /* The first run's sign-in, with no space around it. `start` answers with the first state at once;
     the service broadcasts every one after it as `agentSignIn.changed`. Refused mid-drain like the
     other things that start work: the daemon closing would kill the CLI under the person in the
     browser. */
  reg("agentSignIn.start", (p) => { refuseWhileDraining("sign in"); return d.agentSignIn.start(p.kind); });
  reg("agentSignIn.code", (p) => { d.agentSignIn.code(p.id, p.code); return { ok: true as const }; });
  reg("agentSignIn.cancel", (p) => { d.agentSignIn.cancel(p.id); return { ok: true as const }; });
  // Accounts (`accounts/service.ts`): a sign-in for one runs the same CLI login, in its own folder.
  reg("accounts.list", async (p) => ({ accounts: await d.accounts.list({ refresh: p.refresh }) }));
  reg("accounts.add", (p) => { refuseWhileDraining("sign in"); return d.accounts.add(p.kind, p.label); });
  reg("accounts.signIn", (p) => { refuseWhileDraining("sign in"); return d.accounts.signIn(p.id); });
  reg("accounts.rename", (p) => d.accounts.rename(p.id, p.label));
  reg("accounts.remove", async (p) => { await d.accounts.remove(p.id); return { ok: true as const }; });
  reg("settings.get", (p) => ({ value: d.settings.get(p.key) }));
  // A meeting's live answers are the app's alone: the owner's `token:<id>` socket on another machine
  // may not start an engine, cancel an answer or end the meeting here. Raw `rpc.register` for the
  // answer, like `browserHost.register`: it streams to the asking socket alone, so no other window,
  // phone or CLI ever receives the words.
  const fromTheApp = (ctx: CallContext) => {
    if (!ctx.client || ctx.principal !== "local") throw new RpcError("FORBIDDEN", "only Realm's own app can ask for live answers");
    return ctx.client;
  };
  rpc.register("meetings.answer", Methods["meetings.answer"].params, async (p, ctx) => {
    const client = fromTheApp(ctx);
    return d.liveAnswers.ask(p, (e) => { if (!rpc.sendTo(client, "meetings.answer", e) && e.t !== "cancelled") d.liveAnswers.cancel(); });
  });
  reg("meetings.cancelAnswer", (_p, ctx) => { fromTheApp(ctx); d.liveAnswers.cancel(); return { ok: true as const }; });
  reg("meetings.prepareAnswers", (_p, ctx) => { fromTheApp(ctx); d.liveAnswers.prepare(); return { ok: true as const }; });
  reg("meetings.stopAnswers", (_p, ctx) => { fromTheApp(ctx); d.liveAnswers.stop(); return { ok: true as const }; });
  reg("settings.set", (p) => {
    d.settings.set(p.key, p.value);
    // A setting windows apply live is announced, as `settings_set` announces it: a value written by a
    // script, the CLI or another window would otherwise reach a window only at its next reload.
    if (LIVE_SETTINGS.has(p.key) || THEME_SETTINGS.has(p.key)) rpc.broadcast("settings.changed", { key: p.key, value: p.value });
    // Turning terminal scrollback off purges what was kept. A switch that leaves yesterday's output
    // on disk is not an off switch, and the thing being kept is whatever a shell printed.
    if (p.key === TERMINALS_HISTORY_KEY && p.value !== true) d.terminals.purgeHistory();
    // A Mac moved to another relay goes there now, and takes its phones with it.
    if (p.key === REMOTE_RELAY_KEY) d.remote.relayChanged();
    return { ok: true as const };
  });

  /* The execution sandbox. Nothing is restarted by a write here — see the note on `sandbox.get` in
     rpc.ts: Seatbelt is applied at exec, so a change reaches the next spawn and a live session keeps
     what it booted with. `set` answers with `state` rather than with what was stored, because the
     resolved policy and the availability verdict are what the picker draws and neither is in the row. */
  reg("sandbox.get", (p) => d.sandbox.state(p.spaceId));
  reg("sandbox.set", (p) => { d.sandbox.setSpacePrefs(p.spaceId, p.prefs); return d.sandbox.state(p.spaceId); });
  reg("sandbox.setDefaults", (p) => d.sandbox.setDefaults(p.prefs));

  // Both check the space exists: the enabled set is keyed by space id, so a typo would silently read and
  // write preferences for a space that is not there rather than saying so.
  reg("skills.list", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return d.skills.list(p.spaceId);
  });
  reg("skills.setEnabled", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    d.skills.setEnabled(p.spaceId, p.id, p.enabled);
    rpc.broadcast("skills.changed", { spaceId: p.spaceId });
    return { ok: true as const };
  });
  // Promote/demote change which spaces SEE the skill (a pre-scoping skill leaves other profiles'
  // lists; a demoted one leaves the siblings'), so every space's panel is told, not just the actor's.
  const skillsScopeChanged = () => { for (const sp of d.spaces.listAll()) rpc.broadcast("skills.changed", { spaceId: sp.id }); };
  reg("skills.promote", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    d.skills.promote(p.spaceId, p.id);
    skillsScopeChanged();
    return { ok: true as const };
  });
  reg("skills.demote", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    d.skills.demote(p.spaceId, p.id);
    skillsScopeChanged();
    return { ok: true as const };
  });
  // The library is one folder for every space, so every space's list is told.
  reg("skills.updateBundled", (p) => {
    const result = d.skills.updateBundled(p.id);
    skillsScopeChanged();
    return result;
  });
  reg("skills.keepEdited", (p) => {
    d.skills.keepEdited(p.id);
    skillsScopeChanged();
    return { ok: true as const };
  });
  // Both read one skill's directory, and both go through the service's `list` so scope reach is
  // decided in exactly one place. A space that does not exist is a NOT_FOUND here as it is above.
  reg("skills.read", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return d.skills.detail(p.spaceId, p.id);
  });
  reg("skills.readFile", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return d.skills.readFile(p.spaceId, p.id, p.rel);
  });
  reg("skills.sources", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return { sources: d.skills.sources(p.spaceId) };
  });
  // Scan roots are machine-global, so adding or dropping one changes what EVERY space can list —
  // the same "tell them all" rule promote/demote already follows, for the same reason.
  reg("skills.addScanRoot", (p) => { d.skills.addScanRoot(p.path); skillsScopeChanged(); return { ok: true as const }; });
  reg("skills.removeScanRoot", (p) => { d.skills.removeScanRoot(p.path); skillsScopeChanged(); return { ok: true as const }; });

  // The space is checked only when one was named: `spaceId: null` is the palette asking outside a
  // session, which is a smaller list and not an error.
  const commandSpace = (spaceId: string | null): string | null => {
    if (spaceId !== null && !d.spaces.get(spaceId)) throw new NotFoundError("space", spaceId);
    return spaceId;
  };
  reg("commands.list", (p) => d.userCommands.list(commandSpace(p.spaceId), p.cwd));
  reg("commands.expand", (p) => d.userCommands.expand(commandSpace(p.spaceId), p.name, p.args, p.cwd));
  reg("commands.sources", (p) => ({ sources: d.userCommands.sources(commandSpace(p.spaceId), p.cwd) }));

  // Every one of these checks the space exists first, for the reason the skills pair does: the blob
  // is keyed by space id, so a typo would read and write another space's scripts rather than saying so.
  const scriptSpace = (spaceId: string): string => {
    if (!d.spaces.get(spaceId)) throw new NotFoundError("space", spaceId);
    return spaceId;
  };
  reg("scripts.list", (p) => ({ scripts: d.scripts.list(scriptSpace(p.spaceId)) }));
  reg("scripts.save", (p) => {
    const saved = d.scripts.save(scriptSpace(p.spaceId), p.script);
    rpc.broadcast("scripts.changed", { spaceId: p.spaceId });
    return saved;
  });
  reg("scripts.remove", (p) => {
    d.scripts.remove(scriptSpace(p.spaceId), p.id);
    rpc.broadcast("scripts.changed", { spaceId: p.spaceId });
    return { ok: true as const };
  });
  reg("scripts.reorder", (p) => {
    const scripts = d.scripts.reorder(scriptSpace(p.spaceId), p.ids);
    rpc.broadcast("scripts.changed", { spaceId: p.spaceId });
    return { scripts };
  });
  // No broadcast: running a script changes no script. The terminal it opens announces itself through
  // `items.changed`, which TerminalService.open already sends.
  reg("scripts.run", (p) => d.scripts.runCommand(scriptSpace(p.spaceId), p.commandId));

  // The user's keymap. `get` is also the seed/merge path, so every client asking what the bindings
  // are is the moment the file is brought up to date — there is no install step to miss.
  reg("keybindings.get", () => d.keybindings.read());
  reg("keybindings.set", (p) => { const f = d.keybindings.write(p.rules); rpc.broadcast("keybindings.changed", {}); return f; });
  reg("keybindings.reset", () => { const f = d.keybindings.reset(); rpc.broadcast("keybindings.changed", {}); return f; });

  // Every one of these checks the space exists first, for the same reason the skills pair does: the
  // enable set is keyed by space id, so a typo would silently read and write preferences for a space
  // that is not there rather than saying so.
  reg("mcp.list", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return d.mcp.list(p.spaceId);
  });
  reg("mcp.add", (p) => {
    // Scope is decided once, at creation (the plan's rule 3) — so it has to be ONE scope.
    if (p.spaceId !== null && p.profileId !== null) throw new RpcError("SCOPE_MISMATCH", "pass spaceId or profileId, not both");
    if (p.spaceId !== null && !d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    if (p.profileId !== null && !d.profiles.get(p.profileId)) throw new NotFoundError("profile", p.profileId);
    const server = d.mcp.add(p, p.spaceId, p.profileId);
    // A new space-scoped server is enabled ONLY in the space it was added from (`McpService.add`'s own
    // doc comment) — but a live session already running in exactly that space needs to see it show up
    // without a restart. A profile-scoped one arms every space of the profile (default ON), so every
    // one of them is told. This is the add-server flow W6's settings UI drives end to end.
    if (p.spaceId) d.gateway.notifyPolicyChanged(p.spaceId);
    if (p.profileId) for (const sp of d.spaces.list(p.profileId)) d.gateway.notifyPolicyChanged(sp.id);
    rpc.broadcast("mcp.changed", {});
    return server;
  });
  reg("mcp.import.scan", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return { servers: d.mcp.importPreview(d.imports.findMcpServers(p.spaceId), p.spaceId) };
  });
  reg("mcp.import.apply", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    // Read again rather than trusting the scan the client saw: the values added are the files' own.
    const found = d.imports.findMcpServers(p.spaceId);
    const every = p.addTo === "every";
    const result = d.mcp.importServers(found, new Set(p.keys), p.spaceId, every);
    const missing = p.keys.filter((k) => !found.some((f) => f.key === k)).map((key) => ({ key, reason: "No longer in the other tool's config." }));
    if (result.added.length > 0) {
      // Promoting moves what every space of the profile sees, as `mcp.promote` does.
      for (const sp of every ? d.spaces.listAll() : [d.spaces.get(p.spaceId)!]) d.gateway.notifyPolicyChanged(sp.id);
      rpc.broadcast("mcp.changed", {});
    }
    return { added: result.added, skipped: [...result.skipped, ...missing] };
  });
  reg("mcp.update", (p) => {
    if (p.spaceId !== null && !d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    // Read BEFORE the update: only the pre-edit values say where this server used to point, and an OAuth
    // connection is bound to the endpoint it was granted for.
    const before = d.mcp.get(p.id, p.spaceId);
    let server = d.mcp.update(p.id, p, p.spaceId);
    // A URL or transport change invalidates the row's OAuth connection outright — the tokens were minted
    // for the OLD resource. Keeping them would send a credential valid for server A to server B on
    // nothing more than a settings typo, and a switch to stdio would leave `authKind` reading "oauth"
    // behind a Connect button that can only error. Cleared BEFORE `hub.invalidate` below, so the hub's
    // next connect reads a row with no stale Bearer on it.
    //
    // ANY change counts, not just a cross-origin one: comparing origins would still let a path edit keep
    // tokens scoped to a different RFC 8707 resource, and the cost of over-clearing is one Connect click
    // on an edit the user was already making deliberately. Done after the update rather than before, so
    // an edit that gets REFUSED (a name clash, an incomplete definition) cannot cost a working
    // connection.
    if (before && before.authKind === "oauth" && (before.url !== server.url || before.transport !== server.transport)) {
      d.oauth.disconnect(p.id);
      // Re-project: the result computed a moment ago still advertises the connection just dropped.
      server = d.mcp.get(p.id, p.spaceId) ?? server;
    }
    // A renamed command, a rotated key, a URL that no longer exists — nothing may keep serving through
    // the hub's now-stale client, and every session in a space that had this server enabled must re-list
    // rather than keep whatever `tools/list` last returned before the edit.
    d.hub.invalidate(p.id);
    for (const s of d.spaces.listAll()) if (d.mcp.isEnabled(s.id, p.id)) d.gateway.notifyPolicyChanged(s.id);
    rpc.broadcast("mcp.changed", {});
    return server;
  });
  reg("mcp.remove", (p) => {
    // Computed BEFORE `d.mcp.remove` clears every space's enabled set — there is nothing left to read
    // afterward, and a space that had this server enabled is exactly the set that needs to re-list.
    const spaceIds = d.spaces.listAll().map((s) => s.id);
    const enabledIn = spaceIds.filter((sid) => d.mcp.isEnabled(sid, p.id));
    d.mcp.remove(p.id, spaceIds);
    d.hub.invalidate(p.id);
    for (const sid of enabledIn) d.gateway.notifyPolicyChanged(sid);
    rpc.broadcast("mcp.changed", {});
    return { ok: true as const };
  });
  // No broadcast and no write: a probe, not a mutation.
  reg("mcp.test", (p) => d.mcp.test(p.id));
  reg("mcp.testCancel", (p) => ({ cancelled: d.mcp.cancelTest(p.id) }));
  reg("mcp.setEnabled", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    d.mcp.setEnabled(p.spaceId, p.id, p.enabled);
    d.gateway.notifyPolicyChanged(p.spaceId);
    rpc.broadcast("mcp.changed", {});
    return { ok: true as const };
  });
  // A server's views, on or off everywhere. `mcp.changed` is what tells a view already on screen.
  reg("mcp.setShowViews", (p) => {
    d.mcp.setShowsViews(p.id, p.show);
    rpc.broadcast("mcp.changed", {});
    return { ok: true as const };
  });
  // A stdio server's "Stop when idle". The hub asks on its next sweep; nothing running is touched now.
  reg("mcp.setStopWhenIdle", (p) => {
    d.mcp.setStopsWhenIdle(p.id, p.stop);
    rpc.broadcast("mcp.changed", {});
    return { ok: true as const };
  });
  // Promote is effective-set neutral and demote strips siblings (`McpService.promote`/`demote` doc
  // comments), but visibility moves for every space of the profile either way — and a pre-scoping row
  // leaves other profiles' lists on promote — so every space re-lists and every session is nudged.
  const mcpScopeChanged = () => {
    for (const sp of d.spaces.listAll()) d.gateway.notifyPolicyChanged(sp.id);
    rpc.broadcast("mcp.changed", {});
  };
  reg("mcp.promote", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    d.mcp.promote(p.spaceId, p.id);
    mcpScopeChanged();
    return { ok: true as const };
  });
  reg("mcp.demote", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    d.mcp.demote(p.spaceId, p.id);
    mcpScopeChanged();
    return { ok: true as const };
  });
  /** Realm-native gateway providers (`realm-browser`): default ON, per-space off switch. Same
   *  policy-change plumbing as `mcp.setEnabled` — connected sessions re-list. */
  /** The gateway's registered providers with this space's switch state (W4) — names from the code
   *  registry, `enabled` from McpService's per-space disable set (default ON). */
  reg("mcp.providers.list", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    // `offered`/`needs` beside `enabled`: the switch is what the space asked for, and a provider that
    // needs a toolchain this Mac lacks does nothing whatever it says — the row has to show both.
    return { providers: d.gateway.providerNames().map((name) => ({ name, enabled: d.mcp.providerEnabled(p.spaceId, name), ...d.gateway.providerOffer(name) })) };
  });
  reg("mcp.setProviderEnabled", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    d.mcp.setProviderEnabled(p.spaceId, p.name, p.enabled);
    d.gateway.notifyPolicyChanged(p.spaceId);
    rpc.broadcast("mcp.changed", {});
    return { ok: true as const };
  });
  /** Triggers the hub's lazy connect. A connect failure is a RESULT (`error` naming what went wrong),
   *  never a thrown RPC error — `mcp.tools.list` must stay a renderable result even for a dead server;
   *  see `McpHub.tools()`'s own doc comment for why the hub itself throws and this layer is what catches
   *  it. On success the fresh tools (the hub just re-cached them on the row) are returned directly. */
  reg("mcp.tools.list", async (p) => {
    // Projected to the contract's name+description: the hub's live list carries inputSchema for the
    // GATEWAY's re-export, but the wire contract (and the settings UI) never declared or needed it.
    try { return { tools: (await d.hub.tools(p.id)).map((t) => ({ name: t.name, description: t.description })), error: null }; }
    catch (e) { return { tools: [], error: e instanceof Error ? e.message : String(e) }; }
  });
  reg("apps.view", (p) => d.appViews.open(p.viewId));
  reg("apps.agentView", (p) => d.appViews.agentView(p.html, p.theme, p.place, p.saved));
  reg("agentViews.page", (p) => d.appViews.agentViewPage(p.html, p.theme, p.place));
  reg("agentViews.keep", (p) => ({ ref: d.appViews.agentViews.keep(p) }));
  reg("agentViews.byRef", (p) => d.appViews.agentViews.byRef(p.ref) ?? d.appViews.libraryViews?.byRef(p.ref) ?? null);
  // Saving copies the reply's state as it stands; from then on the copy keeps its own.
  reg("libraryViews.save", (p) => {
    const saved = d.appViews.libraryViews?.save({ ...p, state: d.appViews.agentViews.get(p)?.state ?? null }) ?? null;
    if (!saved) throw new NotFoundError("session", p.sessionId);
    return saved;
  });
  reg("libraryViews.find", (p) => d.appViews.libraryViews?.find(p) ?? null);
  reg("libraryViews.state", (p) => ({ ok: d.appViews.libraryViews?.setState(p.id, p.state) ?? false }));
  reg("libraryViews.clear", (p) => { d.appViews.libraryViews?.clear(p.id); return { ok: true as const }; });
  reg("agentViews.save", (p) => ({ ok: d.appViews.agentViews.save(p, p.state) }));
  reg("agentViews.clear", (p) => { d.appViews.agentViews.clear(p); return { ok: true as const }; });
  reg("apps.release", (p) => { d.appViews.release(p.url); return { ok: true as const }; });
  reg("apps.callTool", (p) => d.appViews.callTool(p.viewId, p.name, p.arguments));
  reg("mcp.setAllowedTools", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    d.mcp.setAllowedTools(p.spaceId, p.id, p.tools);
    d.gateway.notifyPolicyChanged(p.spaceId);
    rpc.broadcast("mcp.changed", {});
    return { ok: true as const };
  });
  reg("computer.allowedApps.list", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return { apps: d.computerAllowlist.list(p.spaceId) };
  });
  reg("computer.allowedApps.set", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    const before = d.computerAllowlist.list(p.spaceId);
    const apps = d.computerAllowlist.replace(p.spaceId, p.apps);
    // Persisting is not the whole of a revocation. A session that answered "always" holds its own
    // in-memory grant for that app, and would keep driving it until it ended — so every app dropped
    // from the list is dropped from the live grants too.
    for (const bundleId of before) {
      if (!apps.includes(bundleId)) d.browserPermissions.revoke(`computer_act:${bundleId}`);
    }
    return { apps };
  });
  reg("mcp.calls.list", (p) => ({ calls: d.calls.list(p) }));
  /** Returns the authorization URL and nothing else — the RENDERER opens it in the system browser, and
   *  the redirect comes back to the gateway's own `/oauth/callback`, never through RPC. Every state
   *  change from here on is announced by `mcp.serverStatus`, not by this call's result. */
  reg("mcp.oauth.start", async (p) => {
    const started = await d.oauth.start(p.id);
    // The row now carries a client registration and a pending flow, so `authKind` reads `"oauth"` even
    // though `oauthStatus` is still `unconfigured` — the settings list has to re-read to show that.
    rpc.broadcast("mcp.changed", {});
    return started;
  });
  reg("mcp.oauth.options", (p) => d.oauth.options(p.id));
  // Each of these stores a token and fires the oauth status callback (hub invalidate, status
  // broadcast); `mcp.changed` is for the settings list, whose `authKind` flips to oauth.
  reg("mcp.oauth.useCli", async (p) => { await d.oauth.useCli(p.id); rpc.broadcast("mcp.changed", {}); return { ok: true as const }; });
  reg("mcp.oauth.setToken", (p) => { d.oauth.setToken(p.id, p.token); rpc.broadcast("mcp.changed", {}); return { ok: true as const }; });
  reg("mcp.oauth.deviceStart", (p) => d.oauth.startDevice(p.id));
  reg("mcp.oauth.deviceWait", async (p) => { await d.oauth.waitDevice(p.id); rpc.broadcast("mcp.changed", {}); return { ok: true as const }; });
  reg("mcp.oauth.setClient", (p) => {
    d.oauth.setClient(p.id, { clientId: p.clientId, clientSecret: p.clientSecret, relay: p.relay });
    rpc.broadcast("mcp.changed", {});
    return { ok: true as const };
  });
  reg("mcp.oauth.disconnect", (p) => {
    // `McpOauth.disconnect` clears the row's state and fires its status callback, which is what
    // invalidates the hub client still holding the revoked Bearer and broadcasts the new `oauthStatus`.
    // `mcp.changed` on top of that is for the settings list itself (`authKind` flips back too).
    d.oauth.disconnect(p.id);
    rpc.broadcast("mcp.changed", {});
    return { ok: true as const };
  });
  reg("mcp.retry", async (p) => { await d.hub.retry(p.id); rpc.broadcast("mcp.changed", {}); return { ok: true as const }; });

  // Space existence is checked for the same reason the skills and mcp handlers do it: the memory doc,
  // its settings flag and the AGENTS.md target are all keyed by space id, so a typo would silently
  // read and write another space's memory rather than saying so.
  reg("memory.get", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return d.memory.state(p.spaceId);
  });
  reg("memory.set", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    const r = d.memory.set(p.spaceId, p.doc);
    rpc.broadcast("memory.changed", { spaceId: p.spaceId });
    return r;
  });
  reg("memory.setAgentsFile", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    const r = d.memory.setAgentsFile(p.spaceId, p.enabled);
    rpc.broadcast("memory.changed", { spaceId: p.spaceId });
    return r;
  });
  // The PROFILE doc (W2): read anywhere, edited only at its defining scope. A profile-doc edit reaches
  // every space of the profile, so each of their panels is told.
  reg("memory.getProfile", (p) => {
    if (!d.profiles.get(p.profileId)) throw new NotFoundError("profile", p.profileId);
    return d.memory.profileState(p.profileId);
  });
  reg("memory.setProfile", (p) => {
    if (!d.profiles.get(p.profileId)) throw new NotFoundError("profile", p.profileId);
    const r = d.memory.setProfile(p.profileId, p.doc);
    for (const sp of d.spaces.list(p.profileId)) rpc.broadcast("memory.changed", { spaceId: sp.id });
    return r;
  });
  reg("memory.setProfileDocEnabled", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    const r = d.memory.setProfileDocEnabled(p.spaceId, p.enabled);
    rpc.broadcast("memory.changed", { spaceId: p.spaceId });
    return r;
  });
  // Per-session on purpose: the SessionService joins the session row (agent kind, space, cwd) to the
  // ground truth that belongs to that session and no other.
  reg("memory.sources", (p) => d.sessions.memorySources(p.sessionId));

  // Memory repos (Agent Memory Repo): one per profile, inherited by its spaces, and optionally one per
  // space beside it (a team's). Every change is told to every space that shows the repo: all of a
  // profile's spaces for its repo, the one space for a space's own.
  type Owner = { scope: "profile" | "space"; ownerId: string };
  const ownerOf = (p: Owner): RepoOwner => {
    if (p.scope === "profile" ? !d.profiles.get(p.ownerId) : !d.spaces.get(p.ownerId)) throw new NotFoundError(p.scope, p.ownerId);
    return { scope: p.scope, id: p.ownerId };
  };
  const repoChanged = (o: RepoOwner): void => {
    const ids = o.scope === "space" ? [o.id] : d.spaces.list(o.id).map((sp) => sp.id);
    for (const spaceId of ids) rpc.broadcast("memory.changed", { spaceId });
  };
  const reposOfSpace = async (spaceId: string) => {
    const sp = d.spaces.get(spaceId);
    if (!sp) throw new NotFoundError("space", spaceId);
    const own = await d.memoryRepos.state({ scope: "space", id: spaceId }, spaceId);
    const inherited = await d.memoryRepos.state({ scope: "profile", id: sp.profileId }, spaceId);
    return { repos: [own, inherited].filter((r): r is NonNullable<typeof r> => r !== null) };
  };
  reg("memory.repo.get", async (p) => {
    if ((p.profileId === undefined) === (p.spaceId === undefined)) throw new RpcError("BAD_PARAMS", "give exactly one of profileId or spaceId");
    if (p.spaceId !== undefined) return reposOfSpace(p.spaceId);
    const st = await d.memoryRepos.state(ownerOf({ scope: "profile", ownerId: p.profileId! }));
    return { repos: st ? [st] : [] };
  });
  /** One repo-changing call: run it, tell every space that shows the repo, answer with its result. */
  const changing = <T>(p: Owner, fn: (o: RepoOwner) => Promise<T> | T): Promise<T> => (async () => {
    const o = ownerOf(p);
    const r = await fn(o);
    repoChanged(o);
    return r;
  })();
  reg("memory.repo.create", (p) => changing(p, (o) => d.memoryRepos.create(o, p.path)));
  reg("memory.repo.attach", (p) => changing(p, (o) => d.memoryRepos.attach(o, p.path)));
  reg("memory.repo.detach", (p) => changing(p, (o) => { d.memoryRepos.detach(o); return { ok: true as const }; }));
  reg("memory.repo.setInherited", async (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    d.memoryRepos.setInherited(p.spaceId, p.enabled);
    rpc.broadcast("memory.changed", { spaceId: p.spaceId });
    return reposOfSpace(p.spaceId);
  });
  reg("memory.repo.log", async (p) => ({ commits: await d.memoryRepos.log(ownerOf(p), p.limit) }));
  reg("memory.repo.setRemote", (p) => changing(p, (o) => d.memoryRepos.setRemote(o, p.url)));
  reg("memory.repo.checkRemote", (p) => d.memoryRepos.checkRemote(ownerOf(p)));
  reg("memory.repo.setSync", (p) => changing(p, (o) => d.memoryRepos.setSync(o, p.enabled, p.confirmPrivate === true)));
  reg("memory.repo.sync", (p) => changing(p, (o) => d.memoryRepos.sync(o)));
  reg("memory.repo.importClaude", async (p) => {
    const o = ownerOf(p);
    const r = await d.memoryRepos.importClaude(o, { dryRun: p.dryRun });
    if (r.sha !== null) repoChanged(o);
    return r;
  });
  // What the page is handed counts as shown: a file it lists as left out is listed again only once it changes.
  reg("memory.repo.claudeBackfill", async (p) => {
    ownerOf({ scope: "profile", ownerId: p.profileId });
    if (!d.claudeBackfill) return { ...NEVER_RUN, error: "this Realm reads no Claude folder" };
    if (p.run) await d.claudeBackfill.runAgain();
    return d.claudeBackfill.seen(p.profileId);
  });
  reg("memory.repo.setClaudeProject", async (p) => {
    const o = ownerOf({ scope: "profile", ownerId: p.profileId });
    if (!d.claudeBackfill) throw new RpcError("MEMORY_NO_CLAUDE", "this Realm reads no Claude folder");
    const r = await d.claudeBackfill.choose(p.profileId, p.project, p.into);
    if (r.sha !== null) repoChanged(o);
    return r;
  });

  // The memory library. Every call is checked against the files its sources list (`MemoryLibrary`);
  // a write tells every space whose memory changed, and the library pages, itself.
  const profileOf = (profileId: string): string => {
    if (!d.profiles.get(profileId)) throw new NotFoundError("profile", profileId);
    return profileId;
  };
  reg("memory.library.sources", (p) => ({ sources: d.memoryLibrary.sources(profileOf(p.profileId)) }));
  reg("memory.library.list", (p) => ({ entries: d.memoryLibrary.list(profileOf(p.profileId), { sourceId: p.sourceId, query: p.query }) }));
  reg("memory.library.search", (p) => ({ entries: d.memoryLibrary.list(profileOf(p.profileId), { query: p.query }) }));
  reg("memory.library.read", (p) => d.memoryLibrary.read(p.id, p.profileId === undefined ? null : profileOf(p.profileId)));
  reg("memory.library.write", (p) => d.memoryLibrary.write(p.id, p.text, p.confirmExternal === true));
  reg("memory.library.create", (p) => d.memoryLibrary.create(p));
  reg("memory.library.delete", (p) => d.memoryLibrary.delete(p.id, p.confirmExternal === true));

  reg("projects.list", (p) => d.projects.list(p.spaceId));
  reg("projects.create", (p) => { const r = d.projects.create(p); rpc.broadcast("items.changed", { spaceId: r.spaceId }); return r; });
  reg("projects.clone", async (p) => {
    const rootPath = p.path ?? cloneFolder(p.url);
    const { defaultBranch } = await cloneRepo({ url: p.url, into: rootPath, branch: p.branch });
    const r = d.projects.findByRoot(rootPath, p.spaceId) ?? d.projects.create({ spaceId: p.spaceId, name: basename(rootPath), rootPath, defaultBranch });
    rpc.broadcast("items.changed", { spaceId: r.spaceId });
    return r;
  });
  reg("projects.open", (p) => {
    const opened = openProject({ profiles: d.profiles, spaces: d.spaces, projects: d.projects, environments: d.environments }, p);
    if (opened.createdSpace) rpc.broadcast("spaces.changed", {});
    rpc.broadcast("items.changed", { spaceId: opened.space.id });
    // The checkout is what the workspace selector lists, and the window refreshes it on its own event.
    rpc.broadcast("environments.changed", { spaceId: opened.space.id });
    return { space: opened.space, project: opened.project, environment: opened.environment };
  });
  reg("projects.delete", (p) => { const pr = d.projects.get(p.id); d.projects.delete(p.id); if (pr) rpc.broadcast("items.changed", { spaceId: pr.spaceId }); return { ok: true as const }; });

  reg("environments.list", (p) => d.environments.list(p.spaceId));
  reg("environments.get", (p) => { const e = d.environments.get(p.id); if (!e) throw new NotFoundError("environment", p.id); return e; });
  reg("environments.forProject", (p) => {
    const project = d.projects.get(p.projectId); if (!project) throw new NotFoundError("project", p.projectId);
    if (!statSync(project.rootPath, { throwIfNoEntry: false })?.isDirectory()) throw new RpcError("PATH_NOT_DIRECTORY", `${project.rootPath} is not a folder on this computer`);
    const env = d.environments.ensureAt(project.spaceId, project.rootPath, "checkout");
    rpc.broadcast("environments.changed", { spaceId: env.spaceId });
    return env;
  });
  reg("environments.delete", (p) => {
    // Forgetting the row of a worktree Realm made would strand the directory and its branch on disk,
    // reachable only through `git worktree list` and no longer removable by `removeWorktree` — which
    // needs the row to know where to look. Row and directory go together or not at all.
    const env = d.environments.get(p.id);
    if (env?.kind === "worktree") throw new RpcError("ENVIRONMENT_IS_WORKTREE", "Realm made this worktree; use environments.removeWorktree so the directory goes too");
    d.environments.delete(p.id);
    return { ok: true as const };
  });
  reg("environments.createWorktree", async (p) => {
    const env = await d.envService.createWorktree(p);
    rpc.broadcast("environments.changed", { spaceId: p.spaceId });
    return env;
  });
  reg("environments.worktreeStatus", (p) => d.envService.worktreeStatus(p.id));
  reg("environments.branches", (p) => d.envService.branches(p.spaceId, p.from));
  reg("environments.removeWorktree", async (p) => {
    const spaceId = d.envService.get(p.id).spaceId;
    await d.envService.removeWorktree(p.id, p.acknowledge, { deleteBranch: p.deleteBranch });
    rpc.broadcast("environments.changed", { spaceId });
    return { ok: true as const };
  });

  reg("checkpoints.list", (p) => d.checkpoints.list(p.environmentId, p.sessionId));
  reg("checkpoints.capture", async (p) => {
    const cp = await d.checkpoints.capture({ environmentId: p.environmentId, sessionId: p.sessionId, kind: "manual", label: p.label });
    if (!cp) throw new RpcError("NOT_A_REPOSITORY", "this checkout is not a git repository, so it cannot be checkpointed");
    rpc.broadcast("checkpoints.changed", { environmentId: p.environmentId });
    return cp;
  });
  reg("checkpoints.preview", (p) => d.checkpoints.preview(p.id));
  reg("checkpoints.restore", async (p) => {
    const result = await d.checkpoints.restore(p.id, p.acknowledge);
    // A restore rewrites the working tree, so every cached diff and git chip for that checkout is
    // stale — and it also produced a `pre-restore` checkpoint the list does not have yet.
    changed(result.path);
    rpc.broadcast("checkpoints.changed", { environmentId: result.environmentId });
    return result;
  });
  reg("checkpoints.turnDiff", (p) => d.checkpoints.turnFileDiff(p));

  // Deep search (Plan 16 W1). Profile-scoped server-side — the service's joins are the enforcement,
  // and the service itself checks the profile exists (a typo'd id should say so, not answer empty).
  reg("search.query", (p) => d.search.query(p.profileId, p.query, p.limit));
  reg("search.sessions", (p) => d.search.querySessionsInSpace(p.spaceId, p.query, p.limit));

  // The Library's file browser. One indexed range scan and a count; no transcript is read, which is
  // the whole point of the `artifacts` index existing (see migration v25).
  reg("library.artifacts", (p) => ({ entries: d.artifacts.list(p), total: d.artifacts.count(p.spaceId, p.profileId ?? null, { sessionId: p.sessionId ?? null, perFile: p.perFile, type: p.type ?? null, query: p.query ?? "" }) }));
  reg("library.open", (p) => ({ seenSince: d.artifacts.open(p.profileId) }));
  reg("library.browse", (p) => d.artifacts.browse(p));
  reg("library.star", (p) => ({ starred: d.artifacts.star(p) }));
  reg("library.saved", (p) => d.savedTurns.list(p.profileId, p.limit));
  // Files a person adds to the Library: copied in under the profile, and listed beside the index.
  reg("library.add", (p) => d.libraryFiles.add(p));
  // …and taken out again: only what was added, and only Realm's copy, held a while for the undo.
  reg("library.remove", (p) => d.libraryFiles.remove(p));
  reg("library.restore", (p) => d.libraryFiles.restore(p));

  // Import from the agent CLIs' own stores. `scan` is a pure read — it opens ~/.claude, ~/.codex and
  // ~/.cursor read-only and answers; nothing is created by looking. `apply` is the only writer, and
  // broadcasts its own items/spaces/memory/skills changes once at the end rather than per row.
  reg("import.scan", () => d.imports.scan());
  reg("import.apply", (p) => d.imports.apply(p));
  reg("import.refile.scan", (p) => d.imports.refileScan(p.spaceId));
  reg("import.refile.apply", (p) => d.imports.refileApply(p));
  reg("import.sessions.start", (p) => {
    refuseWhileDraining("import past sessions");
    return d.imports.startSessionImport(p.profileId, p.sources);
  });
  reg("import.sessions.status", () => d.imports.sessionImportStatus());
  reg("import.sessions.cancel", (p) => ({ ok: d.imports.cancelSessionImport(p.jobId) }));

  reg("items.list", (p) => d.items.list(p.spaceId));
  reg("items.listAll", () => d.items.listAll());
  reg("items.create", (p) => { const r = d.items.create(p); rpc.broadcast("items.changed", { spaceId: r.spaceId }); return r; });
  reg("items.update", (p) => {
    const r = d.items.update(p);
    // A session put away is read for memory and recapped now, rather than after its quiet spell.
    if (p.archived === true && r.kind === "session") {
      d.memoryLearning?.sessionArchived(r.refId);
      void d.summaries?.onEnded(r.refId);
    }
    rpc.broadcast("items.changed", { spaceId: r.spaceId });
    return r;
  });
  reg("items.setSection", (p) => {
    const r = d.items.setSection(p.id, p.section);
    rpc.broadcast("items.changed", { spaceId: r.spaceId });
    return r;
  });
  reg("items.renameSection", (p) => {
    const count = d.items.renameSection(p.spaceId, p.from, p.to);
    if (count > 0) rpc.broadcast("items.changed", { spaceId: p.spaceId });
    return { count };
  });
  reg("items.delete", async (p) => {
    const it = d.items.get(p.id);
    if (it?.kind === "terminal") { d.terminals.close(it.refId); return { ok: true as const }; } // closes pty + row + item, broadcasts
    if (it?.kind === "browser") { d.browsers.close(it.refId); return { ok: true as const }; } // deletes row + item, broadcasts
    if (it?.kind === "machine") { d.machines.close(it.refId); return { ok: true as const }; } // disconnects + row + item, broadcasts
    if (it?.kind === "simulator") { d.simulators.close(it.refId); return { ok: true as const }; } // drops the row + item; the stream is not ours to kill
    if (it?.kind === "documents") { d.documents.close(it.refId); return { ok: true as const }; } // deletes row + item, broadcasts
    if (it?.kind === "session") { await d.sessions.delete(it.refId); return { ok: true as const }; } // disposes handle + row + item, broadcasts
    d.items.delete(p.id);
    if (it) rpc.broadcast("items.changed", { spaceId: it.spaceId });
    return { ok: true as const };
  });

  // The port block is claimed here, not in TerminalService: allocation probes the machine's ports
  // and so is async, while `open` must stay synchronous around its pty/row/item transaction. By the
  // time `open` reads the environment back, the block is on the row.
  reg("terminals.create", async (p) => {
    const env = p.cwd ? d.environments.findByPath(p.spaceId, p.cwd) : d.environments.ensurePrimary(p.spaceId);
    if (env) await d.ports.ensureBlock(env.id);
    return d.terminals.open(p);
  });
  reg("terminals.list", (p) => d.terminals.list(p.spaceId));
  reg("terminals.read", (p) => d.terminals.read(p.terminalId, p.cursor, { peek: p.peek === true }));
  reg("terminals.write", (p) => { d.terminals.write(p.terminalId, p.data); return { ok: true as const }; });
  reg("terminals.prefill", async (p) => { await d.terminals.prefill(p.terminalId, p.command); return { ok: true as const }; });
  reg("terminals.resize", (p) => { d.terminals.resize(p.terminalId, p.cols, p.rows); return { ok: true as const }; });
  reg("terminals.close", (p) => { d.terminals.close(p.terminalId); return { ok: true as const }; });
  reg("terminals.programs", () => d.terminals.programs());

  reg("browsers.create", (p) => d.browsers.open(p));
  reg("browsers.get", (p) => d.browsers.get(p.browserId));
  reg("browsers.profile", (p) => d.browsers.profileOf(p.browserId, d.profiles));
  reg("browsers.update", (p) => { d.browsers.update(p.browserId, p); return { ok: true as const }; });
  reg("browsers.designAsk", async (p, ctx) => {
    // A frame's screenshot is attached only if it is one `browsers.designFrame` wrote and it is still
    // there: the path comes from the renderer, and the attachments folder is swept after a day.
    const shot = p.frame?.image;
    const frame = p.frame && { ...p.frame, image: shot && dirname(resolve(shot.path)) === tempAttachmentDir(d.home) && existsSync(shot.path) ? shot : null };
    await d.sessions.sendDesign(p.sessionId, d.browsers.get(p.browserId).spaceId, p.element ?? null, p.prompt, senderOf(p.drivenBy, ctx), p.others, frame);
    return { ok: true as const };
  });
  reg("browsers.designFrame", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return readDesignFrame({ servers: d.mcp.list(p.spaceId).servers, call: (id, tool, args) => d.hub.call(id, tool, args), home: d.home },
      "link" in p ? { link: p.link } : { selection: true });
  });
  reg("browsers.designVersions", (p) => d.checkpoints.designVersions(d.sessions.get(p.sessionId)));
  reg("browsers.designRestore", async (p) => ({ restored: await d.sessions.restoreDesign(p.sessionId, p.direction) }));
  reg("browsers.designRuns", () => d.sessions.designRuns());
  reg("browsers.close", (p) => { d.browsers.close(p.browserId); return { ok: true as const }; });
  reg("browsers.sweepIncognito", () => ({ removed: d.browsers.sweepIncognito() }));
  reg("browsers.downloadDir", (p) => ({ dir: spaceDownloadDir(d.projects, d.spaces, p.spaceId) }));
  reg("browsers.screenshotDir", (p) => ({ dir: spaceScreenshotDir(d.spaces, p.spaceId) }));
  reg("browsers.suggest", (p) => ({ pages: d.browsers.suggest(p.spaceId, p.query, p.limit) }));
  reg("browsers.recent", (p) => ({ pages: d.browsers.recent(p.spaceId, p.limit) }));
  reg("browsers.clearHistory", (p) => { d.browsers.clearHistory(p.profileId); return { ok: true as const }; });
  // A phone watching a pane (mobile.v1): main has the views, and covers a page's password fields
  // before its picture leaves it. With no window there is no page loaded to picture.
  reg("browsers.views", async () => d.browserBridge.level === "window"
    ? { browserIds: ((await d.browserBridge.call("phoneViews", {})) as { browserIds: string[] }).browserIds }
    : { browserIds: [] });
  reg("browsers.capture", async (p) => (await d.browserBridge.call("phoneFrame", p)) as MethodResult<"browsers.capture">);

  /* Machines (Plan 25 W3). `create` and `update` are the only two that take a password, and neither
     hands one back: `passwordStored` is a boolean about what happened, because with no encryption
     key the server refuses to store one and the form must not claim otherwise. */
  reg("machines.create", (p) => {
    const r = d.machines.create(p);
    // The guest's shape is Realm's own configuration rather than a secret or an address, so it goes
    // in `settings` keyed by machine id — no column, no migration, and it survives a restart.
    if (p.guest) d.settings.set(`machine.guest:${r.machineId}`, p.guest);
    return r;
  });
  reg("machines.list", (p) => ({ machines: d.machines.list(p.spaceId), states: d.machines.states(p.spaceId) }));
  reg("machines.get", (p) => ({ machine: d.machines.get(p.machineId), state: d.machines.stateOf(p.machineId) }));
  reg("machines.update", (p) => {
    const { passwordStored } = d.machines.update(p.machineId, p);
    // Persisted here for the same reason `create` does it: the guest's shape is Realm's own
    // configuration, so it lives in `settings` rather than earning a column.
    if (p.guest) d.settings.set(`machine.guest:${p.machineId}`, p.guest);
    return { machine: d.machines.get(p.machineId), passwordStored };
  });
  reg("machines.start", (p) => ({ state: d.machines.start(p.machineId) }));
  reg("machines.stop", (p) => ({ state: d.machines.stop(p.machineId) }));
  reg("machines.endpoint", (p) => ({ state: d.machines.stateOf(p.machineId) }));
  reg("machines.close", (p) => { d.machines.close(p.machineId); return { ok: true as const }; });

  reg("simulators.create", (p) => {
    const r = d.simulators.create({ spaceId: p.spaceId, name: p.name, udid: p.udid });
    return r;
  });
  reg("simulators.devices", async () => ({ devices: await d.simulators.devices(), available: await d.simulators.available() }));
  reg("simulators.list", (p) => ({ simulators: d.simulators.list(p.spaceId), states: d.simulators.states(p.spaceId) }));
  reg("simulators.get", (p) => ({ simulator: d.simulators.get(p.simulatorId), state: d.simulators.stateOf(p.simulatorId) }));
  reg("simulators.start", (p) => ({ state: d.simulators.start(p.simulatorId, p.udid, p.platform, p.physical) }));
  reg("simulators.stop", async (p) => ({ state: await d.simulators.stop(p.simulatorId) }));
  reg("simulators.close", (p) => { d.simulators.close(p.simulatorId); return { ok: true as const }; });
  reg("simulators.seen", (p) => { d.simulators.seen(p.simulatorId); return { ok: true as const }; });
  reg("viewers.open", async (p) => ({ viewer: await d.viewers.open(p) }));
  reg("viewers.list", () => ({ viewers: d.viewers.list() }));
  reg("viewers.close", async (p) => { await d.viewers.close(p.viewerId); return { ok: true as const }; });
  reg("viewers.resize", (p) => { d.viewers.resize(p); return { ok: true as const }; });
  reg("viewers.apps", () => ({ apps: d.hiddenApps.list() }));
  reg("viewers.launch", async (p) => ({ app: await d.launcher.launch(p) }));
  reg("simulators.ui", async (p) => ({ ui: await d.simulators.ui(p.simulatorId) }));
  reg("simulators.setUi", (p) => d.simulators.setUi(p.simulatorId, p.option, p.value));
  reg("simulators.poke", (p) => d.simulators.poke(p.simulatorId, p.poke));
  reg("simulators.ax", async (p) => ({ tree: await d.simulators.ax(p.simulatorId) }));
  reg("simulators.apps", async (p) => ({ apps: await d.simulators.apps(p.simulatorId) }));
  reg("simulators.screenshot", (p) => d.simulators.screenshot(p.simulatorId));
  reg("simulators.capture", async (p) => {
    // A PNG whichever way it was taken — simctl's, adb's `screencap` or the phone runner's — so its
    // size is read off its own header rather than asked of the device a second time.
    const png = await d.simulators.capture(p.simulatorId);
    const size = pngSize(png);
    return { data: png.toString("base64"), mimeType: "image/png", width: size?.width ?? 0, height: size?.height ?? 0 };
  });
  reg("simulators.webcams", async () => ({ webcams: await d.simulators.webcams() }));
  reg("simulators.events", async (p) => ({ events: await d.simulators.events(p.simulatorId, p.limit) }));
  reg("simulators.act", (p) => d.simulators.act(p.simulatorId, p.act));

  reg("goals.get", (p) => ({ goal: d.goals.get(p.sessionId) }));
  reg("goals.list", () => ({ goals: d.goals.list() }));
  reg("goals.start", async (p) => ({ goal: await d.goals.start(p.sessionId, p.objective, p.tokenBudget) }));
  reg("goals.set", (p) => ({ goal: d.goals.set(p.sessionId, p.status, p.note) }));
  reg("goals.resume", async (p) => ({ goal: await d.goals.resume(p.sessionId) }));
  reg("goals.clear", (p) => { d.goals.clear(p.sessionId); return { ok: true as const }; });

  reg("eggs.list", () => ({ packs: d.eggs.unlocked() }));
  reg("eggs.unlock", (p) => ({ pack: d.eggs.unlock(p.passphrase) }));
  reg("eggs.forget", (p) => { d.eggs.forget(p.id); return { ok: true as const }; });

  /* What this Mac can offer. The connect flow leaves the local-VM route out ENTIRELY when qemu is
     unavailable rather than offering it disabled — design.md, "where the owner has said nothing,
     show nothing". */
  reg("machines.capabilities", async () => {
    const { qemu, catalog } = await d.machines.capabilities();
    return {
      qemu: {
        available: qemu.unavailable === null,
        unavailable: qemu.unavailable,
        version: qemu.version,
        hvf: qemu.hvf,
        arches: Object.keys(qemu.binaries) as ("aarch64" | "x86_64")[],
      },
      catalog: catalog.map((e) => ({
        id: e.id, name: e.name, summary: e.summary, arch: e.arch, bytes: e.bytes, kind: e.kind,
        memoryMb: e.memoryMb, cpus: e.cpus, diskGb: e.diskGb,
        // An entry with no published checksum is offered as an IMPORT, not a download: a hash
        // nobody verified would look like a guarantee.
        verified: e.sha256.length === 64,
      })),
      absent: CATALOG_ABSENT_NOTE,
    };
  });
  reg("machines.images.list", async () => ({ images: await d.machines.images().list() }));
  reg("machines.images.download", async (p) => {
    const { catalog } = await d.machines.capabilities();
    const entry = catalog.find((e) => e.id === p.catalogId);
    if (!entry) throw new RpcError("NOT_FOUND", `no catalog image "${p.catalogId}"`);
    // Fire-and-follow: the answer is that it started, and the pane reads the progress events. An RPC
    // that awaited two gigabytes would hold a socket for minutes and time out on any slow link.
    void d.machines.fetchImage(p.machineId, { id: entry.id, url: entry.url, sha256: entry.sha256, bytes: entry.bytes, kind: entry.kind, name: entry.name });
    return { ok: true as const };
  });
  reg("machines.images.cancel", (p) => { d.machines.cancelImage(p.machineId); return { ok: true as const }; });
  reg("machines.apps", async () => {
    try {
      const r = (await d.browserBridge.call("computerListApps", {})) as { apps?: { bundleId: string; name: string }[]; accessibility?: boolean };
      // An ungranted Mac answers `accessibility: false`, and the honest shape of that is an empty
      // list: the route disappears rather than offering a picker whose every choice would refuse.
      return { apps: r.accessibility === false ? [] : (r.apps ?? []).map((a) => ({ bundleId: a.bundleId, name: a.name })) };
    } catch { return { apps: [] }; }
  });
  reg("machines.capture", async (p) => {
    const driver = await d.machines.driverFor(p.machineId);
    if (!driver) throw new RpcError("NOT_FOUND", "that machine has nothing to capture");
    const frame = await driver.screenshot();
    return { data: frame.data.toString("base64"), mimeType: "image/jpeg", width: frame.width, height: frame.height };
  });
  reg("machines.images.remove", async (p) => { await d.machines.images().remove(p.sha256, p.kind); return { ok: true as const }; });

  // The document workspace (Plan 17 W1). Unlike the browser methods above, these carry file CONTENT:
  // the server is the only process that reads and writes documents, which is what lets an agent edit
  // one with its ordinary Write/Edit tools and have the open pane show it.
  reg("documents.create", (p) => d.documents.open(p));
  reg("documents.get", (p) => d.documents.get(p.documentsId));
  reg("documents.setTabs", (p) => d.documents.setTabs(p.documentsId, p.openPaths, p.activePath, p.pinnedPaths));
  reg("documents.close", (p) => { d.documents.close(p.documentsId); return { ok: true as const }; });
  reg("documents.detach", (p) => { d.documents.detach(p.documentsId); return { ok: true as const }; });
  reg("documents.list", async (p) => ({ entries: await d.documents.list(p.documentsId, p.dir) }));
  reg("documents.spaceRoot", (p) => ({ root: d.documents.rootForSpace(p.spaceId) }));
  reg("documents.listInSpace", async (p) => ({ entries: await d.documents.listInRoot(d.documents.rootForSpace(p.spaceId), p.dir) }));
  reg("documents.read", (p) => d.documents.read(p.documentsId, p.path));
  reg("documents.write", (p) => d.documents.write(p.documentsId, p.path, p.text, p.baseHash));
  reg("documents.readInSpace", (p) => d.documents.readInSpace(p.spaceId, p.path));
  reg("documents.writeInSpace", (p) => d.documents.writeInSpace(p.spaceId, p.path, p.text, p.baseHash));
  reg("documents.createFile", (p) => d.documents.createFile(p.documentsId, p.path, p.kind, p.title));
  reg("documents.createFolder", (p) => d.documents.createFolder(p.documentsId, p.path));
  reg("documents.renameFile", (p) => d.documents.renameFile(p.documentsId, p.from, p.to));
  // Plan 22 — school workflows. Previews are a port+token the renderer builds frame URLs from;
  // openPath is the one "put this file on screen" call both the store and the docs_open tool use.
  reg("documents.previewInfo", () => d.documents.previewInfo());
  reg("documents.viewUrl", (p) => d.documents.viewUrl(p.path));
  reg("documents.openPath", (p) => d.documents.openPath(p));
  reg("documents.progressRead", (p) => d.documents.progressRead(p.documentsId, p.path));
  reg("documents.progressRecord", (p) => d.documents.progressRecord(p));
  reg("documents.progressStorage", (p) => d.documents.progressStorage(p));
  reg("lectures.start", (p) => d.lectures.start(p));
  reg("lectures.list", async (p) => ({ lectures: await d.lectures.list(p.spaceId) }));
  reg("meetings.saveNotes", (p) => d.meetingNotes.save(p));
  reg("meetings.cancelSummary", (p) => ({ cancelled: d.meetingNotes.cancelSummary(p.meetingId) }));
  reg("meetings.list", (p) => d.meetingNotes.list(p.spaceId));
  reg("plynn.list", () => d.plynn.list());
  reg("plynn.import", (p) => d.plynn.import(p));

  // The browser agent host's bridge (Plan 11 W3). `register` is raw `rpc.register` rather than `reg`
  // because it is the one method that needs its caller's socket — the bridge sends that exact client
  // its `browserHost.op` events from then on.
  rpc.register("browserHost.register", Methods["browserHost.register"].params, async (p, ctx) => {
    // The executor IS a socket: everything after this line answers it by `sendTo`. An in-process call
    // has none to adopt, and a phone is never the Mac's own Electron.
    if (!ctx.client || ctx.principal !== "local") throw new RpcError("FORBIDDEN", "only Realm's own app can register as the browser host");
    d.browserBridge.register(ctx.client, { hasWindow: p.hasWindow });
    // A re-register that names no list (main's window opening or closing) keeps the one it had.
    if (p.ignore) rpc.ignore(ctx.client, p.ignore);
    // Adopt the `oauth` domain key from main's Keychain-anchored keyring, so `oauthJson` stops being
    // plaintext in realm.db. Fire-and-forget on purpose: registration must not block on it, and a
    // failure is the pre-existing plaintext posture rather than a broken bridge. Re-fetched on every
    // register, so an Electron main that restarted re-supplies it.
    //
    // Both keys land in module-level secret boxes, which is what makes them survive the app rather
    // than the window. Quitting Realm costs nothing here: the daemon holds the keys for its whole
    // life, and a new Electron re-supplies them on its next register. The one case that loses them is
    // a daemon that restarts with no Electron running to ask — after that, oauth falls back to its
    // documented plaintext posture and machines refuse to store a password at all, until the next
    // time the app is opened.
    void d.browserBridge.call("oauthKey", {})
      .then((r) => { oauthSecretBox.setKey(typeof (r as { key?: unknown })?.key === "string" ? (r as { key: string }).key : null); })
      .catch(() => { /* no key: writes stay plaintext, exactly as before this existed */ });
    // And the `machine` key beside it (Plan 25 W3), on the same terms and for the same reason: the
    // server is what performs a machine's RFB handshake, so it is what has to be able to open the
    // password. Its failure mode is NOT the same as oauth's — no key means machines refuse to store
    // a password at all rather than writing one in the clear.
    void d.browserBridge.call("machineKey", {})
      .then((r) => { machineSecretBox.setKey(typeof (r as { key?: unknown })?.key === "string" ? (r as { key: string }).key : null); })
      .catch(() => { /* no key: a machine that needs a password says so instead of storing one */ });
    /* …and the `eggs` key, which remembers a friend group's word between launches. Its own domain
       and its own key, like the two above: `secret-box` mixes the domain in as AAD, so a blob from
       here could not be opened as a machine password even by accident. No key means the word is
       remembered in the clear — see `eggSecretBox.seal` for why that is the right trade here and
       the wrong one for a machine password. */
    void d.browserBridge.call("eggsKey", {})
      .then((r) => {
        eggSecretBox.setKey(typeof (r as { key?: unknown })?.key === "string" ? (r as { key: string }).key : null);
        // Boot's restore ran before this key existed, so the sealed words are opened now.
        if (d.eggs.restore() > 0) rpc.broadcast("eggs.changed", {});
      })
      .catch(() => {});
    /* …and the `remote` key (Plan 28), which opens this Mac's Realm Mobile identity. Machine's failure
       mode, not oauth's: no key, no identity written in the clear, and the service reports itself
       locked until one arrives. Once it does, a Mac with a phone paired dials the relay. */
    void d.browserBridge.call("remoteKey", {})
      .then((r) => { remoteSecretBox.setKey(typeof (r as { key?: unknown })?.key === "string" ? (r as { key: string }).key : null); d.remote.keyChanged(); })
      .catch(() => { /* no key: Realm Mobile stays locked, and Settings says so */ });
    return { ok: true as const };
  });
  reg("browserHost.result", (p) => { d.browserBridge.handleResult(p); return { ok: true as const }; });

  // The feed (Plan 12 W5). Reads and read-marking only: rows are written by the producers' hooks
  // (sessions, hub, refusal sites), never over RPC. Both answers carry the server-computed unread
  // count, the sidebar pill's one source; the service broadcasts `notifications.changed` itself.
  // Durable runs. `create` returns as soon as the row exists — dispatch and every later transition
  // reach the client as `runs.changed`, so no handler here waits on an agent.
  // Scheduled tasks. Space-checked on the read and the create like every other scoped path; the
  // by-id methods let the service raise NotFoundError itself, since it has to load the row anyway.
  reg("schedules.list", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return d.schedules.list(p.spaceId);
  });
  reg("schedules.create", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    // The person's own path (the Scheduled page, the phone): Full access unless they picked lower.
    return d.schedules.create({ ...p, permissionMode: p.permissionMode ?? "bypassPermissions" });
  });
  reg("schedules.update", (p) => d.schedules.update(p));
  reg("schedules.delete", (p) => ({ deleted: d.schedules.remove(p.id) }));
  reg("schedules.runNow", (p) => d.schedules.runNow(p.id));

  // Teammates. The space-scoped reads check the space; the by-id methods let the service
  // raise NotFoundError, since it loads the row anyway.
  reg("teammates.list", (p) => d.team.list(p.spaceId, p.archived));
  reg("teammates.get", (p) => d.team.get(p.id));
  reg("teammates.create", (p) => d.team.create(p));
  reg("teammates.update", (p) => d.team.update(p));
  reg("teammates.archive", (p) => d.team.archive(p.id, p.archived));
  reg("teammates.setLead", (p) => d.team.setLead(p.spaceId, p.id));
  reg("teammates.reorder", (p) => d.team.reorder(p));
  reg("teammates.home", (p) => d.team.home(p.id));
  reg("teammates.message", (p, ctx) => { refuseWhileDraining("message a teammate"); return d.team.message(p.id, p.text, senderOf(p.drivenBy, ctx)); });
  // The Undo on a `team_set_access` line: the person's, like Team access below.
  reg("teammates.undoAccess", (p, ctx) => { fromTheOwner(ctx); return d.team.undoAccess(p.id, p.from, p.to); });
  reg("teammates.sessions", (p) => d.team.sessions(p.id));
  reg("teammates.usage", (p) => d.team.usage(p));
  reg("teams.board", (p) => { if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId); return d.board.list(p.spaceId, true); });

  reg("runs.list", (p) => d.runs.list(p));
  reg("runs.get", (p) => d.runs.get(p.id));
  reg("runs.create", (p) => { refuseWhileDraining("start a task"); return d.runs.create({ spaceId: p.spaceId, goal: p.goal, title: p.title, constraints: p.constraints, dedupeKey: p.dedupeKey, maxAttempts: p.maxAttempts, deadlineAt: p.deadlineAt }); });
  reg("runs.cancel", (p) => d.runs.cancel(p.id));
  reg("runs.retry", (p) => d.runs.retry(p.id));
  reg("runs.approve", (p) => d.runs.approve(p.id, p.approved, p.note));

  reg("notifications.list", (p) => d.notifications.list(p));
  reg("notifications.markRead", (p) => d.notifications.markRead(p));

  /* Realm Mobile (Plan 28): Settings ▸ Devices, and Electron main's report of whether the owner is at
     this Mac. The mobile API has no path to any of these, and each refuses a phone's principal all the
     same: a phone must never open a pairing window, answer one, remove a phone, or vouch for the
     owner being at the Mac — which would hold its own pushes back.
     The owner on another machine (`token:<id>`, `realm --server … pair`) may pair and remove phones:
     that is a headless server's only way to do it from elsewhere. Only this machine's own app may
     say whether someone is sitting at it. */
  const fromTheOwner = (ctx: CallContext): void => {
    if (ctx.principal !== "local" && ctx.principal !== "cli" && !ctx.principal.startsWith("token:")) throw new RpcError("FORBIDDEN", "only this Mac can do that");
  };
  const fromTheMac = (ctx: CallContext): void => {
    if (ctx.principal !== "local") throw new RpcError("FORBIDDEN", "only this Mac can do that");
  };
  reg("remote.status", (_p, ctx) => { fromTheOwner(ctx); return d.remote.status(); });
  reg("remote.pair.start", (_p, ctx) => { fromTheOwner(ctx); return d.remote.pairStart(); });
  reg("remote.pair.cancel", (_p, ctx) => { fromTheOwner(ctx); d.remote.pairCancel(); return { ok: true as const }; });
  reg("remote.pair.answer", (p, ctx) => { fromTheOwner(ctx); d.remote.pairAnswer(p.requestId, p.accept); return { ok: true as const }; });
  reg("remote.phones.remove", (p, ctx) => { fromTheOwner(ctx); d.remote.removePhone(p.phoneId); return { ok: true as const }; });
  reg("remote.away", (p, ctx) => { fromTheMac(ctx); d.presence.set(p.away); return { ok: true as const }; });

  /* A space's Team access. The person's alone, like Settings ▸ Sign-ins' Security codes switch: no
     agent tool calls it, its control must carry `data-no-agent` so `app_act` cannot press it, and the
     mobile API has no path to it, refused here too. */
  reg("teams.access.get", (p) => d.team.access(p.spaceId));
  reg("teams.access.set", (p, ctx) => { fromTheOwner(ctx); return d.team.setAccess(p.spaceId, p.mode); });

  // The reviewer recipe (Plan 13 W3). `request` returns the moment the reviewer session exists; the
  // verdict arrives later as `review.changed` + a `review_done` notification. Reads and dismissal go
  // through the service so the persisted KV blob has exactly one owner.
  reg("review.request", (p) => d.reviews.request(p.environmentId));
  reg("review.get", (p) => ({ review: d.reviews.get(p.environmentId) }));
  reg("review.dismiss", (p) => { d.reviews.dismiss(p.environmentId); return { ok: true as const }; });
  // The Code Review page. Every read is the service's cached `gh`; `codeReview.submit` is the one
  // write, and the page's Submit button is the only thing that sends it.
  reg("codeReview.status", (p) => d.codeReview.ghStatus(p.force));
  reg("codeReview.list", (p) => d.codeReview.list(p.section, p.cursor, p.force));
  reg("codeReview.search", (p) => d.codeReview.search(p.query, p.cursor));
  reg("codeReview.detail", (p) => d.codeReview.detail(p.ref, p.force));
  reg("codeReview.files", (p) => d.codeReview.files(p.ref, p.headSha));
  reg("codeReview.patches", async (p) => ({ patches: await d.codeReview.patches(p.ref, p.headSha, p.paths) }));
  reg("codeReview.fileLines", async (p) => ({ lines: await d.codeReview.fileLines(p.ref, p.headSha, p.path) }));
  reg("codeReview.submit", (p) => d.codeReview.submit(p));
  reg("codeReview.instructions", (p) => d.codeReview.instructions(p.profileId));
  reg("codeReview.setInstructions", (p) => d.codeReview.setInstructions(p.profileId, p.text));
  reg("codeReview.reviewerPick", (p) => ({ pick: d.codeReview.reviewerPick(p.profileId) }));
  reg("codeReview.setReviewerPick", (p) => d.codeReview.setReviewerPick(p.profileId, p.pick));
  reg("codeReview.pins", (p) => ({ pins: d.codeReview.pins(p.profileId) }));
  reg("codeReview.setPinned", (p) => ({ pins: d.codeReview.setPinned(p.profileId, p.pr, p.pinned) }));
  reg("codeReview.review", (p) => d.codeReview.review(p));
  reg("codeReview.reviewGet", (p) => ({ review: d.codeReview.reviewOf(p.ref) }));
  // A pull request kept live while a tab or pane holds it; the watcher reads, and never writes to GitHub.
  reg("codeReview.watch", (p, ctx) => d.prWatcher.watch(p.ref, p.holder, { client: ctx.client }));
  reg("codeReview.unwatch", (p, ctx) => { d.prWatcher.unwatch(p.ref, p.holder, ctx.client); return { ok: true as const }; });
  reg("codeReview.places", async (p) => ({ places: await d.codeReview.places(p.profileId) }));
  reg("codeReview.thread", (p) => { const t = d.codeReview.thread(p.ref); return { sessionId: t?.sessionId ?? null, spaceId: t?.spaceId ?? null, kept: t?.kept ?? false }; });
  reg("codeReview.ask", (p) => d.codeReview.ask(p));
  reg("delegation.running", (p) => ({ running: [...d.delegation.liveRuns(p.sessionId), ...(d.hostedRuns?.(p.sessionId) ?? [])], groups: d.sessions.deferredGroups(p.sessionId),
    strain: d.delegationTree?.strain(p.sessionId) ?? null }));
  reg("delegation.retry", (p) => { d.sessions.retryDeferredReports(p.sessionId, p.groupId); return { ok: true as const }; });
  reg("delegation.report", (p) => ({ report: d.sessions.deferredReport(p.sessionId, p.groupId, p.childId) }));
  // The tables' side of the same subject: every child a session ever started, settled ones included.
  reg("delegation.children", (p) => ({ ...d.children.list(p.sessionId, { limit: p.limit, before: p.before }), dismissed: d.teammates?.dismissed(p.sessionId) ?? [] }));
  reg("delegation.child", (p) => ({ child: d.children.one(p.sessionId, p.childId) }));
  reg("delegation.addTeammate", (p) => {
    if (!d.teammates) throw new RpcError("UNAVAILABLE", "this Realm cannot add teammates");
    refuseWhileDraining("add a teammate");
    return d.teammates.add(p);
  });
  reg("delegation.dismiss", (p) => {
    if (!d.teammates) throw new RpcError("UNAVAILABLE", "this Realm cannot dismiss sub-agents");
    return { dismissed: d.teammates.dismiss(p.sessionId, p.id) };
  });
  reg("delegation.models", (p) => d.agentRuns.catalogFor(p.sessionId));
  reg("delegation.tab", (p) => d.children.tab(p.sessionId));

  reg("agents.probe", (p) => d.sessions.probe({ force: p.force }));
  reg("agents.probeOne", async (p) => (await d.sessions.probeAgent(p.kind)) ?? null);
  reg("models.catalog", async (p) => ({ rows: await d.modelCatalog.list({ force: p.force }) }));

  reg("cli.status", async (p) => ({ rows: await d.cli.status({ force: p.force }) }));
  // Every decision about WHAT to run is re-made here from the server's own status, never taken from
  // the caller: the client names a kind and an action, and gets a refusal unless that is exactly what
  // the status currently offers. So the provenance rule (no `npm install -g` over a Homebrew install)
  // and the no-route rule hold even against a hand-crafted call.
  reg("cli.run", async (p) => {
    const row = (await d.cli.status()).find((r) => r.kind === p.kind);
    if (!row || row.action !== p.action) throw new RpcError("CLI_ACTION_UNAVAILABLE", `Realm is not offering to ${p.action} ${p.kind} right now`);
    // An update is resolved through the row's PROVENANCE, exactly as `cli.status` resolved the
    // command it showed — the install route answers a different question and, for the five CLIs
    // with an updater of their own, a different command (see `updateSpecFor`).
    const spec = p.action === "update"
      ? updateSpecFor(p.kind, row.provenance, row.latest)
      : specFor(p.kind, p.action, row.latest, await d.cli.installRouteFor(p.kind));
    if (!spec) throw new RpcError("CLI_ACTION_UNAVAILABLE", `no ${p.action} command for ${p.kind}`);
    // The row is what the user read. If the spec disagrees with it, the two derivations have drifted
    // and the honest answer is to run nothing — a button that says one thing and runs another is the
    // one failure this whole path is arranged to prevent.
    if (row.command && spec.display !== row.command) {
      throw new RpcError("CLI_ACTION_UNAVAILABLE", `Realm offered \`${row.command}\` for ${p.kind} and resolved \`${spec.display}\``);
    }
    if (d.cliInstaller.running(p.kind)) throw new RpcError("CLI_ALREADY_RUNNING", `${p.kind} is already installing`);
    return d.cliInstaller.start(p.kind, p.action, spec);
  });

  // Settings → Usage. Space-checked like every other scoped read: a typo'd id should say so rather
  // than answering an empty page for a space that is not there (the `ships.list` posture).
  reg("usage.summary", (p) => {
    if (p.spaceId && !d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return d.usage.summary(p);
  });
  reg("usage.activeDays", (p) => d.usage.activeDays(p));
  reg("usage.setBudget", (p) => d.usage.setBudget(p));
  reg("usage.records", () => d.usage.records());
  reg("cloud.spend", (p) => {
    if (!d.cloudSpend) throw new RpcError("CLOUD_SPEND_UNAVAILABLE", "Cloud spend is not available in this build");
    return d.cloudSpend.snapshot(p.refresh);
  });
  reg("cloud.setCredit", (p) => {
    if (!d.cloudSpend) throw new RpcError("CLOUD_SPEND_UNAVAILABLE", "Cloud spend is not available in this build");
    d.cloudSpend.setCredit(p.provider, p.amount);
    return { ok: true as const };
  });
  reg("cloud.disconnect", async (p) => {
    if (!d.cloudSpend) throw new RpcError("CLOUD_SPEND_UNAVAILABLE", "Cloud spend is not available in this build");
    await d.cloudSpend.disconnect(p.provider);
    return { ok: true as const };
  });
  // The picture on the page about you. Broadcast on every change, so a second window — and the
  // profile chip's menu, which wears the same face — never shows the one that was replaced.
  reg("avatar.get", () => ({ path: d.avatar.get() }));
  reg("avatar.set", (p) => { const path = d.avatar.set(p.path); rpc.broadcast("avatar.changed", { path }); return { path }; });
  reg("avatar.clear", () => { d.avatar.clear(); rpc.broadcast("avatar.changed", { path: null }); return { path: null }; });
  reg("graphify.probe", (p) => d.graphify.probe({ force: p.force }));
  reg("graphify.update", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return d.graphify.update(p.spaceId);
  });
  reg("sessions.list", (p) => d.sessions.list(p.spaceId));
  reg("sessions.listAll", (p) => d.sessions.listRows(p.profileId));
  reg("sessions.listAllFull", (p) => d.sessions.listAll(p.profileId));
  reg("sessions.digest", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return d.sessions.lastReplies(p.spaceId);
  });
  reg("sessions.markSeen", (p) => { d.sessions.markSeen(p.id, p.seq); return { ok: true as const }; });
  reg("sessions.markUnread", (p) => { d.sessions.markUnread(p.id); return { ok: true as const }; });
  reg("sessions.get", (p) => d.sessions.get(p.id));
  // `userDispatched` (W2's ⌘⇧↩) maps to the ONE origin a client may claim; the agent origins are
  // recorded by the server-side tools that create those children, never over RPC.
  // A session made over an access token is another machine's: a Mac's link to this computer is the
  // one client that makes them. Marked here rather than by a param the Mac sends, so that every Mac,
  // older ones included, gets the refusal from a computer that has it.
  reg("sessions.create", (p, ctx) => {
    refuseWhileDraining("start a session");
    return once(ctx, p.deliveryId, "sessions.create", () => {
      const made = d.sessions.create({ ...p, dispatchedBy: p.userDispatched ? { kind: "user-dispatch", sessionId: null } : null });
      if (ctx.principal.startsWith("token:")) d.sessions.markMadeThroughLink(made.session.id);
      return made;
    });
  });
  reg("sessions.startQuickChat", async (p) => { refuseWhileDraining("start a session"); return { session: await d.quickChats.start(p.spaceId) }; });
  reg("sessions.send", async (p, ctx) => {
    confirm(ctx, p.confirmedDeliveries);
    const message = { text: p.text, attachments: p.attachments, mentions: p.mentions, elements: p.elements,
      sessionRefs: p.sessionRefs, mentionRefs: p.mentionRefs, tabRefs: p.tabs, ...(p.spoken ? { spoken: p.spoken } : {}), ...(p.fromView ? { fromView: p.fromView } : {}),
      // `relayed`: the Mac forwarding a message that is not the person's to the session it hosts here.
      ...(p.relayed ? relayedSender(p.relayed) : senderOf(p.drivenBy, ctx)) };
    if (p.afterGroupId) await d.sessions.sendAfterGroup(p.id, p.afterGroupId, message, p.deliveryId);
    else return once(ctx, p.deliveryId, "sessions.send", async () => { await d.sessions.send(p.id, message, p.delivery, { forwardMentions: true }); return { ok: true as const }; }, p.id);
    return { ok: true as const };
  });
  reg("sessions.dequeue", async (p) => { d.sessions.dequeue(p.id, p.queuedId); return { ok: true as const }; });
  reg("limits.get", async () => { await d.planLimits.readLocal(); return { limits: d.planLimits.list() }; });
  reg("sessions.releaseQueued", async (p) => { await d.sessions.releaseQueued(p.id, p.queuedId); return { ok: true as const }; });
  reg("sessions.holdQueued", (p) => ({ ok: true as const, held: d.sessions.holdQueued(p.id, p.queuedId, p.held) }));
  reg("sessions.editQueued", (p, ctx) => ({ edited: d.sessions.editQueued(p.id, p.queuedId, p.text, p.attachments, senderOf(p.drivenBy, ctx)) }));
  reg("sessions.moveQueued", (p) => { d.sessions.moveQueued(p.id, p.queuedId, p.before); return { ok: true as const }; });
  reg("sessions.queued", async (p) => ({ queued: d.sessions.queuedPrompts(p.id), move: d.sessions.pendingMove(p.id), turn: d.sessions.queueTurn(p.id) }));
  reg("sessions.interrupt", async (p, ctx) => {
    confirm(ctx, p.confirmedDeliveries);
    return once(ctx, p.deliveryId, "sessions.interrupt", async () => { await d.sessions.interrupt(p.id, { subAgents: p.subAgents, ...(p.subAgentsOlderThanMs !== undefined ? { startedBefore: Date.now() - p.subAgentsOlderThanMs } : {}) }); return { ok: true as const }; });
  });
  reg("sessions.recordFeedback", (p) => { d.sessions.recordFeedback(p.id, p.messageId, p.rating); return { ok: true as const }; });
  reg("sessions.saved", (p) => ({ seqs: d.savedTurns.forSession(p.id) }));
  reg("sessions.setSaved", (p) => {
    const seqs = d.savedTurns.set(p.id, p.seq, p.saved);
    // Every window: the session's pane may be open in any of them, and the Library's list in another.
    rpc.broadcast("session.saved", { sessionId: p.id, seqs });
    return { seqs };
  });
  // A person answers on a socket (Realm's window, the owner's other Mac) or from their phone; a call
  // made in process is Realm's own code, which may not answer Allow on a card kept for a person.
  reg("sessions.respondPermission", async (p, ctx) => {
    confirm(ctx, p.confirmedDeliveries);
    const by = ctx.client !== null || ctx.principal.startsWith("phone:") ? "person" : "process";
    return once(ctx, p.deliveryId, "sessions.respondPermission", async () => {
      await d.sessions.respondPermission(p.id, p.requestId, p.decision, p.answers, by, p.scope);
      return { ok: true as const };
    });
  });
  // A model, level or mode picked on a teammate's chat is the teammate's from then on, and a mode
  // reaches its task sessions before this returns. The desktop composer and the phone's
  // `session.configure` both set the chip through here.
  reg("sessions.setOptions", async (p, ctx) => {
    confirm(ctx, p.confirmedDeliveries);
    return once(ctx, p.deliveryId, "sessions.setOptions", async () => {
      const s = await d.sessions.setOptions(p.id, { model: p.model, effort: p.effort, permissionMode: p.permissionMode, fastMode: p.fastMode });
      await d.team.followOptions(s, p.permissionMode);
      return s;
    });
  });
  reg("deliveries.confirm", (p, ctx) => { confirm(ctx, p.ids); return { ok: true as const }; });
  // A Mac's attachment for a session here, under the attachments folder like a pasted file.
  reg("files.put", async (p) => {
    const dir = tempAttachmentDir(d.home);
    await mkdir(dir, { recursive: true });
    const path = join(dir, prefixedAttachmentName(basename(p.name)));
    await writeFile(path, Buffer.from(p.data, "base64"));
    return { path };
  });
  reg("sessions.setAgent", async (p) => {
    const s = d.sessions.setAgent(p.id, p.agentKind);
    await d.team.followOptions(s);
    return s;
  });
  reg("sessions.setAccount", (p) => d.sessions.setAccount(p.id, p.accountId));
  // A teammate's chat switched takes the teammate with it, so its next chat and its next edit start there.
  reg("sessions.switchAgent", async (p) => {
    const moved = await d.sessions.switchAgent(p.sessionId, { agentKind: p.agentKind, model: p.model, effort: p.effort });
    d.team.followSwitch(moved);
    return moved;
  });
  /* Laya (`laya/service.ts`). The service makes every refusal — an install with no Python to make it
     from, Shadow before an install — so nothing here decides anything. */
  reg("cloud.status", () => d.cloud.status());
  reg("cloud.gcp.choose", (p) => d.cloud.chooseGcp(p.billingAccount, p.project));
  reg("cloud.azure.choose", (p) => d.cloud.chooseAzure(p.subscription));
  reg("cloud.hosts.add", (p) => d.cloud.add(p.provider, p.spaceId, p.spec, p.accountId));
  reg("cloud.hosts.update", (p) => d.cloud.update(p.id, p.spec));
  reg("cloud.hosts.answers", (p) => d.cloud.answers(p.id));
  reg("cloud.previews.list", (p) => d.cloud.previews(p.id));
  reg("cloud.previews.add", (p) => d.cloud.addPreview(p.id, p.preview));
  reg("cloud.previews.remove", (p) => d.cloud.removePreview(p.id, p.name));
  reg("cloud.hosts.remove", async (p) => {
    const status = await d.cloud.remove(p.id);
    d.held?.removed(p.id);
    return status;
  });
  reg("cloud.accounts.disconnect", (p) => d.cloud.disconnect(p.provider, p.accountId ?? null));
  reg("cloud.accounts.reconnect", (p) => d.cloud.reconnect(p.provider, p.account, p.accountId ?? null));
  reg("cloud.accounts.add", (p) => d.cloud.addAccount(p));
  reg("cloud.accounts.remove", (p) => d.cloud.removeAccount(p.id));
  reg("cloud.accounts.setDefault", (p) => d.cloud.setDefaultAccount(p.provider, p.id));
  reg("computers.drivers", () => d.cloud.drivers());
  reg("computers.made", () => d.cloud.made());
  reg("computers.setup", (p) => d.computerSetup.start(p.id, p.from));
  reg("computers.setup.get", (p) => d.computerSetup.get(p.id));
  reg("computers.version", (p) => d.computerSetup.version(p.id));
  reg("computers.projects", async (p) => {
    if (!d.hostProjects) throw new RpcError("UNAVAILABLE", "this server cannot reach another computer");
    return { projects: await d.hostProjects(p.id) };
  });
  const work = () => {
    if (!d.computerWork) throw new RpcError("UNAVAILABLE", "this server cannot reach another computer");
    return d.computerWork;
  };
  reg("computers.clone", (p) => work().clone(p.id, p.spaceId, httpsUrl(p.url), p.branch));
  reg("computers.cloneSource", (p) => cloneSource(d.sessions.get(p.sessionId).cwd));
  reg("computers.agents", (p) => work().agents(p.id));
  reg("computers.signIn", (p) => work().signIn(p.id, p.spaceId, p.what));
  reg("computers.update", (p) => d.computerSetup.update(p.id, p.from));
  const existing = () => {
    if (!d.existingComputers) throw new RpcError("UNAVAILABLE", "this server cannot add a computer");
    return d.existingComputers;
  };
  reg("computers.ssh.hosts", () => existing().sshHosts());
  reg("computers.ssh.check", (p) => existing().check(p.ssh, p.hostKeys));
  reg("computers.add", (p) => {
    if (p.spaceId !== null && !d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return existing().add({ name: p.name, spaceId: p.spaceId, ssh: p.ssh, hostKeys: p.hostKeys });
  });
  reg("computers.log", (p) => ({ path: existing().log(p.id) }));
  const edits = () => {
    if (!d.computerEdits) throw new RpcError("UNAVAILABLE", "this server cannot edit a computer");
    return d.computerEdits;
  };
  reg("computers.state", async (p) => ({ ...await edits().state(p.id, p.ask ?? true), identityChanged: d.hostKeys?.refused(p.id) ?? false }));
  reg("computers.start", async (p) => {
    const state = await edits().start(p.id);
    d.held?.started(p.id);
    return state;
  });
  reg("computers.stop", (p) => edits().stop(p.id));
  reg("computers.edit", (p) => edits().edit(p.id, p.edit));
  /* Trusting a computer's new host key is the person's alone: no agent tool calls it, its control carries
     `data-no-agent` so `app_act` cannot press it, and only this Mac's own window may call it. */
  const hostKeys = (ctx: CallContext) => {
    fromTheMac(ctx);
    if (!d.hostKeys) throw new RpcError("UNAVAILABLE", "this server cannot check a computer's host key");
    return d.hostKeys;
  };
  reg("computers.hostKey.check", (p, ctx) => hostKeys(ctx).check(p.id));
  reg("computers.hostKey.trust", async (p, ctx) => { await hostKeys(ctx).trust(p.id, p.keys); return {}; });
  reg("computers.remove", async (p) => {
    await edits().remove(p.id);
    d.held?.removed(p.id);
    return {};
  });
  const latex = () => {
    if (!d.latex) throw new RpcError("UNAVAILABLE", "this server cannot compile LaTeX");
    return d.latex;
  };
  reg("latex.status", () => latex().status());
  reg("latex.install", () => latex().install());
  reg("latex.cancelInstall", () => latex().cancelInstall());
  reg("latex.compile", (p) => latex().compile(p));
  reg("latex.mainFile", (p) => latex().mainFile(p));
  reg("latex.syncToPdf", (p) => latex().syncToPdf(p));
  reg("latex.syncToSource", (p) => latex().syncToSource(p));
  reg("latex.paperFiles", (p) => latex().paperFiles(p));
  reg("latex.exportPaper", (p) => latex().exportPaper(p));
  reg("latex.newDocument", async (p) => {
    const ws = d.documents.get(p.documentsId);
    const root = d.documents.rootOfWorkspace(p.documentsId);
    if (!root) throw new RpcError("NOT_FOUND", `no such workspace: ${p.documentsId}`);
    const path = await newLatexDocument(root, p.template, p.name);
    await d.documents.openPath({ spaceId: ws.spaceId, environmentId: ws.environmentId, path: join(root, path) });
    return { path };
  });
  reg("laya.status", () => d.laya.status());
  reg("laya.install", () => d.laya.install());
  reg("laya.setMode", (p) => d.laya.setMode(p.mode));
  reg("laya.deleteLog", () => d.laya.deleteLog());
  reg("laya.train", () => d.laya.train());
  reg("laya.cancelTraining", () => d.laya.cancelTraining());
  reg("laya.record", (p) => d.laya.record(p.simulatorId, p.apps));
  reg("laya.stopRecording", () => d.laya.stopRecording());
  reg("laya.deleteRecordings", () => d.laya.deleteRecordings());
  reg("resources.snapshot", (p) => d.resources.snapshot({ fresh: p.fresh }));
  reg("resources.policies", () => d.resources.policies());
  reg("resources.setPolicy", (p) => d.resources.setPolicy(p.key, p.value));
  reg("resources.free", (p) => d.resources.free(p.action));
  reg("storage.report", (p) => d.storage.report({ fresh: p.fresh }));
  reg("storage.clean", (p) => d.storage.clean(p.kind, p.ids));

  reg("failover.get", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return d.failover.policy(p.spaceId);
  });
  reg("failover.set", (p) => {
    if (!d.spaces.get(p.spaceId)) throw new NotFoundError("space", p.spaceId);
    return d.failover.setPolicy(p.spaceId, p.policy);
  });
  reg("sessions.setEnvironment", (p) => d.sessions.setEnvironment(p.id, p.environmentId));
  reg("sessions.setHost", (p) => d.sessions.setHost(p.id, p.host, p.project));
  reg("sessions.moveToSpace", (p) => d.sessions.moveToSpace(p.id, p.spaceId));
  reg("sessions.keep", (p) => { const kept = d.sessions.keep(p.id, p.spaceId); d.quickChats.kept(p.id); return kept; });
  reg("sessions.moveOptions", (p) => d.sessions.moveOptions(p.id));
  reg("sessions.move", (p) => d.sessions.move(p.id, { to: p.to, keepSourceChanges: p.keepSourceChanges, when: p.when }));
  reg("sessions.cancelMove", (p) => ({ cancelled: d.sessions.cancelMove(p.id) }));
  reg("sessions.streaming", (p) => d.sessions.streaming(p.id));
  reg("sessions.holding", async (p) => ({ ids: await d.sessions.holding(p.ids) }));
  reg("sessions.held", (p) => d.held?.of(d.sessions.get(p.id).id) ?? null);
  reg("sessions.children", (p) => ({ sessions: d.sessions.childrenFor(p.ids) }));
  reg("sessions.events", (p, ctx) => {
    // A Mac reads each session it mirrors here (`HostRouter.catchUp`). Only one made over a link is a
    // Mac's: a `realm remote` reading the computer's own sessions mirrors nothing.
    if (ctx.principal.startsWith("token:") && d.sessions.madeThroughLink(p.id)) d.sessions.macLeads.mirror([p.id]);
    return d.sessions.events(p.id, p.afterSeq, p.limit, { beforeSeq: p.beforeSeq, types: p.types });
  });
  reg("sessions.tail", (p) => d.sessions.tail(p.id, p.limit, p.carriedTypes, p.carriedLimit));
  reg("sessions.harnessAgents", (p) => d.sessions.harnessAgents(p.id, p.beforeSeq));
  reg("sessions.openTerminal", (p) => d.sessions.openTerminal(p.id));
  reg("sessions.openTui", (p) => d.sessions.openTui(p.id, { cols: p.cols, rows: p.rows }, p.face));
  reg("sessions.closeTui", (p) => { d.sessions.closeTui(p.id); return { ok: true as const }; });
  // "Fork from here" (Plan 16 W3): new worktree at the checkpoint's tree + new session carrying the
  // ancestor transcript as text. The service broadcasts environments.changed; sessions.create's own
  // items.changed already rode out of createSession.
  reg("sessions.fork", (p) => { refuseWhileDraining("start a session"); return d.forks.fork(p.checkpointId, p.agentKind); });
  reg("sessions.forkNow", (p, ctx) => { refuseWhileDraining("start a session"); return d.forks.forkNow(p.id, { title: p.title, prompt: p.prompt, agentKind: p.agentKind, sender: senderOf(undefined, ctx) }); });
  reg("sessions.sideChat", (p) => { refuseWhileDraining("start a session"); return d.forks.sideChat(p.id); });
  reg("sessions.mergeBack", (p) => d.forks.mergeBack(p.id, p.summary));
  reg("sessions.delete", async (p) => { await d.sessions.delete(p.id); await d.quickChats.deleted(p.id); return { ok: true as const }; });
  const canvas = () => {
    if (!d.canvas) throw new RpcError("UNAVAILABLE", "this server has no boards");
    return d.canvas;
  };
  reg("canvas.read", (p) => canvas().read(p.spaceId, p.board, p.bodies));
  // The window is the person, so whatever it sends is signed "you"; an agent writes through its own tools.
  reg("canvas.apply", (p) => canvas().apply(p.spaceId, p.board, p.op, "you"));
  reg("canvas.select", (p) => canvas().select(p.spaceId, p.board, p.cards));
  reg("canvas.ask", async (p, ctx) => {
    if (d.sessions.get(p.sessionId).spaceId !== p.spaceId) throw new RpcError("INVALID_PARAMS", "The board and the session must be in the same space.");
    const card = (await canvas().read(p.spaceId, p.board)).doc.cards.find((c) => c.id === p.card);
    if (!card) throw new RpcError("NOT_FOUND", "That card is no longer on the board.");
    await d.sessions.send(p.sessionId, { text: p.prompt, attachments: [], ...senderOf(undefined, ctx), note: boardAskContext(p.board, card, p.element) }, "queue");
    return { ok: true as const };
  });
  reg("canvas.restore", (p) => canvas().restore(p.spaceId, p.board));
  reg("canvas.libraries", (p) => canvas().libraries(p.spaceId, p.board));
  reg("canvas.cardPage", async (p) => d.appViews.serveCard(await cardPage(d.documents.rootForSpace(p.spaceId), p.board, p.card,
    { imported: importedLibrariesDir(d.home), shipped: shippedLibrariesDir() })));
  reg("canvas.libraryPicture", async (p) => {
    if (!d.cardPictures) throw new RpcError("UNAVAILABLE", "this server has no boards");
    if (d.browserBridge.level !== "window") throw new RpcError("UNAVAILABLE", "No Realm window is open to draw the picture in.");
    const { names, ...page } = await libraryPage(d.documents.rootForSpace(p.spaceId), p.board, p.library, { imported: importedLibrariesDir(d.home), shipped: shippedLibrariesDir() });
    const rows = Math.max(1, Math.ceil(names.length / LIBRARY_SHEET_COLUMNS));
    const png = await d.cardPictures.pictureOf(page, { w: LIBRARY_SHEET_COLUMNS * LIBRARY_SHEET_CELL.w, h: rows * LIBRARY_SHEET_CELL.h });
    return { png: png.toString("base64"), names, columns: LIBRARY_SHEET_COLUMNS, cell: { ...LIBRARY_SHEET_CELL } };
  });
  reg("canvas.cardPicture", async (p) => {
    if (!d.cardPictures) throw new RpcError("UNAVAILABLE", "this server has no boards");
    if (d.browserBridge.level !== "window") throw new RpcError("UNAVAILABLE", "No Realm window is open to draw the picture in.");
    const png = await d.cardPictures.picture(p.spaceId, p.board, p.card, { w: p.w, h: p.h, urgent: p.urgent });
    return { png: png.toString("base64") };
  });
  const figma = () => {
    if (!d.figma) throw new RpcError("UNAVAILABLE", "this server has no boards");
    return d.figma;
  };
  // The token is the window's alone to give or take: a second lock behind the CLI's allowlist.
  const fromWindow = (ctx: CallContext) => {
    if (!ctx.client || ctx.principal !== "local") throw new RpcError("FORBIDDEN", "only Realm's own app can connect Figma");
  };
  reg("canvas.figmaStatus", () => figma().status());
  reg("canvas.figmaConnect", (p, ctx) => { fromWindow(ctx); return figma().connect(p.token); });
  reg("canvas.figmaDisconnect", (_p, ctx) => { fromWindow(ctx); return figma().disconnect(); });
  reg("canvas.figmaLook", (p) => figma().look(p.link));
  reg("canvas.figmaImport", (p) => figma().start(p));
  reg("canvas.figmaJob", (p) => figma().job(p.spaceId, p.board));
  reg("canvas.figmaCancel", (p) => figma().cancel(p.job));
  reg("canvas.figmaRefresh", (p) => figma().refresh(p));
}
