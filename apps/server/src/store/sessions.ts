import { planProgressOf } from "@realm/view";
import { statements, type Db } from "../db/database";
import { HARNESS_AGENT_TOOLS, HostProjectSchema, LOCAL_HOST, newId, SessionEventSchema, type AgentKind, type DelegatedProgress, type DispatchedBy, type DispatchKind, type HostProject, type Session, type SessionEvent, type SessionEventPayload, type SessionStatus, type StoredSessionEvent } from "@realm/contracts";
import { NotFoundError, RpcError, now } from "./rows";
import { encodePayload, isPlanEvent, parsePayload, payloadSql, type PreparedArtifact, type PreparedEvent, type StoredPayload } from "./event-payload";

type Row = { id: string; space_id: string; project_id: string | null; agent_kind: AgentKind; model: string | null; effort: string | null; fast_mode: number;
  permission_mode: string; environment_id: string; cwd: string; status: SessionStatus; provider_session_id: string | null; title: string; last_event_seq: number; seen_seq: number;
  terminal_item_id: string | null; dispatched_by_kind: DispatchKind | null; dispatched_by_session_id: string | null; forked_from_seq: number | null;
  teammate_id: string | null; teammate_home: number;
  provider_cursor: string | null; rewind_fork_json: string | null; rewind_refusal: string | null; activity_at: number; account_id: string | null; host: string; host_project_json: string | null; created_at: number; updated_at: number };
/** Null for a project a newer Realm wrote in a shape this one cannot read: the session falls back to
 *  the computer's own folder rather than failing every list it is in. */
function hostProjectOf(json: string | null): HostProject | null {
  if (!json) return null;
  try { return HostProjectSchema.safeParse(JSON.parse(json)).data ?? null; } catch { return null; }
}

const toSession = (r: Row): Session => ({
  id: r.id, spaceId: r.space_id, projectId: r.project_id, agentKind: r.agent_kind, model: r.model, effort: r.effort,
  fastMode: r.fast_mode === 1,
  permissionMode: r.permission_mode, environmentId: r.environment_id, cwd: r.cwd, status: r.status, providerSessionId: r.provider_session_id, title: r.title,
  lastEventSeq: r.last_event_seq, seenSeq: r.seen_seq, terminalItemId: r.terminal_item_id,
  dispatchedBy: r.dispatched_by_kind ? { kind: r.dispatched_by_kind, sessionId: r.dispatched_by_session_id } : null,
  forkedFrom: r.forked_from_seq !== null && r.dispatched_by_session_id ? { sessionId: r.dispatched_by_session_id, seq: r.forked_from_seq } : null,
  teammateId: r.teammate_id, teammateHome: r.teammate_home === 1,
  activityAt: r.activity_at, accountId: r.account_id, host: r.host, hostProject: hostProjectOf(r.host_project_json),
  createdAt: r.created_at, updatedAt: r.updated_at,
});

/**
 * `cwd` is not a column (Plan 7 W1): it is the session's environment's path, read through this join on
 * every read, so moving an environment moves every session in it with no cache to invalidate. The join
 * is inner on purpose — the schema's triggers make a session without an environment unwritable, so a
 * row that failed to match would be corruption, not a state to render.
 */
const SELECT = "SELECT s.*, e.path AS cwd FROM sessions s JOIN environments e ON e.id = s.environment_id";
/** Staged multi-batch imports use `status = 'importing'` until their final commit so live queries never see a half-written session. */
const VISIBLE = "s.status != 'importing'";
/** `under`: the sessions in `page` and every one dispatched under them with one of the kinds bound to
 *  its one parameter, at any depth. UNION rather than UNION ALL, so a cycle in bad data ends. */
const UNDER = `under(id) AS (SELECT id FROM page UNION
  SELECT s.id FROM sessions s JOIN under u ON s.dispatched_by_session_id = u.id WHERE ${VISIBLE} AND s.dispatched_by_kind IN (SELECT value FROM json_each(?)))`;

