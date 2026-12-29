import { describe, expect, it, beforeEach } from "vitest";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { sessionEvent, AGENT_SIGNINS_CARD, COMPUTER_ACCESSIBILITY_CARD, NOTIFICATIONS_DISABLED_KEY, NOTIFICATIONS_SESSION_DONE_KEY, type Goal, type Notification, type Session } from "@realm/contracts";
import { openDatabase, type Db } from "../db/database";
import { NotificationsStore } from "../store/notifications";
import { SettingsStore } from "../store/settings";
import { NotificationsService, LAST_PROBE_KEY } from "./service";
import type { RpcServer } from "../rpc/server";
import type { NotificationRelay, RelayedNotification } from "./relay";

let db: Db; let store: NotificationsStore; let settings: SettingsStore; let svc: NotificationsService;
let broadcasts: { event: string; payload: { notification: Notification | null; unread: number; answerable?: boolean } }[];

const session = (extra: Partial<Session> = {}): Session => ({
  id: "01ARZ3NDEKTSV4RRFFQ69G5FAV", spaceId: "01BX5ZZKBKACTAV9WEVGEMMVRZ", projectId: null, agentKind: "fake",
  model: null, effort: null, fastMode: false, permissionMode: "default", environmentId: "01ARZ3NDEKTSV4RRFFQ69G5FA0", cwd: "/tmp",
  status: "running", providerSessionId: null, title: "Fix the login flow", lastEventSeq: 0, seenSeq: 0, terminalItemId: null,
  dispatchedBy: null, teammateId: null, teammateHome: false, activityAt: 0, host: "local", createdAt: 0, updatedAt: 0, ...extra,
});

const feed = () => store.list({ cursor: null, limit: 100 }).notifications;

beforeEach(() => {
  db = openDatabase(join(tempDir("realm-notifsvc-"), "realm.db"));
  store = new NotificationsStore(db);
  settings = new SettingsStore(db);
  broadcasts = [];
  const rpc = { broadcast: (event: string, payload: unknown) => broadcasts.push({ event, payload: payload as (typeof broadcasts)[number]["payload"] }) } as unknown as RpcServer;
  svc = new NotificationsService({ store, settings, rpc });
});

