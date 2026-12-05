import { DEFAULT_CLOUD_HOST_SPECS, type CloudStatus } from "@realm/contracts";
import type { SettingsStore } from "../store/settings";
import { gcpActiveAccount, gcpBillingAccounts, gcpProjects, GcpProvider, type Gcloud } from "./gcp";
import type { CloudHostService } from "./hosts";

export const GCP_BILLING_ACCOUNT_KEY = "cloud.gcp.billingAccount";
export const GCP_PROJECT_KEY = "cloud.gcp.project";

/**
 * What Settings ▸ Devices shows about cloud machines, and the choices made there. The billing account
 * and project are the user's picks from what gcloud lists; Realm keeps only those two names.
 */
export class CloudService {
  constructor(private d: { gcloud: Gcloud; settings: SettingsStore; hosts: CloudHostService; gcp: GcpProvider }) {}

  async status(): Promise<CloudStatus> {
    return { gcp: await this.gcpStatus(), hosts: this.d.hosts.list() };
  }

  async chooseGcp(billingAccount: string, project: string | null): Promise<CloudStatus> {
    this.d.settings.set(GCP_BILLING_ACCOUNT_KEY, billingAccount);
    this.d.settings.set(GCP_PROJECT_KEY, project);
    return this.status();
  }

  async add(spaceId: string | null): Promise<CloudStatus> {
    await this.d.hosts.add("gcp", spaceId);
    return this.status();
  }

  async remove(id: string): Promise<CloudStatus> {
    await this.d.hosts.remove(id);
    return this.status();
  }

  private async gcpStatus(): Promise<CloudStatus["gcp"]> {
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
