import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { tempDir } from "@realm/test-utils";
import {
  goalContinuationPrompt, normalizeAnswers, sessionEvent, sessionListRow, type AskCard, type DelegatedChild, type FileDiff, type Goal, type Item, type PendingMove, type PlanLimits, type QueuedPrompt, type Run, type Schedule,
  type Session, type SessionEvent, type Space, type StoredSessionEvent, type Teammate, type TeammateTaskSession, type UsageSessionRow,
} from "@realm/contracts";
import { tempAttachmentDir } from "@realm/contracts/src/temp-attachments";
import { MobileCalls, MobileEvents, RowSchema, type MobileEvent } from "@realm/remote";
import { MobileApi, phoneGoal } from "./api";
import { pendingMove } from "./rows";
import { channel, fakeRpc, jpegHeader, machine, machineState, pngHeader, profile, simulator, simulatorState } from "./api.test-fakes";

/**
 * mobile.v1's answers as the Mac writes them, for RealmKit to decode (PROTOCOL.md §9): `home.get` for
 * every profile and for one, with a pinned row, a space's pages, `session.open` over a session that
 * holds every row kind (its first message with files sent with it, a teammate's word and a message to another) and two messages waiting in its
 * queue, the turn's changes and a page of its diff, each preview `session.file` makes, a made file's
 * bytes, a space's
 * picture, three agents' session options and a change to them, every agent a new session can have;
 * the queue, the lead's sub-agents (one working, two ended), a space's teammates (one working, one idle, one archived) with one's chat, an edit to one, one made, one
 * archived, a new Lead and a new order, the plans and the month's spend, an empty
 * Review (it went with the first Teams), the scheduled tasks and one run now, the screens the theme column's space has open and a frame of one, a rename with a pin and an
 * archive, a move queued behind a turn and a session opened mid-move, the desktop's search in every profile and in
 * one; and every event but `session.rows` and `session.status` —
 * every one made by the real projector and the real `MobileApi`, over a fake of the desktop's RPC.
 * Generated, not hand-written, so this test also proves the committed file is what the code produces
 * today: `REALM_WRITE_FIXTURES=1 pnpm vitest run apps/server/src/remote/api-fixtures.test.ts` rewrites it.
 */

const file = new URL("../../../../packages/remote/test/fixtures/ts-api.json", import.meta.url);
const WRITE = process.env.REALM_WRITE_FIXTURES === "1";
/** Where the made files are said to live in the fixture, whatever scratch folder made them. */
const DECK = "/Users/me/Desktop/Deck";
/** Where the Realm home that took the files sent from a phone is said to be. */
const HOME = "/Users/me/Realm";
/** The upload the Mac named, whatever id this run made. */
const UPLOAD = "6b1f0c9e2d4a4f8e9a3c5d7e1f2a4b6c";

const S = "01JSESSION00000000000000000";
const CODEX = "01JCODEX000000000000000000";
const QUIET = "01JQUIET000000000000000000";
/** The Realm space's older sessions, more than Home lists, five hours apart. */
const OLDER = Array.from({ length: 6 }, (_, i) => `01JREALM00000000000000000${i + 1}`);
/** The theme column's sub-agents: one still working, one that finished, one stopped with its lead. */
const WORKER = "01JWORKER00000000000000000";
const MIGRATOR = "01JMIGRATOR000000000000000";
const PROFILER = "01JPROFILER000000000000000";
/** Scheduled tasks: a brief whose run finished unread, a weekly review never run, and a paused one whose run failed. */
const BRIEF = "01JSCHEDULE000000000000001";
const WEEKLY = "01JSCHEDULE000000000000002";
const MADE_TASK = "01JSCHEDULE000000000000005";
const CHECK_IN = "01JSCHEDULE000000000000006";
const CI = "01JSCHEDULE000000000000003";
const BRIEF_RUN = "01JRUN00000000000000000001";
const CI_RUN = "01JRUN00000000000000000002";
const NOW_RUN = "01JRUN00000000000000000003";
const BRIEF_SESSION = "01JBRIEF000000000000000000";
/** The Realm space's screens: two simulators, a Mac at an address, a guest that is off, and this Mac's
 *  TextEdit, which a phone is not shown. */
/** The theme column forked from a phone. */
const FORK = "01JFORK0000000000000000000";
const SIDE_CHAT = "01JSIDECHAT000000000000000";
const SIM = "01JSIMULATOR00000000000001";
/** The Realm space's browser and terminal panes. */
const DOCS = "01JBROWSER0000000000000001";
const ADMIN = "01JBROWSER0000000000000002";
const SHELL = "01JTERMINAL000000000000001";
const BUILD = "01JTERMINAL000000000000002";
const PHONE = "01JSIMULATOR00000000000002";
const TEXTEDIT = "01JMACHINE0000000000000001";
const GUEST = "01JMACHINE0000000000000002";
const STUDIO = "01JMACHINE0000000000000003";
/** The Realm space's checkouts: its own folder, and a worktree a session was moved to. */
const CHECKOUT = "01JCHECKOUT000000000000001";
const WORKTREE = "01JWORKTREE000000000000001";
/** Home while sessions work: one well into its turn, one just started. */
const BUSY = "01JBUSY0000000000000000000";
const STARTED = "01JSTARTED0000000000000000";
/** The Realm space's teammates and their chats. */
const CTO = "01JTEAMMATE000000000000001";
const DESIGNER = "01JTEAMMATE000000000000002";
const CTO_CHAT = "01JCTOCHAT0000000000000000";
const DESIGNER_CHAT = "01JDESIGNERCHAT00000000000";
const RESEARCHER = "01JTEAMMATE000000000000003";
const RESEARCHER_CHAT = "01JRESEARCHERCHAT000000000";
const TUTOR = "01JTEAMMATE000000000000004";
/** A move queued behind one session's turn, and another session's under way. */
const AFTER_TURN: PendingMove = { moveId: "01JMOVE0000000000000000004", to: { kind: "environment", environmentId: WORKTREE }, step: null };
const UNDER_WAY: PendingMove = { moveId: "01JMOVE0000000000000000005", to: { kind: "worktree" }, step: "place" };
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** Far enough ahead that no window has reset whenever this runs, and far enough back that one has. */
const LATER = 4_102_444_800_000;
const LONG_AGO = 1_600_000_000_000;
const space = (id: string, name: string, icon: string, profileId = "p1"): Space =>
  ({ id, profileId, name, icon, color: "#7c6cff", sortOrder: 0, folderPath: "/tmp", groups: null, layout: null, activeItemId: null, createdAt: 0, updatedAt: 0 });
const session = (id: string, spaceId: string, extra: Partial<Session> = {}): Session =>
  ({ id, spaceId, projectId: null, agentKind: "claude", model: "claude-opus-5-5", effort: null, fastMode: false, permissionMode: "default", environmentId: "01ARZ3NDEKTSV4RRFFQ69G5FAV", cwd: "/tmp", status: "idle",
    providerSessionId: null, title: "Session", lastEventSeq: 40, seenSeq: 0, terminalItemId: null, dispatchedBy: null, teammateId: null, teammateHome: false, activityAt: 0, host: "local", createdAt: 0, updatedAt: 1_790_000_000_000, ...extra });
const item = (refId: string, spaceId: string, title: string, extra: Partial<Item> = {}): Item =>
  ({ id: `i-${refId}`, spaceId, kind: "session", title, sortOrder: 0, pinned: false, archived: false, refId, createdAt: 0, updatedAt: 0, ...extra });
const usageRow = (id: string, title: string, spaceName: string, costUsd: number): UsageSessionRow => ({
  id, title, spaceId: "sp1", spaceName, agentKind: "claude", model: "claude-opus-5-5", createdAt: 0, updatedAt: 0,
  totals: { costUsd, reportedUsd: costUsd, estimatedUsd: 0, inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, turns: 1, sessions: 1, unmeasuredSessions: 0, runtimeMs: 0 },
});
const limits = (agentKind: string, extra: Partial<PlanLimits> = {}): PlanLimits =>
  ({ agentKind, subscriptionType: null, organization: null, windows: [], alert: "none", alertWindow: null, unavailable: null, detail: null, ts: 0, ...extra });
const schedule = (id: string, spaceId: string, title: string, cron: string, extra: Partial<Schedule> = {}): Schedule => ({
  id, spaceId, title, goal: `${title}, as the task says.`, cron, enabled: true, constraints: null, nextRunAt: null, lastRunAt: null, lastRunId: null,
  lastSkippedAt: null, newSessionPerRun: true, archiveSucceeded: false, roleId: null, permissionMode: "bypassPermissions", createdBySession: null, createdAt: 1_789_000_000_000, updatedAt: 1_789_000_000_000, ...extra,
});
const run = (id: string, scheduleId: string, state: Run["state"], sessionId: string | null): Run => ({
  id, spaceId: "sp1", title: "Run", goal: "Run", agentKind: "claude", environmentId: null, constraints: null, dedupeKey: null, state, attempt: 1, maxAttempts: 1,
  sessionId, scheduleId, roleId: null, wokeOn: null, costUsd: null, deadlineAt: null, result: null, error: state === "failed" ? "gh is not signed in" : null,
  createdAt: 1_789_990_000_000, startedAt: 1_789_990_000_000, settledAt: state === "queued" ? null : 1_789_990_600_000, updatedAt: 1_789_990_600_000,
});

