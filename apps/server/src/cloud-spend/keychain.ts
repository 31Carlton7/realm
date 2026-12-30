import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import { defaultRealmHome } from "../paths";

/**
 * Cloud keys Realm reads from the login Keychain, one generic password per provider, which the user
 * adds with `security add-generic-password`. Realm reads them with the same `security` tool, so the
 * item's access list already trusts the reader and no prompt appears. The items under these names
 * are the user's to add; Disconnect deletes one. A cloud account added in Settings ▸ Devices gets its
 * own item (`cloudAccountKeychainService`), which Realm adds and deletes itself. Every name goes through
 * `keychainService` for the server's home before it reaches the Keychain.
 */
export const KEYCHAIN_SERVICE = { gcp: "realm-cloud-gcp", aws: "realm-cloud-aws", blaxel: "realm-cloud-blaxel", azure: "realm-cloud-azure" } as const;

const resolveHome = (home: string): string => {
  try { return realpathSync(home); } catch { return home.replace(/(.)\/+$/, "$1"); }
};

/**
 * The Keychain item name for `service` in this Realm home. The Keychain is shared by every home on the
 * Mac, so any home but the default one gets a short hash of its folder on the end, and a scratch home
 * can never read, replace or delete the real home's items. The default home keeps the bare name, so
 * keys added before homes had names of their own still read.
 */
export function keychainService(service: string, home: string): string {
  const resolved = resolveHome(home);
  if (resolved === resolveHome(defaultRealmHome())) return service;
  return `${service}-${createHash("sha256").update(resolved).digest("hex").slice(0, 8)}`;
}

export type KeychainItem = { account: string; comment: string | null; secret: string };

export const cloudAccountKeychainService = (provider: keyof typeof KEYCHAIN_SERVICE, accountId: string) => `${KEYCHAIN_SERVICE[provider]}-${accountId}`;

/** Runs `cmd`, writing `input` to its stdin when given. */
export type RunFile = (cmd: string, args: string[], input?: string) => Promise<{ stdout: string }>;

export const runFile: RunFile = (cmd, args, input) => new Promise((resolve, reject) => {
  const child = execFile(cmd, args, { timeout: 10_000 }, (err, stdout) => (err ? reject(err) : resolve({ stdout })));
  if (input !== undefined) child.stdin?.end(input);
});

/** One attribute from `security find-generic-password` output: `"acct"<blob>="name"`. */
const attribute = (out: string, name: string): string | null => {
  const m = new RegExp(`"${name}"<blob>="((?:[^"\\\\]|\\\\.)*)"`).exec(out);
  return m ? m[1]! : null;
};

/** `security -w` prints a secret holding a newline or non-ASCII byte as bare hex. A JSON key file
 *  pasted with `"$(cat key.json)"` is such a secret. Hex that decodes to plain printable ASCII was
 *  never encoded (`security` would have printed it as is), so it is the secret itself. */
export function decodeSecret(raw: string): string {
  const s = raw.replace(/\n$/, "");
  if (s.length % 2 === 0 && /^[0-9a-f]+$/.test(s)) {
    const text = Buffer.from(s, "hex").toString("utf8");
    if (!text.includes("�") && /[^\x20-\x7e]/.test(text)) return text;
  }
  return s;
}

export async function readKeychainItem(service: string, run: RunFile = runFile): Promise<KeychainItem | null> {
  if (process.platform !== "darwin" && run === runFile) return null;
  try {
    const attrs = await run("/usr/bin/security", ["find-generic-password", "-s", service]);
    const secret = await run("/usr/bin/security", ["find-generic-password", "-s", service, "-w"]);
    const account = attribute(attrs.stdout, "acct");
    const value = decodeSecret(secret.stdout);
    if (account === null || value === "") return null;
    return { account, comment: attribute(attrs.stdout, "icmt") || null, secret: value };
  } catch {
    // Exit 44: no such item. Any other failure reads the same to the page: not connected.
    return null;
  }
}

/** Whether the item is there, from its attributes alone: the secret is not read, so nothing prompts. */
export async function hasKeychainItem(service: string, run: RunFile = runFile): Promise<boolean> {
  if (process.platform !== "darwin" && run === runFile) return false;
  try {
    await run("/usr/bin/security", ["find-generic-password", "-s", service]);
    return true;
  } catch {
    return false;
  }
}

/**
 * Adds the item, or replaces the one already under `service`. The command goes to `security -i` on
 * stdin with the secret as hex, so the secret is never on a command line another process can read.
 * `security -i` runs one command per line, so a name holding a newline is refused.
 */
export async function addKeychainItem(service: string, account: string, secret: string, run: RunFile = runFile): Promise<void> {
  if (process.platform !== "darwin" && run === runFile) throw new Error("Realm keeps cloud keys in the macOS Keychain");
  if ([service, account].some((s) => /[\x00-\x1f\x7f]/.test(s))) throw new Error("A Keychain item's name cannot hold control characters");
  const quote = (s: string) => `"${s.replace(/["\\]/g, "\\$&")}"`;
  const hex = Buffer.from(secret, "utf8").toString("hex");
  await run("/usr/bin/security", ["-i"], `add-generic-password -U -s ${quote(service)} -a ${quote(account)} -X ${hex}\n`);
}

/**
 * Deletes every item under `service`. `security delete-generic-password` takes the first match, so it
 * runs until none is left (exit 44); a second item added under the same name would otherwise be read
 * the moment the first is gone. Any other failure is thrown, so Disconnect never claims a delete that
 * did not happen.
 */
export async function deleteKeychainItem(service: string, run: RunFile = runFile): Promise<void> {
  if (process.platform !== "darwin" && run === runFile) return;
  for (let i = 0; i < 10; i++) {
    try {
      await run("/usr/bin/security", ["delete-generic-password", "-s", service]);
    } catch (e) {
      if ((e as { code?: unknown }).code === 44) return;
      throw e;
    }
  }
  throw new Error(`More items named ${service} are in the Keychain than Realm will delete at once. Delete the rest in Keychain Access.`);
}
