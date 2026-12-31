import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  BLAXEL_AUTO_REGION, BLAXEL_HOME, BLAXEL_LOGGING_VARIABLE, BLAXEL_REGIONS, BlaxelSandboxOptionsSchema, blaxelEstimate, blaxelVolumePerMonth, blaxelHasProxySecrets, isRealmVariable,
  type BlaxelNetwork, type BlaxelSandboxOptions, type CloudPreviewInput, type CloudAccount, type CloudEstimate, type CloudHostEndpoint, type CloudHostSpec, type CloudHostState,
} from "@realm/contracts";
import type { Shell } from "../computers/driver";
import { CtlError } from "../ctl/errors";
import { blaxelShell } from "./blaxel-shell";
import { cliEnv, noCliEnv, type CliEnvOf } from "./cli-env";
import type { CloudProvider, CreatedHost, FoundHost, ListedPreview, MadeThing } from "./provider";

export type BlaxelSignIn = { workspace: string; token: string };
export type BlaxelAuth = () => Promise<BlaxelSignIn | null>;

export type Bl = (args: string[]) => Promise<string>;

/** bl with `env` laid over each call. bl has no variable for its config folder and keeps it in
 *  $HOME/.blaxel, so a stored account's HOME is its own folder under the Realm home. */
export const blIn = (envOf: CliEnvOf = noCliEnv): Bl => async (args) => {
  const env = cliEnv(await envOf());
  return new Promise((resolve, reject) => {
    execFile("bl", [...args, "--skip-version-warning"], { timeout: 60_000, env }, (err, stdout, stderr) => {
      if ((err as NodeJS.ErrnoException | null)?.code === "ENOENT") {
        reject(new CtlError("CLOUD_SIGNED_OUT", "The Blaxel CLI is not installed. Install it, then run bl login."));
      } else if (err) {
        reject(new CtlError("CLOUD_PROVIDER_FAILED", String(stderr).trim() || err.message));
      } else {
        resolve(stdout);
      }
    });
  });
};

export const bl = blIn();

/**
 * The user's own Blaxel sign-in: `BL_API_KEY` and `BL_WORKSPACE` when both are set, else whatever `bl`
 * is signed in to. Realm never reads bl's credentials itself: `bl token` hands over the token,
 * refreshing it the way bl always does.
 */
export function blaxelAuth(run: Bl, env: NodeJS.ProcessEnv = process.env): BlaxelAuth {
  return async () => {
    if (env.BL_API_KEY && env.BL_WORKSPACE) return { workspace: env.BL_WORKSPACE, token: env.BL_API_KEY };
    // NAME  CURRENT, with `*` against the one bl uses.
    const current = (await run(["workspaces"])).split("\n").map((l) => l.trim().split(/\s+/)).find((cols) => cols[1] === "*");
    if (!current) return null;
    const token = (await run(["token", current[0]!])).trim();
    return token === "" ? null : { workspace: current[0]!, token };
  };
}

/**
 * The workspace bl is signed in to, read from bl's own config without running anything, so Settings
 * can show it without starting a CLI or reaching the network. The file is only ever read.
 */
