import {
  addUsageParts, formatTokens, sessionLink, usageAmount, usageGap, usageIdle, wakeCount, wakesBy,
  type TeammateHeavyTurn, type TeammateUsage,
} from "@realm/contracts";

/** A teammate's meter as the team tools say it: `team_list`'s few words, `teammate_get`'s few lines. */

const sessionCount = (n: number): string => `${n} task ${n === 1 ? "session" : "sessions"}`;

/** Today's cost for a teammate's `team_list` line, its chat and its task sessions together. */
export function costToday(u: TeammateUsage): string {
  return usageIdle(u) ? "cost nothing today" : `cost today ${usageAmount(addUsageParts(u.chat, u.tasks))}`;
}

/** Whose message started a turn. */
const HEAVY_BY: Record<TeammateHeavyTurn["by"], string> = {
  person: "a message from the person", teammate: "a teammate's message", reports: "its sub-agents' reports",
  clock: "its clock", session: "another session's message", goal: "its own goal", board: "the team board",
};

function heavyLine(t: TeammateHeavyTurn): string {
  const what = t.text ? `${HEAVY_BY[t.by]}, "${t.text}"` : HEAVY_BY[t.by];
  return `  One turn took in ${formatTokens(t.newTokens)} of that day's ${formatTokens(t.dayTokens)}: ${what} (${new Date(t.ts).toISOString()}, event ${t.seq} of ${sessionLink(t.sessionId)}).`;
}

function rangeLines(label: string, u: TeammateUsage): string[] {
  if (usageIdle(u)) return [`- ${label}: did nothing, so it cost nothing.`];
  const whole = addUsageParts(u.chat, u.tasks);
  const wakes = wakeCount(u);
  const newText = u.newTokens === null ? "not reported" : `${formatTokens(u.newTokens)} tokens${u.newTokensPartial ? " or more" : ""}`;
  const gap = usageGap(whole);
  return [
    `- ${label}: ${usageAmount(whole)}. Its chat ${usageAmount(u.chat)}; ${sessionCount(u.tasks.sessions)} ${usageAmount(u.tasks)}. Woken ${wakes === 1 ? "once" : `${wakes} times`}${wakes > 0 ? ` (${wakesBy(u)})` : ""}. New text its chat took in: ${newText}.${gap ? ` ${gap}` : ""}`,
    ...(u.heavyTurn ? [heavyLine(u.heavyTurn)] : []),
  ];
}

/** `teammate_get`'s cost lines, one per range. */
export const costLines = (ranges: readonly { label: string; usage: TeammateUsage }[]): string[] =>
  ["Cost at API prices, which a plan does not bill:", ...ranges.flatMap((r) => rangeLines(r.label, r.usage))];
