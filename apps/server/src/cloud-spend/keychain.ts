import { execFile } from "node:child_process";

/**
 * Cloud keys Realm reads from the login Keychain, one generic password per provider, which the user
 * adds with `security add-generic-password`. Realm reads them with the same `security` tool, so the
 * item's access list already trusts the reader and no prompt appears. Nothing here adds or changes
 * one; Disconnect deletes one, and only one under these service names.
 */
export const KEYCHAIN_SERVICE = { gcp: "realm-cloud-gcp", aws: "realm-cloud-aws", blaxel: "realm-cloud-blaxel" } as const;

export type KeychainItem = { account: string; comment: string | null; secret: string };

export type RunFile = (cmd: string, args: string[]) => Promise<{ stdout: string }>;

export const runFile: RunFile = (cmd, args) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout: 10_000 }, (err, stdout) => (err ? reject(err) : resolve({ stdout })));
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
