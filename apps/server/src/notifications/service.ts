import { AGENT_META, AGENT_SIGNINS_CARD, COMPUTER_ACCESSIBILITY_CARD, NOTIFICATIONS_DISABLED_KEY, NOTIFICATIONS_SESSION_DONE_KEY, formatUsd, permissionCommand, prKey, sessionDoneWhen, writeAccessLine, type Goal, type McpServerStatus, type Notification, type NotificationCategory, type PrRef, type Session, type SessionEvent, type SessionEventPayload } from "@realm/contracts";
import type { ProbeResult } from "@realm/adapters";
import type { RpcServer } from "../rpc/server";
import type { SettingsStore } from "../store/settings";
import type { NotificationsStore } from "../store/notifications";
import type { NotificationRelay, RelayedNotification } from "./relay";

/** Where `probeResults` remembers each CLI's last-known availability, so "previously available" is a
 *  durable fact (survives restart) rather than one process's memory. */
export const LAST_PROBE_KEY = "notifications.lastProbe";

/** Permission requests a notification's Allow and Deny cannot answer. */
const IN_APP_ONLY: ReadonlySet<string> = new Set(["ExitPlanMode", AGENT_SIGNINS_CARD, COMPUTER_ACCESSIBILITY_CARD]);

/** What a permission's notification says, since its Allow answers from the notification alone: the
 *  command it would run, else the request's title and any folder the Allow lets the agent write to. */
function permissionBody(p: SessionEventPayload<"permission_request">): string {
  const command = permissionCommand(p);
  if (command) return command.trim();
  const title = p.title || p.toolName;
  return p.writeRoot ? `${title} · ${writeAccessLine(p.writeRoot)}` : title;
}

/** Session-status transitions that count as a turn SETTLING. `waiting_permission` is in the from-set
 *  only for the crash path (an adapter dying under an unanswered card) — an answered permission goes
 *  back through `running` first, so it can never settle out of the from-set spuriously. */
const SETTLED_FROM = new Set(["running", "waiting_permission"]);
/** The origins that make a session somebody's sub-agent (`delegation/children.ts`). */
const CHILD_ORIGINS: ReadonlySet<string> = new Set(["agent_run", "browser_agent_run", "review"]);
const SETTLED_TO = new Set(["idle", "ended", "error"]);
const SETTLE_WORD: Record<string, string> = { idle: "Finished a turn", ended: "Ended", error: "Failed" };

/**
 * The one writer of notification rows (Plan 12 W5). No polling anywhere: every row is written from a
 * hook on the exact code path that already broadcasts the underlying event — `SessionService.onEvent`
 * (permissions, settles), the hub's `onStatus` callback in app.ts (MCP health), `probeAll` (CLI
 * regressions), and the two stale-ack refusal sites (worktree hazards).
 *
 * **The feed is GLOBAL.** The sidebar row lives above the space section, its count spans every space,
 * and `markRead all` marks the whole feed — there is no per-space feed for it to leak across. Rows
 * still carry `spaceId` so the page can say where a thing happened and jump there.
 *
 * **`session_done` architecture.** The server cannot know renderer focus, so it writes a row for EVERY
 * settle it tells (all of them under "After every turn", the one that ends the work by default); the RENDERER — the one honest holder of focus — immediately marks the row read when the
 * settled session is the pane the user is looking at (it gets the row in the `notifications.changed`
 * payload, so there is no refetch race). Failure modes, stated: a settle while the session is focused
 * but the user is away from the machine is auto-read (under-reports); a settle while no renderer is
 * connected stays unread even if the user later watched the session end elsewhere (over-reports).
 * Both degrade to a slightly-wrong read bit on an informational row, never to a lost row.
 *
 * **Dedup.** The key is `(category, refId)`. Lifecycle categories (`permission`, `mcp_health`,
 * `agent_probe`) collapse: a repeat of a still-open condition is ABSORBED into its open row (fresher
 * words, same row — a flapping MCP server holds one open row, not 200), recovery RESOLVES the row
 * (`acted_at`), and a re-occurrence whose previous row is resolved but still unread REOPENS that row
 * (bumped to the top) instead of double-counting a story the user never saw. Terminal categories
 * (`session_done`, `worktree_hazard`) are born acted and reuse their unread row the same way. Only
 * when every prior row for the key is read does a new occurrence write a new row — which is then
 * genuinely new information to a user who saw the old one.
 */
