import type { Usage } from "./transcript-model";

/**
 * A session's spend as its usage panel shows it: Context, Output and Turns, and Cost once the agent
 * reported one. A cost of 0 means "not reported", not "free" (most engines report none), so it is null
 * then. Claude's cost is its own list-price figure for the tokens, whatever plan the account is on.
 */
export function sessionSpend(usage: Usage): { context: number; output: number; turns: number; costUsd: number | null } {
  return { context: usage.contextTokens ?? 0, output: usage.outputTokens, turns: usage.numTurns, costUsd: usage.costUsd > 0 ? usage.costUsd : null };
}
