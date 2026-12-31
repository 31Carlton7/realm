import { CLI_CLOUD_ACCOUNT, CLOUD_PROVIDER_LABEL, DEFAULT_CLOUD_HOST_SPECS, realmRuns, type CloudAccountAdd, type CloudHost, type CloudHostSpec, type CloudPreview, type CloudPreviewInput, type CloudStatus, type ComputerDriver, type MadeByRealm, type SetupState } from "@realm/contracts";
import { ATTACH_DRIVERS, awsHostsOn, azureHostsOn, offeredInAdd } from "../computers/drivers";
import { CtlError } from "../ctl/errors";
import type { SettingsStore } from "../store/settings";
import { awsAccount, type Aws, type AwsProvider } from "./aws";
import { azureAccount, azureSubscriptions, type Az } from "./azure";
import type { BlaxelProvider } from "./blaxel";
import { gcpActiveAccount, gcpBillingAccounts, gcpProjects, GcpProvider, type Gcloud } from "./gcp";
import type { CloudAccounts } from "./accounts";
import type { DisconnectedAccounts } from "./disconnected";
import type { CloudHostService } from "./hosts";

export const GCP_BILLING_ACCOUNT_KEY = "cloud.gcp.billingAccount";
export const GCP_PROJECT_KEY = "cloud.gcp.project";
export const AZURE_SUBSCRIPTION_KEY = "cloud.azure.subscription";

type Provider = "gcp" | "aws" | "blaxel" | "azure";

/** The providers each still behind its own switch, and that switch. */
const GATED: Partial<Record<string, () => boolean>> = { aws: awsHostsOn, azure: azureHostsOn };
const gatedOff = (provider: string) => !(GATED[provider]?.() ?? true);

/** Refuses a call on a machine or a sign-in the user disconnected, saying where to undo it. */
export function disconnectedError(provider: string, account: string): CtlError {
  return new CtlError("CLOUD_ACCOUNT_DISCONNECTED", `Realm is disconnected from ${account} on ${providerLabel(provider)}. Reconnect it in Settings ▸ Devices.`);
}

function providerLabel(provider: string): string {
  const labels: Record<string, string> = CLOUD_PROVIDER_LABEL;
  return labels[provider] ?? provider;
}

/**
 * What Settings ▸ Devices shows about cloud machines, and the choices made there. The billing account
 * and project are the user's picks from what gcloud lists; Realm keeps only those two names.
 */
/** Undefined for a sign-in that has no project to look in yet; any other refusal is thrown on. */
function noProject(e: unknown): undefined {
  if (e instanceof CtlError && e.code === "CLOUD_NO_PROJECT") return undefined;
  throw e;
}

export class CloudService {
  /** Machines being added on each stored account right now. */
  private adding = new Map<string, number>();

  constructor(private d: {
    gcloud: Gcloud; aws: Aws; az: Az; settings: SettingsStore; hosts: CloudHostService;
    gcp: GcpProvider; ec2: AwsProvider; blaxel: BlaxelProvider; blaxelWorkspace: () => string | null;
    /** Whether Realm holds its own Keychain key for the provider (`CloudSpendService.hasRealmKey`). */
    realmKey?: (provider: Provider) => Promise<boolean>;
    /** That key's Keychain item name in this Realm home (`CloudSpendService.service`). */
    keyName?: (provider: Provider) => string;
    /** Deletes that key, where there is one (`CloudSpendService.disconnect`). */
    deleteRealmKey?: (provider: Provider) => Promise<void>;
    disconnected: DisconnectedAccounts;
    /** The accounts Realm stores beside each CLI sign-in. */
    accounts?: CloudAccounts;
    /** Where setting Realm up on a host is. */
    setup?: (hostId: string) => SetupState;
    /** Whether Realm on a host answers a call. */
    realmAnswers?: (hostId: string) => Promise<boolean>;
    /** Whether REALM_FAKE_CLOUD stands in for the provider, which then makes nothing and bills nothing. */
    standIn?: (provider: string) => boolean;
  }) {}

