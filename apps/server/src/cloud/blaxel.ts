import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { CloudAccount, CloudEstimate, CloudHostEndpoint, CloudHostSpec, CloudHostState } from "@realm/contracts";
import { CtlError } from "../ctl/errors";
import type { CloudProvider, CreatedHost } from "./provider";

/** The Blaxel workspace and bearer token the user's sign-in gives, or null when nobody is signed in. */
export type BlaxelSignIn = { workspace: string; token: string };
export type BlaxelAuth = () => Promise<BlaxelSignIn | null>;

/** Runs `bl <args>` and hands back its stdout. */
export type Bl = (args: string[]) => Promise<string>;

export const bl: Bl = (args) => new Promise((resolve, reject) => {
  execFile("bl", [...args, "--skip-version-warning"], { timeout: 60_000 }, (err, stdout, stderr) => {
    if ((err as NodeJS.ErrnoException | null)?.code === "ENOENT") {
      reject(new CtlError("CLOUD_SIGNED_OUT", "The Blaxel CLI is not installed. Install it, then run bl login."));
    } else if (err) {
      reject(new CtlError("CLOUD_PROVIDER_FAILED", String(stderr).trim() || err.message));
    } else {
      resolve(stdout);
    }
  });
});

/**
 * The user's own Blaxel sign-in: `BL_API_KEY` and `BL_WORKSPACE` when both are set, else whatever `bl`
 * is signed in to. Realm never opens ~/.blaxel itself; `bl workspaces` names the current workspace and
 * `bl token` hands over its token, refreshing it the way bl always does.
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
/** Where the volume is mounted: the host's home, so REALM_HOME, worktrees, caches and agent sign-ins
 *  outlive standby and a crash (the sandbox's own filesystem is a RAM overlay). */
export const BLAXEL_HOME = "/home/realm";
const PREVIEW = "realm";
const KEEP_AWAKE = "realm-keep-awake";
const IMAGE = "blaxel/base-image:latest";
const LABELS = { "made-by": "realm" };

/** The volume made with each sandbox. One per sandbox, attachable only at create. */
export const blaxelVolumeName = (sandbox: string) => `${sandbox}-home`;

const STATES: Record<string, CloudHostState> = {
  UPLOADING: "creating", UPLOADED: "creating", BUILDING: "creating", BUILT: "creating", DEPLOYING: "creating",
  DEPLOYED: "running", STANDBY: "paused", DEACTIVATING: "pausing", DEACTIVATED: "paused",
  DELETING: "destroying", TERMINATED: "destroying", FAILED: "failed",
};

/** Blaxel list prices, USD (blaxel.ai/pricing, Dec 4 2026). Compute is billed per GB of memory per
 *  active second, CPU scaling with it; standby compute is free, its memory snapshot is not. */
const PER_GB_SECOND = 0.0000115;
const VOLUME_PER_GB_MONTH = 0.12;
const SNAPSHOT_PER_GB_MONTH = 0.20;

type Sandbox = { metadata: { name: string; url?: string }; spec: { volumes?: { name: string }[] | null }; status?: string };
type Preview = { spec: { url?: string } };
type PreviewToken = { spec: { token?: string; expiresAt?: string } };

/** A 404 from Blaxel: the thing asked about is not there. */
class Missing extends Error {}

/**
 * Blaxel sandboxes through the user's own sign-in. A host is a sandbox on Blaxel's base image with one
 * volume mounted as its home and a private preview in front of realm serve. Blaxel puts it on standby
 * by itself ~15 s after the last connection and wakes it on the next request, so there is nothing to
 * start or stop. Realm sets no expiry or idle-delete policy on it and never changes its envs (on Mark 3
 * that restarts the sandbox): it stays until the user removes it.
 */
export class BlaxelProvider implements CloudProvider {
  readonly id = "blaxel" as const;
  readonly pauseKind = "standby" as const;

