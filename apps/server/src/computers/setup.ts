import { COMPUTER_IDLE_STOP_KEY, DAEMON_PROTOCOL, realmFit, type ComputerRealm, type ComputerSetup, type SetupState, type SetupStep, type SetupStepId } from "@realm/contracts";
import { rmSync } from "node:fs";
import { isIP, isIPv6 } from "node:net";
import { classifyAddress, globalV6, SANDBOX_GRANT_FILE } from "../access/listen";
import { PROCESS_LOGGING_OFF } from "../cloud/blaxel";
import { connect } from "../ctl/client";
import { CtlError } from "../ctl/errors";
import { shellQuote } from "../ctl/commands";
import type { Shell, ShellResult } from "./driver";
import { macHostsOn } from "./drivers";
import { macShortfall } from "./existing";
import type { TunnelManager } from "./tunnels";
import { claudePackage, digestOf, installFileName, macAppFileName, macAppUrl, placeFile, placeInstallFile, type Placed, type ServerInstall } from "./install-file";
import { loggedShell } from "./log";

/**
 * Bring-up (SPEC 2): one runner for every computer. Each step's state, times and error are kept in
 * `computer_setup_steps` as it goes, and every change is emitted, so the Add modal can be closed and
 * opened again. Every step is safe to run twice, which is what Try again relies on: it runs the step
 * it is given and every one after it.
 */

export type SetupKind = "machine" | "attach" | "update";

/** The steps of a computer Realm makes, of one the person already has, and of an update to this Mac's
 *  version (SPEC 2.2). An update's `rollback` runs only when its Start or Check fails. */
export const SETUP_STEPS: Record<SetupKind, SetupStepId[]> = {
  machine: ["create", "wait", "connect", "install", "claude", "packages", "start", "token", "check"],
  attach: ["connect", "add-key", "install", "claude", "packages", "start", "token", "check"],
  update: ["install", "claude", "idle", "start", "check", "rollback"],
};

export const STEP_TIMEOUT_MS: Record<SetupStepId, number> = {
  create: 180_000, wait: 180_000, connect: 30_000, "add-key": 15_000, install: 360_000,
  claude: 360_000, packages: 240_000, idle: 24 * 60 * 60_000, start: 60_000, token: 15_000, check: 30_000, rollback: 90_000,
};

/** How often an update waiting for idle asks the computer again. */
export const IDLE_POLL_MS = 30_000;

/** Where realm serve listens on the computer's own 127.0.0.1, unless setup already chose a port. */
export const REMOTE_PORT = 8787;

/** Connect's error for a computer whose host key is not the pinned one. */
export const IDENTITY_CHANGED = "This computer's identity changed, so Realm will not log in to it";

/** A step that failed, with what to do about it. */
export class SetupError extends Error {
  constructor(message: string, readonly fix: string | null = null) { super(message); }
}

export interface SetupStore {
  setup(hostId: string): ComputerSetup;
  /** Marks `steps` waiting, clearing what an earlier run left on them, and the run setting up. A run
   *  from its first step is a new run, so it clears every step an earlier one left. */
  begin(hostId: string, steps: SetupStepId[], fresh: boolean): void;
  step(hostId: string, step: SetupStepId, row: Omit<SetupStep, "step">): void;
  setState(hostId: string, state: SetupState): void;
  facts(hostId: string): { os: string | null; arch: string | null; remotePort: number | null };
  setFacts(hostId: string, facts: { os?: string; arch?: string; remotePort?: number }): void;
}

export interface SetupDeps {
  store: SetupStore;
  /** A Shell on the computer as Realm logs in to it, opened once a step needs one. */
  shell(hostId: string): Promise<Shell>;
  /** Whether the computer is a sandbox reached through its provider's exec API (Blaxel), where realm
   *  serve runs as a named process, not a systemd service. */
  sandbox?(hostId: string): boolean;
  /** Create and Wait, from the computer's driver. Wait answers how it came by the host keys it pinned. */
  machine?: {
    create(hostId: string, signal: AbortSignal): Promise<void>;
    wait(hostId: string, signal: AbortSignal): Promise<string | void>;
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
    /** Zips this Mac's Realm.app, which is this version, and answers the zip, which Install removes: what
     *  another Mac gets in place of the release's. Absent when this Mac runs no Realm.app. */
    macApp?: (signal: AbortSignal) => Promise<string>;
  };
  /** Keeps the computer's access token, which nothing else sees. */
  saveToken(hostId: string, token: string): Promise<void>;
  /** Reaches realm serve there through the tunnel and answers its version and protocol. */
  check(hostId: string, signal: AbortSignal): Promise<{ version: string; protocol: number }>;
  /** Whether a turn is running or waiting on someone there, or a run is going: what an update waits out. */
  busy?(hostId: string, signal: AbortSignal): Promise<boolean>;
  idlePollMs?: number;
  /** Gives realm serve there the computer's stop-when-idle minutes (SPEC 5.4), for a driver that stops
   *  it from inside: the minutes written, null for never. Undefined for a driver that does not. */
  idleStop?(hostId: string, signal: AbortSignal): Promise<number | null | undefined>;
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
  /** An update links the claude it installs in Start, not Claude, so turns still running there keep theirs. */
  updating: boolean;
  sandbox: boolean;
  /** Whether Connect read another Mac. */
  mac: () => boolean;
  /** The version `current` pointed at before Start moved it, and what ~/.realm/bin/claude pointed at
   *  ("" for nothing), which Rollback goes back to. */
  switched: { from: string | null; claude: string | null };
};