describe("NotificationsService — permissions", () => {
  it("a permission_request opens a pending row carrying the session, space, and requestId", () => {
    svc.handleSessionEvent(session({ status: "running" }), sessionEvent("permission_request", { requestId: "req-1", toolName: "Bash", input: { command: "ls" }, title: "Run ls", suggestions: [] }));
    const n = feed()[0]!;
    expect(n).toMatchObject({ category: "permission", refId: "req-1", sessionId: session().id, spaceId: session().spaceId, title: "Fix the login flow", body: "ls", actedAt: null, readAt: null });
  });

  it("says the command a command request would run, whatever its title says", () => {
    svc.handleSessionEvent(session(), sessionEvent("permission_request", { requestId: "req-1", toolName: "exec_command", input: { command: "rm -rf build", cwd: "/repo" }, title: "Tidy up", suggestions: [] }));
    svc.handleSessionEvent(session(), sessionEvent("permission_request", { requestId: "req-2", toolName: "WebFetch", input: { url: "https://example.com" }, title: "Fetch the docs", suggestions: [] }));
    expect(feed().map((n) => [n.refId, n.body]).sort()).toEqual([["req-1", "rm -rf build"], ["req-2", "Fetch the docs"]]);
  });

  it("says the command an ACP agent's request would run, and the folder a file change can write to", () => {
    svc.handleSessionEvent(session(), sessionEvent("permission_request", { requestId: "req-1", toolName: "Run step 1", input: { command: "echo 1" }, title: "Run step 1", suggestions: [], command: "echo 1" }));
    svc.handleSessionEvent(session(), sessionEvent("permission_request", { requestId: "req-2", toolName: "apply_patch", input: { itemId: "i1", grantRoot: "/repo" }, title: "Edit a.ts", suggestions: [], writeRoot: "/repo" }));
    expect(feed().map((n) => [n.refId, n.body]).sort()).toEqual([["req-1", "echo 1"], ["req-2", "Edit a.ts · Can write anywhere in /repo for this session"]]);
  });

  it("titles a sub-agent's request by its lead and then it — the person started the lead, not the child", () => {
    // THE MUTANT: the bare child title — "Dark-mode toggle" in a toast names nothing the person made.
    const lead = session({ id: "01ARZ3NDEKTSV4RRFFQ69G5FA1", title: "Dark mode" });
    const child = session({ title: "Dark-mode toggle", dispatchedBy: { kind: "agent_run", sessionId: lead.id } });
    svc = new NotificationsService({ store, settings, rpc: { broadcast: () => {} } as unknown as RpcServer, sessions: { get: (id) => (id === lead.id ? lead : null), listDispatchedBy: () => [] } });
    svc.handleSessionEvent(child, sessionEvent("permission_request", { requestId: "req-c", toolName: "Bash", input: {}, title: "Run tests", suggestions: [] }));
    expect(feed()[0]!.title).toBe("Dark mode › Dark-mode toggle");
    // A fork names the session it came from and is nobody's sub-agent: its own title stands.
    const fork = session({ title: "Fork", dispatchedBy: { kind: "fork", sessionId: lead.id } });
    svc.handleSessionEvent(fork, sessionEvent("permission_request", { requestId: "req-f", toolName: "Bash", input: {}, title: "Run tests", suggestions: [] }));
    expect(feed().find((n) => n.refId === "req-f")!.title).toBe("Fork");
  });

  it("THE staleness mutant: a permission_response from ANY surface resolves the row — it never survives as pending", () => {
    const s = session();
    svc.handleSessionEvent(s, sessionEvent("permission_request", { requestId: "req-1", toolName: "Bash", input: {}, title: "Run ls", suggestions: [] }));
    svc.handleSessionEvent(s, sessionEvent("permission_response", { requestId: "req-1", decision: "allow" }));
    const n = feed()[0]!;
    expect(n.actedAt).not.toBeNull();
    expect(n.body).toBe("Run ls — Allowed"); // the resolved row shows what happened
    // allow_always and deny word their outcomes too
    svc.handleSessionEvent(s, sessionEvent("permission_request", { requestId: "req-2", toolName: "Bash", input: {}, title: "Run rm", suggestions: [] }));
    svc.handleSessionEvent(s, sessionEvent("permission_response", { requestId: "req-2", decision: "deny" }));
    expect(feed().find((x) => x.refId === "req-2")!.body).toBe("Run rm — Denied");
  });

  it("words a question's row by what happened to it, and makes no row for one Realm declined itself", () => {
    const s = session();
    const ask = { asker: { kind: "agent" as const, name: "Codex" }, mode: "question" as const, questions: [{ id: "b", prompt: "Which branch?", kind: "text" as const }] };
    svc.handleSessionEvent(s, sessionEvent("permission_request", { requestId: "q-1", toolName: "item/tool/requestUserInput", input: {}, title: "Which branch?", suggestions: [], ask }));
    svc.handleSessionEvent(s, sessionEvent("permission_response", { requestId: "q-1", decision: "allow", answers: { b: "main" } }));
    expect(feed().find((x) => x.refId === "q-1")!.body).toBe("Which branch? — Answered");
    svc.handleSessionEvent(s, sessionEvent("permission_request", { requestId: "q-2", toolName: "item/tool/requestUserInput", input: {}, title: "Which branch?", suggestions: [], ask }));
    svc.handleSessionEvent(s, sessionEvent("permission_response", { requestId: "q-2", decision: "deny" }));
    expect(feed().find((x) => x.refId === "q-2")!.body).toBe("Which branch? — Skipped");
    // THE MUTANT: notify for a refused card too. The feed and the phone would report as waiting on
    // the user a question nobody was ever asked.
    svc.handleSessionEvent(s, sessionEvent("permission_request", { requestId: "q-3", toolName: "elicitation", input: {}, title: "Paste your key", suggestions: [],
      ask: { ...ask, mode: "form" as const, refused: "It asked for a password or a key in a form." } }));
    expect(feed().some((x) => x.refId === "q-3")).toBe(false);
  });

  it("says a plain permission can be answered from the Mac's notification, and a question or a plan cannot", () => {
    // THE MUTANT: every permission row answerable — Allow on a notification would answer a question
    // without its answers, or approve a plan nobody read.
    const s = session();
    const answerable = (requestId: string) => broadcasts.find((b) => b.payload.notification?.refId === requestId)?.payload.answerable === true;
    svc.handleSessionEvent(s, sessionEvent("permission_request", { requestId: "p-1", toolName: "Bash", input: { command: "ls" }, title: "Run ls", suggestions: [] }));
    svc.handleSessionEvent(s, sessionEvent("permission_request", { requestId: "p-2", toolName: "AskUserQuestion", input: {}, title: "Which branch?", suggestions: [] }));
    svc.handleSessionEvent(s, sessionEvent("permission_request", { requestId: "p-3", toolName: "ExitPlanMode", input: {}, title: "Approve the plan", suggestions: [] }));
    svc.handleSessionEvent(s, sessionEvent("permission_request", { requestId: "p-4", toolName: AGENT_SIGNINS_CARD, input: {}, title: "Let agents finish sign-ins", suggestions: [] }));
    svc.handleSessionEvent(s, sessionEvent("permission_request", { requestId: "p-5", toolName: COMPUTER_ACCESSIBILITY_CARD, input: {}, title: "Realm needs Accessibility to use other apps", suggestions: [] }));
    expect([answerable("p-1"), answerable("p-2"), answerable("p-3"), answerable("p-4"), answerable("p-5")]).toEqual([true, false, false, false, false]);
  });

  it("a response with no matching open row is a silent no-op (already resolved, or the category was off)", () => {
    svc.handleSessionEvent(session(), sessionEvent("permission_response", { requestId: "ghost", decision: "deny" }));
    expect(feed()).toHaveLength(0);
    expect(broadcasts).toHaveLength(0);
  });

  it("a session dying under an unanswered card closes its open permission rows honestly", () => {
    const s = session({ status: "waiting_permission" });
    svc.handleSessionEvent(session({ status: "running" }), sessionEvent("permission_request", { requestId: "req-1", toolName: "Bash", input: {}, title: "Run ls", suggestions: [] }));
    svc.handleSessionEvent(s, sessionEvent("status", { status: "error" }));
    const perm = feed().find((x) => x.category === "permission")!;
    expect(perm.actedAt).not.toBeNull();
    expect(perm.body).toContain("ended before this was answered");
  });
});

