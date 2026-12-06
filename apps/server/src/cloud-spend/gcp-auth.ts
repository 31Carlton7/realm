import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Fetch } from "./aws";
import { parseIni } from "./aws-credentials";
import type { KeychainItem } from "./keychain";

export type GcpKey =
  | { type: "service_account"; client_email: string; private_key: string; project_id?: string; token_uri?: string }
  | { type: "authorized_user"; client_id: string; client_secret: string; refresh_token: string; quota_project_id?: string };

/** Cloud Billing and Compute refuse a token holding only `cloud-platform.read-only`. */
const GCP_READ_SCOPES = [
  "https://www.googleapis.com/auth/cloud-platform.read-only",
  "https://www.googleapis.com/auth/cloud-billing.readonly",
  "https://www.googleapis.com/auth/compute.readonly",
];
const TOKEN_URI = "https://oauth2.googleapis.com/token";

const gcloudDir = (env: NodeJS.ProcessEnv, home: string): string => env.CLOUDSDK_CONFIG ?? join(home, ".config", "gcloud");

const parseKey = (text: string): GcpKey | null => {
  let parsed: Partial<GcpKey> & { type?: string };
  try { parsed = JSON.parse(text); } catch { return null; }
  if (parsed.type === "service_account" && "client_email" in parsed && parsed.client_email && parsed.private_key) return parsed as GcpKey;
  if (parsed.type === "authorized_user" && "refresh_token" in parsed && parsed.refresh_token && parsed.client_id) return parsed as GcpKey;
  return null;
};

const readText = (path: string): string | null => { try { return readFileSync(path, "utf8"); } catch { return null; } };

/** `account` is who a key from outside Realm signs in as: the gcloud account, or a service account's
 *  email, which Realm stops reading with once that account is disconnected. */
type GcpSource = { key: GcpKey; project: string | null; fromKeychain?: true; account?: string | null };

function gcloudConfig(dir: string): { account: string | null; project: string | null } {
  const name = readText(join(dir, "active_config"))?.trim() || "default";
  const core = parseIni(readText(join(dir, "configurations", `config_${name}`)) ?? "").get("core");
  return { account: core?.account || null, project: core?.project || null };
}

/**
 * Google credentials, read and never written: the key file `GOOGLE_APPLICATION_CREDENTIALS` names,
 * then a service account key held in the `realm-cloud-gcp` Keychain item (account = project id), then
 * the file `gcloud auth application-default login` leaves, then the account `gcloud auth login`
 * signed in, from the copy gcloud keeps under legacy_credentials. A token minted from any of them
 * lives in memory; gcloud's own token cache is never touched.
 */
export function readGcpKey(env: NodeJS.ProcessEnv, item: KeychainItem | null, home = homedir()): GcpSource | null {
  const fromEnv = env.GOOGLE_APPLICATION_CREDENTIALS ? parseKey(readText(env.GOOGLE_APPLICATION_CREDENTIALS) ?? "") : null;
  if (fromEnv) return { key: fromEnv, project: keyProject(fromEnv), account: fromEnv.type === "service_account" ? fromEnv.client_email : null };
  const fromKeychain = item ? parseKey(item.secret) : null;
  if (fromKeychain) return { key: fromKeychain, project: item!.account || keyProject(fromKeychain), fromKeychain: true };
  const dir = gcloudDir(env, home);
  const config = gcloudConfig(dir);
  const adc = parseKey(readText(join(dir, "application_default_credentials.json")) ?? "");
  if (adc) return { key: adc, project: keyProject(adc) ?? config.project, account: adc.type === "service_account" ? adc.client_email : config.account };
  const signedIn = config.account ? parseKey(readText(join(dir, "legacy_credentials", config.account, "adc.json")) ?? "") : null;
  return signedIn ? { key: signedIn, project: config.project, account: config.account } : null;
}

const keyProject = (key: GcpKey): string | null =>
  (key.type === "service_account" ? key.project_id : key.quota_project_id) ?? null;

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

/** A signed JWT-bearer assertion for a service account key (RFC 7523). */
function serviceAccountAssertion(key: Extract<GcpKey, { type: "service_account" }>, nowMs: number): string {
  const iat = Math.floor(nowMs / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: key.client_email, scope: GCP_READ_SCOPES.join(" "), aud: key.token_uri ?? TOKEN_URI, iat, exp: iat + 3600 }));
  const sig = createSign("RSA-SHA256").update(`${head}.${claims}`).sign(key.private_key);
  return `${head}.${claims}.${b64url(sig)}`;
}

export class GcpTokenSource {
  private token: { value: string; expires: number } | null = null;
  constructor(private key: GcpKey, private fetch: Fetch, private now: () => number) {}

  async get(): Promise<string> {
    if (this.token && this.token.expires - 60_000 > this.now()) return this.token.value;
    const form: Record<string, string> = this.key.type === "service_account"
      ? { grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: serviceAccountAssertion(this.key, this.now()) }
      : { grant_type: "refresh_token", refresh_token: this.key.refresh_token, client_id: this.key.client_id, client_secret: this.key.client_secret };
    const uri = this.key.type === "service_account" ? this.key.token_uri ?? TOKEN_URI : TOKEN_URI;
    const res = await this.fetch(uri, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(form).toString() });
    const body = await res.json() as { access_token?: string; expires_in?: number; error?: string; error_description?: string };
    if (!res.ok || !body.access_token) throw new Error(`Google refused the credential: ${body.error_description ?? body.error ?? `HTTP ${res.status}`}`);
    this.token = { value: body.access_token, expires: this.now() + (body.expires_in ?? 3600) * 1000 };
    return this.token.value;
  }
}
