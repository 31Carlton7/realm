import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import {
  CLI_CLOUD_ACCOUNT, CloudStoredAccountSchema, newId,
  type CloudAccountAdd, type CloudStatus, type CloudStoredAccount,
} from "@realm/contracts";
import { z } from "zod";
import { CtlError } from "../ctl/errors";
import { addKeychainItem, cloudAccountKeychainService, deleteKeychainItem, hasKeychainItem, keychainService, readKeychainItem, runFile, type RunFile } from "../cloud-spend/keychain";
import { awsAccount, awsIn, AwsProvider, type Aws } from "./aws";
import { blaxelAuth, blaxelWorkspace, blIn, BlaxelProvider, type Bl } from "./blaxel";
import { cliEnv, type CliEnv, type CliEnvOf } from "./cli-env";
import { gcloudIn, gcpActiveAccount, GcpProvider, type Gcloud } from "./gcp";
import type { CloudProvider } from "./provider";

const CLOUD_ACCOUNTS_KEY = "cloud.accounts";
const CLOUD_DEFAULT_ACCOUNTS_KEY = "cloud.defaultAccounts";

type Provider = CloudStoredAccount["provider"];
type Settings = { get(key: string): unknown; set(key: string, value: unknown): void };

/** A browser sign-in the user never finishes is given up on after this long. */
const LOGIN_TIMEOUT_MS = 6 * 60_000;

/** What an AWS access key id or a Blaxel workspace may be spelled with. */
const KEY_ID = /^[\w.@-]+$/;

const ServiceAccountKeySchema = z.object({ type: z.literal("service_account"), client_email: z.string().email(), project_id: z.string().optional() });
type ServiceAccountKey = z.infer<typeof ServiceAccountKeySchema>;

function serviceAccountKey(secret: string): ServiceAccountKey {
  let json: unknown;
  try { json = JSON.parse(secret); } catch { json = null; }
  const key = ServiceAccountKeySchema.safeParse(json);
  if (!key.success) throw new CtlError("CLOUD_ACCOUNT_KEY", "That is not a service account's JSON key");
  return key.data;
}

/** Runs a CLI's browser sign-in to the end. It opens the browser itself and returns once the user
 *  finishes there. */
export type Login = (cmd: string, args: string[], env: NodeJS.ProcessEnv) => Promise<void>;

/** What the CLI printed carries the sign-in URL, so it goes to the server log and not into the error. */
export const browserLogin = (timeoutMs = LOGIN_TIMEOUT_MS): Login => (cmd, args, env) => new Promise((resolve, reject) => {
  execFile(cmd, args, { timeout: timeoutMs, env }, (err, _stdout, stderr) => {
    if (!err) return resolve();
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return reject(new CtlError("CLOUD_SIGNED_OUT", `${cmd} is not installed`));
    console.error(`[cloud] ${cmd} ${args.join(" ")} failed: ${stderr.trim() || err.message}`);
    reject(new CtlError("CLOUD_SIGNED_OUT", err.killed ? "The sign-in timed out before it finished. Try again." : "The sign-in did not finish. Try again."));
  });
});

type Deps = {
  home: string;
  settings: Settings;
  keychain?: RunFile;
  login?: Login;
  gcloudIn?: (env: CliEnvOf) => Gcloud;
  awsIn?: (env: CliEnvOf) => Aws;
  blIn?: (env: CliEnvOf) => Bl;
  http?: typeof fetch;
  clock?: () => number;
};

/**
 * The cloud accounts Realm stores itself, beside each provider CLI's own sign-in. Each has a record in
 * settings, a Keychain item for its key, and a folder under `<home>/cloud-accounts/<id>` for its CLI
 * config: CLOUDSDK_CONFIG for gcloud, the credentials and config files for aws, and HOME for bl, which
 * has no variable of its own. All of it reaches the CLI through the environment of each call, so the
 * user's own ~/.config/gcloud, ~/.aws and ~/.blaxel are never read or written for it, and no CLI is
 * ever signed out.
 */
export class CloudAccounts {
  private keychain: RunFile;
  private login: Login;
  private clock: () => number;
  private providers = new Map<string, CloudProvider>();

  constructor(private d: Deps) {
    this.keychain = d.keychain ?? runFile;
    this.login = d.login ?? browserLogin();
    this.clock = d.clock ?? Date.now;
  }

  /** A record that does not parse is left out rather than failing every cloud call. */
  list(): CloudStoredAccount[] {
    const stored = this.d.settings.get(CLOUD_ACCOUNTS_KEY);
    if (!Array.isArray(stored)) return [];
    return stored.flatMap((r) => {
      const parsed = CloudStoredAccountSchema.safeParse(r);
      return parsed.success ? [parsed.data] : [];
    });
  }

  get(id: string): CloudStoredAccount | null {
    return this.list().find((a) => a.id === id) ?? null;
  }

