import type { SendMessage } from "../sessions/service";

/**
 * The server's own record of agents driving Realm's window, and the one place a window message is
 * decided to be the person's or a driving agent's.
 *
 * The window marks what it sends while an agent drives it (`drivenBy`, see `APP_DRIVE_GLOBAL` in
 * contracts). This ledger is the second lock, which needs nothing from the window: every `app_act`
 * is bracketed here, and a window message that arrives while one is in flight, or within
 * `DRIVE_GRACE_MS` of its end, is the driving agent's even if the window did not say so. The grace is
 * kept short on purpose: it is the time for the send that an act's Enter set off to reach the server,
 * and a person sending inside it would be counted as the agent (the safe side, but still wrong).
 */
export const DRIVE_GRACE_MS = 1_500;

export class AppDriveLedger {
  private readonly inFlight = new Map<number, string>();
  private last: { sessionId: string; endedAt: number } | null = null;
  private seq = 0;

  constructor(private readonly now: () => number = Date.now) {}

  /** An act on the window by `sessionId` starts; the returned function ends it. */
  begin(sessionId: string): () => void {
    const id = ++this.seq;
    this.inFlight.set(id, sessionId);
    return () => {
      if (!this.inFlight.delete(id)) return;
      this.last = { sessionId, endedAt: this.now() };
    };
  }

  /** The session driving the window now, or whose act ended under `DRIVE_GRACE_MS` ago. */
  driver(): string | null {
    const acting = [...this.inFlight.values()].at(-1);
    if (acting) return acting;
    if (this.last && this.now() - this.last.endedAt <= DRIVE_GRACE_MS) return this.last.sessionId;
    return null;
  }
}

/** Who a window message is from: the person, or the agent driving the window. */
export type WindowSender = Pick<SendMessage, "byPerson" | "from" | "note">;

/**
 * The sender fields for a message the window sent. `drivenBy` is the window's own word; `principal`
 * is who the socket is. Only Realm's own window (`local`) can be driven, so a phone's message is
 * the person's whatever the ledger says.
 */
export function windowSender(
  d: { ledger: AppDriveLedger; titleOf(sessionId: string): string | null },
  drivenBy: string | undefined,
  principal: string,
): WindowSender {
  const driver = drivenBy ?? (principal === "local" ? d.ledger.driver() : null);
  // Any claim at all, even one naming no session, means not the person.
  if (driver === null) return { byPerson: true };
  const title = d.titleOf(driver) ?? "an agent";
  return {
    from: { sessionId: driver, title },
    note: `\n\n[Realm] The person did not send this. The agent in another session, "${title}", typed it into this session's prompter while driving Realm's window.`,
  };
}