export class NotificationsService {
  /** Requests that are QUESTIONS, by requestId, while their rows are open — so a question's row says
   *  "Answered" or "Skipped", which is what happened to it, rather than "Allowed" or "Denied". */
  private readonly questions = new Set<string>();
  /** Whose work a session's turns are doing: the session the person or a clock set going, handed on
   *  by each message one agent sends another. A session missing here works for itself. Kept after
   *  its work ends, so a reply to that work stays that work. */
  private readonly workFor = new Map<string, string>();
  /** The sessions still at work for someone else's work, by session, to whose work. */
  private readonly working = new Map<string, string>();
  /** Sessions whose own settle said nothing because their work was still going. Each is looked at
   *  again when something it may have waited on goes away (`recheck`). */
  private readonly held = new Set<string>();
  /** Whose work the asks that joined a running turn belong to, by the session running it: that work
   *  waits for the turn to end. */
  private readonly joinedInto = new Map<string, Set<string>>();
  constructor(private d: { store: NotificationsStore; settings: SettingsStore; rpc: RpcServer; relay?: NotificationRelay;
    /** Space names, for the relay line. Optional: a server built without it relays exactly as it did
     *  before, naming the session and not where it lives. */
    spaces?: { get(id: string): { name: string } | null };
    /** Session rows, for a sub-agent's lead: its request is titled "<lead> › <sub-agent>", because the
     *  person started the lead and may never have heard the child's name. Optional, as `spaces` is.
     *  The sessions a session started are how "done" knows a sub-agent of it is still running. */
    sessions?: { get(id: string): Session | null; listDispatchedBy(id: string): Session[] };
    /** A session's goal, and whether a message is waiting in its queue: the other two things that
     *  start another turn of a session on their own. Optional: without them a settle is done. */
    goals?: { get(sessionId: string): Goal | null };
    queued?: (sessionId: string) => boolean;
    /** Whether a message from any of these sessions waits in another session's queue: the teammate
     *  it asked has yet to start on it. */
    queuedFrom?: (senders: ReadonlySet<string>) => boolean;
    /** Whether a sub-agent is still in line to start (`DelegationEngine.awaitsGoal`): its row says idle,
     *  and its lead's work is not done. */
    awaitsGoal?: (sessionId: string) => boolean }) {}

  list(p: { cursor: string | null; limit: number }): { notifications: Notification[]; nextCursor: string | null; unread: number } {
    const { notifications, nextCursor } = this.d.store.list(p);
    return { notifications, nextCursor, unread: this.d.store.unreadCount() };
  }

  markRead(p: { ids: string[]; all: boolean }): { ok: true; unread: number } {
    const changed = p.all ? this.d.store.markAllRead() : this.d.store.markRead(p.ids);
    const unread = this.d.store.unreadCount();
    if (changed > 0) this.d.rpc.broadcast("notifications.changed", { notification: null, unread });
    return { ok: true as const, unread };
  }

  /** Disabled categories write no rows. Everything already written stays (see the contracts key's doc
   *  comment); the check guards the write path only. A non-array value means all-enabled — the
   *  default-on polarity every other disabled-set in Realm uses. */
  private enabled(category: NotificationCategory): boolean {
    const raw = this.d.settings.get(NOTIFICATIONS_DISABLED_KEY);
    return !Array.isArray(raw) || !raw.includes(category);
  }

