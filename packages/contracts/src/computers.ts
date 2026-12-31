import { z } from "zod";
import { compareVersions } from "./cli";

/**
 * The driver standard: what each kind of computer Realm can run sessions on says about itself, so
 * Add, Edit, the price line and the machine chip can be drawn from data instead of one block per
 * provider. A driver is named by its id ("gcp", "aws", "blaxel"); the server's registry
 * (`computers/drivers.ts`) is the list of ids this build knows, and an id it does not know is refused
 * by name rather than failing to parse, so a row written by a newer build still reads.
 */
export const DriverIdSchema = z.string().regex(/^[a-z][a-z0-9-]*$/, "a driver id: lowercase letters, digits and hyphens");
export type DriverId = z.infer<typeof DriverIdSchema>;

export const DriverKindSchema = z.enum(["machine", "attach"]);
export type DriverKind = z.infer<typeof DriverKindSchema>;

export const OptionTypeSchema = z.enum(["string", "number", "boolean", "choice", "size", "duration", "date", "labels", "secret"]);
export type OptionType = z.infer<typeof OptionTypeSchema>;

export const DriverChoiceSchema = z.object({ value: z.string(), label: z.string(), detail: z.string().optional() });

/** One field a driver asks for at Add, and whether Edit can change it afterwards. */
export const DriverOptionSchema = z.object({
  key: z.string().min(1),
  label: z.string(),
  help: z.string().optional(),
  type: OptionTypeSchema,
  choices: z.array(DriverChoiceSchema).optional(),
  /** Choices come from the provider at open time rather than from `choices`. */
  live: z.boolean().optional(),
  /** Choices are read again when these change (a machine type depends on its region). */
  dependsOn: z.array(z.string()).optional(),
  default: z.unknown().optional(),
  group: z.enum(["basic", "advanced"]),
  /** Edit: read-only, applies now, or needs a stop and start, said before it happens. */
  mutable: z.enum(["no", "live", "restart"]),
  required: z.boolean().optional(),
  validation: z.object({ pattern: z.string(), message: z.string() }).optional(),
  min: z.number().optional(),
  max: z.number().optional(),
});
export type DriverOption = z.infer<typeof DriverOptionSchema>;

export const PresetSchema = z.object({
  id: z.string().min(1),
  label: z.string(),
  vcpu: z.number().nonnegative(),
  memoryGb: z.number().positive(),
  options: z.record(z.unknown()),
});
export type Preset = z.infer<typeof PresetSchema>;

export const CapabilitiesSchema = z.object({
  stop: z.boolean(),
  resize: z.enum(["none", "hot", "cold"]),
  growDisk: z.enum(["none", "hot", "cold"]),
  spot: z.boolean(),
  gpu: z.boolean(),
  idleStop: z.enum(["host", "provider", "none"]),
  rename: z.boolean(),
  /** How bring-up reaches it: SSH, or the provider's own exec API (Blaxel). */
  shell: z.enum(["ssh", "exec"]),
  /** How the Mac reaches realm serve afterwards: its tailnet name, an SSH tunnel, or the provider's preview URL. */
  link: z.enum(["tailnet", "ssh-tunnel", "preview"]),
  /** Whether Edit lists the machine's previews of its own ports (a Blaxel sandbox's). */
  previews: z.boolean().optional(),
});
export type Capabilities = z.infer<typeof CapabilitiesSchema>;

export const PriceEstimateSchema = z.object({
  perHourRunning: z.number().nullable(),
  perMonthStopped: z.number().nullable(),
  source: z.enum(["table", "api"]),
  asOf: z.string(),
});
export type PriceEstimate = z.infer<typeof PriceEstimateSchema>;

/** DevPod's four, as the provider says. */
export const ComputerStatusSchema = z.enum(["running", "busy", "stopped", "not-found"]);
export type ComputerStatus = z.infer<typeof ComputerStatusSchema>;

