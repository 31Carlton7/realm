import { z } from "zod";
import { DriverIdSchema, DriverMetaSchema, SetupStateSchema, type DriverId } from "./computers";
import { LOCAL_HOST } from "./entities";

/** What kind of computer a host is: this Mac, or a machine made by one of the drivers (`cloud_hosts`). */
export const HostKindSchema = z.union([z.literal("mac"), DriverIdSchema]);
export type HostKind = "mac" | DriverId;

/** A computer a session can run on, as the machine chip under the prompter lists it. */
export const HostSchema = z.object({
  /** `LOCAL_HOST`, or a cloud host's id: the value `Session.host` holds. */
  id: z.string(),
  kind: HostKindSchema,
  /** The name and mark of the driver that made a cloud host, from its `DriverMeta`; null for a Mac.
   *  Carried on the host because `computers.drivers` lists only the drivers offered for a new
   *  computer, and AWS is left out there while REALM_AWS_HOSTS is off. */
  driver: DriverMetaSchema.pick({ name: true, logo: true }).nullable(),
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
  /** Where setting Realm up on it is, as `computers.setup.get` says; null for a Mac. */
  setup: SetupStateSchema.nullable().optional(),
  /** Realm will not log in to it because its host key is not the one Realm trusted. */
  identityChanged: z.boolean().optional(),
});
export type Host = z.infer<typeof HostSchema>;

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

/** A host's mark: the Apple for a Mac, its driver's logo for the rest. */
export const hostMark = (h: Pick<Host, "kind" | "driver">): string => (h.kind === "mac" ? "apple" : h.driver?.logo ?? "cloud");

/** The line under a host's name: where it is and what it is doing ("Google Cloud · us-central1 · Running"). */
export function hostLine(h: Host): string {
  if (h.kind === "mac") return h.machine ?? (h.id === LOCAL_HOST ? "This Mac" : "");
  return [h.driver?.name, h.region, stateWords(h)].filter(Boolean).join(" · ");
}