  /** The one write path — dedup rule, toggle check, broadcast. */
  private notify(input: { category: NotificationCategory; spaceId: string | null; sessionId: string | null; refId: string | null; title: string; body: string | null; acted: boolean;
    hint?: RelayedNotification["hint"]; tool?: RelayedNotification["tool"] }): void {
    if (!this.enabled(input.category)) return;
    let surfaced: Notification | null = null;
    const open = input.refId ? this.d.store.findOpen(input.category, input.refId) : null;
    if (open) {
      this.d.store.absorb(open.id, { title: input.title, body: input.body });
    } else {
      const unread = input.refId ? this.d.store.findUnread(input.category, input.refId) : null;
      surfaced = unread
        ? this.d.store.reopen(unread.id, { title: input.title, body: input.body, acted: input.acted })
        : this.d.store.create(input);
    }
    // A plain permission can be answered from the Mac's own notification. A question, a plan, the
    // sign-ins invitation (whose Allow opens Settings) and a grant only Settings can give are answered
    // in the app.
    const answerable = surfaced !== null && input.category === "permission" && input.hint === undefined && input.tool !== undefined
      && !IN_APP_ONLY.has(input.tool.name) && input.sessionId !== null && input.refId !== null;
    this.d.rpc.broadcast("notifications.changed", { notification: surfaced, unread: this.d.store.unreadCount(), ...(answerable ? { answerable } : {}) });
    // Beyond the machine, and only for what SURFACED: an absorbed repeat of a still-open condition
    // is one story, and a phone that buzzed for every re-ask of one permission would be muted by
    // lunchtime. The category gate lives in the relay, beside the destinations it reads.
    if (surfaced) this.d.relay?.send({ category: input.category, title: input.title, body: input.body,
      spaceName: input.spaceId ? this.d.spaces?.get(input.spaceId)?.name ?? null : null,
      id: surfaced.id, refId: surfaced.refId, sessionId: surfaced.sessionId, ...(input.hint ? { hint: input.hint } : {}),
      ...(input.tool ? { tool: input.tool } : {}) });
  }

  /** Stamp a key's open row resolved (if any) and say how it ended. */
  private resolveOpen(category: NotificationCategory, refId: string, outcome: string): void {
    const open = this.d.store.findOpen(category, refId);
    if (!open) return;
    this.d.store.resolve(open.id, open.body ? `${open.body} — ${outcome}` : outcome);
    this.d.rpc.broadcast("notifications.changed", { notification: null, unread: this.d.store.unreadCount() });
  }

