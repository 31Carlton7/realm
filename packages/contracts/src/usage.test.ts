import { describe, expect, it } from "vitest";
import { AgentKindSchema } from "./entities";
import { SELECTABLE_AGENT_KINDS } from "./presets";
import {
  CODEX_CREDIT_USD, DEFAULT_USAGE_BUDGET, USAGE_REPORTING, bucketNext, bucketRange, bucketStart, codexRateCardPrice, defaultBucketFor,
  estimateCostUsd, formatTokens, formatUsd, nextDayKey, normalizeThresholds, parseUsageBudget, skillUseName,
  sumDeltas, thresholdsCrossed, usageDeltas, usageSampleFromPayload, usageStreaks, type UsageSample,
} from "./usage";

const sample = (ts: number, costUsd: number, inputTokens: number, outputTokens: number, numTurns: number): UsageSample =>
  ({ ts, costUsd, inputTokens, outputTokens, numTurns });

describe("USAGE_REPORTING", () => {

  it("records the ACP gap honestly: every acp:* kind but Antigravity reports NOTHING", () => {
    // This is the page's central claim, and it is a fact about the protocol (docs/dev/acp-protocol.md
    // §usage: ACP 0.4.5 has no token-usage message), not a gap in Realm's mapping. If someone
    // "fixes" one of these to `cumulative` without an adapter that emits usage, the page starts
    // drawing $0.00 bars for engines whose spend is simply unknown.
    for (const kind of AgentKindSchema.options.filter((k) => k.startsWith("acp:") && k !== "acp:antigravity")) {
      expect(USAGE_REPORTING[kind], kind).toEqual({ series: "none", tokens: false, cost: "none" });
    }
  });

  it("only Claude, Codex and Antigravity report usage, and only Claude reports a price", () => {
    const reporting = SELECTABLE_AGENT_KINDS.filter((k) => USAGE_REPORTING[k].series !== "none");
    expect(reporting.sort()).toEqual(["acp:antigravity", "claude", "codex"]);
    // agy's prompt result is the turn's own count (acpTurnUsage), so its events are summed, never differenced.
    expect(USAGE_REPORTING["acp:antigravity"]).toEqual({ series: "per-turn", tokens: true, cost: "estimated" });
    expect(USAGE_REPORTING.claude.cost).toBe("reported");
    expect(USAGE_REPORTING.codex.cost).toBe("estimated");
  });
});

describe("usageDeltas", () => {
  it("differences a cumulative series instead of summing it", () => {
    // The named mutant. Claude and Codex both send RUNNING TOTALS, so summing the payloads scales
    // with the square of the turn count: this session spent 6, not 1+3+6=10.
    const out = usageDeltas([sample(1, 1, 10, 5, 1), sample(2, 3, 30, 15, 2), sample(3, 6, 60, 30, 3)], "cumulative");
    expect(out.map((d) => d.costUsd)).toEqual([1, 2, 3]);
    expect(sumDeltas(out)).toEqual({ costUsd: 6, inputTokens: 60, outputTokens: 30, turns: 3, cacheReadTokens: 0, cacheWriteTokens: 0 });
  });

  it("treats a drop as a RESTART and takes the new value whole — a resumed session is not a refund", () => {
    // `claude-adapter.ts` passes `resume` when a session is picked back up, and the fresh query's
    // counters begin again at zero. Clamping the negative step to zero instead would silently drop
    // everything the resumed half went on to spend.
    const out = usageDeltas([sample(1, 1, 10, 5, 1), sample(2, 3, 30, 15, 2), sample(3, 1, 8, 4, 1), sample(4, 4, 40, 20, 3)], "cumulative");
    expect(sumDeltas(out).costUsd).toBe(3 + 4);
    expect(sumDeltas(out).inputTokens).toBe(30 + 40);
  });

  it("does not mistake one flat field for a restart", () => {
    // A turn that produced no output tokens leaves that field level while the others climb. Judging
    // the restart field-by-field would re-add the whole running total on that turn.
    const out = usageDeltas([sample(1, 1, 10, 5, 1), sample(2, 2, 20, 5, 2)], "cumulative");
    expect(sumDeltas(out)).toEqual({ costUsd: 2, inputTokens: 20, outputTokens: 5, turns: 2, cacheReadTokens: 0, cacheWriteTokens: 0 });
  });

  it("sums a per-turn series, because each event is already its own increment", () => {
    const out = usageDeltas([sample(1, 0.001, 10, 10, 1), sample(2, 0.001, 10, 10, 1)], "per-turn");
    expect(sumDeltas(out)).toEqual({ costUsd: 0.002, inputTokens: 20, outputTokens: 20, turns: 2, cacheReadTokens: 0, cacheWriteTokens: 0 });
  });

  it("reads nothing at all for an engine that reports nothing", () => {
    expect(usageDeltas([sample(1, 5, 5, 5, 5)], "none")).toEqual([]);
  });

  it("keeps each delta's own ts, so deltas can be bucketed by time", () => {
    expect(usageDeltas([sample(111, 1, 0, 0, 1), sample(222, 2, 0, 0, 2)], "cumulative").map((d) => d.ts)).toEqual([111, 222]);
  });
});

