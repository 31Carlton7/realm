/**
 * Settings ▸ General ▸ Updates: whether a downloaded update installs the next time Realm quits.
 * On unless turned off, so a home that predates the setting has it on and an explicit `false` stays
 * off. Off, an update still downloads and waits for Restart to update (`main/updater.ts`).
 */
export const UPDATES_AUTO_INSTALL_KEY = "updates.autoInstall";
export const UPDATES_AUTO_INSTALL_DEFAULT = true;

/** The stored value, read: only an explicit `false` turns it off. */
export function autoInstallUpdates(stored: unknown): boolean {
  return stored !== false;
}