/** The question card the fixture's request carries: an MCP form with every field a phone answers. */
const card: AskCard = {
  asker: { kind: "server", name: "Linear" }, mode: "form", message: "To file the issue",
  questions: [
    { id: "team", prompt: "Which team?", kind: "choice", options: [{ value: "eng", label: "Engineering", description: "Builds it" }, { value: "ops", label: "Operations" }], allowOther: true },
    { id: "labels", prompt: "Which labels?", header: "Labels", kind: "multi", options: [{ value: "bug", label: "Bug" }, { value: "p1", label: "Urgent" }], allowOther: true },
    { id: "token", prompt: "Paste the deploy token", kind: "text", secret: true, required: true },
    { id: "ship", prompt: "Ship it now?", kind: "confirm" },
  ],
};

const task = (id: string, title: string, teammateId: string, state: TeammateTaskSession["state"], updatedAt: number): TeammateTaskSession =>
  ({ id, title, teammateId, parentId: null, state, updatedAt, unread: false });
const teammate = (id: string, handle: string, name: string, brief: string, extra: Partial<Teammate>): Teammate => ({
  id, spaceId: "sp1", handle, name, brief, icon: { shape: "circle", color: "blue" }, agentKind: "claude", model: null, effort: null, permissionMode: "default",
  folder: "/tmp", lead: false, group: null, sortOrder: 0, archived: false, homeSessionId: null, compactWindow: null, schedule: null, createdAt: 0, updatedAt: 0,
  state: "idle", stateSince: null, unread: false, liveTask: null, taskSessions: [], ...extra,
});
const cto = teammate(CTO, "cto", "CTO", "Owns the architecture and reviews every migration.", {
  lead: true, homeSessionId: CTO_CHAT, icon: { shape: "hexagon", color: "violet" }, model: "claude-opus-5-5", effort: "high", permissionMode: "acceptEdits",
  state: "working", stateSince: 1_790_000_100_000, liveTask: "cto - Review the theme migration",
  taskSessions: [task("01JCTOTASK0000000000000001", "cto - Review the theme migration", CTO, "working", 1_790_000_200_000)],
});
const designer = teammate(DESIGNER, "designer", "Designer", "Keeps the app and the site on one design.", {
  icon: { shape: "cloud", color: "teal" }, agentKind: "codex", unread: true,
  taskSessions: [task("01JDESIGNTASK0000000000001", "designer - Icon set", DESIGNER, "idle", 1_789_990_000_000)],
});

/** Put away: off the Team list, folded at its end on a phone. */
const tutor = teammate(TUTOR, "tutor", "Tutor", "Explains the week's lecture.", { icon: { shape: "pill", color: "lime" }, archived: true, group: "School" });

