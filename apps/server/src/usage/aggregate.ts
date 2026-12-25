import {
  AGENT_META, DEFAULT_MODEL_LABEL, SELECTABLE_AGENT_KINDS, USAGE_DIMENSIONS, USAGE_OTHER_KEY,
  USAGE_REPORTING, USAGE_SERIES_CAP, bucketRange, estimateCostUsd, sumDeltas, totalTokens, usageDeltas,
  type AgentKind, type UsageBucketKind, type UsageBreakdownRow, type UsageDimension, type UsagePrice,
  type UsageSample, type UsageSummary, type UsageTotals,
} from "@realm/contracts";
import { bucketStart } from "@realm/contracts";

/**
 * The pure half of the usage page: rows in, the page's payload out.
 *
 * Split from `service.ts` so the arithmetic that produces dollar figures can be tested against
 * hand-written sessions rather than against a database — the numbers here are the ones a user will
 * read as money, and "the query returned something" is not evidence that they are right.
 */

/** One session as the aggregator needs it: its identity, and ALL of its usage events in order. */
export type SessionFacts = {
  id: string; title: string;
  spaceId: string; spaceName: string; spaceSort: number;
  environmentId: string | null; environmentLabel: string;
  agentKind: AgentKind; model: string | null;
  createdAt: number; updatedAt: number;
  /** Where the session runs: `local` (this Mac) or a cloud host's id, with what to call it. */
  host: { id: string; label: string };
  /** Every `status` event this session wrote, in seq order, for `turnDurations`. */
  statuses: StatusSample[];
  /**
   * Every `usage` event this session ever wrote, ascending by seq — NOT just the ones in range.
   *
   * The whole history is required because a cumulative series' first in-range delta is a difference
   * against the event before the window. Passing only the windowed events would bill the reader for
   * everything the session had already spent before the range began, every time they scrolled back.
   */
  samples: UsageSample[];
};

export type PriceLookup = (model: string | null, agentKind: AgentKind) => UsagePrice | null;

export const LOCAL_HOST_ID = "local";

export const zeroTotals = (): UsageTotals => ({
  costUsd: 0, reportedUsd: 0, estimatedUsd: 0, inputTokens: 0, outputTokens: 0,
  cacheReadTokens: 0, cacheWriteTokens: 0, turns: 0, sessions: 0, unmeasuredSessions: 0, runtimeMs: 0,
});

function addTotals(a: UsageTotals, b: UsageTotals): void {
  a.costUsd += b.costUsd; a.reportedUsd += b.reportedUsd; a.estimatedUsd += b.estimatedUsd;
  a.inputTokens += b.inputTokens; a.outputTokens += b.outputTokens; a.turns += b.turns;
  a.cacheReadTokens += b.cacheReadTokens; a.cacheWriteTokens += b.cacheWriteTokens;
  a.sessions += b.sessions; a.unmeasuredSessions += b.unmeasuredSessions; a.runtimeMs += b.runtimeMs;
}

/** What one session contributed inside the window, plus the per-bucket split of the same numbers. */
export type SessionSlice = {
  totals: UsageTotals; byBucket: Map<number, { costUsd: number; tokens: number }>;
  /** Tokens that could not be priced because their cache split was never recorded (`cacheSplit`). */
  unsplitTokens: number;
  /** True when some in-range tokens came from Claude events that counted the main loop's uncached
   *  input only — what every Claude event reported before `cumulativeTokens`. */
  mainLoopOnly: boolean;
};

/**
 * Reduce one session to its in-range contribution.
 *
 * The cost rule, in order:
 *   1. An engine that reports nothing (`series: "none"` — every ACP kind) contributes activity only.
 *      Its tokens are UNKNOWN, not zero, so it lands in `unmeasuredSessions` and adds no dollars.
 *   2. Otherwise the deltas give tokens, and any dollars the engine itself stated are `reportedUsd`.
 *   3. If the engine stated no dollars but did state tokens — Codex always, and Claude on a turn
 *      whose `total_cost_usd` came back 0 — the catalog prices those tokens into `estimatedUsd`.
 *      An unpriced model yields `null` from `estimateCostUsd` and contributes nothing, which is why
 *      `unpricedModels` exists: a missing estimate has a reason and the page names it.
 *
 * Reported and estimated never both count for the same tokens; `costUsd` is their sum precisely
 * because at most one of them is ever non-zero for a given session.
 */
