import {
  AGENT_META, USAGE_BUCKETS, USAGE_DIMENSIONS, USAGE_RANGES, defaultBucketFor, formatTokens, formatUsd,
  parseUsageBudget, totalTokens, WATER_SOURCES, formatWater, waterEstimateMl,
  type UsageBreakdownRow, type UsageBucketKind, type UsageBudget, type UsageDimension, type UsageOutside, type UsageRangeId, type UsageSummary,
} from "@realm/contracts";
import { Icon } from "@realm/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useApp } from "../../../state/store";
import { formatDuration } from "../../session/tool-group";
import { Sparkline, seriesColor } from "./Charts";
import { SpendChart, type SpendSeries } from "./SpendChart";
import { ActivityCalendar } from "./ActivityCalendar";
import { PlanCard } from "./PlanCard";
import { basisLine } from "./basis-line";
import { CloudSpendCard } from "./CloudSpendCard";

/**
 * Settings ▸ Usage, in the order a person asks the questions:
 *
 *   1. **How much of my plan is left, and when does it come back?** — `PlanCard`, per engine, first.
 *   2. **What did it come to?** — four figures for the chosen range, then the same over time.
 *   3. **Where did it go?** — by engine, model, space or checkout, and the heaviest sessions, each of
 *      which opens.
 *   4. **Am I inside what I meant to spend?** — the monthly budget, against the calendar month.
 *   5. **How much did I use it?** — the days and the activity, which every engine has.
 *   6. **What can these numbers not say?** — named at the foot, never left as a puzzle.
 *
 * Honesty rules, none of them decoration:
 *
 * - **A dollar here is list price, not a bill.** Claude reports what its run would cost at API rates
 *   whatever plan it is on; Codex's is priced from the catalog. On a subscription neither is money
 *   leaving an account, and the figure's own caption says which it is.
 * - **Nine of the eleven engines report no usage at all.** Their sessions are counted, and named, and
 *   never contribute a `$0.00`.
 * - **Every chart has a table twin**, and every figure is text: colour never carries a value alone.
 *
 * One toolbar scopes everything under it. The plan limits above it are not scoped by it — a quota is
 * the account's now, whatever range the chart is showing.
 */

type Metric = "cost" | "tokens";

const DIMENSION_LABEL: Record<UsageDimension, string> = {
  agent: "Engine", model: "Model", space: "Space", environment: "Checkout", host: "Host",
};
const BUCKET_LABEL: Record<UsageBucketKind, string> = { day: "Day", week: "Week", month: "Month" };
const RANGE_SHORT: Record<UsageRangeId, string> = { "7d": "7 days", "30d": "30 days", "90d": "90 days", all: "All time" };