/** Rows grouped by the session that dispatched them, each group oldest first. */
function byDispatcher(rows: readonly Row[]): Map<string, Session[]> {
  const out = new Map<string, Session[]>();
  for (const r of [...rows].sort((a, b) => a.created_at - b.created_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const held = out.get(r.dispatched_by_session_id!);
    if (held) held.push(toSession(r)); else out.set(r.dispatched_by_session_id!, [toSession(r)]);
  }
  return out;
}

export type SessionUpdate = { id: string; status?: SessionStatus; providerSessionId?: string | null; lastEventSeq?: number; title?: string;
  model?: string | null; effort?: string | null; permissionMode?: string; agentKind?: AgentKind; fastMode?: boolean; accountId?: string | null };

/** The dispatch origins whose sessions are another session's sub-agents, and so belong to its teammate. */
export const CHILD_KINDS: ReadonlySet<DispatchKind> = new Set<DispatchKind>(["agent_run", "browser_agent_run", "review"]);

/** Settings key: the one-time read-mark catch-up has run on this home (`catchUpReadMarksOnce`). */
export const READ_MARKS_CAUGHT_UP = "sessions.readMarksCaughtUp";

export class SessionsStore {
  private stmt;
  constructor(private db: Db) { this.stmt = statements(db); }
  /** Move the read mark forward. Never backwards — a stale client holding an old seq must not
   *  resurrect an unseen dot on a session somebody has already caught up on. True when it moved. */
  markSeen(id: string, seq: number): boolean {
    return this.db.prepare("UPDATE sessions SET seen_seq = ? WHERE id = ? AND seen_seq < ?").run(seq, id, seq).changes > 0;
  }
  /** Put the read mark one event behind the log, so the session reads as unread again. The one way a
   *  mark goes backwards, and only on the person's own word. At least 1, because 0 is "never opened"
   *  and draws nothing; a session with fewer than two events has nothing to be behind. True when it moved. */
  markUnread(id: string): boolean {
    return this.db.prepare("UPDATE sessions SET seen_seq = last_event_seq - 1 WHERE id = ? AND last_event_seq >= 2 AND seen_seq <> last_event_seq - 1").run(id).changes > 0;
  }
  /**
   * Catch every OPENED session's read mark up to where it stands, once per home (`settings` holds the
   * fact that it has been done). The sidebar's unread dot reads `seen_seq` against `last_event_seq`,
   * but the stamp had been written for months before anything drew it, by rules that moved under it —
   * on the owner's own home 54 opened sessions sat behind their last event, so the first launch of the
   * build that draws the dot opened onto a sidebar of them (Versed alone had 21). None of those marks
   * was a claim anyone saw being made. A session never opened stays at 0, which is "never opened" and
   * draws nothing. Returns how many sessions it caught up; 0 on every launch after the first.
   */
  catchUpReadMarksOnce(settings: { get(key: string): unknown; set(key: string, value: unknown): void }): number {
    if (settings.get(READ_MARKS_CAUGHT_UP) === true) return 0;
    this.db.exec("BEGIN");
    try {
      const r = this.db.prepare("UPDATE sessions SET seen_seq = last_event_seq WHERE seen_seq > 0 AND seen_seq < last_event_seq").run();
      settings.set(READ_MARKS_CAUGHT_UP, true);
      this.db.exec("COMMIT");
      return Number(r.changes);
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  list(spaceId: string): Session[] {
    return (this.db.prepare(`${SELECT} WHERE s.space_id = ? AND ${VISIBLE} ORDER BY s.created_at`).all(spaceId) as Row[]).map(toSession);
  }
  /**
   * Every session, or every session in ONE profile.
   *
   * The scoping is a space→profile join done HERE and not a filter the caller applies, for the reason
   * `search.query` states in its own contract: a Work surface must not show a School transcript, and a
   * client-side filter is not something to trust that rule to. `null` keeps the unscoped answer the
   * callers that resolve a session by id still want.
   */
  listAll(profileId: string | null = null): Session[] {
    const rows = profileId === null
      ? this.db.prepare(`${SELECT} WHERE ${VISIBLE} ORDER BY s.created_at`).all()
      : this.db.prepare(`${SELECT} JOIN spaces sp ON sp.id = s.space_id WHERE sp.profile_id = ? AND ${VISIBLE} ORDER BY s.created_at`).all(profileId);
    return (rows as Row[]).map(toSession);
  }
  get(id: string): Session | null {
    const r = this.stmt(`${SELECT} WHERE s.id = ? AND ${VISIBLE}`).get(id) as Row | undefined; return r ? toSession(r) : null;
  }
  /** The sessions `id` dispatched — its delegated children and anything else that names it as the
   *  dispatching session — oldest first, in whichever space they ended up. */
  listDispatchedBy(id: string): Session[] {
    return (this.db.prepare(`${SELECT} WHERE s.dispatched_by_session_id = ? AND ${VISIBLE} ORDER BY s.created_at`).all(id) as Row[]).map(toSession);
  }
  /**
   * A page of the sessions `id` dispatched with one of `kinds`, newest first (by `created_at`, then id),
   * started before `before` when given — and, at every depth under them, the sessions each dispatched
   * with one of `kinds`, oldest first, by the dispatcher's id. One statement, on `sessions_dispatched_by`.
   * `limit: null` is every one. `nextBefore` is the last of the page when there are more past it; `total`
   * is how many there are in all, counted on the same index.
   */
  dispatchedPage(id: string, kinds: readonly DispatchKind[], page: { limit: number | null; before?: { createdAt: number; id: string } }): {
    children: Session[]; nested: Map<string, Session[]>; nextBefore: { createdAt: number; id: string } | null; total: number;
  } {
    const kindList = JSON.stringify(kinds);
    const before = page.before ? "AND (s.created_at < ? OR (s.created_at = ? AND s.id < ?))" : "";
    const rows = this.db.prepare(`WITH RECURSIVE page AS (
        SELECT s.id FROM sessions s WHERE s.dispatched_by_session_id = ? AND ${VISIBLE} AND s.dispatched_by_kind IN (SELECT value FROM json_each(?)) ${before}
        ORDER BY s.created_at DESC, s.id DESC LIMIT ?), ${UNDER}
      SELECT 0 AS depth, s.*, e.path AS cwd FROM sessions s JOIN environments e ON e.id = s.environment_id WHERE s.id IN (SELECT id FROM page)
      UNION ALL
      SELECT 1 AS depth, s.*, e.path AS cwd FROM under u JOIN sessions s ON s.id = u.id JOIN environments e ON e.id = s.environment_id
        WHERE u.id NOT IN (SELECT id FROM page)`)
      .all(id, kindList, ...(page.before ? [page.before.createdAt, page.before.createdAt, page.before.id] : []), page.limit === null ? -1 : page.limit + 1, kindList) as (Row & { depth: number })[];
    const newestFirst = (a: Row, b: Row) => b.created_at - a.created_at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0);
    const all = rows.filter((r) => r.depth === 0).sort(newestFirst).map(toSession);
    const children = page.limit === null ? all : all.slice(0, page.limit);
    const nested = byDispatcher(rows.filter((x) => x.depth === 1));
    const last = children.at(-1);
    const { total } = this.db.prepare("SELECT COUNT(*) AS total FROM sessions WHERE dispatched_by_session_id = ? AND status != 'importing' AND dispatched_by_kind IN (SELECT value FROM json_each(?))")
      .get(id, kindList) as { total: number };
    return { children, nested, nextBefore: all.length > children.length && last ? { createdAt: last.createdAt, id: last.id } : null, total };
  }
  /** Every session under `id` dispatched with one of `kinds`, at any depth, oldest first by the
   *  dispatcher's id: what `dispatchedPage` nests under one row of its page, read for that row alone. */
  dispatchedTree(id: string, kinds: readonly DispatchKind[]): Map<string, Session[]> {
    const rows = this.db.prepare(`WITH RECURSIVE page(id) AS (SELECT ?), ${UNDER}
      SELECT s.*, e.path AS cwd FROM under u JOIN sessions s ON s.id = u.id JOIN environments e ON e.id = s.environment_id
        WHERE u.id NOT IN (SELECT id FROM page)`)
      .all(id, JSON.stringify(kinds)) as Row[];
    return byDispatcher(rows);
  }
  /** Every provider session id Realm holds — the import's dedup key (`ImportService`). One set
   *  rather than a query per candidate: the question is asked of ~1100 transcripts per scan, and the
   *  column is small enough that reading it whole is cheaper than the round trips. Sessions with no
   *  provider id yet (created, never started) contribute nothing, which is right: they are not a
   *  record of any CLI conversation. */
  providerSessionIds(): Map<string, Set<string>> {
    const rows = this.db.prepare("SELECT agent_kind, provider_session_id AS id FROM sessions WHERE provider_session_id IS NOT NULL AND status != 'importing'")
      .all() as { agent_kind: string; id: string }[];
    const ids = new Map<string, Set<string>>();
    for (const { agent_kind, id } of rows) {
      const agentIds = ids.get(agent_kind) ?? new Set<string>();
      agentIds.add(id);
      ids.set(agent_kind, agentIds);
    }
    return ids;
  }

  hasProviderSession(agentKind: AgentKind, id: string): boolean {
    return this.db.prepare("SELECT 1 FROM sessions WHERE agent_kind = ? AND provider_session_id = ? AND status != 'importing' LIMIT 1")
      .get(agentKind, id) !== undefined;
  }
  /**
   * `teammate` tags a teammate's home session, or a session a teammate's agent started. A child any
   * delegation tool starts from a teammate's session is that teammate's too, so the tag is inherited
   * here, where every such child is made, rather than remembered by each tool.
   */
  create(input: { spaceId: string; projectId: string | null; agentKind: AgentKind; model: string | null; effort: string | null; permissionMode: string; environmentId: string; title: string; dispatchedBy?: DispatchedBy | null;
    teammate?: { id: string; home: boolean; askedBy?: string | null } | null; host?: string }): Session {
    if (!this.db.prepare("SELECT 1 FROM spaces WHERE id = ?").get(input.spaceId)) throw new NotFoundError("space", input.spaceId);
    const env = this.db.prepare("SELECT space_id FROM environments WHERE id = ?").get(input.environmentId) as { space_id: string } | undefined;
    if (!env) throw new NotFoundError("environment", input.environmentId);
    // A session in space A running in space B's checkout would give the sidebar one cwd and the space
    // header another; there is no reading of that which is not a bug.
    if (env.space_id !== input.spaceId) throw new RpcError("ENVIRONMENT_WRONG_SPACE", "that environment belongs to another space");
    const id = newId(); const t = now();
    const parent = input.dispatchedBy?.sessionId && CHILD_KINDS.has(input.dispatchedBy.kind) ? input.dispatchedBy.sessionId : null;
    const teammateId = input.teammate?.id
      ?? (parent ? (this.db.prepare("SELECT teammate_id FROM sessions WHERE id = ?").get(parent) as { teammate_id: string | null } | undefined)?.teammate_id ?? null : null);
    this.db.prepare(`INSERT INTO sessions (id, space_id, project_id, agent_kind, model, effort, permission_mode, environment_id, status, provider_session_id, title, last_event_seq, dispatched_by_kind, dispatched_by_session_id,
        teammate_id, teammate_home, asked_by_session_id, host, activity_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'idle', NULL, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, input.spaceId, input.projectId, input.agentKind, input.model, input.effort, input.permissionMode, input.environmentId, input.title,
        input.dispatchedBy?.kind ?? null, input.dispatchedBy?.sessionId ?? null,
        teammateId, input.teammate?.home ? 1 : 0, input.teammate?.askedBy ?? null, input.host ?? LOCAL_HOST, t, t, t);
    return this.get(id)!;
  }
  update(input: SessionUpdate): Session {
    const cur = this.get(input.id); if (!cur) throw new NotFoundError("session", input.id);
    this.db.prepare("UPDATE sessions SET status = ?, provider_session_id = ?, last_event_seq = ?, title = ?, model = ?, effort = ?, permission_mode = ?, agent_kind = ?, fast_mode = ?, account_id = ?, updated_at = ? WHERE id = ?")
      .run(input.status ?? cur.status,
        input.providerSessionId === undefined ? cur.providerSessionId : input.providerSessionId,
        input.lastEventSeq ?? cur.lastEventSeq, input.title ?? cur.title,
        input.model === undefined ? cur.model : input.model,
        input.effort === undefined ? cur.effort : input.effort,
        input.permissionMode ?? cur.permissionMode,
        input.agentKind ?? cur.agentKind,
        (input.fastMode === undefined ? cur.fastMode : input.fastMode) ? 1 : 0,
        input.accountId === undefined ? cur.accountId ?? null : input.accountId,
        now(), input.id);
    return this.get(input.id)!;
  }
  /** Re-point the session at another environment. Deliberately not part of `update` (whose callers only
   *  ever patch turn-scoped fields): the column is guarded by SessionService.setEnvironment's no-events
   *  check, and the wrong-space refusal lives HERE, mirroring `create` — the two write paths for
   *  `environment_id` must enforce the same invariant or one of them is the leak. */
  setEnvironment(id: string, environmentId: string): Session {
    const cur = this.get(id); if (!cur) throw new NotFoundError("session", id);
    const env = this.db.prepare("SELECT space_id FROM environments WHERE id = ?").get(environmentId) as { space_id: string } | undefined;
    if (!env) throw new NotFoundError("environment", environmentId);
    if (env.space_id !== cur.spaceId) throw new RpcError("ENVIRONMENT_WRONG_SPACE", "that environment belongs to another space");
    this.db.prepare("UPDATE sessions SET environment_id = ?, updated_at = ? WHERE id = ?").run(environmentId, now(), id);
    return this.get(id)!;
  }
  setHost(id: string, host: string, project: HostProject | null): Session {
    this.db.prepare("UPDATE sessions SET host = ?, host_project_json = ?, updated_at = ? WHERE id = ?").run(host, project ? JSON.stringify(project) : null, now(), id);
    const s = this.get(id); if (!s) throw new NotFoundError("session", id);
    return s;
  }
  /** Re-point space_id, environment_id, and project_id together (SessionService.moveToSpace's write
   *  path). Distinct from `setEnvironment`: that method holds space_id fixed and only lets the
   *  environment change within it; this one moves the space itself, so the wrong-space refusal is
   *  checked against the NEW spaceId, not the session's current one. */
  moveToSpace(id: string, spaceId: string, environmentId: string, projectId: string | null): Session {
    const cur = this.get(id); if (!cur) throw new NotFoundError("session", id);
    if (!this.db.prepare("SELECT 1 FROM spaces WHERE id = ?").get(spaceId)) throw new NotFoundError("space", spaceId);
    const env = this.db.prepare("SELECT space_id FROM environments WHERE id = ?").get(environmentId) as { space_id: string } | undefined;
    if (!env) throw new NotFoundError("environment", environmentId);
    if (env.space_id !== spaceId) throw new RpcError("ENVIRONMENT_WRONG_SPACE", "that environment belongs to another space");
    this.db.prepare("UPDATE sessions SET space_id = ?, environment_id = ?, project_id = ?, updated_at = ? WHERE id = ?")
      .run(spaceId, environmentId, projectId, now(), id);
    return this.get(id)!;
  }
  /** Where a fork made of a session as it stood, or a side chat, forked from: the seq its source's
   *  transcript had reached. The source is the row's `dispatchedBy`. */
  markForkedFrom(id: string, seq: number): void {
    this.db.prepare("UPDATE sessions SET forked_from_seq = ? WHERE id = ?").run(seq, id);
  }
  /** Marks a session another machine made through its access token (`sessions.create` over a link). */
  markMadeThroughLink(id: string): void {
    this.db.prepare("UPDATE sessions SET made_through_link = 1 WHERE id = ?").run(id);
  }
  madeThroughLink(id: string): boolean {
    return (this.db.prepare("SELECT made_through_link FROM sessions WHERE id = ?").get(id) as { made_through_link: number } | undefined)?.made_through_link === 1;
  }
  /** Point the session at its terminal's item, or clear it. Deliberately not part of `update`: the
   *  column is owned by SessionService.openTerminal, and SQLite clears it on its own (ON DELETE SET
   *  NULL) when the item goes. */
  setTerminalItem(id: string, itemId: string | null): void {
    this.db.prepare("UPDATE sessions SET terminal_item_id = ?, updated_at = ? WHERE id = ?").run(itemId, now(), id);
  }
  /** Hot path (every persisted event): touch only the seq column. */
  setLastEventSeq(id: string, seq: number): void {
    this.stmt("UPDATE sessions SET last_event_seq = ?, updated_at = ? WHERE id = ?").run(seq, now(), id);
  }
  /** The conversation moved at `at` — a prompt went out, or the agent answered or finished a turn
   *  (`SessionService`). The only writer of `activity_at` after `create`, and never backwards: an
   *  event dated earlier than one already counted does not move the session down. */
  touchActivity(id: string, at: number): void {
    this.stmt("UPDATE sessions SET activity_at = MAX(activity_at, ?) WHERE id = ?").run(at, id);
  }
  /** The log grew by an event about the past (the turn-media catch-up's): its length moves, but the
   *  session is not touched now, so it keeps its place in an activity sort — and a session read to
   *  the end stays read to the end, rather than wearing a dot for something the user never missed. */
  setLastEventSeqQuietly(id: string, seq: number): void {
    this.db.prepare(`UPDATE sessions SET seen_seq = CASE WHEN seen_seq >= last_event_seq THEN ? ELSE seen_seq END,
      last_event_seq = ? WHERE id = ?`).run(seq, seq, id);
  }

  /*
   * The three conversation-rewind columns (v33).
   *
   * None of them is on `Session`, and that is deliberate rather than an omission: they are opaque
   * provider bookkeeping — one adapter's chain uuids, a fork Realm has armed for its own next boot —
   * and nothing a client can act on. Putting them on the wire would invite a renderer to reason about
   * a format only `ClaudeAdapter` may interpret. They are read here, by id, by the two services that
   * own the feature.
   *
   * Every one of them is a plain `string | null` to this store. The store deliberately does not know
   * the encoding: the shapes live in `checkpoints/rewind.ts`, which is the only place that parses
   * them, so a format change is one file and never a schema migration.
   */

  /** Where the provider's conversation stood after this session's last SETTLED turn. The value the
   *  next turn's checkpoint copies as its fork point. */
  providerCursor(id: string): string | null {
    const r = this.db.prepare("SELECT provider_cursor AS c FROM sessions WHERE id = ?").get(id) as { c: string | null } | undefined;
    return r?.c ?? null;
  }
  setProviderCursor(id: string, cursor: string | null): void {
    this.db.prepare("UPDATE sessions SET provider_cursor = ?, updated_at = ? WHERE id = ?").run(cursor, now(), id);
  }

  /** The fork a restore left armed for this session's next adapter start, or null when none is. */
  rewindFork(id: string): string | null {
    const r = this.db.prepare("SELECT rewind_fork_json AS f FROM sessions WHERE id = ?").get(id) as { f: string | null } | undefined;
    return r?.f ?? null;
  }
  /** Arm (or, with null, disarm) the fork. Disarming ALSO clears any refusal on the way in: the two
   *  together are "this session has no pending rewind and no unexplained failure", which is the state
   *  a fresh arm starts from. */
  setRewindFork(id: string, fork: string | null): void {
    this.db.prepare("UPDATE sessions SET rewind_fork_json = ?, rewind_refusal = NULL, updated_at = ? WHERE id = ?").run(fork, now(), id);
  }

  /** The provider's own words when it refused a fork, kept verbatim. Evidence — never control flow:
   *  what stops a refused fork from being re-sent is that both the session's fork column and the
   *  checkpoint's cursor are cleared, not this. */
  rewindRefusal(id: string): string | null {
    const r = this.db.prepare("SELECT rewind_refusal AS r FROM sessions WHERE id = ?").get(id) as { r: string | null } | undefined;
    return r?.r ?? null;
  }
  /** Record the refusal and disarm in ONE statement, because a refusal that left the fork armed would
   *  re-send the same rejected request on the very next start. */
  recordRewindRefusal(id: string, refusal: string): void {
    this.db.prepare("UPDATE sessions SET rewind_fork_json = NULL, rewind_refusal = ?, updated_at = ? WHERE id = ?").run(refusal, now(), id);
  }
  delete(id: string): void {
    if (!this.get(id)) throw new NotFoundError("session", id);
    // The FTS rows do not cascade (virtual tables have no foreign keys), so a deleted session's
    // transcript is scrubbed from the index here — search must not keep quoting a transcript whose
    // events are gone.
    this.db.prepare("DELETE FROM search_index WHERE kind = 'session' AND ref = ?").run(id);
    this.db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
  }

  /** Insert a hidden session row for a multi-batch import. Invisible to reads until `finishImporting`. */
  createImporting(input: { spaceId: string; agentKind: AgentKind; model: string | null; title: string }): string {
    if (!this.db.prepare("SELECT 1 FROM spaces WHERE id = ?").get(input.spaceId)) throw new NotFoundError("space", input.spaceId);
    const id = newId(); const t = now();
    this.db.prepare(`INSERT INTO sessions (id, space_id, project_id, agent_kind, model, effort, permission_mode, environment_id, status, provider_session_id, title, last_event_seq, dispatched_by_kind, dispatched_by_session_id,
        teammate_id, teammate_home, asked_by_session_id, host, activity_at, created_at, updated_at)
      VALUES (?, ?, NULL, ?, ?, NULL, 'default', NULL, 'importing', NULL, ?, 0, 'import', NULL, NULL, 0, NULL, ?, ?, ?, ?)`)
      .run(id, input.spaceId, input.agentKind, input.model, input.title, LOCAL_HOST, t, t, t);
    return id;
  }

  finishImporting(input: { id: string; spaceId: string; environmentId: string; providerSessionId: string | null; lastEventSeq: number; title: string; model: string | null }): void {
    const r = this.db.prepare("UPDATE sessions SET status = 'ended', space_id = ?, environment_id = ?, provider_session_id = ?, last_event_seq = ?, title = ?, model = ?, updated_at = ? WHERE id = ? AND status = 'importing'")
      .run(input.spaceId, input.environmentId, input.providerSessionId, input.lastEventSeq, input.title, input.model, now(), input.id);
    if (r.changes === 0) throw new NotFoundError("session", input.id);
  }

  abortImporting(id: string): void {
    this.db.prepare("DELETE FROM search_index WHERE kind = 'session' AND ref = ? AND EXISTS (SELECT 1 FROM sessions WHERE id = ? AND status = 'importing')").run(id, id);
    this.db.prepare("DELETE FROM sessions WHERE id = ? AND status = 'importing'").run(id);
  }

  /** Clean up staged sessions left behind if a previous server process was killed mid-import. */
  purgeImporting(): number {
    const rows = this.db.prepare("SELECT id FROM sessions WHERE status = 'importing'").all() as { id: string }[];
    if (rows.length === 0) return 0;
    this.db.exec("BEGIN");
    try {
      for (const { id } of rows) this.abortImporting(id);
      this.db.exec("COMMIT");
      return rows.length;
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
}

/** The longest a reply's line is kept: a row has one line to give it, and past this it is ellipsized
 *  on screen anyway. */
export const REPLY_LINE_MAX = 140;

/**
 * A reply's first line of prose, as a row can show it: the first line with words on it, its markdown
 * marks taken off (a heading's #, a list's bullet, emphasis, code ticks), its spacing collapsed, and
 * cut at `REPLY_LINE_MAX` with an ellipsis. A reply that opens with a code fence starts at the line
 * after it. Null when there are no words at all.
 */
export function replyLine(text: string): string | null {
  let fenced = false;
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line.startsWith("```")) { fenced = !fenced; continue; }
    if (fenced) continue;
    const words = line.replace(/^(#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/, "").replace(/\*\*|__|`/g, "").replace(/\s+/g, " ").trim();
    if (!words) continue;
    return words.length > REPLY_LINE_MAX ? `${words.slice(0, REPLY_LINE_MAX - 1).trimEnd()}…` : words;
  }
  return null;
}

type EventRow = { seq: number; session_id: string; ts: number; type: string; payload_json: StoredPayload };

/**
 * The seqs of a session's first `limit` events of `types` in `order`, past `bound` when given, as SQL
 * and its arguments. Each type's first `limit` is read off its own range of `session_events_type` and
 * the ranges are merged: a `type IN (...)` read in seq order cannot use that index, and walks every
 * event of the session, whatever its type, until it has found enough.
 */
function typedSeqs(sessionId: string, types: readonly string[], order: "ASC" | "DESC", limit: number, bound?: { op: "<" | ">"; seq: number }, throughSeq?: number): { sql: string; args: (string | number)[] } {
  const range = `${bound ? ` AND seq ${bound.op} ?` : ""}${throughSeq !== undefined ? " AND seq <= ?" : ""}`;
  const distinct = [...new Set(types)];
  const each = distinct.map(() => `SELECT seq FROM (SELECT seq FROM session_events WHERE session_id = ? AND type = ?${range} ORDER BY seq ${order} LIMIT ?)`);
  return {
    sql: `SELECT seq FROM (${each.join(" UNION ALL ")}) ORDER BY seq ${order} LIMIT ?`,
    args: [...distinct.flatMap((t) => [sessionId, t, ...(bound ? [bound.seq] : []), ...(throughSeq !== undefined ? [throughSeq] : []), limit]), limit],
  };
}

/** The newest plan's seq in the log of the session row being updated, 0 for none: the search
 *  `sessions.plan_seq` saves every reader, as the migration that added it does it. */
const PLAN_SEQ_SQL = `max(
  COALESCE((SELECT seq FROM session_events WHERE session_id = sessions.id AND type = 'plan' ORDER BY seq DESC LIMIT 1), 0),
  COALESCE((SELECT call.seq FROM session_events call LEFT JOIN event_tool_names tn ON tn.seq = call.seq
    WHERE call.session_id = sessions.id AND call.type = 'tool_call'
      AND COALESCE(tn.tool, json_extract(${payloadSql("call.payload_json")}, '$.name')) = 'TodoWrite'
      AND COALESCE(json_extract(${payloadSql("call.payload_json")}, '$.parentToolUseId'), '') = ''
    ORDER BY call.seq DESC LIMIT 1), 0))`;

export class SessionEventsStore {
  /** `artifacts` is optional so every existing construction site (and every store test) keeps
   *  working: an events store with no index simply does not maintain one, which is the right
   *  behaviour for a fixture and never a silent half-write in the app, where it is always passed. */
  private stmt;
  constructor(
    private db: Db,
    private artifacts?: {
      index(sessionId: string, seq: number, ts: number, type: string, payload: unknown): void;
      indexPrepared?(sessionId: string, seq: number, rows: readonly PreparedArtifact[]): void;
    },
  ) { this.stmt = statements(db); }
  append(sessionId: string, event: SessionEvent): StoredSessionEvent {
    const payload = encodePayload(JSON.stringify(event.payload));
    const r = this.stmt("INSERT INTO session_events (session_id, ts, type, payload_json) VALUES (?, ?, ?, ?)")
      .run(sessionId, event.ts, event.type, payload);
    const seq = Number(r.lastInsertRowid);
    if (event.type === "tool_call" && typeof payload !== "string") {
      this.stmt("INSERT INTO event_tool_names (seq, tool) VALUES (?, ?)").run(seq, event.payload.name);
    }
    // The session's newest plan, kept on its row so `latestPlanProgress` never searches the log.
    if (isPlanEvent(event)) this.stmt("UPDATE sessions SET plan_seq = ? WHERE id = ?").run(seq, sessionId);
    // The search index's session source (Plan 16 W1), written HERE — the one choke point every
    // persisted event passes through — so no producer (pump, emitExternal, boot's synthetic denies)
    // can skip it, and so the FTS row commits in the same transaction as the event when the caller
    // (SessionService.persist) holds one. Only the two spoken-text types are search material.
    if ((event.type === "user_message" || event.type === "assistant_text") && event.payload.text.trim() !== "") {
      this.stmt("INSERT INTO search_index (text, kind, ref, seq) VALUES (?, 'session', ?, ?)")
        .run(event.payload.text, sessionId, seq);
    }
    // The Library's file index, written at the same choke point and for the same reason. It decides
    // for itself whether this event carries a file (`artifactsFromEvent` is total), so there is no
    // second list of event types here to fall out of step with the one in contracts.
    this.artifacts?.index(sessionId, seq, event.ts, event.type, event.payload);
    return { seq, sessionId, event };
  }

  /** Write an event already encoded and indexed by `prepareEvent`. */
  appendPrepared(sessionId: string, event: PreparedEvent): number {
    const r = this.stmt("INSERT INTO session_events (session_id, ts, type, payload_json) VALUES (?, ?, ?, ?)")
      .run(sessionId, event.ts, event.type, event.payload);
    const seq = Number(r.lastInsertRowid);
    if (event.toolName !== undefined) {
      this.stmt("INSERT INTO event_tool_names (seq, tool) VALUES (?, ?)").run(seq, event.toolName);
    }
    if (event.isPlan) this.stmt("UPDATE sessions SET plan_seq = ? WHERE id = ?").run(seq, sessionId);
    if (event.searchText !== undefined) {
      this.stmt("INSERT INTO search_index (text, kind, ref, seq) VALUES (?, 'session', ?, ?)")
        .run(event.searchText, sessionId, seq);
    }
    if (event.artifacts && event.artifacts.length > 0) {
      this.artifacts?.indexPrepared?.(sessionId, seq, event.artifacts);
    }
    return seq;
  }

  updateInit(seq: number, event: Extract<SessionEvent, { type: "init" }>): void {
    this.stmt("UPDATE session_events SET ts = ?, payload_json = ? WHERE seq = ? AND type = 'init'")
      .run(event.ts, encodePayload(JSON.stringify(event.payload)), seq);
  }
  /**
   * Drop everything this session recorded after `throughSeq` — the transcript half of a checkpoint
   * restore's conversation rewind.
   *
   * Called ONLY when the provider is being rewound to the same point in the same operation. A
   * transcript truncated on its own would be the exact lie `AGENT_CONVERSATION_REWIND` was written to
   * refuse: the turns would vanish from the reader's screen and stay in the model's context, to be
   * quoted back on the next message.
   *
   * All three tables `append` writes go together, or the deletion is a different kind of corruption
   * from the one it was fixing: the FTS index would keep quoting sentences from turns that no longer
   * exist, and the Library would keep listing files from them. `session_events` has no cascade to
   * either (`search_index` is a virtual table and so has no foreign keys at all; `artifacts` hangs off
   * the SESSION, not the event), so both are swept by seq here.
   *
   * `seen_seq` is clamped rather than left alone — it is the only write in this file that moves a read
   * mark BACKWARDS, and it has to: a mark past the end of a shortened transcript would leave the
   * session permanently claiming to be read up to an event nobody can open.
   *
   * Its own transaction, because the four statements are one fact. No caller holds an outer one: the
   * restore path has already finished its git work by the time it gets here.
   */
  truncate(sessionId: string, throughSeq: number): number {
    this.db.exec("BEGIN");
    try {
      const n = (this.db.prepare("SELECT COUNT(*) AS n FROM session_events WHERE session_id = ? AND seq > ?").get(sessionId, throughSeq) as { n: number }).n;
      this.db.prepare("DELETE FROM session_events WHERE session_id = ? AND seq > ?").run(sessionId, throughSeq);
      this.db.prepare("DELETE FROM search_index WHERE kind = 'session' AND ref = ? AND seq > ?").run(sessionId, throughSeq);
      this.db.prepare("DELETE FROM artifacts WHERE session_id = ? AND seq > ?").run(sessionId, throughSeq);
      // The row's own high-water marks, re-derived rather than assumed: `throughSeq` is a bound, and
      // the session's real last event may be older than it (seqs are global across sessions).
      const last = (this.db.prepare("SELECT COALESCE(MAX(seq), 0) AS m FROM session_events WHERE session_id = ?").get(sessionId) as { m: number }).m;
      this.db.prepare("UPDATE sessions SET last_event_seq = ?, seen_seq = MIN(seen_seq, ?), updated_at = ? WHERE id = ?").run(last, last, now(), sessionId);
      // A plan cut off with its turn gives way to the newest one left: the one search of the log for
      // it, on a write as rare as a restore.
      this.db.prepare(`UPDATE sessions SET plan_seq = ${PLAN_SEQ_SQL} WHERE id = ? AND plan_seq > ?`).run(sessionId, throughSeq);
      this.db.exec("COMMIT");
      return n;
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  /** Any persisted event at all — the authority behind the `sessions.setAgent` guard. */
  hasAny(sessionId: string): boolean {
    return !!this.db.prepare("SELECT 1 FROM session_events WHERE session_id = ? LIMIT 1").get(sessionId);
  }
  hasType(sessionId: string, type: SessionEvent["type"]): boolean {
    return !!this.db.prepare("SELECT 1 FROM session_events WHERE session_id = ? AND type = ? LIMIT 1").get(sessionId, type);
  }
  /** requestIds of every permission_request without a permission_response, oldest first. */
  findDanglingPermissions(sessionId: string): string[] {
    return this.openPermissionRequests(sessionId).map((r) => r.requestId);
  }
  /** Every permission_request without a permission_response, oldest first. */
  openPermissionRequests(sessionId: string): SessionEventPayload<"permission_request">[] {
    const rows = this.db.prepare("SELECT type, payload_json FROM session_events WHERE session_id = ? AND type IN ('permission_request', 'permission_response') ORDER BY seq").all(sessionId) as Pick<EventRow, "type" | "payload_json">[];
    const open = new Map<string, SessionEventPayload<"permission_request">>();
    for (const r of rows) {
      const payload = parsePayload(r.payload_json) as { requestId?: unknown } | undefined;
      if (typeof payload?.requestId !== "string") continue;
      if (r.type === "permission_request") open.set(payload.requestId, payload as SessionEventPayload<"permission_request">);
      else open.delete(payload.requestId);
    }
    return [...open.values()];
  }
  /** toolUseIds of every background task that started and never stopped, oldest first. */
  openBackgroundTasks(sessionId: string): string[] {
    const rows = this.db.prepare("SELECT payload_json FROM session_events WHERE session_id = ? AND type = 'background_task' ORDER BY seq").all(sessionId) as Pick<EventRow, "payload_json">[];
    const open = new Set<string>();
    for (const r of rows) {
      const payload = parsePayload(r.payload_json) as { toolUseId?: unknown; status?: unknown } | undefined;
      if (typeof payload?.toolUseId !== "string") continue;
      if (payload.status === "running") open.add(payload.toolUseId);
      else open.delete(payload.toolUseId);
    }
    return [...open];
  }
  /** The newest persisted event's timestamp, or null when the session has none. The last moment the
   *  log has evidence for — which is where a run interrupted by a crash is dated. */
  lastTs(sessionId: string): number | null {
    const r = this.db.prepare("SELECT ts FROM session_events WHERE session_id = ? ORDER BY seq DESC LIMIT 1").get(sessionId) as Pick<EventRow, "ts"> | undefined;
    return r ? r.ts : null;
  }
  /** The newest persisted event of any of `types`, or null — "what was it last doing", across the
   *  several kinds of event that say. Skips a row that fails schema validation by reading on past it. */
  lastOfTypes(sessionId: string, types: readonly SessionEvent["type"][]): SessionEvent | null {
    if (types.length === 0) return null;
    const newest = typedSeqs(sessionId, types, "DESC", 20);
    const rows = this.db.prepare(`SELECT * FROM session_events WHERE seq IN (${newest.sql}) ORDER BY seq DESC`).all(...newest.args) as EventRow[];
    for (const r of rows) {
      const payload = parsePayload(r.payload_json); if (payload === undefined) continue;
      const p = SessionEventSchema.safeParse({ type: r.type, ts: r.ts, payload });
      if (p.success) return p.data;
    }
    return null;
  }
  /**
   * Where each of a space's sessions left off: the first line of its newest reply, for a list of them
   * to say without opening any (`replyLine`). Null for a session that has not replied. One indexed
   * look per session (`session_events_session`), never a read of a transcript.
   */
  lastReplies(spaceId: string): { sessionId: string; lastReply: string | null }[] {
    const rows = this.db.prepare(`SELECT s.id AS session_id,
        (SELECT ev.payload_json FROM session_events ev WHERE ev.session_id = s.id AND ev.type = 'assistant_text' ORDER BY ev.seq DESC LIMIT 1) AS payload
      FROM sessions s WHERE s.space_id = ? AND ${VISIBLE}`).all(spaceId) as { session_id: string; payload: StoredPayload | null }[];
    return rows.map((r) => {
      const text = (parsePayload(r.payload) as { text?: unknown } | undefined)?.text;
      return { sessionId: r.session_id, lastReply: typeof text === "string" ? replyLine(text) : null };
    });
  }
  /**
   * For each of `sessionIds`, in one statement: its newest `assistant_text` (as `lastOfType` reads it)
   * and its newest event of any of `activity` (as `lastOfTypes` reads it). Each is one indexed look
   * back from the session's newest event. The rare activity row that fails validation is read again
   * by `lastOfTypes`, which reads on past it.
   */
  lastReportAndActivity(sessionIds: readonly string[], activity: readonly SessionEvent["type"][]): Map<string, { report: SessionEvent | null; activity: SessionEvent | null }> {
    const out = new Map<string, { report: SessionEvent | null; activity: SessionEvent | null }>();
    for (const id of sessionIds) out.set(id, { report: null, activity: null });
    if (sessionIds.length === 0) return out;
    const rows = this.db.prepare(`WITH ids(id) AS (SELECT value FROM json_each(?))
      SELECT 0 AS what, ids.id AS sid, ev.* FROM ids JOIN session_events ev
        ON ev.seq = (SELECT seq FROM session_events WHERE session_id = ids.id AND type = 'assistant_text' ORDER BY seq DESC LIMIT 1)
      UNION ALL
      SELECT 1 AS what, ids.id AS sid, ev.* FROM ids JOIN session_events ev
        ON ev.seq = (SELECT seq FROM session_events WHERE session_id = ids.id AND type IN (SELECT value FROM json_each(?)) ORDER BY seq DESC LIMIT 1)`)
      .all(JSON.stringify(sessionIds), JSON.stringify(activity)) as (EventRow & { what: number; sid: string })[];
    const parsed = (r: EventRow): SessionEvent | null => {
      const payload = parsePayload(r.payload_json); if (payload === undefined) return null;
      const p = SessionEventSchema.safeParse({ type: r.type, ts: r.ts, payload });
      return p.success ? p.data : null;
    };
    for (const r of rows) {
      const entry = out.get(r.sid)!;
      if (r.what === 0) entry.report = parsed(r);
      else entry.activity = parsed(r) ?? this.lastOfTypes(r.sid, activity);
    }
    return out;
  }
  /** Each session's newest plan as progress, read off its `plan_seq`: one indexed row per session. */
  latestPlanProgress(sessionIds: readonly string[]): Map<string, DelegatedProgress> {
    const progress = new Map<string, DelegatedProgress>();
    if (sessionIds.length === 0) return progress;
    const rows = this.db.prepare(`SELECT ev.* FROM sessions s JOIN session_events ev ON ev.seq = s.plan_seq
      WHERE s.id IN (SELECT value FROM json_each(?))`).all(JSON.stringify(sessionIds)) as EventRow[];
    for (const row of rows) {
      const event = SessionEventSchema.safeParse({ type: row.type, ts: row.ts, payload: parsePayload(row.payload_json) });
      const plan = event.success ? planProgressOf(event.data, row.seq) : undefined;
      if (plan) progress.set(row.session_id, plan);
    }
    return progress;
  }
  /** The newest persisted event of one type, or null. Skips rows that fail schema validation. */
  lastOfType(sessionId: string, type: SessionEvent["type"]): SessionEvent | null {
    const r = this.db.prepare("SELECT * FROM session_events WHERE session_id = ? AND type = ? ORDER BY seq DESC LIMIT 1")
      .get(sessionId, type) as EventRow | undefined;
    if (!r) return null;
    const payload = parsePayload(r.payload_json); if (payload === undefined) return null;
    const p = SessionEventSchema.safeParse({ type: r.type, ts: r.ts, payload });
    return p.success ? p.data : null;
  }

  /**
   * The session's SPOKEN transcript — user/assistant text only — up to `upToTs`, ascending (Plan 16
   * W3's fork context). The cut is by event timestamp against the checkpoint's `createdAt`: a turn
   * checkpoint is captured BEFORE its user_message event is minted, so that turn's events carry later
   * timestamps and fall on the far side — "up to the checkpoint" means up to but not including the
   * turn it fronted. An honest approximation (clock, not causality), and stated as one.
   */
  transcript(sessionId: string, upToTs: number): { role: "user" | "assistant"; text: string }[] {
    const rows = this.db.prepare(
      "SELECT type, payload_json FROM session_events WHERE session_id = ? AND ts <= ? AND type IN ('user_message', 'assistant_text') ORDER BY seq")
      .all(sessionId, upToTs) as Pick<EventRow, "type" | "payload_json">[];
    const out: { role: "user" | "assistant"; text: string }[] = [];
    for (const r of rows) {
      const text = (parsePayload(r.payload_json) as { text?: unknown } | undefined)?.text;
      if (typeof text !== "string" || text.trim() === "") continue;
      out.push({ role: r.type === "user_message" ? "user" : "assistant", text });
    }
    return out;
  }

  /**
   * Only events of `types`, oldest first, at most `limit` of them: the first `limit` after `afterSeq`
   * when it is given (reading forward a page at a time), else the session's LAST `limit` (what it has
   * been doing lately). What `session_read` pages through; a status or usage row is not part of
   * anything a reader asked for, so the filter is in the query rather than over a page of everything.
   * None past `throughSeq` when it is given.
   */
  listOfTypes(sessionId: string, types: readonly SessionEvent["type"][], opts: { afterSeq?: number; throughSeq?: number; limit: number }): StoredSessionEvent[] {
    if (types.length === 0 || opts.limit <= 0) return [];
    const page = opts.afterSeq !== undefined
      ? typedSeqs(sessionId, types, "ASC", opts.limit, { op: ">", seq: opts.afterSeq }, opts.throughSeq)
      : typedSeqs(sessionId, types, "DESC", opts.limit, undefined, opts.throughSeq);
    const rows = this.db.prepare(`SELECT * FROM session_events WHERE seq IN (${page.sql}) ORDER BY seq`).all(...page.args) as EventRow[];
    const out: StoredSessionEvent[] = [];
    for (const r of rows) {
      const payload = parsePayload(r.payload_json); if (payload === undefined) continue;
      const p = SessionEventSchema.safeParse({ type: r.type, ts: r.ts, payload });
      if (p.success) out.push({ seq: r.seq, sessionId, event: p.data });
    }
    return out;
  }

  /** Events with seq > afterSeq, ascending. Rows that fail schema validation (e.g. from an older build) are skipped. */
  listAfter(sessionId: string, afterSeq: number, limit: number): StoredSessionEvent[] {
    const rows = this.stmt("SELECT * FROM session_events WHERE session_id = ? AND seq > ? ORDER BY seq LIMIT ?").all(sessionId, afterSeq, limit) as EventRow[];
    const out: StoredSessionEvent[] = [];
    for (const r of rows) {
      const payload = parsePayload(r.payload_json); if (payload === undefined) continue;
      const p = SessionEventSchema.safeParse({ type: r.type, ts: r.ts, payload });
      if (p.success) out.push({ seq: r.seq, sessionId, event: p.data });
    }
    return out;
  }

  /**
   * The newest `limit` events before `beforeSeq`, oldest first — a transcript read from its end, a page
   * at a time (`sessions.events` with `beforeSeq`). With `types`, only those kinds.
   *
   * Two steps rather than one `ORDER BY seq DESC` read: find where the page starts, then read it
   * forward through `listAfter`/`listOfTypes`, so a row is decoded in exactly one place.
   */
  listBefore(sessionId: string, beforeSeq: number, limit: number, types?: readonly SessionEvent["type"][]): StoredSessionEvent[] {
    if (limit <= 0 || types?.length === 0) return [];
    const newest = types ? typedSeqs(sessionId, types, "DESC", limit, { op: "<", seq: beforeSeq }) : null;
    const first = (newest
      ? this.db.prepare(`SELECT seq FROM (${newest.sql}) ORDER BY seq DESC LIMIT 1 OFFSET ?`).get(...newest.args, limit - 1)
      : this.db.prepare("SELECT seq FROM session_events WHERE session_id = ? AND seq < ? ORDER BY seq DESC LIMIT 1 OFFSET ?").get(sessionId, beforeSeq, limit - 1)) as { seq: number } | undefined;
    // Fewer than `limit` before it: the page is everything from the start.
    const after = first ? first.seq - 1 : 0;
    const page = types ? this.listOfTypes(sessionId, types, { afterSeq: after, limit }) : this.listAfter(sessionId, after, limit);
    return page.filter((e) => e.seq < beforeSeq);
  }

  /**
   * The harness sub-agents the session started before `beforeSeq`, with what became of each, oldest
   * first (`sessions.harnessAgents`): its top-level `HARNESS_AGENT_TOOLS` calls, each one's result and
   * the `background_task` events naming it. Those are all the transcript reads an agent's row from.
   *
   * Each kind is read off its own range of `session_events_type`. A call's name is its
   * `event_tool_names` row when the payload is compressed, so only the few calls that match are
   * inflated. A result is found by seeking forward from its call to the first that names it: reading
   * every result after the first call to match them in one statement inflates the whole log's
   * results, about 100 ms on a 33,000-event lead against under a millisecond this way.
   */
  harnessLaunches(sessionId: string, beforeSeq: number): StoredSessionEvent[] {
    const calls = decoded(sessionId, this.db.prepare(`SELECT ev.* FROM session_events ev LEFT JOIN event_tool_names tn ON tn.seq = ev.seq
      WHERE ev.session_id = ? AND ev.type = 'tool_call' AND ev.seq < ?
        AND COALESCE(tn.tool, json_extract(${payloadSql("ev.payload_json")}, '$.name')) IN (SELECT value FROM json_each(?))
      ORDER BY ev.seq`).all(sessionId, beforeSeq, JSON.stringify(HARNESS_AGENT_TOOLS)) as EventRow[])
      // One a sub-agent made inside itself is that sub-agent's, not the session's.
      .filter((e) => e.event.type === "tool_call" && !e.event.payload.parentToolUseId);
    if (calls.length === 0) return [];
    const idOf = (e: StoredSessionEvent) => (e.event.payload as { toolUseId: string }).toolUseId;
    const result = this.db.prepare(`SELECT * FROM session_events WHERE session_id = ? AND type = 'tool_result' AND seq > ?
      AND json_extract(${payloadSql("payload_json")}, '$.toolUseId') = ? ORDER BY seq LIMIT 1`);
    const results = calls.flatMap((c) => decoded(sessionId, result.all(sessionId, c.seq, idOf(c)) as EventRow[]));
    const background = decoded(sessionId, this.db.prepare(`SELECT * FROM session_events WHERE session_id = ? AND type = 'background_task' AND seq > ?
      AND json_extract(${payloadSql("payload_json")}, '$.toolUseId') IN (SELECT value FROM json_each(?)) ORDER BY seq`)
      .all(sessionId, calls[0]!.seq, JSON.stringify(calls.map(idOf))) as EventRow[]);
    return [...calls, ...results, ...background].sort((a, b) => a.seq - b.seq);
  }
}

/** Rows as events, the ones that fail schema validation (e.g. from an older build) skipped. */
function decoded(sessionId: string, rows: readonly EventRow[]): StoredSessionEvent[] {
  const out: StoredSessionEvent[] = [];
  for (const r of rows) {
    const payload = parsePayload(r.payload_json); if (payload === undefined) continue;
    const p = SessionEventSchema.safeParse({ type: r.type, ts: r.ts, payload });
    if (p.success) out.push({ seq: r.seq, sessionId, event: p.data });
  }
  return out;
}
