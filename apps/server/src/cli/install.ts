import { spawn, type ChildProcess } from "node:child_process";
import { killTree, spawnTarget } from "@realm/adapters";
import { CodexDownloadError, type CodexDownloader } from "./codex-download";
import {
  AGENT_INSTALL_ROUTES, installCommand, newId, updateCommand, updatePlan,
  type AgentKind, type CliJobEnd, type CliJobOutput, type CliJobStart, type InstallProvenance, type InstallRoute,
} from "@realm/contracts";

export type InstallAction = "install" | "update";

/** A command in both the forms this feature needs at once: the string the user reads before clicking,
 *  and the argv Realm spawns. They are produced together so the second can never be something other
 *  than the first — the whole promise of showing a command is that it is the one that runs. */
export type CommandSpec =
  | { display: string; file: string; args: string[] }
  /** Codex fetched by Realm itself (`codex-download.ts`): no process, so `display` is words, not a command. */
  | { display: string; download: "codex" };

/**
 * The shell used for install routes that are a pipeline (`curl … | bash`), and nothing else.
 *
 * Deliberately `-c` alone: NOT `-l` and NOT `-i`. A login/interactive shell re-runs the user's rc
 * files, can block on a prompt, and would give the child a PATH assembled by a second, different
 * mechanism than the one the server was started with. The server already inherits the merged login
 * PATH from the desktop main (see login-shell-path.ts), so a plain `-c` shell — which exists only to
 * interpret the pipe — is the smallest thing that can run these commands.
 */
const PIPELINE_SHELL = "/bin/bash";

/**
 * Turn a route into something runnable, or null when Realm must not run anything.
 *
 * npm and brew are argv-shaped and get no shell at all: a package name never reaches a command line
 * where quoting or globbing could reinterpret it. Only the vendor script routes need a shell, and
 * only because the command the vendor publishes is a pipeline.
 */
export function commandSpec(route: InstallRoute | null, action: InstallAction, latest: string | null, platform: string = process.platform): CommandSpec | null {
  const display = action === "install" ? installCommand(route) : updateCommand(route, latest ?? "");
  if (!route || !display) return null;
  if (route.method === "download") return { display, download: "codex" };
  if (route.method === "npm") {
    const pkg = action === "install" ? route.pkg : `${route.pkg}@${latest}`;
    return { display, file: "npm", args: ["install", "-g", pkg] };
  }
  if (route.method === "brew") {
    return { display, file: "brew", args: [action === "install" ? "install" : "upgrade", route.formula] };
  }
  // Also argv-shaped, and `uv tool install` for BOTH actions — it is idempotent over an already
  // installed tool, so an update is an install at a pinned version rather than a separate verb.
  if (route.method === "uv") {
    const pkg = action === "install" ? route.pkg : `${route.pkg}==${latest}`;
    const python = route.python ? ["--python", route.python] : [];
    return { display, file: "uv", args: ["tool", "install", ...python, pkg] };
  }
  // A vendor's own updater is argv-shaped too, and gets no shell for the same reason npm does not:
  // there is nothing here to interpret. Every command in the SELF_UPDATE table is a binary and a
  // subcommand, compiled in — never user input — so splitting on whitespace is the whole parse.
  // `install` cannot reach this branch: `installCommand` answers null for a self-updater (you
  // cannot run `claude update` before there is a claude), so the guard above already returned.
  if (route.method === "self") {
    const [file, ...args] = route.command.split(/\s+/);
    return file ? { display, file, args } : null;
  }
  // A vendor's `curl … | bash` is a POSIX pipeline, and Windows has no bash to hand it to.
  if (platform === "win32") return null;
  return { display, file: PIPELINE_SHELL, args: ["-c", route.command] };
}

/** The spec for INSTALLING `kind`, resolved through the route table. Null when it has no route. */
export function specFor(kind: AgentKind, action: InstallAction, latest: string | null, route: InstallRoute | null = AGENT_INSTALL_ROUTES[kind]): CommandSpec | null {
  return commandSpec(route, action, latest);
}