export function UsagePanel() {
  const usageSummary = useApp((s) => s.usageSummary);
  const refreshPlanLimits = useApp((s) => s.refreshPlanLimits);
  const setUsageBudget = useApp((s) => s.setUsageBudget);
  const run = useApp((s) => s.run);
  const spaces = useApp((s) => s.spaces);
  const activeSpaceId = useApp((s) => s.activeSpaceId);
  const claudePlan = useApp((s) => s.planLimits.find((r) => r.agentKind === "claude")?.subscriptionType ?? null);

  const [rangeId, setRangeId] = useState<UsageRangeId>("30d");
  /** The reader's own bucket, or null to follow the range's default. Reset when the range changes:
   *  "day" chosen for a week stops being a sensible choice the moment the range is all of time. */
  const [bucketChoice, setBucketChoice] = useState<UsageBucketKind | null>(null);
  const [scope, setScope] = useState<string>("all");
  const [metric, setMetric] = useState<Metric>("cost");
  const [dimension, setDimension] = useState<UsageDimension>("agent");
  const [data, setData] = useState<UsageSummary | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cloudTick, setCloudTick] = useState(0);

  const range = USAGE_RANGES.find((r) => r.id === rangeId) ?? USAGE_RANGES[1];
  const bucket = bucketChoice ?? defaultBucketFor(range.days);
  // The window is computed from the READER's clock: "last 7 days" is a fact about where they are
  // sitting, and the server has no business guessing a zone (see the `usage.summary` contract).
  const window = useMemo(() => {
    const to = Date.now();
    // `days: null` is all-time. Epoch 0 rather than the oldest row: the server builds the bucket
    // series from the RANGE, and `bucketRange`'s cap keeps that bounded however far back it reaches.
    const from = range.days === null ? 0 : new Date(new Date().setHours(0, 0, 0, 0) - (range.days - 1) * 86_400_000).getTime();
    return { from, to };
  }, [range.days]);

  // A stale answer must never overwrite a fresh one: switching range twice quickly can land the
  // slower first request last, and the page would then show a slice nobody asked for.
  const requestSeq = useRef(0);
  const load = useCallback(async () => {
    const seq = ++requestSeq.current;
    setLoading(true);
    try {
      const next = await usageSummary({ from: window.from, to: window.to, bucket, spaceId: scope === "all" ? null : scope, profileId: null });
      if (seq === requestSeq.current) { setData(next); setError(null); }
    } catch (e) {
      if (seq === requestSeq.current) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, [usageSummary, window, bucket, scope]);

  useEffect(() => { void load(); }, [load]);
  /* The plan quota, read when the tab opens — which is also when the server catches up on what Codex
     wrote to disk. Live changes arrive on `limits.changed`. Not part of `load`: a quota has no range. */
  useEffect(() => { void run(refreshPlanLimits); }, [run, refreshPlanLimits]);

  const refresh = () => { void load(); void run(refreshPlanLimits); setCloudTick((t) => t + 1); };

  const scopeName = scope === "all" ? "All spaces" : spaces.find((x) => x.id === scope)?.name ?? "All spaces";

  return (
    <div className="form usage-panel sp-usage" data-loading={loading && data !== null ? "" : undefined}>
      <div className="sp-lede">{basisLine(claudePlan)}
        <span className="sp-info" title="Claude Code and Codex on a subscription are billed by the plan. Codex is priced at its own credit rates. Some engines report no usage at all."><Icon name="info" size={14} /></span>
      </div>

      {/* One toolbar, above everything it scopes. Never inside a card, never per chart. */}
      <div className="filters" role="group" aria-label="Usage filters">
        <fieldset className="sp-seg">
          <legend className="visually-hidden">Time range</legend>
          {USAGE_RANGES.map((r) => (
            <label key={r.id} data-on={r.id === rangeId || undefined}>
              <input type="radio" name="usage-range" value={r.id} aria-label={r.label} checked={r.id === rangeId}
                onChange={() => { setRangeId(r.id); setBucketChoice(null); }} />
              {RANGE_SHORT[r.id]}
            </label>
          ))}
        </fieldset>
        <label className="sp-btn secondary drop" style={{ position: "relative" }}>
          {scopeName}<Icon name="chevronDown" size={14} className="sp-glyph" />
          <span className="visually-hidden">Scope</span>
          <select value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Scope"
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, cursor: "default" }}>
            <option value="all">All spaces</option>
            {spaces.map((s) => <option key={s.id} value={s.id}>{s.name}{s.id === activeSpaceId ? " (current)" : ""}</option>)}
          </select>
        </label>
        <fieldset className="sp-seg end">
          <legend className="visually-hidden">Metric</legend>
          {(["cost", "tokens"] as Metric[]).map((m) => (
            <label key={m} data-on={m === metric || undefined}>
              <input type="radio" name="usage-metric" value={m} checked={m === metric} onChange={() => setMetric(m)} />
              {m === "cost" ? "Spend" : "Tokens"}
            </label>
          ))}
        </fieldset>
        <button type="button" className="sp-btn ghost sm" onClick={refresh}>
          <Icon name="reload" size={14} className="sp-glyph" />Refresh
        </button>
      </div>

      {error !== null && (
        <p className="usage-error" role="alert">
          Usage could not be read: {error}{" "}
          <button type="button" className="btn btn-quiet" onClick={() => void load()}>Try again</button>
        </p>
      )}
      {data === null
        ? error === null && <UsageSkeleton />
        : <Stats data={data} />}

      {data !== null && (
        <UsageBody data={data} metric={metric} dimension={dimension} setDimension={setDimension}
          bucket={bucket} setBucketChoice={setBucketChoice} cloudTick={cloudTick}
          onSaveBudget={(b) => run(async () => { await setUsageBudget(b); await load(); })} />
      )}
    </div>
  );
}

/** The first read, before any figure exists: the strip's own shape, so nothing moves when it lands. */
function UsageSkeleton() {
  return (
    <div className="sp-card sp-stats" style={{ marginTop: 12 }} aria-busy="true" aria-label="Reading usage">
      {[0, 1, 2, 3].map((l) => (
        <div key={l} className="sp-stat" data-skeleton="">
          <span className="k usage-skeleton-line" />
          <span className="v usage-skeleton-bar" />
        </div>
      ))}
    </div>
  );
}

