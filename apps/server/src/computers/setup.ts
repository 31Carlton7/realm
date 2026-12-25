import type { ComputerSetup, SetupState, SetupStep, SetupStepId } from "@realm/contracts";
import { connect } from "../ctl/client";
import { CtlError } from "../ctl/errors";
import { shellQuote } from "../ctl/commands";
import type { Shell, ShellResult } from "./driver";
import type { TunnelManager } from "./tunnels";
import { claudePackage, installFileName, placeFile, placeInstallFile, type Placed, type ServerInstall } from "./install-file";
import { loggedShell } from "./log";

/**
 * Bring-up (SPEC 2): one runner for every computer. Each step's state, times and error are kept in
 * `computer_setup_steps` as it goes, and every change is emitted, so the Add modal can be closed and
 * opened again. Every step is safe to run twice, which is what Try again relies on: it runs the step
 * it is given and every one after it.
 */

/** The steps of a computer Realm makes, and of one the person already has. */
export const SETUP_STEPS: Record<"machine" | "attach", SetupStepId[]> = {
  machine: ["create", "wait", "connect", "install", "claude", "packages", "start", "token", "check"],
  attach: ["connect", "add-key", "install", "claude", "packages", "start", "token", "check"],
};

export const STEP_TIMEOUT_MS: Record<SetupStepId, number> = {
  create: 180_000, wait: 180_000, connect: 30_000, "add-key": 15_000, install: 360_000,
  claude: 360_000, packages: 240_000, start: 60_000, token: 15_000, check: 30_000,
};

/** Where realm serve listens on the computer's own 127.0.0.1, unless setup already chose a port. */
export const REMOTE_PORT = 8787;

/** A step that failed, with what to do about it. */
export class SetupError extends Error {
  constructor(message: string, readonly fix: string | null = null) { super(message); }
}

export interface SetupStore {
  setup(hostId: string): ComputerSetup;
  /** Marks `steps` waiting, clearing what an earlier run left on them, and the run setting up. */
  begin(hostId: string, steps: SetupStepId[]): void;
  step(hostId: string, step: SetupStepId, row: Omit<SetupStep, "step">): void;
  setState(hostId: string, state: SetupState): void;
  facts(hostId: string): { os: string | null; arch: string | null; remotePort: number | null };
  setFacts(hostId: string, facts: { os?: string; arch?: string; remotePort?: number }): void;
}

export interface SetupDeps {
  store: SetupStore;
  /** A Shell on the computer as Realm logs in to it, opened once a step needs one. */
  shell(hostId: string): Promise<Shell>;
  /** Create and Wait, from the computer's driver. */
  machine?: {
    create(hostId: string, signal: AbortSignal): Promise<void>;
    wait(hostId: string, signal: AbortSignal): Promise<void>;
  };
  /** The public line of the computer's own key, for Add key. */
  publicKey(hostId: string): Promise<string>;
  install: {
    version: string;
    files: ServerInstall;
    /** Where the tarball and claude are fetched from, when not the public address and npm. */
    base?: string;
    registry?: string;
    cacheDir?: string;
    fetch?: typeof fetch;
  };
  /** Keeps the computer's access token, which nothing else sees. */
  saveToken(hostId: string, token: string): Promise<void>;
  /** Reaches realm serve there through the tunnel and answers its version. */
  check(hostId: string, signal: AbortSignal): Promise<{ version: string }>;
  emit(setup: ComputerSetup): void;
  /** Text for the computer's log, which redacts it: every command the run's Shell ends goes here too. */
  log?(hostId: string, text: string): void;
  timeouts?: Partial<Record<SetupStepId, number>>;
  now?(): number;
}

/** What a run learns as it goes, read back from the row when a retry starts past the step that learned it. */
type Run = {
  hostId: string;
  signal: AbortSignal;
  shell: () => Promise<Shell>;
  arch: () => string;
  home: () => Promise<string>;
  /** The claude package's download, started beside the tarball's and awaited by the Claude step. */
  pending: { claude: Promise<Placed> | null; stop: AbortController };
};

const LINUX_ARCH: Record<string, string> = { x86_64: "x64", amd64: "x64", aarch64: "arm64", arm64: "arm64" };
const MIN_FREE_KB = 5 * 1024 * 1024;