  constructor(private auth: BlaxelAuth, private http: typeof fetch = fetch, private wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {}

  async connect(): Promise<CloudAccount> {
    return { provider: "blaxel", label: (await this.signIn()).workspace, regions: ["us-pdx-1", "us-was-1", "eu-lon-1", "eu-fra-1"] };
  }

  /** Makes the volume, then the sandbox with it mounted, then the private preview. When a later step
   *  fails, the earlier ones are deleted again, so a failed create leaves nothing billing. */
  async create(name: string, spec: CloudHostSpec): Promise<CreatedHost> {
    const volume = blaxelVolumeName(name);
    await this.api("POST", "/volumes", {
      metadata: { name: volume, labels: LABELS },
      spec: { size: spec.diskGb * 1024, region: spec.region },
    });
    try {
      await this.api("POST", "/sandboxes", {
        metadata: { name, labels: LABELS },
        spec: {
          region: spec.region,
          runtime: { image: IMAGE, memory: Number(spec.size), generation: "mk3", ports: [{ name: "realm", target: BLAXEL_REALM_PORT, protocol: "HTTP" }] },
          volumes: [{ name: volume, mountPath: BLAXEL_HOME, readOnly: false }],
        },
      });
    } catch (e) {
      await this.forget(`/volumes/${volume}`);
      throw e;
    }
    try {
      const preview = await this.api("POST", `/sandboxes/${name}/previews`, { metadata: { name: PREVIEW }, spec: { port: BLAXEL_REALM_PORT, public: false } }) as Preview;
      return { providerRef: name, endpoint: previewEndpoint(preview) };
    } catch (e) {
      await this.destroy(name);
      throw e;
    }
  }

  async start(_ref: string): Promise<void> {}

  async pause(_ref: string): Promise<void> {}

  /** Deletes the sandbox, waits up to five minutes for Blaxel to stop listing it (a volume cannot go
   *  while attached), then deletes its volume. */
  async destroy(ref: string): Promise<void> {
    const sandbox = await this.sandbox(ref);
    const volumes = sandbox?.spec.volumes?.map((v) => v.name) ?? [blaxelVolumeName(ref)];
    if (sandbox) await this.forget(`/sandboxes/${ref}`);
    for (let tries = 0; await this.sandbox(ref) !== null; tries++) {
      if (tries === 150) throw new CtlError("CLOUD_HOST_STILL_THERE", `Blaxel is still deleting ${ref}; its volume is kept until it is gone`);
      await this.wait(2_000);
    }
    for (const v of volumes) await this.forget(`/volumes/${v}`);
  }

  async state(ref: string): Promise<CloudHostState | null> {
    const sandbox = await this.sandbox(ref);
    return sandbox === null ? null : STATES[sandbox.status ?? ""] ?? "unknown";
  }

  async endpoint(ref: string): Promise<CloudHostEndpoint | null> {
    try {
      return previewEndpoint(await this.api("GET", `/sandboxes/${ref}/previews/${PREVIEW}`) as Preview);
    } catch (e) {
      if (e instanceof Missing) return null;
      throw e;
    }
  }

  /** A token for the private preview, sent as `X-Blaxel-Preview-Token`. Realm's own access token is the
   *  second lock behind it. */
  async previewToken(ref: string, expiresAt: Date): Promise<{ value: string; expiresAt: Date }> {
    const made = await this.api("POST", `/sandboxes/${ref}/previews/${PREVIEW}/tokens`, {
      metadata: { name: `realm-${expiresAt.getTime()}` },
      spec: { expiresAt: expiresAt.toISOString() },
    }) as PreviewToken;
    if (!made.spec.token) throw new CtlError("CLOUD_PROVIDER_FAILED", "Blaxel made a preview token with no value");
    return { value: made.spec.token, expiresAt: new Date(made.spec.expiresAt ?? expiresAt) };
  }

  /** The preview's lock, for every request the Mac sends the host: a token good for a day. */
  async accessHeaders(ref: string): Promise<Record<string, string>> {
    const token = await this.previewToken(ref, new Date(Date.now() + 86_400_000));
    return { "X-Blaxel-Preview-Token": token.value };
  }

  /** The sandbox's own API (processes, files), reached through Blaxel with the user's sign-in. */
  async sandboxApi(ref: string): Promise<SandboxApi> {
    const sandbox = await this.sandbox(ref);
    if (!sandbox?.metadata.url) throw new CtlError("CLOUD_HOST_GONE", `Blaxel has no sandbox ${ref}`);
    const { workspace, token } = await this.signIn();
    return new SandboxApi(sandbox.metadata.url, { authorization: `Bearer ${token}`, "x-blaxel-workspace": workspace }, this.http);
  }

  estimate(spec: CloudHostSpec): CloudEstimate {
    const memoryGb = Number(spec.size) / 1024;
    if (!(memoryGb > 0)) throw new CtlError("CLOUD_NO_PRICE", `${spec.size} is not a Blaxel memory size in MB`);
    return {
      runningPerHour: round(PER_GB_SECOND * 3600 * memoryGb),
      pausedPerMonth: round(VOLUME_PER_GB_MONTH * spec.diskGb + SNAPSHOT_PER_GB_MONTH * memoryGb),
      source: "Blaxel list price, Dec 2026",
    };
  }

  private async signIn(): Promise<BlaxelSignIn> {
    const s = await this.auth();
    if (s === null) throw new CtlError("CLOUD_SIGNED_OUT", "Not signed in to Blaxel. Run bl login.");
    return s;
  }

  private async sandbox(ref: string): Promise<Sandbox | null> {
    try {
      return await this.api("GET", `/sandboxes/${ref}`) as Sandbox;
    } catch (e) {
      if (e instanceof Missing) return null;
      throw e;
    }
  }

  /** DELETE, where already gone counts as done. */
  private async forget(path: string): Promise<void> {
    try {
      await this.api("DELETE", path);
    } catch (e) {
      if (!(e instanceof Missing)) throw e;
    }
  }

  private async api(method: string, path: string, body?: unknown): Promise<unknown> {
    const { workspace, token } = await this.signIn();
    const res = await this.http(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, "x-blaxel-workspace": workspace, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return answer(res, `${method} ${path}`);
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

  /** Lets the sandbox go to standby again. Releasing one not held is fine. */
  async releaseAwake(): Promise<void> {
    try {
      await this.call("DELETE", `/process/${KEEP_AWAKE}/kill`);
    } catch (e) {
      if (!(e instanceof Missing)) throw e;
    }
  }

  private async call(method: string, path: string, body?: unknown): Promise<unknown> {
    const res = await this.http(`${this.base}${path}`, {
      method,
      headers: { ...this.headers, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return answer(res, `${method} ${path}`);
  }
}

/**
 * Blaxel's lifecycle signals, on the host: SIGUSR2 comes before standby, SIGTERM before delete. Both
 * release the keep-alive first, so a leaked one cannot hold the sandbox awake; before standby the
 * host flushes its database and ends the mirror stream, and before delete it does the same and exits.
 * Answers a function that takes the handlers off again.
 */
export function onBlaxelLifecycle(
  keeper: Pick<SandboxApi, "releaseAwake">,
  hooks: { beforeStandby: () => Promise<void>; beforeDelete: () => Promise<void> },
  proc: Pick<NodeJS.Process, "on" | "off" | "exit"> = process,
): () => void {
  const settle = (p: Promise<void>) => p.catch(() => {});
  const standby = () => { void settle(keeper.releaseAwake()).then(() => settle(hooks.beforeStandby())); };
  const terminate = () => { void settle(keeper.releaseAwake()).then(() => settle(hooks.beforeDelete())).then(() => proc.exit(0)); };
  proc.on("SIGUSR2", standby);
  proc.on("SIGTERM", terminate);
  return () => {
    proc.off("SIGUSR2", standby);
    proc.off("SIGTERM", terminate);
  };
}

function previewEndpoint(preview: Preview): CloudHostEndpoint | null {
  return preview.spec.url ? { kind: "preview", url: preview.spec.url } : null;
}

async function answer(res: Response, what: string): Promise<unknown> {
  const text = await res.text();
  if (res.status === 404) throw new Missing(what);
  if (!res.ok) throw new CtlError("CLOUD_PROVIDER_FAILED", `Blaxel refused ${what}: ${res.status} ${text.slice(0, 300)}`);
  return text === "" ? null : JSON.parse(text);
}

const round = (n: number) => Math.round(n * 10_000) / 10_000;