describe("NotificationsService — session_done", () => {
  it("writes one born-acted row per settle (running → idle), and none for non-settling transitions", () => {
    svc.handleSessionEvent(session({ status: "idle" }), sessionEvent("status", { status: "running" }));
    svc.handleSessionEvent(session({ status: "running" }), sessionEvent("status", { status: "waiting_permission" }));
    expect(feed()).toHaveLength(0);
    svc.handleSessionEvent(session({ status: "running" }), sessionEvent("status", { status: "idle" }));
    const n = feed()[0]!;
    expect(n).toMatchObject({ category: "session_done", refId: session().id, body: "Finished a turn" });
    expect(n.actedAt).not.toBeNull(); // nothing pending about a settle
    // The broadcast carried the surfaced row — the renderer's focused-pane auto-read needs it.
    expect(broadcasts.at(-1)!.payload.notification?.id).toBe(n.id);
  });

  it("replaces the placeholder body with the model's account when the summary lands", () => {
    // "Finished a turn" is the one thing the reader already knows — the row is IN the finished-turns
    // feed. The summary arrives a few seconds after the settle, and this is where it lands.
    svc.handleSessionEvent(session({ status: "running" }), sessionEvent("status", { status: "idle" }));
    expect(feed()[0]!.body).toBe("Finished a turn");
    svc.handleSessionEvent(session(), sessionEvent("summary", { text: "You asked for the login redirect to be fixed; it was.", throughSeq: 12 }));
    const rows = feed();
    expect(rows).toHaveLength(1); // improved in place, never a second row for one turn
    expect(rows[0]!.body).toBe("You asked for the login redirect to be fixed; it was.");
  });

  it("leaves a row the user has already read exactly as they read it", () => {
    // Rewriting words under someone looking at them is a worse failure than an unimproved sentence.
    svc.handleSessionEvent(session({ status: "running" }), sessionEvent("status", { status: "idle" }));
    store.markRead([feed()[0]!.id]);
    svc.handleSessionEvent(session(), sessionEvent("summary", { text: "a better sentence", throughSeq: 12 }));
    expect(feed()[0]!.body).toBe("Finished a turn");
  });

  it("writes no row at all for a summary with no settle behind it", () => {
    svc.handleSessionEvent(session(), sessionEvent("summary", { text: "orphaned", throughSeq: 1 }));
    expect(feed()).toHaveLength(0);
  });

  it("a second settle reuses the still-unread row (bumped), so three unfocused turns are one story", () => {
    svc.handleSessionEvent(session(), sessionEvent("status", { status: "idle" }));
    const first = feed()[0]!;
    db.prepare("UPDATE notifications SET created_at = 100 WHERE id = ?").run(first.id);
    svc.handleSessionEvent(session(), sessionEvent("status", { status: "ended" }));
    const rows = feed();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).toBe(first.id);
    expect(rows[0]!.body).toBe("Ended");
    expect(rows[0]!.createdAt).toBeGreaterThan(100);
  });

  it("once the row is read, the next settle is genuinely new information — a new row", () => {
    svc.handleSessionEvent(session(), sessionEvent("status", { status: "idle" }));
    store.markRead([feed()[0]!.id]);
    svc.handleSessionEvent(session(), sessionEvent("status", { status: "idle" }));
    expect(feed()).toHaveLength(2);
  });
});

describe("NotificationsService — mcp_health (the flap-storm mutant)", () => {
  it("collapses repeated failures into ONE open row until the server recovers", () => {
    for (let i = 0; i < 50; i++) svc.mcpServerStatus("srv-1", "airtable", "error");
    svc.mcpServerStatus("srv-1", "airtable", "circuit_open");
    const rows = feed();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ category: "mcp_health", refId: "srv-1", title: "airtable", body: "Circuit open after repeated failures", actedAt: null });
    svc.mcpServerStatus("srv-1", "airtable", "connected");
    expect(feed()[0]!.actedAt).not.toBeNull();
    expect(feed()[0]!.body).toContain("Recovered");
  });

  it("a full flap (error → connected → error) while the row is UNREAD reopens it — still one row", () => {
    svc.mcpServerStatus("srv-1", "airtable", "error");
    svc.mcpServerStatus("srv-1", "airtable", "connected");
    svc.mcpServerStatus("srv-1", "airtable", "error");
    const rows = feed();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.actedAt).toBeNull(); // open again
  });

  it("after the user READ a resolved failure, a fresh failure writes a fresh row; idle is neither failure nor recovery", () => {
    svc.mcpServerStatus("srv-1", "airtable", "error");
    svc.mcpServerStatus("srv-1", "airtable", "connected");
    store.markRead([feed()[0]!.id]);
    svc.mcpServerStatus("srv-1", "airtable", "error");
    expect(feed()).toHaveLength(2);
    svc.mcpServerStatus("srv-2", "linear", "idle");
    expect(feed()).toHaveLength(2);
    // idle also must not "resolve" srv-1's open row
    expect(feed().some((n) => n.refId === "srv-1" && n.actedAt === null)).toBe(true);
  });

  it("a READ but still-open row keeps absorbing repeats — reading does not restart the storm", () => {
    svc.mcpServerStatus("srv-1", "airtable", "error");
    store.markRead([feed()[0]!.id]);
    for (let i = 0; i < 10; i++) svc.mcpServerStatus("srv-1", "airtable", "error");
    const rows = feed();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.readAt).not.toBeNull(); // absorbed in place, never re-created as fresh unread
  });

  it("two different servers never collapse into each other", () => {
    svc.mcpServerStatus("srv-1", "airtable", "error");
    svc.mcpServerStatus("srv-2", "linear", "error");
    expect(feed()).toHaveLength(2);
  });
});

