import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { BrowserPermissionBroker } from "../browsers/permissions";
import { err } from "./tool-result";

/**
 * The gate every agent write to Realm itself goes through: the person started this turn, and, where
 * the tool asks for one, the person answered its card. A turn a teammate's message, a schedule,
 * another session or the engine started is refused, naming who started it, so the agent can tell
 * the person what to say and where.
 */
export type AgentWriteGateDeps = {
  sessions: { personStartedTurn(sessionId: string): boolean };
  /** Who started the caller's turn, in words (`TeammatesService.turnOrigin`). */
  turnOrigin(sessionId: string): string;
};

/** The refusal's words: "<rule> only in a turn the person started; ask them to say it in <where>. <nothing>" */
export type AgentWriteRule = {
  /** What is done only in a person's turn: "Spaces are made", "Access changes". */
  rule: string;
  /** Where the person says it: "this chat", "your chat". */
  where: string;
  /** What did not happen: "Nothing was made.", "Nothing changed." */
  nothing: string;
};

export type AgentWriteCardDeps = {
  /** Whether the turn also gave the agent other agents' FYIs to read (`SessionService.turnHasFyis`). */
  sessions: { turnHasFyis(sessionId: string): boolean };
  broker: Pick<BrowserPermissionBroker, "gate">;
};

export type AgentWriteCard = {
  /** The key `allow_always` remembers, and the tool name the card shows unless `toolName` is set. */
  toolKey: string;
  /** The tool name the card shows, when `toolKey` is narrower than the tool. */
  toolName?: string;
  title: string;
  input: Record<string, unknown>;
  /** Shown even on Full access, and never remembered as "always". */
  always?: boolean;
};

/** The refusal to return when the person did not start this turn, or null when they did. */
export function refuseUnlessPersonTurn(d: AgentWriteGateDeps, sessionId: string, words: AgentWriteRule): CallToolResult | null {
  if (d.sessions.personStartedTurn(sessionId)) return null;
  return err(`refused: this turn was started by ${d.turnOrigin(sessionId)}, not by the person. ${words.rule} only in a turn the person started; ask them to say it in ${words.where}. ${words.nothing}`);
}

/**
 * The card for one write; the refusal to return when the person (or the session's mode) says no, or null.
 *
 * FYIs go out with the person's message, so a turn they started can hold words they never saw, and the
 * agent may be acting on those. In such a turn the card always shows, says why, and takes Allow only
 * from a person.
 */
export async function askCard(d: AgentWriteCardDeps, sessionId: string, card: AgentWriteCard): Promise<CallToolResult | null> {
  const fyis = d.sessions.turnHasFyis(sessionId);
  const title = fyis ? `${card.title.replace(/\.$/, "")}. Realm is asking because FYIs from other agents came with your message` : card.title;
  const gate = await d.broker.gate(sessionId, card.toolKey, title, card.input, card.toolName ?? card.toolKey, {
    ...(card.always || fyis ? { alwaysPrompt: true } : {}), ...(fyis ? { personOnly: true } : {}),
  });
  return gate.allowed ? null : err(gate.reason);
}

/** For a write the person's own turn is enough for: a card only when FYIs came with that turn. */
export async function askCardIfFyis(d: AgentWriteCardDeps, sessionId: string, card: Omit<AgentWriteCard, "always">): Promise<CallToolResult | null> {
  return d.sessions.turnHasFyis(sessionId) ? askCard(d, sessionId, card) : null;
}

/** Both, in order: the person's turn first, so a turn that is not theirs never puts a card in front of them. */
export async function requirePersonTurnAndCard(
  d: AgentWriteGateDeps & AgentWriteCardDeps,
  sessionId: string,
  words: AgentWriteRule,
  card: AgentWriteCard,
): Promise<CallToolResult | null> {
  return refuseUnlessPersonTurn(d, sessionId, words) ?? askCard(d, sessionId, card);
}

/**
 * Refuses, in a session a Mac made through its link to this computer, a tool that starts work here on
 * its own later. The Mac shows only the sessions it made, so a schedule's run, a teammate's chat or a
 * clock's turn would wait at a card nobody sees and keep the computer from stopping when idle. A
 * session on the Mac can ask for the same thing: there the work starts on the Mac, where it shows.
 */
export function refuseThroughLink(sessions: { madeThroughLink(sessionId: string): boolean }, sessionId: string,
  words: { what: string; nothing: string }): CallToolResult | null {
  if (!sessions.madeThroughLink(sessionId)) return null;
  return err(`refused: this session runs on a computer your Mac connects to, where ${words.what} wouldn't show in your Realm. Ask for it in a session on your Mac instead; it will run on your Mac. ${words.nothing}`);
}