  /** Each provider's default: a stored account the user picked, or the CLI sign-in. */
  defaults(): CloudStatus["defaultAccounts"] {
    const saved = this.d.settings.get(CLOUD_DEFAULT_ACCOUNTS_KEY) as Partial<Record<Provider, unknown>> | null;
    const pick = (provider: Provider) => {
      const id = saved?.[provider];
      return typeof id === "string" && this.get(id)?.provider === provider ? id : CLI_CLOUD_ACCOUNT;
    };
    return { gcp: pick("gcp"), aws: pick("aws"), blaxel: pick("blaxel"), azure: pick("azure") };
  }

  setDefault(provider: Provider, id: string): void {
    if (id !== CLI_CLOUD_ACCOUNT && this.get(id)?.provider !== provider) throw new CtlError("CLOUD_ACCOUNT_UNKNOWN", `No ${provider} account ${id} is stored`);
    const saved = this.d.settings.get(CLOUD_DEFAULT_ACCOUNTS_KEY);
    this.d.settings.set(CLOUD_DEFAULT_ACCOUNTS_KEY, { ...(saved && typeof saved === "object" ? saved : {}), [provider]: id });
  }

  /** Throws for an id that would put the folder anywhere but directly under `cloud-accounts`, since
   *  Remove deletes it whole. */
  dir(id: string): string {
    const root = resolve(this.d.home, "cloud-accounts");
    const dir = resolve(root, id);
    if (dirname(dir) !== root) throw new CtlError("CLOUD_ACCOUNT_UNKNOWN", `No account ${id} is stored`);
    return dir;
  }

  /** gcloud and bl keep their credentials in here, so only the user may open it. */
  private privateDir(id: string): string {
    const dir = this.dir(id);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    return dir;
  }

  /** What the account lays over the environment of each CLI call. */
  async env(account: CloudStoredAccount): Promise<CliEnv> {
    const dir = this.privateDir(account.id);
    if (account.provider === "gcp") {
      return {
        CLOUDSDK_CONFIG: join(dir, "gcloud"), CLOUDSDK_CORE_ACCOUNT: undefined, CLOUDSDK_CORE_PROJECT: undefined, CLOUDSDK_AUTH_ACCESS_TOKEN_FILE: undefined, GOOGLE_APPLICATION_CREDENTIALS: undefined,
        CLOUDSDK_AUTH_IMPERSONATE_SERVICE_ACCOUNT: undefined, CLOUDSDK_PROXY_TYPE: undefined, CLOUDSDK_PROXY_ADDRESS: undefined, CLOUDSDK_PROXY_PORT: undefined,
        CLOUDSDK_PROXY_RDNS: undefined, CLOUDSDK_PROXY_USERNAME: undefined, CLOUDSDK_PROXY_PASSWORD: undefined,
      };
    }
    if (account.provider === "aws") {
      const item = await this.secret(account);
      return {
        AWS_ACCESS_KEY_ID: item.account, AWS_SECRET_ACCESS_KEY: item.secret, AWS_SESSION_TOKEN: undefined, AWS_PROFILE: undefined, AWS_DEFAULT_PROFILE: undefined,
        AWS_SHARED_CREDENTIALS_FILE: join(dir, "aws", "credentials"), AWS_CONFIG_FILE: join(dir, "aws", "config"),
      };
    }
    return { HOME: dir, BL_API_KEY: undefined, BL_WORKSPACE: undefined, BL_CLIENT_CREDENTIALS: undefined };
  }

  /** The provider that makes and drives machines as this account, one per account. */
  provider(account: CloudStoredAccount): CloudProvider {
    const made = this.providers.get(account.id);
    if (made) return made;
    const envOf = () => this.env(account);
    const p: CloudProvider = account.provider === "gcp" ? new GcpProvider((this.d.gcloudIn ?? gcloudIn)(envOf), () => account.project)
      : account.provider === "aws" ? new AwsProvider((this.d.awsIn ?? awsIn)(envOf))
      : new BlaxelProvider(account.method === "key"
        ? async () => ({ workspace: account.name, token: (await this.secret(account)).secret })
        : blaxelAuth((this.d.blIn ?? blIn)(envOf), {}), this.d.http);
    this.providers.set(account.id, p);
    return p;
  }