describe("usageDeltas — Claude's running-cost series", () => {
  it("differences the cost alone, and takes each turn's tokens as they come", () => {
    // The real shape (realm.db, 10-11): `total_cost_usd` is a running total, `usage` is per turn.
    // The second turn used fewer tokens than the first; read as one running total that is a restart,
    // and the whole $13.66 would be billed again on top of the first $2.78.
    const out = usageDeltas([sample(1, 2.78, 48, 29_996, 38), sample(2, 13.66, 30, 4_641, 7)], "running-cost");
    expect(out.map((d) => d.costUsd)).toEqual([2.78, 13.66 - 2.78]);
    expect(sumDeltas(out).outputTokens).toBe(29_996 + 4_641);
    expect(sumDeltas(out).turns).toBe(38 + 7);
  });

  it("counts a turn once when its usage is restated, even after the next turn has reported", () => {
    // The adapter restates a turn's usage with the context measurement attached, after a round trip
    // that can outlast the next turn. Against the last event alone that late copy reads as a cost
    // DROP — a restart — and the earlier total would be billed a second time.
    const first = sample(1, 1, 10, 100, 2);
    const out = usageDeltas([first, sample(2, 3, 20, 200, 3), { ...first, ts: 3 }], "running-cost");
    expect(sumDeltas(out)).toMatchObject({ costUsd: 3, outputTokens: 300, turns: 5 });
  });

  it("treats a drop in cost as a restart and takes the new cost whole", () => {
    const out = usageDeltas([sample(1, 5, 1, 1, 1), sample(2, 1.5, 1, 1, 1)], "running-cost");
    expect(sumDeltas(out).costUsd).toBeCloseTo(6.5, 9);
  });

  it("re-baselines without billing when a resumed process restores a slightly stale total", () => {
    // A resume that finds a saved total continues from it; one that lands just under the last figure
    // is that, not a process starting from zero, and billing it whole would count the session twice.
    const out = usageDeltas([sample(1, 100, 1, 1, 1), sample(2, 98.6, 1, 2, 1), sample(3, 101, 1, 3, 1)], "running-cost");
    expect(sumDeltas(out).costUsd).toBeCloseTo(100 + 0 + 2.4, 9);
  });

  it("differences tokens too once the event says they are running totals", () => {
    const cum = (ts: number, cost: number, input: number, read: number, output: number): UsageSample =>
      ({ ts, costUsd: cost, inputTokens: input, outputTokens: output, numTurns: 1, cacheReadTokens: read, cumulativeTokens: true });
    const out = usageDeltas([cum(1, 1, 10, 1_000, 50), cum(2, 2, 15, 3_000, 80)], "running-cost");
    expect(sumDeltas(out)).toMatchObject({ inputTokens: 15, cacheReadTokens: 3_000, outputTokens: 80, costUsd: 2 });
  });
});

