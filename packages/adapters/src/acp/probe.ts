import { acpSessionConfig } from "@realm/contracts";
import { JsonRpcCallError, StdioJsonRpc, isRpcTimeout, withTimeout } from "../jsonrpc/stdio";
import { execProbe } from "../probe-children";
import { spawnTarget } from "../spawn-target";

/** `execProbe` through what this OS needs to start `bin` (an npm `.cmd` on Windows goes via cmd.exe). */
const run = (bin: string, args: string[], o: { timeout: number; env?: NodeJS.ProcessEnv }) => {
  const t = spawnTarget(bin, args, { env: o.env });
  return execProbe(t.command, t.args, { ...o, ...t.options });
};

/**
 * Whether a probe's child died rather than answered: killed by a signal (a binary macOS refuses to run
 * dies of SIGKILL, "Code Signature Invalid") or by the probe's own timeout. A missing binary or a
 * non-zero exit is an answer; this is a CLI that cannot be asked, and asking again soon costs a crash.
 */
export function probeCrashed(e: unknown): boolean {
  const err = e as { signal?: unknown; killed?: unknown } | null;
  return Boolean(err && (err.signal || err.killed === true));
}

/**
 * Checks an ACP agent CLI is runnable.
 *
 * `loggedIn` is deliberately `null`: neither Cursor nor Gemini exposes a trustworthy offline login check.
 * `cursor-agent status` was observed printing "Login successful" and "unable to fetch user details" in the same
 * breath, and Gemini's credentials file can exist for a tier that no longer accepts sessions. Auth failures
 * surface at `session/new` and AcpAdapter turns them into an actionable error event.
 */
export async function probeAcp(
  bin: string,
  versionArgs: string[] = ["--version"],
  env?: Record<string, string>,
): Promise<{ available: boolean; version: string | null; loggedIn: boolean | null; reason: string | null; crashed?: boolean }> {
  try {
    // The spec's `env` is applied here as well as at `start`, because for some CLIs it is what makes
    // `--version` answerable at all: openhands prints a seven-line ASCII banner ahead of the number
    // unless OPENHANDS_SUPPRESS_BANNER is set, and the first line of that is what would be reported
    // as the version.
    const { stdout } = await run(bin, versionArgs, { timeout: 5000, env: env ? { ...process.env, ...env } : undefined });
    const version = stdout.trim().split("\n")[0]?.trim() || null;
    return { available: true, version, loggedIn: null, reason: "unknown until a session starts" };
  } catch (e) {
    return { available: false, version: null, loggedIn: null, reason: (e as Error).message, ...(probeCrashed(e) ? { crashed: true } : {}) };
  }
}

/** `session/new` reaches the network (Cursor signs in and spins up session services); shorter than the
 *  adapter's 30s session budget because a probe is advisory — `null` is always an acceptable answer. */
const LIST_MODELS_TIMEOUT_MS = 20_000;

/**
 * Fetches the live model catalog by doing the one thing ACP offers: opening a real (throwaway) session
 * and reading `models.availableModels` off the answer. There is no lighter call — `initialize` carries
 * no catalog, and there is no `model/list` in the protocol. `null` on any failure: the picker falls
 * back to its static rows and the probe still reports availability.
 */
export async function fetchAcpModels(
  opts: { bin: string; args: string[]; cwd: string; env?: Record<string, string>; timeoutMs?: number },
): Promise<{ id: string; label: string }[] | null> {
  const catalog = await fetchAcpCatalog(opts);
  return catalog && "models" in catalog ? catalog.models : null;
}

type AcpCatalog = { models: { id: string; label: string }[] | null; currentModelId: string | null; efforts: { id: string; label: string }[]; defaultEffort: string | null };

/**
 * Everything the throwaway session says about what an agent can be put on: its models (null where it
 * lists none, as `fetchAcpModels` answers) and the one it says it is on, and its reasoning levels off a
 * `thought_level` option, with the one it starts on — one `session/new`, read once.
 *
 * A child that exits before it answers `initialize` answers with its exit code instead: Hermes without
 * its ACP add-on prints the fix and exits 1. Every other failure — a timeout, an error reply, a
 * `session/new` that fails — is null, because none of them says the server cannot start.
 */
export async function fetchAcpCatalog(
  opts: { bin: string; args: string[]; cwd: string; env?: Record<string, string>; timeoutMs?: number },
): Promise<AcpCatalog | { acpExitCode: number } | null> {
  const ms = opts.timeoutMs ?? LIST_MODELS_TIMEOUT_MS;
  let rpc: StdioJsonRpc | null = null;
  let initialized = false;
  let exitCode = null as number | null;
  try {
    const transport = new StdioJsonRpc({
      command: opts.bin,
      args: opts.args,
      cwd: opts.cwd,
      env: opts.env,
      // A throwaway: once it has answered, nothing it started — Hermes starts the MCP servers in its
      // own config at boot — is worth keeping, and none of it may outlive the probe under launchd.
      ownGroup: true,
      probe: true,
      onNotification: () => {},
      // The probe declares no capabilities and prompts nothing, so any server request is one it cannot
      // honour; answering (rather than ignoring) keeps the child from wedging on an unanswered frame.
      onServerRequest: (r) => transport.respondError(r.id, -32601, "not supported by the model probe"),
      onStderr: () => {},
      onExit: ({ code, disposed }) => { if (!disposed) exitCode = code; },
    });
    rpc = transport;
    await withTimeout(rpc.request("initialize", {
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false },
    }), ms, `${opts.bin} did not answer initialize within ${ms}ms`);
    initialized = true;
    const session = await withTimeout(rpc.request("session/new", { cwd: opts.cwd, mcpServers: [] }), ms,
      `${opts.bin} did not answer session/new within ${ms}ms`);
    // Whichever shape the agent speaks: `configOptions` first (opencode reports its catalog ONLY
    // there, so reading `models` alone finds nothing and the picker silently shows one dead row),
    // falling back to the deprecated `models`. Same normalizer the adapter boots with, so the ids the
    // picker offers are exactly the ids a session start will transmit.
    const cfg = acpSessionConfig(session);
    return { models: cfg.models.length > 0 ? [...cfg.models] : null, currentModelId: cfg.currentModelId, efforts: cfg.efforts, defaultEffort: cfg.currentEffort };
  } catch (e) {
    if (!initialized && exitCode !== null && !isRpcTimeout(e) && !(e instanceof JsonRpcCallError)) return { acpExitCode: exitCode };
    return null;
  } finally {
    await rpc?.dispose().catch(() => {});
  }
}