/** What a driver says about itself. `logo` is an icon name in packages/ui brand-icons. */
export const DriverMetaSchema = z.object({
  id: DriverIdSchema,
  kind: DriverKindSchema,
  name: z.string(),
  logo: z.string(),
  options: z.array(DriverOptionSchema),
  presets: z.array(PresetSchema),
  capabilities: CapabilitiesSchema,
});
export type DriverMeta = z.infer<typeof DriverMetaSchema>;

/** An account a machine driver can make computers on: `id` null is the provider CLI's own sign-in,
 *  anything else an account Realm stores (`CloudStoredAccount.id`). */
export const DriverAccountSchema = z.object({ id: z.string().nullable(), label: z.string() });
export type DriverAccount = z.infer<typeof DriverAccountSchema>;

/** One entry of `computers.drivers`: a driver this build offers, with the accounts connected for it. */
export const ComputerDriverSchema = DriverMetaSchema.extend({ accounts: z.array(DriverAccountSchema) });
export type ComputerDriver = z.infer<typeof ComputerDriverSchema>;

/** A host, user or alias ssh takes as a word of its own: one that starts with "-" would be read as an
 *  option, and whitespace or a control character could split or end it. */
const SshWordSchema = z.string().regex(/^[^-\s\p{Cc}][^\s\p{Cc}]*$/u, "must not start with \"-\" or hold spaces or control characters");

/** Where Realm logs in to a computer over SSH, as `cloud_hosts.ssh_json` keeps it. `alias` is a Host
 *  from the person's `~/.ssh/config`, resolved with `ssh -G` for its HostName, User, Port and ProxyJump. */
export const SshTargetSchema = z.object({
  host: SshWordSchema,
  port: z.number().int().min(1).max(65535),
  user: SshWordSchema,
  alias: SshWordSchema.optional(),
});
export type SshTarget = z.infer<typeof SshTargetSchema>;

/** Bring-up's steps in the order they run (SPEC 2). A computer Realm makes starts at `create`; one the
 *  person already has starts at `connect` and has its key added. `claude` installs the Claude CLI; when
 *  only it fails, setup still finishes and Codex still works. An update (SPEC 2.2) runs `install`,
 *  `claude`, `idle` (waits for no turn there), `start` and `check`, and `rollback` when either of the
 *  last two fails. */
export const SetupStepIdSchema = z.enum(["create", "wait", "connect", "add-key", "install", "claude", "packages", "idle", "start", "token", "check", "rollback"]);
export type SetupStepId = z.infer<typeof SetupStepIdSchema>;

export const SetupStepStateSchema = z.enum(["waiting", "running", "done", "failed", "skipped"]);
export type SetupStepState = z.infer<typeof SetupStepStateSchema>;

/** One row of `computer_setup_steps`: what Add's step 3 draws. `fix` is what to do about `error`; on a
 *  done step it is what the person should know, such as a Mac that sleeps. */
export const SetupStepSchema = z.object({
  step: SetupStepIdSchema,
  state: SetupStepStateSchema,
  startedAt: z.number().nullable(),
  endedAt: z.number().nullable(),
  error: z.string().nullable(),
  fix: z.string().nullable(),
});
export type SetupStep = z.infer<typeof SetupStepSchema>;

/** `rolled-back`: an update failed its check and the computer is back on the version it had, which
 *  still answers. The step that failed says why. */
export const SetupStateSchema = z.enum(["not-set-up", "setting-up", "ready", "failed", "needs-update", "rolled-back"]);
export type SetupState = z.infer<typeof SetupStateSchema>;

/** Whether Realm is set up and running on a computer, whatever its version: what stops it when idle. */
export function realmRuns(setup: SetupState): boolean {
  return setup === "ready" || setup === "needs-update" || setup === "rolled-back";
}

/** Where a computer's setup is: the whole run's state and each of its steps, in order. */
export const ComputerSetupSchema = z.object({ hostId: z.string(), state: SetupStateSchema, steps: z.array(SetupStepSchema) });
export type ComputerSetup = z.infer<typeof ComputerSetupSchema>;