/** What `connect` runs: OS and machine, distro, uid, free space at home, libc, and whether systemd runs. */
const PROBE = 'uname -sm; echo ---; cat /etc/os-release 2>/dev/null; echo ---; id -u; echo ---; df -Pk "$HOME" | tail -1; echo ---; ldd --version 2>&1 | head -1; echo ---; command -v systemctl || true';

const realm = '"$HOME/.realm/app/current/bin/realm"';
const tokenName = (hostId: string) => `mac-${hostId}`;
const lastLines = (text: string, n: number) => text.trim().split("\n").slice(-n).join("\n");

/** A command that has to exit 0, else the step fails saying `what`, with the command's stderr. */
async function must(shell: Shell, cmd: string, signal: AbortSignal, what: string, fix: string | null = null): Promise<ShellResult> {
  const r = await shell.run(cmd, { signal });
  if (r.code !== 0) throw new SetupError(`${what}: ${lastLines(r.stderr, 4) || `exit ${r.code}`}`, fix);
  return r;
}

export class SetupRunner {
  private readonly running = new Map<string, Promise<void>>();

  constructor(private readonly d: SetupDeps) {}

  /** Starts setup from `from`, or the first step, unless one is already running for the computer.
   *  Answers the steps as they stand once it has started. */
  start(hostId: string, kind: "machine" | "attach", from?: SetupStepId): ComputerSetup {
    if (!this.running.has(hostId)) {
      const steps = SETUP_STEPS[kind];
      const at = from === undefined ? 0 : steps.indexOf(from);
      if (at < 0) throw new CtlError("USAGE", `a ${kind === "machine" ? "computer Realm makes" : "computer you have"} has no ${from} step`);
      this.d.store.begin(hostId, steps.slice(at));
      const done = this.run(hostId, steps.slice(at)).finally(() => this.running.delete(hostId));
      this.running.set(hostId, done);
      this.emit(hostId);
    }
    return this.d.store.setup(hostId);
  }

  /** Resolves when the computer's current run has ended. */
  async settled(hostId: string): Promise<void> {
    await this.running.get(hostId);
  }

  private emit(hostId: string): void {
    this.d.emit(this.d.store.setup(hostId));
  }

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  private async run(hostId: string, steps: SetupStepId[]): Promise<void> {
    const { d } = this;
    const opened: { shell: Promise<Shell> | null; home: Promise<string> | null } = { shell: null, home: null };
    const ctx: Omit<Run, "signal"> = {
      hostId,
      pending: { claude: null, stop: new AbortController() },
      shell: () => (opened.shell ??= d.shell(hostId).then((s) => (d.log ? loggedShell(s, (text) => d.log!(hostId, text)) : s))),
      arch: () => {
        const arch = d.store.facts(hostId).arch;
        if (!arch) throw new SetupError("Realm does not know this computer's processor yet", "Try again from Connect.");
        return arch;
      },
      home: () => (opened.home ??= ctx.shell().then(async (s) => (await s.run('printf %s "$HOME"')).stdout)),
    };
    try {
      for (const step of steps) {
        const startedAt = this.now();
        d.store.step(hostId, step, { state: "running", startedAt, endedAt: null, error: null, fix: null });
        this.emit(hostId);
        try {
          const detail = await this.timed(step, (signal) => STEPS[step](d, { ...ctx, signal }));
          d.log?.(hostId, `${step}: done${detail ? `, ${detail}` : ""}`);
          d.store.step(hostId, step, { state: "done", startedAt, endedAt: this.now(), error: null, fix: null });
        } catch (e) {
          const error = e instanceof Error ? e.message : String(e);
          const fix = e instanceof SetupError ? e.fix : null;
          d.log?.(hostId, `${step}: failed: ${error}`);
          d.store.step(hostId, step, { state: "failed", startedAt, endedAt: this.now(), error, fix });
          // Claude alone failing still leaves a computer Codex runs on; it has its own Try again.
          if (step !== "claude") {
            d.store.setState(hostId, "failed");
            return;
          }
        } finally {
          this.emit(hostId);
        }
      }
      d.store.setState(hostId, "ready");
    } finally {
      // A claude download started by Install never outlives its run, or it could race the next one.
      ctx.pending.stop.abort();
      await ctx.pending.claude?.catch(() => {});
      await (await opened.shell?.catch(() => null))?.close();
      this.emit(hostId);
    }
  }

