import { basename } from "node:path";
import {
  AGENT_META, USAGE_BUDGET_KEY, USAGE_RECORDS_TOP, USAGE_REPORTING, canonicalModelKey, codexRateCardPrice, dayKey, parseUsageBudget,
  skillUseName, thresholdsCrossed, totalTokens, usageDeltas, usageSampleFromPayload, usageStreaks,
  type AgentKind, type ModelInfo, type Session, type SessionEvent, type UsageBucketKind,
  type TeammateHeavyTurn, type TeammateUsage, type TeammateWaker, type UsageBudget, type UsageDay, type UsageRecords, type UsageSample, type UsageSummary,
} from "@realm/contracts";
import { hasColumn, type Db } from "../db/database";
import type { SettingsStore } from "../store/settings";
import { parsePayload, payloadSql, type StoredPayload } from "../store/event-payload";
import { CodexRolloutReader, summarizeOutside } from "./outside";
import { LOCAL_HOST_ID, aggregateUsage, modelKey, sliceSession, turnDurations, type PriceLookup, type SessionFacts, type StatusSample } from "./aggregate";
import { joinedTurn, needsPrices, teammateUsage, wakeText, wakerOf, type HeavyTurnAt, type TeammateSessionUsage, type WakeMessage } from "./teammates";

/**
 * The Settings → Usage tab's server half: read the range, price it, answer the whole page at once.
 *
 * Everything expensive is bounded by v21's partial index on `session_events(ts) WHERE type='usage'`.
 * The one query that deliberately reads OUTSIDE the range is `samplesFor`: a cumulative series'
 * first in-range delta is a difference against the event before the window, so the session's whole
 * usage history is loaded and the WINDOW is applied to the deltas, never to the events. Applying it
 * to the events instead would bill the reader, on every range change, for everything the session had
 * already spent before the window opened.
 */

type Row = Record<string, unknown>;
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** What makes a day a day of use, and which local day an event falls on — written once, because the
 *  calendar (`activeDays`) and the streak (`records`) have to agree about both. A streak that counted
 *  a day the grid beside it shows as empty would be a contradiction on one screen. */
const VISIBLE_EVENTS = `(SELECT ev.* FROM session_events ev JOIN sessions s ON s.id = ev.session_id WHERE s.status != 'importing')`;
const USED = "type = 'user_message'";
const LOCAL_DAY = "date(ts / 1000, 'unixepoch', 'localtime')";
/** An event's payload as JSON text for `json_extract`, whether it is stored plain or compressed (v56).
 *  A compressed tool call's name is read from `event_tool_names`, which spares inflating it. */
const PAYLOAD = payloadSql("payload_json");
const EV_PAYLOAD = payloadSql("ev.payload_json");

/** How many `usage` events before a range are read with it. One is the baseline a running total is
 *  differenced against; the rest let a late restatement of an earlier turn be recognised as one. */
const SAMPLES_BEFORE = 20;
/** Where each session's samples start for a range: `SAMPLES_BEFORE` events before it, or its first.
 *  Read from the session's newest usage event back, so it costs what the range holds, not the session. */
const FIRST_SAMPLE = `WITH first(id, seq) AS MATERIALIZED (
          SELECT ids.value, COALESCE((SELECT p.seq FROM session_events p WHERE p.session_id = ids.value AND p.type = 'usage' AND p.ts < ?
            ORDER BY p.seq DESC LIMIT 1 OFFSET ${SAMPLES_BEFORE - 1}), 0) FROM json_each(?) ids)`;

/** How long a run of message reads may hold the server before it lets something else in. */
const WAKE_SLICE_MS = 10;
const breathe = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
/** How many messages' senders are remembered, about a megabyte of them. */
const WAKERS_KEPT = 20_000;

export type UsageDeps = {
  db: Db;
  settings: SettingsStore;
  /** The public price catalog (`ModelCatalogService`). Never throws — an unreachable catalog answers
   *  from cache, or with `[]`, and the page simply shows no estimate. */
  catalog: { list(opts?: { force?: boolean }): Promise<ModelInfo[]> };
  /** The feed hook for budget thresholds. Optional so the service is testable without one. */
  notifications?: { budgetCrossed(input: { threshold: number; spendUsd: number; budgetUsd: number; monthKey: string }): void };
  /** Where Codex writes its rollouts, for Codex run outside Realm. Null reads none (tests, a home
   *  with no Codex). */
  codexHome?: string | null;
  now?: () => number;
};

export class UsageService {
  private readonly now: () => number;
  private readonly rollouts: CodexRolloutReader | null;
  constructor(private d: UsageDeps) {
    this.now = d.now ?? Date.now;
    this.rollouts = d.codexHome ? new CodexRolloutReader(d.codexHome) : null;
  }

  budget(): UsageBudget { return parseUsageBudget(this.d.settings.get(USAGE_BUDGET_KEY)); }

  setBudget(input: UsageBudget): UsageBudget {
    const next = parseUsageBudget(input);
    this.d.settings.set(USAGE_BUDGET_KEY, next);
    return next;
  }

  /* ── the page ───────────────────────────────────────────────────────────── */