describe("NotificationsService — agent_probe", () => {
  const probe = (available: boolean, reason: string | null = null) => [{ kind: "fake" as const, available, version: null, loggedIn: null, reason }];

  it("the first probe ever only seeds the baseline — 'previously available' is never invented", () => {
    svc.probeResults(probe(false, "not installed"));
    expect(feed()).toHaveLength(0);
    expect(settings.get(LAST_PROBE_KEY)).toEqual({ fake: false });
  });

  it("available → unavailable writes the regression; back to available resolves it", () => {
    svc.probeResults(probe(true));
    expect(feed()).toHaveLength(0);
    svc.probeResults(probe(false, "binary vanished"));
    const n = feed()[0]!;
    expect(n).toMatchObject({ category: "agent_probe", refId: "fake", title: "Fake agent is unavailable", body: "binary vanished", actedAt: null });
    svc.probeResults(probe(true));
    expect(feed()[0]!.actedAt).not.toBeNull();
    // repeated unavailable probes while open collapse (same rule as mcp_health)
    svc.probeResults(probe(false));
    svc.probeResults(probe(false));
    expect(feed()).toHaveLength(1); // reopened the unread row, not new ones
  });
});

describe("NotificationsService — worktree_hazard", () => {
  it("writes a born-acted row, and repeated refusals on one environment reuse the unread row", () => {
    svc.worktreeHazard({ spaceId: null, environmentId: "env-1", title: "Worktree removal refused", body: "2 changed files" });
    svc.worktreeHazard({ spaceId: null, environmentId: "env-1", title: "Worktree removal refused", body: "3 changed files" });
    const rows = feed();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ category: "worktree_hazard", refId: "env-1", body: "3 changed files" });
    expect(rows[0]!.actedAt).not.toBeNull();
  });
});

describe("NotificationsService — pull requests", () => {
  const ref = { owner: "Acme", repo: "widgets", number: 42 };
  const spaceId = session().spaceId;

  it("writes a merge in its space, born acted, keyed by the request", () => {
    svc.prMerged({ spaceId, ref, title: "#42 merged into main", body: "Stream the tokenizer" });
    expect(feed()[0]).toMatchObject({ category: "pr_merged", spaceId, sessionId: null, refId: "acme/widgets#42", title: "#42 merged into main",
      body: "Stream the tokenizer", readAt: null });
    expect(feed()[0]!.actedAt).not.toBeNull();
  });

  it("writes failing checks once per head: the same head reuses its unread row, a new head is a new row", () => {
    svc.prChecksFailed({ spaceId, ref, headSha: "aaa", title: "1 check failed on #42", body: "e2e" });
    svc.prChecksFailed({ spaceId, ref, headSha: "aaa", title: "2 checks failed on #42", body: "e2e, lint" });
    svc.prChecksFailed({ spaceId, ref, headSha: "bbb", title: "1 check failed on #42", body: "e2e" });
    // Written in the same millisecond, so in no order the feed promises.
    expect(feed().map((n) => [n.category, n.refId, n.spaceId]).sort()).toEqual([
      ["pr_checks_failed", "acme/widgets#42@aaa", spaceId],
      ["pr_checks_failed", "acme/widgets#42@bbb", spaceId],
    ]);
  });

  it("writes neither while its category is off", () => {
    settings.set(NOTIFICATIONS_DISABLED_KEY, ["pr_merged", "pr_checks_failed"]);
    svc.prMerged({ spaceId, ref, title: "t", body: null });
    svc.prChecksFailed({ spaceId, ref, headSha: "aaa", title: "t", body: null });
    expect(feed()).toEqual([]);
    settings.set(NOTIFICATIONS_DISABLED_KEY, ["pr_merged"]);
    svc.prChecksFailed({ spaceId, ref, headSha: "aaa", title: "t", body: null });
    expect(feed().map((n) => n.category)).toEqual(["pr_checks_failed"]);
  });
});