  /** Runs one step, failing it when its time is up whether or not it listens to the signal. */
  private async timed(step: SetupStepId, body: (signal: AbortSignal) => Promise<string | void>): Promise<string | void> {
    const ms = this.d.timeouts?.[step] ?? STEP_TIMEOUT_MS[step];
    const ac = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        ac.abort();
        reject(new SetupError(`Took longer than ${Math.round(ms / 1000)} s`, "Try again."));
      }, ms);
    });
    try {
      return await Promise.race([body(ac.signal), timeout]);
    } finally {
      clearTimeout(timer);
    }
  }
}

type StepBody = (d: SetupDeps, run: Run) => Promise<string | void>;

const STEPS: Record<SetupStepId, StepBody> = {
  async create(d, run) {
    if (!d.machine) throw new SetupError("Realm cannot make this kind of computer yet");
    await d.machine.create(run.hostId, run.signal);
  },

  async wait(d, run) {
    if (!d.machine) throw new SetupError("Realm cannot start this kind of computer yet");
    await d.machine.wait(run.hostId, run.signal);
  },

  async connect(d, run) {
    let r: ShellResult;
    try {
      r = await (await run.shell()).run(PROBE, { signal: run.signal });
    } catch (e) {
      if (e instanceof CtlError && e.code === "HOST_IDENTITY_CHANGED") {
        throw new SetupError("This computer's identity changed, so Realm will not log in to it", "Check with whoever runs it, then trust the new key in Edit.");
      }
      if (e instanceof CtlError && e.code === "HOST_UNREACHABLE" && /Permission denied/.test(e.message)) {
        throw new SetupError("The computer refused Realm's login", "Check that Realm's key is in ~/.ssh/authorized_keys there.");
      }
      throw e;
    }
    if (r.code !== 0) throw new SetupError(`Could not read what the computer runs: ${lastLines(r.stderr, 4) || `exit ${r.code}`}`);
    const [uname = "", osRelease = "", , df = "", libc = "", systemctl = ""] = r.stdout.split("---\n").map((s) => s.trim());
    const [kernel, machine = ""] = uname.split(/\s+/);
    if (kernel === "Darwin") throw new SetupError("This Realm cannot set up another Mac yet");
    if (kernel !== "Linux") throw new SetupError(`Realm runs on Linux and macOS, not ${kernel || "this system"}`);
    const arch = LINUX_ARCH[machine];
    if (!arch) throw new SetupError(`Realm runs on 64-bit Intel or Arm, not ${machine}`);
    const id = /^ID="?([^"\n]+)"?$/m.exec(osRelease)?.[1] ?? "";
    if (id === "alpine" || /musl/i.test(libc)) throw new SetupError("This Linux uses musl, and Realm needs glibc", "Use Debian, Ubuntu or another glibc Linux.");
    if (!systemctl) throw new SetupError("This Linux has no systemd, which Realm runs as a service under");
    const freeKb = Number(df.split(/\s+/)[3]);
    if (Number.isFinite(freeKb) && freeKb < MIN_FREE_KB) {
      throw new SetupError(`Only ${(freeKb / 1024 / 1024).toFixed(1)} GB is free in the home folder, and Realm needs 5 GB`, "Free some space there, then Try again.");
    }
    d.store.setFacts(run.hostId, { os: "linux", arch });
    return `${id || "linux"} ${arch}`;
  },

  async "add-key"(d, run) {
    const line = shellQuote((await d.publicKey(run.hostId)).trim());
    const file = "~/.ssh/authorized_keys";
    const cmd = `umask 077 && mkdir -p ~/.ssh && touch ${file} && { grep -qxF ${line} ${file} || printf '%s\\n' ${line} >> ${file}; }`;
    const r = await (await run.shell()).run(cmd, { signal: run.signal });
    if (r.code !== 0) throw new SetupError(`Could not write ${file}: ${lastLines(r.stderr, 2) || `exit ${r.code}`}`);
  },

  async install(d, run) {
    const shell = await run.shell();
    const arch = run.arch();
    const home = await run.home();
    const { version } = d.install;
    const placeVia = (dest: string) => ({
      dest, cacheDir: d.install.cacheDir, fetch: d.install.fetch, timeoutMs: STEP_TIMEOUT_MS.install, signal: run.signal,
      run: async (script: string) => (await shell.run(script, { signal: run.signal })).code,
      upload: (local: string, remote: string) => shell.put(local, remote, { signal: run.signal }),
    });
    // claude is fetched beside the tarball, so a first setup waits for the larger of the two only.
    await must(shell, `mkdir -p ${shellQuote(`${home}/.realm/download`)}`, run.signal, "Could not make a folder for the download");
    run.pending.claude = placeClaude(d, shell, arch, home, run.pending.stop.signal);
    run.pending.claude.catch(() => {});

    const dir = `${home}/.realm/app/${version}`;
    if ((await shell.run(`test -x ${shellQuote(`${dir}/bin/realm`)}`, { signal: run.signal })).code !== 0) {
      const name = installFileName(version, arch);
      const sha256 = d.install.files.sha256[name];
      if (!sha256) throw new SetupError(`This build of Realm has no checksum for ${name}, so it cannot install Realm there`);
      const dest = `${home}/.realm/download/${name}`;
      const placed = await placeInstallFile({ ...placeVia(dest), version, arch, sha256, base: d.install.base });
      d.log?.(run.hostId, `install: ${placed.via === "computer" ? "the computer downloaded it" : `uploaded from this Mac's ${placed.from === "cache" ? "cache" : "download"}`}`);
      await must(shell, unpack(dest, dir), run.signal, "Could not unpack Realm there", "If the disk is full, free some space, then Try again.");
    }
    await must(shell, `ln -sfn ${shellQuote(dir)} ${shellQuote(`${home}/.realm/app/current`)}`, run.signal, "Could not point Realm at this version");
    return `Realm ${version}`;
  },

  async claude(d, run) {
    const shell = await run.shell();
    const placing = run.pending.claude ?? placeClaude(d, shell, run.arch(), await run.home(), run.signal);
    run.pending.claude = null;
    const placed = await placing;
    const r = await must(shell, '"$HOME/.realm/bin/claude" --version', run.signal, "claude was installed but does not run");
    d.log?.(run.hostId, `claude: ${placed.via === "computer" ? "the computer downloaded it" : "uploaded from this Mac"}`);
    return r.stdout.trim();
  },

  async packages(_d, run) {
    const script = [
      "command -v git >/dev/null 2>&1 && [ -d /etc/ssl/certs ] && exit 0",
      'if [ "$(id -u)" = 0 ]; then s=; elif sudo -n true 2>/dev/null; then s="sudo -n"; else echo "no passwordless sudo" >&2; exit 3; fi',
      "if command -v apt-get >/dev/null 2>&1; then $s env DEBIAN_FRONTEND=noninteractive apt-get update -q && $s env DEBIAN_FRONTEND=noninteractive apt-get install -y -q --no-install-recommends git ca-certificates",
      "elif command -v dnf >/dev/null 2>&1; then $s dnf install -y -q git ca-certificates",
      "elif command -v pacman >/dev/null 2>&1; then $s pacman -S --noconfirm --needed git ca-certificates",
      'else echo "no apt-get, dnf or pacman" >&2; exit 3; fi',
    ].join("\n");
    await must(await run.shell(), script, run.signal, "Realm needs git and ca-certificates", "Run `sudo apt install git ca-certificates` there, then Try again.");
  },

  async start(d, run) {
    const shell = await run.shell();
    const port = d.store.facts(run.hostId).remotePort ?? REMOTE_PORT;
    // The unit keeps this PATH, so the server finds the claude the Claude step linked into ~/.realm/bin.
    const install = await shell.run(`PATH="$HOME/.realm/bin:$PATH" ${realm} service install --listen 127.0.0.1:${port} --json`, { signal: run.signal });
    const said = parseJson<{ linger?: string; error?: { message: string } }>(install.stdout);
    if (install.code !== 0 || !said || said.error) {
      const log = await shell.run("journalctl --user -u realm.service -n 20 --no-pager 2>&1", { signal: run.signal });
      throw new SetupError(`Realm's service did not start: ${said?.error?.message ?? (lastLines(install.stderr, 4) || `exit ${install.code}`)}\n${log.stdout.trim()}`);
    }
    if (said.linger !== "on") {
      throw new SetupError("Linger is off, so Realm would stop when you log out there", 'Run `sudo loginctl enable-linger "$USER"` there, then Try again.');
    }
    d.store.setFacts(run.hostId, { remotePort: port });
    const up = await shell.run(`for _ in $(seq 30); do ${realm} status --json >/dev/null 2>&1 && exit 0; sleep 1; done; exit 1`, { signal: run.signal });
    if (up.code !== 0) {
      const log = await shell.run("journalctl --user -u realm.service -n 20 --no-pager 2>&1", { signal: run.signal });
      throw new SetupError(`Realm's service started but does not answer\n${log.stdout.trim()}`);
    }
    return `listening on 127.0.0.1:${port}`;
  },

  async token(d, run) {
    const name = shellQuote(tokenName(run.hostId));
    // The token is read from stdout once and never logged: an error says only what stderr said.
    const r = await (await run.shell()).run(`${realm} token revoke ${name} >/dev/null 2>&1; ${realm} token create ${name} --json`, { signal: run.signal });
    const token = parseJson<{ token?: unknown }>(r.stdout)?.token;
    if (r.code !== 0 || typeof token !== "string" || !token) {
      throw new SetupError(`Realm on that computer did not answer${r.stderr.trim() ? `: ${lastLines(r.stderr, 2)}` : ""}`);
    }
    await d.saveToken(run.hostId, token);
  },

  async check(d, run) {
    const { version } = await d.check(run.hostId, run.signal);
    if (version !== d.install.version) throw new SetupError(`Realm there is ${version}, and this Mac's is ${d.install.version}`, "Try again from Install Realm.");
    return `Realm ${version} answers`;
  },
};