  async summary(p: { from: number; to: number; bucket: UsageBucketKind; spaceId: string | null; profileId: string | null }): Promise<UsageSummary> {
    const sessions = this.sessionFacts(p);
    const priceFor = await this.priceLookup();
    const monthStart = startOfMonth(this.now());
    // The budget meter is a MONTHLY fact and must not move when the chart's range does — so its spend
    // is computed over the calendar month regardless of `p.from`/`p.to`. A reader who narrows the
    // chart to yesterday has not spent less this month.
    const monthSpend = this.monthSpend(monthStart, priceFor);
    const budget = this.budget();

    const elapsed = this.now() - monthStart;
    const monthLength = startOfNextMonth(monthStart) - monthStart;
    // A projection off the first few hours of a month is a division by nearly nothing and prints an
    // absurd number; below a day's elapsed time the page shows no projection rather than a bad one.
    const projectedUsd = elapsed >= 24 * 60 * 60 * 1000 ? (monthSpend / elapsed) * monthLength : null;

    return aggregateUsage({
      sessions, from: p.from, to: p.to, bucket: p.bucket, priceFor,
      activity: this.activity(p),
      budget: { budget, monthSpendUsd: monthSpend, monthStart, projectedUsd },
      outside: p.spaceId || p.profileId ? null : await this.outside(p, priceFor),
    });
  }

  /** Codex run outside Realm in range, beside Realm's figures (`UsageOutside`). */
  private async outside(p: { from: number; to: number; bucket: UsageBucketKind }, priceFor: PriceLookup): Promise<UsageSummary["outside"]> {
    if (!this.rollouts) return null;
    const realmThreads = new Set((this.d.db.prepare(
      "SELECT provider_session_id AS id FROM sessions WHERE agent_kind = 'codex' AND provider_session_id IS NOT NULL",
    ).all() as Row[]).map((r) => str(r.id)));
    return summarizeOutside({
      rollouts: await this.rollouts.since(p.from), realmThreads,
      from: p.from, to: p.to, bucket: p.bucket, priceFor: (model) => priceFor(model, "codex"),
    });
  }

  /**
   * Days Realm was used, over the calendar's window — one row per LOCAL day that saw at least one
   * sent message, with how many.
   *
   * Not a slice of `summary`. The summary's per-bucket series carries money and tokens only, on
   * purpose (a session spans buckets, so counting it in each would double-count it), and money and
   * tokens are exactly what nine of the eleven engines never report. "Did I use Realm that day" has
   * to be answerable for a Cursor session too, so the measure is a message sent — which every engine
   * has, because Realm itself wrote the row.
   *
   * Grouped by SQLite's own `localtime`, which is this machine's zone. Realm is a local app: the
   * calendar being drawn is the calendar of the Mac the events happened on, and there is no second
   * zone for the two to disagree about.
   *
   * Days with nothing are absent rather than zero-filled — the client builds the grid from the range
   * (`dayRange`) so an empty week is a visible gap rather than a compressed axis, and shipping a
   * year of zeroes over the wire to say the same thing would be 365 rows of nothing.
   */
  activeDays(p: { from: number; to: number }): UsageDay[] {
    const rows = this.d.db.prepare(`
      SELECT ${LOCAL_DAY} AS day,
             COUNT(*) AS messages,
             COUNT(DISTINCT session_id) AS sessions
        FROM ${VISIBLE_EVENTS}
       WHERE ${USED} AND ts BETWEEN ? AND ?
       GROUP BY day
       ORDER BY day
    `).all(p.from, p.to) as Row[];
    return rows.map((r) => ({ day: str(r.day), messages: num(r.messages), sessions: num(r.sessions) }));
  }

  /* ── the page about you ─────────────────────────────────────────────────── */

  /**
   * Everything the page about you counts, over all of time and every space — what each figure can
   * and cannot claim is written down on `UsageRecordsSchema`.
   *
   * Every number is a different reading of rows this service already reads for the Usage tab, by
   * the same rules: tokens are `usageDeltas` (so a running total is never summed), days are the
   * calendar's own (`USED`, `LOCAL_DAY`), and tools are the Activity card's query without its range.
   */
  records(): UsageRecords {
    const { tokens, peakDay } = this.lifetimeTokens();
    return {
      tokens, peakDay,
      unmeasuredSessions: this.unmeasuredSessions(),
      longestTurn: this.longestTurn(),
      streak: usageStreaks(this.activeDayKeys(), dayKey(this.now())),
      models: this.topModels(),
      efforts: this.topEfforts(),
      skills: this.topSkills(),
      tools: this.topTools("1 = 1", [], USAGE_RECORDS_TOP),
    };
  }

