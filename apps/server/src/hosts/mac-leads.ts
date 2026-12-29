/**
 * On a computer: the sessions Macs mirror, and which of them a Mac also shows the sub-agents of.
 *
 * A Mac reads the events of every session it mirrors (`sessions.events`), and one at protocol 3 or
 * later asks for their sub-agents (`sessions.children`) on every connect and every session it makes.
 * Adoption follows the line of sessions that started each other: a Mac adopts a sub-agent the moment
 * one of its events arrives, without asking this computer, so a session counts as shown when any
 * session up its line was asked for. A sub-agent that raises a card under a session only an older Mac
 * mirrors cannot reach the person, so that session's transcript says so, once per sub-agent. Kept in
 * memory: a Mac reads its sessions again on its next connect.
 */
export class MacLeads {
  private mirrored = new Set<string>();
  private adopted = new Set<string>();
  private told = new Set<string>();

  constructor(private parentOf: (id: string) => string | null) {}

  mirror(ids: readonly string[]): void {
    for (const id of ids) this.mirrored.add(id);
  }

  adopt(ids: readonly string[]): void {
    for (const id of ids) { this.mirrored.add(id); this.adopted.add(id); }
  }

  /** The session to tell, the first time the sub-agent `childId` raises a card: the nearest one up its
   *  line a Mac mirrors, when no Mac shows any of that line's sub-agents. */
  oldMacLead(childId: string): string | null {
    if (this.told.has(childId)) return null;
    let lead: string | null = null;
    const seen = new Set<string>();
    for (let id = this.parentOf(childId); id !== null && !seen.has(id); id = this.parentOf(id)) {
      if (this.adopted.has(id)) return null;
      if (lead === null && this.mirrored.has(id)) lead = id;
      seen.add(id);
    }
    if (lead !== null) this.told.add(childId);
    return lead;
  }
}