export function sliceSession(s: Pick<SessionFacts, "agentKind" | "model" | "samples"> & Partial<Pick<SessionFacts, "statuses">>, from: number, to: number, bucket: UsageBucketKind, priceFor: PriceLookup): SessionSlice {
  const totals = zeroTotals();
  const byBucket = new Map<number, { costUsd: number; tokens: number }>();
  totals.sessions = 1;
  // Ahead of the unmeasured return: an engine that reports no usage still has turns Realm timed.
  for (const t of turnDurations(s.statuses ?? [])) if (t.endedAt >= from && t.endedAt <= to) totals.runtimeMs += t.ms;
  const empty = { totals, byBucket, unsplitTokens: 0, mainLoopOnly: false };

  const reporting = USAGE_REPORTING[s.agentKind];
  if (reporting.series === "none") { totals.unmeasuredSessions = 1; return empty; }

  const inRange = usageDeltas(s.samples, reporting.series).filter((d) => d.ts >= from && d.ts <= to);
  if (inRange.length === 0) return empty;

  const summed = sumDeltas(inRange);
  totals.inputTokens = summed.inputTokens;
  totals.outputTokens = summed.outputTokens;
  totals.cacheReadTokens = summed.cacheReadTokens;
  totals.cacheWriteTokens = summed.cacheWriteTokens;
  totals.turns = summed.turns;
  let unsplitTokens = 0;

  const price = priceFor(s.model, s.agentKind);
  // Per delta rather than per session, so a bucket's dollars are that bucket's own — an estimate
  // computed once on the session total and then split by token share would be the same number here,
  // but would stop being so the day a session changes model mid-run (sessions.setOptions does that).
  for (const d of inRange) {
    const reported = d.costUsd;
    // A delta whose input still holds its cached part has no honest price: at the input rate, a
    // Codex turn that was 98% cache reads costs eight times what it did. Counted, named, not priced.
    if (reported === 0 && !d.cacheSplit) unsplitTokens += totalTokens(d);
    const estimated = reported > 0 || !d.cacheSplit ? 0
      : (estimateCostUsd(d.inputTokens, d.outputTokens, price, { read: d.cacheReadTokens, write: d.cacheWriteTokens }) ?? 0);
    totals.reportedUsd += reported;
    totals.estimatedUsd += estimated;
    const b = bucketStart(d.ts, bucket);
    const cell = byBucket.get(b) ?? { costUsd: 0, tokens: 0 };
    cell.costUsd += reported + estimated;
    cell.tokens += totalTokens(d);
    byBucket.set(b, cell);
  }
  totals.costUsd = totals.reportedUsd + totals.estimatedUsd;
  const mainLoopOnly = reporting.series === "running-cost"
    && s.samples.some((x) => x.ts >= from && x.ts <= to && !x.cumulativeTokens);
  return { totals, byBucket, unsplitTokens, mainLoopOnly };
}

/** Whether a session reported tokens and got no dollars for them: a model with no known price. A session
 *  with no usage at all is the `unmeasured` story, and one whose tokens had no cache split is the
 *  `unsplitTokens` story, not this one. */
export const isUnpriced = ({ totals, unsplitTokens }: SessionSlice): boolean =>
  totals.unmeasuredSessions === 0 && totals.costUsd === 0 && totalTokens(totals) > unsplitTokens;

/* ── breakdown keys ──────────────────────────────────────────────────────────
 * Each dimension answers three questions about a session: which bucket it belongs to, what to call
 * that bucket, and where the bucket sits in the dimension's INTRINSIC order (see
 * `UsageBreakdownRow.colorIndex` — sorting the table must not repaint the chart).
 */

type KeyFn = (s: SessionFacts) => { key: string; label: string; sort: string };

/** Engines sort in `SELECTABLE_AGENT_KINDS` order — a genuinely fixed, product-level order, which is
 *  exactly what a stable colour assignment wants. Anything unlisted (`fake`) sorts after. */
const agentSort = (k: AgentKind): string => {
  const i = (SELECTABLE_AGENT_KINDS as readonly string[]).indexOf(k);
  return String(i < 0 ? 99 : i).padStart(2, "0");
};

/**
 * What a session's model is called in a breakdown. A null model is the harness's own default, and
 * "Default" alone would merge Claude's default with Codex's into one meaningless row — so it is keyed
 * per engine and labelled with the engine's known default.
 */
export function modelKey(agentKind: AgentKind, model: string | null): { key: string; label: string; sort: string } {
  return model
    ? { key: model, label: model, sort: model.toLowerCase() }
    : { key: `default:${agentKind}`, label: `${AGENT_META[agentKind].label} default (${DEFAULT_MODEL_LABEL[agentKind]})`, sort: `\uffff${agentSort(agentKind)}` };
}

