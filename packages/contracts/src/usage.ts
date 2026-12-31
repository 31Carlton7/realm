import { z } from "zod";
import { AgentKindSchema, type AgentKind } from "./entities";
import { canonicalModelKey } from "./models";

/**
 * What a session cost, and what Realm is allowed to CLAIM it cost.
 *
 * The stats page reads one persisted source: `session_events` rows of type `usage`. That source is
 * far less uniform than its schema suggests, and every number the page draws depends on knowing how
 * it is uneven. The three facts that shape this whole module:
 *
 * 1. **Only three of the agent kinds report anything at all.** `claude` emits a real
 *    `total_cost_usd` plus token counts (map-sdk-message.ts); `codex` emits token counts with
 *    `costUsd: 0` (map-codex.ts, `thread/tokenUsage/updated`); `acp:antigravity` sends each turn's
 *    tokens on its `session/prompt` result (`acpTurnUsage`). Every other `acp:*` kind emits NOTHING —
 *    docs/dev/acp-protocol.md §"usage" records why: **ACP 0.4.5 has no token-usage message**, and
 *    scraping `_meta` per agent is called out there as unverified and agent-specific. So nine of the
 *    eleven selectable engines can only ever be measured in ACTIVITY (sessions, turns, tool calls),
 *    never in tokens. The page must say "not reported" for those, never `$0.00` — a zero is a claim
 *    about spend, and it would be a false one.
 *
 * 2. **The series semantics differ per adapter, and per FIELD.** Codex's payload is the thread's
 *    RUNNING TOTAL. Claude's is a running total for cost only: `claude-adapter.ts` opens ONE
 *    long-lived `query()` per session in streaming-input mode, every user turn yields another
 *    `result`, and that result's `total_cost_usd` is the query's total to date while its `usage` and
 *    `num_turns` are the turn's own (see `running-cost`). A naive `SUM(costUsd)` over the events
 *    would scale with the square of the turn count, and reading the tuple as one running total
 *    re-bills the whole session on every quieter turn. Everything here works in DELTAS instead,
 *    computed once by `usageDeltas`.
 *
 * 3. **A reported dollar is not the user's bill.** Claude Code bills through a Claude subscription;
 *    `catalog.ts` makes the same point about its OpenRouter prices and refuses to show one without
 *    the harness's billing line beside it. Nothing here is a statement about money leaving an
 *    account — it is what the run would have cost at list price. `UsageCostBasis` keeps the two
 *    apart on every row so the UI can label them differently, which it does.
 */

/** How an agent kind's `usage` events behave, or that it emits none. Exhaustive over `AgentKind`, so
 *  a new engine cannot be added without answering the question. */
export type UsageSeriesKind =
  /** Each event carries the session's RUNNING TOTAL. Deltas are differences; a drop means a restart. */
  | "cumulative"
  /** Each event carries only its own turn. Deltas are the values themselves. */
  | "per-turn"
  /**
   * Claude's `result` message, which is neither of the above: its fields do not share a lifecycle.
   *
   * `total_cost_usd` is the query's RUNNING TOTAL ("each result carries the running total so far, so
   * read the latest result rather than summing across results" — the SDK's own doc comment), while
   * `usage` and `num_turns` are PER TURN and cover the main agent loop only ("MAIN AGENT LOOP ONLY —
   * excludes Task subagent … and is per-turn in streaming-input sessions"). Realm read the whole tuple
   * as one running total, so every turn that used fewer tokens than the turn before it looked like a
   * restart and re-billed the session's entire cost: a $512 session summed to $92,378.
   *
   * So the fields are read separately. Cost is differenced, and a drop in cost alone is the restart.
   * Tokens are taken as they come — unless the event says `cumulativeTokens`, which events written
   * since the adapter switched to `modelUsage` (every model the query used, sub-agents and cache
   * included, as running totals) do; those are differenced like cost. Turns are per turn either way.
   *
   * A repeat of an event already seen is skipped: the adapter restates the turn's `usage` once more
   * with the context measurement attached, and on a per-turn field that restatement would count the
   * turn twice.
   */
  | "running-cost"
  /** The adapter emits no `usage` event at all. Nothing to read; the session shows activity only. */
  | "none";

/** Where a dollar figure came from — carried beside every cost so the UI never presents an estimate
 *  as a report. `none` is NOT zero: it means the question cannot be answered for this session. */
export type UsageCostBasis = "reported" | "estimated" | "none";

export type UsageReporting = {
  series: UsageSeriesKind;
  /** Whether the adapter reports token counts we can bill against a catalog price. */
  tokens: boolean;
  /** The best basis available for this kind. `reported` still falls back to `estimated` for a
   *  session whose events happen to carry zeros, and to `none` when there are no events at all. */
  cost: UsageCostBasis;
};

/**
 * The table the whole module hangs on. Widening `AgentKindSchema` is a compile error here until the
 * new engine's reporting is stated — which is the point: a kind silently defaulting to "cumulative"
 * would produce confident, wrong dollars.
 *
 * `fake` is `per-turn` because that is what `fake-adapter.ts` actually does (a fixed
 * `{ costUsd: 0.001, … }` pushed once per turn). It is the dev harness's kind, and it earns its keep
 * here by being the one kind that exercises the per-turn branch.
 */