const info = (text: string) => <span className="sp-info" title={text}><Icon name="info" size={14} /></span>;

/** "4.2M" as a figure and its unit, so the unit can sit small beside it. */
function Figure({ text }: { text: string }) {
  const m = /^([\d.,]+)([A-Za-z]+)$/.exec(text);
  return m ? <>{m[1]}<small>{m[2]}</small></> : <>{text}</>;
}

/**
 * Four figures for the range, in one strip under hairlines rather than four floating tiles — they are
 * one reading of one range. What each used to say beneath it is its info tip now.
 */
function Stats({ data }: { data: UsageSummary }) {
  const t = data.totals;
  const tokens = totalTokens(t);
  const cache = t.cacheReadTokens + t.cacheWriteTokens;
  const b = data.budget;
  const monthName = new Date(b.monthStart).toLocaleDateString(undefined, { month: "long" });
  const spendTip = t.costUsd === 0 ? "No engine in range reported or priced any spend"
    : [t.reportedUsd > 0 && `${formatUsd(t.reportedUsd)} reported`, t.estimatedUsd > 0 && `${formatUsd(t.estimatedUsd)} estimated (priced from public catalog list prices)`].filter(Boolean).join(" · ");
  const outsideTip = data.outside ? `. Not counted: ${formatUsd(data.outside.totals.costUsd)} of Codex outside Realm` : "";
  const tokenTip = tokens === 0 ? "none reported in range"
    : cache > 0 ? `${Math.round((cache / tokens) * 100)}% served from cache · ${formatTokens(t.outputTokens)} out`
    : `${formatTokens(t.inputTokens)} in · ${formatTokens(t.outputTokens)} out`;
  const sessionTip = t.unmeasuredSessions > 0 ? `${t.unmeasuredSessions.toLocaleString()} on engines that report no usage` : "all report usage";
  const monthTip = b.budget.monthlyUsd !== null
    ? `${Math.round((b.monthSpendUsd / Math.max(b.budget.monthlyUsd, 1e-9)) * 100)}% of the ${formatUsd(b.budget.monthlyUsd)} budget`
    : b.projectedUsd !== null ? `On pace for about ${formatUsd(b.projectedUsd)} this month.` : "Too early to project";
  return (
    <>
    <div className="sp-card sp-stats" style={{ marginTop: 12 }} data-usage-ready="">
      <div className="sp-stat"><div className="k">Spend{info(spendTip + outsideTip)}</div><div className="v">{formatUsd(t.costUsd)}</div></div>
      <div className="sp-stat"><div className="k">Tokens{info(tokenTip)}</div><div className="v">{tokens > 0 ? <Figure text={formatTokens(tokens)} /> : "—"}</div></div>
      <div className="sp-stat"><div className="k">Sessions{info(sessionTip)}</div><div className="v">{t.sessions.toLocaleString()}</div></div>
      <div className="sp-stat"><div className="k">{monthName} so far{info(monthTip)}</div><div className="v">{formatUsd(b.monthSpendUsd)}</div></div>
    </div>
    <Water totals={t} />
    </>
  );
}

/** Water for the tokens above, as the range two published figures give (`water.ts`). Absent with no tokens. */
function Water({ totals }: { totals: UsageSummary["totals"] }) {
  const ml = waterEstimateMl(totals);
  if (!ml) return null;
  return (
    <details className="sp-card sp-water" data-setting="usage-water">
      <summary>Water, about {formatWater(ml.low)} to {formatWater(ml.high)} (estimate)</summary>
      <p>
        How this is worked out: two published figures for one response. Google's 0.26 mL (low end) counts
        data-centre cooling only. Mistral's 45 mL (high end) also counts the electricity and hardware
        behind it. Mistral's is for 400 tokens; Google gives no length, so 400 is assumed. Output tokens count in full, uncached input a quarter, cache reads a fortieth, roughly as list prices weigh them.
        Sources: {WATER_SOURCES.map((x, i) => <span key={x.url}>{i > 0 && ", "}<a href={x.url} target="_blank" rel="noreferrer">{x.label}</a></span>)}.
      </p>
    </details>
  );
}

function engineColour(dimension: UsageDimension, key: string, muted = false): string | undefined {
  if (dimension === "agent" && (key === "claude" || key === "codex")) {
    return `var(--${key}${muted ? "-2" : ""})`;
  }
}

const OUTSIDE_LABEL = "Codex outside Realm";
const OUTSIDE_COLOUR = "var(--codex-2)";

