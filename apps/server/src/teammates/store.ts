import { TeamAccessModeSchema, TeammateIconSchema, TeammatePermissionModeSchema, failureReason, newId, openedPrUrls, SHELL_TOOL_NAMES, sessionOutcome, teammateHandle, teammateIconFromSeed, type AgentKind, type OutcomeEvent, type SessionOutcome, type SessionStatus, type TeamAccessMode, type TeammateIcon, type TeammatePermissionMode } from "@realm/contracts";
import type { Db } from "../db/database";
import { decodePayload, payloadSql, type StoredPayload } from "../store/event-payload";
import { now } from "../store/rows";

const PAYLOAD = payloadSql("payload_json");
/** Whether a tool name is a shell by `sessionOutcome`'s rule, which reads `mcp__x__Bash` as `Bash`. */
const SHELL_NAME_SQL = `(${[...SHELL_TOOL_NAMES].map((n) => `tn.tool = '${n}' OR tn.tool GLOB '*__${n}'`).join(" OR ")})`;
/** The SQL `LIKE '%gh pr %' OR LIKE '%gh release create%'` a text call is matched with, which ignores ASCII case. */
const likeGh = (text: string): boolean => {
  const lower = text.replace(/[A-Z]/g, (c) => c.toLowerCase());
  return lower.includes("gh pr ") || lower.includes("gh release create");
};
/** The most of a session's calls, or of its results, `outcomes` reads between two turns of the event loop. */
export const SLICE_ROWS = 256;
/** How long one of those reads aims to take. Off a cold disk a row can take milliseconds, so the reads
 *  get shorter until they fit, and longer again once they are quick. */
const SLICE_MS = 10;
const MIN_SLICE_ROWS = 4;
/** Lets the server answer whatever came in while `outcomes` read. */
const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

/** A teammate as stored: everything but the derived state, which the service reads off its sessions. */
export type TeammateRow = {
  id: string; spaceId: string; handle: string; name: string; brief: string; icon: TeammateIcon;
  agentKind: AgentKind; model: string | null; effort: string | null; permissionMode: TeammatePermissionMode;
  /** Null: the space's own folder. */
  folder: string | null;
  lead: boolean; group: string | null; sortOrder: number; archived: boolean; homeSessionId: string | null;
  /** Null: TEAMMATE_HOME_COMPACT_WINDOW. */
  compactWindow: number | null;
  createdAt: number; updatedAt: number;
};

type Raw = {
  id: string; space_id: string; handle: string | null; name: string; brief: string; icon_json: string | null; realmite_json: string;
  agent_kind: AgentKind; model: string | null; effort: string | null; permission_mode: string; folder: string | null;
  is_lead: number; group_name: string | null; sort_order: number; archived: number; home_session_id: string | null;
  compact_window: number | null; created_at: number; updated_at: number;
};

/** The seed the first Teams rolled a role's Realmite from: its spec's own, else the role's id. */
function realmiteSeed(r: Pick<Raw, "id" | "realmite_json">): string {
  try {
    const seed = (JSON.parse(r.realmite_json) as { seed?: unknown }).seed;
    return typeof seed === "string" && seed ? seed : r.id;
  } catch { return r.id; }
}

function iconOf(r: Raw): TeammateIcon {
  if (r.icon_json) {
    try {
      const parsed = TeammateIconSchema.safeParse(JSON.parse(r.icon_json));
      if (parsed.success) return parsed.data;
    } catch { /* rolled below */ }
  }
  return teammateIconFromSeed(realmiteSeed(r));
}

const toRow = (r: Raw): TeammateRow => ({
  id: r.id, spaceId: r.space_id, handle: r.handle ?? teammateHandle(r.name), name: r.name, brief: r.brief, icon: iconOf(r),
  agentKind: r.agent_kind, model: r.model, effort: r.effort,
  // The first Teams knew three modes, all of which a teammate has; anything else reads as asking.
  permissionMode: TeammatePermissionModeSchema.safeParse(r.permission_mode).data ?? "default",
  folder: r.folder, lead: r.is_lead === 1, group: r.group_name, sortOrder: r.sort_order, archived: r.archived === 1,
  homeSessionId: r.home_session_id, compactWindow: r.compact_window, createdAt: r.created_at, updatedAt: r.updated_at,
});