const LINUX_ARCH: Record<string, string> = { x86_64: "x64", amd64: "x64", aarch64: "arm64", arm64: "arm64" };
const MIN_FREE_KB = 5 * 1024 * 1024;

/** What `connect` runs: OS and machine, distro, uid, free space at home, libc, and whether systemd runs. */
const PROBE = 'uname -sm; echo ---; cat /etc/os-release 2>/dev/null; echo ---; id -u; echo ---; df -Pk "$HOME" | tail -1; echo ---; ldd --version 2>&1 | head -1; echo ---; command -v systemctl || true';

/** What `connect` runs on a Mac once `uname -sm` says Darwin: macOS version, free space at home, who is
 *  logged in at the screen, FileVault, the auto-login user, power settings and the Command Line Tools.
 *  Each is read-only and needs no sudo; one that is missing or refused prints nothing Realm reads, and
 *  that fact is not known. */
export const MAC_PROBE = [
  "sw_vers -productVersion 2>/dev/null",
  'df -Pk "$HOME" 2>/dev/null | tail -1',
  "stat -f %Su /dev/console 2>/dev/null",
  "fdesetup status 2>/dev/null",
  "defaults read /Library/Preferences/com.apple.loginwindow autoLoginUser 2>&1",
  "pmset -g 2>/dev/null",
  "xcode-select -p 2>&1",
].join("; echo ---; ") + "; true";

/** What MAC_PROBE read, each fact null when Realm could not tell. */
export type MacFacts = {
  version: string | null;
  freeKb: number | null;
  /** Who is logged in at the screen: "" for nobody. */
  atScreen: string | null;
  fileVault: boolean | null;
  autoLogin: boolean | null;
  /** Minutes idle before it sleeps: 0 for never. */
  sleepMinutes: number | null;
  commandLineTools: boolean | null;
};

export function readMac(stdout: string): MacFacts {
  const [version = "", df = "", atScreen = "", fileVault = "", autoLogin = "", pmset = "", xcode = ""] = stdout.split("---\n").map((p) => p.trim());
  const freeKb = Number(df.split(/\s+/)[3]);
  const sleep = /^\s*SleepDisabled\s+1\s*$/m.test(pmset) ? 0 : Number(/^\s*sleep\s+(\d+)/m.exec(pmset)?.[1] ?? NaN);
  return {
    version: /^\d+(\.\d+)*$/.test(version) ? version : null,
    freeKb: df && Number.isFinite(freeKb) ? freeKb : null,
    // The login window owns the console as root while nobody is logged in.
    atScreen: !atScreen ? null : ["root", "loginwindow", "_mbsetupuser"].includes(atScreen) ? "" : atScreen,
    fileVault: /FileVault is On/.test(fileVault) ? true : /FileVault is Off/.test(fileVault) ? false : null,
    autoLogin: /Could not find key|does not exist/.test(autoLogin) ? false : /^[^\s:]+$/.test(autoLogin) ? true : null,
    sleepMinutes: Number.isFinite(sleep) ? sleep : null,
    commandLineTools: xcode.startsWith("/") ? true : /unable to get active developer directory/.test(xcode) ? false : null,
  };
}

/** What a person should know about a Mac Realm can run on, one sentence each: what happens to them. */
export function macWarnings(mac: MacFacts): string[] {
  const unknown = ([
    [mac.version, "its macOS version"], [mac.freeKb, "its free space"], [mac.atScreen, "who is logged in at its screen"],
    [mac.fileVault, "whether FileVault is on"], [mac.autoLogin, "whether anyone logs in automatically"], [mac.sleepMinutes, "when it sleeps"],
  ] as const).filter(([fact]) => fact === null).map(([, what]) => what);
  return [
    mac.atScreen === "" && "Nobody is logged in at this Mac's screen, and Realm runs there only while someone is.",
    mac.fileVault && "FileVault is on, so after a restart this Mac cannot be reached until someone unlocks it at its screen.",
    mac.autoLogin === false && "Nobody logs in to this Mac automatically, so after a restart Realm does not run there until someone logs in at its screen.",
    mac.sleepMinutes && `This Mac sleeps after ${mac.sleepMinutes} idle minutes, and Realm cannot reach it while it sleeps. Set it never to sleep in System Settings, Energy.`,
    unknown.length > 0 && `Realm could not read ${unknown.join(", ")} there.`,
  ].filter((w): w is string => typeof w === "string");
}

const realm = '"$HOME/.realm/app/current/bin/realm"';
/** Realm on another Mac: the app's own `realm`, on a home of its own, so a Realm the person runs there
 *  keeps its database, its port and its launchd agent. */
const MAC_HOME = "$HOME/.realm/home";
const MAC_APP = "Realm.app";
const MAC_REALM = `${MAC_APP}/Contents/Resources/bin/realm`;
const realmFor = (run: Run) => (run.mac() ? `REALM_HOME="${MAC_HOME}" "$HOME/.realm/app/current/${MAC_REALM}"` : realm);
/** Where a Mac's free port is looked for from: past realm serve's own default, which a Realm the person
 *  runs there may hold. Asked by connecting: `lsof` shows only the user's own processes. */
