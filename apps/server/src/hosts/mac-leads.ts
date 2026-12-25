/**
 * On a computer: the sessions Macs mirror, and which of them a Mac also shows the sub-agents of.
 *
 * A Mac reads the events of every session it mirrors (`sessions.events`), and one at protocol 3 or
 * later asks for their sub-agents (`sessions.children`) on every connect and every session it makes.
 * A sub-agent that raises a card under a session only an older Mac mirrors cannot reach the person,
 * so the session's own transcript says so, once per sub-agent. Kept in memory: a Mac reads its
 * sessions again on its next connect.
 */
export class MacLeads {
  private mirrored = new Set<string>();
  private adopted = new Set<string>();
  private told = new Set<string>();

  mirror(ids: readonly string[]): void {
    for (const id of ids) this.mirrored.add(id);
  }

  adopt(ids: readonly string[]): void {
    for (const id of ids) { this.mirrored.add(id); this.adopted.add(id); }
  }

  /** Whether the card `childId` raised under `leadId` needs the note, the first time it is asked. */
  tellOldMac(leadId: string, childId: string): boolean {
    if (!this.mirrored.has(leadId) || this.adopted.has(leadId) || this.told.has(childId)) return false;
    this.told.add(childId);
    return true;
  }
}
