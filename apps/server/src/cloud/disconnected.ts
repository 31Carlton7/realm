import { CloudDisconnectedAccountSchema, type CloudDisconnectedAccount } from "@realm/contracts";
import type { SettingsStore } from "../store/settings";

export const DISCONNECTED_ACCOUNTS_KEY = "cloud.disconnectedAccounts";

type Provider = CloudDisconnectedAccount["provider"];

/**
 * The accounts the user told Realm to stop using, one record per provider and account, kept in
 * settings so a restart remembers them. A CLI sign-in is known by who it signs in as; an account Realm
 * stores by its id, as it may sign in as the same name. Only Realm's own record changes: gcloud, aws
 * and bl stay signed in, and their config is never written.
 */
export class DisconnectedAccounts {
  constructor(private settings: SettingsStore, private clock: () => number = Date.now) {}

  /** A record that does not parse is dropped from the read rather than failing every cloud call. */
  list(): CloudDisconnectedAccount[] {
    const stored = this.settings.get(DISCONNECTED_ACCOUNTS_KEY);
    if (!Array.isArray(stored)) return [];
    return stored.flatMap((r) => {
      const parsed = CloudDisconnectedAccountSchema.safeParse(r);
      return parsed.success ? [parsed.data] : [];
    });
  }

  has(provider: string, account: string | null, accountId: string | null = null): boolean {
    return this.list().some((r) => matches(r, provider, account, accountId));
  }

  add(provider: Provider, account: string, accountId: string | null = null): void {
    if (this.has(provider, account, accountId)) return;
    const record: CloudDisconnectedAccount = { provider, account, disconnectedAt: this.clock(), ...(accountId === null ? {} : { accountId }) };
    this.settings.set(DISCONNECTED_ACCOUNTS_KEY, [...this.list(), record]);
  }

  remove(provider: Provider, account: string | null, accountId: string | null = null): void {
    this.settings.set(DISCONNECTED_ACCOUNTS_KEY, this.list().filter((r) => !matches(r, provider, account, accountId)));
  }
}

function matches(r: CloudDisconnectedAccount, provider: string, account: string | null, accountId: string | null): boolean {
  if (r.provider !== provider) return false;
  return accountId === null ? r.accountId === undefined && account !== null && r.account === account : r.accountId === accountId;
}