const MAC_FIRST_PORT = REMOTE_PORT + 1;
const FREE_MAC_PORT = `p=${MAC_FIRST_PORT}; while nc -z -G 2 127.0.0.1 "$p" >/dev/null 2>&1; do p=$((p + 1)); done; printf %s "$p"`;
/** realm serve's process in a sandbox, which a dial that fails asks after. */
export const SERVE_PROCESS = "realm-serve";
/** sh that prints the sandbox's own address: the first `hostname -I` gives, else the first non-loopback
 *  local address the kernel lists, for an image without `hostname`. */
const OWN_ADDRESS = `a=$(hostname -I 2>/dev/null | cut -d' ' -f1); [ -n "$a" ] || a=$(awk '/32 host/ { print f } { f = $2 }' /proc/net/fib_trie 2>/dev/null | grep -v '^127[.]' | head -1); printf %s "$a"`;
/** sh that writes its stdin to the sandbox grant in realm serve's home, readable only by its owner. */
const WRITE_GRANT = `umask 077 && h="\${REALM_HOME:-$HOME/Realm}" && mkdir -p "$h" && cat > "$h/${SANDBOX_GRANT_FILE}.part" && mv -f "$h/${SANDBOX_GRANT_FILE}.part" "$h/${SANDBOX_GRANT_FILE}"`;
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
  private readonly closing = new AbortController();

  constructor(private readonly d: SetupDeps) {}

  /** Starts setup from `from`, or the first step, unless one is already running for the computer.
   *  Answers the steps as they stand once it has started. Trying again from a step goes on with the
   *  run on record, so an update is tried again as an update, with its wait for idle and its rollback.
   *  An update that went back is tried again from its first step, since Rollback undid the ones before. */
  start(hostId: string, kind: SetupKind, from?: SetupStepId): ComputerSetup {
    if (!this.running.has(hostId)) {
      const steps = SETUP_STEPS[kind];
      if (from === "rollback" || (from !== undefined && !steps.includes(from))) throw new CtlError("USAGE", `${KIND_NAME[kind]} has no ${from} step`);
      const at = from === undefined || (kind === "update" && this.d.store.setup(hostId).state === "rolled-back") ? 0 : steps.indexOf(from);
      if (at > 0) {
        const wasUpdate = this.d.store.setup(hostId).steps.some((s) => s.step === "idle");
        if (wasUpdate && kind !== "update") throw new CtlError("USAGE", "The last run on this computer was an update, so try it again with computers.update");
        if (!wasUpdate && kind === "update") throw new CtlError("USAGE", "No update has run on this computer, so start one from its first step");
      }
      this.d.store.begin(hostId, steps.slice(at), at === 0);
      const done = this.run(hostId, kind, steps.slice(at)).finally(() => this.running.delete(hostId));
      this.running.set(hostId, done);
      this.emit(hostId);
    }
    return this.d.store.setup(hostId);
  }

  /** Asks Realm on the computer its version and protocol, and how it fits this Mac's. A set-up computer
   *  that is older is marked `needs-update`, and one marked so that has caught up `ready` again. One
   *  whose update was rolled back keeps saying so until it is updated. */
  async version(hostId: string): Promise<ComputerRealm> {
    const there = await this.d.check(hostId, AbortSignal.timeout(STEP_TIMEOUT_MS.check));
    const fit = realmFit(there, { version: this.d.install.version, protocol: DAEMON_PROTOCOL });
    const state = this.d.store.setup(hostId).state;
    if (!this.running.has(hostId)) {
      if (fit === "older" && state === "ready") this.d.store.setState(hostId, "needs-update");
      if (fit !== "older" && state === "needs-update") this.d.store.setState(hostId, "ready");
      if (this.d.store.setup(hostId).state !== state) this.emit(hostId);
    }
    return { ...there, fit };
  }

  /** Resolves when the computer's current run has ended. */
  async settled(hostId: string): Promise<void> {
    await this.running.get(hostId);
  }

  /** Stops every run still going and resolves once each has written its last row, so the caller can
   *  close the database after it. A step cut short here fails, and Try again picks it up. */
  async close(): Promise<void> {
    this.closing.abort();
    await Promise.all(this.running.values());
  }

  private emit(hostId: string): void {
    this.d.emit(this.d.store.setup(hostId));
  }

  private now(): number {
    return this.d.now?.() ?? Date.now();
  }

  private async run(hostId: string, kind: SetupKind, steps: SetupStepId[]): Promise<void> {
    const { d } = this;
    const opened: { shell: Promise<Shell> | null; home: Promise<string> | null } = { shell: null, home: null };
    const ctx: Omit<Run, "signal"> = {
      hostId,
      pending: { claude: null, stop: new AbortController() },
      updating: kind === "update",
      sandbox: d.sandbox?.(hostId) ?? false,
      mac: () => d.store.facts(hostId).os === "macos",
      switched: { from: null, claude: null },
      shell: () => (opened.shell ??= d.shell(hostId).then((s) => (d.log ? loggedShell(s, (text) => d.log!(hostId, text)) : s))),
      arch: () => {
        const arch = d.store.facts(hostId).arch;
        if (!arch) throw new SetupError("Realm does not know this computer's processor yet", "Try again from Connect.");
        return arch;
      },
      home: () => (opened.home ??= ctx.shell().then(async (s) => (await s.run('printf %s "$HOME"')).stdout)),
    };
    /** Runs one step and records how it went; true when it is done. */
    const runStep = async (step: SetupStepId): Promise<boolean> => {
      const startedAt = this.now();
      d.store.step(hostId, step, { state: "running", startedAt, endedAt: null, error: null, fix: null });
      this.emit(hostId);
      try {
        const said = await this.timed(step, (signal) => STEPS[step](d, { ...ctx, signal }));
        const { detail, warning } = typeof said === "object" ? said : { detail: said, warning: null };
        d.log?.(hostId, `${step}: done${detail ? `, ${detail}` : ""}${warning ? `\n${warning}` : ""}`);
        d.store.step(hostId, step, { state: "done", startedAt, endedAt: this.now(), error: null, fix: warning });
        return true;
      } catch (e) {
        const error = e instanceof Error ? e.message : String(e);
        const fix = e instanceof SetupError ? e.fix : null;
        d.log?.(hostId, `${step}: failed: ${error}`);
        d.store.step(hostId, step, { state: "failed", startedAt, endedAt: this.now(), error, fix });
        return false;
      } finally {
        this.emit(hostId);
      }
    };
    try {
      for (const step of steps) {
        if (step === "rollback") {
          d.store.step(hostId, step, { state: "skipped", startedAt: null, endedAt: null, error: null, fix: null });
          continue;
        }
        if (await runStep(step)) continue;
        // Claude alone failing still leaves a computer Codex runs on; it has its own Try again.
        if (step === "claude") continue;
        // An update whose new version will not start or answer goes back to the one it had.
        if (steps.includes("rollback") && ctx.switched.from && (step === "start" || step === "check")) {
          for (const left of steps.slice(steps.indexOf(step) + 1, -1)) d.store.step(hostId, left, { state: "skipped", startedAt: null, endedAt: null, error: null, fix: null });
          d.store.setState(hostId, (await runStep("rollback")) ? "rolled-back" : "failed");
          return;
        }
        d.store.setState(hostId, "failed");
        return;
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
  private async timed(step: SetupStepId, body: (signal: AbortSignal) => Promise<Done>): Promise<Done> {
    const ms = this.d.timeouts?.[step] ?? STEP_TIMEOUT_MS[step];
    const ac = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    let onClose: (() => void) | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        ac.abort();
        reject(new SetupError(`Took longer than ${Math.round(ms / 1000)} s`, "Try again."));
      }, ms);
      onClose = () => {
        ac.abort();
        reject(new SetupError("Realm closed before this step finished", "Try again."));
      };
      if (this.closing.signal.aborted) onClose();
      else this.closing.signal.addEventListener("abort", onClose, { once: true });
    });
    try {
      return await Promise.race([body(ac.signal), timeout]);
    } finally {
      clearTimeout(timer);
      if (onClose) this.closing.signal.removeEventListener("abort", onClose);
    }
  }
}