  /** Every token any session reported, and the local day that saw the most. */
  private lifetimeTokens(): Pick<UsageRecords, "tokens" | "peakDay"> {
    const ids = (this.d.db.prepare("SELECT DISTINCT session_id AS id FROM session_events WHERE type = 'usage'")
      .all() as Row[]).map((r) => str(r.id));
    const meta = this.sessionMeta(ids);
    let input = 0, output = 0;
    const byDay = new Map<string, number>();
    for (const [id, samples] of this.samplesFor(ids)) {
      const kind = meta.get(id)?.agentKind;
      const reporting = kind ? USAGE_REPORTING[kind] : undefined;
      if (!reporting) continue; // a kind this build has never heard of reports nothing it can read
      for (const d of usageDeltas(samples, reporting.series)) {
        // Everything the model was sent, cached or not: a cache read is still a token processed.
        input += d.inputTokens + d.cacheReadTokens + d.cacheWriteTokens; output += d.outputTokens;
        const day = dayKey(d.ts);
        byDay.set(day, (byDay.get(day) ?? 0) + totalTokens(d));
      }
    }
    let peakDay: UsageRecords["peakDay"] = null;
    for (const [day, n] of byDay) {
      // The more recent day wins a tie, as the longest streak does.
      if (n > 0 && (peakDay === null || n > peakDay.tokens || (n === peakDay.tokens && day > peakDay.day))) peakDay = { day, tokens: n };
    }
    return { tokens: { input, output }, peakDay };
  }

  /** Sessions whose engine sends no usage at all, so that "lifetime tokens" can say what it leaves out. */
  private unmeasuredSessions(): number {
    let n = 0;
    for (const r of this.d.db.prepare("SELECT agent_kind, COUNT(*) AS n FROM sessions WHERE status != 'importing' GROUP BY agent_kind").all() as Row[]) {
      if (USAGE_REPORTING[str(r.agent_kind) as AgentKind]?.series === "none") n += num(r.n);
    }
    return n;
  }

  /** The finished turn the agent worked longest on, across every session — see `turnDurations`. */
  private longestTurn(): UsageRecords["longestTurn"] {
    const ids = (this.d.db.prepare(`SELECT DISTINCT session_id AS id FROM ${VISIBLE_EVENTS} WHERE type = 'status'`)
      .all() as Row[]).map((r) => str(r.id));
    let best: { ms: number; endedAt: number; sessionId: string } | null = null;
    for (const [sessionId, statuses] of this.statusesFor(ids)) {
      for (const turn of turnDurations(statuses)) {
        if (turn.ms > 0 && (best === null || turn.ms > best.ms)) best = { ...turn, sessionId };
      }
    }
    if (best === null) return null;
    const row = this.d.db.prepare("SELECT title, space_id FROM sessions WHERE id = ?").get(best.sessionId) as Row | undefined;
    if (!row) return null;
    return { ...best, title: str(row.title) || "Untitled session", spaceId: str(row.space_id) };
  }

  /** Every local day with a sent message, ever — the streak's input, read exactly as `activeDays` reads. */
  private activeDayKeys(): string[] {
    return (this.d.db.prepare(`SELECT DISTINCT ${LOCAL_DAY} AS day FROM ${VISIBLE_EVENTS} WHERE ${USED}`)
      .all() as Row[]).map((r) => str(r.day)).filter(Boolean);
  }

  /**
   * Sessions joined to how many messages each was sent. Messages rather than sessions are the
   * ranking, because a session is opened by a click and used by sending: a model tried once in an
   * empty session and one written to all week are not equally "used".
   */
  private sessionsWithMessages(): { agentKind: AgentKind; model: string | null; effort: string | null; messages: number }[] {
    return (this.d.db.prepare(`
      SELECT s.agent_kind, s.model, s.effort, COALESCE(m.n, 0) AS messages
        FROM sessions s
        LEFT JOIN (SELECT session_id, COUNT(*) AS n FROM session_events WHERE ${USED} GROUP BY session_id) m
          ON m.session_id = s.id
       WHERE s.status != 'importing'
    `).all() as Row[])
      .map((r) => ({
        agentKind: str(r.agent_kind) as AgentKind,
        model: r.model === null ? null : str(r.model),
        effort: r.effort === null ? null : str(r.effort),
        messages: num(r.messages),
      }))
      // A kind from a newer build has no label here, and a session nobody wrote to was not used.
      .filter((s) => AGENT_META[s.agentKind] !== undefined && s.messages > 0);
  }

  private topModels(): UsageRecords["models"] {
    const by = new Map<string, { key: string; label: string; messages: number; sessions: number }>();
    for (const s of this.sessionsWithMessages()) {
      const { key, label } = modelKey(s.agentKind, s.model);
      const row = by.get(key) ?? { key, label, messages: 0, sessions: 0 };
      row.messages += s.messages; row.sessions += 1;
      by.set(key, row);
    }
    return ranked([...by.values()], (r) => r.label);
  }

  /** Only efforts somebody chose. A session left on its engine's default has no effort to count, and
   *  "Default" across engines would merge a dozen different settings into one row. */
  private topEfforts(): UsageRecords["efforts"] {
    const by = new Map<string, { effort: string; messages: number; sessions: number }>();
    for (const s of this.sessionsWithMessages()) {
      if (!s.effort) continue;
      const row = by.get(s.effort) ?? { effort: s.effort, messages: 0, sessions: 0 };
      row.messages += s.messages; row.sessions += 1;
      by.set(s.effort, row);
    }
    return ranked([...by.values()], (r) => r.effort);
  }

