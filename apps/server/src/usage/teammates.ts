import {
  AGENT_META, TEAMMATE_WAKERS, USAGE_REPORTING, bucketStart, teammateWords, totalTokens, usageDeltas,
  type AgentKind, type TeammateHeavyTurn, type TeammateUsage, type TeammateUsagePart, type TeammateWaker, type UsageDelta, type UsageSample,
} from "@realm/contracts";
import { isUnpriced, sliceSession, type PriceLookup } from "./aggregate";

/**
 * The pure half of a teammate's meter: its sessions' usage and the messages that reached its chat in,
 * `TeammateUsage` out. The dollars are `sliceSession`'s, so a teammate and the Usage page cannot price
 * one session differently.
 */

/** One of a teammate's sessions that ran in range. `samples` reach back past the range only far enough
 *  to difference a running total (`UsageService.samplesFor`). */
export type TeammateSessionUsage = { id: string; chat: boolean; agentKind: AgentKind; model: string | null; samples: UsageSample[] };

/** A message that reached a teammate's chat, other than one that joined another's turn. */
export type WakeMessage = { sessionId: string; seq: number; by: TeammateWaker };

/** A day needs this many turns before one of them can stand out: of two, one is nearly always over half. */
const HEAVY_MIN_TURNS = 3;

/** Whether a stored `user_message` came in on another's turn (`user_message.joined`). */
export const joinedTurn = (payload: unknown): boolean => (payload as { joined?: unknown } | undefined)?.joined === true;

/** Who sent a stored `user_message`, by the marks its payload carries. One with none was typed. */
export function wakerOf(payload: unknown): TeammateWaker {
  const p = (payload ?? {}) as { from?: { teammateId?: unknown }; scheduled?: unknown; goal?: unknown; board?: unknown; delegation?: { kind?: unknown } };
  if (p.delegation?.kind === "reports") return "reports";
  if (p.scheduled) return "clock";
  if (p.goal) return "goal";
  if (p.board) return "board";
  if (p.from) return p.from.teammateId ? "teammate" : "session";
  return "person";
}

/** A message's first line as the meter names a turn by it, null for the text Realm wrote. */
export function wakeText(by: TeammateWaker, payload: unknown): string | null {
  const text = (payload as { text?: unknown } | undefined)?.text;
  if (by === "reports" || by === "goal" || typeof text !== "string") return null;
  const line = teammateWords(text).split("\n").find((l) => l.trim())?.replace(/\s+/g, " ").trim();
  return line ? (line.length > 120 ? `${line.slice(0, 119).trimEnd()}…` : line) : null;
}

/** New text a delta put in front of the model: what was sent uncached, and what was written to the cache. */
const newTokensOf = (d: UsageDelta): number => d.inputTokens + d.cacheWriteTokens;

function partOf(sessions: readonly TeammateSessionUsage[], from: number, to: number, priceFor: PriceLookup): TeammateUsagePart {
  const part: TeammateUsagePart = { costUsd: 0, estimatedUsd: 0, sessions: 0, unmeasuredSessions: 0, unpricedModels: [], unsplitTokens: 0 };
  const unpriced = new Set<string>();
  for (const s of sessions) {
    const slice = sliceSession(s, from, to, "day", priceFor);
    part.sessions += 1;
    part.costUsd += slice.totals.costUsd;
    part.estimatedUsd += slice.totals.estimatedUsd;
    part.unmeasuredSessions += slice.totals.unmeasuredSessions;
    part.unsplitTokens += slice.unsplitTokens;
    if (isUnpriced(slice)) unpriced.add(s.model ?? `${AGENT_META[s.agentKind].label} default`);
  }
  part.unpricedModels = [...unpriced].sort();
  return part;
}

/** The turn a heavy turn is before its message is read: `seq` 0 when that message came before the range. */
export type HeavyTurnAt = Pick<TeammateHeavyTurn, "sessionId" | "seq" | "newTokens" | "dayTokens"> & { firstUsageSeq: number };