/** Which clients the outside figure came from, for its row's tooltip. */
function outsideTitle(o: UsageOutside): string {
  const from = o.sources.map((x) => `${x.label} (${x.sessions} session${x.sessions === 1 ? "" : "s"})`).join(", ");
  return `Read from Codex's own session files on this Mac: ${from}. Not part of the totals above.`;
}

/** An engine with an identity colour wears it; every other row takes its server-assigned palette slot. */
const rowColour = (dimension: UsageDimension, key: string, colorIndex: number): string => engineColour(dimension, key) ?? seriesColor(colorIndex);

function UsageBody({ data, metric, dimension, setDimension, bucket, setBucketChoice, cloudTick, onSaveBudget }: {
  data: UsageSummary;
  metric: Metric;
  dimension: UsageDimension;
  setDimension: (d: UsageDimension) => void;
  bucket: UsageBucketKind;
  setBucketChoice: (b: UsageBucketKind) => void;
  cloudTick: number;
  onSaveBudget: (b: UsageBudget) => void;
}) {
  const value = (t: UsageSummary["totals"]) => (metric === "cost" ? t.costUsd : totalTokens(t));
  const format = metric === "cost" ? formatUsd : formatTokens;
  const rows = data.breakdowns[dimension] ?? [];
  // The chart is always by engine, as the mockup draws it: Claude below, Codex above.
  const engines = data.breakdowns.agent ?? [];
  const series: SpendSeries[] = engines.map((r) => ({
    key: r.key, label: r.label, color: rowColour("agent", r.key, r.colorIndex),
    values: r.buckets.map((x) => (metric === "cost" ? x.costUsd : x.tokens)),
  }));
  // Codex run outside Realm is its own series, in Codex's quieter tone, on top of Realm's engines.
  const outside = data.outside;
  if (outside) {
    series.push({ key: "outside", label: OUTSIDE_LABEL, color: OUTSIDE_COLOUR, values: outside.buckets.map((x) => (metric === "cost" ? x.costUsd : x.tokens)) });
  }
  const noun = metric === "cost" ? "Spend" : "Tokens";
  const plotted = series.filter((x) => x.values.some((v) => v > 0));
  const sorted = [...rows].sort((a, b) => value(b.totals) - value(a.totals));
  const measured = (r: UsageBreakdownRow) => !(r.totals.sessions > 0 && r.totals.unmeasuredSessions === r.totals.sessions);

  return (
    <>
      <div className="sp-card pad" style={{ marginTop: 12 }}>
        <div className="sp-chead">
          <span className="t" role="heading" aria-level={3}>{noun} over time</span>
          <fieldset className="sp-seg">
            <legend className="visually-hidden">Group by</legend>
            {USAGE_BUCKETS.map((b) => (
              <label key={b} data-on={b === bucket || undefined}>
                <input type="radio" name="usage-bucket" value={b} checked={b === bucket} onChange={() => setBucketChoice(b)} />
                {BUCKET_LABEL[b]}
              </label>
            ))}
          </fieldset>
          <span className="legend" style={{ marginLeft: 0 }}>{plotted.map((x) => <span key={x.key}><b style={{ background: x.color }} />{x.label}</span>)}</span>
        </div>
        {plotted.length === 0 ? <p className="chart-empty">Nothing ran in this range.</p> : (
          <SpendChart buckets={data.buckets} bucketKind={data.bucket} series={series} format={format}
            tickFormat={metric === "cost" ? compactUsd : formatTokens}
            label={`${noun} by engine over time`} />
        )}
      </div>

      <div className="two">
        <PlanCard />
        <div className="sp-card pad">
          <div className="sp-chead">
            <span className="t" role="heading" aria-level={3}>Where it went</span>
            <fieldset className="sp-seg">
              <legend className="visually-hidden">Breakdown dimension</legend>
              {USAGE_DIMENSIONS.filter((d) => offered(d, dimension, data)).map((d) => (
                <label key={d} data-on={d === dimension || undefined}>
                  <input type="radio" name="usage-dimension" value={d} checked={d === dimension} onChange={() => setDimension(d)} />
                  {DIMENSION_LABEL[d]}
                </label>
              ))}
            </fieldset>
          </div>
          <div className="split" aria-hidden="true">
            {sorted.filter((r) => measured(r) && value(r.totals) > 0).map((r) => (
              <span key={r.key} style={{ flex: value(r.totals), background: rowColour(dimension, r.key, r.colorIndex) }} />
            ))}
          </div>
          {sorted.map((r) => (
            <div key={r.key} className="keyrow" title={`${r.totals.sessions} session${r.totals.sessions === 1 ? "" : "s"}`}>
              <b style={{ background: rowColour(dimension, r.key, r.colorIndex) }} />
              <span>{r.label}</span>
              <span>{measured(r) ? format(value(r.totals)) : "not reported"}{dimension === "host" && ` · ${formatDuration(r.totals.runtimeMs)}`}</span>
            </div>
          ))}
          {dimension === "agent" && outside && (
            <div className="keyrow" title={outsideTitle(outside)}>
              <b style={{ background: OUTSIDE_COLOUR }} />
              <span>{OUTSIDE_LABEL}</span>
              <span>{format(value(outside.totals))}</span>
            </div>
          )}
        </div>
      </div>

      {/* The chart's table twin: every value, as text, which is what makes the light palette legal. */}
      <details className="sp-twin">
        <summary>{DIMENSION_LABEL[dimension]} breakdown as a table</summary>
        <BreakdownTable rows={rows} dimension={dimension} />
      </details>

      <SessionsCard data={data} metric={metric} />

      <BudgetCard data={data} onSave={onSaveBudget} />
      <CloudSpendCard refreshTick={cloudTick} />

      {/* Outside the toolbar's scope on purpose — see ActivityCalendar: a year of days, whatever the
          chart's range is. */}
      <ActivityCalendar />
      <ActivityCard data={data} />
      <Caveats data={data} />
    </>
  );
}