  /** The skills agents loaded, by their `Skill` tool calls. `command` is the field older CLIs used. */
  private topSkills(): UsageRecords["skills"] {
    const by = new Map<string, number>();
    for (const r of this.d.db.prepare(`
      SELECT COALESCE(json_extract(${PAYLOAD}, '$.input.skill'), json_extract(${PAYLOAD}, '$.input.command')) AS skill, COUNT(*) AS n
        FROM ${VISIBLE_EVENTS} ev LEFT JOIN event_tool_names tn ON tn.seq = ev.seq
       WHERE type = 'tool_call' AND COALESCE(tn.tool, json_extract(${PAYLOAD}, '$.name')) = 'Skill'
       GROUP BY skill
    `).all() as Row[]) {
      const name = skillUseName(str(r.skill));
      if (name) by.set(name, (by.get(name) ?? 0) + num(r.n));
    }
    return [...by.entries()]
      .map(([name, uses]) => ({ name, uses }))
      .sort((a, b) => b.uses - a.uses || a.name.localeCompare(b.name))
      .slice(0, USAGE_RECORDS_TOP);
  }

  /* ── teammates ──────────────────────────────────────────────────────────── */

  /**
   * What each of these teammates cost in the range (`TeammateUsage`), in the order given.
   *
   * Nothing here reads a whole history. Who ran is read off the two partial indexes on `ts`, which hold
   * only the range's messages and usage events; each session's samples start just before the range; and
   * a message's payload is opened once, for its sender, since a stored message never changes.
   */
  async teammates(p: { ids: readonly string[]; from: number; to: number }): Promise<TeammateUsage[]> {
    if (p.ids.length === 0) return [];
    // `dispatched_by_session_id` tells a chat the teammate moved off (its agent or folder changed, which
    // clears `teammate_home`) from a task: `agent_start` writes it on every task, and nothing else does.
    const all = this.d.db.prepare(`
      SELECT id, teammate_id, agent_kind, model, teammate_home = 1 OR dispatched_by_session_id IS NULL AS chat
        FROM sessions WHERE teammate_id IN (SELECT value FROM json_each(?))
    `).all(JSON.stringify(p.ids)) as Row[];
    const byId = new Map(all.filter((r) => USAGE_REPORTING[str(r.agent_kind) as AgentKind] !== undefined).map((r) => [str(r.id), r]));
    const ids = JSON.stringify([...byId.keys()]);
    // The unary plus keeps SQLite on the range's own index rather than on every session's whole list.
    const messages = this.d.db.prepare(`
      SELECT seq, ts, session_id FROM session_events
       WHERE type = 'user_message' AND ts BETWEEN ? AND ? AND +session_id IN (SELECT value FROM json_each(?))
    `).all(p.from, p.to, ids) as Row[];
    const ran = new Set((this.d.db.prepare(`
      SELECT DISTINCT session_id AS id FROM session_events
       WHERE type = 'usage' AND ts BETWEEN ? AND ? AND +session_id IN (SELECT value FROM json_each(?))
    `).all(p.from, p.to, ids) as Row[]).map((r) => str(r.id)));
    for (const m of messages) ran.add(str(m.session_id));
    const toChats = messages.filter((m) => byId.get(str(m.session_id))!.chat === 1);
    const wakers = await this.wakers(toChats.map((m) => num(m.seq)));

    const rateCard: PriceLookup = (model, agentKind) => (model && agentKind === "codex" ? codexRateCardPrice(model) : null);
    let priceFor = rateCard;
    const out: TeammateUsage[] = [];
    for (const teammateId of p.ids) {
      // One teammate's month is a few milliseconds and a large team's is not, so the server breathes between them.
      if (out.length > 0) await breathe();
      const own = [...ran].map((id) => byId.get(id)!).filter((r) => r.teammate_id === teammateId);
      const samples = this.samplesFor(own.map((r) => str(r.id)), p.from);
      const sessions = own.map((r): TeammateSessionUsage => ({
        id: str(r.id), chat: r.chat === 1, agentKind: str(r.agent_kind) as AgentKind, model: r.model === null ? null : str(r.model), samples: samples.get(str(r.id)) ?? [],
      }));
      const wakes = toChats.flatMap((m): WakeMessage[] => {
        // One that joined another's turn woke nobody, and one rewound away meanwhile has no sender any more.
        const by = byId.get(str(m.session_id))!.teammate_id === teammateId ? wakers.get(num(m.seq)) : undefined;
        return by ? [{ sessionId: str(m.session_id), seq: num(m.seq), by }] : [];
      });
      if (priceFor === rateCard && needsPrices(sessions, p.from, p.to, rateCard)) priceFor = await this.priceLookup();
      const { usage, heavy } = teammateUsage({ teammateId, sessions, wakes, from: p.from, to: p.to, priceFor });
      out.push({ ...usage, heavyTurn: heavy && this.heavyTurn(heavy) });
    }
    return out;
  }

  /** Who sent each message, by seq, null for one that woke nobody. Seqs are never reused, so an answer holds for as long as the event does. */
  private readonly wakerBySeq = new Map<number, TeammateWaker | null>();