  async status(): Promise<CloudStatus> {
    const realmKey = this.d.realmKey ?? (async () => false);
    const key = async (provider: Provider) => {
      const has = await realmKey(provider);
      return { realmKey: has, keyName: has ? this.d.keyName?.(provider) ?? null : null };
    };
    const [gcp, aws, azure, gcpKey, blaxelKey] = await Promise.all([this.gcpStatus(), this.awsStatus(), this.azureStatus(), key("gcp"), key("blaxel")]);
    return {
      gcp: { ...gcp, ...gcpKey },
      aws: aws && { ...aws, ...await key("aws") },
      azure: azure && { ...azure, ...await key("azure") },
      blaxel: { ...this.blaxelStatus(), ...blaxelKey },
      // A row of a driver this build does not have is left out.
      hosts: this.d.hosts.list().flatMap((h) => {
        const driver = this.d.hosts.providers.driver(h.provider);
        return driver && !this.hidden(h) ? [{ ...h, driver: { name: driver.name, logo: driver.logo }, ...(this.d.setup ? { setup: this.d.setup(h.id) } : {}) }] : [];
      }),
      disconnectedAccounts: this.d.disconnected.list(),
      accounts: (this.d.accounts?.list() ?? [])
        .filter((a) => !gatedOff(a.provider))
        .map((a) => ({ ...a, disconnected: this.d.disconnected.has(a.provider, a.name, a.id) })),
      defaultAccounts: this.d.accounts?.defaults() ?? { gcp: CLI_CLOUD_ACCOUNT, aws: CLI_CLOUD_ACCOUNT, blaxel: CLI_CLOUD_ACCOUNT, azure: CLI_CLOUD_ACCOUNT },
    };
  }

  /** `computers.drivers`: the computers a person can attach, then each driver a new computer can be
   *  made with and the accounts connected for it, the CLI sign-in first: the kinds Add offers. */
  drivers(): ComputerDriver[] {
    const stored = this.d.accounts?.list() ?? [];
    const made = this.d.hosts.providers.offered().filter((d) => offeredInAdd(d.id));
    return [...ATTACH_DRIVERS.filter((d) => offeredInAdd(d.id)).map((meta) => ({ ...meta, accounts: [] })), ...made.map(({ forAccount, offered: _, ...meta }) => ({
      ...meta,
      accounts: [
        ...(forAccount(null) ? [{ id: null, label: "CLI sign-in" }] : []),
        ...stored.filter((a) => a.provider === meta.id && !this.d.disconnected.has(a.provider, a.name, a.id)).map((a) => ({ id: a.id, label: a.name })),
      ],
    }))];
  }