export const USAGE_REPORTING: Record<AgentKind, UsageReporting> = {
  claude: { series: "running-cost", tokens: true, cost: "reported" },
  codex: { series: "cumulative", tokens: true, cost: "estimated" },
  "acp:gemini": { series: "none", tokens: false, cost: "none" },
  "acp:cursor": { series: "none", tokens: false, cost: "none" },
  "acp:opencode": { series: "none", tokens: false, cost: "none" },
  "acp:copilot": { series: "none", tokens: false, cost: "none" },
  "acp:goose": { series: "none", tokens: false, cost: "none" },
  "acp:qwen": { series: "none", tokens: false, cost: "none" },
  "acp:grok": { series: "none", tokens: false, cost: "none" },
  "acp:fx": { series: "none", tokens: false, cost: "none" },
  "acp:deepseek": { series: "none", tokens: false, cost: "none" },
  "acp:openhands": { series: "none", tokens: false, cost: "none" },
  "acp:hermes": { series: "none", tokens: false, cost: "none" },
  "acp:antigravity": { series: "per-turn", tokens: true, cost: "estimated" },
  fake: { series: "per-turn", tokens: true, cost: "reported" },
};

/**
 * One `usage` event as the aggregator reads it, already in ONE token vocabulary whatever engine
 * wrote it (`usageSampleFromPayload` does the translating):
 *
 * - `inputTokens` is UNCACHED input only. `cacheReadTokens` and `cacheWriteTokens` are disjoint from
 *   it, so the three sum to everything the model was sent — Anthropic's split, which Codex's
 *   inclusive `inputTokens` is converted into.
 * - The cache fields are optional because events written before they were recorded have none, and
 *   `cacheSplit: false` says so where it matters: a Codex event without one counted its cached
 *   input INSIDE `inputTokens`, so pricing it all at the input rate would bill a 98%-cached session
 *   about eight times over.
 */
export type UsageSample = {
  ts: number; costUsd: number; inputTokens: number; outputTokens: number; numTurns: number;
  cacheReadTokens?: number; cacheWriteTokens?: number;
  /** `running-cost` only: this event's token fields are running totals (see `UsageSeriesKind`). */
  cumulativeTokens?: boolean;
  /** False when the engine counts cached input but this event predates Realm recording it. */
  cacheSplit?: boolean;
  /** The event's own seq, where the reader needs to know which turn a delta belongs to. */
  seq?: number;
};
/** What one event ADDED. Always non-negative; `ts` is the event's own, so deltas bucket by time. */
export type UsageDelta = {
  ts: number; costUsd: number; inputTokens: number; outputTokens: number; turns: number;
  cacheReadTokens: number; cacheWriteTokens: number;
  /** Carried from the sample: whether `inputTokens` can be priced as uncached input. */
  cacheSplit: boolean;
  /** Carried from the sample when it has one. */
  seq?: number;
};