describe("NotificationsService — category toggles", () => {
  it("THE disabled-writes mutant: a disabled category writes no rows; others still do; existing rows stay listed", () => {
    svc.mcpServerStatus("srv-1", "airtable", "error");
    settings.set(NOTIFICATIONS_DISABLED_KEY, ["mcp_health", "session_done"]);
    svc.mcpServerStatus("srv-2", "linear", "error");
    svc.handleSessionEvent(session(), sessionEvent("status", { status: "idle" }));
    svc.worktreeHazard({ spaceId: null, environmentId: "env-1", title: "t", body: "b" });
    const rows = feed();
    expect(rows.map((n) => n.category).sort()).toEqual(["mcp_health", "worktree_hazard"]);
    expect(rows.find((n) => n.category === "mcp_health")!.refId).toBe("srv-1"); // pre-toggle row survives the toggle
  });

  it("garbage in the settings key means everything enabled (default-on polarity)", () => {
    settings.set(NOTIFICATIONS_DISABLED_KEY, "mcp_health"); // not an array
    svc.mcpServerStatus("srv-1", "airtable", "error");
    expect(feed()).toHaveLength(1);
  });
});

describe("NotificationsService — list/markRead and the ONE unread count", () => {

  it("every broadcast's unread equals what notifications.list reports — one derivation site", () => {
    svc.handleSessionEvent(session(), sessionEvent("permission_request", { requestId: "r1", toolName: "Bash", input: {}, title: "x", suggestions: [] }));
    svc.handleSessionEvent(session(), sessionEvent("status", { status: "idle" }));
    svc.markRead({ ids: [feed()[0]!.id], all: false });
    for (const b of broadcasts) expect(b.event).toBe("notifications.changed");
    expect(broadcasts.at(-1)!.payload.unread).toBe(svc.list({ cursor: null, limit: 10 }).unread);
  });

  it("markRead of nothing new broadcasts nothing (no phantom changes)", () => {
    svc.markRead({ ids: [], all: true });
    expect(broadcasts).toHaveLength(0);
  });
});

