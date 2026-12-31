// Electron main launches this bundle under its own binary with ELECTRON_RUN_AS_NODE=1 (see
// apps/desktop/src/main/server-process.ts). Drop the variable immediately: everything spawned from
// here (terminal shells, agent CLI probes, the agent SDKs' subprocesses) inherits this env, and a
// stray ELECTRON_RUN_AS_NODE=1 breaks any Electron-based tool a child might launch.
delete process.env.ELECTRON_RUN_AS_NODE;

import "./plain-fs";
import { billedGenerators, liveAnswerModel } from "./billed-calls";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter } from "node:path";
import { createApp } from "./app";
import { toolchainAvailable } from "./simulators/service";
import { PhysicalDevices } from "./simulators/physical";
import { phoneVideo } from "./simulators/phone-video";
import { simctl } from "./simulators/simctl";
import { layaAutoInstallOn, realLayaRuntime } from "./laya/runtime";
import { realNotebookMachine } from "./notebooks/machine";
import { realMachineProbe } from "./resources/machine";
import { APP_TOKEN_STDIN_ENV, DAEMON_PROTOCOL } from "@realm/contracts";
import { relayBase } from "@realm/remote";
import { realmHome } from "./paths";
import { realmCodexBin } from "./cli/codex-download";
import { defaultRelay } from "./remote/relays";
import { BOOT_ID, acquireLock, clearState, currentBundleId, newToken, readHandedToken, readState, releaseLock, tokenSha256, writeState } from "./daemon/state";
import { listenFromEnv, sandboxGrant } from "./access/listen";
import { homeKeyFile } from "./remote/home-key";
import { clearCaptureLeftovers } from "./remote/screens";
import { machineAccounts } from "./accounts/probe";
import { keychainSecrets } from "./computers/secrets";
import { fakeFigma } from "./canvas/figma/fake-figma";
import { agentChildren } from "@realm/adapters";
import { daemonLog, exitOnSignals, onFatal } from "./daemon/shutdown";
import { AgentLedger, agentLedgerFile, realPs } from "./daemon/agent-ledger";

const envPort = Number(process.env.REALM_PORT);
const port = Number.isFinite(envPort) && envPort >= 0 ? envPort : 0;
/** The `realm` CLI's token, the one `daemon.json` carries. Any agent with the sandbox off can read
 *  that file, so the socket lets it call only the CLI's own methods (`rpc/cli-methods.ts`). */
const cliToken = newToken();
/** Whether the app that started us writes its own token on our stdin. */
const tokenOnStdin = process.env[APP_TOKEN_STDIN_ENV] === "1";
delete process.env[APP_TOKEN_STDIN_ENV];
const entry = process.argv[1] ?? "";
let lockedHome: string | null = null;
/** Set once the app exists; called when `daemon.drain` is accepted. */
let markDraining: (() => void) | null = null;
/** What `realm serve` and `realm service install` hand this process, read once and then removed, as
 *  ELECTRON_RUN_AS_NODE is above: every terminal and agent spawned from here inherits this environment,
 *  and a `realm serve` or `pnpm dev` started in one must not inherit this server's listener, its
 *  headless key, or its service manager. */
const handedOver = {
  listen: process.env.REALM_LISTEN, cert: process.env.REALM_TLS_CERT, key: process.env.REALM_TLS_KEY,
  allowPlaintext: process.env.REALM_ALLOW_PLAINTEXT, headless: process.env.REALM_HEADLESS === "1",
  service: process.env.REALM_SERVICE === "1", remoteKeyFile: process.env.REALM_REMOTE_KEY_FILE || null,
};
for (const k of ["REALM_LISTEN", "REALM_TLS_CERT", "REALM_TLS_KEY", "REALM_ALLOW_PLAINTEXT", "REALM_HEADLESS", "REALM_SERVICE", "REALM_REMOTE_KEY_FILE"]) delete process.env[k];
// The `realm` CLI's own credential for a remote server, which a server started from a shell that set
// it would otherwise hand to every agent it runs. This server never reads either.
delete process.env.REALM_TOKEN;
delete process.env.REALM_SERVER;