const EMPTY_DELTA = { costUsd: 0, inputTokens: 0, outputTokens: 0, turns: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

const tokensOf = (s: UsageSample) => ({
  inputTokens: s.inputTokens, outputTokens: s.outputTokens,
  cacheReadTokens: s.cacheReadTokens ?? 0, cacheWriteTokens: s.cacheWriteTokens ?? 0,
});
type Tokens = ReturnType<typeof tokensOf>;
const ZERO_TOKENS: Tokens = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
const tokensDropped = (a: Tokens, prev: Tokens) => a.inputTokens < prev.inputTokens || a.outputTokens < prev.outputTokens
  || a.cacheReadTokens < prev.cacheReadTokens || a.cacheWriteTokens < prev.cacheWriteTokens;
const tokenDiff = (a: Tokens, base: Tokens): Tokens => ({
  inputTokens: Math.max(0, a.inputTokens - base.inputTokens), outputTokens: Math.max(0, a.outputTokens - base.outputTokens),
  cacheReadTokens: Math.max(0, a.cacheReadTokens - base.cacheReadTokens), cacheWriteTokens: Math.max(0, a.cacheWriteTokens - base.cacheWriteTokens),
});
/** How close to the last total a lower one must land to read as a resumed process restoring its
 *  saved total rather than one starting from zero. A fresh process's first turn is a turn's cost; a
 *  restored one is the session's total less whatever its save had not caught. */
const RESTORED_TOTAL = 0.9;
const signature = (s: UsageSample) => [s.costUsd, s.inputTokens, s.outputTokens, s.cacheReadTokens ?? 0, s.cacheWriteTokens ?? 0, s.numTurns, s.cumulativeTokens ? 1 : 0].join("|");

/**
 * Turn one session's `usage` events into per-event increments.
 *
 * For a `cumulative` series this is consecutive differences, with one wrinkle that is not
 * hypothetical: a resumed session can start a fresh process whose counters begin again at zero. A
 * cost or token value BELOW its predecessor is therefore a restart, not a refund — the new value is taken whole and
 * becomes the new baseline. Clamping to zero instead would silently drop everything a resumed session
 * went on to spend. `running-cost` (Claude) is documented on `UsageSeriesKind`.
 *
 * `samples` must be in event order (ascending `seq`, which is ascending `ts`). Callers that hold
 * events for several sessions must split them per session first: two sessions' running totals
 * interleaved would read as a storm of restarts.
 */
export function usageDeltas(samples: readonly UsageSample[], series: UsageSeriesKind): UsageDelta[] {
  if (series === "none") return [];
  if (series === "per-turn") {
    return samples.map((s) => ({
      ts: s.ts,
      costUsd: Math.max(0, s.costUsd), inputTokens: Math.max(0, s.inputTokens),
      outputTokens: Math.max(0, s.outputTokens), turns: Math.max(0, s.numTurns),
      cacheReadTokens: Math.max(0, s.cacheReadTokens ?? 0), cacheWriteTokens: Math.max(0, s.cacheWriteTokens ?? 0),
      cacheSplit: s.cacheSplit !== false, ...(s.seq === undefined ? {} : { seq: s.seq }),
    }));
  }
  if (series === "running-cost") {
    const out: UsageDelta[] = [];
    const seen = new Set<string>();
    let prevCost = 0;
    let prevTokens: Tokens = ZERO_TOKENS;
    for (const s of samples) {
      // Against EVERY earlier event, not just the last: the context restatement is sent after a
      // round trip, and can land after the next turn's own result.
      const sig = signature(s);
      if (seen.has(sig)) continue;
      seen.add(sig);
      // A drop in cost is a new process. One that starts from nothing (no saved total to resume
      // from) is billed whole; one that lands near where the last left off restored a slightly stale
      // saved total, and billing that whole would count the session twice — so it only re-baselines.
      const costUsd = s.costUsd >= prevCost ? s.costUsd - prevCost
        : s.costUsd >= prevCost * RESTORED_TOTAL ? 0 : s.costUsd;
      prevCost = s.costUsd;
      const now = tokensOf(s);
      let tokens: Tokens;
      if (s.cumulativeTokens) {
        // The same restore rule as cost: a resumed process's saved token totals are as stale as its
        // saved cost, and billing them whole re-counts every cache read the session ever made.
        tokens = !tokensDropped(now, prevTokens) ? tokenDiff(now, prevTokens)
          : totalTokens(now) >= totalTokens(prevTokens) * RESTORED_TOTAL ? ZERO_TOKENS : now;
        prevTokens = now;
      } else {
        tokens = tokenDiff(now, ZERO_TOKENS);
      }
      out.push({ ts: s.ts, costUsd: Math.max(0, costUsd), ...tokens, turns: Math.max(0, s.numTurns), cacheSplit: s.cacheSplit !== false, ...(s.seq === undefined ? {} : { seq: s.seq }) });
    }
    return out;
  }
  const out: UsageDelta[] = [];
  let prev: UsageSample = { ts: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 };
  for (const s of samples) {
    // A restart is judged on the whole tuple, not field by field: a turn that spends no output tokens
    // leaves that one field flat while the others climb, and treating THAT as a restart would re-add
    // the running total. Any money or token field going backwards is the signal.
    //
    // The turn count is left out: Codex's is the adapter's own counter and starts again at zero every
    // time Realm resumes a thread, while the thread's token totals carry on. Reading that drop as a
    // restart re-billed a scheduled session's whole history once a day.
    const restarted = s.costUsd < prev.costUsd || tokensDropped(tokensOf(s), tokensOf(prev));
    const base: UsageSample = restarted ? { ts: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, numTurns: 0 } : prev;
    out.push({
      ts: s.ts,
      costUsd: Math.max(0, s.costUsd - base.costUsd),
      ...tokenDiff(tokensOf(s), tokensOf(base)),
      turns: Math.max(0, s.numTurns - base.numTurns),
      cacheSplit: s.cacheSplit !== false, ...(s.seq === undefined ? {} : { seq: s.seq }),
    });
    prev = s;
  }
  return out;
}

/**
 * One persisted `usage` payload as a `UsageSample`, in the shared token vocabulary.
 *
 * Codex counts cached input INSIDE `inputTokens` (OpenAI's convention; map-codex.ts carries the
 * split beside it as `cacheReadTokens`), so the uncached part is what is left once the cache is taken
 * out. A Codex event from before the split was recorded keeps its inclusive count and is marked
 * `cacheSplit: false`, so nothing prices it as if it were all uncached. Every other engine already
 * reports uncached input.
 */
export function usageSampleFromPayload(agentKind: AgentKind, ts: number, p: {
  costUsd?: unknown; inputTokens?: unknown; outputTokens?: unknown; numTurns?: unknown;
  cacheReadTokens?: unknown; cacheWriteTokens?: unknown; cumulativeTokens?: unknown;
}): UsageSample {
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const hasSplit = typeof p.cacheReadTokens === "number";
  const cacheRead = n(p.cacheReadTokens), cacheWrite = n(p.cacheWriteTokens);
  const inclusive = agentKind === "codex";
  return {
    ts, costUsd: n(p.costUsd), outputTokens: n(p.outputTokens), numTurns: n(p.numTurns),
    inputTokens: inclusive && hasSplit ? Math.max(0, n(p.inputTokens) - cacheRead - cacheWrite) : n(p.inputTokens),
    cacheReadTokens: cacheRead, cacheWriteTokens: cacheWrite,
    ...(p.cumulativeTokens === true ? { cumulativeTokens: true } : {}),
    ...(inclusive && !hasSplit ? { cacheSplit: false } : {}),
  };
}

/** Add up deltas. Separate from `usageDeltas` because the page sums the same deltas three ways —
 *  per session, per time bucket, per breakdown key — and each of those is a different grouping of
 *  one list, never a second reading of the events. */
export function sumDeltas(deltas: readonly UsageDelta[]): Omit<UsageDelta, "ts" | "cacheSplit" | "seq"> {
  return deltas.reduce((a, d) => ({
    costUsd: a.costUsd + d.costUsd, inputTokens: a.inputTokens + d.inputTokens,
    outputTokens: a.outputTokens + d.outputTokens, turns: a.turns + d.turns,
    cacheReadTokens: a.cacheReadTokens + d.cacheReadTokens, cacheWriteTokens: a.cacheWriteTokens + d.cacheWriteTokens,
  }), { ...EMPTY_DELTA });
}

/** Every token a delta or a total covers: uncached input, both cache halves, and output. */
export const totalTokens = (t: { inputTokens: number; outputTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number }): number =>
  t.inputTokens + t.outputTokens + (t.cacheReadTokens ?? 0) + (t.cacheWriteTokens ?? 0);

export type UsagePrice = {
  priceIn: number | null; priceOut: number | null;
  /** Per million cached-input tokens read, and written. Optional: a catalog row from before these
   *  were parsed has neither, and a model may quote none. */
  priceCacheRead?: number | null; priceCacheWrite?: number | null;
};

/**
 * List-price cost for a token count, or `null` when the catalog quoted no price for the model.
 *
 * `null` and `0` are different answers and stay different all the way to the screen: a free tier is
 * a real zero, an unknown model is a gap. Prices are per MILLION tokens (`ModelInfo.priceIn`), which
 * is the unit `catalog.ts` already converted to so that no caller multiplies by 1e6 twice.
 *
 * Cached tokens are priced at the catalog's cache rates. Where the catalog quotes none, they fall
 * back to the input rate — an upper bound rather than a guess at a discount nobody stated.
 */
export function estimateCostUsd(
  inputTokens: number, outputTokens: number,
  price: UsagePrice | null,
  cache: { read: number; write: number } = { read: 0, write: 0 },
): number | null {
  if (!price || (price.priceIn === null && price.priceOut === null)) return null;
  const perM = (n: number, rate: number | null | undefined) => (rate ?? 0) * (n / 1_000_000);
  return perM(inputTokens, price.priceIn) + perM(outputTokens, price.priceOut)
    + perM(cache.read, price.priceCacheRead ?? price.priceIn)
    + perM(cache.write, price.priceCacheWrite ?? price.priceIn);
}

/** What one Codex credit is shown as on Codex's usage dashboard ("6,054 credits, Est. $302.72"). */
export const CODEX_CREDIT_USD = 0.05;

/**
 * Codex's own rate card, in credits per million tokens, keyed by `canonicalModelKey`.
 *
 * Codex bills a ChatGPT workspace in credits, not at the API's list price, and for the Sol models the
 * card runs 25% over the catalog's API row (GPT-6.1 Sol: 50 / 2.5 / 250 credits, $2.50 / $0.125 /
 * $12.50, against OpenRouter's $2 / $0.10 / $10). Priced from the catalog, a Codex session read a
 * fifth low against the dashboard. Cache writes are not charged. GPT-6.2 Sol is not on the published
 * card yet; its row is the one that reproduces the dashboard's credits for Dec 2 and 3 2026 to within
 * 1.2% from the rollouts' own token counts (`usage.test.ts`). A model missing here keeps the catalog's price.
 */
const CODEX_RATE_CARD: Record<string, { input: number; cached: number; output: number }> = {
  "6-gpt-sol": { input: 50, cached: 5, output: 250 },
  "6.1-gpt-sol": { input: 50, cached: 2.5, output: 250 },
  "6.2-gpt-sol": { input: 50, cached: 2.5, output: 250 },
};

/** A Codex model's rate-card price in dollars per million tokens, or null when the card has no row. */
export function codexRateCardPrice(model: string): UsagePrice | null {
  const row = CODEX_RATE_CARD[canonicalModelKey(model)];
  if (!row) return null;
  return {
    priceIn: row.input * CODEX_CREDIT_USD, priceOut: row.output * CODEX_CREDIT_USD,
    priceCacheRead: row.cached * CODEX_CREDIT_USD, priceCacheWrite: 0,
  };
}

/* ────────────────────────────── time buckets ────────────────────────────── */

export const USAGE_BUCKETS = ["day", "week", "month"] as const;
export const UsageBucketSchema = z.enum(USAGE_BUCKETS);
export type UsageBucketKind = z.infer<typeof UsageBucketSchema>;

/**
 * The start of the bucket a timestamp falls in, in the LOCAL zone.
 *
 * Local rather than UTC because the user reads "yesterday" off a wall clock, and a UTC day boundary
 * would file an 8pm PDT session under tomorrow. `new Date(y, m, d)` is the local-midnight
 * constructor, so DST transitions land on the right day without arithmetic on 86_400_000 — a
 * fixed-length day is exactly what breaks twice a year.
 *
 * Weeks start Monday: `getDay()` returns 0 for Sunday, so the shift is `(day + 6) % 7`.
 */
export function bucketStart(ts: number, kind: UsageBucketKind): number {
  const d = new Date(ts);
  if (kind === "month") return new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  if (kind === "week") {
    const back = (d.getDay() + 6) % 7;
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() - back).getTime();
  }
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** The bucket after this one. Same local-calendar arithmetic, for the same DST reason. */
export function bucketNext(start: number, kind: UsageBucketKind): number {
  const d = new Date(start);
  if (kind === "month") return new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + (kind === "week" ? 7 : 1)).getTime();
}

