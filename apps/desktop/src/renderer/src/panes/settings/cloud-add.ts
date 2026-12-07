import type { CloudHostSpec, CloudStatus } from "@realm/contracts";

export type CloudAddProvider = "gcp" | "aws" | "blaxel";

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
  return account !== null && cloud.disconnectedAccounts.some((r) => r.provider === provider && r.account === account);
}

/** Null while the provider can't take a new machine yet: signed out, disconnected, no GCP project
 *  chosen, or AWS not offered by this server. */
export function cloudAddCopy(cloud: CloudStatus, provider: CloudAddProvider): CloudAddCopy | null {
  if (isDisconnected(cloud, provider)) return null;
  if (provider === "gcp") {
    const g = cloud.gcp;
    if (g.project === null) return null;
    return {
      title: "Add a Google Cloud machine?", confirm: "Add machine",
      line: `${g.spec.size}, ${g.spec.diskGb} GB disk, ${g.spec.region}, on ${g.project}.`,
      body: `It bills about ${usd(g.estimate.runningPerHour)} an hour until you remove it.`,
    };
  }
  if (provider === "aws") {
    const a = cloud.aws;
    if (!a || a.account === null) return null;
    return {
      title: "Add an AWS instance?", confirm: "Add instance",
      line: `${a.spec.size}, ${a.spec.diskGb} GB disk, ${a.spec.region}, on account ${a.account}.`,
      body: `It bills about ${usd(a.estimate.runningPerHour)} an hour until you remove it.`,
    };
  }
  const b = cloud.blaxel;
  if (b.workspace === null) return null;
  return {
    title: "Add a Blaxel sandbox?", confirm: "Add sandbox",
    line: `${sizeWord(b.spec)} memory, ${b.spec.diskGb} GB volume, ${b.spec.region}, in ${b.workspace}.`,
    body: `It bills about ${usd(b.estimate.runningPerHour)} an hour while busy and pauses by itself when idle. Paused, it costs about ${usd(b.estimate.pausedPerMonth)} a month until you remove it.`,
  };
}
