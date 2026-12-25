import { addKeychainItem, deleteKeychainItem, hasKeychainItem, keychainService, readKeychainItem, runFile, type RunFile } from "../cloud-spend/keychain";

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
  /** Deletes the item under exactly this name, if there is one. */
  delete(service: string): Promise<void>;
}

export const keychainSecrets = (home: string, run: RunFile = runFile): SecretStore => ({
  get: async (service) => (await readKeychainItem(keychainService(service, home), run))?.secret ?? null,
  has: (service) => hasKeychainItem(keychainService(service, home), run),
  set: (service, secret) => addKeychainItem(keychainService(service, home), "realm", secret, run),
  delete: (service) => deleteKeychainItem(keychainService(service, home), run),
});

export function memorySecrets(): SecretStore & { items: Map<string, string> } {
  const items = new Map<string, string>();
  return {
    items,
    get: async (service) => items.get(service) ?? null,
    has: async (service) => items.has(service),
    set: async (service, secret) => { items.set(service, secret); },
    delete: async (service) => { items.delete(service); },
  };
}