/**
 * Every bucket start from `from` to `to` inclusive of the bucket `to` lands in.
 *
 * The series is built from the RANGE, not from the data, so a week with no sessions renders as a gap
 * in the chart rather than vanishing and silently compressing the axis. Capped at `limit` buckets so
 * a range typed as "since 1970" cannot allocate for years.
 */
export function bucketRange(from: number, to: number, kind: UsageBucketKind, limit = 800): number[] {
  const out: number[] = [];
  let cur = bucketStart(from, kind);
  const end = bucketStart(to, kind);
  while (cur <= end && out.length < limit) { out.push(cur); cur = bucketNext(cur, kind); }
  return out;
}

/** Presets for the range row, newest-first as the picker lists them. `null` days means all of time. */
export const USAGE_RANGES = [
  { id: "7d", label: "Last 7 days", days: 7 },
  { id: "30d", label: "Last 30 days", days: 30 },
  { id: "90d", label: "Last 90 days", days: 90 },
  { id: "all", label: "All time", days: null },
] as const;
export type UsageRangeId = (typeof USAGE_RANGES)[number]["id"];

/** The bucket that keeps a range readable: days for a week or a month, weeks for a quarter, months
 *  for all of time. A 90-day range drawn in days is 90 columns in a settings pane — unreadable. */