/** What Realm on a computer is next to this Mac's (SPEC 2.2): `same` version, `older` (update it),
 *  `newer` with a protocol this Mac speaks (allowed), or newer with one it does not (`update-mac`). */
export const RealmFitSchema = z.enum(["same", "older", "newer", "update-mac"]);
export type RealmFit = z.infer<typeof RealmFitSchema>;

export const ComputerRealmSchema = z.object({ version: z.string(), protocol: z.number(), fit: RealmFitSchema });
export type ComputerRealm = z.infer<typeof ComputerRealmSchema>;

type Realm = { version: string; protocol: number };

export function realmFit(computer: Realm, mac: Realm): RealmFit {
  const order = compareVersions(computer.version, mac.version);
  if (order === 0) return "same";
  if (order < 0) return "older";
  return computer.protocol === mac.protocol ? "newer" : "update-mac";
}

/** An alias from the person's `~/.ssh/config` (and its Includes), with where `ssh -G` says it goes.
 *  `problem` says why Realm will not dial it, such as an alias that needs a ProxyCommand. */
export const SshConfigHostSchema = z.object({
  alias: z.string(),
  host: z.string(),
  user: z.string(),
  port: z.number().int(),
  jump: z.string().nullable(),
  problem: z.string().nullable(),
});
export type SshConfigHost = z.infer<typeof SshConfigHostSchema>;

/** A server `realm remote add` saved in `remotes.json`, offered as a host to set up properly. */
export const RemoteSuggestionSchema = z.object({ name: z.string(), host: z.string() });
export type RemoteSuggestion = z.infer<typeof RemoteSuggestionSchema>;

/** A first look at a computer the person has, with their own SSH setup, before Realm changes anything
 *  there. `hostKeys` are its public key lines and `fingerprints` their SHA256s: from the person's
 *  known_hosts, or read off the computer (`scanned`) and not trusted until the person says so, or the
 *  ones they trusted (`trusted`). `answered` is whether their login worked, and `system` what
 *  `uname -sm` said. */
export const ExistingCheckSchema = z.object({
  answered: z.boolean(),
  hostKeys: z.array(z.string()),
  fingerprints: z.array(z.string()),
  keySource: z.enum(["known_hosts", "scanned", "trusted"]).nullable(),
  system: z.string().nullable(),
  problem: z.string().nullable(),
});
export type ExistingCheck = z.infer<typeof ExistingCheckSchema>;

/** Labels Realm keeps on a computer, `key=value` as a cloud labels its machines: lowercase letters,
 *  digits, `-` and `_`, a key starting with a letter. */
export const ComputerLabelsSchema = z.record(z.string().regex(/^[a-z][a-z0-9_-]{0,62}$/), z.string().regex(/^[a-z0-9_-]{0,63}$/));
export type ComputerLabels = z.infer<typeof ComputerLabelsSchema>;

/** One thing Remove deletes, as its confirm lists it. `detail` is its size or type, where it has one. */
export const RemovedThingSchema = z.object({
  what: z.enum(["machine", "disk", "key", "token"]),
  label: z.string(),
  detail: z.string().nullable(),
});
export type RemovedThing = z.infer<typeof RemovedThingSchema>;

/** What Edit shows about a computer as it is now, drawn from its `driver`. `status` is what its provider says, null for a
 *  computer Realm did not make, which has no provider to ask. `since` is when it last started or
 *  stopped as far as Realm saw. `price` is the driver's list price for its shape, null where the
 *  person already pays for it. `removes` is exactly what Remove deletes, and `keeps` what it leaves
 *  that the person might expect gone. */