export function blaxelWorkspace(env: NodeJS.ProcessEnv = process.env, home = homedir()): string | null {
  if (env.BL_API_KEY && env.BL_WORKSPACE) return env.BL_WORKSPACE;
  let config: string;
  try {
    config = readFileSync(join(home, ".blaxel", "config.yaml"), "utf8");
  } catch {
    return null;
  }
  return /^context:[ \t]*\n(?:[ \t]+.*\n)*?[ \t]+workspace:[ \t]*["']?([\w-]+)/m.exec(config)?.[1] ?? null;
}

const API = "https://api.blaxel.ai/v0";

/** The port realm serve listens on inside the sandbox. 80, 443 and 8080 are Blaxel's own. */
export const BLAXEL_REALM_PORT = 8787;
export { BLAXEL_HOME };
const PREVIEW = "realm";
const PREVIEW_TOKEN_LIFE_MS = 86_400_000;
const PREVIEW_TOKEN_RENEW_MS = 3_600_000;
const KEEP_AWAKE = "realm-keep-awake";
/** Set on every sandbox Realm makes. Without it Blaxel exports each process's stdout and stderr as
 *  telemetry, and setup's commands run in processes (docs.blaxel.ai/Sandboxes/Processes). */
export const PROCESS_LOGGING_OFF = { name: BLAXEL_LOGGING_VARIABLE, value: "true" } as const;
/** How Blaxel answers a secret variable's value, and what it keeps any variable's value for when sent
 *  back (seen on a real sandbox, Dec 29 2026). A plain variable's value is answered in clear. */
const KEPT_VALUE = "****";
const LABELS = { "made-by": "realm" };
/** The scratch disk's name in the sandbox's volume list. */
const SCRATCH = "scratch";

/** The volume made with each sandbox. One per sandbox, attachable only at create. */
const blaxelVolumeName = (sandbox: string) => `${sandbox}-home`;

const STATES: Record<string, CloudHostState> = {
  UPLOADING: "creating", UPLOADED: "creating", BUILDING: "creating", BUILT: "creating", DEPLOYING: "creating",
  DEPLOYED: "running", STANDBY: "paused", DEACTIVATING: "pausing", DEACTIVATED: "paused",
  DELETING: "destroying", FAILED: "failed",
};

/** A deployed sandbox's `status` stays DEPLOYED through standby, and a separate `state` says RUNNING or
 *  STANDBY. That `state` can still say STANDBY for seconds after a request woke it, so nothing that
 *  could cut off a sandbox in use may act on paused alone. */
function stateOf(sandbox: Sandbox): CloudHostState {
  const state = STATES[sandbox.status ?? ""] ?? "unknown";
  return state === "running" && sandbox.state === "STANDBY" ? "paused" : state;
}

type Sandbox = {
  metadata: { name: string; url?: string; labels?: Record<string, string> | null };
  spec: { volumes?: { name: string }[] | null; runtime?: { envs?: { name: string; secret?: boolean }[] | null; memory?: number } };
  status?: string; state?: string;
};
type Volume = { metadata?: { name?: string; labels?: Record<string, string> | null }; spec?: { region?: string; size?: number }; state?: { attachedTo?: string | null } };
type Preview = {
  metadata?: { name?: string };
  spec: { url?: string; public?: boolean; port?: number; expires?: string; ttl?: string; requestHeaders?: Record<string, string> | null; responseHeaders?: Record<string, string> | null };
};
type PreviewToken = { spec: { token?: string; expiresAt?: string } };

class Missing extends Error {}

/**
 * Blaxel sandboxes through the user's own sign-in. A host is a sandbox on Blaxel's base image with one
 * volume mounted as its home and a private preview in front of realm serve. Blaxel puts it on standby
 * by itself ~15 s after the last connection and wakes it on the next request, so there is nothing to
 * start or stop. It stays until the user removes it, unless the user gave it an expiry when making
 * it. Its envs are set at create only (on Mark 3 a change restarts the sandbox).
 */
export class BlaxelProvider implements CloudProvider {
  readonly id = "blaxel" as const;
  readonly pauseKind = "standby" as const;

  /** Each sandbox's preview token, reused until it is within an hour of its end. */
  private previewTokens = new Map<string, { value: string; expiresAt: Date }>();

  constructor(
    private auth: BlaxelAuth, private http: typeof fetch = fetch, private wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
    private now = Date.now,
  ) {}

  async connect(): Promise<CloudAccount> {
    return { provider: "blaxel", label: (await this.signIn()).workspace, regions: [...BLAXEL_REGIONS] };
  }

  /** Makes the volume, then the sandbox with it mounted, then the private preview. When a later step
   *  fails, the earlier ones are deleted again, so a failed create leaves nothing billing. realm serve
   *  listens in plaintext inside, so a preview Blaxel says is public is deleted with the rest. With
   *  region `auto` the sandbox goes where Blaxel put the volume, since a volume attaches only in its
   *  own region, and that region is the one answered for the row. */
  async create(name: string, spec: CloudHostSpec): Promise<CreatedHost> {
    const o = BlaxelSandboxOptionsSchema.parse(spec.blaxel ?? {});
    const unset = o.network.routing.flatMap((r) => r.secrets).find((s) => !s.value);
    if (unset) throw new CtlError("USAGE", `The proxy secret ${unset.name} needs a value`);
    const volume = blaxelVolumeName(name);
    const madeVolume = await this.api("POST", "/volumes", volumeBody(volume, spec)).catch(overPlanLimit) as Volume | null;
    const placed = madeVolume?.spec?.region;
    const region = spec.region === BLAXEL_AUTO_REGION && placed && placed !== BLAXEL_AUTO_REGION ? placed : spec.region;
    try {
      const made = sandboxBody(name, { ...spec, region });
      made.spec.runtime.envs = variables(o, "");
      await this.api("POST", "/sandboxes", made, false);
    } catch (e) {
      await this.forget(`/volumes/${volume}`);
      throw e;
    }
    try {
      const preview = await this.api("POST", `/sandboxes/${name}/previews`, { metadata: { name: PREVIEW }, spec: { port: BLAXEL_REALM_PORT, public: false } }) as Preview;
      return { providerRef: name, endpoint: previewEndpoint(preview), ...(region !== spec.region && { region }) };
    } catch (e) {
      await this.destroy(name);
      throw e;
    }
  }

  /**
   * Changes what Blaxel allows changing on a made sandbox: its memory, image, variables, display name,
   * labels and expiry. Blaxel's PUT replaces the whole spec (a field left out is emptied, the image
   * included), so the sandbox is sent again in full, from Realm's own record of it and never from a
   * read, which adds Blaxel's own fields (the sandbox API's port, the resolved image). Variables are
   * left out when none changed, and Blaxel keeps every one it has, secrets and Realm's logging
   * variable included (seen on a real sandbox, Dec 6 2026). When one did, the list goes whole, so the
   * names Blaxel has are read first and one set outside Realm stays. A variable given no new value is
   * sent as `****`, which keeps the value Blaxel has, and Realm's logging variable always goes with it. Memory, image and variables restart the sandbox, and
   * `serveInSandbox` checks the logging variable again after that.
   */
  async update(ref: string, spec: CloudHostSpec, was: CloudHostSpec): Promise<void> {
    refuseOverProxySecrets(was);
    const body = sandboxBody(ref, spec);
    const o = BlaxelSandboxOptionsSchema.parse(spec.blaxel ?? {});
    const before = BlaxelSandboxOptionsSchema.parse(was.blaxel ?? {});
    const newVariables = variablesChanged(o, before);
    try {
      if (newVariables) body.spec.runtime.envs = variables(withTheirs(o, before, await this.listedVariables(ref)), KEPT_VALUE);
      await this.api("PUT", `/sandboxes/${ref}`, body, !newVariables);
    } catch (e) {
      if (e instanceof Missing) throw new CtlError("CLOUD_HOST_GONE", `Blaxel has no sandbox ${ref}`);
      throw e;
    }
  }

  /** The variables Blaxel has on a sandbox, by name; a read masks every value. Realm's logging variable
   *  is always there, so an answer without a list is not taken to mean there are none. */
  private async listedVariables(ref: string): Promise<{ name: string; secret: boolean }[]> {
    const sandbox = await this.api("GET", `/sandboxes/${ref}`, undefined, false) as Sandbox | null;
    const envs = sandbox?.spec?.runtime?.envs;
    if (!envs) throw new CtlError("CLOUD_PROVIDER_FAILED", `Blaxel did not say which variables ${ref} has, so none were changed`);
    return envs.map((e) => ({ name: e.name, secret: e.secret === true }));
  }

  /** Grows the sandbox's volume to `spec.diskGb` while it runs. Blaxel's PUT of a volume takes it
   *  whole, so it is sent as Realm made it with the new size. */
  async growDisk(ref: string, spec: CloudHostSpec): Promise<void> {
    const volume = blaxelVolumeName(ref);
    try {
      await this.api("PUT", `/volumes/${volume}`, volumeBody(volume, spec)).catch(overPlanLimit);
    } catch (e) {
      if (e instanceof Missing) throw new CtlError("CLOUD_HOST_GONE", `Blaxel has no volume ${volume}`);
      throw e;
    }
  }

  /** Whether the sandbox is back after a restart: Blaxel says it is deployed (or on standby, which the
   *  call wakes) and the sandbox's own API answers. Right after a PUT the old sandbox still answers for
   *  a few seconds while Blaxel says DEPLOYING, and after that Blaxel can say DEPLOYED before the
   *  sandbox does, so neither alone will do. */
  async answers(ref: string): Promise<boolean> {
    const sandbox = await this.sandbox(ref);
    if (!sandbox?.metadata.url || !(sandbox.status === "DEPLOYED" || sandbox.status === "STANDBY")) return false;
    return (await this.sandboxApi(ref, sandbox)).answers();
  }

  async start(_ref: string): Promise<void> {}

  async pause(_ref: string): Promise<void> {}

  /** Deletes the sandbox, waits up to five minutes for Blaxel to stop listing it (a volume cannot go
   *  while attached), then deletes its volumes, the one Realm made with it always among them. */
  async destroy(ref: string): Promise<void> {
    const sandbox = await this.sandbox(ref);
    const volumes = new Set([blaxelVolumeName(ref), ...(sandbox?.spec.volumes?.map((v) => v.name) ?? [])]);
    if (sandbox) await this.forget(`/sandboxes/${ref}`);
    this.previewTokens.delete(ref);
    for (let tries = 0; await this.sandbox(ref) !== null; tries++) {
      if (tries === 150) throw new CtlError("CLOUD_HOST_STILL_THERE", `Blaxel is still deleting ${ref}; its volume is kept until it is gone`);
      await this.wait(2_000);
    }
    for (const v of volumes) await this.forget(`/volumes/${v}`);
  }

  async state(ref: string): Promise<CloudHostState | null> {
    const sandbox = await this.sandbox(ref);
    return sandbox === null ? null : stateOf(sandbox);
  }

  /** The sandbox of that name when Realm made it. One that is someone else's is not Realm's to take
   *  up, and a read that fails throws, so a sandbox that bills is never taken for none. */
  async findByName(name: string): Promise<FoundHost | null> {
    const sandbox = await this.sandbox(name);
    if (sandbox === null || !madeByRealm(sandbox.metadata.labels)) return null;
    return { providerRef: name, endpoint: await this.endpoint(name), state: stateOf(sandbox) };
  }

  /** Realm's sandboxes, and each volume Realm made whose sandbox is gone. A volume still attached is
   *  its sandbox's, and one without Realm's label is never listed, since the workspace can hold the
   *  person's own. Blaxel's list of volumes carries no labels, so each one left over is read. */
  async listMade(): Promise<MadeThing[]> {
    const [sandboxes, volumes] = await Promise.all([this.list<Sandbox>("/sandboxes"), this.list<Volume>("/volumes")]);
    const live = sandboxes.filter((s) => s.status !== "TERMINATED");
    const there = new Set(live.map((s) => s.metadata.name));
    const made: MadeThing[] = live.filter((s) => madeByRealm(s.metadata.labels)).map((s) => ({
      kind: "machine", name: s.metadata.name, ref: s.metadata.name, of: null,
      perHour: blaxelEstimate({ size: String(s.spec.runtime?.memory ?? ""), diskGb: 0 })?.runningPerHour ?? null, perMonth: null, consoleUrl: null,
    }));
    for (const listed of volumes) {
      const name = listed.metadata?.name;
      if (!name || listed.state?.attachedTo) continue;
      const of = name.endsWith("-home") ? name.slice(0, -"-home".length) : null;
      if (of !== null && there.has(of)) continue;
      const volume = await this.api("GET", `/volumes/${name}`).catch((e) => {
        if (e instanceof Missing) return null;
        throw e;
      }) as Volume | null;
      if (!volume || !madeByRealm(volume.metadata?.labels)) continue;
      // In MB, as Realm sends it.
      const mb = volume.spec?.size;
      made.push({ kind: "volume", name, ref: name, of, perHour: null, perMonth: typeof mb === "number" ? blaxelVolumePerMonth(mb / 1024) : null, consoleUrl: null });
    }
    return made;
  }

  async endpoint(ref: string): Promise<CloudHostEndpoint | null> {
    try {
      return previewEndpoint(await this.api("GET", `/sandboxes/${ref}/previews/${PREVIEW}`) as Preview);
    } catch (e) {
      if (e instanceof Missing) return null;
      throw e;
    }
  }

  /** Every preview Blaxel has on the sandbox, header values left behind. */
  async listPreviews(ref: string): Promise<ListedPreview[]> {
    let listed: Preview[] | null;
    try {
      listed = await this.api("GET", `/sandboxes/${ref}/previews`, undefined, false) as Preview[] | null;
    } catch (e) {
      if (e instanceof Missing) throw new CtlError("CLOUD_HOST_GONE", `Blaxel has no sandbox ${ref}`);
      throw e;
    }
    return (listed ?? []).map((p) => ({
      name: p.metadata?.name ?? "",
      port: typeof p.spec.port === "number" ? p.spec.port : null,
      url: p.spec.url ?? null,
      public: p.spec.public === true,
      expires: p.spec.expires ?? null,
      ttl: p.spec.ttl ?? null,
      headerNames: [...Object.keys(p.spec.requestHeaders ?? {}), ...Object.keys(p.spec.responseHeaders ?? {})],
    }));
  }

  /** Makes a preview. Blaxel's refusal (a prefix taken, a domain not verified, a quota) is passed on
   *  with every header value in it masked, since a value can be a credential: longest first, so one value
   *  inside another leaves nothing behind, and as JSON writes it too. */
  async addPreview(ref: string, name: string, preview: CloudPreviewInput): Promise<void> {
    try {
      await this.api("POST", `/sandboxes/${ref}/previews`, { metadata: { name }, spec: preview });
    } catch (e) {
      if (e instanceof Missing) throw new CtlError("CLOUD_HOST_GONE", `Blaxel has no sandbox ${ref}`);
      const values = [...Object.values(preview.requestHeaders ?? {}), ...Object.values(preview.responseHeaders ?? {})].filter((v) => v !== "")
        .flatMap((v) => [v, JSON.stringify(v).slice(1, -1)]).sort((a, b) => b.length - a.length);
      if (e instanceof CtlError) throw new CtlError(e.code, values.reduce((said, v) => said.split(v).join(KEPT_VALUE), e.message));
      throw e;
    }
  }

  async removePreview(ref: string, name: string): Promise<void> {
    await this.forget(`/sandboxes/${ref}/previews/${encodeURIComponent(name)}`);
  }

  /** A token for the private preview, sent as `X-Blaxel-Preview-Token`. Realm's own access token is the
   *  second lock behind it. */
  async previewToken(ref: string, expiresAt: Date): Promise<{ value: string; expiresAt: Date }> {
    const made = await this.api("POST", `/sandboxes/${ref}/previews/${PREVIEW}/tokens`, {
      metadata: { name: `realm-${expiresAt.getTime()}` },
      spec: { expiresAt: expiresAt.toISOString() },
    }) as PreviewToken;
    if (!made.spec.token) throw new CtlError("CLOUD_PROVIDER_FAILED", "Blaxel made a preview token with no value");
    const answered = new Date(made.spec.expiresAt ?? expiresAt);
    return { value: made.spec.token, expiresAt: Number.isNaN(answered.getTime()) ? expiresAt : answered };
  }

  /** The preview's lock, for every request the Mac sends the host: a token good for a day, made again
   *  once less than an hour of it is left, so a dial never carries one that ends mid-handshake, and
   *  made again when `renew` says the preview refused the one kept. */
  async accessHeaders(ref: string, renew = false): Promise<Record<string, string>> {
    let token = this.previewTokens.get(ref);
    if (renew || !token || token.expiresAt.getTime() - this.now() < PREVIEW_TOKEN_RENEW_MS) {
      token = await this.previewToken(ref, new Date(this.now() + PREVIEW_TOKEN_LIFE_MS));
      this.previewTokens.set(ref, token);
    }
    return { "X-Blaxel-Preview-Token": token.value };
  }

  /** The sandbox's own API (processes, files), reached through Blaxel with the user's sign-in. */
  async sandboxApi(ref: string, read?: Sandbox): Promise<SandboxApi> {
    const { url, headers } = await this.sandboxAt(ref, read);
    return new SandboxApi(url, headers, this.http);
  }

  /** Commands and file copies in the sandbox, through its own process and filesystem API, with the
   *  volume as each command's home. */
  async exec(ref: string): Promise<Shell> {
    const { url, headers } = await this.sandboxAt(ref);
    return blaxelShell(url, headers, this.http, BLAXEL_HOME);
  }

  estimate(spec: CloudHostSpec): CloudEstimate {
    const estimate = blaxelEstimate(spec);
    if (estimate === null) throw new CtlError("CLOUD_NO_PRICE", `${spec.size} is not a Blaxel memory size in MB`);
    return estimate;
  }

  private async sandboxAt(ref: string, read?: Sandbox): Promise<{ url: string; headers: Record<string, string> }> {
    const sandbox = read ?? await this.sandbox(ref);
    if (!sandbox?.metadata.url) throw new CtlError("CLOUD_HOST_GONE", `Blaxel has no sandbox ${ref}`);
    const { workspace, token } = await this.signIn();
    return { url: sandbox.metadata.url, headers: { authorization: `Bearer ${token}`, "x-blaxel-workspace": workspace } };
  }

  private async signIn(): Promise<BlaxelSignIn> {
    const s = await this.auth();
    if (s === null) throw new CtlError("CLOUD_SIGNED_OUT", "Not signed in to Blaxel. Run bl login.");
    return s;
  }

  /** Null once Blaxel has no such sandbox. A deleted one is still answered for a while after, as
   *  TERMINATED, and to Realm it is already gone. */
  private async sandbox(ref: string): Promise<Sandbox | null> {
    try {
      const sandbox = await this.api("GET", `/sandboxes/${ref}`) as Sandbox;
      return sandbox.status === "TERMINATED" ? null : sandbox;
    } catch (e) {
      if (e instanceof Missing) return null;
      throw e;
    }
  }

  /** Every item of a Blaxel list. Without a `Blaxel-Version` header Blaxel answers the whole list as an
   *  array; a page with a cursor is followed too, should it answer one. */
  private async list<T>(path: string): Promise<T[]> {
    const items: T[] = [];
    for (let cursor = ""; ;) {
      const page = await this.api("GET", cursor ? `${path}?cursor=${encodeURIComponent(cursor)}` : path) as T[] | { data?: T[]; meta?: { hasMore?: boolean; nextCursor?: string } } | null;
      if (page === null || Array.isArray(page)) return [...items, ...(page ?? [])];
      items.push(...(page.data ?? []));
      if (!page.meta?.hasMore || !page.meta.nextCursor) return items;
      cursor = page.meta.nextCursor;
    }
  }

  private async forget(path: string): Promise<void> {
    try {
      await this.api("DELETE", path);
    } catch (e) {
      if (!(e instanceof Missing)) throw e;
    }
  }

  /** `echo` false leaves Blaxel's answer out of a refusal, for a body holding variable values. */
  private async api(method: string, path: string, body?: unknown, echo = true): Promise<unknown> {
    const { workspace, token } = await this.signIn();
    return send(this.http, method, API, path, { authorization: `Bearer ${token}`, "x-blaxel-workspace": workspace }, body, echo);
  }
}

/**
 * A sandbox's in-sandbox API. From the Mac it is reached at the sandbox's URL with the user's sign-in;
 * on the host itself, the host runtime points it at the local one.
 */
export class SandboxApi {
  constructor(private base: string, private headers: Record<string, string>, private http: typeof fetch = fetch) {}

  /**
   * Holds the sandbox out of standby while a turn runs: a `sleep` that Blaxel keeps alive with no
   * timeout, so a turn is not frozen when the Mac sleeps. Realm serve itself never runs this way, or
   * the sandbox would bill around the clock.
   */
  async holdAwake(): Promise<void> {
    await this.call("POST", "/process", { name: KEEP_AWAKE, command: "sleep infinity", keepAlive: true, timeout: 0 });
  }

  /** Whether the sandbox's own API answers its process list within ten seconds. */
  async answers(): Promise<boolean> {
    try {
      return (await this.http(`${this.base}/process`, { method: "GET", headers: this.headers, signal: AbortSignal.timeout(10_000) })).ok;
    } catch {
      return false;
    }
  }

  /** Lets the sandbox go to standby again. Releasing one not held is fine. */
  async releaseAwake(): Promise<void> {
    try {
      await this.call("DELETE", `/process/${KEEP_AWAKE}/kill`);
    } catch (e) {
      if (!(e instanceof Missing)) throw e;
    }
  }

  private call(method: string, path: string, body?: unknown): Promise<unknown> {
    return send(this.http, method, this.base, path, this.headers, body);
  }
}

/** Tells Blaxel the sandbox is ready for standby, so it does not wait out the rest of the grace. */
export async function standbyReady(env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (env.BLAXEL_STANDBY_READY_FILE) await writeFile(env.BLAXEL_STANDBY_READY_FILE, "done");
}

/**
 * Blaxel's lifecycle signals, on the host: SIGUSR2 comes before standby, SIGTERM before delete. Both
 * release the keep-alive first, so a leaked one cannot hold the sandbox awake; before standby the
 * host flushes its database and ends the mirror stream, then says it is ready even when the flush
 * failed, and before delete it does the same and exits. Answers a function that takes the handlers
 * off again.
 */
export function onBlaxelLifecycle(
  keeper: Pick<SandboxApi, "releaseAwake">,
  hooks: { beforeStandby: () => Promise<void>; beforeDelete: () => Promise<void> },
  proc: Pick<NodeJS.Process, "on" | "off" | "exit"> = process,
  ready: () => Promise<void> = standbyReady,
): () => void {
  const settle = (p: Promise<void>) => p.catch(() => {});
  const standby = () => { void settle(keeper.releaseAwake()).then(() => settle(hooks.beforeStandby())).then(() => settle(ready())); };
  const terminate = () => { void settle(keeper.releaseAwake()).then(() => settle(hooks.beforeDelete())).then(() => proc.exit(0)); };
  proc.on("SIGUSR2", standby);
  proc.on("SIGTERM", terminate);
  return () => {
    proc.off("SIGUSR2", standby);
    proc.off("SIGTERM", terminate);
  };
}

/** Blaxel's PUT replaces a sandbox's whole network, and a proxy secret's value is write-only there and
 *  not kept by Realm, so a PUT could empty it. What a PUT leaving `network` out does is not documented,
 *  so a sandbox with proxy secrets is not changed at all. */
export function refuseOverProxySecrets(spec: CloudHostSpec): void {
  if (blaxelHasProxySecrets(BlaxelSandboxOptionsSchema.parse(spec.blaxel ?? {}).network)) {
    throw new CtlError("CLOUD_SPEC_FIXED", "This sandbox has proxy secrets, and Realm does not keep their values. Blaxel replaces its whole network on every change, so a change here could empty them. Make a new sandbox to change it.");
  }
}

/** The sandbox's network as Blaxel takes it, each part left out at its default. Secret values are
 *  there only at create, the one time Realm has them. */
function networkBody(n: BlaxelNetwork): SandboxNetworkBody | undefined {
  const egress = { ...(n.egressGateway && { gateway: n.egressGateway }), ...(n.egressMode && { mode: n.egressMode }) };
  const routing = n.routing.map((r) => ({
    destinations: r.destinations,
    ...(Object.keys(r.headers).length > 0 && { headers: r.headers }),
    ...(Object.keys(r.body).length > 0 && { body: r.body }),
    ...(r.secrets.length > 0 && { secrets: Object.fromEntries(r.secrets.map((s) => [s.name, s.value ?? ""])) }),
  }));
  const proxy = {
    ...(n.allowedDomains.length > 0 && { allowedDomains: n.allowedDomains }),
    ...(n.forbiddenDomains.length > 0 && { forbiddenDomains: n.forbiddenDomains }),
    ...(n.bypass.length > 0 && { bypass: n.bypass }),
    ...(routing.length > 0 && { routing }),
  };
  const body: SandboxNetworkBody = {
    ...(n.subnet && { subnet: n.subnet }),
    ...(Object.keys(egress).length > 0 && { egress }),
    ...(Object.keys(proxy).length > 0 && { proxy }),
    ...(n.firewall.length > 0 && { firewall: { rulesets: n.firewall } }),
  };
  return Object.keys(body).length > 0 ? body : undefined;
}

/** The sandbox's labels, Realm's own always among them, and its display name when it has one. */
function naming(o: BlaxelSandboxOptions): { labels: Record<string, string>; displayName?: string } {
  return { labels: { ...o.labels, ...LABELS }, ...(o.displayName && { displayName: o.displayName }) };
}

/** The sandbox's variables as Blaxel takes them, Realm's logging variable last, whatever the person
 *  listed. `missing` stands in for a value Realm does not have. */
function variables(o: BlaxelSandboxOptions, missing: string): { name: string; value: string; secret: boolean }[] {
  return [
    ...o.envs.filter((e) => !isRealmVariable(e.name)).map((e) => ({ name: e.name, value: e.value ?? missing, secret: e.secret })),
    { ...PROCESS_LOGGING_OFF, secret: false },
  ];
}

/** The person's variables with the ones Blaxel has that Realm never listed added. One Realm lists with
 *  no new value and Blaxel no longer has is left out, or its value would become the keep mark itself. */
function withTheirs(next: BlaxelSandboxOptions, was: BlaxelSandboxOptions, has: { name: string; secret: boolean }[]): BlaxelSandboxOptions {
  const known = new Set([...next.envs, ...was.envs].map((e) => e.name));
  const there = new Set(has.map((e) => e.name));
  return { ...next, envs: [...next.envs.filter((e) => e.value !== undefined || there.has(e.name)), ...has.filter((e) => !known.has(e.name))] };
}

/** Whether a change sets a value, or adds, removes or re-marks a variable. Realm's own is not the person's to change. */
export function variablesChanged(next: BlaxelSandboxOptions, was: BlaxelSandboxOptions): boolean {
  const listed = (o: BlaxelSandboxOptions) => JSON.stringify(o.envs.filter((e) => !isRealmVariable(e.name)).map(({ name, secret }) => ({ name, secret })));
  return next.envs.some((e) => e.value !== undefined) || listed(next) !== listed(was);
}

/** The volume Realm makes with a sandbox, as made and as every grow sends it again whole. */
function volumeBody(volume: string, spec: CloudHostSpec): { metadata: { name: string; labels: Record<string, string> }; spec: { size: number; region: string; template?: string } } {
  const template = BlaxelSandboxOptionsSchema.parse(spec.blaxel ?? {}).volumeTemplate;
  return { metadata: { name: volume, labels: LABELS }, spec: { size: spec.diskGb * 1024, region: spec.region, ...(template && { template }) } };
}

/** Blaxel deletes the sandbox when the first of these comes due. */
function expirationPolicies(o: BlaxelSandboxOptions): { type: string; value: string; action: "delete" }[] {
  const due: [string, string | null][] = [["ttl-max-age", o.maxAge], ["ttl-idle", o.idleDelete], ["date", o.deleteAt]];
  return due.filter((d): d is [string, string] => d[1] !== null).map(([type, value]) => ({ type, value, action: "delete" }));
}

type SandboxNetworkBody = {
  subnet?: string; egress?: { gateway?: string; mode?: string }; firewall?: { rulesets: string[] };
  proxy?: { allowedDomains?: string[]; forbiddenDomains?: string[]; bypass?: string[];
    routing?: { destinations: string[]; headers?: Record<string, string>; body?: Record<string, string>; secrets?: Record<string, string> }[] };
};

type SandboxBody = {
  metadata: { name: string; labels: Record<string, string>; displayName?: string; externalId?: string };
  spec: {
    region: string;
    vpc?: string;
    network?: SandboxNetworkBody;
    runtime: { image: string; memory: number; generation: "mk3"; ports: { name: string; target: number; protocol: string }[];
      envs?: { name: string; value: string; secret: boolean }[]; standbyGracePeriodSeconds?: number; terminationGracePeriodSeconds?: number;
      diskPercent?: number; extraArgs?: Record<string, "enabled"> };
    lifecycle?: { expirationPolicies?: ReturnType<typeof expirationPolicies>; terminatedRetention?: string };
    volumes: ({ name: string; mountPath: string; readOnly: false } | { name: string; mountPath: string; type: "ephemeral"; sizeMb: number })[];
  };
};

/** The sandbox as Realm made it, variables aside. An option left at Blaxel's default is not sent, so a
 *  sandbox made before Realm offered it is sent as it always was. */
function sandboxBody(name: string, spec: CloudHostSpec): SandboxBody {
  const o = BlaxelSandboxOptionsSchema.parse(spec.blaxel ?? {});
  const policies = expirationPolicies(o);
  const lifecycle = { ...(policies.length > 0 && { expirationPolicies: policies }), ...(o.terminatedRetention && { terminatedRetention: o.terminatedRetention }) };
  const network = networkBody(o.network);
  return {
    metadata: { name, ...naming(o), ...(o.externalId && { externalId: o.externalId }) },
    spec: {
      region: spec.region,
      ...(o.network.vpc && { vpc: o.network.vpc }),
      ...(network && { network }),
      runtime: {
        image: o.image, memory: Number(spec.size), generation: "mk3",
        ports: [
          { name: "realm", target: BLAXEL_REALM_PORT, protocol: "HTTP" },
          ...o.ports.map((p) => ({ name: `port-${p.target}`, target: p.target, protocol: p.protocol })),
        ],
        ...(o.standbyGraceSeconds > 0 && { standbyGracePeriodSeconds: o.standbyGraceSeconds }),
        ...(o.terminationGraceSeconds > 0 && { terminationGracePeriodSeconds: o.terminationGraceSeconds }),
        ...(o.diskPercent !== null && { diskPercent: o.diskPercent }),
        ...(o.kernel.length > 0 && { extraArgs: Object.fromEntries(o.kernel.map((k) => [k, "enabled" as const])) }),
      },
      ...(Object.keys(lifecycle).length > 0 && { lifecycle }),
      volumes: [
        { name: blaxelVolumeName(name), mountPath: BLAXEL_HOME, readOnly: false },
        ...(o.scratchGb !== null && o.scratchPath !== null ? [{ name: SCRATCH, mountPath: o.scratchPath, type: "ephemeral" as const, sizeMb: o.scratchGb * 1024 }] : []),
      ],
    },
  };
}

/** Where the preview answers. One Blaxel says is public is refused: anyone could reach realm serve. */
function previewEndpoint(preview: Preview): CloudHostEndpoint | null {
  if (preview.spec.public === true) throw new CtlError("CLOUD_PREVIEW_PUBLIC", "Blaxel says the sandbox's preview is public, so Realm will not use it");
  return preview.spec.url ? { kind: "preview", url: preview.spec.url } : null;
}

const madeByRealm = (labels: Record<string, string> | null | undefined) => labels?.["made-by"] === LABELS["made-by"];

/** Blaxel's refusal of a volume over the plan's limit in plain words, with its own message, which names
 *  the size it refused. Any other failure is passed on as it was. */
function overPlanLimit(e: unknown): never {
  if (e instanceof Refused && e.answer.code === "REQUEST_EXCEEDS_LIMIT") {
    const said = typeof e.answer.message === "string" ? ` (Blaxel says: ${e.answer.message})` : "";
    throw new CtlError("CLOUD_OVER_LIMIT", `Blaxel's plan does not allow a volume that size${said}. Pick a smaller volume, or raise the plan's limit in Blaxel.`);
  }
  throw e;
}

/** Blaxel's refusal, with its answer read as JSON when it is, so a caller can tell one refusal from another. */
class Refused extends CtlError {
  constructor(message: string, readonly answer: { code?: unknown; message?: unknown }) {
    super("CLOUD_PROVIDER_FAILED", message);
  }
}

/** A JSON request to Blaxel. A 404 throws `Missing`, so callers can tell "not there" from a failure. A
 *  redirect is refused, never followed: a PUT can carry variable values. */
async function send(http: typeof fetch, method: string, base: string, path: string, headers: Record<string, string>, body?: unknown, echo = true): Promise<unknown> {
  const res = await http(`${base}${path}`, {
    method,
    headers: body === undefined ? headers : { ...headers, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  if (res.type === "opaqueredirect" || (res.status >= 300 && res.status < 400)) {
    throw new CtlError("CLOUD_PROVIDER_FAILED", `Blaxel answered ${method} ${path} with a redirect (${res.status}), which Realm does not follow`);
  }
  const text = await res.text();
  if (res.status === 404) throw new Missing(`${method} ${path}`);
  if (!res.ok) throw new Refused(`Blaxel refused ${method} ${path}: ${res.status}${echo ? ` ${text.slice(0, 300)}` : ""}`, answerOf(text));
  if (text === "") return null;
  try {
    return JSON.parse(text);
  } catch {
    // JSON.parse's own message quotes the text, which can hold a variable's value.
    throw new CtlError("CLOUD_PROVIDER_FAILED", `Blaxel answered ${method} ${path} with something that is not JSON`);
  }
}

function answerOf(text: string): { code?: unknown; message?: unknown } {
  try {
    const answer: unknown = JSON.parse(text);
    return typeof answer === "object" && answer !== null ? answer as { code?: unknown; message?: unknown } : {};
  } catch {
    return {};
  }
}