const KEY_FNS: Record<UsageDimension, KeyFn> = {
  agent: (s) => ({ key: s.agentKind, label: AGENT_META[s.agentKind].label, sort: agentSort(s.agentKind) }),
  model: (s) => modelKey(s.agentKind, s.model),
  space: (s) => ({ key: s.spaceId, label: s.spaceName, sort: String(s.spaceSort).padStart(6, "0") }),
  environment: (s) => ({ key: s.environmentId ?? "none", label: s.environmentLabel, sort: s.environmentLabel.toLowerCase() }),
  host: (s) => ({ key: s.host.id, label: s.host.label, sort: s.host.id === LOCAL_HOST_ID ? "" : s.host.label.toLowerCase() }),
};

/**
 * Group slices into the rows one breakdown draws.
 *
 * Rows past `USAGE_SERIES_CAP` fold into a single "Other" row, because a ninth categorical hue is
 * indistinguishable from one already on screen under simulated colour-vision deficiency — the cap is
 * the palette's, not an arbitrary tidiness rule. Which rows survive the fold is decided by spend
 * (the reader's question is "where did the money go"), but the survivors are then EMITTED in
 * intrinsic order and take their colour from that, so changing the range never shuffles the palette
 * out from under someone who has learned it.
 */
export function buildBreakdown(
  entries: readonly { facts: SessionFacts; slice: SessionSlice }[],
  dim: UsageDimension, buckets: readonly number[],
): UsageBreakdownRow[] {
  const groups = new Map<string, { label: string; sort: string; totals: UsageTotals; byBucket: Map<number, { costUsd: number; tokens: number }> }>();
  for (const { facts, slice } of entries) {
    const { key, label, sort } = KEY_FNS[dim](facts);
    let g = groups.get(key);
    if (!g) { g = { label, sort, totals: zeroTotals(), byBucket: new Map() }; groups.set(key, g); }
    addTotals(g.totals, slice.totals);
    for (const [b, cell] of slice.byBucket) {
      const into = g.byBucket.get(b) ?? { costUsd: 0, tokens: 0 };
      into.costUsd += cell.costUsd; into.tokens += cell.tokens;
      g.byBucket.set(b, into);
    }
  }

  const all = [...groups.entries()];
  // Spend decides who survives; tokens then sessions break ties, so two engines that both report no
  // dollars (every ACP kind) still order by something real rather than by Map insertion order.
  const ranked = [...all].sort(([, a], [, b]) =>
    b.totals.costUsd - a.totals.costUsd
    || totalTokens(b.totals) - totalTokens(a.totals)
    || b.totals.sessions - a.totals.sessions);
  const keep = new Set(ranked.slice(0, USAGE_SERIES_CAP).map(([k]) => k));

  const rows: UsageBreakdownRow[] = all
    .filter(([k]) => keep.has(k))
    .sort(([, a], [, b]) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0))
    .map((entry, i) => {
      const [key, g] = entry;
      return {
        key, label: g.label, colorIndex: i, totals: g.totals,
        buckets: buckets.map((b) => g.byBucket.get(b) ?? { costUsd: 0, tokens: 0 }),
        // No cloud provider gives Realm a rate yet, so a cloud host's compute is unknown, not zero.
        ...(dim === "host" && key !== LOCAL_HOST_ID ? { computeUsd: null } : {}),
      };
    });

  const folded = ranked.slice(USAGE_SERIES_CAP);
  if (folded.length > 0) {
    const totals = zeroTotals();
    const byBucket = new Map<number, { costUsd: number; tokens: number }>();
    for (const [, g] of folded) {
      addTotals(totals, g.totals);
      for (const [b, cell] of g.byBucket) {
        const into = byBucket.get(b) ?? { costUsd: 0, tokens: 0 };
        into.costUsd += cell.costUsd; into.tokens += cell.tokens;
        byBucket.set(b, into);
      }
    }
    rows.push({
      key: USAGE_OTHER_KEY, label: `Other (${folded.length})`, colorIndex: USAGE_SERIES_CAP, totals,
      buckets: buckets.map((b) => byBucket.get(b) ?? { costUsd: 0, tokens: 0 }),
    });
  }
  return rows;
}

/** One `status` event as the turn walk reads it. `status` is a string rather than `SessionStatus`
 *  because it comes straight off `json_extract`, and a value this build has never heard of must
 *  fall through the walk rather than be cast into one it has. */
export type StatusSample = { ts: number; status: string };

/**
 * The working time of every finished turn in one session's status history, in event order.
 *
 * A turn opens on `running` and closes on the first `idle`, `error` or `ended` after it. Two things
 * keep the figure about the AGENT rather than about the clock:
 *
 * - Time spent `waiting_permission` is taken out. A turn left on a prompt overnight is a measure of
 *   the night, and the page's "longest turn" would otherwise belong to whoever went to bed with a
 *   permission unanswered. `running` after a wait resumes the turn; a close while waiting ends it.
 * - A turn still open at the end of the history is not counted. It has not finished, so it has no
 *   length yet. A turn the app crashed out of is closed for us — `markStaleOnBoot` writes a
 *   synthetic idle dated at the session's last real event — so it ends where the evidence of work
 *   does, not when the app was next opened.
 *
 * A second `running` inside an open turn is the same turn: "send now" and a delivered queue both
 * restate it without the agent ever stopping.
 */