  /**
   * The SessionService hook — called from `onEvent` (the pump and `emitExternal` alike, so browser-broker
   * permissions ride the same rail) and from `markStaleOnBoot`'s synthetic denies. `session` is the row
   * as it stood BEFORE this event was applied, so `session.status` is the previous status.
   */
  handleSessionEvent(session: Session, ev: SessionEvent): void {
    if (ev.type === "permission_request") {
      // A question Realm declined itself waited on nobody: it is a line in the transcript, never a row
      // that says "needs you" — and never a text to a phone.
      if (ev.payload.ask?.refused) return;
      if (ev.payload.ask) { this.questions.add(ev.payload.requestId); if (this.questions.size > 512) this.questions.delete(this.questions.values().next().value!); }
      // A phone shows a question as the question itself, not as "Allow AskUserQuestion?".
      const asked = ev.payload.ask?.questions[0]?.prompt;
      const question = ev.payload.ask !== undefined || ev.payload.toolName === "AskUserQuestion";
      const onSite = ev.payload.toolName === "browser_fill_credential" && typeof (ev.payload.input as { page?: unknown } | null)?.page === "string";
      this.notify({ category: "permission", spaceId: session.spaceId, sessionId: session.id, refId: ev.payload.requestId,
        title: this.askerTitle(session), body: permissionBody(ev.payload), acted: false,
        tool: { name: ev.payload.toolName, onSite },
        ...(question ? { hint: { kind: "question" as const, ...(asked ? { line: asked } : {}) } } : {}) });
      return;
    }
    if (ev.type === "permission_response") {
      // The staleness rule: HOWEVER the request was answered — session pane, notifications page, a boot
      // deny — the feed reconciles here, because every answer flows through this same event.
      const question = this.questions.delete(ev.payload.requestId);
      const word = question ? (ev.payload.decision === "deny" ? "Skipped" : "Answered")
        : ev.payload.decision === "allow" ? "Allowed" : ev.payload.decision === "allow_always" ? "Always allowed" : "Denied";
      this.resolveOpen("permission", ev.payload.requestId, word);
      return;
    }
    /* The settled row, in the session's own words.
     *
     * A `session_done` row is written the instant a turn settles and says "Finished a turn", which is
     * the one thing the reader already knew — the row is IN the finished-turns feed. The model's
     * account of the session arrives a few seconds later (SessionSummaryService), and this is where
     * it replaces that placeholder.
     *
     * Two seconds late rather than two seconds slow: the notification must not wait on a model, so it
     * is written immediately and improved when there is something better to say. Exactly the bargain
     * `upgradeTitle` makes for a session's name.
     *
     * UNREAD rows only. A row the user has already opened has done its job, and rewriting the words
     * under someone who is looking at them is a worse failure than an unimproved sentence.
     */
    if (ev.type === "summary") {
      const unread = this.d.store.findUnread("session_done", session.id);
      if (!unread || unread.body === ev.payload.text) return;
      this.d.store.absorb(unread.id, { title: unread.title, body: ev.payload.text });
      this.d.rpc.broadcast("notifications.changed", { notification: null, unread: this.d.store.unreadCount() });
      return;
    }
    if (ev.type === "user_message") { this.turnStarted(session, ev.payload); return; }
    if (ev.type === "status" && SETTLED_FROM.has(session.status) && SETTLED_TO.has(ev.payload.status)) {
      // The turn has answered every ask that joined it.
      if (this.joinedInto.delete(session.id)) this.recheck();
      // A crash under an unanswered card leaves no permission_response behind — close the row honestly
      // rather than leaving it "pending" for a session that can no longer answer.
      if (session.status === "waiting_permission") {
        for (const open of this.d.store.listOpenForSession("permission", session.id)) {
          if (open.refId) this.resolveOpen("permission", open.refId, "The session ended before this was answered");
        }
      }
      if (ev.payload.status === "idle" && this.whenDone() === "done") {
        // A sub-agent's finish is its lead's news: the person started the lead.
        if (this.isChild(session)) { this.leadDone(session); return; }
        if (this.keepsGoing(session.id, ev.payload.interrupted === true)) { this.held.add(session.id); return; }
        // A teammate's turn another session's message started is that session's work: its finish
        // is told there, once nothing of that work is left.
        if (this.handBack(session.id)) return;
      } else {
        this.handBack(session.id);
      }
      this.held.delete(session.id);
      this.notify({ category: "session_done", spaceId: session.spaceId, sessionId: session.id, refId: session.id,
        title: session.title, body: SETTLE_WORD[ev.payload.status] ?? "Settled", acted: true,
        ...(ev.payload.status === "error" ? { hint: { kind: "failed" as const } } : {}) });
      if (this.whenDone() === "done" && this.isChild(session)) this.leadDone(session);
    }
  }

  private whenDone() { return sessionDoneWhen(this.d.settings.get(NOTIFICATIONS_SESSION_DONE_KEY)); }

  private isChild(session: Session): boolean {
    return !!session.dispatchedBy?.sessionId && CHILD_ORIGINS.has(session.dispatchedBy.kind);
  }

  /** Whether something will start another turn of this session on its own. A Stop parks the queue
   *  and pauses the goal, so after one only a running sub-agent still counts. `settling` is a
   *  sub-agent whose row still says running because its settle is the event being handled. */
  private keepsGoing(sessionId: string, interrupted: boolean, settling?: string): boolean {
    const children = this.d.sessions?.listDispatchedBy(sessionId) ?? [];
    if (children.some((c) => c.id !== settling && this.isChild(c) && (SETTLED_FROM.has(c.status) || this.d.awaitsGoal?.(c.id)))) return true;
    if ([...this.working].some(([id, owner]) => owner === sessionId && this.d.sessions?.get(id))) return true;
    if ([...this.joinedInto.values()].some((owners) => owners.has(sessionId))) return true;
    if (interrupted) return false;
    // What a helper sent is waited on by the session whose work it is, so only that session reads it.
    if (!this.working.has(sessionId)) {
      const team = new Set([sessionId, ...[...this.workFor].filter(([, owner]) => owner === sessionId).map(([id]) => id)]);
      if (this.d.queuedFrom?.(team)) return true;
    }
    return this.d.goals?.get(sessionId)?.status === "active" || (this.d.queued?.(sessionId) ?? false);
  }

