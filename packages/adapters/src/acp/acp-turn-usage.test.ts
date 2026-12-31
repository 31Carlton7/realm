import { describe, expect, it } from "vitest";
import { acpTurnUsage } from "./acp-adapter";

describe("acpTurnUsage", () => {
  it("reads agy's per-turn counts as uncached input, cache read and output, thoughts not added again", () => {
    // agy 1.5.30's shape: inputTokens + cachedReadTokens + outputTokens = totalTokens, thoughtTokens inside output.
    const usage = { inputTokens: 2302, outputTokens: 20, cachedReadTokens: 17549, cachedWriteTokens: 0, thoughtTokens: 18, totalTokens: 19871 };
    expect(acpTurnUsage({ stopReason: "end_turn", usage })).toEqual({
      costUsd: 0, inputTokens: 2302, outputTokens: 20, numTurns: 1, cacheReadTokens: 17549, cacheWriteTokens: 0,
    });
  });

  it("counts a stopped turn's tokens too: they were spent", () => {
    expect(acpTurnUsage({ stopReason: "cancelled", usage: { inputTokens: 5, outputTokens: 1 } })).toMatchObject({ inputTokens: 5, outputTokens: 1, numTurns: 1 });
  });

  it.each([
    ["no usage", { stopReason: "end_turn" }],
    ["no token counts", { stopReason: "end_turn", usage: { totalTokens: 12 } }],
    ["no result", null],
  ])("answers nothing for %s", (_what, result) => {
    expect(acpTurnUsage(result)).toBeNull();
  });
});
