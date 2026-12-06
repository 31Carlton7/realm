import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AwsCredentials } from "./aws-sigv4";
import type { KeychainItem } from "./keychain";

/** The profile Realm looks for first, so a read-only key can sit beside an admin `default`. */
const AWS_REALM_PROFILE = "realm";

type AwsSource = { credentials: AwsCredentials; profile: string | null; region: string | null; fromKeychain?: true };

/** `[section]` → key → value. Enough INI for ~/.aws/credentials, ~/.aws/config and gcloud's
 *  configurations. */
export function parseIni(text: string): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>();
  let section: Record<string, string> | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#") || line.startsWith(";")) continue;
    const head = /^\[(.+)\]$/.exec(line);
    if (head) { section = {}; out.set(head[1]!.trim(), section); continue; }
    const eq = line.indexOf("=");
    if (section && eq > 0) section[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
  }
  return out;
}

const read = (path: string): string | null => { try { return readFileSync(path, "utf8"); } catch { return null; } };

/**
 * Static keys, read and never written: the environment, then the `realm-cloud-aws` Keychain item
 * (account = access key id, password = secret), then the `realm` profile and then `AWS_PROFILE` or
 * `default` in ~/.aws/credentials. SSO and process profiles are not followed: resolving those can
 * write a token cache, and Realm writes nothing under ~/.aws.
 */
export function readAwsCredentials(env: NodeJS.ProcessEnv, item: KeychainItem | null, home = homedir()): AwsSource | null {
  const envRegion = env.AWS_REGION ?? env.AWS_DEFAULT_REGION ?? null;
  if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
    return {
      credentials: { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY, ...(env.AWS_SESSION_TOKEN ? { sessionToken: env.AWS_SESSION_TOKEN } : {}) },
      profile: null,
      region: envRegion,
    };
  }
  if (item) return { credentials: { accessKeyId: item.account, secretAccessKey: item.secret }, profile: null, region: envRegion ?? item.comment, fromKeychain: true };
  const creds = parseIni(read(env.AWS_SHARED_CREDENTIALS_FILE ?? join(home, ".aws", "credentials")) ?? "");
  const config = parseIni(read(env.AWS_CONFIG_FILE ?? join(home, ".aws", "config")) ?? "");
  for (const profile of [AWS_REALM_PROFILE, env.AWS_PROFILE ?? "default"]) {
    const c = creds.get(profile);
    if (!c?.aws_access_key_id || !c.aws_secret_access_key) continue;
    const conf = config.get(profile === "default" ? "default" : `profile ${profile}`);
    return {
      credentials: { accessKeyId: c.aws_access_key_id, secretAccessKey: c.aws_secret_access_key, ...(c.aws_session_token ? { sessionToken: c.aws_session_token } : {}) },
      profile,
      region: envRegion ?? conf?.region ?? null,
    };
  }
  return null;
}