export function turnDurations(statuses: readonly StatusSample[]): { ms: number; endedAt: number }[] {
  const out: { ms: number; endedAt: number }[] = [];
  let start: number | null = null;
  let waitingSince: number | null = null;
  let waited = 0;
  for (const { ts, status } of statuses) {
    if (status === "running") {
      if (start === null) { start = ts; waited = 0; waitingSince = null; }
      else if (waitingSince !== null) { waited += ts - waitingSince; waitingSince = null; }
    } else if (status === "waiting_permission") {
      if (start !== null && waitingSince === null) waitingSince = ts;
    } else if (status === "idle" || status === "error" || status === "ended") {
      if (start === null) continue;
      const pause = waited + (waitingSince !== null ? ts - waitingSince : 0);
      out.push({ ms: Math.max(0, ts - start - pause), endedAt: ts });
      start = null; waitingSince = null; waited = 0;
    }
  }
  return out;
}

/** How many sessions the leaderboard carries. Enough to see the tail of a heavy week without turning
 *  the settings pane into a session list — the full list is the sidebar's job. */
export const USAGE_SESSION_LIMIT = 12;

export type AggregateInput = {
  sessions: readonly SessionFacts[];
  from: number; to: number; bucket: UsageBucketKind;
  priceFor: PriceLookup;
  activity: UsageSummary["activity"];
  budget: UsageSummary["budget"];
  outside?: UsageSummary["outside"];
};

export function aggregateUsage(input: AggregateInput): UsageSummary {
  const { sessions, from, to, bucket, priceFor } = input;
  const buckets = bucketRange(from, to, bucket);
  const entries = sessions.map((facts) => ({ facts, slice: sliceSession(facts, from, to, bucket, priceFor) }));

  const totals = zeroTotals();
  const seriesCells = new Map<number, { costUsd: number; tokens: number }>();
  const unmeasured = new Set<AgentKind>();
  const unpriced = new Set<string>();
  let unsplitTokens = 0;
  let mainLoopOnlySessions = 0;
  for (const { facts, slice } of entries) {
    addTotals(totals, slice.totals);
    for (const [b, cell] of slice.byBucket) {
      const into = seriesCells.get(b) ?? { costUsd: 0, tokens: 0 };
      into.costUsd += cell.costUsd; into.tokens += cell.tokens;
      seriesCells.set(b, into);
    }
    unsplitTokens += slice.unsplitTokens;
    if (slice.mainLoopOnly) mainLoopOnlySessions += 1;
    if (USAGE_REPORTING[facts.agentKind].series === "none") unmeasured.add(facts.agentKind);
    else if (isUnpriced(slice)) unpriced.add(facts.model ?? `${AGENT_META[facts.agentKind].label} default`);
  }

  // The series carries the same UsageTotals shape as everything else, but only the money and tokens
  // are per-bucket facts: a session spans buckets, so counting it in each would double-count it.
  const series = buckets.map((b) => {
    const cell = seriesCells.get(b) ?? { costUsd: 0, tokens: 0 };
    const t = zeroTotals();
    t.costUsd = cell.costUsd;
    // The bucket's EVERY token, cache included, carried in the one field a series point has room for.
    t.inputTokens = cell.tokens;
    return { bucket: b, totals: t };
  });

  const breakdowns = Object.fromEntries(
    USAGE_DIMENSIONS.map((d) => [d, buildBreakdown(entries, d, buckets)]),
  ) as UsageSummary["breakdowns"];

  const sessionRows = entries
    .filter(({ slice }) => slice.totals.costUsd > 0 || totalTokens(slice.totals) > 0)
    .sort((a, b) => b.slice.totals.costUsd - a.slice.totals.costUsd
      || totalTokens(b.slice.totals) - totalTokens(a.slice.totals))
    .slice(0, USAGE_SESSION_LIMIT)
    .map(({ facts, slice }) => ({
      id: facts.id, title: facts.title, spaceId: facts.spaceId, spaceName: facts.spaceName,
      agentKind: facts.agentKind, model: facts.model, totals: slice.totals,
      createdAt: facts.createdAt, updatedAt: facts.updatedAt,
    }));

  return {
    from, to, bucket, buckets, totals, series, breakdowns,
    sessions: sessionRows, activity: input.activity, budget: input.budget,
    unmeasuredKinds: [...unmeasured].sort(),
    unpricedModels: [...unpriced].sort(),
    unsplitTokens, mainLoopOnlySessions,
    outside: input.outside ?? null,
  };
}