/** What a step that is done says: a detail for the log, and what the person should know, kept on its row. */
type Done = string | void | { detail: string; warning: string | null };
type StepBody = (d: SetupDeps, run: Run) => Promise<Done>;

/** Connect on a Mac: refuses one Realm cannot run on, and warns of what will stop it being reached. */
async function connectMac(d: SetupDeps, run: Run, machine: string): Promise<Done> {
  const mac = readMac((await (await run.shell()).run(MAC_PROBE, { signal: run.signal })).stdout);
  const shortfall = macShortfall("this Mac", machine, mac.version ?? "");
  if (shortfall) throw new SetupError(shortfall);
  if (mac.freeKb !== null && mac.freeKb < MIN_FREE_KB) {
    throw new SetupError(`Only ${(mac.freeKb / 1024 / 1024).toFixed(1)} GB is free in the home folder, and Realm needs 5 GB`, "Free some space there, then Try again.");
  }
  d.store.setFacts(run.hostId, { os: "macos", arch: "arm64" });
  const warnings = macWarnings(mac);
  const tools = mac.commandLineTools === false ? ", no Command Line Tools" : "";
  return { detail: `macos ${mac.version ?? "unknown"} arm64${tools}`, warning: warnings.length > 0 ? warnings.join(" ") : null };
}

const KIND_NAME: Record<SetupKind, string> = { machine: "a computer Realm makes", attach: "a computer you have", update: "an update" };

/** `realm service install` there, then waits for it to answer. The unit is written by the realm in
 *  `current`, so it runs that version, and installing it again restarts it. */
async function startService(d: SetupDeps, run: Run): Promise<number> {
  const shell = await run.shell();
  if (run.sandbox) return serveInSandbox(shell, run.signal);
  const mac = run.mac();
  const port = d.store.facts(run.hostId).remotePort ?? (mac ? Number((await must(shell, FREE_MAC_PORT, run.signal, "Could not find a free port there")).stdout) : REMOTE_PORT);
  const cli = realmFor(run);
  const serviceLog = mac ? `tail -n 20 "${MAC_HOME}/logs/service.log" 2>&1` : "journalctl --user -u realm.service -n 20 --no-pager 2>&1";
  // The unit keeps this PATH, so the server finds the claude the Claude step linked into ~/.realm/bin.
  const install = await shell.run(`PATH="$HOME/.realm/bin:$PATH" ${cli} service install --listen 127.0.0.1:${port} --json`, { signal: run.signal });
  const said = parseJson<{ linger?: string; error?: { message: string } }>(install.stdout);
  if (install.code !== 0 || !said || said.error) {
    const log = await shell.run(serviceLog, { signal: run.signal });
    throw new SetupError(`Realm's service did not start: ${said?.error?.message ?? (lastLines(install.stderr, 4) || `exit ${install.code}`)}\n${log.stdout.trim()}`);
  }
  // A launchd agent has no linger: it runs while its user is logged in at the screen, which Connect warns of.
  if (!mac && said.linger !== "on") {
    throw new SetupError("Linger is off, so Realm would stop when you log out there", 'Run `sudo loginctl enable-linger "$USER"` there, then Try again.');
  }
  const up = await shell.run(`for _ in $(seq 30); do ${cli} status --json >/dev/null 2>&1 && exit 0; sleep 1; done; exit 1`, { signal: run.signal });
  if (up.code !== 0) {
    const log = await shell.run(serviceLog, { signal: run.signal });
    throw new SetupError(`Realm's service started but does not answer\n${log.stdout.trim()}`);
  }
  return port;
}