  /**
   * `computers.made`: what each connected account holds with Realm's `made-by=realm` label that no
   * row here holds, a disk or volume whose machine has a row counting as held. Only providers that can
   * list it are asked, and a disconnected account is not asked at all. Read-only: nothing is deleted.
   */
  async made(): Promise<{ made: MadeByRealm[]; problems: string[] }> {
    const rows = this.d.hosts.list();
    const held = new Set(rows.flatMap((h) => (h.providerRef === null ? [] : [`${h.provider}:${h.providerRef}`])));
    const asks: { provider: string; accountId: string | null; label: string | null }[] = [];
    for (const driver of this.d.hosts.providers.offered()) {
      if (driver.forAccount(null)) asks.push({ provider: driver.id, accountId: null, label: null });
      for (const a of this.d.accounts?.list() ?? []) {
        if (a.provider === driver.id && !this.d.disconnected.has(a.provider, a.name, a.id)) asks.push({ provider: a.provider, accountId: a.id, label: a.name });
      }
    }
    const made: MadeByRealm[] = [];
    const problems: string[] = [];
    await Promise.all(asks.map(async (ask) => {
      const p = this.d.hosts.providers.get(ask.provider, ask.accountId);
      if (!p.listMade) return;
      try {
        const account = ask.label ?? (await p.connect().catch(noProject))?.label;
        // A Google Cloud sign-in with no project chosen has had nothing made on it.
        if (account === undefined) return;
        if (ask.accountId === null && this.d.disconnected.has(ask.provider, account)) return;
        for (const thing of await p.listMade()) {
          if (held.has(`${ask.provider}:${thing.of ?? thing.ref}`)) continue;
          const { of: _, ...rest } = thing;
          made.push({ ...rest, provider: ask.provider, accountId: ask.accountId, account });
        }
      } catch (e) {
        problems.push(`Could not ask ${ask.label ?? this.d.hosts.providers.driver(ask.provider)?.name ?? ask.provider}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }));
    made.sort((a, b) => a.provider.localeCompare(b.provider) || a.account.localeCompare(b.account) || a.name.localeCompare(b.name));
    return { made, problems };
  }

  /** At server start, `CloudHostService.recover`, leaving a row on a disconnected account as it is. */
  recover(found: (id: string) => void): Promise<void> {
    return this.d.hosts.recover(found, (h) => this.hidden(h));
  }

  /** A host made on a disconnected account: left out of every list and never dialled, but kept,
   *  since Realm deletes a machine only when the user removes it. */
  hidden(host: Pick<CloudHost, "id" | "provider" | "accountId">): boolean {
    return this.d.disconnected.has(host.provider, this.d.hosts.account(host.id), host.accountId);
  }

  /** Whether a session can be started on the host: one Realm made, on an account not disconnected, or
   *  one the person has. */
  runsOn(id: string): boolean {
    const host = this.d.hosts.reach(id);
    return host !== null && !this.hidden(host);
  }

  /**
   * Stops using the account the provider's CLI is signed in to, and deletes Realm's own Keychain key
   * for the provider if there is one. The sign-in itself stays: Realm runs no logout and writes no
   * CLI config. Hosts made before hosts recorded their account are counted as made on this one.
   */
  async disconnect(provider: Provider, accountId: string | null = null): Promise<CloudStatus> {
    if (gatedOff(provider)) throw new CtlError("CLOUD_PROVIDER_UNAVAILABLE", `Realm cannot disconnect ${provider} yet`);
    if (accountId !== null && accountId !== CLI_CLOUD_ACCOUNT) {
      const stored = this.stored(provider, accountId);
      this.d.disconnected.add(provider, stored.name, stored.id);
      return this.status();
    }
    await this.d.deleteRealmKey?.(provider);
    const account = await this.signedIn(provider);
    if (account !== null) {
      this.d.hosts.claimUnowned(provider, account);
      this.d.disconnected.add(provider, account);
    }
    return this.status();
  }

  async reconnect(provider: Provider, account: string, accountId: string | null = null): Promise<CloudStatus> {
    this.d.disconnected.remove(provider, account, accountId === CLI_CLOUD_ACCOUNT ? null : accountId);
    return this.status();
  }

  async addAccount(input: CloudAccountAdd): Promise<CloudStatus> {
    if (gatedOff(input.provider)) throw new CtlError("CLOUD_PROVIDER_UNAVAILABLE", `Realm cannot add ${input.provider} accounts yet`);
    await this.accounts().add(input);
    return this.status();
  }

  /** Deletes a stored account's Keychain item and folder. Refused while Realm still has a machine on
   *  it, hidden ones included, since nothing else could remove that machine afterwards. */
  async removeAccount(id: string): Promise<CloudStatus> {
    const account = this.accounts().get(id);
    if (!account) throw new CtlError("CLOUD_ACCOUNT_UNKNOWN", `No account ${id} is stored`);
    // An add has no row until it has connected, so the count below would miss it.
    if (this.adding.has(id)) throw new CtlError("CLOUD_ACCOUNT_IN_USE", `Wait for the machine being added on ${account.name} to finish.`);
    const machines = this.d.hosts.countOn(id);
    if (machines > 0) throw new CtlError("CLOUD_ACCOUNT_IN_USE", `Remove the ${machines === 1 ? "machine" : `${machines} machines`} on ${account.name} first.`);
    await this.accounts().remove(id);
    this.d.disconnected.remove(account.provider, null, id);
    return this.status();
  }

  async setDefaultAccount(provider: Provider, id: string): Promise<CloudStatus> {
    this.accounts().setDefault(provider, id);
    return this.status();
  }

  /** The subscription Azure machines go on: one the az sign-in lists as enabled, and no other. */
  async chooseAzure(subscription: string): Promise<CloudStatus> {
    if (!azureHostsOn()) throw new CtlError("CLOUD_PROVIDER_UNAVAILABLE", "Realm cannot run hosts on azure yet");
    if (!(await azureSubscriptions(this.d.az)).some((s) => s.id === subscription)) {
      throw new CtlError("CLOUD_ACCOUNT_UNKNOWN", `The az sign-in has no enabled Azure subscription ${subscription}`);
    }
    this.d.settings.set(AZURE_SUBSCRIPTION_KEY, subscription);
    return this.status();
  }

  async chooseGcp(billingAccount: string, project: string | null): Promise<CloudStatus> {
    this.d.settings.set(GCP_BILLING_ACCOUNT_KEY, billingAccount);
    this.d.settings.set(GCP_PROJECT_KEY, project);
    return this.status();
  }

  /** Makes a machine on `accountId`, or on the provider's default account when none is given. */
  async add(provider: string, spaceId: string | null, spec?: CloudHostSpec, accountId?: string): Promise<CloudStatus> {
    // The same gates as the Add list, so an RPC caller cannot make a machine of a kind Add does not
    // offer. A live check still makes one where a stand-in takes the CLI sign-in's place: it bills nothing.
    const unavailable = new CtlError("CLOUD_PROVIDER_UNAVAILABLE", `Realm cannot run hosts on ${provider} yet`);
    if (!this.d.hosts.providers.offers(provider)) throw unavailable;
    const defaults: Record<string, string> | undefined = this.d.accounts?.defaults();
    const on = accountId ?? defaults?.[provider] ?? CLI_CLOUD_ACCOUNT;
    if (!offeredInAdd(provider) && !(on === CLI_CLOUD_ACCOUNT && this.d.standIn?.(provider))) throw unavailable;
    if (on !== CLI_CLOUD_ACCOUNT) {
      const stored = this.stored(provider, on);
      if (this.d.disconnected.has(provider, stored.name, stored.id)) throw disconnectedError(provider, stored.name);
      this.adding.set(stored.id, (this.adding.get(stored.id) ?? 0) + 1);
      try {
        await this.d.hosts.add(provider, spaceId, spec, stored.name, stored.id);
      } finally {
        const left = this.adding.get(stored.id)! - 1;
        if (left === 0) this.adding.delete(stored.id);
        else this.adding.set(stored.id, left);
      }
      return this.status();
    }
    const account = await this.signedIn(provider);
    if (account !== null && this.d.disconnected.has(provider, account)) throw disconnectedError(provider, account);
    await this.d.hosts.add(provider, spaceId, spec, account);
    return this.status();
  }

  async update(id: string, spec: CloudHostSpec): Promise<CloudStatus> {
    const host = this.d.hosts.get(id);
    if (host && this.hidden(host)) throw disconnectedError(host.provider, host.account!);
    await this.d.hosts.update(id, spec);
    return this.status();
  }

  /** Whether a machine is back after a restart: the machine itself answers, and so does Realm on it
   *  where Realm runs there. */
  async answers(id: string): Promise<{ answers: boolean }> {
    if (!await this.d.hosts.answers(id)) return { answers: false };
    const setUp = this.d.setup ? realmRuns(this.d.setup(id)) : false;
    return { answers: !setUp || (await this.d.realmAnswers?.(id) ?? true) };
  }

  async previews(id: string): Promise<{ previews: CloudPreview[] }> {
    this.refuseHidden(id);
    return { previews: await this.d.hosts.previews(id) };
  }

  async addPreview(id: string, preview: CloudPreviewInput): Promise<{ previews: CloudPreview[] }> {
    this.refuseHidden(id);
    return { previews: await this.d.hosts.addPreview(id, preview) };
  }

  async removePreview(id: string, name: string): Promise<{ previews: CloudPreview[] }> {
    this.refuseHidden(id);
    return { previews: await this.d.hosts.removePreview(id, name) };
  }

  private refuseHidden(id: string): void {
    const host = this.d.hosts.get(id);
    if (host && this.hidden(host)) throw disconnectedError(host.provider, host.account!);
  }

  async remove(id: string): Promise<CloudStatus> {
    await this.d.hosts.remove(id);
    return this.status();
  }

  private accounts(): CloudAccounts {
    if (!this.d.accounts) throw new CtlError("CLOUD_PROVIDER_UNAVAILABLE", "This Realm stores no cloud accounts");
    return this.d.accounts;
  }

  private stored(provider: string, id: string) {
    const account = this.accounts().get(id);
    if (account?.provider !== provider) throw new CtlError("CLOUD_ACCOUNT_UNKNOWN", `No ${providerLabel(provider)} account ${id} is stored`);
    return account;
  }

  /** The account the provider's CLI is signed in to, or null where none is or it can't be read. */
  private async signedIn(provider: string): Promise<string | null> {
    try {
      if (provider === "gcp") return await gcpActiveAccount(this.d.gcloud);
      if (provider === "aws") return await awsAccount(this.d.aws);
      if (provider === "azure") return await azureAccount(this.d.az);
      if (provider === "blaxel") return this.d.blaxelWorkspace();
      return null;
    } catch {
      return null;
    }
  }

  /** Reads only where bl is signed in, so opening Settings starts no CLI and reaches no network. */
  private blaxelStatus(): Omit<CloudStatus["blaxel"], "realmKey" | "keyName"> {
    const spec = DEFAULT_CLOUD_HOST_SPECS.blaxel;
    const workspace = this.d.blaxelWorkspace();
    return { workspace, problem: workspace === null ? "Not signed in to Blaxel. Run bl login in Terminal." : null, spec, estimate: this.d.blaxel.estimate(spec) };
  }

  /** Behind REALM_AWS_HOSTS=1 until an add and a remove have run against real AWS. Without it the
   *  aws CLI is not asked who is signed in. */
  private async awsStatus(): Promise<Omit<NonNullable<CloudStatus["aws"]>, "realmKey" | "keyName"> | null> {
    if (!awsHostsOn()) return null;
    const spec = DEFAULT_CLOUD_HOST_SPECS.aws;
    const base = { account: null, problem: null, spec, estimate: this.d.ec2.estimate(spec) };
    try {
      const account = await awsAccount(this.d.aws);
      return account === null ? { ...base, problem: "Not signed in to AWS. Run aws configure or aws sso login in Terminal." } : { ...base, account };
    } catch (e) {
      return { ...base, problem: e instanceof Error ? e.message : String(e) };
    }
  }

  /** Behind REALM_AZURE_HOSTS=1 like AWS: without it az is never run. */
  private async azureStatus(): Promise<Omit<NonNullable<CloudStatus["azure"]>, "realmKey" | "keyName"> | null> {
    if (!azureHostsOn()) return null;
    const spec = DEFAULT_CLOUD_HOST_SPECS.azure;
    const base = { account: null, problem: null, subscriptions: [], subscription: null, spec, estimate: null };
    try {
      const account = await azureAccount(this.d.az);
      if (account === null) return { ...base, problem: "Not signed in to Azure. Run az login in Terminal." };
      if (this.d.disconnected.has("azure", account)) return { ...base, account };
      const subscriptions = await azureSubscriptions(this.d.az);
      const saved = this.d.settings.get(AZURE_SUBSCRIPTION_KEY);
      // Only a choice the user made counts, and only while the sign-in still lists it as enabled.
      const subscription = subscriptions.find((s) => s.id === saved)?.id ?? null;
      return { ...base, account, subscriptions, subscription };
    } catch (e) {
      return { ...base, problem: e instanceof Error ? e.message : String(e) };
    }
  }

  private async gcpStatus(): Promise<Omit<CloudStatus["gcp"], "realmKey" | "keyName">> {
    const spec = DEFAULT_CLOUD_HOST_SPECS.gcp;
    const base = { account: null, problem: null, billingAccounts: [], billingAccount: null, projects: [], project: null, spec, estimate: this.d.gcp.estimate(spec) };
    try {
      const account = await gcpActiveAccount(this.d.gcloud);
      if (account === null) return { ...base, problem: "Not signed in to Google Cloud. Run gcloud auth login in Terminal." };
      // A disconnected account is named so Settings can offer Reconnect, and asked nothing more.
      if (this.d.disconnected.has("gcp", account)) return { ...base, account };
      const billingAccounts = await gcpBillingAccounts(this.d.gcloud);
      const saved = this.d.settings.get(GCP_BILLING_ACCOUNT_KEY);
      const open = billingAccounts.filter((b) => b.open);
      // With one open account there is nothing to choose; with several, the user picks.
      const billingAccount = billingAccounts.find((b) => b.id === saved)?.id ?? (open.length === 1 ? open[0]!.id : null);
      const projects = billingAccount === null ? [] : await gcpProjects(this.d.gcloud, billingAccount);
      const savedProject = this.d.settings.get(GCP_PROJECT_KEY);
      const project = typeof savedProject === "string" && projects.includes(savedProject) ? savedProject : null;
      return { ...base, account, billingAccounts, billingAccount, projects, project };
    } catch (e) {
      return { ...base, problem: e instanceof Error ? e.message : String(e) };
    }
  }
}
