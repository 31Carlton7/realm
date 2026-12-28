import type { Usage } from "./transcript-model";

/**
 * A session's spend as Realm shows it: its tokens, and the cost its agent reported. A cost of 0 means
 * "not reported", not "free" (most engines report none), so it is null then. The per-session cost is
 * the harness's own figure, never a list-price estimate: those are Settings ▸ Usage's, over many sessions.
 */
export function sessionSpend(usage: Usage): { tokens: number; costUsd: number | null; estimated: boolean } {
  return { tokens: usage.inputTokens + usage.outputTokens, costUsd: usage.costUsd > 0 ? usage.costUsd : null, estimated: false };
}