describe("usageDeltas — sessions resumed day after day (realm.db, 2026-11-29 to 12-01)", () => {
  /** What one window of deltas adds up to: everything after the first event, which is the baseline. */
  const afterFirst = (samples: UsageSample[], series: "cumulative" | "running-cost") =>
    sumDeltas(usageDeltas(samples, series).filter((d) => d.ts > samples[0]!.ts));

  it("Codex: a resumed thread restarts the turn count but not its tokens, and is billed only for the new requests", () => {
    // A scheduled Codex session Realm resumes each morning. Its adapter counts turns from zero again,
    // while the thread's totals carry on. Reading that drop as a restart billed the thread's whole
    // 110M-token history once a day. The rollout's own per-request records for the same span add up
    // to exactly the differences below: 21 requests, 8,843,947 input of which 7,995,136 cached, 5,111 output.
    const codex = (ts: number, input: number, cached: number, output: number, turns: number) =>
      usageSampleFromPayload("codex", ts, { costUsd: 0, inputTokens: input, cacheReadTokens: cached, cacheWriteTokens: 0, outputTokens: output, numTurns: turns });
    const samples = [
      codex(1795882059567, 110_533_385, 103_835_520, 209_527, 0),
      codex(1795882075105, 110_946_453, 103_835_520, 209_589, 1),
      codex(1795882225459, 114_275_515, 107_159_680, 211_086, 1),
      codex(1795968349434, 114_275_515, 107_159_680, 211_086, 0),
      codex(1795968362224, 114_694_387, 107_159_680, 211_140, 1),
      codex(1795968505355, 119_377_332, 111_830_656, 214_638, 1),
    ];
    expect(afterFirst(samples, "cumulative")).toEqual({
      costUsd: 0, inputTokens: 8_843_947 - 7_995_136, cacheReadTokens: 7_995_136, cacheWriteTokens: 0, outputTokens: 5_111, turns: 2,
    });
  });

  it("Claude: a resume that restores slightly stale token totals re-baselines them, as it does the cost", () => {
    // One session's results, each restated with its context measurement. On 12-01 a resumed process
    // restored totals just under the last ones. Billed whole, that re-counted 426M cache reads; the
    // session's transcript shows 4.5M read over the same span.
    const claude = (ts: number, cost: number, input: number, output: number, turns: number, read: number, write: number): UsageSample =>
      ({ ts, costUsd: cost, inputTokens: input, outputTokens: output, numTurns: turns, cacheReadTokens: read, cacheWriteTokens: write, cumulativeTokens: true });
    const samples = [
      claude(1796023694378, 258.1663592999998, 215_478, 621_495, 6, 426_069_504, 19_963_665),
      claude(1796120297781, 257.3041178999997, 15_580, 615_384, 4, 426_106_372, 19_965_423),
      claude(1796153436379, 258.5904394999997, 15_616, 622_332, 18, 427_703_540, 20_068_896),
      claude(1796156952651, 261.71892289999954, 115_747, 633_164, 21, 429_585_217, 20_335_769),
      claude(1796157454520, 261.94271829999957, 115_759, 634_505, 5, 430_484_814, 20_337_895),
    ];
    const out = afterFirst(samples, "running-cost");
    expect(out.cacheReadTokens).toBe(430_484_814 - 426_106_372);
    expect(out.cacheWriteTokens).toBe(20_337_895 - 19_965_423);
    expect(out.outputTokens).toBe(634_505 - 615_384);
    expect(out.costUsd).toBeCloseTo(261.94271829999957 - 257.3041178999997, 9);
  });
});

describe("usageSampleFromPayload", () => {
  it("takes Codex's cached input out of its inclusive input count", () => {
    const s = usageSampleFromPayload("codex", 1, { costUsd: 0, inputTokens: 39_563_487, cacheReadTokens: 38_949_888, outputTokens: 45_556, numTurns: 9 });
    expect(s.inputTokens).toBe(613_599);
    expect(s.cacheReadTokens).toBe(38_949_888);
    expect(s.cacheSplit).toBeUndefined();
  });

  it("marks a Codex event with no recorded split as unsplit rather than as all uncached", () => {
    expect(usageSampleFromPayload("codex", 1, { inputTokens: 100, outputTokens: 1, numTurns: 1 }).cacheSplit).toBe(false);
  });

  it("leaves Claude's input alone, since its cache is already reported apart", () => {
    const s = usageSampleFromPayload("claude", 1, { costUsd: 1, inputTokens: 100, cacheReadTokens: 5_000, outputTokens: 1, numTurns: 1, cumulativeTokens: true });
    expect(s).toMatchObject({ inputTokens: 100, cacheReadTokens: 5_000, cumulativeTokens: true });
    expect(s.cacheSplit).toBeUndefined();
  });
});