function parseJson<T>(stdout: string): T | null {
  try { return JSON.parse(stdout.trim().split("\n").pop() ?? "") as T; } catch { return null; }
}

/** sh that unpacks a downloaded tarball into `dir`, replacing what is there only once it is whole. */
export function unpack(file: string, dir: string): string {
  const [f, d, part] = [shellQuote(file), shellQuote(dir), shellQuote(`${dir}.part`)];
  return `rm -rf ${part} && mkdir -p ${part} && tar -xzf ${f} -C ${part} --strip-components=1 && rm -rf ${d} && mv ${part} ${d} && rm -f ${f} || { rm -rf ${part}; exit 1; }`;
}

/** Fetches the pinned claude package onto the computer, checks its SHA-512, unpacks it into
 *  ~/.realm/claude/<version> and links ~/.realm/bin/claude to it. Nothing is linked when the check fails. */
async function placeClaude(d: SetupDeps, shell: Shell, arch: string, home: string, stop: AbortSignal): Promise<Placed> {
  const pkg = claudePackage(arch, d.install.files, d.install.registry);
  const signal = AbortSignal.any([stop, AbortSignal.timeout(STEP_TIMEOUT_MS.claude)]);
  const dir = `${home}/.realm/claude/${pkg.version}`;
  const link = `mkdir -p ${shellQuote(`${home}/.realm/bin`)} && ln -sfn ${shellQuote(`${dir}/claude`)} ${shellQuote(`${home}/.realm/bin/claude`)}`;
  if ((await shell.run(`test -x ${shellQuote(`${dir}/claude`)}`, { signal })).code === 0) {
    await must(shell, link, signal, "Could not link claude");
    return { via: "computer" };
  }
  const dest = `${home}/.realm/download/${pkg.name}`;
  await must(shell, `mkdir -p ${shellQuote(`${home}/.realm/download`)}`, signal, "Could not make a folder for the download");
  const placed = await placeFile({
    url: pkg.url, name: pkg.name, hash: pkg.sha512, digest: "sha512", dest,
    cacheDir: d.install.cacheDir, fetch: d.install.fetch, timeoutMs: STEP_TIMEOUT_MS.claude, signal,
    run: async (script) => (await shell.run(script, { signal })).code,
    upload: (local, remote) => shell.put(local, remote, { signal }),
  });
  await must(shell, `${unpack(dest, dir)} && ${link}`, signal, "Could not unpack claude there");
  return placed;
}

/** Check's call: `system.info` from realm serve on the computer, through its tunnel, with its token. */
export async function systemInfoThrough(tunnels: TunnelManager, hostId: string, token: string): Promise<{ version: string }> {
  const client = await tunnels.dialThrough(hostId, (port) => connect({ kind: "url", url: `ws://127.0.0.1:${port}`, token, ca: null, allowPlaintext: false }));
  try {
    return await client.call<{ version: string }>("system.info");
  } finally {
    client.close();
  }
}