export function defaultBucketFor(days: number | null): UsageBucketKind {
  if (days === null) return "month";
  if (days <= 31) return "day";
  if (days <= 120) return "week";
  return "month";
}

/* ──────────────────────────── days used ──────────────────────────── */

/**
 * One calendar day Realm saw use, and how much.
 *
 * `day` is a LOCAL calendar date as `YYYY-MM-DD`, not an epoch, and that is the whole reason this is
 * its own shape rather than a slice of the summary's series. A heat map's cell IS a day on a wall
 * calendar — the reader is looking for "the week I was heads-down" — and an epoch would have to be
 * converted back to one on the client, in a zone that may not be the one the row was filed under.
 * Realm runs on the machine whose calendar this is, so the server's local zone is the right one and
 * the string carries the answer rather than the arithmetic.
 *
 * `messages` is the intensity: user messages sent that day. Deliberately not tokens or dollars —
 * nine of the eleven engines report neither, and a year of "how much did I use this" that went blank
 * for every Cursor session would be measuring the reporting rather than the use. A message sent is a
 * message sent whatever ran it.
 */
export type UsageDay = { day: string; messages: number; sessions: number };

export const UsageDaySchema = z.object({
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  messages: z.number().int().nonnegative(),
  sessions: z.number().int().nonnegative(),
});

/** How far back the activity calendar reaches. A year, so the graph is one row of weeks per month
 *  and a full seasonal cycle fits — the same window every contribution graph has settled on. */
export const USAGE_CALENDAR_DAYS = 371; // 53 whole weeks, so the grid starts on a week boundary

/** A local date as `YYYY-MM-DD`. The one place the format is written, so the server's grouping and
 *  the client's grid can never disagree about what a day is called. */
export function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Every day key from `from` to `to` inclusive, in local-calendar order. Built from the RANGE rather
 *  than from the data, exactly as `bucketRange` is: a quiet week has to stay visible as a gap. */
export function dayRange(from: number, to: number, limit = 800): string[] {
  const out: string[] = [];
  const d = new Date(from);
  d.setHours(0, 0, 0, 0);
  const end = new Date(to);
  end.setHours(0, 0, 0, 0);
  while (d.getTime() <= end.getTime() && out.length < limit) {
    out.push(dayKey(d.getTime()));
    d.setDate(d.getDate() + 1);
  }
  return out;
}

/**
 * The intensity ladder a calendar cell is painted at: 0 for a day with nothing, then four steps.
 *
 * Thresholds are RELATIVE to the reader's own busiest day rather than fixed, because "a lot of Realm"
 * is not a constant — twelve messages is a heavy day for one person and a quiet hour for another, and
 * a fixed scale would paint one calendar solid and the other blank. The quartiles are of the maximum,
 * not of the distribution: a median-based scale makes a typical day look extreme, which is the wrong
 * lie for a graph whose whole job is to show where the peaks were.
 */
export function activityLevel(messages: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (messages <= 0) return 0;
  if (max <= 0) return 0;
  const f = messages / max;
  if (f <= 0.25) return 1;
  if (f <= 0.5) return 2;
  if (f <= 0.75) return 3;
  return 4;
}

/* ──────────────────────────── records: the page about you ──────────────────────────── */

/**
 * The day after a `dayKey`, on the local calendar.
 *
 * Through the date constructor at noon, never by adding 86,400,000 to a midnight: the night the
 * clocks change, a fixed-length day lands on the same date twice or skips one, and a streak that
 * broke every March would be a bug nobody could reproduce in October.
 */
export function nextDayKey(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return dayKey(new Date(y!, m! - 1, d! + 1, 12).getTime());
}

/** A streak: how many days in a row, and which days. Both ends are null when the count is zero. */
export type UsageStreakRun = { days: number; from: string | null; to: string | null };