/** Checkout only when a session had one, and Host only once something ran off this Mac: a split
 *  with one row in it answers nothing. */
function offered(d: UsageDimension, current: UsageDimension, data: UsageSummary): boolean {
  if (d === current) return true;
  const rows = data.breakdowns[d] ?? [];
  if (d === "environment") return rows.length > 0;
  if (d === "host") return rows.some((r) => r.key !== "local");
  return true;
}

/** Axis figures without cents: "$1.5K" reads at a glance where "$1,500.00" is a number to parse. */
function compactUsd(n: number): string {
  if (n >= 1000) return `$${(n / 1000).toFixed(n >= 10_000 ? 0 : 1).replace(/\.0$/, "")}K`;
  if (n >= 10 || n === 0) return `$${Math.round(n)}`;
  // As many places as the step needs and no more: a small spend's steps are 0.005, 0.01, 0.015, and
  // at cents two of them print as "$0.01".
  const places = [0, 1, 2, 3, 4].find((d) => Math.abs(Number(n.toFixed(d)) - n) < 1e-9) ?? 4;
  return `$${n.toFixed(places)}`;
}

/**
 * The chart's table twin — every value the chart draws, readable without hovering anything.
 * `tabular-nums` here and not on the figures: these are columns that must align vertically.
 */
