import { z } from "zod";
import { LOCAL_HOST } from "./entities";

/** What kind of computer a host is: this Mac, or a machine on one of the cloud providers (`cloud_hosts`). */
export const HostKindSchema = z.enum(["mac", "gcp", "aws", "blaxel", "azure"]);
export type HostKind = z.infer<typeof HostKindSchema>;

/** A computer a session can run on, as the machine chip under the prompter lists it. */
export const HostSchema = z.object({
  /** `LOCAL_HOST`, or a cloud host's id: the value `Session.host` holds. */
  id: z.string(),
  kind: HostKindSchema,
  name: z.string(),
  /** This Mac's own name and chip ("Carlton's MacBook Pro · M4 Max"); null for a cloud host. */
  machine: z.string().nullable(),
  region: z.string().nullable(),
  /** The provider's last word on a cloud host (`CloudHostState`); null for this Mac. */
  state: z.string().nullable(),
  /** How a cloud host pauses: `stop`, a VM someone starts again, or `standby`, a sandbox that wakes
   *  on the next request. */
  pauseKind: z.enum(["stop", "standby"]).nullable(),
  /** Whether a session can run its turns here today. False for every cloud host until Realm can
   *  forward a turn to one. */
  available: z.boolean(),
});
export type Host = z.infer<typeof HostSchema>;

export const HOST_PROVIDER_NAMES: Record<Exclude<HostKind, "mac">, string> = { gcp: "Google Cloud", aws: "AWS", blaxel: "Blaxel", azure: "Azure" };

function stateWords(h: Host): string | null {
  switch (h.state) {
    case "running": return "Running";
    case "paused": return h.pauseKind === "standby" ? "Asleep, wakes on send" : "Paused, starts on send";
    case "creating": return "Being made";
    case "starting": return "Starting";
    case "pausing": return h.pauseKind === "standby" ? "Going to sleep" : "Pausing";
    case "destroying": return "Being deleted";
    case "failed": return "Failed";
    default: return null;
  }
}

/** The line under a host's name: where it is and what it is doing ("Google Cloud · us-central1 · Running"). */
export function hostLine(h: Host): string {
  if (h.kind === "mac") return h.machine ?? (h.id === LOCAL_HOST ? "This Mac" : "");
  return [HOST_PROVIDER_NAMES[h.kind], h.region, stateWords(h)].filter(Boolean).join(" · ");
}
