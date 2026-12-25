import { z } from "zod";
import { IdSchema } from "./entities";
import { formatTokens, formatUsd } from "./usage";

/**
 * What a teammate costs, over a range of local days: its own chat, the task sessions it started, how
 * often it was woken and by whom, and the new text its chat took in.
 *
 * Every figure follows the Usage page's rules (`usage.ts`): dollars are API list rates rather than a
 * bill, an engine that reports nothing is counted and never drawn as $0.00, and a model with no price
 * is named rather than guessed at.
 */

export const TEAMMATE_USAGE_RANGES = [
  { id: "today", label: "Today", days: 1 },
  { id: "7d", label: "7 days", days: 7 },
  { id: "30d", label: "30 days", days: 30 },
] as const;
export type TeammateUsageRangeId = (typeof TEAMMATE_USAGE_RANGES)[number]["id"];

/** The last `days` local days, today included, up to `now`. By the calendar, so a day the clocks change
 *  on is still one day. */
export function teammateUsageWindow(days: number, now: number): { from: number; to: number } {
  const d = new Date(now);
  return { from: new Date(d.getFullYear(), d.getMonth(), d.getDate() - (days - 1)).getTime(), to: now };
}

/** What a group of sessions came to. `costUsd` is all that is known, so it is a floor whenever one of
 *  the three gaps under it is not empty (`usageAmount`). */
export const TeammateUsagePartSchema = z.object({
  costUsd: z.number(),
  /** The part of `costUsd` priced from the catalog rather than stated by the engine. */
  estimatedUsd: z.number(),
  /** Sessions that ran in range. */
  sessions: z.number().int(),
  /** Of those, the ones whose engine reports no usage at all. */
  unmeasuredSessions: z.number().int(),
  /** Models that ran here and have no known price. */
  unpricedModels: z.array(z.string()),
  /** Tokens left unpriced because their event recorded no cache split (`UsageSample.cacheSplit`). */
  unsplitTokens: z.number(),
});
export type TeammateUsagePart = z.infer<typeof TeammateUsagePartSchema>;

/**
 * Who sent a message that reached a teammate's chat. `session` is another session that is not a
 * teammate's, `reports` is Realm delivering what its sub-agents came back with, and `goal` is the
 * chat's own goal going on.
 */
export const TEAMMATE_WAKERS = ["person", "teammate", "reports", "clock", "session", "goal", "board"] as const;
export const TeammateWakerSchema = z.enum(TEAMMATE_WAKERS);
export type TeammateWaker = z.infer<typeof TeammateWakerSchema>;

/** The one turn that took in most of a day's new text. */
export const TeammateHeavyTurnSchema = z.object({
  sessionId: IdSchema,
  /** The `user_message` that started it, which `revealPrompt` opens the chat at. */
  seq: z.number().int(),
  ts: z.number().int(),
  by: TeammateWakerSchema,
  /** The first line of that message, or null for one Realm wrote. */
  text: z.string().nullable(),
  newTokens: z.number(),
  /** All the new text its chat took in on that local day, this turn included. */
  dayTokens: z.number(),
});
export type TeammateHeavyTurn = z.infer<typeof TeammateHeavyTurnSchema>;

export const TeammateUsageSchema = z.object({
  teammateId: IdSchema,
  chat: TeammateUsagePartSchema,
  tasks: TeammateUsagePartSchema,
  /** Messages that reached its chat in range, by who sent them. Several that shared one turn are one. */
  wakes: z.record(TeammateWakerSchema, z.number().int()),
  /** Uncached input plus cache writes, in its chat. Null when its engine reports no tokens. */
  newTokens: z.number().nullable(),
  /** Some of the chat's events counted only part of their input, so `newTokens` is low. */
  newTokensPartial: z.boolean(),
  heavyTurn: TeammateHeavyTurnSchema.nullable(),
});
export type TeammateUsage = z.infer<typeof TeammateUsageSchema>;

/** Two parts as one: a teammate's chat and its task sessions, for the figure that ranks it. */
export function addUsageParts(a: TeammateUsagePart, b: TeammateUsagePart): TeammateUsagePart {
  return {
    costUsd: a.costUsd + b.costUsd, estimatedUsd: a.estimatedUsd + b.estimatedUsd,
    sessions: a.sessions + b.sessions, unmeasuredSessions: a.unmeasuredSessions + b.unmeasuredSessions,
    unpricedModels: [...new Set([...a.unpricedModels, ...b.unpricedModels])].sort(), unsplitTokens: a.unsplitTokens + b.unsplitTokens,
  };
}

export const wakeCount = (u: Pick<TeammateUsage, "wakes">): number => TEAMMATE_WAKERS.reduce((n, w) => n + (u.wakes[w] ?? 0), 0);

/** Whether it did nothing at all in range, which is the one case where "it cost nothing" is known. */
export const usageIdle = (u: TeammateUsage): boolean => u.chat.sessions + u.tasks.sessions + wakeCount(u) === 0;

/** Whether some of what ran has no dollars behind it, so `costUsd` is less than the whole. */
const hasGap = (p: TeammateUsagePart): boolean => p.unmeasuredSessions > 0 || p.unpricedModels.length > 0 || p.unsplitTokens > 0;

/** A part's cost in words: a figure, a floor ("$1.20 or more") when some of it is unknown, or
 *  "not reported" when none of it is known. Never $0.00 for a cost nobody stated. */
export function usageAmount(p: TeammateUsagePart): string {
  if (!hasGap(p)) return formatUsd(p.costUsd);
  if (p.costUsd > 0) return `${formatUsd(p.costUsd)} or more`;
  return p.unmeasuredSessions === p.sessions ? "not reported" : "not known";
}

/** Why a part's cost is a floor or missing, as one sentence, or null when it is whole. */
export function usageGap(p: TeammateUsagePart): string | null {
  const parts = [
    p.unmeasuredSessions > 0 ? `${p.unmeasuredSessions} ${p.unmeasuredSessions === 1 ? "session ran" : "sessions ran"} on an engine that reports no usage` : "",
    p.unpricedModels.length > 0 ? `no price is known for ${p.unpricedModels.join(", ")}` : "",
    p.unsplitTokens > 0 ? `${formatTokens(p.unsplitTokens)} tokens were recorded without what was cached` : "",
  ].filter(Boolean);
  if (parts.length === 0) return null;
  return `Not all of it is counted: ${parts.join("; ")}.`;
}

const WAKER_WORDS: Record<Exclude<TeammateWaker, "person">, string> = {
  teammate: "teammates", reports: "sub-agent reports", clock: "its clock", session: "other sessions", goal: "its goal", board: "the team board",
};

/** "12 by teammates, 3 by the person", most first. `person` names the reader where it is them. */
export function wakesBy(u: Pick<TeammateUsage, "wakes">, person = "the person"): string {
  return TEAMMATE_WAKERS.map((w) => [w, u.wakes[w] ?? 0] as const).filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([w, n]) => `${n} by ${w === "person" ? person : WAKER_WORDS[w]}`).join(", ");
}