export type TeammateInsert = Omit<TeammateRow, "id" | "sortOrder" | "archived" | "homeSessionId" | "compactWindow" | "createdAt" | "updatedAt">
  & { compactWindow?: number | null };
export type TeammatePatch = Partial<Omit<TeammateRow, "id" | "spaceId" | "createdAt" | "updatedAt">>;

/** A session of a teammate's, as the Team list and its page read it: the columns, never the transcript. */
export type TeammateSessionRow = {
  id: string; teammateId: string; home: boolean; title: string; status: SessionStatus;
  dispatchedBy: string | null; askedBy: string | null; unread: boolean; activityAt: number; updatedAt: number;
};

/**
 * Teammates, in the `team_roles` table the first Teams made. Rows only: which change is allowed is the
 * service's. Columns the old roles used and teammates do not (skills, budgets) are left as they are, and
 * a new teammate writes their defaults. A teammate's clock is a `schedules` row tagged with its id, as a
 * role's was.
 */
export class TeammatesStore {
  constructor(private db: Db, private clock: () => number = now) {}

  list(spaceId: string, archived = false): TeammateRow[] {
    return (this.db.prepare("SELECT * FROM team_roles WHERE space_id = ? AND archived = ? ORDER BY is_lead DESC, sort_order, created_at")
      .all(spaceId, archived ? 1 : 0) as Raw[]).map(toRow);
  }

  get(id: string): TeammateRow | null {
    const r = this.db.prepare("SELECT * FROM team_roles WHERE id = ?").get(id) as Raw | undefined;
    return r ? toRow(r) : null;
  }

  byHandle(spaceId: string, handle: string): TeammateRow | null {
    const r = this.db.prepare("SELECT * FROM team_roles WHERE space_id = ? AND archived = 0 AND handle = ?").get(spaceId, handle) as Raw | undefined;
    return r ? toRow(r) : null;
  }

  lead(spaceId: string): TeammateRow | null {
    const r = this.db.prepare("SELECT * FROM team_roles WHERE space_id = ? AND archived = 0 AND is_lead = 1").get(spaceId) as Raw | undefined;
    return r ? toRow(r) : null;
  }

  /** Whether the space has a teammate who is not archived — what puts the team tools in its sessions. */
  hasAny(spaceId: string): boolean {
    return this.db.prepare("SELECT 1 FROM team_roles WHERE space_id = ? AND archived = 0 LIMIT 1").get(spaceId) !== undefined;
  }

  /** The teammate whose home session this is, if it is one. */
  byHomeSession(sessionId: string): TeammateRow | null {
    const r = this.db.prepare("SELECT * FROM team_roles WHERE home_session_id = ?").get(sessionId) as Raw | undefined;
    return r ? toRow(r) : null;
  }

  /** `handle`, or the first of `handle-2`, `handle-3`… no other teammate in the space holds. */
  freeHandle(spaceId: string, handle: string, exceptId: string | null = null): string {
    const taken = new Set((this.db.prepare("SELECT handle FROM team_roles WHERE space_id = ? AND handle IS NOT NULL AND id IS NOT ?")
      .all(spaceId, exceptId) as { handle: string }[]).map((r) => r.handle));
    if (!taken.has(handle)) return handle;
    for (let n = 2; ; n++) {
      const next = `${handle.slice(0, 40 - String(n).length - 1)}-${n}`;
      if (!taken.has(next)) return next;
    }
  }

  /** The space's Team access mode, or null when its teammates are set one by one. */
  access(spaceId: string): TeamAccessMode | null {
    const r = this.db.prepare("SELECT mode FROM space_team_access WHERE space_id = ?").get(spaceId) as { mode: string } | undefined;
    return r ? TeamAccessModeSchema.safeParse(r.mode).data ?? null : null;
  }