  private async wakers(seqs: readonly number[]): Promise<Map<number, TeammateWaker>> {
    const out = new Map<number, TeammateWaker>();
    const read = this.d.db.prepare("SELECT payload_json FROM session_events WHERE seq = ? AND type = 'user_message'");
    let started = performance.now();
    for (const seq of seqs) {
      let by = this.wakerBySeq.get(seq);
      if (by === undefined) {
        const row = read.get(seq) as { payload_json: StoredPayload } | undefined;
        if (!row) continue;
        const payload = parsePayload(row.payload_json);
        by = joinedTurn(payload) ? null : wakerOf(payload);
        if (this.wakerBySeq.size >= WAKERS_KEPT) this.wakerBySeq.clear();
        this.wakerBySeq.set(seq, by);
        if (performance.now() - started > WAKE_SLICE_MS) {
          await breathe();
          started = performance.now();
        }
      }
      if (by) out.set(seq, by);
    }
    return out;
  }

  /** The turn with the message that started it, which may have come before the range. Null when that
   *  message is gone. */
  private heavyTurn(t: HeavyTurnAt): TeammateHeavyTurn | null {
    const row = this.d.db.prepare(`SELECT seq, ts, payload_json FROM session_events
      WHERE session_id = ? AND type = 'user_message' AND seq <= ? ORDER BY seq DESC LIMIT 1`).get(t.sessionId, t.seq || t.firstUsageSeq) as Row | undefined;
    if (!row) return null;
    const payload = parsePayload(row.payload_json as StoredPayload);
    const by = wakerOf(payload);
    return { sessionId: t.sessionId, seq: num(row.seq), ts: num(row.ts), by, text: wakeText(by, payload), newTokens: t.newTokens, dayTokens: t.dayTokens };
  }

  /* ── budget alerts ──────────────────────────────────────────────────────── */

  /**
   * The `SessionService` event hook (fanned out beside the notifications and runs hooks in app.ts).
   *
   * Only `usage` events can move spend, so everything else returns immediately — this runs on the hot
   * append path for every event of every session. When one does land, the crossing is computed from
   * the month's spend BEFORE and AFTER this event rather than from the new total alone: a threshold
   * derived from the total would re-fire on every subsequent turn for the rest of the month.
   */
  handleSessionEvent(session: Session, ev: SessionEvent): void {
    if (ev.type !== "usage") return;
    const budget = this.budget();
    if (budget.monthlyUsd === null || budget.monthlyUsd <= 0) return;
    if (!this.d.notifications) return;

    const monthStart = startOfMonth(ev.ts);
    // This event is already appended by the time the hook runs, so `after` is the month's real spend
    // and `before` is that minus what this one event added.
    const priceFor = this.cachedPriceLookup ?? (() => null);
    const after = this.monthSpend(monthStart, priceFor);
    const delta = this.lastDeltaUsd(session, ev, priceFor);
    const before = Math.max(0, after - delta);

    const crossed = thresholdsCrossed(before, after, budget);
    if (crossed.length === 0) return;
    const monthKey = monthKeyOf(monthStart);
    for (const threshold of crossed) {
      this.d.notifications.budgetCrossed({ threshold, spendUsd: after, budgetUsd: budget.monthlyUsd, monthKey });
    }
  }

  /**
   * What the event that just landed added, in dollars.
   *
   * Re-derived from the session's own events rather than read off the payload, because for a
   * cumulative engine the payload is a running total and taking it at face value would report the
   * session's whole spend as this turn's increment on every single turn.
   */
  private lastDeltaUsd(session: Session, ev: SessionEvent & { type: "usage" }, priceFor: PriceLookup): number {
    const samples = this.samplesFor([session.id]).get(session.id) ?? [];
    const reporting = USAGE_REPORTING[session.agentKind];
    if (reporting.series === "none") return 0;
    // The single instant this event occupies: `sliceSession` already knows every cost rule, so the
    // alert path and the page path cannot drift apart on what a turn cost.
    const { totals } = sliceSession({ agentKind: session.agentKind, model: session.model, samples }, ev.ts, ev.ts, "day", priceFor);
    return totals.costUsd;
  }

  /* ── reads ──────────────────────────────────────────────────────────────── */

