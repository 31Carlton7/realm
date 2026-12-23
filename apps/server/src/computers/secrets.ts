import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { addKeychainItem, hasKeychainItem, readKeychainItem, runFile, type RunFile } from "../cloud-spend/keychain";
import { defaultRealmHome } from "../paths";

/**
 * Where Realm keeps the secrets it makes for a computer: its SSH key and the access token its
 * realm-server gave this Mac. On a Mac that is the login Keychain, one item per secret, added and read
 * with `security` as the cloud keys are. Tests use `memorySecrets` and never touch the real Keychain.
 */
export interface SecretStore {
  get(service: string): Promise<string | null>;
  /** Whether the item is there, without reading the secret. */
  has(service: string): Promise<boolean>;
  set(service: string, secret: string): Promise<void>;
}

const resolveHome = (home: string): string => {
  try { return realpathSync(home); } catch { return home.replace(/(.)\/+$/, "$1"); }
};

/**
 * The Keychain item name for `service` in this Realm home. The Keychain is shared by every home on the
 * Mac, so any home but the default one gets a short hash of its folder on the end, and a scratch home
 * can never read, replace or delete the real home's items.
 */
export function keychainService(service: string, home: string): string {
  const resolved = resolveHome(home);
  if (resolved === resolveHome(defaultRealmHome())) return service;
  return `${service}-${createHash("sha256").update(resolved).digest("hex").slice(0, 8)}`;
}

export const keychainSecrets = (home: string, run: RunFile = runFile): SecretStore => ({
  get: async (service) => (await readKeychainItem(keychainService(service, home), run))?.secret ?? null,
  has: (service) => hasKeychainItem(keychainService(service, home), run),
  set: (service, secret) => addKeychainItem(keychainService(service, home), "realm", secret, run),
});

export function memorySecrets(): SecretStore & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    get: async (service) => items.get(service) ?? null,
    has: async (service) => items.has(service),
    set: async (service, secret) => { items.set(service, secret); },
  };
}