  /**
   * Signs the account in, through the CLI's browser sign-in or with a key, and stores it. Whatever a
   * sign-in that fails left behind, its Keychain item and its folder, is deleted again.
   */
  async add(input: CloudAccountAdd): Promise<CloudStoredAccount> {
    if (input.provider === "azure") throw new CtlError("CLOUD_ACCOUNT_METHOD", "Realm uses the az CLI's own sign-in for Azure. Run az login.");
    if (input.method === "browser" && input.provider === "aws") throw new CtlError("CLOUD_ACCOUNT_METHOD", "Add an AWS account with an access key");
    if (input.method === "key" && (!input.secret || (input.provider !== "gcp" && !input.keyId))) throw new CtlError("CLOUD_ACCOUNT_KEY", "The key is missing");
    // Checked before anything is made: the key id and the email go into a `security -i` command.
    const serviceAccount = input.method === "key" && input.provider === "gcp" ? serviceAccountKey(input.secret!) : null;
    if (input.method === "key" && input.provider !== "gcp" && !KEY_ID.test(input.keyId!)) {
      throw new CtlError("CLOUD_ACCOUNT_KEY", `The ${input.provider === "aws" ? "access key ID" : "workspace"} can only hold letters, numbers, and _ . @ -`);
    }
    const draft: CloudStoredAccount = { id: newId(), provider: input.provider, name: "", method: input.method, project: input.project ?? null, addedAt: this.clock() };
    this.privateDir(draft.id);
    try {
      const account = input.method === "browser" ? await this.signInWithBrowser(draft) : await this.signInWithKey(draft, input.keyId ?? "", input.secret!, serviceAccount);
      if (this.list().some((a) => a.provider === account.provider && a.name === account.name)) {
        throw new CtlError("CLOUD_ACCOUNT_EXISTS", `Realm already stores ${account.name}`);
      }
      this.d.settings.set(CLOUD_ACCOUNTS_KEY, [...this.list(), account]);
      return account;
    } catch (e) {
      await this.forget(draft);
      throw e;
    }
  }

  /** Deletes the account's Keychain item and folder, and its record. The caller has checked that no
   *  machine is on it. */
  async remove(id: string): Promise<CloudStoredAccount> {
    const account = this.get(id);
    if (!account) throw new CtlError("CLOUD_ACCOUNT_UNKNOWN", `No account ${id} is stored`);
    await this.forget(account);
    this.d.settings.set(CLOUD_ACCOUNTS_KEY, this.list().filter((a) => a.id !== id));
    return account;
  }

  /** The account's Keychain item name in this home. A copied realm.db keeps its account ids, so the
   *  id alone would name the real home's item. */
  private service(account: CloudStoredAccount): string {
    return keychainService(cloudAccountKeychainService(account.provider, account.id), this.d.home);
  }

  private async forget(account: CloudStoredAccount): Promise<void> {
    this.providers.delete(account.id);
    await deleteKeychainItem(this.service(account), this.keychain);
    rmSync(this.dir(account.id), { recursive: true, force: true });
  }

  private async secret(account: CloudStoredAccount) {
    const service = this.service(account);
    const item = await readKeychainItem(service, this.keychain);
    if (!item) throw new CtlError("CLOUD_SIGNED_OUT", `The Keychain item ${service} for ${account.name} is gone. Remove the account and add it again.`);
    return item;
  }

  private async storeSecret(account: CloudStoredAccount, keyId: string, secret: string): Promise<void> {
    const service = this.service(account);
    await addKeychainItem(service, keyId, secret, this.keychain);
    // `security -i` answers 0 whether or not its command worked, so the item is looked for.
    if (!await hasKeychainItem(service, this.keychain)) throw new CtlError("CLOUD_ACCOUNT_KEY", "The Keychain did not take the key");
  }

  private async signInWithBrowser(draft: CloudStoredAccount): Promise<CloudStoredAccount> {
    const env = cliEnv(await this.env(draft));
    if (draft.provider === "gcp") {
      await this.login("gcloud", ["auth", "login", "--brief"], env);
      const name = await gcpActiveAccount((this.d.gcloudIn ?? gcloudIn)(() => this.env(draft)));
      if (!name) throw new CtlError("CLOUD_SIGNED_OUT", "gcloud finished without signing in");
      return { ...draft, name };
    }
    await this.login("bl", ["login"], env);
    const name = blaxelWorkspace({}, this.dir(draft.id));
    if (!name) throw new CtlError("CLOUD_SIGNED_OUT", "bl finished without signing in to a workspace");
    return { ...draft, name };
  }

  private async signInWithKey(draft: CloudStoredAccount, keyId: string, secret: string, serviceAccount: ServiceAccountKey | null): Promise<CloudStoredAccount> {
    if (serviceAccount) {
      const account = { ...draft, name: serviceAccount.client_email, project: draft.project ?? serviceAccount.project_id ?? null };
      await this.storeSecret(account, serviceAccount.client_email, secret);
      // gcloud reads a key only from a file, which is deleted afterwards. It copies the key into the
      // credentials database in the account's folder, where it stays until the account is removed.
      const file = join(this.dir(draft.id), "key.json");
      writeFileSync(file, secret, { mode: 0o600 });
      try {
        await (this.d.gcloudIn ?? gcloudIn)(() => this.env(account))(["auth", "activate-service-account", `--key-file=${file}`]);
      } finally {
        rmSync(file, { force: true });
      }
      return account;
    }
    if (draft.provider === "aws") {
      await this.storeSecret(draft, keyId, secret);
      const name = await awsAccount((this.d.awsIn ?? awsIn)(() => this.env(draft)));
      if (!name) throw new CtlError("CLOUD_SIGNED_OUT", "AWS did not accept that access key");
      return { ...draft, name };
    }
    const account = { ...draft, name: keyId };
    await this.storeSecret(account, keyId, secret);
    return account;
  }
}