  /** Sessions with any activity in range, or created in it — the page's population. */
  private sessionFacts(p: { from: number; to: number; spaceId: string | null; profileId: string | null }): SessionFacts[] {
    const where: string[] = [];
    const args: (string | number)[] = [];
    if (p.spaceId) { where.push("s.space_id = ?"); args.push(p.spaceId); }
    if (p.profileId) { where.push("sp.profile_id = ?"); args.push(p.profileId); }
    const scope = where.length ? ` AND ${where.join(" AND ")}` : "";

    // The device picker adds `sessions.host`. A home without the column ran every session on this Mac.
    const hostColumn = hasColumn(this.d.db, "sessions", "host") ? "s.host" : `'${LOCAL_HOST_ID}'`;
    const rows = this.d.db.prepare(`
      SELECT s.id, s.title, s.space_id, s.agent_kind, s.model, s.environment_id, s.created_at, s.updated_at,
             ${hostColumn} AS host, sp.name AS space_name, sp.sort_order AS space_sort, e.path AS env_path, e.branch AS env_branch
        FROM sessions s
        JOIN spaces sp ON sp.id = s.space_id
        LEFT JOIN environments e ON e.id = s.environment_id
       WHERE s.status != 'importing' AND (
              (s.created_at BETWEEN ? AND ?)
              OR EXISTS (SELECT 1 FROM session_events ev WHERE ev.session_id = s.id AND ev.ts BETWEEN ? AND ?)
             )${scope}
    `).all(p.from, p.to, p.from, p.to, ...args) as Row[];

    const samples = this.samplesFor(rows.map((r) => str(r.id)));
    const statuses = this.statusesFor(rows.map((r) => str(r.id)));
    const hostLabel = this.hostLabels();
    const hostOf = (id: string) => ({ id, label: hostLabel(id) });
    return rows.map((r) => ({
      id: str(r.id), title: str(r.title) || "Untitled session",
      spaceId: str(r.space_id), spaceName: str(r.space_name), spaceSort: num(r.space_sort),
      environmentId: r.environment_id === null ? null : str(r.environment_id),
      environmentLabel: environmentLabel(r.env_path, r.env_branch),
      agentKind: str(r.agent_kind) as AgentKind,
      model: r.model === null ? null : str(r.model),
      createdAt: num(r.created_at), updatedAt: num(r.updated_at),
      host: hostOf(str(r.host) || LOCAL_HOST_ID),
      statuses: statuses.get(str(r.id)) ?? [],
      samples: samples.get(str(r.id)) ?? [],
    }))
      // An `agent_kind` the current build has never heard of (a home written by a newer Realm) would
      // index `USAGE_REPORTING` to `undefined` and crash the aggregator. Dropping the row is the
      // honest answer: the page cannot say what an engine it does not know reports.
      .filter((f) => USAGE_REPORTING[f.agentKind] !== undefined);
  }

  /**
   * Every `usage` event of the given sessions, in seq order, grouped by session. With `since`, only the
   * ones from then on and the few before them that a running total is differenced against: a teammate's
   * chat runs for months, and its meter asks about one day.
   */
  private samplesFor(sessionIds: readonly string[], since?: number): Map<string, UsageSample[]> {
    const out = new Map<string, UsageSample[]>();
    if (sessionIds.length === 0) return out;
    // Chunked: SQLite's default parameter ceiling is in the hundreds, and a busy home can hold
    // thousands of sessions in a 90-day window.
    for (let i = 0; i < sessionIds.length; i += 400) {
      const chunk = sessionIds.slice(i, i + 400);
      // The engine is read beside the events because the payload's token vocabulary depends on it
      // (Codex counts cached input inside `inputTokens`) — see `usageSampleFromPayload`.
      const rows = this.d.db.prepare(`
        ${since === undefined ? "" : FIRST_SAMPLE}
        SELECT ev.session_id, ev.seq, ev.ts, s.agent_kind,
               json_extract(${EV_PAYLOAD}, '$.costUsd') AS costUsd,
               json_extract(${EV_PAYLOAD}, '$.inputTokens') AS inputTokens,
               json_extract(${EV_PAYLOAD}, '$.outputTokens') AS outputTokens,
               json_extract(${EV_PAYLOAD}, '$.numTurns') AS numTurns,
               json_extract(${EV_PAYLOAD}, '$.cacheReadTokens') AS cacheReadTokens,
               json_extract(${EV_PAYLOAD}, '$.cacheWriteTokens') AS cacheWriteTokens,
               json_extract(${EV_PAYLOAD}, '$.cumulativeTokens') AS cumulativeTokens
          ${since === undefined
            ? `FROM session_events ev JOIN sessions s ON s.id = ev.session_id
         WHERE ev.type = 'usage' AND ev.session_id IN (${chunk.map(() => "?").join(",")})`
            : `FROM first CROSS JOIN session_events ev ON ev.session_id = first.id AND ev.type = 'usage' AND ev.seq >= first.seq
          JOIN sessions s ON s.id = first.id`}
         ORDER BY ev.session_id, ev.seq
      `).all(...(since === undefined ? chunk : [since, JSON.stringify(chunk)])) as Row[];
      for (const r of rows) {
        const id = str(r.session_id);
        const list = out.get(id) ?? [];
        // SQLite hands a JSON `true` back as 1.
        list.push({ ...usageSampleFromPayload(str(r.agent_kind) as AgentKind, num(r.ts), { ...r, cumulativeTokens: r.cumulativeTokens === 1 || r.cumulativeTokens === true }), seq: num(r.seq) });
        out.set(id, list);
      }
    }
    return out;
  }