  setAccess(spaceId: string, mode: TeamAccessMode | null): void {
    if (mode === null) this.db.prepare("DELETE FROM space_team_access WHERE space_id = ?").run(spaceId);
    else this.db.prepare("INSERT INTO space_team_access (space_id, mode, set_at) VALUES (?, ?, ?) ON CONFLICT(space_id) DO UPDATE SET mode = excluded.mode, set_at = excluded.set_at")
      .run(spaceId, mode, this.clock());
  }

  create(input: TeammateInsert): TeammateRow {
    const id = newId(); const t = this.clock();
    const order = (this.db.prepare("SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM team_roles WHERE space_id = ?").get(input.spaceId) as { n: number }).n;
    this.db.prepare(`INSERT INTO team_roles (id, space_id, name, brief, realmite_json, template, agent_kind, model, effort, permission_mode,
        handle, icon_json, folder, is_lead, group_name, sort_order, compact_window, created_at, updated_at)
      VALUES (?, ?, ?, ?, '{}', NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, input.spaceId, input.name, input.brief, input.agentKind, input.model, input.effort, input.permissionMode,
        input.handle, JSON.stringify(input.icon), input.folder, input.lead ? 1 : 0, input.group, order, input.compactWindow ?? null, t, t);
    return this.get(id)!;
  }

  update(id: string, p: TeammatePatch): TeammateRow | null {
    const sets: string[] = []; const vals: (string | number | null)[] = [];
    const put = (col: string, v: string | number | null) => { sets.push(`${col} = ?`); vals.push(v); };
    if (p.handle !== undefined) put("handle", p.handle);
    if (p.name !== undefined) put("name", p.name);
    if (p.brief !== undefined) put("brief", p.brief);
    if (p.icon !== undefined) put("icon_json", JSON.stringify(p.icon));
    if (p.agentKind !== undefined) put("agent_kind", p.agentKind);
    if (p.model !== undefined) put("model", p.model);
    if (p.effort !== undefined) put("effort", p.effort);
    if (p.permissionMode !== undefined) put("permission_mode", p.permissionMode);
    if (p.folder !== undefined) put("folder", p.folder);
    if (p.lead !== undefined) put("is_lead", p.lead ? 1 : 0);
    if (p.group !== undefined) put("group_name", p.group);
    if (p.sortOrder !== undefined) put("sort_order", p.sortOrder);
    if (p.archived !== undefined) put("archived", p.archived ? 1 : 0);
    if (p.homeSessionId !== undefined) put("home_session_id", p.homeSessionId);
    if (p.compactWindow !== undefined) put("compact_window", p.compactWindow);
    if (sets.length === 0) return this.get(id);
    put("updated_at", this.clock());
    vals.push(id);
    this.db.prepare(`UPDATE team_roles SET ${sets.join(", ")} WHERE id = ?`).run(...vals);
    return this.get(id);
  }

  /** Gone for good — only a teammate whose making was refused half way, before it had a session. */
  remove(id: string): void {
    this.db.prepare("DELETE FROM team_roles WHERE id = ?").run(id);
  }

  /** Make `id` the space's one Lead, or clear the Lead with null. */
  setLead(spaceId: string, id: string | null): void {
    const t = this.clock();
    this.db.exec("BEGIN");
    try {
      this.db.prepare("UPDATE team_roles SET is_lead = 0, updated_at = ? WHERE space_id = ? AND is_lead = 1 AND id IS NOT ?").run(t, spaceId, id);
      if (id) this.db.prepare("UPDATE team_roles SET is_lead = 1, updated_at = ? WHERE id = ? AND space_id = ?").run(t, id, spaceId);
      this.db.exec("COMMIT");
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  reorder(spaceId: string, order: readonly { id: string; group: string | null }[]): void {
    const t = this.clock();
    const write = this.db.prepare("UPDATE team_roles SET sort_order = ?, group_name = ?, updated_at = ? WHERE id = ? AND space_id = ?");
    this.db.exec("BEGIN");
    try {
      order.forEach((o, i) => write.run(i, o.group, t, o.id, spaceId));
      this.db.exec("COMMIT");
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  /**
   * The roles the first Teams made, given what a teammate needs that they lacked: a handle from the
   * name, unique in the space, and an icon rolled from the Realmite's seed, so a role keeps the same
   * face on every boot. Only rows that have no handle yet — every teammate is made with one — so each
   * role is brought through once; returns how many it filled.
   *
   * Each comes through in Full access. Its column said Plan, Ask or Accept edits, but every run a role
   * made went in Full access whatever it said (the first Teams' `runPermissionMode` in runs/service.ts),
   * and a teammate's clock runs in the teammate's mode: carrying the column over would park the 9am
   * work on its first permission prompt with nobody there. A teammate made since takes the space's default.
   */
  backfill(): number {
    const rows = this.db.prepare("SELECT * FROM team_roles WHERE handle IS NULL ORDER BY created_at").all() as Raw[];
    for (const r of rows) {
      const handle = this.freeHandle(r.space_id, teammateHandle(r.name), r.id);
      this.db.prepare("UPDATE team_roles SET handle = ?, icon_json = ?, permission_mode = 'bypassPermissions' WHERE id = ?")
        .run(handle, JSON.stringify(teammateIconFromSeed(realmiteSeed(r))), r.id);
    }
    return rows.length;
  }

  /** The session is no longer its teammate's chat — it stays among the teammate's sessions. */
  unhome(sessionId: string): void {
    this.db.prepare("UPDATE sessions SET teammate_home = 0 WHERE id = ?").run(sessionId);
  }

  /** Every session of the space's teammates — homes and the sessions they started — newest first. */
  sessions(spaceId: string): TeammateSessionRow[] {
    return (this.db.prepare(`SELECT id, teammate_id, teammate_home, title, status, dispatched_by_session_id, asked_by_session_id,
        last_event_seq, seen_seq, activity_at, updated_at
      FROM sessions WHERE space_id = ? AND teammate_id IS NOT NULL ORDER BY activity_at DESC`).all(spaceId) as {
        id: string; teammate_id: string; teammate_home: number; title: string; status: SessionStatus; dispatched_by_session_id: string | null;
        asked_by_session_id: string | null; last_event_seq: number; seen_seq: number; activity_at: number; updated_at: number }[])
      .map((r) => ({
        id: r.id, teammateId: r.teammate_id, home: r.teammate_home === 1, title: r.title, status: r.status,
        dispatchedBy: r.dispatched_by_session_id, askedBy: r.asked_by_session_id,
        // A teammate's sessions are made for the person to read, so one never opened is unread too.
        unread: r.seen_seq < r.last_event_seq, activityAt: r.activity_at, updatedAt: r.updated_at,
      }));
  }

  /** Each finished session's outcome as `outcomes` last read it, with the session's status and newest
   *  event seq then. Seqs are never reused, so a new event or a rewind both change the newest, and
   *  the events up to it stay as they were. */
  private remembered = new Map<string, { status: SessionStatus; lastSeq: number; outcome: SessionOutcome | null }>();
  /** The reads under way, so two calls asking for one session at once share its read. */
  private reading = new Map<string, { status: SessionStatus; lastSeq: number; done: Promise<SessionOutcome | null> }>();
  /** How many events the next slice of a read covers, from how long the last one took. */
  private sliceRows = SLICE_ROWS;

  /**
   * What each of these finished sessions produced, by id: the error its last turn ended on for one
   * whose status is `error`, else what its `gh` commands did (`sessionOutcome`). Only the calls that
   * could be one are read: a shell call running `gh pr` or `gh release create`, and the result that
   * answers each, found by seeking forward from the call. A compressed call's name comes from
   * `event_tool_names`, so the session's other compressed calls are never inflated.
   *
   * A session's outcome is remembered until its status or its log changes, so asking again costs a
   * lookup, and a call that never got an answer is searched for once, not on every refresh.
   *
   * A first read of a large home takes seconds, so it goes `SLICE_ROWS` events at a time and lets the
   * server answer other requests in between.
   */
  async outcomes(sessions: readonly { id: string; status: SessionStatus }[]): Promise<Map<string, SessionOutcome>> {
    const out = new Map<string, SessionOutcome>();
    if (sessions.length === 0) return out;
    for (const s of sessions) {
      const outcome = await this.outcomeOf(s.id, s.status);
      if (outcome) out.set(s.id, outcome);
    }
    // Forget the sessions that were deleted since.
    const gone = this.db.prepare("SELECT value AS id FROM json_each(?) WHERE value NOT IN (SELECT id FROM sessions)")
      .all(JSON.stringify([...this.remembered.keys()])) as { id: string }[];
    for (const g of gone) this.remembered.delete(g.id);
    return out;
  }

  private newestSeq(sessionId: string): number {
    return (this.db.prepare("SELECT COALESCE(MAX(seq), 0) AS seq FROM session_events WHERE session_id = ?").get(sessionId) as { seq: number }).seq;
  }

  private async outcomeOf(sessionId: string, status: SessionStatus): Promise<SessionOutcome | null> {
    const lastSeq = this.newestSeq(sessionId);
    const kept = this.remembered.get(sessionId);
    if (kept?.status === status && kept.lastSeq === lastSeq) return kept.outcome;
    const under = this.reading.get(sessionId);
    if (under?.status === status && under.lastSeq === lastSeq) return under.done;
    const read = { status, lastSeq, done: this.outcome(sessionId, status, lastSeq) };
    this.reading.set(sessionId, read);
    try {
      // Kept under the newest seq the read started from, and read no further than it: a session that
      // got events, was rewound or was deleted while the read waited has another newest by then, so
      // it is read again next time.
      const outcome = await read.done;
      this.remembered.set(sessionId, { status, lastSeq, outcome });
      return outcome;
    } finally {
      if (this.reading.get(sessionId) === read) this.reading.delete(sessionId);
    }
  }

  /** The outcome from the session's events up to `lastSeq`. */
  private async outcome(sessionId: string, status: SessionStatus, lastSeq: number): Promise<SessionOutcome | null> {
    if (status === "error") {
      const e = this.db.prepare(`SELECT ${PAYLOAD} AS payload_json FROM session_events WHERE session_id = ? AND type = 'error' AND seq <= ? ORDER BY seq DESC LIMIT 1`)
        .get(sessionId, lastSeq) as { payload_json: string } | undefined;
      const message = e ? (JSON.parse(e.payload_json) as { message?: string }).message ?? "" : "";
      return { kind: "failed", reason: failureReason(message) };
    }
    return sessionOutcome(await this.ghEvents(sessionId, 0, lastSeq, () => true));
  }

  /** The pull requests each session is known to have opened, and how far its log has been read for them. */
  private opened = new Map<string, { upTo: number; urls: string[] }>();

  /**
   * The addresses of the pull requests a session opened with `gh pr create`, oldest first. Its log is read
   * once: asking again reads only what was written since, from the first create still waiting for its
   * answer while the session works.
   */
  async openedPrs(sessionId: string, status: SessionStatus): Promise<string[]> {
    const lastSeq = this.newestSeq(sessionId);
    const kept = this.opened.get(sessionId) ?? { upTo: 0, urls: [] };
    if (lastSeq <= kept.upTo) return kept.urls;
    const events = await this.ghEvents(sessionId, kept.upTo, lastSeq, (command) => command.includes("gh pr create"));
    const answered = new Set(events.flatMap((e) => (e.type === "tool_result" ? [e.payload.toolUseId] : [])));
    const waiting = status === "running" || status === "waiting_permission"
      ? events.find((e) => e.type === "tool_call" && !answered.has(e.payload.toolUseId)) : undefined;
    const urls = [...new Set([...kept.urls, ...openedPrUrls(events)])];
    this.opened.set(sessionId, { upTo: waiting ? waiting.seq - 1 : lastSeq, urls });
    return urls;
  }

  /** The session's shell calls that ran `gh` on a pull request or a release, whose text `wanted` takes, and
   *  the result that answered each, in the order they were written, after `after` and up to `lastSeq`. */
  private async ghEvents(sessionId: string, after: number, lastSeq: number, wanted: (text: string) => boolean): Promise<(OutcomeEvent & { seq: number })[]> {
    // A text call is matched in SQL. A compressed one is matched on its `event_tool_names` name first,
    // so a call that is not a shell is never inflated, and a shell's is inflated once, here.
    const callsIn = this.db.prepare(`SELECT ev.seq, ev.payload_json FROM session_events ev LEFT JOIN event_tool_names tn ON tn.seq = ev.seq
      WHERE ev.session_id = ? AND ev.type = 'tool_call' AND ev.seq > ? AND ev.seq <= ? AND CASE WHEN typeof(ev.payload_json) = 'blob' THEN tn.tool IS NULL OR ${SHELL_NAME_SQL}
        ELSE ev.payload_json LIKE '%gh pr %' OR ev.payload_json LIKE '%gh release create%' END
      ORDER BY ev.seq`);
    const calls: { seq: number; text: string }[] = [];
    for await (const [from, to] of this.slices(sessionId, "tool_call", after, lastSeq)) {
      for (const c of callsIn.all(sessionId, from, to) as { seq: number; payload_json: StoredPayload }[]) {
        if (typeof c.payload_json === "string") { if (wanted(c.payload_json)) calls.push({ seq: c.seq, text: c.payload_json }); continue; }
        // One that does not inflate is skipped, as `realm_event_payload` skips it.
        let text: string;
        try { text = decodePayload(c.payload_json); } catch { continue; }
        if (likeGh(text) && wanted(text)) calls.push({ seq: c.seq, text });
      }
    }
    if (calls.length === 0) return [];
    const answer = this.db.prepare(`SELECT seq, ${PAYLOAD} AS payload_json FROM session_events
      WHERE session_id = ? AND type = 'tool_result' AND seq > ? AND seq <= ? AND json_extract(${PAYLOAD}, '$.toolUseId') = ? ORDER BY seq LIMIT 1`);
    const events: (OutcomeEvent & { seq: number })[] = [];
    for (const c of calls) {
      const call = JSON.parse(c.text) as Extract<OutcomeEvent, { type: "tool_call" }>["payload"];
      events.push({ seq: c.seq, type: "tool_call", payload: call });
      for await (const [from, to] of this.slices(sessionId, "tool_result", c.seq, lastSeq)) {
        const r = answer.get(sessionId, from, to, call.toolUseId) as { seq: number; payload_json: string } | undefined;
        if (r) { events.push({ seq: r.seq, type: "tool_result", payload: JSON.parse(r.payload_json) }); break; }
      }
    }
    return events.sort((a, b) => a.seq - b.seq);
  }

  /** The session's events of `type` after `after` and up to `upTo`, as seq ranges of `sliceRows` events
   *  each, with a turn of the event loop before each. */
  private async *slices(sessionId: string, type: string, after: number, upTo: number): AsyncGenerator<[number, number]> {
    const end = this.db.prepare(`SELECT seq FROM session_events WHERE session_id = ? AND type = ? AND seq > ? AND seq <= ?
      ORDER BY seq LIMIT 1 OFFSET ?`);
    for (let from = after; from < upTo;) {
      await breathe();
      const started = performance.now();
      const to = (end.get(sessionId, type, from, upTo, this.sliceRows - 1) as { seq: number } | undefined)?.seq ?? upTo;
      yield [from, to];
      const took = performance.now() - started;
      this.sliceRows = Math.max(MIN_SLICE_ROWS, Math.min(SLICE_ROWS, this.sliceRows * 2, Math.round(this.sliceRows * SLICE_MS / took)));
      from = to;
    }
  }
}