async function generate(): Promise<Record<string, unknown>> {
  const dir = tempDir("realm-api-fixture-");
  writeFileSync(join(dir, "notes.md"), "# Deck notes\n\nThree slides.\n");
  writeFileSync(join(dir, "slide.png"), "png");
  writeFileSync(join(dir, "walkthrough.mp4"), "mp4");
  const made = ["slide.png", "notes.md", "walkthrough.mp4"].map((name) => ({ path: join(dir, name), size: 1024 }));
  // The time `fileData` says, fixed: the fixture is compared with what this run writes.
  for (const name of ["slide.png", "notes.md", "walkthrough.mp4"]) utimesSync(join(dir, name), 1_790_000_000, 1_790_000_000);
  mkdirSync(join(dir, "drafts"));
  writeFileSync(join(dir, ".env"), "TOKEN=hidden");
  // What a phone sent with the first message, where the Mac wrote it.
  const home = tempDir("realm-api-fixture-home-");
  const memoryEntry = { size: 80, match: null, index: false, notLoaded: 0, folder: null, type: "project" };
  const memoryEntries = {
    repo: { ...memoryEntry, id: "realm-repo-profile-p1:ships-fridays.md", sourceId: "realm-repo-profile-p1", path: join(home, "repo/ships-fridays.md"), rel: "ships-fridays.md", title: "Ships Fridays", description: "When releases go out", updatedAt: 1_790_000_300_000 },
    space: { ...memoryEntry, id: "realm-repo-profile-p1:spaces/realm/uses-pnpm.md", sourceId: "realm-repo-profile-p1", path: join(home, "repo/spaces/realm/uses-pnpm.md"), rel: "spaces/realm/uses-pnpm.md", title: "Uses pnpm", description: "The package manager", folder: "Realm", updatedAt: 1_790_000_200_000 },
    claude: { ...memoryEntry, id: "claude-user:CLAUDE.md", sourceId: "claude-user", path: join(home, "CLAUDE.md"), rel: "CLAUDE.md", title: "House rules", description: null, type: null, updatedAt: 1_790_000_100_000 },
  };
  const attachments = tempAttachmentDir(home);
  mkdirSync(attachments, { recursive: true });
  const sent = [{ name: "3f9a1c2b4d5e-IMG_0042.jpg", mime: "image/jpeg" }, { name: "8c1d2e3f4a5b-brief.pdf", mime: "application/pdf" }]
    .map(({ name, mime }) => ({ path: join(attachments, name), mime }));
  writeFileSync(sent[0]!.path, "jpeg");
  writeFileSync(sent[1]!.path, "%PDF-1.7");
  // What waits in the theme column's queue: a message being edited, and one a phone sent a sketch with.
  const sketch = join(attachments, "5e6f7a8b9c0d-sketch.png");
  writeFileSync(sketch, "png");
  const queued: QueuedPrompt[] = [
    { id: "01JQUEUED00000000000000001", text: "Then rename the column to theme_mode", attachments: [], ts: 1_790_000_060_000, held: true },
    { id: "01JQUEUED00000000000000002", text: "Use this sketch for the toggle", attachments: [{ path: sketch, mime: "image/png" }], ts: 1_790_000_070_000, held: false },
  ];

  // The theme column pursues a goal three turns in; an older session's goal hit the same wall three times.
  const goal: Goal = { sessionId: S, objective: "Ship the theme column: migration, backfill and a down step, with the suite green.", status: "active",
    tokenBudget: null, tokensUsed: 412_000, turns: 3, note: null, startedAt: 1_789_999_000_000, updatedAt: 1_790_000_000_000 };
  const blocked: Goal = { sessionId: OLDER[3]!, objective: "Audit the sign-in sheet against the design.", status: "blocked", tokenBudget: 2_000_000,
    tokensUsed: 1_500_000, turns: 6, note: "The design file is not in the repository, and three turns could not find it.", startedAt: 1_789_900_000_000, updatedAt: 1_789_950_000_000 };
  const evs: SessionEvent[] = [
    sessionEvent("user_message", { text: "File the issue, then plan the column", attachments: sent,
      tabs: [{ itemId: `i-${DOCS}`, kind: "browser", title: "Realm docs", url: "http://localhost:4000/docs", bytes: 18_432, truncated: false }] }, 1_790_000_000_000),
    sessionEvent("thinking", { messageId: "k1", text: "Linear first." }),
    sessionEvent("assistant_text", { messageId: "m1", text: "Filing it in **Linear**." }),
    sessionEvent("tool_call", { toolUseId: "t1", name: "Bash", input: { command: "pnpm test --silent" }, parentToolUseId: null }),
    sessionEvent("tool_result", { toolUseId: "t1", content: "Tests  12 passed", isError: false }),
    // A picture the agent read by its path, and a screenshot a tool returned, saved under the Realm home.
    sessionEvent("tool_call", { toolUseId: "t-read", name: "Read", input: { file_path: `${DECK}/mockup.png` }, parentToolUseId: null }),
    sessionEvent("tool_result", { toolUseId: "t-read", content: "[image]", isError: false }),
    sessionEvent("tool_call", { toolUseId: "t-shot", name: "mcp__realm__realm-simulator__simulator_screenshot", input: {}, parentToolUseId: null }),
    sessionEvent("tool_result", { toolUseId: "t-shot", content: "[image]", isError: false, images: [{ path: `${HOME}/tool-images/${S}/t-shot-0.png`, mime: "image/png" }] }),
    // The session's goal sent its next turn itself, and the agent wrote its to-do list.
    sessionEvent("user_message", { text: goalContinuationPrompt(goal, "mcp__realm__realm-goal__update_goal"), attachments: [], goal: "continuation" }),
    sessionEvent("tool_call", { toolUseId: "t-todo", name: "TodoWrite", parentToolUseId: null, input: { todos: [
      { content: "Add the theme column", status: "completed", activeForm: "Adding the theme column" },
      { content: "Backfill existing rows", status: "in_progress", activeForm: "Backfilling existing rows" },
      { content: "Write the down step", status: "pending", activeForm: "Writing the down step" },
    ] } }),
    sessionEvent("tool_result", { toolUseId: "t-todo", content: "Todos have been modified successfully.", isError: false }),
    // The Lead's word in the session, and the agent asking the designer, still waiting on its answer.
    sessionEvent("user_message", { text: "From @cto: Settle the toggle with the designer first", attachments: [], from: { sessionId: CTO_CHAT, title: "CTO", teammateId: CTO } }),
    sessionEvent("tool_call", { toolUseId: "t-team", name: "mcp__realm__realm-team__team_message", input: { to: "@designer", message: "Is the toggle's design settled?" }, parentToolUseId: null }),
    sessionEvent("permission_request", { requestId: "q-open", toolName: "mcp__linear__create_issue", input: {}, title: "Linear asks", suggestions: [], ask: card }),
    sessionEvent("permission_request", { requestId: "q-done", toolName: "mcp__linear__create_issue", input: {}, title: "Linear asks", suggestions: [], ask: card }),
    sessionEvent("permission_response", { requestId: "q-done", decision: "allow", answers: { team: "eng", labels: ["bug", "Regression"], token: "••••••", ship: "yes" } }),
    sessionEvent("plan", { planId: "p1", steps: [{ text: "Add the column", status: "completed" }, { text: "Backfill it", status: "in_progress" }] }),
    sessionEvent("permission_request", { requestId: "x1", toolName: "ExitPlanMode", input: { plan: "## Theme column\n\nAdd it, then backfill it." }, title: "Approve the plan?", suggestions: [] }),
    sessionEvent("compacted", { trigger: "auto", preTokens: 180_000, postTokens: 20_000 }),
    sessionEvent("turn_changes", { checkpointId: "01JCHECKPOINT0000000000000", settledAt: 5, root: "/repo", afterTree: "a".repeat(40), totalFiles: 2, files: [
      { path: "src/theme.ts", oldPath: null, status: "modified", additions: 2, deletions: 1 },
      { path: "src/new-name.ts", oldPath: "src/old-name.ts", status: "renamed", additions: 0, deletions: 0 },
    ] }),
    sessionEvent("files_made", { settledAt: 7, files: made, totalFiles: 3 }, 1_790_000_040_000),
    sessionEvent("error", { message: "Claude hit its usage limit", failure: "usage_limit", fix: { title: "Switch agent", hint: "Continue on Codex", command: null } }),
    sessionEvent("prompt_hint", { text: "Approve the plan and run the migration", throughSeq: 14 }),
  ];
  const log: StoredSessionEvent[] = [
    ...evs.map((event, i) => ({ seq: i + 1, sessionId: S, event })),
    // The tidy-up session moved to a worktree, a second move found that checkout busy, and a third
    // took it back to the checkout under a fresh conversation.
    ...[
      sessionEvent("user_message", { text: "Tidy the settings page", attachments: [], spoken: true }),
      sessionEvent("moved", {
        moveId: "01JMOVE0000000000000000001", from: { machine: null, environmentId: CHECKOUT, cwd: "/Users/me/realm", branch: "main" },
        to: { machine: null, environmentId: WORKTREE, cwd: "/Users/me/Realm/worktrees/realm/tidy-settings", branch: "tidy-settings" },
        conversation: "native", changedFiles: 4, leftBehind: ["the terminal"], preface: "Realm moved this session.",
        note: "Moved from realm (main) to tidy-settings. The conversation continued.",
      }),
      sessionEvent("move_failed", {
        moveId: "01JMOVE0000000000000000002", step: "place", reason: "another session started working in that checkout",
        from: { machine: null, environmentId: WORKTREE, cwd: "/Users/me/Realm/worktrees/realm/tidy-settings", branch: "tidy-settings" },
        note: "Couldn't move this session while setting up the checkout. It's still in tidy-settings. The changes it merged into ~/realm are still there, since another session is working there.",
      }),
      sessionEvent("moved", {
        moveId: "01JMOVE0000000000000000003", from: { machine: null, environmentId: WORKTREE, cwd: "/Users/me/Realm/worktrees/realm/tidy-settings", branch: "tidy-settings" },
        to: { machine: null, environmentId: CHECKOUT, cwd: "/Users/me/realm", branch: "main" },
        conversation: "notes", changedFiles: 0, leftBehind: [], preface: "Realm moved this session.",
        note: "Moved from tidy-settings to realm (main). The conversation continued from notes.",
      }),
    ].map((event, i) => ({ seq: i + 1, sessionId: OLDER[0]!, event })),
    // Another session part way through a move: each step it reached is stored.
    ...[
      sessionEvent("moving", { moveId: UNDER_WAY.moveId, step: "preflight" }),
      sessionEvent("moving", { moveId: UNDER_WAY.moveId, step: "place" }),
    ].map((event, i) => ({ seq: i + 1, sessionId: OLDER[2]!, event })),
    // Cursor named its own modes when the session started, which is what offers Plan and Ask on it.
    { seq: 1, sessionId: QUIET, event: sessionEvent("init", {
      providerSessionId: "cursor-1", model: "composer-2", tools: [], cwd: "/tmp",
      availableModes: [{ id: "agent", name: "Agent" }, { id: "plan", name: "Plan" }, { id: "ask", name: "Ask" }],
    }) },
  ];
  const patch: FileDiff = {
    path: "src/theme.ts", oldPath: null, staged: false, binary: false, truncated: false, truncatedReason: null, additions: 2, deletions: 1,
    hunks: [{ header: "export function theme()", oldStart: 3, oldLines: 3, newStart: 3, newLines: 4, lines: [
      { kind: "context", text: "  const mode = read();", oldLine: 3, newLine: 3 },
      { kind: "del", text: "  return mode;", oldLine: 4, newLine: null },
      { kind: "add", text: "  const column = mode ?? \"system\";", oldLine: null, newLine: 4 },
      { kind: "add", text: "  return column;", oldLine: null, newLine: 5 },
      { kind: "meta", text: "No newline at end of file", oldLine: null, newLine: null },
    ] }],
  };

  const sessions: Session[] = [
    session(S, "sp1", { status: "waiting_permission", title: "Theme column", effort: "high", permissionMode: "acceptEdits", createdAt: 1_789_990_000_000, activityAt: 1_790_000_000_000 }),
    session(CODEX, "sp2", { agentKind: "codex", model: null, status: "error", lastEventSeq: 9, seenSeq: 4, createdAt: 1_789_900_000_000, updatedAt: 1_790_000_100_000, activityAt: 1_790_000_100_000 }),
    session(QUIET, "sp3", { agentKind: "acp:cursor", model: "composer-2", createdAt: 1_789_800_000_000, updatedAt: 1_790_000_200_000, activityAt: 1_790_000_200_000 }),
    ...OLDER.map((id, i) => {
      const at = 1_790_000_000_000 - (i + 1) * 5 * HOUR;
      return session(id, "sp1", {
        lastEventSeq: 3, seenSeq: 3, createdAt: 1_789_000_000_000 + i, updatedAt: at, activityAt: at,
        // Set up again since its conversation last moved: its row was written last of all, and it keeps its place.
        ...(i === 1 ? { model: "claude-sonnet-5", effort: "max", permissionMode: "plan", updatedAt: 1_790_000_300_000 } : {}),
      });
    }),
    // The morning brief's last run, finished while nobody was looking: unread. A run's session is no row of Home's.
    session(BRIEF_SESSION, "sp1", { title: "Morning brief", lastEventSeq: 12, seenSeq: 0, createdAt: 1_789_990_000_000, updatedAt: 1_789_990_600_000, activityAt: 1_789_990_600_000 }),
  ];
  const lead = { sessionId: S, kind: "agent_run" } as const;
  const children: DelegatedChild[] = [
    { session: session(MIGRATOR, "sp1", { model: "claude-sonnet-5", title: "Write the migration", lastEventSeq: 12, seenSeq: 12, dispatchedBy: lead,
        createdAt: 1_789_999_000_000, updatedAt: 1_789_999_400_000, activityAt: 1_789_999_400_000 }),
      goal: "Write the migration that adds the theme column, with a down step.", startedAt: 1_789_999_000_000, settledAt: 1_789_999_400_000, outcome: "done",
      report: "Added `migrations/0042_theme.sql` with an up and a down step. The suite passes.", activity: null },
    { session: session(WORKER, "sp1", { agentKind: "codex", model: "gpt-6-luna", title: "Backfill the theme column", status: "running", lastEventSeq: 30, seenSeq: 0,
        dispatchedBy: lead, createdAt: 1_789_999_500_000, updatedAt: 1_789_999_900_000, activityAt: 1_789_999_900_000 }),
      goal: "Backfill the theme column for every existing row, 500 at a time.", startedAt: 1_789_999_500_000, settledAt: null, outcome: null, report: null, activity: null },
    { session: session(PROFILER, "sp1", { title: "Profile the theme switch", lastEventSeq: 8, seenSeq: 8, dispatchedBy: lead,
        createdAt: 1_789_998_000_000, updatedAt: 1_789_998_300_000, activityAt: 1_789_998_300_000 }),
      goal: "Profile how long the theme switch takes on a cold start.", startedAt: 1_789_998_000_000, settledAt: 1_789_998_300_000, outcome: "interrupted",
      report: null, activity: null, note: "Stopped when the session that started it was stopped." },
  ];
  const plans: PlanLimits[] = [
    limits("claude", { subscriptionType: "max", alert: "approaching", alertWindow: "seven_day", ts: 1_790_000_000_000, windows: [
      { id: "five_hour", label: "5-hour", utilization: 34, resetsAt: LATER },
      { id: "seven_day", label: "Weekly", utilization: 91, resetsAt: LATER + 3 * DAY },
      // Named by the provider, with no figure; and one whose reading is from before it reset.
      { id: "model:Fable", label: "Fable weekly", utilization: null, resetsAt: null },
      { id: "seven_day_opus", label: "Opus weekly", utilization: 64, resetsAt: LONG_AGO },
    ] }),
    limits("codex", { unavailable: "not-yet-known" }),
    limits("acp:gemini", { unavailable: "unsupported" }),
    limits("acp:cursor", { unavailable: "unsupported" }),
    // The scripted agent the suite drives, which no person runs.
    limits("fake", { unavailable: "not-yet-known" }),
  ];
  const month = {
    // The session's own title where its row has another, and one with no row at all.
    sessions: [usageRow(S, "Session", "Realm", 18.42), usageRow(CODEX, "Session", "Deck", 9.1), usageRow(OLDER[0]!, "Session", "Realm", 4.25),
      usageRow(MIGRATOR, "Write the migration", "Realm", 3.75), usageRow(QUIET, "Session", "School", 2.5), usageRow(OLDER[1]!, "Session", "Realm", 0.8),
      usageRow(OLDER[2]!, "Session", "Realm", 0)],
    budget: { budget: { monthlyUsd: 150, thresholds: [0.5, 0.8, 1], includeEstimated: true }, monthSpendUsd: 61.38, monthStart: 0, projectedUsd: 95.4 },
  };
  const tasks: Record<string, Schedule[]> = {
    sp1: [
      schedule(WEEKLY, "sp1", "Weekly review", "0 16 * * 5", { nextRunAt: 1_790_100_000_000 }),
      schedule(BRIEF, "sp1", "Morning brief", "0 8 * * 1-5", { nextRunAt: 1_790_050_000_000, lastRunAt: 1_789_990_000_000, lastRunId: BRIEF_RUN }),
    ],
    sp3: [schedule(CI, "sp3", "Watch CI", "30 9 * * *", { enabled: false, lastRunAt: 1_789_800_000_000, lastRunId: CI_RUN, createdAt: 1_789_100_000_000 })],
  };
  const runs: Record<string, Run> = {
    [BRIEF_RUN]: run(BRIEF_RUN, BRIEF, "succeeded", BRIEF_SESSION),
    [CI_RUN]: run(CI_RUN, CI, "failed", null),
    [NOW_RUN]: run(NOW_RUN, WEEKLY, "queued", null),
  };
  const items = [item(S, "sp1", "Theme column"), item(CODEX, "sp2", "The deck"), item(QUIET, "sp3", "Lecture notes"),
    // Pinned in the sidebar, so Home lists it in Pinned.
    ...["Tidy the settings page", "Plan the release", "Fix the flaky upload test", "Audit the sign-in sheet", "Ship 2.0.3", "Write the changelog"]
      .map((title, i) => item(OLDER[i]!, "sp1", title, { pinned: i === 4 })),
    // The Realm space's panes: a browser on the docs, loaded, and one given up for memory; a shell and a build that ended.
    item(DOCS, "sp1", "Realm docs", { kind: "browser", favicon: `data:image/png;base64,${Buffer.from("an icon").toString("base64")}` }),
    item(ADMIN, "sp1", "Admin", { kind: "browser" }),
    item(SHELL, "sp1", "realm", { kind: "terminal" }), item(BUILD, "sp1", "build", { kind: "terminal" })];
  const rpc = fakeRpc({
    profiles: [profile("p1", "Work", "briefcase-01"), profile("p2", "School", "emoji:🎓")],
    spaces: [space("sp1", "Realm", "code"), space("sp2", "Deck", "emoji:🌊"), space("sp3", "School", "asset:01JASSET", "p2")],
    sessions,
    items,
    goals: [goal, blocked],
    settings: {
      "ui.lastAgentKind": "codex", "sessions.midTurnMode": "steer", "sessions.defaultPermissionMode": "acceptEdits",
      "ui.lastModels": { claude: "claude-opus-5-5", codex: null },
      // What Claude Code said its models take: Haiku takes no level.
      "models.efforts": { "claude:claude-haiku-4-5": [], "claude:claude-opus-5-5": ["low", "medium", "high", "xhigh", "max"] },
      // The Mac wears One in light and Gruvbox in dark.
      "ui.themeName.light": "one", "ui.themeName.dark": "gruvbox",
    },
  }, {
    "themes.list": (() => ({ root: "/Users/me/Realm/themes", themes: [] })) as never,
    "sessions.events": ((p: { id: string; afterSeq?: number; limit?: number; types?: string[] }) =>
      log.filter((e) => e.sessionId === p.id && e.seq > (p.afterSeq ?? 0) && (!p.types || p.types.includes(e.event.type))).slice(0, p.limit ?? 2_000)) as never,
    // The desktop's search for "theme": the theme column by its title and its first answer, a pinned
    // session by what was said in it, and in School a lecture's notes.
    "search.query": ((p: { profileId: string }) => {
      const none = { items: [], sessions: [], skills: [], memory: [] };
      if (p.profileId === "p2") {
        return { ...none, sessions: [{ sessionId: QUIET, spaceId: "sp3", title: "Lecture notes", seq: 1,
          snippet: [{ text: "…the ", match: false }, { text: "theme", match: true }, { text: " of the lecture", match: false }] }] };
      }
      return {
        ...none,
        items: [{ itemId: `i-${S}`, spaceId: "sp1", itemKind: "session", title: "Theme column", snippet: [{ text: "Theme", match: true }, { text: " column", match: false }] }],
        sessions: [
          { sessionId: S, spaceId: "sp1", title: "Theme column", seq: 3, snippet: [{ text: "Filing the ", match: false }, { text: "theme", match: true }, { text: " issue", match: false }] },
          { sessionId: OLDER[4]!, spaceId: "sp1", title: "Ship 2.0.3", seq: 1, snippet: [{ text: "Ship it with the ", match: false }, { text: "theme", match: true }, { text: " fix", match: false }] },
        ],
      };
    }) as never,
    "checkpoints.turnDiff": (() => patch) as never,
    // The theme column's checkout, as the diff pane reads it: a file staged and edited again, a new one,
    // a picture, and a lockfile past the desktop's ceiling.
    "workspace.diff": (() => ({ root: dir, branch: "theme-column", totalFiles: 4, truncated: false, files: [
      { path: "src/theme.ts", oldPath: null, status: "modified", staged: true, unstaged: true, binary: false, additions: 2, deletions: 1 },
      { path: "src/column.ts", oldPath: null, status: "untracked", staged: false, unstaged: true, binary: false, additions: 0, deletions: 0 },
      { path: "assets/column.png", oldPath: null, status: "added", staged: true, unstaged: false, binary: true, additions: 0, deletions: 0 },
      { path: "pnpm-lock.yaml", oldPath: null, status: "modified", staged: false, unstaged: true, binary: false, additions: 6_120, deletions: 4_210 },
    ] })) as never,
    "workspace.gitInfo": (() => ({ branch: "theme-column", additions: 6_122, deletions: 4_211, dirty: 4, ahead: 1, behind: 0 })) as never,
    "workspace.fileDiff": ((p: { path: string; staged: boolean }) => (p.path === "pnpm-lock.yaml"
      ? { ...patch, path: p.path, staged: false, truncated: true, truncatedReason: "over 4000 lines", additions: 6_120, deletions: 4_210 }
      : { ...patch, staged: p.staged })) as never,
    "workspace.stage": (() => ({ ok: true })) as never,
    "workspace.unstage": (() => ({ ok: true })) as never,
    "workspace.ship": ((p: { commit: boolean; setUpstream: boolean }) => (p.commit
      ? { commit: { state: "committed", sha: "4f1c2a9e0b7d6c5a4f3e2d1c0b9a8f7e6d5c4b3a", subject: "Add the theme column", reason: null },
          push: { state: "no-upstream", remote: "origin", branch: "theme-column", reason: "theme-column has never been pushed; origin does not know about it yet" },
          pr: { state: "skipped", url: null, reason: "the branch is not on the remote yet" } }
      : { commit: { state: "skipped", sha: null, subject: null, reason: null }, push: { state: "pushed", remote: "origin", branch: "theme-column", reason: null },
          pr: { state: "created", url: "https://github.com/acme/realm/pull/42", reason: null } })) as never,
    "workspace.pullRequest": (() => ({ url: "https://github.com/acme/realm/pull/42" })) as never,
    "codeReview.status": (() => ({ state: "ready", login: "me", reason: null })) as never,
    "codeReview.detail": (() => ({
      ref: { owner: "acme", repo: "realm", number: 42 }, title: "Add the theme column", url: "https://github.com/acme/realm/pull/42", state: "open", draft: false,
      author: "me", createdAt: 1_789_990_000_000, updatedAt: 1_789_999_000_000, body: "Adds a column for the theme.\n\n- reads the mode once", base: "main", head: "theme-column", headOwner: null,
      headSha: "4f1c2a9e0b7d6c5a4f3e2d1c0b9a8f7e6d5c4b3a", additions: 2, deletions: 1, changedFiles: 2, mergeable: "mergeable", mergeState: "unstable", decision: "review_required",
      reviewers: [{ name: "abdul", team: false, state: "commented" }, { name: "acme/design", team: true, state: "pending" }],
      comments: { total: 3, recent: [{ author: "abdul", body: "Does the column survive a restart?", createdAt: 1_789_995_000_000, url: null }, { author: "me", body: "It does, it is read from settings.", createdAt: 1_789_996_000_000, url: null }] },
      checks: [{ name: "server", state: "success", url: null }, { name: "ios", state: "failure", url: "https://github.com/acme/realm/actions/runs/1" }, { name: "site", state: "pending", url: null }],
    })) as never,
    "codeReview.files": (() => ({ headSha: "4f1c2a9e0b7d6c5a4f3e2d1c0b9a8f7e6d5c4b3a", total: 2, truncated: false, files: [
      { path: "src/theme.ts", oldPath: null, status: "modified", additions: 2, deletions: 1, patch: "text" },
      { path: "assets/column.png", oldPath: null, status: "added", additions: 0, deletions: 0, patch: "none" },
    ] })) as never,
    "iconAssets.list": (() => [{ id: "01JASSET", profileId: "p2", kind: "upload", mime: "image/png", dataText: `data:image/png;base64,${Buffer.from("a picture").toString("base64")}`, prompt: null, createdAt: 0 }]) as never,
    "agents.probe": (() => [
      { kind: "claude", available: true, version: "2.1.300", loggedIn: null, reason: null, models: null },
      { kind: "codex", available: true, version: "0.200.0", loggedIn: true, reason: null, models: [
        { id: "gpt-6-astra", label: "GPT-6 Astra", isDefault: true, efforts: ["low", "medium", "high", "xhigh"], defaultEffort: "medium" },
        { id: "gpt-6-luna", label: "GPT-6 Luna", efforts: ["low", "medium"], defaultEffort: "low" },
      ] },
      { kind: "acp:cursor", available: true, version: "2026.10.01", loggedIn: null, reason: null, models: [{ id: "composer-2", label: "Composer 2" }, { id: "gpt-6-astra", label: "GPT-6 Astra" }] },
      { kind: "acp:copilot", available: true, version: "1.0.0", loggedIn: false, reason: null, models: null },
      // An ACP agent whose reasoning is its own setting, named in its own words.
      { kind: "acp:opencode", available: true, version: "1.4.0", loggedIn: null, reason: null, models: null,
        efforts: [{ id: "low", label: "low" }, { id: "high", label: "Think hard" }], defaultEffort: "low" },
      { kind: "acp:gemini", available: false, version: null, loggedIn: null, reason: "not on PATH", models: null },
    ]) as never,
    // What the Mac would make of each change: the session's row with it applied.
    "sessions.setOptions": ((p: { id: string; model?: string; effort?: string | null; permissionMode?: string }) => {
      const { id, ...changes } = p;
      return { ...sessions.find((x) => x.id === id)!, ...changes };
    }) as never,
    // A space's own list, archived rows and all; and a change to one, which the lists then carry.
    "items.list": ((p: { spaceId: string }) => items.filter((it) => it.spaceId === p.spaceId)) as never,
    "items.update": ((p: { id: string; title?: string; pinned?: boolean; archived?: boolean }) => {
      const at = items.findIndex((it) => it.id === p.id);
      const { id: _id, ...changes } = p;
      items[at] = { ...items[at]!, ...changes };
      return items[at];
    }) as never,
    "delegation.children": ((p: { sessionId: string }) => ({ children: p.sessionId === S ? children : [], dismissed: [] })) as never,
    "delegation.running": ((p: { sessionId: string }) => ({ running: p.sessionId === S ? [{ sessionId: WORKER, startedAt: 1_789_999_500_000, detached: true, owned: true }] : [] })) as never,
    "limits.get": (() => ({ limits: plans })) as never,
    "usage.summary": (() => month) as never,
    // The Realm space's own folder, which the move's options start from; any other is a worktree of the
    // deck's folder, on a branch git has been asked about.
    "environments.get": ((p: { id: string }) => (p.id === CHECKOUT
      ? { id: CHECKOUT, spaceId: "sp1", path: "/Users/me/realm", branch: "main", kind: "primary", portBlockStart: null, createdAt: 0, updatedAt: 0 }
      : { id: p.id, spaceId: "sp1", path: dir, branch: "theme-column", kind: "worktree", portBlockStart: null, createdAt: 0, updatedAt: 0 })) as never,
    "schedules.list": ((p: { spaceId: string }) => tasks[p.spaceId] ?? []) as never,
    "schedules.runNow": ((p: { id: string }) => ({ ...tasks.sp1!.find((t) => t.id === p.id)!, lastRunAt: 1_790_000_400_000, lastRunId: NOW_RUN })) as never,
    "schedules.create": ((p: Partial<Schedule> & { spaceId: string; title: string; cron: string }) => schedule(MADE_TASK, p.spaceId, p.title, p.cron, { ...p, nextRunAt: 1_790_200_000_000 })) as never,
    "schedules.update": ((p: Partial<Schedule> & { id: string }) => ({ ...tasks.sp1!.find((t) => t.id === p.id)!, ...p })) as never,
    "schedules.delete": (() => ({ deleted: true })) as never,
    "runs.get": ((p: { id: string }) => (runs[p.id] ? { run: runs[p.id], attempts: [] } : null)) as never,
    "simulators.list": ((p: { spaceId: string }) => (p.spaceId !== "sp1" ? { simulators: [], states: [] } : {
      simulators: [simulator(SIM, "sp1", "iPhone 17 Pro"), simulator(PHONE, "sp1", "Carlton's iPhone", { physical: true })],
      states: [simulatorState(SIM, "running"), simulatorState(PHONE, "off")],
    })) as never,
    "machines.list": ((p: { spaceId: string }) => (p.spaceId !== "sp1" ? { machines: [], states: [] } : {
      machines: [machine(TEXTEDIT, "sp1", "TextEdit", "mac"), machine(STUDIO, "sp1", "Studio", "vnc"), machine(GUEST, "sp1", "Ubuntu", "qemu")],
      states: [machineState(TEXTEDIT, "running"), machineState(STUDIO, "running"), machineState(GUEST, "off")],
    })) as never,
    "sessions.queued": ((p: { id: string }) => ({
      queued: p.id === S ? queued : [], move: p.id === OLDER[1] ? AFTER_TURN : p.id === OLDER[2] ? UNDER_WAY : null,
    })) as never,
    "sessions.moveOptions": (() => ({
      from: { machine: null, environmentId: CHECKOUT, cwd: "/Users/me/realm", branch: "main", kind: "primary" }, machineName: "MacBook Pro",
      busy: true, blocked: null, pending: false, conversation: "native", changedFiles: 3, leftBehind: ["the terminal", ".env"], stops: [],
      environments: [{ environmentId: WORKTREE, path: "/Users/me/Realm/worktrees/realm/tidy-settings", branch: "tidy-settings", kind: "worktree" }],
      worktree: { available: true, reason: null },
    })) as never,
    "sessions.move": ((p: { id: string }) => sessions.find((x) => x.id === p.id)) as never,
    "sessions.cancelMove": (() => ({ cancelled: true })) as never,
    // The Realm space's Team: its Lead, and a designer whose chat is made the first time it is asked for.
    // The CTO is working in a task session it started; the designer is idle, its last task done.
    "teammates.list": ((p: { spaceId: string; archived: boolean }) => (p.spaceId !== "sp1" ? [] : p.archived ? [tutor] : [cto, designer])) as never,
    "teammates.update": ((p: Partial<Omit<Teammate, "schedule">> & { id: string; schedule?: { cron: string; prompt: string; enabled: boolean } | null }) => {
      const { schedule: clock, ...edit } = p;
      return { ...designer, ...edit, schedule: clock ? { id: CHECK_IN, ...clock, nextRunAt: 1_790_060_000_000, lastRunAt: null, lastSkippedAt: null } : null };
    }) as never,
    // A researcher made from a phone, its handle made from its name and its chat made with it.
    "teammates.create": ((p: Partial<Teammate>) => teammate(RESEARCHER, "researcher", p.name!, p.brief!, { ...p, homeSessionId: RESEARCHER_CHAT })) as never,
    "teammates.archive": ((p: { id: string; archived: boolean }) => ({ ...designer, archived: p.archived })) as never,
    "teammates.setLead": ((p: { id: string | null }) => [{ ...designer, lead: p.id === DESIGNER }, { ...cto, lead: p.id === CTO }]) as never,
    "teammates.reorder": ((p: { order: { id: string; group: string | null }[] }) => p.order.map((o) => ({ ...(o.id === CTO ? cto : designer), group: o.group }))) as never,
    "teammates.home": ((p: { id: string }) => ({ sessionId: p.id === CTO ? CTO_CHAT : DESIGNER_CHAT })) as never,
    "simulators.capture": (() => ({ data: pngHeader(1206, 2622).toString("base64"), mimeType: "image/png", width: 1206, height: 2622 })) as never,
    "browsers.views": (() => ({ browserIds: [DOCS] })) as never,
    "browsers.get": ((p: { browserId: string }) => ({ id: p.browserId, spaceId: "sp1", url: p.browserId === DOCS ? "http://localhost:4000/docs" : "https://admin.example.com/", title: "", favicon: "", createdAt: 0, updatedAt: 0 })) as never,
    // The page as main makes it, its password fields covered: here its JPEG header alone, at the side asked for.
    "browsers.capture": ((p: { maxSide: number }) => ({ data: jpegHeader(p.maxSide, Math.round(p.maxSide * 0.625)).toString("base64"), width: p.maxSide, height: Math.round(p.maxSide * 0.625) })) as never,
    "terminals.list": ((p: { spaceId: string }) => (p.spaceId !== "sp1" ? [] : [
      { terminalId: SHELL, spaceId: "sp1", cwd: "/Users/me/realm", command: null, running: true, exitCode: null, signal: null, startedAt: 0, exitedAt: null },
      { terminalId: BUILD, spaceId: "sp1", cwd: "/Users/me/realm", command: "pnpm build", running: false, exitCode: 0, signal: 0, startedAt: 0, exitedAt: 1 },
    ])) as never,
    // A shell's first read: the screen the last shell left, then this one's prompt and a coloured `ls`.
    "terminals.read": (() => ({ runId: "01JRUN0000000000000000000A", seq: 4, truncated: false, running: true,
      history: { data: "\u001b[2mLast login: Tue Nov  4 08:00\u001b[0m", cols: 80, rows: 24 },
      live: "\u001b[1;34mme@mac\u001b[0m realm % ls\r\n\u001b[1;36mapps\u001b[0m  \u001b[1;36mpackages\u001b[0m  README.md\r\n\u001b[31merror\u001b[0m \u001b[38;5;214mwarn\u001b[0m \u001b[38;2;0;200;120mok\u001b[0m\r\n" })) as never,
    // The composer's lists: the space's skills, the person's own commands, and the checkout's files.
    "skills.list": (() => ({ root: "/Users/me/Realm/skills", skills: [
      { id: "code-review", name: "Code review", description: "Review the diff for bugs before it ships", path: "/Users/me/Realm/skills/code-review/SKILL.md", enabled: true, valid: true },
      { id: "mac", name: "mac", description: "Calendar, Reminders, Contacts and more on this Mac", path: "/Users/me/Realm/skills/mac/SKILL.md", enabled: false, valid: true },
    ] })) as never,
    "commands.list": (() => ({ root: "/Users/me/Realm/commands", commands: [
      { name: "changelog", description: "Write the changelog for a release", argumentHint: "<version>", path: "/Users/me/Realm/commands/changelog.md", valid: true, reason: null, shadowedBy: null },
      { name: "tidy", description: "Tidy the imports in the files this turn changed", argumentHint: null, path: "/Users/me/realm/commands/tidy.md", valid: true, reason: null, shadowedBy: null },
    ] })) as never,
    "commands.expand": ((p: { args: string }) => ({ command: {}, text: `Write the changelog for ${p.args}.`, missing: [] })) as never,
    "goals.set": ((p: { status: Goal["status"]; note: string | null }) => ({ goal: { ...goal, status: p.status, note: p.note, updatedAt: 1_790_000_400_000 } })) as never,
    "goals.resume": (() => ({ goal: { ...blocked, status: "active", note: null, updatedAt: 1_790_000_400_000 } })) as never,
    // The session actions: a fork of the session as it is now, a side chat of it, a move to another space,
    // a switch of agent and of account, and the theme column's one saved turn.
    "sessions.forkNow": (() => {
      sessions.push(session(FORK, "sp1", { title: "Fork: Theme column", lastEventSeq: 0, createdAt: 1_790_000_600_000, activityAt: 1_790_000_600_000, dispatchedBy: { kind: "fork", sessionId: S } }));
      items.push(item(FORK, "sp1", "Fork: Theme column"));
      return { session: sessions.at(-1), itemId: `i-${FORK}`, environment: {} };
    }) as never,
    "sessions.sideChat": (() => {
      sessions.push(session(SIDE_CHAT, "sp1", { title: "Side chat: Theme column", permissionMode: "plan", lastEventSeq: 0, createdAt: 1_790_000_700_000, activityAt: 1_790_000_700_000, dispatchedBy: { kind: "side_chat", sessionId: S } }));
      items.push(item(SIDE_CHAT, "sp1", "Side chat: Theme column"));
      return { session: sessions.at(-1), itemId: `i-${SIDE_CHAT}` };
    }) as never,
    "sessions.moveToSpace": ((p: { id: string; spaceId: string }) => {
      const at = sessions.findIndex((x) => x.id === p.id);
      sessions[at] = { ...sessions[at]!, spaceId: p.spaceId };
      items[items.findIndex((it) => it.refId === p.id)]!.spaceId = p.spaceId;
      return sessions[at];
    }) as never,
    "sessions.switchAgent": ((p: { sessionId: string; agentKind: Session["agentKind"]; model: string | null }) => {
      const at = sessions.findIndex((x) => x.id === p.sessionId);
      sessions[at] = { ...sessions[at]!, agentKind: p.agentKind, model: p.model };
      return sessions[at];
    }) as never,
    "accounts.list": (() => ({ accounts: [
      { id: "default-claude", kind: "claude", label: "Default", configDir: null, signedIn: true, email: "me@example.com", plan: "max", createdAt: 0 },
      { id: "01JACCOUNT0000000000000000", kind: "claude", label: "Work", configDir: "/Users/me/Realm/accounts/work", signedIn: null, email: null, plan: null, createdAt: 0 },
      { id: "default-codex", kind: "codex", label: "Default", configDir: null, signedIn: true, email: "me@example.com", plan: "pro", createdAt: 0 },
    ] })) as never,
    "sessions.setAccount": ((p: { id: string; accountId: string | null }) => ({ ...sessions.find((x) => x.id === p.id)!, accountId: p.accountId })) as never,
    "sessions.saved": (() => ({ seqs: [2] })) as never,
    "sessions.setSaved": ((p: { seq: number; saved: boolean }) => ({ seqs: p.saved ? [2, p.seq] : [2] })) as never,
    // A view the agent wrote, kept with a state: the page as the Mac hands it, fixed, as its nonce is not.
    "agentViews.page": (() => ({ html: "<!doctype html><html data-mode=\"dark\"><head></head><body><p>Trip budget</p></body></html>", csp: "default-src 'none'; script-src 'nonce-fixture'", kept: true })) as never,
    "agentViews.save": (() => ({ ok: true })) as never,
    "agentViews.keep": (() => ({ ref: "01JAGENTVIEW00000000000000" })) as never,
    "agentViews.clear": (() => ({ ok: true })) as never,
    "documents.spaceRoot": (() => ({ root: dir })) as never,
    "documents.listInSpace": (() => ({ entries: [
      { path: "drafts", name: "drafts", isDir: true, size: 0 },
      { path: "notes.md", name: "notes.md", isDir: false, size: 27 },
      { path: "slide.png", name: "slide.png", isDir: false, size: 3 },
    ] })) as never,
    "project.files": (() => ({ hits: [{ path: "notes.md", score: 9, segments: [] }, { path: ".env", score: 1, segments: [] }], truncated: false, source: "git" })) as never,
    "library.artifacts": (() => ({ total: 2, entries: [
      { id: `${S}:7:${made[1]!.path}`, sessionId: S, spaceId: "sp1", kind: "output", path: made[1]!.path, name: "notes.md", ext: "md", ts: 1_790_000_200_000, sessionTitle: "Theme column", agentKind: "claude" },
      { id: `added:${sent[1]!.path}`, sessionId: null, spaceId: null, kind: "added", path: sent[1]!.path, name: "report.pdf", ext: "pdf", ts: 1_790_000_100_000, sessionTitle: null, agentKind: null },
    ] })) as never,
    "memory.library.sources": (() => ({ sources: [
      { id: "realm-repo-profile-p1", group: "realm", label: "Memory repo", path: join(home, "repo"), spaceId: null, external: false, creatable: true, count: 2, pointed: true, by: "Sessions start with its MEMORY.md." },
      { id: "claude-user", group: "claude", label: "User memory", path: join(home, "CLAUDE.md"), spaceId: null, external: true, creatable: false, count: 1, pointed: true, by: "Claude Code loads it in every session." },
    ] })) as never,
    "memory.library.list": (() => ({ entries: [memoryEntries.repo, memoryEntries.space, memoryEntries.claude] })) as never,
    "memory.library.read": (() => ({
      ...memoryEntries.repo, displayPath: "~/Realm/memory/repos/profile-p1/ships-fridays.md",
      text: "---\nname: Ships Fridays\ndescription: When releases go out\nmetadata:\n  type: project\n---\n\nReleases go out on Friday. See [[uses-pnpm]].\n",
      body: "Releases go out on Friday. See [[uses-pnpm]].\n", frontmatter: [{ key: "name", value: "Ships Fridays" }, { key: "metadata.type", value: "project" }],
      links: [{ target: "uses-pnpm", id: "realm-repo-profile-p1:spaces/realm/uses-pnpm.md" }], readBy: [{ who: "Every agent", where: "in Realm", how: "through Realm's memory tools" }],
      external: false, writable: true, deletable: true, note: null,
    })) as never,
    "memory.library.write": (() => memoryEntries.repo) as never,
    "memory.library.create": (() => memoryEntries.repo) as never,
    "memory.library.delete": (() => ({ trashed: false })) as never,
    "settings.set": (() => ({ ok: true })) as never,
    "library.saved": (() => ({ total: 1, entries: [{
      sessionId: S, seq: 2, savedAt: 1_790_000_300_000, ts: 1_790_000_000_000, text: "Add a theme column to the settings table", attachments: [], goal: null,
      reply: "Added the column and a migration for it.", sessionTitle: "Theme column", spaceId: "sp1",
    }] })) as never,
    // The space's panes as the @ list offers them, and the docs page read as a card.
    "tabs.list": (() => ({ tabs: [
      { itemId: `i-${DOCS}`, kind: "browser", title: "Realm docs", favicon: "", url: "http://localhost:4000/docs" },
      { itemId: `i-${ADMIN}`, kind: "browser", title: "Admin", favicon: "", url: "https://admin.example.com/" },
      { itemId: `i-${SHELL}`, kind: "terminal", title: "realm", favicon: "", cwd: "/Users/me/code/realm", program: "claude" },
    ] })) as never,
    "tabs.preview": ((p: { tab: { itemId: string; kind: "browser"; title: string } }) => ({ ...p.tab, url: "http://localhost:4000/docs", bytes: 18_432, truncated: false })) as never,
    "mentions.files": (() => ({ hits: [{ path: "src/theme.ts", score: 12, marks: [] }, { path: "apps/ios/Realm/Theme/Palette.swift", score: 7, marks: [] }], truncated: false, source: "git" })) as never,
  });
  const api = new MobileApi({
    macName: () => "MacBook Pro", reportsDir: "/nonexistent", realmHome: home, userHome: "/Users/me", dev: false, downscale: async () => Buffer.from("jpeg"),
    freeBytes: async () => 64 * 1024 ** 3,
  });
  const call = (method: string, params: unknown) => api.handle(channel(rpc), method, params);
  // A video sent ahead of its message: begun, its first chunk of two in, and how far it has come.
  const video = Buffer.from("\0\0\0\x10ftypmp42\0\0\0\0moov", "latin1");
  const begun = await call("session.uploadBegin", { size: video.length, sha256: createHash("sha256").update(video).digest("hex"), mime: "video/mp4" }) as { uploadId: string };
  const chunked = await call("session.uploadChunk", { uploadId: begun.uploadId, offset: 0, data: video.subarray(0, 16).toString("base64") });
  // A frame is the JPEG `sips` makes at the side asked for — here its header alone, which keeps the file
  // small — taken at a clock held still, so the file is the same each time it is made.
  const frames = new MobileApi({ macName: () => "MacBook Pro", reportsDir: "/nonexistent", realmHome: home, dev: false,
    downscale: async (_path, side) => jpegHeader(Math.round(side * 1206 / 2622), side) });
  const clock = vi.spyOn(Date, "now").mockReturnValue(1_790_000_500_000);
  const frame = await frames.handle(channel(rpc), "session.screen", { id: S, screenId: SIM, kind: "simulator", maxSide: 1000 }).finally(() => clock.mockRestore());

  // Home while two sessions work: one editing a file on a branch with its checklist under way, one
  // that has made no call yet this turn; and a computer that is running beside the Mac, and one that is
  // paused. `computers.list` reads the same.
  const busy = [
    session(BUSY, "sp1", { title: "Fixing the flaky queue test", status: "running", environmentId: WORKTREE, lastEventSeq: 9, activityAt: 1_790_000_400_000 }),
    session(STARTED, "sp1", { title: "Reviewing pull request 214", status: "running", environmentId: CHECKOUT, lastEventSeq: 3, activityAt: 1_790_000_300_000 }),
  ];
  const busyLog: StoredSessionEvent[] = [
    { seq: 2, sessionId: BUSY, event: sessionEvent("user_message", { text: "Fix the flaky queue test", attachments: [] }, 1_790_000_390_000) },
    { seq: 9, sessionId: BUSY, event: sessionEvent("tool_call", { toolUseId: "t-edit", name: "Edit", input: { file_path: "/Users/me/realm/apps/server/src/queue.test.ts", old_string: "a", new_string: "b" }, parentToolUseId: null }, 1_790_000_400_000) },
    { seq: 3, sessionId: STARTED, event: sessionEvent("user_message", { text: "Review pull request 214", attachments: [] }, 1_790_000_300_000) },
  ];
  const working = fakeRpc({ profiles: [profile("p1", "Work", "briefcase-01")], spaces: [space("sp1", "Realm", "code")], sessions: busy, items: busy.map((s) => item(s.id, "sp1", s.title)) }, {
    "hosts.list": (() => ({ hosts: [
      { id: "local", kind: "mac", driver: null, name: "This Mac", machine: "MacBook Pro · M4 Max", region: null, state: null, pauseKind: null, available: true, setup: null },
      { id: "h-gcp", kind: "gcp", driver: { name: "Google Cloud", logo: "googleCloud" }, name: "gcp-small", machine: null, region: "us-central1", state: "running", pauseKind: "stop", available: true, setup: "ready" },
      { id: "h-linux", kind: "existing", driver: { name: "A computer you have", logo: "linux" }, name: "build-box", machine: null, region: null, state: "paused", pauseKind: "stop", available: false, setup: "ready" },
    ] })) as never,
    "sessions.events": ((p: { id: string; beforeSeq?: number; limit: number; types?: string[] }) => busyLog
      .filter((e) => e.sessionId === p.id && (p.beforeSeq === undefined || e.seq < p.beforeSeq) && (!p.types || p.types.includes(e.event.type))).slice(-p.limit)) as never,
    "environments.get": ((p: { id: string }) => ({ id: p.id, spaceId: "sp1", path: "/Users/me/realm", branch: p.id === WORKTREE ? "billing-queue" : null, kind: "worktree", portBlockStart: null, createdAt: 0, updatedAt: 0 })) as never,
    "sessions.listAll": (() => busy.map((s) => ({ ...sessionListRow(s), ...(s.id === BUSY ? { progress: { seq: 8, done: 31, total: 48 } } : {}) }))) as never,
  });

  // What a phone answering the open question sends, as the Mac's own card keeps it.
  const answers = { team: "ops", labels: ["bug", "Regression"], token: "tok_live_123", ship: "no" };
  const fixture = {
    note: "Written by apps/server/src/remote/api-fixtures.test.ts from the real projector and MobileApi. RealmKit must decode every one.",
    calls: {
      "home.get": await call("home.get", {}),
      "home.get:profile": await call("home.get", { profileId: "p1" }),
      "home.get:working": await api.handle(channel(working), "home.get", {}),
      "computers.list": await api.handle(channel(working), "computers.list", {}),
      "theme.get": await call("theme.get", {}),
      "space.sessions": await call("space.sessions", { id: "sp1", offset: 0, limit: 4 }),
      "space.sessions:last": await call("space.sessions", { id: "sp1", offset: 4, limit: 4 }),
      "work.sessions": await call("work.sessions", { spaceId: "sp1", section: "needsYou", limit: 1 }),
      "session.open": await call("session.open", { id: S, limit: 200 }),
      "search.query": await call("search.query", { query: "theme" }),
      "search.query:profile": await call("search.query", { query: "theme", profileId: "p1" }),
      "session.changes": await call("session.changes", { id: S, checkpointId: "01JCHECKPOINT0000000000000" }),
      "session.diff": await call("session.diff", { id: S, checkpointId: "01JCHECKPOINT0000000000000", path: "src/theme.ts" }),
      "session.checkout": await call("session.checkout", { id: S }),
      "session.checkoutDiff": await call("session.checkoutDiff", { id: S, path: "src/theme.ts", staged: true }),
      "session.checkoutDiff:untracked": await call("session.checkoutDiff", { id: S, path: "src/column.ts" }),
      "session.checkoutDiff:cut": await call("session.checkoutDiff", { id: S, path: "pnpm-lock.yaml" }),
      "session.stage": await call("session.stage", { id: S, paths: ["src/column.ts"] }),
      "session.unstage": await call("session.unstage", { id: S, paths: ["assets/column.png"] }),
      "session.ship": await call("session.ship", { id: S, message: "Add the theme column", push: true, openPr: true }),
      "session.ship:retry": await call("session.ship", { id: S, commit: false, push: true, setUpstream: true, openPr: true }),
      "session.pr": await call("session.pr", { id: S }),
      "session.file:image": await call("session.file", { id: S, path: made[0]!.path }),
      "session.file:text": await call("session.file", { id: S, path: made[1]!.path }),
      "session.file:none": await call("session.file", { id: S, path: made[2]!.path }),
      "session.file:attachment": await call("session.file", { id: S, path: sent[0]!.path }),
      "session.fileData": await call("session.fileData", { id: S, path: made[1]!.path, from: 0 }),
      "space.icon": await call("space.icon", { id: "sp3" }),
      "session.options": await call("session.options", { id: S }),
      "session.options:codex": await call("session.options", { id: CODEX }),
      "session.options:cursor": await call("session.options", { id: QUIET }),
      "session.configure": await call("session.configure", { id: S, model: "claude-sonnet-5", effort: "medium", permission: "bypassPermissions" }),
      "session.configure:plan": await call("session.configure", { id: CODEX, mode: "plan" }),
      "agents.list": await call("agents.list", {}),
      "session.queue": await call("session.queue", { id: S }),
      "session.file:queued": await call("session.file", { id: S, path: sketch }),
      "session.subagents": await call("session.subagents", { id: S }),
      "teammates.list": await call("teammates.list", {}),
      "teammate.chat": await call("teammate.chat", { id: DESIGNER }),
      "session.info": await call("session.info", { id: S }),
      "teammate.update": await call("teammate.update", { id: DESIGNER, name: "Design lead", icon: { shape: "flower", color: "pink" }, model: "gpt-5.5", permissionMode: "bypassPermissions" }),
      "teammates.list:archived": await call("teammates.list", { archived: true }),
      "teammate.create": await call("teammate.create", {
        spaceId: "sp1", name: "Researcher", brief: "Reads the papers and brings back what matters.", icon: { shape: "drop", color: "amber" },
        agentKind: "claude", model: "claude-opus-5-5", permissionMode: "acceptEdits",
      }),
      "teammate.archive": await call("teammate.archive", { id: DESIGNER }),
      "teammates.setLead": await call("teammates.setLead", { spaceId: "sp1", id: DESIGNER }),
      "teammates.reorder": await call("teammates.reorder", { spaceId: "sp1", order: [{ id: CTO, group: null }, { id: DESIGNER, group: "Design" }] }),
      "usage.get": await call("usage.get", {}),
      "reviews.list": await call("reviews.list", {}),
      "schedules.list": await call("schedules.list", {}),
      "schedules.runNow": await call("schedules.runNow", { id: WEEKLY }),
      // Its moment is what the clock says when this runs, so the fixture holds one that stays put.
      "schedules.when": { ...(await call("schedules.when", { cron: "0 9 * * *" }) as object), next: 1_790_060_000_000 },
      "schedules.when:never": await call("schedules.when", { cron: "99 9 * * *" }),
      "schedules.create": await call("schedules.create", { spaceId: "sp1", title: "Nightly sweep", goal: "Look for flaky tests.", cron: "0 22 * * *", agent: "claude", model: null, effort: null }),
      "schedules.update": await call("schedules.update", { id: WEEKLY, enabled: false }),
      "schedules.delete": await call("schedules.delete", { id: WEEKLY }),
      "teammate.checkIn": await call("teammate.checkIn", { id: DESIGNER, schedule: { cron: "0 9 * * 1-5", prompt: "Check in.", enabled: true } }),
      "teammate.checkIn:removed": await call("teammate.checkIn", { id: DESIGNER, schedule: null }),
      "session.composer": await call("session.composer", { id: S }),
      "session.mentionFiles": await call("session.mentionFiles", { id: S, query: "theme" }),
      "session.tabs": await call("session.tabs", { id: S }),
      "session.tabPreview": await call("session.tabPreview", { id: S, tab: { itemId: `i-${DOCS}`, kind: "browser", title: "Realm docs" } }),
      "session.expandCommand": await call("session.expandCommand", { id: S, name: "changelog", args: "2.8.0" }),
      "session.screens": await call("session.screens", { id: S }),
      "session.screen": frame,
      "session.panes": await call("session.panes", { id: S }),
      "session.browserFrame": await frames.handle(channel(rpc), "session.browserFrame", { id: S, browserId: DOCS, maxSide: 1000 }).then((f) => ({ ...(f as object), capturedAt: 1_790_000_500_000 })),
      "session.terminal": await call("session.terminal", { id: S, terminalId: SHELL, cursor: null }),
      "session.open:moved": await call("session.open", { id: OLDER[0]!, limit: 200 }),
      "session.open:blocked": await call("session.open", { id: OLDER[3]!, limit: 200 }),
      "session.goalControl": await call("session.goalControl", { id: S, action: "pause" }),
      "session.goalControl:resume": await call("session.goalControl", { id: OLDER[3]!, action: "resume" }),
      "session.moveOptions": await call("session.moveOptions", { id: S }),
      "session.move": await call("session.move", { id: S, to: { kind: "worktree" }, when: "after-turn" }),
      "session.cancelMove": await call("session.cancelMove", { id: S }),
      "session.queue:move": await call("session.queue", { id: OLDER[1]! }),
      "session.open:moving": await call("session.open", { id: OLDER[2]!, limit: 200 }),
      // Last, because they change the lists every call above reads.
      "session.update": await call("session.update", { id: OLDER[5]!, title: "Write the 2.0.3 changelog", pinned: true }),
      "session.update:archived": await call("session.update", { id: OLDER[3]!, archived: true }),
      "session.saved": await call("session.saved", { id: S }),
      "session.setSaved": await call("session.setSaved", { id: S, seq: 5, saved: true }),
      "session.agentView": await call("session.agentView", { id: S, viewId: "m-1:0:0a1b2c3d", source: "<p>Trip budget</p>", theme: { mode: "dark", variables: { "--bg": "#1c1c1e" } } }),
      "session.agentViewSave": await call("session.agentViewSave", { id: S, viewId: "m-1:0:0a1b2c3d", title: "Trip budget", source: "<p>Trip budget</p>", state: { controls: { nights: "4" } } }),
      "saved.list": await call("saved.list", { profileId: "p1" }),
      "documents.list": await call("documents.list", { spaceId: "sp1" }),
      "documents.list:page": await call("documents.list", { spaceId: "sp1", offset: 1, limit: 1 }),
      "documents.search": await call("documents.search", { spaceId: "sp1", query: "notes" }),
      "documents.search:withheld": await call("documents.search", { spaceId: "sp1", query: ".env" }),
      "documents.file": await call("documents.file", { spaceId: "sp1", path: "notes.md" }),
      "documents.fileData": await call("documents.fileData", { spaceId: "sp1", path: "notes.md", from: 0 }),
      "library.files": await call("library.files", { profileId: "p1" }),
      "library.file": await call("library.file", { path: made[1]!.path }),
      "library.fileData": await call("library.fileData", { path: made[1]!.path, from: 0 }),
      "memory.overview": await call("memory.overview", { profileId: "p1" }),
      "memory.list": await call("memory.list", { profileId: "p1", place: "every:p1" }),
      "memory.list:search": await call("memory.list", { profileId: "p1", query: "friday", limit: 1 }),
      "memory.file": await call("memory.file", { id: memoryEntries.repo.id, profileId: "p1" }),
      "memory.write": await call("memory.write", { id: memoryEntries.repo.id, profileId: "p1", text: "new words", baseUpdatedAt: memoryEntries.repo.updatedAt }),
      "memory.create": await call("memory.create", { profileId: "p1", sourceId: "realm-repo-profile-p1", name: "Ships Fridays", description: "When releases go out", type: "project", body: "Friday." }),
      "memory.delete": await call("memory.delete", { id: memoryEntries.repo.id }),
      "memory.setLearning": await call("memory.setLearning", { profileId: "p1", on: false }),
      "session.accounts": await call("session.accounts", { id: S }),
      "session.setAccount": await call("session.setAccount", { id: S, accountId: "01JACCOUNT0000000000000000" }),
      "session.switchAgent": await call("session.switchAgent", { id: OLDER[4]!, agent: "codex", model: "gpt-6-astra" }),
      "session.moveToSpace": await call("session.moveToSpace", { id: OLDER[0]!, spaceId: "sp2" }),
      "session.fork": await call("session.fork", { id: S }),
      "session.sideChat": await call("session.sideChat", { id: S }),
      "session.uploadBegin": begun,
      "session.uploadChunk": chunked,
      "session.uploadStatus": await call("session.uploadStatus", { uploadId: begun.uploadId }),
    },
    events: {
      "session.hint": [{ id: S, text: "Approve the plan and run the migration" }, { id: S, text: null }],
      // The queue as the gateway sends it: the whole list each time, then empty once both have gone out.
      "session.queue": [{ id: S, queued: api.queuedMessages(queued) }, { id: S, queued: [] }, { id: OLDER[1]!, queued: [], move: pendingMove(AFTER_TURN) }],
      "session.subagents": [{ id: S }],
      "work.changed": [{}],
      "theme.changed": [await api.theme(rpc)],
      "session.goal": [{ id: S, goal: phoneGoal(goal) }, { id: S, goal: null }],
      "session.todos": [{ id: S, todos: [{ content: "Add the theme column", status: "completed", activeForm: "Adding the theme column" }] }, { id: S, todos: [] }],
      "session.saved": [{ id: S, seqs: [2, 5] }],
    },
    answer: {
      /** The open question's picks, by label, and words of the person's own, as the phone's card holds them. */
      picks: { team: ["Operations"], labels: ["Bug"], ship: ["No"] },
      own: { labels: "Regression", token: "tok_live_123" },
      /** What `session.answer` carries for them: exactly what the Mac's own card keeps (`normalizeAnswers`). */
      values: normalizeAnswers(card, answers),
    },
  };
  return JSON.parse(JSON.stringify(fixture).replaceAll(begun.uploadId, UPLOAD).replaceAll(dir, DECK).replaceAll(home, HOME).replaceAll(basename(dir), "Deck")) as Record<string, unknown>;
}

