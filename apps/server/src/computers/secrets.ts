import { chmodSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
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

/**
 * Secrets in a 0600 JSON file, for a computer with no Keychain (Linux, Windows), as host tokens are
 * kept there. The file is written whole and renamed into place.
 */
export function fileSecrets(file: string): SecretStore {
  const all = (): Record<string, string> => {
    try { return JSON.parse(readFileSync(file, "utf8")) as Record<string, string>; } catch { return {}; }
  };
  const write = (items: Record<string, string>) => {
    if (!Object.keys(items).length) { rmSync(file, { force: true }); return; }
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(items, null, 2)}\n`, { mode: 0o600 });
    chmodSync(tmp, 0o600);
    renameSync(tmp, file);
  };
  return {
    get: async (service) => (Object.hasOwn(all(), service) ? all()[service]! : null),
    has: async (service) => Object.hasOwn(all(), service),
    set: async (service, secret) => write({ ...all(), [service]: secret }),
    delete: async (service) => { const items = all(); delete items[service]; write(items); },
  };
}