describe("NotificationsService — when the work is done", () => {
  const LEAD = "01ARZ3NDEKTSV4RRFFQ69G5FL1";
  const CHILD = "01ARZ3NDEKTSV4RRFFQ69G5FC1";
  let rows: Record<string, Session>;
  let goal: Goal["status"] | null;
  let queued: boolean;
  let held: string | null;
  let relayed: RelayedNotification[];

  const lead = (status: Session["status"]) => (rows[LEAD] = session({ id: LEAD, title: "Ship the release", status }));
  const child = (status: Session["status"]) =>
    (rows[CHILD] = session({ id: CHILD, title: "Write the changelog", status, dispatchedBy: { kind: "agent_run", sessionId: LEAD } }));
  /** A settle as SessionService reports it: the row as it stood before, then the event. */
  const settle = (s: Session, to: "idle" | "error" | "ended", extra: { interrupted?: boolean } = {}) =>
    svc.handleSessionEvent(s, sessionEvent("status", { status: to, ...extra }));
  const done = () => feed().filter((n) => n.category === "session_done");

  beforeEach(() => {
    rows = {}; goal = null; queued = false; held = null; relayed = [];
    svc = new NotificationsService({ store, settings, rpc: { broadcast: () => {} } as unknown as RpcServer,
      relay: { send: (n: RelayedNotification) => relayed.push(n) } as unknown as NotificationRelay,
      sessions: { get: (id) => rows[id] ?? null, listDispatchedBy: (id) => Object.values(rows).filter((s) => s.dispatchedBy?.sessionId === id) },
      goals: { get: (id) => (id === LEAD && goal ? { status: goal } as Goal : null) },
      queued: (id) => id === LEAD && queued, awaitsGoal: (id) => id === held });
  });

  it("is the default: a lead settling while its sub-agent runs says nothing, and nothing leaves the Mac", () => {
    child("running");
    settle(lead("running"), "idle");
    expect(done()).toHaveLength(0);
    expect(relayed).toHaveLength(0);
  });

  it("a sub-agent still in line for the Mac is work to come, though its row says idle", () => {
    child("idle");
    held = CHILD;
    settle(lead("running"), "idle");
    expect(done()).toHaveLength(0);
    held = null;
    settle(lead("running"), "idle");
    expect(done()).toHaveLength(1);
  });

  it("the sub-agent finishing under an idle lead is the lead's work done: one row, for the lead", () => {
    child("running");
    settle(lead("running"), "idle");
    lead("idle");
    settle(rows[CHILD]!, "idle");
    expect(done().map((n) => n.sessionId)).toEqual([LEAD]);
    expect(relayed.map((n) => n.sessionId)).toEqual([LEAD]);
  });

  it("a sub-agent's own settle is quiet, and its lead says done once it settles after it", () => {
    child("running");
    lead("running");
    settle(rows[CHILD]!, "idle");
    expect(done()).toHaveLength(0);
    child("idle");
    settle(rows[LEAD]!, "idle");
    expect(done().map((n) => n.sessionId)).toEqual([LEAD]);
    expect(relayed).toHaveLength(1);
  });

  it("a goal still in progress holds the row until the goal stops", () => {
    goal = "active";
    settle(lead("running"), "idle");
    expect(done()).toHaveLength(0);
    // The loop closed it after that settle (a GOAL COMPLETE line, a stall): the session is idle now.
    goal = "complete";
    lead("idle");
    svc.goalStopped(LEAD);
    expect(done().map((n) => n.sessionId)).toEqual([LEAD]);
  });

  it("a goal the agent closed during the turn lets that turn's settle say done", () => {
    goal = "blocked";
    settle(lead("running"), "idle");
    expect(done()).toHaveLength(1);
    // And the stop is not said twice: a goal stopping under a running turn leaves it to the settle.
    lead("running");
    svc.goalStopped(LEAD);
    expect(done()).toHaveLength(1);
    expect(relayed).toHaveLength(1);
  });

  it("a queued message is the next turn, so its settle is not done; a Stop parks the queue, so it is", () => {
    queued = true;
    settle(lead("running"), "idle");
    expect(done()).toHaveLength(0);
    settle(lead("running"), "idle", { interrupted: true });
    expect(done()).toHaveLength(1);
  });

  it("a failure or an end always says so, in both modes, whatever is still going", () => {
    child("running"); goal = "active"; queued = true;
    settle(lead("running"), "error");
    expect(done()[0]).toMatchObject({ sessionId: LEAD, body: "Failed" });
    store.markRead(done().map((n) => n.id));
    settle(lead("running"), "ended");
    // The one unread row, not done()[0]: both rows share a millisecond, and the feed breaks that tie
    // by a random ULID.
    expect(done().filter((n) => n.readAt === null)).toMatchObject([{ sessionId: LEAD, body: "Ended" }]);
    settings.set(NOTIFICATIONS_SESSION_DONE_KEY, "turn");
    store.markRead(done().map((n) => n.id));
    settle(lead("running"), "error");
    expect(done()).toHaveLength(3);
    expect(relayed).toHaveLength(3);
  });

  it("a sub-agent's failure is its own row, even in done mode", () => {
    lead("running");
    settle(child("running"), "error");
    expect(done().map((n) => [n.sessionId, n.body])).toEqual([[CHILD, "Failed"]]);
  });

  it("\"After every turn\" keeps the old behaviour: one row per settle, the sub-agent's own included", () => {
    settings.set(NOTIFICATIONS_SESSION_DONE_KEY, "turn");
    child("running"); goal = "active"; queued = true;
    settle(lead("running"), "idle");
    expect(done().map((n) => n.sessionId)).toEqual([LEAD]);
    lead("idle");
    settle(rows[CHILD]!, "idle");
    expect(done().map((n) => n.sessionId).sort()).toEqual([CHILD, LEAD].sort());
    // Every settle has already been said, so a goal stopping adds nothing.
    store.markRead(done().map((n) => n.id));
    svc.goalStopped(LEAD);
    expect(done().filter((n) => n.readAt === null)).toHaveLength(0);
    expect(relayed).toHaveLength(2);
  });

  it("the switch off is off in both modes, the lead's done and the goal's stop included", () => {
    settings.set(NOTIFICATIONS_DISABLED_KEY, ["session_done"]);
    child("running");
    settle(lead("running"), "idle");
    lead("idle");
    settle(rows[CHILD]!, "idle");
    goal = "complete";
    svc.goalStopped(LEAD);
    settings.set(NOTIFICATIONS_SESSION_DONE_KEY, "turn");
    settle(lead("running"), "idle");
    expect(done()).toHaveLength(0);
    expect(relayed).toHaveLength(0);
  });
});