  /** A sub-agent settled. Its lead is done if the lead is not mid-turn and this was the last thing
   *  that would start another turn of it: nothing wakes a lead when a sub-agent it did not wait on
   *  finishes, so its last settle went untold and this is the moment its work is done. */
  private leadDone(child: Session): void {
    const lead = this.d.sessions?.get(child.dispatchedBy!.sessionId!);
    if (!lead || lead.status !== "idle" || this.keepsGoing(lead.id, false, child.id)) return;
    if (!this.handBack(lead.id)) this.workDone(lead);
  }

  /** A turn began. One another session's agent asked for does that session's work; one the person,
   *  a clock or a board row started is this session's own. A goal's next turn and a sub-agent's
   *  report change nothing, and a sub-agent's turns are always its lead's work. A message joining a
   *  turn already going leaves the turn whose it was, and holds its sender's work until that turn
   *  ends. A message that left someone's work may have been the last of it, so whoever waited on it
   *  is looked at again. */
  private turnStarted(session: Session, m: Extract<SessionEvent, { type: "user_message" }>["payload"]): void {
    if (m.fyi) return;
    if (m.joined) {
      if (!m.from) return;
      const owner = this.workFor.get(m.from.sessionId) ?? m.from.sessionId;
      this.joinedInto.set(session.id, (this.joinedInto.get(session.id) ?? new Set()).add(owner));
      return;
    }
    this.held.delete(session.id);
    if (m.goal || m.delegation || this.isChild(session)) return;
    const sender = m.from?.sessionId;
    const owner = sender ? this.workFor.get(sender) ?? sender : session.id;
    const was = this.working.get(session.id);
    if (owner === session.id) { this.workFor.delete(session.id); this.working.delete(session.id); }
    else { this.workFor.set(session.id, owner); this.working.set(session.id, owner); }
    if (was !== undefined && was !== owner) this.recheck();
  }

  /** A queued message was dropped or a session deleted (`SessionService`): what was waited on may be
   *  gone. A deleted session's own records go with it. */
  workChanged(sessionId: string): void {
    if (!this.d.sessions?.get(sessionId)) {
      this.working.delete(sessionId);
      this.held.delete(sessionId);
      this.joinedInto.delete(sessionId);
      for (const [id, owner] of this.workFor) if (id === sessionId || owner === sessionId) this.workFor.delete(id);
    }
    this.recheck();
  }

  /** Tell the work of each held session done once nothing of it is left. */
  private recheck(): void {
    if (this.whenDone() !== "done") return;
    for (const id of [...this.held]) {
      const session = this.d.sessions?.get(id);
      if (!session) { this.held.delete(id); continue; }
      if (session.status !== "idle" || this.keepsGoing(id, false)) continue;
      this.held.delete(id);
      if (!this.handBack(id)) this.workDone(session);
    }
  }

  /** This session's part of someone else's work ended. Says whether it was someone else's, and tells
   *  that work done when this was the last of it. */
  private handBack(sessionId: string): boolean {
    const owner = this.working.get(sessionId);
    if (owner === undefined) return false;
    this.working.delete(sessionId);
    this.held.delete(sessionId);
    if (this.whenDone() !== "done") return true;
    const session = this.d.sessions?.get(owner);
    if (session && session.status === "idle" && !this.keepsGoing(owner, false) && !this.handBack(owner)) this.workDone(session);
    return true;
  }

  /** The goal loop stopped a goal after the settle that ran its last turn (`GoalService.stop`). That
   *  settle found the goal active and said nothing, so in done mode this is where the work is done.
   *  A goal stopped under a running turn is left to that turn's settle. */
  goalStopped(sessionId: string): void {
    if (this.whenDone() !== "done") return;
    const session = this.d.sessions?.get(sessionId);
    if (!session || session.status !== "idle" || this.keepsGoing(sessionId, false)) return;
    if (!this.handBack(sessionId)) this.workDone(session);
  }

