import { DEFAULT_CLOUD_HOST_SPECS, type CloudHostSpec, type CloudStatus } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import type { SettingsStore } from "../store/settings";
import { awsAccount, type Aws, type AwsProvider } from "./aws";
import type { BlaxelProvider } from "./blaxel";
import { gcpActiveAccount, gcpBillingAccounts, gcpProjects, GcpProvider, type Gcloud } from "./gcp";
import type { CloudHostService } from "./hosts";

export const GCP_BILLING_ACCOUNT_KEY = "cloud.gcp.billingAccount";
export const GCP_PROJECT_KEY = "cloud.gcp.project";

const awsHostsOn = () => process.env.REALM_AWS_HOSTS === "1";

/**
 * What Settings ▸ Devices shows about cloud machines, and the choices made there. The billing account
 * and project are the user's picks from what gcloud lists; Realm keeps only those two names.
 */
export class CloudService {
  constructor(private d: {
    gcloud: Gcloud; aws: Aws; settings: SettingsStore; hosts: CloudHostService;
    gcp: GcpProvider; ec2: AwsProvider; blaxel: BlaxelProvider; blaxelWorkspace: () => string | null;
    /** Whether Realm holds its own Keychain key for the provider (`CloudSpendService.hasRealmKey`). */
    realmKey?: (provider: "gcp" | "aws" | "blaxel") => Promise<boolean>;
  }) {}

  async status(): Promise<CloudStatus> {
    const realmKey = this.d.realmKey ?? (async () => false);
    const [gcp, aws, gcpKey, blaxelKey] = await Promise.all([this.gcpStatus(), this.awsStatus(), realmKey("gcp"), realmKey("blaxel")]);
    return {
      gcp: { ...gcp, realmKey: gcpKey },
      aws: aws && { ...aws, realmKey: await realmKey("aws") },
      blaxel: { ...this.blaxelStatus(), realmKey: blaxelKey },
      hosts: this.d.hosts.list(),
    };
  }

  async chooseGcp(billingAccount: string, project: string | null): Promise<CloudStatus> {
    this.d.settings.set(GCP_BILLING_ACCOUNT_KEY, billingAccount);
    this.d.settings.set(GCP_PROJECT_KEY, project);
    return this.status();
  }

  async add(provider: "gcp" | "aws" | "blaxel", spaceId: string | null, spec?: CloudHostSpec): Promise<CloudStatus> {
    // The same gate as the AWS row, so an RPC caller can't make an instance Settings doesn't show.
    if (provider === "aws" && !awsHostsOn()) throw new CtlError("CLOUD_PROVIDER_UNAVAILABLE", "Realm cannot run hosts on aws yet");
    await this.d.hosts.add(provider, spaceId, spec);
    return this.status();
  }

  async update(id: string, spec: CloudHostSpec): Promise<CloudStatus> {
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