export const ComputerStateSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** The driver it was added with, as `computers.drivers` lists it (AWS too while it is hidden there). */
  driver: DriverMetaSchema,
  /** Who it was made as, where Realm recorded that. */
  account: z.string().nullable(),
  /** Its options as chosen, by `DriverOption.key`; empty for a computer Realm did not make. */
  options: z.record(z.unknown()),
  status: ComputerStatusSchema.nullable(),
  since: z.number().nullable(),
  setup: SetupStateSchema,
  labels: ComputerLabelsSchema,
  /** `perHourBySize`: what it would cost an hour at each size Edit can change it to, by choice value. */
  price: z.object({ perHour: z.number().nonnegative(), perMonthStopped: z.number().nonnegative(), perHourBySize: z.record(z.number().nonnegative()).optional() }).nullable(),
  removes: z.array(RemovedThingSchema),
  keeps: z.string().nullable(),
  /** Realm will not log in to it because the host key it offers is not the one Realm trusted, in setup
   *  or since. `computers.hostKey.check` shows the two. */
  identityChanged: z.boolean().optional(),
});
export type ComputerState = z.infer<typeof ComputerStateSchema>;

/** One host key: `line` is `type key`, as `computers.hostKey.trust` takes it back. */
export const HostKeySchema = z.object({ type: z.string(), fingerprint: z.string(), line: z.string() });
export type HostKey = z.infer<typeof HostKeySchema>;

/** The keys Realm trusted for a computer and the ones it offers now. `provider` is whether the keys its
 *  cloud shows for the machine are the offered ones, null where it shows none. */
export const HostKeyCheckSchema = z.object({
  trusted: z.array(HostKeySchema),
  offered: z.array(HostKeySchema),
  provider: z.enum(["match", "mismatch"]).nullable(),
});
export type HostKeyCheck = z.infer<typeof HostKeyCheckSchema>;

/** A computer's own setting for stop when idle (SPEC 5.4): the minutes with no turn and no client
 *  before realm serve there powers it off, 0 or unset being never. The Mac writes it there, at setup's
 *  Check and when Edit saves it, for a driver whose `idleStop` is `host`. */
export const COMPUTER_IDLE_STOP_KEY = "computers.idleStopMinutes";

/** A change Edit saves. Only what the computer's driver marks as changeable is taken: a new name where
 *  it can be renamed, labels where it declares them, and `options` (its spec's own fields, such as
 *  `size`) where they are `live` or `restart`. */
export const ComputerEditSchema = z.object({
  name: z.string().trim().min(1).max(64).optional(),
  labels: ComputerLabelsSchema.optional(),
  options: z.record(z.unknown()).optional(),
});
export type ComputerEdit = z.infer<typeof ComputerEditSchema>;

/** What a session's own checkout would clone on another computer ("Clone this space's repo"): its
 *  `origin` as an address that computer can fetch without this Mac's keys, the branch, and how many
 *  commits the branch has that `origin` does not, which a clone there would not get. */
export const CloneSourceSchema = z.object({ url: z.string(), repo: z.string(), branch: z.string(), ahead: z.number().int() });
export type CloneSource = z.infer<typeof CloneSourceSchema>;

/** The sign-ins a computer can be given, each once, in a terminal over SSH: an agent's own login, or
 *  GitHub's (`gh`), which git there then uses for private repos. */
export const ComputerSignInSchema = z.enum(["claude", "codex", "github"]);
export type ComputerSignIn = z.infer<typeof ComputerSignInSchema>;

/** An agent on a computer as Realm there probes it: whether its CLI is there, and signed in (null
 *  when the CLI did not say). */
export const ComputerAgentSchema = z.object({ kind: z.enum(["claude", "codex"]), available: z.boolean(), loggedIn: z.boolean().nullable() });
export type ComputerAgent = z.infer<typeof ComputerAgentSchema>;

/** What a session on another computer holds that has not reached it. `sends` are the messages waiting
 *  to send, listed while the link to the computer is down; `stopped` is whether that computer's
 *  provider said it is stopped, so the prompter offers Start instead of waiting on its own. */
export const SessionHeldSchema = z.object({
  hostId: z.string(),
  stopped: z.boolean(),
  /** `spoken`: said in voice mode, which waits on it rather than listening again. */
  sends: z.array(z.object({ id: z.string(), text: z.string(), createdAt: z.number(), spoken: z.literal(true).optional() })),
});
export type SessionHeld = z.infer<typeof SessionHeldSchema>;