/**
 * Runs of consecutive days with activity, from the days that had any.
 *
 * `current` is the run that is still alive: one ending today, or ending YESTERDAY when today has
 * nothing in it yet. The second half is the whole difficulty. Counting only runs that reach today
 * would read every streak as broken from midnight until the first message of the morning — a
 * figure that is wrong for most of the hours anyone looks at it. A run whose last day is before
 * yesterday is over, and the current streak is zero.
 *
 * `longest` is the longest run ever, the most recent one when two tie: a record you are close to is
 * more worth showing than the same length three years ago.
 *
 * `days` are LOCAL calendar dates (`dayKey`), the same days the activity calendar draws, so the
 * streak and the grid beside it can never disagree about which days were used. Days after `today`
 * are ignored rather than trusted — a clock that was wrong once must not hand out a streak.
 */
export function usageStreaks(days: Iterable<string>, today: string): { current: UsageStreakRun; longest: UsageStreakRun } {
  const sorted = [...new Set(days)].filter((d) => d <= today).sort();
  let longest: UsageStreakRun = { days: 0, from: null, to: null };
  let run: UsageStreakRun = { days: 0, from: null, to: null };
  for (const day of sorted) {
    run = run.to !== null && nextDayKey(run.to) === day
      ? { days: run.days + 1, from: run.from, to: day }
      : { days: 1, from: day, to: day };
    if (run.days >= longest.days) longest = run;
  }
  const alive = run.to !== null && (run.to === today || nextDayKey(run.to) === today);
  return { current: alive ? run : { days: 0, from: null, to: null }, longest };
}

/** How many entries each of the page's "most used" lists carries. */
export const USAGE_RECORDS_TOP = 6;

const DayKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const StreakRunSchema = z.object({ days: z.number().int().nonnegative(), from: DayKeySchema.nullable(), to: DayKeySchema.nullable() });

/**
 * Everything the page about you counts, over all of time.
 *
 * One payload for the same reason `usage.summary` is one: the five figures sit side by side, and two
 * reads taken a moment apart could disagree about a turn that finished in between.
 *
 * What is measured, and what it can claim:
 *
 * - `tokens` and `peakDay` come from the `usage` events, and so from the two engines that send any
 *   (`USAGE_REPORTING`). They are what was REPORTED, never an estimate of the rest — the sessions
 *   they cannot see are counted in `unmeasuredSessions` so the page can say so. `peakDay` is null
 *   when nothing ever reported a token, which is an unknown, not a zero.
 * - `longestTurn` comes from the session's own status rail, which Realm writes for every engine.
 *   It is WORKING time: the stretch the agent spent waiting on a permission is taken out, because a
 *   turn left on a prompt overnight measures the night, not the work.
 * - `streak` comes from sent messages, the measure the activity calendar uses (`usage.activeDays`).
 * - `models` and `efforts` rank by messages sent, which every engine has; a session that changed
 *   model halfway is filed under the one it ended on, because that is the one its row holds.
 * - `skills` counts the times an agent loaded a skill through its `Skill` tool. Realm's own library
 *   namespace (`realm:`) is dropped, so a skill counts once whichever route loaded it.
 */
export const UsageRecordsSchema = z.object({
  tokens: z.object({ input: z.number().nonnegative(), output: z.number().nonnegative() }),
  /** Sessions on an engine that reports no usage at all — their tokens are unknown, not zero. */
  unmeasuredSessions: z.number().int().nonnegative(),
  peakDay: z.object({ day: DayKeySchema, tokens: z.number().nonnegative() }).nullable(),
  longestTurn: z.object({
    ms: z.number().nonnegative(), endedAt: z.number().int(),
    sessionId: z.string(), title: z.string(), spaceId: z.string(),
  }).nullable(),
  streak: z.object({ current: StreakRunSchema, longest: StreakRunSchema }),
  models: z.array(z.object({ key: z.string(), label: z.string(), messages: z.number().int(), sessions: z.number().int() })),
  efforts: z.array(z.object({ effort: z.string(), messages: z.number().int(), sessions: z.number().int() })),
  skills: z.array(z.object({ name: z.string(), uses: z.number().int() })),
  tools: z.array(z.object({ name: z.string(), calls: z.number().int() })),
});
export type UsageRecords = z.infer<typeof UsageRecordsSchema>;

/** A skill's name as the page lists it: what the `Skill` tool was handed, without the slash a
 *  command carries or Realm's own plugin namespace, which is a fact about how the skill was
 *  delivered rather than about which skill it is. Another plugin's namespace stays: it is part of
 *  what tells two skills of the same name apart. */