describe("NotificationsService — a team's work is done once", () => {
  const LEAD = "01ARZ3NDEKTSV4RRFFQ69G5FL1";
  const FIXES = "01ARZ3NDEKTSV4RRFFQ69G5FT1";
  const REVIEW = "01ARZ3NDEKTSV4RRFFQ69G5FT2";
  const CHILD = "01ARZ3NDEKTSV4RRFFQ69G5FC1";
  let rows: Record<string, Session>;
  let waiting: { to: string; from: string }[];
  let relayed: RelayedNotification[];

  const at = (id: string, status: Session["status"]) => (rows[id] = session({ id, title: id === LEAD ? "Lead" : id === FIXES ? "Fixes" : "Review", status, teammateId: id, teammateHome: true }));
  const settle = (s: Session, to: "idle" | "error") => svc.handleSessionEvent(s, sessionEvent("status", { status: to }));
  /** A turn starts on `to`: a teammate's message when `from` is given, the person's otherwise. */
  const start = (to: string, from?: string) => {
    svc.handleSessionEvent(at(to, "idle"), sessionEvent("user_message", { text: "go", attachments: [], ...(from ? { from: { sessionId: from, title: "x", teammateId: from } } : {}) }));
    at(to, "running");
  };
  const done = () => feed().filter((n) => n.category === "session_done").map((n) => [rows[n.sessionId!]!.title, n.body]);

  beforeEach(() => {
    rows = {}; waiting = []; relayed = [];
    svc = new NotificationsService({ store, settings, rpc: { broadcast: () => {} } as unknown as RpcServer,
      relay: { send: (n: RelayedNotification) => relayed.push(n) } as unknown as NotificationRelay,
      sessions: { get: (id) => rows[id] ?? null, listDispatchedBy: (id) => Object.values(rows).filter((s) => s.dispatchedBy?.sessionId === id) },
      queued: (id) => waiting.some((w) => w.to === id),
      queuedFrom: (senders) => waiting.some((w) => senders.has(w.from)) });
  });

  it("the lead's ask, the teammate's turn and its reply are one piece of work: one row, for the lead, at the end", () => {
    start(LEAD);
    start(FIXES, LEAD);
    settle(rows[LEAD]!, "idle"); at(LEAD, "idle");
    expect(done()).toEqual([]);
    // The teammate answers back while the lead is idle, which starts the lead again.
    start(LEAD, FIXES);
    settle(rows[FIXES]!, "idle"); at(FIXES, "idle");
    expect(done()).toEqual([]);
    settle(rows[LEAD]!, "idle"); at(LEAD, "idle");
    expect(done()).toEqual([["Lead", "Finished a turn"]]);
    expect(relayed.map((n) => n.sessionId)).toEqual([LEAD]);
  });

  it("a teammate finishing last, with no reply, is the lead's work done", () => {
    start(LEAD);
    start(FIXES, LEAD);
    start(REVIEW, FIXES);
    settle(rows[LEAD]!, "idle"); at(LEAD, "idle");
    settle(rows[FIXES]!, "idle"); at(FIXES, "idle");
    expect(done()).toEqual([]);
    settle(rows[REVIEW]!, "idle"); at(REVIEW, "idle");
    expect(done()).toEqual([["Lead", "Finished a turn"]]);
  });

  it("an ask still in the teammate's queue is work to come", () => {
    start(LEAD);
    waiting = [{ to: FIXES, from: LEAD }];
    settle(rows[LEAD]!, "idle"); at(LEAD, "idle");
    expect(done()).toEqual([]);
    waiting = [];
    start(FIXES, LEAD);
    settle(rows[FIXES]!, "idle"); at(FIXES, "idle");
    expect(done()).toEqual([["Lead", "Finished a turn"]]);
  });

  it("a reply waiting in the lead's queue holds it, and the turn it starts stays the lead's", () => {
    start(LEAD);
    start(FIXES, LEAD);
    waiting = [{ to: LEAD, from: FIXES }];
    settle(rows[FIXES]!, "idle"); at(FIXES, "idle");
    settle(rows[LEAD]!, "idle");
    expect(done()).toEqual([]);
    waiting = [];
    start(LEAD, FIXES);
    settle(rows[LEAD]!, "idle"); at(LEAD, "idle");
    expect(done()).toEqual([["Lead", "Finished a turn"]]);
  });

  it("the person's own message to a teammate is told in that teammate's chat", () => {
    start(FIXES);
    settle(rows[FIXES]!, "idle");
    expect(done()).toEqual([["Fixes", "Finished a turn"]]);
  });

  it("a teammate's failure is still its own row", () => {
    start(LEAD);
    start(FIXES, LEAD);
    settle(rows[FIXES]!, "error");
    expect(done()).toEqual([["Fixes", "Failed"]]);
  });

  it("a sub-agent the lead asks is still the lead's: the lead is told when it settles", () => {
    start(LEAD);
    rows[CHILD] = session({ id: CHILD, title: "Child", status: "idle", dispatchedBy: { kind: "agent_run", sessionId: LEAD } });
    svc.handleSessionEvent(rows[CHILD]!, sessionEvent("user_message", { text: "which file?", attachments: [], from: { sessionId: LEAD, title: "Lead" } }));
    rows[CHILD] = { ...rows[CHILD]!, status: "running" };
    settle(rows[CHILD]!, "idle"); rows[CHILD] = { ...rows[CHILD]!, status: "idle" };
    settle(rows[LEAD]!, "idle"); at(LEAD, "idle");
    expect(done()).toEqual([["Lead", "Finished a turn"]]);
  });

  it("a teammate held for its sub-agent, once handed back, leaves no row of its own on a later recheck", () => {
    start(LEAD);
    start(FIXES, LEAD);
    rows[CHILD] = session({ id: CHILD, title: "Child", status: "running", dispatchedBy: { kind: "agent_run", sessionId: FIXES } });
    settle(rows[LEAD]!, "idle"); at(LEAD, "idle");
    settle(rows[FIXES]!, "idle"); at(FIXES, "idle");
    expect(done()).toEqual([]);
    settle(rows[CHILD]!, "idle"); rows[CHILD] = { ...rows[CHILD]!, status: "idle" };
    expect(done()).toEqual([["Lead", "Finished a turn"]]);
    svc.workChanged(CHILD);
    expect(done()).toEqual([["Lead", "Finished a turn"]]);
  });

  it("the lead settling after its teammate failed is told", () => {
    start(LEAD);
    start(FIXES, LEAD);
    settle(rows[FIXES]!, "error"); at(FIXES, "error");
    settle(rows[LEAD]!, "idle"); at(LEAD, "idle");
    expect(done().sort()).toEqual([["Fixes", "Failed"], ["Lead", "Finished a turn"]]);
  });

  /** The lead is idle and held while FIXES works on its ask. */
  const leadHeld = () => {
    start(LEAD);
    start(FIXES, LEAD);
    settle(rows[LEAD]!, "idle"); at(LEAD, "idle");
    expect(done()).toEqual([]);
  };

  it("the person's message to a teammate, after its turn for the lead, tells the lead", () => {
    leadHeld();
    waiting = [{ to: FIXES, from: "person" }];
    settle(rows[FIXES]!, "idle"); at(FIXES, "idle");
    expect(done()).toEqual([]);
    waiting = [];
    start(FIXES);
    expect(done()).toEqual([["Lead", "Finished a turn"]]);
  });

  it("another sender's turn taking the teammate over tells the lead", () => {
    leadHeld();
    waiting = [{ to: FIXES, from: REVIEW }];
    settle(rows[FIXES]!, "idle"); at(FIXES, "idle");
    waiting = [];
    start(FIXES, REVIEW);
    expect(done()).toEqual([["Lead", "Finished a turn"]]);
  });

  /** The lead is idle and held on an ask waiting in FIXES's queue, which then joins the turn FIXES is in. */
  const askJoins = () => {
    start(LEAD);
    waiting = [{ to: FIXES, from: LEAD }];
    settle(rows[LEAD]!, "idle"); at(LEAD, "idle");
    waiting = [];
    svc.handleSessionEvent(rows[FIXES]!, sessionEvent("user_message", { text: "go", attachments: [], from: { sessionId: LEAD, title: "Lead" }, joined: true }));
  };

  it("an ask joined into the person's turn holds the lead until that turn ends, and the turn is still told to the person", () => {
    start(FIXES);
    askJoins();
    expect(done()).toEqual([]);
    settle(rows[FIXES]!, "idle"); at(FIXES, "idle");
    expect(done().sort()).toEqual([["Fixes", "Finished a turn"], ["Lead", "Finished a turn"]]);
  });

  it("an ask joined into another sender's turn holds the lead until that turn ends, and the turn stays that sender's", () => {
    start(REVIEW);
    start(FIXES, REVIEW);
    askJoins();
    settle(rows[REVIEW]!, "idle"); at(REVIEW, "idle");
    expect(done()).toEqual([]);
    settle(rows[FIXES]!, "idle"); at(FIXES, "idle");
    expect(done().sort()).toEqual([["Lead", "Finished a turn"], ["Review", "Finished a turn"]]);
  });

  it("a lead whose ask joined a turn and that settles after it is held until that turn ends", () => {
    start(FIXES);
    start(LEAD);
    svc.handleSessionEvent(rows[FIXES]!, sessionEvent("user_message", { text: "go", attachments: [], from: { sessionId: LEAD, title: "Lead" }, joined: true }));
    settle(rows[LEAD]!, "idle"); at(LEAD, "idle");
    expect(done()).toEqual([]);
    settle(rows[FIXES]!, "idle"); at(FIXES, "idle");
    expect(done().sort()).toEqual([["Fixes", "Finished a turn"], ["Lead", "Finished a turn"]]);
  });

  it("an ask joined into a turn is answered when that turn ends, even if more work keeps the teammate going", () => {
    start(FIXES);
    askJoins();
    waiting = [{ to: FIXES, from: "person" }];
    settle(rows[FIXES]!, "idle"); at(FIXES, "idle");
    expect(done()).toEqual([["Lead", "Finished a turn"]]);
  });

  it("the teammate's session deleted under a joined ask tells the lead", () => {
    start(FIXES);
    askJoins();
    delete rows[FIXES];
    svc.workChanged(FIXES);
    expect(done()).toEqual([["Lead", "Finished a turn"]]);
  });

  it("an ask dropped from the queue tells the lead", () => {
    start(LEAD);
    waiting = [{ to: FIXES, from: LEAD }];
    settle(rows[LEAD]!, "idle"); at(LEAD, "idle");
    waiting = [];
    svc.workChanged(FIXES);
    expect(done()).toEqual([["Lead", "Finished a turn"]]);
  });

  it("the teammate's session deleted mid-ask tells the lead", () => {
    leadHeld();
    delete rows[FIXES];
    svc.workChanged(FIXES);
    expect(done()).toEqual([["Lead", "Finished a turn"]]);
  });

  it("\"After every turn\" tells every teammate turn, as before", () => {
    settings.set(NOTIFICATIONS_SESSION_DONE_KEY, "turn");
    start(LEAD);
    start(FIXES, LEAD);
    settle(rows[LEAD]!, "idle"); at(LEAD, "idle");
    settle(rows[FIXES]!, "idle"); at(FIXES, "idle");
    expect(done().map(([t]) => t).sort()).toEqual(["Fixes", "Lead"]);
  });
});