  /** Each session's engine and model, chunked under SQLite's parameter ceiling like `samplesFor`. */
  private sessionMeta(ids: readonly string[]): Map<string, { agentKind: AgentKind; model: string | null }> {
    const meta = new Map<string, { agentKind: AgentKind; model: string | null }>();
    for (let i = 0; i < ids.length; i += 400) {
      const chunk = ids.slice(i, i + 400);
      for (const r of this.d.db.prepare(
        `SELECT id, agent_kind, model FROM sessions WHERE status != 'importing' AND id IN (${chunk.map(() => "?").join(",")})`,
      ).all(...chunk) as Row[]) {
        meta.set(str(r.id), { agentKind: str(r.agent_kind) as AgentKind, model: r.model === null ? null : str(r.model) });
      }
    }
    return meta;
  }

  /** "This Mac", or a cloud host's name and provider from `cloud_hosts`. A host whose row is gone, or a
   *  home with no such table yet, still gets a row under its id. */
  private hostLabels(): (id: string) => string {
    const rows = hasColumn(this.d.db, "cloud_hosts", "id") ? this.d.db.prepare("SELECT id, name, provider FROM cloud_hosts").all() as Row[] : [];
    const named = new Map(rows.map((r) => [str(r.id), `${str(r.name)} (${PROVIDER_LABEL[str(r.provider)] ?? str(r.provider)})`]));
    return (id) => (id === LOCAL_HOST_ID ? "This Mac" : named.get(id) ?? `Cloud host ${id}`);
  }

  /** Every `status` event of the given sessions, in seq order, grouped by session. */
  private statusesFor(sessionIds: readonly string[]): Map<string, StatusSample[]> {
    const out = new Map<string, StatusSample[]>();
    for (let i = 0; i < sessionIds.length; i += 400) {
      const chunk = sessionIds.slice(i, i + 400);
      for (const r of this.d.db.prepare(`
        SELECT session_id, ts, json_extract(${PAYLOAD}, '$.status') AS status
          FROM session_events
         WHERE type = 'status' AND session_id IN (${chunk.map(() => "?").join(",")})
         ORDER BY seq
      `).all(...chunk) as Row[]) {
        const id = str(r.session_id);
        const list = out.get(id) ?? [];
        list.push({ ts: num(r.ts), status: str(r.status) });
        out.set(id, list);
      }
    }
    return out;
  }

  /** Calendar-month spend, computed with the same rules as the page so the meter and the chart agree. */
  private monthSpend(monthStart: number, priceFor: PriceLookup): number {
    const end = startOfNextMonth(monthStart) - 1;
    const ids = (this.d.db.prepare(
      "SELECT DISTINCT session_id AS id FROM session_events WHERE type = 'usage' AND ts BETWEEN ? AND ?",
    ).all(monthStart, end) as Row[]).map((r) => str(r.id));
    if (ids.length === 0) return 0;

    const samples = this.samplesFor(ids);
    const meta = this.sessionMeta(ids);

    let total = 0;
    for (const [id, list] of samples) {
      const m = meta.get(id);
      if (!m || !USAGE_REPORTING[m.agentKind]) continue;
      const { totals } = sliceSession({ agentKind: m.agentKind, model: m.model, samples: list }, monthStart, end, "day", priceFor);
      total += totals.costUsd;
    }
    return total;
  }

  /** Counts the tokens cannot give: what every engine did, including the nine that report no usage. */
  private activity(p: { from: number; to: number; spaceId: string | null; profileId: string | null }): UsageSummary["activity"] {
    const where: string[] = ["ev.ts BETWEEN ? AND ?"];
    const args: (string | number)[] = [p.from, p.to];
    if (p.spaceId || p.profileId) {
      where.push("ev.session_id IN (SELECT s.id FROM sessions s JOIN spaces sp ON sp.id = s.space_id WHERE "
        + [p.spaceId ? "s.space_id = ?" : null, p.profileId ? "sp.profile_id = ?" : null].filter(Boolean).join(" AND ") + ")");
      if (p.spaceId) args.push(p.spaceId);
      if (p.profileId) args.push(p.profileId);
    }
    const scope = where.join(" AND ");

    const counts = new Map<string, number>();
    for (const r of this.d.db.prepare(
      `SELECT type, COUNT(*) AS n FROM ${VISIBLE_EVENTS} ev WHERE ${scope} GROUP BY type`,
    ).all(...args) as Row[]) counts.set(str(r.type), num(r.n));

    const topTools = this.topTools(scope, args, 8);

    const mcpScope = p.spaceId || p.profileId
      ? `c.ts BETWEEN ? AND ? AND c.session_id IN (SELECT s.id FROM sessions s JOIN spaces sp ON sp.id = s.space_id WHERE ${[p.spaceId ? "s.space_id = ?" : null, p.profileId ? "sp.profile_id = ?" : null].filter(Boolean).join(" AND ")})`
      : "c.ts BETWEEN ? AND ?";
    const mcpArgs = [p.from, p.to, ...(p.spaceId ? [p.spaceId] : []), ...(p.profileId ? [p.profileId] : [])];

    const mcpAgg = this.d.db.prepare(
      `SELECT COUNT(*) AS n, SUM(CASE WHEN c.ok = 0 THEN 1 ELSE 0 END) AS bad FROM mcp_call_log c WHERE ${mcpScope}`,
    ).get(...mcpArgs) as Row | undefined;
    const mcpCalls = num(mcpAgg?.n);
    // The median by offset rather than by pulling every duration into memory: two indexed reads
    // instead of a materialised array that grows with the log.
    const medianRow = mcpCalls === 0 ? undefined : this.d.db.prepare(
      `SELECT c.duration_ms AS d FROM mcp_call_log c WHERE ${mcpScope} ORDER BY c.duration_ms LIMIT 1 OFFSET ?`,
    ).get(...mcpArgs, Math.floor(mcpCalls / 2)) as Row | undefined;

    const topMcpServers = (this.d.db.prepare(`
      SELECT c.server_name AS name, COUNT(*) AS n, SUM(CASE WHEN c.ok = 0 THEN 1 ELSE 0 END) AS bad
        FROM mcp_call_log c WHERE ${mcpScope}
       GROUP BY c.server_name ORDER BY n DESC, name ASC LIMIT 6
    `).all(...mcpArgs) as Row[]).map((r) => ({ name: str(r.name) || "(unnamed)", calls: num(r.n), failures: num(r.bad) }));

    return {
      toolCalls: counts.get("tool_call") ?? 0,
      userMessages: counts.get("user_message") ?? 0,
      errors: counts.get("error") ?? 0,
      mcpCalls, mcpFailures: num(mcpAgg?.bad), mcpMedianMs: num(medianRow?.d),
      topTools, topMcpServers,
    };
  }