export function skillUseName(raw: string): string {
  return raw.trim().replace(/^\//, "").replace(/^realm:/, "");
}

/* ────────────────────────────── budget ────────────────────────────── */

/** `settings` row holding the budget. Generic table, so no migration (the `models.catalog` posture). */
export const USAGE_BUDGET_KEY = "usage.budget";

/**
 * A monthly ceiling and the fractions of it worth interrupting the user for.
 *
 * `monthlyUsd: null` means no budget — the page still reports, it just draws no meter and fires no
 * notification. Thresholds are fractions (0.8 = 80%), sorted and de-duplicated on write so the
 * crossing check can walk them in order.
 *
 * The honesty caveat the UI must repeat: for `codex` the spend being measured is ESTIMATED from
 * catalog list prices, so a budget alert is an alert about an estimate. That is worth having and
 * worth labelling; it is not worth pretending otherwise.
 */
export const UsageBudgetSchema = z.object({
  monthlyUsd: z.number().nonnegative().nullable().default(null),
  /**
   * Deliberately permissive per item: the range rule lives in `normalizeThresholds` alone, and this
   * array only has to be an array of numbers.
   *
   * Enforcing `gt(0).lte(2)` here as well made ONE bad threshold fail the whole object, which
   * `parseUsageBudget` then answered with the default — so a client that sent `[0.5, 99]` alongside a
   * perfectly good $50 ceiling silently lost the ceiling too. Filtering the offending entry and
   * keeping the rest is both what the user meant and what the write path already promised by
   * answering with the stored budget.
   */
  thresholds: z.array(z.number()).default([0.5, 0.8, 1]),
  /** Whether estimated spend counts toward the budget. Off means only `reported` dollars do — the
   *  strict reading, which for today's engines means Claude alone. */
  includeEstimated: z.boolean().default(true),
});
export type UsageBudget = z.infer<typeof UsageBudgetSchema>;

export const DEFAULT_USAGE_BUDGET: UsageBudget = { monthlyUsd: null, thresholds: [0.5, 0.8, 1], includeEstimated: true };

/** Parse a stored budget, falling back to the default rather than throwing: the `settings` table is
 *  user-editable JSON and a bad row must not take the page down (`SettingsStore.getIds`' posture). */
export function parseUsageBudget(raw: unknown): UsageBudget {
  const parsed = UsageBudgetSchema.safeParse(raw);
  if (!parsed.success) return { ...DEFAULT_USAGE_BUDGET };
  return { ...parsed.data, thresholds: normalizeThresholds(parsed.data.thresholds) };
}

export function normalizeThresholds(thresholds: readonly number[]): number[] {
  return [...new Set(thresholds.filter((t) => t > 0 && t <= 2))].sort((a, b) => a - b);
}

/**
 * The thresholds crossed by moving from `before` to `after` spend against `monthlyUsd`.
 *
 * Takes both endpoints rather than just the new total so the caller fires ONE notification per
 * crossing: re-deriving "are we over 80%?" from the total alone would re-fire on every subsequent
 * usage event for the rest of the month. Returns them in ascending order, so a single expensive turn
 * that vaults 50% and 80% at once reports both.
 */
export function thresholdsCrossed(before: number, after: number, budget: UsageBudget): number[] {
  if (budget.monthlyUsd === null || budget.monthlyUsd <= 0 || after <= before) return [];
  return normalizeThresholds(budget.thresholds)
    .filter((t) => { const at = t * budget.monthlyUsd!; return before < at && after >= at; });
}

/* ────────────────────────────── formatting ────────────────────────────── */

/**
 * Money, at the precision the number deserves.
 *
 * Agent runs cost fractions of a cent often enough that a flat 2dp renders a whole page of `$0.00`,
 * which reads as "nothing was spent" rather than "less than a cent". Sub-cent values keep enough
 * digits to be a number; everything else is the ordinary 2dp, and thousands get a separator.
 */
export function formatUsd(usd: number): string {
  const abs = Math.abs(usd);
  if (abs === 0) return "$0.00";
  if (abs < 0.01) return `$${usd.toFixed(4)}`;
  if (abs < 1000) return `$${usd.toFixed(2)}`;
  return `$${usd.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Token counts, compacted. `formatContext` in catalog.ts does this for context WINDOWS (round
 *  numbers by construction); usage counts are arbitrary, so this keeps a decimal where it matters. */
export function formatTokens(n: number): string {
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1).replace(/\.0$/, "")}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (n >= 10_000) return `${Math.round(n / 1000)}K`;
  if (n >= 1000) return `${(n / 1000).toFixed(1).replace(/\.0$/, "")}K`;
  return n.toLocaleString();
}

/* ────────────────────────────── the page's payload ────────────────────────────── */

/** One breakdown axis. Each is a grouping of the SAME deltas, never a re-read of the events. */
export const USAGE_DIMENSIONS = ["agent", "model", "space", "environment", "host"] as const;
export const UsageDimensionSchema = z.enum(USAGE_DIMENSIONS);
export type UsageDimension = z.infer<typeof UsageDimensionSchema>;

/**
 * How many series a stacked chart may carry before the tail folds into "Other".
 *
 * Eight is the categorical palette's hard ceiling — a ninth hue is indistinguishable from an
 * existing one under simulated colour-vision deficiency — and the eighth slot is reserved for
 * "Other" itself, so seven real series is the cap.
 */
export const USAGE_SERIES_CAP = 7;
export const USAGE_OTHER_KEY = "__other__";

export const UsageTotalsSchema = z.object({
  costUsd: z.number(),
  /** The `reported` half of `costUsd` — dollars an agent actually stated. */
  reportedUsd: z.number(),
  /** The `estimated` half — catalog list price applied to reported tokens. */
  estimatedUsd: z.number(),
  /** Uncached input. The two cache fields are disjoint from it (see `UsageSample`). */
  inputTokens: z.number(),
  outputTokens: z.number(),
  cacheReadTokens: z.number(),
  cacheWriteTokens: z.number(),
  turns: z.number(),
  sessions: z.number(),
  /** Sessions in this group whose engine reports no usage at all. Their tokens and dollars are not
   *  zero, they are UNKNOWN, and the UI says so instead of drawing a zero-height bar. */
  unmeasuredSessions: z.number(),
  /** Time the agent worked on turns that finished in range (`turnDurations`). Realm writes the status
   *  rows itself, so every engine has a runtime, whether or not it reports usage. */
  runtimeMs: z.number(),
});
export type UsageTotals = z.infer<typeof UsageTotalsSchema>;

export const UsageSeriesPointSchema = z.object({ bucket: z.number().int(), totals: UsageTotalsSchema });
export const UsageBreakdownRowSchema = z.object({
  key: z.string(),
  label: z.string(),
  /**
   * The row's categorical palette slot, assigned by the server and stable across queries.
   *
   * This exists to defeat recolour-on-filter: if the client coloured by row index after sorting the
   * table by spend, a reader who learned "Codex is orange" would watch it turn green the moment a
   * different range put another engine on top. Rows are emitted in an INTRINSIC order (engines in
   * `SELECTABLE_AGENT_KINDS` order, spaces in their own sort order, models and checkouts
   * alphabetically) and the slot follows that, so re-sorting the table for display repaints nothing
   * and changing the range only moves a colour when the set of rows itself changes.
   *
   * `USAGE_SERIES_CAP` is the last real slot; the folded "Other" row always takes the one after it.
   */
  colorIndex: z.number().int(),
  totals: UsageTotalsSchema,
  /** Per-bucket values for this row, aligned index-for-index with `buckets` — what the stacked
   *  columns and the row's sparkline both draw, in both metrics so the toggle costs no round trip. */
  buckets: z.array(z.object({ costUsd: z.number(), tokens: z.number() })),
  /** Host rows only, and only for a cloud host: what its runtime cost in compute. Null until a rate for
   *  that host is known, and then the page says "runtime only" rather than pricing it with a guess. */
  computeUsd: z.number().nullable().optional(),
});
export type UsageBreakdownRow = z.infer<typeof UsageBreakdownRowSchema>;

export const UsageSessionRowSchema = z.object({
  id: z.string(), title: z.string(), spaceId: z.string(), spaceName: z.string(),
  agentKind: AgentKindSchema, model: z.string().nullable(),
  totals: UsageTotalsSchema, createdAt: z.number().int(), updatedAt: z.number().int(),
});
export type UsageSessionRow = z.infer<typeof UsageSessionRowSchema>;

/**
 * Codex run outside Realm (Codex Desktop, `codex exec`, the TUI), read from the rollouts Codex writes
 * to `$CODEX_HOME/sessions`. Kept beside Realm's figures, never inside them: `totals`, the series and
 * the breakdowns stay what Realm ran, and the page draws this as its own labelled series and row.
 * `sources` splits it by the client that ran it, as the rollout's `originator` names it.
 */
export const UsageOutsideSchema = z.object({
  totals: UsageTotalsSchema,
  buckets: z.array(z.object({ costUsd: z.number(), tokens: z.number() })),
  sources: z.array(z.object({ key: z.string(), label: z.string(), sessions: z.number(), costUsd: z.number(), tokens: z.number() })),
});
export type UsageOutside = z.infer<typeof UsageOutsideSchema>;

export const UsageActivitySchema = z.object({
  toolCalls: z.number(), userMessages: z.number(), errors: z.number(),
  /** Proxied MCP calls in range (`mcp_call_log`), with how many failed and the median duration. */
  mcpCalls: z.number(), mcpFailures: z.number(), mcpMedianMs: z.number(),
  topTools: z.array(z.object({ name: z.string(), calls: z.number() })),
  topMcpServers: z.array(z.object({ name: z.string(), calls: z.number(), failures: z.number() })),
});

export const UsageBudgetStateSchema = z.object({
  budget: UsageBudgetSchema,
  /** Spend in the CURRENT calendar month, whatever the page's range is — a budget is a monthly fact
   *  and must not move when the reader changes the chart's range. */
  monthSpendUsd: z.number(),
  monthStart: z.number().int(),
  /** Straight-line projection to month end from the elapsed fraction, or null on the first day
   *  (where the projection would be a division by nearly zero and would read as nonsense). */
  projectedUsd: z.number().nullable(),
});

export const UsageSummarySchema = z.object({
  from: z.number().int(), to: z.number().int(), bucket: UsageBucketSchema,
  /** Bucket starts covering the whole range, so empty buckets stay visible as gaps. */
  buckets: z.array(z.number().int()),
  totals: UsageTotalsSchema,
  series: z.array(UsageSeriesPointSchema),
  breakdowns: z.record(UsageDimensionSchema, z.array(UsageBreakdownRowSchema)),
  sessions: z.array(UsageSessionRowSchema),
  activity: UsageActivitySchema,
  budget: UsageBudgetStateSchema,
  /** Agent kinds present in range that report no usage, so the page can name them in its caveat
   *  rather than leaving the reader to wonder why Cursor is missing from the spend chart. */
  unmeasuredKinds: z.array(AgentKindSchema),
  /** Models seen in range with no catalog price — the reason an estimate is missing. */
  unpricedModels: z.array(z.string()),
  /** Tokens counted but not priced, because the event recorded no cache split (`UsageSample`). */
  unsplitTokens: z.number().default(0),
  /** Claude sessions whose in-range tokens include events that counted only the main loop's uncached
   *  input — every Claude event before `cumulativeTokens`. Their DOLLARS are whole; their token
   *  counts are low, and the page says so rather than presenting them as complete. */
  mainLoopOnlySessions: z.number().default(0),
  /** Codex use from outside Realm in range, or null when there was none or the page is scoped to a
   *  space (work outside Realm belongs to no space). */
  outside: UsageOutsideSchema.nullable().default(null),
});
export type UsageSummary = z.infer<typeof UsageSummarySchema>;