describe("estimateCostUsd — cached input", () => {
  it("prices cache reads and writes at their own rates, falling back to the input rate", () => {
    const price = { priceIn: 4, priceOut: 20, priceCacheRead: 0.4, priceCacheWrite: null };
    expect(estimateCostUsd(0, 0, price, { read: 1_000_000, write: 1_000_000 })).toBeCloseTo(0.4 + 4, 9);
  });
});

describe("estimateCostUsd", () => {

  it("prices per MILLION tokens, matching ModelInfo's already-converted unit", () => {
    expect(estimateCostUsd(1_000_000, 1_000_000, { priceIn: 3, priceOut: 15 })).toBe(18);
    expect(estimateCostUsd(500_000, 0, { priceIn: 3, priceOut: 15 })).toBe(1.5);
  });

  it("answers null — not zero — when nothing is known about the price", () => {
    // Free and unknown are different claims and stay different all the way to the screen.
    expect(estimateCostUsd(1000, 1000, null)).toBeNull();
    expect(estimateCostUsd(1000, 1000, { priceIn: null, priceOut: null })).toBeNull();
    expect(estimateCostUsd(1_000_000, 1_000_000, { priceIn: 0, priceOut: 0 })).toBe(0);
  });

  it("prices the half it knows when the catalog quoted only one side", () => {
    expect(estimateCostUsd(1_000_000, 1_000_000, { priceIn: null, priceOut: 10 })).toBe(10);
  });
});

describe("bucketing", () => {
  it("buckets on the LOCAL calendar, so an evening session is not filed under tomorrow", () => {
    const evening = new Date(2026, 8, 3, 20, 30).getTime();
    expect(bucketStart(evening, "day")).toBe(new Date(2026, 8, 3).getTime());
    expect(bucketStart(evening, "month")).toBe(new Date(2026, 8, 1).getTime());
  });

  it("starts weeks on Monday, including from a Sunday", () => {
    // 2026-09-06 is a Sunday; its week began Monday the 31st of August.
    expect(bucketStart(new Date(2026, 8, 6, 12).getTime(), "week")).toBe(new Date(2026, 7, 31).getTime());
    expect(bucketStart(new Date(2026, 7, 31, 0, 1).getTime(), "week")).toBe(new Date(2026, 7, 31).getTime());
  });

  it("advances by the CALENDAR, not by a fixed 86,400,000 — the thing that breaks twice a year", () => {
    expect(bucketNext(new Date(2026, 0, 31).getTime(), "month")).toBe(new Date(2026, 1, 1).getTime());
    expect(bucketNext(new Date(2026, 11, 31).getTime(), "day")).toBe(new Date(2027, 0, 1).getTime());
  });

  it("covers the whole range so an empty period stays a visible gap rather than vanishing", () => {
    const from = new Date(2026, 8, 1).getTime();
    const to = new Date(2026, 8, 5, 23, 59).getTime();
    expect(bucketRange(from, to, "day")).toHaveLength(5);
  });

  it("caps the series, so an all-time range cannot allocate for years of days", () => {
    expect(bucketRange(0, Date.now(), "day", 10)).toHaveLength(10);
  });

  it("picks a bucket that keeps the range readable", () => {
    expect(defaultBucketFor(7)).toBe("day");
    expect(defaultBucketFor(30)).toBe("day");
    expect(defaultBucketFor(90)).toBe("week");
    expect(defaultBucketFor(null)).toBe("month");
  });
});