/**
 * The spec for UPDATING `kind` on a machine where it was installed by `provenance`.
 *
 * Not `specFor(kind, "update", …)`, and the difference is the whole bug this exists to close: the
 * install route is how a CLI GETS here, and for five kinds it is not how it updates. fx installs by
 * vendor script and updates with `fx upgrade`; a script route has no update command at all, so the
 * status row offered "Update" (correctly — `updatePlan` prefers the vendor's own updater) and the
 * click came back "no update command for acp:fx". codex and claude failed the same way in the other
 * direction: their npm route produced a command, so the button worked and ran `npm install -g`
 * against a Homebrew or native install — the second copy on PATH that `updatePlan` exists to avoid.
 *
 * Resolving both sides through `updatePlan` is what makes the string the user read before clicking
 * the string that runs.
 */
export function updateSpecFor(kind: AgentKind, provenance: InstallProvenance, latest: string | null): CommandSpec | null {
  return commandSpec(updatePlan(AGENT_INSTALL_ROUTES[kind], provenance, kind), "update", latest);
}

/** A package manager on a cold cache is slow; a package manager waiting for something is forever.
 *  Ten minutes is past the first and well short of the second. */
const RUN_TIMEOUT_MS = 10 * 60 * 1000;

/** Installer output is meant to be read, not archived. Past this many bytes the job keeps running
 *  and stops narrating, so a runaway build log cannot flood the socket or the renderer's state. */
const MAX_OUTPUT_BYTES = 256 * 1024;

/**
 * Runs one install or update command, streaming what it says.
 *
 * Every guard here answers "what if this is the wrong command, or the right one misbehaves":
 *
 *  - **stdin is closed.** A package manager that decides to ask something gets EOF and fails fast,
 *    rather than blocking forever on a TTY that a background child process does not have.
 *  - **One job per kind.** A second click while npm is mid-install would race two writers into the
 *    same global prefix.
 *  - **Colour off.** The renderer shows this text in a plain block; ANSI escapes would render as
 *    punctuation. NO_COLOR and FORCE_COLOR=0 are the two spellings npm and brew respectively honour.
 *  - **No npm notices.** npm ends an install by telling the reader to run `npm install -g npm@…` in
 *    a terminal; in a setup that promises none, that line is noise at best and an instruction at worst.
 *  - **A re-probe afterwards, always** — including after a failure, because a failed install can
 *    still have changed the machine, and the UI must show what is there rather than what was asked
 *    for.
 */
export class CliInstaller {
  private jobs = new Map<AgentKind, { id: string; child?: ChildProcess; abort?: AbortController }>();

  constructor(private readonly d: {
    onOutput: (e: CliJobOutput) => void;
    onDone: (e: CliJobEnd) => void;
    /** Re-runs the probe and version check with their caches bypassed. */
    afterRun: () => Promise<unknown>;
    spawnImpl?: typeof spawn;
    /** Runs the `download` spec. Absent, such a spec fails as a job rather than spawning anything. */
    download?: CodexDownloader;
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
  }) {}

  /** True while a command is running for this kind. */
  running(kind: AgentKind): boolean {
    return this.jobs.has(kind);
  }