  /** The row for an idle session whose work ended after its own settle was passed over. */
  private workDone(session: Session): void {
    this.held.delete(session.id);
    this.notify({ category: "session_done", spaceId: session.spaceId, sessionId: session.id, refId: session.id,
      title: session.title, body: SETTLE_WORD.idle!, acted: true });
  }

  /** Who a request is from, as its row says it: the session, or — for a sub-agent — its lead and then
   *  it. */
  private askerTitle(session: Session): string {
    const by = session.dispatchedBy;
    if (!by?.sessionId || !CHILD_ORIGINS.has(by.kind)) return session.title;
    const lead = this.d.sessions?.get(by.sessionId);
    return lead ? `${lead.title} › ${session.title}` : session.title;
  }

  /** The hub's `onStatus` hook (app.ts): a row entering error/circuit_open opens (or refreshes) the
   *  server's one open row; `connected` resolves it. `idle` is a deliberate no-op both ways — an
   *  invalidated client is not a failure, and it is not a recovery either. */
  mcpServerStatus(serverId: string, name: string | null, status: McpServerStatus): void {
    if (status === "error" || status === "circuit_open") {
      this.notify({ category: "mcp_health", spaceId: null, sessionId: null, refId: serverId,
        title: name ?? "MCP server", body: status === "circuit_open" ? "Circuit open after repeated failures" : "Connection failed", acted: false });
    } else if (status === "connected") {
      this.resolveOpen("mcp_health", serverId, "Recovered");
    }
  }

  /** The `probeAll` hook: compare against the durable last-known availability and report regressions
   *  (true → false). The first probe ever only seeds the baseline — "previously available" is a fact
   *  this service refuses to invent. */
  probeResults(results: ProbeResult[]): void {
    const raw = this.d.settings.get(LAST_PROBE_KEY);
    const last: Record<string, boolean> = raw && typeof raw === "object" && !Array.isArray(raw) ? { ...(raw as Record<string, boolean>) } : {};
    for (const r of results) {
      const label = AGENT_META[r.kind]?.label ?? r.kind;
      if (last[r.kind] === true && !r.available) {
        this.notify({ category: "agent_probe", spaceId: null, sessionId: null, refId: r.kind,
          title: `${label} is unavailable`, body: r.reason ?? (r.loggedIn === false ? "Not signed in" : "The CLI no longer probes as available"), acted: false });
      } else if (last[r.kind] === false && r.available) {
        this.resolveOpen("agent_probe", r.kind, "Available again");
      }
      last[r.kind] = r.available;
    }
    this.d.settings.set(LAST_PROBE_KEY, last);
  }

  /** The reviewer recipe's settle hook (Plan 13 W3): a review of `environmentId` landed its verdict.
   *  Terminal like `session_done` — born acted (the thing that remains is for the user to READ the
   *  verdict, which is the read bit's job) — and default-on via the same disabled-categories toggle
   *  every category rides. `refId` is the ENVIRONMENT: a re-review of the same checkout reuses its
   *  unread row rather than double-counting a verdict nobody saw. */
  reviewDone(input: { spaceId: string; sessionId: string; environmentId: string; title: string; body: string | null }): void {
    this.notify({ category: "review_done", spaceId: input.spaceId, sessionId: input.sessionId, refId: input.environmentId,
      title: input.title, body: input.body, acted: true });
  }

  /** A durable run stopped and wants a person. NON-terminal (born unacted), so it rides the same
   *  dedup collapse a pending permission does: one open row per stuck run, refreshed rather than
   *  duplicated if the run blocks again, and resolved by `runBlockResolved` however the answer
   *  arrives. `refId` is the RUN. */
  runBlocked(input: { spaceId: string; sessionId: string | null; runId: string; title: string; body: string | null }): void {
    this.notify({ category: "run_blocked", spaceId: input.spaceId, sessionId: input.sessionId, refId: input.runId,
      title: input.title, body: input.body, acted: false });
  }