describe("budget", () => {
  it("falls back to the default rather than throwing on a hand-edited settings row", () => {
    // `settings` is user-editable JSON; a bad row must not take down the page that reads it.
    expect(parseUsageBudget("not a budget")).toEqual(DEFAULT_USAGE_BUDGET);
    expect(parseUsageBudget(null)).toEqual(DEFAULT_USAGE_BUDGET);
    expect(parseUsageBudget({ monthlyUsd: -5 })).toEqual(DEFAULT_USAGE_BUDGET);
  });

  it("normalizes thresholds on the way in, so the crossing check can walk them in order", () => {
    expect(normalizeThresholds([1, 0.5, 0.8, 0.5, 0, 9])).toEqual([0.5, 0.8, 1]);
    expect(parseUsageBudget({ monthlyUsd: 100, thresholds: [1, 0.5] }).thresholds).toEqual([0.5, 1]);
  });

  it("fires a threshold exactly once — the crossing, not the state", () => {
    const budget = parseUsageBudget({ monthlyUsd: 100, thresholds: [0.5, 0.8, 1] });
    expect(thresholdsCrossed(40, 60, budget)).toEqual([0.5]);
    // The named mutant: deriving "are we over 50%?" from the total alone re-fires on every later turn.
    expect(thresholdsCrossed(60, 70, budget)).toEqual([]);
  });

  it("reports every threshold a single expensive turn vaults, in ascending order", () => {
    const budget = parseUsageBudget({ monthlyUsd: 100, thresholds: [0.5, 0.8, 1] });
    expect(thresholdsCrossed(10, 105, budget)).toEqual([0.5, 0.8, 1]);
  });

  it("stays silent with no budget set, and when spend did not move", () => {
    expect(thresholdsCrossed(0, 500, parseUsageBudget({ monthlyUsd: null }))).toEqual([]);
    expect(thresholdsCrossed(90, 90, parseUsageBudget({ monthlyUsd: 100 }))).toEqual([]);
  });
});

describe("formatting", () => {
  it("keeps sub-cent spend visible instead of rendering a page of $0.00", () => {
    // A run that cost a third of a cent is not a run that cost nothing, and 2dp says it did.
    expect(formatUsd(0.0034)).toBe("$0.0034");
    expect(formatUsd(0)).toBe("$0.00");
    expect(formatUsd(12.5)).toBe("$12.50");
  });

  it("compacts token counts without losing the difference between 1.2K and 1.9K", () => {
    expect(formatTokens(950)).toBe("950");
    expect(formatTokens(1200)).toBe("1.2K");
    expect(formatTokens(45_000)).toBe("45K");
    expect(formatTokens(2_400_000)).toBe("2.4M");
  });
});

describe("nextDayKey", () => {
  it("steps by the calendar across a month, a year and a leap day", () => {
    expect(nextDayKey("2026-09-30")).toBe("2026-10-01");
    expect(nextDayKey("2026-12-31")).toBe("2027-01-01");
    expect(nextDayKey("2028-02-28")).toBe("2028-02-29");
    expect(nextDayKey("2027-02-28")).toBe("2027-03-01");
  });

  it("lands on the next date across both clock changes, wherever the machine is", () => {
    // A fixed 86,400,000 from a local midnight is 23:00 the same day when the clocks go back, and
    // the streak would count that day twice. These are the 2026 transitions in the US and the EU.
    const zone = process.env.TZ;
    try {
      for (const tz of ["America/Los_Angeles", "Europe/London"]) {
        process.env.TZ = tz;
        expect(nextDayKey("2026-03-08"), tz).toBe("2026-03-09");
        expect(nextDayKey("2026-03-29"), tz).toBe("2026-03-30");
        expect(nextDayKey("2026-10-25"), tz).toBe("2026-10-26");
        expect(nextDayKey("2026-11-01"), tz).toBe("2026-11-02");
      }
    } finally {
      if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone;
    }
  });
});

