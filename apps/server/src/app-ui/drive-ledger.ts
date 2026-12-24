import type { SendMessage } from "../sessions/service";

/**
 * The server's own record of agents driving Realm's window, and the one place a window message is
 * decided to be the person's or a driving agent's.
 *
 * The window marks what it sends while an agent drives it (`drivenBy`, see `APP_DRIVE_GLOBAL` in
 * contracts), and main refuses to act on a window that did not take the mark, so that mark is the
 * attribution. This ledger is a second lock that needs nothing from the window: a window message that
 * arrives while an `app_act` is in flight is the acting agent's even if the window did not say so.
 *
 * Only while in flight, with no grace after. A grace long enough to matter took the person's own
 * message, typed a second after an agent's act ended, for the agent's (found by the live check); the
 * window's lease, which ends on the person's own input, is what covers the time after an act.
 */
export class AppDriveLedger {
  private readonly inFlight = new Map<number, string>();
  private seq = 0;

  /** An act on the window by `sessionId` starts; the returned function ends it. */
  begin(sessionId: string): () => void {
    const id = ++this.seq;
    this.inFlight.set(id, sessionId);
    return () => { this.inFlight.delete(id); };
  }

  /** The session whose act on the window is in flight now, if any. */
  driver(): string | null {
    return [...this.inFlight.values()].at(-1) ?? null;
  }
}

/** Who a window message is from: the person, or the agent driving the window. */
export type WindowSender = Pick<SendMessage, "byPerson" | "from" | "windowDrive">;

/** What the agent is told under a message another session's agent typed into its prompter. Added at
 *  the wire (`SessionService.resolveMentions`) from `windowDrive`, not kept on the message, so an edit
 *  to a queued message never says it twice. */
export const windowDriveNote = (title: string): string =>
  `\n\n[Realm] The person did not send this. The agent in another session, "${title}", typed it into this session's prompter while driving Realm's window.`;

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
  return { from: { sessionId: driver, title }, windowDrive: true };
}