  /** The run's block was answered (`runs.approve`, either way) — the open row stops reading "needs
   *  you" for a run that no longer does. */
  runBlockResolved(runId: string, outcome: string): void {
    this.resolveOpen("run_blocked", runId, outcome);
  }

  /** A durable run reached a terminal state. Terminal like `session_done` — born acted; what remains
   *  is for the user to READ the result, which is the read bit's job. `refId` is the RUN, so a
   *  retried run reuses its unread row rather than double-counting an outcome nobody saw. */
  runDone(input: { spaceId: string; sessionId: string | null; runId: string; title: string; body: string | null }): void {
    this.notify({ category: "run_done", spaceId: input.spaceId, sessionId: input.sessionId, refId: input.runId,
      title: input.title, body: input.body, acted: true });
  }

  /**
   * This month's agent spend crossed one of the user's budget thresholds (`UsageService`).
   *
   * Born acted, like every other "this happened" row: a ceiling being crossed is news, and there is
   * no action the feed can offer for it. `refId` is `<YYYY-MM>:<threshold>`, which makes the dedup
   * rule do the "don't tell me again" work — the same 80% announces itself once in September and
   * again, legitimately, in October. Not scoped to a space: the budget is a fact about the machine,
   * and attributing it to whichever space happened to run the turn that tipped it would be a lie.
   *
   * The body says WHICH dollars these are, because for every engine but Claude they are estimated
   * from catalog list prices (see usage.ts) — a budget alert that read as a bank statement would be
   * overclaiming.
   */
  budgetCrossed(input: { threshold: number; spendUsd: number; budgetUsd: number; monthKey: string }): void {
    const pct = Math.round(input.threshold * 100);
    this.notify({
      category: "budget", spaceId: null, sessionId: null, refId: `${input.monthKey}:${input.threshold}`,
      title: `Agent spend passed ${pct}% of your monthly budget`,
      body: `${formatUsd(input.spendUsd)} of ${formatUsd(input.budgetUsd)} this month. Reported where the engine states a price, estimated from list prices otherwise.`,
      acted: true,
    });
  }

  /** A pull request the watcher saw open has merged. Born acted; `refId` is the request's key, so a
   *  request is told merged once however many surfaces were watching it. */
  prMerged(input: { spaceId: string | null; ref: PrRef; title: string; body: string | null }): void {
    this.notify({ category: "pr_merged", spaceId: input.spaceId, sessionId: null, refId: prKey(input.ref), title: input.title, body: input.body, acted: true });
  }

  /** Checks failed on a watched pull request at `headSha`. Born acted; one row per head, so a new push
   *  that fails is told again and a re-read of the same failure is not. */
  prChecksFailed(input: { spaceId: string | null; ref: PrRef; headSha: string; title: string; body: string | null }): void {
    this.notify({ category: "pr_checks_failed", spaceId: input.spaceId, sessionId: null, refId: `${prKey(input.ref)}@${input.headSha}`,
      title: input.title, body: input.body, acted: true });
  }

  /** An agent's own note to the person (`notify_user`), from the session it names. Born acted, and with
   *  no `refId`, so no two notes collapse into one. Returns false when agent notes are switched off in
   *  Settings ▸ Notifications, in which case nothing was written. */
  agentNote(session: Session, message: string): boolean {
    if (!this.enabled("agent_note")) return false;
    this.notify({ category: "agent_note", spaceId: session.spaceId, sessionId: session.id, refId: null,
      title: this.askerTitle(session), body: message, acted: true });
    return true;
  }

  /** The stale-ack refusal hook (EnvironmentService.removeWorktree / CheckpointService.restore): the
   *  tree moved under an open confirmation and the destructive action was refused. Born acted — the
   *  refusal is complete the moment it happens; what remains is for the user to look again. */
  worktreeHazard(input: { spaceId: string | null; environmentId: string; title: string; body: string }): void {
    this.notify({ category: "worktree_hazard", spaceId: input.spaceId, sessionId: null, refId: input.environmentId,
      title: input.title, body: input.body, acted: true });
  }
}
