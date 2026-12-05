import { describe, expect, it } from "vitest";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "@realm/test-utils";
import { codexRateCardPrice } from "@realm/contracts";
import { CodexRolloutReader, parseRollout, summarizeOutside } from "./outside";

/** Lines in a real rollout's shape (Codex 0.173, Dec 2026), trimmed to the fields read, ids replaced. */
const meta = (id: string, originator: string) => JSON.stringify({
  timestamp: "2026-12-02T08:07:39.378Z", type: "session_meta",
  payload: { id, session_id: id, originator, cli_version: "0.173.0", source: "vscode", base_instructions: { text: "…" } },
});
const turn = (model: string) => JSON.stringify({ timestamp: "2026-12-02T08:07:40.895Z", type: "turn_context", payload: { model, effort: "high" } });
const usage = (ts: string, input: number, cached: number, output: number) => JSON.stringify({
  timestamp: ts, type: "token_usage_record",
  payload: {
    usage: { input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: output, reasoning_output_tokens: 0, total_tokens: input + output },
    // The running totals beside it are the thread's, and are never summed.
    thread_token_usage: { input_tokens: 9_999_999, cached_input_tokens: 9_999_999, output_tokens: 9_999_999 },
  },
});
const tokenCount = JSON.stringify({ timestamp: "2026-12-02T08:07:43.110Z", type: "event_msg", payload: { type: "token_count", info: { total_token_usage: { input_tokens: 1 } } } });

const rollout = (id: string, originator: string, lines: string[]) => [meta(id, originator), ...lines, ""].join("\n");

describe("parseRollout", () => {
  it("sums each request's own usage, takes cached input out of input, and follows the model", () => {
    const r = parseRollout(rollout("t-1", "Codex Desktop", [
      turn("gpt-6-astra"),
      usage("2026-12-02T08:07:43.106Z", 34_338, 14_976, 108),
      tokenCount,
      "{ cut in half",
      turn("gpt-6.2-sol"),
      usage("2026-12-02T08:07:46.245Z", 34_818, 34_176, 199),
    ]));
    expect(r.threadId).toBe("t-1");
    expect(r.originator).toBe("Codex Desktop");
    expect(r.records).toEqual([
      { ts: Date.parse("2026-12-02T08:07:43.106Z"), model: "gpt-6-astra", inputTokens: 19_362, cacheReadTokens: 14_976, outputTokens: 108 },
      { ts: Date.parse("2026-12-02T08:07:46.245Z"), model: "gpt-6.2-sol", inputTokens: 642, cacheReadTokens: 34_176, outputTokens: 199 },
    ]);
  });
});

describe("summarizeOutside", () => {
  const from = Date.parse("2026-12-01T00:00:00Z");
  const to = Date.parse("2026-12-03T23:59:59Z");
  const priceFor = (model: string | null) => (model ? codexRateCardPrice(model) : null);
  const rollouts = [
    parseRollout(rollout("exec-1", "codex_exec", [turn("gpt-6.1-sol"), usage("2026-12-02T10:00:00Z", 1_000_000, 800_000, 10_000)])),
    parseRollout(rollout("tui-1", "codex-tui", [turn("gpt-6.1-sol"), usage("2026-12-02T11:00:00Z", 200_000, 0, 0)])),
    // Realm ran this thread: it is already in Realm's figures.
    parseRollout(rollout("realm-thread", "realm", [turn("gpt-6.2-sol"), usage("2026-12-02T10:00:00Z", 9_000_000, 8_000_000, 90_000)])),
    // A Realm from another home (a dev build, a live check): Realm's, and not this home's session.
    parseRollout(rollout("other-home", "realm", [turn("gpt-6.2-sol"), usage("2026-12-02T10:00:00Z", 5_000_000, 0, 0)])),
    // Before the range.
    parseRollout(rollout("old", "codex_exec", [turn("gpt-6.1-sol"), usage("2026-11-20T10:00:00Z", 5_000_000, 0, 0)])),
  ];

  it("counts only Codex that no Realm ran, priced and split by the client that ran it", () => {
    const out = summarizeOutside({ rollouts, realmThreads: new Set(["realm-thread"]), from, to, bucket: "day", priceFor });
    // exec: 200k uncached × $2.50 + 800k cached × $0.125 + 10k out × $12.50 = 0.5 + 0.1 + 0.125
    // tui: 200k uncached × $2.50 = 0.5
    expect(out?.totals.costUsd).toBeCloseTo(1.225, 6);
    expect(out?.totals).toMatchObject({ inputTokens: 400_000, cacheReadTokens: 800_000, outputTokens: 10_000, sessions: 2, turns: 2 });
    expect(out?.sources.map((s) => [s.label, s.sessions])).toEqual([["codex exec", 1], ["Codex CLI", 1]]);
    expect(out?.buckets.reduce((n, b) => n + b.tokens, 0)).toBe(1_210_000);
  });

  it("is null when nothing outside Realm ran in range", () => {
    expect(summarizeOutside({ rollouts: rollouts.slice(2), realmThreads: new Set(["realm-thread"]), from, to, bucket: "day", priceFor })).toBeNull();
  });
});

describe("CodexRolloutReader", () => {
  it("skips rollouts untouched since the range began, and re-reads one that grew", async () => {
    const home = tempDir("realm-codex-home-");
    const dir = join(home, "sessions", "2026", "12", "02");
    mkdirSync(dir, { recursive: true });
    const live = join(dir, "rollout-2026-12-02T10-00-00-a.jsonl");
    const stale = join(dir, "rollout-2026-12-02T09-00-00-b.jsonl");
    writeFileSync(live, rollout("a", "codex_exec", [turn("gpt-6.1-sol"), usage("2026-12-02T10:00:00Z", 10, 0, 1)]));
    writeFileSync(stale, rollout("b", "codex_exec", [turn("gpt-6.1-sol"), usage("2026-11-02T10:00:00Z", 10, 0, 1)]));
    const old = new Date("2026-11-02T12:00:00Z");
    utimesSync(stale, old, old);

    const reader = new CodexRolloutReader(home);
    const since = Date.parse("2026-12-01T00:00:00Z");
    expect((await reader.since(since)).map((r) => r.threadId)).toEqual(["a"]);

    writeFileSync(live, rollout("a", "codex_exec", [turn("gpt-6.1-sol"), usage("2026-12-02T10:00:00Z", 10, 0, 1), usage("2026-12-02T10:01:00Z", 20, 0, 2)]));
    expect((await reader.since(since))[0]?.records).toHaveLength(2);
  });

  it("reads nothing from a home with no sessions folder", async () => {
    expect(await new CodexRolloutReader(tempDir("realm-codex-empty-")).since(0)).toEqual([]);
  });
});
