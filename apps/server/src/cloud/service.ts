import { CLOUD_PROVIDER_LABEL, DEFAULT_CLOUD_HOST_SPECS, type CloudHost, type CloudHostSpec, type CloudStatus } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import type { SettingsStore } from "../store/settings";
import { awsAccount, type Aws, type AwsProvider } from "./aws";
import type { BlaxelProvider } from "./blaxel";
import { gcpActiveAccount, gcpBillingAccounts, gcpProjects, GcpProvider, type Gcloud } from "./gcp";
import type { DisconnectedAccounts } from "./disconnected";
import type { CloudHostService } from "./hosts";

export const GCP_BILLING_ACCOUNT_KEY = "cloud.gcp.billingAccount";
export const GCP_PROJECT_KEY = "cloud.gcp.project";

const awsHostsOn = () => process.env.REALM_AWS_HOSTS === "1";

type Provider = "gcp" | "aws" | "blaxel";

/** Refuses a call on a machine or a sign-in the user disconnected, saying where to undo it. */
export function disconnectedError(provider: Provider, account: string): CtlError {
  return new CtlError("CLOUD_ACCOUNT_DISCONNECTED", `Realm is disconnected from ${account} on ${CLOUD_PROVIDER_LABEL[provider]}. Reconnect it in Settings ▸ Devices.`);
}

/**
 * What Settings ▸ Devices shows about cloud machines, and the choices made there. The billing account
 * and project are the user's picks from what gcloud lists; Realm keeps only those two names.
 */
export class CloudService {
  constructor(private d: {
    gcloud: Gcloud; aws: Aws; settings: SettingsStore; hosts: CloudHostService;
    gcp: GcpProvider; ec2: AwsProvider; blaxel: BlaxelProvider; blaxelWorkspace: () => string | null;
    /** Whether Realm holds its own Keychain key for the provider (`CloudSpendService.hasRealmKey`). */
    realmKey?: (provider: Provider) => Promise<boolean>;
    /** Deletes that key, where there is one (`CloudSpendService.disconnect`). */
    deleteRealmKey?: (provider: Provider) => Promise<void>;
    disconnected: DisconnectedAccounts;
  }) {}

  async status(): Promise<CloudStatus> {
    const realmKey = this.d.realmKey ?? (async () => false);
    const [gcp, aws, gcpKey, blaxelKey] = await Promise.all([this.gcpStatus(), this.awsStatus(), realmKey("gcp"), realmKey("blaxel")]);
    return {
      gcp: { ...gcp, realmKey: gcpKey },
      aws: aws && { ...aws, realmKey: await realmKey("aws") },
      blaxel: { ...this.blaxelStatus(), realmKey: blaxelKey },
      hosts: this.d.hosts.list().filter((h) => !this.hidden(h)),
      disconnectedAccounts: this.d.disconnected.list(),
    };
  }

  /** A host made on a disconnected account: left out of every list and never dialled, but kept,
   *  since Realm deletes a machine only when the user removes it. */
  hidden(host: Pick<CloudHost, "id" | "provider">): boolean {
    return this.d.disconnected.has(host.provider, this.d.hosts.account(host.id));
  }

  /** Whether a session can be started on the host: Realm made it, on an account not disconnected. */
  runsOn(id: string): boolean {
    const host = this.d.hosts.get(id);
    return host !== null && !this.hidden(host);
  }

  /**
   * Stops using the account the provider's CLI is signed in to, and deletes Realm's own Keychain key
   * for the provider if there is one. The sign-in itself stays: Realm runs no logout and writes no
   * CLI config. Hosts made before hosts recorded their account are counted as made on this one.
   */
  async disconnect(provider: Provider): Promise<CloudStatus> {
    if (provider === "aws" && !awsHostsOn()) throw new CtlError("CLOUD_PROVIDER_UNAVAILABLE", "Realm cannot disconnect aws yet");
    await this.d.deleteRealmKey?.(provider);
    const account = await this.signedIn(provider);
    if (account !== null) {
      this.d.hosts.claimUnowned(provider, account);
      this.d.disconnected.add(provider, account);
    }
    return this.status();
  }

  async reconnect(provider: Provider, account: string): Promise<CloudStatus> {
    this.d.disconnected.remove(provider, account);
    return this.status();
  }

  async chooseGcp(billingAccount: string, project: string | null): Promise<CloudStatus> {
    this.d.settings.set(GCP_BILLING_ACCOUNT_KEY, billingAccount);
    this.d.settings.set(GCP_PROJECT_KEY, project);
    return this.status();
  }

  async add(provider: Provider, spaceId: string | null, spec?: CloudHostSpec): Promise<CloudStatus> {
    // The same gate as the AWS row, so an RPC caller can't make an instance Settings doesn't show.
    if (provider === "aws" && !awsHostsOn()) throw new CtlError("CLOUD_PROVIDER_UNAVAILABLE", "Realm cannot run hosts on aws yet");
    const account = await this.signedIn(provider);
    if (account !== null && this.d.disconnected.has(provider, account)) throw disconnectedError(provider, account);
    await this.d.hosts.add(provider, spaceId, spec, account);
    return this.status();
  }

  async update(id: string, spec: CloudHostSpec): Promise<CloudStatus> {
    const host = this.d.hosts.get(id);
    if (host && this.hidden(host)) throw disconnectedError(host.provider as Provider, this.d.hosts.account(id)!);
    await this.d.hosts.update(id, spec);
    return this.status();
  }

  async answers(id: string): Promise<{ answers: boolean }> {
    return { answers: await this.d.hosts.answers(id) };
  }

  async remove(id: string): Promise<CloudStatus> {
    await this.d.hosts.remove(id);
    return this.status();
  }

  /** The account the provider's CLI is signed in to, or null where none is or it can't be read. */
  private async signedIn(provider: Provider): Promise<string | null> {
    try {
      if (provider === "gcp") return await gcpActiveAccount(this.d.gcloud);
      if (provider === "aws") return await awsAccount(this.d.aws);
      return this.d.blaxelWorkspace();
    } catch {
      return null;
    }
  }

  /** Reads only where bl is signed in, so opening Settings starts no CLI and reaches no network. */
  private blaxelStatus(): Omit<CloudStatus["blaxel"], "realmKey"> {
    const spec = DEFAULT_CLOUD_HOST_SPECS.blaxel;
    const workspace = this.d.blaxelWorkspace();
    return { workspace, problem: workspace === null ? "Not signed in to Blaxel. Run bl login in Terminal." : null, spec, estimate: this.d.blaxel.estimate(spec) };
  }

  /** Behind REALM_AWS_HOSTS=1 until an add and a remove have run against real AWS. Without it the
   *  aws CLI is not asked who is signed in. */
  private async awsStatus(): Promise<Omit<NonNullable<CloudStatus["aws"]>, "realmKey"> | null> {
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

  private async gcpStatus(): Promise<Omit<CloudStatus["gcp"], "realmKey">> {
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