function BreakdownTable({ rows, dimension }: { rows: UsageSummary["breakdowns"][UsageDimension]; dimension: UsageDimension }) {
  if (!rows || rows.length === 0) return null;
  return (
    <div className="usage-table-scroll">
      <table className="usage-table">
        <caption className="visually-hidden">{DIMENSION_LABEL[dimension]} breakdown, as a table</caption>
        <thead>
          <tr>
            <th scope="col">{DIMENSION_LABEL[dimension]}</th><th scope="col">Spend</th><th scope="col">Basis</th><th scope="col">Tokens</th>
            <th scope="col">Runtime</th>{dimension === "host" && <th scope="col">Compute</th>}<th scope="col">Sessions</th>
          </tr>
        </thead>
        <tbody>
          {[...rows].sort((a, b) => b.totals.costUsd - a.totals.costUsd).map((r) => (
            <tr key={r.key}>
              <th scope="row"><span className="usage-swatch" style={{ background: rowColour(dimension, r.key, r.colorIndex) }} />{r.label}</th>
              <td>{r.totals.unmeasuredSessions === r.totals.sessions ? <span className="muted">not reported</span> : formatUsd(r.totals.costUsd)}</td>
              <td>{basisWord(r.totals)}</td>
              <td>{totalTokens(r.totals) > 0 ? formatTokens(totalTokens(r.totals)) : <span className="muted">—</span>}</td>
              <td>{r.totals.runtimeMs > 0 ? formatDuration(r.totals.runtimeMs) : <span className="muted">—</span>}</td>
              {dimension === "host" && <td>{computeCell(r.computeUsd)}</td>}
              <td>{r.totals.sessions.toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A host's compute cost: nothing on this Mac, and "runtime only" for a cloud host whose rate Realm
 *  does not know, so an unknown is never drawn as $0.00. */
function computeCell(usd: number | null | undefined): React.ReactNode {
  if (usd === undefined) return <span className="muted">—</span>;
  if (usd === null) return <span className="muted" title="No compute rate is known for this host, so only its runtime is counted">runtime only</span>;
  return formatUsd(usd);
}

/** Which kind of dollar a row's total is. Split rather than summed into one word, because a row that
 *  is half stated and half computed is exactly the row a reader should be told about. */
function basisWord(t: { reportedUsd: number; estimatedUsd: number; sessions: number; unmeasuredSessions: number }): React.ReactNode {
  if (t.sessions > 0 && t.sessions === t.unmeasuredSessions) return <span className="muted">engine reports none</span>;
  if (t.reportedUsd > 0 && t.estimatedUsd > 0) return "reported + estimated";
  if (t.reportedUsd > 0) return "reported";
  if (t.estimatedUsd > 0) return <span title="Priced from public catalog list prices, not a bill">estimated</span>;
  return <span className="muted">—</span>;
}

/**
 * The heaviest sessions, as rows that open. A whole row is the target rather than an "Open" button at
 * its end: the session is the thing being pointed at, and a reader scanning for "what was that $500"
 * clicks the name they recognise.
 */
function SessionsCard({ data, metric }: { data: UsageSummary; metric: Metric }) {
  const run = useApp((s) => s.run);
  const revealSession = useApp((s) => s.revealSession);
  const weigh = (t: UsageSummary["totals"]) => (metric === "cost" ? t.costUsd : totalTokens(t));
  const rows = [...data.sessions].sort((a, b) => weigh(b.totals) - weigh(a.totals));
  const top = Math.max(1e-9, ...rows.map((r) => weigh(r.totals)));
  const kinds = [...new Set(rows.map((r) => r.agentKind))];
  const legend = (kinds.length > 0 ? kinds : ["claude", "codex"]).sort((a, b) => Number(b === "claude") - Number(a === "claude") || Number(b === "codex") - Number(a === "codex"));
  const colourOf = (kind: string) => (kind === "claude" || kind === "codex" ? `var(--${kind})` : "var(--accent)");
  return (
    <div className="sp-card pad heavy" style={{ marginTop: 12 }} data-setting="usage-sessions">
      <div className="sp-chead">
        <span className="t" role="heading" aria-level={3}>Heaviest sessions</span>
        <span className="legend">{legend.map((k) => <span key={k}><b style={{ background: colourOf(k) }} />{AGENT_META[k as keyof typeof AGENT_META]?.label ?? k}</span>)}</span>
      </div>
      {rows.length === 0 ? <p className="chart-empty">No session in this range reported any usage.</p> : (
        <div>
          {rows.map((s) => (
            <button key={s.id} type="button" className="hb" data-session-id={s.id}
              title={`${s.spaceName} · ${AGENT_META[s.agentKind].label}${s.model ? ` · ${s.model}` : ""}`}
              aria-label={`Open ${s.title} — ${formatUsd(s.totals.costUsd)}, ${formatTokens(totalTokens(s.totals))} tokens`}
              onClick={() => run(() => revealSession(s.id, s.spaceId))}>
              <span className="n">{s.title}</span>
              <span className="bar"><span style={{ width: `${(weigh(s.totals) / top) * 100}%`, background: colourOf(s.agentKind) }} /></span>
              <span className="v">{metric === "cost" ? formatUsd(s.totals.costUsd) : formatTokens(totalTokens(s.totals))}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function BudgetCard({ data, onSave }: { data: UsageSummary; onSave: (b: UsageBudget) => void }) {
  const stored = data.budget.budget;
  const [draft, setDraft] = useState(stored.monthlyUsd === null ? "" : String(stored.monthlyUsd));
  const [thresholds, setThresholds] = useState(stored.thresholds);
  // With no budget yet the controls are the row's whole point, so they start open.
  const [editing, setEditing] = useState(stored.monthlyUsd === null);
  // The saved budget is the authority: a refresh that brings back a different one (another window
  // saved it) must win over a draft nobody is typing in.
  useEffect(() => { setDraft(stored.monthlyUsd === null ? "" : String(stored.monthlyUsd)); setThresholds(stored.thresholds); }, [stored.monthlyUsd, stored.thresholds]);

  const parsed = draft.trim() === "" ? null : Number(draft);
  const valid = parsed === null || (Number.isFinite(parsed) && parsed >= 0);
  const spent = data.budget.monthSpendUsd;
  const ceiling = stored.monthlyUsd;
  const projected = data.budget.projectedUsd;
  const ratio = ceiling !== null && ceiling > 0 ? spent / ceiling : 0;
  const budgetState = ratio >= 1 ? "over" : ratio >= 0.8 ? "warn" : "ok";
  const projRatio = projected !== null && ceiling !== null && ceiling > 0 ? Math.min(1, projected / ceiling) : null;
  const alerts = stored.thresholds.map((x) => `${Math.round(x * 100)} %`).join(", ");

  const save = () => { if (valid) { onSave(parseUsageBudget({ monthlyUsd: parsed, thresholds, includeEstimated: stored.includeEstimated })); setEditing(false); } };

  return (
    <div className="sp-card group" style={{ marginTop: 12 }} data-setting="usage-budget">
      <div className="sp-row sp-set">
        <div className="txt">
          <div className="lbl">Monthly budget</div>
          {/* Deliberately NOT scoped to the chart's range — a reader who narrows the chart to
              yesterday has not spent less this month. */}
          <div className="cap">
            {ceiling === null ? "No ceiling set" : `Alerts at ${alerts} of the ceiling`}
          </div>
        </div>
        {ceiling !== null && (
          <>
            <div className="sp-budget" style={{ width: 180 }}>
              <div className="sp-meter" data-state={budgetState} role="meter" aria-label="Spend against budget" aria-valuemin={0} aria-valuemax={ceiling} aria-valuenow={Math.min(spent, ceiling)}
                aria-valuetext={`${formatUsd(spent)} of ${formatUsd(ceiling)}`}
                title={projected !== null ? `On this pace, ${formatUsd(projected)} by month end.` : "Too early in the month to project a total."}>
                <span style={{ width: `${Math.min(100, ratio * 100)}%` }} />
              </div>
              {/* Where a straight-line month is heading: a rule, not a second fill, because it is not spend yet. */}
              {projRatio !== null && projRatio > ratio && <i className="sp-projection" style={{ left: `${projRatio * 100}%` }} aria-hidden="true" />}
            </div>
            <span className="sp-num" style={{ minWidth: 72 }}>{formatUsd(spent)} / {ceiling % 1 === 0 ? `$${ceiling.toLocaleString("en-US")}` : formatUsd(ceiling)}</span>
          </>
        )}
        <button type="button" className="sp-btn secondary" aria-expanded={editing} onClick={() => setEditing(!editing)}>{ceiling === null ? "Set…" : "Edit…"}</button>
      </div>
      {editing && (
        <div className="sp-row sp-set budget-controls">
          <label className="budget-input">
            <span>Monthly ceiling (USD)</span>
            <input type="number" min={0} step="1" value={draft} placeholder="No budget"
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") save(); }} />
          </label>
          <fieldset className="budget-thresholds">
            <legend>Alert at</legend>
            {[0.5, 0.8, 1, 1.25].map((x) => (
              <label key={x} className="budget-threshold" data-selected={thresholds.includes(x) || undefined}>
                <input type="checkbox" className="checkbox" checked={thresholds.includes(x)}
                  onChange={(e) => setThresholds(e.target.checked ? [...thresholds, x].sort((a, b) => a - b) : thresholds.filter((y) => y !== x))} />
                {Math.round(x * 100)}%
              </label>
            ))}
          </fieldset>
          <button type="button" className="sp-btn secondary" onClick={save} disabled={!valid}>Save budget</button>
        </div>
      )}
    </div>
  );
}

/**
 * The half of the page that covers every engine. Tool calls, messages and proxied MCP traffic are
 * recorded by Realm itself, so a Cursor or goose session is measured on the same footing as Claude.
 */
function ActivityCard({ data }: { data: UsageSummary }) {
  const a = data.activity;
  const failRate = a.mcpCalls > 0 ? (a.mcpFailures / a.mcpCalls) * 100 : 0;
  return (
    <section className="sp-card pad usage-block" aria-label="Activity">
      <header className="usage-card-head">
        <h3>Activity</h3>
        <span className="usage-card-sub">Counted by Realm, so every engine is measured the same way.</span>
      </header>
      <div className="usage-activity">
        <dl className="usage-activity-stats">
          <div><dt>Messages sent</dt><dd>{a.userMessages.toLocaleString()}</dd><dd className="usage-activity-sub">{`${a.toolCalls.toLocaleString()} tool calls`}</dd></div>
          <div><dt>MCP calls</dt><dd>{a.mcpCalls.toLocaleString()}</dd>
            <dd className="usage-activity-sub">{a.mcpCalls > 0 ? `${failRate.toFixed(failRate < 10 ? 1 : 0)}% failed · ${a.mcpMedianMs.toLocaleString()}ms median` : "none proxied"}</dd></div>
          <div><dt>Errors</dt><dd>{a.errors.toLocaleString()}</dd><dd className="usage-activity-sub">agent errors in transcripts</dd></div>
        </dl>
        <div className="usage-activity-lists">
          <TopList title="Top tools" rows={a.topTools.map((r) => ({ key: r.name, label: r.name, value: r.calls.toLocaleString(), note: null }))} />
          <TopList title="MCP servers" rows={a.topMcpServers.map((r) => ({
            key: r.name, label: r.name, value: r.calls.toLocaleString(),
            note: r.failures > 0 ? `${r.failures} failed` : null,
          }))} />
        </div>
      </div>
    </section>
  );
}

/** One figure: what it is, the number, and a line of context under it. The page about you uses it. */
export function StatTile({ label, value, delta, trend, title }: { label: string; value: string; delta: React.ReactNode; trend?: number[]; title?: string }) {
  return (
    <div className="stat-tile" title={title}>
      <span className="stat-label">{label}</span>
      <span className="stat-value">{value}</span>
      <span className="stat-delta">{delta}</span>
      {trend && trend.length > 1 && <Sparkline values={trend} />}
    </div>
  );
}

/** A short ranked list with its count on the right. `empty` says why there is nothing, in the
 *  terms of the page it is on — "in this range" is only true where there is a range. */
export function TopList({ title, rows, empty = "Nothing in this range." }: {
  title: string; rows: { key: string; label: string; value: string; note: string | null }[]; empty?: string;
}) {
  return (
    <div className="usage-toplist">
      <h4>{title}</h4>
      {rows.length === 0 ? <p className="muted">{empty}</p> : (
        <ul>
          {rows.map((r) => (
            <li key={r.key}>
              <span className="usage-toplist-label" title={r.label}>{r.label}</span>
              {r.note && <span className="usage-toplist-note">{r.note}</span>}
              <span className="usage-toplist-value">{r.value}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** What the numbers cannot say, named rather than left as a puzzle. A gap the reader can explain is a
 *  limitation; a gap they cannot is a bug they will assume you have. */
function Caveats({ data }: { data: UsageSummary }) {
  const any = data.unmeasuredKinds.length > 0 || data.unpricedModels.length > 0 || data.unsplitTokens > 0 || data.mainLoopOnlySessions > 0;
  if (!any) return null;
  return (
    <section className="usage-caveats" aria-label="Why some numbers are missing">
      <h3>How these numbers are counted</h3>
      {data.unmeasuredKinds.length > 0 && (
        <p>
          <Icon name="alert" size={12} />{" "}
          <strong>{data.unmeasuredKinds.map((k) => AGENT_META[k].label).join(", ")}</strong>{" "}
          {data.unmeasuredKinds.length === 1 ? "reports" : "report"} no token usage — the ACP protocol these engines speak
          carries no usage message, so their sessions appear in Activity but never in spend.
        </p>
      )}
      {data.unpricedModels.length > 0 && (
        <p>
          <Icon name="alert" size={12} />{" "}
          No catalog price for <strong>{data.unpricedModels.slice(0, 4).join(", ")}</strong>
          {data.unpricedModels.length > 4 && ` and ${data.unpricedModels.length - 4} more`}, so their tokens are counted but not costed.
        </p>
      )}
      {data.unsplitTokens > 0 && (
        <p>
          <Icon name="alert" size={12} />{" "}
          <strong>{formatTokens(data.unsplitTokens)} Codex tokens</strong> were recorded before Realm kept their cache split, so they
          are counted but not priced — at the full input rate they would read several times what they cost.
        </p>
      )}
      {data.mainLoopOnlySessions > 0 && (
        <p>
          <Icon name="alert" size={12} />{" "}
          <strong>{data.mainLoopOnlySessions.toLocaleString()} Claude session{data.mainLoopOnlySessions === 1 ? "" : "s"}</strong> ran before
          Realm counted sub-agents and cache in tokens. Their spend is complete; their token counts are the main agent's alone.
        </p>
      )}
    </section>
  );
}

const bucketWord = (b: UsageSummary["bucket"]): string => (b === "day" ? "daily" : b === "week" ? "weekly" : "monthly");