/**
 * One teammate's figures. `heavy` is left for the caller to name, since that takes reading the message:
 * the turn in range that took in the most new text, when that is over half of what its day took in.
 */
export function teammateUsage(input: {
  teammateId: string; sessions: readonly TeammateSessionUsage[]; wakes: readonly WakeMessage[];
  from: number; to: number; priceFor: PriceLookup;
}): { usage: Omit<TeammateUsage, "heavyTurn">; heavy: HeavyTurnAt | null } {
  const { sessions, from, to, priceFor } = input;
  const chats = sessions.filter((s) => s.chat);
  const wakes = Object.fromEntries(TEAMMATE_WAKERS.map((w) => [w, 0])) as Record<TeammateWaker, number>;
  for (const w of input.wakes) wakes[w.by] += 1;

  let newTokens = 0;
  let measured = false;
  let partial = false;
  const days = new Map<number, { total: number; turns: Map<string, HeavyTurnAt> }>();
  for (const s of chats) {
    const { series } = USAGE_REPORTING[s.agentKind];
    if (series === "none") { partial = true; continue; }
    const messages = input.wakes.filter((w) => w.sessionId === s.id).map((w) => w.seq).sort((a, b) => a - b);
    // Before `cumulativeTokens`, a Claude event counted the main loop's uncached input alone.
    if (series === "running-cost" && s.samples.some((x) => x.ts >= from && x.ts <= to && !x.cumulativeTokens)) partial = true;
    let at = 0;
    for (const d of usageDeltas(s.samples, series)) {
      if (d.ts < from || d.ts > to) continue;
      // Its input still holds what was cached, so how much of it was new is unknown.
      if (!d.cacheSplit) { partial = true; continue; }
      measured = true;
      const seq = d.seq ?? 0;
      while (at < messages.length && messages[at]! < seq) at++;
      const message = at > 0 ? messages[at - 1]! : 0;
      const added = newTokensOf(d);
      newTokens += added;
      const day = bucketStart(d.ts, "day");
      const cell = days.get(day) ?? { total: 0, turns: new Map<string, HeavyTurnAt>() };
      const key = `${s.id}:${message}`;
      const turn = cell.turns.get(key) ?? { sessionId: s.id, seq: message, newTokens: 0, dayTokens: 0, firstUsageSeq: seq };
      turn.newTokens += added;
      cell.total += added;
      cell.turns.set(key, turn);
      days.set(day, cell);
    }
  }

  let heavy: HeavyTurnAt | null = null;
  for (const { total, turns } of days.values()) {
    if (turns.size < HEAVY_MIN_TURNS) continue;
    for (const t of turns.values()) {
      if (t.newTokens > total / 2 && (heavy === null || t.newTokens > heavy.newTokens)) heavy = { ...t, dayTokens: total };
    }
  }
  return {
    usage: {
      teammateId: input.teammateId, wakes,
      chat: partOf(chats, from, to, priceFor), tasks: partOf(sessions.filter((s) => !s.chat), from, to, priceFor),
      // Nothing ran is a known zero; something ran and nothing was counted is not.
      newTokens: measured || !partial ? newTokens : null, newTokensPartial: partial && measured,
    },
    heavy,
  };
}

/** Whether a price list is needed at all: some tokens in range came with no dollars, on a model the
 *  engine's own rate card does not have. Asked first because the list can be a network read. */
export function needsPrices(sessions: readonly TeammateSessionUsage[], from: number, to: number, known: PriceLookup): boolean {
  return sessions.some((s) => s.model !== null && known(s.model, s.agentKind) === null
    && usageDeltas(s.samples, USAGE_REPORTING[s.agentKind].series).some((d) => d.ts >= from && d.ts <= to && d.costUsd === 0 && d.cacheSplit && totalTokens(d) > 0));
}
