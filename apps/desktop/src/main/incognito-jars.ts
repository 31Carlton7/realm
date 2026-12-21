/**
 * Incognito tabs' cookie jars (3.1). Every incognito tab of a profile shares one in-memory Electron
 * session, so a sign-in popup or a link opened in a new tab stays signed in, and the jar is emptied
 * when the profile's last incognito tab closes. The next incognito tab starts in a new one.
 *
 * Electron keeps an in-memory session and its data for as long as the app runs, even after its last
 * view is gone, so closing the last tab clears the session itself and moves the profile to a new
 * epoch: a jar's name is never handed out again once it has been cleared.
 *
 * Electron-free: the sessions arrive through `sessionFor`, so a unit test can see each clear.
 */

/** A partition main mints for an incognito tab. No `persist:` prefix, which is what keeps it in memory,
 *  and never a name `isBrowserPartition` accepts. */
export const isIncognitoPartition = (p: unknown): p is string =>
  typeof p === "string" && /^browser-incognito-[0-9A-Za-z]{1,64}-\d+$/.test(p);

/** The three clears an incognito jar gets when its last tab closes. */
export type IncognitoSession = {
  clearStorageData(): Promise<void>;
  clearCache(): Promise<void>;
  clearAuthCache(): Promise<void>;
};

export class IncognitoJars {
  private epochs = new Map<string, number>();
  private tabs = new Map<string, { profileId: string; partition: string }>();

  constructor(private sessionFor: (partition: string) => IncognitoSession) {}

  /** The jar a profile's next incognito tab opens in: the one its open tabs share, or a fresh one. */
  partitionFor(profileId: string): string {
    return `browser-incognito-${profileId}-${this.epochs.get(profileId) ?? 1}`;
  }

  /** The partition a pane's view is made in. A normal pane gets its profile's persistent jar; an
   *  incognito pane gets its profile's incognito jar, and is counted as one of the jar's tabs. */
  viewPartition(browserId: string, owner: { profileId: string; partition: string; incognito: boolean }): string {
    if (!owner.incognito) return owner.partition;
    const partition = this.partitionFor(owner.profileId);
    this.tabs.set(browserId, { profileId: owner.profileId, partition });
    return partition;
  }

  /** A tab was closed or deleted. The profile's last one empties the jar. Not an incognito tab: nothing. */
  async closed(browserId: string): Promise<void> {
    const tab = this.tabs.get(browserId);
    if (!tab) return;
    this.tabs.delete(browserId);
    if ([...this.tabs.values()].some((t) => t.partition === tab.partition)) return;
    // Moved on before the clear is awaited, so a tab opened meanwhile never lands in the old jar.
    this.epochs.set(tab.profileId, (this.epochs.get(tab.profileId) ?? 1) + 1);
    await clear(this.sessionFor(tab.partition));
  }

  /** The profile an open incognito jar belongs to. Read only to offer that profile's saved passwords;
   *  nothing here writes a passkey, a password or a cookie into any profile. */
  ownerOf(partition: string): string | null {
    for (const t of this.tabs.values()) if (t.partition === partition) return t.profileId;
    return null;
  }

  /** Every jar a tab is open in now. */
  all(): string[] {
    return [...new Set([...this.tabs.values()].map((t) => t.partition))];
  }

  /** Quit: every open jar is emptied, and every profile with one moves to a new one. */
  async clearAll(): Promise<void> {
    const partitions = this.all();
    for (const profileId of new Set([...this.tabs.values()].map((t) => t.profileId))) this.epochs.set(profileId, (this.epochs.get(profileId) ?? 1) + 1);
    this.tabs.clear();
    await Promise.all(partitions.map((p) => clear(this.sessionFor(p))));
  }
}

async function clear(session: IncognitoSession): Promise<void> {
  await Promise.all([session.clearStorageData(), session.clearCache(), session.clearAuthCache()]);
}
