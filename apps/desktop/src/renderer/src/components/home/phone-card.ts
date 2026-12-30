/**
 * Where Home's iPhone card stands, kept in one app-wide setting.
 *
 * Setup in this version writes `waiting` with its first session's id; that session's first answer
 * makes it `due`; pairing a phone or putting the card away makes it `done` for good. A home set up
 * before this version has no value at all, and never sees the card.
 */
export type PhoneCard = { at: "waiting"; sessionId: string } | { at: "due" } | { at: "done" };

export function parsePhoneCard(raw: unknown): PhoneCard | null {
  if (typeof raw !== "object" || raw === null) return null;
  const v = raw as { at?: unknown; sessionId?: unknown };
  if (v.at === "waiting" && typeof v.sessionId === "string") return { at: "waiting", sessionId: v.sessionId };
  if (v.at === "due" || v.at === "done") return { at: v.at };
  return null;
}

/** Whether Home shows the card: only once it is due, never for someone who chose the plain greeting
 *  as the start screen, and never once a phone is paired, whichever way it was paired. */
export function phoneCardShown({ card, home, phones }: { card: PhoneCard | null; home: string; phones: number }): boolean {
  return card?.at === "due" && home !== "greeting" && phones === 0;
}