try {
  // The token that opens every method. The Realm app mints it, keeps it in memory, and hands it over
  // on the spawn pipe. A server nobody handed one (`realm serve`, a service) mints its own and tells
  // no one: there is no app to drive it, and the CLI has its own token.
  const appToken = tokenOnStdin ? await readHandedToken(process.stdin) : newToken();
  const home = realmHome();
  /* Realm's own Codex (`codex-download.ts`), LAST on PATH and whether or not it is there yet, so an install
     is found with no restart and every copy the person put on PATH comes first. `newestExecutable` still
     picks the newest of them, so this copy runs only while it is newer than theirs. */
  process.env.PATH = [process.env.PATH, realmCodexBin(home)].filter(Boolean).join(delimiter);
  // Mutual exclusion is on the HOME, not the port. What two servers would corrupt is one `realm.db`:
  // two live-session maps, two schedulers claiming the same rows, two processes racing the migration
  // runner. Taking the lock BEFORE createApp means the loser has not yet opened the database.
  const lock = acquireLock(home, { pid: process.pid, bootId: BOOT_ID });
  if (lock.kind === "held") {
    // Not a failure — it is the ordinary answer for a second launch. The launcher reads the code and
    // adopts the daemon already running instead of showing the user an error about a lock file.
    const running = readState(home);
    process.stdout.write(JSON.stringify({ type: "error", code: "ALREADY_RUNNING", message: `realm-server is already running on this home (pid ${lock.pid})`, pid: lock.pid, port: running?.port ?? null }) + "\n");
    // Under a service manager (`realm service install` sets REALM_SERVICE), a home that is already
    // served is the job done, not a failure: launchd and systemd restart a job that exits non-zero, and
    // would start this one again every few seconds for as long as the Realm app's own server runs.
    process.exit(handedOver.service ? 0 : 3);
  }
  lockedHome = home;
  const remoteListen = listenFromEnv({ REALM_LISTEN: handedOver.listen, REALM_TLS_CERT: handedOver.cert, REALM_TLS_KEY: handedOver.key, REALM_ALLOW_PLAINTEXT: handedOver.allowPlaintext });
  // A sandbox grant from Realm's setup is taken on every start, whatever this server listens on, so it
  // works once and nothing this server spawns can find it.
  const granted = sandboxGrant(home, remoteListen, process.env, { take: true });
  // The live-video helper for a real iPhone's picture, as the app handed it over. Absent — a build
  // without swiftc, a launch that is not the app's — the picture is the runner's screenshots.
  const phoneScreen = process.env.REALM_PHONESCREEN_BIN && existsSync(process.env.REALM_PHONESCREEN_BIN) ? process.env.REALM_PHONESCREEN_BIN : null;

  // Every agent this server starts gets a line in the home's ledger until it exits, so the next launch
  // can say which ones a killed server left running (`check` below). Only here: a test's or script's
  // server must not run ps. Windows has no ps, so it keeps no ledger.
  const ledger = process.platform === "win32" ? null : new AgentLedger({ file: agentLedgerFile(home), serverPid: process.pid, ps: realPs(), log: daemonLog });
  if (ledger) agentChildren.watch(ledger); else daemonLog("leftover check: skipped, no ps on Windows");

  // A REALM_RELAY that is not a relay leaves the build's own in place; said here, so that is no mystery.
  if (process.env.REALM_RELAY && !relayBase(process.env.REALM_RELAY)) {
    process.stderr.write(`[realm-server] REALM_RELAY ${JSON.stringify(process.env.REALM_RELAY)} is not a ws:// or wss:// relay; dialling ${defaultRelay(process.env)}\n`);
  }

  const app = await createApp({
    home, port, token: appToken, cliToken,
    // The structured signal for who owns this server: its token came over the pipe from Realm's
    // window, which then accepts phones itself. Nothing in `daemon.json` feeds it, so an agent that
    // can edit that file cannot change it.
    owner: tokenOnStdin ? "app" : "terminal",
    // Announced in the state file, not just held in memory: the next launcher reads that file before
    // it reads anything else.
    onDraining: () => markDraining?.(),
    // The title and recap calls are billed, and a harness booting this entry must not make them.
    ...billedGenerators(),
    // Only ever asked from a meeting's panel, and then only for the transcript's last minutes and the
    // custom info typed beside it. Scripted under the scripted agent, as the billed calls are.
    liveAnswers: liveAnswerModel(),
    // The machine's own home, where `~/.agents`, `~/.claude`, `~/.codex` and `~/.cursor` live. Realm's
    // home is not it, and scanning there found nothing: this is the only caller that may name it.
    userHome: homedir(), codexHome: process.env.CODEX_HOME || undefined,
    // A computer with no Keychain keeps its host tokens in the home's 0600 file.
    computerSecrets: process.platform === "darwin" ? keychainSecrets(home) : undefined,
    // A live check's fake Figma on this Mac, in place of api.figma.com and the Keychain. Only under the scripted agent.
    fakeFigma: fakeFigma(process.env, home),
    // Settings ▸ Storage: the app's `diskusage` helper and Chromium's user data folder, as handed over.
    storage: { diskUsageBin: process.env.REALM_DISKUSAGE_BIN && existsSync(process.env.REALM_DISKUSAGE_BIN) ? process.env.REALM_DISKUSAGE_BIN : null, browserDataDir: process.env.REALM_BROWSER_DATA || null },
    // The accounts each CLI runs on are asked about, signed out of and carried between only here, for
    // the probe's reason — and in a harness, only the ones it made in its own scratch home.
    accounts: machineAccounts(process.env, homedir()),
    // Plan 22: where Plynn's meeting exports are read from. Unset in production (the app's own
    // Application Support folder); live checks point it at a fixture so no real recording is read.
    plynnMeetingsDir: process.env.REALM_PLYNN_MEETINGS_DIR || undefined,
    // Where a memory repo goes when this home is inside a space's folder. Unset in production (the
    // app's own Application Support folder); live checks point it at their scratch.
    memoryFallbackRoot: process.env.REALM_MEMORY_FALLBACK_DIR || undefined,
    // Every profile gets a memory repo unless it detached one. Only here, so a test's profiles start
    // with none.
    memoryRepoByDefault: true,
    // The real server asks whether this Mac can run a simulator, once at boot and then as its answer
    // ages. Only here: every other `createApp` is a test or a script, and gets no probe unless it
    // passes one (see the option's own comment).
    simulatorToolchain: () => toolchainAvailable(),
    // The Code Review page's `gh`. Only here, for the probe's reason: no other `createApp` may reach
    // GitHub. `REALM_GH_BIN` points a live check at a fake that serves fixture pull requests.
    codeReview: { gh: process.env.REALM_GH_BIN || "gh" },
    // Laya's local runtime. Only here: every other `createApp` is a test or a script and gets none, so
    // nothing but this process ever looks for a Python or starts one. Laya is on by default and
    // installs itself once there is a moment for it, where `layaAutoInstallOn` allows.
    laya: realLayaRuntime({ home }),
    layaAutoInstall: layaAutoInstallOn(process.env),
    // Running notebook cells. Only here, for Laya's reason: no app a test builds starts Python.
    notebooks: realNotebookMachine(),
    // The resource report reads this machine — `ps`, `footprint`, `sysctl` — only here, for the probe's
    // reason: every other `createApp` is a test or a script, and must not measure the Mac it runs on.
    resources: { probe: realMachineProbe() },
    // Real iPhones and iPads, through devicectl and Realm's test runner. Only here, for the probe's
    // reason. `REALM_RUNNER_SIMULATOR` names simulators to reach the phone's way instead — the
    // rehearsal a live check runs before anything is done to a real phone. Their picture is live video
    // over the cable where the app handed over its `phonescreen` helper (REALM_PHONESCREEN_BIN).
    physicalDevices: (onExit, onPicture) => new PhysicalDevices({
      home, simctl: simctl(), onExit, onPicture,
      ...(phoneScreen ? { video: (name: string) => phoneVideo({ bin: phoneScreen, name }) } : {}),
      rehearsal: (process.env.REALM_RUNNER_SIMULATOR ?? "").split(",").map((u) => u.trim()).filter(Boolean),
    }),
    // Realm Mobile's relay. Only here, for the probe's reason: no other `createApp` may dial one it did
    // not name. Production for a released build, staging for a development one (`pnpm dev`, whose
    // window is the Vite server), REALM_RELAY over both (remote/relays.ts). A development build also
    // takes the phone's `debug.report`, which is how a test build brings its own timings back; a
    // packaged one never does.
    remote: {
      defaultRelay: defaultRelay(process.env), dev: Boolean(process.env.ELECTRON_RENDERER_URL),
      // A server with no Realm window to hand it the Keychain's key keeps one in this home, or reads a
      // systemd credential's. Every server reads it, so the app opens what a headless server paired;
      // only one `realm serve` started may make it, and never at a path somebody else named.
      homeKey: handedOver.remoteKeyFile
        ? { file: handedOver.remoteKeyFile, create: false }
        : { file: homeKeyFile(home), create: handedOver.headless },
    },
    // `realm serve --listen` (ctl/commands.ts) hands its listener over in the environment, as it does
    // the home and the port. A server the app starts never has one: it listens on loopback only.
    ...(remoteListen ? { access: { listen: { ...remoteListen, sandboxGrant: granted } } } : {}),
  });

  // The state file is written only now, because `createApp` is what binds the port — a file
  // announcing a port nothing is listening on is worse than no file at all.
  writeState(home, {
    version: 1, pid: process.pid, bootId: BOOT_ID, port: app.port, token: cliToken, appTokenSha256: tokenSha256(appToken), home, protocol: DAEMON_PROTOCOL,
    bundleId: currentBundleId(entry), entry, startedAt: Date.now(), state: "running",
  });

  // What a picture of a screen left in the system's temporary folder when a server stopped part way
  // through it. Only here: that folder is the whole Mac's, and no test's or script's server clears it.
  void clearCaptureLeftovers();

  // A drain rewrites the state file so a launcher that arrives mid-drain sees `draining` and WAITS
  // rather than adopting a daemon that is on its way out — `decideLaunch` checks that before it
  // checks anything about the port, because a draining daemon answers perfectly well.
  markDraining = () => {
    const current = readState(home);
    if (current?.pid === process.pid) writeState(home, { ...current, state: "draining" });
  };

  // Still announced on stdout, unchanged, for the child-process mode `pnpm dev` and the live checks
  // use. A detached daemon has no parent to read it and the write goes nowhere, which is harmless —
  // the state file above is what a launcher actually reads. The token deliberately does NOT travel
  // this way: stdout is a log file in daemon mode, and a secret that only ever lives in one 0600 file
  // is a secret with one place to go wrong.
  process.stdout.write(JSON.stringify({ type: "ready", port: app.port, home }) + "\n");

  // Log only: what a server that was killed left running, and nothing is signalled. Not awaited.
  void ledger?.check();

  const release = () => { clearState(home, { pid: process.pid }); releaseLock(home, { pid: process.pid }); };
  process.on("unhandledRejection", onFatal("unhandledRejection", { release }));
  process.on("uncaughtException", onFatal("uncaughtException", { release }));

  exitOnSignals({
    // Cleared before closing: between these two a launcher must not read a file pointing at a socket
    // that is already refusing connections.
    release,
    close: () => app.close(),
  });
  // SIGHUP's default action is termination, and a daemon started from a terminal gets one when that
  // terminal closes. `detached: true` already puts us in our own session, out of the way of the
  // controlling terminal — this is the belt to that's brace, and it costs one line.
  process.on("SIGHUP", () => process.stderr.write("[realm-server] ignoring SIGHUP\n"));
} catch (e) {
  if (lockedHome) releaseLock(lockedHome, { pid: process.pid });
  const message = e instanceof Error ? e.message : String(e);
  process.stdout.write(JSON.stringify({ type: "error", message }) + "\n");
  process.exit(1);
}