/**
 * Starts realm serve in a sandbox as the process `realm-serve`, in place of one running, and waits for
 * it to answer. It has no keep-alive, so the sandbox still goes to standby. It listens in plaintext on
 * the sandbox's own address, which the private preview reaches it on. A private address is taken as it
 * is. A Blaxel sandbox's is a global IPv6 one, which realm serve refuses in plaintext unless a grant
 * written just now says this start asked for it (`sandboxGrant`); it goes over stdin, so it is in no
 * command line. Anything else is refused before anything listens. An Edit may have changed the sandbox
 * since setup, so its process logging is checked again here.
 */
export async function serveInSandbox(shell: Shell, signal: AbortSignal): Promise<number> {
  if (!shell.spawn) throw new SetupError("Realm cannot start a process of its own on this computer");
  await processLoggingOff(shell, signal);
  const address = (await must(shell, OWN_ADDRESS, signal, "Could not read the sandbox's own address")).stdout.trim();
  const granted = globalV6(address);
  if (!granted && (isIP(address) === 0 || classifyAddress(address) !== "private")) {
    throw new SetupError(`The sandbox's address ${address || "(none)"} is not a private one or its own IPv6 one, so Realm will not listen on it without TLS`);
  }
  if (granted) {
    const grant = await shell.run(WRITE_GRANT, { stdin: JSON.stringify({ host: address, port: REMOTE_PORT }), signal });
    if (grant.code !== 0) throw new SetupError(`Could not write the start's grant: ${lastLines(grant.stderr, 4) || `exit ${grant.code}`}`);
  }
  const listen = isIPv6(address) ? `[${address}]:${REMOTE_PORT}` : `${address}:${REMOTE_PORT}`;
  await shell.spawn(SERVE_PROCESS, `PATH="$HOME/.realm/bin:$PATH" exec ${realm} serve --listen ${listen} --allow-plaintext`, { signal });
  const up = await shell.run(`for _ in $(seq 30); do ${realm} status --json >/dev/null 2>&1 && exit 0; sleep 1; done; exit 1`, { signal });
  if (up.code !== 0) throw new SetupError("Realm started in the sandbox but does not answer", "Try again from Start.");
  return REMOTE_PORT;
}

/** Stops setup unless the sandbox says Blaxel's export of what processes print is off. Token makes
 *  Realm's access token in a process, and realm serve runs in one, so neither runs before this passes. */
async function processLoggingOff(shell: Shell, signal: AbortSignal): Promise<void> {
  const r = await shell.run(`printf %s "\${${PROCESS_LOGGING_OFF.name}-}"`, { signal });
  if (r.code !== 0 || !["true", "1"].includes(r.stdout.trim())) {
    throw new SetupError(`${PROCESS_LOGGING_OFF.name} is not set in this sandbox, so Blaxel would export what Realm's setup prints there`,
      "Remove it and add a new one: Realm sets it on every sandbox it makes.");
  }
}

export const sleep = (ms: number, signal: AbortSignal) => new Promise<void>((resolve, reject) => {
  if (signal.aborted) return reject(signal.reason);
  const timer = setTimeout(resolve, ms);
  signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
});