describe("mobile.v1 fixtures for RealmKit (PROTOCOL.md §9)", () => {
  it("are what the code produces today, and every one parses as mobile.v1", async () => {
    const fixture = await generate();
    const calls = fixture.calls as Record<string, unknown>;
    for (const [name, result] of Object.entries(calls)) {
      const method = name.split(":")[0] as keyof typeof MobileCalls;
      expect(MobileCalls[method].result.safeParse(result).success, name).toBe(true);
    }
    for (const [name, payloads] of Object.entries(fixture.events as Record<string, unknown[]>)) {
      for (const payload of payloads) expect(MobileEvents[name as MobileEvent].safeParse(payload).success, name).toBe(true);
    }
    // The answer a phone sends is one the Mac keeps whole.
    expect((fixture.answer as { values: unknown }).values).toEqual({ team: "ops", labels: ["bug", "Regression"], token: "tok_live_123", ship: "no" });
    if (WRITE || !existsSync(file)) writeFileSync(file, `${JSON.stringify(fixture, null, 2)}\n`);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(fixture);
  });

  it("hold every row kind the projector makes, and a message sent with files", async () => {
    const opened = MobileCalls["session.open"].result.parse(((await generate()).calls as Record<string, unknown>)["session.open"]);
    const kinds = new Set(opened.rows.map((r) => r.kind));
    // `unknown` is the one kind no event of today's makes: a phone draws it for a kind it does not know.
    const every = RowSchema.options.map((o) => o.shape.kind.value).filter((k) => k !== "unknown");
    expect(every.filter((k) => !kinds.has(k))).toEqual([]);
    expect(opened.rows.find((r) => r.kind === "user" && r.attachments?.length)).toBeDefined();
  });

  it("hold every event a phone is sent but the rows and the status, which every session's open already makes", async () => {
    const events = new Set(Object.keys((await generate()).events as Record<string, unknown>));
    // `pair.result` is the pairing channel's, which RealmKit's own pairing tests hold.
    expect(Object.keys(MobileEvents).filter((e) => !["session.rows", "session.status", "home.changed", "pair.result"].includes(e) && !events.has(e))).toEqual([]);
  });

  it("hold an answer of every call that answers more than ok", async () => {
    const calls = new Set(Object.keys((await generate()).calls as Record<string, unknown>).map((k) => k.split(":")[0]));
    // These answer `{ok: true}`, `{at}` or `{id}`: there is nothing in them for a phone to decode wrongly.
    const plain = ["ping", "session.close", "session.send", "session.answer", "session.stop", "session.seen", "session.unread", "session.create", "debug.report",
      "session.sendQueuedNow", "session.removeQueued", "session.holdQueued", "session.editQueued", "session.goal", "session.delete",
      "session.uploadFinish", "session.uploadAbort",
      "session.agentViewClear",
      // Review went with the first Teams: these answer only that a review is not found.
      "review.get", "review.decide", "review.file"];
    expect(Object.keys(MobileCalls).filter((m) => !plain.includes(m) && !calls.has(m))).toEqual([]);
  });
});
