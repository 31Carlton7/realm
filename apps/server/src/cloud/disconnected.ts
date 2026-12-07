import { CloudDisconnectedAccountSchema, type CloudDisconnectedAccount } from "@realm/contracts";
import type { SettingsStore } from "../store/settings";

export const DISCONNECTED_ACCOUNTS_KEY = "cloud.disconnectedAccounts";

type Provider = CloudDisconnectedAccount["provider"];

/**
 * The CLI sign-ins the user told Realm to stop using, one record per provider and account, kept in
 * settings so a restart remembers them. Only Realm's own record changes: gcloud, aws and bl stay
 * signed in, and their config is never written.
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

  has(provider: string, account: string | null): boolean {
    return account !== null && this.list().some((r) => r.provider === provider && r.account === account);
  }

  add(provider: Provider, account: string): void {
    if (this.has(provider, account)) return;
    this.settings.set(DISCONNECTED_ACCOUNTS_KEY, [...this.list(), { provider, account, disconnectedAt: this.clock() }]);
  }

  remove(provider: Provider, account: string): void {
    this.settings.set(DISCONNECTED_ACCOUNTS_KEY, this.list().filter((r) => !(r.provider === provider && r.account === account)));
  }
}