const STEPS: Record<SetupStepId, StepBody> = {
  async create(d, run) {
    if (!d.machine) throw new SetupError("Realm cannot make this kind of computer yet");
    await d.machine.create(run.hostId, run.signal);
  },

  async wait(d, run) {
    if (!d.machine) throw new SetupError("Realm cannot start this kind of computer yet");
    return d.machine.wait(run.hostId, run.signal);
  },

  async connect(d, run) {
    let r: ShellResult;
    try {
      r = await (await run.shell()).run(PROBE, { signal: run.signal });
    } catch (e) {
      if (e instanceof CtlError && e.code === "HOST_IDENTITY_CHANGED") {
        throw new SetupError(IDENTITY_CHANGED, "Check with whoever runs it, then use Check the new key in Edit.");
      }
      if (e instanceof CtlError && e.code === "HOST_UNREACHABLE" && /Permission denied/.test(e.message)) {
        throw new SetupError("The computer refused Realm's login", "Check that Realm's key is in ~/.ssh/authorized_keys there.");
      }
      throw e;
    }
    if (r.code !== 0) throw new SetupError(`Could not read what the computer runs: ${lastLines(r.stderr, 4) || `exit ${r.code}`}`);
    const [uname = "", osRelease = "", , df = "", libc = "", systemctl = ""] = r.stdout.split("---\n").map((s) => s.trim());
    const [kernel, machine = ""] = uname.split(/\s+/);
    if (kernel === "Darwin") {
      if (!macHostsOn()) throw new SetupError("This Realm cannot set up another Mac yet");
      return connectMac(d, run, machine);
    }
    if (kernel !== "Linux") throw new SetupError(`Realm runs on Linux and macOS, not ${kernel || "this system"}`);
    const arch = LINUX_ARCH[machine];
    if (!arch) throw new SetupError(`Realm runs on 64-bit Intel or Arm, not ${machine}`);
    const id = /^ID="?([^"\n]+)"?$/m.exec(osRelease)?.[1] ?? "";
    if (id === "alpine" || /musl/i.test(libc)) throw new SetupError("This Linux uses musl, and Realm needs glibc", "Use Debian, Ubuntu or another glibc Linux.");
    if (!systemctl && !run.sandbox) throw new SetupError("This Linux has no systemd, which Realm runs as a service under");
    const freeKb = Number(df.split(/\s+/)[3]);
    if (Number.isFinite(freeKb) && freeKb < MIN_FREE_KB) {
      throw new SetupError(`Only ${(freeKb / 1024 / 1024).toFixed(1)} GB is free in the home folder, and Realm needs 5 GB`, "Free some space there, then Try again.");
    }
    if (run.sandbox) await processLoggingOff(await run.shell(), run.signal);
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
    await must(shell, `mkdir -p ${shellQuote(`${home}/.realm/download`)}`, run.signal, "Could not make a folder for the download");
    if (run.mac()) return installMac(d, run, shell, home);
    // claude is fetched beside the tarball, so a first setup waits for the larger of the two only.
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
    return `Realm ${version}`;
  },

  async claude(d, run) {
    const shell = await run.shell();
    // Another Mac runs the claude Realm.app carries, as this one does with none on PATH: no pin to fetch.
    if (run.mac()) {
      const app = shellQuote(`${await run.home()}/.realm/app/${d.install.version}/${MAC_APP}`);
      const find = `c=$(find ${app}/Contents/Resources -path '*/claude-agent-sdk-darwin-arm64/claude' -type f 2>/dev/null | head -1); [ -n "$c" ] || { echo "Realm.app there carries no claude" >&2; exit 1; }; "$c" --version`;
      return `${(await must(shell, find, run.signal, "claude in Realm.app does not run")).stdout.trim()}, the one Realm.app carries`;
    }
    const placing = run.pending.claude ?? placeClaude(d, shell, run.arch(), await run.home(), run.signal);
    run.pending.claude = null;
    const placed = await placing;
    const claude = shellQuote(`${claudeDir(d, run.arch(), await run.home())}/claude`);
    if (!run.updating) await must(shell, linkClaude(await run.home(), claude), run.signal, "Could not link claude");
    const r = await must(shell, `${claude} --version`, run.signal, "claude was installed but does not run");
    d.log?.(run.hostId, `claude: ${placed.via === "computer" ? "the computer downloaded it" : "uploaded from this Mac"}`);
    return r.stdout.trim();
  },

  async packages(_d, run) {
    // /usr/bin/git is there on every Mac, as a stub that asks for the Command Line Tools at the screen.
    if (run.mac()) {
      await must(await run.shell(), "xcode-select -p", run.signal, "Realm needs git, which comes with the Command Line Tools", "Run `xcode-select --install` at that Mac's screen, then Try again.");
      return;
    }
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

  async idle(d, run) {
    if (!d.busy) throw new SetupError("Realm cannot tell whether a turn is running there");
    let waited = false;
    while (await d.busy(run.hostId, run.signal)) {
      if (!waited) d.log?.(run.hostId, "idle: a turn is running there, so the update waits for it to end");
      waited = true;
      await sleep(d.idlePollMs ?? IDLE_POLL_MS, run.signal);
    }
    return waited ? "the turn there ended" : "no turn running there";
  },

  async start(d, run) {
    const shell = await run.shell();
    const app = `${await run.home()}/.realm/app`;
    const was = (await must(shell, switchVersion(app, d.install.version), run.signal, "Could not point Realm at this version")).stdout.trim();
    if (was && was !== d.install.version) {
      run.switched.from = was;
      d.log?.(run.hostId, `start: Realm ${d.install.version} in place of ${was}, which is kept to go back to`);
    }
    if (run.updating && !run.mac()) {
      const claude = shellQuote(`${claudeDir(d, run.arch(), await run.home())}/claude`);
      if ((await shell.run(`test -x ${claude}`, { signal: run.signal })).code === 0) {
        run.switched.claude = (await must(shell, linkClaude(await run.home(), claude), run.signal, "Could not link claude")).stdout;
      }
    }
    const port = await startService(d, run);
    d.store.setFacts(run.hostId, { remotePort: port });
    return run.sandbox ? `running as ${SERVE_PROCESS} on port ${port}` : `listening on 127.0.0.1:${port}`;
  },

  async token(d, run) {
    const name = shellQuote(tokenName(run.hostId));
    const cli = realmFor(run);
    const make = `${cli} token revoke ${name} >/dev/null 2>&1; ${cli} token create ${name} --json`;
    const shell = await run.shell();
    // The token is read once and never logged: an error says only what stderr said. In a sandbox it
    // never reaches stdout, which Blaxel keeps and hands back with the process, but a 0600 file read
    // without a process and then removed.
    let r: ShellResult;
    let said: string;
    if (run.sandbox) {
      await processLoggingOff(shell, run.signal);
      if (!shell.read) throw new SetupError("Realm cannot read a file on this computer without a process");
      const file = `${await run.home()}/.realm/mac-token.json`;
      try {
        r = await shell.run(`umask 077; ${make} > ${shellQuote(file)}`, { signal: run.signal });
        said = r.code === 0 ? await shell.read(file, { signal: run.signal }) : "";
      } finally {
        await shell.run(`rm -f ${shellQuote(file)}`).catch(() => {});
      }
    } else {
      r = await shell.run(make, { signal: run.signal });
      said = r.stdout;
    }
    const token = parseJson<{ token?: unknown }>(said)?.token;
    if (r.code !== 0 || typeof token !== "string" || !token) {
      throw new SetupError(`Realm on that computer did not answer${r.stderr.trim() ? `: ${lastLines(r.stderr, 2)}` : ""}`);
    }
    await d.saveToken(run.hostId, token);
  },

  async check(d, run) {
    const { version } = await d.check(run.hostId, run.signal);
    if (version !== d.install.version) throw new SetupError(`Realm there is ${version}, and this Mac's is ${d.install.version}`, "Try again from Install Realm.");
    const idle = await d.idleStop?.(run.hostId, run.signal);
    if (idle !== undefined) d.log?.(run.hostId, `check: ${idle === null ? "never stops itself when idle" : `stops itself after ${idle} min with no turn and no client`}`);
    return `Realm ${version} answers`;
  },

  async rollback(d, run) {
    const from = run.switched.from;
    if (!from) throw new SetupError("There is no earlier version of Realm there to go back to");
    const app = `${await run.home()}/.realm/app`;
    await must(await run.shell(), rollBack(app, from, d.install.version), run.signal, `Could not point Realm back at ${from}`);
    if (run.switched.claude !== null) {
      const bin = shellQuote(`${await run.home()}/.realm/bin/claude`);
      const back = run.switched.claude ? `ln -sfn ${shellQuote(run.switched.claude)} ${bin}` : `rm -f ${bin}`;
      await must(await run.shell(), back, run.signal, "Could not point claude back at the one it had");
    }
    await startService(d, run);
    const { version } = await d.check(run.hostId, run.signal);
    if (version !== from) throw new SetupError(`Went back to Realm ${from}, but ${version} answers there`);
    return `back on Realm ${from}`;
  },
};

