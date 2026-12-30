import { CloudAccountProviderSchema, type CloudAccountProvider, type CloudHostSpec, type CloudStatus } from "@realm/contracts";

export type CloudAddProvider = CloudAccountProvider;

/** Whether a driver id is one whose sign-in these helpers read. Azure is not yet: Add has no Azure
 *  row until making an Azure machine is built. */
export const isCloudAddProvider = (id: string): id is CloudAddProvider => id !== "azure" && CloudAccountProviderSchema.safeParse(id).success;

export type StoredCloudAccount = CloudStatus["accounts"][number];

/** What the confirm before a new machine says: its shape, where it goes and what it bills. */
export type CloudAddCopy = { title: string; line: string; body: string; confirm: string };

const usd = (n: number) => `$${n.toFixed(2)}`;

/** A Blaxel size is memory in MB; a VM's is the provider's own shape name. */
export const sizeWord = (spec: CloudHostSpec) => (spec.provider === "blaxel" ? `${Number(spec.size) / 1024} GB` : spec.size);

/** The account the provider's CLI is signed in to: a gcloud email, an AWS account id, a bl workspace. */
export function cloudAccount(cloud: CloudStatus, provider: CloudAddProvider): string | null {
  if (provider === "azure") return cloud.azure?.account ?? null;
  return provider === "gcp" ? cloud.gcp.account : provider === "aws" ? cloud.aws?.account ?? null : cloud.blaxel.workspace;
}

/** Whether the user disconnected `account` (the signed-in one unless named) from Realm. */
export function isDisconnected(cloud: CloudStatus, provider: CloudAddProvider, account = cloudAccount(cloud, provider)): boolean {
  return account !== null && cloud.disconnectedAccounts.some((r) => r.provider === provider && r.accountId === undefined && r.account === account);
}

/** Null while the provider can't take a new machine yet: signed out, disconnected, no GCP project
 *  chosen, or AWS not offered by this server. `stored` is the account Realm stores that the machine
 *  goes on; without it, the CLI sign-in. */
export function cloudAddCopy(cloud: CloudStatus, provider: CloudAddProvider, stored?: StoredCloudAccount): CloudAddCopy | null {
  if (stored ? stored.disconnected : isDisconnected(cloud, provider)) return null;
  if (provider === "azure") return null;
  if (provider === "gcp") {
    const g = cloud.gcp;
    const project = stored ? stored.project : g.project;
    if (project === null) return null;
    return {
      title: "Add a Google Cloud machine?", confirm: "Add machine",
      line: `${g.spec.size}, ${g.spec.diskGb} GB disk, ${g.spec.region}, on ${project}${stored ? ` as ${stored.name}` : ""}.`,
      body: `It bills about ${usd(g.estimate.runningPerHour)} an hour until you remove it. Realm sets itself up on it once it is made.`,
    };
  }
  if (provider === "aws") {
    const a = cloud.aws;
    const account = stored ? stored.name : a?.account ?? null;
    if (!a || account === null) return null;
    return {
      title: "Add an AWS instance?", confirm: "Add instance",
      line: `${a.spec.size}, ${a.spec.diskGb} GB disk, ${a.spec.region}, on account ${account}.`,
      body: `It bills about ${usd(a.estimate.runningPerHour)} an hour until you remove it. Realm can't run sessions on it yet.`,
    };
  }
  const b = cloud.blaxel;
  const workspace = stored ? stored.name : b.workspace;
  if (workspace === null) return null;
  return {
    title: "Add a Blaxel sandbox?", confirm: "Add sandbox",
    line: `${sizeWord(b.spec)} memory, ${b.spec.diskGb} GB volume, ${b.spec.region}, in ${workspace}.`,
    body: `It bills about ${usd(b.estimate.runningPerHour)} an hour while busy and pauses by itself when idle. Paused, it costs about ${usd(b.estimate.pausedPerMonth)} a month until you remove it. Realm can't run sessions on it yet.`,
  };
}

/** The stored account a machine goes on when none is picked, or undefined for the CLI sign-in. */
export function defaultStoredAccount(cloud: CloudStatus, provider: CloudAddProvider): StoredCloudAccount | undefined {
  return cloud.accounts.find((a) => a.id === cloud.defaultAccounts[provider] && a.provider === provider);
}

const LINE: Record<CloudAddProvider, string> = {
  gcp: "A VM in your own project, from your gcloud sign-in.",
  aws: "An EC2 instance, from your aws sign-in.",
  blaxel: "A sandbox in your own workspace that pauses by itself when idle.",
  azure: "A virtual machine in your own subscription, from your az sign-in.",
};

/** What a provider's row in Add says and offers: Add once its sign-in is good, or the step that comes first. */
export type RowAction = { line: string; action: "add" | "check" | "settings" };

export function rowAction(cloud: CloudStatus, provider: CloudAddProvider): RowAction {
  const stored = defaultStoredAccount(cloud, provider);
  if (stored) {
    if (stored.disconnected) return { line: `Disconnected from ${stored.name}. Reconnect it in Settings.`, action: "settings" };
    if (cloudAddCopy(cloud, provider, stored) !== null) return { line: `On ${stored.name}, your default account.`, action: "add" };
    return { line: "Give its default account a project in Settings first.", action: "settings" };
  }
  if (isDisconnected(cloud, provider)) return { line: `Disconnected from ${cloudAccount(cloud, provider)}. Reconnect it in Settings.`, action: "settings" };
  if (cloudAddCopy(cloud, provider) !== null) return { line: LINE[provider], action: "add" };
  if (provider === "gcp" && cloud.gcp.account !== null) return { line: "Choose its billing account and project in Settings first.", action: "settings" };
  const problem = provider === "gcp" ? cloud.gcp.problem : provider === "aws" ? cloud.aws?.problem : provider === "azure" ? cloud.azure?.problem : cloud.blaxel.problem;
  return { line: problem ?? LINE[provider], action: "check" };
}

/** The shape a new VM takes, which Add's confirm can give its stop-when-idle; null for a sandbox,
 *  whose own sheet holds its shape. */
export function vmSpec(cloud: CloudStatus, provider: CloudAddProvider): CloudHostSpec | null {
  return provider === "gcp" ? cloud.gcp.spec : provider === "aws" ? cloud.aws?.spec ?? null : null;
}

/** For a provider whose options are a sheet of their own (a Blaxel sandbox's), the shape it starts
 *  from and the workspace it goes in; null for the rest. */
export function sandboxOptions(cloud: CloudStatus, provider: CloudAddProvider): { base: CloudHostSpec; workspace: string } | null {
  const workspace = defaultStoredAccount(cloud, "blaxel")?.name ?? cloud.blaxel.workspace;
  return provider === "blaxel" && workspace ? { base: cloud.blaxel.spec, workspace } : null;
}
