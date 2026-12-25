import { CloudAccountProviderSchema, type CloudAccountProvider, type CloudHostSpec, type CloudStatus } from "@realm/contracts";

export type CloudAddProvider = CloudAccountProvider;

/** Whether a driver id is one whose sign-in these helpers read. */
export const isCloudAddProvider = (id: string): id is CloudAddProvider => CloudAccountProviderSchema.safeParse(id).success;

export type StoredCloudAccount = CloudStatus["accounts"][number];

/** What the confirm before a new machine says: its shape, where it goes and what it bills. */
export type CloudAddCopy = { title: string; line: string; body: string; confirm: string };

const usd = (n: number) => `$${n.toFixed(2)}`;

/** A Blaxel size is memory in MB; a VM's is the provider's own shape name. */
export const sizeWord = (spec: CloudHostSpec) => (spec.provider === "blaxel" ? `${Number(spec.size) / 1024} GB` : spec.size);

/** The account the provider's CLI is signed in to: a gcloud email, an AWS account id, a bl workspace. */
export function cloudAccount(cloud: CloudStatus, provider: CloudAddProvider): string | null {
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

/** Who a machine was made as, for the heading of its group: a stored account's name, or the CLI's. */
export function hostAccountLabel(cloud: CloudStatus, host: CloudStatus["hosts"][number]): string {
  const stored = host.accountId === null ? undefined : cloud.accounts.find((a) => a.id === host.accountId);
  if (stored) return stored.name;
  const signedIn = isCloudAddProvider(host.provider) ? cloudAccount(cloud, host.provider) : null;
  return host.account ?? signedIn ?? "Signed-in account";
}