function parseJson<T>(stdout: string): T | null {
  try { return JSON.parse(stdout.trim().split("\n").pop() ?? "") as T; } catch { return null; }
}

/** sh that points `app/current` at `app/<version>`, keeps the version it pointed at before as
 *  `app/previous`, deletes every other version, and prints the one before. So one previous version is
 *  kept, and pointing it at the version it already has changes nothing. */
export function switchVersion(app: string, version: string): string {
  const v = shellQuote(version);
  return [
    "set -e",
    `cd ${shellQuote(app)}`,
    'was=$(readlink current || true); was=${was##*/}',
    `if [ -n "$was" ] && [ "$was" != ${v} ]; then ln -sfn "$PWD/$was" previous; fi`,
    `ln -sfn "$PWD/"${v} current`,
    'keep=$(readlink previous || true); keep=${keep##*/}',
    `for d in */; do d=\${d%/}; [ -d "$d" ] || continue; case $d in current|previous|${v}) ;; *) [ "$d" = "$keep" ] || rm -rf "$d" ;; esac; done`,
    'printf %s "$was"',
  ].join("\n");
}

/** sh that points `app/current` back at `from` and deletes `failed`, the version that would not run. */
export function rollBack(app: string, from: string, failed: string): string {
  return `cd ${shellQuote(app)} && ln -sfn "$PWD/"${shellQuote(from)} current && rm -f previous && rm -rf ${shellQuote(failed)}`;
}

/** sh that unpacks a downloaded tarball into `dir`, replacing what is there only once it is whole. */
export function unpack(file: string, dir: string): string {
  const [f, d, part] = [shellQuote(file), shellQuote(dir), shellQuote(`${dir}.part`)];
  return `rm -rf ${part} && mkdir -p ${part} && tar -xzf ${f} -C ${part} --strip-components=1 && rm -rf ${d} && mv ${part} ${d} && rm -f ${f} || { rm -rf ${part}; exit 1; }`;
}

/**
 * Install on another Mac: Realm.app into ~/.realm/app/<version>, from this Mac's own Realm.app when it
 * runs one, else the release's zip. The zip's SHA-256 is checked there either way: against the hash this
 * build was given for the release's, against the one taken here before upload for this Mac's. The app
 * itself has to pass `codesign --verify --deep --strict` there before it replaces anything.
 */