  /**
   * Start `spec` for `kind`. The returned job carries the exact command that is now running, so a
   * caller that showed the user one string and got a different one back would be able to tell.
   *
   * Throws rather than queuing when a job for this kind is already running: a second run is a
   * double-click, and answering it with "already running" is the truth.
   */
  start(kind: AgentKind, action: InstallAction, spec: CommandSpec): CliJobStart {
    if (this.jobs.has(kind)) throw new Error(`${kind} is already installing`);
    const id = newId();
    if ("download" in spec) return this.startDownload(kind, action, spec, id);
    const spawnImpl = this.d.spawnImpl ?? spawn;
    const env = { ...(this.d.env ?? process.env), NO_COLOR: "1", FORCE_COLOR: "0", npm_config_update_notifier: "false", npm_config_fund: "false" };
    // `npm` and `uv` are `.cmd` files on Windows, which only cmd.exe can start (spawn-target.ts).
    const target = spawnTarget(spec.file, spec.args, { env });
    const child = spawnImpl(target.command, target.args, {
      env,
      stdio: ["ignore", "pipe", "pipe"],
      shell: false,
      ...target.options,
    });
    this.jobs.set(kind, { id, child });

    let sent = 0;
    let truncated = false;
    const emit = (chunk: string): void => {
      if (truncated) return;
      if (sent + chunk.length > MAX_OUTPUT_BYTES) {
        truncated = true;
        this.d.onOutput({ id, kind, chunk: "\n… output truncated; the command is still running.\n" });
        return;
      }
      sent += chunk.length;
      this.d.onOutput({ id, kind, chunk });
    };
    // stderr is merged into the same stream because a package manager's progress, warnings and
    // errors are one narrative and splitting them loses the order the user needs to read them in.
    child.stdout?.on("data", (b: Buffer) => emit(b.toString()));
    child.stderr?.on("data", (b: Buffer) => emit(b.toString()));

    const timer = setTimeout(() => killTree(child, "SIGTERM"), this.d.timeoutMs ?? RUN_TIMEOUT_MS);
    let settled = false;
    const finish = (end: Omit<CliJobEnd, "id" | "kind">): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      this.jobs.delete(kind);
      // The re-probe is awaited before the done event so a client that refetches on `done` reads the
      // new truth, not the cache the install just invalidated.
      void this.d.afterRun().catch(() => {}).then(() => this.d.onDone({ id, kind, ...end }));
    };
    // "error" fires instead of "close" when the binary itself is missing (no npm, no brew) — the one
    // failure a user is most likely to hit, and the one with the most useful message.
    child.on("error", (e: Error) => finish({ ok: false, code: null, error: e.message }));
    child.on("close", (code) => finish({ ok: code === 0, code, error: code === 0 ? null : `exited with code ${code ?? "unknown"}` }));
    return { id, kind, action, command: spec.display };
  }

  /** The in-process download: the same job, output, timeout and re-probe as a spawned command. */
  private startDownload(kind: AgentKind, action: InstallAction, spec: CommandSpec, id: string): CliJobStart {
    const abort = new AbortController();
    this.jobs.set(kind, { id, abort });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; abort.abort(); }, this.d.timeoutMs ?? RUN_TIMEOUT_MS);
    const say = (chunk: string): void => { if (!abort.signal.aborted) this.d.onOutput({ id, kind, chunk }); };
    const job = this.d.download ? this.d.download.install(abort.signal, say) : Promise.reject(new Error("no downloader"));
    void job.then(
      () => ({ ok: true, code: 0, error: null }),
      (e: unknown) => ({
        ok: false, code: null,
        error: timedOut ? "Downloading Codex took too long, so Realm stopped it. Try again."
          : abort.signal.aborted ? "Stopped before Codex finished downloading."
          : e instanceof CodexDownloadError ? e.message : "Codex didn't install. Try again.",
      }),
    ).then((end) => {
      clearTimeout(timer);
      if (this.jobs.get(kind)?.id === id) this.jobs.delete(kind);
      return this.d.afterRun().catch(() => {}).then(() => this.d.onDone({ id, kind, ...end }));
    });
    return { id, kind, action, command: spec.display };
  }

  /** Stop everything on shutdown; a package manager outliving the app would keep writing to a global
   *  prefix with nobody watching. */
  disposeAll(): void {
    for (const { child, abort } of this.jobs.values()) {
      if (child) killTree(child, "SIGTERM");
      abort?.abort();
    }
    this.jobs.clear();
  }
}