describe("usageStreaks", () => {
  const today = "2026-09-15";

  it("counts a run of consecutive days that reaches today", () => {
    const s = usageStreaks(["2026-09-13", "2026-09-14", "2026-09-15"], today);
    expect(s.current).toEqual({ days: 3, from: "2026-09-13", to: "2026-09-15" });
    expect(s.longest).toEqual({ days: 3, from: "2026-09-13", to: "2026-09-15" });
  });

  it("is broken by a single day with nothing in it", () => {
    // The 12th is the gap. The run after it is the current one; the run before it is the longest.
    const s = usageStreaks(["2026-09-08", "2026-09-09", "2026-09-10", "2026-09-11", "2026-09-13", "2026-09-14", "2026-09-15"], today);
    expect(s.current.days).toBe(3);
    expect(s.longest).toEqual({ days: 4, from: "2026-09-08", to: "2026-09-11" });
  });

  it("keeps the streak alive through a today that has nothing in it yet", () => {
    // From midnight until the first message of the morning, a streak that reached yesterday is
    // still a streak. Reading it as broken would be wrong for most of the hours anyone looks.
    const s = usageStreaks(["2026-09-12", "2026-09-13", "2026-09-14"], today);
    expect(s.current).toEqual({ days: 3, from: "2026-09-12", to: "2026-09-14" });
  });

  it("is over once neither today nor yesterday has anything", () => {
    const s = usageStreaks(["2026-09-11", "2026-09-12", "2026-09-13"], today);
    expect(s.current).toEqual({ days: 0, from: null, to: null });
    expect(s.longest.days).toBe(3);
  });

  it("joins days across a month boundary", () => {
    const s = usageStreaks(["2026-08-30", "2026-08-31", "2026-09-01"], "2026-09-01");
    expect(s.current.days).toBe(3);
  });

  it("gives the more recent run when two tie for longest", () => {
    const s = usageStreaks(["2026-09-01", "2026-09-02", "2026-09-05", "2026-09-06"], today);
    expect(s.longest).toEqual({ days: 2, from: "2026-09-05", to: "2026-09-06" });
  });

  it("reads days in any order, once each", () => {
    const s = usageStreaks(["2026-09-15", "2026-09-13", "2026-09-14", "2026-09-14"], today);
    expect(s.current.days).toBe(3);
  });

  it("does not let a day after today count", () => {
    // A clock that was set wrong once must not hand out a streak.
    const s = usageStreaks(["2026-09-15", "2026-09-16", "2026-09-17"], today);
    expect(s.current).toEqual({ days: 1, from: "2026-09-15", to: "2026-09-15" });
    expect(s.longest.days).toBe(1);
  });

  it("answers zero with no days at all", () => {
    expect(usageStreaks([], today)).toEqual({ current: { days: 0, from: null, to: null }, longest: { days: 0, from: null, to: null } });
  });
});

describe("skillUseName", () => {
  it("drops Realm's own namespace so a library skill counts once whichever route loaded it", () => {
    expect(skillUseName("realm:caikins-deslop")).toBe("caikins-deslop");
    expect(skillUseName("caikins-deslop")).toBe("caikins-deslop");
    expect(skillUseName("/realm:browsing")).toBe("browsing");
  });

  it("keeps another plugin's namespace, which is what tells two same-named skills apart", () => {
    expect(skillUseName("superpowers:brainstorming")).toBe("superpowers:brainstorming");
  });
});

describe("codexRateCardPrice", () => {
  /**
   * Codex's usage dashboard for the paid workspace account, Dec 2 and 3 2026 (UTC days), against the
   * rollouts' own `token_usage_record` lines for the same account and days. Credits are charged only
   * once the plan's allowance is used up, so the tokens here are the requests made while the account's
   * rate-limit snapshot read 100%: the rest of each day's tokens were covered by the plan.
   */
  const credits = (model: string, t: { input: number; cached: number; output: number }) =>
    estimateCostUsd(t.input, t.output, codexRateCardPrice(model), { read: t.cached, write: 0 })! / CODEX_CREDIT_USD;

  it("reproduces the dashboard's Codex credits from the rollouts' tokens", () => {
    const dec2 = credits("gpt-6.2-sol", { input: 20_966_303, cached: 1_627_752_320, output: 3_199_117 })
      + credits("gpt-6.1-sol", { input: 111_128, cached: 1_224_192, output: 7_890 });
    const dec3 = credits("gpt-6.2-sol", { input: 1_802_099, cached: 124_584_064, output: 191_289 })
      + credits("gpt-6.1-sol", { input: 9_644, cached: 66_304, output: 78 });
    // Dashboard: 5,947.969 and 445.071 Codex credits. The split at the limit is read from snapshots
    // taken after each request, so a request on either side of it can land on the wrong side.
    expect(dec2 / 5_947.969 - 1).toBeGreaterThan(-0.012);
    expect(dec2 / 5_947.969 - 1).toBeLessThan(0.012);
    expect(dec3 / 445.071 - 1).toBeGreaterThan(-0.012);
    expect(dec3 / 445.071 - 1).toBeLessThan(0.012);
  });

  it("prices in dollars at $0.05 a credit, charges no cache writes, and has no row for an unlisted model", () => {
    expect(codexRateCardPrice("gpt-6.1-sol")).toEqual({ priceIn: 2.5, priceOut: 12.5, priceCacheRead: 0.125, priceCacheWrite: 0 });
    expect(codexRateCardPrice("GPT-6.2 Sol")).toEqual(codexRateCardPrice("gpt-6.2-sol"));
    expect(codexRateCardPrice("gpt-6-astra")).toBeNull();
  });
});