async function installMac(d: SetupDeps, run: Run, shell: Shell, home: string): Promise<Done> {
  const { version } = d.install;
  const dir = `${home}/.realm/app/${version}`;
  if ((await shell.run(`test -x ${shellQuote(`${dir}/${MAC_REALM}`)}`, { signal: run.signal })).code === 0) return `Realm ${version}`;
  const name = macAppFileName(version);
  const dest = `${home}/.realm/download/${name}`;
  if (d.install.macApp) {
    const zip = await d.install.macApp(run.signal);
    let sha256: string;
    try {
      sha256 = await digestOf(zip, "sha256");
      await shell.put(zip, dest, { signal: run.signal });
    } finally {
      rmSync(zip, { force: true });
    }
    await must(shell, `echo ${shellQuote(`${sha256}  ${dest}`)} | shasum -a 256 -c --status`, run.signal, "The copy of this Mac's Realm.app changed on its way there", "Try again.");
    d.log?.(run.hostId, "install: copied this Mac's Realm.app");
  } else {
    const sha256 = d.install.files.sha256[name];
    if (!sha256) throw new SetupError(`This build of Realm has no checksum for ${name}, so it cannot install Realm there`, `Set it up from a Mac running Realm.app ${version}.`);
    const placed = await placeFile({
      url: macAppUrl(version, d.install.base), name, hash: sha256, os: "macos", dest,
      cacheDir: d.install.cacheDir, fetch: d.install.fetch, timeoutMs: STEP_TIMEOUT_MS.install, signal: run.signal,
      run: async (script) => (await shell.run(script, { signal: run.signal })).code,
      upload: (local, remote) => shell.put(local, remote, { signal: run.signal }),
    });
    d.log?.(run.hostId, `install: ${placed.via === "computer" ? "the computer downloaded it" : `uploaded from this Mac's ${placed.from === "cache" ? "cache" : "download"}`}`);
  }
  await must(shell, unzipApp(dest, dir), run.signal, "Could not unpack Realm.app there, or its signature did not check", "If the disk is full, free some space, then Try again.");
  return `Realm ${version}`;
}

/** sh that unzips Realm.app into `dir`, replacing what is there only once it is whole and its signature checks. */
export function unzipApp(file: string, dir: string): string {
  const [f, d, part] = [shellQuote(file), shellQuote(dir), shellQuote(`${dir}.part`)];
  return `rm -rf ${part} && ditto -x -k ${f} ${part} && codesign --verify --deep --strict ${part}/${MAC_APP} && rm -rf ${d} && mv ${part} ${d} && rm -f ${f} || { rm -rf ${part}; exit 1; }`;
}

/** Where the pinned claude is unpacked on the computer. */
function claudeDir(d: SetupDeps, arch: string, home: string): string {
  return `${home}/.realm/claude/${claudePackage(arch, d.install.files, d.install.registry).version}`;
}

/** sh that links ~/.realm/bin/claude to `claude`, a quoted path, and prints what it pointed at before. */
function linkClaude(home: string, claude: string): string {
  const bin = shellQuote(`${home}/.realm/bin/claude`);
  return `was=$(readlink ${bin} || true); mkdir -p ${shellQuote(`${home}/.realm/bin`)} && ln -sfn ${claude} ${bin} && printf %s "$was"`;
}

/** Fetches the pinned claude package onto the computer, checks its SHA-512 and unpacks it into
 *  ~/.realm/claude/<version>. Nothing is unpacked when the check fails. */
async function placeClaude(d: SetupDeps, shell: Shell, arch: string, home: string, stop: AbortSignal): Promise<Placed> {
  const pkg = claudePackage(arch, d.install.files, d.install.registry);
  const signal = AbortSignal.any([stop, AbortSignal.timeout(STEP_TIMEOUT_MS.claude)]);
  const dir = claudeDir(d, arch, home);
  if ((await shell.run(`test -x ${shellQuote(`${dir}/claude`)}`, { signal })).code === 0) return { via: "computer" };
  const dest = `${home}/.realm/download/${pkg.name}`;
  await must(shell, `mkdir -p ${shellQuote(`${home}/.realm/download`)}`, signal, "Could not make a folder for the download");
  const placed = await placeFile({
    url: pkg.url, name: pkg.name, hash: pkg.sha512, digest: "sha512", dest,
    cacheDir: d.install.cacheDir, fetch: d.install.fetch, timeoutMs: STEP_TIMEOUT_MS.claude, signal,
    run: async (script) => (await shell.run(script, { signal })).code,
    upload: (local, remote) => shell.put(local, remote, { signal }),
  });
  await must(shell, unpack(dest, dir), signal, "Could not unpack claude there");
  return placed;
}

/** One call to realm serve on the computer, through its tunnel, with its token. */
export async function callThrough<T>(tunnels: TunnelManager, hostId: string, token: string, method: string, params?: unknown): Promise<T> {
  const client = await tunnels.dialThrough(hostId, (port) => connect({ kind: "url", url: `ws://127.0.0.1:${port}`, token, ca: null, allowPlaintext: false }));
  try {
    return await client.call<T>(method, params);
  } finally {
    client.close();
  }
}

/** Check's call: `system.info`, for the version and protocol of Realm there. */
export async function systemInfoThrough(tunnels: TunnelManager, hostId: string, token: string): Promise<{ version: string; protocol: number }> {
  const { version, protocol } = await callThrough<{ version: string; protocol: number }>(tunnels, hostId, token, "system.info");
  return { version, protocol };
}

/** The `settings.set` that gives a computer its stop-when-idle minutes, where its watcher reads them. */
export function idleStopSetting(minutes: number | null): { key: string; value: number } {
  return { key: COMPUTER_IDLE_STOP_KEY, value: minutes ?? 0 };
}

export type DaemonInfo = { working: number; needsYou: number; activeRuns: number };

/** Whether `daemon.info` says a session there is working or waiting on someone, or a run is going. */
export const turnsRunning = (info: DaemonInfo) => info.working + info.needsYou + info.activeRuns > 0;

/** Idle's call, through the computer's tunnel. */
export async function busyThrough(tunnels: TunnelManager, hostId: string, token: string): Promise<boolean> {
  return turnsRunning(await callThrough<DaemonInfo>(tunnels, hostId, token, "daemon.info"));
}