  /** The most-called tools under a `WHERE` fragment over `session_events ev` — the Activity card's
   *  ranking, shared with the page about you so the two can never order tools differently. */
  private topTools(scope: string, args: readonly (string | number)[], limit: number): { name: string; calls: number }[] {
    return (this.d.db.prepare(`
      SELECT COALESCE(tn.tool, json_extract(${EV_PAYLOAD}, '$.name')) AS name, COUNT(*) AS n
        FROM ${VISIBLE_EVENTS} ev LEFT JOIN event_tool_names tn ON tn.seq = ev.seq WHERE ${scope} AND ev.type = 'tool_call'
       GROUP BY name ORDER BY n DESC, name ASC LIMIT ?
    `).all(...args, limit) as Row[]).map((r) => ({ name: str(r.name) || "(unnamed)", calls: num(r.n) }));
  }

  /* ── prices ─────────────────────────────────────────────────────────────── */

  /** Last resolved lookup, reused by the notification path so a budget check never awaits the network. */
  private cachedPriceLookup: PriceLookup | null = null;

  private async priceLookup(): Promise<PriceLookup> {
    let rows: ModelInfo[] = [];
    // `models.catalog`'s contract is that it never fails; belt and braces here anyway, because a
    // throw would take down a page whose whole job is to report, and a page with no estimates is
    // strictly better than no page.
    try { rows = await this.d.catalog.list(); } catch { rows = []; }
    const byKey = new Map(rows.map((r) => [r.key, r]));
    const lookup: PriceLookup = (model, agentKind) => {
      if (!model) return null; // the harness's own default: no id, so nothing to price against
      // Antigravity's Gemini 4 models had no one published Google price when checked (Dec 29 2026: none
      // on ai.google.dev/gemini-api/docs/pricing, conflicting rows on Vertex's page), and a catalog
      // price for a model of the same name would be someone else's. Its tokens show without a cost.
      if (agentKind === "acp:antigravity") return null;
      const card = agentKind === "codex" ? codexRateCardPrice(model) : null;
      if (card) return card;
      const hit = byKey.get(canonicalModelKey(model));
      return hit ? { priceIn: hit.priceIn, priceOut: hit.priceOut, priceCacheRead: hit.priceCacheRead ?? null, priceCacheWrite: hit.priceCacheWrite ?? null } : null;
    };
    this.cachedPriceLookup = lookup;
    return lookup;
  }

}

/* ── small pure helpers ─────────────────────────────────────────────────────── */

/** A "most used" list: most messages first, then most sessions, then by name so a tie is stable. */
function ranked<T extends { messages: number; sessions: number }>(rows: T[], name: (r: T) => string): T[] {
  return rows
    .sort((a, b) => b.messages - a.messages || b.sessions - a.sessions || name(a).localeCompare(name(b)))
    .slice(0, USAGE_RECORDS_TOP);
}

export function startOfMonth(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
}

export function startOfNextMonth(monthStart: number): number {
  const d = new Date(monthStart);
  return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
}

/** `2026-09` — the calendar-month half of a budget notification's dedup key, so each threshold
 *  announces itself once a month and next month starts clean. */
export function monthKeyOf(monthStart: number): string {
  const d = new Date(monthStart);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

const PROVIDER_LABEL: Record<string, string> = { gcp: "GCP", aws: "AWS", blaxel: "Blaxel", azure: "Azure" };

/** What to call a checkout in the breakdown: its directory, with the branch when it has one. A full
 *  path would be unreadable in a table cell and identical for every worktree of one repo. */
export function environmentLabel(path: unknown, branch: unknown): string {
  const p = typeof path === "string" ? path : "";
  if (!p) return "No checkout";
  const dir = basename(p) || p;
  const b = typeof branch === "string" ? branch : "";
  return b ? `${dir} (${b})` : dir;
}
